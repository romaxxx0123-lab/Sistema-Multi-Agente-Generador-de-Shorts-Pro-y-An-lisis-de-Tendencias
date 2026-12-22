// Herramientas para convertir las bases verdes en manzanas de ciudad con las
// piezas de un set: celdas libres para pavimentar, paredes por hiladas, ventanas
// con su vidrio y faroles. Lo usan las opciones bases-ciudad-*.
import { TOP } from '../bases-verdes/comun.mjs';
import { SIZES } from '../../lib/helpers.mjs';

// Medidas que el relleno puede usar: las estándar más la baldosa 2x6.
export const TILE_IDS = { ...SIZES.tile, '2x6': '69729' };
export const PLATE_IDS = SIZES.plate;

// Celdas (x, z) del rectángulo donde nada (pieza, silueta ni minifigura) ocupa
// la franja de altura [y0, y1] en plates: ahí se puede pavimentar.
export function freeCells(m, x0, x1, z0, z1, y0 = TOP, y1 = TOP + 1) {
  const boxes = [...m.placements, ...(m.props || [])].map((p) => m.boxOf(p));
  const lo = -y1 * 8 + 0.5, hi = -y0 * 8 - 0.5; // LDraw: arriba es -y
  const out = new Set();
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
    const ax = x * 20 + 1, bx = (x + 1) * 20 - 1, az = z * 20 + 1, bz = (z + 1) * 20 - 1;
    const hit = boxes.some((b) => b.max[0] > ax && b.min[0] < bx && b.max[2] > az && b.min[2] < bz && b.max[1] > lo && b.min[1] < hi);
    if (!hit) out.add(`${x},${z}`);
  }
  return out;
}

// Celdas de varios rectángulos [x0, x1, z0, z1] (bordes incluidos).
export function cells(...rects) {
  const s = new Set();
  for (const [x0, x1, z0, z1] of rects) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) s.add(`${x},${z}`);
  return s;
}

// Pavimenta las celdas con lo que quede de la caja: primero baldosas (lisas) y
// después plates, en los colores dados y de la medida más grande a la más chica.
// Devuelve las piezas puestas; las celdas que no se pudieron cubrir quedan en el Set.
export function pave(stock, set, colors, y = TOP, { tiles = true, plates = true, order = 'xz', sizes = null } = {}) {
  const out = [];
  if (tiles) out.push(...stock.pack('tile', colors, set, y, { order, sizes: sizes?.tile ?? null, ids: TILE_IDS }));
  if (plates) out.push(...stock.pack('plate', colors, set, y, { order, sizes: sizes?.plate ?? null, ids: PLATE_IDS }));
  return out;
}

// Pared de n hiladas de ladrillo desde la altura y0 (plates). line(k) da las
// celdas de la hilada k (sin las aberturas); se alterna el sentido del relleno
// para que las juntas queden trabadas. Avisa si falta ladrillo para cerrar.
export function wall(stock, colors, line, y0, n, { sizes = ['1x8', '1x6', '1x4', '1x3', '1x2', '1x1'], label = 'pared', ids = null } = {}) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const set = line(k);
    out.push(...stock.pack('brick', colors, set, y0 + 3 * k, { sizes, order: k % 2 ? 'rev' : 'xz', ids }));
    if (set.size) console.warn(`${label}: a la hilada ${k} (y ${y0 + 3 * k}) le faltan ${set.size} studs: ${[...set].join(' ')}`);
  }
  return out;
}

// Ventana con su vidrio (o papel): el marco y, adentro, el vidrio declarado
// como unión (no encastra por studs).
export function ventana(m, frame, color, glass, glassColor, x, y, z, face = 'S') {
  const f = m.add(frame, color, x, y, z, { face });
  if (glass) m.addRaw(glass, glassColor, f.matrix, { on: f });
  return f;
}
