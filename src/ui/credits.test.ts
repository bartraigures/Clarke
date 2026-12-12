import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { mdToHtml } from './credits';

describe('credits', () => {
  it('turns both credits files into html with their licences and links', () => {
    for (const f of ['public/textures/CREDITS.md', 'public/data/CREDITS.md']) {
      const html = mdToHtml(readFileSync(f, 'utf8'));
      expect(html).toMatch(/<h1>/);
      expect(html).toMatch(/<a href="https?:/);
      expect(html).not.toMatch(/<script/i);
    }
    expect(mdToHtml(readFileSync('public/data/CREDITS.md', 'utf8'))).toMatch(/CC BY-SA 4\.0/);
  });
  it('escapes html in the source', () => {
    expect(mdToHtml('a <b>x</b> & y')).toBe('<p>a &lt;b&gt;x&lt;/b&gt; &amp; y</p>');
  });
});
