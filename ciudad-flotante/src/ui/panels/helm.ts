/**
 * Panel del TIMÓN como carta náutica ilustrada de pergamino (área foco): papel envejecido con
 * manchas y bordes quemados, líneas de rumbo, rosa de los vientos y un monstruo marino; las regiones
 * son manchas de acuarela con su dibujito (islas, sargazos, icebergs, faro…) y su nombre, las
 * desconocidas van con niebla y «?»; la ruta, a puntos; el barco, una ficha que se balancea.
 * Elegir rumbo: clic (o flechas + Intro) en una región → ficha con temperatura, peligro (sello de
 * 1 a 3 olas de color y una palabra) y «Fijar rumbo». Alrededor, instrumentos de latón: corredera (velocidad), regla del tramo, reloj
 * (tiempo hasta el final de la región) y barómetro. Avistamientos y decisiones, notas clavadas.
 */
import { REGIONS } from '../../data/regions';
import { FINAL_REGION } from '../../data/story';
import { newSpeciesIn } from '../../sim/collection';
import { eventStatusText } from '../../sim/events';
import { minuteOfDay } from '../../sim/time';
import {
  ARRIVAL_DAYLIGHT,
  autopilotTarget,
  CAPTAIN_COURSE_LABEL,
  CAPTAIN_DECIDE_MIN,
  CAPTAIN_HOLD_MAX_MIN,
  captainCourseOpen,
  currentRegion,
  gatedRoutes,
  harborWaiting,
  hoursToRegionEnd,
  isAnchored,
  milesToRegionEnd,
  regionName,
  regionWithArticle,
  routeOptions,
} from '../../sim/voyage';
import { barometer, weatherName } from '../../sim/weather';
import type { ActiveEvent } from '../../sim/types';
import type { UiEnv } from '../env';
import { duration, num } from '../fmt';
import { EVENT_GLYPH, WEATHER_GLYPH } from '../icons';
import { CHART_POS, dangerText, eventTone } from '../model';
import { cx, h, type VInput, type VNode } from '../vdom';
import { btn, gl } from '../widgets';
import type { PanelView } from './index';
import { bindPanelKeys, hoverSfx, uiSfx } from './npc';

/**
 * ¿Se dibuja Puerto Esperanza en la carta? Solo cuando el cuaderno ha revelado su rumbo, se ofrece
 * ya como rumbo o se ha llegado: antes es un secreto (no aparece ni como «¿?»).
 */
export function finalRegionOnChart(sim: UiEnv['ctx']['sim']): boolean {
  const story = sim.state.story;
  return !!story && (story.revealed || story.arrived || sim.state.voyage.route.includes(FINAL_REGION));
}

/** Aviso del timón sobre la situación del viaje que las cifras no explican. */
export interface HelmNotice {
  id: 'bocana' | 'puerto' | 'decision';
  glyph: string;
  tone: 'info' | 'good' | 'warn';
  text: string;
}

/** «en unas 3 horas» / «en 50 min» (sin «unas 50 min»: minuto es masculino). */
function inAbout(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  if (m >= 90) return `en unas ${Math.round(m / 60)} horas`;
  return `en ${duration(m)}`;
}

/**
 * Situaciones del viaje que el timón explica con palabras (ver voyage.ts):
 *  - fondeados en la bocana de Puerto Esperanza, de noche o con el jugador dormido, hasta el amanecer;
 *  - tras la llegada, cruzando el fondeadero del puerto, con las horas que faltan para salir;
 *  - al final de la región con el rumbo de la capitana en oferta: el barco espera la decisión
 *    (`story.course.holdAt`) y, si no se decide, el piloto sigue por su cuenta.
 */
export function helmNotices(sim: UiEnv['ctx']['sim']): HelmNotice[] {
  const st = sim.state;
  const v = st.voyage;
  const story = st.story;
  const out: HelmNotice[] = [];
  const port = regionName(FINAL_REGION);
  if (harborWaiting(sim)) {
    const dawn = ARRIVAL_DAYLIGHT[0] * 60;
    const night = minuteOfDay(st.time) < dawn || minuteOfDay(st.time) >= ARRIVAL_DAYLIGHT[1] * 60;
    const wait = (dawn - minuteOfDay(st.time) + 1440) % 1440;
    out.push({
      id: 'bocana',
      glyph: 'anchor',
      tone: 'good',
      text: night
        ? `Fondeados en la bocana de ${port}: entraremos al amanecer, a las ${ARRIVAL_DAYLIGHT[0]}:00 (${inAbout(wait).replace(/^en /, 'dentro de ')}).`
        : `Fondeados en la bocana de ${port}: entraremos en cuanto despiertes.`,
    });
  } else if (story?.arrived && v.regionId === FINAL_REGION) {
    const hrs = hoursToRegionEnd(sim);
    out.push({
      id: 'puerto',
      glyph: 'anchor',
      tone: 'good',
      text: hrs === null ? `Cruzamos el fondeadero de ${port}: seguiremos en cuanto levemos anclas.` : `Cruzamos el fondeadero de ${port}: saldremos a mar abierto ${inAbout(hrs * 60)}.`,
    });
  }
  const c = story?.course;
  const choices = v.nextChoices ?? [];
  if (c && c.holdAt !== undefined && !v.chosenNext && choices.includes(FINAL_REGION) && v.regionDistance >= v.regionLength - 1e-6) {
    const left = Math.min(CAPTAIN_DECIDE_MIN - (Number.isFinite(c.awake) ? c.awake : 0), CAPTAIN_HOLD_MAX_MIN - (st.time - c.holdAt));
    const others = choices.filter((id) => id !== FINAL_REGION);
    const auto = autopilotTarget(sim, choices);
    const tail = others.length ? ` Si no eliges, ${inAbout(left)} el piloto seguirá hacia ${regionWithArticle(auto)}.` : '';
    out.push({
      id: 'decision',
      glyph: 'quill',
      tone: 'warn',
      text: `El barco espera tu decisión al final de ${regionWithArticle(v.regionId)}: ¿tomamos el ${CAPTAIN_COURSE_LABEL.toLowerCase()} hacia ${port}?${tail}`,
    });
  }
  return out;
}

