// Lo que se oye al pasar. Cada charla entre dos vecinos queda anotada (qué noticias se contaron, el chisme, la lección,
// el consuelo, el "¿y si vivimos juntos?", el secreto de una conjura) y acá eso se vuelve un ida y vuelta en palabras,
// según quiénes son el uno para el otro, cómo se llevan, cómo anda cada uno, la hora, el tiempo y lo que hay en la isla.
// Nada de esto toca la simulación: las frases salen de leer, y las variantes se eligen con semillas fijas (no con el
// azar de la isla). Sólo se anota cuando alguien mira (CHAT.on), y lo anotado no se guarda: es lo que se oye, nada más.
import type { Sim } from './sim';
import type { News } from './news';
import { Agent, ageYears, isAdult, peekOp } from './agent';
import { Know, BUILD, SKind, ITEMS, Item } from './economy';
import { hourOf, dayOf, TICKS_PER_DAY } from './core';
import type { PlotKind } from './society';
import { gx, o_, lo, cap, low, pick, seedOf, HOW, knowsHow, la, greet, partOfDay, toYou } from './speech';
import { mio, kinish, whyOf, topEmo, newsReaction, tellLabel, gossipText, storyReply, storyKind, haciendoText, asleep, secretOf } from './topics';
import { vocationName } from './life';
import * as cg from './cognition';

// ------------------------------------------------------------------ lo que se anota
export type Tone = 'n' | 'feliz' | 'triste' | 'enojo' | 'susurro' | 'risa';
/** Una frase: quién la dice, qué dice, con qué tono, y qué es (abre la charla, es el tema, es charla de paso, cierra). */
export interface Line { who: number; text: string; tone: Tone; k: 'o' | 't' | 'c' | 'x'; }
export type ChatTopic = '' | 'consuelo' | 'inquietud' | 'aprender' | 'alegria' | 'queja';
export interface Chat {
  id: number; t: number; a: number; b: number;
  ab: number[]; ba: number[];               // las noticias que a le contó a b, y las que b le contó a a
  topic: ChatTopic; tw: number;             // el tema, y de quién es (el triste, el preocupado, el que pregunta…)
  learn: Know | '';                         // lo que le preguntó cómo se hace
  rumor: { x: number; lie: boolean; claim: number; text: string } | null;   // lo que a le dijo a b de un tercero
  taught: Know | ''; done: boolean;         // la lección que a le dio a b (y si ya aprendió del todo)
  couple: boolean;                          // se juraron compañía
  plot: { res: 'si' | 'no' | 'tanteo'; kind: PlotKind; target: number } | null;   // lo invitó a una conjura
  fire: boolean;                            // junto al fuego
}
export const CHAT = { on: false, seq: 0, log: [] as Chat[] };
let cur: Chat | null = null;
/** Empieza una charla: si alguien mira, se anota de qué se habla. */
export function begin(s: Sim, a: Agent, b: Agent) {
  cur = !CHAT.on ? null : {
    id: ++CHAT.seq, t: s.tick, a: a.id, b: b.id, ab: [], ba: [], topic: '', tw: 0, learn: '', rumor: null, taught: '', done: false,
    couple: false, plot: null, fire: a.plan?.steps[a.plan.i]?.op === 'fogon',
  };
}
/** La charla que se está anotando (o nada, si nadie mira). */
export const chat = () => cur;
export function end() {
  if (cur) { CHAT.log.push(cur); if (CHAT.log.length > 240) CHAT.log.splice(0, 120); }
  cur = null;
}

// ------------------------------------------------------------------ cómo se tratan
const TPD = TICKS_PER_DAY;
const stepOf = (x: Agent) => x.plan?.steps[x.plan.i];
const hostile = (x: Agent, y: Agent) => x.grudge === y.id || peekOp(x, y.id).aff < -0.35;
const near = (x: Agent, y: Agent) => kinish(x, y) || peekOp(x, y.id).aff > 0.5;
/** Cómo le dice x a y cuando le habla: "ma", "hijo", "amor", "abuela"… o el nombre. */
export function callTo(x: Agent, y: Agent): string {
  if (x.partner === y.id) return x.emo.enojo > 0.45 && x.emo.about.enojo === y.id ? y.name : pick(['amor', y.name, 'mi vida'], x.id, y.id);
  if (x.parents.includes(y.id)) return gx(y, 'pa', 'ma');
  if (x.children.includes(y.id)) return ageYears(y) < 16 ? pick([gx(y, 'hijo', 'hija'), y.name], x.id, y.id) : y.name;
  if (y.children.some(c => x.parents.includes(c))) return gx(y, 'abuelo', 'abuela');
  return y.name;
}
const elle = (x: Agent) => gx(x, 'él', 'ella');

