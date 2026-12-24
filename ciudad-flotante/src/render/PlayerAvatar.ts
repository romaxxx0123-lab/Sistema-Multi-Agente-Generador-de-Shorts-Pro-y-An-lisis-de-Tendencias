/**
 * [AGENTE render-ship] Personaje del jugador visible en tercera persona (mismo estilo que los
 * habitantes): herramienta en la mano según `pose.tool`, caminar/correr, salto, dormir
 * tumbado, acciones (martillo, lanzar el gancho/caña, recoger, cubo) y abrigo si lo lleva.
 */
import * as THREE from 'three';
import type { ToolKind } from '../data/items';
import { ITEMS } from '../data/items';
import type { ItemId } from '../sim/types';
import { heldGeometry, heldRodGeometry, holdOf, itemOfTool, type Hold } from './heldItem';
import { ensureOutlineNormals, outlineMaterial, outlinesOn } from './outline';
import { PALETTE } from './palette';
import { CharacterRig, toolGeometry, type CharacterLook, type RigPose, type RigTool } from './ship/character';
import { GeoBuilder } from './ship/geo';

export interface AvatarPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** m/s horizontal (para animación de caminar/correr). Si es 0 se mide entre frames. */
  speed: number;
  onGround: boolean;
  sleeping: boolean;
  tool: ToolKind | null;
  /**
   * Objeto seleccionado en la barra rápida (comida, botella, venda…): se ve en la pata aunque no sea
   * una herramienta. Si falta, se enseña el de `tool`.
   */
  item?: ItemId | null;
  /**
   * Acción en curso para animar brazos: 'idle' | 'use' | 'hammer' | 'cast' | 'reel' | 'throw' |
   * 'drink' | 'work' (y sinónimos: repair, fish, hook, extinguish, pickup, eat, plant, cook…).
   */
  action: string;
  clothing: string | null;
  /**
   * Opcional: colchón sobre el que duerme (ver `bedPose` en ship/furniture.ts). Si falta y
   * `sleeping` es true, se tumba en el suelo en (x, y, z) mirando hacia `yaw`.
   */
  bed?: { x: number; y: number; z: number; yaw: number; blanket?: string } | null;
  /**
   * Apunta o usa la herramienta (asomado a la borda, lanzando, recogiendo): la caña va por delante.
   * Si no (o si falta), la caña va al hombro, inclinada hacia atrás, y no atraviesa las mesas.
   */
  aiming?: boolean;
  /** Cámara de charla: la herramienta se guarda (no se cuela en el primer plano). */
  stowTool?: boolean;
  /**
   * Fundido por tramado (0 = entero, 1 = invisible): la cámara pegada a la cabezota (pared a la
   * espalda) o el encuadre de una estación. Ver `DitherFade`.
   */
  fade?: number;
}

/* ------------------------------------------------------------------ */
/* Fundido por tramado (dither) en pantalla                            */
/* ------------------------------------------------------------------ */

/**
 * Tramado ordenado (Bayer 4×4) en pantalla: con `uCfFade` = f se descarta la fracción f de los
 * píxeles con un dibujo regular. El gatito sigue siendo opaco (escribe profundidad, sin problemas de
 * orden ni el contorno de tinta asomando a través del cuerpo, como pasaría con transparencia) y la
 * sombra no cambia (el mapa de sombras usa su propio material de profundidad).
 * `mod(…, 2)`: números pequeños aunque la pantalla sea grande (con precisión media, `y * y` en el
 * píxel 1080 ya no cabe y el dibujo se rompería); el resultado es el mismo.
 */
export const DITHER_GLSL = /* glsl */ `
uniform float uCfFade;
float cfBayer2( vec2 a ) { a = mod( floor( a ), 2.0 ); return fract( a.x * 0.5 + a.y * a.y * 0.75 ); }
float cfBayer4( vec2 a ) { return cfBayer2( 0.5 * a ) * 0.25 + cfBayer2( a ); }
`;
/**
 * Medio escalón de los 16 niveles: un fundido de menos de 1/32 no agujerea nada (sin él, cualquier
 * fundido > 0 ya quitaba 1 de cada 16 píxeles: rejilla fija con la cámara a ~1,95 m o un gatito
 * rozando el borde del fundido). Con 1 sigue sin quedar ninguno (15/16 + 1/32 < 1).
 */
export const DITHER_HALF_STEP = 1 / 32;
const DITHER_TEST = `if ( cfBayer4( gl_FragCoord.xy ) + ${DITHER_HALF_STEP.toFixed(5)} < uCfFade ) discard;`;
const DITHER_KEY = '|cf-tramado-v1';

/** Umbral del tramado en el píxel (x, y) (0..1, 16 niveles): lo mismo que `cfBayer4` (pruebas). */
export function ditherThreshold(x: number, y: number): number {
  const b2 = (ax: number, ay: number): number => {
    const fx = Math.floor(ax);
    const fy = Math.floor(ay);
    const v = fx * 0.5 + fy * fy * 0.75;
    return v - Math.floor(v);
  };
  return b2(0.5 * x, 0.5 * y) * 0.25 + b2(x, y);
}

/** Añade el tramado al principio del `main()` de un fragment shader (sin `main`, lo deja igual). */
export function injectDither(frag: string): string {
  if (frag.includes('cfBayer4')) return frag;
  return frag.replace(/void\s+main\s*\(\s*\)\s*\{/, (m) => `${DITHER_GLSL}\n${m}\n\t${DITHER_TEST}`);
}

/** Material tramado → material original (para devolver el de siempre al acabar el fundido). */
const ditherSource = new WeakMap<THREE.Material, THREE.Material>();

/** Material original de un material (tramado o no). */
export function ditherBase(m: THREE.Material): THREE.Material {
  return ditherSource.get(m) ?? m;
}

/**
 * Fundido por tramado de un objeto (tu gatito, un habitante): cambia los materiales de sus mallas
 * por copias con el tramado (una por objeto y material, con su propio `uCfFade`; comparten el
 * programa, así que no se compila nada nuevo por objeto) y los devuelve al acabar. Mallas
 * transparentes (la sombra redonda) y las que `skip` diga se quedan como están. Si alguien cambia el
 * material de una malla (el resaltado del objetivo), el siguiente `set` pone la copia del nuevo.
 */
export class DitherFade {
  private readonly u = { value: 0 };
  private readonly variants = new Map<THREE.Material, THREE.Material>();
  private meshes: THREE.Mesh[] | null = null;
  private applied = false;

  constructor(
    private readonly root: THREE.Object3D,
    private readonly skip?: (o: THREE.Object3D) => boolean,
  ) {}

  /** Fundido aplicado (0..1). */
  get value(): number {
    return this.u.value;
  }

  /** ¿Lleva puestos los materiales tramados? */
  get active(): boolean {
    return this.applied;
  }

  /** Fija el fundido (0 = materiales de siempre). Barato: sin fundido y sin haberlo, no recorre nada. */
  set(fade: number): void {
    const f = Number.isFinite(fade) ? Math.max(0, Math.min(1, fade)) : 0;
    this.u.value = f;
    const on = f > 0.004;
    if (!on && !this.applied) return;
    for (const mesh of this.collect()) {
      const mat = mesh.material;
      if (Array.isArray(mat)) continue;
      const base = ditherBase(mat);
      const want = on ? this.variantOf(base) : base;
      if (mesh.material !== want) mesh.material = want;
    }
    this.applied = on;
  }

  private collect(): THREE.Mesh[] {
    if (this.meshes) return this.meshes;
    const out: THREE.Mesh[] = [];
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || this.skip?.(o)) return;
      const mat = m.material;
      if (Array.isArray(mat) || !mat || mat.transparent) return;
      out.push(m);
    });
    return (this.meshes = out);
  }

  private variantOf(base: THREE.Material): THREE.Material {
    let v = this.variants.get(base);
    if (!v) {
      v = makeDitherVariant(base, this.u);
      this.variants.set(base, v);
    } else {
      // El resaltado del rig procedimental cambia el brillo de su material: la copia lo sigue.
      const b = base as THREE.Material & { emissive?: THREE.Color; color?: THREE.Color };
      const c = v as THREE.Material & { emissive?: THREE.Color; color?: THREE.Color };
      if (b.emissive && c.emissive && !c.emissive.equals(b.emissive)) c.emissive.copy(b.emissive);
      if (b.color && c.color && !c.color.equals(b.color)) c.color.copy(b.color);
    }
    return v;
  }

  /** Devuelve los materiales de siempre y libera las copias. */
  dispose(): void {
    this.set(0);
    for (const v of this.variants.values()) v.dispose();
    this.variants.clear();
    this.meshes = null;
  }
}

