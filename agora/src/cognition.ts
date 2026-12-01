// La mente reflexiva: lo que hace que un aldeano no sólo reaccione, sino que piense.
// - Ánimo con causa (alegría, pena, enojo, inquietud): cambia lo que hace y cómo trata a los demás.
// - Sueños de vida (casa propia, un negocio, familia, aprender, el mando…): lo orientan durante años.
// - Plan del día: a la mañana decide qué piensa hacer y a qué hora; lo sigue salvo que algo urja más; a la noche
//   hace el balance.
// - Reflexión: cada tantos días repasa lo vivido y saca conclusiones que mueven su conducta (a quién llevarle un
//   regalo para agradecer, de quién no fiarse, qué le falta al pueblo).
// - El porqué de cada decisión, dicho en palabras, y charlas con tema (consolar, desahogarse, pedir consejo).
// Todo local y determinista: nada de modelos de lenguaje.
import type { Sim } from './sim';
import { Agent, AspKind, Aspiration, Belief, EmoKind, isAdult, ageYears, opinion, nudge, remember, feel, worstInjury, partName } from './agent';
import { KNOW, Know, BUILD, SKind, SKIND_LIST } from './economy';
import { WALL } from './design';
import { TICKS_PER_DAY, DAYS_PER_YEAR, clamp, hourOf, isNight } from './core';
import { addDuty, dutyText, kinOf } from './events';

/** Para experimentar: con la mente reflexiva apagada, los aldeanos sólo reaccionan (como antes). */
export const MIND = { on: true };
const gx = (a: Agent, m: string, f: string) => (a.sex === 'f' ? f : m);
const asleep = (a: Agent) => a.plan?.steps[a.plan.i]?.op === 'dormir';
const EMO: EmoKind[] = ['alegria', 'pena', 'enojo', 'inquietud'];
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const unArt = (k: SKind) => `${BUILD[k].fem ? 'una' : 'un'} ${BUILD[k].label.toLowerCase()}`;
const elArt = (k: SKind) => `${BUILD[k].fem ? 'la' : 'el'} ${BUILD[k].label.toLowerCase()}`;
const delArt = (k: SKind) => `${BUILD[k].fem ? 'de la' : 'del'} ${BUILD[k].label.toLowerCase()}`;

// ------------------------------------------------------------------- ánimo
/** El ánimo se apaga con los días (la pena, más despacio). */
export function moodDecay(a: Agent) {
  const e = a.emo;
  e.alegria *= 0.82; e.pena *= 0.95; e.enojo *= 0.86; e.inquietud *= 0.8;
  for (const k of EMO) if (e[k] < 0.05) { e[k] = 0; delete e.why[k]; delete e.about[k]; }
}
export function moodText(a: Agent, s: Sim): string {
  const e = a.emo;
  const k = EMO.reduce((b, x) => (e[x] > e[b] ? x : b), 'alegria' as EmoKind);
  if (e[k] < 0.22) return gx(a, 'tranquilo', 'tranquila');
  const why = e.why[k] ? `: ${e.why[k]}` : '';
  const who = e.about[k] ? s.byId(e.about[k]!)?.name : undefined;
  switch (k) {
    case 'alegria': return `${e[k] > 0.6 ? 'feliz' : gx(a, 'contento', 'contenta')}${why}`;
    case 'pena': return `${e[k] > 0.55 && /muri/.test(e.why.pena ?? '') ? 'de luto' : 'triste'}${why}`;
    case 'enojo': return `${gx(a, 'enojado', 'enojada')}${who ? ` con ${who}` : ''}${why}`;
    default: return `${gx(a, 'preocupado', 'preocupada')}${why}`;
  }
}
/** Cuánto empuja el ánimo cada meta: con pena se trabaja menos y se busca compañía; con enojo, la revancha. */
function moodBias(a: Agent, goal: string): number {
  const e = a.emo;
  switch (goal) {
    case 'oficio': return -e.pena * 0.45 + e.alegria * 0.12 - e.inquietud * 0.1;
    case 'fundar': return -e.pena * 0.4 + e.alegria * 0.15;
    case 'compania': return e.pena * 0.45 + e.inquietud * 0.2 - e.enojo * 0.1;
    case 'vagar': return e.pena * 0.5;
    case 'venganza': return e.enojo * 0.55;
    case 'pareja': case 'hijo': return e.alegria * 0.2 - e.pena * 0.6;
    case 'robar': return e.enojo * 0.1 - e.alegria * 0.2;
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
  if (!shops && t.ambicion + t.industria > 1.0) { const k = businessFor(a, s); if (k) add('negocio', `abrir ${unArt(k)}`, k, (t.ambicion + t.industria) * 0.6); }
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
      remember(a, s.tick, `Cumplí lo que tanto quería: ${asp.label}`, 1);
      if (asp.kind !== 'fortuna' && asp.kind !== 'respeto') s.log(`${a.name} cumple su sueño: ${asp.label}`, 'good');
    } else if (hopeless(a, s, asp)) {
      a.aspir = a.aspir.filter(x => x !== asp);
      feel(a, 'pena', 0.35, `renunció a ${asp.label}`);
      remember(a, s.tick, `Ya no voy a lograr ${asp.label}`, 0.7);
    }
  }
  const want = ageYears(a) < 55 ? 2 : 1;
  if (a.aspir.length >= want || s.tick - a.dreamAt < TICKS_PER_DAY * DAYS_PER_YEAR) return;   // un sueño nuevo, cada tanto
  const c = candidates(a, s).filter(x => !a.aspir.some(y => y.kind === x.kind) && !a.achieved.includes(x.label))
    .map(x => ({ ...x, sc: x.sc + s.rng.range(0, 0.3) })).sort((p, q) => q.sc - p.sc)[0];
  if (!c || c.sc < 0.55) return;
  a.aspir.push({ kind: c.kind, label: c.label, target: c.target, since: s.tick });
  a.dreamAt = s.tick;
  remember(a, s.tick, `Sueño con ${c.label}`, 0.5);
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

