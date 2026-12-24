/**
 * [AGENTE game-player] CONTROL DEL PERSONAJE.
 *
 * - Movimiento con aceleración y frenado suaves (caminar 3,4 m/s, correr con Mayús 5,6 m/s),
 *   salto con margen de pulsación, física del barco (`sim.collision.move`: paredes, muebles,
 *   escalones y rampas de escalera) y corrección de la velocidad al chocar (deslizamiento).
 * - Ratón con la sensibilidad y la inversión de los ajustes; FOV de los ajustes con un leve
 *   ensanchamiento al correr. Los deltas de los primeros frames tras recuperar el control (cerrar
 *   un panel o el menú) o capturar el puntero se descartan: al capturarlo, el navegador puede
 *   mandar un salto igual a la posición del cursor y la vista acabaría mirando al cielo.
 * - Mirada libre (sin captura del ratón, p. ej. en un iframe sin permiso): la vista gira sola con
 *   el cursor en la franja del borde y con ← → (que entonces no desplazan), para poder dar la vuelta.
 * - Choque con los habitantes visibles (círculo contra círculo, radios 0,32 + 0,3 m) y la cámara
 *   en tercera persona tampoco se mete en ellos. Si uno tapa un paso estrecho y el jugador lleva
 *   2,5 s empujando sin avanzar, se le deja pasar (nunca se queda encerrado).
 * - Cámara hija de `shipRoot` (se mece con el barco). Primera persona con cabeceo al andar
 *   sincronizado con los pasos (sonido 'paso' en cada pisada) y golpe al aterrizar. Tercera
 *   persona (V): brazo detrás del hombro con colisión contra paredes y techos, transición suave.
 * - Durmiendo: cámara tumbada en la cama (o en el suelo si se desmaya); E o Espacio despiertan.
 * - Red de seguridad: fuera del casco o por debajo de y = -3 reaparece en `safeSpawn()`.
 *
 * Escribe `player.pos/yaw/pitch` (única excepción a "el estado solo cambia por comandos").
 */
import * as THREE from 'three';
import { ITEMS, type ToolKind } from '../data/items';
import type { PlayerAvatar } from '../render/PlayerAvatar';
import { bedPose } from '../render/ship/furniture';
import { EYE_HEIGHT, forwardOf, type Body } from '../sim/physics';
import { cellAtPoint, type AABB } from '../sim/ship';
import type { ItemId, Vec3 } from '../sim/types';
import type { GameContext } from './context';
import { boxAt, damp, lookDir, wrapAngle, type V3 } from './tools/aim';
import { approachVelocity, NPC_RADIUS, NpcCollider, steerAround, stepAssist, type Obstacle } from './tools/locomotion';
import { ARM_INDOOR, ARM_LENGTH, armPosition, boomFor, computeArm, FISH_PITCH_MIN, preferredShoulder, shoulderRoom, thirdPitch, THIRD_PITCH_MAX, THIRD_PITCH_MIN, toolArm, verticalLimits } from './tools/cameraRig';
import { LEAN_TILT, leanAmount, leanArm, leanOffset } from './tools/lean';
import { cameraBoxes, canHookFrom, railFacing } from './tools/targets';
import { FocusDriver, focusKey, focusShot, rewardShot, type CamPose, type FocusShot } from './tools/focus';
import { REWARD_SWOOP, REWARD_TIME, RewardDirector, RewardWatch, trophyModel } from './tools/reward';

/** Velocidades (m/s). */
export const WALK_SPEED = 3.4;
export const RUN_SPEED = 5.6;
/** Aceleración y frenado en el suelo y control en el aire (m/s²). */
const ACCEL_GROUND = 26;
const DECEL_GROUND = 32;
const ACCEL_AIR = 6;
/** Margen para pulsar salto antes de tocar el suelo (s). */
const JUMP_BUFFER = 0.14;
/** Margen para saltar tras salir de un borde sin saltar (s): perdona pulsar un pelín tarde. */
export const COYOTE_TIME = 0.1;

/**
 * ¿Salta este frame? 'ground' pisando suelo; 'late' en el margen «coyote» (acaba de dejar el
 * suelo sin saltar y aún no sube); null si no. `buffer` > 0 = se pulsó Espacio hace poco.
 */
export function jumpDecision(onGround: boolean, coyote: number, vy: number, buffer: number): 'ground' | 'late' | null {
  if (!(buffer > 0)) return null;
  if (onGround) return 'ground';
  return coyote > 0 && vy <= 0 ? 'late' : null;
}

/** Muelle del aterrizaje: rigidez, amortiguación (ζ ≈ 0,45: un rebote corto) e impulso por golpe. */
const LAND_K = 240;
const LAND_C = 14;
const LAND_IMPULSE = 11;
/** Golpe del despegue al saltar (anticipación: un cuarto de un aterrizaje fuerte). */
const JUMP_SQUASH = 0.22;
/** Sacudida de cámara: giro máximo (rad) con trauma 1 y cuánto trauma se apaga por segundo. */
export const SHAKE_MAX = { x: 0.02, y: 0.014, z: 0.022 };
const SHAKE_DECAY = 2.4;
const ZERO_SHAKE = { x: 0, y: 0, z: 0 };
/** Largo de zancada (m por paso) caminando y corriendo. */
const STRIDE_WALK = 0.81;
const STRIDE_RUN = 1.02;
/** Límite de cabeceo de la vista en primera persona (rad). */
const PITCH_LIMIT = 1.45;
/** Altura por debajo de la cual se considera que el jugador cayó al mar (m). */
const FALL_LIMIT_Y = -3;
/** Frames y tiempo mínimo (s) de ratón descartados al recuperar el control o capturar el puntero. */
export const LOOK_GRACE_FRAMES = 2;
export const LOOK_GRACE_TIME = 0.15;
/**
 * Un delta de ratón mayor que esto en un solo frame (px) es un salto espurio del navegador (con la
 * sensibilidad por defecto son 4,4 rad: más de media vuelta en un frame).
 */
export const MAX_LOOK_DELTA = 2000;

/**
 * Mirada libre (sin captura del ratón): el giro con el cursor está limitado al ancho de la página
 * (unos 100° en un iframe de 800 px). Para dar la vuelta, la vista gira sola mientras el cursor
 * está en la franja del borde (EDGE_BAND del lado, al menos EDGE_BAND_MIN px), más deprisa cuanto
 * más cerca del borde, y con ← → (que en mirada libre giran en vez de desplazar).
 */
export const EDGE_BAND = 0.08;
export const EDGE_BAND_MIN = 28;
/** Giro máximo por el borde (rad/s): media vuelta en ~1,3 s. */
export const EDGE_YAW_SPEED = 2.4;
export const EDGE_PITCH_SPEED = 1.3;
/** Giro con ← → en mirada libre (rad/s). */
export const KEY_YAW_SPEED = 2.2;

/**
 * Cuánto empuja el borde en un eje: −1 pegado al borde inicial (izquierda/arriba), +1 pegado al
 * final (derecha/abajo), 0 fuera de la franja. Lineal dentro de la franja.
 */
export function edgeFactor(pos: number, size: number, band = EDGE_BAND, minBand = EDGE_BAND_MIN): number {
  if (!(size > 0) || !Number.isFinite(pos)) return 0;
  const b = Math.min(size / 4, Math.max(minBand, band * size));
  if (pos < b) return -Math.min(1, 1 - pos / b);
  if (pos > size - b) return Math.min(1, 1 - (size - pos) / b);
  return 0;
}

const _v = new THREE.Vector3();

/**
 * Cámara cerca de la cabezota de tu gatito (m, desde el centro de la cabeza): entero a partir de
 * AVATAR_FADE_FAR; entre medias se desvanece con un tramado suave (PlayerAvatar.DitherFade); a
 * AVATAR_FADE_NEAR o menos, invisible (y oculto). Con el brazo de menos de ~1,2 m (pared a la espalda
 * en la cocina o el camarote) la boina ya no tapa la esquina de la pantalla.
 */
export const AVATAR_FADE_NEAR = 1.1;
export const AVATAR_FADE_FAR = 2.0;
/** Altura del centro de la cabeza del gatito chibi sobre los pies (m). */
export const AVATAR_HEAD_Y = 0.85;

/** Fundido de tu gatito (0 entero .. 1 invisible) con la cámara a `headDist` m de su cabezota. */
export function avatarFadeFor(headDist: number): number {
  if (!Number.isFinite(headDist)) return 0;
  const t = Math.max(0, Math.min(1, (AVATAR_FADE_FAR - headDist) / (AVATAR_FADE_FAR - AVATAR_FADE_NEAR)));
  return t * t * (3 - 2 * t);
}

