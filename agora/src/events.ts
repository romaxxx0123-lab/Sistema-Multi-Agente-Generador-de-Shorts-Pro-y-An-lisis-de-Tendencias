// Encuentros y ritos: lo que le pasa a la gente por el camino y lo que la gente hace por los demás.
// Un náufrago en la playa, alguien que se pierde (un chico que se distrae, un viejo que se desorienta, uno que se
// tuerce el tobillo en el monte), una bolsa que se cae; velorios con entierro, bodas, visitas al enfermo y flores en
// el cementerio. El mundo pone la situación; qué hace cada uno sale de su carácter, de lo que siente por el otro y
// de cómo está ese día. Y todo se recuerda: quién ayudó, quién siguió de largo, quién no fue al velorio.
import type { Sim } from './sim';
import {
  Agent, Duty, DutyKind, Step, makeAgent, isAdult, ageYears, opinion, nudge, remember, injure, worstInjury, armStrength, speedOf, Part, partHurt, partName, feel,
} from './agent';
import { Item, ITEMS, KNOW, KNOW_LIST, Know, LONG_MARCH, add } from './economy';
import { TICKS_PER_DAY, DAYS_PER_YEAR, MAP, clamp, dist, isNight, hourOf } from './core';
import { dogOf } from './animals';
import { teachKnowledge } from './society';
import * as nw from './news';
import * as cs from './conscience';
import { think } from './cognition';
import * as life from './life';

export interface Purse { id: number; x: number; z: number; owner: number; coins: number; t: number; noticeAt: number; noticed: boolean; heldBy: number; gone: boolean; }
export interface Gathering {
  id: number; kind: 'velorio' | 'boda' | 'fiesta'; x: number; z: number; rad: number; place: string;
  who: number[]; names: string[]; sex: 'f' | 'm'; hosts: number[]; mourners: number[];
  start: number; end: number; open: boolean; done: boolean;
  expect: Map<number, number>;     // a quién se espera y cuánto importa que venga (1 = familia)
  came: Map<number, number>;       // quién vino y cuándo llegó
  food: number; gifts: number; served: number;
  // la fiesta del desembarco: cuántos años se cumplen, quién baila (y con quién de la mano; 0 = en la ronda),
  // qué fundadores ya contaron cómo llegaron, y si ya se brindó
  year?: number; dance?: Map<number, number>; told?: number[]; toast?: number;
  asks?: Map<number, { from: number; t: number }>;    // a quien vivís lo sacan a bailar: espera que digas que sí (o que no)
}
export interface Grave { id: number; x: number; z: number; rot: number; name: string; who: number; t: number; mourners: number[]; flowers: number; stone: boolean; }
export interface Wreck { x: number; z: number; t: number; seed: number; }
export interface Castaway { id: number; t: number; place: string; met: Set<number>; ignored: number[]; rescuer: number; rare: Know | ''; }
export type LostKind = 'chico' | 'anciano' | 'tobillo';
export interface Fire {
  id: number; sid: number; x: number; z: number; owner: number; t: number; heat: number; cause: string;
  water: number;                   // qué tan lejos está el agua (el pozo o la orilla): de eso depende la cadena de baldes
  noticed: Set<number>; fighters: Set<number>; refused: number[]; done: boolean;
}
export interface Ruin { x: number; z: number; rot: number; w: number; t: number; owner: number; }
export interface Lost {
  id: number; kind: LostKind; t: number; x: number; z: number; place: string; lure: string;
  home: number; noticed: number; asked: number[]; helpers: number[]; returning: boolean; scared: boolean;
}

let EID = 1;
export function resetEventIds(n = 1) { EID = n; }
export const peekEventIds = () => EID;
const S = (op: Step['op'], label: string, a1 = 0, a2 = 0, s1 = '', x = 0, z = 0): Step => ({ op, label, a1, a2, s1, x, z });
const FOOD: Item[] = ['pan', 'pescado', 'baya', 'grano'];
const FOREIGN = ['Albamar', 'Salitre', 'del Faro', 'Costaluz', 'Brumal', 'Ultramar', 'Arrecife', 'Lejanía', 'Marjal', 'Escollera'];
const COMMON: Know[] = ['tala', 'carpinteria', 'mamposteria', 'agricultura', 'herboristeria', 'comercio'];
const LURES = ['siguiendo a un conejo', 'detrás de una mariposa', 'buscando moras', 'siguiendo el arroyo', 'buscando nidos', 'jugando a explorar'];
const SIZE_W = [0, 3.0, 4.4, 6.0];
/** El cementerio: 8 hileras de 8 tumbas, con su cerco. Cuando se llena, se reusan las tumbas más viejas. */
export const CEM = { cols: 8, rows: 8, dx: 1.4, dz: 1.8, W: 6.6, D: 8.4 };

// ----------------------------------------------------------------- palabras
const gx = (a: Agent, m: string, f: string) => (a.sex === 'f' ? f : m);
const lo = (a: Agent) => gx(a, 'lo', 'la');
const o_ = (a: Agent) => gx(a, 'o', 'a');
/** "un náufrago", "la náufraga"… */
export const naufrago = (a: Agent, def = false) => (def ? gx(a, 'el náufrago', 'la náufraga') : gx(a, 'un náufrago', 'una náufraga'));
const persona = (a: Agent) => gx(a, 'un hombre', 'una mujer');

// ------------------------------------------------------------------- estados
/** En cama en casa ajena: no se levanta hasta que se le pasan las heridas. */
export const bedridden = (a: Agent) => !!a.guestOf && (a.health < 0.6 || (worstInjury(a)?.severity ?? 0) > 0.22);
/** No decide por sí: tendido en la playa, en brazos o de la mano de alguien, perdido o en cama. */
export const noThink = (a: Agent) => !!a.stranded || !!a.escort || !!a.lost || !!a.swim || bedridden(a);   // nadando: sólo nada
/** Ni siquiera se mueve por sí (el que se perdió sí camina: sigue lo que lo distrajo, o vuelve rengueando). */
export const noAct = (a: Agent) => !!a.stranded || !!a.escort || bedridden(a);
export const isSick = (a: Agent) => (worstInjury(a)?.severity ?? 0) >= 0.3 || a.health < 0.5;
export const kinOf = (a: Agent, b: Agent) => a !== b && (a.partner === b.id || b.partner === a.id || a.parents.includes(b.id) || a.children.includes(b.id)
  || (a.parents.length > 0 && b.parents.some(p => a.parents.includes(p))));
/** De la misma sangre: padres, hijos, hermanos (no la pareja). */
export const bloodOf = (a: Agent, b: Agent) => a !== b && (a.parents.includes(b.id) || a.children.includes(b.id)
  || (a.parents.length > 0 && b.parents.some(p => a.parents.includes(p))));
const household = (s: Sim, a: Agent) => (a.home ? s.agents.filter(x => x.alive && x.home === a.home) : [a]);
const foodOf = (a: Agent) => FOOD.reduce((n, i) => n + (a.inv[i] ?? 0), 0);
const asleep = (a: Agent) => a.plan?.steps[a.plan.i]?.op === 'dormir';
const days = (n: number) => (n === 1 ? 'un día' : `${n} días`);

// ------------------------------------------------------------------- deberes
export function addDuty(s: Sim, a: Agent, kind: DutyKind, who: number, ref: number, x: number, z: number, hours: number, urg: number, stage = 0, ang = 0): Duty {
  const until = s.tick + Math.round(hours * 4);
  const ex = a.duties.find(d => d.kind === kind && d.who === who && d.ref === ref);
  if (ex) { ex.urg = Math.max(ex.urg, urg); ex.until = Math.max(ex.until, until); return ex; }
  const d: Duty = { kind, who, ref, x, z, since: s.tick, until, urg, stage, ang, tries: 0 };
  a.duties.push(d);
  if (a.duties.length > 8) { a.duties.sort((p, q) => q.urg - p.urg); a.duties.length = 8; }
  if (urg >= 1.4) a.replan = 1;
  return d;
}
export function dropDuty(a: Agent, kind: DutyKind, who?: number) {
  a.duties = a.duties.filter(d => d.kind !== kind || (who !== undefined && d.who !== who));
}
/** Cuánto pesa ahora cada compromiso: el velorio, a su hora; la búsqueda del hijo, más que el sueño. */
export function dutyUrg(s: Sim, a: Agent, d: Duty): number {
  if (s.tick > d.until) return 0;
  const h = hourOf(s.tick);
  switch (d.kind) {
    case 'buscar': return isNight(s.tick) && !kinOf(a, s.byId(d.who) ?? a) ? d.urg * 0.4 : d.urg;
    case 'reunion': {
      const g = s.gatherings.find(x => x.id === d.ref);
      if (!g || g.done || s.tick >= g.end) return 0;
      const lead = s.world.travel(a.x, a.z, g.x, g.z) / Math.max(0.3, speedOf(a)) + 2;          // sale con tiempo
      if (s.tick < g.start - lead) return 0;
      return g.kind === 'fiesta' ? partyUrg(s, a, g, d.urg) : d.urg;
    }
    case 'atender': {
      const g = s.byId(d.who);
      if (!g || !g.alive || !g.guestOf) return 0;
      const need = Math.max(g.needs.hambre, g.needs.sed);
      return need > 0.45 ? 0.55 + need * 1.3 : 0;
    }
    case 'tumba': case 'visita': case 'reclamar': return h >= 8 && h <= 19.5 ? d.urg : 0;
    case 'disculpa': return h >= 9 && h <= 20 ? d.urg : 0;
    case 'ayudar': case 'ensenar': case 'acompanar': {               // lo prometido, a la hora prometida
      const p = a.promesas.find(x => x.kind === d.kind && x.to === d.who);
      return p && s.tick >= p.from && s.tick <= p.until && (d.kind !== 'ensenar' || (h >= 17 && h <= 21)) ? d.urg : 0;
    }
    case 'apagar': { const f = s.fires.find(x => x.id === d.ref); return f && !f.done ? d.urg : 0; }
    default: return d.urg;
  }
}
export function topDuty(s: Sim, a: Agent): { d: Duty; u: number } | null {
  let best: Duty | null = null, bu = 0;
  for (const d of a.duties) { const u = dutyUrg(s, a, d); if (u > bu) { bu = u; best = d; } }
  return best ? { d: best, u: bu } : null;
}

// ----------------------------------------------------------------- cada paso
export function tickEvents(s: Sim) {
  // el mar trae, muy de vez en cuando, a alguien (a cualquier hora)
  if (s.tick % 4 === 0 && s.era >= 2 && s.living() < s.maxPop && s.rng.chance(0.0035 / 24) && !s.castaways.some(c => s.byId(c.id)?.stranded)) spawnCastaway(s);
  followEscorts(s);
  if (s.tick % 2 === 0) for (const c of s.castaways) watchCastaway(s, c);
  for (const L of [...s.lost]) watchLost(s, L);
  const h = hourOf(s.tick);
  if (s.tick % 8 === 0 && h >= 9.5 && h <= 16) maybeGetLost(s);
  if (s.tick % 2 === 0) maybeSprain(s);
  purses(s);
  for (const g of s.gatherings) if (!g.done) tickGathering(s, g);
  if (s.tick % 4 === 0) tendGuests(s);
  if (s.tick % 4 === 0) maybeFire(s);
  for (const f of s.fires) if (!f.done) tickFire(s, f);
}

/** Quien va en brazos, o de la mano, va donde va quien lo lleva. */
function followEscorts(s: Sim) {
  for (const a of s.agents) {
    if (!a.alive || !a.escort) continue;
    const e = s.byId(a.escort);
    const ok = !!e && e.alive && (a.stranded ? e.carrying === a.id : e.duties.some(d => d.kind === 'llevar' && d.who === a.id));
    if (!ok) { a.escort = 0; if (e && e.carrying === a.id) e.carrying = 0; continue; }
    // quien carga a alguien y tiene que ocuparse de otra cosa, lo deja con cuidado en el suelo: después vuelve
    if (e!.plan && e!.plan.goal !== 'deber') {
      if (a.stranded) { a.escort = 0; e!.carrying = 0; continue; }
    }
    const side = a.stranded ? 0 : 0.75;
    const ox = Math.cos(e!.facing + Math.PI / 2) * side, oz = Math.sin(e!.facing + Math.PI / 2) * side;
    a.x = e!.x + ox; a.z = e!.z + oz; a.y = s.world.heightAt(a.x, a.z); a.facing = e!.facing; a.moving = e!.moving;
    a.trail.length = 0;
    for (let i = 0; i < e!.trail.length; i += 2) a.trail.push(e!.trail[i] + ox, e!.trail[i + 1] + oz);
  }
}

// ------------------------------------------------------------------ náufrago
/** El mar deja a alguien en la playa, golpeado, con sed y lo que pudo salvar. */
/** Las playas de la isla grande: orilla baja, junto al mar (se calcula una vez). */
export function beaches(s: Sim): { x: number; z: number }[] {
  if (s.shore) return s.shore;
  const out: { x: number; z: number }[] = [];
  const comp = s.world.mainComp;
  for (let t = 0; t < MAP * MAP; t++) {
    const { x, z } = s.world.tileCenter(t);
    if (!s.world.walkable(x, z) || s.world.compAt(x, z) !== comp || s.world.heightAt(x, z) > 2 || s.world.waterDist(x, z) > 2) continue;
    out.push({ x, z });
  }
  return (s.shore = out);
}
export function spawnCastaway(s: Sim) {
  // una playa no muy lejos del pueblo: más cerca, más probable (pero alguna vez, en la otra punta)
  const cands = beaches(s).map(p => ({ ...p, d: s.world.travel(s.town.x, s.town.z, p.x, p.z) })).filter(p => p.d >= 15 && p.d <= 170);
  if (!cands.length) return;
  cands.sort((p, q) => p.d - q.d);
  const p = cands[Math.floor(Math.pow(s.rng.next(), 1.6) * cands.length)];
  const a = makeAgent(s.rng, s.tick, p.x, p.z, s.world.heightAt(p.x, p.z), undefined, s.takenNames());
  a.house = s.rng.pick(FOREIGN);
  a.ageDays = s.rng.range(18, 44) * DAYS_PER_YEAR;
  a.coins = s.rng.int(3, 24);
  // oficios de su tierra: lo común y, a veces, algo que en la isla nadie sabe
  for (const k of COMMON) if (s.rng.chance(0.35)) a.know.add(k);
  let rare: Know | '' = '';
  if (s.rng.chance(0.2)) {
    const opts = KNOW_LIST.filter(k => k !== 'escritura' && !LONG_MARCH.includes(k) && !s.knownAlive.has(k) && KNOW[k].req.every(r => s.knownAlive.has(r)));
    if (opts.length) { rare = s.rng.pick(opts); for (const r of KNOW[rare].req) a.know.add(r); a.know.add(rare); }
  }
  // golpeado por el mar
  injure(a, 'golpe', s.rng.pick(['cabeza', 'torso', 'espalda'] as Part[]), s.rng.range(0.25, 0.45), s.day);
  if (s.rng.chance(0.6)) injure(a, s.rng.chance(0.5) ? 'corte' : 'golpe', s.rng.pick(['brazo izq', 'brazo der', 'pierna izq', 'pierna der'] as Part[]), s.rng.range(0.2, 0.4), s.day);
  if (s.rng.chance(0.25)) injure(a, 'fractura', s.rng.pick(['pierna izq', 'pierna der'] as Part[]), s.rng.range(0.35, 0.5), s.day);
  a.health = clamp(a.health - s.rng.range(0.3, 0.45), 0.3, 0.55);
  a.needs.sed = s.rng.range(0.55, 0.72); a.needs.hambre = s.rng.range(0.5, 0.7); a.needs.sueno = 0.6; a.needs.miedo = 0.5;
  a.stranded = s.tick; a.facing = Math.atan2(s.town.z - p.z, s.town.x - p.x);
  a.thought = gx(a, 'Tendido en la arena', 'Tendida en la arena');
  s.newcomer(a);
  const place = s.placeName(p.x, p.z);
  life.chapter(s, a, `llegó a la isla por el mar, ${gx(a, 'náufrago', 'náufraga')}, a ${place}`, 1, 'naufrago');
  s.castaways.push({ id: a.id, t: s.tick, place, met: new Set(), ignored: [], rescuer: 0, rare });
  s.wrecks.push({ x: p.x, z: p.z, t: s.tick, seed: s.rng.int(1, 1e6) });
  s.log(`El mar deja restos de un naufragio en ${place}`, 'neutral');
  s.emit('naufrago', p.x, p.z, 'Un náufrago', a.id);
}

