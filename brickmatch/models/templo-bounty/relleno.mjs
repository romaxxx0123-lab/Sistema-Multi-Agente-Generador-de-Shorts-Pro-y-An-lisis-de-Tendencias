// Relleno de huecos cerrados (debajo del piso del salón, adentro de la pagoda,
// el corazón del cerro): apila lo que sobra de la caja de abajo hacia arriba,
// celda por celda, como un mapa de alturas. Cada pieza se apoya sobre algún
// stud de lo de abajo (o sobre la mesa), y nada pasa del techo del hueco.

// Medida de una pieza "limpia": caja de studs y plates enteros, sin nada que
// sobresalga por arriba ni por los costados. Las otras no sirven de relleno.
// Piezas que el validador mostró que no encastran bien apiladas.
import { validate as validateFn } from '../../lib/validate.mjs';

const BAD = new Set(['32124', '11153', '1871', '35459', '11203', '42195']);

export function shapeOf(m, part) {
  if (BAD.has(part)) return null;
  const def = m.partDef(part);
  const b = m.localBox(def);
  const w = (b.max[0] - b.min[0]) / 20, d = (b.max[2] - b.min[2]) / 20, h = (b.max[1] - b.min[1]) / 8;
  const whole = (v) => Math.abs(v - Math.round(v)) < 0.06 && Math.round(v) >= 1;
  if (!whole(w) || !whole(d) || !whole(h)) return null;
  // la geometría (clips, manijas, barras) no puede salirse de la caja
  const g = m.lib.geometry(`${def.ld}.dat`).bbox;
  for (const k of [0, 1, 2]) if (g.min[k] < b.min[k] - 0.5 || g.max[k] > b.max[k] + 0.5) return null;
  // studs: todos para arriba y en el centro de su celda (ni de costado ni corridos)
  const M = [1, 0, 0, 0, 1, 0, 0, 0, 1, -b.min[0], 0, -b.min[2]];
  let top = 0; // studs en el techo de la caja (donde se apoya lo de arriba)
  for (const s of m.studsOf({ def, matrix: M })) {
    if (s.axis[1] > -0.99) return null;
    if (Math.abs(((s.base[0] - 10) % 20 + 20) % 20) > 0.5 || Math.abs(((s.base[2] - 10) % 20 + 20) % 20) > 0.5) return null;
    if (Math.abs(s.base[1] - b.min[1]) < 0.6) top++;
  }
  return { w: Math.round(w), d: Math.round(d), h: Math.round(h), top };
}

// Dónde agarra una pieza por abajo: para cada celda de su huella pone un stud
// de prueba (una placa de 1×1) y mira con el validador si lo agarra ('g'), si lo
// aplasta ('x') o si queda libre ('.'). Un arco agarra solo en las patas; un
// ladrillo con fondo curvo aplasta los studs que no le tocan.
const GRIP = new Map();
const ROT = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 1, 0, 1, 0, -1, 0, 0], [-1, 0, 0, 0, 1, 0, 0, 0, -1], [0, 0, -1, 0, 1, 0, 1, 0, 0]];
export function gripOf(m, part, rot = 0) {
  const gk = `${part}|${rot}`;
  if (GRIP.has(gk)) return GRIP.get(gk);
  const def = m.partDef(part);
  const b = m.localBox(def);
  const R = ROT[rot];
  // caja girada (igual que m.add)
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) {
    const v = [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
  }
  const w = Math.round((hi[0] - lo[0]) / 20), d = Math.round((hi[2] - lo[2]) / 20);
  const sub = [{ def, color: { name: 'x' }, matrix: [...R, -lo[0], -hi[1], -lo[2]], index: 0, nest: null }];
  const plate = m.partDef('3024');
  for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
    sub.push({ def: plate, color: { name: 'x' }, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, i * 20 + 10, 0, j * 20 + 10], index: sub.length, nest: null });
  }
  const mini = { lib: m.lib, placements: sub, links: [], rests: [], studsOf: (q) => m.studsOf(q), boxOf: (q) => m.boxOf(q) };
  const v = validateFn(mini);
  const map = [];
  for (let j = 0; j < d; j++) {
    let row = '';
    for (let i = 0; i < w; i++) {
      const k = 1 + j * w + i;
      if (v.errors.some((e) => e.includes(`#${k} `) && (e.startsWith('Stud aplastado') || e.startsWith('Choque')))) row += 'x';
      else if (v.edges.has(`0-${k}`)) row += 'g';
      else row += '.';
    }
    map.push(row);
  }
  GRIP.set(gk, map);
  return map;
}

