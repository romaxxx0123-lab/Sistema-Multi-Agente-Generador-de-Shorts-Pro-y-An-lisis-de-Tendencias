// Lo que se dice sin que haya charla: lo que se le escapa a cada uno mientras hace lo suyo (el que tala, la que hornea,
// el chico que juega, la que busca a un chico perdido, el bebé que llora, el que pasa con hambre) y el saludo al cruzarse
// con un conocido. Sale de lo que cada uno está haciendo ahora y de cómo está: nada está escrito para una persona.
// Sólo lee: no toca la simulación ni su azar (las variantes se eligen con semillas fijas).
import type { Sim } from './sim';
import { Agent, ageYears, peekOp, InjKind, partName } from './agent';
import { BUILD, ITEMS, Item, SKind } from './economy';
import { hourOf, isNight, TICKS_PER_DAY } from './core';
import { gx, pick, greet, partOfDay, cap } from './speech';
import { kinish, haciendoText } from './topics';
import { Line, Tone, callTo } from './chatter';

const stepOf = (x: Agent) => x.plan?.steps[x.plan.i];
const L = (who: number, text: string, tone: Tone = 'n'): Line => ({ who, text, tone, k: 'c' });
const sick = (a: Agent, k: InjKind = 'fiebre') => a.body.injuries.some(j => j.kind === k && j.severity > 0.25);
const hurtPart = (a: Agent) => a.body.injuries.find(j => j.kind !== 'fiebre' && j.severity > 0.4);

