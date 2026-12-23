/**
 * [AGENTE game-player] EL BARCO ENTRE TÚ Y EL AGUA (geometría pura, sin objetos de three.js).
 *
 * La diana del garfio, el aro del resto apuntado y la flecha de la guía se dibujan sin prueba de
 * profundidad (las crestas de las olas no los tapan). Para que nunca se vean dentro del barco ni a
 * través de él:
 *  - `deckHalfWidth` / `insideHullPlan`: huella en planta del casco a la altura de la regala
 *    (cuadrícula más la proa en cuña, la misma forma que `render/ship/hull.ts`).
 *  - `hookLineClear`: ¿se puede apuntar a un resto sin que el cabo cruce el barco hasta el otro
 *    costado? Por tu costado, por delante de la proa y por detrás de la popa, sí. Cerca de crujía
 *    (|z| ≤ `CENTER_BAND`) valen los dos costados. Un resto dentro de la huella, nunca.
 *  - `outOfHull`: saca un punto del agua fuera de la huella, hacia el resto.
 *  - `hullHides` / `visibleFraction`: ¿el casco (o una pared) tapa un punto visto desde la cámara?
 *
 * Coordenadas: metros del barco. Los restos (`Debris.pos`) ya van en ese marco (el barco está en
 * el origen del océano); la cámara y los puntos del mundo se pasan a él con `shipRoot.worldToLocal`.
 */
import { LEVEL_H } from '../../sim/constants';
import type { AABB } from '../../sim/ship';
import { BOW_LENGTH, BULWARK_H, KEEL_Y, SKIN } from '../../render/ship/hull';
import { segmentBlocked, type V3 } from './aim';

/** Límites de la cuadrícula del casco (`hullBounds` de sim/debris.ts). */
export interface HullPlan {
  sternX: number;
  bowX: number;
  halfW: number;
}

/** A menos de esto (m) de crujía se puede lanzar el gancho a los dos costados. */
export const CENTER_BAND = 2;
/** La diana nunca queda más cerca que esto (m) del forro. */
export const MARKER_HULL_GAP = 0.6;
/** Altura de la tapa de regala (m, marco del barco). */
export const BULWARK_TOP = LEVEL_H + BULWARK_H;
/** Largo de la cuña de proa a la altura de la regala (roda lanzada: `bowPoint` de hull.ts). */
const BOW_TOP_LENGTH = BOW_LENGTH + BULWARK_H * 0.7;
/** Exponente del afinado de la proa a la altura de cubierta (`bowPoint` de hull.ts con s = 1). */
const BOW_POWER = 1.75;

/** Media manga exterior (m) de la huella en `x`, o -1 fuera de la eslora (popa…punta de la roda). */
export function deckHalfWidth(b: HullPlan, x: number): number {
  const x0 = b.bowX;
  if (!(x >= b.sternX - SKIN) || !(x <= x0 + BOW_TOP_LENGTH)) return -1;
  const hw = b.halfW + SKIN;
  if (x <= x0) return hw;
  const t = (x - x0) / BOW_TOP_LENGTH;
  return hw * (1 - t ** BOW_POWER);
}

/** ¿Cae (x, z) dentro de la huella del casco agrandada `margin` m? */
export function insideHullPlan(b: HullPlan, x: number, z: number, margin = 0): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  const xs = b.sternX - SKIN;
  const xb = b.bowX + BOW_TOP_LENGTH;
  if (x < xs - margin || x > xb + margin) return false;
  const hw = deckHalfWidth(b, Math.max(xs, Math.min(xb, x)));
  return Math.abs(z) < Math.max(0, hw) + margin;
}

/** Último t ∈ [0, 1] del segmento a→b (a dentro, huella convexa) que sigue dentro de la huella. */
function exitT(b: HullPlan, a: { x: number; z: number }, c: { x: number; z: number }, margin = 0): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 22; i++) {
    const m = (lo + hi) / 2;
    if (insideHullPlan(b, a.x + (c.x - a.x) * m, a.z + (c.z - a.z) * m, margin)) lo = m;
    else hi = m;
  }
  return lo;
}

/**
 * ¿Se puede apuntar el gancho desde `from` (pies del jugador) a un resto en `to` sin cruzar el
 * barco? El cabo, en planta, sale de la huella por algún borde: si para llegar ahí atraviesa la
 * cubierta desde un costado hasta el otro (más allá de `band` m de crujía a cada lado), no. Por tu
 * costado, por delante de la proa y por detrás de la popa, sí. Un resto dentro de la huella, nunca.
 */
