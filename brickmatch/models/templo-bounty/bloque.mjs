// Bloques macizos escondidos (salas cerradas, depósito, cerro): se rellenan de
// abajo hacia arriba con lo que sobra de la caja. Adentro llevan "pozos": filas
// de celdas vacías, tapadas arriba. Las piezas que tienen algo de costado (la
// cara con studs de un soporte, una bisagra, un clip, un ladrillo con studs al
// costado) se ponen al borde de un pozo, con eso mirando hacia el aire. Cada una
// se valida contra sus vecinas en el momento (choques, studs, que encastre).
import { validate } from '../../lib/validate.mjs';
import { shapeOf, gripOf } from './relleno.mjs';
import { profile, coverOf } from './perfil.mjs';

const key = (x, z) => `${x},${z}`;
const SIDE = { '-x': [-1, 0], '+x': [1, 0], '-z': [0, -1], '+z': [0, 1] };

// Saca la última pieza colocada (una prueba que no sirvió).
export function undo(m, p) {
  const P = m.placements;
  if (P[P.length - 1] !== p) throw new Error('undo: no es la última pieza');
  P.pop();
  for (let i = m.links.length - 1; i >= 0; i--) if (m.links[i][0] === p.index || m.links[i][1] === p.index) m.links.splice(i, 1);
  const st = m.stock;
  if (st && st.seen > p.index) {
    const k = `${p.def.rb}|${p.color.name}`;
    st.used.set(k, st.used.get(k) - 1);
    st.seen = p.index;
  }
}

// Valida una pieza recién puesta contra las que tiene cerca. Devuelve los
// problemas que la involucran (vacío si está bien) y si encastra en algo.
export function localCheck(m, p, { margin = 24, needEdge = true } = {}) {
  const B = m.boxOf(p);
  const sub = [];
  const map = new Map();
  for (const q of m.placements) {
    if (q === p || q.fig !== undefined && q.nest === undefined) continue;
    const Q = m.boxOf(q);
    if (Q.min[0] > B.max[0] + margin || Q.max[0] < B.min[0] - margin || Q.min[1] > B.max[1] + margin
      || Q.max[1] < B.min[1] - margin || Q.min[2] > B.max[2] + margin || Q.max[2] < B.min[2] - margin) continue;
    map.set(q.index, sub.length);
    sub.push({ ...q, index: sub.length });
  }
  const ci = sub.length;
  map.set(p.index, ci);
  sub.push({ ...p, index: ci });
  const links = [];
  for (const [a, b] of m.links) if (map.has(a) && map.has(b)) links.push([map.get(a), map.get(b)]);
  const mini = { lib: m.lib, placements: sub, links, rests: [], studsOf: (q) => m.studsOf(q), boxOf: (q) => m.boxOf(q) };
  const v = validate(mini);
  const tag = `#${ci} `;
  const bad = v.errors.filter((e) => !e.startsWith('Pieza sin sostén') && e.includes(tag));
  let edge = false;
  for (const k of v.edges.keys()) { const [a, b] = k.split('-').map(Number); if (a === ci || b === ci) { edge = true; break; } }
  if (needEdge && !edge) bad.push('no encastra');
  return bad;
}

// Piezas que no van en un relleno: se usan aparte (Technic, minifiguras, armas,
// accesorios) o no encastran por studs.
const NOT_FILL = /Technic|Minifig|Hair|Hat\b|Helmet|Head|Torso|Hips|Legs|Weapon|Sword|Sail|Sticker|Separator|Animal|Plant|Flower|Food|Equipment|Chain|Wave|Flame|Energy|Plume|Neckwear|Windscreen|Door|Container|Hinge Arm|Antenna|\bBar\b|Bar Holder|Wheel|Gear|Axle|\bPin\b|Cone|Dish|Sports|Game Controller/i;

export class Bloque {
  // cells: celdas macizas (Set "x,z"); shafts: celdas de aire (pozos) entre ellas.
  //   ground: 'desk' si arranca sobre la mesa (sin studs), 'studs' si arranca sobre un piso
  constructor(m, stock, cells, { shafts = new Set(), yBot = 0, ground = 'desk' } = {}) {
    this.m = m; this.stock = stock; this.cells = cells; this.shafts = shafts; this.yBot = yBot; this.ground = ground;
    this.H = new Map(); this.S = new Map(); this.dead = new Set();
    for (const k of cells) { this.H.set(k, yBot); this.S.set(k, ground === 'studs'); }
    this.shapes = new Map(); this.profs = new Map(); this.desc = new Map();
    this.placed = []; this.odd = []; this.tries = 0; this.fails = new Set(); this.busy = new Map(); this.streak = new Map();
  }

