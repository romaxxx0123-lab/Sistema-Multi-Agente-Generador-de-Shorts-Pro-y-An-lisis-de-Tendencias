// La mente reflexiva: lo que hace que un aldeano no sólo reaccione, sino que piense.
// - Ánimo con causa: alegría, pena, enojo, inquietud, y también culpa, vergüenza, orgullo, envidia, gratitud y
//   esperanza (ver conscience.ts). Cambia lo que hace y cómo trata a los demás.
// - Sueños de vida (casa propia, un negocio, familia, aprender, el mando…), partidos en pasos concretos (el proyecto):
//   sabe qué le falta, cuánto avanzó y cuál es el próximo paso; si algo lo traba, lo concluye.
// - Plan del día: a la mañana decide qué piensa hacer y a qué hora (compromisos, promesas, trabajo, un paso del
//   proyecto, alguien querido que sabe que está mal); lo sigue salvo que algo urja más; a la noche hace el balance.
// - Reflexión: cada tantos días repasa lo vivido y saca conclusiones que mueven su conducta.
// - Voz interior: lo que piensa, en primera persona, en los momentos que importan.
// - El porqué de cada decisión, dicho en palabras, y charlas con tema (consolar, desahogarse, pedir consejo, contar
//   las noticias, prometer).
// Todo local y determinista: nada de modelos de lenguaje.
import type { Sim } from './sim';
import { Agent, AspKind, Aspiration, Belief, EmoKind, EMO_KINDS, isAdult, ageYears, opinion, nudge, remember, feel, worstInjury, partName } from './agent';
import { KNOW, Know, BUILD, SKind, SKIND_LIST } from './economy';
import { WALL } from './design';
import { TICKS_PER_DAY, DAYS_PER_YEAR, clamp, hourOf, isNight } from './core';
import { addDuty, dutyText, kinOf, gatherGo } from './events';
import * as nw from './news';
import * as cs from './conscience';
import * as life from './life';
import * as land from './landing';
import * as ch from './chatter';

/** Para experimentar: con la mente reflexiva apagada, los aldeanos sólo reaccionan (como antes). */
export const MIND = { on: true };
const gx = (a: Agent, m: string, f: string) => (a.sex === 'f' ? f : m);
const asleep = (a: Agent) => a.plan?.steps[a.plan.i]?.op === 'dormir';
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const unArt = (k: SKind) => `${BUILD[k].fem ? 'una' : 'un'} ${BUILD[k].label.toLowerCase()}`;
const elArt = (k: SKind) => `${BUILD[k].fem ? 'la' : 'el'} ${BUILD[k].label.toLowerCase()}`;
const delArt = (k: SKind) => `${BUILD[k].fem ? 'de la' : 'del'} ${BUILD[k].label.toLowerCase()}`;

// ------------------------------------------------------------------- voz interior
/** Un pensamiento suyo, en primera persona: lo último que pensó queda a la vista en la ficha. */
export function think(a: Agent, s: Sim, text: string) {
  if (!MIND.on || a.ageDays < DAYS_PER_YEAR * 3) return;                 // los bebés no piensan en palabras
  const last = a.inner[a.inner.length - 1];
  if (last && last.text === text) return;
  a.inner.push({ t: s.tick, text });
  if (a.inner.length > 8) a.inner.shift();
}
/** De "trabajar en su casa" a "trabajar en mi casa". */
export const firstPerson = (t: string) => t.replace(/\bsus\b/g, 'mis').replace(/\bsu\b/g, 'mi').replace(/\bcasarse\b/, 'casarme')
  .replace(/\bhacerse ver\b/, 'hacerme ver').replace(/^que (lo|la) respeten/, 'que me respeten').replace(/ \(lo prometió\)/, ' (se lo prometí)');
const whenWord = (h: number) => (h < 12 ? 'a la mañana' : h < 14.5 ? 'al mediodía' : h < 19 ? 'a la tarde' : 'a la noche');
/** El sueño dicho como algo que se hace: "una casa de piedra" → "tener una casa de piedra". */
export const dreamDo = (label: string) => (/^(un|una) /.test(label) ? `tener ${label}` : label);
/** Lo que piensa hacer hoy, dicho por él: "trabajar en la obra; después ir a la boda; a la tarde charlar con Falk". */
function daySpeech(a: Agent): string {
  let prev = '';
  return a.agenda.slice(0, 3).map((it, i) => {
    const w = whenWord(it.from), lead = !i ? '' : w === prev ? 'después ' : `${w} `;
    prev = w;
    return `${lead}${firstPerson(it.what)}`;
  }).join('; ');
}

// ------------------------------------------------------------------- ánimo
const DECAY: Record<EmoKind, number> = {
  alegria: 0.82, pena: 0.95, enojo: 0.86, inquietud: 0.8, culpa: 0.94, verguenza: 0.86, orgullo: 0.88, envidia: 0.92, gratitud: 0.9, esperanza: 0.9,
};
/** El ánimo se apaga con los días (la pena y la culpa, más despacio). */
export function moodDecay(a: Agent) {
  const e = a.emo;
  for (const k of EMO_KINDS) { e[k] *= DECAY[k]; if (e[k] < 0.05) { e[k] = 0; delete e.why[k]; delete e.about[k]; } }
}
function emoWord(a: Agent, s: Sim, k: EmoKind): string {
  const e = a.emo, who = e.about[k] ? s.byId(e.about[k]!)?.name : undefined;
  switch (k) {
    case 'alegria': return e[k] > 0.6 ? 'feliz' : gx(a, 'contento', 'contenta');
    case 'pena': return e[k] > 0.55 && /muri/.test(e.why.pena ?? '') ? 'de luto' : 'triste';
    case 'enojo': return `${gx(a, 'enojado', 'enojada')}${who ? ` con ${who}` : ''}`;
    case 'inquietud': return gx(a, 'preocupado', 'preocupada');
    case 'culpa': return 'con culpa';
    case 'verguenza': return gx(a, 'avergonzado', 'avergonzada');
    case 'orgullo': return gx(a, 'orgulloso', 'orgullosa');
    case 'envidia': return `con envidia${who ? ` de ${who}` : ''}`;
    case 'gratitud': return `${gx(a, 'agradecido', 'agradecida')}${who ? ` con ${who}` : ''}`;
    case 'esperanza': return gx(a, 'esperanzado', 'esperanzada');
  }
}
/** Cómo anda, con su causa: lo que más siente y, si pesa, lo segundo. */
export function moodText(a: Agent, s: Sim): string {
  const e = a.emo;
  const ks = EMO_KINDS.filter(k => e[k] >= 0.22).sort((p, q) => e[q] - e[p]);
  if (!ks.length) return gx(a, 'tranquilo', 'tranquila');
  const one = (k: EmoKind) => `${emoWord(a, s, k)}${e.why[k] ? `: ${e.why[k]}` : ''}`;
  if (ks.length > 1 && e[ks[1]] >= 0.3) return e.why[ks[1]] && e.why[ks[1]] === e.why[ks[0]] ? `${emoWord(a, s, ks[0])} y ${emoWord(a, s, ks[1])}: ${e.why[ks[0]]}` : `${one(ks[0])} · ${one(ks[1])}`;
  return one(ks[0]);
}
/** Cuánto empuja el ánimo cada meta: con pena se trabaja menos y se busca compañía; con vergüenza, se evita a la
 *  gente; la envidia empuja a progresar (o a la revancha, según el carácter); la culpa frena el robo y la venganza. */
