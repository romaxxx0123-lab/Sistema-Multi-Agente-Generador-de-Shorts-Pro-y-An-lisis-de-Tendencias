/**
 * Pulido visual (ola 2, área visual): contorno de tinta de gatitos y muebles (sin contornos en
 * calidad baja), halos de lámparas y faroles con su reflejo, gradación de color por hora,
 * polvillo al caer de un salto y salpicaduras del corcho y del gancho.
 */
import * as THREE from 'three';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { preloadModels } from '../src/render/assets';
import { OUTLINE, outlineMaterial, outlinesOn, outlineUniforms, setOutlineQuality, setOutlineViewHeight, smoothNormals } from '../src/render/outline';
import { gradeFor, sfxSplash, splashOnSea } from '../src/render/Renderer';
import { waterlineProfile } from '../src/render/world/hullProfile';
import { ShipView } from '../src/render/ShipView';
import { bakeParts, groundShade } from '../src/render/ship/bake';
import { CharacterRig, blobShadowsOn, lookFromAppearance, setBlobShadows, type CharacterLook, type RigState } from '../src/render/ship/character';
import { HALO_LOOK, ShipHalos } from '../src/render/ship/halos';
import { DUST_ALPHA, dustLook, Particles } from '../src/render/ship/particles';
import { PlayerAvatar } from '../src/render/PlayerAvatar';
import { GRADE, colorGradeActive, installColorGrade, setColorGrade } from '../src/render/toon';
import { createGlowShared } from '../src/render/world/glow';
import { RIPPLE_LIFE, Ripples } from '../src/render/world/ripples';
import { FOAM_SCALE } from '../src/render/world/foamSkirts';
import { Ocean } from '../src/render/world/ocean';
import { WIND_LINE_LEN, WIND_LINE_LIFE, WIND_LINES_MAX, WindLines, windLineGeometry } from '../src/render/world/windLines';
import { WaveField } from '../src/render/world/waves';
import { WATERLINE_Y } from '../src/sim/constants';
import { DEBRIS_RADIUS } from '../src/render/ship/debrisModels';
import { DEBRIS_SIZE, DebrisView, FOAM_LIFT } from '../src/render/DebrisView';
import { spawnDebris } from '../src/sim/debris';
import { Simulation } from '../src/sim/Simulation';
import { computeLayout, getCell, pointToCell } from '../src/sim/ship';
import { createNewGame } from '../src/sim/newGame';
import type { GameState } from '../src/sim/types';

const look = (o: Partial<CharacterLook> = {}): CharacterLook => ({ ...lookFromAppearance({ skin: 1, shirt: 2, pants: 1, hair: 0, hat: false, height: 1 }, 4), hairStyle: 0, ...o });

function run(rig: CharacterRig, st: RigState, seconds: number, dt = 1 / 30): void {
  for (let t = 0; t < seconds - 1e-9; t += dt) rig.animate(st, dt);
  rig.root.updateMatrixWorld(true);
}

const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
camera.position.set(0, 5, 0);
const OPTS = { hideAboveLevel: null, cutaway: false, highlight: null };

function newView(): { view: ShipView; root: THREE.Group; state: GameState } {
  const root = new THREE.Group();
  const view = new ShipView(root);
  view.rebuildBudgetMs = Infinity;
  return { view, root, state: createNewGame(3) };
}

beforeAll(async () => {
  await preloadModels();
});

afterEach(() => {
  setBlobShadows(false);
  // las pruebas de juego corren sin Renderer: como en calidad baja, sin contornos
  setOutlineQuality('baja');
  setColorGrade([0, 0, 0], [0, 0, 0], 0);
});

