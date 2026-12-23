/**
 * ADORNOS DE RANGO DEL BARCO: el premio que se ve al subir de rango la ciudad (src/data/ranks.ts,
 * `reward.decor`). Van sobre piezas del casco que existen siempre, sea cual sea la eslora: el palo
 * de proa y el castillo de proa (con cada ampliación del casco se mueven hacia proa y `setFrame`
 * los recoloca).
 *
 *  - `banderines` (rango 1): guirnaldas de banderines triangulares en catenaria: de las crucetas
 *    del palo a la roda y a la regala del castillo de proa por cada banda, y una de través entre
 *    los obenques de proa (la que se ve de cara desde la cubierta).
 *  - `farolillos` (rango 2): farolillos de papel redondos colgados de dos cordeles, de la cofa a la
 *    regala de proa. De noche se encienden en su color y cada uno lleva un halo cálido
 *    (`GlowPoints` de world/glow.ts, el mismo sistema que los halos del barco: un solo dibujo).
 *  - `gallardete` (rango 3): un mastelero sobre el tope del palo con un gallardete largo y estrecho
 *    que ondea con el viento aparente (`Flag` en modo banderín, ship/decor.ts).
 *  - `escudo` (rango 4): medallón de latón y azul con una cabeza de gato y un ancla en las amuras.
 *  - `corona` (rango 5): corona dorada en lo alto del palo (sobre el mastelero si lo hay).
 *
 * Coste: cada adorno son una o pocas mallas fusionadas (color por vértice, sombreado toon de serie)
 * con su contorno de tinta en los volúmenes. Las guirnaldas se balancean girando su grupo entero
 * alrededor de la cuerda y solo se mueven las puntas de los banderines (unos cientos de vértices).
 * Al estrenar un adorno aparece con una escala con rebote y un puñado de confeti (ship/particles.ts).
 *
 * Al importar este módulo se registran los adornos en `SHIP_DECOR_DRAWN`: la interfaz solo anuncia
 * como recompensa un adorno que se vaya a ver de verdad.
 */
import * as THREE from 'three';
import { RANKS, SHIP_DECOR_DRAWN } from '../../data/ranks';
import { ensureOutlineNormals, outlineMaterial, outlinesOn } from '../outline';
import { PALETTE } from '../palette';
import { GlowPoints, sceneGlow, type GlowShared, type GlowSpot } from '../world/glow';
import { Flag } from './decor';
import { GeoBuilder, shade } from './geo';
import { BOW_LENGTH, BULWARK_H, DECK_Y, KEEL_Y, bowStartX, deckHalfWidthAt, hullHalfWidth } from './hull';
import type { Particles } from './particles';

/** Adornos que este módulo sabe dibujar, en el orden de los rangos. */
export const RANK_DECOR_IDS = ['banderines', 'farolillos', 'gallardete', 'escudo', 'corona'] as const;
export type RankDecorId = (typeof RANK_DECOR_IDS)[number];

for (const id of RANK_DECOR_IDS) SHIP_DECOR_DRAWN.add(id);

export function isRankDecor(id: string): id is RankDecorId {
  return (RANK_DECOR_IDS as readonly string[]).includes(id);
}

/** Adornos estrenados hasta el rango `rank` (los mismos que `sim.rank().decor`). */
export function decorForRank(rank: number): RankDecorId[] {
  const out: RankDecorId[] = [];
  const n = Math.min(Math.floor(Number.isFinite(rank) ? rank : 0), RANKS.length - 1);
  for (let i = 0; i <= n; i++) {
    const d = RANKS[i]?.reward.decor;
    if (d && isRankDecor(d) && !out.includes(d)) out.push(d);
  }
  return out;
}

/** Dónde están el palo y la proa (anclajes de `buildHull`) y la eslora y manga del casco. */
export interface RankDecorFrame {
  length: number;
  width: number;
  /** Tope del palo de proa (`anchors.mastTop`). */
  mastTop: THREE.Vector3;
  /** Punta de la roda (`anchors.bowTip`). */
  bowTip: THREE.Vector3;
}

/** Duración (s) de la aparición con rebote. */
export const DECOR_POP_TIME = 1.1;
/** Escala con rebote de la aparición (0 → 1, con un par de sobrepasos). */
export function popScale(t: number): number {
  if (t <= 0) return 0.001;
  if (t >= DECOR_POP_TIME) return 1;
  const u = t / DECOR_POP_TIME;
  return Math.max(0.001, 1 - Math.exp(-5.5 * u) * Math.cos(u * 11));
}

