/**
 * PROGRESIÓN: RANGO DE LA CIUDAD, LOGROS Y RESUMEN DEL DÍA (metas a corto, medio y largo plazo).
 *
 *  - Rango (src/data/ranks.ts): de «Balsa a la deriva» a «Ciudad flotante». Cada rango pide cosas
 *    que se leen del estado (habitantes, instalaciones, ánimo medio, módulos, millas…). Se sube de
 *    uno en uno y nunca se baja; al subir se da la recompensa (objetos, a veces el siguiente plano y
 *    un adorno del barco) y se avisa a la interfaz (`PROGRESS_EVENT`, kind 'rango').
 *  - Logros (src/data/achievements.ts): cada uno mide una métrica y se consigue al llegar a su meta
 *    (kind 'logro'). Se guarda el minuto en que se consiguió.
 *  - Resumen del día: al cambiar de día se cierra el anterior con lo hecho (peces, restos,
 *    fabricados, encargos, millas, habitantes nuevos, logros y rango) en `progress.last`
 *    (kind 'dia'); la interfaz lo enseña al despertar.
 *
 * Partidas sin `state.progress` (anteriores a esta ronda, o recién creadas): el primer tick lo crea
 * EN SILENCIO con el rango y los logros que ya se cumplen, sin celebrar nada ni dar recompensas.
 * Determinista: no tira dados (no toca `sim.rng`). Los textos del diario son pocos y cortos.
 */
import { ACHIEVEMENTS, type AchievementDef, type AchievementMetric } from '../data/achievements';
import { FISH, TREASURE } from '../data/fish';
import { moduleDef } from '../data/modules';
import { MAX_RANK, RANKS, SHIP_DECOR_DRAWN, type RankDef, type RankReq } from '../data/ranks';
import { nextBlueprint } from './events';
import { giveToPlayer, itemName } from './helpers';
import { FRIEND_AT, relationBetween } from './npc';
import { moduleCenter } from './ship';
import type { Simulation } from './Simulation';
import type { GameState, ItemStack, ModuleInstance } from './types';
import { dayOf } from './time';
import { currentRegion, milesToRegionEnd, regionName } from './voyage';

/* ------------------------------------------------------------------ */
/* Estado                                                               */
/* ------------------------------------------------------------------ */

/** Contadores acumulados que se comparan al cerrar el día. */
export interface DayCounters {
  fish: number;
  debris: number;
  crafted: number;
  quests: number;
  /** Millas recorridas en total. */
  miles: number;
  built: number;
  repairs: number;
  fires: number;
}

/** Lo hecho en un día (lo que enseña la tarjeta «Día N completado»). */
export interface DaySummary {
  /** Día que se completó. */
  day: number;
  fish: number;
  debris: number;
  crafted: number;
  quests: number;
  /** Millas navegadas ese día (entero). */
  miles: number;
  built: number;
  repairs: number;
  fires: number;
  /** Habitantes que llegaron ese día (nombres). */
  newcomers: string[];
  /** Logros conseguidos ese día (ids). */
  achievements: string[];
  /** Rango alcanzado ese día (el más alto) o null. */
  rank: number | null;
  /** Especies nuevas en la Pecera ese día (primera captura dentro del día). */
  species?: number;
}

export interface ProgressState {
  /** Rango actual (índice de RANKS). */
  rank: number;
  /** Logros conseguidos: id → minuto de juego en que se consiguió. */
  achieved: Record<string, number>;
  /** Día en curso y contadores al empezarlo (para el resumen). */
  dayN: number;
  dayBase: DayCounters;
  /** Habitantes a bordo al empezar el día (ids): los que no estaban son los recién llegados. */
  dayCrew?: string[];
  /** Logros conseguidos y rango alcanzado en el día en curso. */
  todayAch: string[];
  todayRank: number | null;
  /** Resumen del último día completado (null hasta que pase el primero). */
  last: DaySummary | null;
  /** Sorpresa del día 2 (src/sim/surprises.ts): ya ocurrida. Opcional (partidas anteriores). */
  surprise?: SurpriseState;
}

