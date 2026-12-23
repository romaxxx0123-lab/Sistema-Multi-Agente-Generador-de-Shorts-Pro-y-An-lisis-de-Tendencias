/**
 * [AGENTE burbujas] BURBUJAS DE PENSAMIENTO: MOSTRAR, NO DECIR.
 *
 * Los fallos y bloqueos del jugador no salen como frases en el carril: el gatito piensa una burbuja
 * cartoon con UN icono (el objeto que falta, la sed, la mochila…) y, si hace falta, una marca dibujada
 * (tachado rojo «falta» / «no», interrogación «¿dónde?», reloj «espera», pasitos «lejos»), hace un
 * gesto (niega con la cabeza, se encoge de hombros, jadea, se frota la tripa, se relame) y el HUD
 * reacciona (la mochila tiembla, el medidor de sed late, la ficha del material tiembla en rojo).
 *
 * - `thoughtFor(motivo, qué)`: el código del fallo → burbuja (icono + marca + gesto + reacción).
 * - `thoughtForText(texto)`: los mensajes de fallo que aún llegan como texto (resultados de la
 *   simulación, `res.msg`) → la misma burbuja. El texto completo sigue en el Diario cuando la
 *   simulación lo anota; en pantalla solo queda la burbuja.
 * - `Thoughts`: la burbuja viva (sin DOM, la usan Interaction y las pruebas): no se apilan (la nueva
 *   sustituye a la anterior) y la misma seguida no se repite antes de `THOUGHT_REPEAT` s.
 * - `ThoughtView`: el dibujo (DOM sobre el lienzo): sobre la cabezota del gatito en tercera persona;
 *   en primera, en un sitio fijo junto a la mira. Entra con un pop elástico y se va sola.
 *
 * Presentación pura: no toca `sim.rng` ni el estado de la partida.
 */
import * as THREE from 'three';
import { ITEMS } from '../data/items';
import { glyph, itemIcon } from '../ui/icons';
import '../ui/thought.css';

/** Vida de una burbuja (s). */
export const THOUGHT_LIFE = 1.6;
/** La misma burbuja seguida no se repite antes de esto (s). */
export const THOUGHT_REPEAT = 2;

/** Marca dibujada sobre el icono. */
export type ThoughtMark = 'falta' | 'no' | 'donde' | 'espera' | 'lejos';
/** Gesto del gatito del jugador (PlayerAvatar.gesture; en primera persona, la cámara o la zarpa). */
export type Gesture = 'no' | 'shrug' | 'pant' | 'belly' | 'lick';
/** Reacción del HUD o del objeto que acompaña a la burbuja. */
export type ThoughtReact = 'bag' | 'thirst' | 'hunger' | 'energy' | 'chip';

export interface Thought {
  /** Objeto (icono `itemIcon`). */
  item?: string;
  /** Concepto (pictograma `glyph`): sed, hambre, sueño, mochila… */
  glyph?: string;
  mark?: ThoughtMark;
  gesture?: Gesture;
  react?: ThoughtReact;
  /** Pista mínima (1–2 palabras) solo si el icono no basta. */
  label?: string;
  /** Objeto que salta hacia el gatito, rebota y cae (mochila llena: se queda en una caja a tus pies). */
  bounce?: string;
}

/** Motivo de un fallo o bloqueo (código, no frase). */
export type ThoughtReason =
  | 'falta' // falta un material, ingrediente, herramienta o kit
  | 'lleno' // mochila llena
  | 'sed'
  | 'hambre'
  | 'sin_sueno' // aún no tienes sueño
  | 'agotado' // recuperando fuerzas
  | 'lejos' // demasiado lejos
  | 'nada' // no hay nada que hacer aquí
  | 'no' // no se puede
  | 'espera' // aún no
  | 'donde'; // ¿dónde?