function watchCastaway(s: Sim, c: Castaway) {
  const a = s.byId(c.id);
  if (!a || !a.alive || !a.stranded || a.escort) return;
  if (c.rescuer) {                       // quien iba a ayudarlo, ¿sigue en eso?
    const r = s.byId(c.rescuer);
    if (!r || !r.alive || !r.duties.some(d => (d.kind === 'socorro' && d.who === a.id) || (d.kind === 'avisar' && d.ref === a.id))) c.rescuer = 0;
    else return;
  }
  const R = isNight(s.tick) ? 7 : 24;
  for (const p of s.agentsNear(a.x, a.z, R, a.id)) {
    if (c.met.has(p.id) || noThink(p) || p.carrying || ageYears(p) < 8 || asleep(p)) continue;
    c.met.add(p.id);
    meetCastaway(s, c, a, p);
    if (c.rescuer || !a.stranded) break;
  }
}

/** El que pasa decide: lo carga hasta su casa, va a buscar ayuda, le da de beber y sigue, o le roba. */
function meetCastaway(s: Sim, c: Castaway, a: Agent, p: Agent) {
  let d = p, kid: Agent | null = null;
  if (ageYears(p) < 15) {                // un chico corre a avisar a su casa
    const par = [p.parents[1], p.parents[0]].map(id => s.byId(id ?? 0)).find((x): x is Agent => !!x && x.alive && isAdult(x) && !noThink(x));
    if (!par) return;
    kid = p; d = par;
    remember(p, s.tick, `Vi a ${persona(a)} tirad${o_(a)} en la playa y corrí a avisar a casa`, 0.7, a.id);
  }
  const strong = armStrength(d) >= 0.45 && ageYears(d) <= 62 && d.body.parts['pierna izq'] + d.body.parts['pierna der'] > 1.2;
  const hosting = s.agents.some(x => x.alive && x.guestOf === d.id);
  const sc = d.traits.empatia * 1.35 + d.traits.valor * 0.25 + (d.home ? 0.15 : -0.3) - d.traits.codicia * 0.45
    - (d.needs.hambre > 0.65 || d.needs.sed > 0.7 ? 0.4 : 0) - (hosting ? 0.7 : 0) + (kid ? 0.25 : 0) + s.rng.range(-0.25, 0.25);
  if (sc > 0.72) {
    if (strong && d.home) {
      c.rescuer = d.id;
      addDuty(s, d, 'socorro', a.id, 0, a.x, a.z, 24, 1.85);
      remember(d, s.tick, kid ? `${kid.name} vino corriendo: había ${persona(a)} tirad${o_(a)} en la playa. Fui a buscar${lo(a)}` : `Encontré a ${persona(a)} tirad${o_(a)} en la playa, medio muert${o_(a)}`, 0.7, a.id);
      s.log(kid ? `${kid.name} encuentra a ${naufrago(a)} en ${c.place} y corre a avisarle a ${d.name}, que va a buscar${lo(a)}`
        : `${d.name} encuentra a ${naufrago(a)} tendid${o_(a)} en ${c.place} y se ${lo(a)} carga al hombro`, 'social');
    } else {
      if (!kid) refresh(s, d, a);
      const h = helperFor(s, d);
      if (h) { c.rescuer = d.id; addDuty(s, d, 'avisar', h.id, a.id, h.x, h.z, 12, 1.6); }
      remember(d, s.tick, `Encontré a ${persona(a)} tirad${o_(a)} en la playa y no pude cargar${lo(a)}`, 0.6, a.id);
      s.log(`${d.name} encuentra a ${naufrago(a)} en ${c.place}; ${h ? `no puede cargar${lo(a)} y va a buscar a ${h.name}` : `le da de beber, pero no puede cargar${lo(a)}`}`, 'social');
    }
    return;
  }
  if (!kid && d.traits.codicia > 0.62 && d.traits.empatia < 0.42 && a.coins > 0) {
    const seen = s.agentsNear(a.x, a.z, 20, d.id).filter(w => w.id !== a.id && ageYears(w) >= 12 && !noThink(w));
    if (!seen.length || d.traits.codicia > 0.85) { robCastaway(s, c, a, d, seen); return; }
  }
  if (sc > 0.42 && !kid) refresh(s, d, a);
  c.ignored.push(d.id);
  remember(d, s.tick, kid ? `${kid.name} me contó que había ${persona(a)} tirad${o_(a)} en la playa; no fui` : `Vi a ${persona(a)} tirad${o_(a)} en la playa y seguí de largo`, 0.35, a.id);
  if (c.ignored.length === 1) s.log(`${d.name} ve a ${naufrago(a)} en ${c.place} y sigue de largo${sc > 0.42 && !kid ? '; le deja agua' : ''}`, 'social');
}
/** Le da de beber y algo de comer: no lo salva, pero le da tiempo. */
function refresh(s: Sim, p: Agent, a: Agent) {
  a.needs.sed = Math.min(a.needs.sed, 0.15);
  const f = FOOD.find(i => (p.inv[i] ?? 0) > 0);
  if (f) { add(p.inv, f, -1); a.needs.hambre = clamp(a.needs.hambre - ITEMS[f].food, 0, 1); }
  nudge(a, p.id, { aff: 0.25, trust: 0.15, debt: 3 });
  remember(a, s.tick, `${p.name} me dio de beber cuando estaba tirad${o_(a)} en la playa`, 0.8, p.id);
}
/** A quién ir a buscar para cargarlo: alguien fuerte, con casa, que le tenga confianza. */
function helperFor(s: Sim, p: Agent): Agent | null {
  let best: Agent | null = null, bs = -Infinity;
  for (const b of s.agents) {
    if (!b.alive || b.id === p.id || !isAdult(b) || !b.home || noThink(b) || b.carrying || ageYears(b) > 60 || armStrength(b) < 0.5) continue;
    const d = s.world.travel(p.x, p.z, b.x, b.z);
    if (d > 90) continue;
    const o = opinion(p, b.id);
    const sc = o.aff + o.trust * 0.5 + (kinOf(p, b) ? 0.6 : 0) - d * 0.01;
    if (sc > bs) { bs = sc; best = b; }
  }
  return best;
}
function robCastaway(s: Sim, c: Castaway, a: Agent, p: Agent, seen: Agent[]) {
  const n = a.coins; a.coins = 0; p.coins += n;
  p.crimes++; p.lastCrime = s.tick; s.counters.thefts++;
  c.ignored.push(p.id);
  remember(p, s.tick, `Le saqué la bolsa a ${naufrago(a)} que estaba tirad${o_(a)} en la playa: ${n} monedas`, 0.6, a.id, true);
  nudge(a, p.id, { aff: -0.8, trust: -0.9 });
  remember(a, s.tick, `Mientras estaba tirad${o_(a)} en la playa, ${p.name} me robó la bolsa`, 0.95, p.id);
  feel(a, 'enojo', 0.6, `${p.name} le robó en la playa`, p.id);
  a.grudge = p.id;
  for (const w of seen) { nudge(w, p.id, { aff: -0.35, trust: -0.4 }); remember(w, s.tick, `Vi a ${p.name} robarle a ${naufrago(a)} en la playa`, 0.85, p.id); }
  s.log(seen.length ? `${p.name} le roba la bolsa a ${naufrago(a)} tirad${o_(a)} en ${c.place}, y ${seen[0].name} lo ve`
    : `Alguien le saca la bolsa a ${naufrago(a)} tirad${o_(a)} en ${c.place}`, 'bad');
}
/** Levantarlo de la arena: desde ahora va en brazos. */
export function pickUp(s: Sim, p: Agent, a: Agent) {
  a.escort = p.id; p.carrying = a.id;
  a.thought = `En brazos de ${p.name}`;
  remember(a, s.tick, `${p.name} me levantó de la arena y me cargó`, 0.9, p.id);
}
/** Acostarlo en casa: queda de huésped hasta que se reponga, y la familia lo atiende. */
export function shelter(s: Sim, p: Agent, a: Agent) {
  const home = s.structById(p.home);
  a.escort = 0; p.carrying = 0; a.stranded = 0;
  a.guestOf = p.id; a.home = p.home;
  if (home) { a.x = home.x; a.z = home.z; a.y = home.y; }
  a.trail.length = 0; a.plan = null; a.thought = 'En cama, se repone';
  nudge(a, p.id, { aff: 0.6, trust: 0.5, debt: 20 }); nudge(p, a.id, { aff: 0.2, trust: 0.05 });
  remember(a, s.tick, `${p.name} me encontró tirad${o_(a)} en la playa y me llevó a su casa`, 1, p.id);
  remember(p, s.tick, `Traje a casa a ${a.name}, ${naufrago(a)}: ${lo(a)} cuido hasta que se reponga`, 0.8, a.id);
  dropDuty(p, 'socorro', a.id);
  for (const k of household(s, p)) {
    if (k === a || !isAdult(k)) continue;
    if (k !== p) remember(k, s.tick, `${p.name} trajo a casa a ${a.name}, ${naufrago(a)}`, 0.5, a.id);
    addDuty(s, k, 'atender', a.id, 0, home?.x ?? p.x, home?.z ?? p.z, 24 * 40, 1);
  }
  const c = s.castaways.find(x => x.id === a.id); if (c) c.rescuer = p.id;
  s.log(`${p.name} acuesta en su casa ${gx(a, 'al náufrago', 'a la náufraga')}: se llama ${a.name} ${a.house} y viene de más allá del mar`, 'good');
  cs.grateful(s, a, p.id, `${p.name} ${lo(a)} rescató de la playa`, 0.7);
  life.chapter(s, a, `${p.name} ${lo(a)} encontró tirad${o_(a)} en la playa y ${lo(a)} llevó a su casa`, 0.9, 'rescatado');
  life.chapter(s, p, `encontró a ${a.name} tirad${o_(a)} en la playa y ${lo(a)} llevó a su casa`, 0.75, 'rescate');
  life.shape(s, a, 'empatia', 0.06, `desde que ${p.name} ${lo(a)} salvó`, false, `desde que ${p.name} me salvó`);
  cs.proud(s, p, `salvó a ${naufrago(a)}`, 0.3, `Traje a casa a ${a.name}. Si no pasaba yo, quién sabe.`);
  const n = nw.report(s, 'rescate', p.id, a.id, `${p.name} encontró a ${naufrago(a, true)} tirad${o_(a)} en la playa y ${lo(a)} llevó a su casa`, 0.55);
  nw.tellKin(s, n, p);
}
/** Darle de comer y de beber al que está en cama (y el remedio, si se lo consiguieron). */
export function tend(s: Sim, p: Agent, g: Agent) {
  if (!g.alive || !g.guestOf) return;
  g.needs.sed = 0.05;
  if ((p.inv.remedio ?? 0) > 0 && g.body.injuries.some(i => !i.treated && i.severity > 0.2)) {
    add(p.inv, 'remedio', -1);
    for (const inj of g.body.injuries) { inj.severity = clamp(inj.severity - 0.42, 0, 1); inj.treated = true; }
    g.body.injuries = g.body.injuries.filter(i => i.severity > 0.03);
    g.health = clamp(g.health + 0.12, 0, 1);
    nudge(g, p.id, { aff: 0.12, debt: 4 });
    remember(g, s.tick, `${p.name} me consiguió un remedio`, 0.7, p.id);
    s.counters.healed++;
  }
  for (const it of FOOD) while (g.needs.hambre > 0.2 && (p.inv[it] ?? 0) > 0) { add(p.inv, it, -1); g.needs.hambre = clamp(g.needs.hambre - ITEMS[it].food, 0, 1); }
  nudge(g, p.id, { aff: 0.03, debt: 1 });
}
/** En la casa se ocupan del que está en cama: de la despensa, del agua de la tinaja, de lo que traen. */
function tendGuests(s: Sim) {
  for (const g of s.agents) {
    if (!g.alive || !g.guestOf) continue;
    const host = s.byId(g.guestOf);
    if (!host || !host.alive) { g.guestOf = 0; continue; }
    const home = s.structById(g.home);
    if (!home) continue;
    if (g.needs.hambre > 0.45) for (const it of FOOD) while (g.needs.hambre > 0.2 && (home.stock[it] ?? 0) > 0) {
      add(home.stock, it, -1); g.needs.hambre = clamp(g.needs.hambre - ITEMS[it].food, 0, 1);
    }
    const near = s.agentsNear(home.x, home.z, 6, g.id).filter(x => x.home === g.home && ageYears(x) >= 8 && !noThink(x));
    if (near.length && g.needs.sed > 0.35) g.needs.sed = 0.05;
    if (g.needs.hambre > 0.45) for (const x of near) if (foodOf(x) > 1) { tend(s, x, g); break; }
  }
}
/** Llamar a alguien: para cargar al náufrago, o para salir a buscar al que se perdió. */
export function tell(s: Sim, a: Agent, b: Agent, refId: number) {
  const r = s.byId(refId);
  b.holdUntil = Math.max(b.holdUntil, s.tick + 2);
  if (!r || !r.alive) { dropDuty(a, 'avisar', b.id); return; }
  const o = opinion(b, a.id);
  if (r.lost) {
    const L = s.lost.find(x => x.id === r.id);
    const d = a.duties.find(x => x.kind === 'buscar' && x.who === r.id);
    if (d) d.stage++;
    if (!L || r.escort) return;
    L.asked.push(b.id);
    const will = b.traits.empatia * 1.1 + o.aff * 0.8 + o.trust * 0.4 + opinion(b, r.id).aff * 0.5 - (b.needs.sueno > 0.8 ? 0.4 : 0)
      - b.traits.codicia * 0.2 + s.rng.range(-0.2, 0.2);
    if (will > 0.55) {
      const home = s.structById(L.home);
      addDuty(s, b, 'buscar', r.id, 0, home?.x ?? a.x, home?.z ?? a.z, 30, 1.35, 0, s.rng.range(0, Math.PI * 2));
      L.helpers.push(b.id);
      nudge(a, b.id, { aff: 0.06 });
      remember(b, s.tick, `${a.name} me pidió ayuda para buscar a ${r.name}, que se perdió`, 0.6, a.id);
      s.log(`${b.name} sale a ayudar a ${a.name} a buscar a ${r.name}`, 'social');
    } else {
      nudge(a, b.id, { aff: -0.15, trust: -0.1 });
      remember(a, s.tick, `${b.name} no quiso ayudarme a buscar a ${r.name}`, 0.7, b.id);
    }
    return;
  }
  dropDuty(a, 'avisar', b.id);
  if (!r.stranded || r.escort) return;
  const c = s.castaways.find(x => x.id === r.id);
  const will = b.traits.empatia * 1.2 + o.aff * 0.6 + o.trust * 0.3 - b.traits.codicia * 0.3 + s.rng.range(-0.2, 0.2);
  if (will > 0.6 && b.home && armStrength(b) >= 0.45) {
    if (c) c.rescuer = b.id;
    addDuty(s, b, 'socorro', r.id, 0, r.x, r.z, 24, 1.85);
    remember(b, s.tick, `${a.name} me avisó que había ${persona(r)} tirad${o_(r)} en la playa: fui a buscar${lo(r)}`, 0.6, a.id);
    s.log(`${a.name} le avisa a ${b.name} de ${naufrago(r, true)}; ${b.name} va a buscar${lo(r)}`, 'social');
  } else {
    if (c) c.rescuer = 0;
    nudge(a, b.id, { aff: -0.12 });
    remember(a, s.tick, `Le pedí a ${b.name} que me ayudara con ${naufrago(r, true)} y no quiso`, 0.6, b.id);
    s.log(`${b.name} no quiere saber nada de ${naufrago(r, true)} que encontró ${a.name}`, 'bad');
  }
}

