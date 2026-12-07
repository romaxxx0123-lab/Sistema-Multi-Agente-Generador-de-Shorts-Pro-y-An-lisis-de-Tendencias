// Salas cerradas del portón y el depósito de atrás del salón. Por fuera son
// paredes; por dentro, bloques macizos armados con lo que sobra de la caja, con
// pozos de aire tapados donde van las piezas que tienen algo de costado.
import { Bloque } from './bloque.mjs';
import { cellsOf } from '../../lib/stock.mjs';
import { C } from './comun.mjs';

// x0, z0: esquina suroeste; w × d celdas; top: altura del relleno (plates, la tapa va encima)
//   extra: celdas sueltas que se suman (la fila de atrás de las bahías cerradas)
//   shafts: filas de pozos (z) entre x0+1 y x0+w-2; cols: columnas de pozos (x)
//   vis: caras que se ven (columnas x o filas z); caras: lo mismo, pero como filas
//   de celdas en orden (la primera se lleva las mejores piezas)
export const SALAS = {
  // De las salas del portón se ve la cara de afuera de la este, que da a la
  // ciudad (x 33), la de la oeste que da al callejón de la pagoda (x 10) y, en
  // el pasaje, las dos celdas de atrás que no tapan las puertas de empalizada.
  // La de la ciudad, de a 6 celdas (justo un ladrillo de 1×6), con la esquina en
  // la fila de atrás. Lo demás (detrás de las puertas, o mirando al salón) se
  // llena con lo que haya.
  oeste: { x0: 10, z0: -23, w: 7, d: 7, top: 26, extra: cellsOf(12, -24, 4, 1), rows: [-21, -19], caras: [cellsOf(10, -23, 1, 7), cellsOf(16, -18, 1, 2)] },
  este: { x0: 27, z0: -23, w: 7, d: 7, top: 26, extra: cellsOf(28, -24, 4, 1), rows: [-21, -19], caras: [cellsOf(33, -23, 1, 6), cellsOf(28, -17, 6, 1), cellsOf(27, -18, 1, 2)] },
  // el depósito: abajo con un pozo a lo largo; arriba (desde mid), macizo hasta el alero del salón
  deposito: { x0: 0, z0: -3, w: 20, d: 3, top: 25, mid: 12, extra: new Set(), rows: [-2], vis: [[0, null], [19, null], [null, -1]] },
  // terrazas de piedra a los costados del sendero, adelante del portón (sin altillo: arriba está el techo del portón)
  terrazaO: { x0: 0, z0: -32, w: 20, d: 6, top: 5, attic: false, extra: new Set(), rows: [-30], vis: [[0, null], [19, null], [null, -32], [null, -27]] },
  terrazaE: { x0: 24, z0: -32, w: 10, d: 6, top: 5, attic: false, extra: new Set(), rows: [-30], vis: [[24, null], [33, null], [null, -32], [null, -27]] },
};

export function salaCells(s) {
  return new Set([...cellsOf(s.x0, s.z0, s.w, s.d), ...s.extra]);
}

