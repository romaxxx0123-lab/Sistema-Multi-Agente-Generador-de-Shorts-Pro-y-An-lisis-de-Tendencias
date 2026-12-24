/**
 * LO QUE LLEVA TU GATITO EN LA PATA (tercera persona): el mismo modelo que en primera persona y que el
 * icono de la mochila, a escala de juguete (algo mayor que la real, para que se lea desde la cámara).
 *
 * `heldGeometry(id)`: una sola malla por objeto (color por vértice) en el marco del puño: agarre en el
 * origen, +y a lo largo del mango, −z hacia delante. La caña es aparte: usa el marco de la herramienta
 * del rig (ver `heldRodGeometry`), que es el que curva la capa de pesca.
 * `holdOf(id)`: cómo se lleva andando o de pie (dónde va la pata y hacia dónde mira el objeto).
 */
import * as THREE from 'three';
import { ITEMS, type ToolKind } from '../data/items';
import { buildItemModel, VM_LIFT } from '../game/tools/models';
import type { ItemId } from '../sim/types';
import { modelGeometry } from './assets';
import { ensureOutlineNormals } from './outline';

export interface Hold {
  /** Escala de juguete del objeto. */
  scale: number;
  /** Agarre del objeto (punto del modelo, en su marco) que cae en la pata. */
  at: readonly [number, number, number];
  /** Adónde va la pata, en el espacio del gatito (x a la derecha, frente −z). */
  hand: readonly [number, number, number];
  /** Giros del objeto en el espacio del gatito (rad, orden YXZ). */
  rot: readonly [number, number, number];
}

/** Herramienta de mango: tiesa hacia arriba y adelante, algo abierta hacia fuera (libra la cabezota). */
const MANGO: Hold = { scale: 1.35, at: [0, 0, 0], hand: [0.35, 0.47, -0.17], rot: [-0.62, -0.25, -0.3] };
/** Lo demás: derecho sobre la pata, delante y a la derecha de la barriga. */
const PALMA: Hold = { scale: 1.8, at: [0, -0.022, 0.0], hand: [0.36, 0.45, -0.2], rot: [0, 0.35, -0.06] };

const HOLDS: Record<string, Hold> = {
  martillo: MANGO,
  llave_inglesa: { ...MANGO, rot: [-0.55, 0.15, -0.3] },
  // El rollo de cabo cuelga hacia fuera (girado media vuelta) y el garfio asoma por encima de la pata.
  gancho: { scale: 1.35, at: [0, 0, 0], hand: [0.36, 0.47, -0.16], rot: [0.32, Math.PI - 0.35, 0.22] },
  cubo: { scale: 1.18, at: [0, 0, 0], hand: [0.43, 0.56, -0.1], rot: [0, 0.5, 0] },
  cubo_agua: { scale: 1.18, at: [0, 0, 0], hand: [0.43, 0.56, -0.1], rot: [0, 0.5, 0] },
  agua_potable: { ...PALMA, scale: 1.75, at: [0, 0.03, 0] },
  // Los peces, cogidos por la mitad y con el morro hacia delante y hacia fuera.
  pescado_crudo: { ...PALMA, at: [-0.02, 0.04, 0], hand: [0.4, 0.46, -0.2], rot: [0, 0.7, 0.12] },
  pescado_ahumado: { ...PALMA, at: [-0.02, 0.04, 0], hand: [0.4, 0.46, -0.2], rot: [0, 0.7, 0.12] },
  pescado_asado: { ...PALMA, scale: 1.65, at: [0, 0.04, 0], hand: [0.39, 0.45, -0.21], rot: [0, 0.45, 0] },
  placa_metal: { ...PALMA, at: [0, 0.045, 0] },
  componentes: { ...PALMA, at: [0, 0.02, 0] },
  fibra: { ...PALMA, scale: 1.7, at: [0, 0.03, 0] },
  botiquin: { ...PALMA, rot: [0, 0.25, 0] },
};

