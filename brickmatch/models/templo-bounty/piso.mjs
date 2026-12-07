// El piso del templo: dos capas de placas sobre la mesa (x 0-33, z -32..-1) y
// los senderos de tiles. Se arma al final del código, con lo que sobra de la
// caja, pero en las instrucciones va primero (ver buildOrder).
//
// Capa de arriba (y 1): donde se apoya algo van placas con studs en todas las
// celdas; donde no se apoya nada (patio abierto, el hueco del salón) van las
// placas especiales con menos studs. Los colores siguen las zonas: piedra negra
// en la explanada de adelante, tierra en el patio y el resto escondido.
// Capa de abajo (y 0): lo que quede, cruzando las juntas de la de arriba.
import { C, G } from './comun.mjs';
import { cellsOf } from '../../lib/stock.mjs';
import { SIZES } from '../../lib/helpers.mjs';
const SIZES_PLATE = SIZES.plate;

export const floorOrder = ['Piso: capa de abajo', 'Piso: capa de arriba', 'Piso: sendero principal', 'Piso: sendero al salón'];

export const AREA = { x0: 0, x1: 33, z0: -32, z1: -1 };
const inArea = (x, z) => x >= AREA.x0 && x <= AREA.x1 && z >= AREA.z0 && z <= AREA.z1;

// Placas lisas en parte, de la más grande a la más chica.
const FLAT = { '3x4': '88646', '4x6': '6180', '2x4': '65509', '1x4': '41740', '2x2': '33909', '1x3': '34103', '1x2': '15573' };
// Abajo de otra placa sólo sirven las que tienen los studs en la grilla.
const FLAT_LOW = { '3x4': '88646', '4x6': '6180', '2x4': '65509', '1x4': '41740', '2x2': '33909' };

// Sendero principal (x 20-23, de punta a punta) y el que va a la puerta del salón.
export function pathCells() {
  const main = cellsOf(20, AREA.z0, 4, AREA.z1 - AREA.z0 + 1);
  const hall = new Set([...cellsOf(7, -13, 13, 2), ...cellsOf(7, -12, 4, 1)]);
  for (const k of main) hall.delete(k);
  return { main, hall };
}

// Celdas donde hay una pieza apoyada justo arriba del piso (y = G).
export function restingCells(m, from = 0) {
  const out = new Set();
  for (let i = from; i < m.placements.length; i++) {
    const p = m.placements[i];
    const b = m.boxOf(p);
    if (Math.abs(-b.max[1] / 8 - G) > 0.05) continue;
    for (let x = Math.floor(b.min[0] / 20 + 0.05); x < b.max[0] / 20 - 0.05; x++) {
      for (let z = Math.floor(b.min[2] / 20 + 0.05); z < b.max[2] / 20 - 0.05; z++) if (inArea(x, z)) out.add(`${x},${z}`);
    }
  }
  return out;
}

// Zona de cada celda, para el color de lo que se ve.
function zone(x, z) {
  if (x >= 10 && z <= -26) return 'stone'; // explanada de adelante del portón
  if (x <= 9 && z <= -24) return 'stone';
  return 'earth';
}

const HIDDEN = [C.red, C.wall, 'Dark Orange', C.gold, 'Medium Nougat', C.roof, C.dark, C.stone, C.wood, C.pale, C.floor, C.ground];
const STONE = [C.roof, C.stone, C.pale];
const EARTH = [C.ground, C.floor];
const WOOD = [C.wood, C.dark, 'Dark Orange', 'Medium Nougat'];

// Capa de arriba. need: celdas que tienen que tener studs (se apoya algo).
// skip: celdas sin piso (huecos cerrados que se rellenan desde la mesa).
export function topLayer(m, stock, need, skip = new Set()) {
  const first = m.placements.length;
  m.step('Piso: capa de arriba', 'La capa que se ve. Adelante del portón, placas negras lisas como losas de piedra; en el patio, placas color tierra. Debajo de los edificios y de los senderos van placas comunes de cualquier color: no se ven.');
  const all = cellsOf(AREA.x0, AREA.z0, AREA.x1 - AREA.x0 + 1, AREA.z1 - AREA.z0 + 1, (x, z) => skip.has(`${x},${z}`));
  const hidden = new Set([...need].filter((k) => all.has(k)));
  const open = new Set([...all].filter((k) => !hidden.has(k)));
  const byZone = (cells, name) => new Set([...cells].filter((k) => zone(...k.split(',').map(Number)) === name));
  const stone = byZone(open, 'stone'), earth = byZone(open, 'earth');
  // piedra: primero las lisas negras, después placas comunes grises y negras
  stock.pack('plate', [C.roof], stone, 1, { ids: FLAT });
  stock.pack('plate', STONE, stone, 1);
  // tierra: placas comunes color tierra; si faltan, madera (lisas y comunes)
  stock.pack('plate', EARTH, earth, 1);
  stock.pack('plate', WOOD, earth, 1, { ids: FLAT });
  stock.pack('plate', WOOD, earth, 1);
  // escondido: placas comunes de cualquier color (lo que menos se usa primero)
  stock.pack('plate', HIDDEN, hidden, 1);
  const rest = new Set([...stone, ...earth, ...hidden]);
  stock.pack('plate', [...HIDDEN], rest, 1, { ids: FLAT });
  stock.pack('plate', [...HIDDEN, 'Trans-Clear', 'Trans-Light Blue', 'Bright Green', 'Light Bluish Gray', 'Dark Bluish Gray'], rest, 1, { ids: { '1x1': '6141' } });
  return { gaps: rest, pieces: m.placements.slice(first) }; // celdas sin cubrir y placas puestas
}

