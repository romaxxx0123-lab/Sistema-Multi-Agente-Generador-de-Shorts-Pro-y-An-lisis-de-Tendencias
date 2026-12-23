/**
 * [AGENTE game-player] CÁMARA EN TERCERA PERSONA (cálculo puro, sin three.js).
 *
 * Brazo de cámara detrás y por encima del hombro derecho del personaje. El brazo se acorta
 * cuando choca con paredes, barandillas o muebles altos (`cameraBoxes`), y nunca atraviesa el
 * techo de una habitación/bodega ni el suelo del nivel en el que está el jugador.
 *
 * Coordenadas: metros locales del barco (la cámara es hija de `shipRoot`).
 */
import { LEVEL_H, WALL_H } from '../../sim/constants';
import { cellAtPoint, levelOfY, levelY, type AABB, type ShipLayout } from '../../sim/ship';
import { inflate, lookDir, rayAabb, type V3 } from './aim';
import { cameraBoxes } from './targets';

/** Largo del brazo de cámara en tercera persona (m). */
export const ARM_LENGTH = 3.3;
/** En un interior (habitación o bodega) el brazo se acerca solo: el gatito llena más el plano. */
export const ARM_INDOOR = 2.35;
/** Desplazamiento lateral hacia el hombro derecho (m). */
export const ARM_SHOULDER = 0.55;
/** Altura del pivote (cabeza del gatito chibi: centro a ~0,85 m, coronilla a ~1,15 m) sobre los pies (m). */
export const ARM_PIVOT_Y = 1.0;
/** Radio de la "esfera" de la cámara para no rozar las paredes (m). */
export const CAMERA_RADIUS = 0.22;
/** Límites de cabeceo de la cámara en tercera persona (rad). */
export const THIRD_PITCH_MIN = -1.05;
export const THIRD_PITCH_MAX = 1.2;

/**
 * APUNTAR con el gancho o la caña en la mano (tercera persona): hombro más abierto y pivote más
 * alto, para que la mira quede a la derecha y por encima del gatito y él no tape lo que apuntas.
 */
export const AIM_SHOULDER = 0.85;
export const AIM_LIFT = 0.3;
/**
 * PESCAR en tercera persona (caña asomada a la borda): picado como mucho FISH_PITCH_MIN, cámara a un
 * lado (FISH_SHOULDER m) y por detrás (brazo FISH_LENGTH del normal, pivote apenas adelantado hacia
 * la borda), con el gatito y la caña abajo y el corcho y el mar a la vista.
 */
export const FISH_PITCH_MIN = -0.62;
export const FISH_SHOULDER = 1.15;
export const FISH_LIFT = 0.42;
export const FISH_LENGTH = 0.9;
export const FISH_PITCH_BIAS = -0.1;
/** Parte del adelanto del pivote hacia la borda (lean.ts) que se conserva al pescar. */
export const FISH_SHIFT_K = 0.55;

/**
 * PUNTERÍA CON LA MIRA (tercera persona): distancia máxima (m) entre los ojos del gatito y el rayo de
 * la mira para apuntar con ella (si no, se apunta con el rayo de los ojos). Depende del brazo de
 * cámara actual (`camToEye`, m de la cámara a los ojos): el desvío normal es el hombro (0,55 m; 0,85
 * apuntando; 1,15 pescando) más la subida, y con el brazo largo crece; un 1,25 fijo dejaba 8 cm de
 * margen pescando. Con la cámara cerca, el rayo nunca pasa más lejos que la propia cámara.
 */
export const AIM_RAY_MIN = 1.25;
export const AIM_RAY_MAX = 2.6;
export function aimRayLimit(camToEye: number): number {
  if (!Number.isFinite(camToEye) || camToEye <= 0) return AIM_RAY_MIN;
  return Math.max(AIM_RAY_MIN, Math.min(AIM_RAY_MAX, 0.55 + 0.5 * camToEye));
}

