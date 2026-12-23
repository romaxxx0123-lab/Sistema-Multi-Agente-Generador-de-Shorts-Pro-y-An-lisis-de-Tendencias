/**
 * [AGENTE game-player] EFECTOS DE LAS HERRAMIENTAS en el mundo (marco de la escena = océano):
 *  - `Rope`: cuerda/sedal como `THREE.Line` con catenaria aproximada y vibración.
 *  - `Particles`: gotas, astillas y chispas low-poly (InstancedMesh) con gravedad.
 *  - `Ripples`: ondas que se abren sobre el agua al caer algo.
 *  - Mallas sueltas: garfio volando, corcho flotando y pez capturado.
 *
 * Todo se crea una vez y se reutiliza (sin asignaciones por frame).
 */
import * as THREE from 'three';
import { PALETTE } from '../../render/palette';
import { GeoBuilder } from '../../render/ship/geo';
import { buildBobber, buildFish, buildGrapnel } from './models';

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _box = new THREE.Box3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

/* ------------------------------------------------------------------ */
/* Cuerda                                                              */
/* ------------------------------------------------------------------ */

/** ¿Son finitas las tres coordenadas? */
export function finiteVec(v: { x: number; y: number; z: number }): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

export class Rope {
  readonly line: THREE.Line;
  private readonly pos: Float32Array;
  private t = 0;
  /** La última vez se tendió con puntos válidos (si no, no se dibuja). */
  private valid = false;
  private wantVisible = false;

  constructor(
    parent: THREE.Object3D,
    color: THREE.ColorRepresentation,
    readonly segments = 28,
  ) {
    this.pos = new Float32Array((segments + 1) * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    // Se actualiza cada frame: la esfera envolvente se mantiene a mano (three.js la calcularía
    // una sola vez, en el primer dibujo, para ordenar los objetos).
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    this.line = new THREE.Line(g, new THREE.LineBasicMaterial({ color }));
    this.line.name = 'cuerda';
    this.line.frustumCulled = false;
    this.line.visible = false;
    this.line.renderOrder = 3;
    parent.add(this.line);
  }

  /** Solo se muestra una vez tendida con puntos válidos. */
  set visible(v: boolean) {
    this.line.visible = v && this.valid;
    this.wantVisible = v;
  }

  get visible(): boolean {
    return this.line.visible;
  }

  /**
   * Tiende la cuerda de `a` a `b` (coordenadas de mundo). `sag` = flecha en el centro (m),
   * `wobble` = amplitud de vibración lateral (m), `dt` para animarla.
   */
  set(a: THREE.Vector3, b: THREE.Vector3, sag: number, wobble = 0, dt = 0): boolean {
    // Un extremo no finito (mano sin anclaje, resto desaparecido…) no debe llegar a la geometría.
    if (!finiteVec(a) || !finiteVec(b)) {
      this.valid = false;
      this.line.visible = false;
      return false;
    }
    if (!Number.isFinite(sag)) sag = 0;
    if (!Number.isFinite(wobble)) wobble = 0;
    if (Number.isFinite(dt)) this.t += dt;
    const n = this.segments;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const hl = Math.hypot(dx, dz) || 1;
    // Perpendicular horizontal para la vibración.
    const px = -dz / hl;
    const pz = dx / hl;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const bow = 4 * u * (1 - u);
      const w = wobble ? Math.sin(u * Math.PI * 3 + this.t * 22) * wobble * bow : 0;
      this.pos[i * 3] = a.x + dx * u + px * w;
      this.pos[i * 3 + 1] = a.y + (b.y - a.y) * u - sag * bow;
      this.pos[i * 3 + 2] = a.z + dz * u + pz * w;
    }
    const geo = this.line.geometry;
    const attr = geo.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    _box.setFromArray(this.pos);
    geo.boundingBox!.copy(_box);
    _box.getBoundingSphere(geo.boundingSphere!);
    this.valid = true;
    this.line.visible = this.wantVisible;
    return true;
  }

  dispose(): void {
    this.line.removeFromParent();
    this.line.geometry.dispose();
    (this.line.material as THREE.Material).dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Partículas                                                          */
/* ------------------------------------------------------------------ */

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  size: number;
  gravity: number;
  /** Se detienen al llegar a esta altura (agua, suelo) o -Infinity. */
  floor: number;
  r: number;
  g: number;
  b: number;
}

export interface BurstOptions {
  count: number;
  color: THREE.ColorRepresentation;
  /** Color alternativo (se mezcla al azar). */
  color2?: THREE.ColorRepresentation;
  speed: number;
  /** Velocidad vertical extra (m/s). */
  up?: number;
  /** Dirección principal (se suma a la dispersión). */
  dir?: THREE.Vector3;
  spread?: number;
  life?: number;
  size?: number;
  gravity?: number;
  floor?: number;
}

export class Particles {
  readonly mesh: THREE.InstancedMesh;
  private readonly list: Particle[] = [];

