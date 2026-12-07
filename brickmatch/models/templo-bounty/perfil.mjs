// Perfil de una pieza para apilarla dentro de un relleno escondido: qué celdas
// ocupa su "cuerpo" (la parte que va en la grilla de studs), cuánto mide de alto
// y hacia qué lado sobresale lo demás (la cara de un soporte, una bisagra, un
// stud de costado). Lo que sobresale tiene que caer en un pozo de aire.
const STUD = 20, PLATE = 8;
const rotY = (k) => [[1,0,0,0,1,0,0,0,1],[0,0,1,0,1,0,-1,0,0],[-1,0,0,0,1,0,0,0,-1],[0,0,-1,0,1,0,1,0,0]][((k % 4) + 4) % 4];
const mul = (R, v) => [R[0]*v[0]+R[1]*v[1]+R[2]*v[2], R[3]*v[0]+R[4]*v[1]+R[5]*v[2], R[6]*v[0]+R[7]*v[1]+R[8]*v[2]];
const DIRS = { '-x': [-1, 0], '+x': [1, 0], '-z': [0, -1], '+z': [0, 1] };

// Devuelve { w, d, h, side, depth, up, down, studs: [[i,j]], offset: [ox, oy, oz] }
// o null si no sirve. offset: traslación que lleva la esquina mínima del cuerpo
// (abajo) al origen; side: '-x' | '+x' | '-z' | '+z' | null (no sobresale).
export function profile(m, part, rot) {
  const def = m.partDef(part);
  const g = m.lib.geometry(`${def.ld}.dat`);
  const R = rotY(rot);
  const t = g.tris;
  // studs que miran para arriba (en coordenadas de la pieza ya girada)
  const studs = m.studsOf({ def, matrix: [...R, 0, 0, 0] });
  const up = studs.filter((s) => s.axis[1] < -0.99);
  const side = studs.filter((s) => Math.abs(s.axis[1]) < 0.01); // studs de costado
  if (up.length + side.length !== studs.length) return null; // studs para abajo: no
  // caja de la geometría girada
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const V = [];
  for (let i = 0; i < t.length; i += 3) {
    const v = mul(R, [t[i], t[i + 1], t[i + 2]]);
    V.push(v);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
  }
  // grilla: si hay studs, alineada a ellos; si no, al borde de la caja
  let gx, gz;
  if (up.length) {
    gx = ((up[0].base[0] - 10) % STUD + STUD) % STUD;
    gz = ((up[0].base[2] - 10) % STUD + STUD) % STUD;
    for (const s of up) {
      const ex = ((s.base[0] - 10 - gx) % STUD + STUD) % STUD, ez = ((s.base[2] - 10 - gz) % STUD + STUD) % STUD;
      if (Math.min(ex, STUD - ex) > 0.5 || Math.min(ez, STUD - ez) > 0.5) return null; // studs fuera de grilla
    }
  } else {
    gx = ((lo[0] % STUD) + STUD) % STUD; gz = ((lo[2] % STUD) + STUD) % STUD;
  }
  // celdas que cubre la caja por lo menos 15 LDU (el cuerpo)
  const cell = (v, g0) => Math.floor((v - g0) / STUD + 1e-6);
  const cx0 = cell(lo[0] + 5, gx), cx1 = cell(hi[0] - 5, gx), cz0 = cell(lo[2] + 5, gz), cz1 = cell(hi[2] - 5, gz);
  const cov = (c, a, b, g0) => Math.min(b, g0 + (c + 1) * STUD) - Math.max(a, g0 + c * STUD);
  let X0 = cx0, X1 = cx1, Z0 = cz0, Z1 = cz1;
  while (X0 <= X1 && cov(X0, lo[0], hi[0], gx) < 15) X0++;
  while (X1 >= X0 && cov(X1, lo[0], hi[0], gx) < 15) X1--;
  while (Z0 <= Z1 && cov(Z0, lo[2], hi[2], gz) < 15) Z0++;
  while (Z1 >= Z0 && cov(Z1, lo[2], hi[2], gz) < 15) Z1--;
  if (X0 > X1 || Z0 > Z1) return null;
  const bx0 = gx + X0 * STUD, bx1 = gx + (X1 + 1) * STUD, bz0 = gz + Z0 * STUD, bz1 = gz + (Z1 + 1) * STUD;
  // los studs tienen que caer adentro del cuerpo
  for (const s of up) if (s.base[0] < bx0 || s.base[0] > bx1 || s.base[2] < bz0 || s.base[2] > bz1) return null;
  // alto del cuerpo: lo que hay dentro de su huella (Y de LDraw crece hacia abajo)
  let top = Infinity, bot = -Infinity;
  const sides = new Set();
  let depth = 0, pUp = Infinity, pDown = -Infinity;
  const boxes = [];
  for (let i = 0; i < V.length; i += 3) {
    const a = V[i], b = V[i + 1], c = V[i + 2];
    boxes.push([[0, 1, 2].map((k) => Math.min(a[k], b[k], c[k])), [0, 1, 2].map((k) => Math.max(a[k], b[k], c[k]))]);
  }
  // cada stud de costado cuenta como un cilindro corto que sale de la pieza
  for (const s of side) {
    const tip = s.tip, base = s.base;
    const lo3 = [0, 1, 2].map((k) => Math.min(tip[k], base[k]) - 6), hi3 = [0, 1, 2].map((k) => Math.max(tip[k], base[k]) + 6);
    // a lo largo del eje no se ensancha
    for (const k of [0, 2]) if (Math.abs(s.axis[k]) > 0.99) { lo3[k] = Math.min(tip[k], base[k]); hi3[k] = Math.max(tip[k], base[k]); }
    boxes.push([lo3, hi3]);
  }
  for (const [tl, th] of boxes) {
    const over = tl[0] < bx1 - 0.3 && th[0] > bx0 + 0.3 && tl[2] < bz1 - 0.3 && th[2] > bz0 + 0.3;
    if (over) { top = Math.min(top, tl[1]); bot = Math.max(bot, th[1]); }
    // lo que queda afuera del cuerpo: ¿hacia qué lado?
    const out = [];
    if (tl[0] < bx0 - 0.3) out.push(['-x', bx0 - tl[0]]);
    if (th[0] > bx1 + 0.3) out.push(['+x', th[0] - bx1]);
    if (tl[2] < bz0 - 0.3) out.push(['-z', bz0 - tl[2]]);
    if (th[2] > bz1 + 0.3) out.push(['+z', th[2] - bz1]);
    for (const [s, dd] of out) { sides.add(s); depth = Math.max(depth, dd); }
    if (out.length) { pUp = Math.min(pUp, tl[1]); pDown = Math.max(pDown, th[1]); }
  }
  if (sides.size > 1) return null;
  const hRaw = (bot - top) / PLATE;
  const h = Math.ceil(hRaw - 0.05);
  if (h < 1) return null;
  // studs a la altura del techo del cuerpo (si el techo no es plano, no hay studs útiles)
  const studCells = up.filter((s) => Math.abs(s.base[1] - top) < 0.6)
    .map((s) => [Math.floor((s.base[0] - bx0) / STUD), Math.floor((s.base[2] - bz0) / STUD)]);
  const flat = Math.abs(hRaw - Math.round(hRaw)) < 0.06;
  return {
    w: X1 - X0 + 1, d: Z1 - Z0 + 1, h, flat, side: sides.size ? [...sides][0] : null, depth,
    up: sides.size ? (bot - pUp) / PLATE : 0, // hasta dónde llega lo que sobresale, medido desde la base (plates)
    down: sides.size ? (pDown - bot) / PLATE : 0, // cuánto baja por debajo de la base (plates)
    studs: flat ? studCells : [],
    offset: [-bx0, -bot, -bz0], R,
  };
}
export { rotY, DIRS };