/** Lo que se dice al enseñar cada cosa: un consejo de oficio. */
const TIP: Record<Know, string[]> = {
  tala: ['El hacha, siempre de costado. Y fijate para dónde va a caer.', 'Primero una muesca del lado que querés que caiga.'],
  carpinteria: ['La madera tiene veta: cortá siempre a favor.', 'Medí dos veces y cortá una.'],
  mamposteria: ['La piedra no se apila: se asienta. Que cada una muerda a la de abajo.', 'La más grande, abajo. Y bien a plomo.'],
  agricultura: ['La tierra hay que darla vuelta antes de sembrar.', 'Se riega temprano, antes de que pegue el sol.'],
  panaderia: ['La masa tiene que descansar. Si la apurás, sale dura.', 'Mucho amasar y poca sal.'],
  herboristeria: ['La hoja con pelitos es para la tos; la que huele fuerte, para la panza.', 'Las hierbas se juntan con rocío y se secan a la sombra.'],
  medicina: ['Primero lavá bien la herida. Después, vendá firme, pero sin ahorcar.', 'La fiebre se baja con paños fríos y mucha agua.'],
  comercio: ['Nunca digas primero tu precio. Dejá que hable el otro.', 'El que vende barato vende dos veces.'],
  moneda: ['Una moneda vale lo mismo hoy que mañana: por eso sirve.', 'Con monedas no hace falta cambiar una gallina por pan.'],
  gobierno: ['Gobernar es escuchar mucho y prometer poco.', 'Hay que hablar con todos, también con los que no te votaron.'],
  arquitectura: ['Una casa empieza por los cimientos… y por dónde sale el sol.', 'Primero se dibuja. Después se levanta.'],
  alfareria: ['Amasá bien el barro, que no queden burbujas, o se parte en el horno.', 'El torno, despacito y con las manos mojadas.'],
  mineria: ['Seguí la veta, y nunca piques sin apuntalar.', 'Donde la piedra cambia de color, ahí hay mineral.'],
  vidrieria: ['Arena, fuego y paciencia. Mucha paciencia.', 'El vidrio se sopla mientras brilla.'],
  herreria: ['El hierro se trabaja al rojo. Si se pone negro, de vuelta al fuego.', 'Golpe corto, y dejá que el martillo haga la fuerza.'],
  escritura: ['¿Ves? Esta es la "m", y esta la "a". Juntas dicen "ma".', 'Cada letra es un sonido. Mirá: esta es la "o", redonda como la boca.'],
  ciencia: ['Primero preguntate por qué. Después probá, y anotá lo que pasa.', 'Si algo pasa dos veces igual, ahí hay una ley.'],
  imprenta: ['Las letras van al revés en la plancha: así salen derechas en el papel.', 'Poca tinta y apretá parejo.'],
  vapor: ['El agua hirviendo empuja. Si la encerrás, empuja más fuerte.', 'La caldera nunca sin agua, que revienta.'],
  hormigon: ['Cal, arena, piedra y agua. Y no lo dejes secar al sol.', 'Con hierro adentro, aguanta lo que le pongas encima.'],
  medmoderna: ['Todo bien limpio: las manos, los trapos, todo. La mugre mata.', 'Lo que no se ve también enferma.'],
  electricidad: ['Es como el agua por un caño, pero va por un alambre.', 'Nunca toques el cable pelado.'],
  radio: ['La voz viaja por el aire, como las olas en el agua.', 'Girás la perilla hasta que se oye clarito.'],
  computacion: ['La máquina hace lo que le decís, pero se lo tenés que decir paso por paso.', 'Si se equivoca, el error es tuyo, no de ella.'],
  robotica: ['Un robot mira lo que pasa y decide qué hacer. Como nosotros, pero sin cansarse.', 'Lo difícil no es moverlo: es que sepa adónde.'],
  cohetes: ['Todo lo que tirás para abajo te empuja para arriba.', 'El cohete no se cae porque nunca deja de empujar.'],
  fusion: ['Es como hacer un sol chiquito… y que no se escape.', 'Juntás lo más chico que hay y sale una luz enorme.'],
};

// ------------------------------------------------------------------ la charla, en palabras
const MAX = 8;
/** El ida y vuelta de una charla que se oye. opening: si se saludan (no hace falta junto al fuego, ni si ya venían hablando).
 *  Se arma de a partes (el saludo, cada tema, la charla de paso, la despedida), en orden de lo que más pesa: una parte
 *  que no entra no se corta a la mitad, se deja. */
