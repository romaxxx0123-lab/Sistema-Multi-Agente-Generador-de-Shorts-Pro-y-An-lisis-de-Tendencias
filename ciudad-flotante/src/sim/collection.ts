/**
 * [AGENTE coleccion] PECERA: colección de peces (y tesoros de los cofres).
 *
 * - Cada pescado que sale con la caña es de una especie de `data/fish.ts`: entre las que pican en la
 *   región, la franja horaria (`fishTime`) y el tiempo de ahora, con el peso de su rareza (con un
 *   banco de peces, las no comunes pican más). Talla en cm dentro de su rango (casi siempre mediana;
 *   a veces un ejemplar enorme).
 * - `hookFish` decide el pez al empezar la pelea (para que la caña conozca su carácter) y lo deja
 *   en `collection.hooked`; `recordCatch` (lo llama `catchFish` al sacar pescado) lo anota: capturas,
 *   récord de talla, ¿nuevo?, ¿récord?. Sin pez enganchado (o uno viejo) se decide en el momento.
 * - La economía no cambia: `catchFish` da exactamente lo mismo que antes y con el mismo `sim.rng`.
 *   Todo el azar de aquí sale de un RNG propio derivado de la semilla y de un contador (`seq`), como
 *   los encargos (quests.ts): la secuencia de `sim.rng` no se mueve.
 * - Premio pequeño y ocasional: la primera vez que se pesca una especie rara o legendaria, la
 *   tripulación lo celebra (+ánimo) y queda en el diario.
 * - Tesoros: un cofre abierto por el jugador guarda a veces un tesoro de colección (`rollTreasure`).
 * - Estado opcional `state.collection` (se crea al vuelo; validado en save.ts con `sanitizeCollection`).
 */
import { Rng } from '../core/Rng';
import { FISH, FISH_SPECIES, RARITY_VIVO, RARITY_WEIGHT, TREASURE, TREASURES, type FishRarity, type FishSpecies, type FishTemper, type FishTime, type TreasureDef } from '../data/fish';
import { isFishBankActive } from './events';
import type { ActionResult, Simulation } from './Simulation';
import { hourOf } from './time';
import type { WeatherKind } from './types';

export interface FishRecord {
  /** Capturas de la especie. */
  n: number;
  /** Récord de talla (cm). */
  best: number;
  /** Minuto de juego de la primera captura. */
  first: number;
}

/** Pez enganchado: decidido al empezar la pelea. */
export interface HookedFish {
  id: string;
  cm: number;
  /** Minuto de juego en que se enganchó. */
  at: number;
}

export interface CollectionState {
  fish: Record<string, FishRecord>;
  /** Contador de tiradas del RNG propio. */
  seq: number;
  hooked?: HookedFish;
  /** Tesoros encontrados (id → cuántos). */
  treasures?: Record<string, number>;
}

/** Captura anotada (para la tarjeta de la interfaz). */
export interface FishCatch {
  id: string;
  name: string;
  rarity: FishRarity;
  cm: number;
  qty: number;
  isNew: boolean;
  isRecord: boolean;
  /** Récord anterior (0 si es nueva). */
  prevBest: number;
  /** Capturas de esa especie (con esta). */
  count: number;
  /** Especies distintas pescadas / total. */
  caught: number;
  total: number;
}

export interface CatchResult extends ActionResult {
  /** Pez anotado en la Pecera (solo si ha salido pescado). */
  fish?: FishCatch;
}

/** Pez enganchado tal como lo ve la caña (carácter de la pelea). */
export interface HookedView {
  id: string;
  name: string;
  rarity: FishRarity;
  temper: FishTemper;
  cm: number;
  /** Talla dentro del rango de la especie (0..1). */
  size: number;
  /** Viveza extra por la rareza. */
  vivo: number;
}

/** Un pez enganchado hace más de esto (min de juego) ya no vale: se decide otro al sacarlo. */
export const HOOK_FRESH = 30;
/** Con banco de peces, las especies no comunes pican más. */
export const BANK_RARE_FACTOR = 1.6;
/** Ánimo de la tripulación al pescar por primera vez una especie rara / legendaria. */
export const RARE_CHEER: Partial<Record<FishRarity, number>> = { rara: 4, legendaria: 8 };
/** Ánimo de la tripulación al completar la Pecera. */
export const COMPLETE_CHEER = 10;
/** Probabilidad de que un cofre abierto por el jugador guarde un tesoro. */
export const TREASURE_CHANCE = 0.6;

