// Hablar con cualquiera, siendo otro. Lo que te contesta depende de quién sos para él (su pareja, su hijo, un amigo, el
// que le hizo daño, un desconocido), de cómo anda (con pena, enojado, muerto de sueño), de lo que sabe (las noticias que
// le llegaron) y de lo que está haciendo. Y lo que le decís pesa como entre ellos: lo que piensa de vos, lo que recuerda,
// lo que aprende, si te perdona, si te quiere.
import type { Sim } from './sim';
import { Agent, ageYears, isAdult, opinion, peekOp, nudge, remember, feel } from './agent';
import { clamp, TICKS_PER_DAY } from './core';
import { KNOW, KNOW_LIST, BUILD, ITEMS, Item, Know, add, canLearn } from './economy';
import * as nw from './news';
import * as cs from './conscience';
import * as soc from './society';
import * as cg from './cognition';
import { metLongEnough } from './landing';
import { giftFor, GIFT_NAME, adopt } from './mind';

/** Cómo se dice lo que se enseña: "a talar", "a usar la moneda", "ciencia"… */
const HOW: Record<Know, string> = {
  tala: 'a talar', carpinteria: 'carpintería', mamposteria: 'a trabajar la piedra', agricultura: 'a sembrar',
  panaderia: 'a hacer pan', herboristeria: 'a conocer las hierbas', medicina: 'a curar', comercio: 'a comerciar',
  moneda: 'a usar la moneda', gobierno: 'a gobernar', arquitectura: 'arquitectura', alfareria: 'a hacer vasijas',
  mineria: 'a sacar mineral', vidrieria: 'a hacer vidrio', herreria: 'a forjar', escritura: 'a leer y escribir',
  ciencia: 'ciencia', imprenta: 'a imprimir', vapor: 'cómo anda la máquina de vapor', hormigon: 'a hacer hormigón',
  medmoderna: 'medicina moderna', electricidad: 'electricidad', radio: 'cómo anda la radio', computacion: 'computación',
  robotica: 'robótica', cohetes: 'a hacer cohetes', fusion: 'cómo anda la fusión',
};
/** "Ya sabés usar la moneda" (saber va sin la "a"). */
const knows = (k: Know) => HOW[k].replace(/^a /, '');

const gx = (a: Agent, m: string, f: string) => (a.sex === 'f' ? f : m);
const cap = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const FOOD: Item[] = ['pan', 'baya', 'grano'];

/** De "tiene hambre; sueña con una casa" a "tengo hambre; sueño con una casa": lo que diría de sí. */
const L = 'A-Za-zÀ-ÿ';                                   // letras, con tildes (el \b de las expresiones no las ve)
const W = (w: string) => new RegExp(`(?<![${L}])(?:${w})(?![${L}])`, 'gi');
type Rule = [RegExp, string | ((...m: string[]) => string), boolean?];   // el tercero: es un verbo (puede ser de otro)
const YO: Rule[] = [
  [W('se muere de'), 'me muero de'], [W('no le perdona'), 'no le perdono'], [W('le da'), 'me da'], [W('le duele'), 'me duele'],
  [W('le toca'), 'me toca'], [W('le falta'), 'me falta'], [W('no le importa'), 'no me importa'], [W('nada le urge'), 'nada me urge'],
  [W('descansa'), 'descanso', true], [W('tiene que'), 'tengo que', true], [W('tiene'), 'tengo', true], [W('está'), 'estoy', true], [W('quieren'), 'queremos', true],
  [W('quiere'), 'quiero', true], [W('necesita'), 'necesito', true], [W('sueña'), 'sueño', true], [W('va muy'), 'voy muy', true], [W('no conoce'), 'no conozco'],
  [W('anda'), 'ando', true], [W('sigue'), 'sigo', true], [W('piensa'), 'pienso', true], [W('puede'), 'puedo', true], [W('espera'), 'espero', true], [W('no sabe'), 'no sé'],
  [W('extraña'), 'extraño', true], [W('teme'), 'temo', true], [W('sus'), 'mis'], [W('su'), 'mi'], [W('que (?:lo|la) respeten'), 'que me respeten'],
  // lo que le hicieron: "Mara lo ayudó" → "Mara me ayudó"; "vino a verlo" → "vino a verme"; "ganarse" → "ganarme"
  [W('(?:lo|la|le) ([a-zñ]+ó)'), (_m, v) => `me ${v}`],
  // "vino a agradecerle." → "vino a agradecerme." (sólo al final de la frase: "pedirle algo a Ana" es para Ana)
  [W('(agradecer|decir|pedir|dar|contar|preguntar|traer|llevar|mostrar|regalar|enseñar|avisar|explicar|prestar|devolver|pagar|hablar)le(?=[.,;:!?]|$)'), (_m, v) => `${v}me`], [W('le (dio|dijo|trajo|hizo|puso|vio)'), (_m, v) => `me ${v}`],
  [W('(ver|ayudar|cuidar|escuchar|visitar|saludar|buscar|consolar|abrazar|felicitar|defender|acompañar|curar|insultar|golpear|engañar|traicionar|dejar|salvar|perdonar|querer|conocer)(?:lo|la)'), (_m, v) => `${v}me`],
  [W('([a-zñ]+[aei]r)se'), (_m, v) => `${v}me`],
];
// el verbo es de otro si va después de un nombre ("Mara tiene hambre") o de "el perro"; no si va después de "No", "Hoy"…
const STARTERS = new Set(['No', 'Ya', 'Hoy', 'Ahora', 'Siempre', 'Nunca', 'También', 'Todavía', 'Aún', 'Igual', 'Tampoco', 'Pero', 'Y', 'Si', 'Cuando',
  'Porque', 'Como', 'Iba', 'Que', 'Nada', 'Algo', 'Mañana', 'Después', 'Antes', 'Desde', 'Hace', 'Sólo', 'Solo', 'Apenas', 'Casi', 'Así', 'Más', 'Menos']);
