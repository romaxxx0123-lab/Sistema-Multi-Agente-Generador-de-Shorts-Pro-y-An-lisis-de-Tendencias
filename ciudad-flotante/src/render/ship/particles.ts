/**
 * Partículas del barco: humo (chimenea, generador, averías, incendios), vapor de la cocina, chispas
 * de averías y goteo de fugas. Dos InstancedMesh (bocanadas y chispas), con un número fijo de
 * instancias: coste constante y una sola llamada de dibujo cada una.
 *
 * Las bocanadas son nubecitas lisas de dibujo animado (un bulto con lóbulos, sin facetas) con el
 * borde difuminado: nacen pequeñas, crecen y se deshacen por transparencia. Las chispas son rayitas
 * en la dirección en que vuelan, las gotas son bolitas y el confeti, redondeles de papel.
 *
 * Las partículas viven en coordenadas locales del barco y las arrastra el viento aparente
 * (viento real + avance del barco). Las que están en niveles ocultos no se dibujan.
 */
import * as THREE from 'three';
import { LEVEL_H, WALL_H } from '../../sim/constants';
import { smoothByCrease } from '../smooth';

export type PuffKind = 'smoke' | 'darkSmoke' | 'steam' | 'exhaust' | 'dust';
export type SparkKind = 'spark' | 'ember' | 'drip';

interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  s0: number;
  s1: number;
  rot: number;
  level: number;
  color: THREE.Color;
  /** Cuánto le afecta el viento (0..1). */
  drag: number;
  /** Techo bajo el que se queda el humo (bajo cubierta) o Infinity. */
  ceil: number;
  /** Polvillo: bocanada suave (esfera sin luz, transparente) en su propia malla. */
  dust?: boolean;
}

interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  level: number;
  color: THREE.Color;
  gravity: number;
  floorY: number;
  /** Rayita (chispas y pavesas), bolita (gotas) o redondel de papel (confeti). */
  shape: 'raya' | 'bola' | 'papel';
}

const PUFF_COLORS: Record<PuffKind, THREE.Color> = {
  smoke: new THREE.Color('#9aa3a8'),
  darkSmoke: new THREE.Color('#3b3f44'),
  steam: new THREE.Color('#f2f4f3'),
  exhaust: new THREE.Color('#6c7378'),
  /** Polvillo de la cubierta al saltar, caer y correr (beis claro, casi crema). */
  dust: new THREE.Color('#faf1e1'),
};
const SPARK_COLORS: Record<SparkKind, THREE.Color> = {
  spark: new THREE.Color('#ffe08a'),
  ember: new THREE.Color('#ff8c3a'),
  drip: new THREE.Color('#7fd0f0'),
};

const MAX_PUFFS = 420;
const MAX_SPARKS = 160;
/** Bocanadas de polvillo a la vez (malla propia). */
const MAX_DUST = 160;
/** Opacidad inicial del polvillo: se apaga hasta 0 al final de su vida. */
export const DUST_ALPHA = 0.6;

/**
 * Opacidad y escala de una bocanada de polvillo a la fracción `t` (0..1) de su vida: la escala crece
 * deprisa al principio (de `s0` a `s1`) y la opacidad se apaga de DUST_ALPHA a 0.
 */
export function dustLook(t: number, s0: number, s1: number): { alpha: number; scale: number } {
  const k = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 1;
  const grow = 1 - (1 - k) * (1 - k);
  return { alpha: DUST_ALPHA * (1 - k) * (1 - k * 0.35), scale: s0 + (s1 - s0) * grow };
}

/**
 * Tinte del polvillo de noche: el material no tiene luz (brillaría como un farol en la cubierta a
 * oscuras), así que se oscurece y enfría con el factor de noche (0 día .. 1 noche cerrada).
 */
export const DUST_NIGHT_TINT = new THREE.Color('#3b4459');

/** Color por el que se multiplica el polvillo con la noche `night` (0..1): blanco de día. */
export function dustTint(night: number, out = new THREE.Color()): THREE.Color {
  const k = Number.isFinite(night) ? Math.max(0, Math.min(1, night)) : 0;
  return out.setRGB(1, 1, 1).lerp(DUST_NIGHT_TINT, k);
}

