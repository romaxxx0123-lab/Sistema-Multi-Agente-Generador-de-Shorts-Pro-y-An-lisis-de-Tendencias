// Perros: aparecen callejeros cerca del pueblo; alguien que se cruza con uno puede quedárselo. Hay que darles de
// comer todos los días; siguen a su dueño, duermen en su casa, le hacen compañía y le ladran a los ladrones. Cuando
// el dueño se va de viaje, se lo deja a alguien de confianza. Envejecen y mueren; si muere el dueño, lo esperan.
import type { Sim } from './sim';
import { Agent, isAdult, ageYears, opinion, nudge, remember, feel } from './agent';
import { Item, ITEMS, add } from './economy';
import { TICKS_PER_DAY, TICKS_PER_YEAR, clamp, dist, isNight } from './core';
import * as life from './life';

export interface Dog {
  id: number; name: string; sex: 'f' | 'm'; born: number; maxAge: number;
  x: number; z: number; y: number; px: number; pz: number; py: number; trail: number[];
  rx: number; rz: number; ry: number; facing: number; moving: number;
  owner: number;            // 0: callejero
  keeper: number;           // quien lo cuida mientras el dueño no está
  since: number;            // desde cuándo es de su dueño
  hunger: number; health: number; starving: number;   // días seguidos con mucha hambre
  coat: number; size: number;
  trust: Map<number, number>;   // a quién conoce y cuánto se fía (quien le da de comer)
  met: Map<number, number>;     // a quién se le acercó y cuándo
  waitHome: number;             // su dueño murió: la casa donde lo espera
  waitUntil: number;
  wx: number; wz: number; wUntil: number;              // adónde va cuando anda suelto
  path: { x: number; z: number }[] | null; pi: number; ptx: number; ptz: number;
  alive: boolean; deathTick: number; cause: string;
}

const NAMES = ['Canela', 'Tobi', 'Luna', 'Rayo', 'Negra', 'Lobo', 'Chispa', 'Trueno', 'Nube', 'Pirata', 'Manchas', 'Sombra',
  'Bruma', 'Pelusa', 'Lucero', 'Tizón', 'Copo', 'Barro', 'Ámbar', 'Duque', 'Brisa', 'Faro', 'Rulo', 'Trufa', 'Ceniza', 'Bigote'];
export const COATS = [0x8b5a2b, 0x2b2622, 0xe2d9c6, 0xc49a5a, 0x77746e, 0xa0522d, 0x5a4636];
const FOODS: Item[] = ['grano', 'baya', 'pescado', 'pan'];

let DID = 1;
export function resetDogIds(n = 1) { DID = n; }
export const peekDogIds = () => DID;

export const dogOf = (s: Sim, a: Agent) => s.dogs.find(d => d.alive && d.owner === a.id);
export const keptBy = (s: Sim, a: Agent) => s.dogs.filter(d => d.alive && d.keeper === a.id);
/** ¿Quién le da de comer hoy? El que lo cuida, si el dueño está de viaje; si no, el dueño. */
export const masterOf = (s: Sim, d: Dog) => {
  const k = d.keeper ? s.byId(d.keeper) : undefined;
  if (k && k.alive) return k;
  const o = d.owner ? s.byId(d.owner) : undefined;
  return o && o.alive ? o : undefined;
};
const foodCount = (a: Agent) => FOODS.reduce((n, i) => n + (a.inv[i] ?? 0), 0);

function makeDog(s: Sim, x: number, z: number, adult = true): Dog {
  const r = s.rng;
  return {
    id: DID++, name: '', sex: r.chance(0.5) ? 'f' : 'm', born: s.tick - (adult ? r.range(1, 6) * TICKS_PER_YEAR : 0),
    maxAge: r.range(9, 15) * TICKS_PER_YEAR,
    x, z, y: s.world.heightAt(x, z), px: x, pz: z, py: 0, trail: [], rx: x, rz: z, ry: 0, facing: r.range(0, 6.28), moving: 0,
    owner: 0, keeper: 0, since: 0, hunger: r.range(0.3, 0.6), health: 1, starving: 0,
    coat: r.int(0, COATS.length - 1), size: r.range(0.8, 1.2), trust: new Map(), met: new Map(),
    waitHome: 0, waitUntil: 0, wx: x, wz: z, wUntil: 0, path: null, pi: 0, ptx: x, ptz: z,
    alive: true, deathTick: 0, cause: '',
  };
}

