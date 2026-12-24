/**
 * VIDA EN CUBIERTA: detalles de ambiente SOLO VISUALES que no estorban al jugador.
 *
 *  - Gaviotas posadas (3–5) en la barandilla, la cofa y los techos de las casetas. Si el jugador se
 *    acerca a menos de `SCARE_RADIUS` o suena un chapoteo cerca (`scare`), salen volando con un
 *    aleteo cartoon; un rato después vuelven y se posan en otro sitio libre (lejos del jugador).
 *    Dos mallas instanciadas: la posada (con contorno de tinta: casco invertido instanciado) y la que
 *    vuela (la geometría de world/birds.ts con un aleteo por instancia en el vertex shader).
 *  - Detalles planos o fuera de paso, en UNA malla fusionada por nivel (color por vértice, toon de
 *    serie, contorno de tinta de muebles): rollos de cuerda planos en cubierta (< 5 cm: se pisan),
 *    redes colgadas por fuera del casco bajo la regala (no tapan la borda), macetas y cajitas en los
 *    techos no transitables, y un salvavidas y un cubo colgados ALTOS en paredes exteriores de las
 *    casetas (por encima de la cabeza del jugador, pegados a la pared).
 *
 * Todo sale de `ShipLayout` (celdas, paredes, puertas, losas) y del tope del palo de `buildHull`:
 * `ShipView` llama a `build` cuando cambia el barco (ampliación del casco, módulos nuevos) y lo
 * recoloca todo. `planDeckLife` es puro (pruebas sin WebGL).
 */
import * as THREE from 'three';
import { CELL, WALL_T } from '../../sim/constants';
import { cellMin, getCell, halfWidthM, levelY, pointToCell, type ShipLayout, type WallSeg } from '../../sim/ship';
import { ensureOutlineNormals, outlineMaterial, outlinesOn } from '../outline';
import { modelGeometry } from '../assets';
import { birdGeometry } from '../world/birds';
import { GeoBuilder, hash01 } from './geo';
import { BULWARK_H, hullHalfWidth } from './hull';

/** Alto máximo (m) de lo que se deja en el suelo de una celda transitable (se pisa). */
export const FLAT_MAX = 0.05;
/** Por encima de esta altura sobre el suelo (m) una cosa colgada en la pared no se toca. */
export const HEAD_CLEAR = 1.45;
/** Lo más que sobresale de la cara de una pared lo que se cuelga en ella (m). */
export const WALL_PROTRUDE_MAX = 0.36;
/** Distancia (m) del jugador a la que se espanta una gaviota posada. */
export const SCARE_RADIUS = 4;
/** Radio (m) de un chapoteo que espanta. */
export const SPLASH_RADIUS = 7;
/** Gaviotas que viven en el barco. */
export const GULL_COUNT = 5;

export type DeckDetailKind = 'cuerda' | 'red' | 'maceta' | 'cajita' | 'cubo' | 'salvavidas';

export interface DeckDetail {
  kind: DeckDetailKind;
  level: number;
  /** y del suelo del nivel. */
  floorY: number;
  /** Caja en coordenadas del barco. */
  box: THREE.Box3;
  /** Colgado de una pared (lo exterior de la cara de la pared, alto). */
  onWall: boolean;
}

export type PerchKind = 'borda' | 'cofa' | 'techo';

export interface GullPerch {
  /** Donde apoya las patas (coordenadas del barco). */
  pos: THREE.Vector3;
  yaw: number;
  level: number;
  kind: PerchKind;
}

export interface DeckLifeFrame {
  /** Tope del palo de proa (`anchors.mastTop` de buildHull): la cofa está por debajo. */
  mastTop: THREE.Vector3;
}

export interface DeckLifePlan {
  details: DeckDetail[];
  perches: GullPerch[];
}

const ROPE = '#ecd39a';
const ROPE_D = '#d2b070';
const NET = '#e6d6ad';
const CORK = ['#f08a3a', '#f4c542'];
const POT = '#c96b45';
const LEAF = ['#5fae55', '#4c9a4a', '#77c060'];
const FLOWER = ['#f08ab0', '#f4c542', '#ffffff', '#e2564a'];
const WOOD = '#b98252';
const BUOY = ['#e8473d', '#f7f0e0'];
const BUCKET = '#4f86c6';
const METAL = '#5d6670';
const INK = '#1c2b4a';
/** Nombre de los contornos de tinta de la vida de cubierta (los enciende la calidad). */
export const INK_NAME = 'contorno-cubierta';

/** Cofa en buildHull: aro de barandilla a 1,6–2,1 m bajo el tope (radio 0,72 m). */
const COFA_DROP = 2.04;
const COFA_R = 0.72;

/** Celda de cubierta libre a cielo abierto (sin módulo encima ni escalera). */
function openDeck(layout: ShipLayout, l: number, x: number, z: number): boolean {
  const c = getCell(layout, l, x, z);
  return !!c && c.walkable && c.kind === 'deck' && c.sky && c.moduleId === null;
}

/** Nivel de la cubierta principal (DECK_Y = levelY(1)). */
export function deckLevel(layout: ShipLayout): number {
  return Math.min(1, layout.levels - 1);
}

/** ¿Hay una puerta del nivel `l` a menos de `d` m de (x, z)? */
function doorNear(layout: ShipLayout, l: number, x: number, z: number, d: number): boolean {
  return layout.doors.some((o) => o.level === l && Math.hypot(o.x - x, o.z - z) < d + o.width / 2);
}

/** Celda exterior (al otro lado de la normal) de una pared en el punto (x, z). */
function outsideOpen(layout: ShipLayout, w: WallSeg, x: number, z: number): boolean {
  const c = pointToCell(x - w.nx * 0.6, z - w.nz * 0.6, layout.width);
  return openDeck(layout, w.level, c.x, c.z);
}

