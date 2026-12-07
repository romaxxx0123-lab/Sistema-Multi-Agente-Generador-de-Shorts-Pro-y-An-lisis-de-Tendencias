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
// Celdas del borde: sus caras de afuera se ven (el frente da a la punta de la mesa).
const onEdge = (x, z) => x === AREA.x0 || x === AREA.x1 || z === AREA.z0 || z === AREA.z1;
const edgeKey = (k) => onEdge(...k.split(',').map(Number));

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

// Celdas donde se apoya algo que no tapa toda la placa de abajo (una base
// redonda, los pies de una minifigura): ahí se ven las puntas de la placa, así
// que tiene que ser del color de la zona.
const ROUND = new Set(['6141', '4032', '3062b', '85861', '98138', '14769', '4740', '33492', '24866']);
export function seenCells(m, from = 0) {
  const out = new Set();
  for (let i = from; i < m.placements.length; i++) {
    const p = m.placements[i];
    if (!ROUND.has(p.def.ld) && !String(p.nest || '').startsWith('minifig:')) continue;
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
export function topLayer(m, stock, need, skip = new Set(), seen = new Set()) {
  const first = m.placements.length;
  m.step('Piso: capa de arriba', 'La capa que se ve. Adelante del portón, placas negras lisas como losas de piedra; en el patio, placas color tierra. Debajo de los edificios y de los senderos van placas comunes de cualquier color: no se ven.');
  const all = cellsOf(AREA.x0, AREA.z0, AREA.x1 - AREA.x0 + 1, AREA.z1 - AREA.z0 + 1, (x, z) => skip.has(`${x},${z}`));
  const hidden = new Set([...need].filter((k) => all.has(k) && !seen.has(k) && !edgeKey(k)));
  const shown = new Set([...need].filter((k) => all.has(k) && (seen.has(k) || edgeKey(k))));
  const open = new Set([...all].filter((k) => !hidden.has(k) && !shown.has(k)));
  const byZone = (cells, name) => new Set([...cells].filter((k) => zone(...k.split(',').map(Number)) === name));
  const stone = byZone(open, 'stone'), earth = byZone(open, 'earth');
  // debajo de faroles y figuras: una placa común (con studs) del color de la
  // zona, que agarra también celdas libres de al lado
  const free = new Set(all);
  for (const k of [...shown].sort()) {
    if (!free.has(k)) continue;
    const z = zone(...k.split(',').map(Number));
    const p = anchor(m, stock, k, free, z === 'stone' ? STONE : [...EARTH, ...WOOD]);
    if (!p) { hidden.add(k); continue; } // no hay: de cualquier color
    for (const c of p) for (const set of [open, hidden, stone, earth]) set.delete(c);
  }
  // piedra: primero las lisas negras, después placas comunes grises y negras
  stock.pack('plate', [C.roof], stone, 1, { ids: FLAT });
  stock.pack('plate', STONE, stone, 1);
  // tierra: placas comunes color tierra; si faltan, madera (lisas y comunes)
  stock.pack('plate', EARTH, earth, 1);
  stock.pack('plate', WOOD, earth, 1, { ids: FLAT });
  stock.pack('plate', WOOD, earth, 1);
  // escondido: placas comunes de cualquier color (lo que menos se usa primero)
  const covered = stock.pack('plate', HIDDEN, hidden, 1); // tapadas del todo (debajo de edificios y senderos)
  const rest = new Set([...stone, ...earth, ...hidden]);
  stock.pack('plate', [...HIDDEN], rest, 1, { ids: FLAT });
  stock.pack('plate', [...HIDDEN, 'Trans-Clear', 'Trans-Light Blue', 'Bright Green', 'Light Bluish Gray', 'Dark Bluish Gray'], rest, 1, { ids: { '1x1': '6141' } });
  return { gaps: rest, pieces: m.placements.slice(first), covered }; // celdas sin cubrir, placas puestas y las tapadas
}

// Pone una placa común que cubra la celda k y otras celdas libres de al lado
// (la medida más larga que haya, en el primer color que alcance). Devuelve las
// celdas que tapó, o null.
const ANCHOR = [[1, 3], [1, 2], [2, 2], [1, 4], [1, 5], [1, 6], [1, 1]];
function anchor(m, stock, k, free, colors) {
  const [cx, cz] = k.split(',').map(Number);
  for (const [a, b] of ANCHOR) {
    const id = SIZES_PLATE[`${a}x${b}`];
    for (const color of colors) {
      if (stock.left(id, color) <= 0) continue;
      for (const [w, d] of a === b ? [[a, b]] : [[b, a], [a, b]]) {
        for (let ox = 0; ox < w; ox++) for (let oz = 0; oz < d; oz++) {
          const bx = cx - ox, bz = cz - oz, cells = [];
          for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) cells.push(`${bx + i},${bz + j}`);
          if (!cells.every((c) => free.has(c))) continue;
          const box = m.localBox(m.partDef(id));
          m.add(id, color, bx, 1, bz, { rot: Math.round((box.max[0] - box.min[0]) / 20) === w ? 0 : 1 });
          for (const c of cells) free.delete(c);
          return cells;
        }
      }
    }
  }
  return null;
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
  const first = m.placements.length;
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
  // La fila de adelante se ve de lleno (una franja al pie del podio, mirando a
  // la punta de la mesa): va primero, con placas oscuras a lo largo, y las
  // juntas corridas respecto de las de la capa de arriba.
  for (const p of darkFront(m, stock, free, owner)) {
    layer.push(p);
    for (const k of cellsOfPiece(p)) {
      free.delete(k);
      if (owner.has(k)) supported.add(owner.get(k));
    }
  }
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
              // en el borde, solo placas comunes: una rara deja huecos o puntas que se ven
              if (o.rare && pr.cells.some(([i, j]) => onEdge(x0 + i, z0 + j))) continue;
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
              // trabar muchas de arriba; entre iguales, la pieza que ocupe más (así se gasta);
              // en el borde, oscura (su cara de afuera se ve): en el frente, sí o sí;
              // en los otros bordes, una clara solo si no hay oscura que trabe.
              // Adentro no se ve: mejor clara, así las oscuras quedan para el borde.
              const edgy = pr.cells.some(([i, j]) => onEdge(x0 + i, z0 + j));
              const dark = DARK.includes(o.r.color);
              if (!dark && pr.cells.some(([, j]) => z0 + j === AREA.z0)) continue;
              const score = hit.size * 100 + (o.rare ? pr.cells.length : -pr.cells.length) + (edgy ? (dark ? 40 : -150) : (dark ? -60 : 0));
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
  // lo que queda libre: placas raras que sobren, donde entren (adentro)
  const edge = new Set([...free].filter(edgeKey));
  for (const k of edge) free.delete(k);
  flatFill(m, stock, free, 0, { allow, check: true, near: layer });
  // en el borde: placas comunes y, si no alcanzan, tiles de 1x1 o 1x2 (de abajo no hace falta que agarren)
  const plain = (r) => standard.has(r.part) || EDGE_TILES.has(r.part);
  flatFill(m, stock, edge, 0, { allow: (r) => plain(r) && DARK.includes(r.color), check: true, near: layer });
  flatFill(m, stock, edge, 0, { allow: plain, check: true, near: layer });
  return top.filter((p) => !supported.has(p.index)).length; // placas de arriba sin apoyo
}

// Placas negras largas para la fila de adelante de la capa de abajo (34 studs):
// se guardan antes de la capa de arriba, que si no las gasta donde no se ven.
// Devuelve la función que las suelta (justo antes de la capa de abajo).
export function reserveFront(stock) {
  const held = [];
  for (const sz of ['1x12', '1x10', '1x6', '1x6']) {
    const id = SIZES_PLATE[sz];
    const c = DARK.find((c) => stock.left(id, c) > 0);
    if (!c) continue;
    stock.hold(id, c);
    held.push([id, c]);
  }
  return () => { for (const [id, c] of held) stock.release(id, c); };
}

// Fila de adelante de la capa de abajo: placas oscuras de 1×N acostadas a lo
// largo de x. Elige los largos (de los que quedan en la caja) para cubrir cada
// tramo libre sin huecos y sin que una junta caiga justo debajo de una junta
// de la capa de arriba (owner: celda → pieza de arriba). Devuelve las piezas.
function darkFront(m, stock, free, owner) {
  const z = AREA.z0;
  const xs = [...free].map((k) => k.split(',').map(Number)).filter(([, zz]) => zz === z).map(([x]) => x).sort((a, b) => a - b);
  const runs = [];
  for (const x of xs) {
    const r = runs.at(-1);
    if (r && x === r[1] + 1) r[1] = x;
    else runs.push([x, x]);
  }
  const joint = (x) => owner.get(`${x - 1},${z}`) !== owner.get(`${x},${z}`); // arriba se corta entre x-1 y x
  const avail = new Map(); // largo → [{ id, color }]
  for (const [sz, id] of Object.entries(SIZES_PLATE)) {
    const [a, b] = sz.split('x').map(Number);
    if (a !== 1) continue;
    for (const color of DARK) for (let n = stock.left(id, color); n > 0; n--) {
      if (!avail.has(b)) avail.set(b, []);
      avail.get(b).push({ id, color });
    }
  }
  const placed = [];
  for (const [s, e] of runs) {
    // costo: celda sin cubrir 10, junta encima de otra 3, cada pieza 1
    const lens = [...avail.keys()].filter((L) => avail.get(L).length).sort((a, b) => b - a);
    const count = new Map(lens.map((L) => [L, avail.get(L).length]));
    let best = null, nodes = 0;
    const path = [];
    const dfs = (pos, cost) => {
      if (++nodes > 200000 || (best && cost >= best.cost)) return;
      if (pos > e) { best = { cost, path: [...path] }; return; }
      for (const L of lens) {
        if (!count.get(L) || pos + L - 1 > e) continue;
        const end = pos + L;
        count.set(L, count.get(L) - 1);
        path.push([pos, L]);
        dfs(end, cost + 1 + (end <= e && joint(end) ? 3 : 0));
        path.pop();
        count.set(L, count.get(L) + 1);
      }
      dfs(pos + 1, cost + 10); // la deja para después
    };
    dfs(s, 0);
    for (const [x, L] of best?.path ?? []) {
      const { id, color } = avail.get(L).pop();
      const box = m.localBox(m.partDef(id));
      const fw = Math.round((box.max[0] - box.min[0]) / 20);
      placed.push(m.add(id, color, x, 0, z, { rot: fw === L ? 0 : 1 }));
    }
  }
  return placed;
}

// Tiles que sirven para tapar un hueco del borde en la capa de abajo: llenan la
// celda entera del lado de afuera.
const EDGE_TILES = new Set(['3070b', '3069b', '25269', '3068b', '63864', '2431']);

// Las caras de afuera de la capa de abajo se ven como una franja al pie del
// podio: ahí van colores oscuros. Si una pieza del borde es de otro color, se
// le cambia el color con una igual que no se ve (adentro de la capa de abajo o
// en los rellenos cerrados). bottom: las piezas de la capa de abajo; pool:
// otras piezas escondidas.
const DARK = [C.roof, C.stone, C.dark];
// ¿La pieza llega al borde del área? (su cara de afuera se ve)
function touchesEdge(m, p) {
  const b = m.boxOf(p);
  return b.min[0] / 20 < AREA.x0 + 0.1 || b.max[0] / 20 > AREA.x1 + 0.9 || b.min[2] / 20 < AREA.z0 + 0.1 || b.max[2] / 20 > AREA.z1 + 0.9;
}
export function darkEdges(m, bottom, pool = []) {
  const name = (p) => p.color.name;
  const touches = (p) => touchesEdge(m, p);
  const inner = [...bottom.filter((p) => !touches(p)), ...pool].filter((p) => DARK.includes(name(p)));
  let n = 0;
  for (const p of bottom) {
    if (!touches(p) || DARK.includes(name(p))) continue;
    const q = inner.find((q) => q.def.ld === p.def.ld);
    if (!q) continue;
    [p.color, q.color] = [q.color, p.color];
    inner.splice(inner.indexOf(q), 1);
    n++;
  }
  return n;
}

// Placas de la capa de arriba que se ven en un color que no es el de su zona
// (las puso la capa de arriba cuando ya no quedaban de los colores buenos, como
// el naranja oscuro alrededor del aljibe): se les cambia el color con una igual
// escondida. En la tierra, si no hay de un color tierra, piedra oscura: queda
// como un cordón alrededor de las losas. Se llama al final, con todo apoyado.
// top y bottom: las piezas de las dos capas; pool: otras piezas que no se ven.
const ZONE_OK = { stone: STONE, earth: [C.wood, C.dark, C.ground, C.floor, C.roof, C.stone] };
export function zoneColors(m, top, bottom, pool = []) {
  const covered = restingCells(m);
  const cells = (p) => {
    const b = m.boxOf(p), out = [];
    for (let x = Math.floor(b.min[0] / 20 + 0.05); x < b.max[0] / 20 - 0.05; x++) {
      for (let z = Math.floor(b.min[2] / 20 + 0.05); z < b.max[2] / 20 - 0.05; z++) out.push(`${x},${z}`);
    }
    return out;
  };
  const free = [...bottom.filter((q) => !touchesEdge(m, q)), ...pool].filter((q) => !top.includes(q) || cells(q).every((k) => covered.has(k)));
  const xz = (k) => k.split(',').map(Number);
  const seenOf = (p) => cells(p).filter((k) => !covered.has(k));
  const okOf = (p) => ZONE_OK[zone(...xz(seenOf(p)[0]))];
  // bordes que se ven de afuera (el frente y los costados; el fondo da a la pared)
  const outer = (p) => seenOf(p).some((k) => { const [x, z] = xz(k); return x === AREA.x0 || x === AREA.x1 || z === AREA.z0; });
  const depth = (p) => Math.min(...cells(p).map((k) => { const [x, z] = xz(k); return Math.min(x - AREA.x0, AREA.x1 - x, z - AREA.z0); }));
  let n = 0;
  for (const p of top) {
    if (!seenOf(p).length || okOf(p).includes(p.color.name)) continue;
    let q = okOf(p).map((c) => free.find((q) => q.def.ld === p.def.ld && q.color.name === c)).find(Boolean);
    if (q) free.splice(free.indexOf(q), 1);
    // si no hay escondida y está en un borde de afuera: una igual del medio del patio, que se ve menos
    else if (outer(p)) {
      q = top.filter((q) => q.def.ld === p.def.ld && seenOf(q).length && !outer(q) && okOf(q) === okOf(p) && okOf(q).includes(q.color.name))
        .sort((a, b) => depth(b) - depth(a))[0];
    }
    if (!q) continue;
    [p.color, q.color] = [q.color, p.color];
    n++;
  }
  return n;
}
