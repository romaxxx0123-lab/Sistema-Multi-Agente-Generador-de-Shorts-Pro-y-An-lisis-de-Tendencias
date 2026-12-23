// Cómo se dicen las cosas. Lo que el juego sabe de alguien está anotado en tercera persona ("terminó la casa",
// "Kael vino a agradecerle", "tiene hambre"); acá se lo pasa a la primera ("terminé la casa", "Kael vino a
// agradecerme", "tengo hambre"), se lo dice a la cara ("un hijo de Nilo" → "un hijo tuyo"), y se dice cuándo
// pasó como lo diría cualquiera ("recién", "esta mañana", "anoche", "el otro día").
import type { Sim } from './sim';
import type { Agent } from './agent';
import { BUILD, Know } from './economy';
import { dayOf, hourOf } from './core';
import * as cg from './cognition';

export const gx = (a: Agent, m: string, f: string) => (a.sex === 'f' ? f : m);
/** La terminación que concuerda: "cansad" + o_(b). */
export const o_ = (a: Agent) => gx(a, 'o', 'a');
export const lo = (a: Agent) => gx(a, 'lo', 'la');
export const cap = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
export const low = (t: string) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);

/** Un número fijo para una misma situación (el día, la gente, el tema): no cambia al releer, sí de un día a otro. */
export function seedOf(...xs: (number | string)[]): number {
  let h = 2166136261;
  for (const x of xs) {
    const str = String(x);
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= 0x9e; h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
/** Una de varias maneras de decirlo, fija para esa situación. */
export function pick<T>(opts: T[], ...xs: (number | string)[]): T { return opts[seedOf(...xs) % opts.length]; }
/** Una de varias, fija para una misma semilla (la forma vieja, con un número). */
export function s2(opts: string[], seed: number) { return opts[Math.abs(Math.floor(seed)) % opts.length]; }

/** Cómo se dice lo que se enseña: "a talar", "a usar la moneda", "ciencia"… */
export const HOW: Record<Know, string> = {
  tala: 'a talar', carpinteria: 'carpintería', mamposteria: 'a trabajar la piedra', agricultura: 'a sembrar',
  panaderia: 'a hacer pan', herboristeria: 'a conocer las hierbas', medicina: 'a curar', comercio: 'a comerciar',
  moneda: 'a usar la moneda', gobierno: 'a gobernar', arquitectura: 'arquitectura', alfareria: 'a hacer vasijas',
  mineria: 'a sacar mineral', vidrieria: 'a hacer vidrio', herreria: 'a forjar', escritura: 'a leer y escribir',
  ciencia: 'ciencia', imprenta: 'a imprimir', vapor: 'cómo anda la máquina de vapor', hormigon: 'a hacer hormigón',
  medmoderna: 'medicina moderna', electricidad: 'electricidad', radio: 'cómo anda la radio', computacion: 'computación',
  robotica: 'robótica', cohetes: 'a hacer cohetes', fusion: 'cómo anda la fusión',
};
/** "Ya sabés usar la moneda" (saber va sin la "a"). */
export const knowsHow = (k: Know) => HOW[k].replace(/^a /, '');

/** "el taller", "la panadería". */
export const la = (k: string) => `${BUILD[k as keyof typeof BUILD].fem ? 'la' : 'el'} ${BUILD[k as keyof typeof BUILD].label.toLowerCase()}`;
/** "en el taller", "en la panadería". */
export const enLa = (k: string) => `en ${la(k)}`;

// ------------------------------------------------------------------ de tercera a primera persona
const L = 'A-Za-zÀ-ÿ';                                   // letras, con tildes (el \b de las expresiones no las ve)
const W = (w: string) => new RegExp(`(?<![${L}])(?:${w})(?![${L}])`, 'gi');
type Rule = [RegExp, string | ((...m: string[]) => string), boolean?];   // el tercero: es un verbo (puede ser de otro)
const YO: Rule[] = [
  [W('se muere de'), 'me muero de'], [W('no le perdona'), 'no le perdono'], [W('le da'), 'me da'], [W('le duele'), 'me duele'],
  [W('le toca'), 'me toca'], [W('le falta'), 'me falta'], [W('no le importa'), 'no me importa'], [W('nada le urge'), 'nada me urge'],
  [W('le vino'), 'me vino'], [W('que le trae'), 'que me trae'], [W('que le gusta(?=[.,;:!?]|$)'), 'que le gusto'],
  [W('hablando mal de (?:él|ella)'), 'hablando mal de mí'], [W(', (?:él|ella) también'), ', yo también'],
  [W('que no llegó a nada'), 'que no llegué a nada'], [W('que se casó'), 'que me casé'],
  [W('descansa'), 'descanso', true], [W('tiene que'), 'tengo que', true], [W('tiene'), 'tengo', true], [W('está'), 'estoy', true], [W('quieren'), 'queremos', true],
  [W('va a'), 'voy a', true], [W('suyo'), 'mío'], [W('suya'), 'mía'], [W('quiere'), 'quiero', true], [W('necesita'), 'necesito', true], [W('sueña'), 'sueño', true], [W('va muy'), 'voy muy', true], [W('no conoce'), 'no conozco'],
  [W('anda'), 'ando', true], [W('sigue'), 'sigo', true], [W('piensa'), 'pienso', true], [W('puede'), 'puedo', true], [W('espera'), 'espero', true], [W('no sabe'), 'no sé'],
  [W('extraña'), 'extraño', true], [W('teme'), 'temo', true], [W('siente'), 'siento', true], [W('sus'), 'mis'], [W('su'), 'mi'], [W('que (?:lo|la) respeten'), 'que me respeten'],
  // lo que le hicieron: "Mara lo ayudó" → "Mara me ayudó" (no "Haro le pegó a Ibon": eso es entre otros)
  [W('(?:lo|la|le) ([a-zñ]+ó)(?! a [A-ZÁÉÍÓÚÑ])'), (_m, v) => `me ${v}`],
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
/** De "tiene hambre; sueña con una casa" a "tengo hambre; sueño con una casa": lo que diría de sí. */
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
// lo que hizo él mismo, en pasado: "terminó la casa" → "terminé la casa" (pero "ganó Eneko" o "nació su hijo" son de otro)
const PRET: Record<string, string> = {
  terminó: 'terminé', cumplió: 'cumplí', descubrió: 'descubrí', perdió: 'perdí', renunció: 'renuncié', discutió: 'discutí', jugó: 'jugué',
  oyó: 'oí', pasó: 'pasé', hizo: 'hice', tuvo: 'tuve', vio: 'vi', sintió: 'sentí', encendió: 'encendí', aprendió: 'aprendí', compró: 'compré',
  vendió: 'vendí', consiguió: 'conseguí', ganó: 'gané', levantó: 'levanté', salvó: 'salvé', ayudó: 'ayudé', encontró: 'encontré',
  buscó: 'busqué', llegó: 'llegué', volvió: 'volví', pudo: 'pude', fue: 'fui', dijo: 'dije', trajo: 'traje', dio: 'di', puso: 'puse',
  supo: 'supe', quiso: 'quise', estuvo: 'estuve', talló: 'tallé', cantó: 'canté', soñó: 'soñé', construyó: 'construí', abrió: 'abrí',
  perdonó: 'perdoné', prometió: 'prometí', enseñó: 'enseñé', curó: 'curé', durmió: 'dormí', comió: 'comí', trabajó: 'trabajé',
};
const REFL: Record<string, string> = {
  'se unió': 'me uní', 'se acordó': 'me acordé', 'se casó': 'me casé', 'se enojó': 'me enojé', 'se peleó': 'me peleé', 'se mudó': 'me mudé',
  'se quedó': 'me quedé', 'se lastimó': 'me lastimé', 'se curó': 'me curé', 'se enfermó': 'me enfermé', 'se perdió': 'me perdí',
  'se juntó': 'me junté', 'se torció': 'me torcí', 'se cayó': 'me caí', 'se asustó': 'me asusté',
  'se hizo': 'me hice', 'se volvió': 'me volví', 'se fue': 'me fui', 'se crió': 'me crié', 'se acostumbró': 'me acostumbré',
};
/** El "por qué" de un ánimo, dicho por el mismo que lo siente: "terminó la casa" → "terminé la casa";
 *  "se le quemó la casa" → "se me quemó la casa"; "Kael vino a agradecerle" → "Kael vino a agradecerme". */
export function selfWhy(why: string): string {
  let t = why.trim();
  t = t.replace(/^se le /, 'se me ').replace(/^les contó/, 'les conté').replace(/^(lo|la) (vieron|eligieron|encontraron|llevaron)\b/, 'me $2')
    .replace(/^([A-ZÁÉÍÓÚÑ][a-zñáéíóú]+) (lo|la) /, '$1 me ')
    // "Gorka le pegó" → "Gorka me pegó", pero "Gorka le pegó a Alala" habla de otro y queda como está
    .replace(/^([A-ZÁÉÍÓÚÑ][a-zñáéíóú]+) le (?!.*\sa (?:[A-ZÁÉÍÓÚÑ]|mis? |sus? |tus? ))/, '$1 me ');
  const r2 = /^(se [a-zñáéíóú]+)/.exec(t);
  if (r2 && REFL[r2[1]]) t = REFL[r2[1]] + t.slice(r2[1].length);
  const m = /^([a-zñáéíóú]+)(\s+|$)(.?)/.exec(t);
  if (m && PRET[m[1]] && !/[A-ZÁÉÍÓÚÑ]/.test(m[3])) t = PRET[m[1]] + t.slice(m[1].length);
  return yo(t);
}
/** Lo que dice otro de quien habla, dicho por él mismo: "está buscando a Tessa" → "me está buscando"; "con Tessa" → "conmigo". */
export function toMe(t: string, me: Agent): string {
  const n = me.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return t.replace(new RegExp(`(?<![${L}])(el|la|los|las) ([a-zñáéíóú]+(?: de [a-zñáéíóú]+)?) de ${n}(?![${L}])`, 'g'), (_, art: string, w: string) => `${/s$/.test(art) ? 'mis' : 'mi'} ${w}`)
    .replace(new RegExp(`(?<![${L}])(a|en) casa de ${n}(?![${L}])`, 'g'), '$1 mi casa')
    .replace(new RegExp(`(?<![${L}])(está|estaba|anda) ([a-zñáéíóú]+ndo) a ${n}(?![${L}])`, 'g'), 'me $1 $2')
    .replace(new RegExp(`(?<![${L}])le ((?:[a-zñáéíóú]+ ){1,3}?)a ${n}(?![${L}])`, 'g'), (_, w: string) => `me ${w.trimEnd()}`)
    .replace(new RegExp(`(?<![${L}])con ${n}(?![${L}])`, 'g'), 'conmigo')
    .replace(new RegExp(`(?<![${L}])(a|para|de|por) ${n}(?![${L}])`, 'g'), '$1 mí')
    .replace(/(?<![a-zñáéíóú])está (encontrándose|juntándose|reuniéndose) conmigo/g, 'viene para acá');
}
/** Lo que dice de quien tiene enfrente, dicho a la cara: "un hijo de Nilo" → "un hijo tuyo"; "con Nilo" → "con vos". */
const PRET_YOU: Record<string, string> = {
  dijo: 'dijiste', hizo: 'hiciste', trajo: 'trajiste', fue: 'fuiste', dio: 'diste', vino: 'viniste', puso: 'pusiste', quiso: 'quisiste',
  tuvo: 'tuviste', estuvo: 'estuviste', supo: 'supiste', vio: 'viste', pudo: 'pudiste', mintió: 'mentiste', pidió: 'pediste', sintió: 'sentiste',
  durmió: 'dormiste', siguió: 'seguiste', leyó: 'leíste', oyó: 'oíste', construyó: 'construiste', cayó: 'caíste', creyó: 'creíste',
};
/** "ayudó" → "ayudaste"; "prometió" → "prometiste" (lo que hizo el que escucha). */
const PRES_YOU: Record<string, string> = {
  está: 'estás', es: 'sos', tiene: 'tenés', anda: 'andás', quiere: 'querés', sabe: 'sabés', puede: 'podés', va: 'vas', hace: 'hacés',
  vive: 'vivís', sigue: 'seguís', trabaja: 'trabajás', habla: 'hablás', dice: 'decís', piensa: 'pensás', necesita: 'necesitás', viene: 'venís',
};
const IMPF_YOU: Record<string, string> = { había: 'habías', estaba: 'estabas', era: 'eras', tenía: 'tenías', iba: 'ibas', quería: 'querías', sabía: 'sabías' };
export function youVerb(v: string): string | null {
  if (PRET_YOU[v]) return PRET_YOU[v];
  if (IMPF_YOU[v]) return IMPF_YOU[v];
  if (PRES_YOU[v]) return PRES_YOU[v];
  if (/[^i]ó$/.test(v) && v.length > 3) return v.slice(0, -1) + 'aste';
  if (/ió$/.test(v) && v.length > 3) return v.slice(0, -2) + 'iste';
  return null;
}
export function toYou(t: string, you: Agent): string {
  const n = you.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const NOUN = 'hijos?|hijas?|casa|taller|amig[oa]s?|parte|culpa|idea|mano|lado|voz|carta|regalo|perro|familia|nieto|nieta|granja|botica|horno|mercado|panadería|obra|almacén|herrería|fragua';
  // "Kael me ayudó con la obra" → "me ayudaste con la obra"; "Kael no vino" → "no viniste"
  let did = false;
  t = t.replace(new RegExp(`(^|[^${L}])${n}\\s+((?:no |ya |nunca |también |recién )?(?:me |te |se |le |lo |la |les |nos )?)([a-zñáéíóú]+)(?![${L}])`, 'g'),
    (m0, pre: string, mid: string, v: string) => { const y = youVerb(v); if (!y) return m0; did = true; return `${pre}${mid.replace(/^(no |ya |nunca |también |recién )?se /, '$1te ')}${y}`; });
  // lo suyo pasa a ser tuyo: "Kael terminó su casa" → "terminaste tu casa"
  if (did) t = t.replace(new RegExp(`(?<![${L}])su(s?)(?![${L}])`, 'g'), 'tu$1')
    // y lo que sigue en la misma frase también lo hizo él: "vino a agradecerme y me trajo grano" → "…y me trajiste grano"
    .replace(new RegExp(`(\\sy\\s|:\\s|,\\s(?:como\\s|y\\s)?|\\scomo\\s)((?:no |ya |me |le |lo |la |les |nos )*)([a-zñáéíóú]+)(?![${L}])`, 'g'),
      (m0, sep: string, mid: string, v: string) => { const y = PRES_YOU[v] ? null : youVerb(v); return y ? `${sep}${mid}${y}` : m0; });
  t = t.replace(new RegExp(`(?<![${L}])(el|la|los|las) (${NOUN})\\s+de\\s+${n}(?![${L}])`, 'g'), (_, art: string, w: string) => `${/s$/.test(art) ? 'tus' : 'tu'} ${w}`)
    .replace(new RegExp(`(?<![${L}])(a|en) casa de ${n}(?![${L}])`, 'g'), '$1 tu casa');
  return t
    .replace(new RegExp(`(?<![${L}])(está|estaba|anda) ([a-zñáéíóú]+ndo) a ${n}(?![${L}])`, 'g'), 'te $1 $2')
    // "Gorka le pegó a Alala" → "Gorka te pegó"
    .replace(new RegExp(`(?<![${L}])le ((?:[a-zñáéíóú]+ ){1,3}?)a ${n}(?![${L}])`, 'g'), (_, w: string) => `te ${w.trimEnd()}`)
    .replace(new RegExp(`\\b(${NOUN})\\s+de\\s+${n}\\b`, 'g'), (_, w: string) => `${w} ${/as?$/.test(w) ? (w.endsWith('s') ? 'tuyas' : 'tuya') : w.endsWith('s') ? 'tuyos' : 'tuyo'}`)
    .replace(new RegExp(`(?<![${L}])([a-zñáéíóú]+(?:ar|er|ir)) a ${n}(?![${L}])`, 'g'), '$1te')      // "buscar a Kael" → "buscarte"
    .replace(new RegExp(`\\b(con|de|a|para|por|sin|contra) ${n}\\b`, 'g'), '$1 vos')
    .replace(new RegExp(`\\b${n}\\b`, 'g'), 'vos');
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
  atender: 'atiendo', presidir: 'presido', mirar: 'miro', tallar: 'tallo', cantar: 'canto', caminar: 'camino', pasear: 'paseo', contar: 'cuento',
  hacerse: 'me hago', levantar: 'levanto', regar: 'riego', sembrar: 'siembro', cosechar: 'cosecho', lavar: 'lavo', ordenar: 'ordeno',
  dar: 'doy', agarrar: 'agarro', traer: 'traigo', poner: 'pongo', salir: 'salgo', decir: 'digo', ver: 'veo', elaborar: 'elaboro', amasar: 'amaso', hornear: 'horneo',
  subir: 'subo', remar: 'remo', amarrar: 'amarro', navegar: 'navego', seguir: 'sigo', bajar: 'bajo',
  pescar: 'pesco', moler: 'muelo', limpiar: 'limpio', arreglar: 'arreglo', preparar: 'preparo', agradecer: 'agradezco', velar: 'velo', saludar: 'saludo',
};
/** "atender su horno" → "atiendo mi horno". */
export function doing(label: string): string {
  const t = cg.firstPerson(label.trim());
  const m = /^(\S+)(.*)$/.exec(t);
  if (!m) return cap(t);
  if (VERB[m[1]]) return cap(`${VERB[m[1]]}${m[2]}`);
  // "darle de comer a Chispa" → "Le doy de comer a Chispa"; "contarles historias" → "Les cuento historias"
  const e = /^(.+?(?:ar|er|ir))(le|les|lo|la|los|las|se)$/.exec(m[1]);
  if (e && VERB[e[1]]) return cap(`${e[2] === 'se' ? 'me' : e[2]} ${VERB[e[1]]}${m[2]}`);
  return cap(t);
}
const GER: Record<string, string> = {
  ir: 'yendo', dormir: 'durmiendo', pedir: 'pidiendo', leer: 'leyendo', construir: 'construyendo', oír: 'oyendo', decir: 'diciendo',
  venir: 'viniendo', seguir: 'siguiendo', sentir: 'sintiendo', reír: 'riendo', traer: 'trayendo', caer: 'cayendo', morir: 'muriendo',
  huir: 'huyendo', servir: 'sirviendo', repetir: 'repitiendo', mentir: 'mintiendo', poder: 'pudiendo', creer: 'creyendo', vestir: 'vistiendo',
};
/** "atender" → "atendiendo"; "sentarse" → "sentándose". */
export function gerundVerb(v: string): string {
  const m = /^(.*?(?:ar|er|ir|ír))(se|me|le|lo|la|les|los|las)?$/.exec(v);
  if (!m) return v;
  const base = m[1], cl = m[2] ?? '';
  let g = GER[base] ?? (base.endsWith('ar') ? base.slice(0, -2) + 'ando' : base.slice(0, -2) + 'iendo');
  if (cl) g = g.replace(/ando$/, 'ándo').replace(/yendo$/, 'yéndo').replace(/iendo$/, 'iéndo') + cl;
  return g;
}
/** "atender su horno" → "atendiendo su horno" (de otro, en tercera). */
export function gerund(label: string): string {
  const m = /^(\S+)(.*)$/.exec(label.trim());
  return m ? gerundVerb(m[1]) + m[2] : label;
}
/** "atender su horno" → "atendiendo mi horno" (lo suyo, dicho por él). */
export const myGerund = (label: string) => gerund(cg.firstPerson(label.trim()).replace(/^hacerse /, 'hacerme ')).replace(/ándose\b/, 'ándome').replace(/iéndose\b/, 'iéndome');
/** "atender su horno" → "voy a atender mi horno". */
export const willDo = (label: string) => `voy a ${cg.firstPerson(label.trim()).replace(/^([a-zñáéíóú]+?(?:ar|er|ir))se(?![a-zñáéíóú])/, '$1me')}`;   // "encontrarse con…" → "encontrarme con…"

// ------------------------------------------------------------------ el tiempo, dicho como se dice
/** Cuándo pasó, como lo diría cualquiera: "recién", "hace un rato", "esta mañana", "anoche", "ayer", "el otro día". */
export function when(s: Sim, t: number): string {
  const d = dayOf(s.tick) - dayOf(t), h = hourOf(t), H = hourOf(s.tick), hrs = (s.tick - t) / 4;
  if (hrs < 1.25) return 'recién';
  if (d === 0) {
    if (h < 5 && H >= 7) return 'anoche';
    if (hrs < 3.5) return 'hace un rato';
    if (h < 12 && H >= 13) return 'esta mañana';
    if (h < 19 && H >= 20) return 'esta tarde';
    return 'hoy';
  }
  if (d === 1) return h >= 20 ? 'anoche' : h < 12 ? 'ayer a la mañana' : 'ayer';
  if (d < 7) return 'el otro día';
  return 'hace un tiempo';
}
/** El momento del día en que se habla. */
export function partOfDay(s: Sim): 'madrugada' | 'mañana' | 'mediodía' | 'tarde' | 'noche' {
  const H = hourOf(s.tick);
  return H < 6 ? 'madrugada' : H < 12 ? 'mañana' : H < 14.5 ? 'mediodía' : H < 20 ? 'tarde' : 'noche';
}
/** "Buen día" / "Buenas tardes" / "Buenas noches". */
export function greet(s: Sim): string {
  const p = partOfDay(s);
  return p === 'mañana' ? 'Buen día' : p === 'noche' || p === 'madrugada' ? 'Buenas noches' : 'Buenas tardes';
}
/** Los números chicos, en letras: "dos panes". */
export const num = (n: number) => (['cero', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'][n] ?? String(n));