  constructor(
    parent: THREE.Object3D,
    readonly max = 220,
  ) {
    const geo = new THREE.OctahedronGeometry(1, 0);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    // Esfera fija: three.js no la recalcula a partir de matrices que cambian cada frame.
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.mesh.name = 'particulas-herramientas';
    parent.add(this.mesh);
  }

  burst(at: THREE.Vector3, o: BurstOptions): void {
    if (!finiteVec(at) || !(o.count > 0)) return;
    if (o.dir && !finiteVec(o.dir)) o = { ...o, dir: undefined };
    const c1 = new THREE.Color(o.color);
    const c2 = new THREE.Color(o.color2 ?? o.color);
    for (let i = 0; i < o.count; i++) {
      if (this.list.length >= this.max) this.list.shift();
      const a = Math.random() * Math.PI * 2;
      const sp = o.speed * (0.4 + Math.random() * 0.8);
      const spread = o.spread ?? 1;
      const k = Math.random();
      _c.copy(c1).lerp(c2, k);
      const life = Math.max(0.02, (Number.isFinite(o.life) ? o.life! : 0.7) * (0.6 + Math.random() * 0.6));
      this.list.push({
        x: at.x,
        y: at.y,
        z: at.z,
        vx: Math.cos(a) * sp * spread + (o.dir?.x ?? 0),
        vy: (o.up ?? 0) * (0.6 + Math.random() * 0.7) + (Math.random() - 0.3) * sp * spread + (o.dir?.y ?? 0),
        vz: Math.sin(a) * sp * spread + (o.dir?.z ?? 0),
        life,
        max: life,
        size: (o.size ?? 0.05) * (0.6 + Math.random() * 0.8),
        gravity: o.gravity ?? 9.8,
        floor: o.floor ?? -Infinity,
        r: _c.r,
        g: _c.g,
        b: _c.b,
      });
    }
  }

