/**
 * MINIATURAS 3D DE LOS MÓDULOS para la barra del modo construcción (como los catálogos de
 * Townscaper o Happy Home): cada módulo se pinta una vez, como un diorama pequeño (suelo, dos
 * paredes cortadas si es una habitación y sus muebles con los MISMOS modelos que ShipView, de
 * `propModel`; la escalera, con la geometría del fantasma), con luz cartoon y fondo transparente.
 *
 *  - `ThumbCache` guarda la imagen de cada tipo (data URL) y hace las pendientes poco a poco
 *    (`pump`, una o dos por frame), así entrar en el modo no tironea. Al vaciar la cola suelta el
 *    contexto WebGL propio; si vuelven a pedirle algo, lo crea otra vez.
 *  - Si no hay WebGL (o falla al crear el contexto o al pintar), la caché lo recuerda y devuelve
 *    null: la interfaz se queda con el icono del módulo, que es la alternativa de siempre.
 *  - La fábrica del pintor se inyecta (los tests usan uno falso, sin navegador).
 */
import * as THREE from 'three';
import { moduleDef } from '../data/modules';
import { CELL } from '../sim/constants';
import { cellMin, footprintSize, localToShip, localYaw, previewModule } from '../sim/ship';
import { propModel, type PropModel } from '../render/ship/props';
import { roomStyle } from '../render/ship/styles';
import { buildGhostGeometry } from './ghost';

/** Tamaño de la imagen (el doble de lo que ocupa en la barra, para que se vea nítida). */
export const THUMB_W = 200;
export const THUMB_H = 144;

/** Pinta la imagen de un tipo de módulo. */
export interface ThumbRenderer {
  /** URL de la imagen, o null si ese módulo no se pudo pintar. */
  render(type: string): string | null;
  /** Suelta el contexto WebGL y los materiales. */
  dispose(): void;
}

/** Crea el pintor; null (o una excepción) si no hay WebGL. */
export type ThumbFactory = () => ThumbRenderer | null;

export class ThumbCache {
  /** Imagen de cada tipo ya intentado (null: se intentó y no se pudo; se usa el icono). */
  private readonly urls = new Map<string, string | null>();
  private readonly queue: string[] = [];
  private renderer: ThumbRenderer | null = null;
  private failed = false;
  /** Veces que se ha creado el pintor (para pruebas y depuración). */
  created = 0;

  constructor(private readonly factory: ThumbFactory = createThumbRenderer) {}

  /** Sin WebGL: no habrá miniaturas (la interfaz usa los iconos). */
  get unavailable(): boolean {
    return this.failed;
  }

  /** Miniaturas por hacer. */
  get pending(): number {
    return this.queue.length;
  }

  /** Imagen del tipo si ya está; si no, la encola y devuelve null (de momento, el icono). */
  get(type: string): string | null {
    const url = this.urls.get(type);
    if (url !== undefined) return url;
    if (!this.failed && !this.queue.includes(type)) this.queue.push(type);
    return null;
  }

  /** Encola varios tipos (por adelantado, para que estén al abrir su categoría). */
  request(types: Iterable<string>): void {
    for (const t of types) this.get(t);
  }

  /**
   * Hace hasta `max` miniaturas pendientes y devuelve cuántas terminó (con imagen o sin ella), para
   * que la interfaz las ponga. Al vaciar la cola suelta el contexto WebGL.
   */
  pump(max = 1): number {
    if (this.failed || !this.queue.length) return 0;
    if (!this.renderer) {
      let r: ThumbRenderer | null = null;
      try {
        r = this.factory();
      } catch {
        r = null;
      }
      if (!r) {
        // Sin WebGL: se queda con los iconos y no lo vuelve a intentar.
        this.failed = true;
        this.queue.length = 0;
        return 0;
      }
      this.renderer = r;
      this.created++;
    }
    let done = 0;
    while (done < max && this.queue.length) {
      const type = this.queue.shift()!;
      if (this.urls.has(type)) continue;
      let url: string | null = null;
      try {
        url = this.renderer.render(type);
      } catch {
        url = null;
      }
      this.urls.set(type, url);
      done++;
    }
    if (!this.queue.length) this.release();
    return done;
  }

  /** Suelta el pintor (las imágenes hechas se conservan). */
  release(): void {
    this.renderer?.dispose();
    this.renderer = null;
  }

  dispose(): void {
    this.release();
    this.urls.clear();
    this.queue.length = 0;
  }
}

