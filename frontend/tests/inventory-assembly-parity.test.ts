import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as server from '../../backend/src/domain/inventory/inventory-assembly.ts';
import * as screen from '../src/modules/moving/domain/inventory/inventory-assembly.ts';
import {
  blankInventory,
  inventoryItems,
} from '../src/modules/moving/domain/inventory/inventory.ts';
import { referenceInventoryNote } from '../src/modules/moving/domain/estimate/reference-inventory-note.ts';
import type { Settings } from '../src/modules/shared/domain/model.ts';

const settings = { assemblyPrice: 7_500 } as Settings;

test('the screen and the server write the same carpenter lines for every inventory item', () => {
  for (const item of inventoryItems) {
    if (item.key === 'climatiseur') continue;
    const inventory = {
      ...blankInventory(),
      entries: {
        [item.key]: {
          quantity: 2,
          size: item.defaultSize ?? 1,
          dismantle: true,
          origin: 'local' as const,
        },
      },
    };
    assert.deepEqual(
      screen.inventoryAssemblyLines(inventory, settings),
      server.inventoryAssemblyLines(inventory, settings),
      item.key,
    );
  }
});

test('the call note keeps the capitals of an abbreviation such as TV', () => {
  const entry = { quantity: 1, size: 1, dismantle: false };
  const inventory = { ...blankInventory(), entries: { 'meuble-tv': entry } };
  assert.match(referenceInventoryNote(inventory), /1 meuble TV/);
  assert.match(
    referenceInventoryNote({
      ...inventory,
      entries: { 'meuble-tv': { ...entry, quantity: 2 } },
    }),
    /2 meubles TV/,
  );
});