/** Copia tramada de un material con el uniforme `u` (compartido con el `DitherFade` que la usa). */
function makeDitherVariant(base: THREE.Material, u: { value: number }): THREE.Material {
  let v: THREE.Material;
  const sm = base as THREE.ShaderMaterial;
  if (sm.isShaderMaterial) {
    const c = sm.clone();
    // Los uniformes se comparten por referencia (el contorno lee el alto de la pantalla y el grosor
    // de `outlineUniforms`): `clone` los copiaría y se quedarían quietos.
    c.uniforms = { ...sm.uniforms, uCfFade: u };
    c.fragmentShader = injectDither(sm.fragmentShader);
    v = c;
  } else {
    v = base.clone();
    const prev = base.onBeforeCompile;
    v.onBeforeCompile = (shader, renderer) => {
      prev.call(base, shader, renderer);
      shader.uniforms['uCfFade'] = u;
      shader.fragmentShader = injectDither(shader.fragmentShader);
    };
    const key = base.customProgramCacheKey() + DITHER_KEY;
    v.customProgramCacheKey = () => key;
  }
  v.name = `${base.name || 'material'}-tramado`;
  ditherSource.set(v, base);
  return v;
}

/**
 * Caña al hombro: orientación en el espacio del gatito (frente −z), inclinada hacia atrás
 * ROD_REST_PITCH desde «hacia delante» y algo abierta hacia fuera (ROD_REST_ROLL).
 */
export const ROD_REST_PITCH = 2.25;
export const ROD_REST_ROLL = -0.32;

/** Aspecto fijo del jugador: gatito atigrado naranja, camisa azul y gorro de lana rojo. */
export const PLAYER_LOOK: CharacterLook = {
  skin: '#e0ac69',
  shirt: '#457b9d',
  pants: '#3d405b',
  hair: '#5a3825',
  hat: 'beanie',
  hatColor: '#bc4749',
  hairStyle: 0,
  height: 1.0,
  coat: null,
  fur: 0,
};

/** Acción del controlador → pose (con sinónimos para que cualquier nombre razonable funcione). */
const ACTION_POSE: Record<string, RigPose> = {
  use: 'use',
  pickup: 'use',
  collect: 'use',
  plant: 'kneel',
  harvest: 'kneel',
  hammer: 'hammer',
  repair: 'hammer',
  build: 'hammer',
  cast: 'cast',
  hook: 'cast',
  reel: 'reel',
  fish: 'reel',
  throw: 'throw',
  extinguish: 'throw',
  drink: 'drink',
  eat: 'drink',
  work: 'work',
  cook: 'stir',
  // Foco del inventario (de frente a tu gatito) y conversaciones.
  wave: 'wave',
  saludar: 'wave',
  talk: 'talk',
  hablar: 'talk',
};

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _want = new THREE.Vector3();
const _qd = new THREE.Quaternion();
const _qw = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _up = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _eul = new THREE.Euler();

/**
 * Gira un hueso (en el espacio del mundo) para que apunte de su origen al de `child` en la dirección
 * `dir` (unitaria, mundo), mezclado `w` (0..1) con la pose del clip. Idempotente: si el clip no
 * mueve el hueso, el giro no se acumula (se calcula hasta la dirección deseada).
 */
export function aimBone(bone: THREE.Object3D, child: THREE.Object3D, dir: THREE.Vector3, w: number): void {
  if (!(w > 0.001) || !bone.parent) return;
  bone.getWorldPosition(_a);
  child.getWorldPosition(_b);
  _b.sub(_a);
  if (_b.lengthSq() < 1e-8) return;
  _b.normalize();
  _qd.setFromUnitVectors(_b, dir);
  if (w < 1) _qd.slerp(_qi.identity(), 1 - w);
  bone.getWorldQuaternion(_qw);
  _qw.premultiply(_qd);
  bone.parent.getWorldQuaternion(_qp);
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}

/**
 * Gira la cabeza de un gatito (hueso 'cabeza') hacia un punto del mundo, sobre el giro del clip:
 * como mucho `maxYaw` a los lados y 0,35 rad arriba o abajo, mezclado `w`. Sin hueso, nada.
 */
export function turnHead(head: THREE.Object3D, root: THREE.Object3D, target: THREE.Vector3, w: number, maxYaw = 1.1): void {
  if (!(w > 0.001) || !head.parent) return;
  head.getWorldPosition(_a);
  _b.copy(target).sub(_a);
  if (_b.lengthSq() < 1e-6) return;
  // Ejes del cuerpo: frente −z y arriba +y del contenedor.
  root.getWorldQuaternion(_qw);
  _want.set(0, 0, -1).applyQuaternion(_qw);
  _up.set(0, 1, 0).applyQuaternion(_qw);
  const right = _a.crossVectors(_want, _up).normalize();
  const fx = _b.dot(_want);
  const rx = _b.dot(right);
  const ux = _b.dot(_up);
  const yaw = Math.max(-maxYaw, Math.min(maxYaw, Math.atan2(-rx, fx)));
  const pitch = Math.max(-0.35, Math.min(0.35, Math.atan2(ux, Math.hypot(fx, rx))));
  if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
  _qd.setFromAxisAngle(_up, yaw * w);
  _qp.setFromAxisAngle(right.applyQuaternion(_qd), pitch * w * 0.8);
  _qd.premultiply(_qp);
  head.getWorldQuaternion(_qw);
  _qw.premultiply(_qd);
  head.parent.getWorldQuaternion(_qp);
  head.quaternion.copy(_qp.invert().multiply(_qw));
}

/* ------------------------------------------------------------------ */
/* Pesca: la caña con las dos patas, hacia el corcho                   */
/* ------------------------------------------------------------------ */

/**
 * Estado de la pesca que `game/tools/fishing.ts` le pasa al gatito cada fotograma
 * (`PlayerAvatar.setRodLook`); con él se anima la caña en tercera persona.
 */
export interface RodLook {
  /** Fase de la pesca: 'casting', 'flying', 'waiting', 'bite', 'fight', 'reeling' o 'retract'. */
  phase: string;
  /** Segundos desde que empezó la fase. */
  t: number;
  /** Corcho (al lanzar, el punto donde caerá) en coordenadas de mundo. */
  target: THREE.Vector3;
  /** Pelea: tensión del sedal (0..1). */
  tension: number;
  /** Pelea: clic mantenido (tira del pez). */
  pull: boolean;
  /** Pelea: el pez está dando un tirón. */
  jerk: boolean;
  /** Recogida: sale un pez del agua. */
  fish: boolean;
  /** Segundo del lanzamiento en el que sale el corcho (el latigazo). */
  release: number;
}

/** Punta de la caña en su geometría (la que lee `CharacterRig.rodTip`): la curva la deja fija. */
const ROD_TIP = new THREE.Vector3(0, 0.13, -1.95);
const ROD_LEN = ROD_TIP.length();
/** Cuerda (empuñadura → punta) y su normal «hacia arriba» en el espacio de la caña. */
const ROD_CHORD = ROD_TIP.clone().normalize();
const ROD_UP = new THREE.Vector3(0, -ROD_CHORD.z, ROD_CHORD.y);
const ROD_SIDE = new THREE.Vector3().crossVectors(ROD_UP, ROD_CHORD.clone().negate());

/** Postura de la caña en cada momento (espacio del gatito: x a la derecha, y arriba, frente −z). */
const GRIP_WAIT = new THREE.Vector3(0.05, 0.49, -0.215);
const GRIP_BACK = new THREE.Vector3(0.17, 0.66, -0.07);
const GRIP_WHIP = new THREE.Vector3(0.05, 0.53, -0.24);
const GRIP_PULL = new THREE.Vector3(0.03, 0.53, -0.12);
/**
 * Caña arriba y atrás por encima del hombro derecho (al coger impulso): más hacia el lado que hacia
 * atrás, para que la punta no se meta en la cámara (que va detrás y a la derecha).
 */