// ------------------------------------------------------------- plan del día
const labelOf = (s: Sim, id: number) => s.byId(id)?.name ?? '?';
/** A la mañana: qué piensa hacer hoy, y a qué hora. Compromisos, trabajo, un paso hacia su sueño, los afectos. */
export function planDay(a: Agent, s: Sim) {
  a.agenda = []; a.agendaDay = s.day;
  if (ageYears(a) < 13) return;
  const add = (from: number, to: number, goal: string, what: string, who = 0) => a.agenda.push({ from, to, goal, what, who, done: false });
  const day0 = s.tick - (s.tick % TICKS_PER_DAY);
  // 1) los compromisos, a su hora
  for (const d of a.duties) {
    if (d.kind === 'reunion') {
      const g = s.gatherings.find(x => x.id === d.ref);
      if (g && !g.done && g.start >= day0 && g.start < day0 + TICKS_PER_DAY)
        add(Math.max(6, hourOf(g.start) - 0.75), hourOf(g.end) || 24, 'deber', g.kind === 'velorio' ? `ir al velorio de ${g.names[0]}` : g.who.includes(a.id) ? 'casarse' : `ir a la boda de ${g.names[0]} y ${g.names[1]}`, d.who);
    } else if (d.kind === 'visita') add(10, 13, 'deber', `visitar a ${labelOf(s, d.who)}`, d.who);
    else if (d.kind === 'tumba') add(9, 12, 'deber', `llevarle flores a ${s.graves.find(x => x.id === d.ref)?.name ?? '?'}`, d.who);
    else if (d.kind === 'devolver') add(8, 12, 'deber', `devolverle la bolsa a ${labelOf(s, d.who)}`, d.who);
    else if (d.kind === 'agradecer') add(16, 19.5, 'deber', `llevarle un regalo a ${labelOf(s, d.who)}`, d.who);
    else if (d.kind === 'atender') add(7, 21, 'deber', `cuidar a ${labelOf(s, d.who)}`, d.who);
  }
  // 2) el trabajo (el que es trabajador empieza antes y termina después)
  if (a.role === 'presidente') add(9, 12, 'poder', 'presidir el ayuntamiento');
  else if (a.role === 'guardia' && s.gov.outlaws.size) add(8, 17, 'orden', 'perseguir a los proscritos');
  else if (isAdult(a)) {
    const job = a.job ? s.structById(a.job.at) : undefined;
    const shop = a.owns.map(id => s.structById(id)).find(st => !!st && st.built && BUILD[st.kind].sells.length > 0);
    const site = a.owns.map(id => s.structById(id)).find(st => !!st && !st.built);
    const what = site ? `trabajar en la obra ${site.kind === 'choza' ? 'de su casa' : delArt(site.kind)}`
      : shop ? `atender su ${BUILD[shop.kind].label.toLowerCase()}`
        : job ? `trabajar en ${elArt(job.kind)} de ${labelOf(s, job.owner)}` : 'trabajar';
    const t = a.traits, extra = wants(a, 'fortuna') ? 1 : 0;
    add(7 + Math.round((1 - t.industria) * 2), 12 + Math.round(t.industria * 5) + extra, 'oficio', what);
  }
  // 3) un paso hacia su sueño
  for (const asp of a.aspir.slice(0, 1)) {
    if (asp.kind === 'aprender') { const t = teacherFor(a, s, asp.target as Know); if (t) add(18, 20.5, 'compania', `ir a aprender ${KNOW[asp.target as Know].label.toLowerCase()} con ${t.name}`, t.id); }
    else if (asp.kind === 'familia') { if (!a.partner) add(18, 20.5, 'pareja', 'buscar pareja'); }
    else if (asp.kind === 'mando' && s.structs.some(st => st.built && st.kind === 'ayuntamiento')) add(17, 19, 'poder', 'hacerse ver en el ayuntamiento');
    else if (asp.kind === 'letrasHijos' && a.know.has('escritura')) {
      const k = a.children.map(id => s.byId(id)).find(c => !!c && c.alive && ageYears(c) >= 5 && ageYears(c) < 16 && !c.know.has('escritura'));
      if (k) add(19, 21, 'compania', `enseñarle a leer a ${k.name}`, k.id);
    } else if ((asp.kind === 'negocio' || asp.kind === 'mejorCasa' || asp.kind === 'casa') && !a.owns.some(id => !s.structById(id)?.built))
      add(14, 18, 'fundar', asp.kind === 'negocio' ? `empezar ${asp.label.replace(/^abrir /, '')}` : asp.kind === 'casa' ? 'empezar su casa' : 'rehacer su casa en piedra');
  }
  // 4) los afectos: alguien querido que está mal; si no, un amigo
  let sad: Agent | null = null, bs = 0.35;
  for (const [id, o] of a.op) {
    const b = s.byId(id);
    if (!b || !b.alive || b.home === a.home || b.emo.pena < 0.45) continue;
    const sc = o.aff + (kinOf(a, b) ? 0.5 : 0);
    if (sc > bs) { bs = sc; sad = b; }
  }
  if (sad) add(18, 20.5, 'compania', `acompañar a ${sad.name}${sad.emo.why.pena ? ` (${sad.emo.why.pena})` : ''}`, sad.id);
  else if (a.needs.social > 0.35 || a.traits.empatia > 0.6) {
    const f = a.beliefs.find(x => x.kind === 'amigo' && s.byId(x.about)?.alive && s.byId(x.about)?.home !== a.home);
    if (f) add(19, 21, 'compania', `charlar con ${labelOf(s, f.about)}`, f.about);
  }
  a.agenda.sort((p, q) => p.from - q.from);
}
/** El plan del día empuja lo que tenía pensado hacer a esta hora. */
function agendaBias(a: Agent, goal: string, h: number): number {
  for (const it of a.agenda) if (!it.done && it.goal === goal && h >= it.from && h < it.to) return 0.3;
  return 0;
}
/** ¿A quién pensaba ver ahora? (para la charla) */
export function intentWho(a: Agent, s: Sim, goal: string): number {
  const h = hourOf(s.tick);
  return a.agenda.find(it => !it.done && it.goal === goal && it.who && h >= it.from && h < it.to)?.who ?? 0;
}
/** Terminó algo: si era lo que tenía pensado, se tacha. */
export function planDone(a: Agent, s: Sim, goal: string, dutyWho = 0) {
  const h = hourOf(s.tick);
  const it = a.agenda.find(x => !x.done && x.goal === goal && h >= x.from - 1 && h < x.to + 1
    && (!x.who || (goal === 'compania' ? a.lastTalkWith === x.who && s.tick - a.lastTalk < 8 : goal === 'deber' ? dutyWho === x.who : true)));
  if (it) it.done = true;
}
/** A la noche: el balance del día. */
export function reviewDay(a: Agent, s: Sim) {
  a.reviewed = s.day;
  if (!a.agenda.length) return;
  for (const it of a.agenda) if (!it.done && it.goal === 'deber' && !a.duties.some(d => d.who === it.who)) it.done = true;   // cumplido a otra hora
  const missed = a.agenda.filter(it => !it.done);
  if (!missed.length) { feel(a, 'alegria', 0.06, 'hizo todo lo que tenía pensado'); return; }
  const m = missed.find(it => it.who) ?? missed[0];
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
    if (!old) remember(a, s.tick, memo, w, b.about);
    out.push(old ?? b);
  };
  // la gente: amigos de verdad, gente de la que no se fía, a quién le tiene miedo, a quién le debe
  const people: { b: Agent; o: ReturnType<typeof opinion> }[] = [];
  for (const [id, o] of a.op) { const b = s.byId(id); if (b && b.alive && b !== a && o.known > 0.15) people.push({ b, o }); }
  people.sort((p, q) => q.o.aff - p.o.aff);
  for (const { b, o } of people.filter(x => x.o.aff > 0.6 && x.o.trust > 0.4).slice(0, 3))
    keep({ kind: 'amigo', about: b.id, text: `${b.name} es ${gx(b, 'un amigo', 'una amiga')} de verdad`, since: s.tick }, `Me di cuenta de que ${b.name} es ${gx(b, 'un amigo', 'una amiga')} de verdad`);
  for (const { b } of people.filter(x => x.o.trust < -0.35).slice(-2))
    keep({ kind: 'desconfio', about: b.id, text: `no se fía de ${b.name}`, since: s.tick }, `No me fío de ${b.name}`);
  for (const { b } of people.filter(x => x.o.fear > 0.5).slice(0, 1))
    keep({ kind: 'miedo', about: b.id, text: `le tiene miedo a ${b.name}`, since: s.tick }, `Le tengo miedo a ${b.name}`);
  for (const { b, o } of [...people].filter(x => x.o.debt > 18 && x.o.aff > 0.05).sort((p, q) => q.o.debt - p.o.debt).slice(0, 2)) {
    keep({ kind: 'debo', about: b.id, text: `le debe mucho a ${b.name}`, since: s.tick }, `Le debo mucho a ${b.name}`);
    // y la gratitud se hace algo: llevarle un regalo (no todas las semanas, ni siempre al mismo)
    const lastAny = s.gifts.get(a.id) ?? -1e9, lastTo = s.gifts.get(a.id * 100000 + b.id) ?? -1e9;
    if (!a.duties.some(d => d.kind === 'agradecer') && s.tick - lastAny > TICKS_PER_DAY * 30 && s.tick - lastTo > TICKS_PER_DAY * 60
      && s.rng.chance(0.15 + a.traits.empatia * 0.25))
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
  a.beliefs = out.slice(0, 9);
}
/** Lo que concluyó sobre alguien. */
export const believes = (a: Agent, kind: Belief['kind'], about: number) => a.beliefs.some(b => b.kind === kind && b.about === about);
/** Con quién conviene charlar: los amigos de verdad, quien le puede enseñar lo que quiere aprender, los hijos a quien enseñarles a leer. */
export function socialBias(a: Agent, b: Agent): number {
  let sc = 0;
  for (const x of a.beliefs) if (x.about === b.id) sc += x.kind === 'amigo' ? 0.6 : x.kind === 'desconfio' ? -1 : x.kind === 'miedo' ? -3 : 0;
  const learn = wants(a, 'aprender');
  if (learn && b.know.has(learn.target as Know)) sc += 1.5;
  if (wants(a, 'letrasHijos') && a.know.has('escritura') && a.children.includes(b.id) && !b.know.has('escritura')) sc += 1.5;
  if (b.emo.pena > 0.45 && (a.op.get(b.id)?.aff ?? 0) > 0.3) sc += 0.8;          // al que está mal, se lo acompaña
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
    case 'cobijo': return a.home ? 'quiere mudarse' : 'no tiene dónde vivir';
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
  const h = hourOf(s.tick);
  const base = needPhrase(a, s, goal);
  const item = a.agenda.find(it => !it.done && h >= it.from && h < it.to);
  if (item && item.goal !== goal && (goal === 'sed' || goal === 'hambre' || goal === 'dolor' || goal === 'sueno' || goal === 'deber'))
    return cap(`iba a ${item.what}, pero ${base}`);
  if (item && item.goal === goal) return cap(`lo tenía pensado para hoy: ${item.what}`);
  const dream = a.aspir.find(asp => dreamBias(a, goal, s, asp) > 0);
  if (dream && goal !== 'deber') return cap(`${base}; sueña con ${dream.label}`);
  if (a.emo.pena > 0.45 && (goal === 'vagar' || goal === 'compania')) return cap(`${base}: ${a.emo.why.pena ?? 'anda con pena'}`);
  if (a.emo.enojo > 0.45 && goal === 'venganza') return cap(`${base}: ${a.emo.why.enojo ?? 'sigue con rabia'}`);
  return cap(base);
}

