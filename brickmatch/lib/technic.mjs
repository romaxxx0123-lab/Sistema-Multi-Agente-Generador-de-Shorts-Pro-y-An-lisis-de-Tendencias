// Agujeros y ejes de las piezas Technic, leídos de las primitivas LDraw.
//
// holesOf(lib, ld): los agujeros de una pieza en sus coordenadas locales:
//   [{ c: [x,y,z] centro, a: [x,y,z] dirección (unitaria), len, kind: 'pin'|'axle' }]
// Cada agujero sale de juntar las primitivas de agujero que caen sobre la
// misma recta (un agujero de viga son dos bocas y un tubo; un conector largo
// son dos medias).
//
// shaftOf(lib, ld): si la pieza es un perno o un eje (eje X local), sus dos
// puntas: { lo, hi, ends: { lo: 'pin'|'axle'|'ball'|'stop', hi: ... } }.
import path from 'node:path';

const HOLE = [
  // nombre (sin .dat) → [tipo, desde, hasta] en la Y local de la primitiva
  [/^beamhole$/, 'pin', -10, 10], [/^beamhol2$/, 'pin', -5, 5],
  [/^connhole$/, 'pin', -10, 10], [/^connhol2$/, 'pin', -10, 10], [/^connhol3$/, 'pin', -10, 8],
  [/^npeghol\w*$/, 'pin', 0, 1], [/^peghole\d?$/, 'pin', 0, 2],
  [/^axlehol\w*$/, 'axle', 0, 1], [/^axl\dhol\w*$/, 'axle', 0, 1], [/^axl\dho\d+$/, 'axle', 0, 1],
  [/^axlehole$/, 'axle', 0, 1], [/^axleconnect$/, 'axle', -10, 0],
];

const mul = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2] + M[9], M[3] * v[0] + M[4] * v[1] + M[5] * v[2] + M[10], M[6] * v[0] + M[7] * v[1] + M[8] * v[2] + M[11]];
const compose = (A, B) => {
  const R = new Array(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) R[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
    R[9 + r] = A[r * 3] * B[9] + A[r * 3 + 1] * B[10] + A[r * 3 + 2] * B[11] + A[9 + r];
  }
  return R;
};
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function collect(lib, ref, M, out, depth = 0) {
  if (depth > 8) return;
  const loc = lib.locate(ref);
  if (!loc) return;
  for (const line of lib.text(loc.rel).split('\n')) {
    const t = line.trim();
    if (!t.startsWith('1 ')) continue;
    const f = t.split(/\s+/);
    const n = f.slice(2, 14).map(Number);
    const C = [n[3], n[4], n[5], n[6], n[7], n[8], n[9], n[10], n[11], n[0], n[1], n[2]];
    const file = f.slice(14).join(' ');
    const base = path.basename(file.replace(/\\/g, '/')).toLowerCase().replace(/\.dat$/, '');
    const W = compose(M, C);
    const h = HOLE.find(([re]) => re.test(base));
    if (h) {
      const p0 = mul(W, [0, h[2], 0]), p1 = mul(W, [0, h[3], 0]);
      out.push({ kind: h[1], p0, p1 });
      continue;
    }
    const child = lib.locate(file);
    if (!child || child.isPrimitive) continue; // primitivas comunes (cilindros, discos): no son agujeros
    collect(lib, file, W, out, depth + 1);
  }
}

const HOLES = new Map();
export function holesOf(lib, ld) {
  if (HOLES.has(ld)) return HOLES.get(ld);
  const segs = [];
  collect(lib, `${ld}.dat`, ID, segs);
  // juntar segmentos sobre la misma recta
  const groups = [];
  for (const s of segs) {
    const d = [s.p1[0] - s.p0[0], s.p1[1] - s.p0[1], s.p1[2] - s.p0[2]];
    const L = Math.hypot(...d);
    if (L < 1e-6) continue;
    const a = d.map((v) => v / L);
    let g = groups.find((G) => {
      const dot = G.a[0] * a[0] + G.a[1] * a[1] + G.a[2] * a[2];
      if (Math.abs(dot) < 0.999) return false;
      const r = [s.p0[0] - G.o[0], s.p0[1] - G.o[1], s.p0[2] - G.o[2]];
      const h = r[0] * G.a[0] + r[1] * G.a[1] + r[2] * G.a[2];
      if (Math.hypot(r[0] - h * G.a[0], r[1] - h * G.a[1], r[2] - h * G.a[2]) > 0.5) return false;
      const t0 = h, t1 = h + L * dot;
      return Math.min(t0, t1) <= G.hi + 18 && Math.max(t0, t1) >= G.lo - 18;
    });
    if (!g) { g = { o: s.p0, a, lo: 0, hi: 0, kinds: [] }; groups.push(g); }
    for (const p of [s.p0, s.p1]) {
      const h = (p[0] - g.o[0]) * g.a[0] + (p[1] - g.o[1]) * g.a[1] + (p[2] - g.o[2]) * g.a[2];
      g.lo = Math.min(g.lo, h); g.hi = Math.max(g.hi, h);
    }
    g.kinds.push(s.kind);
  }
  const out = groups.map((g) => {
    const mid = (g.lo + g.hi) / 2;
    const c = [g.o[0] + mid * g.a[0], g.o[1] + mid * g.a[1], g.o[2] + mid * g.a[2]].map((v) => Math.round(v * 100) / 100 + 0);
    const a = g.a.map((v) => Math.round(v * 1000) / 1000 + 0);
    return { c, a, len: Math.round((g.hi - g.lo) * 100) / 100, kind: g.kinds.every((k) => k === 'axle') ? 'axle' : 'pin' };
  });
  HOLES.set(ld, out);
  return out;
}

