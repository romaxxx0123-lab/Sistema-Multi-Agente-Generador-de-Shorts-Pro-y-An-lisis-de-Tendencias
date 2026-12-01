// Bienes, saberes, recetas y edificios: la columna material de la civilización.
import type { Agent } from './agent';
import type { ResKind } from './world';

export type Item =
  | 'madera' | 'tabla' | 'piedra' | 'baya' | 'grano' | 'pan' | 'hierba' | 'remedio' | 'hacha' | 'pico'
  | 'barro' | 'paja' | 'adobe' | 'ladrillo' | 'teja' | 'arena' | 'vidrio' | 'mineral' | 'hierro';
export const ITEM_LIST: Item[] = ['madera', 'tabla', 'piedra', 'baya', 'grano', 'pan', 'hierba', 'remedio', 'hacha', 'pico',
  'barro', 'paja', 'adobe', 'ladrillo', 'teja', 'arena', 'vidrio', 'mineral', 'hierro'];

export const ITEMS: Record<Item, { label: string; value: number; food: number; glyph: string }> = {
  madera:   { label: 'Madera',   value: 1,  food: 0,    glyph: '▰' },
  tabla:    { label: 'Tabla',    value: 3,  food: 0,    glyph: '▭' },
  piedra:   { label: 'Piedra',   value: 2,  food: 0,    glyph: '◆' },
  baya:     { label: 'Bayas',    value: 1,  food: 0.3,  glyph: '•' },
  grano:    { label: 'Grano',    value: 2,  food: 0.18, glyph: '⁖' },
  pan:      { label: 'Pan',      value: 5,  food: 0.6,  glyph: '◖' },
  hierba:   { label: 'Hierba',   value: 2,  food: 0.02, glyph: '❧' },
  remedio:  { label: 'Remedio',  value: 9,  food: 0,    glyph: '⚕' },
  hacha:    { label: 'Hacha',    value: 12, food: 0,    glyph: '⚒' },
  pico:     { label: 'Pico',     value: 14, food: 0,    glyph: '⛏' },
  barro:    { label: 'Barro',    value: 1,  food: 0,    glyph: '◒' },
  paja:     { label: 'Paja',     value: 1,  food: 0,    glyph: '⌇' },
  adobe:    { label: 'Adobe',    value: 3,  food: 0,    glyph: '▤' },
  ladrillo: { label: 'Ladrillo', value: 4,  food: 0,    glyph: '▦' },
  teja:     { label: 'Teja',     value: 4,  food: 0,    glyph: '⌒' },
  arena:    { label: 'Arena',    value: 1,  food: 0,    glyph: '∴' },
  vidrio:   { label: 'Vidrio',   value: 10, food: 0,    glyph: '◇' },
  mineral:  { label: 'Mineral',  value: 4,  food: 0,    glyph: '⬢' },
  hierro:   { label: 'Hierro',   value: 12, food: 0,    glyph: '⚙' },
};

export type Know = 'tala' | 'carpinteria' | 'mamposteria' | 'agricultura' | 'panaderia' | 'herboristeria' | 'medicina'
  | 'comercio' | 'moneda' | 'gobierno' | 'arquitectura' | 'alfareria' | 'mineria' | 'vidrieria' | 'herreria' | 'escritura';
export const KNOW_LIST: Know[] = ['tala', 'carpinteria', 'mamposteria', 'agricultura', 'panaderia', 'herboristeria', 'medicina',
  'comercio', 'moneda', 'gobierno', 'arquitectura', 'alfareria', 'mineria', 'vidrieria', 'herreria', 'escritura'];
export const KNOW: Record<Know, { label: string; req: Know[] }> = {
  tala:          { label: 'Tala',          req: [] },
  carpinteria:   { label: 'Carpintería',   req: ['tala'] },
  mamposteria:   { label: 'Mampostería',   req: ['tala'] },
  agricultura:   { label: 'Agricultura',   req: ['tala'] },
  herboristeria: { label: 'Herboristería', req: [] },
  panaderia:     { label: 'Panadería',     req: ['agricultura', 'mamposteria'] },
  medicina:      { label: 'Medicina',      req: ['herboristeria'] },
  comercio:      { label: 'Comercio',      req: ['carpinteria'] },
  moneda:        { label: 'Moneda',        req: ['comercio', 'mamposteria'] },
  gobierno:      { label: 'Gobierno',      req: ['moneda'] },
  arquitectura:  { label: 'Arquitectura',  req: ['mamposteria', 'carpinteria'] },
  alfareria:     { label: 'Alfarería',     req: ['mamposteria'] },
  mineria:       { label: 'Minería',       req: ['mamposteria'] },
  vidrieria:     { label: 'Vidriería',     req: ['alfareria'] },
  herreria:      { label: 'Herrería',      req: ['mineria', 'carpinteria'] },
  escritura:     { label: 'Escritura',     req: ['comercio', 'gobierno'] },
};
/** ¿Puede aprenderlo de otro? Hace falta lo previo; a leer y escribir, en cambio, se le enseña a cualquiera. */
export const canLearn = (know: Set<Know>, k: Know) => k === 'escritura' || KNOW[k].req.every(r => know.has(r));

