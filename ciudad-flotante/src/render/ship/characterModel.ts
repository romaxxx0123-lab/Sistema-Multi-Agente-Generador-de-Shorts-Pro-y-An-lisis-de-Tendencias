/**
 * PERSONAJE CON ESQUELETO: GATITO CARTOON (modelo `persona` de Blender:
 * scripts/blender/models/personas.py).
 *
 * Lo usa `CharacterRig` cuando el modelo está cargado; si falta (o no trae los clips), el rig
 * procedimental de siempre sigue funcionando igual.
 *
 * - UNA llamada de dibujo por personaje: las primitivas del .glb (una por material: skin, shirt,
 *   pants, shoes, hair, hat, coat, eyes, detalle, botones) se fusionan una vez en una plantilla
 *   compartida (posición, huesos y pesos son los mismos búferes para todos) y cada personaje solo
 *   tiene su color por vértice (el color de su CharacterLook × el multiplicador pintado en Blender)
 *   y su índice (las piezas que lleva: peinado, gorro, abrigo). Todos comparten un único material
 *   (y otro para el resaltado), así que no se multiplican los programas de sombreado. Es un
 *   MeshToonMaterial (sombreado liso de rampa suave, con las normales del modelo).
 * - Pelaje: el material `skin` es el pelo. Cada habitante es un tipo de gato según su aspecto
 *   (`furFor`: atigrado naranja, gris atigrado, negro con pechera, blanco, carey, siamés, pardo) y
 *   las rayas, manchas, hocico y calcetines blancos o las puntas oscuras se pintan en el SOMBREADOR
 *   (catPaint.ts) a partir de la posición de diseño y de la zona de cada vértice (atributo `pelo`):
 *   bordes nítidos también en un primer plano. Los mechones (`hair`) y los párpados siguen el mismo
 *   pelaje; los ojos (`eyes`: iris, pupila y brillos) se dibujan igual, con el color de su tipo.
 * - Párpados: pieza aparte (material `parpado`) que se añade al índice al parpadear (cada pocos
 *   segundos, distinto en cada gato) y al dormir.
 * - Las piezas se reconocen por su hueso (los peinados y gorros van pesados al 100 % a un hueso
 *   hijo de la cabeza: `pelo_corto`, `gorro_lana`…) o por su material (el abrigo y sus botones).
 * - Animación: un AnimationMixer con un clip por pose (acciones de Blender) y fundidos lineales de
 *   CLIP_FADE s entre clips. Andar y correr se mezclan según la velocidad real (correr solo por
 *   encima de la de andar del jugador) y la fase avanza con la distancia recorrida hasta un techo de
 *   cadencia (`cadence`): los habitantes no patinan y el jugador no corretea.
 * - Enganches en los huesos con el marco del rig procedimental en reposo: la herramienta en
 *   `mano_d`, la caja que carga en `pecho` y la manta en `raiz` (que es lo que se tumba).
 */
import * as THREE from 'three';
import { hasModel, modelAnimations, modelObject } from '../assets';
import { outlineMaterial, outlinesOn } from '../outline';
import {
  EYE_ZONE,
  FURS,
  GLOSS_ZONE,
  NO_PAINT,
  PAINT_COLOR,
  PAINT_VERTEX_PARS,
  Zone,
  furColor,
  paintFragmentPars,
  paintLights,
  tailLength,
  type Fur,
} from './catPaint';
import { SICK_MIX, SICK_TINT, type CharacterLook, type RigPose, type RigState } from './character';

export { FURS, furColor, type Fur } from './catPaint';

/** Nombre del modelo en el .glb. */
export const CHARACTER_MODEL = 'persona';

/** Fundido entre clips (s). */
export const CLIP_FADE = 0.25;

/** Huesos de las piezas que se ponen y se quitan (hijos de la cabeza). */
const HAIR_PIECES = ['pelo_corto', 'pelo_melena', 'pelo_rapado', 'pelo_recogido'] as const;
const ACCESSORIES = new Set<string>([...HAIR_PIECES, 'pelo_bollo', 'gorro_lana', 'gorra']);
/** Materiales con color fijo (el color por vértice es el color final). */
const ABSOLUTE = new Set(['detalle', 'botones']);
/** Materiales que forman el abrigo. */
const COAT = new Set(['coat', 'botones']);
/** Material de los párpados cerrados (pieza 'parpados'). */
const LID = 'parpado';
const SHOES = '#3b2a1e';
/** Pelo pintado con el pelaje (cuerpo, mechones y párpados). */
const FURRY = new Set(['skin', 'hair', LID]);
/** Grosor del contorno de tinta por material (1 si no está). */
const OUTLINE_WEIGHT: Record<string, number> = { detalle: 0, botones: 0, eyes: 0, [LID]: 0 };

/** Línea del ojo cerrado (y su versión clara para los gatos negros). */
const LASH = '#4a2228';
const LASH_LIGHT = '#8f8a9a';
/** Colores de `detalle` que llevan brillo de barniz: latón y, en la cara, la nariz. */
const GLOSSY = ['#c9a35a'];
const NOSE = '#f78fa3';

/** Tipo de gato de un aspecto: el suyo (`fur`) o, sin él, uno estable según su «piel» y su pelo. */
export function furFor(look: CharacterLook): Fur {
  if (look.fur !== undefined) return FURS[((Math.floor(look.fur) % FURS.length) + FURS.length) % FURS.length]!;
  let h = 7;
  for (const c of look.skin + '|' + look.hair) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FURS[h % FURS.length]!;
}

const _fb = new THREE.Color();

