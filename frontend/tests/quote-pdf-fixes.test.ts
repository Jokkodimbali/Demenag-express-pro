import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { downloadQuote } from '../src/modules/admin/quotes/adapters/quote-pdf';
import { defaultQuoteTerms } from '../src/modules/moving/domain/quote-terms';
import type { Booking, Quote, Settings } from '../src/modules/shared/domain/model';

const pixel =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';
const booking = {
  reference: 'DE-TEST',
  customerName: 'Aïssatou Ndiaye-Sène Fall',
  phone: '+221770000000',
  vehicle: { id: 'sprinter', name: 'Mercedes Sprinter' },
  fromAddress: 'Dakar',
  toAddress: 'Rufisque',
  distanceKm: 60,
  date: '2026-11-10',
  timeSlot: '09:00',
} as unknown as Booking;
const settings = {
  distanceBounds: [15, 25, 35],
  quoteValidityDays: 15,
  quoteTerms: defaultQuoteTerms,
  invoiceLogo: pixel,
  invoiceStamp: pixel,
  invoiceSignature: pixel,
  paymentWave: false,
} as unknown as Settings;
const quote = {
  id: 'q',
  reference: 'DV-TEST',
  kind: 'provisional',
  createdAt: '2026-11-03T00:00:00.000Z',
  notes: '',
  billingMode: 'complete',
  tolls: [{ tollPointId: 't', label: 'Péage Rufisque', quantity: 2, unitPrice: 3000 }],
  price: {
    lines: [
      {
        label: 'Transport Sprinter · plus de 35 km, prix à fixer (chargement et déchargement)',
        quantity: 1,
        unitPrice: 0,
        total: 0,
      },
    ],
    total: null,
    discount: 0,
    tier: 3,
    trips: 1,
    currency: 'XOF',
  },
} as unknown as Quote;

async function text(value: Quote) {
  const blob = await downloadQuote(booking, value, settings);
  const pdf = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let index = 1; index <= pdf.numPages; index++) {
    const content = await (await pdf.getPage(index)).getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  return pages.join(' ').replace(/\s+/gu, ' ');
}

test('le PDF garde le nom complet, une seule validité et les seules conditions utiles', async () => {
  const content = await text(quote);
  assert.match(content, /Fall/u);
  assert.match(content, /valable 15 jours à compter/u);
  assert.doesNotMatch(content, /30 jours/u);
  assert.doesNotMatch(content, /Location avec chauffeur/u);
  assert.match(content, /non inclus dans le total/u);
  assert.doesNotMatch(content, /(?<![\d ])0 FCFA/u);
  assert.match(content, /À fixer/u);
});

test('les conditions de location restent sur la formule Économique', async () => {
  const content = await text({ ...quote, billingMode: 'driver-rental' } as Quote);
  assert.match(content, /Location avec chauffeur/u);
});
