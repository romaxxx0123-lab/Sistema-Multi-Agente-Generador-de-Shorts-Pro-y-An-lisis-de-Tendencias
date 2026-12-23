// El NPC: un mini-agente con cuerpo, necesidades, memoria, vínculos y planes.
import { RNG, clamp, DAYS_PER_YEAR, TICKS_PER_DAY, lerp } from './core';
import { Inv, Item, Know, Skill, SKILL_LIST, add, ITEMS } from './economy';
import type { Design } from './design';

export type Part = 'cabeza' | 'torso' | 'espalda' | 'brazo izq' | 'brazo der' | 'codo izq' | 'codo der' | 'mano der' | 'pierna izq' | 'pierna der';
export const PARTS: Part[] = ['cabeza', 'torso', 'espalda', 'brazo izq', 'brazo der', 'codo izq', 'codo der', 'mano der', 'pierna izq', 'pierna der'];

export type InjKind = 'golpe' | 'corte' | 'fractura' | 'fiebre' | 'quemadura';
export interface Injury {
  kind: InjKind; part: Part; severity: number; day: number; byId: number; treated: boolean;
}
/** Cómo se nombra cada parte en una frase: "la pierna izquierda", "el codo derecho". */
export const PART_NAME: Record<Part, { n: string; f: boolean }> = {
  'cabeza': { n: 'la cabeza', f: true }, 'torso': { n: 'el torso', f: false }, 'espalda': { n: 'la espalda', f: true },
  'brazo izq': { n: 'el brazo izquierdo', f: false }, 'brazo der': { n: 'el brazo derecho', f: false },
  'codo izq': { n: 'el codo izquierdo', f: false }, 'codo der': { n: 'el codo derecho', f: false },
  'mano der': { n: 'la mano derecha', f: true }, 'pierna izq': { n: 'la pierna izquierda', f: true }, 'pierna der': { n: 'la pierna derecha', f: true },
};
export const partName = (p: Part) => PART_NAME[p].n;
/** "de la pierna", "del codo". */
export const dePart = (p: Part) => (PART_NAME[p].n.startsWith('el ') ? `del ${PART_NAME[p].n.slice(3)}` : `de ${PART_NAME[p].n}`);
/** "la parte lastimada": concuerda con la parte. */
export const partHurt = (p: Part, m: string, f: string) => `${PART_NAME[p].n} ${PART_NAME[p].f ? f : m}`;
const INJ_ART: Record<InjKind, string> = { golpe: 'el golpe', corte: 'el corte', fractura: 'la fractura', fiebre: 'la fiebre', quemadura: 'la quemadura' };
export const injName = (k: InjKind) => INJ_ART[k];
export const INJ_LABEL: Record<InjKind, string> = {
  golpe: 'Golpe', corte: 'Corte', fractura: 'Fractura', fiebre: 'Fiebre', quemadura: 'Quemadura',
};

export interface Traits {
  industria: number; ambicion: number; empatia: number; agresion: number; curiosidad: number; codicia: number; valor: number;
}
export interface Needs {
  hambre: number; sed: number; sueno: number; dolor: number; social: number; miedo: number; riqueza: number;
}
export interface Opinion { aff: number; trust: number; fear: number; debt: number; known: number; }
export interface Memory { t: number; text: string; weight: number; other: number; secret: boolean; }

export type Role = 'plebeyo' | 'leñador' | 'cantero' | 'artesano' | 'granjero' | 'panadero' | 'boticario' | 'mercader' | 'guardia' | 'presidente';

// --- Plan deliberativo: metas, pasos primitivos y compromiso ---
export type OpId =
  | 'ir' | 'irAg' | 'irRec' | 'beber' | 'comer' | 'forrajear' | 'talar' | 'minar' | 'hierba'
  | 'fabricar' | 'entregar' | 'obrar' | 'fundar' | 'comprar' | 'vender' | 'abastecer'
  | 'turno' | 'dormir' | 'hablar' | 'ensenar' | 'cortejar' | 'engendrar' | 'contratar'
  | 'empleo' | 'usar' | 'favor' | 'golpear' | 'robar' | 'votar' | 'campana' | 'gobernar'
  | 'patrullar' | 'huir' | 'vagar' | 'esperar' | 'guardar' | 'retirar' | 'soltar' | 'cavar' | 'excavar' | 'ocupar' | 'reformar' | 'estudiar' | 'alimentar' | 'encargar' | 'recoger' | 'etapa'
  | 'cargar' | 'acoger' | 'atender' | 'avisar' | 'rastrear' | 'reunir' | 'devolver' | 'reclamar' | 'rebuscar' | 'reunirse' | 'visitar' | 'tumba'
  | 'balde' | 'tirar' | 'regalar' | 'disculparse' | 'jugar' | 'pasatiempo' | 'cenar' | 'explorar' | 'atizar' | 'fogon' | 'pescar'
  | 'hacerBote' | 'arreglarBote' | 'zarpar' | 'remar' | 'pescarMar' | 'amarrar' | 'nadar';

