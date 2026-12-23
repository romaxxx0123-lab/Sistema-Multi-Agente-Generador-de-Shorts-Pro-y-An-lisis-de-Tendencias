/**
 * [AGENTE musica] Reproductor WebAudio de la banda sonora.
 *
 *   pieza A ─┐                      ┌─► bus de música (volumen de música) ─► master
 *   pieza B ─┴─► duck (diálogos) ───┤
 *               └► envío ─► reverb ─┘   cortinillas ─► bus (sin agacharse)
 *
 * - Planificación con lookahead: en cada frame se programan con `currentTime` las notas de los
 *   próximos `LOOKAHEAD` s (un hipo de frame no se oye) y se prerenderizan unas pocas de las
 *   siguientes. Cada nota es un búfer cacheado (musicSynth.ts) con su ganancia: dos nodos.
 * - Cada tema suena en su "ranura" con su propio fundido: dos ranuras a la vez = fundido cruzado.
 * - Ducking: `duck(nivel, s)` agacha la música (no las cortinillas) bajo diálogos y avisos.
 * - Con el volumen de música a 0 no se programa nada (ninguna voz).
 */
import { clamp } from '../core/math';
import { type RandFn } from './dsp';
import { compose, dampExtra, pieceLength, secondsPerBeat, type MusicMood, type MusicSink, type Piece, type StingerName } from './music';
import { INSTRUMENTS, instRate, noteKey, renderNote, type InstName } from './musicSynth';

/**
 * Cuánto se adelanta la programación de notas (s). Holgado: los fundidos y el ducking van por
 * ganancias (inmediatos) y así un tirón del hilo principal (abrir un panel, el recolector) no corta notas.
 */
export const LOOKAHEAD = 0.8;
/** Nivel de la banda sonora en la mezcla con el volumen de música al máximo. */
export const MUSIC_LEVEL = 2.1;
/** Prerender de búferes por delante de la programación (s) y como mucho cuántos por frame. */
const PREFETCH = 4;
const PREFETCH_PER_FRAME = 3;
/** Tiempo máximo (ms) de prerender por frame: el resto espera al siguiente. */
const PREFETCH_MS = 3;

const clockMs = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
/** Búferes de notas guardados (los más antiguos se descartan). */
const CACHE_MAX = 150;
/** Voces de música a la vez: por encima se saltan la percusión y luego todo. */
const VOICE_SOFT = 40;
const VOICE_HARD = 64;

interface Slot {
  piece: Piece;
  /** Instante del pulso 0 (reloj del contexto). */
  t0: number;
  spb: number;
  next: number;
  pre: number;
  dry: GainNode;
  wet: GainNode;
  chans: Map<string, AudioNode>;
  /** Desde aquí ya no se programan notas (fundido de salida). */
  stopAt: number | null;
  stinger: boolean;
  /** Fin de la última nota programada. */
  lastEnd: number;
}

interface MusicVoice {
  src: AudioBufferSourceNode;
  g: GainNode;
  start: number;
  end: number;
  slot: Slot;
}

export class MusicPlayer implements MusicSink {
  /** Bus de música: volumen de música × pausa (lo fija `update`). */
  readonly bus: GainNode;
  /** Paso bajo del bus: en pausa la música suena apagada, como tras una puerta. */
  private readonly tone: BiquadFilterNode;
  private muffled = false;
  private readonly duckDry: GainNode;
  private readonly duckWet: GainNode;
  private readonly reverb: ConvolverNode | null = null;
  private slots: Slot[] = [];
  private voices: MusicVoice[] = [];
  private readonly cache = new Map<string, AudioBuffer>();
  private duckLevel = 1;
  private duckEnd = 0;
  private lastGain = -1;
  /** Instante del frame anterior (el lookahead crece si los frames llegan espaciados). */
  private lastNow = -1;
  /** Notas programadas desde el principio (depuración y pruebas). */
  notes = 0;
  /** Último nivel de ducking aplicado (depuración y pruebas). */
  duckNow = 1;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Notas que fallaron al programarse; con demasiadas, la música se apaga sola (el resto del audio sigue). */
  private failures = 0;
  /** El navegador no acepta búferes a 11/22 kHz (WebKit antiguo): se renderiza a la frecuencia del contexto. */
  private nativeRate = false;