export type Skill = 'tala' | 'cantera' | 'carpinteria' | 'construccion' | 'agricultura' | 'cocina' | 'herboristeria'
  | 'comercio' | 'retorica' | 'lucha' | 'alfareria' | 'herreria';
export const SKILL_LIST: Skill[] = ['tala', 'cantera', 'carpinteria', 'construccion', 'agricultura', 'cocina', 'herboristeria',
  'comercio', 'retorica', 'lucha', 'alfareria', 'herreria'];
export const SKILL_LABEL: Record<Skill, string> = {
  tala: 'Tala', cantera: 'Cantería', carpinteria: 'Carpintería', construccion: 'Construcción',
  agricultura: 'Agricultura', cocina: 'Cocina', herboristeria: 'Herboristería',
  comercio: 'Comercio', retorica: 'Retórica', lucha: 'Lucha', alfareria: 'Alfarería', herreria: 'Herrería',
};

export type SKind = 'choza' | 'almacen' | 'taller' | 'granja' | 'panaderia' | 'botica' | 'mercado' | 'pozo'
  | 'ayuntamiento' | 'monumento' | 'horno' | 'fragua' | 'escuela';
export const SKIND_LIST: SKind[] = ['choza', 'almacen', 'taller', 'granja', 'panaderia', 'botica', 'mercado', 'pozo',
  'ayuntamiento', 'monumento', 'horno', 'fragua', 'escuela'];

export interface BuildSpec {
  label: string;
  fem: boolean;                                   // "una panadería" / "un taller"
  cost: Partial<Record<Item, number>>;            // equipo propio del oficio; la obra la pone el diseño
  know: Know | null;
  work: number;                                   // trabajo base para levantarlo
  produce?: { in: Partial<Record<Item, number>>; out: Item; qty: number; skill: Skill };
  sells: Item[];
  public?: boolean;
  prestige: number;
}

export const BUILD: Record<SKind, BuildSpec> = {
  choza:        { label: 'Vivienda',     fem: true,  cost: {},                       know: null,          work: 80,  sells: [], prestige: 1 },
  almacen:      { label: 'Almacén',      fem: false, cost: { madera: 6 },            know: 'carpinteria', work: 120, sells: [], prestige: 3 },
  taller:       { label: 'Taller',       fem: false, cost: { piedra: 4, madera: 2 }, know: 'carpinteria', work: 140, sells: ['tabla', 'hacha', 'pico'], prestige: 4, produce: { in: { madera: 2 }, out: 'tabla', qty: 1, skill: 'carpinteria' } },
  granja:       { label: 'Granja',       fem: true,  cost: { madera: 8 },            know: 'agricultura', work: 120, sells: ['grano', 'paja'], prestige: 3, produce: { in: {}, out: 'grano', qty: 2, skill: 'agricultura' } },
  panaderia:    { label: 'Panadería',    fem: true,  cost: { piedra: 8 },            know: 'panaderia',   work: 180, sells: ['pan'], prestige: 6, produce: { in: { grano: 2 }, out: 'pan', qty: 1, skill: 'cocina' } },
  botica:       { label: 'Botica',       fem: true,  cost: { tabla: 2 },             know: 'medicina',    work: 160, sells: ['remedio'], prestige: 7, produce: { in: { hierba: 2 }, out: 'remedio', qty: 1, skill: 'herboristeria' } },
  mercado:      { label: 'Mercado',      fem: false, cost: { madera: 10 },           know: 'comercio',    work: 300, sells: ITEM_LIST, prestige: 8, public: true },
  pozo:         { label: 'Pozo',         fem: false, cost: {},                       know: 'mamposteria', work: 240, sells: [], prestige: 5, public: true },
  ayuntamiento: { label: 'Ayuntamiento', fem: false, cost: { madera: 10 },           know: 'gobierno',    work: 660, sells: [], prestige: 14, public: true },
  monumento:    { label: 'Monumento',    fem: false, cost: { piedra: 20 },           know: 'arquitectura', work: 900, sells: [], prestige: 22, public: true },
  horno:        { label: 'Horno',        fem: false, cost: { piedra: 10 },           know: 'alfareria',   work: 180, sells: ['ladrillo', 'teja', 'vidrio'], prestige: 5, produce: { in: { barro: 2 }, out: 'ladrillo', qty: 2, skill: 'alfareria' } },
  fragua:       { label: 'Fragua',       fem: true,  cost: { piedra: 12 },           know: 'herreria',    work: 220, sells: ['hierro', 'hacha', 'pico'], prestige: 7, produce: { in: { mineral: 2 }, out: 'hierro', qty: 1, skill: 'herreria' } },
  escuela:      { label: 'Escuela',      fem: true,  cost: { tabla: 6, piedra: 8 },  know: 'escritura',   work: 700, sells: [], prestige: 12, public: true },
};

