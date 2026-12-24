/**
 * Pruebas de la geometría "de juguete": normales lisas por ángulo de arista (render/smooth.ts) y
 * piezas redondas y biseladas del GeoBuilder (render/ship/geo.ts).
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GeoBuilder } from '../src/render/ship/geo';
import { bakeParts } from '../src/render/ship/bake';
import { creaseNormals, MATTE_NORMAL, roundSides, smoothByCrease, tubeSides } from '../src/render/smooth';

const flat = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const n = g.index ? g.toNonIndexed() : g;
  n.deleteAttribute('normal');
  return n;
};
const vec = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number): THREE.Vector3 => new THREE.Vector3(a.getX(i), a.getY(i), a.getZ(i));

/** Normal de la cara de cada vértice, por el sentido de sus triángulos. */
function faceNormal(p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number): THREE.Vector3 {
  const t = Math.floor(i / 3) * 3;
  const a = vec(p, t);
  return vec(p, t + 1).sub(a).cross(vec(p, t + 2).sub(a)).normalize();
}

/**
 * Todas las normales miden 1 y miran al mismo lado que su cara (sentido de giro coherente). En un
 * bisel muy estirado una normal suelta puede pasar de los 90°: la media de las tres, nunca.
 */
function checkCoherent(g: THREE.BufferGeometry, minDot = 0.1): void {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const v = vec(n, i);
    expect(Math.abs(v.length() - 1)).toBeLessThan(1e-4);
    expect(v.dot(faceNormal(p, i))).toBeGreaterThan(minDot);
  }
  for (let t = 0; t < p.count; t += 3) expect(vec(n, t).add(vec(n, t + 1)).add(vec(n, t + 2)).dot(faceNormal(p, t))).toBeGreaterThan(0.1);
}

/** Malla cerrada: cada arista aparece una vez en cada sentido. */
function checkClosed(g: THREE.BufferGeometry): void {
  const p = g.getAttribute('position');
  const key = (i: number): string => vec(p, i).toArray().map((x) => (Math.round(x * 1e4) / 1e4 + 0).toFixed(4)).join(',');
  const edges = new Map<string, number>();
  for (let t = 0; t < p.count; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = key(t + k);
      const b = key(t + ((k + 1) % 3));
      const [e, s] = a < b ? [`${a}|${b}`, 1] : [`${b}|${a}`, -1];
      edges.set(e, (edges.get(e) ?? 0) + s);
    }
  for (const [e, v] of edges) expect(v, e).toBe(0);
}

function volume(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position');
  let v = 0;
  for (let t = 0; t < p.count; t += 3) v += vec(p, t).dot(vec(p, t + 1).cross(vec(p, t + 2))) / 6;
  return v;
}

