// De qué se puede hablar con alguien. Nada está escrito de antemano: cada tema sale de lo que les pasó a los dos ese día
// (lo que se le ve al otro, lo que sabés de él, lo que hizo y lo que piensa hacer, lo que pasa en la isla, lo que viviste
// vos) y cambia de un día a otro, de una persona a otra y a medida que la charla avanza: lo que te contesta abre otros
// temas, y el otro también pregunta. Y lo que se dice pesa: consolar alivia la pena, una promesa queda anotada y se cumple
// o no, avisar de un incendio lo hace correr al pozo, una deuda se paga o se reclama, un remedio cura.
import type { Sim } from './sim';
import type { News } from './news';
import type { Structure } from './structures';
import type { Dog } from './animals';
import {
  Agent, AgendaItem, ageYears, isAdult, opinion, peekOp, nudge, remember, feel, worstInjury, partName, partHurt, dePart, injName,
  Injury, InjKind, eat, EmoKind, EMO_KINDS,
} from './agent';
import { clamp, TICKS_PER_DAY, DAYS_PER_YEAR, hourOf, dayOf } from './core';
import { KNOW, KNOW_LIST, BUILD, ITEMS, Item, Know, add, canLearn } from './economy';
import * as nw from './news';
import * as cs from './conscience';
import * as soc from './society';
import * as cg from './cognition';
import * as ev from './events';
import { metLongEnough } from './landing';
import { giftFor, GIFT_NAME, adopt, order, siteWork } from './mind';
import { vocationName } from './life';
import { BOAT, unBote } from './boats';
import { stormAfter } from './chatter';
import { gx, o_, lo, cap, low, seedOf, pick, HOW, knowsHow, la, yo, selfWhy, toYou, toMe, doing, willDo, when, greet, num, gerund, myGerund } from './speech';

export type Group = 'el' | 'vos' | 'mundo' | 'noticia' | 'pedir' | 'dar' | 'amor' | 'saber' | 'trabajo' | 'pelea' | 'juego' | 'familia' | 'chau';
export interface Topic {
  key: string;            // qué tema es: no se repite en la charla (ni en el día, salvo los que vuelven)
  label: string;          // lo que decís, en el botón
  say?: string;           // lo que decís de verdad, si es otra cosa ('' = no decís nada: es un gesto)
  w: number;              // cuánto pesa ahora: lo urgente y lo fresco, primero
  g: Group;               // de qué va (para que la lista no sea toda de lo mismo)
  again?: boolean;        // se puede volver a tocar el mismo día ("¿Y? ¿Estás mejor?")
  run: (t: Ctx) => void;  // lo que pasa
}
/** La charla, para los temas: quiénes hablan, qué se dice y cómo sigue. */
export interface Ctx {
  readonly s: Sim; readonly a: Agent; readonly b: Agent;
  say(text: string): void;        // dice el otro
  me(text: string): void;         // decís vos
  nar(text: string): void;        // lo que pasa
  ask(q: string, answers: Topic[]): void;              // te pregunta algo: lo próximo que digas es la respuesta
  then(...ts: (Topic | null | undefined | false)[]): void;   // lo que se abre después de esto
  end(): void;                    // se terminó la charla
  mark(key: string): void;        // ya se habló de esto hoy
  seen(key: string): boolean;     // ¿ya hablaron de esto?
  kin(): boolean; hostile(): boolean; afraid(): boolean;
  open(): boolean;                // te cuenta lo que le pasa de verdad
  close(): boolean;               // familia o amigo de verdad
  callYou(): string;              // cómo te dice ("amor", "ma", tu nombre)
  woke: boolean; turns: number;
}

const TPD = TICKS_PER_DAY;
const FOOD: Item[] = ['pan', 'pescado', 'baya', 'grano'];
const stepOf = (x: Agent) => x.plan?.steps[x.plan.i];
export const asleep = (x: Agent) => stepOf(x)?.op === 'dormir';
const foodOf = (x: Agent) => FOOD.find(it => (x.inv[it] ?? 0) > 0);
const foodName = (it: Item) => GIFT_NAME[it] ?? ITEMS[it].label.toLowerCase();
const hurt = (x: Agent): Injury | null => { const w = worstInjury(x); return w && w.severity >= 0.14 ? w : null; };
const WORK_OPS = new Set<string>(['talar', 'minar', 'obrar', 'turno', 'fabricar', 'forrajear', 'hierba', 'entregar', 'cavar', 'excavar', 'reformar', 'balde', 'tirar', 'pescar', 'pescarMar', 'hacerBote', 'arreglarBote']);
export const working = (x: Agent) => { const st = stepOf(x); return !!st && WORK_OPS.has(st.op); };
const nameOf = (s: Sim, id: number) => s.byId(id)?.name ?? '';
const dist = (p: { x: number; z: number }, q: { x: number; z: number }) => Math.hypot(p.x - q.x, p.z - q.z);
/** Lo que vivió hace poco (desde anoche), sin lo que guarda en secreto. */
const fresh = (s: Sim, x: Agent, hours = 20) => x.mem.filter(m => !m.secret && s.tick - m.t <= hours * 4);
/** "(lo prometió)", "(como quedamos)": lo que va entre paréntesis en la agenda no se dice. */
export const clean = (t: string) => t.replace(/\s*\(.*?\)\s*$/, '');
/** Lo que se trama no se cuenta ni se ve: quien va a robar o urde una venganza "da una vuelta" o "piensa en sus cosas". */
const SECRET = /^(urdir|merodear|tantear|conspirar|tramar|reunirse con|esperar a que nadie mire|esperar su momento|robar$)/;
export function secretOf(x: Agent): boolean {
  const st = stepOf(x), g = x.plan?.goal;
  if (!st) return false;
  const l = clean(st.label);
  return g === 'robar' || SECRET.test(l) || (g === 'venganza' && st.op !== 'golpear' && !/^encarar/.test(l));
}
/** Lo que hace, tal como lo ve otro (en infinitivo, como las etiquetas de los pasos). */
export function seenLabel(s: Sim, x: Agent): string {
  const st = stepOf(x);
  if (!st) return '';
  const l = clean(st.label);
  if (!secretOf(x)) return l;
  if (/nadie mire/.test(l)) return 'mirar para todos lados';
  if (st.op === 'esperar') return 'pensar en sus cosas';
  if (st.op === 'hablar') { const w = s.byId(st.a1); return w ? `hablar con ${w.name}` : 'charlar'; }
  return 'dar una vuelta';
}
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Los nombres de la isla (gente y perros), para no escribir "gorka me ayudó" en medio de una frase. */
const NAMES = new WeakMap<Sim, { n: number; set: Set<string> }>();
function names(s: Sim): Set<string> {
  const n = s.agents.length + s.dogs.length;
  let c = NAMES.get(s);
  if (!c || c.n !== n) { c = { n, set: new Set([...s.agents.map(x => x.name), ...s.dogs.map(d => d.name)]) }; NAMES.set(s, c); }
  return c.set;
}
/** Minúscula al principio, salvo que la frase empiece con un nombre. */
export const lowS = (s: Sim, t: string) => { const w = /^[A-Za-zÀ-ÿ]+/.exec(t)?.[0]; return w && names(s).has(w) ? t : low(t); };
/** Lo que le contaron de otro ("Tobal me habló bien de Dara"): no es algo que le pasó a él. */
const HEARSAY = /^\S+ me (habló|contó) /;
/** ¿La frase nombra a esta persona? */
const names1 = (text: string, x: Agent | undefined) => !!x && new RegExp(`(?<![A-Za-zÀ-ÿ])${esc(x.name)}(?![A-Za-zÀ-ÿ])`).test(text);

/** Cómo nombra x a y cuando habla de él: "mi hijo", "mi mamá", "mi compañera"… o por el nombre. */
export function mio(x: Agent, y: Agent): string {
  if (x.partner === y.id || (!y.alive && y.partner === x.id)) return gx(y, 'mi compañero', 'mi compañera');
  if (x.children.includes(y.id)) return gx(y, 'mi hijo', 'mi hija');
  if (x.parents.includes(y.id)) return gx(y, 'mi papá', 'mi mamá');
  if (x.parents.length && y.parents.some(p => x.parents.includes(p))) return gx(y, 'mi hermano', 'mi hermana');
  if (y.children.some(c => x.parents.includes(c))) return gx(y, 'mi abuelo', 'mi abuela');
  if (x.children.some(c => y.parents.includes(c))) return gx(y, 'mi nieto', 'mi nieta');
  return y.name;
}
export const kinish = (x: Agent, y: Agent) => mio(x, y) !== y.name;
/** Lo que está haciendo otro, dicho por un tercero: "está atendiendo su horno", "fue al pozo". */
export function doing3(label: string): string {
  const l = clean(label.trim());
  if (/^ir a ver a /.test(l)) return `fue ${l.slice(3)}`;
  if (/^ir /.test(l)) return `fue ${l.slice(3)}`;
  if (/^volver /.test(l)) return `está volviendo ${l.slice(7)}`;
  return `está ${gerund(l)}`;
}
/** ¿Habla de algo que pasó? ("vino a agradecerle", "terminó la casa"; no "le falta poco" ni "va a tener un hijo") */
const PAST3 = /(?<![A-Za-zÀ-ÿ])([a-zñáéíú]+ó|vino|dio|dijo|hizo|fue|tuvo|trajo|puso|pudo|supo|quiso|estuvo|vio)(?![A-Za-zÀ-ÿ])/i;
/** Lo que siente, en primera persona, con la causa y cuándo fue: "murió Haro" → "Murió mi papá"; "Ayer Gorka vino a
 *  agradecerme". A quien escucha se le habla de vos. Lo de hace más de una semana ya no se cuenta. */
export function whyOf(s: Sim, x: Agent, k: EmoKind, you: Agent): string {
  const why = x.emo.why[k];
  if (!why) return '';
  const at = x.emo.at[k], d = at === undefined ? 0 : dayOf(s.tick) - dayOf(at);
  if (d >= 7) return '';
  let t = selfWhy(why);
  const y = x.emo.about[k] ? s.byId(x.emo.about[k]!) : undefined;
  // a la familia se la nombra como familia ("murió mi papá"); a la pareja viva, por el nombre
  if (y && y.id !== you.id && !(y.alive && x.partner === y.id) && kinish(x, y)) t = t.replace(new RegExp(`(?<![A-Za-zÀ-ÿ])${esc(y.name)}(?![A-Za-zÀ-ÿ])`), mio(x, y));
  t = toYou(t, you);
  if (y && y.id === you.id) t = t.replace(/^cumplí (.+?) de casad[oa] con vos/, 'cumplimos $1 de casados').replace(/^voy a (tener un hijo|ser padre|ser madre)$/, 'vamos a tener un hijo')
    .replace(/^me junté con vos/, 'nos juntamos').replace(/^me casé con vos/, 'nos casamos');
  if (d >= 1 && at !== undefined && PAST3.test(why)) t = `${when(s, at)} ${lowS(s, t)}`;
  else if (/^cumpl/.test(t)) t = `hoy ${t}`;
  return cap(t);
}
export function topEmo(x: Agent, min = 0.28): EmoKind | null {
  const ks = EMO_KINDS.filter(k => x.emo[k] >= min).sort((p, q) => x.emo[q] - x.emo[p]);
  return ks[0] ?? null;
}
/** Cómo dice que anda: "Mal. Murió mi papá." / "¡Bien! Terminé mi casa." / "¡Bien! ¡Si me trajiste grano!" */
export function feelLine(s: Sim, x: Agent, k: EmoKind, you: Agent): string {
  const c = whyOf(s, x, k, you), dot = c ? ` ${c}.` : '';
  const yours = !!c && x.emo.about[k] === you.id;               // tiene que ver con quien pregunta
  const past = /^(Ayer|Anoche|El otro día|Hace)/.test(c);
  switch (k) {
    case 'alegria': return c ? (yours && !past ? `¡Bien! ¡Si ${lowS(s, c)}!` : `¡Bien! ${c}.`) : pick([`Content${o_(x)}.`, `Bien, content${o_(x)}.`, '¡Muy bien!'], s.day, x.id);
    case 'orgullo': return c ? `¡Muy bien! ${c}.` : '¡Muy bien!';
    case 'pena': return `${x.emo.pena > 0.6 ? 'Mal.' : 'Medio triste.'}${dot}`;
    case 'enojo': return `Con bronca.${dot}`;
    case 'inquietud': return `Preocupad${o_(x)}.${dot}`;
    case 'culpa': return `Mal conmigo mism${o_(x)}.${dot}`;
    case 'verguenza': return `Con un poco de vergüenza.${dot}`;
    case 'envidia': return 'Ahí ando.';
    case 'gratitud': return !c ? 'Bien.' : yours ? `Bien. Y no me olvido de que ${lowS(s, c)}.` : `Bien, agradecid${o_(x)}. ${c}.`;
    case 'esperanza': return c && /hijo|padre|madre/.test(c) ? `¡Bien! ${c}.` : `Bien, con ganas.${dot}`;
  }
}
/** Lo que se le ve (para el encabezado de la charla): sin leerle la mente. */
export function looks(s: Sim, b: Agent): string {
  if (asleep(b)) return `Dormid${o_(b)}`;
  const w = hurt(b);
  if (w) {
    if (w.kind === 'fiebre') return `Pálid${o_(b)}, con fiebre`;
    if (/pierna/.test(w.part) && w.severity > 0.25) return 'Rengueando';
    return `Con ${partHurt(w.part, w.treated ? 'vendado' : 'lastimado', w.treated ? 'vendada' : 'lastimada')}`;
  }
  const e = b.emo;
  if (e.pena > 0.55) return 'Con los ojos rojos';
  if (e.enojo > 0.55) return 'Con cara de pocos amigos';
  if (b.needs.sueno > 0.8) return 'Bostezando';
  if (b.pregnant && s.tick - b.pregnant > 16 * TPD) return 'Con la panza grande';
  if (e.alegria > 0.55 || e.orgullo > 0.5) return 'Sonriente';
  if (e.inquietud > 0.55) return 'Con cara de preocupación';
  const st = stepOf(b);
  if (st) return cap(gerund(seenLabel(s, b)));
  return ageYears(b) < 12 ? 'Jugando por ahí' : 'Sin nada que hacer';
}

// ===================================================================== lo que se hace por el otro
function healWith(s: Sim, x: Agent, amt: number) {
  for (const inj of x.body.injuries) { inj.severity = clamp(inj.severity - amt, 0, 1); inj.treated = true; }
  x.body.injuries = x.body.injuries.filter(i => i.severity > 0.03);
  x.health = clamp(x.health + amt * 0.3, 0, 1);
  s.counters.healed++;
}
const forWhat = (w: Injury | null) => !w ? '' : w.kind === 'fiebre' ? ' para la fiebre' : ` para ${injName(w.kind)} ${dePart(w.part)}`;
/** Un remedio de quien lo tiene a quien lo necesita. */
function giveRemedy(t: Ctx, giver: Agent, taker: Agent) {
  const { s } = t;
  const w = worstInjury(taker);
  add(giver.inv, 'remedio', -1);
  healWith(s, taker, 0.42);
  nudge(taker, giver.id, { aff: 0.12, trust: 0.06, debt: 4 });
  remember(taker, s.tick, `${giver.name} me dio un remedio${forWhat(w)}`, 0.6, giver.id);
  cs.grateful(s, taker, giver.id, `${giver.name} le dio un remedio`, 0.15);
}
const canTreat = (x: Agent) => ageYears(x) >= 12 && (x.know.has('medicina') || (x.know.has('herboristeria') && (x.inv.hierba ?? 0) > 0));
const CURE_LABEL: Record<InjKind, string> = {
  corte: 'Dejame curarte ese corte', quemadura: 'Dejame ponerte algo en la quemadura', fractura: 'Dejame entablillarte',
  golpe: 'Dejame ver ese golpe', fiebre: 'Te preparo algo para la fiebre',
};
/** Curarlo con lo que se sabe: el que sabe medicina, bien; el que conoce las hierbas, con hierbas. */
function treat(t: Ctx, healer: Agent, patient: Agent, w: Injury) {
  const { s, a } = t;
  const med = healer.know.has('medicina');
  if (!med) add(healer.inv, 'hierba', -1);
  const you = healer === a;                                   // lo hacés vos, o te lo hacen
  const P = partName(w.part), herbs = med ? '' : ' con hierbas';
  const what: Record<InjKind, [string, string]> = {
    corte: [`Le lavás el corte y se lo vendás${herbs}.`, `${healer.name} te lava el corte y te lo venda${herbs}.`],
    quemadura: [`Le ponés ${med ? 'un ungüento' : 'un emplasto de hierbas'} en la quemadura.`, `${healer.name} te pone ${med ? 'un ungüento' : 'un emplasto de hierbas'} en la quemadura.`],
    fractura: [`Le entablillás ${P} con dos maderas y una venda.`, `${healer.name} te entablilla ${P}. Duele, pero queda firme.`],
    golpe: [`Le ponés ${med ? 'paños fríos' : 'hierbas machacadas'} en el golpe.`, `${healer.name} te pone ${med ? 'paños fríos' : 'hierbas machacadas'} en el golpe.`],
    fiebre: ['Le preparás un té de hierbas para bajar la fiebre.', `${healer.name} te prepara un té de hierbas para la fiebre.`],
  };
  t.nar(what[w.kind][you ? 0 : 1]);
  healWith(s, patient, med ? 0.36 : 0.22);
  nudge(patient, healer.id, { aff: 0.1, trust: 0.06, debt: 3 });
  remember(patient, s.tick, `${healer.name} me curó${forWhat(w)}`, 0.55, healer.id);
  cs.grateful(s, patient, healer.id, `${healer.name} ${lo(patient)} curó`, 0.14);
}
/** Te ofrece de comer (si tiene y le nace). */
function offerFood(t: Ctx) {
  const { s, a, b } = t;
  const it = foodOf(b), o = peekOp(b, a.id);
  if (!it) { t.say(pick(['Yo tampoco tengo nada, perdoná.', 'Uh, no tengo nada encima. Probá en el mercado.'], s.tick, b.id)); return; }
  const will = t.kin() ? 1 : b.traits.empatia * 0.6 + o.aff * 0.6 - b.traits.codicia * 0.4 + ((b.inv[it] ?? 0) > 6 ? 0.3 : 0);
  if (will < 0.32) { t.say(pick(['Uh, y yo con lo justo…', 'Comé algo, che. Te va a hacer bien.'], s.tick, b.id)); return; }
  const n = Math.min(b.inv[it] ?? 0, it === 'pan' ? 1 : 2);
  add(b.inv, it, -n); add(a.inv, it, n); eat(a, it);
  nudge(a, b.id, { aff: 0.08, trust: 0.04, debt: 2 }); nudge(b, a.id, { aff: 0.02 });
  remember(a, s.tick, `${b.name} me convidó ${foodName(it)} cuando tenía hambre`, 0.45, b.id);
  t.say(`Tomá, comé un poco de ${foodName(it)}. No te podés quedar así.`);
  t.nar('Comés un poco. Te vuelve el alma al cuerpo.');
}
/** Te ayuda con lo que te duele: un remedio, una cura, o a quién ir a ver. */
function offerCure(t: Ctx, w: Injury) {
  const { s, a, b } = t;
  const o = peekOp(b, a.id), will = t.kin() || b.traits.empatia > 0.5 || o.aff > 0.3;
  if ((b.inv.remedio ?? 0) > 0 && will) { giveRemedy(t, b, a); t.say('Tomá, tengo un remedio. Tomalo ya, no seas cabez' + o_(a) + '.'); return; }
  if (canTreat(b) && will) { t.say('A ver, dejame mirar.'); treat(t, b, a, w); return; }
  const healer = s.agents.filter(x => x.alive && x !== a && x !== b && isAdult(x) && (x.know.has('medicina') || x.know.has('herboristeria')))
    .sort((p, q) => dist(p, a) - dist(q, a))[0];
  t.say(healer ? `Andá a ver a ${healer.name}, que sabe de ${healer.know.has('medicina') ? 'curar' : 'hierbas'}.` : 'Uh… cuidate mucho. Hacé reposo.');
}

