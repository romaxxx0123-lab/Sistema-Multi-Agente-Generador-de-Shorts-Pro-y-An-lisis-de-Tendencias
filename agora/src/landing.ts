// El desembarco: la barca en la playa, el primer fuego en el claro y los primeros días, antes de que haya techos.
// El primer día nadie levanta nada: se reconoce la isla, se busca agua, se junta leña y comida y, a la noche,
// todos duermen alrededor del fuego. Las chozas empiezan después, de a una, cuando cada cual se decide.
import type { Sim } from './sim';
import { Agent, remember, isAdult, feel, nudge, ageYears } from './agent';
import { add } from './economy';
import { clamp, dist, hourOf, dayOf, TICKS_PER_DAY } from './core';
import * as life from './life';

/** 08:30 del primer día: se llega con la mañana, ya con luz. */
export const LANDING = 8.5 * (TICKS_PER_DAY / 24);
/** Antes de juntarse con alguien hay que conocerlo: días mínimos desde que los dos están en la isla. */
export const COURT_DAYS = 14;

export interface Boat { x: number; z: number; rot: number; }
export interface Camp {
  x: number; z: number;
  fuel: number;        // cuartos de hora de fuego que le quedan
  lit: boolean;
  first: number;       // cuándo se encendió por primera vez (0: todavía no)
  out: number;         // cuándo se lo dejó apagar para siempre (0: sigue siendo el campamento)
  bond: boolean;       // ya pasaron juntos la primera noche
}

/** Qué se sale a buscar el primer día. */
export const SCOUT = ['agua', 'bosque', 'bayas', 'piedra', 'alto'] as const;
export type Scout = typeof SCOUT[number];

// ------------------------------------------------------------------ la llegada
/** La playa donde quedó la barca: la más a mano del claro. Sin playa cerca, llegan directamente al claro. */
export function chooseLanding(s: Sim, shore: { x: number; z: number }[]): { x: number; z: number; boat: Boat | null } {
  const near = shore.map(p => ({ p, d: dist(p.x, p.z, s.town.x, s.town.z) })).filter(q => q.d >= 8 && q.d <= 70)
    .sort((q, r) => q.d - r.d).slice(0, 14);
  let best: { x: number; z: number } | null = null, bd = Infinity;
  for (const { p } of near) { const d = s.world.travel(s.town.x, s.town.z, p.x, p.z); if (d < bd) { bd = d; best = p; } }
  if (!best || bd > 80) return { x: s.town.x, z: s.town.z, boat: null };
  // la proa hacia tierra; la popa todavía en el agua
  let sea = 0, sw = Infinity;
  for (let k = 0; k < 16; k++) {
    const ang = (k / 16) * Math.PI * 2;
    const wd = s.world.waterDist(best.x + Math.cos(ang) * 3, best.z + Math.sin(ang) * 3);
    if (wd < sw) { sw = wd; sea = ang; }
  }
  const bx = best.x + Math.cos(sea) * 1.2, bz = best.z + Math.sin(sea) * 1.2;
  return { x: best.x - Math.cos(sea) * 2.5, z: best.z - Math.sin(sea) * 2.5, boat: { x: bx, z: bz, rot: -(sea + Math.PI) } };
}

/** Cuándo se decide cada uno a levantar su choza: el trabajador y el ambicioso, antes; nadie el primer día. */
export function settleTime(s: Sim, a: Agent): number {
  const t = a.traits;
  const days = clamp(Math.round(0.9 + s.rng.range(0, 2.6) - (t.industria - 0.5) * 1.4 - (t.ambicion - 0.5) * 0.9), 1, 4);
  return LANDING - (LANDING % TICKS_PER_DAY) + days * TICKS_PER_DAY + s.rng.int(28, 60);   // entre las 7 y las 15 de ese día
}

/** ¿Se conocen hace bastante como para juntarse? (los nacidos en la isla se conocen de siempre) */
export const metLongEnough = (s: Sim, a: Agent, b: Agent) => s.tick - Math.max(a.bornTick, b.bornTick) >= COURT_DAYS * TICKS_PER_DAY;

/** ¿Sigue el campamento? (hay fuego que cuidar y gente sin techo) */
export const campOn = (s: Sim) => !!s.camp && !s.camp.out;
/** El primer día, de día: se sale a conocer. */
export const scouting = (s: Sim) => dayOf(s.tick) === dayOf(LANDING) && hourOf(s.tick) < 16.5;

// --------------------------------------------------------------- reconocer
const dirs = ['al este', 'al sureste', 'al sur', 'al suroeste', 'al oeste', 'al noroeste', 'al norte', 'al noreste'];
/** Hacia dónde queda un lugar visto desde el claro. */
export function dirText(s: Sim, x: number, z: number): string {
  const ang = Math.atan2(z - s.town.z, x - s.town.x);
  return `${dirs[((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8]} del claro`;
}