/** Recetas: qué entra, qué sale, dónde se hace (null = a mano, en cualquier sitio) y qué saber pide. */
export interface Recipe { in: Partial<Record<Item, number>>; qty: number; at: SKind | null; know: Know; skill: Skill; }
export const RECIPES: Partial<Record<Item, Recipe>> = {
  tabla:    { in: { madera: 2 },          qty: 1, at: 'taller',    know: 'carpinteria', skill: 'carpinteria' },
  hacha:    { in: { tabla: 1, piedra: 1 }, qty: 1, at: 'taller',    know: 'carpinteria', skill: 'carpinteria' },
  pico:     { in: { tabla: 1, piedra: 2 }, qty: 1, at: 'taller',    know: 'carpinteria', skill: 'carpinteria' },
  pan:      { in: { grano: 2 },            qty: 1, at: 'panaderia', know: 'panaderia',   skill: 'cocina' },
  remedio:  { in: { hierba: 2 },           qty: 1, at: 'botica',    know: 'medicina',    skill: 'herboristeria' },
  grano:    { in: {},                      qty: 3, at: 'granja',    know: 'agricultura', skill: 'agricultura' },
  paja:     { in: {},                      qty: 3, at: 'granja',    know: 'agricultura', skill: 'agricultura' },
  adobe:    { in: { barro: 2, paja: 1 },   qty: 2, at: null,        know: 'alfareria',   skill: 'alfareria' },
  ladrillo: { in: { barro: 2 },            qty: 2, at: 'horno',     know: 'alfareria',   skill: 'alfareria' },
  teja:     { in: { barro: 2 },            qty: 2, at: 'horno',     know: 'alfareria',   skill: 'alfareria' },
  vidrio:   { in: { arena: 2 },            qty: 1, at: 'horno',     know: 'vidrieria',   skill: 'alfareria' },
  hierro:   { in: { mineral: 2 },          qty: 1, at: 'fragua',    know: 'herreria',    skill: 'herreria' },
};

/** De dónde sale cada materia prima en la naturaleza, y qué hay que saber para aprovecharla. */
export const NATURAL: Partial<Record<Item, { res: ResKind; know: Know | null; verb: string }>> = {
  madera:  { res: 'arbol',   know: null,            verb: 'talar un árbol' },
  piedra:  { res: 'roca',    know: null,            verb: 'picar piedra' },
  baya:    { res: 'arbusto', know: null,            verb: 'recoger bayas' },
  hierba:  { res: 'hierba',  know: 'herboristeria', verb: 'recoger hierbas' },
  barro:   { res: 'barro',   know: 'alfareria',     verb: 'sacar barro' },
  arena:   { res: 'arena',   know: 'vidrieria',     verb: 'juntar arena' },
  mineral: { res: 'cueva',   know: 'mineria',       verb: 'bajar a la mina' },
};

export type Inv = Partial<Record<Item, number>>;
export const has = (inv: Inv, it: Item, n = 1) => (inv[it] ?? 0) >= n;
export const add = (inv: Inv, it: Item, n: number) => { inv[it] = Math.max(0, (inv[it] ?? 0) + n); if (!inv[it]) delete inv[it]; };
export const count = (inv: Inv) => ITEM_LIST.reduce((s, i) => s + (inv[i] ?? 0), 0);
export const canPay = (inv: Inv, cost: Inv) => ITEM_LIST.every(i => (inv[i] ?? 0) >= (cost[i] ?? 0));
export function payFrom(inv: Inv, cost: Inv) { for (const i of ITEM_LIST) if (cost[i]) add(inv, i, -(cost[i] as number)); }
/** Cuánto alimenta lo que hay (cualquier comida cuenta). */
export const foodValue = (inv: Inv) => ITEM_LIST.reduce((v, i) => v + (inv[i] ?? 0) * ITEMS[i].food, 0);
/** Valor de trueque de lo que uno lleva (sin contar lo que no quiere soltar). */
export const invValue = (inv: Inv, skip: Item[] = []) =>
  ITEM_LIST.reduce((v, i) => v + (skip.includes(i) ? 0 : (inv[i] ?? 0) * ITEMS[i].value), 0);

/** Precio que pide un tendero: valor base, codicia, escasez y su habilidad comercial. */
export function askPrice(a: Agent, it: Item, stock: number): number {
  const base = ITEMS[it].value;
  const scarcity = 1.5 - Math.min(1, stock / 12) * 0.6;
  const greed = 0.75 + a.traits.codicia * 0.7;
  const trade = 1 - a.skills.comercio * 0.12;
  return Math.max(1, Math.round(base * scarcity * greed * trade));
}