const DIR_BACK = new THREE.Vector3(0.66, 0.68, 0.32).normalize();
/** Inclinación de la caña esperando (rad sobre la horizontal) y al soltar el corcho. */
export const ROD_WAIT_ELEV = 0.72;
/** La caña va algo abierta a la derecha del corcho: desde la cámara (detrás) se ve en diagonal. */
const ROD_YAW_BIAS = 0.42;
const ROD_WHIP_ELEV = 0.28;
/** Brazo izquierdo suelto (lanzando): hacia fuera y adelante, para equilibrar. */
const LEFT_OUT = new THREE.Vector3(-0.42, 0.62, -0.24);

const smooth01 = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const easeOut = (x: number): number => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);

/** Dirección (espacio del gatito) con rumbo `yaw` (rad, + a la derecha) y elevación `elev`. */
function rodDirection(yaw: number, elev: number, out: THREE.Vector3): THREE.Vector3 {
  const c = Math.cos(elev);
  return out.set(c * Math.sin(yaw), Math.sin(elev), -c * Math.cos(yaw));
}

/** Interpola entre dos direcciones unitarias por el arco más corto. */
function slerpDir(a: THREE.Vector3, b: THREE.Vector3, s: number, out: THREE.Vector3): THREE.Vector3 {
  _qs.setFromUnitVectors(a, b);
  _qs.slerp(_qi.identity(), 1 - Math.max(0, Math.min(1, s)));
  return out.copy(a).applyQuaternion(_qs);
}

/** Caña de tramos (sin el modelo de Blender). */
function flexRodBlocks(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const a = new THREE.Vector3(0, -0.05, 0.15);
  const m = new THREE.Vector3(0, 0.1, -1.6);
  const n = 9;
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    p.lerpVectors(a, m, i / n);
    q.lerpVectors(a, m, (i + 1) / n);
    b.cylinderBetween(p.x, p.y, p.z, q.x, q.y, q.z, 0.02 - 0.007 * (i / n), 5, '#bc8a5f');
  }
  for (let i = 0; i < 2; i++) {
    p.lerpVectors(m, ROD_TIP, i / 2);
    q.lerpVectors(m, ROD_TIP, (i + 1) / 2);
    b.cylinderBetween(p.x, p.y, p.z, q.x, q.y, q.z, 0.009 - 0.002 * i, 4, '#6e4a2e');
  }
  b.cylinder(0.04, -0.03, 0.0, 0.035, 0.035, 0.05, 6, PALETTE.metalDark);
  return b.build(false);
}

/**
 * Caña flexible: la misma silueta que `toolGeometry('cana')` en tramos cortos, con la empuñadura en el
 * origen y la punta en ROD_TIP. `bendRod` la curva dejando fijas la empuñadura y la punta.
 */
function flexRodGeometry(): { geo: THREE.BufferGeometry; rest: Float32Array; u: Float32Array } {
  const model = heldRodGeometry();
  const geo = model ? model.clone() : flexRodBlocks();
  ensureOutlineNormals(geo);
  geo.name = 'caña-flexible';
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.1, -0.9), 1.5);
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(-0.8, -0.8, -2.2), new THREE.Vector3(0.8, 1, 0.4));
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const rest = Float32Array.from(pos.array as Float32Array);
  const u = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) u[i] = (rest[i * 3]! * ROD_CHORD.x + rest[i * 3 + 1]! * ROD_CHORD.y + rest[i * 3 + 2]! * ROD_CHORD.z) / ROD_LEN;
  return { geo, rest, u };
}

/**
 * Flecha de la curva de una caña cargada en la punta (fracción de la cuerda): 0 en la empuñadura y en
 * la punta, máxima (≈0,19) hacia el 42 %. Por detrás de la empuñadura sigue recta.
 */
export function rodBow(u: number): number {
  if (u <= 0) return u;
  if (u >= 1) return 0;
  return u - (u * u * (3 - u)) / 2;
}

/** Duración (s) de cada gesto del gatito (`PlayerAvatar.gesture`). */
export const GESTURE_S: Record<string, number> = { no: 0.75, shrug: 0.9, pant: 1.6, belly: 1.2, lick: 1.0 };

const _qs = new THREE.Quaternion();
const _qi2 = new THREE.Quaternion();
const _m3 = new THREE.Matrix4();
const _m4 = new THREE.Matrix4();
const _w1 = new THREE.Vector3();
const _w2 = new THREE.Vector3();
const _w3 = new THREE.Vector3();
const _w4 = new THREE.Vector3();
const _w5 = new THREE.Vector3();
const _w6 = new THREE.Vector3();
const _w7 = new THREE.Vector3();
const _bq = new THREE.Quaternion();
const _bodyQ = new THREE.Quaternion();
const _ax = new THREE.Vector3();

/**
 * IK de dos huesos: gira `arm` y `fore` para que `end` (la mano o la empuñadura) llegue a `target`
 * (mundo), con el codo hacia `pole`. Si no llega, estira el brazo hacia allí. Mezclado `w`.
 */
export function reachBones(arm: THREE.Object3D, fore: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, w: number): void {
  if (!(w > 0.001)) return;
  const s = arm.getWorldPosition(_w1);
  const e = fore.getWorldPosition(_w2);
  const p = end.getWorldPosition(_w3);
  const l1 = s.distanceTo(e);
  const l2 = e.distanceTo(p);
  const d0 = _w4.subVectors(target, s);
  let d = d0.length();
  if (d < 1e-5 || l1 < 1e-5 || l2 < 1e-5) return;
  d0.divideScalar(d);
  d = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min((l1 + l2) * 0.999, d));
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const pp = _w5.copy(pole).addScaledVector(d0, -pole.dot(d0));
  if (pp.lengthSq() < 1e-8) pp.set(0, -1, 0);
  pp.normalize();
  const elbow = _w6.copy(s).addScaledVector(d0, a).addScaledVector(pp, h);
  const goal = _w7.copy(s).addScaledVector(d0, d);
  // `aimBone` usa _a/_b: las direcciones se calculan antes de llamarlo.
  const up = elbow.sub(s).normalize().clone();
  aimBone(arm, fore, up, w);
  const e2 = fore.getWorldPosition(_w2);
  aimBone(fore, end, goal.sub(e2).normalize().clone(), w);
}

/** Gira un hueso un ángulo alrededor de un eje de mundo (sobre su giro actual). */
function turnBone(bone: THREE.Object3D, axis: THREE.Vector3, angle: number): void {
  if (!bone.parent || Math.abs(angle) < 1e-5) return;
  _bq.setFromAxisAngle(axis, angle);
  bone.getWorldQuaternion(_qw);
  _qw.premultiply(_bq);
  bone.parent.getWorldQuaternion(_qp);
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}

/**
 * Capa de la pesca sobre el clip del gatito (tercera persona): caña con las dos patas hacia el
 * corcho, el lanzamiento con latigazo, la caña que se curva en la pelea y el cuerpo que acompaña.
 * Los huesos que toca vuelven a su reposo antes del siguiente clip (`restore`), así nada se acumula.
 */
export class RodPoser {
  /** Mezcla de la capa (0 = la pose del clip, 1 = la de la pesca). */
  w = 0;
  private readonly flex = flexRodGeometry();
  private readonly bones = new Map<string, THREE.Object3D>();
  private readonly rest = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly leftGrip: THREE.Object3D | null = null;
  private readonly socket: THREE.Object3D | null = null;
  private touched = false;
  private last: RodLook | null = null;
  // Estado suavizado (espacio del gatito).
  private readonly dir = rodDirection(0, ROD_WAIT_ELEV, new THREE.Vector3());
  private readonly prevDir = this.dir.clone();
  private readonly grip = GRIP_WAIT.clone();
  private leftOn = 1;
  private readonly leftFree = LEFT_OUT.clone();
  private readonly bendV = new THREE.Vector3();
  private readonly bend = new THREE.Vector3();
  private lean = 0;
  private twist = 0;
  private hop = 0;
  private perk = 0;
  private pullS = 0;
  private jerkS = 0;
  private clock = 0;
  /** Dirección de espera de este lanzamiento (para volver a ella tras el latigazo). */
  private readonly waitDir = new THREE.Vector3();
  private readonly whipDir = new THREE.Vector3();
  private readonly startDir = new THREE.Vector3();
  private readonly startGrip = new THREE.Vector3();
  private castSeen = false;