/** Qué sale a buscar y adónde va: primero lo que nadie encontró todavía; después, según el carácter. */
export function scoutTarget(s: Sim, a: Agent): { kind: Scout; x: number; z: number; res: number } | null {
  const c = s.camp ?? { x: s.town.x, z: s.town.z };
  const t = a.traits;
  const base: Record<Scout, number> = {
    agua: 1.1, bosque: 0.7 + t.industria * 0.6, bayas: 0.7 + t.empatia * 0.5, piedra: 0.4 + t.industria * 0.4, alto: 0.25 + t.curiosidad * 1.3 + t.valor * 0.3,
  };
  const opts = SCOUT.filter((k, i) => !(a.explored & (1 << i)));
  for (let tries = 0; tries < 3 && opts.length; tries++) {
    let sum = 0;
    const w = opts.map(k => { const v = base[k] * (s.found.has(k) ? 1 : 2.4); sum += v; return v; });
    let r = s.rng.next() * sum, i = 0;
    while (i < w.length - 1 && (r -= w[i]) > 0) i++;
    const kind = opts[i];
    const spot = findScout(s, a, kind, c.x, c.z);
    if (spot) return { kind, ...spot };
    a.explored |= 1 << SCOUT.indexOf(kind);                 // no hay de eso a mano: no lo vuelve a buscar
    opts.splice(i, 1);
  }
  return null;
}
function findScout(s: Sim, a: Agent, kind: Scout, cx: number, cz: number): { x: number; z: number; res: number } | null {
  const w = s.world, comp = w.compAt(cx, cz);
  const ang0 = s.rng.range(0, Math.PI * 2);
  const ok = (x: number, z: number) => w.walkable(x, z) && w.compAt(x, z) === comp;
  if (kind === 'agua') {
    for (let k = 0; k < 6; k++) {
      const ang = ang0 + k * 1.1, d = s.rng.range(10, 40);
      const p = w.nearestWater(cx + Math.cos(ang) * d, cz + Math.sin(ang) * d);
      if (p && ok(p.x, p.z) && dist(p.x, p.z, cx, cz) < 75) return { x: p.x, z: p.z, res: 0 };
    }
    return null;
  }
  if (kind === 'alto') {
    let best: { x: number; z: number } | null = null, bh = w.heightAt(cx, cz) + 4;
    for (let k = 0; k < 48; k++) {
      const ang = ang0 + k * 0.6, d = s.rng.range(18, 70), x = cx + Math.cos(ang) * d, z = cz + Math.sin(ang) * d;
      if (!ok(x, z)) continue;
      const h = w.heightAt(x, z);
      if (h > bh) { bh = h; best = { x, z }; }
    }
    return best ? { ...best, res: 0 } : null;
  }
  // bosque, bayas o piedra: un lugar donde haya mucho junto, no un árbol suelto
  const rk = kind === 'bosque' ? 'arbol' : kind === 'bayas' ? 'arbusto' : 'roca';
  const need = kind === 'bosque' ? 6 : kind === 'bayas' ? 3 : 2;
  const pool = w.res.filter(r => r.kind === rk && !r.dead && r.amount > 0 && ok(r.x, r.z)
    && dist(r.x, r.z, cx, cz) >= (kind === 'bayas' ? 8 : 14) && dist(r.x, r.z, cx, cz) <= 70);
  let best: typeof pool[number] | null = null, bs = -Infinity;
  for (let k = 0; k < 24 && pool.length; k++) {
    const r = pool[s.rng.int(0, pool.length - 1)];
    const n = pool.reduce((m, q) => m + (dist(q.x, q.z, r.x, r.z) < 9 ? 1 : 0), 0);
    if (n < need) continue;
    const sc = n - dist(r.x, r.z, cx, cz) * 0.05 + s.rng.range(0, 2);
    if (sc > bs) { bs = sc; best = r; }
  }
  return best ? { x: best.x, z: best.z, res: best.id } : null;
}