/** Material sin luz y transparente con opacidad por instancia (atributo `aAlpha`). */
function dustMaterial(): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vDustAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDustAlpha = aAlpha;')
      // Pegada a la cámara (primera persona mirando a los pies, la cámara que pasa por encima): se
      // apaga, en vez de llenar la pantalla con un velo.
      .replace('#include <project_vertex>', '#include <project_vertex>\nvDustAlpha *= smoothstep(0.35, 1.1, -mvPosition.z);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vDustAlpha;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vDustAlpha;');
  };
  mat.customProgramCacheKey = () => 'polvillo-bocanada';
  return mat;
}

/** Opacidad de una bocanada recién salida (se apaga hasta 0 al deshacerse). */
export const PUFF_ALPHA = 0.88;

/** Lóbulos de la bocanada: centro y radio (el conjunto cabe más o menos en una esfera de radio 1). */
const LOBES: readonly (readonly [number, number, number, number])[] = [
  [0, -0.05, 0, 0.72],
  [0.42, 0.1, 0.18, 0.5],
  [-0.4, 0.02, 0.24, 0.52],
  [0.05, 0.42, -0.08, 0.52],
  [-0.12, 0.05, -0.45, 0.48],
  [0.3, -0.22, -0.32, 0.45],
];

/**
 * Nubecita: la envolvente de varias bolas vista desde el centro (en cada dirección, la que llega más
 * lejos, con las juntas redondeadas) sobre un icosaedro dividido. Una sola superficie: al ser
 * transparente no se ven las bolas de dentro.
 */
export function smokePuffGeometry(detail = 3): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const d = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    d.fromBufferAttribute(p, i).normalize();
    let sum = 0;
    for (const [x, y, z, r] of LOBES) {
      // corte más lejano del rayo desde el centro con la bola
      const b = d.x * x + d.y * y + d.z * z;
      const disc = b * b - (x * x + y * y + z * z - r * r);
      if (disc > 0) sum += Math.exp(14 * (b + Math.sqrt(disc)));
    }
    d.multiplyScalar(Math.log(Math.max(sum, 1.01)) / 14);
    p.setXYZ(i, d.x, d.y, d.z);
  }
  return smoothByCrease(g, 80);
}

/** Humo: sombreado cartoon mate, opacidad por instancia (`aAlpha`) y borde que se funde con el aire. */
function puffMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: true, depthWrite: false });
  mat.defines = { ...mat.defines, TOON_MATE: '' };
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vPuffAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPuffAlpha = aAlpha;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPuffAlpha;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\ndiffuseColor.a *= vPuffAlpha * smoothstep(0.02, 0.55, abs(dot(normal, normalize(vViewPosition))));');
  };
  mat.customProgramCacheKey = () => 'bocanada-humo';
  return mat;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _x = new THREE.Vector3(1, 0, 0);

export class Particles {
  readonly puffMesh: THREE.InstancedMesh;
  readonly sparkMesh: THREE.InstancedMesh;
  /** Polvillo: bocanadas suaves (esfera, sin luz, beis claro) que crecen y se apagan. */
  readonly dustMesh: THREE.InstancedMesh;
  private readonly dustAlpha: THREE.InstancedBufferAttribute;
  private readonly puffAlpha: THREE.InstancedBufferAttribute;
  private puffs: Puff[] = [];
  private sparks: Spark[] = [];
  /** Semilla para variaciones (no se usa Math.random fuera de la simulación por coherencia visual). */
  private seed = 1;

