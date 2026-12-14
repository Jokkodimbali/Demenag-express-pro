import assert from 'node:assert/strict';
import test from 'node:test';
import { MovingService } from '../src/application/services/moving/moving.js';
import { calculatePrice } from '../src/domain/pricing/pricing.js';
import { applyTaxiToManoeuvrePrice } from '../../shared/quote-taxi-allocation.js';
import type {
  Booking,
  BookingInput,
  Catalogue,
  RouteTicket,
  User,
} from '../src/domain/shared/model.js';
import type {
  BookingRepository,
  CatalogueRepository,
  RouteTicketCodec,
} from '../src/application/ports/index.js';

const now = new Date('2026-10-26T12:00:00.000Z');
const route = {
  id: 'route-1',
  from: [14.7, -17.4],
  to: [14.8, -17.3],
  distanceKm: 20,
  expiresAt: new Date(+now + 60_000).toISOString(),
} as RouteTicket;
const catalogue = {
  vehicles: [{ id: 'sprinter', name: 'Sprinter', prices: [30000, 37000, 44000] }],
  settings: {
    bookingsEnabled: true,
    maxAdvanceDays: 365,
    minNoticeHours: 0,
    maxTrips: 20,
    maxOptions: 20,
    enabledSlots: [{ label: 'Matin', startHour: 8 }],
    distanceBounds: [15, 25, 35],
    labourPrice: 6000,
    assemblyPrice: 15000,
  },
} as unknown as Catalogue;
const client: User = { id: 'client-1', name: 'Client', phone: '+221770000003', role: 'client' };
const admin: User = { ...client, id: 'admin-1', role: 'admin' };
const input: BookingInput = {
  vehicleId: 'sprinter',
  routeId: route.id,
  customerName: 'Client',
  customerPhone: client.phone,
  fromAddress: 'Dakar',
  toAddress: 'Rufisque',
  date: '2026-10-27',
  timeSlot: '08:00',
  options: { labour: 0, desk: 0, wardrobe: 0, bed: 0 },
  notes: '',
  requestId: 'request-1',
};

function setup() {
  let saved: Booking | null = null;
  let id = 0;
  const service = new MovingService(
    {
      create: async (booking: Booking) => (saved = booking),
      find: async () => saved,
      update: async (booking: Booking) => (saved = booking),
      findByRequestId: async (_user: string, request: string) =>
        request === 'replayed' ? saved : null,
      list: async () => [],
    } as unknown as BookingRepository,
    {
      get: async () => catalogue,
      listTollPoints: async () => [],
    } as unknown as CatalogueRepository,
    { find: () => route } as unknown as RouteTicketCodec,
    {} as never,
    {} as never,
    { now: () => now },
    { next: () => `12345678-1234-4234-8234-${String(++id).padStart(12, '0')}` },
  );
  return { service, saved: () => saved! };
}

test('a client cannot change the distance used for the price', async () => {
  const { service, saved } = setup();
  await service.create(client, { ...input, distanceKmOverride: 0 });
  assert.equal(saved().distanceKm, 20);
  assert.equal(saved().estimate.total, 37000);
  await service.updateClientRequest(
    client,
    saved().id,
    { ...input, distanceKmOverride: 0 },
    saved().version,
  );
  assert.equal(saved().estimate.total, 37000);
});

test('an administrator keeps the right to set the distance, kept on client edit', async () => {
  const { service, saved } = setup();
  await service.create(admin, { ...input, distanceKmOverride: 40, requestId: 'admin' });
  assert.equal(saved().distanceKm, 40);
  Object.assign(saved(), { userId: client.id, status: 'pending' });
  await service.updateClientRequest(client, saved().id, input, saved().version);
  assert.equal(saved().distanceKm, 40);
});

test('a replayed booking request is not reported as newly created', async () => {
  const { service } = setup();
  let created = 0;
  await service.create(client, input, () => created++);
  await service.create(client, { ...input, requestId: 'replayed' }, () => created++);
  assert.equal(created, 1);
});

test('a one-character custom line is accepted and a taxi discount says what it excludes', () => {
  const vehicle = catalogue.vehicles[0]!;
  const price = calculatePrice(
    vehicle,
    catalogue.settings,
    20,
    { labour: 2, desk: 0, wardrobe: 0, bed: 0 },
    1,
    null,
    10,
    [{ label: 'X', quantity: 1, unitPrice: 1000 }],
    undefined,
    undefined,
    'pct',
  );
  assert.ok(price.lines.some((line) => line.label === 'X'));
  assert.equal(
    applyTaxiToManoeuvrePrice(price, 5000).discountLabel,
    'Remise (10 %) · hors frais de taxi',
  );
  assert.equal(applyTaxiToManoeuvrePrice(price, 0).discountLabel, 'Remise (10 %)');
});