// ------------------------------------------------------------- charlas con tema
/** De qué hablan: si uno está mal, el otro lo acompaña; si uno quiere aprender algo que el otro sabe, le pide consejo. */
export function talk(s: Sim, a: Agent, b: Agent) {
  const comfort = (sad: Agent, friend: Agent) => {
    sad.emo.pena = Math.max(0, sad.emo.pena - 0.12 - friend.traits.empatia * 0.1);
    nudge(sad, friend.id, { aff: 0.08, trust: 0.05 }); nudge(friend, sad.id, { aff: 0.03 });
    if (s.rng.chance(0.4)) remember(sad, s.tick, `${friend.name} me acompañó en mi pena${sad.emo.why.pena ? ` (${sad.emo.why.pena})` : ''}`, 0.55, friend.id);
  };
  if (b.emo.pena > 0.45 && opinion(a, b.id).aff > 0.15) { comfort(b, a); return; }
  if (a.emo.pena > 0.45 && opinion(b, a.id).aff > 0.15) { comfort(a, b); return; }
  if (a.emo.inquietud > 0.45) { a.emo.inquietud = Math.max(0, a.emo.inquietud - 0.1); nudge(a, b.id, { trust: 0.04 }); return; }
  const learn = wants(a, 'aprender');
  if (learn && b.know.has(learn.target as Know) && !a.know.has(learn.target as Know)) {
    const k = learn.target as Know;
    a.learning.set(k, Math.min(0.98, (a.learning.get(k) ?? 0) + 0.05 + b.traits.empatia * 0.04));   // pregunta con ganas: aprende más rápido
    nudge(a, b.id, { aff: 0.03, debt: 1 });
    return;
  }
  if (a.emo.alegria > 0.5) { feel(b, 'alegria', 0.05, a.emo.why.alegria ? `${a.name} le contó que ${a.emo.why.alegria}` : `${a.name} anda ${gx(a, 'contento', 'contenta')}`); nudge(b, a.id, { aff: 0.03 }); return; }
  if (a.emo.enojo > 0.5 && a.emo.about.enojo && a.emo.about.enojo !== b.id) nudge(b, a.emo.about.enojo, { aff: -0.04 });   // se queja del otro
}

// ------------------------------------------------------------- cada paso / cada día
/** A la mañana arma el plan del día; a la noche hace el balance; cada tantos días, antes de dormir, reflexiona. */
export function tickMind(s: Sim) {
  if (s.tick % 4 || !MIND.on) return;
  const h = hourOf(s.tick);
  for (const a of s.agents) {
    if (!a.alive || a.stranded || a.lost || a.escort) continue;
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
    if ((s.day + a.id) % 6 === 0) reviewDreams(a, s);
  }
}
/** Los sueños de alguien, para la ficha. */
export const dreamsText = (a: Agent) => a.aspir.map(x => x.label);