function otherSubject(s: string, at: number): boolean {
  const m = /([A-Za-zÀ-ÿ]+)\s*$/.exec(s.slice(0, at));
  if (!m) return false;
  const w = m[1];
  return /^(?:perro|perra|chico|chica|bebé|hijo|hija|nene|nena)$/i.test(w) || (/^[A-ZÁÉÍÓÚÑ]/.test(w) && !STARTERS.has(w));
}
export function yo(t: string): string {
  let out = t;
  // sin importar la mayúscula del principio: "Tiene hambre" → "Tengo hambre"
  for (const [re, to, verb] of YO) out = out.replace(re, (...m: unknown[]) => {
    const all = m as string[], at = m[m.length - 2] as unknown as number, str = m[m.length - 1] as string;
    if (verb && otherSubject(str, at)) return all[0];
    const r = typeof to === 'string' ? to : to(...all);
    return all[0][0] !== all[0][0].toLowerCase() ? r.charAt(0).toUpperCase() + r.slice(1) : r;
  });
  return cg.firstPerson(out);
}
/** Lo que dice de quien tiene enfrente, dicho a la cara: "un hijo de Nilo" → "un hijo tuyo"; "con Nilo" → "con vos". */
export function toYou(t: string, you: Agent): string {
  const n = you.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const NOUN = 'hijos?|hijas?|casa|taller|amig[oa]s?|parte|culpa|idea|mano|lado|voz|carta|regalo|perro|familia|nieto|nieta';
  return t
    .replace(new RegExp(`\\b(${NOUN})\\s+de\\s+${n}\\b`, 'g'), (_, w: string) => `${w} ${/as?$/.test(w) ? (w.endsWith('s') ? 'tuyas' : 'tuya') : w.endsWith('s') ? 'tuyos' : 'tuyo'}`)
    .replace(new RegExp(`\\b(con|de|a|para|por|sin|contra) ${n}\\b`, 'g'), '$1 vos')
    .replace(new RegExp(`\\b${n}\\b`, 'g'), 'vos');
}

/** Quién es el otro para vos (para quien vivís). */
export function relation(s: Sim, a: Agent, b: Agent): string {
  if (a.partner === b.id) return `tu ${gx(b, 'compañero', 'compañera')}`;
  if (a.children.includes(b.id)) return `tu ${gx(b, 'hijo', 'hija')}`;
  if (a.parents.includes(b.id)) return `tu ${gx(b, 'padre', 'madre')}`;
  if (a.parents.length && b.parents.some(p => a.parents.includes(p))) return `tu ${gx(b, 'hermano', 'hermana')}`;
  if (b.children.some(c => a.parents.includes(c))) return `tu ${gx(b, 'abuelo', 'abuela')}`;
  if (a.children.some(c => b.parents.includes(c))) return `tu ${gx(b, 'nieto', 'nieta')}`;
  const o = peekOp(a, b.id);
  if (a.grudge === b.id || o.aff < -0.4) return gx(b, 'alguien que no soportás', 'alguien que no soportás');
  if (o.aff > 0.45) return `${gx(b, 'tu amigo', 'tu amiga')}`;
  if (o.known > 0.12 || o.aff > 0.1) return gx(b, 'un conocido', 'una conocida');
  return gx(b, 'un desconocido', 'una desconocida');
}

export interface TalkLine { who: 'a' | 'b' | 'n'; text: string; }     // vos, el otro, lo que pasa (narración)
export interface TalkOpt { id: string; label: string; }

const asleep = (b: Agent) => b.plan?.steps[b.plan.i]?.op === 'dormir';
const kidAge = (b: Agent) => ageYears(b);

export class Talk {
  lines: TalkLine[] = [];
  done = false;
  private used = new Set<string>();
  private woke = false;
  constructor(private s: Sim, public a: Agent, public b: Agent) { this.open(); }