export function hookLineClear(b: HullPlan, from: { x: number; z: number }, to: { x: number; z: number }, band = CENTER_BAND): boolean {
  if (!Number.isFinite(to.x) || !Number.isFinite(to.z)) return false;
  if (insideHullPlan(b, to.x, to.z)) return false;
  if (!insideHullPlan(b, from.x, from.z)) return true;
  const t = exitT(b, from, to);
  const ez = from.z + (to.z - from.z) * t;
  return !(Math.min(from.z, ez) < -band && Math.max(from.z, ez) > band);
}

/**
 * El punto del agua `p` fuera de la huella (más `gap` m): si cae dentro, se lleva por la recta
 * hacia `toward` (el resto, que siempre flota fuera) hasta salir. Sin `toward` útil, de lado.
 */
export function outOfHull(b: HullPlan, p: { x: number; z: number }, toward: { x: number; z: number } | null, gap = MARKER_HULL_GAP): { x: number; z: number } {
  if (!insideHullPlan(b, p.x, p.z, gap)) return { x: p.x, z: p.z };
  if (toward && Number.isFinite(toward.x) && Number.isFinite(toward.z) && !insideHullPlan(b, toward.x, toward.z, gap)) {
    const t = Math.min(1, exitT(b, p, toward, gap) + 1e-3);
    return { x: p.x + (toward.x - p.x) * t, z: p.z + (toward.z - p.z) * t };
  }
  // Por el costado más cercano (o por delante de la roda si está en la punta).
  const hw = Math.max(0, deckHalfWidth(b, p.x));
  const s = p.z >= 0 ? 1 : -1;
  return { x: p.x, z: s * (hw + gap + 1e-3) };
}

/**
 * ¿Tapa el casco el punto `pt` visto desde `cam`? (marco del barco). El costado es un muro de la
 * quilla a la tapa de regala: la línea de visión que lo cruza por debajo de la regala, al salir de la
 * huella o al entrar en ella, queda tapada. Con `walls`, las paredes de los camarotes también tapan.
 */
export function hullHides(b: HullPlan, cam: V3, pt: V3, walls?: readonly AABB[]): boolean {
  if (![cam.x, cam.y, cam.z, pt.x, pt.y, pt.z].every(Number.isFinite)) return false;
  const N = 64;
  let first = -1;
  let last = -1;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    if (insideHullPlan(b, cam.x + (pt.x - cam.x) * u, cam.z + (pt.z - cam.z) * u)) {
      if (first < 0) first = i;
      last = i;
    }
  }
  const yAt = (u: number): number => cam.y + (pt.y - cam.y) * u;
  const at = (u: number): { x: number; z: number } => ({ x: cam.x + (pt.x - cam.x) * u, z: cam.z + (pt.z - cam.z) * u });
  if (first >= 0) {
    // Entrada (desde fuera, la cámara sobre el agua) y salida (hacia el punto del agua).
    if (first > 0) {
      const a = at(first / N);
      const o = at((first - 1) / N);
      const uIn = (first - exitT(b, a, o)) / N;
      if (yAt(uIn) < BULWARK_TOP && yAt(uIn) > KEEL_Y) return true;
    }
    if (last < N) {
      const a = at(last / N);
      const o = at((last + 1) / N);
      const uOut = (last + exitT(b, a, o)) / N;
      if (yAt(uOut) < BULWARK_TOP && yAt(uOut) > KEEL_Y) return true;
    }
  }
  return !!walls && walls.length > 0 && segmentBlocked(cam, pt, walls);
}

/**
 * Fracción (0..1) de un aro de radio `r` en el agua alrededor de `c` que se ve desde `cam`: el
 * centro y `n` puntos del borde. Con el centro tapado, 0 (no se dibuja).
 */
export function visibleFraction(b: HullPlan, cam: V3, c: V3, r: number, walls?: readonly AABB[], n = 8): number {
  if (hullHides(b, cam, c, walls)) return 0;
  let seen = 1;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    if (!hullHides(b, cam, { x: c.x + Math.cos(a) * r, y: c.y, z: c.z + Math.sin(a) * r }, walls)) seen++;
  }
  return seen / (n + 1);
}
