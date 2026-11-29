import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpApi, ApiError } from '../src/modules/shared/adapters/http-api.ts';

test('Une session refusée est signalée, contrairement aux identifiants incorrects', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ message: 'Refusé' }), { status: 401 });
  try {
    const api = createHttpApi('/api');
    let expired = 0;
    const unsubscribe = api.onSessionExpired!(() => {
      expired++;
    });
    await assert.rejects(api.login('771234567', 'incorrect'), ApiError);
    await assert.rejects(api.changePassword('incorrect', 'nouveau'), ApiError);
    assert.equal(expired, 0);
    await assert.rejects(api.driverProfile(), ApiError);
    assert.equal(expired, 1);
    unsubscribe();
    await assert.rejects(api.driverBookings(), ApiError);
    assert.equal(expired, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Une panne réseau ou un accès interdit ne déconnecte pas la session', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const api = createHttpApi('/api');
    let expired = 0;
    api.onSessionExpired!(() => {
      expired++;
    });
    globalThis.fetch = async () => new Response('{}', { status: 403 });
    await assert.rejects(api.driverProfile(), ApiError);
    globalThis.fetch = async () => {
      throw new TypeError('offline');
    };
    await assert.rejects(api.driverProfile(), ApiError);
    assert.equal(expired, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Une estimation annulée pendant la lecture JSON conserve son erreur d’annulation', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) =>
    ({
      status: 200,
      ok: true,
      json: () =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    }) as Response;
  try {
    const api = createHttpApi('/api');
    const controller = new AbortController();
    const estimate = api.estimate(
      'sprinter',
      'route-test',
      { labour: 2, desk: 0, wardrobe: 0, bed: 0 },
      controller.signal,
      { fromFloor: 0, toFloor: 0, fromLift: false, toLift: false },
      1,
      12,
      '2026-12-10',
      true,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await assert.rejects(
      estimate,
      (error: unknown) => error instanceof Error && error.name === 'AbortError',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('La connexion employé envoie le téléphone et le mot de passe initial', async () => {
  const originalFetch = globalThis.fetch;
  let sentBody = '';
  globalThis.fetch = async (_input, init) => {
    sentBody = String(init?.body ?? '');
    return new Response(
      JSON.stringify({
        id: 'employee-1',
        name: 'Employé test',
        phone: '+221771234567',
        role: 'driver',
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } },
    );
  };
  try {
    const api = createHttpApi('/api');
    const user = await api.login('771234567', 'Initial-Password-2026');
    assert.deepEqual(JSON.parse(sentBody), {
      identifier: '771234567',
      password: 'Initial-Password-2026',
    });
    assert.equal(user.role, 'driver');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Le brouillon de devis administrateur est lu, enregistré et supprimé par API', async () => {
  const originalFetch = globalThis.fetch;
  const requests: { url: string; method: string; body?: unknown }[] = [];
  const draft = { draft: { customerName: 'Awa' }, quoteConfig: { trips: 2 }, tollLines: [] };
  globalThis.fetch = async (input, init) => {
    const method = init?.method ?? 'GET';
    requests.push({
      url: String(input),
      method,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return method === 'GET'
      ? new Response(JSON.stringify({ draft }), { status: 200 })
      : new Response(null, { status: 204 });
  };
  try {
    const api = createHttpApi('/api');
    assert.deepEqual(await api.adminQuoteDraft(), draft);
    await api.saveAdminQuoteDraft(draft);
    await api.clearAdminQuoteDraft();
    assert.deepEqual(requests, [
      { url: '/api/admin/quote-draft', method: 'GET', body: undefined },
      { url: '/api/admin/quote-draft', method: 'PUT', body: { draft } },
      { url: '/api/admin/quote-draft', method: 'DELETE', body: undefined },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('la vérification client de disponibilité interroge l’API automatiquement avec les choix courants', async () => {
  const originalFetch = globalThis.fetch;
  let sentRequest: { url: string; method?: string; body?: unknown; signal?: AbortSignal } | null =
    null;
  globalThis.fetch = async (input, init) => {
    sentRequest = {
      url: String(input),
      method: init?.method,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init?.signal ?? undefined,
    };
    return new Response(
      JSON.stringify({
        available: false,
        message: 'Le véhicule est déjà réservé sur cette heure.',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  try {
    const api = createHttpApi('/api');
    const controller = new AbortController();
    const availability = await api.checkClientVehicleSlotAvailability(
      {
        vehicleId: 'vehicle-1',
        date: '2026-11-29',
        timeSlot: '08:00',
        bookingId: '123e4567-e89b-42d3-a456-426614174000',
      },
      controller.signal,
    );
    assert.deepEqual(availability, {
      available: false,
      message: 'Le véhicule est déjà réservé sur cette heure.',
    });
    assert.deepEqual(sentRequest, {
      url: '/api/bookings/availability',
      method: 'POST',
      body: {
        vehicleId: 'vehicle-1',
        date: '2026-11-29',
        timeSlot: '08:00',
        bookingId: '123e4567-e89b-42d3-a456-426614174000',
      },
      signal: controller.signal,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
