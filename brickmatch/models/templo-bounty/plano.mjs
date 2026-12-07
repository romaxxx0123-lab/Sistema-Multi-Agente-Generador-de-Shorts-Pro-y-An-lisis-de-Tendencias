// Placas raras en capas escondidas: cualquier pieza de un plate de alto con
// los studs para arriba y en la grilla (esquinas, cuñas, redondeadas, con
// manija al costado). Se mide qué celdas toca de verdad (una esquina deja libre
// la celda que le falta; una manija ocupa la celda de al lado) y se acomodan
// donde entran enteras.
import { localCheck, undo } from './bloque.mjs';

const STUD = 20, PLATE = 8;
const ROT = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 1, 0, 1, 0, -1, 0, 0], [-1, 0, 0, 0, 1, 0, 0, 0, -1], [0, 0, -1, 0, 1, 0, 1, 0, 0]];
const mul = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const key = (x, z) => `${x},${z}`;

// ¿El triángulo (visto desde arriba) pisa el cuadrado? (ejes separadores)
function overlaps(P, x0, z0, x1, z1) {
  if (Math.max(...P.map((p) => p[0])) <= x0 || Math.min(...P.map((p) => p[0])) >= x1) return false;
  if (Math.max(...P.map((p) => p[1])) <= z0 || Math.min(...P.map((p) => p[1])) >= z1) return false;
  for (let e = 0; e < 3; e++) {
    const [a, b] = [P[e], P[(e + 1) % 3]];
    const n = [b[1] - a[1], a[0] - b[0]];
    if (Math.hypot(...n) < 1e-9) continue;
    const proj = (p) => n[0] * p[0] + n[1] * p[1];
    const tp = P.map(proj), sq = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].map(proj);
    if (Math.max(...tp) <= Math.min(...sq) + 1e-9 || Math.min(...tp) >= Math.max(...sq) - 1e-9) return false;
  }
  return true;
}

// Perfil plano de una pieza girada rot cuartos: { cells, studs, R, offset } o null.
const FLAT = new Map();
export function flatProfile(m, part, rot) {
  const k = `${part}|${rot}`;
  if (FLAT.has(k)) return FLAT.get(k);
  let res = null;
  try {
    const def = m.partDef(part);
    const g = m.lib.geometry(`${def.ld}.dat`);
    const R = ROT[rot];
    const V = [];
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < g.tris.length; i += 3) {
      const v = mul(R, [g.tris[i], g.tris[i + 1], g.tris[i + 2]]);
      V.push(v);
      for (let q = 0; q < 3; q++) { lo[q] = Math.min(lo[q], v[q]); hi[q] = Math.max(hi[q], v[q]); }
    }
    const studs = m.studsOf({ def, matrix: [...R, 0, 0, 0] });
    const ok = hi[1] - lo[1] <= PLATE + 0.5 && studs.length && studs.every((s) => s.axis[1] < -0.99 && Math.abs(s.base[1] - lo[1]) < 0.6);
    if (ok) {
      const gx = ((studs[0].base[0] - 10) % STUD + STUD) % STUD, gz = ((studs[0].base[2] - 10) % STUD + STUD) % STUD;
      const onGrid = studs.every((s) => {
        const ex = ((s.base[0] - 10 - gx) % STUD + STUD) % STUD, ez = ((s.base[2] - 10 - gz) % STUD + STUD) % STUD;
        return Math.min(ex, STUD - ex) < 0.5 && Math.min(ez, STUD - ez) < 0.5;
      });
      if (onGrid) {
        const X0 = Math.floor((lo[0] - gx) / STUD + 1e-6), X1 = Math.floor((hi[0] - gx) / STUD - 1e-6);
        const Z0 = Math.floor((lo[2] - gz) / STUD + 1e-6), Z1 = Math.floor((hi[2] - gz) / STUD - 1e-6);
        const tri = [];
        for (let i = 0; i < V.length; i += 3) tri.push([V[i], V[i + 1], V[i + 2]].map((v) => [v[0], v[2]]));
        const cells = [];
        for (let i = X0; i <= X1; i++) for (let j = Z0; j <= Z1; j++) {
          const x0 = gx + i * STUD + 0.5, z0 = gz + j * STUD + 0.5;
          if (tri.some((P) => overlaps(P, x0, z0, x0 + STUD - 1, z0 + STUD - 1))) cells.push([i - X0, j - Z0]);
        }
        const st = studs.map((s) => [Math.floor((s.base[0] - gx) / STUD) - X0, Math.floor((s.base[2] - gz) / STUD) - Z0]);
        res = { cells, studs: st, R, offset: [-(gx + X0 * STUD), -hi[1], -(gz + Z0 * STUD)] };
      }
    }
  } catch { res = null; }
  FLAT.set(k, res);
  return res;
}

