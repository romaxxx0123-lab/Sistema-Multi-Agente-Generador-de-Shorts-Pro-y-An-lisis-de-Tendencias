/**
 * Constructor de geometría "de juguete" con colores por vértice.
 *
 * Toda la geometría estática del barco (casco, estructura y props) se genera con este
 * constructor: triángulos no indexados con normal y color por vértice, de modo que un único
 * material (`vertexColors`) sirve para casi todo y las mallas se fusionan por material y nivel con
 * muy pocas llamadas de dibujo.
 *
 * NORMALES: lo plano (cajas, prismas, triángulos sueltos) lleva la normal de su cara; lo redondo
 * (cilindros, conos, anillos, esferas, tornos) lleva la normal exacta de la superficie, así que se
 * ve liso, y tantos lados como pida su radio (`roundSides`). Con `bevel` > 0 las cajas y los
 * cilindros llevan además las aristas redondeadas, que cogen la luz.
 *
 * Convenciones: coordenadas locales del barco (x proa, y arriba, z manga). Las caras se emiten
 * en sentido antihorario vistas desde fuera (normal = (b-a)×(c-a)).
 */
import * as THREE from 'three';
import { MATTE_NORMAL, roundSides, tubeSides } from '../smooth';

export type ColorLike = THREE.ColorRepresentation;

const colorCache = new Map<string, THREE.Color>();

/** Color (espacio lineal) cacheado a partir de '#rrggbb', número o Color. */
export function col(c: ColorLike): THREE.Color {
  if (c instanceof THREE.Color) return c;
  const key = String(c);
  let v = colorCache.get(key);
  if (!v) {
    v = new THREE.Color(c);
    colorCache.set(key, v);
  }
  return v;
}

/** Variantes cacheadas por color base (identidad del Color de `col`) y factor. */
const shadeCache = new WeakMap<THREE.Color, Map<number, THREE.Color>>();
const mixCache = new WeakMap<THREE.Color, WeakMap<THREE.Color, Map<number, THREE.Color>>>();

/** Variante más clara (f > 1) u oscura (f < 1) de un color, cacheada. */
export function shade(c: ColorLike, f: number): THREE.Color {
  const base = col(c);
  let byF = shadeCache.get(base);
  if (!byF) shadeCache.set(base, (byF = new Map()));
  const k = Math.round(f * 1000);
  let v = byF.get(k);
  if (!v) {
    v = base.clone().multiplyScalar(f);
    byF.set(k, v);
  }
  return v;
}

/** Mezcla de dos colores (t = 0 → a, 1 → b), cacheada. */
export function mix(a: ColorLike, b: ColorLike, t: number): THREE.Color {
  const ca = col(a);
  const cb = col(b);
  let byB = mixCache.get(ca);
  if (!byB) mixCache.set(ca, (byB = new WeakMap()));
  let byT = byB.get(cb);
  if (!byT) byB.set(cb, (byT = new Map()));
  const k = Math.round(t * 1000);
  let v = byT.get(k);
  if (!v) {
    v = ca.clone().lerp(cb, t);
    byT.set(k, v);
  }
  return v;
}

/** Hash determinista 0..1 (variaciones de color y colocación sin Math.random). */
export function hash01(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) {
    h ^= Math.floor(v * 1000) | 0;
    h = Math.imul(h, 16777619);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h ^= h >>> 13;
  return ((h >>> 0) % 100000) / 100000;
}

/** Colores por cara de una caja. */
export interface FaceColors {
  px?: ColorLike;
  nx?: ColorLike;
  py?: ColorLike;
  ny?: ColorLike;
  pz?: ColorLike;
  nz?: ColorLike;
  /** Color de las caras no especificadas. */
  all: ColorLike;
}

export interface CylinderOpts {
  capTop?: boolean;
  capBottom?: boolean;
  /** Color de las tapas (por defecto el del lateral). */
  capColor?: ColorLike;
  /** Giro inicial de los segmentos (radianes). */
  phase?: number;
  /** Lados exactamente los pedidos y caras planas (tuercas hexagonales, postes tallados). */
  faceted?: boolean;
  /** Bisel de los cantos (m) en vez del `bevel` del constructor (0 = canto vivo). */
  bevel?: number;
}

export interface LatheOpts {
  /** Giro inicial de los segmentos (radianes). */
  phase?: number;
  /** Ángulo (grados) entre tramos del perfil a partir del cual queda canto vivo (por defecto 40). */
  crease?: number;
  /** Lados exactamente los pedidos (sin subirlos según el radio). */
  exact?: boolean;
}

/** Caras de una caja que no se emiten. */
export interface FaceSkip {
  py?: boolean;
  ny?: boolean;
  px?: boolean;
  nx?: boolean;
  pz?: boolean;
  nz?: boolean;
}

type FaceKey = keyof Omit<FaceColors, 'all'>;

/* ---- Topología de una caja biselada (esquina = bits x | y·2 | z·4) ---- */