  constructor(private readonly rig: CharacterRig) {
    const model = rig.model;
    if (!model) return;
    const o = model.object;
    for (const n of ['columna', 'pecho', 'cabeza', 'hombro_d', 'hombro_i', 'brazo_d', 'antebrazo_d', 'mano_d', 'brazo_i', 'antebrazo_i', 'mano_i', 'oreja_d', 'oreja_i']) {
      const b = o.getObjectByName(n);
      if (!b) return;
      this.bones.set(n, b);
      this.rest.set(b, b.quaternion.clone());
    }
    this.socket = rig.root.getObjectByName('herramienta')?.parent ?? null;
    // Empuñadura de la pata izquierda: la de la derecha en espejo (la caña pasa por el puño).
    if (this.socket) {
      rig.root.updateMatrixWorld(true);
      const handI = this.bones.get('mano_i')!;
      const at = this.socket.getWorldPosition(new THREE.Vector3());
      rig.root.worldToLocal(at);
      at.x = -at.x;
      rig.root.localToWorld(at);
      const g = new THREE.Object3D();
      g.name = 'enganche-mano-i';
      handI.worldToLocal(g.position.copy(at));
      handI.add(g);
      this.leftGrip = g;
    }
  }

  /** ¿Puede animar (modelo con esqueleto y la caña en la mano)? */
  get ready(): boolean {
    return !!this.leftGrip && !!this.socket;
  }

  /** Devuelve a su reposo los huesos que tocó (antes del mixer del siguiente fotograma). */
  restore(): void {
    if (!this.touched) return;
    for (const [b, q] of this.rest) b.quaternion.copy(q);
    this.touched = false;
  }

  /** Punto delante del pecho (mundo), adonde llega el pez al sacarlo. */
  catchPoint(out: THREE.Vector3): THREE.Vector3 {
    return this.rig.root.localToWorld(out.set(0.02, 0.62, -0.42));
  }