/**
 * Fundido siguiente: sube al momento (tu gatito nunca tapa la vista, ni cuando la cámara choca de
 * golpe con una pared) y baja suave (vuelve a verse en ~0,3 s, sin parpadeos en el límite).
 */
export function nextAvatarFade(current: number, target: number, dt: number): number {
  const t = Number.isFinite(target) ? Math.max(0, Math.min(1, target)) : 0;
  const c = Number.isFinite(current) ? current : 0;
  if (t >= c) return t;
  const v = c + (t - c) * damp(8, dt);
  // Por debajo de medio escalón del tramado (16 niveles) ya no se nota: entero.
  return v - t < 0.03 ? t : v;
}
/** Lo que el brazo de cámara puede ir por delante del hueco libre mientras se acerca (m; < CAMERA_RADIUS). */
const ARM_SLACK = 0.1;

/** Segundos tras despertar sin avisos desactivados en el HUD. */
export const WAKE_QUIET = 4;

/** Teclas que, pulsadas (o de movimiento, mantenidas), cortan un momento de recompensa. */
const REWARD_CUT_PRESS = ['Mouse0', 'Mouse2', 'KeyE', 'KeyF', 'KeyQ', 'KeyR', 'KeyG', 'KeyB', 'KeyV', 'Space', 'Tab', 'KeyI', 'KeyC', 'KeyJ', 'Escape', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8'];
const REWARD_CUT_HOLD = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/** ¿El jugador quiere seguir jugando? (anda o pulsa una acción): el momento de recompensa se corta. */
export function rewardInterrupted(input: { pressed(code: string): boolean; down(code: string): boolean }): boolean {
  return REWARD_CUT_PRESS.some((c) => input.pressed(c)) || REWARD_CUT_HOLD.some((c) => input.down(c));
}
/**
 * Segundos jugando en tercera persona (la vista de serie) antes del consejo de la tecla V, que
 * cambia a la vista de ojos. Si el jugador ya ha usado la V, no sale.
 */
export const V_TIP_AFTER = 90;
/** Texto del consejo de la V (corto: tecla + verbo). */
export const V_TIP_TEXT = 'V para mirar con sus ojos';
const V_TIP_KEY = 'cf-consejo-v3';

/**
 * Yaw para mirar hacia la puerta más cercana de la sala en la que se está (mismo nivel, a menos de
 * 9 m); null si no hay ninguna (cubierta abierta).
 */
export function doorFacingYaw(layout: { doors: readonly { level: number; x: number; y: number; z: number }[] }, pos: { x: number; y: number; z: number }): number | null {
  let best: { x: number; z: number } | null = null;
  let bd = 9;
  for (const d of layout.doors) {
    if (Math.abs(d.y - pos.y) > 1.2) continue;
    const dist = Math.hypot(d.x - pos.x, d.z - pos.z);
    if (dist < bd && dist > 0.3) {
      bd = dist;
      best = d;
    }
  }
  if (!best) return null;
  return Math.atan2(-(best.x - pos.x), -(best.z - pos.z));
}

/** ¿Es el delta de ratón un múltiplo (1–4) de menos la posición del cursor (salto del navegador)? */
export function cursorSpike(dx: number, dy: number, cx: number, cy: number): boolean {
  if (!(Math.abs(cx) + Math.abs(cy) > 2)) return false;
  const k = Math.round(Math.abs(cx) >= Math.abs(cy) ? -dx / cx : -dy / cy);
  return k >= 1 && k <= 4 && Math.abs(dx + k * cx) < 0.5 && Math.abs(dy + k * cy) < 0.5;
}

export class PlayerController {
  readonly camera: THREE.PerspectiveCamera;
  private body: Body | null = null;
  perspective: 'first' | 'third' = 'first';

  /** Velocidad horizontal deseada/actual (m/s, coordenadas del barco). */
  private vel = { x: 0, z: 0 };
  /** Última posición escrita en el estado (para detectar teletransportes externos). */
  private written: Vec3 | null = null;
  private jumpBuffer = 0;
  /** Tiempo que queda del margen de salto tras dejar de pisar suelo (ver COYOTE_TIME). */
  private coyote = 0;
  private wasOnGround = true;
  private fallSpeed = 0;
  private stepIndex = 0;
  private fovCur = 0;
  /** Largo actual del brazo de cámara (transición 1ª ↔ 3ª persona y colisiones). */
  private arm = 0;
  private armFree = 0;
  private avatarYaw = 0;
  private wakeHintAt = -Infinity;
  private time = 0;
  private landVel = 0;
  /** Velocidad del muelle del aterrizaje (rebote cartoon: baja, sube un pelín y se asienta). */
  private landSpring = 0;
  /** Sacudida de cámara 0..1 («trauma»): la suben los impactos y se apaga sola. */
  private trauma = 0;
  private shakeT = 0;
  /** Orientación del cuerpo tumbado en el suelo durante un desmayo (null = sin calcular). */
  private floorYaw: number | null = null;
  /** Frames de ratón que quedan por descartar (ver LOOK_GRACE_FRAMES). */
  private lookGrace = 0;
  private lookGraceT = 0;
  private freeCursor: { x: number; y: number } | null = null;
  private hadControl = false;
  private wasLocked = false;
  /**
   * El giro por el borde (mirada libre) solo se arma cuando el cursor pasa por la zona central con
   * control: así cerrar un panel con un clic en una esquina no pone la vista a girar sola.
   */
  private edgeArmed = false;
  /** El último `lookDelta` cayó en el margen de gracia (se descartó el ratón). */
  private lookGraced = false;
  /** Empuje del borde aplicado este frame (−1..1 por eje; 0 sin giro). Lo dibuja Game. */
  readonly edgeTurn = { x: 0, y: 0 };
  /** Cuerpos de los habitantes de este frame (reutilizado). */
  private readonly obstacles: Obstacle[] = [];
  /** Choque con los habitantes (con salida de emergencia si uno tapa un paso estrecho). */
  private readonly npcCollider = new NpcCollider();
  /**
   * Foco de cámara de los paneles ligados al mundo (estación, timón, habitante, comercio, caja e
   * inventario): ver tools/focus.ts. Se aplica después de colocar la cámara del jugador.
   */
  readonly focus = new FocusDriver();
  /** Sin balanceo de cámara: encuadre que se ve (clave) y si se espera al parpadeo para cortar. */
  private cutKey = '';
  private cutPending = false;
  /** Cuánto se asoma a la borda (0..1, suavizado) con la caña o el gancho: ver tools/lean.ts. */
  leanK = 0;
  /** Largo del brazo según el sitio (más corto en interiores), suavizado. */
  private armRoom = ARM_LENGTH;
  /** Fundido de tu gatito (0..1): cámara pegada a la cabezota o encuadre de una estación. */
  private avatarFade = 0;
  /** Hombro de la cámara en tercera persona, suavizado (1 derecho, −1 izquierdo). */
  private shoulderSide = 1;
  /** Hombro impuesto un rato (s que quedan) porque el otro lado estaba encajonado. */
  private shoulderHold = 0;
  private shoulderForced: 1 | -1 = 1;
  /** Subida del brazo de cámara por falta de sitio detrás (0..1, suavizada; ver cameraRig.boomFor). */
  private boom = 0;
  /** Gancho o caña en la mano (0..1, suavizado): hombro más abierto y cámara más alta (cameraRig.toolArm). */
  aimK = 0;
  /** Cuánto encuadre de pesca lleva la cámara de tercera persona (0..1: caña asomada a la borda). */
  fishK = 0;
  /** Cuánto tope de picado lleva (0..1: caña o gancho asomados a la borda; ver cameraRig.thirdPitch). */
  pitchCapK = 0;
  /** Momentos de recompensa (tools/reward.ts): cola, reloj y escucha del bus. */
  readonly rewards = new RewardDirector();
  private readonly rewardWatch: RewardWatch;
  /** El foco actual (o su vuelta) es de un momento de recompensa: desliza con REWARD_SWOOP. */
  private rewardFocus = false;
  /** Última fanfarria oída (s de este reloj): no se repite en el mismo momento. */
  /** Cuándo empezó el momento de recompensa en curso (s de juego). */
  private rewardAt = -1e9;
  private lastFanfare = -Infinity;
  /** Dormía el frame anterior (para notar el despertar) y cuándo se despertó (s de este reloj). */
  private wasSleeping = false;
  private wokeAt = -Infinity;
  /** Segundos jugando en tercera persona (para el consejo de la tecla V, una sola vez). */
  private viewTipTime = 0;
  private vTipDone = false;

  /** Fase de los pasos (π por pisada) para el cabeceo y el modelo en mano. */
  bobPhase = 0;
  /** Intensidad del balanceo 0..~1,4 (0 parado o en el aire). */
  bobAmount = 0;
  /** 0..1 golpe de aterrizaje (se amortigua solo). */
  landKick = 0;
  /** Velocidad horizontal real (m/s). */
  speed = 0;
  running = false;
  onGround = true;

  constructor(
    private readonly ctx: GameContext,
    private readonly avatar: PlayerAvatar,
  ) {
    this.camera = new THREE.PerspectiveCamera(ctx.settings.fov, 16 / 9, 0.05, 3000);
    this.camera.name = 'camara-jugador';
    this.camera.rotation.order = 'YXZ';
    this.fovCur = ctx.settings.fov;
    this.perspective = ctx.settings.perspective;
    this.rewardWatch = new RewardWatch(ctx, this.rewards);
    const bus = ctx.bus as { on?: (t: 'sfx', fn: (p: { name: string }) => void) => unknown } | undefined;
    if (bus && typeof bus.on === 'function')
      bus.on('sfx', (e) => {
        if (e?.name === 'fanfarria' || e?.name === 'logo_fanfarria') this.lastFanfare = this.time;
      });
  }

  /** Recién despierto (unos segundos): el HUD no insiste con avisos desactivados («E Dormir»). */
  get justWoke(): boolean {
    return this.time - this.wokeAt < WAKE_QUIET;
  }

  /** De pie mirando a la puerta más cercana de la sala (o como estaba si no hay ninguna). */
  private onWake(): void {
    const st = this.ctx.sim.state.player;
    this.wokeAt = this.time;
    const yaw = doorFacingYaw(this.ctx.sim.layout, st.pos);
    if (yaw !== null) st.yaw = yaw;
    st.pitch = -0.06;
    this.lookGrace = LOOK_GRACE_FRAMES;
    this.lookGraceT = LOOK_GRACE_TIME;
  }

  /**
   * Consejo de la tecla V, una sola vez (se recuerda en el navegador): tras un rato jugando en
   * tercera persona (la vista de serie), «V para mirar con sus ojos». Quien ya ha pulsado la V no
   * lo ve nunca.
   */
  private updateViewTip(dt: number, canControl: boolean): void {
    if (this.vTipDone) return;
    if (this.perspective !== 'third' || !canControl) return;
    this.viewTipTime += dt;
    if (this.viewTipTime < V_TIP_AFTER) return;
    this.vTipDone = true;
    try {
      if (typeof localStorage !== 'undefined') {
        if (localStorage.getItem(V_TIP_KEY)) return;
        localStorage.setItem(V_TIP_KEY, '1');
      }
    } catch {
      /* sin almacenamiento: se enseña igual */
    }
    this.ctx.ui?.toast?.(V_TIP_TEXT, 'info');
  }

  /** ¿Hay un momento de recompensa en pantalla? (sin control mientras dura). */
  get rewardActive(): boolean {
    return this.rewards.active;
  }

  /**
   * Momentos de recompensa: mira si hay algo nuevo que celebrar, y empieza o termina el momento
   * cuando toca (solo jugando, sin panel, menú, transición ni sueño). Nunca roba el control: andar
   * o cualquier acción lo corta al momento y la tecla hace lo suyo (el clic solo lo cierra).
   */
  private updateRewards(dt: number): void {
    const ctx = this.ctx;
    const st = ctx.sim.state.player;
    this.rewardWatch.update();
    const ui = ctx.ui as (GameContext['ui'] & { menuOpen?: boolean; transitioning?: boolean; introPlaying?: boolean }) | undefined;
    // Para seguir basta con estar jugando sin panel ni menú (el parpadeo del corte con cameraMotion 0
    // es una transición y no debe cortarlo); para empezar, además, sin transición en curso.
    const keep = ctx.mode === 'play' && !ctx.paused && st.alive && !st.sleeping && !ui?.panelOpen && !ui?.menuOpen && !ui?.introPlaying;
    // Mientras anda o pulsa algo, el momento espera a que se pare (y si ya estaba, se corta).
    const acting = !!ctx.input.enabled && rewardInterrupted(ctx.input);
    const free = keep && !ui?.transitioning && !acting;
    if (this.rewards.active && acting) {
      // El clic que lo cierra no lanza además la caña o el gancho; las teclas sí hacen lo suyo.
      if (ctx.input.pressed('Mouse0')) ctx.input.consume('Mouse0');
      this.rewards.cut();
    }
    const ev = this.rewards.update(dt, free, keep);
    // Partida nueva o cargada a mitad de un momento (el director se vacía sin 'end'): el gatito
    // deja el trofeo igualmente.
    if (!this.rewards.active && ev !== 'end' && this.avatar.celebrating) {
      this.avatar.celebrate(false);
      ctx.npcView?.setQuiet?.(false);
    }
    if (ev === 'start') this.startReward();
    else if (ev === 'end') {
      this.avatar.celebrate(false);
      ctx.npcView?.setQuiet?.(false);
      // Si se ha saltado antes de tiempo, los avisos retenidos salen ya.
      if (this.time - this.rewardAt < REWARD_TIME - 0.15) (ctx.ui as { holdToasts?: (s: number) => void } | undefined)?.holdToasts?.(0);
    }
  }

  private startReward(): void {
    const ctx = this.ctx;
    const m = this.rewards.current;
    if (!m) return;
    let obj: THREE.Object3D | null = null;
    try {
      obj = trophyModel(m);
    } catch {
      obj = null;
    }
    this.avatar.celebrate(true, obj);
    ctx.npcView?.setQuiet?.(true);
    this.rewardAt = this.time;
    this.vel.x = 0;
    this.vel.z = 0;
    // Fanfarria corta (si no ha sonado ya otra en este mismo momento: tarjeta de pez rara, rango…).
    if (this.time - this.lastFanfare > 1.2) ctx.bus?.emit?.('sfx', { name: 'fanfarria' });
    // El carril de avisos se queda quieto mientras dura (si la interfaz sabe hacerlo).
    (ctx.ui as { holdToasts?: (s: number) => void } | undefined)?.holdToasts?.(REWARD_TIME);
    // Chispas doradas alrededor del gatito.
    const fx = (ctx.interaction as Partial<GameContext['interaction']> | undefined)?.fx;
    const p = ctx.sim.state.player.pos;
    if (fx?.particles && ctx.renderer?.shipRoot) {
      const at = ctx.renderer.shipRoot.localToWorld(new THREE.Vector3(p.x, p.y + 1.55, p.z));
      fx.particles.burst(at, { count: 30, color: '#ffc928', color2: '#ffffff', speed: 1.8, up: 2.2, life: 0.85, size: 0.035, gravity: 2.5 });
    }
  }

  /**
   * Sacudida breve de cámara por un impacto (martillazo, garfio que engancha, picada, caída
   * fuerte): 0..1, se suman y saturan en 1. Se nota sin marear: como mucho ~1° y se apaga en
   * medio segundo; el ajuste `cameraMotion` la escala (0 = sin sacudidas ni balanceo).
   */
  shake(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Gesto de la burbuja de pensamiento en primera persona (thought.ts): la cámara lo insinúa. */
  private gest: { kind: string; t: number } | null = null;

  /**
   * Primera persona: la cámara hace el gesto del gatito muy flojito (un «no» de ~2°, un ladeo al
   * encogerse de hombros, un cabeceo al jadear o al mirarse la tripa). Escala con `cameraMotion`.
   */
  gestureNo(kind: string): void {
    this.gest = { kind, t: 0 };
  }

  /** Giro (rad) del gesto en curso, o null. */
  private gestureAngles(): { x: number; y: number; z: number } | null {
    const g = this.gest;
    if (!g) return null;
    const dur = g.kind === 'pant' ? 1.2 : g.kind === 'no' ? 0.6 : 0.55;
    if (g.t >= dur) {
      this.gest = null;
      return null;
    }
    const m = Math.max(0, Math.min(1, this.ctx.settings.cameraMotion ?? 1));
    const u = g.t / dur;
    const bell = Math.sin(u * Math.PI);
    if (g.kind === 'no') return { x: 0, y: 0.035 * m * Math.sin(u * Math.PI * 4) * (1 - u), z: 0 };
    if (g.kind === 'shrug') return { x: -0.012 * m * bell, y: 0, z: 0.03 * m * bell };
    if (g.kind === 'pant') return { x: 0.02 * m * Math.abs(Math.sin(u * Math.PI * 4)) * (1 - u * 0.5), y: 0, z: 0 };
    return { x: 0.03 * m * bell, y: 0, z: 0 };
  }

  /** Sacudida actual 0..1 (pruebas). */
  get shakeLevel(): number {
    return this.trauma;
  }

  /** Reinicia el cuerpo físico desde el estado (nueva partida / carga / teletransporte). */
  reset(): void {
    const p = this.ctx.sim.state.player.pos;
    this.body = { pos: { ...p }, vy: 0, onGround: true };
    this.vel.x = 0;
    this.vel.z = 0;
    this.jumpBuffer = 0;
    this.coyote = 0;
    this.fallSpeed = 0;
    this.wasOnGround = true;
    this.landKick = 0;
    this.landVel = 0;
    this.landSpring = 0;
    this.trauma = 0;
    this.bobAmount = 0;
    this.speed = 0;
    this.written = { ...p };
    this.avatarYaw = this.ctx.sim.state.player.yaw;
    this.npcCollider.reset();
  }

  togglePerspective(): void {
    this.perspective = this.perspective === 'first' ? 'third' : 'first';
    // Ya sabe usar la V: el consejo sobra (también en las partidas siguientes).
    if (!this.vTipDone) {
      this.vTipDone = true;
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(V_TIP_KEY, '1');
      } catch {
        /* sin almacenamiento */
      }
    }
    // Se recuerda como preferencia del jugador.
    if (this.ctx.settings.perspective !== this.perspective) {
      this.ctx.settings.perspective = this.perspective;
      this.ctx.saveSettings();
    }
  }

  /** 0 = primera persona pura, 1 = tercera persona con el brazo completo. */
  get thirdPersonBlend(): number {
    return Math.min(1, this.arm / ARM_LENGTH);
  }

  /** ¿Se ve el mundo en primera persona ahora mismo (modelo en mano visible)? */
  get firstPersonView(): boolean {
    // Con el foco de un panel la cámara sale de los ojos: sin la zarpa ni la herramienta delante.
    return this.arm < 0.35 && this.focus.t < 0.02;
  }

  /** Ojo del personaje (coordenadas del barco, sin cabeceo). */
  eye(out: V3 = { x: 0, y: 0, z: 0 }): V3 {
    const p = this.ctx.sim.state.player.pos;
    out.x = p.x;
    out.y = p.y + EYE_HEIGHT;
    out.z = p.z;
    return out;
  }

  /** Dirección de la mirada (unitaria, coordenadas del barco). */
  lookDirection(): V3 {
    const st = this.ctx.sim.state.player;
    return lookDir(st.yaw, st.pitch);
  }

  /**
   * Mano derecha del avatar en coordenadas de MUNDO (tercera persona). Con la caña, la punta.
   * En primera persona `Interaction` usa los anclajes del modelo en mano.
   */
  handWorld(out: THREE.Vector3, anchor = 'mano'): THREE.Vector3 {
    if (anchor === 'punta') {
      const tip = this.avatar.rig.rodTip(out);
      if (tip) return tip;
    }
    const st = this.ctx.sim.state.player;
    const yaw = this.avatarYaw;
    const f = forwardOf(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    out.set(st.pos.x + rx * 0.3 + f.x * 0.32, st.pos.y + 1.12, st.pos.z + rz * 0.3 + f.z * 0.32);
    return this.ctx.renderer.shipRoot.localToWorld(out);
  }

  update(dtReal: number): void {
    const ctx = this.ctx;
    const { sim, input } = ctx;
    const st = sim.state.player;
    const dt = Math.max(0, Math.min(0.1, dtReal));
    this.time += dt;
    if (!this.body) this.reset();
    // Alguien movió al jugador desde fuera (teletransporte de depuración, carga, la simulación…).
    if (this.written && Math.hypot(st.pos.x - this.written.x, st.pos.y - this.written.y, st.pos.z - this.written.z) > 0.05) this.reset();
    const body = this.body!;
    if (this.camera.parent !== ctx.renderer.shipRoot) ctx.renderer.shipRoot.add(this.camera);
    this.updateRewards(dt);
    const canControl = input.enabled && ctx.mode === 'play' && !ctx.ui.panelOpen && st.alive && !this.rewards.active;
    // Fuera del modo de juego (construcción) la mano no se dibuja: la cámara del jugador sigue en la escena.
    if (ctx.mode !== 'play') ctx.interaction?.hideViewModel();

    // Al despertar: de pie y mirando hacia la puerta del camarote (el día empieza hacia fuera).
    const sleepingNow = !!st.sleeping;
    if (this.wasSleeping && !sleepingNow && st.alive) this.onWake();
    this.wasSleeping = sleepingNow;
    if (st.sleeping) {
      this.focus.reset();
      ctx.npcView?.setTalking?.(null);
      this.freeLookTurn(false);
      this.updateSleeping(dt, canControl);
      return;
    }
    this.floorYaw = null;

    this.updateViewTip(dt, canControl);
    // --- Mirada ---
    this.applyLook(canControl, dt);

    // --- Intención de movimiento ---
    let ix = 0;
    let iz = 0;
    if (canControl) {
      const f = forwardOf(st.yaw);
      const r = { x: -f.z, z: f.x };
      // En mirada libre ← → giran la vista (applyLook) en vez de desplazar.
      const arrowsTurn = this.freeLook();
      if (input.down('KeyW') || input.down('ArrowUp')) {
        ix += f.x;
        iz += f.z;
      }
      if (input.down('KeyS') || input.down('ArrowDown')) {
        ix -= f.x;
        iz -= f.z;
      }
      if (input.down('KeyD') || (!arrowsTurn && input.down('ArrowRight'))) {
        ix += r.x;
        iz += r.z;
      }
      if (input.down('KeyA') || (!arrowsTurn && input.down('ArrowLeft'))) {
        ix -= r.x;
        iz -= r.z;
      }
    }
    const ilen = Math.hypot(ix, iz);
    const wantsRun = canControl && (input.down('ShiftLeft') || input.down('ShiftRight'));
    this.running = wantsRun && ilen > 0;
    const target = ilen > 0 ? (this.running ? RUN_SPEED : WALK_SPEED) : 0;
    const wx = ilen > 0 ? (ix / ilen) * target : 0;
    const wz = ilen > 0 ? (iz / ilen) * target : 0;
    const accel = body.onGround ? (ilen > 0 ? ACCEL_GROUND : DECEL_GROUND) : ACCEL_AIR;
    approachVelocity(this.vel, wx, wz, accel, dt);

    // --- Salto ---
    if (canControl && input.pressed('Space')) this.jumpBuffer = JUMP_BUFFER;
    // Margen de salto («coyote»): justo después de salir de un borde o de un escalón aún se puede
    // saltar (nunca tras haber saltado, porque saltar lo agota).
    if (body.onGround) this.coyote = COYOTE_TIME;
    else this.coyote = Math.max(0, this.coyote - dt);
    const how = jumpDecision(body.onGround, this.coyote, body.vy, this.jumpBuffer);
    const jump = how !== null;
    if (jump) {
      if (how === 'late') body.onGround = true;
      this.coyote = 0;
      this.jumpBuffer = 0;
      // Impulso cartoon: la cámara se agacha un pelín al despegar (anticipación) y la zarpa se queda atrás.
      this.land(JUMP_SQUASH);
      ctx.bus.emit('sfx', { name: 'salto', x: body.pos.x, y: body.pos.y, z: body.pos.z });
    }
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

    // --- Física ---
    const bx = body.pos.x;
    const by = body.pos.y;
    const bz = body.pos.z;
    const vyBefore = body.vy;
    const wasGrounded = body.onGround;
    // Los habitantes son sólidos: se rodean al rozarlos y nunca se atraviesan ni se mete uno en ellos.
    const npcs = dt > 0 ? this.npcObstacles() : [];
    const mv = this.npcCollider.ghost ? { x: this.vel.x, z: this.vel.z } : steerAround(body.pos, this.vel.x, this.vel.z, npcs);
    if (dt > 0) sim.collision.move(body, mv.x, mv.z, dt, jump);
    if (dt > 0 && wasGrounded && !jump) stepAssist(sim.collision, body, bx, by, bz, mv.x, mv.z, dt);
    if (dt > 0) {
      const back = forwardOf(st.yaw);
      this.npcCollider.resolve(sim.collision, body, npcs, { x: -back.x, z: -back.z }, { x: bx, z: bz }, ilen > 0, dt);
    }
    let moved = 0;
    if (dt > 0) {
      const ax = (body.pos.x - bx) / dt;
      const az = (body.pos.z - bz) / dt;
      moved = Math.hypot(body.pos.x - bx, body.pos.z - bz);
      // Contra una pared la velocidad se queda en lo que realmente se avanza (desliza sin pegarse).
      if (Math.hypot(ax, az) < Math.hypot(this.vel.x, this.vel.z) - 0.05) {
        this.vel.x = ax;
        this.vel.z = az;
      }
      this.speed = Math.hypot(ax, az);
    } else this.speed = 0;
    this.onGround = body.onGround;
    if (!body.onGround) this.fallSpeed = Math.max(this.fallSpeed, -Math.min(body.vy, vyBefore));

    // --- Red de seguridad ---
    const p = body.pos;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z) || p.y < FALL_LIMIT_Y || sim.collision.surfaces(p.x, p.z).length === 0) {
      const s = sim.collision.safeSpawn();
      body.pos = { ...s };
      body.vy = 0;
      body.onGround = true;
      this.vel.x = 0;
      this.vel.z = 0;
      this.fallSpeed = 0;
      ctx.interaction.toast('Vuelves a la cubierta', 'info');
    }

    // --- Aterrizaje y pasos ---
    if (body.onGround && !this.wasOnGround) {
      const v = this.fallSpeed;
      if (v > 2.2) {
        this.landVel = Math.min(1, v / 9);
        // Rebote cartoon: el muelle recibe el golpe hacia abajo (ver más abajo).
        this.land(this.landVel);
        if (v > 6) this.shake(0.25 + 0.35 * this.landVel);
        ctx.bus.emit('sfx', { name: v > 6 ? 'aterrizar_fuerte' : 'aterrizar', x: p.x, y: p.y, z: p.z });
      }
      this.fallSpeed = 0;
    }
    this.wasOnGround = body.onGround;
    if (body.onGround && moved > 0) {
      const stride = this.running ? STRIDE_RUN : STRIDE_WALK;
      this.bobPhase += (moved / stride) * Math.PI;
      const idx = Math.floor(this.bobPhase / Math.PI);
      if (idx !== this.stepIndex) {
        this.stepIndex = idx;
        if (this.speed > 0.6) ctx.bus.emit('sfx', { name: 'paso', x: p.x, y: p.y, z: p.z });
      }
    }
    const bobTarget = body.onGround ? Math.min(1.4, this.speed / WALK_SPEED) : 0;
    this.bobAmount += (bobTarget - this.bobAmount) * damp(10, dt);
    this.tickFeel(dt);

    st.pos.x = p.x;
    st.pos.y = p.y;
    st.pos.z = p.z;
    this.written = { ...st.pos };

    this.updateCamera(dt);
    this.applyFocus(dt);
    this.updateAvatar(dt, ilen > 0);
  }

  /**
   * Foco de cámara: con un panel ligado al mundo abierto, la cámara se desliza al encuadre del
   * objeto (a la izquierda; el panel va a la derecha) y al cerrarlo vuelve a la del jugador.
   * El habitante con el que se habla mira al jugador y gesticula (NpcView.setTalking).
   */
  private applyFocus(dt: number): void {
    const ctx = this.ctx;
    const cam = this.camera;
    const st = ctx.sim.state.player;
    const req = ctx.mode === 'play' && st.alive && !st.sleeping ? (ctx.ui?.currentPanel ?? null) : null;
    const eye: CamPose = { x: cam.position.x, y: cam.position.y, z: cam.position.z, yaw: cam.rotation.y, pitch: cam.rotation.x, fov: cam.fov };
    let shot: FocusShot | null = null;
    const motion = ctx.settings.cameraMotion ?? 1;
    if (req) {
      try {
        const viewWidth = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1280;
        shot = focusShot({ req, state: ctx.sim.state, layout: ctx.sim.layout, eye, fov: ctx.settings.fov, aspect: cam.aspect || 16 / 9, viewWidth, obstacles: this.npcCameraBoxes() });
      } catch {
        shot = null;
      }
    } else if (this.rewards.active && st.alive && !st.sleeping && ctx.mode === 'play') {
      // Momento de recompensa: de frente a tu gatito con el objeto en alto. Con cameraMotion 0 no
      // hay giro: se corta tras un parpadeo (ida y vuelta), como el resto de focos.
      try {
        shot = this.focus.shot?.reward && this.focus.t > 0 ? this.focus.shot : rewardShot({ state: ctx.sim.state, layout: ctx.sim.layout, eye, fov: ctx.settings.fov, aspect: cam.aspect || 16 / 9, obstacles: this.npcCameraBoxes() });
      } catch {
        shot = null;
      }
      // Sin sitio para ponerse delante (rincón estrecho) y en primera persona no se vería al gatito:
      // queda la fanfarria y las chispas, sin dejar al jugador quieto.
      if (!shot && this.firstPersonView) this.rewards.cut();
    }
    if (shot) this.rewardFocus = !!shot.reward;
    else if (this.focus.t <= 0) this.rewardFocus = false;
    // Sin balanceo (cameraMotion = 0) el foco no se desliza: el corte se hace tras un parpadeo
    // corto (transición 'parpadeo', ~0,2 s), con la pantalla tapada. Mientras se tapa, la cámara
    // se queda como estaba.
    let hold = false;
    if (!(motion > 0.001)) {
      const key = focusKey(shot);
      if (key !== this.cutKey) {
        const ui = ctx.ui;
        if (!this.cutPending && ui && typeof ui.transition === 'function' && !ui.transitioning && st.alive && !st.sleeping && ctx.mode === 'play') {
          this.cutPending = true;
          ui.transition('parpadeo', () => {
            this.cutPending = false;
          });
        }
        if (this.cutPending) hold = true;
        else this.cutKey = key;
      }
    } else {
      this.cutKey = focusKey(shot);
      this.cutPending = false;
    }
    if (!hold) this.focus.update(dt, shot, motion, this.rewardFocus ? REWARD_SWOOP : undefined);
    const talking = req?.kind === 'npc' && this.focus.shot?.npcId ? this.focus.shot.npcId : null;
    ctx.npcView?.setTalking?.(talking, st.pos, this.focus.age);
    if (!this.focus.active) return;
    const p = this.focus.pose(eye);
    cam.position.set(p.x, p.y, p.z);
    // Lo que quede de la sacudida se apaga con el foco (encuadre quieto).
    cam.rotation.set(p.pitch, p.yaw, cam.rotation.z * (1 - this.focus.blend), 'YXZ');
    if (Math.abs(cam.fov - p.fov) > 0.01) {
      cam.fov = p.fov;
      cam.updateProjectionMatrix();
    }
  }

  /** Fundido de tu gatito ahora (0 entero .. 1 oculto; pruebas y escenas). */
  get avatarFadeLevel(): number {
    return this.avatarFade;
  }

  /** ¿Debe verse el avatar del jugador por el foco (inventario: de frente a tu gatito)? */
  get focusShowsAvatar(): boolean {
    return this.focus.active && !!this.focus.shot?.avatar && this.focus.t > 0.15;
  }

  /* ------------------------------------------------------------------ */
  /* Ratón                                                               */
  /* ------------------------------------------------------------------ */

  /**
   * Movimiento del ratón de este frame, o null si hay que descartarlo: sin control; durante
   * LOOK_GRACE_FRAMES frames y LOOK_GRACE_TIME segundos tras recuperar el control o capturar el
   * puntero; si es el salto típico del navegador al capturar (exactamente menos la posición del
   * cursor); o si es absurdo / no finito. `dt` = duración real del frame.
   */
  lookDelta(canControl: boolean, dt = 1 / 60): { dx: number; dy: number } | null {
    const input = this.ctx.input as GameContext['input'] & { locked?: boolean; mouseX?: number; mouseY?: number };
    const locked = !!input.locked;
    const mx = input.mouseX;
    const my = input.mouseY;
    // Última posición del cursor libre: con el puntero capturado, el navegador puede seguir
    // informando de ella (o de 0, 0) y mandar saltos relativos a ella.
    if (!locked && typeof mx === 'number' && typeof my === 'number' && Number.isFinite(mx) && Number.isFinite(my)) this.freeCursor = { x: mx, y: my };
    if ((canControl && !this.hadControl) || (locked && !this.wasLocked)) {
      this.lookGrace = LOOK_GRACE_FRAMES;
      this.lookGraceT = LOOK_GRACE_TIME;
    }
    this.hadControl = canControl;
    this.wasLocked = locked;
    this.lookGraced = false;
    if (!canControl) return null;
    const md = input.mouseDelta();
    this.lookGraced = this.lookGrace > 0 || this.lookGraceT > 0;
    if (this.lookGraced) {
      this.lookGrace = Math.max(0, this.lookGrace - 1);
      this.lookGraceT -= Math.max(0, Number.isFinite(dt) ? dt : 0);
      return null;
    }
    if (!Number.isFinite(md.dx) || !Number.isFinite(md.dy)) return null;
    if (Math.abs(md.dx) > MAX_LOOK_DELTA || Math.abs(md.dy) > MAX_LOOK_DELTA) return null;
    // Con el puntero capturado, Chromium a veces manda un movimiento igual a menos la posición
    // del cursor (al capturar o tras un clic; a veces dos en el mismo frame): no es un movimiento
    // real de la mano.
    if (locked) {
      if (typeof mx === 'number' && typeof my === 'number' && cursorSpike(md.dx, md.dy, mx, my)) return null;
      if (this.freeCursor && cursorSpike(md.dx, md.dy, this.freeCursor.x, this.freeCursor.y)) return null;
    }
    return md;
  }

  private applyLook(canControl: boolean, dt: number): void {
    const ctx = this.ctx;
    const st = ctx.sim.state.player;
    // Una orientación corrupta (NaN) nunca debe propagarse a la cámara ni a las herramientas.
    if (!Number.isFinite(st.yaw)) st.yaw = 0;
    if (!Number.isFinite(st.pitch)) st.pitch = 0;
    const md = this.lookDelta(canControl, dt);
    const inv = ctx.settings.invertY ? -1 : 1;
    if (md) {
      const sens = ctx.settings.sensitivity / 1000;
      st.yaw = wrapAngle(st.yaw - md.dx * sens);
      st.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, st.pitch - md.dy * sens * inv));
    }
    // Mirada libre: giro por el borde y con ← → (el ratón solo no da la vuelta completa).
    const turn = this.freeLookTurn(canControl && !this.lookGraced);
    const step = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    if (turn.yaw !== 0) st.yaw = wrapAngle(st.yaw + turn.yaw * step);
    if (turn.pitch !== 0) st.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, st.pitch + turn.pitch * inv * step));
  }

  /** ¿Mirada libre (sin captura del ratón)? */
  private freeLook(): boolean {
    return (this.ctx.input as { freeLook?: boolean }).freeLook === true;
  }

  /**
   * Velocidad de giro de la mirada libre este frame (rad/s): por el borde, si el cursor está en la
   * franja y el giro está armado, y con ← →. `active` = hay control y no se están descartando deltas.
   */
  freeLookTurn(active: boolean): { yaw: number; pitch: number } {
    const input = this.ctx.input as GameContext['input'] & { pointerInside?: boolean; viewWidth?: number; viewHeight?: number };
    this.edgeTurn.x = 0;
    this.edgeTurn.y = 0;
    if (!active || !this.freeLook()) {
      this.edgeArmed = false;
      return { yaw: 0, pitch: 0 };
    }
    let yaw = 0;
    let pitch = 0;
    if (input.down('ArrowLeft')) yaw += KEY_YAW_SPEED;
    if (input.down('ArrowRight')) yaw -= KEY_YAW_SPEED;
    const w = input.viewWidth ?? 0;
    const h = input.viewHeight ?? 0;
    if (!input.pointerInside) {
      this.edgeArmed = false;
      return { yaw, pitch };
    }
    const fx = edgeFactor(input.mouseX, w);
    const fy = edgeFactor(input.mouseY, h);
    if (fx === 0 && fy === 0) this.edgeArmed = true;
    if (!this.edgeArmed) return { yaw, pitch };
    this.edgeTurn.x = fx;
    this.edgeTurn.y = fy;
    // Derecha (fx > 0) gira como mover el ratón a la derecha (yaw baja); abajo baja la vista.
    yaw -= fx * EDGE_YAW_SPEED;
    pitch -= fy * EDGE_PITCH_SPEED;
    return { yaw, pitch };
  }

  /* ------------------------------------------------------------------ */
  /* Habitantes                                                          */
  /* ------------------------------------------------------------------ */

  /**
   * Cuerpos de los habitantes presentes y despiertos, en la posición en que se ven (sentados en
   * su silla, por ejemplo) o, si aún no se han dibujado, en la de la simulación.
   */
  private npcObstacles(): Obstacle[] {
    const out = this.obstacles;
    out.length = 0;
    const view = this.ctx.npcView as { objectOf?: (id: string) => THREE.Object3D | null } | undefined;
    for (const n of this.ctx.sim.state.npcs) {
      if (n.awayUntil !== null || n.activity === 'away' || n.activity === 'sleeping') continue;
      const obj = view?.objectOf?.(n.id) ?? null;
      if (obj && !obj.visible) continue;
      const p = obj ? obj.position : n.pos;
      out.push({ x: p.x, y: p.y, z: p.z, r: NPC_RADIUS, h: 1.8 * (n.appearance?.height ?? 1) });
    }
    return out;
  }

  /** Cajas de los habitantes cercanos para el brazo de la cámara en tercera persona. */
  private npcCameraBoxes(): AABB[] {
    const st = this.ctx.sim.state.player;
    const out: AABB[] = [];
    for (const o of this.npcObstacles()) {
      if (Math.hypot(o.x - st.pos.x, o.z - st.pos.z) > ARM_LENGTH + 1.5 || Math.abs(o.y - st.pos.y) > 1.5) continue;
      out.push(boxAt(o.x, o.y, o.z, o.r, o.r, o.h));
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Cámara                                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Sensaciones de cámara de un frame: el muelle del aterrizaje (se hunde, rebota un pelín hacia
   * arriba y se asienta en ~0,4 s) y la sacudida que se apaga sola.
   */
  tickFeel(dt: number): void {
    this.stepLandSpring(dt);
    this.landVel *= Math.exp(-dt * 9);
    this.trauma = Math.max(0, this.trauma - Math.max(0, dt) * SHAKE_DECAY);
    this.shakeT += Math.max(0, dt);
    if (this.gest) this.gest.t += Math.max(0, Math.min(0.1, dt));
  }

  /** Golpe de aterrizaje 0..1 (lo que da `fallSpeed / 9`): empuja el muelle hacia abajo. */
  land(strength: number): void {
    if (!Number.isFinite(strength) || strength <= 0) return;
    this.landSpring += LAND_IMPULSE * Math.min(1, strength);
  }

  /** Integra el muelle del aterrizaje (landKick > 0 hundido, < 0 el rebote hacia arriba). */
  private stepLandSpring(dt: number): void {
    let left = Math.min(0.1, Math.max(0, dt));
    while (left > 1e-6) {
      const h = Math.min(1 / 120, left);
      left -= h;
      this.landSpring += (-LAND_K * this.landKick - LAND_C * this.landSpring) * h;
      this.landKick += this.landSpring * h;
    }
    if (Math.abs(this.landKick) < 1e-4 && Math.abs(this.landSpring) < 1e-3) {
      this.landKick = 0;
      this.landSpring = 0;
    }
    this.landKick = Math.max(-0.4, Math.min(1, this.landKick));
  }

  /** Giro de la sacudida (rad): ruido suave con senos de frecuencias que no se repiten. */
  shakeAngles(): { x: number; y: number; z: number } {
    const k = this.trauma * this.trauma * Math.max(0, Math.min(1, this.ctx.settings.cameraMotion ?? 1));
    const g = this.gestureAngles();
    if (k <= 0) return g ?? ZERO_SHAKE;
    const t = this.shakeT;
    return {
      x: SHAKE_MAX.x * k * (Math.sin(t * 41.3) * 0.7 + Math.sin(t * 23.9 + 1.3) * 0.3) + (g?.x ?? 0),
      y: SHAKE_MAX.y * k * (Math.sin(t * 37.1 + 0.4) * 0.7 + Math.sin(t * 19.7 + 2.1) * 0.3) + (g?.y ?? 0),
      z: SHAKE_MAX.z * k * (Math.sin(t * 29.3 + 2.6) * 0.7 + Math.sin(t * 17.1 + 0.9) * 0.3) + (g?.z ?? 0),
    };
  }

  private updateFov(dt: number): void {
    const want = this.ctx.settings.fov + (this.running && this.speed > 4 ? 5 : 0);
    this.fovCur += (want - this.fovCur) * damp(6, dt);
    if (Math.abs(this.camera.fov - this.fovCur) > 0.01) {
      this.camera.fov = this.fovCur;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Asomarse a la borda: con la caña o el gancho en la mano, en cubierta y mirando al agua, la
   * cámara sube y avanza hasta la barandilla (ver tools/lean.ts). Suavizado: entra y sale en ~0,3 s.
   */
  private updateLean(dt: number): number {
    const ctx = this.ctx;
    const st = ctx.sim.state.player;
    const tool = this.heldTool();
    let target = 0;
    if ((tool === 'cana' || tool === 'gancho') && ctx.mode === 'play' && !ctx.ui?.panelOpen) {
      const dir = lookDir(st.yaw, st.pitch);
      const r = railFacing(ctx.sim, st.pos, dir);
      const deckOk = canHookFrom(ctx.sim, st.pos) === null;
      const busy = (ctx.interaction as { busyAtRail?: boolean } | undefined)?.busyAtRail === true;
      target = leanAmount({ tool, busy, deckOk, edgeDist: r.edgeDist, nx: r.nx, nz: r.nz, yaw: st.yaw, pitch: st.pitch });
      this.leanRail = r;
    }
    this.leanK += (target - this.leanK) * damp(target > this.leanK ? 6 : 8, dt);
    if (this.leanK < 0.002 && target === 0) this.leanK = 0;
    return this.leanK;
  }

  private leanRail: { edgeDist: number; nx: number; nz: number } = { edgeDist: 9, nx: 0, nz: 1 };

  private updateCamera(dt: number): void {
    const st = this.ctx.sim.state.player;
    this.updateFov(dt);
    const lean = this.updateLean(dt);
    // En interiores el brazo se acerca solo (el gatito llena el plano y no se pega a las paredes).
    const roomArm = this.isIndoor() ? ARM_INDOOR : ARM_LENGTH;
    this.armRoom += (roomArm - this.armRoom) * damp(3, dt);
    const targetArm = this.perspective === 'third' ? this.armRoom : 0;
    this.armFree += (targetArm - this.armFree) * damp(7, dt);
    if (Math.abs(targetArm - this.armFree) < 0.005) this.armFree = targetArm;
    const motion = Math.max(0, Math.min(1, this.ctx.settings.cameraMotion ?? 1));
    const amt = this.bobAmount * motion;
    const kick = this.landKick * 0.11 * (0.35 + 0.65 * motion);
    const sh = this.shakeAngles();
    if (this.armFree < 0.02) {
      this.arm = 0;
      // Primera persona con cabeceo: más bajo en cada pisada, vaivén lateral alterno.
      const bobY = (Math.abs(Math.sin(this.bobPhase)) - 0.5) * 0.05 * amt;
      const side = Math.cos(this.bobPhase) * 0.022 * amt;
      const rx = Math.cos(st.yaw);
      const rz = -Math.sin(st.yaw);
      // Asomado a la borda: más alto y sobre la barandilla, inclinado hacia el agua.
      const eye = { x: st.pos.x, y: st.pos.y + EYE_HEIGHT, z: st.pos.z };
      const off = lean > 0 ? leanOffset(eye, lean, this.leanRail, cameraBoxes(this.ctx.sim.layout)) : null;
      this.camera.position.set(st.pos.x + rx * side + (off?.x ?? 0), st.pos.y + EYE_HEIGHT + bobY - kick + (off?.y ?? 0), st.pos.z + rz * side + (off?.z ?? 0));
      this.camera.rotation.set(Math.max(-PITCH_LIMIT, st.pitch + LEAN_TILT * lean) - kick * 0.25 + sh.x, st.yaw + sh.y, Math.cos(this.bobPhase) * 0.005 * amt + sh.z, 'YXZ');
      return;
    }
    // Asomado con la caña o el gancho: brazo más corto, pivote más alto y más al hombro (el gatito
    // y el agua de delante a la vez). Con el gancho o la caña en la mano (apuntar), hombro más
    // abierto y cámara más alta; pescando, a un lado y por detrás, sin picado cenital.
    const tool = this.heldTool();
    // Bajo techo ni el gancho ni la caña se usan: sin hombro abierto (con la pared a la espalda, el
    // brazo subido y el hombro a 0,85 m dejaban al gatito fuera del plano, abajo a la izquierda).
    const aiming = (tool === 'cana' || tool === 'gancho') && this.ctx.mode === 'play' && !this.ctx.ui?.panelOpen && !this.isIndoor();
    this.aimK += ((aiming ? 1 : 0) - this.aimK) * damp(5, dt);
    if (!aiming && this.aimK < 0.002) this.aimK = 0;
    this.fishK = tool === 'cana' ? lean : 0;
    // Tope de picado asomado a la borda: con la caña (pescar) y también con el gancho (antes la cámara
    // bajaba casi a la vertical sobre la boina al apuntar a un resto cercano).
    this.pitchCapK = tool === 'cana' || tool === 'gancho' ? lean : 0;
    const la = toolArm(leanArm(lean, this.leanRail), this.aimK, this.fishK);
    // Asomado, la mirada tampoco baja del tope (si no, el ratón tendría un tramo muerto).
    if (this.pitchCapK > 0.5 && st.pitch + la.pitchBias < FISH_PITCH_MIN) st.pitch = FISH_PITCH_MIN - la.pitchBias;
    const pitch = Math.max(THIRD_PITCH_MIN, Math.min(THIRD_PITCH_MAX, thirdPitch(st.pitch + la.pitchBias, this.pitchCapK)));
    // Los gatitos no empujan el brazo (la cámara no se mete de golpe en la cabezota cuando uno pasa
    // por detrás): los que quedan en medio o pegados a la cámara se ocultan (NpcView).
    const npcBoxes: AABB[] = [];
    // Pared pegada al hombro derecho: la cámara se pasa al izquierdo (suave), para que el gatito no
    // quede justo detrás de la mira. En cuanto la derecha vuelve a estar libre, vuelve al derecho.
    this.shoulderHold = Math.max(0, this.shoulderHold - dt);
    let side: number = this.shoulderHold > 0 ? this.shoulderForced : preferredShoulder(shoulderRoom(this.ctx.sim.layout, st.pos, st.yaw, npcBoxes), this.shoulderSide);
    if (side > 0 && this.shoulderSide < 0) {
      // Solo si el brazo cabe por la derecha (si no, iría y vendría entre hombros).
      const right = computeArm({ layout: this.ctx.sim.layout, feet: st.pos, yaw: st.yaw, pitch, length: this.armFree * la.length, shoulder: la.shoulder, lift: la.lift, shift: la.shift, obstacles: npcBoxes });
      if (right.length < Math.min(1.1, this.armFree * la.length * 0.5)) side = -1;
    }
    this.shoulderSide += (side - this.shoulderSide) * damp(5, dt);
    const armIn = { layout: this.ctx.sim.layout, feet: st.pos, yaw: st.yaw, pitch, length: this.armFree * la.length, shoulder: la.shoulder * this.shoulderSide, lift: la.lift, shift: la.shift, obstacles: npcBoxes };
    // Pared a la espalda (camarote, cocina): el brazo sube por encima de la cabezota, suave, en vez
    // de acabar en sus ojos.
    const free = this.armFree > 1 && lean < 0.05 ? computeArm(armIn).length : Infinity;
    this.boom += (boomFor(free) - this.boom) * damp(4, dt);
    if (this.boom < 0.002) this.boom = 0;
    const res = computeArm({ ...armIn, boom: this.boom });
    // Encajonado por este lado (el brazo no sale del hombro): si por el otro hombro hay sitio, la
    // cámara se pasa a ese lado un rato (suave).
    if (res.length < 0.6 && armIn.length > 1.2 && this.shoulderHold <= 0) {
      const other = computeArm({ ...armIn, shoulder: -armIn.shoulder, boom: this.boom });
      if (other.length > res.length + 0.5) {
        this.shoulderForced = this.shoulderSide >= 0 ? -1 : 1;
        this.shoulderHold = 1.5;
      }
    }
    // Al chocar se acerca deprisa pero sin salto: como mucho ARM_SLACK por delante de lo libre (el
    // radio de la cámara deja ese margen ante la pared, así que no la atraviesa). Al liberarse se
    // aleja despacio.
    if (res.length < this.arm) this.arm = Math.min(res.length + ARM_SLACK, this.arm + (res.length - this.arm) * damp(18, dt));
    else this.arm += (res.length - this.arm) * damp(3.5, dt);
    // El margen se mide en metros, no en proporción (ver armPosition).
    const pos = armPosition(res, this.arm, ARM_SLACK);
    // Mezcla con la vista subjetiva durante la transición.
    const blend = Math.min(1, this.armFree / 0.6);
    const eyeY = st.pos.y + EYE_HEIGHT;
    const lim = verticalLimits(this.ctx.sim.layout, st.pos);
    this.camera.position.set(
      st.pos.x + (pos.x - st.pos.x) * blend,
      Math.min(lim.ceil, eyeY + (pos.y - eyeY) * blend) - kick * 0.5,
      st.pos.z + (pos.z - st.pos.z) * blend,
    );
    this.camera.rotation.set(pitch + sh.x * 0.6, st.yaw + sh.y * 0.6, sh.z * 0.6, 'YXZ');
  }

  /* ------------------------------------------------------------------ */
  /* Avatar                                                              */
  /* ------------------------------------------------------------------ */

  private heldTool(): ToolKind | null {
    const st = this.ctx.sim.state.player;
    const s = st.inventory.slots[st.hotbar];
    return s ? (ITEMS[s.id]?.tool ?? null) : null;
  }

  /** Objeto seleccionado en la barra rápida (lo que tu gatito lleva en la pata). */
  private heldItem(): ItemId | null {
    const st = this.ctx.sim.state.player;
    return st.inventory.slots[st.hotbar]?.id ?? null;
  }

  private updateAvatar(dt: number, moving: boolean): void {
    const ctx = this.ctx;
    const st = ctx.sim.state.player;
    const action = ctx.interaction?.avatarAction ?? 'idle';
    // Mira hacia donde camina; parado o usando algo, hacia donde mira la cámara.
    let want = st.yaw;
    if (moving && this.speed > 0.5 && action === 'idle') want = Math.atan2(-this.vel.x, -this.vel.z);
    this.avatarYaw += wrapAngle(want - this.avatarYaw) * damp(12, dt);
    const focusAvatar = this.focusShowsAvatar;
    const build = ctx.mode === 'build';
    // Cámara pegada a la cabezota (pared detrás, rincón del camarote o la cocina, el foco de un panel
    // muy cerca): el gatito se desvanece con un tramado suave en vez de llenar la pantalla; del todo
    // pegada, se oculta.
    const cp = this.camera.position;
    const headD = Math.hypot(cp.x - st.pos.x, cp.y - (st.pos.y + AVATAR_HEAD_Y), cp.z - st.pos.z);
    const nearFade = build || focusAvatar ? 0 : avatarFadeFor(headD);
    // Panel de una estación o del timón con tu gatito delante de la cámara: se desvanece mientras la
    // cámara llega al encuadre (el mueble solo).
    const fh = this.focus.active && this.focus.shot?.hideAvatar ? Math.max(0, Math.min(1, (this.focus.t - 0.05) / 0.3)) : 0;
    const focusFade = fh * fh * (3 - 2 * fh);
    this.avatarFade = nextAvatarFade(this.avatarFade, Math.max(nearFade, focusFade), dt);
    // Tercera persona (el brazo deseado, no el que deja la pared: con la pared detrás el fundido manda).
    const present = build || focusAvatar || this.armFree > 0.6;
    const shown = present && this.avatarFade < 0.999;
    const override = ctx.interaction?.avatarTool;
    // Gatitos entre la cámara de tercera persona y el tuyo: se ocultan (NpcView).
    const npcView = ctx.npcView as { setViewTarget?: (p: V3 | null) => void } | undefined;
    const thirdView = ctx.mode === 'play' && !this.firstPersonView && !this.focus.active && shown;
    npcView?.setViewTarget?.(thirdView ? { x: st.pos.x, y: st.pos.y + 0.7, z: st.pos.z } : null);
    const busy = (ctx.interaction as { busyAtRail?: boolean } | undefined)?.busyAtRail === true;
    this.avatar.update(
      {
        x: st.pos.x,
        y: st.pos.y,
        z: st.pos.z,
        yaw: this.avatarYaw,
        speed: this.speed,
        onGround: this.onGround,
        sleeping: false,
        tool: override !== undefined ? override : this.heldTool(),
        // Lo seleccionado en la barra rápida, sea o no una herramienta, se ve en la pata.
        item: override === undefined || (override === null && (action === 'drink' || action === 'eat')) ? this.heldItem() : null,
        // De frente en el foco del inventario: saluda al abrirlo.
        action: focusAvatar && action === 'idle' && this.focus.age < 1.3 ? 'wave' : action,
        clothing: st.clothing,
        bed: null,
        // Sin apuntar, la caña al hombro; en la charla, guardada.
        aiming: this.leanK > 0.15 || busy || action !== 'idle',
        stowTool: this.focus.active && this.focus.shot?.kind === 'npc',
        fade: this.avatarFade,
      },
      dt,
      shown && st.alive,
    );
  }

  /* ------------------------------------------------------------------ */
  /* Sueño                                                               */
  /* ------------------------------------------------------------------ */

  private updateSleeping(dt: number, canControl: boolean): void {
    const ctx = this.ctx;
    const { sim, input } = ctx;
    const st = sim.state.player;
    const sl = st.sleeping!;
    if (canControl && (input.pressed('KeyE') || input.pressed('Space'))) {
      input.consume('KeyE');
      input.consume('Space');
      sim.wake();
      if (st.sleeping) {
        if (this.time - this.wakeHintAt > 2) {
          this.wakeHintAt = this.time;
          ctx.interaction.toast('Estás agotado: aún no puedes levantarte', 'warn');
        }
      } else {
        this.reset();
        this.updateCamera(dt);
        this.updateAvatar(dt, false);
        return;
      }
    }
    // Mirar alrededor tumbado (poco) o girar la cámara en tercera persona.
    (ctx.npcView as { setViewTarget?: (p: V3 | null) => void } | undefined)?.setViewTarget?.(null);
    this.applyLook(canControl, dt);
    this.updateFov(dt);
    const bed = sl.moduleId !== null ? bedPose(sim.state.ship, sl.moduleId, sl.bed) : null;
    // Pies y orientación del cuerpo tumbado. En el suelo (desmayo), hacia un lado sin obstáculos.
    if (!bed && this.floorYaw === null) this.floorYaw = this.freeFloorYaw(st.yaw);
    const feet = bed ? { x: bed.x, y: bed.y, z: bed.z } : { x: st.pos.x, y: st.pos.y + 0.05, z: st.pos.z };
    // `bodyYaw`: la raíz mira hacia los pies; la cabeza queda detrás.
    const bodyYaw = bed ? bed.yaw : this.floorYaw! + Math.PI;
    const f = forwardOf(bodyYaw);
    const len = bed ? 1.5 : 1.45;
    // Cabeza: desde los pies hacia la cabecera.
    const head = { x: feet.x - f.x * len, y: feet.y + 0.24, z: feet.z - f.z * len };
    const breathe = Math.sin(this.time * 1.4) * 0.012;
    const targetArm = this.perspective === 'third' ? ARM_LENGTH : 0;
    this.armFree += (targetArm - this.armFree) * damp(5, dt);
    this.arm = this.armFree;
    if (this.armFree < 0.35) {
      // Tumbado boca arriba mirando hacia los pies y el techo.
      this.camera.position.set(head.x, head.y + breathe, head.z);
      this.camera.rotation.set(0.62 + breathe, bodyYaw, 0.06, 'YXZ');
    } else {
      // Tercera persona: vista desde arriba orbitando la cama.
      const cx = (feet.x + head.x) / 2;
      const cz = (feet.z + head.z) / 2;
      const lim = verticalLimits(sim.layout, { x: cx, y: feet.y - 0.3, z: cz });
      const back = lookDir(st.yaw, Math.max(-1.2, Math.min(-0.45, st.pitch)));
      const d = 2.6;
      _v.set(cx - back.x * d, Math.min(lim.ceil - 0.1, feet.y + 0.3 - back.y * d), cz - back.z * d);
      this.camera.position.copy(_v);
      // `lookAt` de three.js trabaja en mundo y la cámara es hija del barco: se orienta en local.
      this.lookAtLocal(cx, feet.y, cz);
    }
    this.avatar.update(
      {
        x: feet.x,
        y: feet.y,
        z: feet.z,
        // En el suelo, PlayerAvatar tumba el cuerpo hacia donde "mira" `yaw`.
        yaw: bed ? bed.yaw : this.floorYaw!,
        speed: 0,
        onGround: true,
        sleeping: true,
        tool: null,
        action: 'idle',
        clothing: st.clothing,
        bed: bed ? { x: bed.x, y: bed.y, z: bed.z, yaw: bed.yaw, blanket: bed.blanket } : null,
      },
      dt,
      this.armFree >= 0.35 || ctx.mode === 'build',
    );
    this.bobAmount = 0;
    this.speed = 0;
  }

  /** Dirección en la que cabe el cuerpo tumbado en el suelo (sin meter la cabeza en una pared). */
  private freeFloorYaw(prefer: number): number {
    const col = this.ctx.sim.collision;
    const p = this.ctx.sim.state.player.pos;
    for (let k = 0; k < 8; k++) {
      const yaw = prefer + (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 4);
      const f = forwardOf(yaw);
      if ([0.5, 1.0, 1.5].every((d) => col.isFree(p.x + f.x * d, p.z + f.z * d, p.y, 0.18))) return yaw;
    }
    return prefer;
  }

  /** Orienta la cámara (hija de shipRoot) hacia un punto en coordenadas del barco. */
  private lookAtLocal(x: number, y: number, z: number): void {
    const p = this.camera.position;
    const dx = x - p.x;
    const dy = y - p.y;
    const dz = z - p.z;
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
  }

  /** ¿Está el jugador en un interior (habitación o bodega)? */
  isIndoor(): boolean {
    const p = this.ctx.sim.state.player.pos;
    const c = cellAtPoint(this.ctx.sim.layout, p.x, p.y, p.z);
    return !!c && c.indoor;
  }
}