/* ------------------------------------------------------------------ */
/* Diorama de un módulo                                                */
/* ------------------------------------------------------------------ */

interface DioramaMats {
  solid: THREE.Material;
  glass: THREE.Material;
  glow: THREE.Material;
}

/** Suelo de cubierta para lo que va al aire libre. */
const DECK = '#d9b382';
const DECK_EDGE = '#a8794a';
/** Altura de las paredes cortadas del diorama. */
const CUT_WALL_H = 1.35;

function addMesh(parent: THREE.Object3D, geo: THREE.BufferGeometry | null | undefined, mat: THREE.Material, x = 0, y = 0, z = 0, yaw = 0): THREE.Mesh | null {
  if (!geo || !geo.getAttribute('position')) return null;
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.y = yaw;
  parent.add(m);
  return m;
}

/** Piezas articuladas en su sitio de reposo (grúa: torreta, pluma y brazo; radar: antena). */
function addParts(proxy: THREE.Object3D, model: PropModel, mat: THREE.Material): void {
  const a = model.anchors;
  const p = model.parts;
  if (p.turret) {
    const turret = new THREE.Group();
    turret.position.copy(a.turret ?? new THREE.Vector3(0, 1, 0));
    proxy.add(turret);
    addMesh(turret, p.turret, mat);
    const drum = addMesh(turret, p.drum, mat);
    if (drum && a.drum) drum.position.copy(a.drum);
    addMesh(turret, p.ram, mat);
    const boom = new THREE.Group();
    boom.position.copy(a.boomPivot ?? new THREE.Vector3(0, 0.85, -0.18));
    turret.add(boom);
    addMesh(boom, p.boom, mat);
    const jib = new THREE.Group();
    jib.position.copy(a.boomTip ?? new THREE.Vector3(0, 0, -2));
    boom.add(jib);
    addMesh(jib, p.jib, mat);
    addMesh(proxy, p.hook, mat);
  }
  if (p.antenna) {
    const ant = addMesh(proxy, p.antenna, mat);
    if (ant) ant.position.copy(a.antenna ?? new THREE.Vector3(0, 2.2, 0));
  }
}

/**
 * Diorama de un tipo de módulo: suelo, paredes del fondo cortadas (habitaciones) y muebles con los
 * modelos del barco. Devuelve el grupo y lo que hay que liberar después (no las geometrías de
 * `propModel`, que están en su caché y las comparte ShipView).
 */
export function buildDiorama(type: string, mats: DioramaMats): { group: THREE.Group; own: { dispose(): void }[] } {
  const def = moduleDef(type);
  const width = Math.max(3, def.size[1]);
  const preview = previewModule(type, 0, 0, 0, 0);
  const [fw, fd] = footprintSize(def, 0);
  const o = cellMin(0, 0, width);
  const W = fw * CELL;
  const D = fd * CELL;
  const group = new THREE.Group();
  const own: { dispose(): void }[] = [];
  const style = roomStyle(def.enclosed ? type : null);
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, color: string): void => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = new THREE.MeshLambertMaterial({ color });
    own.push(g, m);
    addMesh(group, g, m, x, y, z);
  };

  // Suelo: tablones de la habitación o de cubierta, con canto.
  const floorA = def.enclosed ? style.floorA : DECK;
  box(W, 0.3, D, o.x + W / 2, -0.15, o.z + D / 2, floorA);
  box(W + 0.08, 0.14, D + 0.08, o.x + W / 2, -0.37, o.z + D / 2, def.enclosed ? style.trim : DECK_EDGE);
  // Juntas de los tablones (líneas un poco más oscuras).
  const planks = Math.max(2, Math.round(D / 0.8));
  for (let i = 1; i < planks; i++) box(W - 0.06, 0.02, 0.04, o.x + W / 2, 0.005, o.z + (i * D) / planks, def.enclosed ? style.floorB : DECK_EDGE);

  // Habitación: las dos paredes del fondo, cortadas a media altura (casa de muñecas).
  if (def.enclosed) {
    const t = 0.18;
    const lower = 0.55;
    box(W, lower, t, o.x + W / 2, lower / 2, o.z + t / 2, style.wallLower);
    box(W, CUT_WALL_H - lower, t, o.x + W / 2, lower + (CUT_WALL_H - lower) / 2, o.z + t / 2, style.wallUpper);
    box(t, lower, D - t, o.x + t / 2, lower / 2, o.z + t + (D - t) / 2, style.wallLower);
    box(t, CUT_WALL_H - lower, D - t, o.x + t / 2, lower + (CUT_WALL_H - lower) / 2, o.z + t + (D - t) / 2, style.wallUpper);
    // Remate de madera en el corte.
    box(W, 0.08, t + 0.06, o.x + W / 2, CUT_WALL_H + 0.04, o.z + t / 2, style.trim);
    box(t + 0.06, 0.08, D - t, o.x + t / 2, CUT_WALL_H + 0.04, o.z + t + (D - t) / 2, style.trim);
  }

  // Muebles y máquinas con sus modelos del barco.
  for (const p of def.props) {
    const pos = localToShip(preview, p.u, p.v, width);
    const yaw = localYaw(0, p.rot);
    const d = { hx: p.collider?.[0] ?? 0.4, hz: p.collider?.[1] ?? 0.4, h: p.collider?.[2] ?? 0.5 };
    const model = propModel(p.kind, d, 1, type);
    const proxy = new THREE.Group();
    proxy.position.set(pos.x, p.y ?? 0, pos.z);
    proxy.rotation.y = yaw;
    group.add(proxy);
    addMesh(proxy, model.solid, mats.solid);
    addMesh(proxy, model.moving, mats.solid);
    addMesh(proxy, model.contents, mats.solid);
    addMesh(proxy, model.glass, mats.glass);
    addMesh(proxy, model.glow, mats.glow);
    addParts(proxy, model, mats.solid);
  }

  // Sin muebles (escalera): la geometría del fantasma, en madera.
  if (!def.props.length) {
    const g = buildGhostGeometry(type, 0, width);
    const m = new THREE.MeshLambertMaterial({ color: '#c98d55' });
    own.push(g.fill, g.edges, g.markers, g.outline, m);
    addMesh(group, g.fill, m);
  }
  return { group, own };
}

