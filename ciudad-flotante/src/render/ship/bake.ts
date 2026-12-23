/**
 * FUSIÓN RÁPIDA DE GEOMETRÍA ESTÁTICA (ShipView).
 *
 * Junta en una sola geometría no indexada (position, normal, color) piezas colocadas con un giro en
 * y y una traslación, escribiendo cada vértice ya transformado directamente en el búfer final. Hace
 * el trabajo de `clone() + applyMatrix4() + mergeGeometries()` sin copias intermedias ni cálculos de
 * cajas por pieza: al terminar una mejora en un barco grande, rehacer los muebles de un nivel
 * costaba 20–50 ms solo en eso (ronda de QA 2), y así cuesta unas décimas de milisegundo.
 *
 * También devuelve, si se pide, el módulo dueño de cada vértice (tinte de daños de ShipView) y la
 * caja envolvente exacta, de la que sale la esfera (contiene todos los vértices: recorte correcto).
 */
import * as THREE from 'three';
import { LEVEL_H } from '../../sim/constants';
import { smoothNormals } from '../outline';

export interface BakePart {
  /** Geometría de origen (no indexada; si lo es, se desindexa). Se lee, nunca se modifica. */
  geo: THREE.BufferGeometry;
  /** Giro en y (rad) y posición de la pieza; sin ellos la geometría ya está en su sitio. */
  yaw?: number;
  x?: number;
  y?: number;
  z?: number;
  /** Módulo dueño de todos sus vértices (-1 o sin dar: ninguno), si no se dan `tags`. */
  tag?: number;
  /** Módulo dueño de cada vértice (mismo orden que la geometría). */
  tags?: Int32Array;
}

export interface Baked {
  /** null si no había ningún vértice. */
  geo: THREE.BufferGeometry | null;
  /** Etiqueta por vértice (solo con `withTags`). */
  tags: Int32Array | null;
  vertices: number;
}

