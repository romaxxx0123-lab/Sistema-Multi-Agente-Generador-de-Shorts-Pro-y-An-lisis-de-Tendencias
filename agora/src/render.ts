// Presentación 3D: isla estilizada, ciclo día/noche, figuras instanciadas y arquitectura procedural.
// Cada diseño que inventan los agentes se convierte en un modelo la primera vez que alguien lo construye.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { MAP, WORLD, TILE, clamp, lerp, fbm, hourOf, isNight, TICKS_PER_DAY, TICKS_PER_YEAR } from './core';
import { LANDING } from './landing';
import { COATS } from './animals';
import { CEM, type Gathering } from './events';
import { Sim } from './sim';
import { ageYears } from './agent';
import { Structure, deliveredFrac } from './structures';
import { Design, Wall, Roof } from './design';
import type { Res, World } from './world';
import { STONE, WOOD, DOOR, COLUMN, IRON, GOLD, STEEL, WALL_COLOR, ROOF_COLOR, Pat, WALL_PAT, ROOF_PAT, WALL_DEN, MODERN, hash3, tintHue, Kit, box } from './kit';
import { nearBuilding, type Bote } from './boats';
import { occupancy, spotWorld, buildRoom, roomKey, toLocal, Room, Pose, WOOL, type Place } from './interior';
import { Walls, destOf } from './walls';
import type { Agent } from './agent';
import type { Dog } from './animals';
import { bedridden } from './events';
import type { Item, SKind } from './economy';

const TINTS = [0x8d5a3b, 0x6b7f8f, 0x8a7f5c, 0x7a5b6e, 0x5f7a5e, 0x9a6b4a, 0x4f5f78, 0x7d7468];
/** Lo que se hace con los brazos (talar, picar, construir, cavar, fabricar…). */
const WORK_OPS = new Set(['talar', 'minar', 'obrar', 'cavar', 'excavar', 'fabricar', 'turno', 'forrajear', 'hierba', 'recoger', 'reformar', 'atizar', 'rebuscar']);
// lo que la gente tiene en la mano o lleva encima: la herramienta del trabajo que está haciendo o la carga que lleva
type Gear = '' | 'hacha' | 'hachaP' | 'pico' | 'mazo' | 'pala' | 'martillo' | 'azada' | 'canasta' | 'balde' | 'lanza' | 'palo' | 'troncos' | 'bloques' | 'bolsa' | 'paja' | 'caña' | 'sarta';
const TURNO_TOOL: Partial<Record<SKind, Gear>> = { granja: 'azada', fragua: 'martillo', taller: 'martillo', fabrica: 'martillo', horno: 'pala', panaderia: 'pala' };
const BLOCK_ITEMS: [Item, number][] = [['piedra', 0x9a958a], ['ladrillo', 0xa9583c], ['teja', 0xb5532f], ['adobe', 0xc9a173], ['mineral', 0x7d5a46],
  ['hierro', 0x6e737a], ['acero', 0x8a9098], ['vidrio', 0x9cc4d4], ['cemento', 0xbab6ad], ['arena', 0xd9c79a], ['barro', 0x7a5a3c]];
const HANDLE = 0x7a5634, IRONC = 0x8d939a, STONEC = 0x8a8478;
export type Hit = 'hacha' | 'pico' | 'martillo' | 'pala' | 'agua';
const HIT_OF: Partial<Record<Gear, Hit>> = { hacha: 'hacha', hachaP: 'hacha', pico: 'pico', mazo: 'pico', martillo: 'martillo', pala: 'pala', azada: 'pala' };
const HAUL_OPS = new Set(['entregar', 'guardar', 'abastecer', 'vender', 'regalar', 'soltar']);   // pasos que llevan la carga a algún lado
const HAIR = [0x2b1d14, 0x3d2a1c, 0x1a1512, 0x6b4a2e, 0xb08a4e, 0x8a3e22];
const AX = new THREE.Vector3(1, 0, 0);          // el eje de los hombros y las caderas (la figura mira hacia +Z)
// la marejada de la tormenta: olas largas que corren con el viento. La misma cuenta en la placa (para el agua) y acá
// (para lo que flota: botes, gente nadando), así suben y bajan juntos
const SWELL_GLSL = `float swellV(vec2 p, float t, vec2 wd){ float a = dot(p, wd), b = dot(p, vec2(-wd.y, wd.x));
  return 0.55 * sin(a * 0.11 - t * 1.25 + sin(b * 0.035) * 1.4) + 0.3 * sin(a * 0.23 + b * 0.07 - t * 1.9); }`;
const SWELL_H = 0.65;                            // cuánto sube y baja el agua con la tormenta entera
function swellV(x: number, z: number, t: number, dx: number, dz: number): number {
  const a = x * dx + z * dz, b = -x * dz + z * dx;
  return 0.55 * Math.sin(a * 0.11 - t * 1.25 + Math.sin(b * 0.035) * 1.4) + 0.3 * Math.sin(a * 0.23 + b * 0.07 - t * 1.9);
}

/** Techo a dos aguas: prisma con la cumbrera a lo largo de x, subdividido para que se vean las hileras. */
function prism(len: number, halfDepth: number, height: number, steps = 5): THREE.BufferGeometry {
  const sh = new THREE.Shape();
  sh.moveTo(-halfDepth, 0);
  for (let i = 1; i <= steps; i++) sh.lineTo(-halfDepth + (halfDepth * i) / steps, (height * i) / steps);
  for (let i = 1; i <= steps; i++) sh.lineTo((halfDepth * i) / steps, height - (height * i) / steps);
  const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: false, steps: Math.max(1, Math.round(len * 1.2)) });
  g.translate(0, 0, -len / 2);
  g.rotateY(Math.PI / 2);
  return g;
}
/** Un cono partido en hileras. El ConeGeometry de three (r169) con más de una hilera se saltea la mitad de los
 *  triángulos de cada hilera (sólo los arma si el radio de arriba es mayor que cero): los techos quedaban con agujeros
 *  en estrella por donde se veía la madera de abajo. Con una punta de radio mínimo sale entero. */
function cone(r: number, h: number, seg: number, rows: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(1e-4, r, h, seg, rows);
}
/** Techo a cuatro aguas: pirámide de base rectangular. */
function pyramid(w: number, d: number, h: number): THREE.BufferGeometry {
  const g = cone(Math.SQRT2, h, 4, 4);
  g.rotateY(Math.PI / 4);
  g.scale(w / 2, 1, d / 2);
  return g;
}

function roof(k: Kit, d: Design, W: number, D: number, top: number, c: number, pat: Pat) {
  const ov = 0.35;
  switch (d.shape) {
    case 'conico': { const r = Math.max(W, D) * 0.74, h = Math.max(1.9, r * 0.62); k.add(cone(r, h, 14, 3), c, pat, 0, top + h / 2, 0); break; }
    case 'dosaguas': k.add(prism(W + ov * 2, D / 2 + ov, 0.55 * D + 0.4), c, pat, 0, top, 0); break;
    case 'cuatroaguas': { const h = 0.5 * Math.min(W, D) + 0.5; k.add(pyramid(W + ov * 2, D + ov * 2, h), c, pat, 0, top + h / 2, 0); break; }
    case 'plano': {
      const roofC = d.roof === 'solar' ? 0x9a968e : c, roofP: Pat = d.roof === 'solar' ? 'hormigon' : pat;
      k.add(box(W + 0.3, 0.25, D + 0.3, 1.5), roofC, roofP, 0, top + 0.12, 0);
      const rims: [number, number, number, number][] = [[0, D / 2 + 0.1, W + 0.3, 0.2], [0, -D / 2 - 0.1, W + 0.3, 0.2], [W / 2 + 0.1, 0, 0.2, D + 0.3], [-W / 2 - 0.1, 0, 0.2, D + 0.3]];
      for (const [px, pz, w, dd] of rims) k.add(box(w, 0.45, dd, 1.5), roofC, roofP, px, top + 0.45, pz);
      if (d.roof === 'solar') {                                      // filas de paneles inclinados hacia el sol
        const rows = Math.max(1, Math.floor(D / 1.3));
        for (let i = 0; i < rows; i++) k.add(box(W * 0.8, 0.06, 0.95, 1), c, 'solar', 0, top + 0.55, -D / 2 + 0.75 + i * 1.3, -0.45, 0, 0);
      }
      break;
    }
    case 'cupula': {
      const r = Math.min(W, D) * 0.46;
      k.add(box(W + 0.2, 0.3, D + 0.2, 1.5), c, pat, 0, top + 0.15, 0);
      k.add(new THREE.CylinderGeometry(r * 0.95, r, 0.6, 16), WALL_COLOR[d.wall], WALL_PAT[d.wall], 0, top + 0.6, 0);
      k.add(new THREE.SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), c, pat, 0, top + 0.9, 0);
      k.add(new THREE.ConeGeometry(0.12, 0.7, 6), GOLD, 'liso', 0, top + 0.9 + r + 0.3, 0);
      break;
    }
  }
}

/** Lo que delata el oficio de un edificio: banco y yunque, surcos, horno de pan, toldos, bandera… */
function functional(k: Kit, d: Design, W: number, D: number, top: number) {
  const fx = W / 2, fz = D / 2;
  switch (d.kind) {
    case 'taller':
      k.add(box(1.4, 0.8, 0.7, 1.5), WOOD, 'tablas', fx + 1.1, 0.4, fz - 0.3);
      k.add(new THREE.CylinderGeometry(0.28, 0.32, 0.55, 8), WOOD, 'troncos', fx + 1.0, 0.28, fz + 0.9);
      k.add(box(0.5, 0.22, 0.24, 1), IRON, 'liso', fx + 1.0, 0.66, fz + 0.9);
      break;
    case 'granja':
      for (let i = 0; i < 14; i++) k.add(box(0.32, 0.55, 3.2, 1.5), i % 2 ? 0x9aa84a : 0xc8b45a, 'paja', -W / 2 + 0.3 + (i % 7) * 0.8, 0.27, -(D / 2 + 2.2 + Math.floor(i / 7) * 3.6));
      for (let i = 0; i < 6; i++) k.add(box(0.1, 0.9, 0.1, 1), WOOD, 'liso', -W / 2 - 0.4 + (i * (W + 0.8)) / 5, 0.45, -(D / 2 + 0.5));
      k.add(box(W + 0.9, 0.08, 0.08, 1), WOOD, 'liso', 0, 0.75, -(D / 2 + 0.5));
      break;
    case 'panaderia':
      k.add(new THREE.SphereGeometry(1.0, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0xb59a7a, 'adobe', fx + 1.2, 0, 0);
      k.add(box(0.5, 0.45, 0.2, 1), 0x1d1410, 'liso', fx + 1.2, 0.3, 0.95);
      break;
    case 'botica':
      k.add(box(0.75, 0.75, 0.07, 1), 0x3f9e8a, 'liso', -W * 0.3, 1.75, fz + 0.06);
      k.add(box(0.12, 0.5, 0.08, 1), 0xf0ead8, 'liso', -W * 0.3, 1.75, fz + 0.1);
      k.add(box(0.5, 0.12, 0.08, 1), 0xf0ead8, 'liso', -W * 0.3, 1.75, fz + 0.1);
      break;
    case 'mercado':
      for (const sx of [-1, 1]) {
        k.add(box(1.8, 0.9, 1.0, 1.5), WOOD, 'tablas', sx * W * 0.3, 0.45, fz + 1.8);
        k.add(box(2.1, 0.08, 1.5, 2), sx > 0 ? 0xa8514a : 0x4a6fa8, 'liso', sx * W * 0.3, 2.0, fz + 1.8, 0.15);
        for (const px of [-0.9, 0.9]) k.add(box(0.1, 2.0, 0.1, 1), WOOD, 'liso', sx * W * 0.3 + px, 1.0, fz + 2.4);
        for (let i = 0; i < 3; i++) k.add(box(0.35, 0.25, 0.35, 1), [0xc0392b, 0xd4a017, 0x6c8c3c][i], 'liso', sx * W * 0.3 - 0.5 + i * 0.5, 1.02, fz + 1.8);
      }
      break;
    case 'almacen':
      k.add(box(1.4, 1.7, 0.12, 2), DOOR, 'tablas', W * 0.22, 1.1, fz + 0.04);
      for (let i = 0; i < 3; i++) k.add(new THREE.CylinderGeometry(0.3, 0.3, 0.75, 10), 0x7a5532, 'tablas', fx + 0.6, 0.38, -fz + 0.6 + i * 0.75);
      break;
    case 'ayuntamiento':
      k.add(new THREE.CylinderGeometry(0.06, 0.06, 4.2, 6), IRON, 'liso', fx - 0.4, top + 2.1, fz - 0.4);
      k.add(box(1.0, 0.6, 0.04, 1), 0xb03a2e, 'liso', fx + 0.1, top + 3.8, fz - 0.4);
      break;
    case 'horno':
      k.add(new THREE.SphereGeometry(1.3, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2), 0xa0664a, 'ladrillo', fx + 1.5, 0, 0);
      k.add(box(0.6, 0.55, 0.2, 1), 0x1d1410, 'liso', fx + 1.5, 0.35, 1.25);
      k.add(box(0.4, 1.0, 0.4, 2), 0x7a5a48, 'ladrillo', fx + 1.5, 1.5, -0.3);
      break;
    case 'fragua':
      k.add(box(1.1, 0.8, 0.9, 1.5), 0x5d5a55, 'piedra', fx + 1.1, 0.4, 0.4);
      k.add(box(0.7, 0.12, 0.5, 1), 0xff7a2a, 'liso', fx + 1.1, 0.86, 0.4);
      k.add(new THREE.CylinderGeometry(0.28, 0.32, 0.5, 8), WOOD, 'troncos', fx + 1.1, 0.25, fz + 1.0);
      k.add(box(0.55, 0.24, 0.26, 1), IRON, 'liso', fx + 1.1, 0.62, fz + 1.0);
      break;
    case 'escuela':
      // campana en el techo y pizarrón junto a la puerta: se reconoce de lejos
      for (const sx of [-0.45, 0.45]) k.add(box(0.12, 1.3, 0.12, 1), WOOD, 'liso', sx, top + 0.65, 0);
      k.add(box(1.1, 0.14, 0.18, 1), WOOD, 'liso', 0, top + 1.32, 0);
      k.add(new THREE.ConeGeometry(0.32, 0.5, 12, 1, true), 0xb08a3c, 'liso', 0, top + 1.0, 0);
      k.add(box(1.2, 0.8, 0.06, 1), 0x2f4a3a, 'liso', -W * 0.28, 1.5, fz + 0.05);
      k.add(box(1.32, 0.08, 0.08, 1), WOOD, 'liso', -W * 0.28, 1.08, fz + 0.08);
      break;
    case 'universidad': {
      // la torre del reloj
      const th = 5.2;
      k.add(box(1.5, th, 1.5, 1.4), WALL_COLOR[d.wall], WALL_PAT[d.wall], 0, top + th / 2 - 0.3, -D * 0.15);
      k.add(pyramid(1.9, 1.9, 1.4), ROOF_COLOR.teja, 'teja', 0, top + th + 0.4, -D * 0.15);
      for (const sz of [1, -1]) k.add(new THREE.CylinderGeometry(0.46, 0.46, 0.06, 16), 0xf0e6cc, 'liso', 0, top + th - 1.2, -D * 0.15 + sz * 0.78, Math.PI / 2, 0, 0);
      k.add(box(0.05, 0.36, 0.04, 1), IRON, 'liso', 0, top + th - 1.08, -D * 0.15 + 0.82);
      break;
    }
    case 'fabrica':
      // las chimeneas (el humo se dibuja aparte, mientras trabaja) y el portón
      for (const sx of [-1, 1]) {
        k.add(new THREE.CylinderGeometry(0.42, 0.62, 10, 12, 4), 0x8e4b36, 'ladrillo', sx * W * 0.3, top + 4.6, -D * 0.25);
        k.add(new THREE.CylinderGeometry(0.5, 0.5, 0.3, 12), 0x3a3634, 'liso', sx * W * 0.3, top + 9.6, -D * 0.25);
      }
      k.add(box(1.8, 1.9, 0.12, 1.2), 0x4a4f55, 'chapa', W * 0.2, 0.25 + 0.95, fz + 0.05);
      for (let i = 0; i < 3; i++) k.add(box(0.7, 0.7, 0.7, 1), 0x8a6a44, 'tablas', fx + 0.7, 0.35 + (i === 2 ? 0.7 : 0), -fz + 0.8 + (i % 2) * 0.8);
      break;
    case 'usina': {
      // la torre de enfriamiento y los transformadores
      const cx = fx + 3.0;
      k.add(new THREE.CylinderGeometry(1.6, 2.4, 4.2, 18, 3, true), 0xcfcbc2, 'hormigon', cx, 2.1, 0);
      k.add(new THREE.CylinderGeometry(1.9, 1.6, 2.4, 18, 2, true), 0xcfcbc2, 'hormigon', cx, 5.4, 0);
      for (let i = 0; i < 3; i++) {
        k.add(box(0.8, 1.1, 0.8, 1), 0x6b7178, 'liso', -fx - 0.8, 0.55, -fz + 0.6 + i * 1.1);
        k.add(new THREE.CylinderGeometry(0.06, 0.06, 0.8, 6), 0xd8d0b8, 'liso', -fx - 0.8, 1.5, -fz + 0.6 + i * 1.1);
      }
      break;
    }
    case 'hospital':
      // la cruz roja en el frente y el helipuerto en la azotea
      k.add(box(1.1, 1.1, 0.06, 1), 0xf4f1ea, 'liso', -W * 0.28, top - 0.9, fz + 0.06);
      k.add(box(0.26, 0.8, 0.07, 1), 0xc0392b, 'liso', -W * 0.28, top - 0.9, fz + 0.1);
      k.add(box(0.8, 0.26, 0.07, 1), 0xc0392b, 'liso', -W * 0.28, top - 0.9, fz + 0.1);
      if (d.shape === 'plano') {
        k.add(new THREE.CylinderGeometry(Math.min(W, D) * 0.34, Math.min(W, D) * 0.34, 0.06, 20), 0x4a4d50, 'liso', 0, top + 0.3, 0);
        for (const sx of [-0.32, 0.32]) k.add(box(0.12, 0.02, 0.9, 1), 0xf4f1ea, 'liso', sx, top + 0.34, 0);
        k.add(box(0.64, 0.02, 0.12, 1), 0xf4f1ea, 'liso', 0, top + 0.34, 0);
      }
      break;
    case 'laboratorio': {
      // la antena parabólica en la azotea
      const dish = new THREE.SphereGeometry(1.1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 3.2);
      k.add(dish, 0xe8e8e8, 'liso', W * 0.18, top + 1.6, 0, -0.9, 0.5, 0);
      k.add(new THREE.CylinderGeometry(0.1, 0.16, 1.4, 8), STEEL, 'liso', W * 0.18, top + 0.8, 0);
      k.add(new THREE.CylinderGeometry(0.04, 0.04, 2.6, 6), STEEL, 'liso', -W * 0.3, top + 1.4, -D * 0.2);
      break;
    }
    case 'choza':
      if (d.size === 1) for (let i = 0; i < 4; i++) {
        k.add(new THREE.CylinderGeometry(0.12, 0.12, 1.3, 6), WOOD, 'troncos', fx + 0.4, 0.14 + (i % 2) * 0.22, -fz + 0.4 + Math.floor(i / 2) * 0.26, 0, 0, Math.PI / 2);
      }
      break;
    default: break;
  }
}

/** El arquitecto del juego: de un diseño (datos) a una malla. Se hace una vez por diseño. */
/** cut: el corte para ver por dentro, en esa planta (-1: entero). Las plantas de abajo quedan enteras; de ahí para
 *  arriba no hay paredes, techo ni plantas: lo de adentro lo pone el interior. */
function designGeometry(d: Design, cut = -1) {
  const k = new Kit();
  const wallC = tintHue(WALL_COLOR[d.wall], d.hue, 0.04), roofC = tintHue(ROOF_COLOR[d.roof], d.hue, 0.08);
  const wpat = WALL_PAT[d.wall], rpat = ROOF_PAT[d.roof];
  if (d.kind === 'pozo') {
    const r = 1.0 + d.size * 0.25;
    k.add(new THREE.CylinderGeometry(r, r + 0.15, 0.95, 14, 2), wallC, wpat, 0, 0.47, 0);
    k.add(new THREE.CylinderGeometry(r - 0.2, r - 0.2, 0.08, 14), 0x2d5f7d, 'liso', 0, 0.9, 0);
    for (const sx of [-1, 1]) k.add(box(0.16, 2.1, 0.16, 1), WOOD, 'liso', sx * (r - 0.05), 1.05, 0);
    k.add(box(2 * r + 0.3, 0.16, 0.16, 1), WOOD, 'liso', 0, 2.1, 0);
    k.add(new THREE.CylinderGeometry(0.14, 0.12, 0.35, 8), 0x5a4030, 'tablas', 0, 1.7, 0);
    return k.build();
  }
  if (d.kind === 'monumento') {
    const s = 0.8 + d.size * 0.35, h = 7 * s;
    k.add(box(4.2 * s, 0.6, 4.2 * s, 1.2), STONE, 'piedra', 0, 0.3, 0);
    k.add(box(3.2 * s, 0.5, 3.2 * s, 1.2), wallC, wpat, 0, 0.85, 0);
    const ob = new THREE.CylinderGeometry(0.22 * s, 0.85 * s, h, 4, 6); ob.rotateY(Math.PI / 4);
    k.add(ob, wallC, wpat, 0, 1.1 + h / 2, 0);
    k.add(new THREE.OctahedronGeometry(0.45 * s), GOLD, 'liso', 0, 1.1 + h + 0.35 * s, 0);
    for (let i = 0; i < d.columns; i++) {
      const a = Math.PI / 4 + (i / d.columns) * Math.PI * 2;
      k.add(new THREE.CylinderGeometry(0.16, 0.2, 2.6, 8), COLUMN, 'piedra', Math.cos(a) * 2.6 * s, 2.4, Math.sin(a) * 2.6 * s);
    }
    return k.build();
  }
  if (d.kind === 'torre') {
    // la antena: un reticulado de acero que se afina hacia arriba, sobre una base
    k.add(box(4.0, 0.6, 4.0, 1.2), wallC, wpat, 0, 0.3, 0);
    const Ht = 24, L0 = 1.6, L1 = 0.28;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const x0 = sx * L0, z0 = sz * L0, x1 = sx * L1, z1 = sz * L1;
      const len = Math.hypot(x1 - x0, Ht, z1 - z0), g = box(0.14, len, 0.14, 1);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x1 - x0, Ht, z1 - z0).normalize()));
      k.add(g, STEEL, 'liso', (x0 + x1) / 2, 0.6 + Ht / 2, (z0 + z1) / 2);
    }
    for (let y = 2; y < Ht; y += 2.6) {                              // los travesaños
      const w = 2 * (L0 + (L1 - L0) * (y / Ht));
      for (const sz of [-1, 1]) k.add(box(w, 0.08, 0.08, 1), STEEL, 'liso', 0, 0.6 + y, sz * w / 2);
      for (const sx of [-1, 1]) k.add(box(0.08, 0.08, w, 1), STEEL, 'liso', sx * w / 2, 0.6 + y, 0);
    }
    k.add(box(1.0, 0.18, 1.0, 1), STEEL, 'liso', 0, 0.6 + Ht, 0);
    k.add(new THREE.CylinderGeometry(0.05, 0.05, 3.4, 6), STEEL, 'liso', 0, 0.6 + Ht + 1.7, 0);
    for (const ry of [0, Math.PI / 2]) k.add(box(1.6, 0.4, 0.06, 1), 0xd8d8d8, 'liso', 0, 0.6 + Ht - 2.4, 0, 0, ry, 0);
    return k.build();
  }
  if (d.kind === 'plataforma') {
    // la plataforma de lanzamiento: la losa, la fosa de las llamas y la torre de servicio (el cohete se dibuja aparte)
    k.add(box(10, 0.5, 10, 1.4), wallC, 'hormigon', 0, 0.25, 0);
    k.add(box(3.2, 0.12, 6.5, 1), 0x2a2724, 'liso', 0, 0.52, 1.6);
    const gx = -3.0, Hg = 17;
    for (const [sx, sz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) k.add(box(0.22, Hg, 0.22, 1), 0xb8432f, 'liso', gx + sx, 0.5 + Hg / 2, sz);
    for (let y = 1.5; y < Hg; y += 2.2) {
      k.add(box(1.8, 0.1, 0.1, 1), 0xb8432f, 'liso', gx, 0.5 + y, -0.8); k.add(box(1.8, 0.1, 0.1, 1), 0xb8432f, 'liso', gx, 0.5 + y, 0.8);
      k.add(box(0.1, 0.1, 1.8, 1), 0xb8432f, 'liso', gx - 0.8, 0.5 + y, 0); k.add(box(0.1, 0.1, 1.8, 1), 0xb8432f, 'liso', gx + 0.8, 0.5 + y, 0);
    }
    for (const y of [9, 14]) k.add(box(2.4, 0.3, 0.5, 1), 0xb8432f, 'liso', gx + 2.0, 0.5 + y, 0);   // los brazos que sostienen el cohete
    k.add(box(2.4, 1.4, 1.6, 1.2), 0xd9d6cf, 'hormigon', 3.2, 1.2, -3.4);                  // la sala de control
    k.add(box(2.0, 0.5, 0.06, 1), 0x9fc3d8, 'liso', 3.2, 1.4, -2.58, 0, 0, 0, true);
    return k.build();
  }
  const W = [0, 3.0, 4.4, 6.0][d.size], D = [0, 2.6, 3.6, 4.8][d.size], FH = 2.1, base = 0.25;
  const H = FH * d.floors, top = base + H;
  const modern = MODERN(d.wall), glassWall = d.wall === 'cristal';
  k.add(box(W + 0.4, base, D + 0.4, 1.2), modern ? 0x9a968e : STONE, modern ? 'hormigon' : 'piedra', 0, base / 2, 0);
  for (let f = 0; f < (cut >= 0 ? cut : d.floors); f++) {
    const y0 = base + FH * f;
    k.add(box(W, FH, D, WALL_DEN[d.wall]), wallC, wpat, 0, y0 + FH / 2, 0);
    if (f > 0) k.add(box(W + 0.16, 0.16, D + 0.16, 1), glassWall ? 0x2c3a44 : modern ? 0xd2cdc3 : WOOD, modern ? 'hormigon' : 'tablas', 0, y0, 0);
    const wy = y0 + FH * 0.6;
    if (glassWall) {
      // muro cortina: el piso entero es vidrio en paños; de noche se prenden unos sí y otros no (oficinas, casas)
      const pane = (w: number, h: number, dd: number, x: number, z: number, i: number, face: number) => {
        const lit = hash3(f * 7 + face, i, d.id + 31) < 0.62;
        k.add(box(w, h, dd, 1), lit ? 0xffffff : 0x2a3a48, 'liso', x, y0 + FH * 0.52, z, 0, 0, 0, lit);
      };
      const nW = d.size + 2, nD = d.size + 1;
      for (const sz of [-1, 1]) for (let i = 0; i < nW; i++) pane(W * 0.9 / nW - 0.06, FH * 0.74, 0.06, -W * 0.45 + (W * 0.9 / nW) * (i + 0.5), sz * (D / 2 + 0.03), i, sz + 2);
      for (const sx of [-1, 1]) for (let i = 0; i < nD; i++) pane(0.06, FH * 0.74, D * 0.88 / nD - 0.06, sx * (W / 2 + 0.03), -D * 0.44 + (D * 0.88 / nD) * (i + 0.5), i, sx + 6);
      continue;
    }
    const nF = d.size + (f > 0 ? 1 : 0) + (modern ? 1 : 0);
    for (let i = 0; i < nF; i++) {
      const wx = -W / 2 + (W * (i + 1)) / (nF + 1);
      if (f === 0 && Math.abs(wx) < 0.62) continue;             // ahí va la puerta
      k.add(box(modern ? 0.62 : 0.5, 0.6, 0.08, 1), 0xffffff, 'liso', wx, wy, D / 2 + 0.02, 0, 0, 0, true);
      k.add(box(modern ? 0.7 : 0.62, 0.08, 0.14, 1), modern ? 0xd2cdc3 : WOOD, 'liso', wx, wy - 0.34, D / 2 + 0.05);
      if (modern) k.add(box(0.62, 0.6, 0.08, 1), 0xffffff, 'liso', wx, wy, -D / 2 - 0.02, 0, 0, 0, true);   // y atrás también
    }
    const nS = Math.max(1, d.size - 1);
    for (const sx of [-1, 1]) for (let i = 0; i < nS; i++) {
      k.add(box(0.08, 0.55, 0.45, 1), 0xffffff, 'liso', sx * (W / 2 + 0.02), wy, -D / 2 + (D * (i + 1)) / (nS + 1), 0, 0, 0, true);
    }
  }
  if (cut === 0) { /* la puerta, abierta, la pone el interior */ }
  else if (glassWall) k.add(box(1.2, 1.5, 0.1, 1), 0xffffff, 'liso', 0, base + 0.75, D / 2 + 0.08, 0, 0, 0, true);   // puerta de vidrio
  else {
    k.add(box(0.76, 1.8, 0.1, 2), modern ? 0x3a3f45 : DOOR, modern ? 'liso' : 'tablas', 0, base + 0.9, D / 2 + 0.03);   // pasa una persona parada
    k.add(box(0.96, 0.1, 0.2, 1), modern ? 0xd2cdc3 : WOOD, 'liso', 0, base + 1.85, D / 2 + 0.06);
  }
  if (d.floors >= 6 && cut < 0) {                                              // en la azotea de lo alto: la sala de máquinas y el mástil
    k.add(box(W * 0.36, 1.0, D * 0.36, 1), 0xa9a59c, 'hormigon', W * 0.18, top + 0.75, -D * 0.12);
    k.add(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 6), STEEL, 'liso', -W * 0.25, top + 1.9, D * 0.15);
  }
  if (cut < 0) roof(k, d, W, D, top, roofC, rpat);
  const Hc = cut >= 0 ? FH * cut : H;                                       // en el corte, las columnas llegan hasta la planta abierta
  if (d.columns) {
    if (Hc > 0) {
      for (let i = 0; i < d.columns; i++) {
        const cx = -W / 2 + 0.35 + ((W - 0.7) * i) / (d.columns - 1);
        k.add(new THREE.CylinderGeometry(0.17, 0.21, Hc, 8), COLUMN, 'piedra', cx, base + Hc / 2, D / 2 + 0.9);
      }
      k.add(box(W + 0.4, 0.26, 1.2, 1.5), COLUMN, 'piedra', 0, base + Hc - 0.13, D / 2 + 0.55);
    }
    k.add(box(W + 0.4, 0.14, 1.3, 1), STONE, 'piedra', 0, base + 0.07, D / 2 + 0.6);
  } else if (d.porch) {
    k.add(box(W * 0.75, 0.12, 1.4, 1.5), WOOD, 'tablas', 0, base + 0.06, D / 2 + 0.7);
    if (cut !== 0) {
      for (const sx of [-1, 1]) k.add(box(0.13, 2.0, 0.13, 1), WOOD, 'liso', sx * W * 0.35, base + 1.0, D / 2 + 1.3);
      k.add(box(W * 0.82, 0.08, 1.6, 2), roofC, rpat, 0, base + 2.05, D / 2 + 0.68, 0.2);
    }
  }
  if (cut < 0 && (d.chimney || d.kind === 'panaderia' || d.kind === 'horno' || d.kind === 'fragua')) {
    k.add(box(0.5, 1.9, 0.5, 2.2), 0x8a7f72, 'piedra', -W * 0.28, top + 0.75, -D * 0.2);
  }
  if (cut < 0 && d.orn === 'tallas') k.add(box(W + 0.12, 0.18, D + 0.12, 2), 0x5a3f28, 'tablas', 0, top - 0.12, 0);
  if (cut < 0 && d.orn === 'rejas') {
    const by = d.floors > 1 ? base + FH : base + 0.05;
    k.add(box(W * 0.6, 0.1, 0.7, 1.5), STONE, 'piedra', 0, by, D / 2 + 0.35);
    for (let i = 0; i <= 8; i++) k.add(box(0.04, 0.8, 0.04, 1), IRON, 'liso', -W * 0.3 + (W * 0.6 * i) / 8, by + 0.45, D / 2 + 0.68);
    k.add(box(W * 0.6 + 0.04, 0.05, 0.05, 1), IRON, 'liso', 0, by + 0.85, D / 2 + 0.68);
  }
  if (cut >= 0) { const cy = base + FH * cut + 0.45; k.clip = (x, y, z) => Math.abs(x) < W / 2 + 0.16 && Math.abs(z) < D / 2 + 0.16 && y > cy; }   // lo colgado de las paredes o del techo
  functional(k, d, W, D, top);
  k.clip = null;
  return k.build();
}