const REASON: Record<ThoughtReason, Thought> = {
  falta: { mark: 'falta', gesture: 'no', react: 'chip' },
  lleno: { glyph: 'bag', mark: 'no', gesture: 'no', react: 'bag' },
  sed: { glyph: 'thirst', gesture: 'lick', react: 'thirst' },
  hambre: { glyph: 'hunger', gesture: 'belly', react: 'hunger' },
  sin_sueno: { glyph: 'bed', mark: 'no', gesture: 'shrug' },
  agotado: { glyph: 'energy', mark: 'espera', gesture: 'pant', react: 'energy' },
  lejos: { mark: 'lejos', gesture: 'shrug' },
  nada: { glyph: 'hand', mark: 'donde', gesture: 'shrug' },
  no: { glyph: 'hand', mark: 'no', gesture: 'no' },
  espera: { glyph: 'clock', mark: 'espera', gesture: 'shrug' },
  donde: { glyph: 'hand', mark: 'donde', gesture: 'shrug' },
};

/** Burbuja de un motivo: con `what` se cambia el icono (un objeto manda sobre un pictograma). */
export function thoughtFor(reason: ThoughtReason, what: { item?: string | null; glyph?: string | null } = {}): Thought {
  const t: Thought = { ...REASON[reason] };
  if (what.item && ITEMS[what.item]) {
    t.item = what.item;
    delete t.glyph;
  } else if (what.glyph) t.glyph = what.glyph;
  if (!t.item && !t.glyph) t.glyph = 'hand';
  return t;
}

/** Clave de una burbuja (la misma burbuja seguida no se repite). */
export function thoughtKey(t: Thought): string {
  return `${t.item ?? ''}|${t.glyph ?? ''}|${t.mark ?? ''}|${t.label ?? ''}`;
}

/* ------------------------------------------------------------------ */
/* De texto a burbuja                                                  */
/* ------------------------------------------------------------------ */