// ------------------------------------------------------- perderse en el camino
function maybeGetLost(s: Sim) {
  if (s.lost.length >= 2) return;
  for (const a of s.agents) {
    if (!a.alive || !a.home || noThink(a) || a.trip || a.carrying || a.duties.length || a.id === s.ctrl) continue;
    const y = ageYears(a);
    const kid = y >= 6 && y < 12, old = y >= 68;
    if (!kid && !old) continue;
    const op = a.plan?.steps[a.plan.i]?.op;
    if (op === 'estudiar' || op === 'dormir' || op === 'reunirse') continue;
    // después de un susto, en casa lo vigilan más (y el viejo ya no sale solo tan lejos)
    const scared = s.tick - (s.lastLost.get(a.id) ?? -1e9) < TICKS_PER_DAY * DAYS_PER_YEAR * 2 ? 0.15 : 1;
    if (!s.rng.chance((kid ? 0.0009 * (0.4 + a.traits.curiosidad) : 0.0003 * (1 + (y - 68) / 8)) * scared)) continue;
    const home = s.structById(a.home); if (!home) continue;
    const comp = s.world.compAt(home.x, home.z);
    for (let t = 0; t < 24; t++) {
      const ang = s.rng.range(0, Math.PI * 2), r = kid ? s.rng.range(38, 72) : s.rng.range(30, 55);
      const x = a.x + Math.cos(ang) * r, z = a.z + Math.sin(ang) * r;
      if (!s.world.walkable(x, z) || s.world.compAt(x, z) !== comp || dist(x, z, home.x, home.z) < 30 || s.agentsNear(x, z, 16).length) continue;
      startLost(s, a, kid ? 'chico' : 'anciano', x, z, kid ? s.rng.pick(LURES) : 'desorientado');
      return;
    }
  }
}
/** En el monte, lejos del pueblo, un mal paso: tobillo torcido y nadie cerca. */
function maybeSprain(s: Sim) {
  if (s.lost.length >= 2) return;
  for (const a of s.agents) {
    if (!a.alive || a.moving < 0.5 || a.trail.length < 4 || !isAdult(a) || ageYears(a) > 70 || noThink(a) || a.trip || a.carrying || !a.home || a.id === s.ctrl) continue;
    const careful = s.tick - (s.lastLost.get(a.id) ?? -1e9) < TICKS_PER_DAY * DAYS_PER_YEAR * 2 ? 0.3 : 1;   // ya se torció una vez: pisa con cuidado
    if (!s.rng.chance(0.000025 * careful)) continue;
    if (dist(a.x, a.z, s.town.x, s.town.z) < 45) continue;
    if (s.world.slopeAt(a.x, a.z) < 0.2 && s.world.heightAt(a.x, a.z) < 6 && !s.rng.chance(0.3)) continue;
    injure(a, 'golpe', s.rng.chance(0.5) ? 'pierna izq' : 'pierna der', s.rng.range(0.38, 0.55), s.day);
    startLost(s, a, 'tobillo', a.x, a.z, 'se torció el tobillo');
    return;
  }
}
function startLost(s: Sim, a: Agent, kind: LostKind, x: number, z: number, lure: string) {
  const L: Lost = { id: a.id, kind, t: s.tick, x, z, place: s.placeName(x, z), lure, home: a.home, noticed: 0, asked: [], helpers: [], returning: false, scared: kind === 'tobillo' };
  s.lost.push(L);
  s.lastLost.set(a.id, s.tick);
  a.lost = s.tick; a.path = null; a.stuck = 0; a.opTimer = 0;
  if (kind === 'tobillo') {
    a.plan = { goal: 'perdido', steps: [S('esperar', 'pedir auxilio, con el tobillo torcido', 0, 9999)], i: 0, urg: 9 };
    remember(a, s.tick, `Me torcí el tobillo en ${L.place} y no puedo caminar`, 0.8);
    s.log(`${a.name} se tuerce el tobillo en ${L.place}, lejos de todo`, 'bad');
  } else {
    a.plan = { goal: 'perdido', steps: [S('ir', kind === 'chico' ? `irse ${lure}` : 'caminar sin saber adónde', 0, 0, '', x, z),
      S('esperar', kind === 'chico' ? 'perdido, llora' : 'no reconoce el camino', 0, 9999)], i: 0, urg: 9 };
  }
}
function endLost(s: Sim, L: Lost) { s.lost = s.lost.filter(x => x !== L); }

function watchLost(s: Sim, L: Lost) {
  const a = s.byId(L.id);
  if (!a || !a.alive || !a.lost) { endLost(s, L); return; }
  if (a.escort) return;
  const h = hourOf(s.tick), night = isNight(s.tick);
  if (!L.scared && !L.returning && dist(a.x, a.z, L.x, L.z) < 3.5) {
    L.scared = true;
    remember(a, s.tick, L.kind === 'chico' ? `Me perdí ${L.lure}, en ${L.place}` : `Me perdí en ${L.place}: no reconocía el camino`, 0.9);
  }
  if (L.scared && !L.returning) {
    a.needs.miedo = Math.max(a.needs.miedo, L.kind === 'chico' ? 0.9 : 0.6);
    a.thought = L.kind === 'tobillo' ? 'Pide auxilio' : night ? 'Tiembla en la oscuridad' : L.kind === 'chico' ? 'Llora, perdido' : 'No reconoce el camino';
    if (night && s.rng.chance(0.003)) injure(a, 'fiebre', 'torso', 0.18, s.day);        // el frío de la noche al raso
  }
  const late = L.kind === 'tobillo' ? h >= 20.5 || h < 5 : s.tick - L.t >= (L.kind === 'chico' ? 10 : 12) || h >= 19;
  if (!L.noticed && late) notice(s, L, a);
  // ¿alguien lo ve, o lo oye? su perro ladra; el perro de quien lo busca le sigue el rastro
  const own = dogOf(s, a);
  const barking = !!own && dist(own.x, own.z, a.x, a.z) < 6;
  const R = (night ? 6 : 11) + (barking ? 6 : 0) + (L.kind === 'tobillo' ? 3 : 0);
  for (const p of s.agentsNear(a.x, a.z, R + 8, a.id)) {
    if (noThink(p) || ageYears(p) < 13 || p.carrying || asleep(p)) continue;
    const dg = dogOf(s, p);
    const sniff = !!dg && dist(dg.x, dg.z, p.x, p.z) < 7 && p.duties.some(d => d.kind === 'buscar' && d.who === a.id);
    if (dist(p.x, p.z, a.x, a.z) > R + (sniff ? 8 : 0)) continue;
    found(s, L, a, p, sniff ? dg!.name : '', !sniff && barking ? own!.name : '');
    return;
  }
  // al otro día, de día, encuentra solo el camino (o vuelve rengueando)
  if (!L.returning && s.tick - L.t > TICKS_PER_DAY * 0.8 && h >= 8 && h <= 16) {
    const home = s.structById(L.home);
    if (!home) { a.lost = 0; a.plan = null; endLost(s, L); return; }
    L.returning = true;
    a.plan = { goal: 'perdido', steps: [S('ir', L.kind === 'tobillo' ? 'volver rengueando a casa' : 'buscar el camino a casa', home.id, 0, '', home.x, home.z),
      S('esperar', 'llegar a casa', 0, 9999)], i: 0, urg: 9 };
    a.opTimer = 0; a.path = null; a.stuck = 0;
  }
  if (L.returning) { const home = s.structById(L.home); if (home && dist(a.x, a.z, home.x, home.z) < 4.5) reunite(s, a, null); }
}
/** En casa se dan cuenta: los padres (o la pareja, los hijos) salen a buscarlo; uno va primero a pedir ayuda. */
function notice(s: Sim, L: Lost, a: Agent) {
  L.noticed = s.tick;
  const home = s.structById(L.home);
  if (!home) return;
  const able = (p: Agent | undefined): p is Agent => !!p && p.alive && p.id !== a.id && isAdult(p) && !noThink(p) && !(p.trip && p.trip.stage !== 'prep') && ageYears(p) < 78;
  let fam: Agent[] = L.kind === 'chico' ? a.parents.map(id => s.byId(id)).filter(able)
    : [s.byId(a.partner), ...a.children.map(c => s.byId(c))].filter(able).slice(0, 3);
  if (!fam.length) { const ow = s.byId(home.owner); if (able(ow)) fam = [ow]; }
  if (!fam.length) fam = s.agentsNear(home.x, home.z, 40).filter(b => able(b) && (b.op.get(a.id)?.aff ?? 0) > 0.3).slice(0, 1);
  if (!fam.length) return;
  const hint = Math.atan2(a.z - home.z, a.x - home.x);       // lo vieron irse para ese lado
  fam.forEach((p, i) => {
    const ang = i === 0 ? hint + s.rng.range(-0.9, 0.9) : hint + s.rng.range(Math.PI * 0.5, Math.PI * 1.5);
    const ask = i === fam.length - 1 ? (fam.length > 1 ? -2 : -1) : 0;
    addDuty(s, p, 'buscar', a.id, 0, home.x, home.z, 30, L.kind === 'chico' ? 2.4 : 2.1, ask, ang);
    remember(p, s.tick, `${a.name} no volvió a casa`, 0.9, a.id);
    feel(p, 'inquietud', 0.8, `${a.name} no volvió a casa`, a.id);
  });
  const nl = nw.report(s, 'perdido', a.id, 0, `${a.name} no volvió a casa`, 0.7, { ids: fam.map(p => p.id) });
  nw.tellKin(s, nl, a, fam[0].id); nw.witness(s, nl, home.x, home.z, 25, a.id);
  const who = fam.map(p => p.name).join(' y ');
  s.log(L.kind === 'chico' ? `${a.name}, de ${Math.floor(ageYears(a))} años, no vuelve a casa: ${who} ${fam.length > 1 ? 'salen' : 'sale'} a buscar${lo(a)}`
    : `${a.name} no vuelve a casa${isNight(s.tick) ? ' esta noche' : ''}: ${who} ${fam.length > 1 ? 'salen' : 'sale'} a buscar${lo(a)}`, 'bad');
}
/** A quién pedirle ayuda para buscar: alguien de confianza, cerca, que no esté ocupado en algo así. */
export function searchHelper(s: Sim, a: Agent, lostId: number): Agent | null {
  const L = s.lost.find(x => x.id === lostId);
  if (!L) return null;
  let best: Agent | null = null, bs = 0.2;
  for (const b of s.agents) {
    if (!b.alive || b === a || b.id === lostId || !isAdult(b) || noThink(b) || L.asked.includes(b.id) || b.duties.some(d => d.kind === 'buscar' && d.who === lostId)) continue;
    const d = s.world.travel(a.x, a.z, b.x, b.z);
    if (d > 60) continue;
    const o = opinion(a, b.id);
    const sc = o.aff + o.trust * 0.5 + (kinOf(a, b) ? 0.5 : 0) - d * 0.006;
    if (sc > bs) { bs = sc; best = b; }
  }
  return best;
}
function found(s: Sim, L: Lost, a: Agent, p: Agent, sniff: string, bark: string) {
  const fam = kinOf(a, p);
  a.escort = p.id; a.plan = null; a.needs.miedo = 0.3;
  if (L.kind === 'tobillo') p.carrying = a.id;                    // apoyado en el hombro: se anda despacio
  dropDuty(p, 'buscar', a.id);
  addDuty(s, p, 'llevar', a.id, 0, a.x, a.z, 24, 2.6);
  nudge(a, p.id, { aff: 0.4, trust: 0.35, debt: 8 });
  remember(a, s.tick, `${p.name} me encontró cuando estaba perdid${o_(a)} en ${L.place}`, 1, p.id);
  if (!fam) remember(p, s.tick, `Encontré a ${a.name}, que estaba perdid${o_(a)} en ${L.place}`, 0.7, a.id);
  const how = L.kind === 'chico' ? `${lo(a)} lleva de la mano a su casa` : L.kind === 'anciano' ? `${lo(a)} acompaña del brazo hasta su casa`
    : `${lo(a)} ayuda a volver, apoyad${o_(a)} en su hombro`;
  let text: string;
  if (sniff) text = `${sniff} le sigue el rastro a ${a.name} en ${L.place}: ${p.name} ${lo(a)} encuentra y ${how}`;
  else if (bark) text = `${p.name} oye ladrar a ${bark} y encuentra a ${a.name} en ${L.place}; ${how}`;
  else if (fam && L.kind === 'chico') text = `${p.name} encuentra a ${a.name} en ${L.place}, llorando, y ${lo(a)} abraza`;
  else if (!L.noticed) text = L.kind === 'chico' ? `${p.name} se cruza con ${a.name}, que se había alejado demasiado, y ${lo(a)} lleva de vuelta a su casa`
    : L.kind === 'anciano' ? `${p.name} encuentra a ${a.name} desorientad${o_(a)} en ${L.place} y ${how}`
      : `${p.name} encuentra a ${a.name} con el tobillo torcido en ${L.place} y ${how}`;
  else text = L.kind === 'tobillo' ? `${p.name} encuentra a ${a.name}, que no podía caminar, en ${L.place}, y ${how}`
    : `${p.name} encuentra a ${a.name}, que estaba perdid${o_(a)} en ${L.place}, y ${how}`;
  s.log(text, 'good');
  cs.grateful(s, a, p.id, `${p.name} ${lo(a)} encontró`, 0.5);
  life.chapter(s, a, `se perdió en ${L.place} y ${p.name} ${lo(a)} encontró`, 0.8, 'perdido');
  life.addPlace(s, a, a.x, a.z, L.kind === 'tobillo' ? 'me torcí el tobillo y no podía volver' : 'me perdí', -0.6);
  if (!fam) {
    life.chapter(s, p, `encontró a ${a.name} cuando se perdió`, 0.7, 'rescate');
    life.addPlace(s, p, a.x, a.z, `encontré a ${a.name} cuando se perdió`, 0.5);
    life.shape(s, a, 'empatia', 0.03, `desde que ${p.name} ${lo(a)} encontró`, false, `desde que ${p.name} me encontró`);
    cs.proud(s, p, `encontró a ${a.name}`, 0.3, `Encontré a ${a.name}. Menos mal que pasé por ahí.`);
    nw.report(s, 'rescate', p.id, a.id, `${p.name} encontró a ${a.name}, que estaba perdid${o_(a)} en ${L.place}`, 0.55);
  }
}
/** Llega a casa: la familia agradece a quien lo trajo, y a los que ayudaron a buscar. */
export function reunite(s: Sim, a: Agent, p: Agent | null) {
  const L = s.lost.find(x => x.id === a.id);
  a.escort = 0; a.lost = 0; a.plan = null; a.path = null; a.needs.miedo = Math.min(a.needs.miedo, 0.25);
  if (p) { if (p.carrying === a.id) p.carrying = 0; dropDuty(p, 'llevar', a.id); }
  const kin = s.agents.filter(x => x.alive && x !== a && kinOf(a, x));
  for (const k of kin) {
    if (L?.noticed) { k.emo.inquietud = Math.max(0, k.emo.inquietud - 0.6); feel(k, 'alegria', 0.45, `volvió ${a.name}`, a.id); }
    if (p && p !== k) {
      nudge(k, p.id, { aff: 0.4, trust: 0.3, debt: 10 }); remember(k, s.tick, `${p.name} encontró a ${a.name} cuando se perdió`, 0.9, p.id);
      cs.grateful(s, k, p.id, `${p.name} encontró a ${a.name}`, 0.6);
      const n = s.news.find(x => x.kind === 'rescate' && x.who2 === a.id && s.tick - x.t < TICKS_PER_DAY);
      if (n) k.heard.set(n.id, 0);
      think(k, s, `${p.name} trajo a ${a.name} de vuelta. No sé cómo agradecérselo.`);
    }
    for (const hid of L?.helpers ?? []) {
      const hh = s.byId(hid);
      if (hh && hh !== p && hh !== k) { nudge(k, hid, { aff: 0.12, trust: 0.08 }); remember(k, s.tick, `${hh.name} ayudó a buscar a ${a.name}`, 0.55, hid); }
    }
  }
  for (const x of s.agents) if (x.alive && x.duties.length) dropDuty(x, 'buscar', a.id);
  if (!p) {
    remember(a, s.tick, L?.kind === 'tobillo' ? 'Volví a casa rengueando, después de una noche tirado en el monte' : 'Volví solo a casa después de pasar la noche perdido', 0.9);
    s.log(`${a.name} vuelve ${L?.kind === 'tobillo' ? 'rengueando' : `sol${o_(a)}`} a su casa después de pasar la noche perdid${o_(a)} en ${L?.place ?? 'el monte'}`, 'good');
  } else if (L?.noticed && !kin.includes(p)) {
    const home = s.structById(a.home);
    const there = home ? kin.filter(k => k.home === a.home && dist(k.x, k.z, home.x, home.z) < 12) : [];
    if (there.length) s.log(`${there.map(k => k.name).join(' y ')} ${there.length > 1 ? 'reciben' : 'recibe'} a ${a.name} en la puerta; no saben cómo agradecerle a ${p.name}`, 'good');
  }
  if (L) endLost(s, L);
}

