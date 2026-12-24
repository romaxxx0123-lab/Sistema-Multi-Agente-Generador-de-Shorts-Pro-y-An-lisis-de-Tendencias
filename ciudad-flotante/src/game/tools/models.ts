/**
 * [AGENTE game-player] MODELOS de los objetos en mano (vista en primera persona) y de
 * las piezas que vuelan por el mundo (garfio del gancho, corcho de la caña, pez capturado).
 *
 * Marco de un objeto en mano: el puño está en el origen, +y hacia arriba a lo largo del mango,
 * −z hacia delante (lejos de la cámara), +x a la derecha. Todo con colores por vértice
 * (`GeoBuilder` compartido con el resto del barco) y normales lisas en lo curvo (render/smooth.ts).
 *
 * MODELOS DE BLENDER (scripts/blender/models/mano.py y herramientas.py): el brazo es `vm_brazo` y
 * cada pieza tiene su `vm_<pieza>`, modelados en este mismo marco (subidos VM_LIFT metros para
 * respetar la convención de base apoyada). Si el modelo existe se fusiona en la misma malla de la
 * pieza (mismo nombre, mismos pivotes, anclajes, poses y escalas: viewmodel.ts no nota el
 * cambio); si falta, se dibuja la versión procedimental de siempre.
 */
import * as THREE from 'three';
import { ITEMS } from '../../data/items';
import { modelGeometry } from '../../render/assets';
import { PALETTE } from '../../render/palette';
import { col, GeoBuilder, type ColorLike } from '../../render/ship/geo';
import type { ItemId } from '../../sim/types';

const WOOD = '#9c6644';
const WOOD_LIGHT = '#c89f6c';
const STEEL = PALETTE.metal;
const STEEL_DARK = PALETTE.metalDark;
const ROPE = PALETTE.rope;

/** Pelaje naranja atigrado de la zarpa del jugador (el mismo que FUR en mano.py). */
export const HAND_SKIN = '#f29a45';
/** Manga de la camisa de la tripulación. */
export const SLEEVE = '#3f87bd';
const SLEEVE_DARK = '#335f7a';

export interface ItemModel {
  group: THREE.Group;
  /** Piezas que se pueden ocultar (garfio lanzado, corcho en el agua, agua del cubo…). */
  parts: Map<string, THREE.Object3D>;
  /** Puntos de referencia (punta de la caña, garfio, boca del cubo…). */
  anchors: Map<string, THREE.Object3D>;
  /** Pose de la mano para este objeto (espacio de la cámara). */
  pose: { x: number; y: number; z: number; rx: number; ry: number; rz: number };
  /** Giro del antebrazo respecto al puño (para que no atraviese objetos colgantes como el cubo). */
  armRot: { x: number; y: number; z: number };
  /** Escala del puño y el objeto en pantalla (el antebrazo y el objeto encogen alrededor del puño). */
  scale: number;
}

type Build = (b: GeoBuilder) => void;

/** Altura a la que los modelos `vm_*` de Blender llevan el origen del puño (y = 0 es su base). */
export const VM_LIFT = 1.0;

let blenderOn = true;

/**
 * Usa (o no) los modelos de Blender del modelo en mano. Para comparar con el procedimental en
 * pruebas y capturas; los modelos ya construidos no cambian (viewmodel.ts los guarda).
 */
export function setBlenderHandModels(on: boolean): void {
  blenderOn = on;
}

/** ¿Están disponibles (y activados) todos estos modelos de Blender? */
export function hasHandModels(...names: string[]): boolean {
  return blenderOn && names.every((n) => modelGeometry(n) !== null);
}

/** Copias teñidas de los modelos que cambian de color según el objeto (por geometría y color). */
const tintCache = new WeakMap<THREE.BufferGeometry, Map<string, THREE.BufferGeometry>>();

/**
 * Copia de `geo` con el color de cada vértice MULTIPLICADO por `color` (no sustituido): se
 * conservan el sombreado y la variación pintados en Blender (`jitter_colors`, cantos más
 * oscuros), y lo que se modeló en blanco toma exactamente el color del objeto.
 */
export function tintedGeometry(geo: THREE.BufferGeometry, color: ColorLike): THREE.BufferGeometry {
  const c = col(color);
  const key = c.getHexString();
  let byColor = tintCache.get(geo);
  if (!byColor) {
    byColor = new Map();
    tintCache.set(geo, byColor);
  }
  const hit = byColor.get(key);
  if (hit) return hit;
  const pos = geo.getAttribute('position');
  const src = geo.getAttribute('color');
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', pos);
  const index = geo.getIndex();
  if (index) out.setIndex(index);
  // Las normales lisas del modelo (render/smooth.ts) valen igual para la copia teñida.
  const nrm = geo.getAttribute('normal');
  if (nrm) out.setAttribute('normal', nrm);
  const clr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    clr[i * 3] = (src ? src.getX(i) : 1) * c.r;
    clr[i * 3 + 1] = (src ? src.getY(i) : 1) * c.g;
    clr[i * 3 + 2] = (src ? src.getZ(i) : 1) * c.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(clr, 3));
  byColor.set(key, out);
  return out;
}

