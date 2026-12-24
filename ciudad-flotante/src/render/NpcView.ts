/**
 * [AGENTE render-ship] PERSONAJES DE LOS HABITANTES (low-poly, articulados y animados).
 *
 * Cada habitante es un `CharacterRig` con los colores de su `appearance` (índices de
 * PALETTE.skins/shirts/pants/hair) y su altura. La pose sale de `activity` y del movimiento
 * real entre frames:
 *  - caminar (balanceo según la velocidad medida; cojea si está herido), cargando si lleva algo;
 *  - dormir tumbado en SU cama (npc.bed → cama/litera con dos alturas/camilla) con manta y "Zzz";
 *  - comer sentado en la silla que le ha dado la simulación (`task.data.seated`), o de pie con un
 *    cuenco si se quedó sin silla: nunca en la silla de otro;
 *  - en la sala común: sentado en el sofá (leyendo un libro si `task.data.read`) o jugando a
 *    las cartas en la mesa de juegos (`task.data.anim === 'jugar'`): en el taburete de su puesto
 *    mirando a la mesa, o de pie con las cartas si su puesto no tiene taburete;
 *  - trabajar según el puesto (remover la olla, arrodillarse en el huerto, martillear con la
 *    llave, pescar con caña, lanzar el gancho), construir, apagar fuego con el cubo, charlar
 *    gesticulando y mirando al interlocutor, a cubierto encogido, herido.
 * Bocadillo de texto (npc.say) legible a cualquier distancia. Oculto si está fuera ('away') o
 * por encima del nivel visible. Resaltado con `setHighlight(id)`.
 */
import * as THREE from 'three';
import { wrapAngle } from '../core/math';
import { WATERLINE_Y } from '../sim/constants';
import { levelOfY } from '../sim/ship';
import type { GameState, NpcState } from '../sim/types';
import { SpeechBubble } from './ship/bubble';
import { CharacterRig, lookFromAppearance, type RigPose, type RigTool } from './ship/character';
import { bedPose, gameStools, seatsOf, type Seat } from './ship/furniture';
import { hash01 } from './ship/geo';
import { insideHull } from './ship/hull';
import { DitherFade, RodPoser, turnHead, type RodLook } from './PlayerAvatar';

interface NpcEntry {
  container: THREE.Group;
  rig: CharacterRig;
  bubble: SpeechBubble;
  /** Sedal y corcho del pescador (solo mientras pesca). */
  line: THREE.Line | null;
  bobber: THREE.Mesh | null;
  last: THREE.Vector3 | null;
  speed: number;
  yaw: number;
  lookKey: string;
  /** Giro de cabeza hacia la cámara (0..1, suavizado) y hueso de la cabeza (modelo de Blender). */
  headW: number;
  head: THREE.Object3D | null | undefined;
  /** Saltito de «¡oh!» al notar que le miras (s desde que empezó; −1 = ninguno). */
  notice: number;
  /** Tapa a tu gatito (entre él y la cámara de tercera persona): oculto, aunque sigue siendo sólido. */
  occluded?: boolean;
  /** Fundido por tapar a tu gatito (0..1, lineal en NPC_FADE_TIME) y fundido total aplicado. */
  occl?: number;
  fade?: number;
  /** Tramado del fundido (se crea la primera vez que hace falta). */
  dither?: DitherFade;
  /** Pesca: la caña con las dos patas hacia el corcho (la misma capa que tu gatito; se crea al pescar). */
  rod?: RodPoser;
  rodMesh?: THREE.Mesh | null;
  rodLook?: RodLook;
  /** Segundos pescando sin parar (para la capa de la caña). */
  fishT?: number;
}

/** Segundos que tarda un gatito en desvanecerse (o volver) al ponerse entre la cámara y tu gatito. */
export const NPC_FADE_TIME = 0.2;
/** Margen (m × talla) por fuera de NPC_NEAR_HIDE en el que un gatito pegado a la cámara se desvanece. */
export const NPC_NEAR_FADE = 0.45;

/** Duración del saltito de «¡oh!» de un gatito al notar que le miras (s). */
export const NPC_NOTICE_TIME = 0.32;

/** Estiramiento del saltito de «¡oh!» a los `t` s: [escala vertical, escala lateral, subida (m)]. */
export function noticeHop(t: number): [number, number, number] {
  if (!(t >= 0) || t >= NPC_NOTICE_TIME) return [1, 1, 0];
  const k = Math.sin((Math.PI * t) / NPC_NOTICE_TIME);
  return [1 + 0.07 * k, 1 - 0.03 * k, 0.05 * k];
}

