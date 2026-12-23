// La música de la isla, compuesta en el momento (no hay grabaciones). Cada tanto entra una pieza corta y después se
// calla un rato, para que se oiga el mar. De día suena en mayor; de noche, más lenta y en dórico; tras una muerte, en
// menor y despacio; tras una boda, un nacimiento o una era nueva, alegre. Los instrumentos son los de la época: flauta,
// tambor y un zumbido grave al principio; lira y arpa después; laúd y cuerdas en los imperios; piano con el vapor y la
// electricidad; sintetizadores al final. Cada pieza tiene su motivo, que vuelve variado (A A' B A), como una canción.
import type { Sound } from './audio';

export type Mood = 'calma' | 'alegria' | 'duelo' | 'tension' | 'triunfo' | 'fiesta';
export interface MusicState { hour: number; era: number; rain: number; mood: Mood; fast: boolean; }

const KEY = 'agora.musica';
const MODES: Record<string, number[]> = {
  jonico: [0, 2, 4, 5, 7, 9, 11], dorico: [0, 2, 3, 5, 7, 9, 10], eolico: [0, 2, 3, 5, 7, 8, 10], frigio: [0, 1, 3, 5, 7, 8, 10],
  lidio: [0, 2, 4, 6, 7, 9, 11],
};
/** Las progresiones (grados de la escala, desde 0) que suenan bien en cada modo. */
const PROG: Record<string, number[][]> = {
  jonico: [[0, 4, 5, 3], [0, 3, 4, 0], [0, 5, 3, 4], [3, 0, 4, 0], [0, 3, 5, 4]],
  dorico: [[0, 3, 0, 6], [0, 6, 5, 6], [0, 3, 6, 0], [0, 2, 3, 0]],
  eolico: [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6], [0, 5, 3, 4]],
  frigio: [[0, 1, 0, 6], [0, 1, 6, 0], [0, 5, 1, 0]],
  lidio: [[0, 1, 0, 4], [0, 1, 5, 4], [0, 4, 1, 0]],
};
type Family = 'antigua' | 'lira' | 'laud' | 'piano' | 'sinte';
const familyOf = (era: number): Family => (era <= 2 ? 'antigua' : era <= 6 ? 'lira' : era <= 10 ? 'laud' : era <= 13 ? 'piano' : 'sinte');
interface Note { at: number; dur: number; step: number; }          // en tiempos; step: índice en la escala de la melodía
interface Piece {
  mood: Mood; fam: Family; root: number; mode: number[]; mel: number[]; prog: number[];
  bpm: number; bars: number; bar: number; beat: number; motif: Note[]; form: string[]; night: boolean; drums: boolean;
}

export class Music {
  on = true;
  private bus: GainNode | null = null; private wet: GainNode | null = null; private duckG: GainNode | null = null;
  private piece: Piece | null = null;
  private next = 0;                 // cuándo (en el reloj del audio) toca el próximo tiempo
  private quietUntil = 0;           // hasta cuándo se calla (la pausa entre piezas)
  private lastMood: Mood = 'calma';
  private rnd = Math.random;

