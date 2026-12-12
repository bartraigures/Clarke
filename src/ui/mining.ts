// The mining panel: shown while landed. With gear fitted it shows the rock,
// the site's grade, the dig rate, the hold, the time to fill it and what the
// ore would fetch at the best refinery, and a start/stop button (key 4).
// Without gear it says where gear is fitted. The figures come from
// src/sim/mining.ts; the lines are made by miningLines (no DOM) so they can
// be tested on their own.
//
// Element ids: #mine (the panel), #mine-go (start/stop), #mine-read (the lines).
import { ROCK_NAME, compositionOf, type MiningSite } from '../sim/mining';
import { fmtDuration } from './format';
import { fmtCr, fmtTonnes } from './tradeview';

export interface MiningView {
  bodyName: string;
  /** Gear fitted. */
  gear: boolean;
  /** Where gear can be fitted (names), for the no-gear line. */
  yards: string[];
  /** Standing on a base's pad (no digging there). */
  onPad: boolean;
  site: MiningSite | null;
  on: boolean;
  holdUsed: number;
  holdCapacity: number;
  /** Ore of this site's kind aboard, tonnes. */
  oreAboard: number;
  /** Best refinery in this system for a full hold of this ore, or null if none buys it. */
  refinery: { name: string; value: number } | null;
  note: string;
}

const esc = (s: string) => s.replace(/[<&>]/g, (c) => (c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;'));

/** The panel's lines (HTML), and the button's label (null: no button). */
export function miningLines(v: MiningView): { lines: string[]; button: string | null } {
  const lines = [`<b>MINING</b>  ${esc(v.bodyName)}`];
  if (!v.gear) {
    lines.push('No mining gear fitted.');
    lines.push(v.yards.length ? `Fitted at ${esc(v.yards.join(', '))} (b: station services).` : 'Gear is fitted at the yards of developed stations (b: station services).');
    return { lines, button: null };
  }
  if (!v.site) {
    lines.push('Nothing here to dig.');
    return { lines, button: null };
  }
  const s = v.site, c = compositionOf(s.rock);
  const room = Math.max(0, v.holdCapacity - v.holdUsed);
  lines.push(`rock ${ROCK_NAME[s.rock]}   grade <b>${(s.grade * 100).toFixed(0)}%</b>`);
  lines.push(`  ${(c.volatiles * 100).toFixed(1)}% volatiles, ${(c.silicates * 100).toFixed(0)}% silicates, ${(c.ironNickel * 100).toFixed(1)}% nickel-iron`);
  lines.push(`rate <b>${s.rate >= 10 ? s.rate.toFixed(0) : s.rate.toFixed(2)} t/h</b>   ${(s.energy / 1000).toFixed(0)} kJ/kg`);
  lines.push(`hold ${fmtTonnes(v.holdUsed)} / ${fmtTonnes(v.holdCapacity)} t   ${room < 1 ? '<b>FULL</b>' : `full in ${fmtDuration((room / s.rate) * 3600)}`}`);
  if (v.refinery) lines.push(`a full hold of ore: ${fmtCr(v.refinery.value)} at ${esc(v.refinery.name)}`);
  else lines.push('no refinery in this system buys this ore');
  if (v.onPad) lines.push('On a pad: move off the apron to dig.');
  lines.push(v.on ? '<span class="ok">DIGGING</span>   4: stop' : `stopped   4: dig${v.oreAboard ? `   (${fmtTonnes(v.oreAboard)} t aboard)` : ''}`);
  if (v.note) lines.push(`<b>${esc(v.note)}</b>`);
  return { lines, button: v.onPad || room < 1 ? null : v.on ? 'Stop' : 'Dig' };
}

export function createMiningPanel(onToggle: () => void) {
  const box = document.createElement('div');
  box.id = 'mine';
  box.style.display = 'none';
  box.innerHTML = `<div id="mine-read" class="read"></div><button id="mine-go" title="Start or stop digging (4)"></button>`;
  document.body.append(box);
  const read = box.querySelector<HTMLElement>('#mine-read')!;
  const go = box.querySelector<HTMLButtonElement>('#mine-go')!;
  go.addEventListener('click', () => {
    go.blur(); // hand the keyboard back to the game
    onToggle();
  });
  let last = '';
  return {
    show(on: boolean) {
      box.style.display = on ? '' : 'none';
    },
    draw(v: MiningView) {
      const { lines, button } = miningLines(v);
      const html = lines.join('\n');
      if (html !== last) read.innerHTML = last = html;
      go.style.display = button ? '' : 'none';
      if (button) go.textContent = button;
    },
  };
}
