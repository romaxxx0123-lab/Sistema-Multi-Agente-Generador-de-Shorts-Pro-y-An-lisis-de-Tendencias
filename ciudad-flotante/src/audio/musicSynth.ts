/**
 * [AGENTE musica] Instrumentos de la banda sonora, sintetizados en JavaScript puro (Float32Array,
 * sin WebAudio): cuerdas pulsadas con Karplus-Strong (ukelele, arpa, pizzicato y contrabajo),
 * láminas y campanitas modales (marimba, celesta, caja de música), lengüetas y colchones con
 * tabla de onda (acordeón con musette, silbido, pad cálido y pad oscuro) y percusión suave
 * (shaker, escobillas, caja china y bombo).
 *
 * Cada nota se renderiza una sola vez a un búfer pequeño (22 050 Hz, mono) que el reproductor
 * (`musicPlayer.ts`) guarda en caché y dispara con un único nodo: la música no gasta osciladores
 * en tiempo real. Al ser puro, se prueba en Node y se mezcla fuera de línea (`music.ts`).
 */
import { seededRandom, type RandFn } from './dsp';

export type InstName =
  | 'uke'
  | 'arpa'
  | 'pizz'
  | 'bajo'
  | 'marimba'
  | 'celesta'
  | 'caja'
  | 'acordeon'
  | 'silbido'
  | 'pad'
  | 'padOscuro'
  | 'shaker'
  | 'escobilla'
  | 'madera'
  | 'bombo';

/** Frecuencia de muestreo de los búferes de notas (el navegador los remuestrea al sonar). */
export const MUSIC_SR = 22050;

/**
 * Frecuencia de render de cada instrumento: los colchones (filtrados por debajo de 2 kHz) se
 * renderizan a la mitad, que cuesta la mitad de CPU sin oírse diferencia.
 */
export function instRate(i: InstName): number {
  return i === 'pad' || i === 'padOscuro' ? MUSIC_SR / 2 : MUSIC_SR;
}

export const hz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

export interface InstSpec {
  /** Nivel de mezcla del instrumento (antes de la velocidad de cada nota). */
  level: number;
  /** Panorama fijo −1..1 (la "banda" sentada en cubierta). */
  pan: number;
  /** Nota sostenida: el búfer dura lo que la nota (más su caída); si no, suena hasta `ring` s. */
  sustain: boolean;
  /** Duración natural (s) de una nota pulsada o golpeada. */
  ring: number;
  /** Envío a la reverb 0..1. */
  wet: number;
}

export const INSTRUMENTS: Record<InstName, InstSpec> = {
  uke: { level: 0.3, pan: -0.28, sustain: false, ring: 1.3, wet: 0.35 },
  arpa: { level: 0.32, pan: 0.22, sustain: false, ring: 2.4, wet: 0.6 },
  pizz: { level: 0.56, pan: 0.18, sustain: false, ring: 0.7, wet: 0.35 },
  bajo: { level: 0.5, pan: 0, sustain: false, ring: 1.1, wet: 0.12 },
  marimba: { level: 0.42, pan: 0.16, sustain: false, ring: 1.4, wet: 0.4 },
  celesta: { level: 0.3, pan: 0.1, sustain: false, ring: 2, wet: 0.6 },
  caja: { level: 0.3, pan: -0.08, sustain: false, ring: 2.4, wet: 0.65 },
  acordeon: { level: 0.16, pan: 0.06, sustain: true, ring: 0.14, wet: 0.4 },
  silbido: { level: 0.17, pan: 0.1, sustain: true, ring: 0.18, wet: 0.5 },
  pad: { level: 0.12, pan: 0, sustain: true, ring: 1.3, wet: 0.5 },
  padOscuro: { level: 0.16, pan: 0, sustain: true, ring: 1.6, wet: 0.45 },
  shaker: { level: 0.1, pan: 0.35, sustain: false, ring: 0.09, wet: 0.15 },
  escobilla: { level: 0.12, pan: -0.32, sustain: false, ring: 0.22, wet: 0.2 },
  madera: { level: 0.16, pan: 0.3, sustain: false, ring: 0.14, wet: 0.25 },
  bombo: { level: 0.42, pan: 0, sustain: false, ring: 0.55, wet: 0.1 },
};

