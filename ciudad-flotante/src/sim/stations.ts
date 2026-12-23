/**
 * [AGENTE sim-economy] FABRICACIÓN, COCINA Y CULTIVOS (docs/SISTEMAS.md §7).
 *
 * - Estación por tipo de módulo: banco_trabajo → banco, taller → taller, cocina → cocina,
 *   ahumadero → ahumadero; sin módulo → a mano (instantáneo).
 * - Los ingredientes se pagan con el inventario del jugador y luego con almacenes y bandejas
 *   (`payInventories`). Los habitantes (`by: 'npc'`) pagan solo con los almacenes.
 * - Cola de hasta 8 trabajos por estación; se paga al encolar y se devuelve al cancelar. Los
 *   encargos del jugador van delante de los de los habitantes (`by: 'npc'`), que conservan su avance.
 * - El primer trabajo avanza `dt × velocidad` (en el banco, el primero de los gatitos: lo tuyo va a
 *   martillazos, ver abajo): banco y ahumadero siempre (×1; el ahumadero no tiene
 *   ranura de combustible: la leña es un ingrediente de la receta), taller con energía
 *   (× satisfacción) o, sin electricidad, a mano a `WORKSHOP_HAND_SPEED` (el torno y la prensa a
 *   manivela: el primer plano sirve desde el día 1 y el generador lo hace ir 4 veces más rápido),
 *   cocina quemando combustible de su ranura (si se acaba, se pausa y avisa).
 *   La velocidad se multiplica por la mejora (`workSpeed`) y la cocina mejorada gasta menos
 *   combustible (`fuelEfficiency`, ver `runOnFuel`).
 * - Lo que encarga el jugador va al terminar directo a su inventario (las herramientas, a la barra
 *   rápida); lo que no cabe y lo de los habitantes (`by: 'npc'`) sigue el camino de siempre.
 * - Productos → bandeja de la estación → almacén → caja junto a la estación (nunca se pierden). Las
 *   cajas se dejan siempre en un punto transitable (`safeDropPoint`): nunca sobre el hueco de una
 *   escalera, en una rampa ni dentro de un mueble.
 * - Con habilidad (ronda 8: el minijuego decide). En el banco, lo que encargas TÚ no avanza con el
 *   tiempo: solo con martillazos en la zona dorada (`hammerStrike`, con espera entre golpes). Cada
 *   pieza pide `hammerHitsFor(r)` golpes buenos (3 a 7 según su tiempo); el flojo no avanza nada.
 *   Sin golpes no se fabrica nunca: la pieza espera en la cola con su avance y el banco sigue con lo
 *   de los gatitos. En la cocina, tu plato que se voltea se asa hasta el final de su ventana
 *   (`flipWindow`) y ahí espera, sin gastar leña, a que le des la vuelta (`flipFood`): a tiempo sale
 *   antes (`FLIP_BONUS`), tarde sin adelanto. El ritmo es de la interfaz; aquí no hay azar.
 * - Una estación averiada no trabaja, salvo que sea una estructura (banco de trabajo) y el trabajo
 *   sea su propio repuesto (kit de reparación): así nunca queda bloqueada sin salida.
 * - Huerto: luz (cielo abierto: 30 % de noche, 100 % de día; interior: lámparas con energía),
 *   agua de la red (a cielo abierto la lluvia riega y ahorra depósito), horas sin agua, muerte,
 *   plaga y maduración. Los cultivos maduros esperan a la cosecha sin gastar agua. Las mejoras del
 *   huerto beben menos (`waterUseMult`) y crecen más rápido (`growthMult`).
 * - Vivero de peces: encendido y con energía cría 1 pescado crudo cada `VIVERO_MINUTES` min
 *   (÷ `workSpeed` con la mejora, × satisfacción × desgaste) en su bandeja hasta llenarla; lleno se
 *   para y avisa una vez (se rearma al recoger el pescado). El avance se guarda en
 *   `m.prodProgress` (minutos hacia la pieza siguiente).
 */
import { CROPS, cropForSeed, type CropDef } from '../data/crops';
import { ITEMS } from '../data/items';
import { moduleDef } from '../data/modules';
import { RECIPES, recipesFor, type RecipeDef, type StationKind } from '../data/recipes';
import { HOTBAR_SLOTS, SHIP_ORIGIN_X } from './constants';
import { NAV_RES } from './nav';
import { forwardOf, STEP_HEIGHT } from './physics';
import { depositToStorage, findModule, giveToPlayer, itemName, payInventories, spawnCrate, stacksText } from './helpers';
import { addItem, addItemPreferring, consume, countItem, missingFor, spaceFor } from './inventory';
import { moduleMult } from './moduleStats';
import { halfWidthM, levelOfY, moduleCenter } from './ship';
import type { ActionResult, Simulation } from './Simulation';
import { daylight } from './time';
import { markTutorial } from './tutorial';
import type { CraftJob, ItemId, ItemStack, ModuleInstance, PlotState, Vec3 } from './types';
import {
  agree,
  clearWarn,
  conditionFactor,
  finite,
  fuelMinutes,
  hasFuel,
  hasGrowLamps,
  isFeminineName,
  isOperational,
  isPluralName,
  markWarned,
  moduleHasSky,
  repairNeeds,
  runOnFuel,
  VIVERO_ITEM,
  VIVERO_MINUTES,
  viveroHasRoom,
  warnOnce,
  withArticle,
} from './utilities';

/* ------------------------------------------------------------------ */
/* Datos y tipos                                                       */
/* ------------------------------------------------------------------ */

/** Trabajos máximos en la cola de una estación. */
export const MAX_QUEUE = 8;
/** Luz mínima de un huerto a cielo abierto por la noche (fracción del ritmo de día). */
export const NIGHT_GROWTH = 0.3;
/** Horas sin agua a partir de las que se avisa de que el huerto se seca. */
const DRY_WARN_HOURS = 3;
/** Intensidad de lluvia que basta para regar por completo un huerto a cielo abierto. */
export const RAIN_WATERS = 0.5;
/**
 * Ritmo del taller sin electricidad (o con tan poca que no arranca): el torno y la prensa a
 * manivela. Con energía trabaja a velocidad × satisfacción, nunca por debajo de este ritmo.
 */
export const WORKSHOP_HAND_SPEED = 0.25;

/** Estación de cada tipo de módulo. */
export const STATION_OF_MODULE: Readonly<Record<string, StationKind>> = {
  banco_trabajo: 'banco',
  taller: 'taller',
  cocina: 'cocina',
  ahumadero: 'ahumadero',
};

/** Estaciones que preparan comida (sonido de «cocinado» y paso «cocinar» del tutorial). */
const FOOD_STATIONS: ReadonlySet<StationKind> = new Set(['cocina', 'ahumadero']);

/** "en el banco de trabajo", "en la cocina"… */
export const STATION_PLACE: Readonly<Record<StationKind, string>> = {
  mano: 'a mano',
  banco: 'el banco de trabajo',
  taller: 'el taller',
  cocina: 'la cocina',
  ahumadero: 'el ahumadero',
};

/** Quién realiza la acción: el jugador (por defecto) o un habitante (paga con los almacenes). */
export interface EconomyActor {
  by?: 'player' | 'npc';
}

/**
 * Trabajo de cola con autor y, del minijuego, el minuto del último martillazo (`hitAt`), los golpes
 * buenos que lleva la pieza (`hits`, ronda 8) y si el guiso ya tuvo su vuelta (`flip`). Campos
 * opcionales: los guardados antiguos no los tienen y se validan al leerlos (`lastHit`, `hitsOf`,
 * `flipped`), así que un valor raro nunca rompe la cola. (El `ham` de la ronda 6 ya no se usa.)
 */
type Job = CraftJob & { by?: 'npc'; hitAt?: number; flip?: boolean; hits?: number };

export interface RecipeAvailability {
  recipe: RecipeDef;
  locked: boolean;
  canCraft: boolean;
  missing: Record<ItemId, number>;
  /** Motivo por el que no se puede fabricar ahora (null si se puede). */
  reason: string | null;
  /** Estación donde se fabrica. */
  station: StationKind;
}