/**
 * Dónde va cada detalle y cada percha de gaviota, a partir del barco. Determinista: el mismo
 * barco da siempre lo mismo (y una ampliación lo recoloca entero).
 */
export function planDeckLife(layout: ShipLayout, frame: DeckLifeFrame): DeckLifePlan {
  const details: DeckDetail[] = [];
  const perches: GullPerch[] = [];
  const W = layout.width;
  const hw = halfWidthM(W);
  const dl = deckLevel(layout);
  const floor = levelY(dl);
  const seed = layout.length * 31 + W;

  // --- Rollos de cuerda planos: celdas de cubierta libres junto a la borda ---
  const edge: { x: number; z: number; h: number }[] = [];
  for (let x = 0; x < layout.length; x++) for (const z of [0, W - 1]) if (openDeck(layout, dl, x, z)) edge.push({ x, z, h: hash01(x, z, seed, 11) });
  edge.sort((a, b) => a.h - b.h);
  const coils: { x: number; z: number; h: number }[] = [];
  for (const c of edge) {
    if (coils.length >= 3) break;
    if (coils.some((o) => Math.abs(o.x - c.x) < 2 && o.z === c.z)) continue;
    coils.push(c);
  }
  for (const c of coils) {
    const m = cellMin(c.x, c.z, W);
    const side = c.z === 0 ? -1 : 1;
    const px = m.x + 0.9 + c.h * 2.2;
    const pz = side < 0 ? m.z + 0.7 : m.z + CELL - 0.7;
    details.push({ kind: 'cuerda', level: dl, floorY: floor, onWall: false, box: new THREE.Box3(new THREE.Vector3(px - 0.33, floor, pz - 0.33), new THREE.Vector3(px + 0.33, floor + 0.04, pz + 0.33)) });
  }

  // --- Barandillas exteriores de la cubierta (bandas): redes por fuera y perchas ---
  const rails = layout.walls.filter((w) => w.kind === 'rail' && w.level === dl && Math.abs(w.z0 - w.z1) < 1e-6 && Math.abs(Math.abs(w.z0) - hw) < 0.4 && Math.abs(w.x1 - w.x0) > 1);
  const sternX = cellMin(0, 0, W).x;
  const hullHw = hullHalfWidth(W);
  for (const [side, want] of [
    [1, sternX + 2],
    [-1, sternX + 24],
  ] as const) {
    let best: WallSeg | null = null;
    for (const w of rails) {
      if (Math.sign(w.z0) !== side) continue;
      const mx = (w.x0 + w.x1) / 2;
      if (!best || Math.abs(mx - want) < Math.abs((best.x0 + best.x1) / 2 - want)) best = w;
    }
    if (!best) continue;
    const mx = (best.x0 + best.x1) / 2;
    const zOut = side * (hullHw + 0.07);
    const top = floor + BULWARK_H;
    details.push({ kind: 'red', level: dl, floorY: floor, onWall: false, box: new THREE.Box3(new THREE.Vector3(mx - 0.95, top - 1.05, Math.min(zOut, zOut + side * 0.1)), new THREE.Vector3(mx + 0.95, top + 0.06, Math.max(zOut, zOut + side * 0.1))) });
  }
  // perchas en la regala: el centro de cada tramo de barandilla de banda
  for (const w of rails) {
    const mx = (w.x0 + w.x1) / 2;
    if (hash01(mx, w.z0, seed, 3) > 0.6) continue;
    const out = Math.sign(w.z0);
    perches.push({ pos: new THREE.Vector3(mx + (hash01(mx, 5) - 0.5) * 1.2, w.y1, w.z0), yaw: Math.atan2(-out, 0) + (hash01(mx, 9) - 0.5) * 1.6, level: dl, kind: 'borda' });
  }

  // --- Cofa del palo de proa ---
  const cofaY = frame.mastTop.y - COFA_DROP;
  for (const a of [0.6, 2.6, 4.4]) {
    perches.push({ pos: new THREE.Vector3(frame.mastTop.x + Math.cos(a) * COFA_R, cofaY, Math.sin(a) * COFA_R), yaw: -a + Math.PI / 2, level: dl, kind: 'cofa' });
  }

  // --- Techos no transitables (losas 'top'): macetas, cajitas y una percha por caseta ---
  const tops = layout.slabs.filter((s) => s.kind === 'top');
  const topSet = new Set(tops.map((s) => `${s.x},${s.z}`));
  const byModule = new Map<number, typeof tops>();
  for (const s of tops) {
    const k = s.moduleId ?? -1;
    const arr = byModule.get(k) ?? [];
    arr.push(s);
    byModule.set(k, arr);
  }
  for (const [mid, slabs] of byModule) {
    // la losa del borde que da a popa o a una banda (la que se ve desde la cubierta)
    const sorted = [...slabs].sort((a, b) => hash01(a.x, a.z, mid, seed) - hash01(b.x, b.z, mid, seed));
    let placed = 0;
    for (const s of sorted) {
      if (placed >= 2) break;
      const dirs: [number, number][] = [
        [-1, 0],
        [0, -1],
        [0, 1],
        [1, 0],
      ];
      const free = dirs.filter(([dx, dz]) => !topSet.has(`${s.x + dx},${s.z + dz}`));
      if (!free.length) continue;
      const [dx, dz] = free[Math.floor(hash01(s.x, s.z, 17) * free.length) % free.length]!;
      const m = cellMin(s.x, s.z, W);
      const cx = m.x + CELL / 2;
      const cz = m.z + CELL / 2;
      // a 0,45 m del borde, desplazado a lo largo del borde
      const along = (hash01(s.x, s.z, 23) - 0.5) * 1.6;
      const ex = cx + dx * (CELL / 2 - 0.45) + (dz !== 0 ? along : 0);
      const ez = cz + dz * (CELL / 2 - 0.45) + (dx !== 0 ? along : 0);
      const kind: DeckDetailKind = placed === 0 ? 'maceta' : 'cajita';
      const r = kind === 'maceta' ? 0.3 : 0.32;
      details.push({ kind, level: s.level, floorY: s.y, onWall: false, box: new THREE.Box3(new THREE.Vector3(ex - r, s.y, ez - r), new THREE.Vector3(ex + r, s.y + 0.62, ez + r)) });
      // percha al otro lado del mismo borde
      const px = cx + dx * (CELL / 2 - 0.35) - (dz !== 0 ? along : 0);
      const pz = cz + dz * (CELL / 2 - 0.35) - (dx !== 0 ? along : 0);
      if (placed === 0) perches.push({ pos: new THREE.Vector3(px, s.y, pz), yaw: Math.atan2(-dz, dx), level: s.level, kind: 'techo' });
      placed++;
    }
  }

  // --- Salvavidas y cubo colgados altos en paredes de las casetas que dan a cubierta libre ---
  const walls = layout.walls.filter((w) => w.kind === 'wall' && w.level === dl && Math.hypot(w.x1 - w.x0, w.z1 - w.z0) >= CELL - 0.1);
  walls.sort((a, b) => hash01(a.x0, a.z0, seed, 41) - hash01(b.x0, b.z0, seed, 41));
  const hung: DeckDetailKind[] = ['salvavidas', 'cubo'];
  const used: WallSeg[] = [];
  for (const w of walls) {
    if (!hung.length) break;
    const len = Math.hypot(w.x1 - w.x0, w.z1 - w.z0);
    const ux = (w.x1 - w.x0) / len;
    const uz = (w.z1 - w.z0) / len;
    const t = hash01(w.x0, w.z0, 7) < 0.5 ? 0.62 : len - 0.62;
    const x = w.x0 + ux * t;
    const z = w.z0 + uz * t;
    if (!outsideOpen(layout, w, x, z) || doorNear(layout, w.level, x, z, 1.1)) continue;
    if (used.some((o) => Math.abs(o.x0 - w.x0) < 0.1 && Math.abs(o.z0 - w.z0) < 0.1)) continue;
    used.push(w);
    const kind = hung.shift()!;
    // cara exterior de la pared: hacia -n
    const fx = x - w.nx * (WALL_T / 2);
    const fz = z - w.nz * (WALL_T / 2);
    const out = kind === 'salvavidas' ? 0.16 : 0.34;
    const y0 = floor + HEAD_CLEAR + 0.04;
    const y1 = kind === 'salvavidas' ? y0 + 0.62 : y0 + 0.5;
    const half = kind === 'salvavidas' ? 0.31 : 0.17;
    const a = new THREE.Vector3(fx - ux * half, y0, fz - uz * half);
    const b = new THREE.Vector3(fx + ux * half - w.nx * out, y1, fz + uz * half - w.nz * out);
    details.push({ kind, level: dl, floorY: floor, onWall: true, box: new THREE.Box3().setFromPoints([a, b]) });
  }

  return { details, perches };
}