function floats(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined): Float32Array | null {
  if (!a || (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || a.itemSize !== 3 || a.normalized) return null;
  return a.array instanceof Float32Array ? a.array : null;
}

/** Vértices de una pieza (0 si no tiene posiciones). */
function countOf(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position');
  if (!p) return 0;
  return g.index ? g.index.count : p.count;
}

/** Colores de una pieza tal cual (blanco si no tiene). */
function copyColors(ca: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, col: Float32Array, o3: number, cnt: number): void {
  if (!ca) {
    col.fill(1, o3, o3 + cnt * 3);
    return;
  }
  const sc = floats(ca);
  if (sc) col.set(sc.subarray(0, cnt * 3), o3);
  else
    for (let i = 0; i < cnt; i++) {
      col[o3 + i * 3] = ca.getX(i);
      col[o3 + i * 3 + 1] = ca.getY(i);
      col[o3 + i * 3 + 2] = ca.getZ(i);
    }
}

/** Módulo dueño de cada vértice de una pieza. */
function copyTags(part: BakePart, tags: Int32Array, o: number, cnt: number): void {
  if (part.tags) tags.set(part.tags.subarray(0, cnt), o);
  else if (part.tag !== undefined && part.tag >= 0) tags.fill(part.tag, o, o + cnt);
}

/**
 * Fusiona las piezas. `withTags` devuelve además la etiqueta de módulo de cada vértice (las piezas
 * sin `tag` ni `tags` quedan con -1). `withOutline` añade `outlineNormal` (normal media de cada
 * esquina de la pieza, girada como ella) para el contorno de tinta de los muebles (render/outline.ts).
 */
export function bakeParts(parts: readonly BakePart[], withTags = false, withOutline = false): Baked {
  let n = 0;
  for (const p of parts) n += countOf(p.geo);
  if (n === 0) return { geo: null, tags: withTags ? new Int32Array(0) : null, vertices: 0 };
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const tags = withTags ? new Int32Array(n).fill(-1) : null;
  const outl = withOutline ? new Float32Array(n * 3) : null;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let o = 0;
  for (const part of parts) {
    let g = part.geo;
    const cnt = countOf(g);
    if (!cnt) continue;
    const sm = outl ? smoothNormals(g) : null;
    if (g.index) g = g.toNonIndexed();
    const pa = g.getAttribute('position');
    const na = g.getAttribute('normal');
    const ca = g.getAttribute('color');
    const yaw = part.yaw ?? 0;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const tx = part.x ?? 0;
    const ty = part.y ?? 0;
    const tz = part.z ?? 0;
    const o3 = o * 3;
    const sp = floats(pa);
    const sn = na ? floats(na) : null;
    const bb = g.boundingBox;
    if (yaw === 0 && tx === 0 && ty === 0 && tz === 0 && sp && (!na || sn) && bb && !bb.isEmpty()) {
      // Pieza ya colocada (columnas de la estructura): copia directa de los búferes y su caja.
      pos.set(sp.subarray(0, cnt * 3), o3);
      if (sn) nrm.set(sn.subarray(0, cnt * 3), o3);
      else for (let i = 0; i < cnt; i++) nrm[o3 + i * 3 + 1] = 1;
      if (bb.min.x < minX) minX = bb.min.x;
      if (bb.min.y < minY) minY = bb.min.y;
      if (bb.min.z < minZ) minZ = bb.min.z;
      if (bb.max.x > maxX) maxX = bb.max.x;
      if (bb.max.y > maxY) maxY = bb.max.y;
      if (bb.max.z > maxZ) maxZ = bb.max.z;
      copyColors(ca, col, o3, cnt);
      if (tags) copyTags(part, tags, o, cnt);
      if (outl && sm) outl.set(sm.subarray(0, cnt * 3), o3);
      o += cnt;
      continue;
    }
    // Posiciones: x' = c·x + s·z + tx, z' = −s·x + c·z + tz (como Matrix4.makeRotationY(yaw).setPosition).
    for (let i = 0; i < cnt; i++) {
      const i3 = i * 3;
      const x = sp ? sp[i3]! : pa.getX(i);
      const y = sp ? sp[i3 + 1]! : pa.getY(i);
      const z = sp ? sp[i3 + 2]! : pa.getZ(i);
      const X = c * x + s * z + tx;
      const Y = y + ty;
      const Z = -s * x + c * z + tz;
      const j = o3 + i3;
      pos[j] = X;
      pos[j + 1] = Y;
      pos[j + 2] = Z;
      if (X < minX) minX = X;
      if (X > maxX) maxX = X;
      if (Y < minY) minY = Y;
      if (Y > maxY) maxY = Y;
      if (Z < minZ) minZ = Z;
      if (Z > maxZ) maxZ = Z;
    }
    // Normales: solo el giro (una rotación conserva su longitud).
    if (na) {
      for (let i = 0; i < cnt; i++) {
        const i3 = i * 3;
        const x = sn ? sn[i3]! : na.getX(i);
        const y = sn ? sn[i3 + 1]! : na.getY(i);
        const z = sn ? sn[i3 + 2]! : na.getZ(i);
        const j = o3 + i3;
        nrm[j] = c * x + s * z;
        nrm[j + 1] = y;
        nrm[j + 2] = -s * x + c * z;
      }
    } else for (let i = 0; i < cnt; i++) nrm[o3 + i * 3 + 1] = 1;
    if (outl && sm) {
      for (let i = 0; i < cnt; i++) {
        const i3 = i * 3;
        const x = sm[i3]!;
        const z = sm[i3 + 2]!;
        outl[o3 + i3] = c * x + s * z;
        outl[o3 + i3 + 1] = sm[i3 + 1]!;
        outl[o3 + i3 + 2] = -s * x + c * z;
      }
    }
    copyColors(ca, col, o3, cnt);
    if (tags) copyTags(part, tags, o, cnt);
    o += cnt;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (outl) geo.setAttribute('outlineNormal', new THREE.BufferAttribute(outl, 3));
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ));
  geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
  return { geo, tags, vertices: n };
}

/** Altura de cada planta (m): las caras que arrancan de un múltiplo están "en el suelo". */
const FLOOR_STEP = LEVEL_H;

/**
 * SOMBREADO DE PIE: las caras verticales que arrancan del suelo de una planta (paredes, postes de
 * barandilla, el palo...) se oscurecen un poco hacia abajo (`k` en el pie, nada arriba), como la
 * oclusión del suelo en los juegos de dibujos: asienta las paredes y quita el aspecto plano. Se
 * hace una vez al hornear, sobre el color por vértice (geometría no indexada). Devuelve cuántos
 * vértices se han oscurecido.
 */
export function groundShade(geo: THREE.BufferGeometry, k = 0.84): number {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const col = geo.getAttribute('color');
  if (!pos || !nor || !col || geo.index) return 0;
  let n = 0;
  for (let t = 0; t + 2 < pos.count; t += 3) {
    const ny = (nor.getY(t) + nor.getY(t + 1) + nor.getY(t + 2)) / 3;
    if (Math.abs(ny) > 0.5) continue;
    const y0 = pos.getY(t);
    const y1 = pos.getY(t + 1);
    const y2 = pos.getY(t + 2);
    const lo = Math.min(y0, y1, y2);
    const hi = Math.max(y0, y1, y2);
    // escalones y zócalos bajos, no
    if (hi - lo < 0.25) continue;
    if (Math.abs(lo - Math.round(lo / FLOOR_STEP) * FLOOR_STEP) > 0.03) continue;
    for (let v = t; v < t + 3; v++) {
      if (pos.getY(v) - lo > 0.02) continue;
      col.setXYZ(v, col.getX(v) * k, col.getY(v) * k, col.getZ(v) * k);
      n++;
    }
  }
  if (n) col.needsUpdate = true;
  return n;
}
