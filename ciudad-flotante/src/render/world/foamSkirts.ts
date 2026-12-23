/**
 * FALDONES DE ESPUMA: un aro de espuma blanda en la línea de flotación de cada resto que flota
 * (barriles, cajas, la balsa...), para que se vean posados en el agua y no pegados encima. El
 * borde del aro ondula y se rompe en grumos que se mueven despacio; la luz es la de la escena
 * (de noche no brilla). Todos los aros en una sola malla instanciada: una llamada de dibujo.
 */
import * as THREE from 'three';

/** Aros como mucho (restos a la vez). */
export const FOAM_MAX = 48;

/** Radio del aro respecto al radio del resto (el anillo de espuma cae justo por fuera del borde). */
export const FOAM_SCALE = 1.55;

const SHADER_KEY = 'ciudad-flotante-espuma-restos-v1';

export class FoamSkirts {
  readonly mesh: THREE.InstancedMesh;
  private readonly seeds: THREE.InstancedBufferAttribute;
  private readonly time = { value: 0 };
  private n = 0;
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  constructor() {
    const g = new THREE.PlaneGeometry(2, 2);
    g.rotateX(-Math.PI / 2);
    this.seeds = new THREE.InstancedBufferAttribute(new Float32Array(FOAM_MAX), 1);
    g.setAttribute('aSeed', this.seeds);
    const mat = new THREE.MeshLambertMaterial({ color: '#f6fbfb', transparent: true, depthWrite: false });
    mat.name = 'espuma-restos';
    mat.defines = { USE_UV: '' };
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -2;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms['uFoamTime'] = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aSeed;\nvarying float vFoamSeed;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvFoamSeed = aSeed;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uFoamTime;\nvarying float vFoamSeed;')
        .replace(
          '#include <alphamap_fragment>',
          `#include <alphamap_fragment>
	{
		vec2 fq = vUv * 2.0 - 1.0;
		float fr = length( fq );
		float fa = atan( fq.y, fq.x );
		float wob = 0.05 * sin( fa * 5.0 + uFoamTime * 1.3 + vFoamSeed * 6.283 ) + 0.035 * sin( fa * 9.0 - uFoamTime * 2.1 + vFoamSeed * 3.1 );
		float rr = fr + wob;
		float band = smoothstep( 0.46, 0.62, rr ) * ( 1.0 - smoothstep( 0.66, 0.97, rr ) );
		float lumps = 0.55 + 0.45 * sin( fa * 13.0 + uFoamTime * 0.8 + vFoamSeed * 9.0 );
		diffuseColor.a *= band * mix( 0.55, 1.0, lumps );
		if ( diffuseColor.a < 0.01 ) discard;
	}`,
        );
    };
    mat.customProgramCacheKey = () => SHADER_KEY;
    this.mesh = new THREE.InstancedMesh(g, mat, FOAM_MAX);
    this.mesh.name = 'espuma-restos';
    this.mesh.count = 0;
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
  }

  /** Empieza un fotograma (`t`: reloj de la animación). */
  begin(t: number): void {
    this.time.value = t;
    this.n = 0;
  }

  /**
   * Añade un aro en (x, y, z) con el radio del resto (`radius`) y su semilla, inclinado como la
   * ola bajo el resto (`tiltX`, `tiltZ`: los mismos ángulos con que se escora el resto).
   */
  add(x: number, y: number, z: number, radius: number, seed: number, tiltX = 0, tiltZ = 0): void {
    if (this.n >= FOAM_MAX || !(radius > 0)) return;
    const r = radius * FOAM_SCALE;
    this.q.setFromEuler(this.e.set(tiltX, 0, tiltZ, 'YXZ'));
    this.m.compose(this.p.set(x, y, z), this.q, this.s.set(r, 1, r));
    this.mesh.setMatrixAt(this.n, this.m);
    this.seeds.setX(this.n, seed);
    this.n++;
  }

  /** Cierra el fotograma: sube solo lo usado. */
  end(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.seeds.needsUpdate = true;
    }
  }

  /** Aros dibujados este fotograma (pruebas). */
  get count(): number {
    return this.mesh.count;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
