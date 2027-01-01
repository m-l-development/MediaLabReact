import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { clearCloudImages } from './auth.js';

test('Skybilder: samme hurtigbuffer som den nye appen tømmes, og manglende Cache API stopper ingenting', () => {
  const name = /const NAME = '([^']+)'/.exec(fs.readFileSync(new URL('../../../web/src/services/file-cache.ts', import.meta.url), 'utf8'))[1];
  const had = Object.getOwnPropertyDescriptor(globalThis, 'caches'), seen = [];
  try {
    Object.defineProperty(globalThis, 'caches', { configurable: true, writable: true, value: { delete: async n => { seen.push(n); return true; } } });
    clearCloudImages();
    assert.deepEqual(seen, [name]);
    Object.defineProperty(globalThis, 'caches', { configurable: true, writable: true, value: undefined });
    assert.doesNotThrow(clearCloudImages);
  } finally { if (had) Object.defineProperty(globalThis, 'caches', had); else delete globalThis.caches; }
});