export interface Step { op: OpId; a1: number; a2: number; s1: string; x: number; z: number; label: string; }
export interface Plan { goal: string; steps: Step[]; i: number; urg: number; duty?: Duty; mine?: boolean; out?: boolean; }   // mine: lo eligió quien vive su vida; out: sale igual con la tormenta
/** Lo que le toca hacer por otro: buscar a un chico perdido, cargar a un náufrago, atender a un convaleciente,
 *  devolver una bolsa, ir a un velorio o a una boda, visitar a un enfermo, llevarle flores a un muerto. */
export type DutyKind = 'buscar' | 'llevar' | 'socorro' | 'avisar' | 'atender' | 'devolver' | 'bolsa' | 'reclamar' | 'reunion' | 'visita' | 'tumba' | 'apagar' | 'agradecer'
  | 'disculpa' | 'ayudar' | 'ensenar' | 'acompanar' | 'cuna';
export interface Duty {
  kind: DutyKind;
  who: number;      // por quién (el chico, el náufrago, el huésped, el dueño de la bolsa, el enfermo, el muerto)
  ref: number;      // de qué (la bolsa, la reunión, la tumba…)
  x: number; z: number;
  since: number; until: number;
  urg: number;      // cuánto le importa
  stage: number;    // por dónde va (en la búsqueda: cuántas vueltas dio)
  ang: number;      // hacia dónde busca
  tries: number;    // cuántas veces le salió mal: a la cuarta, se rinde
}
// --- La mente reflexiva: ánimo, sueños, plan del día y lo que cree (ver cognition.ts) ---
export type EmoKind = 'alegria' | 'pena' | 'enojo' | 'inquietud' | 'culpa' | 'verguenza' | 'orgullo' | 'envidia' | 'gratitud' | 'esperanza';
export const EMO_KINDS: EmoKind[] = ['alegria', 'pena', 'enojo', 'inquietud', 'culpa', 'verguenza', 'orgullo', 'envidia', 'gratitud', 'esperanza'];
export interface Emo {
  alegria: number; pena: number; enojo: number; inquietud: number;
  culpa: number;       // hizo algo que le pesa (pegó, robó, faltó, no cumplió)
  verguenza: number;   // lo vieron en falta, perdió delante de todos
  orgullo: number;     // logró algo con sus manos
  envidia: number;     // otro tiene lo que él sueña
  gratitud: number;    // alguien hizo algo por él
  esperanza: number;   // le falta poco para lo que quiere
  why: Partial<Record<EmoKind, string>>;      // por qué está así (lo último que más lo movió)
  about: Partial<Record<EmoKind, number>>;    // con quién tiene que ver
  at: Partial<Record<EmoKind, number>>;       // cuándo pasó eso (para decir "ayer", "el otro día")
}
/** Lo que prometió: ayudar con una obra, enseñar algo, pasar a ver a alguien. */
export interface Promesa {
  kind: 'ayudar' | 'ensenar' | 'acompanar'; to: number; ref: number;
  what: string; what2: string;     // de qué se trata, dicho por quien promete ("su casa") y por quien espera ("mi casa")
  from: number; until: number; made: number;
}
/** Algo que hizo y le pesa, con quién: de ahí puede salir el pedir perdón. */
export interface Falta { to: number; why: string; t: number; w: number; asked: number; }   // why: "haberle pegado" (por qué pedir perdón)
/** Un pensamiento, en primera persona. */
export interface Thought { t: number; text: string; }
/** Un hecho de su vida, para su biografía: a qué edad, qué pasó, cuánto lo marcó. */
export interface LifeEvent { t: number; age: number; text: string; w: number; kind: string; kind2?: string; }
/** Un lugar que significa algo para él: lo lindo y lo feo que pasó ahí, y su lugar de los ratos libres. */
export interface Place { x: number; z: number; why: string; feel: number; t: number; seen: number; mine: boolean; }
/** Lo que le gusta hacer en sus ratos libres. */
export type Pastime = 'mar' | 'tallar' | 'cantar' | 'historias' | 'dados' | 'pasear' | 'perro' | 'pescar';
export type AspKind = 'casa' | 'mejorCasa' | 'negocio' | 'familia' | 'aprender' | 'mando' | 'fortuna' | 'letrasHijos' | 'respeto';
/** Un sueño de vida: lo orienta durante años; cumplirlo o abandonarlo lo marca. */
export interface Aspiration { kind: AspKind; label: string; target: string; since: number; }
/** Lo que piensa hacer hoy, y a qué hora. */
export interface AgendaItem { from: number; to: number; goal: string; what: string; who: number; done: boolean; ref?: number; }   // ref: el velorio o la boda
/** Una conclusión sacada de lo vivido. */
export interface Belief { kind: 'amigo' | 'desconfio' | 'debo' | 'miedo' | 'falta' | 'lejos' | 'traba'; about: number; text: string; since: number; }
/** Un viaje de días: preparar, (dejar el perro), ir, quedarse, volver y (recogerlo). */
export interface Trip {
  stage: 'prep' | 'ida' | 'alla' | 'vuelta' | 'recoger';
  x: number; z: number; place: string; what: Item | ''; stay: number; until: number; started: number;
  asked: number[]; keeper: number; withDog: boolean;
}

