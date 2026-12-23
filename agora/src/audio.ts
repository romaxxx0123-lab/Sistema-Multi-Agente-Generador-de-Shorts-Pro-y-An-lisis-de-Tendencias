// El sonido de la isla, hecho en el momento (sin archivos): el mar, el viento, la lluvia, los pájaros de día, los
// grillos de noche, el fuego que crepita; un golpecito en cada botón; campanas, acordes y truenos cuando pasa algo.
// Se apaga con «♪» y se recuerda en el navegador.

const KEY = 'agora.sonido';
export type Cue = 'click' | 'nace' | 'boda' | 'muere' | 'pelea' | 'hallazgo' | 'descubre' | 'era' | 'hito' | 'trueno'
  | 'don' | 'frutos' | 'inspira' | 'casa' | 'fuego' | 'incendio' | 'naufrago' | 'pareja' | 'carta' | 'despegue';

export interface Ambience { hour: number; zoom: number; rain: number; fire: number; running: boolean; fast: boolean; storm?: number; }

export class Sound {
  ctx: AudioContext | null = null;
  on = true;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private sea!: GainNode; private wind!: GainNode; private windF!: BiquadFilterNode; private rainG!: GainNode;
  private nextBird = 0; private nextCricket = 0; private nextCrackle = 0;
  private last = new Map<Cue, number>();
  private recent: number[] = [];
  private voiceUntil = 0; private voiceVol = 0;

  /** Cuando suena algo grande (una muerte, una era nueva): la música se corre. */
  onMajor: ((cue: Cue) => void) | null = null;
  constructor() {
    try { this.on = localStorage.getItem(KEY) !== '0'; } catch { /* sin almacenamiento: con sonido */ }
  }
  /** Por dónde sale todo (para la música, que va por el mismo lado y se apaga con el mismo botón). */
  get out(): AudioNode | null { return this.ctx && this.master ? this.master : null; }
  get noiseBuf(): AudioBuffer | null { return this.ctx && this.noise ? this.noise : null; }
  /** Hay que llamarlo dentro de un toque o clic: los navegadores no dejan sonar antes. */
  unlock() {
    if (!this.ctx) {
      const AC = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
      if (!AC) return;
      try { this.ctx = new AC(); } catch { return; }
      this.build();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => { /* lo intentará en el próximo toque */ });
  }
  toggle() {
    this.on = !this.on;
    try { localStorage.setItem(KEY, this.on ? '1' : '0'); } catch { /* no se recuerda, pero anda */ }
    if (this.ctx) this.master.gain.setTargetAtTime(this.on ? 0.8 : 0, this.ctx.currentTime, 0.08);
    if (this.on) this.unlock();
  }

  private build() {
    const c = this.ctx!;
    this.master = c.createGain(); this.master.gain.value = this.on ? 0.8 : 0;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3;
    this.master.connect(comp); comp.connect(c.destination);
    // ruido blanco de dos segundos, en bucle: de ahí salen el mar, el viento y la lluvia
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = (filters: AudioNode[], gain: GainNode) => {
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
      src.playbackRate.value = 0.9 + Math.random() * 0.2;
      let n: AudioNode = src;
      for (const f of filters) { n.connect(f); n = f; }
      n.connect(gain); gain.connect(this.master); src.start();
    };
    // el mar: ruido grave con olas que van y vienen
    const seaF = c.createBiquadFilter(); seaF.type = 'lowpass'; seaF.frequency.value = 520;
    this.sea = c.createGain(); this.sea.gain.value = 0;
    loop([seaF], this.sea);
    const swell = c.createOscillator(); swell.frequency.value = 0.085;
    const swellG = c.createGain(); swellG.gain.value = 0.045;
    swell.connect(swellG); swellG.connect(this.sea.gain); swell.start();
    // el viento: un soplido que cambia de tono despacio
    this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 420; this.windF.Q.value = 0.9;
    this.wind = c.createGain(); this.wind.gain.value = 0;
    loop([this.windF], this.wind);
    const gust = c.createOscillator(); gust.frequency.value = 0.031;
    const gustG = c.createGain(); gustG.gain.value = 160;
    gust.connect(gustG); gustG.connect(this.windF.frequency); gust.start();
    // la lluvia: un siseo parejo
    const rh = c.createBiquadFilter(); rh.type = 'highpass'; rh.frequency.value = 1100;
    const rl = c.createBiquadFilter(); rl.type = 'lowpass'; rl.frequency.value = 7600;
    this.rainG = c.createGain(); this.rainG.gain.value = 0;
    loop([rh, rl], this.rainG);
  }

