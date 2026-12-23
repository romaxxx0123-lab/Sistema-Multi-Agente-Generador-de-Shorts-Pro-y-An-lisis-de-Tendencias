/**
 * [AGENTE musica] Banda sonora adaptativa: composición y director musical (lógica pura).
 *
 * - Un leitmotiv propio («Ciudad Flotante»: vals marinero en mayor de 16 compases, con el gancho
 *   de sexta ascendente sol–mi) del que salen todos los temas: título (vals cálido con acordeón),
 *   día en el mar (90 bpm, ukelele rasgueado, marimba y silbido), noche (caja de música y arpa),
 *   construcción (pizzicato juguetón con caja china) y peligro (re menor, pulsos graves y el
 *   gancho en menor, sin melodía alegre). Más cuatro cortinillas: encargo cumplido, avistamiento,
 *   nuevo habitante y amanecer.
 * - Progresiones fijas (I–V–vi–IV | I–IV–V7–I y vi–IV–I–V…), humanización leve de tiempo y
 *   velocidad (semilla), y piezas de 1–2 min seguidas de 30–90 s de silencio (solo el mar), como en
 *   Animal Crossing. Título, construcción y peligro son reactivos: entran ya y se repiten.
 * - `MusicDirector` elige el tema según el contexto (menú, hora, tormenta, fuego, construcción,
 *   muerte) y lo ejecuta sobre un `MusicSink` (el reproductor WebAudio o uno falso en las pruebas).
 * - `mixPiece` mezcla una pieza fuera de línea en JavaScript (pruebas de nivel y de huecos).
 */
import { clamp } from '../core/math';
import type { GameMode } from '../game/types';
import { type RandFn } from './dsp';
import { INSTRUMENTS, MUSIC_SR, renderNote, type InstName } from './musicSynth';

export type MusicMood = 'titulo' | 'dia' | 'noche' | 'peligro' | 'construccion';
export type StingerName = 'encargo' | 'avistamiento' | 'habitante' | 'amanecer';
export type PieceName = MusicMood | StingerName;

export const MOODS: readonly MusicMood[] = ['titulo', 'dia', 'noche', 'peligro', 'construccion'];
export const STINGERS: readonly StingerName[] = ['encargo', 'avistamiento', 'habitante', 'amanecer'];

/** Nota de la partitura: tiempo y duración en pulsos, instrumento, nota MIDI, velocidad 0..1 y acorde (pads). */
export interface MNote {
  t: number;
  d: number;
  i: InstName;
  m: number;
  v: number;
  ch?: readonly number[];
}

export interface Piece {
  name: PieceName;
  bpm: number;
  /** Pulsos por compás. */
  meter: number;
  /** Duración musical en pulsos (sin la cola). */
  beats: number;
  notes: MNote[];
  /** Cola (s) tras el último pulso: resonancias y reverb. */
  tail: number;
  /** Tónica (clase de altura 0..11) y modo, para comprobar la tonalidad. */
  tonic: number;
  minor: boolean;
}

export const secondsPerBeat = (p: Piece): number => 60 / p.bpm;
/** Duración musical (s) sin la cola. */
export const pieceLength = (p: Piece): number => (p.beats * 60) / p.bpm;

/* ------------------------------------------------------------------ */
/* Leitmotiv y armonía                                                 */
/* ------------------------------------------------------------------ */

type Mel = readonly (readonly [number, number])[];

/** Leitmotiv, frase A (8 compases de 3/4 en do mayor): [nota MIDI, pulsos]; −1 = silencio. */
export const MOTIF_A: Mel = [
  [67, 1], [76, 2], // I     sol–MI: el gancho (sexta ascendente)
  [74, 1], [71, 1], [74, 1], // V
  [72, 2], [69, 1], // vi
  [72, 1], [69, 1], [67, 1], // IV
  [67, 1], [76, 1], [79, 1], // I     el gancho que sube hasta el sol agudo
  [77, 1], [76, 1], [74, 1], // IV
  [74, 1], [77, 1], [71, 1], // V7    sensible…
  [72, 3], // I     …y a casa
];
export const CHORDS_A = ['I', 'V', 'vi', 'IV', 'I', 'IV', 'V7', 'I'] as const;

/** Frase B (puente, vi–IV–I–V). */
export const MOTIF_B: Mel = [
  [76, 2], [72, 1], // vi
  [77, 1], [81, 1], [77, 1], // IV
  [76, 2], [72, 1], // I
  [74, 3], // V
  [72, 1], [76, 1], [81, 1], // vi
  [81, 1], [79, 1], [77, 1], // IV
  [76, 1], [74, 1], [71, 1], // V
  [72, 3], // I
];
export const CHORDS_B = ['vi', 'IV', 'I', 'V', 'vi', 'IV', 'V', 'I'] as const;