export interface Agent {
  id: number; name: string; house: string; sex: 'f' | 'm'; alive: boolean;
  bornTick: number; ageDays: number; maxAge: number; deathTick: number; cause: string;   // bornTick: cuándo entró en la vida de la isla (al nacer, al desembarcar o al llegar)
  x: number; z: number; y: number; rx: number; rz: number; ry: number; facing: number; moving: number;
  px: number; pz: number; py: number;   // dónde estaba al empezar el paso: para dibujarlo andando sin saltos
  trail: number[];                      // por dónde pasó en este paso (x,z,x,z…): se lo dibuja doblando las esquinas
  holdUntil: number;                    // alguien le habla o le agarra: se queda quieto hasta este paso
  pregnant: number; pregFather: number;  // embarazo: desde qué paso y de quién
  trip: Trip | null;                     // de viaje (o preparándolo)
  duties: Duty[];                        // compromisos con otros
  stranded: number;                      // náufrago tendido en la playa desde este paso
  escort: number;                        // quién lo lleva (en brazos, o de la mano)
  carrying: number;                      // a quién lleva en brazos
  afloat: number;                        // en qué bote está, en el agua (0: en tierra)
  swim: number;                          // nadando hacia la orilla (se le dio vuelta el bote): desde cuándo (0: no)
  guestOf: number;                       // convaleciente en la casa de…
  lost: number;                          // chico perdido desde este paso
  lodged: number;                        // se le quemó la casa: duerme en lo de…
  emo: Emo;                              // el ánimo, con su causa
  aspir: Aspiration[];                   // sus sueños de vida
  agenda: AgendaItem[]; agendaDay: number; reviewed: number;   // lo que piensa hacer hoy (y si ya hizo el balance)
  beliefs: Belief[]; lastReflect: number;                      // lo que concluyó de lo vivido
  achieved: string[];                    // sueños cumplidos
  dreamAt: number;                       // cuándo cumplió (o eligió) su último sueño: no se sueña algo nuevo cada semana
  heard: Map<number, number>;            // las noticias que sabe, y quién se las contó (0: lo vio o lo vivió)
  promesas: Promesa[];                   // lo que prometió
  faltas: Falta[];                       // lo que hizo y le pesa
  inner: Thought[];                      // lo último que pensó
  // --- su vida (ver life.ts)
  bio: LifeEvent[];                      // lo que le pasó, a qué edad
  base: Traits;                          // cómo nació: el carácter cambia con lo vivido, esto es el punto de partida
  places: Place[];                       // los lugares que significan algo para él
  pastime: Pastime | '';                 // lo que le gusta hacer en sus ratos libres
  idol: number; vocation: string;        // de chico: a quién admira y qué quiere ser de grande
  childFriend: number;                   // su amigo de la infancia
  lifeSat: number; lifeWhy: string;      // cómo ve su vida (0..1) y por qué
  recallAt: number; delibAt: number; delibLast: string; dinnerDay: number; wed: number;   // último recuerdo de un lugar, última duda dicha, última cena en familia, cuándo se casó
  settle: number; explored: number;   // fundadores: desde cuándo piensa en levantar su choza, y qué salió a conocer el primer día
  traits: Traits; needs: Needs; health: number;
  body: { parts: Record<Part, number>; injuries: Injury[] };
  inv: Inv; coins: number;
  skills: Record<Skill, number>;
  know: Set<Know>;
  learning: Map<Know, number>;   // lo que está aprendiendo: cuánto le falta para dominarlo (0..1)
  practice: Map<Skill, number>;  // cuándo practicó cada oficio por última vez (de ahí salen los hallazgos)
  op: Map<number, Opinion>;
  dear: number[];                         // a quiénes quiere (se anota cada día): los busca aunque haya otros más cerca
  mem: Memory[];
  partner: number; parents: number[]; children: number[];
  home: number; job: { at: number; wage: number } | null; owns: number[];
  role: Role; status: number; plot: number;
  plan: Plan | null; opTimer: number; thought: string; lastTalk: number; lastTalkWith: number; lastBaby: number;
  seen: Set<number>;            // edificios que este agente conoce (creencias, no omnisciencia)
  suspects: Map<number, number>;// a quién cree capaz de traicionarle (teoría de la mente)
  grudge: number; fame: number; replan: number;
  path: { x: number; z: number }[] | null; pi: number; ptx: number; ptz: number; stuck: number;
  blocked: Map<string, number>; fails: number; lastGoal: string;   // metas aparcadas un rato (hasta cuándo)
  tried: Map<string, number>;              // lo que no salió en tal sitio ("op:id"): no insistir hasta tal momento
  draft: Design | null;          // el diseño que tiene en mente para su próxima obra
  lastCrime: number;
  failWhy: string;
  reformGap: number;             // cuánto mejor podría ser su casa (se recalcula cada pocos días)               // último tropiezo: qué meta o paso no salió (se ve en el alma)
  tint: number; hair: number; skin: number; height: number;
  votedFor: number; crimes: number; kills: number;
}

