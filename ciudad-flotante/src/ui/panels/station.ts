/**
 * Panel de ESTACIÓN según el tipo de módulo:
 *  - almacén: tu inventario ↔ estanterías;
 *  - banco de trabajo / taller / cocina: recetas, ficha tengo/necesito y tiempo, Fabricar ×1/×5,
 *    cola con progreso y cancelar, bandeja de salida, combustible del fogón, despensa y energía;
 *  - huerto: 4 parcelas (cultivo, crecimiento, agua, luz), plantar con selector de semilla,
 *    cosechar y retirar plaga o plantas secas;
 *  - depósito, colector, potabilizadora, generador, baterías, panel solar, motor;
 *  - ahumadero (estación con recetas y bandeja), vivero de peces (producción, energía, bandeja),
 *    grúa de rescate (fase, objetivo, alcance, bandeja) y radar y radio (avistamientos y radio);
 *  - y en todos: nombre según el nivel de mejora, «Nivel N/M» con la mejora siguiente o la obra de
 *    mejora en curso, condición, avería/daño/fuga/fuego, obra en curso y Reparar con requisitos.
 *
 * Las capacidades y producciones se leen con `moduleStat`/`moduleMult` (moduleStats.ts) para que
 * los números del panel sean los del nivel actual del módulo.
 */
import { breakdownReason } from '../../sim/events';
import { CROPS } from '../../data/crops';
import { ITEMS } from '../../data/items';
import { moduleDef, type ModuleDef } from '../../data/modules';
import type { RecipeDef } from '../../data/recipes';
import { WATER_PER_DRINK } from '../../sim/constants';
import { demolishLosses } from '../../sim/construction';
import { DEBRIS_NAMES, type GruaStatus } from '../../sim/debris';
import { findModule, payInventories } from '../../sim/helpers';
import { countIn, countItem } from '../../sim/inventory';
import { maxTier, moduleDisplayName, moduleMult, moduleStat, moduleTier, nextUpgrade } from '../../sim/moduleStats';
import type { ActionResult, InvRef } from '../../sim/Simulation';
import { bedComfortBonus } from '../../sim/needs';
import * as STATIONS from '../../sim/stations';
import { MAX_QUEUE, plotLight, stationKindOf, viveroStatus, type RecipeAvailability, type StationSkill, type StationStatus } from '../../sim/stations';
import { daylight } from '../../sim/time';
import type { ModuleInstance } from '../../sim/types';
import { conditionFactor, fuelMinutes, hasGrowLamps, hasPowerSwitch, moduleHasSky } from '../../sim/utilities';
import { barometer } from '../../sim/weather';
import type { UiEnv } from '../env';
import { agoText, duration, itemName, num, pct, qtyName } from '../fmt';
import { glyph, MODULE_GLYPH, SIGHTING_GLYPH } from '../icons';
import { ingredientRows, moduleSubtitle, radioMessages, upgradeEffectsText } from '../model';
import { cx, h, type VInput, type VNode } from '../vdom';
import { bar, btn, chip, empty, gl, icon, kbd, meter, section, slot } from '../widgets';
import { craftFeedback, mainOutput } from './crafting';
import { chipShaking, hudReact } from '../hud';
import { thoughtFor } from '../../game/thought';

/** A dónde vuela lo encargado: al pedestal de la receta (donde se va a hacer). */
const QUEUE_SEL = '.ui-panels .wb-stage';
/** Estado local de una estación: `pick` = «Otra receta» pulsado con un trabajo tuyo en marcha. */
type StationPs = UiEnv['ps'] & { pick?: boolean; wbPage?: number; qty?: number; qtyFor?: string };
import type { PanelView } from './index';
import { helpTip } from './tip';
import { moveSlotOpts, takeAllFrom, transferHelp, transferView } from './transfer';

export function renderStation(env: UiEnv, moduleId: number): PanelView | null {
  const sim = env.ctx.sim;
  const m = findModule(sim, moduleId);
  if (!m) return null;
  const def = moduleDef(m.type);
  // Sin subtítulo explicativo: la descripción del módulo va en la «?» de la cabecera.
  const head = h('div', { class: 'pn-chips' }, statusChips(m), helpTip(stationKindOf(m) && m.status !== 'construction' ? `${moduleSubtitle(m)} ${CRAFT_HELP}` : moduleSubtitle(m)));
  const glyphName = MODULE_GLYPH[m.type] ?? 'box';
  const title = moduleDisplayName(m);
  if (m.status === 'construction') {
    return { title, glyph: glyphName, head, body: constructionBody(env, m, def), cls: 'pn-narrow' };
  }
  const kind = stationKindOf(m);
  let body: VInput;
  let cls = 'pn-wide';
  let tabs: VInput = null;
  if (kind) {
    const res = craftStation(env, m, def);
    body = res.body;
    tabs = res.tabs;
    // Tablero con su hoja (el mueble respira a la izquierda). La despensa completa sigue ancha.
    if (!(m.type === 'cocina' && env.ps.tab === 'despensa')) cls = 'pn-quick pn-bench';
  } else {
    switch (m.type) {
      case 'almacen':
        body = [transferView(env, { ref: { kind: 'module', id: m.id, slot: 'inventory' }, title: h('span', null, gl('box'), 'Estanterías'), cols: 5 }), transferHelp()];
        cls = 'pn-wide pn-auto';
        break;
      case 'huerto':
        body = gardenBody(env, m);
        break;
      case 'deposito':
        body = tankBody(env, m);
        cls = 'pn-mid';
        break;
      case 'colector':
        body = collectorBody(env, m);
        cls = 'pn-mid';
        break;
      case 'potabilizadora':
        body = purifierBody(env, m);
        cls = 'pn-mid';
        break;
      case 'generador':
        body = generatorBody(env, m);
        cls = 'pn-mid';
        break;
      case 'bateria':
        body = batteryBody(env, m);
        cls = 'pn-mid';
        break;
      case 'panel_solar':
        body = solarBody(env, m);
        cls = 'pn-mid';
        break;
      case 'motor':
        body = motorBody(env, m);
        cls = 'pn-mid';
        break;
      case 'vivero':
        body = viveroBody(env, m);
        cls = 'pn-mid';
        break;
      case 'grua':
        body = gruaBody(env, m);
        cls = 'pn-mid';
        break;
      case 'radar':
        body = radarBody(env, m);
        cls = 'pn-mid';
        break;
      default:
        body = genericBody(env, m, def);
        cls = 'pn-mid';
    }
  }
  // En la vista rápida, nivel y estado solo con el pliegue «Más» abierto o si hay algo que atender.
  const quiet = cls.startsWith('pn-quick') && !stationNeedsCare(m);
  return { title, glyph: glyphName, head, tabs, body, foot: quiet ? null : conditionFoot(env, m, def), cls: `${cls} st-${m.type}` };
}

/** ¿Tiene la estación algo que atender (fuego, avería, fuga, daño u obra de mejora)? */
function stationNeedsCare(m: ModuleInstance): boolean {
  return m.fire > 0 || m.status === 'broken' || !!m.leak || m.condition < 50 || !!m.upgrade;
}

/* ================================================================== */
/* Estado, avería y reparación (común)                                 */
/* ================================================================== */

function statusChips(m: ModuleInstance): VNode {
  const chips: VNode[] = [];
  if (m.status === 'construction') chips.push(chip(`En obras · ${Math.floor(m.buildProgress * 100)} %`, 'info', 'hammer'));
  else if (m.upgrade) {
    const p = Math.floor(Math.max(0, Math.min(1, m.upgrade.progress)) * 100);
    // Mientras arde, la obra de mejora no avanza (SISTEMAS §13).
    chips.push(m.fire > 0 ? chip(`Mejora parada · ${p} %`, 'danger', 'upgrade') : chip(`Mejorando · ${p} %`, 'info', 'upgrade'));
  }
  if (m.fire > 0) chips.push(chip(`¡Ardiendo! ${Math.round(m.fire)} %`, 'danger', 'fire'));
  if (m.status === 'broken') chips.push(chip('Averiado', 'danger', 'wrench'));
  if (m.leak) chips.push(chip('Fuga', 'warn', 'leak'));
  return h('div', { class: 'pn-chips' }, chips);
}

function conditionColor(c: number): string {
  return c < 25 ? 'var(--danger)' : c < 50 ? 'var(--warn)' : 'var(--good)';
}

/** Pie del panel: condición, motivo de la avería y reparación con requisitos. */
function conditionFoot(env: UiEnv, m: ModuleInstance, def: ModuleDef): VNode {
  const sim = env.ctx.sim;
  const info = sim.repairInfo(m.id);
  const parts: VInput[] = [upgradeLine(env, m)];
  // La barra de condición, en una línea compacta (detalle al pasar el ratón).
  parts.push(
    h(
      'div',
      { class: 'cond-meter', title: `Condición ${Math.round(m.condition)} %` },
      h('span', { class: 'cm-label' }, gl('wrench')),
      bar(m.condition / 100, conditionColor(m.condition)),
      h('b', { class: 'cm-val' }, `${Math.round(m.condition)} %`),
    ),
  );
  let msg: VInput = null;
  if (m.fire > 0) msg = h('span', { class: 'danger', title: 'Llena el cubo en la borda y haz clic sobre las llamas' }, gl('fire'), '¡Fuego! Usa el cubo');
  else if (m.status === 'broken') msg = h('span', { class: 'danger' }, gl('alert'), `Averiado: ${m.brokenReason ?? 'reparar'}`);
  else if (m.leak) msg = h('span', { class: 'warn' }, gl('leak'), 'Fuga de agua');
  else if (m.condition < 50) msg = h('span', { class: 'warn', title: def.machine ? 'Rinde un 30 % menos hasta repararlo' : 'Repáralo antes de la próxima tormenta' }, gl('alert'), def.machine ? 'Dañado: −30 %' : 'Dañado');
  else if (breakdownReason(sim, m.id)) msg = h('span', { class: 'warn' }, gl('alert'), `Avería: ${breakdownReason(sim, m.id)}`);
  if (msg) parts.push(h('div', { class: 'cond-msg' }, msg));
  if (info.needed && info.tool && info.part) {
    const hasTool = countItem(sim.state.player.inventory, info.tool) > 0;
    const parts2 = countItem(sim.state.player.inventory, info.part);
    // La pieza se paga con el inventario y, si no, con los almacenes.
    const partTotal = countIn(payInventories(sim), info.part);
    parts.push(
      h(
        'div',
        { class: 'repair' },
        h('span', { class: cx('req', hasTool ? 'ok' : 'short'), title: hasTool ? `${itemName(info.tool)}: lo llevas encima` : `${itemName(info.tool)}: tiene que estar en tu inventario` }, icon(info.tool, 'ico ico-sm'), gl(hasTool ? 'check' : 'close')),
        h('span', { class: 'plus' }, '+'),
        h(
          'span',
          { class: cx('req', partTotal > 0 ? 'ok' : 'short'), title: `${itemName(info.part)}: se toma de tu inventario o de los almacenes (llevas ${parts2}, hay ${partTotal} en total)` },
          icon(info.part, 'ico ico-sm'),
          h('small', null, `×${partTotal}`),
        ),
        btn('Reparar', () => env.act(sim.repair(m.id), 'good'), { primary: info.ok, disabled: !info.ok, glyph: 'wrench', title: info.reason ?? 'Repara el módulo (también con R mirándolo)' }),
        !info.ok && info.reason ? h('span', { class: 'repair-why warn' }, info.reason) : null,
      ),
    );
  }
  return h('div', { class: 'cond-foot' }, parts);
}

/**
 * Nivel del módulo y su mejora: «Nivel 1/3 · Mejorable en el modo construcción (B, herramienta
 * Mejorar): Almacén con altillo (32 huecos)», la obra de mejora en curso con su progreso o «Nivel
 * máximo». Nada en los módulos que no se pueden mejorar.
 */