/** Resultado de decidir la pose de un habitante. */
export interface NpcPoseInfo {
  pose: RigPose;
  tool: RigTool;
  carry: boolean;
  limp: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Colocación fija (cama, silla): sin suavizado de giro. */
  snap: boolean;
  blanket: string | null;
}

const _cam = new THREE.Vector3();
const _camW = new THREE.Vector3();
/**
 * Un gatito cuyo eje queda a menos de esto (m, en horizontal) de la cámara se oculta: la cabezota
 * chibi es más ancha que el cuerpo y, tan cerca, llena la pantalla cortada por el plano cercano.
 */
export const NPC_NEAR_HIDE = 0.85;
/** Margen por encima de la coronilla en el que la cámara aún «toca» al gatito. */
const NPC_NEAR_TOP = 0.4;

/**
 * ¿Está la cámara (`cam`, coordenadas del barco) metida en el gatito? A la altura del cuerpo (de los
 * pies a la coronilla, ~1,3 m × talla, más un margen por encima), distancia horizontal al eje menor
 * que NPC_NEAR_HIDE × talla.
 */
export function cameraInsideNpc(cam: { x: number; y: number; z: number }, x: number, y: number, z: number, height = 1): boolean {
  const hgt = Number.isFinite(height) && height > 0 ? height : 1;
  const top = y + 1.3 * hgt;
  if (cam.y > top + NPC_NEAR_TOP || cam.y < y - 0.3) return false;
  return Math.hypot(cam.x - x, cam.z - z) < NPC_NEAR_HIDE * hgt;
}

/**
 * Fundido (0..1) de un gatito con la cámara rozándole: 1 metido en él (`cameraInsideNpc`), 0 a
 * NPC_NEAR_FADE × talla por fuera, suave entre medias (en vez de desaparecer de golpe).
 */
export function npcNearFade(cam: { x: number; y: number; z: number }, x: number, y: number, z: number, height = 1): number {
  const hgt = Number.isFinite(height) && height > 0 ? height : 1;
  if (!Number.isFinite(cam.x + cam.y + cam.z + x + y + z)) return 0;
  const top = y + 1.3 * hgt;
  if (cam.y > top + NPC_NEAR_TOP || cam.y < y - 0.3) return 0;
  const r0 = NPC_NEAR_HIDE * hgt;
  const r1 = r0 + NPC_NEAR_FADE * hgt;
  const t = Math.max(0, Math.min(1, (r1 - Math.hypot(cam.x - x, cam.z - z)) / (r1 - r0)));
  return t * t * (3 - 2 * t);
}
const _p = new THREE.Vector3();
const _tip = new THREE.Vector3();
/** Sedal de los pescadores: tramos y comba en el centro (m). */
const LINE_SEGS = 12;
const LINE_SAG = 0.32;

/** Radio (m × talla) del gatito que, cruzado por la línea cámara → tu gatito, se oculta. */
export const NPC_OCCLUDE_R = 0.42;
/** Radio (m × talla) a partir del que vuelve a verse (histéresis: no parpadea en el límite). */
export const NPC_OCCLUDE_SHOW_R = 0.58;
/**
 * Pegado a la cámara (a menos de esto en planta, m × talla) y entre ella y tu gatito: aunque no cruce
 * la línea de mira llenaría un cuarto de pantalla; también se oculta. Con 1,05 m, uno que la cámara
 * dejaba atrás al correr aún asomaba enorme por una esquina (a ~1,1 m).
 */
export const NPC_OCCLUDE_NEAR = 1.3;

/**
 * ¿Tapa el gatito (pies en x, y, z; talla `height`) la línea de la cámara `cam` a `target` (el pecho de
 * tu gatito, coordenadas del barco)? Cuenta la parte de la línea a la altura de su cuerpo (de los pies
 * a la coronilla), sin el último tramo, junto a tu gatito. `radius` en m × talla.
 */
