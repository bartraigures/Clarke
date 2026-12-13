// For tests (Node only; nothing in the game imports this): a height map as
// installed in public/textures (<name>_height.json + .bin), and a unit map as
// installed in public/data (<name>_units.json + .bin), read from disk as
// main.ts fetches them.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
// @ts-expect-error Node's own module, as above.
import { inflateSync } from 'node:zlib';
import type { HeightMap } from './surface';
import { unitMapOf, type UnitMap } from './liquid';

const cache = new Map<string, HeightMap>();

export function installedHeightMap(name: string): HeightMap {
  let m = cache.get(name);
  if (!m) {
    const info = JSON.parse(readFileSync(new URL(`../../public/textures/${name}_height.json`, import.meta.url), 'utf8'));
    const bin = readFileSync(new URL(`../../public/textures/${name}_height.bin`, import.meta.url));
    const data = new Uint16Array(bin.buffer, bin.byteOffset, bin.byteLength / 2);
    if (data.length !== info.width * info.height) throw new Error(`${name}_height.bin: ${data.length} samples, expected ${info.width * info.height}`);
    cache.set(name, (m = { width: info.width, height: info.height, base: info.base, scale: info.scale, data }));
  }
  return m;
}

const unitCache = new Map<string, UnitMap>();

/** A unit map as installed in public/data (<name>_units.json + .bin and <name>_shore.bin, zlib-deflated), read from disk as main.ts fetches it. */
export function installedUnitMap(name: string): UnitMap {
  let m = unitCache.get(name);
  if (!m) {
    const info = JSON.parse(readFileSync(new URL(`../../public/data/${name}_units.json`, import.meta.url), 'utf8'));
    const cells = inflateSync(readFileSync(new URL(`../../public/data/${name}_units.bin`, import.meta.url)));
    const shore = inflateSync(readFileSync(new URL(`../../public/data/${name}_shore.bin`, import.meta.url)));
    unitCache.set(name, (m = unitMapOf(info, new Uint8Array(cells.buffer, cells.byteOffset, cells.byteLength), new Int8Array(shore.buffer, shore.byteOffset, shore.byteLength))));
  }
  return m;
}
