/**
 * [AGENTE coleccion] PECERA en la interfaz.
 *
 * - `fishSvg(especie)`: dibujo cartoon de cada especie (SVG en texto: forma y colores de
 *   `data/fish.ts`, contorno tinta y ojazos), y `treasureSvg(id)` para los tesoros.
 * - `showCatchCard(captura)`: tarjeta grande al sacar un pez («¡Caballa! 32 cm») con sello «¡Nuevo!»
 *   o «¡Récord!», estrellas de rareza y sonido. Cola: si llega otra (pelea perfecta), sale después.
 *   `showTreasureCard` hace lo mismo con un tesoro de un cofre (evento de la Pecera en el bus).
 * - `collectionPage(env)`: página «Pecera» del Diario: ojos de buey con todas las especies (las que
 *   faltan, en silueta con «?» y su pista de dónde y cuándo), récord y capturas, contador «12/20»,
 *   ficha de la elegida y la vitrina de tesoros.
 * - Sin `document` (pruebas en Node) las tarjetas no hacen nada.
 */
import type { EventBus } from '../core/EventBus';
import { FISH, FISH_SPECIES, RARITY_NAME, RARITY_STARS, REGION_SHORT, TEMPER_NAME, TREASURE, TREASURES, type FishSpecies } from '../data/fish';
import { registerDebug } from '../game/debug';
import { onCollectionEvent, type CollectionEvent, type CollectionView, type FishCatch } from '../sim/collection';
import type { UiEnv } from './env';
import { glyph } from './icons';
import { cx, h, type VNode } from './vdom';
import './collection.css';

/* ================================================================== */
/* Dibujos                                                             */
/* ================================================================== */

const INK = '#12233a';
const ST = `stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`;
const ST2 = `stroke="${INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"`;

function eye(x: number, y: number, r = 6.5): string {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" ${ST2}/><circle cx="${(x + r * 0.2).toFixed(1)}" cy="${(y + r * 0.08).toFixed(1)}" r="${(r * 0.56).toFixed(1)}" fill="${INK}"/><circle cx="${(x + r * 0.42).toFixed(1)}" cy="${(y - r * 0.24).toFixed(1)}" r="${(r * 0.22).toFixed(1)}" fill="#fff"/>`;
}

const blush = (x: number, y: number): string => `<ellipse cx="${x}" cy="${y}" rx="4.2" ry="2.4" fill="#ff7f9a" opacity=".55"/>`;
const smile = (x: number, y: number): string => `<path d="M${x} ${y} q-3 3.2 -6.5 1.4" fill="none" ${ST2}/>`;

/** Brillo de cuatro puntas. */
function sparkle(x: number, y: number, r: number): string {
  const k = r * 0.28;
  return `<path d="M${x} ${y - r} L${x + k} ${y - k} L${x + r} ${y} L${x + k} ${y + k} L${x} ${y + r} L${x - k} ${y + k} L${x - r} ${y} L${x - k} ${y - k} Z" fill="#fff" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`;
}

/** Pez de silueta clásica mirando a la derecha. `tall` estira el cuerpo en vertical (dorada). */
function classicFish(sp: FishSpecies, uid: string, tall = 1, extras: { before?: string; after?: string } = {}): string {
  const L = sp.look;
  const Y = (y: number) => (40 + (y - 40) * tall).toFixed(1);
  /** Aletas: dentro del dibujo aunque el cuerpo sea alto. */
  const Yf = (y: number) => Math.max(3.5, Math.min(76.5, 40 + (y - 40) * tall)).toFixed(1);
  const body = `M24 40 C30 ${Y(22)} 50 ${Y(15)} 70 ${Y(16)} C86 ${Y(17)} 98 ${Y(28)} 102 ${Y(38)} C103 ${Y(41)} 102 ${Y(44)} 100 ${Y(46)} C94 ${Y(58)} 80 ${Y(64)} 64 ${Y(64)} C44 ${Y(64)} 30 ${Y(56)} 24 40 Z`;
  const belly = `M28 ${Y(46)} C40 ${Y(58)} 54 ${Y(63)} 66 ${Y(63)} C80 ${Y(63)} 92 ${Y(57)} 100 ${Y(46)} C88 ${Y(52)} 74 ${Y(54)} 62 ${Y(54)} C50 ${Y(54)} 38 ${Y(51)} 28 ${Y(46)} Z`;
  const tail = sp.id === 'atun' || sp.id === 'pez_espada' ? `M30 40 C22 30 14 18 6 12 C14 26 14 54 6 68 C14 62 22 50 30 40 Z` : `M30 40 C22 32 14 24 7 20 C12 32 12 48 7 60 C14 56 22 48 30 40 Z`;
  const dorsal = sp.id === 'pez_espada' ? `M44 ${Y(21)} C44 2 60 0 74 ${Y(18)} Z` : `M48 ${Y(19)} C52 ${Yf(7)} 64 ${Yf(5)} 75 ${Y(17)} Z`;
  const anal = `M52 ${Y(61)} C54 ${Yf(71)} 62 ${Yf(73)} 69 ${Y(63)} Z`;
  let pattern = '';
  switch (L.pattern) {
    case 'manchas':
      pattern = [
        [44, 29, 2.6],
        [55, 24, 2.3],
        [66, 22, 2.1],
        [52, 33, 2],
        [63, 30, 1.9],
        [76, 26, 1.8],
        [40, 36, 1.8],
      ]
        .map(([x, y, r]) => `<circle cx="${x}" cy="${Y(y!)}" r="${r}" fill="${L.accent}"/>`)
        .join('');
      break;
    case 'ondas':
      pattern = `<path d="M34 ${Y(33)} q6 -7 12 0 t12 0 t12 0 t12 0" fill="none" stroke="${L.accent}" stroke-width="2.6" stroke-linecap="round"/><path d="M44 ${Y(25)} q6 -6 11 0 t11 0 t11 0" fill="none" stroke="${L.accent}" stroke-width="2.4" stroke-linecap="round"/>`;
      break;
    case 'rayas':
      pattern = `<path d="M79 ${Y(20)} C74 ${Y(30)} 74 ${Y(50)} 79 ${Y(61)} L87 ${Y(58)} C83 ${Y(48)} 83 ${Y(32)} 87 ${Y(22)} Z" fill="${L.accent}" ${ST2}/><path d="M56 ${Y(16)} C51 ${Y(30)} 51 ${Y(50)} 56 ${Y(64)} L65 ${Y(64)} C60 ${Y(50)} 60 ${Y(30)} 65 ${Y(16)} Z" fill="${L.accent}" ${ST2}/><path d="M33 ${Y(31)} C31 ${Y(37)} 31 ${Y(44)} 33 ${Y(50)} L38 ${Y(54)} C36 ${Y(46)} 36 ${Y(34)} 38 ${Y(27)} Z" fill="${L.accent}" ${ST2}/>`;
      break;
    case 'franja':
      pattern = `<path d="M77 ${Y(25)} Q85 ${Y(19)} 94 ${Y(26)}" fill="none" stroke="${INK}" stroke-width="6.5" stroke-linecap="round"/><path d="M77 ${Y(25)} Q85 ${Y(19)} 94 ${Y(26)}" fill="none" stroke="${L.accent}" stroke-width="3.6" stroke-linecap="round"/><circle cx="76" cy="${Y(31)}" r="3" fill="${INK}" opacity=".55"/>`;
      break;
    case 'rayo':
      pattern = `<path d="M36 ${Y(42)} L50 ${Y(30)} L52 ${Y(40)} L66 ${Y(27)} L68 ${Y(38)} L84 ${Y(28)}" fill="none" stroke="${INK}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/><path d="M36 ${Y(42)} L50 ${Y(30)} L52 ${Y(40)} L66 ${Y(27)} L68 ${Y(38)} L84 ${Y(28)}" fill="none" stroke="${L.accent}" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round"/>`;
      break;
    case 'brillo':
      pattern = [
        [42, 34],
        [52, 28],
        [62, 26],
        [50, 40],
        [60, 36],
        [72, 30],
        [70, 42],
      ]
        .map(([x, y]) => `<path d="M${x! - 3.5} ${Y(y!)} q3.5 4 7 0" fill="none" stroke="${L.accent}" stroke-width="2" stroke-linecap="round"/>`)
        .join('');
      break;
    default:
      break;
  }
  const clip = `cf-${uid}`;
  const ghost = L.ghost ? ' opacity=".82"' : '';
  return (
    `<g${ghost}>` +
    (extras.before ?? '') +
    `<path d="${tail}" fill="${L.fin}" ${ST}/>` +
    `<path d="${dorsal}" fill="${L.fin}" ${ST}/>` +
    `<path d="${anal}" fill="${L.fin}" ${ST}/>` +
    `<clipPath id="${clip}"><path d="${body}"/></clipPath>` +
    `<path d="${body}" fill="${L.body}"/>` +
    `<g clip-path="url(#${clip})"><path d="${belly}" fill="${L.belly}"/>${pattern}<path d="M24 ${Y(30)} C40 ${Y(20)} 70 ${Y(16)} 96 ${Y(28)}" fill="none" stroke="#fff" stroke-width="3" opacity=".35" stroke-linecap="round"/></g>` +
    `<path d="${body}" fill="none" ${ST}/>` +
    `<path d="M80 ${Y(29)} C76 ${Y(36)} 76 ${Y(45)} 80 ${Y(52)}" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" opacity=".45"/>` +
    `<path d="M71 ${Y(44)} C66 ${Y(51)} 60 ${Y(55)} 55 ${Y(55)} C59 ${Y(48)} 64 ${Y(44)} 71 ${Y(41)} Z" fill="${L.fin}" ${ST2}/>` +
    eye(88, Number(Y(33)), 6.6) +
    blush(85, Number(Y(45))) +
    smile(101, Number(Y(44))) +
    (extras.after ?? '') +
    `</g>`
  );
}