/** Clip de cada pose quieta (las de andar se deciden aparte, según velocidad, carga y cojera). */
export const POSE_CLIP: Record<Exclude<RigPose, 'walk' | 'stand' | 'wave'>, string> = {
  sit: 'sentado',
  eat: 'comer',
  sitFloor: 'suelo',
  lie: 'dormir',
  work: 'trabajar',
  stir: 'remover',
  kneel: 'arrodillado',
  hammer: 'martillear',
  throw: 'lanzar',
  talk: 'hablar',
  shelter: 'cubierto',
  injured: 'herido',
  cast: 'lanzar_gancho',
  reel: 'recoger',
  use: 'usar',
  drink: 'beber',
  jump: 'saltar',
  cards: 'cartas',
  cardsStand: 'cartas_pie',
  read: 'leer',
};

/**
 * Clips de desplazamiento y su zancada física: metros por ciclo que retrocede el pie apoyado (en el
 * apoyo la cadera barre a velocidad constante; tests/arte_personajes.test.ts lo mide). Hasta el techo
 * de cadencia la fase avanza distancia / zancada y el pie apoyado no patina.
 */
export const STRIDE: Record<string, number> = { andar: 0.915, correr: 1.77, andar_carga: 0.74, cojear: 0.62 };

/**
 * Techo de cadencia (ciclos por segundo, dos pasos por ciclo) de cada clip de desplazamiento. Las
 * patitas del chibi no dan para la velocidad del jugador sin un correteo frenético: por encima del
 * techo el ciclo ya no acelera y el pie patina un poco, como en los dibujos (lo disimulan la zancada
 * larga y el saltito de la carrera). Los habitantes andan por debajo del techo: no patinan.
 */
export const CADENCE_MAX: Record<string, number> = { andar: 2.1, correr: 2.9, andar_carga: 2.0, cojear: 1.8 };

/** Velocidades (m/s) entre las que andar se funde con correr: el jugador anda a 3,4 (solo andar) y corre a 5,6. */
export const RUN_BLEND: readonly [number, number] = [3.8, 5.2];

/** Ciclos de paso por segundo de un clip de desplazamiento a `speed` m/s: distancia / zancada con techo suave. */
export function cadence(clip: string, speed: number): number {
  const f = Math.max(0, speed) / (STRIDE[clip] ?? 1);
  const cap = CADENCE_MAX[clip] ?? 2;
  return f / Math.pow(1 + Math.pow(f / cap, 8), 1 / 8);
}

/** Peso de correr (0..1) a `speed` m/s (el resto es andar). */
export function runWeight(speed: number): number {
  return THREE.MathUtils.clamp((speed - RUN_BLEND[0]) / (RUN_BLEND[1] - RUN_BLEND[0]), 0, 1);
}

/** Todos los clips que el modelo tiene que traer para usarse. */
export const REQUIRED_CLIPS: readonly string[] = [
  ...new Set([...Object.values(POSE_CLIP), 'idle', 'idle_carga', 'idle_cojo', 'andar', 'correr', 'andar_carga', 'cojear', 'saludar', 'saludar_suelo']),
];

/** Posiciones de reposo (coordenadas del gatito chibi: pies en el origen, frente −z) de los enganches. */
const SOCKETS = {
  /** Empuñadura de la herramienta (el `toolMesh` del procedimental, bajo el puño). */
  tool: { bone: 'mano_d', at: new THREE.Vector3(0.24, 0.32, -0.006) },
  /** Caja que carga delante de la barriguita (bajo la cabezota, que mide ~0,6 m). */
  carry: { bone: 'pecho', at: new THREE.Vector3(0, 0.44, -0.33) },
  /** Manta: se tumba con el cuerpo (el `body` del procedimental). */
  blanket: { bone: 'raiz', at: new THREE.Vector3(0, 0, 0) },
  /** Boca, justo bajo la «w» (la lengüita al relamerse). */
  mouth: { bone: 'cabeza', at: new THREE.Vector3(0, 0.694, -0.262) },
} as const;
export type SocketName = keyof typeof SOCKETS;

interface Template {
  position: THREE.BufferAttribute;
  /** Normales lisas del modelo (sombreado suave). */
  normal: THREE.BufferAttribute;
  /** Zona del cuerpo de cada vértice (para pintar el pelaje). */
  zone: Uint8Array;
  /**
   * Posición de reposo de cada vértice en metros (marco del personaje: origen en los pies, frente
   * −z). La de `position` va cuantizada (la escala está en las matrices de enlace).
   */
  rest: Float32Array;
  /** Punto de diseño y zona de cada vértice para el sombreador (ver catPaint.ts). */
  pelo: THREE.BufferAttribute;
  /** Tipo de gato por vértice (atributo constante `gato`): uno por tipo y salud, compartido. */
  kinds: Map<number, THREE.BufferAttribute>;
  /** ¿Es la línea del ojo cerrado? (material de los párpados, color propio). */
  lash: Uint8Array;
  skinIndex: THREE.BufferAttribute;
  skinWeight: THREE.BufferAttribute;
  /** Multiplicador (o color absoluto) RGB por vértice. */
  base: Float32Array;
  /** Material de cada vértice (índice en `slots`). */
  slotOf: Uint8Array;
  slots: string[];
  /** Grosor relativo del contorno de tinta de cada vértice (0 en bigotes, nariz y botones). */
  outlineWeight: THREE.BufferAttribute;
  /** Vértices (tres por triángulo) de cada pieza: 'cuerpo', 'abrigo' y los huesos de ACCESSORIES. */
  pieces: Map<string, Uint16Array>;
  vertexCount: number;
  clips: Map<string, THREE.AnimationClip>;
  /** Inversa de la matriz de reposo (en el espacio del modelo) de cada hueso con enganche. */
  restInverse: Map<string, THREE.Matrix4>;
}