export function linesOf(s: Sim, c: Chat, opening = true): Line[] {
  const A = s.byId(c.a), B = s.byId(c.b);
  if (!A || !B || !A.alive || !B.alive) return [];
  const L: Line[] = [];
  const say = (x: Agent, text: string, tone: Tone = 'n', k: Line['k'] = 't') => { if (text) L.push({ who: x.id, text, tone, k }); };
  const sd = (k: string | number) => seedOf(c.t, c.a, c.b, k);
  /** Una parte de la charla: entra entera, o no entra. */
  const part = (room: number, f: () => void) => { const n = L.length; if (n >= MAX - room) return; f(); if (L.length > MAX - room) L.length = n; };
  const ya = ageYears(A), yb = ageYears(B);
  if (ya < 3) return [];
  // un bebé no charla: le hablan, y contesta como puede
  if (yb < 3) {
    say(A, pick([`¿Quién es ${gx(B, 'el más lindo', 'la más linda')} de la isla?`, `¡Hola, ${gx(B, 'chiquito', 'chiquita')}!`, '¿Tenés hambre, mi amor?', '¿Dónde está? ¡Acá está!'], sd('bebe')), 'feliz', 'c');
    say(B, pick(['¡Ajó!', '¡Ta-ta-ta!', '¡Jiji!', '¡Ba-ba!'], sd('bebe2')), 'risa', 'c');
    return L;
  }
  // los más chiquitos (hasta los cinco) hablan a los tirones
  if (ya < 5 || yb < 5) { tiny(s, A, B, ya < 5 ? A : B, say, sd); return L; }
  const kids = ya < 12 && yb < 12;
  if (opening && !c.fire) hello(s, c, A, B, say, sd);
  const before = L.length;
  // --- el tema: lo que pasó en la charla, de lo que más pesa a lo que menos
  if (c.topic === 'consuelo') part(0, () => consuelo(s, c, A, B, say, sd));
  const told: News[] = [];
  c.ab.slice(0, 2).forEach((id, i) => { const n = s.newsById.get(id); if (n) part(0, () => { tellOne(s, A, B, n, i, told, say, sd); told.push(n); }); });
  for (const id of c.ba.slice(0, 1)) { const n = s.newsById.get(id); if (n) part(0, () => { tellOne(s, B, A, n, 0, told, say, sd, true); told.push(n); }); }
  if (c.couple) part(0, () => {
    say(A, pick([`${cap(callTo(A, B))}… ¿y si vivimos juntos?`, `Te quiero, ${B.name}. ¿Te venís a vivir conmigo?`], sd('pareja')), 'feliz', 't');
    say(B, pick(['¡Sí! ¡Claro que sí!', '¡Pensé que nunca me lo ibas a pedir!'], sd('pareja2')), 'feliz', 't');
  });
  if (c.plot) part(0, () => conjura(s, c, A, B, say, sd));
  if (c.topic === 'queja') part(0, () => complain(s, A, B, say, sd));
  else if (c.topic === 'inquietud') part(0, () => worry(s, A, B, say, sd));
  if (c.rumor) part(0, () => rumor(s, c, A, B, say, sd));
  if (c.learn) part(0, () => ask(s, c, A, B, say, sd));
  if (c.taught) part(0, () => lesson(s, c, A, B, say, sd));
  if (c.topic === 'alegria') part(0, () => joy(s, A, B, told, say, sd));
  // --- si no hubo de qué hablar, se habla de lo que hay: el tiempo, el trabajo, los chicos, la isla
  if (L.length - before < 2) part(0, () => smallTalk(s, c, A, B, kids, told.length > 0, say, sd));
  // --- y se despiden (no siempre: a veces cada uno sigue con lo suyo)
  if (!c.fire && !hostile(B, A) && sd('chau') % 3 !== 0) part(0, () => bye(s, A, B, kids, L, say, sd));
  return L;
}
/** Con un chiquito de tres, cuatro años: frases cortas, y el grande le contesta como a un chico. */
function tiny(s: Sim, A: Agent, B: Agent, T: Agent, say: Say, sd: Sd) {
  const G = T === A ? B : A;
  const kid = ageYears(G) < 12;
  if (T === A) say(A, kid ? pick([`¡${B.name}! ¡Jugá conmigo!`, '¡Mirá! ¡Mirá!', '¿Jugamos?'], sd('t')) : pick([`¡${cap(callTo(A, B))}! ¡${cap(callTo(A, B))}!`, `¡${cap(callTo(A, B))}, mirá!`, `¡${cap(callTo(A, B))}, upa!`], sd('t')), 'feliz', 'c');
  else say(A, kid ? pick(['¿Querés jugar?', '¡Vení, chiquit' + o_(B) + '!'], sd('t')) : pick([`Hola, ${callTo(A, B)}. ¿Qué hacés?`, `¿Qué tenés ahí, ${callTo(A, B)}?`, `¿Dónde vas tan apurad${o_(B)}?`], sd('t')), 'feliz', 'c');
  if (T === B) say(B, pick(['¡Una piedrita!', '¡Nada!', 'Tengo sueño…', '¡Jugando!', '¡Mirá lo que encontré!'], sd('t2')), 'risa', 'c');
  else say(B, kid ? pick(['¡Dale!', 'Bueno, un ratito.'], sd('t2')) : pick(['¿Qué pasa, mi amor?', '¡Qué lindo! A ver…', 'Vení acá, upa.', 'Ya vamos, ya vamos.'], sd('t2')), 'feliz', 'c');
}
function bye(s: Sim, A: Agent, B: Agent, kids: boolean, L: Line[], say: Say, sd: Sd) {
  if (kids) { say(A, pick(['¡Chau!', '¡Me voy, me llaman!', '¡Mañana seguimos!'], sd('x')), 'n', 'x'); return; }
  const p = partOfDay(s), night = p === 'noche' || p === 'madrugada';
  say(A, night ? pick(['Bueno, me voy a dormir.', 'Bueno, hasta mañana.', 'Me voy, que es tardísimo.'], sd('x'))
    : kinish(A, B) ? `Chau, ${callTo(A, B)}.` : pick(['Bueno, te dejo.', 'Bueno, me voy yendo.', 'Nos vemos.', 'Bueno, sigo con lo mío.', 'Me voy, que se me hace tarde.'], sd('x')), 'n', 'x');
  const last = L[L.length - 1].text;
  const opts = (night ? ['Que descanses.', 'Hasta mañana.', 'Dormí bien.'] : ['Chau, cuidate.', 'Nos vemos.', `Andá tranquil${o_(A)}.`, 'Dale. Saludos en casa.', 'Chau, chau.', 'Hasta luego.']).filter(t => t !== last);
  say(B, opts[sd('x2') % opts.length], 'n', 'x');
}
/** Le pregunta cómo se hace algo que el otro sabe. */
function ask(s: Sim, c: Chat, A: Agent, B: Agent, say: Say, sd: Sd) {
  const k = c.learn as Know, asker = c.tw === B.id ? B : A, other = asker === A ? B : A;
  const q = k === 'escritura' ? ['¿Me enseñás a leer y escribir?', '¿Me ayudás con las letras? Me cuestan.', 'Quiero aprender a leer. ¿Me das una mano?', '¿Cómo se escribe mi nombre?']
    : HOW[k].startsWith('a ') ? [`¿Me enseñás ${HOW[k]}?`, `¿Cómo se hace para ${HOW[k].slice(2)}?`, `Vos que sabés ${knowsHow(k)}… ¿me explicás?`]
      : [`¿Me explicás ${HOW[k]}?`, `Quiero aprender ${HOW[k]}. ¿Me enseñás?`];
  say(asker, pick(q, sd('ap')), 'n', 't');
  const tips = k === 'escritura' && isAdult(asker) ? ['Mirá: esta es la "a". Copiala vos.', 'Se lee despacito, de izquierda a derecha.', 'Empezá por tu nombre. Mirá cómo se escribe.'] : TIP[k];
  say(other, pick(tips, sd('tip')), 'n', 't');
  if (c.taught !== c.learn) say(asker, pick(['A ver… ¿así?', '¡Ah, mirá vos!', 'Gracias. Voy a probar.', 'Ahora entiendo.', 'Uh… es más difícil de lo que parece.'], sd('ap2')), 'n', 't');
}
/** Una lección: el que sabe le muestra, y el otro aprende (de a poco). */
function lesson(s: Sim, c: Chat, A: Agent, B: Agent, say: Say, sd: Sd) {
  const k = c.taught as Know;
  if (k !== c.learn) {
    const again = (B.learning.get(k) ?? 0) > 0.3 && !c.done;
    if (sd('lec') % 2) say(A, again ? (HOW[k].startsWith('a ') ? `¿Seguimos con lo de ${knowsHow(k)}?` : '¿Seguimos con la lección?') : `Vení, que te enseño ${HOW[k]}.`, 'n', 't');
    say(A, pick(TIP[k], sd('tip2')), 'n', 't');
  }
  say(B, c.done ? (k === 'escritura' ? pick(['¡"Ma-má"! ¡Dice "mamá"!', '¡Ya sé leer! ¡Ya sé!'], sd('ok')) : pick([`¡Me salió! ¡Ya sé ${knowsHow(k)}!`, '¡Ahora sí entendí!'], sd('ok')))
    : pick(['A ver… creo que voy entendiendo.', '¿Así? Me cuesta.', 'Mañana me mostrás de nuevo, ¿sí?', 'Despacito, que me pierdo.'], sd('no')), c.done ? 'feliz' : 'n', 't');
}

type Say = (x: Agent, text: string, tone?: Tone, k?: Line['k']) => void;
export type Sd = (k: string | number) => number;

