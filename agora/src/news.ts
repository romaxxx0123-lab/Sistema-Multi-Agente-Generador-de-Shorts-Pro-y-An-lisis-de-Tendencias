// Lo que cada uno sabe de los demás. Las noticias no se saben solas: se ven, o alguien las cuenta.
// - Quien está ahí lo ve; la familia se entera enseguida; el resto, de boca en boca, en las charlas.
// - En cada charla se cuenta primero lo que más le importa al que escucha (su familia, sus amigos) y lo más fresco.
// - Lo que se oye de alguien en quien no se confía, pesa menos.
// - Cada uno actúa con lo que sabe: visita al enfermo del que se enteró, acompaña al que sabe de luto, le lleva
//   flores a la tumba del amigo cuya muerte supo tarde, desconfía del que dicen que robó, envidia al que progresa.
import type { Sim } from './sim';
import { Agent, ageYears } from './agent';
import { TICKS_PER_DAY } from './core';
import * as cs from './conscience';

export type NewsKind = 'muerte' | 'nacimiento' | 'enfermo' | 'pareja' | 'incendio' | 'robo' | 'pelea' | 'logro'
  | 'eleccion' | 'rescate' | 'perdido' | 'llegada';
export interface News {
  id: number; kind: NewsKind;
  who: number;        // de quién se trata (el muerto, el enfermo, el ladrón, el que logró algo…)
  who2: number;       // el otro (la pareja, el robado, el golpeado, el rescatado…)
  ids: number[];      // a quiénes más toca (los deudos, la familia)
  ref: number;        // el edificio, la reunión, la tumba…
  tag: string;        // el detalle (qué logró, qué se quemó)
  t: number;          // cuándo pasó
  text: string;       // cómo se cuenta: "murió Haro, el padre de Falk"
  w: number;          // cuánto importa (0..1)
}

let NID = 1;
export function resetNewsIds(n = 1) { NID = n; }
export const peekNewsIds = () => NID;

const asleep = (a: Agent) => a.plan?.steps[a.plan.i]?.op === 'dormir';
const kin = (a: Agent, b: Agent) => a !== b && (a.partner === b.id || b.partner === a.id || a.parents.includes(b.id) || a.children.includes(b.id)
  || (a.parents.length > 0 && b.parents.some(p => a.parents.includes(p))));

/** Pasó algo: queda como noticia. Los protagonistas, claro, ya lo saben. */
export function report(s: Sim, kind: NewsKind, who: number, who2: number, text: string, w: number, opt: { ids?: number[]; ref?: number; tag?: string } = {}): News {
  const n: News = { id: NID++, kind, who, who2, ids: opt.ids ?? [], ref: opt.ref ?? 0, tag: opt.tag ?? '', t: s.tick, text, w };
  s.news.push(n); s.newsById.set(n.id, n);
  for (const id of [who, who2]) { const x = id ? s.byId(id) : undefined; if (x && x.alive) x.heard.set(n.id, 0); }
  return n;
}
/** Se entera. Si ya lo sabía, nada; si no, lo anota (y de quién lo oyó) y reacciona según lo que le toca. */
export function learn(s: Sim, a: Agent, n: News, from: number): boolean {
  if (!a.alive || a.heard.has(n.id) || ageYears(a) < 5) return false;
  a.heard.set(n.id, from);
  if (a.heard.size > 48) forget(s, a);
  cs.onNews(s, a, n, from);
  return true;
}
/** Lo ven los que andan cerca y despiertos. */
export function witness(s: Sim, n: News, x: number, z: number, r: number, except = 0) {
  for (const b of s.agentsNear(x, z, r, except)) if (!asleep(b)) learn(s, b, n, 0);
}
/** La familia y los de la casa se enteran enseguida: se lo cuentan (el que avisa, o el mismo, o su pareja). */
export function tellKin(s: Sim, n: News, of: Agent, teller = 0) {
  for (const b of s.agents) {
    if (!b.alive || b === of) continue;
    if (!kin(of, b) && !(of.home && b.home === of.home)) continue;
    const by = b.home === of.home ? 0 : teller ? teller : !of.alive || of.lost ? 0 : of.partner && of.partner !== b.id ? of.partner : of.id;
    learn(s, b, n, by === b.id ? 0 : by);
  }
}