describe('contorno de tinta', () => {
  it('solo en calidad media y alta', () => {
    setOutlineQuality('baja');
    expect(outlinesOn()).toBe(false);
    setOutlineQuality('media');
    expect(outlinesOn()).toBe(true);
    setOutlineQuality('alta');
    expect(outlinesOn()).toBe(true);
    setOutlineViewHeight(900);
    expect(outlineUniforms.uViewH.value).toBe(900);
    setOutlineViewHeight(Number.NaN);
    expect(outlineUniforms.uViewH.value).toBe(900);
  });

  it('material: caras traseras, tinta azul exacta (sin tono), niebla y grosor según la distancia', () => {
    const m = outlineMaterial();
    expect(m.side).toBe(THREE.BackSide);
    expect(m.toneMapped).toBe(false);
    expect(m.fog).toBe(true);
    expect((m.uniforms['uColor']!.value as THREE.Color).getHexString()).toBe(new THREE.Color(OUTLINE.ink).getHexString());
    expect(outlineMaterial({ highlight: true })).not.toBe(m);
    expect(outlineMaterial()).toBe(m);
    // de cerca más gruesa que de lejos, y se desvanece antes de 80 m
    expect(OUTLINE.nearPx).toBeGreaterThan(OUTLINE.farPx);
    expect(OUTLINE.fadeEnd).toBeLessThanOrEqual(80);
    expect(m.uniforms['uPx']).toBe(outlineUniforms.uPx);
    expect(outlineMaterial({ smooth: true }).defines['OUTLINE_SMOOTH']).toBe('');
  });

  it('normales lisas: en cada esquina de una caja, la media de sus tres caras', () => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const n = smoothNormals(box);
    expect(n.length).toBe(box.index!.count * 3);
    const pos = box.getAttribute('position');
    for (let i = 0; i < box.index!.count; i++) {
      const v = box.index!.getX(i);
      const k = 1 / Math.sqrt(3);
      expect(n[i * 3]).toBeCloseTo(Math.sign(pos.getX(v)) * k, 4);
      expect(n[i * 3 + 1]).toBeCloseTo(Math.sign(pos.getY(v)) * k, 4);
      expect(n[i * 3 + 2]).toBeCloseTo(Math.sign(pos.getZ(v)) * k, 4);
    }
    expect(smoothNormals(box)).toBe(n);
  });

  it('bakeParts con contorno: outlineNormal girada como la pieza; sin pedirla, no hay atributo', () => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const plain = bakeParts([{ geo: box, yaw: Math.PI / 2, x: 3 }]);
    expect(plain.geo!.getAttribute('outlineNormal')).toBeUndefined();
    const b = bakeParts([{ geo: box, yaw: Math.PI / 2, x: 3 }], false, true);
    const on = b.geo!.getAttribute('outlineNormal');
    const pos = b.geo!.getAttribute('position');
    expect(on.count).toBe(pos.count);
    for (let i = 0; i < on.count; i++) {
      // la normal lisa apunta desde el centro de la pieza hacia la esquina
      const d = new THREE.Vector3(pos.getX(i) - 3, pos.getY(i), pos.getZ(i)).normalize();
      expect(new THREE.Vector3(on.getX(i), on.getY(i), on.getZ(i)).dot(d)).toBeGreaterThan(0.999);
    }
  });

  it('gatito: contorno con su misma geometría y esqueleto, oculto en baja y dorado al resaltarlo', () => {
    setOutlineQuality('baja');
    const rig = new CharacterRig(look(), 3);
    expect(rig.model).not.toBeNull();
    const m = rig.model!;
    run(rig, { pose: 'stand', speed: 0 }, 0.2);
    expect(m.outline.parent).toBe(m.mesh);
    expect(m.outline.geometry).toBe(m.mesh.geometry);
    expect(m.outline.skeleton).toBe(m.mesh.skeleton);
    expect(m.outline.castShadow).toBe(false);
    expect(m.outline.visible).toBe(false);
    setOutlineQuality('media');
    run(rig, { pose: 'walk', speed: 1.4 }, 0.1);
    expect(m.outline.visible).toBe(true);
    // bigotes, nariz y botones sin línea; el cuerpo con línea entera
    const w = m.mesh.geometry.getAttribute('outlineWeight');
    expect(w).toBeTruthy();
    let zero = 0;
    let one = 0;
    for (let i = 0; i < w.count; i++) {
      if (w.getX(i) === 0) zero++;
      if (w.getX(i) === 1) one++;
    }
    expect(one).toBeGreaterThan(w.count / 2);
    expect(zero).toBeGreaterThan(0);
    const ink = m.outline.material;
    m.setHighlight(true);
    expect(m.outline.material).not.toBe(ink);
    expect(((m.outline.material as THREE.ShaderMaterial).uniforms['uColor']!.value as THREE.Color).getHexString()).toBe(new THREE.Color(OUTLINE.highlight).getHexString());
    m.setHighlight(false);
    expect(m.outline.material).toBe(ink);
    rig.dispose();
  });

  it('muebles: cada grupo lleva su contorno (misma geometría), que sigue a la calidad', () => {
    setOutlineQuality('baja');
    const { view, root, state } = newView();
    view.sync(state, computeLayout(state.ship), OPTS, 1 / 60, camera);
    const outlines: THREE.Mesh[] = [];
    root.traverse((o) => {
      if (o.name === 'contorno-muebles') outlines.push(o as THREE.Mesh);
    });
    expect(outlines.length).toBeGreaterThan(0);
    for (const o of outlines) {
      expect(o.parent!.name).toMatch(/^nivel-\d+-muebles-/);
      expect(o.geometry).toBe((o.parent as THREE.Mesh).geometry);
      expect(o.geometry.getAttribute('outlineNormal')).toBeTruthy();
      expect(o.visible).toBe(false);
    }
    setOutlineQuality('alta');
    view.sync(state, computeLayout(state.ship), OPTS, 1 / 60, camera);
    for (const o of outlines) expect(o.visible).toBe(true);
    view.dispose();
  });
});

describe('sombreado de pie de las paredes', () => {
  it('oscurece el pie de las caras verticales que arrancan de un suelo; ni suelos, ni escalones, ni lo que flota', () => {
    const quad = (w: number, h: number, y0: number, vertical: boolean): THREE.BufferGeometry => {
      const g = new THREE.PlaneGeometry(w, h).toNonIndexed();
      if (!vertical) g.rotateX(-Math.PI / 2);
      g.translate(0, vertical ? y0 + h / 2 : y0, 0);
      g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(1), 3));
      return g;
    };
    const shade = (g: THREE.BufferGeometry): number[] => {
      groundShade(g, 0.8);
      const c = g.getAttribute('color');
      const p = g.getAttribute('position');
      const out: number[] = [];
      for (let i = 0; i < c.count; i++) out.push(+(c.getX(i) * 10 + p.getY(i) * 0).toFixed(3));
      return out;
    };
    // pared de la cubierta (3,2 → 6,4): pie oscuro, arriba igual
    const wall = quad(2, 3.2, 3.2, true);
    shade(wall);
    const p = wall.getAttribute('position');
    const c = wall.getAttribute('color');
    for (let i = 0; i < p.count; i++) expect(c.getX(i)).toBeCloseTo(p.getY(i) < 3.3 ? 0.8 : 1, 5);
    // suelo, escalón bajo y panel que no toca el suelo: sin cambios
    for (const g of [quad(2, 2, 3.2, false), quad(1, 0.2, 3.2, true), quad(1, 1, 4.1, true)]) expect(shade(g).every((v) => v === 10)).toBe(true);
    // geometría indexada: no se toca
    expect(groundShade(new THREE.PlaneGeometry(1, 1))).toBe(0);
  });
});