  /** Cada pocos cuadros: el ambiente sigue la hora, la lluvia, el fuego y lo cerca que está la cámara. */
  ambience(a: Ambience) {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const close = 1 - Math.min(1, Math.max(0, (a.zoom - 20) / 200));          // cerca del suelo: más mar y pájaros
    const day = a.hour > 5.8 && a.hour < 19.5, night = a.hour < 5 || a.hour > 20.5;
    const st = a.storm ?? 0;                                                  // la tormenta: el mar ruge y el viento aúlla
    this.sea.gain.setTargetAtTime(0.06 + close * 0.06 + st * 0.09, t, 0.8);
    this.wind.gain.setTargetAtTime(0.012 + (1 - close) * 0.05 + a.rain * 0.03 + st * 0.15, t, 1.2);
    this.windF.Q.setTargetAtTime(0.9 + st * 2.6, t, 1.5);
    this.rainG.gain.setTargetAtTime(a.rain * 0.16, t, 0.6);
    if (!a.running) return;
    if (day && a.rain < 0.4 && st < 0.15 && t > this.nextBird) { this.nextBird = t + 1.6 + Math.random() * (a.fast ? 7 : 4.5); this.bird(0.035 + close * 0.04); }
    if (night && t > this.nextCricket) { this.nextCricket = t + 0.8 + Math.random() * 2.2; this.cricket(0.012 + close * 0.012); }
    if (a.fire > 0.05 && t > this.nextCrackle) { this.nextCrackle = t + 0.05 + Math.random() * 0.22; this.crackle(0.05 * a.fire); }
  }

  /** Lo que pasa, con su sonido (sin amontonar: cada cosa espera su turno). */
  play(cue: Cue, vol = 1) {
    const c = this.ctx; if (!c || c.state !== 'running' || !this.on) return;
    const t = c.currentTime;
    const gap: Partial<Record<Cue, number>> = { click: 0.05, pelea: 1.2, casa: 1.4, pareja: 1.5, nace: 1.2, muere: 1.5, fuego: 1 };
    if (t - (this.last.get(cue) ?? -9) < (gap[cue] ?? 0.6)) return;
    this.recent = this.recent.filter(x => t - x < 1.2);
    if (cue !== 'click' && this.recent.length >= 3 && cue !== 'era' && cue !== 'hito') return;
    this.last.set(cue, t); if (cue !== 'click') this.recent.push(t);
    if (cue === 'muere' || cue === 'nace' || cue === 'boda' || cue === 'era' || cue === 'hito' || cue === 'descubre' || cue === 'naufrago' || cue === 'despegue' || cue === 'trueno') this.onMajor?.(cue);
    switch (cue) {
      case 'click': this.tick(t, vol); break;
      case 'carta': this.bell(t, 880, 0.035 * vol, 0.9); break;
      case 'nace': this.bell(t, 659, 0.05 * vol, 1.6); this.bell(t + 0.18, 988, 0.04 * vol, 1.8); break;
      case 'pareja': this.bell(t, 784, 0.035 * vol, 1.2); this.bell(t + 0.14, 988, 0.03 * vol, 1.3); break;
      case 'boda': [523, 659, 784, 1047].forEach((f, i) => this.bell(t + i * 0.15, f, 0.045 * vol, 2)); break;
      case 'muere': this.bell(t, 110, 0.09 * vol, 4); this.bell(t, 220, 0.03 * vol, 3); break;
      case 'pelea': this.thud(t, 0.18 * vol); this.thud(t + 0.16, 0.12 * vol); break;
      case 'hallazgo': [784, 1175].forEach((f, i) => this.chime(t + i * 0.09, f, 0.045 * vol)); break;
      case 'descubre': [1047, 1319, 1568, 2093].forEach((f, i) => this.chime(t + i * 0.07, f, 0.04 * vol)); break;
      case 'casa': this.tick(t, 0.8 * vol); this.tick(t + 0.12, 0.7 * vol); this.chime(t + 0.22, 660, 0.025 * vol); break;
      case 'fuego': this.chord(t, [196, 294, 392], 0.035 * vol, 0.4, 2.4); break;
      case 'era': this.chord(t, [220, 277, 330, 440], 0.05 * vol, 0.7, 3.5); this.thud(t, 0.12 * vol); this.thud(t + 0.6, 0.1 * vol); break;
      case 'hito': this.chord(t, [392, 494, 587], 0.04 * vol, 0.25, 2.2); [1175, 1568].forEach((f, i) => this.chime(t + 0.3 + i * 0.12, f, 0.035 * vol)); break;
      case 'incendio': this.thud(t, 0.14 * vol); this.bell(t + 0.05, 1320, 0.03 * vol, 0.4); this.bell(t + 0.35, 1320, 0.03 * vol, 0.4); break;
      case 'naufrago': this.chord(t, [147, 220, 262], 0.04 * vol, 0.9, 3); break;
      case 'trueno': this.thunder(t, vol); break;
      case 'despegue': this.roar(t, vol); break;
      case 'don': this.shimmer(t, 0.03 * vol); break;
      case 'frutos': this.shimmer(t, 0.03 * vol); [880, 1109, 1319].forEach((f, i) => this.chime(t + 0.1 + i * 0.08, f, 0.025 * vol)); break;
      case 'inspira': this.shimmer(t, 0.035 * vol); [1047, 1568, 2093].forEach((f, i) => this.chime(t + 0.15 + i * 0.1, f, 0.03 * vol)); break;
    }
  }

