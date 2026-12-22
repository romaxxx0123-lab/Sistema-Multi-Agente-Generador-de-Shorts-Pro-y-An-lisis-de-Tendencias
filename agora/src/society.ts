// Sociedad: palabra, rumor, mentira, violencia, conjura y poder.
import type { Sim } from './sim';
import { metLongEnough } from './landing';
import { Agent, opinion, nudge, remember, injure, isAdult, ageYears, Part, PARTS, learnChance, armStrength, partName, partHurt, feel } from './agent';
import { Know, KNOW, KNOW_LIST, BUILD, Item, ITEMS, add, SKind, canLearn } from './economy';
import { Structure, needsOf } from './structures';
import { designValue } from './design';
import { guardDog } from './animals';
import { clamp, dist, TICKS_PER_DAY, TICKS_PER_YEAR } from './core';
import * as nw from './news';
import * as cs from './conscience';
import * as life from './life';
import * as ch from './chatter';

export interface Gov {
  president: number; term: number; nextElection: number; electionOpen: boolean;
  candidates: number[]; votes: Map<number, number>; tax: number; treasury: number;
  laws: string[]; outlaws: Set<number>; guards: number[]; founded: number; scandals: number;
  since: number;                 // desde cuándo gobierna el presidente actual
  lastAct: number;               // último acto de gobierno (uno por día)
  shelved: Partial<Record<SKind, number>>;   // obras abandonadas por falta de material: hasta cuándo no se vuelven a encargar
}
export const newGov = (): Gov => ({
  president: 0, term: 0, nextElection: 0, electionOpen: false, candidates: [], votes: new Map(),
  tax: 0.08, treasury: 0, laws: [], outlaws: new Set(), guards: [], founded: 0, scandals: 0, since: 0, lastAct: -1e9, shelved: {},
});

export type PlotKind = 'paliza' | 'robo' | 'golpe';
export interface Plot {
  id: number; leader: number; target: number; kind: PlotKind; members: number[];
  secrecy: number; progress: number; born: number; done: boolean;
}

// ----------------------------------------------------------------- conversar
/** Hablar: afecto, rumores (ciertos o falsos), enseñanza y, a veces, conjura. */
export function converse(s: Sim, a: Agent, b: Agent, conspiring: boolean) {
  ch.begin(s, a, b);                                                     // si alguien mira, se anota de qué hablan (no cambia nada)
  a.needs.social = clamp(a.needs.social - 0.75, 0, 1);
  b.needs.social = clamp(b.needs.social - 0.55, 0, 1);
  a.lastTalk = s.tick; b.lastTalk = s.tick; a.lastTalkWith = b.id; b.lastTalkWith = a.id;
  s.talkTopic(a, b);                                                     // de qué hablan: la pena, la preocupación, un consejo

  const sim = 1 - (Math.abs(a.traits.empatia - b.traits.empatia) + Math.abs(a.traits.ambicion - b.traits.ambicion)) / 2;
  const warmth = 0.03 + sim * 0.05 + a.traits.empatia * 0.03;
  nudge(a, b.id, { aff: warmth, trust: 0.03 });
  nudge(b, a.id, { aff: warmth, trust: 0.03 });
  s.counters.talks++;

  // --- rumor sobre un tercero
  const juicy = a.mem.filter(m => m.other && m.other !== b.id && m.weight > 0.42 && !m.secret);
  if (juicy.length && ageYears(a) >= 6 && ageYears(b) >= 5 && s.rng.chance(0.65)) {
    const m = s.rng.pick(juicy);
    const third = s.byId(m.other);
    if (third) {
      const mine = opinion(a, third.id);
      const lying = mine.aff < -0.3 && s.rng.chance(0.06 + (1 - a.traits.empatia) * 0.22 + a.traits.codicia * 0.12);
      const claim = lying ? -0.5 - a.traits.agresion * 0.3 : clamp(mine.aff, -1, 1);
      const credit = clamp(0.25 + opinion(b, a.id).trust * 0.9, 0, 1);
      const c = ch.chat(); if (c) c.rumor = { x: third.id, lie: lying, claim, text: m.text };
      nudge(b, third.id, { aff: claim * credit * 0.3, trust: claim < 0 ? -0.08 * credit : 0.04 * credit });
      remember(b, s.tick, lying ? `${a.name} me contó algo feo de ${third.name}`
        : claim > 0.2 ? `${a.name} me habló bien de ${third.name}` : claim < -0.2 ? `${a.name} me habló mal de ${third.name}` : `${a.name} me habló de ${third.name}`, 0.45, third.id);
      if (lying) { s.counters.lies++; if (third.status > 15 && s.rng.chance(0.02)) s.log(`${a.name} difunde una calumnia sobre ${third.name}`, 'social'); }
      // la calumnia puede volver a oídos del calumniado (si el oyente le aprecia)
      if (lying && opinion(b, third.id).aff > 0.25 && s.rng.chance(0.35)) {
        third.suspects.set(a.id, Math.min(1, (third.suspects.get(a.id) ?? 0) + 0.45));
        nudge(third, a.id, { aff: -0.22, trust: -0.3 });
        nudge(third, b.id, { aff: 0.08, trust: 0.1 });
        remember(third, s.tick, `${b.name} me avisó: ${a.name} va hablando mal de mí`, 0.85, a.id);
        feel(third, 'enojo', 0.4, `${a.name} anda hablando mal de ${third.sex === 'f' ? 'ella' : 'él'}`, a.id);
        if (opinion(third, a.id).aff < -0.4) { third.grudge = a.id; }
      }
      // filtración de conjuras
      const plot = s.plots.find(p => !p.done && p.members.includes(a.id) && p.target === b.id);
      if (plot && s.rng.chance(0.18 * (1 - plot.secrecy))) leak(s, plot, b, a);
    }
  }

  teachKnowledge(s, a, b);
  if (conspiring) {
    const r = recruit(s, a, b), c = ch.chat(), p = s.plotById(a.plot);
    if (c && r && p) c.plot = { res: r, kind: p.kind, target: p.target };
  }

  // cortejo espontáneo entre afines
  if (!a.partner && !b.partner && a.sex !== b.sex && isAdult(a) && isAdult(b) && metLongEnough(s, a, b)) {
    const oa = opinion(a, b.id), ob = opinion(b, a.id);
    if (oa.aff > 0.4 && ob.aff > 0.35 && s.rng.chance(0.3)) {
      a.partner = b.id; b.partner = a.id;
      if (a.sex === 'f') a.house = b.house; else b.house = a.house;
      if (!a.home && b.home) a.home = b.home; else if (!b.home && a.home) b.home = a.home;
      s.log(`${a.name} y ${b.name} se juran compañía`, 'social');
      s.coupled(a, b);
      const c = ch.chat(); if (c) c.couple = true;
    }
  }
  // el rencor nace de la conversación
  if (opinion(a, b.id).aff < -0.6 && (!a.grudge || s.rng.chance(0.3))) { a.grudge = b.id; }
  ch.end();
}

