// Uniones que no son stud con stud: una barra metida en un stud hueco (por
// ejemplo, la barra inclinada de la 65578 en la 85861). Se calcula la matriz
// para que la barra salga del stud a lo largo de su eje y la pieza quede lo más
// "para arriba" posible (o hacia donde se pida), y se declara la unión.
import { applyDir } from '../../lib/ldraw.mjs';

// Barra de cada pieza en coordenadas locales: el extremo libre y la dirección
// desde ese extremo hacia el resto de la pieza.
const BARS = {
  65578: { end: [-10.0104, 19.6673, 0], dir: [Math.SQRT1_2, -Math.SQRT1_2, 0] }, // plate 1x1 redonda con barra a 45°
  32606: { end: [0, 0, 0], dir: [0, -1, 0] }, // flor de 7 pétalos con perno (abajo)
  4367: { end: [0, 0, 0], dir: [0, -1, 0] }, // la versión nueva de la misma flor
};

const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => a.map((x, i) => x - b[i]);
const scale = (a, k) => a.map((x) => x * k);

// Base ortonormal [u, v, w] con u dado y v lo más parecido posible a "pref".
function frame(u, pref) {
  let v = sub(pref, scale(u, dot(pref, u)));
  if (Math.hypot(...v) < 1e-6) v = sub([1, 0, 0], scale(u, u[0]));
  v = norm(v);
  return [u, v, cross(u, v)];
}

// Mete la barra de "part" en el stud (hueco) número studIndex de "holder".
//   depth: cuánto entra la barra (LDU, desde la punta del stud)
//   up: hacia dónde tiene que mirar la cara de arriba de la pieza (mundo LDraw: -Y es arriba)
export function barInto(m, holder, studIndex, part, color, { depth = 4, up = [0, -1, 0], note = '' } = {}) {
  const b = BARS[part];
  if (!b) throw new Error(`Sin barra definida para ${part}`);
  const s = m.studsOf(holder)[studIndex];
  if (!s) throw new Error(`La pieza ${holder.def.name} no tiene stud #${studIndex}`);
  if (s.kind !== 'open') throw new Error(`El stud #${studIndex} de ${holder.def.name} no es hueco`);
  const [u, v, w] = frame(norm(b.dir), [0, -1, 0]); // local: barra y arriba de la pieza
  const [U, V, W] = frame(norm(s.axis), norm(up)); // mundo: eje del stud y arriba pedido
  // R = [U V W] · [u v w]^T
  const R = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) R[r * 3 + c] = U[r] * u[c] + V[r] * v[c] + W[r] * w[c];
  const end = s.tip.map((x, k) => x - depth * s.axis[k]);
  const e = applyDir([...R, 0, 0, 0], ...b.end);
  const M = [...R, end[0] - e[0], end[1] - e[1], end[2] - e[2]];
  const p = m.addRaw(part, color, M, { note });
  m.attach(p, holder);
  return p;
}

// Índices de los studs de una pieza que apuntan hacia un lado (no arriba ni abajo).
export function sideStuds(m, p) {
  return m.studsOf(p).map((s, i) => [s, i]).filter(([s]) => Math.abs(s.axis[1]) < 0.5).map(([, i]) => i);
}
export function topStud(m, p) {
  return m.studsOf(p).findIndex((s) => s.axis[1] < -0.99);
}
