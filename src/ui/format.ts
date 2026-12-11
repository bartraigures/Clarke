import { AU } from '../sim/sol';

export function fmtDist(m: number): string {
  const a = Math.abs(m);
  if (a < 1e4) return `${m.toFixed(1)} m`;
  if (a < 1e10) return `${(m / 1e3).toLocaleString('en', { maximumFractionDigits: 0 })} km`;
  return `${(m / AU).toFixed(4)} AU`;
}

export function fmtDuration(s: number): string {
  if (!Number.isFinite(s)) return 'never';
  if (s < 0) return `-${fmtDuration(-s)}`;
  if (s < 60) return `${s.toFixed(0)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, '0')}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  if (s < 86400 * 400) return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
  return `${(s / (86400 * 365.25)).toFixed(2)} yr`;
}

export function fmtSpeed(v: number): string {
  return Math.abs(v) < 1000 ? `${v.toFixed(1)} m/s` : `${(v / 1e3).toFixed(3)} km/s`;
}