/** El saber se contagia, pero de a poco: un oficio se aprende en varias lecciones, y los críos
 *  lo dominan recién a partir de los doce años. Nadie nace sabiendo hacer remedios. */
export function teachKnowledge(s: Sim, a: Agent, b: Agent): boolean {
  // a leer se aprende de chico: en la escuela o con los padres; entre adultos, en una charla, no
  const teachable = KNOW_LIST.filter(k => a.know.has(k) && !b.know.has(k) && canLearn(b.know, k)
    && (k !== 'escritura' || (b.parents.includes(a.id) && ageYears(b) < 16)));
  if (!teachable.length) return false;
  const started = teachable.filter(k => b.learning.has(k));
  const k = started.length ? s.rng.pick(started) : s.rng.pick(teachable);   // se sigue con lo que ya venía aprendiendo
  const c = ch.chat(); if (c && c.a === a.id && c.b === b.id) c.taught = k;
  const lesson = (0.12 + a.skills.retorica * 0.4 + opinion(b, a.id).trust * 0.3 + b.traits.curiosidad * 0.25) * 0.25
    * (a.know.has('escritura') ? 1.4 : 1)                                // quien sabe escribir enseña mejor
    * (s.knownAlive.has('imprenta') ? 1.3 : 1)                           // con libros impresos, se aprende más rápido
    * (k === 'escritura' ? 0.15 : 1);                                    // a leer se aprende en la escuela; de grande, muy de a poco
  const got = Math.min(1, (b.learning.get(k) ?? 0) + lesson);
  learnChance(a, 'retorica'); s.tryDiscover(a, 'retorica');
  if (got < 1 || ageYears(b) < 12) { b.learning.set(k, got); return false; }
  b.learning.delete(k);
  b.know.add(k);
  if (c && c.taught === k) c.done = true;
  remember(b, s.tick, `${a.name} me enseñó ${KNOW[k].label.toLowerCase()}`, 0.7, a.id);
  nudge(b, a.id, { aff: 0.1, trust: 0.12, debt: 4 });
  cs.grateful(s, b, a.id, `${a.name} le enseñó ${KNOW[k].label.toLowerCase()}`, 0.3);
  life.learned(s, b, KNOW[k].label.toLowerCase(), a.name);
  cs.proud(s, a, `le enseñó ${KNOW[k].label.toLowerCase()} a ${b.name}`, 0.15, '');
  s.log(`${a.name} enseña ${KNOW[k].label.toLowerCase()} a ${b.name}`, 'tech');
  s.counters.taught++;
  return true;
}

// ------------------------------------------------------------------ violencia
const strengthOf = (a: Agent) => (0.4 + a.skills.lucha * 1.5) * (0.5 + 0.5 * a.health)
  * (0.5 + 0.5 * armStrength(a))
  * (0.7 + a.traits.valor * 0.5) * ((a.inv.hacha ?? 0) > 0 ? 1.35 : 1) * (ageYears(a) < 16 ? 0.5 : ageYears(a) > 60 ? 0.7 : 1);