let template: Template | null | undefined;
let sharedMaterial: THREE.MeshToonMaterial | null = null;
let highlightMaterial: THREE.MeshToonMaterial | null = null;
let depthMaterial: THREE.MeshDepthMaterial | null = null;
let toonRamp: THREE.DataTexture | null = null;

/**
 * Rampa del sombreado: sombra, media luz y luz con pasos SUAVES (sin escalones duros, que en una
 * cabeza redonda se verían como parches). El lado de sombra queda bajo: si le llegara mucho sol, el
 * borde de su propia sombra arrojada se vería como una mancha rayada.
 */
function toonGradient(): THREE.DataTexture {
  if (!toonRamp) {
    const n = 128;
    const data = new Uint8Array(n * 4);
    const step = (a: number, b: number, v: number): number => THREE.MathUtils.smoothstep(v, a, b);
    for (let i = 0; i < n; i++) {
      const nl = (i / (n - 1)) * 2 - 1;
      const v = Math.round(255 * (0.2 + 0.56 * step(-0.22, 0.24, nl) + 0.24 * step(0.25, 0.8, nl)));
      data.set([v, v, v, 255], i * 4);
    }
    toonRamp = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
    toonRamp.minFilter = THREE.LinearFilter;
    toonRamp.magFilter = THREE.LinearFilter;
    toonRamp.generateMipmaps = false;
    toonRamp.needsUpdate = true;
  }
  return toonRamp;
}

/** Cuánto se multiplica el margen de sombra propia del gatito (0,05 m en la luz del sol). */
const SELF_SHADOW_PUSH = '2.4';

/** Fuerza del brillo de borde del pelaje (aclara el contorno por dentro de la línea de tinta). */
export const FUR_RIM = 0.6;

/**
 * Pintura del gatito en el sombreador (catPaint.ts) y brillo de borde del pelaje: las caras que se ven de canto reciben un poco más de la luz que ya
 * tienen (pelo esponjoso a contraluz, como en los juegos de Nintendo; de noche no brilla solo). Va
 * dentro de la línea de tinta del contorno: juntos dan el aspecto de dibujo. Unas operaciones por píxel.
 */
function withFurRim(m: THREE.MeshToonMaterial): THREE.MeshToonMaterial {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PAINT_VERTEX_PARS}`)
      .replace('#include <color_vertex>', '#include <color_vertex>\n\tvPelo = pelo;\n\tvGato = gato;')
      // La cabeza es una bola grande y el mapa de sombras, basto: con el margen normal, su propia
      // sombra le pinta rayas en el borde de la luz. Se mide algo más lejos de la superficie.
      .replace('#include <shadowmap_vertex>', THREE.ShaderChunk.shadowmap_vertex.replaceAll('shadowWorldNormal * directionalLightShadows', `${SELF_SHADOW_PUSH} * shadowWorldNormal * directionalLightShadows`));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${paintFragmentPars(SICK_TINT, SICK_MIX)}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PAINT_COLOR}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${paintLights(FUR_RIM)}`);
  };
  m.customProgramCacheKey = () => 'ciudad-flotante-pelaje-v3';
  return m;
}

/** Materiales compartidos por todos los personajes (normal y resaltado). */
function materials(): [THREE.MeshToonMaterial, THREE.MeshToonMaterial] {
  sharedMaterial ??= withFurRim(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() }));
  highlightMaterial ??= withFurRim(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), emissive: new THREE.Color('#2a1f0c') }));
  sharedMaterial.name = 'personaje';
  highlightMaterial.name = 'personaje-resaltado';
  return [sharedMaterial, highlightMaterial];
}

/**
 * Sombra del gatito sin los detalles que no llevan línea (`outlineWeight` 0: bigotes, nariz, ojos,
 * botones): los bigotes dejaban arañazos de sombra en la camisa.
 */
function shadowMaterial(): THREE.MeshDepthMaterial {
  if (!depthMaterial) {
    depthMaterial = new THREE.MeshDepthMaterial();
    depthMaterial.name = 'personaje-sombra';
    depthMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float outlineWeight;')
        .replace('#include <clipping_planes_vertex>', '#include <clipping_planes_vertex>\n\tif ( outlineWeight <= 0.0 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );');
    };
    depthMaterial.customProgramCacheKey = () => 'ciudad-flotante-sombra-gatito';
  }
  return depthMaterial;
}

function skinnedMeshes(root: THREE.Object3D): THREE.SkinnedMesh[] {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) out.push(o as THREE.SkinnedMesh);
  });
  return out;
}

function materialName(m: THREE.Material | THREE.Material[]): string {
  return (Array.isArray(m) ? m[0]?.name : m.name) ?? '';
}

