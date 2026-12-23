/**
 * Piezas reutilizables de la interfaz (nodos virtuales): iconos, teclas, barras, ranuras de
 * inventario con arrastre y descripción emergente, botones, secciones.
 */
import { ITEMS } from '../data/items';
import type { InvRef } from '../sim/Simulation';
import type { ItemStack } from '../sim/types';
import { refKey, type UiEnv } from './env';
import { itemName } from './fmt';
import { glyph, itemIcon } from './icons';
import { CATEGORY_NAMES, itemEffects, toolUse } from './model';
import { cx, h, type Props, type VInput, type VNode } from './vdom';

/** Icono de objeto. */
export function icon(id: string, cls = 'ico'): VNode {
  return h('span', { class: cls, html: itemIcon(id) });
}

/** Glifo monocromo. */
export function gl(name: string, cls = 'gl'): VNode {
  return h('span', { class: cls, html: glyph(name) });
}

export function kbd(text: string): VNode {
  return h('span', { class: 'kbd' }, text);
}

/** Barra de progreso 0..1 con color opcional (variable CSS o color). */
export function bar(v01: number, color?: string, cls = ''): VNode {
  const w = `${Math.round(Math.max(0, Math.min(1, Number.isFinite(v01) ? v01 : 0)) * 1000) / 10}%`;
  return h('div', { class: cx('bar', cls) }, h('i', { style: color ? { width: w, background: color } : { width: w } }));
}

/** Fila "etiqueta ······ valor" con barra opcional. */
export function meter(label: VInput, value: VInput, v01: number | null, color?: string, extra?: string): VNode {
  return h(
    'div',
    { class: cx('meter', extra) },
    h('div', { class: 'meter-row' }, h('span', { class: 'meter-label' }, label), h('span', { class: 'meter-val' }, value)),
    v01 === null ? null : bar(v01, color),
  );
}

export interface BtnOpts {
  primary?: boolean;
  danger?: boolean;
  small?: boolean;
  disabled?: boolean;
  title?: string;
  glyph?: string;
  cls?: string;
  key?: string | number;
}

export function btn(label: VInput, onClick: (e: MouseEvent) => void, o: BtnOpts = {}): VNode {
  const props: Props = {
    class: cx('btn', o.primary && 'primary', o.danger && 'danger', o.small && 'small', o.cls),
    disabled: !!o.disabled,
    title: o.title ?? false,
    type: 'button',
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      if (!o.disabled) onClick(e);
    },
  };
  if (o.key !== undefined) props['key'] = o.key;
  return h('button', props, o.glyph ? gl(o.glyph) : null, label);
}

export function chip(text: VInput, tone: 'good' | 'warn' | 'danger' | 'info' | 'dim' = 'dim', glyphName?: string, title?: string): VNode {
  return h('span', { class: `chip chip-${tone}`, title: title ?? false }, glyphName ? gl(glyphName) : null, text);
}

export function section(title: VInput, ...children: VInput[]): VNode {
  return h('section', { class: 'sec' }, title ? h('h3', { class: 'sec-title' }, title) : null, ...children);
}

/** Bloque vacío con explicación. */
export function empty(text: string, glyphName = 'info'): VNode {
  return h('div', { class: 'empty-note' }, gl(glyphName), h('span', null, text));
}

/* ------------------------------------------------------------------ */
/* Descripción emergente de objetos                                    */
/* ------------------------------------------------------------------ */

/** Contenido de la descripción emergente de un objeto. `hints` = líneas de controles. */
export function itemTip(env: UiEnv, stack: ItemStack, hints: string[] = []): VNode {
  const def = ITEMS[stack.id];
  if (!def) return h('div', { class: 'tip-item' }, stack.id);
  const effects = itemEffects(def, env.ctx.sim.state.unlocks);
  const use = toolUse(def);
  return h(
    'div',
    { class: 'tip-item' },
    h(
      'div',
      { class: 'tip-head' },
      icon(def.id, 'ico tip-ico'),
      h('div', null, h('div', { class: 'tip-name' }, def.name), h('div', { class: `tip-cat cat-${def.category}` }, CATEGORY_NAMES[def.category] ?? def.category)),
    ),
    h('p', { class: 'tip-desc' }, def.desc),
    effects.length
      ? h(
          'div',
          { class: 'tip-fx' },
          effects.map((e) => h('div', { class: `fx fx-${e.tone}` }, h('span', null, e.label), e.value ? h('b', { style: e.need ? `color: var(--${e.need === 'warmth' ? 'warmth' : e.need})` : '' }, e.value) : null)),
        )
      : null,
    use ? h('p', { class: 'tip-use' }, use) : null,
    h('div', { class: 'tip-meta' }, `${stack.qty} / ${def.stack} por pila · Valor ${def.value}`),
    hints.length ? h('div', { class: 'tip-hints' }, hints.map((t) => h('div', null, t))) : null,
  );
}

/* ------------------------------------------------------------------ */
/* Ranuras                                                             */
/* ------------------------------------------------------------------ */