/** Intervalos de cada acorde respecto a la tónica (mayor y menor armónica). */
const CHORDS: Record<string, readonly number[]> = {
  I: [0, 4, 7],
  ii: [2, 5, 9],
  IV: [5, 9, 12],
  V: [7, 11, 14],
  V7: [7, 11, 14, 17],
  vi: [9, 12, 16],
  i: [0, 3, 7],
  iv: [5, 8, 12],
  VI: [8, 12, 15],
  VII: [10, 14, 17],
};
const ROOT: Record<string, number> = { I: 0, ii: 2, IV: 5, V: 7, V7: 7, vi: 9, i: 0, iv: 5, VI: 8, VII: 10 };

export const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
export const HARMONIC_MINOR = [0, 2, 3, 5, 7, 8, 10, 11];

const pc = (m: number): number => ((m % 12) + 12) % 12;

/** Notas del acorde entre `lo` y `hi` (como mucho `max`, las más agudas). */
function voiceIn(name: string, key: number, lo: number, hi: number, max = 4): number[] {
  const pcs = (CHORDS[name] ?? CHORDS.I!).map((iv) => pc(key + iv));
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) if (pcs.includes(pc(m))) out.push(m);
  return out.slice(-max);
}

/** Fundamental del acorde en el registro del contrabajo (desde `lo`). */
function bassNote(name: string, key: number, lo = 40): number {
  const r = pc(key + (ROOT[name] ?? 0));
  let m = lo;
  while (pc(m) !== r) m++;
  return m;
}

/** Pasa una frase de 3/4 a 4/4 conservando el dibujo: (1,2)→(1,3), (2,1)→(3,1), (1,1,1)→(1,1,2), (3)→(4). */
export function to44(mel: Mel): [number, number][] {
  const out: [number, number][] = [];
  let bar: (readonly [number, number])[] = [];
  let acc = 0;
  const flush = (): void => {
    const d = bar.map((n) => n[1]);
    let map: number[];
    if (d.length === 1) map = [4];
    else if (d.length === 2) map = d[0] === 1 ? [1, 3] : [3, 1];
    else if (d.length === 3) map = [1, 1, 2];
    else map = d.map((x) => (x * 4) / 3);
    bar.forEach((n, i) => out.push([n[0], map[i]!]));
    bar = [];
    acc = 0;
  };
  for (const n of mel) {
    bar.push(n);
    acc += n[1];
    if (acc >= 3 - 1e-6) flush();
  }
  if (bar.length) flush();
  return out;
}

/* ------------------------------------------------------------------ */
/* Partitura                                                           */
/* ------------------------------------------------------------------ */

class Score {
  readonly notes: MNote[] = [];
  constructor(
    private readonly rand: RandFn,
    /** Retraso de las corcheas a contratiempo (pulsos): swing suave. */
    private readonly swing = 0,
  ) {}

  add(t: number, d: number, i: InstName, m: number, v: number, ch?: readonly number[], tight = false): void {
    if (m < 0) return;
    let tt = t;
    const half = Math.round(t * 2);
    if (this.swing && Math.abs(t * 2 - half) < 1e-6 && half % 2 === 1) tt += this.swing;
    // Humanización: unos milisegundos de adelanto o retraso y ±8 % de fuerza.
    tt += (this.rand() - 0.5) * (tight ? 0.008 : 0.024);
    const vv = clamp(v * (1 + (this.rand() - 0.5) * 0.16), 0.04, 1);
    this.notes.push(ch ? { t: Math.max(0, tt), d, i, m, v: vv, ch } : { t: Math.max(0, tt), d, i, m, v: vv });
  }

  /** Rasgueo: las cuerdas suenan una tras otra (hacia abajo, de grave a agudo; hacia arriba, al revés). */
  strum(t: number, d: number, i: InstName, notes: readonly number[], v: number, down = true, spread = 0.03): void {
    const seq = down ? notes : [...notes].reverse();
    seq.forEach((m, k) => this.add(t + k * spread, d - k * spread, i, m, v * (1 - k * 0.07)));
  }