/** Construye la plantilla a partir del modelo cargado (null si falta o le falta algo). */
function buildTemplate(): Template | null {
  const obj = modelObject(CHARACTER_MODEL);
  if (!obj) return null;
  const meshes = skinnedMeshes(obj);
  if (meshes.length === 0) return null;
  const clips = new Map(modelAnimations(CHARACTER_MODEL).map((c) => [c.name, c]));
  if (REQUIRED_CLIPS.some((n) => !clips.has(n))) return null;
  const bones = meshes[0]!.skeleton.bones;
  const slots: string[] = [];
  let vertexCount = 0;
  let indexCount = 0;
  for (const m of meshes) {
    vertexCount += m.geometry.getAttribute('position').count;
    indexCount += m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position').count;
  }
  if (vertexCount > 65535) return null;
  const pos = new Float32Array(vertexCount * 3);
  const rest = new Float32Array(vertexCount * 3);
  const nor = new Float32Array(vertexCount * 3);
  obj.updateMatrixWorld(true);
  const toModel = obj.matrixWorld.clone().invert();
  const _rv = new THREE.Vector3();
  const si = new Uint16Array(vertexCount * 4);
  const sw = new Float32Array(vertexCount * 4);
  const base = new Float32Array(vertexCount * 3);
  const slotOf = new Uint8Array(vertexCount);
  const index = new Uint16Array(indexCount);
  let v0 = 0;
  let i0 = 0;
  for (const m of meshes) {
    const g = m.geometry;
    const p = g.getAttribute('position');
    const c = g.getAttribute('color');
    const nn = g.getAttribute('normal');
    const ji = g.getAttribute('skinIndex');
    const jw = g.getAttribute('skinWeight');
    const name = materialName(m.material);
    let slot = slots.indexOf(name);
    if (slot < 0) slot = slots.push(name) - 1;
    for (let i = 0; i < p.count; i++) {
      const v = v0 + i;
      pos[v * 3] = p.getX(i);
      pos[v * 3 + 1] = p.getY(i);
      pos[v * 3 + 2] = p.getZ(i);
      m.getVertexPosition(i, _rv).applyMatrix4(m.matrixWorld).applyMatrix4(toModel);
      rest[v * 3] = _rv.x;
      rest[v * 3 + 1] = _rv.y;
      rest[v * 3 + 2] = _rv.z;
      if (nn) {
        nor[v * 3] = nn.getX(i);
        nor[v * 3 + 1] = nn.getY(i);
        nor[v * 3 + 2] = nn.getZ(i);
      } else nor[v * 3 + 1] = 1;
      base[v * 3] = c ? c.getX(i) : 1;
      base[v * 3 + 1] = c ? c.getY(i) : 1;
      base[v * 3 + 2] = c ? c.getZ(i) : 1;
      for (let k = 0; k < 4; k++) {
        si[v * 4 + k] = ji.getComponent(i, k);
        sw[v * 4 + k] = jw.getComponent(i, k);
      }
      slotOf[v] = slot;
    }
    const idx = g.index;
    const n = idx ? idx.count : p.count;
    for (let k = 0; k < n; k++) index[i0 + k] = v0 + (idx ? idx.getX(k) : k);
    v0 += p.count;
    i0 += n;
  }
  // Pieza de cada triángulo: la del hueso accesorio dominante de su primer vértice, el abrigo por material.
  const pieceOfVertex = (v: number): string => {
    let best = -1;
    let bw = 0;
    for (let k = 0; k < 4; k++) {
      if (sw[v * 4 + k]! > bw) {
        bw = sw[v * 4 + k]!;
        best = si[v * 4 + k]!;
      }
    }
    const bone = bones[best]?.name ?? '';
    if (ACCESSORIES.has(bone)) return bone;
    const slot = slots[slotOf[v]!]!;
    if (slot === LID) return 'parpados';
    return COAT.has(slot) ? 'abrigo' : 'cuerpo';
  };
  const zone = new Uint8Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    let best = -1;
    let bw = 0;
    for (let k = 0; k < 4; k++) {
      if (sw[v * 4 + k]! > bw) {
        bw = sw[v * 4 + k]!;
        best = si[v * 4 + k]!;
      }
    }
    const b = bones[best]?.name ?? '';
    // la base de la cola pesa sobre todo en la cadera, pero es cola
    const tail = [0, 1, 2, 3].some((k) => sw[v * 4 + k]! > 0 && (bones[si[v * 4 + k]!]?.name ?? '').startsWith('cola'));
    zone[v] = tail
      ? Zone.Tail
      : b.startsWith('oreja')
        ? Zone.Ear
        : b.startsWith('mano')
          ? Zone.Hand
          : b.startsWith('pie') || b.startsWith('pierna')
            ? Zone.Foot
            : b.startsWith('antebrazo') || b.startsWith('brazo')
              ? Zone.Arm
              : b === 'cabeza' || b.startsWith('pelo') || b.startsWith('gorr')
                ? Zone.Head
                : Zone.Body;
  }
  const lists = new Map<string, number[]>();
  for (let t = 0; t < indexCount; t += 3) {
    const piece = pieceOfVertex(index[t]!);
    let l = lists.get(piece);
    if (!l) lists.set(piece, (l = []));
    l.push(index[t]!, index[t + 1]!, index[t + 2]!);
  }
  const pieces = new Map([...lists].map(([k, v]) => [k, Uint16Array.from(v)]));
  if (!pieces.has('cuerpo')) return null;
  // Enganches: inversa de la matriz de reposo de su hueso, en el espacio del modelo.
  obj.updateMatrixWorld(true);
  const rootInv = obj.matrixWorld.clone().invert();
  const restInverse = new Map<string, THREE.Matrix4>();
  for (const s of Object.values(SOCKETS)) {
    const bone = obj.getObjectByName(s.bone);
    if (!bone) return null;
    restInverse.set(s.bone, rootInv.clone().multiply(bone.matrixWorld).invert());
  }
  // Contorno: entero en el cuerpo y la ropa, fino en ojos y párpados, ninguno en los detalles
  // pequeños (bigotes, nariz, boca, botones), que con línea serían manchas oscuras.
  const ow = new Float32Array(vertexCount);
  const slotW = slots.map((s) => OUTLINE_WEIGHT[s] ?? 1);
  // y a media línea los mechoncitos de las orejas
  for (let v = 0; v < vertexCount; v++) ow[v] = slotW[slotOf[v]!]! * (zone[v] === Zone.Ear && slots[slotOf[v]!] === 'hair' ? 0.4 : 1);
  // mechones de la coronilla: de un solo color (el de las rayas en los atigrados)
  const tuft = new Uint8Array(vertexCount);
  for (const [name, list] of pieces) if (name.startsWith('pelo_') && name !== 'pelo_melena') for (const v of list) tuft[v] = 1;
  const { pelo, lash } = paintCoords(vertexCount, rest, base, zone, slotOf, slots, tuft);
  return {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: new THREE.Float32BufferAttribute(nor, 3),
    outlineWeight: new THREE.Float32BufferAttribute(ow, 1),
    zone,
    rest,
    pelo: new THREE.Float32BufferAttribute(pelo, 4),
    kinds: new Map(),
    lash,
    skinIndex: new THREE.Uint16BufferAttribute(si, 4),
    skinWeight: new THREE.Float32BufferAttribute(sw, 4),
    base,
    slotOf,
    slots,
    pieces,
    vertexCount,
    clips,
    restInverse,
  };
}