/* ------------------------------------------------------------------ */
/* Estado y azar propio                                                */
/* ------------------------------------------------------------------ */

export function emptyCollection(): CollectionState {
  return { fish: {}, seq: 0 };
}

export function ensureCollection(sim: Simulation): CollectionState {
  const st = sim.state;
  if (!st.collection) st.collection = emptyCollection();
  return st.collection;
}

/** RNG propio de la Pecera (semilla de la partida y contador): no toca `sim.rng`. */
function fishRng(sim: Simulation, c: CollectionState): Rng {
  let s = (sim.state.seed ^ Math.imul(c.seq + 3, 0x2c1b3c6d) ^ 0x5bd1e995) >>> 0;
  if (s === 0) s = 0x9e3779b9;
  const r = new Rng(s);
  r.next();
  return r;
}

/** Franja horaria de la pesca: amanecer 5–8 h, día 8–20 h, noche 20–5 h. */
export function fishTime(time: number): FishTime {
  const h = hourOf(time);
  if (h >= 5 && h < 8) return 'amanecer';
  if (h >= 8 && h < 20) return 'dia';
  return 'noche';
}

/** ¿Pica esta especie en esa región, franja y tiempo? */
export function speciesBites(sp: FishSpecies, region: string, t: FishTime, weather: WeatherKind): boolean {
  return (!sp.regions || sp.regions.includes(region)) && (!sp.time || sp.time.includes(t)) && (!sp.weather || sp.weather.includes(weather));
}

/** Especies que pican ahora mismo. */
export function bitingNow(sim: Simulation): FishSpecies[] {
  const st = sim.state;
  return FISH_SPECIES.filter((sp) => speciesBites(sp, st.voyage.regionId, fishTime(st.time), st.weather.kind));
}

/**
 * Especies aún sin pescar que viven en una región (a cualquier hora y con cualquier tiempo): para
 * que la carta náutica o el HUD señalen adónde ir a completar la Pecera. Solo lee.
 */
export function newSpeciesIn(sim: Simulation, regionId: string): FishSpecies[] {
  const got = sim.state.collection?.fish ?? {};
  return FISH_SPECIES.filter((sp) => (!sp.regions || sp.regions.includes(regionId)) && !(got[sp.id]?.n > 0));
}

/** Tono del chapoteo de la captura según la talla (cm): agudo lo pequeño, grave lo grande. */
export function catchPitch(cm: number): number {
  if (!Number.isFinite(cm) || cm <= 0) return 1;
  return Math.max(0.75, Math.min(1.3, 1.25 - 0.18 * Math.log2(cm / 25)));
}

/** Elige especie y talla con el RNG propio (avanza `seq`). */
export function rollFish(sim: Simulation): HookedFish {
  const c = ensureCollection(sim);
  const rng = fishRng(sim, c);
  c.seq++;
  const pool = bitingNow(sim);
  if (!pool.length) pool.push(FISH_SPECIES[0]!);
  const bank = isFishBankActive(sim);
  const w = pool.map((sp) => RARITY_WEIGHT[sp.rarity] * (bank && sp.rarity !== 'comun' ? BANK_RARE_FACTOR : 1));
  const total = w.reduce((a, b) => a + b, 0);
  let r = rng.next() * total;
  let sp = pool[pool.length - 1]!;
  for (let i = 0; i < pool.length; i++) {
    r -= w[i]!;
    if (r <= 0) {
      sp = pool[i]!;
      break;
    }
  }
  // Talla: casi siempre mediana (media de dos tiradas); a veces, un ejemplar enorme.
  let u = (rng.next() + rng.next()) / 2;
  if (rng.chance(0.07)) u = 0.78 + rng.next() * 0.22;
  const [lo, hi] = sp.cm;
  const cm = Math.max(lo, Math.min(hi, Math.round(lo + (hi - lo) * u)));
  return { id: sp.id, cm, at: sim.state.time };
}

