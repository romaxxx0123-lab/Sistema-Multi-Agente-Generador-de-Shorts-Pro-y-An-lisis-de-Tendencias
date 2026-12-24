/**
 * [AGENTE foco] FOCO DE CÁMARA (cálculo puro, sin three.js).
 *
 * Al abrir un panel ligado al mundo, la cámara se desliza (`FOCUS_TIME`, ease-in-out) a un encuadre
 * que deja el objeto en el 40 % izquierdo de la pantalla (el panel ocupa la derecha), algo más
 * cerca y con el FOV algo más cerrado; al cerrarlo vuelve suave a la vista del jugador.
 *  - Estación / almacén: el mueble de la estación (el prop con `interact` más cercano).
 *  - Timón: entre la rueda y la mesa de cartas.
 *  - Caja suelta: la caja.
 *  - Habitante: primer plano de cabeza y torso a su altura (chibi de ~1,27 m), en tres cuartos para
 *    que el gatito mire hacia el panel.
 *  - Comercio: desde los ojos del jugador hacia el barco mercante.
 *  - Inventario: de frente a TU gatito (el avatar de tercera persona), ENTERO y pequeño a la izquierda
 *    del panel. En un camarote estrecho la cámara se acerca lo que dejan las paredes y abre el FOV
 *    para que el gatito conserve su tamaño en pantalla; si ni así cabe, el mundo se queda como está.
 * Nada atraviesa paredes ni techos: si el encuadre ideal choca, la cámara se acerca, prueba otros
 * ángulos o se queda en el ángulo del jugador. Con `cameraMotion` = 0 no hay deslizamiento (corte).
 *
 * Coordenadas: metros locales del barco (la cámara es hija de `shipRoot`). `yaw` como el jugador:
 * adelante = (−sin yaw, 0, −cos yaw); `pitch` positivo mira hacia arriba.
 */
import type { PanelRequest } from '../types';
import type { GameState } from '../../sim/types';
import type { AABB, ShipLayout } from '../../sim/ship';
import { lookDir, type V3 } from './aim';
import { CAMERA_RADIUS, sweep, verticalLimits } from './cameraRig';
import { cameraBoxes } from './targets';

/** Duración del deslizamiento de ida o de vuelta (s). */
export const FOCUS_TIME = 0.45;
/** Posición horizontal del objeto en pantalla (0 izquierda, 1 derecha): centro del 40 % izquierdo. */
export const FOCUS_SCREEN_X = 0.2;
/** Con la ventana más estrecha que esto (px), los paneles van centrados: el objeto también. */
export const FOCUS_NARROW_PX = 1000;
/**
 * En esas ventanas el diálogo ocupa la mitad de abajo: el pecho del gatito con el que se habla se
 * lleva a esta altura (0 arriba, 1 abajo) para que la cara quede entera por encima del cuadro.
 */
export const TALK_SCREEN_Y_NARROW = 0.3;
/** Distancia mínima aceptable entre la cámara y lo encuadrado (m). */
export const FOCUS_MIN_DIST = 0.75;
/** FOV máximo (grados) al abrir el plano del inventario cuando la cámara tiene que acercarse. */
export const FOCUS_MAX_FOV = 80;
/**
 * Lo mismo en ventanas estrechas o altas (paneles centrados, o más alta que ancha): un FOV muy
 * abierto con el gatito cerca le estiraba la cabezota. Ahí apenas se abre: el gatito sale algo
 * más grande, pero sin deformarse.
 */
export const FOCUS_MAX_FOV_NARROW = 64;
/** Distancia ideal del plano del inventario (m): el chibi de ~1,27 m ocupa ~40 % del alto. */
export const INVENTORY_DIST = 2.9;
/** Distancia mínima del plano del inventario (m): más cerca, el gatito taparía la izquierda. */
export const INVENTORY_MIN_DIST = 1.55;

