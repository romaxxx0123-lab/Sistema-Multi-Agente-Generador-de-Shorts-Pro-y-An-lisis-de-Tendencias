// La mente: metas en competencia, planificación medio-fin y ejecución de primitivas.
import type { Sim } from './sim';
import {
  Agent, Step, Plan, OpId, Duty, isAdult, ageYears, opinion, nudge, remember, speedOf,
  injure, learnChance, eat, worstInjury, Part, CARRY, armStrength, worstArm, fertility, partName, dePart, injName, feel, peekOp,
} from './agent';
import { art, WALL } from './design';
import { Item, ITEMS, ITEM_LIST, Know, KNOW, KNOW_LIST, canLearn, SKind, SKIND_LIST, BUILD, RECIPES, NATURAL, Recipe, Inv, add, has, askPrice, canPay, payFrom, count, invValue, foodValue } from './economy';
import { Structure, needsOf, materialsReady, deliveredFrac } from './structures';
import type { ResKind } from './world';
import { clamp, dist, isNight, hourOf, TICKS_PER_DAY, DAYS_PER_YEAR } from './core';
import * as soc from './society';
import { Dog, dogOf, feedDog, askToKeep } from './animals';
import * as ev from './events';
import * as cg from './cognition';
import * as cs from './conscience';
import * as life from './life';
import * as land from './landing';
import { Bote, BOAT, BOAT_RANK, BoatKind, PAINT, elBote, unBote, alBote, bestKind, chooseMooring, waterFrom, seaSpot, tiedToShore } from './boats';
import { TICKS_PER_YEAR } from './core';
import * as pw from './powers';

const S = (op: OpId, label: string, a1 = 0, a2 = 0, s1 = '', x = 0, z = 0): Step => ({ op, label, a1, a2, s1, x, z });
export const mkStep = S;
const bits = (n: number) => { let c = 0; for (; n; n >>= 1) c += n & 1; return c; };
const goS = (st: Structure, what: string) => S('ir', what, st.id, 0, '', st.x, st.z);
export const goStep = (st: Structure, what: string) => goS(st, what);

// ---------------------------------------------------------------- navegación
export function goto(a: Agent, s: Sim, x: number, z: number, arrive = 1.9): boolean {
  const d = dist(a.x, a.z, x, z);
  if (d <= arrive) { a.path = null; a.stuck = 0; a.moving = Math.max(0, a.moving - 0.34); return true; }

  // (re)calcular ruta si no hay, si el destino cambió o si se agotó. Si el destino es alguien que camina y está lejos,
  // no hace falta rehacer el camino por unos pasos suyos: se corrige al acercarse
  const moved = dist(x, z, a.ptx, a.ptz) > Math.max(4, d * 0.3);
  if (!a.path || moved || a.pi >= a.path.length) {
    a.path = s.world.path(a.x, a.z, x, z);
    a.pi = 0; a.ptx = x; a.ptz = z;
    if (!a.path) {
      // varado en un islote (o del otro lado de un arroyo): cruza a nado hasta tierra firme
      const here = s.world.compAt(a.x, a.z);
      const land = here >= 0 && here !== s.world.mainComp ? s.world.mainlandNear(a.x, a.z, 12) : null;
      if (land) { a.x = land.x; a.z = land.z; a.y = s.world.heightAt(a.x, a.z); a.moving = 1; remember(a, s.tick, 'Crucé el agua a nado', 0.4); return false; }
      a.stuck += 12; return false;                       // inalcanzable: quien llamó abandona
    }
  }
  // avanzar por los puntos de paso: lo que da el paso en un turno, doblando las esquinas que haga falta
  const px = a.x, pz = a.z;
  let budget = speedOf(a);
  for (let hop = 0; hop < 40 && budget > 0.05; hop++) {
    while (a.pi < a.path.length - 1 && dist(a.x, a.z, a.path[a.pi].x, a.path[a.pi].z) < 1.5) a.pi++;
    const wp = a.path[Math.min(a.pi, a.path.length - 1)];
    const dw = dist(a.x, a.z, wp.x, wp.z);
    const sp = Math.min(budget, Math.max(0.2, dw));
    const base = Math.atan2(wp.z - a.z, wp.x - a.x);
    const offNav = !s.world.walkable(a.x, a.z);          // si quedó en mal sitio, puede salir
    const c0 = s.world.compAt(a.x, a.z);
    let stepped = 0;
    for (let k = 0; k < 5; k++) {
      const ang = base + (k === 0 ? 0 : (k % 2 ? 1 : -1) * 0.5 * Math.ceil(k / 2));
      const d = k === 0 ? sp : Math.min(sp, 1.4);         // al esquivar, pasos cortos: nada de saltar un arroyo
      const nx = a.x + Math.cos(ang) * d, nz = a.z + Math.sin(ang) * d;
      if (offNav || (s.world.walkable(nx, nz) && s.world.compAt(nx, nz) === c0)) { a.x = nx; a.z = nz; a.facing = ang; a.moving = 1; stepped = d; break; }
    }
    if (!stepped) break;
    if (!a.trail.length) a.trail.push(px, pz);
    a.trail.push(a.x, a.z);
    budget -= stepped;
    if (dist(a.x, a.z, x, z) <= arrive || (a.pi >= a.path.length - 1 && dw <= sp + 0.01)) break;
  }
  a.y = s.world.heightAt(a.x, a.z);
  if (dist(a.x, a.z, px, pz) < 0.05) { a.stuck++; if (a.stuck % 8 === 0) a.path = null; }
  else a.stuck = 0;
  return false;
}

// --------------------------------------------------------- creencias y oferta
/** Un agente sólo usa lo que conoce: lo que vio o lo que le contaron. */
function knows(a: Agent, st: Structure) { return a.seen.has(st.id) || dist(a.x, a.z, st.x, st.z) < 46; }
function shopsWith(a: Agent, s: Sim, it: Item): Structure[] {
  return s.structs.filter(st => st.built && (st.stock[it] ?? 0) > 0 && BUILD[st.kind].sells.includes(it) && st.owner !== a.id && knows(a, st));
}
/** A quién le compro: pesa la amistad, el precio y la distancia. Un amigo gana casi siempre. */
function bestShop(a: Agent, s: Sim, it: Item): Structure | null {
  let best: Structure | null = null, bs = -Infinity;
  for (const st of shopsWith(a, s, it)) {
    if (tried(a, s, 'comprar', st.id)) continue;
    const o = s.byId(st.owner); if (!o) continue;
    const op = opinion(a, o.id);
    const price = askPrice(o, it, st.stock[it] ?? 0);
    if (price > budgetFor(a, it)) continue;
    const sc = op.aff * 3.2 + op.trust * 1.4 - op.fear * 2 - price * 0.22 - s.world.travel(a.x, a.z, st.x, st.z) * 0.022
      - (cg.believes(a, 'desconfio', o.id) ? 2.5 : 0);                    // de quien no se fía, compra sólo si no hay otro
    if (sc > bs) { bs = sc; best = st; }
  }
  return best;
}
function myShop(a: Agent, s: Sim): Structure | null {
  for (const id of a.owns) { const st = s.structById(id); if (st && st.built && BUILD[st.kind].sells.length) return st; }
  return null;
}
function workplace(a: Agent, s: Sim): Structure | null {
  if (a.job) { const st = s.structById(a.job.at); if (st && st.built) return st; a.job = null; }
  for (const id of a.owns) { const st = s.structById(id); if (st && st.built && BUILD[st.kind].produce) return st; }
  return null;
}
const canKnow = (a: Agent, k: Know) => KNOW[k].req.every(r => a.know.has(r));
/** ¿Ya le salió mal esto, ahí, hace poco? Entonces busca otra vía. */
const tried = (a: Agent, s: Sim, op: OpId, id: number) => (a.tried.get(`${op}:${id}`) ?? 0) > s.tick;
const budgetFor = (a: Agent, it: Item) => a.coins + invValue(a.inv, [it, 'pan', 'pescado', 'baya', 'grano', 'remedio']) * 0.8;
const load = (a: Agent) => count(a.inv);
/** Depósitos de los que este agente puede sacar: lo suyo, su casa y los almacenes de gente de confianza. */
function depots(a: Agent, s: Sim): Structure[] {
  const out: Structure[] = [];
  for (const st of s.structs) {
    if (!st.built) continue;
    const mine = st.owner === a.id || st.id === a.home;
    if (!mine && (st.kind !== 'almacen' || peekOp(a, st.owner).aff <= -0.1)) continue;
    if (knows(a, st)) out.push(st);
  }
  return out;
}
function withdrawFrom(a: Agent, s: Sim, it: Item, qty: number): Step[] | null {
  for (const st of depots(a, s)) {
    if (tried(a, s, 'retirar', st.id)) continue;
    if ((st.stock[it] ?? 0) >= Math.min(qty, 2)) {
      const del = st.kind === 'choza' ? 'de la casa' : `${BUILD[st.kind].fem ? 'de la' : 'del'} ${BUILD[st.kind].label.toLowerCase()}`;
      return [goS(st, `sacar ${ITEMS[it].label.toLowerCase()} ${del}`),
              S('retirar', `agarrar ${ITEMS[it].label.toLowerCase()}`, st.id, qty, it)];
    }
  }
  return null;
}

// ------------------------------------------------------- planes instrumentales
/** Conseguir monedas: vender excedente, cobrar un turno, buscar empleo o talar para vender. */
function planMoney(a: Agent, s: Sim, need: number, depth: number): Step[] | null {
  if (a.coins >= need) return [];
  const mine = myShop(a, s);
  if (mine) {
    const sells = BUILD[mine.kind].sells.filter(i => (a.inv[i] ?? 0) > 0);
    if (sells.length) return [goS(mine, `abastecer su ${BUILD[mine.kind].label.toLowerCase()}`), S('abastecer', 'poner precio', mine.id)];
  }
  const market = s.nearestStruct(['mercado'], a.x, a.z, st => st.built && st.owner !== a.id && knows(a, st) && (s.byId(st.owner)?.coins ?? 0) >= 3 && !tried(a, s, 'vender', st.id));
  if (market) {
    const surplus = (['tabla', 'madera', 'piedra', 'baya', 'hierba', 'pan', 'remedio', 'hacha', 'pescado'] as Item[])
      .find(i => (a.inv[i] ?? 0) >= 3 && ITEMS[i].value >= 1);
    if (surplus) {
      const own = s.byId(market.owner);
      return [goS(market, `vender ${ITEMS[surplus].label.toLowerCase()} en el mercado de ${own ? own.name : '?'}`), S('vender', `vender ${ITEMS[surplus].label}`, market.id, 3, surplus)];
    }
  }
  const job = workplace(a, s);
  const spec = job ? BUILD[job.kind].produce : undefined;
  if (job && spec && !tried(a, s, 'turno', job.id) && (canPay(job.stock, spec.in) || canPay(a.inv, spec.in)) && (BUILD[job.kind].research || (job.stock[spec.out] ?? 0) < (s.siteDemand[spec.out] ?? 0) + 30))
    return [goS(job, `ir a trabajar ${alla(job)}`), S('turno', TURN[spec.out] ?? `trabajar en ${la(job)}`, job.id)];
  const hiring = s.nearestStruct(SKIND_LIST, a.x, a.z, st => st.built && !!BUILD[st.kind].produce && st.owner !== a.id && st.workers.length < (BUILD[st.kind].public ? 4 : 3)
    && knows(a, st) && !tried(a, s, 'empleo', st.id) && (!BUILD[st.kind].hire || a.know.has(BUILD[st.kind].hire!))
    && (BUILD[st.kind].public ? s.gov.treasury >= 120 + 60 * st.workers.length : (s.byId(st.owner)?.coins ?? 0) >= 3));   // lo público contrata si hay con qué pagar
  if (hiring) {
    const own = s.byId(hiring.owner);
    return [goS(hiring, `pedirle trabajo a ${own ? own.name : '?'}`), S('empleo', 'pedir empleo', hiring.id)];
  }
  if (depth === 0 && s.gov.treasury >= 100) {
    const pub = s.sites().filter(st => BUILD[st.kind].public && knows(a, st)).sort((x, y) => dist(a.x, a.z, x.x, x.z) - dist(a.x, a.z, y.x, y.z))[0];
    const st = pub ? workSite(a, s, pub) : null;
    if (st && st.length) return st;
  }
  if (depth < 2) {
    const wood = acquire(a, s, 'madera', 6, depth + 1);
    if (wood && wood.length) return wood;
  }
  return null;
}

const NAT_OP: Record<ResKind, OpId> = { arbol: 'talar', roca: 'minar', arbusto: 'forrajear', hierba: 'hierba', barro: 'cavar', arena: 'cavar', cueva: 'excavar', pesca: 'pescar' };
const plain = (st: Structure) => st.name.replace(/ · .*$/, '').toLowerCase();
const la = (st: Structure) => `${st.kind === 'choza' || BUILD[st.kind].fem ? 'la' : 'el'} ${plain(st)}`;
const alla = (st: Structure) => `${st.kind === 'choza' || BUILD[st.kind].fem ? 'a la' : 'al'} ${plain(st)}`;

/** Conseguir un bien: zurrón, depósito, naturaleza, taller, tienda (o trueque) o un amigo. Encadena hacia atrás. */
function acquire(a: Agent, s: Sim, it: Item, qty: number, depth = 0, urgent = false): Step[] | null {
  if ((a.inv[it] ?? 0) >= qty) return [];
  if (depth > 3) return null;
  const want = qty - (a.inv[it] ?? 0);
  if (load(a) >= CARRY - 2) {
    const dump = dropoff(a, s);
    return dump ?? [S('soltar', 'dejar el acarreo en el suelo')];
  }

  // 0) lo que ya es suyo, guardado
  const stored = withdrawFrom(a, s, it, want);
  if (stored) return stored;

  // 1) de la naturaleza, si sabe aprovecharla (y si el mundo aún no lo tiene, aparece donde tendría sentido)
  const nat = NATURAL[it];
  if (nat && (!nat.know || a.know.has(nat.know))) {
    const heavy = nat.res === 'arbol' || nat.res === 'roca' || nat.res === 'cueva';
    if (!heavy || armStrength(a) >= 0.35) {
      const op = NAT_OP[nat.res];
      if (it === 'pescado' && !urgent && want >= 2) { const trip = boatTrip(a, s, want); if (trip) return trip; }   // con bote: mar adentro
      let r = s.world.nearestRes(nat.res, a.x, a.z, nat.res === 'arbol' || nat.res === 'roca' ? 140 : 400, false, q => tried(a, s, op, q.id) || tried(a, s, 'irRec', q.id));
      if (!r && s.ensureResource(nat.res, a)) r = s.world.nearestRes(nat.res, a.x, a.z, 400);
      if (r) return [S('irRec', nat.verb, r.id, 0, '', r.x, r.z), S(op, nat.verb, r.id, qty)];
    }
  }

  // 2) fabricarlo: a mano o en el taller que corresponda
  const rc = RECIPES[it];
  if (rc && a.know.has(rc.know)) {
    const where = rc.at ? s.nearestStruct([rc.at], a.x, a.z, st => st.built && s.canUse(a, st) && knows(a, st)) : null;
    if (!rc.at || where) {
      const batches = Math.ceil(want / rc.qty);
      const pre: Step[] = [];
      let ok = true;
      for (const k of Object.keys(rc.in) as Item[]) {
        const sub = acquire(a, s, k, (rc.in[k] ?? 0) * batches, depth + 1, urgent);
        if (!sub) { ok = false; break; }
        pre.push(...sub);
      }
      if (ok) {
        const craft = S('fabricar', `elaborar ${ITEMS[it].label.toLowerCase()}`, where ? where.id : 0, qty, it);
        return where ? [...pre, goS(where, `ir ${alla(where)}`), craft] : [...pre, craft];
      }
    }
  }

  // 3) comprarlo (con monedas o en trueque)
  const shop = bestShop(a, s, it);
  if (shop) {
    const own = s.byId(shop.owner);
    const friend = own && opinion(a, own.id).aff > 0.3;
    return [goS(shop, `ir ${alla(shop)} de ${own ? own.name : '?'}${friend ? ' (amistad)' : ''}`),
            S('comprar', `comprar ${ITEMS[it].label.toLowerCase()}`, shop.id, want, it)];
  }
  // 3b) hay tienda pero no le alcanza: primero conseguir con qué pagar
  const anyShop = shopsWith(a, s, it)[0];
  if (anyShop && depth < 2 && !urgent) {
    const own = s.byId(anyShop.owner);
    const price = own ? askPrice(own, it, anyShop.stock[it] ?? 0) : 5;
    const money = planMoney(a, s, price * want, depth + 1);
    if (money) return [...money, goS(anyShop, `ir a comprar ${ITEMS[it].label.toLowerCase()}`), S('comprar', `comprar ${ITEMS[it].label.toLowerCase()}`, anyShop.id, want, it)];
  }
  // 4) pedirlo a un amigo
  let friend: Agent | null = null, fb = 0.45;
  for (const [id, o] of a.op) {
    if (o.aff > fb) { const f = s.byId(id); if (f && f.alive && (f.inv[it] ?? 0) > 0) { friend = f; fb = o.aff; } }
  }
  if (friend) return [S('irAg', `buscar a ${friend.name}`, friend.id), S('favor', `pedirle ${ITEMS[it].label.toLowerCase()}`, friend.id, want, it)];
  return null;
}

/** Cuánto tardaría un plan, en pasos de 15 min: caminata más trabajo. Con apuro se elige lo más rápido. */
function estCost(a: Agent, s: Sim, plan: Step[]): number {
  let x = a.x, z = a.z, t = 0;
  const sp = Math.max(0.3, speedOf(a));
  for (const st of plan) {
    let tx = NaN, tz = NaN;
    if (st.op === 'ir' || st.op === 'irRec') {
      tx = st.x; tz = st.z;
      const b = st.op === 'ir' && st.a1 ? s.structById(st.a1) : undefined;
      if (b) { tx = b.x; tz = b.z; }
    } else if (st.op === 'irAg') { const b = s.byId(st.a1); if (b) { tx = b.x; tz = b.z; } }
    if (!isNaN(tx)) { t += s.world.travel(x, z, tx, tz) / sp; x = tx; z = tz; continue; }   // lo que se camina de verdad
    t += st.op === 'turno' ? 6 : st.op === 'fabricar' ? 5 : st.op === 'empleo' ? 30 : st.op === 'esperar' ? (st.a2 || 8)
      : st.op === 'dormir' ? 30
      : st.op === 'talar' || st.op === 'minar' || st.op === 'forrajear' || st.op === 'hierba' || st.op === 'cavar' || st.op === 'excavar'
        ? 4 * Math.max(1, Math.ceil((st.a2 || 4) / 6))
      : st.op === 'pescar' ? 2 + 3.2 * Math.max(1, st.a2 - (a.inv.pescado ?? 0)) / (0.5 + a.skills.pesca)
      : st.op === 'pescarMar' ? 1 + 2.2 * Math.max(1, st.a2 - (a.inv.pescado ?? 0)) / (0.6 + a.skills.pesca)
      : st.op === 'remar' ? dist(x, z, st.x, st.z) / Math.max(0.2, sp * 0.7) : 1;
    if (st.op === 'remar') { x = st.x; z = st.z; }
  }
  return t;
}

/** Qué conviene hacer en este taller: lo que piden las obras y lo que falta en el mostrador. */
function pickRecipe(a: Agent, s: Sim, w: Structure): { it: Item; rc: Recipe } | null {
  let best: { it: Item; rc: Recipe } | null = null, bs = 0;
  for (const it of ITEM_LIST) {
    const rc = RECIPES[it];
    if (!rc || rc.at !== w.kind) continue;
    if (BUILD[w.kind].produce?.out !== it && !a.know.has(rc.know) && !s.byId(w.owner)?.know.has(rc.know)) continue;   // lo de siempre lo hace cualquiera; lo demás, quien sabe (o con el maestro al lado)
    const townHas = s.inStock(it);
    const base = (ITEMS[it].food > 0 || it === 'remedio' ? 30 : 12) + (townHas ? 0 : 10);
    const sc = (s.siteDemand[it] ?? 0) + base - (w.stock[it] ?? 0);
    if (sc > bs) { bs = sc; best = { it, rc }; }
  }
  return best;
}
/** Entre su empleo y sus negocios, trabajar donde más falta hace. */
function bestWorkplace(a: Agent, s: Sim): { w: Structure; it: Item; rc: Recipe } | null {
  const cands: Structure[] = [];
  if (a.job) { const j = s.structById(a.job.at); if (j && j.built) cands.push(j); else a.job = null; }
  for (const id of a.owns) { const st = s.structById(id); if (st && st.built && BUILD[st.kind].produce && !cands.includes(st)) cands.push(st); }
  let best: { w: Structure; it: Item; rc: Recipe } | null = null, bs = 0;
  for (const w of cands) {
    if (tried(a, s, 'turno', w.id)) continue;
    const p = pickRecipe(a, s, w);
    if (!p) continue;
    // en la universidad y el laboratorio se va a investigar, haya o no quien pida libros; en lo demás, se produce lo que falta
    const sc = (BUILD[w.kind].research ? 12 : (s.siteDemand[p.it] ?? 0) + 12 - (w.stock[p.it] ?? 0)) - s.world.travel(a.x, a.z, w.x, w.z) * 0.1;   // el viaje también cuenta
    if (sc > bs) { bs = sc; best = { w, ...p }; }
  }
  return best;
}