const norm = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[«»"'.!¡?¿]/g, '')
    .replace(/^\s*\d+\s*×\s*/, '')
    .replace(/^(?:el|la|los|las|un|una|unos|unas|tu|tus|ningun|ninguna|nada de)\s+/, '')
    .trim();

/** Palabras que no son el nombre exacto de un objeto. */
const ALIAS: Record<string, string> = {
  lena: 'madera',
  'pieza de repuesto': 'pieza_mecanica',
  pieza: 'pieza_mecanica',
  kit: 'kit_reparacion',
  llave: 'llave_inglesa',
  agua: 'agua_potable',
  cana: 'cana',
  gancho: 'gancho',
  semillas: 'semilla_hortaliza',
};

/** Objeto por su nombre en un texto («una caña de pescar», «vendajes», «2× Madera»). */
export function itemByName(name: string): string | null {
  const n = norm(name);
  if (!n) return null;
  if (ALIAS[n]) return ALIAS[n]!;
  let near: string | null = null;
  for (const d of Object.values(ITEMS)) {
    const dn = norm(d.name);
    if (dn === n) return d.id;
    if (!near && (n === `${dn}s` || n === `${dn}es` || n.startsWith(`${dn} `))) near = d.id;
  }
  return near;
}

/** Primer objeto de una lista «2× Madera, 1× Cuerda». */
function firstListed(list: string): string | null {
  for (const part of list.split(/,|\sy\s|·/)) {
    const id = itemByName(part.replace(/\(.*$/, ''));
    if (id) return id;
  }
  return null;
}

type Rule = readonly [RegExp, (m: RegExpExecArray) => Thought | null];

/**
 * Mensajes de fallo → burbuja. El primero que encaja manda (los más concretos van antes).
 * `null` en la regla: no es un fallo para burbuja (sigue su camino normal).
 */
const RULES: readonly Rule[] = [
  // Para qué sirve un repuesto que se intenta «usar» desde la mochila (sim `partUse`): no es que falte
  // (lo llevas), es una explicación; sin esto saldría el kit tachado o los pasitos de «acércate».
  [/se gasta al (?:reparar|construir)|es un repuesto|sirve para construir/i, () => null],
  // Necesidades que bloquean (la cama, comer o beber sin ganas).
  [/demasiada sed|bebe antes/i, () => thoughtFor('sed')],
  [/demasiada hambre|come antes/i, () => thoughtFor('hambre')],
  [/^No tienes sed/i, () => ({ glyph: 'thirst', mark: 'no', gesture: 'shrug' })],
  [/^No tienes hambre|no tiene hambre ni sed/i, () => ({ glyph: 'hunger', mark: 'no', gesture: 'shrug' })],
  [/No tienes sueño|Aún no tienes sueño/i, () => thoughtFor('sin_sueno')],
  [/No lo necesitas|está bien, (?:no necesita|guárdalo)|no está (?:herid|enferm)/i, () => ({ glyph: 'health', mark: 'no', gesture: 'shrug' })],
  [/agotad|Recuperando fuerzas|aún no puedes levantarte/i, () => thoughtFor('agotado')],
  // Mochila o contenedor llenos.
  [/Inventario lleno|No tienes sitio|^No hay sitio|^No cabe|No cabe todo/i, () => thoughtFor('lleno')],
  [/contenedor está lleno|almacén está lleno|bandeja llena|^Lleno$/i, () => thoughtFor('no', { glyph: 'box' })],
  // Herramientas y kits de reparación.
  [/se repara con el martillo/i, () => thoughtFor('falta', { item: 'martillo' })],
  [/se repara con la llave/i, () => thoughtFor('falta', { item: 'llave_inglesa' })],
  [/kit de reparación/i, () => thoughtFor('falta', { item: 'kit_reparacion' })],
  [/pieza (?:de repuesto|mecánica)/i, () => thoughtFor('falta', { item: 'pieza_mecanica' })],
  [/^Ya conoces el plano|plano está en blanco/i, () => thoughtFor('no', { glyph: 'book' })],
  [/plano/i, () => thoughtFor('falta', { glyph: 'book' })],
  // Materiales e ingredientes que faltan.
  [/^(?:Te )?faltan?:?\s+(?!materiales)(.+)$/i, (m) => {
    const id = firstListed(m[1]!);
    return thoughtFor('falta', id ? { item: id } : { glyph: 'box' });
  }],
  [/^Faltan materiales/i, () => thoughtFor('falta', { glyph: 'box' })],
  [/^Necesitas\s+(.+?)(?:\s+(?:para|en)\b.*)?$/i, (m) => {
    const id = itemByName(m[1]!);
    return thoughtFor('falta', id ? { item: id } : { glyph: 'hand' });
  }],
  [/^No llevas nada de abrigo/i, () => thoughtFor('falta', { item: 'abrigo' })],
  [/^No llevas nada en la mano/i, () => thoughtFor('nada', { glyph: 'hand' })],
  [/^No tienes\s+(.+?)(?:\s+para\b.*)?$/i, (m) => {
    const id = itemByName(m[1]!);
    return id ? thoughtFor('falta', { item: id }) : null;
  }],
  // Agua y fuego.
  [/cubo está vacío/i, () => thoughtFor('falta', { item: 'cubo_agua' })],
  [/agua de mar no se bebe|no piensa beber agua salada/i, () => thoughtFor('no', { item: 'cubo_agua' })],
  [/^Echa (.+?) en la ranura de combustible/i, (m) => {
    const id = itemByName(m[1]!);
    return thoughtFor('no', id ? { item: id } : { glyph: 'fire' });
  }],
  [/^(.+?) no arden?\b/i, (m) => {
    const id = itemByName(m[1]!);
    return thoughtFor('no', id ? { item: id } : { glyph: 'fire' });
  }],
  [/combustible|leña/i, () => thoughtFor('falta', { item: 'madera' })],
  [/Apunta a un fuego|^Ahí no hay fuego/i, () => thoughtFor('donde', { glyph: 'fire' })],
  [/Acércate más al fuego|No llegas al fuego/i, () => thoughtFor('lejos', { glyph: 'fire' })],
  [/ardiendo|apagar el fuego|mientras arde/i, () => thoughtFor('no', { glyph: 'fire' })],
  [/No necesita reparación/i, () => thoughtFor('nada', { glyph: 'wrench' })],
  [/^Está en obras|aún está en obras/i, () => thoughtFor('espera', { glyph: 'hammer' })],
  // Distancia y sitio.
  [/Acércate a la cama/i, () => thoughtFor('lejos', { glyph: 'bed' })],
  [/Acércate a la borda|junto a la borda|Mira hacia el agua/i, () => thoughtFor('donde', { glyph: 'waves' })],
  [/Demasiado lejos|Muy lejos|Acércate/i, () => thoughtFor('lejos', { glyph: 'person' })],
  [/^Aquí no hay nada que reparar/i, () => thoughtFor('nada', { glyph: 'wrench' })],
  [/nada que martillar/i, () => thoughtFor('nada', { glyph: 'hammer' })],
  [/^Aquí no hay nada|^No hay nada (?:tuyo|que mover|plantado|en esa ranura)/i, () => thoughtFor('nada')],
  [/sin energía|no hay energía/i, () => thoughtFor('falta', { glyph: 'power' })],
  [/cielo abierto|luz del sol/i, () => thoughtFor('falta', { glyph: 'sun' })],
  // Gente y tiempos.
  [/está durmiendo/i, () => thoughtFor('espera', { glyph: 'moon' })],
  [/de expedición/i, () => thoughtFor('donde', { glyph: 'ship' })],
  [/Aún no está maduro/i, () => thoughtFor('espera', { glyph: 'sprout' })],
  [/^Aún no\b|^Espera\b|^Ahora no puedes/i, () => thoughtFor('espera')],
  [/^No puedes dormir/i, () => thoughtFor('no', { glyph: 'bed' })],
  [/^No puedes beber/i, () => thoughtFor('no', { glyph: 'thirst' })],
  [/^No puedes (?:cogerlo|coger)/i, () => thoughtFor('lleno')],
  // Cualquier otro «no se puede»: negar con la cabeza (la pista mínima).
  [/^No (?:puedes|se puede|se ha podido|se pudo)|^Esto no se puede/i, () => thoughtFor('no')],
];

/** Burbuja para un mensaje de fallo (null si no es un fallo de los que se muestran así). */
export function thoughtForText(text: string): Thought | null {
  const t = text.trim();
  if (!t) return null;
  for (const [re, fn] of RULES) {
    const m = re.exec(t);
    if (m) return fn(m);
  }
  return null;
}

/**
 * Avisos de la simulación (bus `notify`) que son fallos del jugador y pasan a burbuja (el texto sigue
 * en el Diario): mochila llena, la cocina sin leña y las razones del modo construcción.
 */
const NOTICE_RULES: readonly Rule[] = [
  // Necesidades que aprietan (los avisos «warn»; los peligros siguen en el carril): el gatito lo dice
  // con el cuerpo (se relame, se frota la tripa, jadea) y la burbuja de su necesidad.
  [/^Tienes sed\b/i, () => thoughtFor('sed')],
  [/^Tienes hambre\b/i, () => thoughtFor('hambre')],
  [/^Estás agotado|^Estás muy cansado|^Tienes sueño/i, () => thoughtFor('agotado')],
  [/^Inventario lleno(?::\s*\d+\s*×\s*(.+?) en una caja)?/i, (m) => {
    const t = thoughtFor('lleno');
    const id = m[1] ? itemByName(m[1]) : null;
    if (id) t.bounce = id;
    return t;
  }],
  [/^La cocina no tiene combustible/i, () => thoughtFor('falta', { item: 'madera' })],
  [/^(?:[^:]+: )?(?:Te )?Faltan?:?\s+(?!materiales)(.+)$/i, (m) => {
    const id = firstListed(m[1]!);
    return thoughtFor('falta', id ? { item: id } : { glyph: 'box' });
  }],
  [/Faltan materiales/i, () => thoughtFor('falta', { glyph: 'box' })],
  [/Necesitas el plano|plano correspondiente/i, () => thoughtFor('falta', { glyph: 'book' })],
  [/Sin soporte/i, () => thoughtFor('falta', { glyph: 'tri-down' })],
  [/Fuera del casco/i, () => thoughtFor('no', { glyph: 'ship' })],
  [/ya está ocupado|No se puede construir aquí/i, () => thoughtFor('no', { glyph: 'box' })],
  [/junto a la borda/i, () => thoughtFor('donde', { glyph: 'waves' })],
  [/cielo abierto|luz del sol/i, () => thoughtFor('falta', { glyph: 'sun' })],
  [/atravesar una habitación|(?:entrada|salida)(?: superior)?(?: de la escalera)? (?:no puede|debe)|No cabe escalera/i, () => thoughtFor('no', { glyph: 'stairs' })],
  [/Partiría la cubierta/i, () => thoughtFor('no', { glyph: 'hull' })],
  // La puerta que no da a ningún sitio o que dejaría a otros sin paso: la salida tachada.
  [/^Sin acceso|quedaría tapada|deja libre el paso|único paso|Déjale espacio|zona del barco sin acceso/i, () => thoughtFor('no', { glyph: 'exit' })],
  [/^Sin energía suficiente/i, () => thoughtFor('falta', { glyph: 'power' })],
  [/^Solo se construye en/i, () => thoughtFor('donde', { glyph: 'ruler' })],
];

/** Burbuja para un aviso de la simulación (null: sigue como aviso normal). */
export function thoughtForNotice(text: string, kind: string): Thought | null {
  if (kind !== 'warn') return null;
  const t = text.trim();
  for (const [re, fn] of NOTICE_RULES) {
    const m = re.exec(t);
    if (m) return fn(m);
  }
  return null;
}

/** Coletilla de la simulación cuando lo conseguido no cabe en la mochila (va a una caja a tus pies). */
const OVERFLOW = /\s*\(no cabía todo: el resto está en una caja a tus pies\)\s*$/i;

/**
 * Un éxito con la coletilla «(no cabía todo: el resto está en una caja a tus pies)»: el aviso se queda
 * con lo conseguido («Recuperas 2× Tornillería») y lo que no cabe es la burbuja de la mochila tachada
 * con el objeto que rebota y cae a sus pies. null si el texto no la lleva.
 */
export function overflowThought(text: string): { text: string; thought: Thought } | null {
  if (!OVERFLOW.test(text)) return null;
  const clean = text.replace(OVERFLOW, '');
  const t = thoughtFor('lleno');
  // Lo último que se recibe («Entregas 2× Madera y recibes 1× Cuerda» → la cuerda).
  let last: string | null = null;
  for (const m of clean.matchAll(/\d+\s*×\s*([^,·()]+?)(?=\s*(?:,|·|\sy\s|$))/g)) last = m[1]!;
  const id = last ? itemByName(last) : null;
  if (id) t.bounce = id;
  return { text: clean, thought: t };
}

/**
 * Segunda línea de un aviso de acción («Falta martillo», «Bebe antes», «Muy lejos»…) → icono con
 * marca, sin texto. null: se deja el texto (nombres, «Martilleando…», «¡Elige rumbo!»).
 */
export function promptSubThought(sub: string | undefined): Thought | null {
  if (!sub) return null;
  const s = sub.trim();
  if (/^Muy lejos$/i.test(s)) return thoughtFor('lejos', { glyph: 'person' });
  if (/^Bebe antes$/i.test(s)) return thoughtFor('sed');
  if (/^Come antes$/i.test(s)) return thoughtFor('hambre');
  if (/^Falta\s+(.+)$/i.test(s)) {
    const id = itemByName(s.replace(/^Falta\s+/i, ''));
    return thoughtFor('falta', id ? { item: id } : { glyph: 'box' });
  }
  if (/^No cabe todo$/i.test(s)) return thoughtFor('lleno');
  if (/^(?:Lleno|Bandeja llena)$/i.test(s)) return thoughtFor('no', { glyph: 'box' });
  if (/^Descargadas$/i.test(s)) return thoughtFor('falta', { glyph: 'battery' });
  if (/^(?:Aún no tienes sueño|No tienes sueño)/i.test(s)) return thoughtFor('sin_sueno');
  if (/^Tienes demasiada sed/i.test(s)) return thoughtFor('sed');
  if (/^Tienes demasiada hambre/i.test(s)) return thoughtFor('hambre');
  if (/^Sin energía$/i.test(s)) return thoughtFor('falta', { glyph: 'power' });
  if (/^Apagado$/i.test(s)) return { glyph: 'power', mark: 'no' };
  if (/^(?:Sin combustible|Falta leña|Sin leña)/i.test(s)) return thoughtFor('falta', { item: 'madera' });
  if (/^Acércate a la cama/i.test(s)) return thoughtFor('lejos', { glyph: 'bed' });
  // El cubo junto a la borda mirando a cubierta (o sin borda a mano): las olas con la interrogación.
  if (/^Mira hacia el agua$|Acércate a la borda|junto a la borda/i.test(s)) return thoughtFor('donde', { glyph: 'waves' });
  if (/está durmiendo ahí$/i.test(s)) return thoughtFor('espera', { glyph: 'moon' });
  if (/^Esa cama es de/i.test(s)) return null;
  return null;
}

/* ------------------------------------------------------------------ */
/* La burbuja viva (sin DOM)                                           */
/* ------------------------------------------------------------------ */

export interface LiveThought {
  id: number;
  thought: Thought;
  key: string;
  born: number;
  /** Punto del barco al que se ancla (modo construcción: el fantasma); null = el gatito. */
  anchor: { x: number; y: number; z: number } | null;
}

/** La burbuja en pantalla: una sola (la nueva sustituye), sin repetir la misma antes de 2 s. */
export class Thoughts {
  current: LiveThought | null = null;
  private lastAt = new Map<string, number>();
  private nextId = 1;
  /** Reloj propio (s): lo avanza el bucle del juego (`tick`), también en el modo construcción. */
  now = 0;
  /** Últimas burbujas (depuración y pruebas). */
  readonly recent: string[] = [];

  tick(dt: number): void {
    if (dt > 0 && Number.isFinite(dt)) this.now += Math.min(0.25, dt);
  }

  /** Muestra `t` en el instante `now` (s). false si es la misma de hace menos de THOUGHT_REPEAT. */
  show(t: Thought, now: number = this.now, anchor: { x: number; y: number; z: number } | null = null): boolean {
    const key = thoughtKey(t);
    const last = this.lastAt.get(key) ?? -Infinity;
    if (now - last < THOUGHT_REPEAT) return false;
    this.lastAt.set(key, now);
    if (this.lastAt.size > 32) this.lastAt.clear();
    this.current = { id: this.nextId++, thought: t, key, born: now, anchor };
    this.recent.push(key);
    if (this.recent.length > 8) this.recent.shift();
    return true;
  }

  /** La burbuja viva en `now` (null si ya se fue). */
  live(now: number = this.now): LiveThought | null {
    const c = this.current;
    if (c && now - c.born > THOUGHT_LIFE) this.current = null;
    return this.current;
  }

  clear(): void {
    this.current = null;
  }
}

/* ------------------------------------------------------------------ */
/* Dibujo                                                              */
/* ------------------------------------------------------------------ */

/** Color del pictograma de cada concepto (el resto, tinta). */
const GLYPH_TINT: Record<string, string> = {
  thirst: '#2f9bd6',
  drop: '#2f9bd6',
  hunger: '#e8892f',
  energy: '#f2b705',
  bed: '#6b5bd2',
  moon: '#6b5bd2',
  bag: '#9a6331',
  box: '#9a6331',
  fire: '#ee6a2a',
  power: '#e0a800',
  sun: '#f2a900',
  waves: '#2f9bd6',
  sprout: '#4caf50',
  health: '#e2574c',
  book: '#7b4f2c',
};

const INK = '#1b2227';

/** Dibujo de la marca (SVG en una caja de 48×48 sobre el icono, o en su chapita). */
export function markSvg(mark: ThoughtMark): string {
  const svg = (body: string, vb = '0 0 48 48'): string => `<svg viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;
  switch (mark) {
    case 'falta':
    case 'no':
      // Tachado rojo con contorno de tinta (de esquina a esquina, como en los carteles).
      return svg(
        `<line x1="9" y1="39" x2="39" y2="9" stroke="${INK}" stroke-width="10" stroke-linecap="round"/>` +
          `<line x1="9" y1="39" x2="39" y2="9" stroke="#e5484d" stroke-width="5.5" stroke-linecap="round"/>`,
      );
    case 'donde':
      return svg(
        `<circle cx="12" cy="12" r="10.5" fill="#ffd84d" stroke="${INK}" stroke-width="2.6"/>` +
          `<path d="M8.6 9.4a3.5 3.5 0 1 1 5.2 3c-1.2.7-1.8 1.3-1.8 2.6" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>` +
          `<circle cx="12" cy="18.2" r="1.6" fill="${INK}"/>`,
        '0 0 24 24',
      );
    case 'espera':
      return svg(
        `<circle cx="12" cy="12" r="10.5" fill="#fff7e6" stroke="${INK}" stroke-width="2.6"/>` +
          `<path d="M12 6.5V12l3.6 2.2" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,
        '0 0 24 24',
      );
    case 'lejos':
      // Pasitos: dos huellas de gatito, una detrás de otra.
      return svg(
        `<circle cx="12" cy="12" r="10.5" fill="#fff7e6" stroke="${INK}" stroke-width="2.6"/>` +
          `<g fill="${INK}"><ellipse cx="8.6" cy="15.2" rx="2.1" ry="1.7"/><circle cx="6.6" cy="12.6" r=".8"/><circle cx="8.6" cy="12" r=".8"/><circle cx="10.6" cy="12.6" r=".8"/>` +
          `<ellipse cx="15.4" cy="10.2" rx="2.1" ry="1.7"/><circle cx="13.4" cy="7.6" r=".8"/><circle cx="15.4" cy="7" r=".8"/><circle cx="17.4" cy="7.6" r=".8"/></g>`,
        '0 0 24 24',
      );
  }
}