/** Darle de comer: lo más barato primero. */
export function feedDog(s: Sim, d: Dog, a: Agent, max = 2): number {
  let given = 0;
  for (const it of FOODS) {
    while (given < max && d.hunger > 0.15 && (a.inv[it] ?? 0) > 0) {
      add(a.inv, it, -1); given++;
      d.hunger = clamp(d.hunger - ITEMS[it].food * 2.5, 0, 1);
    }
  }
  if (given) d.trust.set(a.id, Math.min(1, (d.trust.get(a.id) ?? 0) + 0.12));
  return given;
}

/** Caminar como camina un perro: por el camino, sin cruzar el agua. */
function moveTo(d: Dog, s: Sim, tx: number, tz: number, speed: number, arrive = 1.6): boolean {
  if (dist(d.x, d.z, tx, tz) <= arrive) { d.moving = Math.max(0, d.moving - 0.3); return true; }
  if (!d.path || dist(tx, tz, d.ptx, d.ptz) > Math.max(4, dist(d.x, d.z, tx, tz) * 0.3) || d.pi >= d.path.length) {
    d.path = s.world.path(d.x, d.z, tx, tz); d.pi = 0; d.ptx = tx; d.ptz = tz;
    if (!d.path) { d.moving = 0; return false; }
  }
  const px = d.x, pz = d.z;
  let budget = speed;
  for (let hop = 0; hop < 40 && budget > 0.05; hop++) {
    while (d.pi < d.path.length - 1 && dist(d.x, d.z, d.path[d.pi].x, d.path[d.pi].z) < 1.2) d.pi++;
    const wp = d.path[Math.min(d.pi, d.path.length - 1)];
    const dw = dist(d.x, d.z, wp.x, wp.z);
    if (dw < 0.01) break;
    const sp = Math.min(budget, dw);
    d.facing = Math.atan2(wp.z - d.z, wp.x - d.x);
    d.x += (wp.x - d.x) / dw * sp; d.z += (wp.z - d.z) / dw * sp;
    if (!d.trail.length) d.trail.push(px, pz);
    d.trail.push(d.x, d.z);
    budget -= sp;
    if (dist(d.x, d.z, tx, tz) <= arrive || (d.pi >= d.path.length - 1 && dw <= sp + 0.01)) break;
  }
  d.y = s.world.heightAt(d.x, d.z); d.moving = 1;
  return false;
}

/** Cada paso: hambre, salud, y adónde va (con su dueño, con quien lo cuida, esperando en la puerta, o suelto). */
export function tickDogs(s: Sim) {
  const night = isNight(s.tick);
  for (const d of s.dogs) {
    if (!d.alive) continue;
    d.px = d.x; d.pz = d.z; d.py = d.y; d.trail.length = 0;
    d.hunger = clamp(d.hunger + (d.owner ? 0.45 : 0.3) / TICKS_PER_DAY, 0, 1);    // el callejero algo encuentra
    d.health = clamp(d.health + (d.hunger > 0.85 ? -0.12 : 0.04) / TICKS_PER_DAY, 0, 1);
    const m = masterOf(s, d);
    if (m) {
      const home = s.structById(m.home);
      const asleep = m.plan?.steps[m.plan.i]?.op === 'dormir';
      const dm = dist(d.x, d.z, m.x, m.z);
      if ((asleep || night) && home && dist(m.x, m.z, home.x, home.z) < 10) moveTo(d, s, home.x + 1.8, home.z + 1.8, 30);   // a dormir en la casa
      else if (dm < 60) moveTo(d, s, m.x - Math.cos(m.facing) * 1.6, m.z - Math.sin(m.facing) * 1.6, 44, 1.4);     // detrás de su gente
      else if (home) moveTo(d, s, home.x + 1.8, home.z + 1.8, 30);                                                 // lejos: lo espera en casa
      if (dm < 5) m.needs.social = clamp(m.needs.social - 0.0015, 0, 1);                                           // le hace compañía
    } else if (d.waitHome) {
      const h = s.structById(d.waitHome);
      if (!h || s.tick > d.waitUntil) { d.waitHome = 0; }
      else moveTo(d, s, h.x + 1.8, h.z + 1.8, 20);
    } else stray(d, s);
  }
}

/** Suelto: anda por las orillas del pueblo buscando qué comer y se le acerca a la gente. */
function stray(d: Dog, s: Sim) {
  if (s.tick > d.wUntil || dist(d.x, d.z, d.wx, d.wz) < 2) {
    const ang = s.rng.range(0, Math.PI * 2), r = s.rng.range(18, 42);
    const x = s.town.x + Math.cos(ang) * r, z = s.town.z + Math.sin(ang) * r;
    if (s.world.walkable(x, z) && s.world.compAt(x, z) === s.world.compAt(d.x, d.z)) { d.wx = x; d.wz = z; d.wUntil = s.tick + s.rng.int(8, 24); }
  }
  moveTo(d, s, d.wx, d.wz, 10, 2);
  if ((s.tick + d.id) % 4 !== 0) return;
  // ¿alguien pasa cerca? se le acerca, a ver qué pasa
  let near: Agent | null = null, nd = 6;
  for (const a of s.agents) {
    if (!a.alive || ageYears(a) < 8) continue;
    const dd = dist(a.x, a.z, d.x, d.z);
    if (dd < nd && s.tick - (d.met.get(a.id) ?? -1e9) > TICKS_PER_DAY * 2) { nd = dd; near = a; }
  }
  if (near) encounter(s, d, near);
}

