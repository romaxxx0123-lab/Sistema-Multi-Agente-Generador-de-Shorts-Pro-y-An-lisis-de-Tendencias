/**
 * DIANA DEL GARFIO: la marca sobre el agua que dice dónde caerá, con el mismo contorno de tinta que
 * los iconos de la mochila. Cuatro arcos de puntas redondas giran despacio; cuando el garfio
 * engancharía el resto se cierran de golpe a su alrededor (verde) y lo dejan ver. Si no llega se
 * abren (coral) y un punto y una flecha que bota señalan dónde caería.
 *
 * Las crestas no la cortan, pero la barandilla y el casco sí la tapan (`overWaves`): nunca se ve a
 * través del barco.
 */
import * as THREE from 'three';
import { overWaves } from '../../render/overWaves';

/** Tinta de los contornos (la de los iconos y la interfaz). */
export const INK = 0x1b2227;
const OK = 0x6fe04a;
const NO = 0xff8a6e;
/** Radios de los arcos (m, con tamaño 1) y grosor de la tinta alrededor. */
const R0 = 0.67;
const R1 = 0.84;
const INK_W = 0.05;
const ARCS = 4;
/** Lo que abarca cada arco (rad): el resto es el hueco entre arcos. */
const ARC_SPAN = 1.12;
/** Cuánto se abre la diana cuando el garfio no llegaría. */
const OPEN = 0.3;

/** Arco de aro con las puntas redondas entre los radios `r0` y `r1`; `grow` lo engorda (la tinta). */
export function arcShape(r0: number, r1: number, a0: number, a1: number, grow = 0): THREE.Shape {
  const mid = (r0 + r1) / 2;
  const h = (r1 - r0) / 2 + grow;
  const s = new THREE.Shape();
  s.absarc(0, 0, mid + h, a0, a1, false);
  s.absarc(Math.cos(a1) * mid, Math.sin(a1) * mid, h, a1, a1 + Math.PI, false);
  s.absarc(0, 0, mid - h, a1, a0, true);
  s.absarc(Math.cos(a0) * mid, Math.sin(a0) * mid, h, a0 + Math.PI, a0 + Math.PI * 2, false);
  return s;
}

function arcs(grow: number): THREE.BufferGeometry {
  const shapes: THREE.Shape[] = [];
  for (let i = 0; i < ARCS; i++) {
    const a = (i / ARCS) * Math.PI * 2;
    shapes.push(arcShape(R0, R1, a - ARC_SPAN / 2, a + ARC_SPAN / 2, grow));
  }
  return new THREE.ShapeGeometry(shapes, 8).rotateX(-Math.PI / 2);
}

/** Flecha hacia abajo: cono con la tapa más clara que los lados (dos tonos, como un juguete). */
function pinGeometry(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(0.25, 0.5, 24).rotateX(Math.PI);
  const n = g.getAttribute('normal');
  const c = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) c.fill(n.getY(i) > 0.9 ? 1 : 0.66, i * 3, i * 3 + 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

const flat = (color: number, extra: THREE.MeshBasicMaterialParameters = {}): THREE.MeshBasicMaterial =>
  overWaves(new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, fog: false, toneMapped: false, ...extra }));

export class HookTarget {
  /** Los arcos de color (con todo lo demás dentro). */
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly ink = flat(INK, { side: THREE.DoubleSide });
  private readonly pinMat = flat(OK, { vertexColors: true });
  private readonly pin = new THREE.Group();
  private readonly dot = new THREE.Group();
  private t = 0;
  /** 0 abierta (no llega) … 1 cerrada sobre el resto. */
  private lock = 0;
  private ok = false;

  constructor() {
    this.mesh = new THREE.Mesh(arcs(0), flat(OK, { side: THREE.DoubleSide }));
    this.mesh.name = 'diana-garfio';
    this.mesh.visible = false;
    this.mesh.renderOrder = 6.1;
    const add = (parent: THREE.Object3D, name: string, geo: THREE.BufferGeometry, mat: THREE.Material, order: number): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.name = name;
      m.renderOrder = order;
      parent.add(m);
      return m;
    };
    add(this.mesh, 'diana-tinta', arcs(INK_W), this.ink, 6);
    add(this.dot, 'diana-punto-tinta', new THREE.CircleGeometry(0.13 + INK_W, 24).rotateX(-Math.PI / 2), this.ink, 6);
    add(this.dot, 'diana-punto', new THREE.CircleGeometry(0.13, 24).rotateX(-Math.PI / 2), this.mesh.material, 6.1);
    const pin = pinGeometry();
    // La tinta de la flecha: el mismo cono algo mayor, dibujado antes.
    add(this.pin, 'diana-flecha-tinta', pin, this.ink, 6.2).scale.set(1.42, 1.36, 1.42);
    add(this.pin, 'diana-flecha', pin, this.pinMat, 6.3);
    this.mesh.add(this.pin, this.dot);
  }

  /**
   * Coloca la diana en `at` (agua, coordenadas del océano; null = oculta). `ok`: el garfio engancharía
   * el resto. `size`: tamaño del resto (0,5–3). `vis`: cuánto se ve desde la cámara (0 = el barco la
   * tapa entera y no se dibuja; a medias, la tapa la prueba de profundidad).
   */
  set(at: { x: number; y: number; z: number } | null, ok: boolean, size = 1, vis = 1): void {
    const m = this.mesh;
    const k = Number.isFinite(vis) ? Math.max(0, Math.min(1, vis)) : 1;
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y) || !Number.isFinite(at.z) || k <= 0.05) {
      m.visible = false;
      return;
    }
    // Al aparecer, ya en su sitio (sin el gesto de cerrarse desde la vez anterior).
    if (!m.visible) this.lock = 0;
    this.ok = ok;
    m.visible = true;
    m.position.set(at.x, at.y + 0.12, at.z);
    const s = Math.max(0.5, Math.min(3, Number.isFinite(size) ? size : 1)) * (1 + OPEN * (1 - this.lock)) * (1 + 0.05 * Math.sin(this.t * 7) * this.lock);
    m.scale.set(s, 1, s);
    m.rotation.y = this.t * 0.8;
    // El punto y la flecha dicen dónde caería; con el resto ya fijado se encogen y lo dejan ver.
    const p = Math.max(0, 1 - this.lock * 1.15);
    this.pin.visible = this.dot.visible = p > 0.03;
    this.dot.scale.setScalar(Math.max(0.03, p));
    // La flecha no se estira con los arcos; sube y baja un poco.
    this.pin.scale.set(p / s, Math.max(0.03, p), p / s);
    this.pin.position.y = 0.9 + Math.sin(this.t * 4) * 0.12;
    m.material.color.set(ok ? OK : NO);
    this.pinMat.color.set(ok ? OK : NO);
  }

  update(dt: number): void {
    if (!(dt > 0)) return;
    this.t += dt;
    // Cierra deprisa sobre el resto (con un pelín de más) y se abre con calma.
    const goal = this.ok ? 1 : 0;
    this.lock += (goal - this.lock) * (1 - Math.exp(-dt * (this.ok ? 16 : 7)));
  }

  dispose(): void {
    this.mesh.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.mesh.material.dispose();
    this.pinMat.dispose();
    this.ink.dispose();
    this.mesh.removeFromParent();
  }
}