  /**
   * Aplica la capa tras animar el clip. `look` null: la pesca acabó (la capa se desvanece). `obj` es el
   * contenedor del gatito (para el saltito) y `rod` la malla de la caña.
   */
  apply(look: RodLook | null, rod: THREE.Mesh, obj: THREE.Object3D, dt: number, hasRod = true): void {
    const on = !!look && this.ready && rod.visible && hasRod;
    this.w += ((on ? 1 : 0) - this.w) * Math.min(1, dt * (on ? 10 : 6));
    // Sin la caña en la mano (otra herramienta, guardada), la capa se quita en el acto.
    if (!hasRod || !rod.visible) this.w = 0;
    if (!on && this.w < 0.01) {
      this.w = 0;
      this.last = null;
      this.castSeen = false;
      this.setFlex(rod, false);
      return;
    }
    if (look) this.last = look;
    const lk = this.last;
    if (!lk || !this.ready) return;
    this.clock += dt;
    const root = this.rig.root;
    obj.updateWorldMatrix(true, true);
    root.getWorldQuaternion(_bodyQ);
    // Corcho (o punto de caída) en el espacio del gatito: rumbo de la caña.
    const tgt = root.worldToLocal(_w1.copy(lk.target));
    const aimYaw = Number.isFinite(tgt.x) && Number.isFinite(tgt.z) && Math.hypot(tgt.x, tgt.z) > 0.3 ? Math.atan2(tgt.x, -tgt.z) : 0;
    const yaw = Math.max(-0.9, Math.min(0.9, aimYaw)) + ROD_YAW_BIAS;
    const t = lk.t;
    const want = _w2;
    const grip = _w3.copy(GRIP_WAIT);
    let loadK = 0.07;
    let leftOn = 1;
    let lean = 0.015 * Math.sin(this.clock * 2.1);
    let twist = 0;
    let hop = 0;
    let perk = 0;
    let rate = 9;
    let lagK = 0;
    const pull = lk.phase === 'fight' && lk.pull ? 1 : 0;
    const jerk = lk.phase === 'fight' && lk.jerk ? 1 : 0;
    this.pullS += (pull - this.pullS) * Math.min(1, dt * 8);
    this.jerkS += (jerk - this.jerkS) * Math.min(1, dt * (jerk ? 14 : 5));
    rodDirection(yaw, ROD_WAIT_ELEV, this.waitDir);
    if (lk.phase !== 'casting') this.castSeen = false;
    switch (lk.phase) {
      case 'casting': {
        if (!this.castSeen) {
          this.castSeen = true;
          this.startDir.copy(this.w > 0.5 ? this.dir : this.waitDir);
          this.startGrip.copy(this.w > 0.5 ? this.grip : GRIP_WAIT);
        }
        rodDirection(yaw, ROD_WHIP_ELEV, this.whipDir);
        const r = Math.max(0.15, lk.release);
        const wind = r * 0.7;
        if (t < wind) {
          // Coge impulso: la caña atrás por encima del hombro derecho, el tronco atrás y girado.
          const s = smooth01(t / wind);
          slerpDir(this.startDir, DIR_BACK, s, want);
          grip.lerpVectors(this.startGrip, GRIP_BACK, s);
          lean = 0.14 * s;
          twist = -0.32 * s;
          leftOn = 1 - s;
          loadK = 0.04;
        } else {
          // Latigazo (acelerando): llega abajo justo al soltar el corcho; la punta se queda atrás.
          const s = Math.min(1, (t - wind) / (r - wind));
          const e = s * s;
          slerpDir(DIR_BACK, this.whipDir, e, want);
          grip.lerpVectors(GRIP_BACK, GRIP_WHIP, e);
          lean = 0.14 - 0.36 * e;
          twist = -0.32 + 0.44 * e;
          leftOn = 0;
          loadK = 0;
          lagK = 0.5;
        }
        rate = 60;
        break;
      }
      case 'flying': {
        // Acompaña al corcho y vuelve a la postura de espera.
        const s = easeOut(t / 0.5);
        rodDirection(yaw, ROD_WHIP_ELEV, this.whipDir);
        slerpDir(this.whipDir, this.waitDir, s, want);
        grip.lerpVectors(GRIP_WHIP, GRIP_WAIT, s);
        lean = -0.22 * (1 - s);
        twist = 0.12 * (1 - s);
        leftOn = smooth01((t - 0.12) / 0.3);
        rate = 30;
        break;
      }
      case 'bite': {
        // Tirones del pez: la punta cabecea hacia el agua; el gatito da un saltito con las orejas arriba.
        const tug = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2 * 2.4)), 5);
        rodDirection(yaw, ROD_WAIT_ELEV - 0.1 * tug, want);
        loadK = 0.1 + 0.4 * tug;
        hop = t < 0.3 ? Math.sin((t / 0.3) * Math.PI) * 0.07 : 0;
        perk = t < 0.9 ? 1 : 0.5;
        lean = t < 0.25 ? 0.1 * Math.sin((t / 0.25) * Math.PI) : -0.06;
        rate = 14;
        break;
      }
      case 'fight': {
        // Tira (clic): la caña arriba y curvada, el gatito echado atrás; suelta: afloja. Tirón: adelante.
        const p = this.pullS;
        const j = this.jerkS;
        // Sin pasar de ~62°: pegado a la borda, más alta la caña atravesaba el pasamanos (a 1,1 m).
        rodDirection(yaw + 0.04 * Math.sin(this.clock * 3.1), 0.92 + 0.16 * p - 0.12 * j, want);
        grip.lerpVectors(GRIP_WAIT, GRIP_PULL, p);
        loadK = 0.25 + 0.3 * Math.max(0, Math.min(1, lk.tension)) + 0.25 * j + 0.08 * p;
        lean = 0.12 + 0.2 * p - 0.26 * j + 0.02 * Math.sin(this.clock * 9);
        twist = -0.05 * p;
        perk = 0.6;
        rate = 10;
        break;
      }
      case 'reeling':
      case 'retract': {
        // Tira hacia atrás: la caña sube de golpe y el gatito se echa atrás; luego vuelve.
        const up = easeOut(t / 0.22);
        const back = 1 - smooth01((t - 0.28) / 0.35);
        const big = lk.phase === 'reeling' && lk.fish ? 1 : 0.45;
        // Sube poco (~53°) y el puño solo recula a medias: pegado a la borda, si no, atraviesa el pasamanos.
        rodDirection(yaw, ROD_WAIT_ELEV + (0.14 * up * back + 0.06) * big, want);
        grip.lerpVectors(GRIP_WAIT, GRIP_PULL, 0.5 * up * back);
        loadK = 0.3 * (1 - up) + 0.05;
        lean = 0.34 * up * back * big;
        hop = lk.fish ? -0.03 * up * back : 0;
        perk = big > 0.5 ? 1 : 0.3;
        rate = 16;
        break;
      }
      default: {
        // Esperando: respira y la punta se mece un poco.
        rodDirection(yaw + 0.025 * Math.sin(this.clock * 0.9), ROD_WAIT_ELEV + 0.035 * Math.sin(this.clock * 1.3), want);
        loadK = 0.07 + 0.015 * Math.sin(this.clock * 1.3 + 1);
        rate = 6;
        break;
      }
    }
    // Suavizado: la dirección y la empuñadura siguen al objetivo (al lanzar, casi sin retraso).
    const k = Math.min(1, dt * rate);
    this.prevDir.copy(this.dir);
    slerpDir(this.dir, want, k, this.dir).normalize();
    this.grip.lerp(grip, k);
    this.leftOn += (leftOn - this.leftOn) * Math.min(1, dt * 12);
    this.lean += (lean - this.lean) * Math.min(1, dt * 10);
    this.twist += (twist - this.twist) * Math.min(1, dt * 10);
    this.hop += (hop - this.hop) * Math.min(1, dt * 30);
    this.perk += (perk - this.perk) * Math.min(1, dt * (perk > this.perk ? 18 : 4));
    // Curva de la caña: muelle sobre un vector perpendicular a la caña (carga del sedal hacia abajo y
    // retraso de la punta al girar deprisa, que tras el latigazo rebota y se asienta).
    const up = _w4.set(0, 1, 0).addScaledVector(this.dir, -this.dir.y);
    if (up.lengthSq() < 1e-6) up.set(0, 0, 1);
    up.normalize();
    const goal = _w5.copy(up).multiplyScalar(loadK);
    if (lagK > 0 && dt > 0) {
      const motion = _w6.subVectors(this.dir, this.prevDir).divideScalar(dt);
      motion.addScaledVector(this.dir, -motion.dot(this.dir));
      goal.addScaledVector(motion, lagK * 0.06);
    }
    const om = 24;
    const z = 0.32;
    if (dt > 0) {
      this.bendV.addScaledVector(_w6.subVectors(goal, this.bend), om * om * dt).addScaledVector(this.bendV, -2 * z * om * dt);
      this.bend.addScaledVector(this.bendV, dt);
    }
    this.bend.addScaledVector(this.dir, -this.bend.dot(this.dir));
    if (this.bend.length() > 0.75) this.bend.setLength(0.75);
    this.pose(rod, obj);
  }

  /** Lleva el estado suavizado a los huesos y a la caña. */
  private pose(rod: THREE.Mesh, obj: THREE.Object3D): void {
    const w = this.w;
    const root = this.rig.root;
    const bone = (n: string): THREE.Object3D => this.bones.get(n)!;
    this.touched = true;
    obj.position.y += this.hop * w;
    obj.updateWorldMatrix(false, true);
    const right = _ax.set(1, 0, 0).applyQuaternion(_bodyQ).clone();
    const upW = new THREE.Vector3(0, 1, 0).applyQuaternion(_bodyQ);
    // Tronco: atrás/adelante y girado; hombros algo adelantados (los bracitos chibi llegan a la caña).
    turnBone(bone('columna'), right, this.lean * 0.45 * w);
    turnBone(bone('pecho'), right, this.lean * 0.55 * w);
    turnBone(bone('pecho'), upW, this.twist * w);
    turnBone(bone('hombro_d'), upW, 0.42 * w);
    turnBone(bone('hombro_i'), upW, -0.42 * w);
    // Cabeza hacia el corcho y orejas atentas.
    if (this.last) turnHead(bone('cabeza'), root, this.last.target, 0.75 * w, 0.8);
    for (const [n, sx] of [['oreja_d', 1], ['oreja_i', -1]] as const) {
      turnBone(bone(n), right, -0.3 * this.perk * w);
      const fwd = _w4.set(0, 0, -1).applyQuaternion(_bodyQ);
      turnBone(bone(n), fwd, sx * -0.18 * this.perk * w);
    }
    // Pata derecha a la empuñadura.
    const gripW = root.localToWorld(_w1.copy(this.grip)).clone();
    const poleD = new THREE.Vector3(0.7, -0.6, 0.3).applyQuaternion(_bodyQ);
    reachBones(bone('brazo_d'), bone('antebrazo_d'), this.socket!, gripW, poleD, w);
    // Caña: la cuerda baja según la curva; la normal de la curva, «hacia arriba» de la caña.
    const k = this.bend.length();
    const n = k > 1e-4 ? _w2.copy(this.bend).divideScalar(k) : _w2.set(0, 1, 0).addScaledVector(this.dir, -this.dir.y).normalize();
    const beta = Math.atan(k);
    const chord = _w3.copy(this.dir).multiplyScalar(Math.cos(beta)).addScaledVector(n, -Math.sin(beta)).normalize();
    const nrm = _w5.copy(n).multiplyScalar(Math.cos(beta)).addScaledVector(this.dir, Math.sin(beta)).normalize();
    const side = _w6.crossVectors(nrm, _w4.copy(chord).negate()).normalize();
    // Base de la caña en el cuerpo (side, nrm, −chord) por la inversa de la suya (ROD_SIDE, ROD_UP, −ROD_CHORD).
    _m3.makeBasis(side, nrm, _w4.copy(chord).negate());
    _m4.makeBasis(ROD_SIDE, ROD_UP, _w1.copy(ROD_CHORD).negate());
    _m3.multiply(_m4.transpose());
    _bq.setFromRotationMatrix(_m3);
    // Respecto al padre (la mano): quitar su giro en el espacio del gatito.
    const parent = rod.parent!;
    parent.getWorldQuaternion(_qa);
    root.getWorldQuaternion(_qb);
    _qa.premultiply(_qb.invert());
    const want = _qi2.copy(_qa).invert().multiply(_bq);
    rod.quaternion.slerp(want, w);
    this.setFlex(rod, true);
    this.bendGeometry(k * w);
    rod.updateMatrixWorld(true);
    // Pata izquierda: sobre la caña, un poco más abajo que la derecha; lanzando, suelta y abierta.
    const sock = this.socket!.getWorldPosition(new THREE.Vector3());
    const chordW = chord.clone().applyQuaternion(_bodyQ);
    const onRod = sock.addScaledVector(chordW, -0.075);
    const free = root.localToWorld(this.leftFree.clone());
    const target = free.lerp(onRod, this.leftOn);
    const poleI = new THREE.Vector3(-0.7, -0.6, 0.3).applyQuaternion(_bodyQ);
    reachBones(bone('brazo_i'), bone('antebrazo_i'), this.leftGrip!, target, poleI, w);
  }

  /** Pone (o quita) la geometría flexible en la caña (si otra herramienta ocupa la mano, no la toca). */
  private setFlex(rod: THREE.Mesh, on: boolean): void {
    if (on) {
      if (rod.geometry !== this.flex.geo) rod.geometry = this.flex.geo;
    } else if (rod.geometry === this.flex.geo) rod.geometry = heldRodGeometry() ?? toolGeometry('cana');
  }

  /** Curva la caña: flecha `k` (tangente del ángulo entre el tramo de la empuñadura y la cuerda). */
  private bendGeometry(k: number): void {
    const { geo, rest, u } = this.flex;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const amp = ROD_LEN * k;
    for (let i = 0; i < u.length; i++) {
      const d = amp * rodBow(u[i]!);
      arr[i * 3] = rest[i * 3]!;
      arr[i * 3 + 1] = rest[i * 3 + 1]! + ROD_UP.y * d;
      arr[i * 3 + 2] = rest[i * 3 + 2]! + ROD_UP.z * d;
    }
    pos.needsUpdate = true;
  }

  /** Curva aplicada ahora (tangente; pruebas). */
  get bendAmount(): number {
    return this.bend.length() * this.w;
  }

  /** Dirección del tramo de la empuñadura en el espacio del gatito (pruebas). */
  get rodDir(): THREE.Vector3 {
    return this.dir.clone();
  }

  dispose(): void {
    this.flex.geo.dispose();
    this.leftGrip?.removeFromParent();
  }
}

