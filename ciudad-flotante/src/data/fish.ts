/**
 * ESPECIES DE LA PECERA (colección de peces, el gancho de coleccionar).
 *
 * Cada captura de pescado con la caña es de una especie: depende de la región, la hora (amanecer,
 * día o noche) y el tiempo. La especie es progreso de colección (récord de talla y número de
 * capturas): lo que da la captura no cambia. La rareza decide lo a menudo que pica y lo vivo que
 * pelea; el carácter (`temper`) cómo pelea en el minijuego de la caña.
 *
 * `look` describe el dibujo cartoon (SVG de src/ui/collection.ts): forma y colores.
 */
import type { WeatherKind } from '../sim/types';

export type FishRarity = 'comun' | 'poco_comun' | 'rara' | 'legendaria';
/** Franja horaria: amanecer (5–8 h), día (8–20 h) y noche (20–5 h). */
export type FishTime = 'amanecer' | 'dia' | 'noche';
/** Carácter en la pelea: tranquilo, rápido (la zona corre), tirones (golpes de tensión) o nervioso (cambia de idea). */
export type FishTemper = 'tranquilo' | 'rapido' | 'tirones' | 'nervioso';

export type FishShape = 'pez' | 'alto' | 'globo' | 'raya' | 'calamar' | 'pulpo' | 'cangrejo' | 'anguila' | 'espada' | 'luna' | 'linterna' | 'volador' | 'caballito';

export interface FishLook {
  shape: FishShape;
  body: string;
  belly: string;
  fin: string;
  accent?: string;
  pattern?: 'rayas' | 'manchas' | 'franja' | 'ondas' | 'rayo' | 'brillo';
  /** Brilla (aura) en la tarjeta y en la pecera. */
  glow?: boolean;
  /** Medio transparente. */
  ghost?: boolean;
}

export interface FishSpecies {
  id: string;
  name: string;
  rarity: FishRarity;
  /** Regiones donde pica (null = en todos los mares). */
  regions: readonly string[] | null;
  /** Franjas horarias (null = a cualquier hora). */
  time: readonly FishTime[] | null;
  /** Solo con este tiempo (si falta, con cualquiera). */
  weather?: readonly WeatherKind[];
  /** Talla en cm [mínima, máxima]. */
  cm: readonly [number, number];
  temper: FishTemper;
  look: FishLook;
}

/** Peso de cada rareza al elegir la especie entre las que pican ahora. */
export const RARITY_WEIGHT: Record<FishRarity, number> = { comun: 10, poco_comun: 4, rara: 1.5, legendaria: 0.6 };
/** Viveza extra en la pelea según la rareza (se suma a la de los días y la talla). */
export const RARITY_VIVO: Record<FishRarity, number> = { comun: 0, poco_comun: 0.06, rara: 0.14, legendaria: 0.24 };
export const RARITY_NAME: Record<FishRarity, string> = { comun: 'Común', poco_comun: 'Poco común', rara: 'Rara', legendaria: 'Legendaria' };
/** Estrellas de la rareza (1..4). */
export const RARITY_STARS: Record<FishRarity, number> = { comun: 1, poco_comun: 2, rara: 3, legendaria: 4 };
export const TEMPER_NAME: Record<FishTemper, string> = { tranquilo: 'Tranquilo', rapido: 'Rápido', tirones: 'Tirones', nervioso: 'Nervioso' };