// ------------------------------------------------------------------ la bolsa
function purses(s: Sim) {
  if (s.purses.filter(p => !p.gone && !p.heldBy).length < 3) {
    for (const a of s.agents) {
      if (!a.alive || a.coins < 12 || a.moving < 0.5 || a.trail.length < 4 || !isAdult(a) || noThink(a)) continue;
      if (!s.rng.chance(0.00004)) continue;
      const n = Math.max(5, Math.min(Math.round(a.coins * s.rng.range(0.3, 0.7)), s.rng.int(10, 48)));
      a.coins -= n;
      const i = 2 * s.rng.int(0, a.trail.length / 2 - 1);
      s.purses.push({ id: EID++, x: a.trail[i], z: a.trail[i + 1], owner: a.id, coins: n, t: s.tick, noticeAt: s.tick + s.rng.int(4, 24), noticed: false, heldBy: 0, gone: false });
      break;
    }
  }
  for (const p of s.purses) {
    if (p.gone) continue;
    const o = s.byId(p.owner);
    if (!p.noticed && s.tick >= p.noticeAt && o && o.alive) {
      p.noticed = true;
      remember(o, s.tick, `Perdí mi bolsa con ${p.coins} monedas`, 0.75);
      feel(o, 'inquietud', 0.3, 'perdió la bolsa');
      addDuty(s, o, 'bolsa', 0, p.id, p.x + s.rng.range(-8, 8), p.z + s.rng.range(-8, 8), 16, 1.0);   // se acuerda más o menos por dónde
      s.log(`${o.name} se da cuenta de que perdió su bolsa: ${p.coins} monedas`, 'bad');
    }
    if (p.heldBy || s.tick % 2) continue;
    for (const f of s.agentsNear(p.x, p.z, 3.2)) {
      if (noThink(f) || ageYears(f) < 12) continue;
      if (f.id === p.owner) recover(s, p, f); else findPurse(s, p, f);
      break;
    }
  }
}
export function recover(s: Sim, p: Purse, o: Agent) {
  o.coins += p.coins; p.gone = true;
  dropDuty(o, 'bolsa');
  if (p.noticed) { remember(o, s.tick, 'Encontré la bolsa que se me había caído', 0.4); s.log(`${o.name} encuentra su bolsa tirada en el camino`, 'neutral'); }
}
/** El que la encuentra: se la devuelve al dueño, o se la queda (si nadie lo vio). */
function findPurse(s: Sim, p: Purse, f: Agent) {
  const o = s.byId(p.owner);
  if (!o || !o.alive) { f.coins += p.coins; p.gone = true; remember(f, s.tick, `Encontré una bolsa con ${p.coins} monedas en el camino`, 0.5); return; }
  const op = opinion(f, o.id);
  const seen = s.agentsNear(f.x, f.z, 14, f.id).filter(w => w.id !== o.id && ageYears(w) >= 12 && !noThink(w));
  const h = f.traits.empatia * 0.9 + (1 - f.traits.codicia) * 0.9 + op.aff * 0.7 + op.trust * 0.3 - (f.coins < 5 ? 0.35 : 0)
    - (f.needs.hambre > 0.6 ? 0.25 : 0) + (seen.length ? 0.35 : 0) - Math.min(0.4, f.crimes * 0.15) + (f.role === 'guardia' ? 0.3 : 0)
    - (p.coins > 30 ? 0.15 : 0) + s.rng.range(-0.25, 0.25);
  if (h > 1.05) {
    p.heldBy = f.id;
    addDuty(s, f, 'devolver', o.id, p.id, o.x, o.z, 72, 0.85 + f.traits.empatia * 0.4);
    remember(f, s.tick, `Encontré la bolsa de ${o.name} en el camino: se la tengo que devolver`, 0.5, o.id);
    return;
  }
  keepPurse(s, f, p, o, seen);
}
function keepPurse(s: Sim, f: Agent, p: Purse, o: Agent, seen: Agent[]) {
  f.coins += p.coins; p.gone = true; p.heldBy = 0;
  remember(f, s.tick, `Me quedé con la bolsa que perdió ${o.name}: ${p.coins} monedas`, 0.6, o.id, true);
  cs.wrong(s, f, o.id, `se quedó con la bolsa de ${o.name}`, 'haberse quedado con su bolsa', 0.4, `Me quedé con la bolsa de ${o.name}. No está bien, ya sé.`);
  if (seen.length) cs.shame(s, f, `lo vieron quedarse con una bolsa ajena`, 0.45, 'Me vieron con la bolsa. Qué vergüenza.');
  let told = false;
  for (const w of seen) {
    nudge(w, f.id, { aff: -0.15, trust: -0.3 });
    remember(w, s.tick, `Vi a ${f.name} quedarse con la bolsa que perdió ${o.name}`, 0.7, f.id);
    if (!told && w !== o && opinion(w, o.id).aff > 0.2) {
      told = true;
      nudge(o, f.id, { aff: -0.4, trust: -0.5 });
      remember(o, s.tick, `${w.name} vio a ${f.name} quedarse con mi bolsa`, 0.85, f.id);
      feel(o, 'enojo', 0.45, `${f.name} se quedó con su bolsa`, f.id);
      addDuty(s, o, 'reclamar', f.id, p.id, f.x, f.z, 48, 0.7 + o.traits.agresion * 0.5 + o.traits.ambicion * 0.2);
      s.log(`${w.name} ve a ${f.name} quedarse con la bolsa que perdió ${o.name}, y se lo cuenta`, 'bad');
    }
  }
}
/** Se la devuelve entera; el dueño, si tiene corazón, le da algo de recompensa. */
export function giveBack(s: Sim, f: Agent, o: Agent, pid: number) {
  const p = s.purses.find(x => x.id === pid);
  dropDuty(f, 'devolver', o.id);
  if (!p || p.gone || p.heldBy !== f.id) return;
  o.coins += p.coins; p.gone = true; p.heldBy = 0;
  dropDuty(o, 'bolsa');
  const reward = o.traits.codicia < 0.7 ? Math.min(o.coins, Math.max(1, Math.round(p.coins * (0.08 + o.traits.empatia * 0.15)))) : 0;
  o.coins -= reward; f.coins += reward;
  nudge(o, f.id, { aff: 0.35, trust: 0.45, debt: 6 }); nudge(f, o.id, { aff: 0.08 });
  f.fame += 0.8;
  remember(o, s.tick, `${f.name} encontró mi bolsa y me la devolvió entera`, 0.9, f.id);
  feel(o, 'alegria', 0.3, `${f.name} le devolvió la bolsa`, f.id);
  remember(f, s.tick, `Le devolví la bolsa a ${o.name}${reward ? ` y me dio ${reward} de recompensa` : ''}`, 0.6, o.id);
  for (const w of s.agentsNear(f.x, f.z, 12, f.id)) if (w !== o) nudge(w, f.id, { aff: 0.04, trust: 0.06 });
  s.log(p.noticed ? `${f.name} le devuelve a ${o.name} la bolsa que había perdido, con las ${p.coins} monedas${reward ? `; ${o.name} le regala ${reward}` : ''}`
    : `${f.name} le devuelve a ${o.name} una bolsa con ${p.coins} monedas que se le había caído, y ${o.name} ni se había dado cuenta${reward ? `; le regala ${reward}` : ''}`, 'good');
}
/** El dueño, avisado, va a reclamarla: el otro la devuelve avergonzado, o lo niega. */
export function claim(s: Sim, o: Agent, t: Agent, pid: number) {
  dropDuty(o, 'reclamar', t.id);
  const p = s.purses.find(x => x.id === pid);
  const n = p ? p.coins : 5;
  const shame = t.traits.empatia * 0.8 + opinion(t, o.id).fear * 0.8 + opinion(t, o.id).aff * 0.3 - t.traits.codicia * 0.5 + s.rng.range(-0.2, 0.2);
  if (shame > 0.35 && t.coins >= n) {
    t.coins -= n; o.coins += n;
    nudge(o, t.id, { aff: 0.1 }); nudge(t, o.id, { fear: 0.05 });
    remember(o, s.tick, `${t.name} me devolvió la bolsa cuando se la reclamé`, 0.6, t.id);
    remember(t, s.tick, `${o.name} me reclamó la bolsa y se la devolví`, 0.6, o.id);
    s.log(`${o.name} le reclama la bolsa a ${t.name}, que se la devuelve avergonzad${o_(t)}`, 'social');
  } else {
    nudge(o, t.id, { aff: -0.3, trust: -0.3 });
    if (o.traits.agresion > 0.55) o.grudge = t.id;
    remember(o, s.tick, `${t.name} me negó en la cara que tuviera mi bolsa`, 0.8, t.id);
    s.log(`${o.name} le reclama la bolsa a ${t.name}; ${t.name} lo niega`, 'bad');
  }
}
/** Volver sobre sus pasos: si todavía está en el suelo, la encuentra. */
export function lookForPurse(s: Sim, o: Agent, pid: number): boolean {
  const p = s.purses.find(x => x.id === pid);
  if (p && !p.gone && !p.heldBy && dist(o.x, o.z, p.x, p.z) < 4.5) { recover(s, p, o); return true; }
  return false;
}
export function giveUpPurse(s: Sim, o: Agent, d: Duty) {
  o.duties = o.duties.filter(x => x !== d);
  const p = s.purses.find(x => x.id === d.ref);
  remember(o, s.tick, `No encontré mi bolsa: perdí ${p?.coins ?? 'unas'} monedas`, 0.6);
}

// ------------------------------------------------------- velorios y bodas
const atPlace = (s: Sim, st: { x: number; z: number; design: number } | undefined) => {
  const d = st ? s.designById(st.design) : undefined;
  return d ? SIZE_W[d.size] / 2 + 1.8 : 3.5;
};
// ------------------------------------------------------------ cómo se nombra cada reunión
/** «el velorio de Ana», «la boda de Ana y Leo», «la fiesta del desembarco». */
export function gatherName(g: Gathering): string {
  return g.kind === 'velorio' ? `el velorio de ${g.names[0]}` : g.kind === 'boda' ? `la boda de ${g.names[0]} y ${g.names[1]}` : 'la fiesta del desembarco';
}
/** Para el cartel del deber: «Velorio de Ana», «Boda de Ana y Leo», «Fiesta del desembarco». */
export function gatherTitle(g: Gathering): string { const t = gatherName(g).replace(/^(el|la) /, ''); return t.charAt(0).toUpperCase() + t.slice(1); }
/** Ir: «ir al velorio de Ana», «ir a su boda», «ir a la fiesta del desembarco». */
export function gatherGo(g: Gathering, a: Agent): string {
  if (g.kind === 'boda' && g.who.includes(a.id)) return 'ir a su boda';
  return `ir ${gatherName(g).replace(/^el /, 'al ').replace(/^la /, 'a la ')}`;
}
/** Estar: «acompañar a la familia de Ana», «casarse», «festejar con Ana y Leo», «festejar el desembarco». */
export function gatherBe(g: Gathering, a: Agent): string {
  if (g.kind === 'velorio') return `acompañar a la familia de ${g.names[0]}`;
  if (g.kind === 'boda') return g.who.includes(a.id) ? 'casarse' : `festejar con ${g.names[0]} y ${g.names[1]}`;
  return 'festejar el desembarco';
}