export function upgradeLine(env: UiEnv, m: ModuleInstance): VNode | null {
  const sim = env.ctx.sim;
  const max = maxTier(m.type);
  const cs = m.upgrade ? sim.constructionStatus(m.id) : null;
  if (max <= 1 && !cs) return null;
  const tier = moduleTier(m);
  const lvl = h('span', { class: 'tier-badge', title: `Nivel de mejora ${tier} de ${max}` }, gl('chevrons'), `Nv ${tier}/${max}`);
  if (cs && cs.toTier && m.fire > 0) {
    // Parada mientras arde: sin cuenta atrás (no baja), sin «sigue funcionando» y sin el martillo,
    // que ahora no ayuda (`helpBuild` lo rechaza hasta apagar el fuego).
    return h(
      'div',
      { class: 'tier-row upgrading paused' },
      lvl,
      h(
        'div',
        { class: 'tier-main' },
        meter([gl('upgrade'), cs.name], `${Math.floor(cs.progress * 100)} % · parada`, cs.progress, 'var(--danger)'),
        h('div', { class: 'danger small', title: 'Apaga el fuego con el cubo y la obra seguirá donde se quedó' }, gl('fire'), ' Parada por el fuego'),
      ),
    );
  }
  if (cs && cs.toTier) {
    const hammer = countItem(sim.state.player.inventory, 'martillo') > 0;
    // El detalle (sigue funcionando, cómo ayudar) al pasar el ratón; a la vista, barra y cifras.
    const help = [
      m.status === 'active' ? 'Sigue funcionando con su nivel actual mientras dura la obra.' : 'La obra sigue aunque no funcione hasta repararlo.',
      // Como en Interaction: en una mejora, E sigue abriendo el panel y ayuda el clic con el martillo.
      hammer ? 'Con el martillo en la mano, mantén Clic sobre él para acabar antes.' : 'Con un martillo en la mano puedes ayudar.',
    ].join(' ');
    return h(
      'div',
      { class: 'tier-row upgrading', title: help },
      lvl,
      h(
        'div',
        { class: 'tier-main' },
        meter([gl('upgrade'), cs.name], `${Math.floor(cs.progress * 100)} % · ≈ ${duration(cs.etaMin)}`, cs.progress, 'var(--accent)'),
        cs.builders > 0 ? h('div', { class: 'faint small' }, gl('hammer'), ` ×${cs.builders}`) : null,
      ),
    );
  }
  const next = nextUpgrade(m);
  if (!next) return h('div', { class: 'tier-row max' }, h('span', { class: 'tier-badge', title: 'Nivel máximo' }, gl('check'), `Nv ${tier}/${max}`));
  // Solo la chapita «Nv 1/2 ↑»: qué da la mejora y dónde se hace, al pasar el ratón.
  const fx = upgradeEffectsText(m.type, next.effects, next.tier);
  const tip = `Mejora: ${next.name}${fx ? ` (${fx})` : ''}. En el modo construcción (B), herramienta Mejorar (U).${next.desc ? ` ${next.desc}` : ''}`;
  return h('div', { class: 'tier-row', title: tip }, h('span', { class: 'tier-badge' }, gl('chevrons'), `Nv ${tier}/${max} ↑`));
}

function powerSwitch(env: UiEnv, m: ModuleInstance, label?: string): VNode | null {
  const sim = env.ctx.sim;
  if (!hasPowerSwitch(sim, m)) return null;
  return h(
    'div',
    { class: 'switch-row' },
    h('button', { type: 'button', class: cx('switch', m.on && 'on'), role: 'switch', 'aria-checked': m.on ? 'true' : 'false', onclick: () => env.act(sim.togglePower(m.id), 'info') }, h('i')),
    h('span', null, label ?? (m.on ? 'Encendido' : 'Apagado')),
    m.on ? (m.status === 'broken' ? chip('Averiado', 'danger', 'alert') : m.powered ? chip('Con energía', 'good', 'power') : chip('Sin energía', 'warn', 'plug')) : null,
  );
}

/* ================================================================== */
/* Obras                                                               */
/* ================================================================== */

function constructionBody(env: UiEnv, m: ModuleInstance, def: ModuleDef): VNode {
  const cs = env.ctx.sim.constructionStatus(m.id);
  const hammer = countItem(env.ctx.sim.state.player.inventory, 'martillo') > 0;
  return h(
    'div',
    { class: 'build-site' },
    meter([gl('hammer'), 'En obras'], `${Math.floor((cs?.progress ?? m.buildProgress) * 100)} % · ${cs ? `≈ ${duration(cs.etaMin)}` : '—'}`, cs?.progress ?? m.buildProgress, 'var(--accent)'),
    h('div', { class: 'kv', title: def.desc }, kvRow('Ayudan', String(cs?.builders ?? 0))),
    h('div', { class: 'note' }, gl('hammer'), hammer ? [kbd('Mantén E'), ' con el martillo'] : 'Falta martillo'),
  );
}

function kvRow(k: string, v: VInput): VNode {
  return h('div', { class: 'kv-row' }, h('span', { class: 'kv-k' }, k), h('span', { class: 'kv-v' }, v));
}

/* ================================================================== */
/* Estaciones de fabricación (ronda 8): un tablero con su hoja clavada */
/* ================================================================== */

/**
 * Con el panel delante, «En cola en el banco…» sobra: el trabajo ya se ve en marcha (y el dibujo
 * vuela a su pedestal). Solo se avisa si hay matiz («solo alcanzaba para 3») o si falla.
 */
export function quietQueued(res: ActionResult): ActionResult {
  return res.ok && res.msg && /^En cola en /.test(res.msg) && !res.msg.includes('(') ? { ok: true } : res;
}

/** Baldosas por página de la cuadrícula de recetas (3 × 4: el banco entero cabe en una). */
export const GRID_PER_PAGE = 12;
/** Columnas de la cuadrícula de recetas. */
const GRID_COLS = 3;
/** Lo que el ratón se queda quieto sobre una baldosa para elegirla (ms): cruzarlas no cambia nada. */
const HOVER_PICK_MS = 90;
/** Tras encargar, «Otra receta» no responde durante este rato (ms): un doble clic no cae en ella. */
const OTHER_GUARD_MS = 500;
/** Lo que dura la celebración del objeto recién hecho (ms). */
const DONE_FX_MS = 1500;
/** Dónde cae la zona dorada del martillo según los clavos ya clavados (en % de la barra). */
const BEAT_ZONES = [56, 22, 66, 34, 72, 28, 50, 62];
/** Ancho de la zona dorada (en % de la barra). */
const BEAT_ZONE_W = 22;
/** Teclas de las estaciones de fabricar (en la «?» de la cabecera). */
export const CRAFT_HELP = 'Flechas o WASD: elegir · E o Intro: hacerlo · − y + (o la rueda): cuántos · Esc: salir.';

type StationJob = StationStatus['jobs'][number];
type Hits = { hits: number; need: number };

let hoverTimer: ReturnType<typeof setTimeout> | null = null;
/** Baldosa bajo el ratón y desde cuándo: el clic fabrica solo si ya estaba elegida y el ratón quieto. */
let hoverOn: { id: string; at: number } | null = null;
/** Instante real del último encargo desde el panel (para la guarda de «Otra receta»). */
let lastOrderAt = -Infinity;
/** Lo último que se vio de tu pieza en cada estación (para celebrarla cuando sale). */
let lastMine: { moduleId: number; key: string; item: string; name: string; frac: number; at: number } | null = null;
/** Celebración del objeto recién hecho. */
let doneFx: { moduleId: number; item: string; name: string; at: number } | null = null;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