function moodBias(a: Agent, goal: string): number {
  const e = a.emo, emu = cs.emulation(a);
  switch (goal) {
    case 'oficio': return -e.pena * 0.45 + e.alegria * 0.12 - e.inquietud * 0.1 + e.envidia * 0.25 * emu + e.esperanza * 0.15;
    case 'fundar': return -e.pena * 0.4 + e.alegria * 0.15 + e.envidia * 0.3 * emu + e.esperanza * 0.2 + e.orgullo * 0.08;
    case 'compania': return e.pena * 0.45 + e.inquietud * 0.2 - e.enojo * 0.1 - e.verguenza * 0.5 + e.orgullo * 0.12 + e.gratitud * 0.1;
    case 'vagar': return e.pena * 0.5 + e.verguenza * 0.35;
    case 'venganza': return e.enojo * 0.55 - e.culpa * 0.3;
    case 'pareja': case 'hijo': return e.alegria * 0.2 - e.pena * 0.6 + e.esperanza * 0.1;
    case 'robar': return e.enojo * 0.1 - e.alegria * 0.2 - e.culpa * 0.4 - e.verguenza * 0.3;
    case 'poder': return e.orgullo * 0.3 - e.verguenza * 0.6 + e.envidia * 0.15 * emu;
    default: return 0;
  }
}

