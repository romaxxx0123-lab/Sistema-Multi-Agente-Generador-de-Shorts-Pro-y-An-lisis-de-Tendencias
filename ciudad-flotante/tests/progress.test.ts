/**
 * Tests de la PROGRESIÓN (src/sim/progress.ts, src/data/ranks.ts, src/data/achievements.ts y su
 * presentación en src/ui/progress.ts y src/ui/panels/achievements.ts): rango de la ciudad y subida
 * con recompensa, cada logro, resumen del día, guardado y carga (también partidas antiguas sin
 * progreso, que calculan su rango sin celebrar nada) y calibración con perfiles de partida y con
 * la simulación real. Todo determinista.
 */
import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, ACHIEVEMENT_BY_ID, type AchievementMetric } from '../src/data/achievements';
import { MAX_RANK, RANKS, SHIP_DECOR_DRAWN } from '../src/data/ranks';
import { BLUEPRINT_ORDER } from '../src/data/loot';
import { ITEMS } from '../src/data/items';
import { FISH, TREASURES } from '../src/data/fish';
import { collectDebrisFor } from '../src/sim/debris';
import { countItem } from '../src/sim/inventory';
import { makeNpc } from '../src/sim/newGame';
import {
  achievementList,
  averageMood,
  computeRank,
  createProgress,
  installationCount,
  metricValue,
  onProgressEvent,
  progressOf,
  RANK_MOOD,
  rankReward,
  rankStatus,
  reqMissing,
  sanitizeProgress,
  tickProgress,
  type ProgressEvent,
} from '../src/sim/progress';
import { deserialize, serialize } from '../src/sim/save';
import { instantiateModule } from '../src/sim/ship';
import { Simulation } from '../src/sim/Simulation';
import { dayOf } from '../src/sim/time';
import type { GameState, Rotation } from '../src/sim/types';
import { countLabel, DAY_CARD_CALM, DAY_TILES, dayCardGlyph, dayCardTime, dayTiles, nearGoal, rankBadgeSvg, rewardLabel } from '../src/ui/progress';
import { achievementCount, achievementsView, rankCard, rankPostal } from '../src/ui/panels/achievements';
import type { UiEnv } from '../src/ui/env';
import type { VNode } from '../src/ui/vdom';

const DAY = 1440;

/** Eventos de progresión que emite la partida. */
function listen(sim: Simulation): ProgressEvent[] {
  const out: ProgressEvent[] = [];
  onProgressEvent(sim.bus, (e) => out.push(e));
  return out;
}

/** Partida nueva con el progreso ya creado (como tras el primer tick). */
function fresh(seed = 11): Simulation {
  const sim = Simulation.newGame(seed);
  tickProgress(sim);
  return sim;
}

let npcSeq = 0;
function addNpcs(st: GameState, n: number, day = dayOf(st.time), mood = 70): void {
  for (let i = 0; i < n; i++) {
    const npc = makeNpc(`t${npcSeq++}`, `Gato${npcSeq}`, 'libre', 'tranquilo', { x: 0, y: 0, z: 0 }, npcSeq, day);
    npc.needs.mood = mood;
    st.npcs.push(npc);
  }
}

function addModule(sim: Simulation, type: string, status: 'active' | 'construction' = 'active'): void {
  sim.state.ship.modules.push(instantiateModule(sim.nextId(), type, 1, 0, 0, 0 as Rotation, status));
}

/** Pone el estado justo en la meta de una métrica de logro. */
function reach(sim: Simulation, metric: AchievementMetric, goal: number): void {
  const st = sim.state;
  const s = st.player.stats;
  switch (metric) {
    case 'peces':
      s.fishCaught = goal;
      break;
    case 'restos':
      s.debrisCollected = goal;
      break;
    case 'fabricados':
      s.itemsCrafted = goal;
      break;
    case 'construidos':
      s.modulesBuilt = goal;
      break;
    case 'reparaciones':
      s.repairs = goal;
      break;
    case 'fuegos':
      s.firesPutOut = goal;
      break;
    case 'mejoras':
      for (let i = 0; i < goal; i++) st.ship.modules[i]!.tier = 2;
      break;
    case 'ampliaciones':
      st.ship.hullTier = goal;
      break;
    case 'tormentas':
      for (let i = 0; i < goal; i++) st.events.history.push({ type: 'tormenta', title: 'Tormenta', at: st.time, success: false });
      break;
    case 'rescates':
      for (let i = 0; i < goal; i++) st.events.history.push({ type: 'naufragos', title: 'Náufragos', at: st.time, success: true });
      break;
    case 'hojas':
      st.story!.pages = Array.from({ length: goal }, (_, i) => i + 1);
      break;
    case 'rumbo':
      st.story!.revealed = true;
      break;
    case 'llegada':
      st.story!.arrived = true;
      break;
    case 'encargos':
      st.quests = { active: [], seq: 1, lastDay: 0, today: 0, nextAt: null, done: goal, failed: 0, favors: {} };
      break;
    case 'amistades': {
      const [a, b] = st.npcs;
      a!.relations = { ...(a!.relations ?? {}), [b!.id]: 45 };
      b!.relations = { ...(b!.relations ?? {}), [a!.id]: 45 };
      break;
    }
    case 'favores':
      st.quests = { active: [], seq: 1, lastDay: 0, today: 0, nextAt: null, done: goal, failed: 0, favors: { [st.npcs[0]!.id]: goal, [st.npcs[1]!.id]: 1 } };
      break;
    case 'habitantes':
      addNpcs(st, goal - st.npcs.length);
      break;
    case 'millas':
      st.voyage.distance = goal;
      break;
    case 'dias':
      st.time = (goal - 1) * DAY + 8 * 60;
      break;
    case 'especies': {
      const ids = Object.keys(FISH).filter((id) => FISH[id]!.rarity === 'comun' || FISH[id]!.rarity === 'poco_comun');
      const all = [...ids, ...Object.keys(FISH).filter((id) => !ids.includes(id))];
      st.collection = { fish: Object.fromEntries(all.slice(0, goal).map((id) => [id, { n: 1, best: 20, first: st.time }])), seq: 0 };
      break;
    }
    case 'raros': {
      const ids = Object.keys(FISH).filter((id) => FISH[id]!.rarity === 'rara').slice(0, goal);
      st.collection = { fish: Object.fromEntries(ids.map((id) => [id, { n: 1, best: 30, first: st.time }])), seq: 0 };
      break;
    }
    case 'tesoros':
      st.collection = { fish: {}, seq: 0, treasures: Object.fromEntries(TREASURES.slice(0, goal).map((t) => [t.id, 1])) };
      break;
  }
}

