/**
 * Tests de los ENCARGOS DE LA TRIPULACIÓN (src/sim/quests.ts): generación por día y oficio, plazo,
 * entrega desde la mochila y los almacenes, recompensas, fallo por plazo, acciones que se cumplen
 * solas y guardado/carga. Todo determinista (semilla fija, sin Math.random).
 */
import { describe, expect, it } from 'vitest';
import { addItem, countIn, countItem } from '../src/sim/inventory';
import { payInventories } from '../src/sim/helpers';
import {
  availableTemplates,
  emptyQuests,
  QUEST_FIRST_DAY,
  QUEST_HOUR,
  QUEST_MOOD_GAIN,
  QUEST_MOOD_LOSS,
  QUEST_TEMPLATES,
  questPhase,
  questsOf,
  sanitizeQuests,
  type Quest,
} from '../src/sim/quests';
import { deserialize, serialize } from '../src/sim/save';
import { Simulation } from '../src/sim/Simulation';
import type { NpcRole } from '../src/sim/types';

const DAY = 1440;

/** Partida nueva con el reloj justo antes de los encargos del día `day`. */
function simAt(day: number, seed = 7): Simulation {
  const sim = Simulation.newGame(seed);
  sim.state.time = (day - 1) * DAY + QUEST_HOUR * 60 - 1;
  // Sin hambre ni sed que estorben en la prueba.
  return sim;
}

function storeInv(sim: Simulation) {
  return sim.state.ship.modules.find((m) => m.type === 'almacen')!.inventory!;
}

function clearItem(sim: Simulation, id: string): void {
  for (const inv of payInventories(sim)) for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i]?.id === id) inv.slots[i] = null;
}

function pushQuest(sim: Simulation, q: Partial<Quest> & Pick<Quest, 'qty'>): Quest {
  const qs = questsOf(sim);
  const quest: Quest = { id: qs.seq++, npcId: sim.state.npcs[0]!.id, startedAt: sim.state.time, endsAt: sim.state.time + 600, reward: [{ id: 'cuerda', qty: 2 }], mood: QUEST_MOOD_GAIN, say: '', ...q };
  qs.active.push(quest);
  return quest;
}

describe('encargos: generación', () => {
  it('no hay encargos el primer día; el día 2 por la mañana alguien pide uno', () => {
    const sim = simAt(1);
    sim.tick(2);
    expect(sim.quests()).toHaveLength(0);
    const s2 = simAt(QUEST_FIRST_DAY);
    s2.tick(2);
    const qs = s2.quests();
    expect(qs.length).toBeGreaterThanOrEqual(1);
    expect(qs.length).toBeLessThanOrEqual(2);
    for (const q of qs) {
      expect(s2.state.npcs.some((n) => n.id === q.npcId)).toBe(true);
      expect(q.qty).toBeGreaterThan(0);
      expect(q.reward.length).toBeGreaterThan(0);
    }
  });

  it('es determinista: misma semilla y día, mismos encargos', () => {
    const a = simAt(3, 99);
    const b = simAt(3, 99);
    a.tick(2);
    b.tick(2);
    expect(a.quests()).toEqual(b.quests());
  });

  it('desde el día 4 piden dos (uno por habitante, sin repetir quien pide)', () => {
    const sim = simAt(5);
    sim.tick(2);
    const qs = sim.quests();
    expect(qs).toHaveLength(2);
    expect(new Set(qs.map((q) => q.npcId)).size).toBe(2);
    // Al día siguiente no se acumulan más de dos.
    sim.state.time += DAY;
    sim.tick(1);
    expect(sim.quests().length).toBeLessThanOrEqual(2);
  });

  it('las plantillas dependen del oficio y de la fase (módulos y días)', () => {
    const sim = simAt(2);
    expect(questPhase(sim)).toBe(0);
    const mec = availableTemplates(sim, 'mecanico');
    // Sin taller ni fase 1, nada de piezas mecánicas; con banco de trabajo, sí placas.
    expect(mec.some((t) => t.item === 'pieza_mecanica')).toBe(false);
    expect(mec.some((t) => t.item === 'placa_metal')).toBe(true);
    const coc = availableTemplates(sim, 'cocinero');
    expect(coc.some((t) => t.item === 'pescado_crudo' || t.action === 'pescar')).toBe(true);
    expect(coc.some((t) => t.item === 'sopa')).toBe(false);
    const late = simAt(9);
    expect(questPhase(late)).toBe(2);
    expect(availableTemplates(late, 'cocinero').some((t) => t.item === 'sopa')).toBe(true);
    // Todas las plantillas: plazo entre 6 y 24 h y cantidades positivas.
    for (const role of Object.keys(QUEST_TEMPLATES) as NpcRole[])
      for (const t of QUEST_TEMPLATES[role]) {
        expect(t.hours[0]).toBeGreaterThanOrEqual(6);
        expect(t.hours[1]).toBeLessThanOrEqual(24);
        expect(t.qty[0]).toBeGreaterThan(0);
        expect(!!t.item !== !!t.action).toBe(true);
      }
  });

  it('el plazo de cada encargo está entre 6 y 24 horas de juego', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const sim = simAt(2 + (seed % 6), seed);
      sim.tick(2);
      for (const q of questsOf(sim).active) {
        expect(q.endsAt - q.startedAt).toBeGreaterThanOrEqual(6 * 60);
        expect(q.endsAt - q.startedAt).toBeLessThanOrEqual(24 * 60);
      }
    }
  });
});

