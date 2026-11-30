// La mente: metas en competencia, planificación medio-fin y ejecución de primitivas.
import type { Sim } from './sim';
import {
  Agent, Step, Plan, OpId, isAdult, ageYears, opinion, nudge, remember, speedOf,
  injure, learnChance, eat, worstInjury, Part, CARRY, armStrength, worstArm,
} from './agent';
import { Item, ITEMS, ITEM_LIST, Know, KNOW, SKind, BUILD, add, has, askPrice, canPay, payFrom, count } from './economy';
import { Structure, needsOf, materialsReady } from './structures';
import { clamp, dist, isNight, TICKS_PER_DAY, DAYS_PER_YEAR } from './core';
import * as soc from './society';

const S = (op: OpId, label: string, a1 = 0, a2 = 0, s1 = '', x = 0, z = 0): Step => ({ op, label, a1, a2, s1, x, z });
const goS = (st: Structure, what: string) => S('ir', what, st.id, 0, '', st.x, st.z);

// ---------------------------------------------------------------- navegación
export function goto(a: Agent, s: Sim, x: number, z: number, arrive = 1.9): boolean {
  const d = dist(a.x, a.z, x, z);
  if (d <= arrive) { a.path = null; a.stuck = 0; a.moving = Math.max(0, a.moving - 0.34); return true; }

  // (re)calcular ruta si no hay, si el destino cambió o si se agotó
  const moved = dist(x, z, a.ptx, a.ptz) > 4;
  if (!a.path || moved || a.pi >= a.path.length) {
    a.path = s.world.path(a.x, a.z, x, z);
    a.pi = 0; a.ptx = x; a.ptz = z;
    if (!a.path) { a.stuck += 12; return false; }     // inalcanzable: quien llamó abandona
  }
  // avanzar por los puntos de paso
  while (a.pi < a.path.length - 1 && dist(a.x, a.z, a.path[a.pi].x, a.path[a.pi].z) < 1.5) a.pi++;
  const wp = a.path[Math.min(a.pi, a.path.length - 1)];
  const sp = Math.min(speedOf(a), Math.max(0.2, dist(a.x, a.z, wp.x, wp.z)));
  const base = Math.atan2(wp.z - a.z, wp.x - a.x);
  const px = a.x, pz = a.z;
  const offNav = !s.world.walkable(a.x, a.z);          // si quedó en mal sitio, puede salir
  for (let k = 0; k < 5; k++) {
    const ang = base + (k === 0 ? 0 : (k % 2 ? 1 : -1) * 0.5 * Math.ceil(k / 2));
    const nx = a.x + Math.cos(ang) * sp, nz = a.z + Math.sin(ang) * sp;
    if (offNav || s.world.walkable(nx, nz)) {
      a.x = nx; a.z = nz; a.facing = ang; a.moving = 1; a.y = s.world.heightAt(nx, nz);
      break;
    }
  }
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
    const o = s.byId(st.owner); if (!o) continue;
    const op = opinion(a, o.id);
    const price = askPrice(o, it, st.stock[it] ?? 0);
    if (price > a.coins) continue;
    const sc = op.aff * 3.2 + op.trust * 1.4 - op.fear * 2 - price * 0.22 - dist(a.x, a.z, st.x, st.z) * 0.022;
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
const load = (a: Agent) => count(a.inv);
/** Depósitos de los que este agente puede sacar: lo suyo, su casa y los almacenes de gente de confianza. */
function depots(a: Agent, s: Sim): Structure[] {
  return s.structs.filter(st => st.built && knows(a, st) &&
    (st.owner === a.id || st.id === a.home || (st.kind === 'almacen' && opinion(a, st.owner).aff > -0.1)));
}
function withdrawFrom(a: Agent, s: Sim, it: Item, qty: number): Step[] | null {
  for (const st of depots(a, s)) {
    if ((st.stock[it] ?? 0) >= Math.min(qty, 2)) {
      return [goS(st, `sacar ${ITEMS[it].label.toLowerCase()} del ${BUILD[st.kind].label.toLowerCase()}`),
              S('retirar', `coger ${ITEMS[it].label.toLowerCase()}`, st.id, qty, it)];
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
  const market = s.nearestStruct(['mercado'], a.x, a.z, st => st.built && st.owner !== a.id && knows(a, st));
  if (market) {
    const surplus = (['tabla', 'madera', 'piedra', 'baya', 'hierba', 'pan', 'remedio', 'hacha'] as Item[])
      .find(i => (a.inv[i] ?? 0) >= 3 && ITEMS[i].value >= 1);
    if (surplus) {
      const own = s.byId(market.owner);
      return [goS(market, `vender ${ITEMS[surplus].label.toLowerCase()} en el mercado de ${own ? own.name : '?'}`), S('vender', `vender ${ITEMS[surplus].label}`, market.id, 3, surplus)];
    }
  }
  const job = workplace(a, s);
  if (job) return [goS(job, `cumplir su turno en ${BUILD[job.kind].label.toLowerCase()}`), S('turno', 'trabajar la jornada', job.id)];
  const hiring = s.structs.find(st => st.built && BUILD[st.kind].produce && st.owner !== a.id && st.workers.length < 3 && knows(a, st));
  if (hiring) {
    const own = s.byId(hiring.owner);
    return [goS(hiring, `pedir trabajo a ${own ? own.name : '?'}`), S('empleo', 'pedir empleo', hiring.id)];
  }
  if (depth < 2) {
    const wood = acquire(a, s, 'madera', 6, depth + 1);
    if (wood && wood.length) return wood;
  }
  return null;
}

/** Conseguir un bien: del zurrón, de la naturaleza, del taller o del mercado. Encadena hacia atrás. */
function acquire(a: Agent, s: Sim, it: Item, qty: number, depth = 0): Step[] | null {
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

  // 1) de la naturaleza
  const natural: Partial<Record<Item, { res: 'arbol' | 'roca' | 'arbusto' | 'hierba'; op: OpId; verb: string }>> = {
    madera: { res: 'arbol', op: 'talar', verb: 'talar un árbol' },
    piedra: { res: 'roca', op: 'minar', verb: 'picar piedra' },
    baya: { res: 'arbusto', op: 'forrajear', verb: 'recoger bayas' },
    hierba: { res: 'hierba', op: 'hierba', verb: 'recoger hierbas' },
  };
  const nat = natural[it];
  const heavy = nat && (nat.res === 'arbol' || nat.res === 'roca');
  if (nat && (it !== 'hierba' || a.know.has('herboristeria')) && (!heavy || armStrength(a) >= 0.35)) {
    const far = it === 'baya' || it === 'hierba' ? 400 : 140;
    const r = s.world.nearestRes(nat.res, a.x, a.z, far);
    if (r) return [S('irRec', nat.verb, r.id, 0, '', r.x, r.z), S(nat.op, nat.verb, r.id, want)];
  }

  // 2) fabricarlo donde se pueda
  const recipe: Partial<Record<Item, { kind: SKind; need: Partial<Record<Item, number>>; know: Know }>> = {
    tabla:   { kind: 'taller',    need: { madera: 2 }, know: 'carpinteria' },
    hacha:   { kind: 'taller',    need: { tabla: 1, piedra: 1 }, know: 'carpinteria' },
    pico:    { kind: 'taller',    need: { tabla: 1, piedra: 2 }, know: 'carpinteria' },
    pan:     { kind: 'panaderia', need: { grano: 2 }, know: 'panaderia' },
    remedio: { kind: 'botica',    need: { hierba: 2 }, know: 'medicina' },
    grano:   { kind: 'granja',    need: {}, know: 'agricultura' },
  };
  const rc = recipe[it];
  if (rc && a.know.has(rc.know)) {
    const shop = s.nearestStruct([rc.kind], a.x, a.z, st => st.built && (st.owner === a.id || st.workers.includes(a.id) || BUILD[st.kind].public === true || opinion(a, st.owner).aff > 0.1) && knows(a, st));
    if (shop) {
      const pre: Step[] = [];
      let ok = true;
      for (const k of Object.keys(rc.need) as Item[]) {
        const sub = acquire(a, s, k, (rc.need[k] ?? 0) * want, depth + 1);
        if (!sub) { ok = false; break; }
        pre.push(...sub);
      }
      if (ok) return [...pre, goS(shop, `ir al ${BUILD[shop.kind].label.toLowerCase()}`), S('fabricar', `elaborar ${ITEMS[it].label.toLowerCase()}`, shop.id, want, it)];
    }
  }

  // 3) comprarlo
  const shop = bestShop(a, s, it);
  if (shop) {
    const own = s.byId(shop.owner);
    const friend = own && opinion(a, own.id).aff > 0.3;
    return [goS(shop, `ir a ${BUILD[shop.kind].label.toLowerCase()} de ${own ? own.name : '?'}${friend ? ' (amistad)' : ''}`),
            S('comprar', `comprar ${ITEMS[it].label.toLowerCase()}`, shop.id, want, it)];
  }
  // 3b) hay tienda pero no hay monedas: primero el dinero
  const anyShop = shopsWith(a, s, it)[0];
  if (anyShop && depth < 2) {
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

const foodItems: Item[] = ['pan', 'baya', 'grano'];
const bestFood = (a: Agent) => foodItems.find(i => (a.inv[i] ?? 0) > 0);

export const GOALS: GoalDef[] = [
  {
    id: 'sed', urg: a => a.needs.sed * a.needs.sed * 2.9 + (a.needs.sed > 0.6 ? 0.9 : 0),
    plan: (a, s) => {
      const well = s.nearestStruct(['pozo'], a.x, a.z, st => st.built, 70);
      if (well) return [goS(well, 'ir al pozo'), S('beber', 'beber del pozo', well.id)];
      const w = s.world.nearestWater(a.x, a.z);
      if (!w) return null;
      return [S('ir', 'ir a la orilla', 0, 0, '', w.x, w.z), S('beber', 'beber agua')];
    },
  },
  {
    id: 'hambre',
    urg: a => a.needs.hambre * a.needs.hambre * 2.7 + (a.health < 0.6 ? 0.35 : 0) + (a.needs.hambre > 0.6 ? 0.9 : 0) + (a.needs.hambre > 0.85 ? 1.3 : 0),
    plan: (a, s) => {
      const f = bestFood(a);
      if (f) return [S('comer', `comer ${ITEMS[f].label.toLowerCase()}`, 0, 0, f)];
      if (a.coins >= 5) { const pan = acquire(a, s, 'pan', 2); if (pan) return [...pan, S('comer', 'comer pan', 0, 0, 'pan')]; }
      const b = acquire(a, s, 'baya', 3);
      if (b) return [...b, S('comer', 'comer lo recogido', 0, 0, 'baya')];
      const pan = acquire(a, s, 'pan', 1);
      if (pan) return [...pan, S('comer', 'comer pan', 0, 0, 'pan')];
      const gr = acquire(a, s, 'grano', 2);
      if (gr) return [...gr, S('comer', 'comer grano crudo', 0, 0, 'grano')];
      // desesperado: ir al matorral agotado y esperar que rebrote
      const bush = s.world.nearestRes('arbusto', a.x, a.z, 400, true);
      if (bush) return [S('irRec', 'ir al matorral', bush.id, 0, '', bush.x, bush.z),
                        S('esperar', 'esperar que rebrote', 0, 24),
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
      const note = w ? `${w.kind} en ${w.part}` : 'dolor';
      const got = acquire(a, s, 'remedio', 1);
      if (got) return [...got, S('usar', `curarse el ${note}`, 0, 0, 'remedio')];
      const home = s.structById(a.home);
      if (home) return [goS(home, 'volver a casa a reposar'), S('dormir', 'reposar la herida', home.id)];
      return [S('esperar', 'aguantar el dolor', 0, 8)];
    },
  },
  {
    id: 'sueno', urg: (a, s) => a.needs.sueno * a.needs.sueno * 2 + (isNight(s.tick) ? 0.5 : 0) * a.needs.sueno,
    plan: (a, s) => {
      const home = s.structById(a.home);
      if (home) return [goS(home, 'volver a casa'), S('dormir', 'dormir', home.id)];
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
    id: 'cobijo', urg: a => (a.home ? 0 : isAdult(a) ? 0.82 : 0),
    plan: (a, s) => {
      const mats = acquire(a, s, 'madera', BUILD.choza.cost.madera ?? 10);
      if (!mats) return null;
      return [...mats, S('fundar', 'levantar una choza', 0, 0, 'choza')];
    },
  },
  {
    id: 'guardar', urg: (a, s) => (load(a) > CARRY * 0.8 ? 0.95 : 0),
    plan: (a, s) => dropoff(a, s) ?? [S('soltar', 'dejar la carga en el suelo')],
  },
  {
    id: 'oficio', urg: a => ageYears(a) < 10 ? 0 : 0.5 + a.traits.industria * 0.55 + (a.coins < 6 ? 0.22 : 0) + (a.job ? 0.12 : 0) - a.needs.sueno * 0.3,
    plan: (a, s) => {
      // 1) obra pública o privada a medio hacer: entregar materiales o poner el lomo
      const site = s.sites().filter(st => knows(a, st) || st.owner === a.id)
        .sort((p, q) => (p.owner === a.id ? -1 : 0) - (q.owner === a.id ? -1 : 0) + dist(a.x, a.z, p.x, p.z) * 0.01 - dist(a.x, a.z, q.x, q.z) * 0.01)[0];
      if (site) {
        const need = needsOf(site);
        const items = Object.keys(need) as Item[];
        if (items.length) {
          const it = items[0];
          const have = a.inv[it] ?? 0;
          if (have > 0) return [goS(site, `llevar ${ITEMS[it].label.toLowerCase()} a la obra`), S('entregar', 'entregar materiales', site.id)];
          const get = acquire(a, s, it, Math.min(need[it] ?? 1, 6));
          if (get) return [...get, goS(site, `llevar ${ITEMS[it].label.toLowerCase()} a la obra`), S('entregar', 'entregar materiales', site.id)];
        } else {
          return [goS(site, `trabajar en la obra del ${BUILD[site.kind].label.toLowerCase()}`), S('obrar', 'construir', site.id)];
        }
      }
      // 2) producir en su taller/empleo (y antes, poner a la venta lo que lleva)
      const shop = myShop(a, s);
      if (shop && BUILD[shop.kind].sells.some(i => (a.inv[i] ?? 0) >= 2))
        return [goS(shop, `abastecer su ${BUILD[shop.kind].label.toLowerCase()}`), S('abastecer', 'poner precio', shop.id)];
      const w = workplace(a, s);
      if (w) {
        const spec = BUILD[w.kind].produce!;
        const pre: Step[] = [];
        for (const k of Object.keys(spec.in) as Item[]) {
          const sub = acquire(a, s, k, (spec.in[k] ?? 0) * 2);
          if (sub) pre.push(...sub); else return [goS(w, 'ir al trabajo'), S('turno', 'la jornada', w.id)];
        }
        return [...pre, goS(w, `ir a ${BUILD[w.kind].label.toLowerCase()}`), S('turno', 'producir', w.id)];
      }
      // 3) oficio libre: acopiar lo que falte, con tope, para no acumular sin sentido
      const scarce = s.scarcest();
      const caps: [Item, number][] = [[scarce, 20], ['madera', 14], ['piedra', 10], ['baya', 6], ['hierba', 5]];
      for (const [it, cap] of caps) {
        if ((a.inv[it] ?? 0) >= cap) continue;
        if (it === 'hierba' && !a.know.has('herboristeria')) continue;
        const g = acquire(a, s, it, Math.min(cap, (a.inv[it] ?? 0) + 6));
        if (g && g.length) return g;
      }
      const m = planMoney(a, s, 99, 0);
      if (m && m.length) return m;
      // con el zurrón lleno y nada que levantar: practicar el oficio igualmente
      const r = s.world.nearestRes(a.skills.cantera > a.skills.tala ? 'roca' : 'arbol', a.x, a.z, 140);
      if (r) return [S('irRec', 'practicar el oficio', r.id, 0, '', r.x, r.z), S(r.kind === 'roca' ? 'minar' : 'talar', 'practicar el oficio', r.id, 1)];
      return null;
    },
  },
  {
    id: 'fundar', urg: (a, s) => {
      if (!isAdult(a)) return 0;
      const n = a.owns.filter(id => { const st = s.structById(id); return st && BUILD[st.kind].sells.length > 0; }).length;
      return (0.35 + a.traits.ambicion * 1.15) * (n ? 0.35 : 1) - (a.home ? 0 : 0.5);
    },
    plan: (a, s) => {
      const kind = s.whatToBuild(a);
      if (!kind) return null;
      const cost = BUILD[kind].cost;
      const pre: Step[] = [];
      for (const k of Object.keys(cost) as Item[]) {
        const sub = acquire(a, s, k, cost[k] ?? 0);
        if (!sub) return null;
        pre.push(...sub);
      }
      return [...pre, S('fundar', `fundar ${BUILD[kind].label.toLowerCase()}`, 0, 0, kind)];
    },
  },
  {
    id: 'compania', urg: a => Math.pow(a.needs.social, 1.3) * 1.25 + a.traits.empatia * 0.25,
    plan: (a, s) => {
      const near = s.agentsNear(a.x, a.z, 55, a.id).filter(b => isAdult(b) || ageYears(b) > 6);
      if (!near.length) return null;
      let best = near[0], bs = -Infinity;
      for (const b of near) {
        const o = opinion(a, b.id);
        const sc = o.aff * 2 + (1 - o.known) * a.traits.curiosidad * 1.6 - o.fear * 3 - dist(a.x, a.z, b.x, b.z) * 0.02
          + (a.partner === b.id ? 1.2 : 0);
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
        if (!isAdult(b) || b.partner || b.sex === a.sex || Math.abs(ageYears(a) - ageYears(b)) > 16) continue;
        if (a.parents.includes(b.id) || a.children.includes(b.id)) continue;
        const o = opinion(a, b.id);
        const sc = o.aff * 2 + o.trust + b.status * 0.02 - dist(a.x, a.z, b.x, b.z) * 0.012;
        if (sc > bs) { bs = sc; best = b; }
      }
      if (!best) return null;
      return [S('irAg', `buscar a ${best.name}`, best.id), S('cortejar', `cortejar a ${best.name}`, best.id)];
    },
  },
  {
    id: 'hijo', urg: (a, s) => {
      if (!a.partner || !a.home || a.sex !== 'f') return 0;
      const y = ageYears(a);
      if (y < 18 || y > 42) return 0;
      if (s.tick - a.lastBaby < 3 * DAYS_PER_YEAR * TICKS_PER_DAY) return 0;
      const home = s.structById(a.home);
      const st = home ? home.stock : {};
      const food = (a.inv.pan ?? 0) + (a.inv.baya ?? 0) * 0.3 + (st.pan ?? 0) + (st.baya ?? 0) * 0.3 + (st.grano ?? 0) * 0.2;
      if (food < 1.5 || s.living() >= s.maxPop) return 0;
      return 1.7;
    },
    plan: (a, s) => {
      const p = s.byId(a.partner); const home = s.structById(a.home);
      if (!p || !home) return null;
      return [S('irAg', `encontrarse con ${p.name}`, p.id), goS(home, 'ir a casa'), S('engendrar', 'formar familia', p.id)];
    },
  },
  {
    id: 'venganza', urg: (a, s) => {
      const t = s.byId(a.grudge);
      if (!t || !t.alive) return 0;
      const o = opinion(a, a.grudge);
      if (o.aff > -0.35) return 0;
      return clamp((-o.aff - 0.35) * (0.55 + a.traits.agresion * 1.3) * 1.5 - o.fear * 0.9, 0, 1.45);
    },
    plan: (a, s) => {
      const t = s.byId(a.grudge); if (!t) return null;
      const plot = s.plotById(a.plot);
      if (plot && plot.target === a.grudge) {
        if (plot.progress >= 1 && plot.leader === a.id) return [S('irAg', `encarar a ${t.name}`, t.id), S('golpear', 'ajustar cuentas', t.id)];
        // reclutar: alguien que también lo deteste
        const cand = s.agentsNear(a.x, a.z, 60, a.id).find(b => isAdult(b) && !b.plot && opinion(b, t.id).aff < -0.15 && opinion(a, b.id).trust > 0.15);
        if (cand) return [S('irAg', `tantear a ${cand.name}`, cand.id), S('hablar', `conspirar con ${cand.name}`, cand.id, 1)];
        const ally = s.byId(plot.members.find(m => m !== a.id) ?? 0);
        if (ally) return [S('irAg', `reunirse con ${ally.name}`, ally.id), S('hablar', 'tramar en secreto', ally.id, 1)];
        return [S('esperar', 'esperar su momento', 0, 10)];
      }
      if (a.traits.agresion > 0.62 && a.needs.miedo < 0.3 && opinion(a, t.id).fear < 0.45) {
        return [S('irAg', `encarar a ${t.name}`, t.id), S('golpear', `golpear a ${t.name}`, t.id)];
      }
      s.foundPlot(a, t.id);
      return [S('esperar', `urdir algo contra ${t.name}`, 0, 6)];
    },
  },
  {
    id: 'poder', urg: (a, s) => {
      if (!isAdult(a)) return 0;
      if (a.role === 'presidente') return 0.95;
      if (s.gov.electionOpen) return s.gov.candidates.includes(a.id) ? 1.35 : (a.votedFor ? 0 : 1.1);
      const hall = s.allStructs('ayuntamiento').some(st => st.built);
      if (hall && a.know.has('gobierno') && a.traits.ambicion > 0.55) return 0.45 + a.traits.ambicion * 0.3;
      return 0;
    },
    plan: (a, s) => {
      const hall = s.allStructs('ayuntamiento').find(st => st.built);
      if (!hall) return null;
      if (a.role === 'presidente') return [goS(hall, 'presidir el ayuntamiento'), S('gobernar', 'gobernar', hall.id)];
      if (s.gov.electionOpen) {
        if (s.gov.candidates.includes(a.id)) {
          const v = s.agentsNear(a.x, a.z, 75, a.id).filter(b => isAdult(b) && !b.votedFor)
            .sort((p, q) => dist(a.x, a.z, p.x, p.z) - dist(a.x, a.z, q.x, q.z))[0];
          if (v) return [S('irAg', `pedir el voto de ${v.name}`, v.id), S('campana', `convencer a ${v.name}`, v.id)];
          return [goS(hall, 'ir al ayuntamiento'), S('esperar', 'esperar el recuento', 0, 12)];
        }
        return [goS(hall, 'ir a votar'), S('votar', 'votar', hall.id)];
      }
      return [goS(hall, 'hacerse ver en el ayuntamiento'), S('esperar', 'tejer influencias', 0, 10)];
    },
  },
  {
    id: 'orden', urg: (a, s) => (a.role === 'guardia' && s.gov.outlaws.size ? 1.0 : 0),
    plan: (a, s) => {
      for (const id of s.gov.outlaws) {
        const t = s.byId(id);
        if (t && t.alive) return [S('irAg', `perseguir a ${t.name}`, t.id), S('golpear', 'prender al proscrito', t.id, 1)];
      }
      return [S('patrullar', 'patrullar el pueblo', 0, 14)];
    },
  },
  {
    id: 'robar', urg: (a, s) => {
      if (!isAdult(a) || a.role === 'guardia' || a.role === 'presidente') return 0;
      const u = a.traits.codicia * 0.9 + (1 - a.traits.empatia) * 0.7 - 1.05
        + (a.coins < 3 ? 0.35 : 0) + (a.needs.hambre > 0.55 ? 0.45 : 0) - a.needs.miedo * 0.6
        - (s.gov.outlaws.size && s.gov.guards.length ? 0.25 : 0);
      return clamp(u, 0, 1.4);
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
  { id: 'vagar', urg: () => 0.08, plan: () => [S('vagar', 'deambular', 0, 10)] },
];

// ------------------------------------------------------------------- decisión
export function think(a: Agent, s: Sim) {
  const cur = a.plan && a.plan.i < a.plan.steps.length && !a.replan ? a.plan : null;
  let bestGoal: GoalDef | null = null, bu = -1, curU = -1;
  for (const g of GOALS) {
    if (!VITAL.has(g.id) && (a.blocked.get(g.id) ?? 0) > s.tick) continue;
    let u = g.urg(a, s);
    if (cur && cur.goal === g.id) { curU = u; u += 0.26; }   // compromiso: no cambiar de idea sin motivo
    if (u > bu) { bu = u; bestGoal = g; }
  }
  if (!bestGoal) return;
  if (cur) {
    cur.urg = curU;
    if (bestGoal.id === cur.goal || bu < curU + 0.35) return;
  }
  const steps = bestGoal.plan(a, s);
  a.replan = 0;
  if (!steps || !steps.length) {
    a.fails++;
    if (a.fails > 3 && !VITAL.has(bestGoal.id)) { a.blocked.set(bestGoal.id, s.tick + 60 + a.fails * 20); a.fails = 0; }
    if (!cur && bestGoal.id !== 'vagar') a.plan = { goal: 'vagar', steps: [S('vagar', 'no halla cómo', 0, 8)], i: 0, urg: 0.08 };
    return;
  }
  a.plan = { goal: bestGoal.id, steps, i: 0, urg: bu };
  a.opTimer = 0; a.path = null; a.stuck = 0;
  a.lastGoal = bestGoal.id;
}

export function act(a: Agent, s: Sim) {
  if (!a.plan) { return; }
  const p = a.plan;
  if (p.i >= p.steps.length) { a.plan = null; return; }
  const st = p.steps[p.i];
  a.thought = st.label;
  const r = OPS[st.op](a, st, s);
  if (r === 'ok') {
    p.i++; a.opTimer = 0; a.fails = 0;
    if (p.i >= p.steps.length) a.plan = null;
  } else if (r === 'fail') {
    a.plan = null; a.replan = 1; a.path = null; a.stuck = 0;
    if (++a.fails > 4 && !VITAL.has(p.goal)) { a.blocked.set(p.goal, s.tick + 50 + a.fails * 15); a.fails = 0; }
  }
}

type Res = 'run' | 'ok' | 'fail';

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
    if (goto(a, s, b.x, b.z, 2.6)) return 'ok';
    return a.stuck > 24 ? 'fail' : 'run';
  },
  irRec: (a, st, s) => {
    const r = s.resById(st.a1);
    if (!r) return 'fail';
    if (goto(a, s, r.x, r.z, 2.4)) return 'ok';
    return a.stuck > 24 ? 'fail' : 'run';
  },
  beber: a => { a.needs.sed = 0; a.thought = 'Bebe'; return 'ok'; },
  comer: (a, st) => {
    let ate = 0;
    for (let k = 0; k < 8 && a.needs.hambre > 0.12; k++) {
      const it = (bestFood(a) ?? st.s1) as Item | undefined;
      if (!it || !eat(a, it)) break;
      ate++;
    }
    return ate ? 'ok' : 'fail';
  },
  forrajear: (a, st, s) => work(a, s, st, 'arbusto', 'baya', 'agricultura', 8),
  talar: (a, st, s) => work(a, s, st, 'arbol', 'madera', 'tala', 8),
  minar: (a, st, s) => work(a, s, st, 'roca', 'piedra', 'cantera', 8),
  hierba: (a, st, s) => work(a, s, st, 'hierba', 'hierba', 'herboristeria', 5),
  fabricar: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh || !sh.built) return 'fail';
    const want = st.s1 as Item;
    const rec: Partial<Record<Item, Partial<Record<Item, number>>>> = {
      tabla: { madera: 2 }, hacha: { tabla: 1, piedra: 1 }, pico: { tabla: 1, piedra: 2 },
      pan: { grano: 2 }, remedio: { hierba: 2 }, grano: {},
    };
    const need = rec[want]; if (!need) return 'fail';
    if (!canPay(a.inv, need)) return 'fail';
    if (a.opTimer <= 0) a.opTimer = 4;
    if (--a.opTimer > 0) return 'run';
    payFrom(a.inv, need);
    add(a.inv, want, 1);
    const sk = BUILD[sh.kind].produce?.skill ?? 'carpinteria';
    learnChance(a, sk);
    s.tryDiscover(a, sk);
    if (want === 'remedio' || want === 'pan') s.counters.crafted++;
    return (a.inv[want] ?? 0) >= st.a2 ? 'ok' : 'run';
  },
  soltar: (a, st, s) => {
    const keep: Partial<Record<Item, number>> = { baya: 6, pan: 3, remedio: 2, hierba: 4, hacha: 1, pico: 1 };
    let dropped = 0;
    for (const it of ITEM_LIST) {
      const n = (a.inv[it] ?? 0) - (keep[it] ?? 0);
      if (n > 0) { add(a.inv, it, -n); dropped += n; }
    }
    return dropped ? 'ok' : 'fail';
  },
  guardar: (a, st, s) => {
    const d = nearStruct(a, s, st.a1); if (!d || !d.built) return 'fail';
    let moved = 0;
    const keep: Partial<Record<Item, number>> = { baya: 4, pan: 2, remedio: 1, hacha: 1, pico: 1 };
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
    let moved = false;
    for (const k of Object.keys(need) as Item[]) {
      const n = Math.min(need[k] ?? 0, a.inv[k] ?? 0);
      if (n > 0) { add(a.inv, k, -n); add(site.delivered, k, n); moved = true; }
    }
    if (moved && site.owner !== a.id) { nudge(s.byId(site.owner)!, a.id, { aff: 0.06, trust: 0.05, debt: 2 }); }
    return moved ? 'ok' : 'fail';
  },
  obrar: (a, st, s) => {
    const site = nearStruct(a, s, st.a1); if (!site) return 'fail';
    if (site.built) return 'ok';
    if (!materialsReady(site)) return 'fail';
    const labor = (0.6 + a.skills.construccion * 1.6 + (has(a.inv, 'hacha') ? 0.5 : 0)) * (0.35 + 0.65 * armStrength(a));
    site.progress += labor;
    learnChance(a, 'construccion');
    if (!site.workers.includes(a.id)) site.workers.push(a.id);
    if (s.rng.chance(0.0016 * (1 - a.skills.construccion))) {
      const part: Part = s.rng.pick(['mano der', 'codo der', 'espalda', 'pierna izq']);
      injure(a, 'golpe', part, s.rng.range(0.12, 0.3), s.day, 0);
      remember(a, s.tick, `Me lastimé el ${part} en la obra del ${BUILD[site.kind].label.toLowerCase()}`, 0.5);
      s.log(`${a.name} se lastimó el ${part} levantando el ${BUILD[site.kind].label.toLowerCase()}`, 'bad');
    }
    if (site.progress >= site.work) { s.finishStructure(site, a); return 'ok'; }
    return 'run';
  },
  fundar: (a, st, s) => {
    const kind = st.s1 as SKind;
    const cost = BUILD[kind].cost;
    if (!canPay(a.inv, cost)) return 'fail';
    const spot = s.findSpot(a.x, a.z, kind === 'choza' ? 7 : 9);
    if (!spot) return 'fail';
    const site = s.addStruct(kind, spot.x, spot.z, a.id);
    payFrom(a.inv, cost);
    for (const k of Object.keys(cost) as Item[]) add(site.delivered, k, cost[k] ?? 0);
    a.owns.push(site.id); a.seen.add(site.id);
    s.log(`${a.name} ${a.house} inicia la construcción de ${BUILD[kind].label.toLowerCase()}`, kind === 'choza' ? 'neutral' : 'good');
    remember(a, s.tick, `Empecé a construir ${BUILD[kind].label.toLowerCase()}`, 0.8);
    a.plan = { goal: 'oficio', steps: [goS(site, 'construir lo propio'), S('obrar', 'construir', site.id)], i: 0, urg: 1 };
    return 'run';
  },
  comprar: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh || !sh.built) return 'fail';
    const own = s.byId(sh.owner); const it = st.s1 as Item;
    if (!own || (sh.stock[it] ?? 0) <= 0) return 'fail';
    const price = askPrice(own, it, sh.stock[it] ?? 0);
    let bought = 0;
    while (bought < Math.max(1, st.a2) && a.coins >= price && (sh.stock[it] ?? 0) > 0) {
      a.coins -= price; own.coins += price;
      add(sh.stock, it, -1); add(a.inv, it, 1); bought++;
    }
    if (!bought) return 'fail';
    nudge(a, own.id, { aff: 0.04, trust: 0.04 });
    nudge(own, a.id, { aff: 0.05, trust: 0.04 });
    learnChance(a, 'comercio'); learnChance(own, 'comercio');
    remember(a, s.tick, `Compré ${ITEMS[it].label.toLowerCase()} a ${own.name} por ${price * bought} monedas`, 0.35, own.id);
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
    const spec = BUILD[sh.kind].produce;
    if (!spec) return 'fail';
    if (a.opTimer <= 0) a.opTimer = 6;
    const mine = sh.owner === a.id;
    const src = mine ? a.inv : (canPay(sh.stock, spec.in) ? sh.stock : (canPay(a.inv, spec.in) ? a.inv : null));
    if (!src) return 'fail';
    if (--a.opTimer > 0) return 'run';
    payFrom(src, spec.in);
    const qty = Math.max(1, Math.round(spec.qty * (0.6 + a.skills[spec.skill])));
    if (mine && !BUILD[sh.kind].sells.includes(spec.out)) add(a.inv, spec.out, qty);
    else { add(sh.stock, spec.out, qty); sh.price[spec.out] = askPrice(s.byId(sh.owner) ?? a, spec.out, sh.stock[spec.out] ?? 0); }
    learnChance(a, spec.skill);
    s.tryDiscover(a, spec.skill);
    if (!mine && a.job) a.job.wage = Math.max(1, Math.round(ITEMS[spec.out].value * qty * 0.4));
    return 'ok';
  },
  dormir: (a, st, s) => {
    a.moving = 0;
    a.needs.sueno = clamp(a.needs.sueno - 0.04, 0, 1);
    for (const inj of a.body.injuries) inj.severity = clamp(inj.severity - (inj.treated ? 0.004 : 0.0016), 0, 1);
    a.thought = a.needs.dolor > 0.2 ? 'Descansa, dolorido' : 'Duerme';
    return a.needs.sueno <= 0.06 ? 'ok' : 'run';
  },
  hablar: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || dist(a.x, a.z, b.x, b.z) > 5) return 'fail';
    if (a.opTimer <= 0) a.opTimer = 3;
    if (--a.opTimer > 0) { a.moving = 0; a.facing = Math.atan2(b.z - a.z, b.x - a.x); return 'run'; }
    s.converse(a, b, st.a2 === 1);
    return 'ok';
  },
  ensenar: (a, st, s) => { const b = s.byId(st.a1); if (!b) return 'fail'; soc.teachKnowledge(s, a, b); return 'ok'; },
  cortejar: (a, st, s) => {
    const b = s.byId(st.a1);
    if (!b || !b.alive || b.partner || dist(a.x, a.z, b.x, b.z) > 5) return 'fail';
    const oa = opinion(a, b.id), ob = opinion(b, a.id);
    nudge(a, b.id, { aff: 0.07 }); nudge(b, a.id, { aff: 0.05 + a.traits.empatia * 0.04 });
    if (oa.aff > 0.34 && ob.aff > 0.3) {
      a.partner = b.id; b.partner = a.id;
      if (a.sex === 'f') a.house = b.house; else b.house = a.house;
      s.log(`${a.name} y ${b.name} forman pareja — casa ${a.sex === 'f' ? b.house : a.house}`, 'social');
      remember(a, s.tick, `Me uní a ${b.name}`, 1, b.id); remember(b, s.tick, `Me uní a ${a.name}`, 1, a.id);
      return 'ok';
    }
    return oa.aff > 0.05 ? 'run' : 'fail';
  },
  engendrar: (a, st, s) => {
    const p = s.byId(st.a1);
    if (!p || !p.alive || dist(a.x, a.z, p.x, p.z) > 6) return 'fail';
    return s.birth(a, p) ? 'ok' : 'fail';
  },
  contratar: (a, st, s) => {
    const b = s.byId(st.a1); const sh = s.structById(st.a2);
    if (!b || !sh || sh.owner !== a.id || b.job) return 'fail';
    b.job = { at: sh.id, wage: 3 }; sh.workers.push(b.id); b.seen.add(sh.id);
    nudge(b, a.id, { aff: 0.12, trust: 0.1, debt: 4 });
    s.log(`${a.name} contrata a ${b.name} en su ${BUILD[sh.kind].label.toLowerCase()}`, 'good');
    return 'ok';
  },
  empleo: (a, st, s) => {
    const sh = nearStruct(a, s, st.a1); if (!sh) return 'fail';
    const own = s.byId(sh.owner); if (!own || sh.workers.length >= 3 || a.job) return 'fail';
    const o = opinion(own, a.id);
    if (o.aff < -0.25 || o.fear > 0.5) { remember(a, s.tick, `${own.name} me negó trabajo`, 0.5, own.id); nudge(a, own.id, { aff: -0.08 }); return 'fail'; }
    a.job = { at: sh.id, wage: 3 }; sh.workers.push(a.id); a.seen.add(sh.id);
    nudge(a, own.id, { aff: 0.1, trust: 0.08, debt: 5 });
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
      if (w) remember(a, s.tick, `Me curé el ${w.kind} del ${w.part}`, 0.6);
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
  esperar: (a, st, s) => {
    a.moving = 0;
    if (a.opTimer <= 0) a.opTimer = st.a2 || 8;
    return --a.opTimer <= 0 ? 'ok' : 'run';
  },
};

/** Trabajo sobre un recurso natural: rinde, enseña y a veces lastima. */
function work(a: Agent, s: Sim, st: Step, kind: 'arbol' | 'roca' | 'arbusto' | 'hierba', out: Item, skill: any, per: number): Res {
  const r = s.resById(st.a1);
  if (!r || r.amount <= 0) return 'fail';
  if (dist(a.x, a.z, r.x, r.z) > 4) return 'fail';
  if (load(a) >= CARRY) return 'fail';
  const arm = armStrength(a);
  if ((kind === 'arbol' || kind === 'roca') && arm < 0.35) {
    const last = a.mem[a.mem.length - 1];
    if (!last || !last.text.startsWith('No pude')) remember(a, s.tick, `No pude ${kind === 'arbol' ? 'talar' : 'picar piedra'}: me duele el ${worstArm(a)}`, 0.6);
    return 'fail';
  }
  if (a.opTimer <= 0) a.opTimer = kind === 'arbol' ? 3 : kind === 'roca' ? 4 : 2;
  a.moving = 0;
  if (--a.opTimer > 0) return 'run';
  const tool = kind === 'arbol' ? 'hacha' : kind === 'roca' ? 'pico' : null;
  const bonus = tool && has(a.inv, tool as Item) ? 1.8 : 1;
  const got = Math.max(1, Math.round(per * bonus * (0.5 + a.skills[skill as keyof typeof a.skills] * 1.2) * (1 - a.needs.dolor * 0.4) * (0.35 + 0.65 * arm)));
  const take = Math.min(got, Math.ceil(r.amount));
  r.amount -= take;
  if (r.amount <= 0) { r.amount = 0; r.dead = true; }
  add(a.inv, out, take);
  learnChance(a, skill);
  s.tryDiscover(a, skill);
  s.counters.gathered += take;
  if (s.rng.chance(0.0022 * (1 - a.skills[skill as keyof typeof a.skills]) * (1 + a.needs.sueno))) {
    const part: Part = s.rng.pick(kind === 'arbol' ? ['mano der', 'codo der', 'pierna der'] : ['mano der', 'espalda', 'codo izq']);
    injure(a, kind === 'arbol' ? 'corte' : 'golpe', part, s.rng.range(0.14, 0.34), s.day, 0);
    remember(a, s.tick, `Me hice daño en el ${part} ${kind === 'arbol' ? 'talando' : 'trabajando'}`, 0.55);
    s.log(`${a.name} se hirió el ${part} ${kind === 'arbol' ? 'talando' : 'en la cantera'}`, 'bad');
  }
  return (a.inv[out] ?? 0) >= (st.a2 || 1) ? 'ok' : 'run';
}
