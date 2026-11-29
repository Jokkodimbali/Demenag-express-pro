import assert from 'node:assert/strict';
import test from 'node:test';
import { blankDraft } from '../src/modules/booking/application/booking-draft.ts';
import { buildBookingSubmission } from '../src/modules/booking/application/services/booking-submission.ts';
import { synchronizeClientMovingEstimate } from '../src/modules/booking/application/services/client-moving-estimate.ts';

test('la réservation client enregistre les rotations et manœuvres calculées', () => {
  const draft = blankDraft();
  draft.estimatedTrips = 1;
  draft.options.labour = 2;
  draft.inventory.crew = 3;

  const synchronized = synchronizeClientMovingEstimate(draft, {
    volume: 31.5,
    trips: 4,
    crew: 6,
  });

  assert.equal(synchronized.estimatedTrips, 4);
  assert.equal(synchronized.options.labour, 6);
  assert.equal(synchronized.inventory.crew, 0);

  const submission = buildBookingSubmission({
    draft: synchronized,
    routeId: 'route-test',
    administrativeQuote: false,
    quoteTrips: 1,
    notes: '',
    questionnaireAnswers: [],
    workPlan: [],
  });
  assert.equal(submission.trips, 4);
  assert.equal(submission.options.labour, 6);
});

test('vider l’inventaire remet à zéro les estimations client précédentes', () => {
  const draft = blankDraft();
  draft.estimatedTrips = 5;
  draft.options.labour = 6;
  draft.inventory.crew = 6;

  const synchronized = synchronizeClientMovingEstimate(draft, {
    volume: 0,
    trips: 0,
    crew: 0,
  });

  assert.equal(synchronized.estimatedTrips, 1);
  assert.equal(synchronized.options.labour, 0);
  assert.equal(synchronized.inventory.crew, 0);
});

test('une estimation déjà synchronisée ne remplace pas le brouillon', () => {
  const draft = blankDraft();
  draft.estimatedTrips = 3;
  draft.options.labour = 5;
  draft.inventory.crew = 0;

  assert.equal(synchronizeClientMovingEstimate(draft, { volume: 25, trips: 3, crew: 5 }), draft);
});