/** Su propia obra sin terminar, si la tiene. */
function ownSite(a: Agent, s: Sim): Structure | null {
  for (const id of a.owns) { const st = s.structById(id); if (st && !st.built) return st; }
  return null;
}
/** Cuántos caben trabajando a la vez en una obra: en una choza no entran veinte; en la plataforma, una cuadrilla grande. */
function crewCap(s: Sim, st: Structure): number {
  const d = s.designById(st.design), size = d?.size ?? 1, floors = d?.floors ?? 1;
  if (st.kind === 'plataforma' || st.kind === 'monumento') return 12;
  return 4 + 2 * size + (BUILD[st.kind].public ? 0 : Math.floor(floors / 3));
}
/** Lo de hormigón y acero no se apura: cada planta tiene que fraguar (una cada día y medio). Cuánto se puede avanzar por día. */
function dayCap(s: Sim, st: Structure): number {
  const d = s.designById(st.design);
  return d && d.floors >= 3 && WALL[d.wall].tier >= 4 ? st.work / (d.floors * 1.5) : Infinity;
}
function frague(s: Sim, st: Structure): boolean { return st.dayAt === s.day && (st.dayWork ?? 0) >= dayCap(s, st) - 0.001; }
/** ¿Hay lugar en la cuadrilla? El dueño siempre tiene lugar en su propia obra. */
function crewRoom(a: Agent, s: Sim, st: Structure): boolean {
  if (st.owner === a.id || !st.crew) return true;
  const mine = st.crew.get(a.id);
  if (mine !== undefined && s.tick - mine <= 2) return true;
  let n = 0;
  for (const [id, t] of st.crew) { if (s.tick - t > 2) st.crew.delete(id); else n++; }
  return n < crewCap(s, st);
}
/** A qué obra arrimar el hombro: la propia, la de la familia, la pública, la de los amigos. */
function bestSite(a: Agent, s: Sim): { st: Structure; sc: number } | null {
  let best: Structure | null = null, bs = 0.25;
  for (const st of s.sites()) {
    if (st.owner !== a.id && !knows(a, st)) continue;
    if ((!crewRoom(a, s, st) || frague(s, st)) && materialsReady(st)) continue;   // no cabe nadie más (o hoy ya no se puede) y no hay nada que acarrear
    const fam = st.owner === a.partner || a.parents.includes(st.owner) || a.children.includes(st.owner);
    const o = st.owner === a.id ? null : opinion(a, st.owner);
    let sc = st.owner === a.id ? 3 : fam ? 2 : BUILD[st.kind].public ? 1.5 : o && o.aff > 0.3 ? 0.9 : 0.25 * a.traits.empatia;
    if (o && st.kind === 'choza' && ev.burnedOut(s, st.owner)) sc += 0.5 * a.traits.empatia + (o.aff > 0.2 ? 0.3 : 0);   // se les quemó la casa: una mano
    if (o) sc -= o.fear;
    sc -= s.world.travel(a.x, a.z, st.x, st.z) * 0.01;
    if (sc > bs) { bs = sc; best = st; }
  }
  return best ? { st: best, sc: bs } : null;
}
/** Trabajo en obra: entregar lo que lleva, poner el lomo si hay material apilado, o ir a buscar lo que falta. */
/** Cómo se llama el turno según lo que sale de ese trabajo ("hacer grano" no lo dice nadie). */
const TURN: Partial<Record<Item, string>> = {
  grano: 'trabajar la tierra', tabla: 'cortar tablas', pan: 'hacer pan', remedio: 'preparar remedios', ladrillo: 'hacer ladrillos',
  hierro: 'forjar hierro', libro: 'estudiar', acero: 'hacer acero', circuito: 'armar circuitos', vidrio: 'soplar vidrio', teja: 'hacer tejas',
};
/** Lo que hay que hacer para dar una mano en una obra (traer lo que falta o ponerse a levantarla). */
export function siteWork(a: Agent, s: Sim, site: Structure): Step[] | null { return workSite(a, s, site); }
function workSite(a: Agent, s: Sim, site: Structure): Step[] | null {
  const need = needsOf(site);
  const items = Object.keys(need) as Item[];
  const carried = items.find(i => (a.inv[i] ?? 0) > 0);
  if (carried) return [goS(site, `llevar ${ITEMS[carried].label.toLowerCase()} a la obra`), S('entregar', 'entregar materiales', site.id)];
  if (site.progress < site.work * deliveredFrac(site) - 0.001 && crewRoom(a, s, site) && !frague(s, site)) return [goS(site, `trabajar en la obra: ${site.name.toLowerCase()}`), S('obrar', 'construir', site.id)];
  for (const it of items) {
    const get = acquire(a, s, it, Math.min(need[it] ?? 1, 12));
    if (get && get.length) return [...get, goS(site, `llevar ${ITEMS[it].label.toLowerCase()} a la obra`), S('entregar', 'entregar materiales', site.id)];
  }
  return null;
}
/** Lo que no se suelta: algo de comida, el remedio, las herramientas y lo que pide su propia obra. */
function keepList(a: Agent, s: Sim, dropping: boolean): Inv {
  const k: Inv = dropping ? { baya: 6, pan: 3, grano: 6, remedio: 2, hierba: 4, hacha: 1, pico: 1 } : { baya: 4, pan: 2, grano: 4, remedio: 1, hacha: 1, pico: 1 };
  const own = ownSite(a, s);
  if (own) { const n = needsOf(own); for (const it of Object.keys(n) as Item[]) k[it] = Math.max(k[it] ?? 0, n[it] ?? 0); }
  if (dropping && !a.home) k.madera = Math.max(k.madera ?? 0, 12);
  return k;
}

/** Dejar la carga: almacén propio o del pueblo, si no la casa. */
function dropoff(a: Agent, s: Sim): Step[] | null {
  const alm = s.nearestStruct(['almacen'], a.x, a.z, st => st.built && (st.owner === a.id || opinion(a, st.owner).aff > -0.1) && knows(a, st));
  const target = alm ?? (a.home ? s.structById(a.home) ?? null : null) ?? myShop(a, s);
  if (!target) return null;
  return [goS(target, `guardar la carga en ${BUILD[target.kind].label.toLowerCase()}`), S('guardar', 'descargar', target.id)];
}

// --------------------------------------------------------------------- metas
export interface GoalDef { id: string; urg(a: Agent, s: Sim): number; plan(a: Agent, s: Sim): Step[] | null; }
export const VITAL = new Set(['sed', 'hambre', 'dolor', 'sueno']);

/** Si el trabajo le queda a horas de camino y hay una casa libre mucho más cerca, mudarse. */
function nearWork(a: Agent, s: Sim): Structure | null {
  const w = workplace(a, s), h = s.structById(a.home);
  if (!w || !h) return null;
  const cur = s.world.travel(h.x, h.z, w.x, w.z);
  if (cur / Math.max(0.3, speedOf(a)) < 8) return null;                 // menos de dos horas: se queda donde está
  let best: Structure | null = null, bd = cur * 0.5;
  for (const st of s.emptyHomesFor(a)) { const d = s.world.travel(st.x, st.z, w.x, w.z); if (d < bd) { bd = d; best = st; } }
  return best;
}
/** Perros a su cargo: el propio (si no lo está cuidando otro) y los que le dejaron; primero el más hambriento. */
function dogsInCare(a: Agent, s: Sim): Dog[] {
  return s.dogs.filter(d => d.alive && (d.keeper === a.id || (d.owner === a.id && !d.keeper))).sort((x, y) => y.hunger - x.hunger);
}
/** A quién pedirle que cuide al perro: alguien de confianza, cerca, que no esté de viaje y al que no se le pidió ya. */
function keeperFor(a: Agent, s: Sim, t: NonNullable<Agent['trip']>): Agent | null {
  let best: Agent | null = null, bs = 0.35;
  for (const [id, o] of a.op) {
    if (t.asked.includes(id) || t.asked.length >= 3) continue;
    const b = s.byId(id);
    if (!b || !b.alive || !isAdult(b) || !b.home || b.trip || s.world.travel(a.x, a.z, b.x, b.z) > 70) continue;
    const sc = o.aff + o.trust * 0.5 + b.traits.empatia * 0.3;
    if (sc > bs) { bs = sc; best = b; }
  }
  return best;
}
/** "al bosque", "a la costa", "a las montañas". */
const aPlace = (p: string) => (p.startsWith('el ') ? `al ${p.slice(3)}` : `a ${p}`);
function endTrip(a: Agent, s: Sim) {
  const t = a.trip; if (!t) return;
  const dog = dogOf(s, a);
  if (dog && dog.keeper && dog.keeper === t.keeper) dog.keeper = 0;
  a.trip = null;
}
/** Una casa libre de verdad (nadie vive en ella) que le sirva: para independizarse. */
function emptyHome(a: Agent, s: Sim): Structure | null {
  const v = s.vacantHome(a);
  return v && v.id !== a.home && !s.occupiedHomes().has(v.id) ? v : null;
}
const foodItems: Item[] = ['pan', 'pescado', 'baya', 'grano'];
/** Críos propios (menores de 8) con hambre: los padres juntan comida para ellos. */
const kidsOf = (a: Agent, s: Sim) => a.children.map(id => s.byId(id)).filter((c): c is Agent => !!c && c.alive && ageYears(c) < 8);
const hungryKids = (a: Agent, s: Sim) => kidsOf(a, s).filter(c => c.needs.hambre > 0.35).length;
const kidsHunger = (a: Agent, s: Sim) => Math.max(0, ...kidsOf(a, s).map(c => c.needs.hambre - 0.3));
const bestFood = (a: Agent) => foodItems.find(i => (a.inv[i] ?? 0) > 0);

// ------------------------------------------------------------------ deberes
/** Qué regalar: algo de valor que le sobre (no las herramientas, ni el último pan). */
export function giftFor(a: Agent): Item | null {
  for (const it of ['remedio', 'pan', 'pescado', 'grano', 'baya'] as Item[])
    if ((a.inv[it] ?? 0) >= (it === 'pan' ? 2 : it === 'pescado' ? 3 : it === 'grano' || it === 'baya' ? 4 : 1)) return it;
  return null;
}
export const GIFT_NAME: Partial<Record<Item, string>> = { remedio: 'un remedio', pan: 'pan', grano: 'grano', baya: 'bayas', pescado: 'pescado' };
let planned: Duty | undefined;             // el compromiso para el que se armó el último plan de 'deber'
function dropD(a: Agent, d: Duty): null { a.duties = a.duties.filter(x => x !== d); return null; }
/** Cómo cumplir con lo que le toca: socorrer, avisar, atender, buscar, llevar, devolver, ir a un velorio… */
function planDuty(a: Agent, s: Sim, d: Duty): Step[] | null {
  switch (d.kind) {
    case 'socorro': {
      const c = s.byId(d.who);
      if (!c || !c.alive || !c.stranded || (c.escort && c.escort !== a.id)) return dropD(a, d);
      const home = s.structById(a.home); if (!home) return dropD(a, d);
      const tag = c.sex === 'f' ? 'a la náufraga' : 'al náufrago';
      const tail = [goS(home, `llevar ${tag} a casa`), S('acoger', `acostar ${tag} en casa`, c.id)];
      return c.escort === a.id ? tail : [S('irAg', 'correr a la playa', c.id), S('cargar', `cargar ${tag}`, c.id), ...tail];
    }
    case 'avisar': {
      const b = s.byId(d.who), r = s.byId(d.ref);
      if (!b || !b.alive || !r || !r.alive || !r.stranded || r.escort) return dropD(a, d);
      return [S('irAg', `ir a buscar a ${b.name}`, b.id), S('avisar', `contarle a ${b.name} lo del náufrago`, b.id, r.id)];
    }
    case 'atender': {
      const g = s.byId(d.who);
      if (!g || !g.alive || !g.guestOf) return dropD(a, d);
      const home = s.structById(g.home); if (!home) return dropD(a, d);
      const pre: Step[] = [];
      if (g.needs.hambre > 0.45 && foodItems.reduce((n, i) => n + (a.inv[i] ?? 0), 0) < 2) {
        const f = acquire(a, s, 'grano', 4) ?? acquire(a, s, 'baya', 4);
        if (f) pre.push(...f);
      }
      // si está muy golpeado y en la casa alcanza, se le consigue un remedio
      if (!has(a.inv, 'remedio') && g.body.injuries.some(i => !i.treated && i.severity > 0.3) && a.coins >= 10 && a.traits.empatia > 0.45) {
        const r = acquire(a, s, 'remedio', 1);
        if (r && estCost(a, s, r) < 36) pre.push(...r);
      }
      return [...pre, goS(home, `volver a casa a atender a ${g.name}`), S('atender', `darle de comer y de beber a ${g.name}`, g.id)];
    }
    case 'buscar': {
      const k = s.byId(d.who);
      if (!k || !k.alive || !k.lost) return dropD(a, d);
      if (k.escort) {                                   // ya lo encontraron: a casa, a esperarlo
        const home = s.structById(k.home);
        return home ? [goS(home, `volver a casa: encontraron a ${k.name}`), S('esperar', `esperar a ${k.name}`, 0, 4)] : dropD(a, d);
      }
      if (d.stage < 0) {                                // primero, golpear la puerta de un vecino de confianza
        const b = ev.searchHelper(s, a, k.id);
        if (b) return [S('irAg', `pedirle ayuda a ${b.name}`, b.id), S('avisar', `pedirle a ${b.name} que ayude a buscar a ${k.name}`, b.id, k.id)];
        d.stage = 0;
      }
      const comp = s.world.compAt(d.x, d.z);
      for (let t = 0; t < 8; t++) {                     // barrer la zona: cada vez un poco más lejos
        const n = d.stage++;
        const r = Math.min(100, 16 + (n % 14) * 7), ang = d.ang + Math.sin(n * 1.7 + t) * 0.9;
        const x = d.x + Math.cos(ang) * r, z = d.z + Math.sin(ang) * r;
        if (!s.world.walkable(x, z) || s.world.compAt(x, z) !== comp) continue;
        return [S('ir', `buscar a ${k.name}`, 0, 0, '', x, z), S('rastrear', `llamar a ${k.name} a los gritos`, k.id, 3)];
      }
      return [S('rastrear', `llamar a ${k.name} a los gritos`, k.id, 3)];
    }
    case 'llevar': {
      const k = s.byId(d.who);
      if (!k || !k.alive || k.escort !== a.id) return dropD(a, d);
      const home = s.structById(k.home) ?? s.structById(a.home);
      if (!home) { ev.reunite(s, k, a); return null; }
      return [goS(home, `llevar a ${k.name} a su casa`), S('reunir', `devolver a ${k.name} a su familia`, k.id)];
    }
    case 'devolver': {
      const p = s.purses.find(x => x.id === d.ref), o = s.byId(d.who);
      if (!p || p.gone || p.heldBy !== a.id || !o || !o.alive) return dropD(a, d);
      return [S('irAg', `buscar a ${o.name}`, o.id), S('devolver', `devolverle la bolsa a ${o.name}`, o.id, p.id)];
    }
    case 'bolsa': {
      if (d.stage >= 3) { ev.giveUpPurse(s, a, d); return null; }
      const n = d.stage++;
      let x = d.x + Math.cos(n * 2.1) * n * 3, z = d.z + Math.sin(n * 2.1) * n * 3;
      if (!s.world.walkable(x, z)) { x = d.x; z = d.z; }
      return [S('ir', 'volver sobre sus pasos', 0, 0, '', x, z), S('rebuscar', 'buscar la bolsa por el suelo', d.ref, 4)];
    }
    case 'reclamar': {
      const t = s.byId(d.who);
      if (!t || !t.alive || ev.noThink(t)) return dropD(a, d);
      return [S('irAg', `ir a ver a ${t.name}`, t.id), S('reclamar', `reclamarle la bolsa a ${t.name}`, t.id, d.ref)];
    }
    case 'reunion': {
      const g = s.gatherings.find(x => x.id === d.ref);
      if (!g || g.done || s.tick >= g.end) return dropD(a, d);
      const p = ev.spotAt(s, g, a);
      const mine = g.who.includes(a.id);
      if (mine && g.kind === 'boda' && dist(a.x, a.z, p.x, p.z) < 1) return [S('reunirse', ev.gatherBe(g, a), g.id)];
      return [S('ir', ev.gatherGo(g, a), 0, 0, '', p.x, p.z), S('reunirse', ev.gatherBe(g, a), g.id)];
    }
    case 'visita': {
      const b = s.byId(d.who);
      if (!b || !b.alive || !ev.isSick(b) || b.stranded || b.lost) return dropD(a, d);
      const pre: Step[] = [];
      const close = a.partner === b.id || a.children.includes(b.id) || b.children.includes(a.id) || opinion(a, b.id).aff > 0.6;
      if (close && !has(a.inv, 'remedio') && (worstInjury(b)?.severity ?? 0) >= 0.3 && a.coins >= 10) {
        const r = acquire(a, s, 'remedio', 1);
        if (r && estCost(a, s, r) < 36) pre.push(...r);
      }
      if (!pre.length && foodItems.reduce((n, i) => n + (a.inv[i] ?? 0), 0) < 2 && a.coins >= 6) {
        const f = acquire(a, s, 'pan', 1);
        if (f && estCost(a, s, f) < 20) pre.push(...f);
      }
      return [...pre, S('irAg', `ir a ver a ${b.name}`, b.id), S('visitar', `acompañar a ${b.name}`, b.id)];
    }
    case 'apagar': {
      const f = s.fires.find(x => x.id === d.ref);
      if (!f || f.done) return dropD(a, d);
      const well = s.nearestStruct(['pozo'], f.x, f.z, st => st.built, 70);
      const w = well ?? s.world.nearestWater(f.x, f.z);
      if (!w) return dropD(a, d);
      const ang = a.id * 2.39996, fx = f.x + Math.cos(ang) * 3.6, fz = f.z + Math.sin(ang) * 3.6;
      const toFire = s.world.walkable(fx, fz) ? { x: fx, z: fz } : { x: f.x, z: f.z };
      return [well ? goS(well, 'correr al pozo') : S('ir', 'correr a la orilla', 0, 0, '', w.x, w.z), S('balde', 'llenar un balde', f.id),
        S('ir', 'correr al fuego', 0, 0, '', toFire.x, toFire.z), S('tirar', 'echarle agua al fuego', f.id)];
    }
    case 'agradecer': {
      const b = s.byId(d.who);
      if (!b || !b.alive || ev.noThink(b)) return dropD(a, d);
      const pre: Step[] = [];
      if (!giftFor(a) && a.coins >= 8) { const g = acquire(a, s, 'pan', 2); if (g && estCost(a, s, g) < 24) pre.push(...g); }
      return [...pre, S('irAg', `ir a ver a ${b.name}`, b.id), S('regalar', `agradecerle a ${b.name}`, b.id)];
    }
    case 'disculpa': {
      const b = s.byId(d.who);
      if (!b || !b.alive || ev.noThink(b) || !a.faltas.some(f => f.to === b.id)) return dropD(a, d);
      const f = a.faltas.find(x => x.to === b.id)!;
      const pre: Step[] = [];
      if (f.w > 0.4 && !giftFor(a) && a.coins >= 8) { const g = acquire(a, s, 'pan', 2); if (g && estCost(a, s, g) < 24) pre.push(...g); }   // no se va con las manos vacías
      return [...pre, S('irAg', `ir a ver a ${b.name}`, b.id), S('disculparse', `pedirle perdón a ${b.name}`, b.id)];
    }
    case 'ayudar': {
      const site = s.structById(d.ref), b = s.byId(d.who);
      if (!site || site.built || !b || !b.alive) { a.promesas = a.promesas.filter(p => !(p.kind === 'ayudar' && p.to === d.who)); return dropD(a, d); }
      const w = workSite(a, s, site);
      if (w && w.length) return w;
      return [goS(site, `ir a la obra de ${b.name}`), S('esperar', 'dar una mano en lo que haga falta', 0, 3)];
    }
    case 'ensenar': {
      const b = s.byId(d.who);
      const p = a.promesas.find(x => x.kind === 'ensenar' && x.to === d.who);
      if (!b || !b.alive || ev.noThink(b) || !p) return dropD(a, d);
      return [S('irAg', `ir a buscar a ${b.name}`, b.id), S('ensenar', `enseñarle ${p.what} a ${b.name}`, b.id)];
    }
    case 'acompanar': {
      const b = s.byId(d.who);
      if (!b || !b.alive || ev.noThink(b) || !a.promesas.some(x => x.kind === 'acompanar' && x.to === d.who)) return dropD(a, d);
      return [S('irAg', `ir a ver a ${b.name}`, b.id), S('hablar', `acompañar a ${b.name}`, b.id)];
    }
    case 'cuna': {                                   // el bebé llora: ir a verlo y acunarlo un rato
      const b = s.byId(d.who);
      if (!b || !b.alive) return dropD(a, d);
      return [S('irAg', `ir a ver a ${b.name}, que llora`, b.id), S('esperar', `acunar a ${b.name}`, 0, 3)];
    }
    case 'tumba': {
      const gr = s.graves.find(x => x.id === d.ref);
      if (!gr) return dropD(a, d);
      return [S('ir', 'ir al cementerio', 0, 0, '', gr.x + Math.cos(gr.rot) * 1.4, gr.z - Math.sin(gr.rot) * 1.4), S('tumba', `llevarle flores a ${gr.name}`, gr.id)];
    }
  }
  return dropD(a, d);
}