const NAMES_F = ['Mireia', 'Alda', 'Noa', 'Tessa', 'Irune', 'Bela', 'Cora', 'Yara', 'Sela', 'Numa', 'Oria', 'Vera', 'Tilde', 'Zoa', 'Hesa', 'Marel', 'Quira', 'Ilsa', 'Dara', 'Enna'];
const NAMES_M = ['Oren', 'Tobal', 'Iker', 'Brun', 'Caleb', 'Darn', 'Eneko', 'Falk', 'Gorka', 'Haro', 'Ibon', 'Jorel', 'Kael', 'Ladis', 'Mael', 'Nilo', 'Osmo', 'Pelayo', 'Rand', 'Sendo'];
const HOUSES = ['del Valle', 'Pedrahita', 'Ferro', 'Olmedo', 'Arriaga', 'Cienfuegos', 'Barrena', 'Laguna', 'Mirabal', 'Ocaña', 'Tordesa', 'Zurbano', 'Herrán', 'Quiroga'];

let AID = 1;
export function resetIds(n = 1) { AID = n; }
export const peekIds = () => AID;

/** Nombres: primero los clásicos; si ya están en uso, se inventa uno con sílabas de la isla. */
function genName(rng: RNG, sex: 'f' | 'm'): string {
  const A = ['Al', 'Ber', 'Cal', 'Dor', 'El', 'Fer', 'Gal', 'Hel', 'Ir', 'Jul', 'Lor', 'Mar', 'Nor', 'Ol', 'Per', 'Ram', 'Sal',
    'Tor', 'Ul', 'Val', 'Zor', 'Ar', 'Bel', 'Cor', 'Dul', 'Fal', 'Gim', 'Lis', 'Mir', 'Nel', 'Or', 'Pal', 'Ros', 'Sil', 'Tal', 'Ver'];
  const B = ['', 'i', 'e', 'a', 'o', 'in', 'en', 'an', 'ar', 'el'];
  const F = ['a', 'ia', 'ena', 'ina', 'isa', 'ora', 'una', 'eta', 'ala', 'iana'];
  const M = ['o', 'io', 'en', 'an', 'el', 'ón', 'ir', 'us', 'ar', 'eo'];
  let stem = rng.pick(A) + rng.pick(B);
  const end = rng.pick(sex === 'f' ? F : M);
  if (/[aeiou]$/.test(stem) && /^[aeiouó]/.test(end)) stem = stem.slice(0, -1);
  return stem + end;
}
function uniqueName(rng: RNG, sex: 'f' | 'm', taken?: Set<string>): string {
  const pool = sex === 'f' ? NAMES_F : NAMES_M;
  for (let k = 0; k < 8; k++) { const n = rng.pick(pool); if (!taken || !taken.has(n)) return n; }
  for (let k = 0; k < 60; k++) { const n = genName(rng, sex); if (!taken || !taken.has(n)) return n; }
  return `${genName(rng, sex)} ${rng.pick(['II', 'III', 'IV'])}`;
}