export interface StationStatus {
  kind: StationKind;
  /** Hay un trabajo avanzando ahora mismo. */
  working: boolean;
  /** Velocidad actual (1 = normal). */
  speed: number;
  /** Texto de estado: "Trabajando", "Apagado", "Sin energía", "Sin combustible", "Averiado"… */
  status: string;
  /** Minutos de combustión que quedan (cocina) o null. */
  fuelMinutes: number | null;
  /**
   * Cola en orden de trabajo. Tus encargos del banco (ronda 8) van a martillazos: `etaMin` null y,
   * además, `hits` (golpes buenos que lleva) y `need` (los que pide, `hammerHitsFor`).
   */
  jobs: { index: number; recipe: RecipeDef; progress: number; etaMin: number | null; byNpc: boolean; hits?: number; need?: number }[];
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const fail = (msg: string): ActionResult => ({ ok: false, msg });

export function stationKindOf(m: ModuleInstance | undefined | null): StationKind | null {
  if (!m) return null;
  return STATION_OF_MODULE[m.type] ?? null;
}

/** Nombre del plano que concede una clave de desbloqueo. */
export function blueprintName(unlockKey: string): string {
  for (const it of Object.values(ITEMS)) if (it.unlocks === unlockKey) return it.name;
  return 'plano correspondiente';
}

function isLocked(sim: Simulation, r: RecipeDef): boolean {
  return !!r.unlock && !sim.state.unlocks.includes(r.unlock);
}

function units(outputs: Record<ItemId, number>): number {
  let n = 0;
  for (const q of Object.values(outputs)) n += q;
  return n;
}

/**
 * ¿Se puede hacer esta receta en la estación aunque esté averiada? Solo en una estructura (banco de
 * trabajo, no una máquina) y si la receta produce el repuesto que la repara: un banco roto aún
 * sirve para clavar un kit de reparación con el que arreglarlo (si no, quedaría bloqueado).
 */
export function craftableWhileBroken(m: ModuleInstance, r: RecipeDef | undefined): boolean {
  if (!r || m.status !== 'broken' || moduleDef(m.type).machine) return false;
  return (r.outputs[repairNeeds(m.type).part] ?? 0) > 0;
}

/** Motivo por el que una estación no admite trabajos ahora (o null). Con `r`, para esa receta. */
function stationBlocker(m: ModuleInstance, r?: RecipeDef): string | null {
  const name = moduleDef(m.type).name;
  if (m.status === 'construction') return `${withArticle(name, true)} aún está en obras`;
  if (m.status === 'broken' && !craftableWhileBroken(m, r)) {
    const why = m.brokenReason ? ` (${m.brokenReason.toLowerCase()})` : '';
    return `${withArticle(name, true)} está ${agree(name, 'averiado')}${why}: repára${isFeminineName(name) ? 'la' : 'lo'} primero`;
  }
  if (m.fire > 0) return `¡${withArticle(name, true)} está ardiendo!`;
  if (m.queue.length >= MAX_QUEUE) return `La cola está llena (máx. ${MAX_QUEUE})`;
  return null;
}

/** Nombre para el aviso de "listo": las recetas con nombre de verbo usan su primer producto. */
function productName(r: RecipeDef): string {
  const first = r.name.split(/\s+/)[0] ?? '';
  if (/(ar|er|ir)$/i.test(first)) {
    const out = Object.keys(r.outputs)[0];
    if (out) return itemName(out);
  }
  return r.name;
}

/* ------------------------------------------------------------------ */
/* Puntos transitables (cajas y recolocación de personas)              */
/* ------------------------------------------------------------------ */

/** Radio en planta de una caja suelta (0,62 m de lado girada al azar: media diagonal ≈ 0,44 m). */
export const CRATE_RADIUS = 0.45;
/** Media huella de la caja: sus cuatro esquinas deben apoyar en el mismo suelo (no colgar de un hueco). */
const CRATE_HALF = 0.31;

/** Nodos de la rejilla de navegación alcanzables desde la cubierta (caché por rejilla). */
const reachCache = new WeakMap<object, Uint8Array | null>();

function reachableNodes(sim: Simulation): Uint8Array | null {
  const nav = sim.nav;
  if (reachCache.has(nav)) return reachCache.get(nav) ?? null;
  const start = nav.nearestWalkable(sim.collision.safeSpawn(), 6);
  const seen = start ? nav.reachableFrom(start) : null;
  reachCache.set(nav, seen);
  return seen;
}

/**
 * ¿Se puede dejar una caja aquí? Suelo plano (ni rampa ni hueco de escalera) justo a la altura del
 * punto bajo toda la caja y sin muebles ni paredes encima.
 */
export function isValidDropPoint(sim: Simulation, p: Vec3): boolean {
  if (![p.x, p.y, p.z].every(Number.isFinite)) return false;
  const col = sim.collision;
  for (const [dx, dz] of [[0, 0], [-CRATE_HALF, -CRATE_HALF], [CRATE_HALF, -CRATE_HALF], [-CRATE_HALF, CRATE_HALF], [CRATE_HALF, CRATE_HALF]] as const) {
    const q = { x: p.x + dx, y: p.y, z: p.z + dz };
    const cell = col.cellOf(q);
    if (!cell || !cell.walkable || cell.kind === 'stairLow' || cell.kind === 'stairHigh') return false;
    const g = col.groundAt(q.x, q.z, p.y + 0.05);
    if (g === null || Math.abs(g - p.y) > 0.05) return false;
  }
  return col.isFree(p.x, p.z, p.y, CRATE_RADIUS);
}

/** ¿Una persona de radio `radius` puede estar de pie aquí (con suelo bajo los pies y sin chocar)? */
export function standsOn(sim: Simulation, p: Vec3, radius: number): boolean {
  if (![p.x, p.y, p.z].every(Number.isFinite)) return false;
  const col = sim.collision;
  const g = col.groundAt(p.x, p.z, p.y);
  if (g === null || p.y - g > STEP_HEIGHT) return false;
  return col.isFree(p.x, p.z, g, radius);
}

/**
 * Nodo transitable de la rejilla de navegación, alcanzable desde la cubierta, más cercano a `pos`
 * que cumpla `ok`. Busca primero en el nivel del punto y luego en los demás. null si no hay.
 */
export function nearestSpot(sim: Simulation, pos: Vec3, ok: (p: Vec3) => boolean, maxRadius = 12): Vec3 | null {
  const nav = sim.nav;
  const seen = reachableNodes(sim);
  const lv0 = Math.max(0, Math.min(nav.levels - 1, levelOfY(Number.isFinite(pos.y) ? pos.y : 0)));
  const ci = Math.max(0, Math.min(nav.nx - 1, Math.floor(((Number.isFinite(pos.x) ? pos.x : 0) + SHIP_ORIGIN_X) / NAV_RES)));
  const cj = Math.max(0, Math.min(nav.nz - 1, Math.floor(((Number.isFinite(pos.z) ? pos.z : 0) + halfWidthM(sim.layout.width)) / NAV_RES)));
  const maxR = Math.ceil(maxRadius / NAV_RES);
  const levels = Array.from({ length: nav.levels }, (_, l) => l).sort((a, b) => Math.abs(a - lv0) - Math.abs(b - lv0));
  for (const lv of levels) {
    let best: Vec3 | null = null;
    let bestD = Infinity;
    let foundAt = -1;
    for (let r = 0; r <= maxR; r++) {
      // Un anillo más tras el primer hallazgo: puede haber un nodo más cerca en línea recta.
      if (best && r > foundAt + 1) break;
      for (let di = -r; di <= r; di++) {
        for (let dj = -r; dj <= r; dj++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = ci + di;
          const j = cj + dj;
          if (!nav.isWalk(lv, i, j)) continue;
          if (seen && !seen[nav.gid(lv, i, j)]) continue;
          const p = nav.worldOf({ level: lv, i, j });
          const d = (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 + 0.25 * (p.y - pos.y) ** 2;
          if (d >= bestD || !ok(p)) continue;
          best = p;
          bestD = d;
          if (foundAt < 0) foundAt = r;
        }
      }
    }
    if (best) {
      // Altura exacta de la superficie (la rejilla guarda alturas en coma flotante de 32 bits).
      const g = sim.collision.groundAt(best.x, best.z, best.y + 0.05);
      return { x: best.x, y: g !== null && Math.abs(g - best.y) < 0.05 ? g : best.y, z: best.z };
    }
  }
  return null;
}

/**
 * Punto donde dejar una caja cerca de `pos`: el propio punto si es válido o el punto transitable
 * más cercano (nunca sobre el hueco de una escalera, en una rampa ni dentro de un mueble).
 */
export function safeDropPoint(sim: Simulation, pos: Vec3): Vec3 {
  if (isValidDropPoint(sim, pos)) return { x: pos.x, y: pos.y, z: pos.z };
  const spot = nearestSpot(sim, pos, (p) => isValidDropPoint(sim, p));
  if (spot) return spot;
  const s = sim.collision.safeSpawn();
  return { x: s.x, y: s.y, z: s.z };
}

/** Punto delante del mueble principal de la estación (para dejar cajas), o el centro del módulo. */
export function stationDropPoint(sim: Simulation, m: ModuleInstance): Vec3 {
  const layout = sim.layout;
  const c = moduleCenter(m, sim.state.ship.width);
  const prop = layout.props.find((p) => p.moduleId === m.id && p.interact !== null);
  if (prop) {
    const f = forwardOf(prop.yaw);
    const reach = Math.abs(f.x) * prop.hx + Math.abs(f.z) * prop.hz + 0.55;
    // A ras del suelo del módulo (algunos muebles se apoyan sobre otros: y > suelo).
    return safeDropPoint(sim, { x: prop.x + f.x * reach, y: c.y, z: prop.z + f.z * reach });
  }
  return safeDropPoint(sim, { x: c.x, y: c.y, z: c.z });
}

/**
 * Guarda productos: bandeja de la estación → almacenes → caja junto a la estación.
 * Devuelve dónde acabó lo último que no cupo.
 */
function storeProducts(sim: Simulation, m: ModuleInstance, items: ItemStack[]): 'bandeja' | 'almacen' | 'caja' {
  let where: 'bandeja' | 'almacen' | 'caja' = 'bandeja';
  for (const s of items) {
    let left = m.inventory ? addItem(m.inventory, s.id, s.qty) : s.qty;
    if (left > 0) {
      left = depositToStorage(sim, s.id, left);
      if (where === 'bandeja') where = 'almacen';
    }
    if (left > 0) {
      spawnCrate(sim, stationDropPoint(sim, m), [{ id: s.id, qty: left }], `Productos: ${moduleDef(m.type).name}`);
      where = 'caja';
    }
  }
  return where;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function sfxAt(sim: Simulation, name: string, m: ModuleInstance): void {
  const c = moduleCenter(m, sim.state.ship.width);
  sim.bus.emit('sfx', { name, x: c.x, y: c.y + 1, z: c.z });
}

/* ------------------------------------------------------------------ */
/* Recetas                                                             */
/* ------------------------------------------------------------------ */

/** Recetas de una estación (o a mano si `moduleId` es null) con su disponibilidad. */
export function availableRecipes(sim: Simulation, moduleId: number | null): RecipeAvailability[] {
  let kind: StationKind = 'mano';
  let station: ModuleInstance | null = null;
  if (moduleId !== null) {
    const m = findModule(sim, moduleId);
    const k = stationKindOf(m);
    if (!m || !k) return [];
    kind = k;
    station = m;
  }
  const invs = payInventories(sim);
  return recipesFor(kind).map((recipe) => {
    const locked = isLocked(sim, recipe);
    const missing = missingFor(invs, recipe.inputs);
    const blocker = station ? stationBlocker(station, recipe) : null;
    let reason: string | null = null;
    if (locked) reason = `Necesitas el ${blueprintName(recipe.unlock!)}`;
    else if (blocker) reason = blocker;
    else if (Object.keys(missing).length) reason = `Faltan: ${stacksText(missing)}`;
    return { recipe, locked, canCraft: reason === null, missing, reason, station: kind };
  });
}

/** Fabricación instantánea a mano (recetas de estación 'mano'). */
export function craftByHand(sim: Simulation, recipeId: string): ActionResult {
  const r = RECIPES[recipeId];
  if (!r) return fail('Receta desconocida');
  if (r.station !== 'mano') return fail(`Hay que fabricarlo en ${STATION_PLACE[r.station]}`);
  if (isLocked(sim, r)) return fail(`Necesitas el ${blueprintName(r.unlock!)}`);
  const invs = payInventories(sim);
  const miss = missingFor(invs, r.inputs);
  if (Object.keys(miss).length) return fail(`Faltan: ${stacksText(miss)}`);
  consume(invs, r.inputs);
  let allFit = true;
  for (const [id, q] of Object.entries(r.outputs)) allFit = giveToPlayer(sim, id, q, true) && allFit;
  sim.state.player.stats.itemsCrafted += units(r.outputs);
  markTutorial(sim, 'fabricar');
  const p = sim.state.player.pos;
  sim.bus.emit('sfx', { name: 'fabricar', x: p.x, y: p.y + 1, z: p.z });
  return { ok: true, msg: `Fabricas ${stacksText(r.outputs)}${allFit ? '' : ' (no cabía todo: el resto está en una caja a tus pies)'}` };
}

/**
 * Encola `count` trabajos (se pagan al encolar). Si no alcanza para todos, encola los que pueda.
 * Con `{ by: 'npc' }` paga solo con los almacenes y no da avisos ni cuenta para el tutorial.
 */
export function queueCraft(sim: Simulation, moduleId: number, recipeId: string, count = 1, actor: EconomyActor = {}): ActionResult {
  const m = findModule(sim, moduleId);
  if (!m) return fail('Esa estación ya no existe');
  const kind = stationKindOf(m);
  if (!kind) return fail('Aquí no se puede fabricar');
  const r = RECIPES[recipeId];
  const blocker = stationBlocker(m, r);
  if (blocker) return fail(blocker);
  if (!r) return fail('Receta desconocida');
  if (r.station !== kind) return fail(r.station === 'mano' ? 'Esto se fabrica a mano' : `Esto se fabrica en ${STATION_PLACE[r.station]}`);
  if (isLocked(sim, r)) return fail(`Necesitas el ${blueprintName(r.unlock!)}`);
  const npc = actor.by === 'npc';
  const invs = payInventories(sim, !npc);
  const want = Math.max(1, Math.min(Math.floor(Number.isFinite(count) ? count : 1), MAX_QUEUE - m.queue.length));
  // Los encargos del jugador pasan delante de los de los habitantes (que conservan su avance).
  let at = npc ? m.queue.length : m.queue.findIndex((j) => (j as Job).by === 'npc');
  if (at < 0) at = m.queue.length;
  let n = 0;
  for (let i = 0; i < want; i++) {
    if (!consume(invs, r.inputs)) break;
    const job: Job = { recipeId: r.id, progress: 0 };
    if (npc) job.by = 'npc';
    m.queue.splice(at, 0, job);
    at++;
    n++;
  }
  if (n === 0) return fail(`Faltan: ${stacksText(missingFor(invs, r.inputs))}`);
  let msg = `En cola en ${STATION_PLACE[kind]}: ${r.name}${n > 1 ? ` ×${n}` : ''}`;
  if (n < want) msg += ` (solo alcanzaba para ${n})`;
  if (!npc) {
    // El taller sin energía avisa en el siguiente tick (con el estado de la red ya actualizado).
    if (kind === 'cocina' && !hasFuel(m)) {
      sim.notify('La cocina no tiene combustible: echa leña o un bidón en el fogón', 'warn');
      markWarned(sim, `stove:${m.id}`);
    }
    sfxAt(sim, 'encargo', m);
  }
  return { ok: true, msg };
}

/** Cancela un trabajo de la cola y devuelve los ingredientes al jugador (caja a sus pies si no caben). */
export function cancelCraft(sim: Simulation, moduleId: number, jobIndex: number): ActionResult {
  const m = findModule(sim, moduleId);
  if (!m) return fail('Esa estación ya no existe');
  const job = m.queue[jobIndex];
  if (!job) return fail('Ese trabajo ya no está en la cola');
  m.queue.splice(jobIndex, 1);
  const r = RECIPES[job.recipeId];
  if (!r) return { ok: true, msg: 'Trabajo cancelado' };
  let allFit = true;
  for (const [id, q] of Object.entries(r.inputs)) allFit = giveToPlayer(sim, id, q, true) && allFit;
  return { ok: true, msg: `Cancelado: ${r.name}. Recuperas ${stacksText(r.inputs)}${allFit ? '' : ' (lo que no cabía está en una caja a tus pies)'}` };
}

/** Multiplicador de velocidad de la mejora del módulo (1 = básico). */
function workSpeed(m: ModuleInstance): number {
  const w = moduleMult(m, 'workSpeed');
  return Number.isFinite(w) && w > 0 ? w : 1;
}

/**
 * Ritmo de la red eléctrica que aprovecha el taller (0..1): la satisfacción si recibe energía; si
 * no, 0 (entonces trabaja a mano).
 */
function workshopPower(sim: Simulation, m: ModuleInstance): number {
  return m.powered ? Math.max(0, Math.min(1, finite(sim.state.utilities.power.satisfaction))) : 0;
}

/** ¿El taller trabaja a mano ahora (encendido, terminado y sin electricidad suficiente)? */
export function workshopByHand(sim: Simulation, m: ModuleInstance): boolean {
  return m.type === 'taller' && m.status === 'active' && m.fire <= 0 && m.on && workshopPower(sim, m) < WORKSHOP_HAND_SPEED;
}

/**
 * Velocidad actual de una estación (0 = parada), con la mejora (`workSpeed`). No tiene en cuenta
 * el combustible. El taller encendido nunca se para del todo: sin electricidad va a mano.
 */
function stationSpeed(sim: Simulation, m: ModuleInstance, kind: StationKind): number {
  if (m.fire > 0) return 0;
  if (m.status === 'broken') return workIndex(m) >= 0 ? 1 : 0;
  if (m.status !== 'active') return 0;
  if (kind === 'taller') {
    if (!m.on) return 0;
    return Math.max(WORKSHOP_HAND_SPEED, workshopPower(sim, m)) * conditionFactor(m) * workSpeed(m);
  }
  return workSpeed(m);
}

/**
 * Trabajo de la cola que avanza ahora: el primero si la estación funciona; si es una estructura
 * averiada, el primero que sea su propio repuesto (`craftableWhileBroken`). Con `ok`, el primero de
 * esos que además lo cumpla (el banco: lo tuyo a martillazos, lo de los gatitos con el tiempo). -1 si ninguno.
 */
function workIndex(m: ModuleInstance, ok?: (j: Job) => boolean): number {
  if (!m.queue.length) return -1;
  if (m.status !== 'active' && m.status !== 'broken') return -1;
  return m.queue.findIndex((j) => (m.status === 'active' || craftableWhileBroken(m, RECIPES[j.recipeId])) && (!ok || ok(j as Job)));
}

/** ¿Es un encargo tuyo del banco? (va a martillazos: el tiempo no lo mueve) */
function hammered(kind: StationKind, j: Job): boolean {
  return kind === 'banco' && j.by !== 'npc';
}

/**
 * Trabajo que el TIEMPO hace avanzar ahora (`tickStation`): el que trabaja, salvo en el banco, que
 * salta lo tuyo (va a martillazos) y sigue con lo de los gatitos, y en la cocina, que salta tu plato
 * que espera la vuelta en el fuego (`waitsFlip`). -1 si ninguno.
 */
function timeIndex(m: ModuleInstance, kind: StationKind): number {
  // (Una receta desconocida, de un guardado de otra versión, sí la recoge el tick: se descarta.)
  if (kind === 'banco') return workIndex(m, (j) => !RECIPES[j.recipeId] || !hammered(kind, j));
  if (kind === 'cocina') return workIndex(m, (j) => !waitsFlip(j));
  return workIndex(m);
}

/**
 * ¿Este trabajo de la cola espera al jugador? (tu pieza del banco, que solo sale a martillazos, o tu
 * plato que espera la vuelta en el fuego). El tiempo no lo mueve: quien mire la cola para decidir
 * qué hacer (los gatitos: vigilar el fogón, ver si un repuesto ya se fabrica) debe saltarlo.
 */
export function waitsForPlayer(m: ModuleInstance, j: CraftJob): boolean {
  const kind = stationKindOf(m);
  if (kind === 'banco') return hammered(kind, j as Job) && !!RECIPES[j.recipeId];
  return kind === 'cocina' && waitsFlip(j as Job);
}

/** Estado de una estación para la UI (cola con progreso y tiempo restante). */
export function stationStatus(sim: Simulation, moduleId: number): StationStatus | null {
  const m = findModule(sim, moduleId);
  const kind = stationKindOf(m);
  if (!m || !kind) return null;
  let speed = stationSpeed(sim, m, kind);
  let status = 'En espera';
  const name = moduleDef(m.type).name;
  if (m.status === 'construction') status = 'En obras';
  else if (m.status === 'broken') {
    status = agree(name, 'Averiado');
    if (speed > 0 && m.fire <= 0) status += ': fabricando su repuesto';
  } else if (m.fire > 0) status = '¡Ardiendo!';
  else if (kind === 'taller' && !m.on) status = agree(name, 'Apagado');
  else if (m.queue.length) {
    // Porcentaje respecto al ritmo pleno de esta estación (con su mejora): lo que falta es energía o desgaste.
    const rel = speed / workSpeed(m);
    if (kind === 'cocina' && !hasFuel(m)) {
      status = 'Sin combustible';
      speed = 0;
    } else if (workshopByHand(sim, m)) status = `A mano, sin electricidad (${Math.round(rel * 100)} %)`;
    // Con tu pieza delante, el banco espera tus golpes (lo de los gatitos sigue por detrás).
    else if (hammered(kind, m.queue[0] as Job)) status = 'Esperando martillazos';
    // Tu plato al final de su ventana espera la vuelta en el fuego (sin gastar leña).
    else if (kind === 'cocina' && waitsFlip(m.queue[0] as Job)) status = 'Esperando la vuelta';
    else status = rel < 0.99 ? `Trabajando (${Math.round(rel * 100)} %)` : 'Trabajando';
  }
  let eta = 0;
  // El trabajo que de verdad avanza va primero: con el banco averiado, el kit de reparación aunque
  // no encabece la cola (la ficha enseña el primero). Cada uno conserva su `index` en la cola.
  const order = m.queue.map((_, i) => i);
  const wi = workIndex(m);
  if (wi > 0) order.unshift(...order.splice(wi, 1));
  const jobs = order.map((index) => {
    const j = m.queue[index]! as Job;
    const recipe = RECIPES[j.recipeId]!;
    const byNpc = j.by === 'npc';
    // Lo tuyo del banco no tiene hora: llega con tus golpes (y no retrasa lo de los gatitos).
    if (recipe && hammered(kind, j)) {
      const need = hammerHitsFor(recipe);
      const hits = hitsOf(j, recipe);
      return { index, recipe, progress: hits / need, etaMin: null, byNpc, hits, need };
    }
    // Tu plato que espera la vuelta tampoco: sin ella no avanza (ni retrasa lo de detrás).
    if (recipe && kind === 'cocina' && waitsFlip(j)) {
      return { index, recipe, progress: recipe.time > 0 ? Math.min(1, j.progress / recipe.time) : 1, etaMin: null, byNpc };
    }
    const left = recipe ? Math.max(0, recipe.time - j.progress) : 0;
    eta += left;
    return {
      index,
      recipe,
      progress: recipe && recipe.time > 0 ? Math.min(1, j.progress / recipe.time) : 1,
      etaMin: speed > 0 ? eta / speed : null,
      byNpc,
    };
  });
  return {
    kind,
    working: speed > 0 && m.queue.length > 0,
    speed,
    status,
    fuelMinutes: m.fuelInv ? Math.round(fuelMinutes(m)) : null,
    jobs: jobs.filter((j) => !!j.recipe),
  };
}

/** El fogón de la cocina está encendido (cocinando). Útil para el calor y la presentación. */
export function isStoveLit(m: ModuleInstance): boolean {
  return m.type === 'cocina' && m.status === 'active' && m.powered;
}

/* ------------------------------------------------------------------ */
/* Tick de estaciones                                                  */
/* ------------------------------------------------------------------ */

/** Lo recién hecho que va primero a la barra rápida (para empuñarlo o tomarlo con F), como «Recoger». */
const HOTBAR_FIRST = new Set(['herramienta', 'ropa', 'medicina', 'comida', 'bebida']);

/**
 * Lo que encargó el jugador va directo a su inventario (herramientas, ropa, medicinas, comida y
 * bebida, a la barra rápida; lo demás, a la mochila). Devuelve lo que no cupo y la ranura de la barra donde quedó el
 * primer producto (-1 si fue a la mochila o no cupo nada). Sin azar: el reparto es determinista.
 */
function deliverToPlayer(sim: Simulation, outputs: ItemStack[]): { rest: ItemStack[]; got: number; hotbar: number } {
  const inv = sim.state.player.inventory;
  const rest: ItemStack[] = [];
  let got = 0;
  let hotbar = -1;
  for (const s of outputs) {
    const before = inv.slots.map((x) => (x && x.id === s.id ? x.qty : 0));
    const bar = HOTBAR_FIRST.has(ITEMS[s.id]?.category ?? '');
    const left = bar ? addItemPreferring(inv, s.id, s.qty, 0, HOTBAR_SLOTS) : addItemPreferring(inv, s.id, s.qty, HOTBAR_SLOTS, inv.slots.length);
    if (s.qty - left > 0) {
      if (got === 0) {
        const at = inv.slots.findIndex((x, i) => !!x && x.id === s.id && x.qty > (before[i] ?? 0));
        if (at >= 0 && at < HOTBAR_SLOTS) hotbar = at;
      }
      got += s.qty - left;
    }
    if (left > 0) rest.push({ id: s.id, qty: left });
  }
  return { rest, got, hotbar };
}

function finishJob(sim: Simulation, m: ModuleInstance, kind: StationKind, r: RecipeDef, job: Job): void {
  const outputs: ItemStack[] = Object.entries(r.outputs).map(([id, qty]) => ({ id, qty }));
  sfxAt(sim, FOOD_STATIONS.has(kind) ? 'cocinado' : 'fabricado', m);
  // Lo de los habitantes espera en la bandeja (o el almacén) para quien lo recoja.
  if (job.by === 'npc') {
    storeProducts(sim, m, outputs);
    return;
  }
  const given = deliverToPlayer(sim, outputs);
  const where = given.rest.length ? storeProducts(sim, m, given.rest) : null;
  sim.state.player.stats.itemsCrafted += units(r.outputs);
  markTutorial(sim, FOOD_STATIONS.has(kind) ? 'cocinar' : 'fabricar');
  const name = productName(r);
  let text = `${name} ${agree(name, 'listo')} en ${STATION_PLACE[kind]}`;
  if (where === 'almacen') text += ' (bandeja llena: se ha guardado en el almacén)';
  else if (where === 'caja') text += ' (sin sitio: en una caja junto a la estación)';
  else if (where === 'bandeja') text += ` (mochila llena: en ${kind === 'cocina' ? 'la despensa' : 'la bandeja'})`;
  else if (given.hotbar >= 0) text += ` (a la barra · ${given.hotbar + 1})`;
  else text += ' (a la mochila)';
  sim.notify(text, 'good');
}

function tickStation(sim: Simulation, m: ModuleInstance, kind: StationKind, dt: number): void {
  let lit = false;
  const speed = m.queue.length ? stationSpeed(sim, m, kind) : 0;
  if (kind === 'taller' && m.status === 'active' && m.fire <= 0) {
    // Apagado con el interruptor no es lo mismo que sin energía (va a mano): cada caso, su aviso.
    if (!m.queue.length) {
      clearWarn(sim, `workshop-off:${m.id}`);
    } else if (!m.on) {
      const name = moduleDef(m.type).name;
      warnOnce(sim, `workshop-off:${m.id}`, `${withArticle(name, true)} está ${agree(name, 'apagado')}: enciénde${isFeminineName(name) ? 'la' : 'lo'} para seguir trabajando`, 'warn');
    } else {
      clearWarn(sim, `workshop-off:${m.id}`);
      // Una sola vez hasta que tenga electricidad: no es una avería, es el ritmo de la manivela.
      if (workshopByHand(sim, m)) {
        warnOnce(sim, `workshop:${m.id}`, 'Sin electricidad, el taller trabaja a mano y muy despacio: con energía irá hasta cuatro veces más rápido', 'info');
      } else clearWarn(sim, `workshop:${m.id}`);
    }
  }
  // Tus piezas del banco van a martillazos: un guardado viejo (sin `hits`) pasa a golpes por su avance.
  if (kind === 'banco') for (const j of m.queue as Job[]) if (hammered(kind, j)) settleHits(j);
  let time = dt;
  while (speed > 0 && time > 1e-9) {
    // En el banco, el tiempo salta lo tuyo; en la cocina, tu plato que espera la vuelta.
    const idx = timeIndex(m, kind);
    if (idx < 0) break;
    const job = m.queue[idx] as Job;
    const r = RECIPES[job.recipeId];
    if (!r) {
      m.queue.splice(idx, 1); // receta desconocida (guardado de otra versión)
      continue;
    }
    // Tu plato sin vuelta se asa solo hasta el final de su ventana: ahí espera en el fuego.
    const until = needsFlip(job, r) ? flipWindow(r).to : r.time;
    const need = Math.max(0, (until - job.progress) / speed);
    const work = Math.min(time, need);
    if (kind === 'cocina' && work > 0) {
      // Con la cocina mejorada cada minuto de leña da `fuelEfficiency` minutos de fuego.
      const burned = runOnFuel(m, work);
      if (burned > 0) lit = true;
      if (burned < work - 1e-9) {
        job.progress += burned * speed;
        warnOnce(sim, `stove:${m.id}`, `La cocina se ha quedado sin combustible: ${r.name} en pausa`, 'warn');
        break;
      }
      clearWarn(sim, `stove:${m.id}`);
    }
    job.progress += work * speed;
    time -= work;
    if (until < r.time) {
      // Llegó al final de la ventana: queda justo ahí, esperando la vuelta (sin gastar más leña).
      if (job.progress >= until - 1e-9) job.progress = until;
      continue;
    }
    if (job.progress >= r.time - 1e-9) {
      m.queue.splice(m.queue.indexOf(job), 1);
      finishJob(sim, m, kind, r, job);
    }
  }
  if (kind === 'cocina') m.powered = lit;
}

/* ------------------------------------------------------------------ */
/* Banco y cocina con habilidad (ronda 5; ronda 8: el minijuego decide) */
/* ------------------------------------------------------------------ */
/*
 * El ritmo (la marca que va y viene, el aro que se vacía) es presentación: la simulación solo
 * recibe «golpe bueno», «golpe flojo» o «vuelta». Sin azar y sin `sim.rng`. Solo cuenta lo que
 * encargaste tú (lo de los gatitos va a su ritmo). Ronda 8: lo tuyo del banco se fabrica SOLO a
 * martillazos (sin golpes no sale nunca) y tu plato no se termina sin su vuelta.
 */

/** Golpes buenos que pide una pieza como mínimo (la tornillería, 6 min) y como máximo (25 min o más). */
export const HAMMER_HITS_MIN = 3;
export const HAMMER_HITS_MAX = 7;
/** Espera entre golpes, en minutos de juego (0,45 s a velocidad normal): machacar el clic no sirve. */
export const HAMMER_COOLDOWN_MIN = 0.45;
/** La vuelta del guiso se abre un minuto antes de la mitad y dura estos minutos de fuego. */
export const FLIP_WINDOW_MIN = 3.5;
/** Una vuelta a tiempo deja el plato en su punto antes: adelanta esta fracción de su tiempo. */
export const FLIP_BONUS = 0.15;

/**
 * Golpes buenos que pide una pieza del banco según el tiempo de su receta: 3 a 7 (tornillería 3,
 * caña y martillo 4, kit de reparación 5, botiquín 6, abrigo 7).
 */
export function hammerHitsFor(r: RecipeDef): number {
  const t = Number.isFinite(r.time) && r.time > 0 ? r.time : 0;
  return Math.max(HAMMER_HITS_MIN, Math.min(HAMMER_HITS_MAX, Math.round(2 + t / 5)));
}

/**
 * Golpes buenos que lleva la pieza (0..need-1). Sin `hits` válido (un guardado de antes de la
 * ronda 8), los que corresponden a su avance, redondeando hacia abajo. Nunca la da por terminada:
 * la remata siempre un golpe.
 */
function hitsOf(job: Job, r: RecipeDef): number {
  const need = hammerHitsFor(r);
  const v = job.hits;
  const raw = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : r.time > 0 ? Math.floor((Math.max(0, finite(job.progress)) / r.time) * need + 1e-9) : 0;
  return Math.max(0, Math.min(need - 1, raw));
}

/** Deja la pieza en golpes enteros: `hits` válido y `progress = hits / need × tiempo`. */
function settleHits(job: Job): void {
  const r = RECIPES[job.recipeId];
  if (!r) return;
  const hits = hitsOf(job, r);
  job.hits = hits;
  job.progress = (hits / hammerHitsFor(r)) * r.time;
}

/** Minuto del último martillazo si es válido (número finito y no futuro); si no, null. */
function lastHit(job: Job, now: number): number | null {
  const t = job.hitAt;
  return typeof t === 'number' && Number.isFinite(t) && t <= now ? t : null;
}

/** ¿El guiso ya tuvo su vuelta? Solo vale `true` (un guardado con otra cosa cuenta como no). */
function flipped(job: Job): boolean {
  return job.flip === true;
}

/** ¿Se le da la vuelta a esta receta? Lo que se cocina para comer (destilar agua, no). */
export function flippable(r: RecipeDef | undefined): boolean {
  if (!r || r.station !== 'cocina') return false;
  const out = Object.keys(r.outputs)[0];
  return !!out && ITEMS[out]?.category === 'comida';
}

/** Ventana de la vuelta en minutos de avance de la receta: [from, to]. */
export function flipWindow(r: RecipeDef): { from: number; to: number } {
  const from = Math.max(0, r.time / 2 - 1);
  return { from, to: Math.max(from, Math.min(r.time - 0.5, from + FLIP_WINDOW_MIN)) };
}

/** ¿Tu plato aún pide su vuelta? (tuyo, de los que se voltean y sin vuelta todavía) */
function needsFlip(job: Job, r: RecipeDef | undefined): boolean {
  return !!r && job.by !== 'npc' && flippable(r) && !flipped(job);
}

/** ¿Tu plato espera la vuelta en el fuego? (llegó al final de su ventana sin ella: no avanza ni gasta leña) */
function waitsFlip(job: Job): boolean {
  const r = RECIPES[job.recipeId];
  return !!r && needsFlip(job, r) && Math.max(0, finite(job.progress)) >= flipWindow(r).to - 1e-9;
}

/**
 * Trabajo tuyo que se martillea o se voltea ahora en la estación, o null. En el banco, tu primera
 * pieza que pueda trabajarse (aunque detrás haya cosas de los gatitos); en la cocina, el plato que
 * trabaja, si es tuyo y hay fuego. La estación tiene que estar en marcha.
 */
function playerJob(sim: Simulation, m: ModuleInstance, kind: StationKind): Job | null {
  const p = sim.state.player;
  if (!p.alive || p.sleeping) return null;
  const idx = kind === 'banco' ? workIndex(m, (j) => hammered(kind, j) && !!RECIPES[j.recipeId]) : workIndex(m);
  if (idx < 0) return null;
  const job = m.queue[idx] as Job;
  if (job.by === 'npc' || !RECIPES[job.recipeId]) return null;
  if (stationSpeed(sim, m, kind) <= 0) return null;
  if (kind === 'cocina' && !hasFuel(m)) return null;
  return job;
}

/** Lo que el panel enseña del minijuego de la estación (null si ahora no hay ninguno). */
export type StationSkill =
  | { kind: 'martillo'; recipeId: string; coolLeft: number; hits: number; need: number }
  | { kind: 'vuelta'; recipeId: string; state: 'pronto' | 'abierta' | 'hecha' | 'pasada'; left: number };

/**
 * Minijuego disponible ahora: «martillo» en el banco mientras haya una pieza tuya (con la espera
 * que queda, en minutos, y los golpes buenos que lleva y pide) o «vuelta» en la cocina (con la
 * fracción de ventana que queda, 1 → 0; 'pasada' = tarde, pero aún se puede voltear).
 */
export function stationSkill(sim: Simulation, moduleId: number): StationSkill | null {
  const m = findModule(sim, moduleId);
  const kind = stationKindOf(m);
  if (!m || (kind !== 'banco' && kind !== 'cocina')) return null;
  const job = playerJob(sim, m, kind);
  const r = job ? RECIPES[job.recipeId] : undefined;
  if (!job || !r) return null;
  const now = sim.state.time;
  if (kind === 'banco') {
    const last = lastHit(job, now);
    const coolLeft = last === null ? 0 : Math.max(0, HAMMER_COOLDOWN_MIN - (now - last));
    return { kind: 'martillo', recipeId: r.id, coolLeft, hits: hitsOf(job, r), need: hammerHitsFor(r) };
  }
  if (!flippable(r)) return null;
  if (flipped(job)) return { kind: 'vuelta', recipeId: r.id, state: 'hecha', left: 0 };
  const w = flipWindow(r);
  const p = Math.max(0, finite(job.progress));
  if (p < w.from - 1e-9) return { kind: 'vuelta', recipeId: r.id, state: 'pronto', left: 1 };
  // Al final de la ventana el plato espera en el fuego: tarde, pero aún se puede voltear.
  if (p >= w.to - 1e-9) return { kind: 'vuelta', recipeId: r.id, state: 'pasada', left: 0 };
  const span = w.to - w.from;
  return { kind: 'vuelta', recipeId: r.id, state: 'abierta', left: span > 0 ? Math.max(0, Math.min(1, (w.to - p) / span)) : 0 };
}

/** Termina ya el trabajo si el golpe o la vuelta lo completó (como lo haría el tick). */
function finishIfDone(sim: Simulation, m: ModuleInstance, kind: StationKind, r: RecipeDef, job: Job): boolean {
  if (job.progress < r.time - 1e-9) return false;
  const at = m.queue.indexOf(job);
  if (at >= 0) m.queue.splice(at, 1);
  finishJob(sim, m, kind, r, job);
  return true;
}

/**
 * Un martillazo en el banco. Bueno (`good`, en la zona dorada): un golpe más a tu pieza
 * (`progress = golpes / hammerHitsFor × tiempo`); con el último, sale ya. Flojo: no avanza nada y
 * suena a golpe sordo. Los dos piden la espera `HAMMER_COOLDOWN_MIN` hasta el siguiente (que se
 * arrastra a la pieza siguiente si este golpe terminó la actual).
 */
export function hammerStrike(sim: Simulation, moduleId: number, good: boolean): ActionResult {
  const m = findModule(sim, moduleId);
  if (!m || stationKindOf(m) !== 'banco') return fail('Aquí no hay nada que martillar');
  const job = playerJob(sim, m, 'banco');
  const r = job ? RECIPES[job.recipeId] : undefined;
  if (!job || !r) return fail('No hay nada tuyo en el banco');
  const now = sim.state.time;
  const last = lastHit(job, now);
  if (last !== null && now - last < HAMMER_COOLDOWN_MIN - 1e-9) return fail('Espera');
  job.hitAt = now;
  if (!good) {
    settleHits(job);
    sfxAt(sim, 'herramienta_falla', m);
    return { ok: true };
  }
  const need = hammerHitsFor(r);
  const hits = hitsOf(job, r) + 1;
  job.hits = hits;
  job.progress = hits >= need ? r.time : (hits / need) * r.time;
  sfxAt(sim, 'martillo', m);
  if (finishIfDone(sim, m, 'banco', r, job)) {
    const next = playerJob(sim, m, 'banco');
    if (next) next.hitAt = now;
  }
  return { ok: true };
}

/**
 * «¡Dale la vuelta!» en la cocina: a tiempo (dentro de `flipWindow`) el plato sale en su punto y
 * antes (`FLIP_BONUS` de su tiempo). Tarde (el plato espera en el fuego al final de la ventana), la
 * vuelta sigue valiendo, sin adelanto: sin ella no se termina. Una sola vez por plato.
 */
export function flipFood(sim: Simulation, moduleId: number): ActionResult {
  const m = findModule(sim, moduleId);
  if (!m || stationKindOf(m) !== 'cocina') return fail('Aquí no hay nada que voltear');
  const job = playerJob(sim, m, 'cocina');
  const r = job ? RECIPES[job.recipeId] : undefined;
  if (!job || !r || !flippable(r)) return fail('No hay nada tuyo al fuego');
  if (flipped(job)) return fail('Ya tiene su vuelta');
  const w = flipWindow(r);
  const p = Math.max(0, finite(job.progress));
  if (p < w.from - 1e-9) return fail('Aún no');
  job.flip = true;
  const late = p >= w.to - 1e-9;
  job.progress = Math.min(r.time, late ? p : p + FLIP_BONUS * r.time);
  sfxAt(sim, late ? 'soltar' : 'pesca_perfecta', m);
  finishIfDone(sim, m, 'cocina', r, job);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Huerto                                                              */
/* ------------------------------------------------------------------ */

/** Luz efectiva 0..1 que recibe un huerto ahora mismo. */
export function plotLight(sim: Simulation, m: ModuleInstance): number {
  if (m.status !== 'active') return 0;
  if (moduleHasSky(sim, m)) return NIGHT_GROWTH + (1 - NIGHT_GROWTH) * daylight(sim.state.time);
  if (hasGrowLamps(sim, m) && m.on && m.powered) return sim.state.utilities.power.satisfaction;
  return 0;
}

/**
 * Por qué un huerto no recibe luz ahora mismo (null si la recibe): sin el plano de lámparas en un
 * interior, lámparas apagadas o sin energía.
 */
export function plotLightIssue(sim: Simulation, m: ModuleInstance): string | null {
  if (m.status !== 'active' || moduleHasSky(sim, m)) return null;
  if (!hasGrowLamps(sim, m)) return `aquí no llega el sol y falta el ${blueprintName('invernadero')}`;
  if (!m.on) return 'las lámparas de cultivo están apagadas';
  if (!m.powered || sim.state.utilities.power.satisfaction <= 0) return 'las lámparas de cultivo no tienen energía';
  return null;
}

function resetPlot(p: PlotState): void {
  p.crop = null;
  p.growth = 0;
  p.dryHours = 0;
  p.dead = false;
  p.pest = false;
}

function tickPlots(sim: Simulation, m: ModuleInstance, dt: number): void {
  if (m.status !== 'active') return;
  const hours = dt / 60;
  const u = sim.state.utilities;
  const light = plotLight(sim, m);
  // Mejoras: riego por goteo (bebe menos) y abono (crece más rápido).
  const waterMult = Math.max(0, finite(moduleMult(m, 'waterUseMult'), 1));
  const growthMult = Math.max(0, finite(moduleMult(m, 'growthMult'), 1));
  // A cielo abierto la lluvia riega: con lluvia moderada (≥ RAIN_WATERS) no hace falta agua de la red.
  const rainShare = moduleHasSky(sim, m) ? Math.min(1, Math.max(0, sim.state.weather.rain) / RAIN_WATERS) : 0;
  let thirsty = false;
  for (const p of m.plots) {
    if (!p.crop || p.dead) continue;
    const crop: CropDef | undefined = CROPS[p.crop];
    if (!crop) {
      resetPlot(p);
      continue;
    }
    if (p.growth >= 1) continue; // maduro: espera a la cosecha sin gastar agua
    const need = crop.waterPerHour * hours * waterMult;
    const fromRain = need * (Number.isFinite(rainShare) ? rainShare : 0);
    const got = Math.min(need - fromRain, Math.max(0, u.waterL));
    u.waterL -= got;
    const wet = need > 0 ? (fromRain + got) / need : 1;
    if (wet >= 0.999) p.dryHours = 0;
    else {
      p.dryHours += hours * (1 - wet);
      thirsty = true;
    }
    if (p.dryHours >= crop.dryHoursToDie) {
      p.dead = true;
      sim.log(`El cultivo de ${crop.name.toLowerCase()} se ha secado en el huerto`, 'warn');
      continue;
    }
    if (p.dryHours >= DRY_WARN_HOURS) {
      warnOnce(sim, `dry:${m.id}`, 'El huerto no recibe agua: las plantas se están secando', 'warn');
    }
    if (!p.pest && light > 0) {
      const before = p.growth;
      p.growth = Math.min(1, p.growth + (hours / crop.growHours) * light * wet * growthMult);
      if (before < 1 && p.growth >= 1) sim.notify(`Cosecha lista en el huerto: ${crop.name}`, 'good');
    }
  }
  if (!thirsty) clearWarn(sim, `dry:${m.id}`);
}

/** Texto de estado de una parcela para la UI. */
export function plotStatus(sim: Simulation, moduleId: number, plot: number): string {
  const m = findModule(sim, moduleId);
  const p = m?.plots[plot];
  if (!m || !p) return '';
  if (!p.crop) return p.pest ? 'Vacía (con plaga)' : 'Vacía';
  const crop = CROPS[p.crop];
  const name = crop?.name ?? p.crop;
  if (p.dead) return `${name}: ${agree(name, 'seco')}`;
  if (p.growth >= 1) return `${name}: ${agree(name, 'listo')} para cosechar`;
  const parts = [`${name}: ${Math.floor(p.growth * 100)} %`];
  if (p.pest) parts.push('¡plaga!');
  if (p.dryHours > 0.05) parts.push(`sin agua ${p.dryHours.toFixed(1)} h`);
  if (plotLight(sim, m) <= 0) {
    const issue = plotLightIssue(sim, m);
    parts.push(issue ? `sin luz: ${issue}` : 'sin luz');
  }
  return parts.join(' · ');
}

/* ------------------------------------------------------------------ */
/* Tick general                                                        */
/* ------------------------------------------------------------------ */

export function tickStations(sim: Simulation, dt: number): void {
  if (dt <= 0) return;
  for (const m of sim.state.ship.modules) {
    const kind = STATION_OF_MODULE[m.type];
    if (kind) {
      if (m.status === 'active' || (m.status === 'broken' && workIndex(m) >= 0)) tickStation(sim, m, kind, dt);
      else if (kind === 'cocina') m.powered = false;
    }
    if (m.plots.length) tickPlots(sim, m, dt);
    if (m.type === 'vivero') tickVivero(sim, m, dt);
  }
}

/* ------------------------------------------------------------------ */
/* Vivero de peces                                                     */
/* ------------------------------------------------------------------ */

/** Módulo con avance de producción guardado (vivero). */
type Producer = ModuleInstance & { prodProgress?: number };

/** Minutos por pieza del vivero a pleno rendimiento (con su mejora). */
export function viveroMinutesPerFish(m: ModuleInstance): number {
  return VIVERO_MINUTES / workSpeed(m);
}

/** Ritmo actual del vivero (0 = parado): energía × desgaste × mejora. */
function viveroSpeed(sim: Simulation, m: ModuleInstance): number {
  if (!isOperational(m) || !m.on || !m.powered || !viveroHasRoom(m)) return 0;
  return Math.max(0, Math.min(1, finite(sim.state.utilities.power.satisfaction))) * conditionFactor(m) * workSpeed(m);
}

function tickVivero(sim: Simulation, m: Producer, dt: number): void {
  if (!isOperational(m) || !m.on) return;
  const key = `vivero-full:${m.id}`;
  if (!viveroHasRoom(m)) {
    warnOnce(sim, key, `${withArticle(moduleDef(m.type).name, true)} está lleno: recoge el pescado de su bandeja para que siga criando`, 'info');
    return;
  }
  clearWarn(sim, key);
  const speed = viveroSpeed(sim, m);
  if (speed <= 0) return;
  let progress = Math.max(0, finite(m.prodProgress)) + dt * speed;
  while (progress >= VIVERO_MINUTES - 1e-9 && viveroHasRoom(m)) {
    addItem(m.inventory!, VIVERO_ITEM, 1);
    progress -= VIVERO_MINUTES;
  }
  // Lleno a mitad de paso: la pieza siguiente espera lista (no se acumulan más).
  m.prodProgress = Math.max(0, Math.min(progress, VIVERO_MINUTES));
}

export interface ProducerStatus {
  /** Piezas en la bandeja y cuántas caben como máximo. */
  stock: number;
  capacity: number;
  /** 0..1 hacia la pieza siguiente. */
  progress: number;
  /** Minutos hasta la pieza siguiente al ritmo actual (null si está parado). */
  etaMin: number | null;
  /** Minutos por pieza a pleno rendimiento (con la mejora). */
  minutesPerItem: number;
  /** Ritmo actual (1 = normal; 0 = parado). */
  speed: number;
  working: boolean;
  /** "Criando", "Criando (60 %)", "Bandeja llena", "Apagado", "Sin energía", "Averiado"… */
  status: string;
}

/** Estado del vivero de peces para la UI (null si no es un vivero). */
export function viveroStatus(sim: Simulation, moduleId: number): ProducerStatus | null {
  const m = findModule(sim, moduleId) as Producer | undefined;
  if (!m || m.type !== 'vivero') return null;
  const name = moduleDef(m.type).name;
  const stock = countItem(m.inventory, VIVERO_ITEM);
  // Lo que cabe en total (las ranuras con otros objetos no cuentan).
  const capacity = m.inventory ? stock + spaceFor(m.inventory, VIVERO_ITEM) : 0;
  const speed = viveroSpeed(sim, m);
  const progress = Math.max(0, Math.min(1, finite(m.prodProgress) / VIVERO_MINUTES));
  let status: string;
  if (m.status === 'construction') status = 'En obras';
  else if (m.status === 'broken') status = agree(name, 'Averiado');
  else if (m.fire > 0) status = '¡Ardiendo!';
  else if (!m.on) status = agree(name, 'Apagado');
  else if (!viveroHasRoom(m)) status = 'Bandeja llena';
  else if (speed <= 0) status = 'Sin energía';
  else {
    const rel = speed / workSpeed(m);
    status = rel < 0.99 ? `Criando (${Math.round(rel * 100)} %)` : 'Criando';
  }
  return {
    stock,
    capacity,
    progress,
    etaMin: speed > 0 ? ((1 - progress) * VIVERO_MINUTES) / speed : null,
    minutesPerItem: viveroMinutesPerFish(m),
    speed,
    working: speed > 0,
    status,
  };
}

/* ------------------------------------------------------------------ */
/* Comandos del huerto                                                 */
/* ------------------------------------------------------------------ */

function plotOf(sim: Simulation, moduleId: number, plot: number): { m: ModuleInstance; p: PlotState } | string {
  const m = findModule(sim, moduleId);
  if (!m || !m.plots.length) return 'Aquí no hay parcelas de cultivo';
  if (m.status === 'construction') return 'El huerto aún está en obras';
  const p = m.plots[plot];
  if (!p) return 'Esa parcela no existe';
  return { m, p };
}

/** Planta una semilla del inventario del jugador (o de los almacenes si lo hace un habitante). */
export function plant(sim: Simulation, moduleId: number, plot: number, seed: ItemId, actor: EconomyActor = {}): ActionResult {
  const ref = plotOf(sim, moduleId, plot);
  if (typeof ref === 'string') return fail(ref);
  const { m, p } = ref;
  if (p.dead) return fail('Retira primero las plantas secas');
  if (p.crop) return fail('Esa parcela ya está plantada');
  if (p.pest) return fail('Retira primero la plaga');
  const cropId = cropForSeed(seed);
  const crop = cropId ? CROPS[cropId] : undefined;
  if (!cropId || !crop) return fail(`${itemName(seed)}: eso no se puede plantar`);
  if (!moduleHasSky(sim, m) && !hasGrowLamps(sim, m)) {
    return fail(`Aquí no llega la luz del sol: necesitas el ${blueprintName('invernadero')}`);
  }
  const npc = actor.by === 'npc';
  const invs = npc ? payInventories(sim, false) : [sim.state.player.inventory];
  if (!consume(invs, { [seed]: 1 })) return fail(`No tienes ${lowerFirst(itemName(seed))}`);
  resetPlot(p);
  p.crop = cropId;
  if (!npc) markTutorial(sim, 'plantar');
  sfxAt(sim, 'plantar', m);
  let msg = `Plantas ${crop.name.toLowerCase()}`;
  // Si no va a crecer, se dice por qué (y qué hacer).
  const issue = plotLightIssue(sim, m);
  const many = isPluralName(crop.name);
  if (issue === 'las lámparas de cultivo están apagadas') msg += `. Enciende las lámparas de cultivo para que ${many ? 'crezcan' : 'crezca'}`;
  else if (issue) msg += `. No ${many ? 'crecerán' : 'crecerá'}: ${issue}`;
  if (sim.state.utilities.waterL <= 0.5) msg += '. ¡Ojo: los depósitos están vacíos y necesitarán agua!';
  return { ok: true, msg };
}

/** Cosecha una parcela madura: productos y semillas (azar con sim.rng) al jugador o a los almacenes. */
export function harvest(sim: Simulation, moduleId: number, plot: number, actor: EconomyActor = {}): ActionResult {
  const ref = plotOf(sim, moduleId, plot);
  if (typeof ref === 'string') return fail(ref);
  const { m, p } = ref;
  if (!p.crop) return fail('No hay nada plantado');
  if (p.dead) return fail('Las plantas están secas: retíralas');
  const crop = CROPS[p.crop];
  if (!crop) {
    resetPlot(p);
    return fail('Cultivo desconocido');
  }
  if (p.growth < 1) return fail(`Aún no está maduro (${Math.floor(p.growth * 100)} %)`);
  const items: ItemStack[] = [];
  for (const y of crop.yield) {
    const q = sim.rng.int(y.min, y.max);
    if (q > 0) items.push({ id: y.id, qty: q });
  }
  if (sim.rng.chance(crop.seedReturn.chance)) {
    const q = sim.rng.int(crop.seedReturn.min, crop.seedReturn.max);
    if (q > 0) items.push({ id: crop.seed, qty: q });
  }
  sim.syncRng(); // los dados de un comando también deben quedar en el guardado
  resetPlot(p);
  let note = '';
  if (actor.by === 'npc') {
    const left: ItemStack[] = [];
    for (const s of items) {
      const l = depositToStorage(sim, s.id, s.qty);
      if (l > 0) left.push({ id: s.id, qty: l });
    }
    if (left.length) spawnCrate(sim, safeDropPoint(sim, moduleCenter(m, sim.state.ship.width)), left, 'Cosecha');
  } else {
    let allFit = true;
    for (const s of items) allFit = giveToPlayer(sim, s.id, s.qty, true) && allFit;
    if (!allFit) note = ' (no cabía todo: el resto está en una caja a tus pies)';
  }
  sfxAt(sim, 'cosechar', m);
  return { ok: true, msg: `Cosechas ${stacksText(items)}${note}` };
}

/** Retira plantas muertas o una plaga de la parcela. */
export function tendPlot(sim: Simulation, moduleId: number, plot: number): ActionResult {
  const ref = plotOf(sim, moduleId, plot);
  if (typeof ref === 'string') return fail(ref);
  const { m, p } = ref;
  if (p.dead) {
    resetPlot(p);
    sfxAt(sim, 'cuidar', m);
    return { ok: true, msg: 'Retiras las plantas secas: la parcela queda libre' };
  }
  if (p.pest) {
    p.pest = false;
    sfxAt(sim, 'cuidar', m);
    return { ok: true, msg: 'Retiras la plaga de la parcela' };
  }
  return fail('Esta parcela no necesita cuidados');
}