  /** Melodía a partir de `t0`; devuelve el pulso final. */
  melody(t0: number, mel: Mel, i: InstName, transpose: number, v: number, o: { staccato?: boolean; skip?: (k: number) => boolean; legato?: number } = {}): number {
    let t = t0;
    mel.forEach(([m, d], k) => {
      if (m >= 0 && !o.skip?.(k)) {
        if (o.staccato) {
          // Pizzicato juguetón: las notas largas se repiten a negras («pom, pom»), cada vez más suaves.
          for (let r = 0; r < Math.max(1, Math.floor(d)); r++) this.add(t + r, 0.4, i, m + transpose, v * (r === 0 ? 1 : 0.7));
        } else this.add(t, d * (o.legato ?? 0.95), i, m + transpose, v * (k === 0 ? 1 : 0.92 + 0.08 * ((k % 3) === 0 ? 1 : 0)));
      }
      t += d;
    });
    return t;
  }

  sorted(): MNote[] {
    return this.notes.sort((a, b) => a.t - b.t);
  }
}

/* ------------------------------------------------------------------ */
/* Temas                                                               */
/* ------------------------------------------------------------------ */

function piece(name: PieceName, bpm: number, meter: number, beats: number, sc: Score, tail: number, tonic: number, minor = false): Piece {
  return { name, bpm, meter, beats, notes: sc.sorted(), tail, tonic: pc(tonic), minor };
}

/** Título: el leitmotiv completo en vals cálido (acordeón con musette, contrabajo, ukelele y pad). */
function composeTitulo(rand: RandFn): Piece {
  const key = 0;
  const M = 3;
  const sc = new Score(rand);
  const prog = ['I', 'I', ...CHORDS_A, ...CHORDS_B, ...CHORDS_A, 'IV', 'I'];
  prog.forEach((ch, bar) => {
    const t = bar * M;
    const last = bar === prog.length - 1;
    sc.add(t, last ? 3 : 1.2, 'bajo', bassNote(ch, key), 0.8, undefined, true);
    sc.add(t, last ? 5 : M, 'pad', bassNote(ch, key) + 12, 0.5, voiceIn(ch, key, 53, 67, 3));
    if (!last) {
      const uke = voiceIn(ch, key, 60, 72);
      sc.strum(t + 1, 0.85, 'uke', uke, 0.5);
      sc.strum(t + 2, 0.85, 'uke', uke, 0.42);
      sc.add(t + 1, 0.2, 'escobilla', 60, 0.5);
      sc.add(t + 2, 0.2, 'escobilla', 60, 0.38);
    } else sc.strum(t, 3, 'uke', voiceIn(ch, key, 60, 76), 0.55, true, 0.06);
  });
  let t = 2 * M;
  t = sc.melody(t, MOTIF_A, 'acordeon', key, 0.85);
  sc.melody(t, MOTIF_B, 'celesta', key + 12, 0.32);
  t = sc.melody(t, MOTIF_B, 'acordeon', key, 0.82);
  sc.melody(t, MOTIF_A, 'celesta', key + 12, 0.42);
  t = sc.melody(t, MOTIF_A, 'acordeon', key, 0.85);
  // Coda: «do… la» sobre IV y el do final con un arpegio de celesta.
  t = sc.melody(t, [[72, 2], [69, 1], [72, 3]], 'acordeon', key, 0.7);
  [72, 76, 79, 84].forEach((m, k) => sc.add(t - 3 + k * 0.5, 2, 'celesta', m, 0.4 - k * 0.04));
  return piece('titulo', 96, M, prog.length * M, sc, 3, key);
}