export function hookedView(h: HookedFish): HookedView | null {
  const sp = FISH[h.id];
  if (!sp) return null;
  const [lo, hi] = sp.cm;
  return { id: sp.id, name: sp.name, rarity: sp.rarity, temper: sp.temper, cm: h.cm, size: hi > lo ? Math.max(0, Math.min(1, (h.cm - lo) / (hi - lo))) : 0.5, vivo: RARITY_VIVO[sp.rarity] };
}

/* ------------------------------------------------------------------ */
/* Comandos                                                            */
/* ------------------------------------------------------------------ */

/** Empieza la pelea: decide el pez que ha picado (queda enganchado hasta sacarlo o soltarlo). */
export function hookFish(sim: Simulation): HookedView | null {
  const p = sim.state.player;
  if (!p.alive || p.sleeping) return null;
  const h = rollFish(sim);
  ensureCollection(sim).hooked = h;
  return hookedView(h);
}

/** El pez enganchado se escapa (o se rompe el sedal). */
export function releaseFish(sim: Simulation): void {
  const c = sim.state.collection;
  if (c) delete c.hooked;
}

/** Anota en la Pecera el pescado que acaba de salir (el enganchado o uno decidido ahora). */
export function recordCatch(sim: Simulation, qty: number): FishCatch {
  const c = ensureCollection(sim);
  let h = c.hooked;
  if (!h || !FISH[h.id] || !(Math.abs(sim.state.time - h.at) <= HOOK_FRESH)) h = rollFish(sim);
  delete c.hooked;
  const sp = FISH[h.id]!;
  const rec = c.fish[sp.id];
  const isNew = !rec;
  const prevBest = rec?.best ?? 0;
  const n = Math.max(1, Math.floor(qty));
  c.fish[sp.id] = { n: (rec?.n ?? 0) + n, best: Math.max(prevBest, h.cm), first: rec?.first ?? sim.state.time };
  const out: FishCatch = {
    id: sp.id,
    name: sp.name,
    rarity: sp.rarity,
    cm: h.cm,
    qty: n,
    isNew,
    isRecord: !isNew && h.cm > prevBest,
    prevBest,
    count: c.fish[sp.id]!.n,
    caught: Object.keys(c.fish).filter((id) => !!FISH[id]).length,
    total: FISH_SPECIES.length,
  };
  if (isNew) cheer(sim, sp, h.cm);
  if (isNew && out.caught === out.total) {
    // ¡Pecera completa! Fiesta a bordo.
    for (const n of sim.state.npcs) if (n.awayUntil === null && n.needs.health > 0) n.needs.mood = Math.min(100, n.needs.mood + COMPLETE_CHEER);
    sim.log('¡Pecera completa! Todas las especies del mar, anotadas', 'good', false);
  }
  return out;
}

/** Primera captura de una especie rara o legendaria: la tripulación lo celebra. */
function cheer(sim: Simulation, sp: FishSpecies, cm: number): void {
  const mood = RARE_CHEER[sp.rarity];
  if (!mood) return;
  for (const n of sim.state.npcs) {
    if (n.awayUntil !== null || n.needs.health <= 0) continue;
    n.needs.mood = Math.min(100, n.needs.mood + mood);
  }
  sim.log(`${sp.rarity === 'legendaria' ? '¡Legendario! ' : ''}${sp.name} de ${cm} cm: la tripulación lo celebra`, 'good', false);
}

/* ------------------------------------------------------------------ */
/* Tesoros                                                             */
/* ------------------------------------------------------------------ */

/** Tesoro de colección de un cofre abierto por el jugador (o ninguno). RNG propio. */
export function rollTreasure(sim: Simulation): TreasureDef | null {
  const c = ensureCollection(sim);
  const rng = fishRng(sim, c);
  c.seq++;
  if (!rng.chance(TREASURE_CHANCE)) return null;
  const found = c.treasures ?? {};
  // Los que aún no se tienen pesan el triple: la colección se completa.
  const w = TREASURES.map((t) => t.weight * (found[t.id] ? 1 : 3));
  let r = rng.next() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < TREASURES.length; i++) {
    r -= w[i]!;
    if (r <= 0) return TREASURES[i]!;
  }
  return TREASURES[TREASURES.length - 1]!;
}