/**
 * Plantilla compartida (se construye la primera vez); null si el modelo no está cargado o no sirve
 * (entonces los personajes usan el rig procedimental). Si aún no está cargado no se recuerda el
 * resultado: un personaje creado más tarde lo usará.
 */
export function characterTemplate(): Template | null {
  if (template === undefined) {
    if (!hasModel(CHARACTER_MODEL)) return null;
    try {
      template = buildTemplate();
      if (!template) console.warn(`El modelo «${CHARACTER_MODEL}» no trae todo lo que necesita el personaje; se usa el procedimental`);
    } catch (err) {
      console.warn('Modelo de personaje no válido; se usa el procedimental', err);
      template = null;
    }
  }
  return template;
}

const _dp = new THREE.Vector3();

/**
 * Proporciones chibi (las de `CHIBI` en personas.py): el modelo se diseña con las medidas de
 * siempre y luego cada hueso se escala alrededor de su articulación. Por zona: articulación en el
 * modelo chibi (y, z del juego), la misma en el diseño y la escala (x, y, z). Sirve para pintar el
 * pelaje con las coordenadas de diseño (rayas y manchas con el mismo dibujo y tamaño relativo).
 */
const CHIBI_ZONE: Record<Zone, { at: [number, number, number]; design: [number, number, number]; k: [number, number, number] }> = {
  [Zone.Head]: { at: [0, 0.666, 0], design: [0, 1.26, 0], k: [0.95, 0.95, 0.95] },
  [Zone.Ear]: { at: [0, 0.666, 0], design: [0, 1.26, 0], k: [0.95, 0.95, 0.95] },
  [Zone.Tail]: { at: [0, 0.378, 0.143], design: [0, 0.86, 0.13], k: [0.62, 0.62, 0.62] },
  [Zone.Arm]: { at: [0.2397, 0.6156, 0], design: [0.235, 1.19, 0], k: [0.95, 0.55, 0.95] },
  [Zone.Hand]: { at: [0.2397, 0.4011, 0], design: [0.235, 0.8, 0], k: [0.95, 0.95, 0.95] },
  [Zone.Foot]: { at: [0.108, 0.068, 0], design: [0.09, 0.08, 0], k: [0.85, 0.85, 0.85] },
  [Zone.Body]: { at: [0, 0.4068, 0], design: [0, 0.9, 0], k: [1.1, 0.72, 1.1] },
};

/** Punto de diseño (medidas de antes del chibi) de un punto de reposo del modelo en una zona. */
export function designPoint(zone: Zone, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const c = CHIBI_ZONE[zone];
  // brazos, manos y pies: la articulación está a cada lado (simétrica en x)
  const dx = c.at[0] === 0 ? x / c.k[0] : Math.sign(x || 1) * (c.design[0] + (Math.abs(x) - c.at[0]) / c.k[0]);
  return out.set(
    dx,
    c.design[1] + (y - c.at[1]) / c.k[1],
    c.design[2] + (z - c.at[2]) / c.k[2],
  );
}

/**
 * Atributo `pelo` (catPaint.ts): punto de diseño y zona de los vértices de pelo, posición dentro del
 * óvalo en los ojos y marca de barniz en la nariz y los metales.
 */
function paintCoords(count: number, rest: Float32Array, base: Float32Array, zone: Uint8Array, slotOf: Uint8Array, slots: string[], tuft: Uint8Array): { pelo: Float32Array; lash: Uint8Array } {
  const pelo = new Float32Array(count * 4);
  const lash = new Uint8Array(count);
  const glossy = GLOSSY.map((c) => new THREE.Color(c));
  const nose = new THREE.Color(NOSE);
  const near = (k: number, c: THREE.Color): boolean => Math.abs(base[k]! - c.r) + Math.abs(base[k + 1]! - c.g) + Math.abs(base[k + 2]! - c.b) < 0.03;
  // caja de cada ojo (izquierdo y derecho): su óvalo va de −1 a 1
  const eye = [new THREE.Box2(), new THREE.Box2()];
  const p2 = new THREE.Vector2();
  for (let v = 0; v < count; v++) if (slots[slotOf[v]!] === 'eyes') eye[rest[v * 3]! > 0 ? 1 : 0]!.expandByPoint(p2.set(rest[v * 3]!, rest[v * 3 + 1]!));
  for (let v = 0; v < count; v++) {
    const k = v * 3;
    const o = v * 4;
    const slot = slots[slotOf[v]!]!;
    const z = zone[v]! as Zone;
    pelo[o + 3] = NO_PAINT;
    if (slot === LID && base[k]! < 0.3) lash[v] = 1;
    else if (FURRY.has(slot)) {
      designPoint(z, rest[k]!, rest[k + 1]!, rest[k + 2]!, _dp);
      pelo[o] = z === Zone.Tail ? tailLength(_dp.y, _dp.z) : _dp.x;
      pelo[o + 1] = _dp.y;
      pelo[o + 2] = -_dp.z;
      if (tuft[v]) pelo.set([0, 1.76, 0.05], o);
      pelo[o + 3] = z;
    } else if (slot === 'eyes') {
      const side = rest[k]! > 0 ? 1 : 0;
      const b = eye[side]!;
      pelo[o] = ((rest[k]! - b.min.x) / (b.max.x - b.min.x)) * 2 - 1;
      pelo[o + 1] = ((rest[k + 1]! - b.min.y) / (b.max.y - b.min.y)) * 2 - 1;
      pelo[o + 2] = side * 2 - 1;
      pelo[o + 3] = EYE_ZONE;
    } else if (slot === 'botones' || (slot === 'detalle' && (glossy.some((c) => near(k, c)) || (z === Zone.Head && near(k, nose))))) pelo[o + 3] = GLOSS_ZONE;
  }
  return { pelo, lash };
}