const PAREDES = 'Salas del portón: paredes';
export const salasOrder = [PAREDES, 'Sala este del portón', 'Sala oeste del portón', 'Depósito detrás del salón', 'Terraza oeste', 'Terraza este'];
const TITLE = { este: salasOrder[1], oeste: salasOrder[2], deposito: salasOrder[3], terrazaO: salasOrder[4], terrazaE: salasOrder[5] };
const NOTE = {
  paredes: 'A los costados del pasaje, detrás de las bahías cerradas, van dos salas cerradas que se arman desde la mesa. Primero, capa por capa, las paredes que se ven: la de afuera de la sala este, que da a la ciudad, en negro liso, y las de la oeste hacia el callejón y el fondo del pasaje, con piezas oscuras.',
  este: 'Adentro de la sala este, capa por capa, con lo que sobra. Las filas marcadas quedan huecas: ahí miran las caras con studs de los soportes y las bisagras. Arriba, una tapa de placas y, hasta el techo, el altillo.',
  oeste: 'Igual adentro de la sala oeste, del otro lado del pasaje.',
  deposito: 'Contra la pared de atrás del salón, un depósito macizo: capas de lo que sobra, con un pozo hueco a lo largo del medio para las piezas con cosas de costado. A media altura, una tapa; de ahí para arriba, macizo hasta debajo del alero del salón.',
  terrazaO: 'A la izquierda del sendero de entrada, una terraza de piedra de cuatro plates sobre el piso, armada desde la mesa con lo que sobra. Por fuera, piezas oscuras; adentro, una fila hueca para las piezas con cosas de costado. Arriba, la tapa: ahí va el patio de entrenamiento.',
  terrazaE: 'Igual que la terraza oeste, del otro lado del sendero. Arriba va el gong.',
};

// Piezas apartadas para la decoración (faroles, espadas, flores): el relleno no las toca.
export const RESERVA = new Set(['44375b', '3062b', '85861', '24866', '59900', '14769', '64644', '98138', '93058b', '60897', '61252',
  '99563', '6141|Black', '3069bpr9910', '3069bpr9989', '25269|Pearl Gold', '28192|Pearl Gold']);

// Una cara a la vista: primero ladrillos, placas y troncos lisos negros, después
// los lisos de otro color oscuro y al final el resto de lo oscuro menos los
// arcos (por el hueco se ve el relleno de adentro). Todo con studs arriba (ahí
// se agarra la tapa) y sin dejar celdas sueltas: una 1×1 sola en una cara queda
// vacía hasta arriba.
const PLAIN = /^(Brick|Plate)\s+\d+\s+x\s+\d+(\s+x\s+\d+)?(\s+Log|\s+with Two Studs and Groove)?$/i;
const DARK = [C.roof, C.dark, C.wood, C.wall];
function cara(b, region, yTop, exclude, opts = {}) {
  const arcos = b.stock.remaining().filter((r) => /Arch/i.test(b._desc(r.part))).map((r) => r.part);
  const base = { noIsland: true, studs: true, ...opts };
  b.fill(region, yTop, { ...base, colors: [C.roof], exclude, kinds: PLAIN });
  b.fill(region, yTop, { ...base, colors: DARK, exclude, kinds: PLAIN });
  b.fill(region, yTop, { ...base, colors: DARK, exclude: new Set([...exclude, ...arcos]) });
}

// La tapa: se agarra de los studs de arriba de las caras, así que asoma por
// ellas; primero con placas negras, después oscuras y al final con lo que
// haya. Placas con studs: arriba se agarra el altillo.
function tapa(b, all, yTop, opts) {
  b.cap(all, yTop, { ...opts, colors: [C.roof], studs: true });
  b.cap(all, yTop, { ...opts, colors: DARK, studs: true });
  b.cap(all, yTop, { ...opts, prefer: [C.roof, C.dark, C.wood] });
}

// Las caras de una sala, en orden: las de s.caras o, si no, las celdas de s.vis.
function carasDe(s, cells) {
  if (s.caras) return s.caras.map((f) => new Set([...f].filter((k) => cells.has(k))));
  return [new Set([...cells].filter((k) => {
    const [x, z] = k.split(',').map(Number);
    return s.vis.some(([vx, vz]) => (vx !== null && x === vx) || (vz !== null && z === vz));
  }))];
}

