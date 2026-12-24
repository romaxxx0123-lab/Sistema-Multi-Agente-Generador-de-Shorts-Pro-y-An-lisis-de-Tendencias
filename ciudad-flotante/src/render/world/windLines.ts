/**
 * LÍNEAS DE VIENTO: trazos blancos que cruzan el aire sobre el mar en la dirección del viento y
 * acaban en un rizo, como en los juegos de vela de dibujos animados. Cada línea es una cinta que
 * mira siempre a la cámara; se dibuja de la cola a la cabeza, viaja con el aire y se borra en unos
 * dos segundos. Salen con viento y de día (de noche apenas), nunca encima del barco, y siempre
 * delante de la cámara, a media distancia. Pocas cintas de unos cientos de triángulos.
 */
import * as THREE from 'three';
import { outlineUniforms } from '../outline';

/** Líneas a la vez (en calidad baja, la mitad). */
export const WIND_LINES_MAX = 6;
/** Segmentos de cada cinta. */
const SEG = 80;
/** Largo de la línea (m). */
export const WIND_LINE_LEN = 11;
/** Vida de una línea (s). */
export const WIND_LINE_LIFE = 2.3;
/** Fracción de la vida en que la cabeza llega al final y en que la cola empieza a borrarla. */
const HEAD_END = 0.55;
const TAIL_START = 0.38;

/** Ángulo de la tangente a lo largo de la línea: ondula suave y acaba en un rizo de casi una vuelta. */
function tangentAngle(u: number): number {
  return 0.22 * Math.sin(u * Math.PI * 2.4) + THREE.MathUtils.smoothstep(u, 0.76, 1) * 5.4;
}