export function npcBlocksView(
  cam: { x: number; y: number; z: number },
  target: { x: number; y: number; z: number },
  x: number,
  y: number,
  z: number,
  height = 1,
  radius = NPC_OCCLUDE_R,
): boolean {
  const hgt = Number.isFinite(height) && height > 0 ? height : 1;
  const dx = target.x - cam.x;
  const dy = target.y - cam.y;
  const dz = target.z - cam.z;
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 0.6) || !Number.isFinite(x + y + z)) return false;
  const end = Math.max(0, 1 - 0.4 / len);
  const r = radius * hgt;
  // Pegado a la cámara, por delante de ella y antes que tu gatito.
  const horiz = Math.hypot(dx, dz);
  if (horiz > 1e-3 && cam.y > y - 0.3 && cam.y < y + 2.4 * hgt) {
    const along = ((x - cam.x) * dx + (z - cam.z) * dz) / horiz;
    const near = NPC_OCCLUDE_NEAR * hgt * (radius / NPC_OCCLUDE_R);
    if (along > -0.15 && along < horiz - 0.45 && Math.hypot(x - cam.x, z - cam.z) < near) return true;
  }
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * end;
    const py = cam.y + dy * t;
    if (py < y - 0.1 || py > y + 1.35 * hgt) continue;
    if (Math.hypot(cam.x + dx * t - x, cam.z + dz * t - z) < r) return true;
  }
  return false;
}
const LINE_MAT = new THREE.LineBasicMaterial({ color: '#e8e3c9', transparent: true, opacity: 0.8 });
const BOBBER_GEO = new THREE.SphereGeometry(0.07, 6, 4);
const BOBBER_MAT = new THREE.MeshLambertMaterial({ color: '#e63946' });

/** Posición de un habitante sentado (para no sentar a otro encima). */
export interface SeatOccupant {
  id: string;
  x: number;
  y: number;
  z: number;
}

/** Altura del bocadillo (sobre los pies, × la talla) en las poses en que no está de pie. */
const BUBBLE_HEAD_Y: Partial<Record<RigPose, number>> = { sit: 1.62, eat: 1.62, read: 1.62, cards: 1.62, kneel: 1.3, sitFloor: 1.2, wave: 1.2 };

/** Distancia (m) a la que un asiento cuenta como ocupado por quien está sentado en él. */
const SEAT_TAKEN_RANGE = 0.25;

/** Asientos de `seats` donde ya hay alguien sentado (que no sea `selfId`). */
function seatTaken(s: Seat, occupied: readonly SeatOccupant[], selfId: string): boolean {
  return occupied.some((o) => o.id !== selfId && Math.hypot(o.x - s.x, o.z - s.z) < SEAT_TAKEN_RANGE && Math.abs(o.y - s.y) < 1);
}

/**
 * El asiento donde colocar a un habitante parado: si la simulación lo ha sentado (`task.data.seated`),
 * el que tiene debajo; sin tarea (una partida recién cargada o una prueba), el libre más cercano a
 * menos de `reach`; con una tarea que no lo ha sentado (sin silla libre), ninguno.
 */
function seatFor(n: NpcState, seats: Seat[], reach: number, occupied: readonly SeatOccupant[]): Seat | null {
  const seated = (n.task?.data as { seated?: boolean } | undefined)?.seated === true;
  if (n.task && !seated) return null;
  let best: Seat | null = null;
  let bd = seated ? 0.3 : reach;
  for (const s of seats) {
    const d = Math.hypot(s.x - n.pos.x, s.z - n.pos.z);
    if (d < bd && Math.abs(s.y - n.pos.y) < 1 && (seated || !seatTaken(s, occupied, n.id))) {
      bd = d;
      best = s;
    }
  }
  return best;
}

/** Habitantes sentados ahora mismo (la simulación los ha colocado en su asiento). */
export function seatedNpcs(state: GameState): SeatOccupant[] {
  const out: SeatOccupant[] = [];
  for (const o of state.npcs) {
    if ((o.task?.data as { seated?: boolean } | undefined)?.seated === true) out.push({ id: o.id, x: o.pos.x, y: o.pos.y, z: o.pos.z });
  }
  return out;
}

/**
 * Decide la pose de un habitante (lógica pura, testeable). `occupied`: quién está sentado y dónde
 * (`seatedNpcs`), para no sentar a nadie en la silla de otro.
 */
