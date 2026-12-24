/**
 * NORMALES LISAS POR ÁNGULO DE ARISTA (dirección de arte "juguete pulido").
 *
 * Los modelos de Blender se exportan sin normales (pesan menos) y aquí se recalculan: cada esquina
 * recibe la media, pesada por ángulo y área, de las caras que comparten su posición y forman con la
 * suya menos de un ángulo límite. Lo redondo queda liso, las aristas vivas siguen vivas y, como las
 * caras grandes pesan mucho más, un bisel junto a una tabla no le roba la normal a la tabla (es lo
 * que Blender llama "weighted normals"): la cara queda plana y el bisel coge la luz.
 *
 * Coste lineal: una tabla por posición cuantizada y, dentro de cada posición, solo las pocas caras
 * que se tocan ahí.
 */
import * as THREE from 'three';

/**
 * Ángulo límite por defecto (grados). Algo más de 45: alisa los cilindros de 8 lados y los
 * chaflanes de un solo corte; los hexágonos (60) y las cajas (90) conservan sus aristas.
 */
export const CREASE_DEG = 48;

/**
 * MATE POR VÉRTICE: una normal que mide la mitad marca un vértice de tela (edredones, cojines,
 * lonas), sin brillo de barniz. Así viaja por toda la fusión de geometría sin otro atributo: el
 * sombreado (render/toon.ts) mira la longitud y la dirección no cambia.
 */
export const MATTE_NORMAL = 0.5;

/** Rejilla de la tabla de posiciones: 2^17 pasos por eje (3 ejes = 51 bits, exacto en un double). */
const GRID = 131071;
/** Paso mínimo de la rejilla (m): por debajo de una décima de milímetro dos vértices son el mismo. */
const MIN_STEP = 1e-4;

/**
 * Normales lisas (3 floats por vértice) de una geometría NO indexada dada por sus posiciones.
 * `creaseDeg` = 0 las deja planas.
 */
export function creaseNormals(pos: ArrayLike<number>, creaseDeg: number = CREASE_DEG): Float32Array {
  const n = Math.floor(pos.length / 9) * 3;
  const out = new Float32Array(pos.length);
  if (n === 0) return out;
  // 1) normal de cada cara y área (doble)
  const faces = n / 3;
  const fn = new Float32Array(faces * 3);
  const weight = new Float32Array(n);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let ext = 0;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3]!;
    const y = pos[i * 3 + 1]!;
    const z = pos[i * 3 + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
  }
  for (let i = 0; i < n; i++) ext = Math.max(ext, pos[i * 3]! - minX, pos[i * 3 + 1]! - minY, pos[i * 3 + 2]! - minZ);
  for (let f = 0; f < faces; f++) {
    const o = f * 9;
    const ux = pos[o + 3]! - pos[o]!;
    const uy = pos[o + 4]! - pos[o + 1]!;
    const uz = pos[o + 5]! - pos[o + 2]!;
    const vx = pos[o + 6]! - pos[o]!;
    const vy = pos[o + 7]! - pos[o + 1]!;
    const vz = pos[o + 8]! - pos[o + 2]!;
    const wx = vx - ux;
    const wy = vy - uy;
    const wz = vz - uz;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const a2 = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (a2 < 1e-14) continue; // cara degenerada: no pesa
    fn[f * 3] = nx / a2;
    fn[f * 3 + 1] = ny / a2;
    fn[f * 3 + 2] = nz / a2;
    const u = Math.sqrt(ux * ux + uy * uy + uz * uz);
    const v = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const w = Math.sqrt(wx * wx + wy * wy + wz * wz);
    const ang = (d: number, l: number): number => Math.acos(Math.max(-1, Math.min(1, d / l)));
    const a0 = ang(ux * vx + uy * vy + uz * vz, u * v);
    const a1 = ang(-(ux * wx + uy * wy + uz * wz), u * w);
    weight[f * 3] = a0 * a2;
    weight[f * 3 + 1] = a1 * a2;
    weight[f * 3 + 2] = Math.max(0, Math.PI - a0 - a1) * a2;
  }
  const flat = (i: number): void => {
    const f = Math.floor(i / 3) * 3;
    out[i * 3] = fn[f]!;
    out[i * 3 + 1] = fn[f + 1]!;
    out[i * 3 + 2] = fn[f + 2]!;
  };
  if (creaseDeg <= 0) {
    for (let i = 0; i < n; i++) flat(i);
    return out;
  }
  // 2) lista de esquinas por posición (encadenadas: sin arreglos por vértice)
  const step = Math.max(MIN_STEP, ext / GRID);
  const head = new Map<number, number>();
  const next = new Int32Array(n);
  const slot = new Int32Array(n);
  const heads: number[] = [];
  for (let i = 0; i < n; i++) {
    const qx = Math.round((pos[i * 3]! - minX) / step);
    const qy = Math.round((pos[i * 3 + 1]! - minY) / step);
    const qz = Math.round((pos[i * 3 + 2]! - minZ) / step);
    const key = (qx * 131072 + qy) * 131072 + qz;
    let s = head.get(key);
    if (s === undefined) {
      s = heads.length;
      heads.push(-1);
      head.set(key, s);
    }
    slot[i] = s;
    next[i] = heads[s]!;
    heads[s] = i;
  }
  // 3) media de las caras compatibles
  const cos = Math.cos((creaseDeg * Math.PI) / 180) - 1e-6;
  for (let i = 0; i < n; i++) {
    const f = Math.floor(i / 3) * 3;
    const ax = fn[f]!;
    const ay = fn[f + 1]!;
    const az = fn[f + 2]!;
    let x = 0;
    let y = 0;
    let z = 0;
    for (let j = heads[slot[i]!]!; j >= 0; j = next[j]!) {
      const g = Math.floor(j / 3) * 3;
      const bx = fn[g]!;
      const by = fn[g + 1]!;
      const bz = fn[g + 2]!;
      if (ax * bx + ay * by + az * bz < cos) continue;
      const w = weight[j]!;
      x += bx * w;
      y += by * w;
      z += bz * w;
    }
    const l = Math.sqrt(x * x + y * y + z * z);
    if (l < 1e-14) {
      flat(i);
      continue;
    }
    out[i * 3] = x / l;
    out[i * 3 + 1] = y / l;
    out[i * 3 + 2] = z / l;
  }
  return out;
}