// ===================================================================== lo que se le ve
function hurtStory(t: Ctx, w: Injury) {
  const { s, a, b } = t;
  if (w.byId === a.id) {
    feel(b, 'enojo', 0.1, `${a.name} encima le preguntó qué le pasó`, a.id);
    t.say(pick(['¿Encima me preguntás? Fuiste vos.', '¿Me estás cargando? Me lo hiciste vos.'], s.day, b.id));
    return;
  }
  const m = [...b.mem].reverse().find(x => x.t >= (w.day - 1) * TPD && /^(Me (lastimé|quemé|corté|caí|torcí|golpeé)|Caí enfermo|\S+ me (fracturó|dejó|pegó))/.test(x.text));
  const days = Math.max(0, s.day - w.day);
  let story: string;
  if (m) story = `${cap(when(s, m.t))} ${lowS(s, toYou(m.text, a))}.`;
  else story = w.kind === 'fiebre' ? `Tengo fiebre desde ${days === 0 ? 'esta mañana' : days === 1 ? 'ayer' : `hace ${num(days)} días`}.`
    : w.kind === 'corte' ? 'Me corté trabajando.' : w.kind === 'quemadura' ? 'Me quemé con el fuego.' : w.kind === 'fractura' ? 'Me caí mal. Me la quebré.' : 'Un golpe, nada más.';
  const pain = w.severity > 0.5 ? pick([' Me duele un montón.', ' No sabés cómo duele.'], s.day, b.id)
    : w.severity > 0.28 ? ' Duele, pero se aguanta.' : ' No es nada.';
  const cured = w.treated ? ' Ya me lo curaron.' : '';
  t.say(`${story}${pain}${cured}`);
  if (w.byId && w.byId !== a.id) { const x = s.byId(w.byId); if (x && peekOp(b, x.id).fear > 0.35) t.say(`No le digas a ${x.name} que te conté.`); }
  if (!w.treated && w.severity > 0.25) t.then(...healTopics(t, w));
}
function healTopics(t: Ctx, w: Injury): Topic[] {
  const { a, b } = t;
  const out: Topic[] = [];
  if ((a.inv.remedio ?? 0) > 0 && w.severity > 0.18) out.push({
    key: 'remedio', label: 'Darle un remedio', say: w.kind === 'fiebre' ? 'Tomá, tengo un remedio para la fiebre.' : 'Tomá, tengo un remedio. Te va a hacer bien.',
    w: 0.9 + w.severity, g: 'dar', run: tt => { giveRemedy(tt, a, b); tt.say(w.kind === 'fiebre' ? 'Gracias… Ojalá me baje.' : pick(['¡Gracias! Ya me siento mejor.', 'Te debo una. En serio.'], tt.s.tick, b.id)); },
  });
  if (canTreat(a) && !w.treated) out.push({ key: 'curar', label: CURE_LABEL[w.kind], w: 0.95 + w.severity, g: 'dar', run: tt => { treat(tt, a, b, w); tt.say(pick(['Gracias. Tenés buenas manos.', 'Ay… ya está. Gracias.'], tt.s.tick, b.id)); } });
  return out;
}
function gHerida(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const w = hurt(b);
  if (!w || ageYears(b) < 2) return [];
  const out: Topic[] = [];
  const care = t.close() || peekOp(a, b.id).aff > 0.3;
  if (!t.seen('herida')) out.push({
    key: 'herida', g: 'el', w: 1.05 + w.severity + (care ? 0.35 : 0),
    label: w.kind === 'fiebre' ? pick([`Te veo pálid${o_(b)}. ¿Estás bien?`, '¿Tenés fiebre? Estás ardiendo.'], s.day, b.id)
      : /pierna/.test(w.part) && w.severity > 0.25 ? '¿Por qué rengueás?' : `¿Qué te pasó en ${partName(w.part)}?`,
    run: tt => hurtStory(tt, w),
  });
  out.push(...healTopics(t, w));
  return out;
}
/** Lo escucharon: la pena se aliviana, y se acuerda de quién estuvo. */
function listened(t: Ctx) {
  const { s, a, b } = t;
  if (b.emo.pena <= 0.4 || peekOp(b, a.id).aff < -0.05) return;
  b.emo.pena = Math.max(0, b.emo.pena - 0.1 - a.traits.empatia * 0.1);
  nudge(b, a.id, { aff: 0.07, trust: 0.05 }); nudge(a, b.id, { aff: 0.03 });
  if (!t.seen('escucho')) {
    t.mark('escucho');
    cs.grateful(s, b, a.id, `${a.name} ${lo(b)} escuchó`, 0.1);
    remember(b, s.tick, `${a.name} me escuchó cuando andaba mal`, 0.5, a.id);
  }
}
function hug(t: Ctx): Topic {
  const { s, a, b } = t;
  const kid = ageYears(b) < 10;
  return {
    key: 'abrazo', label: kid ? 'Hacerle un mimo' : 'Darle un abrazo', say: '', w: 0.55 + b.emo.pena * 0.6, g: 'dar',
    run: tt => {
      const close = tt.close() || peekOp(b, a.id).aff > 0.4;
      if (!close && !kid) { tt.nar(`Lo abrazás. ${b.name} se queda dur${o_(b)} un segundo.`); tt.say('Bueno… gracias.'); nudge(b, a.id, { aff: 0.02 }); return; }
      tt.nar(b.emo.pena > 0.6 ? `${b.name} se deja abrazar y llora un rato, en silencio.` : kid ? `${b.name} se te cuelga del cuello.` : `${b.name} te abraza fuerte.`);
      b.emo.pena = Math.max(0, b.emo.pena - 0.14); b.needs.social = clamp(b.needs.social - 0.25, 0, 1);
      nudge(b, a.id, { aff: 0.06, trust: 0.03 }); nudge(a, b.id, { aff: 0.03 });
      if (b.emo.pena > 0.3) tt.say(pick(['Gracias. Lo necesitaba.', 'Gracias por estar.'], s.tick, b.id));
    },
  };
}
function feelStory(t: Ctx, k: EmoKind) {
  const { s, a, b } = t;
  const about = b.emo.about[k] ? s.byId(b.emo.about[k]!) : undefined;
  const c = whyOf(s, b, k, a);
  if (k === 'enojo' && about?.id === a.id) {
    const f = a.faltas.find(x => x.to === b.id);
    if (!t.open() && !t.close()) { t.say(pick(['¿Vos qué creés?', 'Dejalo así.'], s.day, b.id)); return; }
    t.say(c ? `Sí. ${c}. ${pick(['¿Te parece poco?', 'No me lo esperaba de vos.'], s.day, b.id)}` : 'Sí. Y vos sabés por qué.');
    if (f) t.then(perdonTopic(t, 1.6));
    return;
  }
  if (!t.open()) { t.say(pick(k === 'alegria' ? ['Nada, un buen día.', 'Cosas mías.'] : ['Nada, cosas mías.', 'No es nada. Ya se me va a pasar.', 'Prefiero no hablar de eso.'], s.day, b.id)); return; }
  t.mark(`emo:${k}`);
  switch (k) {
    case 'pena':
      t.say(c ? `${c}. ${pick(['No me lo puedo sacar de la cabeza.', 'Me pesa mucho.', 'No sé, ando mal.'], s.day, b.id)}` : 'No sé. Ando sin ganas de nada.');
      listened(t);
      t.then(hug(t), !t.seen('acomp') && isAdult(a) && { key: 'acomp', label: 'Si necesitás algo, avisame', w: 0.6, g: 'dar', run: (tt: Ctx) => {
        nudge(b, a.id, { aff: 0.05, trust: 0.06 }); remember(b, s.tick, `${a.name} me dijo que cuente con ${gx(a, 'él', 'ella')}`, 0.35, a.id);
        tt.say(pick(['Gracias. De verdad.', 'Lo sé. Gracias.'], s.tick, b.id));
      } });
      break;
    case 'enojo':
      t.say(c ? `${c}. ${pick(['¡Me tiene harto' + (b.sex === 'f' ? 'a' : '') + '!', 'No lo puedo creer.', 'Ya me va a escuchar.'], s.day, b.id)}` : '¡Todo me sale mal!');
      if (about && about.id !== a.id) t.then(
        { key: 'calmar', label: 'No le des bola', w: 0.5, g: 'el', run: tt => { b.emo.enojo *= 0.8; tt.say(pick(['Tenés razón. No vale la pena.', 'Es fácil decirlo.'], s.tick, b.id)); } },
        { key: 'razon', label: 'Tenés razón, se pasó', w: 0.45, g: 'el', run: tt => { nudge(b, a.id, { aff: 0.04 }); cs.hearsay(b, about.id, { aff: -0.03 }); tt.say('¿Viste? No soy yo el problema.'); } },
      );
      break;
    case 'inquietud':
      t.say(c ? `${c}. ${pick(['No sé qué va a pasar.', `Me tiene preocupad${o_(b)}.`], s.day, b.id)}` : 'No sé… tengo un mal presentimiento.');
      t.then({ key: 'calma2', label: 'Va a salir todo bien', w: 0.5, g: 'el', run: tt => { b.emo.inquietud = Math.max(0, b.emo.inquietud - 0.12); tt.say(pick(['Ojalá tengas razón.', 'Gracias. Necesitaba escucharlo.'], s.tick, b.id)); } });
      break;
    case 'alegria':
      {
        const won = /(terminé|levanté|diseñé|aprendí|descubrí|conseguí|gané|estrené|cumplí mi sueño)/i.test(c);
        const w0 = b.emo.why.alegria ?? '', others = /^nació \S+, (el hijo|la hija) de |^\S+ (y \S+ )?se (juntaron|casaron)/.test(w0);
        const tail = others ? (about?.id === a.id ? '¡Felicitaciones, de verdad!' : pick(['¡Qué alegría!', `Me puso muy content${o_(b)}.`], s.day, b.id))
          : about?.id === a.id ? pick(['¡Me hiciste el día!', 'Gracias por eso.'], s.day, b.id)
          : /(agradec|me trajo|me regaló|me convidó)/.test(c) ? pick(['Me alegró el día.', 'Qué lindo gesto, ¿no?'], s.day, b.id)
          : won ? pick(['Por fin.', 'Estoy que no entro en mí.', 'Me costó, pero salió.'], s.day, b.id)
            : ageYears(b) < 13 ? '¡Fue lo más!' : pick(['Estoy que no entro en mí.', 'No lo puedo creer.'], s.day, b.id);
        t.say(c ? `¡${c}! ${tail}` : '¡Hoy es un buen día, nada más!');
      }
      t.then({ key: 'felic', label: '¡Me alegro mucho!', w: 0.5, g: 'el', run: tt => { nudge(b, a.id, { aff: 0.04 }); feel(b, 'alegria', 0.04, b.emo.why.alegria ?? 'un buen día'); tt.say('¡Gracias!'); } });
      break;
    default:
      t.say(c ? `${c}.` : 'Nada, cosas mías.');
  }
}
function gAnimo(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (ageYears(b) < 5 || asleep(b)) return [];
  const e = b.emo, out: Topic[] = [];
  const grief = nw.knowsGrief(s, a, b);
  if (e.pena > 0.4 && !grief && !t.seen('pena'))
    out.push({ key: 'pena', label: pick(['Te veo triste. ¿Qué te pasa?', '¿Estás bien? Tenés cara de triste.', '¿Qué te pasa? Contame.'], s.day, b.id), w: 0.9 + e.pena, g: 'el', run: tt => feelStory(tt, 'pena') });
  if (e.enojo > 0.45 && !t.seen('enojo')) {
    if (e.about.enojo === a.id) out.push({ key: 'enojo', label: `¿Estás enojad${o_(b)} conmigo?`, w: 1.3, g: 'pelea', run: tt => feelStory(tt, 'enojo') });
    else out.push({ key: 'enojo', label: pick(['¿Qué te pasa? Tenés una cara…', '¿Quién te hizo enojar?'], s.day, b.id), w: 0.8 + e.enojo * 0.5, g: 'el', run: tt => feelStory(tt, 'enojo') });
  }
  if (e.inquietud > 0.45 && !t.seen('inquietud')) out.push({ key: 'inquietud', label: `Te noto preocupad${o_(b)}.`, w: 0.75 + e.inquietud * 0.5, g: 'el', run: tt => feelStory(tt, 'inquietud') });
  const byYou = e.about.alegria === a.id && s.tick - (e.at.alegria ?? -999) < 12;   // se la diste vos recién: ya sabés por qué
  if (e.alegria > 0.5 && !byYou && !t.seen('alegria') && !t.seen('emo:alegria'))
    out.push({ key: 'alegria', label: pick([`¡Qué cara de content${o_(b)}! ¿Qué pasó?`, '¡Estás radiante! ¿Qué pasó?'], s.day, b.id), w: 0.7 + e.alegria * 0.5, g: 'el', run: tt => feelStory(tt, 'alegria') });
  if (b.needs.sueno > 0.75 && !t.seen('sueno')) out.push({ key: 'sueno', label: `Tenés cara de cansad${o_(b)}.`, w: 0.5 + b.needs.sueno * 0.3, g: 'el', run: tiredStory });
  if (e.pena > 0.35 && ageYears(b) >= 3 && (t.close() || peekOp(b, a.id).aff > 0.3) && !t.seen('abrazo')) out.push(hug(t));
  return out;
}
function tiredStory(t: Ctx) {
  const { s, b } = t;
  const baby = b.children.map(id => s.byId(id)).find(c => c && c.alive && ageYears(c) < 1.5);
  const H = hourOf(s.tick);
  const worked = b.agendaDay === s.day ? b.agenda.filter(x => x.done && x.to - x.from >= 4).length : 0;
  let line: string;
  if (baby) line = `${baby.name} no me deja dormir. Se despierta a cada rato.`;
  else if (b.lodged) line = 'Es que no es lo mismo dormir en casa ajena.';
  else if (b.emo.pena > 0.35 || b.emo.inquietud > 0.35) line = 'Anoche no pegué un ojo. Me quedé pensando.';
  else if (worked || H >= 18) line = pick(['Fue un día largo. No veo la hora de acostarme.', `Trabajé todo el día. Estoy muert${o_(b)}.`], s.day, b.id);
  else line = 'Dormí mal. No sé qué me pasa.';
  t.say(line);
  if (H >= 20 || H < 5) t.then({ key: 'adormir', label: 'Andá a dormir', w: 0.6, g: 'el', run: tt => { tt.say('Sí, ya me voy.'); adopt(b, tt.s, 'sueno'); tt.end(); } });
}

// ===================================================================== ¿cómo andás? (y él te pregunta a vos)
function gComo(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (ageYears(b) < 4 || asleep(b)) return [];
  if (t.seen('como')) {
    const bad = b.emo.pena > 0.35 || (hurt(b)?.severity ?? 0) > 0.3 || b.emo.inquietud > 0.45;
    return bad ? [{ key: 'como', label: '¿Y? ¿Estás mejor?', w: 0.7, g: 'el', again: true, run: howAreYou }] : [];
  }
  return [{ key: 'como', label: pick(['¿Cómo andás?', '¿Cómo va todo?', '¿Qué tal?', '¿Cómo estás?', '¿Todo bien?'], s.day, a.id, b.id), w: 0.5, g: 'el', run: howAreYou }];
}
function howAreYou(t: Ctx) {
  const { s, a, b } = t;
  const open = t.open(), n = b.needs;
  const body = n.hambre > 0.75 ? 'Con un hambre bárbara.' : n.sed > 0.75 ? `Muert${o_(b)} de sed.` : n.sueno > 0.8 ? `Muert${o_(b)} de sueño.` : n.dolor > 0.45 ? 'Me duele todo.' : '';
  const top = topEmo(b);
  let line: string;
  if (!top) line = pick([`Bien, tranquil${o_(b)}.`, 'Ahí ando. No me quejo.', 'Bien, por suerte.', 'Tirando.', 'Bien. Con mucho trabajo, pero bien.'], s.day, b.id, a.id);
  else if (!open) line = top === 'alegria' || top === 'orgullo' || top === 'esperanza' ? '¡Bien!' : pick(['Bien, bien.', 'Ahí ando.', 'Tirando.'], s.day, b.id);
  else if ((t.seen('pena') || t.seen('emo:pena')) && b.emo.pena > 0.25 && top !== 'pena') line = pick(['Ahí ando. Tratando de no pensar.', 'Ahí voy. Un día a la vez.'], s.day, b.id);
  else if (t.seen(`emo:${top}`)) line = ['alegria', 'orgullo', 'esperanza', 'gratitud'].includes(top) ? pick(['¡Bien!', '¡Muy bien!'], s.day, b.id) : pick(['Ahí ando.', 'Tirando.'], s.day, b.id);
  else { line = feelLine(s, b, top, a); t.mark(`emo:${top}`); }
  t.say(`${line} ${body}`.trim());
  if (open && b.emo.pena > 0.4) { listened(t); t.then(hug(t)); }
  if (t.hostile() || ageYears(b) < 6) return;
  if ((!working(b) || t.close()) && seedOf(s.tick, b.id, 'yv') % 4 !== 0) askBack(t);
}
/** Cómo anda, dicho corto, cuando el porqué ya lo contó. */
function shortFeel(x: Agent, k: EmoKind): string {
  switch (k) {
    case 'pena': return 'Mal todavía.';
    case 'enojo': return 'Con bronca todavía.';
    case 'inquietud': return `Preocupad${o_(x)}, la verdad.`;
    case 'culpa': return 'Ahí ando.';
    default: return '¡Bien!';
  }
}
function askBack(t: Ctx) {
  const { s, a, b } = t;
  const ans: Topic[] = [];
  const top = topEmo(a), w = hurt(a);
  const bad = (!!top && ['pena', 'enojo', 'inquietud', 'culpa'].includes(top)) || (!!w && w.severity > 0.25) || a.needs.hambre > 0.7;
  const fine = pick(['Bien, bien.', 'Bien, gracias.', 'Ahí ando.'], s.day, a.id);
  ans.push({ key: 'yv:bien', label: fine, w: 1, g: 'vos', run: tt => {
    const knows = tt.close() || peekOp(b, a.id).known > 0.65;
    if (bad && knows && seedOf(s.tick, a.id) % 2 === 0) tt.say(pick(['Mmm… no te creo nada. Te conozco.', 'Esa cara dice otra cosa.'], s.tick, b.id));
    else if (fine === 'Ahí ando.') tt.say(pick(['Bueno… ya va a mejorar.', 'Te entiendo. Hay días así.', '¿Ahí andás? Cualquier cosa, avisame.'], s.tick, b.id));
    else tt.say(pick(['Me alegro.', '¡Qué bueno!', 'Bueno, me alegro.'], s.tick, b.id));
  } });
  const bt = topEmo(b), same = !!top && !!bt && feelLine(s, a, top, b) === feelLine(s, b, bt, a);
  const told = !!top && (t.seen('yo:emo') || t.seen(`said:${a.emo.about[top] ?? -1}`));
  if (top && told && !same) ans.push({ key: 'yv:emo', label: shortFeel(a, top), w: 1, g: 'vos', run: tt => tt.say(['pena', 'enojo', 'inquietud', 'culpa'].includes(top) ? pick(['Ya va a pasar.', 'Te entiendo.'], s.tick, b.id) : pick(['¡Me alegro!', '¡Qué bueno!'], s.tick, b.id)) });
  else if (top && same) ans.push({ key: 'yv:emo', label: pick(['¡Igual que vos!', '¡Yo también! Todavía no lo puedo creer.'], s.day, a.id), w: 1, g: 'vos', run: tt => tt.say(pick(['¡Qué lindo!', '¡Ya sé!'], s.tick, b.id)) });
  else if (top) ans.push({ key: 'yv:emo', label: feelLine(s, a, top, b), w: 1, g: 'vos', run: tt => { tt.mark('yo:emo'); reactToFeeling(tt, top); } });
  if (a.needs.hambre > 0.6) ans.push({ key: 'yv:hambre', label: a.needs.hambre > 0.85 ? `Muert${o_(a)} de hambre. No comí nada.` : 'Con hambre.', w: 1, g: 'vos', run: offerFood });
  if (w && w.severity > 0.2) ans.push({ key: 'yv:herida', label: w.kind === 'fiebre' ? 'Con fiebre. Me siento muy mal.' : `Me duele ${partName(w.part)}.`, w: 1, g: 'vos', run: tt => offerCure(tt, w) });
  if (a.needs.sueno > 0.75) ans.push({ key: 'yv:sueno', label: `Cansad${o_(a)}. Dormí poco.`, w: 1, g: 'vos', run: tt => tt.say(pick(['Andá a dormir, entonces.', 'Se te nota. Descansá un poco.'], s.tick, b.id)) });
  t.ask(pick(['¿Y vos?', '¿Y vos cómo andás?', '¿Y vos qué tal?'], s.tick, b.id), ans);
}
function reactToFeeling(t: Ctx, k: EmoKind) {
  const { s, a, b } = t;
  const emp = b.traits.empatia, close = t.close();
  switch (k) {
    case 'pena': case 'culpa': case 'inquietud': case 'verguenza': {
      t.say(emp > 0.55 || close ? pick(['Uh… lo siento mucho. Si necesitás algo, acá estoy.', 'Cuánto lo siento. Contá conmigo para lo que sea.'], s.tick, b.id)
        : pick(['Uh, qué macana.', 'Y bueno… ya va a pasar.'], s.tick, b.id));
      if (emp > 0.4 || close) { a.emo.pena = Math.max(0, a.emo.pena - 0.08); a.emo.inquietud = Math.max(0, a.emo.inquietud - 0.05); nudge(a, b.id, { aff: 0.05, trust: 0.03 }); }
      if ((emp > 0.6 || close) && k === 'pena') t.nar(`${b.name} te pone una mano en el hombro.`);
      return;
    }
    case 'enojo':
      t.say(a.emo.about.enojo === b.id ? pick(['¿Conmigo? ¿Y yo qué hice?', 'Si es por mí, decímelo de frente.'], s.tick, b.id)
        : pick(['Te entiendo. Yo también estaría así.', 'No te hagas mala sangre.'], s.tick, b.id));
      return;
    default: {
      const envy = b.emo.envidia > 0.3 || (b.traits.codicia > 0.65 && b.traits.empatia < 0.4);
      const why = a.emo.why[k] ?? '', who = a.emo.about[k] ? s.byId(a.emo.about[k]!) : undefined;
      const fam = /hijo|padre|madre|casad|nació/.test(why) && !/encontr|salv|rescat/.test(why) && !/^nació \S+, (el hijo|la hija) de /.test(why);
      const luck = /encontr|salv|rescat|curó|apareció/.test(why);
      const won = k === 'orgullo' || /(terminó|levantó|diseñó|aprendió|consiguió|ganó|estrenó|cumplió su sueño)/.test(why);
      const sib = fam && b.parents.includes(a.id) && /(padre|madre|hijo)/.test(why) && /(va a|voy a|vamos a)/.test(why + (feelLine(s, a, k, b)));
      t.say(envy && k !== 'gratitud' && !luck ? pick(['Mirá vos… qué suerte tenés.', 'Ah, bien por vos.'], s.tick, b.id)
        : fam && who?.id === b.id ? pick(['¡Sí! No veo la hora.', `¡Ya sé! Estoy tan content${o_(b)}.`], s.tick, b.id)
        : sib ? pick(['¡¿Voy a tener un hermanito?! ¡Qué bueno!', '¡¿En serio?! ¡Un hermanito!'], s.tick, b.id)
        : fam ? pick(['¡Felicitaciones! Qué lindo.', `¡Felicitaciones! Me pone muy content${o_(b)}.`], s.tick, b.id)
          : k === 'gratitud' && who?.id === b.id ? pick(['No es nada. Para eso estamos.', 'No hace falta que me agradezcas.'], s.tick, b.id)
            : k === 'gratitud' || luck ? (who && who.id !== b.id && peekOp(b, who.id).aff > 0.4 ? `${who.name} es un sol.` : pick(['¡Qué suerte! Menos mal.', 'Hay gente buena, ¿viste?'], s.tick, b.id))
              : won ? pick(['¡Te lo merecés!', '¡Bien ahí!', '¡Felicitaciones!'], s.tick, b.id)
                : pick(['¡Qué bueno! Me alegro mucho.', '¡Bien ahí!', 'Me alegro.'], s.tick, b.id));
      if (!envy) { nudge(b, a.id, { aff: 0.03 }); nudge(a, b.id, { aff: 0.03 }); }
    }
  }
}

