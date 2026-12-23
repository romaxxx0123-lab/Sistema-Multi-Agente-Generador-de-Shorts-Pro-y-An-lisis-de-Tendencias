/**
 * MARCAS SOBRE EL AGUA (la diana del garfio, el aro del resto apuntado): planas a ras de mar, las
 * crestas de las olas las cortarían; sin prueba de profundidad se verían a través del casco.
 *
 * `overWaves(mat)` deja la prueba de profundidad puesta, pero la marca cuenta como si estuviera `m`
 * metros más cerca de la cámara (sin moverse ni un píxel): las olas, que quedan a un palmo, no la
 * tapan; la barandilla y el casco, varios metros por delante del agua que esconden, sí.
 */
import type * as THREE from 'three';

/** Metros que se adelanta la marca: más que una cresta vista de refilón, menos que la borda. */
export const OVER_WAVES = 1.5;

export function overWaves<T extends THREE.Material>(mat: T, m = OVER_WAVES): T {
  mat.depthTest = true;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
	{
		vec4 cerca = projectionMatrix * vec4( mvPosition.xy, min( mvPosition.z + ${m.toFixed(2)}, -0.2 ), 1.0 );
		gl_Position.z = cerca.z / cerca.w * gl_Position.w;
	}`,
    );
  };
  mat.customProgramCacheKey = () => `sobre-olas-${m}`;
  return mat;
}