export class PlayerAvatar {
  readonly object = new THREE.Group();
  readonly rig: CharacterRig;
  private last: THREE.Vector3 | null = null;
  private measured = 0;
  private coat: string | null = null;
  /** Momento de recompensa: objeto que levanta sobre la cabezota y mezcla del gesto (0..1). */
  private trophy: THREE.Object3D | null = null;
  private cheer = 0;
  private cheerOn = false;
  private cheerT = 0;
  /** Gesto de la burbuja de pensamiento (`gesture`): niega, se encoge de hombros, jadea… */
  private gest: { kind: string; t: number } | null = null;
  /** Giros de los huesos antes del gesto (vuelven a ellos antes del clip del siguiente fotograma). */
  private readonly gestSaved = new Map<THREE.Object3D, THREE.Quaternion>();
  /** Gotitas de sudor (jadear) y lengüita (relamerse), creadas al primer uso. */
  private sweat: THREE.Mesh[] = [];
  private tongue: THREE.Mesh | null = null;
  /** Caña al hombro (0..1, suavizado) y la herramienta guardada por la charla. */
  private rodRest = 0;
  private toolObj: THREE.Object3D | null = null;
  /** Contorno de tinta de lo que lleva en la pata (la misma geometría). */
  private toolInk: THREE.Mesh | null = null;
  /** Objeto en la pata y mezcla (0..1) de la postura de llevarlo (sobre el clip) y de tenerlo derecho. */
  private heldId: ItemId | null = null;
  private carryW = 0;
  private uprightW = 0;
  private stepT = 0;
  /** Giros del brazo antes de la postura (vuelven a ellos antes del clip siguiente). */
  private readonly armSaved = new Map<THREE.Object3D, THREE.Quaternion>();
  /** Fundido por tramado (cámara pegada a la cabezota): ver `AvatarPose.fade`. */
  readonly dither: DitherFade;
  /** Pesca en tercera persona: la caña con las dos patas hacia el corcho (ver `RodPoser`). */
  readonly rodPoser: RodPoser;
  private rodLook: RodLook | null = null;
  /** Segundos desde el último `setRodLook` (si la pesca deja de avisar, la capa se va). */
  private rodLookAge = 0;

  constructor(readonly root: THREE.Group) {
    this.rig = new CharacterRig({ ...PLAYER_LOOK }, 7);
    this.rig.root.name = 'jugador';
    this.object.name = 'avatar-jugador';
    this.object.add(this.rig.root);
    // Contorno de tinta de lo que lleva en la pata (como el de los iconos y los muebles).
    const tool = this.rig.root.getObjectByName('herramienta') as THREE.Mesh | undefined;
    if (tool) {
      const ink = new THREE.Mesh(tool.geometry, outlineMaterial({ smooth: true }));
      ink.name = 'contorno-herramienta';
      ink.castShadow = false;
      ink.visible = false;
      tool.add(ink);
      this.toolInk = ink;
    }
    root.add(this.object);
    // La sombra redonda (calidad baja) se queda: marca dónde está el gatito aunque se desvanezca.
    this.dither = new DitherFade(this.object, (o) => o === this.rig.shadowBlob);
    this.rodPoser = new RodPoser(this.rig);
  }

  /** Estado de la pesca (lo pasa `FishingTool` cada fotograma; null al acabar). */
  setRodLook(look: RodLook | null): void {
    this.rodLook = look;
    this.rodLookAge = 0;
  }

  /** Punto delante del pecho (mundo) adonde llega el pez al sacarlo (tercera persona). */
  catchPoint(out: THREE.Vector3): THREE.Vector3 {
    return this.rodPoser.catchPoint(out);
  }

  /** Fundido aplicado ahora (0 entero .. 1 invisible; pruebas y escenas). */
  get fade(): number {
    return this.dither.value;
  }

  update(pose: AvatarPose, dtReal: number, visible: boolean): void {
    const dt = Math.min(0.1, Math.max(0, dtReal));
    this.object.visible = visible;
    this.dither.set(visible ? (pose.fade ?? 0) : 0);
    // abrigo
    const coat = pose.clothing ? (ITEMS[pose.clothing]?.color ?? '#3a5a40') : null;
    if (coat !== this.coat) {
      this.coat = coat;
      this.rig.applyLook({ ...this.rig.look, coat });
    }
    // velocidad: la que dé el controlador o la medida entre frames
    if (this.last && dt > 0) {
      const v = Math.hypot(pose.x - this.last.x, pose.z - this.last.z) / dt;
      this.measured += ((v > 30 ? 0 : v) - this.measured) * Math.min(1, dt * 10);
    }
    this.last = (this.last ?? new THREE.Vector3()).set(pose.x, pose.y, pose.z);
    const speed = pose.speed > 0 ? pose.speed : this.measured;

    let rp: RigPose = 'stand';
    let x = pose.x;
    let y = pose.y;
    let z = pose.z;
    let yaw = pose.yaw;
    let blanket: string | null = null;
    if (pose.sleeping) {
      rp = 'lie';
      if (pose.bed) {
        x = pose.bed.x;
        y = pose.bed.y;
        z = pose.bed.z;
        yaw = pose.bed.yaw;
        blanket = pose.bed.blanket ?? '#2a9d8f';
      } else {
        // en el suelo: los pies en la posición, el cuerpo hacia donde mira
        yaw = pose.yaw + Math.PI;
        y += 0.02;
      }
    } else if (!pose.onGround) rp = 'jump';
    else if (ACTION_POSE[pose.action]) rp = ACTION_POSE[pose.action]!;
    else rp = speed > 0.2 ? 'walk' : 'stand';
    // Celebrando: de pie, sin herramienta, con los bracitos en alto (ver `celebrate`).
    this.cheer += ((this.cheerOn ? 1 : 0) - this.cheer) * Math.min(1, dt * (this.cheerOn ? 10 : 7));
    if (!this.cheerOn && this.cheer < 0.01) this.cheer = 0;
    const cheering = this.cheer > 0.01 && !pose.sleeping;
    if (cheering) rp = 'stand';
    this.object.position.set(x, y, z);
    this.rig.root.rotation.y = yaw;
    // La capa de la pesca toca huesos que algunos clips no mueven: vuelven a su reposo antes del clip.
    if (visible) this.rodPoser.restore();
    for (const [b, q] of this.armSaved) b.quaternion.copy(q);
    this.armSaved.clear();
    this.restoreGesture();
    if (visible) this.rig.animate({ pose: rp, speed: cheering ? 0 : speed, tool: pose.sleeping || cheering ? null : (pose.tool as RigTool), blanket }, dt);
    if (visible) this.poseHeldTool(pose, rp, speed, cheering, dt);
    this.rodLookAge += dt;
    if (visible && this.toolObj) {
      const hasRod = pose.tool === 'cana' && !pose.sleeping && !cheering && !pose.stowTool;
      this.rodPoser.apply(hasRod && this.rodLookAge < 0.5 ? this.rodLook : null, this.toolObj as THREE.Mesh, this.object, dt, hasRod);
      this.syncInk(this.toolObj as THREE.Mesh);
    }
    this.cheerT += dt;
    if (visible && cheering) this.raiseArms(this.cheer);
    this.updateGesture(dt, visible && !cheering && !pose.sleeping && rp !== 'jump', x, y, z);
    if (this.trophy) {
      // Sobre la cabezota, con un saltito al aparecer y girando despacio.
      const pop = Math.min(1, this.cheerT / 0.25);
      const s = (0.4 + 0.6 * pop + Math.sin(Math.min(1, this.cheerT / 0.35) * Math.PI) * 0.18) * this.cheer;
      this.trophy.visible = visible && this.cheer > 0.05;
      this.trophy.scale.setScalar(Math.max(0.001, s));
      this.trophy.position.set(x, y + 1.64 + Math.sin(this.cheerT * 3.2) * 0.04, z);
      // De perfil a la cámara (que está delante del gatito) y meneándose; los objetos giran despacio.
      const spin = this.trophy.userData['spin'] === false ? Math.sin(this.cheerT * 2.2) * 0.35 : this.cheerT * 1.6;
      this.trophy.rotation.set(0, yaw + spin, Math.sin(this.cheerT * 3.1) * 0.14);
      if (!this.cheerOn && this.cheer <= 0.02) this.dropTrophy();
    }
  }

