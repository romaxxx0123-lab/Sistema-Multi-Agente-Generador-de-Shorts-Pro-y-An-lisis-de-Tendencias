// Bienes, saberes y edificios: la columna material de la civilización.
import type { Agent } from './agent';

export type Item = 'madera' | 'tabla' | 'piedra' | 'baya' | 'grano' | 'pan' | 'hierba' | 'remedio' | 'hacha' | 'pico';
export const ITEM_LIST: Item[] = ['madera', 'tabla', 'piedra', 'baya', 'grano', 'pan', 'hierba', 'remedio', 'hacha', 'pico'];

export const ITEMS: Record<Item, { label: string; value: number; food: number; glyph: string }> = {
  madera:  { label: 'Madera',  value: 1,  food: 0,    glyph: '▰' },
  tabla:   { label: 'Tabla',   value: 3,  food: 0,    glyph: '▭' },
  piedra:  { label: 'Piedra',  value: 2,  food: 0,    glyph: '◆' },
  baya:    { label: 'Bayas',   value: 1,  food: 0.3,  glyph: '•' },
  grano:   { label: 'Grano',   value: 2,  food: 0.1,  glyph: '⁖' },
  pan:     { label: 'Pan',     value: 5,  food: 0.6,  glyph: '◖' },
  hierba:  { label: 'Hierba',  value: 2,  food: 0.02, glyph: '❧' },
  remedio: { label: 'Remedio', value: 9,  food: 0,    glyph: '⚕' },
  hacha:   { label: 'Hacha',   value: 12, food: 0,    glyph: '⚒' },
  pico:    { label: 'Pico',    value: 14, food: 0,    glyph: '⛏' },
};

export type Know = 'tala' | 'carpinteria' | 'mamposteria' | 'agricultura' | 'panaderia' | 'herboristeria' | 'medicina' | 'comercio' | 'moneda' | 'gobierno' | 'arquitectura';
export const KNOW_LIST: Know[] = ['tala', 'carpinteria', 'mamposteria', 'agricultura', 'panaderia', 'herboristeria', 'medicina', 'comercio', 'moneda', 'gobierno', 'arquitectura'];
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
};

export type Skill = 'tala' | 'cantera' | 'carpinteria' | 'construccion' | 'agricultura' | 'cocina' | 'herboristeria' | 'comercio' | 'retorica' | 'lucha';
export const SKILL_LIST: Skill[] = ['tala', 'cantera', 'carpinteria', 'construccion', 'agricultura', 'cocina', 'herboristeria', 'comercio', 'retorica', 'lucha'];
export const SKILL_LABEL: Record<Skill, string> = {
  tala: 'Tala', cantera: 'Cantería', carpinteria: 'Carpintería', construccion: 'Construcción',
  agricultura: 'Agricultura', cocina: 'Cocina', herboristeria: 'Herboristería',
  comercio: 'Comercio', retorica: 'Retórica', lucha: 'Lucha',
};

export type SKind = 'choza' | 'almacen' | 'taller' | 'granja' | 'panaderia' | 'botica' | 'mercado' | 'pozo' | 'ayuntamiento' | 'monumento';

export interface BuildSpec {
  label: string;
  cost: Partial<Record<Item, number>>;
  know: Know | null;
  work: number;                                   // trabajo-tick para levantarlo
  produce?: { in: Partial<Record<Item, number>>; out: Item; qty: number; skill: Skill };
  sells: Item[];
  public?: boolean;
  prestige: number;
}

export const BUILD: Record<SKind, BuildSpec> = {
  choza:       { label: 'Choza',        cost: { madera: 10 },             know: null,            work: 40,  sells: [], prestige: 1 },
  almacen:     { label: 'Almacén',      cost: { madera: 18, piedra: 4 },  know: 'carpinteria',   work: 70,  sells: [], prestige: 3 },
  taller:      { label: 'Taller',       cost: { madera: 14, piedra: 8 },  know: 'carpinteria',   work: 80,  sells: ['tabla', 'hacha', 'pico'], prestige: 4, produce: { in: { madera: 2 }, out: 'tabla', qty: 1, skill: 'carpinteria' } },
  granja:      { label: 'Granja',       cost: { madera: 12 },             know: 'agricultura',   work: 70,  sells: ['grano'], prestige: 3, produce: { in: {}, out: 'grano', qty: 2, skill: 'agricultura' } },
  panaderia:   { label: 'Panadería',    cost: { madera: 16, piedra: 12 }, know: 'panaderia',     work: 110, sells: ['pan'], prestige: 6, produce: { in: { grano: 2 }, out: 'pan', qty: 1, skill: 'cocina' } },
  botica:      { label: 'Botica',       cost: { madera: 14, piedra: 10 }, know: 'medicina',      work: 100, sells: ['remedio'], prestige: 7, produce: { in: { hierba: 2 }, out: 'remedio', qty: 1, skill: 'herboristeria' } },
  mercado:     { label: 'Mercado',      cost: { madera: 22, piedra: 6 },  know: 'comercio',      work: 120, sells: ['pan', 'baya', 'madera', 'piedra', 'tabla', 'remedio', 'hacha'], prestige: 8, public: true },
  pozo:        { label: 'Pozo',         cost: { piedra: 16 },             know: 'mamposteria',   work: 90,  sells: [], prestige: 5, public: true },
  ayuntamiento:{ label: 'Ayuntamiento', cost: { madera: 30, piedra: 26 }, know: 'gobierno',      work: 260, sells: [], prestige: 14, public: true },
  monumento:   { label: 'Monumento',    cost: { piedra: 50, tabla: 10 },  know: 'arquitectura',  work: 340, sells: [], prestige: 22, public: true },
};
export const SKIND_LIST: SKind[] = ['choza', 'almacen', 'taller', 'granja', 'panaderia', 'botica', 'mercado', 'pozo', 'ayuntamiento', 'monumento'];

export type Inv = Partial<Record<Item, number>>;
export const has = (inv: Inv, it: Item, n = 1) => (inv[it] ?? 0) >= n;
export const add = (inv: Inv, it: Item, n: number) => { inv[it] = Math.max(0, (inv[it] ?? 0) + n); if (!inv[it]) delete inv[it]; };
export const count = (inv: Inv) => ITEM_LIST.reduce((s, i) => s + (inv[i] ?? 0), 0);
export const canPay = (inv: Inv, cost: Inv) => ITEM_LIST.every(i => (inv[i] ?? 0) >= (cost[i] ?? 0));
export function payFrom(inv: Inv, cost: Inv) { for (const i of ITEM_LIST) if (cost[i]) add(inv, i, -(cost[i] as number)); }

/** Precio que pide un tendero: valor base, codicia, escasez y su habilidad comercial. */
export function askPrice(a: Agent, it: Item, stock: number): number {
  const base = ITEMS[it].value;
  const scarcity = 1.5 - Math.min(1, stock / 12) * 0.6;
  const greed = 0.75 + a.traits.codicia * 0.7;
  const trade = 1 - a.skills.comercio * 0.12;
  return Math.max(1, Math.round(base * scarcity * greed * trade));
}
