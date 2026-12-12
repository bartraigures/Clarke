// The player manual (public/manual/*.html) has a key reference table written
// by hand from ui/controlsdata.ts. This test keeps it honest: every key cap in
// CONTROL_GROUPS (and every key, by its cap label) must appear as a <kbd> in
// the manual's key table, so a new key cannot go undocumented.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONTROL_GROUPS, capLabel, entryCaps } from './ui/controlsdata';

const DIR = new URL('../public/manual/', import.meta.url);

const decode = (s: string) =>
  s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();

/** The <kbd> contents of every key table (table id="keytable") in the manual pages. */
function tableCaps(): Set<string> {
  const caps = new Set<string>();
  for (const f of (readdirSync(DIR) as string[]).filter((n) => n.endsWith('.html'))) {
    const html: string = readFileSync(new URL(f, DIR), 'utf8');
    for (const t of html.matchAll(/<table[^>]*\bid="keytable"[^>]*>([\s\S]*?)<\/table>/g)) {
      for (const k of t[1].matchAll(/<kbd[^>]*>([\s\S]*?)<\/kbd>/g)) caps.add(decode(k[1]).toLowerCase());
    }
  }
  return caps;
}

describe('the manual\'s key table', () => {
  const caps = tableCaps();

  it('exists', () => {
    expect(caps.size).toBeGreaterThan(20);
  });

  it('shows every key cap of the controls table', () => {
    const missing: string[] = [];
    for (const g of CONTROL_GROUPS) {
      for (const e of g.entries) {
        const want = [...entryCaps(e), ...e.keys.map(capLabel)];
        for (const c of want) if (!caps.has(c.toLowerCase())) missing.push(`${g.title}: ${c} (${e.text})`);
      }
    }
    expect(missing).toEqual([]);
  });
});