const gc2 = new THREE.Color();
/** El color del suelo en un punto (el mismo del terreno y del mapa chico): manchas de pasto tierno, pasto seco y suelo de
 *  bosque, mezclados como en el campo; arena en la orilla; roca en las laderas empinadas y en lo alto (la isla es
 *  templada: no hay nieve). */
export function groundColor(w: World, x: number, z: number, c: THREE.Color): THREE.Color {
  const h = w.heightAt(x, z), slope = w.slopeAt(x, z), seed = w.seed, c2 = gc2;
  const n1 = fbm(x * 0.045, z * 0.045, seed + 11, 3), n2 = fbm(x * 0.13, z * 0.13, seed + 23, 2);
  if (h < 0.35) c.setHex(0xdccda4);
  else if (h < 1.6) c.setHex(0xd2c493).lerp(c2.setHex(0x9aa064), THREE.MathUtils.smoothstep(h, 1.0, 1.6) * 0.5);
  else {
    c.setHex(0x557d3b).lerp(c2.setHex(0x8a8b4e), THREE.MathUtils.smoothstep(n1, 0.5, 0.8) * 0.6);     // seco
    c.lerp(c2.setHex(0x44603a), THREE.MathUtils.smoothstep(n2, 0.55, 0.8) * 0.5);                        // bosque
    if (h > 16) c.lerp(c2.setHex(0x5e7a42), THREE.MathUtils.smoothstep(h, 16, 26) * 0.5);             // pasto de altura
    if (h > 29) c.lerp(c2.setHex(0x8b867b), THREE.MathUtils.smoothstep(h, 29, 36) * 0.7);             // roca pelada, muy arriba
    c.lerp(c2.setHex(0x4d6634), THREE.MathUtils.smoothstep(slope, 0.4, 0.8) * 0.35);                   // la cuesta: pasto más oscuro
    c.lerp(c2.setHex(0x6d685c), THREE.MathUtils.smoothstep(slope, 0.62, 1.15) * 0.85);                 // barranca: roca donde no se puede subir
  }
  return c.offsetHSL(0, 0, (n2 - 0.5) * 0.05);
}