/** Cabeceo de la charla (rad): casi horizontal, a la altura del gatito. */
const TALK_PITCH = -0.07;
/** Con una mesa en medio la cámara sube y mira por encima de las tazas (rad). */
const TALK_PITCH_OVER = -0.38;
/** Aire (m) que la mirada deja sobre el tablero de una mesa o encimera: caben tazas y jarras. */
const TABLETOP_CLEAR = 0.24;
/** De lo encuadrado (el pecho) a los ojos del gatito (m): lo que no puede quedar tapado es la cara. */
export const TALK_FACE_UP = 0.2;
/** Separación (m) de la cámara a un mueble bajo (fogón, mesa, banco) cuando va por debajo de su tablero. */
export const LOW_CLEAR = 0.42;
/** Aire (m) sobre el tablero de un mueble bajo a partir del que la cámara puede ir por encima. */
const LOW_OVER = 0.26;

/** Pose de cámara: posición, orientación y FOV vertical (grados). */
export interface CamPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fov: number;
}

/** Encuadre de un panel. */
export interface FocusShot {
  kind: PanelRequest['kind'];
  /** Punto encuadrado (coordenadas del barco). */
  target: V3;
  pose: CamPose;
  /** El avatar del jugador debe verse (inventario). */
  avatar: boolean;
  /** Habitante con el que se habla (mira al jugador y gesticula). */
  npcId: string | null;
  /** El encuadre ideal chocaba y se usa el ángulo del jugador. */
  fallback: boolean;
  /** Momento de recompensa (no un panel). */
  reward?: boolean;
  /**
   * Estación o timón con tu gatito delante de la cámara (tapando media pantalla): se oculta mientras
   * dura el encuadre, que queda para el mueble solo (como la cocina).
   */
  hideAvatar?: boolean;
}

export interface FocusInput {
  req: PanelRequest | null;
  state: GameState;
  layout: ShipLayout;
  /** Pose actual de la cámara de juego (ojos del jugador o brazo de tercera persona). */
  eye: CamPose;
  /** FOV del ajuste (grados). */
  fov: number;
  /** Relación de aspecto de la cámara. */
  aspect: number;
  /** Ancho de la ventana (px). */
  viewWidth: number;
  /** Obstáculos móviles (habitantes) además de paredes y muebles. */
  obstacles?: readonly AABB[];
  /**
   * Momento de recompensa (tools/reward.ts): de frente a TU gatito, centrado y un pelín desde abajo,
   * con sitio encima de la cabezota para el objeto que levanta. Solo con `req` de inventario.
   */
  reward?: boolean;
}

/** Parámetros de encuadre de un tipo de panel. */
interface Framing {
  point: V3;
  /** Distancia deseada de la cámara al punto (m). */
  dist: number;
  /** Cabeceo con el que se mira (rad, negativo = desde arriba). */
  pitch: number;
  /** Dirección (yaw) desde la que se quiere mirar (la cámara mira hacia el punto con este yaw). */
  yaw: number;
  /** Ángulos alternativos que se prueban si el ideal choca (desplazamientos de `yaw`). */
  tries: number[];
  /** Factor del FOV (más cerrado = más cerca). */
  fovK: number;
  avatar: boolean;
  npcId: string | null;
  /** Sin brazo: la cámara se queda en los ojos del jugador y solo gira (comercio). */
  fromEye: boolean;
  /** Si el encuadre no cabe, no hay foco (inventario: el mundo se queda como está). */
  strict: boolean;
  /** Distancia mínima aceptable (m) con `strict` (por defecto 1,2). */
  minDist?: number;
  /** Si la cámara tiene que acercarse, se abre el FOV para que lo encuadrado no crezca en pantalla. */
  keepSize?: boolean;
  /**
   * Cuántos de los primeros `tries` se prefieren (de frente o de perfil): si alguno cabe a la
   * distancia mínima, los demás (casi de espaldas) no se prueban aunque tengan más sitio.
   */
  preferred?: number;
}

/** Ángulo en (−π, π] (sin bucles: un valor no finito da 0). */
const wrap = (a: number): number => {
  if (!Number.isFinite(a)) return 0;
  const t = Math.PI * 2;
  const x = (((a + Math.PI) % t) + t) % t;
  return x - Math.PI;
};

/** Yaw que mira de `from` hacia `to` (en planta). */
export function yawTo(from: V3, to: V3): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}

/**
 * Giro (rad, positivo) que hay que apartar la mirada a la derecha para que un punto que está justo
 * delante aparezca en la posición horizontal `sx` (0..1) de la pantalla.
 */
