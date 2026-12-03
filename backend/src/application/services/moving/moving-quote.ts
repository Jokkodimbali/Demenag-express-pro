import { AppError, requireValue } from '../../../domain/shared/errors.js';
import { messages } from '../../../domain/shared/messages/fr.js';
import type { Booking, Quote, QuoteInput, User } from '../../../domain/shared/model.js';
import { requireAdministrator } from '../../../domain/security/access-policy.js';
import { calculatePrice } from '../../../domain/pricing/pricing.js';
import { validatedTaxiFeeAmount } from '../../../domain/pricing/taxi-quote-validation.js';
import {
  applyTaxiToManoeuvrePrice,
  manoeuvreCount,
} from '../../../../../shared/quote-taxi-allocation.js';
import { isAssemblyServiceLine } from '../../../../../shared/quote-lines.js';
import { replaceSavedCustomLines } from '../../../../../shared/quote-custom-lines.js';
import { normalizePendingQuotePrice } from '../../../../../shared/quote-price-status.js';
import {
  accountingConfigurationForFinalQuote,
  captureAccountingCosts,
} from '../../../domain/accounting/accounting-costs.js';
import {
  inventoryAssemblyLines,
  subtractInventoryAssemblyOptions,
} from '../../../domain/inventory/inventory-assembly.js';
import type {
  AccountingRepository,
  BookingRepository,
  CatalogueRepository,
  Clock,
  IdGenerator,
} from '../../ports/index.js';