/** Lo que se le escapa a alguien ahora, por lo que hace y cómo está (o nada: no todo el mundo habla solo). */
export function barkOf(s: Sim, a: Agent, sd: number): Line | null {
  if (!a.alive || a.stranded) return null;
  const y = ageYears(a), st = stepOf(a), op = st?.op, n = a.needs, e = a.emo;
  const say = (opts: string[], tone: Tone = 'n') => L(a.id, pick(opts, sd, a.id), tone);
  // los bebés: lloran si algo les falta, se ríen si están a upa o contentos
  if (y < 2) {
    if (op === 'dormir') return (sd % 3 === 0) ? L(a.id, 'Zzz…', 'susurro') : null;
    if (n.hambre > 0.55 || n.dolor > 0.3 || n.miedo > 0.4 || sick(a)) return say(['¡Buaaa!', '¡Buaaaa, buaaa!', '¡Uaaa!'], 'triste');
    if (a.escort || e.alegria > 0.3) return say(['¡Ji, ji!', '¡Ajó!', 'Ba-ba-ba…', '¡Aaah!'], 'risa');
    return sd % 4 === 0 ? say(['Ba-ba…', 'Ma-ma…', 'Ta-ta-ta…']) : null;
  }
  if (op === 'dormir') return (sd % 4 === 0) ? L(a.id, 'Zzz…', 'susurro') : null;
  if (a.lost) return say(y < 14 ? ['¡Ma! ¡Pa! ¿Dónde están?', 'Tengo miedo…', 'No sé volver…'] : ['¿Por dónde era?', 'Me perdí…'], 'triste');
  if (op === 'huir') return say(['¡Socorro!', '¡Ayuda!', '¡Corran!', '¡Que alguien me ayude!'], 'enojo');
  if (op === 'nadar') return say(['¡Socorro!', '¡Aguantá… ya falta poco!', '¡La orilla… la orilla!', '¡Ayuda!'], 'enojo');
  if (a.plan?.goal === 'refugio' && s.weather.storm > 0.4) {                  // la tormenta encima
    if (op === 'esperar') return sd % 3 === 0 ? say(y < 13 ? ['¡Otro trueno!', '¿Ya pasa?', 'Tengo miedo…'] : ['Que pase pronto…', 'Cómo sopla…', 'Ojalá aguante el techo.', '¿Habrán vuelto todos del mar?'], y < 13 ? 'triste' : 'susurro') : null;
    return say(y < 13 ? ['¡Mamá!', '¡Corré, corré!', '¡Qué miedo!'] : ['¡A casa, rápido!', '¡Cuidado con los rayos!', '¡Qué tormenta!', '¡Corran!'], 'enojo');
  }
  if (op === 'golpear') {
    const b = s.byId(st!.a1);
    return say(b ? [`¡Tomá, ${b.name}!`, '¡Te lo buscaste!', `¡Esto es por lo que hiciste!`] : ['¡Tomá!'], 'enojo');
  }
  if (op === 'balde' || op === 'tirar' || a.plan?.duty?.kind === 'apagar') return say(['¡Más agua!', '¡Pasame el balde!', '¡Fuego! ¡Traigan agua!', '¡Que no llegue a las otras casas!'], 'enojo');
  // lo que le toca hacer por otro
  const d = a.plan?.duty;
  if (d) {
    const w = s.byId(d.who);
    if (d.kind === 'buscar' && w) return say([`¡${w.name}! ¿Dónde estás?`, `¡${w.name}! ¡Contestame!`, `¿Alguien vio a ${w.name}?`, `¡${w.name}, volvé!`], 'enojo');
    if (d.kind === 'socorro' || d.kind === 'llevar') return say(['¡Aguantá, ya llego!', 'Ya casi llegamos. Aguantá.', `${w ? gx(w, 'Tranquilo', 'Tranquila') : 'Tranquilo'}, te tengo.`]);
    if (d.kind === 'cuna' && w) return say(['Shh, shh… ya está, ya está.', `Arrorró, ${gx(w, 'mi niño', 'mi niña')}…`, `¿Qué pasa, ${w.name}? Acá estoy.`], 'susurro');
    if (d.kind === 'tumba' && w) return say([`Te extraño, ${w.name}.`, `Te traje flores, ${w.name}.`, `Si vieras cómo está todo, ${w.name}…`], 'triste');
    if (d.kind === 'visita' && w) return say([`Voy a ver cómo sigue ${w.name}.`, `Pobre ${w.name}…`]);
    if (d.kind === 'avisar' && w) return say([`Tengo que avisarle a ${w.name}.`, `¿Dónde se metió ${w.name}?`]);
    if (d.kind === 'devolver' || d.kind === 'bolsa') return say(['Esto no es mío. Hay que devolverlo.', '¿De quién será esta bolsa?']);
  }
  if (op === 'tumba') {
    const g = s.graves.find(x => x.id === st!.a1);
    return g ? say([`Te extraño, ${g.name}.`, `Acá estoy otra vez, ${g.name}.`, `Ojalá estuvieras, ${g.name}.`], 'triste') : null;
  }
  // el cuerpo manda
  if (sick(a) && sd % 3 === 0) return say(['Cof, cof…', 'Ay, qué fiebre…', 'Cof… cof…'], 'triste');
  const hp = hurtPart(a);
  if (hp && sd % 3 === 1) return L(a.id, `Ay, ${partName(hp.part).replace(/ (izquierd|derech)[oa]$/, '')}…`, 'triste');
  if (op === 'reunirse') {
    const g = s.gatherings.find(x => x.id === st!.a1);
    if (g && g.kind === 'fiesta' && s.tick >= g.start) {
      const p = g.dance?.get(a.id), o = p ? s.byId(p) : undefined, yrs = g.year ?? 1;
      if (o) return say(o.id === a.partner ? ['¿Te acordás de cuando nos conocimos?', '¡Qué linda noche!', `Bailás igual que siempre, ${o.name}.`] : ['¡Uy, perdón, te pisé!', '¿Seguimos?', `¡Qué bien bailás, ${o.name}!`, 'No me sueltes.'], 'risa');
      if (g.dance?.has(a.id)) return say(y < 13 ? ['¡Más rápido!', '¡Uiii!', '¡A la ronda!'] : ['¡Vamos, todos a la ronda!', '¡Más fuerte esa música!', '¡Hey! ¡Hey!'], 'risa');
      if (a.thought === 'Cuenta cómo fue el desembarco') return say(['Llegamos con lo puesto, ¿saben?', 'Esa primera noche, el fuego fue todo lo que tuvimos.', 'No había ni una casa. Nada.'], 'susurro');
      if (g.food > 0 && n.hambre > 0.1 && sd % 2 === 0) return say(['¡Qué rico está esto!', '¿Quién trajo este pan?', 'Pasame un poco de eso.'], 'n');
      return say(a.bio.some(b => b.kind === 'fundador') && yrs >= 2
        ? [`¡${yrs} años ya!`, '¡Por los que llegamos!', '¿Quién iba a decir que íbamos a ser tantos?']
        : y < 13 ? ['¡Qué fogón tan grande!', '¡Mirá las chispas!', '¿Me quedo hasta tarde?'] : ['¡Feliz desembarco!', '¡Salud!', '¡Qué noche!', '¡Que viva la isla!'], 'risa');
    }
  }
  // el trabajo y los ratos libres
  const w = work(s, a, st?.op ?? '', st?.s1 ?? '', st?.a1 ?? 0, sd);
  if (w) return w;
  // de paso: lo que trae encima (no en medio de una charla, ni cuando va a hablar con alguien)
  if (op === 'hablar' || op === 'irAg' || op === 'engendrar' || op === 'ensenar' || op === 'cortejar') return null;
  if (s.weather.rain > 0.35 && sd % 2 === 0 && op !== 'esperar') return say(['¡Qué lluvia!', 'Me voy a empapar.', 'Llueve y llueve…', y < 13 ? '¡Charcos!' : 'Por lo menos se riega todo.'], y < 13 ? 'risa' : 'n');
  if (n.hambre > 0.75) return say(['Tengo un hambre…', 'Me suenan las tripas.', '¿Qué habrá para comer?'], 'triste');
  if (n.sueno > 0.82) return say(['Qué sueño…', '¡Uaaah!', 'Me caigo de sueño.']);
  if (e.enojo > 0.55 && (a.grudge || sd % 2 === 0)) {
    const g = a.grudge ? s.byId(a.grudge) : undefined;
    return g ? say([`${g.name} me las va a pagar.`, `${gx(g, 'Ese', 'Esa')} ${g.name}…`, `No me olvido de lo de ${g.name}.`], 'enojo') : say(['¡Uf!', 'Qué rabia…'], 'enojo');
  }
  if (e.pena > 0.55) return say(['Ay…', 'Qué día…', '…'], 'triste');
  if (e.alegria > 0.6 && sd % 3 === 0) return say(s.weather.rain > 0.2 || isNight(s.tick) ? ['♪ Mm-mm-mm…', '♪ La-ra-la…'] : ['♪ Mm-mm-mm…', '♪ La-ra-la…', '¡Qué lindo día!'], 'feliz');
  if (isNight(s.tick) && (op === 'ir' || op === 'vagar') && sd % 2 === 0) return say(['Qué oscuro está…', 'Mejor me apuro.', 'Qué de estrellas…']);
  return null;
}