// Puntas de un perno o eje (eje X local): se mira el corte de la geometría
// cerca de cada punta. Un eje tiene cruz (poca carne en diagonal); un perno es
// redondo. Una bola es más ancha que un perno.
const SHAFTS = new Map();
export function shaftOf(lib, ld) {
  if (SHAFTS.has(ld)) return SHAFTS.get(ld);
  const g = lib.geometry(`${ld}.dat`);
  const bb = g.bbox;
  let res = null;
  if (bb.max[1] - bb.min[1] < 20 && bb.max[2] - bb.min[2] < 20) {
    const t = g.tris;
    const end = (x0, x1) => {
      let diag = 0, rmax = 0;
      for (let i = 0; i < t.length; i += 3) {
        const x = t[i], y = t[i + 1], z = t[i + 2];
        if (x < Math.min(x0, x1) || x > Math.max(x0, x1)) continue;
        const r = Math.hypot(y, z);
        rmax = Math.max(rmax, r);
        if (r > 0.5 && Math.abs(Math.abs(y) - Math.abs(z)) < 0.3 * r) diag = Math.max(diag, r);
      }
      if (rmax > 7.5) return 'ball';
      return diag < 4.2 ? 'axle' : 'pin';
    };
    res = { lo: bb.min[0], hi: bb.max[0], ends: { lo: end(bb.min[0] + 1, bb.min[0] + 8), hi: end(bb.max[0] - 8, bb.max[0] - 1) } };
  }
  SHAFTS.set(ld, res);
  return res;
}

// ---------------------------------------------------------------- armado
// Matriz que lleva un marco local (origen lo, ejes lx, ly) a uno del mundo
// (origen wo, ejes wx, wy). Los ejes tienen que ser unitarios y perpendiculares.
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const r6 = (v) => Math.round(v * 1e4) / 1e4 + 0;
export function frameMatrix(lo, lx, ly, wo, wx, wy) {
  const lz = cross(lx, ly), wz = cross(wx, wy);
  const R = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) R.push(r6(wx[r] * lx[c] + wy[r] * ly[c] + wz[r] * lz[c]));
  const t = [0, 1, 2].map((r) => r6(wo[r] - (R[r * 3] * lo[0] + R[r * 3 + 1] * lo[1] + R[r * 3 + 2] * lo[2])));
  return [...R, ...t];
}

// Un eje del mundo perpendicular a d (el pedido, si sirve; si no, otro).
export function perpTo(d, want = [0, 1, 0]) {
  for (const w of [want, [0, 1, 0], [1, 0, 0], [0, 0, 1]]) {
    const dot = w[0] * d[0] + w[1] * d[1] + w[2] * d[2];
    if (Math.abs(dot) < 0.01) return w;
  }
  const u = cross(d, [0, 1, 0]);
  const n = Math.hypot(...u) || 1;
  return u.map((v) => v / n);
}

// Agujero i de una pieza ya colocada, en el mundo: { c, a, len, kind }.
export function worldHole(m, p, i) {
  const h = holesOf(m.lib, p.def.ld)[i];
  if (!h) throw new Error(`${p.def.name} no tiene agujero #${i}`);
  const M = p.matrix;
  const c = mul(M, h.c);
  const a = [M[0] * h.a[0] + M[1] * h.a[1] + M[2] * h.a[2], M[3] * h.a[0] + M[4] * h.a[1] + M[5] * h.a[2], M[6] * h.a[0] + M[7] * h.a[1] + M[8] * h.a[2]];
  return { c, a, len: h.len, kind: h.kind };
}

// Mete un perno o un eje (eje X local) en el agujero i de host. La punta `end`
// ('lo' o 'hi') entra `depth` LDU por la boca `mouth` (+1: la del lado +a del
// agujero; -1: la otra); el resto sale hacia afuera. roll: hacia dónde mira la
// Y local (para los ejes en cruz). Declara la unión con host.
export function insert(m, part, color, host, i, { mouth = 1, depth = 20, end = 'lo', roll = [0, 1, 0], note = '' } = {}) {
  const h = worldHole(m, host, i);
  const s = shaftOf(m.lib, m.partDef(part).ld);
  if (!s) throw new Error(`${part} no es un perno ni un eje`);
  const d = h.a.map((v) => v * mouth);
  const tip = h.c.map((v, k) => v + d[k] * (h.len / 2 - depth));
  const out = end === 'lo' ? d : d.map((v) => -v);
  const M = frameMatrix([end === 'lo' ? s.lo : s.hi, 0, 0], [1, 0, 0], [0, 1, 0], tip, out, perpTo(out, roll));
  return m.addRaw(part, color, M, { on: host, note });
}

// Pone una pieza con su agujero i centrado en wc y con el eje del agujero en
// wa; su eje local lp mira hacia wu. Devuelve la pieza (sin declarar uniones).
export function mount(m, part, color, i, wc, wa, lp, wu, opts = {}) {
  const h = holesOf(m.lib, m.partDef(part).ld)[i];
  if (!h) throw new Error(`${part} no tiene agujero #${i}`);
  return m.addRaw(part, color, frameMatrix(h.c, h.a, lp, wc, wa, wu), opts);
}

// Punto del mundo a lo largo de un perno o eje ya colocado (x en su eje local).
export function alongShaft(p, x) {
  return mul(p.matrix, [x, 0, 0]);
}
export function shaftDir(p) {
  const M = p.matrix;
  return [M[0], M[3], M[6]];
}