/** El saludo, y cómo le contesta el otro (lo que se le nota, sin el porqué: el porqué viene después, si viene). */
function hello(s: Sim, c: Chat, A: Agent, B: Agent, say: Say, sd: Sd) {
  const o = peekOp(A, B.id), call = callTo(A, B), p = partOfDay(s), night = p === 'noche' || p === 'madrugada';
  const kids = ageYears(A) < 12 && ageYears(B) < 12;
  let text = '', ask = false, tone: Tone = 'n';
  if (hostile(A, B)) { text = pick([`${B.name}.`, 'Ah. Sos vos.', 'Mirá quién apareció.'], sd('h')); tone = 'enojo'; }
  else if (kids) { text = pick([`¡${B.name}!`, `¡Eh, ${B.name}! ¡Vení!`, '¡Hola!'], sd('h')); tone = 'feliz'; }
  else if (!kinish(A, B) && o.known < 0.12) text = `Hola. Soy ${A.name}.`;
  else if (night) text = `Buenas noches, ${call}.`;
  else if (kinish(A, B) || o.aff > 0.45) {
    const i = sd('h') % 5;
    text = [`¡${cap(call)}! ¿Cómo andás?`, `¿Qué hacés, ${call}? ¿Todo bien?`, `Hola, ${call}. ¿Cómo estás?`, `¡Hola, ${call}!`, `¡Eh, ${call}!`][i]; ask = i < 3; tone = 'feliz';
  } else { const i = sd('h') % 3; text = [`${greet(s)}, ${B.name}.`, `Hola, ${B.name}. ¿Qué tal?`, `¿Qué tal, ${B.name}?`][i]; ask = i > 0; }
  say(A, text, tone, 'o');
  // la respuesta
  const sad = c.topic === 'consuelo' && c.tw === B.id;
  let r: string;
  if (hostile(B, A) || tone === 'enojo') r = pick(['¿Qué querés?', 'Hmm.', '…'], sd('r'));
  else if (text.startsWith('Hola. Soy ')) r = `Mucho gusto. Yo soy ${B.name}.`;
  else if (kids) r = pick(['¡Hola!', '¿Qué hacés?', '¡Eh!'], sd('r'));
  else if (!ask) r = night ? 'Buenas noches.' : pick([`${greet(s)}.`, `¡Hola, ${callTo(B, A)}!`], sd('r'));
  else {
    const k = topEmo(B, 0.45);
    r = sad || k === 'pena' ? (B.emo.pena > 0.6 ? 'Mal…' : 'Ahí ando…')
      : k === 'inquietud' ? `Preocupad${o_(B)}, la verdad.`
      : k === 'enojo' ? 'Con un humor…'
      : k === 'alegria' || k === 'orgullo' ? pick(['¡Muy bien!', '¡Bárbaro!', `¡Re bien! Content${o_(B)}.`, '¡Mejor que nunca!'], sd('rb'))
      : B.needs.sueno > 0.78 ? `Muert${o_(B)} de sueño.`
      : B.needs.hambre > 0.72 ? 'Con hambre, la verdad.'
      : B.needs.dolor > 0.4 ? `Dolorid${o_(B)}, pero bien.`
      : pick(['Bien, ¿y vos?', 'Acá andamos.', 'Bien, bien.', 'Tirando.', 'Todo bien. ¿Vos?'], sd('r'));
  }
  const rt: Tone = /^(Mal|Ahí ando)/.test(r) ? 'triste' : /^¡(Muy bien|Bárbaro|Re bien|Mejor que nunca)/.test(r) ? 'feliz' : r === 'Con un humor…' || r === '¿Qué querés?' ? 'enojo' : 'n';
  say(B, r, rt, 'o');
  if (r.endsWith('?') && !hostile(B, A) && r !== '¿Qué hacés?') {
    const k = topEmo(A, 0.45);
    say(A, k === 'pena' ? 'Más o menos.' : k === 'alegria' || k === 'orgullo' ? pick(['¡Muy bien!', '¡Contentísim' + o_(A) + '!'], sd('r2')) : pick(['Bien, bien.', 'Bien. Acá andamos.', 'Tirando.'], sd('r2')), k === 'pena' ? 'triste' : 'n', 'o');
  }
}

/** Uno anda mal y el otro lo acompaña. */
function consuelo(s: Sim, c: Chat, A: Agent, B: Agent, say: Say, sd: Sd) {
  const S = c.tw === B.id ? B : A, F = S === A ? B : A;
  const why = whyOf(s, S, 'pena', F);
  say(S, why ? `${why}…` : pick(['No ando bien…', 'Estoy triste, ¿sabés?', 'Hay días que no puedo más.'], sd('pena')), 'triste');
  const gone = S.emo.about.pena ? s.byId(S.emo.about.pena) : undefined;
  const loved = gone && !gone.alive && gone.id !== F.id && peekOp(F, gone.id).aff > 0.3;
  say(F, loved ? `Era muy buena persona. ${gx(gone!, 'Lo', 'La')} vamos a extrañar.`
    : kinish(F, S) ? pick(['Estamos juntos en esto.', `Vení, ${callTo(F, S)}. Abrazame.`], sd('cons'))
      : F.traits.empatia > 0.6 ? pick(['Lo siento mucho. Acá estoy para lo que necesites.', `No estás sol${o_(S)}, ¿eh?`], sd('cons'))
        : pick(['Ánimo. Ya va a pasar.', 'Lo siento.'], sd('cons')), 'triste');
  if (sd('gracias') % 2 === 0) say(S, 'Gracias. Me hace bien hablar.', 'triste');
}