// Tiles del sendero (encima de la capa de arriba).
export function paths(m, stock) {
  const { main, hall } = pathCells();
  const tiles = [C.floor, C.ground, C.wood, C.dark, C.roof, C.stone, C.wall, C.red, C.pale, 'Orange', 'Dark Orange'];
  m.step('Piso: sendero principal', 'De la punta de adelante hasta la del fondo, pasando por el portón: tiles lisos.');
  stock.pack('tile', tiles, main, G);
  m.step('Piso: sendero al salón', 'Una vuelta de tiles desde el sendero principal hasta la puerta del salón.');
  stock.pack('tile', tiles, hall, G);
  return new Set([...main, ...hall]);
}

// Capa de abajo: no alcanza para cubrir todo, así que va donde hace falta.
// Cada placa de arriba tiene que quedar encastrada en al menos una de abajo
// (así llega a la mesa); se eligen placas que crucen juntas para trabar dos o
// más de arriba a la vez. Lo que sobra queda para los rellenos.
export function bottomLayer(m, stock, skip = new Set(), top = []) {
  m.step('Piso: capa de abajo', 'Directo sobre la mesa. No se ve, así que va de cualquier color y con huecos: alcanza con que cada placa de arriba quede encastrada en alguna de abajo, cruzando las juntas.');
  const area = cellsOf(AREA.x0, AREA.z0, AREA.x1 - AREA.x0 + 1, AREA.z1 - AREA.z0 + 1, (x, z) => skip.has(`${x},${z}`));
  const owner = new Map();
  const cellsOfPiece = (p) => {
    const b = m.boxOf(p), out = [];
    for (let x = Math.floor(b.min[0] / 20 + 0.05); x < b.max[0] / 20 - 0.05; x++) for (let z = Math.floor(b.min[2] / 20 + 0.05); z < b.max[2] / 20 - 0.05; z++) out.push(`${x},${z}`);
    return out;
  };
  for (const p of top) for (const k of cellsOfPiece(p)) owner.set(k, p.index);
  const supported = new Set(), used = new Set();
  const tables = [SIZES_PLATE]; // las lisas no: sus puntas no tienen studs
  const options = () => {
    const out = [];
    for (const t of tables) for (const [size, id] of Object.entries(t)) {
      const [a, b] = size.split('x').map(Number);
      for (const r of stock.remaining()) if (r.part === id) out.push({ id, color: r.color, a, b });
    }
    return out;
  };
  const order = [...top].sort((p, q) => cellsOfPiece(q).length - cellsOfPiece(p).length);
  for (const P of order) {
    if (supported.has(P.index)) continue;
    let best = null;
    const opts = options();
    for (const c of cellsOfPiece(P)) {
      const [cx, cz] = c.split(',').map(Number);
      for (const o of opts) {
        for (const [w, d] of o.a === o.b ? [[o.a, o.b]] : [[o.a, o.b], [o.b, o.a]]) {
          for (let ox = cx - w + 1; ox <= cx; ox++) for (let oz = cz - d + 1; oz <= cz; oz++) {
            let ok = true; const hit = new Set();
            for (let i = 0; i < w && ok; i++) for (let j = 0; j < d; j++) {
              const k = `${ox + i},${oz + j}`;
              if (!area.has(k) || used.has(k)) { ok = false; break; }
              const ow = owner.get(k);
              if (ow !== undefined && !supported.has(ow)) hit.add(ow);
            }
            if (!ok) continue;
            const score = hit.size * 100 - w * d;
            if (!best || score > best.score) best = { score, o, w, d, ox, oz, hit };
          }
        }
      }
    }
    if (!best) continue;
    const def = m.partDef(best.o.id), box = m.localBox(def);
    const fw = Math.round((box.max[0] - box.min[0]) / 20);
    m.add(best.o.id, best.o.color, best.ox, 0, best.oz, { rot: fw === best.w ? 0 : 1 });
    for (let i = 0; i < best.w; i++) for (let j = 0; j < best.d; j++) used.add(`${best.ox + i},${best.oz + j}`);
    for (const h of best.hit) supported.add(h);
  }
  return top.filter((p) => !supported.has(p.index)).length; // placas de arriba sin apoyo
}