export async function createQuote(
  dependencies: {
    bookings: BookingRepository;
    catalogue: CatalogueRepository;
    accounting?: AccountingRepository;
    ids: IdGenerator;
    clock: Clock;
    getBooking: (user: User, id: string) => Promise<Booking>;
  },
  user: User,
  id: string,
  input: QuoteInput,
  replaceQuoteId?: string,
  bookingOverride?: Booking,
) {
  const {
    bookings,
    catalogue: catalogueRepository,
    accounting,
    ids,
    clock,
    getBooking,
  } = dependencies;
  requireAdministrator(user);
  const savedBooking = await getBooking(user, id);
  if (savedBooking.version !== input.version)
    throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
  const booking = bookingOverride ?? savedBooking;
  const targetQuoteId =
    replaceQuoteId ?? (input.preserveSavedCustomLines ? savedBooking.quotes.at(-1)?.id : undefined);
  const existingQuoteIndex = targetQuoteId
    ? savedBooking.quotes.findIndex((quote) => quote.id === targetQuoteId)
    : -1;
  requireValue(!targetQuoteId || existingQuoteIndex >= 0, 'Le devis à modifier est introuvable.');
  requireValue(
    !targetQuoteId || existingQuoteIndex === booking.quotes.length - 1,
    'Seul le dernier devis de cette réservation peut être modifié.',
  );
  const existingQuote = existingQuoteIndex >= 0 ? booking.quotes[existingQuoteIndex] : undefined;
  const savedCustomBaseline = input.preserveSavedCustomLines
    ? (existingQuote ?? savedBooking.quotes.at(-1))
    : undefined;
  requireValue(
    !input.preserveSavedCustomLines ||
      (savedCustomBaseline && savedCustomBaseline.kind === input.kind),
    'Le devis enregistré est nécessaire pour modifier seulement ses services supplémentaires.',
  );
  requireValue(
    !savedBooking.quotes.some((quote) => quote.kind === 'final' && quote.id !== existingQuote?.id),
    'Un devis final existe déjà pour cette réservation.',
  );
  requireValue(booking.status !== 'cancelled', messages.cetteReservationEstCloturee);
  const sourceInventory = booking.inventorySnapshot?.sourceInventory;
  if (input.kind === 'final') {
    requireValue(
      Boolean(booking.date),
      'Un devis sans date reste provisoire. Choisissez une date pour passer en final.',
    );
    requireValue(
      sourceInventory?.stairs !== 'balcon' || Number(sourceInventory.balcPx) > 0,
      'Passage par le balcon : fixez le supplément avant le devis final.',
    );
  }
  const catalogue = await catalogueRepository.get();
  const currentVehicle =
    catalogue.vehicles.find((item) => item.id === booking.vehicle.id) ?? booking.vehicle;
  const vehicle = {
    ...currentVehicle,
    prices: booking.pricingSnapshot?.vehiclePrices[booking.vehicle.id] ?? booking.vehicle.prices,
  };
  const pricingSettings = booking.pricingSettings ?? catalogue.settings;
  const requestedOptions = input.options ?? booking.options;
  const billingMode = input.billingMode ?? 'complete';
  const options = subtractInventoryAssemblyOptions(requestedOptions, sourceInventory);
  const menuIncluded = input.menuIncluded ?? false;
  const includeAssembly =
    billingMode === 'complete' || (billingMode === 'driver-rental' && menuIncluded);
  const inventoryLines = includeAssembly
    ? inventoryAssemblyLines(sourceInventory, pricingSettings)
    : [];
  const pricingOptions =
    billingMode === 'driver-rental'
      ? { ...options, labour: 0, ...(menuIncluded ? {} : { desk: 0, wardrobe: 0, bed: 0 }) }
      : billingMode === 'standard'
        ? { ...options, desk: 0, wardrobe: 0, bed: 0 }
        : options;
  const quoteSettings =
    input.kind === 'final'
      ? { ...pricingSettings, maxTrips: Math.max(pricingSettings.maxTrips, input.trips) }
      : pricingSettings;
  const savedTollPrices = new Map(
    booking.pricingSnapshot?.tollPoints.map((point) => [point.id, point]) ?? [],
  );
  const tollPoints = (await catalogueRepository.listTollPoints()).map((point) => {
    const saved = savedTollPrices.get(point.id);
    return saved
      ? { ...point, heavyPrice: saved.heavyPrice, vehiclePrices: saved.vehiclePrices }
      : point;
  });
  const tolls = (input.tolls ?? []).map((line) => {
    const point = tollPoints.find((item) => item.id === line.tollPointId);
    requireValue(point, 'Un péage sélectionné n’existe plus dans le catalogue.');
    requireValue(
      line.direction !== 'round-trip' || line.quantity % 2 === 0,
      'Un trajet au péage avec retour doit compter deux passages.',
    );
    const prefix = /^péage\b/i.test(point.name) ? point.name : `Péage ${point.name}`;
    const unitPrice = point.vehiclePrices[vehicle.id] ?? point.heavyPrice;
    requireValue(Number.isSafeInteger(unitPrice) && unitPrice > 0, 'Tarif de péage invalide.');
    return {
      tollPointId: point.id,
      label: `${prefix} · ${line.direction === 'round-trip' ? 'Aller + retour' : 'Aller simple'}`,
      quantity: line.quantity,
      unitPrice,
    };
  });
  // Les prix du transport sont ceux du véhicule au moment de la réservation.
  const overtimeMinutes =
    billingMode === 'driver-rental' ? Math.max(0, Math.round(input.overtimeMinutes ?? 0)) : 0;
  const overtimeCharge = Math.round(
    (overtimeMinutes * (pricingSettings.rentalOvertimeHourlyRate ?? 10000)) / 60,
  );
  const rentalOvertimeHourlyRate = pricingSettings.rentalOvertimeHourlyRate ?? 10000;
  const quoteDistanceKm = input.distanceKmOverride ?? booking.distanceKm;
  const savedTaxiFeeAmount =
    savedCustomBaseline?.pricingInput?.taxiFeeAmount ??
    savedCustomBaseline?.pricingInput?.extraLines
      .filter((line) => line.label.startsWith('Frais taxi'))
      .reduce((sum, line) => sum + Math.round(line.quantity * line.unitPrice), 0);
  const taxiFeeAmount =
    savedCustomBaseline && savedTaxiFeeAmount != null
      ? savedTaxiFeeAmount
      : validatedTaxiFeeAmount(input, catalogue.settings, quoteDistanceKm);
  requireValue(
    Boolean(savedCustomBaseline) || taxiFeeAmount === 0 || billingMode !== 'driver-rental',
    'Les frais taxi ne sont pas disponibles en formule Économique.',
  );
  requireValue(
    Boolean(savedCustomBaseline) || taxiFeeAmount === 0 || catalogue.settings.taxiFeeEnabled,
    'Activez les frais taxi dans les paramètres avant de les appliquer au devis.',
  );
  requireValue(
    Boolean(savedCustomBaseline) ||
      taxiFeeAmount === 0 ||
      (catalogue.settings.businessLatitude != null && catalogue.settings.businessLongitude != null),
    'Renseignez la position des locaux dans les paramètres pour calculer les frais taxi.',
  );
  const additionalLines = [
    ...inventoryLines,
    ...input.extraLines.filter(
      (line) =>
        !line.label.startsWith('Frais taxi') &&
        (includeAssembly || !isAssemblyServiceLine(line.label)),
    ),
    ...(input.customLines ?? []).filter(
      (line) => includeAssembly || !isAssemblyServiceLine(line.label),
    ),
    ...(sourceInventory?.stairs === 'balcon'
      ? [
          {
            label: `Supplément passage par le balcon${Number(sourceInventory.balcPx) > 0 ? '' : ' (à fixer)'}`,
            quantity: 1,
            unitPrice: Math.max(0, Math.round(Number(sourceInventory.balcPx) || 0)),
          },
        ]
      : []),
    ...(overtimeCharge > 0
      ? [
          {
            label: `Dépassement du planning prévisionnel (${overtimeMinutes} min, ${rentalOvertimeHourlyRate} FCFA par heure)`,
            quantity: 1,
            unitPrice: overtimeCharge,
          },
        ]
      : []),
  ];
  const basePrice = calculatePrice(
    vehicle,
    quoteSettings,
    quoteDistanceKm,
    pricingOptions,
    input.trips,
    input.customPrice,
    input.discount,
    additionalLines,
    booking.workAccess,
    input.labourUnitPriceOverride,
    input.discountType,
    input.discountReason,
    booking.date,
  );
  requireValue(
    Boolean(savedCustomBaseline) || taxiFeeAmount === 0 || manoeuvreCount(basePrice.lines) > 0,
    'Les frais taxi nécessitent des manœuvres facturés.',
  );
  const price = normalizePendingQuotePrice(
    savedCustomBaseline
      ? replaceSavedCustomLines(
          savedCustomBaseline.price,
          savedCustomBaseline.pricingInput?.customLines ?? [],
          (input.customLines ?? []).filter(
            (line) => includeAssembly || !isAssemblyServiceLine(line.label),
          ),
        )
      : applyTaxiToManoeuvrePrice(basePrice, taxiFeeAmount),
  );
  requireValue(
    input.kind !== 'final' || price.tier !== 3 || Number(input.customPrice) > 0,
    `Distance au-delà de ${pricingSettings.distanceBounds[2]} km : fixez le prix par chargement et déchargement avant le devis final.`,
  );
  requireValue(
    input.kind !== 'final' || price.total !== null,
    messages.renseignezLeTarifDuTransportAvantDeFinaliser,
  );
  const quoteId = existingQuote?.id ?? ids.next();
  const accountingConfiguration =
    input.kind === 'final' ? ((await accounting?.configuration()) ?? null) : null;
  const quoteAccountingConfiguration = accountingConfigurationForFinalQuote(
    accountingConfiguration,
    booking.pricingSnapshot?.accounting,
  );
  const providedCrew = Math.max(0, Math.round(input.providedCrew ?? options.labour));
  const accountingCosts =
    input.kind === 'final'
      ? captureAccountingCosts(
          booking,
          price,
          quoteAccountingConfiguration,
          billingMode,
          providedCrew,
          menuIncluded,
        )
      : undefined;
  const quote: Quote = {
    id: quoteId,
    reference:
      existingQuote?.reference ??
      `DV-${clock.now().getUTCFullYear()}-${quoteId.slice(0, 8).toUpperCase()}`,
    kind: input.kind,
    createdAt:
      input.kind === 'final'
        ? clock.now().toISOString()
        : (existingQuote?.createdAt ?? clock.now().toISOString()),
    price,
    notes: savedCustomBaseline?.notes ?? input.notes,
    options: savedCustomBaseline?.options ?? pricingOptions,
    tolls: savedCustomBaseline?.tolls ?? tolls,
    billingMode: savedCustomBaseline?.billingMode ?? billingMode,
    menuIncluded: savedCustomBaseline?.menuIncluded ?? menuIncluded,
    rentalKit: savedCustomBaseline?.rentalKit ?? input.rentalKit ?? [],
    overtimeMinutes: savedCustomBaseline?.overtimeMinutes ?? overtimeMinutes,
    providedCrew: savedCustomBaseline?.providedCrew ?? providedCrew,
    pricingInput: {
      settings: {
        distanceBounds: quoteSettings.distanceBounds,
        maxTrips: quoteSettings.maxTrips,
        maxOptions: quoteSettings.maxOptions,
        labourPrice: quoteSettings.labourPrice,
        labourFloorPrice: quoteSettings.labourFloorPrice,
        labourLiftPrice: quoteSettings.labourLiftPrice,
        assemblyPrice: quoteSettings.assemblyPrice,
        montageP: quoteSettings.montageP,
        movingLaborPlanning: quoteSettings.movingLaborPlanning,
      },
      trips: input.trips,
      calcMode: input.calcMode ?? 'auto',
      legMinutes: input.legMinutes ?? 0,
      customPrice: input.customPrice,
      discount: input.discount,
      discountType: input.discountType ?? 'fcfa',
      discountReason: input.discountReason ?? '',
      options: pricingOptions,
      labourUnitPriceOverride: input.labourUnitPriceOverride ?? null,
      extraLines: additionalLines,
      customLines: input.customLines ?? [],
      taxiFeeAmount,
      taxiFeeApplied: input.taxiFeeApplied ?? taxiFeeAmount > 0,
      taxiPerLegAmountOverride: input.taxiPerLegAmountOverride ?? null,
      taxiRoundTripAmountOverride: input.taxiRoundTripAmountOverride ?? null,
      taxiCompanyApproachAmountOverride: input.taxiCompanyApproachAmountOverride ?? null,
      distanceKmOverride: input.distanceKmOverride ?? null,
      taxiCompanyApproachDistanceKm: input.taxiCompanyApproachDistanceKm ?? null,
      billingMode,
      menuIncluded,
      overtimeMinutes,
      rentalOvertimeHourlyRate,
      manoeuvreOvertimePersonIds: input.manoeuvreOvertimePersonIds ?? [],
      manoeuvreOvertimeAdditionalPeople: input.manoeuvreOvertimeAdditionalPeople ?? 0,
    },
    ...(savedCustomBaseline?.accountingCosts
      ? { accountingCosts: savedCustomBaseline.accountingCosts }
      : accountingCosts
        ? { accountingCosts }
        : {}),
  };
  if (savedCustomBaseline?.pricingInput)
    quote.pricingInput = {
      ...quote.pricingInput,
      ...savedCustomBaseline.pricingInput,
      customLines: input.customLines ?? [],
    };
  return bookings.update(
    {
      ...booking,
      quotes: existingQuote
        ? booking.quotes.map((item) => (item.id === existingQuote.id ? quote : item))
        : [...booking.quotes, quote],
      status:
        input.kind === 'final'
          ? 'completed'
          : existingQuote?.kind === 'final'
            ? 'pending'
            : booking.status,
      ...(input.kind === 'provisional' ? { estimate: price } : {}),
    },
    input.version,
  );
}

