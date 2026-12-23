/**
 * TRANSICIONES de pantalla completa (área menús): la única capa que tapa y destapa el juego.
 *
 *  - 'iris': una cabeza de gatito negra que se cierra sobre el centro y se vuelve a abrir (empezar
 *    o cargar partida, volver al menú). Es una máscara SVG: un rectángulo negro con el agujero de
 *    la silueta, que se escala.
 *  - 'fundido': fundido a negro y vuelta.
 *  - 'sueno': fundido a negro con «Zzz» que suben (al quedarse dormido).
 *  - 'amanecer': empieza tapado con el color del alba y se aclara (al despertar).
 *  - 'parpadeo': fundido a negro muy corto (~0,2 s) para los cortes de cámara sin balanceo
 *    (foco de cámara con el ajuste `cameraMotion` a 0).
 *
 * No depende de `animationend` ni de transiciones CSS: avanza con `update(dt)` desde el bucle de la
 * interfaz (y `finish()` la termina de golpe), así que funciona igual en las pruebas sin navegador.
 * `mid` se llama una vez, con la pantalla tapada del todo (ahí se cambia de partida o de pantalla).
 */
import { h, patch, type VNode } from './vdom';

export type TransitionKind = 'iris' | 'fundido' | 'sueno' | 'amanecer' | 'parpadeo';

export interface TransitionTiming {
  /** Segundos cerrando (tapando). */
  inDur: number;
  /** Segundos tapado del todo (el primer frame tapado llama a `mid`). */
  hold: number;
  /** Segundos abriendo (destapando). */
  outDur: number;
}

/** Duraciones por defecto de cada tipo (s). */
export const TRANSITION_TIMING: Record<TransitionKind, TransitionTiming> = {
  iris: { inDur: 0.55, hold: 0.22, outDur: 0.6 },
  fundido: { inDur: 0.4, hold: 0.15, outDur: 0.5 },
  sueno: { inDur: 0.7, hold: 0.9, outDur: 0.8 },
  amanecer: { inDur: 0, hold: 0.25, outDur: 1.3 },
  parpadeo: { inDur: 0.08, hold: 0.03, outDur: 0.1 },
};

type Phase = 'in' | 'hold' | 'out';

/** Silueta de cabeza de gatito en una caja de 100×100 con el centro de la cara en (50, 56). */
export const CAT_HEAD_PATH =
  'M50 22 C58 22 66 24 72 28 L84 8 C87 4 91 6 91 10 L92 40 C96 46 98 52 98 58 ' +
  'C98 80 77 94 50 94 C23 94 2 80 2 58 C2 52 4 46 8 40 L9 10 C9 6 13 4 16 8 L28 28 C34 24 42 22 50 22 Z';

