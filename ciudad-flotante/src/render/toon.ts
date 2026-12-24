/**
 * SOMBREADO CARTOON (dirección de arte "juguete pintado", referencia Super Mario Odyssey).
 *
 * Casi todo el juego (barco, muebles, restos, mundo, puerto) usa `MeshLambertMaterial` con color
 * por vértice. En lugar de cambiar decenas de materiales, se sustituye UNA vez la función de luz
 * directa de Lambert en los trozos de shader de three.js (`installToonShading`, antes de que se
 * compile ningún material). Coste: unas pocas operaciones por píxel; ni texturas, ni pasadas, ni
 * llamadas de dibujo extra (vale igual en calidad baja).
 *
 *  - Rampa de tres tonos con bordes suaves: sombra, medio tono y luz. Las caras dejan de degradarse
 *    poco a poco (aspecto "plástico gris") y quedan como zonas de color limpias.
 *  - Luz de borde (rim): aclara el contorno de las formas por el lado iluminado, sobre todo en
 *    paredes y volúmenes; se apaga en suelos y techos para no lavar la cubierta vista de lejos.
 *  - BRILLO SATINADO SOLO EN LO CURVO ("juguete pulido", como el barniz de los iconos): una mancha
 *    clara de bordes suaves donde la superficie refleja la luz, otra tenue del cielo (para que
 *    también brille a la sombra y bajo cubierta) y una luz de borde algo mayor. Se activan con la
 *    CURVATURA de la superficie, medida en pantalla: cuánto cambia la normal por metro. Dentro de una
 *    cara plana la normal no cambia y no hay brillo (cubierta, paredes, casco: sin manchas); en un
 *    cilindro liso o en un bisel redondeado, sí. Al dividir por metros no depende de la distancia.
 *    Lo que ocupa muy pocos píxeles (biseles lejanos) se apaga para que no centellee, y el color de
 *    la luz se limita para que de noche un farol cercano no queme los objetos.
 *    Lo mate de verdad (nubes, humo) lleva `defines: { TOON_MATE: '' }`; las telas de los muebles,
 *    que comparten malla con lo barnizado, se marcan por vértice con una normal corta (MATTE_NORMAL
 *    en smooth.ts; en Blender, `cf.mate`).
 *  - La sombra no es negra: es la luz ambiente del cielo, que `atmosphere.ts` tiñe de azul/lila.
 *
 * Lo comparten los personajes y cualquier material Lambert nuevo sin hacer nada; quien quiera el
 * mismo aspecto con otro material puede usar `toonMaterial()`.
 */
import * as THREE from 'three';
import { MATTE_NORMAL } from './smooth';

/**
 * Cuerpo original de `RE_Direct_Lambert` en three.js r186 (los espacios varían entre el código
 * fuente y la compilación de `build/`, de ahí la expresión regular).
 */
const LAMBERT_DIRECT =
  /float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);\s*vec3 irradiance = dotNL \* directLight\.color;\s*reflectedLight\.directDiffuse \+= irradiance \* BRDF_Lambert\( material\.diffuseColor \);/;

/** Parámetros del aspecto (se exportan para las pruebas y para ajustar a ojo en un solo sitio). */
export const TOON = {
  /** Peso del medio tono en la rampa (el resto, hasta 1, es la luz plena). */
  mid: 0.5,
  /** Fuerza de la luz de borde. */
  rim: 0.3,
  /** Luz de borde añadida en lo curvo. */
  rimCurve: 0.3,
  /** Fuerza del brillo especular de la luz directa en lo curvo (0 en lo plano). */
  spec: 0.34,
  /** Fuerza del brillo del cielo (luz ambiente) en lo curvo. */
  sky: 0.5,
  /** Curvatura (1/m) entre las que el brillo pasa de nada a todo: radios de ~4 m a ~1 m. */
  curve: [0.25, 0.9],
  /** Cambio de la normal en un píxel entre los que el brillo se apaga (detalle demasiado fino). */
  fine: [0.45, 1.1],
} as const;

/** Global del fragmento: 0 en caras planas, 1 en superficies curvas. */
const TOON_PARS = /* glsl */ `varying vec3 vViewPosition;
varying float vToonMate;
float toonCurve = 0.0;
`;
/** Curvatura en pantalla: derivada de la normal entre derivada de la posición. */
const TOON_CURVE = /* glsl */ `
#if ! defined( FLAT_SHADED ) && ! defined( TOON_MATE )
	{
		float toonDn = length( fwidth( normal ) );
		float toonDp = length( fwidth( vViewPosition ) );
		toonCurve = smoothstep( ${TOON.curve[0].toFixed(3)}, ${TOON.curve[1].toFixed(3)}, toonDn / max( toonDp, 1e-5 ) ) * ( 1.0 - smoothstep( ${TOON.fine[0].toFixed(3)}, ${TOON.fine[1].toFixed(3)}, toonDn ) ) * ( 1.0 - vToonMate );
	}
#endif
`;

