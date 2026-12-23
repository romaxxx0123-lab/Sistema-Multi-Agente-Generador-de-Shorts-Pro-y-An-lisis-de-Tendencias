/**
 * Pruebas de los ADORNOS DE RANGO del barco (src/render/ship/rankDecor.ts y su conexión en
 * ShipView): cada adorno se construye sin NaN, el render los registra en `SHIP_DECOR_DRAWN`, son
 * los mismos que `sim.rank().decor`, repetir no duplica, al cargar una partida de rango menor se
 * quitan, al subir de rango el nuevo aparece con rebote y confeti, se recolocan con la eslora y
 * `dispose` lo libera todo. Como el resto de pruebas del render: geometría en Node, sin WebGL.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { RANKS, SHIP_DECOR_DRAWN } from '../src/data/ranks';
import { ShipView } from '../src/render/ShipView';
import { buildHull } from '../src/render/ship/hull';
import { Particles } from '../src/render/ship/particles';
import { DECOR_POP_TIME, RANK_DECOR_IDS, RankDecorView, bowHullPoint, catenaryPoint, decorForRank, popScale, type RankDecorFrame } from '../src/render/ship/rankDecor';
import { createGlowShared } from '../src/render/world/glow';
import { HULL_EXPANSION_CELLS } from '../src/sim/constants';
import { createNewGame } from '../src/sim/newGame';
import { createProgress, rankStatus } from '../src/sim/progress';
import { computeLayout } from '../src/sim/ship';
import { Simulation } from '../src/sim/Simulation';
import type { GameState } from '../src/sim/types';

const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
camera.position.set(0, 5, 0);
const OPTS = { hideAboveLevel: null, cutaway: false, highlight: null };
const WIND = new THREE.Vector3(-4, 0, 1.5);

function frameOf(state: GameState): RankDecorFrame {
  const layout = computeLayout(state.ship);
  const h = buildHull({ length: layout.length, width: layout.width });
  return { length: layout.length, width: layout.width, mastTop: h.anchors.mastTop, bowTip: h.anchors.bowTip };
}

function meshesOf(o: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => {
    if (c instanceof THREE.Mesh) out.push(c);
  });
  return out;
}

function finiteGeo(g: THREE.BufferGeometry): boolean {
  const a = g.getAttribute('position').array as ArrayLike<number>;
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i]!)) return false;
  return a.length > 0;
}

/** Caja del adorno en coordenadas del barco (el grupo cuelga de él sin transformar). */
function boxOf(o: THREE.Object3D): THREE.Box3 {
  o.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(o);
}

function newShip(rank: number, seed = 3): { view: ShipView; root: THREE.Group; state: GameState } {
  const root = new THREE.Group();
  const view = new ShipView(root);
  view.rebuildBudgetMs = Infinity;
  const state = createNewGame(seed);
  state.progress = createProgress(state);
  state.progress.rank = rank;
  return { view, root, state };
}

function frames(view: ShipView, state: GameState, n: number, dt = 1 / 30): void {
  const layout = computeLayout(state.ship);
  for (let i = 0; i < n; i++) view.sync(state, layout, OPTS, dt, camera);
}

describe('adornos de rango: registro y datos', () => {
  it('el render registra los cinco adornos en SHIP_DECOR_DRAWN (y la interfaz los anuncia)', () => {
    for (const id of ['banderines', 'farolillos', 'gallardete', 'escudo', 'corona']) expect(SHIP_DECOR_DRAWN.has(id)).toBe(true);
    // cada adorno prometido por un rango se sabe dibujar
    for (const r of RANKS) if (r.reward.decor) expect(RANK_DECOR_IDS as readonly string[]).toContain(r.reward.decor);
    const sim = new Simulation(createNewGame(3));
    sim.state.progress = createProgress(sim.state);
    sim.state.progress.rank = 0;
    expect(rankStatus(sim).next!.decorLabel).toBe('Banderines');
  });

  it('los adornos de cada rango son los mismos que sim.rank().decor', () => {
    const sim = new Simulation(createNewGame(3));
    sim.state.progress = createProgress(sim.state);
    for (let r = 0; r < RANKS.length; r++) {
      sim.state.progress.rank = r;
      expect(decorForRank(r)).toEqual(sim.rank().decor);
    }
    expect(decorForRank(0)).toEqual([]);
    expect(decorForRank(99)).toEqual([...RANK_DECOR_IDS]);
  });

  it('catenaria: pasa por los extremos y cuelga en el centro; rebote de 0 a 1', () => {
    const a = new THREE.Vector3(0, 10, 0);
    const b = new THREE.Vector3(6, 4, 0);
    expect(catenaryPoint(a, b, 0.8, 0).distanceTo(a)).toBeLessThan(1e-9);
    expect(catenaryPoint(a, b, 0.8, 1).distanceTo(b)).toBeLessThan(1e-9);
    expect(catenaryPoint(a, b, 0.8, 0.5).y).toBeCloseTo(7 - 0.8, 6);
    expect(popScale(0)).toBeLessThan(0.01);
    expect(popScale(DECOR_POP_TIME)).toBe(1);
    let max = 0;
    for (let t = 0; t < DECOR_POP_TIME; t += 0.01) max = Math.max(max, popScale(t));
    expect(max).toBeGreaterThan(1.08); // sobrepasa: rebote
    expect(max).toBeLessThan(1.4);
  });
});

