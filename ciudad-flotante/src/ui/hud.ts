/**
 * HUD de juego, mínimo e iconográfico (el juego muestra, no explica; el detalle va a los tooltips y
 * al Diario):
 *  - medidores redondos abajo a la izquierda y, encima, los estados como chapitas con icono;
 *  - medallón arriba a la izquierda: sol/luna con el día, hora, clima como icono y dial de la región
 *    (su nombre sale en grande al entrar en ella); debajo, solo lo urgente (tormenta, fondeo, rumbo);
 *  - fichas de sucesos arriba a la derecha: icono en un anillo que se vacía, nombre corto y minutos;
 *  - consejo del tutorial en una línea con teclas (se encoge al rato y al completarse);
 *  - punto de mira, aviso de interacción y un ratón que late mientras falte el clic para la cámara;
 *  - barra rápida de 8 ranuras con la prenda equipada;
 *  - "+3 Madera" (lo que llega seguido, en una sola fila), avisos con titular corto en un carril
 *    único con cola y prioridad (`lane.ts`; como mucho 2 a la vista), rótulos de plano, día y región, FPS;
 *  - viñeta roja al perder salud, escarcha con frío y capa de sueño.
 * Los medidores se esconden llenos y salen al bajar o al cambiar; con un panel abierto, el HUD se aparta.
 */
import type { NotifyKind } from '../core/EventBus';
import { ITEMS } from '../data/items';
import { MODULE_LIST } from '../data/modules';
import { RECIPE_LIST } from '../data/recipes';
import type { GameContext } from '../game/context';
import { screenY } from '../game/tools/screen';
import type { PromptInfo } from '../game/types';
import { eventStatusText } from '../sim/events';
import { onQuestEvent, QUEST_ACTION_GLYPH, type QuestEvent, type QuestView } from '../sim/quests';
import { healthRatePerHour, playerConditions, warmthEnvironment, type PlayerCondition } from '../sim/needs';
import { clockText, dayOf, isNight } from '../sim/time';
import { RANKS } from '../data/ranks';
import { rankBadge } from './progress';
import { currentRegion, isAnchored, milesToRegionEnd } from '../sim/voyage';
import { barometer, weatherName } from '../sim/weather';
import { currentTutorial, tutorialChapterFor, type TutorialStep } from '../sim/tutorial';
import { blueprintShort, duration, itemName, num } from './fmt';
import { EVENT_GLYPH, WEATHER_GLYPH } from './icons';
import { eventTone, sortedEvents } from './model';
import { cx, h, patch, type VNode } from './vdom';
import { gl, icon, kbd } from './widgets';
import { LANE_RANK, ToastLane, toastShape, type LaneOpts, type ToastEntry } from './lane';
import { promptSubThought, thoughtFor, thoughtHtml } from '../game/thought';

export { toastShape, type ToastEntry } from './lane';

/** Fila de lo recogido: lo que llega seguido (restos, pesca…) se agrupa en una sola fila. */
interface FeedEntry {
  id: number;
  items: { item: string; qty: number }[];
  born: number;
}

/** Segundos en que lo recogido se suma a la última fila en vez de abrir otra. */
export const FEED_GROUP = 1.2;
/** Objetos distintos por fila como mucho. */
export const FEED_ROW_MAX = 3;
/** Por debajo de este valor (%), el medidor de una necesidad se queda a la vista. */
export const NEED_SHOW_BELOW = 60;
/** Segundos a la vista de un medidor lleno tras un cambio brusco (comer, beber, un golpe). */
export const NEED_SHOW_AFTER_CHANGE = 3.5;

interface Banner {
  kind: 'unlock' | 'day' | 'quest';
  title: string;
  name: string;
  text: string;
  itemId: string | null;
  born: number;
  ttl: number;
}

const NEEDS = [
  { k: 'health', label: 'Salud', glyph: 'health', low: 35, crit: 20 },
  { k: 'hunger', label: 'Hambre', glyph: 'hunger', low: 30, crit: 12 },
  { k: 'thirst', label: 'Sed', glyph: 'thirst', low: 30, crit: 12 },
  { k: 'energy', label: 'Energía', glyph: 'energy', low: 25, crit: 10 },
  { k: 'warmth', label: 'Calor', glyph: 'warmth', low: 35, crit: 20 },
] as const;

/** Icono de cada estado del jugador (chapitas sobre los medidores). */
const COND_GLYPH: Record<string, string> = {
  inconsciente: 'skull',
  acogedor: 'bed',
  quemandose: 'fire',
  deshidratado: 'thirst',
  famelico: 'hunger',
  congelado: 'warmth',
  enfermo: 'sick',
  mojado: 'rain',
  abrigado: 'shirt',
  fogon: 'pot',
  recuperando: 'heart',
};
/** Estados que ya cuenta un medidor bajo (o que no aportan): no salen como chapita. */
const COND_HIDDEN = new Set(['sediento', 'hambriento', 'frio', 'agotado', 'cubierto']);

const TOAST_TTL: Record<NotifyKind, number> = { info: 3, good: 3.5, warn: 5, danger: 6.5 };
/** Avisos visibles a la vez en el HUD (los más viejos y menos graves ceden el sitio). */
export const MAX_TOASTS = 2;
/** Tamaño de cola por defecto de `pushToast` (el HUD pide `MAX_TOASTS`). */
const TOAST_QUEUE = 3;
const TOAST_RANK: Record<NotifyKind, number> = { info: 0, good: 0, warn: 1, danger: 2 };
const KIND_GLYPH: Record<NotifyKind, string> = { info: 'info', good: 'check', warn: 'alert', danger: 'alert' };


/* ---------------- Lo terminado en una estación ---------------- */

/** Dónde espera lo terminado si no cupo en tu inventario (o lo encargó un gatito), según la estación. */
const READY_PLACE: Record<string, string> = {
  'el banco de trabajo': 'En la bandeja',
  'el taller': 'En la bandeja',
  'la cocina': 'En la despensa',
  'el ahumadero': 'En la bandeja',
};

/**
 * «Caña de pescar lista en el banco de trabajo» → el objeto terminado (para que salte a la vista en
 * grande en vez de un aviso pequeño): su id (si se reconoce), el nombre y dónde espera. null si no es
 * un mensaje de trabajo terminado.
 */
export function craftReady(text: string): { itemId: string | null; name: string; where: string } | null {
  const m = /^(.+?) list[oa]s? en (el banco de trabajo|el taller|la cocina|el ahumadero)/.exec(text.trim());
  if (!m) return null;
  const name = m[1]!;
  const item = Object.values(ITEMS).find((d) => d.name === name);
  const rec = item ? null : RECIPE_LIST.find((r) => r.name === name);
  const itemId = item?.id ?? (rec ? (Object.keys(rec.outputs)[0] ?? null) : null);
  let where = READY_PLACE[m[2]!] ?? '';
  // Lo del jugador va solo a su inventario: el revelado dice dónde, en dos palabras.
  const bar = /\(a la barra · (\d+)\)/.exec(text);
  if (bar) where = `Barra · ${bar[1]}`;
  else if (/\(a la mochila\)/.test(text)) where = '¡A la mochila!';
  else if (/bandeja llena/.test(text)) where = 'En el almacén';
  else if (/en una caja/.test(text)) where = 'En una caja al lado';
  return { itemId, name, where };
}

/** Segundos que se ve lo terminado en grande. */
export const REVEAL_TTL = 2.8;

/* ---------------- Titulares de los avisos ---------------- */

/** Titular (2–5 palabras) e icono del aviso con que arranca cada tipo de suceso. */
export const EVENT_HEADLINE: Record<string, string> = {
  tormenta: '¡Tormenta!',
  naufragio: '¡Naufragio a la vista!',
  isla: '¡Tierra a la vista!',
  naufragos: '¡Náufragos!',
  averia: '¡Avería!',
  incendio: '¡Fuego a bordo!',
  banco_peces: '¡Banco de peces!',
  mercante: '¡Mercante a la vista!',
  plaga: '¡Plaga en el huerto!',
  fuga: '¡Fuga de agua!',
  enfermedad: '¡Tripulante enfermo!',
  discusion: '¡Discusión a bordo!',
  estructura: '¡Estructura a la vista!',
  llegada: '¡Puerto Esperanza!',
};

/**
 * Titulares por patrón del texto completo: [patrón, titular (o null: no sale como aviso), icono].
 * El primero que encaja manda; el texto entero queda en el Diario y en el tooltip del aviso.
 */