/** Día en el mar: 4/4 a 90 bpm con swing suave; ukelele rasgueado, marimba, silbido y shaker. */
function composeDia(rand: RandFn): Piece {
  const key = -7; // fa mayor
  const M = 4;
  const sc = new Score(rand, 0.08);
  const A = to44(MOTIF_A);
  const B = to44(MOTIF_B);
  const brk = ['vi', 'IV', 'I', 'V'];
  const prog = ['I', 'I', ...CHORDS_A, ...CHORDS_A, ...CHORDS_B, ...brk, ...CHORDS_A, 'IV', 'I'];
  const secA2 = 10;
  const secB = 18;
  const secBreak = 26;
  const secA3 = 30;
  prog.forEach((ch, bar) => {
    const t = bar * M;
    const last = bar === prog.length - 1;
    const uke = voiceIn(ch, key, 60, 72);
    const top = uke.slice(-3);
    if (last) {
      sc.strum(t, 4, 'uke', voiceIn(ch, key, 60, 76), 0.6, true, 0.05);
      sc.add(t, 3, 'bajo', bassNote(ch, key), 0.8, undefined, true);
      sc.add(t, 5, 'pad', bassNote(ch, key) + 12, 0.4, voiceIn(ch, key, 53, 67, 3));
      [72, 76, 79].forEach((m, k) => sc.add(t + 0.5 + k * 0.5, 3, 'celesta', m + key + 12, 0.32));
      return;
    }
    // Rasgueo «isleño»: abajo, abajo-arriba, arriba-abajo-arriba.
    sc.strum(t, 0.95, 'uke', uke, 0.56);
    sc.strum(t + 1, 0.45, 'uke', uke, 0.46);
    sc.strum(t + 1.5, 0.95, 'uke', top, 0.32, false);
    sc.strum(t + 2.5, 0.45, 'uke', top, 0.32, false);
    sc.strum(t + 3, 0.45, 'uke', uke, 0.44);
    sc.strum(t + 3.5, 0.5, 'uke', top, 0.3, false);
    const root = bassNote(ch, key);
    sc.add(t, 1.4, 'bajo', root, 0.8, undefined, true);
    sc.add(t + 2, 1.2, 'bajo', root + 7 > 52 ? root - 5 : root + 7, 0.62, undefined, true);
    const next = prog[bar + 1];
    if (bar % 4 === 3 && next) sc.add(t + 3.5, 0.4, 'bajo', bassNote(next, key) - 1, 0.45, undefined, true);
    if (bar >= 1) for (let k = 0; k < 8; k++) sc.add(t + k * 0.5, 0.1, 'shaker', 60, (k % 2 ? 0.55 : 0.3) * (bar >= secA3 ? 0.7 : 1));
    if ((bar >= secA2 && bar < secBreak) || bar >= secA3) sc.add(t, M, 'pad', root + 12, 0.3, voiceIn(ch, key, 53, 67, 3));
  });
  // Variante (cada vez que suena puede cambiar quién canta primero, para no cansar).
  const swap = rand() < 0.5;
  // La melodía va una octava por encima del rasgueo para que se oiga clara.
  sc.melody(2 * M, A, swap ? 'silbido' : 'marimba', key + 12, swap ? 0.7 : 0.8);
  sc.melody(secA2 * M, A, swap ? 'marimba' : 'silbido', key + 12, swap ? 0.8 : 0.7);
  sc.melody(secA2 * M, A, 'marimba', key, 0.28);
  sc.melody(secB * M, B, swap ? 'uke' : 'marimba', key + 12, swap ? 0.75 : 0.8, swap ? { legato: 0.8 } : {});
  // Respiro: la celesta recuerda el gancho y el silbido le contesta.
  sc.melody(secBreak * M, [[67, 1], [76, 3]], 'celesta', key + 12, 0.5);
  sc.melody((secBreak + 2) * M, [[67, 1], [76, 3]], 'silbido', key + 12, 0.45);
  const end = sc.melody(secA3 * M, A, 'celesta', key + 12, 0.62, { skip: (k) => k % 5 === 4 });
  sc.melody(secA3 * M, A, 'marimba', key, 0.45);
  sc.melody(end, [[72, 2], [69, 2], [72, 4]], 'marimba', key + 12, 0.6);
  return piece('dia', 90, M, prog.length * M, sc, 2.5, key + 12);
}

/** Noche: 3/4 lento; caja de música y celesta sobre un arpa arpegiada, contrabajo y pad muy suaves. */
function composeNoche(rand: RandFn): Piece {
  const key = 7; // sol mayor
  const M = 3;
  const sc = new Score(rand);
  const prog = ['I', 'IV', ...CHORDS_A, ...CHORDS_B, ...CHORDS_A, 'IV', 'I'];
  prog.forEach((ch, bar) => {
    const t = bar * M;
    const last = bar === prog.length - 1;
    const root = bassNote(ch, key, 43);
    const tones = voiceIn(ch, key, 55, 74, 3);
    const pat = last ? [root, tones[0]!, tones[1]!, tones[2]!] : [root, tones[0]!, tones[1]!, tones[2]!, tones[1]!, tones[0]!];
    pat.forEach((m, k) => sc.add(t + k * 0.5, last ? 4 : 1.5, 'arpa', m, [0.55, 0.36, 0.4, 0.44, 0.34, 0.3][k]! * 0.9));
    if (bar >= 10) sc.add(t, 2, 'bajo', root - 12 >= 36 ? root - 12 : root, 0.36, undefined, true);
    sc.add(t, last ? 6 : M, 'pad', root + 12, 0.3, voiceIn(ch, key, 50, 66, 3));
  });
  let t = 2 * M;
  const whistle = rand() < 0.5;
  t = sc.melody(t, MOTIF_A, 'caja', key, 0.75);
  // Variante: el puente lo canta la celesta grave o un silbido suave en cubierta.
  t = whistle ? sc.melody(t, MOTIF_B, 'silbido', key, 0.5) : sc.melody(t, MOTIF_B, 'celesta', key - 12, 0.7);
  t = sc.melody(t, MOTIF_A, 'caja', key, 0.66, { skip: (k) => k === 4 || k === 13 });
  sc.melody(t, [[69, 3], [72, 3]], 'caja', key, 0.55);
  return piece('noche', 66, M, prog.length * M, sc, 3.5, key);
}