describe('adornos de rango: construcción', () => {
  it('cada adorno se construye solo, con geometría finita y en su sitio (palo o proa)', () => {
    const state = createNewGame(3);
    const f = frameOf(state);
    for (const id of RANK_DECOR_IDS) {
      const v = new RankDecorView(createGlowShared());
      v.setFrame(f);
      v.set([id], false);
      expect(v.ids()).toEqual([id]);
      const o = v.object(id)!;
      expect(o).toBeTruthy();
      const ms = meshesOf(o);
      expect(ms.length).toBeGreaterThan(0);
      for (const m of ms) expect(finiteGeo(m.geometry)).toBe(true);
      const box = boxOf(o);
      const size = box.getSize(new THREE.Vector3());
      // nada diminuto: todos miden más de medio metro en algún eje
      expect(Math.max(size.x, size.y, size.z)).toBeGreaterThan(0.5);
      if (id === 'corona' || id === 'gallardete') expect(box.max.y).toBeGreaterThan(f.mastTop.y + 0.5);
      if (id === 'banderines') {
        // del palo a la roda
        expect(box.min.x).toBeLessThan(f.mastTop.x + 0.5);
        expect(box.max.x).toBeGreaterThan(f.bowTip.x - 0.5);
      }
      if (id === 'farolillos') {
        // de la cofa a la regala de las dos bandas, por delante del palo
        expect(box.max.y).toBeGreaterThan(f.mastTop.y - 3.5);
        expect(box.min.z).toBeLessThan(-3);
        expect(box.max.z).toBeGreaterThan(3);
        expect(box.max.x).toBeGreaterThan(f.mastTop.x + 0.8);
      }
      if (id === 'escudo') {
        // uno por amura, en el costado de proa
        expect(box.min.z).toBeLessThan(-2);
        expect(box.max.z).toBeGreaterThan(2);
        expect(box.min.x).toBeGreaterThan(f.mastTop.x - 1.5);
      }
      v.dispose();
    }
  });

  it('los farolillos brillan de noche (emisivo y halos) y no de día', () => {
    const v = new RankDecorView(createGlowShared());
    v.setFrame(frameOf(createNewGame(3)));
    v.set(['farolillos'], false);
    const glows: THREE.Points[] = [];
    v.group.traverse((o) => {
      if (o instanceof THREE.Points) glows.push(o);
    });
    expect(glows.length).toBeGreaterThan(0);
    const paper = meshesOf(v.group).find((m) => m.name === 'farolillos')!.material as THREE.MeshLambertMaterial;
    v.update(1 / 30, 0, WIND);
    expect(glows.every((g) => !g.visible)).toBe(true);
    const day = paper.emissiveIntensity;
    v.update(1 / 30, 1, WIND);
    expect(glows.every((g) => g.visible)).toBe(true);
    expect(paper.emissiveIntensity).toBeGreaterThan(day + 0.5);
    v.dispose();
  });

  it('las guirnaldas y el gallardete se mueven con el viento y el tiempo (sin NaN)', () => {
    const v = new RankDecorView(createGlowShared());
    v.setFrame(frameOf(createNewGame(3)));
    v.set(['banderines', 'gallardete'], false);
    const cloth = meshesOf(v.object('banderines')!).find((m) => m.name === 'banderines')!;
    const flag = meshesOf(v.object('gallardete')!).find((m) => m.name === 'gallardete')!;
    v.update(0.05, 0, WIND);
    const before = Float32Array.from(cloth.geometry.getAttribute('position').array as Float32Array);
    const flagBefore = Float32Array.from(flag.geometry.getAttribute('position').array as Float32Array);
    for (let i = 0; i < 10; i++) v.update(0.05, 0, WIND);
    const after = cloth.geometry.getAttribute('position').array as Float32Array;
    let moved = 0;
    for (let i = 0; i < after.length; i++) moved = Math.max(moved, Math.abs(after[i]! - before[i]!));
    expect(moved).toBeGreaterThan(0.005);
    expect(finiteGeo(cloth.geometry)).toBe(true);
    const fa = flag.geometry.getAttribute('position').array as Float32Array;
    let fm = 0;
    for (let i = 0; i < fa.length; i++) fm = Math.max(fm, Math.abs(fa[i]! - flagBefore[i]!));
    expect(fm).toBeGreaterThan(0.005);
    // la guirnalda entera se balancea alrededor de su cuerda
    const pivot = v.object('banderines')!.children[0]!;
    expect(pivot.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.001);
    v.dispose();
  });

  it('idempotente: repetir el mismo rango no duplica nada ni reconstruye', () => {
    const v = new RankDecorView(createGlowShared());
    const f = frameOf(createNewGame(3));
    v.setFrame(f);
    v.set(decorForRank(5), false);
    const objs = RANK_DECOR_IDS.map((id) => v.object(id));
    const n = meshesOf(v.group).length;
    v.set(decorForRank(5), true);
    v.setFrame(f);
    v.set([...decorForRank(5), 'banderines', 'desconocido'], false);
    expect(meshesOf(v.group).length).toBe(n);
    expect(v.group.children.length).toBe(5);
    expect(RANK_DECOR_IDS.map((id) => v.object(id))).toEqual(objs);
    // nada aparece con rebote: ya estaban
    for (const id of RANK_DECOR_IDS) expect(v.popping(id)).toBe(false);
    v.dispose();
  });

  it('la corona va sobre el mastelero del gallardete (y lo pone ella si va sola)', () => {
    const f = frameOf(createNewGame(3));
    const solo = new RankDecorView(createGlowShared());
    solo.setFrame(f);
    solo.set(['corona'], false);
    const both = new RankDecorView(createGlowShared());
    both.setFrame(f);
    both.set(['gallardete', 'corona'], false);
    const a = boxOf(solo.object('corona')!);
    const b = boxOf(both.object('corona')!);
    expect(Math.abs(a.max.y - b.max.y)).toBeLessThan(0.05);
    // con gallardete, el mastelero es suyo: la corona tiene menos piezas
    const triangles = (o: THREE.Object3D): number => meshesOf(o).filter((m) => m.name !== 'contorno-muebles').reduce((s, m) => s + m.geometry.getAttribute('position').count / 3, 0);
    expect(triangles(both.object('corona')!)).toBeLessThan(triangles(solo.object('corona')!));
    solo.dispose();
    both.dispose();
  });

  it('dispose libera geometrías y materiales y saca el grupo de la escena', () => {
    const parent = new THREE.Group();
    const v = new RankDecorView(createGlowShared());
    parent.add(v.group);
    v.setFrame(frameOf(createNewGame(3)));
    v.set(decorForRank(5), false);
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    v.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        geos.add(o.geometry);
        if (o.name !== 'contorno-muebles') mats.add(o.material as THREE.Material);
      }
    });
    let gone = 0;
    for (const g of geos) g.addEventListener('dispose', () => gone++);
    let matsGone = 0;
    for (const m of mats) m.addEventListener('dispose', () => matsGone++);
    v.dispose();
    expect(gone).toBe(geos.size);
    expect(matsGone).toBe(mats.size);
    expect(v.group.parent).toBeNull();
    expect(v.ids()).toEqual([]);
  });
});