function puffer(sp: FishSpecies): string {
  const L = sp.look;
  const spikes = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    const p = (r: number, da = 0) => `${(60 + Math.cos(a + da) * r).toFixed(1)} ${(42 + Math.sin(a + da) * r * 0.92).toFixed(1)}`;
    return `<path d="M${p(24, -0.13)} L${p(33)} L${p(24, 0.13)} Z" fill="${L.fin}" ${ST2}/>`;
  }).join('');
  const spots = [
    [50, 26],
    [60, 22],
    [70, 26],
    [44, 34],
    [56, 31],
  ]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.4" fill="${L.accent}"/>`)
    .join('');
  return (
    `<path d="M36 42 L20 30 L23 42 L20 54 Z" fill="${L.fin}" ${ST}/>` +
    spikes +
    `<ellipse cx="60" cy="42" rx="26" ry="24" fill="${L.body}" ${ST}/>` +
    `<path d="M36 46 C42 62 78 62 85 46 C74 54 46 54 36 46 Z" fill="${L.belly}"/>` +
    spots +
    `<path d="M58 46 C54 52 50 54 46 54 C49 48 53 45 58 44 Z" fill="${L.fin}" ${ST2}/>` +
    eye(70, 35, 8) +
    blush(68, 48) +
    `<circle cx="85" cy="45" r="2.8" fill="#c2405a" ${ST2}/>`
  );
}

function ray(sp: FishSpecies): string {
  const L = sp.look;
  const spots = [
    [46, 30],
    [74, 30],
    [54, 40],
    [66, 40],
    [36, 36],
    [84, 36],
  ]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="${L.accent}"/>`)
    .join('');
  return (
    `<path d="M60 55 C62 66 70 74 92 76" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/><path d="M60 55 C62 66 70 74 92 76" fill="none" stroke="${L.fin}" stroke-width="2.2" stroke-linecap="round"/>` +
    `<path d="M60 10 C70 12 86 24 110 36 C90 44 74 50 60 60 C46 50 30 44 10 36 C34 24 50 12 60 10 Z" fill="${L.body}" ${ST}/>` +
    `<path d="M24 37 C40 42 50 48 60 56 C70 48 80 42 96 37 C82 40 70 44 60 48 C50 44 38 40 24 37 Z" fill="${L.belly}" opacity=".55"/>` +
    spots +
    `<path d="M60 10 C70 12 86 24 110 36 C90 44 74 50 60 60 C46 50 30 44 10 36 C34 24 50 12 60 10 Z" fill="none" ${ST}/>` +
    eye(52, 24, 4.6) +
    eye(68, 24, 4.6) +
    `<path d="M56 32 q4 3 8 0" fill="none" ${ST2}/>`
  );
}

function squid(sp: FishSpecies): string {
  const L = sp.look;
  const tent = [
    'M28 34 C18 26 12 30 6 24',
    'M26 38 C16 36 10 40 3 37',
    'M26 42 C16 44 10 42 3 46',
    'M28 46 C18 54 12 50 6 57',
    'M30 48 C24 60 16 62 12 68',
  ];
  return (
    tent.map((d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="7.5" stroke-linecap="round"/>`).join('') +
    tent.map((d) => `<path d="${d}" fill="none" stroke="${L.fin}" stroke-width="4" stroke-linecap="round"/>`).join('') +
    `<path d="M90 30 L112 20 L106 40 Z" fill="${L.fin}" ${ST}/><path d="M90 50 L112 60 L106 40 Z" fill="${L.fin}" ${ST}/>` +
    `<path d="M34 40 C40 26 72 22 98 31 L110 40 L98 49 C72 58 40 54 34 40 Z" fill="${L.body}" ${ST}/>` +
    `<path d="M40 44 C56 52 80 52 100 46 C80 48 58 48 40 44 Z" fill="${L.belly}"/>` +
    [
      [56, 33],
      [68, 31],
      [80, 33],
      [62, 39],
      [74, 38],
      [88, 37],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2" fill="${L.accent}"/>`)
      .join('') +
    `<ellipse cx="32" cy="40" rx="10" ry="12" fill="${L.body}" ${ST}/>` +
    eye(31, 37, 6) +
    blush(36, 46)
  );
}

