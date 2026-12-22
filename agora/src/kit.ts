// El juego de piezas de la arquitectura: colores, texturas por facetas y el ensamblado en una sola malla.
// Lo usan los edificios por fuera (render) y por dentro (interior).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Wall, Roof } from './design';

export const STONE = 0x8d887d, WOOD = 0x6d5236, DOOR = 0x5a3d24, COLUMN = 0xe2d9c3, IRON = 0x2f2f33, GOLD = 0xe3c074, STEEL = 0x9aa3ab;
export const WALL_COLOR: Record<Wall, number> = { madera: 0x7b5a3a, tabla: 0xb38b5d, adobe: 0xc9a173, piedra: 0xa8a397, ladrillo: 0xa9583c, hormigon: 0xbab6ad, cristal: 0x5f8aa3 };
export const ROOF_COLOR: Record<Roof, number> = { ramas: 0x5d4a2e, paja: 0xc9b267, tablas: 0x7a5a38, teja: 0xb5532f, losa: 0x6d6e70, chapa: 0x8c939b, terraza: 0x9a968e, solar: 0x22344f };
export type Pat = 'troncos' | 'tablas' | 'piedra' | 'ladrillo' | 'adobe' | 'liso' | 'paja' | 'teja' | 'losa' | 'ramas' | 'hormigon' | 'cristal' | 'chapa' | 'solar';
export const WALL_PAT: Record<Wall, Pat> = { madera: 'troncos', tabla: 'tablas', adobe: 'adobe', piedra: 'piedra', ladrillo: 'ladrillo', hormigon: 'hormigon', cristal: 'cristal' };
export const ROOF_PAT: Record<Roof, Pat> = { ramas: 'ramas', paja: 'paja', tablas: 'tablas', teja: 'teja', losa: 'losa', chapa: 'chapa', terraza: 'hormigon', solar: 'solar' };
export const WALL_DEN: Record<Wall, number> = { madera: 1.4, tabla: 2.2, adobe: 1.2, piedra: 1.6, ladrillo: 2.6, hormigon: 1.3, cristal: 2.4 };
export const MODERN = (w: Wall) => w === 'hormigon' || w === 'cristal';

// ------------------------------------------------------- texturas por facetas
export const hash3 = (a: number, b: number, c: number) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1013904223);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** Variación de tono por faceta: hileras de troncos, sillares de piedra, ladrillos, tejas, paja… */
export function shade(p: Pat, x: number, y: number, z: number): number {
  const u = x + z;
  switch (p) {
    case 'troncos': { const r = Math.floor(y * 3.2); return 0.76 + (r % 2 ? 0.17 : 0) + hash3(r, Math.floor(u * 0.7), 1) * 0.07; }
    case 'tablas': return 0.84 + hash3(Math.floor(u * 2.2), Math.floor(y * 0.8), 2) * 0.16;
    case 'piedra': { const r = Math.floor(y * 2.2); return 0.76 + hash3(r, Math.floor(u * 1.3 + (r % 2) * 0.5), 3) * 0.24; }
    case 'ladrillo': { const r = Math.floor(y * 5); return 0.8 + (r % 2 ? 0.07 : 0) + hash3(r, Math.floor(u * 2.6 + (r % 2) * 0.5), 4) * 0.13; }
    case 'adobe': return 0.9 + Math.sin(x * 2.1 + y * 1.3) * Math.sin(z * 1.7 - y * 2.3) * 0.07;
    case 'paja': { const r = Math.floor(y * 6); return 0.86 + hash3(r, 0, 5) * 0.08 + hash3(r, Math.floor(u * 1.5), 5) * 0.04; }
    case 'teja': { const r = Math.floor(y * 4.5); return 0.8 + (r % 2 ? 0.11 : 0) + hash3(r, Math.floor(u * 3.5), 6) * 0.04; }
    case 'losa': { const r = Math.floor(y * 3); return 0.86 + hash3(r, 0, 7) * 0.08 + hash3(r, Math.floor(u * 1.2), 7) * 0.04; }
    case 'ramas': { const r = Math.floor(y * 5); return 0.8 + hash3(r, 0, 8) * 0.1 + hash3(r, Math.floor(u * 2), 8) * 0.06; }
    case 'hormigon': { const r = Math.floor(y * 0.95); return 0.86 + (r % 2 ? 0.05 : 0) + hash3(r, Math.floor(u * 0.6), 9) * 0.06; }
    case 'cristal': { const r = Math.floor(y * 1.9), c = Math.floor(u * 1.4); return 0.72 + ((r + c) % 2 ? 0.1 : 0) + hash3(r, c, 10) * 0.14; }
    case 'chapa': return 0.84 + (Math.floor(u * 4.5) % 2 ? 0.06 : 0) + hash3(Math.floor(u * 4.5), 0, 11) * 0.04;
    case 'solar': { const r = Math.floor(y * 3), c = Math.floor(u * 3); return 0.7 + ((r + c) % 2 ? 0.16 : 0); }
    default: return 1;
  }
}
export function tintHue(color: number, hue: number, amount: number): number {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL((hsl.h + (hue - 0.5) * amount + 1) % 1, hsl.s, hsl.l);
  return c.getHex();
}

