import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inventoryEstimateUpdates,
  summarizeCallInventory,
} from '../src/modules/booking/application/services/call-inventory-policy.ts';
import {
  nextVariantSize,
  referenceItemSubline,
} from '../src/modules/booking/components/CallInventoryWidgets.tsx';
import { inventoryVolumes } from '../src/modules/moving/domain/estimate/moving-estimate-inventory.ts';
import { blankInventory } from '../src/modules/moving/domain/inventory/inventory.ts';

const piano = {
  id: 'piano',
  label: 'piano',
  quantity: 2,
  cL: 200,
  cW: 100,
  cH: 150,
};

test('the counted volume uses the dimensions typed for another object', () => {
  const inventory = { ...blankInventory(), custom: [piano] };
  const estimated = Object.values(inventoryVolumes(inventory)).reduce((a, b) => a + b, 0);
  assert.equal(estimated, 6);
  assert.equal(summarizeCallInventory(inventory).countedObjectVolume, 6);
});

test('the line of another object shows the volume computed from its dimensions', () => {
  const definition = {
    key: 'custom',
    label: 'piano',
    plural: 'piano',
    section: 'Autres objets',
    hasFormat: true,
  };
  assert.match(referenceItemSubline(definition, 1, 'medium', false, 2, 3), /≈ 6,00 m³/);
});

test('in manual mode the inventory no longer changes crew or trips', () => {
  const estimate = { volume: 10, crew: 4, trips: 3 };
  assert.deepEqual(inventoryEstimateUpdates(estimate, false), { crew: 4, trips: 3 });
  assert.deepEqual(inventoryEstimateUpdates(estimate, true), {
    crew: undefined,
    trips: undefined,
  });
});

test('adding another size never goes beyond the sizes that have a price', () => {
  assert.equal(nextVariantSize('lit', 2), 3);
  assert.equal(nextVariantSize('lit', 4), 3);
  assert.equal(nextVariantSize('armoire', 8), 7);
  assert.equal(nextVariantSize('salon', 10), 9);
  assert.equal(nextVariantSize('table-manger', 12), 11);
});
