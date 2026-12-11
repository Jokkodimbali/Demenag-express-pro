import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withCatalogueImages } from '../src/modules/shared/application/presentation/pdf-settings-images';
import type { Settings } from '../src/modules/shared/domain/model';

const settings = (value: object) => value as unknown as Settings;
const current = settings({ paymentQr: 'qr-actuel', invoiceLogo: 'logo-actuel', maxTrips: 5 });

test('le PDF reprend les images actuelles quand la liste ne les contient pas', () => {
  assert.deepEqual(withCatalogueImages(settings({ maxTrips: 20 }), current), {
    maxTrips: 20,
    paymentQr: 'qr-actuel',
    invoiceLogo: 'logo-actuel',
  });
});

test('une image figée ou volontairement retirée est conservée', () => {
  assert.deepEqual(
    withCatalogueImages(settings({ paymentQr: null, invoiceLogo: 'logo-fige' }), current),
    { paymentQr: null, invoiceLogo: 'logo-fige' },
  );
});
