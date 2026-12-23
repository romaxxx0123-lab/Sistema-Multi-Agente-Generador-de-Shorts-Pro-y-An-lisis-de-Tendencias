/**
 * HALOS DE LAS LUCES DEL BARCO: un resplandor cálido (sprite aditivo, `GlowPoints` de
 * world/glow.ts) alrededor de cada lámpara y farol, y el reflejo de los faroles de fuera en el agua.
 * Es lo que hace que de noche el barco "brille" como un juguete encendido, sin luces de verdad
 * (que costarían sombreado en todo lo que tocan): unos pocos puntos por nivel.
 *
 *  - Interiores (lámparas de techo y faroles de la bodega): siempre algo encendidos en la bodega;
 *    las lámparas de las habitaciones lucen sobre todo al anochecer.
 *  - Exteriores (apliques junto a las puertas, faroles del aparejo y focos del palo): solo de noche,
 *    con su estela temblorosa reflejada en el mar.
 *  - Ventanas: un resplandor cálido grande por fuera de cada ventana encendida (y su reflejo); se
 *    apagan mientras la cámara está dentro de una habitación (no deben brillar hacia dentro).
 *  - Charcos de luz: un círculo cálido aditivo en el suelo bajo cada farol de fuera, delante de
 *    cada ventana y bajo los focos del palo (solo donde hay cubierta o techo que pisar), para que la
 *    cubierta se vea alumbrada de noche también lejos de las pocas luces de verdad.
 *  - Cada nivel tiene sus puntos: la vista en corte de construcción los oculta con su nivel (los
 *    faroles del aparejo van con los techos).
 */
import * as THREE from 'three';
import { levelY } from '../../sim/ship';
import { GlowPoints, type GlowShared, type GlowSpot } from '../world/glow';
import type { LightSpot } from './structure';

/** Radio (m) del charco de luz en el suelo de cada tipo de luz exterior. */
export const POOL_RADIUS = { deck: 2.3, lantern: 2.0, window: 1.7, flood: 6.5 } as const;