/** Cinta de la línea en su marco local: avanza por +x y se riza en el plano vertical XY. */
export function windLineGeometry(): THREE.BufferGeometry {
  const n = SEG + 1;
  const pos = new Float32Array(n * 2 * 3);
  const tan = new Float32Array(n * 2 * 3);
  const side = new Float32Array(n * 2);
  const us = new Float32Array(n * 2);
  let x = 0;
  let y = 0;
  const ds = WIND_LINE_LEN / SEG;
  for (let i = 0; i < n; i++) {
    const u = i / SEG;
    const a = tangentAngle(u);
    const tx = Math.cos(a);
    const ty = Math.sin(a);
    for (let s = 0; s < 2; s++) {
      const k = i * 2 + s;
      pos.set([x, y, 0], k * 3);
      tan.set([tx, ty, 0], k * 3);
      side[k] = s ? 1 : -1;
      us[k] = u;
    }
    // paso al siguiente punto con la tangente media del tramo
    const a2 = tangentAngle((i + 0.5) / SEG);
    x += Math.cos(a2) * ds;
    y += Math.sin(a2) * ds;
  }
  const idx: number[] = [];
  for (let i = 0; i < SEG; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aTan', new THREE.BufferAttribute(tan, 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  g.setAttribute('aU', new THREE.BufferAttribute(us, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

const VERT = /* glsl */ `
attribute vec3 aTan;
attribute float aSide;
attribute float aU;
uniform float uWidth;
uniform float uViewH;
uniform float uHead;
uniform float uTail;
varying float vU;
varying float vNear;
#include <fog_pars_vertex>
void main() {
  vU = aU;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vec3 t = normalize((modelViewMatrix * vec4(aTan, 0.0)).xyz);
  vec3 v = normalize(mvPosition.xyz);
  vec3 sd = cross(t, v);
  float l = length(sd);
  sd = l > 1e-4 ? sd / l : vec3(0.0, 1.0, 0.0);
  // grosor en metros, pero nunca menos de ~3 px (de lejos siguen leyéndose)
  float mPerPx = 2.0 * max(-mvPosition.z, 0.1) / (projectionMatrix[1][1] * max(uViewH, 1.0));
  // pincelada: se afila hacia la cabeza y hacia la cola (sin puntas cortadas a escuadra)
  float taper = smoothstep(uTail, uTail + 0.3, aU) * (1.0 - smoothstep(uHead - 0.12, uHead, aU));
  mvPosition.xyz += sd * aSide * max(uWidth, 3.0 * mPerPx) * 0.5 * taper;
  // nada de líneas pegadas a la cara
  vNear = smoothstep(4.0, 9.0, -mvPosition.z);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
uniform float uHead;
uniform float uTail;
uniform float uAlpha;
uniform vec3 uColor;
varying float vU;
varying float vNear;
#include <fog_pars_fragment>
void main() {
  // de la cola (difusa) a la cabeza (nítida)
  float a = smoothstep(uTail, uTail + 0.14, vU) * (1.0 - smoothstep(uHead - 0.025, uHead, vU));
  a *= uAlpha * vNear;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
  #include <fog_fragment>
}
`;

interface Line {
  mesh: THREE.Mesh;
  u: { uHead: { value: number }; uTail: { value: number }; uAlpha: { value: number }; uColor: { value: THREE.Color } };
  age: number;
  /** Velocidad del aire (m/s) con la que viaja. */
  vx: number;
  vz: number;
}

/** ¿Está (x, z) sobre el barco (con margen)? */
export type OverShip = (x: number, z: number) => boolean;

export class WindLines {
  readonly group = new THREE.Group();
  private readonly geo = windLineGeometry();
  private readonly lines: Line[] = [];
  private max = WIND_LINES_MAX;
  private wait = 0.3;
  private seed = 0x5eed1;
  /** Líneas hechas (pruebas). */
  spawned = 0;

  constructor() {
    this.group.name = 'lineas-viento';
    for (let i = 0; i < WIND_LINES_MAX; i++) {
      const u = { uHead: { value: 0 }, uTail: { value: 0 }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color('#ffffff') }, uWidth: { value: 0.2 }, uViewH: outlineUniforms.uViewH };
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...u },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: true,
      });
      mat.name = 'linea-viento';
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.name = 'linea-viento';
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.lines.push({ mesh, u, age: WIND_LINE_LIFE, vx: 0, vz: 0 });
    }
  }

  /** Calidad baja: la mitad de líneas. */
  setQuality(q: 'baja' | 'media' | 'alta'): void {
    this.max = q === 'baja' ? Math.ceil(WIND_LINES_MAX / 2) : WIND_LINES_MAX;
  }

  /** Líneas vivas (pruebas). */
  get active(): number {
    return this.lines.filter((l) => l.age < WIND_LINE_LIFE).length;
  }

  private rnd(): number {
    // LCG propio: no toca ningún azar de la simulación
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /**
   * Cuánto se ven: de día y con viento (`day` 0..1, `wind` 0..1 de la meteo); de noche, un poco.
   */
  static visibility(day: number, wind: number): number {
    const w = THREE.MathUtils.smoothstep(wind, 0.12, 0.6);
    return (0.25 + 0.75 * day) * (0.55 + 0.45 * w);
  }

  /**
   * Intenta sacar una línea delante de la cámara (`cam`, mirando hacia el acimut `viewAz`), a
   * favor del viento (`windDir`), sin que pase por encima del barco en toda su vida (viaja con el
   * aire y se queda atrás a la velocidad del barco, `shipSpeed`). Devuelve si salió.
   */
  spawn(cam: THREE.Vector3, viewAz: number, windDir: number, windSpeed: number, waterY: number, overShip: OverShip | null, shipSpeed = 0): boolean {
    const free = this.lines.find((l, i) => i < this.max && l.age >= WIND_LINE_LIFE);
    if (!free) return false;
    for (let tries = 0; tries < 4; tries++) {
      // dentro del campo de visión (±30°)
      const az = viewAz + (this.rnd() - 0.5) * 1.05;
      const d = 10 + this.rnd() * 20;
      const dx = Math.cos(windDir);
      const dz = Math.sin(windDir);
      // la línea arranca un poco antes del punto elegido para quedar centrada en él
      const x0 = cam.x + Math.cos(az) * d - dx * WIND_LINE_LEN * 0.5;
      const z0 = cam.z + Math.sin(az) * d - dz * WIND_LINE_LEN * 0.5;
      const vx = dx * windSpeed * 0.6;
      const vz = dz * windSpeed * 0.6;
      if (overShip) {
        // el cuerpo de la línea a lo largo de toda su vida (unos metros entre muestras)
        let hit = false;
        for (let a = 0; a <= 4 && !hit; a++) {
          const tt = (a / 4) * WIND_LINE_LIFE;
          for (let b = 0; b <= 3 && !hit; b++) {
            const k = (b / 3) * WIND_LINE_LEN * 1.5;
            hit = overShip(x0 + (vx - shipSpeed) * tt + dx * k, z0 + vz * tt + dz * k);
          }
        }
        if (hit) continue;
      }
      const m = free.mesh;
      m.position.set(x0, waterY + 1.4 + this.rnd() * 4.5, z0);
      // +x local = hacia donde sopla el viento
      m.rotation.set(0, -windDir, 0);
      const s = 1 + this.rnd() * 0.5;
      m.scale.set(s, s * (this.rnd() < 0.5 ? 1 : -1) * (0.8 + this.rnd() * 0.3), s);
      free.age = 0;
      free.vx = vx;
      free.vz = vz;
      this.spawned++;
      return true;
    }
    return false;
  }

  /**
   * Avanza las líneas y saca otras de vez en cuando. `ds`: lo que se ha desplazado el agua hacia
   * popa (el aire de alrededor se queda atrás igual); `color`: color de la espuma a esta hora.
   */
  update(
    dt: number,
    ds: number,
    cam: THREE.Vector3,
    viewAz: number | null,
    windDir: number,
    wind: number,
    day: number,
    waterY: number,
    color: THREE.Color,
    overShip: OverShip | null,
  ): void {
    const vis = WindLines.visibility(day, wind);
    const windSpeed = 2 + wind * 9;
    if (viewAz !== null && vis > 0.2 && dt > 0) {
      this.wait -= dt;
      if (this.wait <= 0) {
        this.spawn(cam, viewAz, windDir, windSpeed, waterY, overShip, ds / dt);
        // una cada segundo y pico: que sorprendan, no que llenen el cielo
        this.wait = (0.9 + this.rnd() * 1.8) / (0.45 + vis);
      }
    }
    for (const l of this.lines) {
      if (l.age >= WIND_LINE_LIFE) {
        l.mesh.visible = false;
        continue;
      }
      l.age += dt;
      const t = Math.min(1, l.age / WIND_LINE_LIFE);
      // la cabeza dibuja la línea (hasta el rizo) y luego la cola la borra por el mismo camino
      const h = Math.min(1, t / HEAD_END);
      const tl = Math.max(0, (t - TAIL_START) / (1 - TAIL_START));
      l.u.uHead.value = (1 - (1 - h) * (1 - h)) * 1.03;
      l.u.uTail.value = tl * tl * (3 - 2 * tl) * 1.02 - 0.15;
      l.u.uAlpha.value = 0.95 * vis * Math.min(1, t * 6) * Math.min(1, (1 - t) * 4);
      l.u.uColor.value.copy(color);
      l.mesh.position.x += l.vx * dt - ds;
      l.mesh.position.z += l.vz * dt;
      l.mesh.visible = t < 1;
    }
  }

  dispose(): void {
    this.geo.dispose();
    for (const l of this.lines) (l.mesh.material as THREE.Material).dispose();
    this.group.removeFromParent();
  }
}