// ------------------------------------------------------------- sueños de vida
/** Lo que vale la pena soñar con aprender: los saberes que cambian una vida (lo demás se aprende charlando). */
const LEARN_PREF: Know[] = ['escritura', 'medicina', 'herreria', 'vidrieria', 'arquitectura', 'gobierno'];
const ownHouse = (s: Sim, a: Agent) => s.structs.find(st => st.built && st.kind === 'choza' && st.owner === a.id);
function toLearn(a: Agent, s: Sim): Know | null {
  return LEARN_PREF.find(k => !a.know.has(k) && s.knownAlive.has(k) && KNOW[k].req.every(r => a.know.has(r))) ?? null;
}
function businessFor(a: Agent, s: Sim): SKind | null {
  const ok = SKIND_LIST.filter(k => BUILD[k].sells.length > 0 && !BUILD[k].public && k !== 'choza' && (!BUILD[k].know || a.know.has(BUILD[k].know!)));
  const voc = life.vocationShop(a);
  if (voc && ok.includes(voc)) return voc;                                  // lo que quiso ser de chico
  if (!ok.length) return null;
  const n = (k: SKind) => s.structs.filter(st => st.kind === k).length;
  // lo que hace falta en el pueblo (si lo concluyó), si no lo que menos hay
  const need = a.beliefs.find(b => b.kind === 'falta' && ok.includes(b.text as SKind))?.text as SKind | undefined;
  return need ?? ok.sort((p, q) => n(p) - n(q))[0];
}
export function teacherFor(a: Agent, s: Sim, k: Know): Agent | null {
  let best: Agent | null = null, bs = -Infinity;
  for (const b of s.agents) {
    if (!b.alive || b === a || !b.know.has(k) || !isAdult(b)) continue;
    const o = opinion(a, b.id), d = s.world.travel(a.x, a.z, b.x, b.z);
    const sc = o.aff + o.trust * 0.5 - d * 0.008 - o.fear * 2;
    if (sc > bs) { bs = sc; best = b; }
  }
  return best;
}
function candidates(a: Agent, s: Sim): (Aspiration & { sc: number })[] {
  const t = a.traits, y = ageYears(a), out: (Aspiration & { sc: number })[] = [];
  const add = (kind: AspKind, label: string, target: string, sc: number) => out.push({ kind, label, target, since: s.tick, sc });
  const own = ownHouse(s, a);
  if (!own) add('casa', 'tener su propia casa', '', 0.6 + t.ambicion * 0.4 + (a.partner ? 0.2 : 0));
  else {
    const d = s.designById(own.design);
    if (d && WALL[d.wall].tier < 2.4 && t.ambicion > 0.4 && s.knownAlive.has('mamposteria')) add('mejorCasa', 'una casa de piedra', '', t.ambicion);
  }
  const shops = a.owns.filter(id => { const st = s.structById(id); return !!st && BUILD[st.kind].sells.length > 0; }).length;
  const voc = life.vocationShop(a);
  if (!shops && (t.ambicion + t.industria > 1.0 || voc)) { const k = businessFor(a, s); if (k) add('negocio', `abrir ${unArt(k)}`, k, (t.ambicion + t.industria) * 0.6 + (k === voc ? 0.35 : 0)); }
  if (voc && BUILD[voc]?.know && !a.know.has(BUILD[voc].know!) && s.knownAlive.has(BUILD[voc].know!)) add('aprender', `aprender ${KNOW[BUILD[voc].know!].label.toLowerCase()}`, BUILD[voc].know!, 0.6 + t.curiosidad * 0.3);
  if (y < 42 && (!a.partner || !a.children.length)) add('familia', 'formar una familia', '', 0.5 + t.empatia * 0.5 - Math.max(0, y - 30) * 0.03);
  if (t.curiosidad > 0.5) { const k = toLearn(a, s); if (k) add('aprender', `aprender ${KNOW[k].label.toLowerCase()}`, k, t.curiosidad * 0.9); }
  if (t.ambicion > 0.7 && y >= 25 && s.structs.some(st => st.built && st.kind === 'ayuntamiento') && a.role !== 'presidente') add('mando', 'llegar a presidente', '', t.ambicion * 0.9 + a.status * 0.004);
  if (t.codicia > 0.6) add('fortuna', 'juntar una fortuna', String(a.coins + 120), t.codicia * 0.9);
  const kids = a.children.map(id => s.byId(id)).filter((k): k is Agent => !!k && k.alive && ageYears(k) < 12);
  if (kids.length && s.knownAlive.has('escritura') && !kids.every(k => k.know.has('escritura'))) add('letrasHijos', 'que sus hijos aprendan a leer', '', 0.5 + t.empatia * 0.4 + t.curiosidad * 0.3);
  if (t.ambicion > 0.5 && t.empatia > 0.5) add('respeto', gx(a, 'que lo respeten en el pueblo', 'que la respeten en el pueblo'), '', (t.ambicion + t.empatia) * 0.4);
  return out;
}
function achieved(a: Agent, s: Sim, asp: Aspiration): boolean {
  switch (asp.kind) {
    case 'casa': return !!ownHouse(s, a);
    case 'mejorCasa': { const h = ownHouse(s, a), d = h ? s.designById(h.design) : undefined; return !!d && WALL[d.wall].tier >= 2.4; }
    case 'negocio': return a.owns.some(id => { const st = s.structById(id); return !!st && st.built && (st.kind === asp.target || BUILD[st.kind].sells.length > 0); });
    case 'familia': return !!a.partner && a.children.some(c => s.byId(c)?.alive);
    case 'aprender': return a.know.has(asp.target as Know);
    case 'mando': return a.role === 'presidente';
    case 'fortuna': return a.coins >= Number(asp.target);
    case 'letrasHijos': { const ks = a.children.map(id => s.byId(id)).filter((k): k is Agent => !!k && k.alive && ageYears(k) >= 12 && ageYears(k) < 25); return ks.length > 0 && ks.every(k => k.know.has('escritura')); }
    case 'respeto': return a.status >= 45;
  }
}
function hopeless(a: Agent, s: Sim, asp: Aspiration): boolean {
  const years = (s.tick - asp.since) / (TICKS_PER_DAY * DAYS_PER_YEAR);
  if (asp.kind === 'familia') return ageYears(a) > 46 && !a.partner;
  if (asp.kind === 'aprender') return !s.knownAlive.has(asp.target as Know) || years > 20;
  if (asp.kind === 'mando') return years > 15 || ageYears(a) > 70;
  return years > 25;
}
/** Cada tantos días: ¿cumplió algún sueño? ¿se le fue alguno? ¿tiene uno nuevo? */
export function reviewDreams(a: Agent, s: Sim) {
  if (!isAdult(a)) return;
  for (const asp of [...a.aspir]) {
    if (achieved(a, s, asp)) {
      a.aspir = a.aspir.filter(x => x !== asp);
      a.achieved.push(asp.label);
      if (a.achieved.length > 6) a.achieved.shift();
      a.dreamAt = s.tick;
      feel(a, 'alegria', 0.6, `cumplió su sueño: ${asp.label}`);
      cs.proud(s, a, `cumplió su sueño: ${asp.label}`, 0.45, `Lo logré: ${firstPerson(dreamDo(asp.label))}. Tanto tiempo detrás de esto.`);
      remember(a, s.tick, `Cumplí lo que tanto quería: ${asp.label}`, 1);
      life.chapter(s, a, `cumplió su sueño: ${dreamDo(asp.label)}`, 0.8, 'sueno');
      life.shape(s, a, 'ambicion', 0.03, 'desde que cumplió su sueño', false, 'desde que cumplí mi sueño');
      if (asp.kind !== 'fortuna' && asp.kind !== 'respeto') s.log(`${a.name} cumple su sueño: ${asp.label}`, 'good');
      // se sabe (y se cuenta): lo que no se anuncia solo, como una casa terminada
      if (asp.kind !== 'casa' && asp.kind !== 'negocio' && asp.kind !== 'mando') {
        const n = nw.report(s, 'logro', a.id, 0, `${a.name} cumplió su sueño: ${asp.label}`, 0.4, { tag: `sueno:${asp.kind}` });
        nw.tellKin(s, n, a);
      }
    } else if (hopeless(a, s, asp)) {
      a.aspir = a.aspir.filter(x => x !== asp);
      feel(a, 'pena', 0.35, `renunció a ${asp.label}`);
      remember(a, s.tick, `Ya no voy a lograr ${asp.label}`, 0.7);
      life.chapter(s, a, `renunció a ${dreamDo(asp.label)}`, 0.5, 'renuncia');
      life.shape(s, a, 'ambicion', -0.04, `desde que renunció a ${dreamDo(asp.label)}`, false, `desde que renuncié a ${firstPerson(dreamDo(asp.label))}`);
      think(a, s, `Ya está: no voy a ${asp.label.startsWith('que ') ? 'lograr ' : ''}${firstPerson(dreamDo(asp.label))}. Hay cosas que no son para uno.`);
    }
  }
  const want = ageYears(a) < 55 ? 2 : 1;
  if (a.aspir.length >= want || s.tick - a.dreamAt < TICKS_PER_DAY * DAYS_PER_YEAR) return;   // un sueño nuevo, cada tanto
  const c = candidates(a, s).filter(x => !a.aspir.some(y => y.kind === x.kind) && !a.achieved.includes(x.label))
    .map(x => ({ ...x, sc: x.sc + s.rng.range(0, 0.3) + (a.emo.envidia > 0.3 && cs.emulation(a) >= 0.5 && (x.kind === 'casa' || x.kind === 'mejorCasa' || x.kind === 'negocio') ? 0.2 : 0) }))
    .sort((p, q) => q.sc - p.sc)[0];
  if (!c || c.sc < 0.55) return;
  a.aspir.push({ kind: c.kind, label: c.label, target: c.target, since: s.tick });
  a.dreamAt = s.tick;
  remember(a, s.tick, `Sueño con ${c.label}`, 0.5);
  think(a, s, `Algún día voy a ${c.label.startsWith('que ') ? `lograr ${firstPerson(c.label)}` : firstPerson(dreamDo(c.label))}.`);
}
const wants = (a: Agent, k: AspKind) => a.aspir.find(x => x.kind === k);
/** Cuánto empujan sus sueños cada meta. */
function dreamBias(a: Agent, goal: string, s: Sim, only?: Aspiration): number {
  let b = 0;
  for (const asp of only ? [only] : a.aspir) {
    switch (asp.kind) {
      case 'casa': if (goal === 'cobijo' || goal === 'fundar') b += 0.25; else if (goal === 'oficio') b += 0.08; break;
      case 'mejorCasa': if (goal === 'fundar') b += 0.35; break;
      case 'negocio': if (goal === 'fundar') b += 0.4; else if (goal === 'oficio') b += 0.08; break;
      case 'familia': if (goal === 'pareja') b += 0.35; else if (goal === 'hijo') b += 0.3; break;
      case 'aprender': if (goal === 'compania') b += 0.15; break;
      case 'mando': if (goal === 'poder') b += 0.35; else if (goal === 'compania') b += 0.08; break;
      case 'fortuna': if (goal === 'oficio') b += 0.25; break;
      case 'letrasHijos': if (goal === 'compania' && a.know.has('escritura')) b += 0.12; break;
      case 'respeto': if (goal === 'oficio') b += 0.05; break;
    }
  }
  return b;
}
/** ¿Quiere levantar este tipo de edificio porque lo sueña, o porque concluyó que hace falta? */
export function buildWish(a: Agent, kind: SKind): number {
  let b = 0;
  if (wants(a, 'negocio')?.target === kind) b += 1.1;
  if (a.beliefs.some(x => x.kind === 'falta' && x.text === kind)) b += 0.5;
  return b;
}
/** Con el sueño de una casa de piedra, se conforma con menos mejora para rehacer la suya. */
export const reformThreshold = (a: Agent) => (wants(a, 'mejorCasa') ? 1.2 : 2.5);

