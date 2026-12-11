import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutSnapshotImages } from '../src/adapters/in/http/booking-list-payload.js';
import type { Booking } from '../src/domain/shared/model.js';

const qr = 'data:image/png;base64,AAAA';
const booking = (pricingSettings: unknown) => ({ id: 'b1', pricingSettings }) as unknown as Booking;

test('les listes ne transportent plus les images embarquées dans le tarif figé', () => {
  const source = booking({
    paymentQr: qr,
    invoiceLogo: qr,
    invoiceStamp: '/assets/cachet.png',
    invoiceSignature: null,
    maxTrips: 20,
  });
  const light = withoutSnapshotImages(source);
  assert.deepEqual(light.pricingSettings, {
    invoiceStamp: '/assets/cachet.png',
    invoiceSignature: null,
    maxTrips: 20,
  });
  assert.equal((source.pricingSettings as unknown as { paymentQr: string }).paymentQr, qr);
});

test('une réservation sans tarif figé reste inchangée', () => {
  const source = booking(undefined);
  assert.equal(withoutSnapshotImages(source), source);
});
