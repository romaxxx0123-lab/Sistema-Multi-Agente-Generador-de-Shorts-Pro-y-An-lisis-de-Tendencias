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
import { flatFill, flatProfile, crowds } from './plano.mjs';
import { localCheck, undo } from './bloque.mjs';
const SIZES_PLATE = SIZES.plate;

// Placas raras que van en la capa de abajo (no se ven): esquinas, cruz, cuñas,
// redondeadas, lisas con pocos studs y las de 1 stud corrido (el stud cae en la
// grilla y el cuerpo queda medio corrido, abajo no molesta).
export const BOTTOM_OK = new Set(['77844', '2420', '15397', '30565', '79491', '24299', '24307', '2450', '26601', '41769', '41770',
  '47397', '47398', '54383', '54384', '65426', '65429', '33909', '65509', '34103', '15573', '1745', '18674', '32028']);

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

// Capa de abajo: no se ve. Primero se traba cada placa de arriba con alguna
// de abajo que cruce juntas (si se puede, con una placa rara: esquina, cuña,
// redondeada, de pocos studs); después se llena lo que queda libre con las
// placas raras que sobren.
export function bottomLayer(m, stock, skip = new Set(), top = [], { allow = (r) => BOTTOM_OK.has(r.part) } = {}) {
  m.step('Piso: capa de abajo', 'Directo sobre la mesa. No se ve: van las placas raras que sobran (esquinas, cuñas, redondeadas, las de pocos studs) y algunas comunes. Cada placa de arriba tiene que quedar encastrada en alguna de abajo, cruzando las juntas.');
  const area = cellsOf(AREA.x0, AREA.z0, AREA.x1 - AREA.x0 + 1, AREA.z1 - AREA.z0 + 1, (x, z) => skip.has(`${x},${z}`));
  const owner = new Map();
  const cellsOfPiece = (p) => {
    const b = m.boxOf(p), out = [];
    for (let x = Math.floor(b.min[0] / 20 + 0.05); x < b.max[0] / 20 - 0.05; x++) for (let z = Math.floor(b.min[2] / 20 + 0.05); z < b.max[2] / 20 - 0.05; z++) out.push(`${x},${z}`);
    return out;
  };
  for (const p of top) for (const k of cellsOfPiece(p)) owner.set(k, p.index);
  const supported = new Set();
  const free = new Set(area);
  const standard = new Set(Object.values(SIZES_PLATE));
  const options = () => {
    const out = [];
    for (const r of stock.remaining()) {
      const rare = allow(r);
      if (!rare && !standard.has(r.part)) continue;
      const profs = [0, 1, 2, 3].map((rot) => flatProfile(m, r.part, rot));
      if (profs.some(Boolean)) out.push({ r, profs, rare });
    }
    return out;
  };
  const tried = new Set();
  const layer = []; // las de esta capa
  const under = new Map(); // placa de arriba → sus celdas
  for (const p of top) under.set(p.index, cellsOfPiece(p));
  const freeUnder = (ow) => under.get(ow).filter((k) => free.has(k)).length;
  const order = [...top].sort((p, q) => cellsOfPiece(q).length - cellsOfPiece(p).length);
  // primero solo placas raras; las comunes, para lo que las raras no alcanzan
  for (const phase of ['rare', 'std']) {
    for (const P of order) {
      if (supported.has(P.index)) continue;
      for (let attempt = 0; attempt < 6 && !supported.has(P.index); attempt++) {
        let best = null;
        const mine = cellsOfPiece(P).map((c) => c.split(',').map(Number));
        for (const o of options()) {
          if ((phase === 'rare') !== o.rare) continue;
          o.profs.forEach((pr, rot) => {
            if (!pr) return;
            for (const [si, sj] of pr.studs) for (const [cx, cz] of mine) {
              const x0 = cx - si, z0 = cz - sj;
              const tk = `${o.r.part}|${o.r.color}|${rot}|${x0},${z0}`;
              if (tried.has(tk)) continue;
              if (!pr.cells.every(([i, j]) => free.has(`${x0 + i},${z0 + j}`))) continue;
              const hit = new Set();
              for (const [i, j] of pr.studs) {
                const ow = owner.get(`${x0 + i},${z0 + j}`);
                if (ow !== undefined && !supported.has(ow)) hit.add(ow);
              }
              // no tapar del todo el lugar de abajo de otra placa que todavía no está trabada
              const covered = new Map();
              for (const [i, j] of pr.cells) {
                const ow = owner.get(`${x0 + i},${z0 + j}`);
                if (ow !== undefined && !supported.has(ow) && !hit.has(ow)) covered.set(ow, (covered.get(ow) || 0) + 1);
              }
              if ([...covered].some(([ow, n]) => freeUnder(ow) <= n)) continue;
              // trabar muchas de arriba; entre iguales, la pieza que ocupe más (así se gasta)
              const score = hit.size * 100 + (o.rare ? pr.cells.length : -pr.cells.length);
              if (!best || score > best.score) best = { score, o, pr, rot, x0, z0, hit, tk };
            }
          });
        }
        if (!best) break;
        const { o, pr, x0, z0 } = best;
        const p = m.addRaw(o.r.part, o.r.color, [...pr.R, x0 * 20 + pr.offset[0], pr.offset[1], z0 * 20 + pr.offset[2]]);
        if (crowds(m, p, layer) || (o.rare && localCheck(m, p, { margin: 12, needEdge: false }).length)) { undo(m, p); tried.add(best.tk); continue; }
        layer.push(p);
        for (const [i, j] of pr.cells) free.delete(`${x0 + i},${z0 + j}`);
        for (const h of best.hit) supported.add(h);
      }
    }
  }
  // lo que queda libre: placas raras que sobren, donde entren
  flatFill(m, stock, free, 0, { allow, check: true, near: layer });
  return top.filter((p) => !supported.has(p.index)).length; // placas de arriba sin apoyo
}