describe('normales lisas por ángulo de arista', () => {
  it('una esfera queda lisa y una caja conserva sus caras planas', () => {
    const s = smoothByCrease(flat(new THREE.IcosahedronGeometry(2, 2)));
    const p = s.getAttribute('position');
    const n = s.getAttribute('normal');
    for (let i = 0; i < p.count; i++) expect(vec(n, i).dot(vec(p, i).normalize())).toBeGreaterThan(0.99);
    const b = smoothByCrease(flat(new THREE.BoxGeometry(1, 2, 3)));
    for (let i = 0; i < b.getAttribute('position').count; i++) expect(vec(b.getAttribute('normal'), i).dot(faceNormal(b.getAttribute('position'), i))).toBeCloseTo(1, 6);
  });

  it('un cilindro de 12 lados: lateral liso alrededor y tapas planas', () => {
    const c = smoothByCrease(flat(new THREE.CylinderGeometry(0.5, 0.5, 1, 12)));
    const p = c.getAttribute('position');
    const n = c.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      const f = faceNormal(p, i);
      const want = Math.abs(f.y) > 0.5 ? f : vec(p, i).setY(0).normalize();
      expect(vec(n, i).dot(want)).toBeGreaterThan(0.9999);
    }
  });

  it('el ángulo es ajustable (0 = facetado) y una cara grande no se deja torcer por su bisel', () => {
    const ico = flat(new THREE.IcosahedronGeometry(1, 1));
    const arr = ico.getAttribute('position').array as Float32Array;
    const n0 = creaseNormals(arr, 0);
    const p = ico.getAttribute('position');
    for (let i = 0; i < p.count; i++) expect(new THREE.Vector3(...n0.subarray(i * 3, i * 3 + 3)).dot(faceNormal(p, i))).toBeCloseTo(1, 5);
    // tabla de 1 m con un chaflán de 1 cm a 45°
    const quad = (a: number[], b: number[], c: number[], d: number[]): number[] => [...a, ...b, ...c, ...a, ...c, ...d];
    const pos = Float32Array.from([...quad([0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]), ...quad([1, 0, 1], [1.01, -0.01, 1], [1.01, -0.01, 0], [1, 0, 0])]);
    const n = creaseNormals(pos);
    for (let i = 0; i < 6; i++) expect(n[i * 3 + 1]).toBeGreaterThan(0.999);
  });

  it('coste lineal: 60 000 triángulos en un tiempo razonable', () => {
    const g = flat(new THREE.TorusKnotGeometry(1, 0.3, 1000, 30));
    const pos = g.getAttribute('position').array as Float32Array;
    const t0 = performance.now();
    creaseNormals(pos);
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('más lados cuanto mayor es el radio, sin tocar los de 3 a 5', () => {
    for (const k of [3, 4, 5]) expect(roundSides(1, k)).toBe(k);
    let last = 0;
    for (const r of [0.01, 0.03, 0.08, 0.2, 0.5, 2]) {
      const s = roundSides(r, 6);
      expect(s).toBeGreaterThanOrEqual(last);
      expect(s).toBeLessThanOrEqual(28);
      last = s;
    }
    expect(roundSides(0.01, 6)).toBeLessThanOrEqual(8);
    expect(last).toBe(28);
    expect(roundSides(0.05, 40)).toBe(40);
    expect(tubeSides(0.01, 3)).toBe(3);
    expect(tubeSides(0.08, 4)).toBeGreaterThanOrEqual(8);
  });
});

describe('GeoBuilder: piezas redondas lisas', () => {
  const pieces: Record<string, (b: GeoBuilder) => void> = {
    cilindro: (b) => b.cylinder(0.1, 0, 0.2, 0.3, 0.3, 1, 8, '#fff'),
    cono: (b) => b.cylinder(0, 0, 0, 0.4, 0, 0.6, 8, '#fff'),
    tubo: (b) => b.cylinderBetween(0, 0, 0, 0.4, 0.9, -0.3, 0.1, 6, '#fff'),
    tuboBajando: (b) => b.cylinderBetween(0, 1, 0, 0, 0, 0, 0.1, 6, '#fff'),
    anillo: (b) => b.ring(0, 0, 0, 0.5, 0.1, 8, '#fff'),
    esfera: (b) => b.sphere(0, 0, 0, 0.3, '#fff', 0, 0.7),
    torno: (b) => b.lathe(0, 0, 0, [[0, 0], [0.3, 0], [0.4, 0.2], [0.3, 0.4], [0.3, 0.5], [0, 0.5]], 8, '#fff'),
    cilindroBiselado: (b) => { b.bevel = 0.03; b.cylinder(0, 0, 0, 0.3, 0.2, 1, 8, '#fff'); },
    cajaBiselada: (b) => { b.bevel = 0.05; b.box(0, 0, 0, 1, 2, 0.5, '#fff'); },
    troncoBiselado: (b) => { b.bevel = 0.05; b.frustum(0, 0, 0, 1, 0.8, 0.6, 0.5, 0.7, '#fff', 0.1, 0.05); },
  };
  for (const [name, make] of Object.entries(pieces)) {
    it(`${name}: cerrado, normales hacia fuera, también con giro, escala desigual y espejo`, () => {
      for (const k of [0, 1, 2]) {
        const b = new GeoBuilder();
        if (k >= 1) b.translate(1, 2, 3).rotateY(0.7).rotateX(0.4).scale(1.5, 0.6, k === 2 ? -1 : 1);
        make(b);
        const g = b.build();
        checkCoherent(g, name === 'troncoBiselado' ? -0.35 : 0.05);
        checkClosed(g);
        expect(volume(g)).toBeGreaterThan(0);
      }
    });
  }

  it('el lateral de un cilindro es liso (misma normal a los dos lados de cada arista) y las tapas, planas', () => {
    const b = new GeoBuilder();
    b.cylinder(0, 0, 0, 0.3, 0.3, 1, 8, '#fff');
    const g = b.build();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      const f = faceNormal(p, i);
      const want = Math.abs(f.y) > 0.5 ? f : vec(p, i).setY(0).normalize();
      expect(vec(n, i).dot(want)).toBeGreaterThan(0.99999);
    }
    expect(b.triangleCount).toBe(roundSides(0.3, 8) * 4);
  });

  it('un poste de 4 lados sigue siendo cuadrado y `faceted` respeta el hexágono', () => {
    const b = new GeoBuilder();
    b.cylinder(0, 0, 0, 0.3, 0.3, 1, 4, '#fff');
    expect(b.triangleCount).toBe(16);
    const g = b.build();
    for (let i = 0; i < b.vertexCount; i++) expect(vec(g.getAttribute('normal'), i).dot(faceNormal(g.getAttribute('position'), i))).toBeCloseTo(1, 5);
    const h = new GeoBuilder();
    h.cylinder(0, 0, 0, 0.3, 0.3, 1, 6, '#fff', { faceted: true });
    expect(h.triangleCount).toBe(24);
  });

  it('caja biselada: misma envolvente, caras grandes con su normal exacta y bisel que interpola', () => {
    const b = new GeoBuilder();
    b.bevel = 0.05;
    b.box(0, 0, 0, 1, 2, 0.5, { all: '#ff0000', py: '#00ff00' });
    expect(b.triangleCount).toBe(44);
    const g = b.build();
    expect(g.boundingBox!.min.toArray()).toEqual([0, 0, 0]);
    expect(g.boundingBox!.max.toArray()).toEqual([1, 2, 0.5]);
    const n = g.getAttribute('normal');
    // todas las normales son la de una de las seis caras: en el bisel cambian de un lado a otro
    for (let i = 0; i < n.count; i++) expect(Math.max(Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i)))).toBeCloseTo(1, 6);
    for (let i = 0; i < 36; i++) expect(vec(n, i).dot(faceNormal(g.getAttribute('position'), i))).toBeCloseTo(1, 6);
    // sin bisel, con `skip` o demasiado fina: la caja de siempre
    for (const f of [(q: GeoBuilder) => q.box(0, 0, 0, 1, 1, 1, '#fff', { ny: true }), (q: GeoBuilder) => q.box(0, 0, 0, 1, 1, 0.004, '#fff')]) {
      const q = new GeoBuilder();
      q.bevel = 0.05;
      f(q);
      expect(q.triangleCount).toBeLessThanOrEqual(12);
    }
    b.clear();
    expect(b.bevel).toBe(0);
  });

  it('appendGeometry conserva las normales de origen (también con espejo) y calcula las que faltan', () => {
    const sph = new THREE.SphereGeometry(1, 16, 10);
    for (const s of [1, -1]) {
      const b = new GeoBuilder();
      b.appendGeometry(sph, new THREE.Matrix4().makeScale(s * 2, 1, 0.5), '#fff');
      checkCoherent(b.build(), 0.5);
      const g = b.build();
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      // normal exacta de un elipsoide: gradiente de x²/a² + y²/b² + z²/c²
      for (let i = 0; i < p.count; i++) expect(vec(n, i).dot(new THREE.Vector3(p.getX(i) / 4, p.getY(i), p.getZ(i) / 0.25).normalize())).toBeGreaterThan(0.999);
    }
    const bare = flat(new THREE.BoxGeometry(1, 1, 1));
    const b = new GeoBuilder();
    b.appendGeometry(bare);
    checkCoherent(b.build(), 0.999);
  });

  it('lo mate (telas) viaja en el largo de la normal: sobrevive a appendGeometry y a la fusión', () => {
    const cloth = flat(new THREE.BoxGeometry(1, 1, 1));
    smoothByCrease(cloth);
    const cn = cloth.getAttribute('normal');
    for (let i = 0; i < cn.count; i++) cn.setXYZ(i, cn.getX(i) * MATTE_NORMAL, cn.getY(i) * MATTE_NORMAL, cn.getZ(i) * MATTE_NORMAL);
    const b = new GeoBuilder();
    b.appendGeometry(cloth, new THREE.Matrix4().makeScale(2, 1, 0.5));
    const shiny = b.build().getAttribute('position').count;
    b.appendGeometry(new THREE.SphereGeometry(1, 8, 6));
    const baked = bakeParts([{ geo: b.build(), yaw: 0.7, x: 3 }]).geo!;
    const n = baked.getAttribute('normal');
    for (let i = 0; i < n.count; i++) expect(vec(n, i).length()).toBeCloseTo(i < shiny ? MATTE_NORMAL : 1, 4);
  });
});