export const FISH_SPECIES: readonly FishSpecies[] = [
  // ---- Comunes
  { id: 'sardina', name: 'Sardina', rarity: 'comun', regions: null, time: null, cm: [12, 22], temper: 'nervioso', look: { shape: 'pez', body: '#7fa8c9', belly: '#eef4f8', fin: '#5d87ab', accent: '#2f5f88', pattern: 'manchas' } },
  { id: 'caballa', name: 'Caballa', rarity: 'comun', regions: ['templadas', 'sargazos', 'archipielago', 'tormentas', 'esperanza'], time: null, cm: [24, 42], temper: 'rapido', look: { shape: 'pez', body: '#3f9a8c', belly: '#eef3ea', fin: '#2d6c69', accent: '#1a4746', pattern: 'ondas' } },
  { id: 'dorada', name: 'Dorada', rarity: 'comun', regions: ['templadas', 'sargazos', 'archipielago', 'faro', 'esperanza'], time: ['amanecer', 'dia'], cm: [22, 48], temper: 'tirones', look: { shape: 'alto', body: '#b8c6d0', belly: '#f6f7f2', fin: '#8b9aa6', accent: '#f4c242', pattern: 'franja' } },
  { id: 'bacalao', name: 'Bacalao', rarity: 'comun', regions: ['cementerio', 'boreal', 'tormentas', 'faro'], time: null, cm: [40, 110], temper: 'tirones', look: { shape: 'pez', body: '#b59d6a', belly: '#f1e8d0', fin: '#8a7550', accent: '#6b5636', pattern: 'manchas' } },
  { id: 'cangrejo', name: 'Cangrejo', rarity: 'comun', regions: ['sargazos', 'archipielago', 'cementerio', 'faro', 'esperanza'], time: null, cm: [8, 22], temper: 'tranquilo', look: { shape: 'cangrejo', body: '#ec5b3d', belly: '#ffb48c', fin: '#c23b26' } },
  { id: 'calamar', name: 'Calamar', rarity: 'comun', regions: null, time: ['noche'], cm: [18, 60], temper: 'nervioso', look: { shape: 'calamar', body: '#f3a7bb', belly: '#ffe3ea', fin: '#d97c95', accent: '#c25478' } },
  // ---- Poco comunes
  { id: 'pez_volador', name: 'Pez volador', rarity: 'poco_comun', regions: ['templadas', 'sargazos', 'archipielago', 'esperanza'], time: ['amanecer', 'dia'], cm: [18, 36], temper: 'rapido', look: { shape: 'volador', body: '#4a8fd8', belly: '#e9f3ff', fin: '#a7dbff', accent: '#2c64a8' } },
  { id: 'pez_globo', name: 'Pez globo', rarity: 'poco_comun', regions: ['templadas', 'sargazos', 'archipielago'], time: ['dia'], cm: [14, 32], temper: 'nervioso', look: { shape: 'globo', body: '#f2d06b', belly: '#fff7da', fin: '#d9a93a', accent: '#9c6f22', pattern: 'manchas' } },
  { id: 'pez_payaso', name: 'Pez payaso', rarity: 'poco_comun', regions: ['templadas', 'archipielago', 'esperanza'], time: ['amanecer', 'dia'], cm: [7, 12], temper: 'nervioso', look: { shape: 'pez', body: '#ff8a2a', belly: '#ffad66', fin: '#ff8a2a', accent: '#ffffff', pattern: 'rayas' } },
  { id: 'caballito', name: 'Caballito de mar', rarity: 'poco_comun', regions: ['templadas', 'sargazos', 'archipielago'], time: null, cm: [8, 20], temper: 'tranquilo', look: { shape: 'caballito', body: '#f7b23b', belly: '#ffe38f', fin: '#e0861b' } },
  { id: 'raya', name: 'Raya', rarity: 'poco_comun', regions: ['templadas', 'archipielago', 'cementerio', 'faro'], time: null, cm: [50, 160], temper: 'tirones', look: { shape: 'raya', body: '#7e90a6', belly: '#e8eef2', fin: '#5e7186', accent: '#3f4f63', pattern: 'manchas' } },
  { id: 'pulpo', name: 'Pulpo', rarity: 'poco_comun', regions: ['archipielago', 'cementerio', 'faro', 'esperanza'], time: ['noche', 'amanecer'], cm: [30, 90], temper: 'tirones', look: { shape: 'pulpo', body: '#d0584e', belly: '#f6a593', fin: '#a23d37' } },
  { id: 'anguila', name: 'Anguila', rarity: 'poco_comun', regions: ['sargazos', 'cementerio', 'boreal'], time: ['noche'], cm: [40, 120], temper: 'nervioso', look: { shape: 'anguila', body: '#60803c', belly: '#dcd690', fin: '#46602a' } },
  // ---- Raras
  { id: 'atun', name: 'Atún', rarity: 'rara', regions: ['templadas', 'boreal', 'tormentas', 'faro'], time: ['amanecer', 'dia'], cm: [80, 220], temper: 'tirones', look: { shape: 'pez', body: '#2d5590', belly: '#dce6f0', fin: '#f4c242', accent: '#1b355e' } },
  { id: 'pez_espada', name: 'Pez espada', rarity: 'rara', regions: ['sargazos', 'boreal', 'tormentas', 'faro'], time: ['dia'], cm: [120, 300], temper: 'rapido', look: { shape: 'espada', body: '#3f6396', belly: '#e1e9f2', fin: '#2b4770' } },
  { id: 'pez_luna', name: 'Pez luna', rarity: 'rara', regions: ['templadas', 'sargazos', 'boreal'], time: ['dia'], weather: ['despejado', 'nublado'], cm: [90, 260], temper: 'tranquilo', look: { shape: 'luna', body: '#9eabbc', belly: '#e9edf2', fin: '#7b889a', accent: '#6c7a8d', pattern: 'manchas' } },
  { id: 'pez_linterna', name: 'Pez linterna', rarity: 'rara', regions: ['cementerio', 'boreal', 'tormentas', 'faro'], time: ['noche'], cm: [6, 18], temper: 'nervioso', look: { shape: 'linterna', body: '#43487a', belly: '#7177ad', fin: '#2a2d52', accent: '#fff27a', glow: true } },
  { id: 'pez_relampago', name: 'Pez relámpago', rarity: 'rara', regions: null, time: null, weather: ['tormenta'], cm: [30, 70], temper: 'rapido', look: { shape: 'pez', body: '#ffd83d', belly: '#fff6c2', fin: '#7a5cff', accent: '#6a48f0', pattern: 'rayo', glow: true } },
  // ---- Legendarias
  { id: 'pez_dorado', name: 'Pez dorado', rarity: 'legendaria', regions: null, time: ['amanecer'], weather: ['despejado'], cm: [35, 70], temper: 'rapido', look: { shape: 'pez', body: '#ffc928', belly: '#fff0a8', fin: '#ff9f1c', accent: '#fff8dc', pattern: 'brillo', glow: true } },
  { id: 'pez_fantasma', name: 'Pez fantasma', rarity: 'legendaria', regions: ['cementerio', 'boreal', 'faro'], time: ['noche'], weather: ['niebla'], cm: [40, 90], temper: 'nervioso', look: { shape: 'pez', body: '#cfe9f2', belly: '#ffffff', fin: '#9fd2e4', accent: '#7fc4d8', glow: true, ghost: true } },
];

