/**
 * Los gatitos no se plantan en medio: un habitante parado, de pie (trabajando o esperando), que
 * tiene al jugador encima y en su camino da un pasito a un lado libre y sigue con lo suyo. El
 * cocinero no se queda en el punto de uso del fogón. Sin azar: el lado sale de la geometría.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { isOnReachableNav, STOVE_CLEAR_RANGE, YIELD_NEAR } from '../src/sim/npc';
import type { NpcState, Vec3 } from '../src/sim/types';

/** Pasillo de la cubierta (4 nodos de ancho en z, largo en x) en el barco inicial. */
const PASILLO: Vec3 = { x: -12.25, y: 3.2, z: -5.25 };
/** Punto de uso del fogón de la cocina inicial (el que usa el jugador para abrir la cocina). */
const FOGON: Vec3 = { x: -10.25, y: 3.2, z: 6.75 };

const hdist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);

/** Distancia al acceso del fogón: el tramo entre su punto de uso y el mueble (ahí lo taparía). */
function stoveAccessDist(sim: Simulation, p: Vec3): number {
  const k = sim.state.ship.modules.find((m) => m.type === 'cocina')!;
  const stove = sim.layout.props.find((q) => q.moduleId === k.id && q.kind === 'fogon')!;
  const bx = stove.x - FOGON.x;
  const bz = stove.z - FOGON.z;
  const t = Math.max(0, Math.min(1, ((p.x - FOGON.x) * bx + (p.z - FOGON.z) * bz) / (bx * bx + bz * bz)));
  return Math.hypot(p.x - (FOGON.x + bx * t), p.z - (FOGON.z + bz * t));
}

/** Pone al habitante de pie en `pos`, con una tarea en curso (fase de acción) de una hora. */
function standAt(sim: Simulation, npc: NpcState, pos: Vec3, kind = 'ocio', data: Record<string, unknown> = {}, activity: NpcState['activity'] = 'idle'): void {
  npc.pos = { ...pos };
  npc.path = [];
  npc.activity = activity;
  npc.task = { kind, targetPos: { ...pos }, until: sim.state.time + 60, data: { phase: 'act', prio: 60, deadline: 1e12, job: 'quieto', ...data } };
}

/** Aparta a los demás habitantes (lejos de la escena, quietos). */
function clearOthers(sim: Simulation, keep: NpcState[], at: Vec3 = { x: 8, y: 3.2, z: 2 }): void {
  let k = 0;
  for (const n of sim.state.npcs) {
    if (keep.includes(n)) continue;
    standAt(sim, n, { x: at.x + k * 0.5, y: at.y, z: at.z });
    k++;
  }
}

/** Jugador en `pos` mirando hacia `to`. */
function playerAt(sim: Simulation, pos: Vec3, to: { x: number; z: number }): void {
  const p = sim.state.player;
  p.pos = { ...pos };
  p.yaw = Math.atan2(-(to.x - pos.x), -(to.z - pos.z));
}

function run(sim: Simulation, seconds: number, each?: () => void): void {
  for (let i = 0; i < Math.round(seconds / 0.05); i++) {
    sim.tick(0.05);
    each?.();
  }
}

