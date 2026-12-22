// La conciencia: cómo le cae a cada uno lo que se entera, lo que hace y lo que promete.
// - Lo que se entera (ver news.ts): pena por el amigo muerto (y flores a la tumba si lo supo tarde), alegría por el
//   nacimiento, desconfianza del que dicen que robó, envidia del que progresa, admiración por quien rescató a alguien.
// - Lo que hace: la culpa (pegó, robó, faltó al velorio, no cumplió) y el pedir perdón, que el otro acepta o no según
//   su carácter y lo grave que fue; la vergüenza de ser visto; el orgullo de lo logrado; la gratitud.
// - Lo que promete en una charla: ayudar con una obra, enseñar lo que el otro sueña aprender, pasar a ver al que está
//   de duelo. Cumplirlo da confianza; fallar sin excusa, culpa y desconfianza.
import type { Sim } from './sim';
import { Agent, Promesa, feel, nudge, opinion, remember, isAdult, ageYears } from './agent';
import { News, knowsGrief } from './news';
import { addDuty, dropDuty, kinOf, noThink, isSick } from './events';
import { BUILD, KNOW, Know } from './economy';
import { TICKS_PER_DAY, clamp, hourOf } from './core';
import { think, MIND } from './cognition';
import * as life from './life';

const gx = (a: Agent, m: string, f: string) => (a.sex === 'f' ? f : m);
const lo = (a: Agent) => (a.sex === 'f' ? 'la' : 'lo');
const close = (a: Agent, x: Agent | undefined) => !!x && x !== a && (kinOf(a, x) || (a.op.get(x.id)?.aff ?? 0) > 0.4);
/** Para que la crónica no repita lo mismo cada día: ¿pasó bastante desde la última vez? */
export function rarely(s: Sim, key: string, days: number): boolean {
  const t = s.rate.get(key) ?? -1e9;
  if (s.tick - t < days * TICKS_PER_DAY) return false;
  s.rate.set(key, s.tick);
  return true;
}

/** Lo que se oye de un tercero baja la estima, pero sólo hasta cierto punto: de oídas se desconfía, no se odia.
 *  El odio queda para lo vivido (lo que le hicieron a uno, o lo que vio con sus ojos). */
export function hearsay(a: Agent, id: number, d: { aff?: number; trust?: number; fear?: number }, direct = false, floor = -0.2) {
  if (direct) { nudge(a, id, d); return; }
  const o = opinion(a, id);
  const aff = d.aff && d.aff < 0 ? Math.min(0, Math.max(d.aff, floor - o.aff)) : d.aff ?? 0;
  const trust = d.trust && d.trust < 0 ? Math.min(0, Math.max(d.trust, -0.45 - o.trust)) : d.trust ?? 0;
  nudge(a, id, { aff, trust, fear: d.fear });
}
/** Cuánto lo empuja a imitar (en vez de resentir) lo que logra el otro. */
export function emulation(a: Agent): number {
  const t = a.traits;
  return clamp(0.5 + (t.industria + t.empatia - t.agresion - t.codicia) * 0.5, 0, 1);
}
/** ¿Es alguien con quien se compara? De su edad más o menos, no de su familia. */
function comparable(a: Agent, b: Agent): boolean {
  return a !== b && isAdult(a) && isAdult(b) && !kinOf(a, b) && Math.abs(ageYears(a) - ageYears(b)) < 16;
}
/** ¿Lo que logró el otro es lo que él quiere? */
function wantsSame(s: Sim, a: Agent, tag: string): boolean {
  const has = (k: string) => a.aspir.some(x => x.kind === k);
  if (tag === 'choza') return has('casa') || (!s.structs.some(st => st.built && st.kind === 'choza' && st.owner === a.id) && a.traits.ambicion > 0.5);
  if (tag === 'reforma') return has('mejorCasa');
  if (tag === 'mando') return has('mando') || (a.traits.ambicion > 0.75 && a.status > 15);
  if (tag.startsWith('sueno:')) return has(tag.slice(6));
  if (BUILD[tag as keyof typeof BUILD]) return has('negocio') || a.traits.ambicion + a.traits.codicia > 1.3;
  return false;
}