/** Peligro (tormenta, fuego): re menor, contrabajo a corcheas, bombo, pad oscuro y el gancho en menor. */
function composePeligro(rand: RandFn): Piece {
  const key = 2; // re menor
  const M = 4;
  const sc = new Score(rand);
  const cycle = ['i', 'i', 'VI', 'VII', 'i', 'i', 'iv', 'V'];
  const prog = [...cycle, ...cycle];
  const accents = [0.9, 0.45, 0.6, 0.45, 0.82, 0.45, 0.62, 0.5];
  prog.forEach((ch, bar) => {
    const t = bar * M;
    const root = bassNote(ch, key, 38);
    for (let k = 0; k < 8; k++) sc.add(t + k * 0.5, 0.42, 'bajo', k === 7 ? root + 12 : root, accents[k]!, undefined, true);
    sc.add(t, 0.5, 'bombo', 41, 0.78, undefined, true);
    sc.add(t + 2, 0.5, 'bombo', 41, 0.56, undefined, true);
    if (bar % 8 === 7) {
      sc.add(t + 3, 0.5, 'bombo', 41, 0.5, undefined, true);
      sc.add(t + 3.5, 0.5, 'bombo', 41, 0.62, undefined, true);
    }
    sc.add(t, M, 'padOscuro', root + 12, 0.55, voiceIn(ch, key, 50, 65, 3));
    for (let k = 0; k < 8; k++) sc.add(t + k * 0.5, 0.1, 'shaker', 60, k % 2 ? 0.3 : 0.18);
  });
  // Segunda vuelta: el gancho del leitmotiv, en menor y grave (un recuerdo inquieto, no una canción).
  const hook: Mel = [
    [57, 1], [65, 3],
    [64, 1], [61, 1], [64, 2],
    [62, 4],
    [-1, 4],
    [57, 1], [65, 3],
    [64, 1], [65, 1], [64, 2],
    [62, 2], [58, 2],
    [61, 4],
  ];
  sc.melody(8 * M, hook, 'acordeon', 0, 0.6);
  // Tensión sin tapar la tormenta: todo un poco más bajo que los temas tranquilos.
  for (const n of sc.notes) n.v *= 0.74;
  return piece('peligro', 104, M, prog.length * M, sc, 2, key, true);
}

/** Construcción: 4/4 a 116 bpm; el leitmotiv en pizzicato, marimba a contratiempo y caja china. */
function composeConstruccion(rand: RandFn): Piece {
  const key = 0;
  const M = 4;
  const sc = new Score(rand);
  const A = to44(MOTIF_A);
  const B = to44(MOTIF_B);
  const prog = ['I', 'V', ...CHORDS_A, ...CHORDS_B, ...CHORDS_A, 'V7', 'I'];
  prog.forEach((ch, bar) => {
    const t = bar * M;
    const last = bar === prog.length - 1;
    const root = bassNote(ch, key);
    sc.add(t, 0.5, 'bajo', root, 0.75, undefined, true);
    if (last) {
      voiceIn(ch, key, 64, 79, 4).forEach((m) => sc.add(t, 2, 'marimba', m, 0.45));
      return;
    }
    sc.add(t + 2, 0.5, 'bajo', root + 7 > 52 ? root - 5 : root + 7, 0.62, undefined, true);
    const stab = voiceIn(ch, key, 64, 76, 3);
    // «Pah» a contratiempo, suave: la melodía manda.
    for (const off of [0.5, 1.5, 2.5, 3.5]) for (const m of stab) sc.add(t + off, 0.28, 'marimba', m, 0.15);
    sc.add(t + 1, 0.1, 'madera', 79, 0.55, undefined, true);
    sc.add(t + 3, 0.1, 'madera', 72, 0.48, undefined, true);
  });
  let t = 2 * M;
  t = sc.melody(t, A, 'pizz', key, 0.85, { staccato: true });
  // Puente: el ukelele toma la melodía (la marimba sigue a contratiempo).
  t = sc.melody(t, B, 'uke', key, 0.85, { legato: 0.8 });
  sc.melody(t, A, 'celesta', key + 12, 0.3, { staccato: true });
  sc.melody(t, A, 'pizz', key, 0.85, { staccato: true });
  return piece('construccion', 116, M, prog.length * M, sc, 1.5, key);
}