// ===================================================================== lo que sabés de él
/** Las noticias que lo tocan y que vos sabés: el pésame, las felicitaciones, el susto. Cada una se dice una sola vez. */
function gSuyas(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (ageYears(b) < 6) return [];
  const out: Topic[] = [];
  const hits: News[] = [];
  for (const id of a.heard.keys()) {
    const n = s.newsById.get(id);
    if (!n || s.tick - n.t > 14 * TPD || t.seen(`n:${n.id}`)) continue;
    if (n.kind === 'pelea' && n.who2 === b.id) { hits.push(n); continue; }
    const tp = aboutYou(t, n, (s.tick - n.t) / TPD);
    if (tp) out.push(tp);
  }
  // si le pegaron más de una vez, se pregunta una sola vez
  hits.sort((p, q) => q.t - p.t);
  const tp = hits.length ? aboutYou(t, hits[0], (s.tick - hits[0].t) / TPD) : null;
  if (tp) out.push({ ...tp, label: hits.length > 1 ? 'Supe que te volvieron a pegar. ¿Estás bien?' : tp.label, run: tt => { for (const h of hits) tt.mark(`n:${h.id}`); tp.run(tt); } });
  return out;
}
function aboutYou(t: Ctx, n: News, age: number): Topic | null {
  const { s, a, b } = t;
  const key = `n:${n.id}`, x = s.byId(n.who), y = n.who2 ? s.byId(n.who2) : undefined;
  const fade = (w: number, k = 0.08) => Math.max(0.3, w - age * k);
  switch (n.kind) {
    case 'muerte': {
      if (!x || !(n.ids.includes(b.id) || n.who2 === b.id) || x.id === a.id) return null;
      const ours = kinish(a, x);
      return { key, label: ours ? pick([`Todavía no puedo creer lo de ${x.name}.`, `Cómo se extraña a ${x.name}…`], s.day, a.id) : pick([`Me enteré de lo de ${x.name}. Lo siento mucho.`, `Lo siento mucho por ${x.name}.`], s.day, a.id),
        w: fade(2.2), g: 'noticia', run: tt => condolence(tt, n, x, ours) };
    }
    case 'nacimiento': {
      if (!x || !x.alive || !(n.who2 === b.id || n.ids.includes(b.id))) return null;
      if (a.children.includes(x.id)) return null;
      return { key, label: `¡Felicitaciones por ${x.name}!`, w: fade(1.6, 0.06), g: 'noticia', run: tt => {
        feel(b, 'alegria', 0.08, `${a.name} lo felicitó por ${x.name}`, a.id); nudge(b, a.id, { aff: 0.06 });
        tt.say(`¡Gracias! Es ${gx(x, 'un varón', 'una nena')} hermos${o_(x)}. ${b.needs.sueno > 0.6 ? 'No duerme nada, pero es hermos' + o_(x) + '.' : '¿Querés venir a conocer' + lo(x) + '?'}`);
      } };
    }
    case 'pareja': {
      const other = n.who === b.id ? y : n.who2 === b.id ? x : undefined;
      if (!other || other.id === a.id || b.partner !== other.id) return null;
      return { key, label: `¡Felicitaciones! Me enteré de lo de ${other.name}.`, w: fade(1.3, 0.05), g: 'noticia', run: tt => {
        nudge(b, a.id, { aff: 0.05 });
        tt.say(pick([`¡Gracias! Estamos muy contentos.`, `¡Gracias! ${other.name} es lo mejor que me pasó.`], s.day, b.id));
      } };
    }
    case 'incendio': {
      if (n.who !== b.id && !n.ids.includes(b.id)) return null;
      return { key, label: n.who === b.id ? 'Me enteré de lo de tu casa. ¿Están bien?' : `Me enteré del incendio. ¿Están bien?`, w: fade(2, 0.1), g: 'noticia', run: tt => fireTalk(tt, n) };
    }
    case 'robo': {
      if (n.who2 !== b.id || !x || x.id === a.id) return null;
      return { key, label: `Supe que ${x.name} te robó.`, w: fade(1.2), g: 'noticia', run: tt => {
        const o = peekOp(b, x.id);
        tt.say(o.fear > 0.35 ? `Sí. Y no quiero ni cruzármel${lo(x).slice(1)}.` : pick([`Sí. Si ${lo(x)} vuelvo a ver por casa…`, 'Qué bronca. Y yo que confiaba en la gente.'], s.day, b.id));
        nudge(b, a.id, { trust: 0.02 });
      } };
    }
    case 'pelea': {
      if (n.who2 === b.id && x && x.id !== a.id) return { key, label: `Supe que ${x.name} te pegó. ¿Estás bien?`, w: fade(1.25), g: 'noticia', run: tt => {
        tt.say(peekOp(b, x.id).fear > 0.3 ? `Le tengo miedo. No quiero cruzármel${lo(x).slice(1)}.` : pick(['Ya me las va a pagar.', 'Estoy bien. Fue más el susto.'], s.day, b.id));
      } };
      if (n.who === b.id && y && y.id !== a.id) return { key, label: `¿Qué pasó con ${y.name}?`, w: fade(0.9), g: 'noticia', run: tt => {
        tt.say(b.emo.culpa > 0.2 || b.faltas.some(f => f.to === y.id) ? 'Me pasé. Ya sé. No me lo recuerdes.' : pick(['Se lo buscó.', 'No me hagas hablar.'], s.day, b.id));
      } };
      return null;
    }
    case 'enfermo': {
      if (n.who !== b.id || hurt(b)) return null;
      return { key, label: `¿Ya estás mejor? Me dijeron que estabas ${n.tag || 'mal'}.`, w: fade(0.9), g: 'noticia', run: tt => {
        nudge(b, a.id, { aff: 0.04 });
        tt.say(pick(['Sí, ya pasó. Gracias por preguntar.', 'Mucho mejor. Fue un susto nomás.'], s.day, b.id));
      } };
    }
    case 'logro': {
      if (n.who !== b.id) return null;
      const st = n.ref ? s.structById(n.ref) : undefined;
      const label = n.tag === 'choza' ? '¡Felicitaciones por la casa nueva!' : n.tag === 'reforma' ? '¡Me dijeron que estrenaste casa!'
        : n.tag.startsWith('sueno:') ? '¡Me enteré de que cumpliste tu sueño!' : st ? `¡Felicitaciones por ${la(st.kind)}!` : '¡Felicitaciones!';
      return { key, label, w: fade(1.2, 0.06), g: 'noticia', run: tt => {
        feel(b, 'orgullo', 0.05, b.emo.why.orgullo ?? 'lo felicitaron'); nudge(b, a.id, { aff: 0.05 });
        const helped = st && a.mem.some(m => m.other === b.id && /^Ayudé a levantar/.test(m.text));
        tt.say(`¡Gracias! ${pick(['Me costó, pero lo logré.', 'Todavía no lo puedo creer.', 'Fue mucho trabajo.'], s.day, b.id)}${helped ? ' Y vos me diste una mano, eh.' : ''}`);
      } };
    }
    case 'eleccion':
      if (n.who !== b.id) return null;
      return { key, label: `¡Felicitaciones, ${gx(b, 'presidente', 'presidenta')}!`, w: fade(1.1, 0.05), g: 'noticia', run: tt => tt.say(pick(['Gracias. Ahora empieza lo difícil.', 'Gracias. No los voy a defraudar.'], s.day, b.id)) };
    case 'rescate':
      if (n.who === b.id && y && (y.id === a.id || kinish(a, y))) return { key, label: y.id === a.id ? 'Gracias otra vez por ir a buscarme.' : `Gracias otra vez por lo de ${y.name}.`, w: fade(1.4, 0.05), g: 'noticia', run: tt => {
        nudge(b, a.id, { aff: 0.05 }); nudge(a, b.id, { aff: 0.04 }); tt.mark('yo:emo');
        tt.say(pick([`No es nada. Lo importante es que ${y.id === a.id ? 'estás' : 'está'} bien.`, 'Para eso estamos.'], s.day, b.id));
      } };
      if (n.who === b.id && y && y.id !== a.id) return { key, label: `Me contaron que encontraste a ${y.name}.`, w: fade(0.8), g: 'noticia', run: tt => { feel(b, 'orgullo', 0.04, `encontró a ${y.name}`); tt.say(`Sí. ${pick(['No ' + lo(y) + ' podía dejar ahí.', 'Cualquiera hubiera hecho lo mismo.'], s.day, b.id)}`); } };
      if (n.who2 === b.id && x) return { key, label: '¡Qué susto! ¿Ya estás bien?', w: fade(1), g: 'noticia', run: tt => tt.say(`Ya pasó. Si no fuera por ${x.id === a.id ? 'vos' : x.name}…`) };
      return null;
    case 'llegada':
      if (n.who !== b.id || age > 20) return null;
      return { key, label: '¿Y? ¿Cómo te trata la isla?', w: 0.7, g: 'noticia', run: tt => {
        let good = 0; for (const o of b.op.values()) if (o.aff > 0.25) good++;
        tt.say(good >= 2 ? 'Bien. La gente es buena acá.' : 'Me cuesta un poco. No conozco a nadie.');
        if (good < 2) nudge(b, a.id, { aff: 0.06 });
      } };
    case 'perdido': {
      if (!x || x.lost || !n.ids.includes(b.id) || age > 4) return null;
      return { key, label: `¡Qué susto lo de ${x.name}! ¿Ya está bien?`, w: fade(1.1, 0.2), g: 'noticia', run: tt => tt.say('Sí, ya está en casa. No sabés el susto que me pegué.') };
    }
  }
  return null;
}
function condolence(t: Ctx, n: News, dead: Agent, ours: boolean) {
  const { s, a, b } = t;
  b.emo.pena = Math.max(0, b.emo.pena - 0.14 - a.traits.empatia * 0.08);
  nudge(b, a.id, { aff: 0.1, trust: 0.06 });
  cs.grateful(s, b, a.id, `${a.name} le dio el pésame`, 0.12);
  remember(b, s.tick, `${a.name} me dio el pésame por ${dead.name}`, 0.5, a.id);
  cg.think(b, s, `${a.name} me dio el pésame. Se agradece.`);
  if (ours) t.say(pick([`Para vos también debe ser muy duro.`, `Ya sé… Vos también ${lo(dead)} querías.`], s.day, b.id));
  else t.say(pick(['Gracias. Todavía no lo puedo creer.', `Gracias… Se ${lo(dead)} extraña mucho.`, 'Gracias por decírmelo.'], s.day, b.id));
  const memo = b.mem.slice().reverse().find(m => m.other === dead.id && m.weight >= 0.4 && !/^Perdí/.test(m.text));
  if (memo && (t.close() || peekOp(b, a.id).aff > 0.3)) t.say(`${pick(['Me acuerdo de', 'No me olvido de'], s.day, b.id)} cuando ${lowS(s, toYou(memo.text, a))}.`);
  t.then({ key: 'acomp', label: 'Si necesitás algo, avisame', w: 0.6, g: 'dar', run: tt => {
    nudge(b, a.id, { aff: 0.05, trust: 0.06 }); tt.say(pick(['Gracias. De verdad.', 'Lo sé. Gracias.'], s.tick, b.id));
  } }, hug(t));
  void n;
}
function fireTalk(t: Ctx, n: News) {
  const { s, a, b } = t;
  const host = b.lodged ? s.byId(b.lodged) : undefined;
  if (b.home && s.tick - n.t > 3 * TPD) t.say('Ya está, ya tenemos techo otra vez. Fue un susto.');
  else if (host) t.say(`Se perdió todo. Ahora estamos en lo de ${host.id === a.id ? 'ustedes' : host.name}. ${host.id === a.id ? 'Gracias otra vez.' : 'Se portaron muy bien.'}`);
  else t.say('Se quemó todo. No sé dónde vamos a dormir.');
  const site = s.structs.find(st => !st.built && st.owner === b.id && st.kind === 'choza');
  if (site) t.then(helpLater(t, site, 1.1));
}

// ===================================================================== su día
function gSuDia(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const out: Topic[] = [];
  if (ageYears(b) < 6 || asleep(b)) return out;
  const H = hourOf(s.tick), st = stepOf(b);
  if (st && !t.seen('haciendo')) {
    if (st.op === 'comer' || st.op === 'cenar') out.push({ key: 'haciendo', label: '¡Buen provecho!', w: 0.65, g: 'el', run: provecho });
    else if (st.op === 'pescar' || (st.op === 'pasatiempo' && b.pastime === 'pescar' && !st.a1))
      out.push({ key: 'haciendo', label: pick(['¿Pican?', '¿Cómo viene la pesca?', '¿Pica algo?'], s.day, b.id), w: 0.75, g: 'trabajo', run: pican });
    else if (st.op === 'hacerBote') out.push({ key: 'haciendo', label: pick(['¿Es un bote eso?', '¿Cómo va el bote?'], s.day, b.id), w: 0.75, g: 'trabajo', run: boteTalk });
    else if (st.op === 'arreglarBote') out.push({ key: 'haciendo', label: pick(['¿Qué le pasó al bote?', '¿Lo estás arreglando?'], s.day, b.id), w: 0.8, g: 'trabajo', run: fixTalk });
    else if (st.op === 'obrar' || st.op === 'entregar') {
      const site = s.structById(st.a1);
      if (site && !site.built) out.push({ key: 'haciendo', label: site.owner === b.id ? '¿Cómo va la obra?' : '¿Qué están levantando?', w: 0.75, g: 'trabajo', run: tt => obraTalk(tt, site) });
    } else out.push({ key: 'haciendo', label: pick(['¿Qué andás haciendo?', '¿En qué andás?'], s.day, b.id), w: 0.45, g: 'el', run: haciendo });
  }
  const today = b.agendaDay === s.day;
  if (today && H >= 11 && b.agenda.some(x => x.done) && !t.seen('dia'))
    out.push({ key: 'dia', label: H >= 18 ? pick(['¿Qué tal el día?', '¿Cómo te fue hoy?'], s.day, b.id) : '¿Mucho trabajo hoy?', w: 0.5, g: 'el', run: suDia });
  const later = today ? b.agenda.filter(x => !x.done && x.from > H + 0.5) : [];
  if (later.length && H < 21 && isAdult(b) && !t.seen('planes'))
    out.push({ key: 'planes', label: H < 12 ? '¿Qué vas a hacer hoy?' : H < 18 ? '¿Qué hacés después?' : '¿Qué vas a hacer esta noche?', w: 0.38, g: 'el', run: tt => susPlanes(tt, later) });
  // la obra suya, aunque no esté trabajando ahora
  const own = s.structs.find(x => !x.built && x.owner === b.id && !BUILD[x.kind].public);
  if (own && !out.some(x => x.key === 'haciendo') && !t.seen('obra') && (t.close() || peekOp(a, b.id).known > 0.3))
    out.push({ key: 'obra', label: own.kind === 'choza' ? '¿Cómo va tu casa?' : `¿Cómo va ${la(own.kind)}?`, w: 0.55, g: 'trabajo', run: tt => obraTalk(tt, own) });
  return out;
}
const MOVE = /^(ir|irAg|irRec|volver|seguir)$/;
/** Qué está haciendo, como lo diría: lo que hace (o, si va de camino, a qué va) y, si viene al caso, por qué. */
function haciendo(t: Ctx) { t.say(haciendoText(t.s, t.b, t.a)); }
/** Lo que contesta b si a le pregunta qué anda haciendo (sólo lee: sirve también para las charlas que se oyen). */
export function haciendoText(s: Sim, b: Agent, a: Agent): string {
  const st = stepOf(b), pl = b.plan;
  if (!st || !pl) return pick(['Nada. Descansando un rato.', 'Nada, acá ando.'], s.day, b.id);
  if (secretOf(b)) {
    const cold = peekOp(b, a.id).aff < -0.2 || (pl.goal === 'venganza' && b.grudge === a.id);
    return cold ? pick(['Nada que te importe.', '¿Y a vos qué te importa?'], s.day, b.id)
      : pl.goal === 'robar' ? pick(['¿Yo? Nada. Acá ando.', 'Nada, doy una vuelta.', 'Nada, nada. Paseando.'], s.day, b.id)
        : pick(['Nada. Pensando en mis cosas.', 'Nada, acá ando.'], s.day, b.id);
  }
  // si va de camino ("ir al pozo"), lo que cuenta es a qué va; si no, lo que está haciendo, como se dice: "Acá, mirando el mar"
  const bare = MOVE.test(st.op) && /^(ir|volver|caminar)\b/.test(clean(st.label));
  const next = bare ? pl.steps.slice(pl.i + 1).find(x => !MOVE.test(x.op) && x.op !== 'esperar') : undefined;
  const l = clean(st.label), going = /^(ir|volver)\b/.test(l);
  const now = going || (MOVE.test(st.op) && !next) ? (going ? doing(l) : willDo(l)) : `${seedOf(s.day, b.id, 'aca') % 2 ? 'Acá, ' : ''}${myGerund(l)}`;
  const what = toYou(next ? cap(willDo(clean(next.label))) : cap(now), a);
  const why = because(s, b, a);
  return `${what}.${why ? ` ${why}` : ''}`;
}
/** Por qué hace lo que hace, dicho en la charla: corto, y sólo si hay un porqué que se diga. */
export function because(s: Sim, b: Agent, you: Agent): string {
  const n = b.needs, g = b.plan?.goal ?? '';
  switch (g) {
    case 'sed': return n.sed > 0.8 ? 'Me muero de sed.' : '';
    case 'hambre': {
      const kids = b.children.some(c => { const k = s.byId(c); return !!k && k.alive && ageYears(k) < 8 && k.needs.hambre > 0.4; });
      return kids ? 'Los chicos tienen hambre.' : n.hambre > 0.8 ? 'Tengo un hambre…' : 'Tengo hambre.';
    }
    case 'sueno': return `Estoy muert${o_(b)} de sueño.`;
    case 'dolor': { const w = worstInjury(b); return !w ? '' : w.kind === 'fiebre' ? 'Tengo fiebre.' : `Me duele ${partName(w.part)}.`; }
    case 'oficio': {
      if (b.plan!.steps.some(x => /^pedirle trabajo/.test(x.label)))
        return b.job ? pick(['Busco algo mejor.', 'Quiero cambiar de trabajo.'], s.day, b.id) : pick(['Ando sin trabajo.', 'Necesito trabajar.'], s.day, b.id);
      return b.coins < 6 ? 'Necesito unas monedas.' : pick(['Hay que trabajar.', 'El trabajo no se hace solo.', ''], s.day, b.id);
    }
    case 'perro': return 'Tiene hambre, pobre.';
    case 'compania': return b.emo.pena > 0.4 ? `No quiero estar sol${o_(b)}.` : '';
    case 'fundar': return 'Quiero tener algo mío.';
    case 'cobijo': return b.home ? '' : 'No tengo dónde vivir.';
    case 'deber': {
      const d = b.plan?.duty;
      if (!d) return '';
      const w = d.who === you.id ? undefined : s.byId(d.who), nm = w?.name ?? '';
      switch (d.kind) {
        case 'agradecer': return w ? `Le quiero agradecer lo que hizo por mí.` : '';
        case 'buscar': return w ? `${nm} no aparece.` : '';
        case 'apagar': return '¡Se está quemando una casa!';
        case 'socorro': return 'Hay alguien tirado en la playa.';
        case 'visita': return w ? `${nm} está enferm${o_(w)}.` : '';
        case 'ayudar': return w ? `Le prometí a ${nm} darle una mano.` : 'Te prometí una mano, ¿no?';
        case 'ensenar': return w ? `Le prometí enseñarle a ${nm}.` : '';
        case 'acompanar': return w ? `Quedé en pasar a ver a ${nm}.` : '';
        case 'cuna': return 'El bebé está llorando.';
        case 'reunion': {
          const gg = s.gatherings.find(x => x.id === d.ref);
          if (!gg) return '';
          const said = gg.names.some(n => (b.plan?.steps[b.plan.i]?.label ?? '').includes(n));
          if (gg.kind === 'fiesta') return s.tick >= gg.start ? '¡Es la fiesta del desembarco!' : 'Esta noche es la fiesta del desembarco.';
          return gg.kind === 'velorio' ? (said ? 'Qué tristeza.' : `Es el velorio de ${gg.names[0]}.`) : said ? '¡Qué fiesta!' : `¡Es la boda de ${gg.names[0]} y ${gg.names[1]}!`;
        }
        default: return '';
      }
    }
    default: return '';
  }
}
/** En la playa, haciendo el bote: cuánto le falta y para qué lo quiere. */
function boteTalk(t: Ctx) {
  const { s, b } = t;
  const bt = s.fleet.find(x => x.owner === b.id && x.prog < 1);
  if (!bt) { t.say('Un bote. Bueno: va a ser un bote.'); return; }
  const K = BOAT[bt.kind], it = K.fem ? 'la' : 'lo', name = unBote(bt.kind);
  const why = bt.kind === 'canoa' ? 'Mar adentro hay más pescado que en la orilla.' : bt.kind === 'velero' ? 'Con vela se llega lejos, donde nadie pesca.' : bt.kind === 'lancha' ? 'Con motor, en un rato estoy mar adentro.' : 'Con remos se sale más lejos que con la canoa.';
  t.say(bt.prog > 0.75 ? `${cap(name)}. Ya casi: en unos días ${it} echo al agua.` : bt.prog > 0.35 ? `${cap(name)}. Va por la mitad. ${why}` : `${cap(name)}. Recién empiezo. ${why}`);
}
/** Arreglando el bote en la arena: qué le pasó (lo que recuerda: el vuelco, la tormenta, los años) y si le das una mano. */
function fixTalk(t: Ctx) {
  const { s, a, b } = t;
  const st = b.plan?.steps[b.plan.i], bt = st ? s.boatById(st.a1) : undefined;
  if (!bt) { t.say('Nada, unas tablas flojas.'); return; }
  const it = BOAT[bt.kind].fem ? 'la' : 'lo', flip = b.mem.some(m => /me dio vuelta|me devolvió/.test(m.text) && s.tick - m.t < 30 * TICKS_PER_DAY);
  const old = s.tick - bt.built > BOAT[bt.kind].life * 0.6 * TICKS_PER_DAY * DAYS_PER_YEAR;
  t.say(flip ? pick([`La tormenta me ${it} dio vuelta. Tiene el fondo hecho un colador.`, `Me ${it} devolvió el mar, pero ¡mirá cómo ${it} dejó!`], s.tick, b.id)
    : old ? pick([`Los años. Ya tiene sus inviernos y le entra agua por todos lados.`, `Es ${bt.kind === 'canoa' || bt.kind === 'lancha' ? 'vieja' : 'viejo'}, pero ${it} quiero. ${it === 'la' ? 'La' : 'Lo'} emparcho y sigue.`], s.tick, b.id)
    : pick(['Se golpeó contra las piedras. Le cambio unas tablas.', 'La última tormenta. Le entraba agua por la quilla.'], s.tick, b.id));
  if (ageYears(a) >= 12 && a.skills.carpinteria > 0.25 && peekOp(b, a.id).aff > -0.2) {
    t.then({ key: 'ayudar', label: 'Te doy una mano', w: 1, g: 'dar', run: tt => {
      bt.hp = Math.min(1, bt.hp + 0.12); nudge(b, a.id, { aff: 0.06, debt: 1 });
      tt.say(pick(['¡Gracias! Sostené esta tabla mientras clavo.', 'Dale, entre dos sale más rápido.'], s.tick, b.id));
    } });
  }
}
/** En la orilla, con la caña: cuánto lleva y, si le sobra, te convida. */
function pican(t: Ctx) {
  const { s, a, b } = t;
  const n = b.inv.pescado ?? 0, H = hourOf(s.tick), good = (H >= 5 && H < 8.5) || (H >= 17 && H < 20.5);
  t.say(n >= 5 ? pick([`¡Mirá! Ya van ${num(n)}.`, `¡Hoy pican como locos! Llevo ${num(n)}.`], s.tick, b.id)
    : n >= 2 ? pick([`Algo sale. Llevo ${num(n)}.`, `${cap(num(n))}, y uno se me escapó.`], s.tick, b.id)
    : n === 1 ? pick(['Uno solo, y chiquito.', 'Uno. Paciencia.'], s.tick, b.id)
    : pick([good ? 'Nada todavía. Ahora que baja el sol deberían picar.' : 'Ni uno. A esta hora no pica nada; lo bueno es al alba.', 'Nada. Hoy están mañosos.', 'Shh… que se espantan.'], s.tick, b.id));
  if (n >= 3 && a.needs.hambre > 0.3 && (t.kin() || b.traits.empatia > 0.5 || peekOp(b, a.id).aff > 0.25)) {
    t.then({ key: 'aceptar', label: 'Si te sobra uno…', w: 1.1, g: 'pedir', run: tt => {
      add(b.inv, 'pescado', -1); add(a.inv, 'pescado', 1); nudge(a, b.id, { aff: 0.05, debt: 1 });
      tt.say(pick(['Tomá, llevate este. Asalo al fuego.', '¡Claro! Llevá, que hoy hay de sobra.'], s.tick, b.id));
    } });
  } else if (b.skills.pesca > 0.35 && ageYears(a) >= 8 && a.skills.pesca < b.skills.pesca - 0.15) {
    t.then({ key: 'ensename', label: '¿Me enseñás?', w: 0.9, g: 'pedir', run: tt => {
      a.skills.pesca = clamp(a.skills.pesca + 0.03, 0, 1); nudge(a, b.id, { aff: 0.04 }); nudge(b, a.id, { aff: 0.03 });
      tt.say(pick(['Mirá: la línea floja, y cuando la boya se hunde, tirás de golpe.', 'El secreto es la paciencia. Y la carnada fresca.'], s.tick, b.id));
    } });
  }
}
function provecho(t: Ctx) {
  const { s, a, b } = t;
  const it = foodOf(b);
  if (it && (b.inv[it] ?? 0) >= 2 && a.needs.hambre > 0.3 && (t.kin() || b.traits.empatia > 0.45 || peekOp(b, a.id).aff > 0.2)) {
    t.say(pick(['¡Gracias! ¿Querés un poco?', '¡Gracias! Sentate, hay para los dos.'], s.tick, b.id));
    t.then({ key: 'aceptar', label: 'Bueno, dale', w: 1.2, g: 'pedir', run: tt => {
      add(b.inv, it, -1); add(a.inv, it, 1); eat(a, it); nudge(a, b.id, { aff: 0.05, debt: 1 });
      tt.nar(`Comen ${it === 'pan' ? 'pan' : foodName(it)} juntos, sin apuro.`); a.needs.social = clamp(a.needs.social - 0.15, 0, 1);
    } });
  } else t.say(pick(['¡Gracias!', 'Gracias. Por fin un rato para comer.'], s.tick, b.id));
}
const span = (from: number, to: number) => to - from >= 7 ? ' todo el día' : to - from < 2.5 ? '' : from < 12 && to <= 13.5 ? ' toda la mañana' : from >= 12 && to <= 20.5 ? ' toda la tarde' : from >= 19 ? ' a la noche' : '';
/** "con Nilo", si no lo dice ya la frase ("charlar con Nilo"). */
function withWho(s: Sim, x: AgendaItem, you: Agent): string {
  if (!x.who) return '';
  const w = s.byId(x.who);
  if (names1(x.what, w)) return '';
  return x.who === you.id ? ' con vos' : w ? ` con ${w.name}` : '';
}
/** Lo que hizo, dicho en pasado: "Fui a la boda de Ibon y Mireia", "Estuve atendiendo mi taller toda la mañana". */
function didLine(x: AgendaItem, H: number): string {
  const l = clean(x.what);
  if (/^ir /.test(l)) return `Fui ${l.slice(3)}`;
  if (x.to - x.from >= 2.5) return `Estuve ${myGerund(l)}${span(x.from, Math.min(x.to, H))}`;
  return cap(willDo(l).replace(/^voy a /, 'fui a '));
}
/** Cómo le fue hoy: lo que más tiempo le llevó, lo que le pasó y cómo quedó. */
function suDia(t: Ctx) {
  const { s, a, b } = t;
  const H = hourOf(s.tick), parts: string[] = [];
  const done = b.agenda.filter(x => x.done && x.from < H).sort((p, q) => (q.to - q.from) - (p.to - p.from));
  const main = done[0];
  if (main) parts.push(toYou(`${didLine(main, H)}${withWho(s, main, a)}.`, a));
  const mw = main?.who ? s.byId(main.who) : undefined;
  const m = fresh(s, b, Math.max(4, H)).filter(x => x.weight >= 0.35 && x.other !== a.id && !HEARSAY.test(x.text) && !/^(Me di cuenta|Robé|Le pegué)/.test(x.text) && !(mw && (x.other === mw.id || names1(x.text, mw))))
    .sort((p, q) => q.weight - p.weight)[0];
  if (m) {
    parts.push(main ? `Y ${lowS(s, toYou(m.text, a))}.` : `${cap(toYou(m.text, a))}.`);
    for (const k of EMO_KINDS) if (m.other && b.emo.about[k] === m.other) t.mark(`emo:${k}`);   // eso que le pasó es lo que lo tiene así
  }
  const th = b.inner.slice().reverse().find(x => s.tick - x.t < H * 4 && /^(Otra vez|No pude|Tengo que|Hoy |Qué )/.test(x.text));
  if (th && parts.length < 2) parts.push(th.text);
  if (!parts.length) parts.push(pick(['Tranquilo, nada especial.', 'Lo de siempre.', 'Un día como cualquier otro.'], s.day, b.id));
  const e = b.emo;
  if (e.alegria > 0.45 || e.orgullo > 0.4) parts.push('Fue un buen día.');
  else if (e.pena > 0.45) parts.push('Un día difícil.');
  else if (b.needs.sueno > 0.7) parts.push(`Estoy muert${o_(b)}.`);
  t.say(parts.join(' '));
}
const whenH = (h: number) => h < 12 ? 'a la mañana' : h < 14 ? 'al mediodía' : h < 19.5 ? 'a la tarde' : 'a la noche';
function susPlanes(t: Ctx, later: AgendaItem[]) {
  const { s, a } = t;
  const [p, q] = later.slice().sort((x, y) => x.from - y.from);
  t.say(toYou(`${cap(whenH(p.from))} ${willDo(clean(p.what))}${withWho(s, p, a)}.${q ? ` Y después, ${willDo(clean(q.what)).replace(/^voy a /, '')}${withWho(s, q, a)}.` : ''}`, a));
}
/** La obra de otro: cómo va, y la mano que le podés dar (ahora, o prometida para mañana). */
function obraTalk(t: Ctx, site: Structure) {
  const { s, a, b } = t;
  const prog = site.work ? site.progress / site.work : 0;
  if (site.owner !== b.id) {
    const ow = s.byId(site.owner);
    t.say(`${cap(la(site.kind))}${ow ? ` de ${ow.id === a.id ? 'vos' : ow.name}` : ''}. ${prog > 0.8 ? 'Ya casi está.' : prog > 0.4 ? 'Va por la mitad.' : 'Recién empieza.'}`);
    return;
  }
  const crew = (site.crew?.size ?? 0) > 1;
  t.say(`${prog > 0.85 ? '¡Ya casi! Me falta poco.' : prog > 0.45 ? 'Va por la mitad.' : prog > 0.1 ? 'Despacio. Recién van las primeras paredes.' : 'Recién empiezo. Estoy juntando el material.'}${crew ? '' : ' Y sol' + o_(b) + ' no doy abasto.'}`);
  if (ageYears(a) >= 12) t.then(helpNow(t, site), helpLater(t, site, 0.7));
}
function helpNow(t: Ctx, site: Structure): Topic | null {
  const { s, a, b } = t;
  const steps = siteWork(a, s, site);
  if (!steps || !steps.length || hourOf(s.tick) > 19 || hourOf(s.tick) < 6) return null;
  return { key: 'mano', label: 'Te doy una mano', w: 0.9, g: 'trabajo', run: tt => {
    order(a, 'ayudar', steps);
    nudge(b, a.id, { aff: 0.06, trust: 0.03 });
    remember(b, s.tick, `${a.name} vino a darme una mano con la obra`, 0.45, a.id);
    if (a.promesas.some(p => p.kind === 'ayudar' && p.to === b.id)) cs.keepPromise(s, a, 'ayudar', b.id);
    tt.say(pick(['¡Dale! Agarrá esas piedras.', '¡Gracias! Me venís bárbaro.'], s.tick, b.id));
    tt.end();
  } };
}
function helpLater(t: Ctx, site: Structure, w: number): Topic | null {
  const { s, a, b } = t;
  if (!isAdult(a) || a.promesas.length >= 2 || a.promesas.some(p => p.to === b.id)) return null;
  const house = site.kind === 'choza';
  const obra = `la obra ${BUILD[site.kind].fem ? 'de la' : 'del'} ${BUILD[site.kind].label.toLowerCase()}`;
  return { key: 'manana', label: 'Mañana vengo a ayudarte', w, g: 'trabajo', run: tt => {
    const day0 = s.tick - (s.tick % TPD), tomorrow = day0 + TPD;
    a.promesas.push({ kind: 'ayudar', to: b.id, ref: site.id, what: house ? 'su casa' : obra, what2: house ? 'mi casa' : obra, from: tomorrow + 8 * 4, until: tomorrow + 15 * 4, made: s.tick });
    s.counters.promised++;
    ev.addDuty(s, a, 'ayudar', b.id, site.id, site.x, site.z, (tomorrow + 15 * 4 - s.tick) / 4, 1.1);
    cg.think(b, s, `${a.name} me prometió venir mañana a ayudarme con ${house ? 'mi casa' : obra}.`);
    remember(b, s.tick, `${a.name} me prometió venir a ayudarme con ${house ? 'mi casa' : obra}`, 0.4, a.id);
    nudge(b, a.id, { aff: 0.04 });
    tt.say(pick(['¡Te tomo la palabra, eh!', 'Mirá que te espero.', '¡Gracias! A la mañana arranco.'], s.tick, b.id));
  } };
}