  /**
   * Lo que lleva en la pata, tras animar: pone su modelo (el de la mochila, a escala de juguete); en la
   * charla se guarda; de pie o andando lo lleva delante, a la derecha del cuerpo (la pata sube hasta
   * allí); usándolo, sigue a la pata del clip; la caña, sin apuntar, va al hombro e inclinada hacia
   * atrás, en vez de tiesa hacia delante atravesando las mesas.
   */
  private poseHeldTool(pose: AvatarPose, rp: RigPose, speed: number, cheering: boolean, dt: number): void {
    const mesh = (this.toolObj ?? (this.toolObj = this.rig.root.getObjectByName('herramienta') ?? null)) as THREE.Mesh | null;
    if (!mesh) return;
    const hands = !pose.sleeping && !cheering && !pose.stowTool;
    const id = pose.item ?? itemOfTool(pose.tool);
    mesh.visible = hands && (!!pose.tool || !!id);
    if (this.toolInk) this.toolInk.visible = outlinesOn();
    if (id !== this.heldId) {
      this.heldId = id;
      this.uprightW = 0;
    }
    if (pose.tool !== 'cana') this.rodRest = 0;
    if (!mesh.visible || !id || !mesh.parent) {
      this.carryW = 0;
      mesh.scale.setScalar(1);
      mesh.position.set(0, 0, 0);
      this.syncInk(mesh);
      return;
    }
    const easy = !pose.aiming && (rp === 'stand' || rp === 'walk' || rp === 'jump');
    if (pose.tool === 'cana') {
      mesh.scale.setScalar(1);
      mesh.position.set(0, 0, 0);
      const g = heldRodGeometry();
      // Con la pesca en marcha la geometría es la flexible (RodPoser): no se toca.
      if (g && mesh.geometry.name !== 'caña-flexible') mesh.geometry = g;
      this.rodRest += ((easy ? 1 : 0) - this.rodRest) * Math.min(1, dt * 8);
      this.carryW = 0;
      if (this.rodRest >= 0.01) {
        // Al hombro: hacia arriba y atrás (sobre el hombro derecho), algo abierta hacia fuera.
        this.turnHeld(mesh, _qb.setFromEuler(_eul.set(ROD_REST_PITCH, 0, ROD_REST_ROLL, 'ZYX')), this.rodRest);
      }
      this.syncInk(mesh);
      return;
    }
    const hold = holdOf(id);
    mesh.geometry = heldGeometry(id);
    mesh.scale.setScalar(hold.scale);
    // Las herramientas de mango usan el giro del clip (el mango del rig va hacia abajo: media vuelta).
    const handled = pose.tool === 'martillo' || pose.tool === 'llave' || pose.tool === 'gancho';
    mesh.quaternion.setFromEuler(_eul.set(1.1, 0, Math.PI, 'XYZ'));
    this.carryW += ((easy ? 1 : 0) - this.carryW) * Math.min(1, dt * 9);
    this.uprightW = handled ? this.carryW : 1;
    if (this.carryW > 0.01) this.raisePaw(mesh, hold, speed, dt);
    if (this.uprightW > 0.01) {
      // Comiendo o bebiendo, el objeto se inclina hacia la boca.
      const sip = pose.tool === null && rp === 'drink' ? 0.55 : 0;
      this.turnHeld(mesh, _qb.setFromEuler(_eul.set(hold.rot[0] + sip, hold.rot[1], hold.rot[2], 'YXZ')), this.uprightW);
    }
    mesh.position.set(-hold.at[0], -hold.at[1], -hold.at[2]).multiplyScalar(hold.scale).applyQuaternion(mesh.quaternion);
    mesh.updateMatrixWorld(true);
    this.syncInk(mesh);
  }

  /** Sube la pata derecha hasta donde se lleva el objeto (con un vaivén suave al andar). */
  private raisePaw(mesh: THREE.Object3D, hold: Hold, speed: number, dt: number): void {
    const model = this.rig.model;
    const arm = model?.object.getObjectByName('brazo_d');
    const fore = model?.object.getObjectByName('antebrazo_d');
    if (!arm || !fore) return;
    this.stepT += dt * Math.min(9, 2 + speed * 3);
    const k = Math.min(1, speed / 2);
    const root = this.rig.root;
    root.updateWorldMatrix(true, true);
    for (const b of [arm, fore]) this.armSaved.set(b, b.quaternion.clone());
    const sway = Math.sin(this.stepT);
    const at = root.localToWorld(new THREE.Vector3(hold.hand[0], hold.hand[1] + Math.abs(sway) * 0.018 * k + sway * 0.004, hold.hand[2] + sway * 0.022 * k));
    const pole = new THREE.Vector3(0.7, -0.75, 0.35).applyQuaternion(root.getWorldQuaternion(_qa));
    reachBones(arm, fore, mesh.parent!, at, pole, this.carryW);
  }

  /** Gira el objeto hacia `q` (espacio del gatito), mezclado `w` con el giro que tenga. */
  private turnHeld(mesh: THREE.Object3D, q: THREE.Quaternion, w: number): void {
    this.rig.root.updateWorldMatrix(true, true);
    // Giro del padre (la mano) en el espacio del gatito.
    mesh.parent!.getWorldQuaternion(_qa);
    this.rig.root.getWorldQuaternion(_qd);
    _qa.premultiply(_qd.invert());
    mesh.quaternion.slerp(_qa.invert().multiply(q), w);
    mesh.updateMatrixWorld(true);
  }

  private syncInk(mesh: THREE.Mesh): void {
    const ink = this.toolInk;
    if (!ink) return;
    if (ink.geometry !== mesh.geometry) ink.geometry = mesh.geometry;
    if (!mesh.geometry.getAttribute('outlineNormal')) ink.visible = false;
  }

  /** Caña al hombro (0..1; pruebas). */
  get rodRested(): number {
    return this.rodRest;
  }

  /**
   * Momento de recompensa: levanta los bracitos y enseña `obj` sobre la cabezota (o solo el gesto,
   * con null). `celebrate(false)` lo termina (el objeto se va con un fundido corto).
   */
  celebrate(on: boolean, obj: THREE.Object3D | null = null): void {
    this.cheerOn = on;
    if (on) {
      this.cheerT = 0;
      this.dropTrophy();
      if (obj) {
        this.trophy = obj;
        obj.visible = false;
        this.root.add(obj);
      }
    }
  }

  /**
   * Gesto del gatito (burbujas de pensamiento, game/thought.ts) sobre el clip, sin cortar la caminata
   * ni la pesca: 'no' niega con la cabezota, 'shrug' se encoge de hombros con las patitas abiertas,
   * 'pant' jadea encorvado con gotitas de sudor, 'belly' se frota la tripa y 'lick' se relame.
   */
  gesture(kind: string): void {
    if (!(kind in GESTURE_S)) return;
    this.gest = { kind, t: 0 };
  }

  /** Gesto en curso (pruebas y escenas). */
  get gesturing(): string | null {
    return this.gest?.kind ?? null;
  }

  private restoreGesture(): void {
    if (!this.gestSaved.size) return;
    for (const [b, q] of this.gestSaved) b.quaternion.copy(q);
    this.gestSaved.clear();
  }