describe('apartarse del jugador', () => {
  it('en un pasillo, el gatito parado da un pasito a un lado y sigue con lo suyo', () => {
    const sim = Simulation.newGame(1);
    const n = sim.state.npcs[0]!;
    standAt(sim, n, PASILLO);
    clearOthers(sim, [n]);
    expect(isOnReachableNav(sim, n.pos)).toBe(true);
    // El jugador viene por el pasillo (+x) y le tiene delante a 0,7 m.
    playerAt(sim, { x: PASILLO.x - 0.7, y: PASILLO.y, z: PASILLO.z }, PASILLO);
    const task = n.task;
    run(sim, 2, () => expect(isOnReachableNav(sim, n.pos)).toBe(true));
    const moved = hdist(n.pos, PASILLO);
    expect(moved).toBeGreaterThan(0.45);
    expect(moved).toBeLessThan(0.8);
    // Se ha apartado de la línea por la que avanza el jugador y no se le ha acercado.
    expect(Math.abs(n.pos.z - PASILLO.z)).toBeGreaterThan(0.4);
    expect(hdist(n.pos, sim.state.player.pos)).toBeGreaterThan(0.7);
    // Sigue con la misma tarea, ya quieto.
    expect(n.task).toBe(task);
    expect(n.activity).not.toBe('walking');
    // No oscila: con el jugador ahí parado no vuelve ni da más pasos.
    const after = { ...n.pos };
    run(sim, 3);
    expect(hdist(n.pos, after)).toBeLessThan(1e-6);
  });

  it('se aparta también si el jugador lleva un rato rozándole aunque no le mire', () => {
    const sim = Simulation.newGame(1);
    const n = sim.state.npcs[0]!;
    standAt(sim, n, PASILLO);
    clearOthers(sim, [n]);
    // Pegado de lado (0,65 m) mirando a otra parte: tras ~0,4 s, pasito.
    playerAt(sim, { x: PASILLO.x - 0.65, y: PASILLO.y, z: PASILLO.z }, { x: PASILLO.x - 5, z: PASILLO.z });
    run(sim, 0.25);
    expect(hdist(n.pos, PASILLO)).toBeLessThan(1e-6);
    run(sim, 1.5);
    expect(hdist(n.pos, PASILLO)).toBeGreaterThan(0.45);
  });

  it('no se aparta si el jugador está lejos', () => {
    const sim = Simulation.newGame(1);
    const n = sim.state.npcs[0]!;
    standAt(sim, n, PASILLO);
    clearOthers(sim, [n]);
    playerAt(sim, { x: PASILLO.x - (YIELD_NEAR + 0.4), y: PASILLO.y, z: PASILLO.z }, PASILLO);
    run(sim, 2);
    expect(hdist(n.pos, PASILLO)).toBeLessThan(1e-6);
  });

  it('no se aparta sentado, durmiendo ni en una charla (con otro gatito o contigo)', () => {
    const cases: { name: string; setup: (sim: Simulation, n: NpcState, o: NpcState) => void; still: (n: NpcState) => boolean }[] = [
      {
        name: 'sentado',
        setup: (sim, n) => standAt(sim, n, PASILLO, 'ocio', { seated: true }),
        still: () => true,
      },
      {
        name: 'durmiendo',
        setup: (sim, n) => {
          sim.state.time = 23 * 60; // de noche, para que no se despierte
          standAt(sim, n, PASILLO, 'dormir', { job: undefined, bed: false }, 'sleeping');
        },
        still: (n) => n.activity === 'sleeping',
      },
      {
        name: 'charlando con otro',
        setup: (sim, n, o) => {
          standAt(sim, n, PASILLO, 'charlar', { job: undefined, partner: o.id, lead: true }, 'socializing');
          standAt(sim, o, { x: PASILLO.x + 1, y: PASILLO.y, z: PASILLO.z }, 'charlar', { job: undefined, partner: n.id }, 'socializing');
        },
        still: (n) => n.activity === 'socializing',
      },
      {
        name: 'hablando contigo',
        setup: (sim, n) => {
          standAt(sim, n, PASILLO);
          expect(sim.holdNpc(n.id, 5)).toBe(true);
        },
        still: () => true,
      },
    ];
    for (const c of cases) {
      const sim = Simulation.newGame(1);
      const [n, o] = [sim.state.npcs[0]!, sim.state.npcs[1]!];
      c.setup(sim, n, o);
      clearOthers(sim, [n, o]);
      playerAt(sim, { x: PASILLO.x - 0.7, y: PASILLO.y, z: PASILLO.z }, PASILLO);
      for (let i = 0; i < 20 && c.still(n); i++) {
        sim.tick(0.05);
        expect(hdist(n.pos, PASILLO), c.name).toBeLessThan(1e-6);
      }
      expect(c.still(n), c.name).toBe(true);
    }
  });

  it('mismo resultado con la misma semilla (y sin tocar el azar de la partida)', () => {
    const play = () => {
      const sim = Simulation.newGame(7);
      const n = sim.state.npcs[0]!;
      standAt(sim, n, PASILLO);
      clearOthers(sim, [n]);
      const trace: string[] = [];
      // El jugador cruza el pasillo andando hacia el gatito.
      for (let i = 0; i < 60; i++) {
        playerAt(sim, { x: PASILLO.x - 1.5 + i * 0.03, y: PASILLO.y, z: PASILLO.z + 0.05 }, { x: PASILLO.x + 5, z: PASILLO.z + 0.05 });
        const rng = sim.rng.state;
        sim.tick(0.05);
        trace.push(`${n.pos.x.toFixed(4)},${n.pos.z.toFixed(4)},${n.activity}`);
        // El pasito no consume azar: el estado del generador solo cambia si lo hacen otras cosas.
        if (rng !== sim.rng.state) trace.push(`rng@${i}`);
      }
      return { trace, rng: sim.rng.state, moved: hdist(n.pos, PASILLO) };
    };
    const a = play();
    const b = play();
    expect(a.trace).toEqual(b.trace);
    expect(a.rng).toBe(b.rng);
    expect(a.moved).toBeGreaterThan(0.45);
  });

  it('no atraviesa paredes ni muebles: siempre pisa la rejilla y se mueve a la vista', () => {
    // Junto a la pared del pasillo y en la cocina (entre muebles), con el jugador llegando de 8 lados.
    const spots: Vec3[] = [
      { x: -12.25, y: 3.2, z: -6.25 },
      { x: -12.25, y: 3.2, z: -4.75 },
      { x: -11.25, y: 3.2, z: 6.75 },
    ];
    let stepped = 0;
    for (const at of spots) {
      for (let k = 0; k < 8; k++) {
        const sim = Simulation.newGame(1);
        const n = sim.state.npcs[0]!;
        if (!isOnReachableNav(sim, at)) continue;
        standAt(sim, n, at);
        clearOthers(sim, [n]);
        const a = (k / 8) * Math.PI * 2;
        playerAt(sim, { x: at.x + Math.cos(a) * 0.65, y: at.y, z: at.z + Math.sin(a) * 0.65 }, at);
        const start = sim.nav.locate(n.pos)!;
        run(sim, 1.5, () => expect(isOnReachableNav(sim, n.pos), `${at.x},${at.z} k=${k}`).toBe(true));
        const end = sim.nav.locate(n.pos)!;
        expect(end, `${at.x},${at.z} k=${k}`).not.toBeNull();
        expect(sim.nav.lineOfSight(start, end), `${at.x},${at.z} k=${k}`).toBe(true);
        expect(hdist(n.pos, at)).toBeLessThan(0.8);
        if (hdist(n.pos, at) > 0.4) stepped++;
      }
    }
    // Se ha apartado en buena parte de los casos (en el resto no había hueco a un lado).
    expect(stepped).toBeGreaterThan(8);
  });
});

