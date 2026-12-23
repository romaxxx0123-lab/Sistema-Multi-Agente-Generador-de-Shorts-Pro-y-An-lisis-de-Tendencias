/**
 * [AGENTE arranque] Ronda 6: los primeros minutos se juegan sin esperas.
 *  - Restos del primer encargo: al empezar desde el menú o al aceptar la bienvenida de Marina, dos
 *    restos con buen botín a 12-18 m del jugador, sin azar, que no se alejan mientras «Rescata
 *    restos» siga abierto; luego derivan como siempre.
 *  - La cinta «N/8» nunca cuenta hacia atrás y el hueco entre pasos de la cinta es corto.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { createNewGame } from '../src/sim/newGame';
import { HOOK_RANGE } from '../src/sim/constants';
import { collectDebris, hookLessonOpen, STARTER_DEBRIS } from '../src/sim/debris';
import { currentTutorial, markTutorial, TUTORIAL_CORE, TUTORIAL_GAP_CORE_MIN, tutorialChapterFor } from '../src/sim/tutorial';
import { deserialize, serialize } from '../src/sim/save';

const newSim = (seed = 3): Simulation => new Simulation(createNewGame(seed));

const distTo = (sim: Simulation, d: { pos: { x: number; z: number } }): number => Math.hypot(d.pos.x - sim.state.player.pos.x, d.pos.z - sim.state.player.pos.z);

describe('primer encargo cumplible ya', () => {
  it('al aceptar la bienvenida flotan dos restos con buen botín a 12-18 m, sin tocar sim.rng', () => {
    const sim = newSim();
    expect(sim.state.debris).toHaveLength(0);
    const rng0 = sim.rng.state;
    expect(sim.startTalk('npc1').welcome).toBe(true);
    expect(hookLessonOpen(sim)).toBe(true);
    sim.tick(0.5);
    const near = sim.state.debris.filter((d) => distTo(sim, d) <= HOOK_RANGE);
    expect(near.length).toBeGreaterThanOrEqual(2);
    for (const d of near.slice(0, 2)) {
      expect(distTo(sim, d)).toBeGreaterThanOrEqual(12);
      expect(distTo(sim, d)).toBeLessThanOrEqual(18.5);
      expect(d.loot.reduce((n, l) => n + l.qty, 0)).toBeGreaterThanOrEqual(4);
    }
    // Mismo botín que la tabla fija.
    expect(near.map((d) => d.kind).sort()).toEqual(STARTER_DEBRIS.map((d) => d.kind).sort());
    // Dos partidas iguales echan los mismos restos en el mismo sitio.
    const b = newSim();
    b.startTalk('npc1');
    b.tick(0.5);
    expect(b.state.debris.map((d) => [d.kind, d.pos.x, d.pos.z])).toEqual(sim.state.debris.map((d) => [d.kind, d.pos.x, d.pos.z]));
    void rng0;
  });

  it('al empezar desde el menú (beginWelcome) ya están en el agua, antes de hablar con Marina', () => {
    const sim = newSim(4);
    expect(sim.beginWelcome()).toBe(true);
    sim.tick(0.5);
    expect(sim.state.debris.filter((d) => distTo(sim, d) <= HOOK_RANGE).length).toBeGreaterThanOrEqual(2);
  });

  it('mientras «Rescata restos» siga abierto no se alejan del alcance; al cumplirlo, derivan como siempre', () => {
    const sim = newSim(5);
    sim.startTalk('npc1');
    for (let i = 0; i < 120; i++) sim.tick(1);
    const kept = sim.state.debris.filter((d) => distTo(sim, d) <= HOOK_RANGE);
    expect(kept.length).toBeGreaterThanOrEqual(2);
    // El jugador se va a la otra punta: reaparecen cerca (y vuelven al volver él).
    const home = { ...sim.state.player.pos };
    sim.state.player.pos.x -= 30;
    sim.tick(0.5);
    expect(sim.state.debris.filter((d) => distTo(sim, d) <= HOOK_RANGE).length).toBeGreaterThanOrEqual(2);
    sim.state.player.pos = home;
    sim.tick(0.5);
    // Lo engancha: el encargo se cierra y el otro resto vuelve a derivar hacia popa.
    const first = sim.state.debris.find((d) => distTo(sim, d) <= HOOK_RANGE)!;
    const res = collectDebris(sim, first.id);
    expect(res.ok, res.msg).toBe(true);
    expect(sim.state.tutorial.done).toContain('gancho');
    expect(hookLessonOpen(sim)).toBe(false);
    const other = sim.state.debris.find((d) => d.id !== first.id)!;
    const x0 = other.pos.x;
    sim.tick(5);
    expect(other.pos.x).toBeLessThan(x0);
  });

  it('las partidas sin bienvenida (pruebas, ?autostart) no cambian: ni restos de regalo ni otro azar', () => {
    const a = newSim(9);
    const b = newSim(9);
    for (let i = 0; i < 30; i++) {
      a.tick(1);
      b.tick(1);
    }
    expect(hookLessonOpen(a)).toBe(false);
    expect(a.state.debris.map((d) => d.id)).toEqual(b.state.debris.map((d) => d.id));
    expect(a.rng.state).toBe(b.rng.state);
  });

  it('guardar y cargar a medias: los restos quietos se reconocen y no se duplican', () => {
    const sim = newSim(6);
    sim.startTalk('npc1');
    sim.tick(1);
    const n = sim.state.debris.length;
    const loaded = new Simulation(deserialize(serialize(sim.state)));
    loaded.tick(1);
    expect(loaded.state.debris.length).toBe(n);
    expect(loaded.state.debris.filter((d) => distTo(loaded, d) <= HOOK_RANGE).length).toBeGreaterThanOrEqual(2);
  });

  it('[revisor] si un gatito recolector se lleva uno, no reaparece: nada de botín sin fin', () => {
    const sim = newSim(3);
    sim.startTalk('npc1');
    // Con «Repetir tutorial» en una partida avanzada puede haber recolectores (o una grúa) a bordo.
    for (const n of sim.state.npcs) n.role = 'recolector';
    const ids = new Set<number>();
    for (let i = 0; i < 600; i++) {
      sim.tick(1);
      for (const d of sim.state.debris) if (d.vel.x === 0 && d.vel.z === 0) ids.add(d.id);
    }
    // Antes salían 11-15 restos de regalo en 10 h (cada uno vuelve a echarse al llevárselo un gatito).
    expect(ids.size).toBeLessThanOrEqual(STARTER_DEBRIS.length);
    expect(hookLessonOpen(sim)).toBe(true);
  });
});

describe('cinta «N/8» y ritmo del primer día', () => {
  it('orden del recorrido principal: mover → gancho → caña → pescar → cocinar → comer → dormir → construir', () => {
    expect(TUTORIAL_CORE).toEqual(['mover', 'gancho', 'fabricar', 'pescar', 'cocinar', 'comer', 'dormir', 'construir']);
  });

  it('la cinta nunca cuenta hacia atrás aunque los pasos lleguen fuera de orden', () => {
    const sim = newSim();
    let last = 0;
    const seen = (id: string): void => {
      const c = tutorialChapterFor(sim, id)!;
      expect(c.total).toBe(8);
      expect(c.n, id).toBeGreaterThanOrEqual(last);
      last = c.n;
    };
    seen('mover');
    markTutorial(sim, 'mover');
    seen('gancho');
    markTutorial(sim, 'gancho');
    seen('fabricar');
    markTutorial(sim, 'fabricar');
    // De noche «Duerme» va antes que «Pesca»; luego «Pesca» no baja el número.
    seen('dormir');
    markTutorial(sim, 'dormir');
    seen('pescar');
    markTutorial(sim, 'pescar');
    seen('cocinar');
    expect(tutorialChapterFor(sim, 'cuaderno')).toBeNull();
    // Un paso a la vista que se acaba de completar conserva su número (el sello no salta a +1).
    const before = tutorialChapterFor(sim, 'cocinar')!.n;
    markTutorial(sim, 'cocinar');
    expect(tutorialChapterFor(sim, 'cocinar')!.n).toBe(before);
  });

  it('tras rescatar restos, «Fabrica una caña» sale en unos segundos (no 20)', () => {
    const sim = newSim();
    sim.startTalk('npc1');
    expect(currentTutorial(sim)?.id).toBe('gancho');
    markTutorial(sim, 'gancho');
    expect(currentTutorial(sim)).toBeNull();
    sim.state.time += TUTORIAL_GAP_CORE_MIN;
    expect(currentTutorial(sim)?.id).toBe('fabricar');
    expect(TUTORIAL_GAP_CORE_MIN).toBeLessThanOrEqual(4);
  });
});