const TOON_DIRECT = /* glsl */ `	float dotNL = dot( geometryNormal, directLight.direction );
	// Rampa cartoon de tres tonos (sombra · medio tono · luz) con bordes suaves.
	float toonRamp = ${TOON.mid.toFixed(3)} * smoothstep( -0.04, 0.1, dotNL ) + ${(1 - TOON.mid).toFixed(3)} * smoothstep( 0.32, 0.46, dotNL );
	vec3 irradiance = toonRamp * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	// Luz de borde: solo en caras que no miran arriba ni abajo (paredes, cascos, volúmenes).
	vec3 toonUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
	float toonSide = 1.0 - smoothstep( 0.55, 0.85, abs( dot( geometryNormal, toonUp ) ) );
	float toonRim = pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), 3.0 ) * toonSide * smoothstep( -0.25, 0.3, dotNL );
	reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( mix( material.diffuseColor, vec3( 1.0 ), 0.45 ) ) * toonRim * ( ${TOON.rim.toFixed(3)} + ${TOON.rimCurve.toFixed(3)} * toonCurve );
	// Brillo satinado: mancha clara de bordes suaves con un halo, solo en lo curvo.
	float toonNH = dot( geometryNormal, normalize( directLight.direction + geometryViewDir ) );
	float toonSpec = ( smoothstep( 0.925, 0.985, toonNH ) + 0.22 * smoothstep( 0.7, 0.97, toonNH ) ) * smoothstep( 0.0, 0.25, dotNL ) * toonCurve;
	vec3 toonLight = directLight.color / max( 1.0, max( directLight.color.r, max( directLight.color.g, directLight.color.b ) ) );
	reflectedLight.directDiffuse += toonLight * toonSpec * ${TOON.spec.toFixed(3)};`;

/** Luz ambiente: la de Lambert más el reflejo suave del cielo (arriba a la izquierda) en lo curvo. */
const LAMBERT_INDIRECT = /reflectedLight\.indirectDiffuse \+= irradiance \* BRDF_Lambert\( material\.diffuseColor \);/;
const TOON_INDIRECT = /* glsl */ `reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	float toonSky = dot( geometryNormal, normalize( geometryViewDir + vec3( -0.45, 0.75, 0.4 ) ) );
	reflectedLight.indirectDiffuse += irradiance * RECIPROCAL_PI * toonCurve * ( smoothstep( 0.93, 0.98, toonSky ) + 0.2 * smoothstep( 0.75, 0.96, toonSky ) ) * ${TOON.sky.toFixed(3)};`;
/** Declaración que abre el trozo de Lambert y final del trozo que prepara el material. */
const LAMBERT_VARYING = 'varying vec3 vViewPosition;';
const VERTEX_NORMAL = '#include <beginnormal_vertex>';

let installed = false;

/** ¿Está activo el sombreado cartoon? (false si la versión de three.js no trae el trozo esperado). */
export function toonShadingActive(): boolean {
  return installed && THREE.ShaderChunk.lights_lambert_pars_fragment.includes('toonRamp');
}

/**
 * Sustituye la luz directa de Lambert por la cartoon. Idempotente. Debe llamarse antes de compilar
 * ningún material (lo hace el módulo del renderizador al cargarse). Si el trozo de three.js no es
 * el esperado (otra versión), no toca nada y avisa: el juego se ve como antes, sin romperse.
 */
export function installToonShading(): boolean {
  if (installed) return toonShadingActive();
  installed = true;
  const src = THREE.ShaderChunk.lights_lambert_pars_fragment;
  const setup = THREE.ShaderChunk.lights_lambert_fragment;
  if (!LAMBERT_DIRECT.test(src) || !LAMBERT_INDIRECT.test(src) || !src.includes(LAMBERT_VARYING) || !setup.includes('LambertMaterial material')) {
    console.warn('[render] sombreado cartoon desactivado: el shader Lambert de three.js no es el esperado');
    return false;
  }
  const vert = THREE.ShaderLib.lambert.vertexShader;
  if (!vert.includes(LAMBERT_VARYING) || !vert.includes(VERTEX_NORMAL)) {
    console.warn('[render] sombreado cartoon desactivado: el vértice Lambert de three.js no es el esperado');
    return false;
  }
  THREE.ShaderLib.lambert.vertexShader = vert
    .replace(LAMBERT_VARYING, () => `${LAMBERT_VARYING}\nvarying float vToonMate;`)
    .replace(VERTEX_NORMAL, () => `vToonMate = 1.0 - step( ${((1 + MATTE_NORMAL) / 2).toFixed(2)}, length( normal ) );\n\t${VERTEX_NORMAL}`);
  const chunks = THREE.ShaderChunk as Record<string, string>;
  chunks['lights_lambert_pars_fragment'] = src
    .replace(LAMBERT_VARYING, () => TOON_PARS)
    .replace(LAMBERT_DIRECT, () => TOON_DIRECT)
    .replace(LAMBERT_INDIRECT, () => TOON_INDIRECT);
  chunks['lights_lambert_fragment'] = setup + TOON_CURVE;
  return true;
}

