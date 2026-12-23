/**
 * [AGENTE render-ship] Personaje del jugador visible en tercera persona (mismo estilo que los
 * habitantes): herramienta en la mano según `pose.tool`, caminar/correr, salto, dormir
 * tumbado, acciones (martillo, lanzar el gancho/caña, recoger, cubo) y abrigo si lo lleva.
 */
import * as THREE from 'three';
import type { ToolKind } from '../data/items';
import { ITEMS } from '../data/items';
import { CharacterRig, type CharacterLook, type RigPose, type RigTool } from './ship/character';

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
  /** Caña al hombro (0..1, suavizado) y la herramienta guardada por la charla. */
  private rodRest = 0;
  private toolObj: THREE.Object3D | null = null;
  private toolStowed = false;
  /** Fundido por tramado (cámara pegada a la cabezota): ver `AvatarPose.fade`. */
  readonly dither: DitherFade;

  constructor(readonly root: THREE.Group) {
    this.rig = new CharacterRig({ ...PLAYER_LOOK }, 7);
    this.rig.root.name = 'jugador';
    this.object.name = 'avatar-jugador';
    this.object.add(this.rig.root);
    root.add(this.object);
    // La sombra redonda (calidad baja) se queda: marca dónde está el gatito aunque se desvanezca.
    this.dither = new DitherFade(this.object, (o) => o === this.rig.shadowBlob);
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
    if (visible) this.rig.animate({ pose: rp, speed: cheering ? 0 : speed, tool: pose.sleeping || cheering ? null : (pose.tool as RigTool), blanket }, dt);
    if (visible) this.poseHeldTool(pose, rp, dt);
    this.cheerT += dt;
    if (visible && cheering) this.raiseArms(this.cheer);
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
   * Herramienta en la mano tras animar: en la charla se guarda; la caña, sin apuntar, va al hombro e
   * inclinada hacia atrás (de pie o andando), en vez de tiesa hacia delante atravesando las mesas.
   */
  private poseHeldTool(pose: AvatarPose, rp: RigPose, dt: number): void {
    const mesh = this.toolObj ?? (this.toolObj = this.rig.root.getObjectByName('herramienta') ?? null);
    if (!mesh) return;
    if (pose.stowTool && pose.tool) {
      if (mesh.visible) {
        mesh.visible = false;
        this.toolStowed = true;
      }
      return;
    }
    if (this.toolStowed) {
      this.toolStowed = false;
      mesh.visible = !!pose.tool && !pose.sleeping;
    }
    const rest = pose.tool === 'cana' && !pose.aiming && !pose.sleeping && (rp === 'stand' || rp === 'walk' || rp === 'jump') ? 1 : 0;
    this.rodRest += (rest - this.rodRest) * Math.min(1, dt * 8);
    if (pose.tool !== 'cana') this.rodRest = 0;
    if (this.rodRest < 0.01 || !mesh.parent) return;
    this.rig.root.updateWorldMatrix(true, true);
    // Giro del padre (la mano) en el espacio del gatito.
    mesh.parent.getWorldQuaternion(_qa);
    this.rig.root.getWorldQuaternion(_qb);
    _qa.premultiply(_qb.invert());
    // Al hombro: hacia arriba y atrás (sobre el hombro derecho), algo abierta hacia fuera.
    _qb.setFromEuler(_eul.set(ROD_REST_PITCH, 0, ROD_REST_ROLL, 'ZYX'));
    const want = _qa.invert().multiply(_qb);
    mesh.quaternion.slerp(want, this.rodRest);
    mesh.updateMatrixWorld(true);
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
    this.dither.dispose();
    this.rig.dispose();
    this.object.removeFromParent();
  }
}