// Relleno con estado: un mapa de alturas compartido para rellenar por partes
// (primero el borde con piezas oscuras, después el centro con cualquiera; o
// terrazas una arriba de la otra).
export class Filler {
  constructor(m, stock, cells, yBot = 0) {
    this.m = m; this.stock = stock;
    this.H = new Map(); this.S = new Map();
    for (const k of cells) { this.H.set(k, yBot); this.S.set(k, true); }
    this.shapes = new Map();
    this.placed = [];
  }
  //   region: Set "x,z" (celdas del mapa) que se rellenan ahora, hasta yTop
  //   colors: colores aceptados (null = cualquiera); prefer: colores que van primero
  //   exclude: piezas que no se tocan; maxH: alto máximo de cada pieza (plates)
  fill(region, yTop, { colors = null, prefer = [], exclude = new Set(), maxH = 99 } = {}) {
    const { m, stock, H, S } = this;
    const cands = () => {
      const out = [];
      for (const r of stock.remaining()) {
        if (exclude.has(r.part) || exclude.has(`${r.part}|${r.color}`)) continue;
        if (colors && !colors.includes(r.color)) continue;
        if (!this.shapes.has(r.part)) { try { this.shapes.set(r.part, shapeOf(m, r.part)); } catch { this.shapes.set(r.part, null); } }
        const s = this.shapes.get(r.part);
        if (!s || s.h > maxH) continue;
        const order = colors || prefer;
        out.push({ ...r, ...s, rank: order.includes(r.color) ? order.indexOf(r.color) : 99 });
      }
      return out.sort((a, b) => b.w * b.d * b.h - a.w * a.d * a.h || a.rank - b.rank);
    };
    const key = (x, z) => `${x},${z}`;
    const dead = new Set();
    const before = this.placed.length;
    for (let guard = 0; guard < 20000; guard++) {
      let L = Infinity;
      for (const k of region) { const y = H.get(k); if (!dead.has(k) && y < yTop && y < L) L = y; }
      if (L === Infinity) break;
      const level = [...region].filter((k) => !dead.has(k) && H.get(k) === L).map((k) => k.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      const list = cands();
      let done = false;
      for (const [x, z] of level) {
        for (const c of list) {
          if (L + c.h > yTop) continue;
          for (const [w, d] of c.w === c.d ? [[c.w, c.d]] : [[c.w, c.d], [c.d, c.w]]) {
            let ok = true, held = L === 0;
            for (let i = 0; i < w && ok; i++) for (let j = 0; j < d; j++) {
              const k = key(x + i, z + j);
              if (!region.has(k) || dead.has(k) || H.get(k) !== L) { ok = false; break; }
              if (S.get(k)) held = true;
            }
            if (!ok || !held) continue;
            const p = m.add(c.part, c.color, x, L, z, { rot: w === c.w ? 0 : 1 });
            const tops = new Set();
            for (const st of m.studsOf(p)) if (st.axis[1] < -0.99) tops.add(key(Math.floor(st.base[0] / 20), Math.floor(st.base[2] / 20)));
            for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
              const k = key(x + i, z + j);
              H.set(k, L + c.h);
              S.set(k, tops.has(k));
            }
            this.placed.push(p);
            done = true;
            break;
          }
          if (done) break;
        }
        if (done) break;
        dead.add(key(x, z)); // ahí no entra nada: esa columna queda como está
      }
    }
    return this.placed.slice(before);
  }
}

// cells: Set "x,z"; el hueco va de yBot a yTop (plates).
export function fillCavity(m, stock, cells, yBot, yTop, opts = {}) {
  return new Filler(m, stock, cells, yBot).fill(cells, yTop, opts);
}