/** El encuentro en el camino: según quién sea, se lo queda, le da algo de comer o lo espanta. */
function encounter(s: Sim, d: Dog, a: Agent) {
  d.met.set(a.id, s.tick);
  const adult = isAdult(a) ? a : (s.byId(a.parents[1] ?? 0) ?? s.byId(a.parents[0] ?? 0));   // el crío le pide a sus padres
  if (!adult || !adult.alive) return;
  const kids = adult.children.filter(c => { const k = s.byId(c); return !!k && k.alive && ageYears(k) < 14; }).length;
  const already = !!dogOf(s, adult);
  const sc = adult.traits.empatia * 1.2 + (adult.home ? 0.3 : -1) + (kids ? 0.35 : 0) + (a !== adult ? 0.35 : 0)
    + (adult.needs.social > 0.5 ? 0.3 : 0) + (ageYears(adult) > 55 && !adult.partner ? 0.35 : 0)
    + Math.min(0.3, foodCount(adult) * 0.05) - adult.traits.codicia * 0.4 - (already ? 2 : 0)
    - (adult.needs.hambre > 0.5 ? 0.6 : 0) + (d.trust.get(adult.id) ?? 0) * 0.8 + s.rng.range(-0.3, 0.3);
  if (sc > 1.05 && dist(adult.x, adult.z, d.x, d.z) < 30) adopt(s, d, adult, a !== adult ? a : null);
  else if (sc > 0.55 && foodCount(a) > 2) {
    feedDog(s, d, a, 1);
    remember(a, s.tick, 'Le di de comer a un perro callejero', 0.3);
  } else if (a.traits.agresion > 0.7) {
    d.trust.set(a.id, -0.5);
    remember(a, s.tick, 'Espanté a un perro que se me acercó', 0.2);
  }
}

function adopt(s: Sim, d: Dog, a: Agent, child: Agent | null) {
  const taken = new Set(s.dogs.filter(x => x.alive).map(x => x.name));
  d.name = NAMES.find(n => !taken.has(n) && s.rng.chance(0.35)) ?? NAMES.find(n => !taken.has(n)) ?? `Perro ${d.id}`;
  d.owner = a.id; d.keeper = 0; d.since = s.tick; d.waitHome = 0;
  d.trust.set(a.id, Math.max(0.5, d.trust.get(a.id) ?? 0));
  feedDog(s, d, a, 2);
  feel(a, 'alegria', 0.3, `tiene perro nuevo: ${d.name}`);
  if (child) feel(child, 'alegria', 0.5, `le dejaron quedarse con ${d.name}`);
  remember(a, s.tick, child ? `${child.name} encontró un perro en el camino y nos lo quedamos: ${d.name}` : `Encontré un perro en el camino y me lo quedé: le puse ${d.name}`, 0.9);
  if (child) remember(child, s.tick, `Encontré un perro y en casa me dejaron quedármelo: ${d.name}`, 1);
  life.chapter(s, child ?? a, child ? `encontró un perro y en casa le dejaron quedárselo: ${d.name}` : `adoptó a ${d.name}, un perro que encontró en el camino`, child ? 0.75 : 0.55, 'perro');
  s.log(child ? `${child.name} encuentra un perro y ${a.name} deja que se lo queden: lo llaman ${d.name}`
    : `${a.name} encuentra un perro en el camino y se lo queda: le pone ${d.name}`, 'social');
}