function noticeNode(n: HelmNotice): VNode {
  return h('div', { key: n.id, class: cx('ch-banner-note', n.tone !== 'info' && n.tone) }, gl(n.glyph), h('span', null, n.text));
}

/* ================================================================== */
/* Carta náutica ilustrada                                             */
/* ================================================================== */

/** Estado local de la carta: región señalada (ficha abierta) y si la eligió el jugador. */
interface ChartState {
  sel: string | null;
  /** Botón de una nota bajo el cursor de teclado (`ev:<id>:<opción>` o `trade`). */
  btn: string | null;
  /** El jugador ya movió la selección (si no, con rumbo pendiente se señala la primera opción). */
  touched: boolean;
}
const CHART = new WeakMap<object, ChartState>();
function chartState(env: UiEnv): ChartState {
  let st = CHART.get(env.ps);
  if (!st) {
    st = { sel: null, btn: null, touched: false };
    CHART.set(env.ps, st);
  }
  return st;
}

/** Región señalada ahora (la del jugador o, con rumbo pendiente, la primera opción). */
export function chartSelection(env: UiEnv): string | null {
  const st = chartState(env);
  const opts = routeOptions(env.ctx.sim);
  if (st.sel && opts.some((o) => o.id === st.sel)) return st.sel;
  if (!st.touched && env.ctx.sim.state.voyage.nextChoices && !env.ctx.sim.state.voyage.chosenNext) return opts[0]?.id ?? null;
  return null;
}

/** Señala una región de la carta (null: ninguna). */
export function selectRegion(env: UiEnv, id: string | null): void {
  const st = chartState(env);
  st.sel = id;
  st.btn = null;
  st.touched = true;
}

/** Lo que recorre el teclado en la carta: los rumbos posibles y los botones de las notas. */
export function helmItems(env: UiEnv): string[] {
  const sim = env.ctx.sim;
  const st = sim.state;
  const out = routeOptions(sim).map((o) => `reg:${o.id}`);
  for (const ev of st.events.active) for (const c of ev.choices) if (c.enabled) out.push(`ev:${ev.id}:${c.id}`);
  if (st.events.active.some((e) => e.type === 'mercante')) out.push('trade');
  return out;
}

/** Elige la opción de una decisión (el mercante abre su comercio). */
function runChoice(env: UiEnv, ev: ActiveEvent, choiceId: string): void {
  const sim = env.ctx.sim;
  const res = sim.eventChoice(ev.id, choiceId);
  if (ev.type === 'mercante' && choiceId === 'comerciar' && res.ok) {
    uiSfx(env, 'ui_ok');
    env.open({ kind: 'trade', eventId: ev.id });
    return;
  }
  if (res.ok) uiSfx(env, 'ui_ok');
  env.act(res, 'good');
}

/** Ejecuta un elemento de la carta elegido con el teclado. */
function runItem(env: UiEnv, key: string): boolean {
  const sim = env.ctx.sim;
  if (key === 'trade') {
    const m = sim.state.events.active.find((e) => e.type === 'mercante');
    if (!m) return false;
    uiSfx(env, 'ui_ok');
    env.open({ kind: 'trade', eventId: m.id });
    return true;
  }
  const m = /^ev:(\d+):(.+)$/.exec(key);
  if (!m) return false;
  const ev = sim.state.events.active.find((e) => e.id === Number(m[1]));
  if (!ev) return false;
  runChoice(env, ev, m[2]!);
  chartState(env).btn = null;
  return true;
}

/** Tecla en la carta: flechas/WASD recorren los rumbos posibles, Intro fija el señalado, Esc cierra la ficha. */
export function helmKey(env: UiEnv, code: string): boolean {
  const sim = env.ctx.sim;
  const opts = routeOptions(sim);
  const cur = chartSelection(env);
  const cst = chartState(env);
  if (/^Arrow|^Key[WASD]$/.test(code)) {
    const items = helmItems(env);
    if (!items.length) return false;
    const at = cst.btn ?? (cur ? `reg:${cur}` : null);
    const i = at ? items.indexOf(at) : -1;
    const back = code === 'ArrowLeft' || code === 'ArrowUp' || code === 'KeyA' || code === 'KeyW';
    const next = items[i < 0 ? 0 : (i + (back ? items.length - 1 : 1)) % items.length]!;
    if (next.startsWith('reg:')) selectRegion(env, next.slice(4));
    else {
      cst.sel = null;
      cst.btn = next;
      cst.touched = true;
    }
    uiSfx(env, 'ui_hover');
    env.refresh();
    return true;
  }
  if ((code === 'Enter' || code === 'NumpadEnter' || code === 'Space') && cst.btn) return runItem(env, cst.btn);
  if ((code === 'Enter' || code === 'NumpadEnter' || code === 'Space') && cur) {
    const o = opts.find((r) => r.id === cur);
    if (!o) return false;
    if (o.chosen) return true;
    uiSfx(env, 'ui_ok');
    if (env.act(sim.chooseRoute(o.id), 'good')) selectRegion(env, null);
    return true;
  }
  if ((code === 'Escape' || code === 'Backspace') && cur && chartState(env).touched) {
    selectRegion(env, null);
    uiSfx(env, 'ui_cerrar');
    env.refresh();
    return true;
  }
  return false;
}