describe('sombra redonda (calidad baja)', () => {
  it('sin sombras de verdad cada gatito lleva una sombra redonda a sus pies (menos tumbado)', () => {
    const rig = new CharacterRig(lookFromAppearance({ skin: 1, shirt: 2, pants: 1, hair: 0, hat: false, height: 1 }, 3), 3);
    const blob = rig.root.getObjectByName('sombra-redonda') as THREE.Mesh;
    expect(blob).toBeTruthy();
    expect(blob.parent).toBe(rig.root);
    expect(blob.position.y).toBeLessThan(0.05);
    expect(blob.castShadow).toBe(false);
    rig.animate({ pose: 'stand', speed: 0 }, 1 / 60);
    expect(blob.visible).toBe(false);
    setBlobShadows(true);
    expect(blobShadowsOn()).toBe(true);
    rig.animate({ pose: 'walk', speed: 1 }, 1 / 60);
    expect(blob.visible).toBe(true);
    rig.animate({ pose: 'lie', speed: 0 }, 1 / 60);
    expect(blob.visible).toBe(false);
    setBlobShadows(false);
    rig.animate({ pose: 'stand', speed: 0 }, 1 / 60);
    expect(blob.visible).toBe(false);
    rig.dispose();
  });
});

describe('líneas de viento', () => {
  it('la cinta avanza a favor del viento y acaba en un rizo', () => {
    const g = windLineGeometry();
    const pos = g.getAttribute('position');
    const u = g.getAttribute('aU');
    expect(pos.count % 2).toBe(0);
    expect(u.getX(0)).toBe(0);
    expect(u.getX(pos.count - 1)).toBeCloseTo(1, 6);
    // el punto más adelantado está antes del final: la punta se ha rizado hacia atrás
    let maxX = -Infinity;
    for (let i = 0; i < pos.count; i++) maxX = Math.max(maxX, pos.getX(i));
    expect(maxX).toBeGreaterThan(WIND_LINE_LEN * 0.6);
    expect(pos.getX(pos.count - 1)).toBeLessThan(maxX - 0.25);
    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) maxY = Math.max(maxY, pos.getY(i));
    expect(maxY).toBeGreaterThan(0.6);
    g.dispose();
  });

  it('salen de día con viento, nunca sobre el barco, y se borran solas; de noche y en calma, no', () => {
    const w = new WindLines();
    // desde la borda de babor, mirando al mar
    const cam = new THREE.Vector3(0, 6, -10);
    const az = -Math.PI / 2;
    const over = (x: number, z: number): boolean => Math.abs(x) < 25 && Math.abs(z) < 9;
    const col = new THREE.Color('#ffffff');
    for (let i = 0; i < 100; i++) {
      w.update(0.1, 0, cam, az, 0.6, 0.5, 1, 1, col, over);
      expect(w.active).toBeLessThanOrEqual(WIND_LINES_MAX);
      for (const m of w.group.children) {
        if (!m.visible) continue;
        // nunca pasa sobre el barco (con el margen que deja el muestreo del camino) y va por el aire
        expect(Math.abs(m.position.x) < 23.5 && Math.abs(m.position.z) < 7.5).toBe(false);
        expect(m.position.y).toBeGreaterThan(2);
      }
    }
    expect(w.spawned).toBeGreaterThan(5);
    // calidad baja: la mitad
    w.setQuality('baja');
    for (let i = 0; i < 60; i++) w.update(0.1, 0, cam, az, 0.6, 0.5, 1, 1, col, over);
    expect(w.active).toBeLessThanOrEqual(Math.ceil(WIND_LINES_MAX / 2));
    // de noche y sin viento no salen; las que había se borran
    const n0 = w.spawned;
    for (let i = 0; i < 40; i++) w.update(0.1, 0, cam, az, 0.6, 0, 0, 1, col, over);
    expect(w.spawned).toBe(n0);
    expect(w.active).toBe(0);
    expect(w.group.children.every((m) => !m.visible)).toBe(true);
    expect(WindLines.visibility(1, 0.6)).toBeGreaterThan(WindLines.visibility(0, 0.6));
    expect(WIND_LINE_LIFE).toBeGreaterThan(1);
    w.dispose();
  });
});

describe('altura del mar', () => {
  it('la malla del mar está a la altura de la línea de flotación (la que usan restos, corcho y gancho)', () => {
    const ocean = new Ocean('media');
    expect(ocean.mesh.position.y).toBe(WATERLINE_Y);
    // al acompañar al agua solo se mueve en x
    const w = new WaveField();
    w.setSea(1.3, 0.5, 0.2);
    w.advance(2, 5, 1.3, 0.5, 0.2);
    ocean.sync(w, new THREE.Matrix4(), 0);
    ocean.mesh.updateMatrixWorld(true);
    expect(ocean.mesh.matrixWorld.elements[13]).toBeCloseTo(WATERLINE_Y, 6);
    ocean.dispose();
  });
});