// ------------------------------------------------------------- el proyecto: el sueño, en pasos
export interface PStep { label: string; done: boolean; prog: number; }
export interface Project { asp: Aspiration; steps: PStep[]; prog: number; next: PStep | null; blocked: string; learn: Know | null; }
/** La pareja posible: con quién se lleva mejor, entre los que están solos. */
function crush(a: Agent, s: Sim): { b: Agent; aff: number } | null {
  let best: Agent | null = null, ba = 0.05;
  for (const [id, o] of a.op) {
    if (o.aff <= ba) continue;
    const b = s.byId(id);
    if (!b || !b.alive || b.sex === a.sex || b.partner || !isAdult(b) || kinOf(a, b) || Math.abs(ageYears(a) - ageYears(b)) > 18) continue;
    best = b; ba = o.aff;
  }
  return best ? { b: best, aff: ba } : null;
}
/** Qué le falta para su sueño principal, paso por paso, y cuánto avanzó. */
export function projectOf(a: Agent, s: Sim): Project | null {
  const asp = a.aspir[0];
  if (!asp) return null;
  const steps: PStep[] = [];
  let blocked = '', learn: Know | null = null;
  const add = (label: string, done: boolean, prog = 0) => steps.push({ label, done, prog: done ? 1 : clamp(prog, 0, 0.99) });
  const learnStep = (k: Know) => { if (!a.know.has(k) && !learn) learn = k; add(`aprender ${KNOW[k].label.toLowerCase()}`, a.know.has(k), a.learning.get(k) ?? 0); };
  const site = (pred: (kind: SKind, replaces?: number) => boolean) => s.structs.find(st => !st.built && st.owner === a.id && pred(st.kind, st.replaces));
  switch (asp.kind) {
    case 'casa': {
      const own = ownHouse(s, a), st = site(k => k === 'choza');
      if (!own && !st && s.landFull) blocked = 'no queda tierra libre cerca del pueblo';
      add(blocked ? 'encontrar dónde levantarla (no queda tierra libre)' : 'encontrar dónde levantarla', !!own || !!st);
      add('levantarla', !!own, st ? st.progress / st.work : 0);
      add('mudarse', !!own && a.home === own.id);
      break;
    }
    case 'mejorCasa': {
      learnStep('mamposteria');
      const home = a.home ? s.structById(a.home) : undefined;
      const st = home ? site((_k, r) => r === home.id) : undefined;
      const d = home ? s.designById(home.design) : undefined;
      add('rehacer la casa en piedra', !!d && WALL[d.wall].tier >= 2.4 && home?.owner === a.id, st ? st.progress / st.work : 0);
      break;
    }
    case 'negocio': {
      const k = asp.target as SKind;
      const need = BUILD[k]?.know;
      if (need) learnStep(need);
      const st = site(x => x === k);
      const open = a.owns.some(id => { const x = s.structById(id); return !!x && x.built && BUILD[x.kind].sells.length > 0; });
      if (!st && !open && s.landFull) blocked = 'no queda tierra libre cerca del pueblo';
      add(`levantar ${elArt(k)}${blocked ? ' (no queda tierra libre)' : ''}`, open, st ? st.progress / st.work : 0);
      add(`abrir${BUILD[k].fem ? 'la' : 'lo'} al público`, open);
      break;
    }
    case 'familia': {
      const c = crush(a, s);
      const partner = a.partner ? s.byId(a.partner) : undefined;
      add(c && !partner ? `conocer a alguien (${c.b.name})` : 'conocer a alguien', !!partner || (!!c && c.aff >= 0.3), c ? c.aff / 0.3 : 0);
      add('formar pareja', !!partner, c ? c.aff / 0.45 : 0);
      add('tener un hijo', a.children.some(id => s.byId(id)?.alive), a.pregnant || partner?.pregnant ? 0.6 : 0);
      break;
    }
    case 'aprender': {
      const k = asp.target as Know;
      const t = a.know.has(k) ? null : teacherFor(a, s, k);
      add(t ? `encontrar quién le enseñe (${t.name})` : 'encontrar quién le enseñe', !!t || a.know.has(k));
      learnStep(k);
      break;
    }
    case 'mando': {
      let known = 0, adults = 0;
      for (const b of s.agents) if (b.alive && b !== a && isAdult(b)) { adults++; if ((b.op.get(a.id)?.known ?? 0) > 0.3) known++; }
      const want = Math.max(4, adults * 0.5);
      add(gx(a, 'que lo conozca la gente', 'que la conozca la gente'), known >= want, known / want);
      add('ganarse el respeto', a.status >= 35, a.status / 35);
      add('ganar una elección', a.role === 'presidente');
      break;
    }
    case 'fortuna': add(`juntar ${asp.target} monedas (tiene ${a.coins})`, a.coins >= Number(asp.target), a.coins / Math.max(1, Number(asp.target))); break;
    case 'letrasHijos': {
      if (!a.know.has('escritura') && !s.structs.some(st => st.built && st.kind === 'escuela')) learnStep('escritura');
      const kids = a.children.map(id => s.byId(id)).filter((k): k is Agent => !!k && k.alive && ageYears(k) >= 5 && ageYears(k) < 16);
      const got = kids.reduce((n, k) => n + (k.know.has('escritura') ? 1 : (k.learning.get('escritura') ?? 0)), 0);
      add('que los chicos aprendan', kids.length > 0 && kids.every(k => k.know.has('escritura')), kids.length ? got / kids.length : 0);
      break;
    }
    case 'respeto': add('ganarse el respeto del pueblo', a.status >= 45, a.status / 45); break;
  }
  const prog = steps.length ? steps.reduce((n, x) => n + x.prog, 0) / steps.length : 0;
  return { asp, steps, prog, next: steps.find(x => !x.done) ?? null, blocked, learn };
}