let helmTarget: { env: UiEnv; npcId: string; handle: (code: string) => boolean } | null = null;
bindPanelKeys('helm', () => helmTarget);

/** Dibujito de cada región (en su sitio de la carta, a escala 1 = 360×210). */
function regionArt(id: string): VNode | null {
  const ink = '#4a2f17';
  const s = { stroke: ink, 'stroke-width': 1.1, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  switch (id) {
    case 'templadas':
      return h('g', { class: 'ch-art' }, h('path', { d: 'M-14 4 q3.5 -4 7 0 t7 0 t7 0 t7 0 M-10 10 q3.5 -4 7 0 t7 0 t7 0', fill: 'none', ...s }));
    case 'sargazos':
      return h('g', { class: 'ch-art' }, h('path', { d: 'M-12 10 q-3 -6 1 -12 q3 -5 -1 -9 M-4 10 q2 -7 -1 -12 q-2 -5 2 -10 M5 10 q-3 -6 1 -11 q3 -5 0 -9 M12 10 q2 -5 -1 -9', fill: 'none', stroke: '#3f7a2f', 'stroke-width': 1.6, 'stroke-linecap': 'round' }));
    case 'archipielago':
      return h(
        'g',
        { class: 'ch-art' },
        h('path', { d: 'M-18 6 q4 -10 12 -8 q8 2 8 8 z', fill: '#9fcf6a', ...s }),
        h('path', { d: 'M4 8 q3 -7 9 -6 q6 1 5 6 z', fill: '#b8dc7c', ...s }),
        h('path', { d: 'M-9 -1 l1 -9 M-8 -10 q-5 -1 -7 2 M-8 -10 q5 -2 7 1 M-8 -10 q0 -4 3 -5', fill: 'none', ...s }),
      );
    case 'cementerio':
      return h(
        'g',
        { class: 'ch-art' },
        h('path', { d: 'M-12 6 l6 -3 l8 1 l-2 4 z', fill: '#8a6a44', ...s }),
        h('path', { d: 'M-6 3 l1 -14 M-6 -9 l6 3 M4 7 l2 -11 M6 -3 l-4 2', fill: 'none', ...s }),
        h('path', { d: 'M8 8 q2 -3 6 -2', fill: 'none', ...s }),
      );
    case 'boreal':
      return h('g', { class: 'ch-art' }, h('path', { d: 'M-14 8 l6 -14 l4 6 l3 -4 l7 12 z', fill: '#e8f6ff', ...s }), h('path', { d: 'M4 8 l5 -8 l5 8 z', fill: '#d4ecfb', ...s }));
    case 'tormentas':
      return h(
        'g',
        { class: 'ch-art' },
        h('path', { d: 'M-14 0 q-1 -8 7 -8 q3 -6 10 -2 q7 -2 8 5 q5 1 3 6 z', fill: '#8c96a6', ...s }),
        h('path', { d: 'M-2 1 l-4 7 l4 0 l-3 7', fill: 'none', stroke: '#e5a51f', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }),
      );
    case 'faro':
      return h(
        'g',
        { class: 'ch-art' },
        h('path', { d: 'M-4 8 l1.5 -16 l5 0 l1.5 16 z', fill: '#fff6e8', ...s }),
        h('path', { d: 'M-3.4 1 l6.8 0 M-2.8 -4 l5.6 0', stroke: '#c9301f', 'stroke-width': 2.4 }),
        h('path', { d: 'M-3 -8 l6 0 l-3 -4 z', fill: '#c9301f', ...s }),
        h('path', { d: 'M4 -10 l10 -4 M4 -9 l10 1', stroke: '#e5a51f', 'stroke-width': 1, opacity: 0.8 }),
      );
    case 'esperanza':
      return h(
        'g',
        { class: 'ch-art' },
        h('path', { d: 'M-12 8 l0 -7 l4 -4 l4 4 l0 7 z M-3 8 l0 -9 l5 -5 l5 5 l0 9 z M8 8 l0 -6 l3 -3 l3 3 l0 6 z', fill: '#ffe1a8', ...s }),
        h('path', { d: 'M-1 -13 l0 -5 l4 1.5 l-4 1.5', fill: '#c9301f', ...s }),
      );
    default:
      return null;
  }
}

/** Ficha de barco que se balancea (posición actual). */
function shipToken(x: number, y: number): VNode {
  return h(
    'g',
    { key: 'ship', class: 'ch-ship', transform: `translate(${x} ${y - 18})` },
    h(
      'g',
      { class: 'ch-ship-bob' },
      h('ellipse', { cx: 0, cy: 9, rx: 11, ry: 2.6, class: 'ch-ship-shadow' }),
      h('path', { d: 'M-10 2 l20 0 l-4 6 l-12 0 z', fill: '#b5652a', stroke: '#3a210d', 'stroke-width': 1.4, 'stroke-linejoin': 'round' }),
      h('path', { d: 'M0 2 l0 -15', stroke: '#3a210d', 'stroke-width': 1.4 }),
      h('path', { d: 'M1 -13 q9 5 0 13 z', fill: '#fff8ea', stroke: '#3a210d', 'stroke-width': 1.2, 'stroke-linejoin': 'round' }),
      h('path', { d: 'M-1 -11 q-7 4 0 10 z', fill: '#ffe1a8', stroke: '#3a210d', 'stroke-width': 1.2, 'stroke-linejoin': 'round' }),
      h('path', { d: 'M0 -13 l5 -2 l-5 -2', fill: '#e5402f', stroke: '#3a210d', 'stroke-width': 0.8 }),
    ),
  );
}

/**
 * Banderita «Piloto» clavada junto a la región a la que seguiría el piloto si no eliges (arriba a la
 * derecha; cerca del borde derecho de la carta, hacia la izquierda). Sin texto cortado: una palabra.
 */
function pilotFlag(x: number, y: number): VNode {
  const flip = x > 290;
  return h(
    'g',
    { key: 'pilot', class: 'ch-pilot-flag', transform: `translate(${flip ? x - 15 : x + 15} ${y - 5})${flip ? ' scale(-1 1)' : ''}`, 'aria-label': 'Piloto' },
    h('path', { class: 'ch-pf-pole', d: 'M0 2 L0 -29' }),
    h('circle', { class: 'ch-pf-knob', cx: 0, cy: -29.5, r: 1.8 }),
    h('path', { class: 'ch-pf-cloth', d: 'M1 -28 L33 -28 L28 -22.5 L33 -17 L1 -17 Z' }),
    h('text', { class: 'ch-pf-text', x: 14.5, y: -20.2, 'text-anchor': 'middle', ...(flip ? { transform: 'translate(29 0) scale(-1 1)' } : {}) }, 'Piloto'),
  );
}

/** Rosa de los vientos dibujada a tinta. */
function compassRose(x: number, y: number, r: number): VNode {
  const pts: string[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - Math.PI / 2;
    const rr = i % 4 === 0 ? r : i % 2 === 0 ? r * 0.62 : r * 0.4;
    pts.push(`${(Math.cos(a) * rr).toFixed(1)},${(Math.sin(a) * rr).toFixed(1)}`);
    const b = a + Math.PI / 16;
    pts.push(`${(Math.cos(b) * r * 0.16).toFixed(1)},${(Math.sin(b) * r * 0.16).toFixed(1)}`);
  }
  return h(
    'g',
    { key: 'rose', class: 'ch-rose', transform: `translate(${x} ${y})` },
    h('circle', { r: r * 1.08, class: 'ch-rose-ring' }),
    h('circle', { r: r * 0.86, class: 'ch-rose-ring thin' }),
    h('polygon', { points: pts.join(' '), class: 'ch-rose-star' }),
    h('circle', { r: 2, fill: '#4a2f17' }),
    h('text', { y: -r * 1.2, 'text-anchor': 'middle', class: 'ch-rose-n' }, 'N'),
  );
}

/** Monstruo marino dibujado en una esquina (decoración de carta antigua). */
function seaMonster(x: number, y: number): VNode {
  const ink = { stroke: '#4a2f17', 'stroke-width': 1.3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  return h(
    'g',
    { key: 'monster', class: 'ch-monster', transform: `translate(${x} ${y})` },
    h('path', { d: 'M-26 6 q6 -14 12 0 M-10 6 q6 -12 12 0', fill: '#6fae9a', ...ink }),
    h('path', { d: 'M2 6 q2 -18 14 -20 q8 -1 9 6 q1 5 -5 6 q-5 1 -6 -3', fill: '#6fae9a', ...ink }),
    h('circle', { cx: 18, cy: -9, r: 1.8, fill: '#fff', stroke: '#4a2f17', 'stroke-width': 0.8 }),
    h('circle', { cx: 18.4, cy: -9, r: 0.8, fill: '#4a2f17' }),
    h('path', { d: 'M24 -6 q4 1 6 -1', fill: 'none', ...ink }),
    h('path', { d: 'M-30 8 q4 -3 8 0 t8 0 t8 0 t8 0 t8 0 t8 0', fill: 'none', ...ink }),
  );
}

/** Nivel de oleaje (1..3) de un peligro 1..5: 1 tranquilo, 2-3 movido, 4-5 peligroso. */
export function dangerLevel(d: number): 1 | 2 | 3 {
  return d <= 1 ? 1 : d <= 3 ? 2 : 3;
}

/** Palabra corta de cada nivel de oleaje. */
export const DANGER_WORD: Record<1 | 2 | 3, string> = { 1: 'Tranquilo', 2: 'Movido', 3: 'Peligroso' };

/**
 * Peligro de una región de un vistazo: un sello redondo de color (verde, ámbar o rojo) con 1, 2 o 3
 * olas dibujadas. Con `word`, además la palabra corta («Tranquilo», «Movido», «Peligroso»).
 */
function dangerMark(d: number, word = false): VNode {
  const lv = dangerLevel(d);
  const rows = lv === 1 ? [12] : lv === 2 ? [9, 15] : [6.6, 12, 17.4];
  return h(
    'span',
    { class: cx('ch-danger', `lv${lv}`), title: `Peligro: ${dangerText(d)}`, 'aria-label': `Mar ${DANGER_WORD[lv].toLowerCase()}` },
    h(
      'svg',
      { class: 'ch-waves', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
      h('circle', { cx: 12, cy: 12, r: 10.6, class: 'ch-waves-bg' }),
      rows.map((y, i) => h('path', { key: i, d: `M4.6 ${y} q1.85 -2.6 3.7 0 t3.7 0 t3.7 0 t3.7 0`, class: 'ch-wave' })),
    ),
    word ? h('b', null, DANGER_WORD[lv]) : null,
  );
}

/** Especies pescadas a partir de las cuales la carta empieza a señalar dónde faltan otras. */
export const FISH_HINT_MIN = 5;

/**
 * Pececito con el número de especies que te faltan y que pican en esa región pero NO donde estás:
 * la colección guía el rumbo sin llenar la carta de números. Solo sale cuando ya llevas
 * `FISH_HINT_MIN` especies o más, en regiones conocidas y nunca en la actual.
 */
function fishBadge(sim: UiEnv['ctx']['sim'], regionId: string, known: boolean, hint: FishHintCtx): VNode | null {
  if (!known || hint.caught < FISH_HINT_MIN || regionId === hint.here) return null;
  const n = newSpeciesIn(sim, regionId).filter((sp) => !hint.hereIds.has(sp.id)).length;
  if (n <= 0) return null;
  return h(
    'g',
    { class: 'ch-fish', transform: 'translate(-18 -12)' },
    h('title', null, n === 1 ? 'Allí pica 1 especie que te falta y aquí no' : `Allí pican ${n} especies que te faltan y aquí no`),
    h('path', { d: 'M5 0 L11 -4.5 L11 4.5 Z', class: 'tail' }),
    h('ellipse', { rx: 7.5, ry: 5.5, class: 'body' }),
    h('text', { x: -0.5, y: 2.6, 'text-anchor': 'middle' }, String(n)),
  );
}

/** Lo que necesita `fishBadge`: dónde estás, qué te falta aquí y cuántas especies llevas. */
interface FishHintCtx {
  here: string;
  hereIds: Set<string>;
  caught: number;
}

/** Carta náutica de pergamino. */
function chart(env: UiEnv, sel: string | null): VNode {
  const sim = env.ctx.sim;
  const v = sim.state.voyage;
  const cur = v.regionId;
  const visited = new Set(v.route);
  const opts = routeOptions(sim);
  const choices = new Set(opts.map((r) => r.id));
  const gated = new Set(gatedRoutes(sim).map((g) => g.id));
  const showFinal = finalRegionOnChart(sim);
  const captain = captainCourseOpen(sim);
  const fishCtx: FishHintCtx = {
    here: cur,
    hereIds: new Set(newSpeciesIn(sim, cur).map((sp) => sp.id)),
    caught: Object.values(sim.state.collection?.fish ?? {}).filter((f) => f.n > 0).length,
  };
  const edges: VNode[] = [];
  const drawn = new Set<string>();
  for (const r of Object.values(REGIONS)) {
    const a = CHART_POS[r.id];
    if (!a) continue;
    for (const n of r.next) {
      const b = CHART_POS[n];
      if (!b) continue;
      if ((r.id === FINAL_REGION || n === FINAL_REGION) && !visited.has(FINAL_REGION)) continue;
      const key = [r.id, n].sort().join('-');
      if (drawn.has(key)) continue;
      drawn.add(key);
      const loop = Math.abs(a.x - b.x) > 200;
      const d = loop ? `M${a.x} ${a.y} C ${a.x - 10} 214, ${b.x + 10} 214, ${b.x} ${b.y}` : `M${a.x} ${a.y} L${b.x} ${b.y}`;
      const next = (r.id === cur && choices.has(n)) || (n === cur && choices.has(r.id));
      edges.push(h('path', { key, d, class: cx('ch-edge', next && 'next') }));
    }
  }
  const fin = CHART_POS[FINAL_REGION];
  const from = CHART_POS[cur];
  if (captain && fin && from) {
    const mx = (from.x + fin.x) / 2;
    const my = Math.min(from.y, fin.y) - 18;
    edges.push(h('path', { key: 'captain', d: `M${from.x} ${from.y} Q ${mx} ${my}, ${fin.x} ${fin.y}`, class: cx('ch-edge', 'captain', choices.has(FINAL_REGION) && 'next') }));
  }
  const pts = v.route.map((id) => CHART_POS[id]).filter((p): p is { x: number; y: number } => !!p);
  const routePath = pts.length > 1 ? h('polyline', { key: 'route', class: 'ch-route', points: pts.map((p) => `${p.x},${p.y}`).join(' ') }) : null;
  const chosen = v.chosenNext ? CHART_POS[v.chosenNext] : null;
  const curPos = CHART_POS[cur];
  const chosenPath = chosen && curPos ? h('line', { key: 'chosen', class: 'ch-chosen', x1: curPos.x, y1: curPos.y, x2: chosen.x, y2: chosen.y }) : null;
  const nodes = Object.values(REGIONS).map((r) => {
    const p = CHART_POS[r.id];
    if (!p) return null;
    const final = r.id === FINAL_REGION;
    if (final && !showFinal) return null;
    const isCur = r.id === cur;
    const option = choices.has(r.id);
    const known = visited.has(r.id) || option || final;
    const words = r.name.split(' ');
    const label: VInput =
      known && words.length > 2
        ? h('text', { y: 21, 'text-anchor': 'middle', class: 'ch-name' }, h('tspan', { x: 0 }, words.slice(0, 2).join(' ')), h('tspan', { x: 0, dy: 9 }, words.slice(2).join(' ')))
        : h('text', { y: 21, 'text-anchor': 'middle', class: 'ch-name' }, known ? r.name : '¿?');
    const pick = option
      ? (e: MouseEvent) => {
          e?.stopPropagation?.();
          selectRegion(env, sel === r.id ? null : r.id);
          uiSfx(env, sel === r.id ? 'ui_cerrar' : 'ui_pop');
          env.refresh();
        }
      : undefined;
    return h(
      'g',
      {
        key: r.id,
        class: cx('ch-node', isCur && 'cur', visited.has(r.id) && 'visited', option && 'option', r.id === v.chosenNext && 'chosen', final && 'final', !known && 'unknown', sel === r.id && 'sel', gated.has(r.id) && 'gated'),
        transform: `translate(${p.x} ${p.y})`,
        onclick: pick,
        onmouseenter: option ? () => hoverSfx(env) : undefined,
        role: option ? 'button' : false,
        'aria-label': option ? `Rumbo a ${r.name}` : false,
      },
      known ? h('title', null, `${r.name}: ${dangerText(r.danger).toLowerCase()}, ${r.baseTemp} °C`) : h('title', null, 'Sin explorar'),
      h('ellipse', { rx: isCur ? 22 : 19, ry: isCur ? 15 : 13, class: 'ch-blob', style: known ? `fill:${REGION_TINT[r.danger] ?? '#cfe3c0'}` : '' }),
      known ? regionArt(r.id) : null,
      !known ? h('g', { class: 'ch-fog' }, h('circle', { cx: -8, cy: 0, r: 9 }), h('circle', { cx: 4, cy: -4, r: 10 }), h('circle', { cx: 10, cy: 4, r: 8 }), h('text', { y: 4, 'text-anchor': 'middle', class: 'ch-q' }, '?')) : null,
      option ? h('ellipse', { rx: 25, ry: 18, class: 'ch-ring' }) : null,
      fishBadge(sim, r.id, known, fishCtx),
      gated.has(r.id) ? h('g', { transform: 'translate(14 -12)', class: 'ch-lock' }, h('circle', { r: 5.5 }), h('path', { d: 'M-2 0 l0 -2 a2 2 0 0 1 4 0 l0 2 M-3 0 l6 0 l0 3.5 l-6 0 z' })) : null,
      label,
    );
  });
  const ship = curPos ? shipToken(curPos.x, curPos.y) : null;
  // Sin rumbo elegido: banderita «Piloto» clavada en la región a la que seguiría el piloto.
  const pilotId = v.nextChoices && !v.chosenNext ? opts.find((o) => o.autopilot)?.id : undefined;
  const pilotPos = pilotId ? CHART_POS[pilotId] : undefined;
  // Rumbo de la capitana: cinta junto a Puerto Esperanza.
  const captainOpt = opts.find((o) => o.captain);
  return h(
    'svg',
    { key: 'chart', class: 'chart ch-paper-svg', viewBox: '0 0 360 220', role: 'img', 'aria-label': 'Carta náutica del viaje' },
    h(
      'defs',
      null,
      h('radialGradient', { id: 'chPaper', cx: '50%', cy: '45%', r: '70%' }, h('stop', { offset: '0', 'stop-color': '#f8ebc8' }), h('stop', { offset: '0.7', 'stop-color': '#ecd39c' }), h('stop', { offset: '1', 'stop-color': '#c99a5a' })),
      h('radialGradient', { id: 'chSea', cx: '50%', cy: '50%', r: '60%' }, h('stop', { offset: '0', 'stop-color': '#bfe0dc', 'stop-opacity': 0.55 }), h('stop', { offset: '1', 'stop-color': '#8fc3c8', 'stop-opacity': 0 })),
      h('radialGradient', { id: 'chBurn', cx: '50%', cy: '50%', r: '50%' }, h('stop', { offset: '0', 'stop-color': '#4a2a10', 'stop-opacity': 0.5 }), h('stop', { offset: '0.55', 'stop-color': '#6b4320', 'stop-opacity': 0.22 }), h('stop', { offset: '1', 'stop-color': '#6b4320', 'stop-opacity': 0 })),
      h('clipPath', { id: 'chClip' }, h('path', { d: PAPER_D })),
    ),
    h('path', { class: 'ch-paper-shadow', d: PAPER_D, transform: 'translate(0 4)' }),
    h('path', { class: 'ch-paper', d: PAPER_D, fill: 'url(#chPaper)' }),
    // Esquinas tostadas y una quemadura en el borde (recortadas a la silueta del pergamino).
    h(
      'g',
      { class: 'ch-burns', 'clip-path': 'url(#chClip)' },
      h('circle', { cx: 4, cy: 6, r: 34, fill: 'url(#chBurn)' }),
      h('circle', { cx: 358, cy: 4, r: 30, fill: 'url(#chBurn)' }),
      h('circle', { cx: 356, cy: 218, r: 36, fill: 'url(#chBurn)' }),
      h('circle', { cx: 2, cy: 216, r: 28, fill: 'url(#chBurn)' }),
      h('ellipse', { cx: 214, cy: 220, rx: 30, ry: 12, fill: 'url(#chBurn)' }),
    ),
    h('rect', { x: 14, y: 14, width: 332, height: 192, rx: 6, class: 'ch-frame' }),
    h('ellipse', { cx: 180, cy: 110, rx: 170, ry: 96, fill: 'url(#chSea)' }),
    h('path', { class: 'ch-rhumb', d: rhumbLines(300, 52, 260) }),
    h('circle', { cx: 86, cy: 186, r: 11, class: 'ch-stain' }),
    h('circle', { cx: 252, cy: 24, r: 7, class: 'ch-stain' }),
    h('ellipse', { cx: 168, cy: 120, rx: 18, ry: 9, class: 'ch-stain soft' }),
    seaMonster(58, 188),
    compassRose(318, 178, 18),
    edges,
    routePath,
    chosenPath,
    nodes,
    pilotPos ? pilotFlag(pilotPos.x, pilotPos.y) : null,
    ship,
    captainOpt && fin ? h('g', { key: 'cap', class: 'captain-badge ch-cap', transform: `translate(${fin.x - 2} ${fin.y - 30})` }, h('rect', { x: -40, y: -8, width: 80, height: 13, rx: 3 }), h('text', { y: 2, 'text-anchor': 'middle' }, CAPTAIN_COURSE_LABEL)) : null,
  );
}

/** Silueta del pergamino (bordes irregulares, como quemados). */
const PAPER_D = 'M6 9 L40 4 L92 8 L150 3 L210 7 L268 3 L322 8 L354 5 L356 40 L352 92 L357 150 L353 196 L355 214 L300 217 L240 213 L180 218 L120 214 L60 217 L8 214 L4 170 L8 120 L3 70 Z';

/** Tinta de cada nivel de peligro (manchas de acuarela). */
const REGION_TINT: Record<number, string> = { 1: '#cfe8b8', 2: '#dfe8a8', 3: '#f3dc96', 4: '#f2c08c', 5: '#eea48e' };

/** Líneas de rumbo que salen de un punto (decoración de carta). */
function rhumbLines(cx: number, cy: number, r: number): string {
  let d = '';
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8;
    d += `M${cx} ${cy} L${(cx + Math.cos(a) * r).toFixed(1)} ${(cy + Math.sin(a) * r).toFixed(1)} `;
  }
  return d.trim();
}

/** Ficha de la región señalada: temperatura, peligro (sello de olas) y «Fijar rumbo». */
function regionPop(env: UiEnv, id: string): VNode | null {
  const sim = env.ctx.sim;
  const o = routeOptions(sim).find((r) => r.id === id);
  const p = CHART_POS[id];
  if (!o || !p) return null;
  const left = (p.x / 360) * 100;
  const top = (p.y / 220) * 100;
  const flip = left > 45;
  return h(
    'div',
    { key: `pop-${id}`, class: cx('ch-pop', flip && 'flip', top > 55 && 'up'), style: { left: `${left}%`, top: `${top}%` } },
    o.captain ? h('div', { class: 'ch-pop-cap' }, gl('quill'), CAPTAIN_COURSE_LABEL) : null,
    h('b', { class: 'ch-pop-name' }, o.name),
    h('div', { class: 'ch-pop-row' }, h('span', { class: 'ch-temp', title: 'Temperatura' }, gl('thermo'), `${o.baseTemp} °C`), dangerMark(o.danger, true)),
    o.chosen
      ? h('div', { class: 'ch-pop-set' }, gl('check'), 'Rumbo fijado')
      : h(
          'button',
          {
            type: 'button',
            class: 'btn primary ch-set',
            onclick: (e: MouseEvent) => {
              e?.stopPropagation?.();
              uiSfx(env, 'ui_ok');
              if (env.act(sim.chooseRoute(o.id), 'good')) selectRegion(env, null);
            },
          },
          gl('compass'),
          'Fijar rumbo',
          h('kbd', { class: 'kbd' }, 'Intro'),
        ),
  );
}

/** Nota clavada de un avistamiento o situación con decisiones. */
function decisionNote(env: UiEnv, ev: ActiveEvent, i: number): VNode {
  const sim = env.ctx.sim;
  const sighting = sim.state.voyage.sightings.find((s) => s.eventId === ev.id);
  return h(
    'div',
    { key: ev.id, class: cx('ch-note', `tone-${eventTone(ev.type)}`), style: { '--tilt': `${i % 2 ? 2.4 : -2}deg` }, title: ev.description },
    h('i', { class: 'pin' }),
    h('div', { class: 'ch-note-head' }, gl(EVENT_GLYPH[ev.type] ?? 'alert', 'gl ev-ico'), h('b', null, ev.title)),
    h('div', { class: 'ch-note-meta' }, sighting ? h('span', null, gl('eye'), `${sighting.side < 0 ? 'Babor' : 'Estribor'} · ${Math.round(sighting.distance)} m`) : null, h('span', { class: 'ev-time' }, eventStatusText(sim, ev))),
    ev.objectives.length ? h('ul', { class: 'ev-objs' }, ev.objectives.map((o, k) => h('li', { key: k, class: o.done ? 'done' : '' }, h('span', { class: 'ev-check' }, o.done ? '✓' : ''), o.text))) : null,
    h(
      'div',
      { class: 'ev-choices' },
      ev.choices.map((c) => {
        const key = `ev:${ev.id}:${c.id}`;
        return h(
          'button',
          {
            key: c.id,
            type: 'button',
            class: cx('btn', 'small', c.enabled && ev.choices[0]?.id === c.id && 'primary', chartState(env).btn === key && 'sel'),
            disabled: !c.enabled,
            title: c.reason ?? false,
            onmouseenter: () => hoverSfx(env),
            onclick: (e: MouseEvent) => {
              e?.stopPropagation?.();
              if (c.enabled) runChoice(env, ev, c.id);
            },
          },
          c.label,
        );
      }),
    ),
  );
}

/** Instrumento de latón redondo (corredera, reloj, barómetro). */
function dial(cls: string, label: string, value: VInput, angle: number | null, glyph: string, title: string, labelFirst = false): VNode {
  return h(
    'div',
    { key: cls, class: cx('ins', cls), title },
    h(
      'div',
      { class: 'ins-face' },
      h('i', { class: 'ins-ticks' }),
      angle === null ? null : h('i', { class: 'ins-needle', style: { transform: `rotate(${angle.toFixed(1)}deg)` } }),
      gl(glyph, 'gl ins-gl'),
    ),
    // «Llegada en» se lee antes que la cifra (`labelFirst`): «Llegada en 21 h 30 min».
    labelFirst ? h('div', { class: 'ins-read lead' }, h('small', null, label), h('b', null, value)) : h('div', { class: 'ins-read' }, h('b', null, value), h('small', null, label)),
  );
}

export function renderHelm(env: UiEnv): PanelView {
  const sim = env.ctx.sim;
  const st = sim.state;
  const v = st.voyage;
  const region = currentRegion(sim);
  const prog = v.regionLength > 0 ? Math.min(1, v.regionDistance / v.regionLength) : 0;
  const hrs = hoursToRegionEnd(sim);
  const anchored = isAnchored(sim);
  const baro = barometer(sim);
  const mustChoose = !!v.nextChoices && !v.chosenNext;
  const decisions = st.events.active.filter((e) => e.choices.length > 0);
  const merchant = st.events.active.find((e) => e.type === 'mercante');
  const notices = helmNotices(sim);
  const sel = chartSelection(env);
  helmTarget = { env, npcId: '', handle: (code) => helmKey(env, code) };

  const banner = h(
    'div',
    { key: 'banner', class: 'ch-banners' },
    h('div', { class: 'ch-here', title: region.desc }, gl('anchor'), h('b', null, region.name), dangerMark(region.danger)),
    mustChoose ? h('div', { key: 'must', class: 'ch-must' }, gl('compass'), '¡Elige rumbo!') : v.chosenNext ? h('div', { key: 'set', class: 'ch-set-note' }, gl('check'), `Rumbo a ${REGIONS[v.chosenNext]?.name ?? v.chosenNext}`) : null,
    notices.map((n) => noticeNode(n)),
  );
  const notes = h(
    'div',
    { key: 'notes', class: 'ch-notes' },
    decisions.map((e, i) => decisionNote(env, e, i)),
    merchant && !decisions.some((e) => e.id === merchant.id)
      ? h('div', { key: 'trade', class: 'ch-note tone-good', style: { '--tilt': '1.5deg' } }, h('i', { class: 'pin' }), h('div', { class: 'ch-note-head' }, gl('merchant', 'gl ev-ico'), h('b', null, 'Mercante')), btn('Comerciar', () => env.open({ kind: 'trade', eventId: merchant.id }), { small: true, primary: true, glyph: 'swap', cls: chartState(env).btn === 'trade' ? 'sel' : undefined }))
      : null,
    merchant && decisions.some((e) => e.id === merchant.id) ? btn('Comerciar', () => env.open({ kind: 'trade', eventId: merchant.id }), { key: 'trade-btn', small: true, primary: true, glyph: 'swap', cls: cx('ch-trade', chartState(env).btn === 'trade' && 'sel') }) : null,
  );
  const paper = h(
    'div',
    {
      key: 'paper',
      class: 'ch-paper-wrap',
      onclick: () => {
        if (chartState(env).sel) {
          selectRegion(env, null);
          env.refresh();
        }
      },
    },
    chart(env, sel),
    banner,
    notes,
    sel ? regionPop(env, sel) : null,
  );
  // Instrumentos alrededor de la carta: corredera, tramo, reloj y barómetro.
  const knots = anchored ? 0 : v.speed;
  const trendAngle = baro.trend === 'tormenta' ? -70 : baro.trend === 'baja' ? -35 : baro.trend === 'sube' ? 40 : 0;
  const hoursLeft = hrs === null ? null : hrs;
  const instruments = h(
    'div',
    { key: 'ins', class: 'helm-ins' },
    dial('ins-log', anchored ? 'Fondeados' : 'nudos', anchored ? h('span', null, gl('anchor')) : num(knots, 1), -120 + Math.min(1, knots / 12) * 240, 'speed', anchored ? `Fondeados · ${duration((v.anchoredUntil ?? st.time) - st.time)}` : 'Corredera: velocidad'),
    h(
      'div',
      { key: 'leg', class: 'ins ins-leg', title: `Tramo: ${num(v.regionDistance, 0)} de ${v.regionLength} millas · total ${num(v.distance, 0)} mi` },
      h('div', { class: 'leg-rule' }, h('i', { class: 'leg-fill', style: { width: `${(prog * 100).toFixed(1)}%` } }), h('i', { class: 'leg-boat', style: { left: `${(prog * 100).toFixed(1)}%` } })),
      h('div', { class: 'ins-read' }, h('b', null, `${num(v.regionDistance, 0)} / ${v.regionLength}`), h('small', null, `mi · quedan ${num(milesToRegionEnd(sim), 0)}`)),
    ),
    dial('ins-clock', 'Llegada en', hoursLeft === null ? '—' : duration(hoursLeft * 60), hoursLeft === null ? null : ((hoursLeft % 12) / 12) * 360, 'clock', 'Llegada al final de la región', true),
    dial('ins-baro', `${Math.round(st.weather.temperature)} °C`, h('span', { class: 'baro-w' }, gl(WEATHER_GLYPH[st.weather.kind] ?? 'cloud')), trendAngle, 'thermo', `${weatherName(st.weather.kind)} · Barómetro: ${baro.text}${baro.radar ? ' · Radar' : ''}`),
  );
  const body: VInput = h('div', { class: 'helm-desk' }, paper, instruments);
  return { title: 'Timón', glyph: 'helm', body, cls: 'pn-wide pn-chart' };
}