describe('espuma de los restos flotantes', () => {
  it('un aro de espuma por resto, a ras del agua y del tamaño del resto; crece al emerger', () => {
    const sim = new Simulation(createNewGame(5));
    spawnDebris(sim, 'barril', { x: 20, z: 4 });
    spawnDebris(sim, 'caja', { x: -14, z: 9 });
    const root = new THREE.Group();
    const view = new DebrisView(root);
    expect(root.children).toContain(view.foam.mesh);
    const n = sim.state.debris.length;
    expect(n).toBeGreaterThanOrEqual(2);
    view.sync(sim.state, 1 / 60, () => 0.7);
    expect(view.foam.count).toBe(n);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    view.foam.mesh.getMatrixAt(0, m);
    m.decompose(p, q, sc);
    const small = sc.x;
    // tras emerger (0,6 s), el aro rodea el resto entero
    for (let i = 0; i < 8; i++) view.sync(sim.state, 0.1, () => 0.7);
    const d = sim.state.debris[0]!;
    view.foam.mesh.getMatrixAt(0, m);
    m.decompose(p, q, sc);
    expect(p.y).toBeCloseTo(0.7 + FOAM_LIFT, 5);
    expect(p.x).toBeCloseTo(d.pos.x, 5);
    expect(p.z).toBeCloseTo(d.pos.z, 5);
    const r = DEBRIS_RADIUS[d.kind] * DEBRIS_SIZE[d.kind] * FOAM_SCALE;
    expect(sc.x).toBeGreaterThan(r * 0.94);
    expect(sc.x).toBeLessThan(r * 1.06);
    expect(small).toBeLessThan(sc.x * 0.2);
    // sin restos, sin aros (y no se dibuja)
    view.reset();
    expect(view.foam.count).toBe(0);
    expect(view.foam.mesh.visible).toBe(false);
    view.foam.dispose();
  });
});

describe('contorno de los restos flotantes', () => {
  it('cada resto lleva su contorno (sin añadir hijos al grupo) y se vuelve dorado al apuntarlo', () => {
    const sim = new Simulation(createNewGame(5));
    spawnDebris(sim, 'barril', { x: 20, z: 4 });
    const root = new THREE.Group();
    const view = new DebrisView(root);
    setOutlineQuality('media');
    view.sync(sim.state, 1 / 60, () => 1);
    const groups = root.children.filter((c) => c.userData['debrisId'] !== undefined);
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) {
      const model = g.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh;
      const ol = model.children.find((c) => c.name === 'contorno-resto') as THREE.Mesh;
      expect(ol).toBeTruthy();
      expect(ol.geometry).toBe(model.geometry);
      expect(model.geometry.getAttribute('outlineNormal').count).toBe(model.geometry.getAttribute('position').count);
      expect(ol.visible).toBe(true);
    }
    const id = groups[0]!.userData['debrisId'] as number;
    view.setHighlight(id);
    const ol = (groups[0]!.children[0] as THREE.Mesh).children[0] as THREE.Mesh;
    expect(((ol.material as THREE.ShaderMaterial).uniforms['uColor']!.value as THREE.Color).getHexString()).toBe(new THREE.Color(OUTLINE.highlight).getHexString());
    setOutlineQuality('baja');
    view.sync(sim.state, 1 / 60, () => 1);
    expect(ol.visible).toBe(false);
    view.reset();
  });
});

describe('halos de lámparas y faroles', () => {
  it('de noche lucen los de fuera (con reflejo); de día solo la bodega; con el corte se ocultan', () => {
    const { view, root, state } = newView();
    const layout = computeLayout(state.ship);
    state.time = Math.floor(state.time / 1440) * 1440 + 23 * 60;
    view.sync(state, layout, OPTS, 1 / 60, camera);
    const counts = view.halos.counts();
    expect(counts.length).toBe(layout.levels + 1);
    expect(counts.reduce((a, c) => a + c.outer, 0), 'apliques y faroles de fuera').toBeGreaterThan(0);
    expect(counts[0]!.inner, 'faroles de la bodega').toBeGreaterThan(0);
    expect(counts.reduce((a, c) => a + c.windows, 0), 'ventanas encendidas').toBeGreaterThan(0);
    expect(counts[1]!.pools, 'charcos de luz en la cubierta').toBeGreaterThan(0);
    expect(counts[0]!.pools, 'en la bodega no hay cubierta exterior').toBe(0);
    const lit = (name: RegExp): THREE.Points[] => {
      const out: THREE.Points[] = [];
      root.traverse((o) => {
        if (name.test(o.name) && o.visible) out.push(o as THREE.Points);
      });
      return out;
    };
    expect(lit(/^halos-fuera-/).length).toBeGreaterThan(0);
    expect(lit(/^reflejos-faroles-/).length).toBeGreaterThan(0);
    // cada charco cae sobre cubierta o techo (nunca sobre el mar) a ras del suelo de su nivel
    const pools = lit(/^charcos-luz-/) as unknown as THREE.Mesh[];
    expect(pools.length).toBeGreaterThan(0);
    for (const m of pools) {
      const lv = Number(m.name.split('-').pop());
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 4) {
        expect(pos.getY(i)).toBeCloseTo(lv * 3.2 + 0.02, 5);
        const cx = (pos.getX(i) + pos.getX(i + 2)) / 2;
        const cz = (pos.getZ(i) + pos.getZ(i + 2)) / 2;
        const c = pointToCell(cx, cz, layout.width);
        expect(['deck', 'roof']).toContain(getCell(layout, lv, c.x, c.z)?.kind);
      }
    }
    // mediodía: sin halos de fuera ni reflejos
    state.time = Math.floor(state.time / 1440) * 1440 + 12 * 60;
    view.sync(state, layout, OPTS, 1 / 60, camera);
    expect(lit(/^halos-fuera-/).length).toBe(0);
    expect(lit(/^reflejos-faroles-/).length).toBe(0);
    expect(lit(/^charcos-luz-/).length).toBe(0);
    expect(lit(/^halos-dentro-0/).length, 'la bodega siempre tiene sus faroles').toBe(1);
    // noche con la vista en corte por debajo de la cubierta: nada por encima de la bodega
    state.time += 11 * 60;
    view.sync(state, layout, { ...OPTS, hideAboveLevel: 0 }, 1 / 60, camera);
    for (const p of [...lit(/^halos-(dentro|fuera)-/), ...lit(/^reflejos-faroles-/)]) expect(p.name.endsWith('-0'), p.name).toBe(true);
    view.dispose();
  });

  it('solo rehace los puntos cuando cambian las luces', () => {
    const h = new ShipHalos(createGlowShared());
    const spots = [{ x: 1, y: 4, z: 2, level: 1, kind: 'deck' as const, moduleId: null }];
    const lamps = [new THREE.Vector3(0, 9, 3)];
    h.setSpots(spots, lamps, null, 2);
    const first = h.group.children.slice();
    h.setSpots(spots, lamps, null, 2);
    expect(h.group.children).toEqual(first);
    h.setSpots([...spots], [lamps[0]!.clone()], null, 2);
    expect(h.group.children).toEqual(first);
    h.setSpots([...spots, { x: 3, y: 4, z: 2, level: 1, kind: 'room', moduleId: 1 }, { x: 3, y: 4.5, z: 4.2, level: 1, kind: 'window', moduleId: 1 }], lamps, null, 2);
    expect(h.counts()[1]).toEqual({ inner: 1, outer: 1, windows: 1, pools: 0 });
    expect(h.counts()[2]).toEqual({ inner: 0, outer: 1, windows: 0, pools: 0 });
    // de noche las ventanas brillan por fuera; con la cámara dentro de una habitación, no
    const winPts = (): THREE.Object3D[] => h.group.children.filter((c) => /ventanas-1$/.test(c.name));
    expect(winPts().length).toBe(2);
    h.update(1, 2, false);
    expect(winPts().every((c) => c.visible)).toBe(true);
    h.update(1, 2, true);
    expect(winPts().every((c) => !c.visible)).toBe(true);
    h.update(0, 2, false);
    expect(winPts().every((c) => !c.visible)).toBe(true);
    expect(HALO_LOOK.lantern.size).toBeGreaterThan(HALO_LOOK.room.size);
    h.dispose();
  });
});