/** Las seis caras con sus esquinas en orden antihorario vistas desde fuera. */
const BOX_FACES: readonly { key: FaceKey; c: readonly [number, number, number, number] }[] = [
  { key: 'px', c: [5, 1, 3, 7] },
  { key: 'nx', c: [0, 4, 6, 2] },
  { key: 'py', c: [6, 7, 3, 2] },
  { key: 'ny', c: [0, 1, 5, 4] },
  { key: 'pz', c: [4, 5, 7, 6] },
  { key: 'nz', c: [1, 0, 2, 3] },
];
/** Aristas: [cara f, posición i en f, cara g, posición de la misma esquina en g, y la de la siguiente]. */
const BOX_EDGES: readonly (readonly [number, number, number, number, number])[] = (() => {
  const out: [number, number, number, number, number][] = [];
  for (let f = 0; f < 6; f++)
    for (let i = 0; i < 4; i++) {
      const a = BOX_FACES[f]!.c[i]!;
      const b = BOX_FACES[f]!.c[(i + 1) % 4]!;
      for (let g = f + 1; g < 6; g++) {
        const ga = BOX_FACES[g]!.c.indexOf(a);
        const gb = BOX_FACES[g]!.c.indexOf(b);
        if (ga >= 0 && gb >= 0) out.push([f, i, g, ga, gb]);
      }
    }
  return out;
})();
/** Esquinas: las tres caras (y la posición de la esquina en cada una) en orden antihorario. */
const BOX_CORNERS: readonly (readonly [number, number, number, number, number, number])[] = (() => {
  const N = { px: [1, 0, 0], nx: [-1, 0, 0], py: [0, 1, 0], ny: [0, -1, 0], pz: [0, 0, 1], nz: [0, 0, -1] } as const;
  const out: [number, number, number, number, number, number][] = [];
  for (let c = 0; c < 8; c++) {
    const fs = [0, 1, 2, 3, 4, 5].filter((f) => BOX_FACES[f]!.c.includes(c));
    const [a, b, d] = fs.map((f) => N[BOX_FACES[f]!.key]);
    // producto mixto de las tres normales: positivo = antihorario visto desde fuera
    const det = a![0] * (b![1] * d![2] - b![2] * d![1]) - a![1] * (b![0] * d![2] - b![2] * d![0]) + a![2] * (b![0] * d![1] - b![1] * d![0]);
    const [f, g, h] = det > 0 ? [fs[0]!, fs[1]!, fs[2]!] : [fs[0]!, fs[2]!, fs[1]!];
    out.push([f, BOX_FACES[f]!.c.indexOf(c), g, BOX_FACES[g]!.c.indexOf(c), h, BOX_FACES[h]!.c.indexOf(c)]);
  }
  return out;
})();
/** Esquinas (8 × xyz), vértices metidos hacia dentro (6 caras × 4 × xyz) y normales de cara (6 × xyz). */
const _hex = new Float64Array(24);
const _inset = new Float64Array(72);
const _fnrm = new Float64Array(18);
/** Bisel más pequeño que merece la pena (m): por debajo, canto vivo. */
const MIN_BEVEL = 0.0025;

function faceColors(color: ColorLike | FaceColors): FaceColors {
  return typeof color === 'object' && color !== null && 'all' in color ? color : { all: color as ColorLike };
}

/** Floats iniciales de cada búfer (crecen al doble cuando hace falta). */
const INITIAL_FLOATS = 576;

const _m = new THREE.Matrix4();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _ab = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const WHITE = new THREE.Color(1, 1, 1);

export class GeoBuilder {
  /**
   * Búferes tipados que crecen por duplicación (posición, normal y color por vértice). Escribir
   * directamente en Float32Array es varias veces más rápido que `Array.push` y `build()` los
   * entrega a three.js sin conversión: la reconstrucción del barco depende de ello.
   */
  private pos = new Float32Array(INITIAL_FLOATS);
  private nrm = new Float32Array(INITIAL_FLOATS);
  private clr = new Float32Array(INITIAL_FLOATS);
  /** Número de floats escritos en cada búfer (3 por vértice). */
  private n = 0;
  private mat = new THREE.Matrix4();
  private stack: THREE.Matrix4[] = [];
  private flip = false;
  /** Matriz de las normales de la pieza redonda en curso (ver `beginSmooth`). */
  private cof = new Float64Array(9);
  /** Multiplicador de brillo aplicado a todos los colores (módulos dañados más oscuros). */
  tint = 1;
  /**
   * Bisel (m) de las cajas (`box`, `boxC`, `boxB`, `frustum`) y de los cantos de los cilindros con
   * tapas. 0 = canto vivo. En piezas pequeñas se reduce solo; las cajas con `skip` no lo llevan.
   * Cuesta 44 triángulos por caja en vez de 12: para muebles y objetos, no para la estructura.
   */
  bevel = 0;
  /**
   * Etiqueta por vértice (id del módulo dueño, -1 = ninguno) si se activó con `trackTags()`:
   * ShipView la usa para oscurecer los módulos dañados cambiando solo los colores, sin rehacer
   * ni volver a fusionar la geometría.
   */
  tag = -1;
  private tagBuf: Int32Array | null = null;

  /** Empieza a guardar la etiqueta `tag` de cada vértice (ver `tags()`). */
  trackTags(): this {
    if (!this.tagBuf) this.tagBuf = new Int32Array(this.pos.length / 3).fill(-1);
    return this;
  }

  /** Etiquetas por vértice (vacío si no se activaron). */
  tags(): Int32Array {
    return this.tagBuf ? this.tagBuf.slice(0, this.n / 3) : new Int32Array(0);
  }

  get vertexCount(): number {
    return this.n / 3;
  }

  get triangleCount(): number {
    return this.n / 9;
  }

  isEmpty(): boolean {
    return this.n === 0;
  }