/* ------------------------------------------------------------------ */
/* Geometría de los detalles                                            */
/* ------------------------------------------------------------------ */

/** Rollo de cuerda plano (espiral de aros tumbados y un cabo suelto): 4 cm de alto. */
function ropeCoil(b: GeoBuilder, d: DeckDetail): void {
  const c = d.box.getCenter(new THREE.Vector3());
  const r = 0.019;
  const rot = hash01(c.x, c.z) * Math.PI * 2;
  b.push().translate(c.x, d.floorY + r, c.z).rotateY(rot).rotateX(-Math.PI / 2);
  for (const [i, R] of [0.08, 0.135, 0.19, 0.245, 0.3].entries()) b.ring(0, 0, 0, R, r, 20 + i * 2, i % 2 ? ROPE : ROPE_D, 6, true);
  b.pop();
  b.push().translate(c.x, d.floorY + r, c.z).rotateY(rot);
  b.cylinderBetween(0.3, 0, 0, 0.52, 0, 0.16, r, 7, ROPE);
  b.cylinderBetween(0.52, 0, 0.16, 0.66, 0, 0.1, r, 7, ROPE);
  b.pop();
}

/** Red de pesca colgada por fuera del casco (malla en rombos que se descuelga) con corchos. */
function fishingNet(net: GeoBuilder, vol: GeoBuilder, d: DeckDetail): void {
  const side = d.box.min.z < 0 ? -1 : 1;
  const z = side < 0 ? d.box.min.z + 0.1 : d.box.max.z - 0.1;
  const x0 = d.box.min.x + 0.05;
  const x1 = d.box.max.x - 0.05;
  const top = d.box.max.y - 0.06;
  const H = 0.95;
  const depth = (u: number): number => H * (0.62 + 0.38 * Math.sin(Math.PI * u));
  const at = (u: number, v: number): THREE.Vector3 => new THREE.Vector3(x0 + (x1 - x0) * u, top - depth(u) * v, z + side * 0.025 * Math.sin(Math.PI * u) * v);
  const strand = (pts: THREE.Vector3[]): void => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const dir = new THREE.Vector3().subVectors(b, a);
      const n = new THREE.Vector3(-dir.y, dir.x, 0).normalize().multiplyScalar(0.014);
      net.quad(a.clone().add(n), b.clone().add(n), b.clone().sub(n), a.clone().sub(n), NET);
    }
  };
  const N = 9;
  const k = 0.55;
  for (let i = -4; i <= N + 4; i++) {
    for (const s of [1, -1]) {
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j <= 6; j++) {
        const v = j / 6;
        const u = i / N + s * v * k;
        if (u < 0 || u > 1) continue;
        pts.push(at(u, v));
      }
      if (pts.length > 1) strand(pts);
    }
  }
  // relinga de arriba y de abajo
  const topLine: THREE.Vector3[] = [];
  const botLine: THREE.Vector3[] = [];
  for (let j = 0; j <= 10; j++) {
    topLine.push(at(j / 10, 0));
    botLine.push(at(j / 10, 1));
  }
  strand(topLine);
  strand(botLine);
  // corchos en la relinga de arriba y dos plomos-boya abajo
  for (let j = 0; j < 4; j++) {
    const p = at((j + 0.5) / 4, 0);
    vol.cylinderX(p.x, p.y - 0.02, p.z + side * 0.03, 0.055, 0.15, 8, CORK[j % 2]!);
  }
  for (const u of [0.3, 0.7]) {
    const p = at(u, 1);
    vol.sphere(p.x, p.y - 0.03, p.z + side * 0.03, 0.06, CORK[0]!, 1);
  }
}

