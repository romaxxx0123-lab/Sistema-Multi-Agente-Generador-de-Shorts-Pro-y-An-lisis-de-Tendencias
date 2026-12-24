/**
 * Lo que tu gatito lleva en la pata en tercera persona: cualquier objeto de la barra rápida se ve (no solo
 * las herramientas), a escala de juguete, agarrado a la pata, sin meterse en el suelo, la cabezota ni la
 * barriga, quieto y andando; con su contorno de tinta; y se guarda al dormir, celebrar o charlar.
 */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { ITEMS } from '../src/data/items';
import { preloadModels } from '../src/render/assets';
import { heldGeometry, itemOfTool, rigToolGeometry } from '../src/render/heldItem';
import { PlayerAvatar, type AvatarPose } from '../src/render/PlayerAvatar';

beforeAll(async () => {
  await preloadModels();
});

const POSE: AvatarPose = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, onGround: true, sleeping: false, tool: null, action: 'idle', clothing: null };
const poseFor = (id: string, extra: Partial<AvatarPose> = {}): AvatarPose => ({ ...POSE, tool: ITEMS[id]!.tool ?? null, item: id, ...extra });
const run = (av: PlayerAvatar, p: AvatarPose, secs: number, each?: () => void): void => {
  for (let t = 0; t < secs; t += 1 / 30) {
    av.update(p, 1 / 30, true);
    each?.();
  }
};
const toolOf = (av: PlayerAvatar): THREE.Mesh => av.rig.root.getObjectByName('herramienta') as THREE.Mesh;

/** Vértices del objeto en el mundo (uno de cada `step`). */
function verts(mesh: THREE.Mesh, fn: (v: THREE.Vector3) => void, step = 7): void {
  mesh.updateWorldMatrix(true, false);
  const p = mesh.geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i += step) fn(v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld));
}

describe('objeto en la pata (tercera persona)', () => {
  it('todos los objetos se ven en la pata, grandes y sin atravesar suelo, cabeza ni barriga', () => {
    const av = new PlayerAvatar(new THREE.Group());
    const bad: string[] = [];
    for (const id of Object.keys(ITEMS)) {
      for (const speed of [0, 2.2]) {
        run(av, poseFor(id, { speed }), 0.7);
        const mesh = toolOf(av);
        expect(mesh.visible, id).toBe(true);
        expect(mesh.geometry.getAttribute('position').count, id).toBeGreaterThan(100);
        if (id === 'cana') continue; // al hombro: tests/render_visual.test.ts y pesca_pose.test.ts
        const box = new THREE.Box3();
        let floor = Infinity;
        let inHead = 0;
        let inBelly = 0;
        let n = 0;
        const paw = mesh.parent!.getWorldPosition(new THREE.Vector3());
        let touch = Infinity;
        run(av, poseFor(id, { speed }), 0.5, () => {
          mesh.parent!.getWorldPosition(paw);
          verts(mesh, (v) => {
            box.expandByPoint(v);
            floor = Math.min(floor, v.y);
            touch = Math.min(touch, v.distanceTo(paw));
            n++;
            // Cabezota (bola de 33 cm a 1,05 m) y tronco (elipsoide de 20 × 24 × 18 cm a 0,5 m).
            if (Math.hypot(v.x, v.y - 1.05, v.z) < 0.33) inHead++;
            if (Math.hypot(v.x / 0.2, (v.y - 0.5) / 0.24, v.z / 0.18) < 1) inBelly++;
          });
        });
        const size = box.getSize(new THREE.Vector3());
        if (floor < 0.02) bad.push(`${id} (${speed}): baja a ${floor.toFixed(2)} m`);
        if (touch > 0.12) bad.push(`${id} (${speed}): a ${touch.toFixed(2)} m de la pata`);
        if (inHead / n > 0.005) bad.push(`${id} (${speed}): en la cabeza ${((inHead / n) * 100).toFixed(1)} %`);
        if (inBelly / n > 0.02) bad.push(`${id} (${speed}): en la barriga ${((inBelly / n) * 100).toFixed(1)} %`);
        if (Math.max(size.x, size.y, size.z) < 0.14) bad.push(`${id}: pequeño (${size.toArray().map((x) => x.toFixed(2)).join(' × ')})`);
      }
    }
    expect(bad).toEqual([]);
    av.dispose?.();
  }, 60_000);

  it('lleva contorno de tinta con la misma geometría, y se guarda en la charla, al dormir y sin objeto', () => {
    const av = new PlayerAvatar(new THREE.Group());
    run(av, poseFor('agua_potable'), 0.3);
    const mesh = toolOf(av);
    const ink = mesh.getObjectByName('contorno-herramienta') as THREE.Mesh;
    expect(ink.geometry).toBe(mesh.geometry);
    expect(mesh.geometry).toBe(heldGeometry('agua_potable'));
    expect(mesh.geometry.getAttribute('outlineNormal')).toBeTruthy();
    for (const p of [{ stowTool: true }, { sleeping: true }, { item: null }] as Partial<AvatarPose>[]) {
      run(av, poseFor('agua_potable', p), 0.2);
      expect(mesh.visible, JSON.stringify(p)).toBe(false);
    }
    run(av, poseFor('agua_potable'), 0.2);
    expect(mesh.visible).toBe(true);
    av.dispose?.();
  });

  it('usar el martillo sigue el clip (el objeto va con la pata) y al acabar vuelve a la postura de llevar', () => {
    const av = new PlayerAvatar(new THREE.Group());
    const head = (): THREE.Vector3 => toolOf(av).localToWorld(new THREE.Vector3(0, 0.27, 0));
    run(av, poseFor('martillo'), 1);
    const rest = head().y;
    let lo = Infinity;
    let hi = -Infinity;
    run(av, poseFor('martillo', { action: 'hammer' }), 1.2, () => {
      const y = head().y;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    });
    expect(hi - lo).toBeGreaterThan(0.25);
    run(av, poseFor('martillo'), 1.2);
    expect(Math.abs(head().y - rest)).toBeLessThan(0.06);
    av.dispose?.();
  });

  it('los habitantes usan los mismos modelos en sus herramientas', () => {
    for (const t of ['martillo', 'llave', 'gancho', 'cana', 'cubo', 'cubo_lleno'] as const) {
      expect(itemOfTool(t), t).not.toBeNull();
      expect(rigToolGeometry(t)!.getAttribute('position').count / 3, t).toBeGreaterThan(900);
    }
    expect(rigToolGeometry('libro')).toBeNull();
  });
});