/** Número finito de un campo opcional (los golpes del contrato con la simulación), o null. */
function optNum(o: unknown, k: string): number | null {
  if (!o || typeof o !== 'object') return null;
  const v = (o as Record<string, unknown>)[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Golpes buenos que lleva y que pide una pieza del banco (si la simulación los da; si no, null). */
function hitsOf(o: unknown): Hits | null {
  const need = optNum(o, 'need');
  const hits = optNum(o, 'hits');
  if (need === null || hits === null || need < 1) return null;
  const n = Math.min(12, Math.floor(need));
  return { hits: Math.max(0, Math.min(n, Math.floor(hits))), need: n };
}

/** Golpes que pedirá una receta del banco (`hammerHitsFor` de la simulación, si ya existe). */
function hitsFor(r: RecipeDef): number | null {
  const fn = (STATIONS as unknown as Record<string, unknown>)['hammerHitsFor'];
  if (typeof fn !== 'function') return null;
  const v: unknown = (fn as (r: RecipeDef) => unknown)(r);
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(12, Math.floor(v)) : null;
}

/** Avance 0..1 de una pieza: por golpes si los hay; si no, por tiempo. */
function jobFrac(j: StationJob): number {
  const hn = hitsOf(j);
  return hn ? hn.hits / hn.need : clamp01(j.progress);
}

/** Cuántas veces alcanza lo que hay (mochila y almacenes) para una receta. */
function affordable(rows: { have: number; need: number }[]): number {
  let n = Infinity;
  for (const r of rows) if (r.need > 0) n = Math.min(n, Math.floor(r.have / r.need));
  return Number.isFinite(n) ? Math.max(0, n) : MAX_QUEUE;
}

/**
 * Celebración del objeto recién hecho: si en el repintado anterior (hace nada) tu pieza iba avanzada
 * y ahora ya no está (o es otra), sale en grande unos instantes antes de volver a las recetas.
 */
function watchDone(m: ModuleInstance, mine: StationJob | undefined): { item: string; name: string } | null {
  const t = nowMs();
  const prev = lastMine && lastMine.moduleId === m.id ? lastMine : null;
  const key = mine ? `${mine.index}:${mine.recipe.id}` : '';
  const frac = mine ? jobFrac(mine) : 0;
  if (prev && t - prev.at < 1000 && prev.frac >= 0.6 && (!mine || prev.key !== key || frac < prev.frac - 0.25)) {
    doneFx = { moduleId: m.id, item: prev.item, name: prev.name, at: t };
  }
  if (mine) lastMine = { moduleId: m.id, key, item: mainOutput(mine.recipe), name: mine.recipe.name, frac, at: t };
  else if (prev) lastMine = null;
  return doneFx && doneFx.moduleId === m.id && t - doneFx.at < DONE_FX_MS ? doneFx : null;
}

/** Cancela un encargo tuyo (sin celebrarlo como hecho). */
function cancelJob(env: UiEnv, m: ModuleInstance, index: number): void {
  if (lastMine && lastMine.moduleId === m.id) lastMine = null;
  env.act(env.ctx.sim.cancelCraft(m.id, index), 'info');
}

/**
 * Banco, taller, cocina y ahumadero. Un tablero de madera con una hoja clavada encima y, en la hoja,
 * la cuadrícula fija de recetas (solo dibujos) a la izquierda y la receta elegida en grande a la
 * derecha (objeto en su pedestal, nombre, golpes o relojito, fichas redondas de materiales y un único
 * botón con su tecla). Abajo, solo si hay algo: la cola en aros y lo que espera. Con una pieza tuya en
 * marcha, la hoja entera es para ella: el martillo (o la vuelta del guiso) en grande.
 */
function craftStation(env: UiEnv, m: ModuleInstance, _def: ModuleDef): { body: VNode; tabs: VInput } {
  const sim = env.ctx.sim;
  const isKitchen = m.type === 'cocina';
  const isSmoker = m.type === 'ahumadero';
  const isBench = stationKindOf(m) === 'banco';
  const tab = env.ps.tab ?? 'fabricar';
  if (isKitchen && tab === 'despensa') {
    // La despensa completa (tu mochila ↔ despensa) y las ranuras del fogón; aquí sí hay lengüetas
    // para volver a los fogones (Q/E o clic).
    return {
      tabs: kitchenTabs(env, tab),
      body: h(
        'div',
        null,
        transferView(env, {
          ref: { kind: 'module', id: m.id, slot: 'inventory' },
          title: h('span', null, gl('box'), 'Despensa'),
          cols: 4,
          extra: fuelBox(env, m, 'Fogón'),
        }),
        transferHelp(),
      ),
    };
  }

  bindSkillKeys(env);
  const ps = env.ps as StationPs;
  const recipes = sim.stationRecipes(m.id);
  const ss = sim.stationStatus(m.id);
  const tut = stationTutorial(env, m);
  let selId = env.ps.recipe ?? null;
  const hinted = tut ? recipes.find((r) => r.recipe.id === tut.recipe && !r.locked) : undefined;
  if (!selId || !recipes.some((r) => r.recipe.id === selId)) {
    selId = hinted?.recipe.id ?? recipes.find((r) => r.canCraft)?.recipe.id ?? recipes[0]?.recipe.id ?? null;
  }
  // Con el tutorial en «Fabrica una caña» (o «Asa el pescado»), su receta sale elegida y la primera
  // de la cuadrícula: se ve al abrir, sin buscarla.
  const shown = hinted ? [hinted, ...recipes.filter((r) => r !== hinted)] : recipes;
  const sel = recipes.find((r) => r.recipe.id === selId) ?? null;

  // Tu pieza: la del minijuego o, si no lo hay, la tuya que avanza ahora (lo de los gatitos, no).
  const jobs = ss?.jobs ?? [];
  const cur = jobs[0];
  const skill = sim.stationSkill(m.id);
  const mine = (skill ? jobs.find((j) => !j.byNpc && j.recipe.id === skill.recipeId) : undefined) ?? (cur && !cur.byNpc && ss?.working ? cur : undefined);
  const done = watchDone(m, mine);
  const busy = !!mine;
  // Con tu pieza en marcha, la hoja se centra en ella (`focus`). «Otra receta» (`pick`) devuelve las
  // recetas; en ellas, mientras trabajas, nada late para encargar otra (`busy`).
  const focus = !!done || (busy && !ps.pick);

  // Lo tuyo va solo a tu mochila al terminar. En la bandeja queda lo que no cupo y lo que hacen los
  // gatitos: sale solo si hay algo, con un único «Recoger». La despensa de la cocina es de todos (los
  // gatitos comen y cocinan de ahí): se ve siempre y se coge de una en una, sin vaciarla de golpe.
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'inventory' };
  const used = m.inventory ? m.inventory.slots.filter((x) => !!x).length : 0;
  const ready =
    !isKitchen && used > 0
      ? h('div', { key: 'tray', class: 'st-ready wb-tray', title: 'Lo que no cupo en tu mochila y lo que hacen los gatitos' }, trayRow(env, m, 4), btn('Recoger', () => takeAllFrom(env, ref), { primary: true, cls: 'st-take', glyph: 'hand' }))
      : null;

  if (focus) {
    const queue = queueRings(env, m, jobs.filter((j) => j !== mine), undefined, isBench);
    return {
      tabs: null,
      body: h(
        'div',
        { class: cx('station-quick', 'st-focus', 'wb', 'wb-focus', isKitchen && 'wb-kitchen') },
        done ? doneCard(done, isKitchen) : mine ? workCard(env, m, mine, skill, ss, isKitchen, isBench) : null,
        isKitchen && !done ? h('div', { key: 'stove', class: 'wb-focus-stove' }, stoveRow(env, m, fuelMinutes(m) <= 0)) : null,
        queue || ready ? h('div', { key: 'foot', class: 'wb-foot' }, queue, ready) : null,
        // En una esquina de la hoja (no donde estaba «Fabricar»), con guarda por si el doble clic.
        btn(
          h('span', { class: 'wb-sr' }, 'Otra receta'),
          () => {
            if (nowMs() - lastOrderAt < OTHER_GUARD_MS) return;
            ps.pick = true;
            env.tip.hide();
            env.refresh();
          },
          { cls: 'st-other wb-other', glyph: 'book', title: 'Otra receta', key: 'other' },
        ),
      ),
    };
  }

  // Encargar: sonido de aceptar y el dibujo vuela de la baldosa (o del botón) al pedestal.
  const order = (e: MouseEvent | null, a: RecipeAvailability, n: number): void => {
    ps.pick = false;
    ps.qty = 1;
    // Lo encargado queda elegido: al acabar, las recetas vuelven con esa (no saltan al «Martillo»
    // cuando el tutorial deja de sugerir la caña).
    env.ps.recipe = a.recipe.id;
    lastOrderAt = nowMs();
    craftFeedback(env, e, mainOutput(a.recipe), env.act(quietQueued(sim.queueCraft(m.id, a.recipe.id, n)), 'info'), QUEUE_SEL);
  };

  // Cuadrícula fija: páginas con flechas si no caben (nunca desplazamiento).
  const pages = Math.max(1, Math.ceil(shown.length / GRID_PER_PAGE));
  const selIdx = Math.max(0, shown.findIndex((a) => a.recipe.id === selId));
  const page = Math.max(0, Math.min(pages - 1, ps.wbPage ?? Math.floor(selIdx / GRID_PER_PAGE)));
  const onPage = shown.slice(page * GRID_PER_PAGE, (page + 1) * GRID_PER_PAGE);
  const tiles: VNode[] = onPage.map((a) => recipeTile(env, a, a.recipe.id === selId, a === hinted && !busy, (e) => order(e, a, 1)));
  // La última fila se completa con huecos vacíos: la cuadrícula es un tablero, no una lista.
  const rows = Math.max(isKitchen ? 2 : 1, Math.ceil(tiles.length / GRID_COLS));
  for (let i = tiles.length; i < rows * GRID_COLS; i++) tiles.push(h('i', { key: `hueco${i}`, class: 'wb-tile wb-empty', 'aria-hidden': 'true' }));
  const grid = h(
    'div',
    {
      key: 'grid',
      class: 'rc-list wb-grid',
      onmouseleave: () => {
        if (hoverTimer) clearTimeout(hoverTimer);
        hoverTimer = null;
        hoverOn = null;
      },
    },
    tiles,
  );
  const turn = (to: number) => (e: MouseEvent) => {
    e.stopPropagation();
    ps.wbPage = Math.max(0, Math.min(pages - 1, to));
    env.refresh();
  };
  const pager =
    pages > 1
      ? h(
          'div',
          { key: 'pager', class: 'wb-pager' },
          h('button', { type: 'button', class: 'btn wb-page', disabled: page <= 0, 'aria-label': 'Página anterior', onclick: turn(page - 1) }, gl('chevron-left')),
          h('span', { class: 'wb-dots', 'aria-hidden': 'true' }, Array.from({ length: pages }, (_, i) => h('i', { key: i, class: cx(i === page && 'on') }))),
          h('button', { type: 'button', class: 'btn wb-page', disabled: page >= pages - 1, 'aria-label': 'Página siguiente', onclick: turn(page + 1) }, gl('chevron-right')),
        )
      : null;

  const fuelMins = isKitchen ? fuelMinutes(m) : 0;
  const hero = sel
    ? recipeHero(env, m, sel, {
        verb: isKitchen ? 'Cocinar' : isSmoker ? 'Ahumar' : 'Fabricar',
        act: isKitchen ? 'cocinar' : 'fabricar',
        glyph: isKitchen ? 'pot' : isSmoker ? 'smoke' : 'hammer',
        busy,
        hint: !!hinted && hinted === sel && !busy,
        fire: isKitchen ? fuelMins > 0 : null,
        bench: isBench,
        // Sin frases al pasar el ratón por el botón (tapaban las fichas); solo el ahumadero avisa de la leña.
        note: isSmoker ? 'La leña va en la receta.' : null,
        order: (e, n) => order(e, sel, n),
      })
    : empty('Elige una receta.');

  const queue = queueRings(env, m, jobs, mine, isBench);
  const pantry = isKitchen ? pantryRow(env, m) : null;
  return {
    tabs: null,
    body: h(
      'div',
      { class: cx('station-quick', 'wb', busy && 'busy', isKitchen && 'wb-kitchen') },
      h(
        'div',
        { key: 'left', class: 'wb-left' },
        grid,
        pager,
        // El fogón apagado con el tutorial de cocinar pendiente: la madera late.
        isKitchen ? stoveRow(env, m, fuelMins <= 0 && (!!tut || !!jobs.length)) : null,
        m.type === 'taller' ? powerSwitch(env, m) : null,
      ),
      h('div', { key: 'right', class: 'wb-right' }, hero),
      queue || ready || pantry ? h('div', { key: 'foot', class: 'wb-foot' }, queue, ready, pantry) : null,
    ),
  };
}

/** Lengüetas de la cocina (solo en la vista de la despensa completa: para volver a los fogones). */
function kitchenTabs(env: UiEnv, tab: string): VNode {
  return h(
    'nav',
    { class: 'pn-tabs' },
    [
      { id: 'fabricar', label: 'Cocinar', glyph: 'pot' },
      { id: 'despensa', label: 'Despensa y fogón', glyph: 'box' },
    ].map((t) =>
      h(
        'button',
        {
          key: t.id,
          type: 'button',
          class: cx('tab', tab === t.id && 'active'),
          onclick: () => {
            env.ps.tab = t.id;
            env.tip.hide();
            env.refresh();
          },
        },
        gl(t.glyph),
        t.label,
      ),
    ),
  );
}

/**
 * Baldosa de la cuadrícula: solo el dibujo, grande y a color (el nombre va oculto, para lectores de
 * pantalla y las escenas). Apagada si falta algo; silueta con candado si aún no se conoce. Pasar el
 * ratón (quieto un momento) la elige; con ella ya elegida y el ratón encima, el clic la fabrica. El
 * cursor del teclado (clic con `detail` 0) solo elige.
 */
function recipeTile(env: UiEnv, a: RecipeAvailability, selected: boolean, hint: boolean, make: (e: MouseEvent) => void): VNode {
  const r = a.recipe;
  const out = mainOutput(r);
  const qty = r.outputs[out] ?? 1;
  const state = a.locked ? 'locked' : a.canCraft ? 'ok' : Object.keys(a.missing).length ? 'missing' : 'blocked';
  return h(
    'div',
    {
      key: r.id,
      class: cx('rc-row', 'wb-tile', `st-${state}`, selected && 'sel', hint && 'wb-hint'),
      role: 'button',
      tabindex: 0,
      'data-recipe': r.id,
      'aria-label': r.name,
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        if (hoverTimer) clearTimeout(hoverTimer);
        hoverTimer = null;
        const still = !!hoverOn && hoverOn.id === r.id && nowMs() - hoverOn.at >= HOVER_PICK_MS;
        const wasSel = env.ps.recipe === r.id || selected;
        env.ps.recipe = r.id;
        if (e.detail > 0 && wasSel && still && a.canCraft) make(e);
        else env.refresh();
      },
      onmouseenter: () => {
        hoverOn = { id: r.id, at: nowMs() };
        if (hoverTimer) clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => {
          hoverTimer = null;
          if (env.ps.recipe === r.id) return;
          env.ps.recipe = r.id;
          env.refresh();
        }, HOVER_PICK_MS);
      },
    },
    h('span', { class: 'wb-tile-art' }, icon(out, 'ico rc-ico')),
    qty > 1 ? h('b', { class: 'wb-tile-n' }, `×${qty}`) : null,
    a.locked ? gl('lock', 'gl wb-tile-lock') : hint ? gl('star', 'gl wb-tile-star') : null,
    h('span', { class: 'rc-name wb-sr' }, r.name),
  );
}

interface HeroOpts {
  verb: string;
  /** `data-act` del botón (las escenas lo pulsan por aquí). */
  act: string;
  glyph: string;
  /** Con lo tuyo en marcha (vista de recetas): el botón no late. */
  busy: boolean;
  /** Tutorial pendiente con esta receta: el botón late. */
  hint: boolean;
  /** Cocina: ¿hay fuego en el fogón? (null fuera de la cocina). */
  fire: boolean | null;
  /** Banco: las piezas se hacen a martillazos (golpes, sin reloj). */
  bench: boolean;
  /** Ayuda del botón al pasar el ratón (o null). */
  note: string | null;
  order: (e: MouseEvent | null, n: number) => void;
}

/**
 * La receta elegida en grande: el objeto flotando sobre su pedestal con un foco detrás, el nombre, los
 * golpes que pide (banco) o un relojito (cocina, taller), las fichas de materiales (dibujo y
 * «tienes/necesitas» en verde o rojo) y el botón grande con − y + a los lados. Sin frases: el porqué
 * de un botón apagado, al pasar el ratón.
 */