/** Juego de piezas: se colorea cada faceta según su material y todo se funde en una sola malla. */
export class Kit {
  parts: THREE.BufferGeometry[] = [];
  wins: THREE.BufferGeometry[] = [];
  /** Si está, descarta las piezas cuyo centro cae donde dice (lo que quedaría flotando en un corte). */
  clip: ((x: number, y: number, z: number) => boolean) | null = null;
  add(geo: THREE.BufferGeometry, color: number, pat: Pat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, win = false) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
    if (this.clip) {
      g.computeBoundingBox();
      const c = g.boundingBox!.getCenter(new THREE.Vector3());
      if (this.clip(c.x, c.y, c.z)) { g.dispose(); return; }
    }
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    g.clearGroups();
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color(color);
    // el tono sale del centro de la caja de cada cuadro (los dos triángulos que comparten un lado y están en el mismo
    // plano) o del triángulo suelto: si cada mitad saliera de otro tono, techos y paredes parecerían papel arrugado
    const T = Math.floor(pos.count / 3);
    const nrm = (t: number, out: number[]) => {
      const i = t * 3;
      const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
      const bx = pos.getX(i + 1) - ax, by = pos.getY(i + 1) - ay, bz = pos.getZ(i + 1) - az;
      const cx = pos.getX(i + 2) - ax, cy = pos.getY(i + 2) - ay, cz = pos.getZ(i + 2) - az;
      const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx, L = Math.hypot(nx, ny, nz) || 1;
      out[0] = nx / L; out[1] = ny / L; out[2] = nz / L;
    };
    const same = (i: number, j: number) => Math.abs(pos.getX(i) - pos.getX(j)) < 1e-5 && Math.abs(pos.getY(i) - pos.getY(j)) < 1e-5 && Math.abs(pos.getZ(i) - pos.getZ(j)) < 1e-5;
    const quad = (t: number) => {
      let shared = 0;
      for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++) if (same(t * 3 + u, t * 3 + 3 + v)) { shared++; break; }
      if (shared < 2) return false;
      const n0: number[] = [], n1: number[] = [];
      nrm(t, n0); nrm(t + 1, n1);
      return n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] > 0.999;
    };
    for (let t = 0; t < T;) {
      const n = t + 1 < T && quad(t) ? 2 : 1;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let v = t * 3; v < (t + n) * 3; v++) {
        const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      const k = shade(pat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      for (let v = t * 3; v < (t + n) * 3; v++) { const o = v * 3; col[o] = c.r * k; col[o + 1] = c.g * k; col[o + 2] = c.b * k; }
      t += n;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    (win ? this.wins : this.parts).push(g);
  }
  build(): { body: THREE.BufferGeometry; wins: THREE.BufferGeometry | null } {
    const body = mergeGeometries(this.parts, false)!;
    const wins = this.wins.length ? mergeGeometries(this.wins, false)! : null;
    for (const g of [...this.parts, ...this.wins]) g.dispose();
    body.computeBoundingSphere();
    return { body, wins };
  }
}

export const box = (w: number, h: number, d: number, den = 1.5) => new THREE.BoxGeometry(w, h, d,
  Math.max(1, Math.round(w * den)), Math.max(1, Math.round(h * den * 1.3)), Math.max(1, Math.round(d * den)));