function octopus(sp: FishSpecies): string {
  const L = sp.look;
  const legs = ['M44 52 C38 62 28 64 24 58 C22 54 26 52 28 55', 'M52 54 C50 66 42 72 36 70', 'M60 55 C60 68 56 74 52 76', 'M68 54 C70 66 78 72 84 70', 'M76 52 C82 62 92 64 96 58 C98 54 94 52 92 55', 'M82 48 C92 52 100 48 104 42'];
  return (
    legs.map((d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round"/>`).join('') +
    legs.map((d) => `<path d="${d}" fill="none" stroke="${L.body}" stroke-width="6" stroke-linecap="round"/>`).join('') +
    `<path d="M36 44 C34 20 50 8 62 8 C76 8 90 20 88 44 C88 51 84 55 78 55 L46 55 C40 55 36 51 36 44 Z" fill="${L.body}" ${ST}/>` +
    `<path d="M44 16 C50 12 58 11 62 12" fill="none" stroke="#fff" stroke-width="3" opacity=".4" stroke-linecap="round"/>` +
    [
      [48, 22],
      [76, 24],
      [70, 15],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="${L.belly}" opacity=".8"/>`)
      .join('') +
    eye(53, 35, 6) +
    eye(71, 35, 6) +
    blush(48, 45) +
    blush(77, 45) +
    `<path d="M58 46 q4 4 8 0" fill="none" ${ST2}/>`
  );
}

function crab(sp: FishSpecies): string {
  const L = sp.look;
  const legs = ['M38 50 L22 54 L16 64', 'M40 54 L26 62 L24 72', 'M82 50 L98 54 L104 64', 'M80 54 L94 62 L96 72'];
  const claw = (x: number, flip: number) => {
    const X = (v: number) => (60 + (v - 60) * flip).toFixed(1);
    return `<path d="M${X(44)} 40 L${X(34)} 26" fill="none" stroke="${INK}" stroke-width="8" stroke-linecap="round"/><path d="M${X(44)} 40 L${X(34)} 26" fill="none" stroke="${L.fin}" stroke-width="4.5" stroke-linecap="round"/><path d="M${X(x)} 20 C${X(x - 2)} 8 ${X(x + 14)} 4 ${X(x + 16)} 12 L${X(x + 8)} 16 L${X(x + 16)} 20 C${X(x + 12)} 30 ${X(x)} 30 ${X(x)} 20 Z" fill="${L.body}" ${ST}/>`;
  };
  return (
    legs.map((d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`).join('') +
    legs.map((d) => `<path d="${d}" fill="none" stroke="${L.fin}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`).join('') +
    claw(20, 1) +
    claw(20, -1) +
    `<path d="M54 36 L52 24 M66 36 L68 24" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
    `<ellipse cx="60" cy="48" rx="27" ry="16" fill="${L.body}" ${ST}/>` +
    `<path d="M36 52 C46 62 74 62 84 52 C74 57 46 57 36 52 Z" fill="${L.belly}"/>` +
    eye(52, 22, 4.8) +
    eye(68, 22, 4.8) +
    blush(46, 50) +
    blush(74, 50) +
    `<path d="M55 51 q5 4 10 0" fill="none" ${ST2}/>`
  );
}

function eel(sp: FishSpecies): string {
  const L = sp.look;
  const d = 'M8 52 C22 30 40 64 58 46 C72 32 84 36 96 38';
  return (
    `<path d="${d}" fill="none" stroke="${INK}" stroke-width="17" stroke-linecap="round"/>` +
    `<path d="${d}" fill="none" stroke="${L.body}" stroke-width="11" stroke-linecap="round"/>` +
    `<path d="M10 56 C24 36 40 68 58 51 C72 38 84 42 94 43" fill="none" stroke="${L.belly}" stroke-width="3.4" stroke-linecap="round" opacity=".9"/>` +
    `<path d="M14 44 C24 28 38 54 54 40 C66 28 78 28 88 31" fill="none" stroke="${L.fin}" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="1 5"/>` +
    `<path d="M88 30 C96 26 108 28 112 36 C112 42 104 46 92 46 Z" fill="${L.body}" ${ST}/>` +
    eye(101, 34, 4.8) +
    `<path d="M112 38 q-5 3 -10 2" fill="none" ${ST2}/>` +
    blush(98, 42)
  );
}

function sunfish(sp: FishSpecies): string {
  const L = sp.look;
  return (
    `<path d="M50 18 L58 2 L70 15 Z" fill="${L.fin}" ${ST}/><path d="M50 62 L58 78 L70 65 Z" fill="${L.fin}" ${ST}/>` +
    `<path d="M32 26 C22 32 22 48 32 54 C28 46 28 34 32 26 Z" fill="${L.fin}" ${ST}/>` +
    `<path d="M30 40 C30 20 46 12 64 12 C84 12 98 24 100 40 C98 56 84 68 64 68 C46 68 30 60 30 40 Z" fill="${L.body}" ${ST}/>` +
    `<path d="M34 50 C44 64 84 66 97 48 C84 56 48 58 34 50 Z" fill="${L.belly}"/>` +
    [
      [48, 28],
      [58, 24],
      [52, 40],
      [42, 36],
      [64, 34],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.4" fill="${L.accent}" opacity=".7"/>`)
      .join('') +
    `<path d="M74 44 C70 50 66 52 62 52 C64 46 68 43 74 42 Z" fill="${L.fin}" ${ST2}/>` +
    eye(84, 32, 6) +
    blush(82, 44) +
    `<circle cx="99" cy="41" r="2.4" fill="${INK}"/>`
  );
}

function angler(sp: FishSpecies): string {
  const L = sp.look;
  const teeth = [80, 85, 90, 95].map((x, i) => `<path d="M${x} ${52 - i * 1.6} l2 -4 l2 4.4 Z" fill="#fff" stroke="${INK}" stroke-width="1"/>`).join('');
  return (
    `<circle cx="98" cy="9" r="9" fill="${L.accent}" opacity=".35"/>` +
    `<path d="M70 18 C72 4 88 0 96 7" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
    `<circle cx="98" cy="9" r="5.2" fill="${L.accent}" ${ST2}/><circle cx="96.5" cy="7.5" r="1.6" fill="#fff"/>` +
    `<path d="M32 44 L14 30 L17 44 L14 58 Z" fill="${L.fin}" ${ST}/>` +
    `<path d="M30 44 C30 24 48 16 64 16 C84 16 98 28 98 44 C98 58 84 66 64 66 C46 66 30 60 30 44 Z" fill="${L.body}" ${ST}/>` +
    `<path d="M36 52 C46 63 80 64 94 52 C80 58 48 58 36 52 Z" fill="${L.belly}"/>` +
    `<path d="M74 54 Q86 62 98 46" fill="none" ${ST}/>` +
    teeth +
    `<path d="M60 42 C56 48 50 50 46 50 C49 44 54 41 60 40 Z" fill="${L.fin}" ${ST2}/>` +
    eye(78, 32, 7.2) +
    [
      [44, 30],
      [52, 24],
      [40, 40],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.8" fill="${L.accent}" opacity=".9"/>`)
      .join('')
  );
}