/** Ajustes del brazo (los de `leanArm` en lean.ts: largo relativo, subida, hombro, sesgo y adelanto). */
export interface ArmTweak {
  length: number;
  lift: number;
  shoulder: number;
  pitchBias: number;
  shift: { x: number; z: number };
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/**
 * Brazo con herramienta: `aim` (0..1) = gancho o caña en la mano (apuntar); `fish` (0..1) = la caña
 * asomada a la borda (pescar). Parte de `la` (asomarse, lean.ts) y lo abre al hombro y lo sube al
 * apuntar; al pescar, lo lleva a un lado y por detrás (sin subirse a la vertical del gatito).
 */
export function toolArm(la: ArmTweak, aim: number, fish: number): ArmTweak {
  const a = clamp01(aim);
  const f = clamp01(fish);
  let shoulder = Math.max(la.shoulder, 1 + (AIM_SHOULDER / ARM_SHOULDER - 1) * a);
  let lift = Math.max(la.lift, AIM_LIFT * a);
  let length = la.length;
  let pitchBias = la.pitchBias;
  let sx = la.shift.x;
  let sz = la.shift.z;
  if (f > 0) {
    shoulder += (FISH_SHOULDER / ARM_SHOULDER - shoulder) * f;
    lift += (FISH_LIFT - lift) * f;
    length += (FISH_LENGTH - length) * f;
    pitchBias += (FISH_PITCH_BIAS - pitchBias) * f;
    const keep = 1 - f * (1 - FISH_SHIFT_K);
    sx *= keep;
    sz *= keep;
  }
  return { length, lift, shoulder, pitchBias, shift: { x: sx, z: sz } };
}

/**
 * Cabeceo de la cámara en tercera persona: entre THIRD_PITCH_MIN y THIRD_PITCH_MAX; pescando
 * (`fish` → 1) el picado se limita a FISH_PITCH_MIN (nada de cenital sobre la boina).
 */
export function thirdPitch(pitch: number, fish = 0): number {
  const f = clamp01(fish);
  const min = THIRD_PITCH_MIN + (FISH_PITCH_MIN - THIRD_PITCH_MIN) * f;
  return Math.max(min, Math.min(THIRD_PITCH_MAX, Number.isFinite(pitch) ? pitch : 0));
}

export interface ArmInput {
  layout: ShipLayout;
  /** Pies del jugador. */
  feet: V3;
  yaw: number;
  pitch: number;
  /** Largo deseado del brazo (0 = primera persona). */
  length: number;
  /** Lado del hombro (1 derecho, -1 izquierdo, 0 centrado). */
  shoulder?: number;
  /** Obstáculos móviles además de paredes y muebles (habitantes): la cámara no se mete en ellos. */
  obstacles?: readonly AABB[];
  /** Subida extra del pivote (m; asomarse a la borda con la caña o el gancho). */
  lift?: number;
  /** Desplazamiento horizontal del pivote (m; hacia la borda al asomarse). Se recorta con las paredes. */
  shift?: { x: number; z: number };
  /**
   * 0..1: sin sitio detrás (pared a la espalda en un camarote o la cocina), el brazo sube por
   * encima de la cabezota hacia el techo en vez de meterse en sus ojos. La cámara sigue mirando
   * igual (la mira no cambia). Ver `boomFor`.
   */
  boom?: number;
}

/** Inclinación extra del brazo (rad) con `boom` = 1: la cámara sube y mira por encima de la cabeza. */
export const ARM_BOOM_TILT = 0.85;
/** Inclinación añadida con `boom` entre 0,5 y 1 (rad): encajonado del todo, casi en vertical. */
export const ARM_BOOM_EXTRA = 0.5;

/**
 * Cuánto subir el brazo según el largo libre detrás del gatito (sin subir): nada con más de
 * 1,4 m libres, del todo con 0,4 m o menos.
 */
export function boomFor(freeLength: number): number {
  if (!Number.isFinite(freeLength)) return 0;
  return Math.max(0, Math.min(1, (1.4 - freeLength) / 1.0));
}

export interface ArmResult {
  /** Posición final de la cámara. */
  pos: V3;
  /** Pivote (cabeza del personaje). */
  pivot: V3;
  /** Largo efectivo tras las colisiones (≤ length). */
  length: number;
  /** El brazo chocó con algo. */
  blocked: boolean;
}

/**
 * Posición de la cámara con el brazo suavizado `arm` (m) sobre `res` (de `computeArm`). Más corto
 * que lo libre: entre el pivote y `res.pos`. Más largo (acercándose a una pared): como mucho `slack`
 * m más allá de `res.pos`, medidos en DISTANCIA. Una proporción (`arm / res.length`) con un hueco
 * libre muy corto (de espaldas a una pared, al girar) lanzaba la cámara metros hacia el hombro,
 * atravesando paredes.
 */
export function armPosition(res: ArmResult, arm: number, slack: number): V3 {
  const { pos, pivot } = res;
  if (!Number.isFinite(arm)) return { ...pos };
  if (arm < res.length) {
    const t = res.length > 1e-6 ? Math.max(0, arm / res.length) : 0;
    return { x: pivot.x + (pos.x - pivot.x) * t, y: pivot.y + (pos.y - pivot.y) * t, z: pivot.z + (pos.z - pivot.z) * t };
  }
  const dx = pos.x - pivot.x;
  const dy = pos.y - pivot.y;
  const dz = pos.z - pivot.z;
  const d = Math.hypot(dx, dy, dz);
  const extra = Math.max(0, Math.min(Number.isFinite(slack) ? slack : 0, arm - res.length));
  if (!(d > 1e-6) || !(extra > 0)) return { ...pos };
  return { x: pos.x + (dx / d) * extra, y: pos.y + (dy / d) * extra, z: pos.z + (dz / d) * extra };
}

/** Primer impacto (fracción 0..1 del segmento) contra cualquiera de las cajas; 1 si no hay. */
export function sweep(from: V3, to: V3, boxes: readonly AABB[], radius: number): number {
  const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  let best = 1;
  for (const b of boxes) {
    const box = inflate(b, radius);
    // El pivote dentro de una caja (pegado a una pared) no debe anular el brazo entero.
    if (from.x > box.minX && from.x < box.maxX && from.y > box.minY && from.y < box.maxY && from.z > box.minZ && from.z < box.maxZ) continue;
    const t = rayAabb(from, d, box, best);
    if (t !== null && t < best) best = t;
  }
  return best;
}

/**
 * Techo y suelo útiles para la cámara en la posición del jugador: bajo cubierta o dentro de
 * una habitación la cámara no puede subir por encima del forjado.
 */
export function verticalLimits(layout: ShipLayout, feet: V3): { floor: number; ceil: number } {
  const level = Math.min(layout.levels - 1, levelOfY(feet.y));
  const floor = levelY(level);
  const cell = cellAtPoint(layout, feet.x, feet.y, feet.z);
  let ceil = Infinity;
  if (cell && cell.indoor) ceil = floor + (level === 0 ? LEVEL_H : WALL_H) - 0.18;
  return { floor: floor + 0.25, ceil };
}

/** Lo que se sondea hacia cada hombro en `shoulderRoom` (m). */
export const SHOULDER_PROBE = ARM_SHOULDER + 0.35;
/** Sitio a la derecha (m) a partir del que la cámara vuelve al hombro derecho (el de serie). */
export const SHOULDER_BACK_ROOM = SHOULDER_PROBE * 0.85;

/**
 * Sitio libre (m) hacia cada hombro desde la cabeza del gatito: con una pared pegada a la derecha
 * la cámara pasa al hombro izquierdo (y así el gatito no tapa la mira). Mismo pivote que
 * `computeArm` (sin asomarse).
 */
export function shoulderRoom(layout: ShipLayout, feet: V3, yaw: number, obstacles?: readonly AABB[]): { right: number; left: number } {
  const lim = verticalLimits(layout, feet);
  const pivot: V3 = { x: feet.x, y: Math.min(feet.y + ARM_PIVOT_Y, lim.ceil - 0.05), z: feet.z };
  const boxes = obstacles && obstacles.length ? [...cameraBoxes(layout), ...obstacles] : cameraBoxes(layout);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const probe = SHOULDER_PROBE;
  const side = (k: number): number => {
    const to: V3 = { x: pivot.x + rx * probe * k, y: pivot.y + 0.12, z: pivot.z + rz * probe * k };
    return sweep(pivot, to, boxes, CAMERA_RADIUS) * probe;
  };
  return { right: side(1), left: side(-1) };
}

/**
 * Hombro preferido (1 derecho, −1 izquierdo) según el sitio libre: el derecho salvo que esté
 * casi pegado a algo y el izquierdo tenga claramente más sitio. `current` da histéresis: en el
 * izquierdo se queda mientras la derecha siga justa, pero en cuanto la derecha vuelve a estar
 * libre (SHOULDER_BACK_ROOM) vuelve al derecho.
 */
export function preferredShoulder(room: { right: number; left: number }, current = 1): 1 | -1 {
  const tight = ARM_SHOULDER * 0.6;
  if (current < 0) {
    if (room.right >= SHOULDER_BACK_ROOM) return 1;
    return room.left < tight && room.right > room.left + 0.2 ? 1 : -1;
  }
  return room.right < tight && room.left > room.right + 0.2 ? -1 : 1;
}

/** Calcula la posición de la cámara en tercera persona con colisiones. */
export function computeArm(inp: ArmInput): ArmResult {
  const { layout, feet, yaw } = inp;
  const pitch = Math.max(THIRD_PITCH_MIN, Math.min(THIRD_PITCH_MAX, inp.pitch));
  const shoulder = (inp.shoulder ?? 1) * ARM_SHOULDER * Math.min(1, inp.length / 1.2);
  const lim = verticalLimits(layout, feet);
  const lift = Number.isFinite(inp.lift) ? Math.max(0, Math.min(1, inp.lift!)) : 0;
  const pivot: V3 = { x: feet.x, y: Math.min(feet.y + ARM_PIVOT_Y + lift, lim.ceil - 0.05), z: feet.z };
  if (inp.length <= 1e-3) return { pos: { ...pivot }, pivot, length: 0, blocked: false };
  const boxes = inp.obstacles && inp.obstacles.length ? [...cameraBoxes(layout), ...inp.obstacles] : cameraBoxes(layout);
  const sx = inp.shift && Number.isFinite(inp.shift.x) ? inp.shift.x : 0;
  const sz = inp.shift && Number.isFinite(inp.shift.z) ? inp.shift.z : 0;
  if (Math.abs(sx) + Math.abs(sz) > 1e-4) {
    const to: V3 = { x: pivot.x + sx, y: pivot.y, z: pivot.z + sz };
    const tp = sweep(pivot, to, boxes, CAMERA_RADIUS);
    pivot.x += sx * tp;
    pivot.z += sz * tp;
  }
  // 1) Del pivote al hombro (lateral).
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const sh: V3 = { x: pivot.x + rx * shoulder, y: pivot.y + 0.12, z: pivot.z + rz * shoulder };
  const ts = sweep(pivot, sh, boxes, CAMERA_RADIUS);
  const shoulderPt: V3 = { x: pivot.x + (sh.x - pivot.x) * ts, y: pivot.y + (sh.y - pivot.y) * ts, z: pivot.z + (sh.z - pivot.z) * ts };
  // 2) Del hombro hacia atrás, en sentido contrario a la mirada (más arriba con `boom`).
  const boom = Number.isFinite(inp.boom) ? Math.max(0, Math.min(1, inp.boom!)) : 0;
  // Muy encajonado (un habitante o una pared justo detrás): pasada la mitad, el brazo se empina aún
  // más, hasta casi la vertical sobre la cabezota.
  const tilt = ARM_BOOM_TILT * boom + ARM_BOOM_EXTRA * Math.max(0, boom - 0.5) * 2;
  const f = lookDir(yaw, boom > 0 ? Math.max(-1.45, pitch - tilt) : pitch);
  const want: V3 = { x: shoulderPt.x - f.x * inp.length, y: shoulderPt.y - f.y * inp.length, z: shoulderPt.z - f.z * inp.length };
  const t = sweep(shoulderPt, want, boxes, CAMERA_RADIUS);
  let len = inp.length * t;
  // Margen para no quedar pegado a la superficie del choque.
  if (t < 1) len = Math.max(0, len - 0.05);
  const pos: V3 = { x: shoulderPt.x - f.x * len, y: shoulderPt.y - f.y * len, z: shoulderPt.z - f.z * len };
  // 3) Techo y suelo.
  if (pos.y > lim.ceil) pos.y = lim.ceil;
  if (pos.y < lim.floor) pos.y = lim.floor;
  return { pos, pivot, length: len, blocked: t < 1 || ts < 1 };
}