/**
 * Añade el modelo de Blender `name` (en el marco del puño, o en el de la función que lo monta) a
 * `b`, teñido de `color` si se da (la cinta de los planos y el saquito de semillas cambian de color
 * según el objeto: el tinte multiplica, ver `tintedGeometry`). Devuelve false si no existe (o están
 * desactivados) para que quien llama dibuje la versión procedimental.
 */
export function appendHandModel(b: GeoBuilder, name: string, color: ColorLike | null = null): boolean {
  if (!blenderOn) return false;
  const geo = modelGeometry(name);
  if (!geo) return false;
  b.push();
  b.translate(0, -VM_LIFT, 0);
  b.appendGeometry(color === null ? geo : tintedGeometry(geo, color));
  b.pop();
  return true;
}

function meshOf(build: Build, mat: THREE.Material, name: string): THREE.Mesh {
  const b = new GeoBuilder();
  build(b);
  const m = new THREE.Mesh(b.build(), mat);
  m.name = name;
  return m;
}

function anchor(name: string, x: number, y: number, z: number): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(x, y, z);
  return o;
}

/* ------------------------------------------------------------------ */
/* Geometrías reutilizables                                            */
/* ------------------------------------------------------------------ */

/** Garfio de rescate: caña con argolla arriba y cuatro uñas curvas abajo. Origen en la argolla. */
export function buildGrapnel(b: GeoBuilder, s = 1): void {
  b.push();
  b.scale(s, s, s);
  if (appendHandModel(b, 'vm_garfio')) {
    b.pop();
    return;
  }
  b.ring(0, 0.0, 0, 0.022, 0.007, 8, STEEL_DARK, 4);
  b.cylinderBetween(0, -0.02, 0, 0, -0.2, 0, 0.012, 6, STEEL_DARK);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    // Uña en dos tramos: sale hacia fuera y se curva hacia arriba con punta afilada.
    b.cylinderBetween(0, -0.2, 0, cx * 0.065, -0.215, cz * 0.065, 0.009, 4, STEEL_DARK);
    b.cylinderBetween(cx * 0.065, -0.215, cz * 0.065, cx * 0.09, -0.15, cz * 0.09, 0.008, 4, STEEL);
    b.cylinderBetween(cx * 0.09, -0.15, cz * 0.09, cx * 0.075, -0.115, cz * 0.075, 0.005, 3, '#c9d1d6');
  }
  b.pop();
}

/** Corcho de pesca bicolor con varilla. Origen en la línea de flotación. */
export function buildBobber(b: GeoBuilder, s = 1): void {
  b.push();
  b.scale(s, s, s);
  // (Se probó uno de Blender y no mejoraba al procedimental: se queda este.)
  b.sphere(0, 0.015, 0, 0.045, '#e63946', 0, 0.9);
  b.cylinder(0, -0.045, 0, 0.012, 0.04, 0.05, 6, '#f8f9fa', { capTop: false });
  b.cylinder(0, 0.05, 0, 0.006, 0.004, 0.07, 4, '#f8f9fa');
  b.pop();
}

/** Colores de los peces (crudo, asado, ahumado) y su modelo de Blender. */
export const FISH_RAW = { color: '#8ecae6', belly: '#e8f4f2' } as const;
export const FISH_GRILLED = { color: '#c9844a', belly: '#e9a25f' } as const;
export const FISH_SMOKED = { color: '#c97c3d', belly: '#e0a458' } as const;
const FISH_MODELS: Record<string, string> = {
  [FISH_RAW.color]: 'vm_pez_crudo',
  [FISH_GRILLED.color]: 'vm_pez_asado',
  [FISH_SMOKED.color]: 'vm_pez_ahumado',
};

/** Pez low-poly orientado a lo largo de x (cabeza en +x). */
export function buildFish(b: GeoBuilder, color: string, belly: string, s = 1, cooked = false): void {
  b.push();
  b.scale(s, s, s);
  const model = FISH_MODELS[color];
  if (model && appendHandModel(b, model)) {
    b.pop();
    return;
  }
  b.sphere(0, 0, 0, 0.1, color, 0, 0.42);
  b.push();
  b.scale(1, 1, 0.42);
  b.sphere(0.0, -0.012, 0, 0.085, belly, 0, 0.32);
  b.pop();
  // cola
  b.tri(-0.08, 0, 0, -0.16, 0.05, 0, -0.16, -0.05, 0, color);
  b.tri(-0.08, 0, 0, -0.16, -0.05, 0, -0.16, 0.05, 0, color);
  // aleta dorsal
  b.tri(-0.02, 0.035, 0, 0.04, 0.035, 0, 0.0, 0.07, 0, color);
  b.tri(0.04, 0.035, 0, -0.02, 0.035, 0, 0.0, 0.07, 0, color);
  // ojo
  if (!cooked) {
    b.boxC(0.07, 0.012, 0.024, 0.014, 0.014, 0.006, '#1a1a1a');
    b.boxC(0.07, 0.012, -0.024, 0.014, 0.014, 0.006, '#1a1a1a');
  } else {
    // marcas de la parrilla
    for (const x of [-0.04, 0.0, 0.04]) b.boxC(x, 0.0, 0.043, 0.01, 0.07, 0.004, '#5a3216');
  }
  b.pop();
}

