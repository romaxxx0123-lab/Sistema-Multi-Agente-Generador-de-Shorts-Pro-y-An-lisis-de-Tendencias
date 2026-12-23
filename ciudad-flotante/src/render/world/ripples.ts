/**
 * ONDAS DE SALPICADURA: aros de espuma que se abren en el agua donde cae algo (el corcho, el
 * gancho, un delfín). Un puñado de aros planos reutilizados (sin crear mallas al vuelo), que siguen
 * la altura del agua y se van con ella hacia popa mientras se abren y se desvanecen.
 */
import * as THREE from 'three';

const MAX = 8;
/** Duración de un aro (s). */
export const RIPPLE_LIFE = 0.9;

interface Ripple {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  x: number;
  z: number;
  age: number;
  /** Radio final (m). */
  r1: number;
  /** Retraso antes de aparecer (el segundo aro de una salpicadura grande). */
  delay: number;
}

export class Ripples {
  readonly group = new THREE.Group();
  private readonly geo: THREE.RingGeometry;
  private readonly pool: Ripple[] = [];
  private next = 0;

  constructor() {
    this.group.name = 'ondas-salpicadura';
    this.geo = new THREE.RingGeometry(0.88, 1, 28, 1);
    this.geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#f4fbfb', transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 3;
      mesh.name = 'onda';
      this.group.add(mesh);
      this.pool.push({ mesh, mat, x: 0, z: 0, age: RIPPLE_LIFE, r1: 1, delay: 0 });
    }
  }

  /** Aros activos (pruebas). */
  get active(): number {
    return this.pool.filter((r) => r.age < RIPPLE_LIFE).length;
  }

  /** Abre uno (corcho) o dos aros (gancho) en (x, z) del marco del océano. */
  spawn(x: number, z: number, big: boolean): void {
    const n = big ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const r = this.pool[this.next]!;
      this.next = (this.next + 1) % MAX;
      r.x = x;
      r.z = z;
      r.age = 0;
      r.delay = k * 0.18;
      r.r1 = (big ? 1.9 : 1.1) * (k ? 1.35 : 1);
    }
  }

  /** Avanza: `ds` = lo que se ha desplazado el agua hacia popa; `water(x, z)` = altura del agua. */
  update(dt: number, ds: number, water: (x: number, z: number) => number): void {
    for (const r of this.pool) {
      if (r.age >= RIPPLE_LIFE) {
        r.mesh.visible = false;
        continue;
      }
      r.x -= ds;
      if (r.delay > 0) {
        r.delay -= dt;
        r.mesh.visible = false;
        continue;
      }
      r.age += dt;
      const t = Math.min(1, r.age / RIPPLE_LIFE);
      const s = 0.2 + (r.r1 - 0.2) * (1 - (1 - t) * (1 - t));
      r.mesh.visible = t < 1;
      // sobre la ola (algo por encima: la malla del mar es poligonal) e inclinado con ella
      r.mesh.position.set(r.x, water(r.x, r.z) + 0.07, r.z);
      const sx = (water(r.x + 0.8, r.z) - water(r.x - 0.8, r.z)) / 1.6;
      const sz = (water(r.x, r.z + 0.8) - water(r.x, r.z - 0.8)) / 1.6;
      r.mesh.rotation.set(-Math.atan(sz), 0, Math.atan(sx), 'YXZ');
      r.mesh.scale.set(s, 1, s);
      r.mat.opacity = 0.85 * (1 - t);
    }
  }

  dispose(): void {
    this.geo.dispose();
    for (const r of this.pool) r.mat.dispose();
    this.group.removeFromParent();
  }
}