function recipeHero(env: UiEnv, m: ModuleInstance, a: RecipeAvailability, o: HeroOpts): VNode {
  const sim = env.ctx.sim;
  const ps = env.ps as StationPs;
  const r = a.recipe;
  const out = mainOutput(r);
  const def = ITEMS[out];
  const rows = ingredientRows(sim, r.inputs);
  const outQty = r.outputs[out] ?? 1;
  const extra = Object.entries(r.outputs).filter(([id]) => id !== out);
  const can = a.canCraft;
  // Cantidad: lo que alcanza y el hueco que queda en la cola; vuelve a 1 al cambiar de receta.
  const maxQ = Math.max(1, Math.min(MAX_QUEUE - m.queue.length, affordable(rows)));
  if (ps.qtyFor !== r.id) {
    ps.qtyFor = r.id;
    ps.qty = 1;
  }
  const qty = can ? Math.max(1, Math.min(maxQ, Math.floor(ps.qty ?? 1))) : 1;
  const setQty = (n: number): void => {
    const v = Math.max(1, Math.min(maxQ, n));
    if (v === qty) return;
    ps.qty = v;
    env.ctx.bus.emit('sfx', { name: 'ui_hover', pitch: 1 + (v - 1) * 0.06 });
    env.refresh();
  };
  const mats: VNode[] = rows.map((row) => {
    const need = row.need * qty;
    const ok = row.have >= need;
    const stored = row.have - row.carried;
    return h(
      'div',
      { key: row.id, class: cx('wb-mat', ok ? 'ok' : 'short', chipShaking(row.id, !ok) && 'th-chip-shake'), 'data-item': row.id, title: `${itemName(row.id)}: ${row.have}/${need}${stored > 0 ? ` (${stored} en almacenes)` : ''}` },
      h('span', { class: 'wb-mat-disc' }, icon(row.id, 'ico')),
      h('span', { key: `c${row.have}-${need}`, class: 'wb-mat-n' }, h('b', null, String(row.have)), h('i', null, '/'), String(need)),
    );
  });
  if (o.fire !== null) {
    // La cocina pide fuego: una ficha más con la llama (apagada y en rojo si el fogón no tiene leña).
    mats.push(
      h(
        'div',
        { key: 'fuego', class: cx('wb-mat', 'wb-fire', o.fire ? 'ok' : 'short'), 'data-item': 'madera', title: o.fire ? 'Fogón encendido' : 'Fogón apagado' },
        h('span', { class: 'wb-mat-disc' }, gl('fire', 'gl wb-fire-gl')),
        h('span', { class: 'wb-mat-n' }, gl(o.fire ? 'check' : 'close')),
      ),
    );
  }
  // Banco: los golpes que hacen falta (martillitos); fuera del banco, el relojito con los minutos.
  const need = o.bench ? hitsFor(r) : null;
  const cost =
    need !== null
      ? h('div', { key: 'cost', class: 'wb-cost wb-cost-hits', title: `${need} martillazos` }, Array.from({ length: need }, (_, i) => gl('hammer', `gl wb-mini-hammer h${i}`)))
      : h('div', { key: 'cost', class: 'wb-cost', title: r.time > 0 ? `Tiempo: ${duration(r.time)}` : false }, gl('clock'), h('b', null, r.time > 0 ? duration(r.time) : '—'));
  const go = h(
    'button',
    {
      key: 'go',
      type: 'button',
      class: cx('btn', 'primary', 'st-go', 'wb-go', !can && 'off', o.busy && 'quiet', o.hint && can && 'hint'),
      'data-act': o.act,
      // En gris, pero se puede pulsar: el clic (como la E) enseña lo que falta (`denyGo`).
      'aria-disabled': can ? 'false' : 'true',
      // Sin «Faltan: 2× Madera…» al pasar el ratón: lo dicen las fichas en rojo (mostrar, no decir).
      title: a.reason && !/^Faltan/.test(a.reason) ? (o.note ? `${a.reason}. ${o.note}` : a.reason) : (o.note ?? false),
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        if (can) o.order(e, qty);
        else denyGo(env, e.currentTarget as Element | null);
      },
      onwheel: (e: WheelEvent) => {
        if (!can || maxQ <= 1) return;
        e.preventDefault();
        setQty(qty + (e.deltaY < 0 ? 1 : -1));
      },
    },
    gl(o.glyph, 'gl wb-go-gl'),
    h('span', { class: 'wb-go-t' }, o.verb, h('span', { class: 'st-go-n' }, ` ×${qty}`)),
    kbd('E'),
  );
  const step = (d: -1 | 1): VNode =>
    h(
      'button',
      {
        key: d < 0 ? 'menos' : 'mas',
        type: 'button',
        class: cx('btn', 'wb-step'),
        disabled: !can || (d < 0 ? qty <= 1 : qty >= maxQ),
        'aria-label': d < 0 ? 'Menos' : 'Más',
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          setQty(qty + d);
        },
      },
      gl(d < 0 ? 'minus' : 'plus'),
    );
  return h(
    'div',
    { class: cx('wb-hero', a.locked && 'locked', !can && 'cant'), key: `rd-${r.id}` },
    h(
      'div',
      // La descripción, al pasar el ratón por el objeto.
      { key: 'stage', class: 'wb-stage', title: r.desc ?? def?.desc ?? false },
      h('i', { class: 'wb-spot', 'aria-hidden': 'true' }),
      h('i', { class: 'wb-pedestal', 'aria-hidden': 'true' }),
      h('span', { key: `art-${r.id}`, class: 'wb-hero-art' }, icon(out, 'ico')),
      outQty > 1 ? h('b', { class: 'wb-hero-n' }, `×${outQty}`) : null,
      a.locked ? gl('lock', 'gl wb-hero-lock') : null,
    ),
    h('div', { key: 'name', class: 'wb-name' }, r.name),
    h('div', { key: 'line', class: 'wb-line' }, cost, extra.map(([id, n]) => h('span', { key: id, class: 'wb-extra', title: `También: ${n}× ${itemName(id)}` }, '+', icon(id, 'ico')))),
    h('div', { key: 'mats', class: 'wb-mats' }, mats),
    h('div', { key: 'acts', class: 'rd-actions wb-actions' }, step(-1), go, step(1)),
  );
}

/**
 * Tu pieza en marcha, en grande. En el banco: el objeto se va llenando de color sobre su pedestal, los
 * clavos que faltan por clavar y la barra del martillo con su tecla (E o clic). En la cocina: el plato
 * sobre la llama con su aro de tiempo y «¡Dale la vuelta!» cuando toca. Sin golpes en la simulación,
 * la barra de avance de antes.
 */
function workCard(env: UiEnv, m: ModuleInstance, job: StationJob, skill: StationSkill | null, ss: StationStatus | null, isKitchen: boolean, isBench: boolean): VNode {
  const out = mainOutput(job.recipe);
  const hammer = skill?.kind === 'martillo' ? skill : null;
  const flip = skill?.kind === 'vuelta' ? skill : null;
  const hn = hitsOf(hammer) ?? hitsOf(job);
  const flipLive = !!flip && (flip.state === 'abierta' || flip.state === 'pasada');
  const frac = hn ? hn.hits / hn.need : clamp01(job.progress);
  const fx = skillFx && skillFx.moduleId === m.id && nowMs() - skillFx.at < SKILL_FX_MS ? skillFx : null;
  const ab = fx ? (fx.id % 2 ? 'a' : 'b') : '';
  const working = !!ss?.working || !!skill;
  // Cocina: el aro dorado es el tiempo (durante la vuelta, lo que queda para dársela).
  const ring = flip && flip.state === 'abierta' ? flip.left : frac;
  const eta = !isBench && job.etaMin !== null && job.etaMin > 0 ? duration(job.etaMin) : null;
  return h(
    'div',
    {
      key: 'work',
      class: cx('st-now', 'st-now-big', 'wb-work', working ? 'on' : 'stopped', hammer && 'sk-hammer', flipLive && 'sk-flip', fx && `fx-${fx.cls}-${ab}`),
      title: skill ? false : (ss?.status ?? false),
    },
    h(
      'div',
      { key: 'stage', class: cx('wb-stage', 'wb-stage-big', isKitchen && 'wb-stage-fire'), style: `--fill:${Math.round((1 - frac) * 100)}%;--p:${Math.round(ring * 360)}deg` },
      h('i', { class: 'wb-spot', 'aria-hidden': 'true' }),
      isKitchen ? h('span', { class: 'wb-stove-art', 'aria-hidden': 'true', html: FUEL_ART }) : h('i', { class: 'wb-pedestal', 'aria-hidden': 'true' }),
      // En el banco la pieza se va llenando de color de abajo arriba con cada clavo.
      isKitchen ? null : h('span', { class: 'wb-ghost', 'aria-hidden': 'true' }, icon(out, 'ico')),
      h('span', { class: 'wb-fill st-now-ico' }, icon(out, 'ico')),
      fx && fx.cls !== 'flojo' ? h('span', { key: `fx${fx.id}`, class: cx('st-skill-fx', fx.cls), 'aria-hidden': 'true' }, h('i', { class: 'st-spark' })) : null,
    ),
    h('div', { key: 'name', class: 'wb-name q-name' }, job.recipe.name),
    // El relojito: un aro que se llena (durante la vuelta, rojo y vaciándose) y los minutos.
    eta || isKitchen ? h('div', { key: 'eta', class: cx('wb-cost', 'wb-eta', flipLive && 'flip'), title: eta ? `Le quedan ≈ ${eta}` : false }, h('i', { class: cx('wb-ring', flipLive && 'flip'), style: `--p:${Math.round(ring * 360)}deg`, 'aria-hidden': 'true' }), eta ? h('b', null, eta) : null) : null,
    hn ? nailsRow(hn, fx) : hammer || !flip ? h('div', { key: 'prog', class: 'wb-prog' }, bar(job.progress, 'var(--accent)', 'thin')) : null,
    hammer ? strikeBar(env, m.id, hammer, hn) : flip ? flipButton(env, m.id, flip) : null,
    working ? null : h('span', { key: 'stop', class: 'q-eta wb-stop', title: ss?.status ?? '' }, gl('alert')),
    h(
      'button',
      {
        key: 'x',
        type: 'button',
        // Fuera del recorrido del teclado: con el guiso esperando su vuelta, Intro no lo cancela.
        class: 'wb-work-x',
        title: 'Cancelar y recuperar los ingredientes',
        'aria-label': 'Cancelar',
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          cancelJob(env, m, job.index);
        },
      },
      gl('close'),
    ),
  );
}

/** Los clavos de la pieza: clavados (la cabeza a ras), el siguiente (late) y los que faltan, de pie. */
function nailsRow(hn: Hits, fx: SkillFx | null): VNode {
  const nails: VNode[] = [];
  for (let i = 0; i < hn.need; i++) {
    const isIn = i < hn.hits;
    const next = i === hn.hits;
    const just = !!fx && fx.cls === 'bien' && i === hn.hits - 1;
    const bent = !!fx && fx.cls === 'flojo' && next;
    nails.push(
      h(
        'i',
        { key: just || bent ? `n${i}-${fx!.id}` : `n${i}`, class: cx('wb-nail', isIn ? 'in' : 'out', next && 'next', just && 'just', bent && 'bent') },
        h('i', { class: 'wb-nail-shaft' }),
        h('i', { class: 'wb-nail-head' }),
        just ? h('i', { class: 'wb-nail-spark' }) : null,
      ),
    );
  }
  return h('div', { key: 'nails', class: 'wb-nails', 'aria-label': `${hn.hits}/${hn.need}` }, nails);
}

/**
 * La barra del martillo: una marca que va y viene y la zona dorada (que cambia de sitio con cada
 * clavo). Es un botón entero: clic, E, Espacio o Intro golpean. La tecla y el clic, dibujados al lado.
 */