/* ------------------------------------------------------------------ */
/* Brazo                                                               */
/* ------------------------------------------------------------------ */

/** Zarpa (puño de gatito) y antebrazo (manga) del jugador. El puño envuelve el origen. */
export function buildArm(mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.name = 'brazo';
  g.add(
    meshOf(
      (b) => {
        if (appendHandModel(b, 'vm_brazo')) return;
        // antebrazo: desde la muñeca hacia abajo, a la derecha y hacia la cámara (sale de pantalla)
        b.cylinderBetween(0.015, -0.035, 0.05, 0.11, -0.42, 0.36, 0.05, 7, SLEEVE);
        b.cylinderBetween(0.012, -0.03, 0.045, 0.03, -0.1, 0.11, 0.056, 7, SLEEVE_DARK); // puño de la manga
        // muñeca
        b.cylinderBetween(0.0, -0.01, 0.02, 0.012, -0.045, 0.06, 0.036, 6, HAND_SKIN);
        // puño cerrado
        b.boxC(0.0, 0.0, 0.0, 0.085, 0.1, 0.095, HAND_SKIN);
        // nudillos (franja crema delante)
        b.boxC(0.0, 0.0, -0.05, 0.08, 0.085, 0.012, '#ffc685');
        // pulgar por encima del mango
        b.boxC(-0.035, 0.045, -0.01, 0.03, 0.03, 0.07, '#d97a32');
      },
      mat,
      'puño',
    ),
  );
  return g;
}

/* ------------------------------------------------------------------ */
/* Objetos                                                             */
/* ------------------------------------------------------------------ */

/*
 * Encuadre (FOV vertical 72°, 16:9): el puño queda abajo a la derecha (~75 % del ancho), a la
 * derecha de la barra rápida, y ningún objeto en reposo sube por encima de la mitad de la
 * pantalla ni tapa la mira. Cada objeto ocupa un rectángulo de ~15–20 % de la pantalla.
 */
const DEFAULT_POSE = { x: 0.33, y: -0.3, z: -0.5, rx: 0.05, ry: -0.12, rz: 0.04 };
const SMALL_POSE = { x: 0.31, y: -0.25, z: -0.46, rx: 0.25, ry: -0.35, rz: 0.1 };
/** Escala por defecto del puño y el objeto en mano. */
const HAND_SCALE = 0.78;

