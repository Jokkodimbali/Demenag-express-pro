export function manoeuvreCount(lines) {
  return lines.reduce(
    (total, line) =>
      /^Man[œo]uvre/iu.test(line.label) && !/heures au-delà/iu.test(line.label) && line.quantity > 0
        ? total + line.quantity
        : total,
    0,
  );
}

export function applyTaxiToManoeuvrePrice(price, taxiAmount) {
  if (!taxiAmount) return price;
  const isManoeuvre = (line) =>
    /^Man[œo]uvre/iu.test(line.label) && !/heures au-delà/iu.test(line.label) && line.quantity > 0;
  const index = price.lines.findIndex(isManoeuvre);
  if (index < 0) return price;
  const manoeuvreLines = price.lines.filter(isManoeuvre);
  const quantity = manoeuvreLines.reduce((total, line) => total + line.quantity, 0);
  const currentTotal = manoeuvreLines.reduce((total, line) => total + line.total, 0);
  const adjustedTotal = currentTotal + taxiAmount;
  if (!Number.isInteger(quantity) || !Number.isSafeInteger(adjustedTotal) || adjustedTotal < 0)
    return price;

  const template = manoeuvreLines[0];
  const adjustedLine = {
    ...template,
    quantity,
    // The unit price is a whole-FCFA reference value; the line total remains
    // authoritative when the taxi amount cannot be split evenly.
    unitPrice: Math.round(adjustedTotal / quantity),
    total: adjustedTotal,
  };

  const lines = [];
  price.lines.forEach((line, cursor) => {
    if (cursor === index) lines.push(adjustedLine);
    if (!isManoeuvre(line)) lines.push(line);
  });
  return {
    ...price,
    lines,
    total: price.total === null ? null : price.total + taxiAmount,
    ...(price.discountLabel ? { discountLabel: taxiDiscountLabel(price, taxiAmount > 0) } : {}),
  };
}

const taxiExcluded = ' · hors frais de taxi';

// Une remise en % porte sur le montant avant les frais de taxi : le devis doit le dire.
function taxiDiscountLabel(price, hasTaxi) {
  const label = price.discountLabel.replace(taxiExcluded, '');
  return hasTaxi && price.discountType === 'pct' && price.discount > 0
    ? `${label}${taxiExcluded}`
    : label;
}

export function removeTaxiFromManoeuvrePrice(price, taxiAmount) {
  return applyTaxiToManoeuvrePrice(price, -taxiAmount);
}