/** Con la caña: según cómo viene. */
function fishing(a: Agent, say: (opts: string[], tone?: Tone) => Line) {
  const n = a.inv.pescado ?? 0;
  return n >= 3 ? say(['¡Ya van ' + n + '!', '¡Hoy pican!', '¡Otro más!', 'Uno más y me voy.'], 'feliz')
    : n ? say(['¡Pica, pica!', '¡Uno grande!', 'Se me escapó…', 'Vamos, vamos…'], 'feliz')
    : say(['Nada todavía…', 'Shh, que se espantan.', 'La boya no se mueve…', 'Hoy están mañosos.']);
}
/** Trabajando, jugando, comiendo: lo que se dice haciendo cada cosa. */
function work(s: Sim, a: Agent, op: string, s1: string, a1: number, sd: number): Line | null {
  const say = (opts: string[], tone: Tone = 'n') => L(a.id, pick(opts, sd, a.id, op), tone);
  const y = ageYears(a);
  switch (op) {
    case 'talar': return say(['¡Uf!', 'Un golpe más…', '¡Cuidado, que cae!', 'Esta madera está dura.', '¡Ahí va!']);
    case 'minar': return say(['¡Qué piedra más dura!', 'Uf, la espalda…', '¡Ahí sale una buena!', 'Una más y descanso.']);
    case 'forrajear': return say(['Acá hay moras.', 'Estas están maduras.', 'Una para mí…', 'Estas no, que están verdes.'], 'feliz');
    case 'pescar': case 'pescarMar': return fishing(a, say);
    case 'remar': {
      const b = s.boatById(a1), back = a.plan?.steps[a.plan.i + 1]?.op === 'amarrar', n = a.inv.pescado ?? 0;
      if (back) return n >= 3 ? say([`¡Vuelvo con ${n}!`, 'Hoy se come pescado.', 'Qué buena salida.'], 'feliz') : say(['Ya se ve la casa.', 'De vuelta a tierra.', 'Hoy el mar no dio mucho.']);
      if (b?.kind === 'velero') return say(['¡Qué buen viento!', 'Hay que cazar la vela.', 'Allá, donde rompe, hay cardumen.'], 'feliz');
      if (b?.kind === 'lancha') return say(['¡Cómo corre!', '¡Agarrate!', 'Allá adelante pican.'], 'feliz');
      return say(['Uno, dos… uno, dos…', 'Qué chiquita se ve la isla.', 'El mar está manso hoy.', 'Me arden los brazos.']);
    }
    case 'zarpar': return say(['¡Al agua!', 'Allá vamos.', 'Hoy salgo lejos.'], 'feliz');
    case 'amarrar': return say(['Bien atado, que no se lo lleve la marea.', 'Tierra firme.', 'Lo dejo acá, bien seguro.']);
    case 'hacerBote': {
      const b = s.boatById(a1);
      return say(b && b.prog > 0.75 ? ['¡Ya casi flota!', 'Un poco de brea acá…', 'Mañana lo echo al agua.'] : ['Una tabla más…', 'Que no le entre agua.', 'Este va a flotar.', 'Derechito, la quilla.']);
    }
    case 'arreglarBote': {
      const b = s.boatById(a1);
      return say(b && b.hp > 0.8 ? ['Un poco de brea y listo.', 'Ya casi.', 'Esta tabla no se sale más.'] : ['Mirá cómo lo dejó la tormenta…', 'Esta tabla está partida.', 'Por acá le entraba el agua.', 'Hay que cambiarle el fondo.']);
    }
    case 'hierba': return say(['Esta sirve para la fiebre.', 'Esta no, que es amarga.', 'Hojas de las buenas.']);
    case 'fabricar': case 'turno': return craft(s, a, s1 as Item, a1, sd);
    case 'obrar': {
      const b = s.structById(a1);
      if (!b) return null;
      const own = b.owner === a.id, o = s.byId(b.owner);
      const near = b.progress > 0.75;
      const opts = ['¡Pasame esa piedra!', 'Un poco más arriba…', '¡Esta pared va derecha!', '¡Ojo con la viga!'];
      if (near) opts.push(own ? '¡Ya falta poco!' : 'Ya casi está.');
      if (b.kind === 'choza') opts.push(own ? '¡Mi casa! Va quedando linda.' : o ? `La casa de ${o.name} va quedando linda.` : 'Va quedando linda.');
      return say(opts);
    }
    case 'comer': return say(a.needs.hambre > 0.6 ? ['¡Qué hambre tenía!', 'Mmm…', 'Esto sí.'] : ['Mmm, qué rico.', 'Rico.'], 'feliz');
    case 'beber': return say(['¡Qué fresca!', 'Ahh, esto sí.'], 'feliz');
    case 'cenar': return say(['¡A comer!', 'Pasame el pan.', '¿Quién puso la mesa?', 'Qué rico huele.'], 'feliz');
    case 'comprar': {
      const it = ITEMS[s1 as Item];
      const art = ART[s1 as Item] ?? '';
      return it ? say([`¿A cuánto ${art}${it.label.toLowerCase()}?`, `${cap1(it.label)}, por favor.`, `¿Cuánto sale ${art}${it.label.toLowerCase()}?`]) : null;
    }
    case 'jugar':
      if (!a1) return say(['¡Vení, perrito!', '¡Buscá el palo!', '¡Bien, perrito!'], 'risa');
      return say(['¡Te atrapé!', '¡No vale!', '¡Me toca a mí!', '¡Uno, dos, tres…!', '¡No me agarrás!', '¡Piedra libre!'], 'risa');
    case 'pasatiempo':
      switch (a.pastime) {
        case 'cantar': return say(['♪ Al mar se fue mi amor…', '♪ La-ra-la, la-ra-lá…', '♪ Isla mía, isla mía…'], 'feliz');
        case 'mar': return say(['Qué linda está el agua.', 'El mar está picado hoy.', 'Allá a lo lejos… ¿un barco? No, una ola.'], 'feliz');
        case 'pescar': return fishing(a, say);
        case 'tallar': return say(['Un pajarito de madera…', 'Un poco más fino acá.', 'Este va a ser para un chico.']);
        case 'historias': return say(['Cuando llegamos, esto era todo monte…', '¿Les conté de la tormenta?', 'Vengan, que les cuento.']);
        case 'dados': return say(['¡Seis! ¡Gané!', '¡Otra vez perdí!', '¡Doble!', 'Esta vez sí.'], 'risa');
        case 'pasear': return say(isNight(s.tick) ? ['Qué de estrellas…', 'Qué noche linda.'] : ['Qué lindo día.', 'Qué tranquilo está todo.'], 'feliz');
        case 'perro': return say(['¡Vení, vení!', '¡Bien, perrito!'], 'risa');
        default: return null;
      }
    case 'estudiar': return say(y < 14 ? ['A, be, ce…', 'Esto no lo entiendo…', '¡Ah, ahora sí!'] : ['Una página más…', '¡Ah, era así!', 'Esto no lo entiendo…']);
    case 'patrullar': return say(['Todo tranquilo.', 'Ojo, que estoy mirando.', 'Sin novedad.']);
    case 'campana': return say(['¡Vótenme! ¡Va a haber pan para todos!', '¡Con nosotros, la isla crece!', '¡Escúchenme un momento!'], 'feliz');
    case 'votar': return say(['Ya sé a quién voto.', '¿A quién votarán los demás?']);
    case 'robar': return say(['Nadie mira…', 'Rápido, rápido…'], 'susurro');
    case 'explorar': return say(['¿Qué habrá más allá?', 'Nunca había venido hasta acá.', 'Qué lugar…']);
    case 'atizar': case 'fogon': return say(['Que no se apague.', 'Arrimá una rama.', 'Qué lindo el fuego.']);
    case 'cargar': return say(['Ya casi, aguantá.', 'Pesás, ¿eh?']);
    case 'regalar': return say(['Esto es para vos.', 'Te traje algo.'], 'feliz');
    default: return null;
  }
}

