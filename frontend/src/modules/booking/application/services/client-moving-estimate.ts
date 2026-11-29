import type { Draft } from '../booking-draft';

export function synchronizeClientMovingEstimate(
  draft: Draft,
  estimate: { volume: number; trips: number; crew: number },
): Draft {
  const hasEstimate = estimate.volume > 0 && estimate.trips > 0;
  const estimatedTrips = hasEstimate ? estimate.trips : 1;
  const labour = hasEstimate ? estimate.crew : 0;
  const inventoryCrew = 0;

  if (
    draft.estimatedTrips === estimatedTrips &&
    draft.options.labour === labour &&
    draft.inventory.crew === inventoryCrew
  )
    return draft;

  return {
    ...draft,
    estimatedTrips,
    options: { ...draft.options, labour },
    inventory: { ...draft.inventory, crew: inventoryCrew },
  };
}