describe('encargos: entrega y recompensa', () => {
  it('entrega cogiendo primero de la mochila y luego del almacén', () => {
    const sim = simAt(3);
    clearItem(sim, 'madera');
    clearItem(sim, 'cuerda');
    const npc = sim.state.npcs[0]!;
    npc.needs.mood = 50;
    const q = pushQuest(sim, { item: 'madera', qty: 5 });
    addItem(sim.state.player.inventory, 'madera', 3);
    expect(sim.deliverQuest(q.id).ok).toBe(false);
    expect(countItem(sim.state.player.inventory, 'madera')).toBe(3);
    addItem(storeInv(sim), 'madera', 4);
    const r = sim.deliverQuest(q.id);
    expect(r.ok).toBe(true);
    expect(countItem(sim.state.player.inventory, 'madera')).toBe(0);
    expect(countItem(storeInv(sim), 'madera')).toBe(2);
    // Recompensa: objetos, ánimo y aprecio de quien lo pidió.
    expect(countIn(payInventories(sim), 'cuerda')).toBe(2);
    expect(npc.needs.mood).toBe(50 + QUEST_MOOD_GAIN);
    expect(questsOf(sim).favors?.[npc.id]).toBe(1);
    expect(questsOf(sim).done).toBe(1);
    expect(sim.quests()).toHaveLength(0);
    expect(sim.deliverQuest(q.id).ok).toBe(false);
  });

  it('avisa por el bus al cumplirlo (titular y sonido)', () => {
    const sim = simAt(3);
    const seen: string[] = [];
    sim.bus.on('notify', (e) => seen.push(e.text));
    sim.bus.on('sfx', (e) => seen.push(`sfx:${e.name}`));
    const q = pushQuest(sim, { item: 'madera', qty: 1 });
    addItem(sim.state.player.inventory, 'madera', 1);
    expect(sim.deliverQuest(q.id).ok).toBe(true);
    expect(seen.some((t) => t.startsWith('¡Encargo cumplido!'))).toBe(true);
    expect(seen).toContain('sfx:fanfarria');
  });

  it('una recompensa de plano da el plano', () => {
    const sim = simAt(3);
    const q = pushQuest(sim, { item: 'madera', qty: 1, reward: [{ id: 'plano_taller', qty: 1 }] });
    addItem(sim.state.player.inventory, 'madera', 1);
    expect(sim.deliverQuest(q.id).ok).toBe(true);
    expect(countItem(sim.state.player.inventory, 'plano_taller')).toBe(1);
  });

  it('no se entrega a quien está de expedición', () => {
    const sim = simAt(3);
    const q = pushQuest(sim, { item: 'madera', qty: 1 });
    addItem(sim.state.player.inventory, 'madera', 1);
    sim.state.npcs[0]!.awayUntil = sim.state.time + 100;
    expect(sim.deliverQuest(q.id).ok).toBe(false);
  });
});