/* ------------------------------------------------------------------ */
/* Cortinillas                                                         */
/* ------------------------------------------------------------------ */

function composeStinger(name: StingerName, rand: RandFn): Piece {
  const sc = new Score(rand);
  switch (name) {
    case 'encargo': {
      // ¡Hecho!: arpegio alegre de marimba que sube al sol agudo y acorde de do con brillo de celesta.
      [67, 72, 76].forEach((m, k) => sc.add(k * 0.5, 0.5, 'marimba', m, 0.75));
      sc.add(1.5, 2, 'marimba', 79, 0.9);
      sc.strum(1.5, 2, 'uke', [60, 64, 67, 72], 0.65, true, 0.04);
      sc.add(1.5, 2, 'bajo', 48, 0.7, undefined, true);
      sc.add(1.5, 2.5, 'pad', 60, 0.45, [60, 64, 67]);
      [84, 88, 91].forEach((m, k) => sc.add(1.75 + k * 0.25, 1.5, 'celesta', m, 0.38));
      return piece('encargo', 132, 4, 4, sc, 1.6, 0);
    }
    case 'avistamiento': {
      // ¡Algo a la vista!: el gancho la–FA# (re mayor) en acordeón, con pad que se abre y destellos.
      sc.add(0, 0.5, 'acordeon', 69, 0.75);
      sc.add(0.5, 2.6, 'acordeon', 78, 0.85);
      sc.add(0.5, 3, 'pad', 62, 0.5, [62, 66, 69]);
      sc.add(0.5, 2, 'bajo', 50, 0.65, undefined, true);
      [81, 86, 90].forEach((m, k) => sc.add(1 + k * 0.25, 1.5, 'celesta', m, 0.36));
      sc.strum(0.5, 2.4, 'arpa', [50, 57, 62, 66, 69, 74], 0.4, true, 0.09);
      return piece('avistamiento', 108, 4, 4, sc, 2, 2);
    }
    case 'habitante': {
      // ¡Bienvenida!: la cadencia final del leitmotiv (re–fa–si → do) en fa mayor, con ukelele y celesta.
      const notes: Mel = [[67, 1], [70, 1], [64, 1], [65, 3]];
      sc.melody(0, notes, 'marimba', 0, 0.85);
      sc.strum(0, 2.8, 'uke', [60, 64, 67, 70], 0.5, true, 0.04);
      sc.add(0, 2.8, 'bajo', 48, 0.62, undefined, true);
      sc.strum(3, 3, 'uke', [60, 65, 69, 72], 0.6, true, 0.05);
      sc.add(3, 3, 'bajo', 41, 0.75, undefined, true);
      sc.add(3, 3.5, 'pad', 53, 0.45, [57, 60, 65]);
      [77, 81, 84, 89].forEach((m, k) => sc.add(3.25 + k * 0.25, 1.5, 'celesta', m, 0.34));
      return piece('habitante', 112, 3, 6, sc, 1.8, 5);
    }
    case 'amanecer':
    default: {
      // Amanecer: pad que se abre, arpa que sube y el gancho re–SI (sol mayor) en la celesta.
      sc.add(0, 7, 'pad', 55, 0.5, [55, 59, 62, 67]);
      [43, 50, 55, 59, 62, 67].forEach((m, k) => sc.add(k * 0.5, 4, 'arpa', m, 0.42 + k * 0.03));
      sc.add(3, 1, 'celesta', 74, 0.6);
      sc.add(4, 2, 'celesta', 83, 0.7);
      sc.add(6, 0.5, 'celesta', 81, 0.5);
      sc.add(6.5, 2, 'celesta', 79, 0.55);
      sc.add(3, 4, 'bajo', 43, 0.4, undefined, true);
      return piece('amanecer', 80, 4, 8, sc, 2.4, 7);
    }
  }
}

/** Compone una pieza o cortinilla (cada llamada humaniza distinto según `rand`). */
export function compose(name: PieceName, rand: RandFn): Piece {
  switch (name) {
    case 'titulo':
      return composeTitulo(rand);
    case 'dia':
      return composeDia(rand);
    case 'noche':
      return composeNoche(rand);
    case 'peligro':
      return composePeligro(rand);
    case 'construccion':
      return composeConstruccion(rand);
    default:
      return composeStinger(name, rand);
  }
}

/* ------------------------------------------------------------------ */
/* Director                                                            */
/* ------------------------------------------------------------------ */