/** HTML de la burbuja (contenido; la forma y la colita las pone el CSS). */
export function thoughtHtml(t: Thought): string {
  const ico = t.item ? itemIcon(t.item) : glyph(t.glyph ?? 'hand');
  const tint = t.item ? '' : ` style="color:${GLYPH_TINT[t.glyph ?? ''] ?? INK}"`;
  const cross = t.mark === 'falta' || t.mark === 'no';
  const badge = t.mark && !cross ? `<span class="th-badge th-${t.mark}">${markSvg(t.mark)}</span>` : '';
  const strike = cross ? `<span class="th-strike">${markSvg(t.mark!)}</span>` : '';
  const label = t.label ? `<b class="th-label">${t.label}</b>` : '';
  return `<span class="th-ico${t.item ? ' th-item' : ' th-glyph'}"${tint}>${ico}</span>${strike}${badge}${label}`;
}

const _v = new THREE.Vector3();

/** Altura de la burbuja sobre los pies del gatito (m): encima de la cabezota chibi. */
export const THOUGHT_HEAD_Y = 1.45;

/** Posición fija en primera persona (o sin gatito a la vista): junto a la mira, arriba a la derecha. */
export function firstPersonSpot(w: number, h: number): { x: number; y: number } {
  return { x: w / 2 + Math.min(120, w * 0.07), y: h / 2 - Math.min(130, h * 0.14) };
}