/** Construye el modelo de un objeto para la vista en primera persona. */
export function buildItemModel(id: ItemId, mat: THREE.Material, lineMat: THREE.LineBasicMaterial): ItemModel {
  const group = new THREE.Group();
  group.name = `en-mano:${id}`;
  const parts = new Map<string, THREE.Object3D>();
  const anchors = new Map<string, THREE.Object3D>();
  let pose = { ...DEFAULT_POSE };
  let scale = HAND_SCALE;
  const armRot = { x: 0, y: 0, z: 0 };
  const add = (name: string, build: Build): THREE.Mesh => {
    const m = meshOf(build, mat, name);
    group.add(m);
    parts.set(name, m);
    return m;
  };
  const addAnchor = (name: string, x: number, y: number, z: number): void => {
    const a = anchor(name, x, y, z);
    group.add(a);
    anchors.set(name, a);
  };
  const def = ITEMS[id];

  switch (id) {
    case 'martillo': {
      pose = { x: 0.34, y: -0.33, z: -0.52, rx: -0.55, ry: -0.18, rz: 0.12 };
      add('martillo', (b) => {
        if (appendHandModel(b, 'vm_martillo')) return;
        b.cylinderBetween(0, -0.09, 0, 0, 0.25, 0, 0.017, 6, WOOD);
        b.cylinderBetween(0, -0.1, 0, 0, -0.06, 0, 0.021, 6, '#6e4a2e');
        // cabeza: cara de golpeo hacia −z, uña hacia +z
        b.boxC(0, 0.27, -0.035, 0.05, 0.055, 0.1, STEEL_DARK);
        b.cylinderBetween(0, 0.27, -0.085, 0, 0.27, -0.12, 0.03, 8, STEEL);
        b.boxC(0, 0.275, 0.04, 0.045, 0.04, 0.06, STEEL_DARK);
        b.push();
        b.translate(0, 0.27, 0.07);
        b.rotateX(-0.6);
        b.boxC(-0.012, 0, 0.03, 0.016, 0.03, 0.07, STEEL);
        b.boxC(0.012, 0, 0.03, 0.016, 0.03, 0.07, STEEL);
        b.pop();
      });
      addAnchor('cabeza', 0, 0.27, -0.12);
      break;
    }
    case 'llave_inglesa': {
      pose = { x: 0.34, y: -0.32, z: -0.5, rx: -0.5, ry: -0.25, rz: 0.35 };
      add('llave', (b) => {
        if (appendHandModel(b, 'vm_llave_inglesa')) return;
        b.box(-0.016, -0.08, -0.008, 0.016, 0.22, 0.008, STEEL);
        b.box(-0.02, -0.08, -0.01, 0.02, 0.04, 0.01, '#6c757d');
        // boca abierta
        b.box(-0.045, 0.22, -0.011, 0.045, 0.26, 0.011, STEEL);
        b.box(-0.045, 0.26, -0.011, -0.022, 0.31, 0.011, STEEL);
        b.box(0.022, 0.26, -0.011, 0.045, 0.3, 0.011, STEEL);
        b.cylinderBetween(0, 0.24, -0.016, 0, 0.24, 0.016, 0.012, 6, STEEL_DARK);
      });
      addAnchor('boca', 0, 0.28, 0);
      break;
    }
    case 'gancho': {
      // El garfio es lo más alto que se lleva en la mano: más pequeño y más abajo para no tapar
      // la vista al apuntar (las uñas quedan por debajo de la mitad de la pantalla).
      pose = { x: 0.35, y: -0.32, z: -0.5, rx: -0.15, ry: -0.2, rz: 0.08 };
      scale = 0.64;
      add('rollo', (b) => {
        // rollo de cabo en la mano (el de Blender pasa por dentro del puño y cuelga a su izquierda)
        if (appendHandModel(b, 'vm_gancho_rollo')) return;
        b.push();
        b.rotateY(Math.PI / 2);
        b.ring(0, -0.01, 0.0, 0.085, 0.022, 10, ROPE, 4);
        b.ring(0, -0.01, 0.025, 0.08, 0.02, 10, '#c4a466', 4);
        b.pop();
      });
      add('garfio', (b) => {
        b.push();
        b.translate(0, 0.2, -0.06);
        b.rotateX(Math.PI); // uñas hacia arriba
        buildGrapnel(b, 1);
        b.pop();
        // cabo del rollo a la argolla
        b.cylinderBetween(0, 0.05, -0.02, 0, 0.2, -0.06, 0.007, 4, ROPE);
      });
      addAnchor('garfio', 0, 0.3, -0.06);
      addAnchor('mano', 0, 0.02, -0.02);
      break;
    }
    case 'cana': {
      pose = { x: 0.32, y: -0.33, z: -0.5, rx: -0.38, ry: -0.12, rz: 0.08 };
      scale = 0.68;
      add('cana', (b) => {
        if (appendHandModel(b, 'vm_cana')) return;
        // mango de corcho y caña en dos tramos (más fina hacia la punta)
        b.cylinderBetween(0, -0.13, 0.06, 0, 0.06, -0.03, 0.022, 7, '#c9a36a');
        b.cylinderBetween(0, 0.06, -0.03, 0, 0.55, -0.3, 0.012, 6, '#bc8a5f');
        b.cylinderBetween(0, 0.55, -0.3, 0, 1.05, -0.58, 0.007, 5, '#8a5a3a');
        // anillas
        for (const t of [0.35, 0.62, 0.86]) {
          const y = 0.06 + (1.05 - 0.06) * t;
          const z = -0.03 + (-0.58 + 0.03) * t;
          b.boxC(0, y - 0.012, z, 0.008, 0.024, 0.008, STEEL_DARK);
        }
        // carrete con manivela
        b.cylinderBetween(0.0, -0.01, 0.02, 0.0, -0.06, 0.04, 0.008, 4, STEEL_DARK);
        b.cylinderBetween(-0.03, -0.075, 0.05, 0.03, -0.075, 0.05, 0.035, 8, STEEL);
        b.cylinderBetween(0.03, -0.075, 0.05, 0.05, -0.075, 0.05, 0.008, 4, STEEL_DARK);
        b.boxC(0.055, -0.095, 0.05, 0.012, 0.045, 0.012, '#2b2d42');
      });
      addAnchor('punta', 0, 1.05, -0.58);
      // corcho colgando de la punta cuando no está lanzado
      const hang = new THREE.Group();
      hang.name = 'colgante';
      const bob = meshOf((b) => buildBobber(b, 0.8), mat, 'corcho');
      bob.position.set(0, 0.84, -0.58);
      const lg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 1.05, -0.58), new THREE.Vector3(0, 0.88, -0.58)]);
      const line = new THREE.Line(lg, lineMat);
      line.name = 'sedal-corto';
      hang.add(bob, line);
      group.add(hang);
      parts.set('colgante', hang);
      break;
    }
    case 'cubo':
    case 'cubo_agua': {
      pose = { x: 0.38, y: -0.14, z: -0.62, rx: 0.38, ry: -0.55, rz: 0.06 };
      scale = 0.62;
      group.scale.setScalar(0.82);
      // El antebrazo sale hacia la derecha, por encima del cubo, en vez de hacia abajo.
      armRot.z = 1.2;
      armRot.x = 0.25;
      add('cubo', (b) => {
        if (appendHandModel(b, 'vm_cubo')) return;
        // asa (en el puño) y brazos del asa hasta el borde
        b.cylinderBetween(-0.06, 0, 0, 0.06, 0, 0, 0.007, 4, STEEL_DARK);
        b.cylinderBetween(-0.06, 0, 0, -0.14, -0.14, 0, 0.006, 4, STEEL_DARK);
        b.cylinderBetween(0.06, 0, 0, 0.14, -0.14, 0, 0.006, 4, STEEL_DARK);
        // cuerpo de madera con flejes (más ancho arriba)
        b.cylinder(0, -0.38, 0, 0.11, 0.14, 0.24, 10, WOOD_LIGHT, { capTop: false, capColor: '#7a5230' });
        b.cylinder(0, -0.36, 0, 0.115, 0.118, 0.025, 10, STEEL_DARK, { capTop: false, capBottom: false });
        b.cylinder(0, -0.2, 0, 0.13, 0.133, 0.025, 10, STEEL_DARK, { capTop: false, capBottom: false });
        // interior oscuro (visto desde arriba)
        b.push();
        b.translate(0, -0.162, 0);
        b.rotateX(-Math.PI / 2);
        b.disc(0, 0, 0, 0.135, 10, '#5a3a22');
        b.pop();
      });
      const water = add('agua', (b) => {
        if (appendHandModel(b, 'vm_cubo_agua')) return;
        b.push();
        b.translate(0, -0.152, 0);
        b.rotateX(-Math.PI / 2);
        b.disc(0, 0, 0, 0.128, 10, '#2a9d8f');
        b.disc(0.02, -0.02, 0.001, 0.05, 6, '#5ec4b6');
        b.pop();
      });
      water.visible = id === 'cubo_agua';
      addAnchor('boca', 0, -0.16, 0);
      break;
    }
    case 'pescado_crudo':
    case 'pescado_asado':
    case 'pescado_ahumado': {
      pose = { ...SMALL_POSE, ry: -0.9 };
      const look = id === 'pescado_crudo' ? FISH_RAW : id === 'pescado_asado' ? FISH_GRILLED : FISH_SMOKED;
      add('pez', (b) => {
        b.push();
        // El asado va en su platito, que se lleva derecho sobre la zarpa; los otros, cogidos en diagonal.
        if (id === 'pescado_asado' && hasHandModels('vm_pez_asado')) b.translate(0, 0.118, -0.02);
        else {
          b.translate(0, 0.06, -0.02);
          b.rotateZ(0.5);
        }
        buildFish(b, look.color, look.belly, 1.1, id !== 'pescado_crudo');
        b.pop();
      });
      break;
    }
    case 'conserva':
      pose = SMALL_POSE;
      add('lata', (b) => {
        if (appendHandModel(b, 'vm_conserva')) return;
        b.cylinder(0, 0.0, 0, 0.042, 0.042, 0.075, 10, '#adb5bd', { capColor: '#ced4da' });
        b.cylinder(0, 0.015, 0, 0.044, 0.044, 0.045, 10, '#c8553d', { capTop: false, capBottom: false });
        b.cylinder(0, 0.03, 0, 0.0445, 0.0445, 0.012, 10, '#f3ead6', { capTop: false, capBottom: false });
      });
      break;
    case 'fruta':
      pose = SMALL_POSE;
      add('fruta', (b) => {
        if (appendHandModel(b, 'vm_fruta')) return;
        b.sphere(0, 0.06, -0.01, 0.055, '#f9c74f', 0, 1.1);
        b.sphere(0.02, 0.07, -0.04, 0.03, '#f8961e', 0, 1);
        b.cylinderBetween(0, 0.11, -0.01, 0.005, 0.135, -0.01, 0.004, 3, '#6e4a2e');
        b.tri(0.005, 0.13, -0.01, 0.04, 0.15, -0.01, 0.02, 0.12, -0.01, PALETTE.plant);
      });
      break;
    case 'hortaliza':
      pose = SMALL_POSE;
      add('hortaliza', (b) => {
        if (appendHandModel(b, 'vm_hortaliza')) return;
        b.sphere(0, 0.06, 0, 0.05, '#90be6d', 0, 1);
        b.sphere(0.03, 0.08, -0.02, 0.035, '#6a994e', 0, 1);
        b.sphere(-0.025, 0.085, 0.01, 0.03, '#a7c957', 0, 1);
        b.cylinderBetween(0, 0.02, 0, 0, -0.05, 0.01, 0.018, 5, '#f4a261');
      });
      break;
    case 'sopa':
    case 'guiso':
      pose = { ...SMALL_POSE, rx: 0.4 };
      add('cuenco', (b) => {
        if (appendHandModel(b, id === 'sopa' ? 'vm_sopa' : 'vm_guiso')) return;
        b.cylinder(0, 0.02, 0, 0.05, 0.085, 0.06, 10, '#f3ead6', { capTop: false });
        b.push();
        b.translate(0, 0.07, 0);
        b.rotateX(-Math.PI / 2);
        b.disc(0, 0, 0, 0.08, 10, id === 'sopa' ? '#f4a261' : '#bc6c25');
        b.disc(0.02, 0.01, 0.002, 0.018, 5, '#90be6d');
        b.disc(-0.025, -0.015, 0.002, 0.016, 5, id === 'sopa' ? '#e9c46a' : '#e8dcc0');
        b.pop();
      });
      break;
    case 'agua_potable':
      pose = { ...SMALL_POSE, rx: 0.15 };
      add('botella', (b) => {
        if (appendHandModel(b, 'vm_botella')) return;
        b.cylinder(0, -0.04, 0, 0.034, 0.034, 0.13, 8, '#4cc9f0');
        b.cylinder(0, 0.09, 0, 0.034, 0.014, 0.035, 8, '#7fd8f5');
        b.cylinder(0, 0.125, 0, 0.015, 0.015, 0.022, 6, '#f8f9fa');
        b.cylinder(0, 0.0, 0, 0.0355, 0.0355, 0.04, 8, '#f3ead6', { capTop: false, capBottom: false });
      });
      break;
    case 'vendaje':
      pose = SMALL_POSE;
      add('venda', (b) => {
        if (appendHandModel(b, 'vm_vendaje')) return;
        b.cylinderBetween(-0.04, 0.05, 0, 0.04, 0.05, 0, 0.035, 9, '#f8f9fa');
        b.box(0.0, 0.015, -0.01, 0.03, 0.02, 0.06, '#f1ece0');
      });
      break;
    case 'botiquin':
      pose = { ...SMALL_POSE, ry: -0.5 };
      add('botiquin', (b) => {
        if (appendHandModel(b, 'vm_botiquin')) return;
        b.boxC(0, 0.06, 0, 0.14, 0.1, 0.06, '#e63946');
        b.boxC(0, 0.06, -0.031, 0.05, 0.016, 0.004, '#f8f9fa');
        b.boxC(0, 0.06, -0.031, 0.016, 0.05, 0.004, '#f8f9fa');
        b.boxC(0, 0.12, 0, 0.05, 0.016, 0.02, '#2b2d42');
      });
      break;
    case 'abrigo':
      pose = SMALL_POSE;
      add('abrigo', (b) => {
        if (appendHandModel(b, 'vm_abrigo')) return;
        b.boxC(0, 0.05, 0, 0.16, 0.06, 0.12, '#3a5a40');
        b.boxC(0, 0.085, 0, 0.15, 0.02, 0.11, '#4f7a56');
        b.boxC(0.0, 0.05, -0.061, 0.012, 0.012, 0.004, '#d6b97b');
      });
      break;
    default: {
      if (def?.category === 'semilla') {
        pose = SMALL_POSE;
        add('semillas', (b) => {
          if (hasHandModels('vm_semillas_saco', 'vm_semillas_cordel')) {
            appendHandModel(b, 'vm_semillas_saco', def.color);
            appendHandModel(b, 'vm_semillas_cordel');
            return;
          }
          b.frustum(0, 0.0, 0, 0.09, 0.06, 0.07, 0.045, 0.09, def.color);
          b.cylinder(0, 0.09, 0, 0.022, 0.012, 0.02, 6, ROPE);
          b.frustum(0, 0.11, 0, 0.04, 0.03, 0.06, 0.04, 0.025, def.color);
        });
      } else if (def?.category === 'documento') {
        // Hoja del cuaderno: cogida por la esquina de abajo, con la cara escrita hacia los ojos.
        pose = { x: 0.3, y: -0.27, z: -0.46, rx: -0.42, ry: -0.5, rz: -0.08 };
        add('hoja', (b) => buildPage(b, id));
      } else if (def?.category === 'plano') {
        pose = { ...SMALL_POSE, ry: -0.2 };
        add('plano', (b) => {
          // De Blender: el rollo es papel azul de plano (como en el icono, igual para todos; teñido
          // entero, los planos oscuros eran una barra negra) y la cinta lleva el color del plano.
          if (hasHandModels('vm_plano_rollo', 'vm_plano_cinta')) {
            appendHandModel(b, 'vm_plano_rollo');
            appendHandModel(b, 'vm_plano_cinta', def.color);
            return;
          }
          b.cylinderBetween(-0.1, 0.05, 0, 0.1, 0.05, 0, 0.032, 8, def.color);
          b.cylinderBetween(-0.025, 0.05, 0, 0.025, 0.05, 0, 0.034, 8, '#f3ead6');
          b.cylinderBetween(-0.105, 0.05, 0, -0.1, 0.05, 0, 0.026, 8, '#e8f4f2');
        });
      } else {
        pose = SMALL_POSE;
        add('objeto', (b) => buildMaterial(b, id, def?.color ?? '#adb5bd'));
      }
    }
  }
  return { group, parts, anchors, pose, armRot, scale };
}