export async function updateQuoteKind(
  dependencies: {
    bookings: BookingRepository;
    clock: Clock;
    getBooking: (user: User, id: string) => Promise<Booking>;
  },
  user: User,
  id: string,
  quoteId: string,
  kind: QuoteInput['kind'],
  version: number,
) {
  const { bookings, clock, getBooking } = dependencies;
  requireAdministrator(user);
  const booking = await getBooking(user, id);
  if (booking.version !== version)
    throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
  requireValue(booking.status !== 'cancelled', messages.cetteReservationEstCloturee);
  const quoteIndex = booking.quotes.findIndex((quote) => quote.id === quoteId);
  requireValue(quoteIndex >= 0, 'Le devis à modifier est introuvable.');
  requireValue(
    quoteIndex === booking.quotes.length - 1,
    'Seul le dernier devis de cette réservation peut changer d’étape.',
  );
  const quote = booking.quotes[quoteIndex];
  const reopenCompletedEstimate = kind === 'provisional' && booking.status === 'completed';
  if (quote.kind === kind && !reopenCompletedEstimate) return booking;

  if (kind === 'final') {
    requireValue(
      Boolean(booking.date),
      'Un devis sans date reste provisoire. Choisissez une date pour passer en final.',
    );
    const sourceInventory = booking.inventorySnapshot?.sourceInventory;
    requireValue(
      sourceInventory?.stairs !== 'balcon' || Number(sourceInventory.balcPx) > 0,
      'Passage par le balcon : fixez le supplément avant le devis final.',
    );
    requireValue(quote.price.total !== null, messages.renseignezLeTarifDuTransportAvantDeFinaliser);
    const transportPrice =
      quote.pricingInput?.customPrice ??
      quote.price.lines.find((line) => line.label.startsWith('Transport'))?.unitPrice;
    requireValue(
      quote.price.tier !== 3 || Number(transportPrice) > 0,
      `Distance au-delà de ${booking.pricingSettings?.distanceBounds[2] ?? 35} km : fixez le prix par chargement et déchargement avant le devis final.`,
    );
  }

  const updatedQuote = {
    ...quote,
    kind,
    ...(kind === 'final' ? { createdAt: clock.now().toISOString() } : {}),
  };
  const quotes = booking.quotes.map((item, index) => (index === quoteIndex ? updatedQuote : item));
  return bookings.update(
    {
      ...booking,
      quotes,
      status: kind === 'final' ? 'completed' : 'pending',
      ...(kind === 'provisional' ? { estimate: quote.price } : {}),
    },
    version,
  );
}