/**
 * Dibujo de la burbuja. Se actualiza cada fotograma con el punto (mundo) sobre la cabeza del gatito
 * o null (primera persona: sitio fijo junto a la mira).
 */
export class ThoughtView {
  readonly root: HTMLDivElement;
  private el: HTMLDivElement | null = null;
  private shownId = 0;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'cf-thoughts';
    this.root.setAttribute('aria-hidden', 'true');
    container.appendChild(this.root);
  }

  /** ¿Hay una burbuja a la vista? (pruebas y escenas). */
  get visible(): boolean {
    return !!this.el;
  }

  /**
   * `live`: la burbuja viva (o null). `head`: punto del mundo sobre la cabezota (null = sitio fijo).
   * `camera` proyecta el punto; `w`/`h` son el tamaño del lienzo en píxeles CSS.
   */
  update(live: LiveThought | null, now: number, head: THREE.Vector3 | null, camera: THREE.Camera, w: number, h: number, show: boolean, screen: { x: number; y: number } | null = null): void {
    if (!live || !show) {
      if (this.el) {
        this.el.remove();
        this.el = null;
      }
      if (!live) this.shownId = 0;
      return;
    }
    if (live.id !== this.shownId || !this.el) {
      this.el?.remove();
      const el = document.createElement('div');
      el.className = `cf-thought${live.thought.mark ? ` th-m-${live.thought.mark}` : ''}`;
      const bounce = live.thought.bounce ? `<span class="th-bounce">${itemIcon(live.thought.bounce)}</span>` : '';
      el.innerHTML = `<div class="th-bub">${thoughtHtml(live.thought)}</div><i class="th-tail th-t1"></i><i class="th-tail th-t2"></i>${bounce}`;
      this.root.appendChild(el);
      this.el = el;
      this.shownId = live.id;
    }
    let x: number;
    let y: number;
    let side = 1;
    const spot = firstPersonSpot(w, h);
    if (screen) {
      // Con un panel delante: junto a lo que se señala (la ficha del material que falta).
      x = screen.x;
      y = screen.y;
      if (x > w - 140) side = -1;
    } else if (head) {
      _v.copy(head).project(camera);
      if (_v.z < 1 && Math.abs(_v.x) < 1.2 && Math.abs(_v.y) < 1.2) {
        x = (_v.x * 0.5 + 0.5) * w;
        y = (-_v.y * 0.5 + 0.5) * h;
        // A la derecha de la cabezota (la colita baja hacia ella); en el borde derecho, a la izquierda.
        if (x > w - 140) side = -1;
      } else {
        x = spot.x;
        y = spot.y;
      }
    } else {
      x = spot.x;
      y = spot.y;
    }
    // Nunca cortada por el borde (la cabezota cerca del borde de arriba, el gatito desmayado visto
    // desde arriba…): la nube ocupa ~110 px por encima del punto y ~110 px hacia su lado (thought.css).
    if (w > 240 && h > 180) {
      y = Math.max(118, Math.min(h - 8, y));
      x = side > 0 ? Math.max(8, Math.min(w - 112, x)) : Math.max(112, Math.min(w - 8, x));
    }
    // Se va con un encogimiento corto al final de su vida.
    const age = now - live.born;
    const out = Math.max(0, Math.min(1, (age - (THOUGHT_LIFE - 0.22)) / 0.22));
    this.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    this.el.style.setProperty('--th-out', out.toFixed(3));
    this.el.classList.toggle('th-left', side < 0);
  }

  reset(): void {
    this.el?.remove();
    this.el = null;
    this.shownId = 0;
  }
}