  /** Garantiza sitio para `floats` floats más en cada búfer. */
  private reserve(floats: number): void {
    const need = this.n + floats;
    if (need <= this.pos.length) return;
    let cap = this.pos.length * 2;
    while (cap < need) cap *= 2;
    const grow = (a: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> => {
      const b = new Float32Array(cap);
      b.set(a.subarray(0, this.n));
      return b;
    };
    this.pos = grow(this.pos);
    this.nrm = grow(this.nrm);
    this.clr = grow(this.clr);
    if (this.tagBuf) {
      const t = new Int32Array(cap / 3).fill(-1);
      t.set(this.tagBuf.subarray(0, this.n / 3));
      this.tagBuf = t;
    }
  }

  /* ---------------- Transformaciones ---------------- */

  push(): this {
    this.stack.push(this.mat.clone());
    return this;
  }

  pop(): this {
    const m = this.stack.pop();
    if (m) this.mat.copy(m);
    this.updateFlip();
    return this;
  }

  identity(): this {
    this.mat.identity();
    this.flip = false;
    return this;
  }

  translate(x: number, y: number, z: number): this {
    this.mat.multiply(_m.makeTranslation(x, y, z));
    return this;
  }

  rotateX(a: number): this {
    this.mat.multiply(_m.makeRotationX(a));
    return this;
  }

  rotateY(a: number): this {
    this.mat.multiply(_m.makeRotationY(a));
    return this;
  }

  rotateZ(a: number): this {
    this.mat.multiply(_m.makeRotationZ(a));
    return this;
  }

  scale(x: number, y: number, z: number): this {
    this.mat.multiply(_m.makeScale(x, y, z));
    this.updateFlip();
    return this;
  }

  apply(m: THREE.Matrix4): this {
    this.mat.multiply(m);
    this.updateFlip();
    return this;
  }

  private updateFlip(): void {
    this.flip = this.mat.determinant() < 0;
  }

  /* ---------------- Primitivas básicas ---------------- */

  /** Triángulo en coordenadas locales (antihorario visto desde fuera). */
  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, color: ColorLike): void {
    // Transformación afín en línea (la matriz del constructor nunca tiene perspectiva).
    const e = this.mat.elements;
    const x0 = e[0]! * ax + e[4]! * ay + e[8]! * az + e[12]!;
    const y0 = e[1]! * ax + e[5]! * ay + e[9]! * az + e[13]!;
    const z0 = e[2]! * ax + e[6]! * ay + e[10]! * az + e[14]!;
    const x1 = e[0]! * bx + e[4]! * by + e[8]! * bz + e[12]!;
    const y1 = e[1]! * bx + e[5]! * by + e[9]! * bz + e[13]!;
    const z1 = e[2]! * bx + e[6]! * by + e[10]! * bz + e[14]!;
    const x2 = e[0]! * cx + e[4]! * cy + e[8]! * cz + e[12]!;
    const y2 = e[1]! * cx + e[5]! * cy + e[9]! * cz + e[13]!;
    const z2 = e[2]! * cx + e[6]! * cy + e[10]! * cz + e[14]!;
    if (this.flip) this.emit(x0, y0, z0, x2, y2, z2, x1, y1, z1, color);
    else this.emit(x0, y0, z0, x1, y1, z1, x2, y2, z2, color);
  }