function seahorse(sp: FishSpecies): string {
  const L = sp.look;
  const tail = 'M58 56 C62 70 52 78 45 72 C40 67 46 61 51 66';
  return (
    `<path d="${tail}" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round"/>` +
    `<path d="${tail}" fill="none" stroke="${L.body}" stroke-width="5.6" stroke-linecap="round"/>` +
    `<path d="M50 36 L38 31 L40 43 L50 46 Z" fill="${L.fin}" ${ST2}/>` +
    `<path d="M56 6 L57 0 L61 5 L65 1 L66 7" fill="${L.fin}" ${ST2}/>` +
    `<path d="M55 8 C63 2 76 6 76 14 L92 13 L92 20 L76 21 C74 26 72 28 74 32 C84 38 82 54 70 58 C62 61 55 57 55 50 C55 44 49 40 49 32 C49 24 53 22 53 16 C53 12 53 10 55 8 Z" fill="${L.body}" ${ST}/>` +
    `<path d="M66 38 q6 2 11 0 M65 45 q6 2 12 0 M64 52 q5 2 10 -1" fill="none" stroke="${L.fin}" stroke-width="2.4" stroke-linecap="round"/>` +
    `<path d="M70 34 C78 40 78 50 70 55 C74 48 74 40 70 34 Z" fill="${L.belly}"/>` +
    eye(65, 13, 4.8) +
    blush(71, 21)
  );
}

function flyingFish(sp: FishSpecies, uid: string): string {
  const L = sp.look;
  return classicFish(sp, uid, 0.85, {
    before: `<path d="M58 36 C48 20 48 6 64 2 C64 16 66 28 68 38 Z" fill="${L.fin}" opacity=".75" ${ST2}/>`,
    after: `<path d="M62 38 C58 18 72 4 94 6 C86 16 80 28 72 40 Z" fill="${L.fin}" ${ST}/><path d="M66 34 L84 12 M68 37 L88 20" fill="none" stroke="${L.accent}" stroke-width="1.6" stroke-linecap="round" opacity=".7"/>`,
  });
}

function swordfish(sp: FishSpecies, uid: string): string {
  return classicFish(sp, uid, 0.82, { before: `<path d="M96 36 L119 37 L96 42 Z" fill="${sp.look.fin}" ${ST}/>` });
}

const svgCache = new Map<string, string>();

/**
 * Dibujo cartoon de una especie (SVG 120×80). `uid` distingue los recortes cuando hay varios
 * dibujos de la misma especie en pantalla (la Pecera y su ficha, la tarjeta).
 */
export function fishSvg(id: string, uid = 'x'): string {
  const key = `${id}|${uid}`;
  const hit = svgCache.get(key);
  if (hit) return hit;
  const sp = FISH[id] ?? FISH_SPECIES[0]!;
  const u = `${sp.id}-${uid}`;
  let body: string;
  switch (sp.look.shape) {
    case 'alto':
      body = classicFish(sp, u, 1.22);
      break;
    case 'globo':
      body = puffer(sp);
      break;
    case 'raya':
      body = ray(sp);
      break;
    case 'calamar':
      body = squid(sp);
      break;
    case 'pulpo':
      body = octopus(sp);
      break;
    case 'cangrejo':
      body = crab(sp);
      break;
    case 'anguila':
      body = eel(sp);
      break;
    case 'luna':
      body = sunfish(sp);
      break;
    case 'linterna':
      body = angler(sp);
      break;
    case 'caballito':
      body = seahorse(sp);
      break;
    case 'volador':
      body = flyingFish(sp, u);
      break;
    case 'espada':
      body = swordfish(sp, u);
      break;
    default:
      body = classicFish(sp, u, 1);
  }
  if (sp.look.pattern === 'brillo') body += sparkle(14, 14, 6) + sparkle(106, 66, 5) + sparkle(108, 12, 4);
  if (sp.id === 'pez_relampago') body += sparkle(110, 16, 4.5) + sparkle(12, 66, 4);
  const out = `<svg viewBox="0 0 120 80" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${body}</svg>`;
  svgCache.set(key, out);
  return out;
}

/** Tesoros de los cofres (SVG 48×48). */
export function treasureSvg(id: string): string {
  const s = `stroke="${INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"`;
  let b: string;
  switch (id) {
    case 'botella':
      b = `<path d="M20 6h8v6c0 2 6 5 6 11v15c0 3-2 5-5 5H19c-3 0-5-2-5-5V23c0-6 6-9 6-11z" fill="#8fd8c8" opacity=".9" ${s}/><rect x="19" y="3" width="10" height="5" rx="1.5" fill="#c27a3c" ${s}/><rect x="18" y="22" width="12" height="15" rx="1" fill="#fff5dd" ${s}/><path d="M20.5 26h7M20.5 29.5h7M20.5 33h5" stroke="#9a5a28" stroke-width="1.4" stroke-linecap="round"/>`;
      break;
    case 'moneda':
      b = `<circle cx="24" cy="24" r="16" fill="#f4c242" ${s}/><circle cx="24" cy="24" r="11.5" fill="none" stroke="#c98d1c" stroke-width="2"/><path d="M19 30l5-13 5 13M20.6 26h6.8" fill="none" stroke="#9a5a28" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 17a12 12 0 0 1 7-6" fill="none" stroke="#fff" stroke-width="2" opacity=".7" stroke-linecap="round"/>`;
      break;
    case 'brujula':
      b = `<circle cx="24" cy="26" r="16" fill="#f4c242" ${s}/><circle cx="24" cy="26" r="11.5" fill="#fff5dd" ${s}/><rect x="21" y="5" width="6" height="5" rx="2" fill="#c98d1c" ${s}/><path d="M24 16l3.6 10H20.4z" fill="#d8432f" ${s}/><path d="M24 36l-3.6-10h7.2z" fill="#3577b0" ${s}/><circle cx="24" cy="26" r="1.8" fill="${INK}"/>`;
      break;
    case 'catalejo':
      b = `<path d="M6 33l26-17 4 6-26 17z" fill="#c27a3c" ${s}/><path d="M30 17l8-5 4 6-8 5z" fill="#f4c242" ${s}/><path d="M4 33l4-3 4 7-4 3z" fill="#f4c242" ${s}/><path d="M17 25l3 5M24 21l3 5" stroke="#9a5a28" stroke-width="1.6"/>`;
      break;
    case 'perla':
      b = `<path d="M6 30c2-12 12-17 18-17s16 5 18 17c-6 5-30 5-36 0z" fill="#b9a6e0" ${s}/><path d="M6 30c6 8 30 8 36 0" fill="#9a86c8" ${s}/><circle cx="24" cy="26" r="8" fill="#fdf8ff" ${s}/><circle cx="21" cy="23" r="2.4" fill="#fff"/>`;
      break;
    case 'corona':
      b = `<path d="M8 34l-2-18 9 8 9-12 9 12 9-8-2 18z" fill="#ff8a6e" ${s}/><rect x="8" y="33" width="32" height="7" rx="2" fill="#f4c242" ${s}/><circle cx="15" cy="27" r="2.6" fill="#8fe06a" ${s}/><circle cx="24" cy="25" r="2.8" fill="#7fd4ff" ${s}/><circle cx="33" cy="27" r="2.6" fill="#8fe06a" ${s}/>`;
      break;
    default:
      b = `<rect x="8" y="16" width="32" height="22" rx="3" fill="#c27a3c" ${s}/>`;
  }
  return `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${b}</svg>`;
}