// ===================================================================== la familia (y el perro)
function gFamilia(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const out: Topic[] = [];
  if (!isAdult(b) || asleep(b)) return out;
  if (!t.close() && peekOp(a, b.id).known < 0.3) return out;
  const kids = b.children.map(id => s.byId(id)).filter((c): c is Agent => !!c && c.alive && c.id !== a.id);
  const baby = kids.find(c => ageYears(c) < 2);
  if (baby && !t.seen(`hijo:${baby.id}`)) out.push({ key: `hijo:${baby.id}`, label: `¿Cómo está ${baby.name}?`, w: 0.7 + (ageYears(baby) < 0.3 ? 0.4 : 0) + (hurt(baby) ? 0.5 : 0), g: 'familia', run: tt => kidTalk(tt, baby) });
  const big = kids.filter(c => ageYears(c) >= 2 && ageYears(c) < 16);
  if (big.length) {
    const k = big.find(c => hurt(c)) ?? pick(big, s.day, b.id);
    if (!t.seen(`hijo:${k.id}`)) out.push({ key: `hijo:${k.id}`, label: a.children.includes(k.id) ? `¿Viste a ${k.name}?` : `¿Y ${k.name}?`, w: 0.5 + (hurt(k) ? 0.45 : 0), g: 'familia', run: tt => kidTalk(tt, k) });
  }
  const p = b.partner ? s.byId(b.partner) : undefined;
  if (p && p.alive && p.id !== a.id && !t.seen(`pareja:${p.id}`)) out.push({ key: `pareja:${p.id}`, label: `¿Y ${p.name}?`, w: 0.42 + (hurt(p)?.severity ?? 0), g: 'familia', run: tt => partnerTalk(tt, p) });
  const old = b.parents.map(id => s.byId(id)).find((x): x is Agent => !!x && x.alive && ageYears(x) >= 58 && x.id !== a.id);
  if (old && !t.seen(`viejo:${old.id}`)) out.push({ key: `viejo:${old.id}`, label: `¿Cómo está tu ${gx(old, 'papá', 'mamá')}?`, w: 0.35 + (1 - old.health) * 0.7, g: 'familia', run: tt => elderTalk(tt, old) });
  const dog = s.dogs.find(d => d.alive && d.owner === b.id);
  if (dog && !t.seen('perro')) out.push({ key: 'perro', label: `¿Y ${dog.name}?`, w: 0.3 + (dog.hunger > 0.6 ? 0.3 : 0), g: 'familia', run: tt => dogTalk(tt, dog) });
  const mom = b.pregnant ? b : p && p.pregnant ? p : undefined;
  if (mom && s.tick - mom.pregnant > 16 * TPD && !t.seen('panza'))
    out.push({ key: 'panza', label: mom === b ? (b.partner === a.id ? '¿Cómo estás de la panza?' : '¿Para cuándo es?') : `¿Para cuándo es lo de ${mom.name}?`, w: 0.9, g: 'familia', run: tt => panza(tt, mom) });
  return out;
}
/** Cómo está un bebé, en una frase. */
function babyStage(s: Sim, k: Agent): string {
  const y = ageYears(k), o = o_(k);
  return y < 0.25 ? pick([`Chiquitit${o} todavía. Come y duerme, nada más.`, `Hermos${o}. No para de comer.`], s.day, k.id)
    : y < 1.2 ? pick(['Ya gatea por toda la casa.', `Ya se sienta solit${o}. Y se ríe de todo.`], s.day, k.id)
      : pick(['Ya camina. No para un segundo.', 'Ya dice algunas palabras.', 'Hecho un terremoto. Toca todo.', `Ya come solit${o}, y se ensucia entero.`], s.day, k.id);
}
function kidTalk(t: Ctx, k: Agent) {
  const { s, a, b } = t;
  const y = ageYears(k), o = o_(k), ours = a.children.includes(k.id);
  const parts: string[] = [];
  if (y < 3) {
    parts.push(babyStage(s, k));
    if (asleep(k) && y >= 1.2) parts.push('Ahora duerme, por suerte.');
  } else {
    const st = stepOf(k);
    if (asleep(k)) parts.push('Durmiendo, por suerte.');
    else if (st) parts.push(`${cap(toYou(toMe(doing3(seenLabel(s, k)), b), a))}.`);
    const learn = [...k.learning.entries()].sort((p, q) => q[1] - p[1])[0];
    if (learn && y >= 6) parts.push(`Está aprendiendo ${HOW[learn[0]]}.`);
    const voc = vocationName(k), idol = s.byId(k.idol);
    if (voc && y >= 6 && seedOf(s.day, k.id) % 2 === 0)
      parts.push(`Dice que quiere ser ${voc}${idol ? `, como ${idol.id === b.id ? 'yo' : idol.id === a.id ? 'vos' : idol.name}` : ''}.`);
  }
  const w = hurt(k);
  if (w) parts.push(w.kind === 'fiebre' ? `Está con fiebre. Me tiene preocupad${o_(b)}.` : `Se lastimó ${partName(w.part)}${w.severity < 0.3 ? ', nada grave' : ''}.`);
  if (k.needs.hambre > 0.7 && ours && y >= 1) parts.push('Y tiene hambre. ¿Le diste algo?');
  t.say(parts.slice(0, 3).join(' ') || 'Bien, creciendo.');
}
function partnerTalk(t: Ctx, p: Agent) {
  const { s, a, b } = t;
  if (b.emo.enojo > 0.4 && b.emo.about.enojo === p.id) { const c = whyOf(s, b, 'enojo', a); t.say(`Ni me hables. ${c ? `${c}.` : 'Estamos peleados.'}`); return; }
  const parts: string[] = [];
  if (p.trip) parts.push(`Está de viaje. ${pick([gx(p, 'Lo', 'La') + ' extraño.', 'La casa está vacía sin ' + gx(p, 'él', 'ella') + '.'], s.day, b.id)}`);
  const w = hurt(p);
  if (w) parts.push(w.kind === 'fiebre' ? 'Con fiebre, en cama.' : `Se lastimó ${partName(w.part)}.`);
  const st = stepOf(p);
  if (!p.trip && st) parts.push(asleep(p) ? 'Durmiendo.' : `${cap(toYou(toMe(doing3(seenLabel(s, p)), b), a))}.`);
  if (b.emo.alegria > 0.4 && b.emo.about.alegria === p.id && !t.seen('emo:alegria')) {
    const c = whyOf(s, b, 'alegria', a).replace(new RegExp(`(^|\\s)${esc(p.name)} `), '$1').replace(/^me junté con \S+$/i, 'Nos juntamos hace poco').replace(/(\s)me junté con \S+$/i, '$1nos juntamos');
    if (c) { parts.push(`${cap(c)}.`); t.mark('emo:alegria'); }
  }
  t.say(parts.join(' ') || 'Bien, por ahí anda.');
}
function elderTalk(t: Ctx, x: Agent) {
  const { s, b } = t;
  const w = hurt(x);
  const parts = [x.health < 0.5 ? `Muy delicad${o_(x)}. No sé cuánto le queda.` : x.health < 0.8 ? 'Grande ya. Le cuesta caminar.' : pick(['Fuerte como un roble.', 'Mejor que yo, te diría.'], s.day, x.id)];
  if (w) parts.push(w.kind === 'fiebre' ? 'Y ahora con fiebre.' : `Y se lastimó ${partName(w.part)}.`);
  if (x.pastime === 'historias') parts.push('Se pasa el día contándoles historias a los chicos.');
  t.say(parts.join(' '));
  void b;
}
function dogTalk(t: Ctx, d: Dog) {
  const { s, b } = t;
  const age = (s.tick - d.born) / TPD / 72, perro = d.sex === 'f' ? 'perra' : 'perro';
  const o = d.sex === 'f' ? 'a' : 'o';
  t.say(d.hunger > 0.6 ? `Anda muert${o} de hambre, pobre. No me alcanza para los dos.`
    : age > d.maxAge * 0.75 ? `Ya está viejit${o}. Duerme todo el día al sol.`
      : pick([`Por ahí anda. Me sigue a todos lados.`, `Es ${d.sex === 'f' ? 'la mejor perra' : 'el mejor perro'} de la isla.`, `Esta mañana se escapó y volvió llen${o} de barro. Qué ${perro}.`], s.day, b.id));
}
function panza(t: Ctx, mom: Agent) {
  const { s, b } = t;
  const days = (s.tick - mom.pregnant) / TPD, months = Math.max(1, Math.floor(days / 6)), left = 54 - days;
  const close = left < 6 ? ' Ya falta nada.' : left < 18 ? ' Ya falta poco.' : '';
  if (mom === b) t.say(`Estoy de ${num(months)} meses.${close}${b.needs.sueno > 0.55 ? ' Duermo mal: me patea toda la noche.' : ''}`);
  else t.say(`${mom.name} está de ${num(months)} meses.${close}${left < 10 ? ' Estoy más nervios' + o_(b) + ' que ' + gx(mom, 'él', 'ella') + '.' : ''}`);
}

// ===================================================================== sus sueños
function gSuenos(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (!isAdult(b) || t.seen('proyecto') || asleep(b)) return [];
  const p = cg.projectOf(b, s);
  if (!p) return [];
  if (!(t.close() || peekOp(a, b.id).known > 0.45 || peekOp(b, a.id).aff > 0.3)) return [];
  const asp = p.asp, tg = asp.target;
  let label: string;
  switch (asp.kind) {
    case 'casa': label = '¿Cómo va lo de tu casa?'; break;
    case 'mejorCasa': label = '¿Y? ¿Cuándo rehacés la casa?'; break;
    case 'negocio': label = BUILD[tg as keyof typeof BUILD] ? `¿Cómo va lo ${BUILD[tg as keyof typeof BUILD].fem ? 'de la' : 'del'} ${BUILD[tg as keyof typeof BUILD].label.toLowerCase()}?` : '¿Cómo va lo de tu negocio?'; break;
    case 'familia': if (!t.close() || b.partner) return []; label = '¿Y? ¿Alguien en vista?'; break;
    case 'aprender': label = KNOW[tg as Know] ? `¿Cómo vas con ${KNOW[tg as Know].label.toLowerCase()}?` : '¿Cómo vas con lo que estudiás?'; break;
    case 'mando': label = '¿Es cierto que querés ser presidente?'; break;
    case 'fortuna': label = '¿Cómo van los negocios?'; break;
    case 'letrasHijos': label = '¿Tus chicos ya leen?'; break;
    default: return [];
  }
  return [{ key: 'proyecto', label, w: 0.45 + p.prog * 0.3, g: 'el', run: tt => dreamTalk(tt, p) }];
}
function dreamTalk(t: Ctx, p: cg.Project) {
  const { s, a, b } = t;
  if (p.asp.kind === 'familia') {
    const best = [...b.op.entries()].map(([id, o]) => ({ x: s.byId(id), o })).filter(q => q.x && q.x.alive && isAdult(q.x) && q.x.sex !== b.sex && !q.x.partner && !kinish(b, q.x))
      .sort((p1, q1) => q1.o.aff - p1.o.aff)[0];
    if (best && best.o.aff > 0.35) {
      if (best.x!.id === a.id) { t.nar(`${b.name} se pone colorad${o_(b)} y mira para otro lado.`); t.say('Puede ser… pero no te voy a decir quién.'); }
      else t.say(pick(['Hay alguien… pero no te digo quién.', `Capaz. Pero es un secreto.`], s.day, b.id));
    } else t.say(pick(['Nadie. Y ya me estoy cansando de esperar.', 'Por ahora, nadie.'], s.day, b.id));
    return;
  }
  if (p.asp.kind === 'letrasHijos') {
    const kids = b.children.map(id => s.byId(id)).filter((k): k is Agent => !!k && k.alive && ageYears(k) >= 5 && ageYears(k) < 16);
    const can = kids.filter(k => k.know.has('escritura')), going = kids.find(k => !k.know.has('escritura') && (k.learning.get('escritura') ?? 0) > 0.05);
    const school = s.structs.some(x => x.built && x.kind === 'escuela');
    t.say(!kids.length ? 'Todavía son muy chiquitos para eso.'
      : can.length === kids.length ? `¡Sí! ${kids.length > 1 ? 'Ya leen todos' : 'Ya lee'}. No sabés el orgullo.`
        : can.length ? `${can.map(k => k.name).join(' y ')} ya ${can.length > 1 ? 'leen' : 'lee'}. ${going ? `${going.name} está en eso.` : 'Los otros, todavía no.'}`
          : going ? `Todavía no. ${going.name} ya junta las letras.` : b.know.has('escritura') ? 'Todavía no. Les voy enseñando yo, de a poco.'
            : school ? 'Todavía no. A ver si los mando a la escuela.' : 'Todavía no. Si ni yo sé leer… ¿cómo les enseño?');
    return;
  }
  if (p.asp.kind === 'aprender' && KNOW[p.asp.target as Know]) {
    const k = p.asp.target as Know, lv = b.learning.get(k) ?? 0, tch = /\((.+)\)/.exec(p.steps[0]?.label ?? '')?.[1];
    t.say(b.know.has(k) ? '¡Ya lo sé! Me costó, pero lo aprendí.' : lv > 0.7 ? '¡Ya casi lo tengo!' : lv > 0.3 ? 'Voy bien. Ya entiendo bastante.'
      : lv > 0.05 ? 'Recién empiezo. Cuesta, eh.' : tch ? `Todavía no empecé. ${tch === a.name ? 'Vos sabés' : `${tch} sabe`}: a ver si ${tch === a.name ? 'me enseñás' : 'me enseña'}.` : 'Todavía no empecé. No encuentro quién me enseñe.');
  } else if (p.blocked) t.say(`Trabado. ${cap(yo(clean(p.blocked)))}.`);
  else if (p.next) { const nx = yo(clean(p.next.label)); t.say(`${p.prog < 0.2 ? 'Recién empiezo.' : p.prog > 0.8 ? '¡Ya casi!' : 'Ahí va.'} ${/^que /.test(nx) ? `Ahora falta ${nx}` : `Ahora me toca ${nx}`}.`); }
  else t.say('¡Ya casi está!');
  if (p.learn && a.know.has(p.learn) && ageYears(a) >= 12) t.then({ key: 'ensenar', label: `Yo te puedo enseñar ${HOW[p.learn]}`, w: 1.1, g: 'saber', run: tt => teach(tt, p.learn!) });
  const site = s.structs.find(x => !x.built && x.owner === b.id && !BUILD[x.kind].public);
  if (site) t.then(helpNow(t, site), helpLater(t, site, 0.6));
}