const cap1 = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
const ART: Partial<Record<Item, string>> = { pan: 'el ', baya: 'las ', grano: 'el ', remedio: 'el ', hierba: 'la ', libro: 'el ', hacha: 'el ', pico: 'el ',
  madera: 'la ', tabla: 'la ', piedra: 'la ', vidrio: 'el ', hierro: 'el ', ladrillo: 'el ', teja: 'la ', maquina: 'la ', circuito: 'el ', pescado: 'el ' };

/** En el taller, la panadería, la granja, la fragua: lo que se dice según lo que sale de las manos. */
function craft(s: Sim, a: Agent, it: Item, a1: number, sd: number): Line | null {
  const st = s.structById(a1), kind: SKind | '' = st ? st.kind : '';
  const out = (it || (kind ? BUILD[kind].produce?.out : '') || '') as Item | '';
  const say = (opts: string[], tone: Tone = 'n') => L(a.id, pick(opts, sd, a.id, out || kind), tone);
  const sells = !!(st && kind && out && BUILD[kind].sells.includes(out) && st.owner === a.id);
  const call = sells && out ? [`¡${ITEMS[out].label}! ¡${ITEMS[out].food > 0 ? 'Fresco' : 'Lindo'} y barato!`] : [];
  switch (out) {
    case 'pan': return say([...call, '¡Pan calentito!', 'Que no se queme el pan.', 'Mmm, huele a pan.'], 'feliz');
    case 'grano': return say(['Este año viene bueno el trigo.', 'Cuánto yuyo…', s.tick - s.rainedAt > TICKS_PER_DAY * 5 ? 'Ojalá llueva.' : 'Con esta lluvia, va a crecer lindo.']);
    case 'tabla': return say(['Derechita, la tabla.', '¿Dónde dejé el cepillo?', 'Buena madera, esta.']);
    case 'remedio': return say([...call, 'Una pizca de esto…', 'Esto baja la fiebre.', 'Ni mucho ni poco.']);
    case 'adobe': return say(['Barro, paja y paciencia.', 'Que se seque bien.']);
    case 'ladrillo': case 'teja': return say(['¡Qué calor hace acá!', 'Que no se rajen.', 'Uno más al horno.']);
    case 'vidrio': return say(['Despacito, que es vidrio.', 'Mirá cómo brilla.']);
    case 'hierro': case 'acero': case 'hacha': case 'pico': return say(['¡Clang!', 'Al rojo, y a golpear.', '¡Clang, clang!']);
    case 'libro': return say(['Una línea más…', 'Que se entienda la letra.']);
    case 'cemento': return say(['Que no se endurezca antes.', 'Mezclá, mezclá.']);
    case 'maquina': return say(['Esta máquina no para nunca.', 'Un tornillo más…', '¡Funciona!'], 'feliz');
    case 'circuito': return say(['Si esto funciona, cambia todo.', 'Un cable acá…', 'Con cuidado…']);
    default: return kind === 'universidad' || kind === 'laboratorio' ? say(['Si esto funciona, cambia todo.', 'Anotemos todo.', 'Interesante…']) : null;
  }
}