// ------------------------------------------------------------- plan del día
const labelOf = (s: Sim, id: number) => s.byId(id)?.name ?? '?';
/** A la mañana: qué piensa hacer hoy, y a qué hora. Compromisos y promesas, trabajo, un paso del proyecto, los afectos. */
export function planDay(a: Agent, s: Sim) {
  a.agenda = []; a.agendaDay = s.day;
  if (ageYears(a) < 13) return;
  const add = (from: number, to: number, goal: string, what: string, who = 0, ref = 0) => a.agenda.push({ from, to, goal, what, who, done: false, ref });
  const day0 = s.tick - (s.tick % TICKS_PER_DAY);
  // 1) los compromisos y lo prometido, a su hora
  for (const d of a.duties) {
    if (d.kind === 'reunion') {
      const g = s.gatherings.find(x => x.id === d.ref);
      if (g && !g.done && g.start >= day0 && g.start < day0 + TICKS_PER_DAY)
        add(Math.max(6, hourOf(g.start) - 0.75), hourOf(g.end) || 24, 'deber', g.kind === 'boda' && g.who.includes(a.id) ? 'casarse' : gatherGo(g, a), d.who, g.id);
    } else if (d.kind === 'visita') add(10, 13, 'deber', `visitar a ${labelOf(s, d.who)}`, d.who);
    else if (d.kind === 'tumba') add(9, 12, 'deber', `llevarle flores a ${s.graves.find(x => x.id === d.ref)?.name ?? '?'}`, d.who);
    else if (d.kind === 'devolver') add(8, 12, 'deber', `devolverle la bolsa a ${labelOf(s, d.who)}`, d.who);
    else if (d.kind === 'agradecer') add(16, 19.5, 'deber', `llevarle un regalo a ${labelOf(s, d.who)}`, d.who);
    else if (d.kind === 'atender') add(7, 21, 'deber', `cuidar a ${labelOf(s, d.who)}`, d.who);
    else if (d.kind === 'disculpa') add(10, 18, 'deber', `pedirle perdón a ${labelOf(s, d.who)}`, d.who);
  }
  for (const p of a.promesas) {
    if (p.from >= day0 + TICKS_PER_DAY || p.until < s.tick) continue;
    const b = labelOf(s, p.to);
    if (p.kind === 'ayudar') add(Math.max(8, hourOf(Math.max(p.from, s.tick))), 15, 'deber', `darle una mano a ${b} con ${p.what === 'su casa' ? 'la casa' : p.what} (lo prometió)`, p.to);
    else if (p.kind === 'ensenar') add(17, 21, 'deber', `enseñarle ${p.what} a ${b} (lo prometió)`, p.to);
    else add(17, 21, 'deber', `pasar a ver a ${b} (lo prometió)`, p.to);
  }
  // 2) el trabajo (el que es trabajador empieza antes y termina después)
  if (a.role === 'presidente') add(9, 12, 'poder', 'presidir el ayuntamiento');
  else if (a.role === 'guardia' && s.gov.outlaws.size) add(8, 17, 'orden', 'perseguir a los proscritos');
  else if (isAdult(a) && !a.home && land.campOn(s) && !a.owns.some(id => !s.structById(id)?.built)) {
    // los primeros días, sin techo ni obra: conocer la isla, juntar, decidirse; a la tarde, al fuego
    if (land.scouting(s)) { add(8.5, 12.5, 'reconocer', 'recorrer la isla'); add(12.5, 17, 'oficio', 'juntar leña y comida'); }
    else if (s.tick >= a.settle - 4) { add(7, 10, 'cobijo', 'elegir dónde levantar su choza'); add(10, 17, 'oficio', 'juntar lo que haga falta'); }
    else add(7, 17, 'oficio', 'juntar leña y comida');
    add(17.5, 21.5, 'campamento', 'volver al fuego');
  } else if (isAdult(a)) {
    const job = a.job ? s.structById(a.job.at) : undefined;
    const shop = a.owns.map(id => s.structById(id)).find(st => !!st && st.built && BUILD[st.kind].sells.length > 0);
    const site = a.owns.map(id => s.structById(id)).find(st => !!st && !st.built);
    const what = site ? `trabajar en la obra ${site.kind === 'choza' ? 'de su casa' : delArt(site.kind)}`
      : shop ? `atender su ${BUILD[shop.kind].label.toLowerCase()}`
        : job ? `trabajar en ${elArt(job.kind)} de ${labelOf(s, job.owner)}` : 'trabajar';
    const t = a.traits, extra = wants(a, 'fortuna') ? 1 : 0;
    add(7 + Math.round((1 - t.industria) * 2), 12 + Math.round(t.industria * 5) + extra, 'oficio', what);
  }
  // 3) el próximo paso de su proyecto
  const pr = projectOf(a, s);
  if (pr && pr.next && !pr.blocked) {
    const asp = pr.asp;
    if (pr.learn) {
      const t = teacherFor(a, s, pr.learn);
      if (t && t.alive) add(18, 20.5, 'compania', `ir a aprender ${KNOW[pr.learn].label.toLowerCase()} con ${t.name}`, t.id);
    } else if (asp.kind === 'familia') {
      if (!a.partner) { const c = crush(a, s); add(18, 20.5, 'pareja', c ? `ir a ver a ${c.b.name}` : 'buscar pareja', 0); }
    } else if (asp.kind === 'mando') {
      if (s.structs.some(st => st.built && st.kind === 'ayuntamiento')) add(17, 19, 'poder', 'hacerse ver en el ayuntamiento');
    } else if (asp.kind === 'letrasHijos' && a.know.has('escritura')) {
      const k = a.children.map(id => s.byId(id)).find(c => !!c && c.alive && ageYears(c) >= 5 && ageYears(c) < 16 && !c.know.has('escritura'));
      if (k) add(19, 21, 'compania', `enseñarle a leer a ${k.name}`, k.id);
    } else if ((asp.kind === 'negocio' || asp.kind === 'mejorCasa' || asp.kind === 'casa') && !a.owns.some(id => !s.structById(id)?.built) && a.home)
      add(14, 18, 'fundar', asp.kind === 'negocio' ? `empezar ${asp.label.replace(/^abrir /, '')}` : asp.kind === 'casa' ? 'empezar su casa' : 'rehacer su casa en piedra');
  }
  // 4) los afectos: alguien querido que sabe que está mal (porque se enteró, o porque vive con él); si no, un amigo
  let sad: Agent | null = null, bs = 0.35, why = '';
  const trouble = nw.troubles(s, a);                // de quiénes sabe que andan mal (una pasada por lo que sabe)
  if (trouble.size) for (const [id, o] of a.op) {
    const t = trouble.get(id); if (!t) continue;
    const b = s.byId(id);
    if (!b || !b.alive || b.home === a.home) continue;
    if (!t.grief && !(b.emo.pena + b.emo.inquietud > 0.3)) continue;
    const sc = o.aff + (kinOf(a, b) ? 0.5 : 0);
    if (sc > bs) { bs = sc; sad = b; why = t.grief ? `murió ${labelOf(s, t.grief.who)}` : 'está enfermo'; }
  }
  const family = a.home && s.agents.some(b => b !== a && b.alive && b.home === a.home);   // a las 19, la cena
  const busy = (from: number, to: number) => a.agenda.some(it => it.from < to && it.to > from);
  if (sad && !a.promesas.some(p => p.to === sad!.id)) add(17.5, 19.5, 'compania', `acompañar a ${sad.name} (${why})`, sad.id);
  else if (!sad && (a.needs.social > 0.35 || a.traits.empatia > 0.6)) {
    const f = a.beliefs.find(x => x.kind === 'amigo' && s.byId(x.about)?.alive && s.byId(x.about)?.home !== a.home);
    if (f && !busy(17.5, 19)) add(17.5, 19.5, 'compania', `charlar con ${labelOf(s, f.about)}`, f.about);
  }
  // 5) un rato para sí, si la tarde queda libre (si hay cena en familia, después de cenar)
  if (a.pastime && isAdult(a)) { const [f0, t0] = family ? [20, 21.5] : [18, 20.5]; if (!busy(f0, t0)) add(f0, t0, 'ocio', life.pastimeText(a)); }
  a.agenda.sort((p, q) => p.from - q.from);
  if (a.agenda.length) think(a, s, `Hoy: ${daySpeech(a)}.`);
}
/** El plan del día empuja lo que tenía pensado hacer a esta hora. */
function agendaBias(a: Agent, goal: string, h: number): number {
  for (const it of a.agenda) if (!it.done && it.goal === goal && h >= it.from && h < it.to) return it.what.startsWith('acompañar') ? 0.65 : 0.3;   // al que está de luto no se lo deja plantado
  return 0;
}
/** ¿A quién pensaba ver ahora? (para la charla) */
export function intentWho(a: Agent, s: Sim, goal: string): number {
  const h = hourOf(s.tick);
  return a.agenda.find(it => !it.done && it.goal === goal && it.who && h >= it.from && h < it.to)?.who ?? 0;
}
/** Terminó algo: si era lo que tenía pensado, se tacha; si era una promesa, la cumplió. */
export function planDone(a: Agent, s: Sim, goal: string, dutyWho = 0, dutyKind = '') {
  if (dutyKind === 'ayudar' || dutyKind === 'ensenar' || dutyKind === 'acompanar') cs.keepPromise(s, a, dutyKind, dutyWho);
  const h = hourOf(s.tick);
  const it = a.agenda.find(x => !x.done && x.goal === goal && h >= x.from - 1 && h < x.to + 1
    && (!x.who || (goal === 'compania' ? a.lastTalkWith === x.who && s.tick - a.lastTalk < 8 : goal === 'deber' ? dutyWho === x.who : true)));
  if (it) it.done = true;
}
/** A la noche: el balance del día. */
export function reviewDay(a: Agent, s: Sim) {
  a.reviewed = s.day;
  if (!a.agenda.length) return;
  for (const it of a.agenda) {
    if (it.done) continue;
    if (it.goal === 'oficio') { it.done = true; continue; }   // el trabajo se hace a ratos: no se anota como deuda del día
    if (it.ref) {                                            // el velorio o la boda: ¿fue?
      const g = s.gatherings.find(x => x.id === it.ref);
      if (!g || g.came.has(a.id) || !g.done) it.done = true; // fue, o todavía no terminó (no cuenta como falta)
    } else if (it.goal === 'deber' && !a.duties.some(d => d.who === it.who)) it.done = true;   // cumplido a otra hora
  }
  const missed = a.agenda.filter(it => !it.done);
  if (!missed.length) { feel(a, 'alegria', 0.06, 'hizo todo lo que tenía pensado'); think(a, s, 'Hoy hice todo lo que tenía pensado.'); return; }
  const m = missed.find(it => it.who) ?? missed[0];
  const what = firstPerson(m.what.replace(/ \(lo prometió\)$/, ''));
  const again = a.inner.some(t => t.text.includes(`no pude ${what}`));
  think(a, s, m.ref ? `No pude ${what}.` : again ? `Otra vez no pude ${what}. Tengo que hacerme el tiempo.` : `Hoy no pude ${what}. Mañana será.`);
  if (m.who) remember(a, s.tick, `Hoy no pude ${m.what}`, 0.3, m.who);
}