// ===================================================================== lo que pasa en la isla
function gMundo(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const out: Topic[] = [];
  const kidB = ageYears(b) < 12;
  // un incendio, ahora
  for (const f of s.fires) {
    if (f.done || !(f.noticed.has(a.id) || dist(a, f) < 45) || t.seen(`fuego:${f.id}`)) continue;
    const ow = s.byId(f.owner);
    out.push({ key: `fuego:${f.id}`, label: f.owner === b.id ? '¡Se está quemando tu casa!' : `¡Se está quemando la casa de ${ow?.name ?? 'alguien'}!`, w: 4, g: 'mundo', run: tt => fireAlarm(tt, f) });
  }
  // alguien que no aparece
  for (const L of s.lost) {
    const k = s.byId(L.id);
    if (!k || !k.alive || !k.lost || L.returning || k.id === b.id || t.seen(`perdido:${k.id}`)) continue;
    const aKnows = !!nw.knows(s, a, 'perdido', k.id, 4) || kinish(a, k);
    if (!aKnows) continue;
    const hrs = (s.tick - L.t) / 4;
    const since = hrs < 3 ? 'Hace un rato que no aparece' : `No aparece desde ${when(s, L.t)}`;
    out.push({ key: `perdido:${k.id}`, label: kinish(b, k) && !nw.knows(s, b, 'perdido', k.id, 4) ? `${k.name} no volvió a casa.` : `¿Viste a ${k.name}? ${since}.`, w: 3, g: 'mundo', run: tt => lostAlarm(tt, k) });
  }
  // alguien tirado en la playa
  for (const c of s.castaways) {
    const r = s.byId(c.id);
    if (!r || !r.alive || !r.stranded || r.escort || !c.met.has(a.id) || r.id === b.id || t.seen(`naufrago:${r.id}`) || kidB) continue;
    out.push({ key: `naufrago:${r.id}`, label: `Hay ${ev.naufrago(r)} tirad${o_(r)} en la playa.`, w: 2.6, g: 'mundo', run: tt => {
      ev.tell(s, a, b, r.id);
      const go = b.duties.some(d => d.kind === 'socorro' && d.who === r.id);
      tt.say(go ? '¡Vamos a buscar' + lo(r) + '! ¿Dónde está?' : pick(['Uh… yo no puedo cargar a nadie. Avisale a otro.', 'Ahora no puedo, perdoná.'], s.tick, b.id));
      if (go) tt.end();
    } });
  }
  // el velorio, la boda, la fiesta del desembarco
  for (const g of s.gatherings) {
    if (g.kind === 'fiesta') { partyTopics(t, g, out); continue; }
    if (g.done || s.tick >= g.end || g.start - s.tick > TPD || !g.expect.has(b.id) || g.who.includes(b.id) || g.hosts.includes(b.id) || t.seen(`reunion:${g.id}`)) continue;
    if (!g.expect.has(a.id) && !(g.kind === 'velorio' ? nw.knows(s, a, 'muerte', g.who[0], 3) : nw.knows(s, a, 'pareja', g.who[0], 30))) continue;
    out.push({ key: `reunion:${g.id}`, label: g.kind === 'velorio' ? `¿Vas a ir al velorio de ${g.names[0]}?` : `¿Vas a la boda de ${g.names[0]} y ${g.names[1]}?`, w: 1.1 + (s.tick >= g.start - 8 ? 0.5 : 0), g: 'mundo', run: tt => gatheringTalk(tt, g) });
  }
  // la tormenta (mientras pasa, y al otro día)
  if (s.weather.storm > 0.4 && !t.seen('tormenta')) out.push({ key: 'tormenta', label: pick(['¡Qué tormenta!', '¿Escuchás cómo sopla?'], s.day, a.id), w: 0.9, g: 'mundo', run: tt => {
    const bt = s.boatOf(b);
    tt.say(kidB ? pick(['¡Tengo miedo de los truenos!', '¡Cayó un rayo re cerca!'], s.day, b.id) : !b.home ? 'Y yo sin techo…'
      : bt?.adrift ? 'Se me dio vuelta el bote… Ojalá el mar lo devuelva.' : bt ? 'Menos mal que volví a tiempo del mar.'
      : pick(['Hay que esperar que pase.', 'No se puede ni asomar la nariz.', 'Ojalá aguante el techo.'], s.day, b.id));
  } });
  else if (s.weather.lastStorm > 0 && s.tick - s.weather.lastStorm < TPD && !t.seen('tormenta')) out.push({ key: 'tormenta', label: '¿Viste la tormenta?', w: 0.6, g: 'mundo', run: tt => tt.say(stormAfter(s, b, (k: string | number) => seedOf(s.day, b.id, k))) });
  // la lluvia
  if (s.weather.rain > 0.3 && !t.seen('lluvia') && s.weather.storm <= 0.4) out.push({ key: 'lluvia', label: pick(['¡Qué manera de llover!', 'Se largó fuerte, ¿eh?'], s.day, a.id), w: 0.45, g: 'mundo', run: tt => {
    const farm = b.role === 'granjero' || b.know.has('agricultura') && !b.job;
    tt.say(kidB ? '¡A mí me encanta saltar en los charcos!' : !b.home ? 'Y yo sin techo…' : farm ? 'Bendita lluvia. La tierra la estaba pidiendo.' : pick(['Mejor quedarse adentro.', 'Así no se puede trabajar.'], s.day, b.id));
  } });
  else if (s.weather.rain <= 0.05 && s.tick - s.rainedAt < 18 * 4 && hourOf(s.tick) < 13 && !t.seen('lluvia')) out.push({ key: 'lluvia', label: '¿Viste cómo llovió?', w: 0.25, g: 'mundo', run: tt => tt.say(pick(['Toda la noche. Ni pegué un ojo.', 'Le hacía falta a la tierra.'], s.day, b.id)) });
  // de noche, despierto
  const H = hourOf(s.tick);
  if ((H >= 22 || H < 5) && !asleep(b) && !working(b) && !t.seen('noche') && isAdult(b))
    if (!t.woke) out.push({ key: 'noche', label: '¿Qué hacés despiert' + o_(b) + ' a esta hora?', w: 0.4, g: 'el', run: tt => {
      tt.say(b.emo.pena > 0.35 || b.emo.inquietud > 0.35 ? `No puedo dormir. ${whyOf(s, b, b.emo.pena > b.emo.inquietud ? 'pena' : 'inquietud', a)}`.trim()
        : b.needs.hambre > 0.6 ? 'Me desperté con hambre.' : pick(['Mirando las estrellas.', 'Terminando unas cosas.'], s.day, b.id));
    } });
  // la elección
  const gv = s.gov;
  if (gv.electionOpen && isAdult(b) && isAdult(a) && !gv.candidates.includes(a.id) && !t.seen('votar'))
    out.push({ key: 'votar', label: '¿A quién vas a votar?', w: 0.65, g: 'mundo', run: whoVote });
  const pres = gv.president ? s.byId(gv.president) : undefined;
  if (pres && pres.alive && pres.id !== a.id && pres.id !== b.id && isAdult(b) && !t.seen('presi') && seedOf(s.day, b.id, 'p') % 3 === 0)
    out.push({ key: 'presi', label: `¿Qué te parece cómo gobierna ${pres.name}?`, w: 0.25, g: 'mundo', run: tt => {
      const o = peekOp(b, pres.id);
      tt.say(o.aff > 0.3 ? pick(['Hace lo que puede. Me cae bien.', 'Bien. Por lo menos se ocupa.'], s.day, b.id)
        : o.aff < -0.2 || o.trust < -0.2 ? pick(['Un desastre. No veo la hora de que se vaya.', 'Mejor no hablemos de eso.'], s.day, b.id) : 'Ni fu ni fa.');
    } });
  return out;
}
function fireAlarm(t: Ctx, f: (typeof t.s.fires)[number]) {
  const { s, a, b } = t;
  const ow = s.byId(f.owner);
  const already = f.noticed.has(b.id);
  f.noticed.add(b.id);
  const will = isAdult(b) && !asleep(b) && (b.traits.valor > 0.35 || kinish(b, ow ?? b) || f.owner === b.id || peekOp(b, f.owner).aff > 0.2 || b.traits.empatia > 0.5);
  if (will) {
    ev.addDuty(s, b, 'apagar', f.owner, f.id, f.x, f.z, 12, 2.95);
    t.say(already ? '¡Ya sé! ¡Vamos, rápido!' : f.owner === b.id ? '¡No! ¡Mis cosas! ¡Al pozo, rápido!' : '¡¿Qué?! ¡Vamos, al pozo!');
    t.nar(`${b.name} sale corriendo a buscar agua.`);
  } else {
    t.say(ageYears(b) < 12 ? '¡Voy a avisarle a mi mamá!' : pick(['¡Andá vos! Yo voy a avisar.', '¡Dios mío! ¿Y qué hago?'], s.tick, b.id));
  }
  void a;
  t.end();
}
function lostAlarm(t: Ctx, k: Agent) {
  const { s, a, b } = t;
  const n = nw.knows(s, a, 'perdido', k.id, 4);
  if (n) nw.learn(s, b, n, a.id);
  if (kinish(b, k)) feel(b, 'inquietud', 0.5, `${k.name} no volvió a casa`, k.id);
  if (!isAdult(b)) { t.say(`¡No! ¿Y dónde está? Yo lo vi ${pick(['cerca del bosque', 'por la playa', 'en la plaza'], s.day, k.id)} hace un rato…`); return; }
  ev.tell(s, a, b, k.id);
  const go = b.duties.some(d => d.kind === 'buscar' && d.who === k.id);
  if (go) { t.say(kinish(b, k) ? `¡¿${k.name}?! ¡Voy a buscar${lo(k)}!` : `¡Te ayudo a buscar${lo(k)}! Yo voy por el lado del bosque.`); t.end(); }
  else t.say(pick(['Uh… ojalá aparezca. Ahora no puedo salir.', 'No lo vi. Preguntale a otro.'], s.tick, b.id));
}
/** La fiesta del desembarco: antes, si va (y si bailan); en la plaza, si bailan ahora; después, qué tal estuvo. */
function partyTopics(t: Ctx, g: (typeof t.s.gatherings)[number], out: Topic[]) {
  const { s, a, b } = t;
  const yb = ageYears(b), ya = ageYears(a);
  const before = !g.done && s.tick < g.start && g.start - s.tick < TPD, now = !g.done && s.tick >= g.start && s.tick < g.end;
  const flirt = !a.partner && !b.partner && a.sex !== b.sex && ya >= 16 && yb >= 16 && Math.abs(ya - yb) <= 12
    && !a.parents.includes(b.id) && !b.parents.includes(a.id) && !a.parents.some(x => b.parents.includes(x));
  if (before && !t.seen(`reunion:${g.id}`)) out.push({ key: `reunion:${g.id}`, label: '¿Vas a ir a la fiesta esta noche?', w: 1.3, g: 'mundo', run: tt => {
    const founder = b.bio.some(x => x.kind === 'fundador');
    tt.say(b.emo.pena > 0.55 ? pick(['No sé si estoy para fiestas…', 'Capaz un rato. No tengo muchas ganas.'], s.day, b.id)
      : yb < 13 ? pick(['¡Sí! ¡Va a haber un fogón enorme!', '¡Sí! ¡Y hay comida y se baila!'], s.day, b.id)
      : founder && (g.year ?? 0) >= 2 ? pick([`¡Cómo no voy a ir! ${g.year} años ya… parece mentira.`, `Sí. Cada año me acuerdo del día que llegamos.`], s.day, b.id)
      : yb > 62 ? 'Un rato. Ya no estoy para trasnochar.'
      : yb < 32 ? pick(['¡Sí! Voy a bailar toda la noche.', '¡Obvio! Es la mejor noche del año.'], s.day, b.id)
      : pick(['¡Sí! No me la pierdo.', 'Claro. Llevo algo para la mesa.'], s.day, b.id));
    if (flirt && !tt.seen(`baile:${g.id}`)) tt.then({ key: `baile:${g.id}`, label: '¿Bailamos esta noche?', w: 1, g: 'amor', run: t2 => {
      t2.mark(`baile:${g.id}`);
      const o = opinion(b, a.id).aff;
      if (o > 0.18 || (o > 0.05 && b.emo.alegria > 0.4)) {
        t2.say(pick(['¡Bueno, dale! Te espero en la ronda.', '¡Me encantaría!', 'Dale… pero no me pises.'], s.day, b.id));
        remember(b, s.tick, `Quedé en bailar con ${a.name} en la fiesta`, 0.4, a.id); remember(a, s.tick, `Quedé en bailar con ${b.name} en la fiesta`, 0.4, b.id);
        nudge(b, a.id, { aff: 0.05 }); feel(b, 'alegria', 0.1, `${a.name} la sacó a bailar`.replace(' la ', b.sex === 'f' ? ' la ' : ' lo '), a.id);
      } else t2.say(o > -0.1 ? pick(['Vemos… si me sacás bien.', 'Puede ser. Vemos cómo viene la noche.'], s.day, b.id) : 'Mejor no.');
    } });
  } });
  if (now && ageYears(b) >= 4 && !t.seen(`bailar:${g.id}`) && dist(b, g) < 14 && dist(a, g) < 14) out.push({
    key: `bailar:${g.id}`, label: flirt || a.partner === b.id ? '¿Bailamos?' : yb < 13 ? '¿Vamos a la ronda?' : '¿Vamos a bailar a la ronda?', w: 1.5, g: flirt ? 'amor' : 'mundo', run: tt => {
      tt.mark(`bailar:${g.id}`);
      const ok = ev.joinDance(s, g, a, flirt || a.partner === b.id ? b : undefined);
      if (!ok) { tt.say(pick(['Ahora no, gracias.', 'Más tarde, capaz.', 'Estoy cansad' + o_(b) + '. Otro día.'], s.tick, b.id)); return; }
      if (!flirt && a.partner !== b.id) ev.joinDance(s, g, b);
      tt.say(pick(['¡Dale!', '¡Vamos!', '¡Al fin alguien me saca!'], s.tick, b.id)); tt.end();
    } });
  if (g.done && s.tick - g.end < TPD * 2 && !t.seen(`qtal:${g.id}`)) out.push({ key: `qtal:${g.id}`, label: '¿Qué tal la fiesta?', w: 0.9, g: 'mundo', run: tt => {
    if (!g.came.has(b.id)) { tt.say(b.emo.pena > 0.4 ? 'No fui. No tenía ánimo.' : pick(['No fui. Me quedé en casa.', 'No pude ir. ¿Estuvo lindo?'], s.day, b.id)); return; }
    const m = b.mem.find(x => x.t >= g.start && x.t <= g.end + 2 && x.text.startsWith('Bailé con'));
    const o = m ? s.byId(m.other) : undefined;
    const told = b.mem.find(x => x.t >= g.start && x.t <= g.end && /nos contó cómo llegaron/.test(x.text));
    tt.say(o ? (o.id === b.partner ? `Linda. Bailé con ${o.name} hasta tarde.` : !b.partner ? `¡Bailé con ${o.name}! ${opinion(b, o.id).aff > 0.3 ? 'Baila lindo…' : 'Estuvo divertido.'}` : `Bailé con ${o.name} un rato. Lindo.`)
      : told ? `${told.text.split(' nos ')[0]} nos contó cómo llegaron. Me encantó.`
      : g.served ? pick(['Linda. Comí como nunca.', 'Lindo el fogón. Me quedé charlando.'], s.day, b.id) : 'Lindo. Charlé con todo el mundo.');
  } });
}
function gatheringTalk(t: Ctx, g: (typeof t.s.gatherings)[number]) {
  const { s, a, b } = t;
  const going = b.duties.some(d => d.kind === 'reunion' && d.ref === g.id);
  const e = g.expect.get(b.id) ?? 0;
  if (going || e >= 0.8) t.say(g.kind === 'velorio' ? pick(['Sí, claro. Cómo no voy a ir.', `Sí. ${g.names[0]} se merece que estemos todos.`], s.day, b.id) : '¡Sí! No me la pierdo por nada.');
  else t.say(g.kind === 'velorio' ? pick([`No sé… no ${g.sex === 'f' ? 'la' : 'lo'} conocía tanto.`, 'No sé si voy a poder.'], s.day, b.id) : 'No sé si me invitaron, la verdad.');
  if (!t.seen(`juntos:${g.id}`)) t.then({ key: `juntos:${g.id}`, label: 'Vamos juntos', w: 0.9, g: 'mundo', run: tt => {
    const hrs = Math.max(1, (g.end - s.tick) / 4);
    ev.addDuty(s, b, 'reunion', g.who[0], g.id, g.x, g.z, hrs, 1.25);
    ev.addDuty(s, a, 'reunion', g.who[0], g.id, g.x, g.z, hrs, 1.25);
    nudge(b, a.id, { aff: 0.04 });
    tt.say(s.tick >= g.start ? '¡Dale, vamos ahora!' : `Dale. ${g.kind === 'velorio' ? 'Paso a buscarte un rato antes.' : '¡Va a estar lindo!'}`);
  } });
}
function whoVote(t: Ctx) {
  const { s, a, b } = t;
  const g = s.gov;
  if (g.candidates.includes(b.id)) { t.say(`¡Por mí, obvio! ${b.traits.ambicion > 0.6 ? 'Esta isla necesita un cambio.' : '¿Me vas a dar una mano?'}`); return; }
  if (b.votedFor) { t.say(`Ya voté. ${b.votedFor === a.id ? '¿Por quién va a ser?' : `Por ${nameOf(s, b.votedFor)}.`}`); return; }
  let best: Agent | undefined, bs = -1;
  for (const id of g.candidates) { const c = s.byId(id); if (c && c.alive && peekOp(b, id).aff > bs) { bs = peekOp(b, id).aff; best = c; } }
  if (!best || bs < 0.15) { t.say(pick(['No sé. No me convence ninguno.', 'Todavía no sé. Lo estoy pensando.'], s.day, b.id)); return; }
  const why = b.mem.slice().reverse().find(m => m.other === best!.id && /me (ayudó|regaló|enseñó|prestó|convidó|curó|salvó|dio|escuchó)/.test(m.text));
  t.say(`Creo que por ${best.id === a.id ? 'vos' : best.name}. ${why ? `${cap(toYou(why.text, a))}.` : pick(['Es de confianza.', 'Es buena gente.'], s.day, best.id)}`);
}

// ===================================================================== las noticias que vos sabés y él no
function gContar(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (ageYears(b) < 5 || asleep(b)) return [];
  const picks: { n: News; r: number }[] = [];
  for (const id of a.heard.keys()) {
    if (b.heard.has(id)) continue;
    const n = s.newsById.get(id);
    if (!n || n.who === b.id || n.who2 === b.id || s.tick - n.t > 30 * TPD) continue;
    if (n.who === a.id && (n.kind === 'robo' || n.kind === 'pelea')) continue;          // lo malo de uno no se anda contando
    if (n.kind === 'perdido') continue;                                                  // eso va como aviso
    const x = s.byId(n.who), age = (s.tick - n.t) / TPD;
    const near = (x && (kinish(b, x) || peekOp(b, x.id).aff > 0.4)) || n.ids.some(i => b.children.includes(i) || b.parents.includes(i) || b.partner === i);
    picks.push({ n, r: n.w * (1 - age / 40) + (near ? 0.8 : 0) + (n.who === a.id ? 0.3 : 0) });
  }
  picks.sort((p, q) => q.r - p.r);
  const two: typeof picks = [];                                                         // dos noticias, y no dos peleas
  for (const p of picks) if (two.length < 2 && !two.some(o => o.n.kind === p.n.kind)) two.push(p);
  return two.map(({ n, r }) => ({ key: `n:${n.id}`, label: tellLabel(t.s, t.a, t.b, n), w: 0.45 + r, g: 'noticia' as Group, run: (tt: Ctx) => tellNews(tt, n) }));
}
/** Cómo cuenta a una noticia a b (la primera frase). */
export function tellLabel(s: Sim, a: Agent, b: Agent, n: News): string {
  const x = s.byId(n.who);
  if (n.who === a.id) {
    if (n.kind === 'logro' || n.kind === 'eleccion' || n.kind === 'rescate') return `¡${cap(selfWhy(n.text.replace(new RegExp(`^${esc(a.name)} `), '')))}!`;
    if (n.kind === 'pareja') return `¿Sabías que ${nameOf(s, n.who2)} y yo estamos juntos?`;
  }
  if (n.kind === 'nacimiento' && (n.who2 === a.id || n.ids.includes(a.id)) && x) return `¡Nació ${x.name}! ${gx(x, 'Es un varón', 'Es una nena')}.`;
  if (n.kind === 'muerte' && x && kinish(a, x)) return `Murió ${mio(a, x)}…`;
  const bad = n.kind === 'muerte' || n.kind === 'incendio' || n.kind === 'enfermo' || n.kind === 'pelea';
  if (bad && x && (kinish(b, x) || n.ids.some(i => b.children.includes(i) || b.partner === i))) return 'Tengo que contarte algo…';
  return `¿Supiste que ${toMe(toYou(n.text, b), a)}?`;
}
function tellNews(t: Ctx, n: News) {
  const { s, a, b } = t;
  const x = s.byId(n.who);
  if (tellLabel(s, a, b, n) === 'Tengo que contarte algo…') t.me(`${cap(toYou(n.text, b))}.`);
  nw.learn(s, b, n, a.id);
  nudge(b, a.id, { trust: 0.02 });
  const envy = envious(b);
  const again = n.kind === 'pelea' && !!x && t.seen(`pegador:${x.id}`);
  if (n.kind === 'pelea' && x) t.mark(`pegador:${x.id}`);
  const r = newsReaction(s, b, n, a, again);
  if (n.kind === 'pareja' && crushOn(b, n, a, s)) feel(b, 'pena', 0.12, n.text);
  t.say(r);
  if (n.who === a.id && !envy && (n.kind === 'logro' || n.kind === 'pareja')) nudge(b, a.id, { aff: 0.04 });
}
const envious = (b: Agent) => b.emo.envidia > 0.3 || (b.traits.codicia > 0.6 && b.traits.empatia < 0.45);
/** ¿Le gusta alguno de los que se juntaron? */
function crushOn(b: Agent, n: News, a: Agent, s: Sim): boolean {
  const x = s.byId(n.who), y = n.who2 ? s.byId(n.who2) : undefined;
  return [x, y].some(z => z && z.id !== a.id && peekOp(b, z.id).aff > 0.5 && !b.partner && z.sex !== b.sex);
}
/** Lo que contesta b cuando a le cuenta una noticia. Sólo lee: sirve también para las charlas que se oyen al pasar.
 *  again: ya le contaron (en esta charla) otra pelea del mismo. */
export function newsReaction(s: Sim, b: Agent, n: News, a: Agent, again = false): string {
  const x = s.byId(n.who), y = n.who2 ? s.byId(n.who2) : undefined;
  const mine = x && kinish(b, x), ox = x ? peekOp(b, x.id) : undefined;
  const envy = envious(b);
  switch (n.kind) {
    case 'muerte': return mine ? '¡No! ¡No puede ser…!' : (ox?.aff ?? 0) > 0.3 ? `¡No! ¡Era tan buena persona!` : pick(['¡Qué triste! No sabía nada.', 'Qué pena. ¿Y la familia?'], s.tick, b.id);
    case 'nacimiento': return x ? pick([`¡Qué lindo! Hay que ir a conocer${lo(x)}.`, '¡Un bebé! ¡Qué alegría!', '¡Ay, qué lindo! ¿Y la mamá cómo está?'], s.tick, b.id, n.id) : '¡Qué lindo!';
    case 'pareja':
      return crushOn(b, n, a, s) ? 'Ah… mirá vos.' : n.who === a.id ? `¡Felicitaciones! ${pick(['Hacen linda pareja.', '¡Ya era hora!'], s.tick, b.id)}` : pick(['¡Mirá vos! Ya me lo veía venir.', '¡No te puedo creer!'], s.tick, b.id);
    case 'incendio': return mine ? '¡¿Qué?! ¿Y están bien? ¡Tengo que ir!' : '¡Pobre gente! ¿Se salvó algo?';
    case 'robo': return (ox?.aff ?? 0) < 0 ? '¡Ya sabía yo que no era de fiar!' : (ox?.aff ?? 0) > 0.4 ? `¿${x?.name}? No te lo puedo creer.` : '¡Qué barbaridad! Hay que cuidarse.';
    case 'pelea': {
      const grave = n.tag === 'grave';
      return again ? pick([`¿Otra vez ${x!.name}? No aprende más.`, `¿${x!.name} de nuevo? Ya es costumbre.`], s.tick, b.id)
        : y && kinish(b, y) ? `¡¿A ${mio(b, y)}?! ¿Y cómo está? ¡Tengo que ir!`
        : y && peekOp(b, y.id).aff > 0.4 ? `¡Pobre ${y.name}! ${grave ? '¿Y es grave?' : '¿Y cómo quedó?'}`
          : x && (ox!.aff < -0.2 || ox!.fear > 0.3) ? `${x.name} es un peligro. Alguien tendría que pararl${o_(x)}.`
            : grave ? pick(['¡Qué bárbaro! ¿Y por qué fue?', '¡Qué barbaridad! ¿Está muy lastimad' + (y ? o_(y) : 'o') + '?', '¡No puede ser! ¿Y nadie hizo nada?'], s.tick, b.id, n.id)
              : pick(['¡Qué bárbaro! ¿Y por qué?', 'Uh… ¿y cómo quedaron?', 'Ya ni me sorprende.', 'Siempre lo mismo con esa gente.', '¿Otra pelea? ¡Qué manera de pelearse!', '¿Y por qué fue esta vez?'], s.tick, b.id, n.id);
    }
    case 'enfermo': return mine ? '¡Tengo que ir a verl' + o_(x!) + '!' : pick([`Pobre… a ver si paso a verl${x ? o_(x) : 'o'}.`, 'Uy… ojalá se mejore pronto.', `¿Y está muy mal? Le llevo algo.`], s.tick, b.id, n.id);
    case 'logro': return n.who === a.id ? (envy ? 'Mirá vos… qué suerte.' : '¡Felicitaciones! Te lo merecés.') : envy ? 'Mirá vos… seguro que alguien le dio una mano.' : `¡Bien por ${x ? gx(x, 'él', 'ella') : 'ahí'}!`;
    case 'eleccion': return b.votedFor === n.who ? '¡Bien! Yo voté por ' + (x ? gx(x, 'él', 'ella') : 'ahí') + '.' : 'A ver qué hace ahora.';
    case 'rescate': return '¡Qué suerte que llegaron a tiempo!';
    case 'llegada': return '¿Alguien nuevo? ¿De dónde?';
    default: return '¿En serio?';
  }
}
function gNuevas(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (ageYears(b) < 5 || asleep(b) || t.seen('nuevas')) return [];
  const has = [...b.heard.keys()].some(id => !a.heard.has(id));
  return [{ key: 'nuevas', label: pick(['¿Qué hay de nuevo?', '¿Alguna novedad?', '¿Qué se cuenta por ahí?'], s.day, a.id), w: has ? 0.5 : 0.2, g: 'noticia', run: tt => {
    const told = nw.tellSome(s, b, a, 2);
    if (!told.length) { tt.say(pick(['Nada que no sepas.', 'Todo tranquilo, por suerte.', 'No me enteré de nada.'], s.tick, b.id)); return; }
    told.forEach((n, i) => {
      tt.mark(`n:${n.id}`);
      const txt = n.who === b.id ? selfWhy(n.text.replace(new RegExp(`^${esc(b.name)} `), '')) : toYou(n.text, a);
      tt.say(i ? `Y además, ${lowS(s, txt)}.` : n.who === b.id ? `¿Sabés qué? ${cap(txt)}.` : `¿Supiste? ${cap(txt)}.`);
    });
  } }];
}

