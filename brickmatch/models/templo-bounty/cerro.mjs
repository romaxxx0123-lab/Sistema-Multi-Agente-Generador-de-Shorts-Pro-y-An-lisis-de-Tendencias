// Cerro de roca adelante a la izquierda, delante de la pagoda. Es un relleno
// macizo armado desde la mesa con lo que sobra de la caja, en terrazas de un
// ladrillo de alto. Lo que se ve (los costados de cada escalón y el techo de
// cada celda) va en colores de roca y tierra; adentro, cualquier color. Las
// pendientes de la última capa bajan siempre hacia el lado más bajo.
import { Bloque } from './bloque.mjs';
import { lowEdges, DIRS } from './perfil.mjs';
import { C } from './comun.mjs';

const key = (x, z) => `${x},${z}`;

export const cerroOrder = ['Cerro de roca'];

// Altura final de cada celda (plates desde la mesa). El piso de alrededor llega a 2.
function shape(x, z) {
  const dx = x + 0.3, dz = z + 28.6;
  const sx = 3.3, sz = dz > 0 ? 2.6 : 3.6;
  let h = 2 + 22 * Math.exp(-(dx * dx / (2 * sx * sx) + dz * dz / (2 * sz * sz)));
  h = Math.max(h, 2 + 7 * Math.exp(-(((x - 4.5) ** 2) / (2 * 2.2 ** 2) + ((z + 31) ** 2) / (2 * 1.3 ** 2))));
  return 2 + 3 * Math.round((h - 2) / 3);
}
export const CERRO = new Map();
for (let x = 0; x <= 9; x++) for (let z = -32; z <= -24; z++) { const t = shape(x, z); if (t > 2) CERRO.set(key(x, z), t); }

// Colores que pueden verse: roca oscura y tierra.
export const ROCA = [C.roof, C.stone, C.dark, C.wood, C.ground, C.pale];

// Altura del vecino (lo que tapa el costado de una celda): otra celda del
// cerro, el piso (2) o el borde del podio (0: se ve desde la mesa).
function vecino(x, z) {
  const k = key(x, z);
  if (CERRO.has(k)) return CERRO.get(k);
  if (x < 0 || z < -32) return 0;
  return 2;
}
// Hasta qué altura la columna de una celda queda tapada (el último plate se ve siempre).
function tapado(x, z) {
  return Math.min(CERRO.get(key(x, z)) - 1, vecino(x - 1, z), vecino(x + 1, z), vecino(x, z - 1), vecino(x, z + 1));
}

export function cerro(m, stock, { exclude = new Set() } = {}) {
  const cells = new Set(CERRO.keys());
  m.step(cerroOrder[0], 'Delante de la pagoda, un cerro de roca armado desde la mesa, escalón por escalón (cada escalón es un ladrillo). Por fuera, piezas negras, grises y marrones; por dentro, lo que sobra de cualquier color. Arriba, las pendientes miran hacia abajo del cerro.');
  const b = new Bloque(m, stock, cells, { yBot: 0, ground: 'desk' });
  const look = (c, rot, x0, z0, w, d, L) => {
    const top = L + c.h;
    let shown = false, fin = true;
    for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
      const x = x0 + i, z = z0 + j;
      if (top > tapado(x, z)) shown = true;
      if (top < CERRO.get(key(x, z)) - 1) fin = false;
    }
    if (!shown) return true; // adentro: cualquier pieza
    if (!ROCA.includes(c.color)) return false;
    const lows = lowEdges(m, c.part, rot);
    if (!lows.size) return true;
    if (!fin) return false; // una pendiente a media altura deja un hueco que se ve
    // cada borde que baja tiene que dar a un escalón más bajo (o al piso)
    for (const dir of lows) {
      const [dx, dz] = DIRS[dir];
      for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
        const x = x0 + i, z = z0 + j;
        const ex = x + dx, ez = z + dz;
        if (ex >= x0 && ex < x0 + w && ez >= z0 && ez < z0 + d) continue; // no es borde
        if (vecino(ex, ez) > top - 2) return false;
      }
    }
    return true;
  };
  b.fill(cells, CERRO, { exclude, look, prefer: ROCA, tight: true });
  return b;
}
