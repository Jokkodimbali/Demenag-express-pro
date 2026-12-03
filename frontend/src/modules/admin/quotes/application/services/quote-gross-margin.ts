import type { AccountingFinanceConfiguration, Price, Quote } from '../../../../shared/domain/model';
import type { Inventory } from '../../../../moving/domain/inventory/inventory';
import { accountingMenuPrice } from '../../../accounting/domain/accounting-forecast';
import { isQuotePricePending } from '../../../../../../../shared/quote-price-status.js';

type QuoteAccountingCosts = NonNullable<Quote['accountingCosts']>;

const aliases: Record<string, string> = {
  'table-basse': 'tbasse',
  'meuble-tv': 'meubletv',
  television: 'tv',
  'table-manger': 'tablem',
  bibliotheque: 'biblio',
  congelateur: 'congel',
  'machine-laver': 'mal',
  'micro-ondes': 'micro',
  climatiseur: 'clim',
  ventilateur: 'ventilo',
};
const sizedItems = new Set(['salon', 'tablem', 'lit', 'matelas', 'armoire']);

function quoteAccountingCosts(input: {
  inventory: Inventory;
  accounting: AccountingFinanceConfiguration;
  billingMode: Quote['billingMode'];
  menuIncluded?: boolean;
  providedCrew: number;
  manoeuvreCount: number;
}): QuoteAccountingCosts {
  const { inventory, accounting, billingMode, providedCrew, manoeuvreCount } = input;
  const movers =
    billingMode === 'driver-rental'
      ? 0
      : manoeuvreCount > 0
        ? Math.max(0, Math.round(providedCrew || inventory.crew || manoeuvreCount))
        : 0;
  let carpenters = 0;
  let carpenterAmount = 0;

  const addCarpenterCost = (
    key: string,
    quantity: number,
    size: number,
    origin: 'local' | 'import' | undefined,
    dismantle: boolean,
    menuisier: boolean,
    custom?: Inventory['custom'][number],
  ) => {
    const normalized = aliases[key] ?? key;
    if (
      quantity <= 0 ||
      normalized === 'clim' ||
      !(dismantle || (['salon', 'chaise'].includes(normalized) && menuisier))
    )
      return;

    const itemOrigin = origin ?? 'local';
    const sized = sizedItems.has(normalized) ? size : undefined;
    const unitPrice =
      normalized === 'custom' && custom
        ? Number(custom.mp) > 0
          ? Math.round(Number(custom.mp))
          : ((itemOrigin === 'import' ? custom.menuPriceImport : custom.menuPriceLocal) ??
            accountingMenuPrice(accounting, custom.typeKey ?? custom.like ?? 'custom', itemOrigin))
        : accountingMenuPrice(accounting, normalized, itemOrigin, sized);
    carpenters += quantity;
    carpenterAmount += quantity * unitPrice;
  };

  if (billingMode === 'complete') {
    for (const [key, item] of Object.entries(inventory.entries)) {
      addCarpenterCost(
        key,
        item.quantity,
        item.size,
        item.origin,
        item.dismantle,
        !!item.menuisier,
      );
    }
    for (const item of inventory.variants) {
      addCarpenterCost(
        item.itemKey,
        item.quantity,
        item.size,
        item.origin,
        item.dismantle,
        !!item.menuisier,
      );
    }
    for (const item of inventory.custom) {
      addCarpenterCost('custom', item.quantity, 1, item.origin, !!item.dismantle, false, item);
    }
  }

  return {
    movers,
    moverAmount: Math.max(0, Math.round(movers * accounting.moverCostPerMove)),
    carpenters,
    carpenterAmount: Math.max(0, Math.round(carpenterAmount)),
  };
}