/** Contar una noticia, y lo que contesta el otro. */
function tellOne(s: Sim, T: Agent, H: Agent, n: News, i: number, before: News[], say: Say, sd: Sd, back = false) {
  const label = tellLabel(s, T, H, n);
  const sad = n.kind === 'muerte' || n.kind === 'enfermo' || n.kind === 'incendio' || (n.kind === 'perdido');
  const happy = n.kind === 'nacimiento' || n.kind === 'pareja' || n.kind === 'logro' || n.kind === 'rescate';
  const tone: Tone = sad ? 'triste' : happy ? 'feliz' : n.kind === 'robo' || n.kind === 'pelea' ? 'susurro' : 'n';
  if (label === 'Tengo que contarte algo…') { say(T, label, 'triste'); say(T, `${cap(toYou(n.text, H))}.`, 'triste'); }
  else if (label.startsWith('¿Supiste que ') && (i > 0 || back)) {
    const rest = label.slice('¿Supiste que '.length).replace(/\?$/, '');
    const v = sd(`b${n.id}`) % 3;
    say(T, back ? [`Yo me enteré de que ${rest}.`, `¿Y vos sabías que ${rest}?`, `A mí me contaron que ${rest}.`][v] : `${pick(['Ah, y otra:', 'Y además,', '¿Y sabés qué más?'], sd(`i${n.id}`))} ${rest}.`, tone);
  } else say(T, label, tone);
  const x = s.byId(n.who);
  const again = n.kind === 'pelea' && !!x && before.some(m => m.kind === 'pelea' && m.who === n.who);
  const r = newsReaction(s, H, n, T, again);
  say(H, r, /^¡No!|triste|Pobre|pena/.test(r) ? 'triste' : /^¡(Qué lindo|Felicitaciones|Bien|Qué suerte)/.test(r) ? 'feliz' : /peligro|barbaridad|de fiar/.test(r) ? 'enojo' : 'n');
}