// ------------------------------------------------------------------ bajo techo
const NO_ROOF = new Set<SKind>(['pozo', 'monumento', 'plataforma']);
/** Lo que se hace adentro: quien lo está haciendo bajo techo no tiene por qué salir. */
const INDOOR = new Set<OpId>(['dormir', 'esperar', 'turno', 'estudiar', 'cenar', 'gobernar', 'fabricar', 'ensenar', 'atender', 'acoger',
  'hablar', 'visitar', 'comer', 'comprar', 'vender', 'abastecer', 'jugar', 'pasatiempo', 'guardar', 'retirar', 'usar', 'atizar', 'fogon']);
/** El techo que hay acá (una casa, un taller, la escuela…). */
export function roofAt(s: Sim, x: number, z: number): Structure | null {
  return s.nearestStruct(SKIND_LIST, x, z, st => st.built && !NO_ROOF.has(st.kind), 4.2);
}
/** ¿Está bajo techo, en algo de adentro? */
export function sheltered(a: Agent, s: Sim): boolean {
  if (!roofAt(s, a.x, a.z)) return false;
  const st = a.plan && a.plan.i < a.plan.steps.length ? a.plan.steps[a.plan.i] : null;
  return !st || INDOOR.has(st.op);
}

export const GOALS: GoalDef[] = [
  {
    id: 'sed', urg: a => a.needs.sed * a.needs.sed * 2.9 + (a.needs.sed > 0.6 ? 0.9 : 0) + (a.needs.sed > 0.85 ? 1.6 : 0),
    plan: (a, s) => {
      // al pozo, salvo que la orilla quede bastante más cerca
      const well = s.nearestStruct(['pozo'], a.x, a.z, st => st.built, 70);
      const w = s.world.nearestWater(a.x, a.z);
      const dWell = well ? s.world.travel(a.x, a.z, well.x, well.z) : Infinity, dShore = w ? s.world.travel(a.x, a.z, w.x, w.z) : Infinity;
      if (well && dWell <= dShore + 6) return [goS(well, 'ir al pozo'), S('beber', 'tomar agua del pozo', well.id)];
      if (!w) return null;
      return [S('ir', 'ir a la orilla', 0, 0, '', w.x, w.z), S('beber', 'tomar agua')];
    },
  },
  {
    id: 'hambre',
    // la urgencia por los críos pesa sólo si no lleva comida para ellos: si la lleva, la crianza ya les da
    urg: (a, s) => a.needs.hambre * a.needs.hambre * 2.7 + (a.health < 0.6 ? 0.35 : 0) + (a.needs.hambre > 0.6 ? 0.9 : 0)
      + (a.needs.hambre > 0.85 ? 1.3 : 0)
      + (foodItems.reduce((n, i) => n + (a.inv[i] ?? 0), 0) < hungryKids(a, s) * 3 + 2 ? kidsHunger(a, s) * 1.4 : 0),
    plan: (a, s) => {
      // quien tiene críos con hambre junta de más: la crianza los alimenta de lo que lleven sus padres
      const kids = hungryKids(a, s);
      const extra = kids * 3;
      const withEat = (g: Step[] | null, it: Item, label: string): Step[] | null =>
        g ? [...g, ...(a.needs.hambre > 0.3 ? [S('comer', label, 0, 0, it)] : [])] : null;
      const f = bestFood(a);
      const have = foodItems.reduce((n, i) => n + (a.inv[i] ?? 0), 0);
      if (f && have > kids * 3 && a.needs.hambre > 0.25) return [S('comer', `comer ${ITEMS[f].label.toLowerCase()}`, 0, 0, f)];   // lo reservado para los críos no se toca
      // se comparan las vías y se elige la más rápida: con hambre, nadie busca empleo para después comprar
      const urgent = a.needs.hambre > 0.55;
      const opts: (Step[] | null)[] = [
        a.coins >= 5 ? withEat(acquire(a, s, 'pan', 2 + kids, 0, urgent), 'pan', 'comer pan') : null,
        withEat(acquire(a, s, 'grano', 5 + extra, 0, urgent), 'grano', 'comer grano'),
        withEat(acquire(a, s, 'baya', 3 + extra, 0, urgent), 'baya', 'comer lo recogido'),
        withEat(acquire(a, s, 'pescado', 2 + Math.ceil(extra / 2), 0, urgent), 'pescado', 'comer pescado'),
      ];
      let best: Step[] | null = null, bc = Infinity;
      for (const p of opts) if (p && p.length) { const c = estCost(a, s, p); if (c < bc) { bc = c; best = p; } }
      if (best) return best;
      // desesperado: ir al matorral agotado y esperar que rebrote
      const bush = s.world.nearestRes('arbusto', a.x, a.z, 400, true);
      if (bush) return [S('irRec', 'ir al matorral', bush.id, 0, '', bush.x, bush.z),
                        S('esperar', 'esperar a que vuelvan a salir bayas', 0, 24),
                        S('forrajear', 'rebuscar bayas', bush.id, 2),
                        S('comer', 'comer lo que haya', 0, 0, 'baya')];
      return null;
    },
  },
  {
    id: 'dolor', urg: a => (a.needs.dolor > 0.14 ? a.needs.dolor * 2.35 : 0),
    plan: (a, s) => {
      if (has(a.inv, 'remedio')) return [S('usar', 'tomar el remedio', 0, 0, 'remedio')];
      const w = worstInjury(a);
      const note = w ? (w.kind === 'fiebre' ? 'la fiebre' : `${injName(w.kind)} ${dePart(w.part)}`) : 'el dolor';
      const got = acquire(a, s, 'remedio', 1);
      if (got) return [...got, S('usar', `curarse ${note}`, 0, 0, 'remedio')];
      const home = s.structById(a.home);
      if (home) return [goS(home, 'volver a casa a reposar'), S('dormir', 'reposar la herida', home.id, 8)];
      return [S('esperar', 'aguantar el dolor', 0, 8)];
    },
  },
  {
    // de noche se duerme: pesa el cansancio y pesa la oscuridad; ya dormido, cuesta despertar
    id: 'sueno', urg: (a, s) => {
      const asleep = a.plan?.goal === 'sueno' && a.plan.steps[a.plan.i]?.op === 'dormir';
      return a.needs.sueno * a.needs.sueno * 2 + (isNight(s.tick) ? 0.75 + a.needs.sueno + (asleep ? 0.4 : 0) : 0);
    },
    plan: (a, s) => {
      const home = s.structById(a.home);
      const sp = Math.max(0.3, speedOf(a));
      const far = home ? s.world.travel(a.x, a.z, home.x, home.z) / sp : Infinity;
      if (home && far <= 14) return [goS(home, 'volver a casa'), S('dormir', 'dormir', home.id)];
      // lejos de casa: en su taller, en su empleo o en lo de la familia, si queda a mano; si no, al raso
      const fam = (o: number) => o === a.id || o === a.partner || a.parents.includes(o) || a.children.includes(o);
      // sin casa (se les quemó): en lo de quien les dio techo
      const host = !home && a.lodged ? s.byId(a.lodged) : undefined;
      const hh = host && host.alive ? s.structById(host.home) : undefined;
      if (hh && s.world.travel(a.x, a.z, hh.x, hh.z) / sp <= 22) return [goS(hh, `ir a dormir a lo de ${host!.name}`), S('dormir', `dormir en lo de ${host!.name}`, hh.id)];
      // los primeros días, sin techo: todos alrededor del fuego del campamento
      if (!home && land.campOn(s) && s.world.travel(a.x, a.z, s.camp!.x, s.camp!.z) < 160) {
        const p = land.campSpot(s, a, true);
        return [S('ir', 'volver al campamento', 0, 0, '', p.x, p.z), S('dormir', 'dormir junto al fuego', 0, 0, 'fuego')];
      }
      const roof = s.nearestStruct(SKIND_LIST, a.x, a.z, st => st.built && !BUILD[st.kind].public && (fam(st.owner) || a.job?.at === st.id), sp * 8);
      if (roof) return [goS(roof, `dormir en ${la(roof)}`), S('dormir', `dormir en ${la(roof)}`, roof.id)];
      if (home && far <= 26) return [goS(home, 'volver a casa'), S('dormir', 'dormir', home.id)];
      return [S('dormir', 'dormir a la intemperie')];
    },
  },
  {
    id: 'miedo', urg: a => a.needs.miedo * 2.1,
    plan: (a, s) => {
      let worst = 0, wf = 0.3;
      for (const [id, o] of a.op) if (o.fear > wf) { const f = s.byId(id); if (f && f.alive && dist(f.x, f.z, a.x, a.z) < 40) { wf = o.fear; worst = id; } }
      if (!worst) { a.needs.miedo *= 0.5; return null; }
      const f = s.byId(worst)!;
      return [S('huir', `alejarse de ${f.name}`, worst, 0, '', 0, 0)];
    },
  },
  {
    // la tormenta encima: bajo techo hasta que pase (en casa si queda cerca; si no, en el techo que haya a mano).
    // Quien ya está bajo techo en lo suyo (durmiendo, trabajando en el taller, en la escuela) no se mueve: lo que no
    // hace es salir
    id: 'refugio',
    urg: (a, s) => {
      const w = s.weather;
      if (w.storm < 0.4 || a.afloat || a.swim || ageYears(a) < 3) return 0;
      if (a.plan?.goal === 'refugio' && a.plan.i < a.plan.steps.length) return 1.1 + w.storm * 1.3;
      return sheltered(a, s) ? 0 : 1.1 + w.storm * 1.3;
    },
    plan: (a, s) => {
      const left = Math.max(3, s.weather.stormEnd - s.tick + 2);
      const wait = (what: string, id = 0) => S('esperar', what, id, left);
      const here = roofAt(s, a.x, a.z);
      if (here) return [wait(`esperar ${here.id === a.home ? 'en casa' : `en ${la(here)}`} que pase la tormenta`, here.id)];
      const home = s.structById(a.home);
      const sp = Math.max(0.3, speedOf(a));
      if (home && s.world.travel(a.x, a.z, home.x, home.z) / sp <= 10) return [goS(home, 'correr a casa'), wait('esperar en casa que pase la tormenta', home.id)];
      const roof = s.nearestStruct(SKIND_LIST, a.x, a.z, st => st.built && !NO_ROOF.has(st.kind), sp * 6);
      if (roof) return [goS(roof, `guarecerse en ${la(roof)}`), wait(`esperar en ${la(roof)} que pase la tormenta`, roof.id)];
      if (home) return [goS(home, 'volver a casa con la tormenta'), wait('esperar en casa que pase la tormenta', home.id)];
      if (land.campOn(s) && s.camp) return [S('ir', 'volver al campamento', 0, 0, '', s.camp.x, s.camp.z), wait('aguantar la tormenta junto a los demás')];
      return [wait('aguantar la tormenta')];
    },
  },
  {
    id: 'cobijo',
    urg: (a, s) => {
      if (!isAdult(a) || ownSite(a, s)?.kind === 'choza') return 0;
      if (!a.home && s.tick < a.settle) return 0;                         // recién llegados: primero conocer la isla y juntar
      if (!a.home) return 1.15 + (isNight(s.tick) ? 0.2 : 0);
      if (a.plan?.goal === 'cobijo') return 0.6;                          // ya va en camino: no se arrepiente
      if ((s.tick + a.id) % 40 === 0 && nearWork(a, s)) return 0.6;          // el trabajo queda lejos y hay casa cerca
      // el hijo ya grande que vive en casa ajena se independiza si hay una casa libre
      const h = s.structById(a.home);
      const grown = ageYears(a) >= 18 && (a.partner !== 0 || ageYears(a) >= 24);
      if (!grown || !h || h.owner === a.id || h.owner === a.partner) return 0;
      if (a.plan?.goal === 'cobijo') return 0.55;                         // ya va en camino: no se arrepiente
      return (s.tick + a.id) % 20 === 0 && emptyHome(a, s) ? 0.55 : 0;      // mira cada tanto si hay una casa libre
    },
    plan: (a, s) => {
      if (a.home) { const e = nearWork(a, s) ?? emptyHome(a, s); return e ? [goS(e, `mudarse a ${la(e)}`), S('ocupar', 'instalarse', e.id)] : null; }
      const free = s.vacantHome(a);
      if (free) return [goS(free, `ocupar ${la(free)}`), S('ocupar', 'instalarse', free.id)];
      const d = land.campOn(s) ? s.firstShelter(a) : s.pickDesign(a, 'choza');
      const ruin = ev.burnedOut(s, a.id);
      if (ruin) return [S('ir', 'ir a lo que quedó de su casa', 0, 0, '', ruin.x + 3, ruin.z + 3),
        S('fundar', `levantar ${art(d)} ${d.name.toLowerCase()} donde estaba la que se quemó`, d.id, 0, 'choza', ruin.x, ruin.z)];
      return [S('fundar', `marcar el solar de ${art(d)} ${d.name.toLowerCase()}`, d.id, 0, 'choza')];
    },
  },
  {
    // el primer día: salir a conocer la isla (agua, bosque, bayas, piedra, lo alto) y volver con algo
    id: 'reconocer', urg: (a, s) => {
      if (!land.scouting(s) || !isAdult(a) || a.home || bits(a.explored) >= 3) return 0;
      return 0.95 + a.traits.curiosidad * 0.25;
    },
    plan: (a, s) => {
      const t = land.scoutTarget(s, a);
      if (!t) { a.explored = 31; return null; }
      const go: Record<land.Scout, string> = { agua: 'buscar agua dulce', bosque: 'ir a ver el bosque', bayas: 'buscar algo de comer', piedra: 'buscar piedra', alto: 'subir a lo alto a mirar' };
      const steps = [S('ir', go[t.kind], 0, 0, '', t.x, t.z), S('explorar', 'mirar el lugar', 0, 0, t.kind, t.x, t.z)];
      // y de paso, algo para el fuego o para comer
      if (t.kind === 'bosque' && t.res && armStrength(a) >= 0.35) steps.push(S('talar', 'juntar leña', t.res, (a.inv.madera ?? 0) + 2));
      if (t.kind === 'bayas' && t.res) steps.push(S('forrajear', 'juntar bayas', t.res, (a.inv.baya ?? 0) + 3));
      return steps;
    },
  },
  {
    // sin techo todavía: a la tarde, al fuego del campamento (a encenderlo, a echarle leña, a estar con los otros)
    id: 'campamento', urg: (a, s) => {
      if (!land.campOn(s) || a.home || !isAdult(a)) return 0;
      const h = hourOf(s.tick);
      if (h < 17.5 || h >= 22) return 0;
      return 0.8 + (s.camp!.lit ? 0 : 0.2);
    },
    plan: (a, s) => {
      const c = s.camp!, p = land.campSpot(s, a);
      const go = S('ir', 'volver al fuego', 0, 0, '', p.x, p.z);
      if (!c.lit || c.fuel < 12) {
        if ((a.inv.madera ?? 0) >= 1) return [go, S('atizar', c.lit ? 'echar leña al fuego' : 'encender el fuego')];
        const g = acquire(a, s, 'madera', 1);
        if (g && g.length) return [...g, go, S('atizar', 'llevar leña al fuego')];
      }
      return [go, S('fogon', 'quedarse junto al fuego', 0, 10)];
    },
  },
  {
    // el perro (el propio, o el que le dejaron cuidar) tiene hambre: hay que darle de comer
    id: 'perro', urg: (a, s) => {
      let d: Dog | null = null;                       // el más hambriento de los que cuida (sin armar listas: se pregunta a cada rato)
      for (const x of s.dogs) if (x.alive && (x.keeper === a.id || (x.owner === a.id && !x.keeper)) && (!d || x.hunger > d.hunger)) d = x;
      return d && d.hunger >= 0.45 ? 0.3 + d.hunger * 1.1 + a.traits.empatia * 0.3 : 0;
    },
    plan: (a, s) => {
      const d = dogsInCare(a, s)[0]; if (!d) return null;
      if (foodItems.reduce((n, i) => n + (a.inv[i] ?? 0), 0) < 1) {
        const g = acquire(a, s, 'grano', 3) ?? acquire(a, s, 'baya', 3);
        return g && g.length ? [...g, S('alimentar', `darle de comer a ${d.name}`, d.id)] : null;
      }
      return [S('alimentar', `darle de comer a ${d.name}`, d.id)];
    },
  },
  {
    // un viaje de días: preparar comida, dejar el perro (a la familia o a un amigo), ir, quedarse, volver y recogerlo
    id: 'viaje', urg: a => (a.trip ? 1.0 : 0),
    plan: (a, s) => {
      const t = a.trip!, home = s.structById(a.home);
      if (!home || s.tick - t.started > TICKS_PER_DAY * 12) { endTrip(a, s); return null; }    // algo salió mal: se suspende
      const dog = dogOf(s, a);
      if (t.stage === 'prep') {
        if (foodItems.reduce((n, i) => n + (a.inv[i] ?? 0), 0) < 6) {
          const g = acquire(a, s, 'baya', 6) ?? acquire(a, s, 'grano', 6);
          if (g && g.length) return g;
        }
        if (dog && !t.keeper && !t.withDog) {
          const fam = [s.byId(a.partner), ...a.children.map(c => s.byId(c))].find(x => !!x && x.alive && isAdult(x) && x.home === a.home && !x.trip);
          if (fam) {
            t.keeper = fam.id; dog.keeper = fam.id;
            remember(fam, s.tick, `${a.name} se fue de viaje y me dejó a ${dog.name}`, 0.5, a.id);
            return [S('etapa', `dejarle ${dog.name} a ${fam.name}`, 0, 0, 'ida')];
          }
          const friend = keeperFor(a, s, t);
          if (friend) return [S('irAg', `ir a ver a ${friend.name}`, friend.id), S('encargar', `pedirle a ${friend.name} que cuide a ${dog.name}`, friend.id)];
          t.withDog = true;                                                   // nadie puede: se lo lleva
        }
        return [S('etapa', 'emprender el viaje', 0, 0, 'ida')];
      }
      if (t.stage === 'ida') return [S('ir', `viajar ${aPlace(t.place)}`, 0, 0, '', t.x, t.z), S('etapa', `llegar ${aPlace(t.place)}`, 0, 0, 'alla')];
      if (t.stage === 'alla') {
        if (s.tick >= t.until) return [S('etapa', 'emprender la vuelta', 0, 0, 'vuelta')];
        if (t.what && load(a) < CARRY - 6) {
          const g = acquire(a, s, t.what as Item, Math.min(CARRY - 6, (a.inv[t.what as Item] ?? 0) + 8));
          if (g && g.length) return g;
        }
        return [S('esperar', `recorrer ${t.place}`, 0, 8)];
      }
      if (t.stage === 'vuelta') {
        const pick = !!dog && !!t.keeper && dog.keeper === t.keeper && s.byId(t.keeper)?.home !== a.home;
        return [goS(home, 'volver del viaje'), S('etapa', 'llegar a casa', 0, 0, pick ? 'recoger' : 'fin')];
      }
      const k = s.byId(t.keeper);
      if (!dog || !k || !k.alive || dog.keeper !== k.id) { endTrip(a, s); return null; }
      return [S('irAg', `buscar a ${dog.name} en lo de ${k.name}`, k.id), S('recoger', `recoger a ${dog.name}`, k.id)];
    },
  },
  {
    // lo que le toca hacer por otro: cargar a un náufrago, buscar al que se perdió, ir a un velorio, visitar a un enfermo…
    id: 'deber', urg: (a, s) => ev.topDuty(s, a)?.u ?? 0,
    plan: (a, s) => {
      for (let k = 0; k < 4; k++) {
        const t = ev.topDuty(s, a); if (!t) return null;
        const steps = planDuty(a, s, t.d);
        if (steps && steps.length) { planned = t.d; return steps; }
        if (a.duties.includes(t.d)) { t.d.tries++; if (t.d.tries > 3) dropD(a, t.d); else return null; }
      }
      return null;
    },
  },
  {
    // los críos de siete a trece años van a la escuela por la mañana, si el pueblo tiene una
    id: 'escuela', urg: (a, s) => {
      const y = ageYears(a), h = hourOf(s.tick);
      if (y < 7 || y >= 14 || h < 8 || h > 13) return 0;
      return s.has('escuela') ? 1.05 : 0;
    },
    plan: (a, s) => {
      const sch = s.nearestStruct(['escuela'], a.x, a.z, st => st.built, 200);
      return sch ? [goS(sch, 'ir a la escuela'), S('estudiar', 'aprender en la escuela', sch.id, 16)] : null;
    },
  },
  {
    id: 'guardar', urg: (a, s) => {
      if (load(a) <= CARRY * 0.8) return 0;
      const own = ownSite(a, s);
      if (own && (Object.keys(needsOf(own)) as Item[]).some(i => (a.inv[i] ?? 0) > 0)) return 0;   // lo lleva para su obra
      return 0.95;
    },
    plan: (a, s) => dropoff(a, s) ?? [S('soltar', 'dejar la carga en el suelo')],
  },
  {
    id: 'oficio', urg: (a, s) => {
      if (ageYears(a) < 10) return 0;
      const own = ownSite(a, s);
      return 0.5 + a.traits.industria * 0.55 + (a.coins < 6 ? 0.22 : 0) + (a.job ? 0.12 : 0) - a.needs.sueno * 0.3
        + (own ? (own.kind === 'choza' && !a.home ? 0.8 : 0.45) * (isNight(s.tick) ? (s.power ? 0.6 : 0.25) : 1) : 0);   // a oscuras no se levantan paredes (con luz eléctrica, sí)
    },
    plan: (a, s) => {
      // 1) obras: la propia, la de la familia, la pública, la de los amigos
      const bs = bestSite(a, s);
      const wp = bestWorkplace(a, s);
      if (bs && (bs.sc >= 1.5 || !wp)) { const st = workSite(a, s, bs.st); if (st) return st; }   // la propia, la familiar o la pública
      // 2) poner a la venta lo que lleva; producir en su negocio o empleo
      const shop = myShop(a, s);
      if (shop && BUILD[shop.kind].sells.some(i => (a.inv[i] ?? 0) >= 2))
        return [goS(shop, `abastecer ${la(shop)}`), S('abastecer', 'poner precio', shop.id)];
      if (wp) {
        const pre: Step[] = [];
        let ok = true;
        for (const k of Object.keys(wp.rc.in) as Item[]) {
          if (canPay(wp.w.stock, { [k]: wp.rc.in[k] })) continue;            // la materia prima ya está en el taller
          const sub = acquire(a, s, k, (wp.rc.in[k] ?? 0) * 4);
          if (!sub) { ok = false; break; }
          pre.push(...sub);
        }
        if (ok) return [...pre, goS(wp.w, `ir ${alla(wp.w)}`), S('turno', TURN[wp.it] ?? `hacer ${ITEMS[wp.it].label.toLowerCase()}`, wp.w.id, 0, wp.it)];
      }
      if (bs) { const st = workSite(a, s, bs.st); if (st) return st; }              // con el negocio atendido, ayudar a otros
      // 2b) el oficio de pescador: quien tiene bote sale a la mañana; quien sabe y no tiene, a su pesquero
      const h = hourOf(s.tick);
      if (!wp && (a.skills.pesca >= 0.5 || (a.skills.pesca >= 0.3 && s.stats.hungry > 0.02)) && h >= 5 && h <= 14 && (a.inv.pescado ?? 0) < 6 && load(a) < CARRY * 0.6) {
        const trip = boatTrip(a, s, 4 + Math.round(a.skills.pesca * 4));
        if (trip) return trip;
        if (a.skills.pesca >= 0.45) { const g = acquire(a, s, 'pescado', (a.inv.pescado ?? 0) + 4); if (g && g.length) return g; }
      }
      // 3) acopio, sólo si va liviano: cargar sin destino no tiene sentido
      if (load(a) < CARRY * 0.6) {
        const scarce = s.scarcest();
        const caps: [Item, number][] = [[scarce, 20], ['madera', 14], ['piedra', 10], ['baya', 6], ['hierba', 5]];
        for (const [it, cap] of caps) {
          if ((a.inv[it] ?? 0) >= cap) continue;
          if (it === 'hierba' && !a.know.has('herboristeria')) continue;
          const g = acquire(a, s, it, Math.min(cap, (a.inv[it] ?? 0) + 6));
          if (g && g.length) return g;
        }
      }
      const m = planMoney(a, s, 99, 0);
      if (m && m.length) return m;
      if (load(a) < CARRY * 0.5) {
        const r = s.world.nearestRes(a.skills.cantera > a.skills.tala ? 'roca' : 'arbol', a.x, a.z, 140);
        if (r && armStrength(a) >= 0.35) return [S('irRec', 'practicar el oficio', r.id, 0, '', r.x, r.z), S(r.kind === 'roca' ? 'minar' : 'talar', 'practicar el oficio', r.id, (a.inv[r.kind === 'roca' ? 'piedra' : 'madera'] ?? 0) + 4)];
      }
      return null;
    },
  },
  {
    id: 'fundar', urg: (a, s) => {
      if (!isAdult(a) || !a.home || ownSite(a, s) || !s.canFoundMore()) return 0;
      const reform = a.reformGap >= cg.reformThreshold(a) ? 0.25 + a.reformGap * 0.06 : 0;
      if (s.landFull && !reform) return 0;
      const n = a.owns.filter(id => { const st = s.structById(id); return st && BUILD[st.kind].sells.length > 0; }).length;
      return (0.35 + a.traits.ambicion * 1.15) * (n ? 0.35 : 1) + 0.35 * clamp(load(a) / CARRY, 0, 1) + reform;
    },
    plan: (a, s) => {
      // rehacer la casa propia cuando sabe hacer algo bastante mejor
      if (a.reformGap >= cg.reformThreshold(a)) {
        const home = s.structById(a.home);
        const cur = home ? s.designById(home.design)?.prestige ?? 0 : 0;
        if (home && home.built && home.owner === a.id) {
          if (a.draft && a.draft.kind === home.kind && a.draft.prestige <= cur + 1) a.draft = null;
          const d = s.pickDesign(a, home.kind);
          if (d.prestige > cur + 1) return [S('reformar', `rehacer su casa: ${d.name.toLowerCase()}`, home.id, 0, home.kind)];
        }
        a.reformGap = 0;
      }
      const kind = s.whatToBuild(a);
      if (!kind) return null;
      const d = s.pickDesign(a, kind);
      return [S('fundar', `marcar el solar de ${art(d)} ${d.name.toLowerCase()}`, d.id, 0, kind)];
    },
  },
  {
    id: 'compania', urg: a => Math.pow(a.needs.social, 1.3) * 1.25 + (a.needs.social > 0.2 ? a.traits.empatia * 0.25 : 0),
    plan: (a, s) => {
      const recent = s.tick - a.lastTalk < 12 ? a.lastTalkWith : 0;          // con quien acaba de hablar, después
      const want = s.byId(cg.intentWho(a, s, 'compania'));                   // a quien pensaba ver hoy
      if (want && want.alive && want.id !== recent && !ev.noThink(want) && s.world.travel(a.x, a.z, want.x, want.z) < 150)
        return [S('irAg', `ir a ver a ${want.name}`, want.id), S('hablar', `hablar con ${want.name}`, want.id)];
      const ok = (b: Agent) => (isAdult(b) || ageYears(b) > 6) && b.id !== recent && !ev.noThink(b);
      // en la plaza llena nadie repasa a cien personas: mira a los de alrededor (si hay pocos, más lejos) y busca a los suyos
      let near = s.agentsNear(a.x, a.z, 24, a.id).filter(ok);
      if (near.length < 6) near = s.agentsNear(a.x, a.z, 42, a.id).filter(ok);
      const seen = new Set<number>();
      for (const b of near) seen.add(b.id);
      const reach = (id: number) => {
        if (!id || seen.has(id)) return;
        const b = s.byId(id);
        if (b && b.alive && ok(b) && (b.x - a.x) ** 2 + (b.z - a.z) ** 2 <= 42 * 42) { near.push(b); seen.add(id); }
      };
      reach(a.partner);
      for (const id of a.dear) reach(id);
      if (!near.length) return null;
      let best = near[0], bs = -Infinity;
      for (const b of near) {
        const o = peekOp(a, b.id);
        const sc = o.aff * 2 + (1 - o.known) * a.traits.curiosidad * 1.6 - o.fear * 3 - s.world.travel(a.x, a.z, b.x, b.z) * 0.05
          + (a.partner === b.id ? 1.2 : 0) + cg.socialBias(a, b, s);
        if (sc > bs) { bs = sc; best = b; }
      }
      return [S('irAg', `buscar a ${best.name}`, best.id), S('hablar', `hablar con ${best.name}`, best.id)];
    },
  },
  {
    id: 'pareja', urg: a => (isAdult(a) && !a.partner && ageYears(a) < 48 ? 1.3 : 0),
    plan: (a, s) => {
      let best: Agent | null = null, bs = 0.12;
      for (const b of s.agentsNear(a.x, a.z, 70, a.id)) {
        if (!isAdult(b) || b.partner || b.sex === a.sex || Math.abs(ageYears(a) - ageYears(b)) > 16 || ev.noThink(b)) continue;
        if (a.parents.includes(b.id) || a.children.includes(b.id)) continue;
        if (!land.metLongEnough(s, a, b)) continue;                       // a quien recién conoce, no
        const o = opinion(a, b.id);
        const sc = o.aff * 2 + o.trust + b.status * 0.02 - dist(a.x, a.z, b.x, b.z) * 0.012;
        if (sc > bs) { bs = sc; best = b; }
      }
      if (!best) return null;
      return [S('irAg', `buscar a ${best.name}`, best.id), S('cortejar', `cortejar a ${best.name}`, best.id)];
    },
  },
  {
    // el deseo de formar familia: juntarse en casa; quedar embarazada no es seguro ni inmediato
    id: 'hijo', urg: (a, s) => (s.canConceive(a) && ageYears(a) >= 18 ? 0.55 + a.traits.empatia * 0.4 : 0),
    plan: (a, s) => {
      const p = s.byId(a.partner); const home = s.structById(a.home);
      if (!p || !home) return null;
      return [S('irAg', `encontrarse con ${p.name}`, p.id), goS(home, 'ir a casa'), S('engendrar', 'formar familia', p.id)];
    },
  },
  {
    id: 'venganza', urg: (a, s) => {
      const t = s.byId(a.grudge);
      if (!t || !t.alive || t.id === a.id) return 0;
      const o = opinion(a, a.grudge);
      if (o.aff > -0.35) return 0;
      // nadie sale a ajustar cuentas con el cuerpo roto, ni vuelve a pegar apenas pegó
      const calm = clamp((s.tick - a.lastCrime) / (TICKS_PER_DAY * 6), 0, 1);
      return clamp((-o.aff - 0.35) * (0.55 + a.traits.agresion * 1.3) * 1.5 - o.fear * 0.9 - (a.health < 0.6 ? 0.6 : 0) - a.needs.dolor * 0.8, 0, 1.45) * calm;
    },
    plan: (a, s) => {
      const t = s.byId(a.grudge); if (!t) return null;
      const plot = s.plotById(a.plot);
      if (plot && plot.target === a.grudge) {
        if (plot.progress >= 1 && plot.leader === a.id) return [S('irAg', `encarar a ${t.name}`, t.id), S('golpear', 'ajustar cuentas', t.id)];
        // reclutar: alguien que también lo deteste
        const cand = s.agentsNear(a.x, a.z, 60, a.id).find(b => isAdult(b) && !b.plot && !ev.noThink(b) && opinion(b, t.id).aff < -0.15 && opinion(a, b.id).trust > 0.15);
        if (cand) return [S('irAg', `tantear a ${cand.name}`, cand.id), S('hablar', `conspirar con ${cand.name}`, cand.id, 1)];
        const ally = s.byId(plot.members.find(m => m !== a.id) ?? 0);
        if (ally) return [S('irAg', `reunirse con ${ally.name}`, ally.id), S('hablar', 'tramar en secreto', ally.id, 1)];
        return [S('esperar', 'esperar su momento', 0, 10)];
      }
      if (a.traits.agresion > 0.62 && a.needs.miedo < 0.3 && opinion(a, t.id).fear < 0.45) {
        return [S('irAg', `encarar a ${t.name}`, t.id), S('golpear', `golpear a ${t.name}`, t.id)];
      }
      if (opinion(a, t.id).aff > -0.55) return null;                    // rabia, sí; tanto como para conspirar, no
      s.foundPlot(a, t.id);
      return [S('esperar', `urdir algo contra ${t.name}`, 0, 6)];
    },
  },
  {
    id: 'poder', urg: (a, s) => {
      if (!isAdult(a)) return 0;
      if (a.role === 'presidente') return 0.95;
      if (s.gov.electionOpen) return s.gov.candidates.includes(a.id) ? 1.35 : (a.votedFor ? 0 : 1.1);
      const hall = s.has('ayuntamiento');
      if (hall && a.know.has('gobierno') && a.traits.ambicion > 0.55) return 0.45 + a.traits.ambicion * 0.3;
      return 0;
    },
    plan: (a, s) => {
      const hall = s.allStructs('ayuntamiento').find(st => st.built);
      if (!hall) return null;
      if (a.role === 'presidente') return [goS(hall, 'presidir el ayuntamiento'), S('gobernar', 'gobernar', hall.id)];
      if (s.gov.electionOpen) {
        if (s.gov.candidates.includes(a.id)) {
          const v = s.agentsNear(a.x, a.z, 75, a.id).filter(b => isAdult(b) && !b.votedFor && !ev.noThink(b))
            .sort((p, q) => dist(a.x, a.z, p.x, p.z) - dist(a.x, a.z, q.x, q.z))[0];
          if (v) return [S('irAg', `pedir el voto de ${v.name}`, v.id), S('campana', `convencer a ${v.name}`, v.id)];
          return [goS(hall, 'ir al ayuntamiento'), S('esperar', 'esperar el recuento', 0, 12)];
        }
        return [goS(hall, 'ir a votar'), S('votar', 'votar', hall.id)];
      }
      a.blocked.set('poder', s.tick + Math.round(TICKS_PER_DAY * 0.6));    // un rato por día: después, a lo suyo
      return [goS(hall, 'hacerse ver en el ayuntamiento'), S('esperar', 'tejer influencias', 0, 6)];
    },
  },
  {
    id: 'orden', urg: (a, s) => (a.role === 'guardia' && s.gov.outlaws.size ? 1.0 : 0),
    plan: (a, s) => {
      for (const id of s.gov.outlaws) {
        const t = s.byId(id);
        if (t && t.alive && t.id !== a.id) return [S('irAg', `perseguir a ${t.name}`, t.id), S('golpear', 'prender al proscrito', t.id, 1)];
      }
      return [S('patrullar', 'patrullar el pueblo', 0, 14)];
    },
  },
  {
    id: 'robar', urg: (a, s) => {
      if (!isAdult(a) || a.role === 'guardia' || a.role === 'presidente') return 0;
      const poor = a.coins < 3 && invValue(a.inv) < 10 ? 0.25 : 0;
      const u = a.traits.codicia * 0.9 + (1 - a.traits.empatia) * 0.7 - 1.1 + poor + (a.needs.hambre > 0.55 ? 0.4 : 0)
        - a.needs.miedo * 0.6 - (a.crimes > 2 ? 0.3 : 0) - (s.gov.outlaws.size && s.gov.guards.length ? 0.25 : 0);
      const calm = clamp((s.tick - a.lastCrime) / (TICKS_PER_DAY * 14), 0, 1);   // después de robar, un tiempo quieto
      const early = 0.2 + 0.8 * clamp((s.tick - land.LANDING) / (TICKS_PER_DAY * 30), 0, 1);   // al principio se necesitan todos
      return clamp(u, 0, 1.4) * calm * early;
    },
    plan: (a, s) => {
      let best: Structure | null = null, bs = 0;
      for (const st of s.structs) {
        if (!st.built || st.owner === a.id || st.id === a.home || !knows(a, st)) continue;
        const val = ITEM_LIST.reduce((v, i) => v + (st.stock[i] ?? 0) * ITEMS[i].value, 0);
        if (val < 4) continue;
        const o = opinion(a, st.owner);
        const guards = s.agentsNear(st.x, st.z, 22).filter(g => g.role === 'guardia').length;
        const sc = Math.min(val, 40) * 0.05 - o.aff * 2.2 - o.fear - guards * 2 - dist(a.x, a.z, st.x, st.z) * 0.01;
        if (sc > bs) { bs = sc; best = st; }
      }
      if (!best) return null;
      const own = s.byId(best.owner);
      return [goS(best, `merodear ${BUILD[best.kind].label.toLowerCase()} de ${own?.name ?? '?'}`),
              S('esperar', 'esperar a que nadie mire', 0, 4), S('robar', 'robar', best.id)];
    },
  },
  {
    // los chicos juegan: con el amigo de siempre o con quien esté cerca; si un viejo cuenta historias, a escucharlo
    id: 'jugar', urg: (a, s) => {
      const y = ageYears(a), h = hourOf(s.tick);
      if (y < 4 || y >= 14 || h < 9 || h > 19.5) return 0;
      return 0.32 + a.needs.social * 0.5;
    },
    plan: (a, s) => {
      const st = s.story, e = st ? s.byId(st.who) : undefined;
      if (st && e && e.alive && st.until > s.tick + 2 && dist(a.x, a.z, st.x, st.z) < 70) {
        const ang = a.id * 2.39996, x = st.x + Math.cos(ang) * 2.4, z = st.z + Math.sin(ang) * 2.4;
        return [S('ir', `ir a escuchar a ${e.name}`, 0, 0, '', s.world.walkable(x, z) ? x : st.x, s.world.walkable(x, z) ? z : st.z), S('esperar', `escuchar las historias de ${e.name}`, 0, Math.max(2, st.until - s.tick))];
      }
      const m = life.playmate(s, a);
      if (m) return [S('irAg', `ir a jugar con ${m.name}`, m.id), S('jugar', `jugar con ${m.name}`, m.id)];
      const dog = s.dogs.find(d => d.alive && (d.owner === a.id || a.parents.includes(d.owner)) && dist(d.x, d.z, a.x, a.z) < 30);
      if (dog) return [S('jugar', `jugar con ${dog.name}`, 0)];
      const home = s.structById(a.home);
      return home ? [goS(home, 'volver a casa'), S('esperar', 'jugar solo cerca de casa', 0, 4)] : [S('esperar', 'jugar solo', 0, 4)];
    },
  },
  {
    // hacerse un bote: quien pesca de verdad, y sabe trabajar la madera, quiere salir mar adentro
    id: 'bote', urg: (a, s) => {
      if (a.afloat) return 0;
      const y = ageYears(a), h = hourOf(s.tick);
      if (y < 16 || y > 64 || h < 8 || h > 16.5 || a.needs.hambre > 0.6 || a.needs.sueno > 0.6 || a.needs.dolor > 0.3) return 0;
      if (a.skills.pesca < 0.3 && !(a.pastime === 'pescar' && a.skills.pesca >= 0.18)) return 0;
      if (!a.know.has('tala') || tiedToShore(a, s)) return 0;
      if (s.fleet.some(b => b.owner === a.id && b.prog < 1)) return 0.5 + a.traits.industria * 0.1;   // el que dejó a medias
      const mine = s.boatOf(a);
      if (mine && needsFix(mine, s) && s.weather.storm < 0.3) return 0.3 + (0.62 - mine.hp) * 0.7 + a.traits.industria * 0.08;   // golpeado: a arreglarlo
      if (mine && mine.hp > 0.2 && (BOAT_RANK.indexOf(bestKind(a, s)) <= BOAT_RANK.indexOf(mine.kind) || s.tick - mine.built < 5 * TICKS_PER_YEAR)) return 0;
      if (!mine && s.fleet.filter(b => b.hp > 0 && b.owner).length >= Math.max(2, Math.ceil(s.living() / 10))) return 0;   // no todos tienen bote
      return 0.24 + a.skills.pesca * 0.34 + (a.pastime === 'pescar' ? 0.08 : 0) + a.traits.industria * 0.08;
    },
    plan: (a, s) => {
      const wip = s.fleet.find(b => b.owner === a.id && b.prog < 1);
      if (wip) return [S('ir', `ir a seguir con ${elBote(wip.kind)}`, 0, 0, '', wip.x, wip.z), S('hacerBote', `seguir con ${elBote(wip.kind)}`, wip.id)];
      const hurt = s.boatOf(a);
      if (hurt && needsFix(hurt, s)) {                                        // sacarlo a la arena, darlo vuelta y emparcharlo
        const wood = acquire(a, s, 'madera', fixWood(hurt));
        if (!wood) return null;
        return [...wood, S('ir', `ir hasta ${elBote(hurt.kind)}`, 0, 0, '', hurt.x, hurt.z), S('arreglarBote', `arreglar ${elBote(hurt.kind)}`, hurt.id)];
      }
      const kind = bestKind(a, s), k = BOAT[kind];
      const m = chooseMooring(a, s);
      if (!m) return null;
      const wood = acquire(a, s, 'madera', k.wood);
      if (!wood) return null;
      return [...wood, S('ir', 'ir a la orilla', 0, 0, '', m.x, m.z), S('hacerBote', `hacer ${unBote(kind)}`, 0, 0, kind, m.x, m.z)];
    },
  },
  {
    // los ratos libres: lo que le gusta hacer, en su lugar (a la tarde, cuando no hay nada más urgente)
    id: 'ocio', urg: (a, s) => {
      if (!a.pastime || ageYears(a) < 15) return 0;
      const h = hourOf(s.tick);
      if (h < 17 || h > 21.5) return 0;
      return 0.22 + a.emo.pena * 0.3 + a.emo.inquietud * 0.2 + (a.lifeSat < 0.35 ? 0.1 : 0) + (a.pastime === 'historias' ? 0.1 : 0);
    },
    plan: (a, s) => {
      const spot = life.spotOf(s, a);
      if (!spot) return null;
      if (a.pastime === 'pescar') { const trip = boatTrip(a, s, 2, true); if (trip) return trip; }   // con bote: un rato al mar
      if (a.pastime === 'dados') {
        const m = life.cardMate(s, a);
        return m ? [S('irAg', `ir a buscar a ${m.name}`, m.id), S('pasatiempo', `jugar a los dados con ${m.name}`, m.id, 6)] : null;
      }
      return [S('ir', `ir a ${spot.name}`, 0, 0, '', spot.x, spot.z), S('pasatiempo', life.pastimeText(a).replace(/^salir a caminar$/, 'mirar el paisaje'), 0, 8)];
    },
  },
  {
    // la cena en familia: a la noche, en casa, con los suyos
    id: 'cena', urg: (a, s) => {
      const h = hourOf(s.tick);
      if (h < 19 || h > 21 || !a.home || a.dinnerDay === s.day || ageYears(a) < 4) return 0;
      const home = s.structById(a.home);
      if (!home || !home.built || !s.agents.some(b => b !== a && b.alive && b.home === a.home)) return 0;
      return 0.62 + (a.partner ? 0.08 : 0) + (a.children.length ? 0.08 : 0);
    },
    plan: (a, s) => { const home = s.structById(a.home); return home ? [goS(home, 'volver a casa a cenar'), S('cenar', 'cenar en familia', home.id)] : null; },
  },
  {
    // sin nada que hacer: descansar en casa (o donde esté), no caminar sin rumbo
    id: 'vagar', urg: () => 0.08,
    plan: (a, s) => {
      const home = s.structById(a.home);
      return home && s.world.travel(a.x, a.z, home.x, home.z) < speedOf(a) * 3
        ? [goS(home, 'volver a casa'), S('esperar', 'descansar en casa', 0, 6)]
        : [S('esperar', 'descansar un rato', 0, 4)];
    },
  },
];