/** Maceta de barro con un arbusto redondo y florecitas. */
function flowerPot(b: GeoBuilder, d: DeckDetail): void {
  const c = d.box.getCenter(new THREE.Vector3());
  const y = d.floorY;
  // maceta torneada: pie, panza, cuello y borde gordo con la tierra dentro
  b.lathe(c.x, y, c.z, [[0, 0], [0.15, 0], [0.165, 0.02], [0.205, 0.2], [0.208, 0.225], [0.235, 0.23], [0.245, 0.245], [0.245, 0.285], [0.232, 0.3], [0.21, 0.295], [0.2, 0.26], [0, 0.265]], 18, [POT, POT, POT, POT, '#b45d3b', '#b45d3b', '#b45d3b', '#b45d3b', '#b45d3b', '#b45d3b', '#6b4a33']);
  const h = hash01(c.x, c.z, 5);
  b.sphere(c.x, y + 0.38, c.z, 0.2, LEAF[0]!, 2, 0.85);
  b.sphere(c.x + 0.1, y + 0.45, c.z - 0.05, 0.12, LEAF[2]!, 2);
  b.sphere(c.x - 0.08, y + 0.46, c.z + 0.07, 0.11, LEAF[1]!, 2);
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4 + h * 6;
    b.sphere(c.x + Math.cos(a) * 0.15, y + 0.45 + (i % 2) * 0.07, c.z + Math.sin(a) * 0.15, 0.045, FLOWER[(i + Math.floor(h * 4)) % FLOWER.length]!, 1);
  }
}

/** Cajita de madera con tierra y flores. */
function flowerBox(b: GeoBuilder, d: DeckDetail): void {
  const c = d.box.getCenter(new THREE.Vector3());
  const y = d.floorY;
  const rot = hash01(c.x, c.z, 2) < 0.5 ? 0 : Math.PI / 2;
  b.push().translate(c.x, y, c.z).rotateY(rot);
  const bevel = b.bevel;
  b.bevel = 0.014;
  b.boxB(0, 0, 0, 0.6, 0.22, 0.3, WOOD);
  b.boxB(0, 0.2, 0, 0.64, 0.04, 0.34, '#a06e42');
  b.boxB(0, 0.18, 0, 0.54, 0.03, 0.24, '#6b4a33');
  for (let i = 0; i < 4; i++) {
    const x = -0.21 + i * 0.14;
    b.sphere(x, 0.3, 0, 0.08, LEAF[i % 3]!, 2);
    b.sphere(x + 0.02, 0.39, (i % 2 ? 1 : -1) * 0.04, 0.05, FLOWER[i % FLOWER.length]!, 1);
  }
  b.bevel = bevel;
  b.pop();
}

/** Aro salvavidas a franjas, colgado de un tetón de la pared, con su cabo. */
function lifebuoy(b: GeoBuilder, d: DeckDetail, w: { ux: number; uz: number; nx: number; nz: number }): void {
  const c = d.box.getCenter(new THREE.Vector3());
  // plano del aro: paralelo a la pared; el centro, 9 cm fuera de la cara
  const yaw = Math.atan2(w.ux, w.uz) - Math.PI / 2;
  const R = 0.24;
  const r = 0.07;
  // el mismo salvavidas de Blender que el resto del barco, con el cabo hacia fuera (su frente es −z)
  const model = modelGeometry('salvavidas');
  if (model) {
    const k = (R + r) / 0.375;
    const flip = Math.sin(yaw) * w.nx + Math.cos(yaw) * w.nz > 0 ? Math.PI : 0;
    b.push().translate(c.x, c.y - 0.03 - (R + r), c.z).rotateY(yaw + flip).scale(k, k, k);
    b.appendGeometry(model);
    b.pop();
    b.push().translate(c.x, c.y - 0.03, c.z).rotateY(yaw);
    b.cylinderZ(0, R + 0.07, -0.05, 0.025, 0.12, 8, METAL);
    b.pop();
    return;
  }
  b.push().translate(c.x, c.y - 0.03, c.z).rotateY(yaw);
  const seg = 16;
  const ts = 6;
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const color = BUOY[Math.floor((i + 2) / 4) % 2]!;
    for (let j = 0; j < ts; j++) {
      const b0 = (j / ts) * Math.PI * 2;
      const b1 = ((j + 1) / ts) * Math.PI * 2;
      const p = (a: number, bb: number): THREE.Vector3 => {
        const rr = R + r * Math.cos(bb);
        return new THREE.Vector3(rr * Math.cos(a), rr * Math.sin(a), r * Math.sin(bb));
      };
      b.quad(p(a0, b0), p(a1, b0), p(a1, b1), p(a0, b1), color);
    }
  }
  // tetón y cabo en cuatro puntos
  b.cylinderZ(0, R + 0.07, -0.05, 0.025, 0.12, 6, METAL);
  b.pop();
}