describe('gradación de color por hora', () => {
  it('se instala en el tone mapping y todos los materiales comparten el mismo búfer', () => {
    expect(installColorGrade()).toBe(true);
    expect(colorGradeActive()).toBe(true);
    expect(THREE.ShaderChunk.tonemapping_pars_fragment).toContain('color = toonGrade( color );');
    const lib = THREE.ShaderLib.lambert.uniforms as Record<string, THREE.IUniform>;
    expect(lib['toonGradeLo']!.value).toBe(GRADE.lo);
    // al compilar, cada material clona las plantillas: el Float32Array se queda por referencia
    const clone = THREE.UniformsUtils.clone(THREE.ShaderLib.toon.uniforms) as Record<string, THREE.IUniform>;
    expect(clone['toonGradeHi']!.value).toBe(GRADE.hi);
    setColorGrade([0.1, 0.2, 0.3], [-0.1, 0, 0.1], 0.05);
    expect(Array.from(clone['toonGradeLo']!.value as Float32Array).map((v) => +v.toFixed(3))).toEqual([0.1, 0.2, 0.3, 0.05]);
    // instalar dos veces no duplica el código
    installColorGrade();
    expect(THREE.ShaderChunk.tonemapping_pars_fragment.split('toonGrade( color )').length).toBe(2);
  });

  it('día vivo, atardecer cálido, noche con sombras azules y luces cálidas, tormenta apagada', () => {
    const day = gradeFor(1, 0, 0, 0);
    const dusk = gradeFor(0.6, 1, 0, 0);
    const night = gradeFor(0, 0, 0, 0);
    const storm = gradeFor(0.8, 0, 1, 1);
    for (const g of [day, dusk, night, storm]) for (const v of [...g.lo, ...g.hi, g.sat]) expect(Math.abs(v)).toBeLessThan(0.25);
    expect(day.sat).toBeGreaterThan(0);
    expect(dusk.hi[0]).toBeGreaterThan(dusk.hi[2]);
    expect(dusk.hi[0]).toBeGreaterThan(day.hi[0]);
    expect(night.lo[2]).toBeGreaterThan(night.lo[0]);
    expect(night.lo[2]).toBeGreaterThan(day.lo[2]);
    expect(night.hi[0]).toBeGreaterThan(night.hi[2]);
    expect(storm.sat).toBeLessThan(0);
  });
});