// ¿La caja de p casi coincide con la de alguna de others? (el validador lo
// marca como "ocupan casi el mismo espacio": dos esquinas encajadas una en
// la otra se ven raras aunque no se atraviesen)
export function crowds(m, p, others) {
  const A = m.boxOf(p);
  const vol = (X) => (X.max[0] - X.min[0]) * (X.max[1] - X.min[1]) * (X.max[2] - X.min[2]);
  const va = vol(A);
  for (const q of others) {
    if (q === p) continue;
    const B = m.boxOf(q);
    let inter = 1;
    for (let k = 0; k < 3 && inter > 0; k++) inter *= Math.max(0, Math.min(A.max[k], B.max[k]) - Math.max(A.min[k], B.min[k]));
    if (!inter) continue;
    const vb = vol(B);
    if (inter > 0.6 * Math.min(va, vb) && Math.max(va, vb) < 6 * Math.min(va, vb)) return true;
  }
  return false;
}

// Acomoda placas raras en las celdas libres (Set "x,z") a la altura y (plates).
//   free: se van sacando las celdas que se ocupan
//   allow(r): qué piezas de la caja entran (r = renglón de stock.remaining())
//   check: validar cada pieza contra sus vecinas (más lento, más seguro)
//   score(cells): preferencia de lugar (más alto, mejor); por defecto, el primero que entra
//   near: piezas ya puestas en la misma capa (para no encajar una dentro de otra)
export function flatFill(m, stock, free, y, { allow = () => true, check = true, score = null, near = [] } = {}) {
  const placed = [];
  const fails = new Set();
  for (let guard = 0; guard < 2000; guard++) {
    const cands = [];
    for (const r of stock.remaining()) {
      if (!allow(r)) continue;
      const profs = [0, 1, 2, 3].map((rot) => flatProfile(m, r.part, rot)).filter(Boolean);
      if (!profs.length) continue;
      cands.push({ r, profs, size: profs[0].cells.length });
    }
    cands.sort((a, b) => b.size - a.size || b.r.qty - a.r.qty);
    let done = false;
    const order = [...free].map((k) => k.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    for (const c of cands) {
      let best = null;
      for (const [x, z] of order) {
        for (let rot = 0; rot < c.profs.length; rot++) {
          const pr = c.profs[rot];
          const [ai, aj] = pr.cells[0];
          const x0 = x - ai, z0 = z - aj;
          if (fails.has(`${c.r.part}|${c.r.color}|${rot}|${x0},${z0}`)) continue;
          if (!pr.cells.every(([i, j]) => free.has(key(x0 + i, z0 + j)))) continue;
          const s = score ? score(pr, x0, z0) : 0;
          if (!best || s > best.s) best = { s, pr, rot, x0, z0 };
          if (!score) break;
        }
        if (best && !score) break;
      }
      if (!best) continue;
      const { pr, x0, z0, rot } = best;
      const M = [...pr.R, x0 * STUD + pr.offset[0], -y * PLATE + pr.offset[1], z0 * STUD + pr.offset[2]];
      const p = m.addRaw(c.r.part, c.r.color, M);
      if (crowds(m, p, [...near, ...placed]) || (check && localCheck(m, p, { margin: 12, needEdge: false }).length)) {
        undo(m, p);
        fails.add(`${c.r.part}|${c.r.color}|${rot}|${x0},${z0}`);
        done = true; // probar de nuevo con lo que queda
        break;
      }
      for (const [i, j] of pr.cells) free.delete(key(x0 + i, z0 + j));
      placed.push(p);
      done = true;
      break;
    }
    if (!done) break;
  }
  return placed;
}