/* ------------------------------------------------------------------ */
/* Hoja del cuaderno                                                   */
/* ------------------------------------------------------------------ */

const PAPER = '#f1e6c8';
const PAPER_BACK = '#d9c89f';
const PAPER_CREASE = '#dccda6';
const RULE = '#a7b6bd';
const MARGIN = '#c98b7a';
const INK = '#5b4a37';

/**
 * Hoja de papel del cuaderno de la capitana, en el marco del puño: el puño la pinza por la
 * esquina de abajo a la derecha y la hoja sube hacia la izquierda. Es una lámina fina (cara y
 * dorso), con el borde libre algo curvado hacia atrás y la mitad de arriba doblada por el pliegue
 * en que venía guardada; lleva renglones, el margen y líneas de texto insinuado (el título más
 * grueso). El texto cambia con la página (`id`) pero siempre es el mismo para la misma.
 */
function buildPage(b: GeoBuilder, id: ItemId): void {
  const W = 0.145;
  const H = 0.2;
  const xR = 0.035;
  const xL = xR - W;
  const y0 = -0.01;
  const z0 = -0.018;
  /** Pliegue (fracción de la altura) y ángulo con que se abre la mitad de arriba. */
  const VF = 0.48;
  const FOLD = 0.3;
  const US = [0, 0.18, 0.36, 0.54, 0.72, 0.86, 1];
  const VS = [0, 0.24, VF, 0.74, 1];
  const point = (u: number, v: number): THREE.Vector3 => {
    const x = xL + u * W;
    // El borde libre (izquierda, u = 0) se curva hacia atrás.
    const curl = -0.036 * (1 - u) * (1 - u);
    if (v <= VF) return new THREE.Vector3(x, y0 + v * H, z0 + curl);
    const s = (v - VF) * H;
    return new THREE.Vector3(x, y0 + VF * H + s * Math.cos(FOLD), z0 + curl - s * Math.sin(FOLD));
  };
  const normal = (u: number, v: number): THREE.Vector3 => {
    const e = 1e-3;
    const du = point(Math.min(1, u + e), v).sub(point(Math.max(0, u - e), v));
    const dv = point(u, Math.min(1, v + e)).sub(point(u, Math.max(0, v - e)));
    return du.cross(dv).normalize();
  };
  /** Punto de la cara (lift > 0) o del dorso (lift < 0). */
  const at = (u: number, v: number, lift: number): THREE.Vector3 => point(u, v).addScaledVector(normal(u, v), lift);

  // Cara y dorso (lámina de 1,6 mm).
  const T = 0.0008;
  for (let j = 0; j < VS.length - 1; j++) {
    for (let i = 0; i < US.length - 1; i++) {
      const u0 = US[i]!;
      const u1 = US[i + 1]!;
      const va = VS[j]!;
      const vb = VS[j + 1]!;
      b.quad(at(u0, va, T), at(u1, va, T), at(u1, vb, T), at(u0, vb, T), PAPER);
      b.quad(at(u0, va, -T), at(u0, vb, -T), at(u1, vb, -T), at(u1, va, -T), PAPER_BACK);
    }
  }
  // Cantos (para que de perfil no desaparezca).
  const edge = (pa: THREE.Vector3, pb: THREE.Vector3, na: THREE.Vector3, nb: THREE.Vector3): void => {
    b.quad(pa.clone().addScaledVector(na, -T), pb.clone().addScaledVector(nb, -T), pb.clone().addScaledVector(nb, T), pa.clone().addScaledVector(na, T), PAPER_BACK);
  };
  for (let j = 0; j < VS.length - 1; j++) {
    const va = VS[j]!;
    const vb = VS[j + 1]!;
    edge(point(0, vb), point(0, va), normal(0, vb), normal(0, va));
    edge(point(1, va), point(1, vb), normal(1, va), normal(1, vb));
  }
  for (let i = 0; i < US.length - 1; i++) {
    const u0 = US[i]!;
    const u1 = US[i + 1]!;
    edge(point(u0, 0), point(u1, 0), normal(u0, 0), normal(u1, 0));
    edge(point(u1, 1), point(u0, 1), normal(u1, 1), normal(u0, 1));
  }

  // Tira dibujada sobre la cara, de u0 a u1, entre las alturas va y vb (sigue la curva).
  const LIFT = 0.0018;
  const strip = (u0: number, u1: number, va: number, vb: number, color: string): void => {
    const cuts = [u0, ...US.filter((u) => u > u0 && u < u1), u1];
    for (let k = 0; k < cuts.length - 1; k++) {
      const a = cuts[k]!;
      const c = cuts[k + 1]!;
      b.quad(at(a, va, LIFT), at(c, va, LIFT), at(c, vb, LIFT), at(a, vb, LIFT), color);
    }
  };
  // Pliegue, margen y renglones.
  strip(0, 1, VF - 0.004, VF - 0.0005, PAPER_CREASE);
  const MU = 0.13;
  const vline = (u: number, va: number, vb: number): void => {
    const du = 0.0025 / W;
    b.quad(at(u, va, LIFT), at(u + du, va, LIFT), at(u + du, vb, LIFT), at(u, vb, LIFT), MARGIN);
  };
  vline(MU, 0.02, VF - 0.01);
  vline(MU, VF + 0.01, 0.97);
  const rows: number[] = [];
  for (let v = 0.09; v < 0.86; v += 0.07) if (Math.abs(v - VF) > 0.035) rows.push(v);
  const lh = 0.0024 / H;
  for (const v of rows) strip(0.02, 0.98, v, v + lh, RULE);

  // Texto insinuado: palabras de largo variable sobre cada renglón (pseudoaleatorio por página).
  let seed = 7;
  for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const wh = 0.0036 / H;
  rows.forEach((v, r) => {
    // Del renglón de abajo (el puño tapa su derecha) al de arriba; el último es el título.
    const title = r === rows.length - 1;
    const end = title ? 0.62 : r === 3 || r === 7 ? 0.45 + rnd() * 0.3 : 0.94;
    let u = MU + 0.04 + (r === 4 ? 0.06 : 0);
    while (u < end) {
      const len = title ? 0.14 + rnd() * 0.12 : 0.06 + rnd() * 0.18;
      const u1 = Math.min(end, u + len);
      if (u1 - u > 0.03) strip(u, u1, v + lh * 1.6, v + lh * 1.6 + (title ? wh * 1.5 : wh), INK);
      u = u1 + 0.045;
    }
  });
}