  constructor(parent: THREE.Object3D) {
    const puffGeo = smokePuffGeometry();
    this.puffAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS), 1);
    this.puffAlpha.setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute('aAlpha', this.puffAlpha);
    this.puffMesh = new THREE.InstancedMesh(puffGeo, puffMaterial(), MAX_PUFFS);
    this.puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.puffMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 3), 3);
    this.puffMesh.count = 0;
    this.puffMesh.frustumCulled = false;
    this.puffMesh.renderOrder = 2;
    this.puffMesh.name = 'particulas-humo';
    const sparkGeo = new THREE.IcosahedronGeometry(1, 1);
    const sparkMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPARKS * 3), 3);
    this.sparkMesh.count = 0;
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.name = 'particulas-chispas';
    const dustGeo = new THREE.SphereGeometry(1, 12, 8);
    this.dustAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DUST), 1);
    this.dustAlpha.setUsage(THREE.DynamicDrawUsage);
    dustGeo.setAttribute('aAlpha', this.dustAlpha);
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMaterial(), MAX_DUST);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dustMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DUST * 3), 3);
    this.dustMesh.count = 0;
    this.dustMesh.frustumCulled = false;
    this.dustMesh.renderOrder = 2;
    this.dustMesh.name = 'particulas-polvo';
    parent.add(this.puffMesh, this.sparkMesh, this.dustMesh);
  }

  /** Pseudoaleatorio visual determinista (no afecta a la simulación). */
  rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  get puffCount(): number {
    return this.puffs.length;
  }

  /**
   * Polvillo al caer de un salto (o al despegar, más pequeño): un corro de bocanadas que salen a ras
   * del suelo hacia fuera y se deshacen en menos de un segundo.
   */
  emitDust(x: number, y: number, z: number, level: number, strength = 1): void {
    const n = Math.round(5 + 4 * Math.min(1, strength));
    const a0 = this.rnd() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
      const a = a0 + (i / n) * Math.PI * 2 + (this.rnd() - 0.5) * 0.5;
      const sp = (0.9 + this.rnd() * 0.8) * (0.6 + 0.6 * strength);
      this.puffs.push({
        x: x + Math.cos(a) * 0.18,
        y: y + 0.06,
        z: z + Math.sin(a) * 0.18,
        vx: Math.cos(a) * sp,
        vy: 0.25 + this.rnd() * 0.35,
        vz: Math.sin(a) * sp,
        age: 0,
        life: 0.45 + this.rnd() * 0.35,
        // Radio (m): una bocanada al caer no pasa de ~0,6 m de ancho (antes, de 0,6 a 1 m: cerca de la
        // cámara de tercera persona salía un disco pálido enorme al pie de la pantalla).
        s0: 0.08,
        s1: (0.2 + this.rnd() * 0.08) * (0.7 + 0.5 * strength),
        rot: this.rnd() * 6,
        level,
        color: PUFF_COLORS.dust.clone().multiplyScalar(0.96 + this.rnd() * 0.04),
        drag: 0.15,
        ceil: Infinity,
        dust: true,
      });
    }
  }

  /** Pisada a la carrera: dos soplos de polvillo pequeños que salen hacia atrás (dx, dz: dirección de la carrera). */
  emitStep(x: number, y: number, z: number, level: number, dx: number, dz: number): void {
    for (let i = 0; i < 2; i++) {
      if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
      const side = i ? 1 : -1;
      this.puffs.push({
        x: x - dx * 0.15 + dz * 0.08 * side,
        y: y + 0.04,
        z: z - dz * 0.15 - dx * 0.08 * side,
        vx: -dx * (0.5 + this.rnd() * 0.4) + dz * 0.25 * side,
        vy: 0.3 + this.rnd() * 0.25,
        vz: -dz * (0.5 + this.rnd() * 0.4) - dx * 0.25 * side,
        age: 0,
        life: 0.35 + this.rnd() * 0.2,
        // Radio (m): de 0,3 a 0,45 m de ancho por pisada (más grande parecía un fantasma junto a la cámara).
        s0: 0.07,
        s1: 0.16 + this.rnd() * 0.06,
        rot: this.rnd() * 6,
        level,
        color: PUFF_COLORS.dust.clone().multiplyScalar(0.96 + this.rnd() * 0.04),
        drag: 0.15,
        ceil: Infinity,
        dust: true,
      });
    }
  }

  /** Emite una bocanada. `sheltered` = bajo techo: no la arrastra el viento y se disipa antes. */
  emitPuff(kind: PuffKind, x: number, y: number, z: number, level: number, size = 1, vy = 0.8, sheltered = false): void {
    if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
    const r = (): number => this.rnd() - 0.5;
    const big = kind === 'darkSmoke' ? 1.4 : kind === 'steam' ? 0.55 : kind === 'exhaust' ? 0.6 : 1;
    this.puffs.push({
      x: x + r() * 0.1 * size,
      y,
      z: z + r() * 0.1 * size,
      vx: r() * 0.3,
      vy: vy * (0.8 + this.rnd() * 0.4),
      vz: r() * 0.3,
      age: 0,
      life: (kind === 'steam' ? 1.6 : kind === 'exhaust' ? 2.2 : 3.6) * (0.8 + this.rnd() * 0.4) * (sheltered ? 0.55 : 1),
      s0: 0.12 * big * size,
      s1: 0.55 * big * size * (0.8 + this.rnd() * 0.4),
      rot: this.rnd() * 6,
      level,
      color: PUFF_COLORS[kind].clone().multiplyScalar(0.92 + this.rnd() * 0.16),
      drag: sheltered ? 0 : kind === 'steam' ? 0.5 : 1,
      ceil: sheltered ? level * LEVEL_H + WALL_H - 0.3 : Infinity,
    });
  }

  emitSpark(kind: SparkKind, x: number, y: number, z: number, level: number, floorY: number): void {
    if (this.sparks.length >= MAX_SPARKS) this.sparks.shift();
    const r = (): number => this.rnd() - 0.5;
    const drip = kind === 'drip';
    this.sparks.push({
      x,
      y,
      z,
      vx: drip ? r() * 0.1 : r() * 2.4,
      vy: drip ? 0 : 1.2 + this.rnd() * 2,
      vz: drip ? r() * 0.1 : r() * 2.4,
      age: 0,
      life: drip ? 1.2 : 0.5 + this.rnd() * 0.5,
      size: drip ? 0.035 : kind === 'ember' ? 0.045 : 0.03,
      level,
      color: SPARK_COLORS[kind],
      gravity: drip ? 9 : kind === 'ember' ? -0.6 : 7,
      floorY,
      shape: drip ? 'bola' : 'raya',
    });
  }

  /**
   * Confeti de celebración (adornos de rango, ship/rankDecor.ts): papelitos de color que saltan y
   * caen despacio hasta `floorY`. Usa el mismo InstancedMesh que las chispas (sin dibujos extra).
   */
  emitConfetti(x: number, y: number, z: number, level: number, color: THREE.Color, floorY: number): void {
    if (this.sparks.length >= MAX_SPARKS) this.sparks.shift();
    const r = (): number => this.rnd() - 0.5;
    this.sparks.push({
      x: x + r() * 0.4,
      y: y + r() * 0.3,
      z: z + r() * 0.4,
      vx: r() * 4.2,
      vy: 1.6 + this.rnd() * 2.6,
      vz: r() * 4.2,
      age: 0,
      life: 1.6 + this.rnd() * 1.2,
      size: 0.075 + this.rnd() * 0.04,
      level,
      color,
      gravity: 2.4,
      floorY,
      shape: 'papel',
    });
  }

  /**
   * Avanza y dibuja. `wind` = viento aparente (m/s) en coordenadas del barco; `night` (0..1) oscurece
   * el polvillo (sin luz propia: de noche no debe brillar).
   */
  update(dt: number, wind: THREE.Vector3, maxLevel: number, night = 0): void {
    dustTint(night, (this.dustMesh.material as THREE.MeshBasicMaterial).color);
    // Bocanadas (y polvillo, en su malla)
    let n = 0;
    let nd = 0;
    const alive: Puff[] = [];
    for (const p of this.puffs) {
      p.age += dt;
      if (p.age >= p.life) continue;
      alive.push(p);
      const k = Math.min(1, p.age * 0.9) * p.drag;
      p.vx += (wind.x - p.vx) * k * dt * 1.2;
      p.vz += (wind.z - p.vz) * k * dt * 1.2;
      p.vy *= 1 - 0.35 * dt;
      if (p.drag < 0.2 && p.ceil === Infinity) {
        // polvillo: frena enseguida (rozamiento con el aire a ras de suelo)
        p.vx *= 1 - Math.min(1, 4 * dt);
        p.vz *= 1 - Math.min(1, 4 * dt);
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y > p.ceil) {
        // bajo techo: el humo se aplasta y se extiende por el techo
        p.y = p.ceil;
        p.vy = 0;
        if (Math.abs(p.vx) + Math.abs(p.vz) < 0.4) {
          p.vx += (this.rnd() - 0.5) * 0.8;
          p.vz += (this.rnd() - 0.5) * 0.8;
        }
      }
      p.rot += dt * 0.6;
      if (p.level > maxLevel) continue;
      if (p.dust) {
        if (nd >= MAX_DUST) continue;
        const look = dustLook(p.age / p.life, p.s0, p.s1);
        _p.set(p.x, p.y, p.z);
        _s.set(look.scale, look.scale * 0.8, look.scale);
        _m.compose(_p, _q.identity(), _s);
        this.dustMesh.setMatrixAt(nd, _m);
        this.dustMesh.setColorAt(nd, p.color);
        this.dustAlpha.setX(nd, look.alpha);
        nd++;
        continue;
      }
      const t = p.age / p.life;
      // Crece todo el rato y se deshace: sale de golpe, y desde media vida se transparenta.
      const s = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
      const fade = t > 0.35 ? 1 - (t - 0.35) / 0.65 : 1;
      this.puffAlpha.setX(n, PUFF_ALPHA * fade * fade * Math.min(1, p.age / 0.12));
      _p.set(p.x, p.y, p.z);
      _q.setFromEuler(_e.set(0, p.rot, Math.sin(p.rot) * 0.4));
      _s.set(s, s * 0.9, s);
      _m.compose(_p, _q, _s);
      this.puffMesh.setMatrixAt(n, _m);
      this.puffMesh.setColorAt(n, p.color);
      n++;
    }
    this.puffs = alive;
    this.puffMesh.count = n;
    this.puffMesh.instanceMatrix.needsUpdate = true;
    this.puffAlpha.needsUpdate = true;
    if (this.puffMesh.instanceColor) this.puffMesh.instanceColor.needsUpdate = true;
    this.dustMesh.count = nd;
    this.dustMesh.instanceMatrix.needsUpdate = true;
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
    this.dustAlpha.needsUpdate = true;

    // Chispas y gotas
    let m = 0;
    const aliveS: Spark[] = [];
    for (const s of this.sparks) {
      s.age += dt;
      if (s.age >= s.life) continue;
      s.vy -= s.gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < s.floorY) {
        s.y = s.floorY;
        s.vx *= 0.3;
        s.vz *= 0.3;
        s.vy = 0;
      }
      aliveS.push(s);
      if (s.level > maxLevel) continue;
      const k = 1 - s.age / s.life;
      _p.set(s.x, s.y, s.z);
      const sz = s.size * (0.4 + 0.6 * k);
      if (s.shape === 'raya') {
        // estirada en la dirección del vuelo (más cuanto más corre)
        const sp = _v.set(s.vx, s.vy, s.vz).length();
        if (sp > 1e-3) _q.setFromUnitVectors(_x, _v.multiplyScalar(1 / sp));
        else _q.identity();
        _s.set(sz * (0.8 + Math.min(2.2, sp * 0.7)), sz * 0.55, sz * 0.55);
      } else {
        _q.setFromEuler(_e.set(s.age * 9, s.age * 7, 0));
        if (s.shape === 'papel') _s.set(sz, sz, sz * 0.12);
        else _s.setScalar(sz * 0.8);
      }
      _m.compose(_p, _q, _s);
      this.sparkMesh.setMatrixAt(m, _m);
      this.sparkMesh.setColorAt(m, s.color);
      m++;
    }
    this.sparks = aliveS;
    this.sparkMesh.count = m;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.puffs = [];
    this.sparks = [];
    this.puffMesh.count = 0;
    this.sparkMesh.count = 0;
    this.dustMesh.count = 0;
  }

  dispose(): void {
    this.puffMesh.geometry.dispose();
    (this.puffMesh.material as THREE.Material).dispose();
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.dustMesh.geometry.dispose();
    (this.dustMesh.material as THREE.Material).dispose();
    this.puffMesh.removeFromParent();
    this.sparkMesh.removeFromParent();
    this.dustMesh.removeFromParent();
  }
}