  private say(text: string) { this.lines.push({ who: 'b', text: `—${text}` }); }
  private me(text: string) { this.lines.push({ who: 'a', text: `—${text}` }); }
  private nar(text: string) { this.lines.push({ who: 'n', text }); }
  private hostile() { const o = peekOp(this.b, this.a.id); return this.b.grudge === this.a.id || o.aff < -0.4; }
  private afraid() { return peekOp(this.b, this.a.id).fear > 0.5; }
  private kin() {
    const { a, b } = this;
    return a.partner === b.id || a.children.includes(b.id) || a.parents.includes(b.id) || (a.parents.length > 0 && b.parents.some(p => a.parents.includes(p)));
  }
  /** Cómo le dice a quien vivís. */
  private callYou() {
    const { a, b } = this;
    if (b.partner === a.id) return b.emo.enojo > 0.45 && b.emo.about.enojo === a.id ? a.name : s2(['amor', 'mi vida', a.name], a.id + b.id);
    if (b.parents.includes(a.id)) return gx(a, 'pa', 'ma');
    if (b.children.includes(a.id)) return gx(a, 'hijo', 'hija');
    return a.name;
  }

  // ---------------------------------------------------------------- el saludo
  private open() {
    const { s, a, b } = this;
    const y = kidAge(b);
    if (asleep(b)) { this.nar(`${b.name} duerme${b.needs.sueno > 0.5 ? ' profundamente' : ''}.`); return; }
    if (y < 3) {
      this.nar(this.kin() ? `${b.name} te mira, te reconoce y se ríe con todo el cuerpo.` : `${b.name} te mira con ojos enormes.`);
      return;
    }
    this.met();
    const mood = b.emo, who = this.callYou();
    if (this.afraid()) { this.say(`N-no te acerqués…`); return; }
    if (this.hostile()) { this.say(s2([`¿Qué querés vos?`, `¿Y ahora qué?`, `No tengo nada que hablar con vos.`], b.id)); return; }
    const o = peekOp(b, a.id);
    const busy = b.plan?.steps[b.plan.i];
    const work = busy && ['talar', 'minar', 'obrar', 'turno', 'fabricar', 'forrajear', 'hierba'].includes(busy.op);
    let hi: string;
    if (y < 10) hi = b.parents.includes(a.id) ? `¡${cap(who)}! ¿Jugamos?` : o.known > 0.2 ? `¡Hola, ${a.name}!` : `¿Vos quién sos?`;
    else if (mood.pena > 0.45) hi = `Hola, ${who}…`;
    else if (b.partner === a.id) hi = s2([`¿Qué pasa, ${who}?`, `Hola, ${who}.`, `¿Todo bien, ${who}?`], s.day + b.id);
    else if (b.parents.includes(a.id)) hi = s2([`¡Hola, ${who}!`, `¿Qué hacés, ${who}?`], s.day + b.id);
    else if (b.children.includes(a.id)) hi = s2([`Hola, ${who}. ¿Comiste algo?`, `¿Cómo estás, ${who}?`], s.day + b.id);
    else if (o.aff > 0.45) hi = s2([`¡Eh, ${a.name}! ¿Cómo andás?`, `¡${a.name}! Justo pensaba en vos.`, `¡Qué decís, ${a.name}!`], s.day + b.id);
    else if (o.known > 0.25) hi = s2([`Hola, ${a.name}.`, `Buenas, ${a.name}.`], s.day + b.id);
    else hi = `Buenas. No nos conocemos mucho, ¿no? Soy ${b.name}${b.role !== 'plebeyo' ? `, ${b.role}` : ''}.`;
    if (work && busy) hi += ` (Sin dejar de ${busy.label.replace(/^ir a /, '')}.)`;
    else if (b.needs.sueno > 0.8) hi += ' (Bosteza.)';
    this.say(hi);
  }
  /** Al primer cruce: se conocen un poco más, y se les van las ganas de estar solos. */
  private met() {
    const { s, a, b } = this;
    const oa = opinion(a, b.id), ob = opinion(b, a.id);
    oa.known = Math.min(1, oa.known + 0.2); ob.known = Math.min(1, ob.known + 0.2);
    a.needs.social = clamp(a.needs.social - 0.2, 0, 1); b.needs.social = clamp(b.needs.social - 0.15, 0, 1);
    a.lastTalk = s.tick; b.lastTalk = s.tick; a.lastTalkWith = b.id; b.lastTalkWith = a.id;
    if (!this.hostile()) { nudge(a, b.id, { aff: 0.02, trust: 0.01 }); nudge(b, a.id, { aff: 0.02, trust: 0.01 }); }
  }