/** Cuánto le importa a b esta noticia: lo de su familia y sus amigos, más; lo viejo, menos. */
function relevance(s: Sim, b: Agent, n: News): number {
  if (n.who === b.id || n.who2 === b.id) return 0;                 // de lo suyo no hace falta contarle
  const days = (s.tick - n.t) / TICKS_PER_DAY;
  if (days > 45) return 0;
  let rel = 0.45;
  const look = (id: number) => {
    if (!id || id === b.id) return;
    const x = s.byId(id); if (!x) return;
    if (kin(b, x)) { rel = Math.max(rel, 2.4); return; }
    const o = b.op.get(id);
    if (o) rel = Math.max(rel, o.aff > 0.5 ? 1.8 : o.aff > 0.25 ? 1.3 : o.aff < -0.3 ? 1.15 : o.known > 0.2 ? 0.9 : 0.6);
  };
  look(n.who); look(n.who2); for (const id of n.ids) look(id);
  return n.w * Math.exp(-days / 10) * rel;
}
/** En una charla, cada uno le cuenta al otro lo que no sabe: lo que más le importa al otro. */
export function share(s: Sim, a: Agent, b: Agent): { ab: News[]; ba: News[] } {
  const ab = tellSome(s, a, b, 2);
  const ba = tellSome(s, b, a, 1);
  return { ab, ba };
}
/** a le cuenta a b lo que b no sabe (lo que más le importa a b). Devuelve lo que b se enteró. */
export function tellSome(s: Sim, a: Agent, b: Agent, max: number): News[] {
  const told: News[] = [];
  if (ageYears(b) < 5 || ageYears(a) < 5) return told;
  const picks: { n: News; r: number }[] = [];
  for (const id of a.heard.keys()) {
    if (b.heard.has(id)) continue;
    const n = s.newsById.get(id); if (!n) continue;
    let r = relevance(s, b, n);
    if (r <= 0.04) continue;
    if (n.who === a.id && (n.kind === 'robo' || n.kind === 'pelea')) continue;   // lo malo de uno no se anda contando
    if (n.who === a.id && a.emo.orgullo > 0.3) r += 0.7;            // el orgulloso cuenta lo suyo
    if (a.emo.envidia > 0.35 && n.who === a.emo.about.envidia && (n.kind === 'robo' || n.kind === 'pelea')) r += 0.6;   // y el envidioso, lo malo del otro
    picks.push({ n, r });
  }
  if (!picks.length) return told;
  picks.sort((p, q) => q.r - p.r);
  for (const p of picks) {
    if (told.length >= max) break;
    if (told.some(q => q.kind === p.n.kind && q.who === p.n.who)) continue;     // dos veces lo mismo de la misma persona, no
    if (learn(s, b, p.n, a.id)) { s.counters.told++; told.push(p.n); }
  }
  return told;
}

/** ¿Sabe algo de esto? (de quién, de qué, hace cuánto como mucho) */
export function knows(s: Sim, a: Agent, kind: NewsKind, who: number, days = 30): News | null {
  for (const id of a.heard.keys()) {
    const n = s.newsById.get(id);
    if (n && n.kind === kind && (n.who === who || n.who2 === who) && s.tick - n.t < days * TICKS_PER_DAY) return n;
  }
  return null;
}
/** ¿Sabe que b está de duelo? (que se le murió alguien de los suyos, hace poco) */
export function knowsGrief(s: Sim, a: Agent, b: Agent, days = 25): News | null {
  for (const id of a.heard.keys()) {
    const n = s.newsById.get(id);
    if (n && n.kind === 'muerte' && s.tick - n.t < days * TICKS_PER_DAY && (n.ids.includes(b.id) || n.who2 === b.id)) return n;
  }
  return null;
}
/** De quiénes sabe que andan mal: de duelo (se les murió alguien de los suyos hace poco) o enfermos. Una sola pasada por
 *  lo que sabe, en el orden en que se fue enterando: si hay duelo, se nombra la primera muerte que supo. */
export function troubles(s: Sim, a: Agent): Map<number, { grief: News | null }> {
  const out = new Map<number, { grief: News | null }>();
  const mark = (id: number, g: News | null) => { const t = out.get(id); if (!t) out.set(id, { grief: g }); else if (g && !t.grief) t.grief = g; };
  for (const id of a.heard.keys()) {
    const n = s.newsById.get(id); if (!n) continue;
    const age = s.tick - n.t;
    if (n.kind === 'muerte' && age < 25 * TICKS_PER_DAY) { for (const g of n.ids) mark(g, n); if (n.who2) mark(n.who2, n); }
    else if (n.kind === 'enfermo' && age < 8 * TICKS_PER_DAY) { if (n.who) mark(n.who, null); if (n.who2) mark(n.who2, null); }
  }
  return out;
}
/** Lo que sabe, de lo más reciente a lo más viejo (para la ficha). */
export function heardList(s: Sim, a: Agent, max = 4): { n: News; from: number }[] {
  const out: { n: News; from: number }[] = [];
  for (const [id, from] of a.heard) { const n = s.newsById.get(id); if (n && n.who !== a.id && n.who2 !== a.id) out.push({ n, from }); }
  return out.sort((p, q) => q.n.t - p.n.t).slice(0, max);
}
/** Se olvida lo más viejo. */
function forget(s: Sim, a: Agent) {
  const ids = [...a.heard.keys()];
  for (const id of ids) if (!s.newsById.has(id)) a.heard.delete(id);
  if (a.heard.size <= 40) return;
  ids.filter(id => a.heard.has(id)).sort((p, q) => (s.newsById.get(p)?.t ?? 0) - (s.newsById.get(q)?.t ?? 0))
    .slice(0, a.heard.size - 40).forEach(id => a.heard.delete(id));
}
/** Cada día: lo muy viejo deja de contarse. */
export function dailyNews(s: Sim) {
  const old = s.tick - TICKS_PER_DAY * 120;
  if (s.news.length && s.news[0].t < old) {
    s.news = s.news.filter(n => { if (n.t >= old) return true; s.newsById.delete(n.id); return false; });
    if (s.day % 10 === 0) for (const a of s.agents) if (a.alive) for (const id of a.heard.keys()) if (!s.newsById.has(id)) a.heard.delete(id);
  }
}