/** Materiales y piezas (montones, rollos, placas…). El de Blender se llama `vm_<id>`. */
function buildMaterial(b: GeoBuilder, id: ItemId, color: string): void {
  if (appendHandModel(b, `vm_${id}`)) return;
  switch (id) {
    case 'madera':
      b.push();
      b.rotateY(0.3);
      b.box(-0.13, 0.02, -0.03, 0.13, 0.045, 0.03, '#b07d48');
      b.box(-0.12, 0.045, -0.025, 0.12, 0.07, 0.035, '#c89f6c');
      b.pop();
      break;
    case 'chatarra':
      b.push();
      b.rotateZ(0.3);
      b.box(-0.06, 0.02, -0.04, 0.06, 0.03, 0.04, '#8a9399');
      b.rotateX(0.6);
      b.box(-0.04, 0.03, -0.03, 0.05, 0.04, 0.03, PALETTE.rust);
      b.pop();
      b.cylinderBetween(-0.03, 0.04, 0.02, 0.05, 0.1, -0.02, 0.008, 4, STEEL_DARK);
      break;
    case 'placa_metal':
      b.push();
      b.rotateX(-0.3);
      b.box(-0.08, 0.02, -0.06, 0.08, 0.03, 0.06, '#9fb3c1');
      b.pop();
      break;
    case 'tornillos':
      b.boxC(0, 0.03, 0, 0.09, 0.05, 0.07, '#7a5230');
      for (let i = 0; i < 6; i++) b.cylinder(-0.03 + (i % 3) * 0.03, 0.055, -0.015 + Math.floor(i / 3) * 0.03, 0.008, 0.008, 0.02, 6, '#c9c3b6');
      break;
    case 'fibra':
      for (let i = 0; i < 6; i++) b.cylinderBetween(-0.02 + i * 0.008, -0.02, 0, -0.04 + i * 0.016, 0.16, -0.02, 0.006, 3, i % 2 ? '#a9b665' : '#c2c97f');
      b.cylinder(0, 0.03, -0.005, 0.028, 0.028, 0.015, 6, ROPE);
      break;
    case 'cuerda':
      b.push();
      b.rotateX(-Math.PI / 2 + 0.3);
      b.ring(0, 0, -0.04, 0.06, 0.016, 10, ROPE, 4);
      b.ring(0, 0, -0.06, 0.055, 0.015, 10, '#c4a466', 4);
      b.pop();
      break;
    case 'tela':
      b.boxC(0, 0.03, 0, 0.14, 0.03, 0.1, '#e8dcc0');
      b.boxC(0, 0.055, 0, 0.13, 0.02, 0.09, '#f3ead6');
      break;
    case 'plastico':
      b.cylinder(0, -0.02, 0, 0.04, 0.04, 0.1, 7, '#5fb3c9');
      b.cylinder(0, 0.08, 0, 0.04, 0.018, 0.03, 7, '#5fb3c9');
      b.cylinder(0, 0.11, 0, 0.018, 0.018, 0.015, 6, '#e63946');
      break;
    case 'componentes':
      b.boxC(0, 0.04, 0, 0.12, 0.01, 0.08, '#2d6a4f');
      b.boxC(-0.02, 0.05, 0.01, 0.03, 0.012, 0.02, '#1a1a1a');
      b.boxC(0.03, 0.05, -0.015, 0.02, 0.015, 0.02, '#e0a458');
      b.cylinder(0.03, 0.045, 0.025, 0.008, 0.008, 0.02, 6, '#4361ee');
      break;
    case 'combustible':
      b.boxC(0, 0.06, 0, 0.12, 0.14, 0.06, '#c8553d');
      b.boxC(0, 0.14, 0.0, 0.05, 0.02, 0.02, '#2b2d42');
      b.cylinderBetween(0.04, 0.13, 0, 0.055, 0.16, 0, 0.012, 5, '#2b2d42');
      b.boxC(0, 0.06, -0.031, 0.08, 0.04, 0.003, '#a3412d');
      break;
    case 'pieza_mecanica': {
      b.push();
      b.translate(0, 0.06, 0);
      b.rotateX(Math.PI / 2 - 0.3);
      b.cylinder(0, -0.01, 0, 0.05, 0.05, 0.02, 10, '#7d8597');
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        b.boxC(Math.cos(a) * 0.058, 0, Math.sin(a) * 0.058, 0.018, 0.02, 0.018, '#7d8597');
      }
      b.cylinder(0, -0.012, 0, 0.015, 0.015, 0.024, 6, '#2b2d42');
      b.pop();
      break;
    }
    case 'kit_reparacion':
      b.boxC(0, 0.05, 0, 0.14, 0.08, 0.08, '#d4a373');
      b.boxC(0, 0.092, 0, 0.145, 0.01, 0.085, '#b07d48');
      b.boxC(0, 0.11, 0, 0.05, 0.015, 0.015, STEEL_DARK);
      break;
    case 'celula_solar':
      b.push();
      b.rotateX(-0.5);
      b.box(-0.08, 0.03, -0.06, 0.08, 0.04, 0.06, '#3d5a80');
      for (let i = -1; i <= 1; i++) b.box(-0.08, 0.041, i * 0.04 - 0.002, 0.08, 0.043, i * 0.04 + 0.002, '#98c1d9');
      b.pop();
      break;
    default:
      b.boxC(0, 0.05, 0, 0.08, 0.08, 0.08, color);
  }
}