/** Atributo `gato` de un tipo de pelaje (y salud): uno por tipo, compartido por todos sus gatos. */
function kindAttribute(t: Template, fur: Fur, sick: boolean): THREE.BufferAttribute {
  const kind = Math.max(0, FURS.indexOf(fur)) + (sick ? 100 : 0);
  let a = t.kinds.get(kind);
  if (!a) t.kinds.set(kind, (a = new THREE.Float32BufferAttribute(new Float32Array(t.vertexCount).fill(kind), 1)));
  return a;
}

/** Olvida la plantilla (pruebas: tras cambiar los modelos cargados). */
export function resetCharacterTemplate(): void {
  template = undefined;
}

/**
 * Piezas visibles con un aspecto: mechones, pompón (sin gorro), gorro y abrigo. Bajo un gorro solo
 * asoman los mofletes lanudos (los mechones de la coronilla quedan tapados).
 */
export function piecesFor(look: CharacterLook): string[] {
  const style = HAIR_PIECES[((look.hairStyle % 4) + 4) % 4]!;
  const out = ['cuerpo'];
  if (look.hat === 'none' || style === 'pelo_melena') out.push(style);
  if (look.hairStyle === 3 && look.hat === 'none') out.push('pelo_bollo');
  if (look.hat === 'beanie') out.push('gorro_lana');
  if (look.hat === 'cap') out.push('gorra');
  if (look.coat) out.push('abrigo');
  return out;
}

const _c = new THREE.Color();
const _fl = new THREE.Color();
const _q = new THREE.Quaternion();
const _qr = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

interface Layer {
  action: THREE.AnimationAction;
  weight: number;
}

/** Un personaje con el modelo de Blender (lo crea y lo maneja CharacterRig). */
export class CharacterModel {
  /** Copia del modelo (origen en los pies, frente hacia −z). */
  readonly object: THREE.Group;
  readonly mesh: THREE.SkinnedMesh;
  /**
   * Contorno de tinta (render/outline.ts): la misma geometría y el mismo esqueleto, por las caras
   * traseras e hinchada. Hijo de `mesh` (hereda su visibilidad); oculto en calidad baja.
   */
  readonly outline: THREE.SkinnedMesh;
  private geometry = new THREE.BufferGeometry();
  private color: THREE.Float32BufferAttribute;
  /** Índice con sitio para todas las piezas: cada aspecto lo rellena y fija el rango de dibujo. */
  private index: THREE.BufferAttribute;
  private mixer: THREE.AnimationMixer;
  private layers = new Map<string, Layer>();
  private phase = 0;
  /** Cadencia actual del paso (ciclos por segundo). */
  private rate = 0;
  private eyesClosed = false;
  /** Segundos hasta el próximo parpadeo (o, con `blinking`, hasta abrir los ojos). */
  private blinkIn: number;
  private blinking = false;
  private blinks = 0;
  private look: CharacterLook;
  private highlighted = false;
  /** Tipo de gato del aspecto actual. */
  fur: Fur;
  /** Clip principal que se está mostrando (para pruebas y depuración). */
  clip = '';

  /** Peso de cada clip activo (pruebas y depuración). */
  weights(): Record<string, number> {
    return Object.fromEntries([...this.layers].map(([k, l]) => [k, l.weight]));
  }

  /** Fase (0..1) del ciclo de paso, que avanza con la distancia recorrida. */
  get stepPhase(): number {
    return this.phase;
  }