// ===================================================================== lo que pensás de otros
/** Lo que piensa b de x, si a se lo pregunta (o se lo nombra). Sólo lee. */
export function gossipText(s: Sim, b: Agent, x: Agent, a: Agent, lived = false): string {   // lived: sólo lo que vivió (no lo que le contaron)
  const o = peekOp(b, x.id);
  let r: string;
  if (kinish(b, x)) r = `Es ${mio(b, x)}. ¿Qué querés que te diga?`;
  else if (o.known < 0.08) r = `Casi no ${lo(x)} conozco.`;
  else if (o.fear > 0.4) r = pick(['Le tengo un poco de miedo, la verdad.', 'Mejor ni acercarse.', `Me da miedo, te digo la verdad. ${cap(gx(x, 'él', 'ella'))} es capaz de cualquier cosa.`], s.day, b.id, x.id);
  else if (o.aff > 0.45) r = pick([`Es un sol.`, 'Le tengo mucho cariño.', 'Buena gente, de verdad.'], s.day, b.id, x.id);
  else if (o.aff < -0.3) r = pick([`Ni me ${lo(x)} nombres.`, `No me cae nada bien.`], s.day, b.id, x.id);
  else if (o.trust < -0.3) r = 'No me fío ni un poco.';
  else r = `Normal. No tengo nada contra ${gx(x, 'él', 'ella')}.`;
  // y lo último que vivió con él (lo de "hoy" o "anoche" se dice sólo ese día)
  const m = b.mem.slice().reverse().find(q => q.other === x.id && !q.secret && s.tick - q.t < 6 * TPD && q.weight >= 0.3 && !(lived && HEARSAY.test(q.text))
    && !(dayOf(q.t) !== dayOf(s.tick) && /^(Hoy|Esta mañana|Esta tarde|Esta noche|Anoche)(?![A-Za-zÀ-ÿ])/.test(q.text)));
  if (m && !kinish(b, x)) r += ` ${cap(toYou(clean(m.text), a))}.`;
  return r;
}
function gChisme(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (!isAdult(b) || !isAdult(a) || asleep(b) || !(t.close() || peekOp(a, b.id).aff > 0.25)) return [];
  const cands: Agent[] = [];
  const single = !a.partner;
  for (const [id, o] of a.op) {
    const x = s.byId(id);
    if (!x || !x.alive || x.id === b.id || !isAdult(x) || kinish(a, x)) continue;
    if ((single && !x.partner && x.sex !== a.sex && o.aff > 0.35) || a.grudge === x.id || o.aff < -0.35) cands.push(x);
  }
  for (const m of fresh(s, a, 24)) { const x = m.other ? s.byId(m.other) : undefined; if (x && x.alive && x.id !== b.id && isAdult(x) && !cands.includes(x)) cands.push(x); }
  if (!cands.length) return [];
  const x = pick(cands, s.day, a.id, b.id);
  if (t.seen(`chisme:${x.id}`)) return [];
  return [{ key: `chisme:${x.id}`, label: `¿Qué te parece ${x.name}?`, w: 0.3, g: 'el', run: tt => gossip(tt, x) }];
}
function gossip(t: Ctx, x: Agent) {
  const { s, a, b } = t;
  const o = peekOp(b, x.id);
  t.say(gossipText(s, b, x, a));
  const crush = !a.partner && !x.partner && x.sex !== a.sex && peekOp(a, x.id).aff > 0.35;
  if (crush && (t.close() || peekOp(b, a.id).aff > 0.35)) t.ask('¿Por qué? ¿Te gusta?', [
    { key: 'gusta:si', label: 'Un poco…', w: 1, g: 'amor', run: tt => { tt.say(o.aff > 0.2 ? `¡Lo sabía! Andá a hablarle, que ${gx(x, 'él', 'ella')} está sol${o_(x)}.` : 'Mmm… pensalo bien, eh.'); } },
    { key: 'gusta:no', label: 'No, nada que ver', w: 1, g: 'amor', run: tt => tt.say(pick(['Ajá… seguro.', 'Bueno, bueno. No dije nada.'], s.tick, b.id)) },
  ]);
}

// ===================================================================== lo tuyo
/** Lo que es plata (prestar, devolver, comprar): eso no se cuenta como novedad. */
const MONEY = /(prest[óé]|devolv|le compré|me compró|le vendí|me vendió|monedas)/;
function gLoMio(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (ageYears(b) < 5 || asleep(b)) return [];
  const out: Topic[] = [];
  const isB = (text: string) => new RegExp(`^${esc(b.name)}(?![A-Za-zÀ-ÿ])`).test(text);
  // lo que te pasó (no lo que te hizo él: eso ya lo sabe)
  const ms = fresh(s, a, 18).filter(m => m.weight >= 0.4 && m.other !== b.id && !isB(m.text) && !HEARSAY.test(m.text) && m.text.length <= 72 && !/^(Le gané|Robé|Me di cuenta|Le pegué)/.test(m.text)
    && !MONEY.test(m.text)).sort((p, q) => q.weight - p.weight);
  const m = ms[0];
  if (m && !t.seen(`mio:${m.t}`)) out.push({ key: `mio:${m.t}`, label: `${cap(toYou(m.text, b))}.`, w: 0.3 + m.weight * 0.4, g: 'vos', run: tt => { if (m.other) tt.mark(`said:${m.other}`); reactToStory(tt, m.text); } });
  // lo que te contaron de otro: se comenta, y el otro dice lo que piensa
  const h = fresh(s, a, 36).filter(q => HEARSAY.test(q.text) && !/ me habló de /.test(q.text) && q.other && q.other !== b.id && !isB(q.text)).sort((p, q) => q.t - p.t)[0];
  const x = h ? s.byId(h.other) : undefined;
  if (h && x && x.alive && !t.seen(`oido:${h.t}`) && !t.seen(`chisme:${x.id}`)) {
    const teller = h.text.split(' ')[0];
    const label = / me habló bien de /.test(h.text) ? `${teller} dice que ${x.name} es buena gente.` : / me habló mal de /.test(h.text) ? `${teller} anda hablando mal de ${x.name}.` : `${teller} me contó algo feo de ${x.name}…`;
    out.push({ key: `oido:${h.t}`, label, w: 0.28, g: 'el', run: tt => { tt.mark(`chisme:${x.id}`); gossip(tt, x); } });
  }
  // cómo andás vos, si hay algo que contar (y no es lo mismo que lo de arriba)
  const top = topEmo(a, 0.38);
  const ab = top ? s.byId(a.emo.about[top] ?? 0) : undefined;
  const shared = !!ab && (ab.id === b.id || kinish(b, ab)) && /(nació|se casó|se juntó|va a ser|va a tener)/.test(a.emo.why[top!] ?? '');
  const bt = topEmo(b), echo = !!top && !!bt && feelLine(s, a, top, b) === feelLine(s, b, bt, a);
  if (top && !shared && !echo && top !== 'envidia' && top !== 'verguenza' && a.emo.why[top] && !t.seen('yo:emo') && !t.seen(`said:${a.emo.about[top] ?? -1}`)) {
    const c = whyOf(s, a, top, b), yours = a.emo.about[top] === b.id;
    const thanked = [...a.heard.keys()].some(id => { const n = s.newsById.get(id); return !!n && n.kind === 'rescate' && n.who === b.id; });
    let label = '';
    if (c && !(m && toYou(m.text, b).toLowerCase().includes(low(c).replace(/^(ayer|anoche|el otro día|hoy) /, '').slice(0, 18))))
      switch (top) {
        case 'alegria': case 'orgullo': label = yours ? '' : `${pick(['¿Sabés qué?', '¿A que no sabés?'], s.day, a.id)} ${c}.`; break;
        case 'pena': label = `Ando mal. ${c}.`; break;
        case 'inquietud': label = `Estoy preocupad${o_(a)}. ${c}.`; break;
        case 'enojo': label = yours ? '' : `Estoy con una bronca… ${c}.`; break;
        case 'culpa': label = yours ? '' : `Hice algo que me pesa. ${c}.`; break;
        case 'gratitud': label = yours ? (thanked ? '' : `Gracias otra vez. No me olvido de que ${lowS(s, c)}.`) : `${c}. No sabés lo agradecid${o_(a)} que estoy.`; break;
        case 'esperanza': label = `${c}.`; break;
      }
    if (label) out.push({ key: 'yo:emo', label, w: 0.32 + a.emo[top] * 0.3, g: 'vos', run: tt => reactToFeeling(tt, top) });
  }
  return out;
}
const KIND = /(le llevé|le regalé|para agradecer|ayudé a|le enseñé|le convidé|cuidé a)/i;
const GOOD = /(terminé|diseñé|empecé a levantar|cumplí|cumplimos|aprendí|nació|me casé|casad|encontré|me regaló|me ayudó|vendí|gané|levanté|abrí|estrené|me enseñó|me convidó|me prestó|me agradeció|vino a agradecer|me perdonó|me escuchó|me curé|voy a tener|vamos a tener|voy a ser)/i;
const BAD = /(murió|me pegó|perdí|me robó|no vino|me negó|me insultó|me quemé|me lastimé|me fracturó|me dejó|caí enfermo|se quemó|me rechazó|me dijo que no|discutí|me peleé|no quiso|no me pagó|no me devolvió|no me quiso)/i;
function reactToStory(t: Ctx, text: string) {
  const { s, a, b } = t;
  const close = t.close(), k = storyKind(text);
  t.say(storyReply(s, b, a, text, close));
  if (k === 'gesto') nudge(b, a.id, { aff: 0.02 });
  else if (k === 'mal') { if (b.traits.empatia > 0.4 || close) { a.emo.pena = Math.max(0, a.emo.pena - 0.05); nudge(a, b.id, { aff: 0.03 }); } }
  else if (k === 'bien') { if (!(b.emo.envidia > 0.3 || (b.traits.codicia > 0.65 && b.traits.empatia < 0.4))) nudge(b, a.id, { aff: 0.02 }); }
}
type StoryKind = 'boda' | 'velorio' | 'susto' | 'gesto' | 'mal' | 'bien' | 'nada';
/** De qué va lo que alguien cuenta de sí. */
export function storyKind(text: string): StoryKind {
  if (/boda/.test(text) && !BAD.test(text)) return 'boda';
  if (/velorio|entierro/.test(text)) return 'velorio';
  if (/(encontró a|salvó a|rescató a|me encontró|me salvó)/.test(text) && !BAD.test(text)) return 'susto';
  if (KIND.test(text) && !BAD.test(text)) return 'gesto';
  if (BAD.test(text)) return 'mal';
  if (GOOD.test(text)) return 'bien';
  return 'nada';
}
/** Lo que contesta b cuando a le cuenta algo que le pasó. Sólo lee. */
export function storyReply(s: Sim, b: Agent, a: Agent, text: string, close: boolean): string {
  const emp = b.traits.empatia;
  switch (storyKind(text)) {
    case 'boda': return pick(['¡Qué lindo! ¿Estuvo linda la fiesta?', '¡Qué lindo! Me hubiera gustado ir.'], s.tick, b.id);
    case 'velorio': return pick(['Qué triste… ¿Cómo estaba la familia?', 'Qué tristeza. Era buena gente.'], s.tick, b.id);
    case 'susto': return pick(['¡Qué suerte! Menos mal.', '¡Uf! Qué susto, ¿no?'], s.tick, b.id);
    case 'gesto': return pick(['¡Qué lindo gesto!', 'Bien hecho.', 'Así me gusta.'], s.tick, b.id);
    case 'mal': return emp > 0.5 || close ? pick(['¡Qué bronca! Lo siento.', 'Uh… ¿y estás bien?', '¡No te puedo creer! ¿Y ahora?'], s.tick, b.id) : pick(['Y bueno, son cosas que pasan.', 'Uh, qué mala suerte.'], s.tick, b.id);
    case 'bien': {
      const envy = b.emo.envidia > 0.3 || (b.traits.codicia > 0.65 && emp < 0.4);
      const fam = /nació|casad|cumplimos|hijo|padre|madre/i.test(text) && !/nació \S+, (el hijo|la hija) de /i.test(text);
      return envy ? 'Mirá vos… qué suerte tenés.' : fam ? '¡Felicitaciones!' : pick(['¡Qué bueno!', '¡Bien ahí!', '¡Me alegro mucho!'], s.tick, b.id);
    }
    default: return pick(['Ah, mirá.', 'Ajá.', '¿Ah, sí?'], s.tick, b.id);
  }
}

// ===================================================================== pedir
function gPedir(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const out: Topic[] = [];
  const y = ageYears(b);
  if (asleep(b)) return out;
  if (a.needs.hambre > 0.4 && foodOf(b)) out.push({ key: 'comida', label: a.needs.hambre > 0.8 ? '¿Tenés algo para comer? Me muero de hambre.' : '¿Me convidás algo de comer?', w: 0.35 + a.needs.hambre * 0.6, g: 'pedir', run: askFood });
  if (a.coins < 6 && b.coins >= 12 && isAdult(b) && isAdult(a) && !t.seen('monedas') && (a.needs.hambre > 0.5 || seedOf(s.day, a.id, 'monedas') % 2 === 0)) out.push({ key: 'monedas', label: '¿Me prestás unas monedas?', w: 0.45, g: 'pedir', run: askCoins });
  const teach = KNOW_LIST.filter(k => b.know.has(k) && !a.know.has(k) && canLearn(a.know, k) && k !== 'escritura');
  if (teach.length && y >= 12 && ageYears(a) >= 6) {
    const k = teach.find(q => a.learning.has(q)) ?? teach.find(q => a.aspir.some(p => p.kind === 'aprender' && p.target === q)) ?? pick(teach, s.day, a.id);
    out.push({ key: 'aprender', label: `¿Me enseñás ${HOW[k]}?`, w: 0.4 + (a.learning.has(k) ? 0.2 : 0), g: 'saber', run: tt => learnFrom(tt) });
  }
  const shop = s.structs.find(st => st.built && st.owner === b.id && BUILD[st.kind].produce && !BUILD[st.kind].public && st.workers.length < 3);
  if (shop && !a.job && isAdult(a)) out.push({ key: 'empleo', label: `¿Necesitás a alguien en ${la(shop.kind)}?`, w: 0.45, g: 'trabajo', run: askJob });
  const mine = s.structs.find(st => !st.built && st.owner === a.id && !BUILD[st.kind].public);
  if (mine && isAdult(b) && !b.promesas.some(p => p.to === a.id) && !t.seen('ayudame'))
    out.push({ key: 'ayudame', label: `¿Me das una mano con ${mine.kind === 'choza' ? 'la casa' : la(mine.kind)}?`, w: 0.55, g: 'trabajo', run: tt => askHelp(tt, mine) });
  const w = hurt(a);
  if (w && w.severity > 0.2 && (b.inv.remedio ?? 0) > 0 && !t.seen('pidoremedio'))
    out.push({ key: 'pidoremedio', label: w.kind === 'fiebre' ? '¿No tenés algo para la fiebre?' : `¿No tenés algo para ${injName(w.kind)}?`, w: 0.7 + w.severity, g: 'pedir', run: tt => offerCure(tt, w) });
  return out;
}
function askFood(t: Ctx) {
  const { s, a, b } = t;
  const it = foodOf(b);
  if (!it) { t.say('No tengo nada, perdoná.'); return; }
  const o = peekOp(b, a.id);
  const will = t.kin() ? 1 : b.traits.empatia * 0.6 + o.aff * 0.6 - b.traits.codicia * 0.4 + ((b.inv[it] ?? 0) > 6 ? 0.3 : 0);
  if (will < 0.32) { t.say(pick(['No me sobra nada, perdoná.', 'Lo justo tengo para los míos.'], s.tick, b.id)); return; }
  const n = Math.min(b.inv[it] ?? 0, it === 'pan' ? 2 : 3);
  add(b.inv, it, -n); add(a.inv, it, n);
  nudge(a, b.id, { aff: 0.08, trust: 0.04, debt: 3 }); nudge(b, a.id, { aff: 0.02 });
  remember(a, s.tick, `${b.name} me convidó ${foodName(it)} cuando tenía hambre`, 0.45, b.id);
  t.say(`Tomá, ${n === 1 ? 'un poco de ' : ''}${foodName(it)}. Comé tranquil${o_(a)}.`);
}
function askCoins(t: Ctx) {
  const { s, a, b } = t;
  const o = peekOp(b, a.id);
  const owes = owed(s, a, b);
  if (owes) { t.say(`¿Otra vez? Todavía me debés las ${owes.n} de la otra vez.`); return; }
  const will = t.kin() ? 0.9 : b.traits.empatia * 0.5 + o.trust * 0.7 + o.aff * 0.3 - b.traits.codicia * 0.5;
  if (will < 0.35) { t.say(pick(['Las monedas no crecen en los árboles.', 'Ahora no puedo, de verdad.'], s.tick, b.id)); return; }
  const n = Math.min(5, Math.floor(b.coins / 3));
  b.coins -= n; a.coins += n;
  nudge(a, b.id, { aff: 0.06, debt: n }); nudge(b, a.id, { debt: -n });
  remember(a, s.tick, `${b.name} me prestó ${n} monedas`, 0.45, b.id);
  t.say(`Tomá ${n}. Me las devolvés cuando puedas.`);
}
function learnFrom(t: Ctx) {
  const { s, a, b } = t;
  if (peekOp(b, a.id).aff < -0.2) { t.say('Arreglate.'); return; }
  if (working(b) && !t.kin()) { t.say('Ahora estoy con las manos ocupadas. Vení más tarde.'); return; }
  const before = new Map(a.learning), had = new Set(a.know);
  soc.teachKnowledge(s, b, a);
  const got = [...a.know].find(k => !had.has(k));
  if (got) { t.say(`¡Ya está! Ahora sabés ${knowsHow(got)} tan bien como yo.`); return; }
  const k = [...a.learning.keys()].find(k2 => (a.learning.get(k2) ?? 0) > (before.get(k2) ?? 0)) as Know | undefined;
  if (k) { const v = a.learning.get(k) ?? 0; t.say(`Mirá, se hace así… ${v < 0.3 ? 'Recién empezás, pero vas bien.' : v < 0.6 ? 'Ya le vas agarrando la mano.' : v < 0.85 ? 'Te falta poco.' : 'Ya casi lo tenés.'}`); }
  else t.say('Otro día, que ahora no me da la cabeza.');
}
function teach(t: Ctx, want?: Know) {
  const { s, a, b } = t;
  const before = new Map(b.learning), had = new Set(b.know);
  soc.teachKnowledge(s, a, b);
  const got = [...b.know].find(k => !had.has(k));
  if (got) { t.say(`¡Ahora lo entiendo! Gracias, ${a.name}.`); if (want && got === want) feel(b, 'alegria', 0.2, `aprendió ${KNOW[got].label.toLowerCase()}`, a.id); return; }
  const k = [...b.learning.keys()].find(k2 => (b.learning.get(k2) ?? 0) > (before.get(k2) ?? 0)) as Know | undefined;
  t.say(k ? `Creo que voy entendiendo… ${(b.learning.get(k) ?? 0) < 0.5 ? 'Todavía me cuesta.' : 'Ya casi lo tengo.'}` : 'No sé si me da la cabeza para eso.');
}
function askJob(t: Ctx) {
  const { s, a, b } = t;
  const shop = s.structs.find(st => st.built && st.owner === b.id && BUILD[st.kind].produce && !BUILD[st.kind].public && st.workers.length < 3);
  if (!shop) { t.say('Ya tengo gente.'); return; }
  const o = peekOp(b, a.id);
  if (o.aff < -0.25 || o.fear > 0.5) { t.say('No, gracias.'); remember(a, s.tick, `${b.name} me negó trabajo`, 0.5, b.id); return; }
  a.job = { at: shop.id, wage: 3 }; shop.workers.push(a.id); a.seen.add(shop.id);
  nudge(a, b.id, { aff: 0.1, trust: 0.08, debt: 5 });
  s.log(`${b.name} emplea a ${a.name} (${BUILD[shop.kind].label.toLowerCase()})`, 'good');
  t.say(`¡Justo! Empezás cuando quieras en ${la(shop.kind)}.`);
}
/** Le pedís una mano con tu obra: viene ahora, mañana, o no puede (y por qué). */
function askHelp(t: Ctx, site: Structure) {
  const { s, a, b } = t;
  const o = peekOp(b, a.id), H = hourOf(s.tick);
  const own = s.structs.find(x => !x.built && x.owner === b.id && !BUILD[x.kind].public);
  const will = t.kin() ? 1 : b.traits.empatia * 0.6 + o.aff * 0.8 + Math.max(0, -o.debt) * 0.03 + (b.traits.industria - 0.5) * 0.3;
  const what = site.kind === 'choza' ? 'tu casa' : `${la(site.kind)}`;
  if (own && !t.kin()) { t.say('Uh, con lo mío no doy abasto. Perdoná.'); return; }
  if (will < 0.45 || b.promesas.length >= 2) { t.say(pick(['Uy, justo ahora no puedo. Perdoná.', 'Estoy hasta acá de trabajo. Otro día.'], s.tick, b.id)); return; }
  const now = H >= 7 && H < 15 && !working(b) && !b.duties.some(d => d.urg >= 1.4);
  const day0 = s.tick - (s.tick % TPD), from = now ? s.tick : day0 + TPD + 8 * 4, until = now ? s.tick + 6 * 4 : day0 + TPD + 15 * 4;
  const obra = `la obra ${BUILD[site.kind].fem ? 'de la' : 'del'} ${BUILD[site.kind].label.toLowerCase()}`;
  b.promesas.push({ kind: 'ayudar', to: a.id, ref: site.id, what: site.kind === 'choza' ? 'su casa' : obra, what2: site.kind === 'choza' ? 'mi casa' : obra, from, until, made: s.tick });
  s.counters.promised++;
  ev.addDuty(s, b, 'ayudar', a.id, site.id, site.x, site.z, (until - s.tick) / 4, now ? 1.3 : 0.9 + o.aff * 0.4);
  cg.think(b, s, `Le dije a ${a.name} que ${now ? 'hoy' : 'mañana'} le doy una mano con ${site.kind === 'choza' ? 'su casa' : obra}.`);
  remember(a, s.tick, `${b.name} me prometió venir a ayudarme con ${site.kind === 'choza' ? 'mi casa' : obra}`, 0.4, b.id);
  t.say(now ? `Dale, vamos. Termino esto y voy para ${what}.` : `Hoy no puedo. Mañana a la mañana paso por ${what}.`);
}

// ===================================================================== dar
function gDar(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const out: Topic[] = [];
  if (asleep(b)) return out;
  const it = foodOf(a);
  if (it && b.needs.hambre > 0.55 && ageYears(b) >= 1.2 && !t.seen('convido'))
    out.push({ key: 'convido', label: `Convidarle ${foodName(it)}`, say: `¿Tenés hambre? Tomá, comé un poco de ${foodName(it)}.`, w: 0.45 + b.needs.hambre * 0.6, g: 'dar', run: tt => {
      const n = Math.min(a.inv[it] ?? 0, it === 'pan' ? 1 : 2);
      add(a.inv, it, -n); add(b.inv, it, n); eat(b, it);
      nudge(b, a.id, { aff: 0.08, trust: 0.04, debt: 2 });
      remember(b, s.tick, `${a.name} me convidó ${foodName(it)} cuando tenía hambre`, 0.45, a.id);
      tt.say(b.needs.hambre > 0.5 ? pick(['¡Gracias! No comía desde ayer.', '¡Me salvaste!'], s.tick, b.id) : '¡Gracias!');
    } });
  const gift = giftFor(a);
  // un regalo tiene que tener un porqué: agradecer, consolar, la familia, o un día que se te ocurre
  const thank = a.duties.some(d => d.kind === 'agradecer' && d.who === b.id);
  const reason = thank || (b.emo.pena > 0.4 && (t.close() || peekOp(a, b.id).aff > 0.3)) || (t.close() && seedOf(s.day, a.id, b.id, 'regalo') % 3 === 0)
    || (ageYears(b) < 10 && kinish(a, b)) || a.faltas.some(f => f.to === b.id);
  if (gift && reason && ageYears(b) >= 3 && !t.seen('regalo')) {
    const what = GIFT_NAME[gift] ?? ITEMS[gift].label.toLowerCase();
    out.push({ key: 'regalo', label: `Darle ${what}`, say: `Tomá, te traje ${what}.`, w: 0.3 + (a.duties.some(d => d.kind === 'agradecer' && d.who === b.id) ? 0.9 : 0), g: 'dar', run: tt => {
      const n = gift === 'grano' || gift === 'baya' ? 3 : gift === 'pan' ? 2 : 1;
      add(a.inv, gift, -n); add(b.inv, gift, n);
      nudge(b, a.id, { aff: 0.12, trust: 0.06, debt: 3 }); nudge(a, b.id, { aff: 0.04, debt: -10 });
      a.duties = a.duties.filter(d => !(d.kind === 'agradecer' && d.who === b.id));
      feel(b, 'alegria', 0.12, `${a.name} le trajo ${what}`, a.id);
      remember(b, s.tick, `${a.name} me regaló ${what}`, 0.5, a.id);
      cg.think(b, s, `${a.name} me trajo ${what}. No hacía falta.`);
      tt.say(a.partner === b.id || tt.kin() ? pick([`¡Gracias, ${tt.callYou()}!`, `¡Qué rico! Gracias, ${tt.callYou()}.`], s.tick, b.id)
        : pick(['¡Gracias! No hacía falta.', '¡Ay, qué bueno! Gracias.', 'Te lo agradezco de verdad.'], s.tick, b.id));
    } });
  }
  // las deudas: lo que le debés, lo que te debe
  const iOwe = owed(s, b, a);
  if (iOwe && a.coins >= iOwe.n && s.tick - iOwe.t >= TPD / 2) out.push({ key: `pago:${iOwe.t}`, label: `Te devuelvo las ${iOwe.n} monedas`, w: 0.85, g: 'dar', run: tt => {
    a.coins -= iOwe.n; b.coins += iOwe.n;
    nudge(a, b.id, { debt: -iOwe.n }); nudge(b, a.id, { trust: 0.12, aff: 0.04, debt: iOwe.n });
    paid.set(`${b.id}>${a.id}:${iOwe.t}`, s.tick);
    remember(b, s.tick, `${a.name} me devolvió las ${iOwe.n} monedas que le presté`, 0.45, a.id);
    tt.say(pick(['¡Gracias! Así da gusto prestar.', 'Ni me acordaba. Gracias.'], s.tick, b.id));
  } });
  const theyOwe = owed(s, a, b);
  if (theyOwe && isAdult(b) && !t.seen('cobro') && s.tick - theyOwe.t >= TPD / 2) out.push({ key: 'cobro', label: `¿Me devolvés las ${theyOwe.n} monedas?`, w: 0.5 + (a.coins < 5 ? 0.4 : 0), g: 'pedir', run: tt => {
    if (b.coins >= theyOwe.n && (b.traits.codicia < 0.6 || t.kin() || peekOp(b, a.id).fear > 0.3)) {
      b.coins -= theyOwe.n; a.coins += theyOwe.n;
      nudge(b, a.id, { debt: -theyOwe.n }); nudge(a, b.id, { debt: theyOwe.n, trust: 0.06 });
      paid.set(`${a.id}>${b.id}:${theyOwe.t}`, s.tick);
      tt.say('Sí, claro. Tomá. Gracias por la paciencia.');
    } else {
      feel(b, 'verguenza', 0.12, `no le pudo devolver las monedas a ${a.name}`, a.id);
      nudge(a, b.id, { trust: -0.05 });
      tt.say(b.coins < theyOwe.n ? 'Ahora no tengo. La semana que viene, te juro.' : 'Ya te las voy a dar. No me apures.');
    }
  } });
  return out;
}
/** Las monedas que prestaste y todavía no te devolvieron: quien prestó (lender) a quien (borrower). */
const paid = new Map<string, number>();
/** Para guardar la isla: los préstamos ya devueltos (quién a quién y cuándo). */
export const paidLoans = () => [...paid];
export function setPaidLoans(e: [string, number][]) { paid.clear(); for (const [k, v] of e) paid.set(k, v); }
function owed(s: Sim, lender: Agent, borrower: Agent): { n: number; t: number } | null {
  const re = new RegExp(`^${esc(lender.name)} me prestó (\\d+) monedas`);
  for (let i = borrower.mem.length - 1; i >= 0; i--) {
    const m = borrower.mem[i];
    if (m.other !== lender.id || s.tick - m.t > 60 * TPD) continue;
    const r = re.exec(m.text);
    if (r && !paid.has(`${lender.id}>${borrower.id}:${m.t}`)) return { n: Number(r[1]), t: m.t };
  }
  return null;
}