const PENNANT_COLORS = ['#e2564a', '#f4c542', '#3f8fd0', '#4caf6a', '#f08ab0', '#f7f0e0'];
const LANTERN_COLORS = ['#e8473d', '#f29a38', '#f6d04d', '#ef7aa0'];
const CONFETTI = ['#e2564a', '#f4c542', '#3f8fd0', '#4caf6a', '#f08ab0', '#ffffff'].map((c) => new THREE.Color(c));
const GOLD = '#ffd04a';
const BRASS = '#eab64e';
/** Campo del escudo: azul vivo (el casco es azul marino: así se despega). */
const FIELD = '#2f7fd6';
const NAVY = '#1d3f73';
const CORD = '#f3ead6';
const LANTERN_GLOW = '#ffc070';

const _pa = new THREE.Vector3();
const _pb = new THREE.Vector3();
const _pc = new THREE.Vector3();

/* ------------------------------------------------------------------ */
/* Geometría de apoyo                                                   */
/* ------------------------------------------------------------------ */

/**
 * Punto de la cara exterior del casco en la proa (la misma curva que `bowPoint` de hull.ts): `t` 0 =
 * inicio de proa … 1 = roda, a la altura `y` (por encima de cubierta, con el arrufo de la regala).
 */
export function bowHullPoint(f: Pick<RankDecorFrame, 'length' | 'width'>, t: number, y: number, side: number): THREE.Vector3 {
  const x0 = bowStartX(f.length);
  const hw = hullHalfWidth(f.width);
  const s = THREE.MathUtils.clamp((y - KEEL_Y) / (DECK_Y - KEEL_Y), 0, 1);
  const above = y > DECK_Y + 1e-6;
  let L = BOW_LENGTH * (0.42 + 0.58 * (1 - (1 - s) ** 2.2));
  if (above) L += (y - DECK_Y) * 0.7;
  const p = 1.2 + 0.55 * s;
  return new THREE.Vector3(x0 + t * L, above ? y + 0.95 * t ** 1.7 : y, side * hw * (1 - t ** p));
}

/** Punto de la tapa de regala de proa, un poco hacia dentro (donde se ata un cordel). */
function bulwarkTie(f: RankDecorFrame, t: number, side: number): THREE.Vector3 {
  const p = bowHullPoint(f, t, DECK_Y + BULWARK_H, side);
  p.z -= side * 0.14;
  p.y += 0.04;
  return p;
}

/** Catenaria de `a` a `b` con flecha `sag` (m, hacia abajo en el centro): punto en u ∈ [0, 1]. */
export function catenaryPoint(a: THREE.Vector3, b: THREE.Vector3, sag: number, u: number, out = new THREE.Vector3()): THREE.Vector3 {
  const c = 1.6;
  const ch = Math.cosh(c);
  const f = (Math.cosh(c * (2 * u - 1)) - ch) / (ch - 1); // 0 en los extremos, -1 en el centro
  return out.lerpVectors(a, b, u).setY(a.y + (b.y - a.y) * u + sag * f);
}

/** Contorno de tinta (calidad media y alta) de una malla de volúmenes: hijo que comparte geometría. */
function addOutline(mesh: THREE.Mesh): void {
  ensureOutlineNormals(mesh.geometry);
  const ol = new THREE.Mesh(mesh.geometry, outlineMaterial({ smooth: true }));
  // mismo nombre que los contornos de muebles: ShipView los enciende y apaga con la calidad
  ol.name = 'contorno-muebles';
  ol.castShadow = false;
  ol.receiveShadow = false;
  ol.visible = outlinesOn();
  ol.matrixAutoUpdate = false;
  mesh.add(ol);
}

/* ------------------------------------------------------------------ */
/* Piezas                                                               */
/* ------------------------------------------------------------------ */

/** Guirnalda que se balancea: gira entera alrededor de la cuerda (pivote en su extremo alto). */
interface Swing {
  pivot: THREE.Group;
  axis: THREE.Vector3;
  /** Horizontal perpendicular a la cuerda (hacia donde la empuja el viento de costado). */
  side: THREE.Vector3;
  phase: number;
  push: number;
  /** Puntas de los banderines que aletean (malla, índices de vértice y posición base). */
  tips: { geo: THREE.BufferGeometry; idx: number[]; base: Float32Array } | null;
}

interface Piece {
  id: RankDecorId;
  /** Firma de lo que se construyó (marco del casco y adornos vecinos que cambian la forma). */
  key: string;
  root: THREE.Group;
  /** Pivotes que escalan en la aparición. */
  pops: THREE.Object3D[];
  /** Segundos desde que apareció (Infinity: ya quieto). */
  age: number;
  /** Puntos donde suelta confeti la próxima vez que se actualice (aparición). */
  burst: THREE.Vector3[];
  swings: Swing[];
  flags: Flag[];
  glow: GlowPoints | null;
  /** Halos de la segunda guirnalda de farolillos (se encienden con `glow`). */
  extraGlows: GlowPoints[];
  geos: THREE.BufferGeometry[];
}