const POOL_VERT = /* glsl */ `
attribute vec3 aCol;
varying vec2 vUv;
varying vec3 vCol;
#include <fog_pars_vertex>
void main() {
  vUv = uv * 2.0 - 1.0;
  vCol = aCol;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const POOL_FRAG = /* glsl */ `
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vCol;
#include <fog_pars_fragment>
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  // caída suave, con el centro algo más vivo (charco de farol de dibujo animado)
  float a = (1.0 - r2) * (1.0 - r2) * (0.75 + 0.25 * smoothstep(0.35, 0.0, r2));
  gl_FragColor = vec4(vCol * a * uIntensity, 1.0);
  #ifdef USE_FOG
    float fogF = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    gl_FragColor.rgb *= 1.0 - fogF;
  #endif
}
`;

/** Charcos de luz de un nivel: cuadrados horizontales en una sola malla aditiva. */
function poolMesh(pools: { x: number; y: number; z: number; r: number; color: THREE.Color }[], u: { uIntensity: { value: number } }): THREE.Mesh | null {
  if (!pools.length) return null;
  const n = pools.length;
  const pos = new Float32Array(n * 4 * 3);
  const uv = new Float32Array(n * 4 * 2);
  const col = new Float32Array(n * 4 * 3);
  const idx: number[] = [];
  pools.forEach((p, i) => {
    const c = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    c.forEach(([a, b], k) => {
      const v = i * 4 + k;
      pos.set([p.x + a! * p.r, p.y, p.z + b! * p.r], v * 3);
      uv.set([(a! + 1) / 2, (b! + 1) / 2], v * 2);
      col.set([p.color.r, p.color.g, p.color.b], v * 3);
    });
    const o = i * 4;
    // mirando hacia arriba (+y)
    idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const m = new THREE.ShaderMaterial({
    vertexShader: POOL_VERT,
    fragmentShader: POOL_FRAG,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uIntensity: u.uIntensity },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 4;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Aspecto de cada tipo de luz (colores sRGB, diámetro en metros, parpadeo). */
export const HALO_LOOK = {
  room: { color: '#ffd596', size: 1.1, flicker: 0.05 },
  hold: { color: '#ffb85c', size: 1.2, flicker: 0.45 },
  deck: { color: '#ffc46b', size: 1.7, flicker: 0.12 },
  lantern: { color: '#ffbe5c', size: 1.8, flicker: 0.3 },
  flood: { color: '#ffe9c2', size: 2.0, flicker: 0 },
  window: { color: '#ffcf7e', size: 2.3, flicker: 0.04 },
} as const;

interface LevelHalos {
  inner: GlowPoints | null;
  outer: GlowPoints | null;
  mirror: GlowPoints | null;
  win: GlowPoints | null;
  winMirror: GlowPoints | null;
  /** Charcos de luz en el suelo (y su intensidad). */
  pools: THREE.Mesh | null;
  poolU: { uIntensity: { value: number } };
  poolCount: number;
}

/** Halos de las luces del barco, por nivel (cuelgan del grupo del barco). */
export class ShipHalos {
  readonly group = new THREE.Group();
  private levels: LevelHalos[] = [];
  private key = '';
  /** Últimas fuentes vistas (si son las mismas, ni se mira la firma). */
  private src: [readonly LightSpot[] | null, readonly THREE.Vector3[] | null, THREE.Vector3 | null, number] = [null, null, null, -1];

  constructor(private readonly shared: GlowShared) {
    this.group.name = 'halos-barco';
  }

  /** Puntos de cada nivel (para pruebas): interiores, exteriores. */
  counts(): { inner: number; outer: number; windows: number; pools: number }[] {
    return this.levels.map((l) => ({ inner: l.inner?.count ?? 0, outer: l.outer?.count ?? 0, windows: l.win?.count ?? 0, pools: l.poolCount }));
  }

  /**
   * ¿Hay suelo exterior que pisar en (x, z) del nivel? (cubierta o techo). Sin respuesta, no hay
   * charcos de luz (las pruebas que no lo necesitan).
   */
  floorAt: ((level: number, x: number, z: number) => boolean) | null = null;

  /**
   * Rehace los puntos si cambian las luces: `spots` de la estructura, `lamps` (centros de los
   * faroles del aparejo, que van con los techos del nivel `levels`) y el foco del palo.
   */
  setSpots(spots: readonly LightSpot[], lamps: readonly THREE.Vector3[], flood: THREE.Vector3 | null, levels: number): void {
    const src = this.src;
    if (src[0] === spots && src[1] === lamps && src[2] === flood && src[3] === levels) return;
    this.src = [spots, lamps, flood, levels];
    let key = `${levels}|${flood ? `${flood.x.toFixed(2)},${flood.y.toFixed(2)}` : '-'}|`;
    for (const s of spots) key += `${s.kind[0]}${s.level}:${s.x.toFixed(2)},${s.y.toFixed(2)},${s.z.toFixed(2)};`;
    for (const p of lamps) key += `f${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)};`;
    if (key === this.key) return;
    this.key = key;
    this.clear();
    for (let l = 0; l <= levels; l++) {
      const inner: GlowSpot[] = [];
      const outer: GlowSpot[] = [];
      const wins: GlowSpot[] = [];
      const pools: { x: number; y: number; z: number; r: number; color: THREE.Color }[] = [];
      const floor = this.floorAt;
      const pool = (lv: number, x: number, z: number, r: number, color: string, k: number): void => {
        if (floor && floor(lv, x, z)) pools.push({ x, y: levelY(lv) + 0.02, z, r, color: new THREE.Color(color).multiplyScalar(k) });
      };
      for (const s of spots) {
        if (s.level !== l) continue;
        const look = HALO_LOOK[s.kind];
        (s.kind === 'deck' ? outer : s.kind === 'window' ? wins : inner).push({ p: [s.x, s.y, s.z], color: look.color, size: look.size, flicker: look.flicker });
        if (s.kind === 'deck') pool(l, s.x, s.z, POOL_RADIUS.deck, look.color, 0.55);
        else if (s.kind === 'window') pool(l, s.x + (s.nx ?? 0) * 1.2, s.z + (s.nz ?? 0) * 1.2, POOL_RADIUS.window, look.color, 0.32);
      }
      if (l === levels)
        for (const p of lamps) {
          outer.push({ p: [p.x, p.y, p.z], color: HALO_LOOK.lantern.color, size: HALO_LOOK.lantern.size, flicker: HALO_LOOK.lantern.flicker });
          // los faroles del aparejo cuelgan en la última planta, sobre su suelo
          pool(Math.max(0, levels - 1), p.x, p.z, POOL_RADIUS.lantern, HALO_LOOK.lantern.color, 0.45);
        }
      if (l === 1 && flood) {
        outer.push({ p: [flood.x, flood.y, flood.z], color: HALO_LOOK.flood.color, size: HALO_LOOK.flood.size, flicker: 0 });
        // los focos apuntan a la cubierta, por delante del palo (hacia popa)
        pool(1, flood.x - 4, flood.z, POOL_RADIUS.flood, HALO_LOOK.flood.color, 0.22);
      }
      const mk = (list: GlowSpot[], name: string): GlowPoints | null => {
        if (!list.length) return null;
        const g = new GlowPoints(this.shared, list, { minPx: 3, maxPx: 110, fogFloor: 0.4 });
        g.points.name = name;
        this.group.add(g.points);
        return g;
      };
      // el reflejo comparte la geometría de los exteriores
      const mirrorOf = (src: GlowPoints | null, name: string): GlowPoints | null => {
        if (!src) return null;
        const m = new GlowPoints(this.shared, src.geometry, { minPx: 3, maxPx: 110, fogFloor: 0.4, mirror: true });
        m.points.name = name;
        this.group.add(m.points);
        return m;
      };
      const outerPts = mk(outer, `halos-fuera-${l}`);
      const winPts = mk(wins, `halos-ventanas-${l}`);
      const poolU = { uIntensity: { value: 0 } };
      const poolMeshL = poolMesh(pools, poolU);
      if (poolMeshL) {
        poolMeshL.name = `charcos-luz-${l}`;
        poolMeshL.visible = false;
        this.group.add(poolMeshL);
      }
      this.levels.push({
        pools: poolMeshL,
        poolU,
        poolCount: pools.length,
        inner: mk(inner, `halos-dentro-${l}`),
        outer: outerPts,
        mirror: mirrorOf(outerPts, `reflejos-faroles-${l}`),
        win: winPts,
        winMirror: mirrorOf(winPts, `reflejos-ventanas-${l}`),
      });
    }
  }

  /**
   * Intensidad según la noche (0 día … 1 noche cerrada) y visibilidad por nivel (`maxLevel`, el
   * nivel visible más alto; los faroles del aparejo, con los techos: nivel `levels`).
   */
  update(night: number, maxLevel: number, cameraInRoom = false): void {
    const n = THREE.MathUtils.clamp(night, 0, 1);
    const dusk = THREE.MathUtils.smoothstep(n, 0.3, 0.85);
    this.levels.forEach((h, l) => {
      const shown = l <= maxLevel;
      const winOn = shown && !cameraInRoom;
      if (h.pools) {
        h.poolU.uIntensity.value = dusk;
        h.pools.visible = shown && dusk > 0.01;
      }
      if (h.win) h.win.intensity = winOn ? 0.5 * dusk : 0;
      if (h.winMirror) h.winMirror.intensity = winOn ? 0.55 * dusk : 0;
      // bodega: faroles siempre algo encendidos; habitaciones: sobre todo de noche
      if (h.inner) h.inner.intensity = shown ? (l === 0 ? 0.35 + 0.45 * n : 0.15 + 0.55 * dusk) : 0;
      if (h.outer) h.outer.intensity = shown ? 0.95 * dusk : 0;
      if (h.mirror) h.mirror.intensity = shown ? 0.8 * dusk : 0;
    });
  }

  private clear(): void {
    for (const h of this.levels) {
      if (h.pools) {
        h.pools.removeFromParent();
        h.pools.geometry.dispose();
        (h.pools.material as THREE.Material).dispose();
      }
      h.winMirror?.dispose();
      h.win?.dispose();
      h.mirror?.dispose();
      h.outer?.dispose();
      h.inner?.dispose();
    }
    this.levels = [];
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }
}