// ===================================================================== el amor
function gAmor(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const out: Topic[] = [];
  if (asleep(b) || t.hostile()) return out;
  const H = hourOf(s.tick);
  if (a.partner === b.id) {
    out.push({ key: 'quiero', label: pick(['Te quiero', 'Te extrañé hoy', '¿Sabés que te quiero?'], s.day, a.id), w: 0.35, g: 'amor', run: tt => {
      if (b.emo.enojo > 0.45 && b.emo.about.enojo === a.id) { tt.say('Mm… ahora no.'); return; }
      nudge(b, a.id, { aff: 0.05, trust: 0.02 }); nudge(a, b.id, { aff: 0.03 });
      feel(b, 'alegria', 0.08, `${a.name} le dijo que ${lo(b)} quiere`, a.id);
      tt.say(pick(['Y yo a vos.', `Ya lo sé, tont${o_(a)}. Yo también.`, 'Yo más.'], s.tick, b.id));
    } });
    if (H >= 6 && H < 11 && !t.seen('dormiste')) out.push({ key: 'dormiste', label: '¿Dormiste bien?', w: 0.35, g: 'amor', run: tt => {
      tt.say(b.needs.sueno < 0.35 ? 'Como un tronco. ¿Y vos? Roncaste toda la noche.' : b.emo.inquietud > 0.35 ? `No mucho. ${whyOf(s, b, 'inquietud', a) || 'Me quedé pensando.'}` : 'Más o menos.');
    } });
    const mother = a.sex === 'f' ? a : b;
    if (s.canConceive(mother) && ageYears(a) >= 18 && !t.seen('hijo')) out.push({ key: 'hijo', label: '¿Buscamos un hijo?', w: 0.3, g: 'amor', run: tt => {
      if (peekOp(b, a.id).aff < 0.3) { tt.say('Ahora no es momento…'); return; }
      tt.say('Sí… Vamos a casa.');
      adopt(b, s, 'hijo');
      if (!adopt(a, s, 'hijo')) tt.nar('Ahora no se puede.');
      tt.end();
    } });
  }
  const free = !a.partner && !b.partner && a.sex !== b.sex && isAdult(a) && isAdult(b) && ageYears(a) < 55 && ageYears(b) < 55;
  if (free && !t.kin() && !t.seen('gusta')) out.push({ key: 'gusta', label: 'Decirle que te gusta', say: 'Me gustás.', w: 0.25 + Math.max(0, peekOp(a, b.id).aff) * 0.5, g: 'amor', run: courtship });
  return out;
}
function courtship(t: Ctx) {
  const { s, a, b } = t;
  if (!metLongEnough(s, a, b)) { t.say('Si apenas nos conocemos…'); nudge(b, a.id, { aff: 0.02 }); return; }
  const o = peekOp(b, a.id), oa = opinion(a, b.id);
  const charm = a.skills.retorica * 0.15 + (a.health > 0.7 ? 0.05 : 0);
  if (o.aff + charm > 0.32 && oa.aff > 0.2) {
    t.say('Yo también siento algo por vos. Hace rato.');
    bond(t, true);
  } else if (o.aff > 0.1) { nudge(b, a.id, { aff: 0.05 }); t.say('Me caés bien… Dame tiempo.'); }
  else { feel(a, 'pena', 0.15, `${b.name} le dijo que no`, b.id); t.say('Mirá… no. Perdoname.'); }
}

/** Se juntan: desde hoy son pareja (byA: lo dijiste vos primero). */
function bond(t: Ctx, byA: boolean) {
  const { s, a, b } = t;
  a.partner = b.id; b.partner = a.id;
  if (a.sex === 'f') a.house = b.house; else b.house = a.house;
  if (!a.home && b.home) a.home = b.home; else if (!b.home && a.home) b.home = a.home;
  s.log(`${a.name} y ${b.name} se juran compañía`, 'social');
  s.coupled(a, b);
  const [p, q] = byA ? [a, b] : [b, a];
  feel(p, 'alegria', 0.35, `${q.name} le dijo que sí`, q.id); feel(q, 'alegria', 0.3, `${p.name} le dijo que le gusta`, p.id);
  t.nar(`Desde hoy, ${b.name} es tu ${gx(b, 'compañero', 'compañera')}.`);
}

// ===================================================================== las peleas
/** "haberle pegado" → "haberte pegado"; "no haber cumplido lo que le prometió" → "…lo que te prometí". */
const toTe = (why: string) => why.replace(/haberle/g, 'haberte').replace(/(?<![A-Za-zÀ-ÿ])le(?![A-Za-zÀ-ÿ])/g, 'te').replace(/prometió/g, 'prometí').replace(/\bdijo\b/g, 'dije');
function perdonTopic(t: Ctx, w = 1): Topic | null {
  const { a, b } = t;
  const f = a.faltas.find(x => x.to === b.id);
  if (!f) return null;
  return { key: 'perdon', label: `Perdoname por ${toTe(f.why)}`, w, g: 'pelea', run: tt => {
    cs.apologize(tt.s, a, b, '');
    const last = a.mem[a.mem.length - 1]?.text ?? '';
    tt.say(/y me perdonó/.test(last) ? pick(['Está bien. Cualquiera se equivoca.', 'Ya está. Olvidate.'], tt.s.day, b.id) : pick(['No es tan fácil.', 'Que no creas que me olvido así nomás.'], tt.s.day, b.id));
  } };
}
function gPelea(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const out: Topic[] = [];
  if (asleep(b)) return out;
  const p = perdonTopic(t, 0.7 + (a.faltas.find(x => x.to === b.id)?.w ?? 0));
  if (p) out.push(p);
  if ((a.grudge === b.id || (a.emo.enojo > 0.35 && a.emo.about.enojo === b.id)) && !t.hostile() && !t.seen('reclamo'))
    out.push({ key: 'reclamo', label: 'Tenemos que hablar de lo que hiciste', w: 0.6 + a.emo.enojo * 0.4, g: 'pelea', run: tt => {
      const f = b.faltas.find(x => x.to === a.id);
      if (f && (b.traits.empatia > 0.45 || s.rng.chance(0.4))) {
        cs.apologize(s, b, a, '');
        if (a.grudge === b.id) a.grudge = 0;
        a.emo.enojo *= 0.5;
        tt.say('Tenés razón. Me porté mal. Perdoname.');
      } else {
        nudge(b, a.id, { aff: -0.05 });
        feel(b, 'enojo', 0.1, `${a.name} le vino a reclamar`, a.id);
        tt.say(pick(['¿Yo? Fijate vos lo que hacés.', 'No sé de qué me hablás.'], s.day, b.id));
      }
    } });
  if (peekOp(a, b.id).aff < -0.3 && ageYears(b) >= 12)
    out.push({ key: 'insulto', label: `Insultar${lo(b)}`, say: pick(['¡Sos un inútil!', '¡No servís para nada!', '¡Andate a freír churros!'], s.tick, b.id), w: 0.2, g: 'pelea', run: tt => {
      nudge(b, a.id, { aff: -0.2, trust: -0.1 });
      feel(b, 'enojo', 0.3, `${a.name} ${lo(b)} insultó`, a.id);
      remember(b, s.tick, `${a.name} me insultó`, 0.6, a.id);
      cs.wrong(s, a, b.id, `insultó a ${b.name}`, 'haberle dicho lo que le dije', 0.25, 'No tendría que haberle dicho eso.');
      if (b.traits.agresion > 0.55 && ageYears(b) >= 14 && s.rng.chance(0.5)) {
        tt.say('¡Ahora vas a ver!');
        soc.fight(s, b, a, 'por un insulto');
        tt.nar('Se te viene encima. Hay empujones y golpes.');
        tt.end();
      } else tt.say(pick(['Vos sabrás.', 'Mejor andate.', 'Eso no te lo voy a olvidar.'], s.day, b.id));
    } });
  return out;
}

// ===================================================================== los chicos y los viejos
function gChicos(t: Ctx): Topic[] {
  const { s, a, b } = t;
  const y = ageYears(b), out: Topic[] = [];
  if (asleep(b) || y < 3 || y >= 13) return out;
  const H = hourOf(s.tick), mine = a.children.includes(b.id);
  out.push({ key: 'jugar', label: '¿Jugamos?', w: 0.5, g: 'juego', run: tt => {
    b.needs.social = clamp(b.needs.social - 0.35, 0, 1); a.needs.social = clamp(a.needs.social - 0.2, 0, 1);
    feel(b, 'alegria', 0.15, `jugó con ${a.name}`, a.id); nudge(b, a.id, { aff: 0.08 });
    b.holdUntil = s.tick + 3;
    tt.nar(pick(['Juegan a la mancha hasta quedarse sin aire.', `${b.name} te enseña un juego que inventó.`, `Juegan a las escondidas; ${b.name} se esconde siempre en el mismo lugar.`], s.tick, b.id));
  } });
  if (b.learning.size && y >= 5 && !t.seen('aprendiste')) out.push({ key: 'aprendiste', label: '¿Qué estás aprendiendo?', w: 0.35, g: 'saber', run: tt => {
    const [k, v] = [...b.learning.entries()].sort((p, q) => q[1] - p[1])[0];
    tt.say(`¡${cap(HOW[k])}! ${v > 0.6 ? 'Ya casi lo sé.' : v > 0.3 ? 'Voy por la mitad.' : 'Recién empiezo. Es difícil.'}`);
  } });
  if (vocationName(b) && y >= 6 && !t.seen('grande')) out.push({ key: 'grande', label: '¿Qué querés ser de grande?', w: 0.3, g: 'juego', run: tt => {
    const idol = s.byId(b.idol);
    tt.say(`¡${cap(vocationName(b))}!${idol ? ` Como ${idol.id === a.id ? 'vos' : idol.name}.` : ''}`);
    if (idol?.id === a.id) feel(a, 'orgullo', 0.06, `${b.name} quiere ser como ${gx(a, 'él', 'ella')}`);
  } });
  if (mine && (H >= 21 || H < 5)) out.push({ key: 'acasa', label: 'A dormir, que es tarde', w: 0.8, g: 'familia', run: tt => {
    tt.say(b.emo.alegria > 0.4 ? '¡Un ratito más!' : 'Bueeeno…'); adopt(b, s, 'sueno'); tt.end();
  } });
  if (mine && b.needs.hambre > 0.5 && !t.seen('comiste')) out.push({ key: 'comiste', label: '¿Comiste algo?', w: 0.6 + b.needs.hambre * 0.4, g: 'familia', run: tt => {
    tt.say(b.needs.hambre > 0.7 ? 'No… tengo mucha hambre.' : 'Un poquito.');
  } });
  return out;
}
function gViejos(t: Ctx): Topic[] {
  const { s, a, b } = t;
  if (asleep(b) || ageYears(b) < 55 || t.seen('historia') || !(t.close() || peekOp(a, b.id).known > 0.35)) return [];
  const evs = b.bio.filter(e => e.w >= 0.5 && e.age < 40 && e.age >= 6);
  if (!evs.length) return [];
  return [{ key: 'historia', label: pick(['Contame algo de cuando eras joven', '¿Cómo era todo antes?'], s.day, a.id), w: 0.3, g: 'el', run: tt => {
    const e = pick(evs, s.day, b.id);
    tt.say(`Cuando tenía ${num(Math.floor(e.age))} años ${lowS(s, toYou(selfWhy(e.text), a))}. ${pick(['¡Qué tiempos!', 'Parece que fue ayer.', 'Te lo digo yo.'], s.day, b.id)}`);
    nudge(b, a.id, { aff: 0.03 }); b.needs.social = clamp(b.needs.social - 0.15, 0, 1);
  } }];
}

// ===================================================================== lo que te pregunta él
/** En medio de la charla el otro también pregunta o pide, según lo que le pasa: te pide perdón, se anima a decirte que
 *  le gustás, te pide una mano con su obra, que le enseñes lo que sabés, algo de comer, unas monedas, trabajo; te
 *  pregunta si vas al velorio, cómo te fue a vos, cómo está tu hijo. Lo que contestes pesa. Devuelve si preguntó. */
export function theirTurn(t: Ctx): boolean {
  const { s, a, b } = t;
  const y = ageYears(b), H = hourOf(s.tick);
  if (y < 6 || asleep(b) || t.hostile() || t.afraid()) return false;
  const o = peekOp(b, a.id), close = t.close() || o.aff > 0.35;
  const late = t.woke || H >= 21 || H < 6;                 // al que despertaste, o a esta hora, no se le piden favores
  const asks: (() => void)[] = [];
  // te pide perdón
  const f = b.faltas.find(x => x.to === a.id);
  if (f && y >= 12 && !t.seen('pm:perdon')) asks.push(() => {
    t.mark('pm:perdon');
    t.say(`${pick(['Che…', 'Escuchame…'], s.day, b.id)} perdoname por ${toTe(f.why)}. No estuvo bien.`);
    t.ask('', [
      { key: 'pd:si', label: 'Está bien, te perdono', w: 1, g: 'pelea', run: tt => { cs.apologize(s, b, a, '', true); tt.say(pick(['Gracias. Me saco un peso de encima.', 'Gracias, de verdad.'], s.tick, b.id)); } },
      { key: 'pd:no', label: 'No es tan fácil', w: 1, g: 'pelea', run: tt => { cs.apologize(s, b, a, '', false); tt.say(pick(['Lo entiendo.', 'Bueno… cuando puedas.'], s.tick, b.id)); } },
    ]);
  });
  // le gustás, y se anima a decírtelo
  const single = !a.partner && !b.partner && isAdult(a) && isAdult(b) && a.sex !== b.sex && !t.kin() && ageYears(a) < 55 && y < 55;
  if (single && o.aff > 0.6 && b.traits.valor + o.trust > 0.7 && metLongEnough(s, b, a) && !t.seen(`declara:${b.id}`)) asks.push(() => {
    t.mark(`declara:${b.id}`);
    t.nar(`${b.name} se queda callad${o_(b)} un momento.`);
    t.say(pick(['Te tengo que decir algo… me gustás. Hace rato.', 'No sé cómo decírtelo… me gustás.'], s.day, b.id));
    t.ask('', [
      { key: 'gs:si', label: 'Vos también me gustás', w: 1, g: 'amor', run: tt => { tt.say('¡¿En serio?! No sabés lo feliz que me hacés.'); bond(tt, false); } },
      { key: 'gs:no', label: 'Perdoname, no siento lo mismo', w: 1, g: 'amor', run: tt => { feel(b, 'pena', 0.25, `${a.name} le dijo que no`, a.id); nudge(b, a.id, { aff: -0.05 }); tt.say(pick(['Ah… bueno. Está bien.', 'Lo sabía. Perdoná.'], s.tick, b.id)); } },
    ]);
  });
  // una mano con su obra
  const site = s.structs.find(x => !x.built && x.owner === b.id && !BUILD[x.kind].public);
  if (site && close && !late && isAdult(b) && ageYears(a) >= 12 && !a.promesas.some(p => p.to === b.id) && !t.seen('pm:obra') && !t.seen('obra') && !t.seen('haciendo')) asks.push(() => {
    t.mark('pm:obra'); t.mark('obra');
    t.say(`${pick(['Che, ¿me darías una mano con', '¿No me ayudarías con'], s.day, b.id)} ${site.kind === 'choza' ? 'la casa' : la(site.kind)}? Sol${o_(b)} no llego.`);
    const no: Topic = { key: 'ob:no', label: 'No puedo, perdoname', w: 1, g: 'trabajo', run: tt => { nudge(b, a.id, { aff: -0.02 }); tt.say('Bueno, no pasa nada.'); } };
    t.ask('', [helpNow(t, site), helpLater(t, site, 1), no].filter((x): x is Topic => !!x));
  });
  // que le enseñes lo que sabés
  const want = KNOW_LIST.find(k => a.know.has(k) && !b.know.has(k) && canLearn(b.know, k) && (b.aspir.some(p => p.kind === 'aprender' && p.target === k) || (b.learning.get(k) ?? 0) > 0.05));
  if (want && !late && ageYears(a) >= 12 && (close || o.trust > 0.2) && !t.seen('pm:ensenar') && !t.seen('ensenar') && !t.seen('aprender')) asks.push(() => {
    t.mark('pm:ensenar');
    const again = b.mem.some(m => m.other === a.id && / me enseñó /.test(m.text));
    t.say(again ? pick([`¿Me seguís enseñando ${HOW[want]}?`, `¿Seguimos con lo de ${KNOW[want].label.toLowerCase()}? Ya casi lo tengo.`], s.day, b.id)
      : (b.learning.get(want) ?? 0) > 0.05 ? `Estoy aprendiendo ${HOW[want]}… ¿me darías una mano?` : `Che, vos que sabés… ¿me enseñarías ${HOW[want]}?`);
    t.ask('', [
      { key: 'en:si', label: 'Dale, mirá', w: 1, g: 'saber', run: tt => teach(tt, want) },
      ...(isAdult(a) && a.promesas.length < 2 && !a.promesas.some(p => p.to === b.id) ? [{ key: 'en:manana', label: 'Mañana, si querés', w: 1, g: 'saber' as Group, run: (tt: Ctx) => promiseTeach(tt, want) }] : []),
      { key: 'en:no', label: 'Ahora no tengo tiempo', w: 1, g: 'saber', run: tt => tt.say('Bueno, otro día.') },
    ]);
  });
  // algo de comer
  const food = foodOf(a);
  if (food && !t.woke && b.needs.hambre > 0.55 && !foodOf(b) && (close || y < 12) && !t.seen('pm:comida') && !t.seen('convido')) asks.push(() => {
    t.mark('pm:comida');
    t.say(y < 12 ? 'Tengo hambre… ¿tenés algo?' : pick(['¿No tendrás algo para comer? No comí nada.', 'Perdoná que te pida… ¿tenés algo de comer?'], s.day, b.id));
    t.ask('', [
      { key: 'cm:si', label: `Tomá, ${foodName(food)}`, w: 1, g: 'dar', run: tt => { add(a.inv, food, -1); add(b.inv, food, 1); eat(b, food); nudge(b, a.id, { aff: 0.09, debt: 2 }); remember(b, s.tick, `${a.name} me convidó ${foodName(food)} cuando tenía hambre`, 0.45, a.id); tt.say('¡Gracias! Me salvaste.'); } },
      { key: 'cm:no', label: 'No me sobra nada', w: 1, g: 'dar', run: tt => { nudge(b, a.id, { aff: -0.01 }); tt.say('Bueno… no importa.'); } },
    ]);
  });
  // unas monedas
  if (isAdult(b) && !late && b.coins < 4 && a.coins >= 15 && close && !owed(s, a, b) && !paidLately(s, a, b) && !t.seen('pm:monedas') && !t.seen('monedas')) asks.push(() => {
    t.mark('pm:monedas');
    t.say(pick(['Che… ¿no me prestarías unas monedas? Te las devuelvo, te juro.', 'Me da vergüenza pedirte… ¿me prestás unas monedas?'], s.day, b.id));
    t.ask('', [
      { key: 'mn:si', label: 'Tomá cinco', w: 1, g: 'dar', run: tt => { a.coins -= 5; b.coins += 5; nudge(b, a.id, { aff: 0.06, debt: 5 }); nudge(a, b.id, { debt: -5 }); remember(b, s.tick, `${a.name} me prestó 5 monedas`, 0.45, a.id); tt.say('¡Gracias! Apenas pueda te las devuelvo.'); } },
      { key: 'mn:no', label: 'No puedo, perdoname', w: 1, g: 'dar', run: tt => tt.say('No, está bien. Entiendo.') },
    ]);
  });
  // trabajo en lo tuyo
  const shop = s.structs.find(x => x.built && x.owner === a.id && BUILD[x.kind].produce && !BUILD[x.kind].public && x.workers.length < 3);
  if (shop && !late && isAdult(b) && !b.job && b.coins < 10 && !t.seen('pm:trabajo')) asks.push(() => {
    t.mark('pm:trabajo');
    t.say(`¿No necesitás a alguien en ${la(shop.kind)}? Ando sin trabajo.`);
    t.ask('', [
      { key: 'tr:si', label: 'Sí, empezá mañana', w: 1, g: 'trabajo', run: tt => {
        b.job = { at: shop.id, wage: 3 }; shop.workers.push(b.id); b.seen.add(shop.id); nudge(b, a.id, { aff: 0.12, trust: 0.06, debt: 4 });
        s.log(`${a.name} emplea a ${b.name} (${BUILD[shop.kind].label.toLowerCase()})`, 'good'); tt.say('¡Gracias! No te vas a arrepentir.');
      } },
      { key: 'tr:no', label: 'Por ahora no', w: 1, g: 'trabajo', run: tt => tt.say('Bueno. Si necesitás, avisame.') },
    ]);
  });
  // el velorio, la boda: si vas
  const g = s.gatherings.find(x => !x.done && s.tick < x.end && x.start - s.tick < TPD && x.expect.has(b.id) && !x.who.includes(a.id) && !a.duties.some(d => d.kind === 'reunion' && d.ref === x.id)
    && (x.expect.has(a.id) || (x.kind === 'velorio' ? !!nw.knows(s, a, 'muerte', x.who[0], 3) : !!nw.knows(s, a, 'pareja', x.who[0], 30))));
  if (g && isAdult(b) && !t.seen(`reunion:${g.id}`) && !t.seen(`juntos:${g.id}`)) asks.push(() => {
    t.mark(`reunion:${g.id}`);
    t.say(g.kind === 'velorio' ? `¿Vas a ir al velorio de ${g.names[0]}?` : `¿Vas a la boda de ${g.names[0]} y ${g.names[1]}?`);
    t.ask('', [
      { key: `juntos:${g.id}`, label: 'Sí. ¿Vamos juntos?', w: 1, g: 'mundo', run: tt => {
        const hrs = Math.max(1, (g.end - s.tick) / 4);
        ev.addDuty(s, b, 'reunion', g.who[0], g.id, g.x, g.z, hrs, 1.25); ev.addDuty(s, a, 'reunion', g.who[0], g.id, g.x, g.z, hrs, 1.25);
        nudge(b, a.id, { aff: 0.04 }); tt.say('Dale. Paso a buscarte.');
      } },
      { key: 'rn:no', label: 'No creo que pueda', w: 1, g: 'mundo', run: tt => tt.say(g.kind === 'velorio' ? 'Bueno… yo voy a ir.' : '¡Te la vas a perder!') },
    ]);
  });
  // cómo te fue a vos
  if (H >= 17 && close && !t.seen('pm:tudia')) asks.push(() => {
    t.mark('pm:tudia');
    t.say(pick(['¿Y a vos cómo te fue hoy?', '¿Y vos qué hiciste hoy?'], s.day, b.id));
    const ans: Topic[] = [];
    const done = a.agendaDay === s.day ? a.agenda.filter(x => x.done).sort((p, q) => (q.to - q.from) - (p.to - p.from))[0] : undefined;
    if (done) ans.push({ key: 'td:dia', label: toYou(`${didLine(done, H)}.`, b), w: 1, g: 'vos', run: tt => tt.say(pick(['¿Y? ¿Rindió?', 'Mirá vos. Bien.', 'Qué cansador.'], s.tick, b.id)) });
    const m = fresh(s, a, 16).filter(x => x.weight >= 0.4 && x.other !== b.id && !HEARSAY.test(x.text) && !MONEY.test(x.text) && x.text.length <= 72).sort((p, q) => q.weight - p.weight)[0];
    if (m && !t.seen(`mio:${m.t}`)) ans.push({ key: 'td:mio', label: `${cap(toYou(m.text, b))}.`, w: 1, g: 'vos', run: tt => { tt.mark(`mio:${m.t}`); if (m.other) tt.mark(`said:${m.other}`); reactToStory(tt, m.text); } });
    ans.push({ key: 'td:nada', label: 'Nada especial', w: 1, g: 'vos', run: tt => tt.say(pick(['Bueno, mejor así.', 'A veces está bueno que no pase nada.'], s.tick, b.id)) });
    t.ask('', ans);
  });
  // cómo está tu hijo (no el de los dos, ni uno del que recién hablaron)
  const kid = a.children.map(id => s.byId(id)).find((k): k is Agent => !!k && k.alive && ageYears(k) < 14 && k.id !== b.id && !kinish(b, k) && !t.seen(`hijo:${k.id}`));
  if (kid && close && peekOp(b, kid.id).known > 0.1 && !t.seen(`pm:hijo:${kid.id}`)) asks.push(() => {
    t.mark(`pm:hijo:${kid.id}`);
    t.say(peekOp(b, kid.id).known < 0.35 ? `¿Cómo está ${kid.name}? Hace mucho que no ${lo(kid)} veo.` : pick([`¿Y ${kid.name}? ¿Cómo anda?`, `¿Y ${kid.name}? ¿Qué anda haciendo?`], s.day, b.id));
    const st = stepOf(kid), w = hurt(kid), ans: Topic[] = [];
    if (w) ans.push({ key: 'hj:herida', label: w.kind === 'fiebre' ? `Con fiebre. Me tiene preocupad${o_(a)}.` : `Se lastimó ${partName(w.part)}.`, w: 1, g: 'familia', run: tt => tt.say(pick(['¡Uy! Que se mejore pronto.', 'Pobre. Si necesitan algo, avisen.'], s.tick, b.id)) });
    ans.push({ key: 'hj:bien', label: ageYears(kid) < 3 ? babyStage(s, kid) : st && !asleep(kid) ? `Bien. ${cap(toYou(doing3(seenLabel(s, kid)), b))}.` : 'Bien, creciendo.', w: 1, g: 'familia', run: tt => tt.say(pick(['¡Mandale un beso!', '¡Qué rápido crecen!'], s.tick, b.id)) });
    t.ask('', ans);
  });
  if (!asks.length) return false;
  asks[seedOf(s.tick, a.id, b.id) % Math.min(asks.length, 2)]();
  return true;
}
/** ¿Le devolvió monedas hace poco? Entonces no vuelve a pedir enseguida. */
function paidLately(s: Sim, a: Agent, b: Agent): boolean {
  for (const [k, t] of paid) if (k.startsWith(`${a.id}>${b.id}:`) && s.tick - t < 6 * TPD) return true;
  return false;
}
/** Le prometés enseñarle mañana: queda anotado, y si no vas, se acuerda. */
function promiseTeach(t: Ctx, k: Know) {
  const { s, a, b } = t;
  const lbl = KNOW[k].label.toLowerCase();
  const day0 = s.tick - (s.tick % TPD), from = day0 + TPD + 8 * 4, until = from + TPD + 8 * 4;
  a.promesas.push({ kind: 'ensenar', to: b.id, ref: 0, what: lbl, what2: lbl, from, until, made: s.tick });
  s.counters.promised++;
  ev.addDuty(s, a, 'ensenar', b.id, 0, b.x, b.z, (until - s.tick) / 4, 1);
  remember(b, s.tick, `${a.name} me prometió enseñarme ${lbl}`, 0.45, a.id);
  nudge(b, a.id, { aff: 0.04 });
  t.say(pick(['¡Gracias! Te tomo la palabra.', 'Mirá que te espero, eh.'], s.tick, b.id));
}

