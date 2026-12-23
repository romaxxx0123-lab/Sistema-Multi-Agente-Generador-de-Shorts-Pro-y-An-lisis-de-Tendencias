/**
 * Pruebas de la VIDA EN CUBIERTA (src/render/ship/deckLife.ts y su conexión en ShipView): las
 * gaviotas posadas se espantan con el jugador cerca o con un chapoteo y vuelven a posarse en otro
 * sitio libre; ningún detalle levanta más de 5 cm en una celda transitable (salvo lo colgado alto
 * y pegado a una pared); todo se recoloca al ampliar el casco; y `dispose` lo libera. Como el
 * resto de pruebas del render: geometría en Node, sin WebGL.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ShipView } from '../src/render/ShipView';
import { DeckLifeView, FLAT_MAX, GULL_COUNT, HEAD_CLEAR, SCARE_RADIUS, WALL_PROTRUDE_MAX, deckLevel } from '../src/render/ship/deckLife';
import { buildHull } from '../src/render/ship/hull';
import { CELL, HULL_EXPANSION_CELLS, WALL_T } from '../src/sim/constants';
import { createNewGame } from '../src/sim/newGame';
import { computeLayout, getCell, pointToCell, type ShipLayout } from '../src/sim/ship';

const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
camera.position.set(0, 5, 0);
const OPTS = { hideAboveLevel: null, cutaway: false, highlight: null };

function setup(seed = 1): { layout: ShipLayout; view: DeckLifeView } {
  const state = createNewGame(seed);
  const layout = computeLayout(state.ship);
  const h = buildHull({ length: layout.length, width: layout.width });
  const view = new DeckLifeView();
  view.build(layout, { mastTop: h.anchors.mastTop });
  return { layout, view };
}

/** Distancia en planta de (x, z) a la pared (tabique) más cercana del nivel. */
function wallDist(layout: ShipLayout, level: number, x: number, z: number): number {
  let best = Infinity;
  for (const w of layout.walls) {
    if (w.level !== level || w.kind !== 'wall') continue;
    const len = Math.hypot(w.x1 - w.x0, w.z1 - w.z0) || 1;
    const ux = (w.x1 - w.x0) / len;
    const uz = (w.z1 - w.z0) / len;
    const t = THREE.MathUtils.clamp((x - w.x0) * ux + (z - w.z0) * uz, 0, len);
    best = Math.min(best, Math.hypot(x - (w.x0 + ux * t), z - (w.z0 + uz * t)));
  }
  return best;
}

/** ¿Estorba un punto (x, y, z) del nivel `level` (suelo en `floor`)? */
function blocks(layout: ShipLayout, level: number, floor: number, x: number, y: number, z: number): boolean {
  const c = pointToCell(x, z, layout.width);
  const cell = getCell(layout, level, c.x, c.z);
  if (!cell?.walkable) return false;
  const h = y - floor;
  if (h <= FLAT_MAX + 1e-4) return false;
  // colgado alto y pegado a una pared: por encima de la cabeza y dentro de lo que sobresale
  if (h >= HEAD_CLEAR - 0.1 && wallDist(layout, level, x, z) <= WALL_T / 2 + WALL_PROTRUDE_MAX + 0.02) return false;
  return true;
}

describe('vida en cubierta: gaviotas', () => {
  it('hay entre 3 y 5 gaviotas posadas, en perchas de borda, cofa y techo', () => {
    const { view } = setup();
    view.update(0.1, null);
    const states = view.gullStates();
    expect(states.length).toBeGreaterThanOrEqual(3);
    expect(states.length).toBeLessThanOrEqual(5);
    expect(states.length).toBeLessThanOrEqual(GULL_COUNT);
    expect(states.every((s) => s === 'posada')).toBe(true);
    const kinds = new Set(view.plan.perches.map((p) => p.kind));
    expect(kinds.has('borda')).toBe(true);
    expect(kinds.has('cofa')).toBe(true);
    // perchas distintas
    const perches = view.gullPerches();
    expect(new Set(perches).size).toBe(perches.length);
    for (const p of view.plan.perches) expect(Number.isFinite(p.pos.x + p.pos.y + p.pos.z + p.yaw)).toBe(true);
  });

  it('se espantan con el jugador cerca y vuelven a posarse en otro sitio libre, lejos de él', () => {
    const { view } = setup();
    view.update(0.1, null);
    const perches = view.gullPerches();
    const first = perches[0]!;
    const at = view.plan.perches[first]!.pos;
    const player = { x: at.x + 1.5, y: at.y - 0.5, z: at.z };
    view.update(0.05, player);
    expect(view.gullStates()[0]).toBe('huye');
    // un rato después vuelve (el jugador se queda ahí)
    for (let i = 0; i < 400; i++) view.update(0.1, player);
    const states = view.gullStates();
    expect(states.every((s) => s === 'posada')).toBe(true);
    const now = view.gullPerches();
    expect(now[0]).not.toBe(first);
    expect(new Set(now).size).toBe(now.length);
    const pv = new THREE.Vector3(player.x, player.y, player.z);
    for (const k of now) expect(view.plan.perches[k]!.pos.distanceTo(pv)).toBeGreaterThan(SCARE_RADIUS);
  });

  it('un chapoteo cerca las espanta; uno lejos, no', () => {
    const { view } = setup();
    view.update(0.1, null);
    const at = view.plan.perches[view.gullPerches()[0]!]!.pos;
    expect(view.scare(at.x + 200, at.y, at.z)).toBe(0);
    expect(view.gullStates().every((s) => s === 'posada')).toBe(true);
    expect(view.scare(at.x, at.y - 2, at.z + 3)).toBeGreaterThanOrEqual(1);
    expect(view.gullStates()[0]).toBe('huye');
    // vuela con matrices finitas
    for (let i = 0; i < 10; i++) view.update(0.1, null);
    const m = new THREE.Matrix4();
    const mesh = view.gullGroup.children.find((o) => o.name === 'gaviota-volando') as THREE.InstancedMesh;
    mesh.getMatrixAt(0, m);
    expect(m.elements.every((v) => Number.isFinite(v))).toBe(true);
    expect(new THREE.Vector3().setFromMatrixScale(m).x).toBeGreaterThan(0.1);
  });
});

