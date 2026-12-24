/**
 * Kit de modelado low-poly para el mundo (avistamientos, decorado lejano, aves): acumula
 * primitivas transformadas con un color por pieza (con una ligera variación aleatoria) y las funde en una sola geometría no indexada con colores por
 * vértice. Un modelo = una geometría = una llamada de dibujo.
 *
 * Canal luminoso opcional (`emit`): lo que se añade mientras hay un color de emisión fijado
 * guarda ese color en el atributo `aEmit` (ventanas, farolillos, linternas). El material del
 * puerto (`litMaterial`, glow.ts) lo enciende de noche; los modelos que no lo usan no lo llevan.
 */
import * as THREE from 'three';
import { CREASE_DEG, smoothByCrease } from '../smooth';

export type V3 = readonly [number, number, number];

export interface Place {
  /** Posición. */
  p?: V3;
  /** Rotación Euler XYZ (rad). */
  r?: V3;
  /** Escala (uniforme o por eje). */
  s?: V3 | number;
}

/** Generador pseudoaleatorio pequeño y determinista (Park–Miller). */
export function makeRng(seed: number): () => number {
  let s = Math.floor(Math.abs(seed)) % 2147483646;
  if (s <= 0) s += 2147483645;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/**
 * Colores ya interpretados y posiciones (no indexadas) de las primitivas ya construidas: los
 * modelos repiten mucho los mismos colores y piezas (postes, bolardos, farolas…) y crear una
 * geometría de three.js por pieza era lo que más costaba (la torre del puerto, ~70–170 ms).
 */
const colorCache = new Map<THREE.ColorRepresentation, THREE.Color>();
const primCache = new Map<string, Float32Array>();
const PRIM_CACHE_MAX = 4000;

function colorOf(c: THREE.ColorRepresentation): THREE.Color {
  if (c instanceof THREE.Color) return c;
  let v = colorCache.get(c);
  if (!v) {
    v = new THREE.Color(c);
    if (colorCache.size > PRIM_CACHE_MAX) colorCache.clear();
    colorCache.set(c, v);
  }
  return v;
}

/** Posiciones no indexadas de una primitiva (se construye la primera vez que se pide). */
function primitive(key: string, make: () => THREE.BufferGeometry): Float32Array {
  let a = primCache.get(key);
  if (!a) {
    const g = make();
    const n = g.index ? g.toNonIndexed() : g;
    a = Float32Array.from(n.getAttribute('position').array as ArrayLike<number>);
    if (n !== g) n.dispose();
    g.dispose();
    if (primCache.size > PRIM_CACHE_MAX) primCache.clear();
    primCache.set(key, a);
  }
  return a;
}

export function placeMatrix(t: Place | undefined, out = new THREE.Matrix4()): THREE.Matrix4 {
  if (!t) return out.identity();
  const p = t.p ?? [0, 0, 0];
  const r = t.r ?? [0, 0, 0];
  const s = t.s ?? 1;
  _p.set(p[0], p[1], p[2]);
  _q.setFromEuler(_e.set(r[0], r[1], r[2]));
  if (typeof s === 'number') _s.set(s, s, s);
  else _s.set(s[0], s[1], s[2]);
  return out.compose(_p, _q, _s);
}

/**
 * Lados de lo redondo en el mundo: se ve desde más lejos que el barco (tope 24). Hasta 5 lados, los
 * pedidos (postes y palos lejanos).
 */
function worldSides(r: number, seg: number): number {
  if (seg <= 5) return seg;
  return Math.max(seg, r < 0.3 ? 8 : r < 1 ? 12 : r < 3 ? 16 : 24);
}

export class Kit {
  private pos: number[] = [];
  private col: number[] = [];
  /** Color de emisión por vértice (solo si alguna pieza luce). */
  private emi: number[] = [];
  private emitCol: THREE.Color | null = null;
  private emitUsed = false;
  private readonly rnd: () => number;
  /** Transformación de grupo aplicada a todo lo que se añade (pila sencilla). */
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  constructor(
    seed = 1,
    /** Variación de brillo por pieza (0..1). */
    readonly jitter = 0.07,
  ) {
    this.rnd = makeRng(seed);
  }

  random(): number {
    return this.rnd();
  }

  /** Añade una transformación de grupo (hasta `pop`). */
  push(t: Place): this {
    const top = this.stack[this.stack.length - 1]!;
    this.stack.push(top.clone().multiply(placeMatrix(t)));
    return this;
  }

  pop(): this {
    if (this.stack.length > 1) this.stack.pop();
    return this;
  }

  /** Un punto en coordenadas del modelo (aplica la transformación de grupo actual). */
  toModel(p: V3): V3 {
    const v = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(this.stack[this.stack.length - 1]!);
    return [v.x, v.y, v.z];
  }

  /**
   * Color con el que lucirá de noche todo lo que se añada a continuación (`null` = no luce).
   * El color de día sigue siendo el de cada pieza (cristal oscuro, papel del farolillo…).
   */
  emit(color: THREE.ColorRepresentation | null): this {
    this.emitCol = color === null ? null : new THREE.Color(color);
    return this;
  }

  /**
   * Añade una geometría de three.js (se transforma una copia y la original se libera). `draws`:
   * cuántos números de la serie aleatoria gasta (por defecto, uno por cara): al dar más lados a una
   * pieza se deja el de antes y todo lo que se coloca después al azar sigue en su sitio.
   */
  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, t?: Place, jitter = this.jitter, draws?: number): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const src = g.getAttribute('position') as THREE.BufferAttribute;
    this.addPositions(src.array as ArrayLike<number>, src.count, color, _m.copy(this.stack[this.stack.length - 1]!).multiply(placeMatrix(t)), jitter, draws);
    if (g !== geo) g.dispose();
    geo.dispose();
    return this;
  }

  /**
   * Añade `count` vértices (posiciones x, y, z seguidas, en triángulos) transformados por `m`, con
   * el color de la pieza variado por cara y el de emisión actual.
   */
  private addPositions(src: ArrayLike<number>, count: number, color: THREE.ColorRepresentation, m: THREE.Matrix4, jitter: number, draws = count / 3): void {
    const e = m.elements;
    const pos = this.pos;
    // Como Vector3.applyMatrix4 con una transformación afín (w = 1).
    for (let i = 0; i < count; i++) {
      const x = src[i * 3]!;
      const y = src[i * 3 + 1]!;
      const z = src[i * 3 + 2]!;
      pos.push(e[0]! * x + e[4]! * y + e[8]! * z + e[12]!, e[1]! * x + e[5]! * y + e[9]! * z + e[13]!, e[2]! * x + e[6]! * y + e[10]! * z + e[14]!);
    }
    const c = colorOf(color);
    const col = this.col;
    // Variación de brillo por PIEZA entera: por cara dejaba parches sobre lo redondo, que ahora es
    // liso. La serie aleatoria avanza lo mismo de siempre (`draws`): la colocación no cambia.
    let k = 1;
    for (let i = 0; i < draws; i++) {
      const v = this.rnd() * 2 - 1;
      if (i === 0) k = 1 + v * jitter * 0.7;
    }
    const r = c.r * k;
    const g = c.g * k;
    const b = c.b * k;
    for (let i = 0; i < count; i++) col.push(r, g, b);
    const em = this.emitCol;
    if (em) this.emitUsed = true;
    // El canal de emisión se rellena siempre (con ceros) para que vaya alineado con las posiciones.
    const er = em ? em.r : 0;
    const eg = em ? em.g : 0;
    const eb = em ? em.b : 0;
    const emi = this.emi;
    for (let i = 0; i < count; i++) emi.push(er, eg, eb);
  }

  /** Primitiva guardada (por su clave) añadida con la transformación de grupo, `t` y `scale`. */
  private addPrimitive(key: string, make: () => THREE.BufferGeometry, color: THREE.ColorRepresentation, t: Place | undefined, scale: V3 | null = null, draws?: number): this {
    const a = primitive(key, make);
    const m = _m.copy(this.stack[this.stack.length - 1]!).multiply(placeMatrix(t));
    if (scale) m.multiply(_m2.makeScale(scale[0], scale[1], scale[2]));
    this.addPositions(a, a.length / 3, color, m, this.jitter, draws);
    return this;
  }

  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, t?: Place): this {
    // Caja unidad escalada (mismos vértices y en el mismo orden que BoxGeometry(w, h, d)).
    return this.addPrimitive('caja', () => new THREE.BoxGeometry(1, 1, 1), color, t, [w, h, d]);
  }

  /** Cilindro (o tronco de cono). `seg` es el mínimo de lados: suben con el radio (`worldSides`). */
  cyl(rTop: number, rBot: number, h: number, seg: number, color: THREE.ColorRepresentation, t?: Place, open = false): this {
    const n = worldSides(Math.max(rTop, rBot), seg);
    const draws = seg * ((rTop > 0 ? 1 : 0) + (rBot > 0 ? 1 : 0)) * (open ? 1 : 2);
    return this.addPrimitive(`cil:${rTop}:${rBot}:${h}:${n}:${open ? 1 : 0}`, () => new THREE.CylinderGeometry(rTop, rBot, h, n, 1, open), color, t, null, draws);
  }

  cone(r: number, h: number, seg: number, color: THREE.ColorRepresentation, t?: Place): this {
    const n = worldSides(r, seg);
    return this.addPrimitive(`cono:${r}:${h}:${n}`, () => new THREE.ConeGeometry(r, h, n), color, t, null, seg * 2);
  }

  /** Bola lisa (farolillos, boyas, cuerpos de aves). `draws`: ver `add`. */
  ball(r: number, color: THREE.ColorRepresentation, t?: Place, draws = 8, detail = 1): this {
    return this.addPrimitive(`bola:${r}:${detail}`, () => new THREE.IcosahedronGeometry(r, detail), color, t, null, draws);
  }

  /**
   * Bulto redondeado: icosaedro con los vértices desplazados al azar y repartido en más caras para
   * que quede suave y gordo (copas, matas, colinas, cantos rodados), no una piedra de facetas.
   */
  rock(r: number, detail: number, color: THREE.ColorRepresentation, t?: Place, rough = 0.18): this {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const a = g.getAttribute('position') as THREE.BufferAttribute;
    // Desplazamiento coherente: mismos vértices compartidos → misma perturbación.
    const seen = new Map<string, number>();
    const ks: number[] = [];
    for (let i = 0; i < a.count; i++) {
      const key = `${(a.getX(i) * r).toFixed(3)},${(a.getY(i) * r).toFixed(3)},${(a.getZ(i) * r).toFixed(3)}`;
      let k = seen.get(key);
      if (k === undefined) {
        k = 1 + (this.rnd() * 2 - 1) * rough;
        seen.set(key, k);
      }
      ks.push(k);
    }
    const f = r < 0.15 ? 1 : r < 1 || detail > 0 ? 2 : 3;
    const out: number[] = [];
    const A = new THREE.Vector3();
    const B = new THREE.Vector3();
    const C = new THREE.Vector3();
    const smooth = (x: number): number => x * x * (3 - 2 * x);
    for (let i = 0; i + 2 < a.count; i += 3) {
      A.fromBufferAttribute(a, i);
      B.fromBufferAttribute(a, i + 1);
      C.fromBufferAttribute(a, i + 2);
      // punto (u, v) de la cara, en pasos de 1/f: dirección en la esfera y desplazamiento suavizado
      const put = (iu: number, iv: number): void => {
        const u = iu / f;
        const v = iv / f;
        const w = 1 - u - v;
        _p.set(0, 0, 0).addScaledVector(A, w).addScaledVector(B, u).addScaledVector(C, v).normalize();
        const wa = smooth(w);
        const wb = smooth(u);
        const wc = smooth(v);
        _p.multiplyScalar((r * (wa * ks[i]! + wb * ks[i + 1]! + wc * ks[i + 2]!)) / (wa + wb + wc));
        out.push(_p.x, _p.y, _p.z);
      };
      for (let u = 0; u < f; u++)
        for (let v = 0; u + v < f; v++) {
          put(u, v);
          put(u + 1, v);
          put(u, v + 1);
          if (u + v + 1 < f) {
            put(u + 1, v);
            put(u + 1, v + 1);
            put(u, v + 1);
          }
        }
    }
    g.dispose();
    const m = _m.copy(this.stack[this.stack.length - 1]!).multiply(placeMatrix(t));
    this.addPositions(Float32Array.from(out), out.length / 3, color, m, this.jitter, a.count / 3);
    return this;
  }

  /** Cuadrilátero/triángulos sueltos (velas, banderas, hojas). Puntos en orden. */
  poly(points: V3[], color: THREE.ColorRepresentation, t?: Place, doubleSided = true): this {
    const pos: number[] = [];
    for (let i = 1; i + 1 < points.length; i++) {
      const a = points[0]!;
      const b = points[i]!;
      const c = points[i + 1]!;
      pos.push(...a, ...b, ...c);
      if (doubleSided) pos.push(...a, ...c, ...b);
    }
    // Redondeados a float32, como si pasaran por una geometría (mismo resultado que antes).
    const f = Float32Array.from(pos);
    this.addPositions(f, f.length / 3, color, _m.copy(this.stack[this.stack.length - 1]!).multiply(placeMatrix(t)), this.jitter);
    return this;
  }

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  /**
   * Funde todo en una geometría con normales lisas por ángulo de arista (`crease` grados: lo redondo
   * se ve redondo y las aristas siguen vivas) y colores por vértice (y `aEmit` si alguna pieza luce,
   * o siempre con `withEmit`).
   */
  build(withEmit = false, crease = CREASE_DEG): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.emitUsed || withEmit) g.setAttribute('aEmit', new THREE.Float32BufferAttribute(this.emi, 3));
    smoothByCrease(g, crease);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    this.pos = [];
    this.col = [];
    this.emi = [];
    this.emitUsed = false;
    this.emitCol = null;
    return g;
  }
}