  private updateGesture(dt: number, visible: boolean, x: number, y: number, z: number): void {
    const g = this.gest;
    if (g) g.t += dt;
    const dur = g ? GESTURE_S[g.kind]! : 0;
    if (g && g.t > dur) this.gest = null;
    const on = !!this.gest && visible;
    // (con el gatito desvaneciéndose delante de la cámara, ni gotas ni lengua sueltas en el aire)
    const solid = this.fade < 0.35;
    for (const d of this.sweat) d.visible = on && solid && g!.kind === 'pant';
    if (this.tongue) this.tongue.visible = on && solid && g!.kind === 'lick' && g!.t > 0.15 && g!.t < dur - 0.2;
    if (!on || !g) return;
    const model = this.rig.model;
    if (!model) return;
    const o = model.object;
    const bone = (n: string): THREE.Object3D | null => o.getObjectByName(n) ?? null;
    const t = g.t;
    // Entra y sale suave (sin tirones al empezar ni al acabar).
    const w = Math.min(1, t / 0.12) * Math.min(1, (dur - t) / 0.2);
    this.rig.root.updateMatrixWorld(true);
    this.rig.root.getWorldQuaternion(_qw);
    const up = _up.set(0, 1, 0).applyQuaternion(_qw);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(_qw);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(_qw);
    const save = (b: THREE.Object3D | null): THREE.Object3D | null => {
      if (b && !this.gestSaved.has(b)) this.gestSaved.set(b, b.quaternion.clone());
      return b;
    };
    const head = save(bone('cabeza'));
    const chest = save(bone('pecho'));
    switch (g.kind) {
      case 'no':
        // Tres meneos de cabezota que se apagan.
        if (head) turnBone(head, up, 0.5 * w * Math.sin(t * Math.PI * 2 * 2.6) * (1 - 0.5 * (t / dur)));
        break;
      case 'shrug': {
        if (head) turnBone(head, fwd, 0.22 * w);
        for (const [side, sx] of [['d', 1], ['i', -1]] as const) {
          const arm = save(bone(`brazo_${side}`));
          const fore = save(bone(`antebrazo_${side}`));
          const hand = bone(`mano_${side}`);
          if (!arm || !fore) continue;
          // Codos pegados y las palmas hacia arriba, abiertas: «¿y yo qué sé?».
          aimBone(arm, fore, new THREE.Vector3().copy(up).multiplyScalar(-0.75).addScaledVector(right, sx * 0.55).addScaledVector(fwd, 0.25).normalize(), w);
          if (hand) aimBone(fore, hand, new THREE.Vector3().copy(up).multiplyScalar(0.35).addScaledVector(right, sx * 0.85).addScaledVector(fwd, 0.45).normalize(), w);
        }
        break;
      }
      case 'pant': {
        // Encorvado y resoplando: el pecho sube y baja deprisa, la cabezota cae un poco.
        const breath = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 3.2);
        if (chest) turnBone(chest, right, -(0.28 + 0.1 * breath) * w);
        if (head) turnBone(head, right, -(0.12 + 0.08 * breath) * w);
        this.placeSweat(x, y, z, t);
        break;
      }
      case 'belly': {
        if (head) turnBone(head, right, -0.3 * w);
        const arm = save(bone('brazo_d'));
        const fore = save(bone('antebrazo_d'));
        const hand = bone('mano_d');
        if (arm && fore) {
          // La patita derecha a la tripa, en circulitos.
          const c = t * Math.PI * 2 * 1.6;
          aimBone(arm, fore, new THREE.Vector3().copy(up).multiplyScalar(-0.8).addScaledVector(fwd, 0.55).addScaledVector(right, 0.08).normalize(), w);
          if (hand) aimBone(fore, hand, new THREE.Vector3().copy(right).multiplyScalar(-0.85 + 0.15 * Math.cos(c)).addScaledVector(fwd, 0.35).addScaledVector(up, 0.15 * Math.sin(c)).normalize(), w);
        }
        break;
      }
      case 'lick': {
        // Cabezota arriba, relamiéndose (la lengüita asoma y se esconde).
        if (head) turnBone(head, right, (0.22 + 0.06 * Math.sin(t * Math.PI * 2 * 3)) * w);
        this.placeTongue(t);
        break;
      }
    }
  }

  /** Frente y derecha del gatito en coordenadas del barco (donde viven las gotitas y la lengua). */
  private localAxes(): { fx: number; fz: number; rx: number; rz: number } {
    const yaw = this.rig.root.rotation.y;
    return { fx: -Math.sin(yaw), fz: -Math.cos(yaw), rx: Math.cos(yaw), rz: -Math.sin(yaw) };
  }

  /** Gotitas de sudor que saltan de la cabezota hacia los lados y caen (jadear). */
  private placeSweat(x: number, y: number, z: number, t: number): void {
    if (!this.sweat.length) {
      const geo = new THREE.SphereGeometry(0.045, 10, 8);
      geo.scale(1, 1.45, 1);
      const mat = new THREE.MeshBasicMaterial({ color: 0x8fdcff });
      for (let i = 0; i < 3; i++) {
        const m = new THREE.Mesh(geo, mat);
        m.name = 'sudor';
        m.renderOrder = 5;
        this.root.add(m);
        this.sweat.push(m);
      }
    }
    const ax = this.localAxes();
    this.sweat.forEach((d, i) => {
      const u = (t * 1.6 + i / 3) % 1;
      const side = i === 1 ? -1 : 1;
      const out = side * (0.22 + 0.18 * u);
      const ahead = i === 2 ? 0.1 : -0.05;
      d.position.set(x + ax.rx * out + ax.fx * ahead, y + 1.42 + 0.22 * u - 0.6 * u * u, z + ax.rz * out + ax.fz * ahead);
      d.scale.setScalar(Math.max(0.2, 1 - u * 0.6));
    });
  }

  /** Lengüita rosa delante de la boca (relamerse). */
  private placeTongue(t: number): void {
    const model = this.rig.model;
    if (!model) return;
    if (!this.tongue) {
      const geo = new THREE.SphereGeometry(0.05, 10, 8);
      geo.scale(1, 0.45, 0.8);
      this.tongue = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff7f9c }));
      this.tongue.name = 'lengua';
      // enganchada a la boca: sigue a la cabezota cuando la levanta
      model.socket('mouth').add(this.tongue);
    }
    const peek = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 3);
    this.tongue.position.set(0, 0.012 - 0.014 * peek, -0.012 * peek);
    this.tongue.scale.setScalar(0.6 + 0.5 * peek);
  }

  /** ¿Está celebrando (pruebas)? */
  get celebrating(): boolean {
    return this.cheerOn;
  }

  private dropTrophy(): void {
    if (!this.trophy) return;
    this.trophy.removeFromParent();
    this.trophy.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry?.dispose();
    });
    this.trophy = null;
  }

  /** Bracitos en alto (huesos del modelo de Blender; el rig procedimental no lo hace). */
  private raiseArms(w: number): void {
    const model = this.rig.model;
    if (!model) return;
    const o = model.object;
    o.updateMatrixWorld(true);
    this.object.getWorldQuaternion(_qw);
    _up.set(0, 1, 0).applyQuaternion(_qw);
    const fwd = _want.set(0, 0, -1).applyQuaternion(_qw).clone();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(_qw);
    for (const [side, sx] of [['d', 1], ['i', -1]] as const) {
      const arm = o.getObjectByName(`brazo_${side}`);
      const fore = o.getObjectByName(`antebrazo_${side}`);
      const hand = o.getObjectByName(`mano_${side}`);
      if (!arm || !fore) continue;
      // «¡Tachán!»: bracitos en V hacia arriba y a los lados (con la cabezota chibi, hacia arriba
      // del todo quedarían escondidos detrás de ella).
      const dir = new THREE.Vector3().copy(_up).multiplyScalar(0.62).addScaledVector(right, sx * 0.85).addScaledVector(fwd, 0.22).normalize();
      aimBone(arm, fore, dir, w);
      if (hand) aimBone(fore, hand, dir.addScaledVector(_up, 0.9).normalize(), w);
    }
  }

  dispose(): void {
    this.dropTrophy();
    for (const m of [...this.sweat, this.tongue]) {
      if (!m) continue;
      m.removeFromParent();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.sweat = [];
    this.tongue = null;
    this.rodPoser.dispose();
    this.dither.dispose();
    this.rig.dispose();
    this.object.removeFromParent();
  }
}