export function screenOffsetYaw(fovDeg: number, aspect: number, sx = FOCUS_SCREEN_X): number {
  const vf = (Math.max(10, Math.min(120, fovDeg)) * Math.PI) / 180;
  const halfH = Math.atan(Math.tan(vf / 2) * Math.max(0.3, aspect));
  const ndc = Math.max(-0.95, Math.min(0.95, 1 - 2 * sx));
  return Math.atan(ndc * Math.tan(halfH));
}

/** La rueda del timón del puente más cercano al jugador (null si no hay ninguna). */
function helmWheel<T extends { kind: string; x: number; y: number; z: number; yaw: number; moduleId: number }>(props: readonly T[], pl: V3): T | null {
  let best: T | null = null;
  let bd = Infinity;
  for (const p of props) {
    if (p.kind !== 'timon' || !Number.isFinite(p.yaw)) continue;
    const d = Math.hypot(p.x - pl.x, p.z - pl.z);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

/** Qué se encuadra con cada panel (null: el panel no tiene foco o su objeto ya no existe). */
function framingFor(inp: FocusInput): Framing | null {
  const { req, state, layout } = inp;
  if (!req) return null;
  const pl = state.player.pos;
  const eye: V3 = { x: inp.eye.x, y: inp.eye.y, z: inp.eye.z };
  const base = { avatar: false, npcId: null as string | null, fromEye: false, strict: false };
  switch (req.kind) {
    case 'npc': {
      const n = state.npcs.find((o) => o.id === req.npcId);
      if (!n || n.activity === 'away') return null;
      const hgt = Number.isFinite(n.appearance.height) ? n.appearance.height : 1;
      const lying = n.activity === 'sleeping';
      const point: V3 = { x: n.pos.x, y: n.pos.y + (lying ? 0.55 : 0.8 * hgt), z: n.pos.z };
      // Tres cuartos: la cámara se aparta a la izquierda del gatito, que mira al jugador (hacia el panel).
      const yaw = yawTo(eye, point) - 0.38;
      return { ...base, point, dist: 1.55, pitch: TALK_PITCH, yaw, tries: [0, 0.38, -0.4, 0.8, -0.8], fovK: 0.78, npcId: n.id };
    }
    case 'station':
    case 'helm': {
      const props = layout.props.filter((p) => p.interact && (req.kind === 'helm' ? p.interact === 'timon' : p.moduleId === req.moduleId));
      if (!props.length) return null;
      let point: V3;
      let size = 0.6;
      let yaw: number | null = null;
      const wheel = req.kind === 'helm' ? helmWheel(props, pl) : null;
      if (wheel) {
        // La rueda del timón, desde el sitio del timonel (su frente) en tres cuartos hacia el lado del
        // jugador: la rueda delante y, detrás, las ventanas del puente y el mar.
        point = { x: wheel.x, y: wheel.y + 1.05, z: wheel.z };
        const front = wrap(wheel.yaw + Math.PI);
        const side = wrap(yawTo(eye, point) - front);
        const yawW = front + (side >= 0 ? 0.6 : -0.6);
        return { ...base, point, dist: 2.7, pitch: -0.24, yaw: yawW, tries: [0, side >= 0 ? -1.2 : 1.2, 0.3, -0.3, 0.8, -0.8], fovK: 0.9 };
      }
      if (req.kind === 'helm' && props.length > 1) {
        // Entre la rueda y la mesa de cartas (las dos del mismo puente, la más cercana al jugador).
        const near = props.reduce((a, b) => (Math.hypot(a.x - pl.x, a.z - pl.z) <= Math.hypot(b.x - pl.x, b.z - pl.z) ? a : b));
        const same = props.filter((p) => p.moduleId === near.moduleId);
        const cx = same.reduce((s, p) => s + p.x, 0) / same.length;
        const cz = same.reduce((s, p) => s + p.z, 0) / same.length;
        point = { x: cx, y: near.y + 0.95, z: cz };
        size = Math.max(...same.map((p) => Math.hypot(p.x - cx, p.z - cz))) + 0.6;
      } else {
        // El mueble al que se mira (el de la E: fogón o despensa); a igualdad, el más cercano.
        const fwd = lookDir(inp.eye.yaw, 0);
        const aimScore = (q: (typeof props)[number]): number => {
          const dx = q.x - eye.x;
          const dz = q.z - eye.z;
          const d = Math.hypot(dx, dz) || 1e-3;
          return (1 - (dx * fwd.x + dz * fwd.z) / d) * 4 + d * 0.15;
        };
        const p = props.reduce((a, b) => (aimScore(a) <= aimScore(b) ? a : b));
        point = { x: p.x, y: p.y + Math.max(0.35, Math.min(1.25, p.height * 0.55)), z: p.z };
        size = Math.max(p.hx, p.hz);
        // Se mira desde delante del mueble (su frente da a −z local), girando hacia el lado del
        // jugador como mucho 40°: de lado o por detrás se veía un tablero liso.
        if (Number.isFinite(p.yaw)) {
          const front = wrap(p.yaw + Math.PI);
          const side = wrap(yawTo(eye, point) - front);
          yaw = front + Math.max(-0.7, Math.min(0.7, side)) - 0.22;
        }
      }
      const dist = Math.max(1.5, Math.min(3.4, 1.15 + size * 1.7));
      return { ...base, point, dist, pitch: -0.34, yaw: yaw ?? yawTo(eye, point) - 0.22, tries: [0, 0.22, -0.45, 0.6, -0.8], fovK: 0.85 };
    }
    case 'crate': {
      const c = state.crates.find((o) => o.id === req.crateId);
      if (!c) return null;
      const point: V3 = { x: c.pos.x, y: c.pos.y + 0.35, z: c.pos.z };
      return { ...base, point, dist: 1.5, pitch: -0.5, yaw: yawTo(eye, point), tries: [0, 0.4, -0.4, 0.8, -0.8], fovK: 0.85 };
    }
    case 'trade': {
      const s = state.voyage.sightings.find((o) => o.eventId === req.eventId) ?? state.voyage.sightings.find((o) => o.kind === 'mercante');
      if (!s) return null;
      const point: V3 = { x: s.x, y: pl.y + 1.2, z: s.side * Math.max(8, s.distance) };
      return { ...base, point, dist: 0, pitch: -0.05, yaw: yawTo(eye, point), tries: [0], fovK: 0.9, fromEye: true };
    }
    case 'inventory': {
      if (inp.reward) {
        // Momento de recompensa: de frente, algo de tres cuartos, desde un pelín más abajo y con la
        // cabezota y el objeto en alto dentro del plano.
        const point: V3 = { x: pl.x, y: pl.y + 1.05, z: pl.z };
        const yaw = state.player.yaw + Math.PI + 0.26;
        return { ...base, point, dist: 2.45, pitch: 0.06, yaw, tries: [0, -0.52, 0.5, -1.0, 1.0, -1.5, 1.5], fovK: 0.86, avatar: true, strict: true };
      }
      // De frente al gatito del jugador (mira hacia su yaw), en tres cuartos hacia el panel: ENTERO
      // (de las orejas a las patas, centro a media altura del chibi) y pequeño, a la izquierda.
      const point: V3 = { x: pl.x, y: pl.y + 0.62, z: pl.z };
      const yaw = state.player.yaw + Math.PI + 0.32;
      return {
        ...base,
        point,
        dist: INVENTORY_DIST,
        pitch: -0.12,
        yaw,
        tries: [0, -0.64, 0.5, -1.1, 1.0, -1.6, 1.6, 2.2, -2.2, Math.PI],
        fovK: 0.9,
        avatar: true,
        strict: true,
        minDist: INVENTORY_MIN_DIST,
        keepSize: true,
        preferred: 7,
      };
    }
    default:
      return null;
  }
}

/**
 * ¿Tapa tu gatito (pies en `feet`) el encuadre de `c` a `p`? Sí si la cámara está casi encima de su
 * cabezota o si el gatito queda entre la cámara y el mueble, a menos de ~34° de la línea de mira.
 */
export function avatarBlocks(c: V3, p: V3, feet: V3): boolean {
  if (!Number.isFinite(c.x + c.y + c.z + p.x + p.y + p.z + feet.x + feet.y + feet.z)) return false;
  const hx = feet.x - c.x;
  const hy = feet.y + 0.7 - c.y;
  const hz = feet.z - c.z;
  const dh = Math.hypot(hx, hy, hz);
  if (Math.hypot(feet.x - c.x, feet.y + 0.85 - c.y, feet.z - c.z) < 1.2) return true;
  const tx = p.x - c.x;
  const ty = p.y - c.y;
  const tz = p.z - c.z;
  const dt = Math.hypot(tx, ty, tz);
  if (!(dt > 1e-3) || !(dh > 1e-3) || dh >= dt) return false;
  const cos = (hx * tx + hy * ty + hz * tz) / (dh * dt);
  return cos > Math.cos(0.6);
}

/** Identidad de un encuadre (cambia al pasar de un puesto o de un habitante a otro); '' sin encuadre. */
export function focusKey(shot: FocusShot | null): string {
  return shot ? `${shot.kind}:${shot.npcId ?? ''}${shot.reward ? ':premio' : ''}` : '';
}

/** Encuadre del momento de recompensa (de frente a tu gatito, centrado); null si no cabe. */
export function rewardShot(inp: Omit<FocusInput, 'req' | 'viewWidth' | 'reward'>): FocusShot | null {
  const shot = focusShot({ ...inp, req: { kind: 'inventory' }, viewWidth: 1, reward: true });
  return shot ? { ...shot, reward: true } : null;
}

/**
 * ¿Pasa la mirada de la cámara a la cara rozando el tablero de una mesa o encimera? Ahí hay tazas,
 * jarras y platos que taparían la cara (el tablero no estorba a la cámara: es más bajo que ella).
 */
export function tabletopBetween(layout: ShipLayout, cam: V3, face: V3): boolean {
  for (const p of layout.props) {
    const c = p.collider;
    if (!c || !(p.height > 0.5 && p.height <= 1.2)) continue;
    const top = c.minY + p.height;
    if (Math.abs(top - face.y) > 1.2) continue;
    // La cara se asoma por el borde de la mesa: los primeros centímetros junto a ella no cuentan.
    for (let k = 3; k <= 20; k++) {
      const t = k / 20;
      const x = face.x + (cam.x - face.x) * t;
      const z = face.z + (cam.z - face.z) * t;
      if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
      if (face.y + (cam.y - face.y) * t < top + TABLETOP_CLEAR * Math.min(1, t * 2.2)) return true;
    }
  }
  return false;
}

/**
 * ¿Está la cámara pegada a un mueble bajo (fogón, mesa, banco…) y por debajo de su tablero? Esos
 * muebles no paran el brazo de la cámara (en tercera persona se ve por encima), pero a la altura
 * de un gatito la pantalla se llenaría con el costado del fogón.
 */
export function besideLowProp(layout: ShipLayout, cam: V3): boolean {
  for (const p of layout.props) {
    const c = p.collider;
    if (!c || !(p.height > 0.5 && p.height <= 1.2)) continue;
    if (cam.y < c.minY - 0.3 || cam.y > c.minY + p.height + LOW_OVER) continue;
    if (cam.x > c.minX - LOW_CLEAR && cam.x < c.maxX + LOW_CLEAR && cam.z > c.minZ - LOW_CLEAR && cam.z < c.maxZ + LOW_CLEAR) return true;
  }
  return false;
}

/**
 * Encuadre de un panel: pose de cámara que deja el objeto en el 40 % izquierdo de la pantalla sin
 * atravesar paredes ni techos. Null si el panel no tiene foco (o, en el inventario, si no cabe).
 */
export function focusShot(inp: FocusInput): FocusShot | null {
  const f = framingFor(inp);
  if (!f) return null;
  const fov = Math.max(36, Math.min(inp.fov, inp.fov * f.fovK));
  const sx = inp.reward || (inp.viewWidth > 0 && inp.viewWidth < FOCUS_NARROW_PX) ? 0.5 : FOCUS_SCREEN_X;
  const P = f.point;
  const low = inp.req!.kind === 'npc' && sx === 0.5;
  const lookFrom = (c: V3, fv = fov): CamPose => {
    const yaw = yawTo(c, P);
    const hd = Math.hypot(P.x - c.x, P.z - c.z);
    // Con el diálogo centrado abajo se mira algo más bajo: el gatito sube en pantalla.
    const drop = low ? Math.atan((1 - 2 * TALK_SCREEN_Y_NARROW) * Math.tan((fv * Math.PI) / 360)) : 0;
    const pitch = Math.atan2(P.y - c.y, Math.max(1e-3, hd)) - drop;
    return { x: c.x, y: c.y, z: c.z, yaw: wrap(yaw - screenOffsetYaw(fv, inp.aspect, sx)), pitch, fov: fv };
  };
  const furniture = inp.req!.kind === 'station' || inp.req!.kind === 'helm';
  const shot = (pose: CamPose, fallback: boolean): FocusShot => {
    const out: FocusShot = { kind: inp.req!.kind, target: { ...P }, pose, avatar: f.avatar, npcId: f.npcId, fallback };
    // Estación o timón: si tu gatito tapa el mueble, se oculta durante el encuadre.
    if (furniture && avatarBlocks(pose, P, inp.state.player.pos)) out.hideAvatar = true;
    return out;
  };
  const eyePt: V3 = { x: inp.eye.x, y: inp.eye.y, z: inp.eye.z };
  if (f.fromEye) return shot(lookFrom(eyePt), false);
  const boxes = inp.obstacles && inp.obstacles.length ? [...cameraBoxes(inp.layout), ...inp.obstacles] : cameraBoxes(inp.layout);
  const feetY = inp.state.player.pos.y;
  const minD = Math.max(FOCUS_MIN_DIST, f.strict ? f.minDist ?? 1.2 : 0);
  // Charla e inventario: mejor un ángulo que no pegue la cámara al costado de un mueble bajo.
  const roomy = !furniture && inp.req!.kind !== 'crate';
  const place = (pitch: number): { c: V3; d: number; tight: boolean } | null => {
    let found: { c: V3; d: number; tight: boolean } | null = null;
    let squeezed: { c: V3; d: number; tight: boolean } | null = null;
    for (let i = 0; i < f.tries.length; i++) {
      // Ya hay un encuadre de frente o de perfil que cabe: no se gira hasta la espalda del gatito.
      if (f.preferred !== undefined && i >= f.preferred && found && found.d >= minD) break;
      const dir = lookDir(f.yaw + (f.tries[i] ?? 0), pitch);
      const want: V3 = { x: P.x - dir.x * f.dist, y: P.y - dir.y * f.dist, z: P.z - dir.z * f.dist };
      const t = sweep(P, want, boxes, CAMERA_RADIUS);
      let d = f.dist * t;
      if (t < 1) d = Math.max(0, d - 0.06);
      const c: V3 = { x: P.x - dir.x * d, y: P.y - dir.y * d, z: P.z - dir.z * d };
      // Techo de la habitación o bodega y suelo del nivel.
      const lim = verticalLimits(inp.layout, { x: c.x, y: feetY, z: c.z });
      if (c.y > lim.ceil - 0.05) c.y = lim.ceil - 0.05;
      if (c.y < lim.floor) c.y = lim.floor;
      if (roomy && besideLowProp(inp.layout, c)) {
        if (!squeezed || d > squeezed.d + 0.05) squeezed = { c, d, tight: true };
        continue;
      }
      if (!found || d > found.d + 0.05) found = { c, d, tight: false };
      if (d >= f.dist * 0.92) break;
    }
    return found && (found.d >= minD || !squeezed) ? found : squeezed ?? found;
  };
  let best = place(f.pitch);
  // Charla con una mesa en medio: la cámara sube y mira por encima, para que una taza no tape la cara.
  // Lo mismo si no hay ángulo sin un mueble bajo pegado al objetivo.
  if (f.npcId && best && best.d >= minD && (best.tight || tabletopBetween(inp.layout, best.c, { x: P.x, y: P.y + TALK_FACE_UP, z: P.z }))) {
    const over = place(TALK_PITCH_OVER);
    if (over && over.d >= minD && (!over.tight || best.tight)) best = over;
  }
  if (best && best.d >= minD) {
    // Camarote estrecho: la cámara se quedó más cerca de lo ideal; se abre el FOV en proporción para
    // que el gatito conserve su tamaño en pantalla (entero, sin comerse la izquierda).
    let fv = fov;
    if (f.keepSize && best.d < f.dist) {
      const half = Math.atan((Math.tan((fov * Math.PI) / 360) * f.dist) / Math.max(0.1, best.d));
      const narrow = (inp.viewWidth > 0 && inp.viewWidth < FOCUS_NARROW_PX) || (inp.aspect > 0 && inp.aspect < 1.2);
      fv = Math.min(Math.max(fov, narrow ? FOCUS_MAX_FOV_NARROW : FOCUS_MAX_FOV), (half * 360) / Math.PI);
    }
    return shot(lookFrom(best.c, fv), false);
  }
  if (f.strict) return null;
  // Sin sitio para el encuadre: el ángulo del jugador, girado para dejar el objeto a la izquierda.
  return shot(lookFrom(eyePt), true);
}

/** Curva suave de ida y vuelta (ease-in-out). */
export function easeInOut(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Mezcla dos poses (yaw por el camino corto). */
export function mixPose(a: CamPose, b: CamPose, k: number): CamPose {
  const t = Number.isFinite(k) ? Math.max(0, Math.min(1, k)) : 0;
  if (t >= 1) return { ...b };
  if (t <= 0) return { ...a };
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    yaw: a.yaw + wrap(b.yaw - a.yaw) * t,
    pitch: a.pitch + (b.pitch - a.pitch) * t,
    fov: a.fov + (b.fov - a.fov) * t,
  };
}

/**
 * Conductor del foco: lleva la mezcla 0..1 (ida al abrir, vuelta al cerrar) con el tiempo que se le
 * da (reloj inyectado: `update(dt, …)`) y recuerda el último encuadre para volver desde él.
 */
export class FocusDriver {
  /** Progreso lineal 0..1 (0 = vista del jugador, 1 = encuadre). */
  t = 0;
  /** Último encuadre (se conserva durante la vuelta). */
  shot: FocusShot | null = null;
  /** Segundos con el encuadre actual (gestos: saludar al abrir). */
  age = 0;
  private lastKey = '';
  /** Pose de partida al pasar de un encuadre a otro (timón → comercio, un habitante → otro). */
  private from: CamPose | null = null;
  /** Última pose calculada (para enlazar encuadres sin saltos). */
  private last: CamPose | null = null;

  /** Mezcla con curva (0..1). */
  get blend(): number {
    return easeInOut(this.t);
  }

  /** ¿Se está mostrando (o volviendo de) un encuadre? */
  get active(): boolean {
    return this.t > 0 && this.shot !== null;
  }

  /**
   * Avanza `dt` segundos hacia el encuadre (`shot`) o, sin él, de vuelta a la vista del jugador.
   * `motion` = ajuste `cameraMotion` (0 = corte sin deslizamiento).
   */
  update(dt: number, shot: FocusShot | null, motion = 1, time = FOCUS_TIME): void {
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    const key = focusKey(shot);
    if (shot) {
      if (key !== this.lastKey) {
        this.age = 0;
        // Cambio de encuadre con otro puesto: se desliza desde donde está la cámara, sin corte.
        if (this.lastKey && this.t > 0 && this.last) {
          this.from = { ...this.last };
          this.t = 0;
        }
      }
      this.age += step;
      this.shot = shot;
    } else this.from = null;
    this.lastKey = key;
    const cut = !(motion > 0.001);
    const goal = shot ? 1 : 0;
    const span = Number.isFinite(time) && time > 0.05 ? time : FOCUS_TIME;
    if (cut) this.t = goal;
    else if (this.t < goal) this.t = Math.min(goal, this.t + step / span);
    else if (this.t > goal) this.t = Math.max(goal, this.t - step / span);
    if (this.t <= 0 && !shot) {
      this.shot = null;
      this.age = 0;
    }
    if (this.t >= 1) this.from = null;
  }

  /** Pose de cámara de este frame a partir de la del jugador. */
  pose(player: CamPose): CamPose {
    const out = !this.shot || (this.t <= 0 && !this.from) ? player : mixPose(this.from ?? player, this.shot.pose, this.blend);
    this.last = out;
    return out;
  }

  reset(): void {
    this.t = 0;
    this.shot = null;
    this.age = 0;
    this.lastKey = '';
    this.from = null;
    this.last = null;
  }
}
