// La pose de pescar del gatito en tercera persona: la caña con las dos patas por delante, inclinada
// hacia el corcho; el latigazo del lanzado; la caña curvada en la pelea; y, al acabar, la pose del clip.
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { preloadModels } from '../src/render/assets';
import { PlayerAvatar, rodBow, type AvatarPose, type RodLook } from '../src/render/PlayerAvatar';

beforeAll(async () => {
  await preloadModels();
});

const POSE: AvatarPose = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, onGround: true, sleeping: false, tool: 'cana', action: 'reel', clothing: null, aiming: true };

/** Corcho en el agua, por delante y algo a la derecha (frente del gatito = −z). */
function look(phase: string, extra: Partial<RodLook> = {}): RodLook {
  return { phase, t: 0, target: new THREE.Vector3(0.8, -2.4, -5), tension: 0, pull: false, jerk: false, fish: false, release: 0.39, ...extra };
}

/** Avanza `secs` a 60 fps con la fase dada (o sin pesca si `lk` es null); llama a `each` en cada paso. */
function run(av: PlayerAvatar, lk: RodLook | null, secs: number, each?: (t: number) => void): void {
  const action = lk && (lk.phase === 'casting' || lk.phase === 'flying') ? 'cast' : 'reel';
  for (let t = 0; t < secs; t += 1 / 60) {
    if (lk) {
      lk.t = t;
      av.setRodLook(lk);
    }
    av.update({ ...POSE, action: lk ? action : 'idle' }, 1 / 60, true);
    each?.(t);
  }
}

const elev = (av: PlayerAvatar): number => (Math.asin(THREE.MathUtils.clamp(av.rodPoser.rodDir.y, -1, 1)) * 180) / Math.PI;

function world(av: PlayerAvatar, name: string): THREE.Vector3 {
  av.object.updateMatrixWorld(true);
  return av.rig.root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
}

describe('pesca: la caña en tercera persona', () => {
  it('la curva de la caña: nula en el mango y en la punta, hacia fuera en medio', () => {
    expect(rodBow(0)).toBe(0);
    expect(Math.abs(rodBow(1))).toBeLessThan(1e-9);
    expect(rodBow(0.5)).toBeGreaterThan(0.1);
  });

  it('esperando: con las dos patas, por delante e inclinada 40-50° hacia el corcho', () => {
    const av = new PlayerAvatar(new THREE.Group());
    run(av, look('waiting'), 1.2);
    expect(av.rodPoser.w).toBeGreaterThan(0.95);
    const e = elev(av);
    expect(e).toBeGreaterThan(36);
    expect(e).toBeLessThan(52);
    const tip = av.rig.rodTip(new THREE.Vector3())!;
    const grip = world(av, 'enganche-tool');
    expect(tip.z).toBeLessThan(-1.2);
    expect(tip.y).toBeGreaterThan(grip.y + 0.8);
    // El agarre, por delante de la barriga; la pata izquierda, sobre la caña (no colgando).
    expect(grip.z).toBeLessThan(-0.1);
    const left = world(av, 'enganche-mano-i');
    expect(left.distanceTo(grip)).toBeLessThan(0.15);
    av.dispose();
  });

  it('lanzando: la caña va atrás por encima del hombro y da el latigazo hacia el agua', () => {
    const av = new PlayerAvatar(new THREE.Group());
    run(av, look('waiting'), 0.6);
    let back = -Infinity;
    let low = Infinity;
    run(av, look('casting'), 0.39, (t) => {
      const tip = av.rig.rodTip(new THREE.Vector3())!;
      if (t < 0.3) back = Math.max(back, tip.z);
      else low = Math.min(low, elev(av));
    });
    // Atrás: la punta pasa por detrás de la cabeza (+z).
    expect(back).toBeGreaterThan(0.2);
    // El latigazo baja la caña por debajo de la pose de espera.
    expect(low).toBeLessThan(32);
    av.dispose();
  });

  it('pegado a la borda: tirando o sacando el pez, la caña no se empina tanto como para atravesar el pasamanos', () => {
    // Con el gatito contra la barandilla (pasamanos a ~0,4 m y 1,1 m de alto), por encima de ~62° el
    // tramo del mango se metía en el pasamanos; esperando pasa por debajo, entre los barrotes.
    const av = new PlayerAvatar(new THREE.Group());
    run(av, look('waiting'), 1);
    let top = 0;
    const each = (): void => {
      top = Math.max(top, elev(av));
    };
    run(av, look('fight', { tension: 0.9, pull: true }), 1, each);
    run(av, look('reeling', { fish: true }), 0.7, each);
    expect(top).toBeLessThan(64);
    av.dispose();
  });

  it('pelea: tirando, la caña se curva hacia el pez y sube; al acabar vuelve la pose del clip', () => {
    const av = new PlayerAvatar(new THREE.Group());
    run(av, look('waiting'), 1);
    const restBend = av.rodPoser.bendAmount;
    const restElev = elev(av);
    run(av, look('fight', { tension: 0.6, pull: true }), 1);
    expect(av.rodPoser.bendAmount).toBeGreaterThan(restBend + 0.2);
    expect(elev(av)).toBeGreaterThan(restElev + 10);
    for (const b of ['columna', 'pecho', 'brazo_d', 'antebrazo_d', 'brazo_i', 'antebrazo_i']) {
      const q = av.rig.root.getObjectByName(b)!.quaternion;
      expect([q.x, q.y, q.z, q.w].every(Number.isFinite)).toBe(true);
    }
    // Sin pesca (como hace la caña al acabar: `setRodLook(null)`), la capa se apaga y la caña ya no se curva.
    av.setRodLook(null);
    for (let i = 0; i < 60; i++) av.update({ ...POSE, action: 'idle', aiming: false }, 1 / 60, true);
    expect(av.rodPoser.w).toBeLessThan(0.02);
    expect(av.rodPoser.bendAmount).toBeLessThan(0.02);
    av.dispose();
  });
});
