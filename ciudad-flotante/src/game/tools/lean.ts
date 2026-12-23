/**
 * [AGENTE camara] ASOMARSE A LA BORDA (cálculo puro, sin three.js).
 *
 * Con la caña o el gancho en la mano junto a la borda, la cámara «se asoma»: sube `LEAN_UP`,
 * avanza hacia el borde (como mucho `LEAN_FWD_MAX`, sin pasar de la barandilla) y se inclina un
 * poco hacia el agua. Así la barandilla deja de cruzar el retículo justo donde están el corcho o el
 * resto. En tercera persona, el mismo factor acerca el brazo y sube el pivote (encuadre sobre el
 * hombro que enseña al gatito y el agua delante).
 *
 * Coordenadas: metros locales del barco. `yaw` como el jugador: adelante = (−sin yaw, 0, −cos yaw).
 */
import type { AABB } from '../../sim/ship';
import { lookDir, type V3 } from './aim';
import { sweep } from './cameraRig';

/** Cuánto sube la cámara al asomarse (m). */
export const LEAN_UP = 0.42;
/** Cuánto avanza como mucho hacia la borda (m). */
export const LEAN_FWD_MAX = 1.25;
/** Hueco que se deja antes de la línea de la barandilla (m). */
export const LEAN_EDGE_GAP = 0.14;
/** Inclinación extra hacia el agua (rad, negativa = mira más abajo). */
export const LEAN_TILT = -0.09;
/** Distancia al borde (m) a partir de la que empieza a asomarse; del todo a `LEAN_FULL_DIST`. */
export const LEAN_START_DIST = 2.5;
export const LEAN_FULL_DIST = 2.0;
/** Radio de la cámara contra paredes y muebles al asomarse (m). */
export const LEAN_RADIUS = 0.16;

export interface LeanInput {
  /** Herramienta en la mano que se asoma ('cana' o 'gancho'); otra cosa = sin asomarse. */
  tool: string | null;
  /** La caña o el gancho están en uso (lanzado, esperando, peleando, recogiendo). */
  busy: boolean;
  /** Se puede usar la borda desde aquí (cubierta a cielo abierto; con el gancho, nivel ≥ 1). */
  deckOk: boolean;
  /** Distancia en planta al borde más cercano hacia el que se mira (m). */
  edgeDist: number;
  /** Normal hacia fuera de ese borde. */
  nx: number;
  nz: number;
  yaw: number;
  pitch: number;
}

const smooth = (a: number, b: number, x: number): number => {
  if (!(b !== a)) return x >= b ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Cuánto se asoma (0..1): con la caña o el gancho, en cubierta, cerca del borde y mirando hacia
 * fuera (no al cielo). En uso (sedal en el agua, garfio volando), al menos 0,85 mientras siga en
 * cubierta junto al borde, mire donde mire (al girar no se pierde el corcho de golpe).
 */
export function leanAmount(inp: LeanInput): number {
  if (inp.tool !== 'cana' && inp.tool !== 'gancho') return 0;
  if (!inp.deckOk || !Number.isFinite(inp.edgeDist) || !Number.isFinite(inp.yaw)) return 0;
  const near = 1 - smooth(LEAN_FULL_DIST, LEAN_START_DIST, inp.edgeDist);
  if (near <= 0) return 0;
  const f = lookDir(inp.yaw, 0);
  const facing = f.x * inp.nx + f.z * inp.nz;
  const out = smooth(0.15, 0.6, facing);
  // Mirando al cielo no hace falta asomarse (y se vería raro).
  const down = 1 - smooth(0.25, 0.6, Number.isFinite(inp.pitch) ? inp.pitch : 0);
  let k = near * out * down;
  if (inp.busy) k = Math.max(k, 0.85 * near);
  return Math.max(0, Math.min(1, k));
}

/**
 * Desplazamiento de la cámara de primera persona al asomarse `k` (0..1) desde el ojo `eye`: hacia
 * la normal del borde (sin pasar de la barandilla) y hacia arriba, recortado si choca con una
 * pared, un toldo o un mueble alto. Devuelve el desplazamiento (no la posición).
 */
export function leanOffset(eye: V3, k: number, inp: Pick<LeanInput, 'edgeDist' | 'nx' | 'nz'>, boxes: readonly AABB[]): V3 {
  if (!(k > 0) || !Number.isFinite(eye.x) || !Number.isFinite(eye.y) || !Number.isFinite(eye.z)) return { x: 0, y: 0, z: 0 };
  const kk = Math.min(1, k);
  const fwd = Math.max(0, Math.min(LEAN_FWD_MAX, inp.edgeDist - LEAN_EDGE_GAP)) * kk;
  const want: V3 = { x: eye.x + inp.nx * fwd, y: eye.y + LEAN_UP * kk, z: eye.z + inp.nz * fwd };
  const t = boxes.length ? sweep(eye, want, boxes, LEAN_RADIUS) : 1;
  const s = t < 1 ? Math.max(0, t - 0.05) : 1;
  return { x: (want.x - eye.x) * s, y: (want.y - eye.y) * s, z: (want.z - eye.z) * s };
}

/**
 * Brazo de tercera persona al asomarse: más corto, con el pivote más alto y algo más al hombro,
 * para que se vean el gatito y el agua de delante (corcho o garfio).
 */
export function leanArm(k: number, inp?: Pick<LeanInput, 'edgeDist' | 'nx' | 'nz'>): { length: number; lift: number; shoulder: number; pitchBias: number; shift: { x: number; z: number } } {
  const kk = Math.max(0, Math.min(1, Number.isFinite(k) ? k : 0));
  // El pivote se acerca a la borda: la cámara mira por encima de la barandilla hacia el agua de
  // delante (si no, la barandilla tapa el corcho, que cae a pocos metros del casco).
  const fwd = inp && Number.isFinite(inp.edgeDist) ? Math.max(0, Math.min(LEAN_ARM_SHIFT, inp.edgeDist - 0.35)) * kk : 0;
  return { length: 1 - 0.2 * kk, lift: 0.55 * kk, shoulder: 1 + 0.35 * kk, pitchBias: -0.28 * kk, shift: { x: (inp?.nx ?? 0) * fwd, z: (inp?.nz ?? 0) * fwd } };
}

/** Cuánto se adelanta como mucho el pivote de la tercera persona hacia la borda (m). */
export const LEAN_ARM_SHIFT = 1.1;