export class Renderer {
  rr: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  cam: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  sky!: THREE.Mesh;
  stars!: THREE.Points;
  clouds!: THREE.InstancedMesh;
  private wearData!: Uint8Array<ArrayBuffer>; private wearTex!: THREE.DataTexture; private wearU!: { tex: THREE.DataTexture; path: THREE.Color; road: THREE.Color; roadOn: number };
  private wearAt = -1;
  private composer: EffectComposer | null = null; private bloom: UnrealBloomPass | null = null;
  private nightGlow = 0;            // cuánto resplandor hay (de noche, las luces se esfuman un poco alrededor)
  private cloudPuffs: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
  water!: THREE.Mesh;
  bodies!: THREE.InstancedMesh;
  hair!: THREE.InstancedMesh; legs!: THREE.InstancedMesh; arms!: THREE.InstancedMesh;
  private fM = new THREE.Matrix4(); private pM = new THREE.Matrix4(); private oM = new THREE.Matrix4();
  private fQ = new THREE.Quaternion(); private pQ = new THREE.Quaternion(); private fE = new THREE.Euler(0, 0, 0, 'YXZ');
  private fV = new THREE.Vector3(); private fS = new THREE.Vector3(); private one = new THREE.Vector3(1, 1, 1);
  dogMesh!: THREE.InstancedMesh;
  heads!: THREE.InstancedMesh;
  props!: THREE.InstancedMesh;   // lo chico del mundo: tumbas, cruces, flores, bolsas caídas, tablas de un naufragio, velas, banderines
  glow!: THREE.InstancedMesh;    // llamitas de vela y farolitos
  flames!: THREE.InstancedMesh;  // un incendio: llamas que se mueven en cada cuadro
  smoke!: THREE.InstancedMesh;
  wisps!: THREE.InstancedMesh;     // el humo de cocina: bollos suaves y medio transparentes
  fireLights: THREE.PointLight[] = [];   // el resplandor del fuego (siempre en escena, apagadas si no hay fuego)
  rain!: THREE.InstancedMesh;     // la lluvia: gotas que caen alrededor de lo que se mira
  private drops: Float32Array = new Float32Array(0);
  rainLevel = 0;                  // cuánto llueve en pantalla (sigue al clima de a poco)
  stormLevel = 0;                 // cuánta tormenta en pantalla: el mar picado, el cielo negro, el viento
  private wdx = 1; private wdz = 0;   // hacia dónde sopla (y corren las olas, las nubes, la lluvia)
  private flash = 0;              // el fogonazo del relámpago en todo el cielo
  private seaP = { y: 0, pitch: 0, roll: 0 };
  sparks!: THREE.InstancedMesh;   // chispas: frutos, inspiración, el golpe del rayo
  private sp = { x: new Float32Array(360), y: new Float32Array(360), z: new Float32Array(360), vx: new Float32Array(360), vy: new Float32Array(360), vz: new Float32Array(360), life: new Float32Array(360), max: new Float32Array(360), col: new Uint32Array(360), n: 0 };
  beacons: [number, number, number][] = [];   // luces rojas en lo alto (antena, rascacielos): titilan de noche
  beaconMesh!: THREE.InstancedMesh;
  rocketMesh!: THREE.Group;       // el cohete en su plataforma; cuando despega, sube con fuego y humo
  private rocketT = -1; private rocketV = 0;
  bolt!: THREE.Group;             // el rayo: unos tramos quebrados, un instante
  private boltT = -1;
  private driftR = new Map<number, { x: number; z: number }>();   // dónde se ve el bote a la deriva (suave)
  boltLight!: THREE.PointLight;
  private fly: { x0: number; z0: number; x1: number; z1: number; d0: number; d1: number; t: number; dur: number } | null = null;
  private propsTick = -1;
  /** La fiesta del desembarco: dónde van los postes de las guirnaldas y la mesa (se calcula una vez por fiesta). */
  private partyAt: { id: number; poles: ([number, number] | null)[]; table: { x: number; z: number; rot: number } | null } | null = null;
  /** Dónde baila cada uno en la ronda, en este cuadro (la ronda gira; las parejas giran sobre sí mismas). */
  private partyPose = new Map<number, { x: number; z: number; face: number; pair: boolean; kid: boolean }>();
  trees!: THREE.InstancedMesh; leaves!: THREE.InstancedMesh; crowns!: THREE.InstancedMesh;
  private windU = { time: { value: 0 }, wind: { value: 1 } };
  rocks!: THREE.InstancedMesh; bushes!: THREE.InstancedMesh; herbs!: THREE.InstancedMesh;
  clay!: THREE.InstancedMesh; sand!: THREE.InstancedMesh;
  ring: THREE.Mesh;
  structGroups = new Map<number, THREE.Group>();
  caves = new Map<number, THREE.Group>();
  designCache = new Map<number, { body: THREE.BufferGeometry; wins: THREE.BufferGeometry | null }>();
  bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  roomMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });   // el edificio abierto: ése no se transparenta
  /** Lo que tapa lo que se mira (árboles, rocas, edificios) se abre a lo largo de la línea de la cámara: cámara, mirada, ancho. */
  seeU = { cam: { value: new THREE.Vector3() }, tgt: { value: new THREE.Vector3() }, r: { value: 0 } };
  private lift = 0;                     // cuánto sube la cámara para ver por encima del edificio que tapa (inclinación extra)
  winOpen = new THREE.MeshBasicMaterial({ color: 0x241c14 });
  winGlass = new THREE.MeshBasicMaterial({ color: 0x8fb4c8 });
  plinthGeo = new THREE.BoxGeometry(1, 1, 1);
  plinthMat = new THREE.MeshLambertMaterial({ color: 0x8d887d, flatShading: true });
  moundMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  dummy = new THREE.Object3D();
  col = new THREE.Color();
  private tmpC = new THREE.Color();
  private sunC = new THREE.Color();
  private moonV = new THREE.Vector3();
  private skyCols = {
    dayTop: new THREE.Color().setHSL(0.6, 0.62, 0.52, THREE.SRGBColorSpace), dayHor: new THREE.Color().setHSL(0.57, 0.45, 0.83, THREE.SRGBColorSpace),
    nightTop: new THREE.Color().setHSL(0.65, 0.55, 0.05, THREE.SRGBColorSpace), nightHor: new THREE.Color().setHSL(0.63, 0.42, 0.1, THREE.SRGBColorSpace),
    duskTop: new THREE.Color().setHSL(0.72, 0.35, 0.3, THREE.SRGBColorSpace), sunHor: new THREE.Color().setHSL(0.06, 0.8, 0.55, THREE.SRGBColorSpace),
  };
  target = new THREE.Vector3();
  yaw = 0.7; pitch = 0.92; dolly = 62;
  follow = 0;
  time = 0;
  fastForward = false;
  alpha = 1;                 // cuánto del paso en curso ya transcurrió: se dibuja a la gente entre un paso y el siguiente
  ctrl = 0;                  // a quién vive el jugador: la cámara lo sigue de cerca, por detrás
  cut = 0; cutFloor = 0;     // el edificio abierto para ver adentro, y en qué planta
  ease: { dolly?: number; pitch?: number; yaw?: number } | null = null;   // la cámara que se acomoda sola (al entrar a una casa)
  private cutSeen = '';
  private room: Room | null = null;
  /** Dónde y cómo está cada uno cuando no está de pie: en su cama, a la mesa, sentado en el suelo; b: cuánto ya se acomodó. */
  private placed = new Map<number, { x: number; z: number; fy: number; sy: number; rot: number; pose: Pose; b: number; st: number; f: number; wool: number }>();
  /** Las paredes para los que caminan: rodean las casas y entran por la puerta. */
  readonly walls: Walls;
  private walkC = new Map<number, { t: number; n: number; p: number; tr: number[] }>();
  private inDoor = new Map<number, number>();
  roomLight = new THREE.PointLight(0xffa860, 0, 10, 1.6);      // el fuego o la lámpara de la pieza abierta
  winIn = new THREE.MeshBasicMaterial({ color: 0xd6e6ef });    // las ventanas vistas de adentro: claras de día, negras de noche
  glowIn = new THREE.MeshBasicMaterial({ vertexColors: true }); // brasas, pantallas, la lámpara
  private cutCache = new Map<string, { body: THREE.BufferGeometry; wins: THREE.BufferGeometry | null }>();
  private blankets!: THREE.InstancedMesh;
  private boatBox!: THREE.InstancedMesh; private boatSail!: THREE.InstancedMesh; private nbb = 0; private nbs = 0;
  private boatM = new THREE.Matrix4(); private partM = new THREE.Matrix4(); private wakeT = new Map<number, number>();
  private bE = new THREE.Euler(); private bQ = new THREE.Quaternion(); private bV = new THREE.Vector3(); private bS = new THREE.Vector3();
  private bE2 = new THREE.Euler(); private bQ2 = new THREE.Quaternion(); private bV2 = new THREE.Vector3(); private bS2 = new THREE.Vector3();
  private gear!: THREE.InstancedMesh;      // herramientas, bloques y bolsas (cajas)
  private gearR!: THREE.InstancedMesh;     // troncos, el asta de la lanza, el balde (cilindros)
  private ng = 0; private nr = 0;
  private strikeK = new Map<number, number>();   // por cuál golpe va cada uno (para que suene cuando la herramienta pega)
  onStrike?: (kind: Hit, x: number, z: number) => void;
  private gr = { g: '' as Gear, col: 0, n: 0, wy: 0, k: 0, bob: 0, fz: 3 };
  // la pesca: cuántos pescados llevaba cada uno con la caña (para ver cuándo pica), cuándo sacó el último y hasta dónde tira
  private fishSeen = new Map<number, number>(); private catchAt = new Map<number, number>(); private fishZ = new Map<number, number>();
  /** Sacó un pescado (o saltó uno): dónde, para que se oiga el chapoteo. */
  onCatch?: (x: number, z: number, big: boolean) => void;
  onSplash?: (x: number, z: number) => void;
  private ripples: { m: THREE.Mesh; t: number; s: number }[] = [];
  private fishes: { m: THREE.Mesh; t: number; x: number; z: number; dx: number; dz: number }[] = [];
  private foam: THREE.Mesh[] = []; private nFoam = 0; private foamMat?: THREE.MeshBasicMaterial;
  private nextJump = 0;
  private gM = new THREE.Matrix4(); private tM = new THREE.Matrix4(); private hM = new THREE.Matrix4(); private lM = new THREE.Matrix4(); private uM = new THREE.Matrix4();
  private gQ = new THREE.Quaternion(); private gV = new THREE.Vector3(); private gS = new THREE.Vector3();
  private qA = new THREE.Quaternion(); private qB = new THREE.Quaternion(); private eB = new THREE.Euler(0, 0, 0, 'YXZ');
  private vB = new THREE.Vector3(); private tV = new THREE.Vector3();
  private MAXA = 440;

  constructor(canvas: HTMLCanvasElement, private sim: Sim) {
    this.walls = new Walls(sim);
    this.rr = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.rr.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.rr.shadowMap.enabled = true;
    this.rr.shadowMap.type = THREE.PCFSoftShadowMap;
    this.rr.toneMapping = THREE.ACESFilmicToneMapping;
    this.rr.toneMappingExposure = 1.05;

    this.cam = new THREE.PerspectiveCamera(48, 1, 0.5, 900);
    this.target.set(sim.town.x, sim.world.heightAt(sim.town.x, sim.town.z), sim.town.z);

    this.scene.fog = new THREE.Fog(0xbfc9c0, 120, 420);
    this.hemi = new THREE.HemisphereLight(0xbfd4ff, 0x6b5c42, 0.55);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -90; sc.right = 90; sc.top = 90; sc.bottom = -90; sc.near = 1; sc.far = 400;
    this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.12;    // sin franjas de sombra sobre los techos inclinados
    this.scene.add(this.sun, this.sun.target);

    this.buildSky();
    this.buildTerrain();
    this.buildWater();
    this.buildResources();
    this.buildAgents();
    this.buildProps();

    const rg = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.45, 28),
      new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    );
    rg.rotation.x = -Math.PI / 2; rg.visible = false;
    this.ring = rg; this.scene.add(rg);
    // de noche, un resplandor suave alrededor de ventanas, faroles y fuegos (en el teléfono no: cuesta)
    if (!matchMedia('(pointer: coarse)').matches) {
      this.composer = new EffectComposer(this.rr);
      this.composer.addPass(new RenderPass(this.scene, this.cam));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0, 0.55, 0.42);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
  }

  // ------------------------------------------------------------------- cielo
  private buildSky() {
    // el cielo sigue a la cámara: degradé, el sol con su halo, el horizonte encendido hacia el sol al amanecer y al
    // atardecer, y de noche la luna del otro lado
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        top: { value: new THREE.Color(0x3d72b4) }, bot: { value: new THREE.Color(0xd8e4ea) },
        sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(0xfff0d0) },
        glow: { value: 0 }, moon: { value: 0 },
      },
      vertexShader: 'varying vec3 vp; void main(){ vp = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 bot; uniform vec3 sunDir; uniform vec3 sunCol; uniform float glow; uniform float moon; varying vec3 vp;
        void main(){
          vec3 d = normalize(vp);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 c = mix(bot, top, pow(h, 0.5));
          float cs = dot(d, sunDir);
          float toward = pow(max(dot(normalize(d.xz + 1e-4), normalize(sunDir.xz + 1e-4)), 0.0), 2.5);
          float low = 1.0 - smoothstep(-0.05, 0.4, d.y);
          c = mix(c, vec3(1.0, 0.42, 0.15), clamp(glow * (0.12 + 0.88 * toward) * low, 0.0, 1.0) * 0.85);
          c = mix(c, vec3(0.95, 0.42, 0.5), glow * toward * (1.0 - smoothstep(0.0, 0.18, abs(d.y - 0.12))) * 0.25);
          float away = pow(max(-dot(normalize(d.xz + 1e-4), normalize(sunDir.xz + 1e-4)), 0.0), 1.5);
          c = mix(c, vec3(0.8, 0.58, 0.7), glow * away * (1.0 - smoothstep(0.0, 0.12, abs(d.y - 0.1))) * 0.3);
          c = mix(c, vec3(0.28, 0.34, 0.5), glow * away * (1.0 - smoothstep(0.0, 0.07, d.y)) * 0.35);
          float up = smoothstep(-0.08, 0.02, sunDir.y);
          c += sunCol * (pow(max(cs, 0.0), 10.0) * 0.22 + pow(max(cs, 0.0), 220.0) * 0.9) * up;
          c = mix(c, vec3(1.0, 0.97, 0.88), smoothstep(0.9992, 0.9996, cs) * up);
          vec3 md = normalize(vec3(-sunDir.x, -sunDir.y + 0.25, -sunDir.z + 0.3));
          float cm = dot(d, md);
          c += vec3(0.72, 0.78, 0.9) * (smoothstep(0.9988, 0.9993, cm) * 0.85 + pow(max(cm, 0.0), 60.0) * 0.1) * moon;
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide, depthWrite: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 20), mat);
    this.sky.renderOrder = -2;
    this.scene.add(this.sky);
    const N = 900, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random() * Math.PI * 2, v = Math.acos(Math.random() * 0.92 + 0.06), r = 520;
      pos[i * 3] = Math.sin(v) * Math.cos(u) * r; pos[i * 3 + 1] = Math.cos(v) * r * 0.9 + 20; pos[i * 3 + 2] = Math.sin(v) * Math.sin(u) * r;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff6e0, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.scene.add(this.stars);
    // nubes: montoncitos de bollos chatos que el viento lleva despacio (de día blancas; al atardecer, encendidas)
    const puff = new THREE.IcosahedronGeometry(1, 1);
    this.clouds = new THREE.InstancedMesh(puff, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true, emissive: 0xc8d2de, emissiveIntensity: 0.6, fog: false }), 26 * 6);
    this.clouds.frustumCulled = false;
    const rnd = (k: number) => { const x = Math.sin(k * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    for (let c = 0; c < 26; c++) {
      const cx = (rnd(c) - 0.5) * 860, cz = (rnd(c + 50) - 0.5) * 860, cy = 108 + rnd(c + 90) * 34, sz = 8 + rnd(c + 130) * 10;
      for (let k = 0; k < 6; k++) {
        const ox = (rnd(c * 7 + k) - 0.5) * sz * 2.4, oz = (rnd(c * 11 + k) - 0.5) * sz * 1.1, s0 = sz * (0.55 + rnd(c * 13 + k) * 0.6);
        this.cloudPuffs.push({ x: cx + ox, y: cy + rnd(c * 17 + k) * sz * 0.35, z: cz + oz, sx: s0 * 1.3, sy: s0 * 0.55, sz: s0 });
      }
    }
    this.scene.add(this.clouds);
  }
  /** Las nubes, corridas por el viento (dan la vuelta al llegar al borde). */
  private syncClouds(dt: number, light: number) {
    const st = this.stormLevel, d = this.dummy, wind = 1.6 + this.rainLevel * 3 + st * 10;
    const mat = this.clouds.material as THREE.MeshLambertMaterial;
    mat.emissiveIntensity = (0.08 + light * 0.62) * (1 - st * 0.55) + this.flash * 0.9;
    mat.color.setScalar(1 - this.rainLevel * 0.45 - st * 0.3);
    const ux = lerp(1, this.wdx, st), uz = this.wdz * st, un = Math.hypot(ux, uz) || 1;   // sin tormenta, la brisa de siempre
    let i = 0;
    const cp = this.cam.position;
    for (const p of this.cloudPuffs) {
      const ff = wind * dt * (this.fastForward ? 6 : 1);
      p.x += ff * ux / un; p.z += ff * uz / un;
      if (p.x > 430) p.x -= 860; else if (p.x < -430) p.x += 860;
      if (p.z > 430) p.z -= 860; else if (p.z < -430) p.z += 860;
      const dx = p.x - cp.x, dy = p.y - cp.y, dz = p.z - cp.z, rr = Math.max(p.sx, p.sz) + 20;
      if (dx * dx + dy * dy + dz * dz < rr * rr) continue;            // la cámara no atraviesa nubes: la que está muy cerca no se dibuja
      d.position.set(p.x, p.y, p.z); d.rotation.set(0, 0, 0); d.scale.set(p.sx, p.sy, p.sz); d.updateMatrix();
      this.clouds.setMatrixAt(i++, d.matrix);
    }
    this.clouds.count = i;
    this.clouds.instanceMatrix.needsUpdate = true;
  }

  // ----------------------------------------------------------------- terreno
  private buildTerrain() {
    const g = new THREE.PlaneGeometry(WORLD, WORLD, MAP, MAP);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      p.setY(i, this.sim.world.heightAt(x, z));
      groundColor(this.sim.world, x, z, c);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    // el suelo pisado: un mapa del desgaste que la simulación lleva; por donde se camina seguido, sendero (y con los años,
    // empedrado o asfalto)
    const N = WORLD;
    this.wearData = new Uint8Array(N * N * 4);
    this.wearTex = new THREE.DataTexture(this.wearData, N, N, THREE.RGBAFormat);
    this.wearTex.magFilter = THREE.LinearFilter; this.wearTex.minFilter = THREE.LinearFilter; this.wearTex.needsUpdate = true;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const wear = { tex: this.wearTex, path: new THREE.Color(0xa08660), road: new THREE.Color(0x908a80), roadOn: 0 };
    this.wearU = wear;
    mat.onBeforeCompile = sh => {
      sh.uniforms.wearTex = { value: wear.tex };
      sh.uniforms.pathCol = { value: wear.path }; sh.uniforms.roadCol = { value: wear.road };
      sh.uniforms.roadOn = { get value() { return wear.roadOn; } } as unknown as THREE.IUniform;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWxz;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWxz = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vWxz; uniform sampler2D wearTex; uniform vec3 pathCol; uniform vec3 roadCol; uniform float roadOn;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float wv = texture2D(wearTex, (vWxz + ${(WORLD / 2).toFixed(1)}) / ${WORLD.toFixed(1)}).r;
          float pth = smoothstep(0.13, 0.36, wv);
          vec3 pc = mix(pathCol, roadCol, roadOn * smoothstep(0.42, 0.62, wv));
          diffuseColor.rgb = mix(diffuseColor.rgb, pc, pth * 0.85);`);
    };
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }
  /** Pasa el desgaste del suelo a la textura (cada tanto) y elige de qué son los caminos según la época. */
  private syncWear() {
    const w = this.sim.world.wear, d = this.wearData;
    for (let k = 0; k < w.length; k++) d[k * 4] = Math.min(255, w[k] * 255) | 0;
    this.wearTex.needsUpdate = true;
    const era = this.sim.era;
    this.wearU.roadOn = era >= 7 ? 1 : 0;
    this.wearU.road.setHex(era >= 12 ? 0x4a4d52 : 0x948e84);           // empedrado desde el imperio; asfalto en la era eléctrica
  }

  private buildWater() {
    // cuánta agua hay en cada punto (del relieve de la isla): turquesa en la orilla, azul hondo mar adentro
    const N = MAP + 1, data = new Uint8Array(N * N * 4), hs = this.sim.world.heights;
    for (let k = 0; k < N * N; k++) { data[k * 4] = Math.round(clamp(-hs[k] / 8, 0, 1) * 255); data[k * 4 + 3] = 255; }
    const depthTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    depthTex.magFilter = THREE.LinearFilter; depthTex.minFilter = THREE.LinearFilter; depthTex.needsUpdate = true;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 }, depthTex: { value: depthTex }, light: { value: 1 }, wet: { value: 0 }, storm: { value: 0 }, wdir: { value: new THREE.Vector2(1, 0) },
        sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(0xfff0d0) }, sunUp: { value: 1 },
        skyTop: { value: new THREE.Color(0x3d72b4) }, skyBot: { value: new THREE.Color(0xd8e4ea) },
        fogCol: { value: new THREE.Color(0xbfc9c0) }, fogNear: { value: 120 }, fogFar: { value: 420 }, glow: { value: 0 },
      },
      vertexShader: `uniform float time; uniform float storm; uniform vec2 wdir; uniform sampler2D depthTex; varying vec3 vW;
        ${SWELL_GLSL}
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          if (storm > 0.001) {                                             // con tormenta, el mar sube y baja (no en la orilla)
            vec2 g = (w.xz + ${(WORLD / 2).toFixed(1)}) / ${TILE.toFixed(1)};
            float edge = min(min(g.x, g.y), min(${MAP.toFixed(1)} - g.x, ${MAP.toFixed(1)} - g.y));
            float dep = mix(1.0, texture2D(depthTex, (g + 0.5) / ${(MAP + 1).toFixed(1)}).r, smoothstep(0.0, 12.0, edge)) * 8.0;
            w.y += swellV(w.xz, time, wdir) * storm * smoothstep(0.4, 3.0, dep) * ${SWELL_H.toFixed(2)};
          }
          vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float time; uniform sampler2D depthTex; uniform float light; uniform float wet; uniform float storm; uniform vec2 wdir;
        ${SWELL_GLSL}
        uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunUp; uniform vec3 skyTop; uniform vec3 skyBot;
        uniform vec3 fogCol; uniform float fogNear; uniform float fogFar; uniform float glow; varying vec3 vW;
        float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), f.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), f.x), f.y); }
        void main(){
          vec2 g = (vW.xz + ${(WORLD / 2).toFixed(1)}) / ${TILE.toFixed(1)};
          float edge = min(min(g.x, g.y), min(${MAP.toFixed(1)} - g.x, ${MAP.toFixed(1)} - g.y));
          float inside = smoothstep(0.0, 12.0, edge);                       // hacia el borde del mapa, mar hondo (sin costura)
          float dep = mix(1.0, texture2D(depthTex, (g + 0.5) / ${(MAP + 1).toFixed(1)}).r, inside) * 8.0;
          vec2 p = vW.xz; float t = time; float dist = length(vW - cameraPosition);
          float amp = (1.0 + wet * 0.9 + storm * 2.2) / (1.0 + dist * 0.018);
          float k = storm * smoothstep(0.4, 3.0, dep);
          float sw0 = swellV(p, t, wdir), sw1 = swellV(p + vec2(0.7, 0.0), t, wdir), sw2 = swellV(p + vec2(0.0, 0.7), t, wdir);
          vec2 gr = vec2(
            0.08 * cos(p.x * 0.31 + p.y * 0.12 + t * 1.05) + 0.05 * cos(p.x * 0.73 - p.y * 0.47 + t * 1.6 + sin(p.y * 0.11)) + 0.03 * cos(p.x * 1.63 + p.y * 1.37 + t * 2.4) + 0.02 * cos(p.x * 2.9 - p.y * 0.7 + t * 3.1),
            0.08 * cos(p.y * 0.27 - p.x * 0.13 - t * 0.95) + 0.05 * cos(p.y * 0.81 + p.x * 0.53 + t * 1.45 + sin(p.x * 0.09)) + 0.03 * cos(p.y * 1.97 - p.x * 1.21 - t * 2.7) + 0.02 * cos(p.y * 3.3 + p.x * 0.9 - t * 3.4)) * amp;
          gr += vec2(sw1 - sw0, sw2 - sw0) / 0.7 * k * ${SWELL_H.toFixed(2)} * 1.6;   // la pendiente de la ola
          vec3 n = normalize(vec3(-gr.x, 1.0, -gr.y));
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 4.0);
          vec3 base = mix(vec3(0.13, 0.55, 0.53), vec3(0.025, 0.14, 0.26), smoothstep(0.0, 3.5, dep)) * light * light;
          base = mix(base, vec3(0.05, 0.1, 0.11) * light, storm * 0.55);         // con tormenta: gris verdoso, revuelto
          vec3 R = reflect(-V, n);
          vec3 refl = mix(skyBot, skyTop, clamp(R.y * 1.6, 0.0, 1.0));
          vec3 col = mix(base, refl, 0.12 + fres * 0.6);
          vec3 H = normalize(sunDir + V);
          col += sunCol * pow(max(dot(n, H), 0.0), 240.0) * 2.4 * sunUp * (1.0 - wet * 0.85);
          float shore = (1.0 - smoothstep(0.0, 0.6 + storm * 1.6, dep)) * inside;   // con tormenta, la rompiente se abre
          float band = 0.5 + 0.5 * sin(dep * (20.0 - storm * 11.0) - t * (1.7 + storm * 2.2) + sin(p.x * 0.35 + p.y * 0.27) * 2.0);
          float foam = shore * (0.4 + 0.6 * band);
          // las crestas que rompen (espuma blanca en lo alto de la ola) y las estrías que deja el viento
          // (ruido, no senos: con senos sale un damero). Las crestas, alargadas de través al viento y más donde la ola está alta;
          // las estrías, finas y largas a favor del viento. Lejos, donde el ruido ya no se distingue, un blanqueo parejo.
          if (k > 0.002) {
            vec2 q = vec2(dot(p, wdir), dot(p, vec2(-wdir.y, wdir.x)));
            float n1 = vn(q * vec2(0.7, 0.36) - vec2(t * 1.5, t * 0.1));
            float n2 = vn(mat2(0.8, -0.6, 0.6, 0.8) * q * 1.45 + vec2(t * 0.6, 3.7));
            float crest = smoothstep(-0.1, 0.75, sw0);
            float caps = smoothstep(0.66, 0.73, n1 * 0.62 + n2 * 0.38 + (crest - 0.55) * 0.34) * k;
            float streak = smoothstep(0.72, 0.86, vn(vec2(q.x * 0.05 - t * 0.06, q.y * 1.2))) * smoothstep(0.4, 0.7, n2) * k * 0.45;
            float near = 1.0 - smoothstep(60.0, 190.0, dist);
            foam = max(foam, clamp(mix(k * 0.08, caps * 1.2 + streak, near), 0.0, 0.85));
          }
          col = mix(col, vec3(0.92, 0.95, 0.96) * (0.05 + 0.95 * light * light), clamp(foam, 0.0, 1.0) * 0.8);
          float a = max(mix(0.55, 1.0, smoothstep(0.0, 5.0, dep)), foam * 0.9);
          float toward = pow(max(dot(normalize(-V.xz + 1e-4), normalize(sunDir.xz + 1e-4)), 0.0), 2.5);
          vec3 fc = mix(fogCol, vec3(1.0, 0.5, 0.22), glow * (0.35 + 0.65 * toward) * 0.8);
          float f = smoothstep(fogNear, fogFar, dist);
          gl_FragColor = vec4(mix(col, fc, f), mix(a, 1.0, f));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
    });
    const g = new THREE.PlaneGeometry(1800, 1800, 256, 256);              // fina, para que la marejada de la tormenta se vea
    g.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(g, mat);
    this.water.frustumCulled = false;
    this.water.position.y = 0.08;
    this.scene.add(this.water);
  }

  // --------------------------------------------------------------- recursos
  private buildResources() {
    const mk = (geo: THREE.BufferGeometry, color: number, count: number, shadow = true) => {
      const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color, flatShading: true }), count);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = shadow; im.frustumCulled = false; im.count = 0;
      this.scene.add(im);
      return im;
    };
    this.trees = mk(new THREE.CylinderGeometry(0.17, 0.26, 2.4, 5), 0x5a3f2a, 7400);
    // pinos (conos) y árboles de copa redonda; cada uno con su verde, y todos mecidos por el viento
    this.leaves = mk(new THREE.ConeGeometry(1.25, 3.4, 7), 0xffffff, 7400);
    this.crowns = mk(new THREE.IcosahedronGeometry(1.45, 0), 0xffffff, 7400);
    for (const [m, base] of [[this.leaves, -1.7], [this.crowns, -1.45]] as [THREE.InstancedMesh, number][]) this.sway(m.material as THREE.Material, base, m === this.crowns ? 1.6 : 1);
    // rocas y matas: cada una con su forma y su color (gris frío, gris tibio, con musgo; verde más o menos oscuro)
    this.rocks = mk(new THREE.IcosahedronGeometry(0.95, 0), 0xffffff, 2500);
    this.bushes = mk(new THREE.SphereGeometry(0.62, 7, 5), 0xffffff, 2500, false);
    this.herbs = mk(new THREE.ConeGeometry(0.3, 0.75, 5), 0x8fae5a, 2500, false);
    this.clay = mk(new THREE.CylinderGeometry(1.0, 1.25, 0.3, 9), 0x6b4a30, 120, false);
    this.sand = mk(new THREE.ConeGeometry(1.5, 0.45, 9), 0xd8c79a, 120, false);
    for (const m of [this.trees, this.leaves, this.crowns, this.rocks]) this.seeThrough(m.material as THREE.Material);
    this.syncResources();
  }
  /** El viento: la copa se mece (más arriba, más), cada árbol a su ritmo; con lluvia, más fuerte. */
  private sway(mat: THREE.Material, base: number, height: number) {
    const wind = this.windU;
    mat.customProgramCacheKey = () => `sway${base}:${height}`;          // cada uno con su programa (la copa y el pino se mecen distinto)
    mat.onBeforeCompile = sh => {
      sh.uniforms.uTime = wind.time; sh.uniforms.uWind = wind.wind;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #else
            vec3 ip = vec3(0.0);
          #endif
          float hf = max(position.y - (${base.toFixed(2)}), 0.0) / ${(height * 2).toFixed(2)};
          float ph = uTime * 1.3 + ip.x * 0.21 + ip.z * 0.17;
          transformed.x += (sin(ph) * 0.07 + sin(ph * 2.3 + 1.7) * 0.025) * hf * hf * uWind;
          transformed.z += (cos(ph * 0.9 + 0.6) * 0.05) * hf * hf * uWind;`);
    };
  }
  /** Que se vea a través: lo que queda entre la cámara y lo que se mira se deshace en un tramado (sin transparencias que
   *  ordenar), más ancho cerca de la cámara y nada pegado a lo que se mira. */
  private seeThrough(mat: THREE.Material) {
    const prev = mat.onBeforeCompile.bind(mat), key = mat.customProgramCacheKey(), U = this.seeU;
    mat.customProgramCacheKey = () => `${key}|see`;
    mat.onBeforeCompile = (sh, r) => {
      prev(sh, r);
      sh.uniforms.uSeeCam = U.cam; sh.uniforms.uSeeTgt = U.tgt; sh.uniforms.uSeeR = U.r;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSeeW;')
        .replace('#include <project_vertex>', `{ vec4 seeP = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            seeP = instanceMatrix * seeP;
          #endif
          vSeeW = (modelMatrix * seeP).xyz; }
          #include <project_vertex>`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vSeeW; uniform vec3 uSeeCam; uniform vec3 uSeeTgt; uniform float uSeeR;
        float seeB2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          if (uSeeR > 0.0) {
            vec3 sd = uSeeTgt - uSeeCam; float sl = max(length(sd), 0.001); sd /= sl;
            float st = dot(vSeeW - uSeeCam, sd);
            if (st > 0.0 && st < sl - 1.3) {
              float rr = uSeeR * (0.55 + 0.45 * st / sl);
              float k = smoothstep(rr * 0.45, rr, length(vSeeW - uSeeCam - sd * st));
              k = min(k, smoothstep(uSeeR * 1.1, uSeeR * 2.1, length(vSeeW - uSeeCam)));   // lo pegado al lente, aunque no esté en la línea
              if (k < seeB2(gl_FragCoord.xy * 0.5) * 0.25 + seeB2(gl_FragCoord.xy) + 0.03) discard;
            }
          }`);
    };
    mat.needsUpdate = true;
  }
  syncResources() {
    const d = this.dummy;
    const n = { t: 0, l: 0, k: 0, r: 0, b: 0, h: 0, c: 0, s: 0 };
    const put = (im: THREE.InstancedMesh, key: keyof typeof n) => {
      if (n[key] >= im.instanceMatrix.count) return;
      d.updateMatrix(); im.setMatrixAt(n[key]++, d.matrix);
    };
    for (const r of this.sim.world.res) {
      if (r.cleared) continue;
      const frac = clamp(r.amount / r.max, 0, 1);
      if (r.kind === 'arbol') {
        if (n.t >= this.trees.instanceMatrix.count) continue;
        const s = r.scale * (0.35 + frac * 0.75);
        const hsh = Math.sin(r.id * 91.7 + 3.1) * 43758.5453, u = hsh - Math.floor(hsh);
        const broad = u < (r.y < 8 ? 0.55 : r.y < 14 ? 0.3 : 0.08);     // abajo y cerca de la costa, de copa redonda; arriba, pinos
        d.position.set(r.x, r.y, r.z); d.rotation.set(0, r.variant * 1.1, 0); d.scale.set(s, s * (broad ? 0.85 : 1), s);
        d.updateMatrix(); this.trees.setMatrixAt(n.t, d.matrix);
        const g = 0.3 + frac * 0.8;
        if (broad) {
          d.position.y = r.y + 2.55 * s; d.scale.set(s * g * 1.2, s * (0.75 + frac * 0.3), s * g * 1.2);
          d.updateMatrix(); this.crowns.setMatrixAt(n.k, d.matrix);
          this.col.setHSL(0.23 + u * 0.06, 0.45 + u * 0.12, 0.3 + ((u * 7.3) % 1) * 0.08, THREE.SRGBColorSpace); this.crowns.setColorAt(n.k, this.col); n.k++;
        } else {
          d.position.y = r.y + 2.1 * s; d.scale.set(s * g, s, s * g);
          d.updateMatrix(); this.leaves.setMatrixAt(n.l, d.matrix);
          this.col.setHSL(0.35 + u * 0.05, 0.38 + u * 0.1, 0.2 + ((u * 5.1) % 1) * 0.07, THREE.SRGBColorSpace); this.leaves.setColorAt(n.l, this.col); n.l++;
        }
        n.t++;
      } else if (r.kind === 'roca') {
        if (n.r >= this.rocks.instanceMatrix.count) continue;
        const s = r.scale * (0.45 + frac * 0.7);
        const hsh = Math.sin(r.id * 57.3 + 1.9) * 43758.5453, u = hsh - Math.floor(hsh), v = (u * 13.7) % 1, w = (u * 29.3) % 1;
        const fy = 0.5 + v * 0.35;                                     // achatadas, alargadas: cantos, lajas, peñascos
        d.position.set(r.x, r.y + s * fy * 0.42, r.z); d.rotation.set((v - 0.5) * 0.5, u * 6.283, (w - 0.5) * 0.5);
        d.scale.set(s * (0.85 + w * 0.5), s * fy, s * (0.8 + v * 0.4));
        d.updateMatrix(); this.rocks.setMatrixAt(n.r, d.matrix);
        if (w < 0.22) this.col.setHSL(0.2 + v * 0.06, 0.12 + u * 0.08, 0.36 + v * 0.06, THREE.SRGBColorSpace);   // con musgo
        else this.col.setHSL(u < 0.5 ? 0.08 + v * 0.04 : 0.58 + v * 0.04, 0.04 + w * 0.06, 0.44 + v * 0.12, THREE.SRGBColorSpace);
        this.rocks.setColorAt(n.r, this.col); n.r++;
      } else if (r.kind === 'arbusto') {
        if (n.b >= this.bushes.instanceMatrix.count) continue;
        const s = r.scale * (0.5 + frac * 0.7);
        const hsh = Math.sin(r.id * 71.1 + 0.7) * 43758.5453, u = hsh - Math.floor(hsh);
        d.position.set(r.x, r.y + 0.35 * s, r.z); d.rotation.set(0, u * 6.283, 0); d.scale.set(s * (0.9 + u * 0.3), s * (0.7 + ((u * 7.7) % 1) * 0.25), s);
        d.updateMatrix(); this.bushes.setMatrixAt(n.b, d.matrix);
        this.col.setHSL(0.24 + u * 0.08, 0.32 + ((u * 3.3) % 1) * 0.16, 0.22 + ((u * 9.1) % 1) * 0.08 + frac * 0.03, THREE.SRGBColorSpace);
        this.bushes.setColorAt(n.b, this.col); n.b++;
      } else if (r.kind === 'hierba') {
        const s = r.scale * (0.6 + frac * 0.5);
        d.position.set(r.x, r.y + 0.3 * s, r.z); d.rotation.set(0, r.variant, 0); d.scale.set(s, s, s);
        put(this.herbs, 'h');
      } else if (r.kind === 'barro') {
        const s = r.scale * (0.5 + frac * 0.6);
        d.position.set(r.x, r.y + 0.08, r.z); d.rotation.set(0, r.variant, 0); d.scale.set(s, 0.6 + frac * 0.5, s);
        put(this.clay, 'c');
      } else if (r.kind === 'arena') {
        const s = r.scale * (0.5 + frac * 0.6);
        d.position.set(r.x, r.y + 0.15, r.z); d.rotation.set(0, r.variant, 0); d.scale.set(s, 0.5 + frac * 0.6, s);
        put(this.sand, 's');
      } else if (r.kind === 'cueva' && !this.caves.has(r.id)) {
        this.caves.set(r.id, this.makeCave(r));
      }
    }
    this.trees.count = n.t; this.leaves.count = n.l; this.crowns.count = n.k; this.rocks.count = n.r; this.bushes.count = n.b;
    this.herbs.count = n.h; this.clay.count = n.c; this.sand.count = n.s;
    for (const m of [this.trees, this.leaves, this.crowns, this.rocks, this.bushes, this.herbs, this.clay, this.sand]) m.instanceMatrix.needsUpdate = true;
    for (const m of [this.leaves, this.crowns, this.rocks, this.bushes]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
  /** Una cueva: un peñasco en la ladera con la boca oscura mirando hacia abajo. */
  private makeCave(r: Res): THREE.Group {
    const g = new THREE.Group();
    const rock = new THREE.MeshLambertMaterial({ color: 0x6f6a63, flatShading: true });
    const mound = new THREE.Mesh(new THREE.DodecahedronGeometry(3.4, 0), rock);
    mound.scale.set(1, 0.75, 1); mound.position.set(0, 1.2, -2.4);
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.8, 0.8), new THREE.MeshBasicMaterial({ color: 0x0d0b0a }));
    mouth.position.set(0, 0.9, 0.35);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.3, 0.5), new THREE.MeshLambertMaterial({ color: 0x5b4632 }));
    lintel.position.set(0, 1.9, 0.55);
    for (const m of [mound, mouth, lintel]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }
    const rot = r.rot ?? 0;
    g.position.set(r.x, r.y, r.z);
    g.rotation.y = Math.atan2(-Math.cos(rot), -Math.sin(rot));
    this.scene.add(g);
    return g;
  }

  // ----------------------------------------------------------------- figuras
  private buildAgents() {
    // perros: cuerpo, cabeza, hocico, orejas, patas y cola, en una sola malla instanciada (el color va por perro)
    const dparts: THREE.BufferGeometry[] = [];
    const db = (w: number, h: number, dd: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(w, h, dd); g.translate(x, y, z); return g.toNonIndexed(); };
    dparts.push(db(0.62, 0.26, 0.24, 0, 0.42, 0), db(0.24, 0.22, 0.2, 0.38, 0.58, 0), db(0.14, 0.1, 0.12, 0.55, 0.52, 0));
    for (const [lx, lz] of [[0.22, 0.08], [0.22, -0.08], [-0.22, 0.08], [-0.22, -0.08]]) dparts.push(db(0.07, 0.3, 0.07, lx, 0.15, lz));
    const tail = new THREE.BoxGeometry(0.24, 0.05, 0.05); tail.rotateZ(0.7); tail.translate(-0.38, 0.58, 0); dparts.push(tail.toNonIndexed());
    for (const ez of [0.06, -0.06]) { const ear = new THREE.ConeGeometry(0.05, 0.12, 4); ear.translate(0.36, 0.74, ez); dparts.push(ear.toNonIndexed()); }
    this.dogMesh = new THREE.InstancedMesh(mergeGeometries(dparts, false)!, new THREE.MeshLambertMaterial({ flatShading: true }), 96);
    this.dogMesh.castShadow = true; this.dogMesh.count = 0;
    this.scene.add(this.dogMesh);
    // la gente: torso con ropa, cabeza, pelo, y piernas y brazos que se mueven al andar y al trabajar
    const leg = new THREE.BoxGeometry(0.13, 0.56, 0.14); leg.translate(0, -0.28, 0);
    const arm = new THREE.BoxGeometry(0.095, 0.48, 0.1); arm.translate(0, -0.24, 0);
    const hair = new THREE.SphereGeometry(0.218, 10, 5, 0, Math.PI * 2, 0, Math.PI * 0.48);
    this.bodies = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.19, 0.25, 0.62, 7), new THREE.MeshLambertMaterial(), this.MAXA);
    this.heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshLambertMaterial(), this.MAXA);
    this.hair = new THREE.InstancedMesh(hair, new THREE.MeshLambertMaterial(), this.MAXA);
    this.legs = new THREE.InstancedMesh(leg, new THREE.MeshLambertMaterial(), this.MAXA * 2);
    this.arms = new THREE.InstancedMesh(arm, new THREE.MeshLambertMaterial(), this.MAXA * 2);
    for (const m of [this.bodies, this.heads, this.hair, this.legs, this.arms]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = m !== this.hair && m !== this.arms; m.frustumCulled = false; m.count = 0;
      this.scene.add(m);
    }
    // las mantas de los que duermen (tapados hasta el pecho)
    this.blankets = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ flatShading: true }), this.MAXA);
    this.blankets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blankets.castShadow = true; this.blankets.receiveShadow = true; this.blankets.frustumCulled = false; this.blankets.count = 0;
    this.scene.add(this.blankets);
    // los botes: tablas (cajas) y velas (triángulos), todos en dos tandas
    this.boatBox = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ flatShading: true }), 900);
    const sailG = new THREE.BufferGeometry();
    sailG.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 1], 3)); sailG.computeVertexNormals();
    this.boatSail = new THREE.InstancedMesh(sailG, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), 60);
    for (const m of [this.boatBox, this.boatSail]) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = 0; this.scene.add(m); }
    this.gear = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ flatShading: true }), this.MAXA * 4);
    this.gearR = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 7), new THREE.MeshLambertMaterial({ flatShading: true }), this.MAXA * 3);
    for (const m of [this.gear, this.gearR]) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; m.frustumCulled = false; m.count = 0; this.scene.add(m); }
    this.scene.add(this.roomLight);
  }

  private buildProps() {
    this.props = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ flatShading: true }), 5000);
    this.props.castShadow = true; this.props.receiveShadow = true; this.props.count = 0; this.props.frustumCulled = false;
    this.glow = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 1200);
    this.glow.count = 0; this.glow.frustumCulled = false;
    this.flames = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial(), 96);
    this.flames.count = 0; this.flames.frustumCulled = false;
    this.smoke = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshLambertMaterial({ flatShading: true }), 640);
    this.smoke.count = 0; this.smoke.frustumCulled = false;
    this.wisps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 10, 7), new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.34, depthWrite: false }), 900);
    this.wisps.count = 0; this.wisps.frustumCulled = false; this.wisps.renderOrder = 2;
    this.scene.add(this.wisps);
    this.scene.add(this.props, this.glow, this.flames, this.smoke);
    for (let k = 0; k < 2; k++) { const l = new THREE.PointLight(0xff7a2a, 0, 24, 1.8); this.fireLights.push(l); this.scene.add(l); }
    // la lluvia
    const N = 2600;
    this.rain = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 1.15, 0.05),
      new THREE.MeshBasicMaterial({ color: 0xb9c8d8, transparent: true, opacity: 0.5, depthWrite: false }), N);
    this.rain.count = 0; this.rain.frustumCulled = false;
    this.drops = new Float32Array(N * 3);
    for (let k = 0; k < N; k++) { this.drops[k * 3] = (Math.random() - 0.5) * 140; this.drops[k * 3 + 1] = Math.random() * 46; this.drops[k * 3 + 2] = (Math.random() - 0.5) * 140; }
    // chispas
    this.sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial(), 360);
    this.sparks.count = 0; this.sparks.frustumCulled = false;
    // el rayo
    this.bolt = new THREE.Group(); this.bolt.visible = false;
    const bm = new THREE.MeshBasicMaterial({ color: 0xf4f6ff });
    for (let k = 0; k < 9; k++) this.bolt.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), bm));
    this.boltLight = new THREE.PointLight(0xdfe8ff, 0, 90, 1.4);
    this.scene.add(this.rain, this.sparks, this.bolt, this.boltLight);
    this.beaconMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.28, 0), new THREE.MeshBasicMaterial({ color: 0xff3b2f }), 64);
    this.beaconMesh.count = 0; this.beaconMesh.frustumCulled = false;
    // el cohete: cuerpo blanco, punta, aletas y tobera
    this.rocketMesh = new THREE.Group(); this.rocketMesh.visible = false;
    const white = new THREE.MeshLambertMaterial({ color: 0xf2f2ee, flatShading: true }), dark = new THREE.MeshLambertMaterial({ color: 0x2f3236, flatShading: true });
    const red = new THREE.MeshLambertMaterial({ color: 0xb8432f, flatShading: true });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 13, 14), white); body.position.y = 7.5;
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.75, 2.6, 14), red); nose.position.y = 15.3;
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.8, 1.0, 12, 1, true), dark); bell.position.y = 0.5;
    this.rocketMesh.add(body, nose, bell);
    for (let k = 0; k < 4; k++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 1.2), red);
      const a = (k / 4) * Math.PI * 2; fin.position.set(Math.cos(a) * 0.85, 1.9, Math.sin(a) * 0.85); fin.rotation.y = -a;
      this.rocketMesh.add(fin);
    }
    for (const sy of [5, 10]) { const band = new THREE.Mesh(new THREE.CylinderGeometry(0.77, 0.77, 0.25, 14), dark); band.position.y = sy; this.rocketMesh.add(band); }
    this.rocketMesh.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
    this.scene.add(this.beaconMesh, this.rocketMesh);
  }
  /** Despega el cohete (lo pide la pantalla cuando la simulación avisa). */
  launch() { if (this.rocketMesh.visible || this.rocketT < 0) { this.rocketT = 0; this.rocketV = 0; } }
  /** Cada cuadro: el cohete en su plataforma o subiendo, y las luces rojas que titilan. */
  private syncSpace(dt: number, night: boolean) {
    const s = this.sim, d = this.dummy;
    const pad = s.structs.find(st => st.built && st.kind === 'plataforma');
    if (pad) {
      const base = pad.y + 0.5;
      if (this.rocketT >= 0) {
        this.rocketT += dt;
        if (this.rocketT > 1.2) { this.rocketV += dt * (6 + this.rocketT * 4); this.rocketMesh.position.y += this.rocketV * dt; }
        this.rocketMesh.visible = true;
        const y = this.rocketMesh.position.y;
        this.burst(pad.x + (Math.random() - 0.5) * 0.4, y - 0.3, pad.z + (Math.random() - 0.5) * 0.4, 5, Math.random() < 0.5 ? 0xffc85a : 0xff7a2a, 0.9, -3.5, 0.7);
        if (this.rocketT < 4) this.burst(pad.x, base + 0.6, pad.z, 4, 0xd8d4cc, 4.5, 0.6, 2.4);   // la nube al pie
        if (y > base + 260) { this.rocketT = -1; this.rocketMesh.visible = false; }
      } else {
        // en la plataforma, cuando está armado (unos días después del último despegue)
        const ready = s.rocket.last === 0 || s.tick - s.rocket.last > TICKS_PER_DAY * 3;
        this.rocketMesh.visible = ready;
        this.rocketMesh.position.set(pad.x, base, pad.z);
        this.rocketMesh.rotation.y = pad.rot;
      }
    } else { this.rocketMesh.visible = false; this.rocketT = -1; }
    // las luces rojas: prendidas medio segundo de cada segundo y medio, de noche (de día, apenas)
    const on = (this.time % 1.5) < 0.6;
    let n = 0;
    for (const [x, y, z] of this.beacons) {
      if (n >= 64) break;
      const sc = on ? (night ? 1 : 0.6) : 0.001;
      d.position.set(x, y, z); d.rotation.set(0, 0, 0); d.scale.set(sc, sc, sc); d.updateMatrix();
      this.beaconMesh.setMatrixAt(n++, d.matrix);
    }
    this.beaconMesh.count = n;
    if (n) this.beaconMesh.instanceMatrix.needsUpdate = true;
  }
  /** Chispas que saltan de un punto (frutos, inspiración, el golpe del rayo). */
  burst(x: number, y: number, z: number, n: number, color: number, spread = 1.2, up = 2.2, life = 1.6) {
    const p = this.sp;
    for (let k = 0; k < n; k++) {
      let i = p.n < 360 ? p.n++ : -1;
      if (i < 0) { i = 0; for (let j = 1; j < 360; j++) if (p.life[j] < p.life[i]) i = j; }   // lleno: se reemplaza la más vieja
      const a = Math.random() * Math.PI * 2, r = Math.random() * spread;
      p.x[i] = x + Math.cos(a) * r * 0.4; p.y[i] = y + Math.random() * 0.6; p.z[i] = z + Math.sin(a) * r * 0.4;
      p.vx[i] = Math.cos(a) * r; p.vz[i] = Math.sin(a) * r; p.vy[i] = up * (0.5 + Math.random());
      p.max[i] = p.life[i] = life * (0.6 + Math.random() * 0.6); p.col[i] = color;
    }
  }
  /** Un rayo que cae en un punto: tramos quebrados desde las nubes, un fogonazo y chispas. */
  strike(x: number, z: number) {
    const y0 = this.sim.world.heightAt(x, z);
    let px = x + (Math.random() - 0.5) * 6, py = y0 + 70, pz = z + (Math.random() - 0.5) * 6;
    const segs = this.bolt.children as THREE.Mesh[];
    for (let k = 0; k < segs.length; k++) {
      const f = (k + 1) / segs.length;
      const nx = k === segs.length - 1 ? x : x + (Math.random() - 0.5) * 7 * (1 - f), ny = y0 + 70 * (1 - f), nz = k === segs.length - 1 ? z : z + (Math.random() - 0.5) * 7 * (1 - f);
      const len = Math.hypot(nx - px, ny - py, nz - pz);
      const m = segs[k];
      m.position.set((px + nx) / 2, (py + ny) / 2, (pz + nz) / 2);
      m.scale.set(0.34 - f * 0.12, len, 0.34 - f * 0.12);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx - px, ny - py, nz - pz).normalize());
      px = nx; py = ny; pz = nz;
    }
    this.bolt.visible = true; this.boltT = 0;
    this.flash = 1;
    this.boltLight.position.set(x, y0 + 6, z);
    this.burst(x, y0 + 0.5, z, 26, 0xfff2b0, 3.5, 3.4, 0.9);
  }
  /** Lleva la cámara hasta un lugar, sin saltos. */
  flyTo(x: number, z: number, dolly?: number) {
    this.follow = 0;
    this.fly = { x0: this.target.x, z0: this.target.z, x1: x, z1: z, d0: this.dolly, d1: dolly ?? Math.min(this.dolly, 52), t: 0, dur: 1.1 };
  }
  /** El jugador mueve la cámara: se corta el vuelo. */
  stopFly() { this.fly = null; }
  /** El suelo bajo un punto de la pantalla (para apuntar un don). */
  groundAt(sx: number, sy: number): { x: number; z: number } | null {
    const el = this.rr.domElement;
    const v = new THREE.Vector2((sx / el.clientWidth) * 2 - 1, -(sy / el.clientHeight) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(v, this.cam);
    const o = ray.ray.origin, d = ray.ray.direction, w = this.sim.world;
    let prev = 0;
    for (let t = 0; t < 900; t += 1.5) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (y <= Math.max(w.heightAt(x, z), 0)) {
        let lo = prev, hi = t;                                             // afinar dónde toca
        for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; const qx = o.x + d.x * m, qz = o.z + d.z * m; if (o.y + d.y * m <= Math.max(w.heightAt(qx, qz), 0)) hi = m; else lo = m; }
        return { x: o.x + d.x * hi, z: o.z + d.z * hi };
      }
      prev = t;
    }
    return null;
  }
  /** Cada cuadro: la lluvia, las chispas, el rayo y el vuelo de la cámara. */
  private syncWeather(dt: number) {
    const s = this.sim;
    this.rainLevel += ((s.weather?.rain ?? 0) - this.rainLevel) * Math.min(1, dt * 0.8);
    this.stormLevel += ((s.weather?.storm ?? 0) - this.stormLevel) * Math.min(1, dt * 0.6);
    const wd = s.weather?.windDir ?? 0; this.wdx = Math.cos(wd); this.wdz = Math.sin(wd);
    this.flash = Math.max(0, this.flash - dt * 3.2);
    const st = this.stormLevel, fall = 34 + st * 18, side = st * 15;          // con tormenta: más fuerte y de costado
    const tx = Math.atan2(this.wdz * side, fall) * -1, tz = Math.atan2(this.wdx * side, fall);
    const n = Math.round((this.drops.length / 3) * this.rainLevel), d = this.dummy;
    for (let k = 0; k < n; k++) {
      const i = k * 3;
      this.drops[i + 1] -= dt * fall; this.drops[i] += dt * side * this.wdx; this.drops[i + 2] += dt * side * this.wdz;
      if (this.drops[i + 1] < 0) { this.drops[i + 1] += 46; this.drops[i] = (Math.random() - 0.5) * 140 - this.wdx * side * 0.7; this.drops[i + 2] = (Math.random() - 0.5) * 140 - this.wdz * side * 0.7; }
      const x = this.target.x + this.drops[i], z = this.target.z + this.drops[i + 2];
      d.position.set(x, s.world.heightAt(x, z) + this.drops[i + 1], z); d.rotation.set(0.12 * (1 - st) + tx, 0, 0.08 * (1 - st) + tz); d.scale.set(1, 1 + st * 0.6, 1); d.updateMatrix();
      this.rain.setMatrixAt(k, d.matrix);
    }
    this.rain.count = n;
    if (n) this.rain.instanceMatrix.needsUpdate = true;
    // chispas
    const p = this.sp;
    let live = 0;
    for (let i = 0; i < p.n; i++) {
      if (p.life[i] <= 0) continue;
      p.life[i] -= dt;
      p.vy[i] -= dt * 2.2; p.vx[i] *= 1 - dt * 0.8; p.vz[i] *= 1 - dt * 0.8;
      p.x[i] += p.vx[i] * dt; p.y[i] += p.vy[i] * dt; p.z[i] += p.vz[i] * dt;
      const k = Math.max(0, p.life[i] / p.max[i]);
      d.position.set(p.x[i], p.y[i], p.z[i]); d.rotation.set(this.time * 3 + i, i, 0); const sc = 0.35 + k * 0.9; d.scale.set(sc, sc, sc); d.updateMatrix();
      this.sparks.setMatrixAt(live, d.matrix); this.col.setHex(p.col[i]).multiplyScalar(0.55 + k * 0.6); this.sparks.setColorAt(live, this.col);
      live++;
    }
    if (live === 0) p.n = 0;
    this.sparks.count = live;
    if (live) { this.sparks.instanceMatrix.needsUpdate = true; if (this.sparks.instanceColor) this.sparks.instanceColor.needsUpdate = true; }
    // el rayo: un instante, con un parpadeo
    if (this.boltT >= 0) {
      this.boltT += dt;
      const on = this.boltT < 0.09 || (this.boltT > 0.14 && this.boltT < 0.26);
      this.bolt.visible = on && this.boltT < 0.3;
      this.boltLight.intensity = on ? 190 : this.boltT < 0.5 ? 30 * (1 - this.boltT / 0.5) : 0;
      if (this.boltT > 0.6) { this.boltT = -1; this.bolt.visible = false; this.boltLight.intensity = 0; }
    }
    // el vuelo de la cámara
    if (this.fly) {
      const f = this.fly; f.t = Math.min(1, f.t + dt / f.dur);
      const e = f.t < 0.5 ? 2 * f.t * f.t : 1 - Math.pow(-2 * f.t + 2, 2) / 2;
      this.target.x = f.x0 + (f.x1 - f.x0) * e; this.target.z = f.z0 + (f.z1 - f.z0) * e;
      this.target.y = s.world.heightAt(this.target.x, this.target.z);
      this.dolly = f.d0 + (f.d1 - f.d0) * e;
      if (f.t >= 1) this.fly = null;
    }
  }
  /** Un incendio: llamas que bailan y humo que sube (se mueve en cada cuadro). */
  private syncFire() {
    const s = this.sim, d = this.dummy;
    let nf = 0, ns = 0, nl = 0;
    for (const f of s.fires) {
      if (f.done) continue;
      const st = s.structById(f.sid);
      if (!st) continue;
      const des = s.designById(st.design);
      const W = des ? [0, 3.0, 4.4, 6.0][des.size] : 3, D = des ? [0, 2.6, 3.6, 4.8][des.size] : 2.6, Hh = des ? 2.1 * des.floors : 2.1;
      const heat = clamp(f.heat, 0.1, 1);
      // el resplandor: ilumina las paredes de al lado y a la gente con baldes
      if (nl < this.fireLights.length) {
        const l = this.fireLights[nl++];
        l.position.set(st.x, st.y + Hh + 1.2, st.z);
        l.intensity = (18 + heat * 70) * (0.8 + 0.2 * Math.sin(this.time * 13) * Math.sin(this.time * 7.3));
      }
      const n = Math.round(5 + heat * 12);
      for (let k = 0; k < n && nf < 96; k++) {
        const ph = this.time * (3.2 + (k % 3)) + k * 1.7;
        // por el techo (y, con el fuego fuerte, también por los costados), en el sentido de la casa
        const roof = k % 3 !== 2 || heat < 0.4;
        const lx = roof ? Math.sin(k * 2.3) * W * 0.4 : (k % 2 ? 1 : -1) * (W / 2 + 0.15);
        const lz = roof ? Math.cos(k * 1.7) * D * 0.4 : Math.sin(k * 1.1) * D * 0.4;
        const ox = Math.cos(st.rot) * lx + Math.sin(st.rot) * lz, oz = -Math.sin(st.rot) * lx + Math.cos(st.rot) * lz;
        const sz = (0.5 + 0.45 * Math.abs(Math.sin(ph))) * (0.7 + heat * 1.1);
        const yy = roof ? st.y + Hh + 0.35 + Math.abs(Math.sin(ph * 0.7)) * 0.9 * (0.5 + heat) : st.y + Hh * (0.3 + 0.5 * Math.abs(Math.sin(k))) + Math.abs(Math.sin(ph * 0.7)) * 0.4;
        d.position.set(st.x + ox, yy, st.z + oz);
        d.rotation.set(0, ph, 0); d.scale.set(sz, sz * 1.8, sz); d.updateMatrix();
        this.flames.setMatrixAt(nf, d.matrix);
        this.col.setHex(k % 3 === 0 ? 0xffd04a : k % 3 === 1 ? 0xff8a2a : 0xff5a1a);
        this.flames.setColorAt(nf, this.col); nf++;
      }
      for (let k = 0; k < 8 && ns < 240; k++) {
        const t = (this.time * 0.35 + k / 8) % 1;
        d.position.set(st.x + Math.sin(k * 1.9 + this.time * 0.3) * 0.9 + t * 2.2, st.y + Hh + 0.8 + t * 7, st.z + Math.cos(k * 1.3) * 0.9 + t * 0.8);
        const sz = (0.7 + t * 2.2) * (0.5 + heat * 0.6);
        d.rotation.set(t * 2, k, 0); d.scale.set(sz, sz * 0.8, sz); d.updateMatrix();
        this.smoke.setMatrixAt(ns, d.matrix);
        this.col.setHex(0x2f2c2a).lerp(this.smokeLight, t * 0.8);
        this.smoke.setColorAt(ns, this.col); ns++;
      }
    }
    // el fuego del campamento: chico, en su ronda de piedras; de noche alumbra a los que duermen alrededor
    const c = s.camp;
    if (c && !c.out && c.lit) {
      const y = s.world.heightAt(c.x, c.z), heat = clamp(c.fuel / 32, 0.3, 1);
      const dark = isNight(s.tick) || hourOf(s.tick) > 18.5;
      if (nl < this.fireLights.length) {
        const l = this.fireLights[nl++];
        l.position.set(c.x, y + 1.3, c.z);
        l.intensity = (dark ? 10 + heat * 26 : 1.5 + heat * 3) * (0.85 + 0.15 * Math.sin(this.time * 11) * Math.sin(this.time * 6.1));
      }
      const n = 5 + Math.round(heat * 4);
      for (let k = 0; k < n && nf < 96; k++) {
        const ph = this.time * (3.6 + (k % 3) * 0.8) + k * 2.1;
        const r = 0.1 + (k % 3) * 0.09, an = k * 2.4 + this.time * 0.6;
        const sz = (0.2 + 0.15 * Math.abs(Math.sin(ph))) * (0.7 + heat * 0.6);
        d.position.set(c.x + Math.cos(an) * r, y + 0.3 + Math.abs(Math.sin(ph * 0.8)) * 0.32 * heat + (k % 3 === 0 ? 0.14 : 0), c.z + Math.sin(an) * r);
        d.rotation.set(0, ph, 0); d.scale.set(sz, sz * 1.9, sz); d.updateMatrix();
        this.flames.setMatrixAt(nf, d.matrix);
        this.col.setHex(k % 3 === 0 ? 0xffd04a : k % 3 === 1 ? 0xff8a2a : 0xff5a1a);
        this.flames.setColorAt(nf, this.col); nf++;
      }
      for (let k = 0; k < 5 && ns < 240; k++) {
        const t = (this.time * 0.22 + k / 5) % 1;
        d.position.set(c.x + Math.sin(k * 1.9 + this.time * 0.4) * 0.25 + t * 0.9, y + 1.0 + t * 4.2, c.z + Math.cos(k * 1.3) * 0.25 + t * 0.4);
        const sz = (0.25 + t * 0.9) * (0.5 + heat * 0.4);
        d.rotation.set(t * 2, k, 0); d.scale.set(sz, sz * 0.8, sz); d.updateMatrix();
        this.smoke.setMatrixAt(ns, d.matrix);
        this.col.setHex(0x4a4642).lerp(this.smokeLight, t);
        this.smoke.setColorAt(ns, this.col); ns++;
      }
    }
    // el fogón de la fiesta del desembarco: grande, con chispas que suben; de noche alumbra toda la plaza
    const pg = s.gatherings.find(x => x.kind === 'fiesta' && !x.done && s.tick >= x.start - 2 && s.tick < x.end);
    if (pg) {
      const y = s.world.heightAt(pg.x, pg.z), dark = isNight(s.tick) || hourOf(s.tick) > 18.5;
      if (nl < this.fireLights.length) {
        const l = this.fireLights[nl++];
        l.position.set(pg.x, y + 2.3, pg.z);
        l.intensity = (dark ? 62 : 5) * (0.85 + 0.15 * Math.sin(this.time * 9) * Math.sin(this.time * 5.3));
      }
      for (let k = 0; k < 16 && nf < 96; k++) {
        const ph = this.time * (3.1 + (k % 4) * 0.6) + k * 1.9;
        const r = 0.1 + (k % 4) * 0.12, an = k * 2.4 + this.time * 0.5, tall = k % 4 === 0;
        const sz = (0.4 + 0.3 * Math.abs(Math.sin(ph))) * (tall ? 1.2 : 1);
        d.position.set(pg.x + Math.cos(an) * r, y + 0.6 + Math.abs(Math.sin(ph * 0.8)) * 0.8 + (tall ? 0.55 : 0), pg.z + Math.sin(an) * r);
        d.rotation.set(0, ph, 0); d.scale.set(sz, sz * 2.1, sz); d.updateMatrix();
        this.flames.setMatrixAt(nf, d.matrix);
        this.col.setHex(k % 3 === 0 ? 0xffd04a : k % 3 === 1 ? 0xff8a2a : 0xff5a1a);
        this.flames.setColorAt(nf, this.col); nf++;
      }
      for (let k = 0; k < 14 && nf < 96; k++) {                          // las chispas
        const t = (this.time * 0.42 + k / 14) % 1;
        d.position.set(pg.x + Math.sin(k * 2.7 + this.time * 0.8) * (0.25 + t * 1.3), y + 1.5 + t * 6.5, pg.z + Math.cos(k * 1.9 + this.time * 0.6) * (0.25 + t * 1.3));
        const sz = 0.08 * (1 - t * 0.8);
        d.rotation.set(t * 5, k, 0); d.scale.set(sz, sz, sz); d.updateMatrix();
        this.flames.setMatrixAt(nf, d.matrix);
        this.col.setHex(t < 0.5 ? 0xffe08a : 0xff9a3a);
        this.flames.setColorAt(nf, this.col); nf++;
      }
      for (let k = 0; k < 5 && ns < 240 && !dark; k++) {                // el humo, de día (de noche no se ve: sólo el resplandor)
        const t = (this.time * 0.18 + k / 5) % 1;
        d.position.set(pg.x + Math.sin(k * 1.9 + this.time * 0.4) * 0.3 + t * 1.2, y + 3.0 + t * 6, pg.z + Math.cos(k * 1.3) * 0.3 + t * 0.5);
        const sz = 0.3 + t * 1.2;
        d.rotation.set(t * 2, k, 0); d.scale.set(sz, sz * 0.8, sz); d.updateMatrix();
        this.smoke.setMatrixAt(ns, d.matrix);
        this.col.setHex(0x8a8078).lerp(this.smokeLight, t);
        this.smoke.setColorAt(ns, this.col); ns++;
      }
    }
    // el humo de las fábricas (mientras se trabaja) y el vapor de la torre de enfriamiento
    const hr = hourOf(s.tick), working = hr > 6.5 && hr < 20;
    for (const st of s.structs) {
      if (!st.built || (st.kind !== 'fabrica' && st.kind !== 'usina') || ns >= 236) continue;
      if (st.kind === 'usina' && s.knownAlive.has('fusion')) continue;                 // la fusión no echa humo
      if (st.kind === 'fabrica' && !working) continue;
      const des = s.designById(st.design); if (!des) continue;
      const W = [0, 3.0, 4.4, 6.0][des.size], D = [0, 2.6, 3.6, 4.8][des.size], top = 0.25 + 2.1 * des.floors;
      const vents: [number, number, number, boolean][] = st.kind === 'fabrica'
        ? [[-W * 0.3, top + 9.8, -D * 0.25, false], [W * 0.3, top + 9.8, -D * 0.25, false]] : [[W / 2 + 3.0, 6.7, 0, true]];
      for (const [lx, ly, lz, steam] of vents) for (let k = 0; k < 6 && ns < 240; k++) {
        const t = (this.time * (steam ? 0.16 : 0.24) + k / 6 + lx * 0.13) % 1;
        const ox = Math.cos(st.rot) * lx + Math.sin(st.rot) * lz, oz = -Math.sin(st.rot) * lx + Math.cos(st.rot) * lz;
        d.position.set(st.x + ox + t * 3.2 + Math.sin(k * 2.1 + this.time * 0.4) * 0.4, st.y + ly + t * (steam ? 6 : 9), st.z + oz + t * 1.2);
        const sz = (steam ? 1.1 : 0.55) + t * (steam ? 2.4 : 2.6);
        d.rotation.set(t * 2, k, 0); d.scale.set(sz, sz * 0.8, sz); d.updateMatrix();
        this.smoke.setMatrixAt(ns, d.matrix);
        this.col.setHex(steam ? 0xe9ecef : 0x4a4744).lerp(this.smokeLight, steam ? 0.2 : t * 0.7);
        this.smoke.setColorAt(ns, this.col); ns++;
      }
    }
    // el humo de los hogares: a la hora de cocinar, de la chimenea de cada casa con gente adentro; y del horno, la
    // panadería y la fragua mientras se trabaja
    const cook = (hr > 5.5 && hr < 8) || (hr > 11.5 && hr < 13.2) || (hr > 18 && hr < 21.5);
    let nw = 0;
    if (cook || working) {
      const home = this.homeSet; home.clear();
      if (cook) for (const a of s.agents) {
        if (!a.alive || !a.home || home.has(a.home)) continue;
        const h = s.structById(a.home);
        if (h && Math.abs(h.x - a.x) < 5 && Math.abs(h.z - a.z) < 5) home.add(a.home);
      }
      for (const st of s.structs) {
        if (!st.built || nw > 890) continue;
        const des = s.designById(st.design); if (!des) continue;
        const trade = des.kind === 'panaderia' || des.kind === 'horno' || des.kind === 'fragua';
        // en las casas sin chimenea el humo sale por el techo; con luz eléctrica ya no se cocina a leña
        if (trade ? !working : !(des.kind === 'choza' && cook && !s.power && home.has(st.id))) continue;
        const W = [0, 3.0, 4.4, 6.0][des.size], D = [0, 2.6, 3.6, 4.8][des.size], top = 0.25 + 2.1 * des.floors;
        const chim = des.chimney || trade;
        const lx = chim ? -W * 0.28 : 0, lz = chim ? -D * 0.2 : 0, ly = chim ? top + 1.75 : top + 1.15;
        const ox = Math.cos(st.rot) * lx + Math.sin(st.rot) * lz, oz = -Math.sin(st.rot) * lx + Math.cos(st.rot) * lz;
        for (let k = 0; k < 9; k++) {
          const t = (this.time * 0.13 + k / 9 + st.id * 0.37) % 1;
          const sz = (0.45 + t * 1.7) * (1 - THREE.MathUtils.smoothstep(t, 0.72, 1));
          d.position.set(st.x + ox + t * t * 2.2 + Math.sin(k * 1.7 + this.time * 0.6) * 0.18, st.y + ly + t * 4.2, st.z + oz + t * 0.7);
          d.rotation.set(0, 0, 0); d.scale.set(sz, sz * 0.9, sz); d.updateMatrix();
          this.wisps.setMatrixAt(nw, d.matrix);
          this.col.setHex(des.kind === 'fragua' ? 0x8a8580 : 0xe4e1dc).lerp(this.smokeLight, t * 0.15);
          this.wisps.setColorAt(nw, this.col); nw++;
        }
      }
    }
    this.flames.count = nf; this.smoke.count = ns; this.wisps.count = nw;
    if (nw) { this.wisps.instanceMatrix.needsUpdate = true; if (this.wisps.instanceColor) this.wisps.instanceColor.needsUpdate = true; }
    for (let k = nl; k < this.fireLights.length; k++) this.fireLights[k].intensity = 0;
    if (nf) { this.flames.instanceMatrix.needsUpdate = true; if (this.flames.instanceColor) this.flames.instanceColor.needsUpdate = true; }
    if (ns) { this.smoke.instanceMatrix.needsUpdate = true; if (this.smoke.instanceColor) this.smoke.instanceColor.needsUpdate = true; }
  }
  private smokeLight = new THREE.Color(0x8a8580);
  private homeSet = new Set<number>();
  /** Rehace lo chico del mundo cuando avanza el tiempo: no hace falta en cada cuadro. */
  private partyLayout(g: Gathering) {
    if (this.partyAt && this.partyAt.id === g.id) return this.partyAt;
    const s = this.sim;
    const free = (x: number, z: number, pad: number) => s.world.walkable(x, z) && !nearBuilding(s, x, z, pad);
    const poles: ([number, number] | null)[] = [];
    for (let k = 0; k < 12; k++) {
      const an = (k / 12) * Math.PI * 2 + g.id * 0.37;
      let at: [number, number] | null = null;
      for (const r of [8.4, 7.5, 9.3, 6.8]) {                       // si cae sobre una casa, un poco más adentro o más afuera
        const x = g.x + Math.cos(an) * r, z = g.z + Math.sin(an) * r;
        if (free(x, z, 0.5)) { at = [x, z]; break; }
      }
      poles.push(at);
    }
    let table: { x: number; z: number; rot: number } | null = null;
    for (let k = 0; k < 10 && !table; k++) {
      const an = (k / 10) * Math.PI * 2 + 0.9, x = g.x + Math.cos(an) * 6.8, z = g.z + Math.sin(an) * 6.8;
      const rot = -an + Math.PI / 2;
      const ex = Math.cos(an + Math.PI / 2) * 1.4, ez = Math.sin(an + Math.PI / 2) * 1.4;
      if (free(x, z, 0.7) && free(x + ex, z + ez, 0.4) && free(x - ex, z - ez, 0.4)) table = { x, z, rot };
    }
    this.partyAt = { id: g.id, poles, table };
    return this.partyAt;
  }
  /** La ronda de la fiesta: los chicos adentro (para un lado), los grandes afuera (para el otro); las parejas, juntas
   *  en la ronda grande, girando sobre sí mismas. Sólo dice dónde dibujar a cada uno: no mueve a nadie de verdad. */
  private syncDance() {
    this.partyPose.clear();
    const s = this.sim;
    const g = s.gatherings.find(x => x.kind === 'fiesta' && x.open && !x.done && s.tick < x.end);
    if (!g || !g.dance || !g.dance.size) return;
    const here = (id: number) => {
      const b = s.byId(id), st = b?.plan?.steps[b.plan.i];
      return b && b.alive && st?.op === 'reunirse' && st.a1 === g.id && Math.hypot(b.x - g.x, b.z - g.z) < 14 ? b : undefined;
    };
    const kids: Agent[] = [], big: (Agent | [Agent, Agent])[] = [], done = new Set<number>();
    for (const id of [...g.dance.keys()].sort((p, q) => p - q)) {
      if (done.has(id)) continue;
      const b = here(id); if (!b) continue;
      done.add(id);
      const p = g.dance.get(id)!, pb = p ? here(p) : undefined;
      if (pb && g.dance.get(p) === id && !done.has(p)) { done.add(p); big.push([b, pb]); continue; }
      (ageYears(b) < 13 ? kids : big).push(b);
    }
    const place = (list: (Agent | [Agent, Agent])[], r0: number, r1: number, dir: number, w: number, kid: boolean) => {
      const slots = list.reduce((n, x) => n + (Array.isArray(x) ? 2 : 1), 0);
      if (!slots) return;
      const r = clamp(r0 + slots * 0.12, r0, r1);
      let k = 0;
      for (const x of list) {
        const span = Array.isArray(x) ? 2 : 1;
        const th = ((k + span / 2) / slots) * Math.PI * 2 + dir * this.time * w;
        const cx = g.x + Math.cos(th) * r, cz = g.z + Math.sin(th) * r;
        if (Array.isArray(x)) {
          const sp = this.time * 2.1 + x[0].id;
          for (let j = 0; j < 2; j++) {
            const an = sp + j * Math.PI;
            this.partyPose.set(x[j].id, { x: cx + Math.cos(an) * 0.3, z: cz + Math.sin(an) * 0.3, face: an + Math.PI, pair: true, kid: false });
          }
        } else this.partyPose.set(x.id, { x: cx, z: cz, face: Math.atan2(g.z - cz, g.x - cx), pair: false, kid });
        k += span;
      }
    };
    place(kids, 2.0, 2.7, -1, 0.55, true);
    place(big, 3.1, 4.9, 1, 0.32, false);
  }
  private syncProps(night: boolean) {
    const s = this.sim;
    if (s.tick === this.propsTick) return;
    this.propsTick = s.tick;
    const d = this.dummy, H = (x: number, z: number) => s.world.heightAt(x, z);
    let n = 0, ng = 0;
    const put = (x: number, y: number, z: number, w: number, h: number, dd: number, rot: number, color: number, tilt = 0) => {
      if (n >= 5000) return;
      d.position.set(x, y, z); d.rotation.set(0, rot, tilt); d.scale.set(w, h, dd); d.updateMatrix();
      this.props.setMatrixAt(n, d.matrix); this.col.setHex(color); this.props.setColorAt(n, this.col); n++;
    };
    const light = (x: number, y: number, z: number, sz: number, color: number) => {
      if (ng >= 1200) return;
      d.position.set(x, y, z); d.rotation.set(0, 0, 0); d.scale.set(sz, sz * 1.5, sz); d.updateMatrix();
      this.glow.setMatrixAt(ng, d.matrix); this.col.setHex(color); this.glow.setColorAt(ng, this.col); ng++;
    };
    const loc = (cx: number, cz: number, rot: number, lx: number, lz: number) =>
      [cx + Math.cos(rot) * lx + Math.sin(rot) * lz, cz - Math.sin(rot) * lx + Math.cos(rot) * lz];
    // el cementerio: cerco de palos con una entrada del lado del pueblo, y las tumbas en hileras
    const c = s.cemetery;
    if (c && s.graves.length) {
      const W = CEM.W, D = CEM.D, pts: [number, number][] = [];
      for (let t = 0; t <= 6; t++) pts.push([-W + t * (2 * W / 6), -D]);
      for (let t = 1; t <= 7; t++) pts.push([W, -D + t * (2 * D / 8)]);
      for (let t = 1; t <= 6; t++) pts.push([W - t * (2 * W / 6), D]);
      for (let t = 1; t <= 7; t++) pts.push([-W, D - t * (2 * D / 8)]);
      const wp = pts.map(([lx, lz]) => { const [x, z] = loc(c.x, c.z, c.rot, lx, lz); return [x, z, H(x, z)]; });
      for (let i = 0; i < wp.length; i++) {
        const [x, z, y] = wp[i];
        put(x, y + 0.45, z, 0.13, 0.9, 0.13, c.rot, 0x6a5034);
        const [x2, z2, y2] = wp[(i + 1) % wp.length];
        const gate = Math.abs(pts[i][1] - D) < 0.01 && Math.abs(pts[(i + 1) % pts.length][1] - D) < 0.01 && Math.abs(pts[i][0] + pts[(i + 1) % pts.length][0]) < 2.5;
        if (gate) continue;
        const len = Math.hypot(x2 - x, z2 - z);
        put((x + x2) / 2, (y + y2) / 2 + 0.62, (z + z2) / 2, len, 0.06, 0.06, -Math.atan2(z2 - z, x2 - x), 0x7a5c3c);
      }
    }
    for (const gr of s.graves) {
      const y = H(gr.x, gr.z);
      put(gr.x, y + 0.07, gr.z, 0.72, 0.16, 1.3, gr.rot, 0x6b5a45);
      const [hx, hz] = loc(gr.x, gr.z, gr.rot, 0, -0.72);
      if (gr.stone) put(hx, y + 0.38, hz, 0.62, 0.76, 0.14, gr.rot, 0x9c978c);
      else { put(hx, y + 0.42, hz, 0.09, 0.84, 0.09, gr.rot, 0x6d5236); put(hx, y + 0.6, hz, 0.46, 0.08, 0.08, gr.rot, 0x6d5236); }
      if (s.tick - gr.flowers < TICKS_PER_DAY * 4 && gr.flowers) {
        const cols = [0xd94f5c, 0xf2d06b, 0xf4f1ea];
        for (let k = 0; k < 3; k++) { const [fx, fz] = loc(gr.x, gr.z, gr.rot, (k - 1) * 0.16, -0.4 + (k % 2) * 0.1); put(fx, y + 0.2, fz, 0.12, 0.12, 0.12, gr.rot + k, cols[k]); }
      }
    }
    // lo que queda de una casa quemada: el piso negro y vigas caídas
    for (const ru of s.ruins) {
      const y = H(ru.x, ru.z), age = (s.tick - ru.t) / (TICKS_PER_DAY * 50);
      put(ru.x, y + 0.04, ru.z, ru.w, 0.08, ru.w * 0.85, ru.rot, 0x1f1b18);
      let r = Math.floor(ru.x * 131 + ru.z * 71) & 0x7fffffff;
      const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
      const beams = Math.max(2, Math.round(7 * (1 - age)));
      for (let k = 0; k < beams; k++) {
        const [bx, bz] = loc(ru.x, ru.z, ru.rot, (rnd() - 0.5) * ru.w * 0.8, (rnd() - 0.5) * ru.w * 0.7);
        put(bx, y + 0.15 + rnd() * 0.3, bz, ru.w * (0.4 + rnd() * 0.5), 0.16, 0.16, ru.rot + rnd() * 3, k % 2 ? 0x2a2420 : 0x3b302a, (rnd() - 0.5) * 0.8);
      }
      if (age < 0.5) for (let k = 0; k < 2; k++) {                          // un pedazo de pared que quedó en pie
        const [bx, bz] = loc(ru.x, ru.z, ru.rot, (k ? 1 : -1) * ru.w * 0.42, -ru.w * 0.3);
        put(bx, y + 0.6, bz, 0.25, 1.2, ru.w * 0.35, ru.rot, 0x2e2722);
      }
    }
    // bolsas caídas en el camino
    for (const p of s.purses) {
      if (p.gone || p.heldBy) continue;
      const y = H(p.x, p.z);
      put(p.x, y + 0.1, p.z, 0.24, 0.2, 0.24, p.id, 0x8a6236);
      put(p.x, y + 0.23, p.z, 0.09, 0.07, 0.09, p.id, 0x4a3520);
    }
    // restos de un naufragio: tablas en la arena y en el agua, un barril, un pedazo de mástil
    for (const w of s.wrecks) {
      let r = w.seed;
      const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
      const age = (s.tick - w.t) / (TICKS_PER_DAY * 40);
      const planks = Math.max(1, Math.round(7 * (1 - age)));
      for (let k = 0; k < planks + 2; k++) {
        const ang = rnd() * Math.PI * 2, dd = 1 + rnd() * 5;
        const x = w.x + Math.cos(ang) * dd, z = w.z + Math.sin(ang) * dd, y = Math.max(H(x, z), 0.1);
        if (k === planks) put(x, y + 0.25, z, 0.45, 0.55, 0.45, rnd() * 3, 0x5a4026);
        else if (k === planks + 1) put(x, y + 0.08, z, 2.6, 0.15, 0.15, rnd() * 3, 0x6b4f33, 0.08);
        else put(x, y + 0.04, z, 1.5, 0.07, 0.28, rnd() * 3, 0x7a5a38, (rnd() - 0.5) * 0.3);
      }
    }
    // la barca en que llegaron los fundadores, varada en la playa: con los años, cada vez más gris
    const bt = s.boat;
    if (bt) {
      const age = clamp((s.tick - LANDING) / (TICKS_PER_YEAR * 8), 0, 1);
      const mix = (a: number, b: number) => {
        const t = age * 0.65, ch = (sh: number) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
        return (ch(16) << 16) | (ch(8) << 8) | ch(0);
      };
      const wood = mix(0x7a5636, 0x77736c), dark = mix(0x56391f, 0x5c5852), pale = mix(0x9a7a52, 0x8e8a82);
      const yAt = (lx: number) => { const [x, z] = loc(bt.x, bt.z, bt.rot, lx, 0); return H(x, z); };
      const y0 = Math.max(yAt(-1.4), yAt(0) , yAt(1.6) - 0.12, 0.03);
      const P = (lx: number, lz: number, yy: number, w: number, h: number, dd: number, r: number, col: number, tilt = 0.05) => {
        const [x, z] = loc(bt.x, bt.z, bt.rot, lx, lz); put(x, y0 + yy + lx * 0.05, z, w, h, dd, bt.rot + r, col, tilt);
      };
      P(0, 0, 0.12, 2.9, 0.12, 0.95, 0, dark);                     // el fondo
      P(0.05, 0.52, 0.36, 3.0, 0.42, 0.1, 0, wood);                // los costados
      P(0.05, -0.52, 0.36, 3.0, 0.42, 0.1, 0, wood);
      P(-1.47, 0, 0.36, 0.1, 0.44, 1.12, 0, wood);                 // la popa
      P(1.82, 0.26, 0.4, 0.78, 0.44, 0.1, -0.6, wood);             // la proa: dos tablas que se juntan
      P(1.82, -0.26, 0.4, 0.78, 0.44, 0.1, 0.6, wood);
      P(-0.55, 0, 0.42, 0.26, 0.06, 1.0, 0, pale);                 // los bancos
      P(0.6, 0, 0.44, 0.26, 0.06, 1.0, 0, pale);
      P(0.1, 0.22, 0.27, 2.6, 0.05, 0.12, 0.05, pale);             // los remos, adentro
      P(0, -0.2, 0.27, 2.6, 0.05, 0.12, -0.04, pale);
    }
    // el fogón de los primeros días, en medio del claro: la ronda de piedras queda aunque el fuego se apague
    const cp = s.camp;
    if (cp) {
      const y = H(cp.x, cp.z);
      for (let k = 0; k < 9; k++) {
        const an = (k / 9) * Math.PI * 2;
        put(cp.x + Math.cos(an) * 0.8, y + 0.09, cp.z + Math.sin(an) * 0.8, 0.32, 0.2, 0.26, an * 1.7 + k, k % 2 ? 0x8a857b : 0x77726a);
      }
      put(cp.x, y + 0.03, cp.z, 1.15, 0.05, 1.15, 0.4, 0x2b2622);                        // la ceniza
      if (!cp.out) {
        const log = cp.lit ? 0x5b3a22 : 0x3b2c20;
        put(cp.x, y + 0.15, cp.z, 1.0, 0.13, 0.13, 0.5, log, 0.12);                       // la leña cruzada
        put(cp.x, y + 0.15, cp.z, 1.0, 0.13, 0.13, 2.1, log, -0.12);
        if (cp.lit) light(cp.x, y + 0.12, cp.z, 0.22, 0xff9a3a);                          // las brasas
      } else put(cp.x, y + 0.08, cp.z, 0.6, 0.08, 0.1, 1.2, 0x1e1a17);                    // un tizón viejo
    }
    // con luz eléctrica: un farol en cada puerta; en lo alto, una luz roja; sobre la usina de fusión, un sol chico
    this.beacons.length = 0;
    const power = s.power;
    for (const st of s.structs) {
      if (!st.built) continue;
      const des = s.designById(st.design); if (!des) continue;
      const W = [0, 3.0, 4.4, 6.0][des.size], D = [0, 2.6, 3.6, 4.8][des.size];
      if (power && st.kind !== 'torre' && st.kind !== 'plataforma' && st.kind !== 'monumento' && st.kind !== 'pozo') {
        const [lx, lz] = loc(st.x, st.z, st.rot, W / 2 + 0.7, D / 2 + 0.9), ly = H(lx, lz);
        put(lx, ly + 1.4, lz, 0.08, 2.8, 0.08, st.rot, 0x2d3034);
        put(lx, ly + 2.8, lz, 0.34, 0.08, 0.16, st.rot, 0x2d3034);
        if (night) light(lx, ly + 2.68, lz, 0.13, 0xfff1c8);
      }
      if (st.kind === 'torre') this.beacons.push([st.x, st.y + 28.4, st.z]);
      else if (des.floors >= 6) { const [bx, bz] = loc(st.x, st.z, st.rot, -W * 0.25, D * 0.15); this.beacons.push([bx, st.y + 0.25 + 2.1 * des.floors + 3.6, bz]); }
      if (st.kind === 'usina' && s.knownAlive.has('fusion')) {
        const pulse = 1 + Math.sin(s.tick * 0.7) * 0.08;
        light(st.x, st.y + 0.25 + 2.1 * des.floors + 2.2, st.z, 1.1 * pulse, 0x9fe0ff);
        light(st.x, st.y + 0.25 + 2.1 * des.floors + 2.2, st.z, 0.7 * pulse, 0xffffff);
      }
    }
    // velorios y bodas: velas en la puerta, banderines y farolitos
    for (const g of s.gatherings) {
      if (g.done || s.tick < g.start - 4 || s.tick >= g.end) continue;
      const face = Math.atan2(s.town.z - g.z, s.town.x - g.x);
      if (g.kind === 'velorio') {
        for (let k = 0; k < 6; k++) {
          const a = face + (k - 2.5) * 0.22, x = g.x + Math.cos(a) * (g.rad - 0.2), z = g.z + Math.sin(a) * (g.rad - 0.2), y = H(x, z);
          put(x, y + 0.14, z, 0.08, 0.28, 0.08, 0, 0xefe6d2);
          light(x, y + 0.33, z, 0.07, 0xffc35a);
        }
      } else if (g.kind === 'fiesta') {
        const L = this.partyLayout(g), y0 = H(g.x, g.z), lit = night || hourOf(s.tick) >= 18.5;
        // la leña del fogón grande, parada en pirámide sobre la ronda de piedras del primer fuego
        for (let k = 0; k < 8; k++) {
          const an = (k / 8) * Math.PI * 2 + 0.3;
          put(g.x + Math.cos(an) * 0.42, y0 + 0.62, g.z + Math.sin(an) * 0.42, 0.17, 1.45, 0.17, -an, k % 2 ? 0x5b3a22 : 0x4a2f1c, 0.42);
        }
        put(g.x, y0 + 0.05, g.z, 1.6, 0.08, 1.6, 0.2, 0x2b2622);
        // las guirnaldas: postes, hilo que cuelga y banderines de colores; de noche, un farolito en cada poste
        const cols = [0xd94f5c, 0xf2d06b, 0x5b8bd9, 0xf4f1ea, 0x6fbf73, 0xe58b3a];
        const tops: ([number, number, number] | null)[] = L.poles.map(pp => (pp ? [pp[0], H(pp[0], pp[1]) + 2.7, pp[1]] : null));
        for (const t of tops) if (t) { put(t[0], t[1] - 1.35, t[2], 0.1, 2.7, 0.1, 0, 0x7b5a3a); if (lit) light(t[0], t[1] + 0.12, t[2], 0.2, 0xffd27a); }
        for (let k = 0; k < tops.length; k++) {
          const A = tops[k], B = tops[(k + 1) % tops.length];
          if (!A || !B) continue;
          const len = Math.hypot(B[0] - A[0], B[2] - A[2]), rot = -Math.atan2(B[2] - A[2], B[0] - A[0]);
          const at = (t: number): [number, number, number] => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t - Math.sin(Math.PI * t) * 0.55, A[2] + (B[2] - A[2]) * t];
          for (let j = 0; j < 4; j++) {
            const p = at(j / 4), q = at((j + 1) / 4);
            const sl = Math.hypot(q[0] - p[0], q[2] - p[2]);
            put((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2, sl, 0.025, 0.025, rot, 0xe8dcc0, Math.atan2(q[1] - p[1], sl));
          }
          const nflags = Math.max(2, Math.floor(len / 0.6));
          for (let j = 1; j < nflags; j++) {
            const p = at(j / nflags);
            put(p[0], p[1] - 0.17, p[2], 0.22, 0.3, 0.02, rot, cols[(j + k * 3) % cols.length]);
          }
          if (lit) { const m = at(0.5); light(m[0], m[1] - 0.12, m[2], 0.13, 0xffe2a0); }
        }
        // la mesa larga, con lo que trajo cada casa
        if (L.table) {
          const T = L.table, ty = H(T.x, T.z);
          put(T.x, ty + 0.74, T.z, 2.6, 0.08, 0.85, T.rot, 0x8a6a48);
          for (const [lx, lz] of [[-1.15, -0.32], [1.15, -0.32], [-1.15, 0.32], [1.15, 0.32]]) {
            const [x, z] = loc(T.x, T.z, T.rot, lx, lz);
            put(x, ty + 0.36, z, 0.08, 0.72, 0.08, T.rot, 0x6b4f33);
          }
          const foods = [0xd9a35b, 0xb8423a, 0xc9c27a, 0x9fb7c9, 0xe0c08a];
          const nfood = Math.min(14, g.food);
          for (let k = 0; k < nfood; k++) {
            const [x, z] = loc(T.x, T.z, T.rot, -1.1 + (k % 7) * 0.36, k < 7 ? -0.18 : 0.18);
            put(x, ty + 0.83, z, 0.22, 0.1, 0.16, T.rot + k, foods[(k * 3 + g.id) % foods.length]);
          }
          if (lit) { const [x, z] = loc(T.x, T.z, T.rot, 0, 0); light(x, ty + 0.98, z, 0.1, 0xffd27a); }
        }
      } else {
        const cols = [0xd94f5c, 0xf2d06b, 0x5b8bd9, 0xf4f1ea];
        const tops: [number, number, number][] = [];
        for (let k = 0; k < 8; k++) {
          const a = face + k * (Math.PI * 2 / 8), x = g.x + Math.cos(a) * (g.rad + 0.8), z = g.z + Math.sin(a) * (g.rad + 0.8), y = H(x, z);
          put(x, y + 1.1, z, 0.08, 2.2, 0.08, 0, 0x7b5a3a);
          put(x, y + 1.95, z, 0.03, 0.32, 0.42, a, cols[k % 4]);
          tops.push([x, y + 2.15, z]);
          if (night || hourOf(s.tick) >= 18.5) light(x, y + 2.25, z, 0.16, 0xffd27a);
        }
        for (let k = 0; k < tops.length; k++) {
          const [x, y, z] = tops[k], [x2, y2, z2] = tops[(k + 1) % tops.length];
          const len = Math.hypot(x2 - x, z2 - z);
          put((x + x2) / 2, (y + y2) / 2 - 0.15, (z + z2) / 2, len, 0.03, 0.03, -Math.atan2(z2 - z, x2 - x), 0xe8dcc0);
        }
      }
    }
    this.props.count = n; this.glow.count = ng;
    this.props.instanceMatrix.needsUpdate = true; this.glow.instanceMatrix.needsUpdate = true;
    if (this.props.instanceColor) this.props.instanceColor.needsUpdate = true;
    if (this.glow.instanceColor) this.glow.instanceColor.needsUpdate = true;
  }

  // --------------------------------------------------------------- edificios
  private buildingMesh(st: Structure, cut = -1, mat: THREE.Material = this.bodyMat): THREE.Group {
    const g = new THREE.Group();
    const d = this.sim.designById(st.design);
    if (d) {
      const ck = `${d.id}:${cut}`;
      let geo = cut >= 0 ? this.cutCache.get(ck) : this.designCache.get(d.id);
      if (!geo) { geo = designGeometry(d, cut); if (cut >= 0) this.cutCache.set(ck, geo); else this.designCache.set(d.id, geo); }
      const body = new THREE.Mesh(geo.body, mat);
      body.castShadow = true; body.receiveShadow = true;
      g.add(body);
      if (geo.wins) g.add(new THREE.Mesh(geo.wins, d.glass ? this.winGlass : this.winOpen));
      // terraza a medida: tan honda como baja el terreno bajo el edificio
      const W = d.kind === 'pozo' ? 3 : d.kind === 'monumento' ? 4.2 * (0.8 + d.size * 0.35) : [0, 3.0, 4.4, 6.0][d.size];
      const D = d.kind === 'pozo' ? 3 : d.kind === 'monumento' ? W : [0, 2.6, 3.6, 4.8][d.size];
      const r = Math.max(W, D) / 2 + 0.2;
      let low = st.y;
      for (let k = 0; k < 8; k++) low = Math.min(low, this.sim.world.heightAt(st.x + Math.cos(k * 0.785) * r, st.z + Math.sin(k * 0.785) * r));
      const depth = st.y - low + 0.15;
      if (depth > 0.3) {
        // un cordón de piedra al ras del piso y, abajo, el terraplén de tierra con pasto que nivela la ladera
        const curb = Math.min(depth, 0.45);
        const pl = new THREE.Mesh(this.plinthGeo, this.plinthMat);
        pl.scale.set(W + 0.5, curb, D + 0.5); pl.position.y = -curb / 2 + 0.05;
        pl.castShadow = true; pl.receiveShadow = true;
        g.add(pl);
        if (depth > curb + 0.1) {
          const my = 0.05 - curb + 0.1;
          const m = new THREE.Mesh(this.terrace(st, W + 0.5, D + 0.5, depth - curb + 0.3, st.y + my), this.moundMat);
          m.position.y = my; m.userData.own = true;
          m.castShadow = true; m.receiveShadow = true;
          g.add(m);
        }
      }
    }
    g.position.set(st.x, st.y, st.z); g.rotation.y = st.rot;
    return g;
  }
  /** Terraplén: de la base del edificio baja en talud hasta el suelo (cada punto del pie, apoyado en el terreno que
   *  tiene debajo, así no queda colgando en las laderas empinadas); tierra pisada arriba, pasto abajo. */
  private terrace(st: Structure, w: number, d: number, depth: number, topY: number) {
    const sp = clamp(depth * 0.6, 0.3, 4);
    const a = w / 2, b = d / 2, A = a + sp, B = b + sp;
    const cs = Math.cos(st.rot), sn = Math.sin(st.rot);
    const foot = (lx: number, lz: number) => Math.min(0, this.sim.world.heightAt(st.x + lx * cs + lz * sn, st.z - lx * sn + lz * cs) - topY - 0.3);
    const top = new THREE.Color(0x766a48), bot = new THREE.Color(0x527a3a);
    const pos: number[] = [], col: number[] = [], N = 4;
    // cada cara vista de afuera: de la esquina izquierda a la derecha
    for (const [x0, z0, x1, z1] of [[-1, 1, 1, 1], [1, -1, -1, -1], [1, 1, 1, -1], [-1, -1, -1, 1]]) {
      for (let i = 0; i < N; i++) {
        const f0 = i / N, f1 = (i + 1) / N;
        const ux0 = lerp(x0, x1, f0), uz0 = lerp(z0, z1, f0), ux1 = lerp(x0, x1, f1), uz1 = lerp(z0, z1, f1);
        const t0 = [ux0 * a, 0, uz0 * b], t1 = [ux1 * a, 0, uz1 * b];
        const b0 = [ux0 * A, foot(ux0 * A, uz0 * B), uz0 * B], b1 = [ux1 * A, foot(ux1 * A, uz1 * B), uz1 * B];
        for (const v of [t0, b0, b1, t0, b1, t1]) {
          pos.push(v[0], v[1], v[2]);
          const c = v[1] < -0.01 ? bot : top; col.push(c.r, c.g, c.b);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    return geo;
  }
  /** La obra: solar marcado, materiales apilados, andamios y muros que suben con el trabajo. */
  private scaffold(st: Structure): THREE.Group {
    const g = new THREE.Group();
    const d = this.sim.designById(st.design);
    const k = new Kit();
    const W = d ? [0, 3.0, 4.4, 6.0][d.size] : 3, D = d ? [0, 2.6, 3.6, 4.8][d.size] : 2.6;
    const H = d ? 2.1 * d.floors : 2.1;
    const p = clamp(st.progress / Math.max(1, st.work), 0, 1), del = deliveredFrac(st);
    k.add(box(W + 0.6, 0.06, D + 0.6, 1), 0x8a7558, 'liso', 0, 0.03, 0);
    if (p > 0.04) k.add(box(W, H * p, D, d ? WALL_DEN[d.wall] : 1.5), d ? WALL_COLOR[d.wall] : 0x9a8a6a, d ? WALL_PAT[d.wall] : 'liso', 0, (H * p) / 2 + 0.05, 0);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as [number, number][]) {
      k.add(box(0.12, H + 0.6, 0.12, 1), 0x9b7f55, 'liso', sx * (W / 2 + 0.3), (H + 0.6) / 2, sz * (D / 2 + 0.3));
    }
    if (p > 0.25) k.add(box(W + 0.8, 0.08, 0.3, 1), 0x9b7f55, 'tablas', 0, H * Math.min(p, 0.9), D / 2 + 0.3);
    if (del > 0.02) k.add(box(1.4, 0.15 + del * 0.9, 1.0, 1.5), d ? WALL_COLOR[d.wall] : 0x7b6240, d ? WALL_PAT[d.wall] : 'liso', W / 2 + 1.3, (0.15 + del * 0.9) / 2, 0);
    const geo = k.build();
    const m = new THREE.Mesh(geo.body, this.bodyMat);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    g.userData.own = true;
    g.position.set(st.x, st.y, st.z); g.rotation.y = st.rot;
    return g;
  }
  /** El edificio abierto: lo de afuera cortado a la altura de la planta, y adentro el cuarto con sus muebles. */
  private openMesh(st: Structure): THREE.Group {
    const g = new THREE.Group();
    g.add(this.buildingMesh(st, this.cutFloor, this.roomMat));
    const room = buildRoom(this.sim, st, this.cutFloor, { body: this.roomMat, glow: this.glowIn, win: this.winIn });
    if (room) {
      room.group.traverse(o => { if ((o as THREE.Mesh).isMesh) o.userData.own = true; });
      g.add(room.group); g.userData.room = room;
    }
    return g;
  }
  syncStructures() {
    this.walls.sync();
    const alive = new Set(this.sim.structs.map(st => st.id));
    for (const [id, g] of this.structGroups) if (!alive.has(id)) {           // derribados
      this.scene.remove(g);
      g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && (g.userData.own || m.userData.own)) m.geometry.dispose(); });
      this.structGroups.delete(id);
    }
    for (const st of this.sim.structs) {
      const cur = this.structGroups.get(st.id);
      const open = st.built && st.id === this.cut;
      const want = open ? `c${st.design}:${this.cutFloor}:${roomKey(this.sim, st, this.cutFloor)}` : st.built ? `b${st.design}` : `s${Math.floor(clamp(st.progress / Math.max(1, st.work), 0, 1) * Math.max(6, this.sim.designById(st.design)?.floors ?? 1))}-${Math.floor(deliveredFrac(st) * 4)}`;   // las torres suben planta por planta
      if (cur && cur.userData.state === want) continue;
      if (cur) {
        this.scene.remove(cur);
        cur.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && (cur.userData.own || m.userData.own)) m.geometry.dispose(); });
      }
      const g = open ? this.openMesh(st) : st.built ? this.buildingMesh(st) : this.scaffold(st);
      g.userData.state = want;
      g.updateMatrixWorld(true);
      g.userData.box = new THREE.Box3().setFromObject(g);
      this.scene.add(g); this.structGroups.set(st.id, g);
    }
    const og = this.cut ? this.structGroups.get(this.cut) : undefined;
    this.room = (og?.userData.room as Room | undefined) ?? null;
    this.cutSeen = `${this.cut}:${this.cutFloor}`;
  }

  // -------------------------------------------------------------------- loop
  frame(dt: number, selected: number) {
    this.time += dt;
    const s = this.sim;
    const h = this.fastForward ? 13 : hourOf(s.tick);
    const t = ((h - 6) / 12) * Math.PI;
    const elev = Math.sin(t);                                            // altura del sol: 1 al mediodía, 0 al ponerse
    const day = clamp(elev, -0.25, 1);
    const twi = THREE.MathUtils.smoothstep(elev, -0.3, 0.15);           // la luz que queda después de ponerse el sol
    this.sun.position.set(this.target.x + Math.cos(t) * 170, Math.max(-20, elev * 150), this.target.z + 60);
    this.sun.target.position.copy(this.target);
    // de cerca, la sombra se calcula sobre menos terreno y sale más nítida
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera, ext = clamp(this.dolly * 1.5 + 20, 45, 90);
    if (Math.abs(ext - sc.right) > 1.5) {
      sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.updateProjectionMatrix();
      this.sun.shadow.normalBias = (ext / 1024) * 1.4;
    }
    const sunDir = new THREE.Vector3(Math.cos(t) * 170, elev * 150, 60).normalize();
    const wet = this.rainLevel;                                          // con lluvia: más oscuro, más gris, más niebla
    const storm = this.stormLevel, fl = this.flash * this.flash;
    this.sun.intensity = clamp(elev * 1.6, 0, 1) * 2.3 * (1 - wet * 0.58) * (1 - storm * 0.4);
    const warm = clamp(1 - Math.abs(elev) * 1.5, 0, 1);
    this.sun.color.setHSL(lerp(0.13, 0.055, warm), lerp(0.25, 0.85, warm) * (1 - wet * 0.7), 0.62);
    const sunC = this.sunC.copy(this.sun.color);                         // el cielo y el agua llevan el color del sol
    // de noche, la luz que llega es la de la luna: fría, suave, con sombras largas (y su reflejo en el mar)
    const moonUp = THREE.MathUtils.smoothstep(-elev, 0.05, 0.3) * (1 - wet);
    const md = this.moonV.set(-sunDir.x, -sunDir.y + 0.25, -sunDir.z + 0.3).normalize();
    if (elev < -0.04) {
      this.sun.position.set(this.target.x + md.x * 170, this.target.y + md.y * 170, this.target.z + md.z * 170);
      this.sun.intensity = 0.5 * moonUp;
      this.sun.color.setRGB(0.6, 0.7, 0.95);
    }
    this.hemi.intensity = lerp(0.17, 0.82, twi) * (1 - wet * 0.12 * twi) * (1 - storm * 0.25 * twi) + (1 - twi) * wet * 0.07 + fl * 1.1;   // de día, la sombra no es negra: la llena el cielo (y el relámpago)
    this.hemi.color.setHSL(lerp(0.62, 0.6, twi), lerp(0.45, 0.4, twi), lerp(0.55, 0.85, twi));   // de noche, luz de luna
    const skyMat = this.sky.material as THREE.ShaderMaterial;
    // colores tal como se ven en pantalla: cielo hondo arriba, horizonte claro; naranja sólo cerca de la salida y la puesta
    // (se mezclan colores, no tonos: entre el naranja y el azul no hay que pasar por el verde)
    const sunset = clamp(1 - Math.abs(elev - 0.02) / 0.3, 0, 1);
    const dayL = THREE.MathUtils.smoothstep(elev, -0.25, 0.35);
    const topC = this.skyCols.nightTop.clone().lerp(this.skyCols.dayTop, twi).lerp(this.skyCols.duskTop, sunset * 0.35);
    const botC = this.skyCols.nightHor.clone().lerp(this.skyCols.dayHor, dayL).lerp(this.skyCols.sunHor, sunset * 0.15);
    if (wet > 0) { const grey = this.tmpC.setHSL(0.6, 0.05, 0.55 * dayL + 0.05, THREE.SRGBColorSpace); topC.lerp(grey, wet * 0.75); botC.lerp(grey, wet * 0.6); }
    if (storm > 0) { const slate = this.tmpC.setHSL(0.57, 0.12, 0.2 * dayL + 0.03, THREE.SRGBColorSpace); topC.lerp(slate, storm * 0.7); botC.lerp(slate, storm * 0.45); }
    if (fl > 0) { const white = this.tmpC.setRGB(0.82, 0.86, 0.98); topC.lerp(white, fl * 0.55); botC.lerp(white, fl * 0.6); }
    const glow = clamp(1 - Math.abs(elev + 0.04) / 0.3, 0, 1) * (1 - wet * 0.85);
    skyMat.uniforms.top.value.copy(topC); skyMat.uniforms.bot.value.copy(botC);
    skyMat.uniforms.sunDir.value.copy(sunDir); skyMat.uniforms.sunCol.value.copy(sunC);
    skyMat.uniforms.glow.value = glow;
    skyMat.uniforms.moon.value = THREE.MathUtils.smoothstep(-elev, 0.05, 0.3) * (1 - wet);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(botC).lerp(this.tmpC.setRGB(1, 0.55, 0.3), glow * 0.1);
    fog.near = (100 + this.dolly * 0.6) * (1 - wet * 0.5) * (1 - storm * 0.3); fog.far = (380 + this.dolly * 1.6) * (1 - wet * 0.45) * (1 - storm * 0.25);   // desde lejos se ve más lejos
    (this.stars.material as THREE.PointsMaterial).opacity = clamp(-elev * 2.4, 0, 0.9) * (1 - wet);
    this.sky.position.copy(this.cam.position); this.stars.position.copy(this.cam.position);   // el cielo va con quien mira
    const wm = (this.water.material as THREE.ShaderMaterial).uniforms;
    wm.time.value = this.time; wm.light.value = lerp(0.16, 1, twi) * (1 - wet * 0.3) * (1 - storm * 0.2) + fl * 0.5; wm.wet.value = wet;
    wm.storm.value = storm; (wm.wdir.value as THREE.Vector2).set(this.wdx, this.wdz);
    if (elev < -0.04) { wm.sunDir.value.copy(md); wm.sunCol.value.setRGB(0.75, 0.82, 1); wm.sunUp.value = moonUp * 0.45; }
    else { wm.sunDir.value.copy(sunDir); wm.sunCol.value.copy(sunC); wm.sunUp.value = clamp(elev * 4, 0, 1); }
    wm.skyTop.value.copy(topC); wm.skyBot.value.copy(botC);
    wm.fogCol.value.copy(fog.color); wm.fogNear.value = fog.near; wm.fogFar.value = fog.far; wm.glow.value = glow;
    this.syncClouds(dt, twi);
    this.waterLife();
    this.syncBoats(dt);
    this.windU.time.value = this.time; this.windU.wind.value = 1 + wet * 2.2 + this.stormLevel * 3.2;
    if (Math.abs(s.tick - this.wearAt) >= 24) { this.wearAt = s.tick; this.syncWear(); }   // los caminos, cada tanto
    const night = day < 0.08;
    const lit = s.power;                                                  // con luz eléctrica, las ventanas brillan más blancas
    this.winOpen.color.setHex(night ? (lit ? 0xf2dfb0 : 0xffb84d) : 0x241c14);
    this.winGlass.color.setHex(night ? (lit ? 0xe9ddb8 : 0xffd27a) : 0x7aa0b8);
    this.winIn.color.setRGB(lerp(0.09, 0.84, twi), lerp(0.12, 0.9, twi), lerp(0.18, 0.94, twi));   // de adentro: el cielo que se ve por la ventana
    if (lit && night) this.hemi.intensity = Math.max(this.hemi.intensity, 0.24);   // el resplandor de la ciudad

    // a quién se mira de cerca: a quien vivís (por detrás) o a quien seguís; si está adentro, su casa se abre
    const occ = occupancy(s, this.cut);
    if (!this.ctrl) {
      const pl = this.follow ? occ.get(this.follow) : undefined;
      this.cut = pl ? pl.st.id : 0; this.cutFloor = pl ? pl.spot.f : 0;
    }
    if (`${this.cut}:${this.cutFloor}` !== this.cutSeen) this.syncStructures();
    const who = this.ctrl || this.follow;
    if (who) {
      const a = s.byId(who);
      if (a && a.alive) this.target.lerp(this.tV.set(a.rx, a.ry + (this.ctrl ? 1.15 : 1), a.rz), this.ctrl ? Math.min(1, dt * 9) : 0.12);
    }
    if (this.ease) {
      const k = Math.min(1, dt * 2.6), e = this.ease;
      if (e.dolly !== undefined) { this.dolly = lerp(this.dolly, e.dolly, k); if (Math.abs(this.dolly - e.dolly) < 0.05) delete e.dolly; }
      if (e.pitch !== undefined) { this.pitch = lerp(this.pitch, e.pitch, k); if (Math.abs(this.pitch - e.pitch) < 0.004) delete e.pitch; }
      if (e.yaw !== undefined) {                                   // por el lado más corto
        const d = Math.atan2(Math.sin(e.yaw - this.yaw), Math.cos(e.yaw - this.yaw));
        this.yaw += d * k; if (Math.abs(d) < 0.004) delete e.yaw;
      }
      if (e.dolly === undefined && e.pitch === undefined && e.yaw === undefined) this.ease = null;
    }
    // si un edificio queda entre la cámara y lo que se mira, la cámara sube hasta verlo por encima del techo
    const need = this.fastForward ? 0 : this.overBuildings();
    this.lift = need > this.lift ? lerp(this.lift, need, Math.min(1, dt * 7)) : lerp(this.lift, need, Math.min(1, dt * 1.6));
    const pitch = Math.min(1.36, this.pitch + this.lift);
    this.cam.position.set(
      this.target.x + Math.sin(this.yaw) * Math.cos(pitch) * this.dolly,
      this.target.y + Math.sin(pitch) * this.dolly,
      this.target.z + Math.cos(this.yaw) * Math.cos(pitch) * this.dolly);
    this.cam.lookAt(this.target);
    this.syncRoom(dt, night);

    const d = this.dummy;
    let i = 0, nb = 0;
    this.ng = 0; this.nr = 0; this.nFoam = 0;
    this.syncDance();
    const escorts = new Set<number>();                                     // los que cargan a un náufrago al hombro
    for (const b of s.agents) if (b.alive && b.stranded && b.escort) escorts.add(b.escort);
    for (const a of s.agents) {
      if (!a.alive) { this.placed.delete(a.id); this.strikeK.delete(a.id); this.fishSeen.delete(a.id); this.fishZ.delete(a.id); this.catchAt.delete(a.id); continue; }
      if (i >= this.MAXA) continue;
      if (this.fastForward) { a.rx = lerp(a.rx, a.x, 0.5); a.rz = lerp(a.rz, a.z, 0.5); a.ry = lerp(a.ry, a.y, 0.5); }
      else if (a.id === this.ctrl) this.alongTrail(a);                      // a quien manejás lo frenan las paredes de verdad
      else { this.alongTrail(a, this.walk(a, occ.get(a.id))); const fl = this.walls.floorUnder(a.rx, a.rz); if (fl > a.ry) a.ry = fl; }
      if (a.afloat || a.swim) a.ry = 0;                                     // en el bote o nadando: sobre el agua, no sobre el fondo
      const dp = this.fastForward ? undefined : this.partyPose.get(a.id);  // bailando en la ronda de la fiesta
      if (dp) { const k = Math.min(1, dt * 5); a.rx = lerp(a.rx, dp.x, k); a.rz = lerp(a.rz, dp.z, k); a.ry = s.world.heightAt(a.rx, a.rz); }
      const y = ageYears(a);
      const sc = (y < 16 ? lerp(0.52, 1, clamp(y / 16, 0, 1)) : 1) * a.height;
      const carrier = a.stranded && a.escort ? s.byId(a.escort) : undefined;
      // la figura entera: de pie mirando adonde va, o tendida (en la arena, o al hombro de quien la carga)
      const ph = this.time * 8.5 + a.id * 1.7, walk = clamp(a.moving, 0, 1);
      let swing = Math.sin(ph) * 0.55 * walk, armA = -swing * 0.85, armB = swing * 0.85, seated = false;
      const op = a.plan?.steps[a.plan.i]?.op;
      // ¿está acomodado? adentro, en su lugar (su cama, su silla, su banco); afuera, tendido al raso o sentado en el suelo
      const pl = occ.get(a.id);
      let m = this.placed.get(a.id);
      const outPose: Pose | '' = pl || a.stranded || walk > 0.1 ? '' : op === 'dormir' || bedridden(a) ? 'tendido'
        : op === 'fogon' || (op === 'esperar' && a.plan?.goal === 'vagar') || (op === 'pasatiempo' && !a.plan?.steps[a.plan.i]?.a1) ? 'suelo' : '';
      if (pl || outPose) {
        if (!m) { m = { x: a.x, z: a.z, fy: a.y, sy: 0, rot: a.facing, pose: 'pie', b: 0, st: -1, f: 0, wool: -1 }; this.placed.set(a.id, m); }
        if (pl) {
          const w = spotWorld(pl.st, pl.spot);
          m.x = w.x; m.z = w.z; m.fy = w.y; m.sy = pl.spot.y; m.rot = w.rot; m.pose = pl.pose; m.st = pl.st.id; m.f = pl.spot.f; m.wool = pl.spot.wool ?? -1;
        } else if (m.st !== 0) {                                         // recién se acomoda al raso: ahí donde está
          m.x = a.x; m.z = a.z; m.fy = a.y; m.sy = 0.04; m.rot = a.facing + (outPose === 'tendido' ? Math.PI : 0); m.pose = outPose || 'suelo'; m.st = 0; m.f = 0; m.wool = -2;
        }
        if (!pl || a.id === this.ctrl || this.fastForward || !this.walls.has(pl.st.id) || this.walls.inside(pl.st.id, a.rx, a.rz) || this.alpha > 0.995)
          m.b = Math.min(1, m.b + dt * 1.6);                                   // adentro, recién cuando entró por la puerta
      } else if (m) { m.b -= dt * 1.6; if (m.b <= 0) { this.placed.delete(a.id); m = undefined; } }
      if (m && this.cut && m.st === this.cut && m.f > this.cutFloor) continue;   // en una planta de arriba de la abierta: no se ve
      if (a.stranded) {
        const csc = carrier ? carrier.height : 1;
        const cb = carrier && carrier.moving > 0.1 ? Math.abs(Math.sin(this.time * 7 + carrier.id)) * 0.09 : 0;
        const ang = carrier ? carrier.facing + Math.PI / 2 : a.facing;
        const px = carrier ? carrier.rx - Math.cos(carrier.facing) * 0.2 : a.rx, pz = carrier ? carrier.rz - Math.sin(carrier.facing) * 0.2 : a.rz;
        const py = carrier ? carrier.ry + 1.45 * csc + cb : a.ry + 0.2 * sc;
        this.fE.set(0, -ang + Math.PI / 2, Math.PI / 2, 'YXZ');
        this.fV.set(px - Math.cos(ang) * 0.75 * sc, py, pz - Math.sin(ang) * 0.75 * sc);
        swing = 0; armA = 0.2; armB = -0.2;
      } else {
        const bob = walk > 0.1 ? Math.abs(Math.sin(ph)) * 0.06 : 0;
        this.fE.set(a.needs.dolor > 0.35 ? 0.12 : 0, -(dp ? dp.face : a.facing) + Math.PI / 2, 0, 'YXZ');
        this.fV.set(a.rx, a.ry + bob, a.rz);
        if (dp) {                                                          // el paso de baile: saltito, piernas y brazos
          const beat = this.time * (dp.pair ? 7.4 : 6.2) + a.id * 0.7;
          swing = Math.sin(beat) * (dp.pair ? 0.42 : 0.32);
          this.fV.y += Math.abs(Math.sin(beat)) * (dp.kid ? 0.13 : 0.07);
          if (dp.pair) { armA = -1.35; armB = -0.55 + Math.sin(beat) * 0.2; }
          else {
            const hey = Math.sin(this.time * 0.9 + (a.id % 7)) > 0.8;           // cada tanto, «¡hey!»: los brazos arriba
            armA = armB = hey ? -2.7 : -0.42 + Math.sin(beat) * 0.18;
          }
        }
        if (walk < 0.1 && op && WORK_OPS.has(op)) {                       // trabajando: los brazos van y vienen (el hacha, el pico, la pala)
          const w = Math.sin(this.time * 6.5 + a.id);
          armA = -1.1 - w * 0.7; armB = -1.0 - w * 0.7;
        } else if (walk < 0.1 && op === 'hablar') { armA = -0.25 - Math.sin(this.time * 3 + a.id) * 0.25; }
        const bt = a.afloat ? s.boatById(a.afloat) : undefined;
        if (bt) {                                                          // sentado en el bote, meciéndose con el agua
          const t = this.time + bt.id * 1.37, sp = this.sea(a.rx, a.rz, a.facing, t);
          this.fV.set(a.rx, sp.y + (bt.kind === 'canoa' ? 0.1 : 0.24) + 0.05 - 0.58 * sc, a.rz);
          this.fE.set(sp.pitch, -a.facing + Math.PI / 2, sp.roll, 'YXZ');
          seated = true;
          if (walk > 0.1) {
            if (bt.kind === 'canoa') { const sw = Math.sin(t * 3.4); armA = -1.15 + sw * 0.5; armB = -1.15 - sw * 0.5; }
            else if (bt.kind === 'bote') armA = armB = -1.05 + Math.sin(t * 3.4) * 0.5;
            else { armA = -0.55; armB = -0.2; }                                // la caña del timón, el volante
          } else if (op !== 'pescarMar') { armA = -0.35; armB = -0.3; }
        }
      }
      // lo que tiene en la mano o lleva encima (de pie: ni sentado ni acostado, ni cargando a alguien al hombro)
      const gear = !m && !a.stranded && !escorts.has(a.id) ? this.gearOf(a, op, walk, y) : null;
      if (gear?.g === 'caña') this.rodState(a, gear, sc, this.fV.y);
      else if (this.fishSeen.has(a.id)) { this.fishSeen.delete(a.id); this.fishZ.delete(a.id); }
      if (gear) switch (gear.g) {
        case 'caña': armA = -0.95 - gear.k * 0.55; armB = -0.62; break;          // la caña adelante; al sacar uno, para arriba
        case 'sarta': armB = 0.05; break;                                    // los pescados colgando de la mano
        case 'troncos': armA = -2.0; break;                                  // la mano sobre los troncos, al hombro
        case 'bloques': armA = armB = -1.05; break;                          // en brazos, adelante
        case 'lanza': armA = -0.32; break;                                   // la lanza firme
        case 'balde': armA = 0.06; break;                                    // el balde colgando
        case 'canasta': armB = -0.45; break;                                 // la canasta en la otra mano
      }
      const hk = gear && walk < 0.1 && this.onStrike ? HIT_OF[gear.g] : undefined;
      if (hk) {                                                              // el golpe: cuando el brazo llega abajo
        const k = Math.floor((this.time * 6.5 + a.id - 4.712389) / 6.283185), prev = this.strikeK.get(a.id);
        if (prev !== undefined && k !== prev) this.onStrike!(hk, a.rx, a.rz);
        this.strikeK.set(a.id, k);
      }
      if (a.swim && !a.stranded) {                                         // nadando: casi acostado, la cabeza afuera, crol y patada
        const ph2 = this.time * 3.3 + a.id, lean = 1.2;
        this.fE.set(lean, -a.facing + Math.PI / 2, Math.sin(ph2) * 0.25, 'YXZ');
        this.fV.set(a.rx, 0.08 + this.swellAt(a.rx, a.rz) + 0.12 - 1.38 * sc * Math.cos(lean) + Math.sin(ph2 * 2) * 0.03, a.rz);
        armA = -(ph2 % (Math.PI * 2)); armB = armA - Math.PI;
        swing = Math.sin(this.time * 9 + a.id) * 0.28;
        const fx = Math.cos(a.facing), fz = Math.sin(a.facing), hd = 1.38 * sc * Math.sin(lean);
        this.foamAt(a.rx + fx * hd, a.rz + fz * hd, 0.85 + Math.sin(ph2 * 2) * 0.12, 0.55);          // la cabeza y los brazos revuelven el agua
        this.foamAt(a.rx + fx * 0.1, a.rz + fz * 0.1, 0.55 + Math.abs(Math.sin(this.time * 9 + a.id)) * 0.2, 0.45);   // y la patada
        if (!this.fastForward && Math.random() < dt * 3) this.ripple(a.rx + fx * hd, a.rz + fz * hd, 0.45);
      }
      let legA = swing, legB = -swing;
      if (seated) legA = legB = -1.15;
      this.fQ.setFromEuler(this.fE);
      if (m && !a.stranded) {
        // de pie a acostado (o sentado): el cuerpo gira y baja de a poco
        const e = m.b * m.b * (3 - 2 * m.b);
        let px = m.x, pz = m.z, py = m.fy, lp = 0, aA = armA, aB = armB, ry = m.fy;
        if (m.pose === 'tendido') {
          const ch = Math.cos(m.rot), sh = Math.sin(m.rot);                   // m.rot: hacia dónde queda la cabeza
          px -= ch * 0.74 * sc; pz -= sh * 0.74 * sc; py = m.fy + m.sy + 0.2 * sc;
          this.eB.set(-Math.PI / 2, Math.atan2(-ch, -sh), 0, 'YXZ');
          aA = 0.06; aB = -0.06; ry = m.fy + m.sy - 0.7;
        } else if (m.pose === 'sentado' || m.pose === 'suelo') {
          py = m.fy + m.sy + (m.pose === 'sentado' ? 0.05 : 0.1) - 0.58 * sc;
          this.eB.set(0, -m.rot + Math.PI / 2, 0, 'YXZ');
          lp = m.pose === 'sentado' ? -1.15 : -1.45;
          const eat = op === 'cenar' || op === 'comer' || (op === 'esperar' && a.plan?.steps[a.plan.i]?.label === 'comer');
          aA = eat ? -0.95 - Math.sin(this.time * 3.2 + a.id) * 0.35 : op === 'hablar' ? armA - 0.3 : op === 'estudiar' ? -0.8 : -0.5;
          aB = eat ? -0.6 : op === 'estudiar' ? -0.75 : -0.42;
          ry = py;
        } else this.eB.set(0, -m.rot + Math.PI / 2, 0, 'YXZ');
        this.qB.setFromEuler(this.eB);
        this.fQ.slerp(this.qB, e);
        this.fV.lerp(this.vB.set(px, py, pz), e);
        legA = lerp(legA, lp, e); legB = lerp(legB, lp, e);
        armA = lerp(armA, aA, e); armB = lerp(armB, aB, e);
        a.rx = lerp(a.rx, m.x, e); a.rz = lerp(a.rz, m.z, e); a.ry = lerp(a.ry, ry, e);
        if (m.pose === 'tendido' && e > 0.05 && nb < this.MAXA) {               // tapado hasta el pecho
          const ch = Math.cos(m.rot), sh = Math.sin(m.rot);
          const top = py + 0.27 * sc, bot = m.fy + m.sy - 0.03, hgt = Math.max(0.02, (top - bot) * e);
          d.position.set(px + ch * 0.52 * sc, bot + hgt / 2, pz + sh * 0.52 * sc); d.rotation.set(0, -m.rot, 0);
          d.scale.set(1.1 * sc, hgt, 0.68 * sc); d.updateMatrix();
          this.blankets.setMatrixAt(nb, d.matrix);
          this.blankets.setColorAt(nb, this.tmpC.setHex(m.wool >= 0 ? WOOL[m.wool % WOOL.length] : m.wool === -2 ? 0x7d6a52 : 0xd9d0bd));
          nb++;
        }
      }
      this.fS.set(sc, sc, sc);
      this.fM.compose(this.fV, this.fQ, this.fS);
      if (gear?.g) this.drawGear(gear, armA, armB);
      const part = (m: THREE.InstancedMesh, k: number, x: number, yy: number, z: number, pitch: number) => {
        this.pQ.setFromAxisAngle(AX, pitch);
        this.pM.compose(this.fS.set(x, yy, z), this.pQ, this.one);
        this.oM.multiplyMatrices(this.fM, this.pM);
        m.setMatrixAt(k, this.oM);
      };
      part(this.bodies, i, 0, 0.87, 0, 0);
      part(this.heads, i, 0, 1.38, 0, 0);
      part(this.hair, i, 0, 1.4, 0, 0);
      part(this.legs, i * 2, -0.09, 0.58, 0, legA); part(this.legs, i * 2 + 1, 0.09, 0.58, 0, legB);   // de costado, y se balancean hacia adelante y atrás
      part(this.arms, i * 2, -0.27, 1.13, 0, armA); part(this.arms, i * 2 + 1, 0.27, 1.13, 0, armB);
      // la ropa: el color de la familia (o del cargo); el pantalón, más oscuro; el pelo, el suyo (cano con los años)
      this.col.setHex(a.role === 'presidente' ? 0xd8b24c : a.role === 'guardia' ? 0x5b6f8c : s.gov.outlaws.has(a.id) ? 0x7a2f2f : TINTS[a.tint]);
      if (a.needs.dolor > 0.3) this.col.lerp(this.tmpC.setHex(0x9c3b3b), 0.3);
      if (a.plot) this.col.lerp(this.tmpC.setHex(0x4a3355), 0.25);
      this.bodies.setColorAt(i, this.col);
      this.arms.setColorAt(i * 2, this.col); this.arms.setColorAt(i * 2 + 1, this.col);
      this.col.multiplyScalar(0.5);
      this.legs.setColorAt(i * 2, this.col); this.legs.setColorAt(i * 2 + 1, this.col);
      this.col.setHSL(0.08, 0.35, lerp(0.72, 0.38, a.skin / 4));
      this.heads.setColorAt(i, this.col);
      this.col.setHex(HAIR[(a.id * 2654435761 >>> 0) % HAIR.length]);
      if (y > 52) this.col.lerp(this.tmpC.setHex(0xd8d6d0), clamp((y - 52) / 18, 0, 1));
      this.hair.setColorAt(i, this.col);
      i++;
    }
    this.bodies.count = i; this.heads.count = i; this.hair.count = i; this.legs.count = i * 2; this.arms.count = i * 2;
    for (let k = this.nFoam; k < this.foam.length; k++) this.foam[k].visible = false;
    this.blankets.count = nb; this.blankets.instanceMatrix.needsUpdate = true;
    this.gear.count = this.ng; this.gearR.count = this.nr;
    for (const m of [this.gear, this.gearR]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    if (this.blankets.instanceColor) this.blankets.instanceColor.needsUpdate = true;
    for (const m of [this.bodies, this.heads, this.hair, this.legs, this.arms]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }

    this.syncProps(night);
    this.syncFire();
    this.syncWeather(dt);
    this.syncSpace(dt, night);

    let nd = 0;
    for (const dg of s.dogs) {
      if (!dg.alive || nd >= 96) continue;
      if (this.fastForward) { dg.rx = lerp(dg.rx, dg.x, 0.5); dg.rz = lerp(dg.rz, dg.z, 0.5); dg.ry = lerp(dg.ry, dg.y, 0.5); }
      else this.alongTrail(dg, this.walkDog(dg));
      const pup = Math.min(1, (s.tick - dg.born) / (TICKS_PER_DAY * 72 * 1.2));
      const sc = dg.size * (0.55 + 0.45 * pup);
      const bob = dg.moving > 0.1 ? Math.abs(Math.sin(this.time * 11 + dg.id)) * 0.05 : 0;
      d.position.set(dg.rx, dg.ry + bob, dg.rz); d.rotation.set(0, -dg.facing, 0); d.scale.set(sc, sc, sc); d.updateMatrix();
      this.dogMesh.setMatrixAt(nd, d.matrix);
      this.col.setHex(COATS[dg.coat]);
      if (dg.hunger > 0.8) this.col.lerp(new THREE.Color(0x4a4038), 0.25);
      this.dogMesh.setColorAt(nd, this.col);
      nd++;
    }
    this.dogMesh.count = nd;
    this.dogMesh.instanceMatrix.needsUpdate = true;
    if (this.dogMesh.instanceColor) this.dogMesh.instanceColor.needsUpdate = true;

    const sel = selected ? s.byId(selected) : undefined;
    if (sel && sel.alive) { this.ring.visible = true; this.ring.position.set(sel.rx, sel.ry + 0.06, sel.rz); }
    else this.ring.visible = false;

    // la cámara nunca debajo del suelo (detrás de un cerro, se levanta)
    const ground = s.world.heightAt(this.cam.position.x, this.cam.position.z) + 1.6;
    if (this.cam.position.y < ground) { this.cam.position.y = ground; this.cam.lookAt(this.target); }
    // lo que tapa: de cerca se abre (a quien vivís, siempre; mirando desde arriba, sólo al acercarse)
    const close = this.ctrl ? 1 : 1 - clamp((this.dolly - 36) / 18, 0, 1);
    this.seeU.r.value = close > 0.01 ? (this.ctrl ? 2.4 : 1.9 + this.dolly * 0.05) * close : 0;
    this.seeU.cam.value.copy(this.cam.position); this.seeU.tgt.value.copy(this.target);
    this.nightGlow = lerp(this.nightGlow, night ? 1 : 0, Math.min(1, dt * 1.5));
    if (this.composer && this.bloom && this.nightGlow > 0.02) {
      this.bloom.strength = 0.85 * this.nightGlow;
      this.composer.render(dt);
    } else this.rr.render(this.scene, this.cam);
  }

  /** Cuánto más hay que inclinar la cámara para que ningún edificio tape lo que se mira (0: nada tapa). */
  private overBuildings(): number {
    const tx = this.target.x, ty = this.target.y, tz = this.target.z;
    const hx = Math.sin(this.yaw), hz = Math.cos(this.yaw), L = Math.cos(this.pitch) * this.dolly;
    const camY = (along: number) => ty + Math.tan(this.pitch) * along;
    let need = this.pitch;
    for (const [id, g] of this.structGroups) {
      if (id === this.cut) continue;
      const b = g.userData.box as THREE.Box3 | undefined;
      if (!b || b.max.y < ty + 0.4) continue;
      const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
      const rad = Math.hypot(b.max.x - b.min.x, b.max.z - b.min.z) / 2 * 0.86;
      const dx = cx - tx, dz = cz - tz, along = dx * hx + dz * hz;
      if (along + rad < 0.3 || along - rad > L) continue;                    // ni entre la cámara y lo que se mira
      if (Math.abs(dx * hz - dz * hx) > rad + 0.35) continue;                // ni cruzado por la línea
      if (Math.hypot(dx, dz) < rad * 0.7) continue;                          // lo que se mira está adentro (o pegado)
      const near = Math.max(0.8, along - rad);
      if (camY(near) > b.max.y + 0.4) continue;                              // ya se ve por encima
      need = Math.max(need, Math.atan2(b.max.y - ty + 0.7, near));
    }
    // un cerro en el medio: también se sube
    const W = this.sim.world;
    for (let k = 1; k <= 10; k++) {
      const along = (L * k) / 10, gy = W.heightAt(tx + hx * along, tz + hz * along) + 0.5;
      if (gy > camY(along)) need = Math.max(need, Math.atan2(gy - ty, along));
    }
    return Math.max(0, Math.min(1.36, need) - this.pitch);
  }
  /** La pieza abierta: las paredes del lado de la cámara se bajan (para ver adentro); el fuego o la lámpara alumbran. */
  private syncRoom(dt: number, night: boolean) {
    const r = this.room, rl = this.roomLight;
    const st = r ? this.sim.structById(r.st) : undefined;
    if (!r || !st) { rl.intensity = 0; return; }
    const lc = toLocal(st, this.cam.position.x, this.cam.position.z);
    const k = Math.min(1, dt * 7);
    for (const w of r.walls) {
      const [nx, nz] = w.userData.n as number[], [cx, cz] = w.userData.c as number[];
      const outside = (lc.x - cx) * nx + (lc.z - cz) * nz > 0.2;
      w.userData.h = lerp(w.userData.h as number, outside ? 0.27 : 1, k);
      w.scale.y = Math.max(0.01, w.userData.h as number);
      const low = (w.userData.h as number) < 0.62;
      if (w.children[1]) w.children[1].visible = !low;
      if (w.userData.lintel) w.visible = !low;
    }
    if (r.light) {
      const fire = r.tier < 4;
      const flick = fire ? 0.88 + 0.12 * Math.sin(this.time * 11.3) * Math.sin(this.time * 6.1 + 1) : 1;
      rl.color.setHex(fire ? (r.lamp ? 0xffb868 : 0xffa050) : 0xfff0d8);
      rl.position.copy(r.light);
      const on = r.lamp ? (night ? 5.5 : 1.4) : (night ? 11 : 2.5);       // la vela de arriba alumbra menos que el fuego
      rl.intensity = lerp(rl.intensity, on * (r.lamp && fire ? 0.94 + 0.06 * Math.sin(this.time * 7.7) : flick), Math.min(1, dt * 4));
    } else rl.intensity = 0;
  }

  /** El camino de este cuarto de hora, con las paredes: rodea las casas ajenas y entra (o sale) por la puerta de la suya. */
  private walk(a: Agent, pl?: Place): number[] {
    const t = this.sim.tick, n = a.trail.length, p = pl ? pl.st.id : 0;
    const c = this.walkC.get(a.id);
    if (c && c.t === t && c.n === n && c.p === p) return c.tr;
    const m = this.placed.get(a.id);
    const was = m && m.st > 0 ? m.st : this.inDoor.get(a.id) ?? 0;
    const r = this.walls.route(n >= 4 ? a.trail : [a.px, a.pz, a.x, a.z], was, destOf(this.sim, this.walls, a, p, was));
    this.inDoor.set(a.id, r.inside);
    this.walkC.set(a.id, { t, n, p, tr: r.tr });
    if (this.walkC.size > 2 * this.sim.agents.length + 200) for (const k of this.walkC.keys()) if (k > 0 && !this.sim.byId(k)?.alive) { this.walkC.delete(k); this.inDoor.delete(k); }
    return r.tr;
  }
  private walkDog(d: Dog): number[] {
    const t = this.sim.tick, n = d.trail.length, c = this.walkC.get(-d.id);
    if (c && c.t === t && c.n === n) return c.tr;
    const r = this.walls.route(n >= 4 ? d.trail : [d.px, d.pz, d.x, d.z], 0, () => false);
    this.walkC.set(-d.id, { t, n, p: 0, tr: r.tr });
    return r.tr;
  }

  /** Dónde dibujarlo entre un paso y el siguiente: a lo largo del camino que hizo, doblando las esquinas. */
  /** Qué tiene en la mano o lleva encima: la herramienta del trabajo que está haciendo (el hacha de hierro si tiene una,
   *  si no una de piedra), o la carga que lleva a algún lado (troncos al hombro, piedras o ladrillos en brazos, la bolsa
   *  a la espalda); el guardia, su lanza. */
  private gearOf(a: Agent, op: string | undefined, walk: number, y: number) {
    const r = this.gr, inv = a.inv;
    r.g = ''; r.col = 0; r.n = 1;
    if (walk < 0.1 && y >= 6 && !a.carrying && (op === 'pescar' || op === 'pescarMar' || (op === 'pasatiempo' && a.pastime === 'pescar' && !a.plan?.steps[a.plan.i]?.a1))) { r.g = 'caña'; return r; }
    if (a.afloat) return r;                                              // en el bote no se lleva nada a cuestas
    if (y < 11 || a.carrying) return r;
    if (op === 'balde') { r.g = 'balde'; return r; }
    if (walk < 0.1 && op) {
      switch (op) {
        case 'talar': r.g = inv.hacha ? 'hacha' : 'hachaP'; return r;
        case 'minar': case 'excavar': r.g = inv.pico ? 'pico' : 'mazo'; return r;
        case 'cavar': r.g = 'pala'; return r;
        case 'obrar': case 'reformar': case 'fabricar': case 'hacerBote': case 'arreglarBote': r.g = 'martillo'; return r;
        case 'forrajear': case 'hierba': case 'recoger': r.g = 'canasta'; return r;
        case 'atizar': r.g = 'palo'; return r;
        case 'turno': {
          const st = a.plan ? this.sim.structById(a.plan.steps[a.plan.i].a1) : undefined, t = st ? TURNO_TOOL[st.kind] : undefined;
          if (t) { r.g = t; return r; }
          break;
        }
      }
    }
    if (walk >= 0.1) {
      // la carga se ve cuando la lleva a algún lado (a la obra, al almacén, al mercado); si no, sólo si es mucha
      const p = a.plan;
      let haul = false;
      if (p) for (let k = p.i; k < p.steps.length; k++) if (HAUL_OPS.has(p.steps[k].op)) { haul = true; break; }
      const need = haul ? 3 : 16;
      const wood = (inv.madera ?? 0) + (inv.tabla ?? 0);
      let blk = 0, bmax = 0;
      for (const [it, c] of BLOCK_ITEMS) { const n = inv[it] ?? 0; blk += n; if (n > bmax) { bmax = n; r.col = c; } }
      const sack = Math.max(0, (inv.grano ?? 0) - 6) + Math.max(0, (inv.baya ?? 0) - 6) + Math.max(0, (inv.pan ?? 0) - 3) + Math.max(0, (inv.hierba ?? 0) - 4);
      const straw = inv.paja ?? 0, best = Math.max(wood, blk, sack, straw);
      if (best >= need) {
        if (best === wood) { r.g = 'troncos'; r.n = wood >= 10 ? 3 : 2; }
        else if (best === blk) { r.g = 'bloques'; r.n = blk >= 10 ? 2 : 1; }
        else if (best === straw) r.g = 'paja';
        else r.g = 'bolsa';
        return r;
      }
      if ((inv.pescado ?? 0) >= 2) { r.g = 'sarta'; r.n = Math.min(3, inv.pescado ?? 0); return r; }   // de vuelta de pescar
    }
    if (a.role === 'guardia') r.g = 'lanza';
    return r;
  }
  /** Los botes: amarrados frente a su orilla, a medio hacer sobre caballetes, o en el agua con su dueño adentro. */
  private syncBoats(dt: number) {
    const s = this.sim;
    this.nbb = 0; this.nbs = 0;
    for (const b of s.fleet) {
      const a = b.out ? s.byId(b.out) : undefined;
      const sailing = !!a && a.alive && a.afloat === b.id;
      const t = this.time + b.id * 1.37;
      let x = b.wx, z = b.wz, y = 0, rot = b.rot, moving = 0;
      if (sailing) { x = a!.rx; z = a!.rz; rot = a!.facing; moving = clamp(a!.moving, 0, 1); }
      else if (b.adrift) {                                                 // dado vuelta: la quilla para arriba, a la deriva
        const k = Math.min(1, dt * 1.5), dr = this.driftR.get(b.id) ?? { x: b.adrift.x, z: b.adrift.z };
        dr.x = lerp(dr.x, b.adrift.x, k); dr.z = lerp(dr.z, b.adrift.z, k); this.driftR.set(b.id, dr);
        const sp = this.sea(dr.x, dr.z, b.rot + t * 0.05, t);
        this.bE.set(sp.pitch, -(b.rot + t * 0.05) + Math.PI / 2, Math.PI + sp.roll * 0.6, 'YXZ'); this.bQ.setFromEuler(this.bE);
        this.bV.set(dr.x, sp.y + 0.22, dr.z); this.bS.set(1, 1, 1);
        this.boatM.compose(this.bV, this.bQ, this.bS);
        this.drawBoat(b, undefined, 0, t);
        continue;
      }
      else if (b.prog < 1) {                                               // en la playa, sobre los caballetes
        x = b.x + Math.cos(b.rot + Math.PI / 2) * 1.5; z = b.z + Math.sin(b.rot + Math.PI / 2) * 1.5;
        y = Math.max(0.05, this.sim.world.heightAt(x, z)) + 0.42; rot = b.rot + Math.PI / 2;
      } else if (this.fixing(b)) {                                         // lo están arreglando: en la arena, dado vuelta
        this.driftR.delete(b.id);
        const fx = b.x + Math.cos(b.rot + Math.PI / 2) * 1.5, fz = b.z + Math.sin(b.rot + Math.PI / 2) * 1.5;
        this.bE.set(0, -(b.rot + Math.PI / 2) + Math.PI / 2, Math.PI, 'YXZ'); this.bQ.setFromEuler(this.bE);
        this.bV.set(fx, Math.max(0.05, this.sim.world.heightAt(fx, fz)) + 0.5, fz); this.bS.set(1, 1, 1);
        this.boatM.compose(this.bV, this.bQ, this.bS);
        this.drawBoat(b, undefined, 0, t);
        continue;
      }
      this.driftR.delete(b.id);
      const wet = b.prog >= 1;
      const heel = sailing && b.kind === 'velero' && moving > 0.1 ? 0.14 * (1 + this.stormLevel) : 0;
      const sp = wet ? this.sea(x, z, rot, t) : null;
      const bob = sp ? sp.y : 0;
      const pitch = sp ? sp.pitch - (sailing && b.kind === 'lancha' && moving > 0.1 ? 0.09 : 0) : 0;
      const roll = sp ? sp.roll + heel : 0;
      this.bE.set(pitch, -rot + Math.PI / 2, roll, 'YXZ'); this.bQ.setFromEuler(this.bE);
      this.bV.set(x, y + bob, z); this.bS.set(1, 1, 1);
      this.boatM.compose(this.bV, this.bQ, this.bS);
      this.drawBoat(b, sailing ? a! : undefined, moving, t);
      // la estela: ondas que quedan atrás (más con la lancha)
      if (sailing && moving > 0.3 && !this.fastForward) {
        const k = (this.wakeT.get(b.id) ?? 0) + dt * (b.kind === 'lancha' ? 7 : 2.2);
        if (k >= 1) {
          const back = b.kind === 'lancha' ? 2.2 : 1.6;
          this.ripple(x - Math.cos(rot) * back, z - Math.sin(rot) * back, b.kind === 'lancha' ? 0.9 : 0.6);
          this.wakeT.set(b.id, 0);
        } else this.wakeT.set(b.id, k);
      }
    }
    this.boatBox.count = this.nbb; this.boatBox.instanceMatrix.needsUpdate = true;
    if (this.boatBox.instanceColor) this.boatBox.instanceColor.needsUpdate = true;
    this.boatSail.count = this.nbs; this.boatSail.instanceMatrix.needsUpdate = true;
    if (this.boatSail.instanceColor) this.boatSail.instanceColor.needsUpdate = true;
  }
  /** Si el dueño lo está arreglando ahora, al lado. */
  private fixing(b: Bote) {
    const o = b.owner ? this.sim.byId(b.owner) : undefined, st = o?.alive ? o.plan?.steps[o.plan.i] : undefined;
    return !!st && st.op === 'arreglarBote' && st.a1 === b.id && Math.hypot(o!.x - b.x, o!.z - b.z) < 3;
  }
  /** Una tabla del bote, en sus coordenadas (z: hacia la proa; y: arriba), girada en X y después en Y. */
  private bp(x: number, y: number, z: number, sx: number, sy: number, sz: number, col: number, rx = 0, ry = 0) {
    if (this.nbb >= 900) return;
    this.bE2.set(rx, ry, 0, 'YXZ'); this.bQ2.setFromEuler(this.bE2);
    this.bV2.set(x, y, z); this.bS2.set(sx, sy, sz);
    this.partM.compose(this.bV2, this.bQ2, this.bS2).premultiply(this.boatM);
    this.boatBox.setMatrixAt(this.nbb, this.partM);
    this.boatBox.setColorAt(this.nbb, this.tmpC.setHex(col));
    this.nbb++;
  }
  /** Lo que flota en (x, z) mirando hacia rot: cuánto sube con la ola y cómo se inclina (más, cuanto más tormenta). */
  private sea(x: number, z: number, rot: number, t: number) {
    const st = this.stormLevel, rough = 1 + st * 3.2, o = this.seaP;
    const c = Math.cos(rot), sn = Math.sin(rot);
    o.y = this.swellAt(x, z) + Math.sin(t * 1.6) * 0.045 * rough;
    if (st < 0.01) { o.pitch = Math.sin(t * 1.25 + 1) * 0.03; o.roll = Math.sin(t * 1.05) * 0.045; return o; }
    const fwd = (this.swellAt(x + c, z + sn) - this.swellAt(x - c, z - sn)) / 2;
    const side = (this.swellAt(x + sn, z - c) - this.swellAt(x - sn, z + c)) / 2;
    o.pitch = Math.sin(t * 1.25 + 1) * 0.03 * rough - Math.atan(fwd) * 1.2;
    o.roll = Math.sin(t * 1.05) * 0.045 * rough + Math.atan(side) * 1.2;
    return o;
  }
  /** Cuánto subió el agua en (x, z) con la tormenta (lo mismo que dibuja la placa del mar). */
  swellAt(x: number, z: number): number {
    if (this.stormLevel < 0.01) return 0;
    const dep = clamp(-this.sim.world.heightAt(x, z), 0, 8);
    return swellV(x, z, this.time, this.wdx, this.wdz) * this.stormLevel * THREE.MathUtils.smoothstep(dep, 0.4, 3) * SWELL_H;
  }
  private drawBoat(b: Bote, a: Agent | undefined, moving: number, t: number) {
    const P = this.bp.bind(this);
    const done = b.prog >= 1, raw = 0x9a7a52, dark = 0x4a3424;
    const paint = done || b.prog > 0.85 ? b.color : raw;
    const sideH = done ? 1 : Math.min(1, b.prog * 1.4);                     // a medio hacer: las costillas, y los costados que suben
    const stroke = Math.sin(t * 3.4), rowing = !!a && moving > 0.1;
    if (!done) {                                                          // los caballetes y unas tablas sueltas
      for (const zz of [-0.8, 0.8]) { P(0.45, -0.24, zz, 0.08, 0.5, 0.08, dark); P(-0.45, -0.24, zz, 0.08, 0.5, 0.08, dark); P(0, 0.0, zz, 1.1, 0.08, 0.1, dark); }
      P(1.3, -0.38, 0.2, 0.3, 0.05, 2.2, raw, 0, 0.12); P(1.45, -0.33, -0.1, 0.28, 0.05, 2.0, raw, 0, -0.08);
    }
    switch (b.kind) {
      case 'canoa': {                                                     // un tronco ahuecado: oscuro, angosto, con las puntas levantadas
        const w = done ? 0x5b3c22 : 0x7b5a3a;
        P(0, -0.02, 0, 0.5, 0.12, 2.5, dark);
        P(0.27, 0.1, 0, 0.08, 0.26 * sideH, 2.5, w); P(-0.27, 0.1, 0, 0.08, 0.26 * sideH, 2.5, w);
        P(0, 0.1, 1.45, 0.34, 0.24, 0.55, w, -0.25); P(0, 0.1, -1.45, 0.34, 0.24, 0.55, w, 0.25);
        if (a) {                                                          // el remo de pala: de un lado y del otro
          const side = rowing ? (Math.sin(t * 1.7) > 0 ? 1 : -1) : 1, sw = rowing ? stroke * 0.5 : 0;
          P(side * 0.42, 0.42, 0.25 + sw * 0.4, 0.05, 1.3, 0.05, 0xb8955f, 0.5 - sw * 0.6, 0);
          P(side * 0.5, -0.12, 0.62 + sw * 0.7, 0.04, 0.42, 0.17, 0xb8955f, 0.5 - sw * 0.6, 0);
        }
        break;
      }
      case 'bote': case 'velero': case 'lancha': {
        const big = b.kind !== 'bote', L = big ? 3.4 : 2.6, W = big ? 1.2 : 1.0;
        const hull = b.kind === 'bote' ? paint : done ? 0xece7dc : raw;
        P(0, -0.02, 0, W - 0.16, 0.12, L, dark);                                          // el fondo
        P(W / 2, 0.16, 0, 0.08, 0.38 * sideH, L, hull); P(-W / 2, 0.16, 0, 0.08, 0.38 * sideH, L, hull);   // los costados
        P(0, 0.16, -L / 2, W, 0.38 * sideH, 0.08, hull);                                  // la popa
        P(W * 0.24, 0.2, L / 2 + 0.28, 0.08, 0.38 * sideH, 0.8, hull, 0, -0.62);          // la proa
        P(-W * 0.24, 0.2, L / 2 + 0.28, 0.08, 0.38 * sideH, 0.8, hull, 0, 0.62);
        if (!done) for (let k = -1; k <= 1; k++) P(0, 0.2, k * L * 0.3, W, 0.42, 0.06, raw);   // las costillas
        if (done) {
          P(W / 2, 0.36, 0, 0.12, 0.05, L, 0xd9cfb8); P(-W / 2, 0.36, 0, 0.12, 0.05, L, 0xd9cfb8);   // la borda
          if (b.kind !== 'bote') { P(W / 2 + 0.01, 0.27, 0, 0.08, 0.07, L * 0.9, b.color); P(-W / 2 - 0.01, 0.27, 0, 0.08, 0.07, L * 0.9, b.color); }   // la franja
        }
        if (b.kind === 'bote') {
          P(0, 0.24, -0.2, W - 0.1, 0.05, 0.26, 0xb69a6e); P(0, 0.24, 0.75, W - 0.1, 0.05, 0.26, 0xb69a6e);   // los bancos
          if (done) for (const sd of [1, -1]) {                                          // los remos: en el agua remando; si no, adentro
            if (a) {
              const sweep = rowing ? stroke * 0.55 : 0.1, dip = rowing ? 0.28 + Math.cos(t * 3.4) * 0.12 : 0.3;
              P(sd * (W / 2 + 0.75), 0.18, 0.05 + sweep * 0.6, 1.7, 0.05, 0.06, 0xc9ab7a, 0, sd * sweep);
              P(sd * (W / 2 + 1.5), 0.02 - dip * 0.2, 0.05 + sweep * 1.1, 0.42, 0.04, 0.16, 0xc9ab7a, 0, sd * sweep);
            } else P(sd * 0.2, 0.2, 0, 0.06, 0.05, 2.2, 0xc9ab7a);
          }
        } else if (b.kind === 'velero' && done) {
          P(0, 0.38, L / 2 - 0.4, W - 0.2, 0.05, 1.0, 0xb69a6e);                          // la cubierta de proa
          P(0, 1.95, 0.55, 0.08, 3.2, 0.08, 0xd8cfb8);                                    // el mástil
          const swing = a && moving > 0.1 ? 0.35 * Math.sign(Math.sin(this.sim.day * 0.7 + 1) - 0.0001) : 0;
          P(Math.sin(swing) * 0.8, 0.82, 0.55 - Math.cos(swing) * 0.8, 0.06, 0.06, 1.6, 0xc9b896, 0, swing);   // la botavara
          if (a && moving > 0.1) {                                                        // la vela, inflada
            this.bE2.set(0, swing, 0, 'YXZ'); this.bQ2.setFromEuler(this.bE2);
            this.bV2.set(0, 0.88, 0.55); this.bS2.set(1, 2.9, -1.65);
            this.partM.compose(this.bV2, this.bQ2, this.bS2).premultiply(this.boatM);
            if (this.nbs < 60) { this.boatSail.setMatrixAt(this.nbs, this.partM); this.boatSail.setColorAt(this.nbs, this.tmpC.setHex(0xf2ecdc)); this.nbs++; }
          } else P(0, 0.95, -0.1, 0.16, 0.16, 1.4, 0xe9e1cf);                             // la vela recogida sobre la botavara
          P(0, 0.3, -L / 2 - 0.12, 0.06, 0.5, 0.14, 0x6b4f33, 0.3);                       // el timón
        } else if (b.kind === 'lancha' && done) {
          P(0, 0.42, 0.25, 0.5, 0.42, 0.34, 0x8d939a);                                    // el puesto de mando
          P(0, 0.7, 0.62, W - 0.24, 0.36, 0.05, 0x9fc3d6, -0.5);                          // el parabrisas
          P(0, 0.42, -L / 2 - 0.16, 0.3, 0.5, 0.32, 0x22262b);                            // el motor de afuera
          P(0, 0.0, -L / 2 - 0.2, 0.08, 0.5, 0.08, 0x2c3036);
          P(0, 0.26, L / 2 - 0.35, W - 0.3, 0.05, 0.6, 0xd9d4c8);                         // la cubierta de proa
        }
        break;
      }
    }
  }
  /** Con la caña: hasta dónde llega la línea, cómo se mueve la boya y si recién sacó uno. */
  private rodState(a: Agent, gr: { wy: number; k: number; bob: number; fz: number }, sc: number, oy: number) {
    const f = a.inv.pescado ?? 0, prev = this.fishSeen.get(a.id);
    let fz = this.fishZ.get(a.id);
    if (fz === undefined) {                                               // el primer punto con agua de verdad adelante
      let d0 = 3.2;
      const cx = Math.cos(a.facing), cz = Math.sin(a.facing), w = this.sim.world;
      for (let d = 1.4; d <= 5; d += 0.3) if (w.heightAt(a.rx + cx * d, a.rz + cz * d) < -0.25) { d0 = Math.max(d + 0.5, 2.2); break; }
      fz = d0 / sc; this.fishZ.set(a.id, fz);
    }
    if (prev !== undefined && f > prev) {
      this.catchAt.set(a.id, this.time);
      const wx = a.rx + Math.cos(a.facing) * fz * sc, wz = a.rz + Math.sin(a.facing) * fz * sc;
      this.ripple(wx, wz, 1);
      this.onCatch?.(wx, wz, f - prev > 1);
    }
    this.fishSeen.set(a.id, f);
    const ct = this.catchAt.get(a.id);
    gr.k = ct !== undefined && this.time - ct < 1.7 ? 1 - (this.time - ct) / 1.7 : 0;
    gr.wy = -oy / sc; gr.fz = fz;
    const nib = Math.max(0, Math.sin(this.time * 0.9 + a.id * 2.1) - 0.9) * 0.6;   // a veces la boya tironea: algo anda
    gr.bob = Math.sin(this.time * 2.2 + a.id) * 0.02 - nib;
  }
  /** Una onda en el agua que se abre y se apaga. */
  private ripple(x: number, z: number, s: number) {
    let r = this.ripples.find(q => this.time - q.t > 1.35);
    if (!r) {
      if (this.ripples.length >= 14) return;
      const m = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.55, 22), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.renderOrder = 2; this.scene.add(m);
      r = { m, t: 0, s: 1 }; this.ripples.push(r);
    }
    r.t = this.time; r.s = s; r.m.position.set(x, 0.1 + this.swellAt(x, z), z); r.m.visible = true;
  }
  /** Agua revuelta (blanca, con burbujas) en un punto: la de alguien que nada. */
  private foamAt(x: number, z: number, r: number, op: number) {
    if (!this.foamMat) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 64;
      const g = cv.getContext('2d')!;
      const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31);
      gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      for (let k = 0; k < 26; k++) {                                       // burbujas sueltas hacia el borde
        const an = k * 2.399, rr = 9 + (k * 7919 % 19);
        g.fillStyle = 'rgba(255,255,255,0.75)';
        g.beginPath(); g.arc(32 + Math.cos(an) * rr, 32 + Math.sin(an) * rr, 1.2 + (k % 3) * 0.7, 0, Math.PI * 2); g.fill();
      }
      const tex = new THREE.CanvasTexture(cv);
      this.foamMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.6, depthWrite: false, color: 0xffffff });
    }
    let m = this.foam[this.nFoam];
    if (!m) {
      if (this.foam.length >= 24) return;
      m = new THREE.Mesh(new THREE.CircleGeometry(1, 16), this.foamMat.clone());
      m.rotation.x = -Math.PI / 2; m.renderOrder = 2; this.scene.add(m); this.foam.push(m);
    }
    this.nFoam++;
    m.visible = true; m.position.set(x, 0.11 + this.swellAt(x, z), z); m.scale.setScalar(r);
    m.rotation.z = this.time * 0.7 + x;
    (m.material as THREE.MeshBasicMaterial).opacity = op;
  }
  /** El agua viva: ondas que se apagan y, de vez en cuando, un pez que salta cerca de donde se pesca (más donde hay más). */
  private waterLife() {
    for (const r of this.ripples) {
      if (!r.m.visible) continue;
      const u = (this.time - r.t) / 1.3;
      if (u >= 1) { r.m.visible = false; continue; }
      const k = (0.35 + u * 1.5) * r.s;
      r.m.scale.set(k, k, k);
      if (this.stormLevel > 0.01) r.m.position.y = 0.1 + this.swellAt(r.m.position.x, r.m.position.z);
      (r.m.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.55;
    }
    if (this.time > this.nextJump && !this.fastForward) {
      this.nextJump = this.time + 1.2 + Math.random() * 3.2;
      const tx = this.target.x, tz = this.target.z;
      const spots = this.sim.world.res.filter(r => r.kind === 'pesca' && r.amount > r.max * 0.4 && Math.abs(r.x - tx) < 75 && Math.abs(r.z - tz) < 75);
      if (spots.length) {
        const r = spots[Math.floor(Math.random() * spots.length)], ang = (r.rot ?? 0) + (Math.random() - 0.5) * 1.3, d = 3.5 + Math.random() * 6;
        const x = r.x + Math.cos(ang) * d, z = r.z + Math.sin(ang) * d;
        if (this.sim.world.heightAt(x, z) < -0.45) {
          let f = this.fishes.find(q => !q.m.visible);
          if (!f && this.fishes.length < 4) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.07), new THREE.MeshLambertMaterial({ color: 0xb9c6ce }));
            m.rotation.order = 'YZX'; m.visible = false; this.scene.add(m);
            f = { m, t: 0, x: 0, z: 0, dx: 0, dz: 0 }; this.fishes.push(f);
          }
          if (f) {
            const dir = ang + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2, len = 0.8 + Math.random() * 0.6;
            f.t = this.time; f.x = x; f.z = z; f.dx = Math.cos(dir) * len; f.dz = Math.sin(dir) * len; f.m.visible = true;
            this.ripple(x, z, 0.6);
          }
        }
      }
    }
    for (const f of this.fishes) {
      if (!f.m.visible) continue;
      const u = (this.time - f.t) / 0.75;
      if (u >= 1) { f.m.visible = false; this.ripple(f.x + f.dx, f.z + f.dz, 0.7); this.onSplash?.(f.x + f.dx, f.z + f.dz); continue; }
      f.m.position.set(f.x + f.dx * u, 0.05 + Math.sin(u * Math.PI) * 0.75, f.z + f.dz * u);
      f.m.rotation.set(0, -Math.atan2(f.dz, f.dx), (0.5 - u) * 1.8);
    }
  }
  /** Una pieza (caja o cilindro) en el espacio de `base`: dónde, de qué tamaño, girada en X, y de qué color. */
  private piece(round: boolean, base: THREE.Matrix4, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx: number, color: number) {
    const m = round ? this.gearR : this.gear, k = round ? this.nr : this.ng;
    if (k >= (round ? this.MAXA * 3 : this.MAXA * 4)) return;
    if (round) this.nr++; else this.ng++;
    this.gQ.setFromAxisAngle(AX, rx);
    this.tM.compose(this.gV.set(x, y, z), this.gQ, this.gS.set(sx, sy, sz));
    this.gM.multiplyMatrices(base, this.tM);
    m.setMatrixAt(k, this.gM);
    m.setColorAt(k, this.tmpC.setHex(color));
  }
  /** La mano (al final del brazo, girado `pitch`): el cabo de la herramienta sale hacia adelante, como si la empuñara. */
  private hand(x: number, pitch: number, out: THREE.Matrix4): THREE.Matrix4 {
    this.gQ.setFromAxisAngle(AX, pitch);
    this.tM.compose(this.gV.set(x, 1.13, 0), this.gQ, this.one);
    out.multiplyMatrices(this.fM, this.tM);
    return out.multiply(this.tM.makeTranslation(0, -0.46, 0));
  }
  /** La misma mano, pero derecha respecto del cuerpo: para lo que cuelga (el balde, la canasta) o va parado (la lanza). */
  private upright(base: THREE.Matrix4, pitch: number): THREE.Matrix4 {
    this.gQ.setFromAxisAngle(AX, -pitch);
    return this.uM.multiplyMatrices(base, this.tM.makeRotationFromQuaternion(this.gQ));
  }
  private drawGear(gr: { g: Gear; col: number; n: number; wy: number; k: number; bob: number; fz: number }, armA: number, armB: number) {
    const R = this.hand(-0.27, armA, this.hM), P = (b: THREE.Matrix4, x: number, y: number, z: number, sx: number, sy: number, sz: number, c: number) => this.piece(false, b, x, y, z, sx, sy, sz, 0, c);
    switch (gr.g) {
      case 'hacha': P(R, 0, 0, 0.24, 0.045, 0.045, 0.78, HANDLE); P(R, 0, -0.07, 0.58, 0.035, 0.17, 0.13, IRONC); break;
      case 'hachaP': P(R, 0, 0, 0.16, 0.05, 0.05, 0.55, HANDLE); P(R, 0, -0.05, 0.4, 0.07, 0.12, 0.1, STONEC); break;
      case 'pico': P(R, 0, 0, 0.25, 0.045, 0.045, 0.8, HANDLE); P(R, 0, 0, 0.6, 0.04, 0.5, 0.05, IRONC); break;
      case 'mazo': P(R, 0, 0, 0.18, 0.05, 0.05, 0.6, HANDLE); P(R, 0, 0, 0.46, 0.15, 0.15, 0.15, STONEC); break;
      case 'pala': P(R, 0, 0, 0.32, 0.04, 0.04, 1.0, HANDLE); P(R, 0, 0, -0.17, 0.17, 0.04, 0.04, HANDLE); P(R, 0, 0, 0.84, 0.07, 0.05, 0.08, IRONC); P(R, 0, 0, 0.99, 0.27, 0.035, 0.3, 0xa7adb4); break;
      case 'martillo': P(R, 0, 0, 0.12, 0.035, 0.035, 0.36, HANDLE); P(R, 0, 0, 0.3, 0.06, 0.16, 0.08, IRONC); break;
      case 'azada': P(R, 0, 0, 0.32, 0.04, 0.04, 1.0, HANDLE); P(R, 0, -0.08, 0.83, 0.16, 0.16, 0.025, IRONC); break;
      case 'palo': P(R, 0, 0, 0.35, 0.04, 0.04, 0.9, 0x4a3524); break;
      case 'lanza': { const U = this.upright(R, armA); this.piece(true, U, 0, 0.45, 0.03, 0.052, 1.95, 0.052, 0, HANDLE); P(U, 0, 1.48, 0.03, 0.05, 0.18, 0.05, IRONC); break; }
      case 'balde': {                                                     // de madera con zuncho (de chapa más adelante), lleno de agua
        const U = this.upright(R, armA), tin = this.sim.era >= 9;
        P(U, 0, -0.02, 0.02, 0.012, 0.13, 0.012, IRONC);                    // el asa
        this.piece(true, U, 0, -0.16, 0.02, 0.25, 0.21, 0.25, 0, tin ? 0xa9afb5 : 0xa07c50);
        this.piece(true, U, 0, -0.08, 0.02, 0.265, 0.035, 0.265, 0, tin ? 0x8d939a : 0x5c5f63);
        this.piece(true, U, 0, -0.06, 0.02, 0.215, 0.012, 0.215, 0, 0x4f8fb0);
        break;
      }
      case 'canasta': { const U = this.upright(this.hand(0.27, armB, this.lM), armB); P(U, 0, -0.1, 0.04, 0.26, 0.16, 0.2, 0xa07a45); break; }
      case 'troncos':
        for (let k = 0; k < gr.n; k++) this.piece(true, this.fM, k === 2 ? -0.33 : k ? -0.42 : -0.25, k === 2 ? 1.38 : 1.24, 0.12, 0.17, 1.5, 0.17, Math.PI / 2, k === 1 ? 0x5e4128 : 0x6b4a2e);
        break;
      case 'bloques':
        P(this.fM, 0, 0.98, 0.36, 0.5, 0.26, 0.32, gr.col);
        if (gr.n > 1) P(this.fM, 0, 1.2, 0.34, 0.4, 0.18, 0.26, gr.col);
        break;
      case 'bolsa': this.piece(false, this.fM, 0, 1.0, -0.3, 0.36, 0.44, 0.24, -0.15, 0xc8b48a); break;
      case 'caña': {                                                        // la caña desde la mano, la línea hasta la boya (o el pescado colgando)
        const ax = -0.27, hy = 1.13 - 0.48 * Math.cos(armA), hz = -0.48 * Math.sin(armA);
        const phi = 0.55 + gr.k * 0.5, sy = Math.sin(phi), cz = Math.cos(phi), L = 2.2;
        this.piece(false, this.fM, ax, hy + sy * (L / 2 - 0.15), hz + cz * (L / 2 - 0.15), 0.032, 0.032, L, -phi, HANDLE);
        const ty = hy + sy * (L - 0.15), tz = hz + cz * (L - 0.15);
        const ey = gr.k > 0 ? ty - 0.62 : gr.wy + 0.09 + gr.bob, ez = gr.k > 0 ? tz : gr.fz;   // la boya asoma del agua
        const vy = ey - ty, vz = ez - tz, len = Math.max(0.05, Math.hypot(vy, vz));
        this.piece(false, this.fM, ax, (ty + ey) / 2, (tz + ez) / 2, 0.012, 0.012, len, Math.atan2(-vy, vz), 0xe6e1d6);
        if (gr.k > 0) {                                                     // el pescado colgando, coleteando
          const wig = Math.sin(this.time * 15) * 0.35 * gr.k;
          this.piece(false, this.fM, ax, ey - 0.14, ez, 0.07, 0.28, 0.12, wig, 0xcfdbe1);
          this.piece(false, this.fM, ax, ey - 0.31, ez - Math.sin(wig) * 0.17, 0.03, 0.07, 0.17, wig, 0x8fa3ae);
        } else {                                                            // la boya: roja con la punta blanca
          this.piece(false, this.fM, ax, ey, ez, 0.1, 0.08, 0.1, 0, 0xd8452e);
          this.piece(false, this.fM, ax, ey + 0.06, ez, 0.05, 0.05, 0.05, 0, 0xf2efe8);
        }
        break;
      }
      case 'sarta': {                                                       // tres pescados de un piolín
        const U = this.upright(this.hand(0.27, armB, this.lM), armB);
        P(U, 0, -0.08, 0.04, 0.012, 0.16, 0.012, 0x6b5a3a);
        for (let i = 0; i < gr.n; i++) {
          const fx = (i - (gr.n - 1) / 2) * 0.08, c = i % 2 ? 0xbccad1 : 0xd3dee3;
          P(U, fx, -0.3, 0.04, 0.06, 0.27, 0.11, c);
          P(U, fx, -0.47, 0.04, 0.025, 0.07, 0.15, 0x8fa3ae);             // la cola
        }
        break;
      }
      case 'paja': this.piece(false, this.fM, 0, 1.08, -0.31, 0.5, 0.36, 0.3, -0.1, 0xd8c070); break;
    }
  }
  private alongTrail(o: { px: number; pz: number; py: number; x: number; z: number; y: number; trail: number[]; rx: number; rz: number; ry: number }, path?: number[]) {
    const tr = path ?? o.trail;
    if (tr.length < 4) { const t = this.alpha; o.rx = o.px + (o.x - o.px) * t; o.rz = o.pz + (o.z - o.pz) * t; o.ry = o.py + (o.y - o.py) * t; return; }
    let total = 0;
    for (let i = 2; i < tr.length; i += 2) total += Math.hypot(tr[i] - tr[i - 2], tr[i + 1] - tr[i - 1]);
    let left = total * this.alpha;
    for (let i = 2; i < tr.length; i += 2) {
      const seg = Math.hypot(tr[i] - tr[i - 2], tr[i + 1] - tr[i - 1]);
      if (left <= seg || i === tr.length - 2) { const f = seg > 0 ? Math.min(1, left / seg) : 1; o.rx = tr[i - 2] + (tr[i] - tr[i - 2]) * f; o.rz = tr[i - 1] + (tr[i + 1] - tr[i - 1]) * f; break; }
      left -= seg;
    }
    o.ry = this.sim.world.heightAt(o.rx, o.rz);
  }

  maybeSyncResources(force = false) { if (force) this.syncResources(); }

  project(x: number, y: number, z: number): { x: number; y: number; vis: boolean } {
    const v = new THREE.Vector3(x, y, z).project(this.cam);
    const el = this.rr.domElement;
    return { x: (v.x * 0.5 + 0.5) * el.clientWidth, y: (-v.y * 0.5 + 0.5) * el.clientHeight, vis: v.z < 1 };
  }
  pickAgent(mx: number, my: number, r = 36): number {
    let best = 0, bd = r * r;
    for (const a of this.sim.agents) {
      if (!a.alive) continue;
      const p = this.project(a.rx, a.ry + 1, a.rz);
      if (!p.vis) continue;
      const dd = (p.x - mx) * (p.x - mx) + (p.y - my) * (p.y - my);
      if (dd < bd) { bd = dd; best = a.id; }
    }
    return best;
  }
  resize() {
    const el = this.rr.domElement;
    const w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight;
    this.rr.setSize(w, h, false);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    if (this.composer) { this.composer.setPixelRatio(this.rr.getPixelRatio()); this.composer.setSize(w, h); }
  }
}