describe('partículas de juego', () => {
  it('polvillo: un corro de bocanadas a ras de suelo que se deshace en menos de un segundo', () => {
    const p = new Particles(new THREE.Group());
    p.emitDust(1, 3.2, 2, 1, 1);
    expect(p.puffCount).toBeGreaterThanOrEqual(8);
    const wind = new THREE.Vector3(5, 0, 0);
    p.update(0.1, wind, 3);
    expect(p.puffMesh.count + p.dustMesh.count).toBe(p.puffCount);
    for (let i = 0; i < 12; i++) p.update(0.1, wind, 3);
    expect(p.puffCount).toBe(0);
    p.dispose();
  });

  it('polvillo al correr: bocanadas suaves (esfera sin luz, beis claro) que crecen y se apagan, no piedras', () => {
    const p = new Particles(new THREE.Group());
    // Malla propia: esfera (no el icosaedro facetado del humo), material sin luces y transparente.
    expect(p.dustMesh.geometry.type).toBe('SphereGeometry');
    const mat = p.dustMesh.material as THREE.MeshBasicMaterial;
    expect(mat.type).toBe('MeshBasicMaterial');
    expect(mat.transparent).toBe(true);
    expect(mat.depthWrite).toBe(false);
    expect(p.dustMesh.geometry.getAttribute('aAlpha')).toBeTruthy();
    p.emitStep(0, 3.2, 0, 1, 1, 0);
    p.update(1 / 60, new THREE.Vector3(), 3);
    expect(p.dustMesh.count).toBe(2);
    expect(p.puffMesh.count).toBe(0);
    // Beis claro.
    const c = new THREE.Color();
    p.dustMesh.getColorAt(0, c);
    c.convertLinearToSRGB();
    expect(c.r).toBeGreaterThan(0.85);
    expect(c.g).toBeGreaterThan(0.8);
    expect(c.b).toBeGreaterThan(0.65);
    expect(c.r).toBeGreaterThan(c.b);
    // Opacidad que se apaga y escala que crece.
    const a0 = dustLook(0, 0.08, 0.3);
    const a1 = dustLook(0.5, 0.08, 0.3);
    const a2 = dustLook(1, 0.08, 0.3);
    expect(a0.alpha).toBeCloseTo(DUST_ALPHA, 6);
    expect(a1.alpha).toBeLessThan(a0.alpha);
    expect(a2.alpha).toBe(0);
    expect(a1.scale).toBeGreaterThan(a0.scale);
    expect(a2.scale).toBeCloseTo(0.3, 6);
    expect(dustLook(Number.NaN, 0.1, 0.2).alpha).toBe(0);
    // Bocanadas pequeñas (radio de ~0,2 m como mucho por pisada): más grandes, junto a la cámara de
    // tercera persona salía un disco pálido enorme al pie de la pantalla.
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    let maxS = 0;
    for (let k = 0; k < 20; k++) {
      p.update(1 / 60, new THREE.Vector3(), 3);
      for (let i = 0; i < p.dustMesh.count; i++) {
        p.dustMesh.getMatrixAt(i, m);
        m.decompose(pos, q, sc);
        maxS = Math.max(maxS, sc.x);
      }
    }
    expect(maxS).toBeGreaterThan(0.1);
    expect(maxS).toBeLessThanOrEqual(0.23);
    p.dispose();
  });

  it('la caña en la mano: sin apuntar va al hombro inclinada hacia atrás; en la charla se guarda', () => {
    const av = new PlayerAvatar(new THREE.Group());
    const pose = { x: 0, y: 3.2, z: 0, yaw: 0, speed: 0, onGround: true, sleeping: false, tool: 'cana' as const, action: 'idle', clothing: null };
    for (let i = 0; i < 40; i++) av.update({ ...pose, aiming: false }, 1 / 30, true);
    expect(av.rodRested).toBeGreaterThan(0.95);
    const rod = av.rig.root.getObjectByName('herramienta')!;
    expect(rod.visible).toBe(true);
    // Dirección de la caña (hacia su punta, −z local) en el espacio del gatito (frente −z).
    const dir = (): THREE.Vector3 => {
      av.rig.root.updateWorldMatrix(true, true);
      const q = rod.getWorldQuaternion(new THREE.Quaternion());
      q.premultiply(av.rig.root.getWorldQuaternion(new THREE.Quaternion()).invert());
      return new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    };
    const rest = dir();
    expect(rest.y).toBeGreaterThan(0.6);
    // Hacia atrás (+z), no hacia delante atravesando la mesa.
    expect(rest.z).toBeGreaterThan(0.3);
    // Apuntando (asomado a la borda), la caña vuelve hacia delante.
    for (let i = 0; i < 40; i++) av.update({ ...pose, aiming: true }, 1 / 30, true);
    expect(av.rodRested).toBeLessThan(0.05);
    expect(dir().z).toBeLessThan(0);
    // Cámara de charla: guardada; al acabar, vuelve a la mano.
    av.update({ ...pose, stowTool: true }, 1 / 30, true);
    expect(rod.visible).toBe(false);
    av.update({ ...pose, stowTool: false }, 1 / 30, true);
    expect(rod.visible).toBe(true);
    av.dispose();
  });

  it('al caer de un salto sale polvo de la cubierta; al andar o bajar escaleras, no', () => {
    const { view, state } = newView();
    const layout = computeLayout(state.ship);
    const dt = 1 / 60;
    const pos = state.player.pos;
    const y0 = pos.y;
    view.sync(state, layout, OPTS, dt, camera);
    // bajar una escalera corriendo: −2 m/s
    for (let i = 0; i < 40; i++) {
      pos.y -= 2 * dt;
      view.sync(state, layout, OPTS, dt, camera);
    }
    pos.y = y0;
    view.sync(state, layout, OPTS, 0, camera);
    expect(view.stats.dustPuffs).toBe(0);
    // subir una escalera corriendo (≈ 4 m/s hacia arriba) tampoco es un salto
    for (let i = 0; i < 30; i++) {
      pos.y += 4 * dt;
      view.sync(state, layout, OPTS, dt, camera);
    }
    for (let i = 0; i < 30; i++) {
      pos.y -= 4 * dt;
      view.sync(state, layout, OPTS, dt, camera);
    }
    pos.y = y0;
    view.sync(state, layout, OPTS, 0, camera);
    expect(view.stats.dustPuffs).toBe(0);
    // salto (physics.ts: JUMP_SPEED 5,4 m/s y gravedad 20): sube, cae y vuelve a pisar
    let vy = 5.4;
    for (let i = 0; i < 120; i++) {
      vy -= 20 * dt;
      pos.y = Math.max(y0, pos.y + vy * dt);
      view.sync(state, layout, OPTS, dt, camera);
    }
    expect(view.stats.dustPuffs).toBe(1);
    // a la carrera (5,6 m/s) por la cubierta: polvillo en las pisadas; andando (3,4 m/s), no
    const steps0 = view.stats.stepPuffs;
    for (let i = 0; i < 60; i++) {
      pos.x += 3.4 * dt;
      view.sync(state, layout, OPTS, dt, camera);
    }
    expect(view.stats.stepPuffs).toBe(steps0);
    for (let i = 0; i < 60; i++) {
      pos.x += 5.6 * dt;
      view.sync(state, layout, OPTS, dt, camera);
    }
    expect(view.stats.stepPuffs - steps0).toBeGreaterThanOrEqual(3);
    expect(view.stats.stepPuffs - steps0).toBeLessThanOrEqual(5);
    view.dispose();
  });

  it('aros de espuma: se abren siguiendo el agua, se van a popa con ella y se apagan', () => {
    const r = new Ripples();
    r.spawn(5, 3, false);
    r.spawn(8, -2, true);
    expect(r.active).toBe(3);
    const water = (x: number): number => 1 + 0.1 * Math.sin(x);
    r.update(0.3, 0.5, water);
    const vis = r.group.children.filter((c) => c.visible) as THREE.Mesh[];
    expect(vis.length).toBeGreaterThanOrEqual(2);
    for (const m of vis) {
      expect(m.position.y).toBeCloseTo(water(m.position.x) + 0.07, 5);
      // inclinado con la ola: la normal del aro sigue la pendiente del agua (−dh/dx en x)
      const nrm = new THREE.Vector3(0, 1, 0).applyEuler(m.rotation);
      const slope = 0.1 * Math.cos(m.position.x);
      expect(nrm.x / nrm.y).toBeCloseTo(-slope, 2);
      expect(nrm.z).toBeCloseTo(0, 5);
      expect(m.scale.x).toBeGreaterThan(0.2);
      expect((m.material as THREE.MeshBasicMaterial).opacity).toBeLessThan(0.85);
    }
    expect(vis.some((m) => Math.abs(m.position.x - 4.5) < 1e-6)).toBe(true);
    for (let t = 0; t < RIPPLE_LIFE + 0.5; t += 0.1) r.update(0.1, 0, water);
    expect(r.active).toBe(0);
    expect(r.group.children.every((c) => !c.visible)).toBe(true);
    r.dispose();
  });

  it('el corcho y el gancho salpican; los demás sonidos, no', () => {
    expect(sfxSplash('chapoteo_corcho')).toBe(false);
    expect(sfxSplash('chapoteo')).toBe(true);
    expect(sfxSplash('martillo')).toBeNull();
    // solo en el mar: ni en cubierta ni dentro del casco
    const hull = waterlineProfile(10, 4);
    const mid = (hull.xMin + hull.xMax) / 2;
    expect(splashOnSea(mid, 1, 30, hull)).toBe(true);
    expect(splashOnSea(hull.xMax + 6, 1, 0, hull)).toBe(true);
    expect(splashOnSea(mid, 1, 0, hull)).toBe(false);
    expect(splashOnSea(mid, 4.2, 30, hull)).toBe(false);
    expect(splashOnSea(mid, undefined, 30, hull)).toBe(true);
  });
});