// ------------------------------------------------------------- lo que siente por lo que hace
/** Hizo algo que le pesa: le da culpa según su carácter, y queda anotado con quién (para pedir perdón). */
export function wrong(s: Sim, a: Agent, to: number, emoWhy: string, faultWhy: string, w: number, thought: string) {
  if (!MIND.on || ageYears(a) < 10) return;
  const t = a.traits;
  const guilt = clamp(w * (0.35 + t.empatia * 0.9 - t.agresion * 0.25 - t.codicia * 0.15), 0, 1);
  if (guilt < 0.08) return;
  feel(a, 'culpa', guilt, emoWhy, to);
  think(a, s, thought);
  if (!to) return;
  const ex = a.faltas.find(f => f.to === to);
  if (ex) { ex.w = Math.max(ex.w, guilt); ex.why = faultWhy; ex.t = s.tick; }
  else { a.faltas.push({ to, why: faultWhy, t: s.tick, w: guilt, asked: 0 }); if (a.faltas.length > 6) a.faltas.shift(); }
}
/** Lo vieron en falta o lo humillaron delante de todos. */
export function shame(s: Sim, a: Agent, why: string, w: number, thought: string) {
  if (!MIND.on || ageYears(a) < 8) return;
  const k = w * (0.55 + (1 - a.traits.agresion) * 0.45);
  if (k < 0.08) return;
  feel(a, 'verguenza', k, why);
  think(a, s, thought);
}
/** Lo logró con sus manos. */
export function proud(s: Sim, a: Agent, why: string, w: number, thought: string) {
  if (!MIND.on) return;
  feel(a, 'orgullo', w * (0.7 + a.traits.ambicion * 0.5), why);
  if (thought) think(a, s, thought);
}
/** Alguien hizo algo por él. */
export function grateful(s: Sim, a: Agent, to: number, why: string, w: number) {
  if (!MIND.on || !to) return;
  feel(a, 'gratitud', w * (0.6 + a.traits.empatia * 0.6), why, to);
}