/** Cubo de latón azul colgado por el asa de un gancho. */
function bucket(b: GeoBuilder, d: DeckDetail, w: { nx: number; nz: number }): void {
  const c = d.box.getCenter(new THREE.Vector3());
  const ox = -w.nx * 0.17;
  const oz = -w.nz * 0.17;
  // centro del cubo: 17 cm fuera de la cara (los bordes del box ya lo dicen)
  const bx = c.x + ox * 0;
  const bz = c.z + oz * 0;
  const y0 = d.box.min.y;
  b.lathe(bx, y0, bz, [[0, 0], [0.11, 0], [0.122, 0.012], [0.134, 0.09], [0.141, 0.1], [0.139, 0.112], [0.156, 0.25], [0.168, 0.258], [0.172, 0.275], [0.165, 0.292], [0.152, 0.285], [0.12, 0.03], [0, 0.03]], 18, [BUCKET, BUCKET, BUCKET, '#3d6fa8', '#3d6fa8', BUCKET, '#3d6fa8', '#3d6fa8', '#3d6fa8', '#3d6fa8', '#5d86ab', '#5d86ab']);
  // asa en arco hasta el gancho
  const hx = bx + w.nx * 0.13;
  const hz = bz + w.nz * 0.13;
  const top = d.box.max.y - 0.02;
  b.cylinderBetween(bx - w.nz * 0.15, y0 + 0.28, bz + w.nx * 0.15, hx, top, hz, 0.012, 6, METAL);
  b.cylinderBetween(bx + w.nz * 0.15, y0 + 0.28, bz - w.nx * 0.15, hx, top, hz, 0.012, 6, METAL);
  b.cylinderBetween(hx, top, hz, hx + w.nx * 0.06, top + 0.02, hz + w.nz * 0.06, 0.02, 8, METAL);
}

/* ------------------------------------------------------------------ */
/* Gaviotas                                                             */
/* ------------------------------------------------------------------ */

/** Ala plegada de la gaviota: gota tumbada, de la punta (oscura, atrás) al hombro. */
const GULL_WING: readonly (readonly [number, number])[] = [[0, 0], [0.014, 0.03], [0.026, 0.075], [0.044, 0.14], [0.056, 0.2], [0.054, 0.25], [0.036, 0.288], [0, 0.302]];
const GULL_WING_C = ['#46505f', '#46505f', '#9aa7b8', '#a9b5c4', '#b4bfcc', '#bcc6d2', '#bcc6d2'] as const;

/**
 * Gaviota posada (x adelante, patas en y = 0), cartoon y regordeta: unos 45 cm de largo. Las alas
 * plegadas se afilan hacia la cola y solo la puntita es oscura (dos bolas negras parecían gafas de sol).
 */
export function perchedGullGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const white = '#fbf8f1';
  const orange = '#f0a230';
  for (const s of [1, -1]) {
    b.cylinderBetween(0, 0.01, 0.045 * s, 0.005, 0.13, 0.042 * s, 0.012, 6, orange);
    b.push().translate(0.028, 0.011, 0.047 * s).scale(1.7, 0.42, 1.15);
    b.sphere(0, 0, 0, 0.026, orange, 1);
    b.pop();
  }
  // cuerpo de pera, cuello y cola en cuña
  b.push().translate(-0.02, 0.2, 0).rotateZ(0.14).scale(1.6, 1, 1.02);
  b.sphere(0, 0, 0, 0.12, white, 2);
  b.pop();
  b.sphere(0.09, 0.27, 0, 0.092, white, 2);
  b.push().translate(-0.225, 0.185, 0).rotateZ(0.12).scale(1.7, 0.3, 0.85);
  b.sphere(0, 0, 0, 0.062, '#e6ebf2', 2);
  b.pop();
  for (const s of [1, -1]) {
    b.push().translate(-0.262, 0.212, 0.04 * s).rotateY(-0.24 * s).rotateZ(-Math.PI / 2 + 0.1).scale(1.35, 1, 0.62);
    b.lathe(0, 0, 0, GULL_WING, 14, GULL_WING_C);
    b.pop();
  }
  // cabeza, ojos vivos y pico con su mancha roja
  b.sphere(0.15, 0.35, 0, 0.102, white, 2);
  b.push().translate(0.232, 0.345, 0).rotateZ(-Math.PI / 2 - 0.12);
  b.cylinder(0, 0, 0, 0.032, 0.01, 0.115, 10, '#f7bd3a');
  b.pop();
  b.sphere(0.322, 0.326, 0, 0.013, '#e2564a', 1);
  for (const s of [1, -1]) b.sphere(0.214, 0.38, 0.062 * s, 0.021, '#161c2a', 1);
  return b.build();
}

type GullState = 'posada' | 'huye' | 'fuera' | 'vuelve';

interface Gull {
  state: GullState;
  perch: number;
  /** Percha de la que salió (para no volver a la misma). */
  last: number;
  t: number;
  dur: number;
  a: THREE.Vector3;
  c: THREE.Vector3;
  b: THREE.Vector3;
  phase: number;
}

const FLY_SCALE = 0.5;
/** Escala de la gaviota posada (la geometría mide unos 45 cm). */
const PERCH_SCALE = 1.4;
const TAKEOFF_TIME = 3.4;
const LAND_TIME = 3.0;

const _p = new THREE.Vector3();
const _pv = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _mo = new THREE.Matrix4();
const _ol = new THREE.Matrix4().multiply(new THREE.Matrix4().makeTranslation(0, 0.2, 0)).multiply(new THREE.Matrix4().makeScale(1.1, 1.1, 1.1)).multiply(new THREE.Matrix4().makeTranslation(0, -0.2, 0));
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function bezier(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = 1 - t;
  return out.set(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, u * u * a.z + 2 * u * t * c.z + t * t * b.z);
}