export function fight(s: Sim, att: Agent, def: Agent, reason: string) {
  if (att === def || !def.alive) return;
  const sa = strengthOf(att) * s.rng.range(0.7, 1.3);
  const sd = strengthOf(def) * s.rng.range(0.7, 1.3);
  const winner = sa >= sd ? att : def;
  const loser = sa >= sd ? def : att;
  const sev = clamp(0.18 + Math.abs(sa - sd) * 0.3 + winner.traits.agresion * 0.22, 0.1, reason === 'orden' ? 0.35 : 0.75);
  const part: Part = s.rng.pick(['codo der', 'codo izq', 'cabeza', 'torso', 'espalda', 'brazo izq', 'pierna der', 'mano der']);
  const kind = sev > 0.55 ? 'fractura' : 'golpe';
  injure(loser, kind, part, sev, s.day, winner.id);
  learnChance(att, 'lucha'); learnChance(def, 'lucha');

  nudge(loser, winner.id, { aff: -0.55, trust: -0.4, fear: 0.45 });
  nudge(winner, loser.id, { aff: -0.2, fear: -0.05 });
  loser.needs.miedo = clamp(loser.needs.miedo + 0.6, 0, 1);
  if (reason !== 'orden') feel(loser, 'enojo', 0.45, loser === att ? `${winner.name} le ganó la pelea` : `${winner.name} le pegó`, winner.id);
  if (reason !== 'orden' || loser.traits.agresion > 0.8) { loser.grudge = winner.id; }   // al detenido le queda miedo, no sed de venganza
  // quien ajusta cuentas y gana, se queda en paz por un tiempo: la rabia se descargó
  if (reason !== 'orden') { att.lastCrime = s.tick; if (winner === att && att.grudge === def.id) { att.grudge = 0; nudge(att, def.id, { aff: 0.3 }); } }
  remember(loser, s.tick, kind === 'fractura' ? `${winner.name} me fracturó ${partName(part)}` : `${winner.name} me dejó ${partHurt(part, 'golpeado', 'golpeada')}`, 1, winner.id);
  remember(winner, s.tick, `Le gané una pelea a ${loser.name}`, 0.8, loser.id);
  winner.fame += 1.5;
  if (reason !== 'orden') { att.crimes++; s.counters.fights++; }

  // lo que queda adentro: el que pegó sin razón, culpa (si tiene corazón); el que perdió delante de todos, vergüenza
  const watchers = s.agentsNear(def.x, def.z, 22, def.id).filter(w => w.id !== att.id);
  if (reason !== 'orden') {
    const hate = opinion(att, def.id).aff < -0.5;
    cs.wrong(s, att, def.id, `le pegó a ${def.name}`, 'haberle pegado', (hate ? 0.25 : 0.5) + (sev > 0.55 ? 0.2 : 0),
      `No tendría que haberle pegado a ${def.name}.`);
    if (watchers.length >= 2) cs.shame(s, loser, loser === att ? `perdió delante de todos la pelea que buscó con ${winner.name}` : `${winner.name} le pegó delante de todos`, 0.4,
      loser === att ? `Fui a buscar a ${winner.name} y me ganó, delante de todos.` : 'Me pegaron delante de todos. No quiero ni salir.');
    if (winner === att && att.traits.agresion > 0.6) cs.proud(s, att, `le ganó la pelea a ${def.name}`, 0.15, '');
    const n = nw.report(s, 'pelea', att.id, def.id, `${att.name} le pegó a ${def.name}`, 0.55, { tag: kind === 'fractura' ? 'grave' : '' });
    for (const w of watchers) nw.learn(s, w, n, 0);
    if (kind === 'fractura') { life.chapter(s, loser, `${winner.name} le fracturó ${partName(part)}`, 0.75, 'fractura'); life.addPlace(s, loser, loser.x, loser.z, `me pegó ${winner.name}`, -0.5); }
    life.shape(s, loser, 'valor', -0.03, `desde que ${winner.name} le pegó`, false, `desde que ${winner.name} me pegó`);
    life.shape(s, loser, 'agresion', 0.02, '', true);
  } else if (loser === def) cs.shame(s, def, 'lo detuvo la guardia', 0.5, 'Me detuvo la guardia, delante de todos.');
  const tone = reason === 'orden' ? 'gov' : 'war';
  s.log(`${att.name} agrede a ${def.name}${reason === 'orden' ? ' en nombre de la ley' : ''} — ${loser.name} queda con ${partHurt(part, kind === 'fractura' ? 'fracturado' : 'golpeado', kind === 'fractura' ? 'fracturada' : 'golpeada')}`, tone);
  if (reason !== 'orden') s.emit('pelea', def.x, def.z, `${att.name} y ${def.name}`, att.id);

  for (const w of s.agentsNear(def.x, def.z, 22, def.id)) {
    if (w.id === att.id) continue;
    if (reason === 'orden') { nudge(w, att.id, { fear: 0.1 }); continue; }     // la guardia hace su trabajo
    const sympathy = clamp(opinion(w, def.id).aff + 0.4, 0, 1);               // a quien le cae mal la víctima, le importa menos
    nudge(w, att.id, { aff: -0.22 * (0.5 + w.traits.empatia) * sympathy, fear: 0.25 });
    remember(w, s.tick, `Vi a ${att.name} golpear a ${def.name}`, 0.4 + 0.3 * sympathy, att.id);
    w.suspects.set(att.id, (w.suspects.get(att.id) ?? 0) + 0.4 * sympathy);
  }
  // la guardia detiene: multa al tesoro, cuenta saldada
  if (reason === 'orden' && winner === att) {
    const fine = Math.min(def.coins, 20);
    def.coins -= fine; s.gov.treasury += fine;
    def.crimes = 0; s.gov.outlaws.delete(def.id);
    remember(def, s.tick, `${att.name} me detuvo y pagué ${fine} monedas de multa`, 0.9, att.id);
    s.log(`${att.name} detiene a ${def.name}`, 'gov');
  }
  // al caído no se lo remata: la guardia lo detiene y la riña termina; sólo al muy violento se le va la mano
  if (loser.health <= 0.05) {
    if (reason !== 'orden' && winner.traits.agresion > 0.75 && s.rng.chance(0.5)) s.kill(loser, `heridas tras la pelea con ${winner.name}`);
    else { loser.health = 0.08; remember(winner, s.tick, `Dejé a ${loser.name} tirado y malherido`, 0.8, loser.id); }
  }
}

/** "la granja de Hesa", "mi casa": el lugar dicho como lo diría la gente, sin el nombre del estilo. */
function placeOf(st: Structure, owner?: Agent | null, mine = false): string {
  const noun = st.kind === 'choza' ? 'casa' : BUILD[st.kind].label.toLowerCase();
  if (mine) return `mi ${noun}`;
  return `${st.kind === 'choza' || BUILD[st.kind].fem ? 'la' : 'el'} ${noun}${owner ? ` de ${owner.name}` : ''}`;
}