// Hacia qué lados baja el techo de una pieza (una pendiente, una curva): para
// cada borde de su caja se mide la altura del techo cerca del borde; si queda
// bastante más abajo que lo más alto, por ese lado "baja". Devuelve un Set de
// '-x' | '+x' | '-z' | '+z' (vacío si el techo es plano).
const LOW = new Map();
export function lowEdges(m, part, rot = 0) {
  const k = `${part}|${rot}`;
  if (LOW.has(k)) return LOW.get(k);
  const def = m.partDef(part);
  const t = m.lib.geometry(`${def.ld}.dat`).tris;
  const R = rotY(rot);
  const V = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) {
    const v = mul(R, [t[i], t[i + 1], t[i + 2]]);
    V.push(v);
    for (let q = 0; q < 3; q++) { lo[q] = Math.min(lo[q], v[q]); hi[q] = Math.max(hi[q], v[q]); }
  }
  // altura del techo (hacia arriba = -y) en el punto (x, z)
  const roof = (x, z) => {
    let best = -Infinity;
    for (let i = 0; i < V.length; i += 3) {
      const [a, b, c] = [V[i], V[i + 1], V[i + 2]];
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(d) < 1e-9) continue;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
      const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const y = l1 * a[1] + l2 * b[1] + l3 * c[1];
      if (-y > best) best = -y;
    }
    return best;
  };
  const top = -lo[1];
  const inset = 2;
  const edge = (fixed, axis, val) => {
    let mx = -Infinity;
    for (const f of [0.25, 0.5, 0.75]) {
      const u = axis === 'x' ? [val, lo[2] + f * (hi[2] - lo[2])] : [lo[0] + f * (hi[0] - lo[0]), val];
      mx = Math.max(mx, roof(u[0], u[1]));
    }
    return mx;
  };
  const out = new Set();
  const e = { '-x': edge(0, 'x', lo[0] + inset), '+x': edge(0, 'x', hi[0] - inset), '-z': edge(0, 'z', lo[2] + inset), '+z': edge(0, 'z', hi[2] - inset) };
  for (const [dir, h] of Object.entries(e)) if (h < top - 6) out.add(dir);
  LOW.set(k, out);
  return out;
}