// ------------------------------------------------------------------ reflexión
/** Cada tantos días, antes de dormirse, repasa lo vivido: saca conclusiones que después cambian lo que hace. */
export function reflect(a: Agent, s: Sim) {
  a.lastReflect = s.tick;
  if (!isAdult(a)) return;
  const prev = a.beliefs;
  const out: Belief[] = [];
  const keep = (b: Belief, memo: string, w = 0.5) => {
    const old = prev.find(x => x.kind === b.kind && x.about === b.about && x.text === b.text);
    if (!old) { remember(a, s.tick, memo, w, b.about); think(a, s, `${memo}.`); }
    out.push(old ?? b);
  };
  // la gente: amigos de verdad, gente de la que no se fía, a quién le tiene miedo, a quién le debe
  const people: { b: Agent; o: ReturnType<typeof opinion> }[] = [];
  for (const [id, o] of a.op) { const b = s.byId(id); if (b && b.alive && b !== a && o.known > 0.15) people.push({ b, o }); }
  people.sort((p, q) => q.o.aff - p.o.aff);
  for (const { b } of people.filter(x => x.o.aff > 0.6 && x.o.trust > 0.4).slice(0, 3))
    keep({ kind: 'amigo', about: b.id, text: `${b.name} es ${gx(b, 'un amigo', 'una amiga')} de verdad`, since: s.tick }, `Me di cuenta de que ${b.name} es ${gx(b, 'un amigo', 'una amiga')} de verdad`);
  for (const { b } of people.filter(x => x.o.trust < -0.35).slice(-2))
    keep({ kind: 'desconfio', about: b.id, text: `no se fía de ${b.name}`, since: s.tick }, `No me fío de ${b.name}`);
  for (const { b } of people.filter(x => x.o.fear > 0.5 && x.o.aff < 0.4).slice(0, 1))   // al amigo no se le tiene miedo (se le perdona el golpe)
    keep({ kind: 'miedo', about: b.id, text: `le tiene miedo a ${b.name}`, since: s.tick }, `Le tengo miedo a ${b.name}`);
  for (const { b, o } of [...people].filter(x => x.o.debt > 18 && x.o.aff > 0.05).sort((p, q) => q.o.debt - p.o.debt).slice(0, 2)) {
    keep({ kind: 'debo', about: b.id, text: `le debe mucho a ${b.name}`, since: s.tick }, `Le debo mucho a ${b.name}`);
    // y la gratitud se hace algo: llevarle un regalo (no todas las semanas, ni siempre al mismo)
    const lastAny = s.gifts.get(a.id) ?? -1e9, lastTo = s.gifts.get(a.id * 100000 + b.id) ?? -1e9;
    const moved = a.emo.gratitud > 0.35 && a.emo.about.gratitud === b.id;   // si lo tiene fresco, más ganas
    if (!a.duties.some(d => d.kind === 'agradecer') && s.tick - lastAny > TICKS_PER_DAY * (moved ? 15 : 30) && s.tick - lastTo > TICKS_PER_DAY * 60
      && s.rng.chance(0.15 + a.traits.empatia * 0.25 + (moved ? 0.25 : 0)))
      addDuty(s, a, 'agradecer', b.id, 0, b.x, b.z, 48, 0.65 + a.traits.empatia * 0.4);
  }
  // el pueblo: lo que hace falta
  const recentBad = s.agents.some(x => !x.alive && s.tick - x.deathTick < TICKS_PER_DAY * DAYS_PER_YEAR && /heridas|enfermedad|fiebres|parto/.test(x.cause));
  if (recentBad && !s.structs.some(st => st.built && st.kind === 'botica'))
    keep({ kind: 'falta', about: 0, text: 'botica', since: s.tick }, 'Hace falta una botica: la gente se muere de cosas que se curan');
  const kids = a.children.some(c => { const k = s.byId(c); return !!k && k.alive && ageYears(k) >= 6 && ageYears(k) < 14; });
  if (kids && s.knownAlive.has('escritura') && !s.structs.some(st => st.built && st.kind === 'escuela'))
    keep({ kind: 'falta', about: 0, text: 'escuela', since: s.tick }, 'Los chicos no tienen escuela');
  const home = a.home ? s.structById(a.home) : undefined;
  if (home && s.world.waterDist(home.x, home.z) * 2 > 26 && !s.structs.some(st => st.built && st.kind === 'pozo' && Math.hypot(st.x - home.x, st.z - home.z) < 30))
    keep({ kind: 'lejos', about: 0, text: 'el agua queda lejos de casa', since: s.tick }, 'El agua queda lejos de casa', 0.3);
  // lo que lo traba en su proyecto
  const pr = projectOf(a, s);
  if (pr?.blocked) keep({ kind: 'traba', about: 0, text: pr.blocked, since: s.tick }, `Para ${firstPerson(dreamDo(pr.asp.label))}: ${pr.blocked}`, 0.5);
  a.beliefs = out.slice(0, 9);
}
/** Lo que concluyó sobre alguien. */
export const believes = (a: Agent, kind: Belief['kind'], about: number) => a.beliefs.some(b => b.kind === kind && b.about === about);
/** Con quién conviene charlar: los amigos de verdad, quien le puede enseñar lo que quiere aprender, los hijos a quien
 *  enseñarles a leer, el que sabe que está de duelo; a quien le da vergüenza ver, menos. */