export function decideNpcPose(n: NpcState, state: GameState, speed: number, seats: Seat[], stools: Seat[] = [], occupied: readonly SeatOccupant[] = seatedNpcs(state)): NpcPoseInfo {
  const base: NpcPoseInfo = { pose: 'stand', tool: null, carry: !!n.carry, limp: n.injured || n.needs.health < 35, x: n.pos.x, y: n.pos.y, z: n.pos.z, yaw: n.yaw, snap: false, blanket: null };
  const act = n.activity;
  const data = n.task?.data as { anim?: string; faceYaw?: number; read?: boolean; seated?: boolean } | undefined;
  if (act === 'sleeping') {
    const bed = n.bed ? bedPose(state.ship, n.bed.moduleId, n.bed.index) : null;
    if (bed && Math.hypot(bed.x - n.pos.x, bed.z - n.pos.z) < 3 && Math.abs(bed.y - n.pos.y) < 2.4) {
      return { ...base, pose: 'lie', x: bed.x, y: bed.y, z: bed.z, yaw: bed.yaw, snap: true, blanket: bed.blanket, carry: false, limp: false };
    }
    return { ...base, pose: 'lie', y: n.pos.y + 0.02, snap: true, carry: false, limp: false };
  }
  const moving = speed > 0.25;
  if (act === 'eating' && !moving) {
    // Sentado en su silla (la que le reservó la simulación); sin silla, de pie con el cuenco.
    const best = seatFor(n, seats, 1.3, occupied);
    if (best) return { ...base, pose: 'eat', tool: 'cuenco', x: best.x, y: best.y, z: best.z, yaw: best.yaw, snap: true, carry: false };
    if (data?.seated) return { ...base, pose: 'eat', tool: 'cuenco', snap: true, carry: false };
    return { ...base, pose: 'stand', tool: 'cuenco', carry: false };
  }
  if (moving) return { ...base, pose: 'walk' };
  if (data?.anim === 'jugar' && (act === 'idle' || act === 'socializing' || act === 'working')) {
    // partida en la mesa de juegos: en el taburete de su puesto, mirando a la mesa
    for (const s of stools) {
      if (Math.hypot(s.x - n.pos.x, s.z - n.pos.z) < 0.5 && Math.abs(s.y - n.pos.y) < 1) {
        return { ...base, pose: 'cards', tool: 'cartas', x: s.x, y: s.y, z: s.z, yaw: s.yaw, snap: true, carry: false };
      }
    }
    return { ...base, pose: 'cardsStand', tool: 'cartas', yaw: data.faceYaw ?? n.yaw, carry: false };
  }
  if (act === 'idle') {
    // sentado en una silla o en una plaza del sofá (a leer, si lleva libro), nunca encima de otro
    const s = seatFor(n, seats, 0.6, occupied);
    if (s) {
      const read = data?.read === true;
      return { ...base, pose: read ? 'read' : 'sit', tool: read ? 'libro' : null, x: s.x, y: s.y, z: s.z, yaw: s.yaw, snap: true, carry: false };
    }
  }
  switch (act) {
    case 'working': {
      // Pista de animación que deja la IA (task.data.anim); si no hay, la pose del puesto.
      const anim = (n.task?.data as { anim?: string } | undefined)?.anim;
      switch (anim) {
        case 'cocinar':
          return { ...base, pose: 'stir', tool: 'cucharon', carry: false };
        case 'cultivar':
          return { ...base, pose: 'kneel', tool: null, carry: false };
        case 'reparar':
          return { ...base, pose: 'hammer', tool: 'llave', carry: false };
        case 'pescar':
          return { ...base, pose: 'reel', tool: 'cana', carry: false };
        case 'gancho':
          return { ...base, pose: 'cast', tool: 'gancho', carry: false };
        case 'construir':
          return { ...base, pose: 'hammer', tool: 'martillo', carry: false };
        default:
          break;
      }
      switch (n.role) {
        case 'cocinero':
          return { ...base, pose: 'stir', tool: 'cucharon', carry: false };
        case 'jardinero':
          return { ...base, pose: 'kneel', tool: null, carry: false };
        case 'mecanico':
          return { ...base, pose: 'hammer', tool: 'llave', carry: false };
        case 'pescador':
          return { ...base, pose: 'reel', tool: 'cana', carry: false };
        case 'recolector':
          return { ...base, pose: 'cast', tool: 'gancho', carry: false };
        default:
          return { ...base, pose: 'work', carry: false };
      }
    }
    case 'building':
      return { ...base, pose: 'hammer', tool: 'martillo', carry: false };
    case 'firefighting':
      return { ...base, pose: 'throw', tool: 'cubo_lleno', carry: false };
    case 'socializing': {
      // mira al interlocutor más cercano (habitante o jugador)
      let tx: number | null = null;
      let tz = 0;
      let bd = 3.5;
      const consider = (x: number, y: number, z: number): void => {
        const d = Math.hypot(x - n.pos.x, z - n.pos.z);
        if (d > 0.3 && d < bd && Math.abs(y - n.pos.y) < 1.5) {
          bd = d;
          tx = x;
          tz = z;
        }
      };
      for (const o of state.npcs) if (o.id !== n.id && o.activity !== 'away') consider(o.pos.x, o.pos.y, o.pos.z);
      consider(state.player.pos.x, state.player.pos.y, state.player.pos.z);
      const yaw = tx !== null ? Math.atan2(-((tx as number) - n.pos.x), -(tz - n.pos.z)) : n.yaw;
      return { ...base, pose: 'talk', yaw, carry: false };
    }
    case 'sheltering':
      return { ...base, pose: 'shelter', carry: false };
    case 'injured':
      return { ...base, pose: 'injured', carry: false, limp: true };
    default:
      return base;
  }
}