  update(dt: number): void {
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.list.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
        this.list.splice(i, 1);
        continue;
      }
      if (p.y < p.floor) {
        p.y = p.floor;
        p.vy = 0;
        p.vx *= 0.5;
        p.vz *= 0.5;
        p.life = Math.min(p.life, 0.12);
      }
    }
    for (const p of this.list) {
      if (n >= this.max) break;
      const s = p.size * Math.min(1, (p.life / p.max) * 2.5);
      _q.set(0, 0, 0, 1);
      _m.compose(_v.set(p.x, p.y, p.z), _q, _s.set(s, s, s));
      this.mesh.setMatrixAt(n, _m);
      this.mesh.setColorAt(n, _c.setRGB(p.r, p.g, p.b));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  get active(): number {
    return this.list.length;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Ondas sobre el agua                                                 */
/* ------------------------------------------------------------------ */

export class Ripples {
  private readonly rings: { mesh: THREE.Mesh; t: number; dur: number; size: number }[] = [];
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly geo: THREE.RingGeometry;

  constructor(parent: THREE.Object3D, count = 6) {
    this.geo = new THREE.RingGeometry(0.82, 1, 24);
    this.geo.rotateX(-Math.PI / 2);
    this.mat = new THREE.MeshBasicMaterial({ color: PALETTE.foam, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.geo, this.mat.clone());
      mesh.visible = false;
      mesh.renderOrder = 4;
      mesh.name = 'onda';
      parent.add(mesh);
      this.rings.push({ mesh, t: 1, dur: 1, size: 1 });
    }
  }

  spawn(at: THREE.Vector3, size = 1, dur = 0.9): void {
    if (!finiteVec(at) || !(size > 0) || !(dur > 0)) return;
    let r = this.rings[0]!;
    for (const x of this.rings) if (x.t / x.dur > r.t / r.dur) r = x;
    r.t = 0;
    r.dur = dur;
    r.size = size;
    r.mesh.position.copy(at);
    r.mesh.visible = true;
  }

  update(dt: number): void {
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt;
      const u = r.t / r.dur;
      if (u >= 1) {
        r.mesh.visible = false;
        continue;
      }
      const s = r.size * (0.25 + u * 1.1);
      r.mesh.scale.set(s, 1, s);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - u);
    }
  }

  dispose(): void {
    for (const r of this.rings) {
      r.mesh.removeFromParent();
      (r.mesh.material as THREE.Material).dispose();
    }
    this.geo.dispose();
    this.mat.dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Mallas sueltas                                                      */
/* ------------------------------------------------------------------ */

function solid(build: (b: GeoBuilder) => void, mat: THREE.Material, name: string): THREE.Mesh {
  const b = new GeoBuilder();
  build(b);
  const m = new THREE.Mesh(b.build(), mat);
  m.name = name;
  m.castShadow = true;
  m.visible = false;
  return m;
}

/** Contenedor de todos los efectos de herramientas (vive en la escena). */
/**
 * Bocadillo «!» de cartoon (círculo amarillo con borde oscuro) para avisos en el mundo, como la
 * picada de la caña. En Node (pruebas) no hay lienzo: el sprite queda sin textura, igual de visible
 * para la lógica.
 */
function alertTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  if (!g) return null;
  // Sombra caída, globo con piquito, borde grueso oscuro y brillo arriba a la izquierda.
  const bubble = (dx: number, dy: number): void => {
    g.beginPath();
    g.arc(64 + dx, 56 + dy, 44, 0, Math.PI * 2);
    g.moveTo(50 + dx, 94 + dy);
    g.lineTo(64 + dx, 122 + dy);
    g.lineTo(78 + dx, 94 + dy);
    g.closePath();
  };
  g.fillStyle = 'rgba(38,22,10,0.35)';
  bubble(0, 5);
  g.fill();
  g.fillStyle = '#ffd84d';
  g.strokeStyle = '#3b2414';
  g.lineWidth = 9;
  g.lineJoin = 'round';
  bubble(0, 0);
  g.stroke();
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.beginPath();
  g.ellipse(46, 36, 13, 8, -0.6, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#3b2414';
  g.beginPath();
  g.roundRect(55, 24, 18, 42, 9);
  g.fill();
  g.beginPath();
  g.arc(64, 80, 10, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class ToolEffects {
  readonly root = new THREE.Group();
  readonly particles: Particles;
  readonly ripples: Ripples;
  readonly hookRope: Rope;
  readonly fishLine: Rope;
  /** Garfio en vuelo (escala visible desde lejos). */
  readonly grapnel: THREE.Mesh;
  /** Corcho flotando. */
  readonly bobber: THREE.Mesh;
  /** Pez saliendo del agua. */
  readonly fish: THREE.Mesh;
  /** Bocadillo «!» sobre el corcho cuando pica (ver FishingTool.late). */
  readonly alert: THREE.Sprite;
  /** Diana en el agua: dónde caerá el garfio (verde = lo engancha). */
  readonly marker: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  /**
   * Aro tenue en el agua donde cae corto el garfio (resto fuera del alcance del cabo): marca hasta
   * dónde llega el cabo y se apaga en ~1 s (lo mueve `HookTool.late` con `setReach`).
   */
  readonly reach: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  /** Flecha que flota sobre la diana (hija del aro). */
  private markerPin: THREE.Mesh | null = null;
  private markerT = 0;
  private readonly mat = new THREE.MeshLambertMaterial({ vertexColors: true });

  constructor(scene: THREE.Object3D) {
    this.root.name = 'efectos-herramientas';
    scene.add(this.root);
    this.particles = new Particles(this.root);
    this.ripples = new Ripples(this.root);
    this.hookRope = new Rope(this.root, PALETTE.rope);
    this.fishLine = new Rope(this.root, '#f1f5f2', 22);
    this.grapnel = solid((b) => buildGrapnel(b, 2.2), this.mat, 'garfio-lanzado');
    this.bobber = solid((b) => buildBobber(b, 2.4), this.mat, 'corcho');
    this.fish = solid((b) => buildFish(b, '#8ecae6', '#e8f4f2', 2.2), this.mat, 'pez-capturado');
    const tex = alertTexture();
    this.alert = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: tex ? 0xffffff : 0xffd84d, transparent: true, depthWrite: false, fog: false }));
    this.alert.name = 'aviso-picada';
    this.alert.visible = false;
    this.alert.renderOrder = 5;
    this.root.add(this.grapnel, this.bobber, this.fish, this.alert);
    // Diana: aro sobre el agua que se ve siempre (sin que lo tapen las crestas), con un punto en el
    // centro y una flecha que flota encima señalando dónde caerá el garfio.
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.9, 32), new THREE.MeshBasicMaterial({ color: 0xffe070, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false, side: THREE.DoubleSide, fog: false, toneMapped: false }));
    this.marker.geometry.rotateX(-Math.PI / 2);
    this.marker.name = 'diana-garfio';
    this.marker.visible = false;
    this.marker.renderOrder = 6;
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.16, 16), this.marker.material);
    dot.geometry.rotateX(-Math.PI / 2);
    dot.name = 'diana-punto';
    dot.renderOrder = 6;
    const pin = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.5, 4), this.marker.material);
    pin.geometry.rotateX(Math.PI);
    pin.name = 'diana-flecha';
    pin.position.y = 1.15;
    pin.renderOrder = 6;
    this.markerPin = pin;
    this.marker.add(dot, pin);
    this.root.add(this.marker);
    // Con prueba de profundidad (como las ondas): las olas lo cortan un poco y nunca se ve a través del casco.
    this.reach = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: PALETTE.foam, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.reach.geometry.rotateX(-Math.PI / 2);
    this.reach.name = 'alcance-garfio';
    this.reach.visible = false;
    this.reach.renderOrder = 4;
    this.root.add(this.reach);
  }

  /**
   * Aro del alcance máximo del garfio corto en `at` (agua, coordenadas del océano), de radio `radius`
   * m y con intensidad `k` (0..1: se apaga con el tiempo). Null o k ≤ 0: oculto.
   */
  setReach(at: { x: number; y: number; z: number } | null, radius = 1.3, k = 1): void {
    const m = this.reach;
    const a = Number.isFinite(k) ? Math.max(0, Math.min(1, k)) : 0;
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y) || !Number.isFinite(at.z) || a <= 0.02) {
      m.visible = false;
      return;
    }
    m.visible = true;
    m.position.set(at.x, at.y + 0.06, at.z);
    // Aparece de golpe y se abre un poco mientras se apaga.
    const r = Math.max(0.3, Number.isFinite(radius) ? radius : 1.3) * (1 + 0.12 * (1 - a));
    m.scale.set(r, 1, r);
    m.material.opacity = 0.6 * a;
  }

  /**
   * Coloca la diana del garfio (null = oculta). `ok`: el garfio engancharía el resto. `vis` (0..1):
   * cuánto se ve desde la cámara (Interaction.waterVisibility): sin prueba de profundidad, si el
   * barco la tapa no se dibuja y si asoma a medias se atenúa (nunca se ve a través del casco).
   */
  setMarker(at: { x: number; y: number; z: number } | null, ok: boolean, size = 1, vis = 1): void {
    const m = this.marker;
    const k = Number.isFinite(vis) ? Math.max(0, Math.min(1, vis)) : 1;
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y) || !Number.isFinite(at.z) || k <= 0.05) {
      m.visible = false;
      return;
    }
    m.visible = true;
    m.position.set(at.x, at.y + 0.12, at.z);
    const s = Math.max(0.5, Math.min(3, Number.isFinite(size) ? size : 1)) * (1 + 0.08 * Math.sin(this.markerT * 7));
    m.scale.set(s, 1, s);
    m.rotation.y = this.markerT * 0.8;
    // La flecha no se estira con el aro y sube y baja un poco.
    if (this.markerPin) {
      this.markerPin.scale.set(1 / s, 1, 1 / s);
      this.markerPin.position.y = 1.1 + Math.sin(this.markerT * 4) * 0.12;
    }
    m.material.color.set(ok ? 0x6fe04a : 0xff8a6e);
    m.material.opacity = (ok ? 0.95 : 0.75) * k * k;
  }

  update(dt: number): void {
    if (Number.isFinite(dt)) this.markerT += dt;
    this.particles.update(dt);
    this.ripples.update(dt);
  }

  /** Oculta todo (cambio de partida). */
  hideAll(): void {
    this.hookRope.visible = false;
    this.fishLine.visible = false;
    this.grapnel.visible = false;
    this.bobber.visible = false;
    this.fish.visible = false;
    this.alert.visible = false;
    this.marker.visible = false;
    this.reach.visible = false;
  }

  dispose(): void {
    this.particles.dispose();
    this.ripples.dispose();
    this.hookRope.dispose();
    this.fishLine.dispose();
    for (const m of [this.grapnel, this.bobber, this.fish]) {
      m.removeFromParent();
      m.geometry.dispose();
    }
    this.mat.dispose();
    this.alert.material.map?.dispose();
    this.alert.material.dispose();
    this.alert.removeFromParent();
    for (const c of this.marker.children) (c as THREE.Mesh).geometry?.dispose();
    this.marker.geometry.dispose();
    this.marker.material.dispose();
    this.marker.removeFromParent();
    this.reach.geometry.dispose();
    this.reach.material.dispose();
    this.reach.removeFromParent();
    this.root.removeFromParent();
  }
}
