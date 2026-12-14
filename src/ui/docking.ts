// The docking display: a target cross showing where the station's port is and
// how it is drifting, as seen looking out along the ship's nose, with the
// numbers a pilot flies by.
import { CAPTURE, type Approach } from '../sim/docking';
import { portMenuHtml, type PortMenu } from './plan';

/** Which port the readout names: one booked from the Port menu, the docking autopilot's, or just the nearest. */
export type PortLabel = 'booked' | 'autopilot' | 'nearest';

export function createDockingDisplay() {
  const box = document.getElementById('dock')!;
  box.innerHTML = `<canvas width="440" height="440"></canvas><div class="read"></div>
    <div class="ports" style="display:none;pointer-events:auto;margin-top:4px;font-size:11px">Port <select style="width:190px;font-size:11px" title="Which port to dock at (g). Nearest free (auto): the nearest port no ship holds. Choosing one books it, so no other ship is given it; taken ports are listed but cannot be chosen"></select></div>`;
  const canvas = box.querySelector('canvas')!;
  const read = box.querySelector<HTMLElement>('.read')!;
  const portsRow = box.querySelector<HTMLElement>('.ports')!;
  const portSel = portsRow.querySelector('select')!;
  let portHtml = '';
  let onChoose: ((value: string) => void) | null = null;
  portSel.addEventListener('change', () => { onChoose?.(portSel.value); portSel.blur(); });
  // Typing while the menu has focus must not fly the ship.
  portSel.addEventListener('keydown', (e) => e.stopPropagation());
  const g = canvas.getContext('2d')!;
  const S = 440, C = S / 2, R = 200;

  function draw(ap: Approach, flags: { fine: boolean; hold: boolean; docked: boolean; note: string; matchRoll?: boolean; portLabel?: PortLabel }) {
    g.clearRect(0, 0, S, S);
    g.lineWidth = 2;
    g.strokeStyle = '#2c6a5c';
    g.beginPath();
    g.arc(C, C, R, 0, Math.PI * 2);
    g.moveTo(C - R, C); g.lineTo(C + R, C);
    g.moveTo(C, C - R); g.lineTo(C, C + R);
    g.stroke();
    g.beginPath();
    g.arc(C, C, R / 2, 0, Math.PI * 2);
    g.strokeStyle = '#1d4a41';
    g.stroke();

    // Sideways scale: the ring's edge is this many metres off the nose line.
    const miss = Math.hypot(ap.target.y, ap.target.z);
    const full = [2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000].find((f) => f >= miss * 1.25) ?? 10000;
    const k = R / full;
    // Screen right is the ship's starboard (-y); screen up is the ship's up (+z).
    const x = C - ap.target.y * k, y = C - ap.target.z * k;
    const inFront = ap.target.x > 0;
    // Where the port will appear to be in ten seconds.
    g.strokeStyle = '#ffcf8a';
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - ap.targetVel.y * 10 * k, y - ap.targetVel.z * 10 * k);
    g.stroke();
    g.fillStyle = inFront ? '#58c8ff' : '#7a5050';
    g.beginPath();
    g.arc(Math.max(8, Math.min(S - 8, x)), Math.max(8, Math.min(S - 8, y)), 9, 0, Math.PI * 2);
    g.fill();

    // Alignment: a cross that sits in the middle when the nose points straight down the port's axis.
    const deg = R / 15; // ring edge = 15 degrees out of line
    const ax = C - Math.max(-15, Math.min(15, ap.yaw)) * deg, ay = C - Math.max(-15, Math.min(15, ap.pitch)) * deg;
    g.strokeStyle = ap.angle <= CAPTURE.angle ? '#7dffb0' : '#ff7d6a';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(ax - 16, ay); g.lineTo(ax + 16, ay);
    g.moveTo(ax, ay - 16); g.lineTo(ax, ay + 16);
    g.stroke();

    g.fillStyle = '#6f8a7e';
    g.font = '20px ui-monospace, Menlo, monospace';
    g.fillText(`ring ${full} m / 15°`, 10, S - 12);

    const ok = (good: boolean, text: string) => `<span class="${good ? 'ok' : 'bad'}">${text}</span>`;
    const drift = Math.hypot(ap.driftX, ap.driftY);
    read.innerHTML = flags.docked
      ? `<b>DOCKED</b> at ${ap.station.def.name}, port ${ap.port.name ?? ''}\nu: undock`
      : [
          `<b>${ap.station.def.name}</b>  ${flags.portLabel === 'nearest' ? 'nearest port' : 'port'} ${ap.port.name ?? ''}${flags.portLabel === 'booked' ? ' (booked)' : flags.portLabel === 'autopilot' ? ' (autopilot)' : ''}  ${ap.range < 1000 ? `${ap.range.toFixed(1)} m` : `${(ap.range / 1000).toFixed(2)} km`}`,
          `closing ${ok(ap.range > 30 || Math.abs(ap.closing) <= CAPTURE.speed, `${ap.closing.toFixed(2)} m/s`)}   drift ${ok(ap.range > 30 || drift <= CAPTURE.speed / 2, `${drift.toFixed(2)} m/s`)}`,
          `off line ${miss.toFixed(1)} m   out of true ${ok(ap.angle <= CAPTURE.angle, `${ap.angle.toFixed(1)}°`)}`,
          `latches take ${CAPTURE.speed} m/s, ${CAPTURE.angle}°${flags.matchRoll ? `, ${CAPTURE.turn}°/s of twist` : ''}`,
          ...(flags.matchRoll ? [`turning with it: ${ok(ap.turnError <= CAPTURE.turn, `${ap.turnError.toFixed(2)}°/s off`)}   (it rolls ${ap.spin.toFixed(1)}°/s)`] : []),
          `${flags.fine ? '<b>FINE</b>' : 'coarse'}   hold ${flags.hold ? (flags.matchRoll ? 'on, <b>matching its roll</b>' : 'on') : '<b>OFF</b>'}${flags.note ? `   <b>${flags.note}</b>` : ''}`,
        ].join('\n');
  }

  return {
    show(on: boolean) {
      box.style.display = on ? '' : 'none';
    },
    draw,
    /** The Port menu under the readout (null: hidden); kept as it is while open. */
    ports(m: PortMenu | null, choose: (value: string) => void) {
      onChoose = choose;
      portsRow.style.display = m ? '' : 'none';
      if (!m || document.activeElement === portSel) return;
      const html = portMenuHtml(m);
      if (html !== portHtml) { portHtml = html; portSel.innerHTML = html; }
      if (portSel.value !== m.chosen) portSel.value = m.chosen;
    },
  };
}
