/**
 * Pulido de la v20: gaviotas posadas (sin «gafas de sol»), bote salvavidas liso, restos a tamaño de
 * juguete, pinceladas del mar y gatitos que saludan en la portada.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEBRIS_SIZE, DebrisView } from '../src/render/DebrisView';
import { greetsNow, NpcView } from '../src/render/NpcView';
import { perchedGullGeometry } from '../src/render/ship/deckLife';
import { GeoBuilder } from '../src/render/ship/geo';
import { lifeboat } from '../src/render/ship/hull';
import { Ocean } from '../src/render/world/ocean';
import { yawPitchTo } from '../src/game/tools/aim';
import { sweep } from '../src/game/tools/cameraRig';
import { besideLowProp, focusShot } from '../src/game/tools/focus';
import { screenY } from '../src/game/tools/screen';
import { cameraBoxes } from '../src/game/tools/targets';
import { spawnDebris } from '../src/sim/debris';
import { createNewGame } from '../src/sim/newGame';
import { Simulation } from '../src/sim/Simulation';

const each = (g: THREE.BufferGeometry, fn: (p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color) => void): void => {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const c = g.getAttribute('color');
  for (let i = 0; i < p.count; i++) fn(new THREE.Vector3().fromBufferAttribute(p, i), new THREE.Vector3().fromBufferAttribute(n, i), new THREE.Color().fromBufferAttribute(c, i));
};

describe('gaviota posada', () => {
  it('lo oscuro es solo la puntita de las alas (atrás) y los ojos (delante): nada que parezca unas gafas', () => {
    const g = perchedGullGeometry();
    let dark = 0;
    let total = 0;
    each(g, (p, _n, c) => {
      total++;
      if (Math.max(c.r, c.g, c.b) > 0.16) return;
      dark++;
      const eye = p.x > 0.17 && p.y > 0.34;
      const tip = p.x < -0.13;
      expect(eye || tip, `vértice oscuro en ${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}`).toBe(true);
    });
    expect(dark).toBeGreaterThan(0);
    expect(dark / total).toBeLessThan(0.2);
    // Las alas acaban en la cola, juntas y por encima de ella.
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeGreaterThanOrEqual(-0.005);
    expect(g.boundingBox!.max.y).toBeLessThan(0.5);
  });
});

describe('bote salvavidas', () => {
  it('es liso, mira hacia fuera, cabe en su sitio y acaba en punta por los dos lados', () => {
    const b = new GeoBuilder();
    lifeboat(b, 0, 0, 0, 4.4, 1.55);
    const g = b.build();
    g.computeBoundingBox();
    const box = g.boundingBox!;
    expect(box.max.x - box.min.x).toBeLessThan(4.4 + 0.25);
    expect(box.max.z - box.min.z).toBeLessThan(1.55 + 0.2);
    expect(box.max.y).toBeLessThan(1.25);
    let bad = 0;
    let n = 0;
    let side = 0;
    let widest = 0;
    let tip = 0;
    each(g, (p, nn, c) => {
      n++;
      expect(Number.isFinite(nn.x + nn.y + nn.z)).toBe(true);
      expect(nn.length()).toBeCloseTo(1, 1);
      if (Math.abs(p.x) < 0.4) widest = Math.max(widest, Math.abs(p.z));
      if (Math.abs(p.x) > 2.1) tip = Math.max(tip, Math.abs(p.z));
      // Las normales del costado (naranja) apuntan hacia su banda.
      if (Math.abs(p.x) < 1.5 && p.y < 0.6 && Math.abs(p.z) > 0.4 && c.r > 0.45 && c.r > c.b * 4) {
        side++;
        if (Math.sign(nn.z) !== Math.sign(p.z)) bad++;
      }
    });
    expect(n).toBeGreaterThan(0);
    expect(side).toBeGreaterThan(100);
    expect(bad).toBe(0);
    expect(tip).toBeLessThan(widest * 0.45);
    expect(g.getAttribute('position').count / 3).toBeLessThan(3500);
  });
});

describe('restos a la vista', () => {
  it('los pequeños se agrandan y flotan altos; la balsa (con náufragos sentados) no cambia', () => {
    expect(DEBRIS_SIZE.balsa).toBe(1);
    for (const k of ['barril', 'bidon', 'caja'] as const) expect(DEBRIS_SIZE[k]).toBeGreaterThan(1.1);
    const sim = new Simulation(createNewGame(5));
    sim.state.debris = [];
    const d = spawnDebris(sim, 'barril', { x: 20, z: 6 });
    const root = new THREE.Group();
    const view = new DebrisView(root);
    for (let i = 0; i < 12; i++) view.sync(sim.state, 0.1, () => 1);
    const box = new THREE.Box3().setFromObject(view.objectOf(d.id)!);
    // Más de la mitad del barril asoma del agua.
    expect(box.max.y - 1).toBeGreaterThan((box.max.y - box.min.y) * 0.5);
  });
});

describe('mar dibujado', () => {
  it('las pinceladas miden su grosor en metros y se afilan (sin manchurrones donde el ruido se aplana)', () => {
    const o = new Ocean('baja' as never);
    const sh = { vertexShader: THREE.ShaderLib.phong.vertexShader, fragmentShader: THREE.ShaderLib.phong.fragmentShader, uniforms: {} };
    o.material.onBeforeCompile(sh as never, null as never);
    expect(sh.fragmentShader).toContain('float rw = 0.085');
    expect(sh.fragmentShader).toContain('/ max(rg, 0.05)');
    expect(sh.fragmentShader).toContain('dFdx(rp)');
  });
});

describe('portada', () => {
  it('cada gatito saluda unos 2 s de cada 5, con su desfase', () => {
    for (const seed of [0, 1.7, 3.2]) {
      let on = 0;
      for (let t = 0; t < 50; t += 0.1) if (greetsNow(t, seed)) on++;
      expect(on / 500).toBeGreaterThan(0.36);
      expect(on / 500).toBeLessThan(0.48);
    }
    expect(greetsNow(0.5, 0)).toBe(true);
    expect(greetsNow(0.5, 2)).toBe(false);
  });

  it('con `greeting` los que están de pie saludan, sin tocar la partida', () => {
    const sim = new Simulation(createNewGame(1));
    const root = new THREE.Group();
    const v = new NpcView(root);
    const before = JSON.stringify(sim.state.npcs);
    v.greeting = true;
    for (let i = 0; i < 120; i++) v.sync(sim.state, 1 / 30, null);
    v.greeting = false;
    v.sync(sim.state, 1 / 30, null);
    expect(JSON.stringify(sim.state.npcs)).toBe(before);
    v.reset();
  });
});

describe('cámara de la charla', () => {
  it('hablando junto al fogón o la mesa, la cámara nunca se pega al costado del mueble', () => {
    const sim = new Simulation(createNewGame(1));
    const npc = sim.state.npcs.find((n) => n.awayUntil === null)!;
    npc.activity = 'idle';
    let n = 0;
    for (const kind of ['fogon', 'mesa', 'banco']) {
      const prop = sim.layout.props.find((p) => p.kind === kind)!;
      const at = sim.nav.standPoint(prop)!;
      const st = { x: at.x, y: at.y, z: at.z };
      npc.pos = { ...st };
      for (let a = 0; a < 12; a++) {
        for (const r of [0.9, 1.4]) {
          const q = { x: st.x + Math.cos((a * Math.PI) / 6) * r, y: st.y, z: st.z + Math.sin((a * Math.PI) / 6) * r };
          const inside = sim.layout.props.some((o) => o.collider && Math.abs(o.y - q.y) < 0.6 && q.x > o.collider.minX - 0.25 && q.x < o.collider.maxX + 0.25 && q.z > o.collider.minZ - 0.25 && q.z < o.collider.maxZ + 0.25);
          if (inside || sweep({ ...st, y: st.y + 0.9 }, { ...q, y: q.y + 0.9 }, cameraBoxes(sim.layout), 0.2) < 1) continue;
          sim.state.player.pos = q;
          const eye = { x: q.x, y: q.y + 1.05, z: q.z };
          const yp = yawPitchTo(eye, { x: st.x, y: st.y + 0.9, z: st.z });
          const shot = focusShot({ req: { kind: 'npc', npcId: npc.id }, state: sim.state, layout: sim.layout, eye: { ...eye, yaw: yp.yaw, pitch: yp.pitch, fov: 72 }, fov: 72, aspect: 16 / 9, viewWidth: 1920 })!;
          expect(shot).toBeTruthy();
          if (shot.fallback) continue;
          n++;
          expect(besideLowProp(sim.layout, shot.pose), `${kind} ${a} ${r}`).toBe(false);
        }
      }
    }
    expect(n).toBeGreaterThan(20);
  });
});

describe('aviso de hablar', () => {
  it('se coloca con la altura en pantalla de las patas del gatito (igual que la proyección de la cámara)', () => {
    const cam = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 100);
    cam.position.set(2, 1.8, -3);
    cam.rotation.set(-0.2, 0.7, 0.03, 'YXZ');
    cam.updateMatrixWorld(true);
    const dir = cam.getWorldDirection(new THREE.Vector3());
    for (const [d, up, side] of [[2, -0.8, 0.3], [5, -1.4, -0.6], [9, 0.5, 1]] as const) {
      const p = cam.position.clone().addScaledVector(dir, d).add(new THREE.Vector3(side, up, 0));
      const ndc = p.clone().project(cam);
      expect(screenY(cam, p)).toBeCloseTo((1 - ndc.y) / 2, 5);
    }
    // Detrás de la cámara no hay sitio.
    expect(screenY(cam, cam.position.clone().addScaledVector(dir, -2))).toBeNull();
  });
});