/** Curva con rebote suave para el iris (llega al final y se pasa un poco). */
function easeInOut(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export class Transition {
  readonly el: HTMLElement;
  private kind: TransitionKind | null = null;
  private phase: Phase = 'in';
  private t = 0;
  private timing: TransitionTiming = TRANSITION_TIMING.fundido;
  private mid: (() => void) | null = null;
  private midDone = false;
  private onEnd: (() => void) | null = null;
  /** Tiempo total desde que empezó (para los «Zzz»). */
  private age = 0;
  /** Cuántas transiciones han terminado (pruebas). */
  completed = 0;
  /** Cambia con cada `run` (un `mid` puede lanzar otra transición). */
  private gen = 0;

  constructor(
    parent: HTMLElement,
    private readonly sfx: (name: string) => void = () => {},
  ) {
    this.el = document.createElement('div');
    this.el.className = 'ui-transition';
    parent.appendChild(this.el);
  }

  /** Hay una transición en marcha. */
  get active(): boolean {
    return this.kind !== null;
  }

  /** Tipo de la transición en marcha (o null). */
  get current(): TransitionKind | null {
    return this.kind;
  }

  /** La pantalla está tapada del todo (entre cerrar y abrir). */
  get covered(): boolean {
    return this.kind !== null && this.phase === 'hold';
  }

  /** Cobertura 0..1 (0 = juego a la vista, 1 = tapado). */
  get cover(): number {
    if (!this.kind) return 0;
    const tm = this.timing;
    if (this.phase === 'in') return tm.inDur > 0 ? Math.min(1, this.t / tm.inDur) : 1;
    if (this.phase === 'hold') return 1;
    return tm.outDur > 0 ? Math.max(0, 1 - this.t / tm.outDur) : 0;
  }

  /**
   * Empieza una transición. Si había otra en marcha, se termina antes (su `mid` se llama si faltaba).
   * `mid` corre con la pantalla tapada; `onEnd`, al acabar de destapar.
   */
  run(kind: TransitionKind, mid?: (() => void) | null, o: Partial<TransitionTiming> & { onEnd?: () => void } = {}): void {
    if (this.kind) this.finish();
    this.gen++;
    this.kind = kind;
    this.timing = { ...TRANSITION_TIMING[kind], ...pickTiming(o) };
    this.mid = mid ?? null;
    this.midDone = false;
    this.onEnd = o.onEnd ?? null;
    this.phase = this.timing.inDur > 0 ? 'in' : 'hold';
    this.t = 0;
    this.age = 0;
    if (kind === 'iris') this.sfx('ui_swoosh');
    if (this.phase === 'hold') this.callMid();
    this.paint();
  }

  /** Avanza la transición `dt` segundos. */
  update(dt: number): void {
    if (!this.kind) return;
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
    this.t += step;
    this.age += step;
    const gen = this.gen;
    // Varias fases pueden acabar en un mismo paso largo (frames lentos).
    for (let guard = 0; guard < 4; guard++) {
      const tm = this.timing;
      if (this.phase === 'in' && this.t >= tm.inDur) {
        this.t -= tm.inDur;
        this.phase = 'hold';
        this.callMid();
        // El cambio de pantalla lanzó otra transición: sigue esa.
        if (this.gen !== gen || !this.kind) return;
        continue;
      }
      if (this.phase === 'hold' && this.t >= tm.hold) {
        this.t -= tm.hold;
        this.phase = 'out';
        if (this.kind === 'iris') this.sfx('ui_pop');
        continue;
      }
      if (this.phase === 'out' && this.t >= tm.outDur) {
        this.end();
        return;
      }
      break;
    }
    this.paint();
  }

  /** Termina ya (llama a `mid` si faltaba y destapa). */
  finish(): void {
    if (!this.kind) return;
    this.callMid();
    this.end();
  }

  private callMid(): void {
    if (this.midDone) return;
    this.midDone = true;
    const fn = this.mid;
    this.mid = null;
    if (!fn) return;
    try {
      fn();
    } catch (err) {
      console.error('[Transition] error en el cambio de pantalla', err);
    }
  }

  private end(): void {
    this.kind = null;
    this.t = 0;
    this.completed++;
    const fn = this.onEnd;
    this.onEnd = null;
    patch(this.el, null);
    this.el.className = 'ui-transition';
    try {
      fn?.();
    } catch (err) {
      console.error('[Transition] error al terminar', err);
    }
  }

  /* ---------------- Pintado ---------------- */

  private paint(): void {
    const kind = this.kind;
    if (!kind) return;
    const c = this.cover;
    this.el.className = `ui-transition on tr-${kind}`;
    patch(this.el, kind === 'iris' ? this.iris(c) : this.fade(kind, c));
  }

  private iris(c: number): VNode {
    const w = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
    const hh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 720;
    // Escala a la que la cara (radio ≈ 40 unidades) cubre la pantalla entera.
    const full = (Math.hypot(w, hh) / 2 / 38) * 1.08;
    const open = 1 - easeInOut(c);
    const s = Math.max(0, full * open);
    const cx = w / 2;
    const cy = hh / 2;
    const tr = `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(${s.toFixed(4)}) rotate(${((1 - open) * -8).toFixed(2)}) translate(-50 -56)`;
    return h(
      'svg',
      { key: 'iris', class: 'tr-iris-svg', width: '100%', height: '100%', viewBox: `0 0 ${w} ${hh}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      h(
        'defs',
        null,
        h('mask', { id: 'cf-iris-mask' }, h('rect', { x: 0, y: 0, width: w, height: hh, fill: '#fff' }), s > 0.001 ? h('path', { d: CAT_HEAD_PATH, transform: tr, fill: '#000' }) : null),
      ),
      h('rect', { x: 0, y: 0, width: w, height: hh, fill: '#0b1626', mask: 'url(#cf-iris-mask)' }),
      // Borde de latón de la silueta (se ve al cerrarse).
      s > 0.001 ? h('path', { d: CAT_HEAD_PATH, transform: tr, fill: 'none', stroke: '#f4c242', 'stroke-width': '5', 'vector-effect': 'non-scaling-stroke', opacity: String(Math.min(1, c * 1.6)) }) : null,
    );
  }

  private fade(kind: TransitionKind, c: number): VNode {
    const zz = kind === 'sueno';
    const dawn = kind === 'amanecer';
    return h(
      'div',
      { key: 'fade', class: cx2('tr-fade', zz && 'tr-zz', dawn && 'tr-dawn'), style: { opacity: c.toFixed(3) } },
      zz
        ? h(
            'div',
            { class: 'tr-zzz', 'aria-hidden': 'true' },
            ['Z', 'z', 'z'].map((z, i) => {
              const a = Math.max(0, this.age - 0.25 - i * 0.28);
              const y = -a * 46;
              const op = Math.max(0, Math.min(1, a * 3) * (1 - Math.max(0, a - 1.2) / 0.6));
              return h('span', { key: `z${i}`, style: { transform: `translate(${(i * 26 + Math.sin(a * 3 + i) * 6).toFixed(1)}px, ${y.toFixed(1)}px)`, opacity: op.toFixed(3), 'font-size': `${54 - i * 12}px` } }, z);
            }),
          )
        : null,
      dawn ? h('div', { class: 'tr-sun', 'aria-hidden': 'true' }) : null,
    );
  }
}

function cx2(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

function pickTiming(o: Partial<TransitionTiming>): Partial<TransitionTiming> {
  const out: Partial<TransitionTiming> = {};
  if (typeof o.inDur === 'number' && o.inDur >= 0) out.inDur = o.inDur;
  if (typeof o.hold === 'number' && o.hold >= 0) out.hold = o.hold;
  if (typeof o.outDur === 'number' && o.outDur >= 0) out.outDur = o.outDur;
  return out;
}