export function makeAgent(rng: RNG, tick: number, x: number, z: number, y: number, parents?: [Agent, Agent], taken?: Set<string>): Agent {
  const sex: 'f' | 'm' = rng.chance(0.5) ? 'f' : 'm';
  const inherit = (k: keyof Traits) => parents
    ? clamp((parents[0].traits[k] + parents[1].traits[k]) / 2 + rng.gauss(0, 0.13), 0.02, 0.98)
    : clamp(rng.range(0.12, 0.9), 0.02, 0.98);
  const skills = {} as Record<Skill, number>;
  for (const s of SKILL_LIST) skills[s] = parents ? clamp(Math.max(parents[0].skills[s], parents[1].skills[s]) * 0.18 + rng.range(0, 0.06), 0, 1) : rng.range(0, 0.16);
  const parts = {} as Record<Part, number>;
  for (const p of PARTS) parts[p] = 1;
  const a: Agent = {
    id: AID++, name: uniqueName(rng, sex, taken),
    house: parents ? parents[1].house : rng.pick(HOUSES),
    sex, alive: true, bornTick: tick, ageDays: parents ? 0 : rng.range(17, 34) * DAYS_PER_YEAR,
    maxAge: clamp(rng.gauss(64, 9), 42, 94) * DAYS_PER_YEAR, deathTick: 0, cause: '',
    x, z, y, rx: x, rz: z, ry: y, facing: rng.range(0, 6.28), moving: 0, px: x, pz: z, py: y, trail: [], holdUntil: 0, pregnant: 0, pregFather: 0, trip: null,
    duties: [], stranded: 0, escort: 0, carrying: 0, afloat: 0, swim: 0, guestOf: 0, lost: 0, lodged: 0,
    emo: { alegria: 0, pena: 0, enojo: 0, inquietud: 0, culpa: 0, verguenza: 0, orgullo: 0, envidia: 0, gratitud: 0, esperanza: 0, why: {}, about: {}, at: {} }, aspir: [], agenda: [], agendaDay: -1, reviewed: -1,
    beliefs: [], lastReflect: tick + rng.int(0, 3 * 96), achieved: [], dreamAt: -1e9,
    heard: new Map(), promesas: [], faltas: [], inner: [], dear: [],
    bio: [], base: null as unknown as Traits, places: [], pastime: '', idol: 0, vocation: '', childFriend: 0, lifeSat: 0.5, lifeWhy: '',
    recallAt: -1e9, delibAt: -1e9, delibLast: '', dinnerDay: -1, wed: 0, settle: 0, explored: 0,
    traits: {
      industria: inherit('industria'), ambicion: inherit('ambicion'), empatia: inherit('empatia'),
      agresion: inherit('agresion'), curiosidad: inherit('curiosidad'), codicia: inherit('codicia'), valor: inherit('valor'),
    },
    needs: { hambre: rng.range(0.1, 0.4), sed: rng.range(0.1, 0.4), sueno: rng.range(0, 0.3), dolor: 0, social: rng.range(0.1, 0.5), miedo: 0, riqueza: 0.3 },
    health: 1,
    body: { parts, injuries: [] },
    inv: {}, coins: parents ? 0 : 0,
    skills, know: new Set<Know>(), learning: new Map<Know, number>(), practice: new Map<Skill, number>(),
    op: new Map(), mem: [],
    partner: 0, parents: parents ? [parents[0].id, parents[1].id] : [], children: [],
    home: 0, job: null, owns: [],
    role: 'plebeyo', status: 0, plot: 0,
    plan: null, opTimer: 0, thought: 'Mira alrededor', lastTalk: -999, lastTalkWith: 0, lastBaby: tick,
    seen: new Set<number>(), suspects: new Map<number, number>(), grudge: 0, fame: 0, replan: 0,
    path: null, pi: 0, ptx: 0, ptz: 0, stuck: 0,
    blocked: new Map<string, number>(), tried: new Map<string, number>(), fails: 0, lastGoal: '', draft: null, lastCrime: -1e9, failWhy: '', reformGap: 0,
    tint: rng.int(0, 7), hair: rng.int(0, 5), skin: rng.int(0, 4), height: rng.range(0.88, 1.12),
    votedFor: 0, crimes: 0, kills: 0,
  };
  if (!parents) { a.know.add('tala'); if (rng.chance(0.4)) a.know.add('herboristeria'); }
  a.base = { ...a.traits };
  return a;
}