const HEADLINE_RULES: readonly [RegExp, string | ((m: RegExpExecArray) => string) | null, string?][] = [
  [/^¡Fuego en ([^!]{1,24})!/, (m) => `¡Fuego en ${m[1]}!`, 'fire'],
  [/^¡El fuego se extiende/, '¡El fuego se extiende!', 'fire'],
  // Pesca sin pez: el titular dice qué ha salido del agua.
  [/^Algo se ha enganchado en el anzuelo: (\d+)× ([^(]+?)\s*(?:\(|$)/, (m) => `+${m[1]} ${m[2]}`, 'fish'],
  [/^El fuego destruye/, '¡El fuego quema la carga!', 'fire'],
  [/calcinado/, '¡Destrozo por el fuego!', 'fire'],
  [/^Se ha apagado el fuego/, 'Fuego apagado', 'check'],
  [/golpe de mar te derriba/i, '¡Golpe de mar!', 'waves'],
  [/golpe de mar/i, 'Golpe de mar', 'waves'],
  [/tormenta ha destrozado/, '¡Destrozos de la tormenta!', 'storm'],
  [/ha cedido del todo/, '¡Algo ha cedido!', 'hull'],
  [/radar detecta un frente|barómetro cae/, '¡Tormenta en camino!', 'storm'],
  [/^Obra terminada/, 'Obra terminada', 'hammer'],
  [/^Ampliación del casco terminada/, 'Casco ampliado', 'hull'],
  [/ mejorad[oa]s? a /, 'Mejora terminada', 'upgrade'],
  [/averiad[oa] por desgaste/, '¡Avería por desgaste!', 'wrench'],
  [/desgastad[oa]s? y rinde menos/, 'Desgaste: toca reparar', 'wrench'],
  [/ ha reparado /, 'Reparación hecha', 'wrench'],
  [/^Cosecha lista/, '¡Cosecha lista!', 'sprout'],
  [/se ha secado en el huerto/, 'Cultivo seco', 'sprout'],
  [/^La cocina no tiene combustible/, 'Cocina sin combustible', 'fire'],
  [/^Inventario lleno/, 'Inventario lleno', 'bag'],
  [/^Estás enfermo/, '¡Estás enfermo!', 'sick'],
  [/^Te has recuperado/, '¡Recuperado!', 'heart'],
  [/^Te desmayas/, '¡Te desmayas!', 'energy'],
  [/se ha contagiado/, '¡Contagio a bordo!', 'sick'],
  [/está de luto/, 'Baja en la tripulación', 'heart'],
  [/se unen? a la tripulación/, '¡Nueva tripulación!', 'people'],
  [/^Tutorial completado/, '¡Tutorial completado!', 'star'],
  [/^Plano aprendido/, '¡Plano aprendido!', 'book'],
  [/^No se pudo guardar/, 'Error al guardar', 'save'],
  // Encargos: el cumplido lo celebra el rótulo con la recompensa (no un aviso más).
  [/^¡Encargo cumplido!/, null],
  [/^Encargo perdido/, 'Encargo perdido', 'clock'],
  [/dañada o no es compatible/, 'Partida dañada', 'save'],
  // Cambio de región: lo anuncia el gran rótulo del HUD, no un aviso.
  [/^Dejamos atrás/, null],
];

/**
 * Primera frase o cláusula de un texto, como mucho `max` palabras: si es más larga, se corta en el
 * primer enlace natural («para», «que», «en», «y», una coma…) y, si no hay, con «…».
 */
export function firstClause(text: string, max = 7): string {
  const t = text.trim();
  let c: string;
  if (/^[¡¿]/.test(t)) {
    const m = /^[¡¿][^!?]*[!?]/.exec(t);
    c = m ? m[0] : t;
  } else {
    c = t.split(/[:;(—]|\.(?:\s|$)|\s[-–]\s/)[0]!.trim();
  }
  c = c.replace(/[,.]$/, '');
  const words = c.split(/\s+/);
  if (words.length <= max) return c;
  for (let i = 2; i < Math.min(words.length, max + 1); i++) {
    const w = words[i]!;
    if (/^(para|porque|que|en|y|o|con|sin|hasta|cuando|si)$/i.test(w) || /,$/.test(words[i - 1]!)) return words.slice(0, i).join(' ').replace(/,$/, '');
  }
  return `${words.slice(0, Math.max(1, max - 1)).join(' ')}…`;
}

/**
 * Titular corto de un aviso: por tabla de patrones o, si no hay, su primera cláusula (≤ 6 palabras).
 * Devuelve null si el aviso no debe salir en pantalla (p. ej. el cambio de región).
 */
export function toastHeadline(text: string): { title: string; glyph: string | null } | null {
  for (const [re, out, glyph] of HEADLINE_RULES) {
    const m = re.exec(text);
    if (!m) continue;
    if (out === null) return null;
    return { title: typeof out === 'function' ? out(m) : out, glyph: glyph ?? null };
  }
  return { title: firstClause(text), glyph: null };
}

/**
 * Con un menú a pantalla completa delante (portada, pausa, muerte, intro, llegada), los avisos que
 * no son de peligro y el rótulo en curso esperan: su reloj no corre (salen al volver al juego).
 */
export function holdForMenu(toasts: readonly ToastEntry[], banner: { born: number } | undefined, dt: number): void {
  if (!(dt > 0)) return;
  for (const t of toasts) if (t.kind !== 'danger') t.born += dt;
  if (banner) banner.born += dt;
}

/**
 * Añade un aviso a la cola: si hay uno vivo con la misma forma y tono, lo actualiza en vez de
 * apilar otro (el mismo texto suma un contador ×N; si solo cambian las cifras, se queda el texto
 * más reciente sin contador, porque «Echas 5× Madera ×2» parecería 10); si pasan de `max`, se
 * quita el más viejo de los menos graves (un peligro no lo desplaza una ráfaga de avisos). Un aviso
 * con `key` sustituye al que siga vivo con la misma clave, diga lo que diga.
 */
export function pushToast(list: ToastEntry[], t: Omit<ToastEntry, 'count'>, max = TOAST_QUEUE): ToastEntry[] {
  if (t.key) {
    const prev = list.find((x) => x.key === t.key && t.born - x.born < x.ttl);
    if (prev && prev.text !== t.text) list = list.filter((x) => x !== prev);
  }
  const shape = toastShape(t.text);
  const same = list.find((x) => x.kind === t.kind && toastShape(x.text) === shape && t.born - x.born < x.ttl);
  if (same) {
    same.count = same.text === t.text ? same.count + 1 : 1;
    same.text = t.text;
    same.born = t.born;
    same.ttl = t.ttl;
    if (t.detail) same.detail = t.detail;
    // El agrupado pasa al final (es el más reciente).
    return [...list.filter((x) => x !== same), same];
  }
  const out = [...list, { ...t, count: 1 }];
  while (out.length > max) {
    let drop = 0;
    for (let i = 1; i < out.length; i++) if (TOAST_RANK[out[i]!.kind] < TOAST_RANK[out[drop]!.kind]) drop = i;
    out.splice(drop, 1);
  }
  return out;
}

/**
 * Tarjeta de OBJETIVO del tutorial por paso: verbo + objeto (2 a 5 palabras), su icono grande y
 * las teclas dibujadas (con un rótulo de una palabra si hace falta). El texto largo va en el tooltip.
 */
export const TUT_CARD: Record<string, { verb: string; glyph?: string; item?: string; keys: [string, string?][] }> = {
  bienvenida: { verb: 'Habla con Marina', glyph: 'chat', keys: [['E']] },
  mover: { verb: 'Muévete', glyph: 'person', keys: [['WASD', 'andar'], ['Mayús', 'correr'], ['Espacio', 'saltar']] },
  gancho: { verb: 'Rescata restos', item: 'gancho', keys: [['1', 'gancho'], ['Clic', 'lanzar']] },
  comer: { verb: 'Come algo', item: 'pescado_asado', keys: [['F']] },
  cuaderno: { verb: 'Lee la hoja', glyph: 'page', keys: [['Tab'], ['Clic der.']] },
  almacen: { verb: 'Guarda tus cosas', glyph: 'box', keys: [['E']] },
  fabricar: { verb: 'Fabrica una caña', item: 'cana', keys: [['E', 'banco']] },
  pescar: { verb: 'Pesca en la borda', glyph: 'fish', keys: [['Clic', 'lanzar'], ['Clic', 'recoger']] },
  cocinar: { verb: 'Asa el pescado', glyph: 'pot', keys: [['E', 'fogón']] },
  // Sin agua encima (con agua, `beberCard`): al depósito, con su flecha. Allí E es «Beber» (prompts.ts;
  // llenar una botella es la R, que ya es girar y reparar): el verbo dice lo que hace la tecla.
  beber: { verb: 'Bebe del depósito', glyph: 'drop', keys: [['E']] },
  dormir: { verb: 'Duerme en la cama', glyph: 'bed', keys: [['E']] },
  construir: { verb: 'Construye algo', glyph: 'hammer', keys: [['B'], ['Clic', 'colocar'], ['R', 'girar']] },
  mejorar: { verb: 'Mejora el barco', glyph: 'upgrade', keys: [['B'], ['U']] },
  plantar: { verb: 'Planta semillas', glyph: 'sprout', keys: [['E', 'bancal']] },
  timon: { verb: 'Toma el timón', glyph: 'helm', keys: [['E']] },
  reparar: { verb: 'Repara lo roto', glyph: 'wrench', keys: [['R']] },
};

/**
 * Tarjeta de «beber» según lo que llevas (ronda 7). Con agua potable en la barra: «Bebe agua» con
 * su ranura y F, y la botella de icono (como comer; la ranura late, `guideSlot`). Solo en la
 * mochila: Tab y clic derecho. Sin agua: «Bebe del depósito · E» y la flecha al depósito (guide.ts).
 */
export function beberCard(slots: readonly ({ id: string } | null)[]): (typeof TUT_CARD)[string] {
  const i = slots.slice(0, 8).findIndex((s) => s?.id === 'agua_potable');
  if (i >= 0) return { verb: 'Bebe agua', item: 'agua_potable', keys: [[String(i + 1)], ['F']] };
  if (slots.some((s) => s?.id === 'agua_potable')) return { verb: 'Bebe agua', item: 'agua_potable', keys: [['Tab'], ['Clic der.']] };
  return TUT_CARD['beber']!;
}

const done_ = (state: string): boolean => state.startsWith('done');

/** Ranura de la barra rápida (0..7) que pide el paso del tutorial (gancho, caña, comida o agua), o -1. */
export function guideSlot(slots: readonly ({ id: string } | null)[], step: string | null): number {
  if (!step) return -1;
  const bar = slots.slice(0, 8);
  const find = (ok: (id: string) => boolean): number => bar.findIndex((s) => !!s && ok(s.id));
  if (step === 'gancho') return find((id) => id === 'gancho');
  if (step === 'pescar') return find((id) => id === 'cana');
  if (step === 'beber') return find((id) => id === 'agua_potable');
  if (step === 'comer') {
    const i = find((id) => ITEMS[id]?.category === 'comida' && id !== 'pescado_crudo');
    return i >= 0 ? i : find((id) => ITEMS[id]?.category === 'comida' || ITEMS[id]?.category === 'bebida');
  }
  return -1;
}

/** Cuánto se ve el sello de «hecho» y cuándo empieza a salir la tarjeta (s). */
const TUT_DONE_S = 1.9;
const TUT_OUT_S = 1.25;

/** Tiempo restante compacto: «45m», «1h59», «2h». */
function shortLeft(min: number): string {
  const left = Math.max(0, Math.round(min));
  if (left < 60) return `${left}m`;
  const hh = Math.floor(left / 60);
  const mm = left % 60;
  return mm ? `${hh}h${String(mm).padStart(2, '0')}` : `${hh}h`;
}

/** Veces que se ha pedido el temblor de la mira («Demasiado lejos», ver `shakeCrosshair`). */
let crossNoCount = 0;

/**
 * «Demasiado lejos» (Interaction, gancho): en vez de un aviso de texto en el carril, la mira tiembla
 * y se pone roja un momento.
 */
export function shakeCrosshair(): void {
  crossNoCount++;
}

/** Reacciones pedidas por las burbujas de pensamiento (`hudReact`): cuántas, cuál y de qué objeto. */
let reactCount = 0;
let reactKind: string | null = null;
/** Ficha del panel de estación que tiembla (null: las que no llegan) y hasta cuándo (ms). */
let chipShake: { item: string | null; until: number } | null = null;

/** ¿Tiembla ahora la ficha del material `id` del panel? (`short`: no llega lo que pide la receta). */
export function chipShaking(id: string, short: boolean): boolean {
  if (!chipShake || Date.now() > chipShake.until) return false;
  return chipShake.item ? chipShake.item === id : short;
}

/**
 * Reacción del HUD que acompaña a una burbuja (game/thought.ts): 'bag' (la mochila tiembla), 'thirst',
 * 'hunger' o 'energy' (su medidor late y se ve) y 'chip' (en el panel de la estación, la ficha del
 * material que falta tiembla en rojo; sin objeto, las que no llegan).
 */
export function hudReact(kind: string, item: string | null = null): void {
  reactCount++;
  reactKind = kind;
  if (kind !== 'chip' || typeof document === 'undefined') return;
  // También en el dibujo del panel (station.ts, `chipShaking`): si el panel se redibuja, sigue temblando.
  chipShake = { item: item && document.querySelector(`.wb-mat[data-item="${item}"]`) ? item : null, until: Date.now() + 1200 };
  const run = (): void => {
    let els = item ? [...document.querySelectorAll(`.wb-mat[data-item="${item}"]`)] : [];
    if (!els.length) els = [...document.querySelectorAll('.wb-mat.short')];
    for (const el of els) {
      el.classList.remove('th-chip-shake');
      void (el as HTMLElement).offsetWidth;
      el.classList.add('th-chip-shake');
      // Marca duradera (escenas y depuración): qué ficha tembló por última vez.
      el.setAttribute('data-th-shook', String(reactCount));
      setTimeout(() => el.classList.remove('th-chip-shake'), 1200);
    }
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else run();
}

/** Cuánto dura la reacción del HUD a una burbuja (s). */
const REACT_S = 0.9;

/**
 * Segunda línea del aviso de acción: lo que bloquea («Falta martillo», «Bebe antes», «Muy lejos»,
 * «No cabe todo», «Sin combustible»…) es una burbujita con su icono y su marca, sin frase; el resto
 * (nombres, «Martilleando…», «¡Elige rumbo!») sigue como texto corto. El texto entero, en el tooltip.
 */
export function promptSubNodes(sub: string | undefined): (VNode | null)[] {
  if (!sub) return [null];
  const icons: VNode[] = [];
  const words: string[] = [];
  for (const part of sub.split(' · ')) {
    const t = promptSubThought(part);
    if (t) icons.push(h('span', { key: `n${icons.length}`, class: cx('pr-need', t.mark && `th-m-${t.mark}`), title: part, html: thoughtHtml(t) }));
    else words.push(part);
  }
  return [icons.length ? h('div', { class: 'pr-needs' }, icons) : null, words.length ? h('div', { class: 'pr-sub' }, words.join(' · ')) : null];
}

/** Cuánto dura el temblor rojo de la mira (s). */
const CROSS_NO_S = 0.5;
/** Cuánto dura el cartel GRANDE de un paso nuevo antes de volar a la esquina (s; guide.css `tc-hero`). */
const TUT_HERO_S = 3.2;

export class Hud {
  readonly el: HTMLElement;
  private time = 0;
  private nextId = 1;
  /** Carril único de avisos (cola con prioridad). */
  private readonly lane = new ToastLane();
  private feed: FeedEntry[] = [];
  /** Hasta cuándo está congelado el carril por un «momento» de cámara (`holdToasts`). */
  private holdUntil = -1;
  /** ¿Había un panel abierto en el último fotograma? (con panel, un solo aviso a la vista) */
  private panelOpen = false;
  /** Lo terminado en una estación, en grande (salta a la vista unos segundos). */
  private reveal: { id: number; itemId: string | null; name: string; where: string; born: number } | null = null;
  /** Necesidades: valor de la última lectura y hasta cuándo se ve el medidor tras un cambio. */
  private needPrev: Record<string, number> = {};
  private needShowUntil: Record<string, number> = {};
  private banners: Banner[] = [];
  private prompt: PromptInfo | null = null;
  private hotbarFlash = { key: '', born: -10 };
  private prevHealth: number | null = null;
  private flash = 0;
  private fps = 60;
  private slowAt = -1;
  private conds: PlayerCondition[] = [];
  private healthRate = 0;
  private warmthTarget = 50;
  private eventBorn = new Map<number, number>();
  /** Cuándo apareció cada encargo (su ficha late al principio). */
  private questBorn = new Map<number, number>();
  /** Opacidades suavizadas de la viñeta de daño y de la escarcha. */
  private fxDamage = 0;
  private fxFrost = 0;
  /** Consejo que se ve en pantalla (null si no hay ninguno). */
  private tutShown: TutorialStep | null = null;
  /** Paso cuyo «¡Hecho!» se está animando (o se animó) y desde cuándo. */
  private tutDoneId: string | null = null;
  private tutDoneAt = -10;
  /** Desde cuándo se ve el consejo actual (al rato se encoge a una chapita). */
  private tutShownAt = 0;
  /** Se llama al pulsar el botón de descartar el tutorial. */
  onDismissTutorial: () => void = () => {};
  /** Aviso del suceso que acaba de empezar (su texto del diario se le pega como detalle). */
  private pendingEvent: { toastId: number; at: number } | null = null;
  /** Región vista (para el gran rótulo al entrar en una nueva). */
  private lastRegion: string | null = null;
  /** El juego espera un clic para capturar el ratón (icono de ratón en el centro). */
  private awaitingClick = false;
  /**
   * Hay un menú a pantalla completa (portada, pausa, muerte, intro) o la llegada: los avisos que no
   * son de peligro esperan sin caducar y sin verse (no salen encima de la postal de pausa).
   */
  private menuHold = false;

  constructor(
    layer: HTMLElement,
    private readonly ctx: GameContext,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    layer.appendChild(this.el);
    onQuestEvent(ctx.bus, (e) => this.questEvent(e));
  }

  /** Avisos a la vista ahora mismo (los que esperan en la cola no cuentan). */
  get toasts(): ToastEntry[] {
    return this.lane.visible;
  }

  /** Opciones del carril en este momento: cuántos caben y si está congelado. */
  private laneOpts(): LaneOpts {
    return { cap: this.panelOpen ? 1 : MAX_TOASTS, frozen: this.menuHold || this.time < this.holdUntil };
  }

  /**
   * Congela el carril de avisos durante un «momento» (una captura, un plano de cámara): lo que no
   * sea peligro espera sin caducar y sin verse, igual que lo recogido y los rótulos, y sale después.
   * Con 0 (o menos) se suelta ya.
   */
  holdToasts(seconds: number): void {
    if (!(seconds > 0)) {
      this.holdUntil = -1;
      return;
    }
    this.holdUntil = Math.max(this.holdUntil, this.time + seconds);
  }

  /** ¿Está congelado el carril por un momento? */
  get toastsHeld(): boolean {
    return this.time < this.holdUntil;
  }

  /** Encargos de la tripulación: ficha nueva que late y, al cumplirlo, rótulo con la recompensa. */
  questEvent(e: QuestEvent): void {
    if (e.kind === 'nuevo') {
      this.questBorn.set(e.questId, this.time);
      const npc = this.ctx.sim.state.npcs.find((n) => n.id === e.npcId);
      if (npc) this.pushHeadline(`Encargo de ${npc.name}`, 'info', 'star', `Encargo de ${npc.name}`);
      return;
    }
    if (e.kind === 'cumplido') {
      const reward = e.reward ?? [];
      const name = reward.map((r) => (ITEMS[r.id]?.category === 'plano' ? blueprintShort(itemName(r.id)) : `+${r.qty} ${itemName(r.id)}`)).join(' · ');
      this.banners.push({ kind: 'quest', title: '¡Encargo cumplido!', name, text: '', itemId: reward[0]?.id ?? null, born: this.time, ttl: 4.5 });
    }
  }

  /* ---------------- Entradas ---------------- */

  setPrompt(p: PromptInfo | null): void {
    this.prompt = p;
  }

  /**
   * Aviso breve: se ve un titular corto (`toastHeadline`) con icono y el texto completo queda en el
   * tooltip. Con `key`, sustituye al que siga en pantalla con esa clave (ver `pushToast`).
   */
  toast(text: string, kind: NotifyKind, key?: string): void {
    const t = text.trim();
    if (!t) return;
    const hl = toastHeadline(t) ?? { title: firstClause(t), glyph: null };
    this.pushHeadline(hl.title, kind, hl.glyph, t, key);
  }

  /**
   * Mensaje de la simulación (bus `notify`). Los de tipo info no salen como aviso (van al Diario),
   * el texto con que arranca un suceso se pega a su titular y el resto sale como titular corto.
   */
  notify(text: string, kind: NotifyKind): void {
    const t = text.trim();
    if (!t) return;
    const pe = this.pendingEvent;
    if (pe && pe.at === this.time) {
      this.pendingEvent = null;
      const ev = this.lane.find(pe.toastId);
      if (ev) {
        ev.detail = t;
        // Si el texto tiene un titular más concreto («¡Fuego en la cocina!»), manda ese.
        const hl = toastHeadline(t);
        if (hl?.glyph) ev.text = hl.title;
      }
      return;
    }
    // Un trabajo terminado salta a la vista en grande (no un aviso diminuto).
    const ready = kind === 'good' ? craftReady(t) : null;
    if (ready) {
      this.reveal = { id: this.nextId++, ...ready, born: this.time };
      this.ctx.bus.emit('sfx', { name: 'exito' });
      return;
    }
    if (kind === 'info') return;
    const hl = toastHeadline(t);
    if (!hl) return;
    this.pushHeadline(hl.title, kind, hl.glyph, t);
  }

  private pushHeadline(title: string, kind: NotifyKind, glyph: string | null, detail: string, key?: string): number {
    // Guardar desde el menú ya lo confirma el propio tablero: sin aviso repetido al volver al juego.
    if (this.menuHold && kind !== 'danger' && /^Partida guardada/.test(title)) return -1;
    const entry: Omit<ToastEntry, 'count'> = { id: this.nextId++, text: title, kind, born: this.time, ttl: TOAST_TTL[kind] ?? 5 };
    if (key) entry.key = key;
    if (glyph) entry.glyph = glyph;
    if (detail !== title) entry.detail = detail;
    // Su id en el carril (el de uno agrupado) o -1 si se ha descartado (la cola iba llena de cosas más graves).
    return this.lane.push(entry, this.time, this.laneOpts());
  }

  /** El juego espera un clic en la pantalla para capturar el ratón. */
  setAwaitingClick(on: boolean): void {
    this.awaitingClick = on;
  }

  /**
   * Lo recogido: «+1» seguidos van a la misma fila (el mismo objeto suma; otro distinto se añade a
   * la última fila si llega en menos de `FEED_GROUP` s), así una pesca con premio es una sola fila.
   */
  itemGained(id: string, qty: number): void {
    const now = this.time;
    const same = this.feed.find((f) => now - f.born < 2 && f.items.some((x) => x.item === id));
    if (same) {
      same.items.find((x) => x.item === id)!.qty += qty;
      same.born = now;
      return;
    }
    const last = this.feed[this.feed.length - 1];
    if (last && now - last.born < FEED_GROUP && last.items.length < FEED_ROW_MAX) {
      last.items.push({ item: id, qty });
      last.born = now;
      return;
    }
    this.feed.push({ id: this.nextId++, items: [{ item: id, qty }], born: now });
    while (this.feed.length > 4) this.feed.shift();
  }

  /** Filas de lo recogido (pruebas): objetos y cantidades. */
  get feedRows(): { item: string; qty: number }[][] {
    return this.feed.map((f) => f.items.map((x) => ({ ...x })));
  }

  unlocked(key: string, name: string): void {
    // Solo los nombres de lo nuevo (el detalle está en el Diario y en el modo construcción).
    const mods = MODULE_LIST.filter((m) => m.unlock === key).map((m) => m.name);
    const recs = RECIPE_LIST.filter((r) => r.unlock === key).map((r) => r.name);
    const parts: string[] = [...mods, ...recs].slice(0, 3);
    const item = Object.values(ITEMS).find((d) => d.unlocks === key);
    this.banners.push({ kind: 'unlock', title: '¡Plano aprendido!', name: blueprintShort(name), text: parts.join(' · '), itemId: item?.id ?? null, born: this.time, ttl: 6 });
  }

  newDay(day: number): void {
    const region = currentRegion(this.ctx.sim).name;
    this.banners.push({ kind: 'day', title: `Día ${day}`, name: region, text: '', itemId: null, born: this.time, ttl: 4 });
  }

  /** Empieza un suceso: su ficha «late» y sale un titular con su icono y su tono. */
  eventStarted(id: number, type?: string): void {
    this.eventBorn.set(id, this.time);
    if (!type) return;
    const title = EVENT_HEADLINE[type];
    if (!title) return;
    const toastId = this.pushHeadline(title, eventTone(type), EVENT_GLYPH[type] ?? null, title);
    // Su texto del diario llega en la misma llamada (events.begin): después ya no se le pega nada.
    const pe = { toastId, at: this.time };
    this.pendingEvent = pe;
    queueMicrotask(() => {
      if (this.pendingEvent === pe) this.pendingEvent = null;
    });
  }

  /** ¿Se ven los consejos? (el ajuste global y no haberlos ocultado en esta partida con la X o F1). */
  private tutorialActive(): boolean {
    return !!this.ctx.settings.tutorial && !this.ctx.sim.state.tutorial.dismissed;
  }

  /**
   * Se ha completado un paso del tutorial (`tutorialStep`). El «¡Hecho!» solo celebra el consejo que
   * está a la vista y solo si se ha completado él (o 'mover', que se da por hecho al llegar andando a
   * un mueble): un paso hecho por adelantado no lo marca y el consejo sigue en su sitio. Con los
   * consejos ocultos o desactivados no se enseña nada.
   */
  tutorialDone(): void {
    const s = this.tutShown;
    if (!s || this.tutDoneId === s.id || !this.tutorialActive()) return;
    if (!this.ctx.sim.state.tutorial.done.includes(s.id)) return;
    this.tutDoneId = s.id;
    this.tutDoneAt = this.time;
  }

  /** Quita los avisos en pantalla y en cola (al morir, por ejemplo). */
  clearToasts(): void {
    this.lane.clear();
  }

  reset(): void {
    this.feed = [];
    this.banners = [];
    this.prompt = null;
    this.prevHealth = null;
    this.flash = 0;
    this.eventBorn.clear();
    this.questBorn.clear();
    this.tutShown = null;
    this.tutDoneId = null;
    this.tutDoneAt = -10;
    this.slowAt = -1;
    this.lastRegion = null;
    this.pendingEvent = null;
    this.holdUntil = -1;
    this.reveal = null;
    this.needPrev = {};
    this.needShowUntil = {};
  }

  /* ---------------- Bucle ---------------- */

  update(dt: number, opts: { panelOpen: boolean; menuOpen: boolean; quiet?: boolean }): void {
    this.time += dt;
    if (dt > 0) this.fps += (1 / dt - this.fps) * Math.min(1, dt * 2);
    const now = this.time;
    // Con un menú delante (o durante un «momento»), los avisos que no son de peligro, lo recogido y
    // los rótulos esperan (no caducan ni se ven).
    this.menuHold = !!(opts.menuOpen || opts.quiet);
    this.panelOpen = opts.panelOpen;
    const lo = this.laneOpts();
    if (lo.frozen && dt > 0) {
      if (this.banners[0]) this.banners[0].born += dt;
      for (const f of this.feed) f.born += dt;
    }
    // Con un panel abierto, el rótulo de día o región taparía al gatito con el que se habla: si ya se
    // ha visto un momento se da por visto; si acaba de llegar, espera a que se cierre.
    const top = this.banners[0];
    if (opts.panelOpen && !lo.frozen && top?.kind === 'day') {
      if (now - top.born > 1) {
        this.banners.shift();
        if (this.banners[0]) this.banners[0].born = now;
      } else if (dt > 0) top.born += dt;
    }
    this.lane.update(dt, now, lo);
    this.feed = this.feed.filter((f) => now - f.born < 3.4);
    if (this.reveal) {
      if (lo.frozen && dt > 0) this.reveal.born += dt;
      if (now - this.reveal.born > REVEAL_TTL) this.reveal = null;
    }
    while (this.banners.length && now - this.banners[0]!.born > this.banners[0]!.ttl) {
      this.banners.shift();
      if (this.banners[0]) this.banners[0].born = now;
    }

    const sim = this.ctx.sim;
    const st = sim.state;
    const p = st.player;
    // Valores más caros: 5 veces por segundo.
    if (now - this.slowAt > 0.2 || this.slowAt < 0) {
      this.slowAt = now;
      try {
        // Región nueva: gran rótulo animado (como el del nuevo día).
        const region = currentRegion(sim);
        if (this.lastRegion !== null && this.lastRegion !== region.id && st.player.alive) {
          this.banners.push({ kind: 'day', title: region.name, name: '', text: '', itemId: null, born: this.time, ttl: 4 });
        }
        this.lastRegion = region.id;
        this.conds = playerConditions(sim).filter((c) => c.id !== 'durmiendo' && c.id !== 'inconsciente');
        this.healthRate = healthRatePerHour(sim);
        this.warmthTarget = warmthEnvironment(sim).target;
      } catch {
        this.conds = [];
      }
    }
    // Daño: destello si la salud cae de golpe.
    const hp = p.needs.health;
    if (this.prevHealth !== null && p.alive) {
      const drop = this.prevHealth - hp;
      if (drop > 0.6) this.flash = Math.min(1, this.flash + drop / 12);
    }
    this.prevHealth = hp;
    this.flash = Math.max(0, this.flash - dt * 1.4);
    // Efectos de pantalla: objetivo según el estado y suavizado exponencial.
    const n = p.needs;
    const low = Math.max(0, Math.min(1, (35 - n.health) / 35));
    const losing = p.alive && this.healthRate < -0.5 ? 0.22 + Math.min(0.25, -this.healthRate / 40) : 0;
    const pulse = low > 0.4 ? 0.12 * Math.sin(now * 4) : 0;
    const dmgTarget = p.alive ? Math.max(low * 0.75 + pulse, losing, this.flash) : 0;
    const frostTarget = p.alive ? Math.max(0, Math.min(1, (38 - n.warmth) / 38)) * 0.95 : 0;
    const k = 1 - Math.exp(-dt * 6);
    this.fxDamage += (dmgTarget - this.fxDamage) * (dmgTarget > this.fxDamage ? Math.max(k, 0.5) : k);
    this.fxFrost += (frostTarget - this.fxFrost) * (1 - Math.exp(-dt * 2));

    // Nombre del objeto de la barra rápida al cambiar de selección.
    const sel = p.inventory.slots[p.hotbar];
    const hk = `${p.hotbar}:${sel?.id ?? ''}`;
    if (hk !== this.hotbarFlash.key) this.hotbarFlash = { key: hk, born: now };

    // Clase del modo de juego (para que el modo construcción u otras capas puedan adaptar el HUD).
    const cls = `hud mode-${this.ctx.mode}${opts.panelOpen ? ' with-panel' : ''}`;
    if (this.el.className !== cls) this.el.className = cls;
    patch(this.el, opts.quiet ? [] : this.render(opts));
  }

  /* ---------------- Pintado ---------------- */

  private render(opts: { panelOpen: boolean; menuOpen: boolean }): VNode[] {
    const ctx = this.ctx;
    const mode = ctx.mode;
    const st = ctx.sim.state;
    const p = st.player;
    const playing = mode === 'play' || mode === 'build';
    const sleeping = !!p.sleeping && p.alive;
    const out: VNode[] = [];
    // Un «momento» de cámara (o un menú) congela el carril: lo recogido y los rótulos esperan ocultos.
    const held = this.laneOpts().frozen;
    if (playing && p.alive) {
      out.push(this.fx());
      // La capa de sueño va debajo del resto del HUD: reloj y necesidades siguen legibles.
      if (sleeping) out.push(this.sleep());
      // La tarjeta del tutorial va en la columna del reloj, DEBAJO de las chapitas urgentes
      // («¡Tormenta!», fondeo, «¡Elige rumbo!»): suelta, encima de ellas, las tapaba.
      if (!(mode === 'play' && !sleeping)) this.guideId = null;
      out.push(this.topLeft(mode === 'play' && !sleeping ? this.tutorial(opts.panelOpen) : null));
      // Con un panel abierto, el HUD se aparta: los medidores se van (el panel ya enseña lo suyo).
      out.push(this.needs(opts.panelOpen || sleeping));
      if (mode === 'play' && !sleeping) {
        // En el momento de recompensa la cámara enseña al gatito de frente: sin mira ni aviso encima.
        const reward = !!(this.ctx.player as { rewardActive?: boolean } | undefined)?.rewardActive;
        if (!opts.panelOpen && !reward) out.push(this.crosshair(), this.promptNode());
        if (this.awaitingClick && !opts.panelOpen && !opts.menuOpen) out.push(this.clickHint());
        if (!opts.panelOpen) out.push(this.hotbar());
        // Con un panel abierto, las fichas de sucesos y encargos se apartan: el panel ocupa su sitio.
        if (!opts.panelOpen) out.push(this.events());
      }
      if (!held) out.push(this.feedNode());
      if (!opts.panelOpen && !held) out.push(this.banner());
      if (!held && this.reveal) out.push(this.revealNode(opts.panelOpen));
    }
    if (ctx.settings.showFps) out.push(h('div', { key: 'fps', class: 'hud-fps' }, `${Math.round(this.fps)} FPS`));
    if (opts.panelOpen && playing && p.alive) {
      // Panel acoplado a la derecha: rótulos y avisos, en una columna bajo el reloj (el 40 % izquierdo).
      out.push(h('div', { key: 'side', class: 'hud-side' }, held || this.banners[0]?.kind === 'day' ? null : this.banner(), this.toastsNode(true)));
    } else out.push(this.toastsNode(opts.panelOpen));
    return out;
  }

  private fx(): VNode {
    return h(
      'div',
      { key: 'fx', class: 'hud-fx' },
      h('div', { class: 'fx-damage', style: { opacity: this.fxDamage.toFixed(3) } }),
      h('div', { class: 'fx-frost', style: { opacity: this.fxFrost.toFixed(3) } }),
    );
  }

  /**
   * Arriba a la izquierda: medallón con sol/luna (día en una chapita), la hora, el clima como icono
   * (temperatura solo si aprieta el frío o el calor) y un dial del avance por la región; debajo, solo
   * lo urgente (tormenta, fondeo, rumbo por elegir) en chapitas cortas. El detalle, en los tooltips.
   */
  private topLeft(tutorial: VNode | null): VNode {
    const sim = this.ctx.sim;
    const st = sim.state;
    const w = st.weather;
    const v = st.voyage;
    const region = currentRegion(sim);
    const night = isNight(st.time);
    const prog = Math.max(0, Math.min(1, v.regionLength > 0 ? v.regionDistance / v.regionLength : 0));
    const baro = barometer(sim);
    const stormSoon = baro.trend === 'baja' && baro.next === 'tormenta';
    const anchored = isAnchored(sim);
    const needRoute = !!v.nextChoices && v.nextChoices.length > 1 && !v.chosenNext;
    const fast = !!st.player.sleeping;
    const day = dayOf(st.time);
    const temp = Math.round(w.temperature);
    const harsh = temp <= 6 ? 'cold' : temp >= 34 ? 'hot' : null;
    const miles = num(milesToRegionEnd(sim), 0);
    const rankIdx = Math.max(0, Math.min(RANKS.length - 1, st.progress?.rank ?? 0));
    const C = 2 * Math.PI * 9;
    return h(
      'div',
      { key: 'tl', class: 'hud-tl' },
      h(
        'div',
        { class: 'tl-clock', title: `Día ${day} · ${clockText(st.time)}` },
        h('span', { class: 'tl-sun' }, gl(night ? 'moon' : 'sun', cx('gl', night ? 'moon' : 'sunny')), h('span', { class: 'tl-day' }, String(day))),
        h('span', { class: 'time' }, clockText(st.time)),
        fast ? h('span', { class: 'fast' }, '×14') : null,
        h('span', { class: cx('tl-wx', harsh), title: `${weatherName(w.kind)} · ${temp} °C${baro.radar ? ' · Radar en marcha' : ''}` }, gl(night && w.kind === 'despejado' ? 'star' : (WEATHER_GLYPH[w.kind] ?? 'cloud')), harsh ? h('span', { class: 'tl-temp' }, `${temp}°`) : null),
        h(
          'span',
          { class: 'tl-dial', title: `${region.name} · ${miles} mi hasta la siguiente` },
          h(
            'svg',
            { viewBox: '0 0 24 24' },
            h('circle', { cx: 12, cy: 12, r: 9, class: 'bg' }),
            h('circle', { cx: 12, cy: 12, r: 9, class: 'fg', 'stroke-dasharray': C.toFixed(1), 'stroke-dashoffset': ((1 - prog) * C).toFixed(1) }),
          ),
          gl('compass'),
        ),
        // Insignia del rango de la ciudad (la ficha completa está en la pestaña Barco).
        rankIdx > 0 ? h('span', { class: 'tl-rank', title: `${RANKS[rankIdx]?.name ?? ''}` }, rankBadge(rankIdx, 'rk-hud')) : null,
      ),
      stormSoon ? h('div', { class: 'tl-chip danger', title: baro.text }, gl('storm'), '¡Tormenta!') : null,
      anchored ? h('div', { class: 'tl-chip', title: `Fondeados${v.anchorReason ? `: ${v.anchorReason}` : ''}` }, gl('anchor'), duration((v.anchoredUntil ?? st.time) - st.time)) : null,
      needRoute ? h('div', { class: 'tl-chip warn', title: 'Elige rumbo en el timón del puente' }, gl('helm'), '¡Elige rumbo!') : null,
      tutorial,
    );
  }

  /** Icono de ratón con un pulso: hace falta un clic para controlar la cámara. */
  private clickHint(): VNode {
    return h(
      'div',
      { key: 'click', class: 'hud-click', title: 'Haz clic para controlar la cámara' },
      h(
        'svg',
        { class: 'mouse', viewBox: '0 0 24 32' },
        h('rect', { x: 2.5, y: 2.5, width: 19, height: 27, rx: 9.5, class: 'body' }),
        h('path', { d: 'M12 2.5v10M2.5 12.5h19', class: 'line' }),
        h('path', { d: 'M12 2.5A9.5 9.5 0 0 0 2.5 12v.5H12z', class: 'btn' }),
      ),
      h('span', { class: 'hud-click-word' }, 'Clic'),
    );
  }

  /**
   * ¿Se ve el medidor de una necesidad? Lleno y quieto, no: sale al bajar de `NEED_SHOW_BELOW` y,
   * unos segundos, tras un cambio brusco (comer, beber, un golpe), para ver cómo sube o baja.
   */
  needVisible(k: string, val: number): boolean {
    const prev = this.needPrev[k];
    this.needPrev[k] = val;
    if (prev !== undefined && Math.abs(val - prev) >= 1.5) this.needShowUntil[k] = this.time + NEED_SHOW_AFTER_CHANGE;
    return val < NEED_SHOW_BELOW || this.time < (this.needShowUntil[k] ?? -1);
  }

  private needs(away = false): VNode {
    const p = this.ctx.sim.state.player;
    const n = p.needs as unknown as Record<string, number>;
    const rows = NEEDS.map((d) => {
      const val = Math.max(0, Math.min(100, n[d.k] ?? 0));
      const crit = val < d.crit;
      const low = val < d.low;
      // La burbuja de sed, hambre o cansancio hace latir su medidor (y lo saca a la vista).
      const react = this.reacting(d.k);
      const shown = (this.needVisible(d.k, val) || react !== null) && !away;
      let trend: string | null = null;
      if (d.k === 'health') trend = this.healthRate > 0.3 && val < 99.5 ? 'up' : this.healthRate < -0.3 ? 'down' : null;
      if (d.k === 'warmth') trend = this.warmthTarget > val + 4 ? 'up' : this.warmthTarget < val - 4 ? 'down' : null;
      return h(
        'div',
        // `--v` llena el anillo del medidor redondo (theme.css). Sin cifras: el valor, en el tooltip.
        // Lleno y quieto se esconde (`gone`); bajo, el icono tiembla; crítico, late en rojo.
        { key: react !== null ? `${d.k}-r${react}` : d.k, class: cx('need', `n-${d.k}`, low && 'low', crit && 'crit', !shown && 'gone', react !== null && 'th-react'), title: `${d.label}: ${Math.round(val)} %`, style: { '--v': val.toFixed(1) } },
        gl(d.glyph, 'gl need-ico'),
        h('div', { class: 'need-bar' }, h('i', { style: { width: `${val.toFixed(1)}%` } })),
        trend && shown ? h('span', { class: cx('need-trend', trend) }, trend === 'up' ? '▲' : '▼') : null,
      );
    });
    // Estados: iconos con tooltip; solo los peligros llevan palabra. Los que ya dice un medidor bajo
    // («Hambriento», «Sediento», «Frío», «Agotado») y los informativos («A cubierto») no salen.
    const list = this.conds
      .filter((c) => !COND_HIDDEN.has(c.id) && c.kind !== 'info')
      .slice(0, 4)
      .map((c) => h('span', { key: c.id, class: cx('cond', `cond-${c.kind}`, c.kind !== 'danger' && 'cond-ico'), title: c.label }, gl(COND_GLYPH[c.id] ?? 'info'), c.kind === 'danger' ? h('span', null, c.label) : null));
    // Con el inventario lleno, lo que se consiga cae en cajas a los pies: conviene saberlo.
    const bagNo = this.reacting('bag');
    if (p.inventory.slots.every((sl) => !!sl)) list.push(h('span', { key: bagNo !== null ? `lleno-r${bagNo}` : 'lleno', class: cx('cond cond-warn cond-ico', bagNo !== null && 'th-react-bag'), title: 'Inventario lleno: lo que consigas irá a una caja a tus pies' }, gl('bag')));
    return h('div', { key: 'needs', class: cx('hud-needs', away && 'away') }, list.length && !away ? h('div', { class: 'conds' }, list) : null, h('div', { class: 'need-list' }, rows));
  }

  private reactSeen = 0;
  private reactAt = -Infinity;
  private reactOn: string | null = null;

  /** Reacción viva a la última burbuja si es de tipo `kind` (su número, para remontar y animar), o null. */
  private reacting(kind: string): number | null {
    if (reactCount !== this.reactSeen) {
      this.reactSeen = reactCount;
      this.reactAt = this.time;
      this.reactOn = reactKind;
      // El medidor que late se queda a la vista un rato aunque esté alto.
      if (reactKind === 'thirst' || reactKind === 'hunger' || reactKind === 'energy') this.needShowUntil[reactKind] = this.time + NEED_SHOW_AFTER_CHANGE;
    }
    return this.reactOn === kind && this.time - this.reactAt < REACT_S ? this.reactSeen : null;
  }

  private crossNoSeen = 0;
  private crossNoAt = -Infinity;

  /**
   * Mira. En tercera persona: con una herramienta en la mano, un aro de 17 px con borde oscuro; sin
   * herramienta, un punto discreto. En primera, el punto de siempre (aro al enfocar). «Demasiado
   * lejos» la hace temblar en rojo un momento (`shakeCrosshair`).
   */
  private crosshair(): VNode {
    const has = !!this.prompt && !this.prompt.disabled;
    if (crossNoCount !== this.crossNoSeen) {
      this.crossNoSeen = crossNoCount;
      this.crossNoAt = this.time;
    }
    const no = this.time - this.crossNoAt < CROSS_NO_S;
    const third = (this.ctx.player as { perspective?: string } | undefined)?.perspective === 'third';
    const p = this.ctx.sim.state.player;
    const sel = p.inventory.slots[p.hotbar];
    const tool = !!sel && !!ITEMS[sel.id]?.tool;
    // Con clave por temblor: cada «Demasiado lejos» vuelve a montar la mira y la animación empieza de cero.
    return h('div', { key: no ? `xh-no${this.crossNoSeen}` : 'xh', class: cx('hud-cross', has && 'focus', third && 'third', third && tool && 'tool', no && 'no') }, h('i'));
  }

  /**
   * ¿El aviso es de una acción apuntada al agua (caña, gancho, cubo)? Entonces el punto de acción
   * (corcho, resto) queda bajo el retículo y el aviso baja al tercio inferior, sobre la barra rápida.
   */
  promptAimed(): boolean {
    try {
      const ts = this.ctx.interaction?.toolState;
      if (ts && (ts.fishing !== 'idle' || ts.hook !== 'idle')) return true;
    } catch {
      /* sin herramientas (pruebas) */
    }
    const pr = this.prompt;
    if (!pr || pr.key !== 'Clic') return false;
    const p = this.ctx.sim.state.player;
    const sel = p.inventory.slots[p.hotbar];
    const tool = sel ? ITEMS[sel.id]?.tool : undefined;
    return tool === 'gancho' || tool === 'cana' || tool === 'cubo';
  }

  /**
   * Con un gatito en la mira, el aviso va bajo sus patas: bajo la mira le taparía la cara. Undefined:
   * el sitio de siempre (hud.css).
   */
  private promptTop(): string | undefined {
    const hl = this.ctx.highlight;
    const cam = this.ctx.player?.camera;
    if (hl?.kind !== 'npc' || !cam || this.promptAimed()) return undefined;
    const n = this.ctx.sim.state.npcs.find((o) => o.id === hl.id);
    const y = n ? screenY(cam, n.pos) : null;
    if (y === null || !Number.isFinite(y)) return undefined;
    // Ni por encima del sitio de siempre ni sobre la barra rápida.
    return `clamp(calc(50% + 30px), calc(${(y * 100).toFixed(1)}% + 10px), calc(100% - 220px))`;
  }

  private promptNode(): VNode {
    const p = this.prompt;
    if (!p || (!p.text && !p.key)) return h('div', { key: 'pr', class: 'hud-prompt hidden' });
    const prog = p.progress;
    // "Mantén E" → texto "Mantén" + tecla "E" (el anillo de progreso rodea solo la tecla).
    const m = /^(Mantén|Pulsa|Mantener)\s+(.+)$/i.exec(p.key);
    const hold = m ? m[1]! : null;
    const cap = m ? m[2]! : p.key;
    const short = cap.length <= 3;
    const ring =
      prog !== undefined && short
        ? h(
            'svg',
            { class: 'pr-ring', viewBox: '0 0 40 40' },
            h('circle', { cx: 20, cy: 20, r: 17, class: 'bg' }),
            h('circle', { cx: 20, cy: 20, r: 17, class: 'fg', 'stroke-dasharray': '106.8', 'stroke-dashoffset': ((1 - Math.max(0, Math.min(1, prog))) * 106.8).toFixed(1) }),
          )
        : null;
    return h(
      'div',
      { key: 'pr', class: cx('hud-prompt', p.disabled && 'disabled', this.promptAimed() && 'aim'), style: { top: this.promptTop() } },
      h(
        'div',
        { class: 'pr-main' },
        hold ? h('span', { class: 'pr-hold' }, hold) : null,
        cap ? h('span', { class: cx('pr-key', ring && 'ringed') }, ring, kbd(cap)) : null,
        h('span', { class: 'pr-text' }, p.text),
      ),
      prog !== undefined && !short ? h('div', { class: 'pr-bar' }, h('i', { style: { width: `${Math.round(Math.max(0, Math.min(1, prog)) * 100)}%` } })) : null,
      ...promptSubNodes(p.sub),
      p.alt ? h('div', { class: cx('pr-alt', p.alt.disabled && 'disabled') }, kbd(p.alt.key), h('span', null, p.alt.text)) : null,
    );
  }

  private hotbar(): VNode {
    const p = this.ctx.sim.state.player;
    const slots = p.inventory.slots.slice(0, 8);
    const sel = p.inventory.slots[p.hotbar];
    const age = this.time - this.hotbarFlash.born;
    // La ranura que pide el paso del tutorial late con su tecla (guide.css).
    const guide = guideSlot(p.inventory.slots, this.guideId);
    // Una sola pista con la herramienta en la mano: el rótulo («Gancho de rescate») calla si ya hay
    // un aviso de acción («Clic Lanzar · 8 m») o si es lo que pide la tarjeta del tutorial.
    // Mientras entra el cartel grande de un paso nuevo, tampoco: lo que se lee es el paso.
    const quietName = !!this.prompt || (p.hotbar === guide && guide >= 0) || this.time - this.heroAt < TUT_HERO_S;
    // Mochila llena (burbuja de la mochila tachada): la barra tiembla un momento.
    const bagShake = this.reacting('bag');
    return h(
      'div',
      { key: bagShake !== null ? `hb-r${bagShake}` : 'hb', class: cx('hud-hotbar', bagShake !== null && 'th-react-bag') },
      h('div', { class: cx('hb-name', age < 2.2 && sel && !quietName && 'show') }, sel ? itemName(sel.id) : ''),
      h(
        'div',
        { class: 'hb-row' },
        slots.map((s, i) =>
          h(
            'div',
            { key: i, class: cx('slot', 'hb-slot', i === p.hotbar && 'sel', !s && 'empty', i === guide && 'guide') },
            h('span', { class: 'hk' }, String(i + 1)),
            s ? icon(s.id) : null,
            // Con clave por cantidad: al cambiar, la cifra se monta de nuevo y hace «pop» (theme.css).
            s && s.qty > 1 ? h('span', { key: `q${s.qty}`, class: 'qty th-pop' }, String(s.qty)) : null,
          ),
        ),
        h('div', { class: 'hb-sep' }),
        h(
          'div',
          { key: 'cloth', class: cx('slot', 'hb-slot', 'hb-cloth', !p.clothing && 'empty'), title: p.clothing ? itemName(p.clothing) : 'Sin abrigo' },
          p.clothing ? icon(p.clothing) : gl('shirt', 'gl ph'),
        ),
      ),
    );
  }

  /**
   * Sucesos en curso (arriba a la derecha): fichas con icono dentro de un anillo que se vacía con el
   * tiempo, nombre corto y minutos restantes. Objetivos y pistas, en el tooltip (y en el Diario).
   */
  private events(): VNode {
    const sim = this.ctx.sim;
    const now = sim.state.time;
    const evs = sortedEvents(sim.state.events.active);
    const shown = evs.slice(0, 3);
    const C = 2 * Math.PI * 15;
    return h(
      'div',
      { key: 'ev', class: 'hud-events' },
      shown.map((ev) => {
        const tone = eventTone(ev.type);
        const born = this.eventBorn.get(ev.id);
        const fresh = born !== undefined && this.time - born < 2.5;
        const hint = ev.choices.length ? (ev.type === 'mercante' ? 'Comercia desde el timón del puente' : ev.type === 'naufragos' ? 'Ve a la borda con el gancho (o fondea desde el timón)' : 'Decide en el timón del puente') : null;
        const span = ev.endsAt !== null ? Math.max(1, ev.endsAt - ev.startedAt) : 0;
        const frac = ev.endsAt !== null ? Math.max(0, Math.min(1, (ev.endsAt - now) / span)) : 1;
        const objs = ev.objectives;
        const done = objs.filter((o) => o.done).length;
        const tip = [`${ev.title} · ${eventStatusText(sim, ev)}`, ...objs.map((o) => `${o.done ? '✓' : '•'} ${o.text}`), hint ?? ''].filter(Boolean).join('\n');
        const words = ev.title.split(/\s+/);
        const name = words.length > 4 ? words.slice(0, 3).join(' ') : ev.title;
        return h(
          'div',
          { key: ev.id, class: cx('ev-chip', `tone-${tone}`, fresh && 'fresh'), title: tip },
          h(
            'span',
            { class: 'ev-ring' },
            h(
              'svg',
              { viewBox: '0 0 36 36' },
              h('circle', { cx: 18, cy: 18, r: 15, class: 'bg' }),
              h('circle', { cx: 18, cy: 18, r: 15, class: 'fg', 'stroke-dasharray': C.toFixed(1), 'stroke-dashoffset': ((1 - frac) * C).toFixed(1) }),
            ),
            gl(EVENT_GLYPH[ev.type] ?? 'alert', 'gl ev-ico'),
          ),
          h('b', null, name),
          objs.length > 1 ? h('span', { class: 'ev-objn' }, `${done}/${objs.length}`) : null,
          ev.endsAt !== null ? h('span', { class: 'ev-left' }, shortLeft(ev.endsAt - now)) : null,
        );
      }),
      evs.length > 3 ? h('div', { key: 'more', class: 'ev-more', title: 'Más sucesos en el Diario (J)' }, `+${evs.length - 3}`) : null,
      this.questChips(),
    );
  }

  /**
   * Encargos de la tripulación: ficha pequeña como las de sucesos, con el objeto (o la acción) en
   * un anillo que se vacía con el plazo, «1/3», la inicial de quien lo pide y el tiempo que queda.
   * Lista para entregar: brilla en verde. El detalle (frase, recompensa), en el tooltip.
   */
  private questChips(): VNode[] {
    let list: QuestView[] = [];
    try {
      list = this.ctx.sim.quests();
    } catch {
      list = [];
    }
    const C = 2 * Math.PI * 15;
    return list.slice(0, 2).map((q) => {
      const born = this.questBorn.get(q.id);
      const fresh = born !== undefined && this.time - born < 2.5;
      const urgent = q.left < 120 && !q.ready;
      const reward = q.reward.map((r) => `${r.qty > 1 ? `${r.qty}× ` : ''}${itemName(r.id)}`).join(', ');
      const how = q.action ? 'Se cumple solo al hacerlo' : q.ready ? `Entrégaselo a ${q.npcName}` : 'Entrega en su ficha';
      const tip = `${q.npcName}: «${q.say}»\n${q.label} · ${q.have}/${q.qty}\nRecompensa: ${reward}\n${how}`;
      return h(
        'div',
        { key: `q${q.id}`, class: cx('ev-chip', 'q-chip', q.ready ? 'tone-good' : urgent ? 'tone-warn' : 'tone-quest', q.ready && 'ready', fresh && 'fresh'), title: tip },
        h(
          'span',
          { class: 'ev-ring' },
          h(
            'svg',
            { viewBox: '0 0 36 36' },
            h('circle', { cx: 18, cy: 18, r: 15, class: 'bg' }),
            h('circle', { cx: 18, cy: 18, r: 15, class: 'fg', 'stroke-dasharray': C.toFixed(1), 'stroke-dashoffset': ((1 - q.frac) * C).toFixed(1) }),
          ),
          q.item ? icon(q.item, 'ico q-ico') : gl(q.action ? QUEST_ACTION_GLYPH[q.action] : 'star', 'gl ev-ico'),
        ),
        h('b', { key: `n${q.have}`, class: cx('q-n', 'th-pop') }, q.ready ? gl('check') : `${q.have}/${q.qty}`),
        h('span', { class: 'q-who', title: q.npcName }, q.npcName.slice(0, 1)),
        h('span', { class: 'ev-left' }, shortLeft(q.left)),
      );
    });
  }

  /** Paso que la guía enseña ahora (tarjeta, marcador 3D y ranura que late), o null. */
  get guideStep(): string | null {
    return this.guideId;
  }

  private guideId: string | null = null;

  /**
   * Tarjeta de OBJETIVO del tutorial: cinta «Tutorial 2/8», icono grande, verbo + objeto y teclas
   * dibujadas que laten. Al completar el paso a la vista sale un sello con la palomita (el sonido lo
   * pone Audio con `tutorialStep`) y la tarjeta se va animada antes de que entre la siguiente (cada
   * paso tiene su clave: la nueva entra con su animación).
   */
  private tutorial(panelOpen: boolean): VNode {
    const ctx = this.ctx;
    this.guideId = null;
    // Ocultos (X o F1) o desactivados en Ajustes: nada, ni un «¡Hecho!» de un consejo que no se ve.
    if (!this.tutorialActive()) {
      this.tutShown = null;
      return h('div', { key: 'tut', class: 'hud-tut hidden' });
    }
    let step: TutorialStep | null = null;
    try {
      step = currentTutorial(ctx.sim);
    } catch {
      step = null;
    }
    const s = this.tutShown;
    const age = this.time - this.tutDoneAt;
    if (s && this.tutDoneId === s.id && age < TUT_DONE_S && step?.id !== s.id) {
      // Sello del consejo a la vista que se acaba de completar; luego la tarjeta sale.
      return this.tutCard(s.id, s, panelOpen, age < TUT_OUT_S ? 'done' : 'done out');
    }
    // Un paso que vuelve a estar pendiente («Repetir tutorial») se puede volver a sellar.
    if (step && step.id === this.tutDoneId) this.tutDoneId = null;
    // Partida nueva: Marina viene a recibirte. Primero se habla con ella (E).
    let welcome = false;
    try {
      welcome = ctx.sim.tutorialCallout()?.step === 'bienvenida' && (!step || step.id === 'mover');
    } catch {
      welcome = false;
    }
    // Durante un suceso o un peligro, el consejo calla (no se insiste con «Rescatar restos» en plena
    // tormenta): vuelve cuando pasa. Una necesidad de verdad baja (`warn`) sí se avisa.
    if (step && !step.warn && this.tutorialQuiet()) {
      this.tutShown = null;
      return h('div', { key: 'tut', class: 'hud-tut hidden' });
    }
    if (step && step.id !== this.tutShown?.id) this.tutShownAt = this.time;
    this.tutShown = step;
    if (welcome) {
      // La tarjeta a la vista es la de Marina, no «Muévete»: andar 5 m no sella una tarjeta que no se vio.
      this.tutShown = null;
      this.guideId = 'bienvenida';
      return this.tutCard('bienvenida', null, panelOpen, this.heroState('bienvenida', panelOpen));
    }
    if (!step) return h('div', { key: 'tut', class: 'hud-tut hidden' });
    this.guideId = step.id;
    return this.tutCard(step.id, step, panelOpen, this.heroState(step.id, panelOpen));
  }

  private heroId: string | null = null;
  private heroAt = -Infinity;

  /**
   * PASO NUEVO = MOMENTO: la primera vez que sale un paso, la tarjeta entra unos 2,5 s como cartel
   * GRANDE en el centro-arriba y luego se encoge y vuela a su sitio de la esquina (guide.css,
   * `tc-hero`). Un paso que vuelve tras una pausa (pescando, un suceso) ya no repite el cartel.
   */
  private heroState(id: string, panelOpen: boolean): string {
    // Con un panel abierto la tarjeta está oculta: el cartel espera a que se cierre.
    if (panelOpen) return '';
    if (id !== this.heroId) {
      this.heroId = id;
      this.heroAt = this.time;
    }
    return this.time - this.heroAt < TUT_HERO_S ? 'hero' : '';
  }

  /** Última tarjeta de «beber» a la vista: el sello la conserva (beberse la última botella no la cambia). */
  private beberShown: (typeof TUT_CARD)[string] | null = null;

  private tutCard(id: string, step: TutorialStep | null, panelOpen: boolean, state: string): VNode {
    let c = TUT_CARD[id] ?? { verb: step?.title ?? '', glyph: 'star', keys: [] };
    if (id === 'beber') {
      if (done_(state) && this.beberShown) c = this.beberShown;
      else c = this.beberShown = beberCard(this.ctx.sim.state.player.inventory.slots);
    }
    // Con tu pieza en el banco o tu plato en el fogón, la tarjeta pide el gesto que falta.
    if (step?.phase === 'martillar') c = { verb: 'Martilla la caña', item: 'cana', keys: [['E'], ['Clic']] };
    else if (step?.phase === 'voltear') c = { verb: 'Dale la vuelta', glyph: 'pot', keys: [['E'], ['Clic']] };
    // La cinta nunca cuenta hacia atrás: pasos de la cinta ya hechos + 1 (tutorial.ts).
    const chapter = tutorialChapterFor(this.ctx.sim, id === 'bienvenida' ? 'mover' : id);
    // Las teclas laten al aparecer; pasado medio minuto se calman (la tarjeta sigue a la vista).
    const calm = !done_(state) && this.time - this.tutShownAt > 30;
    const done = done_(state);
    return h(
      'div',
      {
        key: `tut-${id}`,
        class: cx('tut-card', panelOpen && 'under', step?.warn && 'warn', calm && 'calm', state),
        title: step ? `${step.text}\n(F1 oculta los consejos)` : 'Marina viene a recibirte',
        'data-step': id,
        // El cartel grande se centra con `50vw`, que el zoom de la capa (UI.ts: 0,77 a 800×600, 1,31 a
        // 1920×1080) también escala: guide.css lo divide por este factor para que quede en el centro.
        style: { '--tc-zoom': String(parseFloat(this.el.parentElement?.style.getPropertyValue('zoom') ?? '') || 1) },
      },
      h('div', { class: 'tc-ribbon' }, h('span', null, 'Tutorial'), chapter ? h('b', null, `${chapter.n}/${chapter.total}`) : null),
      h(
        'div',
        { class: 'tc-body' },
        h('div', { class: 'tc-icon' }, c.item ? icon(c.item) : gl(step?.warn ? 'alert' : (c.glyph ?? 'star'))),
        h(
          'div',
          { class: 'tc-main' },
          h('div', { class: 'tc-verb' }, c.verb),
          h(
            'div',
            { class: 'tc-keys' },
            c.keys.map(([k, cap], i) => h('span', { key: i, class: 'tc-key', style: { animationDelay: `${(i * 0.18).toFixed(2)}s` } }, kbd(k), cap ? h('i', null, cap) : null)),
          ),
        ),
      ),
      done ? h('div', { class: 'tc-stamp' }, gl('check')) : null,
      done
        ? null
        : h(
            'button',
            {
              class: 'tut-x interactive',
              type: 'button',
              title: 'Ocultar los consejos (F1)',
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                this.onDismissTutorial();
              },
            },
            gl('close'),
          ),
    );
  }

  /**
   * ¿Debe callar el consejo? Con cualquier suceso en marcha (tormenta, fuego, avistamiento,
   * mercante…), con un peligro en el carril o con un «momento» de cámara. Al despertar calla la
   * propia guía (`currentTutorial`, unos instantes).
   */
  tutorialQuiet(): boolean {
    if (this.time < this.holdUntil) return true;
    // Pescando o con el gancho en el agua, la guía calla: el jugador está a lo suyo.
    try {
      const ts = this.ctx.interaction?.toolState;
      if (ts && (ts.fishing !== 'idle' || ts.hook !== 'idle')) return true;
    } catch {
      /* sin herramientas (pruebas) */
    }
    if (this.lane.visible.some((t) => t.kind === 'danger')) return true;
    // Con un suceso de peligro o aviso en marcha, la guía calla hasta que termina. Con uno amable
    // (mercante, banco de peces…) solo calla su primera media hora: tiene su aviso y su chapita,
    // pero no debe dejar sin guía a quien empieza si dura horas.
    const st = this.ctx.sim.state;
    return (st.events?.active ?? []).some((e) => {
      const tone = eventTone(e.type);
      return tone === 'danger' || tone === 'warn' || st.time - e.startedAt < 30;
    });
  }

  private sleep(): VNode {
    const st = this.ctx.sim.state;
    const s = st.player.sleeping!;
    const fainted = s.until !== null && st.time < s.until;
    const e = st.player.needs.energy;
    return h(
      'div',
      { key: 'sleep', class: 'hud-sleep' },
      h(
        'div',
        { class: 'sl-box' },
        gl('moon', 'gl sl-moon'),
        h('div', { class: 'sl-title' }, fainted ? 'Desmayado…' : 'Durmiendo…'),
        h('div', { class: 'sl-clock' }, `Día ${dayOf(st.time)} · ${clockText(st.time)}`),
        h('div', { class: 'sl-energy' }, gl('energy'), h('div', { class: 'need-bar' }, h('i', { style: { width: `${e.toFixed(1)}%` } })), h('span', null, `${Math.round(e)} %`)),
        // Desmayado: sin frase, la burbujita del rayo con el reloj («espera, recuperando fuerzas»).
        h('div', { class: 'sl-hint', title: fainted ? 'Recuperando fuerzas…' : undefined }, fainted ? h('span', { class: 'th-mini th-m-espera', html: thoughtHtml(thoughtFor('agotado')) }) : [kbd('E'), ' despertar']),
      ),
    );
  }

  /** Lo terminado en grande: destello, el dibujo que salta, «¡Caña de pescar!» y dónde espera. */
  private revealNode(side: boolean): VNode {
    const r = this.reveal!;
    const age = this.time - r.born;
    return h(
      'div',
      { key: `rv${r.id}`, class: cx('hud-reveal', side && 'side', age > REVEAL_TTL - 0.45 && 'out'), role: 'status' },
      h('i', { class: 'rv-burst', 'aria-hidden': 'true' }),
      r.itemId ? icon(r.itemId, 'ico rv-ico') : gl('star', 'gl rv-ico'),
      h('div', { class: 'rv-name' }, `¡${r.name}!`),
      r.where ? h('div', { class: 'rv-where' }, r.where) : null,
    );
  }

  /** Lo terminado que se ve en grande ahora (pruebas). */
  get revealing(): { itemId: string | null; name: string; where: string } | null {
    return this.reveal ? { itemId: this.reveal.itemId, name: this.reveal.name, where: this.reveal.where } : null;
  }

  private feedNode(): VNode {
    return h(
      'div',
      { key: 'feed', class: 'hud-feed' },
      this.feed.map((f) => {
        const age = this.time - f.born;
        const out = age > 2.8;
        if (f.items.length === 1) {
          const x = f.items[0]!;
          return h('div', { key: f.id, class: cx('feed-row', out && 'out') }, icon(x.item, 'ico ico-sm'), h('b', { key: `q${x.qty}`, class: 'th-pop' }, `+${x.qty}`), h('span', null, itemName(x.item)));
        }
        // Varios objetos seguidos: una fila de iconos con su «+N» (los nombres, en el tooltip).
        return h(
          'div',
          { key: f.id, class: cx('feed-row', 'multi', out && 'out'), title: f.items.map((x) => `+${x.qty} ${itemName(x.item)}`).join(' · ') },
          f.items.map((x) => h('span', { key: x.item, class: 'fd-it' }, icon(x.item, 'ico ico-sm'), h('b', { key: `q${x.qty}`, class: 'th-pop' }, `+${x.qty}`))),
        );
      }),
    );
  }

  private banner(): VNode {
    const b = this.banners[0];
    if (!b) return h('div', { key: 'bn', class: 'hud-banner hidden' });
    const age = this.time - b.born;
    const out = age > b.ttl - 0.6;
    if (b.kind === 'day') {
      return h('div', { key: 'bn', class: cx('hud-banner', 'day', out && 'out') }, h('div', { class: 'bn-title' }, b.title), b.name ? h('div', { class: 'bn-name' }, b.name) : null);
    }
    return h(
      'div',
      { key: 'bn', class: cx('hud-banner', 'unlock', b.kind === 'quest' && 'quest', out && 'out') },
      b.itemId ? icon(b.itemId, 'ico bn-ico') : null,
      h('div', null, h('div', { class: 'bn-title' }, b.title), h('div', { class: 'bn-name' }, b.name), b.text ? h('div', { class: 'bn-text' }, b.text) : null),
    );
  }

  private toastsNode(compact: boolean): VNode {
    // Con un panel abierto, un solo aviso (el más importante); con el carril congelado, solo peligros.
    // Lo más grave, arriba (a igual gravedad, en el orden en que llegaron).
    const list = [...this.lane.shown({ cap: compact ? 1 : MAX_TOASTS, frozen: this.laneOpts().frozen })].sort((a, b) => LANE_RANK[b.kind] - LANE_RANK[a.kind]);
    return h(
      'div',
      { key: 'toasts', class: cx('hud-toasts', compact && 'compact'), role: 'status', 'aria-live': 'polite' },
      list.map((t) => {
        const age = this.time - t.born;
        return h(
          'div',
          { key: t.id, class: cx('toast', `t-${t.kind}`, age > t.ttl - 0.45 && 'out'), title: t.detail ?? null },
          gl(t.glyph ?? KIND_GLYPH[t.kind] ?? 'info'),
          h('span', null, t.text),
          t.count > 1 ? h('span', { key: `n${t.count}`, class: 'toast-n th-pop' }, `×${t.count}`) : null,
        );
      }),
    );
  }
}
