/**
 * INTRO de partida nueva (área menús): unos 20 s de cine sobre el barco recién creado, con bandas
 * negras, 5 planos de cámara y un rótulo corto por plano escrito letra a letra. Se salta con Esc,
 * Espacio, Intro o un clic (UI.skipIntro lo funde a negro). Con `autostart` en la URL no hay intro
 * (pruebas y escenas); `?intro` la fuerza (capturas).
 *
 * La partida ya existe y está en pausa: la cámara del jugador la mueve esta clase (`place`) y, al
 * acabar, el controlador del jugador la recupera. Avanza con `update(dt)` desde el bucle de la UI.
 */
import { CELL, SHIP_ORIGIN_X } from '../sim/constants';
import { cellAtPoint } from '../sim/ship';
import type { Simulation } from '../sim/Simulation';
import { h, patch, type VNode } from './vdom';
import { gl, kbd } from './widgets';
import { logo } from './menus';

/** Plano de cámara (coordenadas del barco): posición, punto al que mira y giro final (rad). */
export interface CamPose {
  pos: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  turn: number;
}

export interface IntroShot {
  from: CamPose;
  to: CamPose;
  /** Segundos del plano. */
  dur: number;
  /** Rótulo (muy corto). */
  text: string;
  /** Glifo del rótulo. */
  glyph: string;
}

/**
 * ¿Lleva intro una partida nueva empezada desde el menú? Sí, salvo con `autostart` en la URL (pruebas
 * y escenas); `intro` la fuerza.
 */
export function introWanted(search: string): boolean {
  const q = new URLSearchParams(search);
  return q.has('intro') || !q.has('autostart');
}

/** Rótulos de la intro, en orden. */
export const INTRO_LINES = ['Tras la gran tormenta…', 'un viejo carguero a la deriva', 'unos gatitos sin hogar', 'y el cuaderno de la capitana Duarte', 'Convertidlo en una ciudad.'];
const INTRO_GLYPHS = ['storm', 'ship', 'people', 'book', 'flag'];

/** Letras por segundo del rótulo. */
export const INTRO_TYPE_SPEED = 24;
/** Segundos de fundido a negro entre planos. */
const DIP = 0.3;
/** Segundos del último plano en los que cae el logotipo («golpe de título»). */
const LOGO_AT = 1.7;

const v = (x: number, y: number, z: number) => ({ x, y, z });

/** Los planos de la intro para el barco de esta partida (duración total ≤ 25 s). */
export function introShots(sim: Simulation): IntroShot[] {
  const ship = sim.state.ship;
  const len = Math.max(4, ship.length) * CELL;
  const beam = Math.max(2, ship.width) * CELL;
  const stern = -SHIP_ORIGIN_X;
  const bow = len - SHIP_ORIGIN_X;
  const cx = (stern + bow) / 2;
  const half = beam / 2;
  // La tripulación: un gatito al aire libre, con la cámara por el lado despejado (sin paredes entre
  // la cámara y él). Si no hay ninguno, su camarote desde fuera del casco.
  const crew = crewShot(sim, half);
  const shots: Omit<IntroShot, 'text' | 'glyph'>[] = [
    // 1. Cielo despejado tras la tormenta: la cámara baja del cielo al barco, pequeño en el mar.
    { from: { pos: v(stern - 70, 34, -56), target: v(cx, 70, 0), turn: 0 }, to: { pos: v(stern - 62, 20, -48), target: v(cx, 3, 0), turn: 0 }, dur: 4.6 },
    // 2. El casco a ras de agua, de popa a proa.
    { from: { pos: v(stern - 6, 2.2, -(half + 16)), target: v(cx - 6, 3.5, 0), turn: 0 }, to: { pos: v(bow + 2, 3.2, -(half + 13)), target: v(bow - 4, 4, 0), turn: 0 }, dur: 4.2 },
    // 3. La tripulación.
    crew,
    // 4. Grúa sobre la cubierta: el barco entero desde arriba.
    { from: { pos: v(cx - 8, 7, half + 9), target: v(cx, 3, 0), turn: 0 }, to: { pos: v(cx - 3, 24, half + 14), target: v(cx + 3, 2, 0), turn: 0 }, dur: 4.2 },
    // 5. Se aleja: el barco y todo el horizonte por delante; la mirada sube para dejar el cielo
    //    libre al logotipo que cae al final.
    { from: { pos: v(bow + 16, 8, half + 20), target: v(cx, 4, 0), turn: 0 }, to: { pos: v(bow + 52, 26, half + 62), target: v(cx - 8, 16, 0), turn: 0 }, dur: 5 },
  ];
  return shots.map((s, i) => ({ ...s, text: INTRO_LINES[i]!, glyph: INTRO_GLYPHS[i]! }));
}