describe('encargos: acciones y plazo', () => {
  it('una acción (pescar) se cumple sola al hacerla', () => {
    const sim = simAt(3);
    sim.tick(2);
    questsOf(sim).active = [];
    const st = sim.state.player.stats;
    const q = pushQuest(sim, { action: 'pescar', qty: 2, base: st.fishCaught });
    expect(sim.quests()[0]!.have).toBe(0);
    st.fishCaught += 1;
    sim.tick(1);
    expect(sim.quests().find((x) => x.id === q.id)?.have).toBe(1);
    st.fishCaught += 1;
    sim.tick(1);
    expect(sim.quests().some((x) => x.id === q.id)).toBe(false);
    expect(questsOf(sim).done).toBe(1);
  });

  it('rescatar restos cuenta los restos recogidos desde que se pidió', () => {
    const sim = simAt(3);
    sim.tick(2);
    questsOf(sim).active = [];
    const st = sim.state.player.stats;
    st.debrisCollected = 10;
    pushQuest(sim, { action: 'rescatar', qty: 2, base: 10 });
    sim.tick(1);
    expect(sim.quests()[0]!.have).toBe(0);
    st.debrisCollected = 12;
    sim.tick(1);
    expect(sim.quests()).toHaveLength(0);
  });

  it('si vence el plazo se pierde y baja un poco el ánimo', () => {
    const sim = simAt(3);
    sim.tick(2);
    questsOf(sim).active = [];
    const npc = sim.state.npcs[1]!;
    npc.needs.mood = 60;
    pushQuest(sim, { item: 'componentes', qty: 9, npcId: npc.id, endsAt: sim.state.time + 1 });
    const before = npc.needs.mood;
    sim.tick(2);
    expect(sim.quests()).toHaveLength(0);
    expect(questsOf(sim).failed).toBe(1);
    expect(before - npc.needs.mood).toBeLessThanOrEqual(QUEST_MOOD_LOSS + 1);
    expect(before - npc.needs.mood).toBeGreaterThan(0);
  });

  it('tras cumplirlo, alguien pide otro de relevo al rato (con cupo en el día)', () => {
    const sim = simAt(3);
    sim.tick(2);
    const first = questsOf(sim).active[0]!;
    questsOf(sim).active = [first];
    if (first.action) sim.state.player.stats[first.action === 'pescar' ? 'fishCaught' : first.action === 'rescatar' ? 'debrisCollected' : first.action === 'reparar' ? 'repairs' : first.action === 'fabricar' ? 'itemsCrafted' : first.action === 'construir' ? 'modulesBuilt' : 'firesPutOut'] += first.qty;
    else addItem(sim.state.player.inventory, first.item!, first.qty);
    if (!first.action) expect(sim.deliverQuest(first.id).ok).toBe(true);
    sim.tick(1);
    expect(questsOf(sim).active).toHaveLength(0);
    sim.tick(60);
    sim.tick(61);
    expect(questsOf(sim).active.length).toBe(1);
  });
});

describe('encargos: guardado', () => {
  it('se guardan y se cargan con su progreso', () => {
    const sim = simAt(4);
    sim.tick(2);
    questsOf(sim).favors = { [sim.state.npcs[0]!.id]: 2 };
    const back = deserialize(serialize(sim.state));
    expect(back.quests).toEqual(sim.state.quests);
    const sim2 = new Simulation(back);
    expect(sim2.quests()).toEqual(sim.quests());
  });

  it('una partida sin encargos (antigua) carga y los crea al vuelo', () => {
    const sim = simAt(2);
    const raw = JSON.parse(serialize(sim.state));
    delete raw.quests;
    const back = deserialize(JSON.stringify(raw));
    expect(back.quests).toBeUndefined();
    const sim2 = new Simulation(back);
    sim2.tick(2);
    expect(sim2.quests().length).toBeGreaterThan(0);
  });

  it('descarta encargos dañados o de habitantes que no existen', () => {
    const ids = ['npc1', 'npc2'];
    expect(sanitizeQuests('basura', ids)).toBeNull();
    const ok = sanitizeQuests(
      {
        ...emptyQuests(),
        seq: 2,
        active: [
          { id: 5, npcId: 'npc1', item: 'madera', qty: 3, startedAt: 0, endsAt: 600, reward: [{ id: 'cuerda', qty: 2 }, { id: 'nada', qty: 1 }], mood: 12, say: 'x' },
          { id: 6, npcId: 'fantasma', item: 'madera', qty: 3, startedAt: 0, endsAt: 600, reward: [], mood: 12, say: '' },
          { id: 7, npcId: 'npc2', item: 'objeto_raro', qty: 3, startedAt: 0, endsAt: 600, reward: [], mood: 12, say: '' },
          { id: 8, npcId: 'npc2', action: 'pescar', qty: -1, startedAt: 0, endsAt: 600, reward: [], mood: 12, say: '' },
          { id: 9, npcId: 'npc2', action: 'pescar', base: 3, qty: 2, startedAt: 0, endsAt: 600, reward: [], mood: 12, say: '' },
        ],
      },
      ids,
    )!;
    expect(ok.active.map((q) => q.id)).toEqual([5, 9]);
    expect(ok.active[0]!.reward).toEqual([{ id: 'cuerda', qty: 2 }]);
    expect(ok.seq).toBe(10);
  });
});