/* ------------------------------------------------------------------ */
/* Utilidades de muestra                                               */
/* ------------------------------------------------------------------ */

function finish(out: Float32Array, sr: number, peak = 1): Float32Array {
  // Paso alto de un polo (~25 Hz): quita el valor medio que deja el ruido de excitación.
  const rc = 1 / (2 * Math.PI * 25);
  const a = rc / (rc + 1 / sr);
  let pi = 0;
  let po = 0;
  for (let i = 0; i < out.length; i++) {
    const x = out[i]!;
    po = a * (po + x - pi);
    pi = x;
    out[i] = po;
  }
  // Sin chasquidos: entrada de 1 ms y salida de 25 ms.
  const fin = Math.min(out.length, Math.round(sr * 0.025));
  for (let i = 0; i < fin; i++) out[out.length - 1 - i] = out[out.length - 1 - i]! * (i / fin);
  const fi = Math.min(out.length, Math.round(sr * 0.001));
  for (let i = 0; i < fi; i++) out[i] = out[i]! * (i / fi);
  let p = 0;
  for (let i = 0; i < out.length; i++) p = Math.max(p, Math.abs(out[i]!));
  if (p > 1e-9) {
    const k = peak / p;
    for (let i = 0; i < out.length; i++) out[i] = out[i]! * k;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Cuerdas pulsadas (Karplus-Strong)                                    */
/* ------------------------------------------------------------------ */

interface KsOpts {
  /** Tiempo hasta −60 dB (s). */
  t60: number;
  /** 0..1 brillo de la excitación. */
  bright: number;
  /** 0..0,5 punto de pulsación (quita armónicos: 0,5 = en el centro, más dulce). */
  pos: number;
  rand: RandFn;
}

/** Cuerda pulsada: ruido filtrado que recircula por una línea de retardo afinada (con interpolación). */
export function ksString(sr: number, f: number, dur: number, o: KsOpts): Float32Array {
  const n = Math.max(8, Math.round(dur * sr));
  const out = new Float32Array(n);
  const period = sr / Math.max(20, f);
  const D = Math.max(2, period - 0.5);
  const Li = Math.floor(D);
  const frac = D - Li;
  const exc = new Float32Array(Li);
  const a = 0.12 + 0.85 * o.bright;
  let lp = 0;
  for (let i = 0; i < Li; i++) {
    lp += a * (o.rand() * 2 - 1 - lp);
    exc[i] = lp;
  }
  const pk = Math.max(1, Math.round(o.pos * Li));
  for (let i = Li - 1; i >= pk; i--) exc[i] = exc[i]! - exc[i - pk]! * 0.9;
  let mean = 0;
  for (let i = 0; i < Li; i++) mean += exc[i]!;
  mean /= Li;
  for (let i = 0; i < Li; i++) exc[i] = exc[i]! - mean;
  const g = Math.pow(10, (-3 * period) / (Math.max(0.05, o.t60) * sr));
  let vPrev = 0;
  for (let i = 0; i < n; i++) {
    const y1 = i - Li >= 0 ? out[i - Li]! : 0;
    const y2 = i - Li - 1 >= 0 ? out[i - Li - 1]! : 0;
    const v = (1 - frac) * y1 + frac * y2;
    out[i] = (i < Li ? exc[i]! : 0) + g * 0.5 * (v + vPrev);
    vPrev = v;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Láminas y campanitas (síntesis modal)                                */
/* ------------------------------------------------------------------ */

/** [razón de frecuencia, amplitud, t60 (s)] */
type Partial = readonly [number, number, number];

export function modal(sr: number, f: number, dur: number, parts: readonly Partial[], click = 0, rand: RandFn = seededRandom(1)): Float32Array {
  const n = Math.max(8, Math.round(dur * sr));
  const out = new Float32Array(n);
  for (const [ratio, amp, t60] of parts) {
    const fr = f * ratio;
    if (fr >= sr * 0.45) continue;
    const w = (2 * Math.PI * fr) / sr;
    const c = Math.cos(w);
    const s = Math.sin(w);
    const k = Math.pow(10, -3 / (Math.max(0.01, t60) * sr));
    let x = 0;
    let y = amp;
    let e = 1;
    for (let i = 0; i < n; i++) {
      const nx = x * c - y * s;
      y = x * s + y * c;
      x = nx;
      out[i] = out[i]! + x * e;
      e *= k;
      if (e < 1e-5) break;
    }
  }
  // Golpe de la baqueta: un clic de ruido muy corto y oscuro.
  if (click > 0) {
    const m = Math.min(n, Math.round(sr * 0.006));
    let lp = 0;
    for (let i = 0; i < m; i++) {
      lp += 0.35 * (rand() * 2 - 1 - lp);
      out[i] = out[i]! + lp * click * (1 - i / m);
    }
  }
  // Ataque de 2 ms (sin clic de fase).
  const at = Math.min(n, Math.round(sr * 0.002));
  for (let i = 0; i < at; i++) out[i] = out[i]! * (i / at);
  return out;
}

/* ------------------------------------------------------------------ */
/* Sostenidos (tabla de onda)                                          */
/* ------------------------------------------------------------------ */

interface WaveOpts {
  /** Amplitudes de los armónicos 1, 2, 3… */
  harm: readonly number[];
  attack: number;
  release: number;
  /** Copias desafinadas (cents) para el coro / la musette. */
  detune?: readonly number[];
  /** Vibrato [Hz, profundidad relativa] que entra poco a poco. */
  vib?: readonly [number, number];
  /** Trémolo lento [Hz, profundidad] (pad oscuro que respira). */
  trem?: readonly [number, number];
  /** Paso bajo de un polo (Hz). */
  lowpass?: number;
  /** Soplo (ruido) del silbido. */
  breath?: number;
  /** Entrada desde abajo: razón de tono inicial que sube a 1 en ~60 ms (silbido humano). */
  scoop?: number;
}

const TABLE = 2048;

function waveTable(f: number, sr: number, harm: readonly number[]): Float32Array {
  const t = new Float32Array(TABLE + 1);
  for (let h = 0; h < harm.length; h++) {
    const k = h + 1;
    const amp = harm[h]!;
    if (amp === 0 || f * k >= sr * 0.42) continue;
    for (let i = 0; i <= TABLE; i++) t[i] = t[i]! + amp * Math.sin((2 * Math.PI * k * i) / TABLE);
  }
  return t;
}

/** Notas sostenidas (una o varias a la vez, p. ej. un acorde de pad) con envolvente. */
export function sustained(sr: number, freqs: readonly number[], dur: number, o: WaveOpts, rand: RandFn = seededRandom(2)): Float32Array {
  const hold = Math.max(0.02, dur);
  const total = hold + o.release;
  const n = Math.max(8, Math.round(total * sr));
  const out = new Float32Array(n);
  const det = o.detune?.length ? o.detune : [0];
  for (const f of freqs) {
    const table = waveTable(f, sr, o.harm);
    for (const cents of det) {
      const ff = f * Math.pow(2, cents / 1200);
      let ph = rand();
      const amp = 1 / (det.length * Math.max(1, Math.sqrt(freqs.length)));
      const scoopN = Math.round(sr * 0.06);
      for (let i = 0; i < n; i++) {
        let inc = ff / sr;
        if (o.scoop && i < scoopN) inc *= o.scoop + (1 - o.scoop) * Math.sin((0.5 * Math.PI * i) / scoopN);
        if (o.vib) {
          const ramp = Math.min(1, i / (sr * 0.35));
          inc *= 1 + o.vib[1] * ramp * Math.sin((2 * Math.PI * o.vib[0] * i) / sr);
        }
        ph += inc;
        ph -= Math.floor(ph);
        const p = ph * TABLE;
        const j = p | 0;
        const fr = p - j;
        out[i] = out[i]! + amp * (table[j]! * (1 - fr) + table[j + 1]! * fr);
      }
    }
  }
  if (o.breath) {
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += 0.08 * (rand() * 2 - 1 - lp);
      out[i] = out[i]! + lp * o.breath;
    }
  }
  if (o.lowpass) {
    const a = 1 - Math.exp((-2 * Math.PI * o.lowpass) / sr);
    let y = 0;
    for (let i = 0; i < n; i++) {
      y += a * (out[i]! - y);
      out[i] = y;
    }
  }
  // Envolvente: ataque lineal, sostén y caída exponencial al soltar.
  const A = Math.max(1, Math.round(o.attack * sr));
  const H = Math.round(hold * sr);
  const relK = Math.pow(10, -3 / (Math.max(0.02, o.release) * sr));
  let e = 0;
  for (let i = 0; i < n; i++) {
    if (i < A) e = i / A;
    else if (i < H) e = Math.min(1, e + 1 / A);
    else e *= relK;
    let tr = 1;
    if (o.trem) tr = 1 - o.trem[1] * (0.5 + 0.5 * Math.sin((2 * Math.PI * o.trem[0] * i) / sr));
    out[i] = out[i]! * e * tr;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Percusión suave                                                     */
/* ------------------------------------------------------------------ */

function noiseHit(sr: number, dur: number, attack: number, decay: number, center: number, q: number, rand: RandFn): Float32Array {
  const n = Math.max(8, Math.round(dur * sr));
  const out = new Float32Array(n);
  // Pasa banda de dos polos (biquad RBJ).
  const w = (2 * Math.PI * Math.min(center, sr * 0.45)) / sr;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const A = Math.max(1, Math.round(attack * sr));
  const k = Math.pow(10, -3 / (Math.max(0.005, decay) * sr));
  let e = 0;
  for (let i = 0; i < n; i++) {
    const x = rand() * 2 - 1;
    const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    e = i < A ? i / A : e * k;
    out[i] = y * e;
  }
  return out;
}

function thump(sr: number, f: number, dur: number, rand: RandFn): Float32Array {
  const n = Math.max(8, Math.round(dur * sr));
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const fr = f * (1 + 1.1 * Math.exp(-t / 0.03));
    ph += (2 * Math.PI * fr) / sr;
    out[i] = Math.sin(ph) * Math.exp(-t / 0.16);
  }
  let lp = 0;
  const m = Math.min(n, Math.round(sr * 0.02));
  for (let i = 0; i < m; i++) {
    lp += 0.2 * (rand() * 2 - 1 - lp);
    out[i] = out[i]! + lp * 0.5 * (1 - i / m);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Render de una nota                                                  */
/* ------------------------------------------------------------------ */

/**
 * Renderiza una nota de un instrumento. `m` es la nota MIDI (en la percusión, el tono);
 * `dur` la duración sostenida en s (solo instrumentos sostenidos); `chord` notas extra del pad.
 * Devuelve muestras mono a `sr`, normalizadas a pico 1 (la mezcla la pone el reproductor).
 */
export function renderNote(inst: InstName, m: number, dur: number, sr = MUSIC_SR, chord?: readonly number[]): Float32Array {
  const f = hz(m);
  const rand = seededRandom(((m * 131 + inst.length * 977) ^ 0x5bd1e995) >>> 0);
  const spec = INSTRUMENTS[inst];
  switch (inst) {
    case 'uke': {
      const t60 = 1.15 * Math.pow(330 / f, 0.35);
      return finish(ksString(sr, f, spec.ring, { t60, bright: 0.72, pos: 0.18, rand }), sr);
    }
    case 'arpa':
      return finish(ksString(sr, f, spec.ring, { t60: 2.2 * Math.pow(260 / f, 0.3), bright: 0.32, pos: 0.42, rand }), sr);
    case 'pizz':
      return finish(ksString(sr, f, spec.ring, { t60: 0.45, bright: 0.42, pos: 0.14, rand }), sr);
    case 'bajo': {
      const out = ksString(sr, f, spec.ring, { t60: 1.0, bright: 0.24, pos: 0.28, rand });
      // Cuerpo del contrabajo: fundamental que se apaga rápido (se oye en altavoces pequeños por el 2.º armónico).
      for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        out[i] = out[i]! * 0.7 + 0.22 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.32) + 0.09 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t / 0.2);
      }
      return finish(out, sr);
    }
    case 'marimba': {
      const T = Math.min(1.5, Math.max(0.45, 0.95 * Math.pow(262 / f, 0.5)));
      return finish(modal(sr, f, spec.ring, [[1, 1, T], [3.99, 0.22, T * 0.16], [9.9, 0.05, 0.05]], 0.25, rand), sr);
    }
    case 'celesta':
      return finish(modal(sr, f, spec.ring, [[1, 1, 1.6], [2, 0.16, 0.55], [3, 0.05, 0.3], [4.12, 0.1, 0.1]], 0.05, rand), sr);
    case 'caja':
      // Púas de caja de música: dos casi al unísono (batido dulce) y parciales altos muy cortos.
      return finish(modal(sr, f, spec.ring, [[1, 1, 2.1], [1.0035, 0.35, 1.8], [3, 0.06, 0.5], [5.4, 0.07, 0.12]], 0.06, rand), sr);
    case 'acordeon':
      return finish(sustained(sr, [f], dur, { harm: [1, 0.75, 0.55, 0.42, 0.3, 0.24, 0.16, 0.12, 0.08, 0.06], attack: 0.035, release: spec.ring, detune: [0, 9], lowpass: 3600 }, rand), sr);
    case 'silbido':
      return finish(sustained(sr, [f], dur, { harm: [1, 0.09, 0.03, 0.01], attack: 0.05, release: spec.ring, vib: [5.3, 0.007], breath: 0.06, scoop: 0.95 }, rand), sr);
    case 'pad':
      return finish(sustained(sr, (chord?.length ? chord : [m]).map(hz), dur, { harm: [1, 0.42, 0.22, 0.12, 0.06], attack: Math.min(0.7, dur * 0.3), release: spec.ring, detune: [-7, 6], lowpass: 1700 }, rand), sr);
    case 'padOscuro':
      return finish(sustained(sr, (chord?.length ? chord : [m]).map(hz), dur, { harm: [1, 0.55, 0.3, 0.2, 0.1, 0.06], attack: Math.min(1.2, dur * 0.4), release: spec.ring, detune: [-9, 8], lowpass: 650, trem: [0.45, 0.25] }, rand), sr);
    case 'shaker':
      return finish(noiseHit(sr, spec.ring, 0.008, 0.045, 6200, 1.1, rand), sr);
    case 'escobilla':
      return finish(noiseHit(sr, spec.ring, 0.012, 0.11, 2600, 0.6, rand), sr);
    case 'madera':
      return finish(modal(sr, f, spec.ring, [[1, 1, 0.07], [2.71, 0.45, 0.035], [5.2, 0.12, 0.015]], 0.4, rand), sr);
    case 'bombo':
      return finish(thump(sr, f, spec.ring, rand), sr);
    default:
      return new Float32Array(8);
  }
}

/** Clave de caché de una nota renderizada (los sostenidos dependen de la duración, cuantizada). */
export function noteKey(inst: InstName, m: number, dur: number, chord?: readonly number[]): string {
  if (!INSTRUMENTS[inst].sustain) return `${inst}:${m}`;
  const d = Math.max(0.05, Math.round(dur / 0.05) * 0.05).toFixed(2);
  return `${inst}:${m}:${d}${chord?.length ? `:${chord.join(',')}` : ''}`;
}