export function rob(s: Sim, thief: Agent, target: Structure) {
  const owner = s.byId(target.owner);
  const dog = guardDog(s, target.x, target.z, target.owner);
  if (dog && s.rng.chance(0.6)) {
    thief.needs.miedo = clamp(thief.needs.miedo + 0.4, 0, 1);
    remember(thief, s.tick, `Me ladró ${dog.name}, el perro de ${owner ? owner.name : '?'}, y salí corriendo`, 0.6, target.owner);
    if (owner) remember(owner, s.tick, `${dog.name} espantó a alguien que rondaba ${placeOf(target, null, true)}`, 0.5);
    s.log(`${dog.name}, el perro de ${owner ? owner.name : '?'}, ladra y espanta a ${thief.name}, que quería robar`, 'social');
    return;
  }
  const items = (Object.keys(target.stock) as Item[]).filter(i => (target.stock[i] ?? 0) > 0);
  if (!items.length) return;
  const it = s.rng.pick(items);
  const n = Math.min(target.stock[it] ?? 0, s.rng.int(1, 4));
  add(target.stock, it, -n); add(thief.inv, it, n);
  thief.crimes++; thief.lastCrime = s.tick;
  s.counters.thefts++;
  remember(thief, s.tick, `Robé ${ITEMS[it].label.toLowerCase()} en ${placeOf(target, owner)}`, 0.6, target.owner, true);
  if (owner) cs.wrong(s, thief, owner.id, `le robó a ${owner.name}`, 'haberle robado', opinion(thief, owner.id).aff < -0.3 ? 0.2 : 0.45,
    `Le robé a ${owner.name}. Si se entera...`);
  const seen = s.agentsNear(target.x, target.z, 18, thief.id);
  if (seen.length) {
    cs.shame(s, thief, 'lo vieron robando', 0.55, 'Me vieron robar. Ahora todos van a saber.');
    if (owner) {
      life.chapter(s, thief, `lo vieron robar en lo de ${owner.name}`, 0.6, 'primerRobo');
      life.chapter(s, owner, `${thief.name} le robó`, 0.5, 'robado');
      life.shape(s, owner, 'codicia', 0.03, 'desde que le robaron', false, 'desde que me robaron');
    }
    if (owner) { const n = nw.report(s, 'robo', thief.id, owner.id, `${thief.name} robó en ${placeOf(target, owner)}`, 0.7); for (const w of seen) nw.learn(s, w, n, 0); }
    for (const w of seen) {
      nudge(w, thief.id, { aff: -0.3, trust: -0.35 });
      remember(w, s.tick, `Pillé a ${thief.name} robando en ${w === owner ? placeOf(target, null, true) : placeOf(target, owner)}`, 0.85, thief.id);
    }
    s.log(`${thief.name} es visto robando en ${placeOf(target, owner)}`, 'bad');
    if (owner) { nudge(owner, thief.id, { aff: -0.6, trust: -0.5 }); owner.grudge = thief.id; feel(owner, 'enojo', 0.5, `${thief.name} le robó`, thief.id); }
  } else {
    s.log(`Desaparece mercancía de ${placeOf(target, owner)}`, 'bad');
    if (owner && s.rng.chance(0.4)) owner.suspects.set(thief.id, (owner.suspects.get(thief.id) ?? 0) + 0.25);
  }
}

// ------------------------------------------------------------------- conjuras
let PID = 1;
export function resetPid(n = 1) { PID = n; }
export const peekPid = () => PID;

export function foundPlot(s: Sim, leader: Agent, target: number): Plot | null {
  if (leader.plot) return s.plotById(leader.plot) ?? null;
  const t = s.byId(target); if (!t || t.id === leader.id) return null;
  if (s.tick - leader.lastCrime < TICKS_PER_DAY * 20) return null;          // quien acaba de conspirar, por un tiempo se queda quieto
  // si ya hay una conjura contra esa persona, se suma a ella en vez de armar otra
  const open = s.plots.find(p => !p.done && p.target === target && !p.members.includes(leader.id));
  if (open) { open.members.push(leader.id); leader.plot = open.id; remember(leader, s.tick, `Me sumé a la conjura contra ${t.name}`, 0.9, target, true); return open; }
  const kind: PlotKind = t.role === 'presidente' && leader.traits.ambicion > 0.6 ? 'golpe'
    : leader.traits.codicia > 0.6 ? 'robo' : 'paliza';
  const p: Plot = { id: PID++, leader: leader.id, target, kind, members: [leader.id], secrecy: 0.75, progress: 0, born: s.tick, done: false };
  s.plots.push(p);
  leader.plot = p.id;
  remember(leader, s.tick, `Empecé a tramar un ${kind} contra ${t.name}`, 0.95, target, true);
  s.counters.plots++;
  return p;
}

/** Lo invita a una conjura. Devuelve qué pasó: entró, se negó (y quizás avisa), o apenas lo tanteó. */
export function recruit(s: Sim, a: Agent, b: Agent): 'si' | 'no' | 'tanteo' | '' {
  const p = s.plotById(a.plot);
  if (!p || p.done || p.members.includes(b.id) || p.target === b.id) return '';
  const t = s.byId(p.target); if (!t) return '';
  const ob = opinion(b, p.target);
  const trust = opinion(b, a.id).trust;
  const willing = (-ob.aff) * 1.3 + trust * 1.1 + b.traits.agresion * 0.6 + b.traits.ambicion * 0.4 - b.traits.empatia * 0.7 - ob.fear * 1.2;
  if (willing > 0.95 && !b.plot) {
    p.members.push(b.id); b.plot = p.id;
    p.secrecy = clamp(p.secrecy - 0.1, 0.1, 1);
    p.progress += 0.1;
    remember(b, s.tick, `Me uní a la conjura de ${a.name} contra ${t.name}`, 0.9, p.target, true);
    nudge(a, b.id, { trust: 0.15, aff: 0.1 });
    s.log(`Se urde algo contra ${t.name} — ${p.members.length} implicados`, 'social');
    return 'si';
  }
  p.progress += 0.02;
  if (willing < -0.3) {                       // le cuenta al objetivo
    remember(b, s.tick, `${a.name} quiere hacerle daño a ${t.name}`, 0.8, a.id);
    if (s.rng.chance(0.45)) leak(s, p, t, a);
    nudge(b, a.id, { aff: -0.2, trust: -0.25 });
    return 'no';
  }
  return 'tanteo';
}