/* ================================================================== */
/* Tarjeta de captura                                                  */
/* ================================================================== */

type CardData = { kind: 'pez'; c: FishCatch; bonus: boolean } | { kind: 'tesoro'; e: CollectionEvent };

const queue: CardData[] = [];
/** Tarjeta en pantalla: su nodo, segundos vistos (tiempo de juego), duración y salida en curso. */
let cur: { el: HTMLElement; data: CardData; age: number; dur: number; out: number | null; swoosh: boolean } | null = null;
/** Hay un panel, un menú o la pausa: la tarjeta espera (no sale ni corre su tiempo). Lo fija la interfaz. */
let cardsPaused = false;
let cardSeq = 0;
let cardBus: EventBus | null = null;
/** Tarjetas mostradas (pruebas y escenas). */
export const cardLog: { name: string; stamp: string | null }[] = [];

/** Nombres largos («¡Caballito de mar!»): letra algo menor para que quepan en la tarjeta. */
const nameClass = (name: string): string => (name.length > 16 ? ' long' : '');

/** Estrella de rareza (SVG propio, rellena: no depende de la fuente del sistema). */
const STAR_SVG = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="m12 2.4 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z" fill="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;

function stars(n: number): string {
  return Array.from({ length: 4 }, (_, i) => `<i class="${i < n ? 'on' : ''}">${STAR_SVG}</i>`).join('');
}

/** Duración de la tarjeta (s): más larga si es nueva, récord o legendaria. */
export function cardDuration(c: { isNew: boolean; isRecord?: boolean; rarity?: string; caught?: number; total?: number }): number {
  if (c.isNew && (c.rarity === 'legendaria' || (c.total !== undefined && c.total > 0 && (c.caught ?? 0) >= c.total))) return 4.4;
  return c.isNew || c.isRecord ? 3.4 : 2.4;
}

/** Sello de la tarjeta: «¡Nuevo!», «¡Récord!» o ninguno. */
export function cardStamp(c: { isNew: boolean; isRecord?: boolean }): string | null {
  return c.isNew ? '¡Nuevo!' : c.isRecord ? '¡Récord!' : null;
}

function cardHtml(d: CardData): { html: string; cls: string; label: string; dur: number; sfx: string } {
  if (d.kind === 'tesoro') {
    const e = d.e;
    const stamp = e.isNew ? '¡Nuevo!' : null;
    return {
      html:
        `<div class="cf-rays"></div><div class="cf-card"><div class="cf-ribbon">${glyph('chest')}<span>¡Tesoro!</span></div>` +
        `<div class="cf-fish cf-treasure">${treasureSvg(e.id)}</div><div class="cf-name${nameClass(e.name)}">${e.name}</div>` +
        `<div class="cf-foot"><span class="cf-count">${glyph('chest')}<b>${e.found}/${e.total}</b></span></div></div>` +
        (stamp ? `<div class="cf-stamp new">${stamp}</div>` : ''),
      cls: cx('cf-catch', 'r-rara', e.isNew && 'is-new'),
      label: `Tesoro: ${e.name}${e.isNew ? ', nuevo' : ''}`,
      dur: e.isNew ? 3.4 : 2.4,
      sfx: e.isNew ? 'fanfarria' : 'ui_pop',
    };
  }
  const c = d.c;
  const sp = FISH[c.id];
  const stamp = cardStamp(c);
  const uid = `card${++cardSeq % 4}`;
  return {
    html:
      `<div class="cf-rays"></div><div class="cf-card">` +
      `<div class="cf-ribbon"><span class="cf-stars">${stars(RARITY_STARS[c.rarity])}</span>${d.bonus ? '<span class="cf-bonus">+1</span>' : ''}</div>` +
      `<div class="cf-fish${sp?.look.glow ? ' glow' : ''}">${fishSvg(c.id, uid)}</div>` +
      (c.qty > 1 ? `<div class="cf-qty">×${c.qty}</div>` : '') +
      `<div class="cf-name${nameClass(`¡${c.name}!`)}">¡${c.name}!</div>` +
      `<div class="cf-foot"><span class="cf-size">${glyph('ruler')}<b>${c.cm}</b> cm</span>` +
      `<span class="cf-count">${glyph('fish')}<b>${c.caught}/${c.total}</b></span></div>` +
      (c.isRecord && c.prevBest > 0 ? `<div class="cf-prev">Antes: ${c.prevBest} cm</div>` : '') +
      // Las primeras especies enseñan dónde se ve la colección; la última la celebra.
      (c.isNew && c.caught <= 3 ? `<div class="cf-hint"><span class="kbd">J</span>${glyph('book')}<span>Diario › Pecera</span></div>` : '') +
      (c.isNew && c.total > 0 && c.caught >= c.total ? `<div class="cf-done">${glyph('star')}<span>¡Pecera completa!</span>${glyph('star')}</div>` : '') +
      `</div>` +
      (stamp ? `<div class="cf-stamp ${c.isNew ? 'new' : 'rec'}">${stamp}</div>` : ''),
    cls: cx('cf-catch', `r-${c.rarity}`, c.isNew && 'is-new', c.isRecord && 'is-record'),
    label: `${c.qty > 1 ? `Doble captura: ${c.name}` : c.name}, ${c.cm} cm${c.isNew ? ', especie nueva' : c.isRecord ? ', récord' : ''}`,
    dur: cardDuration(c),
    sfx: c.isNew && (c.rarity === 'rara' || c.rarity === 'legendaria' || c.caught >= c.total) ? 'fanfarria' : c.isNew || c.isRecord ? 'ui_ok' : 'ui_pop',
  };
}