/** Vista de los adornos de rango (un grupo, hijo del nivel de cubierta del barco). */
export class RankDecorView {
  readonly group = new THREE.Group();
  private pieces = new Map<RankDecorId, Piece>();
  private frame: RankDecorFrame | null = null;
  private frameKey = '';
  private t = 0;
  /** Opaco con color por vértice (cordeles, latón, oro…). */
  private readonly solid = new THREE.MeshLambertMaterial({ vertexColors: true });
  /** Tela de los banderines (dos caras). */
  private readonly cloth = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  /** Papel de los farolillos: de noche brilla en su propio color (emisivo × color del vértice). */
  private readonly paper = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.08 });
  /** Confeti lanzado (pruebas). */
  confetti = 0;

  constructor(private readonly glowShared: GlowShared = sceneGlow()) {
    this.group.name = 'adornos-rango';
    this.paper.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor.rgb;');
    };
    this.paper.customProgramCacheKey = () => 'farolillo-papel';
  }

  /** Adornos dibujados ahora mismo. */
  ids(): RankDecorId[] {
    return RANK_DECOR_IDS.filter((id) => this.pieces.has(id));
  }

  has(id: string): boolean {
    return isRankDecor(id) && this.pieces.has(id);
  }

  /** Grupo de un adorno (pruebas y depuración). */
  object(id: string): THREE.Group | null {
    return isRankDecor(id) ? (this.pieces.get(id)?.root ?? null) : null;
  }

  /** ¿Está apareciendo aún (animación de rebote)? */
  popping(id: string): boolean {
    const p = isRankDecor(id) ? this.pieces.get(id) : undefined;
    return !!p && p.age < DECOR_POP_TIME;
  }

  /** Coloca los adornos sobre el casco (al crearlo y en cada ampliación). */
  setFrame(f: RankDecorFrame): void {
    const key = `${f.length}|${f.width}|${f.mastTop.toArray().map((v) => v.toFixed(2))}|${f.bowTip.toArray().map((v) => v.toFixed(2))}`;
    this.frame = { length: f.length, width: f.width, mastTop: f.mastTop.clone(), bowTip: f.bowTip.clone() };
    if (key === this.frameKey) return;
    this.frameKey = key;
    // casco nuevo: se rehacen todos (sin animación)
    this.refresh(new Set(), false);
  }

  /**
   * Deja exactamente los adornos `ids` (los desconocidos se ignoran). Los nuevos aparecen con
   * rebote y confeti si `animate`; los que sobran se quitan y se liberan. Repetir no duplica.
   */
  set(ids: readonly string[], animate: boolean): void {
    const want = new Set<RankDecorId>();
    for (const id of ids) if (isRankDecor(id)) want.add(id);
    for (const [id, p] of this.pieces) {
      if (want.has(id)) continue;
      this.disposePiece(p);
      this.pieces.delete(id);
    }
    const fresh = new Set<RankDecorId>();
    for (const id of want) if (!this.pieces.has(id)) fresh.add(id);
    this.wanted = want;
    this.refresh(animate ? fresh : new Set(), true);
  }

  private wanted = new Set<RankDecorId>();

  /** Repite la aparición de un adorno ya puesto (evento de rango repetido o de depuración). */
  celebrate(id: string): boolean {
    const p = isRankDecor(id) ? this.pieces.get(id) : undefined;
    if (!p) return false;
    if (p.age < 0.25) return true;
    this.startPop(p);
    return true;
  }

  /** Construye lo que falte o haya cambiado de forma; `animate`: los que aparecen con rebote. */
  private refresh(animate: Set<RankDecorId>, keepUnchanged: boolean): void {
    const f = this.frame;
    for (const id of RANK_DECOR_IDS) {
      if (!this.wanted.has(id)) continue;
      const key = f ? this.pieceKey(id) : '';
      const old = this.pieces.get(id);
      if (old && keepUnchanged && old.key === key) continue;
      if (old) {
        this.disposePiece(old);
        this.pieces.delete(id);
      }
      if (!f) continue;
      const p = this.build(id, f);
      p.key = key;
      this.pieces.set(id, p);
      this.group.add(p.root);
      if (animate.has(id)) this.startPop(p);
    }
  }

  /** La corona va sobre el mastelero si hay gallardete (y el mastelero lo pone uno de los dos). */
  private pieceKey(id: RankDecorId): string {
    const k = this.frameKey;
    if (id === 'corona') return `${k}|${this.wanted.has('gallardete') ? 'sobre-mastelero' : 'con-mastelero'}`;
    if (id === 'gallardete') return `${k}|${this.wanted.has('corona') ? 'bajo-corona' : 'con-perilla'}`;
    return k;
  }

  private startPop(p: Piece): void {
    p.age = 0;
    for (const o of p.pops) o.scale.setScalar(popScale(0));
    // confeti desde cada pivote (los grupos de adornos no se mueven: coordenadas del barco)
    p.burst = p.pops.map((o) => o.position.clone());
  }

  /**
   * Animación por frame: balanceo con el viento aparente (`wind`, m/s en coordenadas del barco),
   * gallardete que ondea, farolillos que se encienden de noche (`night` 0..1) y apariciones.
   */
  update(dt: number, night: number, wind: THREE.Vector3, particles: Particles | null = null): void {
    this.t += dt;
    const t = this.t;
    const strength = Math.min(1, wind.length() / 6);
    const windYaw = Math.atan2(-wind.z, wind.x);
    const dusk = THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(night, 0, 1), 0.3, 0.85);
    for (const p of this.pieces.values()) {
      if (p.age < DECOR_POP_TIME) {
        p.age += dt;
        const s = popScale(p.age);
        for (const o of p.pops) o.scale.setScalar(s);
      } else if (p.age !== Infinity) {
        p.age = Infinity;
        for (const o of p.pops) o.scale.setScalar(1);
      }
      if (p.burst.length && particles) {
        for (const b of p.burst) {
          for (let i = 0; i < 26; i++) particles.emitConfetti(b.x, b.y, b.z, 1, CONFETTI[i % CONFETTI.length]!, DECK_Y);
          this.confetti += 26;
        }
        p.burst = [];
      }
      for (const s of p.swings) {
        const across = wind.dot(s.side);
        // girar +ang lleva la guirnalda hacia -side: el viento de costado la empuja a sotavento
        s.push += (THREE.MathUtils.clamp(-across * 0.05, -0.3, 0.3) - s.push) * Math.min(1, dt * 1.5);
        const ang = s.push + Math.sin(t * 1.15 + s.phase) * (0.05 + 0.09 * strength) + Math.sin(t * 2.7 + s.phase * 2) * 0.02;
        s.pivot.quaternion.setFromAxisAngle(s.axis, ang);
        if (s.tips) {
          const pos = s.tips.geo.getAttribute('position') as THREE.BufferAttribute;
          const amp = 0.05 + 0.11 * strength;
          const lean = THREE.MathUtils.clamp(across * 0.025, -0.25, 0.25);
          s.tips.idx.forEach((vi, k) => {
            const w = Math.sin(t * (4.5 + 4 * strength) + k * 1.37 + s.phase) * amp + lean;
            pos.setXYZ(vi, s.tips!.base[k * 3]! + s.side.x * w, s.tips!.base[k * 3 + 1]! + Math.abs(w) * 0.25, s.tips!.base[k * 3 + 2]! + s.side.z * w);
          });
          pos.needsUpdate = true;
          // normales de cara solo de los banderines (el cordel de la misma malla no cambia)
          const nrm = s.tips.geo.getAttribute('normal') as THREE.BufferAttribute;
          for (const vi of s.tips.idx) {
            _pa.fromBufferAttribute(pos, vi - 2);
            _pb.fromBufferAttribute(pos, vi - 1);
            _pc.fromBufferAttribute(pos, vi);
            _pc.sub(_pb);
            _pa.sub(_pb);
            _pc.cross(_pa).normalize();
            for (let j = vi - 2; j <= vi; j++) nrm.setXYZ(j, _pc.x, _pc.y, _pc.z);
          }
          nrm.needsUpdate = true;
        }
      }
      for (const fl of p.flags) fl.update(t, strength, windYaw);
      if (p.glow) p.glow.intensity = 1.05 * dusk;
      for (const gl of p.extraGlows) gl.intensity = 1.05 * dusk;
    }
    this.paper.emissiveIntensity = 0.08 + 1.05 * dusk + (dusk > 0 ? Math.sin(t * 6.1) * 0.03 * dusk : 0);
  }

  /* ---------------------------------------------------------------- */
  /* Construcción                                                      */
  /* ---------------------------------------------------------------- */

  private newPiece(id: RankDecorId): Piece {
    const root = new THREE.Group();
    root.name = `adorno-${id}`;
    return { id, key: '', root, pops: [], age: Infinity, burst: [], swings: [], flags: [], glow: null, extraGlows: [], geos: [] };
  }

  private mesh(p: Piece, parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, name: string, outline: boolean): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = true;
    if (outline) addOutline(m);
    parent.add(m);
    p.geos.push(geo);
    return m;
  }

  /** Pivote en `at` (coordenadas del barco) cuyos hijos se escriben también en coordenadas del barco. */
  private pivot(p: Piece, at: THREE.Vector3, pops = true): { pivot: THREE.Group; inner: THREE.Group } {
    const pivot = new THREE.Group();
    pivot.position.copy(at);
    const inner = new THREE.Group();
    inner.position.copy(at).multiplyScalar(-1);
    pivot.add(inner);
    p.root.add(pivot);
    if (pops) p.pops.push(pivot);
    return { pivot, inner };
  }

  private build(id: RankDecorId, f: RankDecorFrame): Piece {
    const p = this.newPiece(id);
    switch (id) {
      case 'banderines':
        this.buildBunting(p, f);
        break;
      case 'farolillos':
        this.buildLanterns(p, f);
        break;
      case 'gallardete':
        this.buildStreamer(p, f);
        break;
      case 'escudo':
        this.buildCrest(p, f);
        break;
      case 'corona':
        this.buildCrown(p, f);
        break;
    }
    return p;
  }

  /** Guirnalda: cordel en catenaria de `a` a `b` con banderines colgando (o farolillos). */
  private garland(p: Piece, a: THREE.Vector3, b: THREE.Vector3, sag: number, phase: number, kind: 'banderines' | 'farolillos'): void {
    const { pivot, inner } = this.pivot(p, a);
    const axis = new THREE.Vector3().subVectors(b, a);
    const len = axis.length();
    axis.normalize();
    const side = new THREE.Vector3(-axis.z, 0, axis.x);
    if (side.lengthSq() < 1e-6) side.set(0, 0, 1);
    side.normalize();
    const swing: Swing = { pivot, axis, side, phase, push: 0, tips: null };
    const tube = (g: GeoBuilder): void => {
      const N = Math.max(10, Math.round(len * 2.2));
      let prev = catenaryPoint(a, b, sag, 0);
      for (let i = 1; i <= N; i++) {
        const cur = catenaryPoint(a, b, sag, i / N);
        g.cylinderBetween(prev.x, prev.y, prev.z, cur.x, cur.y, cur.z, 0.022, 4, CORD, { capTop: false, capBottom: false });
        prev = cur;
      }
    };
    const _a = new THREE.Vector3();
    const _b = new THREE.Vector3();
    const _c = new THREE.Vector3();
    if (kind === 'banderines') {
      const cloth = new GeoBuilder();
      const count = Math.max(6, Math.floor(len / 0.66));
      const du = 0.27 / len; // media anchura del banderín (0,54 m) en fracción de cuerda
      const tipIdx: number[] = [];
      const base: number[] = [];
      for (let k = 0; k < count; k++) {
        const u = (k + 0.5) / count;
        catenaryPoint(a, b, sag, Math.max(0, u - du), _a);
        catenaryPoint(a, b, sag, Math.min(1, u + du), _b);
        _c.addVectors(_a, _b).multiplyScalar(0.5);
        _c.y -= 0.72;
        const color = PENNANT_COLORS[k % PENNANT_COLORS.length]!;
        tipIdx.push(k * 3 + 2);
        base.push(_c.x, _c.y, _c.z);
        cloth.tri(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, _c.x, _c.y, _c.z, color);
      }
      // el cordel va en la misma malla, detrás de los banderines (un solo dibujo por guirnalda)
      tube(cloth);
      const geo = cloth.build();
      this.mesh(p, inner, geo, this.cloth, 'banderines', false);
      swing.tips = { geo, idx: tipIdx, base: Float32Array.from(base) };
    } else {
      const cord = new GeoBuilder();
      tube(cord);
      const bodies = new GeoBuilder();
      const count = Math.max(3, Math.floor(len / 1.05));
      const spots: GlowSpot[] = [];
      for (let k = 0; k < count; k++) {
        const u = (k + 0.5) / count;
        catenaryPoint(a, b, sag, u, _a);
        const drop = 0.16 + (k % 2) * 0.12;
        const r = 0.28;
        const cy = _a.y - drop - r;
        cord.cylinderBetween(_a.x, _a.y, _a.z, _a.x, cy + r * 0.8, _a.z, 0.012, 3, '#3a2a22');
        // tapas de madera oscura arriba y abajo
        cord.cylinder(_a.x, cy + r * 0.72, _a.z, 0.1, 0.08, 0.08, 8, '#4a3428');
        cord.cylinder(_a.x, cy - r * 0.8, _a.z, 0.08, 0.1, 0.08, 8, '#4a3428');
        cord.cylinderBetween(_a.x, cy - r * 0.8, _a.z, _a.x, cy - r - 0.14, _a.z, 0.01, 3, '#c8553d');
        const color = LANTERN_COLORS[k % LANTERN_COLORS.length]!;
        bodies.sphere(_a.x, cy, _a.z, r, color, 1, 0.82);
        // aros del papel
        bodies.push();
        bodies.translate(_a.x, cy, _a.z);
        bodies.rotateX(Math.PI / 2);
        bodies.ring(0, 0, 0, r * 0.99, 0.012, 12, shade(color, 0.72), 3);
        bodies.pop();
        spots.push({ p: [_a.x, cy, _a.z], color: LANTERN_GLOW, size: 1.9, flicker: 0.3 });
      }
      this.mesh(p, inner, bodies.build(), this.paper, 'farolillos', true);
      // halo cálido de cada farolillo (se balancean con su cordel)
      const glow = new GlowPoints(this.glowShared, spots, { minPx: 3, maxPx: 90, fogFloor: 0.4 });
      glow.points.name = 'halos-farolillos';
      inner.add(glow.points);
      if (p.glow) {
        // segunda guirnalda: se une al halo de la pieza (un único dibujo por cordel)
        p.extraGlows.push(glow);
      } else p.glow = glow;
      this.mesh(p, inner, cord.build(), this.solid, 'cordel-farolillos', false);
    }
    p.swings.push(swing);
  }

  private buildBunting(p: Piece, f: RankDecorFrame): void {
    const m = f.mastTop;
    const crossY = m.y - (10.5 - 9.1);
    // centro: de las crucetas a la roda (bajo el estay)
    this.garland(p, new THREE.Vector3(m.x + 0.12, crossY - 0.1, 0), f.bowTip.clone().add(new THREE.Vector3(-0.12, -0.06, 0)), 0.85, 0, 'banderines');
    // bandas: de los penoles de las crucetas a la regala del castillo de proa
    for (const s of [1, -1]) this.garland(p, new THREE.Vector3(m.x + 0.05, crossY + 0.02, s * 1.22), bulwarkTie(f, 0.74, s), 0.7, s > 0 ? 1.7 : 3.1, 'banderines');
    // de través, entre los obenques de proa por delante del palo: de cara desde la cubierta
    const shroud = (s: number): THREE.Vector3 => {
      const a = new THREE.Vector3(m.x, crossY + 0.05, s * 1.25);
      const b = new THREE.Vector3(m.x + 1.4, DECK_Y + 0.6, s * (deckHalfWidthAt(m.x + 1.4, f.length, f.width) - 0.35));
      return a.lerp(b, 0.52);
    };
    this.garland(p, shroud(1), shroud(-1), 0.75, 4.4, 'banderines');
  }

  private buildLanterns(p: Piece, f: RankDecorFrame): void {
    const m = f.mastTop;
    const cofaY = m.y - (10.5 - 7.6);
    for (const s of [1, -1]) this.garland(p, new THREE.Vector3(m.x + 0.25, cofaY - 0.05, s * 0.62), bulwarkTie(f, 0.42, s), 0.55, s > 0 ? 0.6 : 2.2, 'farolillos');
  }

  /** Mastelero sobre el tope del palo (lo pone el gallardete, o la corona si va sola). */
  private topmast(g: GeoBuilder, m: THREE.Vector3, knob: boolean): number {
    const h = 1.75;
    g.cylinder(m.x, m.y + 0.04, m.z, 0.065, 0.045, h, 8, PALETTE.wallOuter);
    g.cylinder(m.x, m.y + 0.04, m.z, 0.1, 0.1, 0.1, 8, PALETTE.metalDark);
    if (knob) g.sphere(m.x, m.y + h + 0.1, m.z, 0.1, GOLD, 1);
    return m.y + 0.04 + h;
  }

  private buildStreamer(p: Piece, f: RankDecorFrame): void {
    const m = f.mastTop;
    const { inner } = this.pivot(p, m);
    const g = new GeoBuilder();
    const top = this.topmast(g, m, !this.wanted.has('corona'));
    this.mesh(p, inner, g.build(), this.solid, 'mastelero', true);
    const flag = new Flag(4.8, 0.5, ['#1fa39a', '#1fa39a', '#fff3da', '#fff3da', '#e2564a', '#e2564a'], true);
    flag.mesh.name = 'gallardete';
    flag.mesh.position.set(m.x, top - 0.08, m.z);
    flag.mesh.rotation.y = Math.PI;
    inner.add(flag.mesh);
    p.flags.push(flag);
  }

  private buildCrest(p: Piece, f: RankDecorFrame): void {
    const t = 0.36;
    const y = DECK_Y - 0.22;
    for (const s of [1, -1]) {
      const c = bowHullPoint(f, t, y, s);
      const tt = new THREE.Vector3().subVectors(bowHullPoint(f, t + 0.02, y, s), bowHullPoint(f, t - 0.02, y, s));
      const tv = new THREE.Vector3().subVectors(bowHullPoint(f, t, y + 0.3, s), bowHullPoint(f, t, y - 0.3, s));
      const n = s > 0 ? new THREE.Vector3().crossVectors(tt, tv) : new THREE.Vector3().crossVectors(tv, tt);
      n.normalize();
      const xa = new THREE.Vector3(0, 1, 0).cross(n).normalize();
      const ya = new THREE.Vector3().crossVectors(n, xa);
      const at = c.clone().addScaledVector(n, 0.04);
      const { inner } = this.pivot(p, at);
      const g = new GeoBuilder();
      g.push();
      g.apply(new THREE.Matrix4().makeBasis(xa, ya, n).setPosition(at));
      g.scale(1.2, 1.2, 1.2);
      medallion(g);
      g.pop();
      this.mesh(p, inner, g.build(), this.solid, 'escudo', true);
    }
  }

  private buildCrown(p: Piece, f: RankDecorFrame): void {
    const m = f.mastTop;
    const g = new GeoBuilder();
    let base: number;
    if (this.wanted.has('gallardete')) base = m.y + 0.04 + 1.75;
    else base = this.topmast(g, m, false);
    const at = new THREE.Vector3(m.x, base, m.z);
    const { inner } = this.pivot(p, at);
    crown(g, at.x, base, at.z);
    this.mesh(p, inner, g.build(), this.solid, 'corona', true);
  }

  private disposePiece(p: Piece): void {
    p.root.removeFromParent();
    for (const g of p.geos) g.dispose();
    for (const fl of p.flags) fl.dispose();
    p.glow?.dispose();
    for (const gl of p.extraGlows) gl.dispose();
    p.glow = null;
    p.extraGlows = [];
    p.geos = [];
    p.flags = [];
  }

  dispose(): void {
    for (const p of this.pieces.values()) this.disposePiece(p);
    this.pieces.clear();
    this.wanted.clear();
    this.group.removeFromParent();
    this.solid.dispose();
    this.cloth.dispose();
    this.paper.dispose();
  }
}

