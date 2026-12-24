/**
 * CONTORNO DE TINTA (dirección de arte cartoon): "casco invertido" barato para que los gatitos y los
 * muebles se lean como dibujos con su línea azul tinta, como la interfaz.
 *
 * Técnica: se dibuja otra vez la MISMA geometría (sin copiarla: comparte búferes) solo por sus caras
 * traseras, hinchada a lo largo de la normal en el espacio de la cámara. Lo que asoma alrededor de
 * la silueta (y de los brazos por delante del cuerpo) es la línea. Sin pasadas a pantalla completa
 * ni texturas: un vértice más por vértice y unos pocos píxeles de relleno.
 *
 *  - Grosor en píxeles de pantalla (CSS) según la distancia: más gruesa de cerca, fina de lejos y se
 *    desvanece del todo a ~80 m (más lejos solo ensuciaría). Así un gatito en primer plano tiene una
 *    línea clara y el barco visto desde fuera (construcción) conserva un trazo fino.
 *  - Mallas con normales lisas (los gatitos) usan su `normal`; las de facetas planas (muebles), un
 *    atributo `outlineNormal` con la normal media de cada esquina (`smoothNormals`): con la normal
 *    plana el contorno se abriría en las aristas.
 *  - `outlineWeight` (opcional, 0..1 por vértice) adelgaza o quita la línea en detalles pequeños
 *    (bigotes, nariz, botones), que con contorno serían manchas.
 *  - Calidad baja: sin contornos (`setOutlineQuality`). Las vistas consultan `outlinesOn()` y ocultan
 *    sus mallas de contorno (no cuentan como llamadas de dibujo).
 *
 * El color no pasa por el tono (toneMapped false): la tinta es exactamente la de la interfaz; la
 * niebla sí la funde con la distancia.
 */
import * as THREE from 'three';
import type { Quality } from '../game/types';

/** Parámetros del aspecto (un solo sitio para ajustar a ojo; las pruebas los leen). */
export const OUTLINE = {
  /** Azul tinta de la interfaz (theme.css). */
  ink: '#1c2b4a',
  /** Línea dorada del objetivo resaltado. */
  highlight: '#ffcf5a',
  /** Grosor (px CSS) de cerca y de lejos, y distancias (m) entre las que pasa de uno a otro. */
  nearPx: 2.4,
  farPx: 1.1,
  near: 2.5,
  far: 24,
  /** Grosor (px CSS) de la línea dorada, de cerca y de lejos: asoma por fuera de la de tinta. */
  goldNearPx: 5.2,
  goldFarPx: 3,
  /** La línea se desvanece entre estas distancias (m): sigue en la vista de construcción (~40 m). */
  fadeStart: 52,
  fadeEnd: 78,
} as const;

/** Uniformes compartidos por todos los materiales de contorno (los rellena el Renderer). */
export const outlineUniforms = {
  /** Alto del lienzo en píxeles CSS (el grosor se da en píxeles de interfaz en cualquier calidad). */
  uViewH: { value: 720 },
  uPx: { value: new THREE.Vector4(OUTLINE.nearPx, OUTLINE.farPx, OUTLINE.near, OUTLINE.far) },
  uPxGold: { value: new THREE.Vector4(OUTLINE.goldNearPx, OUTLINE.goldFarPx, OUTLINE.near, OUTLINE.far) },
  uFade: { value: new THREE.Vector2(OUTLINE.fadeStart, OUTLINE.fadeEnd) },
};

let enabled = false;

/** Contornos según la calidad: ninguno en baja. */
export function setOutlineQuality(q: Quality): void {
  enabled = q !== 'baja';
}

/** ¿Se dibujan los contornos? (falso hasta que el Renderer fija una calidad media o alta). */
export function outlinesOn(): boolean {
  return enabled;
}

/** Alto del lienzo en píxeles CSS (lo llama el Renderer al cambiar de tamaño). */
export function setOutlineViewHeight(cssPx: number): void {
  if (Number.isFinite(cssPx) && cssPx > 0) outlineUniforms.uViewH.value = cssPx;
}

const VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <fog_pars_vertex>
#ifdef OUTLINE_SMOOTH
attribute vec3 outlineNormal;
#endif
#ifdef OUTLINE_WEIGHT
attribute float outlineWeight;
#endif
uniform float uViewH;
uniform vec4 uPx;
uniform vec2 uFade;
void main() {
#ifdef OUTLINE_SMOOTH
	vec3 objectNormal = outlineNormal;
#else
	vec3 objectNormal = normal;
#endif
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <begin_vertex>
	#include <skinning_vertex>
	vec4 mvPosition = modelViewMatrix * vec4( transformed, 1.0 );
	float d = max( 0.05, -mvPosition.z );
	float px = mix( uPx.x, uPx.y, smoothstep( uPx.z, uPx.w, d ) ) * ( 1.0 - smoothstep( uFade.x, uFade.y, d ) );
#ifdef OUTLINE_WEIGHT
	px *= outlineWeight;
#endif
	// metros que mide un píxel a esa distancia (cámara en perspectiva: projectionMatrix[1][1] = 1/tan(fov/2))
	float w = px * 2.0 * d / ( projectionMatrix[ 1 ][ 1 ] * uViewH );
	vec3 nv = normalize( normalMatrix * objectNormal );
	mvPosition.xyz += nv * w;
	// un poco hacia atrás: la línea no asoma por delante en los pliegues (cuello, axilas)
	mvPosition.z -= w * 0.7;
	gl_Position = projectionMatrix * mvPosition;
#ifdef OUTLINE_WEIGHT
	// sin línea (ojos, bigotes, nariz): fuera de la vista; sin grosor dejaría motas en su borde
	if ( outlineWeight <= 0.0 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
#endif
	#include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
#include <common>
#include <fog_pars_fragment>
void main() {
	gl_FragColor = vec4( uColor, 1.0 );
	#include <colorspace_fragment>
	#include <fog_fragment>
}
`;

/** Clave de caché de cada variante (con piel / normales lisas / peso por vértice). */
function makeMaterial(color: string, opts: { smooth?: boolean; weight?: boolean; highlight?: boolean }): THREE.ShaderMaterial {
  const defines: Record<string, string> = {};
  if (opts.smooth) defines['OUTLINE_SMOOTH'] = '';
  if (opts.weight) defines['OUTLINE_WEIGHT'] = '';
  const m = new THREE.ShaderMaterial({
    name: 'contorno',
    defines,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uViewH: outlineUniforms.uViewH,
      uPx: opts.highlight ? outlineUniforms.uPxGold : outlineUniforms.uPx,
      uFade: outlineUniforms.uFade,
      uColor: { value: new THREE.Color(color) },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.BackSide,
    fog: true,
  });
  m.toneMapped = false;
  return m;
}

const cache = new Map<string, THREE.ShaderMaterial>();

/**
 * Material de contorno compartido. `smooth`: lee `outlineNormal` (mallas de facetas planas);
 * `weight`: lee `outlineWeight`; `highlight`: línea dorada del objetivo.
 */
export function outlineMaterial(opts: { smooth?: boolean; weight?: boolean; highlight?: boolean } = {}): THREE.ShaderMaterial {
  const key = `${opts.smooth ? 's' : ''}${opts.weight ? 'w' : ''}${opts.highlight ? 'h' : ''}`;
  let m = cache.get(key);
  if (!m) cache.set(key, (m = makeMaterial(opts.highlight ? OUTLINE.highlight : OUTLINE.ink, opts)));
  return m;
}

/* ------------------------------------------------------------------ */
/* Normales lisas para el contorno de mallas de facetas planas          */
/* ------------------------------------------------------------------ */

const smoothCache = new WeakMap<THREE.BufferGeometry, Float32Array>();

/**
 * Normal media de cada vértice entre todos los que ocupan su misma posición (al milímetro), en el
 * orden de vértices NO indexado de la geometría (el que usa `bakeParts`). Se calcula una vez por
 * geometría (los modelos de muebles están en caché) y se reutiliza.
 */
export function smoothNormals(geo: THREE.BufferGeometry): Float32Array {
  const hit = smoothCache.get(geo);
  if (hit) return hit;
  const pa = geo.getAttribute('position');
  const na = geo.getAttribute('normal');
  const idx = geo.index;
  const n = idx ? idx.count : pa ? pa.count : 0;
  const out = new Float32Array(n * 3);
  if (!pa || n === 0) {
    smoothCache.set(geo, out);
    return out;
  }
  const vi = (i: number): number => (idx ? idx.getX(i) : i);
  // Suma de normales por posición: clave numérica exacta (sin cadenas) con la posición al milímetro.
  const keys = new Map<number, number>();
  const slotOf = new Int32Array(n);
  const sums: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = vi(i);
    // ±65 m al milímetro: 17 bits por eje, 51 en total (exacto en un double)
    const qx = THREE.MathUtils.clamp(Math.round(pa.getX(v) * 1000), -65535, 65535) + 65536;
    const qy = THREE.MathUtils.clamp(Math.round(pa.getY(v) * 1000), -65535, 65535) + 65536;
    const qz = THREE.MathUtils.clamp(Math.round(pa.getZ(v) * 1000), -65535, 65535) + 65536;
    const h = (qx * 131072 + qy) * 131072 + qz;
    let s = keys.get(h);
    if (s === undefined) {
      s = sums.length / 3;
      keys.set(h, s);
      sums.push(0, 0, 0);
    }
    slotOf[i] = s;
  }
  // Cada cara aporta su normal pesada por el ángulo de su esquina (una cara partida en dos
  // triángulos pesa lo mismo que una entera: en la esquina de una caja salen las tres por igual).
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  for (let t = 0; t + 2 < n; t += 3) {
    A.fromBufferAttribute(pa, vi(t));
    B.fromBufferAttribute(pa, vi(t + 1));
    C.fromBufferAttribute(pa, vi(t + 2));
    for (let k = 0; k < 3; k++) {
      const i = t + k;
      const [P, Q, R] = k === 0 ? [A, B, C] : k === 1 ? [B, C, A] : [C, A, B];
      e1.subVectors(Q, P);
      e2.subVectors(R, P);
      const l1 = e1.length();
      const l2 = e2.length();
      const ang = l1 > 1e-9 && l2 > 1e-9 ? Math.acos(THREE.MathUtils.clamp(e1.dot(e2) / (l1 * l2), -1, 1)) : 0;
      const v = vi(i);
      const s = slotOf[i]! * 3;
      sums[s] += (na ? na.getX(v) : 0) * ang;
      sums[s + 1] += (na ? na.getY(v) : 1) * ang;
      sums[s + 2] += (na ? na.getZ(v) : 0) * ang;
    }
  }
  for (let i = 0; i < n; i++) {
    const s = slotOf[i]! * 3;
    let x = sums[s]!;
    let y = sums[s + 1]!;
    let z = sums[s + 2]!;
    let l = Math.hypot(x, y, z);
    if (l < 1e-5) {
      // caras opuestas que se anulan (láminas finas): la normal propia
      x = na ? na.getX(vi(i)) : 0;
      y = na ? na.getY(vi(i)) : 1;
      z = na ? na.getZ(vi(i)) : 0;
      l = Math.hypot(x, y, z) || 1;
    }
    out[i * 3] = x / l;
    out[i * 3 + 1] = y / l;
    out[i * 3 + 2] = z / l;
  }
  smoothCache.set(geo, out);
  return out;
}

/**
 * Añade (una vez) el atributo `outlineNormal` a una geometría de facetas planas, indexada o no,
 * para dibujarle contorno con `outlineMaterial({ smooth: true })`.
 */
export function ensureOutlineNormals(geo: THREE.BufferGeometry): void {
  if (geo.getAttribute('outlineNormal')) return;
  const pa = geo.getAttribute('position');
  if (!pa) return;
  const sm = smoothNormals(geo);
  const idx = geo.index;
  let arr = sm;
  if (idx) {
    arr = new Float32Array(pa.count * 3);
    for (let i = 0; i < idx.count; i++) arr.set(sm.subarray(i * 3, i * 3 + 3), idx.getX(i) * 3);
  }
  geo.setAttribute('outlineNormal', new THREE.BufferAttribute(arr, 3));
}