/** Momento (performance.now) en que salió la tarjeta de una especie nueva. */
let newSpeciesShownAt = -Infinity;

/** ¿Acaba de salir una especie nueva? (J abre entonces el Diario por la Pecera, como dice la tarjeta). */
export function recentNewSpecies(ms = 30000): boolean {
  return typeof performance !== 'undefined' && performance.now() - newSpeciesShownAt < ms;
}

/** Congela el carril de avisos mientras se ve una tarjeta (lo engancha la interfaz). */
let cardHold: ((seconds: number) => void) | null = null;

/** La interfaz pasa aquí su `holdToasts`: los avisos esperan a que la tarjeta se vaya. */
export function setCardToastHold(fn: ((seconds: number) => void) | null): void {
  cardHold = fn;
}

function nextCard(): void {
  if (cardsPaused) return;
  const d = queue.shift();
  if (!d) {
    cardHold?.(0);
    return;
  }
  const { html, cls, label, dur, sfx } = cardHtml(d);
  cardLog.push({ name: d.kind === 'pez' ? d.c.name : d.e.name, stamp: d.kind === 'pez' ? cardStamp(d.c) : d.e.isNew ? '¡Nuevo!' : null });
  if (cardLog.length > 20) cardLog.shift();
  const el = document.createElement('div');
  el.className = cls;
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-label', label);
  el.innerHTML = html;
  document.body.appendChild(el);
  if (d.kind === 'pez' && d.c.isNew && typeof performance !== 'undefined') newSpeciesShownAt = performance.now();
  cur = { el, data: d, age: 0, dur, out: null, swoosh: !!el.querySelector('.cf-stamp') };
  cardHold?.(dur + 0.4);
  cardBus?.emit('sfx', { name: sfx });
}

/** Quita del todo la tarjeta en pantalla (sin animación). */
function dropCurrent(): CardData | null {
  if (!cur) return null;
  const c = cur;
  cur = null;
  c.el.remove();
  return c.age < CARD_UNSEEN ? c.data : null;
}

/** Una tarjeta retirada antes de este tiempo (s) apenas se ha visto: vuelve a la cola. */
const CARD_UNSEEN = 0.6;

/**
 * Cada frame (lo llama la interfaz con el `dt` del juego): la tarjeta cuenta su tiempo aquí, no con
 * `window.setTimeout`, así que con la pausa, un menú o pocos fps no se va antes de verse.
 * `paused`: hay un panel, un menú o la pausa; la tarjeta en pantalla se esconde y espera, y las de
 * la cola no salen hasta que se cierre.
 */
export function updateCatchCards(dt: number, o: { paused: boolean } = { paused: false }): void {
  const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
  cardsPaused = !!o.paused;
  const c = cur;
  if (!c) {
    if (!cardsPaused && queue.length) nextCard();
    return;
  }
  if (c.el.classList.contains('held') !== cardsPaused) c.el.classList.toggle('held', cardsPaused);
  if (cardsPaused) {
    // Los avisos siguen esperando mientras la tarjeta espera.
    cardHold?.(0.5);
    return;
  }
  const prev = c.age;
  c.age += step;
  if (c.swoosh && prev < 0.42 && c.age >= 0.42) cardBus?.emit('sfx', { name: 'ui_swoosh', pitch: 1.2 });
  if (c.out === null) {
    if (c.age >= c.dur) {
      c.el.classList.add('out');
      c.out = 0.26;
    }
    return;
  }
  c.out -= step;
  if (c.out <= 0) {
    dropCurrent();
    nextCard();
  }
}

/**
 * Retira la tarjeta del pez o del tesoro al abrir un panel (lo llama `UI.openPanel`): no queda
 * encima del panel. Si acababa de salir (apenas vista) vuelve a la cola; las de la cola esperan a
 * que se cierre el panel (`updateCatchCards` con `paused: false`).
 */
export function dismissCatchCards(): void {
  cardsPaused = true;
  if (!cur) return;
  const back = dropCurrent();
  if (back) queue.unshift(back);
  // Solo suelta los avisos que retenía esta tarjeta (no los de otro «momento»).
  cardHold?.(0);
}

/** ¿Se ve ahora la tarjeta de una captura o de un tesoro? (el sello de logro espera a que se vaya). */
export function catchCardShowing(): boolean {
  return cur !== null && !cardsPaused;
}

function push(d: CardData, bus?: EventBus | null): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (bus) cardBus = bus;
  queue.push(d);
  if (queue.length > 4) queue.splice(0, queue.length - 4);
  if (!cur) nextCard();
}

/** HTML de la tarjeta de una captura (para los tests). */
export function catchCardHtml(c: FishCatch, bonus = false): string {
  return cardHtml({ kind: 'pez', c, bonus }).html;
}

/** Tarjeta grande de la captura (con su sonido). `bonus`: la tirada extra de una pelea perfecta. */
export function showCatchCard(c: FishCatch, bus?: EventBus | null, bonus = false): void {
  push({ kind: 'pez', c, bonus }, bus);
}

/** Tarjeta de un tesoro sacado de un cofre. */
export function showTreasureCard(e: CollectionEvent, bus?: EventBus | null): void {
  push({ kind: 'tesoro', e }, bus);
}

const watched = new WeakSet<object>();

/** Muestra las tarjetas de los tesoros que avise la simulación (una suscripción por bus). */
export function watchCollection(bus: EventBus | null | undefined): void {
  if (!bus || typeof (bus as { on?: unknown }).on !== 'function' || watched.has(bus)) return;
  watched.add(bus);
  onCollectionEvent(bus, (e) => {
    if (e.kind === 'tesoro') showTreasureCard(e, bus);
  });
}

/* ================================================================== */
/* Página «Pecera» del Diario                                          */
/* ================================================================== */

/** Especie elegida en la página (estado de interfaz). */
let pick: string | null = null;

const TIME_GLYPH: Record<string, string> = { amanecer: 'sunrise', dia: 'sun', noche: 'moon' };
const TIME_NAME: Record<string, string> = { amanecer: 'Amanecer', dia: 'Día', noche: 'Noche' };
const WEATHER_GLYPH: Record<string, string> = { despejado: 'sun', nublado: 'cloud', lluvia: 'rain', tormenta: 'storm', niebla: 'fog' };
const WEATHER_NAME: Record<string, string> = { despejado: 'Despejado', nublado: 'Nublado', lluvia: 'Lluvia', tormenta: 'Tormenta', niebla: 'Niebla' };

/**
 * Pista de dónde y cuándo pica, sin abreviaturas: «Todo el mar», «Aquí» (si pica en la región donde
 * está el barco, `here`) o el nombre de una región donde vive; más sus horas y su tiempo.
 */