export function socialBias(a: Agent, b: Agent, s?: Sim): number {
  let sc = 0;
  for (const x of a.beliefs) if (x.about === b.id) sc += x.kind === 'amigo' ? 0.6 : x.kind === 'desconfio' ? -1 : x.kind === 'miedo' ? -3 : 0;
  const learn = wants(a, 'aprender');
  if (learn && b.know.has(learn.target as Know)) sc += 1.5;
  if (wants(a, 'letrasHijos') && a.know.has('escritura') && a.children.includes(b.id) && !b.know.has('escritura')) sc += 1.5;
  const fond = (a.op.get(b.id)?.aff ?? 0) > 0.3;
  if (fond && (b.emo.pena > 0.45 && (b.home === a.home || (s && nw.knowsGrief(s, a, b))))) sc += 0.8;   // al que está mal, se lo acompaña
  if (a.emo.envidia > 0.3 && a.emo.about.envidia === b.id && cs.emulation(a) < 0.5) sc -= 0.8;          // al envidiado, se lo esquiva
  if (a.faltas.some(f => f.to === b.id) && !a.duties.some(d => d.kind === 'disculpa' && d.who === b.id)) sc -= 0.5;   // y a quien le debe una disculpa
  return sc;
}

// ---------------------------------------------------------------- el porqué
/** Lo que pesa en cada meta además de la urgencia: el ánimo, los sueños y lo que tenía pensado para hoy. */
export function bias(a: Agent, s: Sim, goal: string): number {
  if (!MIND.on) return 0;
  if (goal === 'sed' || goal === 'hambre' || goal === 'sueno' || goal === 'dolor' || goal === 'miedo') return 0;
  return moodBias(a, goal) + dreamBias(a, goal, s) + agendaBias(a, goal, hourOf(s.tick));
}
function needPhrase(a: Agent, s: Sim, goal: string): string {
  const n = a.needs;
  switch (goal) {
    case 'sed': return n.sed > 0.8 ? 'se muere de sed' : 'tiene sed';
    case 'hambre': return a.children.some(c => { const k = s.byId(c); return !!k && k.alive && ageYears(k) < 8 && k.needs.hambre > 0.4; }) ? 'los chicos tienen hambre' : n.hambre > 0.8 ? 'tiene mucha hambre' : 'tiene hambre';
    case 'sueno': return isNight(s.tick) ? `es de noche y está ${gx(a, 'cansado', 'cansada')}` : `está ${gx(a, 'agotado', 'agotada')}`;
    case 'dolor': { const w = worstInjury(a); return w ? (w.kind === 'fiebre' ? 'tiene fiebre' : `le duele ${partName(w.part)}`) : 'le duele el cuerpo'; }
    case 'miedo': return 'tiene miedo';
    case 'refugio': return 'hay tormenta';
    case 'cobijo': return a.home ? 'quiere mudarse' : 'no tiene dónde vivir';
    case 'reconocer': return 'no conoce la isla';
    case 'campamento': return s.camp?.lit ? 'cae la tarde y no tiene techo' : 'cae la tarde y no hay fuego';
    case 'perro': return 'el perro tiene hambre';
    case 'viaje': return 'está de viaje';
    case 'deber': { const t = dutyText(s, a); return t ? `le toca: ${t.charAt(0).toLowerCase()}${t.slice(1)}` : 'tiene un compromiso'; }
    case 'escuela': return 'es hora de la escuela';
    case 'guardar': return 'va muy cargado';
    case 'oficio': return a.coins < 6 ? 'necesita monedas' : 'hay que trabajar';
    case 'fundar': return 'quiere levantar algo propio';
    case 'compania': return a.emo.pena > 0.4 ? 'necesita compañía' : 'tiene ganas de charlar';
    case 'pareja': return 'quiere formar pareja';
    case 'hijo': return 'quieren tener un hijo';
    case 'venganza': return `no le perdona nada a ${s.byId(a.grudge)?.name ?? '?'}`;
    case 'poder': return a.role === 'presidente' ? 'tiene que gobernar' : s.gov.electionOpen ? 'hay elecciones' : 'quiere el poder';
    case 'orden': return 'hay un proscrito suelto';
    case 'robar': return 'le falta y no le importa robar';
    default: return 'nada le urge: descansa';
  }
}
/** Por qué hace lo que hace, en una frase. */
export function explain(a: Agent, s: Sim, goal: string): string {
  const h = hourOf(s.tick), e = a.emo;
  const base = needPhrase(a, s, goal);
  const item = a.agenda.find(it => !it.done && h >= it.from && h < it.to);
  if (item && item.goal !== goal && (goal === 'sed' || goal === 'hambre' || goal === 'dolor' || goal === 'sueno' || goal === 'deber')) {
    // si ya está ahí (en la fiesta, en la boda), no "iba a ir": está
    const there = a.plan?.goal === item.goal && !!a.plan.steps[a.plan.i] && a.plan.steps[a.plan.i].op !== 'ir' && /^ir al? /.test(item.what);
    return cap(there ? `${base}, aunque ${item.what.replace(/^ir al /, 'está en el ').replace(/^ir a /, 'está en ')}` : `iba a ${item.what}, pero ${base}`);
  }
  if (item && item.goal === goal) return cap(`lo tenía pensado para hoy: ${item.what}`);
  if (e.verguenza > 0.4 && (goal === 'vagar' || goal === 'compania')) return cap(`${goal === 'vagar' ? 'no quiere ver a nadie' : base}: ${e.why.verguenza ?? 'le da vergüenza'}`);
  if (e.envidia > 0.4 && (goal === 'fundar' || goal === 'oficio') && cs.emulation(a) >= 0.5 && e.about.envidia)
    return cap(`${base}: no quiere ser menos que ${s.byId(e.about.envidia)?.name ?? '?'}`);
  const dream = a.aspir.find(asp => dreamBias(a, goal, s, asp) > 0);
  if (dream && goal !== 'deber') {
    const pr = dream === a.aspir[0] ? projectOf(a, s) : null;
    if (pr?.next) return cap(`${base}; para ${dreamDo(dream.label)} le falta ${pr.next.label}`);
    return cap(`${base}; sueña con ${dream.label}`);
  }
  if (e.pena > 0.45 && (goal === 'vagar' || goal === 'compania')) return cap(`${base}: ${e.why.pena ?? 'anda con pena'}`);
  if (e.enojo > 0.45 && goal === 'venganza') return cap(`${base}: ${e.why.enojo ?? 'sigue con rabia'}`);
  return cap(base);
}