/** Estado típico de una partida (calibración): lo que suele tener un jugador ese día. */
interface Profile {
  day: number;
  crew: number;
  mood: number;
  extra: string[];
  debris: number;
  miles: number;
  upgrades: number;
}

function profileState(p: Profile): GameState {
  const sim = Simulation.newGame(5);
  const st = sim.state;
  st.time = (p.day - 1) * DAY + 20 * 60;
  addNpcs(st, p.crew - st.npcs.length, 1, p.mood);
  for (const n of st.npcs) n.needs.mood = p.mood;
  for (const t of p.extra) addModule(sim, t);
  for (let i = 0; i < p.upgrades; i++) st.ship.modules[i]!.tier = 2;
  st.player.stats.debrisCollected = p.debris;
  st.voyage.distance = p.miles;
  return st;
}

/* ================================================================== */

describe('progresión: datos', () => {
  it('6 rangos con nombre, color, requisitos crecientes y recompensa; 18–30 logros únicos con icono y pista', () => {
    expect(RANKS.length).toBe(6);
    expect(RANKS[0]!.name).toBe('Balsa a la deriva');
    expect(RANKS[MAX_RANK]!.name).toBe('Ciudad flotante');
    expect(RANKS[0]!.reqs).toEqual([]);
    for (let i = 1; i < RANKS.length; i++) {
      expect(RANKS[i]!.reqs.length).toBeGreaterThan(0);
      expect(RANKS[i]!.reward.items.length).toBeGreaterThan(0);
      expect(RANKS[i]!.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
    // Los requisitos numéricos que se repiten no bajan de un rango al siguiente.
    for (const kind of ['habitantes', 'instalaciones', 'animo'] as const) {
      let prev = 0;
      for (const r of RANKS) {
        const q = r.reqs.find((x) => x.kind === kind);
        if (!q) continue;
        expect(q.n).toBeGreaterThanOrEqual(prev);
        prev = q.n;
      }
    }
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(18);
    expect(ACHIEVEMENTS.length).toBeLessThanOrEqual(30);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
    for (const a of ACHIEVEMENTS) {
      expect(a.name.length).toBeLessThanOrEqual(24);
      expect(a.hint.length).toBeLessThanOrEqual(28);
      expect(a.goal).toBeGreaterThan(0);
    }
  });
});

describe('progresión: rango de la ciudad', () => {
  it('el progreso se crea en silencio en el primer tick (rango 0, sin eventos)', () => {
    const sim = Simulation.newGame(3);
    const evs = listen(sim);
    expect(sim.state.progress).toBeUndefined();
    sim.tick(1);
    expect(sim.state.progress).toBeDefined();
    expect(sim.state.progress!.rank).toBe(0);
    expect(evs).toEqual([]);
    expect(installationCount(sim.state)).toBe(7);
  });

  it('sube a Barco refugio con huerto y 5 restos: recompensa, diario y evento; nunca baja', () => {
    const sim = fresh();
    const evs = listen(sim);
    const st = sim.state;
    const view0 = rankStatus(sim);
    expect(view0.next!.name).toBe('Barco refugio');
    expect(view0.next!.missingText).toBe('Huerto · +5 restos');
    addModule(sim, 'huerto');
    st.player.stats.debrisCollected = 4;
    tickProgress(sim);
    expect(st.progress!.rank).toBe(0);
    expect(rankStatus(sim).next!.missingText).toBe('+1 restos');
    const screws = countItem(st.player.inventory, 'tornillos');
    const moods = st.npcs.map((n) => n.needs.mood);
    st.player.stats.debrisCollected = 5;
    tickProgress(sim);
    expect(st.progress!.rank).toBe(1);
    // La tripulación lo celebra (ánimo y bocadillo).
    st.npcs.forEach((n, i) => expect(n.needs.mood).toBe(Math.min(100, moods[i]! + RANK_MOOD)));
    expect(st.npcs[0]!.say?.text).toBe('¡Hurra!');
    expect(countItem(st.player.inventory, 'tornillos')).toBe(screws + 6);
    expect(st.log.at(-1)!.text).toContain('Barco refugio');
    const up = evs.find((e) => e.kind === 'rango');
    expect(up).toMatchObject({ kind: 'rango', rank: 1, decor: 'banderines' });
    expect(st.progress!.todayRank).toBe(1);
    // Aunque se pierda el huerto, el rango se conserva.
    st.ship.modules = st.ship.modules.filter((m) => m.type !== 'huerto');
    tickProgress(sim);
    expect(st.progress!.rank).toBe(1);
    expect(rankStatus(sim).decor).toEqual(['banderines']);
  });

  it('sube de uno en uno (cada subida se celebra y se paga por separado)', () => {
    const sim = fresh();
    const evs = listen(sim);
    const st = sim.state;
    addModule(sim, 'huerto');
    addModule(sim, 'taller');
    addModule(sim, 'generador');
    for (const t of ['camarote', 'comedor', 'almacen']) addModule(sim, t);
    addNpcs(st, 2);
    st.player.stats.debrisCollected = 10;
    expect(computeRank(st)).toBe(3);
    tickProgress(sim);
    expect(st.progress!.rank).toBe(1);
    tickProgress(sim);
    expect(st.progress!.rank).toBe(2);
    tickProgress(sim);
    expect(st.progress!.rank).toBe(3);
    expect(evs.filter((e) => e.kind === 'rango').map((e) => (e as { rank: number }).rank)).toEqual([1, 2, 3]);
  });

  it('el adorno del barco solo se anuncia si el render lo dibuja (sin promesas de mentira)', () => {
    const sim = fresh();
    // El render (ship/rankDecor.ts) registra sus adornos al importarse: si este archivo llegara a
    // cargarlo, se respeta lo que hubiera y se deja como estaba.
    const had = SHIP_DECOR_DRAWN.has('banderines');
    SHIP_DECOR_DRAWN.delete('banderines');
    try {
      expect(rankStatus(sim).next!.decorLabel).toBeNull();
      SHIP_DECOR_DRAWN.add('banderines');
      expect(rankStatus(sim).next!.decorLabel).toBe('Banderines');
    } finally {
      if (had) SHIP_DECOR_DRAWN.add('banderines');
      else SHIP_DECOR_DRAWN.delete('banderines');
    }
  });

  it('el Pueblo flotante da el siguiente plano aún no aprendido', () => {
    const sim = fresh();
    const r = rankReward(sim, 3);
    expect(r[0]!.id).toBe(BLUEPRINT_ORDER[0]);
    sim.state.unlocks.push('taller');
    // El plano aprendido ya no se da: el siguiente.
    const r2 = rankReward(sim, 3);
    expect(BLUEPRINT_ORDER).toContain(r2[0]!.id);
    expect(rankReward(sim, 1).some((s) => s.id.startsWith('plano_'))).toBe(false);
  });

  it('requisitos legibles: ánimo medio, módulo, millas, días y textos de lo que falta', () => {
    const sim = fresh();
    const st = sim.state;
    for (const n of st.npcs) n.needs.mood = 50;
    expect(Math.round(averageMood(st))).toBe(50);
    st.progress!.rank = 2;
    const v = rankStatus(sim);
    expect(v.name).toBe('Aldea flotante');
    expect(v.next!.reqs.map((q) => q.label)).toEqual(['4 habitantes', '13 instalaciones', 'Generador', 'Ánimo 55']);
    expect(v.next!.missingText).toBe('+2 habitantes · +6 instalaciones · Generador · Ánimo 55');
    expect(v.next!.frac).toBeGreaterThan(0);
    expect(v.next!.frac).toBeLessThan(1);
    // El generador necesita su plano: se marca hasta aprenderlo.
    expect(v.next!.reqs.find((q) => q.kind === 'modulo')!.locked).toBe(true);
    st.unlocks.push('energia');
    expect(rankStatus(sim).next!.reqs.find((q) => q.kind === 'modulo')!.locked).toBe(false);
    expect(reqMissing({ kind: 'habitantes', n: 3 }, 2)).toBe('+1 habitante');
    expect(reqMissing({ kind: 'millas', n: 1500 }, 1200)).toBe('300 millas');
    st.progress!.rank = MAX_RANK;
    expect(rankStatus(sim).next).toBeNull();
  });
});

describe('progresión: logros', () => {
  for (const a of ACHIEVEMENTS) {
    it(`${a.id}: «${a.name}» se consigue al llegar a ${a.goal} (${a.metric})`, () => {
      const sim = fresh(21);
      const evs = listen(sim);
      expect(sim.state.progress!.achieved[a.id]).toBeUndefined();
      if (a.goal > 1) {
        reach(sim, a.metric, a.goal - 1);
        tickProgress(sim);
        expect(sim.state.progress!.achieved[a.id]).toBeUndefined();
      }
      reach(sim, a.metric, a.goal);
      expect(metricValue(sim.state, a.metric)).toBeGreaterThanOrEqual(a.goal);
      tickProgress(sim);
      expect(sim.state.progress!.achieved[a.id]).toBe(sim.state.time);
      expect(evs).toContainEqual({ kind: 'logro', id: a.id });
      expect(sim.state.progress!.todayAch).toContain(a.id);
      // Una sola vez.
      const n = evs.filter((e) => e.kind === 'logro' && e.id === a.id).length;
      tickProgress(sim);
      expect(evs.filter((e) => e.kind === 'logro' && e.id === a.id).length).toBe(n);
    });
  }

  it('lista para la página Logros: conseguidos con su minuto y el resto con avance', () => {
    const sim = fresh();
    sim.state.player.stats.fishCaught = 7;
    tickProgress(sim);
    const list = achievementList(sim);
    expect(list.length).toBe(ACHIEVEMENTS.length);
    const first = list.find((x) => x.id === 'primera_pesca')!;
    expect(first.done).toBe(true);
    expect(first.at).toBe(sim.state.time);
    const big = list.find((x) => x.id === 'buen_pescador')!;
    expect(big.done).toBe(false);
    expect(big.have).toBe(7);
    expect(big.goal).toBe(25);
  });
});

describe('progresión: resumen del día', () => {
  it('al cambiar de día resume lo hecho (peces, restos, millas, encargos, habitantes, logros, rango)', () => {
    const sim = fresh();
    const evs = listen(sim);
    const st = sim.state;
    const s = st.player.stats;
    s.fishCaught += 4;
    s.debrisCollected += 6;
    s.itemsCrafted += 2;
    st.voyage.distance += 118.4;
    st.quests = { active: [], seq: 1, lastDay: 0, today: 0, nextAt: null, done: 1, failed: 0, favors: {} };
    addNpcs(st, 1, 1);
    addModule(sim, 'huerto');
    tickProgress(sim); // logros y rango del día 1
    expect(sim.daySummary()).toBeNull();
    st.time = DAY + 5; // día 2, 00:05
    tickProgress(sim);
    const sum = sim.daySummary()!;
    expect(sum.day).toBe(1);
    expect(sum).toMatchObject({ fish: 4, debris: 6, crafted: 2, quests: 1, miles: 118 });
    expect(sum.newcomers.length).toBe(1);
    expect(sum.achievements).toEqual(expect.arrayContaining(['primera_pesca', 'al_gancho', 'manos_obra', 'primer_encargo']));
    expect(sum.rank).toBe(1);
    expect(evs).toContainEqual({ kind: 'dia', day: 1 });
    // El día 2 empieza de cero.
    expect(st.progress!.dayN).toBe(2);
    expect(st.progress!.todayAch).toEqual([]);
    s.fishCaught += 1;
    st.time = 2 * DAY + 1;
    tickProgress(sim);
    expect(sim.daySummary()).toMatchObject({ day: 2, fish: 1, debris: 0, newcomers: [], achievements: [], rank: null });
  });

  it('fichas de la tarjeta: concordancia de número («1 Encargo», «2 Encargos»)', () => {
    const base = { day: 3, fish: 0, debris: 0, crafted: 0, quests: 0, miles: 0, built: 0, repairs: 0, fires: 0, newcomers: [], achievements: [], rank: null };
    const one = dayTiles({ ...base, miles: 1, fish: 1, debris: 1, quests: 1, crafted: 1 });
    expect(Object.fromEntries(one.map((t) => [t.key, t.label]))).toMatchObject({ miles: 'Milla', fish: 'Pez', debris: 'Resto', quests: 'Encargo', crafted: 'Fabricado' });
    const many = dayTiles({ ...base, miles: 24, fish: 2, quests: 3, built: 2, repairs: 1, fires: 1, newcomers: ['Luna', 'Sol'] });
    expect(Object.fromEntries(many.map((t) => [t.key, t.label]))).toMatchObject({ miles: 'Millas', fish: 'Peces', quests: 'Encargos', crew: 'Gatitos nuevos', built: 'Obras', repairs: 'Arreglo' });
    // Cero millas, en plural.
    expect(dayTiles(base)[0]).toMatchObject({ key: 'miles', value: 0, label: 'Millas' });
    // Todas las fichas tienen su singular.
    for (const t of DAY_TILES) {
      expect(countLabel(1, t.one, t.label)).toBe(t.one);
      expect(countLabel(2, t.one, t.label)).toBe(t.label);
      expect(t.one).not.toBe(t.label);
    }
  });

  it('fichas de la tarjeta: millas siempre, ceros fuera, gatitos nuevos y como mucho 6', () => {
    const base = { day: 3, fish: 0, debris: 0, crafted: 0, quests: 0, miles: 120, built: 0, repairs: 0, fires: 0, newcomers: [], achievements: [], rank: null };
    expect(dayTiles(base).map((t) => t.key)).toEqual(['miles']);
    const busy = { ...base, fish: 5, debris: 9, crafted: 3, quests: 2, built: 1, repairs: 1, fires: 1, newcomers: ['Luna'] };
    const tiles = dayTiles(busy);
    expect(tiles.length).toBe(6);
    expect(tiles[1]).toMatchObject({ key: 'crew', value: 1, label: 'Gatito nuevo' });
    const sim = fresh();
    const goal = nearGoal(rankStatus(sim), null)!;
    expect(goal.title).toBe('Barco refugio');
    expect(goal.text).toContain('Huerto');
    sim.state.progress!.rank = MAX_RANK;
    expect(nearGoal(rankStatus(sim), '3× Madera')).toMatchObject({ glyph: 'check', text: '3× Madera' });
    expect(nearGoal(rankStatus(sim), null)).toBeNull();
  });

  it('la simulación real cierra el día al pasar la medianoche', () => {
    const sim = Simulation.newGame(9);
    sim.state.time = DAY - 30;
    sim.tick(10);
    sim.state.player.stats.fishCaught += 2;
    for (let i = 0; i < 6; i++) sim.tick(10);
    expect(sim.daySummary()).toMatchObject({ day: 1, fish: 2 });
  });
});

describe('progresión: guardado y partidas antiguas', () => {
  it('se guarda y se carga tal cual', () => {
    const sim = fresh();
    const st = sim.state;
    st.player.stats.fishCaught = 3;
    addModule(sim, 'huerto');
    st.player.stats.debrisCollected = 8;
    tickProgress(sim);
    st.time = DAY + 10;
    tickProgress(sim);
    const back = deserialize(serialize(st));
    expect(back.progress).toEqual(st.progress);
  });

  it('un progreso dañado se descarta y se vuelve a crear en silencio', () => {
    const sim = fresh();
    const raw = JSON.parse(serialize(sim.state));
    raw.progress = { rank: 'mucho', achieved: 3 };
    const back = deserialize(JSON.stringify(raw));
    expect(back.progress).toBeUndefined();
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress({ rank: 1, dayN: 2, dayBase: { fish: 1 } })).toBeNull();
    // Campos sueltos inválidos se limpian sin tirar el resto.
    const ok = sanitizeProgress({ rank: 9, dayN: 3, dayBase: { fish: 1, debris: 2, crafted: 0, quests: 0, miles: 10, built: 0, repairs: 0, fires: 0 }, achieved: { primera_pesca: 100, inventado: 5 }, todayAch: ['primera_pesca', 'otro'], todayRank: 7, last: { day: 2, fish: 3, achievements: ['x', 'al_gancho'], rank: 2 } });
    expect(ok).toMatchObject({ rank: MAX_RANK, achieved: { primera_pesca: 100 }, todayAch: ['primera_pesca'], todayRank: null, last: { day: 2, fish: 3, achievements: ['al_gancho'], rank: 2 } });
  });

  it('una partida antigua (sin progreso) carga y calcula su rango y logros sin celebrar ni pagar', () => {
    const sim = Simulation.newGame(4);
    const st = sim.state;
    st.time = 9 * DAY + 600;
    addModule(sim, 'huerto');
    addModule(sim, 'taller');
    for (const t of ['camarote', 'comedor']) addModule(sim, t);
    addNpcs(st, 2, 1);
    st.player.stats.debrisCollected = 60;
    st.player.stats.fishCaught = 30;
    st.voyage.distance = 900;
    const json = serialize(st);
    const old = JSON.parse(json);
    delete old.progress;
    const loaded = new Simulation(deserialize(JSON.stringify(old)));
    expect(loaded.state.progress).toBeUndefined();
    const evs = listen(loaded);
    const inv = JSON.stringify(loaded.state.player.inventory);
    const logLen = loaded.state.log.length;
    tickProgress(loaded);
    const p = loaded.state.progress!;
    expect(p.rank).toBe(2);
    expect(Object.keys(p.achieved)).toEqual(expect.arrayContaining(['primera_pesca', 'buen_pescador', 'al_gancho', 'rescatador', 'trotamares', 'una_semana']));
    expect(p.todayAch).toEqual([]);
    expect(evs).toEqual([]);
    expect(JSON.stringify(loaded.state.player.inventory)).toBe(inv);
    expect(loaded.state.log.length).toBe(logLen);
    // A partir de ahí, lo nuevo sí se celebra.
    loaded.state.player.stats.firesPutOut = 1;
    tickProgress(loaded);
    expect(evs).toEqual([{ kind: 'logro', id: 'bombero' }]);
  });

  it('no toca el RNG de la simulación (determinista)', () => {
    const a = fresh(77);
    const before = a.rng.state;
    a.state.player.stats.fishCaught = 30;
    addModule(a, 'huerto');
    a.state.player.stats.debrisCollected = 9;
    tickProgress(a);
    tickProgress(a);
    expect(a.rng.state).toBe(before);
    const b = fresh(77);
    b.state.player.stats.fishCaught = 30;
    addModule(b, 'huerto');
    b.state.player.stats.debrisCollected = 9;
    tickProgress(b);
    tickProgress(b);
    expect(b.state.progress).toEqual(a.state.progress);
    expect(createProgress(b.state).rank).toBe(1);
  });
});

describe('progresión: calibración', () => {
  // Perfiles medidos con la simulación real (bot que rescata restos y elige rescatar/expedición:
  // 3–4 habitantes el día 2, 4–7 el día 7, 6–9 el día 10; ~115 millas al día; ánimo 55–75) más
  // un ritmo de obras de jugador normal (≈ 1 instalación al día).
  const early: Profile = { day: 1, crew: 2, mood: 70, extra: ['huerto'], debris: 8, miles: 60, upgrades: 0 };
  const day3: Profile = { day: 3, crew: 3, mood: 70, extra: ['huerto', 'camarote', 'colector'], debris: 25, miles: 300, upgrades: 0 };
  const day5: Profile = { day: 5, crew: 4, mood: 68, extra: ['huerto', 'camarote', 'colector', 'taller'], debris: 45, miles: 550, upgrades: 1 };
  const day8: Profile = { day: 8, crew: 5, mood: 62, extra: ['huerto', 'camarote', 'colector', 'taller', 'generador', 'comedor', 'bateria'], debris: 80, miles: 900, upgrades: 1 };
  const day15: Profile = { day: 15, crew: 7, mood: 63, extra: ['huerto', 'camarote', 'colector', 'taller', 'generador', 'comedor', 'bateria', 'enfermeria', 'camarote', 'potabilizadora', 'huerto'], debris: 160, miles: 1750, upgrades: 2 };
  const day18: Profile = { day: 18, crew: 8, mood: 64, extra: [...day15.extra, 'sala_comun'], debris: 200, miles: 2100, upgrades: 3 };
  const day30: Profile = { day: 30, crew: 10, mood: 68, extra: [...day18.extra, 'camarote', 'dormitorio', 'ahumadero', 'deposito', 'panel_solar'], debris: 330, miles: 3500, upgrades: 4 };

  it('el primer ascenso llega el primer día', () => {
    expect(computeRank(profileState(early))).toBe(1);
  });
  it('día 3: Barco refugio; día 5: Aldea flotante', () => {
    expect(computeRank(profileState(day3))).toBe(1);
    expect(computeRank(profileState(day5))).toBe(2);
  });
  it('día 8: Pueblo flotante; días 15–18: Villa flotante', () => {
    expect(computeRank(profileState(day8))).toBe(3);
    // Sin las millas o con la tripulación descontenta, la Villa espera.
    expect(computeRank(profileState({ ...day15, miles: 1300 }))).toBe(3);
    expect(computeRank(profileState({ ...day15, mood: 52 }))).toBe(2);
    expect(computeRank(profileState(day15))).toBe(4);
    expect(computeRank(profileState(day18))).toBe(4);
  });
  it('Ciudad flotante es la meta larga: día 30 sí, nunca antes del día 20', () => {
    expect(computeRank(profileState(day30))).toBe(MAX_RANK);
    expect(computeRank(profileState({ ...day30, day: 19 }))).toBe(4);
  });

  it('simulación real (bot que rescata restos y acepta rescates): los perfiles cuadran a 7 días', () => {
    const sim = Simulation.newGame(2);
    const st = sim.state;
    while (dayOf(st.time) <= 7) {
      for (const k of ['hunger', 'thirst', 'energy', 'health', 'warmth'] as const) st.player.needs[k] = Math.max(st.player.needs[k], 75);
      if (st.player.sleeping) sim.wake();
      for (const ev of st.events.active) {
        const c = ev.choices.find((x) => x.enabled && ['rescatar', 'expedicion', 'fondear'].includes(x.id));
        if (c) sim.eventChoice(ev.id, c.id);
      }
      const near = st.debris.filter((d) => Math.abs(d.pos.z) < 26 && d.pos.x < 50 && d.pos.x > -20).slice(0, 2);
      for (const d of near) collectDebrisFor(sim, d.id, 'player', { ...st.player.pos });
      sim.tick(60);
    }
    // Tripulación y millas como en los perfiles (día 5: 4 habitantes, 550 millas; día 8: 5 y 900).
    expect(st.npcs.length).toBeGreaterThanOrEqual(3);
    expect(st.voyage.distance).toBeGreaterThan(500);
    expect(st.voyage.distance).toBeLessThan(1200);
    expect(averageMood(st)).toBeGreaterThan(45);
    // Sin construir nada no se pasa de la balsa (el huerto es lo primero que pide el rango).
    expect(st.progress!.rank).toBe(0);
    expect(st.progress!.achieved['trotamares']).toBeDefined();
  }, 60000);

  it('simulación real: con huerto y rescatando restos, Barco refugio el día 1 y nada de golpe', () => {
    const sim = Simulation.newGame(1);
    const st = sim.state;
    const evs = listen(sim);
    // Huerto pagado con el almacén inicial en el primer hueco válido.
    let placed = false;
    for (let lv = 1; lv <= 2 && !placed; lv++)
      for (let x = 0; x < st.ship.length && !placed; x++)
        for (let z = 0; z < st.ship.width && !placed; z++)
          for (const rot of [0, 1] as Rotation[]) {
            if (placed || !sim.checkPlace('huerto', lv, x, z, rot).ok) continue;
            const r = sim.placeModule('huerto', lv, x, z, rot);
            if (!r.ok) continue;
            const m = st.ship.modules.find((mm) => mm.id === r.moduleId)!;
            m.status = 'active';
            m.buildProgress = 1;
            sim.shipChanged();
            placed = true;
          }
    expect(placed).toBe(true);
    // Un día de juego: unos pocos restos por hora (como un jugador atento).
    while (dayOf(st.time) === 1) {
      for (const k of ['hunger', 'thirst', 'energy', 'health', 'warmth'] as const) st.player.needs[k] = Math.max(st.player.needs[k], 70);
      const near = st.debris.filter((d) => Math.abs(d.pos.z) < 26 && d.pos.x < 50 && d.pos.x > -20).slice(0, 2);
      for (const d of near) collectDebrisFor(sim, d.id, 'player', { ...st.player.pos });
      sim.tick(60);
    }
    expect(st.progress!.rank).toBe(1);
    expect(evs.filter((e) => e.kind === 'rango').length).toBe(1);
    expect(sim.daySummary()!.day).toBe(1);
    expect(sim.daySummary()!.debris).toBeGreaterThanOrEqual(5);
  }, 30000);
});

describe('progresión: presentación', () => {
  /** Recorre un árbol virtual y junta sus textos. */
  function text(n: VNode | string): string {
    if (typeof n === 'string') return n;
    return n.children.map(text).join(' ');
  }
  function envFor(sim: Simulation): UiEnv {
    return { ctx: { sim } } as unknown as UiEnv;
  }

  it('cada rango tiene su insignia SVG distinta (con tantas estrellas como su número)', () => {
    const svgs = RANKS.map((_, i) => rankBadgeSvg(i));
    expect(new Set(svgs).size).toBe(RANKS.length);
    for (const [i, s] of svgs.entries()) {
      expect(s.startsWith('<svg')).toBe(true);
      expect(s).toContain(RANKS[i]!.color);
    }
    expect(rankBadgeSvg(99)).toBe(rankBadgeSvg(MAX_RANK));
    expect(rankBadgeSvg(Number.NaN)).toBe(rankBadgeSvg(0));
    expect(rewardLabel('tornillos', 6)).toBe(`+6 ${ITEMS['tornillos']!.name}`);
    expect(rewardLabel('plano_taller', 1)).toBe(ITEMS['plano_taller']!.name);
  });

  it('página Logros, ficha de rango y postal', () => {
    const sim = fresh();
    sim.state.player.stats.fishCaught = 2;
    tickProgress(sim);
    const env = envFor(sim);
    const page = achievementsView(env);
    const grid = page.children[1] as VNode;
    expect(grid.children.length).toBe(ACHIEVEMENTS.length);
    expect(text(page)).toContain('Primera pesca');
    expect(text(page)).toContain(ACHIEVEMENT_BY_ID['buen_pescador']!.hint);
    expect(achievementCount(sim)).toEqual({ got: 1, total: ACHIEVEMENTS.length });
    expect(text(rankCard(env))).toContain('Balsa a la deriva');
    expect(text(rankCard(env))).toContain('Barco refugio');
    expect(text(rankPostal(sim))).toContain('Siguiente: Huerto · +5 restos');
    sim.state.progress!.rank = MAX_RANK;
    expect(text(rankCard(env))).toContain('¡Rango máximo!');
    expect(progressOf(sim)).toBe(sim.state.progress);
  });

  it('el inventario registra la página Logros del Diario y la ficha de rango en la pestaña Barco', async () => {
    const { renderInventory } = await import('../src/ui/panels/inventory');
    const sim = fresh();
    sim.state.player.stats.fishCaught = 1;
    tickProgress(sim);
    const ps: Record<string, unknown> = { tab: 'diario' };
    const env = {
      ctx: { sim, bus: sim.bus, settings: { tutorial: true } },
      tip: { hide: () => {}, show: () => {} },
      drag: { begin: () => {}, swallowClick: false, active: false },
      ps,
      hover: null,
      toast: () => {},
      act: (r: { ok: boolean } | null) => !!r?.ok,
      open: () => {},
      close: () => {},
      refresh: () => {},
    } as unknown as UiEnv;
    const all = (v: unknown): string => {
      if (v === null || v === undefined || typeof v === 'boolean') return '';
      if (typeof v === 'string' || typeof v === 'number') return String(v);
      if (Array.isArray(v)) return v.map(all).join(' ');
      const n = v as { tag?: string; children?: unknown[] };
      if (n.tag !== undefined) return all(n.children ?? []);
      return ['head', 'tabs', 'body', 'foot'].map((k) => all((v as Record<string, unknown>)[k])).join(' ');
    };
    // Lengüeta sin fracción (un aro de progreso); por defecto sigue el diario de a bordo.
    let t = all(renderInventory(env));
    expect(t).toContain('Logros');
    expect(t).not.toContain(`1/${ACHIEVEMENTS.length}`);
    expect(t).not.toContain(`1 de ${ACHIEVEMENTS.length}`);
    ps['diary'] = 'logros';
    t = all(renderInventory(env));
    expect(t).toContain(`1 de ${ACHIEVEMENTS.length}`);
    expect(t).toContain('Primera pesca');
    ps['tab'] = 'barco';
    t = all(renderInventory(env));
    expect(t).toContain('Rango de la ciudad');
    expect(t).toContain('Balsa a la deriva');
    expect(t).toContain('Premio');
  });
});

/* ------------------------------------------------------------------ */
/* Cola de celebraciones (ProgressUi) con un mini-DOM                   */
/* ------------------------------------------------------------------ */

class MNode {
  childNodes: MNode[] = [];
  parentNode: MNode | null = null;
  constructor(readonly nodeType: number) {}
  get firstChild(): MNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): MNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get isConnected(): boolean {
    return true;
  }
  appendChild(n: MNode): MNode {
    return this.insertBefore(n, null);
  }
  insertBefore(n: MNode, ref: MNode | null): MNode {
    if (n.parentNode) n.parentNode.removeChild(n);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n);
    else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  removeChild(n: MNode): MNode {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    return n;
  }
}
class MText extends MNode {
  constructor(public nodeValue: string) {
    super(3);
  }
}
class MEl extends MNode {
  attrs = new Map<string, string>();
  html = '';
  classes = new Set<string>();
  style = { setProperty: () => {}, removeProperty: () => {} };
  [key: string]: unknown;
  constructor(readonly localName: string, readonly namespaceURI: string | null = null) {
    super(1);
  }
  get className(): string {
    return [...this.classes].join(' ');
  }
  set className(v: string) {
    this.classes = new Set(v.split(/\s+/).filter(Boolean));
  }
  classList = {
    contains: (c: string) => this.classes.has(c),
    add: (c: string) => void this.classes.add(c),
    toggle: (c: string, on?: boolean) => {
      const want = on ?? !this.classes.has(c);
      if (want) this.classes.add(c);
      else this.classes.delete(c);
      return want;
    },
  };
  setAttribute(k: string, v: string): void {
    if (k === 'class') this.className = v;
    else this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return k === 'class' ? this.className : (this.attrs.get(k) ?? null);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  addEventListener(): void {}
  querySelectorAll(): MEl[] {
    return [];
  }
  get firstElementChild(): MEl | null {
    return (this.childNodes.find((c) => c instanceof MEl) as MEl | undefined) ?? null;
  }
  set innerHTML(v: string) {
    this.html = v;
    this.childNodes = [];
  }
  get innerHTML(): string {
    return this.html;
  }
  set textContent(v: string) {
    this.childNodes = v ? [new MText(v)] : [];
  }
  get textContent(): string {
    return this.childNodes.map((c) => (c instanceof MText ? c.nodeValue : (c as MEl).textContent)).join('');
  }
}

describe('progresión: cola de celebraciones en pantalla', () => {
  async function setup(seed = 31) {
    const g = globalThis as unknown as { document?: unknown };
    const saved = g.document;
    g.document = { createElement: (t: string) => new MEl(t), createElementNS: (ns: string, t: string) => new MEl(t, ns), createTextNode: (t: string) => new MText(t) };
    const { ProgressUi } = await import('../src/ui/progress');
    const sim = fresh(seed);
    const pressed = new Set<string>();
    const input = { pressed: (c: string) => pressed.has(c), consume: (c: string) => void pressed.delete(c) };
    const sounds: string[] = [];
    const parent = new MEl('div');
    const ctx = { sim, bus: sim.bus, input };
    const ui = new ProgressUi(parent as unknown as HTMLElement, ctx as never, (n) => sounds.push(n));
    ui.enabled = true;
    const layer = parent.childNodes[0] as MEl;
    const shown = (): string => (layer.firstElementChild ? layer.firstElementChild.className : '');
    const run = (secs: number, o: Partial<{ blocked: boolean; sleeping: boolean; panelOpen: boolean; busy: boolean }> = {}) => {
      for (let t = 0; t < secs; t += 0.1) ui.update(0.1, { blocked: false, sleeping: false, panelOpen: false, ...o });
    };
    return { sim, ui, shown, run, sounds, pressed, parent, layer, restore: () => (g.document = saved) };
  }

  it('un logro sale como sello con su sonido y se va solo; un rango, con fanfarria', async () => {
    const t = await setup();
    try {
      t.sim.state.player.stats.fishCaught = 1;
      tickProgress(t.sim);
      t.run(0.2);
      expect(t.shown()).toContain('pg-stamp');
      expect(t.sounds).toContain('descubrimiento');
      t.run(3.4);
      expect(t.shown()).toBe('');
      addModule(t.sim, 'huerto');
      t.sim.state.player.stats.debrisCollected = 5;
      tickProgress(t.sim);
      t.run(0.2);
      // Primero el sello de «¡Al gancho!», después la insignia.
      expect(t.shown()).toContain('pg-stamp');
      t.run(3.4);
      expect(t.shown()).toContain('pg-rank');
      expect(t.sounds).toContain('fanfarria');
      // E la cierra.
      t.pressed.add('KeyE');
      t.run(0.5);
      expect(t.shown()).toBe('');
    } finally {
      t.restore();
    }
  });

  it('durmiendo o con un menú espera; al despertar, la tarjeta del día va primero y se queda sus logros', async () => {
    const t = await setup();
    try {
      const st = t.sim.state;
      st.player.stats.fishCaught = 3;
      tickProgress(t.sim); // logro de hoy (día 1)
      t.run(1, { sleeping: true });
      expect(t.shown()).toBe('');
      st.time = DAY + 6 * 60; // amanece el día 2
      tickProgress(t.sim);
      t.run(1, { blocked: true });
      expect(t.shown()).toBe('');
      t.ui.onWake();
      t.run(0.2);
      expect(t.shown()).toContain('pg-day');
      // El sello de «Primera pesca» ya va en la tarjeta: no sale aparte.
      t.run(15);
      expect(t.shown()).toBe('');
      expect(t.ui.showing).toBe(false);
      // Despertar otra vez sin día nuevo: nada.
      t.ui.onWake();
      t.run(0.5);
      expect(t.shown()).toBe('');
    } finally {
      t.restore();
    }
  });

  it('con un panel abierto solo salen los sellos (a la izquierda); abrir uno retira la insignia', async () => {
    const t = await setup();
    try {
      t.sim.state.player.stats.fishCaught = 1;
      addModule(t.sim, 'huerto');
      t.sim.state.player.stats.debrisCollected = 5;
      tickProgress(t.sim);
      t.run(0.2, { panelOpen: true });
      expect(t.shown()).toContain('pg-stamp');
      t.run(7, { panelOpen: true });
      // Los dos sellos ya salieron; la insignia espera a que se cierre el panel.
      expect(t.shown()).toBe('');
      t.run(0.2);
      expect(t.shown()).toContain('pg-rank');
      t.run(0.2, { panelOpen: true });
      expect(t.shown()).toBe('');
    } finally {
      t.restore();
    }
  });

  it('despertar por un aviso de día (sed, tormenta) no pierde la tarjeta: sale en ese despertar en cuanto hay calma', async () => {
    const t = await setup();
    try {
      const st = t.sim.state;
      st.player.stats.fishCaught = 2;
      st.time = DAY + 6 * 60 + 42; // las 06:42 del día 2
      tickProgress(t.sim);
      t.run(2);
      t.sim.bus.emit('notify', { text: '¡Sed, bebe!', kind: 'warn' });
      t.ui.onWake();
      t.run(1);
      // Aún con el aviso a la vista: espera.
      expect(t.shown()).not.toContain('pg-day');
      // Unos segundos de calma y sale, sin tener que volver a dormir.
      t.run(DAY_CARD_CALM);
      expect(t.shown()).toContain('pg-day');
    } finally {
      t.restore();
    }
  });

  it('la sed que despierta de madrugada no saca la tarjeta: espera al siguiente despertar de día', async () => {
    const t = await setup();
    try {
      const st = t.sim.state;
      st.player.stats.fishCaught = 2;
      st.time = DAY + 3 * 60 + 10; // las 03:10 del día 2
      tickProgress(t.sim);
      t.run(2, { sleeping: true });
      t.sim.bus.emit('notify', { text: '¡Sed, bebe!', kind: 'warn' });
      t.ui.onWake();
      t.run(DAY_CARD_CALM + 3);
      expect(t.shown()).not.toContain('pg-day');
      // Vuelve a dormir y se despierta de día: ahora sí, la del día 1.
      t.run(2, { sleeping: true });
      st.time = DAY + 7 * 60;
      t.ui.onWake();
      t.run(0.3);
      expect(t.shown()).toContain('pg-day');
    } finally {
      t.restore();
    }
  });

  it('la tarjeta del día lleva sol de día y luna de noche (nunca un sol a las 3)', () => {
    expect(dayCardTime(DAY + 3 * 60 + 15)).toBe(false);
    expect(dayCardTime(DAY + 6 * 60)).toBe(true);
    expect(dayCardTime(DAY + 19 * 60 + 59)).toBe(true);
    expect(dayCardTime(DAY + 22 * 60)).toBe(false);
    expect(dayCardGlyph('despejado', DAY + 3 * 60 + 15)).toBe('moon');
    expect(dayCardGlyph(undefined, DAY + 23 * 60)).toBe('moon');
    expect(dayCardGlyph('despejado', DAY + 8 * 60)).toBe('sun');
    // Nubes, lluvia o tormenta se quedan como están (no son un sol).
    expect(dayCardGlyph('tormenta', DAY + 3 * 60)).toBe('storm');
    expect(dayCardGlyph('nublado', DAY + 9 * 60)).toBe('cloud');
  });

  it('despertar por fuego: la tarjeta del día espera a que se apague y entonces sale', async () => {
    const t = await setup();
    try {
      const st = t.sim.state;
      st.player.stats.fishCaught = 2;
      st.time = DAY + 6 * 60 + 20; // las 06:20 del día 2 (de día: de madrugada no sale)
      tickProgress(t.sim);
      t.run(2);
      const m = st.ship.modules[0]!;
      m.fire = 40;
      t.sim.bus.emit('notify', { text: '¡Fuego a bordo! Te despiertas sobresaltado', kind: 'danger' });
      t.ui.onWake();
      t.run(DAY_CARD_CALM + 2);
      expect(t.shown()).not.toContain('pg-day');
      m.fire = 0;
      t.run(0.3);
      expect(t.shown()).toContain('pg-day');
    } finally {
      t.restore();
    }
  });

  it('el sello espera mientras se ve la tarjeta del pez o el revelado de lo fabricado', async () => {
    const t = await setup();
    try {
      t.sim.state.player.stats.fishCaught = 1;
      tickProgress(t.sim);
      t.run(2, { busy: true });
      expect(t.shown()).toBe('');
      t.run(0.2);
      expect(t.shown()).toContain('pg-stamp');
    } finally {
      t.restore();
    }
  });

  it('la insignia de rango oscurece el fondo y esconde la guía; al cerrarla todo vuelve', async () => {
    const t = await setup();
    try {
      addModule(t.sim, 'huerto');
      t.sim.state.player.stats.debrisCollected = 5;
      t.sim.state.player.stats.fishCaught = 1;
      tickProgress(t.sim);
      // Primero los sellos (sin viñeta ni guía escondida).
      t.run(0.2);
      expect(t.shown()).toContain('pg-stamp');
      expect(t.parent.classList.contains('pg-hush')).toBe(false);
      t.run(7);
      expect(t.shown()).toContain('pg-rank');
      expect(t.layer.classList.contains('pg-dim')).toBe(true);
      expect(t.parent.classList.contains('pg-hush')).toBe(true);
      t.ui.dismiss();
      expect(t.layer.classList.contains('pg-dim')).toBe(false);
      expect(t.parent.classList.contains('pg-hush')).toBe(false);
    } finally {
      t.restore();
    }
  });

  it('una siesta días después no saca la tarjeta de un día viejo', async () => {
    const t = await setup();
    try {
      const st = t.sim.state;
      st.player.stats.fishCaught = 2;
      st.time = DAY + 60; // se cierra el día 1 sin dormir
      tickProgress(t.sim);
      st.time = 2 * DAY + 15 * 60; // tarde del día 3: se cierra el día 2
      tickProgress(t.sim);
      expect(t.sim.daySummary()!.day).toBe(2);
      st.time = 2 * DAY + 16 * 60;
      t.ui.onWake();
      t.run(0.3);
      // El día 2 es el de ayer: esa sí sale.
      expect(t.shown()).toContain('pg-day');
      t.ui.dismiss();
      // Se cierra el día 3 ya en el día 5 (sin dormir): una siesta entonces no lo enseña.
      st.time = 4 * DAY + 15 * 60;
      tickProgress(t.sim);
      expect(t.sim.daySummary()!.day).toBe(3);
      t.run(5);
      t.ui.onWake();
      t.run(0.3);
      expect(t.shown()).not.toContain('pg-day');
    } finally {
      t.restore();
    }
  });

  it('desactivada (sesiones automáticas) no enseña nada y al cargar no repite el último resumen', async () => {
    const t = await setup();
    try {
      t.ui.enabled = false;
      t.sim.state.player.stats.fishCaught = 1;
      tickProgress(t.sim);
      t.sim.state.time = DAY + 60;
      tickProgress(t.sim);
      t.ui.onWake();
      t.run(1);
      expect(t.shown()).toBe('');
      t.ui.enabled = true;
      t.ui.reset();
      t.ui.onWake();
      t.run(1);
      expect(t.shown()).toBe('');
    } finally {
      t.restore();
    }
  });
});

describe('progresión: Pecera en el resumen del día', () => {
  it('cuenta las especies cuya primera captura cae en el día y las enseña como ficha', () => {
    const sim = Simulation.newGame(11);
    const st = sim.state;
    tickProgress(sim);
    const ids = Object.keys(FISH);
    const d1 = st.time + 30;
    st.collection = {
      fish: { [ids[0]!]: { n: 2, best: 20, first: d1 }, [ids[1]!]: { n: 1, best: 30, first: d1 + 10 }, [ids[2]!]: { n: 1, best: 30, first: d1 + DAY } },
      seq: 0,
    };
    st.time = DAY + 7 * 60;
    tickProgress(sim);
    const s = sim.daySummary();
    expect(s?.day).toBe(1);
    expect(s?.species).toBe(2);
    const tiles = dayTiles(s!);
    expect(tiles.find((t) => t.key === 'species')).toMatchObject({ value: 2, label: 'Especies nuevas' });
    // Se guarda y se valida.
    const back = deserialize(serialize(st));
    expect(back.progress?.last?.species).toBe(2);
  });
});