// ------------------------------------------------------------------- decisión
const RANK_G: GoalDef[] = [], RANK_U: number[] = [];
export function think(a: Agent, s: Sim) {
  if (a.afloat && afloatThink(a, s)) return;
  let cur = a.plan && a.plan.i < a.plan.steps.length && !a.replan ? a.plan : null;
  if (cur && cur.goal === 'deber') {
    const t = ev.topDuty(s, a);
    if (!cur.duty || !a.duties.includes(cur.duty) || (t && t.d !== cur.duty && t.u > cur.urg + 0.35)) cur = null;
  }
  // se ordena a medida que se puntúa (de mayor a menor; a igual puntaje, en el orden de las metas)
  let n = 0, curU = -1;
  const blocked = a.blocked.size > 0;
  for (const g of GOALS) {
    if (blocked && !VITAL.has(g.id) && g.id !== cur?.goal && (a.blocked.get(g.id) ?? 0) > s.tick) continue;   // lo que ya está haciendo, lo termina
    let u = g.urg(a, s);
    if (u <= 0) continue;
    u = Math.max(0.01, u + cg.bias(a, s, g.id));                       // el ánimo, los sueños y lo que tenía pensado
    if (cur && cur.goal === g.id) { curU = u; u += 0.26; }       // compromiso: no cambiar de idea sin motivo
    let i = n++;
    while (i > 0 && RANK_U[i - 1] < u) { RANK_G[i] = RANK_G[i - 1]; RANK_U[i] = RANK_U[i - 1]; i--; }
    RANK_G[i] = g; RANK_U[i] = u;
  }
  if (!n) return;
  const scored: [GoalDef, number][] = [];
  for (let i = 0; i < Math.min(5, n); i++) scored.push([RANK_G[i], RANK_U[i]]);
  if (cur) {
    cur.urg = curU;
    if (scored[0][0].id === cur.goal || scored[0][1] < curU + 0.35) return;
  }
  a.replan = 0;
  // si la mejor idea es imposible ahora, se aparca un rato y se piensa en la siguiente: nada de quedarse en blanco
  for (let k = 0; k < Math.min(5, scored.length); k++) {
    const [g, u] = scored[k];
    if (cur && g.id === cur.goal) return;
    planned = undefined;
    const steps = g.plan(a, s);
    if (steps && steps.length) {
      a.plan = { goal: g.id, steps, i: 0, urg: u, duty: g.id === 'deber' ? planned : undefined };
      if (k === 0 && scored.length > 1) life.deliberate(s, a, g.id, u, scored[1][0].id, scored[1][1]);   // si dudó, lo dice
      a.opTimer = 0; a.path = null; a.stuck = 0; a.lastGoal = g.id;
      return;
    }
    a.failWhy = `${g.id}: sin plan`;
    if (!VITAL.has(g.id) && g.id !== 'deber') a.blocked.set(g.id, s.tick + 24 + s.rng.int(0, 24));
  }
  if (!cur) {
    const home = s.structById(a.home);
    const steps = home && s.world.travel(a.x, a.z, home.x, home.z) < speedOf(a) * 3
      ? [goS(home, 'volver a casa'), S('esperar', 'descansar en casa', 0, 6)]
      : [S('esperar', 'descansar un rato', 0, 4)];
    a.plan = { goal: 'vagar', steps, i: 0, urg: 0.08 };
  }
}