describe('[ola7] tu gatito se desvanece con tramado (no tapa la pantalla) y el polvillo de noche', async () => {
  const pa = await import('../src/render/PlayerAvatar');
  const { dustTint, DUST_NIGHT_TINT } = await import('../src/render/ship/particles');
  const pose = (fade: number): import('../src/render/PlayerAvatar').AvatarPose => ({
    x: 0, y: 3.2, z: 0, yaw: 0, speed: 0, onGround: true, sleeping: false, tool: 'gancho', action: 'idle', clothing: null, fade,
  });
  const meshes = (root: THREE.Object3D): THREE.Mesh[] => {
    const out: THREE.Mesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
    });
    return out;
  };
  const fakeShader = (): { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string } => ({
    uniforms: {},
    vertexShader: 'void main() { gl_Position = vec4(0.0); }',
    fragmentShader: 'uniform vec3 diffuse;\nvoid main() {\n\tgl_FragColor = vec4( diffuse, 1.0 );\n}',
  });

  it('el tramado de Bayer 4×4 reparte 16 niveles: con fundido f se descarta la fracción f de los píxeles', () => {
    const vals = new Set<number>();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) vals.add(pa.ditherThreshold(x + 0.5, y + 0.5));
    expect(vals.size).toBe(16);
    for (const v of vals) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      expect(Math.abs(v * 16 - Math.round(v * 16))).toBeLessThan(1e-9);
    }
    // Se repite cada 4 píxeles.
    expect(pa.ditherThreshold(5.5, 6.5)).toBe(pa.ditherThreshold(1.5, 2.5));
    // Con medio escalón (lo mismo que el shader): un fundido mínimo no agujerea; 1 no deja nada.
    const goneAt = (f: number): number => {
      let gone = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (pa.ditherThreshold(x + 0.5, y + 0.5) + pa.DITHER_HALF_STEP < f) gone++;
      return gone / 64;
    };
    for (const f of [0.25, 0.5, 0.75]) expect(goneAt(f)).toBeCloseTo(f, 6);
    expect(goneAt(0.02)).toBe(0);
    expect(goneAt(0.05)).toBeCloseTo(1 / 16, 6);
    expect(goneAt(1)).toBe(1);
    expect(pa.DITHER_GLSL).toContain('mod(');
    // El shader lleva la misma prueba al principio de main() (y no se inyecta dos veces).
    const once = pa.injectDither('void main() {\n}');
    expect(once).toContain('discard');
    expect(once.indexOf('cfBayer4')).toBeLessThan(once.indexOf('void main'));
    expect(pa.injectDither(once)).toBe(once);
  });

  it('tu gatito: cuerpo y contorno de tinta con el mismo tramado; la sombra redonda no; al acabar, los materiales de siempre', () => {
    setOutlineQuality('alta');
    setBlobShadows(true);
    const av = new pa.PlayerAvatar(new THREE.Group());
    av.update(pose(0), 1 / 30, true);
    const before = new Map(meshes(av.object).map((m) => [m, m.material as THREE.Material]));
    const body = meshes(av.object).find((m) => m.name === 'personaje')!;
    const outline = meshes(av.object).find((m) => m.name === 'personaje-contorno')!;
    expect(body).toBeTruthy();
    expect(outline).toBeTruthy();
    av.update(pose(0.5), 1 / 30, true);
    expect(av.fade).toBe(0.5);
    const bm = body.material as THREE.MeshToonMaterial;
    expect(bm.name.endsWith('-tramado')).toBe(true);
    expect(pa.ditherBase(bm)).toBe(before.get(body));
    // Mismo programa para todos los gatitos (clave fija), distinto del material sin tramado.
    expect(bm.customProgramCacheKey()).not.toBe(before.get(body)!.customProgramCacheKey());
    const sh = fakeShader();
    bm.onBeforeCompile(sh as never, {} as THREE.WebGLRenderer);
    expect((sh.uniforms['uCfFade'] as { value: number }).value).toBe(0.5);
    expect(sh.fragmentShader).toContain('discard');
    // Contorno: tramado igual y los uniformes compartidos siguen enlazados (grosor en píxeles).
    const om = outline.material as THREE.ShaderMaterial;
    expect(om.name.endsWith('-tramado')).toBe(true);
    expect(om.uniforms['uViewH']).toBe(outlineUniforms.uViewH);
    expect(om.uniforms['uPx']).toBe(outlineUniforms.uPx);
    expect((om.uniforms['uCfFade'] as { value: number }).value).toBe(0.5);
    expect(om.fragmentShader).toContain('cfBayer4');
    expect(om.side).toBe(THREE.BackSide);
    // La sombra redonda (transparente) se queda como está; las sombras de verdad usan su propio material.
    expect(av.rig.shadowBlob.material).toBe(before.get(av.rig.shadowBlob));
    expect(body.castShadow).toBe(true);
    // Otro valor: el mismo material tramado, con el uniforme al día.
    av.update(pose(0.8), 1 / 30, true);
    expect(body.material).toBe(bm);
    expect((sh.uniforms['uCfFade'] as { value: number }).value).toBe(0.8);
    // Sin fundido: los de siempre.
    av.update(pose(0), 1 / 30, true);
    for (const [m, mat] of before) expect(m.material).toBe(mat);
    av.dispose();
  });

  it('un gatito resaltado (objetivo) que se desvanece usa la versión tramada de su material resaltado', async () => {
    const { NpcView } = await import('../src/render/NpcView');
    const st = createNewGame(3);
    const root = new THREE.Group();
    const v = new NpcView(root);
    const n = st.npcs.find((o) => o.awayUntil === null && o.activity !== 'sleeping' && o.activity !== 'away')!;
    n.pos = { x: 0, y: 3.2, z: 1.6 };
    n.path = [];
    n.activity = 'idle';
    const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
    cam.position.set(0, 3.2 + 1.8, 3.3);
    v.sync(st, 1 / 60, null, cam);
    const body = meshes(v.objectOf(n.id)!).find((m) => m.name === 'personaje')!;
    const plain = body.material as THREE.Material;
    v.setHighlight(n.id);
    const lit = body.material as THREE.Material;
    expect(lit).not.toBe(plain);
    v.setViewTarget({ x: 0, y: 3.2 + 0.7, z: 0 });
    for (let i = 0; i < 6; i++) v.sync(st, 1 / 60, null, cam);
    expect(v.fadeOf(n.id)).toBeGreaterThan(0.2);
    expect(pa.ditherBase(body.material as THREE.Material)).toBe(lit);
    v.setViewTarget(null);
    for (let i = 0; i < 20; i++) v.sync(st, 1 / 60, null, cam);
    expect(v.fadeOf(n.id)).toBe(0);
    expect(body.material).toBe(lit);
    v.reset();
  });

  it('polvillo de noche: se oscurece con el factor de noche (sin luz propia, de día igual que antes)', () => {
    expect(dustTint(0).getHex()).toBe(0xffffff);
    const night = dustTint(1);
    expect(night.getHex()).toBe(DUST_NIGHT_TINT.getHex());
    const lum = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    expect(lum(night)).toBeLessThan(0.1);
    expect(lum(dustTint(0.5))).toBeLessThan(lum(dustTint(0.2)));
    expect(dustTint(Number.NaN).getHex()).toBe(0xffffff);
    const p = new Particles(new THREE.Group());
    p.emitStep(0, 3.2, 0, 1, 1, 0);
    const mat = p.dustMesh.material as THREE.MeshBasicMaterial;
    p.update(1 / 60, new THREE.Vector3(), 3, 1);
    expect(mat.color.getHex()).toBe(DUST_NIGHT_TINT.getHex());
    p.update(1 / 60, new THREE.Vector3(), 3, 0);
    expect(mat.color.getHex()).toBe(0xffffff);
    // Sin el argumento (llamadas antiguas), de día.
    p.update(1 / 60, new THREE.Vector3(), 3);
    expect(mat.color.getHex()).toBe(0xffffff);
    p.dispose();
  });
});
