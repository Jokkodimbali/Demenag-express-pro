import type { Booking } from '../../../domain/shared/model.js';

// Chaque réservation fige les paramètres, images comprises (QR Wave, logo, tampon).
// Répétées sur toute une liste, elles pèsent plusieurs Mo : la liste ne les transporte pas.
export function withoutSnapshotImages(booking: Booking): Booking {
  if (!booking.pricingSettings) return booking;
  const pricingSettings = Object.fromEntries(
    Object.entries(booking.pricingSettings).filter(
      ([, value]) => !(typeof value === 'string' && value.startsWith('data:')),
    ),
  ) as NonNullable<Booking['pricingSettings']>;
  return { ...booking, pricingSettings };
}
