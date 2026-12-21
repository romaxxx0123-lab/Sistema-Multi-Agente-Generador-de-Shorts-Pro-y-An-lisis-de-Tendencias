// Caja de piezas mientras se diseña: lleva la cuenta de lo que trae un set y de
// lo que el modelo ya usó, para repartir lo que queda (relleno de pisos, de
// paredes) y saber cuánto sobra al final.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Catalog, defaultIndexDir } from './catalog.mjs';
import { SIZES } from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let catalog = null;

export class Stock {
  // from: índice de la primera pieza del modelo que sale de esta caja (lo de
  // antes, por ejemplo el piso que ya está armado, no cuenta).
  // setNum puede ser una lista: las cajas se suman (por ejemplo, dos sets chicos).
  constructor(model, setNum, { from = model.placements.length } = {}) {
    catalog ??= new Catalog(defaultIndexDir(root));
    this.m = model;
    this.from = from;
    this.have = new Map(); // "pieza|color" → cantidad (sin repuestos)
    this.rows = [];
    this.total = 0;
    for (const num of [setNum].flat()) {
      const si = catalog.sets.findIndex((s) => s[0] === num);
      if (si < 0) throw new Error(`Set no encontrado: ${num}`);
      for (let r = catalog.offsets[si]; r < catalog.offsets[si + 1]; r++) {
        const p = catalog.parts[catalog.rowPart[r]], c = catalog.colors[catalog.rowColor[r]];
        const key = `${p[0]}|${c.name}`;
        this.have.set(key, (this.have.get(key) || 0) + catalog.rowQty[r]);
        this.rows.push({ part: p[0], name: p[1], category: p[2], color: c.name });
        this.total += catalog.rowQty[r];
      }
    }
    this.used = new Map();
    this.seen = from;
    this.extra = new Map(); // piezas que no se colocan en 3D (hoja de stickers…)
  }

  sync() {
    const P = this.m.placements;
    for (; this.seen < P.length; this.seen++) {
      const p = P[this.seen];
      const key = `${p.def.rb}|${p.color.name}`;
      this.used.set(key, (this.used.get(key) || 0) + 1);
    }
  }

  // Vuelve a contar lo usado (por ejemplo, después de sacar piezas del modelo).
  recount() {
    this.used = new Map();
    this.seen = this.from;
    this.sync();
  }

  left(part, color) {
    this.sync();
    const key = `${part}|${color}`;
    return (this.have.get(key) || 0) - (this.used.get(key) || 0) - (this.extra.get(key) || 0);
  }

  // Anota una pieza que se usa sin dibujarla (por ejemplo, los stickers).
  take(part, color, n = 1) {
    const key = `${part}|${color}`;
    this.extra.set(key, (this.extra.get(key) || 0) + n);
  }

  // Aparta piezas que se colocan más adelante, para que un relleno no las use;
  // release las devuelve justo antes de colocarlas.
  hold(part, color, n = 1) { this.take(part, color, n); }
  release(part, color, n = 1) { this.take(part, color, -n); }

  // Lo que queda: [{ part, color, qty, name, category }]
  remaining() {
    this.sync();
    const out = [];
    const seen = new Set();
    for (const r of this.rows) {
      const key = `${r.part}|${r.color}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const q = this.left(r.part, r.color);
      if (q > 0) out.push({ ...r, qty: q });
    }
    return out;
  }

  // Sobregiros: piezas que el modelo usa de más (o que la caja no trae).
  over() {
    this.sync();
    const out = [];
    for (const [key, n] of this.used) {
      const h = this.have.get(key) || 0;
      if (n > h) out.push(`${key} ×${n - h}`);
    }
    return out;
  }

  // Rellena las celdas libres de una capa con lo que quede de un tipo de pieza
  // (plate, tile o brick), probando los colores en el orden dado y las medidas
  // de la más grande a la más chica.
  //   cells: Set de "x,z" a cubrir (se van sacando las que se ocupan)
  //   y: altura de la capa (plates)     colors: lista de colores aceptados
  //   sizes: medidas permitidas ('2x4'…); por defecto todas las del tipo
  //   order: 'xz' (filas de adelante hacia atrás) o 'zx' / 'rev' para trabar juntas
  //   ids: tabla propia de medida → pieza (por ejemplo { '1x2': '30136' } para troncos)
  pack(kind, colors, cells, y, { sizes = null, order = 'xz', min = 1, onPlace = null, ids = null } = {}) {
    const table = ids || SIZES[kind];
    const list = (sizes || Object.keys(table))
      .map((s) => s.split('x').map(Number))
      .filter(([a, b]) => a * b >= min)
      .sort((p, q) => q[0] * q[1] - p[0] * p[1] || Math.max(...q) - Math.max(...p));
    const keys = [...cells].map((k) => k.split(',').map(Number));
    const xs = keys.map((k) => k[0]), zs = keys.map((k) => k[1]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const scan = [];
    if (order === 'zx') { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) scan.push([x, z]); }
    else if (order === 'rev') { for (let z = z1; z >= z0; z--) for (let x = x1; x >= x0; x--) scan.push([x, z]); }
    else { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) scan.push([x, z]); }
    const placed = [];
    for (const [a, b] of list) {
      const id = table[`${a}x${b}`];
      for (const color of colors) {
        let n = this.left(id, color);
        if (n <= 0) continue;
        for (const [x, z] of scan) {
          if (n <= 0) break;
          if (!cells.has(`${x},${z}`)) continue;
          for (const [w, d] of a === b ? [[a, b]] : [[b, a], [a, b]]) {
            const rev = order === 'rev';
            const bx = rev ? x - w + 1 : x, bz = rev ? z - d + 1 : z;
            let free = true;
            for (let i = 0; i < w && free; i++) for (let j = 0; j < d; j++) if (!cells.has(`${bx + i},${bz + j}`)) { free = false; break; }
            if (!free) continue;
            const def = this.m.partDef(id);
            const box = this.m.localBox(def);
            const fw = Math.round((box.max[0] - box.min[0]) / 20);
            const p = this.m.add(id, color, bx, y, bz, { rot: fw === w ? 0 : 1 });
            for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) cells.delete(`${bx + i},${bz + j}`);
            placed.push(p);
            if (onPlace) onPlace(p, bx, bz, w, d);
            n--;
            break;
          }
        }
      }
    }
    return placed;
  }
}

// Celdas de un rectángulo (x0, z0, ancho, fondo) como Set de "x,z".
export function cellsOf(x0, z0, w, d, skip = null) {
  const s = new Set();
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) if (!skip || !skip(x0 + i, z0 + j)) s.add(`${x0 + i},${z0 + j}`);
  return s;
}