/** Objeto que corresponde a cada herramienta del rig (si no se dice cuál es). */
const TOOL_ITEM: Partial<Record<ToolKind, ItemId>> = { martillo: 'martillo', llave: 'llave_inglesa', gancho: 'gancho', cana: 'cana', cubo: 'cubo', cubo_lleno: 'cubo_agua' };

export function itemOfTool(tool: ToolKind | null): ItemId | null {
  return tool ? (TOOL_ITEM[tool] ?? null) : null;
}

export function holdOf(id: ItemId): Hold {
  const h = HOLDS[id];
  if (h) return h;
  const cat = ITEMS[id]?.category;
  if (cat === 'documento') return { scale: 1.7, at: [0, 0, 0], hand: PALMA.hand, rot: [-0.25, 0.3, 0] };
  return PALMA;
}

const cache = new Map<string, THREE.BufferGeometry>();
let dummyMat: THREE.MeshBasicMaterial | null = null;
let dummyLine: THREE.LineBasicMaterial | null = null;

/** Geometría del objeto en el marco del puño (sin escalar). No la liberes: es compartida. */
export function heldGeometry(id: ItemId): THREE.BufferGeometry {
  let g = cache.get(id);
  if (g) return g;
  dummyMat ??= new THREE.MeshBasicMaterial();
  dummyLine ??= new THREE.LineBasicMaterial();
  const model = buildItemModel(id, dummyMat, dummyLine);
  model.group.scale.setScalar(1);
  model.group.updateMatrixWorld(true);
  const pos: number[] = [];
  const nrm: number[] = [];
  const clr: number[] = [];
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  model.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible) return;
    const p = m.geometry.getAttribute('position');
    const n = m.geometry.getAttribute('normal');
    const c = m.geometry.getAttribute('color');
    nm.getNormalMatrix(m.matrixWorld);
    const idx = m.geometry.getIndex();
    const count = idx ? idx.count : p.count;
    for (let k = 0; k < count; k++) {
      const i = idx ? idx.getX(k) : k;
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      nrm.push(v.x, v.y, v.z);
      clr.push(c.getX(i), c.getY(i), c.getZ(i));
    }
    m.geometry.dispose();
  });
  g = new THREE.BufferGeometry();
  g.name = `en-pata:${id}`;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(clr, 3));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  ensureOutlineNormals(g);
  cache.set(id, g);
  return g;
}

let rod: THREE.BufferGeometry | null | undefined;
/**
 * Caña de tercera persona (vm_cana_3p) en el marco de `toolGeometry('cana')`: empuñadura en el origen
 * y punta en (0, 0.13, −1.95). Null si no está el modelo de Blender.
 */
export function heldRodGeometry(): THREE.BufferGeometry | null {
  if (rod !== undefined) return rod;
  const src = modelGeometry('vm_cana_3p');
  if (!src) return null;
  const g = src.clone();
  g.translate(0, -VM_LIFT, 0);
  g.name = 'en-pata:cana';
  ensureOutlineNormals(g);
  g.computeBoundingSphere();
  rod = g;
  return g;
}

const rigCache = new Map<string, THREE.BufferGeometry>();
/**
 * Herramientas de los habitantes con los mismos modelos, en el marco de `toolGeometry` (el mango del rig
 * cuelga hacia −y: media vuelta). Null si no hay modelo de Blender para esa herramienta.
 */
export function rigToolGeometry(tool: string): THREE.BufferGeometry | null {
  const hit = rigCache.get(tool);
  if (hit) return hit;
  if (tool === 'cana') return heldRodGeometry();
  const id = itemOfTool(tool as ToolKind);
  if (!id || !modelGeometry('vm_martillo')) return null;
  const g = heldGeometry(id).clone();
  if (tool === 'cubo' || tool === 'cubo_lleno') g.scale(1.05, 1.05, 1.05);
  else {
    g.scale(1.25, 1.25, 1.25);
    g.rotateZ(Math.PI);
  }
  g.computeBoundingSphere();
  rigCache.set(tool, g);
  return g;
}