export interface MusicInput {
  mode: GameMode;
  paused: boolean;
  /** Hora del día 0..24. */
  hour: number;
  storm: boolean;
  /** Algún módulo en llamas. */
  fire: boolean;
  sleeping: boolean;
  dead: boolean;
}

/** Noche musical: de las 20:30 al amanecer (6:00, cuando sale el sol). */
export const isMusicNight = (hour: number): boolean => hour >= 20.5 || hour < 6;

/** Tema que pide el contexto (null = silencio). */
export function chooseMood(i: MusicInput): MusicMood | null {
  if (i.dead || i.mode === 'dead') return null;
  if (i.mode === 'menu') return 'titulo';
  if (i.fire || i.storm) return 'peligro';
  if (i.mode === 'build') return 'construccion';
  if (i.sleeping || isMusicNight(Number.isFinite(i.hour) ? i.hour : 12)) return 'noche';
  return 'dia';
}

/** Temas que entran enseguida y se repiten sin silencio (el título deja un respiro). */
export const REACTIVE: ReadonlySet<MusicMood> = new Set<MusicMood>(['titulo', 'peligro', 'construccion']);

/** Silencio (s) entre piezas tranquilas: solo el mar, para no cansar. */
export const SILENCE_MIN = 30;
export const SILENCE_MAX = 90;
/** Los temas que se encadenan se piden este tiempo (s) antes de acabar, para programarlos a tiempo. */
export const LOOP_LEAD = 0.3;

/** Lo que el director necesita del reproductor (WebAudio en el juego; falso en las pruebas). */
export interface MusicSink {
  /** Empieza un tema con fundido de entrada; devuelve su duración musical (s). */
  play(mood: MusicMood, fadeIn: number): number;
  /** Funde y para todo lo que suena (no las cortinillas). */
  fadeOut(seconds: number): void;
  /** Toca una cortinilla (agacha la música mientras suena); devuelve su duración (s). */
  stinger(name: StingerName): number;
}

export class MusicDirector {
  /** Tema sonando (null = silencio). */
  current: MusicMood | null = null;
  private endsAt = 0;
  private silenceUntil = 0;
  private blockedUntil = -Infinity;
  private lastStinger = -Infinity;
  private prevHour: number | null = null;
  private prevSleeping = false;
  private enabled = false;
  /** Tema forzado desde la depuración: se respeta hasta que acaba. */
  private forcedUntil = -Infinity;

  constructor(
    private readonly sink: MusicSink,
    private readonly rand: RandFn,
  ) {}

  /** Instante (s) hasta el que dura el silencio actual (depuración y pruebas). */
  get silenceEnds(): number {
    return this.silenceUntil;
  }

  private start(mood: MusicMood, now: number, fadeIn: number): void {
    const len = this.sink.play(mood, fadeIn);
    this.current = mood;
    this.endsAt = now + (Number.isFinite(len) && len > 0 ? len : 60);
  }

  private stop(seconds: number): void {
    if (this.current) this.sink.fadeOut(seconds);
    this.current = null;
  }

  update(now: number, input: MusicInput, enabled: boolean): void {
    const hour = Number.isFinite(input.hour) ? input.hour : 12;
    if (!enabled) {
      // Volumen de música a 0: silencio total y ninguna voz programada.
      this.stop(0.25);
      this.enabled = false;
      this.silenceUntil = now + 1;
      this.prevHour = hour;
      return;
    }
    this.enabled = true;
    const want = chooseMood(input);
    // Amanecer: al salir el sol despierto (no al saltar el reloj ni durmiendo), o al despertar por la mañana.
    const prev = this.prevHour;
    const woke = this.prevSleeping && !input.sleeping && hour >= 5.5 && hour < 11;
    this.prevHour = hour;
    this.prevSleeping = input.sleeping;
    const sunrise = prev !== null && prev < 6 && hour >= 6 && hour - prev < 1.5 && !input.sleeping;
    if ((sunrise || woke) && input.mode === 'play' && want === 'dia' && now >= this.blockedUntil) {
      this.stinger('amanecer', now);
      if (this.current === 'noche') this.stop(3);
      if (!this.current) this.silenceUntil = now + 6.5;
    }
    if (now < this.blockedUntil) {
      this.stop(1.5);
      return;
    }
    if (this.current && now < this.forcedUntil) return;
    if (want === null) {
      this.stop(2.5);
      this.silenceUntil = Math.max(this.silenceUntil, now + 3);
      return;
    }
    if (this.current) {
      if (this.current !== want) {
        if (REACTIVE.has(want) && want !== 'titulo') {
          // Fundido cruzado: entra ya (peligro, construcción).
          this.sink.fadeOut(want === 'construccion' ? 1.2 : 2);
          this.start(want, now, 1);
        } else if (REACTIVE.has(this.current)) {
          // Pasó el peligro o se salió del menú/construcción: un respiro y luego el tema tranquilo.
          this.stop(3);
          this.silenceUntil = now + 4 + this.rand() * 5;
        } else {
          // Día ↔ noche a mitad de pieza: se apaga despacio.
          this.stop(5);
          this.silenceUntil = now + 5 + this.rand() * 4;
        }
      } else if ((want === 'peligro' || want === 'construccion') && now >= this.endsAt - LOOP_LEAD) {
        // Se encadena sin silencio: el reproductor la empieza justo al acabar la anterior.
        const len = this.sink.play(want, 0);
        this.endsAt += Number.isFinite(len) && len > 0 ? len : 60;
      } else if (now >= this.endsAt) {
        this.current = null;
        this.silenceUntil = now + (want === 'titulo' ? 4 : SILENCE_MIN + this.rand() * (SILENCE_MAX - SILENCE_MIN));
      }
      return;
    }
    if (want === 'peligro' || want === 'construccion') this.start(want, now, 0.8);
    else if (now >= this.silenceUntil) this.start(want, now, want === 'titulo' ? 1.5 : 0.4);
  }

