#!/usr/bin/env node
// Generate a concept render with the OpenAI image API.
//   node tools/concept.mjs <name> "<prompt>" [size]
// Saves art/concepts/<name>.png and art/concepts/<name>.txt (the prompt).
// Key: $OPENAI_API_KEY, else the file named by $OPENAI_KEY_FILE.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [name, prompt, size = '1536x1024'] = process.argv.slice(2);
if (!name || !prompt) {
  console.error('usage: concept.mjs <name> "<prompt>" [size]');
  process.exit(2);
}

// The key comes from OPENAI_API_KEY, or from the file named by OPENAI_KEY_FILE (kept out of the repository).
const keyFile = process.env.OPENAI_KEY_FILE;
if (!process.env.OPENAI_API_KEY && !keyFile) {
  console.error('set OPENAI_KEY_FILE to the file holding the OpenAI key (or OPENAI_API_KEY)');
  process.exit(2);
}
const key = (process.env.OPENAI_API_KEY ?? readFileSync(keyFile, 'utf8')).trim();
const model = process.env.OPENAI_IMAGE_MODEL ?? 'gpt-image-2.6-sunburst';

const res = await fetch('https://api.openai.com/v1/images/generations', {
  method: 'POST',
  headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model, prompt, size, quality: 'high', n: 1 }),
});
const body = await res.json();
if (!res.ok) {
  console.error(`OpenAI ${res.status}:`, body.error?.message ?? body);
  process.exit(1);
}

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'art', 'concepts');
mkdirSync(outDir, { recursive: true });
const item = body.data[0];
const png = item.b64_json
  ? Buffer.from(item.b64_json, 'base64')
  : Buffer.from(await (await fetch(item.url)).arrayBuffer());
writeFileSync(join(outDir, `${name}.png`), png);
writeFileSync(join(outDir, `${name}.txt`), `${model} ${size}\n\n${prompt}\n`);
console.log(`saved art/concepts/${name}.png (${png.length} bytes, ${model})`);