function strikeBar(env: UiEnv, moduleId: number, skill: StationSkill & { kind: 'martillo' }, hn: Hits | null): VNode {
  const cool = nowMs() - lastStrikeAt < STRIKE_GAP_MS || skill.coolLeft > 0;
  const zone = hn ? BEAT_ZONES[hn.hits % BEAT_ZONES.length]! : 58;
  return h(
    'button',
    {
      key: 'skill',
      type: 'button',
      class: cx('st-skill', 'hammer', 'wb-strike', cool && 'cool', (!hn || hn.hits === 0) && 'first'),
      'data-skill': 'martillo',
      'data-act': 'martillar',
      'data-nav': '',
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        const el = e.currentTarget as Element | null;
        playSkill(env, moduleId, 'martillo', el?.closest?.('.st-now') ?? null);
      },
    },
    gl('hammer', 'gl wb-strike-gl'),
    h('span', { class: 'st-beat', 'aria-hidden': 'true' }, h('i', { class: 'st-beat-zone', style: `left:${zone}%;width:${BEAT_ZONE_W}%` }), h('i', { class: 'st-beat-mark' })),
    h('span', { class: 'st-skill-keys' }, kbd('E'), kbd('Clic')),
    h('span', { class: 'wb-sr' }, 'Martillar'),
  );
}

/** «¡Dale la vuelta!» en grande (también tarde, en «pasada»); antes de su momento, la sartén quieta. */
function flipButton(env: UiEnv, moduleId: number, flip: StationSkill & { kind: 'vuelta' }): VNode {
  if (flip.state === 'hecha') return h('span', { key: 'skill', class: 'st-skill-done wb-flip-done', 'aria-label': 'En su punto' }, gl('star'), gl('star'), gl('star'));
  if (flip.state === 'pronto') return h('span', { key: 'skill', class: 'wb-flip-wait', 'aria-hidden': 'true' }, gl('swap'));
  return h(
    'button',
    {
      key: 'skill',
      type: 'button',
      class: cx('st-skill', 'flip', 'wb-flipbtn', flip.state === 'pasada' && 'late'),
      'data-skill': 'vuelta',
      'data-act': 'voltear',
      'data-nav': '',
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        const el = e.currentTarget as Element | null;
        playSkill(env, moduleId, 'vuelta', el?.closest?.('.st-now') ?? null);
      },
    },
    gl('swap', 'gl wb-strike-gl'),
    h('span', { class: 'st-skill-t' }, '¡Dale la vuelta!'),
    h('span', { class: 'st-skill-keys' }, kbd('E'), kbd('Clic')),
  );
}

/** El objeto recién hecho: en grande, con rayos y estrellas, unos instantes. */
function doneCard(d: { item: string; name: string }, isKitchen: boolean): VNode {
  return h(
    'div',
    { key: 'done', class: 'st-now st-now-big wb-work wb-done' },
    h(
      'div',
      { key: 'stage', class: 'wb-stage wb-stage-big' },
      h('i', { class: 'wb-rays', 'aria-hidden': 'true' }),
      h('i', { class: 'wb-spot', 'aria-hidden': 'true' }),
      isKitchen ? null : h('i', { class: 'wb-pedestal', 'aria-hidden': 'true' }),
      h('span', { class: 'wb-fill wb-done-art' }, icon(d.item, 'ico')),
    ),
    h('div', { key: 'name', class: 'wb-name' }, d.name),
    h('div', { key: 'stars', class: 'wb-done-stars', 'aria-hidden': 'true' }, gl('star'), gl('star'), gl('star')),
  );
}

/**
 * La cola: huecos redondos con su aro de progreso. Tus piezas del banco sin reloj (van a martillazos);
 * lo de la cocina y lo de los gatitos, con sus minutos. Lo tuyo se cancela con la «×»; tu pieza del
 * banco, con clic, vuelve al martillo.
 */
function queueRings(env: UiEnv, m: ModuleInstance, jobs: StationJob[], mine: StationJob | undefined, isBench: boolean): VNode | null {
  if (!jobs.length) return null;
  const ps = env.ps as StationPs;
  return h(
    'ol',
    { key: 'queue', class: 'wb-queue', 'aria-label': 'En cola' },
    jobs.map((j) => {
      const own = !!mine && j === mine;
      const mins = !(isBench && !j.byNpc) && j.etaMin !== null && j.etaMin > 0 ? duration(j.etaMin) : null;
      return h(
        'li',
        {
          key: `${j.index}-${j.recipe.id}`,
          class: cx('wb-q', j.byNpc && 'npc', own && 'st-now mine'),
          style: `--p:${Math.round(jobFrac(j) * 360)}deg`,
          title: j.byNpc ? `${j.recipe.name} · encargo de un gatito` : j.recipe.name,
          'data-nav': own ? '' : false,
          onclick: own
            ? (e: MouseEvent) => {
                e.stopPropagation();
                ps.pick = false;
                env.refresh();
              }
            : false,
        },
        h('span', { class: 'wb-q-disc' }, icon(mainOutput(j.recipe), 'ico')),
        mins ? h('span', { class: 'wb-q-t' }, mins) : null,
        j.byNpc
          ? gl('person', 'gl wb-q-npc')
          : h(
              'button',
              {
                type: 'button',
                class: 'q-x',
                title: 'Cancelar y recuperar los ingredientes',
                'aria-label': 'Cancelar',
                onclick: (e: MouseEvent) => {
                  e.stopPropagation();
                  cancelJob(env, m, j.index);
                },
              },
              gl('close'),
            ),
      );
    }),
  );
}

/**
 * El fogón en fichas: la boca con su llama y un aro con el fuego que queda, y el botón redondo de
 * echar leña con lo que llevas (en rojo y apagado si no llevas: sin frases).
 */
function stoveRow(env: UiEnv, m: ModuleInstance, hint: boolean): VNode {
  const pinv = env.ctx.sim.state.player.inventory;
  const mins = fuelMinutes(m);
  const lit = m.fuelBurn > 0.01 && m.powered;
  const wood = countItem(pinv, 'madera');
  const cans = countItem(pinv, 'combustible');
  const id = wood <= 0 && cans > 0 ? 'combustible' : 'madera';
  const n = id === 'madera' ? wood : cans;
  return h(
    'div',
    { key: 'stove', class: 'wb-stove' },
    h(
      'span',
      { class: cx('st-fuel', 'wb-fire-disc', lit && 'lit', mins <= 0 && 'empty'), style: `--p:${Math.round(Math.min(1, mins / FUEL_BAR_MIN) * 360)}deg`, title: mins > 0 ? `Fuego · ≈ ${duration(mins)}` : 'Fogón apagado' },
      h('span', { class: 'st-fuel-art', 'aria-hidden': 'true', html: FUEL_ART }),
    ),
    h(
      'button',
      {
        type: 'button',
        class: cx('btn', 'wb-wood', n > 0 ? 'ok' : 'short', hint && n > 0 && 'hint'),
        'data-act': 'lena',
        disabled: n <= 0,
        title: n > 0 ? `Echa 1 al fogón (Mayús: ${FUEL_BATCH})` : 'No llevas madera',
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          if (n > 0) addFuel(env, m, id, e.shiftKey ? FUEL_BATCH : 1);
        },
      },
      h('span', { class: 'wb-wood-ico' }, icon(id, 'ico')),
      h('b', { class: 'wb-wood-n' }, String(n)),
      gl('plus', 'gl wb-wood-plus'),
      h('span', { class: 'wb-sr' }, id === 'madera' ? 'Echar madera' : 'Echar un bidón'),
    ),
  );
}

/** Minutos de fuego con los que el aro del fogón se ve lleno. */
const FUEL_BAR_MIN = 180;

/** La despensa de la cocina, en huecos: clic coge (de una en una); la caja abre la vista completa. */
function pantryRow(env: UiEnv, m: ModuleInstance): VNode {
  return h(
    'div',
    { key: 'pantry', class: cx('st-ready', 'pantry', 'wb-pantry') },
    h(
      'button',
      {
        type: 'button',
        class: 'btn wb-pantry-open',
        title: 'Despensa y fogón',
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          env.ps.tab = 'despensa';
          env.tip.hide();
          env.refresh();
        },
      },
      gl('box'),
      h('span', { class: 'wb-sr' }, 'Despensa'),
    ),
    trayRow(env, m, 6),
  );
}

/* ---------- Ronda 5/8: el banco se martillea y el guiso se voltea ---------- */

type SkillFx = { id: number; moduleId: number; cls: 'bien' | 'flojo' | 'perfecto'; at: number };
/** Lo último que pasó en el minijuego: el golpe (bueno o flojo) o la vuelta, unos instantes. */
let skillFx: SkillFx | null = null;
let skillFxSeq = 0;
/** Instante real del último martillazo: durante la espera el botón no golpea. */
let lastStrikeAt = -Infinity;
/** Espera de la interfaz entre golpes (un pelo más que `HAMMER_COOLDOWN_MIN` a velocidad normal). */
export const STRIKE_GAP_MS = 480;
/**
 * Lo que se alarga la espera tras un golpe flojo (el clavo doblado hay que enderezarlo): aporrear
 * sin mirar la barra no compensa (una caña de 4 clavos, ~16 s a ciegas frente a ~3 s a ritmo).
 */
export const MISS_EXTRA_MS = 520;
/** Lo que dura la respuesta del golpe (chispas o clavo doblado). */
const SKILL_FX_MS = 750;

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** ¿La marca del ritmo está sobre la zona dorada? Se mira lo que se ve: la marca y la zona dibujadas. */
export function beatOnGold(card: Element | null): boolean {
  const mark = card?.querySelector('.st-beat-mark');
  const zone = card?.querySelector('.st-beat-zone');
  if (!mark || !zone) return false;
  const a = mark.getBoundingClientRect();
  const z = zone.getBoundingClientRect();
  if (z.width <= 0) return false;
  const c = a.left + a.width / 2;
  return c >= z.left - 2 && c <= z.right + 2;
}

/** Golpe (banco) o vuelta (cocina): la simulación solo sabe si fue bueno, flojo o a tiempo. */
function playSkill(env: UiEnv, moduleId: number, kind: 'martillo' | 'vuelta', card: Element | null): void {
  const sim = env.ctx.sim;
  const t = nowMs();
  if (!skillLive(env)) return;
  if (kind === 'martillo') {
    if (t - lastStrikeAt < STRIKE_GAP_MS) return;
    const good = beatOnGold(card);
    if (!sim.hammerStrike(moduleId, good).ok) return;
    lastStrikeAt = good ? t : t + MISS_EXTRA_MS;
    skillFx = { id: ++skillFxSeq, moduleId, cls: good ? 'bien' : 'flojo', at: t };
    // El golpe flojo: «clonc» de chapa (la simulación pone el suyo; este es el de la interfaz).
    if (!good) env.ctx.bus.emit('sfx', { name: 'herramienta_falla', pitch: 1.15 });
  } else {
    if (!sim.flipFood(moduleId).ok) return;
    skillFx = { id: ++skillFxSeq, moduleId, cls: 'perfecto', at: t };
  }
  env.refresh();
}

/**
 * Teclas de las estaciones de fabricar (antes de que el panel use la tecla para su cursor y de que el
 * juego salte o cierre): Espacio, Intro y E golpean o voltean mientras se ve el minijuego; con las
 * recetas a la vista, E fabrica la elegida (si no se puede, meneo y sonido de error). Se engancha una
 * sola vez.
 */
let skillKeysBound = false;
let skillKeyEnv: UiEnv | null = null;
/** Última vez que una tecla jugó (o se tragó tras acabar el trabajo), en ms. */
let skillKeyAt = -Infinity;
/**
 * Al acabar el trabajo vuelven las recetas con el botón de fabricar: la tecla que seguía el ritmo del
 * martillo no debe encargar otro sin querer. Hasta este tiempo sin pulsar, se traga.
 */
const SKILL_KEY_GRACE_MS = 900;

/** ¿Se puede jugar ahora? Ni en pausa, ni con un menú encima, ni fuera del modo de juego. */
function skillLive(env: UiEnv | null): boolean {
  const c = env?.ctx as { paused?: boolean; mode?: string; ui?: { menuOpen?: boolean } } | undefined;
  return !!c && !c.paused && !c.ui?.menuOpen && (!c.mode || c.mode === 'play');
}

/** Fabricar sin material: burbuja del material tachado (game/thought.ts) y su ficha que tiembla. */
function missingFx(env: UiEnv | null, item: string): void {
  const inter = (env?.ctx as { interaction?: { think?: (t: ReturnType<typeof thoughtFor>) => boolean } } | undefined)?.interaction;
  if (inter?.think?.(thoughtFor('falta', { item }))) hudReact('chip', item);
}