function bezierTan(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = 1 - t;
  return out.set(2 * u * (c.x - a.x) + 2 * t * (b.x - c.x), 2 * u * (c.y - a.y) + 2 * t * (b.y - c.y), 2 * u * (c.z - a.z) + 2 * t * (b.z - c.z));
}

/* ------------------------------------------------------------------ */
/* Vista                                                                */
/* ------------------------------------------------------------------ */

export class DeckLifeView {
  /** Grupos por nivel: `ShipView` cuelga cada uno del grupo de su nivel. */
  readonly groups = new Map<number, THREE.Group>();
  /** Gaviotas (cuelgan del grupo de la cubierta). */
  readonly gullGroup = new THREE.Group();
  plan: DeckLifePlan = { details: [], perches: [] };
  /** Veces que se ha recolocado (pruebas). */
  builds = 0;

  private readonly solid = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly cloth = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private readonly gullMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly inkMat = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  private readonly flyMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private readonly perched: THREE.InstancedMesh;
  private readonly perchedInk: THREE.InstancedMesh;
  private readonly flying: THREE.InstancedMesh;
  private readonly flap: THREE.InstancedBufferAttribute;
  private readonly uniforms = { uTime: { value: 0 } };
  private gulls: Gull[] = [];
  /** Contornos de los detalles (siguen a la calidad, como los de los muebles). */
  private inks: THREE.Mesh[] = [];
  private t = 0;
  private rnd = 1234567;