export function quoteGrossMargin(input: {
  quoteTotal: number | null;
  hasBillableContent: boolean;
  inventory: Inventory;
  accounting: AccountingFinanceConfiguration | null;
  billingMode: Quote['billingMode'];
  menuIncluded?: boolean;
  providedCrew: number;
  manoeuvreCount: number;
  taxiCharges: number;
  nightWorkCharge?: number;
}): number | null {
  const { quoteTotal, hasBillableContent, accounting, taxiCharges, nightWorkCharge = 0 } = input;
  if (!hasBillableContent || quoteTotal == null || !accounting) return null;
  if (input.billingMode === 'driver-rental') return null;
  const costs = quoteAccountingCosts({ ...input, accounting });
  const employeeCharges = taxiCharges + nightWorkCharge;
  const totalCharges = costs.moverAmount + costs.carpenterAmount + employeeCharges;
  if (totalCharges <= 0) return null;
  return quoteTotal - totalCharges;
}

export function quoteGrossMarginForDisplayedPrice(input: {
  displayedPrice: Price | null;
  savedQuote?: Pick<
    Quote,
    'price' | 'pricingInput' | 'billingMode' | 'menuIncluded' | 'providedCrew' | 'accountingCosts'
  >;
  fallbackBillingMode: Quote['billingMode'];
  fallbackMenuIncluded?: boolean;
  hasBillableContent: boolean;
  inventory: Inventory;
  accounting: AccountingFinanceConfiguration | null;
  fallbackProvidedCrew: number;
  fallbackTaxiCharges: number;
}): number | null {
  const { displayedPrice, savedQuote } = input;
  if (displayedPrice && isQuotePricePending(displayedPrice)) return null;
  const lines = displayedPrice?.lines ?? [];
  const savedTaxiExtraLines = savedQuote?.pricingInput?.extraLines?.filter((line) =>
    line.label.startsWith('Frais taxi'),
  );
  const savedTaxiPriceLines = savedQuote?.price.lines.filter((line) =>
    line.label.startsWith('Frais taxi'),
  );
  const savedTaxiCharges = savedQuote
    ? (savedQuote.pricingInput?.taxiFeeAmount ??
      (savedTaxiExtraLines?.length
        ? savedTaxiExtraLines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
        : null) ??
      (savedTaxiPriceLines?.length
        ? savedTaxiPriceLines.reduce((sum, line) => sum + line.total, 0)
        : null) ??
      (savedQuote.pricingInput?.taxiFeeApplied === false ? 0 : null))
    : null;
  const billingMode = savedQuote?.billingMode ?? input.fallbackBillingMode;
  if (billingMode === 'driver-rental') return null;
  const menuIncluded = savedQuote?.menuIncluded ?? input.fallbackMenuIncluded;
  const manoeuvreCount = lines
    .filter(
      (line) =>
        /man[œo]uvre/iu.test(line.label) && !/heures (?:au-delà|après 20 h)/iu.test(line.label),
    )
    .reduce((sum, line) => sum + line.quantity, 0);
  const nightWorkCharge = lines
    .filter((line) =>
      /^(?:Majoration de travail de nuit|Man[œo]uvres · heures (?:au-delà|après 20 h))/iu.test(
        line.label,
      ),
    )
    .reduce((sum, line) => sum + line.total, 0);

  const displayedTotal = input.hasBillableContent ? (displayedPrice?.total ?? null) : null;
  if (savedQuote?.accountingCosts && displayedTotal !== null) {
    const { moverAmount, carpenterAmount } = savedQuote.accountingCosts;
    const assemblyIncluded = billingMode === 'complete';
    const charges =
      moverAmount +
      (assemblyIncluded ? carpenterAmount : 0) +
      (savedTaxiCharges ?? input.fallbackTaxiCharges);
    return charges > 0 ? displayedTotal - charges : null;
  }
  return quoteGrossMargin({
    quoteTotal: displayedTotal,
    hasBillableContent: input.hasBillableContent,
    inventory: input.inventory,
    accounting: input.accounting,
    billingMode,
    menuIncluded,
    providedCrew: savedQuote ? manoeuvreCount : input.fallbackProvidedCrew,
    manoeuvreCount,
    taxiCharges: savedTaxiCharges ?? input.fallbackTaxiCharges,
    nightWorkCharge,
  });
}
