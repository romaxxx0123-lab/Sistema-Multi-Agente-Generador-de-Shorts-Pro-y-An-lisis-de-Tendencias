/**
 * Charla con un habitante (`Simulation.holdNpc`): mientras la interfaz del diálogo la renueva, el
 * gatito se queda quieto mirando al jugador; al acabar sigue con lo suyo. Lo urgente no espera.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';

function walker(sim: Simulation) {
  // Avanza hasta que algún habitante esté andando por una ruta.
  for (let i = 0; i < 4000; i++) {
    const n = sim.state.npcs.find((x) => x.path.length > 2 && x.activity !== 'sleeping');
    if (n) return n;
    sim.tick(0.25);
  }
  return null;
}

describe('holdNpc', () => {
  it('el habitante se para y mira al jugador mientras dura la charla, y luego sigue su ruta', () => {
    const sim = Simulation.newGame(3);
    const npc = walker(sim);
    expect(npc).not.toBeNull();
    const n = npc!;
    const before = { ...n.pos };
    const pathLen = n.path.length;
    expect(sim.holdNpc(n.id, 2)).toBe(true);
    // 1,5 min de los 2 que dura la espera.
    for (let i = 0; i < 6; i++) sim.tick(0.25);
    expect(Math.hypot(n.pos.x - before.x, n.pos.z - before.z)).toBeLessThan(1e-6);
    expect(n.path.length).toBe(pathLen);
    const p = sim.state.player.pos;
    const yaw = Math.atan2(-(p.x - n.pos.x), -(p.z - n.pos.z));
    expect(Math.abs(Math.atan2(Math.sin(n.yaw - yaw), Math.cos(n.yaw - yaw)))).toBeLessThan(1e-6);
    // Sin renovar, la espera caduca y vuelve a andar.
    for (let i = 0; i < 40 && Math.hypot(n.pos.x - before.x, n.pos.z - before.z) < 0.05; i++) sim.tick(0.25);
    expect(Math.hypot(n.pos.x - before.x, n.pos.z - before.z)).toBeGreaterThan(0.05);
  });

  it('no retiene a quien no está a bordo ni a quien no existe', () => {
    const sim = Simulation.newGame(4);
    expect(sim.holdNpc('nadie', 2)).toBe(false);
    const n = sim.state.npcs[0]!;
    n.activity = 'sleeping';
    expect(sim.holdNpc(n.id, 2)).toBe(false);
  });

  it('no se guarda con la partida', () => {
    const sim = Simulation.newGame(5);
    const n = sim.state.npcs[0]!;
    sim.holdNpc(n.id, 5);
    expect(JSON.stringify(sim.state)).not.toContain('holds');
  });
});

describe('holdNpc(id, 0) suelta la espera (al echar a andar tras la charla o al dejar de mirarle)', () => {
  it('el habitante retenido vuelve a andar en el siguiente paso', () => {
    const sim = Simulation.newGame(3);
    const n = walker(sim)!;
    expect(n).not.toBeNull();
    sim.holdNpc(n.id, 2);
    for (let i = 0; i < 2; i++) sim.tick(0.25);
    const before = { ...n.pos };
    sim.holdNpc(n.id, 0);
    for (let i = 0; i < 12 && Math.hypot(n.pos.x - before.x, n.pos.z - before.z) < 0.05; i++) sim.tick(0.25);
    expect(Math.hypot(n.pos.x - before.x, n.pos.z - before.z)).toBeGreaterThan(0.05);
  });
});