/** Pone normales lisas por ángulo de arista a una geometría NO indexada (la modifica y la devuelve). */
export function smoothByCrease(geo: THREE.BufferGeometry, creaseDeg: number = CREASE_DEG): THREE.BufferGeometry {
  const p = geo.getAttribute('position');
  if (!p || geo.index) return geo;
  let arr: ArrayLike<number>;
  if (p instanceof THREE.BufferAttribute && p.itemSize === 3 && !p.normalized && p.array instanceof Float32Array) arr = p.array;
  else {
    const a = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      a[i * 3] = p.getX(i);
      a[i * 3 + 1] = p.getY(i);
      a[i * 3 + 2] = p.getZ(i);
    }
    arr = a;
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(creaseNormals(arr, creaseDeg), 3));
  return geo;
}

/**
 * LADOS DE LO REDONDO: cuántos lados necesita un círculo de radio `r` (m) para que su silueta no se
 * vea poligonal de cerca (la cuerda se separa del arco menos de ~3 mm), entre lo pedido y un tope.
 * De 3 a 5 lados se respeta: son cabos finos y postes cuadrados hechos a propósito.
 */
export function roundSides(r: number, asked: number, max = 28): number {
  if (asked <= 5) return asked;
  const rr = Math.abs(r);
  if (rr < 1e-4) return asked;
  const c = 1 - SAGITTA / rr;
  const need = c <= 0.75 ? 8 : Math.ceil(Math.PI / Math.acos(c));
  const even = need + (need % 2);
  return Math.max(asked, Math.min(max, even));
}
const SAGITTA = 0.003;

/** Lados del tubo de un anillo de radio de tubo `r` (los anillos finos y repetidos, pocos). */
export function tubeSides(r: number, asked: number): number {
  if (asked < 4) return asked;
  const need = r < 0.012 ? 5 : r < 0.07 ? 6 : r < 0.12 ? 8 : 12;
  return Math.max(asked, need);
}