/** A quién se espera: la familia, los amigos (del muerto o de los novios, y también de los deudos), los vecinos. */
function invite(s: Sim, g: Gathering, focus: Agent[]) {
  const hosts = g.kind === 'velorio' ? g.hosts.map(id => s.byId(id)).filter((h): h is Agent => !!h && h.alive) : [];
  const small = s.living() < 45;
  for (const b of s.agents) {
    if (!b.alive || focus.includes(b) || ageYears(b) < 8 || b.stranded) continue;
    let e = 0;
    for (const f of focus) {
      if (kinOf(f, b)) { e = 1; break; }
      const aff = b.op.get(f.id)?.aff ?? 0;
      e = Math.max(e, aff > 0.5 ? 0.8 : aff > 0.3 ? 0.55 : 0);
    }
    // al velorio también se va a acompañar a los que quedan
    for (const h of hosts) if (h !== b) { const aff = b.op.get(h.id)?.aff ?? 0; e = Math.max(e, aff > 0.5 ? 0.7 : aff > 0.35 ? 0.5 : 0); }
    if (!e && (small || dist(b.x, b.z, g.x, g.z) < 35) && focus.some(f => (b.op.get(f.id)?.known ?? 0) > (small ? 0.04 : 0.12))) e = 0.35;
    if (e) g.expect.set(b.id, e);
  }
}
/** Dónde se para cada uno: alrededor de la casa, sin pisarse. */
export function spotAt(s: Sim, g: Gathering, a: Agent): { x: number; z: number } {
  const host = g.hosts.includes(a.id) || g.who.includes(a.id);
  for (let k = 0; k < 8; k++) {
    const ang = a.id * 2.39996 + k * 0.7, r = g.rad + (host ? 0.2 : 1.1) + (a.id % 3) * 0.7 + k * 0.3;
    const x = g.x + Math.cos(ang) * r, z = g.z + Math.sin(ang) * r;
    if (s.world.walkable(x, z)) return { x, z };
  }
  return { x: g.x, z: g.z };
}
/** El velorio: en su casa, unas horas después; si murió de noche, a la mañana. Al final, lo entierran. */
function scheduleWake(s: Sim, a: Agent) {
  const home = a.home ? s.structById(a.home) : undefined;
  const at = home && home.built ? home : undefined;
  const x = at ? at.x : s.town.x, z = at ? at.z : s.town.z;
  const day0 = s.tick - (s.tick % TICKS_PER_DAY);
  let start = s.tick + 8;
  const hs = hourOf(start);
  if (hs >= 19 || hs < 7) { start = day0 + 9 * 4; if (start <= s.tick + 4) start += TICKS_PER_DAY; }
  const fam = s.agents.filter(b => b.alive && b !== a && kinOf(a, b));
  const g: Gathering = {
    id: EID++, kind: 'velorio', x, z, rad: atPlace(s, at), place: at ? 'su casa' : 'la plaza',
    who: [a.id], names: [a.name], sex: a.sex, hosts: fam.filter(b => isAdult(b) && (b.home === a.home || b.id === a.partner || a.children.includes(b.id) || a.parents.includes(b.id))).map(b => b.id),
    mourners: fam.map(b => b.id), start, end: start + 16, open: false, done: false, expect: new Map(), came: new Map(), food: 0, gifts: 0, served: 0,
  };
  invite(s, g, [a]);
  if (!g.expect.size) { bury(s, g); s.log(`Entierran a ${a.name} en el cementerio; nadie ${lo(a)} vela`, 'neutral'); return; }
  s.gatherings.push(g);
  const n = s.news.find(x => x.kind === 'muerte' && x.who === a.id);
  const teller = g.hosts[0] ?? 0;
  for (const [id, e] of g.expect) {
    const b = s.byId(id)!;
    addDuty(s, b, 'reunion', a.id, g.id, x, z, (g.end - s.tick) / 4, g.hosts.includes(id) ? 2.0 : 0.75 + e * 1.1);
    if (n) nw.learn(s, b, n, teller);                            // a los que se invita, se les avisa
  }
}
/** Se juntan: en unos días, a la tarde, en el ayuntamiento si hay, o en su casa. */
export function onCouple(s: Sim, a: Agent, b: Agent, news?: nw.News) {
  if (s.gatherings.some(g => g.kind === 'boda' && !g.done && (g.who.includes(a.id) || g.who.includes(b.id)))) return;
  const hall = s.structs.find(st => st.built && st.kind === 'ayuntamiento');
  const home = s.structById(a.home) ?? s.structById(b.home);
  const at = hall ?? (home && home.built ? home : undefined);
  const x = at ? at.x : s.town.x, z = at ? at.z : s.town.z;
  // en unos días, a la tarde; nunca el mismo día que otra boda (todo el pueblo va a las dos)
  let start = s.tick - (s.tick % TICKS_PER_DAY) + TICKS_PER_DAY * s.rng.int(2, 5) + 17 * 4;
  for (let k = 0; k < 8 && s.gatherings.some(o => o.kind === 'boda' && !o.done && Math.abs(o.start - start) < TICKS_PER_DAY / 2); k++) start += TICKS_PER_DAY;
  const g: Gathering = {
    id: EID++, kind: 'boda', x, z, rad: atPlace(s, at), place: hall ? 'el ayuntamiento' : at ? 'su casa' : 'la plaza',
    who: [a.id, b.id], names: [a.name, b.name], sex: 'm', hosts: [a.id, b.id], mourners: [],
    start, end: start + 20, open: false, done: false, expect: new Map(), came: new Map(), food: 0, gifts: 0, served: 0,
  };
  invite(s, g, [a, b]);
  for (const [id, e] of g.expect) {
    const c = s.byId(id)!;
    addDuty(s, c, 'reunion', a.id, g.id, x, z, (g.end - s.tick) / 4, e >= 1 ? 1.6 : 0.7 + e * 1.0);
    if (news) nw.learn(s, c, news, a.id);                       // invitar es contarlo
  }
  for (const c of [a, b]) {
    addDuty(s, c, 'reunion', a.id, g.id, x, z, (g.end - s.tick) / 4, 2.0);
    remember(c, s.tick, `Nos casamos en ${Math.round((start - s.tick) / TICKS_PER_DAY)} días`, 0.5, c === a ? b.id : a.id);
  }
  s.gatherings.push(g);
}
function tickGathering(s: Sim, g: Gathering) {
  if (s.tick === g.start - 6 || s.tick === g.start) for (const id of g.expect.keys()) { const b = s.byId(id); if (b && b.alive && !g.came.has(id)) b.replan = 1; }
  if (g.kind === 'fiesta') { tickParty(s, g); if (s.tick >= g.end) closeGathering(s, g); return; }
  if (!g.open && s.tick >= g.start) {
    g.open = true;
    // en la boda se convida: de lo que tengan los novios en el zurrón y en la despensa
    if (g.kind === 'boda') {
      const want = g.expect.size + 2;
      for (const id of g.hosts) {
        const h = s.byId(id); if (!h) continue;
        const home = s.structById(h.home);
        for (const src of [h.inv, ...(home ? [home.stock] : [])]) for (const it of FOOD) {
          while (g.food < want && (src[it] ?? 0) > (src === h.inv ? 1 : 0)) { add(src, it, -1); g.food++; }
        }
      }
    }
  }
  if (s.tick >= g.end) closeGathering(s, g);
}
/** Estar ahí: se acompaña, se conversa; los de la casa hasta el final, el resto un par de horas. */
export function attend(s: Sim, a: Agent, gid: number): 'run' | 'ok' {
  const g = s.gatherings.find(x => x.id === gid);
  if (!g || g.done || s.tick >= g.end) return 'ok';
  const host = g.hosts.includes(a.id) || g.who.includes(a.id);
  a.moving = 0;
  a.facing = Math.atan2(g.z - a.z, g.x - a.x);
  if (s.tick < g.start) { a.thought = g.kind === 'velorio' ? 'Espera el velorio' : g.kind === 'boda' ? 'Espera la boda' : 'Espera que empiece la fiesta'; return 'run'; }
  if (!g.came.has(a.id)) arrive(s, g, a, host);
  if (g.kind === 'fiesta') return partyAttend(s, g, a);
  a.needs.social = clamp(a.needs.social - 0.02, 0, 1);
  if ((s.tick + a.id) % 4 === 0) {
    const others = [...g.came.keys()].filter(id => id !== a.id);
    if (others.length) { const b = s.byId(s.rng.pick(others)); if (b && b.alive) { nudge(a, b.id, { aff: 0.015, trust: 0.01 }); a.facing = Math.atan2(b.z - a.z, b.x - a.x); } }
  }
  a.thought = g.kind === 'velorio' ? (host ? `Vela a ${g.names[0]}` : `Acompaña a la familia de ${g.names[0]}`) : host ? 'Festeja su boda' : 'Festeja en la boda';
  const stay = host ? Infinity : (g.expect.get(a.id) ?? 0.3) >= 0.8 ? 10 : 6;
  return s.tick - (g.came.get(a.id) ?? s.tick) >= stay ? 'ok' : 'run';
}
function arrive(s: Sim, g: Gathering, a: Agent, host: boolean) {
  g.came.set(a.id, s.tick);
  if (g.kind === 'fiesta') { partyArrive(s, g, a); return; }
  if (host) return;
  const hosts = g.hosts.map(id => s.byId(id)).filter((h): h is Agent => !!h && h.alive);
  if (g.kind === 'velorio') {
    for (const h of hosts) nudge(h, a.id, { aff: 0.05, trust: 0.02 });
    // se lleva algo de comer para la familia
    const f = FOOD.find(i => (a.inv[i] ?? 0) >= 3);
    if (f && hosts.length && isAdult(a)) { add(a.inv, f, -2); add(hosts[0].inv, f, 2); g.gifts++; nudge(hosts[0], a.id, { aff: 0.04, debt: 2 }); }
  } else {
    // a la boda, con un regalo de lo que tenga
    const gift = isAdult(a) ? (['vidrio', 'hierro', 'pan', 'tabla', 'ladrillo', 'teja', 'remedio', 'grano', 'baya'] as Item[]).find(i => (a.inv[i] ?? 0) >= (FOOD.includes(i) ? 3 : 2)) : undefined;
    if (gift && hosts.length) {
      const n = FOOD.includes(gift) ? 2 : 1;
      add(a.inv, gift, -n);
      const home = s.structById(hosts[0].home);
      add(home ? home.stock : hosts[0].inv, gift, n);
      g.gifts++;
      for (const h of hosts) nudge(h, a.id, { aff: 0.05 });
    }
    if (g.food > 0 && a.needs.hambre > 0.12) { g.food--; g.served++; a.needs.hambre = clamp(a.needs.hambre - 0.35, 0, 1); }
  }
}
function closeGathering(s: Sim, g: Gathering) {
  g.done = true;
  if (g.kind === 'fiesta') { closeParty(s, g); return; }
  const n = [...g.came.keys()].filter(id => !g.hosts.includes(id) && !g.who.includes(id)).length;
  const hosts = g.hosts.map(id => s.byId(id)).filter((h): h is Agent => !!h && h.alive);
  // a quién se esperaba y no vino (sin excusa: ni de viaje, ni en cama, ni perdido)
  const absent: Agent[] = [];
  for (const [id, e] of g.expect) {
    if (e < 0.8 || g.came.has(id) || g.hosts.includes(id) || g.who.includes(id)) continue;
    const b = s.byId(id);
    if (!b || !b.alive) continue;
    const excused = noThink(b) || (b.trip && b.trip.stage !== 'prep') || isSick(b) || b.needs.dolor > 0.5 || s.world.travel(b.x, b.z, g.x, g.z) > 160;
    if (!excused) absent.push(b);
  }
  // los que querían ir (o debían) y no fueron sin excusa: les queda la culpa
  for (const [id, e] of g.expect) {
    if (e < 0.55 || g.came.has(id) || g.hosts.includes(id) || g.who.includes(id)) continue;
    const b = s.byId(id);
    if (!b || !b.alive || noThink(b) || (b.trip && b.trip.stage !== 'prep') || isSick(b) || b.needs.dolor > 0.5) continue;
    if (s.gatherings.some(o => o !== g && o.start < g.end && o.end > g.start && (o.came.has(id) || o.who.includes(id) || o.hosts.includes(id)))) continue;   // estaba en otro (u otro era el suyo)
    const host = hosts.filter(h => h !== b).sort((p, q) => (b.op.get(q.id)?.aff ?? 0) - (b.op.get(p.id)?.aff ?? 0))[0];
    cs.missedGathering(s, b, g.kind, g.names[0], host, e);
  }
  if (g.kind === 'velorio') {
    for (const h of hosts) {
      remember(h, s.tick, n ? `Vinieron ${n} al velorio de ${g.names[0]}` : `Nadie vino al velorio de ${g.names[0]}`, 0.6, g.who[0]);
      for (const b of absent) { nudge(h, b.id, { aff: -0.15, trust: -0.05 }); remember(h, s.tick, `${b.name} no vino al velorio de ${g.names[0]}`, 0.6, b.id); }
    }
    for (const [id] of g.came) {
      const b = s.byId(id);
      if (b && b.alive && !g.hosts.includes(id)) remember(b, s.tick, `Fui al velorio de ${g.names[0]}`, 0.35 + (g.expect.get(id) ?? 0) * 0.3, g.who[0]);
    }
    bury(s, g);
    s.log(`${n ? `Velan a ${g.names[0]} en ${g.place}: ${n === 1 ? 'va un vecino' : `van ${n} vecinos`}` : `Velan a ${g.names[0]} sólo los de su casa`}`
      + `${absent.length && hosts.length ? `; ${hosts[0].name} no olvida que ${absent[0].name} no fue` : ''}. ${g.sex === 'f' ? 'La' : 'Lo'} entierran en el cementerio`, 'neutral');
  } else {
    for (const h of hosts) {
      const other = s.byId(g.who.find(x => x !== h.id) ?? 0);
      life.chapter(s, h, `se casó con ${other?.name ?? '?'} en ${g.place}; vinieron ${n}`, 0.95, 'boda');
      life.addPlace(s, h, g.x, g.z, `nos casamos con ${other?.name ?? '?'}`, 0.7);
      h.wed = s.tick;
      remember(h, s.tick, `Nos casamos en ${g.place}: vinieron ${n}`, 0.9, g.who.find(x => x !== h.id) ?? 0);
      feel(h, 'alegria', 0.45, `se casó con ${other?.name ?? '?'}`, other?.id ?? 0);
      for (const b of absent) { nudge(h, b.id, { aff: -0.1 }); remember(h, s.tick, `${b.name} no vino a nuestra boda`, 0.5, b.id); }
    }
    for (const [id] of g.came) {
      const b = s.byId(id);
      if (b && b.alive && !g.hosts.includes(id)) remember(b, s.tick, `Fui a la boda de ${g.names[0]} y ${g.names[1]}`, 0.4, g.who[0]);
    }
    s.log(`Boda de ${g.names[0]} y ${g.names[1]} en ${g.place}: ${n} ${n === 1 ? 'invitado' : 'invitados'}${g.gifts ? `, ${g.gifts} ${g.gifts === 1 ? 'regalo' : 'regalos'}` : ''}`
      + (g.served ? `; los novios convidan a ${g.served}` : n ? '; una boda sencilla, sin convite' : ''), 'good');
    s.emit('boda', g.x, g.z, `Boda de ${g.names[0]} y ${g.names[1]}`, g.who[0]);
  }
}

// ------------------------------------------------------- la fiesta del desembarco
// Cada año, el día que llegaron, fiesta en la plaza: un fogón grande donde ardió el primero, banderines, la comida
// que trae cada casa y baile en ronda hasta tarde. Los que llegaron cuentan cómo fue; los chicos lo escuchan como un
// cuento. Se baila con la pareja, o con quien a uno le gusta, y de ahí salen novios. Nadie está obligado a ir.

const founderOf = (a: Agent) => a.bio.some(b => b.kind === 'fundador');
/** El día del aniversario, a la medianoche: se arma la fiesta de esa noche. */
export function scheduleParty(s: Sim) {
  if (s.gatherings.some(g => g.kind === 'fiesta' && !g.done)) return;
  const year = Math.round(s.day / DAYS_PER_YEAR);
  const at = s.camp ?? s.town;                          // donde ardió el primer fuego, en medio de la plaza
  const day0 = s.tick - (s.tick % TICKS_PER_DAY);
  const start = day0 + 74, end = day0 + 94;             // de las 18:30 a las 23:30
  const g: Gathering = {
    id: EID++, kind: 'fiesta', x: at.x, z: at.z, rad: 3.4, place: 'la plaza', who: [], names: [], sex: 'm', hosts: [], mourners: [],
    start, end, open: false, done: false, expect: new Map(), came: new Map(), food: 0, gifts: 0, served: 0,
    year, dance: new Map(), told: [], toast: 0,
  };
  for (const b of s.agents) {
    if (!b.alive || b.stranded || b.lost || b.guestOf || ageYears(b) < 4) continue;
    if (b.trip && b.trip.stage !== 'prep') continue;                 // de viaje: se la pierde
    const y = ageYears(b);
    const e = founderOf(b) ? 0.5 : clamp(0.22 + b.needs.social * 0.2 + (y < 30 ? 0.12 : 0) + b.traits.empatia * 0.1, 0.2, 0.5);
    g.expect.set(b.id, e);
    addDuty(s, b, 'reunion', 0, g.id, g.x, g.z, (end - s.tick) / 4, 0.62 + e * 0.6 + (y < 16 ? 0.15 : 0));
  }
  s.gatherings.push(g);
  s.fiestas = (s.fiestas ?? 0) + 1;
}
/** Cuánto pesa ir (y quedarse): a la tarde, como un compromiso lindo; de noche se trasnocha, pero el sueño y los años
 *  pesan, y los chicos se caen dormidos antes que nadie. */