// Qué celdas de la huella tapa de verdad la pieza (vista desde arriba): una placa
// de esquina deja vacía la celda que le falta. Devuelve filas de true/false.
const COVER = new Map();
export function coverOf(m, part, rot = 0) {
  const k = `${part}|${rot}`;
  if (COVER.has(k)) return COVER.get(k);
  const def = m.partDef(part);
  const t = m.lib.geometry(`${def.ld}.dat`).tris;
  const R = rotY(rot);
  const V = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) {
    const v = mul(R, [t[i], t[i + 1], t[i + 2]]);
    V.push(v);
    for (let q = 0; q < 3; q++) { lo[q] = Math.min(lo[q], v[q]); hi[q] = Math.max(hi[q], v[q]); }
  }
  // ¿algún triángulo (visto desde arriba, también las paredes verticales) pisa el cuadrado?
  const overlaps = (x0, z0, x1, z1) => {
    for (let i = 0; i < V.length; i += 3) {
      const P = [V[i], V[i + 1], V[i + 2]].map((v) => [v[0], v[2]]);
      if (Math.max(...P.map((p) => p[0])) <= x0 || Math.min(...P.map((p) => p[0])) >= x1) continue;
      if (Math.max(...P.map((p) => p[1])) <= z0 || Math.min(...P.map((p) => p[1])) >= z1) continue;
      let sep = false;
      for (let e = 0; e < 3 && !sep; e++) {
        const [a, b] = [P[e], P[(e + 1) % 3]];
        const n = [b[1] - a[1], a[0] - b[0]];
        if (Math.hypot(...n) < 1e-9) continue;
        const proj = (p) => n[0] * p[0] + n[1] * p[1];
        const tp = P.map(proj), sq = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].map(proj);
        if (Math.max(...tp) <= Math.min(...sq) + 1e-9 || Math.min(...tp) >= Math.max(...sq) - 1e-9) sep = true;
      }
      if (!sep) return true;
    }
    return false;
  };
  const w = Math.round((hi[0] - lo[0]) / STUD), d = Math.round((hi[2] - lo[2]) / STUD);
  const out = [];
  for (let j = 0; j < d; j++) {
    const row = [];
    for (let i = 0; i < w; i++) {
      const cx = lo[0] + i * STUD, cz = lo[2] + j * STUD;
      row.push(overlaps(cx + 0.5, cz + 0.5, cx + STUD - 0.5, cz + STUD - 0.5));
    }
    out.push(row);
  }
  COVER.set(k, out);
  return out;
}