/** ¿Está despejado este punto (al aire libre o fuera del barco)? */
function clear(sim: Simulation, x: number, y: number, z: number): boolean {
  try {
    return !cellAtPoint(sim.layout, x, y, z)?.indoor;
  } catch {
    return false;
  }
}

/** Plano de la tripulación: el primer gatito con un lado despejado alrededor. */
function crewShot(sim: Simulation, half: number): Omit<IntroShot, 'text' | 'glyph'> {
  const cats = [...sim.state.npcs.map((n) => n.pos), sim.state.player.pos];
  for (const c of cats) {
    if (!clear(sim, c.x, c.y + 0.5, c.z)) continue;
    // Ocho direcciones, de la proa hacia los costados: la primera con todo el camino despejado.
    for (const k of [1, 7, 2, 6, 0, 3, 5, 4]) {
      const a = (k * Math.PI) / 4;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      let ok = true;
      for (const r of [1, 2, 3, 4, 5.2]) {
        if (!clear(sim, c.x + dx * r, c.y + 1.2, c.z + dz * r) || !clear(sim, c.x + dx * r, c.y + 1.2 + r * 0.55, c.z + dz * r)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      return {
        from: { pos: v(c.x + dx * 5, c.y + 3, c.z + dz * 5), target: v(c.x, c.y + 0.8, c.z), turn: 0 },
        to: { pos: v(c.x + dx * 3.3, c.y + 2, c.z + dz * 3.3), target: v(c.x, c.y + 0.7, c.z), turn: 0 },
        dur: 4,
      };
    }
  }
  const c = cats[0]!;
  const side = c.z >= 0 ? 1 : -1;
  return {
    from: { pos: v(c.x + 10, c.y + 6, side * (half + 10)), target: v(c.x, c.y + 1.6, c.z), turn: 0 },
    to: { pos: v(c.x + 4, c.y + 4.5, side * (half + 8)), target: v(c.x, c.y + 1.4, c.z), turn: 0 },
    dur: 4,
  };
}

/** Suavizado del movimiento de cámara. */
function smooth(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function lerp3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

/** Pose de la cámara en el segundo `t` de un plano. */
export function shotPose(s: IntroShot, t: number): CamPose {
  const k = smooth(t / s.dur);
  return { pos: lerp3(s.from.pos, s.to.pos, k), target: lerp3(s.from.target, s.to.target, k), turn: s.from.turn + (s.to.turn - s.from.turn) * k };
}

export class Intro {
  readonly el: HTMLElement;
  private shots: IntroShot[] = [];
  private idx = 0;
  private t = 0;
  private typed = 0;
  private onDone: (() => void) | null = null;
  private active = false;
  private mounted = false;
  private logoShown = false;

  constructor(
    parent: HTMLElement,
    private readonly place: (pose: CamPose) => void,
    private readonly sfx: (name: string, pitch?: number) => void = () => {},
    /** Clic en la intro: saltarla. */
    private readonly onSkip: () => void = () => {},
  ) {
    this.el = document.createElement('div');
    this.el.className = 'ui-intro';
    parent.appendChild(this.el);
  }

  get playing(): boolean {
    return this.active;
  }

  /** Plano actual (0..4) y segundos dentro de él (pruebas y capturas). */
  get shot(): { index: number; time: number; text: string } {
    return { index: this.idx, time: this.t, text: this.shots[this.idx]?.text.slice(0, this.typed) ?? '' };
  }

  /** Duración total (s). */
  get duration(): number {
    return this.shots.reduce((a, s) => a + s.dur, 0);
  }

  play(sim: Simulation, onDone: () => void): void {
    this.shots = introShots(sim);
    this.idx = 0;
    this.t = 0;
    this.typed = 0;
    this.onDone = onDone;
    this.active = true;
    this.mounted = false;
    this.logoShown = false;
    this.place(shotPose(this.shots[0]!, 0));
    this.paint();
  }

  /** Corta la intro sin avisar (UI ya la está cerrando). */
  stop(): void {
    this.active = false;
    this.onDone = null;
    this.mounted = false;
    patch(this.el, null);
    this.el.className = 'ui-intro';
  }

  /** Esc, Espacio o Intro la saltan. Devuelve true si consumió la tecla. */
  onKey(e: KeyboardEvent): boolean {
    if (!this.active) return false;
    if (e.code === 'Escape' || e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault?.();
      if (!e.repeat) this.onSkip();
      return true;
    }
    return false;
  }

  update(dt: number): void {
    if (!this.active) return;
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
    this.t += step;
    let shot = this.shots[this.idx]!;
    if (this.t >= shot.dur) {
      if (this.idx + 1 >= this.shots.length) {
        const done = this.onDone;
        this.onDone = null;
        this.active = false;
        // La pantalla queda en negro (último fundido): UI la destapa sobre la partida.
        done?.();
        return;
      }
      this.t -= shot.dur;
      this.idx++;
      this.typed = 0;
      shot = this.shots[this.idx]!;
    }
    // Letra a letra, con un «miau» de voz cada pocas letras.
    const want = Math.min(shot.text.length, Math.max(0, Math.floor((this.t - 0.45) * INTRO_TYPE_SPEED)));
    if (want > this.typed) {
      for (let i = this.typed; i < want; i++) if (i % 3 === 0 && shot.text[i] !== ' ') this.sfx('voz_gato', 0.72 + ((i * 7) % 5) * 0.05);
      this.typed = want;
    }
    // Último plano: cae el logotipo del juego.
    if (!this.logoShown && this.idx === this.shots.length - 1 && this.t >= LOGO_AT) {
      this.logoShown = true;
      // Golpe de título: fanfarria corta con el gancho del leitmotiv.
      this.sfx('logo_fanfarria');
    }
    this.place(shotPose(shot, this.t));
    this.paint();
  }

  /** ¿Se ve ya el logotipo del final? (pruebas) */
  get logoVisible(): boolean {
    return this.active && this.logoShown;
  }

  /* ---------------- Pintado ---------------- */

  private paint(): void {
    const shot = this.shots[this.idx];
    if (!shot) return;
    // Fundido a negro al entrar y al salir de cada plano.
    const dipIn = this.idx === 0 ? 0 : Math.max(0, 1 - this.t / DIP);
    const dipOut = Math.max(0, 1 - (shot.dur - this.t) / DIP);
    const dip = Math.max(dipIn, dipOut);
    const fadeText = Math.max(0, Math.min(1, (shot.dur - this.t - 0.15) / 0.4));
    if (!this.mounted) {
      this.el.className = 'ui-intro on';
      this.mounted = true;
    }
    const text = shot.text.slice(0, this.typed);
    const node: VNode = h(
      'div',
      { key: 'intro', class: 'intro-screen interactive', onclick: () => this.onSkip(), role: 'presentation' },
      h('div', { key: 'bar-top', class: 'intro-bar top' }),
      h('div', { key: 'bar-bottom', class: 'intro-bar bottom' }),
      h(
        'div',
        { key: `cap-${this.idx}`, class: 'intro-caption', style: { opacity: fadeText.toFixed(3) }, 'aria-live': 'polite' },
        gl(shot.glyph, 'gl intro-glyph'),
        h('span', { class: 'intro-text', 'aria-label': shot.text }, text, h('i', { class: 'intro-caret' })),
      ),
      this.logoShown ? h('div', { key: 'logo', class: 'intro-logo', style: { opacity: (1 - dipOut).toFixed(3) } }, logo()) : null,
      h('div', { key: 'dots', class: 'intro-dots' }, this.shots.map((_, i) => h('i', { key: `d${i}`, class: i < this.idx ? 'done' : i === this.idx ? 'now' : '' }))),
      h('div', { key: 'skip', class: 'intro-skip' }, kbd('Esc'), h('span', null, 'Saltar')),
      h('div', { key: 'dip', class: 'intro-dip', style: { opacity: dip.toFixed(3) } }),
    );
    patch(this.el, node);
  }
}
