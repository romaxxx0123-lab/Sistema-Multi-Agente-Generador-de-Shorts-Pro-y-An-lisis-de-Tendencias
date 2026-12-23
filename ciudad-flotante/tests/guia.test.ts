/**
 * [AGENTE tutorial] Tutorial de verdad (ronda 5): «Comer y beber» solo cuando hace falta, recorrido
 * principal «Tutorial n/8», «Repetir tutorial» sin azar y la ranura de la barra que late.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { createNewGame } from '../src/sim/newGame';
import { addItem } from '../src/sim/inventory';
import { currentTutorial, markTutorial, restartTutorial, tutorialChapter, TUTORIAL_CORE, TUTORIAL_STEPS } from '../src/sim/tutorial';
import { beberCard, guideSlot, TUT_CARD } from '../src/ui/hud';
import { ARROW_CAM_HIDE, arrowCamScale, arrowTopCut, guideTarget } from '../src/game/guide';

const newSim = (seed = 3): Simulation => new Simulation(createNewGame(seed));

describe('«Comer» y «Beber» solo cuando hace falta', () => {
  it('con hambre 73 y sed 64 (el caso del probador) no sale tras el gancho; con hambre de verdad, sí', () => {
    const sim = newSim();
    sim.state.tutorial.done = ['mover', 'gancho', 'cuaderno', 'almacen', 'fabricar'];
    sim.state.time += 30;
    sim.state.player.needs.hunger = 73;
    sim.state.player.needs.thirst = 64;
    expect(currentTutorial(sim)?.id).not.toBe('comer');
    expect(currentTutorial(sim)?.id).not.toBe('beber');
    sim.state.player.needs.hunger = 35;
    expect(currentTutorial(sim)?.id).toBe('comer');
    // Con sed (y sin hambre), toca beber, no «Come algo».
    sim.state.player.needs.hunger = 90;
    sim.state.player.needs.thirst = 30;
    expect(currentTutorial(sim)?.id).toBe('beber');
  });

  it('«Come algo» solo con hambre; «Bebe agua» con sed por debajo de 60 o tras cocinar', () => {
    const sim = newSim();
    sim.state.tutorial.done = ['mover', 'gancho', 'fabricar', 'pescar'];
    sim.state.time += 30;
    sim.state.player.needs.hunger = 80;
    sim.state.player.needs.thirst = 75;
    // A media mañana, sin sed, el agua no es un paso suelto.
    expect(currentTutorial(sim)?.id).not.toBe('beber');
    // Con sed de verdad, sí (y pasa por delante).
    sim.state.player.needs.thirst = 30;
    expect(currentTutorial(sim)?.id).toBe('beber');
    sim.state.player.needs.thirst = 80;
    markTutorial(sim, 'cocinar');
    sim.state.time += 30;
    addItem(sim.state.player.inventory, 'pescado_asado', 1);
    // Tras cocinar, sin hambre: nada de «Come algo»; el agua sí puede ir después de cocinar.
    expect(currentTutorial(sim)?.id).not.toBe('comer');
    expect(currentTutorial(sim)?.id).toBe('beber');
    sim.state.player.needs.hunger = 50;
    expect(currentTutorial(sim)?.id).toBe('comer');
  });
});

describe('recorrido principal y tarjeta', () => {
  it('8 pasos en el orden del primer día; cada paso tiene verbo corto y teclas dibujadas', () => {
    expect(TUTORIAL_CORE).toEqual(['mover', 'gancho', 'fabricar', 'pescar', 'cocinar', 'comer', 'dormir', 'construir']);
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

describe('«Bebe agua» según lo que llevas (ronda 7)', () => {
  it('con una botella en la barra: «Bebe agua», su ranura y F, la botella de icono y sin flecha al depósito', () => {
    const sim = newSim();
    const slots = sim.state.player.inventory.slots;
    slots.fill(null);
    slots[3] = { id: 'agua_potable', qty: 2 };
    const c = beberCard(slots);
    expect(c.verb).toBe('Bebe agua');
    expect(c.item).toBe('agua_potable');
    expect(c.keys).toEqual([['4'], ['F']]);
    expect(c.keys.flat()).not.toContain('R');
    expect(guideSlot(slots, 'beber')).toBe(3);
    expect(guideTarget({ sim }, 'beber')).toBeNull();
  });

  it('solo en la mochila: «Bebe agua» con Tab y clic derecho (tampoco hay flecha)', () => {
    const sim = newSim();
    const slots = sim.state.player.inventory.slots;
    slots.fill(null);
    slots[12] = { id: 'agua_potable', qty: 1 };
    const c = beberCard(slots);
    expect(c.verb).toBe('Bebe agua');
    expect(c.keys).toEqual([['Tab'], ['Clic der.']]);
    expect(guideSlot(slots, 'beber')).toBe(-1);
    expect(guideTarget({ sim }, 'beber')).toBeNull();
  });

  // En el depósito, E es «Beber» (prompts.ts) y llenar una botella es la R: la tarjeta dice lo que hace la E.
  it('sin agua: «Bebe del depósito · E» (sin R) y la flecha al depósito', () => {
    const sim = newSim();
    const slots = sim.state.player.inventory.slots;
    for (let i = 0; i < slots.length; i++) if (slots[i]?.id === 'agua_potable') slots[i] = null;
    const c = beberCard(slots);
    expect(c.verb).toBe('Bebe del depósito');
    expect(c.keys).toEqual([['E']]);
    expect(TUT_CARD['beber']!.keys.flat()).not.toContain('R');
    const tank = sim.state.ship.modules.find((m) => m.type === 'deposito');
    expect(tank).toBeDefined();
    expect(guideTarget({ sim }, 'beber')).not.toBeNull();
  });

  it('beberse una botella (F) también cumple «Bebe agua», no solo el depósito', () => {
    const sim = newSim();
    const p = sim.state.player;
    p.inventory.slots.fill(null);
    p.inventory.slots[0] = { id: 'agua_potable', qty: 1 };
    p.hotbar = 0;
    p.needs.thirst = 30;
    sim.tick(0.1);
    expect(sim.state.tutorial.done).not.toContain('beber');
    expect(sim.useItem(0).ok).toBe(true);
    sim.tick(0.1);
    expect(sim.state.tutorial.done).toContain('beber');
  });

  it('guardar una botella (sin beber) no cuenta', () => {
    const sim = newSim();
    const p = sim.state.player;
    p.inventory.slots.fill(null);
    p.inventory.slots[0] = { id: 'agua_potable', qty: 1 };
    p.needs.thirst = 30;
    sim.tick(0.1);
    p.inventory.slots[0] = null;
    sim.tick(0.1);
    expect(sim.state.tutorial.done).not.toContain('beber');
  });
});

describe('flecha 3D pegada a la cámara (ronda 7)', () => {
  it('a menos de 1,5 m de la cámara se oculta; hasta 3 m se encoge; más lejos, tamaño normal', () => {
    expect(ARROW_CAM_HIDE).toBe(1.5);
    expect(arrowCamScale(0.4)).toBe(0);
    expect(arrowCamScale(1.49)).toBe(0);
    expect(arrowCamScale(Number.NaN)).toBe(0);
    const mid = arrowCamScale(2.2);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(1);
    expect(arrowCamScale(1.5)).toBeLessThan(arrowCamScale(2.5));
    expect(arrowCamScale(3)).toBe(1);
    expect(arrowCamScale(12)).toBe(1);
  });

  it('al pie del objetivo, la flecha que asoma por el borde de arriba se oculta (cocina, techo bajo)', () => {
    expect(arrowTopCut(2, 0.95, false)).toBe(true);
    expect(arrowTopCut(2, 1.4, false)).toBe(true);
    // Lejos, en el centro de la pantalla o a la espalda: se ve (o la flecha del borde).
    expect(arrowTopCut(6, 0.95, false)).toBe(false);
    expect(arrowTopCut(2, 0.2, false)).toBe(false);
    expect(arrowTopCut(2, 0.95, true)).toBe(false);
  });
});
