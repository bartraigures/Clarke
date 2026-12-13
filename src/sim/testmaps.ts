// For tests (Node only; nothing in the game imports this): a height map as
// installed in public/textures (<name>_height.json + .bin), read from disk as
// main.ts heightMap fetches it.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import type { HeightMap } from './surface';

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