export function leak(s: Sim, p: Plot, victim: Agent, source: Agent) {
  const leader = s.byId(p.leader); if (!leader) return;
  const knew = p.secrecy === 0 && victim.suspects.get(leader.id) === 1;   // ya lo sabía: otro se lo confirma
  victim.suspects.set(leader.id, 1);
  nudge(victim, leader.id, { aff: -0.5, trust: -0.6, fear: 0.3 });
  victim.needs.miedo = clamp(victim.needs.miedo + 0.5, 0, 1);
  if (!knew) remember(victim, s.tick, `Me enteré: ${leader.name} conspira contra mí`, 1, leader.id);
  nudge(victim, source.id, { aff: 0.15, trust: 0.2, debt: -6 });
  if (!knew) s.log(`${victim.name} descubre la conjura de ${leader.name}`, 'bad');
  p.secrecy = 0;
  if (victim.traits.valor > 0.6 && opinion(victim, leader.id).fear < 0.5) { victim.grudge = leader.id; }
}

export function advancePlots(s: Sim) {
  for (const p of s.plots) {
    if (p.done) continue;
    const leader = s.byId(p.leader), target = s.byId(p.target);
    if (!leader || !leader.alive || !target || !target.alive) { p.done = true; continue; }
    p.progress += 0.015 + p.members.length * 0.012 + leader.traits.ambicion * 0.01;
    if (p.secrecy > 0 && s.rng.chance(0.05 * p.members.length)) {
      p.secrecy = clamp(p.secrecy - 0.08, 0, 1);
      if (p.secrecy <= 0.1 && s.rng.chance(0.4)) {
        const src = s.byId(s.rng.pick(p.members)) ?? leader;
        leak(s, p, target, src);
      }
    }
    if (p.progress >= 1.3) {
      if (p.kind === 'paliza' && p.members.length < 2) { if (p.progress > 2.2) { p.done = true; leader.plot = 0; } continue; }   // nadie se sumó: se enfría
      execute(s, p);
    }
  }
  s.plots = s.plots.filter(p => !p.done || s.tick - p.born < TICKS_PER_DAY * 30);
}

export function execute(s: Sim, p: Plot) {
  const leader = s.byId(p.leader), target = s.byId(p.target);
  p.done = true;
  if (!leader || !target || !leader.alive || !target.alive) return;
  for (const m of p.members) { const a = s.byId(m); if (a) { a.plot = 0; a.lastCrime = s.tick; if (a.grudge === target.id && p.kind !== 'golpe') a.grudge = 0; } }
  if (dist(leader.x, leader.z, target.x, target.z) > 50) { p.progress = 0.9; p.done = false; return; }

  if (p.kind === 'golpe') {
    if (s.gov.president === target.id && p.members.length >= 3) {
      // la guardia defiende la presidencia: cuantos más guardias, más difícil el golpe
      const guards = s.gov.guards.map(id => s.byId(id)).filter((g): g is Agent => !!g && g.alive).length;
      if (!s.rng.chance(p.members.length / (p.members.length + guards * 1.5 + 1))) {
        s.log(`Fracasa el golpe de ${leader.name} contra ${target.name}: la guardia lo desbarata`, 'gov');
        for (const m of p.members) {
          const a = s.byId(m);
          if (a && a.alive) { a.crimes += 3; s.gov.outlaws.add(a.id); remember(a, s.tick, `Fracasó nuestro golpe contra ${target.name}`, 0.9, target.id, true); }
        }
        for (const x of s.agents) if (x.alive && x.id !== target.id) nudge(x, target.id, { trust: 0.03 });
        return;
      }
      // quien da el golpe se queda con el poder hasta que el pueblo vuelva a votar, dentro de un año
      s.log(`¡GOLPE! ${leader.name} derroca a ${target.name} con ${p.members.length} conjurados y toma el poder`, 'epic');
      target.role = 'plebeyo'; target.fame = Math.max(0, target.fame - 10);
      if (leader.role === 'guardia') s.gov.guards = s.gov.guards.filter(x => x !== leader.id);
      s.gov.president = leader.id; leader.role = 'presidente'; s.gov.since = s.tick; s.gov.scandals = 0;
      s.gov.electionOpen = false; s.gov.nextElection = s.tick + TICKS_PER_DAY * 72;
      for (const m of p.members) { const a = s.byId(m); if (a) { a.fame += 6; a.status += 8; } }
      for (const a of s.agents) if (a.alive) { nudge(a, leader.id, { fear: 0.3 }); remember(a, s.tick, `${leader.name} tomó el poder por la fuerza`, 0.9, leader.id); }
    } else {
      fight(s, leader, target, 'rencor');
    }
    return;
  }
  if (p.kind === 'robo') {
    const loot = Math.min(target.coins, Math.round(target.coins * 0.6));
    target.coins -= loot;
    const share = Math.floor(loot / Math.max(1, p.members.length));
    for (const m of p.members) { const a = s.byId(m); if (a) { a.coins += share; a.crimes++; } }
    remember(target, s.tick, `Me robaron ${loot} monedas`, 0.9, leader.id);
    s.log(`${target.name} es desplumado: ${loot} monedas`, 'bad');
    s.counters.thefts++;
    if (s.rng.chance(0.5)) leak(s, p, target, leader);
    return;
  }
  // paliza en grupo
  s.log(`Emboscan a ${target.name}: ${p.members.length} contra uno`, 'war');
  for (const m of p.members) {
    const a = s.byId(m);
    if (a && a.alive && target.alive) fight(s, a, target, 'rencor');
    if (target.health < 0.4 && leader.traits.agresion < 0.85) break;     // con la víctima en el suelo, la turba para
  }
  // la rabia se descargó: las demás conjuras contra la misma persona se disuelven
  for (const q of s.plots) if (!q.done && q.target === target.id) { q.done = true; for (const m of q.members) { const a = s.byId(m); if (a) a.plot = 0; } }
  for (const m of p.members) { const a = s.byId(m); if (a) { nudge(a, target.id, { aff: 0.25 }); if (a.grudge === target.id) a.grudge = 0; } }
}