  // ------------------------------------------------------------ lo que podés decir
  options(): TalkOpt[] {
    const { s, a, b } = this;
    const out: TalkOpt[] = [];
    const add = (id: string, label: string) => { if (!this.used.has(id)) out.push({ id, label }); };
    const y = kidAge(b);
    if (this.done) return out;
    if (asleep(b) && !this.woke) {
      add('despertar', `Despertar${gx(b, 'lo', 'la')}`);
      out.push({ id: 'chau', label: `Dejar${gx(b, 'lo', 'la')} dormir` });
      return out;
    }
    if (y < 3) {
      if (this.kin() || isAdult(a)) add('upa', 'Hacerle upa');
      out.push({ id: 'chau', label: 'Seguir' });
      return out;
    }
    if (this.afraid()) { add('calma', 'Tranquilo, no te voy a hacer nada'); out.push({ id: 'chau', label: 'Irte' }); return out; }
    add('como', '¿Cómo andás?');
    if (y >= 5) add('nuevas', '¿Qué hay de nuevo?');
    if ([...a.heard.keys()].some(id => !b.heard.has(id))) add('contar', 'Te cuento algo…');
    if (b.plan) add('haciendo', '¿Qué andás haciendo?');
    if (nw.knowsGrief(s, a, b)) add('pesame', 'Lo siento mucho');
    const teach = KNOW_LIST.filter(k => b.know.has(k) && !a.know.has(k) && canLearn(a.know, k) && k !== 'escritura');
    if (teach.length && y >= 12) add('aprender', `¿Me enseñás ${HOW[a.learning.size && teach.find(k => a.learning.has(k)) || teach[0]]}?`);
    const give = KNOW_LIST.filter(k => a.know.has(k) && !b.know.has(k) && canLearn(b.know, k) && k !== 'escritura');
    if (give.length && ageYears(a) >= 12) add('ensenar', `Enseñarle ${HOW[give.find(k => b.learning.has(k)) ?? give[0]]}`);
    if (a.needs.hambre > 0.4 && FOOD.some(it => (b.inv[it] ?? 0) > 0)) add('comida', '¿Me convidás algo de comer?');
    if (a.coins < 6 && b.coins >= 12 && isAdult(b)) add('monedas', '¿Me prestás unas monedas?');
    const gift = giftFor(a);
    if (gift) add('regalo', `Darle ${GIFT_NAME[gift] ?? ITEMS[gift].label.toLowerCase()}`);
    const falta = a.faltas.find(f => f.to === b.id);
    if (falta) add('perdon', `Perdoname por ${falta.why}`);
    if ((a.grudge === b.id || (a.emo.enojo > 0.35 && a.emo.about.enojo === b.id)) && !this.hostile()) add('reclamo', 'Tenemos que hablar de lo que hiciste');
    if (peekOp(a, b.id).aff < -0.3 && y >= 12) add('insulto', `Insultar${gx(b, 'lo', 'la')}`);
    // el amor
    const free = !a.partner && !b.partner && a.sex !== b.sex && isAdult(a) && isAdult(b) && ageYears(a) < 55 && ageYears(b) < 55;
    if (free && !this.kin() && !this.hostile()) add('gusta', 'Decirle que te gusta');
    if (a.partner === b.id) {
      add('quiero', 'Te quiero');
      const mother = a.sex === 'f' ? a : b;
      if (s.canConceive(mother) && ageYears(a) >= 18) add('hijo', '¿Buscamos un hijo?');
    }
    // el trabajo y la política
    const shop = s.structs.find(st => st.built && st.owner === b.id && BUILD[st.kind].produce && !BUILD[st.kind].public && st.workers.length < 3);
    if (shop && !a.job && isAdult(a) && a.id !== b.id) add('empleo', `¿Necesitás a alguien en ${la(shop.kind)}?`);
    if (s.gov.electionOpen && s.gov.candidates.includes(a.id) && b.id !== a.id && isAdult(b)) add('voto', 'Votame');
    if (y < 12 && y >= 3) add('jugar', '¿Jugamos?');
    out.push({ id: 'chau', label: 'Chau' });
    return out;
  }