/** Medallón en el plano XY local (mira a +z): aro de latón, campo azul, cabeza de gato y ancla. */
function medallion(g: GeoBuilder): void {
  const R = 0.72;
  // disco de latón con grosor (volumen cerrado: lleva contorno)
  g.push();
  g.rotateX(Math.PI / 2);
  g.cylinder(0, -0.05, 0, R, R, 0.1, 18, shade(BRASS, 0.9));
  g.pop();
  g.ring(0, 0, 0.05, R - 0.03, 0.05, 18, BRASS, 4);
  g.disc(0, 0, 0.056, R - 0.09, 18, FIELD);
  g.ring(0, 0, 0.058, R - 0.17, 0.012, 18, shade(GOLD, 1.02), 3);
  // remaches del aro
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
    g.sphere(Math.cos(a) * (R - 0.03), Math.sin(a) * (R - 0.03), 0.09, 0.035, shade(GOLD, 1.05));
  }
  const Z = 0.062;
  const gold = GOLD;
  // ancla: caña, cepo, arganeo y brazos curvos con uñas
  g.box(-0.035, -0.4, Z, 0.035, 0.02, Z + 0.03, gold);
  g.box(-0.19, -0.04, Z, 0.19, 0.02, Z + 0.03, gold);
  g.ring(0, 0.04, Z + 0.015, 0.06, 0.018, 10, gold, 3);
  for (let k = 0; k < 9; k++) {
    const a0 = Math.PI + (k / 9) * Math.PI;
    const a1 = Math.PI + ((k + 1) / 9) * Math.PI;
    const r = 0.27;
    const cy = -0.17;
    const x0 = Math.cos(a0) * r;
    const y0 = cy + Math.sin(a0) * r * 0.85;
    const x1 = Math.cos(a1) * r;
    const y1 = cy + Math.sin(a1) * r * 0.85;
    g.cylinderBetween(x0, y0, Z + 0.015, x1, y1, Z + 0.015, 0.026, 4, gold);
  }
  for (const s of [1, -1]) {
    g.tri(s * 0.27, -0.17, Z + 0.03, s * 0.36, -0.08, Z + 0.03, s * 0.24, -0.08, Z + 0.03, gold);
  }
  // cabeza de gato sobre el ancla: cara redonda, orejas, ojos y hocico
  const hy = 0.27;
  const cream = '#f6e7c4';
  g.disc(0, hy, Z + 0.03, 0.2, 14, gold);
  for (const s of [1, -1]) {
    g.tri(s * 0.07, hy + 0.17, Z + 0.03, s * 0.2, hy + 0.06, Z + 0.03, s * 0.19, hy + 0.3, Z + 0.03, gold);
    g.tri(s * 0.1, hy + 0.16, Z + 0.035, s * 0.18, hy + 0.1, Z + 0.035, s * 0.175, hy + 0.24, Z + 0.035, '#f08ab0');
    g.disc(s * 0.075, hy + 0.02, Z + 0.036, 0.04, 8, NAVY);
    g.disc(s * 0.065, hy + 0.035, Z + 0.04, 0.012, 6, '#ffffff');
    // bigotes
    g.box(s * 0.11, hy - 0.06 + 0.0, Z + 0.036, s * 0.26, hy - 0.05, Z + 0.04, cream);
    g.box(s * 0.11, hy - 0.1, Z + 0.036, s * 0.25, hy - 0.09, Z + 0.04, cream);
  }
  g.tri(-0.03, hy - 0.03, Z + 0.038, 0.03, hy - 0.03, Z + 0.038, 0, hy - 0.07, Z + 0.038, '#e2564a');
}