  constructor(private sound: Sound) {
    try { this.on = localStorage.getItem(KEY) !== '0'; } catch { /* sin almacenamiento: con música */ }
  }
  set(on: boolean) {
    this.on = on;
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* no se recuerda, pero anda */ }
    const c = this.sound.ctx;
    if (c && this.bus) this.bus.gain.setTargetAtTime(on ? 1 : 0, c.currentTime, 0.4);
    if (!on) this.piece = null;
    else if (c) this.quietUntil = c.currentTime + 2.5;          // al prenderla, entra enseguida
  }
  /** Cuando suena algo importante (una campana, un acorde), la música se corre un poco. */
  duck(sec = 2.2) {
    const c = this.sound.ctx; if (!c || !this.duckG) return;
    const t = c.currentTime;
    this.duckG.gain.cancelScheduledValues(t);
    this.duckG.gain.setTargetAtTime(0.35, t, 0.08);
    this.duckG.gain.setTargetAtTime(1, t + sec, 0.6);
  }

  private build(c: AudioContext) {
    const out = this.sound.out; if (!out) return false;
    this.duckG = c.createGain(); this.duckG.connect(out);
    this.bus = c.createGain(); this.bus.gain.value = this.on ? 1 : 0; this.bus.connect(this.duckG);
    // una sala: el eco largo y suave que hace que las notas respiren
    const len = Math.floor(c.sampleRate * 2.6), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    const conv = c.createConvolver(); conv.buffer = ir;
    this.wet = c.createGain(); this.wet.gain.value = 0.34;
    this.wet.connect(conv); conv.connect(this.bus);
    this.quietUntil = c.currentTime + 6;                          // la primera, al ratito de empezar
    return true;
  }

  /** Cada pocos cuadros: programa las notas que vienen (un poco por adelantado, para que no se trabe). */
  update(st: MusicState) {
    const c = this.sound.ctx;
    if (!c || c.state !== 'running' || !this.sound.on) return;
    if (!this.bus && !this.build(c)) return;
    if (!this.on) return;
    const t = c.currentTime;
    // lo que pasó cambia el ánimo: si estaba callada, entra enseguida; si sonaba otra cosa, la cierra
    if (st.mood !== this.lastMood) {
      const strong = st.mood === 'duelo' || st.mood === 'triunfo' || st.mood === 'tension' || st.mood === 'fiesta';
      if (strong) {
        if (!this.piece) this.quietUntil = Math.min(this.quietUntil, t + 1.5 + this.rnd() * 2);
        else if (this.piece.mood !== st.mood) this.piece.bars = Math.min(this.piece.bars, this.piece.bar + 1);
      }
      this.lastMood = st.mood;
    }
    if (!this.piece) {
      if (t < this.quietUntil) return;
      this.piece = this.compose(st);
      this.next = t + 0.12;
    }
    if (this.next < t - 0.25) this.next = t + 0.05;                 // la pestaña estuvo dormida: se retoma sin amontonar
    let guard = 0;
    while (this.piece && this.next < t + 0.45 && guard++ < 16) this.beat(st);
  }

  // ------------------------------------------------------------------ componer
  private compose(st: MusicState): Piece {
    const h = st.hour, night = h < 5.5 || h > 20.5, dusk = h >= 18 && h <= 20.5, dawn = h >= 5.5 && h < 8;
    const mood = st.mood;
    const modeName = mood === 'duelo' ? 'eolico' : mood === 'tension' ? 'frigio' : mood === 'triunfo' ? (this.rnd() < 0.3 ? 'lidio' : 'jonico')
      : mood === 'fiesta' ? (this.rnd() < 0.3 ? 'dorico' : 'jonico')
      : night ? 'dorico' : dusk && this.rnd() < 0.5 ? 'dorico' : 'jonico';
    const mode = MODES[modeName];
    const minor = mode[2] === 3;
    const mel = minor ? [0, 3, 5, 7, 10] : modeName === 'lidio' ? [0, 2, 4, 6, 7, 9, 11] : [0, 2, 4, 7, 9];   // pentatónica: nunca choca
    const roots = [146.83, 164.81, 174.61, 196.0, 220.0];           // re, mi, fa, sol, la
    const root = roots[Math.floor(this.rnd() * roots.length)];
    const progs = PROG[modeName];
    const p4 = progs[Math.floor(this.rnd() * progs.length)];
    const bars = mood === 'duelo' ? 8 : mood === 'tension' ? 8 : mood === 'calma' ? (night ? 8 : 12) : 16;
    const prog: number[] = [];
    for (let i = 0; i < bars; i++) prog.push(p4[i % 4]);
    prog[bars - 1] = 0;                                           // termina en casa
    let bpm = mood === 'fiesta' ? 128 : mood === 'duelo' ? 56 : mood === 'tension' ? 92 : mood === 'triunfo' ? 96 : mood === 'alegria' ? 100 : night ? 60 : dawn ? 70 : 80;
    if (st.rain > 0.5) bpm *= 0.9;
    bpm *= 0.94 + this.rnd() * 0.12;
    const fam = familyOf(st.era);
    const drums = mood === 'fiesta' || (mood === 'alegria' || mood === 'triunfo' || mood === 'tension') && !night || (fam === 'sinte' && !night && mood !== 'duelo');
    const form = bars === 8 ? ['A', 'A2', 'B', 'A'] : bars === 12 ? ['A', 'A2', 'B', 'B2', 'A', 'A2'] : ['A', 'A2', 'B', 'A', 'A', 'A2', 'B2', 'A'];
    return { mood, fam, root, mode, mel, prog, bpm, bars, bar: 0, beat: 0, motif: this.motif(mood), form, night, drums };
  }
  /** Un motivo de dos compases: el ritmo según el ánimo, la melodía que camina de a pasos chicos. */
  private motif(mood: Mood): Note[] {
    const R: Record<Mood, number[][]> = {
      calma: [[1, 1, 2], [2, 1, 1], [1.5, 0.5, 2], [2, 2], [1, 1, 1, 1]],
      alegria: [[0.5, 0.5, 1, 1, 1], [1, 0.5, 0.5, 2], [0.5, 0.5, 0.5, 0.5, 2], [1.5, 0.5, 1, 1]],
      triunfo: [[1, 0.5, 0.5, 2], [1.5, 0.5, 2], [0.5, 0.5, 1, 2]],
      duelo: [[2, 2], [3, 1], [4], [2, 1, 1]],
      tension: [[0.5, 0.5, 0.5, 0.5, 2], [1, 1, 2], [0.5, 1.5, 2]],
      fiesta: [[0.5, 0.5, 0.5, 0.5, 1, 1], [1, 0.5, 0.5, 1, 1], [0.5, 0.5, 1, 0.5, 0.5, 1], [0.75, 0.25, 0.5, 0.5, 1, 1]],
    };
    const out: Note[] = [];
    let at = 0, step = 0;
    for (let bar = 0; bar < 2; bar++) {
      const pat = R[mood][Math.floor(this.rnd() * R[mood].length)];
      for (const d of pat) {
        if (!(bar === 1 && d === pat[pat.length - 1]) && this.rnd() < (mood === 'duelo' ? 0.22 : mood === 'fiesta' ? 0.04 : 0.1)) { at += d; continue; }   // un silencio
        out.push({ at, dur: d, step });
        const r = this.rnd();
        step += r < 0.35 ? 1 : r < 0.7 ? -1 : r < 0.82 ? 2 : r < 0.94 ? -2 : 0;
        step = Math.max(-3, Math.min(5, step));
        at += d;
      }
    }
    return out;
  }
  /** La frase de esta parte: el motivo tal cual, variado al final, o uno nuevo (la parte B). */
  private phrase(p: Piece, part: string): Note[] {
    if (part === 'A') return p.motif;
    if (part === 'A2') return p.motif.map((n, i) => i >= p.motif.length - 2 ? { ...n, step: n.step + (this.rnd() < 0.5 ? 1 : -1) } : n);
    const key = `__${part}`;
    const cache = (p as unknown as Record<string, Note[]>);
    if (!cache[key]) cache[key] = part === 'B2' && cache.__B ? cache.__B.map(n => ({ ...n, step: n.step - 1 })) : this.motif(p.mood).map(n => ({ ...n, step: n.step + 2 }));
    return cache[key];
  }

  // ------------------------------------------------------------------ tocar
  private beat(st: MusicState) {
    const p = this.piece!, c = this.sound.ctx!;
    const spb = 60 / p.bpm, t = this.next;
    const bar = p.bar, beat = p.beat;
    const deg = p.prog[bar];
    const chord = [0, 2, 4].map(k => this.deg(p, deg + k));       // semitonos desde la tónica
    const last = bar === p.bars - 1;
    const fade = last ? 0.75 : bar === 0 ? 0.85 : 1;
    // el acorde de fondo y el bajo, al empezar el compás
    if (beat === 0) {
      this.pad(t, chord.map(s => p.root * Math.pow(2, s / 12)), spb * 4 * (last ? 2 : 1), p, fade);
      this.bass(t, p.root / 2 * Math.pow(2, chord[0] / 12), spb * (p.mood === 'duelo' ? 4 : 2), p, fade);
    } else if (p.mood === 'fiesta' && !last) {                    // bajo que salta: tónica y quinta en cada tiempo
      this.bass(t, p.root / 2 * Math.pow(2, chord[beat % 2 ? 2 : 0] / 12 - (beat % 2 && chord[2] > 9 ? 1 : 0)), spb * 0.9, p, fade * 0.75);
    } else if (beat === 2 && (p.mood === 'alegria' || p.mood === 'triunfo') && !last) {
      this.bass(t, p.root / 2 * Math.pow(2, chord[2] / 12 - (chord[2] > 9 ? 1 : 0)), spb * 2, p, fade * 0.8);
    }
    // la melodía: la frase de esta parte (cada dos compases)
    const part = p.form[Math.floor(bar / 2) % p.form.length];
    const ph = this.phrase(p, part), off = (bar % 2) * 4;
    const base = this.nearest(p, chord[0]);
    for (const n of ph) {
      if (n.at < off + beat || n.at >= off + beat + 1) continue;
      const when = t + (n.at - off - beat) * spb;
      let step = base + n.step;
      if (last && n === ph[ph.length - 1]) step = this.nearest(p, 0);   // la última nota, en la tónica
      const semis = p.mel[((step % p.mel.length) + p.mel.length) % p.mel.length] + 12 * Math.floor(step / p.mel.length);
      const f = p.root * 2 * Math.pow(2, semis / 12);
      this.lead(when, f, Math.min(n.dur, last ? 4 : n.dur) * spb, p, fade);
    }
    // el ritmo (cuando lo hay)
    if (p.drums && !last) this.perc(t, beat, spb, p);
    // avanzar
    this.next += spb;
    if (++p.beat >= 4) {
      p.beat = 0;
      if (++p.bar >= p.bars) {
        this.piece = null;
        const night = st.hour < 5.5 || st.hour > 20.5;
        this.quietUntil = p.mood === 'fiesta' && st.mood === 'fiesta' ? this.next + 1.5 + this.rnd() * 2.5   // en la fiesta no se para de tocar
          : this.next + spb * 4 + (night ? 40 : 25) + this.rnd() * (st.fast ? 20 : 45);
      }
    }
  }
  /** Semitonos del grado g de la escala (con octavas). */
  private deg(p: Piece, g: number) { const n = p.mode.length; return p.mode[((g % n) + n) % n] + 12 * Math.floor(g / n); }
  /** El índice de la escala de la melodía más cerca de esos semitonos (en la octava del medio). */
  private nearest(p: Piece, semis: number) {
    let best = 0, bd = 99;
    for (let i = -2; i < p.mel.length + 2; i++) {
      const s = p.mel[((i % p.mel.length) + p.mel.length) % p.mel.length] + 12 * Math.floor(i / p.mel.length);
      const d = Math.abs(s - semis);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  // ------------------------------------------------------------------ instrumentos
  private node(v: number, dry = 1, wet = 1): GainNode {
    const c = this.sound.ctx!, g = c.createGain();
    if (dry > 0) { const d = c.createGain(); d.gain.value = dry; g.connect(d); d.connect(this.bus!); }
    if (wet > 0) { const w = c.createGain(); w.gain.value = wet; g.connect(w); w.connect(this.wet!); }
    g.gain.value = 0; void v;
    return g;
  }
  private env(g: GainNode, t: number, peak: number, a: number, hold: number, rel: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    if (hold > 0) g.gain.setValueAtTime(Math.max(0.0002, peak), t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + rel);
  }
  private osc(type: OscillatorType, f: number, t: number, end: number, to: AudioNode, det = 0) {
    const o = this.sound.ctx!.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det;
    o.connect(to); o.start(t); o.stop(end + 0.05); return o;
  }
  /** La melodía, con el instrumento de la época. */
  private lead(t: number, f: number, dur: number, p: Piece, k: number) {
    const c = this.sound.ctx!;
    switch (p.fam) {
      case 'antigua': {                                           // una flauta de caña: aire, y un vibrato que llega tarde
        const g = this.node(0, 0.8, 0.9), v = 0.05 * k;
        this.env(g, t, v, 0.07, Math.max(0, dur - 0.2), 0.22);
        const o = this.osc('sine', f, t, t + dur + 0.3, g);
        const o2 = this.osc('sine', f * 2, t, t + dur + 0.3, this.mix(g, 0.12));
        const lfo = c.createOscillator(); lfo.frequency.value = 5.2; const lg = c.createGain(); lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.012, t + Math.min(0.5, dur));
        lfo.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency); lfo.start(t); lfo.stop(t + dur + 0.35);
        this.breath(t, f * 1.5, 0.012 * k);
        break;
      }
      case 'lira': {                                              // cuerdas pulsadas que se apagan solas
        const g = this.node(0, 0.75, 1), v = 0.07 * k, dec = Math.max(1.2, dur * 1.2);
        this.env(g, t, v, 0.004, 0, dec);
        const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(f * 6, t); fl.frequency.exponentialRampToValueAtTime(f * 1.6, t + dec); fl.connect(g);
        this.osc('triangle', f, t, t + dec, fl); this.osc('sine', f * 2.005, t, t + dec * 0.6, this.mix(fl, 0.3));
        break;
      }
      case 'laud': {                                              // un laúd: más brillo al pulsar, cuerpo de madera
        const g = this.node(0, 0.8, 0.9), v = 0.055 * k, dec = Math.max(0.9, dur);
        this.env(g, t, v, 0.003, 0, dec);
        const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.Q.value = 2; fl.frequency.setValueAtTime(f * 8, t); fl.frequency.exponentialRampToValueAtTime(f * 1.3, t + dec * 0.8); fl.connect(g);
        this.osc('sawtooth', f, t, t + dec, fl, -4); this.osc('sawtooth', f, t, t + dec, fl, 4);
        break;
      }
      case 'piano': {                                             // un piano: los parciales se apagan de arriba para abajo
        const v = 0.06 * k, dec = Math.max(1.6, dur * 1.5);
        for (const [m, a] of [[1, 1], [2.002, 0.4], [3.006, 0.18], [4.01, 0.08]] as [number, number][]) {
          const g = this.node(0, 0.8, 0.8); this.env(g, t, v * a, 0.004, 0, dec / m);
          this.osc('sine', f * m, t, t + dec / m, g);
        }
        break;
      }
      case 'sinte': {                                             // un sintetizador: onda cuadrada con un filtro que se cierra
        const g = this.node(0, 0.7, 0.8), v = 0.035 * k;
        this.env(g, t, v, 0.01, Math.max(0, dur * 0.6), 0.35);
        const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.Q.value = 4; fl.frequency.setValueAtTime(f * 7, t); fl.frequency.exponentialRampToValueAtTime(f * 2, t + 0.25); fl.connect(g);
        this.osc('square', f, t, t + dur + 0.4, fl); this.osc('sawtooth', f * 1.003, t, t + dur + 0.4, this.mix(fl, 0.5));
        break;
      }
    }
  }
  /** El acorde de fondo: suave, que entra y sale despacio. */
  private pad(t: number, fs: number[], dur: number, p: Piece, k: number) {
    const c = this.sound.ctx!;
    const v = (p.fam === 'antigua' ? 0.012 : p.fam === 'sinte' ? 0.014 : 0.011) * k * (p.night ? 0.85 : 1);
    const g = this.node(0, 0.6, 1);
    this.env(g, t, v, Math.min(1.2, dur * 0.3), dur * 0.45, dur * 0.5);
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = p.fam === 'sinte' ? 1400 : p.fam === 'antigua' ? 600 : 1000; fl.connect(g);
    const type: OscillatorType = p.fam === 'antigua' || p.fam === 'lira' ? 'triangle' : 'sawtooth';
    for (const f of fs) { this.osc(type, f, t, t + dur * 1.3, fl, -6); this.osc(type, f, t, t + dur * 1.3, fl, 6); }
  }
  private bass(t: number, f: number, dur: number, p: Piece, k: number) {
    const g = this.node(0, 1, 0.3), v = (p.fam === 'sinte' ? 0.06 : 0.05) * k;
    this.env(g, t, v, 0.01, dur * 0.4, dur * 0.6);
    this.osc(p.fam === 'sinte' ? 'sawtooth' : 'sine', f, t, t + dur * 1.1, p.fam === 'sinte' ? this.low(g, 300) : g);
    if (p.fam === 'antigua') this.osc('sine', f * 1.5, t, t + dur * 1.1, this.mix(g, 0.35));   // el zumbido: tónica y quinta
  }
  /** Tambor, pandero o caja de ritmos, según la época. */
  private perc(t: number, beat: number, spb: number, p: Piece) {
    const c = this.sound.ctx!;
    const drum = (at: number, f0: number, v: number) => {
      const g = this.node(0, 1, 0.25); this.env(g, at, v, 0.003, 0, 0.22);
      const o = this.osc('sine', f0, at, at + 0.25, g); o.frequency.exponentialRampToValueAtTime(f0 * 0.45, at + 0.2);
    };
    const hiss = (at: number, f: number, v: number, dec: number) => {
      const n = this.sound.noiseBuf; if (!n) return;
      const b = c.createBufferSource(); b.buffer = n;
      const fl = c.createBiquadFilter(); fl.type = 'highpass'; fl.frequency.value = f;
      const g = this.node(0, 1, 0.3); this.env(g, at, v, 0.002, 0, dec);
      b.connect(fl); fl.connect(g); b.start(at, Math.random() * 1.5); b.stop(at + dec + 0.05);
    };
    if (p.mood === 'fiesta') {                                    // bombo, palmas en el dos y el cuatro, y un sonajero
      drum(t, beat === 0 ? 112 : 140, beat === 0 ? 0.13 : beat === 2 ? 0.09 : 0.05);
      if (beat % 2 === 1) { hiss(t, 1600, 0.045, 0.09); hiss(t + 0.012, 2200, 0.03, 0.07); }
      hiss(t + spb / 2, 7000, 0.013, 0.04);
      return;
    }
    switch (p.fam) {
      case 'antigua': if (beat === 0) drum(t, 120, 0.11); else if (beat === 2) drum(t, 150, 0.07); if (p.mood !== 'tension') hiss(t + spb / 2, 5000, 0.012, 0.05); break;
      case 'lira': case 'laud': if (beat === 0) drum(t, 110, 0.07); hiss(t, 7000, beat % 2 ? 0.008 : 0.014, 0.07); break;
      case 'piano': if (beat === 0 || beat === 2) drum(t, 90, 0.05); hiss(t + spb / 2, 8000, 0.006, 0.04); break;
      case 'sinte': if (beat === 0 || beat === 2) drum(t, 140, 0.12); hiss(t + spb / 2, 9000, 0.014, 0.03); if (beat === 1 || beat === 3) hiss(t, 2500, 0.02, 0.12); break;
    }
  }
  private breath(t: number, f: number, v: number) {
    const c = this.sound.ctx!, n = this.sound.noiseBuf; if (!n) return;
    const b = c.createBufferSource(); b.buffer = n;
    const fl = c.createBiquadFilter(); fl.type = 'bandpass'; fl.frequency.value = f; fl.Q.value = 1.5;
    const g = this.node(0, 1, 0.5); this.env(g, t, v, 0.03, 0, 0.12);
    b.connect(fl); fl.connect(g); b.start(t, Math.random() * 1.5); b.stop(t + 0.2);
  }
  private mix(to: AudioNode, v: number) { const g = this.sound.ctx!.createGain(); g.gain.value = v; g.connect(to); return g; }
  private low(to: AudioNode, f: number) { const fl = this.sound.ctx!.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = f; fl.connect(to); return fl; }
}