export function fishHint(sp: FishSpecies, here?: string): { where: string; here: boolean; when: string[]; weather: string[] } {
  const isHere = !!here && !!sp.regions?.includes(here);
  const where = !sp.regions ? 'Todo el mar' : isHere ? 'Aquí' : (REGION_SHORT[sp.regions[0]!] ?? sp.regions[0]!);
  return { where, here: isHere, when: sp.time ? [...sp.time] : [], weather: sp.weather ? [...sp.weather] : [] };
}

const ico = (name: string, title?: string): VNode => h('span', { class: 'gl', html: glyph(name), title: title ?? false });

function hintRow(sp: FishSpecies, full = false, here?: string): VNode {
  const hint = fishHint(sp, here);
  if (!full) {
    // Casilla: una línea corta (dónde y, como mucho, dos iconos: el tiempo raro o la hora).
    const odd = hint.weather.filter((w) => w !== 'despejado' && w !== 'nublado');
    const icons = odd.length
      ? odd.slice(0, 2).map((w) => h('span', { key: `w-${w}`, class: 'pz-tag' }, ico(WEATHER_GLYPH[w] ?? 'cloud', WEATHER_NAME[w])))
      : hint.when.slice(0, 2).map((t) => h('span', { key: `t-${t}`, class: 'pz-tag' }, ico(TIME_GLYPH[t] ?? 'clock', TIME_NAME[t])));
    const title = sp.regions ? sp.regions.map((r) => REGION_SHORT[r] ?? r).join(', ') : false;
    return h('span', { class: 'pz-hint' }, h('span', { class: cx('pz-where', hint.here && 'is-here'), title }, hint.here ? ico('anchor') : null, hint.where), icons);
  }
  // Ficha: todas sus regiones como etiquetas (la del barco, primero y con ancla), horas y tiempo.
  const regs = sp.regions ? [...sp.regions].sort((a, b) => Number(b === here) - Number(a === here)) : null;
  return h(
    'span',
    { class: 'pz-hint' },
    regs
      ? regs.map((r) => h('span', { key: `r-${r}`, class: cx('pz-where', 'pz-reg', r === here && 'is-here') }, ico(r === here ? 'anchor' : 'map'), r === here ? 'Aquí' : (REGION_SHORT[r] ?? r)))
      : h('span', { class: 'pz-where' }, ico('waves'), hint.where),
    hint.when.map((t) => h('span', { key: `t-${t}`, class: 'pz-tag' }, ico(TIME_GLYPH[t] ?? 'clock', TIME_NAME[t]), TIME_NAME[t])),
    hint.weather.map((w) => h('span', { key: `w-${w}`, class: 'pz-tag' }, ico(WEATHER_GLYPH[w] ?? 'cloud', WEATHER_NAME[w]), WEATHER_NAME[w])),
  );
}

/** Prefijo de `pick` cuando lo elegido es un tesoro de la vitrina. */
const TREASURE_PICK = 'tesoro:';

/** Ficha de un tesoro: su dibujo (o silueta), nombre y cuántos; salen de los cofres. */
function treasureDetail(t: CollectionView['treasures'][number]): VNode {
  const found = t.n > 0;
  return h(
    'div',
    { class: cx('pz-detail', 'is-treasure', !found && 'is-unknown'), key: `det-t-${t.def.id}` },
    h('div', { class: 'pz-det-ribbon' }, ico('chest'), 'Tesoro'),
    h('div', { class: 'pz-det-pic', html: treasureSvg(t.def.id) }),
    !found ? h('div', { class: 'pz-det-q' }, '?') : null,
    h('div', { class: 'pz-det-name' }, found ? t.def.name : '???'),
    found ? h('div', { class: 'pz-det-stats' }, h('span', { class: 'pz-stat', title: 'Encontrados' }, ico('chest'), h('b', null, `×${t.n}`))) : null,
    h('span', { class: 'pz-hint' }, h('span', { class: 'pz-where' }, ico('map'), 'Cofres del mar')),
  );
}

function detail(v: CollectionView, here: string): VNode {
  if (pick?.startsWith(TREASURE_PICK)) {
    const t = v.treasures.find((x) => x.def.id === pick!.slice(TREASURE_PICK.length));
    if (t) return treasureDetail(t);
  }
  const e = v.entries.find((x) => x.sp.id === pick) ?? v.entries.find((x) => x.now && !x.caught) ?? v.entries[0]!;
  const sp = e.sp;
  return h(
    'div',
    { class: cx('pz-detail', `r-${sp.rarity}`, !e.caught && 'is-unknown'), key: `det-${sp.id}` },
    h('div', { class: 'pz-det-stars', 'aria-label': RARITY_NAME[sp.rarity], html: stars(RARITY_STARS[sp.rarity]) }),
    h('div', { class: cx('pz-det-pic', e.caught && sp.look.glow && 'glow'), html: fishSvg(sp.id, 'det') }, null),
    !e.caught ? h('div', { class: 'pz-det-q' }, '?') : null,
    h('div', { class: 'pz-det-name' }, e.caught ? sp.name : '???'),
    h('div', { class: 'pz-det-rar' }, RARITY_NAME[sp.rarity], e.caught ? ` · ${TEMPER_NAME[sp.temper]}` : ''),
    e.caught
      ? h(
          'div',
          { class: 'pz-det-stats' },
          h('span', { class: 'pz-stat', title: 'Récord' }, ico('ruler'), h('b', null, `${e.best}`), ' cm'),
          h('span', { class: 'pz-stat', title: 'Capturas' }, ico('fish'), h('b', null, `×${e.n}`)),
        )
      : null,
    hintRow(sp, true, here),
    e.now ? h('div', { class: 'pz-now-tag' }, ico('fish'), '¡Pica ahora!') : null,
  );
}