/** Abre un cofre: si guarda un tesoro, lo anota y avisa a la interfaz (`COLLECTION_EVENT`). */
export function openChestTreasure(sim: Simulation): { def: TreasureDef; isNew: boolean } | null {
  const t = rollTreasure(sim);
  if (!t) return null;
  const c = ensureCollection(sim);
  const found = (c.treasures ??= {});
  const isNew = !found[t.id];
  found[t.id] = (found[t.id] ?? 0) + 1;
  const ev: CollectionEvent = { kind: 'tesoro', id: t.id, name: t.name, isNew, found: Object.keys(found).filter((id) => !!TREASURE[id]).length, total: TREASURES.length };
  (sim.bus as unknown as LooseBus).emit(COLLECTION_EVENT, ev);
  return { def: t, isNew };
}

/** Evento del bus de la Pecera (fuera del tipo del bus, como los encargos). */
export const COLLECTION_EVENT = 'coleccion';

export interface CollectionEvent {
  kind: 'tesoro';
  id: string;
  name: string;
  isNew: boolean;
  /** Tesoros distintos encontrados / total. */
  found: number;
  total: number;
}

type LooseBus = { emit(type: string, payload: unknown): void; on(type: string, fn: (p: unknown) => void): () => void };

/** Suscripción tipada al evento de la Pecera (devuelve la baja). */
export function onCollectionEvent(bus: unknown, fn: (e: CollectionEvent) => void): () => void {
  return (bus as LooseBus).on(COLLECTION_EVENT, (p) => fn(p as CollectionEvent));
}

/* ------------------------------------------------------------------ */
/* Vista para la interfaz                                              */
/* ------------------------------------------------------------------ */

export interface FishEntry {
  sp: FishSpecies;
  caught: boolean;
  n: number;
  best: number;
  /** Pica ahora mismo (región, hora y tiempo). */
  now: boolean;
}

export interface CollectionView {
  entries: FishEntry[];
  caught: number;
  total: number;
  /** Peces pescados en total. */
  catches: number;
  treasures: { def: TreasureDef; n: number }[];
  treasuresFound: number;
}

export function collectionView(sim: Simulation): CollectionView {
  const c = sim.state.collection ?? emptyCollection();
  const now = new Set(bitingNow(sim).map((s) => s.id));
  const entries = FISH_SPECIES.map((sp) => {
    const r = c.fish[sp.id];
    return { sp, caught: !!r, n: r?.n ?? 0, best: r?.best ?? 0, now: now.has(sp.id) };
  });
  const found = c.treasures ?? {};
  const treasures = TREASURES.map((def) => ({ def, n: found[def.id] ?? 0 }));
  return {
    entries,
    caught: entries.filter((e) => e.caught).length,
    total: entries.length,
    catches: entries.reduce((a, e) => a + e.n, 0),
    treasures,
    treasuresFound: treasures.filter((t) => t.n > 0).length,
  };
}

/* ------------------------------------------------------------------ */
/* Guardado                                                            */
/* ------------------------------------------------------------------ */

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Valida la colección de un guardado (null si no vale nada). */
export function sanitizeCollection(raw: unknown): CollectionState | null {
  if (!isObj(raw)) return null;
  const out = emptyCollection();
  if (isNum(raw['seq']) && raw['seq'] >= 0) out.seq = Math.floor(raw['seq']);
  if (isObj(raw['fish'])) {
    for (const [id, r] of Object.entries(raw['fish'])) {
      if (!FISH[id] || !isObj(r) || !isNum(r['n']) || r['n'] < 1) continue;
      out.fish[id] = { n: Math.floor(r['n']), best: isNum(r['best']) && r['best'] > 0 ? r['best'] : 0, first: isNum(r['first']) && r['first'] >= 0 ? r['first'] : 0 };
    }
  }
  const h = raw['hooked'];
  if (isObj(h) && typeof h['id'] === 'string' && FISH[h['id']] && isNum(h['cm']) && h['cm'] > 0 && isNum(h['at'])) out.hooked = { id: h['id'], cm: h['cm'], at: h['at'] };
  if (isObj(raw['treasures'])) {
    const t: Record<string, number> = {};
    for (const [id, n] of Object.entries(raw['treasures'])) if (TREASURE[id] && isNum(n) && n >= 1) t[id] = Math.floor(n);
    if (Object.keys(t).length) out.treasures = t;
  }
  return out;
}