/** Material cartoon con color por vértice (o color fijo): un Lambert, que ya lleva la rampa. */
export function toonMaterial(params: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  installToonShading();
  return new THREE.MeshLambertMaterial(params);
}

/* ------------------------------------------------------------------ */
/* Gradación de color por hora (sin pasadas: dentro del tone mapping)  */
/* ------------------------------------------------------------------ */

/**
 * Gradación de color de la escena, compartida por TODOS los materiales: `lo` tiñe las sombras y
 * `hi` las luces (xyz: tinte multiplicativo relativo, 0 = sin cambio) y `lo.w` es la saturación
 * extra. Todo a 0 = imagen sin tocar. El Renderer la rellena cada frame según la hora (cálida al
 * atardecer, sombras azuladas de noche con las luces de los faroles cálidas).
 *
 * Cómo llega a todos sin pasada final: es un uniforme más en las plantillas de three.js
 * (`ShaderLib`); al compilar, cada material clona esas plantillas, pero un `Float32Array` se copia
 * por referencia, así que todos leen el mismo búfer. El código va al principio del tone mapping
 * ACES (`tonemapping_pars_fragment`), que ya ejecutan todos los materiales: unas pocas operaciones
 * por píxel. Los materiales propios (ShaderMaterial) que no lo declaran leen 0: sin cambio.
 */
export const GRADE = {
  lo: new Float32Array(4),
  hi: new Float32Array(4),
};

const ACES_HEAD = 'vec3 ACESFilmicToneMapping( vec3 color ) {';

const GRADE_GLSL = /* glsl */ `
uniform vec4 toonGradeLo;
uniform vec4 toonGradeHi;
// Gradación por hora (render/toon.ts): tinte de sombras y de luces y saturación.
vec3 toonGrade( vec3 c ) {
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c *= vec3( 1.0 ) + mix( toonGradeLo.xyz, toonGradeHi.xyz, smoothstep( 0.015, 0.45, l ) );
	float l2 = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	return max( vec3( 0.0 ), mix( vec3( l2 ), c, 1.0 + toonGradeLo.w ) );
}
`;

let gradeInstalled = false;

/** ¿Está activa la gradación? (falso si el trozo de three.js no es el esperado). */
export function colorGradeActive(): boolean {
  return gradeInstalled && THREE.ShaderChunk.tonemapping_pars_fragment.includes('toonGrade');
}

/**
 * Instala la gradación en el tone mapping ACES y su uniforme en las plantillas de materiales.
 * Idempotente; antes de compilar ningún material. Si three.js cambiase, no toca nada.
 */
export function installColorGrade(): boolean {
  if (gradeInstalled) return colorGradeActive();
  gradeInstalled = true;
  const src = THREE.ShaderChunk.tonemapping_pars_fragment;
  if (!src.includes(ACES_HEAD)) {
    console.warn('[render] gradación de color desactivada: el tone mapping de three.js no es el esperado');
    return false;
  }
  (THREE.ShaderChunk as Record<string, string>)['tonemapping_pars_fragment'] = src.replace(ACES_HEAD, `${GRADE_GLSL}\n${ACES_HEAD}\n\tcolor = toonGrade( color );`);
  for (const lib of Object.values(THREE.ShaderLib) as { uniforms?: Record<string, THREE.IUniform> }[]) {
    if (!lib.uniforms) continue;
    lib.uniforms['toonGradeLo'] = { value: GRADE.lo };
    lib.uniforms['toonGradeHi'] = { value: GRADE.hi };
  }
  return true;
}

/** Fija la gradación (sombras, luces y saturación extra). */
export function setColorGrade(lo: readonly [number, number, number], hi: readonly [number, number, number], sat: number): void {
  GRADE.lo[0] = lo[0];
  GRADE.lo[1] = lo[1];
  GRADE.lo[2] = lo[2];
  GRADE.lo[3] = sat;
  GRADE.hi[0] = hi[0];
  GRADE.hi[1] = hi[1];
  GRADE.hi[2] = hi[2];
}