export interface SlotOpts {
  ref: InvRef;
  index: number;
  stack: ItemStack | null;
  /** Número de tecla a mostrar (barra rápida). */
  hotkey?: number;
  selected?: boolean;
  /** Se ve pero atenuada (no válida en este contexto). */
  dim?: boolean;
  /** Glifo de fondo para la ranura vacía. */
  placeholder?: string;
  /** Clic izquierdo (sin arrastre). */
  onClick?: (e: MouseEvent) => void;
  /** Clic derecho / doble clic (usar el objeto). */
  onUse?: () => void;
  /** Clic derecho, si hace algo distinto de `onUse` (mover media pila en los paneles de transferencia). */
  onRight?: (e: MouseEvent) => void;
  /** Líneas de ayuda de la descripción emergente. */
  hints?: string[];
  cls?: string;
  /** Desactiva el arrastre desde esta ranura. */
  noDrag?: boolean;
  /** Texto de ayuda de la ranura vacía. */
  emptyTitle?: string;
  /**
   * Mantener pulsado (sin arrastrar): se repite cada poco mientras dure (p. ej. coger de una en
   * una). Sustituye a los atajos de escritorio Ctrl/Mayús+clic. El clic que suelta no cuenta.
   */
  onHold?: () => void;
}

/** Tras cuánto se empieza a repetir al mantener pulsado (ms) y cada cuánto se repite. */
export const HOLD_DELAY_MS = 420;
export const HOLD_REPEAT_MS = 150;

/** Pulsación larga en curso sobre una ranura. */
let holdState: { el: Element; timer: number; fired: boolean } | null = null;

function stopHold(): void {
  if (holdState && typeof window !== 'undefined') window.clearTimeout(holdState.timer);
  if (holdState) holdState.timer = 0;
}

function startHold(env: UiEnv, el: Element, fn: () => void): void {
  if (typeof window === 'undefined') return;
  stopHold();
  const st = { el, timer: 0, fired: false };
  holdState = st;
  const tick = (): void => {
    if (holdState !== st) return;
    // Si se ha empezado a arrastrar, no es una pulsación larga.
    if (env.drag.active) {
      stopHold();
      return;
    }
    st.fired = true;
    fn();
    st.timer = window.setTimeout(tick, HOLD_REPEAT_MS);
  };
  st.timer = window.setTimeout(tick, HOLD_DELAY_MS);
  window.addEventListener('mouseup', stopHold, { once: true });
}

/** ¿El clic que acaba de llegar viene de soltar una pulsación larga? (entonces no cuenta) */
function holdSwallows(el: Element | null): boolean {
  const st = holdState;
  if (!st || st.el !== el || !st.fired) return false;
  holdState = null;
  return true;
}

export function slot(env: UiEnv, o: SlotOpts): VNode {
  const s = o.stack;
  const def = s ? ITEMS[s.id] : undefined;
  return h(
    'div',
    {
      key: `${refKey(o.ref)}#${o.index}`,
      class: cx('slot', 'inv-slot', o.selected && 'sel', o.dim && 'dim', !s && 'empty', o.cls, def && `cat-${def.category}`),
      'data-inv': refKey(o.ref),
      'data-slot': o.index,
      onmousedown: (e: MouseEvent) => {
        if (!o.noDrag) env.drag.begin(e, o.ref, o.index, s);
        if (o.onHold && s && e.button === 0) startHold(env, e.currentTarget as Element, o.onHold);
      },
      onmouseup: () => stopHold(),
      onclick: (e: MouseEvent) => {
        if (holdSwallows(e.currentTarget as Element)) return;
        if (env.drag.swallowClick) return;
        o.onClick?.(e);
      },
      oncontextmenu: (e: MouseEvent) => {
        e.preventDefault();
        if (!s) return;
        if (o.onRight) o.onRight(e);
        else o.onUse?.();
      },
      ondblclick: (e: MouseEvent) => {
        e.preventDefault();
        if (s && !env.drag.swallowClick) o.onUse?.();
      },
      onmouseenter: (e: MouseEvent) => {
        env.hover = { ref: o.ref, slot: o.index };
        const el = e.currentTarget as Element;
        if (env.drag.active) return;
        if (s) {
          env.tip.show(el, () => {
            const live = env.ctx.sim.inventoryOf(o.ref)?.slots[o.index];
            return live ? itemTip(env, live, o.hints) : null;
          });
        } else env.tip.hide();
      },
      onmouseleave: () => {
        if (env.hover && env.hover.slot === o.index && refKey(env.hover.ref) === refKey(o.ref)) env.hover = null;
        env.tip.hide();
      },
      title: !s && o.emptyTitle ? o.emptyTitle : false,
      // Orden de aparición al montar (escalonado).
      style: `--i:${o.index % 32}`,
    },
    o.hotkey !== undefined ? h('span', { class: 'hk' }, String(o.hotkey)) : null,
    // Con clave por objeto y por cantidad: al llegar otro objeto el icono hace «pop» y la cifra
    // rebota al cambiar (elementos nuevos con su animación de entrada; el resto no se toca).
    s ? h('span', { key: `i:${s.id}`, class: 'ico', html: itemIcon(s.id) }) : o.placeholder ? gl(o.placeholder, 'gl ph') : null,
    s && s.qty > 1 ? h('span', { key: `q:${s.qty}`, class: 'qty' }, String(s.qty)) : null,
  );
}