/** Llegó y miró: lo que encontró queda en su memoria y, si nadie lo había encontrado, en la crónica. */
export function discover(s: Sim, a: Agent, kind: Scout, x: number, z: number) {
  a.explored |= 1 << SCOUT.indexOf(kind);
  const where = dirText(s, x, z);
  const first = !s.found.has(kind);
  s.found.add(kind);
  const what: Record<Scout, [string, string, string]> = {
    agua: [`${a.name} encuentra agua dulce ${where}`, 'Encontré agua dulce el primer día', 'el agua que encontré al llegar'],
    bosque: [`${a.name} encuentra un bosque cerrado ${where}: madera de sobra`, 'Encontré el bosque grande el primer día', 'el bosque que encontré al llegar'],
    bayas: [`${a.name} encuentra matas de bayas ${where}`, 'Encontré las bayas el primer día', 'las bayas que encontré al llegar'],
    piedra: [`${a.name} encuentra piedra suelta ${where}`, 'Encontré la piedra el primer día', 'la piedra que encontré al llegar'],
    alto: [`${a.name} sube a lo alto ${where} y ve la isla entera`, 'Subí a lo alto el primer día y vi la isla entera', 'desde donde vi la isla el primer día'],
  };
  const [log, mem, place] = what[kind];
  if (first) {
    s.log(log, 'good');
    s.emit('hallazgo', x, z, { agua: 'Agua dulce', bosque: 'Bosque', bayas: 'Bayas', piedra: 'Piedra', alto: 'La isla entera' }[kind], a.id);
    remember(a, s.tick, mem, 0.6);
    feel(a, 'alegria', 0.2, kind === 'alto' ? 'vio la isla entera' : 'encontró algo bueno para todos');
    life.addPlace(s, a, x, z, place, 0.4);
    a.fame += 0.5;
  } else {
    const seen: Record<Scout, string> = { agua: 'Fui hasta el agua', bosque: 'Recorrí el bosque', bayas: 'Fui a ver las bayas', piedra: 'Fui a ver la piedra', alto: 'Subí a lo alto' };
    remember(a, s.tick, `${seen[kind]} ${where}`, 0.25);
  }
  a.thought = kind === 'agua' ? 'Hay agua' : kind === 'alto' ? 'Mira la isla desde lo alto' : 'Mira el lugar';
}

// ------------------------------------------------------------------ el fuego
/** Dónde se sienta (o duerme) cada uno: una ronda alrededor del fuego, sin pisarse. */
export function campSpot(s: Sim, a: Agent, sleep = false): { x: number; z: number } {
  const c = s.camp!;
  const ang = a.id * 2.39996, r = (sleep ? 3.1 : 2.3) + (a.id % 3) * 0.55;
  for (let k = 0; k < 6; k++) {
    const x = c.x + Math.cos(ang + k * 0.5) * r, z = c.z + Math.sin(ang + k * 0.5) * r;
    if (s.world.walkable(x, z)) return { x, z };
  }
  return { x: c.x + 1.5, z: c.z + 1.5 };
}

/** Echar leña: un leño da unas cuatro horas de fuego. El primero que lo enciende queda en la historia. */
export function stoke(s: Sim, a: Agent): boolean {
  const c = s.camp;
  if (!c || c.out || (a.inv.madera ?? 0) < 1) return false;
  add(a.inv, 'madera', -1);
  const was = c.lit;
  c.lit = true; c.fuel = Math.min(48, c.fuel + 16);
  if (!c.first) {
    c.first = s.tick;
    s.log(`${a.name} enciende un fuego en el claro: la primera noche la pasan todos juntos`, 'epic');
    s.emit('fuego', c.x, c.z, 'El primer fuego', a.id);
    remember(a, s.tick, 'Encendí el primer fuego de la isla', 0.75);
    feel(a, 'orgullo', 0.25, 'encendió el primer fuego de la isla');
    a.fame += 1;
  }
  a.thought = was ? 'Echa leña al fuego' : 'Enciende el fuego';
  return true;
}

/** El campamento, cada cuarto de hora: el fuego se consume; la primera noche une; con todos bajo techo, se deja apagar. */
export function tickCamp(s: Sim) {
  const c = s.camp;
  if (!c || c.out) return;
  if (c.lit && --c.fuel <= 0) { c.lit = false; c.fuel = 0; }
  if (c.first && !c.bond && dayOf(s.tick) === dayOf(c.first) && hourOf(s.tick) >= 23) {
    c.bond = true;
    const round = s.agentsNear(c.x, c.z, 9).filter(a => !a.home);
    for (const a of round) {
      remember(a, s.tick, 'La primera noche en la isla dormimos todos alrededor del fuego', 0.65);
      life.addPlace(s, a, c.x, c.z, 'donde dormimos la primera noche, junto al fuego', 0.5);
      for (const b of round) if (b !== a) nudge(a, b.id, { aff: 0.03, trust: 0.02 });     // lo pasado juntos une
    }
  }
  if (s.tick % 8 !== 0) return;
  const roofless = s.agents.some(a => a.alive && isAdult(a) && !a.home && !a.stranded && ageYears(a) < 90);
  if (c.first && !roofless) {
    c.out = s.tick; c.lit = false;
    s.log('Ya nadie duerme al raso: el fuego del campamento se deja apagar', 'epic');
    for (const a of s.agents) if (a.alive && a.bio.some(b => b.kind === 'fundador'))
      remember(a, s.tick, 'Dejamos apagar el fuego del campamento: ya todos teníamos techo', 0.5);
  } else if (s.tick - LANDING > 40 * TICKS_PER_DAY) { c.out = s.tick; c.lit = false; }   // el que sigue sin techo, duerme donde puede
}