/** Una vez por día: aparecen callejeros, los perros envejecen, se enferman de hambre, se escapan o mueren. */
export function dailyDogs(s: Sim) {
  const alive = s.dogs.filter(d => d.alive);
  const pop = s.living();
  const strays = alive.filter(d => !d.owner && !d.waitHome).length;
  if (s.era >= 1 && alive.length < 4 + pop / 10 && strays < 2 + pop / 50 && s.rng.chance(0.03)) {
    for (let k = 0; k < 12; k++) {
      const ang = s.rng.range(0, Math.PI * 2), r = s.rng.range(30, 50);
      const x = s.town.x + Math.cos(ang) * r, z = s.town.z + Math.sin(ang) * r;
      if (s.world.walkable(x, z) && s.world.compAt(x, z) === s.world.mainComp) { s.dogs.push(makeDog(s, x, z)); break; }
    }
  }
  for (const d of alive) {
    const owner = d.owner ? s.byId(d.owner) : undefined;
    if (d.keeper && !s.byId(d.keeper)?.alive) d.keeper = 0;
    d.starving = d.hunger > 0.85 ? d.starving + 1 : 0;
    if (s.tick - d.born > d.maxAge && s.rng.chance(0.04)) { dogDies(s, d, 'vejez'); continue; }
    if (d.health <= 0) { dogDies(s, d, 'hambre'); continue; }
    // el que no come, se va a buscar quién le dé
    if (owner && d.starving >= 3 && s.rng.chance(0.3)) {
      remember(owner, s.tick, `${d.name} se fue de casa: no le daba de comer`, 0.8);
      s.log(`${d.name}, el perro de ${owner.name}, se escapa: hacía días que no comía`, 'bad');
      for (const w of s.agentsNear(owner.x, owner.z, 25, owner.id)) nudge(w, owner.id, { aff: -0.05 });
      d.owner = 0; d.keeper = 0; d.starving = 0;
    }
  }
  if (s.dogs.length > 80) s.dogs = s.dogs.filter(d => d.alive || s.tick - d.deathTick < TICKS_PER_DAY * 30);
}

function dogDies(s: Sim, d: Dog, cause: string) {
  d.alive = false; d.deathTick = s.tick; d.cause = cause;
  const o = d.owner ? s.byId(d.owner) : undefined;
  if (!o || !o.alive) return;
  remember(o, s.tick, cause === 'vejez' ? `Murió ${d.name}, mi perro, de viejo` : `Se me murió ${d.name} de hambre`, 1);
  o.needs.social = clamp(o.needs.social + 0.4, 0, 1);
  feel(o, 'pena', 0.45, `murió ${d.name}, su perro`);
  life.chapter(s, o, `murió ${d.name}, su perro${cause === 'vejez' ? ', de viejo' : ''}`, 0.5, 'perroMuerte');
  for (const k of [o.partner, ...o.children]) { const x = s.byId(k); if (x && x.alive && x.home === o.home) remember(x, s.tick, `Murió ${d.name}`, 0.7); }
  s.log(cause === 'vejez' ? `Muere ${d.name}, el perro de ${o.name}; lo entierra junto a su casa` : `Muere de hambre ${d.name}, el perro de ${o.name}`, cause === 'vejez' ? 'neutral' : 'bad');
}

/** Murió el dueño: el perro pasa a la familia; si no hay, se queda esperándolo en la puerta. */
export function ownerDied(s: Sim, a: Agent) {
  for (const d of s.dogs) {
    if (d.keeper === a.id) d.keeper = 0;
    if (!d.alive || d.owner !== a.id) continue;
    const heir = [s.byId(a.partner), ...a.children.map(c => s.byId(c))].find(x => !!x && x.alive && isAdult(x) && x.home);
    if (heir) {
      d.owner = heir.id; d.keeper = 0; d.since = s.tick;
      remember(heir, s.tick, `Me quedé con ${d.name}, el perro de ${a.name}`, 0.8);
      s.log(`${heir.name} se queda con ${d.name}, el perro de ${a.name}`, 'social');
    } else {
      d.owner = 0; d.keeper = 0; d.waitHome = a.home; d.waitUntil = s.tick + TICKS_PER_DAY * s.rng.int(6, 14);
      if (a.home) s.log(`${d.name}, el perro de ${a.name}, lo sigue esperando en la puerta de su casa`, 'social');
    }
  }
}

/** ¿Hay un perro cuidando este lugar? Le ladra al que viene a robar. */
export function guardDog(s: Sim, x: number, z: number, ownerId: number): Dog | undefined {
  return s.dogs.find(d => d.alive && (d.owner === ownerId || d.keeper === ownerId) && dist(d.x, d.z, x, z) < 7);
}

/** Pedirle a alguien que cuide al perro: acepta según su corazón, el aprecio y lo que el perro lo conoce. */
export function askToKeep(s: Sim, owner: Agent, friend: Agent, d: Dog): boolean {
  const o = opinion(friend, owner.id);
  const own = !!dogOf(s, friend);
  const will = friend.traits.empatia * 0.8 + o.aff * 0.8 + o.trust * 0.3 + (d.trust.get(friend.id) ?? 0) * 0.5
    - (own ? 0.15 : 0) - (friend.needs.hambre > 0.5 ? 0.6 : 0) - friend.traits.codicia * 0.3 + Math.max(0, o.debt) * 0.02 + s.rng.range(-0.2, 0.2);
  return will > 0.7;
}