/** Dirección desde la que se mira el diorama (delante, a la derecha y desde arriba). */
const VIEW_DIR = new THREE.Vector3(1.05, 1.15, 1.45).normalize();

/** Encuadra el diorama en la cámara. */
export function frameDiorama(camera: THREE.PerspectiveCamera, group: THREE.Object3D): void {
  group.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(group);
  const sphere = bb.getBoundingSphere(new THREE.Sphere());
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const r = Math.max(0.5, sphere.radius);
  const dist = (r / Math.sin(Math.min(vfov, hfov) / 2)) * 0.74;
  const c = sphere.center;
  camera.position.copy(c).addScaledVector(VIEW_DIR, dist);
  camera.near = Math.max(0.05, dist - r * 2);
  camera.far = dist + r * 2;
  camera.lookAt(c.x, c.y - r * 0.06, c.z);
  camera.updateProjectionMatrix();
}

/** Pintor WebGL propio (pequeño, con fondo transparente); null si no hay WebGL. */
export function createThumbRenderer(): ThumbRenderer | null {
  if (typeof document === 'undefined') return null;
  let renderer: THREE.WebGLRenderer;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
  } catch {
    return null;
  }
  if (!renderer.getContext()) {
    renderer.dispose();
    return null;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(THUMB_W, THUMB_H, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight('#fff6e4', '#6f8fb4', 1.5);
  const sun = new THREE.DirectionalLight('#fff0d2', 2.4);
  sun.position.set(5, 10, 7);
  const fill = new THREE.DirectionalLight('#bfe0ff', 0.6);
  fill.position.set(-6, 3, -2);
  scene.add(hemi, sun, fill);
  const camera = new THREE.PerspectiveCamera(26, THUMB_W / THUMB_H, 0.1, 200);
  const mats: DioramaMats = {
    solid: new THREE.MeshLambertMaterial({ vertexColors: true }),
    glass: new THREE.MeshLambertMaterial({ color: '#bfe6f0', transparent: true, opacity: 0.55, depthWrite: false }),
    glow: new THREE.MeshBasicMaterial({ color: '#ffe6b0' }),
  };
  return {
    render(type: string): string | null {
      const { group, own } = buildDiorama(type, mats);
      scene.add(group);
      try {
        frameDiorama(camera, group);
        renderer.render(scene, camera);
        const url = renderer.domElement.toDataURL('image/png');
        return url.startsWith('data:image/png') && url.length > 200 ? url : null;
      } finally {
        scene.remove(group);
        for (const o of own) o.dispose();
      }
    },
    dispose(): void {
      mats.solid.dispose();
      mats.glass.dispose();
      mats.glow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