function partyUrg(s: Sim, a: Agent, g: Gathering, base: number): number {
  const h = hourOf(s.tick), y = ageYears(a);
  if (a.emo.pena > 0.6 && !g.came.has(a.id)) return base * 0.4;   // de luto o muy triste, no está para fiestas
  if (h < 20.5 && h >= 12) return base;
  // la hora de irse: los chicos a las nueve y pico, los viejos antes de las once, los jóvenes hasta el final
  // (cada cual con su costumbre, y antes si está muerto de sueño o le duele algo)
  const own = ((a.id * 7919) % 100) / 100 - 0.5;
  const bed = y < 9 ? 21.4 + own * 0.6 : y < 14 ? 22.2 + own * 0.8 : y < 45 ? 24.5 : y < 62 ? 23.2 + own : 22.3 + own;
  const late = h < 12 ? h + 24 : h;
  if (late >= bed || a.needs.sueno > 0.85 || a.needs.dolor > 0.4) return base * 0.25;
  const fun = g.dance?.has(a.id) ? 0.25 : 0;
  return base + 0.9 + fun - a.needs.sueno * 0.4;
}
function partyArrive(s: Sim, g: Gathering, a: Agent) {
  const y = ageYears(a);
  // cada casa trae algo para la mesa: del zurrón o de la despensa
  if (isAdult(a)) {
    const home = s.structById(a.home);
    const brought = [a.inv, ...(home ? [home.stock] : [])];
    let n = 0;
    for (const src of brought) for (const it of FOOD) while (n < 2 && (src[it] ?? 0) > (src === a.inv ? 1 : 2)) { add(src, it, -1); g.food++; n++; }
    if (n) g.gifts++;
  }
  feel(a, 'alegria', y < 16 ? 0.25 : 0.15, 'fue a la fiesta del desembarco');
  if (founderOf(a) && (g.year ?? 0) >= 2) feel(a, 'orgullo', 0.12, `se cumplen ${g.year} años desde que llegaron`);
}
/** Lo que pasa en la plaza: se abre, se brinda, los fundadores cuentan. */
function tickParty(s: Sim, g: Gathering) {
  if (!g.open && s.tick >= g.start) {
    g.open = true;
    const all = s.agents.filter(b => founderOf(b)).length, left = s.agents.filter(b => b.alive && founderOf(b)).length;
    const yrs = `${g.year} ${g.year === 1 ? 'año' : 'años'}`;
    const cum = g.year === 1 ? 'se cumple un año' : `se cumplen ${g.year} años`;
    const who = !all ? '' : left === all ? `: están los ${all} que llegaron` : left ? `; de los ${all} que llegaron quedan ${left}` : '; ya no queda ninguno de los que llegaron';
    s.log(`Fiesta del desembarco en la plaza: ${cum}${who}`, 'good');
    s.emit('fiesta', g.x, g.z, `Fiesta del desembarco · ${yrs}`);
  }
  if (!g.open || s.tick >= g.end) return;
  const here = partyHere(s, g).filter(b => b.id !== s.ctrl);      // a quien vivís no le toca solo: lo decidís vos
  // a las ocho y media, el que gobierna (o el fundador más viejo) brinda por la isla
  if (!g.toast && hourOf(s.tick) >= 20.5 && here.length >= 4) {
    const p = here.find(b => b.id === s.gov.president)
      ?? here.filter(b => founderOf(b) && isAdult(b)).sort((x, y) => ageYears(y) - ageYears(x))[0];
    if (p) partyToast(s, g, p);
  }
  // de nueve a diez, junto al fuego, un fundador cuenta cómo llegaron; los chicos escuchan
  const h = hourOf(s.tick);
  if (h >= 21 && h < 22 && s.tick % 4 === 0) {
    const teller = here.find(b => canTell(g, b));
    if (teller) partyStory(s, g, teller);
  }
}
/** Los que están en la plaza festejando (no los que pasan, ni los que ya se fueron a dormir). */
export function partyHere(s: Sim, g: Gathering): Agent[] {
  return [...g.came.keys()].map(id => s.byId(id)).filter((b): b is Agent => !!b && b.alive && atParty(s, g, b));
}
/** ¿Puede brindar ahora? Una vez por fiesta, desde las siete y media, con gente alrededor. */
export function canToast(s: Sim, g: Gathering, p: Agent): boolean {
  return g.open && !g.done && !g.toast && isAdult(p) && hourOf(s.tick) >= 19.5 && partyHere(s, g).length >= 4;
}
/** El brindis: cada cual brinda por lo suyo (los que llegaron, los que nacieron) y por lo que pasó en el año. */
export function partyToast(s: Sim, g: Gathering, p: Agent) {
  const here = partyHere(s, g);
  g.toast = p.id;
  p.fame += 1;
  for (const b of here) if (b !== p) nudge(b, p.id, { aff: 0.02, trust: 0.01 });
  const yr = g.year ?? 1, yrs = `${yr} ${yr === 1 ? 'año' : 'años'}`;
  const since = s.tick - TICKS_PER_DAY * DAYS_PER_YEAR;
  const gone = s.graves.filter(x => x.t >= since).map(x => x.name.split(' ')[0]);
  const born = s.agents.filter(b => b.alive && b.parents.length && b.bornTick >= since);
  const pres = p.id === s.gov.president, founder = founderOf(p);
  let line = pres ? '¡Por los que llegaron y por los que nacieron acá!'
    : founder ? (yr === 1 ? '¡Por el primer año! Llegamos sin nada, y mírennos' : `¡Por los que llegamos juntos, hace ${yrs}!`)
    : s.agents.some(b => !b.alive && founderOf(b)) ? '¡Por los que llegaron, los que están y los que ya no!' : '¡Por los que llegaron! Sin ellos no estaríamos acá';
  if (gone.length > 3) line += ` ¡Y por los ${gone.length} que este año no están!`;
  else if (gone.length) line += ` ¡Y por ${gone.length === 1 ? gone[0] : `${gone.slice(0, -1).join(', ')} y ${gone[gone.length - 1]}`}, que este año ${gone.length === 1 ? 'no está' : 'no están'}!`;
  else if (born.length === 1) line += ` ¡Y por ${born[0].name.split(' ')[0]}, que nació este año!`;
  else if (born.length > 1) line += ` ¡Y por los ${born.length} que nacieron este año!`;
  remember(p, s.tick, `Brindé por los ${yrs} de la isla en la fiesta del desembarco`, 0.5);
  feel(p, 'orgullo', 0.08, 'brindó por la isla en la fiesta');
  const title = pres ? `, ${p.sex === 'f' ? 'la presidenta' : 'el presidente'},` : founder ? `, de los que llegaron,` : '';
  s.log(`${p.name}${title} levanta el vaso junto al fogón: «${line}»`, 'good');
  return line;
}
/** ¿Tiene algo que contarles a los chicos? Los que llegaron, una vez por fiesta, si no están bailando. */
export function canTell(g: Gathering, b: Agent): boolean {
  return founderOf(b) && isAdult(b) && !g.told!.includes(b.id) && !g.dance!.has(b.id);
}
/** Un fundador cuenta cómo llegaron; los chicos de la plaza escuchan (y se lo acuerdan). Devuelve cuántos lo oyeron. */
export function partyStory(s: Sim, g: Gathering, teller: Agent): number {
  const kids = partyHere(s, g).filter(b => b !== teller && ageYears(b) >= 4 && ageYears(b) < 18);
  if (!kids.length) return 0;
  g.told!.push(teller.id);
  teller.thought = 'Cuenta cómo fue el desembarco';
  const yrs = g.year === 1 ? 'hace un año' : `hace ${g.year} años`;
  for (const k of kids) {
    remember(k, s.tick, `${teller.name} nos contó cómo llegaron a la isla, ${yrs}`, 0.4, teller.id);
    nudge(k, teller.id, { aff: 0.04, trust: 0.02 });
  }
  remember(teller, s.tick, `Les conté a los chicos cómo llegamos`, 0.35);
  feel(teller, 'alegria', 0.1, 'les contó a los chicos cómo llegaron');
  return kids.length;
}
/** Picar algo de la mesa que armaron entre todas las casas. */
export function partyEat(s: Sim, g: Gathering, a: Agent): boolean {
  if (g.food <= 0) return false;
  g.food--; g.served++;
  a.needs.hambre = clamp(a.needs.hambre - 0.35, 0, 1); a.dinnerDay = s.day;
  return true;
}
const atParty = (s: Sim, g: Gathering, b: Agent) => {
  const st = b.plan?.steps[b.plan.i];
  return st?.op === 'reunirse' && st.a1 === g.id && dist(b.x, b.z, g.x, g.z) < 14;
};
/** Estar en la fiesta: comer de la mesa, charlar, bailar. Se queda mientras tenga ganas (ver partyUrg). */
function partyAttend(s: Sim, g: Gathering, a: Agent): 'run' | 'ok' {
  const dance = g.dance ??= new Map();
  const y = ageYears(a), me = s.ctrl === a.id;      // a quien vivís: come, baila y se va cuando vos digas
  a.needs.social = clamp(a.needs.social - 0.03, 0, 1);
  if (!me && a.needs.hambre > 0.2) partyEat(s, g, a);
  if (a.dinnerDay !== s.day && hourOf(s.tick) >= 20) a.dinnerDay = s.day;   // en la fiesta se cena picando
  // cada tanto, cada cual decide: a la ronda, o a mirar y charlar
  if (!me && (s.tick + a.id) % 6 === 0) {
    const will = 0.28 + (y < 14 ? 0.35 : y < 30 ? 0.22 : y > 62 ? -0.2 : 0) + a.emo.alegria * 0.35 - a.emo.pena * 0.6
      - a.needs.dolor - Math.max(0, a.needs.sueno - 0.4) * 0.5 + (a.partner && dance.has(a.partner) ? 0.2 : 0);
    if (dance.has(a.id)) { if (!s.rng.chance(clamp(will + 0.4, 0.15, 0.95))) stopDancing(g, a); }
    else if (y >= 4 && a.needs.dolor < 0.3 && s.rng.chance(clamp(will, 0, 0.8))) startDancing(s, g, a);
  }
  const with_ = dance.get(a.id);
  if (with_ !== undefined) {
    const p = with_ ? s.byId(with_) : undefined;
    if (p && p.alive) {
      const single = !a.partner && !p.partner;
      nudge(a, p.id, { aff: single ? 0.018 : 0.008 });
      a.thought = `Baila con ${p.name}`;
    } else {
      if (with_) dance.set(a.id, 0);
      a.thought = y < 13 ? 'Corre en la ronda' : 'Baila en la ronda';
      if ((s.tick + a.id) % 4 === 0) {
        const ring = [...dance.keys()].filter(id => id !== a.id && !dance.get(id));
        if (ring.length) nudge(a, s.rng.pick(ring), { aff: 0.008 });
      }
    }
  } else {
    a.thought = g.food > 0 && a.needs.hambre > 0.1 ? 'Come en la fiesta' : y < 13 ? 'Juega en la fiesta' : 'Festeja el desembarco';
    if ((s.tick + a.id) % 4 === 0) {
      const others = [...g.came.keys()].filter(id => id !== a.id);
      if (others.length) { const b = s.byId(s.rng.pick(others)); if (b && b.alive) { nudge(a, b.id, { aff: 0.012, trust: 0.008 }); a.facing = Math.atan2(b.z - a.z, b.x - a.x); } }
    }
  }
  return 'run';
}
/** A la ronda: con su pareja si está; si no, con quien le gusta (si quiere); si no, de la mano de todos. */
function startDancing(s: Sim, g: Gathering, a: Agent) {
  const dance = g.dance!, y = ageYears(a);
  const free = (b: Agent) => b.alive && !dance.get(b.id) && atParty(s, g, b) && b.needs.dolor < 0.3;
  const p = a.partner ? s.byId(a.partner) : undefined;
  // a quien vivís no se lo lleva nadie de la mano: se lo invita, y decide (ver askDance)
  const me = (b: Agent) => b.id === s.ctrl;
  const invite = (b: Agent) => {
    const asks = g.asks ??= new Map();
    const prev = asks.get(b.id);
    if (prev && s.tick - prev.t < 3) return false;                // ya lo sacó otro: que conteste
    if (a.mem.some(m => m.other === b.id && m.t >= g.start && m.text.endsWith('no quiso bailar conmigo'))) return false;   // ya le dijo que no
    asks.set(b.id, { from: a.id, t: s.tick });
    a.thought = `Saca a bailar a ${b.name}`;
    return true;
  };
  if (p && free(p) && !dance.has(p.id)) { if (!me(p)) { pair(s, g, a, p); return; } if (invite(p)) return; }
  // los padres sacan a bailar a los más chicos (de la mano, dando vueltas)
  if (y >= 18 && s.rng.chance(0.3)) {
    const kid = a.children.map(id => s.byId(id)).find((k): k is Agent => !!k && !me(k) && free(k) && !dance.has(k.id) && ageYears(k) >= 4 && ageYears(k) < 11);
    if (kid) { pair(s, g, a, kid); return; }
  }
  if (!a.partner && y >= 16 && y < 50) {
    let best: Agent | undefined, bs = 0.12;
    for (const id of g.came.keys()) {
      const b = s.byId(id);
      if (!b || b === a || b.partner || b.sex === a.sex || !free(b) || dance.has(b.id) || Math.abs(ageYears(b) - y) > 12 || ageYears(b) < 16) continue;
      if (a.parents.includes(b.id) || b.parents.includes(a.id) || a.parents.some(x => b.parents.includes(x))) continue;
      const promised = a.mem.some(m => m.other === b.id && m.text.startsWith('Quedé en bailar') && s.tick - m.t < TICKS_PER_DAY);
      const o = opinion(a, b.id).aff + s.rng.range(0, 0.15) + (promised ? 0.4 : 0);
      if (o > bs) { bs = o; best = b; }
    }
    if (best && me(best)) { if (invite(best)) return; best = undefined; }
    if (best) {
      // ¿acepta? según lo que siente por quien lo saca a bailar (y un poco de ganas de fiesta)
      const ob = opinion(best, a.id).aff, promised = best.mem.some(m => m.other === a.id && m.text.startsWith('Quedé en bailar') && s.tick - m.t < TICKS_PER_DAY);
      if (s.rng.chance(clamp(0.25 + ob * 1.2 + best.emo.alegria * 0.2 + (promised ? 0.5 : 0), 0.05, 0.95))) { pair(s, g, a, best); return; }
      nudge(a, best.id, { aff: -0.02 });
      remember(a, s.tick, `${best.name} no quiso bailar conmigo`, 0.25, best.id);
    }
  }
  dance.set(a.id, 0);
}
function pair(s: Sim, g: Gathering, a: Agent, b: Agent) {
  g.dance!.set(a.id, b.id); g.dance!.set(b.id, a.id);
  for (const [x, y] of [[a, b], [b, a]] as const) {
    if (!x.mem.some(m => m.other === y.id && m.t >= g.start && m.text.startsWith('Bailé con'))) {
      remember(x, s.tick, `Bailé con ${y.name} en la fiesta del desembarco`, x.partner === y.id ? 0.35 : 0.5, y.id);
      if (!x.partner) feel(x, 'alegria', 0.12, `bailó con ${y.name}`, y.id);
    }
  }
}
function stopDancing(g: Gathering, a: Agent) {
  const dance = g.dance!, p = dance.get(a.id);
  dance.delete(a.id);
  if (p && dance.get(p) === a.id) dance.set(p, 0);                // el otro sigue, en la ronda
}
/** Para quien vive su vida: sacar a bailar, o sumarse a la ronda. */
export function joinDance(s: Sim, g: Gathering, a: Agent, with_?: Agent): boolean {
  if (!g.open || g.done) return false;
  if (!g.came.has(a.id)) arrive(s, g, a, false);
  if (with_) {
    const ob = opinion(with_, a.id).aff, k = bloodOf(a, with_), tired = with_.needs.sueno > 0.75 || with_.needs.dolor > 0.3;
    const ok = with_.partner === a.id ? !tired || s.rng.chance(0.5)
      : k ? s.rng.chance(clamp(0.55 + ob * 0.8 + (ageYears(with_) < 13 ? 0.3 : 0) - (tired ? 0.4 : 0), 0.1, 0.97))       // los tuyos casi siempre
      : !with_.partner ? s.rng.chance(clamp(0.3 + ob * 1.3 + with_.emo.alegria * 0.2 - (tired ? 0.3 : 0), 0.05, 0.95))
      : s.rng.chance(clamp(0.1 + ob * 0.5, 0, 0.5));
    if (!ok) { remember(a, s.tick, `${with_.name} no quiso bailar conmigo`, 0.25, with_.id); return false; }
    stopDancing(g, a); if (g.dance!.has(with_.id)) stopDancing(g, with_);
    pair(s, g, a, with_);
    return true;
  }
  if (!g.dance!.has(a.id)) g.dance!.set(a.id, 0);
  return true;
}
export function leaveDance(g: Gathering, a: Agent) { if (g.dance?.has(a.id)) stopDancing(g, a); }
/** Te sacaron a bailar: ¿quién, y sigue en pie? (la invitación dura un rato: si no contestás, se va a la ronda) */
export function danceAsk(s: Sim, g: Gathering, a: Agent): Agent | undefined {
  const q = g.asks?.get(a.id); if (!q || s.tick - q.t > 2) return undefined;
  const o = s.byId(q.from), d = o ? g.dance?.get(o.id) : undefined;
  return o && o.alive && atParty(s, g, o) && !d ? o : undefined;
}
/** Le decís que sí: a bailar de a dos. */
export function acceptDance(s: Sim, g: Gathering, a: Agent, o: Agent) {
  g.asks?.delete(a.id);
  if (g.dance!.has(a.id)) stopDancing(g, a);
  if (g.dance!.has(o.id)) stopDancing(g, o);
  pair(s, g, o, a);
}
/** Le decís que no: le duele un poco (y se va a la ronda). */
export function declineDance(s: Sim, g: Gathering, a: Agent, o: Agent) {
  g.asks?.delete(a.id);
  nudge(o, a.id, { aff: o.partner === a.id ? -0.01 : -0.03 });
  remember(o, s.tick, `${a.name} no quiso bailar conmigo`, o.partner === a.id ? 0.15 : 0.3, a.id);
  if (!g.dance!.has(o.id)) g.dance!.set(o.id, 0);
}
/** ¿Hay fiesta ahora (o por empezar)? */
export function partyNow(s: Sim): Gathering | undefined {
  return s.gatherings.find(g => g.kind === 'fiesta' && !g.done && s.tick >= g.start - 16 && s.tick < g.end);
}
function closeParty(s: Sim, g: Gathering) {
  const came = [...g.came.keys()].map(id => s.byId(id)).filter((b): b is Agent => !!b && b.alive);
  const danced = new Set<number>(), pairs: string[] = [];
  for (const b of came) {
    const m = b.mem.find(x => x.t >= g.start && x.text.startsWith('Bailé con'));
    if (m) { danced.add(b.id); const o = s.byId(m.other); if (o && b.id < o.id && !b.partner && !o.partner && !bloodOf(b, o) && ageYears(b) >= 16 && ageYears(o) >= 16) pairs.push(`${b.name} y ${o.name}`); }
  }
  for (const b of came) {
    const yrs = g.year === 1 ? 'el primer año en la isla' : `${g.year} años en la isla`;
    remember(b, s.tick, (g.year ?? 0) <= 1 ? 'Festejamos el primer año en la isla' : `Fui a la fiesta del desembarco: ${yrs}`, (g.year ?? 0) <= 1 ? 0.6 : 0.25);
    const m = b.mem.find(x => x.t >= g.start && x.text.startsWith('Bailé con'));
    const o = m ? s.byId(m.other) : undefined;
    if (m && o && !b.partner && !bloodOf(b, o) && ageYears(b) >= 16) life.addPlace(s, b, g.x, g.z, `bailé con ${o.name} la noche del desembarco`, 0.45);
  }
  // lo que sobró de la mesa, se lo lleva cada casa
  for (let k = 0; g.food > 0 && came.length && k < 400; k++) {
    const b = came[k % came.length]; if (!isAdult(b)) continue;
    const home = s.structById(b.home);
    add(home ? home.stock : b.inv, s.rng.pick(['pan', 'baya', 'grano'] as Item[]), 1); g.food--;
  }
  const n = came.length;
  s.log(`Termina la fiesta del desembarco: fueron ${n}${g.served ? `, comieron de lo que trajo cada casa` : ''}`
    + `${pairs.length ? `; ${pairs.slice(0, 2).join(' y ')} ${pairs.length === 1 ? 'bailaron toda la noche' : 'no pararon de bailar'}` : ''}`, 'good');
  g.dance = new Map();
}