// ===================================================================== todo junto
const GENS: ((t: Ctx) => Topic[])[] = [gHerida, gAnimo, gComo, gSuyas, gSuDia, gFamilia, gSuenos, gMundo, gContar, gNuevas, gChisme, gLoMio, gPedir, gDar, gAmor, gPelea, gChicos, gViejos];
/** Todo lo que se podría decir ahora (sin ordenar). */
export function topicsFor(t: Ctx): Topic[] {
  const out: Topic[] = [];
  for (const g of GENS) for (const x of g(t)) out.push(x);
  if (t.s.gov.electionOpen && t.s.gov.candidates.includes(t.a.id) && isAdult(t.b) && !t.seen('votame'))
    out.push({ key: 'votame', label: 'Votame', say: pick(['Votame, que no te vas a arrepentir.', 'Contá conmigo si me votás.'], t.s.day, t.a.id), w: 0.6, g: 'trabajo', run: tt => {
      const before = tt.b.votedFor;
      soc.campaign(tt.s, tt.a, tt.b);
      tt.say(before ? 'Yo ya voté.' : tt.b.votedFor === tt.a.id ? 'Tenés mi voto.' : 'Lo voy a pensar.');
    } });
  return out;
}

/** Cómo te vas: depende de la hora, de lo que está haciendo y de quién es. */
export function leave(t: Ctx): Topic {
  const { s, a, b } = t;
  const H = hourOf(s.tick), y = ageYears(b);
  const label = asleep(b) && !t.woke ? `Dejar${lo(b)} dormir` : y < 3 ? 'Seguir' : t.afraid() ? 'Irte'
    : working(b) ? pick(['Te dejo trabajar', 'Bueno, no te interrumpo más'], s.day, b.id)
      : H >= 21 || H < 5 ? 'Buenas noches' : a.partner === b.id ? 'Nos vemos después' : y < 12 ? 'Chau' : pick(['Chau', 'Nos vemos', 'Bueno, me voy'], s.day, a.id, b.id);
  return { key: 'chau', label, say: asleep(b) && !t.woke || y < 3 || t.afraid() ? '' : undefined, w: -1, g: 'chau', run: tt => {
    if (!(asleep(b) && !tt.woke) && y >= 3) {
      const r = tt.hostile() ? '…' : y < 10 ? '¡Chau!' : H >= 21 || H < 5 ? pick(['Buenas noches. Que descanses.', 'Hasta mañana.'], s.tick, b.id)
        : working(b) ? pick(['Dale, nos vemos.', 'Andá tranquil' + o_(a) + '.'], s.tick, b.id) : pick(['Nos vemos.', 'Chau, cuidate.', 'Hasta luego.'], s.tick, b.id);
      tt.say(r);
    }
    tt.end();
  } };
}

// ===================================================================== el saludo (lo primero que dice él)
/** Lo primero que te dice: depende de lo que le pasó hoy y de lo que hay entre ustedes. */
export function opener(t: Ctx): void {
  const { s, a, b } = t;
  const y = ageYears(b), o = peekOp(b, a.id), who = t.callYou();
  if (y < 3) { t.nar(t.kin() ? `${b.name} te mira, te reconoce y se ríe con todo el cuerpo.` : `${b.name} te mira con ojos enormes.`); return; }
  if (t.afraid()) { t.say('N-no te acerqués…'); return; }
  if (t.hostile()) { t.say(pick(['¿Qué querés vos?', '¿Y ahora qué?', 'No tengo nada que hablar con vos.'], s.day, b.id)); return; }
  // 1) lo urgente: su casa en llamas, su hijo que no aparece
  const fire = s.fires.find(f => !f.done && f.owner === b.id && f.noticed.has(b.id));
  if (fire) { t.say(`¡${a.name}! ¡Se quema mi casa! ¡Ayudame!`); t.ask('¿Venís?', [
    { key: 'fuego:si', label: '¡Vamos!', w: 1, g: 'mundo', run: tt => { ev.addDuty(s, a, 'apagar', fire.owner, fire.id, fire.x, fire.z, 12, 2.95); tt.nar('Corré al pozo por un balde.'); tt.end(); } },
    { key: 'fuego:no', label: 'No puedo', w: 1, g: 'mundo', run: tt => { nudge(b, a.id, { aff: -0.15, trust: -0.1 }); remember(b, s.tick, `${a.name} no me quiso ayudar con el incendio`, 0.6, a.id); tt.say('¡¿Cómo que no?!'); tt.end(); } },
  ]); return; }
  const lostKid = s.lost.find(L => { const k = s.byId(L.id); return !!k && k.lost && !L.returning && b.children.includes(k.id) && !!nw.knows(s, b, 'perdido', k.id, 4); });
  if (lostKid) {
    const k = s.byId(lostKid.id)!;
    t.say(`¡${k.name} no aparece! ¿${cap(lo(k))} viste?`);
    t.ask('', [
      { key: 'lost:no', label: `No… ¿desde cuándo?`, w: 1, g: 'mundo', run: tt => tt.say(`Desde ${when(s, lostKid.t)}. Ya ${lo(k)} busqué por todos lados.`) },
      { key: 'lost:si', label: `Te ayudo a buscar${lo(k)}`, w: 1, g: 'mundo', run: tt => {
        const home = s.structById(lostKid.home);
        ev.addDuty(s, a, 'buscar', k.id, 0, home?.x ?? b.x, home?.z ?? b.z, 30, 2.2, 0, s.rng.range(0, Math.PI * 2));
        nudge(b, a.id, { aff: 0.12, trust: 0.08 }); remember(b, s.tick, `${a.name} salió a ayudarme a buscar a ${k.name}`, 0.6, a.id);
        tt.say('¡Gracias! Yo voy por la playa; vos, por el bosque.'); tt.end();
      } },
    ]);
    return;
  }
  // 2) el duelo
  const griefK = b.emo.pena > 0.45 && /^murió /.test(b.emo.why.pena ?? '') ? b.emo.about.pena : 0;
  if (griefK && y >= 6) {
    const dead = s.byId(griefK);
    const n = dead ? nw.knows(s, b, 'muerte', dead.id, 25) : null;
    t.say(`Hola, ${who}…`);
    if (dead && n && !a.heard.has(n.id)) { nw.learn(s, a, n, b.id); t.say(`¿No te enteraste? Murió ${mio(b, dead)}.`); t.mark(`n:${n.id}`); t.then(hug(t)); }
    return;
  }
  const H = hourOf(s.tick);
  const lines: string[] = [];
  // 3) lo que nota en vos
  const w = hurt(a);
  if (w && w.severity > 0.25 && (t.close() || o.aff > 0.3) && y >= 5 && !t.seen('tuherida')) {
    t.mark('tuherida');
    t.say(w.kind === 'fiebre' ? `¡${a.name}! Estás pálid${o_(a)}. ¿Tenés fiebre?` : `¡¿Qué te pasó en ${partName(w.part)}?!`);
    const m = [...a.mem].reverse().find(x => x.t >= (w.day - 1) * TPD && /^(Me (lastimé|quemé|corté|caí|torcí|golpeé)|Caí enfermo|\S+ me (fracturó|dejó|pegó))/.test(x.text));
    const ans: Topic[] = [{ key: 'th:nada', label: 'Nada, no es nada', w: 1, g: 'vos', run: tt => tt.say(t.kin() ? 'Mirá que te conozco… Cuidate.' : 'Bueno… cuidate.') }];
    if (m) ans.unshift({ key: 'th:cuento', label: `${cap(toYou(m.text, b))}.`, w: 1, g: 'vos', run: tt => { tt.say(pick(['¡Uh! Tené cuidado.', '¡Pobre! ¿Te duele mucho?'], s.tick, b.id)); offerCure(tt, w); } });
    t.ask('', ans);
    return;
  }
  // 4) lo que te agradece
  const thanks = b.mem.slice().reverse().find(m => m.other === a.id && s.tick - m.t < 2 * TPD && s.tick - m.t > 2 && m.weight >= 0.4
    && /(me ayudó|me regaló|me dio|me convidó|me prestó|me escuchó|me curó|me salvó|me encontró|vino a (ayudarme|verme|darme)|cumplió|me consiguió|me enseñó|me trajo|me defendió)/.test(m.text)
    && !/agradec/.test(m.text));
  if (thanks && !t.seen(`gracias:${thanks.t}`) && y >= 5) {
    t.mark(`gracias:${thanks.t}`); t.mark('emo:gratitud');
    if (b.emo.about.alegria === a.id) t.mark('emo:alegria');
    lines.push(`¡${cap(t.callYou())}! ${cap(when(s, thanks.t))} ${lowS(s, toYou(thanks.text, a))}… Gracias de nuevo.`);
  }
  // 5) lo que quedaron en hacer
  const due = a.promesas.find(p => p.to === b.id && s.tick >= p.from - 16 && s.tick <= p.until);
  if (due && !lines.length) {
    const site = due.kind === 'ayudar' ? s.structById(due.ref) : undefined;
    t.say(due.kind === 'ayudar' ? `¿Y? ¿Venís a ayudarme con ${due.what2} como quedamos?` : due.kind === 'ensenar' ? `¿Hoy me enseñás ${due.what2}, como quedamos?` : `¡Viniste! Gracias por venir a verme.`);
    if (due.kind === 'acompanar') { cs.keepPromise(s, a, 'acompanar', b.id); return; }
    const ans: Topic[] = [];
    if (due.kind === 'ayudar' && site) { const h = helpNow(t, site); if (h) ans.push({ ...h, key: 'prom:si', label: 'Sí, vamos' }); }
    if (due.kind === 'ensenar') ans.push({ key: 'prom:si', label: 'Sí, vení', w: 1, g: 'saber', run: tt => { teach(tt); cs.keepPromise(s, a, 'ensenar', b.id); } });
    ans.push({ key: 'prom:no', label: 'Hoy no puedo, perdoname', w: 1, g: 'pelea', run: tt => { nudge(b, a.id, { trust: -0.06 }); tt.say(pick(['Bueno… otra vez será.', 'Ah. Bueno.'], s.tick, b.id)); } });
    t.ask('', ans);
    return;
  }
  const promised = b.promesas.find(p => p.to === a.id && p.until > s.tick);
  if (promised && !lines.length) lines.push(promised.from > s.tick + 8 ? `Mañana paso a ${promised.kind === 'ayudar' ? `ayudarte con ${promised.what === 'su casa' ? 'tu casa' : promised.what}` : promised.kind === 'ensenar' ? `enseñarte ${promised.what}` : 'verte'}, eh.` : '¡Ya voy, ya voy! No me olvidé.');
  // 6) una noticia fresca que te toca
  if (!lines.length && y >= 6) {
    let best: News | null = null, bs = 0;
    for (const id of b.heard.keys()) {
      if (a.heard.has(id)) continue;
      const n = s.newsById.get(id);
      if (!n || s.tick - n.t > 2 * TPD || n.kind === 'robo' && n.who === b.id) continue;
      const x = s.byId(n.who);
      const r = (x && kinish(a, x) ? 1.2 : 0) + (n.ids.some(i => kinish(a, s.byId(i) ?? a)) ? 0.8 : 0) + n.w * 0.6;
      if (r > bs) { bs = r; best = n; }
    }
    if (best && bs > 0.85) {
      const n = best, x = s.byId(n.who);
      t.say(`${greetBy(t, H)} ¿Supiste lo de ${x?.id === a.id ? 'vos' : x?.name ?? 'anoche'}?`);
      t.ask('', [
        { key: 'nov:no', label: 'No, ¿qué pasó?', w: 1, g: 'noticia', run: tt => { nw.learn(s, a, n, b.id); tt.say(`${cap(toYou(n.text, a))}.`); tt.mark(`n:${n.id}`); } },
        { key: 'nov:ya', label: 'Algo escuché', w: 1, g: 'noticia', run: tt => { nw.learn(s, a, n, b.id); tt.say(`${cap(toYou(n.text, a))}. Qué cosa, ¿no?`); tt.mark(`n:${n.id}`); } },
      ]);
      return;
    }
  }
  // 7) le gustás (y se le nota)
  const crush = !b.partner && !a.partner && isAdult(a) && isAdult(b) && a.sex !== b.sex && o.aff > 0.55 && !t.kin();
  if (crush && seedOf(s.day, b.id, a.id) % 2 === 0) t.nar(`${b.name} se pone colorad${o_(b)} al verte.`);
  // 8) le debés plata, o te debe
  const debt = owed(s, b, a);
  if (debt && !lines.length && seedOf(s.day, b.id) % 3 === 0 && y >= 12) lines.push(`Che, ¿te acordás de las ${debt.n} monedas?`);
  const myDebt = owed(s, a, b);
  if (myDebt && !lines.length && seedOf(s.day, b.id, 'd') % 3 === 0) lines.push('Ya sé, ya sé: te debo las monedas. Dame unos días.');
  // 9) te pide algo: votos, una mano, comida
  if (!lines.length && s.gov.electionOpen && s.gov.candidates.includes(b.id) && isAdult(a) && !a.votedFor && !t.seen('mevotas')) {
    t.mark('mevotas');
    t.say(`${greetBy(t, H)} ¿Me vas a votar, no?`);
    t.ask('', [
      { key: 'voto:si', label: 'Sí, contá conmigo', w: 1, g: 'mundo', run: tt => { nudge(a, b.id, { aff: 0.15, trust: 0.08 }); nudge(b, a.id, { aff: 0.06 }); remember(a, s.tick, `Le prometí mi voto a ${b.name}`, 0.35, b.id); tt.say('¡Sabía! No te vas a arrepentir.'); } },
      { key: 'voto:nose', label: 'Todavía no sé', w: 1, g: 'mundo', run: tt => tt.say('Pensalo. Yo voy a hacer las cosas bien.') },
      { key: 'voto:no', label: 'No, perdoname', w: 1, g: 'mundo', run: tt => { nudge(b, a.id, { aff: -0.06 }); tt.say('Bueno… es tu voto.'); } },
    ]);
    return;
  }
  const st = stepOf(b);
  const site = st && (st.op === 'obrar' || st.op === 'entregar') ? s.structById(st.a1) : undefined;
  if (!lines.length && site && !site.built && site.owner === b.id && !working(a) && (o.aff > 0.25 || t.kin()) && ageYears(a) >= 12 && seedOf(s.day, a.id, b.id) % 2 === 0) {
    const h = helpNow(t, site);
    if (h) { t.say(`${greetBy(t, H)} ¿Me das una mano con esto?`); t.ask('', [{ ...h, key: 'mano:si', label: 'Dale' }, { key: 'mano:no', label: 'Ahora no puedo', w: 1, g: 'trabajo', run: tt => tt.say('Bueno, no pasa nada.') }]); return; }
  }
  const myFood = foodOf(a);
  if (!lines.length && b.needs.hambre > 0.78 && myFood && (t.close() || o.aff > 0.3) && y >= 4) {
    t.say(y < 12 ? 'Tengo mucha hambre… ¿tenés algo?' : '¿No tenés algo para comer? No comí nada en todo el día.');
    t.ask('', [
      { key: 'ham:si', label: `Tomá, ${foodName(myFood)}`, w: 1, g: 'dar', run: tt => { add(a.inv, myFood, -1); add(b.inv, myFood, 1); eat(b, myFood); nudge(b, a.id, { aff: 0.09, debt: 2 }); remember(b, s.tick, `${a.name} me convidó ${foodName(myFood)} cuando tenía hambre`, 0.45, a.id); tt.say('¡Gracias! Me salvaste.'); } },
      { key: 'ham:no', label: 'No tengo, perdoná', w: 1, g: 'dar', run: tt => tt.say('Bueno… no importa.') },
    ]);
    return;
  }
  // 10) la pareja que vuelve tarde
  if (!lines.length && b.partner === a.id && H >= 22 && b.home && a.home === b.home && seedOf(s.day, b.id) % 2 === 0) {
    t.say(`¿Dónde estabas, ${who}? Te estaba esperando.`);
    const day = a.agendaDay === s.day ? a.agenda.filter(x => x.done).sort((p, q) => q.to - p.to)[0] : undefined;
    t.ask('', [
      ...(day ? [{ key: 'tarde:dia', label: toYou(`Estuve ${myGerund(clean(day.what))}.`, b), w: 1, g: 'vos' as Group, run: (tt: Ctx) => tt.say(pick(['Bueno. Vení a acostarte.', 'Ah… bueno. Hay sopa.'], s.tick, b.id)) }] : []),
      { key: 'tarde:ahi', label: 'Por ahí', w: 1, g: 'vos', run: tt => { nudge(b, a.id, { trust: -0.03 }); tt.say('"Por ahí"… Ajá.'); } },
      { key: 'tarde:perdon', label: 'Perdoname, se me hizo tarde', w: 1, g: 'vos', run: tt => tt.say('Está bien. Vení a acostarte.') },
    ]);
    return;
  }
  // 11) el saludo de siempre, según quién sos para él y la hora
  let hi: string;
  const mood = b.emo;
  if (y < 10) hi = b.parents.includes(a.id) ? `¡${cap(who)}! ¿Jugamos?` : o.known > 0.2 ? `¡Hola, ${a.name}!` : '¿Vos quién sos?';
  else if (mood.pena > 0.45) hi = `Hola, ${who}…`;
  else if (b.partner === a.id) hi = pick([`¿Qué pasa, ${who}?`, `Hola, ${who}.`, `¿Todo bien, ${who}?`], s.day, b.id);
  else if (b.parents.includes(a.id)) hi = pick([`¡Hola, ${who}!`, `¿Qué hacés, ${who}?`], s.day, b.id);
  else if (b.children.includes(a.id)) hi = pick([`Hola, ${who}. ¿Comiste algo?`, `¿Cómo estás, ${who}?`], s.day, b.id);
  else if (o.aff > 0.45) hi = pick([`¡Eh, ${a.name}! ¿Cómo andás?`, `¡${a.name}! Justo pensaba en vos.`, `¡Qué decís, ${a.name}!`], s.day, b.id);
  else if (o.known > 0.25) hi = `${greetBy(t, H)}`;
  else hi = `${greet(s)}. No nos conocemos mucho, ¿no? Soy ${b.name}${b.role !== 'plebeyo' ? `, ${b.role}` : ''}.`;
  if (s.weather.rain > 0.5 && y >= 10 && !/conocemos/.test(hi)) hi += ' ¡Qué lluvia!';
  if (lines.length) t.say(lines.join(' '));
  else t.say(hi);
  if (working(b) && st) t.nar(`${b.name} no deja de ${clean(st.label).replace(/^ir a /, '')}.`);
  else if (b.needs.sueno > 0.8) t.nar(`${b.name} bosteza.`);
}
/** "Buen día, Kael." / "Buenas, Kael." */
function greetBy(t: Ctx, H: number): string {
  const { s, a, b } = t;
  return pick([`${greet(s)}, ${a.name}.`, `Buenas, ${a.name}.`, `Hola, ${a.name}.`], s.day, b.id, Math.floor(H / 6));
}
export { FOOD };