describe('vida en cubierta: detalles que no estorban', () => {
  it('hay rollos de cuerda, redes, macetas, salvavidas y cubo', () => {
    const { view } = setup();
    const kinds = new Set(view.plan.details.map((d) => d.kind));
    for (const k of ['cuerda', 'red', 'salvavidas', 'cubo'] as const) expect(kinds.has(k)).toBe(true);
    expect(kinds.has('maceta') || kinds.has('cajita')).toBe(true);
  });

  it('ningún detalle levanta más de 5 cm en una celda transitable (plan y vértices)', () => {
    for (const seed of [1, 4, 9]) {
      const { layout, view } = setup(seed);
      for (const d of view.plan.details) {
        for (let i = 0; i <= 4; i++)
          for (let j = 0; j <= 4; j++) {
            const x = d.box.min.x + ((d.box.max.x - d.box.min.x) * i) / 4;
            const z = d.box.min.z + ((d.box.max.z - d.box.min.z) * j) / 4;
            expect(blocks(layout, d.level, d.floorY, x, d.box.max.y, z) && blocks(layout, d.level, d.floorY, x, d.box.min.y + FLAT_MAX + 0.01, z), `${d.kind} en (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(false);
          }
      }
      // la geometría construida, vértice a vértice, en la cubierta
      const dl = deckLevel(layout);
      const floor = dl * 3.2;
      const g = view.groups.get(dl)!;
      let n = 0;
      g.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh || o.name === 'contorno-cubierta') return;
        const pos = o.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          n++;
          const bad = blocks(layout, dl, floor, pos.getX(i), pos.getY(i), pos.getZ(i));
          if (bad) expect.fail(`${o.name}: vértice (${pos.getX(i).toFixed(2)}, ${pos.getY(i).toFixed(2)}, ${pos.getZ(i).toFixed(2)}) estorba`);
        }
      });
      expect(n).toBeGreaterThan(100);
    }
  });

  it('los rollos de cuerda son planos y las redes no suben por encima de la regala', () => {
    const { view } = setup();
    for (const d of view.plan.details) {
      if (d.kind === 'cuerda') expect(d.box.max.y - d.floorY).toBeLessThanOrEqual(FLAT_MAX);
      if (d.kind === 'red') expect(d.box.max.y - d.floorY).toBeLessThan(0.7);
    }
  });
});

describe('vida en cubierta en ShipView', () => {
  it('se recoloca al ampliar el casco y dispose lo libera todo', () => {
    const root = new THREE.Group();
    const view = new ShipView(root);
    view.rebuildBudgetMs = Infinity;
    const state = createNewGame(1);
    view.sync(state, computeLayout(state.ship), OPTS, 0.016, camera);
    view.sync(state, computeLayout(state.ship), OPTS, 0.016, camera);
    const life = view.deckLife;
    expect(life.builds).toBeGreaterThanOrEqual(1);
    const cofa = life.plan.perches.find((p) => p.kind === 'cofa')!.pos.clone();
    const builds = life.builds;
    expect(life.gullGroup.parent).not.toBeNull();
    state.ship.length += HULL_EXPANSION_CELLS;
    state.ship.revision++;
    view.sync(state, computeLayout(state.ship), OPTS, 0.016, camera);
    view.sync(state, computeLayout(state.ship), OPTS, 0.016, camera);
    expect(life.builds).toBeGreaterThan(builds);
    const cofa2 = life.plan.perches.find((p) => p.kind === 'cofa')!.pos;
    expect(cofa2.x - cofa.x).toBeCloseTo(HULL_EXPANSION_CELLS * CELL, 1);
    // los grupos cuelgan del barco
    for (const g of life.groups.values()) expect(g.parent).not.toBeNull();

    // dispose: cada geometría y material propio avisa
    const disposed = new Set<unknown>();
    const watch: { dispose: () => void; addEventListener: (t: 'dispose', f: () => void) => void }[] = [];
    const add = (o: THREE.Object3D): void => {
      o.traverse((c) => {
        if (!(c instanceof THREE.Mesh)) return;
        if (c.name === 'contorno-cubierta' && !(c instanceof THREE.InstancedMesh)) return; // comparte geometría; material de contorno compartido
        watch.push(c.geometry);
        for (const m of Array.isArray(c.material) ? c.material : [c.material]) watch.push(m);
      });
    };
    for (const g of life.groups.values()) add(g);
    add(life.gullGroup);
    expect(watch.length).toBeGreaterThan(4);
    for (const w of watch) w.addEventListener('dispose', () => disposed.add(w));
    view.dispose();
    for (const w of watch) expect(disposed.has(w)).toBe(true);
    expect(life.groups.size).toBe(0);
    expect(life.gullGroup.parent).toBeNull();
  });
});