/** Lo que haría ahora, de lo más urgente a lo menos, sin decidir nada (para quien vive su vida y quiere saber qué
 *  le pide el cuerpo, la cabeza y lo que prometió). */
export function rankGoals(a: Agent, s: Sim, n = 4): { id: string; u: number }[] {
  const out: { id: string; u: number }[] = [];
  for (const g of GOALS) {
    if (a.blocked.size && !VITAL.has(g.id) && (a.blocked.get(g.id) ?? 0) > s.tick) continue;
    let u = g.urg(a, s);
    if (u <= 0) continue;
    u = Math.max(0.01, u + cg.bias(a, s, g.id));
    out.push({ id: g.id, u });
  }
  return out.sort((p, q) => q.u - p.u).slice(0, n);
}
/** Hace suya una meta: la planea como la planearía él y la encamina. Si ahora no hay cómo, lo dice (false). */
export function adopt(a: Agent, s: Sim, goal: string): boolean {
  const g = GOALS.find(x => x.id === goal);
  if (!g) return false;
  planned = undefined;
  const steps = g.plan(a, s);
  if (!steps || !steps.length) { a.failWhy = `${goal}: sin plan`; return false; }
  a.plan = { goal, steps, i: 0, urg: 1, duty: goal === 'deber' ? planned : undefined, mine: true };
  a.opTimer = 0; a.path = null; a.stuck = 0; a.lastGoal = goal; a.replan = 0;
  return true;
}
/** Un plan a mano (dormir acá, comer, talar este árbol…): lo ejecuta como cualquier otro. */
export function order(a: Agent, goal: string, steps: Step[]) {
  a.plan = { goal, steps, i: 0, urg: 1, mine: true };
  a.opTimer = 0; a.path = null; a.stuck = 0; a.replan = 0;
}

export function act(a: Agent, s: Sim) {
  if (!a.plan) { return; }
  const p = a.plan;
  if (p.i >= p.steps.length) { a.plan = null; return; }
  const st = p.steps[p.i];
  a.thought = st.label;
  if (a.holdUntil > s.tick && !VITAL.has(p.goal) && HELD.has(st.op) && !(p.mine && s.ctrl === a.id)) { a.moving = 0; return; }   // le están hablando: espera (salvo que vos lo mandes a otro lado)
  if (HELD.has(st.op) && !p.out && s.weather.storm >= 0.4 && stormStays(a, s, p)) return;
  const r = OPS[st.op](a, st, s);
  if (r === 'ok') {
    p.i++; a.opTimer = 0; a.fails = 0;
    if (p.i >= p.steps.length) { a.plan = null; cg.planDone(a, s, p.goal, p.duty?.who ?? 0, p.duty?.kind ?? ''); }
  } else if (r === 'fail') {
    a.failWhy = `${p.goal}: falló ${st.op}`;
    if (st.a1) a.tried.set(`${st.op}:${st.a1}`, s.tick + 36);            // no insistir en lo mismo, en el mismo sitio
    a.plan = null; a.replan = 1; a.path = null; a.stuck = 0;
    if (p.duty) { if (++p.duty.tries > 3) a.duties = a.duties.filter(x => x !== p.duty); }      // un compromiso que no sale, se abandona
    else if (++a.fails > 4 && !VITAL.has(p.goal)) { a.blocked.set(p.goal, s.tick + 50 + a.fails * 15); a.fails = 0; }
  }
}

/** Bajo techo, a punto de salir con la tormenta encima: ¿vale la pena? Si lo que iba a hacer no apura más que
 *  mojarse (y que caiga un rayo), se queda adentro hasta que pase; si apura, sale igual (y no lo vuelve a pensar). */
let REFUGIO: GoalDef | undefined;
function stormStays(a: Agent, s: Sim, p: Plan): boolean {
  p.out = true;
  if (p.goal === 'refugio' || VITAL.has(p.goal) || s.ctrl === a.id || !roofAt(s, a.x, a.z)) return false;
  const u = 1.1 + s.weather.storm * 1.3;
  if (u <= p.urg + 0.26) return false;
  REFUGIO ??= GOALS.find(g => g.id === 'refugio');
  const steps = REFUGIO?.plan(a, s);
  if (!steps || !steps.length) return false;
  a.plan = { goal: 'refugio', steps, i: 0, urg: u };
  a.opTimer = 0; a.path = null; a.stuck = 0; a.moving = 0; a.lastGoal = 'refugio';
  if (s.rng.chance(0.35)) cg.think(a, s, ageYears(a) < 12 ? 'No me dejan salir con tormenta.' : s.rng.pick(['Con esta tormenta no salgo.', 'Mejor espero que pase.', 'Así no se puede salir.']));
  return true;
}
type Res = 'run' | 'ok' | 'fail';
const HELD = new Set<OpId>(['ir', 'irRec', 'irAg', 'vagar', 'huir']);

function nearStruct(a: Agent, s: Sim, id: number): Structure | null {
  const st = s.structById(id);
  if (!st) return null;
  a.seen.add(st.id);
  return dist(a.x, a.z, st.x, st.z) < 4.2 ? st : null;
}

