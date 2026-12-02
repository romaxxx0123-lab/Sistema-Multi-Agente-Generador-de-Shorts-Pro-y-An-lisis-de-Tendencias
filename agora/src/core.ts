// Núcleo: tiempo, azar determinista, utilidades y crónica.

export const TILE = 2;
export const MAP = 96;                       // tiles por lado
export const WORLD = MAP * TILE;             // unidades de mundo
export const TICKS_PER_DAY = 96;             // 1 tick = 15 min simulados
export const DAYS_PER_YEAR = 72;
export const TICKS_PER_YEAR = TICKS_PER_DAY * DAYS_PER_YEAR;

export class RNG {
  private s: number;
  constructor(seed = 12345) { this.s = (seed >>> 0) || 1; }
  next(): number {
    let x = this.s;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    this.s = x >>> 0;
    return this.s / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(a: number, b: number) { return a + Math.floor(this.next() * (b - a + 1)); }
  chance(p: number) { return this.next() < p; }
  pick<T>(arr: readonly T[]): T { return arr[Math.min(arr.length - 1, Math.floor(this.next() * arr.length))]; }
  gauss(m = 0, sd = 1) {
    const u = Math.max(1e-9, 1 - this.next()), v = this.next();
    return m + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  shuffle<T>(a: T[]): T[] { for (let i = a.length - 1; i > 0; i--) { const j = this.int(0, i); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);
export const hourOf = (tick: number) => ((tick % TICKS_PER_DAY) / TICKS_PER_DAY) * 24;
export const dayOf = (tick: number) => Math.floor(tick / TICKS_PER_DAY);
export const yearOf = (tick: number) => Math.floor(tick / TICKS_PER_YEAR);
export const isNight = (tick: number) => { const h = hourOf(tick); return h < 6.2 || h > 20.5; };

export function fmtDate(tick: number) {
  const y = yearOf(tick) + 1;
  const d = Math.floor((tick % TICKS_PER_YEAR) / TICKS_PER_DAY) + 1;
  const h = hourOf(tick); const hh = Math.floor(h); const mm = Math.floor((h - hh) * 60);
  return { y, d, hh, mm, label: `AÑO ${y} · DÍA ${d} · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
}
export function fmtAge(days: number) { return Math.floor(days / DAYS_PER_YEAR); }

export type Tone = 'neutral' | 'good' | 'bad' | 'epic' | 'social' | 'war' | 'tech' | 'gov' | 'isla';   // isla: lo que hizo el jugador
export interface Entry { t: number; text: string; tone: Tone; }

export class Chronicle {
  entries: Entry[] = [];
  add(t: number, text: string, tone: Tone = 'neutral') {
    this.entries.push({ t, text, tone });
    if (this.entries.length > 600) this.entries.splice(0, 200);
  }
  recent(n: number) { return this.entries.slice(-n).reverse(); }
}

// --- ruido de valor / fBm determinista ---
function hash2(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1013904223);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x: number, y: number, s: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hash2(xi, yi, s), hash2(xi + 1, yi, s), u),
              lerp(hash2(xi, yi + 1, s), hash2(xi + 1, yi + 1, s), u), v);
}
export function fbm(x: number, y: number, s: number, oct = 4): number {
  let a = 1, f = 1, t = 0, n = 0;
  for (let i = 0; i < oct; i++) { t += a * vnoise(x * f, y * f, s + i * 7919); n += a; a *= 0.5; f *= 2; }
  return t / n;
}