/** Segundos que saluda al empezar una conversación antes del gesto de hablar. */
export const TALK_WAVE = 1.2;
/** Portada: ¿le toca saludar ahora? Unos 2 s de cada 5, cada gatito con su desfase. Pura (pruebas). */
export function greetsNow(t: number, seed: number): boolean {
  return (t + (seed % 5) * 1.3) % 5 < 2.1;
}

/**
 * Poses (de pie) en las que el habitante se vuelve de cuerpo entero hacia el jugador al hablar: deja
 * un momento lo que hace (cocinar, trabajar en el banco, martillear…). Sentado, tumbado o pescando
 * sigue con lo suyo.
 */
const TALK_TURN = new Set(['stand', 'talk', 'cardsStand', 'shelter', 'work', 'stir', 'hammer', 'use']);

/**
 * Pose de un habitante que habla con el jugador: de pie y quieto se vuelve hacia él, saluda al
 * empezar y luego gesticula ('hablar'); en cualquier otra pose (sentado, tumbado, trabajando) la
 * conserva. Pura (pruebas).
 */
export function talkPose(info: NpcPoseInfo, talk: { x: number; y: number; z: number; age: number }, speed: number): NpcPoseInfo {
  if (!TALK_TURN.has(info.pose) || speed > 0.35) return info;
  const yaw = Math.atan2(-(talk.x - info.x), -(talk.z - info.z));
  return { ...info, pose: talk.age < TALK_WAVE ? 'wave' : 'talk', yaw, snap: false, tool: null, carry: false };
}

export class NpcView {
  private entries = new Map<string, NpcEntry>();
  private highlightId: string | null = null;
  private seats: Seat[] = [];
  private stools: Seat[] = [];
  private seatsRev = -1;

  /** Habitante con el que habla el jugador (panel abierto): mira al jugador y gesticula. */
  private talk: { id: string; x: number; y: number; z: number; age: number } | null = null;
  /** Gatito al que el jugador mira de cerca: gira la cabeza hacia la cámara (`at`). */
  private attention: { id: string; x: number; y: number; z: number } | null = null;

  /**
   * El jugador mira de cerca a este gatito: gira la cabeza hacia `at` (la cámara, coordenadas del
   * barco). Durante la charla mira a la cámara igual. null = nadie.
   */
  /** Bocadillos callados (momento de recompensa: que ningún «¡Buenos días!» tape a tu gatito). */
  private quiet = false;
  /**
   * Lo que la cámara de tercera persona tiene que ver (el pecho de tu gatito, coordenadas del barco):
   * los gatitos que quedan en medio se ocultan. null (primera persona, foco de un panel) = nadie.
   */
  private viewTarget: { x: number; y: number; z: number } | null = null;

  setViewTarget(p: { x: number; y: number; z: number } | null): void {
    this.viewTarget = p && Number.isFinite(p.x + p.y + p.z) ? { x: p.x, y: p.y, z: p.z } : null;
  }

  /** ¿Está oculto este gatito por tapar a tu gatito? (pruebas y escenas) */
  occludes(id: string): boolean {
    return !!this.entries.get(id)?.occluded;
  }

  /** Fundido aplicado a un gatito (0 entero .. 1 invisible; pruebas y escenas). */
  fadeOf(id: string): number {
    return this.entries.get(id)?.fade ?? 0;
  }

  setQuiet(on: boolean): void {
    this.quiet = !!on;
  }

  /**
   * Portada: los gatitos que están de pie saludan con la pata por turnos (la pone la interfaz mientras
   * los tiene reunidos bajo el logotipo).
   */
  greeting = false;
  private greetT = 0;

  setAttention(id: string | null, at: { x: number; y: number; z: number } | null): void {
    this.attention = id && at && Number.isFinite(at.x) && Number.isFinite(at.y) && Number.isFinite(at.z) ? { id, x: at.x, y: at.y, z: at.z } : null;
  }