/** Página «Pecera» del Diario. */
export function collectionPage(env: UiEnv): VNode {
  const v = env.ctx.sim.fishCollection();
  const here = env.ctx.sim.state.voyage?.regionId ?? '';
  const pct = v.total ? v.caught / v.total : 0;
  // Especies nuevas que pican aquí y ahora: la chapa verde lleva a la primera.
  const fresh = v.entries.filter((e) => e.now && !e.caught);
  const head = h(
    'div',
    { class: 'pz-head' },
    h('div', { class: cx('pz-count', v.caught >= v.total && 'done'), 'aria-label': `Especies: ${v.caught} de ${v.total}` }, ico(v.caught >= v.total ? 'star' : 'fish'), h('b', null, `${v.caught}`), h('span', null, `/${v.total}`)),
    h('div', { class: 'pz-bar' }, h('i', { style: { width: `${(pct * 100).toFixed(1)}%` } })),
    h('div', { class: 'pz-chip', title: 'Peces pescados', 'aria-label': `Peces pescados: ${v.catches}` }, ico('fish'), h('b', null, `×${v.catches}`)),
    h('div', { class: 'pz-chip', title: 'Tesoros' }, ico('chest'), h('b', null, `${v.treasuresFound}/${v.treasures.length}`)),
    fresh.length
      ? h(
          'button',
          {
            type: 'button',
            'data-nav': true,
            class: 'pz-chip pz-chip-now',
            title: 'Especies nuevas que pican aquí ahora',
            'aria-label': fresh.length === 1 ? 'Una especie nueva pica aquí ahora' : `${fresh.length} especies nuevas pican aquí ahora`,
            onclick: () => {
              const i = fresh.findIndex((e) => e.sp.id === pick);
              pick = fresh[(i + 1) % fresh.length]!.sp.id;
              env.ctx.bus.emit('sfx', { name: 'ui_tab' });
              env.refresh();
            },
          },
          ico('fish'),
          h('b', null, `${fresh.length}`),
          fresh.length === 1 ? '¡pica ya!' : '¡pican ya!',
        )
      : null,
  );
  const cells = v.entries.map((e) =>
    h(
      'button',
      {
        key: e.sp.id,
        type: 'button',
        'data-nav': true,
        class: cx('pz-cell', `r-${e.sp.rarity}`, e.caught ? 'is-caught' : 'is-unknown', e.now && 'is-now', pick === e.sp.id && 'is-pick'),
        'aria-label': e.caught ? `${e.sp.name}: récord ${e.best} cm, ${e.n} capturas` : `Especie sin pescar. ${fishHint(e.sp, here).where}`,
        onclick: () => {
          pick = e.sp.id;
          env.ctx.bus.emit('sfx', { name: 'ui_tab' });
          env.refresh();
        },
      },
      h('span', { class: cx('pz-port', e.caught && e.sp.look.glow && 'glow'), html: fishSvg(e.sp.id, 'pz') }),
      e.caught ? null : h('span', { class: 'pz-q' }, '?'),
      e.now && !e.caught ? h('span', { class: 'pz-bubble', title: '¡Pica ahora!' }, ico('fish')) : null,
      h('span', { class: 'pz-name' }, e.caught ? e.sp.name : '???'),
      e.caught ? h('span', { class: 'pz-meta' }, h('b', null, `${e.best}`), ' cm · ×', `${e.n}`) : hintRow(e.sp, false, here),
    ),
  );
  const vitrina = h(
    'div',
    { class: 'pz-treasures' },
    h('div', { class: 'pz-tr-title' }, ico('chest'), 'Tesoros'),
    h(
      'div',
      { class: 'pz-tr-row' },
      v.treasures.map((t) =>
        h(
          'button',
          {
            key: t.def.id,
            type: 'button',
            'data-nav': true,
            class: cx('pz-tr', t.n > 0 ? 'is-found' : 'is-unknown', pick === `${TREASURE_PICK}${t.def.id}` && 'is-pick'),
            title: t.n > 0 ? `${t.def.name} ×${t.n}` : 'En algún cofre…',
            'aria-label': t.n > 0 ? t.def.name : 'Tesoro sin encontrar',
            onclick: () => {
              pick = `${TREASURE_PICK}${t.def.id}`;
              env.ctx.bus.emit('sfx', { name: 'ui_tab' });
              env.refresh();
            },
          },
          h('span', { class: 'pz-tr-pic', html: treasureSvg(t.def.id) }),
          t.n > 0 ? null : h('span', { class: 'pz-q small' }, '?'),
        ),
      ),
    ),
  );
  return h('div', { class: 'pecera' }, head, h('div', { class: 'pz-layout' }, h('div', { class: 'pz-tank scroll' }, h('div', { class: 'pz-grid' }, cells)), h('div', { class: 'pz-side' }, detail(v, here), vitrina)));
}

/* ================================================================== */
/* Depuración (escenas y capturas)                                     */
/* ================================================================== */

type DebugGame = { sim?: { state: { collection?: { fish: Record<string, { n: number; best: number; first: number }>; seq: number; treasures?: Record<string, number> } } }; ctx?: { bus?: EventBus } };
const dbg = (): DebugGame => ((typeof window !== 'undefined' ? (window as unknown as { __game?: DebugGame }).__game : undefined) ?? {}) as DebugGame;

/** Quita las tarjetas en pantalla y en cola (escenas). */
export function clearCards(): void {
  queue.length = 0;
  cur = null;
  if (typeof document !== 'undefined') document.querySelectorAll('.cf-catch').forEach((el) => el.remove());
}

// `tarjetaPez('caballa', 32, 'nuevo' | 'record' | '', qty)`: enseña la tarjeta de una captura (quita las de antes).
registerDebug('tarjetaPez', ((id = 'caballa', cm = 32, kind = 'nuevo', qty = 1) => {
  clearCards();
  const sp = FISH[id] ?? FISH_SPECIES[0]!;
  const col = dbg().sim?.state.collection;
  const caught = col ? Object.keys(col.fish).length : 0;
  showCatchCard({ id: sp.id, name: sp.name, rarity: sp.rarity, cm, qty: Math.max(1, Math.floor(qty)), isNew: kind === 'nuevo', isRecord: kind === 'record', prevBest: kind === 'record' ? Math.max(sp.cm[0], cm - 7) : cm, count: 3, caught: Math.max(1, caught), total: FISH_SPECIES.length }, dbg().ctx?.bus ?? null);
  return cardLog.slice(-3);
}) as never);

// `pecera(['sardina', …] | n)`: rellena la Pecera (récords y capturas inventados) y tesoros.
registerDebug('pecera', ((which: string[] | number = 9, treasures = 2) => {
  const st = dbg().sim?.state;
  if (!st) return null;
  const ids = Array.isArray(which) ? which : FISH_SPECIES.slice(0, which).map((s) => s.id);
  const col = (st.collection ??= { fish: {}, seq: 0 });
  ids.forEach((id, i) => {
    const sp = FISH[id];
    if (sp) col.fish[id] = { n: 1 + ((i * 7) % 9), best: Math.round(sp.cm[0] + (sp.cm[1] - sp.cm[0]) * (0.35 + ((i * 37) % 60) / 100)), first: 0 };
  });
  col.treasures = Object.fromEntries(TREASURES.slice(0, treasures).map((t) => [t.id, 1]));
  return { caught: Object.keys(col.fish).length, treasures: Object.keys(col.treasures).filter((t) => !!TREASURE[t]).length };
}) as never);

// `tesoro('brujula')`: enseña la tarjeta de un tesoro (quita las de antes).
registerDebug('tesoro', ((id = 'brujula', isNew = true) => {
  clearCards();
  const def = TREASURE[id] ?? TREASURES[0]!;
  const col = dbg().sim?.state.collection;
  const found = col?.treasures ? Object.keys(col.treasures).length : 1;
  showTreasureCard({ kind: 'tesoro', id: def.id, name: def.name, isNew: !!isNew, found: Math.max(1, found), total: TREASURES.length }, dbg().ctx?.bus ?? null);
  return cardLog.slice(-1);
}) as never);
