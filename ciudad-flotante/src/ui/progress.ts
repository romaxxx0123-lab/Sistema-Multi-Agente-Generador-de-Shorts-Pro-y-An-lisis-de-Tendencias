/**
 * PROGRESIÓN EN PANTALLA (área progresión): celebración de rango, sello de logro y tarjeta
 * «Día N completado». Lee el evento del bus de src/sim/progress.ts y lo enseña cuando se puede.
 *
 *  - Rango nuevo: la insignia cae y rebota, confeti, nombre y lema y la recompensa (objetos, plano y
 *    adorno del barco). Fanfarria. Clic o E la cierra; se va sola a los 6 s.
 *  - Logro: un sello de tinta que golpea una etiqueta de papel arriba (≈ 3 s). Van de uno en uno.
 *  - Resumen del día: al despertar tras pasar un día, una postal con lo hecho ese día (contadores
 *    que suben con un «pop», sellos de los logros) y la meta cercana. E, Intro o clic la cierran; se
 *    va sola a los 14 s. No pausa ni captura el ratón.
 * Nada de esto sale con un menú, una transición, el modo construcción o mientras se duerme, ni
 * encima de la tarjeta del pez o del revelado grande de lo fabricado: espera en cola. La insignia y
 * la tarjeta del día oscurecen el fondo y esconden la píldora de la guía y los avisos mientras se ven.
 * En sesiones automáticas (`navigator.webdriver`: escenas y pruebas) no sale solo, para no
 * tapar capturas ajenas; `cmd.progresoCelebrar(true)` lo activa y las órdenes `progresoRango`,
 * `progresoLogro` y `progresoResumen` lo muestran a demanda.
 */
import { ACHIEVEMENT_BY_ID } from '../data/achievements';
import { RANKS, SHIP_DECOR_DRAWN } from '../data/ranks';
import { ITEMS } from '../data/items';
import { moduleDef } from '../data/modules';
import { registerDebug } from '../game/debug';
import type { GameContext } from '../game/context';
import { fireAboard, WAKE_HOUR_FROM, WAKE_HOUR_TO } from '../sim/needs';
import { nextGoal, OBRA_MOOD, onProgressEvent, type DaySummary, type GoalView, type ProgressEvent, type RankView } from '../sim/progress';
import { surpriseChest } from '../sim/surprises';
import { dayOf, hourOf } from '../sim/time';
import { TUTORIAL_CORE } from '../sim/tutorial';
import { agree } from '../sim/utilities';
import * as THREE from 'three';
import { catchCardShowing } from './collection';
import { itemName } from './fmt';
import { glyph, itemIcon, MODULE_GLYPH, WEATHER_GLYPH } from './icons';
import { h, patch, type VNode } from './vdom';
import { gl, kbd } from './widgets';
import './progress.css';

/* ------------------------------------------------------------------ */
/* Insignias de rango (SVG en línea)                                    */
/* ------------------------------------------------------------------ */

const INK = '#12233a';
const CREAM = '#fff5dd';

/** Casita (x = centro, y = base). */
function house(x: number, y: number, w: number, hgt: number, roof = '#e2564a'): string {
  const l = x - w / 2;
  const r = x + w / 2;
  return `<path d="M${l} ${y}V${y - hgt}H${r}V${y}Z" fill="${CREAM}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><path d="M${l - 2} ${y - hgt}L${x} ${y - hgt - w * 0.55}L${r + 2} ${y - hgt}Z" fill="${roof}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><rect x="${x - 1.8}" y="${y - hgt * 0.62}" width="3.6" height="3.6" rx="0.6" fill="#ffd23f" stroke="${INK}" stroke-width="1.2"/>`;
}

const HULL = `<path d="M24 60H76L69 72H31Z" fill="#c27a3c" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M27 64H73" stroke="#e2a564" stroke-width="2"/>`;
const WAVES = `<path d="M20 78q6-4.5 12 0t12 0 12 0 12 0 12 0" fill="none" stroke="${CREAM}" stroke-width="3" stroke-linecap="round"/>`;

/** Emblema de cada rango (dentro del medallón). */
function emblem(i: number): string {
  switch (i) {
    case 0:
      // Balsa de tres tablones con un palo y una banderita.
      return `<path d="M50 58V30" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M51 31L66 37L51 43Z" fill="#e2564a" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><g stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"><rect x="27" y="58" width="15" height="11" rx="2" fill="#e2a564"/><rect x="42.5" y="58" width="15" height="11" rx="2" fill="#c27a3c"/><rect x="58" y="58" width="15" height="11" rx="2" fill="#e2a564"/></g>${WAVES}`;
    case 1:
      return `${house(50, 60, 18, 12)}${HULL}${WAVES}`;
    case 2:
      return `${house(40, 60, 15, 10)}${house(60, 60, 15, 13, '#3f8fd0')}${HULL}${WAVES}`;
    case 3:
      return `<circle cx="50" cy="28" r="6" fill="#ffd23f" stroke="${INK}" stroke-width="2.4"/>${house(36, 60, 13, 9)}${house(50, 60, 13, 14, '#4caf6a')}${house(64, 60, 13, 10, '#3f8fd0')}${HULL}${WAVES}`;
    case 4:
      return `<path d="M60 60V30H70V60Z" fill="${CREAM}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><path d="M58 30H72L65 22Z" fill="#e2564a" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><rect x="62.5" y="36" width="5" height="5" fill="#ffd23f" stroke="${INK}" stroke-width="1.2"/>${house(34, 60, 13, 10)}${house(48, 60, 13, 14, '#4caf6a')}${HULL}${WAVES}`;
    default:
      // Ciudad: torres y una corona encima.
      return `<path d="M36 24L40 15L45 22L50 12L55 22L60 15L64 24Z" fill="#ffd23f" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><g stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"><path d="M30 60V40H40V60Z" fill="${CREAM}"/><path d="M41 60V30H51V60Z" fill="#ffe9c0"/><path d="M52 60V35H62V60Z" fill="${CREAM}"/><path d="M63 60V44H71V60Z" fill="#ffe9c0"/></g><g fill="#ffd23f" stroke="${INK}" stroke-width="1"><rect x="33" y="45" width="4" height="4"/><rect x="44" y="36" width="4" height="4"/><rect x="44" y="45" width="4" height="4"/><rect x="55" y="41" width="4" height="4"/><rect x="65" y="49" width="4" height="4"/></g>${HULL}${WAVES}`;
  }
}