  /** Gatito que mira al jugador (pruebas). */
  get attentionOf(): string | null {
    return this.attention?.id ?? null;
  }

  constructor(readonly root: THREE.Group) {}

  /**
   * Conversación con el jugador (foco del panel de habitante): el gatito `id` se vuelve hacia `at`
   * (los pies del jugador), saluda al empezar (`age` < TALK_WAVE s) y luego hace el gesto de hablar.
   * Solo si está de pie y quieto: sentado, tumbado o trabajando sigue con lo suyo (y gira la cara).
   * Su bocadillo se oculta: lo que dice va en la caja de diálogo.
   */
  setTalking(id: string | null, at?: { x: number; y: number; z: number }, age = 0): void {
    this.talk = id && at ? { id, x: at.x, y: at.y, z: at.z, age: Number.isFinite(age) ? age : 0 } : null;
  }

  /** Habitante en conversación (pruebas). */
  get talkingWith(): string | null {
    return this.talk?.id ?? null;
  }

  reset(): void {
    for (const e of this.entries.values()) this.disposeEntry(e);
    this.entries.clear();
    this.seatsRev = -1;
  }

  /** Resalta un habitante (objetivo de interacción) o ninguno. */
  setHighlight(id: string | null): void {
    if (id === this.highlightId) return;
    if (this.highlightId) this.entries.get(this.highlightId)?.rig.setHighlight(false);
    this.highlightId = id;
    if (id) this.entries.get(id)?.rig.setHighlight(true);
  }