const OPS: Record<OpId, (a: Agent, st: Step, s: Sim) => Res> = {
  ir: (a, st, s) => {
    const t = st.a1 ? s.structById(st.a1) : null;
    const x = t ? t.x : st.x, z = t ? t.z : st.z;
    if (t) a.seen.add(t.id);
    if (goto(a, s, x, z, t ? 3 : 2.2)) return 'ok';
    return a.stuck > 24 ? 'fail' : 'run';
  },
  irAg: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive) return 'fail';
    if (goto(a, s, b.x, b.z, 2.6)) { b.holdUntil = Math.max(b.holdUntil, s.tick + 4); return 'ok'; }
    return a.stuck > 24 ? 'fail' : 'run';
  },
  irRec: (a, st, s) => {
    const r = s.resById(st.a1);
    if (!r) return 'fail';
    if (goto(a, s, r.x, r.z, 2.4)) return 'ok';
    return a.stuck > 24 ? 'fail' : 'run';
  },
  beber: a => { a.needs.sed = 0; a.thought = 'Bebe'; return 'ok'; },
  comer: (a, st, s) => {
    let ate = 0;
    const reserve = hungryKids(a, s) * 3;
    for (let k = 0; k < 8 && a.needs.hambre > 0.15 && foodItems.reduce((n, i) => n + (a.inv[i] ?? 0), 0) > reserve; k++) {
      const it = (bestFood(a) ?? st.s1) as Item | undefined;
      if (!it || !eat(a, it)) break;
      ate++;
    }
    return ate || a.needs.hambre < 0.3 ? 'ok' : 'fail';
  },
  forrajear: (a, st, s) => work(a, s, st, 'arbusto', 'baya', 'agricultura', 8),
  pescar: (a, st, s) => fish(a, s, st),
  hacerBote: (a, st, s) => buildBoat(a, s, st),
  arreglarBote: (a, st, s) => fixBoat(a, s, st),
  zarpar: (a, st, s) => embark(a, s, st),
  remar: (a, st, s) => {
    const b = s.boatById(a.afloat);
    if (!b) { a.afloat = 0; return 'fail'; }
    return row(a, s, b, st.x, st.z) ? 'ok' : 'run';
  },
  pescarMar: (a, st, s) => fishSea(a, s, st),
  amarrar: (a, st, s) => moor(a, s),
  talar: (a, st, s) => work(a, s, st, 'arbol', 'madera', 'tala', 8),
  minar: (a, st, s) => work(a, s, st, 'roca', 'piedra', 'cantera', 8),
  hierba: (a, st, s) => work(a, s, st, 'hierba', 'hierba', 'herboristeria', 5),
  fabricar: (a, st, s) => {
    const want = st.s1 as Item;
    const rc = RECIPES[want]; if (!rc) return 'fail';
    if (rc.at) { const sh = nearStruct(a, s, st.a1); if (!sh || !sh.built) return 'fail'; }
    if (!canPay(a.inv, rc.in)) return (a.inv[want] ?? 0) > 0 ? 'ok' : 'fail';
    if (a.opTimer <= 0) a.opTimer = 4;
    a.moving = 0;
    if (--a.opTimer > 0) return 'run';
    payFrom(a.inv, rc.in);
    add(a.inv, want, Math.max(1, Math.round(rc.qty * (0.7 + a.skills[rc.skill] * 0.6) * (0.4 + 0.6 * armStrength(a)))));
    learnChance(a, rc.skill);
    s.tryDiscover(a, rc.skill);
    s.counters.crafted++;
    return (a.inv[want] ?? 0) >= (st.a2 || 1) ? 'ok' : 'run';
  },
  soltar: (a, st, s) => {
    const keep = keepList(a, s, true);
    let dropped = 0;
    for (const it of ITEM_LIST) {
      const n = (a.inv[it] ?? 0) - (keep[it] ?? 0);
      if (n > 0) { add(a.inv, it, -n); dropped += n; }
    }
    return dropped ? 'ok' : 'fail';
  },
  guardar: (a, st, s) => {
    const d = nearStruct(a, s, st.a1); if (!d || !d.built) return 'fail';
    const keep = keepList(a, s, false);
    let moved = 0;
    for (const it of ITEM_LIST) {
      const n = (a.inv[it] ?? 0) - (keep[it] ?? 0);
      if (n > 0) { add(a.inv, it, -n); add(d.stock, it, n); moved += n; }
    }
    if (moved && d.owner !== a.id) { const o = s.byId(d.owner); if (o) nudge(o, a.id, { aff: 0.03, trust: 0.03, debt: 1 }); }
    return moved ? 'ok' : 'fail';
  },
  retirar: (a, st, s) => {
    const d = nearStruct(a, s, st.a1); if (!d || !d.built) return 'fail';
    const it = st.s1 as Item;
    const n = Math.min(st.a2 || 1, d.stock[it] ?? 0, CARRY - load(a));
    if (n <= 0) return 'fail';
    add(d.stock, it, -n); add(a.inv, it, n);
    if (d.owner !== a.id && d.kind === 'almacen') {
      const o = s.byId(d.owner);
      if (o) { nudge(o, a.id, { debt: 1 }); }
    }
    return 'ok';
  },
  entregar: (a, st, s) => {
    const site = nearStruct(a, s, st.a1); if (!site || site.built) return 'fail';
    const need = needsOf(site);
    let moved = false, worth = 0;
    for (const k of Object.keys(need) as Item[]) {
      const n = Math.min(need[k] ?? 0, a.inv[k] ?? 0);
      if (n > 0) { add(a.inv, k, -n); add(site.delivered, k, n); moved = true; worth += ITEMS[k].value * n; site.lastWork = s.tick; }
    }
    if (moved && site.owner !== a.id) { nudge(s.byId(site.owner)!, a.id, { aff: 0.06, trust: 0.05, debt: 2 }); }
    if (moved && BUILD[site.kind].public) payPublic(a, s, worth * 0.5);            // el ayuntamiento paga el material
    return moved ? 'ok' : 'fail';
  },
  obrar: (a, st, s) => {
    const site = nearStruct(a, s, st.a1); if (!site) return 'fail';
    if (site.built) return 'ok';
    const cap = site.work * deliveredFrac(site);
    if (site.progress >= cap - 0.001 && cap < site.work - 0.001) return 'fail';   // falta material: a acarrear
    if (!crewRoom(a, s, site)) return 'fail';                                    // ya no cabe nadie: a otra cosa
    if (site.dayAt !== s.day) { site.dayAt = s.day; site.dayWork = 0; }
    const today = dayCap(s, site) - (site.dayWork ?? 0);
    if (today <= 0.001) return 'ok';                                             // por hoy está: hay que dejar que frague
    (site.crew ??= new Map()).set(a.id, s.tick);
    const labor = (0.6 + a.skills.construccion * 1.6 + (has(a.inv, 'hacha') ? 0.5 : 0) + (has(a.inv, 'maquina') ? 0.9 : 0)) * (0.35 + 0.65 * armStrength(a))
      * (isNight(s.tick) ? (s.power ? 0.9 : 0.5) : 1) * (s.knownAlive.has('robotica') ? 1.5 : 1);   // con máquinas y robots, la obra vuela
    const put = Math.min(labor, today, cap - site.progress);
    site.progress += Math.max(0, put); site.dayWork = (site.dayWork ?? 0) + Math.max(0, put);
    site.lastWork = s.tick;
    s.tryDiscover(a, 'construccion');
    if (BUILD[site.kind].public && (s.tick + a.id) % 4 === 0) payPublic(a, s, 1);   // jornal de obra pública
    learnChance(a, 'construccion');
    if (!site.workers.includes(a.id)) site.workers.push(a.id);
    if (s.rng.chance(0.0016 * (1 - a.skills.construccion))) {
      const part: Part = s.rng.pick(['mano der', 'codo der', 'espalda', 'pierna izq']);
      injure(a, 'golpe', part, s.rng.range(0.12, 0.3), s.day, 0);
      const obra = `${BUILD[site.kind].fem ? 'la' : 'el'} ${BUILD[site.kind].label.toLowerCase()}`;
      remember(a, s.tick, `Me lastimé ${partName(part)} levantando ${obra}`, 0.5);
      s.log(`${a.name} se lastima ${partName(part)} levantando ${obra}`, 'bad');
    }
    if (site.progress >= site.work - 0.001) { s.finishStructure(site, a); return 'ok'; }
    return 'run';
  },
  fundar: (a, st, s) => {
    const kind = st.s1 as SKind;
    const d = (st.a1 ? s.designById(st.a1) : undefined) ?? (a.draft && a.draft.kind === kind ? a.draft : s.pickDesign(a, kind));
    if (!s.foundSite(a, d, st.x || st.z ? { x: st.x, z: st.z } : undefined, !!(st.x || st.z))) return 'fail';
    a.replan = 1;
    return 'ok';
  },
  comprar: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh || !sh.built) return 'fail';
    const own = s.byId(sh.owner); const it = st.s1 as Item;
    if (!own || (sh.stock[it] ?? 0) <= 0) return 'fail';
    const price = askPrice(own, it, sh.stock[it] ?? 0);
    const keep: Item[] = ['pan', 'baya', 'remedio', it];
    let bought = 0, swapped = '', credit = 0;
    // si no le alcanza y tiene hambre (o dolor), quien tiene de sobra le fía: pesa el corazón, el aprecio y cuánto le sobra
    const fam = own.partner === a.id || own.parents.includes(a.id) || own.children.includes(a.id);
    const needy = (ITEMS[it].food > 0 && a.needs.hambre > 0.45) || (it === 'remedio' && a.needs.dolor > 0.3);
    const will = own.traits.empatia * 0.6 + opinion(own, a.id).aff * 0.5 + ((sh.stock[it] ?? 0) >= 30 ? 0.45 : 0)
      - own.traits.codicia * 0.4 - Math.max(0, opinion(a, own.id).debt) * 0.02 + (fam ? 1 : 0);
    while (bought < Math.max(1, st.a2) && (sh.stock[it] ?? 0) > 0) {
      if (a.coins >= price) { a.coins -= price; own.coins += price; }
      else if (needy && will >= 0.3 && credit < 4 && a.coins + invValue(a.inv) < price * 2) { credit++; }
      else {
        // paga lo que tenga en monedas y completa en trueque, de lo más valioso a lo menos
        let owed = price - a.coins;
        const pay: Inv = {};
        for (const g of ITEM_LIST.filter(i => !keep.includes(i) && (a.inv[i] ?? 0) > 0).sort((x, y) => ITEMS[y].value - ITEMS[x].value)) {
          while (owed > 0 && (a.inv[g] ?? 0) - (pay[g] ?? 0) > 0) { pay[g] = (pay[g] ?? 0) + 1; owed -= ITEMS[g].value * 0.8; }
          if (owed <= 0) break;
        }
        if (owed > 0) break;
        own.coins += a.coins; a.coins = 0;
        for (const g of Object.keys(pay) as Item[]) {
          add(a.inv, g, -(pay[g] ?? 0));
          if (BUILD[sh.kind].sells.includes(g)) add(sh.stock, g, pay[g] ?? 0); else add(own.inv, g, pay[g] ?? 0);
        }
        swapped = Object.keys(pay).map(g => ITEMS[g as Item].label.toLowerCase()).join(' y ');
      }
      add(sh.stock, it, -1); add(a.inv, it, 1); bought++;
    }
    if (!bought) return 'fail';
    if (credit) {
      nudge(a, own.id, { aff: 0.1, trust: 0.06, debt: price * credit }); nudge(own, a.id, { debt: -price * credit });
      remember(a, s.tick, `${own.name} me fió ${ITEMS[it].label.toLowerCase()} cuando no tenía con qué pagar`, 0.6, own.id);
      if (credit === bought && s.rng.chance(0.08)) s.log(`${own.name} le fía ${ITEMS[it].label.toLowerCase()} a ${a.name}`, 'social');
      if (credit === bought) return 'ok';
    }
    if (s.gov.president && (own.id !== s.gov.president || own.traits.codicia <= 0.6)) {   // el presidente honesto también tributa
      const raw = price * bought * s.gov.tax;                              // las compras chicas también tributan (en promedio)
      const tx = Math.min(own.coins, Math.floor(raw) + (s.rng.chance(raw % 1) ? 1 : 0));
      own.coins -= tx; s.gov.treasury += tx;
    }
    nudge(a, own.id, { aff: 0.04, trust: 0.04 });
    nudge(own, a.id, { aff: 0.05, trust: 0.04 });
    learnChance(a, 'comercio'); learnChance(own, 'comercio');
    s.tryDiscover(a, 'comercio'); s.tryDiscover(own, 'comercio');
    remember(a, s.tick, swapped ? `Le cambié ${swapped} por ${ITEMS[it].label.toLowerCase()} a ${own.name}`
      : `Le compré ${ITEMS[it].label.toLowerCase()} a ${own.name} por ${price * bought} monedas`, 0.35, own.id);
    s.counters.trades++;
    return 'ok';
  },
  vender: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh || !sh.built) return 'fail';
    const own = s.byId(sh.owner); const it = st.s1 as Item;
    if (!own) return 'fail';
    const n = Math.min(st.a2 || 3, a.inv[it] ?? 0);
    if (n <= 0) return 'fail';
    const unit = Math.max(1, Math.round(ITEMS[it].value * (0.55 + own.skills.comercio * 0.1)));
    const pay = Math.min(own.coins, unit * n);
    const sold = unit > 0 ? Math.floor(pay / unit) : 0;
    if (sold <= 0) return 'fail';
    add(a.inv, it, -sold); add(sh.stock, it, sold);
    a.coins += unit * sold; own.coins -= unit * sold;
    nudge(a, own.id, { aff: 0.03, trust: 0.03 });
    learnChance(a, 'comercio');
    s.tryDiscover(a, 'comercio');
    s.counters.trades++;
    return 'ok';
  },
  abastecer: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh || sh.owner !== a.id) return 'fail';
    let moved = 0;
    for (const it of BUILD[sh.kind].sells) {
      const n = a.inv[it] ?? 0;
      if (n > 0) { add(a.inv, it, -n); add(sh.stock, it, n); moved += n; sh.price[it] = askPrice(a, it, sh.stock[it] ?? 0); }
    }
    return moved ? 'ok' : 'fail';
  },
  turno: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh || !sh.built) return 'fail';
    const out = (st.s1 || BUILD[sh.kind].produce?.out) as Item | undefined;
    const rc = out ? RECIPES[out] : undefined;
    if (!out || !rc || rc.at !== sh.kind) return 'fail';
    if (a.opTimer <= 0) a.opTimer = 6;
    const mine = sh.owner === a.id;
    const src = canPay(a.inv, rc.in) ? a.inv : canPay(sh.stock, rc.in) ? sh.stock : null;
    if (!src) return st.a2 > 0 ? 'ok' : 'fail';              // se acabó la materia prima: termina la jornada
    if (--a.opTimer > 0) return 'run';
    payFrom(src, rc.in);
    const wet = (out === 'grano' && s.tick - s.rainedAt < TICKS_PER_DAY * 3 ? 1.35 : 1)   // después de una lluvia, la tierra rinde más
      * (s.knownAlive.has('robotica') ? 1.4 : s.knownAlive.has('vapor') && sh.kind !== 'universidad' && sh.kind !== 'laboratorio' ? 1.15 : 1);   // las máquinas
    const qty = Math.max(1, Math.round(rc.qty * (0.6 + a.skills[rc.skill]) * (0.4 + 0.6 * armStrength(a)) * wet));
    if (mine && !BUILD[sh.kind].sells.includes(out)) add(a.inv, out, qty);
    else { add(sh.stock, out, qty); sh.price[out] = askPrice(s.byId(sh.owner) ?? a, out, sh.stock[out] ?? 0); }
    learnChance(a, rc.skill);
    s.tryDiscover(a, rc.skill);
    s.counters.crafted++;
    if (!mine && a.job) a.job.wage = Math.max(1, Math.round(ITEMS[out].value * qty * 0.4));
    st.a2++;
    const stocked = (sh.stock[out] ?? 0) + (mine ? a.inv[out] ?? 0 : 0);
    const more = st.a2 < 4 && !isNight(s.tick) && (canPay(a.inv, rc.in) || canPay(sh.stock, rc.in)) && (BUILD[sh.kind].research || stocked < (s.siteDemand[out] ?? 0) + 14);
    if (!more && !mine && ITEMS[out].food > 0 && foodValue(a.inv) < 1.5 && (sh.stock[out] ?? 0) >= 4) { add(sh.stock, out, -2); add(a.inv, out, 2); }   // parte del jornal, en comida para casa
    return more ? 'run' : 'ok';
  },
  dormir: (a, st, s) => {
    a.moving = 0;
    a.needs.sueno = clamp(a.needs.sueno - (st.a1 ? 0.012 : 0.009), 0, 1);       // bajo techo se descansa mejor
    for (const inj of a.body.injuries) inj.severity = clamp(inj.severity - (inj.treated ? 0.004 : 0.0016), 0, 1);
    a.thought = a.needs.dolor > 0.2 ? 'Descansa, dolorido' : st.a1 ? 'Duerme' : st.s1 === 'fuego' ? 'Duerme junto al fuego' : 'Duerme al raso';
    if (st.a2 > 0) { if (a.opTimer <= 0) a.opTimer = st.a2; return --a.opTimer > 0 ? 'run' : 'ok'; }   // reposo de unas horas
    if (isNight(s.tick)) { const h = hourOf(s.tick); return a.needs.sueno <= 0 && h > 4 && h < 12 ? 'ok' : 'run'; }
    return a.needs.sueno <= 0.05 ? 'ok' : 'run';
  },
  hablar: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 5) return 'fail';
    // se habla al encontrarse (de eso se habla); después, un rato cara a cara, y el otro no se va en medio de la charla
    if (a.opTimer <= 0 || a.lastTalkWith !== b.id || s.tick - a.lastTalk > 3) { a.opTimer = 3; s.converse(a, b, st.a2 === 1); }
    if (--a.opTimer > 0) { a.moving = 0; a.facing = Math.atan2(b.z - a.z, b.x - a.x); b.holdUntil = Math.max(b.holdUntil, s.tick + 2); return 'run'; }
    return 'ok';
  },
  ensenar: (a, st, s) => { const b = s.byId(st.a1); if (!b) return 'fail'; soc.teachKnowledge(s, a, b); return 'ok'; },
  cortejar: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || b.partner || dist(a.x, a.z, b.x, b.z) > 5) return 'fail';
    if (!land.metLongEnough(s, a, b)) return 'fail';
    const oa = opinion(a, b.id), ob = opinion(b, a.id);
    nudge(a, b.id, { aff: 0.07 }); nudge(b, a.id, { aff: 0.05 + a.traits.empatia * 0.04 });
    if (oa.aff > 0.34 && ob.aff > 0.3) {
      a.partner = b.id; b.partner = a.id;
      if (a.sex === 'f') a.house = b.house; else b.house = a.house;
      if (!a.home && b.home) a.home = b.home; else if (!b.home && a.home) b.home = a.home;
      s.log(`${a.name} y ${b.name} forman pareja — casa ${a.sex === 'f' ? b.house : a.house}`, 'social');
      remember(a, s.tick, `Me uní a ${b.name}`, 1, b.id); remember(b, s.tick, `Me uní a ${a.name}`, 1, a.id);
      s.coupled(a, b);
      return 'ok';
    }
    return oa.aff > 0.05 ? 'run' : 'fail';
  },
  engendrar: (a, st, s) => {
    const p = s.byId(st.a1);
    if (!p || !p.alive || dist(a.x, a.z, p.x, p.z) > 6) return 'fail';
    if (s.canConceive(a) && s.rng.chance(0.2 * fertility(a))) s.conceive(a, p);
    a.blocked.set('hijo', s.tick + TICKS_PER_DAY * 5);                  // y unos días sin pensar en eso
    return 'ok';
  },
  contratar: (a, st, s) => {
    const b = s.byId(st.a1); const sh = s.structById(st.a2);
    if (!b || !sh || sh.owner !== a.id || b.job) return 'fail';
    b.job = { at: sh.id, wage: 3 }; sh.workers.push(b.id); b.seen.add(sh.id);
    life.chapter(s, b, `entró a trabajar en ${la(sh)} de ${a.name}`, 0.5, 'primerTrabajo');
    nudge(b, a.id, { aff: 0.12, trust: 0.1, debt: 4 });
    s.log(`${a.name} contrata a ${b.name} en su ${BUILD[sh.kind].label.toLowerCase()}`, 'good');
    return 'ok';
  },
  empleo: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh) return 'fail';
    const own = s.byId(sh.owner); if (!own || sh.workers.length >= (BUILD[sh.kind].public ? 4 : 3) || a.job) return 'fail';
    if (BUILD[sh.kind].public) {                                    // lo público toma a quien sepa: lo paga el tesoro
      if (BUILD[sh.kind].hire && !a.know.has(BUILD[sh.kind].hire!)) return 'fail';
      a.job = { at: sh.id, wage: 3 }; sh.workers.push(a.id); a.seen.add(sh.id);
      life.chapter(s, a, `entró a trabajar en ${la(sh)}`, 0.6, 'primerTrabajo');
      s.log(`${a.name} entra a trabajar en ${la(sh)}`, 'good');
      return 'ok';
    }
    const o = opinion(own, a.id);
    if (o.aff < -0.25 || o.fear > 0.5) { remember(a, s.tick, `${own.name} me negó trabajo`, 0.5, own.id); nudge(a, own.id, { aff: -0.08 }); return 'fail'; }
    a.job = { at: sh.id, wage: 3 }; sh.workers.push(a.id); a.seen.add(sh.id);
    nudge(a, own.id, { aff: 0.1, trust: 0.08, debt: 5 });
    life.chapter(s, a, `entró a trabajar en ${la(sh)} de ${own.name}`, 0.5, 'primerTrabajo');
    s.log(`${own.name} emplea a ${a.name} (${BUILD[sh.kind].label.toLowerCase()})`, 'good');
    return 'ok';
  },
  usar: (a, st, s) => {
    const it = (st.s1 || 'remedio') as Item;
    if ((a.inv[it] ?? 0) <= 0) return 'fail';
    add(a.inv, it, -1);
    if (it === 'remedio') {
      const w = worstInjury(a);
      for (const inj of a.body.injuries) { inj.severity = clamp(inj.severity - 0.42, 0, 1); inj.treated = true; }
      a.body.injuries = a.body.injuries.filter(i => i.severity > 0.03);
      for (const p of Object.keys(a.body.parts) as Part[]) a.body.parts[p] = clamp(a.body.parts[p] + 0.3, 0, 1);
      a.health = clamp(a.health + 0.12, 0, 1);
      if (w) remember(a, s.tick, w.kind === 'fiebre' ? 'Se me pasó la fiebre con el remedio' : `Me curé ${injName(w.kind)} ${dePart(w.part)}`, 0.6);
      s.counters.healed++;
    }
    return 'ok';
  },
  favor: (a, st, s) => {
    const b = s.byId(st.a1); const it = st.s1 as Item;
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 5) return 'fail';
    const o = opinion(b, a.id);
    const give = o.aff * 2 + b.traits.empatia * 1.4 + o.debt * 0.02 - b.traits.codicia > 0.5;
    if (!give || (b.inv[it] ?? 0) <= 0) { nudge(a, b.id, { aff: -0.05, trust: -0.06 }); remember(a, s.tick, `${b.name} no me ayudó cuando lo necesitaba`, 0.7, b.id); return 'fail'; }
    add(b.inv, it, -1); add(a.inv, it, 1);
    nudge(a, b.id, { aff: 0.18, trust: 0.14, debt: -8 }); nudge(b, a.id, { debt: 8, aff: 0.04 });
    remember(a, s.tick, `${b.name} me dio ${ITEMS[it].label.toLowerCase()} sin pedir nada`, 0.9, b.id);
    s.log(`${b.name} socorre a ${a.name} con ${ITEMS[it].label.toLowerCase()}`, 'social');
    return 'ok';
  },
  golpear: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 4) return 'fail';
    soc.fight(s, a, b, st.a2 === 1 ? 'orden' : 'rencor');
    return 'ok';
  },
  robar: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh) return 'fail';
    soc.rob(s, a, sh);
    return 'ok';
  },
  votar: (a, st, s) => { soc.castVote(s, a); return 'ok'; },
  campana: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || dist(a.x, a.z, b.x, b.z) > 5) return 'fail';
    soc.campaign(s, a, b);
    return 'ok';
  },
  gobernar: (a, st, s) => { soc.governAct(s, a); a.opTimer = 20; return 'ok'; },
  patrullar: (a, st, s) => {
    if (a.opTimer <= 0) a.opTimer = st.a2 || 12;
    if (--a.opTimer <= 0) return 'ok';
    const t = s.town;
    goto(a, s, t.x + Math.cos(s.tick * 0.05 + a.id) * 14, t.z + Math.sin(s.tick * 0.05 + a.id) * 14, 2);
    return 'run';
  },
  huir: (a, st, s) => {
    const f = s.byId(st.a1);
    if (!f) return 'ok';
    if (a.opTimer <= 0) a.opTimer = 14;
    const ang = Math.atan2(a.z - f.z, a.x - f.x);
    goto(a, s, a.x + Math.cos(ang) * 12, a.z + Math.sin(ang) * 12, 1.5);
    if (--a.opTimer <= 0 || dist(a.x, a.z, f.x, f.z) > 45) { a.needs.miedo *= 0.4; return 'ok'; }
    return 'run';
  },
  vagar: (a, st, s) => {
    if (a.opTimer <= 0) {
      a.opTimer = st.a2 || 10;
      const ang = s.rng.range(0, 6.28), d = s.rng.range(6, 18);
      const t = a.home ? s.structById(a.home) : null;
      const cx = t ? t.x : s.town.x, cz = t ? t.z : s.town.z;
      st.x = cx + Math.cos(ang) * d; st.z = cz + Math.sin(ang) * d;
    }
    if (goto(a, s, st.x, st.z, 2) || --a.opTimer <= 0) return 'ok';
    return 'run';
  },
  reformar: (a, st, s) => {
    const home = s.structById(st.a1);
    if (!home || !home.built || home.owner !== a.id) return 'fail';
    const d = a.draft && a.draft.kind === home.kind ? a.draft : s.pickDesign(a, home.kind);
    if (!s.foundReform(a, home, d)) { a.reformGap = 0; return 'fail'; }
    a.replan = 1;
    return 'ok';
  },
  alimentar: (a, st, s) => {
    const d = s.dogs.find(x => x.id === st.a1 && x.alive); if (!d) return 'fail';
    if (dist(a.x, a.z, d.x, d.z) > 3.5) { goto(a, s, d.x, d.z, 3); return a.stuck > 24 ? 'fail' : 'run'; }
    a.facing = Math.atan2(d.z - a.z, d.x - a.x);
    return feedDog(s, d, a, 2) ? 'ok' : 'fail';
  },
  encargar: (a, st, s) => {
    const b = s.byId(st.a1), t = a.trip, d = dogOf(s, a);
    if (!b || !b.alive || !t || !d || dist(a.x, a.z, b.x, b.z) > 6) return 'fail';
    t.asked.push(b.id);
    if (askToKeep(s, a, b, d)) {
      t.keeper = b.id; d.keeper = b.id; t.stage = 'ida';
      nudge(a, b.id, { aff: 0.08, debt: 4 }); nudge(b, a.id, { aff: 0.04 });
      remember(a, s.tick, `Le dejé ${d.name} a ${b.name} mientras estoy de viaje`, 0.6, b.id);
      remember(b, s.tick, `${a.name} me pidió que cuide a ${d.name} mientras viaja`, 0.6, a.id);
      s.log(`${a.name} le pide a ${b.name} que le cuide a ${d.name} mientras viaja ${aPlace(t.place)}; ${b.name} acepta`, 'social');
    } else {
      nudge(a, b.id, { aff: -0.05 });
      remember(a, s.tick, `${b.name} no quiso cuidarme a ${d.name}`, 0.5, b.id);
      if (t.asked.length === 1) s.log(`${b.name} no puede cuidarle el perro a ${a.name}`, 'social');
    }
    return 'ok';
  },
  recoger: (a, st, s) => {
    const k = s.byId(st.a1), d = dogOf(s, a), t = a.trip;
    if (!k || !d || dist(a.x, a.z, k.x, k.z) > 6) return 'fail';
    d.keeper = 0;
    const well = d.hunger < 0.6;
    if (well) {
      nudge(a, k.id, { aff: 0.15, trust: 0.1, debt: 4 }); nudge(k, a.id, { aff: 0.06 });
      const gift = t && t.what && (a.inv[t.what as Item] ?? 0) >= 4 ? t.what as Item : null;
      if (gift) { add(a.inv, gift, -3); add(k.inv, gift, 3); }
      remember(a, s.tick, `${k.name} me cuidó bien a ${d.name}`, 0.6, k.id);
      s.log(`${a.name} vuelve de su viaje y pasa a buscar a ${d.name} por lo de ${k.name}${gift ? `; le lleva ${ITEMS[gift].label.toLowerCase()} de regalo` : ''}`, 'social');
    } else {
      nudge(a, k.id, { aff: -0.2, trust: -0.2 });
      remember(a, s.tick, `${k.name} no le dio de comer a ${d.name} mientras no estaba`, 0.8, k.id);
      s.log(`${a.name} vuelve de viaje y encuentra a ${d.name} flaco: ${k.name} no le daba de comer`, 'bad');
    }
    a.trip = null;
    return 'ok';
  },
  etapa: (a, st, s) => {
    const t = a.trip; if (!t) return 'ok';
    const next = st.s1 as string;
    if (next === 'ida' && t.stage === 'prep') {
      const d = dogOf(s, a);
      s.log(`${a.name} parte de viaje hacia ${t.place}${d && t.withDog ? ` con ${d.name}` : ''}`, 'neutral');
    }
    if (next === 'alla') t.until = s.tick + t.stay * TICKS_PER_DAY;
    if (next === 'fin') {
      const got = t.what ? a.inv[t.what as Item] ?? 0 : 0;
      remember(a, s.tick, `Volví de ${t.place}${got ? ` con ${got} de ${ITEMS[t.what as Item].label.toLowerCase()}` : ''}`, 0.6);
      endTrip(a, s);
      return 'ok';
    }
    t.stage = next as typeof t.stage;
    return 'ok';
  },
  estudiar: (a, st, s) => {
    const sch = nearStruct(a, s, st.a1); if (!sch || !sch.built) return 'fail';
    a.moving = 0;
    if (a.opTimer <= 0) a.opTimer = st.a2 || 16;
    // primero las letras, después los oficios que se saben en el pueblo; los críos lo dominan a los doce
    const opts = KNOW_LIST.filter(k => !a.know.has(k) && s.knownAlive.has(k) && canLearn(a.know, k));
    const k = opts.includes('escritura') ? 'escritura' : opts.find(x => a.learning.has(x)) ?? opts[0];
    if (k) {
      const books = s.knownAlive.has('imprenta') ? 1.5 : 1;            // con libros impresos se aprende más rápido
      const got = Math.min(1, (a.learning.get(k) ?? 0) + 0.004 * (0.6 + a.traits.curiosidad) * books);
      if (got >= 1 && ageYears(a) >= 12) { a.learning.delete(k); a.know.add(k); remember(a, s.tick, `En la escuela aprendí ${KNOW[k].label.toLowerCase()}`, 0.7); }
      else a.learning.set(k, got);
    }
    a.needs.social = clamp(a.needs.social - 0.01, 0, 1);              // en clase también se hacen amigos
    if (--a.opTimer > 0) return 'run';
    a.blocked.set('escuela', s.tick + 60);                             // hasta mañana
    return 'ok';
  },
  ocupar: (a, st, s) => {
    const h = nearStruct(a, s, st.a1);
    if (!h || !h.built || h.kind !== 'choza') return 'fail';
    const kin = (x: Agent) => x.id === a.id || x.id === a.partner || a.parents.includes(x.id) || a.children.includes(x.id) || x.parents.some(p => a.parents.includes(p));
    if (s.agents.some(x => x.alive && x.home === h.id && !kin(x))) return 'fail';
    const o = s.byId(h.owner);
    if (!o || !o.alive) { h.owner = a.id; a.owns.push(h.id); }
    const prev = a.home;
    a.home = h.id;
    const p = s.byId(a.partner); if (p && p.alive && (!p.home || p.home === prev)) p.home = h.id;
    for (const c of a.children) { const k = s.byId(c); if (k && k.alive && ageYears(k) < 16 && k.home === prev) k.home = h.id; }
    remember(a, s.tick, `Me instalé en ${la(h)}${o && o.alive && o.id !== a.id ? ` de ${o.name}` : ''}`, 0.7, o && o.alive ? o.id : 0);
    if (o && o.alive && o.id !== a.id) nudge(a, o.id, { aff: 0.1, debt: 6 });
    return 'ok';
  },
  cavar: (a, st, s) => {
    const r = s.resById(st.a1);
    return r && (r.kind === 'barro' || r.kind === 'arena') ? work(a, s, st, r.kind, r.kind, 'cantera', 7) : 'fail';
  },
  excavar: (a, st, s) => work(a, s, st, 'cueva', 'mineral', 'cantera', 4),
  explorar: (a, st, s) => {
    a.moving = 0;
    if (a.opTimer <= 0) a.opTimer = 3;
    a.thought = 'Mira el lugar';
    if (--a.opTimer > 0) return 'run';
    land.discover(s, a, st.s1 as land.Scout, st.x, st.z);
    return 'ok';
  },
  atizar: (a, st, s) => (land.stoke(s, a) ? 'ok' : 'fail'),
  fogon: (a, st, s) => {
    const c = s.camp;
    if (!c || c.out) return 'ok';
    a.moving = 0; a.facing = Math.atan2(c.z - a.z, c.x - a.x);
    if (a.opTimer <= 0) a.opTimer = st.a2 || 10;
    a.thought = c.lit ? 'Junto al fuego' : 'Junto a las brasas';
    if ((s.tick + a.id) % 5 === 0 && a.needs.social > 0.12) {      // alrededor del fuego se charla
      const b = s.agentsNear(c.x, c.z, 6.5, a.id).find(q => q.plan?.steps[q.plan.i]?.op === 'fogon' && !ev.noThink(q));
      if (b) s.converse(a, b, false);
    }
    return --a.opTimer <= 0 ? 'ok' : 'run';
  },
  esperar: (a, st, s) => {
    a.moving = 0;
    if (a.opTimer <= 0) a.opTimer = st.a2 || 8;
    return --a.opTimer <= 0 ? 'ok' : 'run';
  },
  cargar: (a, st, s) => {
    const c = s.byId(st.a1);
    if (!c || !c.alive || !c.stranded || (c.escort && c.escort !== a.id) || a.carrying && a.carrying !== c.id) return 'fail';
    if (c.escort === a.id) return 'ok';
    if (dist(a.x, a.z, c.x, c.z) > 3) { goto(a, s, c.x, c.z, 2.5); return a.stuck > 24 ? 'fail' : 'run'; }
    a.moving = 0; a.facing = Math.atan2(c.z - a.z, c.x - a.x);
    if (a.opTimer <= 0) a.opTimer = 2;                                   // lo incorpora, le da agua, lo levanta
    if (--a.opTimer > 0) return 'run';
    c.needs.sed = Math.min(c.needs.sed, 0.2);
    ev.pickUp(s, a, c);
    return 'ok';
  },
  acoger: (a, st, s) => {
    const c = s.byId(st.a1), home = s.structById(a.home);
    if (!c || !c.alive || c.escort !== a.id || !home || dist(a.x, a.z, home.x, home.z) > 5) return 'fail';
    ev.shelter(s, a, c);
    return 'ok';
  },
  atender: (a, st, s) => {
    const g = s.byId(st.a1);
    if (!g || !g.alive || !g.guestOf) return 'ok';
    const home = s.structById(g.home);
    if (!home || dist(a.x, a.z, home.x, home.z) > 5) return 'fail';
    a.moving = 0;
    if (a.opTimer <= 0) a.opTimer = 2;
    if (--a.opTimer > 0) return 'run';
    ev.tend(s, a, g);
    return 'ok';
  },
  avisar: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 6) return 'fail';
    a.moving = 0; a.facing = Math.atan2(b.z - a.z, b.x - a.x);
    if (a.opTimer <= 0) a.opTimer = 2;
    if (--a.opTimer > 0) { b.holdUntil = Math.max(b.holdUntil, s.tick + 2); return 'run'; }
    ev.tell(s, a, b, st.a2);
    return 'ok';
  },
  rastrear: (a, st, s) => {
    const k = s.byId(st.a1);
    if (!k || !k.lost || k.escort) return 'ok';
    a.moving = 0;
    if (a.opTimer <= 0) a.opTimer = st.a2 || 3;
    a.thought = `Llama a ${k.name} a los gritos`;
    return --a.opTimer <= 0 ? 'ok' : 'run';
  },
  reunir: (a, st, s) => {
    const k = s.byId(st.a1);
    if (!k || !k.alive || k.escort !== a.id) return 'ok';
    const home = s.structById(k.home) ?? s.structById(a.home);
    if (home && dist(a.x, a.z, home.x, home.z) > 5) return 'fail';
    ev.reunite(s, k, a);
    return 'ok';
  },
  devolver: (a, st, s) => {
    const o = s.byId(st.a1);
    if (!o || !o.alive || dist(a.x, a.z, o.x, o.z) > 6) return 'fail';
    ev.giveBack(s, a, o, st.a2);
    return 'ok';
  },
  reclamar: (a, st, s) => {
    const t = s.byId(st.a1);
    if (!t || !t.alive || dist(a.x, a.z, t.x, t.z) > 6) return 'fail';
    a.moving = 0; a.facing = Math.atan2(t.z - a.z, t.x - a.x);
    if (a.opTimer <= 0) a.opTimer = 2;
    if (--a.opTimer > 0) { t.holdUntil = Math.max(t.holdUntil, s.tick + 2); return 'run'; }
    ev.claim(s, a, t, st.a2);
    return 'ok';
  },
  rebuscar: (a, st, s) => {
    if (ev.lookForPurse(s, a, st.a1)) return 'ok';
    if (a.opTimer <= 0) a.opTimer = st.a2 || 4;
    a.thought = 'Busca la bolsa por el suelo';
    // mira alrededor: unos pasos para acá y para allá
    const ang = s.tick * 1.3 + a.id;
    goto(a, s, a.x + Math.cos(ang) * 2.5, a.z + Math.sin(ang) * 2.5, 0.8);
    return --a.opTimer <= 0 ? 'ok' : 'run';
  },
  reunirse: (a, st, s) => ev.attend(s, a, st.a1),
  visitar: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 5) return 'fail';
    a.moving = 0; a.facing = Math.atan2(b.z - a.z, b.x - a.x);
    b.holdUntil = Math.max(b.holdUntil, s.tick + 2);
    if (a.opTimer <= 0) a.opTimer = 5;                                   // una hora larga de charla
    if (--a.opTimer > 0) return 'run';
    ev.visitSick(s, a, b);
    return 'ok';
  },
  regalar: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 6) return 'fail';
    a.moving = 0; a.facing = Math.atan2(b.z - a.z, b.x - a.x);
    b.holdUntil = Math.max(b.holdUntil, s.tick + 2);
    if (a.opTimer <= 0) a.opTimer = 3;                                   // un rato de charla
    if (--a.opTimer > 0) return 'run';
    const gift = giftFor(a);
    const n = gift === 'grano' || gift === 'baya' ? 3 : gift === 'pan' ? 2 : 1;
    if (gift) { add(a.inv, gift, -n); add(b.inv, gift, n); }
    const what = gift ? GIFT_NAME[gift] ?? ITEMS[gift].label.toLowerCase() : '';
    const debt = opinion(a, b.id).debt;
    nudge(b, a.id, { aff: 0.12, trust: 0.06, debt: gift ? 3 : 1 });
    nudge(a, b.id, { aff: 0.05, debt: -15 });                            // la deuda de gratitud se siente saldada
    a.duties = a.duties.filter(d => !(d.kind === 'agradecer' && d.who === b.id));
    a.needs.social = clamp(a.needs.social - 0.3, 0, 1);
    s.gifts.set(a.id, s.tick); s.gifts.set(a.id * 100000 + b.id, s.tick);
    remember(a, s.tick, what ? `Le llevé ${what} a ${b.name} para agradecerle lo que hizo por mí` : `Fui a darle una mano a ${b.name} para agradecerle`, 0.55, b.id);
    remember(b, s.tick, what ? `${a.name} vino a agradecerme y me trajo ${what}` : `${a.name} vino a darme una mano, en agradecimiento`, 0.6, a.id);
    feel(b, 'alegria', 0.15, `${a.name} vino a agradecerle`, a.id);
    cg.think(b, s, what ? `${a.name} vino a agradecerme y me trajo ${what}. No hacía falta.` : `${a.name} vino a agradecerme. No hacía falta.`);
    if (debt > 32)                                                       // en la crónica, sólo las gratitudes grandes
      s.log(what ? `${a.name} le lleva ${what} a ${b.name} para agradecerle lo que hizo por ${a.sex === 'f' ? 'ella' : 'él'}`
        : `${a.name} va a darle una mano a ${b.name}, en agradecimiento`, 'social');
    return 'ok';
  },
  disculparse: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 6) return 'fail';
    a.moving = 0; a.facing = Math.atan2(b.z - a.z, b.x - a.x);
    b.holdUntil = Math.max(b.holdUntil, s.tick + 2);
    if (a.opTimer <= 0) a.opTimer = 3;                                   // cuesta arrancar
    if (--a.opTimer > 0) return 'run';
    const f = a.faltas.find(x => x.to === b.id);
    let what = '';
    const gift = f && f.w > 0.4 ? giftFor(a) : null;                     // si le pesa mucho, va con algo en la mano
    if (gift) { const n = gift === 'grano' || gift === 'baya' ? 3 : gift === 'pan' ? 2 : 1; add(a.inv, gift, -n); add(b.inv, gift, n); what = GIFT_NAME[gift] ?? ITEMS[gift].label.toLowerCase(); }
    a.needs.social = clamp(a.needs.social - 0.25, 0, 1);
    cs.apologize(s, a, b, what);
    return 'ok';
  },
  jugar: (a, st, s) => {
    if (!st.a1) {                                                         // con el perro, cerca de casa
      if (a.opTimer <= 0) a.opTimer = 6;
      const ang = s.tick * 0.9 + a.id;
      goto(a, s, a.x + Math.cos(ang) * 2, a.z + Math.sin(ang) * 2, 0.8);
      return --a.opTimer <= 0 ? 'ok' : 'run';
    }
    const b = s.byId(st.a1);
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 7) return 'fail';
    b.holdUntil = Math.max(b.holdUntil, s.tick + 2);
    b.thought = `Juega con ${a.name}`;
    if (a.opTimer <= 0) a.opTimer = 6;                                   // una hora y media de juego
    const ang = s.tick * 1.3 + a.id * 2.1;                               // corren uno alrededor del otro
    goto(a, s, b.x + Math.cos(ang) * 2.2, b.z + Math.sin(ang) * 2.2, 0.6);
    if (--a.opTimer > 0) return 'run';
    life.played(s, a, b);
    return 'ok';
  },
  pasatiempo: (a, st, s) => {
    if (st.a1) {                                                          // con otro: los dados
      const b = s.byId(st.a1);
      if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 5) return 'fail';
      b.holdUntil = Math.max(b.holdUntil, s.tick + 2);
      a.facing = Math.atan2(b.z - a.z, b.x - a.x);
    }
    a.moving = 0;
    if (a.pastime === 'pescar' && !st.a1) {                                 // en la orilla, con la caña
      const w = s.world.nearestWater(a.x, a.z);
      if (w) a.facing = Math.atan2(w.z - a.z, w.x - a.x);
      if (a.opTimer > 0 && load(a) < CARRY) { const n = bite(a, s, 0.7); if (n) add(a.inv, 'pescado', n); }
    }
    if (a.opTimer <= 0) {
      a.opTimer = st.a2 || 8;
      if (a.pastime === 'historias' && !st.a1) s.story = { who: a.id, x: a.x, z: a.z, until: s.tick + a.opTimer, heard: new Set() };   // los chicos se acercan
    }
    if (a.pastime === 'historias' && s.story?.who === a.id) life.tellStory(s, a);   // a cada chico que llega, un pedazo de su vida
    if (--a.opTimer > 0) return 'run';
    life.pastimeDone(s, a, st.a1);
    if (s.story?.who === a.id) s.story = null;
    return 'ok';
  },
  cenar: (a, st, s) => {
    const home = nearStruct(a, s, st.a1); if (!home) return 'fail';
    a.moving = 0;
    if (a.opTimer <= 0) a.opTimer = 3;                                   // tres cuartos de hora a la mesa
    if (--a.opTimer > 0) return 'run';
    life.dinner(s, a);
    return 'ok';
  },
  balde: (a, st, s) => {
    const f = s.fires.find(x => x.id === st.a1);
    if (!f || f.done) return 'ok';
    a.moving = 0; a.thought = 'Llena un balde';
    return 'ok';
  },
  tirar: (a, st, s) => {
    const f = s.fires.find(x => x.id === st.a1);
    if (!f || f.done) return 'ok';
    if (dist(a.x, a.z, f.x, f.z) > 6) { goto(a, s, f.x, f.z, 4.5); return a.stuck > 24 ? 'fail' : 'run'; }
    a.moving = 0; a.facing = Math.atan2(f.z - a.z, f.x - a.x); a.thought = 'Le echa agua al fuego';
    ev.throwWater(s, a, f.id);
    return 'ok';
  },
  nadar: (a, st, s) => swim(a, s, st),
  tumba: (a, st, s) => {
    a.moving = 0;
    if (a.opTimer <= 0) a.opTimer = 3;
    a.thought = 'Junto a la tumba';
    if (--a.opTimer > 0) return 'run';
    ev.visitGrave(s, a, st.a1);
    return 'ok';
  },
};