/** El ánimo de la isla en este momento: lo último importante que pasó, o lo que siente quien vivís. */
export class MoodWatch {
  private seen = -1;
  private mood: Mood = 'calma'; private until = 0;
  update(fx: { id: number; k: string }[], now: number, me?: { emo: { pena: number; enojo: number; alegria: number }; needs: { miedo: number } }, party = false, storm = 0): Mood {
    if (this.seen < 0) { this.seen = fx.reduce((m, f) => Math.max(m, f.id), 0); }   // lo de antes de abrir la isla ya pasó
    for (const f of fx) {
      if (f.id <= this.seen) continue;
      this.seen = Math.max(this.seen, f.id);
      const m: Mood | null = f.k === 'muere' ? 'duelo' : f.k === 'era' || f.k === 'descubre' || f.k === 'despegue' || f.k === 'bote' ? 'triunfo'
        : f.k === 'nace' || f.k === 'boda' ? 'alegria' : f.k === 'incendio' || f.k === 'naufrago' ? 'tension' : null;
      if (!m) continue;
      const rank: Record<Mood, number> = { calma: 0, alegria: 1, tension: 2, triunfo: 3, fiesta: 3.5, duelo: 4 };
      if (now > this.until || rank[m] >= rank[this.mood]) { this.mood = m; this.until = now + (m === 'duelo' ? 150000 : 100000); }
    }
    if (now > this.until) this.mood = 'calma';
    if (party && this.mood !== 'duelo' && !(me && me.emo.pena > 0.55) && storm < 0.4) return 'fiesta';   // la noche del desembarco, se baila
    if (storm > 0.45 && this.mood !== 'duelo') return 'tension';                                     // la tormenta encima
    if (me) {                                                     // viviendo una vida: suena lo que le pasa por dentro
      const e = me.emo;
      if (e.pena > 0.55) return 'duelo';
      if (me.needs.miedo > 0.5 || e.enojo > 0.6) return 'tension';
      if (this.mood === 'calma' && e.alegria > 0.65) return 'alegria';
    }
    return this.mood;
  }
}