/** Corona dorada con base en (x, y, z): aro, cinco puntas con perlas, gemas y bonete rojo. */
function crown(g: GeoBuilder, x: number, y: number, z: number): void {
  const R = 0.5;
  const gold = GOLD;
  const dark = shade(GOLD, 0.8);
  g.cylinder(x, y - 0.02, z, 0.09, 0.12, 0.08, 8, PALETTE.metalDark);
  // bonete de terciopelo dentro de la corona
  g.sphere(x, y + 0.2, z, R * 0.84, '#b8323a', 1, 0.75);
  g.cylinder(x, y, z, R, R * 1.06, 0.3, 14, gold, { capTop: false, capColor: dark });
  g.push();
  g.translate(x, y + 0.02, z);
  g.rotateX(Math.PI / 2);
  g.ring(0, 0, 0, R * 1.0, 0.05, 14, dark, 4);
  g.pop();
  g.push();
  g.translate(x, y + 0.3, z);
  g.rotateX(Math.PI / 2);
  g.ring(0, 0, 0, R * 1.06, 0.04, 14, shade(GOLD, 1.08), 4);
  g.pop();
  const n = 5;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const r = R * 1.06;
    // punta triangular con algo de grosor
    const w = 0.2;
    const px = x + ca * r;
    const pz = z + sa * r;
    const tx = -sa;
    const tz = ca;
    const y0 = y + 0.28;
    const y1 = y + 0.72;
    const inX = -ca * 0.05;
    const inZ = -sa * 0.05;
    const A = new THREE.Vector3(px - tx * w, y0, pz - tz * w);
    const B = new THREE.Vector3(px + tx * w, y0, pz + tz * w);
    const C = new THREE.Vector3(px + ca * 0.03, y1, pz + sa * 0.03);
    const A2 = A.clone().add(new THREE.Vector3(inX, 0, inZ));
    const B2 = B.clone().add(new THREE.Vector3(inX, 0, inZ));
    const C2 = C.clone().add(new THREE.Vector3(inX, 0, inZ));
    g.triV(A, B, C, gold);
    g.triV(B, A, C, gold);
    g.triV(B2, A2, C2, dark);
    g.triV(A2, B2, C2, dark);
    g.quad(B, B2, C2, C, dark);
    g.quad(C, C2, B2, B, dark);
    g.quad(A2, A, C, C2, dark);
    g.quad(C2, C, A, A2, dark);
    g.sphere(C.x, C.y + 0.05, C.z, 0.07, '#fff4d6', 1);
    // gema en el aro, entre las puntas
    const b = a + Math.PI / n;
    g.sphere(x + Math.cos(b) * R * 1.05, y + 0.15, z + Math.sin(b) * R * 1.05, 0.07, k % 2 ? '#3d7bd9' : '#e04848', 0);
    g.sphere(px, y + 0.15, pz, 0.05, '#4caf6a', 0);
  }
  // bola y cruz en lo alto
  g.sphere(x, y + 0.62, z, 0.09, gold, 1);
  g.box(x - 0.025, y + 0.68, z - 0.025, x + 0.025, y + 0.9, z + 0.025, gold);
  g.box(x - 0.08, y + 0.77, z - 0.025, x + 0.08, y + 0.82, z + 0.025, gold);
}