export const FISH: Record<string, FishSpecies> = Object.fromEntries(FISH_SPECIES.map((f) => [f.id, f]));
export const FISH_IDS: readonly string[] = FISH_SPECIES.map((f) => f.id);

/** Nombre corto de cada región para las pistas de la Pecera. */
export const REGION_SHORT: Record<string, string> = {
  templadas: 'Templadas',
  sargazos: 'Sargazos',
  archipielago: 'Islas', // Archipiélago Esmeralda (el nombre largo no cabe en la casilla)
  cementerio: 'Cementerio',
  boreal: 'Boreal',
  tormentas: 'Tormentas',
  faro: 'Faro',
  esperanza: 'Esperanza',
};

/* ------------------------------------------------------------------ */
/* Tesoros de los cofres (misma página de la Pecera)                   */
/* ------------------------------------------------------------------ */

export interface TreasureDef {
  id: string;
  name: string;
  /** Peso al sacarlo de un cofre. */
  weight: number;
}

export const TREASURES: readonly TreasureDef[] = [
  { id: 'botella', name: 'Botella con mensaje', weight: 5 },
  { id: 'moneda', name: 'Moneda antigua', weight: 5 },
  { id: 'brujula', name: 'Brújula de latón', weight: 3 },
  { id: 'catalejo', name: 'Catalejo', weight: 3 },
  { id: 'perla', name: 'Perla gigante', weight: 2 },
  { id: 'corona', name: 'Corona de coral', weight: 1 },
];
export const TREASURE: Record<string, TreasureDef> = Object.fromEntries(TREASURES.map((t) => [t.id, t]));
