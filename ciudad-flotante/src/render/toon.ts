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
 *  - Brillo especular estilizado: una mancha suave y débil solo donde la cara refleja de lleno la
 *    luz (barnices, chapa pintada). Con facetas planas se mantiene tenue para que no "parpadee".
 *  - La sombra no es negra: es la luz ambiente del cielo, que `atmosphere.ts` tiñe de azul/lila.
 *
 * Lo comparten los personajes y cualquier material Lambert nuevo sin hacer nada; quien quiera el
 * mismo aspecto con otro material puede usar `toonMaterial()`.
 */
import * as THREE from 'three';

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
  /** Fuerza del brillo especular. */
  spec: 0.04,
} as const;

const TOON_DIRECT = /* glsl */ `	float dotNL = dot( geometryNormal, directLight.direction );
	// Rampa cartoon de tres tonos (sombra · medio tono · luz) con bordes suaves.
	float toonRamp = ${TOON.mid.toFixed(3)} * smoothstep( -0.04, 0.1, dotNL ) + ${(1 - TOON.mid).toFixed(3)} * smoothstep( 0.32, 0.46, dotNL );
	vec3 irradiance = toonRamp * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	// Luz de borde: solo en caras que no miran arriba ni abajo (paredes, cascos, volúmenes).
	vec3 toonUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
	float toonSide = 1.0 - smoothstep( 0.55, 0.85, abs( dot( geometryNormal, toonUp ) ) );
	float toonRim = pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), 3.0 ) * toonSide * smoothstep( -0.25, 0.3, dotNL );
	reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( mix( material.diffuseColor, vec3( 1.0 ), 0.45 ) ) * toonRim * ${TOON.rim.toFixed(3)};
	// Brillo especular estilizado (suave y tenue: las facetas son planas).
	float toonSpec = smoothstep( 0.93, 0.995, dot( geometryNormal, normalize( directLight.direction + geometryViewDir ) ) ) * step( 0.0, dotNL );
	reflectedLight.directDiffuse += directLight.color * toonSpec * ${TOON.spec.toFixed(3)};`;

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
  if (!LAMBERT_DIRECT.test(src)) {
    console.warn('[render] sombreado cartoon desactivado: el shader Lambert de three.js no es el esperado');
    return false;
  }
  (THREE.ShaderChunk as Record<string, string>)['lights_lambert_pars_fragment'] = src.replace(LAMBERT_DIRECT, () => TOON_DIRECT);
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