// Una sala en dos tiempos: paredes() arma las caras que se ven y devuelve la
// sala a medio hacer; relleno() llena lo de adentro, la tapa y el altillo.
export function paredes(m, stock, name, { exclude = RESERVA } = {}) {
  const s = SALAS[name];
  const all = salaCells(s);
  const shafts = new Set();
  for (const z of s.rows) for (let x = s.x0 + 1; x <= s.x0 + s.w - 2; x++) shafts.add(`${x},${z}`);
  const cells = new Set([...all].filter((k) => !shafts.has(k)));
  const b = new Bloque(m, stock, cells, { shafts, yBot: 0, ground: 'desk' });
  // las caras que se ven: primero, con piezas oscuras. En una sala con techo
  // arriba, de una hasta debajo del techo (la tapa y el altillo de adentro no
  // se ven y van con lo que haya)
  const faces = carasDe(s, cells);
  const mid = s.mid ?? s.top;
  const roof = s.mid || s.attic === false ? new Map() : techo(m, all, s.top + 1);
  const top = new Map([...cells].map((k) => [k, roof.has(k) && roof.get(k) - 1 > s.top + 1 ? roof.get(k) - 1 : mid]));
  for (const f of faces) cara(b, f, top, exclude);
  return { m, s, b, all, cells, faces, mid, exclude };
}

export function relleno({ m, s, b, all, cells, faces, mid, exclude }) {
  b.fill(cells, mid, { odd: true, oddTop: mid - 2, exclude, oddExclude: exclude, prefer: [C.roof, C.dark, C.wood] });
  tapa(b, all, mid, { exclude });
  if (s.mid) {
    // de la tapa para arriba, macizo (sin pozos): entran las piezas grandes
    b.shafts = new Set();
    for (const f of carasDe(s, all)) cara(b, f, s.top, exclude, { check: true });
    b.fill(all, s.top, { exclude, prefer: [C.roof, C.dark, C.wood], check: true });
    tapa(b, all, s.top, { exclude, check: true });
  }
  if (s.attic === false) return b;
  // altillo: lo que queda libre entre la tapa y el techo de arriba (si hay techo)
  const roof = techo(m, all, s.top + 1, new Set(b.placed.map((p) => p.index)));
  const attic = new Map();
  for (const k of all) if (roof.has(k) && roof.get(k) - 1 > s.top + 1) attic.set(k, roof.get(k) - 1);
  if (attic.size) {
    const cells2 = new Set(attic.keys());
    for (const f of faces) cara(b, new Set([...f].filter((k) => attic.has(k))), attic, exclude);
    b.fill(cells2, attic, { exclude, prefer: [C.roof, C.dark, C.wood] });
  }
  return b;
}

export function sala(m, stock, name, opts) {
  m.step(TITLE[name], NOTE[name]);
  return relleno(paredes(m, stock, name, opts));
}

// Las salas del portón: primero las paredes de todas (si no, el relleno de la
// primera se lleva las piezas lindas que la otra necesita para sus caras) y
// después lo de adentro de cada una.
export function salasPorton(m, stock, names, opts) {
  m.step(PAREDES, NOTE.paredes);
  const half = names.map((n) => paredes(m, stock, n, opts));
  return half.map((h, i) => {
    m.step(TITLE[names[i]], NOTE[names[i]]);
    return relleno(h);
  });
}

// Para cada celda, la altura (plates) de lo más bajo que pasa por encima de y0
// (sin contar las piezas de skip). Las celdas sin nada encima no aparecen.
export function techo(m, cells, y0, skip = new Set()) {
  const out = new Map();
  for (const p of m.placements) {
    if (p.fig !== undefined || skip.has(p.index)) continue;
    const b = m.boxOf(p);
    const bot = -b.max[1] / 8;
    if (bot < y0 - 0.01) continue;
    for (let x = Math.floor(b.min[0] / 20 + 0.05); x < b.max[0] / 20 - 0.05; x++) {
      for (let z = Math.floor(b.min[2] / 20 + 0.05); z < b.max[2] / 20 - 0.05; z++) {
        const k = `${x},${z}`;
        if (cells.has(k) && (!out.has(k) || out.get(k) > bot)) out.set(k, Math.floor(bot + 0.01));
      }
    }
  }
  return out;
}