/** Sorpresa escrita en la partida (una vez): minuto en que salió y el cofre que espera junto al barco. */
export interface SurpriseState {
  /** Minuto de juego en que ocurrió. */
  at: number;
  /** Resto (cofre) que sigue esperando junto al costado; null si ya se recogió, se fue o se soltó. */
  chestId: number | null;
  /** Sitio fijo del cofre (marco del barco) mientras espera. */
  x: number;
  z: number;
}

/* ------------------------------------------------------------------ */
/* Métricas                                                             */
/* ------------------------------------------------------------------ */

/** Módulos que no cuentan como «instalaciones» (pasillos y el puente de serie). */
const NOT_INSTALLATION = new Set(['escalera', 'puente']);

/** Instalaciones terminadas a bordo (sin escaleras ni el puente). La partida empieza con 7. */
export function installationCount(st: GameState): number {
  return st.ship.modules.filter((m) => m.status !== 'construction' && !NOT_INSTALLATION.has(m.type)).length;
}

/** Instalaciones mejoradas (nivel 2 o más). */
export function upgradedCount(st: GameState): number {
  return st.ship.modules.filter((m) => (m.tier ?? 1) >= 2).length;
}

/** Ánimo medio de la tripulación (0 sin tripulación). */
export function averageMood(st: GameState): number {
  if (!st.npcs.length) return 0;
  return st.npcs.reduce((a, n) => a + n.needs.mood, 0) / st.npcs.length;
}

/** Parejas de habitantes que son amigos (afinidad ≥ FRIEND_AT). */
export function friendshipCount(st: GameState): number {
  let n = 0;
  for (let i = 0; i < st.npcs.length; i++) for (let j = i + 1; j < st.npcs.length; j++) if (relationBetween(st.npcs[i]!, st.npcs[j]!) >= FRIEND_AT) n++;
  return n;
}

function historyCount(st: GameState, type: string, success?: boolean): number {
  return st.events.history.filter((h) => h.type === type && (success === undefined || h.success === success)).length;
}

/** Valor actual de una métrica de logro. */
export function metricValue(st: GameState, m: AchievementMetric): number {
  const s = st.player.stats;
  switch (m) {
    case 'peces':
      return s.fishCaught;
    case 'restos':
      return s.debrisCollected;
    case 'fabricados':
      return s.itemsCrafted;
    case 'construidos':
      return s.modulesBuilt;
    case 'reparaciones':
      return s.repairs;
    case 'fuegos':
      return s.firesPutOut;
    case 'mejoras':
      return upgradedCount(st);
    case 'ampliaciones':
      return st.ship.hullTier;
    case 'tormentas':
      return historyCount(st, 'tormenta');
    case 'rescates':
      return historyCount(st, 'naufragos', true);
    case 'hojas':
      return st.story?.pages.length ?? 0;
    case 'rumbo':
      return st.story?.revealed ? 1 : 0;
    case 'llegada':
      return st.story?.arrived ? 1 : 0;
    case 'encargos':
      return st.quests?.done ?? 0;
    case 'amistades':
      return friendshipCount(st);
    case 'favores':
      return Math.max(0, ...Object.values(st.quests?.favors ?? {}));
    case 'habitantes':
      return st.npcs.length;
    case 'millas':
      return Math.floor(st.voyage.distance);
    case 'dias':
      return dayOf(st.time);
    case 'especies':
      return Object.keys(st.collection?.fish ?? {}).filter((id) => FISH[id] && (st.collection!.fish[id]?.n ?? 0) > 0).length;
    case 'raros':
      return Object.keys(st.collection?.fish ?? {}).filter((id) => {
        const r = FISH[id]?.rarity;
        return (r === 'rara' || r === 'legendaria') && (st.collection!.fish[id]?.n ?? 0) > 0;
      }).length;
    case 'tesoros':
      return Object.keys(st.collection?.treasures ?? {}).filter((id) => TREASURE[id] && (st.collection!.treasures![id] ?? 0) > 0).length;
  }
}

