/**
 * RANGOS DE LA CIUDAD (progresión a largo plazo, ver src/sim/progress.ts).
 *
 * Seis rangos, de la balsa del primer día a la ciudad flotante. Cada uno pide cosas que se ven en
 * el barco (habitantes, instalaciones, ánimo, módulos concretos, millas…) y da una recompensa que se
 * nota. Calibrado en tests/progress.test.ts con perfiles de partida (días 1–2, 7, 15 y 30):
 *  - Barco refugio: el primer día (huerto + unos restos rescatados).
 * «Instalaciones» cuenta los módulos terminados sin escaleras ni puente: la partida empieza con 7.
 *  - Aldea flotante: hacia el día 3–5 (el náufrago del día 2, el taller del primer plano).
 *  - Pueblo flotante: hacia el día 7–9 (generador del segundo plano, tripulación contenta).
 *  - Villa flotante: hacia el día 14–18.
 *  - Ciudad flotante: la meta larga (día 25–35).
 */
import type { ItemStack } from '../sim/types';

/** Lo que pide un rango (todo se lee del estado de la partida). */
export type RankReqKind =
  /** Habitantes a bordo (sin contarte a ti; también los que están de expedición). */
  | 'habitantes'
  /** Instalaciones terminadas a bordo (sin escaleras ni el puente). */
  | 'instalaciones'
  /** Ánimo medio de la tripulación (0..100). */
  | 'animo'
  /** Millas navegadas. */
  | 'millas'
  /** Días a flote (día de la partida). */
  | 'dias'
  /** Hojas del cuaderno leídas. */
  | 'hojas'
  /** Módulo concreto terminado y en uso (`module`). */
  | 'modulo'
  /** Instalaciones mejoradas (nivel 2 o más). */
  | 'mejoras'
  /** Restos rescatados del mar (estadística del jugador). */
  | 'restos';

export interface RankReq {
  kind: RankReqKind;
  /** Cantidad que hace falta (en 'modulo', 1). */
  n: number;
  /** Tipo de módulo (solo 'modulo'). */
  module?: string;
}

/** Recompensa al subir: objetos (un plano «siguiente» se resuelve al darla) y un adorno del barco. */
export interface RankReward {
  items: ItemStack[];
  /** Da el siguiente plano aún no aprendido (si queda alguno). */
  blueprint?: boolean;
  /** Adorno visible del barco que se estrena con este rango (lo dibuja el render si lo conoce). */
  decor?: string;
  /** Texto corto del adorno para la celebración. */
  decorLabel?: string;
}

export interface RankDef {
  id: string;
  name: string;
  /** Lema corto de la insignia. */
  motto: string;
  /** Color principal de la insignia. */
  color: string;
  reqs: RankReq[];
  reward: RankReward;
}

export const RANKS: RankDef[] = [
  {
    id: 'balsa',
    name: 'Balsa a la deriva',
    motto: 'Lo justo para flotar',
    color: '#9a7b56',
    reqs: [],
    reward: { items: [] },
  },
  {
    id: 'refugio',
    name: 'Barco refugio',
    motto: 'Un hogar sobre el agua',
    color: '#3f8fd0',
    reqs: [
      { kind: 'modulo', n: 1, module: 'huerto' },
      { kind: 'restos', n: 5 },
    ],
    reward: { items: [{ id: 'tornillos', qty: 6 }, { id: 'cuerda', qty: 2 }, { id: 'conserva', qty: 2 }], decor: 'banderines', decorLabel: 'Banderines' },
  },
  {
    id: 'aldea',
    name: 'Aldea flotante',
    motto: 'Cada vez somos más',
    color: '#4caf6a',
    reqs: [
      { kind: 'habitantes', n: 3 },
      { kind: 'instalaciones', n: 10 },
      { kind: 'modulo', n: 1, module: 'taller' },
    ],
    reward: { items: [{ id: 'componentes', qty: 2 }, { id: 'kit_reparacion', qty: 1 }], decor: 'farolillos', decorLabel: 'Farolillos' },
  },
  {
    id: 'pueblo',
    name: 'Pueblo flotante',
    motto: 'Luz y trabajo para todos',
    color: '#2aa6a0',
    reqs: [
      { kind: 'habitantes', n: 4 },
      { kind: 'instalaciones', n: 13 },
      { kind: 'modulo', n: 1, module: 'generador' },
      { kind: 'animo', n: 55 },
    ],
    reward: { items: [{ id: 'pieza_mecanica', qty: 2 }, { id: 'botiquin', qty: 1 }], blueprint: true, decor: 'gallardete', decorLabel: 'Gallardete' },
  },
  {
    id: 'villa',
    name: 'Villa flotante',
    motto: 'Un puerto que navega',
    color: '#c0508a',
    reqs: [
      { kind: 'habitantes', n: 6 },
      { kind: 'instalaciones', n: 17 },
      { kind: 'mejoras', n: 2 },
      { kind: 'animo', n: 60 },
      { kind: 'millas', n: 1500 },
    ],
    reward: { items: [{ id: 'componentes', qty: 3 }, { id: 'celula_solar', qty: 2 }], blueprint: true, decor: 'escudo', decorLabel: 'Escudo en la proa' },
  },
  {
    id: 'ciudad',
    name: 'Ciudad flotante',
    motto: 'La ciudad que nunca atraca',
    color: '#7b5cd6',
    reqs: [
      { kind: 'habitantes', n: 9 },
      { kind: 'instalaciones', n: 22 },
      { kind: 'modulo', n: 1, module: 'sala_comun' },
      { kind: 'animo', n: 65 },
      { kind: 'dias', n: 20 },
    ],
    reward: { items: [{ id: 'pieza_mecanica', qty: 3 }, { id: 'componentes', qty: 4 }, { id: 'botiquin', qty: 2 }], blueprint: true, decor: 'corona', decorLabel: 'Corona en el mástil' },
  },
];

/** Último rango (la meta larga). */
export const MAX_RANK = RANKS.length - 1;

/**
 * Adornos del barco que el render sabe dibujar. El render (ShipView) añade aquí los suyos al cargar
 * (`SHIP_DECOR_DRAWN.add('banderines')`) y dibuja los de `sim.rank().decor`. La interfaz solo
 * anuncia como recompensa un adorno que se vaya a ver de verdad.
 */
export const SHIP_DECOR_DRAWN = new Set<string>();