  // ------------------------------------------------------------ y lo que pasa
  /** Lo que decís de verdad cuando elegís una acción ("Darle pan" → "Tomá, te traje pan."). */
  private spoken(id: string, label: string): string {
    switch (id) {
      case 'ensenar': return `Vení, que te enseño ${label.replace(/^Enseñarle /, '')}.`;
      case 'regalo': return `Tomá, te traje ${label.replace(/^Darle /, '')}.`;
      case 'insulto': return s2(['¡Sos un inútil!', '¡No servís para nada!', '¡Andate a freír churros!'], this.s.tick + this.b.id);
      case 'gusta': return 'Me gustás.';
      default: return label;
    }
  }
  pick(id: string) {
    const { s, a, b } = this;
    const opt = this.options().find(o => o.id === id);
    if (!opt) return;
    this.used.add(id);
    if (id !== 'chau' && id !== 'despertar' && id !== 'upa') this.me(this.spoken(id, opt.label));
    const o = opinion(b, a.id);
    switch (id) {
      case 'chau': {
        if (!asleep(b) || this.woke) this.say(this.hostile() ? '…' : kidAge(b) < 10 ? '¡Chau!' : s2(['Nos vemos.', 'Chau, cuidate.', 'Hasta luego.'], s.tick + b.id));
        this.done = true; return;
      }
      case 'despertar': {
        this.woke = true;
        this.nar(`${gx(b, 'Lo', 'La')} sacudís despacio. ${b.name} abre los ojos.`);
        if (b.plan) b.plan = null;
        b.holdUntil = s.tick + 4;
        const close = a.partner === b.id || b.parents.includes(a.id) || b.children.includes(a.id);
        if (!close) { nudge(b, a.id, { aff: -0.04 }); this.say(`¿Qué pasa? ¿Se quema algo?`); }
        else this.say(b.needs.sueno > 0.5 ? `Mmm… ¿qué hora es?` : `¿Qué pasó?`);
        this.met();
        return;
      }
      case 'upa': {
        b.needs.social = clamp(b.needs.social - 0.4, 0, 1);
        feel(a, 'alegria', 0.08, `tuvo a ${b.name} a upa`);
        this.nar(`${gx(b, 'Lo', 'La')} levantás. ${b.name} se te agarra del pelo y se ríe.`);
        return;
      }
      case 'calma': {
        nudge(b, a.id, { fear: -0.15, aff: 0.02 });
        this.say(o.fear > 0.5 ? 'Bueno… si vos lo decís.' : 'Está bien.');
        return;
      }
      case 'como': return this.howAreYou();
      case 'nuevas': {
        const told = nw.tellSome(s, b, a, 2);
        if (!told.length) { this.say(s2(['Nada que no sepas.', 'Todo tranquilo, por suerte.', 'No me enteré de nada.'], s.tick)); return; }
        for (const n of told) this.say(`¿Supiste? ${cap(n.text)}.`);
        return;
      }
      case 'contar': {
        const told = nw.tellSome(s, a, b, 1);
        if (!told.length) { this.say('Eso ya lo sabía.'); return; }
        const n = told[0];
        this.nar(`Le contás que ${n.text}.`);
        const mine = n.ids.includes(b.id) || n.who2 === b.id || n.who === b.id;
        const r: Record<string, string> = {
          muerte: mine ? '¡No! No puede ser…' : '¡Qué triste! No sabía nada.', nacimiento: '¡Qué lindo! Hay que ir a verlo.',
          enfermo: 'Pobre… a ver si pasamos a verlo.', pareja: '¡Mirá vos! Ya me lo veía venir.', incendio: '¡Pobre gente! ¿Se salvó algo?',
          robo: '¡Qué barbaridad! Hay que cuidarse.', pelea: 'Siempre lo mismo con esa gente.', logro: '¡Bien por ahí!',
          eleccion: 'A ver qué hace ahora.', rescate: '¡Qué suerte que llegaron a tiempo!', perdido: '¿Y lo encontraron?', llegada: '¿Alguien nuevo? ¿De dónde?',
        };
        this.say(r[n.kind] ?? '¿En serio?');
        nudge(b, a.id, { trust: 0.02 });
        return;
      }
      case 'haciendo': {
        const st = b.plan?.steps[b.plan.i];
        const why = b.plan ? toYou(yo(cg.explain(b, s, b.plan.goal)), a) : '';
        this.say(`${st ? doing(st.label) : 'Nada'}. ${why ? `${cap(why)}.` : ''}`.trim());
        return;
      }
      case 'pesame': {
        const n = nw.knowsGrief(s, a, b);
        b.emo.pena = Math.max(0, b.emo.pena - 0.14 - a.traits.empatia * 0.08);
        nudge(b, a.id, { aff: 0.1, trust: 0.06 });
        cs.grateful(s, b, a.id, `${a.name} le dio el pésame`, 0.12);
        remember(b, s.tick, `${a.name} me dio el pésame${n ? ` (${n.text})` : ''}`, 0.5, a.id);
        cg.think(b, s, `${a.name} me dio el pésame. Se agradece.`);
        this.say(s2(['Gracias. Todavía no lo puedo creer.', 'Gracias… Se extraña mucho.', 'Gracias por venir a decírmelo.'], b.id));
        return;
      }
      case 'aprender': {
        if (o.aff < -0.2) { this.say('Arreglate.'); return; }
        const before = new Map(a.learning), had = new Set(a.know);
        soc.teachKnowledge(s, b, a);
        const got = [...a.know].find(k => !had.has(k));
        if (got) { this.say(`¡Ya está! Ahora sabés ${knows(got)} tan bien como yo.`); return; }
        const k = [...a.learning.keys()].find(k2 => (a.learning.get(k2) ?? 0) > (before.get(k2) ?? 0)) as Know | undefined;
        if (k) this.say(`Mirá, se hace así… (Vas aprendiendo ${HOW[k]}: ${Math.round((a.learning.get(k) ?? 0) * 100)}%.)`);
        else this.say('Otro día, que ahora no me da la cabeza.');
        return;
      }
      case 'ensenar': {
        const before = new Map(b.learning), had = new Set(b.know);
        soc.teachKnowledge(s, a, b);
        const got = [...b.know].find(k => !had.has(k));
        if (got) { this.say(`¡Ahora lo entiendo! Gracias, ${a.name}.`); return; }
        const k = [...b.learning.keys()].find(k2 => (b.learning.get(k2) ?? 0) > (before.get(k2) ?? 0)) as Know | undefined;
        this.say(k ? `Creo que voy entendiendo… (${KNOW[k].label}: ${Math.round((b.learning.get(k) ?? 0) * 100)}%.)` : 'No sé si me da la cabeza para eso.');
        return;
      }
      case 'comida': {
        const it = FOOD.find(x => (b.inv[x] ?? 0) > 0);
        if (!it) { this.say('No tengo nada, perdoná.'); return; }
        const will = this.kin() ? 1 : b.traits.empatia * 0.6 + o.aff * 0.6 - b.traits.codicia * 0.4 + ((b.inv[it] ?? 0) > 6 ? 0.3 : 0);
        if (will < 0.32) { this.say(s2(['No me sobra nada, perdoná.', 'Lo justo tengo para los míos.'], b.id)); return; }
        const n = Math.min(b.inv[it] ?? 0, it === 'pan' ? 2 : 3);
        add(b.inv, it, -n); add(a.inv, it, n);
        nudge(a, b.id, { aff: 0.08, trust: 0.04, debt: 3 }); nudge(b, a.id, { aff: 0.02 });
        remember(a, s.tick, `${b.name} me convidó ${ITEMS[it].label.toLowerCase()} cuando tenía hambre`, 0.45, b.id);
        this.say(`Tomá, ${n === 1 ? 'un poco de' : ''}${ITEMS[it].label.toLowerCase()}. Comé tranquil${gx(a, 'o', 'a')}.`);
        return;
      }
      case 'monedas': {
        const will = this.kin() ? 0.9 : b.traits.empatia * 0.5 + o.trust * 0.7 + o.aff * 0.3 - b.traits.codicia * 0.5;
        if (will < 0.35) { this.say(s2(['Las monedas no crecen en los árboles.', 'Ahora no puedo, de verdad.'], b.id)); return; }
        const n = Math.min(5, Math.floor(b.coins / 3));
        b.coins -= n; a.coins += n;
        nudge(a, b.id, { aff: 0.06, debt: n }); nudge(b, a.id, { debt: -n });
        remember(a, s.tick, `${b.name} me prestó ${n} monedas`, 0.45, b.id);
        this.say(`Tomá ${n}. Me las devolvés cuando puedas.`);
        return;
      }
      case 'regalo': {
        const gift = giftFor(a);
        if (!gift) return;
        const n = gift === 'grano' || gift === 'baya' ? 3 : gift === 'pan' ? 2 : 1;
        add(a.inv, gift, -n); add(b.inv, gift, n);
        const what = GIFT_NAME[gift] ?? ITEMS[gift].label.toLowerCase();
        nudge(b, a.id, { aff: 0.12, trust: 0.06, debt: 3 }); nudge(a, b.id, { aff: 0.04, debt: -10 });
        a.duties = a.duties.filter(d => !(d.kind === 'agradecer' && d.who === b.id));
        feel(b, 'alegria', 0.12, `${a.name} le trajo ${what}`, a.id);
        remember(b, s.tick, `${a.name} me regaló ${what}`, 0.5, a.id);
        cg.think(b, s, `${a.name} me trajo ${what}. No hacía falta.`);
        this.say(s2(['¡Gracias! No hacía falta.', '¡Ay, qué bueno! Gracias.', 'Te lo agradezco de verdad.'], s.tick + b.id));
        return;
      }
      case 'perdon': {
        cs.apologize(s, a, b, '');
        const last = a.mem[a.mem.length - 1]?.text ?? '';
        this.say(/y me perdonó/.test(last) ? s2(['Está bien. Cualquiera se equivoca.', 'Ya está. Olvidate.'], b.id) : s2(['No es tan fácil.', 'Que no creas que me olvido así nomás.'], b.id));
        return;
      }
      case 'reclamo': {
        const f = b.faltas.find(x => x.to === a.id);
        if (f && (b.traits.empatia > 0.45 || s.rng.chance(0.4))) {
          cs.apologize(s, b, a, '');
          if (a.grudge === b.id) a.grudge = 0;
          a.emo.enojo *= 0.5;
          this.say('Tenés razón. Me porté mal. Perdoname.');
        } else {
          nudge(b, a.id, { aff: -0.05 });
          feel(b, 'enojo', 0.1, `${a.name} le vino a reclamar`, a.id);
          this.say(s2(['¿Yo? Fijate vos lo que hacés.', 'No sé de qué me hablás.'], b.id));
        }
        return;
      }
      case 'insulto': {
        nudge(b, a.id, { aff: -0.2, trust: -0.1 });
        feel(b, 'enojo', 0.3, `${a.name} ${gx(b, 'lo', 'la')} insultó`, a.id);
        remember(b, s.tick, `${a.name} me insultó`, 0.6, a.id);
        cs.wrong(s, a, b.id, `insultó a ${b.name}`, 'haberle dicho lo que le dije', 0.25, 'No tendría que haberle dicho eso.');
        if (b.traits.agresion > 0.55 && ageYears(b) >= 14 && s.rng.chance(0.5)) {
          this.say('¡Ahora vas a ver!');
          soc.fight(s, b, a, 'por un insulto');
          this.nar('Se te viene encima. Hay empujones y golpes.');
          this.done = true;
        } else this.say(s2(['Vos sabrás.', 'Mejor andate.', 'Eso no te lo voy a olvidar.'], b.id));
        return;
      }
      case 'gusta': {
        if (!metLongEnough(s, a, b)) { this.say('Si apenas nos conocemos…'); nudge(b, a.id, { aff: 0.02 }); return; }
        const oa = opinion(a, b.id);
        const charm = a.skills.retorica * 0.15 + (a.health > 0.7 ? 0.05 : 0);
        if (o.aff + charm > 0.32 && oa.aff > 0.2) {
          a.partner = b.id; b.partner = a.id;
          if (a.sex === 'f') a.house = b.house; else b.house = a.house;
          if (!a.home && b.home) a.home = b.home; else if (!b.home && a.home) b.home = a.home;
          s.log(`${a.name} y ${b.name} se juran compañía`, 'social');
          s.coupled(a, b);
          feel(a, 'alegria', 0.35, `${b.name} le dijo que sí`, b.id); feel(b, 'alegria', 0.3, `${a.name} le dijo que le gusta`, a.id);
          this.say('Yo también siento algo por vos. Hace rato.');
          this.nar(`Desde hoy, ${b.name} es tu ${gx(b, 'compañero', 'compañera')}.`);
        } else if (o.aff > 0.1) {
          nudge(b, a.id, { aff: 0.05 });
          this.say('Me caés bien… Dame tiempo.');
        } else {
          feel(a, 'pena', 0.15, `${b.name} le dijo que no`, b.id);
          this.say('Mirá… no. Perdoname.');
        }
        return;
      }
      case 'quiero': {
        if (b.emo.enojo > 0.45 && b.emo.about.enojo === a.id) { this.say('Mm… ahora no.'); return; }
        nudge(b, a.id, { aff: 0.05, trust: 0.02 }); nudge(a, b.id, { aff: 0.03 });
        feel(b, 'alegria', 0.08, `${a.name} le dijo que ${gx(b, 'lo', 'la')} quiere`, a.id);
        this.say(s2(['Y yo a vos.', 'Ya lo sé, tont' + gx(a, 'o', 'a') + '. Yo también.', 'Yo más.'], s.tick + b.id));
        return;
      }
      case 'hijo': {
        if (o.aff < 0.3) { this.say('Ahora no es momento…'); return; }
        this.say('Sí… Vamos a casa.');
        adopt(b, s, 'hijo');
        if (!adopt(a, s, 'hijo')) this.nar('Ahora no se puede.');
        this.done = true;
        return;
      }
      case 'empleo': {
        const shop = s.structs.find(st => st.built && st.owner === b.id && BUILD[st.kind].produce && !BUILD[st.kind].public && st.workers.length < 3);
        if (!shop) { this.say('Ya tengo gente.'); return; }
        if (o.aff < -0.25 || o.fear > 0.5) { this.say('No, gracias.'); remember(a, s.tick, `${b.name} me negó trabajo`, 0.5, b.id); return; }
        a.job = { at: shop.id, wage: 3 }; shop.workers.push(a.id); a.seen.add(shop.id);
        nudge(a, b.id, { aff: 0.1, trust: 0.08, debt: 5 });
        s.log(`${b.name} emplea a ${a.name} (${BUILD[shop.kind].label.toLowerCase()})`, 'good');
        this.say(`¡Justo! Empezás cuando quieras en ${la(shop.kind)}.`);
        return;
      }
      case 'voto': {
        const before = b.votedFor;
        soc.campaign(s, a, b);
        this.say(before ? 'Yo ya voté.' : b.votedFor === a.id ? 'Tenés mi voto.' : 'Lo voy a pensar.');
        return;
      }
      case 'jugar': {
        b.needs.social = clamp(b.needs.social - 0.35, 0, 1); a.needs.social = clamp(a.needs.social - 0.2, 0, 1);
        feel(b, 'alegria', 0.15, `jugó con ${a.name}`, a.id); nudge(b, a.id, { aff: 0.08 });
        b.holdUntil = s.tick + 3;
        this.nar(s2([`Juegan a la mancha hasta quedarse sin aire.`, `${b.name} te enseña un juego que inventó.`, `Juegan a las escondidas; ${b.name} se esconde siempre en el mismo lugar.`], s.tick));
        return;
      }
    }
  }
  /** "¿Cómo andás?": cómo anda de verdad (con quien confía) y, si anda mal, que lo escuchen le hace bien. */
  private howAreYou() {
    const { s, a, b } = this;
    const o = peekOp(b, a.id), open = o.trust > 0.15 || this.kin() || o.aff > 0.3;
    const n = b.needs;
    const body = n.hambre > 0.7 ? 'Con un hambre bárbara.' : n.sed > 0.7 ? 'Muerto de sed.' : n.sueno > 0.75 ? `Muert${gx(b, 'o', 'a')} de sueño.` : n.dolor > 0.4 ? 'Me duele todo.' : '';
    if (!open) { this.say(`Bien, bien. ${body}`.trim()); return; }
    const mood = cg.moodText(b, s);
    let line = `Ando ${toYou(yo(mood), a)}.`;
    if (/^tranquil/.test(mood)) line = s2(['Bien, tranquil' + gx(b, 'o', 'a') + '.', 'Ahí ando. No me quejo.'], s.day + b.id);
    this.say(`${line} ${body}`.trim());
    if (b.emo.pena > 0.4 && o.aff > 0.05) {                                // que lo escuchen le hace bien
      b.emo.pena = Math.max(0, b.emo.pena - 0.12 - a.traits.empatia * 0.1);
      nudge(b, a.id, { aff: 0.08, trust: 0.05 }); nudge(a, b.id, { aff: 0.03 });
      cs.grateful(s, b, a.id, `${a.name} ${gx(b, 'lo', 'la')} escuchó`, 0.1);
      remember(b, s.tick, `${a.name} me escuchó cuando andaba mal`, 0.5, a.id);
      this.say('Gracias por preguntar. Me hace bien hablar.');
    }
    const p = b.aspir[0];
    if (p && o.aff > 0.3 && s.rng.chance(0.5)) this.say(`¿Sabés qué quiero? ${cap(yo(cg.dreamDo(p.label)))}. Algún día.`);
  }
}