export const CARRY = 30;
export const isAdult = (a: Agent) => a.ageDays >= 15 * DAYS_PER_YEAR;
export const ageYears = (a: Agent) => a.ageDays / DAYS_PER_YEAR;

/** Lo que piensa de alguien, sin anotarlo si no lo conoce (para comparar sin llenarse la cabeza de desconocidos). */
const NO_OP: Readonly<Opinion> = Object.freeze({ aff: 0, trust: 0.05, fear: 0, debt: 0, known: 0 });
export const peekOp = (a: Agent, id: number): Readonly<Opinion> => a.op.get(id) ?? NO_OP;
export function opinion(a: Agent, id: number): Opinion {
  let o = a.op.get(id);
  if (!o) { o = { aff: 0, trust: 0.05, fear: 0, debt: 0, known: 0 }; a.op.set(id, o); }
  return o;
}
export function nudge(a: Agent, id: number, d: Partial<Opinion>) {
  const o = opinion(a, id);
  if (d.aff) o.aff = clamp(o.aff + d.aff, -1, 1);
  if (d.trust) o.trust = clamp(o.trust + d.trust, -1, 1);
  if (d.fear) o.fear = clamp(o.fear + d.fear, 0, 1);
  if (d.debt) o.debt = clamp(o.debt + d.debt, -60, 60);
  o.known = Math.min(1, o.known + 0.05);
}
export function remember(a: Agent, t: number, text: string, weight: number, other = 0, secret = false) {
  a.mem.push({ t, text, weight, other, secret });
  if (a.mem.length > 46) {
    a.mem.sort((x, y) => (x.weight + x.t / 1e7) - (y.weight + y.t / 1e7));
    a.mem.splice(0, 8);
    a.mem.sort((x, y) => x.t - y.t);
  }
}

/** Sentir: lo que le pasa mueve el ánimo; queda anotado el porqué (lo último que más lo movió) y con quién. */
/** La hora del mundo, para anotar cuándo pasó lo que se siente (la pone la simulación en cada paso). */
let CLOCK = 0;
export function setClock(t: number) { CLOCK = t; }
export function feel(a: Agent, k: EmoKind, amount: number, why: string, about = 0) {
  const e = a.emo;
  e[k] = clamp(e[k] + amount, 0, 1);
  if (amount >= 0.12 || !e.why[k]) { e.why[k] = why; e.at[k] = CLOCK; if (about) e.about[k] = about; else delete e.about[k]; }
}

/** Una lesión concreta, en una parte concreta: después duele. */
export function injure(a: Agent, kind: InjKind, part: Part, severity: number, day: number, byId = 0) {
  const ex = a.body.injuries.find(i => i.part === part && i.kind === kind);
  if (ex) { ex.severity = clamp(ex.severity + severity * 0.6, 0, 1); ex.treated = false; ex.day = day; }
  else a.body.injuries.push({ kind, part, severity: clamp(severity, 0.05, 1), day, byId, treated: false });
  a.body.parts[part] = clamp(a.body.parts[part] - severity, 0, 1);
  a.health = clamp(a.health - severity * 0.22, 0, 1);
}