/** El tesoro paga a quien trabaja en la obra pública (si le sobra): así la moneda vuelve a la calle. */
function payPublic(a: Agent, s: Sim, amount: number) {
  const g = s.gov;
  const reserve = Math.max(60, g.guards.length * 4 * 10);                 // la paga de la guardia no se toca
  const pay = Math.min(Math.round(amount), Math.max(0, g.treasury - reserve));
  if (pay <= 0 || !g.president || a.id === g.president) return;
  g.treasury -= pay; a.coins += pay;
  nudge(a, g.president, { aff: 0.02, trust: 0.02 });
}
/** Se agotó el árbol (o la veta) antes de juntar lo que quería: al de al lado, como haría cualquiera. */
function nextRes(a: Agent, s: Sim, st: Step, kind: ResKind, out: Item): Res {
  const r2 = load(a) < CARRY && a.plan ? s.world.nearestRes(kind, a.x, a.z, 16, false, q => q.id === st.a1 || tried(a, s, st.op, q.id)) : null;
  if (r2 && a.plan) {
    a.plan.steps.splice(a.plan.i + 1, 0, S('irRec', st.label, r2.id, 0, '', r2.x, r2.z), S(st.op, st.label, r2.id, st.a2));
    return 'ok';
  }
  return (a.inv[out] ?? 0) > 0 ? 'ok' : 'fail';           // con lo que juntó, sigue adelante
}
/** Si pica: según la mano, la hora (al alba y al atardecer más), la lluvia y lo que quede en el lugar. */
export function bite(a: Agent, s: Sim, stock: number): number {
  const h = hourOf(s.tick);
  const tod = (h >= 5 && h < 8.5) || (h >= 17 && h < 20.5) ? 1.45 : h >= 22 || h < 4 ? 0.5 : 1;
  const p = (0.15 + a.skills.pesca * 0.45) * tod * (s.weather.rain > 0.2 ? 1.15 : 1) * stock * (1 - a.needs.dolor * 0.35) * (1 - a.needs.sueno * 0.25);
  if (!s.rng.chance(p)) return 0;
  learnChance(a, 'pesca'); learnChance(a, 'pesca');
  return s.rng.chance(0.08 + a.skills.pesca * 0.3) ? 2 : 1;               // a veces sale de a dos (o uno grande)
}
/** Pescar: tirar la línea, mirar la boya y esperar. Si en un buen rato no pica nada, se cambia de lugar o se vuelve. */
function fish(a: Agent, s: Sim, st: Step): Res {
  if (!st.a1) return fishHere(a, s, st);
  const r = s.resById(st.a1);
  if (!r || r.kind !== 'pesca') return 'fail';
  if (r.amount < 1) return nextRes(a, s, st, 'pesca', 'pescado');
  if (dist(a.x, a.z, r.x, r.z) > 4) return 'fail';
  if (load(a) >= CARRY) return (a.inv.pescado ?? 0) > 0 ? 'ok' : 'fail';
  a.moving = 0;
  if (r.rot !== undefined) a.facing = r.rot;                              // mirando al agua
  if (a.opTimer <= 0) a.opTimer = 12 + Math.round(a.skills.pesca * 6);   // la paciencia: unas tres horas
  const n = bite(a, s, 0.3 + 0.7 * Math.min(1, r.amount / (r.max * 0.6)));
  if (n) {
    const take = Math.min(n, Math.floor(r.amount));
    r.amount -= take; if (r.amount < 1) { r.amount = 0; r.dead = true; }
    add(a.inv, 'pescado', take);
    s.counters.gathered += take;
    if (!a.mem.some(m => m.text.startsWith('Pesqué mi primer'))) remember(a, s.tick, `Pesqué mi primer pescado en ${s.placeName(r.x, r.z)}`, 0.5);
  } else if (s.rng.chance(0.0006 * (1 + a.needs.sueno))) {                // las piedras mojadas resbalan
    injure(a, 'golpe', s.rng.pick(['pierna izq', 'mano der', 'codo izq'] as Part[]), s.rng.range(0.1, 0.24), s.day, 0);
    remember(a, s.tick, 'Me resbalé en las piedras de la orilla', 0.5);
  }
  if ((a.inv.pescado ?? 0) >= (st.a2 || 1)) { a.opTimer = 0; return 'ok'; }
  if (--a.opTimer > 0) return 'run';
  if ((a.inv.pescado ?? 0) > 0) return 'ok';                              // algo saqué: alcanza por hoy
  remember(a, s.tick, `No picó nada en ${s.placeName(r.x, r.z)}`, 0.25);
  return nextRes(a, s, st, 'pesca', 'pescado');
}
/** Pescar en cualquier orilla (lo que elige quien vivís): rinde menos que un pesquero, pero no se agota. */
function fishHere(a: Agent, s: Sim, st: Step): Res {
  const w = s.world.nearestWater(a.x, a.z);
  if (!w || s.world.waterDist(a.x, a.z) > 1) return 'fail';
  if (load(a) >= CARRY) return (a.inv.pescado ?? 0) > 0 ? 'ok' : 'fail';
  a.moving = 0;
  a.facing = Math.atan2(w.z - a.z, w.x - a.x);
  if (a.opTimer <= 0) a.opTimer = 12 + Math.round(a.skills.pesca * 6);
  const n = bite(a, s, 0.55);
  if (n) { add(a.inv, 'pescado', n); s.counters.gathered += n; }
  if ((a.inv.pescado ?? 0) >= (st.a2 || 1)) { a.opTimer = 0; return 'ok'; }
  if (--a.opTimer > 0) return 'run';
  return (a.inv.pescado ?? 0) > 0 ? 'ok' : 'fail';
}
/** Nadar hasta la orilla (la tormenta dio vuelta el bote): despacio, contra las olas, en línea recta hacia la tierra
 *  más cercana. Lejos, cansado o lastimado, el mar puede ganar. */