/** Lo que se tiene de un requisito de rango. */
export function reqValue(st: GameState, r: RankReq): number {
  switch (r.kind) {
    case 'habitantes':
      return st.npcs.length;
    case 'instalaciones':
      return installationCount(st);
    case 'animo':
      return Math.round(averageMood(st));
    case 'millas':
      return Math.floor(st.voyage.distance);
    case 'dias':
      return dayOf(st.time);
    case 'hojas':
      return st.story?.pages.length ?? 0;
    case 'modulo':
      return st.ship.modules.some((m) => m.type === r.module && m.status === 'active') ? 1 : 0;
    case 'mejoras':
      return upgradedCount(st);
    case 'restos':
      return st.player.stats.debrisCollected;
  }
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** Nombre corto de un requisito («3 habitantes», «Huerto», «Ánimo 55»). */
export function reqLabel(r: RankReq): string {
  switch (r.kind) {
    case 'habitantes':
      return `${r.n} ${plural(r.n, 'habitante', 'habitantes')}`;
    case 'instalaciones':
      return `${r.n} instalaciones`;
    case 'animo':
      return `Ánimo ${r.n}`;
    case 'millas':
      return `${r.n} millas`;
    case 'dias':
      return `Día ${r.n}`;
    case 'hojas':
      return `${r.n} ${plural(r.n, 'hoja', 'hojas')}`;
    case 'modulo':
      return moduleDef(r.module ?? '').name;
    case 'mejoras':
      return `${r.n} ${plural(r.n, 'mejora', 'mejoras')}`;
    case 'restos':
      return `${r.n} restos`;
  }
}

/** Lo que falta de un requisito, corto («+1 habitante», «Taller», «Ánimo 55»). */
export function reqMissing(r: RankReq, have: number): string {
  const k = Math.max(0, r.n - have);
  switch (r.kind) {
    case 'habitantes':
      return `+${k} ${plural(k, 'habitante', 'habitantes')}`;
    case 'instalaciones':
      return `+${k} ${plural(k, 'instalación', 'instalaciones')}`;
    case 'mejoras':
      return `+${k} ${plural(k, 'mejora', 'mejoras')}`;
    case 'hojas':
      return `+${k} ${plural(k, 'hoja', 'hojas')}`;
    case 'restos':
      return `+${k} restos`;
    case 'millas':
      return `${k} millas`;
    default:
      return reqLabel(r);
  }
}

/** Glifo de cada requisito (src/ui/icons.ts). */
export const REQ_GLYPH: Record<RankReq['kind'], string> = {
  habitantes: 'people',
  instalaciones: 'hammer',
  animo: 'smile',
  millas: 'waves',
  dias: 'sun',
  hojas: 'page',
  modulo: 'ship',
  mejoras: 'upgrade',
  restos: 'lifebuoy',
};

function rankMet(st: GameState, rank: RankDef): boolean {
  return rank.reqs.every((r) => reqValue(st, r) >= r.n);
}

/** Rango que corresponde al estado subiendo de uno en uno (sin saltarse ninguno). */
export function computeRank(st: GameState, from = 0): number {
  let r = Math.max(0, Math.min(MAX_RANK, from));
  while (r < MAX_RANK && rankMet(st, RANKS[r + 1]!)) r++;
  return r;
}

function counters(st: GameState): DayCounters {
  const s = st.player.stats;
  return {
    fish: s.fishCaught,
    debris: s.debrisCollected,
    crafted: s.itemsCrafted,
    quests: st.quests?.done ?? 0,
    miles: st.voyage.distance,
    built: s.modulesBuilt,
    repairs: s.repairs,
    fires: s.firesPutOut,
  };
}

/* ------------------------------------------------------------------ */
/* Creación (en silencio)                                               */
/* ------------------------------------------------------------------ */

/** Estado de progreso de una partida tal como está: rango y logros ya cumplidos, sin celebrar. */
export function createProgress(st: GameState): ProgressState {
  const achieved: Record<string, number> = {};
  for (const a of ACHIEVEMENTS) if (metricValue(st, a.metric) >= a.goal) achieved[a.id] = st.time;
  return { rank: computeRank(st), achieved, dayN: dayOf(st.time), dayBase: counters(st), dayCrew: st.npcs.map((n) => n.id), todayAch: [], todayRank: null, last: null };
}

/** Progreso de la partida (se crea en silencio si falta). */
export function progressOf(sim: Simulation): ProgressState {
  return (sim.state.progress ??= createProgress(sim.state));
}

/* ------------------------------------------------------------------ */
/* Evento del bus                                                       */
/* ------------------------------------------------------------------ */

/** Nombre del evento del bus de la progresión (la UI se suscribe con `onProgressEvent`). */
export const PROGRESS_EVENT = 'progress';

export type ProgressEvent =
  | { kind: 'rango'; rank: number; reward: ItemStack[]; decor: string | null }
  | { kind: 'logro'; id: string }
  | { kind: 'dia'; day: number }
  /** Obra o mejora terminada: «¡Camarote listo!» con su recompensa (ánimo de la tripulación). */
  | { kind: 'obra'; module: string; moduleId: number; name: string; upgrade: boolean; mood: number }
  /** Sorpresa escrita en la partida (día 2): un cofre a la deriva junto al costado. */
  | { kind: 'sorpresa'; id: 'cofre'; debrisId: number };

type LooseBus = { emit(type: string, payload: unknown): void; on(type: string, fn: (p: unknown) => void): () => void };

function emitProgress(sim: Simulation, e: ProgressEvent): void {
  (sim.bus as unknown as LooseBus).emit(PROGRESS_EVENT, e);
}

/** Emite un evento de progresión desde otro módulo de la simulación (sorpresas). */
export function emitProgressEvent(sim: Simulation, e: ProgressEvent): void {
  emitProgress(sim, e);
}

/** Suscripción tipada al evento de progresión (devuelve la función para darse de baja). */
export function onProgressEvent(bus: unknown, fn: (e: ProgressEvent) => void): () => void {
  return (bus as LooseBus).on(PROGRESS_EVENT, (p) => fn(p as ProgressEvent));
}

/* ------------------------------------------------------------------ */
/* Tick                                                                 */
/* ------------------------------------------------------------------ */

export function tickProgress(sim: Simulation): void {
  const st = sim.state;
  if (!st.player.alive) return;
  if (!st.progress) {
    st.progress = createProgress(st);
    return;
  }
  const p = st.progress;
  const day = dayOf(st.time);
  if (day > p.dayN) closeDay(sim, p, day);
  else if (day < p.dayN) {
    // El reloj ha ido hacia atrás (depuración): se empieza el día de nuevo, sin resumen.
    p.dayN = day;
    p.dayBase = counters(st);
    p.dayCrew = st.npcs.map((n) => n.id);
  }
  for (const a of ACHIEVEMENTS) {
    if (p.achieved[a.id] !== undefined) continue;
    if (metricValue(st, a.metric) >= a.goal) unlockAchievement(sim, p, a);
  }
  // Un rango por tick: cada subida se celebra (y se paga) por separado.
  if (p.rank < MAX_RANK && rankMet(st, RANKS[p.rank + 1]!)) rankUp(sim, p);
}

function unlockAchievement(sim: Simulation, p: ProgressState, a: AchievementDef): void {
  p.achieved[a.id] = sim.state.time;
  p.todayAch.push(a.id);
  emitProgress(sim, { kind: 'logro', id: a.id });
}

/** Recompensa concreta de un rango (el plano siguiente se resuelve en el momento). */
export function rankReward(sim: Simulation, rank: number): ItemStack[] {
  const def = RANKS[rank];
  if (!def) return [];
  const out = def.reward.items.map((s) => ({ ...s }));
  if (def.reward.blueprint) {
    const bp = nextBlueprint(sim);
    if (bp) out.unshift({ id: bp, qty: 1 });
  }
  return out;
}

/** Ánimo que gana la tripulación al subir de rango. */
export const RANK_MOOD = 6;
const CHEERS = ['¡Hurra!', '¡Miau, qué bien!', '¡Viva el barco!', '¡Bravo!'];

function rankUp(sim: Simulation, p: ProgressState): void {
  const rank = p.rank + 1;
  const def = RANKS[rank]!;
  const reward = rankReward(sim, rank);
  p.rank = rank;
  p.todayRank = rank;
  for (const r of reward) giveToPlayer(sim, r.id, r.qty, true);
  // La tripulación lo celebra: un poco de ánimo y un «¡Hurra!» en bocadillo.
  const now = sim.state.time;
  sim.state.npcs.forEach((n, i) => {
    if (n.awayUntil !== null || n.needs.health <= 0) return;
    n.needs.mood = Math.min(100, n.needs.mood + RANK_MOOD);
    n.say = { text: CHEERS[i % CHEERS.length]!, until: now + 4 };
  });
  const gift = reward.map((r) => (r.id.startsWith('plano_') ? itemName(r.id) : `${r.qty}× ${itemName(r.id)}`)).join(', ');
  sim.log(`¡Nuevo rango: ${def.name}!${gift ? ` Recompensa: ${gift}.` : ''}`, 'good', false);
  emitProgress(sim, { kind: 'rango', rank, reward: reward.map((r) => ({ ...r })), decor: def.reward.decor ?? null });
}

/* ------------------------------------------------------------------ */
/* Obra terminada (área metas)                                          */
/* ------------------------------------------------------------------ */

/** Ánimo que gana la tripulación al terminar una obra o una mejora (recompensa pequeña y fija). */
export const OBRA_MOOD = 4;
const OBRA_CHEERS = ['¡Qué bonito!', '¡Miau, nuevo!', '¡Bien hecho!', '¡Qué maravilla!'];

/**
 * Una obra (o una mejora) acaba de terminar: la tripulación gana `OBRA_MOOD` de ánimo, el gatito más
 * cercano lo celebra en un bocadillo y la interfaz lo anuncia en grande («¡Camarote listo!»). Lo
 * llama construction.ts. Sin azar.
 */
export function onWorkFinished(sim: Simulation, m: ModuleInstance, upgradeName: string | null = null): void {
  const st = sim.state;
  const name = upgradeName ?? moduleDef(m.type).name;
  const now = st.time;
  const c = moduleCenter(m, st.ship.width);
  let best: GameState['npcs'][number] | null = null;
  let bd = Infinity;
  for (const n of st.npcs) {
    if (n.awayUntil !== null || n.needs.health <= 0) continue;
    n.needs.mood = Math.min(100, n.needs.mood + OBRA_MOOD);
    const d = Math.hypot(n.pos.x - c.x, n.pos.z - c.z);
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  if (best) best.say = { text: OBRA_CHEERS[st.player.stats.modulesBuilt % OBRA_CHEERS.length]!, until: now + 4 };
  emitProgress(sim, { kind: 'obra', module: m.type, moduleId: m.id, name, upgrade: !!upgradeName, mood: OBRA_MOOD });
}

/* ------------------------------------------------------------------ */
/* Meta visible tras el tutorial (área metas)                           */
/* ------------------------------------------------------------------ */

export interface GoalView {
  /** 'rango': el siguiente rango; 'region': ya en el último rango, la siguiente región. */
  kind: 'rango' | 'region';
  /** Rango al que se va (índice) o el actual si es 'region'. */
  rank: number;
  /** Nombre corto de la meta («Aldea flotante», «Mar de los Sargazos»). */
  title: string;
  /** Requisitos cumplidos de la meta y cuántos son (el contador «1/3»). */
  done: number;
  total: number;
  /** 0..1: avance de la meta (el aro). */
  frac: number;
  /** El requisito que toca ahora: glifo, cifra («8/10», «Taller», «12 mi»). */
  focus: { kind: string; glyph: string; text: string; have: number; need: number; locked: boolean; module?: string } | null;
  /** Identidad de la meta (cambia al cumplirse un requisito o al subir de rango). */
  key: string;
}

/** Cifra corta de un requisito para la tarjeta de meta («8/10», «Taller», «Ánimo 48/55»). */
function focusText(r: ReqView): string {
  switch (r.kind) {
    case 'modulo':
      return r.label;
    case 'animo':
      return `${r.have}/${r.need}`;
    case 'dias':
      return `Día ${r.need}`;
    default:
      return `${Math.min(r.have, r.need)}/${r.need}`;
  }
}

/**
 * La meta que enseña la tarjeta fija bajo el reloj: el siguiente rango con lo que falta (el primer
 * requisito sin cumplir que ya se puede hacer), o, en el último rango, llegar a la siguiente región.
 */
export function nextGoal(sim: Simulation): GoalView {
  const view = rankStatus(sim);
  const nx = view.next;
  if (nx) {
    const done = nx.reqs.filter((r) => r.done).length;
    const pending = nx.reqs.filter((r) => !r.done);
    const r = pending.find((q) => !q.locked) ?? pending[0] ?? null;
    const module = r ? RANKS[nx.index]?.reqs[nx.reqs.indexOf(r)]?.module : undefined;
    return {
      kind: 'rango',
      rank: nx.index,
      title: nx.name,
      done,
      total: nx.reqs.length,
      frac: nx.frac,
      focus: r ? { kind: r.kind, glyph: r.glyph, text: focusText(r), have: r.have, need: r.need, locked: r.locked, ...(module ? { module } : {}) } : null,
      key: `r${nx.index}:${done}`,
    };
  }
  const v = sim.state.voyage;
  const left = Math.max(0, Math.ceil(milesToRegionEnd(sim)));
  const name = v.chosenNext ? regionName(v.chosenNext) : currentRegion(sim).name;
  const frac = v.regionLength > 0 ? Math.max(0, Math.min(1, v.regionDistance / v.regionLength)) : 0;
  return { kind: 'region', rank: view.index, title: name, done: 0, total: 1, frac, focus: { kind: 'millas', glyph: 'compass', text: `${left} mi`, have: 0, need: left, locked: false }, key: `g${name}` };
}

/** Especies cuya primera captura cae dentro del día `day`. */
function newSpeciesOnDay(st: GameState, day: number): number {
  const fish = st.collection?.fish ?? {};
  return Object.keys(fish).filter((id) => FISH[id] && (fish[id]?.n ?? 0) > 0 && dayOf(fish[id]!.first) === day).length;
}

/** Cierra el día en curso (lo hecho desde que empezó) y empieza `day`. */
function closeDay(sim: Simulation, p: ProgressState, day: number): void {
  const st = sim.state;
  const now = counters(st);
  const b = p.dayBase;
  const done = p.dayN;
  // Un salto de varios días (depuración) solo resume el último que se completó.
  p.last = {
    day: done,
    fish: Math.max(0, now.fish - b.fish),
    debris: Math.max(0, now.debris - b.debris),
    crafted: Math.max(0, now.crafted - b.crafted),
    quests: Math.max(0, now.quests - b.quests),
    miles: Math.max(0, Math.round(now.miles - b.miles)),
    built: Math.max(0, now.built - b.built),
    repairs: Math.max(0, now.repairs - b.repairs),
    fires: Math.max(0, now.fires - b.fires),
    newcomers: st.npcs.filter((n) => (p.dayCrew ? !p.dayCrew.includes(n.id) : n.joinedDay === done && done > 1)).map((n) => n.name),
    achievements: [...p.todayAch],
    rank: p.todayRank,
  };
  const species = newSpeciesOnDay(st, done);
  if (species > 0) p.last.species = species;
  p.dayN = day;
  p.dayBase = now;
  p.dayCrew = st.npcs.map((n) => n.id);
  p.todayAch = [];
  p.todayRank = null;
  emitProgress(sim, { kind: 'dia', day: done });
}

/* ------------------------------------------------------------------ */
/* Vistas para la interfaz                                              */
/* ------------------------------------------------------------------ */

export interface ReqView {
  kind: RankReq['kind'];
  label: string;
  glyph: string;
  have: number;
  need: number;
  done: boolean;
  /** Lo que falta, corto («+1 habitante»). */
  missing: string;
  /** Módulo que aún no se puede construir (falta su plano). */
  locked: boolean;
}

export interface RankView {
  index: number;
  id: string;
  name: string;
  motto: string;
  color: string;
  /** Adornos del barco estrenados hasta este rango. */
  decor: string[];
  next: null | {
    index: number;
    id: string;
    name: string;
    color: string;
    reqs: ReqView[];
    /** 0..1: requisitos cumplidos (con avance parcial de los numéricos). */
    frac: number;
    /** Lo que falta en una línea («+1 habitante · Taller»). */
    missingText: string;
    /** Recompensa (sin resolver el plano: «Plano» genérico si lo da). */
    reward: ItemStack[];
    blueprint: boolean;
    decorLabel: string | null;
  };
}

/** Rango actual y lo que falta para el siguiente. */
export function rankStatus(sim: Simulation): RankView {
  const st = sim.state;
  const rank = st.progress?.rank ?? computeRank(st);
  const def = RANKS[rank]!;
  const decor = RANKS.slice(0, rank + 1)
    .map((r) => r.reward.decor)
    .filter((d): d is string => !!d);
  const view: RankView = { index: rank, id: def.id, name: def.name, motto: def.motto, color: def.color, decor, next: null };
  const nd = RANKS[rank + 1];
  if (nd) {
    const reqs: ReqView[] = nd.reqs.map((r) => {
      const have = reqValue(st, r);
      const unlock = r.kind === 'modulo' ? moduleDef(r.module ?? '').unlock : null;
      const locked = have < r.n && !!unlock && !st.unlocks.includes(unlock);
      return { kind: r.kind, label: reqLabel(r), glyph: REQ_GLYPH[r.kind], have, need: r.n, done: have >= r.n, missing: reqMissing(r, have), locked };
    });
    const frac = reqs.length ? reqs.reduce((a, r) => a + Math.max(0, Math.min(1, r.need > 0 ? r.have / r.need : 1)), 0) / reqs.length : 1;
    view.next = {
      index: rank + 1,
      id: nd.id,
      name: nd.name,
      color: nd.color,
      reqs,
      frac,
      missingText: reqs
        .filter((r) => !r.done)
        .map((r) => r.missing)
        .join(' · '),
      reward: nd.reward.items.map((s) => ({ ...s })),
      blueprint: !!nd.reward.blueprint,
      decorLabel: nd.reward.decor && SHIP_DECOR_DRAWN.has(nd.reward.decor) ? (nd.reward.decorLabel ?? null) : null,
    };
  }
  return view;
}

export interface AchievementView {
  id: string;
  name: string;
  glyph: string;
  hint: string;
  color: string;
  done: boolean;
  /** Minuto de juego en que se consiguió (null si no). */
  at: number | null;
  have: number;
  goal: number;
}

/** Todos los logros, en el orden del catálogo, con su estado. */
export function achievementList(sim: Simulation): AchievementView[] {
  const st = sim.state;
  const got = st.progress?.achieved ?? {};
  return ACHIEVEMENTS.map((a) => {
    const at = got[a.id];
    const have = Math.min(a.goal, metricValue(st, a.metric));
    return { id: a.id, name: a.name, glyph: a.glyph, hint: a.hint, color: a.color, done: at !== undefined, at: at ?? null, have: at !== undefined ? a.goal : have, goal: a.goal };
  });
}

/** Último resumen de día (null si aún no ha terminado ninguno). */
export function lastDaySummary(sim: Simulation): DaySummary | null {
  return sim.state.progress?.last ?? null;
}

/* ------------------------------------------------------------------ */
/* Guardado                                                             */
/* ------------------------------------------------------------------ */

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const KNOWN = new Set(ACHIEVEMENTS.map((a) => a.id));
const COUNTER_KEYS = ['fish', 'debris', 'crafted', 'quests', 'miles', 'built', 'repairs', 'fires'] as const;

function sanitizeCounters(raw: unknown): DayCounters | null {
  if (!isObj(raw)) return null;
  const out = {} as DayCounters;
  for (const k of COUNTER_KEYS) {
    const v = raw[k];
    if (!isNum(v) || v < 0) return null;
    out[k] = v;
  }
  return out;
}

function sanitizeSummary(raw: unknown): DaySummary | null {
  if (!isObj(raw) || !isNum(raw['day']) || (raw['day'] as number) < 1) return null;
  const out: DaySummary = { day: Math.floor(raw['day'] as number), fish: 0, debris: 0, crafted: 0, quests: 0, miles: 0, built: 0, repairs: 0, fires: 0, newcomers: [], achievements: [], rank: null };
  for (const k of COUNTER_KEYS) {
    const v = raw[k];
    if (isNum(v) && v >= 0) out[k] = Math.floor(v);
  }
  if (Array.isArray(raw['newcomers'])) out.newcomers = (raw['newcomers'] as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 12);
  if (Array.isArray(raw['achievements'])) out.achievements = (raw['achievements'] as unknown[]).filter((x): x is string => typeof x === 'string' && KNOWN.has(x));
  const rk = raw['rank'];
  if (isNum(rk) && Number.isInteger(rk) && rk >= 1 && rk <= MAX_RANK) out.rank = rk;
  const sp = raw['species'];
  if (isNum(sp) && sp > 0) out.species = Math.floor(sp);
  return out;
}

/**
 * Valida el campo `progress` de una partida guardada. null si no vale: se descarta y el primer tick
 * lo vuelve a crear en silencio (con el rango y los logros que ya se cumplan).
 */
export function sanitizeProgress(raw: unknown): ProgressState | null {
  if (!isObj(raw)) return null;
  const rank = raw['rank'];
  if (!isNum(rank) || !Number.isInteger(rank) || rank < 0) return null;
  const dayN = raw['dayN'];
  if (!isNum(dayN) || dayN < 1) return null;
  const base = sanitizeCounters(raw['dayBase']);
  if (!base) return null;
  const achieved: Record<string, number> = {};
  if (isObj(raw['achieved'])) for (const [id, at] of Object.entries(raw['achieved'])) if (KNOWN.has(id) && isNum(at)) achieved[id] = at;
  const todayAch = Array.isArray(raw['todayAch']) ? (raw['todayAch'] as unknown[]).filter((x): x is string => typeof x === 'string' && achieved[x] !== undefined) : [];
  const tr = raw['todayRank'];
  const r = Math.min(MAX_RANK, rank);
  const crew = raw['dayCrew'];
  const crewOk = Array.isArray(crew) && crew.every((x) => typeof x === 'string');
  return {
    rank: r,
    achieved,
    dayN: Math.floor(dayN),
    dayBase: base,
    ...(crewOk ? { dayCrew: [...(crew as string[])] } : {}),
    todayAch: [...new Set(todayAch)],
    todayRank: isNum(tr) && Number.isInteger(tr) && tr >= 1 && tr <= r ? tr : null,
    last: raw['last'] === null || raw['last'] === undefined ? null : sanitizeSummary(raw['last']),
    ...(sanitizeSurprise(raw['surprise']) ? { surprise: sanitizeSurprise(raw['surprise'])! } : {}),
  };
}

/** Valida la sorpresa guardada (null si falta o no vale: entonces puede volver a salir el día 2). */
export function sanitizeSurprise(raw: unknown): SurpriseState | null {
  if (!isObj(raw) || !isNum(raw['at']) || (raw['at'] as number) < 0) return null;
  const id = raw['chestId'];
  const x = raw['x'];
  const z = raw['z'];
  // Sin sitio válido el cofre no se sujeta (si no, iría a parar a (0, 0), dentro del casco).
  const spot = isNum(x) && isNum(z);
  return {
    at: raw['at'] as number,
    chestId: spot && isNum(id) && Number.isInteger(id) && id >= 0 ? id : null,
    x: isNum(x) ? x : 0,
    z: isNum(z) ? z : 0,
  };
}