  /**
   * Sincroniza con el estado. `camera` (opcional) sirve para desvanecer los bocadillos con la
   * distancia; si no se pasa se usa la posición de los ojos del jugador.
   */
  sync(state: GameState, dtReal: number, hideAboveLevel: number | null, camera?: THREE.Camera): void {
    const dt = Math.min(0.1, Math.max(0, dtReal));
    this.greetT = this.greeting ? this.greetT + dt : 0;
    if (this.seatsRev !== state.ship.revision) {
      this.seats = seatsOf(state);
      this.stools = gameStools(state);
      this.seatsRev = state.ship.revision;
    }
    let fov = 72;
    if (camera) {
      camera.getWorldPosition(_cam);
      _camW.copy(_cam);
      this.root.worldToLocal(_cam);
      if (camera instanceof THREE.PerspectiveCamera) fov = camera.fov;
    } else {
      _cam.set(state.player.pos.x, state.player.pos.y + 1.6, state.player.pos.z);
      _camW.copy(_cam);
      this.root.localToWorld(_camW);
    }
    const alive = new Set<string>();
    const occupied = seatedNpcs(state);
    for (const n of state.npcs) {
      alive.add(n.id);
      let e = this.entries.get(n.id);
      const lookKey = `${n.appearance.skin}|${n.appearance.shirt}|${n.appearance.pants}|${n.appearance.hair}|${n.appearance.hat}|${n.appearance.height}|${n.sick}`;
      if (!e) {
        const seed = hashId(n.id);
        const rig = new CharacterRig(this.lookFor(n, seed), seed);
        rig.root.name = `habitante-${n.id}`;
        const container = new THREE.Group();
        container.name = `npc-${n.id}`;
        container.userData = { npcId: n.id };
        container.add(rig.root);
        const bubble = new SpeechBubble();
        this.root.add(container, bubble.sprite);
        e = { container, rig, bubble, last: null, speed: 0, yaw: n.yaw, lookKey, line: null, bobber: null, headW: 0, head: undefined, notice: -1 };
        this.entries.set(n.id, e);
        if (this.highlightId === n.id) rig.setHighlight(true);
      } else if (e.lookKey !== lookKey) {
        e.rig.applyLook(this.lookFor(n, hashId(n.id)));
        e.lookKey = lookKey;
      }
      // velocidad real medida entre frames (m/s)
      _p.set(n.pos.x, n.pos.y, n.pos.z);
      if (e.last && dt > 0) {
        const d = Math.hypot(_p.x - e.last.x, _p.z - e.last.z);
        const v = d / dt;
        e.speed += ((v > 40 ? 0 : v) - e.speed) * Math.min(1, dt * 8);
      }
      e.last = (e.last ?? new THREE.Vector3()).copy(_p);
      const level = levelOfY(n.pos.y);
      let info = decideNpcPose(n, state, e.speed, this.seats, this.stools, occupied);
      const talking = this.talk !== null && this.talk.id === n.id;
      if (talking) info = talkPose(info, this.talk!, e.speed);
      else if (this.greeting && info.pose === 'stand' && greetsNow(this.greetT, hashId(n.id))) info = { ...info, pose: 'wave', tool: null, carry: false };
      // Con la cámara metida en el gatito (pasa rozando, el brazo de tercera persona…) se oculta.
      const near = cameraInsideNpc(_cam, info.x, info.y, info.z, n.appearance.height);
      const visible = n.activity !== 'away' && (hideAboveLevel === null || level <= hideAboveLevel) && !near;
      e.container.visible = visible;
      // Entre la cámara y tu gatito: se desvanece (tramado, en NPC_FADE_TIME) y, del todo, se oculta
      // (el contenedor sigue visible: sigue siendo sólido). Pegado a la cámara, se desvanece según la
      // distancia en vez de desaparecer de golpe.
      const occluded = visible && !talking && this.viewTarget !== null && npcBlocksView(_cam, this.viewTarget, info.x, info.y, info.z, n.appearance.height, e.occluded ? NPC_OCCLUDE_SHOW_R : NPC_OCCLUDE_R);
      e.occluded = occluded;
      e.occl = Math.max(0, Math.min(1, (e.occl ?? 0) + ((occluded ? 1 : -1) * dt) / NPC_FADE_TIME));
      const oc = e.occl;
      const fade = visible ? Math.max(oc * oc * (3 - 2 * oc), npcNearFade(_cam, info.x, info.y, info.z, n.appearance.height)) : 0;
      e.fade = fade;
      if (!e.dither && fade > 0.004) {
        const rig = e.rig;
        e.dither = new DitherFade(e.container, (o) => o === rig.shadowBlob);
      }
      e.dither?.set(fade);
      e.rig.root.visible = !(occluded && oc >= 1);
      e.container.position.set(info.x, info.y, info.z);
      if (info.snap) e.yaw = info.yaw;
      else e.yaw += wrapAngle(info.yaw - e.yaw) * Math.min(1, dt * 8);
      e.rig.root.rotation.y = e.yaw;
      // La capa de la caña toca huesos que algunos clips no mueven: vuelven a su reposo antes del clip.
      if (visible) e.rod?.restore();
      // (saludar del todo quieto es el gesto de los náufragos, sentados en su balsa: aquí, siempre de pie)
      if (visible) e.rig.animate({ pose: info.pose, speed: info.pose === 'wave' ? Math.max(e.speed, 0.05) : e.speed, limp: info.limp, tool: info.tool, carry: info.carry, blanket: info.blanket }, dt);
      // Te mira: al mirarle de cerca o durante la charla, la cabeza se gira hacia la cámara.
      const looks = (talking || this.attention?.id === n.id) && info.pose !== 'lie';
      // Al notar que le miras (no en la charla ni sentado), un saltito de «¡oh!».
      if (looks && !talking && e.headW < 0.05 && e.notice < 0 && (info.pose === 'stand' || info.pose === 'walk')) e.notice = 0;
      e.headW += ((looks ? 1 : 0) - e.headW) * Math.min(1, dt * (looks ? 7 : 4));
      if (visible && e.headW > 0.01) this.lookAtCamera(e);
      if (e.notice >= 0 && e.notice < NPC_NOTICE_TIME) {
        e.notice += dt;
        const [sy, sx, up] = noticeHop(e.notice);
        e.container.scale.set(sx, sy, sx);
        e.container.position.y += up;
      }
      // Hecho el saltito, no se repite mientras le sigas mirando.
      if (e.notice >= NPC_NOTICE_TIME && !looks) e.notice = -1;
      this.updateFishing(e, info, state, visible, visible && !occluded, dt);
      // bocadillo
      const saying = n.say && state.time < n.say.until && !near ? n.say.text : null;
      e.bubble.setFov(fov);
      e.bubble.set(talking || this.quiet ? null : saying, info.pose === 'lie');
      // encima de la cabezota del gatito chibi (con las orejas): ~1,27 m de pie, subido al asiento
      // algo más, de rodillas o en el suelo algo menos y tumbado a ras de la cama
      const headY = info.pose === 'lie' ? 0.7 : (BUBBLE_HEAD_Y[info.pose] ?? 1.45) * n.appearance.height;
      _p.set(info.x, info.y + headY, info.z);
      e.bubble.update(_p, _cam, visible && !occluded, dt);
    }
    for (const [id, e] of this.entries) {
      if (!alive.has(id)) {
        this.disposeEntry(e);
        this.entries.delete(id);
      }
    }
  }