// ------------------------------------------------------------- lo que siente por lo que se entera
/** Se enteró de algo: según quién es y quién se lo contó, le duele, lo alegra, lo enoja o le da envidia. */
export function onNews(s: Sim, a: Agent, n: News, from: number) {
  const who = s.byId(n.who); if (!who) return;
  const who2 = n.who2 ? s.byId(n.who2) : undefined;
  const teller = from ? s.byId(from) : undefined;
  const cred = from ? clamp(0.35 + opinion(a, from).trust * 0.8, 0.15, 1) : 1;
  const by = !teller ? '' : teller.id === n.who ? ` (me lo contó ${gx(teller, 'él mismo', 'ella misma')})` : ` (me lo contó ${teller.name})`;
  if (n.kind === 'muerte') { onDeathNews(s, a, n, who, teller, by); return; }
  if (!MIND.on) return;
  switch (n.kind) {
    case 'nacimiento': {
      const parents = [who2, ...n.ids.map(id => s.byId(id))].filter((x): x is Agent => !!x);
      if (parents.includes(a) || who.parents.some(p => s.byId(p)?.parents.includes(a.id))) return;   // padres y abuelos ya lo festejaron
      const c = parents.find(p => close(a, p));
      if (!c) return;
      feel(a, 'alegria', kinOf(a, c) ? 0.25 : 0.12, `nació ${who.name}, ${gx(who, 'el hijo', 'la hija')} de ${c.name}`, c.id);
      think(a, s, `Nació ${who.name}, ${gx(who, 'el hijo', 'la hija')} de ${c.name}${by}. ¡Qué alegría!`);
      return;
    }
    case 'enfermo': {
      if (!close(a, who)) return;
      feel(a, 'inquietud', (kinOf(a, who) ? 0.35 : 0.2) * cred, `${who.name} está ${n.tag}`, who.id);
      think(a, s, teller === who ? `${who.name} me contó que está ${n.tag}. Ojalá se mejore pronto.` : `${who.name} está ${n.tag}${by}. Tengo que ir a ver${lo(who)}.`);
      return;
    }
    case 'pareja': {
      if (!who2) return;
      for (const [p, q] of [[who, who2], [who2, who]] as [Agent, Agent][]) {
        if (a === p || a === q) return;
        const o = a.op.get(p.id);
        if (!a.partner && isAdult(a) && p.sex !== a.sex && o && o.aff > 0.45 && !kinOf(a, p)) {   // estaba enamorado
          feel(a, 'pena', 0.35 * cred, `${p.name} se juntó con ${q.name}`, p.id);
          feel(a, 'envidia', 0.3 * cred, `${q.name} se quedó con ${p.name}`, q.id);
          hearsay(a, q.id, { aff: -0.1 * cred });
          remember(a, s.tick, `${p.name} se juntó con ${q.name}`, 0.6, p.id);
          think(a, s, `${p.name} se juntó con ${q.name}${by}. Y yo que pensaba...`);
          return;
        }
      }
      const c = close(a, who) ? who : close(a, who2) ? who2 : undefined;
      if (c) { feel(a, 'alegria', 0.12, `${who.name} y ${who2.name} se juntaron`, c.id); think(a, s, `${who.name} y ${who2.name} se juntaron${by}. Hacen buena pareja.`); }
      return;
    }
    case 'incendio': {
      if (!close(a, who)) return;
      feel(a, 'inquietud', 0.3 * cred, `se quemó la casa de ${who.name}`, who.id);
      nudge(a, who.id, { aff: 0.04 });
      think(a, s, `Se quemó la casa de ${who.name}${by}. Hay que dar${lo(who)} una mano.`);
      return;
    }
    case 'robo': {
      if (!who2) return;
      if (a === who2) {                                   // el robado se entera de quién fue
        nudge(a, who.id, { aff: -0.45 * cred, trust: -0.45 * cred });          // a él le robaron: eso no es de oídas
        feel(a, 'enojo', 0.5 * cred, `${who.name} le robó`, who.id);
        if (cred > 0.6 && a.traits.agresion > 0.55 && !a.grudge) a.grudge = who.id;
        remember(a, s.tick, teller ? `${teller.name} me contó que ${who.name} me robó` : `${who.name} me robó`, 0.85, who.id);
        think(a, s, `Así que fue ${who.name} el que me robó${by}...`);
        if (teller && rarely(s, 'robo-sabido', 4)) s.log(`${a.name} se entera por ${teller.name} de que ${who.name} le robó`, 'social');
        return;
      }
      if (a === who) return;
      if (kinOf(a, who) || (a.op.get(who.id)?.aff ?? 0) > 0.5) {
        feel(a, 'inquietud', 0.15, `dicen que ${who.name} robó`, who.id);
        hearsay(a, who.id, { trust: -0.05 * cred }, !from);
        think(a, s, `Dicen que ${who.name} robó en lo de ${who2.name}${by}. No puede ser.`);
        return;
      }
      hearsay(a, who.id, { trust: -0.22 * cred, aff: -0.08 * cred * (0.5 + a.traits.empatia) }, !from);
      think(a, s, `Dicen que ${who.name} robó en lo de ${who2.name}${by}. Hay que cuidarse.`);
      return;
    }
    case 'pelea': {
      if (!who2 || a === who || a === who2) return;
      const symp = clamp((a.op.get(who2.id)?.aff ?? 0) + 0.4, 0, 1) - clamp(a.op.get(who.id)?.aff ?? 0, 0, 1) * 0.5;
      if (symp > 0) hearsay(a, who.id, { aff: -0.1 * cred * symp, fear: 0.03 * cred }, !from);
      if (kinOf(a, who2)) {
        feel(a, 'enojo', 0.35 * cred, `${who.name} le pegó a ${who2.name}`, who.id);
        if (n.tag === 'grave' && a.traits.agresion > 0.7 && cred > 0.6 && !a.grudge) a.grudge = who.id;   // sólo si se lo dejaron mal
        think(a, s, `${who.name} le pegó a ${who2.name}${by}. Esto no queda así.`);
      } else if (symp > 0.5) think(a, s, `${who.name} le pegó a ${who2.name}${by}. Qué bruto.`);
      return;
    }
    case 'logro': {
      if (a === who) return;
      const glad = close(a, who), el = gx(who, 'él', 'ella');
      if (glad) feel(a, 'alegria', 0.1, n.text, who.id);
      const o = a.op.get(who.id)?.aff ?? 0, t = a.traits;
      const k = kinOf(a, who) || o > 0.6 || !comparable(a, who) || !wantsSame(s, a, n.tag) ? 0
        : clamp(0.2 + t.ambicion * 0.35 + t.codicia * 0.2 - t.empatia * 0.25 + (o < 0 ? 0.15 : 0) - (o > 0.5 ? 0.25 : 0), 0, 0.8) * cred;
      const fresh = k >= 0.12 && !(a.emo.envidia > k && a.emo.about.envidia !== who.id);   // ya anda envidiando a otro: no se le renueva por cada cosa
      if (k >= 0.12) feel(a, 'envidia', fresh ? k : k * 0.3, n.text, fresh ? who.id : 0);
      // una casa rehecha no es una casa nueva: sólo lo comentan los muy cercanos
      if (!fresh) { if (glad && (n.tag !== 'reforma' || kinOf(a, who) || o > 0.6)) think(a, s, `${n.text}${by}. Me alegro por ${el}.`); return; }
      if (emulation(a) >= 0.5) {
        feel(a, 'esperanza', 0.1, `si ${who.name} pudo, él también`);
        think(a, s, glad ? `${n.text}${by}. Me alegro por ${el}... y yo también quiero lo mío.` : `${n.text}${by}. Si ${who.name} pudo, yo también puedo.`);
      } else {
        hearsay(a, who.id, { aff: -0.1 * k });
        think(a, s, glad ? `${n.text}${by}. Me alegro por ${el}, aunque me cueste decirlo.` : `${n.text}${by}. Como si fuera gran cosa.`);
      }
      return;
    }
    case 'eleccion': {
      if (a === who) return;
      const o = a.op.get(who.id)?.aff ?? 0;
      if (a.votedFor === who.id || o > 0.4) { feel(a, 'alegria', 0.1, `ganó ${who.name}`, who.id); think(a, s, `Ganó ${who.name}${by}. Es lo que yo quería.`); }
      else if (o < -0.3) { feel(a, 'enojo', 0.15, `ganó ${who.name}`, who.id); think(a, s, `Ganó ${who.name}${by}. Mal empezamos.`); }
      return;
    }
    case 'rescate': {
      if (!who2 || a === who || a === who2) return;
      nudge(a, who.id, { aff: 0.08 * cred, trust: 0.06 * cred });
      if (kinOf(a, who2)) {
        grateful(s, a, who.id, `${who.name} salvó a ${who2.name}`, 0.6 * cred);
        nudge(a, who.id, { debt: 6 });
        think(a, s, `${n.text}${by}. No sé cómo agradecérselo.`);
      } else if (close(a, who2) || a.traits.empatia > 0.65) think(a, s, `${n.text}${by}. Qué buena persona.`);
      return;
    }
    case 'perdido': {
      if (a === who || !close(a, who)) return;
      feel(a, 'inquietud', 0.35 * cred, `${who.name} no volvió a casa`, who.id);
      think(a, s, `Dicen que ${who.name} no volvió a casa${by}. Ojalá aparezca.`);
      return;
    }
    case 'llegada': {
      if (a === who || a.traits.curiosidad < 0.55) return;
      think(a, s, teller === who ? `Conocí a ${who.name}, que llegó de afuera. Tendrá cosas para contar.`
        : `Llegó alguien de afuera, ${gx(who, 'un tal', 'una tal')} ${who.name}${by}. Me gustaría conocer${lo(who)}.`);
      return;
    }
  }
}
/** La muerte de alguien: la pena de los amigos llega cuando se enteran (no antes); si fue tarde, flores a la tumba. */
function onDeathNews(s: Sim, a: Agent, n: News, dead: Agent, teller: Agent | undefined, by: string) {
  if (a.partner === dead.id || a.children.includes(dead.id) || a.parents.includes(dead.id)) {   // la pena de los más cercanos ya la puso la muerte
    if (MIND.on) think(a, s, `Se fue ${dead.name}. No puedo creerlo.`);
    return;
  }
  const o = a.op.get(dead.id);
  const sib = kinOf(a, dead);
  if (sib || (o && o.aff > 0.4)) {
    feel(a, 'pena', sib ? 0.7 : 0.25 + o!.aff * 0.35, `murió ${dead.name}`, dead.id);
    a.needs.social = clamp(a.needs.social + 0.3, 0, 1);
    remember(a, s.tick, teller ? `${teller.name} me contó que murió ${dead.name}` : `Murió ${dead.name}, que me importaba`, 0.8, dead.id);
    if (!MIND.on || noThink(a) || ageYears(a) < 8) return;
    const g = s.gatherings.find(x => x.kind === 'velorio' && !x.done && x.who.includes(dead.id));
    const gr = s.graves.find(x => x.who === dead.id);
    if (g && !g.expect.has(a.id) && s.tick < g.end - 4) {          // llega a tiempo al velorio
      const e = sib ? 1 : 0.6;
      g.expect.set(a.id, e);
      addDuty(s, a, 'reunion', dead.id, g.id, g.x, g.z, (g.end - s.tick) / 4, 0.75 + e * 1.1);
      think(a, s, `Murió ${dead.name}${by}. Voy a ir al velorio.`);
    } else if (gr && !g) {                                          // ya lo enterraron: flores a la tumba
      addDuty(s, a, 'tumba', dead.id, gr.id, gr.x, gr.z, 48, 0.7);
      think(a, s, `Me enteré tarde de que murió ${dead.name}${by}. Voy a llevarle flores.`);
    } else think(a, s, `Murió ${dead.name}${by}. ${gx(dead, 'Lo', 'La')} voy a extrañar.`);
    return;
  }
  if (!MIND.on) return;
  const m = n.ids.map(id => s.byId(id)).find(x => close(a, x));
  if (m) think(a, s, `Murió ${dead.name}${by}. Pobre ${m.name}.`);
}