/** Lo que a le dijo a b de un tercero (cierto, o no), y lo que b piensa. */
function rumor(s: Sim, c: Chat, A: Agent, B: Agent, say: Say, sd: Sd) {
  const r = c.rumor!, X = s.byId(r.x);
  if (!X) return;
  // se cuenta lo que hizo el otro ("Kael me ayudó con la obra"), y sólo si va con lo que uno piensa de él
  const t = r.text, mood = storyKind(t);
  const fits = new RegExp(`^${X.name} `).test(t) && t.length <= 64 && !/\(/.test(t) && !/ me (habló|contó) /.test(t)
    && (r.claim > 0.2 ? mood === 'bien' || mood === 'gesto' || mood === 'susto' : r.claim < -0.2 ? mood === 'mal' : true);
  const story = fits ? `${cap(toYou(t, B))}.` : '';
  if (r.lie) say(A, pick([`Te digo una cosa: ${X.name} no es de fiar.`, `Cuidate de ${X.name}. Anda en cosas raras.`, `¿${X.name}? Mejor ni te cuento lo que hizo…`], sd('lie')), 'susurro');
  else if (r.claim > 0.2) say(A, story ? `${story} ${pick(['Buena gente.', 'Vale oro.', '¡Qué persona!'], sd('bien'))}` : pick([`${X.name} es buena gente, ¿eh?`, `¡Qué buena persona ${X.name}!`, `Lo que me gusta de ${X.name} es que siempre da una mano.`], sd('bien')), 'feliz');
  else if (r.claim < -0.2) say(A, story ? `${story} ${pick(['No me l' + o_(X) + ' banco más.', `Me tiene cansad${o_(A)}.`, '¿Podés creer?'], sd('mal'))}` : pick([`No me banco más a ${X.name}.`, `${X.name} me tiene cansad${o_(A)}.`], sd('mal')), 'enojo');
  else say(A, story ? `¿Viste a ${X.name}? ${story}` : `¿Viste a ${X.name} últimamente?`, 'n');
  const ob = peekOp(B, X.id);
  if (r.lie && ob.aff > 0.4 && !kinish(B, X)) say(B, pick([`¿${X.name}? No te creo.`, `Eso no es cierto. Yo ${lo(X)} conozco.`], sd('noc')), 'enojo');
  else if (kinish(B, X) && r.claim < -0.2) say(B, `Es ${mio(B, X)}. Cuidado con lo que decís.`, 'enojo');
  else say(B, gossipText(s, B, X, A, true), ob.aff < -0.3 ? 'enojo' : ob.aff > 0.45 ? 'feliz' : 'n');
}

function worry(s: Sim, A: Agent, B: Agent, say: Say, sd: Sd) {
  const why = whyOf(s, A, 'inquietud', B);
  say(A, `Ando preocupad${o_(A)}.${why ? ` ${why}.` : ' No sé…'}`, 'triste');
  say(B, B.traits.empatia > 0.55 ? pick(['¿Querés que te dé una mano?', 'Ya se va a arreglar, vas a ver.'], sd('preo')) : pick([`Tranquil${o_(A)}. Una cosa por vez.`, 'Y bueno… ya va a pasar.'], sd('preo')));
}
function joy(s: Sim, A: Agent, B: Agent, told: News[], say: Say, sd: Sd) {
  const k: 'alegria' | 'orgullo' = A.emo.why.alegria ? 'alegria' : 'orgullo';
  const raw = A.emo.why[k] ?? '', who = A.emo.about[k] ? s.byId(A.emo.about[k]!) : undefined;
  // lo de otro (un nacimiento, una boda) se comenta ese día; después queda el buen humor, no la noticia
  const stale = !!who && who.id !== A.id && A.emo.at[k] !== undefined && dayOf(s.tick) - dayOf(A.emo.at[k]!) >= 1;
  const why = stale ? '' : whyOf(s, A, k, B);
  if (raw && told.some(n => n.text.includes(raw) || raw.includes(n.text))) return;      // ya lo contó como noticia
  // lo de la familia del otro: se lo felicita (no se le cuenta lo suyo)
  if (who && (who.id === B.id || kinish(B, who)) && !kinish(A, who) || new RegExp(`(?<![A-Za-zÀ-ÿ])${B.name}(?![A-Za-zÀ-ÿ])`).test(raw)) {
    if (/nació|naci/.test(raw)) { say(A, pick([`¡Felicitaciones por ${who && who.id !== B.id && ageYears(who) < 1 ? who.name : 'el bebé'}!`, '¡Felicitaciones! ¡Qué alegría!'], sd('al')), 'feliz'); say(B, pick(['¡Gracias! Estamos felices.', '¡Gracias! Vení a conocerl' + (who ? o_(who) : 'o') + ' cuando quieras.'], sd('al2')), 'feliz'); }
    return;
  }
  // lo que el otro ya sabe se comparte, no se cuenta
  const known = !!raw && [...B.heard.keys()].some(id => s.newsById.get(id)?.text === raw);
  if (why && known) { say(A, `${why.replace(/^(El otro día|Ayer|Anoche|Hoy|Esta mañana|Esta tarde|Hace un rato|Recién) /i, '')}. ${pick(['¡Qué alegría!', '¡Qué lindo!'], sd('al'))}`.replace(/^./, m => m.toUpperCase()), 'feliz'); say(B, pick(['¡Sí! Ya me enteré.', '¡Sí! Qué buena noticia.', `¡Sí! Me puse tan content${o_(B)}…`], sd('al2')), 'feliz'); return; }
  if (why) {
    say(A, `${pick(['¿Sabés qué?', '¿A que no sabés?', '¡Estoy tan content' + o_(A) + '!'], sd('al'))} ${why}.`, 'feliz');
    // si es de otro (un nacimiento, una boda), se alegra por ese otro; si es de él, por él (o lo envidia)
    const envy = B.emo.envidia > 0.3 || (B.traits.codicia > 0.65 && B.traits.empatia < 0.4);
    say(B, who && who.id !== A.id ? (envy ? pick(['Mirá vos.', 'Ah, qué bien.'], sd('al2')) : pick(['¡Qué lindo!', '¡Me alegro mucho!', '¡Qué buena noticia!'], sd('al2'))) : storyReply(s, B, A, low(why), near(B, A)), envy ? 'n' : 'feliz');
  }
  else { say(A, pick(['¡Qué lindo día!', '¡Hoy ando con todas las pilas!', 'Hoy me levanté de buen humor.', '¡Qué lindo es vivir acá!'], sd('al')), 'feliz'); say(B, pick(['¡Así me gusta!', '¡Se te nota!', '¡Contagiás!'], sd('al2')), 'feliz'); }
}
function complain(s: Sim, A: Agent, B: Agent, say: Say, sd: Sd) {
  const X = A.emo.about.enojo ? s.byId(A.emo.about.enojo) : undefined;
  if (!X || X.id === B.id) return;
  const why = whyOf(s, A, 'enojo', B);
  say(A, `${why ? `${why}.` : `${X.name} me tiene ${gx(A, 'harto', 'harta')}.`} ${pick(['¡Qué bronca!', 'No me lo banco más.', 'Ya me va a escuchar.'], sd('q'))}`, 'enojo');
  const o = peekOp(B, X.id);
  say(B, kinish(B, X) ? `Es ${mio(B, X)}, eh. Cuidado.` : o.aff < -0.2 ? pick(['Tenés razón. Es insoportable.', 'A mí tampoco me cae bien.'], sd('q2'))
    : pick(['No le des bola. No vale la pena.', 'Dejal' + o_(X) + '. Ya se le va a pasar.'], sd('q2')), kinish(B, X) ? 'enojo' : 'n');
}
/** Una conjura, en voz baja (quien mira de cerca se entera). */
function conjura(s: Sim, c: Chat, A: Agent, B: Agent, say: Say, sd: Sd) {
  const p = c.plot!, T = s.byId(p.target);
  if (!T) return;
  say(A, pick(['Escuchame bien… que no salga de acá.', 'Acercate. Esto es entre vos y yo.'], sd('cj')), 'susurro');
  say(A, p.kind === 'golpe' ? `${T.name} ya mandó demasiado. Hay que sacarl${o_(T)}.` : p.kind === 'robo' ? `${T.name} tiene el arcón lleno… y duerme como un tronco.` : `A ${T.name} hay que darle una lección.`, 'susurro');
  say(B, p.res === 'si' ? pick(['Contá conmigo.', 'Decime cuándo.'], sd('cj2')) : p.res === 'no' ? pick([`¿Estás loc${o_(A)}? No quiero saber nada.`, 'Yo no me meto en eso.'], sd('cj2')) : pick(['Mmm… dejame pensarlo.', 'No sé… es peligroso.'], sd('cj2')), 'susurro');
}

/** Lo que dice alguien de la tormenta que pasó: lo suyo primero (si se le dio vuelta el bote), después lo que dejó. */
export function stormAfter(s: Sim, B: Agent, sd: Sd): string {
  const w = s.weather, since = w.lastStorm - TICKS_PER_DAY;
  const mine = B.mem.find(m => m.t >= since && m.text.startsWith('La tormenta me dio vuelta'));
  if (mine) return pick(['Ni me hables: se me dio vuelta el bote. Llegué nadando.', 'Casi no la cuento. Se me dio vuelta el bote en el mar.'], sd('ta'));
  const gone = s.agents.find(x => !x.alive && x.cause === 'se ahogó en la tormenta' && x.deathTick >= since);
  if (gone) return pick([`Sí… y ${gone.name} no volvió del mar.`, `No puedo creer lo de ${gone.name}.`], sd('ta'));
  const [cap, lost, , trees] = w.last;
  if (cap) return lost ? 'Dicen que el mar se llevó un bote. Hecho astillas.' : 'Dicen que a uno se le dio vuelta el bote. Llegó nadando.';
  if (trees) return pick([trees > 1 ? 'Los rayos partieron unos árboles enormes.' : 'Un rayo partió un árbol enorme.', 'Toda la noche tronó. No pegué un ojo.'], sd('ta'));
  return pick(['Toda la noche sopló. No pegué un ojo.', 'Por suerte no pasó nada.', 'Pensé que se volaba el techo.'], sd('ta'));
}
/** Charla de paso: de lo que hay a mano (el tiempo, la hora, el trabajo, la obra, los chicos, la isla). */
function smallTalk(s: Sim, c: Chat, A: Agent, B: Agent, kids: boolean, hadNews: boolean, say: Say, sd: Sd) {
  const H = hourOf(s.tick), rain = s.weather.rain > 0.25;
  const opts: { w: number; run: () => void }[] = [];
  const add = (w: number, run: () => void) => { if (w > 0) opts.push({ w, run }); };
  const both = (a: string, b: string, ta: Tone = 'n', tb: Tone = 'n') => () => { say(A, a, ta, 'c'); say(B, b, tb, 'c'); };
  if (kids) {
    add(3, both(pick(['¿Jugamos a la mancha?', '¿Jugamos a las escondidas?', '¿Vamos a buscar caracoles a la playa?', '¿Hacemos una carrera hasta el árbol?'], sd('j')),
      pick(['¡Dale! ¡Vos la llevás!', 'Bueno, pero un rato, que me llaman.', '¡Sí! ¡Yo primero!', '¡Te gano!'], sd('j2')), 'feliz', 'feliz'));
    if (s.weather.storm > 0.4) add(4, both(pick(['¡¿Viste ese rayo?!', '¡Qué trueno!'], sd('kt')), pick(['¡Tengo miedo!', '¡Contá hasta cinco y viene otro!', '¡Me tapo los oídos!'], sd('kt2')), 'feliz', 'triste'));
    else if (rain) add(2, both('¡Mirá cómo llueve!', '¡Vamos a saltar en los charcos!', 'feliz', 'risa'));
    add(1, both(pick(['¿Sabés silbar?', 'Mi papá dice que hay monstruos en el mar.', '¿Viste el perro de al lado?'], sd('j3')), pick(['¡Obvio! Mirá…', '¡Mentira! ¿En serio?', '¡Sí! Es re bueno.'], sd('j4'))));
    return pickW(opts, sd('st')).run();
  }
  // padres e hijos chicos
  if (A.children.includes(B.id) && ageYears(B) >= 4 && ageYears(B) < 12)
    add(2.4, both(pick(['¿Hiciste lo que te pedí?', 'No te alejes mucho, ¿eh?', '¿Tenés hambre?', 'Mirá cómo tenés las rodillas…'], sd('pk')),
      pick([`Sí, ${callTo(B, A)}.`, `¡Ya sé, ${callTo(B, A)}!`, 'Un poquito…', '¡Me caí jugando!'], sd('pk2')), 'n', 'n'));
  if (A.parents.includes(B.id) && ageYears(A) >= 4 && ageYears(A) < 12)
    add(2.4, both(pick([`${cap(callTo(A, B))}, ¿puedo ir a jugar?`, `¡${cap(callTo(A, B))}, mirá lo que encontré!`, `${cap(callTo(A, B))}, tengo hambre.`], sd('kp')),
      pick(['Sí, pero volvé antes de que oscurezca.', '¡Qué lindo! ¿Dónde estaba?', 'Ya comemos. Aguantá un poquito.'], sd('kp2')), 'feliz', 'n'));
  if (c.fire) add(3, both(pick(['Qué lindo el fuego, ¿no?', 'Esta noche refresca.', '¿Te acordás del barco?'], sd('f')), pick(['Sí. Da gusto.', 'Arrimate, que hay lugar.', 'Cómo olvidarlo. Parece que fue hace mucho.'], sd('f2'))));
  if (s.weather.storm > 0.4) add(4, both(pick(['¡Qué tormenta!', '¡Cómo sopla!', 'Hacía mucho que no veía una así.'], sd('tt')),
    s.boatOf(B) ? pick(['Menos mal que volví a tiempo del mar.', 'Mi bote… ojalá aguante amarrado.'], sd('tt2')) : pick(['Ni se te ocurra salir.', 'Que pase pronto…', '¿Habrán vuelto todos del mar?'], sd('tt2'))));
  else if (s.tick - s.weather.lastStorm < 96 && s.weather.lastStorm > 0) add(2.2, both(pick(['¿Viste la tormenta?', 'Qué tormenta la de ayer, ¿eh?'], sd('tp')), stormAfter(s, B, sd)));
  else if (rain) add(2.5, both(pick(['¡Qué manera de llover!', 'Llueve y llueve…'], sd('ll')), A.know.has('agricultura') || B.know.has('agricultura') ? 'Mejor. La tierra lo necesita.' : pick(['Ojalá pare pronto.', 'Mejor, así no hay que regar.'], sd('ll2'))));
  if (H >= 21 || H < 4.5) add(2, both('Ya es tarde. Me voy a dormir.', pick(['Que descanses.', 'Hasta mañana.'], sd('n'))));
  if (H >= 5 && H < 8) add(1.4, both(pick(['¡Qué temprano!', 'Madrugaste, eh.'], sd('m')), pick(['El que madruga…', 'Hay mucho que hacer.'], sd('m2'))));
  // qué anda haciendo el otro
  const st = stepOf(B);
  if (st && !asleep(B) && st.op !== 'hablar' && st.op !== 'fogon' && isAdult(B)) add(2, both(pick(['¿Qué andás haciendo?', '¿En qué andás?'], sd('h')), haciendoText(s, B, A), 'n', secretOf(B) ? 'susurro' : 'n'));
  // el hambre
  if (A.needs.hambre > 0.65) {
    const has = (['pan', 'baya', 'grano', 'pescado'] as Item[]).find(it => (B.inv[it] ?? 0) > 0);
    add(1.6, both('Tengo un hambre…', B.needs.hambre > 0.6 ? 'Yo también. ¿Qué habrá de comer?' : has && near(B, A) ? `Pasá por casa, que hay ${ITEMS[has].label.toLowerCase()}.` : pick(['Hay frutos en el monte.', 'Andá a ver si queda algo en el mercado.'], sd('ham'))));
  }
  const grown = ageYears(A) >= 14;
  // el trabajo del otro
  const job = grown && B.job ? s.structById(B.job.at) : undefined;
  if (job && job.built) add(1.5, both(`¿Cómo va el trabajo en ${la(job.kind)}?`, B.needs.sueno > 0.6 ? 'Cansador. Hoy no doy más.' : B.lifeSat < 0.35 ? 'Ahí va. No es lo que soñaba.' : pick(['Mucho trabajo, pero bien.', 'Tranquilo. Hoy vino poca gente.', 'Bien. Me gusta lo que hago.'], sd('t'))));
  // su obra
  const own = grown ? s.structs.find(x => !x.built && x.owner === B.id) : undefined;
  if (own) add(2, both(own.kind === 'choza' ? '¿Cómo va tu casa?' : `¿Cómo va ${la(own.kind)}?`, own.progress < 0.3 ? 'Recién empiezo. Falta un montón.' : own.progress < 0.75 ? pick(['Ahí va. Me falta material.', 'Despacio, pero va.'], sd('o')) : '¡Ya casi! Me falta poco.', 'n', own.progress >= 0.75 ? 'feliz' : 'n'));
  // los chicos
  const kid = B.children.map(id => s.byId(id)).find(k => !!k && k.alive && ageYears(k) < 12);
  if (kid && grown && !kinish(A, kid)) add(1.6, both(`¿Y cómo está ${kid.name}?`, kidNews(s, kid, sd), 'n', 'feliz'));
  if (B.pregnant && grown) {
    const d = (s.tick - B.pregnant) / TPD;
    if (d > 12) add(2.2, both(B.partner === A.id ? '¿Cómo te sentís, amor?' : '¿Para cuándo el bebé?', d > 44 ? '¡Ya falta poco! Se mueve un montón.' : d > 26 ? 'Falta todavía. Pero ya se nota, ¿no?' : 'Falta, falta.', 'n', 'feliz'));
  }
  // la elección
  if (s.gov.electionOpen && s.gov.candidates.length && isAdult(A) && isAdult(B)) {
    const best = s.gov.candidates.includes(B.id) ? B : s.gov.candidates.map(id => s.byId(id)).filter((x): x is Agent => !!x && x.alive).sort((p, q) => peekOp(B, q.id).aff - peekOp(B, p.id).aff)[0];
    add(2.4, both('¿A quién vas a votar?', !best ? 'No sé todavía.' : best === B ? '¡A mí, obvio!' : `A ${best.name}. Me parece ${gx(best, 'el', 'la')} mejor.`));
  }
  // algo nuevo en la isla
  const fresh = s.structs.filter(x => x.built && x.done && s.tick - x.done < 6 * TPD && BUILD[x.kind].prestige >= 3 && x.kind !== 'choza').sort((p, q) => (q.done ?? 0) - (p.done ?? 0))[0];
  if (fresh && grown) add(1.8, both(`¿Viste ${la(fresh.kind)} ${BUILD[fresh.kind].fem ? 'nueva' : 'nuevo'}?`, pick([`¡Sí! Quedó ${BUILD[fresh.kind].fem ? 'hermosa' : 'hermoso'}.`, 'Sí. A ver si sirve para algo.', 'Todavía no. ¿Está lindo?'], sd('nuevo'))));
  if (grown) eraTalk(s, add, both, sd);
  // lo que sueña
  const pr = cg.projectOf(A, s);
  if (pr && isAdult(A)) add(1.2, both(`Algún día voy a ${cg.firstPerson(cg.dreamDo(pr.asp.label))}.`, near(B, A) ? '¡Ojalá! Te lo merecés.' : 'Ojalá.', 'feliz'));
  // los viejos fundadores
  if (A.bornTick < TPD * 2 && ageYears(A) > 45 && ageYears(B) < 30 && s.tick > 20 * 72 * TPD)
    add(1.5, both('Cuando llegamos, acá no había nada. Ni una casa.', pick(['¿Y cómo hacían?', '¡Contame cómo era!'], sd('v'))));
  if (!hadNews && isAdult(A) && isAdult(B)) add(1, both(pick(['¿Alguna novedad?', '¿Qué se cuenta?'], sd('nov')), pick(['Nada. Todo tranquilo.', 'Nada que no sepas.'], sd('nov2'))));
  if (!rain && H >= 8 && H < 19) add(0.8, both(pick(['Lindo día, ¿no?', 'Qué lindo está el día.'], sd('d')), pick(['Precioso.', 'Sí, da gusto.'], sd('d2'))));
  if (!opts.length) return;
  pickW(opts, sd('st')).run();
}
/** Lo nuevo de cada época, en boca de la gente. */
function eraTalk(s: Sim, add: (w: number, run: () => void) => void, both: (a: string, b: string, ta?: Tone, tb?: Tone) => () => void, sd: Sd) {
  const has = (k: SKind) => s.structs.some(x => x.built && x.kind === k);
  if (s.rocket.launches > 0 && s.tick - s.rocket.last < 8 * TPD) add(2.2, both('¿Viste el cohete? ¡Se fue hasta las estrellas!', pick(['¡Algún día me subo a uno!', 'Yo no me subo ni loco.'], sd('e1')), 'feliz', 'feliz'));
  if (has('laboratorio')) add(0.8, both('Dicen que en el laboratorio hay una máquina que piensa.', pick(['¿Y qué piensa?', 'Mientras no piense por mí…'], sd('e2'))));
  if (has('torre')) add(0.8, both('¿Escuchaste la radio anoche?', pick(['¡Sí! Qué cosa, oír voces de tan lejos.', 'No. ¿Qué dijeron?'], sd('e3'))));
  if (has('usina')) add(0.9, both('¿Viste que de noche ahora hay luz?', pick(['Es increíble. Como si fuera de día.', 'Mi abuela no lo hubiera creído.'], sd('e4'))));
  if (has('hospital')) add(0.6, both('En el hospital curan cosas que antes te mataban.', 'Por suerte. Antes uno no llegaba a viejo.'));
  if (has('fabrica')) add(0.7, both('Esa fábrica no para nunca.', pick(['Y cómo echa humo…', 'Pero da trabajo.'], sd('e5'))));
  if (has('universidad')) add(0.6, both('Mi sobrino estudia en la universidad.', '¡Mirá vos! Va a ser alguien.'));
  if (has('escuela') && !has('universidad')) add(0.6, both('Los chicos ya saben leer más que yo.', 'Es la escuela. Nosotros no tuvimos eso.'));
  if (has('mercado') && !has('fabrica')) add(0.6, both('Hoy en el mercado estaba todo carísimo.', pick(['Siempre lo mismo.', 'Será que hay poco.'], sd('e6'))));
}
function kidNews(s: Sim, k: Agent, sd: Sd): string {
  const y = ageYears(k);
  if (y < 1) return 'Ya gatea por toda la casa.';
  if (y < 3) return `Ya camina. Hay que perseguirl${o_(k)} todo el día.`;
  if (y < 6) return pick(['No para de preguntar cosas.', `Está terrible. ${gx(k, 'Un', 'Una')} diablit${o_(k)}.`], sd('k'));
  if (k.know.has('escritura')) return '¡Ya sabe leer! Me lee a mí.';
  const v = vocationName(k);
  return v && sd('k') % 2 ? `Bien. Dice que de grande quiere ser ${v}.` : 'Grande. Ya me ayuda en todo.';
}
function pickW<T extends { w: number }>(opts: T[], seed: number): T {
  const tot = opts.reduce((a, o) => a + o.w, 0);
  let r = (seed % 10007) / 10007 * tot;
  for (const o of opts) { r -= o.w; if (r <= 0) return o; }
  return opts[opts.length - 1];
}