/** Fuerza útil de los brazos: manda la derecha (brazo, codo, mano); la izquierda ayuda. */
export const ARM_PARTS: Part[] = ['codo der', 'mano der', 'brazo der', 'codo izq', 'brazo izq'];
export function armStrength(a: Agent): number {
  const p = a.body.parts;
  return Math.min(p['brazo der'], p['codo der'], p['mano der']) * 0.7 + Math.min(p['brazo izq'], p['codo izq']) * 0.3;
}
export function worstArm(a: Agent): Part {
  return ARM_PARTS.reduce((w, p) => (a.body.parts[p] < a.body.parts[w] ? p : w), ARM_PARTS[0]);
}

export function worstInjury(a: Agent): Injury | null {
  let w: Injury | null = null;
  for (const i of a.body.injuries) if (!w || i.severity > w.severity) w = i;
  return w;
}

export function eat(a: Agent, it: Item): boolean {
  const f = ITEMS[it].food;
  if (f <= 0 || (a.inv[it] ?? 0) <= 0) return false;
  add(a.inv, it, -1);
  a.needs.hambre = clamp(a.needs.hambre - f, 0, 1);
  return true;
}

/** Ritmos del cuerpo: todo lo que pasa aunque el agente no decida nada. */
const SNACKS: Item[] = ['pan', 'pescado', 'baya', 'grano'];             // lo que se come al paso, en este orden
export function updateBody(a: Agent, tick: number, night: boolean) {
  const r = 1 / TICKS_PER_DAY;
  const young = ageYears(a) < 15 ? 1.25 : 1;
  a.needs.hambre = clamp(a.needs.hambre + r * 0.26 * young, 0, 1);
  a.needs.sed = clamp(a.needs.sed + r * 0.3, 0, 1);
  a.needs.sueno = clamp(a.needs.sueno + r * (night ? 0.55 : 0.3), 0, 1);
  a.needs.social = clamp(a.needs.social + r * 0.28, 0, 1);
  a.needs.miedo = clamp(a.needs.miedo - r * 0.5, 0, 1);

  let dolor = 0;
  for (const i of a.body.injuries) dolor += i.severity * (i.kind === 'fractura' ? 1.15 : i.kind === 'fiebre' ? 0.9 : 1);
  a.needs.dolor = clamp(dolor, 0, 1);

  // reflejo: si lleva comida y tiene hambre, come mientras camina
  if (a.needs.hambre > 0.45) {
    for (const it of SNACKS) {
      while (a.needs.hambre > 0.2 && (a.inv[it] ?? 0) > 0) eat(a, it);
    }
  }
  const starving = a.needs.hambre > 0.9 || a.needs.sed > 0.93;
  if (starving) a.health = clamp(a.health - 0.004, 0, 1);
  else if (a.needs.hambre < 0.6 && a.needs.sed < 0.6) a.health = clamp(a.health + 0.0024, 0, 1);
  if (a.needs.dolor > 0.75) a.health = clamp(a.health - 0.0012, 0, 1);
}

/** Velocidad: la edad, el dolor y las piernas mandan. */
export function speedOf(a: Agent): number {
  const legs = (a.body.parts['pierna izq'] + a.body.parts['pierna der']) / 2;
  const y = ageYears(a);
  const ageF = y < 8 ? 0.6 : y < 16 ? 0.9 : y > 62 ? lerp(0.95, 0.5, clamp((y - 62) / 25, 0, 1)) : 1;
  return 40 * ageF * (0.45 + 0.55 * legs) * (1 - a.needs.dolor * 0.35) * (1 - a.needs.sueno * 0.18) * (0.75 + 0.25 * a.health)
    * (a.carrying ? 0.55 : 1);                                           // con alguien en brazos se anda despacio
}

/** Fertilidad según la edad: plena a los veintipico, cae después de los treinta y cinco. */
export function fertility(a: Agent): number {
  const y = ageYears(a);
  return y < 17 || y > 45 ? 0 : y < 20 ? 0.7 : y < 30 ? 1 : y < 35 ? 0.85 : y < 40 ? 0.55 : 0.25;
}

export function learnChance(a: Agent, s: Skill) {
  a.skills[s] = clamp(a.skills[s] + 0.0045 * (1 - a.skills[s]) * (0.6 + a.traits.industria * 0.8), 0, 1);
}
