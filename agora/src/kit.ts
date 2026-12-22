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
    case 'paja': return 0.8 + hash3(Math.floor(y * 6), Math.floor(u * 3), 5) * 0.2;
    case 'teja': { const r = Math.floor(y * 4.5); return 0.78 + (r % 2 ? 0.13 : 0) + hash3(r, Math.floor(u * 3.5), 6) * 0.08; }
    case 'losa': return 0.78 + hash3(Math.floor(y * 3), Math.floor(u * 2), 7) * 0.22;
    case 'ramas': return 0.72 + hash3(Math.floor(y * 5), Math.floor(u * 4), 8) * 0.28;
    case 'hormigon': { const r = Math.floor(y * 0.95); return 0.86 + (r % 2 ? 0.05 : 0) + hash3(r, Math.floor(u * 0.6), 9) * 0.06; }
    case 'cristal': { const r = Math.floor(y * 1.9), c = Math.floor(u * 1.4); return 0.72 + ((r + c) % 2 ? 0.1 : 0) + hash3(r, c, 10) * 0.14; }
    case 'chapa': return 0.8 + (Math.floor(u * 4.5) % 2 ? 0.12 : 0) + hash3(Math.floor(u * 4.5), 0, 11) * 0.05;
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
    for (let i = 0; i + 2 < pos.count; i += 3) {
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
      const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
      const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      const k = shade(pat, cx, cy, cz);
      for (let v = 0; v < 3; v++) { const o = (i + v) * 3; col[o] = c.r * k; col[o + 1] = c.g * k; col[o + 2] = c.b * k; }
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