// ------------------------------------------------------------- pedir perdón
/** Cada día: de lo que le pesa, ¿se anima a ir a pedir perdón? (de a una cosa) */
export function dailyConscience(s: Sim) {
  if (!MIND.on) return;
  for (const a of s.agents) {
    if (!a.alive || !a.faltas.length) continue;
    a.faltas = a.faltas.filter(f => s.tick - f.t < TICKS_PER_DAY * 60);
    if (!isAdult(a) || noThink(a) || a.duties.some(d => d.kind === 'disculpa')) continue;
    for (const f of a.faltas) {
      if (f.w < 0.2 || (f.asked && s.tick - f.asked < TICKS_PER_DAY * 12)) continue;
      const b = s.byId(f.to);
      if (!b || !b.alive) { f.asked = s.tick; f.w = 0; continue; }
      if (noThink(b) || (b.op.get(a.id)?.aff ?? 0) < -0.85) continue;       // a ese no se anima ni a acercarse
      const t = a.traits;
      if (!s.rng.chance(clamp(0.1 + t.empatia * 0.35 - t.agresion * 0.2 - t.ambicion * 0.08 + f.w * 0.3, 0.03, 0.7))) continue;
      f.asked = s.tick;
      addDuty(s, a, 'disculpa', b.id, 0, b.x, b.z, 40, 0.6 + f.w * 0.8);
      think(a, s, `Tengo que pedirle perdón a ${b.name} por ${f.why}.`);
      break;
    }
  }
}
/** Le pide perdón. El otro perdona o no, según su carácter, lo que lo quiere y lo grave que fue. */
/** a le pide perdón a b. Si b es quien vive el jugador, decide él (decided); si no, depende de cómo es b. */
export function apologize(s: Sim, a: Agent, b: Agent, gift: string, decided?: boolean) {
  dropDuty(a, 'disculpa', b.id);
  const f = a.faltas.find(x => x.to === b.id);
  if (!f) return;
  a.faltas = a.faltas.filter(x => x !== f);
  const ob = opinion(b, a.id);
  const p = clamp(0.3 + b.traits.empatia * 0.5 - b.traits.agresion * 0.3 + ob.aff * 0.3 + ob.trust * 0.2 - f.w * 0.3
    + (gift ? 0.15 : 0) - (b.grudge === a.id ? 0.15 : 0), 0.05, 0.95);
  const ok = decided ?? s.rng.chance(p);
  s.counters.apologies++; if (ok) s.counters.forgiven++;
  const what = gift ? ` y le trajo ${gift}` : '';
  if (ok) {
    a.emo.culpa = Math.max(0, a.emo.culpa - 0.6);
    feel(a, 'alegria', 0.15, `${b.name} ${lo(a)} perdonó`, b.id);
    if (b.emo.about.enojo === a.id) b.emo.enojo *= 0.4;
    if (b.grudge === a.id) b.grudge = 0;
    nudge(b, a.id, { aff: 0.2, trust: 0.12 }); nudge(a, b.id, { aff: 0.1, debt: 2 });
    grateful(s, a, b.id, `${b.name} ${lo(a)} perdonó`, 0.2);
    remember(a, s.tick, `Le pedí perdón a ${b.name} por ${f.why}, y me perdonó`, 0.7, b.id);
    remember(b, s.tick, `${a.name} vino a pedirme perdón${what}; ${gx(a, 'lo', 'la')} perdoné`, 0.65, a.id);
    think(a, s, `${b.name} me perdonó. Me saqué un peso de encima.`);
    life.shape(s, a, 'agresion', -0.03, `desde que ${b.name} ${lo(a)} perdonó`, false, `desde que ${b.name} me perdonó`);
    life.shape(s, b, 'empatia', 0.01, '', true);
    think(b, s, `${a.name} vino a pedirme perdón. Está bien: cualquiera se equivoca.`);
  } else {
    a.emo.culpa *= 0.6;
    feel(a, 'pena', 0.2, `${b.name} no ${lo(a)} perdonó`, b.id);
    nudge(b, a.id, { trust: 0.04 });
    remember(a, s.tick, `Le pedí perdón a ${b.name} por ${f.why}, pero no me perdonó`, 0.7, b.id);
    remember(b, s.tick, `${a.name} vino a pedirme perdón${what}; no se lo acepté`, 0.6, a.id);
    think(a, s, `Le pedí perdón a ${b.name}, pero no me lo aceptó.`);
    think(b, s, `${a.name} vino con disculpas. Que no crea que me olvido así nomás.`);
  }
  if (f.w >= 0.3) s.log(`${a.name} le pide perdón a ${b.name} por ${f.why}${what}: ${ok ? `${b.name} ${lo(a)} perdona` : `${b.name} no ${lo(a)} perdona`}`, 'social');
}