// ------------------------------------------------------------------- política
export function recomputeStatus(s: Sim) {
  // la reputación de todos de una pasada: lo que cada uno piensa de los que conoce, sumado por persona
  let top = 0; for (const a of s.agents) if (a.id > top) top = a.id;
  const sum = new Float64Array(top + 1), cnt = new Int32Array(top + 1);
  for (const b of s.agents) {
    if (!b.alive) continue;
    for (const [id, o] of b.op) if (o.known > 0.05 && id !== b.id && id <= top) { sum[id] += o.aff; cnt[id]++; }
  }
  for (const a of s.agents) {
    if (!a.alive) continue;
    let prestige = 0;
    for (const id of a.owns) { const st = s.structById(id); if (st && st.built) prestige += BUILD[st.kind].prestige; }
    let skill = 0; for (const k in a.skills) { const v = a.skills[k as keyof typeof a.skills]; if (v > skill) skill = v; }
    a.status = clamp(a.coins * 0.05 + prestige * 1.4 + a.fame * 0.6 + skill * 4
      + (a.role === 'presidente' ? 25 : a.role === 'guardia' ? 5 : 0)
      + (cnt[a.id] ? sum[a.id] / cnt[a.id] : 0) * 10 - a.crimes * 2, -20, 999);
  }
}

export function maybeScheduleElection(s: Sim) {
  const hall = s.allStructs('ayuntamiento').find(st => st.built);
  if (!hall) return;
  if (!s.gov.founded) {
    s.gov.founded = s.tick;
    s.gov.nextElection = s.tick + TICKS_PER_DAY * 3;
    s.log('Se inaugura el AYUNTAMIENTO: habrá elecciones', 'epic');
  }
  if (!s.gov.electionOpen && s.gov.nextElection && s.tick >= s.gov.nextElection) openElection(s);
  if (s.gov.electionOpen && s.tick >= s.gov.nextElection + TICKS_PER_DAY * 2) closeElection(s);
}

export function openElection(s: Sim) {
  const pool = s.agents.filter(a => a.alive && isAdult(a) && a.know.has('gobierno'));
  if (pool.length < 3) { s.gov.nextElection = s.tick + TICKS_PER_DAY * 5; return; }
  const cands = pool.filter(a => a.traits.ambicion > 0.42)
    .sort((x, y) => (y.status + y.fame * 2) - (x.status + x.fame * 2)).slice(0, 4);
  if (cands.length < 2) { s.gov.nextElection = s.tick + TICKS_PER_DAY * 5; return; }
  s.gov.electionOpen = true;
  s.gov.candidates = cands.map(c => c.id);
  s.gov.votes = new Map();
  for (const a of s.agents) a.votedFor = 0;
  s.log(`ELECCIONES abiertas — candidatos: ${cands.map(c => `${c.name} ${c.house}`).join(', ')}`, 'gov');
}

export function castVote(s: Sim, voter: Agent) {
  if (!s.gov.electionOpen || voter.votedFor || !isAdult(voter)) return;
  let best = 0, bs = -Infinity;
  for (const id of s.gov.candidates) {
    const c = s.byId(id); if (!c) continue;
    const o = opinion(voter, id);
    // se vota por lo que uno piensa del candidato; la fama sólo pesa entre quienes no lo conocen
    let sc = o.aff * 3 + o.trust * 1.5 - o.fear * 1.2 + c.status * 0.01 + (o.known < 0.3 ? Math.min(c.fame, 30) * 0.04 : 0);
    // programa: el votante premia a quien resuelve su carencia
    if (voter.needs.hambre > 0.5 && (c.know.has('agricultura') || c.know.has('panaderia'))) sc += 1.1;
    if (voter.needs.dolor > 0.3 && c.know.has('medicina')) sc += 1.1;
    if (voter.coins < 5 && c.know.has('comercio')) sc += 0.6;
    if (voter.home === 0 && c.know.has('carpinteria')) sc += 0.5;
    if (c.crimes > 1) sc -= c.crimes * 0.5;
    if (c.id === voter.id) sc += 2.5;
    if (voter.parents.includes(id) || voter.children.includes(id) || voter.partner === id) sc += 1.5;
    if (c.house === voter.house) sc += 0.7;
    if (c.id === s.gov.president) sc -= Math.max(0, (s.tick - s.gov.since) / TICKS_PER_YEAR - 4) * 0.12;   // muchos años en el poder cansan
    sc += s.rng.range(-0.6, 0.6);
    if (sc > bs) { bs = sc; best = id; }
  }
  if (!best) return;
  voter.votedFor = best;
  s.gov.votes.set(best, (s.gov.votes.get(best) ?? 0) + 1);
  const c = s.byId(best);
  if (c) remember(voter, s.tick, `Voté por ${c.name}`, 0.4, best);
}