function swim(a: Agent, s: Sim, st: Step): Res {
  if (!a.swim) return 'ok';
  const w = s.world;
  if (st.a2 === 1 && s.tick - a.swim > 1 && s.rng.chance(0.32)) { pw.drown(s, a, st.x, st.z); return 'fail'; }
  const px = a.x, pz = a.z;
  let budget = speedOf(a) * 0.25 * (1 - s.weather.storm * 0.35);
  for (let hop = 0; hop < 24 && budget > 0.05; hop++) {
    const dd = dist(a.x, a.z, st.x, st.z);
    if (dd <= 0.6) break;
    const sp = Math.min(budget, dd, 1.2), ang = Math.atan2(st.z - a.z, st.x - a.x);
    a.x += Math.cos(ang) * sp; a.z += Math.sin(ang) * sp; a.facing = ang;
    budget -= sp;
    if (w.walkable(a.x, a.z)) break;
  }
  if (!a.trail.length) a.trail.push(px, pz);
  a.trail.push(a.x, a.z);
  a.moving = 0.8;
  a.needs.sueno = clamp(a.needs.sueno + 0.03, 0, 1);
  if (w.walkable(a.x, a.z) || dist(a.x, a.z, st.x, st.z) <= 0.6) { pw.ashore(s, a, s.boatById(st.a1)); return 'ok'; }
  a.y = -1.15;
  return 'run';
}
// ------------------------------------------------------------------ los botes
/** Salir con el bote: hasta donde se amarra, al agua, mar adentro a pescar, y de vuelta. late: a la tardecita, cerca. */
export function boatTrip(a: Agent, s: Sim, want: number, late = false): Step[] | null {
  const b = s.boatOf(a);
  if (!b || b.out || b.adrift) return null;
  const h = hourOf(s.tick);
  if (h < 5 || h > (late ? 18.25 : 15.5) || s.weather.rain > 0.55 || pw.stormSoon(s)) return null;   // con tormenta, nadie sale
  if (a.needs.sueno > 0.72 || a.needs.hambre > 0.75 || a.needs.sed > 0.6 || a.needs.dolor > 0.35 || ageYears(a) < 12 || ageYears(a) > 74 || tiedToShore(a, s)) return null;
  const sea = seaSpot(s, b, BOAT[b.kind].reach * (late ? 0.55 : 1));
  if (!sea) return null;
  const out = b.kind === 'velero' ? 'salir a navegar' : b.kind === 'lancha' ? 'salir con la lancha' : 'remar mar adentro';
  return [
    S('ir', `ir hasta ${elBote(b.kind)}`, 0, 0, '', b.x, b.z),
    S('zarpar', `subir ${alBote(b.kind)}`, b.id),
    S('remar', out, b.id, 0, '', sea.x, sea.z),
    S('pescarMar', 'pescar mar adentro', b.id, (a.inv.pescado ?? 0) + Math.max(late ? 2 : 3 + Math.round(a.skills.pesca * 3), want)),
    S('remar', 'volver a la orilla', b.id, 0, '', b.wx, b.wz),
    S('amarrar', `amarrar ${elBote(b.kind)}`, b.id),
  ];
}
/** De vuelta a la orilla, sea lo que sea que se pensaba hacer. */
export function backToShore(a: Agent, s: Sim, b?: Bote): Step[] {
  const bt = b ?? s.boatById(a.afloat);
  if (!bt) return [S('amarrar', 'bajar a tierra', 0)];
  return [S('remar', 'volver a la orilla', bt.id, 0, '', bt.wx, bt.wz), S('amarrar', `amarrar ${elBote(bt.kind)}`, bt.id)];
}
const ON_BOAT = new Set<OpId>(['zarpar', 'remar', 'pescarMar', 'amarrar']);
/** En el agua no se piensa en otra cosa: o se sigue con lo del bote, o se vuelve. Lo que apura de verdad, apura la vuelta. */
function afloatThink(a: Agent, s: Sim): boolean {
  const b = s.boatById(a.afloat);
  if (!b) { a.afloat = 0; a.y = s.world.heightAt(a.x, a.z); return false; }
  const st = a.plan && a.plan.i < a.plan.steps.length ? a.plan.steps[a.plan.i] : null;
  const hurry = a.needs.sed > 0.8 || (a.needs.hambre > 0.85 && !(a.inv.pescado ?? 0)) || a.needs.dolor > 0.5 || a.needs.sueno > 0.92 || s.weather.rain > 0.75;
  // se viene la tormenta: quien la ve venir (o la tiene encima) vuelve ya, aunque recién saliera
  const storm = pw.stormSoon(s) && (s.weather.storm > 0.35 || pw.readsSky(a, s));
  const back = !!st && (st.op === 'amarrar' || (st.op === 'remar' && st.x === b.wx && st.z === b.wz));
  if (storm && !back) {
    if (!a.plan || a.plan.goal !== 'bote' || a.plan.steps.length !== 2) cg.think(a, s, s.weather.storm > 0.35 ? '¡A la orilla, rápido!' : 'Se pone feo: mejor vuelvo.');
  } else if (st && ON_BOAT.has(st.op) && !(hurry && st.op === 'pescarMar')) return true;
  else if (back) return true;
  a.plan = { goal: 'bote', steps: backToShore(a, s, b), i: 0, urg: 2 };
  a.opTimer = 0; a.path = null; a.stuck = 0; a.replan = 0;
  return true;
}
/** Subir al bote: desde donde se amarra, al agua. */
function embark(a: Agent, s: Sim, st: Step): Res {
  const b = s.boatById(st.a1);
  if (!b || b.prog < 1 || b.hp <= 0 || b.adrift) return 'fail';
  if (a.afloat === b.id) return 'ok';
  if (b.out || a.afloat) return 'fail';
  const own = s.byId(b.owner);
  if (b.owner !== a.id && !(own && a.home && own.home === a.home)) return 'fail';   // el suyo, o el de la casa
  if (dist(a.x, a.z, b.x, b.z) > 3) return goto(a, s, b.x, b.z, 1.2) ? 'run' : a.stuck > 24 ? 'fail' : 'run';
  a.afloat = b.id; b.out = a.id;
  if (!a.trail.length) a.trail.push(a.x, a.z);
  a.x = b.wx; a.z = b.wz; a.y = 0; a.facing = b.rot; a.path = null; a.stuck = 0; a.moving = 0.4;
  a.trail.push(a.x, a.z);
  if (!a.mem.some(m => m.text.startsWith('Salí al mar'))) remember(a, s.tick, `Salí al mar en ${elBote(b.kind).replace(/^(el|la) /, 'mi ')} por primera vez`, 0.55);
  return 'ok';
}
/** Remar (o navegar, o andar en lancha) hacia un punto, siempre por el agua: si hay tierra en el medio, se la rodea. */
export function row(a: Agent, s: Sim, b: Bote, x: number, z: number): boolean {
  if (dist(a.x, a.z, x, z) <= 1.0) { a.moving = Math.max(0, a.moving - 0.4); return true; }
  const px = a.x, pz = a.z, w = s.world;
  let budget = speedOf(a) * BOAT[b.kind].speed * (b.kind === 'velero' ? 0.8 + 0.4 * Math.abs(Math.sin(s.day * 0.7 + 1)) : 1)
    * (1 - s.weather.storm * (b.kind === 'lancha' ? 0.3 : 0.55));        // contra las olas y el viento se avanza poco
  for (let hop = 0; hop < 30 && budget > 0.05; hop++) {
    const dd = dist(a.x, a.z, x, z);
    if (dd <= 1.0) break;
    const sp = Math.min(budget, Math.max(0.3, dd), 1.5);
    const base = Math.atan2(z - a.z, x - a.x);
    let stepped = 0;
    for (let k = 0; k < 9; k++) {
      const ang = base + (k === 0 ? 0 : (k % 2 ? 1 : -1) * 0.42 * Math.ceil(k / 2));
      const nx = a.x + Math.cos(ang) * sp, nz = a.z + Math.sin(ang) * sp;
      if (w.inBounds(nx, nz) && (w.heightAt(nx, nz) < -0.22 || dist(nx, nz, x, z) < 2.2)) { a.x = nx; a.z = nz; a.facing = ang; stepped = sp; break; }
    }
    if (!stepped) break;
    if (!a.trail.length) a.trail.push(px, pz);
    a.trail.push(a.x, a.z);
    budget -= stepped;
  }
  a.y = 0; a.moving = 1;
  if (dist(a.x, a.z, px, pz) < 0.05) {
    if (++a.stuck > 6) {                                                // encallado: empujando con el remo, como sea
      const d2 = dist(a.x, a.z, x, z), k = Math.min(d2, 2) / Math.max(0.01, d2);
      a.x += (x - a.x) * k; a.z += (z - a.z) * k; a.stuck = 0;
    }
  } else a.stuck = 0;
  return dist(a.x, a.z, x, z) <= 1.0;
}
/** Pescar mar adentro: pica más que en la orilla y a veces sale de a varios. Se vuelve antes de que oscurezca. */
function fishSea(a: Agent, s: Sim, st: Step): Res {
  if (!a.afloat) return 'fail';
  a.moving = 0;
  if (a.opTimer <= 0) a.opTimer = 14 + Math.round(a.skills.pesca * 8);
  const n = bite(a, s, 1.05);
  if (n) {
    const got = n + (s.rng.chance(0.15 + a.skills.pesca * 0.2) ? 1 : 0);   // mar adentro andan en cardumen
    add(a.inv, 'pescado', got); s.counters.gathered += got;
    if (!a.mem.some(m => m.text.startsWith('Pesqué mar adentro'))) remember(a, s.tick, 'Pesqué mar adentro por primera vez', 0.45);
  }
  const late = hourOf(s.tick) >= 18.75 && s.ctrl !== a.id;
  if ((a.inv.pescado ?? 0) >= (st.a2 || 1) || late || load(a) >= CARRY || s.weather.rain > 0.75) { a.opTimer = 0; return 'ok'; }
  if (--a.opTimer > 0) return 'run';
  if (!(a.inv.pescado ?? 0)) remember(a, s.tick, 'No picó nada mar adentro', 0.25);
  return 'ok';
}
/** Amarrar y bajar a tierra (si hace falta, primero se rema hasta ahí). */
function moor(a: Agent, s: Sim): Res {
  const b = s.boatById(a.afloat);
  if (!b) { a.afloat = 0; a.y = s.world.heightAt(a.x, a.z); return 'ok'; }
  if (dist(a.x, a.z, b.wx, b.wz) > 2.2 && !row(a, s, b, b.wx, b.wz)) return 'run';
  b.out = 0; a.afloat = 0; b.hp -= 0.0012;                              // cada salida lo gasta un poco
  if (!a.trail.length) a.trail.push(a.x, a.z);
  a.x = b.x; a.z = b.z; a.y = s.world.heightAt(a.x, a.z); a.moving = 0; a.path = null; a.stuck = 0;
  a.trail.push(a.x, a.z);
  const n = a.inv.pescado ?? 0;
  a.emo.inquietud = Math.max(0, a.emo.inquietud - 0.05);
  if (n >= 6 && s.rng.chance(0.4)) cg.think(a, s, `Mar adentro picaron como nunca: vuelvo con ${n} pescados.`);
  else if (n >= 2 && s.rng.chance(0.2)) cg.think(a, s, `Vuelvo del mar con ${n} pescados.`);
  return 'ok';
}
/** Hacer el bote en la orilla: primero se junta la madera, después se trabaja de a poco (y se puede seguir otro día). */
function buildBoat(a: Agent, s: Sim, st: Step): Res {
  let b = st.a1 ? s.boatById(st.a1) : undefined;
  if (st.a1 && (!b || b.owner !== a.id || b.prog >= 1)) return b && b.prog >= 1 ? 'ok' : 'fail';
  const x = b ? b.x : st.x, z = b ? b.z : st.z;
  if (dist(a.x, a.z, x, z) > 2.8) return goto(a, s, x, z, 1.5) ? 'run' : a.stuck > 24 ? 'fail' : 'run';
  if (!b) {
    const kind = st.s1 as BoatKind, k = BOAT[kind];
    if (!k || (a.inv.madera ?? 0) < k.wood) return 'fail';
    const wf = waterFrom(s, x, z);
    if (!wf) return 'fail';
    a.inv.madera = (a.inv.madera ?? 0) - k.wood;
    b = { id: s.boatSeq++, owner: a.id, kind, x, z, wx: wf.wx, wz: wf.wz, rot: wf.rot, prog: 0, hp: 1, built: 0, out: 0, color: PAINT[(a.id * 7 + s.day) % PAINT.length], maker: a.id };
    s.fleet.push(b);
    st.a1 = b.id;
  }
  a.moving = 0;
  a.facing = b.rot + Math.PI / 2;                                       // de costado al bote, que mira al agua
  const k = BOAT[b.kind];
  b.prog = Math.min(1, b.prog + (0.55 + a.skills.carpinteria * 0.9 + a.skills.pesca * 0.15) * (1 - a.needs.dolor * 0.4) / k.work);
  learnChance(a, 'carpinteria');
  if (b.prog < 1) return 'run';
  b.built = s.tick; b.hp = 1;
  for (const o of s.fleet) if (o !== b && o.owner === a.id && o.prog >= 1 && !o.out) { o.owner = 0; o.hp = Math.min(o.hp, 0.25); }   // el viejo queda en la playa
  const first = !s.fleet.some(o => o !== b && o.prog >= 1 && o.built > 0);
  remember(a, s.tick, `Terminé ${elBote(b.kind).replace(/^(el|la) /, 'mi ')}. Lo hice con mis manos`, 0.7);
  feel(a, 'alegria', 0.12, `terminó ${elBote(b.kind).replace(/^(el|la) /, 'su ')}`);
  s.log(first ? `${a.name} echa al agua ${unBote(b.kind)}: el primer bote de la isla` : `${a.name} echa al agua ${elBote(b.kind).replace(/^(el|la) /, b.kind === 'canoa' || b.kind === 'lancha' ? 'su nueva ' : 'su nuevo ')}`, first ? 'epic' : 'good');
  if (first) s.emit('bote', b.wx, b.wz, `El primer bote`, a.id);
  return 'ok';
}
/** Hasta dónde se puede arreglar: uno nuevo queda como nuevo; uno viejo, cada vez menos (hasta que no tiene arreglo). */
export const fixCap = (b: Bote, s: Sim) => Math.min(0.95, 1.2 - (s.tick - b.built) / (BOAT[b.kind].life * TICKS_PER_YEAR));
/** Golpeado (de un vuelco, de los años), pero no tanto como para tirarlo, y todavía con arreglo. */
export const needsFix = (b: Bote, s: Sim) => b.prog >= 1 && !b.out && !b.adrift && b.hp < 0.62 && b.hp > 0.15 && fixCap(b, s) - b.hp > 0.2;
/** Cuánta madera lleva emparcharlo: más cuanto más golpeado. */
export const fixWood = (b: Bote) => Math.max(2, Math.round((1 - b.hp) * BOAT[b.kind].wood * 0.5));
/** Arreglar el bote en la playa: sacarlo del agua, darlo vuelta, cambiar las tablas rotas y calafatear. */
function fixBoat(a: Agent, s: Sim, st: Step): Res {
  const b = s.boatById(st.a1);
  if (!b || b.owner !== a.id || b.prog < 1 || b.out || b.adrift || b.hp <= 0) return 'fail';
  const cap = fixCap(b, s);
  if (b.hp >= cap && !st.a2) return 'ok';
  if (dist(a.x, a.z, b.x, b.z) > 2.8) return goto(a, s, b.x, b.z, 1.5) ? 'run' : a.stuck > 24 ? 'fail' : 'run';
  const k = BOAT[b.kind];
  if (!st.a2) {                                                          // la madera se usa al empezar
    const need = fixWood(b);
    if ((a.inv.madera ?? 0) < need) return 'fail';
    a.inv.madera = (a.inv.madera ?? 0) - need; st.a2 = 1;
  }
  a.moving = 0;
  a.facing = b.rot + Math.PI / 2;
  b.hp = Math.min(cap, b.hp + (0.6 + a.skills.carpinteria * 0.9) * (1 - a.needs.dolor * 0.4) * 1.8 / k.work);
  learnChance(a, 'carpinteria');
  if (b.hp < cap) return 'run';
  const old = cap < 0.8;
  const mi = elBote(b.kind).replace(/^(el|la) /, 'mi '), su = elBote(b.kind).replace(/^(el|la) /, 'su ');
  remember(a, s.tick, old ? `Emparché ${mi} otra vez. Ya está viej${BOAT[b.kind].fem ? 'a' : 'o'}` : `Arreglé ${mi}: le cambié las tablas rotas y quedó como nuevo`, 0.3);
  feel(a, 'alegria', 0.06, `arregló ${su}`);
  cg.think(a, s, old ? s.rng.pick(['Aguanta un tiempo más.', 'No sé cuántos arreglos más le quedan.']) : s.rng.pick(['Quedó como nuevo.', 'Ya flota otra vez como corresponde.', `Listo. Mañana ${b.kind === 'canoa' || b.kind === 'lancha' ? 'la' : 'lo'} saco al mar.`]));
  s.log(`${a.name} arregla ${su} en la playa`, 'neutral');
  return 'ok';
}
/** Trabajo sobre un recurso natural: rinde, enseña y a veces lastima. */
function work(a: Agent, s: Sim, st: Step, kind: ResKind, out: Item, skill: any, per: number): Res {
  const r = s.resById(st.a1);
  if (!r || r.amount <= 0) return nextRes(a, s, st, kind, out);
  if (dist(a.x, a.z, r.x, r.z) > 4) return 'fail';
  if (load(a) >= CARRY) return 'fail';
  const arm = armStrength(a);
  if ((kind === 'arbol' || kind === 'roca' || kind === 'cueva') && arm < 0.35) {
    const last = a.mem[a.mem.length - 1];
    if (!last || !last.text.startsWith('No pude')) remember(a, s.tick, `No pude ${kind === 'arbol' ? 'talar' : kind === 'cueva' ? 'picar en la mina' : 'picar piedra'}: me duele ${partName(worstArm(a))}`, 0.6);
    return 'fail';
  }
  if (a.opTimer <= 0) a.opTimer = kind === 'arbol' ? 3 : kind === 'roca' ? 4 : kind === 'cueva' ? 5 : 2;
  a.moving = 0;
  if (--a.opTimer > 0) return 'run';
  const tool = kind === 'arbol' ? 'hacha' : kind === 'roca' || kind === 'cueva' ? 'pico' : null;
  const bonus = tool && has(a.inv, tool as Item) ? 1.8 : 1;
  const got = Math.max(1, Math.round(per * bonus * (0.5 + a.skills[skill as keyof typeof a.skills] * 1.2) * (1 - a.needs.dolor * 0.4) * (0.35 + 0.65 * arm)));
  const take = Math.min(got, Math.ceil(r.amount));
  r.amount -= take;
  if (r.amount <= 0) { r.amount = 0; r.dead = true; }
  add(a.inv, out, take);
  learnChance(a, skill);
  s.tryDiscover(a, skill);
  s.counters.gathered += take;
  const risk = kind === 'cueva' ? 0.005 : kind === 'arbol' || kind === 'roca' ? 0.0022 : 0.0008;
  if (s.rng.chance(risk * (1 - a.skills[skill as keyof typeof a.skills]) * (1 + a.needs.sueno))) {
    const part: Part = s.rng.pick(kind === 'arbol' ? ['mano der', 'codo der', 'pierna der'] as Part[]
      : kind === 'cueva' ? ['cabeza', 'espalda', 'pierna izq'] as Part[] : ['mano der', 'espalda', 'codo izq'] as Part[]);
    const where = kind === 'arbol' ? 'talando' : kind === 'cueva' ? 'en un derrumbe de la mina' : kind === 'roca' ? 'en la cantera' : 'cavando';
    injure(a, kind === 'arbol' ? 'corte' : kind === 'cueva' && s.rng.chance(0.3) ? 'fractura' : 'golpe', part,
      s.rng.range(0.14, kind === 'cueva' ? 0.5 : 0.34), s.day, 0);
    remember(a, s.tick, `Me lastimé ${partName(part)} ${where}`, 0.6);
    s.log(`${a.name} se lastima ${partName(part)} ${where}`, 'bad');
  }
  if ((a.inv[out] ?? 0) >= (st.a2 || 1)) return 'ok';
  return r.amount > 0 ? 'run' : nextRes(a, s, st, kind, out);
}