/**
 * «Fabricar» o «Cocinar» en gris (clic o E): suena el «no», el botón se menea y, si es que falta
 * material, el gatito lo piensa (la burbuja sale sobre su ficha) y la ficha tiembla en rojo.
 */
function denyGo(env: UiEnv | null, go: Element | null): void {
  env?.ctx.bus.emit('sfx', { name: 'ui_error' });
  if (!go || typeof go.closest !== 'function') return;
  keyPressFx(go, true);
  const miss = go.closest('.wb')?.querySelector('.wb-mat.short[data-item]')?.getAttribute('data-item');
  if (miss) missingFx(env, miss);
}

/** Aplastamiento (o meneo, si no se puede) de lo pulsado con el teclado. */
function keyPressFx(el: Element, denied: boolean): void {
  const cls = denied ? 'nav-deny' : 'nav-press';
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  window.setTimeout(() => el.classList.remove(cls), 260);
}

function bindSkillKeys(env: UiEnv): void {
  skillKeyEnv = env;
  if (skillKeysBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof window.addEventListener !== 'function' || typeof document.querySelector !== 'function') return;
  skillKeysBound = true;
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      const isE = e.code === 'KeyE';
      if (e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'NumpadEnter' && !isE) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) return;
      let el: HTMLElement | null = null;
      let wb: HTMLElement | null = null;
      try {
        el = document.querySelector<HTMLElement>('.ui-panels .st-now .st-skill[data-skill]');
        wb = document.querySelector<HTMLElement>('.ui-panels .pn .wb');
      } catch {
        return;
      }
      if (!el) {
        // Recién acabado (o ya volteado), con la estación aún abierta: la pulsación de más no cae en
        // «Fabricar» ni cierra el panel.
        if (wb && nowMs() - skillKeyAt < SKILL_KEY_GRACE_MS) {
          skillKeyAt = nowMs();
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        if (!isE || !wb || !skillLive(skillKeyEnv)) return;
        // E en la estación: fabrica la receta elegida; sin nada que hacer, meneo (no cierra: Esc).
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (doneFx && wb.querySelector('.wb-done')) {
          // E durante el «¡Hecho!»: se salta la celebración y vuelve ya (sin pitido de error).
          doneFx = null;
          skillKeyEnv?.refresh();
          return;
        }
        const go = wb.querySelector<HTMLButtonElement>('.wb-go');
        if (go && go.getAttribute('aria-disabled') !== 'true') keyPressFx(go, false);
        if (go) go.click();
        else {
          skillKeyEnv?.ctx.bus.emit('sfx', { name: 'ui_error' });
          keyPressFx(wb.querySelector('.wb-flip-wait') ?? wb, true);
        }
        return;
      }
      if (!skillLive(skillKeyEnv)) return;
      // Intro respeta el aro de latón si lo llevaste a otro botón del panel (Cancelar, la leña…): si
      // no, con un trabajo tuyo en marcha no se podían pulsar con el teclado. Espacio y E juegan siempre.
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        const cur = document.querySelector('.ui-panels .pn .nav-on');
        if (cur && !cur.closest('.st-now') && !cur.matches('.rc-row')) return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) {
        skillKeyAt = nowMs();
        keyPressFx(el, false);
        el.click();
      }
    },
    true,
  );
}

/** Aviso del fogón sin leña en la mochila (ya no se pinta: la ficha de la leña sale en rojo con «0»). */
export const NO_WOOD_TEXT = 'Tu mochila no tiene madera';

/** Pasos del tutorial que se hacen dentro de un panel de estación: receta que se preselecciona y consejo. */
const STATION_TUTORIAL: Record<string, { step: string; recipe: string; text: string }> = {
  banco_trabajo: { step: 'fabricar', recipe: 'cana', text: 'Fabricar ×1' },
  cocina: { step: 'cocinar', recipe: 'pescado_asado', text: 'Madera al fogón · Cocinar ×1' },
};

/** Consejo del tutorial pendiente para esta estación (null si ya se hizo o los consejos están ocultos). */
export function stationTutorial(env: UiEnv, m: ModuleInstance): { recipe: string; text: string } | null {
  const t = STATION_TUTORIAL[m.type];
  const st = env.ctx.sim.state;
  if (!t || !env.ctx.settings.tutorial || st.tutorial.dismissed || st.tutorial.done.includes(t.step)) return null;
  return t;
}

/** Fila compacta de la bandeja/despensa: clic coge la pila. */
function trayRow(env: UiEnv, m: ModuleInstance, max: number, cols = max): VNode {
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'inventory' };
  const inv = m.inventory;
  if (!inv) return empty('Sin bandeja');
  const slots = inv.slots.slice(0, max);
  const more = inv.slots.slice(max).filter((s) => !!s).length;
  return h(
    'div',
    { class: 'tray' },
    h(
      'div',
      { class: 'slot-grid', style: `--cols:${cols}` },
      slots.map((s, i) => slot(env, { ref, index: i, stack: s, ...moveSlotOpts(env, ref, i, { kind: 'player' }, 'coger') })),
    ),
    more ? h('div', { class: 'wb-tray-more' }, `+${more}`) : null,
  );
}

/** Dibujo de la boca del fogón: dos leños cruzados y una llama (que se anima al arder). */
const FUEL_ART =
  '<svg viewBox="0 0 56 46"><g class="fa-flame"><path d="M28 6c6 8 12 12 12 22a12 12 0 0 1-24 0c0-6 4-9 5-14 2 4 4 5 5 6 1-5 0-9 2-14z" fill="#ffb02e" stroke="#12233a" stroke-width="2.5"/><path d="M28 20c3 4 5 6 5 10a5 5 0 0 1-10 0c0-3 2-5 5-10z" fill="#fff1a8"/></g>' +
  '<g stroke="#12233a" stroke-width="2.5"><rect x="6" y="32" width="44" height="9" rx="4.5" fill="#a2652f" transform="rotate(-10 28 36)"/><rect x="6" y="32" width="44" height="9" rx="4.5" fill="#c27a3c" transform="rotate(10 28 36)"/></g>' +
  '<g fill="#f1c48c"><circle cx="9" cy="39" r="2.5"/><circle cx="47" cy="39" r="2.5"/></g></svg>';

/** Unidades que echa el botón de combustible con Mayús (o el botón ×5). */
export const FUEL_BATCH = 5;

/**
 * Echa `n` unidades de `id` (madera o bidones) de tu inventario a la ranura de combustible.
 * Toma de varias pilas si hace falta y nunca mueve más de lo pedido. Devuelve las unidades echadas.
 */
export function addFuel(env: UiEnv, m: ModuleInstance, id: string, n: number): number {
  const sim = env.ctx.sim;
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'fuel' };
  const pinv = sim.state.player.inventory;
  let left = Math.max(0, Math.floor(n));
  let fail: { ok: boolean; msg?: string } | null = null;
  // Primero las pilas de la mochila (las últimas): la barra rápida se queda como está.
  for (let i = pinv.slots.length - 1; i >= 0 && left > 0; i--) {
    const s = pinv.slots[i];
    if (!s || s.id !== id) continue;
    const before = s.qty;
    const take = Math.min(left, before);
    const r = sim.moveItem({ kind: 'player' }, i, ref, undefined, take);
    if (!r.ok) {
      fail = r;
      break;
    }
    const after = pinv.slots[i];
    const moved = after && after.id === id ? before - after.qty : before;
    left -= moved;
    if (moved < take) {
      fail = r;
      break;
    }
  }
  const done = Math.max(0, Math.floor(n) - left);
  if (done > 0) {
    const where = m.type === 'cocina' ? 'al fogón' : 'al generador';
    const extra = fail ? ': no cabe más' : '';
    env.act({ ok: true, msg: `Echas ${qtyName(id, done)} ${where}${extra}` }, 'info');
  } else env.act(fail ?? { ok: false, msg: `No llevas ${id === 'madera' ? 'madera' : 'bidones'} encima` }, 'info');
  return done;
}

/** Ranura(s) de combustible con su autonomía y botones para echar leña o un bidón. */
function fuelBox(env: UiEnv, m: ModuleInstance, title: string): VNode {
  const sim = env.ctx.sim;
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'fuel' };
  const inv = m.fuelInv;
  const mins = fuelMinutes(m);
  const pinv = sim.state.player.inventory;
  const fuels = ['madera', 'combustible'].filter((id) => countItem(pinv, id) > 0);
  // Con la mejora (fuelEfficiency) cada unidad da más minutos de fuego.
  const eff = moduleMult(m, 'fuelEfficiency');
  const each = (id: string): string => duration((ITEMS[id]?.fuel ?? 0) * eff);
  return section(
    h('span', { class: 'sec-row' }, h('span', null, gl('fire'), title), m.fuelBurn > 0.01 && m.powered ? chip('Encendido', 'good', 'fire') : null),
    h(
      'div',
      { class: cx('fuel', m.fuelBurn > 0.01 && m.powered && 'lit') },
      // La boca del fogón con sus leños (y la llama, si arde).
      h('span', { class: 'fuel-art', 'aria-hidden': 'true', html: FUEL_ART }),
      inv
        ? h(
            'div',
            { class: 'slot-grid', style: `--cols:${inv.slots.length}` },
            inv.slots.map((s, i) =>
              slot(env, {
                ref,
                index: i,
                stack: s,
                placeholder: 'fire',
                emptyTitle: 'Arrastra aquí madera o un bidón de combustible',
                ...moveSlotOpts(env, ref, i, { kind: 'player' }, 'sacar'),
                hints: ['Clic: sacar todo · Clic derecho: la mitad · Mantén pulsado: de una en una'],
              }),
            ),
          )
        : null,
      h('div', { class: 'fuel-info', title: `Cada madera: ${each('madera')} · cada bidón: ${each('combustible')}${eff > 1.001 ? ` (mejorado ×${num(eff, 1)})` : ''}. Lo que eches al fuego ya no cuenta para fabricar ni construir.` }, h('b', { class: mins > 0 ? '' : 'warn' }, gl('clock'), mins > 0 ? ` ${duration(mins)}` : ' Sin combustible')),
    ),
    h(
      'div',
      { class: 'fuel-btns' },
      fuels.length
        ? fuels.map((id) =>
            h(
              'span',
              { key: id, class: 'fuel-add' },
              btn(`Echar ${id === 'madera' ? 'madera' : 'un bidón'} (${countItem(pinv, id)})`, (e) => addFuel(env, m, id, e.shiftKey ? FUEL_BATCH : 1), {
                small: true,
                title: `Echa 1 (${each(id)})`,
              }),
              btn(`×${FUEL_BATCH}`, () => addFuel(env, m, id, FUEL_BATCH), { small: true, title: `Echa ${FUEL_BATCH} de golpe` }),
            ),
          )
        : h('span', { class: 'faint small' }, NO_WOOD_TEXT),
    ),
  );
}


/* ================================================================== */
/* Huerto                                                              */
/* ================================================================== */

const SEEDS = ['semilla_hortaliza', 'semilla_lino'];

function gardenBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const sky = moduleHasSky(sim, m);
  const lamps = hasGrowLamps(sim, m);
  const light = plotLight(sim, m);
  const u = sim.state.utilities;
  const pinv = sim.state.player.inventory;
  const seeds = SEEDS.filter((id) => countItem(pinv, id) > 0);
  const picking = env.ps.seedFor ?? null;

  const cards = m.plots.map((p, i) => {
    const crop = p.crop ? CROPS[p.crop] : undefined;
    const ready = !!crop && !p.dead && p.growth >= 1;
    const cropIcon = crop ? (ready ? crop.yield[0]?.id : crop.seed) : null;
    const actions: VInput[] = [];
    if (p.dead) actions.push(btn('Retirar plantas secas', () => env.act(sim.tendPlot(m.id, i), 'info'), { small: true, glyph: 'trash' }));
    else if (p.pest && !ready) actions.push(btn('Quitar la plaga', () => env.act(sim.tendPlot(m.id, i), 'good'), { small: true, glyph: 'bug', primary: true }));
    if (ready) actions.push(btn('Cosechar', () => env.act(sim.harvest(m.id, i), 'good'), { small: true, primary: true, glyph: 'sprout' }));
    if (!p.crop && !p.pest && !p.dead) {
      actions.push(
        btn(picking === i ? 'Cancelar' : 'Plantar', () => {
          env.ps.seedFor = picking === i ? null : i;
          env.refresh();
        }, { small: true, primary: picking !== i, glyph: 'sprout', disabled: !seeds.length, title: seeds.length ? 'Elige la semilla' : 'No llevas semillas: cógelas del almacén' }),
      );
    }
    const dryFrac = crop && p.dryHours > 0 ? Math.min(1, p.dryHours / crop.dryHoursToDie) : 0;
    return h(
      'div',
      { key: i, class: cx('plot', ready && 'ready', p.dead && 'dead', p.pest && 'pest', !p.crop && 'vacant') },
      h('div', { class: 'plot-head' }, h('span', { class: 'plot-n' }, `Bancal ${i + 1}`), p.pest ? chip('Plaga', 'danger', 'bug') : null, ready ? chip('¡Listo!', 'good', 'check') : null),
      h(
        'div',
        { class: 'plot-main' },
        cropIcon ? icon(cropIcon, 'ico plot-ico') : h('div', { class: 'plot-soil' }, gl('sprout')),
        h(
          'div',
          { class: 'plot-info' },
          h('b', null, crop ? crop.name : 'Vacío'),
          h('div', { class: 'faint small' }, sim.plotStatus(m.id, i)),
          crop && !p.dead ? meter('Crecimiento', `${Math.floor(p.growth * 100)} %`, p.growth, 'var(--good)') : null,
          crop && !p.dead && !ready ? meter([gl('drop'), 'Sin agua'], p.dryHours > 0.05 ? `${num(p.dryHours, 1)} / ${crop.dryHoursToDie} h` : 'Regado', dryFrac, dryFrac > 0.5 ? 'var(--danger)' : 'var(--thirst)') : null,
        ),
      ),
      picking === i
        ? h(
            'div',
            { class: 'seed-pick' },
            seeds.map((id) => btn([icon(id, 'ico ico-sm'), `${itemName(id)} (${countItem(pinv, id)})`], () => {
              env.ps.seedFor = null;
              env.act(sim.plant(m.id, i, id), 'good');
            }, { small: true, key: id })),
          )
        : null,
      actions.length ? h('div', { class: 'plot-actions' }, actions) : null,
    );
  });

  const lightText = sky ? `A cielo abierto: ${pct(light)} de luz (de noche crecen al 30 %)` : lamps ? (m.on && m.powered ? `Lámparas de cultivo: ${pct(light)}` : 'Lámparas apagadas o sin energía: no crecen') : 'Interior sin luz: necesita el plano de lámparas de cultivo';
  return h(
    'div',
    { class: 'garden' },
    h(
      'div',
      { class: 'garden-info' },
      h('span', { class: cx('gi', light > 0 ? 'good' : 'warn') }, gl('sun'), lightText),
      h('span', { class: cx('gi', u.waterL > 1 ? '' : 'warn') }, gl('drop'), `Agua de la red: ${Math.floor(u.waterL)}/${Math.round(u.water.capacityL)} L${sky && sim.state.weather.rain > 0.2 ? ' · la lluvia riega' : ''}`),
      lamps ? powerSwitch(env, m, 'Lámparas de cultivo') : null,
    ),
    h('div', { class: 'plots' }, cards),
    h('div', { class: 'help-line' }, helpTip('Las semillas se toman de tu inventario y los cultivos beben de los depósitos. E sobre un bancal: cosechar o limpiar; mantén E: este panel.')),
  );
}

/* ================================================================== */
/* Agua                                                                */
/* ================================================================== */

function tankGauge(env: UiEnv): VNode {
  const u = env.ctx.sim.state.utilities;
  const frac = u.water.capacityL > 0 ? u.waterL / u.water.capacityL : 0;
  return h(
    'div',
    { class: 'gauge' },
    h('div', { class: 'gauge-tube' }, h('i', { style: { height: `${Math.round(Math.min(1, frac) * 1000) / 10}%` } }), h('span', null, `${Math.floor(u.waterL)} L`)),
    h('div', { class: 'gauge-cap faint small' }, `de ${Math.round(u.water.capacityL)} L`),
  );
}

function waterKv(env: UiEnv): VNode {
  const u = env.ctx.sim.state.utilities;
  const net = u.water.inPerHour - u.water.outPerHour;
  return h('div', { class: 'kv' }, kvRow('Entrada', `${num(u.water.inPerHour, 1)} L/h`), kvRow('Consumo y pérdidas', `${num(u.water.outPerHour, 1)} L/h`), kvRow('Balance', h('span', { class: net < -0.05 ? 'warn' : net > 0.05 ? 'good' : '' }, `${net >= 0 ? '+' : '−'}${num(Math.abs(net), 1)} L/h`)));
}

/**
 * Aviso de lo que se perdería al desmontar el módulo ahora (agua que ya no cabe en el resto de
 * depósitos o carga que no cabe en el resto de baterías), o null si no se pierde nada.
 */
export function demolishLossNote(env: UiEnv, m: ModuleInstance): VNode | null {
  let l: ReturnType<typeof demolishLosses>;
  try {
    l = demolishLosses(env.ctx.sim, m);
  } catch {
    return null;
  }
  const parts: string[] = [];
  if (l.waterLossL >= 0.5) parts.push(`se perderían ${Math.round(l.waterLossL)} L de agua (${l.waterCapacityAfterL > 0 ? `la capacidad bajaría a ${Math.round(l.waterCapacityAfterL)} L` : 'no quedaría ningún depósito para beber'})`);
  if (l.batteryLossKWh >= 0.5) parts.push(`se perderían ${Math.round(l.batteryLossKWh)} kWh de carga (${l.batteryCapacityAfterKWh > 0 ? `la capacidad bajaría a ${Math.round(l.batteryCapacityAfterKWh)} kWh` : 'no quedaría ninguna batería'})`);
  if (!parts.length) return null;
  // A la vista, solo la cifra que se perdería; la frase completa, al pasar el ratón.
  const short = [l.waterLossL >= 0.5 ? `−${Math.round(l.waterLossL)} L` : null, l.batteryLossKWh >= 0.5 ? `−${Math.round(l.batteryLossKWh)} kWh` : null].filter(Boolean).join(' · ');
  return h('span', { class: 'faint small demolish-loss', title: `Si lo desmontas ahora, ${parts.join(' y ')}.` }, gl('trash'), ` ${short}`);
}

/** Atajos del depósito sin pasar por este panel (los mismos que da el aviso de interacción). */
const TANK_SHORTCUTS = 'E ante el depósito: beber · R: llenar una botella · Mantén E: abrir este panel.';

function tankBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const u = sim.state.utilities;
  const p = sim.state.player;
  const bottles = countItem(p.inventory, 'agua_potable');
  const empty0 = u.waterL < WATER_PER_DRINK;
  return h(
    'div',
    { class: 'utility' },
    tankGauge(env),
    h(
      'div',
      { class: 'util-main' },
      waterKv(env),
      m.leak ? h('div', { class: 'note warn' }, gl('leak'), 'Fuga: −6 L/h') : null,
      h(
        'div',
        { class: 'util-actions' },
        btn('Beber', () => env.act(sim.drinkFromTank(), 'good'), { primary: true, glyph: 'thirst', disabled: empty0 || p.needs.thirst >= 99, title: p.needs.thirst >= 99 ? 'No tienes sed' : '1 L: sed +40' }),
        btn(`Llenar botella${bottles ? ` (tienes ${bottles})` : ''}`, () => env.act(sim.fillBottle(), 'good'), { glyph: 'drop', disabled: empty0, title: '1 L del depósito → 1 Botella de agua' }),
      ),
      empty0 ? h('div', { class: 'note warn', title: 'Recoge lluvia, destila agua de mar en la cocina o construye una potabilizadora' }, gl('alert'), 'Depósitos vacíos') : null,
      h(
        'div',
        { class: 'help-line' },
        helpTip(`Todos los depósitos y colectores comparten la red de agua potable del barco. Este depósito aporta ${Math.round(moduleStat(m, 'waterCapacity'))} L de capacidad. ${TANK_SHORTCUTS}`),
        demolishLossNote(env, m),
      ),
    ),
  );
}

function collectorBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const rain = sim.state.weather.rain;
  const sky = moduleHasSky(sim, m);
  const rate = sky && m.status === 'active' && m.fire <= 0 ? moduleStat(m, 'waterGen') * rain : 0;
  return h(
    'div',
    { class: 'utility' },
    tankGauge(env),
    h(
      'div',
      { class: 'util-main' },
      h('div', { class: 'big-stat' }, gl('rain'), h('b', null, `${num(rate, 1)} L/h`), h('span', { class: 'muted' }, rate > 0 ? 'recogiendo lluvia' : rain > 0 ? 'no le llega la lluvia' : 'esperando lluvia')),
      h('div', { class: 'kv' }, kvRow('Lluvia', pct(rain)), kvRow('A cielo abierto', sky ? 'Sí' : 'No (algo lo cubre)'), kvRow('Capacidad extra', `${Math.round(moduleStat(m, 'waterCapacity'))} L`), kvRow('Con lluvia fuerte', `${num(moduleStat(m, 'waterGen'), 1)} L/h`)),
      waterKv(env),
      demolishLossNote(env, m),
    ),
  );
}

function purifierBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const u = sim.state.utilities;
  const full = u.waterL >= u.water.capacityL - 0.05;
  const working = m.on && m.powered && m.status === 'active' && m.fire <= 0 && !full;
  const rate = working ? moduleStat(m, 'waterGen') * conditionFactor(m) * u.power.satisfaction : 0;
  return h(
    'div',
    { class: 'utility' },
    tankGauge(env),
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('filter'), h('b', null, `${num(rate, 1)} L/h`), h('span', { class: 'muted' }, working ? 'potabilizando agua de mar' : full ? 'depósitos llenos: en espera' : !m.on ? 'apagada' : 'parada')),
      h('div', { class: 'kv' }, kvRow('Máximo', `${num(moduleStat(m, 'waterGen'), 1)} L/h`), kvRow('Consumo', `${num(moduleStat(m, 'powerUse'), 1)} kW al trabajar`), kvRow('Suministro eléctrico', pct(u.power.satisfaction))),
      waterKv(env),
    ),
  );
}

/* ================================================================== */
/* Energía                                                             */
/* ================================================================== */

function genKw(env: UiEnv, m: ModuleInstance): number {
  return env.ctx.sim.powerBreakdown().find((b) => b.moduleId === m.id)?.kw ?? 0;
}

function gridKv(env: UiEnv): VNode {
  const u = env.ctx.sim.state.utilities;
  return h(
    'div',
    { class: 'kv' },
    kvRow('Generación total', `${num(u.power.generation, 1)} kW`),
    kvRow('Demanda total', `${num(u.power.demand, 1)} kW`),
    u.power.capacityKWh > 0 ? kvRow('Baterías', `${num(u.batteryKWh, 1)} / ${Math.round(u.power.capacityKWh)} kWh`) : null,
  );
}

function generatorBody(env: UiEnv, m: ModuleInstance): VNode {
  const kw = genKw(env, m);
  return h(
    'div',
    { class: 'utility two' },
    h('div', { class: 'util-main' }, powerSwitch(env, m), h('div', { class: 'big-stat' }, gl('power'), h('b', null, `${num(kw, 1)} kW`), h('span', { class: 'muted' }, m.powered ? 'en marcha' : m.on ? 'en reposo: arranca cuando falta energía o hay baterías por cargar' : 'apagado')), h('div', { class: 'faint small' }, `Máximo ${num(moduleStat(m, 'powerGen') * conditionFactor(m), 1)} kW${m.condition < 50 ? ' (dañado: −30 %)' : ''}.`), gridKv(env)),
    h('div', { class: 'util-side' }, fuelBox(env, m, 'Combustible')),
  );
}