// ------------------------------------------------------------- charlas con tema
/** De qué hablan. Primero, las noticias (cada uno cuenta lo que el otro no sabe); después, el tema: si uno está mal,
 *  el otro lo acompaña; si uno quiere aprender algo que el otro sabe, le pide consejo; y puede salir una promesa. */
export function talk(s: Sim, a: Agent, b: Agent) {
  const told = nw.share(s, a, b);
  const c = ch.chat();                                        // si alguien mira, queda anotado qué se contaron
  if (c) { c.ab = told.ab.map(n => n.id); c.ba = told.ba.map(n => n.id); }
  if (MIND.on) for (const [x, y] of [[a, b], [b, a]] as [Agent, Agent][]) {   // la visita prometida
    const p = x.promesas.find(q => q.kind === 'acompanar' && q.to === y.id);
    if (p && s.tick >= p.from - 8 * 4) cs.keepPromise(s, x, 'acompanar', y.id);
  }
  topic(s, a, b);
  if (!MIND.on) return;
  cs.maybePromise(s, a, b);
  // el envidioso habla mal del envidiado; quien tiene buen ojo, lo nota
  const x = a.emo.envidia > 0.35 && a.emo.about.envidia && a.emo.about.envidia !== b.id && cs.emulation(a) < 0.5 ? s.byId(a.emo.about.envidia) : undefined;
  if (x && x.alive && s.rng.chance(0.15)) {
    const cred = clamp(0.35 + opinion(b, a.id).trust * 0.8, 0.15, 1);
    cs.hearsay(b, x.id, { aff: -0.03 * cred }, false, -0.1);            // a la envidia ajena se le cree poco
    if (b.traits.empatia > 0.55) cs.hearsay(b, a.id, { aff: -0.02 }, false, -0.1);   // y quien tiene buen ojo, lo nota
  }
}
function topic(s: Sim, a: Agent, b: Agent) {
  const comfort = (sad: Agent, friend: Agent) => {
    sad.emo.pena = Math.max(0, sad.emo.pena - 0.12 - friend.traits.empatia * 0.1);
    nudge(sad, friend.id, { aff: 0.08, trust: 0.05 }); nudge(friend, sad.id, { aff: 0.03 });
    cs.grateful(s, sad, friend.id, `${friend.name} ${gx(sad, 'lo', 'la')} acompañó`, 0.12);
    if (s.rng.chance(0.4)) {
      remember(sad, s.tick, `${friend.name} me acompañó en mi pena${sad.emo.why.pena ? ` (${sad.emo.why.pena})` : ''}`, 0.55, friend.id);
      think(sad, s, `${friend.name} me acompañó. Me hizo bien hablar.`);
    }
  };
  const c = ch.chat();
  const mark = (t: ch.ChatTopic, who: Agent) => { if (c) { c.topic = t; c.tw = who.id; } };
  if (b.emo.pena > 0.45 && opinion(a, b.id).aff > 0.15) { mark('consuelo', b); comfort(b, a); return; }
  if (a.emo.pena > 0.45 && opinion(b, a.id).aff > 0.15) { mark('consuelo', a); comfort(a, b); return; }
  if (a.emo.inquietud > 0.45) { mark('inquietud', a); a.emo.inquietud = Math.max(0, a.emo.inquietud - 0.1); nudge(a, b.id, { trust: 0.04 }); return; }
  const learn = wants(a, 'aprender');
  if (learn && b.know.has(learn.target as Know) && !a.know.has(learn.target as Know)) {
    const k = learn.target as Know;
    if (c) { c.learn = k; c.tw = a.id; }
    a.learning.set(k, Math.min(0.98, (a.learning.get(k) ?? 0) + 0.05 + b.traits.empatia * 0.04));   // pregunta con ganas: aprende más rápido
    nudge(a, b.id, { aff: 0.03, debt: 1 });
    return;
  }
  if (a.emo.alegria > 0.5) { mark('alegria', a); feel(b, 'alegria', 0.05, a.emo.why.alegria ? `${a.name} le contó que ${a.emo.why.alegria}` : `${a.name} anda ${gx(a, 'contento', 'contenta')}`); nudge(b, a.id, { aff: 0.03 }); return; }
  if (a.emo.enojo > 0.5 && a.emo.about.enojo && a.emo.about.enojo !== b.id) { mark('queja', a); nudge(b, a.emo.about.enojo, { aff: -0.04 }); }   // se queja del otro
}

// ------------------------------------------------------------- cada paso / cada día
/** A la mañana arma el plan del día; a la noche hace el balance; cada tantos días, antes de dormir, reflexiona. */
export function tickMind(s: Sim) {
  if (s.tick % 4 || !MIND.on) return;
  const h = hourOf(s.tick);
  for (const a of s.agents) {
    if (!a.alive) continue;
    if (a.promesas.length) cs.checkPromises(s, a);
    if (a.stranded || a.lost || a.escort) continue;
    if (a.agendaDay !== s.day && h >= 5.5 && h < 12 && !asleep(a)) planDay(a, s);
    if (a.reviewed !== s.day && a.agendaDay === s.day && (h >= 22.5 || (h >= 19 && asleep(a)))) {
      reviewDay(a, s);
      if (s.tick - a.lastReflect > TICKS_PER_DAY * 3) reflect(a, s);
    }
  }
}
export function dailyMind(s: Sim) {
  if (!MIND.on) return;
  for (const a of s.agents) {
    if (!a.alive) continue;
    moodDecay(a);
    if ((s.day + a.id) % 6 === 0) {
      reviewDreams(a, s);
      const pr = projectOf(a, s);                     // cerca de lograrlo: esperanza
      if (pr && pr.next && pr.prog >= 0.7) {
        feel(a, 'esperanza', 0.2, `le falta poco para ${dreamDo(pr.asp.label)}`);
        think(a, s, `Me falta poco para ${firstPerson(dreamDo(pr.asp.label))}${pr.steps.length > 1 ? `: ${firstPerson(pr.next.label)}` : ''}.`);
      }
    }
  }
  cs.dailyConscience(s);
}
/** Los sueños de alguien, para la ficha. */
export const dreamsText = (a: Agent) => a.aspir.map(x => x.label);
