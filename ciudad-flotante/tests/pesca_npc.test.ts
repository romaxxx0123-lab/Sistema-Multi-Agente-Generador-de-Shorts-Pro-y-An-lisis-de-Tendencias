// Los gatitos de la tripulación que pescan sujetan la caña como tu gatito (la capa `RodPoser`):
// inclinada sobre la borda hacia el corcho, no vertical como un palo de bandera, y el sedal cuelga
// con comba de la punta hasta el agua.
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { preloadModels } from '../src/render/assets';
import { NpcView } from '../src/render/NpcView';
import { createNewGame } from '../src/sim/newGame';
import { deckHalfWidthAt } from '../src/render/ship/hull';

beforeAll(async () => {
  await preloadModels();
});

function rodElevation(rod: THREE.Object3D): number {
  rod.updateWorldMatrix(true, false);
  const a = rod.localToWorld(new THREE.Vector3(0, 0, 0));
  const b = rod.localToWorld(new THREE.Vector3(0, 0.13, -1.95));
  const d = b.sub(a).normalize();
  return (Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) * 180) / Math.PI;
}

describe('pesca: los gatitos de la tripulación', () => {
  it('sujetan la caña inclinada hacia el corcho y el sedal cuelga con comba', () => {
    const st = createNewGame(1);
    const n = st.npcs.find((o) => o.awayUntil === null && o.activity !== 'away')!;
    // De pie junto a la borda de estribor, mirando al agua (+z).
    n.pos = { x: 0, y: n.pos.y, z: deckHalfWidthAt(0, st.ship.length, st.ship.width) - 0.5 };
    n.path = [];
    n.yaw = Math.PI;
    n.activity = 'working';
    n.task = { kind: 'work', until: 1e9, data: { job: 'pescar', anim: 'pescar', faceYaw: Math.PI } } as never;
    const root = new THREE.Group();
    const v = new NpcView(root);
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
    camera.position.set(4, n.pos.y + 1.6, n.pos.z - 4);
    camera.lookAt(n.pos.x, n.pos.y + 1, n.pos.z);
    camera.updateMatrixWorld(true);
    for (let i = 0; i < 90; i++) v.sync(st, 1 / 60, null, camera);
    const obj = v.objectOf(n.id)!;
    const rod = obj.getObjectByName('herramienta')!;
    expect(rod.visible).toBe(true);
    const e = rodElevation(rod);
    // Como tu gatito esperando: inclinada 30-55° sobre la horizontal, hacia el agua.
    expect(e).toBeGreaterThan(30);
    expect(e).toBeLessThan(55);
    const tipW = rod.localToWorld(new THREE.Vector3(0, 0.13, -1.95));
    const baseW = rod.localToWorld(new THREE.Vector3(0, 0, 0));
    expect(root.worldToLocal(tipW).z).toBeGreaterThan(root.worldToLocal(baseW).z + 0.6);
    const line = root.getObjectByName('sedal') as THREE.Line;
    expect(line?.visible).toBe(true);
    const pos = line.geometry.getAttribute('position') as THREE.BufferAttribute;
    expect(pos.count).toBeGreaterThan(8);
    // Comba: el punto medio queda por debajo de la recta punta→corcho.
    const mid = Math.floor(pos.count / 2);
    const chordY = (pos.getY(0) + pos.getY(pos.count - 1)) / 2;
    expect(pos.getY(mid)).toBeLessThan(chordY - 0.15);
    for (let i = 0; i < pos.count; i++) expect(Number.isFinite(pos.getY(i))).toBe(true);
  });

  it('al dejar de pescar, la capa se va y la caña vuelve a la pose del clip', () => {
    const st = createNewGame(1);
    const n = st.npcs.find((o) => o.awayUntil === null && o.activity !== 'away')!;
    n.pos = { x: 0, y: n.pos.y, z: deckHalfWidthAt(0, st.ship.length, st.ship.width) - 0.5 };
    n.path = [];
    n.yaw = Math.PI;
    n.activity = 'working';
    n.task = { kind: 'work', until: 1e9, data: { job: 'pescar', anim: 'pescar', faceYaw: Math.PI } } as never;
    const root = new THREE.Group();
    const v = new NpcView(root);
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
    camera.position.set(4, n.pos.y + 1.6, n.pos.z - 4);
    camera.lookAt(n.pos.x, n.pos.y + 1, n.pos.z);
    camera.updateMatrixWorld(true);
    for (let i = 0; i < 60; i++) v.sync(st, 1 / 60, null, camera);
    n.activity = 'idle';
    n.task = null as never;
    for (let i = 0; i < 60; i++) v.sync(st, 1 / 60, null, camera);
    const line = root.getObjectByName('sedal') as THREE.Line | undefined;
    expect(line?.visible ?? false).toBe(false);
    const obj = v.objectOf(n.id)!;
    const rod = obj.getObjectByName('herramienta') as THREE.Mesh;
    // Sin caña en la mano (o, si la hubiera, con su geometría normal, no la flexible).
    if (rod.visible) expect(rod.geometry.getAttribute('position').count).toBeGreaterThan(0);
  });
});