export function closeElection(s: Sim) {
  // los que no fueron a votar, votan igual el día del recuento (participación)
  for (const a of s.agents) if (a.alive && isAdult(a) && !a.votedFor && s.rng.chance(0.65)) castVote(s, a);
  let win = 0, wv = -1, total = 0;
  for (const [id, v] of s.gov.votes) { total += v; if (v > wv) { wv = v; win = id; } }
  s.gov.electionOpen = false;
  s.gov.nextElection = s.tick + TICKS_PER_DAY * 240;
  if (!win) return;
  const prev = s.byId(s.gov.president);
  if (prev && prev.id !== win) prev.role = 'plebeyo';
  const p = s.byId(win); if (!p) return;
  if (s.gov.president !== win) s.gov.since = s.tick;
  s.gov.president = win; s.gov.term++; s.gov.scandals = 0;
  p.role = 'presidente'; p.fame += 8;
  feel(p, 'alegria', 0.7, p.sex === 'f' ? 'la eligieron presidenta' : 'lo eligieron presidente');
  for (const c of s.gov.candidates) { const x = s.byId(c); if (x && x.alive && x.id !== win) { feel(x, 'pena', 0.3, 'perdió la elección'); cs.shame(s, x, 'perdió la elección', 0.25, `Perdí la elección contra ${p.name}.`); } }
  cs.proud(s, p, p.sex === 'f' ? 'la eligieron presidenta' : 'lo eligieron presidente', 0.5, `Me eligieron. Ahora a cumplir.`);
  life.chapter(s, p, `${p.sex === 'f' ? 'la eligieron presidenta' : 'lo eligieron presidente'}, con ${wv} de ${total} votos`, 0.9, 'presidencia');
  const n = nw.report(s, 'eleccion', p.id, 0, `${p.name} es ${p.sex === 'f' ? 'la nueva presidenta' : 'el nuevo presidente'}`, 0.6, { tag: 'mando' });
  s.log(`${p.name} ${p.house} es elegido PRESIDENTE con ${wv}/${total} votos (mandato ${s.gov.term})`, 'epic');
  for (const a of s.agents) {
    if (!a.alive) continue;
    if (a.votedFor) nw.learn(s, a, n, 0);                       // los que votaron se enteran en el recuento
    remember(a, s.tick, `${p.name} fue elegido presidente`, 0.8, win);
    if (a.votedFor === win) nudge(a, win, { aff: 0.1, trust: 0.08 });
    else if (a.votedFor) nudge(a, win, { aff: -0.05 });
  }
}

export function campaign(s: Sim, cand: Agent, voter: Agent) {
  const persuade = 0.06 + cand.skills.retorica * 0.3 + cand.traits.ambicion * 0.08;
  nudge(voter, cand.id, { aff: persuade, trust: persuade * 0.5 });
  learnChance(cand, 'retorica');
  if (cand.coins > 12 && cand.traits.codicia > 0.5 && s.rng.chance(0.3)) {   // compra de votos
    cand.coins -= 5; voter.coins += 5;
    nudge(voter, cand.id, { aff: 0.18, debt: 5 });
    remember(voter, s.tick, `${cand.name} me pagó por mi voto`, 0.7, cand.id, true);
  }
  if (!voter.votedFor && s.rng.chance(0.35)) castVote(s, voter);
}

