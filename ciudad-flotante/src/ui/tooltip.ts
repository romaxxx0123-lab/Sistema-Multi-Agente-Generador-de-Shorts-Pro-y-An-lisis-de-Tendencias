/**
 * Descripción emergente que sigue a un elemento (ranuras, recetas, botones con información).
 * Vive en la capa escalada de la interfaz: las coordenadas se convierten con `scale`.
 *
 * Sin tooltips del navegador: dentro de la interfaz del juego (`.ui-root`, que incluye el modo
 * construcción), un `data-tip="…"` (o un `title` que se quedara) sale en este cartelito al pasar el
 * ratón. El `title` se retira del elemento al entrar, así el navegador nunca pinta su recuadro gris.
 */
import { h, patch, type VInput } from './vdom';

/** Elementos con cartelito corto. */
const HINT_SEL = '[data-tip], [title]';

/** Tarjetas y fichas con título propio (el cartelito corto no debe taparlo). */
const CARD_SEL = '.bm-info, .bm-modal, .bm-ficha, .bm-card, .pn, [role="dialog"], [class*="card"]';
/** Títulos de esas tarjetas. */
const CARD_TITLE_SEL = 'h1, h2, h3, h4, [class*="title"], [class*="head"]';

/**
 * ¿Taparía el cartelito, en `box` (píxeles de pantalla), el título de la tarjeta donde está `anchor`?
 * (p. ej. «Nv 2: …» en la ficha de mejora, justo bajo su cabecera).
 */
export function coversCardTitle(anchor: Element, box: { left: number; top: number; right: number; bottom: number }): boolean {
  const card = anchor.closest?.(CARD_SEL);
  if (!card) return false;
  for (const t of Array.from(card.querySelectorAll(CARD_TITLE_SEL))) {
    if (t.contains(anchor) || anchor.contains(t)) continue;
    const q = t.getBoundingClientRect();
    if (q.width <= 0 || q.height <= 0) continue;
    if (q.left < box.right && q.right > box.left && q.top < box.bottom && q.bottom > box.top) return true;
  }
  return false;
}

/** Pasa el `title` de un elemento a `data-tip` (el navegador ya no lo enseña) y devuelve el texto. */
export function takeHint(el: Element): string {
  const t = el.getAttribute('title');
  if (t !== null) {
    if (t) el.setAttribute('data-tip', t);
    el.removeAttribute('title');
  }
  return el.getAttribute('data-tip') ?? '';
}

export class Tooltip {
  readonly el: HTMLElement;
  private anchor: Element | null = null;
  private content: () => VInput = () => null;
  /** Factor de escala de la interfaz (zoom CSS). */
  scale = 1;
  private acc = 0;
  /** Elemento cuyo cartelito corto (`data-tip`) se ve ahora (null si no es uno de esos). */
  private hintAnchor: Element | null = null;

  constructor(layer: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'ui-tip';
    this.el.setAttribute('role', 'tooltip');
    layer.appendChild(this.el);
    const doc = layer.ownerDocument as Document | null | undefined;
    doc?.addEventListener?.('mouseover', (e: Event) => this.onHintOver(e as MouseEvent));
    doc?.addEventListener?.('mouseout', (e: Event) => this.onHintOut(e as MouseEvent));
  }

  /** Muestra la descripción junto a `anchor`. `content` se vuelve a evaluar en cada `update`. */
  show(anchor: Element, content: () => VInput): void {
    this.anchor = anchor;
    this.content = content;
    this.hintAnchor = null;
    this.acc = 0;
    this.render();
  }

  hide(): void {
    this.anchor = null;
    this.hintAnchor = null;
    this.el.classList.remove('show');
  }

  /** Ratón sobre algo con `data-tip` (o `title`) dentro de la interfaz del juego: cartelito corto. */
  private onHintOver(e: MouseEvent): void {
    const t = e.target as Element | null;
    const el = t?.closest?.(HINT_SEL) ?? null;
    if (!el || !el.closest('.ui-root')) return;
    const text = takeHint(el);
    if (!text || el === this.hintAnchor) return;
    // Una descripción rica (ranura, receta) que contiene este elemento tiene prioridad.
    if (this.anchor && !this.hintAnchor && this.anchor !== el && this.anchor.contains(el)) return;
    this.show(el, () => h('div', { class: 'tip-hint' }, takeHint(el)));
    this.hintAnchor = el;
    this.render();
  }

  private onHintOut(e: MouseEvent): void {
    const a = this.hintAnchor;
    if (!a || this.anchor !== a) return;
    const to = e.relatedTarget as Node | null;
    if (to && a.contains(to)) return;
    // Al pasar a otro elemento con cartelito, `mouseover` ya lo cambia.
    this.hide();
  }

  get visible(): boolean {
    return this.anchor !== null;
  }

  /**
   * Mantiene el contenido al día (unas 8 veces por segundo, para no forzar el cálculo de
   * maquetación en cada fotograma) y lo oculta si el ancla desaparece del documento.
   */
  update(dt = 0): void {
    if (!this.anchor) return;
    if (!this.anchor.isConnected) {
      this.hide();
      return;
    }
    this.acc += dt;
    if (this.acc < 0.12) return;
    this.acc = 0;
    this.render();
  }

  private render(): void {
    const a = this.anchor;
    if (!a) return;
    patch(this.el, this.content());
    this.el.classList.add('show');
    const s = this.scale || 1;
    const r = a.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tw = this.el.offsetWidth * s;
    const th = this.el.offsetHeight * s;
    let x = r.right + 10;
    if (x + tw > vw - 8) x = r.left - 10 - tw;
    if (x < 8) x = Math.min(vw - tw - 8, Math.max(8, r.left));
    let y = r.top;
    // Cartelito corto: encima del elemento y centrado (no tapa a sus vecinos de fila); si no cabe, debajo.
    if (this.hintAnchor === a) {
      x = Math.min(vw - tw - 8, Math.max(8, r.left + r.width / 2 - tw / 2));
      y = r.top - th - 8;
      // Arriba no cabe o taparía el título de su tarjeta: debajo (si allí cabe).
      if (y < 8 || (r.bottom + 8 + th <= vh - 8 && coversCardTitle(a, { left: x, top: y, right: x + tw, bottom: y + th }))) y = r.bottom + 8;
    }
    if (y + th > vh - 8) y = vh - th - 8;
    if (y < 8) y = 8;
    this.el.style.left = `${x / s}px`;
    this.el.style.top = `${y / s}px`;
  }
}