/** Insignia dibujada de un rango (SVG): medallón de su color con aro de latón, emblema y cinta con estrellas. */
export function rankBadgeSvg(index: number): string {
  const i = Math.max(0, Math.min(RANKS.length - 1, Math.floor(Number.isFinite(index) ? index : 0)));
  const color = RANKS[i]!.color;
  const stars = Array.from({ length: i }, (_, k) => {
    const x = 50 + (k - (i - 1) / 2) * 9;
    return `<path d="M${x} ${93.5}l1.6 3.2 3.5.5-2.5 2.4.6 3.5-3.2-1.7-3.2 1.7.6-3.5-2.5-2.4 3.5-.5z" fill="#ffd23f" stroke="${INK}" stroke-width="1"/>`;
  }).join('');
  return (
    `<svg viewBox="0 0 100 112" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">` +
    `<circle cx="50" cy="52" r="44" fill="${INK}"/>` +
    `<circle cx="50" cy="50" r="42" fill="#f4c242" stroke="${INK}" stroke-width="4"/>` +
    `<circle cx="50" cy="50" r="35" fill="${color}" stroke="#c98d1c" stroke-width="3"/>` +
    `<path d="M24 34a30 30 0 0 1 22-16" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="4" stroke-linecap="round"/>` +
    emblem(i) +
    `<path d="M12 88H88L82 98L88 108H12L18 98Z" fill="#e2564a" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"/>` +
    stars +
    `</svg>`
  );
}

/** Nodo con la insignia de un rango. */
export function rankBadge(index: number, cls = 'rk-badge'): VNode {
  return h('span', { class: cls, html: rankBadgeSvg(index) });
}

/** Etiqueta corta de una recompensa («+2 Componentes», «Plano»). */
export function rewardLabel(id: string, qty: number): string {
  return ITEMS[id]?.category === 'plano' ? itemName(id) : `+${qty} ${itemName(id)}`;
}

/* ------------------------------------------------------------------ */
/* Cola y presentación                                                  */
/* ------------------------------------------------------------------ */

type Item =
  | { kind: 'rango'; rank: number; reward: { id: string; qty: number }[]; decor: string | null }
  | { kind: 'logro'; id: string }
  | { kind: 'dia'; summary: DaySummary }
  /** [metas] Obra o mejora terminada: «¡Camarote listo!» con sello y su recompensa. */
  | { kind: 'obra'; module: string; name: string; upgrade: boolean; mood: number }
  /** [metas] Sorpresa del día 2: «¡Cofre a la deriva!». */
  | { kind: 'sorpresa'; id: string };

/** Cuánto dura cada cosa en pantalla (s). */
export const PROGRESS_TIMING = { rank: 6, stamp: 3.2, stampFast: 2.2, day: 14, obra: 4, sorpresa: 4.5 };

/* ------------------------------------------------------------------ */
/* [metas] Tarjeta de meta, obra terminada y sorpresa                   */
/* ------------------------------------------------------------------ */

/** ¿Se ve la tarjeta de meta? Tras los 8 pasos del tutorial (o si se ha quitado la guía). */
export function goalCardWanted(t: { done: readonly string[]; dismissed?: boolean }): boolean {
  return !!t.dismissed || TUTORIAL_CORE.every((id) => t.done.includes(id));
}

/** Rótulo de una obra terminada: «¡Camarote listo!», «¡Cocina lista!». */
export function workTitle(name: string): string {
  return `¡${name} ${agree(name, 'listo')}!`;
}

/** Glifo de un módulo para el sello de la obra (martillo si no tiene). */
export function workGlyph(type: string): string {
  return MODULE_GLYPH[type] ?? 'hammer';
}

/**
 * Tras un aviso serio (fuego, tormenta, sed…), segundos de calma antes de sacar la tarjeta del día
 * de un despertar: sale en cuanto no hay peligro a la vista, no en el siguiente despertar.
 */
export const DAY_CARD_CALM = 4;

/**
 * ¿Es de día para la tarjeta del día? (de las 6:00 a las 20:00, como el despertar descansado). Un
 * despertar de madrugada (la sed, una tormenta…) no la saca: espera al siguiente despertar de día.
 */
export function dayCardTime(time: number): boolean {
  const h = hourOf(time);
  return h >= WAKE_HOUR_FROM && h < WAKE_HOUR_TO;
}

/** Dibujo de la tarjeta: el tiempo que hace; de noche, luna en vez de sol. */
export function dayCardGlyph(kind: string | undefined, time: number): string {
  const g = WEATHER_GLYPH[kind ?? 'despejado'] ?? 'sun';
  return g === 'sun' && !dayCardTime(time) ? 'moon' : g;
}

