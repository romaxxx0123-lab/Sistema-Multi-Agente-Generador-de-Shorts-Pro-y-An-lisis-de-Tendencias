/**
 * Ronda 9 · «a veces la zona que te dice de usar el gancho está dentro del barco».
 *
 * - No se apunta a restos del otro costado a través del barco (ni diana ni aro): por tu costado, por
 *   delante de la proa y por detrás de la popa, sí; cerca de crujía, los dos costados.
 * - La diana nunca cae dentro de la huella del casco.
 * - La diana y el aro del resto apuntado no se dibujan si el casco los tapa enteros; si asoman a
 *   medias, los tapan la regala y el casco (prueba de profundidad), pero no las olas.
 * - La guía de «Rescata restos» señala un resto de tu costado; si el más cercano está al otro lado,
 *   lleva a la borda de ese costado.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { guideTarget, railSpot } from '../src/game/guide';
import { Interaction } from '../src/game/Interaction';
import { lookDir, yawPitchTo } from '../src/game/tools/aim';
import { ToolEffects } from '../src/game/tools/effects';
import { BULWARK_TOP, CENTER_BAND, deckHalfWidth, hookLineClear, hullHides, insideHullPlan, MARKER_HULL_GAP, outOfHull, visibleFraction } from '../src/game/tools/hullView';
import { scanDebris, type DebrisTarget } from '../src/game/tools/targets';
import { DebrisView } from '../src/render/DebrisView';
import { OVER_WAVES } from '../src/render/overWaves';
import { deckHalfWidthAt, insideHull } from '../src/render/ship/hull';
import { HOOK_RANGE, LEVEL_H } from '../src/sim/constants';
import { hullBounds, spawnDebris } from '../src/sim/debris';
import { createNewGame } from '../src/sim/newGame';
import { EYE_HEIGHT } from '../src/sim/physics';
import { Simulation } from '../src/sim/Simulation';
import { getCell, pointToCell } from '../src/sim/ship';
import type { Debris } from '../src/sim/types';

const newSim = (): Simulation => {
  const sim = new Simulation(createNewGame(1));
  sim.state.debris = [];
  return sim;
};

describe('huella del casco en planta', () => {
  it('es la de render/ship/hull.ts a la altura de cubierta (cuerpo recto y proa en cuña)', () => {
    const sim = newSim();
    const b = hullBounds(sim);
    const { length, width } = sim.state.ship;
    for (const x of [-20, -10, 0, 10, 19.9, 21, 23, 25, 27]) {
      // La regala (roda lanzada) llega un pelín más allá que la cubierta: nunca más estrecha.
      expect(deckHalfWidth(b, x)).toBeGreaterThanOrEqual(deckHalfWidthAt(x, length, width) - 0.02);
      expect(deckHalfWidth(b, x)).toBeLessThan(deckHalfWidthAt(x, length, width) + 0.6);
    }
    for (const [x, z] of [
      [0, 8],
      [0, -8.2],
      [24, 3],
      [-20.1, 5],
    ] as const)
      expect(insideHullPlan(b, x, z), `${x},${z}`).toBe(insideHull(x, z, length, width) || Math.abs(z) < deckHalfWidth(b, x));
    expect(insideHullPlan(b, 0, 9)).toBe(false);
    expect(insideHullPlan(b, 30, 0)).toBe(false);
    expect(insideHullPlan(b, -21, 0)).toBe(false);
  });
});

describe('el gancho no apunta a través del barco', () => {
  const sim = newSim();
  const b = hullBounds(sim);
  const rail = { x: 4, z: -7 };

  it('por tu costado sí; al otro costado, por encima de la cubierta, no', () => {
    expect(hookLineClear(b, rail, { x: 8, z: -16 })).toBe(true);
    expect(hookLineClear(b, rail, { x: 4, z: 14 })).toBe(false);
    expect(hookLineClear(b, rail, { x: 14, z: 12 })).toBe(false);
    // Desde la borda de estribor, lo mismo al revés.
    expect(hookLineClear(b, { x: 4, z: 7 }, { x: 4, z: 14 })).toBe(true);
    expect(hookLineClear(b, { x: 4, z: 7 }, { x: 4, z: -14 })).toBe(false);
  });

  it('por delante de la proa y por detrás de la popa, sí; en diagonal cruzando la popa, no', () => {
    expect(hookLineClear(b, { x: 16, z: -6 }, { x: 34, z: 0 })).toBe(true);
    expect(hookLineClear(b, { x: 16, z: 6 }, { x: 33, z: 3 })).toBe(true);
    expect(hookLineClear(b, { x: -16, z: 6 }, { x: -30, z: -5 })).toBe(true);
    expect(hookLineClear(b, { x: -15, z: 6 }, { x: -21, z: -12 })).toBe(false);
  });

  it('en el centro de la cubierta valen los dos costados (sin parpadeo al cruzar crujía)', () => {
    for (const z of [-CENTER_BAND + 0.1, 0, CENTER_BAND - 0.1]) {
      expect(hookLineClear(b, { x: 0, z }, { x: 0, z: 15 }), `z=${z}`).toBe(true);
      expect(hookLineClear(b, { x: 0, z }, { x: 0, z: -15 }), `z=${z}`).toBe(true);
      expect(hookLineClear(b, { x: 0, z }, { x: 14, z: 13 }), `z=${z}`).toBe(true);
    }
    expect(hookLineClear(b, { x: 0, z: 3.5 }, { x: 0, z: -15 })).toBe(false);
  });

  it('un resto dentro de la huella del casco nunca es objetivo', () => {
    expect(hookLineClear(b, rail, { x: 4, z: -5 })).toBe(false);
    expect(hookLineClear(b, rail, { x: 22, z: 2 })).toBe(false);
  });

  it('scanDebris ignora los del otro costado aunque estén bajo la mira y a tiro', () => {
    const s = newSim();
    const feet = { x: 4, y: LEVEL_H, z: -7 };
    const eye = { x: feet.x, y: feet.y + EYE_HEIGHT, z: feet.z };
    const across = spawnDebris(s, 'caja', { x: 4, z: 12 });
    const mine = spawnDebris(s, 'barril', { x: 2, z: -16 });
    const look = (d: Debris) => {
      const yp = yawPitchTo(eye, { x: d.pos.x, y: 1.2, z: d.pos.z });
      return lookDir(yp.yaw, yp.pitch);
    };
    expect(Math.hypot(across.pos.x - feet.x, across.pos.z - feet.z)).toBeLessThan(HOOK_RANGE);
    // Sin el casco (antes), el del otro costado salía como objetivo.
    expect(scanDebris(s.state.debris, eye, look(across), feet, () => 1, () => 0.6, HOOK_RANGE + 10)?.debris.id).toBe(across.id);
    expect(scanDebris(s.state.debris, eye, look(across), feet, () => 1, () => 0.6, HOOK_RANGE + 10, hullBounds(s))).toBeNull();
    expect(scanDebris(s.state.debris, eye, look(mine), feet, () => 1, () => 0.6, HOOK_RANGE + 10, hullBounds(s))?.debris.id).toBe(mine.id);
    // Desde el centro de la cubierta, los dos.
    const c = { x: 4, y: LEVEL_H, z: 0 };
    const ce = { x: 4, y: LEVEL_H + EYE_HEIGHT, z: 0 };
    const yp = yawPitchTo(ce, { x: across.pos.x, y: 1.2, z: across.pos.z });
    expect(scanDebris(s.state.debris, ce, lookDir(yp.yaw, yp.pitch), c, () => 1, () => 0.6, HOOK_RANGE + 10, hullBounds(s))?.debris.id).toBe(across.id);
  });
});

describe('la diana nunca cae dentro del barco', () => {
  const sim = newSim();
  const b = hullBounds(sim);

  it('outOfHull saca el punto hacia el resto, a MARKER_HULL_GAP del forro', () => {
    const q = outOfHull(b, { x: 4, z: -7.5 }, { x: 4, z: -12 });
    expect(insideHullPlan(b, q.x, q.z, MARKER_HULL_GAP - 0.01)).toBe(false);
    expect(Math.abs(q.z)).toBeLessThan(b.halfW + 0.3 + MARKER_HULL_GAP + 0.2);
    // Fuera ya, no se toca.
    expect(outOfHull(b, { x: 4, z: -13 }, { x: 4, z: -15 })).toEqual({ x: 4, z: -13 });
    // Sin resto útil, de lado.
    const s = outOfHull(b, { x: 0, z: 3 }, null);
    expect(insideHullPlan(b, s.x, s.z, MARKER_HULL_GAP - 0.01)).toBe(false);
  });

  it('Interaction.hookAim con la mira corta (el rayo entra en el costado) deja la diana fuera del casco', () => {
    const s = newSim();
    // Tablones pegados al costado (a 1,3 m del forro, lo más cerca que flotan).
    const d = spawnDebris(s, 'tablones', { x: 4, z: -9.6 });
    d.vel.x = 0;
    d.vel.z = 0;
    // Cámara en la borda mirando hacia abajo, al pie del costado (corto): el punto del rayo más
    // cercano al resto queda bajo la cubierta.
    const o = new THREE.Vector3(4, LEVEL_H + EYE_HEIGHT, -6.5);
    const dir = new THREE.Vector3(0, -3.3, -1.1).normalize();
    const fake = { ctx: { sim: s }, cameraRay: () => ({ o, d: dir }), waterHeight: () => 1 };
    const target: DebrisTarget = { debris: d, dist: Math.hypot(d.pos.x - 4, d.pos.z + 6.8), point: { x: d.pos.x, y: 1.25, z: d.pos.z } };
    // El rayo pasa dentro de la tolerancia de scanDebris (sería su objetivo) y entra en el casco.
    const v = { x: target.point.x - o.x, y: target.point.y - o.y, z: target.point.z - o.z };
    const along = v.x * dir.x + v.y * dir.y + v.z * dir.z;
    const perp = Math.hypot(v.x - dir.x * along, v.y - dir.y * along, v.z - dir.z * along);
    expect(perp).toBeLessThan(1.3 + 0.7 + along * 0.035);
    expect(insideHullPlan(b, o.x + dir.x * along, o.z + dir.z * along)).toBe(true);
    const a = Interaction.prototype.hookAim.call(fake as never, target)!;
    expect(a).not.toBeNull();
    expect(insideHullPlan(b, a.at.x, a.at.z, MARKER_HULL_GAP - 0.01)).toBe(false);
    // Todo el aro (radio ~a.radius) queda fuera de la huella, y el resto sigue dentro de la diana (verde).
    expect(insideHullPlan(b, a.at.x, a.at.z, a.radius)).toBe(false);
    expect(Math.hypot(a.at.x - d.pos.x, a.at.z - d.pos.z)).toBeLessThan(a.radius);
    expect(a.ok).toBe(true);
  });
});

describe('la diana y el aro no se ven a través del barco', () => {
  const sim = newSim();
  const b = hullBounds(sim);
  const water = (x: number, z: number) => ({ x, y: 1, z });

  it('desde la cubierta, el agua del otro costado queda tapada por el casco; la de tu costado, no', () => {
    const cam = { x: 4, y: LEVEL_H + 2.6, z: -4 };
    expect(hullHides(b, cam, water(4, -14))).toBe(false);
    expect(hullHides(b, cam, water(4, 12))).toBe(true);
    // Cámara de 3.ª persona baja, por dentro de la regala, y agua pegada al forro: tapada.
    expect(hullHides(b, { x: 4, y: BULWARK_TOP + 0.3, z: -3 }, water(4, -10))).toBe(true);
    // Por encima del barco (vista alta) se ve.
    expect(hullHides(b, { x: 4, y: 30, z: 0 }, water(4, -12))).toBe(false);
    // Una cámara asomada por fuera de la borda ve el agua de su costado.
    expect(hullHides(b, { x: 4, y: LEVEL_H + 1.5, z: -9 }, water(4, -11))).toBe(false);
  });

  it('una pared de camarote entre la cámara y el agua también la tapa', () => {
    const wall = { minX: 2, maxX: 6, minY: LEVEL_H, maxY: LEVEL_H + 3, minZ: -5.2, maxZ: -4.8 };
    expect(hullHides(b, { x: 4, y: LEVEL_H + 1.6, z: -3 }, water(4, -14), [wall])).toBe(true);
  });

  it('visibleFraction: 0 si el centro está tapado, menos de 1 si asoma a medias', () => {
    const cam = { x: 4, y: LEVEL_H + 4, z: -4 };
    expect(visibleFraction(b, cam, water(4, 12), 1.5)).toBe(0);
    expect(visibleFraction(b, cam, water(4, -15), 1.5)).toBe(1);
    const half = visibleFraction(b, { x: 4, y: LEVEL_H + 2.6, z: -6 }, water(4, -12), 1.5);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
  });

  it('la diana se oculta con vis 0; a medias la tapa el barco (prueba de profundidad), sin apagarse', () => {
    const fx = new ToolEffects(new THREE.Group());
    fx.setMarker({ x: 1, y: 1, z: 12 }, true, 1, 1);
    expect(fx.marker.visible).toBe(true);
    const full = fx.marker.material.opacity;
    fx.setMarker({ x: 1, y: 1, z: 12 }, true, 1, 0.5);
    expect(fx.marker.visible).toBe(true);
    expect(fx.marker.material.opacity).toBe(full);
    fx.setMarker({ x: 1, y: 1, z: 12 }, true, 1, 0);
    expect(fx.marker.visible).toBe(false);
    // Todas sus piezas pasan la prueba de profundidad adelantadas un trecho: ni a través del casco ni
    // cortadas por las crestas.
    let n = 0;
    fx.marker.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
      if (!m) return;
      n++;
      expect(m.depthTest).toBe(true);
      const sh = { vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: '', uniforms: {} };
      m.onBeforeCompile(sh as never, null as never);
      expect(sh.vertexShader).toContain(`mvPosition.z + ${OVER_WAVES.toFixed(2)}`);
    });
    expect(n).toBeGreaterThanOrEqual(6);
    fx.dispose();
  });

  it('adelantar la marca para las olas no la destapa por delante del barco', () => {
    // Lo más bajo que puede taparla es el canto de la cubierta. Con una cresta de medio metro y
    // mirando casi a plomo, ese canto sigue a más de OVER_WAVES del agua que esconde (a lo largo de
    // la mirada); con la regala, bastante más.
    const water = 1.1 + 0.5;
    for (const pitch of [20, 40, 60, 80]) {
      const sin = Math.sin((pitch * Math.PI) / 180);
      expect((LEVEL_H - water) / sin).toBeGreaterThan(OVER_WAVES);
      expect((BULWARK_TOP - water) / sin).toBeGreaterThan(OVER_WAVES * 1.3);
    }
  });

  it('la diana lleva contorno de tinta y se cierra sobre el resto cuando el garfio engancharía', () => {
    const fx = new ToolEffects(new THREE.Group());
    const at = { x: 1, y: 1, z: 12 };
    const run = (ok: boolean): number => {
      for (let i = 0; i < 60; i++) {
        fx.setMarker(at, ok, 1, 1);
        fx.update(1 / 60);
      }
      return fx.marker.scale.x;
    };
    const piece = (n: string): THREE.Mesh => fx.marker.getObjectByName(n) as THREE.Mesh;
    // La tinta asoma alrededor de los arcos, del punto y de la flecha.
    const size = (m: THREE.Mesh): THREE.Vector3 => {
      m.geometry.computeBoundingBox();
      return m.geometry.boundingBox!.getSize(new THREE.Vector3());
    };
    expect(size(piece('diana-tinta')).x).toBeGreaterThan(size(fx.marker).x);
    expect(size(piece('diana-punto-tinta')).x).toBeGreaterThan(size(piece('diana-punto')).x);
    expect(piece('diana-flecha-tinta').scale.x).toBeGreaterThan(1.2);
    // No llega: abierta, con el punto y la flecha donde caería.
    const open = run(false);
    const color = fx.marker.material.color.getHex();
    expect(piece('diana-punto').parent!.visible).toBe(true);
    expect(piece('diana-flecha').parent!.visible).toBe(true);
    // Llega: se cierra alrededor del resto y no lo tapa con nada.
    const closed = run(true);
    expect(closed).toBeLessThan(open * 0.9);
    expect(fx.marker.material.color.getHex()).not.toBe(color);
    expect(piece('diana-punto').parent!.visible).toBe(false);
    expect(piece('diana-flecha').parent!.visible).toBe(false);
    fx.dispose();
  });

  it('el aro del resto apuntado (DebrisView) obedece a la oclusión', () => {
    const root = new THREE.Group();
    const v = new DebrisView(root);
    const st = createNewGame(3);
    st.debris = [{ id: 5, kind: 'caja', pos: { x: 4, z: 12 }, vel: { x: 0, z: 0 }, loot: [], spin: 0 }];
    v.setHighlight(5);
    const ring = root.getObjectByName('aro-resaltado') as THREE.Mesh;
    v.sync(st, 1 / 30, () => 1);
    expect(ring.visible).toBe(true);
    const cam = { x: 4, y: LEVEL_H + 4, z: -4 };
    v.occlusion = (x, y, z, r) => visibleFraction(b, cam, { x, y, z }, r);
    v.sync(st, 1 / 30, () => 1);
    expect(ring.visible).toBe(false);
    st.debris[0]!.pos.z = -16;
    v.sync(st, 1 / 30, () => 1);
    expect(ring.visible).toBe(true);
    // Con la diana del garfio encima sobran el aro y su flecha: el resto se ve.
    v.aimed = true;
    v.sync(st, 1 / 30, () => 1);
    expect(ring.visible).toBe(false);
    expect(root.getObjectByName('marca-objetivo')!.visible).toBe(false);
  });
});

describe('«Rescata restos»: la guía señala un resto de tu costado', () => {
  it('con el más cercano al otro lado, lleva a la borda de ese costado; con uno de tu costado, a él', () => {
    const sim = newSim();
    const p = sim.state.player;
    p.pos = { x: 4, y: LEVEL_H, z: -7 };
    const across = spawnDebris(sim, 'caja', { x: 6, z: 12 });
    const t = guideTarget({ sim }, 'gancho', { x: 1, z: 0 })!;
    expect(t.frame).toBe('ship');
    expect(t.z).toBeGreaterThan(hullBounds(sim).halfW - 1);
    expect(t.y).toBe(LEVEL_H);
    expect(Math.abs(t.x - across.pos.x)).toBeLessThan(0.01);
    // Con uno de tu costado a tiro, la flecha va sobre él aunque el otro esté más cerca.
    const mine = spawnDebris(sim, 'barril', { x: 0, z: -20 });
    const t2 = guideTarget({ sim }, 'gancho', { x: 1, z: 0 })!;
    expect(t2.frame).toBe('world');
    expect([t2.x, t2.z]).toEqual([mine.pos.x, mine.pos.z]);
    // Desde el centro de la cubierta, el más cercano de cualquier costado.
    p.pos = { x: 4, y: LEVEL_H, z: 0 };
    const t3 = guideTarget({ sim }, 'gancho', { x: 1, z: 0 })!;
    expect(t3.frame).toBe('world');
    expect([t3.x, t3.z]).toEqual([across.pos.x, across.pos.z]);
  });
});

describe('«Ve a la borda»: el aro nunca cae dentro de un camarote', () => {
  // En el barco inicial, las casillas de borda de x = -16 a -4 son camarotes en los dos costados.
  const cellKind = (sim: Simulation, x: number, z: number): string | undefined => {
    const c = pointToCell(x, z, sim.state.ship.width);
    return getCell(sim.layout, 1, c.x, c.z)?.kind;
  };
  it('mirando a la borda junto a los camarotes, el aro va a la cubierta abierta más cercana de ese costado', () => {
    const sim = newSim();
    sim.state.player.pos = { x: -10, y: LEVEL_H, z: 0 };
    for (const fwd of [{ x: 0, z: 1 }, { x: 0, z: -1 }, { x: 0.2, z: 0.98 }, { x: -0.2, z: -0.98 }]) {
      for (const step of ['pescar', 'gancho'] as const) {
        const t = guideTarget({ sim }, step, fwd)!;
        expect(t.frame).toBe('ship');
        expect(cellKind(sim, t.x, t.z)).toBe('deck');
        expect(Math.sign(t.z)).toBe(Math.sign(fwd.z));
      }
    }
  });
  it('railSpot: en un costado sin cubierta libre pasa al otro (si se le deja) y si no, la borda tal cual', () => {
    const sim = newSim();
    const lay = sim.layout;
    // Todas las casillas de borda del costado alto, «ocupadas».
    const W = sim.state.ship.width;
    const saved = lay.cells[1]!.map((col) => col[W - 1]!.kind);
    for (const col of lay.cells[1]!) col[W - 1]!.kind = 'room';
    const t = railSpot({ sim }, true, 0, true);
    expect(t.z).toBeLessThan(0);
    expect(cellKind(sim, t.x, t.z)).toBe('deck');
    const u = railSpot({ sim }, true, 0, false);
    expect(u.z).toBeGreaterThan(0);
    lay.cells[1]!.forEach((col, i) => (col[W - 1]!.kind = saved[i]!));
  });
});