function batteryBody(env: UiEnv, m: ModuleInstance): VNode {
  const u = env.ctx.sim.state.utilities;
  const frac = u.power.capacityKWh > 0 ? u.batteryKWh / u.power.capacityKWh : 0;
  const flow = u.power.generation - u.power.demand;
  return h(
    'div',
    { class: 'utility' },
    h('div', { class: 'gauge battery' }, h('div', { class: 'gauge-tube' }, h('i', { style: { height: `${Math.round(Math.min(1, frac) * 1000) / 10}%` } }), h('span', null, pct(frac))), h('div', { class: 'gauge-cap faint small' }, `${num(u.batteryKWh, 1)} kWh`)),
    h(
      'div',
      { class: 'util-main' },
      h('div', { class: 'big-stat' }, gl('battery'), h('b', null, flow > 0.05 && frac < 0.999 ? 'Cargando' : flow < -0.05 && u.batteryKWh > 0.01 ? 'Descargando' : 'En reposo'), h('span', { class: 'muted' }, `${num(Math.abs(flow), 1)} kW de ${flow >= 0 ? 'excedente' : 'déficit'}`)),
      helpTip(`Este banco guarda ${Math.round(moduleStat(m, 'batteryKWh'))} kWh y entrega hasta 10 kW.${m.status === 'broken' ? ' Averiado: desconectado de la red.' : ''}`),
      gridKv(env),
      demolishLossNote(env, m),
    ),
  );
}

function solarBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const kw = genKw(env, m);
  return h(
    'div',
    { class: 'utility two' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('solar'), h('b', null, `${num(kw, 2)} kW`), h('span', { class: 'muted' }, `de ${num(moduleStat(m, 'powerGen'), 1)} kW máximos`)),
      h('div', { class: 'kv' }, kvRow('Luz del día', pct(daylight(sim.state.time))), kvRow('Nubes', pct(sim.state.weather.cloudiness)), kvRow('A cielo abierto', moduleHasSky(sim, m) ? 'Sí' : 'No')),
    ),
    h('div', { class: 'util-side' }, section('Red eléctrica', gridKv(env))),
  );
}

function motorBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const active = m.on && m.powered && m.status === 'active' && m.fire <= 0;
  return h(
    'div',
    { class: 'utility two' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('propeller'), h('b', null, active ? `+${num(moduleStat(m, 'speedBonus'), 1)} nudos` : 'Parado'), h('span', { class: 'muted' }, `Velocidad actual: ${num(sim.state.voyage.speed, 1)} nudos`)),
      helpTip(`Consume ${num(moduleStat(m, 'powerUse'), 1)} kW mientras navegamos (no al estar fondeados). A pleno rendimiento da +${num(moduleStat(m, 'speedBonus'), 1)} nudos.`),
    ),
    h('div', { class: 'util-side' }, section('Red eléctrica', gridKv(env))),
  );
}

/* ================================================================== */
/* Otros módulos                                                       */
/* ================================================================== */

function genericBody(env: UiEnv, m: ModuleInstance, _def: ModuleDef): VNode {
  const sim = env.ctx.sim;
  const comfort = moduleStat(m, 'comfort');
  const heal = moduleMult(m, 'healMult');
  // Las camas solo descansan más por encima del confort de una cama básica (`bedComfortBonus`).
  const rest = moduleDef(m.type).healingBeds ? 0 : bedComfortBonus(m);
  const comfortTitle =
    rest > 0
      ? `Confort ${comfort}: mejora el ánimo de quien duerme o pasa aquí su tiempo libre, y sus camas dan +${num(rest, 0)} de energía por hora durmiendo`
      : `Confort ${comfort}: mejora el ánimo de quien duerme o pasa aquí su tiempo libre`;
  const beds = m.beds.map((b, i) => {
    const who = b === 'player' ? 'Tú' : b ? (sim.state.npcs.find((n) => n.id === b)?.name ?? '—') : 'Libre';
    return h('li', { key: i }, gl('bed'), h('span', { class: 'ml-name' }, `Cama ${i + 1}`), h('span', { class: cx('ml-val', !b && 'faint') }, who));
  });
  return h(
    'div',
    { class: 'generic' },
    beds.length ? section('Camas', h('ul', { class: 'mini-list' }, beds)) : null,
    comfort
      ? h(
          'div',
          { class: 'faint small comfort-line', title: comfortTitle },
          'Confort: ',
          h('span', { class: 'comfort-stars' }, Array.from({ length: Math.min(6, Math.round(comfort)) }, (_, i) => h('span', { key: `s${i}`, class: 'gl', html: glyph('star') }))),
          ` (${num(comfort, 0)})`,
        )
      : null,
    heal > 1.001 ? h('div', { class: 'faint small', title: `Se cura ×${num(heal, 1)} más rápido en sus camillas` }, gl('medical'), ` ×${num(heal, 1)}`) : null,
    powerSwitch(env, m),
  );
}

/* ================================================================== */
/* Producción automática: vivero de peces y grúa de rescate            */
/* ================================================================== */

/** Bandeja de salida con «Recoger» (vivero, grúa), como en el banco. */
function outputTray(env: UiEnv, m: ModuleInstance, note: string, max = 6, cols = 6): VNode {
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'inventory' };
  const used = m.inventory ? m.inventory.slots.filter((s) => !!s).length : 0;
  return section(
    h('span', { class: 'sec-row', title: note }, h('span', null, gl('box'), 'Bandeja'), btn('Recoger', () => takeAllFrom(env, ref), { small: true, disabled: used === 0 })),
    trayRow(env, m, max, cols),
  );
}

function viveroBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const vs = viveroStatus(sim, m.id);
  const u = sim.state.utilities;
  const tone = !vs ? 'dim' : vs.working ? 'good' : /llena/i.test(vs.status) ? 'info' : 'warn';
  return h(
    'div',
    { class: 'utility two' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('fish'), h('b', null, vs?.status ?? '—'), h('span', { class: 'muted' }, vs ? `un pescado cada ${duration(vs.minutesPerItem)} a pleno rendimiento` : '')),
      vs ? meter('Siguiente pescado', vs.working && vs.etaMin !== null ? `${pct(vs.progress)} · ≈ ${duration(vs.etaMin)}` : pct(vs.progress), vs.progress, tone === 'good' ? 'var(--sea)' : 'var(--ink-faint)') : null,
      h(
        'div',
        { class: 'kv' },
        kvRow('En la bandeja', vs ? `${vs.stock} / ${vs.capacity} pescados` : '—'),
        kvRow('Consumo', `${num(moduleStat(m, 'powerUse'), 1)} kW mientras cría`),
        kvRow('Suministro eléctrico', pct(u.power.satisfaction)),
      ),
      vs && vs.stock >= vs.capacity && vs.capacity > 0 ? h('div', { class: 'note warn' }, gl('alert'), 'Bandeja llena') : null,
    ),
    h('div', { class: 'util-side' }, outputTray(env, m, 'Clic para coger el pescado; los habitantes también lo llevan al almacén.')),
  );
}

/** Texto de la fase de la grúa para la barra de progreso. */
const GRUA_PHASE: Record<string, string> = {
  izando: 'Izando la carga',
  recargando: 'Recogiendo cable',
  enganchando: 'Lanzando el gancho',
  esperando: 'Lista para lanzar',
  llena: 'Sin sitio para la carga',
  tormenta: 'Recogida por la tormenta',
  parada: 'Parada',
};

/**
 * Línea «Objetivo» del panel de la grúa: el resto que engancha y a qué distancia; mientras sube una
 * carga o recoge el cable no hay objetivo, pero si quedan restos a su alcance se dice que irá a por
 * el más cercano (y no «ninguno», que contradiría la fila de restos a su alcance).
 */
export function gruaObjective(gs: Pick<GruaStatus, 'phase' | 'target' | 'inRange'>, dist: number | null, working: boolean): string {
  if (gs.target) return `${DEBRIS_NAMES[gs.target.kind]} a ${Math.round(dist ?? 0)} m`;
  if (!working) return '—';
  if (gs.phase === 'izando') return 'Subiendo la carga a bordo';
  if (gs.inRange > 0) return gs.phase === 'recargando' ? 'El más cercano, en cuanto recoja el cable' : 'El más cercano de su costado';
  return 'Ninguno a su alcance';
}

function gruaBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const gs = sim.gruaStatus(m.id);
  if (!gs) return empty('Esta grúa no responde.');
  const side = gs.side < 0 ? 'babor' : 'estribor';
  const target = gs.target;
  const dist = target ? Math.hypot(target.pos.x - gs.origin.x, target.pos.z - gs.origin.z) : null;
  const working = gs.phase !== 'parada' && gs.phase !== 'tormenta' && gs.phase !== 'llena';
  const showBar = gs.phase === 'izando' || gs.phase === 'recargando' || gs.phase === 'enganchando';
  return h(
    'div',
    { class: 'utility two' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('crane'), h('b', null, gs.status), h('span', { class: 'muted' }, `trabaja por ${side} · alcance ${Math.round(gs.range)} m`)),
      showBar ? meter(GRUA_PHASE[gs.phase] ?? gs.phase, gs.etaMin !== null && gs.etaMin > 0.5 ? `≈ ${duration(gs.etaMin)}` : pct(gs.progress), gs.progress, 'var(--accent)') : null,
      h(
        'div',
        { class: 'kv' },
        kvRow('Objetivo', gruaObjective(gs, dist, working)),
        kvRow(`Restos a su alcance (${side})`, String(gs.inRange)),
        kvRow('Ritmo', gs.rate > 0 ? `×${num(gs.rate, 2)}` : 'Parada'),
        kvRow('Consumo', `${num(moduleStat(m, 'powerUse'), 1)} kW encendida`),
      ),
      gs.phase === 'tormenta' ? h('div', { class: 'note warn' }, gl('storm'), 'Recogida por la tormenta') : null,
      gs.phase === 'llena' ? h('div', { class: 'note warn' }, gl('alert'), 'Todo lleno: solo náufragos') : null,
      helpTip('Engancha sola el resto más cercano de su costado, y antes que nada las balsas con náufragos.'),
    ),
    h('div', { class: 'util-side' }, outputTray(env, m, 'Lo que rescata espera aquí (si no cabe, va al almacén); los habitantes también lo llevan allí.', 12, 6)),
  );
}

/* ================================================================== */
/* Radar y radio                                                       */
/* ================================================================== */

function radarBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const st = sim.state;
  const active = m.status === 'active' && m.fire <= 0 && m.on && m.powered;
  const status = m.status === 'broken' ? 'Averiado' : m.fire > 0 ? '¡Ardiendo!' : !m.on ? 'Apagado' : !m.powered ? 'Sin energía' : 'Vigilando el horizonte';
  const baro = barometer(sim);
  const sightings = [...st.voyage.sightings].filter((s) => s.expiresAt > st.time).sort((a, b) => a.distance - b.distance);
  const radio = radioMessages(st.log, 5);
  return h(
    'div',
    { class: 'utility two radar-panel' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('radar'), h('b', { class: active ? '' : 'warn' }, status), h('span', { class: 'muted' }, active ? 'avistamientos 1 h antes · tormentas 3 h antes' : 'encendido y con energía avisa antes')),
      h('div', { class: 'kv' }, kvRow('Barómetro', baro.text), kvRow('Consumo', `${num(moduleStat(m, 'powerUse'), 1)} kW encendido`)),
      section(
        h('span', null, gl('eye'), 'Avistamientos'),
        sightings.length
          ? h(
              'ul',
              { class: 'mini-list' },
              sightings.map((s) =>
                h(
                  'li',
                  { key: s.id },
                  gl(SIGHTING_GLYPH[s.kind] ?? 'eye'),
                  h('span', { class: 'ml-name' }, s.name),
                  h('span', { class: 'ml-val muted' }, `${s.side < 0 ? 'babor' : 'estribor'} · ${Math.round(s.distance)} m · ${duration(s.expiresAt - st.time)} a la vista`),
                ),
              ),
            )
          : empty(active ? 'Nada a la vista' : 'Radar apagado', 'eye'),
      ),
    ),
    h(
      'div',
      { class: 'util-side' },
      section(
        h('span', null, gl('radio'), 'Radio'),
        radio.length
          ? h(
              'ol',
              { class: 'radio-list' },
              radio.map((r, i) => h('li', { key: `${r.at}-${i}` }, h('span', { class: 'log-at' }, agoText(r.at, st.time)), h('span', { class: 'radio-text' }, r.text))),
            )
          : empty(active ? 'Estática…' : 'Radio apagada', 'radio'),
      ),
    ),
  );
}
