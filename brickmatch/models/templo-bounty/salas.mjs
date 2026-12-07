// Salas cerradas del portón y el depósito de atrás del salón. Por fuera son
// paredes; por dentro, bloques macizos armados con lo que sobra de la caja, con
// pozos de aire tapados donde van las piezas que tienen algo de costado.
import { Bloque } from './bloque.mjs';
import { cellsOf } from '../../lib/stock.mjs';
import { C } from './comun.mjs';

// x0, z0: esquina suroeste; w × d celdas; top: altura del relleno (plates, la tapa va encima)
//   extra: celdas sueltas que se suman (la fila de atrás de las bahías cerradas)
//   shafts: filas de pozos (z) entre x0+1 y x0+w-2; cols: columnas de pozos (x)
export const SALAS = {
  oeste: { x0: 10, z0: -23, w: 7, d: 7, top: 26, extra: cellsOf(12, -24, 4, 1), rows: [-21, -19], vis: [[16, null], [null, -17]] },
  este: { x0: 27, z0: -23, w: 7, d: 7, top: 26, extra: cellsOf(28, -24, 4, 1), rows: [-21, -19], vis: [[27, null], [null, -17]] },
  // el depósito: abajo con un pozo a lo largo; arriba (desde mid), macizo hasta el alero del salón
  deposito: { x0: 0, z0: -3, w: 20, d: 3, top: 25, mid: 12, extra: new Set(), rows: [-2], vis: [[0, null], [19, null], [null, -1]] },
  // terrazas de piedra a los costados del sendero, adelante del portón (sin altillo: arriba está el techo del portón)
  terrazaO: { x0: 0, z0: -32, w: 20, d: 6, top: 5, attic: false, extra: new Set(), rows: [-30], vis: [[0, null], [19, null], [null, -32], [null, -27]] },
  terrazaE: { x0: 24, z0: -32, w: 10, d: 6, top: 5, attic: false, extra: new Set(), rows: [-30], vis: [[24, null], [33, null], [null, -32], [null, -27]] },
};

export function salaCells(s) {
  return new Set([...cellsOf(s.x0, s.z0, s.w, s.d), ...s.extra]);
}

export const salasOrder = ['Sala oeste del portón', 'Sala este del portón', 'Depósito detrás del salón', 'Terraza oeste', 'Terraza este'];
const TITLE = { oeste: salasOrder[0], este: salasOrder[1], deposito: salasOrder[2], terrazaO: salasOrder[3], terrazaE: salasOrder[4] };
const NOTE = {
  oeste: 'Una sala cerrada a la izquierda del pasaje, detrás de la bahía cerrada. Se arma desde la mesa, capa por capa, con lo que sobra. Las filas marcadas quedan huecas: ahí miran las caras con studs de los soportes y las bisagras. Arriba, una tapa de placas.',
  este: 'Igual que la sala oeste, del otro lado del pasaje.',
  deposito: 'Contra la pared de atrás del salón, un depósito macizo: capas de lo que sobra, con un pozo hueco a lo largo del medio para las piezas con cosas de costado. A media altura, una tapa; de ahí para arriba, macizo hasta debajo del alero del salón.',
  terrazaO: 'A la izquierda del sendero de entrada, una terraza de piedra de cuatro plates sobre el piso, armada desde la mesa con lo que sobra. Por fuera, piezas oscuras; adentro, una fila hueca para las piezas con cosas de costado. Arriba, la tapa: ahí va el patio de entrenamiento.',
  terrazaE: 'Igual que la terraza oeste, del otro lado del sendero. Arriba va el gong.',
};

// Piezas apartadas para la decoración (faroles, espadas, flores): el relleno no las toca.
export const RESERVA = new Set(['44375b', '3062b', '85861', '24866', '59900', '14769', '64644', '98138', '93058b', '60897', '61252',
  '99563', '6141|Black', '3069bpr9910', '3069bpr9989', '25269|Pearl Gold', '28192|Pearl Gold']);

export function sala(m, stock, name, { exclude = RESERVA } = {}) {
  const s = SALAS[name];
  const all = salaCells(s);
  const shafts = new Set();
  for (const z of s.rows) for (let x = s.x0 + 1; x <= s.x0 + s.w - 2; x++) shafts.add(`${x},${z}`);
  const cells = new Set([...all].filter((k) => !shafts.has(k)));
  m.step(TITLE[name], NOTE[name]);
  const b = new Bloque(m, stock, cells, { shafts, yBot: 0, ground: 'desk' });
  // las caras que se ven: primero, con piezas oscuras
  const vis = new Set([...cells].filter((k) => {
    const [x, z] = k.split(',').map(Number);
    return s.vis.some(([vx, vz]) => (vx !== null && x === vx) || (vz !== null && z === vz));
  }));
  const mid = s.mid ?? s.top;
  b.fill(vis, mid, { colors: [C.roof, C.dark, C.wood, C.wall], exclude });
  b.fill(cells, mid, { odd: true, oddTop: mid - 2, exclude, oddExclude: exclude, prefer: [C.roof, C.dark, C.wood] });
  b.cap(all, mid, { exclude, prefer: [C.roof, C.dark, C.wood] });
  if (s.mid) {
    // de la tapa para arriba, macizo (sin pozos): entran las piezas grandes
    b.shafts = new Set();
    const vis2 = new Set([...all].filter((k) => {
      const [x, z] = k.split(',').map(Number);
      return s.vis.some(([vx, vz]) => (vx !== null && x === vx) || (vz !== null && z === vz));
    }));
    b.fill(vis2, s.top, { colors: [C.roof, C.dark, C.wood, C.wall], exclude, check: true });
    b.fill(all, s.top, { exclude, prefer: [C.roof, C.dark, C.wood], check: true });
    b.cap(all, s.top, { exclude, prefer: [C.roof, C.dark, C.wood], check: true });
  }
  if (s.attic === false) return b;
  // altillo: lo que queda libre entre la tapa y el techo de arriba (si hay techo)
  const roof = techo(m, all, s.top + 1, new Set(b.placed.map((p) => p.index)));
  const attic = new Map();
  for (const k of all) if (roof.has(k) && roof.get(k) - 1 > s.top + 1) attic.set(k, roof.get(k) - 1);
  if (attic.size) {
    const cells2 = new Set(attic.keys());
    b.fill(new Set([...vis].filter((k) => attic.has(k))), attic, { colors: [C.roof, C.dark, C.wood, C.wall], exclude });
    b.fill(cells2, attic, { exclude, prefer: [C.roof, C.dark, C.wood] });
  }
  return b;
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