/** Contadores de la tarjeta del día (orden, glifo y nombre en plural y en singular). */
export const DAY_TILES: { key: keyof Pick<DaySummary, 'miles' | 'fish' | 'debris' | 'crafted' | 'quests' | 'built' | 'repairs' | 'fires'>; glyph: string; label: string; one: string }[] = [
  { key: 'miles', glyph: 'waves', label: 'Millas', one: 'Milla' },
  { key: 'fish', glyph: 'fish', label: 'Peces', one: 'Pez' },
  { key: 'debris', glyph: 'lifebuoy', label: 'Restos', one: 'Resto' },
  { key: 'crafted', glyph: 'hammer', label: 'Fabricados', one: 'Fabricado' },
  { key: 'quests', glyph: 'check', label: 'Encargos', one: 'Encargo' },
  { key: 'built', glyph: 'ship', label: 'Obras', one: 'Obra' },
  { key: 'repairs', glyph: 'wrench', label: 'Arreglos', one: 'Arreglo' },
  { key: 'fires', glyph: 'fire', label: 'Fuegos', one: 'Fuego' },
];

/** Concordancia de número: «1 Encargo», «2 Encargos» (el cero va en plural: «0 Millas»). */
export function countLabel(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** Fichas que enseña la tarjeta del día: las que no son cero (millas siempre), como mucho 6. */
export function dayTiles(s: DaySummary): { key: string; glyph: string; label: string; value: number }[] {
  const out = DAY_TILES.filter((t) => t.key === 'miles' || s[t.key] > 0).map((t) => ({ key: t.key as string, glyph: t.glyph, label: countLabel(s[t.key], t.one, t.label), value: s[t.key] }));
  if (s.newcomers.length) out.splice(1, 0, { key: 'crew', glyph: 'people', label: countLabel(s.newcomers.length, 'Gatito nuevo', 'Gatitos nuevos'), value: s.newcomers.length });
  const sp = s.species ?? 0;
  if (sp > 0) out.splice(s.newcomers.length ? 2 : 1, 0, { key: 'species', glyph: 'fish', label: countLabel(sp, 'Especie nueva', 'Especies nuevas'), value: sp });
  return out.slice(0, 6);
}

/** Meta cercana en una línea: el siguiente rango con lo que falta, o el encargo más urgente. */
export function nearGoal(rank: RankView, quest: string | null): { glyph: string; title: string; text: string } | null {
  if (rank.next) return { glyph: 'flag', title: rank.next.name, text: rank.next.missingText || '¡Casi!' };
  if (quest) return { glyph: 'check', title: 'Encargo', text: quest };
  return null;
}

/** ¿Sesión automática (escenas y pruebas en Chromium headless)? */
function automated(): boolean {
  return typeof navigator !== 'undefined' && (navigator as { webdriver?: boolean }).webdriver === true;
}

export class ProgressUi {
  private readonly el: HTMLElement;
  private readonly fxEl: HTMLElement;
  private queue: Item[] = [];
  private cur: Item | null = null;
  private age = 0;
  /** Último resumen de día ya visto (o descartado al cargar). */
  private seenDay = 0;
  /** El jugador acaba de despertar: el resumen del día sale en cuanto se pueda. */
  private woke = false;
  /** Celebraciones activas (false en sesiones automáticas salvo que se pidan). */
  enabled = !automated();
  /** Contadores de la tarjeta del día ya «sonados» (para el pop de cada uno). */
  private popped = 0;
  /** Segundos de la salida en curso (null si aún no sale). */
  private leave: number | null = null;
  /** Reloj propio (s) y último aviso serio (fuego, tormenta, sed…): la tarjeta del día espera a la calma. */
  private clock = 0;
  private alarmAt = -99;
  /** Capa común con el HUD: con la clase `pg-hush` se esconde la píldora de la guía. */
  private readonly host: HTMLElement;
  /** [metas] Tarjeta de meta fija bajo el reloj y su última versión pintada. */
  private readonly goalEl: HTMLElement;
  private goalKey = '';
  private goalRank = -1;
  private goalDone = -1;
  /** Segundos que le quedan al latido de «requisito cumplido» ('tick') o «rango nuevo» ('up') de la tarjeta. */
  private goalFlash = 0;
  private goalFlashKind: 'tick' | 'up' = 'tick';
  /** [metas] Flecha hacia el cofre de la sorpresa. */
  private readonly pointEl: HTMLElement;
  private readonly v3 = new THREE.Vector3();

  constructor(
    parent: HTMLElement,
    private readonly ctx: GameContext,
    private readonly sfx: (name: string, pitch?: number) => void,
  ) {
    this.host = parent;
    this.el = document.createElement('div');
    this.el.className = 'pg-layer';
    parent.appendChild(this.el);
    this.fxEl = document.createElement('div');
    this.fxEl.className = 'pg-confetti';
    this.fxEl.setAttribute('aria-hidden', 'true');
    parent.appendChild(this.fxEl);
    this.goalEl = document.createElement('div');
    this.goalEl.className = 'pg-goal-host';
    parent.appendChild(this.goalEl);
    this.pointEl = document.createElement('div');
    this.pointEl.className = 'pg-point';
    this.pointEl.setAttribute('aria-hidden', 'true');
    this.pointEl.innerHTML = `<span class="pg-point-arrow"><svg viewBox="0 0 40 40"><path d="M20 36 6 18h8V4h12v14h8Z" fill="#ffd23f" stroke="#12233a" stroke-width="3" stroke-linejoin="round"/></svg></span><span class="pg-point-ico">${glyph('chest')}</span><b class="pg-point-dist"></b>`;
    parent.appendChild(this.pointEl);
    onProgressEvent(ctx.bus, (e) => this.onEvent(e));
    ctx.bus.on('notify', (e) => {
      if (e.kind === 'warn' || e.kind === 'danger') this.alarmAt = this.clock;
    });
    this.el.addEventListener('click', (e) => {
      if ((e.target as Element | null)?.closest?.('.pg-rank, .pg-day-card, .pg-stamp, .pg-work, .pg-surprise')) this.dismiss();
    });
    registerDebug('progresoCelebrar', ((on = true) => {
      this.enabled = !!on;
      return this.enabled;
    }) as never);
    registerDebug('progresoRango', ((n?: number) => {
      const r = Math.max(1, Math.min(RANKS.length - 1, Math.floor(n ?? ctx.sim.state.progress?.rank ?? 1)));
      const def = RANKS[r]!;
      this.show({ kind: 'rango', rank: r, reward: def.reward.items.map((s) => ({ ...s })), decor: def.reward.decor ?? null });
      return r;
    }) as never);
    registerDebug('progresoLogro', ((id?: string) => {
      const a = ACHIEVEMENT_BY_ID[id ?? ''] ?? ACHIEVEMENT_BY_ID['primera_pesca']!;
      this.show({ kind: 'logro', id: a.id });
      return a.id;
    }) as never);
    registerDebug('progresoResumen', ((s?: Partial<DaySummary>) => {
      const base = ctx.sim.daySummary();
      const sum: DaySummary = { day: 1, fish: 0, debris: 0, crafted: 0, quests: 0, miles: 0, built: 0, repairs: 0, fires: 0, newcomers: [], achievements: [], rank: null, ...(base ?? {}), ...(s ?? {}) };
      this.show({ kind: 'dia', summary: sum });
      return sum;
    }) as never);
    registerDebug('progresoInsignias', (() => RANKS.map((_, i) => rankBadgeSvg(i))) as never);
    registerDebug('metaObra', ((type = 'camarote', upgrade = false) => {
      const t = String(type);
      this.show({ kind: 'obra', module: t, name: moduleDef(t).name, upgrade: !!upgrade, mood: OBRA_MOOD });
      return t;
    }) as never);
    registerDebug('metaSorpresa', (() => {
      this.show({ kind: 'sorpresa', id: 'cofre' });
      return 'cofre';
    }) as never);
    registerDebug('meta', (() => ({ meta: nextGoal(ctx.sim), visible: !!this.goalEl.firstElementChild, cofre: surpriseChest(ctx.sim), sorpresa: ctx.sim.state.progress?.surprise ?? null })) as never);
    registerDebug('progreso', (() => ({ rango: ctx.sim.rank(), resumen: ctx.sim.daySummary(), cola: this.queue.length, actual: this.cur?.kind ?? null, activo: this.enabled })) as never);
  }

  /** Partida nueva o cargada: nada pendiente y el último resumen se da por visto. */
  reset(): void {
    this.queue = [];
    this.cur = null;
    this.woke = false;
    this.seenDay = this.ctx.sim.daySummary()?.day ?? 0;
    patch(this.el, null);
    this.fxEl.textContent = '';
    this.hush(false);
    patch(this.goalEl, null);
    this.goalKey = '';
    this.goalRank = -1;
    this.goalDone = -1;
    this.goalFlash = 0;
    this.pointEl.classList.toggle('on', false);
    this.pointEl.classList.toggle('edge', false);
  }

  /**
   * El jugador se ha despertado (el resumen del día, si lo hay, sale tras el amanecer). Da igual el
   * motivo: si le ha despertado un aviso (fuego, tormenta, sed…), la tarjeta sale en cuanto pasan
   * unos segundos sin avisos serios y no arde nada a bordo (ver `calm`).
   */
  onWake(): void {
    this.woke = true;
  }

  /** ¿Sin peligro a la vista? Unos segundos sin avisos serios y sin fuego a bordo. */
  private calm(): boolean {
    if (this.clock - this.alarmAt < DAY_CARD_CALM) return false;
    try {
      return !fireAboard(this.ctx.sim);
    } catch {
      return true;
    }
  }

  /**
   * Insignia o tarjeta del día en pantalla: fondo oscurecido, píldora de la guía escondida y avisos
   * congelados (salvo el peligro, que el HUD siempre enseña); con `false` todo vuelve.
   */
  private hush(on: boolean, seconds = 0): void {
    this.el.classList.toggle('pg-dim', on);
    this.host.classList?.toggle('pg-hush', on);
    const ui = (this.ctx as { ui?: { holdToasts?: (s: number) => void } }).ui;
    ui?.holdToasts?.(on ? seconds : 0);
  }

  /** Congela los avisos nuevos `seconds` segundos (0: los suelta). */
  private holdToasts(seconds: number): void {
    const ui = (this.ctx as { ui?: { holdToasts?: (s: number) => void } }).ui;
    ui?.holdToasts?.(seconds);
  }

  /** Hay algo en pantalla (tarjeta, insignia o sello). */
  get showing(): boolean {
    return this.cur !== null;
  }

  private onEvent(e: ProgressEvent): void {
    if (!this.enabled) {
      if (e.kind === 'dia') this.seenDay = Math.max(this.seenDay, e.day);
      return;
    }
    if (e.kind === 'rango') this.queue.push({ kind: 'rango', rank: e.rank, reward: e.reward, decor: e.decor });
    else if (e.kind === 'logro') this.queue.push({ kind: 'logro', id: e.id });
    // La obra terminada va delante de los sellos que traiga consigo (su logro sale después).
    else if (e.kind === 'obra') this.queue.unshift({ kind: 'obra', module: e.module, name: e.name, upgrade: e.upgrade, mood: e.mood });
    else if (e.kind === 'sorpresa') this.queue.unshift({ kind: 'sorpresa', id: e.id });
    // 'dia': el resumen sale al despertar (ver update).
  }

  /** Muestra algo ya (órdenes de depuración): pasa por delante de la cola. */
  private show(it: Item): void {
    this.cur = null;
    this.queue.unshift(it);
    this.next();
  }

  /** Cierra lo que haya en pantalla. */
  dismiss(): void {
    if (!this.cur) return;
    const big = this.cur.kind === 'rango' || this.cur.kind === 'dia';
    const moment = this.cur.kind === 'obra' || this.cur.kind === 'sorpresa';
    this.cur = null;
    this.leave = null;
    patch(this.el, null);
    this.fxEl.textContent = '';
    if (big) this.hush(false);
    else if (moment) this.holdToasts(0);
  }

  /**
   * Cada frame. `blocked`: hay un menú, una transición, un panel o el modo construcción (nada sale);
   * `sleeping`: el jugador duerme (lo que llegue espera a que despierte).
   */
  update(dt: number, o: { blocked: boolean; sleeping: boolean; panelOpen: boolean; busy?: boolean }): void {
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
    this.clock += step;
    this.updateGoal(step, o);
    this.updatePoint(o);
    // Con un panel abierto (a la derecha) los sellos salen a la izquierda.
    if (this.el.classList.contains('pg-left') !== o.panelOpen) this.el.classList.toggle('pg-left', o.panelOpen);
    if (this.cur) {
      // Un menú o una transición encima: se recoge sin perderla del todo (un logro vuelve a la cola).
      if (o.blocked || o.sleeping) {
        if (this.cur.kind === 'logro') this.queue.unshift(this.cur);
        this.dismiss();
        return;
      }
      // Abrir un panel retira la insignia o la tarjeta del día (ya se han visto); los sellos siguen.
      if (o.panelOpen && this.cur.kind !== 'logro') {
        this.dismiss();
        return;
      }
      this.age += step;
      // Varios sellos seguidos van más deprisa.
      const stamp = this.queue.some((q) => q.kind === 'logro') ? PROGRESS_TIMING.stampFast : PROGRESS_TIMING.stamp;
      const ttl = this.cur.kind === 'rango' ? PROGRESS_TIMING.rank : this.cur.kind === 'logro' ? stamp : this.cur.kind === 'obra' ? PROGRESS_TIMING.obra : this.cur.kind === 'sorpresa' ? PROGRESS_TIMING.sorpresa : PROGRESS_TIMING.day;
      if (this.cur.kind === 'dia') this.tickDay();
      const input = this.ctx.input;
      const key = this.cur.kind !== 'logro' && !o.panelOpen && (input.pressed('KeyE') || input.pressed('Enter'));
      if (key) {
        if (input.pressed('KeyE')) input.consume('KeyE');
        if (input.pressed('Enter')) input.consume('Enter');
      }
      // La salida se anima los últimos 0,4 s (tiempo de juego: con pocos fps no se adelanta).
      const root = this.el.firstElementChild;
      if ((this.age >= ttl - 0.4 || key) && root && !root.classList.contains('pg-out')) {
        root.classList.add('pg-out');
        this.leave = key ? 0.3 : Math.max(0, ttl - this.age);
      }
      if (this.leave !== null) {
        this.leave -= step;
        if (this.leave <= 0) this.dismiss();
      }
      return;
    }
    if (!this.enabled || o.blocked || o.sleeping) return;
    // Al despertar tras pasar un día: la tarjeta del día va primero (sus logros no se sellan aparte).
    // Si un aviso le ha despertado, espera a la calma (sin perderse: sale en este mismo despertar).
    if (this.woke && this.calm()) {
      this.woke = false;
      const sum = this.ctx.sim.daySummary();
      // Solo el día que acaba de terminar (una siesta días después no saca una tarjeta vieja), y
      // solo de día: si la sed le despierta de madrugada, la tarjeta espera al siguiente despertar.
      const now = this.ctx.sim.state.time;
      if (sum && dayCardTime(now) && sum.day > this.seenDay && sum.day >= dayOf(now) - 1) {
        this.seenDay = sum.day;
        const inCard = new Set(sum.achievements);
        this.queue = this.queue.filter((q) => !(q.kind === 'logro' && inCard.has(q.id)));
        this.queue.unshift({ kind: 'dia', summary: sum });
      }
    }
    // Con un panel abierto solo salen los sellos (pequeños, arriba a la izquierda).
    if (o.panelOpen && this.queue[0]?.kind !== 'logro') return;
    // La tarjeta del pez o el revelado grande de lo fabricado en pantalla: nada los tapa.
    if (o.busy || catchCardShowing()) return;
    this.next();
  }

  private next(): void {
    const it = this.queue.shift();
    if (!it) return;
    this.cur = it;
    this.age = 0;
    this.popped = 0;
    this.leave = null;
    // Nodo nuevo cada vez (las animaciones de entrada vuelven a empezar).
    patch(this.el, null);
    // Lo grande (insignia y tarjeta del día) oscurece el fondo y calla la guía y los avisos.
    if (it.kind === 'logro' || it.kind === 'obra' || it.kind === 'sorpresa') this.hush(false);
    else this.hush(true, (it.kind === 'rango' ? PROGRESS_TIMING.rank : PROGRESS_TIMING.day) + 0.5);
    // Obra lista y sorpresa: un solo mensaje a la vez (los avisos nuevos esperan; el peligro, no).
    if (it.kind === 'obra' || it.kind === 'sorpresa') this.holdToasts((it.kind === 'obra' ? PROGRESS_TIMING.obra : PROGRESS_TIMING.sorpresa) + 0.4);
    if (it.kind === 'obra') {
      patch(this.el, this.workNode(it));
      // La cortinilla la toca Audio con el evento 'obra' (aunque la celebración no salga).
      this.sfx('ui_swoosh');
    } else if (it.kind === 'sorpresa') {
      patch(this.el, this.surpriseNode());
      this.sfx('ui_swoosh');
    } else if (it.kind === 'rango') {
      patch(this.el, this.rankNode(it.rank, it.reward, it.decor));
      this.confetti(RANKS[it.rank]?.color ?? '#ffd23f');
      this.sfx('fanfarria');
      this.sfx('ui_swoosh');
    } else if (it.kind === 'logro') {
      patch(this.el, this.stampNode(it.id));
      this.sfx('descubrimiento');
    } else {
      patch(this.el, this.dayNode(it.summary));
      this.sfx('ui_swoosh');
    }
  }

  /* ---------------- [metas] Obra terminada ---------------- */

  private workNode(it: Extract<Item, { kind: 'obra' }>): VNode {
    const title = workTitle(it.name);
    return h(
      'div',
      { class: 'pg-work', role: 'status', 'aria-label': title },
      h('div', { class: 'pg-work-rays' }),
      h('span', { class: 'pg-work-seal', html: glyph(workGlyph(it.module)) }),
      h('b', { class: 'pg-work-name' }, title),
      it.mood > 0 ? h('span', { class: 'pg-gift pg-work-gift', style: { '--d': '0.7s' } }, gl('smile'), `+${it.mood} Ánimo`) : null,
    );
  }

  /* ---------------- [metas] Sorpresa del día 2 ---------------- */

  private surpriseNode(): VNode {
    return h(
      'div',
      { class: 'pg-surprise', role: 'status', 'aria-label': 'Cofre a la deriva' },
      h('span', { class: 'pg-surprise-ico', html: glyph('chest') }),
      h('div', { class: 'pg-surprise-txt' }, h('b', null, '¡Cofre a la deriva!'), h('span', { class: 'pg-surprise-how' }, h('span', { class: 'ico', html: itemIcon('gancho') }), kbd('Clic'))),
    );
  }

  /**
   * Tarjeta de meta fija bajo el reloj (tras los 8 pasos del tutorial): insignia del rango al que se
   * va, su nombre, el requisito que toca ahora con su cifra y un aro con lo cumplido («1/3»). Se
   * actualiza sola; al cumplir un requisito late y suena, y al subir de rango brilla (la celebración
   * grande la saca el evento 'rango').
   */
  private updateGoal(dt: number, o: { blocked: boolean; sleeping: boolean; panelOpen: boolean }): void {
    const st = this.ctx.sim.state;
    const want = goalCardWanted(st.tutorial) && !o.blocked && !o.panelOpen && !(this.cur && (this.cur.kind === 'rango' || this.cur.kind === 'dia'));
    if (!want) {
      if (this.goalEl.firstElementChild) patch(this.goalEl, null);
      this.goalKey = '';
      return;
    }
    const g = nextGoal(this.ctx.sim);
    // Requisito cumplido o rango nuevo: latido corto (y un «pop»). Solo si ya se veía la tarjeta.
    if (this.goalRank >= 0 && (g.rank !== this.goalRank || g.done > this.goalDone)) {
      this.goalFlashKind = g.rank !== this.goalRank ? 'up' : 'tick';
      this.goalFlash = this.goalFlashKind === 'up' ? 1.6 : 1.1;
      this.sfx('ui_pop', this.goalFlashKind === 'up' ? 1.25 : 1.1);
    }
    this.goalRank = g.rank;
    this.goalDone = g.done;
    this.goalFlash = Math.max(0, this.goalFlash - dt);
    const flash = this.goalFlash > 0 ? this.goalFlashKind : '';
    const key = `${g.key}|${g.focus?.text ?? ''}|${Math.round(g.frac * 40)}|${flash}`;
    if (key !== this.goalKey) {
      this.goalKey = key;
      patch(this.goalEl, this.goalNode(g, flash));
    }
    // Bajo la columna del reloj (chapitas y tarjeta del tutorial incluidas): se mide cada frame.
    const col = ((this.host.querySelector?.('.hud-tl') as HTMLElement | null) ??
      (typeof document !== 'undefined' && typeof document.querySelector === 'function' ? document.querySelector<HTMLElement>('.hud-tl') : null)) as HTMLElement | null;
    const card = this.goalEl.firstElementChild as HTMLElement | null;
    if (card && col && typeof col.getBoundingClientRect === 'function' && typeof this.host.getBoundingClientRect === 'function') {
      const hr = this.host.getBoundingClientRect();
      const cr = col.getBoundingClientRect();
      // Las medidas vienen en píxeles de pantalla; `top`/`left` van dentro de la capa con zoom (UI.ts).
      const z = this.layerZoom();
      const top = Math.round((cr.bottom - hr.top) / z + 8);
      const left = Math.round((cr.left - hr.left) / z);
      const t = `${top}px`;
      if (card.style.top !== t) card.style.top = t;
      const l = `${left}px`;
      if (card.style.left !== l) card.style.left = l;
    }
  }

  /** Zoom de la capa de la interfaz (UI.ts lo pone según el tamaño de la ventana; 1 si no hay). */
  private layerZoom(): number {
    const raw = this.host.style?.getPropertyValue?.('zoom') ?? '';
    const z = parseFloat(raw);
    return Number.isFinite(z) && z > 0 ? z : 1;
  }

  private goalNode(g: GoalView, flash: string): VNode {
    const C = 2 * Math.PI * 15;
    const color = RANKS[g.rank]?.color ?? '#ffd23f';
    const f = g.focus;
    return h(
      'div',
      { class: `pg-goal${flash ? ` pg-goal-${flash}` : ''}`, role: 'status', 'aria-label': `Meta: ${g.title}${f ? ` · ${f.text}` : ''}`, style: { '--rk': color } },
      g.kind === 'rango' ? rankBadge(g.rank, 'pg-goal-badge') : h('span', { class: 'pg-goal-badge pg-goal-sea', html: glyph('compass') }),
      h(
        'span',
        { class: 'pg-goal-txt' },
        h('b', null, g.kind === 'region' ? `Llega a ${g.title}` : g.title),
        f ? h('span', { class: `pg-goal-focus${f.locked ? ' locked' : ''}` }, gl(f.locked ? 'lock' : f.module ? (MODULE_GLYPH[f.module] ?? f.glyph) : f.glyph), f.text) : null,
      ),
      g.kind === 'rango'
        ? h(
            'span',
            { class: 'pg-goal-ring' },
            h(
              'svg',
              { viewBox: '0 0 36 36' },
              h('circle', { cx: 18, cy: 18, r: 15, class: 'bg' }),
              h('circle', { cx: 18, cy: 18, r: 15, class: 'fg', 'stroke-dasharray': C.toFixed(1), 'stroke-dashoffset': ((1 - Math.max(0, Math.min(1, g.frac))) * C).toFixed(1) }),
            ),
            h('em', null, `${g.done}/${g.total}`),
          )
        : null,
    );
  }

  /**
   * Flecha hacia el cofre de la sorpresa mientras espera junto al barco: sobre él si se ve, o en el
   * borde de la pantalla con los metros si queda fuera (como la flecha de la guía).
   */
  private updatePoint(o: { blocked: boolean; sleeping: boolean; panelOpen: boolean }): void {
    const el = this.pointEl;
    const chest = o.blocked || o.sleeping || o.panelOpen ? null : surpriseChest(this.ctx.sim);
    const cam = (this.ctx as { player?: { camera?: THREE.PerspectiveCamera } }).player?.camera;
    const r = (this.ctx as { renderer?: { worldRoot?: THREE.Object3D; shipRoot?: THREE.Object3D; waterHeight?: (x: number, z: number) => number } }).renderer;
    if (!chest || !cam || !r?.worldRoot || typeof window === 'undefined' || typeof el.querySelector !== 'function') {
      if (el.classList.contains('on')) {
        el.classList.toggle('on', false);
        el.classList.toggle('edge', false);
      }
      return;
    }
    const y = (r.waterHeight?.(chest.x, chest.z) ?? 0) + 1.6;
    const v = this.v3.set(chest.x, y, chest.z);
    r.worldRoot.localToWorld(v);
    const camPos = cam.getWorldPosition(new THREE.Vector3());
    const camDir = cam.getWorldDirection(new THREE.Vector3());
    const behind = camDir.dot(v.clone().sub(camPos)) < 0;
    const pl = this.ctx.sim.state.player.pos;
    const pw = new THREE.Vector3(pl.x, pl.y, pl.z);
    r.shipRoot?.localToWorld(pw);
    const dist = Math.max(1, Math.round(Math.hypot(v.x - pw.x, v.z - pw.z)));
    const ndc = v.clone().project(cam);
    // La flecha vive en la capa con zoom (0,77 a 800×600, 1,31 a 1920×1080): la pantalla, en sus píxeles.
    const z = this.layerZoom();
    const W = window.innerWidth / z;
    const H = window.innerHeight / z;
    const inside = !behind && Math.abs(ndc.x) < 0.92 && Math.abs(ndc.y) < 0.88;
    const distEl = el.querySelector('.pg-point-dist');
    if (distEl && distEl.textContent !== `${dist} m`) distEl.textContent = `${dist} m`;
    if (inside) {
      el.classList.toggle('edge', false);
      el.style.transform = `translate(${(((ndc.x + 1) / 2) * W).toFixed(1)}px, ${(((1 - ndc.y) / 2) * H).toFixed(1)}px)`;
      const svg = el.querySelector<SVGElement>('.pg-point-arrow svg');
      if (svg && svg.style.transform) svg.style.transform = '';
    } else {
      let dx = ndc.x;
      let dy = ndc.y;
      if (behind) {
        dx = -dx;
        dy = -Math.max(0.6, Math.abs(dy));
      }
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const k = Math.min((W / 2 - 70) / Math.max(1e-3, Math.abs(dx)), (H / 2 - 90) / Math.max(1e-3, Math.abs(dy)));
      const sx = W / 2 + dx * k;
      const sy = Math.min(H - 170, H / 2 - dy * k);
      el.classList.toggle('edge', true);
      el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
      // El dibujo apunta abajo: se gira hacia el cofre.
      const ang = Math.atan2(dx, dy) + Math.PI;
      const svg = el.querySelector<SVGElement>('.pg-point-arrow svg');
      if (svg) svg.style.transform = `rotate(${ang.toFixed(3)}rad)`;
    }
    if (!el.classList.contains('on')) el.classList.add('on');
  }

  /* ---------------- Rango ---------------- */

  private rankNode(rank: number, reward: { id: string; qty: number }[], decor: string | null): VNode {
    const def = RANKS[rank]!;
    // El adorno solo se anuncia si el barco lo dibuja de verdad.
    const decorLabel = decor && SHIP_DECOR_DRAWN.has(decor) ? (def.reward.decorLabel ?? null) : null;
    return h(
      'div',
      { class: 'pg-rank', role: 'status', 'aria-label': `Nuevo rango: ${def.name}`, style: { '--rk': def.color } },
      h('div', { class: 'pg-rank-rays' }),
      h('div', { class: 'pg-rank-ribbon' }, h('span', null, '¡Nuevo rango!')),
      rankBadge(rank, 'pg-rank-badge'),
      h('div', { class: 'pg-rank-name' }, def.name),
      h('div', { class: 'pg-rank-motto' }, def.motto),
      reward.length || decor
        ? h(
            'div',
            { class: 'pg-rank-gifts' },
            reward.map((r, i) => h('span', { key: `${r.id}-${i}`, class: 'pg-gift', style: { '--d': `${0.9 + i * 0.12}s` }, title: itemName(r.id) }, h('span', { class: 'ico', html: itemIcon(r.id) }), rewardLabel(r.id, r.qty))),
            decor && decorLabel ? h('span', { key: 'decor', class: 'pg-gift decor', style: { '--d': `${0.9 + reward.length * 0.12}s` } }, gl('flag'), decorLabel) : null,
          )
        : null,
      h('div', { class: 'pg-hint' }, kbd('E'), 'Seguir'),
    );
  }

  /** Confeti barato: 40 papelitos con CSS que caen una vez (se borran a los 3 s). */
  private confetti(color: string): void {
    const colors = [color, '#ffd23f', '#e2564a', '#4caf6a', '#3f8fd0', '#fff5dd'];
    const parts: string[] = [];
    for (let i = 0; i < 40; i++) {
      const x = 30 + Math.random() * 40;
      const dx = (Math.random() - 0.5) * 60;
      const rot = Math.floor(Math.random() * 720 - 360);
      const delay = Math.random() * 0.35;
      const dur = 1.6 + Math.random() * 1.1;
      const c = colors[i % colors.length];
      const round = i % 3 === 0 ? ';border-radius:50%' : '';
      parts.push(`<i style="left:${x.toFixed(1)}%;--dx:${dx.toFixed(1)}vw;--rot:${rot}deg;animation-delay:${delay.toFixed(2)}s;animation-duration:${dur.toFixed(2)}s;background:${c}${round}"></i>`);
    }
    this.fxEl.innerHTML = parts.join('');
    const el = this.fxEl;
    if (typeof window !== 'undefined')
      window.setTimeout(() => {
        if (el.innerHTML === parts.join('')) el.textContent = '';
      }, 3200);
  }

  /* ---------------- Logro ---------------- */

  private stampNode(id: string): VNode {
    const a = ACHIEVEMENT_BY_ID[id];
    if (!a) return h('div', null);
    return h(
      'div',
      { class: 'pg-stamp', role: 'status', 'aria-label': `Logro: ${a.name}`, style: { '--c': a.color } },
      h('span', { class: 'pg-stamp-seal', html: glyph(a.glyph) }),
      h('div', { class: 'pg-stamp-txt' }, h('small', null, 'Logro'), h('b', null, a.name)),
    );
  }

  /* ---------------- Día ---------------- */

  private dayNode(s: DaySummary): VNode {
    const tiles = dayTiles(s);
    const rank = this.ctx.sim.rank();
    const quest = this.ctx.sim.quests()[0];
    const goal = nearGoal(rank, quest ? quest.label : null);
    const achs = s.achievements.map((id) => ACHIEVEMENT_BY_ID[id]).filter((a): a is NonNullable<typeof a> => !!a);
    return h(
      'div',
      { class: 'pg-day', role: 'dialog', 'aria-label': `Día ${s.day} completado` },
      h(
        'div',
        { class: 'pg-day-card' },
        // El dibujo de la tarjeta va con el tiempo que hace al despertar (sol, nubes, tormenta…).
        // De noche (solo por depuración o un caso raro), luna y no sol.
        h('div', { class: `pg-day-sun${dayCardTime(this.ctx.sim.state.time) ? '' : ' pg-night'}`, html: glyph(dayCardGlyph(this.ctx.sim.state.weather?.kind, this.ctx.sim.state.time)) }),
        h('div', { class: 'pg-day-head' }, h('b', null, `Día ${s.day}`), h('span', null, 'completado')),
        h(
          'div',
          { class: `pg-day-grid n${tiles.length}` },
          tiles.map((t, i) => h('div', { key: t.key, class: 'pg-tile', style: { '--d': `${0.35 + i * 0.22}s` }, 'aria-label': `${t.label}: ${t.value}` }, gl(t.glyph), h('b', { 'data-to': String(t.value) }, '0'), h('span', null, t.label))),
        ),
        s.rank !== null ? h('div', { class: 'pg-day-rank', style: { '--d': `${0.35 + tiles.length * 0.22}s` } }, rankBadge(s.rank, 'pg-mini-badge'), h('span', null, h('small', null, 'Nuevo rango'), h('b', null, RANKS[s.rank]?.name ?? ''))) : null,
        achs.length
          ? h(
              'div',
              { class: 'pg-day-stamps' },
              h('small', null, 'Logros'),
              achs.slice(0, 5).map((a, i) => h('span', { key: a.id, class: 'pg-mini-stamp', title: a.name, style: { '--c': a.color, '--d': `${0.5 + (tiles.length + i) * 0.22}s` }, html: glyph(a.glyph) })),
              achs.length > 5 ? h('span', { class: 'pg-more' }, `+${achs.length - 5}`) : null,
            )
          : null,
        goal ? h('div', { class: 'pg-day-goal' }, gl(goal.glyph), h('span', null, h('small', null, rank.next ? 'Siguiente rango' : 'Meta'), h('b', null, goal.title)), h('em', null, goal.text)) : null,
        h('div', { class: 'pg-hint' }, kbd('E'), `¡A por el día ${Math.max(s.day + 1, dayOf(this.ctx.sim.state.time))}!`),
      ),
    );
  }

  /** Contadores que suben (de 0 a su cifra en ~0,7 s, cada uno a su turno) con un «pop». */
  private tickDay(): void {
    const nums = this.el.querySelectorAll<HTMLElement>('.pg-tile b[data-to]');
    nums.forEach((b, i) => {
      const to = Number(b.dataset['to'] ?? '0');
      const start = 0.35 + i * 0.22;
      const t = Math.max(0, Math.min(1, (this.age - start) / 0.7));
      const v = Math.round(to * (1 - Math.pow(1 - t, 3)));
      const txt = String(v);
      if (b.textContent !== txt) b.textContent = txt;
      if (t > 0 && i >= this.popped) {
        this.popped = i + 1;
        this.sfx('ui_pop', 0.9 + i * 0.08);
      }
    });
  }
}
