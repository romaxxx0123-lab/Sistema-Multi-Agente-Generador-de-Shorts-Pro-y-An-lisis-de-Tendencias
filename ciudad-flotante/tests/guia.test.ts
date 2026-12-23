/**
 * [AGENTE tutorial] Tutorial de verdad (ronda 5): «Comer y beber» solo cuando hace falta, recorrido
 * principal «Tutorial n/8», «Repetir tutorial» sin azar y la ranura de la barra que late.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { createNewGame } from '../src/sim/newGame';
import { addItem } from '../src/sim/inventory';
import { currentTutorial, markTutorial, restartTutorial, tutorialChapter, TUTORIAL_CORE, TUTORIAL_STEPS } from '../src/sim/tutorial';
import { guideSlot, TUT_CARD } from '../src/ui/hud';

const newSim = (seed = 3): Simulation => new Simulation(createNewGame(seed));

describe('«Comer y beber» solo cuando hace falta', () => {
  it('con hambre 73 y sed 64 (el caso del probador) no sale tras el gancho; con hambre de verdad, sí', () => {
    const sim = newSim();
    sim.state.tutorial.done = ['mover', 'gancho', 'cuaderno', 'almacen', 'fabricar'];
    sim.state.time += 30;
    sim.state.player.needs.hunger = 73;
    sim.state.player.needs.thirst = 64;
    expect(currentTutorial(sim)?.id).not.toBe('comer');
    sim.state.player.needs.hunger = 35;
    expect(currentTutorial(sim)?.id).toBe('comer');
    sim.state.player.needs.hunger = 90;
    sim.state.player.needs.thirst = 30;
    expect(currentTutorial(sim)?.id).toBe('comer');
  });

  it('tras cocinar, con el pescado asado encima, toca comerlo (cocinar → comer)', () => {
    const sim = newSim();
    sim.state.tutorial.done = ['mover', 'gancho', 'cuaderno', 'almacen', 'fabricar', 'pescar', 'cocinar'];
    sim.state.time += 30;
    sim.state.player.needs.hunger = 80;
    sim.state.player.needs.thirst = 80;
    expect(currentTutorial(sim)?.id).not.toBe('comer');
    addItem(sim.state.player.inventory, 'pescado_asado', 1);
    expect(currentTutorial(sim)?.id).toBe('comer');
  });
});

describe('recorrido principal y tarjeta', () => {
  it('8 pasos en el orden del primer día; cada paso tiene verbo corto y teclas dibujadas', () => {
    expect(TUTORIAL_CORE).toEqual(['mover', 'gancho', 'fabricar', 'pescar', 'cocinar', 'comer', 'construir', 'dormir']);
    expect(tutorialChapter('gancho')).toEqual({ n: 2, total: 8 });
    expect(tutorialChapter('almacen')).toBeNull();
    for (const s of TUTORIAL_STEPS) {
      const c = TUT_CARD[s.id];
      expect(c, s.id).toBeDefined();
      // Verbo + objeto en 2 a 5 palabras (moverse: una).
      const words = c!.verb.split(/\s+/).length;
      expect(words, s.id).toBeGreaterThanOrEqual(1);
      expect(words, s.id).toBeLessThanOrEqual(5);
      expect(c!.keys.length, s.id).toBeGreaterThan(0);
    }
  });

  it('la ranura de la barra que pide el paso: gancho, caña y comida', () => {
    const slots = [{ id: 'gancho' }, null, { id: 'pescado_crudo' }, { id: 'cana' }, { id: 'pescado_asado' }, null, null, null];
    expect(guideSlot(slots, 'gancho')).toBe(0);
    expect(guideSlot(slots, 'pescar')).toBe(3);
    expect(guideSlot(slots, 'comer')).toBe(4);
    expect(guideSlot(slots, 'construir')).toBe(-1);
    expect(guideSlot(slots, null)).toBe(-1);
  });
});

describe('«Repetir tutorial»', () => {
  it('vuelve a empezar los pasos, reactiva la guía y no toca el azar de la partida', () => {
    const a = newSim(5);
    const b = newSim(5);
    for (const s of TUTORIAL_STEPS) markTutorial(a, s.id);
    a.state.tutorial.dismissed = true;
    restartTutorial(a);
    expect(a.state.tutorial.done).toEqual([]);
    expect(a.state.tutorial.dismissed).toBe(false);
    expect(currentTutorial(a)?.id).toBeDefined();
    for (let i = 0; i < 60; i++) {
      a.tick(1);
      b.tick(1);
    }
    expect(a.rng.state).toBe(b.rng.state);
  });

  it('con hojas ya leídas, la guía no calla tras repetir ni nadie da gracias por el cuaderno', () => {
    const sim = newSim(5);
    for (const s of TUTORIAL_STEPS) markTutorial(sim, s.id);
    if (sim.state.story) sim.state.story.pages = [1];
    else (sim.state as { story?: unknown }).story = { pages: [1] };
    sim.state.time += 60;
    restartTutorial(sim);
    sim.tick(1);
    expect(sim.state.tutorial.done).toContain('cuaderno');
    expect(sim.state.welcome?.thanks ?? []).toEqual([]);
    // Sin la pausa de `TUTORIAL_GAP_MIN`: el primer paso sale ya.
    expect(currentTutorial(sim)?.id).toBe('mover');
  });
});