  _shape(part) {
    if (!this.shapes.has(part)) { let s = null; try { s = shapeOf(this.m, part); } catch {} this.shapes.set(part, s); }
    return this.shapes.get(part);
  }
  _desc(part) {
    if (!this.desc.has(part)) { let d = ''; try { d = this.m.lib.description(`${this.m.partDef(part).ld}.dat`) || ''; } catch {} this.desc.set(part, d); }
    return this.desc.get(part);
  }
  _profs(part) {
    if (!this.profs.has(part)) {
      const out = [];
      for (let r = 0; r < 4; r++) { let p = null; try { p = profile(this.m, part, r); } catch {} out.push(p); }
      this.profs.set(part, out);
    }
    return this.profs.get(part);
  }

  // Piezas limpias (cajas enteras, studs arriba en grilla) que quedan en la caja.
  //   studs: solo las que tienen studs arriba (para que agarre lo que va encima)
  clean({ colors = null, prefer = [], exclude = new Set(), maxH = 99, kinds = null, studs = false } = {}) {
    const out = [];
    for (const r of this.stock.remaining()) {
      if (exclude.has(r.part) || exclude.has(`${r.part}|${r.color}`)) continue;
      if (colors && !colors.includes(r.color)) continue;
      const s = this._shape(r.part);
      if (!s || s.h > maxH || (studs && !s.top)) continue;
      if (kinds && !kinds.test(this._desc(r.part))) continue;
      const order = colors || prefer;
      out.push({ ...r, ...s, rank: order.includes(r.color) ? order.indexOf(r.color) : 99 });
    }
    return out.sort((a, b) => b.w * b.d * b.h - a.w * a.d * a.h || a.rank - b.rank);
  }

  // Piezas raras que se pueden apilar con lo de costado hacia un pozo.
  oddCands({ exclude = new Set() } = {}) {
    const out = [];
    for (const r of this.stock.remaining()) {
      if (exclude.has(r.part) || exclude.has(`${r.part}|${r.color}`)) continue;
      if (this._shape(r.part)) continue;
      if (NOT_FILL.test(r.name) || NOT_FILL.test(this._desc(r.part))) continue;
      const ps = this._profs(r.part);
      if (!ps.some(Boolean)) continue;
      const big = Math.max(...ps.filter(Boolean).map((p) => p.w * p.d * p.h));
      out.push({ ...r, ps, big });
    }
    return out.sort((a, b) => b.big - a.big || b.qty - a.qty);
  }