  constructor(
    private readonly tpl: Template,
    look: CharacterLook,
    private readonly seed = 0,
  ) {
    const obj = modelObject(CHARACTER_MODEL)!;
    this.object = obj;
    obj.name = 'personaje-modelo';
    const meshes = skinnedMeshes(obj);
    // Se queda con una de las primitivas (ya enlazada a sus huesos) y le pone la geometría fusionada.
    this.mesh = meshes[0]!;
    for (const m of meshes.slice(1)) m.removeFromParent();
    this.color = new THREE.Float32BufferAttribute(new Float32Array(tpl.vertexCount * 3), 3);
    let cap = 0;
    for (const p of tpl.pieces.values()) cap += p.length;
    this.index = new THREE.BufferAttribute(new Uint16Array(cap), 1);
    this.geometry.setIndex(this.index);
    this.geometry.setAttribute('position', tpl.position);
    this.geometry.setAttribute('normal', tpl.normal);
    this.geometry.setAttribute('skinIndex', tpl.skinIndex);
    this.geometry.setAttribute('skinWeight', tpl.skinWeight);
    this.geometry.setAttribute('color', this.color);
    this.geometry.setAttribute('outlineWeight', tpl.outlineWeight);
    this.geometry.setAttribute('pelo', tpl.pelo);
    this.mesh.geometry = this.geometry;
    this.mesh.material = materials()[0];
    this.mesh.name = 'personaje';
    this.mesh.castShadow = true;
    this.mesh.customDepthMaterial = shadowMaterial();
    this.mesh.receiveShadow = true;
    // Esfera que abarca cualquier pose (de pie, sentado, tumbado hacia +z, brazos arriba): la de
    // three.js se calcularía una sola vez con la primera pose.
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0.45), 1.6);
    const ol = new THREE.SkinnedMesh(this.geometry, outlineMaterial({ weight: true }));
    ol.name = 'personaje-contorno';
    ol.castShadow = false;
    ol.receiveShadow = false;
    ol.bind(this.mesh.skeleton, this.mesh.bindMatrix);
    ol.boundingSphere = this.mesh.boundingSphere;
    ol.visible = outlinesOn();
    this.mesh.add(ol);
    this.outline = ol;
    this.mixer = new THREE.AnimationMixer(obj);
    this.look = look;
    this.fur = furFor(look);
    this.blinkIn = 1 + (((seed * 0.731) % 1) + 1) % 1 * 3;
    this.applyLook(look);
  }

  /** Colores e índice del aspecto (piezas visibles). */
  applyLook(look: CharacterLook): void {
    const t = this.tpl;
    this.look = look;
    const fur = (this.fur = furFor(look));
    const colors: Record<string, string> = {
      shirt: look.shirt,
      pants: look.pants,
      shoes: SHOES,
      hat: look.hatColor,
      coat: look.coat ?? look.shirt,
      eyes: fur.eyes,
    };
    const slotColor = t.slots.map((s) => (ABSOLUTE.has(s) || FURRY.has(s) ? null : _c.set(colors[s] ?? '#ffffff').clone()));
    const furry = t.slots.map((s) => FURRY.has(s));
    const arr = this.color.array as Float32Array;
    // el sombreador pinta encima las rayas, manchas y blancos de su tipo (atributo `gato`)
    this.geometry.setAttribute('gato', kindAttribute(t, fur, !!look.sick));
    // enfermo: el pelo tira a verdoso
    const coat = _fb.set(fur.base);
    if (look.sick) coat.lerp(_c.set(SICK_TINT), SICK_MIX);
    // línea del ojo cerrado: oscura, o clara en los gatos negros
    const lash = _fl.set(coat.r + coat.g + coat.b < 0.25 ? LASH_LIGHT : LASH);
    for (let v = 0; v < t.vertexCount; v++) {
      const slot = t.slotOf[v]!;
      const k = v * 3;
      if (t.lash[v]) {
        lash.toArray(arr, k);
        continue;
      }
      if (furry[slot]) {
        arr[k] = coat.r * t.base[k]!;
        arr[k + 1] = coat.g * t.base[k + 1]!;
        arr[k + 2] = coat.b * t.base[k + 2]!;
        continue;
      }
      const c = slotColor[slot];
      arr[k] = c ? c.r * t.base[k]! : t.base[k]!;
      arr[k + 1] = c ? c.g * t.base[k + 1]! : t.base[k + 1]!;
      arr[k + 2] = c ? c.b * t.base[k + 2]! : t.base[k + 2]!;
    }
    this.color.needsUpdate = true;
    this.rebuildIndex();
  }

  /** Color final (lineal) de un vértice, con el pelaje que pinta el sombreador (pruebas). */
  paintedColor(v: number, out = new THREE.Color()): THREE.Color {
    const t = this.tpl;
    out.fromBufferAttribute(this.color, v);
    const zone = t.pelo.getW(v);
    if (zone < 0 || zone >= EYE_ZONE) return out;
    furColor(this.fur, zone as Zone, t.pelo.getX(v), t.pelo.getY(v), t.pelo.getZ(v), out);
    if (this.look.sick) out.lerp(_c.set(SICK_TINT), SICK_MIX);
    out.r *= t.base[v * 3]!;
    out.g *= t.base[v * 3 + 1]!;
    out.b *= t.base[v * 3 + 2]!;
    return out;
  }

  /** Índice con las piezas del aspecto (y los párpados si tiene los ojos cerrados). */
  private rebuildIndex(): void {
    const t = this.tpl;
    const index = this.index.array as Uint16Array;
    let o = 0;
    const names = piecesFor(this.look);
    if (this.eyesClosed) names.push('parpados');
    for (const name of names) {
      const p = t.pieces.get(name);
      if (!p) continue;
      index.set(p, o);
      o += p.length;
    }
    this.index.needsUpdate = true;
    this.geometry.setDrawRange(0, o);
  }

  /** Vértices de índice que se dibujan con el aspecto actual (tres por triángulo). */
  get indexCount(): number {
    return this.geometry.drawRange.count;
  }

  /** ¿Tiene los ojos cerrados (dormido o a mitad de un parpadeo)? */
  get eyesShut(): boolean {
    return this.eyesClosed;
  }

  /** Parpadeos hechos (pruebas). */
  get blinkCount(): number {
    return this.blinks;
  }

  /** Ojos cerrados (dormido o parpadeando): muestra los párpados encima de los ojos. */
  private setEyesClosed(closed: boolean): void {
    if (closed === this.eyesClosed) return;
    this.eyesClosed = closed;
    this.rebuildIndex();
  }

  /** Parpadeo: cada 2–5,5 s (distinto en cada gato), 0,12 s con los ojos cerrados. */
  private blink(dt: number): boolean {
    this.blinkIn -= dt;
    if (this.blinkIn <= 0) {
      this.blinking = !this.blinking;
      if (this.blinking) this.blinks++;
      const r = Math.abs(Math.sin((this.seed + 1) * 12.9898 + this.blinks * 78.233)) % 1;
      this.blinkIn = this.blinking ? 0.12 : 2 + r * 3.5;
    }
    return this.blinking;
  }

  setHighlight(on: boolean): void {
    if (on === this.highlighted) return;
    this.highlighted = on;
    this.mesh.material = materials()[on ? 1 : 0];
    // el objetivo resaltado lleva la línea dorada
    this.outline.material = outlineMaterial({ weight: true, highlight: on });
  }

  /**
   * Objeto enganchado a un hueso con el marco del rig procedimental en reposo (la herramienta, la
   * caja o la manta se colocan igual que antes).
   */
  socket(name: SocketName): THREE.Object3D {
    const s = SOCKETS[name];
    const bone = this.object.getObjectByName(s.bone)!;
    const o = new THREE.Object3D();
    o.name = `enganche-${name}`;
    _m.makeTranslation(s.at.x, s.at.y, s.at.z).premultiply(this.tpl.restInverse.get(s.bone)!);
    _m.decompose(o.position, o.quaternion, o.scale);
    bone.add(o);
    return o;
  }

  /** Clips objetivo (con su peso) para un estado; actualiza la fase de los de andar. */
  private targets(st: RigState, dt: number): Record<string, number> {
    const sp = Math.max(0, st.speed);
    if (st.pose === 'walk' || st.pose === 'stand') {
      if (sp > 0.15) {
        let out: Record<string, number>;
        if (st.carry) {
          out = { andar_carga: 1 };
          this.rate = cadence('andar_carga', sp);
        } else if (st.limp) {
          out = { cojear: 1 };
          this.rate = cadence('cojear', sp);
        } else {
          const run = runWeight(sp);
          out = run >= 1 ? { correr: 1 } : run <= 0 ? { andar: 1 } : { andar: 1 - run, correr: run };
          this.rate = THREE.MathUtils.lerp(cadence('andar', sp), cadence('correr', sp), run);
        }
        this.phase = (this.phase + this.rate * dt) % 1;
        return out;
      }
      this.coast(dt);
      return { [st.carry ? 'idle_carga' : st.limp ? 'idle_cojo' : 'idle']: 1 };
    }
    this.coast(dt);
    if (st.pose === 'wave') return { [sp < 0.01 ? 'saludar_suelo' : 'saludar']: 1 };
    return { [POSE_CLIP[st.pose]]: 1 };
  }

  /**
   * Sin andar: el paso no se queda congelado a medias mientras se funde (la pierna en el aire); la
   * fase sigue a la última cadencia, frenando con el peso que les queda a los clips de paso.
   */
  private coast(dt: number): void {
    let w = 0;
    for (const [name, layer] of this.layers) if (name in STRIDE) w = Math.max(w, layer.weight);
    if (w <= 0) {
      this.rate = 0;
      return;
    }
    this.phase = (this.phase + this.rate * w * dt) % 1;
  }

  /** Avanza la animación (`dt` en segundos reales). */
  animate(st: RigState, dt: number): void {
    const want = this.targets(st, dt);
    const step = dt / CLIP_FADE;
    for (const name of Object.keys(want)) {
      if (this.layers.has(name)) continue;
      const clip = this.tpl.clips.get(name);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      action.reset();
      action.setLoop(THREE.LoopRepeat, Infinity);
      // Cada personaje empieza los ciclos en un punto distinto (no van todos a la vez).
      action.time = (((this.seed * 0.618 + name.length * 0.13) % 1) + 1) % 1 * clip.duration;
      action.setEffectiveWeight(0);
      action.play();
      this.layers.set(name, { action, weight: 0 });
    }
    let main = '';
    let mainW = -1;
    for (const [name, layer] of this.layers) {
      const target = want[name] ?? 0;
      layer.weight += THREE.MathUtils.clamp(target - layer.weight, -step, step);
      if (layer.weight <= 0 && target <= 0) {
        layer.action.stop();
        this.layers.delete(name);
        continue;
      }
      layer.action.setEffectiveWeight(layer.weight);
      if (name in STRIDE) {
        // Sincronizados con la distancia recorrida (y entre sí, al mezclar andar y correr).
        layer.action.timeScale = 0;
        layer.action.time = this.phase * layer.action.getClip().duration;
      } else layer.action.timeScale = 1;
      if (target > mainW) {
        mainW = target;
        main = name;
      }
    }
    this.clip = main;
    this.outline.visible = outlinesOn();
    this.mixer.update(dt);
    const blink = this.blink(dt);
    this.setEyesClosed(st.pose === 'lie' || blink);
  }

  /**
   * Inclinación (rad, sobre x) del eje de la mano respecto al personaje, con el mismo sentido que
   * `shRX + elR + torsoX` del procedimental. Necesita las matrices al día.
   */
  handPitch(socket: THREE.Object3D, root: THREE.Object3D): number {
    socket.getWorldQuaternion(_q);
    root.getWorldQuaternion(_qr);
    _q.premultiply(_qr.invert());
    _v.set(0, -1, 0).applyQuaternion(_q);
    return Math.atan2(-_v.z, -_v.y);
  }

  /** Orientación de `socket` respecto a `root` (para dejar un objeto con una orientación fija). */
  socketToRoot(socket: THREE.Object3D, root: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
    socket.getWorldQuaternion(out);
    root.getWorldQuaternion(_qr);
    return out.premultiply(_qr.invert());
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.object);
    // Los búferes de posición, normales, huesos y pesos son de la plantilla (compartidos): solo se
    // liberan el color y el índice propios.
    this.geometry.deleteAttribute('position');
    this.geometry.deleteAttribute('normal');
    this.geometry.deleteAttribute('skinIndex');
    this.geometry.deleteAttribute('skinWeight');
    this.geometry.deleteAttribute('outlineWeight');
    this.geometry.deleteAttribute('pelo');
    this.geometry.deleteAttribute('gato');
    this.geometry.dispose();
    // la textura de huesos del esqueleto (se crea al dibujarlo la primera vez)
    this.mesh.skeleton.dispose();
    this.object.removeFromParent();
  }
}