  constructor() {
    this.gullGroup.name = 'gaviotas-posadas';
    const pg = perchedGullGeometry();
    this.perched = new THREE.InstancedMesh(pg, this.gullMat, GULL_COUNT);
    this.perched.name = 'gaviota-posada';
    this.perched.castShadow = true;
    this.perchedInk = new THREE.InstancedMesh(pg, this.inkMat, GULL_COUNT);
    this.perchedInk.name = INK_NAME;
    const fg = birdGeometry();
    const phase = new Float32Array(GULL_COUNT);
    for (let i = 0; i < GULL_COUNT; i++) phase[i] = i * 2.1;
    fg.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
    this.flap = new THREE.InstancedBufferAttribute(new Float32Array(GULL_COUNT), 1);
    this.flap.setUsage(THREE.DynamicDrawUsage);
    fg.setAttribute('aFlap', this.flap);
    this.flyMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float aPhase;\nattribute float aFlap;').replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          // aleteo cartoon: batida rápida y amplia al despegar, planeo al llegar
          float d = abs(transformed.z);
          float f = sin(uTime * 16.0 + aPhase) * aFlap;
          transformed.y += f * d * 0.85 + d * d * 0.1 * (1.0 - aFlap);
        }`,
      );
    };
    this.flyMat.customProgramCacheKey = () => 'ciudad-flotante-gaviotas-cubierta-v1';
    this.flying = new THREE.InstancedMesh(fg, this.flyMat, GULL_COUNT);
    this.flying.name = 'gaviota-volando';
    for (const m of [this.perched, this.perchedInk, this.flying]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < GULL_COUNT; i++) m.setMatrixAt(i, ZERO);
    }
    this.perchedInk.visible = outlinesOn();
    this.gullGroup.add(this.perched, this.perchedInk, this.flying);
  }

  private random(): number {
    this.rnd = (this.rnd * 16807) % 2147483647;
    return this.rnd / 2147483647;
  }

  /** Recoloca todo para el barco `layout` (se llama al cambiar el casco o los módulos). */
  build(layout: ShipLayout, frame: DeckLifeFrame): void {
    this.clearDetails();
    this.plan = planDeckLife(layout, frame);
    this.builds++;
    const byLevel = new Map<number, { vol: GeoBuilder; net: GeoBuilder }>();
    const at = (l: number): { vol: GeoBuilder; net: GeoBuilder } => {
      let e = byLevel.get(l);
      if (!e) byLevel.set(l, (e = { vol: new GeoBuilder(), net: new GeoBuilder() }));
      return e;
    };
    const wallOf = (d: DeckDetail): WallSeg | undefined => {
      const c = d.box.getCenter(new THREE.Vector3());
      let best: WallSeg | undefined;
      let bd = Infinity;
      for (const w of layout.walls) {
        if (w.kind !== 'wall' || w.level !== d.level) continue;
        const len = Math.hypot(w.x1 - w.x0, w.z1 - w.z0);
        const ux = (w.x1 - w.x0) / len;
        const uz = (w.z1 - w.z0) / len;
        const t = THREE.MathUtils.clamp((c.x - w.x0) * ux + (c.z - w.z0) * uz, 0, len);
        const dd = Math.hypot(c.x - (w.x0 + ux * t), c.z - (w.z0 + uz * t));
        if (dd < bd) {
          bd = dd;
          best = w;
        }
      }
      return best;
    };
    for (const d of this.plan.details) {
      const { vol, net } = at(d.level);
      if (d.kind === 'cuerda') ropeCoil(net, d);
      else if (d.kind === 'red') fishingNet(net, vol, d);
      else if (d.kind === 'maceta') flowerPot(vol, d);
      else if (d.kind === 'cajita') flowerBox(vol, d);
      else {
        const w = wallOf(d);
        if (!w) continue;
        const len = Math.hypot(w.x1 - w.x0, w.z1 - w.z0);
        const f = { ux: (w.x1 - w.x0) / len, uz: (w.z1 - w.z0) / len, nx: w.nx, nz: w.nz };
        if (d.kind === 'salvavidas') lifebuoy(vol, d, f);
        else bucket(vol, d, f);
      }
    }
    for (const [l, { vol, net }] of byLevel) {
      const g = new THREE.Group();
      g.name = `vida-cubierta-${l}`;
      if (!vol.isEmpty()) {
        const mesh = new THREE.Mesh(vol.build(), this.solid);
        mesh.name = 'detalles-cubierta';
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        ensureOutlineNormals(mesh.geometry);
        const ol = new THREE.Mesh(mesh.geometry, outlineMaterial({ smooth: true }));
        ol.name = INK_NAME;
        ol.visible = outlinesOn();
        mesh.add(ol);
        this.inks.push(ol);
        g.add(mesh);
      }
      if (!net.isEmpty()) {
        const mesh = new THREE.Mesh(net.build(), this.cloth);
        mesh.name = 'redes-cubierta';
        mesh.receiveShadow = true;
        g.add(mesh);
      }
      this.groups.set(l, g);
    }
    const dl = deckLevel(layout);
    let deck = this.groups.get(dl);
    if (!deck) this.groups.set(dl, (deck = new THREE.Group()));
    deck.add(this.gullGroup);
    this.seatGulls();
  }

  /** Reparte las gaviotas en perchas iniciales variadas: cofa, techo y borda (a proa, a popa y en medio). */
  private seatGulls(): void {
    const P = this.plan.perches;
    const order: number[] = [];
    const pick = (cands: number[]): void => {
      const i = cands.find((k) => !order.includes(k) && order.every((o) => P[o]!.pos.distanceTo(P[k]!.pos) > 3));
      if (i !== undefined) order.push(i);
    };
    const all = P.map((_, i) => i);
    const bordas = all.filter((i) => P[i]!.kind === 'borda').sort((x, y) => P[y]!.pos.x - P[x]!.pos.x);
    pick(all.filter((i) => P[i]!.kind === 'cofa'));
    pick(all.filter((i) => P[i]!.kind === 'techo'));
    pick(bordas);
    pick([...bordas].reverse());
    pick(bordas.slice(Math.floor(bordas.length / 2)));
    for (const i of all) if (order.length < 3) pick([i]);
    this.gulls = [];
    const n = Math.min(GULL_COUNT, order.length);
    for (let k = 0; k < n; k++) {
      const perch = order[k]!;
      this.gulls.push({ state: 'posada', perch, last: perch, t: 0, dur: 0, a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), phase: k * 1.7 });
    }
  }

  /** Estado de cada gaviota (pruebas y depuración). */
  gullStates(): GullState[] {
    return this.gulls.map((g) => g.state);
  }

  /** Percha de cada gaviota posada (o a la que va), -1 si vuela lejos. */
  gullPerches(): number[] {
    return this.gulls.map((g) => (g.state === 'posada' || g.state === 'vuelve' ? g.perch : -1));
  }

  private takeOff(g: Gull, fromX: number, fromZ: number): void {
    const p = this.gullPos(g, _p).clone();
    _d.set(p.x - fromX, 0, p.z - fromZ);
    if (_d.lengthSq() < 1e-4) _d.set(this.random() - 0.5, 0, this.random() - 0.5);
    _d.normalize();
    g.a.copy(p);
    g.c.copy(p).addScaledVector(_d, 3).add(new THREE.Vector3(0, 3.5, 0));
    g.b.copy(p).addScaledVector(_d, 30).add(new THREE.Vector3(0, 14 + this.random() * 6, (this.random() - 0.5) * 10));
    g.last = g.perch;
    g.state = 'huye';
    g.t = 0;
    g.dur = TAKEOFF_TIME;
  }

  /** Posición actual de la gaviota (patas). */
  private gullPos(g: Gull, out: THREE.Vector3): THREE.Vector3 {
    if (g.state === 'posada') return out.copy(this.plan.perches[g.perch]!.pos);
    if (g.state === 'fuera') return out.copy(g.b);
    const u = THREE.MathUtils.clamp(g.t / g.dur, 0, 1);
    return bezier(g.a, g.c, g.b, g.state === 'vuelve' ? 1 - (1 - u) * (1 - u) : u * u * (1.6 - 0.6 * u), out);
  }

  /** Un chapoteo (o cualquier susto) en (x, y, z): las posadas cerca salen volando. */
  scare(x: number, y: number, z: number, radius = SPLASH_RADIUS): number {
    let n = 0;
    for (const g of this.gulls) {
      if (g.state !== 'posada' && g.state !== 'vuelve') continue;
      const p = this.gullPos(g, _p);
      if (Math.hypot(p.x - x, (p.y - y) * 0.5, p.z - z) > radius) continue;
      this.takeOff(g, x, z);
      n++;
    }
    return n;
  }

  /** Busca una percha libre lejos del jugador (y distinta de la última). */
  private freePerch(g: Gull, player: THREE.Vector3 | null, maxLevel: number): number {
    const P = this.plan.perches;
    const taken = new Set(this.gulls.filter((o) => o !== g && (o.state === 'posada' || o.state === 'vuelve')).map((o) => o.perch));
    const start = Math.floor(this.random() * P.length);
    for (let k = 0; k < P.length; k++) {
      const i = (start + k) % P.length;
      const p = P[i]!;
      if (taken.has(i) || i === g.last || p.level > maxLevel) continue;
      if (player && player.distanceTo(p.pos) < SCARE_RADIUS + 3) continue;
      if ([...taken].some((o) => P[o]!.pos.distanceTo(p.pos) < 1.2)) continue;
      return i;
    }
    return -1;
  }

  /**
   * Por frame: espantadas por el jugador, vuelos y aterrizajes.
   * @param player posición del jugador (coordenadas del barco) o null
   */
  update(dt: number, player: { x: number; y: number; z: number } | null, maxLevel = Infinity): void {
    this.t += dt;
    this.uniforms.uTime.value = this.t % 1000;
    const pv = player ? _pv.set(player.x, player.y, player.z) : null;
    const P = this.plan.perches;
    for (let i = 0; i < this.gulls.length; i++) {
      const g = this.gulls[i]!;
      g.t += dt;
      if (g.state === 'posada') {
        const p = P[g.perch]!;
        if (pv && pv.distanceTo(p.pos) < SCARE_RADIUS) this.takeOff(g, pv.x, pv.z);
      } else if (g.state === 'huye') {
        if (g.t >= g.dur) {
          g.state = 'fuera';
          g.t = 0;
          g.dur = 6 + this.random() * 7;
        }
      } else if (g.state === 'fuera') {
        if (g.t >= g.dur) {
          const k = this.freePerch(g, pv, maxLevel);
          if (k < 0) g.dur += 2;
          else {
            const to = P[k]!.pos;
            const ang = this.random() * Math.PI * 2;
            g.perch = k;
            g.a.set(to.x + Math.cos(ang) * 28, to.y + 13, to.z + Math.sin(ang) * 28);
            g.c.set(to.x + Math.cos(ang) * 5, to.y + 2.2, to.z + Math.sin(ang) * 5);
            g.b.copy(to);
            g.state = 'vuelve';
            g.t = 0;
            g.dur = LAND_TIME;
          }
        }
      } else if (g.state === 'vuelve') {
        if (pv && pv.distanceTo(P[g.perch]!.pos) < SCARE_RADIUS) {
          g.perch = g.last;
          this.takeOff(g, pv.x, pv.z);
        } else if (g.t >= g.dur) {
          g.state = 'posada';
          g.t = 0;
        }
      }
      this.draw(i, g, maxLevel);
    }
    for (let i = this.gulls.length; i < GULL_COUNT; i++) {
      this.perched.setMatrixAt(i, ZERO);
      this.perchedInk.setMatrixAt(i, ZERO);
      this.flying.setMatrixAt(i, ZERO);
    }
    this.perched.instanceMatrix.needsUpdate = true;
    this.perchedInk.instanceMatrix.needsUpdate = true;
    this.flying.instanceMatrix.needsUpdate = true;
    this.flap.needsUpdate = true;
    const on = outlinesOn();
    this.perchedInk.visible = on;
    for (const o of this.inks) o.visible = on;
  }

  private draw(i: number, g: Gull, maxLevel: number): void {
    const P = this.plan.perches;
    if (g.state === 'posada') {
      const p = P[g.perch]!;
      if (p.level > maxLevel) {
        this.perched.setMatrixAt(i, ZERO);
        this.perchedInk.setMatrixAt(i, ZERO);
      } else {
        // vida: mira a un lado y a otro, y de vez en cuando un saltito
        const look = Math.sin(this.t * 0.7 + g.phase) > 0.6 ? 0.7 : Math.sin(this.t * 0.45 + g.phase * 2) > 0.7 ? -0.6 : 0;
        const hop = Math.max(0, Math.sin(this.t * 1.3 + g.phase * 3) - 0.96) * 2.2;
        _e.set(0, p.yaw + look, 0, 'YXZ');
        _q.setFromEuler(_e);
        _p.copy(p.pos).setY(p.pos.y + hop);
        _m.compose(_p, _q, _s.setScalar(PERCH_SCALE));
        this.perched.setMatrixAt(i, _m);
        this.perchedInk.setMatrixAt(i, _mo.multiplyMatrices(_m, _ol));
      }
      this.flying.setMatrixAt(i, ZERO);
      this.flap.setX(i, 0);
      return;
    }
    this.perched.setMatrixAt(i, ZERO);
    this.perchedInk.setMatrixAt(i, ZERO);
    if (g.state === 'fuera') {
      this.flying.setMatrixAt(i, ZERO);
      return;
    }
    const u = THREE.MathUtils.clamp(g.t / g.dur, 0, 1);
    const k = g.state === 'vuelve' ? 1 - (1 - u) * (1 - u) : u * u * (1.6 - 0.6 * u);
    bezier(g.a, g.c, g.b, k, _p);
    bezierTan(g.a, g.c, g.b, k, _d);
    const heading = Math.atan2(-_d.z, _d.x);
    const pitch = Math.atan2(_d.y, Math.hypot(_d.x, _d.z)) * 0.5;
    _e.set(0, heading, pitch, 'YZX');
    _q.setFromEuler(_e);
    // al despegar crece un poco (de plegada a alas abiertas); al alejarse, se desvanece
    const grow = g.state === 'huye' ? Math.min(1, 0.55 + u * 3) * (u > 0.85 ? (1 - u) / 0.15 : 1) : Math.min(1, u * 6) * (u > 0.8 ? 0.85 + (1 - u) * 0.75 : 1);
    _p.y += 0.22;
    _m.compose(_p, _q, _s.setScalar(FLY_SCALE * Math.max(0.001, grow)));
    this.flying.setMatrixAt(i, _m);
    // aleteo fuerte al despegar y al frenar para posarse; planeo en medio
    this.flap.setX(i, g.state === 'huye' ? 1 - u * 0.4 : u > 0.7 ? 1 : 0.15);
  }

  private clearDetails(): void {
    for (const g of this.groups.values()) {
      g.traverse((o) => {
        if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && o.name !== INK_NAME) o.geometry.dispose();
      });
      g.remove(this.gullGroup);
      g.removeFromParent();
    }
    this.groups.clear();
    this.inks = [];
  }

  dispose(): void {
    this.clearDetails();
    this.gullGroup.removeFromParent();
    this.perched.geometry.dispose();
    this.flying.geometry.dispose();
    this.perched.dispose();
    this.perchedInk.dispose();
    this.flying.dispose();
    for (const m of [this.solid, this.cloth, this.gullMat, this.inkMat, this.flyMat]) m.dispose();
    this.gulls = [];
  }
}