  // ¿Entra el cuerpo de w×d en (x, z) a la altura L? (todas sus celdas a nivel)
  //   grip: mapa de agarre de la pieza ('g' agarra, 'x' aplasta, '.' libre); sin
  //   mapa alcanza con que alguna celda tenga studs (la valida otro control)
  //   top: altura final de cada celda (la pieza de h plates no puede pasarla);
  //   last: la pieza no tiene studs arriba, así que tiene que ser la última capa
  _fits(region, x, z, w, d, L, grip = null, h = 0, top = null, last = false) {
    let held = L === this.yBot && this.ground === 'desk';
    for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
      const k = key(x + i, z + j);
      if (!region.has(k) || this.dead.has(k) || this.H.get(k) !== L) return false;
      if (top) { const t = top(k); if (L + h > t || (last && L + h < t - (this.flush ? 0 : 1))) return false; }
      const s = this.S.get(k);
      if (!grip) { if (s) held = true; continue; }
      const g = grip[j][i];
      if (g === 'x' && s) return false;
      if (g === 'g' && s) held = true;
    }
    return held;
  }

  _mark(x, z, w, d, L, h, studs, cover = null) {
    const st = new Set((studs || []).map(([i, j]) => key(i, j)));
    for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
      if (cover && !cover[j][i]) continue; // la pieza no tapa esa celda: queda libre
      this.H.set(key(x + i, z + j), L + h);
      this.S.set(key(x + i, z + j), studs === null ? true : st.has(key(i, j)));
    }
  }

  // Prueba una pieza rara en (x, z, L). Devuelve la pieza puesta o null.
  _tryOdd(region, c, x, z, L, top, oddTop) {
    for (let r = 0; r < 4; r++) {
      const pr = c.ps[r];
      if (!pr) continue;
      if (L + Math.max(pr.h, pr.up) > oddTop) continue;
      if (L - pr.down < this.yBot - 0.01) continue;
      if (!this._fits(region, x, z, pr.w, pr.d, L, null, pr.h, top)) continue;
      if (!pr.studs.length && L + pr.h < oddTop - 1) continue; // sin studs arriba: solo arriba de todo
      // lo de costado tiene que caer en un pozo (todo el largo de ese lado)
      if (pr.side) {
        const [dx, dz] = SIDE[pr.side];
        const n = dx ? pr.d : pr.w;
        let ok = true;
        for (let i = 0; i < n && ok; i++) {
          const cx = dx ? (dx < 0 ? x - 1 : x + pr.w) : x + i;
          const cz = dz ? (dz < 0 ? z - 1 : z + pr.d) : z + i;
          if (!this.shafts.has(key(cx, cz))) ok = false;
        }
        if (!ok) continue;
      }
      // la cara de la pieza de abajo (en la misma pared) todavía ocupa el pozo
      const wall = [];
      if (pr.side) {
        const [dx, dz] = SIDE[pr.side];
        const n = dx ? pr.d : pr.w;
        for (let i = 0; i < n; i++) wall.push(`${dx ? (dx < 0 ? x : x + pr.w - 1) : x + i},${dz ? (dz < 0 ? z : z + pr.d - 1) : z + i}|${pr.side}`);
        if (wall.some((k) => (this.busy.get(k) ?? -99) > L - pr.down + 0.01)) continue;
      }
      const sk = `${c.part}|${r}|${L}`;
      if ((this.streak.get(sk) || 0) >= 6) continue; // en este nivel falló muchas veces: no insistir
      const fk = `${sk}|${x},${z}`;
      if (this.fails.has(fk)) continue;
      const M = [...pr.R, x * 20 + pr.offset[0], -L * 8 + pr.offset[1], z * 20 + pr.offset[2]];
      const p = this.m.addRaw(c.part, c.color, M);
      this.tries++;
      const bad = localCheck(this.m, p, { margin: 12, needEdge: !(L === this.yBot && this.ground === 'desk') });
      if (bad.length) { undo(this.m, p); this.fails.add(fk); this.streak.set(sk, (this.streak.get(sk) || 0) + 1); continue; }
      this.streak.set(sk, 0);
      for (const k of wall) this.busy.set(k, L + Math.max(pr.h, pr.up));
      this._mark(x, z, pr.w, pr.d, L, pr.h, pr.flat ? pr.studs : []);
      this.odd.push(p);
      return p;
    }
    return null;
  }

  // Rellena region (Set "x,z", parte de cells) hasta yTop: un número (todo
  // parejo) o un Map "x,z" → altura de cada celda (un terreno).
  //   odd: probar piezas raras al borde de los pozos; oddTop: hasta dónde pueden llegar
  //   colors/prefer/exclude/maxH/kinds: filtro de las piezas limpias
  //   look(c, rot, x0, z0, w, d, L): false si la pieza no queda bien ahí (color
  //   de lo que se ve, para dónde baja una pendiente); con look se prueban los
  //   cuatro giros
  //   flush: lo que no tiene studs arriba tiene que llegar justo a la altura final
  //   (no deja el plate de aire de abajo de un techo); check: valida contra las
  //   vecinas cada pieza que llega arriba de todo (lo de encima ya está puesto)
  //   noIsland: si no quedan 1×1, primero se prueban las piezas que no dejan
  //   sola una celda vecina (sin otra libre a su altura, nadie más la tapa)
  //   studs: solo piezas limpias con studs arriba
  fill(region, yTop, { colors = null, prefer = [], exclude = new Set(), maxH = 99, kinds = null, odd = false, oddTop = null, oddExclude = new Set(), look = null, tight = false, flush = false, check = false, noIsland = false, studs = false } = {}) {
    const { H } = this;
    this.flush = flush;
    const top = typeof yTop === 'number' ? () => yTop : (k) => yTop.get(k);
    const oddTopOf = (k) => (oddTop ?? top(k) - 2);
    this.dead = new Set(); // una pasada nueva puede llenar lo que la anterior no pudo
    const before = this.placed.length;
    const nextToShaft = (x, z) => Object.values(SIDE).some(([dx, dz]) => this.shafts.has(key(x + dx, z + dz)));
    for (let guard = 0; guard < 40000; guard++) {
      let L = Infinity;
      for (const k of region) { const y = H.get(k); if (!this.dead.has(k) && y < top(k) && y < L) L = y; }
      if (L === Infinity) break;
      let level = [...region].filter((k) => !this.dead.has(k) && H.get(k) === L && L < top(k)).map((k) => k.split(',').map(Number));
      if (tight) {
        // primero las celdas más encerradas (menos vecinas al mismo nivel): así no quedan tiras sueltas
        const at = new Set(level.map(([x, z]) => key(x, z)));
        const n = ([x, z]) => Object.values(SIDE).filter(([dx, dz]) => at.has(key(x + dx, z + dz))).length;
        level.sort((a, b) => n(a) - n(b) || a[1] - b[1] || a[0] - b[0]);
      } else level.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      const list = this.clean({ colors, prefer, exclude, maxH, kinds, studs });
      const oddList = odd ? this.oddCands({ exclude: oddExclude }) : [];
      let done = false;
      if (oddList.length) {
        for (const [x, z] of level) {
          if (!nextToShaft(x, z) || L >= oddTopOf(key(x, z))) continue;
          for (const c of oddList) {
            const p = this._tryOdd(region, c, x, z, L, top, oddTopOf(key(x, z)));
            if (p) { this.placed.push(p); done = true; break; }
          }
          if (done) break;
        }
        if (done) continue;
      }
      const island = noIsland && !list.some((c) => c.w === 1 && c.d === 1 && c.top > 0);
      for (const [x, z] of level) {
        for (const strict of island ? [true, false] : [false]) {
          for (const c of list) {
            if (L + c.h > top(key(x, z))) continue;
            const rots = look ? [0, 1, 2, 3] : c.w === c.d ? [0] : [0, 1];
            for (const rot of rots) {
              const [w, d] = rot % 2 ? [c.d, c.w] : [c.w, c.d];
              // cualquier posición que cubra la celda (así una pieza grande puentea un hueco)
              const grip = gripOf(this.m, c.part, rot);
              let at = null;
              for (let i = 0; i < w && !at; i++) for (let j = 0; j < d && !at; j++) {
                if (!this._fits(region, x - i, z - j, w, d, L, grip, c.h, top, !c.top)) continue;
                if (look && !look(c, rot, x - i, z - j, w, d, L)) continue;
                if (strict && this._isolates(region, x - i, z - j, w, d, L, top)) continue;
                at = [x - i, z - j];
              }
              if (!at) continue;
              const [x0, z0] = at;
              const p = this.m.add(c.part, c.color, x0, L, z0, { rot });
              if (check && L + c.h >= top(key(x0, z0))) {
                this.tries++;
                const bad = localCheck(this.m, p, { margin: 12, needEdge: false });
                if (bad.length) { undo(this.m, p); continue; }
              }
              const tops = new Set();
              for (const st of this.m.studsOf(p)) if (st.axis[1] < -0.99 && Math.abs(-st.base[1] / 8 - (L + c.h)) < 0.1) tops.add(key(Math.floor(st.base[0] / 20) - x0, Math.floor(st.base[2] / 20) - z0));
              this._mark(x0, z0, w, d, L, c.h, [...tops].map((k) => k.split(',').map(Number)), coverOf(this.m, c.part, rot));
              this.placed.push(p);
              done = true;
              break;
            }
            if (done) break;
          }
          if (done) break;
        }
        if (done) break;
        this.dead.add(key(x, z));
      }
    }
    return this.placed.slice(before);
  }

  // ¿La pieza de w×d en (x0, z0) deja sola una celda vecina de su mismo nivel?
  _isolates(region, x0, z0, w, d, L, top) {
    const inside = (x, z) => x >= x0 && x < x0 + w && z >= z0 && z < z0 + d;
    const free = (x, z) => {
      const k = key(x, z);
      return region.has(k) && !this.dead.has(k) && this.H.get(k) === L && L < top(k) && !inside(x, z);
    };
    for (let i = -1; i <= w; i++) for (let j = -1; j <= d; j++) {
      if ((i === -1 || i === w) === (j === -1 || j === d)) continue; // solo las de los costados
      const [x, z] = [x0 + i, z0 + j];
      if (free(x, z) && !Object.values(SIDE).some(([dx, dz]) => free(x + dx, z + dz))) return true;
    }
    return false;
  }

  // Tapa de arriba: placas que cruzan los pozos apoyadas en lo macizo.
  cap(region, yTop, opts = {}) {
    for (const k of region) {
      if (this.shafts.has(k)) { this.H.set(k, yTop); this.S.set(k, false); this.cells.add(k); }
      else if (this.H.get(k) < yTop) { this.H.set(k, yTop); this.S.set(k, false); } // lo que ya pasó la tapa (una cara) queda
      this.dead.delete(k);
    }
    return this.fill(region, yTop + 1, { ...opts, maxH: 1, odd: false });
  }
}

// Hueco cerrado sin pozos (debajo del piso del salón, la columna de la pagoda).
export function fillCavity(m, stock, cells, yBot, yTop, opts = {}) {
  return new Bloque(m, stock, new Set(cells), { yBot, ground: 'desk' }).fill(new Set(cells), yTop, opts);
}