/**
 * El dibujo de un objeto salta desde `from` y vuela en arco hasta `to` (la mochila, la cola de una
 * estación…), que da un botecito al recibirlo. Va en la capa superior de la interfaz (con su zoom).
 */
export function flyIcon(itemId: string, from: Element | null, to: Element | null): void {
  if (typeof document === 'undefined' || !from || !to) return;
  const layer = document.querySelector('.ui-over') as HTMLElement | null;
  if (!layer) return;
  // Con «reducir movimiento» del sistema, sin vuelo (el sonido y el pop de la ranura bastan).
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const z = parseFloat(getComputedStyle(layer).zoom || '1') || 1;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'pg-fly';
  el.innerHTML = itemIcon(itemId);
  layer.appendChild(el);
  const x0 = (a.left + a.width / 2) / z - 28;
  const y0 = (a.top + a.height / 2) / z - 28;
  const x1 = (b.left + b.width / 2) / z - 28;
  const y1 = (b.top + b.height / 2) / z - 28;
  const top = Math.min(y0, y1) - 90;
  if (typeof el.animate !== 'function') {
    el.remove();
    return;
  }
  const anim = el.animate(
    [
      { transform: `translate(${x0}px, ${y0}px) scale(0.5)`, opacity: 0 },
      { transform: `translate(${x0}px, ${y0 - 60}px) scale(1.45) rotate(-12deg)`, opacity: 1, offset: 0.28 },
      { transform: `translate(${(x0 + x1) / 2}px, ${top}px) scale(1.15) rotate(10deg)`, opacity: 1, offset: 0.62 },
      { transform: `translate(${x1}px, ${y1}px) scale(0.5) rotate(0deg)`, opacity: 0.85 },
    ],
    { duration: 760, easing: 'cubic-bezier(0.33, 0.8, 0.45, 1)' },
  );
  anim.onfinish = () => {
    el.remove();
    to.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.22) rotate(-4deg)' }, { transform: 'scale(1)' }], { duration: 280, easing: 'ease-out' });
  };
}

/** Rejilla de ranuras de un inventario completo. */
export function grid(env: UiEnv, ref: InvRef, cols: number, opts: (i: number, stack: ItemStack | null) => Partial<SlotOpts> = () => ({}), from = 0, to?: number): VNode {
  const inv = env.ctx.sim.inventoryOf(ref);
  const slots = inv ? inv.slots.slice(from, to ?? inv.slots.length) : [];
  return h(
    'div',
    { class: 'slot-grid', style: `--cols:${cols}` },
    slots.map((st, k) => {
      const i = from + k;
      return slot(env, { ref, index: i, stack: st, ...opts(i, st) });
    }),
  );
}

/** Lista compacta "icono ×N" de un registro de objetos. */
export function stackList(rec: Record<string, number>, have?: (id: string) => number): VNode {
  return h(
    'span',
    { class: 'stack-list' },
    Object.entries(rec).map(([id, n]) => {
      const got = have ? have(id) : null;
      const okHave = got === null || got >= n;
      return h(
        'span',
        { class: cx('stk', !okHave && 'short'), title: `${itemName(id)}${got !== null ? ` (tienes ${got})` : ''}` },
        icon(id, 'ico ico-sm'),
        h('b', null, `${n}`),
        h('span', { class: 'stk-name' }, itemName(id)),
      );
    }),
  );
}

/** Teclas de una letra que usa el juego (para no confundir "A cielo abierto" con una tecla). */
const KEY_LETTERS = new Set(['E', 'B', 'R', 'F', 'V', 'J', 'C', 'I', 'U', 'W', 'S', 'D']);

/**
 * Texto con teclas y acciones del ratón resaltadas: "(Tab)", "Pulsa B", "WASD", "(1)", "F1",
 * "Ctrl", "clic", "clic derecho"… (así los consejos enseñan el gesto físico, no un menú).
 */
export function richKeys(text: string): VInput[] {
  const out: VInput[] = [];
  const re = /\b(WASD|Mayús|Espacio|Tab|Esc|Ctrl|F1|[Cc]lic derecho|[Cc]lic|[A-Z]|[1-8])\b/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const tok = m[1]!;
    // Solo dígitos entre paréntesis "(1)" y letras sueltas que sean teclas del juego.
    if (/^[1-8]$/.test(tok) && !(text[m.index - 1] === '(' && text[m.index + 1] === ')')) continue;
    if (/^[A-Z]$/.test(tok) && !KEY_LETTERS.has(tok)) continue;
    const label = /^clic derecho$/i.test(tok) ? 'Clic der.' : /^clic$/i.test(tok) ? 'Clic' : tok;
    out.push(text.slice(last, m.index));
    out.push(kbd(label));
    last = m.index + tok.length;
  }
  out.push(text.slice(last));
  return out;
}