// ------------------------------------------------------------ el cementerio
/** Dónde van a descansar los muertos: se elige al fundar el pueblo, antes de que las casas ocupen lo llano. */
export function chooseCemetery(s: Sim): { x: number; z: number; rot: number } | null {
  const comp = s.world.compAt(s.town.x, s.town.z);
  let best: { x: number; z: number; rot: number } | null = null, bs = -Infinity;
  for (let k = 0; k < 600; k++) {
    const ang = s.rng.range(0, Math.PI * 2), r = s.rng.range(16, 22 + k * 0.12);
    const x = s.town.x + Math.cos(ang) * r, z = s.town.z + Math.sin(ang) * r;
    if (!s.world.walkable(x, z) || s.world.compAt(x, z) !== comp) continue;
    const rot = Math.atan2(s.town.x - x, s.town.z - z);
    // cuánto del terreno es transitable (5×5 puntos del rectángulo) y qué tan parejo
    let ok = 0, slope = 0;
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      const lx = (i - 2) * (CEM.W - 1) / 2, lz = (j - 2) * (CEM.D - 1) / 2;
      const px = x + Math.cos(rot) * lx + Math.sin(rot) * lz, pz = z - Math.sin(rot) * lx + Math.cos(rot) * lz;
      if (s.world.walkable(px, pz) && s.world.compAt(px, pz) === comp) { ok++; slope += s.world.slopeAt(px, pz); }
    }
    if (ok < 18) continue;
    // ninguna casa adentro del cerco
    if (s.structs.some(st => {
      const dx = st.x - x, dz = st.z - z;
      const lx = Math.cos(rot) * dx - Math.sin(rot) * dz, lz = Math.sin(rot) * dx + Math.cos(rot) * dz;
      return Math.abs(lx) < CEM.W + 2.5 && Math.abs(lz) < CEM.D + 2.5;
    })) continue;
    if (s.world.res.some(rr => (rr.kind === 'roca' || rr.kind === 'cueva') && rr.amount > 0 && dist(rr.x, rr.z, x, z) < 9)) continue;
    const sc = ok * 1.5 - (slope / ok) * 8 - Math.abs(r - 30) * 0.06 + s.rng.range(0, 1);
    if (sc > bs) { bs = sc; best = { x, z, rot }; }
  }
  if (best) {
    s.world.clearArea(best.x, best.z, 10);
    // adentro del cerco no queda ni un matorral
    for (const r of s.world.res) {
      if (r.kind !== 'arbol' && r.kind !== 'arbusto' && r.kind !== 'hierba') continue;
      const dx = r.x - best.x, dz = r.z - best.z;
      const lx = Math.cos(best.rot) * dx - Math.sin(best.rot) * dz, lz = Math.sin(best.rot) * dx + Math.cos(best.rot) * dz;
      if (Math.abs(lx) < CEM.W + 1 && Math.abs(lz) < CEM.D + 1) { r.cleared = true; r.dead = true; r.amount = 0; }
    }
  }
  return best;
}
/** Una tumba en el cementerio, en hileras; cuando se llena, se reusan las más viejas. Cruz de madera o lápida. */
function bury(s: Sim, g: Gathering) {
  if (!s.cemetery) s.cemetery = chooseCemetery(s);
  const c = s.cemetery;
  if (!c) {                                         // sin lugar para un cementerio: junto a su casa
    const h = s.structById(s.byId(g.who[0])?.home ?? 0);
    const bx = (h ? h.x : g.x) + 3.2, bz = (h ? h.z : g.z) + 3.2;
    if (s.world.walkable(bx, bz)) s.graves.push({ id: EID++, x: bx, z: bz, rot: 0, name: g.names[0], who: g.who[0], t: s.tick, mourners: g.mourners, flowers: s.tick, stone: s.knownAlive.has('mamposteria') });
    return;
  }
  // la primera parcela libre (sin pendiente ni agua); con el cementerio lleno, se reusa la tumba más vieja
  const at = (slot: number) => {
    const col = slot % CEM.cols, row = Math.floor(slot / CEM.cols);
    const lx = (col - (CEM.cols - 1) / 2) * CEM.dx, lz = (row - (CEM.rows - 1) / 2) * CEM.dz;
    return { x: c.x + Math.cos(c.rot) * lx + Math.sin(c.rot) * lz, z: c.z - Math.sin(c.rot) * lx + Math.cos(c.rot) * lz };
  };
  const used = new Set(s.graves.map(gr => `${Math.round(gr.x * 10)},${Math.round(gr.z * 10)}`));
  let pos: { x: number; z: number } | null = null, idx = -1;
  for (let k = 0; k < CEM.cols * CEM.rows && !pos; k++) {
    const p = at(k);
    if (s.world.walkable(p.x, p.z) && s.world.slopeAt(p.x, p.z) < 0.6 && !used.has(`${Math.round(p.x * 10)},${Math.round(p.z * 10)}`)) pos = p;
  }
  if (!pos) {
    const inYard = s.graves.filter(gr => dist(gr.x, gr.z, c.x, c.z) < 12);
    if (!inYard.length) return;
    const old = inYard.reduce((o, gr) => (gr.t < o.t ? gr : o));
    pos = { x: old.x, z: old.z }; idx = s.graves.indexOf(old);
  }
  const { x, z } = pos;
  const grave = {
    id: EID++, x, z, rot: c.rot, name: g.names[0], who: g.who[0], t: s.tick, mourners: g.mourners,
    flowers: g.came.size ? s.tick : 0, stone: s.knownAlive.has('mamposteria'),
  };
  if (idx >= 0) s.graves[idx] = grave; else s.graves.push(grave);
}
export function visitGrave(s: Sim, a: Agent, gid: number) {
  const gr = s.graves.find(x => x.id === gid);
  dropDuty(a, 'tumba');
  if (!gr) return;
  const years = Math.round((s.tick - gr.t) / (TICKS_PER_DAY * DAYS_PER_YEAR));
  const first = s.tick - gr.flowers > TICKS_PER_DAY;
  gr.flowers = s.tick;
  a.needs.social = clamp(a.needs.social - 0.15, 0, 1);
  remember(a, s.tick, `Le llevé flores a ${gr.name} al cementerio`, 0.4, gr.who);
  feel(a, 'pena', 0.12, `se acordó de ${gr.name}`, gr.who);
  if (first && (years <= 3 || years % 5 === 0)) s.log(`${a.name} le lleva flores a ${gr.name} al cementerio: hace ${years === 1 ? 'un año' : `${years} años`} que murió`, 'social');
}

// --------------------------------------------------------- visitar al enfermo
export function visitSick(s: Sim, v: Agent, b: Agent) {
  dropDuty(v, 'visita', b.id);
  const w = worstInjury(b);
  const how = w && w.severity >= 0.12 ? (w.kind === 'fiebre' ? 'con fiebre'
    : `con ${partHurt(w.part, w.kind === 'fractura' ? 'fracturado' : 'lastimado', w.kind === 'fractura' ? 'fracturada' : 'lastimada')}`) : `enferm${o_(b)}`;
  let gift = '';
  if ((v.inv.remedio ?? 0) > 0 && (worstInjury(b)?.severity ?? 0) >= 0.25) {
    add(v.inv, 'remedio', -1);
    for (const inj of b.body.injuries) { inj.severity = clamp(inj.severity - 0.42, 0, 1); inj.treated = true; }
    b.body.injuries = b.body.injuries.filter(i => i.severity > 0.03);
    b.health = clamp(b.health + 0.12, 0, 1);
    s.counters.healed++;
    gift = 'un remedio';
  } else {
    const f = FOOD.find(i => (v.inv[i] ?? 0) >= 2);
    if (f) { const n = f === 'pan' ? 1 : 2; add(v.inv, f, -n); add(b.inv, f, n); gift = f === 'pan' ? 'pan' : f === 'baya' ? 'bayas' : 'grano'; }
  }
  // la compañía también cura
  for (const inj of b.body.injuries) inj.severity = clamp(inj.severity - 0.03, 0, 1);
  b.health = clamp(b.health + 0.02, 0, 1);
  b.needs.social = clamp(b.needs.social - 0.6, 0, 1); b.needs.miedo = clamp(b.needs.miedo - 0.2, 0, 1);
  v.needs.social = clamp(v.needs.social - 0.4, 0, 1);
  nudge(b, v.id, { aff: 0.14, trust: 0.08, debt: gift ? 4 : 2 }); nudge(v, b.id, { aff: 0.04 });
  remember(b, s.tick, `${v.name} vino a verme cuando estaba ${how}${gift ? ` y me trajo ${gift}` : ''}`, 0.65, v.id);
  feel(b, "alegria", 0.12, `${v.name} vino a ver${lo(b)}`, v.id);
  cs.grateful(s, b, v.id, `${v.name} vino a ver${lo(b)}`, gift ? 0.3 : 0.18);
  think(b, s, `Vino ${v.name} a verme${gift ? ` y me trajo ${gift}` : ''}. Qué bien me hizo.`);
  remember(v, s.tick, `Fui a ver a ${b.name}, que estaba enferm${o_(b)}`, 0.4, b.id);
  const key = -b.id;
  if (gift === 'un remedio' || s.tick - (s.visits.get(key) ?? -1e9) > TICKS_PER_DAY * 3) {
    s.visits.set(key, s.tick);
    s.log(`${v.name} va a ver a ${b.name}, que está ${how}${gift ? `, y le lleva ${gift}` : ''}`, 'social');
  }
}

// ------------------------------------------------------------------ muertes
export function onDeath(s: Sim, a: Agent) {
  if (a.carrying) { const c = s.byId(a.carrying); if (c) c.escort = 0; a.carrying = 0; }
  if (a.escort) { const e = s.byId(a.escort); if (e && e.carrying === a.id) e.carrying = 0; a.escort = 0; }
  for (const g of s.agents) if (g.alive && g.guestOf === a.id) {
    const p = s.byId(a.partner);
    g.guestOf = p && p.alive && p.home === g.home ? p.id : 0;
  }
  for (const p of s.purses) if (p.heldBy === a.id) { p.heldBy = 0; p.x = a.x; p.z = a.z; }
  const c = s.castaways.find(x => x.id === a.id);
  if (c && a.stranded) {
    for (const id of c.ignored) {
      const p = s.byId(id);
      if (p && p.alive) { remember(p, s.tick, `Murió ${naufrago(a, true)} que vi tirad${o_(a)} en la playa. Podría haber${lo(a)} ayudado`, 0.8, a.id); p.needs.social = clamp(p.needs.social + 0.2, 0, 1); }
    }
    s.log(c.met.size ? `${naufrago(a, true).replace(/^./, m => m.toUpperCase())} de ${c.place} muere en la arena: ${c.ignored.length === 1 ? 'una persona pasó' : `${c.ignored.length} personas pasaron`} a su lado`
      : `${naufrago(a, true).replace(/^./, m => m.toUpperCase())} de ${c.place} muere en la arena sin que nadie ${lo(a)} viera`, 'bad');
  }
  const L = s.lost.find(x => x.id === a.id);
  if (L) { endLost(s, L); for (const x of s.agents) if (x.alive) { dropDuty(x, 'buscar', a.id); dropDuty(x, 'llevar', a.id); } }
  a.duties = [];
  scheduleWake(s, a);
}

// ------------------------------------------------------------------ cada día
export function dailyEvents(s: Sim) {
  if (s.day > 0 && s.day % DAYS_PER_YEAR === 0) scheduleParty(s);   // el aniversario del desembarco
  for (const a of s.agents) {
    if (!a.alive) continue;
    // el huésped se levanta: ya puede caminar, y se queda a vivir en la isla
    if (a.guestOf && !bedridden(a)) getUp(s, a);
    // el náufrago al que nadie cargó, si se repone, llega al pueblo por su propio pie
    if (a.stranded && !a.escort && s.tick - a.stranded > TICKS_PER_DAY * 3 && a.health > 0.45 && (worstInjury(a)?.severity ?? 0) < 0.35) {
      a.stranded = 0;
      const c = s.castaways.find(x => x.id === a.id);
      remember(a, s.tick, 'Nadie me ayudó: llegué al pueblo por mi propio pie', 0.9);
      s.log(`${a.name} ${a.house}, ${naufrago(a, true)} de ${c?.place ?? 'la costa'}, llega al pueblo por su propio pie`, 'social');
    }
    // los deberes vencidos se olvidan; la bolsa que no se devolvió a tiempo, se queda
    if (a.duties.length) {
      for (const d of a.duties) if (s.tick > d.until && d.kind === 'devolver') {
        const p = s.purses.find(x => x.id === d.ref), o = s.byId(d.who);
        if (p && !p.gone && p.heldBy === a.id && o) keepPurse(s, a, p, o, []);
      }
      a.duties = a.duties.filter(d => s.tick <= d.until);
    }
  }
  // visitar al enfermo: la familia y los amigos, si queda a mano… y si se enteraron
  for (const b of s.agents) {
    if (!b.alive || b.stranded || b.lost || !isSick(b)) continue;
    if (!nw.knows(s, b, 'enfermo', b.id, 15)) {                    // la noticia: los de la casa y la familia lo saben
      const w = worstInjury(b);
      const how = w && w.severity >= 0.3 ? (w.kind === 'fiebre' ? 'con fiebre' : `con ${partHurt(w.part, w.kind === 'fractura' ? 'fracturado' : 'lastimado', w.kind === 'fractura' ? 'fracturada' : 'lastimada')}`) : `enferm${o_(b)}`;
      const n = nw.report(s, 'enfermo', b.id, 0, `${b.name} está ${how}`, 0.6, { tag: how });
      nw.tellKin(s, n, b);
    }
    for (const v of s.agents) {
      if (!v.alive || v === b || (v.home && v.home === b.home) || noThink(v) || ageYears(v) < 12 || v.trip) continue;
      const kin = kinOf(b, v), aff = v.op.get(b.id)?.aff ?? 0;
      if (!kin && aff < 0.38) continue;
      if (!nw.knows(s, v, 'enfermo', b.id, 15)) continue;
      const key = v.id * 100000 + b.id;
      if (s.tick - (s.visits.get(key) ?? -1e9) < TICKS_PER_DAY * 4) continue;
      if (!s.rng.chance((kin ? 0.55 : 0.2 + aff * 0.4) * (0.6 + v.traits.empatia * 0.7))) continue;
      if (s.world.travel(v.x, v.z, b.x, b.z) > 130) continue;
      s.visits.set(key, s.tick);
      s.counters.visits++;
      addDuty(s, v, 'visita', b.id, 0, b.x, b.z, 36, 0.5 + aff * 0.5 + (kin ? 0.3 : 0));
    }
  }
  // el aniversario: los suyos le llevan flores
  for (const gr of s.graves) {
    const days = Math.floor((s.tick - gr.t) / TICKS_PER_DAY);
    if (days < DAYS_PER_YEAR || days % DAYS_PER_YEAR !== 0 || days > DAYS_PER_YEAR * 20) continue;
    for (const id of gr.mourners) {
      const b = s.byId(id);
      if (b && b.alive && !noThink(b) && ageYears(b) >= 8 && !b.trip) addDuty(s, b, 'tumba', gr.who, gr.id, gr.x, gr.z, 20, 0.75);
    }
  }
  // el techo prestado: hasta que tengan casa otra vez
  for (const a of s.agents) {
    if (!a.alive || !a.lodged) continue;
    const host = s.byId(a.lodged);
    if (a.home || !host || !host.alive || !host.home) {
      if (a.home && host && host.alive && isAdult(a)) { nudge(a, host.id, { aff: 0.15, debt: 4 }); remember(a, s.tick, `Ya tenemos casa otra vez; ${host.name} nos dio techo mientras tanto`, 0.7, host.id); }
      a.lodged = 0;
    }
  }
  s.fires = s.fires.filter(f => !f.done || s.tick - f.t < TICKS_PER_DAY * 3);
  s.ruins = s.ruins.filter(r => s.tick - r.t < TICKS_PER_DAY * 50);
  // limpieza
  if (s.day % 10 === 0) for (const [k, t] of s.visits) if (s.tick - t > TICKS_PER_DAY * 12) s.visits.delete(k);
  s.purses = s.purses.filter(p => s.tick - p.t < TICKS_PER_DAY * (p.gone ? 10 : 40));
  s.gatherings = s.gatherings.filter(g => !g.done || s.tick - g.end < TICKS_PER_DAY * 2);
  s.wrecks = s.wrecks.filter(w => s.tick - w.t < TICKS_PER_DAY * 40);
  s.castaways = s.castaways.filter(c => { const a = s.byId(c.id); return !!a && a.alive && (!!a.stranded || !!a.guestOf); });
}
function getUp(s: Sim, a: Agent) {
  const host = s.byId(a.guestOf);
  a.guestOf = 0;
  for (const x of s.agents) if (x.alive && x.duties.length) dropDuty(x, 'atender', a.id);
  if (!host || !host.alive) return;
  const c = s.castaways.find(x => x.id === a.id);
  nudge(a, host.id, { aff: 0.3, trust: 0.25, debt: 10 }); nudge(host, a.id, { aff: 0.15 });
  remember(a, s.tick, `${host.name} me cuidó en su casa hasta que me repuse. Le debo la vida`, 1, host.id);
  remember(host, s.tick, `${a.name} ya se levanta: se repuso en casa`, 0.6, a.id);
  const n = c ? Math.max(1, Math.round((s.tick - c.t) / TICKS_PER_DAY)) : 1;
  if (c?.rare && a.know.has(c.rare)) {
    teachKnowledge(s, a, host);
    s.log(`${a.name}, ${naufrago(a, true)} que cuidó ${host.name}, se levanta después de ${days(n)} en cama: en su tierra aprendió ${KNOW[c.rare].label.toLowerCase()}, algo que en la isla nadie sabía`, 'tech');
  } else s.log(`${a.name}, ${naufrago(a, true)}, se levanta después de ${days(n)} en cama en la casa de ${host.name}; se queda a vivir en la isla`, 'good');
}