/** Al cruzarse dos que se conocen: el saludo, según quiénes son el uno para el otro y la hora. Cada saludo trae su
 *  respuesta (a "¿A dónde vas?" se contesta a dónde va de verdad). */
export function greetingOf(s: Sim, a: Agent, b: Agent, sd: number): Line[] {
  const ya = ageYears(a), yb = ageYears(b);
  if (ya < 3 || yb < 3) return [];
  const sa = stepOf(a)?.op, sb = stepOf(b)?.op;
  if (sa === 'hablar' || sb === 'hablar' || sa === 'dormir' || sb === 'dormir' || sb === 'huir' || sb === 'golpear') return [];   // ocupados
  const oa = peekOp(a, b.id), ob = peekOp(b, a.id);
  const kin = kinish(a, b);
  if (!kin && oa.known < 0.15 && a.partner !== b.id) return [];
  const g = greet(s), A = (t: string, tone: Tone = 'n') => L(a.id, t, tone), B = (t: string, tone: Tone = 'n') => L(b.id, t, tone);
  const p = <T,>(opts: T[], k = 0) => pick(opts, sd, a.id, b.id, k);
  if (a.grudge === b.id || oa.aff < -0.35) return ob.aff < -0.35 || b.grudge === a.id ? [A('…', 'enojo'), B('¿Qué mirás?', 'enojo')] : [A(p(['Hmph.', '…']), 'enojo')];
  const ca = callTo(a, b), cb = callTo(b, a);
  const doing = haciendoText(s, b, a), going = /^(Voy|Vuelvo)\b/.test(doing);
  const where = () => B(doing);                                  // a dónde va: lo que está haciendo de verdad
  const ask = going ? `¿A dónde vas, ${ca}?` : `¿Qué hacés, ${ca}?`;
  const Ca = cap(ca);
  const ex = (opts: [string, () => Line][], ta: Tone = 'n'): Line[] => { const [t, r] = p(opts); return [A(t, ta), r()]; };
  if (a.partner === b.id) {
    const eve = partOfDay(s) === 'tarde' || partOfDay(s) === 'noche';
    return ex([
      [`¡Hola, ${ca}!`, () => B(eve ? p(['¡Hola! ¿Venís a cenar?', '¡Hola! Nos vemos en casa.', '¡Hola! No tardes, ¿eh?'], 1) : p(['¡Hola!', `¡Hola, ${cb}!`], 1), 'feliz')],
      [ask, where],
      [`¡Eh, ${ca}!`, () => B(p([`¡${cap(cb)}!`, '¡Hola!'], 1), 'feliz')],
    ], 'feliz');
  }
  if (a.children.includes(b.id) && yb < 14) return ex([
    [`¡${b.name}! No te alejes mucho.`, () => B(p(['¡Ya sé!', '¡Sí, sí!'], 1))],
    [ask, () => B(p(going ? ['¡A jugar!', '¡Acá nomás!', '¡Ya vuelvo!'] : ['¡Nada!', '¡Jugando!', 'Nada, acá.'], 1))],
    [`¡${b.name}, cuidado!`, () => B(p(['¡Sí!', '¡Ya sé!'], 1))],
  ]);
  if (a.parents.includes(b.id) && ya < 14) return ex([
    [`¡${Ca}! ¡Mirá!`, () => B(p(['¡Qué lindo!', 'A ver…', '¡Muy bien!'], 1), 'feliz')],
    [`¡${Ca}!`, () => B(p(['¿Qué pasa?', `¿Qué, ${cb}?`], 1))],
    [`¡Hola, ${ca}!`, () => B(p([`Hola, ${cb}.`, 'No te alejes, ¿eh?'], 1))],
  ], 'feliz');
  if (ya < 13 && yb < 13) return ex([
    ['¡Hola!', () => B(p(['¡Hola! ¿Jugamos?', '¡Hola!'], 1), 'risa')],
    [`¡Eh, ${b.name}! ¿Jugamos?`, () => B(p(['¡Dale!', 'Después, ahora no puedo.'], 1), 'risa')],
  ], 'risa');
  if (oa.aff > 0.4 || kin) return ex([
    [`¡Eh, ${ca}! ¿Todo bien?`, () => B(p(['¡Todo bien! ¿Y vos?', 'Bien, bien.', 'Ahí vamos.'], 1), 'feliz')],
    [`¡${g}, ${ca}!`, () => B(`¡${g}!`, 'feliz')],
    [`¡${Ca}! ¿Cómo andás?`, () => B(p(['Acá ando. ¿Vos?', 'Bien, bien.', 'Tirando.'], 1), 'feliz')],
    [ask, where],
  ], 'feliz');
  const hr = hourOf(s.tick);
  return [A(`${g}, ${ca}.`), ...(ob.known > 0.1 ? [B(hr < 6 || hr > 21 ? p(['Buenas.', `${g}.`], 1) : p([`${g}.`, 'Buenas.', `${g}, ${cb}.`], 1))] : [])];
}