// ------------------------------------------------------------- promesas
/** En la charla puede salir una promesa: una mano con la obra, enseñar lo que el otro sueña aprender, pasar a verlo. */
export function maybePromise(s: Sim, a: Agent, b: Agent) {
  if (!MIND.on || !isAdult(a) || !isAdult(b) || a.promesas.length >= 2 || noThink(a) || a.trip) return;
  if (a.promesas.some(p => p.to === b.id) || (a.home && a.home === b.home) || a.partner === b.id) return;   // a los de la casa (y a la pareja) no se les promete: se hace
  const o = opinion(a, b.id), t = a.traits, fam = kinOf(a, b);
  if (o.aff < 0.2 && !fam) return;
  const day0 = s.tick - (s.tick % TICKS_PER_DAY), tomorrow = day0 + TICKS_PER_DAY;
  const make = (p: Omit<Promesa, 'made'>, urg: number, x: number, z: number) => {
    a.promesas.push({ ...p, made: s.tick });
    s.counters.promised++;
    addDuty(s, a, p.kind, b.id, p.ref, x, z, (p.until - s.tick) / 4, urg);
  };
  // 1) la obra del otro (su casa, su negocio), si él no tiene la suya en marcha
  const site = s.structs.find(st => !st.built && st.owner === b.id && !BUILD[st.kind].public);
  if (site && !s.structs.some(st => !st.built && st.owner === a.id) && s.rng.chance(0.1 + t.empatia * 0.25 + (fam ? 0.15 : 0))) {
    const house = site.kind === 'choza';
    const obra = `la obra ${BUILD[site.kind].fem ? 'de la' : 'del'} ${BUILD[site.kind].label.toLowerCase()}`;
    make({ kind: 'ayudar', to: b.id, ref: site.id, what: house ? 'su casa' : obra, what2: house ? 'mi casa' : obra, from: tomorrow + 8 * 4, until: tomorrow + 15 * 4 },
      0.85 + o.aff * 0.6 + (fam ? 0.3 : 0), site.x, site.z);
    think(a, s, `Le prometí a ${b.name} ir mañana a ayudar${lo(b)} con ${house ? 'su casa' : obra}.`);
    think(b, s, `${a.name} me prometió venir mañana a ayudarme con ${house ? 'mi casa' : obra}.`);
    remember(b, s.tick, `${a.name} me prometió venir a ayudarme con ${house ? 'mi casa' : obra}`, 0.4, a.id);
    if (house && rarely(s, `promesa-${a.id}-${b.id}`, 120) && rarely(s, 'promesa', 2)) s.log(`${a.name} le promete a ${b.name} ir mañana a ayudar${lo(b)} a levantar su casa`, 'social');
    return;
  }
  // 2) enseñarle lo que sueña aprender
  const asp = b.aspir.find(x => x.kind === 'aprender');
  const k = asp?.target as Know | undefined;
  if (k && a.know.has(k) && !b.know.has(k) && (o.aff > 0.25 || t.empatia > 0.6) && s.rng.chance(0.2 + t.empatia * 0.3)) {
    const lbl = KNOW[k].label.toLowerCase();
    const from = (hourOf(s.tick) < 15 ? day0 : tomorrow) + 17 * 4;
    make({ kind: 'ensenar', to: b.id, ref: 0, what: lbl, what2: lbl, from, until: from + TICKS_PER_DAY * 2 + 4 * 4 }, 0.8 + o.aff * 0.4, b.x, b.z);
    think(a, s, `Le prometí a ${b.name} enseñarle ${lbl}.`);
    think(b, s, `${a.name} me va a enseñar ${lbl}. ¡Por fin!`);
    remember(b, s.tick, `${a.name} me prometió enseñarme ${lbl}`, 0.45, a.id);
    return;
  }
  // 3) pasar a ver al que está de duelo
  if (knowsGrief(s, a, b) && o.aff > 0.3 && s.rng.chance(0.2 + t.empatia * 0.3)) {
    make({ kind: 'acompanar', to: b.id, ref: 0, what: '', what2: '', from: tomorrow + 17 * 4, until: tomorrow + 21 * 4 }, 0.8 + o.aff * 0.5, b.x, b.z);
    think(a, s, `Le dije a ${b.name} que mañana paso a ver${lo(b)}.`);
    think(b, s, `${a.name} me dijo que mañana pasa a verme.`);
  }
}
const promised = (p: Promesa, a: Agent) => p.kind === 'ayudar' ? `venir a ayudarme con ${p.what2}` : p.kind === 'ensenar' ? `enseñarme ${p.what2}` : 'pasar a verme';
/** Cumplió. */
export function keepPromise(s: Sim, a: Agent, kind: Promesa['kind'], to: number) {
  const p = a.promesas.find(x => x.kind === kind && x.to === to);
  if (!p) return;
  a.promesas = a.promesas.filter(x => x !== p);
  dropDuty(a, kind, to);
  const b = s.byId(to);
  if (!b || !b.alive) return;
  s.counters.kept++;
  nudge(b, a.id, { aff: 0.1, trust: 0.15, debt: 3 });
  grateful(s, b, a.id, `${a.name} cumplió lo que prometió`, 0.25);
  feel(a, 'orgullo', 0.06, 'cumplió su palabra');
  remember(b, s.tick, `${a.name} ${kind === 'ayudar' ? `vino a ayudarme con ${p.what2}` : kind === 'ensenar' ? `me enseñó ${p.what2}` : 'vino a verme'}, como me había prometido`, 0.55, a.id);
  think(b, s, kind === 'ayudar' ? `${a.name} vino a ayudarme, como había dicho.` : kind === 'ensenar' ? `${a.name} cumplió: me está enseñando ${p.what2}.` : `${a.name} vino a verme, como había dicho.`);
}
/** Se le pasó la hora: ¿tenía excusa? Si no, falló. */
export function checkPromises(s: Sim, a: Agent) {
  for (const p of [...a.promesas]) {
    if (s.tick <= p.until) continue;
    a.promesas = a.promesas.filter(x => x !== p);
    dropDuty(a, p.kind, p.to);
    const b = s.byId(p.to);
    if (!b || !b.alive) continue;
    if (p.kind === 'ayudar') { const st = s.structById(p.ref); if (!st || st.built) continue; }   // ya no hacía falta
    const excused = noThink(a) || isSick(a) || (a.trip && a.trip.stage !== 'prep') || a.emo.pena > 0.7
      || a.duties.some(d => d.kind === 'reunion' || d.kind === 'buscar' || d.kind === 'apagar' || d.kind === 'atender');
    if (excused) { s.counters.excused++; nudge(b, a.id, { trust: -0.03 }); think(b, s, `${a.name} no pudo venir. Habrá tenido sus razones.`); continue; }
    s.counters.broken++;
    nudge(b, a.id, { trust: -0.25, aff: -0.08 });
    feel(b, 'enojo', 0.15, `${a.name} no cumplió lo que le prometió`, a.id);
    remember(b, s.tick, `${a.name} me prometió ${promised(p, a)} y no vino`, 0.6, a.id);
    think(b, s, `${a.name} me prometió ${promised(p, a)} y no vino. No se puede confiar en cualquiera.`);
    wrong(s, a, b.id, `no cumplió lo que le prometió a ${b.name}`, 'no haber cumplido lo que le prometió', 0.4,
      `Le fallé a ${b.name}: le había prometido ${p.kind === 'ayudar' ? `ayudar${lo(b)} con ${p.what}` : p.kind === 'ensenar' ? `enseñarle ${p.what}` : `pasar a ver${lo(b)}`}.`);
    if ((kinOf(a, b) || (a.op.get(b.id)?.aff ?? 0) > 0.5) && p.kind === 'ayudar')
      s.log(`${a.name} le había prometido a ${b.name} ayudar${lo(b)} con ${p.what}, y no fue`, 'social');
  }
}
/** Lo que prometió, para la ficha. */
export function promisesText(s: Sim, a: Agent): string[] {
  return a.promesas.map(p => {
    const b = s.byId(p.to)?.name ?? '?';
    const when = Math.floor(p.from / TICKS_PER_DAY) > Math.floor(s.tick / TICKS_PER_DAY) ? 'mañana' : 'hoy';
    return p.kind === 'ayudar' ? `ayudar a ${b} con ${p.what} (${when})` : p.kind === 'ensenar' ? `enseñarle ${p.what} a ${b}` : `pasar a ver a ${b} (${when})`;
  });
}
/** Al no ir a un velorio o a una boda de alguien querido, sin excusa: culpa (y ganas de pedir perdón). */
export function missedGathering(s: Sim, b: Agent, kind: 'velorio' | 'boda', name: string, host: Agent | undefined, e: number) {
  if (!host) return;
  const what = kind === 'velorio' ? `no fue al velorio de ${name}` : `no fue a la boda de ${host.name}`;
  wrong(s, b, host.id, what, kind === 'velorio' ? `no haber ido al velorio de ${name}` : 'no haber ido a su boda', 0.25 + e * 0.3,
    kind === 'velorio' ? `No fui al velorio de ${name}. ${host.name} no se lo merecía.` : `No fui a la boda de ${host.name}. Qué vergüenza.`);
}