// ------------------------------------------------------------------ el fuego
/** Arde lo que es de madera o tiene techo de ramas, paja o tablas (la piedra, el adobe, la teja y la losa, no). */
export function flammable(s: Sim, st: { kind: string; built: boolean; design: number }): boolean {
  const d = s.designById(st.design);
  return !!d && st.built && st.kind === 'choza' && (d.wall === 'madera' || d.wall === 'tabla' || d.roof === 'ramas' || d.roof === 'paja' || d.roof === 'tablas');
}
/** De noche, con gente en casa: una brasa del fogón, una vela, una chispa. */
function maybeFire(s: Sim) {
  const h = hourOf(s.tick);
  if (!(h >= 19 || h < 5) || s.fires.some(f => !f.done)) return;
  for (const st of s.structs) {
    if (!flammable(s, st) || !s.rng.chance(s.power ? 0.00001 : 0.00003)) continue;   // con luz eléctrica, menos velas
    if (!s.agents.some(x => x.alive && x.home === st.id && dist(x.x, x.z, st.x, st.z) < 6)) continue;
    const cause = s.rng.pick(['una brasa del fogón', 'una vela', 'una chispa del hogar']);
    startFire(s, st, cause);
    s.log(`De noche, ${cause} prende fuego la casa de ${s.byId(st.owner)?.name ?? '?'}`, 'bad');
    return;
  }
}
export function startFire(s: Sim, st: { id: number; x: number; z: number; owner: number }, cause: string) {
  if (s.fires.some(f => !f.done && f.sid === st.id)) return;
  const well = s.nearestStruct(['pozo'], st.x, st.z, x => x.built, 70);
  const shore = s.world.nearestWater(st.x, st.z);
  const water = Math.min(well ? dist(well.x, well.z, st.x, st.z) : Infinity, shore ? dist(shore.x, shore.z, st.x, st.z) : Infinity);
  s.fires.push({ id: EID++, sid: st.id, x: st.x, z: st.z, owner: st.owner, t: s.tick, heat: 0.12, cause, water: Math.min(water, 120),
    noticed: new Set(), fighters: new Set(), refused: [], done: false });
  s.emit('incendio', st.x, st.z, '¡Fuego!', st.owner);
}
/** El fuego crece; quien lo ve decide si va con un balde; dormido no se ve, pero despiertan el humo, el perro o los gritos. */
function tickFire(s: Sim, f: Fire) {
  const st = s.structById(f.sid);
  if (!st) { f.done = true; return; }
  const d = s.designById(st.design);
  const wood = !!d && (d.wall === 'madera' || d.wall === 'tabla');
  f.heat = Math.min(1.2, f.heat + (wood ? 0.07 : 0.045));          // una choza de madera sola se quema en unas tres horas
  const o = s.byId(f.owner);
  // en cuanto los de la casa se dan cuenta, gritan: los gritos despiertan a los de al lado
  const shouting = [...f.noticed].some(id => s.byId(id)?.home === st.id);
  for (const a of s.agentsNear(f.x, f.z, 32)) {
    if (f.noticed.has(a.id) || noThink(a) || ageYears(a) < 8) continue;
    const mine = a.home === st.id, dd = dist(a.x, a.z, f.x, f.z);
    if (asleep(a)) {
      const dog = dogOf(s, a);
      const barks = mine && !!dog && dist(dog.x, dog.z, st.x, st.z) < 8;
      if (!(mine && (f.heat > 0.22 || barks)) && !(dd < 15 && f.heat > 0.35) && !(shouting && dd < 26)) continue;
      if (barks && f.heat <= 0.22) s.log(`${dog!.name} ladra en la noche y despierta a ${a.name}: ¡la casa se está quemando!`, 'social');
    }
    f.noticed.add(a.id);
    if (mine) {
      if (asleep(a) && f.heat > 0.4 && s.rng.chance(0.3)) {        // salió tarde, entre el humo
        const part: Part = s.rng.pick(['brazo der', 'mano der', 'espalda', 'pierna izq'] as Part[]);
        injure(a, 'quemadura', part, s.rng.range(0.15, 0.35), s.day);
        remember(a, s.tick, `Me quemé ${partName(part)} saliendo de la casa en llamas`, 0.8);
      }
      a.plan = null; a.replan = 1;
      remember(a, s.tick, `Se prendió fuego nuestra casa (${f.cause})`, 0.95, f.owner);
      feel(a, 'inquietud', 0.75, 'se le prendió fuego la casa');
      if (ageYears(a) >= 13) addDuty(s, a, 'apagar', f.owner, f.id, f.x, f.z, 12, 3.3);
      continue;
    }
    if (ageYears(a) < 14) continue;                                // los chicos miran de lejos
    const op = o ? opinion(a, o.id) : null, kin = !!o && kinOf(a, o);
    const will = a.traits.empatia + (op ? op.aff * 0.8 + op.trust * 0.2 : 0) + a.traits.valor * 0.35 - a.needs.miedo * 0.5
      - (a.needs.sueno > 0.85 ? 0.2 : 0) + (kin ? 0.8 : 0) + s.rng.range(-0.2, 0.2);
    // quien se suma a la cadena de baldes no vuelve a la cama hasta que se apague
    if (will > 0.45) { addDuty(s, a, 'apagar', f.owner, f.id, f.x, f.z, 12, kin ? 3.2 : 2.95); if (asleep(a)) { a.plan = null; a.replan = 1; } }
    else { f.refused.push(a.id); remember(a, s.tick, `Vi arder la casa de ${o?.name ?? '?'} y no fui a ayudar`, 0.4, f.owner, true); }
  }
  if (f.heat >= 1) { burnDown(s, f, st, wood); return; }
  // y puede pasar a la casa de al lado
  if (f.heat > 0.55 && s.rng.chance(0.012)) {
    const next = s.structs.find(x => x.id !== st.id && flammable(s, x) && dist(x.x, x.z, st.x, st.z) < 7.5 && !s.fires.some(g => !g.done && g.sid === x.id));
    if (next) { startFire(s, next, 'el fuego de al lado'); s.log(`El fuego salta de la casa de ${o?.name ?? '?'} a la de ${s.byId(next.owner)?.name ?? '?'}`, 'bad'); }
  }
}
/** Un balde de agua: baja el fuego; a veces quema la mano. */
export function throwWater(s: Sim, a: Agent, fid: number) {
  const f = s.fires.find(x => x.id === fid);
  if (!f || f.done) return;
  f.heat -= 0.17 * (0.7 + armStrength(a) * 0.5) / (1 + f.water / 60);   // un cuarto de hora de baldes: rinde más con el agua cerca
  f.fighters.add(a.id);
  if (s.rng.chance(0.015)) {
    const part: Part = s.rng.pick(['mano der', 'brazo der', 'brazo izq'] as Part[]);
    injure(a, 'quemadura', part, s.rng.range(0.12, 0.28), s.day);
    remember(a, s.tick, `Me quemé apagando el fuego en lo de ${s.byId(f.owner)?.name ?? '?'}`, 0.6, f.owner);
  }
  if (f.heat <= 0) extinguish(s, f);
}
function endFireDuties(s: Sim, f: Fire) { for (const x of s.agents) if (x.alive && x.duties.length) x.duties = x.duties.filter(d => !(d.kind === 'apagar' && d.ref === f.id)); }
function thank(s: Sim, f: Fire, st: { id: number }): Agent[] {
  const fam = s.agents.filter(x => x.alive && x.home === st.id);
  const helpers = [...f.fighters].map(id => s.byId(id)).filter((h): h is Agent => !!h && h.alive && !fam.includes(h));
  for (const k of fam) {
    if (!isAdult(k)) continue;
    for (const h of helpers) { nudge(k, h.id, { aff: 0.25, trust: 0.15, debt: 6 }); remember(k, s.tick, `${h.name} vino con baldes cuando se quemaba la casa`, 0.75, h.id); }
    // los vecinos que lo vieron arder y no vinieron: si son de los suyos, no se olvida
    for (const id of f.refused) { const b = s.byId(id); if (b && b.alive && (kinOf(k, b) || (k.op.get(b.id)?.aff ?? 0) > 0.4)) { nudge(k, b.id, { aff: -0.2 }); remember(k, s.tick, `${b.name} vio arder la casa y no vino`, 0.6, b.id); } }
  }
  for (const h of helpers) {
    remember(h, s.tick, `Ayudé a apagar el fuego en la casa de ${s.byId(f.owner)?.name ?? '?'}`, 0.5, f.owner);
    cs.proud(s, h, `ayudó a apagar el fuego en lo de ${s.byId(f.owner)?.name ?? '?'}`, 0.2, '');
  }
  if (helpers.length) for (const k of fam) if (isAdult(k)) cs.grateful(s, k, helpers[0].id, `los vecinos vinieron con baldes`, 0.45);
  return helpers;
}
/** La lluvia también apaga: baja el fuego y, si se apaga, cuenta quién vino con baldes (o que fue la lluvia). */
export function douse(s: Sim, f: Fire, amt: number) {
  if (f.done) return;
  f.heat -= amt;
  if (f.heat <= 0) extinguish(s, f, true);
}
function extinguish(s: Sim, f: Fire, rain = false) {
  f.done = true;
  const st = s.structById(f.sid);
  endFireDuties(s, f);
  if (!st) return;
  st.integrity = Math.min(st.integrity, 0.6);
  const helpers = thank(s, f, st);
  const o = s.byId(f.owner);
  for (const k of s.agents) if (k.alive && k.home === st.id) { k.emo.inquietud = Math.max(0, k.emo.inquietud - 0.5); feel(k, 'alegria', 0.2, 'los vecinos apagaron el fuego'); }
  if (rain && !helpers.length) { s.log(`La lluvia apaga el fuego en la casa de ${o?.name ?? '?'}`, 'good'); return; }
  s.log(`Apagan el fuego en la casa de ${o?.name ?? '?'}${helpers.length ? `: ${helpers.length === 1 ? `${helpers[0].name} vino` : `${helpers.length} vecinos vinieron`} con baldes` : '; lo apagan los de la casa solos'}${rain ? ', con ayuda de la lluvia' : ''}`, 'good');
}
/** Se quemó: de madera, no queda nada; de piedra, se va el techo. La familia queda sin techo y alguien le ofrece el suyo. */
function burnDown(s: Sim, f: Fire, st: { id: number; x: number; z: number; rot: number; design: number; owner: number; integrity: number; stock: Record<string, number | undefined> }, wood: boolean) {
  f.done = true;
  endFireDuties(s, f);
  const o = s.byId(f.owner);
  const helpers = thank(s, f, st);
  const fam = s.agents.filter(x => x.alive && x.home === st.id);
  if (!wood) {
    st.integrity = 0.3;
    for (const k of fam) remember(k, s.tick, 'Se nos quemó el techo; las paredes de piedra aguantaron', 0.8);
    s.log(`Se quema el techo de la casa de ${o?.name ?? '?'}; las paredes de piedra quedan en pie`, 'bad');
    return;
  }
  const d = s.designById(st.design);
  s.ruins.push({ x: st.x, z: st.z, rot: st.rot, w: d ? SIZE_W[d.size] : 3, t: s.tick, owner: st.owner });
  for (const k of fam) {
    k.home = 0; k.needs.social = clamp(k.needs.social + 0.3, 0, 1); remember(k, s.tick, 'Se nos quemó la casa: no quedó nada', 1, f.owner); feel(k, 'pena', 0.6, 'se le quemó la casa');
    life.chapter(s, k, 'se le quemó la casa', 0.85, 'incendio');
    life.addPlace(s, k, st.x, st.z, 'se nos quemó la casa', -0.8);
  }
  const real = s.structById(st.id);
  if (real) s.removeStruct(real);
  if (o) {
    const n = nw.report(s, 'incendio', o.id, 0, `se quemó la casa de ${o.name}`, 0.7, { ids: fam.map(k => k.id) });
    nw.tellKin(s, n, o);
    for (const id of f.noticed) { const w = s.byId(id); if (w) nw.learn(s, w, n, 0); }
  }
  s.log(`Se quema entera la casa de ${o?.name ?? '?'}${helpers.length ? `; ${helpers.length === 1 ? `${helpers[0].name} no pudo` : `${helpers.length} vecinos no pudieron`} apagarla` : '; nadie llegó a tiempo'}`, 'bad');
  // un techo prestado: el amigo (o el pariente) que más los quiere
  const adults = fam.filter(isAdult);
  if (!o || !adults.length) return;
  let best: Agent | null = null, bs = 0.45;
  for (const b of s.agents) {
    if (!b.alive || !isAdult(b) || !b.home || fam.includes(b) || noThink(b)) continue;
    const crowd = s.agents.filter(x => x.alive && x.home === b.home).length;
    const sc = (b.op.get(o.id)?.aff ?? 0) + b.traits.empatia * 0.6 + (adults.some(x => kinOf(x, b)) ? 0.8 : 0) - (crowd > 5 ? 0.4 : 0);
    if (sc > bs) { bs = sc; best = b; }
  }
  if (!best) return;
  for (const k of fam) { k.lodged = best.id; if (isAdult(k)) { nudge(k, best.id, { aff: 0.3, trust: 0.2, debt: 10 }); cs.grateful(s, k, best.id, `${best.name} les dio techo`, 0.55); } }
  remember(best, s.tick, `Les ofrecí mi casa a ${o.name} y los suyos: se les quemó la suya`, 0.7, o.id);
  life.chapter(s, best, `les dio techo a ${o.name} y los suyos cuando se les quemó la casa`, 0.6, 'techo');
  remember(o, s.tick, `${best.name} nos dio techo cuando se nos quemó la casa`, 0.9, best.id);
  s.log(`${best.name} les ofrece su casa a ${o.name} y los suyos mientras levantan otra`, 'social');
}
/** ¿Se le quemó la casa hace poco? (para levantarla en el mismo lugar, y para que los vecinos ayuden). */
export function burnedOut(s: Sim, ownerId: number): Ruin | undefined {
  return s.ruins.find(r => r.owner === ownerId && s.tick - r.t < TICKS_PER_DAY * 50);
}

// ------------------------------------------------------------------ para leer
/** Qué le pasa ahora (para el alma del aldeano). */
export function stateText(s: Sim, a: Agent): string {
  if (a.stranded && a.escort) return `En brazos de ${s.byId(a.escort)?.name ?? '?'}`;
  if (a.stranded) return gx(a, 'Náufrago, tendido en la playa', 'Náufraga, tendida en la playa');
  if (a.escort) return `${gx(a, 'Lo', 'La')} lleva ${s.byId(a.escort)?.name ?? '?'}`;
  if (a.lost) { const L = s.lost.find(x => x.id === a.id); return L?.kind === 'tobillo' ? 'Tobillo torcido, lejos de casa' : gx(a, 'Perdido', 'Perdida'); }
  if (bedridden(a)) return `En cama en casa de ${s.byId(a.guestOf)?.name ?? '?'}`;
  if (a.carrying) return `Carga a ${s.byId(a.carrying)?.name ?? '?'}`;
  if (a.lodged && !a.home) return `Duerme en lo de ${s.byId(a.lodged)?.name ?? '?'}`;
  return '';
}
/** Su compromiso más urgente, dicho en pocas palabras. */
export function dutyText(s: Sim, a: Agent): string {
  const t = topDuty(s, a);
  if (!t) return '';
  const d = t.d, w = s.byId(d.who)?.name ?? '?';
  switch (d.kind) {
    case 'buscar': return `Busca a ${w}`;
    case 'llevar': return `Lleva a ${w} a su casa`;
    case 'socorro': return 'Socorre a un náufrago';
    case 'avisar': return `Va a avisarle a ${w}`;
    case 'atender': return `Cuida a ${w}`;
    case 'devolver': return `Tiene la bolsa de ${w}`;
    case 'bolsa': return 'Busca su bolsa';
    case 'reclamar': return `Le reclama la bolsa a ${w}`;
    case 'reunion': { const g = s.gatherings.find(x => x.id === d.ref); return g ? gatherTitle(g) : ''; }
    case 'visita': return `Visitar a ${w}`;
    case 'tumba': return `Flores para ${s.graves.find(x => x.id === d.ref)?.name ?? w}`;
    case 'apagar': return `Apaga el fuego en lo de ${w}`;
    case 'agradecer': return `Agradecerle a ${w}`;
    case 'disculpa': return `Pedirle perdón a ${w}`;
    case 'ayudar': return `Prometió ayudar a ${w} con la obra`;
    case 'ensenar': return `Prometió enseñarle a ${w}`;
    case 'acompanar': return `Prometió pasar a ver a ${w}`;
    case 'cuna': return `Va a ver a ${w}, que llora`;
  }
  return '';
}