describe('el fogón queda libre', () => {
  function cook(sim: Simulation): NpcState {
    return sim.state.npcs.find((n) => n.role === 'cocinero')!;
  }

  it('el cocinero que no cocina no espera en el punto de uso del fogón: se pone a un lado', () => {
    const sim = Simulation.newGame(1);
    const c = cook(sim);
    standAt(sim, c, FOGON);
    clearOthers(sim, [c]);
    playerAt(sim, { x: 2, y: 3.2, z: -2 }, { x: 0, z: 0 });
    run(sim, 3, () => expect(isOnReachableNav(sim, c.pos)).toBe(true));
    expect(hdist(c.pos, FOGON)).toBeGreaterThan(0.45);
    // Sigue cerca del fogón (a su alcance), esperando.
    expect(hdist(c.pos, FOGON)).toBeLessThan(2);
    expect(c.task?.kind).toBe('ocio');
    expect(c.activity).not.toBe('walking');
    expect(stoveAccessDist(sim, c.pos)).toBeGreaterThan(0.5);
  });

  it('con el jugador llegando a la cocina, quien espera en el punto de uso se aparta sin ponerse delante del fogón', () => {
    // El punto de uso de esta cocina es un rincón de un nodo con salida solo hacia -x: el jugador
    // llega por la zona abierta (más allá, en -z) sin cerrarle esa salida.
    const sim = Simulation.newGame(1);
    const c = cook(sim);
    standAt(sim, c, FOGON);
    clearOthers(sim, [c]);
    playerAt(sim, { x: FOGON.x - 1, y: FOGON.y, z: FOGON.z - 1.25 }, FOGON);
    run(sim, 3, () => expect(isOnReachableNav(sim, c.pos)).toBe(true));
    expect(hdist(c.pos, FOGON)).toBeGreaterThan(0.45);
    expect(stoveAccessDist(sim, c.pos)).toBeGreaterThan(0.5);
  });

  it('cocinando a un lado, en el pasillo que lleva al fogón, se aparta del paso y nunca hacia el fogón', () => {
    // Su sitio de trabajo (-11,25; 6,75) está en el único acceso al rincón del punto de uso.
    const sim = Simulation.newGame(1);
    const c = cook(sim);
    const k = sim.state.ship.modules.find((m) => m.type === 'cocina')!;
    const side: Vec3 = { x: -11.25, y: 3.2, z: 6.75 };
    standAt(sim, c, side, 'trabajar', { job: 'cocinar', anim: 'cocinar', prio: 30 }, 'working');
    c.task!.targetModuleId = k.id;
    clearOthers(sim, [c]);
    // El jugador entra al rincón (+x) camino del fogón y la tiene delante.
    playerAt(sim, { x: side.x - 0.7, y: side.y, z: side.z }, FOGON);
    run(sim, 2, () => expect(isOnReachableNav(sim, c.pos)).toBe(true));
    expect(hdist(c.pos, side)).toBeGreaterThan(0.45);
    expect(hdist(c.pos, FOGON)).toBeGreaterThanOrEqual(hdist(side, FOGON) - 1e-6);
    expect(stoveAccessDist(sim, c.pos)).toBeGreaterThan(0.5);
    expect((c.task?.data as { job?: string }).job).toBe('cocinar');
    // Llegando desde la zona abierta (-z), algo escorado hacia el fogón: el hueco más apartado de
    // su camino sería el fondo del rincón, junto al punto de uso; ahí no se mete.
    const sim2 = Simulation.newGame(1);
    const c2 = cook(sim2);
    standAt(sim2, c2, side, 'trabajar', { job: 'cocinar', anim: 'cocinar', prio: 30 }, 'working');
    c2.task!.targetModuleId = k.id;
    clearOthers(sim2, [c2]);
    playerAt(sim2, { x: side.x - 0.2, y: side.y, z: side.z - 0.7 }, { x: side.x - 0.2, z: side.z + 5 });
    run(sim2, 2, () => expect(hdist(c2.pos, FOGON)).toBeGreaterThanOrEqual(hdist(side, FOGON) - 1e-6));
  });

  it('si está cocinando en el punto de uso, se aparta cuando el jugador va a usar el fogón', () => {
    const sim = Simulation.newGame(1);
    const c = cook(sim);
    const k = sim.state.ship.modules.find((m) => m.type === 'cocina')!;
    const cooking = { job: 'cocinar', anim: 'cocinar', prio: 30 };
    standAt(sim, c, FOGON, 'trabajar', cooking, 'working');
    c.task!.targetModuleId = k.id;
    clearOthers(sim, [c]);
    // Jugador lejos: sigue cocinando donde está.
    playerAt(sim, { x: 2, y: 3.2, z: -2 }, { x: 0, z: 0 });
    run(sim, 1);
    expect(hdist(c.pos, FOGON)).toBeLessThan(1e-6);
    // Cerca pero sin llegar al fogón (1,5 m del punto de uso): tampoco se mueve.
    playerAt(sim, { x: FOGON.x + 0.25, y: FOGON.y, z: FOGON.z - 1.5 }, FOGON);
    run(sim, 1);
    expect(hdist(c.pos, FOGON)).toBeLessThan(1e-6);
    // El jugador se acerca al fogón (a menos de STOVE_CLEAR_RANGE del punto de uso, sin rozarle).
    playerAt(sim, { x: FOGON.x + 0.25, y: FOGON.y, z: FOGON.z - (STOVE_CLEAR_RANGE - 0.15) }, FOGON);
    run(sim, 2, () => expect(isOnReachableNav(sim, c.pos)).toBe(true));
    expect(hdist(c.pos, FOGON)).toBeGreaterThan(0.45);
    expect(stoveAccessDist(sim, c.pos)).toBeGreaterThan(0.5);
    expect(c.task?.kind).toBe('trabajar');
    expect((c.task?.data as { job?: string }).job).toBe('cocinar');
  });
});
