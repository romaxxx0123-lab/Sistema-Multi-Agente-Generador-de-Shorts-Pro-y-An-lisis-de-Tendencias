/**
 * Paleta de dirección artística: cartoon limpio y alegre (referencia Super Mario Odyssey) sobre
 * formas low-poly, "barco de expedición con añadidos industriales y caseros". Colores vivos y
 * saturados, sin grises sucios: el sombreado cartoon (render/toon.ts) ya pone las sombras de color.
 * Todas las vistas y los modelos de Blender (npm run models) usan estos colores para ser coherentes.
 */
export const PALETTE = {
  // Casco y estructura
  hull: '#2a5f8f',
  hullDark: '#1f466b',
  hullStripe: '#e4523b',
  waterline: '#f6edd5',
  deckWood: '#ddb072',
  deckWoodDark: '#b9864f',
  holdFloor: '#87705a',
  wallOuter: '#fbf0d9',
  wallInner: '#fbf3df',
  wallTrim: '#2a98b0',
  roof: '#2a98b0',
  roofDark: '#227a90',
  metal: '#8e9ca8',
  metalDark: '#55697c',
  rust: '#c56a22',
  rail: '#f6edd5',
  railPost: '#55697c',
  window: '#a4e4f4',
  windowNight: '#ffd27d',
  door: '#9c5f35',
  // Detalles
  accent: '#f2ae4c',
  rope: '#e2c17c',
  canvas: '#f5e9cd',
  plant: '#5fb547',
  plantDark: '#2f8a3f',
  soil: '#6a4a33',
  fire: '#ff7b25',
  // Personas
  skins: ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'],
  shirts: ['#e76f51', '#2a9d8f', '#e9c46a', '#264653', '#f4a261', '#6d597a', '#457b9d', '#bc4749'],
  pants: ['#3d405b', '#5a4632', '#2b2d42', '#6b705c', '#264653'],
  hair: ['#2b2118', '#5a3825', '#a0522d', '#d4a017', '#1a1a1a', '#b0b0b0'],
  // Mar y cielo (por defecto; cada región aporta su variante)
  water: '#22b8d2',
  waterDeep: '#11709c',
  foam: '#f5fcfb',
  skyDay: '#68c4f2',
  horizonDay: '#fdf2d8',
  skySunset: '#f4a261',
  skyNight: '#0b1d33',
  horizonNight: '#1d3557',
} as const;