  constructor(
    readonly ctx: BaseAudioContext,
    dest: AudioNode,
    private readonly rand: RandFn,
  ) {
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 20000;
    this.tone.Q.value = 0.5;
    this.bus.connect(this.tone);
    this.tone.connect(dest);
    this.duckDry = ctx.createGain();
    this.duckDry.connect(this.bus);
    this.duckWet = ctx.createGain();
    if (typeof ctx.createConvolver === 'function') {
      try {
        const rv = ctx.createConvolver();
        rv.buffer = this.impulse(2.3);
        this.duckWet.connect(rv);
        rv.connect(this.bus);
        this.reverb = rv;
      } catch {
        this.reverb = null;
      }
    }
  }

  /** Respuesta al impulso de una sala de madera cálida: ruido estéreo que se apaga y se oscurece. */
  private impulse(seconds: number): AudioBuffer {
    const sr = this.ctx.sampleRate;
    const n = Math.max(1, Math.round(seconds * sr));
    const buf = this.ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      let seed = 1234567 + c * 7654321;
      const pre = Math.round(sr * 0.012);
      for (let i = pre; i < n; i++) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        const x = seed / 4294967296 - 0.5;
        const t = (i - pre) / sr;
        // Se oscurece con el tiempo: el paso bajo se cierra.
        const a = 0.55 * Math.exp(-t / 0.9) + 0.06;
        lp += a * (x - lp);
        d[i] = lp * Math.exp(-t / 0.42) * (t < 0.06 ? 0.6 + 6 * t : 1);
      }
    }
    return buf;
  }

  get hasReverb(): boolean {
    return this.reverb !== null;
  }

  /** Ranuras sonando (temas y cortinillas). */
  get playing(): string[] {
    return this.slots.map((s) => s.piece.name);
  }

  get voiceCount(): number {
    return this.voices.length;
  }

  /* ---------------- MusicSink ---------------- */

  play(mood: MusicMood, fadeIn: number): number {
    const p = compose(mood, this.rand);
    // Repetición de un tema que se encadena (peligro, construcción): empieza justo donde acaba el anterior.
    const now = this.ctx.currentTime;
    let at: number | undefined;
    for (const s of this.slots) {
      if (s.stinger || s.stopAt !== null || s.piece.name !== mood) continue;
      const end = s.t0 + pieceLength(s.piece);
      if (end > now - 0.02 && end < now + 1) at = end;
    }
    this.addSlot(p, false, at !== undefined ? 0 : fadeIn, at);
    return pieceLength(p);
  }

  fadeOut(seconds: number): void {
    const now = this.ctx.currentTime;
    const sec = Math.max(0.05, seconds);
    for (const s of this.slots) {
      if (s.stinger || s.stopAt !== null) continue;
      for (const g of [s.dry, s.wet]) {
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(g.gain.value, now);
        g.gain.setTargetAtTime(0, now, sec / 3);
      }
      s.stopAt = now + sec;
    }
  }

  stinger(name: StingerName): number {
    const p = compose(name, this.rand);
    this.addSlot(p, true, 0);
    const len = pieceLength(p) + p.tail * 0.5;
    // La música de fondo se agacha mientras suena la cortinilla.
    this.duck(0.3, len);
    return len;
  }

  /* ---------------- Control ---------------- */

  /** Agacha la música a `level` (0..1) durante `seconds` (se queda con el más fuerte). */
  duck(level: number, seconds: number): void {
    if (!Number.isFinite(level) || !Number.isFinite(seconds)) return;
    const now = this.ctx.currentTime;
    const lv = clamp(level, 0, 1);
    if (now >= this.duckEnd) this.duckLevel = lv;
    else this.duckLevel = Math.min(this.duckLevel, lv);
    this.duckEnd = Math.max(this.duckEnd, now + Math.max(0.05, seconds));
  }

  /** Música apagada (pausa): paso bajo suave; false la devuelve brillante. */
  setMuffled(on: boolean): void {
    if (on === this.muffled) return;
    this.muffled = on;
    this.tone.frequency.setTargetAtTime(on ? 1100 : 20000, this.ctx.currentTime, on ? 0.08 : 0.25);
  }

  get isMuffled(): boolean {
    return this.muffled;
  }

  /** Corta todo al instante (cambio de partida, cierre). */
  stopAll(): void {
    const now = this.ctx.currentTime;
    for (const v of this.voices) {
      try {
        v.g.gain.cancelScheduledValues(now);
        v.g.gain.setTargetAtTime(0, now, 0.02);
        v.src.stop(now + 0.1);
      } catch {
        /* ya parada */
      }
    }
    for (const s of this.slots) s.stopAt = now;
  }

  /**
   * Un paso por frame: volumen del bus, ducking, programación con lookahead y limpieza.
   * @param gain ganancia final del bus (volumen de música × pausa); 0 = no se programa nada.
   * @param horizon cuánto se programa por delante (s); un render fuera de línea lo programa todo.
   */
  update(gain: number, horizon = LOOKAHEAD): void {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (this.failures > 24) gain = 0;
    // Con frames lentos (equipo modesto, un tirón) se programa más por delante para no perder notas.
    const frame = this.lastNow >= 0 ? now - this.lastNow : 0;
    this.lastNow = now;
    const ahead = Math.max(horizon, Math.min(3, frame * 1.6 + 0.05));
    const g = Number.isFinite(gain) ? clamp(gain, 0, 3) : 0;
    if (Math.abs(g - this.lastGain) > 1e-4) {
      this.bus.gain.setTargetAtTime(g, now, g < this.lastGain ? 0.08 : 0.25);
      this.lastGain = g;
    }
    const duck = now < this.duckEnd ? this.duckLevel : 1;
    if (now >= this.duckEnd) this.duckLevel = 1;
    if (Math.abs(duck - this.duckNow) > 1e-3) {
      // Baja deprisa y vuelve despacio.
      const tau = duck < this.duckNow ? 0.07 : 0.45;
      this.duckDry.gain.setTargetAtTime(duck, now, tau);
      this.duckWet.gain.setTargetAtTime(duck, now, tau);
      this.duckNow = duck;
    }
    const silent = g <= 0.0005;
    if (silent) {
      // Sin volumen: se descarta lo pendiente (no se crean voces).
      for (const s of this.slots) s.next = s.piece.notes.length;
    } else this.scheduleAhead(now, ahead);
    for (const s of this.slots) {
      if (silent || s.stopAt !== null) continue;
      const notes = s.piece.notes;
      // Prerender de las notas siguientes (pocas por frame y con tope de tiempo).
      let budget = PREFETCH_PER_FRAME;
      const started = clockMs();
      if (s.pre < s.next) s.pre = s.next;
      while (s.pre < notes.length && budget > 0 && clockMs() - started < PREFETCH_MS) {
        const n = notes[s.pre]!;
        if (s.t0 + n.t * s.spb > now + ahead + PREFETCH) break;
        if (!this.cache.has(noteKey(n.i, n.m, n.d * s.spb, n.ch))) {
          try {
            this.buffer(n.i, n.m, n.d * s.spb, n.ch);
          } catch {
            this.failures++;
          }
          budget--;
        }
        s.pre++;
      }
    }
    // Limpieza de voces terminadas y de ranuras acabadas.
    if (this.voices.length) {
      const keep: MusicVoice[] = [];
      for (const v of this.voices) {
        if (v.end + 0.1 < now) {
          v.src.disconnect();
          v.g.disconnect();
        } else keep.push(v);
      }
      this.voices = keep;
    }
    this.slots = this.slots.filter((s) => {
      const done = s.next >= s.piece.notes.length && now > Math.max(s.lastEnd, s.t0) + 0.3;
      const stopped = s.stopAt !== null && now > s.stopAt + 0.3 && !this.voices.some((v) => v.slot === s);
      if (!(done || stopped)) return true;
      this.disposeSlot(s);
      return false;
    });
  }

  /**
   * Temporizador propio (además del frame del juego): programa las notas cercanas aunque el
   * render vaya lento o dé un tirón. Solo en el navegador.
   */
  startTimer(ms = 90): void {
    if (this.timer !== null || typeof setInterval !== 'function') return;
    this.timer = setInterval(() => this.pump(), ms);
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }

  private pump(): void {
    try {
      if ((this.ctx as { state?: string }).state !== 'running' || this.lastGain <= 0.0005 || this.failures > 24) return;
      this.scheduleAhead(this.ctx.currentTime, LOOKAHEAD);
    } catch {
      this.failures++;
    }
  }

  /** Programa las notas de cada ranura que caen antes de `now + ahead`. */
  private scheduleAhead(now: number, ahead: number): void {
    for (const s of this.slots) {
      const notes = s.piece.notes;
      while (s.next < notes.length) {
        const n = notes[s.next]!;
        const when = s.t0 + n.t * s.spb;
        if (when > now + ahead) break;
        s.next++;
        if (s.stopAt !== null && when >= s.stopAt) continue;
        // Una nota que llega tarde (un tirón) suena si es por poco; si no, se salta.
        if (when < now - 0.12) continue;
        try {
          this.schedule(s, n, Math.max(now + 0.005, when));
        } catch (err) {
          if (++this.failures === 1) console.warn('[Música] no se pudo programar una nota', err);
        }
      }
    }
  }

  /* ---------------- Interno ---------------- */

  private addSlot(p: Piece, stinger: boolean, fadeIn: number, at?: number): void {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const fi = Math.max(0, fadeIn);
    for (const gn of [dry, wet]) {
      if (fi > 0.06) {
        gn.gain.setValueAtTime(0, now);
        gn.gain.setTargetAtTime(1, now, fi / 3);
      } else gn.gain.value = 1;
    }
    if (stinger) {
      dry.connect(this.bus);
      if (this.reverb) wet.connect(this.reverb);
    } else {
      dry.connect(this.duckDry);
      wet.connect(this.duckWet);
    }
    this.slots.push({ piece: p, t0: at ?? now + 0.06, spb: secondsPerBeat(p), next: 0, pre: 0, dry, wet, chans: new Map(), stopAt: null, stinger, lastEnd: now });
  }

  private disposeSlot(s: Slot): void {
    for (const n of s.chans.values()) n.disconnect();
    s.dry.disconnect();
    s.wet.disconnect();
    s.chans.clear();
  }

  /** Canal de un instrumento en una ranura: panorama fijo y envío a la reverb. */
  private chan(s: Slot, i: InstName): AudioNode {
    let c = s.chans.get(i);
    if (c) return c;
    const ctx = this.ctx;
    const spec = INSTRUMENTS[i];
    const input = ctx.createGain();
    if (typeof ctx.createStereoPanner === 'function' && Math.abs(spec.pan) > 0.01) {
      const p = ctx.createStereoPanner();
      p.pan.value = spec.pan;
      input.connect(p);
      p.connect(s.dry);
      s.chans.set(`${i}:pan`, p);
    } else input.connect(s.dry);
    if (this.reverb && spec.wet > 0) {
      const send = ctx.createGain();
      send.gain.value = spec.wet;
      input.connect(send);
      send.connect(s.wet);
      s.chans.set(`${i}:send`, send);
    }
    s.chans.set(i, input);
    c = input;
    return c;
  }

  private buffer(i: InstName, m: number, durSec: number, ch?: readonly number[]): AudioBuffer {
    const key = noteKey(i, m, durSec, ch);
    const hit = this.cache.get(key);
    if (hit) {
      // Usado ahora: al final de la cola (orden de inserción = antigüedad).
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const q = INSTRUMENTS[i].sustain ? Math.max(0.05, Math.round(durSec / 0.05) * 0.05) : durSec;
    let sr = this.nativeRate ? this.ctx.sampleRate : instRate(i);
    let data = renderNote(i, m, q, sr, ch);
    let buf: AudioBuffer;
    try {
      buf = this.ctx.createBuffer(1, data.length, sr);
    } catch {
      // Frecuencia no admitida: se renderiza a la del contexto (más caro, pero suena).
      this.nativeRate = true;
      sr = this.ctx.sampleRate;
      data = renderNote(i, m, q, sr, ch);
      buf = this.ctx.createBuffer(1, data.length, sr);
    }
    buf.getChannelData(0).set(data);
    this.cache.set(key, buf);
    if (this.cache.size > CACHE_MAX) {
      const first = this.cache.keys().next().value;
      if (first !== undefined) this.cache.delete(first);
    }
    return buf;
  }

  private schedule(s: Slot, n: Piece['notes'][number], when: number): void {
    const spec = INSTRUMENTS[n.i];
    const perc = n.i === 'shaker' || n.i === 'escobilla' || n.i === 'madera';
    // Voces que sonarán a la vez que esta (las ya terminadas no cuentan).
    let active = 0;
    for (const v of this.voices) if (v.start <= when + 1e-3 && v.end > when) active++;
    if (active >= VOICE_HARD || (perc && active >= VOICE_SOFT)) return;
    const ctx = this.ctx;
    const durSec = n.d * s.spb;
    const buf = this.buffer(n.i, n.m, durSec, n.ch);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    const level = clamp(n.v, 0, 1) * spec.level;
    g.gain.value = level;
    src.connect(g);
    g.connect(this.chan(s, n.i));
    let end = when + buf.duration;
    if (!spec.sustain) {
      const rel = when + durSec + dampExtra(n.i);
      if (rel + 0.05 < end) {
        g.gain.setValueAtTime(level, rel);
        g.gain.setTargetAtTime(0, rel, 0.05);
        end = rel + 0.35;
      }
    }
    src.start(when);
    src.stop(end);
    this.voices.push({ src, g, start: when, end, slot: s });
    s.lastEnd = Math.max(s.lastEnd, end);
    this.notes++;
  }

  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.stopAll();
    for (const s of this.slots) this.disposeSlot(s);
    this.slots = [];
    this.bus.disconnect();
    this.tone.disconnect();
    this.reverb?.disconnect();
    this.cache.clear();
  }
}