// "ir al pozo" → "Voy al pozo"; "trabajar en su taller" → "Trabajo en mi taller"
const VERB: Record<string, string> = {
  ir: 'voy', volver: 'vuelvo', llevar: 'llevo', buscar: 'busco', trabajar: 'trabajo', dormir: 'duermo', comer: 'como', descansar: 'descanso',
  juntar: 'junto', talar: 'talo', cortar: 'corto', recoger: 'recojo', beber: 'tomo', cenar: 'ceno', estudiar: 'estudio', cuidar: 'cuido',
  visitar: 'visito', acompañar: 'acompaño', esperar: 'espero', hacer: 'hago', construir: 'construyo', vender: 'vendo', comprar: 'compro',
  tomar: 'tomo', curarse: 'me curo', reposar: 'reposo', guardar: 'guardo', sacar: 'saco', entregar: 'entrego', jugar: 'juego', charlar: 'charlo',
  hablar: 'hablo', rebuscar: 'rebusco', escuchar: 'escucho', recorrer: 'recorro', urdir: 'urdo', aguantar: 'aguanto', llenar: 'lleno',
  apagar: 'apago', cargar: 'cargo', fabricar: 'fabrico', picar: 'pico', excavar: 'excavo', cavar: 'cavo', patrullar: 'patrullo', gobernar: 'gobierno',
  votar: 'voto', atizar: 'atizo', alimentar: 'alimento', pedir: 'pido', devolver: 'devuelvo', reclamar: 'reclamo', ayudar: 'ayudo', mudarse: 'me mudo',
  enseñar: 'enseño', aprender: 'aprendo', rezar: 'rezo', llorar: 'lloro', sentarse: 'me siento', calentarse: 'me caliento', echarse: 'me echo',
};
export function doing(label: string): string {
  const t = cg.firstPerson(label.trim());
  const m = /^(\S+)(.*)$/.exec(t);
  if (m && VERB[m[1]]) return cap(`${VERB[m[1]]}${m[2]}`);
  return cap(t);
}
/** Una de varias, fija para una misma situación (que no cambie si se vuelve a leer). */
function s2(opts: string[], seed: number) { return opts[Math.abs(Math.floor(seed)) % opts.length]; }
const la = (k: string) => `${BUILD[k as keyof typeof BUILD].fem ? 'la' : 'el'} ${BUILD[k as keyof typeof BUILD].label.toLowerCase()}`;
/** Para que el otro se quede quieto mirándote mientras charlan. */
export function holdFace(s: Sim, a: Agent, b: Agent) {
  b.holdUntil = Math.max(b.holdUntil, s.tick + 2);
  if (b.plan?.steps[b.plan.i]?.op !== 'dormir') { b.facing = Math.atan2(a.z - b.z, a.x - b.x); b.moving = 0; }
  a.facing = Math.atan2(b.z - a.z, b.x - a.x);
}
export const TALK_RANGE = 2.6;
export const TICKS_A_DAY = TICKS_PER_DAY;