/** El presidente gobierna: impuestos, obra pública, guardia y, si es corrupto, la caja. */
export function governAct(s: Sim, pres: Agent) {
  const g = s.gov;
  if (s.tick - g.lastAct < TICKS_PER_DAY) return;                    // se gobierna una vez por día
  g.lastAct = s.tick;
  if (g.laws.length > 20) g.laws.splice(0, g.laws.length - 20);     // el registro guarda los últimos decretos
  // impuestos según el ánimo del pueblo
  const poor = s.agents.filter(a => a.alive && a.coins < 4).length / Math.max(1, s.living());
  const comfy = 40 + 12 * s.living();                                 // con el tesoro lleno, se aflojan los impuestos
  g.tax = g.treasury > comfy * 3 ? 0 : clamp(0.06 + pres.traits.codicia * 0.18 - poor * 0.06 - (g.treasury > comfy ? 0.06 : 0)
    + (g.treasury < 60 + 2 * s.living() ? 0.05 : 0), 0.02, 0.3);              // con las arcas vacías, se aprieta un poco

  // obra pública que falte
  const want: SKind[] = ['pozo', 'mercado', 'panaderia', 'botica', 'almacen', 'monumento', 'escuela',
    'universidad', 'hospital', 'usina', 'torre', 'laboratorio', 'plataforma'];             // y lo que trae cada saber nuevo
  // una obra pública parada no traba a las demás: el tesoro compra en los depósitos lo que le falta; si en un año no avanzó,
  // se abandona (y esa obra no se vuelve a encargar por un tiempo)
  for (const st of [...s.structs]) {
    if (st.built || !BUILD[st.kind].public) continue;
    const idle = s.tick - (st.lastWork ?? st.founded);
    if (idle < TICKS_PER_DAY * 30) continue;
    s.procure(st);
    if (idle < TICKS_PER_YEAR) continue;
    const short = (Object.keys(needsOf(st)) as Item[]).map(it => ITEMS[it].label.toLowerCase()).join(', ');
    s.abandonSite(st);
    if (!st.replaces) g.shelved[st.kind] = s.tick + TICKS_PER_YEAR * 3;
    s.log(`${pres.name} abandona la obra ${BUILD[st.kind].fem ? 'de la' : 'del'} ${st.name.toLowerCase()}${short ? `: no hubo ${short}` : ''}`, 'gov');
  }
  // sólo lo que alguien sabe levantar y con lo que se pueda conseguir
  const busy = s.structs.some(st => !st.built && BUILD[st.kind].public && s.tick - (st.lastWork ?? st.founded) < TICKS_PER_DAY * 60);
  let site: Structure | null = null, tried = false;
  if (g.treasury >= 40 && !busy) {
    const keep = pres.draft;
    for (const k of want) {
      if (s.structs.some(st => st.kind === k) || (BUILD[k].know && !s.knownAlive.has(BUILD[k].know)) || (g.shelved[k] ?? 0) > s.tick) continue;
      const d = s.pickDesign(pres, k);
      if (!s.islandCanBuild(d)) continue;
      tried = true;
      site = s.foundSite(pres, d);                       // si no hay dónde levantarla, se prueba con la siguiente
      if (site) break;
    }
    if (!site) pres.draft = keep;
  }
  if (site) {
    for (const k of Object.keys(site.cost) as Item[]) add(site.delivered, k, Math.ceil((site.cost[k] ?? 0) * 0.5));
    g.treasury -= 40;
    s.log(`${pres.name} ordena una obra pública: ${site.name}`, 'gov');
    g.laws.push(`Obra pública: ${site.name}`);
  } else if (!tried && g.treasury >= 60 && !s.structs.some(st => !st.built && BUILD[st.kind].public)) {
    // agua cerca de cada barrio: si varias casas quedan lejos de todo pozo y de la orilla, un pozo entre ellas
    const wells = s.structs.filter(st => st.kind === 'pozo');
    const far = s.structs.filter(st => st.built && st.kind === 'choza' && !wells.some(w => dist(w.x, w.z, st.x, st.z) < 24) && s.world.waterDist(st.x, st.z) > 6);
    if (far.length >= 4 && wells.length < 2 + Math.floor(s.living() / 30)) {
      let core = far[0], cn = 0;
      for (const h of far) { const n = far.filter(o => dist(o.x, o.z, h.x, h.z) < 20).length; if (n > cn) { cn = n; core = h; } }
      const hood = far.filter(o => dist(o.x, o.z, core.x, core.z) < 20);
      const at = { x: hood.reduce((n, o) => n + o.x, 0) / hood.length, z: hood.reduce((n, o) => n + o.z, 0) / hood.length };
      const site = hood.length >= 3 ? s.foundSite(pres, s.pickDesign(pres, 'pozo'), at) : null;
      if (site) {
        for (const k of Object.keys(site.cost) as Item[]) add(site.delivered, k, Math.ceil((site.cost[k] ?? 0) * 0.5));
        g.treasury -= 40;
        s.log(`${pres.name} manda cavar un pozo para el barrio de ${s.byId(core.owner)?.name ?? 'las afueras'}`, 'gov');
        g.laws.push('Pozo de barrio');
      }
    }
  }
  // con el tesoro rebosante, la ciudad se embellece: se rehace lo público con lo mejor que se sabe hacer,
  // o se levanta otro monumento (sobre el solar de una casa abandonada, si hace falta). Jornal y material se pagan.
  if (g.treasury > comfy && !s.structs.some(st => !st.built && BUILD[st.kind].public)) {
    const keep = pres.draft;
    let best: { st: Structure; d: ReturnType<Sim['pickDesign']>; gain: number } | null = null;
    for (const st of s.structs) {
      if (!st.built || !BUILD[st.kind].public || st.kind === 'pozo') continue;
      if (s.tick - (st.done ?? st.founded) < TICKS_PER_YEAR * 6) continue;            // lo recién terminado no se rehace
      const d = s.pickDesign(pres, st.kind);
      const gain = d.prestige - (s.designById(st.design)?.prestige ?? 0);
      if (gain > 2 && (!best || gain > best.gain)) best = { st, d, gain };
    }
    pres.draft = keep;
    let site: Structure | null = null;
    if (best) {
      const old = best.st.name;
      site = s.publicReform(pres, best.st, best.d);
      if (site) s.log(`${pres.name} manda rehacer ${old.toLowerCase()}: será ${site.name.toLowerCase()}`, 'gov');
    } else if (s.structs.filter(st => st.kind === 'monumento').length < 1 + Math.floor(s.living() / 80)) {
      site = s.foundSite(pres, s.pickDesign(pres, 'monumento'), s.town);
    }
    if (site) {
      for (const k of Object.keys(site.cost) as Item[]) add(site.delivered, k, Math.ceil((site.cost[k] ?? 0) * 0.5));
      g.treasury -= Math.min(g.treasury - 200, Math.round(designValue(s.designById(site.design)!) * 0.6));
      g.laws.push(`Obra: ${site.name}`);
    }
  }
  // guardia
  if (g.treasury > 25 && g.guards.length < 2 + Math.floor(s.living() / 40)) {
    const cand = s.agents.filter(a => a.alive && isAdult(a) && a.role === 'plebeyo' && a.crimes === 0)
      .sort((x, y) => (y.skills.lucha + y.traits.valor) - (x.skills.lucha + x.traits.valor))[0];
    if (cand) {
      cand.role = 'guardia'; g.guards.push(cand.id); g.treasury -= 20;
      nudge(cand, pres.id, { aff: 0.2, trust: 0.15, debt: 10 });
      s.log(`${pres.name} nombra guardia a ${cand.name}`, 'gov');
    }
  }
  // proscritos
  for (const a of s.agents) {
    if (a.alive && a.crimes >= 3 && !g.outlaws.has(a.id)) {
      g.outlaws.add(a.id);
      if (a.role === 'guardia') { a.role = 'plebeyo'; g.guards = g.guards.filter(x => x !== a.id); }
      s.log(`${a.name} es declarado PROSCRITO por ${pres.name}`, 'gov');
      g.laws.push(`${a.name}, proscrito`);
    }
    if (a.alive && g.outlaws.has(a.id) && a.crimes < 3) g.outlaws.delete(a.id);
  }
  // corrupción
  if (pres.traits.codicia > 0.6 && g.treasury > 30 && s.rng.chance(0.06)) {
    const take = Math.round(g.treasury * 0.25);
    g.treasury -= take; pres.coins += take;
    remember(pres, s.tick, `Tomé ${take} monedas del tesoro`, 0.8, 0, true);
    if (s.rng.chance(0.25)) {
      g.scandals++;
      s.log(`ESCÁNDALO: ${pres.name} saquea el tesoro (${take} monedas)`, 'bad');
      for (const a of s.agents) if (a.alive && a.id !== pres.id) {
        nudge(a, pres.id, { aff: -0.3, trust: -0.4 });
        remember(a, s.tick, `${pres.name} robó del tesoro público`, 0.9, pres.id);
        if (a.traits.ambicion > 0.6 && s.rng.chance(0.3)) { a.grudge = pres.id; }
      }
      if (g.scandals >= 2) { s.gov.nextElection = Math.min(s.gov.nextElection, s.tick + TICKS_PER_DAY * 6); s.log('El pueblo exige elecciones anticipadas', 'gov'); }
    }
  }
}