  /** Emite un triángulo ya transformado. */
  private emit(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, color: ColorLike): void {
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len < 1e-12) return; // triángulo degenerado
    nx /= len;
    ny /= len;
    nz /= len;
    const k = col(color);
    const t = this.tint;
    const r = k.r * t;
    const g = k.g * t;
    const bl = k.b * t;
    this.reserve(9);
    const i = this.n;
    const P = this.pos;
    const N = this.nrm;
    const C = this.clr;
    P[i] = ax;
    P[i + 1] = ay;
    P[i + 2] = az;
    P[i + 3] = bx;
    P[i + 4] = by;
    P[i + 5] = bz;
    P[i + 6] = cx;
    P[i + 7] = cy;
    P[i + 8] = cz;
    for (let k2 = 0; k2 < 9; k2 += 3) {
      N[i + k2] = nx;
      N[i + k2 + 1] = ny;
      N[i + k2 + 2] = nz;
      C[i + k2] = r;
      C[i + k2 + 1] = g;
      C[i + k2 + 2] = bl;
    }
    if (this.tagBuf) {
      const v = i / 3;
      this.tagBuf[v] = this.tag;
      this.tagBuf[v + 1] = this.tag;
      this.tagBuf[v + 2] = this.tag;
    }
    this.n = i + 9;
  }

  /**
   * Prepara la matriz de las normales (inversa traspuesta de la actual, por cofactores: vale con
   * escalas distintas por eje y con espejo). Se llama una vez al empezar cada pieza redonda.
   */
  private beginSmooth(): void {
    const e = this.mat.elements;
    const c = this.cof;
    c[0] = e[5]! * e[10]! - e[6]! * e[9]!;
    c[1] = e[6]! * e[8]! - e[4]! * e[10]!;
    c[2] = e[4]! * e[9]! - e[5]! * e[8]!;
    c[3] = e[2]! * e[9]! - e[1]! * e[10]!;
    c[4] = e[0]! * e[10]! - e[2]! * e[8]!;
    c[5] = e[1]! * e[8]! - e[0]! * e[9]!;
    c[6] = e[1]! * e[6]! - e[2]! * e[5]!;
    c[7] = e[2]! * e[4]! - e[0]! * e[6]!;
    c[8] = e[0]! * e[5]! - e[1]! * e[4]!;
    if (this.flip) for (let i = 0; i < 9; i++) c[i] = -c[i]!;
  }

  /** Escribe en el vértice `o` (índice de float) la normal local dada, ya transformada. */
  private putNormal(o: number, nx: number, ny: number, nz: number, k = 1): void {
    const c = this.cof;
    const x = c[0]! * nx + c[3]! * ny + c[6]! * nz;
    const y = c[1]! * nx + c[4]! * ny + c[7]! * nz;
    const z = c[2]! * nx + c[5]! * ny + c[8]! * nz;
    const l = Math.sqrt(x * x + y * y + z * z) / k;
    if (l < 1e-20) return; // se queda la de la cara
    this.nrm[o] = x / l;
    this.nrm[o + 1] = y / l;
    this.nrm[o + 2] = z / l;
  }

  /** Triángulo con una normal local por vértice; hay que llamar antes a `beginSmooth()`. */
  private triN(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number,
    anx: number, any: number, anz: number, bnx: number, bny: number, bnz: number, cnx: number, cny: number, cnz: number,
    color: ColorLike,
  ): void {
    const o = this.n;
    this.tri(ax, ay, az, bx, by, bz, cx, cy, cz, color);
    if (this.n === o) return; // degenerado
    this.putNormal(o, anx, any, anz);
    this.putNormal(this.flip ? o + 6 : o + 3, bnx, bny, bnz);
    this.putNormal(this.flip ? o + 3 : o + 6, cnx, cny, cnz);
  }

  /**
   * Triángulo liso: una normal (local, no hace falta que mida 1) por vértice. Para superficies
   * curvas hechas a mano (velas, telas, casco): misma posición y misma normal = sin arista.
   */
  triSmooth(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, na: THREE.Vector3, nb: THREE.Vector3, nc: THREE.Vector3, color: ColorLike): void {
    this.beginSmooth();
    this.triN(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, na.x, na.y, na.z, nb.x, nb.y, nb.z, nc.x, nc.y, nc.z, color);
  }

  triV(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: ColorLike): void {
    this.tri(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, color);
  }

  /** Cuadrilátero a-b-c-d (antihorario visto desde fuera). */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, color: ColorLike): void {
    this.tri(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, color);
    this.tri(a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z, color);
  }

  /** Cuadrilátero a partir de 12 números. */
  quadN(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    color: ColorLike,
  ): void {
    this.tri(ax, ay, az, bx, by, bz, cx, cy, cz, color);
    this.tri(ax, ay, az, cx, cy, cz, dx, dy, dz, color);
  }

  /** Caja por esquinas mínima y máxima. `color` puede ser un color o colores por cara. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: ColorLike | FaceColors, skip?: FaceSkip): void {
    const fc = faceColors(color);
    if (this.bevel > 0 && !skip) {
      const b = this.bevelFor(Math.min(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)));
      if (b > 0) {
        for (let k = 0; k < 8; k++) {
          _hex[k * 3] = k & 1 ? x1 : x0;
          _hex[k * 3 + 1] = k & 2 ? y1 : y0;
          _hex[k * 3 + 2] = k & 4 ? z1 : z0;
        }
        this.beveledHex(b, fc);
        return;
      }
    }
    const c = (k: FaceKey): ColorLike => fc[k] ?? fc.all;
    if (!skip?.px) this.quadN(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, c('px'));
    if (!skip?.nx) this.quadN(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, c('nx'));
    if (!skip?.py) this.quadN(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, c('py'));
    if (!skip?.ny) this.quadN(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, c('ny'));
    if (!skip?.pz) this.quadN(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, c('pz'));
    if (!skip?.nz) this.quadN(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, c('nz'));
  }

  /** Bisel que admite una pieza cuya medida menor es `size` (0 = canto vivo). */
  private bevelFor(size: number, wanted = this.bevel): number {
    const b = Math.min(wanted, size * 0.32);
    return b < MIN_BEVEL ? 0 : b;
  }

  /**
   * Hexaedro (esquinas en `_hex`) con aristas y esquinas redondeadas: cada cara se encoge `b` dentro
   * de su plano y conserva su normal; los biseles unen caras vecinas con la normal (y el color) de
   * cada una en su lado, de modo que la luz pasa de una a otra sin escalón.
   */
  private beveledHex(b: number, fc: FaceColors): void {
    this.beginSmooth();
    for (let f = 0; f < 6; f++) {
      const q = BOX_FACES[f]!.c;
      // normal: producto de las diagonales
      const d = (i: number, j: number, k: number): number => _hex[q[j]! * 3 + k]! - _hex[q[i]! * 3 + k]!;
      const nx = d(0, 2, 1) * d(1, 3, 2) - d(0, 2, 2) * d(1, 3, 1);
      const ny = d(0, 2, 2) * d(1, 3, 0) - d(0, 2, 0) * d(1, 3, 2);
      const nz = d(0, 2, 0) * d(1, 3, 1) - d(0, 2, 1) * d(1, 3, 0);
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      _fnrm[f * 3] = nx / nl;
      _fnrm[f * 3 + 1] = ny / nl;
      _fnrm[f * 3 + 2] = nz / nl;
      for (let i = 0; i < 4; i++) {
        const p = q[i]! * 3;
        const u = q[(i + 1) % 4]! * 3;
        const v = q[(i + 3) % 4]! * 3;
        const ul = Math.hypot(_hex[u]! - _hex[p]!, _hex[u + 1]! - _hex[p + 1]!, _hex[u + 2]! - _hex[p + 2]!) || 1;
        const vl = Math.hypot(_hex[v]! - _hex[p]!, _hex[v + 1]! - _hex[p + 1]!, _hex[v + 2]! - _hex[p + 2]!) || 1;
        for (let k = 0; k < 3; k++) _inset[(f * 4 + i) * 3 + k] = _hex[p + k]! + ((_hex[u + k]! - _hex[p + k]!) * b) / ul + ((_hex[v + k]! - _hex[p + k]!) * b) / vl;
      }
    }
    for (let f = 0; f < 6; f++) {
      const c = fc[BOX_FACES[f]!.key] ?? fc.all;
      const o = f * 4;
      this.hexTri(o, o + 1, o + 2, c, c, c);
      this.hexTri(o, o + 2, o + 3, c, c, c);
    }
    for (const [f, i, g, ga, gb] of BOX_EDGES) {
      const cf = fc[BOX_FACES[f]!.key] ?? fc.all;
      const cg = fc[BOX_FACES[g]!.key] ?? fc.all;
      const a = f * 4 + i;
      const bb = f * 4 + ((i + 1) % 4);
      this.hexTri(bb, a, g * 4 + ga, cf, cf, cg);
      this.hexTri(bb, g * 4 + ga, g * 4 + gb, cf, cg, cg);
    }
    for (const [f, i, g, j, h, k] of BOX_CORNERS) this.hexTri(f * 4 + i, g * 4 + j, h * 4 + k, fc[BOX_FACES[f]!.key] ?? fc.all, fc[BOX_FACES[g]!.key] ?? fc.all, fc[BOX_FACES[h]!.key] ?? fc.all);
  }

  /** Triángulo entre vértices de `_inset` (cara·4 + posición), con la normal y el color de su cara. */
  private hexTri(a: number, b: number, c: number, ca: ColorLike, cb: ColorLike, cc: ColorLike): void {
    const P = _inset;
    const N = _fnrm;
    const fa = (a >> 2) * 3;
    const fb = (b >> 2) * 3;
    const fcc = (c >> 2) * 3;
    const o = this.n;
    this.triN(
      P[a * 3]!, P[a * 3 + 1]!, P[a * 3 + 2]!, P[b * 3]!, P[b * 3 + 1]!, P[b * 3 + 2]!, P[c * 3]!, P[c * 3 + 1]!, P[c * 3 + 2]!,
      N[fa]!, N[fa + 1]!, N[fa + 2]!, N[fb]!, N[fb + 1]!, N[fb + 2]!, N[fcc]!, N[fcc + 1]!, N[fcc + 2]!,
      ca,
    );
    if (this.n === o || (ca === cb && ca === cc)) return;
    this.putColor(this.flip ? o + 6 : o + 3, cb);
    this.putColor(this.flip ? o + 3 : o + 6, cc);
  }

  private putColor(o: number, color: ColorLike): void {
    const k = col(color);
    this.clr[o] = k.r * this.tint;
    this.clr[o + 1] = k.g * this.tint;
    this.clr[o + 2] = k.b * this.tint;
  }

  /** Caja centrada en (cx, cy, cz) con tamaños (sx, sy, sz). */
  boxC(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: ColorLike | FaceColors): void {
    this.box(cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2, color);
  }

  /** Caja apoyada: centrada en x/z, desde y0 hasta y0 + sy. */
  boxB(cx: number, y0: number, cz: number, sx: number, sy: number, sz: number, color: ColorLike | FaceColors): void {
    this.box(cx - sx / 2, y0, cz - sz / 2, cx + sx / 2, y0 + sy, cz + sz / 2, color);
  }

  /**
   * Tronco de pirámide: base (bw × bd) en y0 y tapa (tw × td) en y0 + h, centrados en (cx, cz)
   * (la tapa puede desplazarse con `dz`/`dx`).
   */
  frustum(cx: number, y0: number, cz: number, bw: number, bd: number, tw: number, td: number, h: number, color: ColorLike | FaceColors, dx = 0, dz = 0): void {
    const fc = faceColors(color);
    const c = (k: FaceKey): ColorLike => fc[k] ?? fc.all;
    const y1 = y0 + h;
    if (this.bevel > 0 && h > 0) {
      const bv = this.bevelFor(Math.min(bw, bd, tw, td, h));
      if (bv > 0) {
        for (let k = 0; k < 8; k++) {
          const top = (k & 2) !== 0;
          _hex[k * 3] = cx + (top ? dx : 0) + (k & 1 ? 0.5 : -0.5) * (top ? tw : bw);
          _hex[k * 3 + 1] = top ? y1 : y0;
          _hex[k * 3 + 2] = cz + (top ? dz : 0) + (k & 4 ? 0.5 : -0.5) * (top ? td : bd);
        }
        this.beveledHex(bv, fc);
        return;
      }
    }
    const b = [
      [cx - bw / 2, cz - bd / 2],
      [cx + bw / 2, cz - bd / 2],
      [cx + bw / 2, cz + bd / 2],
      [cx - bw / 2, cz + bd / 2],
    ];
    const t = [
      [cx + dx - tw / 2, cz + dz - td / 2],
      [cx + dx + tw / 2, cz + dz - td / 2],
      [cx + dx + tw / 2, cz + dz + td / 2],
      [cx + dx - tw / 2, cz + dz + td / 2],
    ];
    // -z
    this.quadN(b[1]![0]!, y0, b[1]![1]!, b[0]![0]!, y0, b[0]![1]!, t[0]![0]!, y1, t[0]![1]!, t[1]![0]!, y1, t[1]![1]!, c('nz'));
    // +x
    this.quadN(b[2]![0]!, y0, b[2]![1]!, b[1]![0]!, y0, b[1]![1]!, t[1]![0]!, y1, t[1]![1]!, t[2]![0]!, y1, t[2]![1]!, c('px'));
    // +z
    this.quadN(b[3]![0]!, y0, b[3]![1]!, b[2]![0]!, y0, b[2]![1]!, t[2]![0]!, y1, t[2]![1]!, t[3]![0]!, y1, t[3]![1]!, c('pz'));
    // -x
    this.quadN(b[0]![0]!, y0, b[0]![1]!, b[3]![0]!, y0, b[3]![1]!, t[3]![0]!, y1, t[3]![1]!, t[0]![0]!, y1, t[0]![1]!, c('nx'));
    // tapa
    if (tw > 1e-4 || td > 1e-4) this.quadN(t[3]![0]!, y1, t[3]![1]!, t[2]![0]!, y1, t[2]![1]!, t[1]![0]!, y1, t[1]![1]!, t[0]![0]!, y1, t[0]![1]!, c('py'));
    // base
    this.quadN(b[0]![0]!, y0, b[0]![1]!, b[1]![0]!, y0, b[1]![1]!, b[2]![0]!, y0, b[2]![1]!, b[3]![0]!, y0, b[3]![1]!, c('ny'));
  }

  /**
   * Cilindro vertical: base en y0, radios inferior/superior, altura h. `seg` es el mínimo de lados:
   * se suben según el radio para que la silueta sea redonda (`roundSides`) y el lateral es liso; con
   * 5 lados o menos (o `faceted`) quedan exactamente los pedidos y caras planas (postes cuadrados).
   */
  cylinder(cx: number, y0: number, cz: number, rBottom: number, rTop: number, h: number, seg: number, color: ColorLike, opts: CylinderOpts = {}): void {
    const capTop = opts.capTop ?? true;
    const capBottom = opts.capBottom ?? true;
    const capColor = opts.capColor ?? color;
    const ph = opts.phase ?? 0;
    const y1 = y0 + h;
    const round = seg > 5 && !opts.faceted;
    const n = round ? roundSides(Math.max(rBottom, rTop), seg) : seg;
    const want = opts.bevel ?? this.bevel;
    if (round) this.beginSmooth();
    // cantos redondeados: el lateral se acorta y cada tapa se une a él con un anillo
    const bv = round && want > 0 && h > 0 ? this.bevelFor(Math.min(h, rBottom * 1.6, rTop * 1.6), want) : 0;
    const bT = capTop ? bv : 0;
    const bB = capBottom ? bv : 0;
    const slope = h !== 0 ? (rBottom - rTop) / h : 0;
    const rB = rBottom - slope * bB;
    const rT = rTop + slope * bT;
    const yB = y0 + bB;
    const yT = y1 - bT;
    let c0 = Math.cos(ph);
    let s0 = Math.sin(ph);
    for (let i = 0; i < n; i++) {
      const a1 = ph + ((i + 1) / n) * Math.PI * 2;
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      // lateral (orden que da normal hacia fuera)
      if (round) {
        const x0b = cx + c0 * rB;
        const z0b = cz + s0 * rB;
        const x1b = cx + c1 * rB;
        const z1b = cz + s1 * rB;
        const x0t = cx + c0 * rT;
        const z0t = cz + s0 * rT;
        const x1t = cx + c1 * rT;
        const z1t = cz + s1 * rT;
        this.triN(x1b, yB, z1b, x0b, yB, z0b, x0t, yT, z0t, c1, slope, s1, c0, slope, s0, c0, slope, s0, color);
        this.triN(x1b, yB, z1b, x0t, yT, z0t, x1t, yT, z1t, c1, slope, s1, c0, slope, s0, c1, slope, s1, color);
        if (bT > 0) {
          const r = rTop - bT;
          const xa = cx + c0 * r;
          const za = cz + s0 * r;
          const xb = cx + c1 * r;
          const zb = cz + s1 * r;
          this.triN(x1t, yT, z1t, x0t, yT, z0t, xa, y1, za, c1, slope, s1, c0, slope, s0, 0, 1, 0, color);
          this.triN(x1t, yT, z1t, xa, y1, za, xb, y1, zb, c1, slope, s1, 0, 1, 0, 0, 1, 0, color);
        }
        if (bB > 0) {
          const r = rBottom - bB;
          const xa = cx + c0 * r;
          const za = cz + s0 * r;
          const xb = cx + c1 * r;
          const zb = cz + s1 * r;
          this.triN(xb, y0, zb, xa, y0, za, x0b, yB, z0b, 0, -1, 0, 0, -1, 0, c0, slope, s0, color);
          this.triN(xb, y0, zb, x0b, yB, z0b, x1b, yB, z1b, 0, -1, 0, c0, slope, s0, c1, slope, s1, color);
        }
      } else
        this.quadN(
          cx + c1 * rBottom, y0, cz + s1 * rBottom,
          cx + c0 * rBottom, y0, cz + s0 * rBottom,
          cx + c0 * rTop, y1, cz + s0 * rTop,
          cx + c1 * rTop, y1, cz + s1 * rTop,
          color,
        );
      const rt = rTop - bT;
      const rb = rBottom - bB;
      if (capTop && rTop > 1e-4) this.tri(cx, y1, cz, cx + c1 * rt, y1, cz + s1 * rt, cx + c0 * rt, y1, cz + s0 * rt, capColor);
      if (capBottom && rBottom > 1e-4) this.tri(cx, y0, cz, cx + c0 * rb, y0, cz + s0 * rb, cx + c1 * rb, y0, cz + s1 * rb, capColor);
      c0 = c1;
      s0 = s1;
    }
  }

  /**
   * Pieza torneada: gira el perfil `pts` ([radio, altura] de ABAJO a ARRIBA) alrededor del eje y que
   * pasa por (cx, cz). Liso alrededor y también a lo largo del perfil, salvo donde el perfil dobla
   * más de `crease` grados (canto vivo). Un radio 0 al principio o al final cierra la pieza (tapa o
   * punta); un punto repetido fuerza un canto. Para ollas, patas torneadas, pomos, botellas, faroles…
   */
  lathe(cx: number, y0: number, cz: number, pts: readonly (readonly [number, number])[], seg: number, color: ColorLike | readonly ColorLike[], opts: LatheOpts = {}): void {
    const m = pts.length;
    if (m < 2) return;
    let rMax = 0;
    for (const p of pts) rMax = Math.max(rMax, p[0]);
    const n = opts.exact ? seg : roundSides(rMax, seg);
    const ph = opts.phase ?? 0;
    const cos = Math.cos(((opts.crease ?? 40) * Math.PI) / 180);
    // normal de cada tramo (hacia fuera: a la derecha según se sube)
    const tr: number[] = [];
    const ty: number[] = [];
    for (let i = 0; i + 1 < m; i++) {
      const dr = pts[i + 1]![0] - pts[i]![0];
      const dy = pts[i + 1]![1] - pts[i]![1];
      const l = Math.hypot(dr, dy) || 1;
      tr.push(dy / l);
      ty.push(-dr / l);
    }
    const join = (i: number, j: number): [number, number] => {
      // normal del extremo del tramo i que toca al tramo vecino j
      if (j < 0 || j >= m - 1 || tr[i]! * tr[j]! + ty[i]! * ty[j]! < cos) return [tr[i]!, ty[i]!];
      const a = tr[i]! + tr[j]!;
      const b = ty[i]! + ty[j]!;
      const l = Math.hypot(a, b) || 1;
      return [a / l, b / l];
    };
    const list = Array.isArray(color) ? (color as readonly ColorLike[]) : null;
    this.beginSmooth();
    for (let i = 0; i + 1 < m; i++) {
      const [r0, ya] = pts[i]!;
      const [r1, yb] = pts[i + 1]!;
      if (Math.abs(r0 - r1) < 1e-7 && Math.abs(ya - yb) < 1e-7) continue;
      const [n0r, n0y] = join(i, i - 1);
      const [n1r, n1y] = join(i, i + 1);
      const k = list ? (list[Math.min(i, list.length - 1)] ?? '#ffffff') : (color as ColorLike);
      const h0 = y0 + ya;
      const h1 = y0 + yb;
      let c0 = Math.cos(ph);
      let s0 = Math.sin(ph);
      for (let j = 0; j < n; j++) {
        const a1 = ph + ((j + 1) / n) * Math.PI * 2;
        const c1 = Math.cos(a1);
        const s1 = Math.sin(a1);
        if (r0 > 1e-6)
          this.triN(cx + c1 * r0, h0, cz + s1 * r0, cx + c0 * r0, h0, cz + s0 * r0, cx + c0 * r1, h1, cz + s0 * r1, c1 * n0r, n0y, s1 * n0r, c0 * n0r, n0y, s0 * n0r, c0 * n1r, n1y, s0 * n1r, k);
        if (r1 > 1e-6)
          this.triN(cx + c1 * r0, h0, cz + s1 * r0, cx + c0 * r1, h1, cz + s0 * r1, cx + c1 * r1, h1, cz + s1 * r1, c1 * n0r, n0y, s1 * n0r, c0 * n1r, n1y, s0 * n1r, c1 * n1r, n1y, s1 * n1r, k);
        c0 = c1;
        s0 = s1;
      }
    }
  }

  /** Cilindro entre dos puntos (cabos, tuberías, varillas). */
  cylinderBetween(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, seg: number, color: ColorLike, opts: CylinderOpts = {}): void {
    _a.set(ax, ay, az);
    _b.set(bx, by, bz);
    _ab.subVectors(_b, _a);
    const len = _ab.length();
    if (len < 1e-5) return;
    _ab.multiplyScalar(1 / len);
    _q.setFromUnitVectors(_up, _ab);
    this.push();
    this.apply(_m.makeRotationFromQuaternion(_q).setPosition(_a));
    this.cylinder(0, 0, 0, r, r, len, seg, color, opts);
    this.pop();
  }

  /** Cilindro horizontal a lo largo del eje X local (centrado en cx). */
  cylinderX(cx: number, cy: number, cz: number, r: number, len: number, seg: number, color: ColorLike, opts: CylinderOpts = {}): void {
    this.cylinderBetween(cx - len / 2, cy, cz, cx + len / 2, cy, cz, r, seg, color, opts);
  }

  /** Cilindro horizontal a lo largo del eje Z local (centrado en cz). */
  cylinderZ(cx: number, cy: number, cz: number, r: number, len: number, seg: number, color: ColorLike, opts: CylinderOpts = {}): void {
    this.cylinderBetween(cx, cy, cz - len / 2, cx, cy, cz + len / 2, r, seg, color, opts);
  }

  /**
   * Esfera (o elipsoide con `sy`) lisa: icosaedro dividido según su tamaño (`detail` = mínimo) con
   * la normal exacta en cada vértice.
   */
  sphere(cx: number, cy: number, cz: number, r: number, color: ColorLike, detail = 0, sy = 1): void {
    const R = Math.abs(r);
    const g = icoCache(Math.max(detail, R < 0.02 ? 0 : R < 0.09 ? 1 : R < 0.22 ? 2 : 3));
    this.push();
    this.translate(cx, cy, cz);
    this.scale(r, r * sy, r);
    this.appendGeometry(g, null, color);
    this.pop();
  }

  /**
   * Anillo (toro) en el plano XY local, eje Z, liso. `seg` y `tubeSeg` son mínimos: suben con el
   * radio; hasta 5 segmentos quedan los pedidos y caras planas. Con `half` solo se hace la media caña
   * de delante (z ≥ cz): la otra mitad está metida en la pared o en el suelo y no se ve.
   */
  ring(cx: number, cy: number, cz: number, R: number, r: number, seg: number, color: ColorLike, tubeSeg = 4, half = false): void {
    const round = seg > 5;
    const n = round ? roundSides(R + r, seg, R < 0.5 ? 20 : 28) : seg;
    const tube = round ? tubeSides(r, tubeSeg) : tubeSeg;
    const m = half ? Math.ceil(tube / 2) : tube;
    const arc = half ? Math.PI : Math.PI * 2;
    this.beginSmooth();
    let ca0 = 1;
    let sa0 = 0;
    for (let i = 0; i < n; i++) {
      const a1 = ((i + 1) / n) * Math.PI * 2;
      const ca1 = Math.cos(a1);
      const sa1 = Math.sin(a1);
      let cb0 = 1;
      let sb0 = 0;
      for (let j = 0; j < m; j++) {
        const b1 = ((j + 1) / m) * arc;
        const cb1 = Math.cos(b1);
        const sb1 = Math.sin(b1);
        const r0 = R + r * cb0;
        const r1 = R + r * cb1;
        const z0 = cz + r * sb0;
        const z1 = cz + r * sb1;
        const x00 = cx + r0 * ca0;
        const y00 = cy + r0 * sa0;
        const x10 = cx + r0 * ca1;
        const y10 = cy + r0 * sa1;
        const x11 = cx + r1 * ca1;
        const y11 = cy + r1 * sa1;
        const x01 = cx + r1 * ca0;
        const y01 = cy + r1 * sa0;
        if (round) {
          this.triN(x00, y00, z0, x10, y10, z0, x11, y11, z1, cb0 * ca0, cb0 * sa0, sb0, cb0 * ca1, cb0 * sa1, sb0, cb1 * ca1, cb1 * sa1, sb1, color);
          this.triN(x00, y00, z0, x11, y11, z1, x01, y01, z1, cb0 * ca0, cb0 * sa0, sb0, cb1 * ca1, cb1 * sa1, sb1, cb1 * ca0, cb1 * sa0, sb1, color);
        } else this.quadN(x00, y00, z0, x10, y10, z0, x11, y11, z1, x01, y01, z1, color);
        cb0 = cb1;
        sb0 = sb1;
      }
      ca0 = ca1;
      sa0 = sa1;
    }
  }

  /** Disco (polígono regular) en el plano XY local mirando a +z (o -z si `back`). */
  disc(cx: number, cy: number, cz: number, r: number, sides: number, color: ColorLike, back = false): void {
    const seg = roundSides(r, sides);
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const x0 = cx + Math.cos(a0) * r;
      const y0 = cy + Math.sin(a0) * r;
      const x1 = cx + Math.cos(a1) * r;
      const y1 = cy + Math.sin(a1) * r;
      if (back) this.tri(cx, cy, cz, x1, y1, cz, x0, y0, cz, color);
      else this.tri(cx, cy, cz, x0, y0, cz, x1, y1, cz, color);
    }
  }

  /** Prisma: polígono (x, z) extruido de y0 a y1. Polígono en orden antihorario visto desde arriba (+y). */
  prism(points: [number, number][], y0: number, y1: number, sideColor: ColorLike, topColor: ColorLike = sideColor, bottom = false): void {
    const n = points.length;
    if (n < 3) return;
    // Orientación: queremos el polígono antihorario visto desde +y, es decir, área con signo
    // en el plano (x, -z) positiva. Corregimos si viene al revés.
    let area = 0;
    for (let i = 0; i < n; i++) {
      const [x0, z0] = points[i]!;
      const [x1, z1] = points[(i + 1) % n]!;
      area += x0 * -z1 - x1 * -z0;
    }
    const pts = area < 0 ? [...points].reverse() : points;
    for (let i = 0; i < n; i++) {
      const [x0, z0] = pts[i]!;
      const [x1, z1] = pts[(i + 1) % n]!;
      this.quadN(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y1, z0, sideColor);
    }
    const contour = pts.map(([x, z]) => new THREE.Vector2(x, -z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [i, j, k] of tris) {
      const a = pts[i]!;
      let b = pts[j]!;
      let c = pts[k]!;
      // Normal hacia +y: (b-a)×(c-a).y > 0
      if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0) [b, c] = [c, b];
      this.tri(a[0], y1, a[1], b[0], y1, b[1], c[0], y1, c[1], topColor);
      if (bottom) this.tri(a[0], y0, a[1], c[0], y0, c[1], b[0], y0, b[1], topColor);
    }
  }

  /**
   * Añade una geometría (indexada o no) transformada por la matriz actual (y opcionalmente
   * `matrix`). Conserva sus normales si las trae (con la inversa traspuesta: bien con espejos y con
   * escalas distintas por eje); si no, la de cada cara. Si `color` es null se usan los colores de la
   * geometría (atributo color) o blanco.
   */
  appendGeometry(geo: THREE.BufferGeometry, matrix: THREE.Matrix4 | null = null, color: ColorLike | null = null, tint = 1): void {
    const posAttr = geo.getAttribute('position');
    if (!posAttr) return;
    const nrmAttr = geo.getAttribute('normal');
    const colAttr = geo.getAttribute('color');
    const index = geo.getIndex();
    const count = index ? index.count : posAttr.count;
    const base = this.mat;
    const baseFlip = this.flip;
    if (matrix) {
      this.mat = new THREE.Matrix4().multiplyMatrices(base, matrix);
      this.updateFlip();
    }
    this.beginSmooth();
    const fixed = color !== null ? col(color) : null;
    const t0 = this.tint;
    this.tint = t0 * tint;
    this.reserve(count * 3);
    const second = this.flip ? 6 : 3;
    const third = this.flip ? 3 : 6;
    for (let i = 0; i + 2 < count; i += 3) {
      const ia = index ? index.getX(i) : i;
      const ib = index ? index.getX(i + 1) : i + 1;
      const ic = index ? index.getX(i + 2) : i + 2;
      const o = this.n;
      this.tri(
        posAttr.getX(ia), posAttr.getY(ia), posAttr.getZ(ia),
        posAttr.getX(ib), posAttr.getY(ib), posAttr.getZ(ib),
        posAttr.getX(ic), posAttr.getY(ic), posAttr.getZ(ic),
        fixed ?? WHITE,
      );
      if (this.n === o) continue;
      if (nrmAttr) {
        // pieza mate (tela): su normal corta se conserva (ver MATTE_NORMAL en render/smooth.ts)
        const l2 = nrmAttr.getX(ia) ** 2 + nrmAttr.getY(ia) ** 2 + nrmAttr.getZ(ia) ** 2;
        const k = l2 > 1e-3 && l2 < 0.5 ? MATTE_NORMAL : 1;
        this.putNormal(o, nrmAttr.getX(ia), nrmAttr.getY(ia), nrmAttr.getZ(ia), k);
        this.putNormal(o + second, nrmAttr.getX(ib), nrmAttr.getY(ib), nrmAttr.getZ(ib), k);
        this.putNormal(o + third, nrmAttr.getX(ic), nrmAttr.getY(ic), nrmAttr.getZ(ic), k);
      }
      if (!fixed && colAttr) {
        const k = this.tint;
        const C = this.clr;
        C[o] = colAttr.getX(ia) * k;
        C[o + 1] = colAttr.getY(ia) * k;
        C[o + 2] = colAttr.getZ(ia) * k;
        C[o + second] = colAttr.getX(ib) * k;
        C[o + second + 1] = colAttr.getY(ib) * k;
        C[o + second + 2] = colAttr.getZ(ib) * k;
        C[o + third] = colAttr.getX(ic) * k;
        C[o + third + 1] = colAttr.getY(ic) * k;
        C[o + third + 2] = colAttr.getZ(ic) * k;
      }
    }
    this.tint = t0;
    this.mat = base;
    this.flip = baseFlip;
  }

  /**
   * Geometría resultante (no indexada: position, normal, color). `bounds = false` omite el cálculo
   * de la esfera y la caja envolventes (cuando la geometría se va a fusionar con otras).
   */
  build(bounds = true): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, this.n), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.slice(0, this.n), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.clr.slice(0, this.n), 3));
    if (bounds) {
      g.computeBoundingSphere();
      g.computeBoundingBox();
    }
    return g;
  }

  /** Vacía el constructor para reutilizarlo. */
  clear(): void {
    this.n = 0;
    this.mat.identity();
    this.stack = [];
    this.flip = false;
    this.tint = 1;
    this.tag = -1;
    this.bevel = 0;
  }
}

const icoGeos = new Map<number, THREE.BufferGeometry>();
function icoCache(detail: number): THREE.BufferGeometry {
  let g = icoGeos.get(detail);
  if (!g) {
    g = new THREE.IcosahedronGeometry(1, detail);
    // esfera unidad: la normal de cada vértice es su posición (el icosaedro sin dividir viene facetado)
    g.setAttribute('normal', g.getAttribute('position').clone());
    icoGeos.set(detail, g);
  }
  return g;
}

/** Copia una geometría multiplicando sus colores de vértice por `f` (módulos dañados). */
export function tintGeometry(geo: THREE.BufferGeometry, f: number): THREE.BufferGeometry {
  const out = geo.clone();
  if (f === 1) return out;
  const c = out.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (c) {
    for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * f, c.getY(i) * f, c.getZ(i) * f);
    c.needsUpdate = true;
  }
  return out;
}