  /** Una voz sin palabras: sílabas con el tono de quien habla (un chico, una mujer, un viejo) y su ánimo. Las vocales
   *  salen de dos filtros (como la boca); la entonación baja al final, o sube si pregunta; en voz baja es sólo aire. */
  voice(v: { f0: number; syl: number; vol: number; pan: number; mood: string; ask: boolean }) {
    const c = this.ctx; if (!c || c.state !== 'running' || !this.on || v.vol <= 0) return;
    const now = c.currentTime;
    if (now < this.voiceUntil - 0.25 && v.vol < this.voiceVol) return;      // no se pisan: la más fuerte, primero
    let t = now + 0.03;
    const out = c.createGain(); out.gain.value = v.vol * (v.mood === 'susurro' ? 0.7 : v.mood === 'enojo' ? 1.25 : 1);
    let to: AudioNode = this.master;
    if (typeof c.createStereoPanner === 'function') { const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, v.pan)); p.connect(this.master); to = p; }
    out.connect(to);
    const rate = v.mood === 'triste' ? 0.8 : v.mood === 'enojo' ? 1.18 : v.mood === 'feliz' || v.mood === 'risa' ? 1.1 : 1;
    const f0 = v.f0 * (v.mood === 'triste' ? 0.93 : v.mood === 'feliz' || v.mood === 'risa' ? 1.06 : 1);
    const VOW: [number, number][] = [[800, 1200], [500, 1900], [320, 2300], [560, 900], [350, 800]];   // a e i o u
    const n = Math.max(2, Math.min(16, v.syl));
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const d = (0.07 + Math.random() * 0.05) / rate * (last ? 1.5 : 1);
      const contour = 1 + 0.05 * Math.sin(i * 1.9) + (last ? (v.ask ? 0.2 : -0.1) : 0) - (v.mood === 'triste' ? 0.08 * i / n : 0);
      const f = f0 * contour * (1 + (Math.random() - 0.5) * 0.07);
      const [F1, F2] = VOW[(Math.random() * 5) | 0];
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1, t + 0.014); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      let src: AudioScheduledSourceNode;
      if (v.mood === 'susurro') { const b = c.createBufferSource(); b.buffer = this.noise; src = b; }
      else {
        const o = c.createOscillator(); o.type = 'sawtooth';
        o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * (last && v.ask ? 1.16 : 0.97), t + d);
        src = o;
      }
      const b1 = c.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = F1 * (v.f0 > 260 ? 1.15 : 1); b1.Q.value = 5;
      const b2 = c.createBiquadFilter(); b2.type = 'bandpass'; b2.frequency.value = F2 * (v.f0 > 260 ? 1.15 : 1); b2.Q.value = 7;
      const g2 = c.createGain(); g2.gain.value = 0.55;
      src.connect(b1); src.connect(b2); b1.connect(g); b2.connect(g2); g2.connect(g); g.connect(out);
      if (src instanceof AudioBufferSourceNode) src.start(t, Math.random() * 1.5); else src.start(t);
      src.stop(t + d + 0.03);
      t += d + (0.012 + Math.random() * 0.03) / rate;
      if (!last && Math.random() < 0.16) t += 0.07 / rate;                    // entre palabra y palabra
    }
    this.voiceUntil = t; this.voiceVol = v.vol;
    setTimeout(() => { try { out.disconnect(); } catch { /* ya estaba */ } }, (t - now + 0.6) * 1000);
  }

  private hits: number[] = [];
  /** El golpe de un trabajo, cerca: el hacha en la madera, el pico en la piedra, el martillo, la pala en la tierra. */
  hit(kind: 'hacha' | 'pico' | 'martillo' | 'pala' | 'agua', vol: number, pan: number) {
    const c = this.ctx; if (!c || c.state !== 'running' || !this.on || vol < 0.02) return;
    const t = c.currentTime;
    this.hits = this.hits.filter(x => t - x < 0.3);
    if (this.hits.length >= 3) return;                                       // no más de tres golpes juntos
    this.hits.push(t);
    let to: AudioNode = this.master;
    if (typeof c.createStereoPanner === 'function') {
      const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(this.master); to = p;
      setTimeout(() => { try { p.disconnect(); } catch { /* ya estaba */ } }, 900);
    }
    const noise = (f: number, q: number, type: BiquadFilterType, peak: number, dec: number) => {
      const b = c.createBufferSource(); b.buffer = this.noise;
      const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      const g = c.createGain(); this.env(g, t, peak, 0.003, dec);
      b.connect(fl); fl.connect(g); g.connect(to); b.start(t, Math.random() * 1.5); b.stop(t + dec + 0.05);
    };
    const tone = (f: number, peak: number, dec: number, type: OscillatorType = 'sine', drop = 1) => {
      const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
      if (drop !== 1) o.frequency.exponentialRampToValueAtTime(f * drop, t + dec);
      const g = c.createGain(); this.env(g, t, peak, 0.002, dec);
      o.connect(g); g.connect(to); o.start(t); o.stop(t + dec + 0.05);
    };
    const v = vol * (0.85 + Math.random() * 0.3);
    switch (kind) {
      case 'hacha': noise(950 + Math.random() * 300, 2.2, 'bandpass', 0.5 * v, 0.09); tone(170, 0.35 * v, 0.12, 'sine', 0.6); break;
      case 'pico': noise(2600, 3, 'bandpass', 0.35 * v, 0.05); tone(2100 + Math.random() * 300, 0.12 * v, 0.18, 'triangle'); tone(120, 0.2 * v, 0.07, 'sine', 0.7); break;
      case 'martillo': tone(1500 + Math.random() * 200, 0.14 * v, 0.22, 'triangle'); tone(2450, 0.06 * v, 0.15); noise(3000, 2, 'bandpass', 0.18 * v, 0.03); break;
      case 'pala': noise(520, 0.9, 'lowpass', 0.45 * v, 0.16); break;
      case 'agua': noise(1700 + Math.random() * 500, 1.4, 'bandpass', 0.42 * v, 0.24); tone(320 + Math.random() * 80, 0.28 * v, 0.13, 'sine', 0.3); break;   // el chapoteo: espuma y un «plop»
    }
  }

  // ------------------------------------------------------------------ instrumentos
  private env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  private osc(type: OscillatorType, f: number, t: number, dur: number, out: AudioNode) {
    const o = this.ctx!.createOscillator(); o.type = type; o.frequency.value = f; o.connect(out); o.start(t); o.stop(t + dur + 0.05); return o;
  }
  private gain(): GainNode { const g = this.ctx!.createGain(); g.connect(this.master); return g; }
  /** Una campana: la fundamental y parciales que se apagan antes. */
  private bell(t: number, f: number, v: number, decay: number) {
    for (const [m, k] of [[1, 1], [2.01, 0.45], [3.02, 0.22], [4.17, 0.12]] as [number, number][]) {
      const g = this.gain(); this.env(g, t, v * k, 0.005, decay / m * 1.4); this.osc('sine', f * m, t, decay * 1.5, g);
    }
  }
  private chime(t: number, f: number, v: number) { const g = this.gain(); this.env(g, t, v, 0.004, 0.7); this.osc('triangle', f, t, 0.8, g); }
  private chord(t: number, fs: number[], v: number, attack: number, decay: number) {
    for (const f of fs) for (const det of [-3, 3]) {
      const g = this.gain(); this.env(g, t, v * 0.5, attack, decay);
      const o = this.osc('triangle', f, t, attack + decay, g); o.detune.value = det;
    }
  }
  private burstNoise(t: number, dur: number, type: BiquadFilterType, f: number, q: number, v: number, attack = 0.002) {
    const c = this.ctx!;
    const src = c.createBufferSource(); src.buffer = this.noise; src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = this.gain(); this.env(g, t, v, attack, dur);
    src.connect(fl); fl.connect(g); src.start(t, Math.random() * 1.5); src.stop(t + attack + dur + 0.05);
  }
  private tick(t: number, v: number) {
    this.burstNoise(t, 0.035, 'bandpass', 2200, 1.6, 0.09 * v);
    const g = this.gain(); this.env(g, t, 0.06 * v, 0.002, 0.06); this.osc('sine', 190, t, 0.1, g);
  }
  private thud(t: number, v: number) {
    this.burstNoise(t, 0.14, 'lowpass', 320, 0.7, v);
    const g = this.gain(); this.env(g, t, v * 0.8, 0.003, 0.18);
    const o = this.osc('sine', 95, t, 0.25, g); o.frequency.exponentialRampToValueAtTime(48, t + 0.18);
  }
  private thunder(t: number, v: number) {
    this.burstNoise(t, 0.08, 'bandpass', 2400, 0.8, 0.32 * v);                 // el chasquido
    this.burstNoise(t + 0.05, 2.9, 'lowpass', 170, 0.6, 0.45 * v, 0.12);      // y el retumbo
    this.burstNoise(t + 0.4, 1.8, 'lowpass', 110, 0.5, 0.3 * v, 0.2);
  }
  /** El rugido de un cohete: crece, ruge y se pierde en el cielo. */
  private roar(t: number, v: number) {
    const c = this.ctx!;
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(140, t); fl.frequency.linearRampToValueAtTime(900, t + 3); fl.frequency.linearRampToValueAtTime(300, t + 9);
    const g = this.gain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5 * v, t + 2.2); g.gain.setValueAtTime(0.5 * v, t + 4); g.gain.exponentialRampToValueAtTime(0.0001, t + 10);
    src.connect(fl); fl.connect(g); src.start(t); src.stop(t + 10.2);
    this.thud(t + 0.1, 0.25 * v);
  }
  private shimmer(t: number, v: number) {
    for (let k = 0; k < 6; k++) {
      const f = 660 * Math.pow(1.26, k);
      const g = this.gain(); this.env(g, t + k * 0.05, v, 0.04, 0.9);
      const o = this.osc('sine', f, t + k * 0.05, 1, g); o.detune.value = (Math.random() - 0.5) * 18;
    }
  }
  private bird(v: number) {
    const c = this.ctx!, t = c.currentTime, n = 2 + Math.floor(Math.random() * 4), f0 = 2400 + Math.random() * 2400;
    const pan = c.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8; pan.connect(this.master);
    for (let k = 0; k < n; k++) {
      const tt = t + k * (0.09 + Math.random() * 0.06);
      const g = c.createGain(); g.connect(pan); this.env(g, tt, v, 0.006, 0.08);
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f0 * (0.9 + Math.random() * 0.2), tt);
      o.frequency.exponentialRampToValueAtTime(f0 * (0.7 + Math.random() * 0.7), tt + 0.08);
      o.connect(g); o.start(tt); o.stop(tt + 0.12);
    }
  }
  private cricket(v: number) {
    const c = this.ctx!, t = c.currentTime, f = 4300 + Math.random() * 500;
    const g = c.createGain(); g.connect(this.master); g.gain.value = v * 0.5;          // late entre 0 y v
    const am = c.createOscillator(); am.type = 'square'; am.frequency.value = 28 + Math.random() * 6;
    const amG = c.createGain(); amG.gain.value = v * 0.5; am.connect(amG); amG.connect(g.gain);
    const o = c.createOscillator(); o.frequency.value = f; o.connect(g);
    const dur = 0.25 + Math.random() * 0.35;
    o.start(t); am.start(t); o.stop(t + dur); am.stop(t + dur);
  }
  private crackle(v: number) { this.burstNoise(this.ctx!.currentTime, 0.02 + Math.random() * 0.03, 'bandpass', 1500 + Math.random() * 2000, 2, v * (0.5 + Math.random())); }
}