describe('adornos de rango en ShipView', () => {
  it('al crear la vista dibuja los adornos del rango de la partida (sin animación)', () => {
    const { view, root, state } = newShip(5);
    frames(view, state, 1);
    expect(view.rankDecor.ids()).toEqual([...RANK_DECOR_IDS]);
    expect(root.getObjectByName('adornos-rango')).toBeTruthy();
    for (const id of RANK_DECOR_IDS) expect(view.rankDecor.popping(id)).toBe(false);
    // cuelgan del nivel de cubierta (se ocultan con él)
    expect(view.rankDecor.group.parent?.name).toBe('nivel-1');
    view.dispose();
  });

  it('idempotente: muchos frames con el mismo rango no duplican', () => {
    const { view, state } = newShip(3);
    frames(view, state, 1);
    const n = meshesOf(view.rankDecor.group).length;
    frames(view, state, 20);
    expect(meshesOf(view.rankDecor.group).length).toBe(n);
    expect(view.rankDecor.ids()).toEqual(['banderines', 'farolillos', 'gallardete']);
    view.dispose();
  });

  it('al subir de rango, el adorno nuevo aparece con rebote y confeti', () => {
    const { view, state } = newShip(1);
    frames(view, state, 2);
    expect(view.rankDecor.ids()).toEqual(['banderines']);
    state.progress!.rank = 2;
    view.onProgress({ kind: 'rango', rank: 2, reward: [], decor: 'farolillos' });
    frames(view, state, 1);
    expect(view.rankDecor.ids()).toEqual(['banderines', 'farolillos']);
    expect(view.rankDecor.popping('farolillos')).toBe(true);
    expect(view.rankDecor.popping('banderines')).toBe(false);
    expect(view.rankDecor.confetti).toBeGreaterThan(0);
    const pivot = view.rankDecor.object('farolillos')!.children[0]!;
    expect(pivot.scale.x).toBeLessThan(1);
    frames(view, state, Math.ceil((DECOR_POP_TIME + 0.2) * 30));
    expect(view.rankDecor.popping('farolillos')).toBe(false);
    expect(pivot.scale.x).toBe(1);
    // el evento repetido (o de depuración) vuelve a celebrar el adorno ya puesto, sin duplicarlo
    const n = meshesOf(view.rankDecor.group).length;
    view.onProgress({ kind: 'rango', rank: 2, reward: [], decor: 'farolillos' });
    frames(view, state, 1);
    expect(view.rankDecor.popping('farolillos')).toBe(true);
    expect(meshesOf(view.rankDecor.group).length).toBe(n);
    view.dispose();
  });

  it('al cargar una partida de rango menor desaparecen los que sobran (sin celebrar nada)', () => {
    const { view, state } = newShip(5);
    frames(view, state, 2);
    expect(view.rankDecor.ids().length).toBe(5);
    const corona = view.rankDecor.object('corona')!;
    const coronaGeos = meshesOf(corona).map((m) => m.geometry);
    let freed = 0;
    for (const g of new Set(coronaGeos)) g.addEventListener('dispose', () => freed++);
    // otra partida con rango 2
    const other = createNewGame(5);
    other.progress = createProgress(other);
    other.progress.rank = 2;
    view.reset();
    frames(view, other, 2);
    expect(view.rankDecor.ids()).toEqual(['banderines', 'farolillos']);
    expect(corona.parent).toBeNull();
    expect(freed).toBeGreaterThan(0);
    for (const id of view.rankDecor.ids()) expect(view.rankDecor.popping(id)).toBe(false);
    // y una partida nueva (rango 0): ninguno
    const fresh = createNewGame(7);
    fresh.progress = createProgress(fresh);
    fresh.progress.rank = 0;
    view.reset();
    frames(view, fresh, 1);
    expect(view.rankDecor.ids()).toEqual([]);
    expect(meshesOf(view.rankDecor.group).length).toBe(0);
    // al volver a una de rango alto se ponen sin animación
    view.reset();
    frames(view, state, 1);
    expect(view.rankDecor.ids().length).toBe(5);
    expect(view.rankDecor.popping('corona')).toBe(false);
    view.dispose();
  });

  it('se recolocan con la ampliación del casco (siguen en el palo y la proa)', () => {
    const { view, state } = newShip(5);
    frames(view, state, 1);
    const before = boxOf(view.rankDecor.object('escudo')!).getCenter(new THREE.Vector3());
    const crownBefore = boxOf(view.rankDecor.object('corona')!).getCenter(new THREE.Vector3());
    state.ship.length += HULL_EXPANSION_CELLS;
    state.ship.revision++;
    frames(view, state, 1);
    const after = boxOf(view.rankDecor.object('escudo')!).getCenter(new THREE.Vector3());
    const crownAfter = boxOf(view.rankDecor.object('corona')!).getCenter(new THREE.Vector3());
    expect(after.x - before.x).toBeGreaterThan(HULL_EXPANSION_CELLS * 3);
    expect(crownAfter.x - crownBefore.x).toBeGreaterThan(HULL_EXPANSION_CELLS * 3);
    expect(view.rankDecor.ids().length).toBe(5);
    expect(view.rankDecor.popping('escudo')).toBe(false);
    // el escudo sigue pegado al costado de proa
    const layout = computeLayout(state.ship);
    const hullAt = bowHullPoint({ length: layout.length, width: layout.width }, 0.36, after.y, 1);
    expect(Math.abs(Math.abs(boxOf(view.rankDecor.object('escudo')!).max.z) - Math.abs(hullAt.z))).toBeLessThan(1.2);
    view.dispose();
  });

  it('el confeti sale en las partículas del barco', () => {
    const p = new Particles(new THREE.Group());
    for (let i = 0; i < 30; i++) p.emitConfetti(0, 10, 0, 1, new THREE.Color('#ff0000'), 3.2);
    p.update(0.1, new THREE.Vector3(), 3);
    expect(p.sparkMesh.count).toBe(30);
    for (let i = 0; i < 60; i++) p.update(0.1, new THREE.Vector3(), 3);
    expect(p.sparkMesh.count).toBe(0);
    p.dispose();
  });

  it('dispose de ShipView libera los adornos', () => {
    const { view, state } = newShip(5);
    frames(view, state, 1);
    const g = meshesOf(view.rankDecor.group)[0]!.geometry;
    let freed = false;
    g.addEventListener('dispose', () => (freed = true));
    view.dispose();
    expect(freed).toBe(true);
    expect(view.rankDecor.ids()).toEqual([]);
  });
});