  /** Cortinilla (encargo, avistamiento, habitante, amanecer). Devuelve su duración o 0 si no sonó. */
  stinger(name: StingerName, now: number): number {
    if (!this.enabled || now < this.blockedUntil || now - this.lastStinger < 3) return 0;
    this.lastStinger = now;
    const len = this.sink.stinger(name);
    return Number.isFinite(len) && len > 0 ? len : 0;
  }

  /** Otra música (la llegada a Puerto Esperanza) suena `seconds`: calla y deja un silencio después. */
  block(now: number, seconds: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, now + seconds);
    this.stop(1.2);
    this.silenceUntil = this.blockedUntil + 12 + this.rand() * 15;
  }

  /** Depuración: toca un tema ya (con fundido cruzado), como si lo pidiera el contexto. */
  force(mood: MusicMood, now: number): void {
    this.stop(1);
    this.start(mood, now, 0.5);
    this.forcedUntil = this.endsAt;
  }

  /** Partida nueva o cargada: el reloj salta (sin amanecer falso). */
  reset(): void {
    this.prevHour = null;
    this.prevSleeping = false;
  }
}

/* ------------------------------------------------------------------ */
/* Mezcla fuera de línea (pruebas)                                      */
/* ------------------------------------------------------------------ */

/**
 * Mezcla mono de una pieza en JavaScript (sin reverb), con los mismos niveles que el reproductor.
 * `from`/`to` en s para renderizar solo un fragmento.
 */
export function mixPiece(p: Piece, sr = MUSIC_SR, from = 0, to = Infinity): Float32Array {
  const spb = secondsPerBeat(p);
  const end = Math.min(to, pieceLength(p) + p.tail);
  const n = Math.max(1, Math.round((end - from) * sr));
  const out = new Float32Array(n);
  const cache = new Map<string, Float32Array>();
  for (const note of p.notes) {
    const spec = INSTRUMENTS[note.i];
    const t = note.t * spb;
    const durSec = note.d * spb;
    if (t >= end || t + durSec + spec.ring < from) continue;
    const key = `${note.i}:${note.m}:${spec.sustain ? durSec.toFixed(2) : ''}:${note.ch?.join(',') ?? ''}`;
    let data = cache.get(key);
    if (!data) {
      data = renderNote(note.i, note.m, durSec, sr, note.ch);
      cache.set(key, data);
    }
    const g = note.v * spec.level;
    const damp = spec.sustain ? Infinity : durSec + dampExtra(note.i);
    const start = Math.round((t - from) * sr);
    for (let k = 0; k < data.length; k++) {
      const idx = start + k;
      if (idx < 0) continue;
      if (idx >= n) break;
      const tk = k / sr;
      const env = tk > damp ? Math.exp(-(tk - damp) / 0.05) : 1;
      if (env < 1e-4) break;
      out[idx] = out[idx]! + data[k]! * g * env;
    }
  }
  return out;
}

/** Cuánto sigue sonando (s) una nota pulsada tras su duración escrita antes de apagarla. */
export function dampExtra(i: InstName): number {
  return INSTRUMENTS[i].ring >= 1.8 ? 0.6 : 0.08;
}