  /** Gira la cabeza del gatito hacia la cámara (sobre el clip, con el peso `headW`). */
  private lookAtCamera(e: NpcEntry): void {
    if (e.head === undefined) e.head = e.rig.model?.object.getObjectByName('cabeza') ?? null;
    if (!e.head) return;
    e.container.updateMatrixWorld(true);
    turnHead(e.head, e.container.children[0] ?? e.container, _camW, e.headW);
  }

  /**
   * Pesca: la caña con las dos patas, inclinada sobre la borda hacia el corcho (la misma capa que tu
   * gatito, `RodPoser`), y el sedal con comba desde la punta hasta el corcho, delante del pescador.
   */
  private updateFishing(e: NpcEntry, info: NpcPoseInfo, state: GameState, animated: boolean, shown: boolean, dt: number): void {
    const fishing = animated && info.tool === 'cana';
    // corcho a unos metros por delante, en la superficie (solo si cae fuera del casco)
    const bx = info.x - Math.sin(e.yaw) * 3.6;
    const bz = info.z - Math.cos(e.yaw) * 3.6;
    const inWater = fishing && !insideHull(bx, bz, state.ship.length, state.ship.width);
    const by = WATERLINE_Y + 0.04 + Math.sin(e.yaw * 7 + performance.now() / 600) * 0.03;
    if (animated) {
      // Solo con el modelo de Blender (el muñeco de respaldo no tiene esqueleto para la capa).
      if (!e.rod && inWater && e.rig.model) {
        e.rod = new RodPoser(e.rig);
        e.rodMesh = e.rig.root.getObjectByName('herramienta') as THREE.Mesh | null;
      }
      if (e.rod && e.rodMesh) {
        e.fishT = inWater ? (e.fishT ?? 0) + dt : 0;
        let look: RodLook | null = null;
        if (inWater) {
          look = e.rodLook ??= { phase: 'waiting', t: 0, target: new THREE.Vector3(), tension: 0, pull: false, jerk: false, fish: false, release: 0.39 };
          look.t = e.fishT;
          this.root.localToWorld(look.target.set(bx, by, bz));
        }
        e.rod.apply(look, e.rodMesh, e.container, dt, info.tool === 'cana');
      }
    }
    let show = false;
    if (inWater && shown) {
      const tip = e.rig.rodTip(_tip);
      if (tip) {
        this.root.worldToLocal(tip);
        if (!e.line) {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((LINE_SEGS + 1) * 3), 3));
          e.line = new THREE.Line(g, LINE_MAT);
          e.line.frustumCulled = false;
          e.line.name = 'sedal';
          e.bobber = new THREE.Mesh(BOBBER_GEO, BOBBER_MAT);
          e.bobber.name = 'corcho';
          this.root.add(e.line, e.bobber);
        }
        // Sedal flojo: cuelga con una comba suave (parábola) de la punta al corcho.
        const pos = e.line.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i <= LINE_SEGS; i++) {
          const u = i / LINE_SEGS;
          pos.setXYZ(i, tip.x + (bx - tip.x) * u, tip.y + (by - tip.y) * u - LINE_SAG * 4 * u * (1 - u), tip.z + (bz - tip.z) * u);
        }
        pos.needsUpdate = true;
        e.bobber!.position.set(bx, by, bz);
        show = true;
      }
    }
    if (e.line) e.line.visible = show;
    if (e.bobber) e.bobber.visible = show;
  }

  private lookFor(n: NpcState, seed: number): ReturnType<typeof lookFromAppearance> {
    const look = lookFromAppearance(n.appearance, seed);
    // enfermo: el pelo tira a verdoso (sin cambiar de tipo de gato)
    if (n.sick) look.sick = true;
    return look;
  }

  private disposeEntry(e: NpcEntry): void {
    e.dither?.dispose();
    e.rod?.dispose();
    if (e.line) {
      e.line.geometry.dispose();
      e.line.removeFromParent();
    }
    e.bobber?.removeFromParent();
    e.rig.dispose();
    e.bubble.dispose();
    e.container.removeFromParent();
  }

  /** Objeto 3D de un habitante (para resaltado / bocadillos / interacción). */
  objectOf(id: string): THREE.Object3D | null {
    return this.entries.get(id)?.container ?? null;
  }
}

function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h % 1000) + hash01(h) * 0.001;
}
