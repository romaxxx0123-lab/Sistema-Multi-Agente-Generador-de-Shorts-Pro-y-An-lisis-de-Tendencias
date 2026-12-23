/**
 * Pruebas del área «estaciones» (ola 4): lo terminado va a tu inventario, la tira de la bandeja
 * con un único «Recoger» y la despensa de la cocina, que es de todos y no se vacía de un clic.
 */
import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/sim/newGame';
import { Simulation } from '../src/sim/Simulation';
import type { UiEnv } from '../src/ui/env';
import { craftReady } from '../src/ui/hud';
import { renderStation } from '../src/ui/panels/station';
import { RECIPES } from '../src/data/recipes';
import { addItem } from '../src/sim/inventory';
import { deserialize, serialize } from '../src/sim/save';
import { craftableWhileBroken, FLIP_BONUS, flippable, flipWindow, HAMMER_BONUS, HAMMER_COOLDOWN_MIN, HAMMER_MAX_SHARE } from '../src/sim/stations';
import type { ModuleInstance } from '../src/sim/types';

function fakeEnv(sim: Simulation): UiEnv {
  const env = {
    ctx: { sim, bus: sim.bus, settings: { tutorial: true } },
    tip: { hide: () => {}, show: () => {} },
    drag: { begin: () => {}, swallowClick: false, active: false },
    ps: {},
    hover: null,
    toast: () => {},
    act: (res: { ok: boolean } | null | undefined) => !!res?.ok,
    open: () => {},
    close: () => {},
    refresh: () => {},
  };
  return env as unknown as UiEnv;
}

function vtext(v: unknown): string {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(vtext).join('');
  const n = v as { tag?: string; children?: unknown[] };
  if (n.tag !== undefined) return vtext(n.children ?? []);
  const pv = v as Record<string, unknown>;
  return ['title', 'subtitle', 'head', 'tabs', 'body', 'foot'].map((k) => vtext(pv[k])).join(' | ');
}

describe('estaciones de juego (ola 4)', () => {
  it('la despensa de la cocina se ve, pero sin un «Recoger» que se lleve la comida de todos', () => {
    const sim = new Simulation(createNewGame(1));
    const cocina = sim.state.ship.modules.find((m) => m.type === 'cocina')!;
    expect(cocina.inventory!.slots.some((s) => !!s)).toBe(true);
    const t = vtext(renderStation(fakeEnv(sim), cocina.id));
    expect(t).toContain('Despensa');
    expect(t).not.toContain('Recoger');
  });

  it('banco: sin nada esperando no hay tira; con algo (de un gatito o que no cupo), un único «Recoger»', () => {
    const sim = new Simulation(createNewGame(1));
    const banco = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    banco.inventory!.slots.fill(null);
    expect(vtext(renderStation(fakeEnv(sim), banco.id))).not.toContain('Recoger');
    banco.inventory!.slots[0] = { id: 'tornillos', qty: 4 };
    const t = vtext(renderStation(fakeEnv(sim), banco.id));
    expect(t.match(/Recoger/g)).toHaveLength(1);
    expect(t).not.toContain('Tomar todo');
    expect(t).not.toContain('¡Listo!');
  });

  it('el revelado dice dónde quedó en dos palabras', () => {
    expect(craftReady('Caña de pescar lista en el banco de trabajo (a la barra · 3)')?.where).toBe('Barra · 3');
    expect(craftReady('Tornillería lista en el banco de trabajo (a la mochila)')?.where).toBe('¡A la mochila!');
    expect(craftReady('Martillo listo en el banco de trabajo (mochila llena: en la bandeja)')?.where).toBe('En la bandeja');
    expect(craftReady('Pescado asado listo en la cocina (mochila llena: en la despensa)')?.where).toBe('En la despensa');
    expect(craftReady('Martillo listo en el banco de trabajo (bandeja llena: se ha guardado en el almacén)')?.where).toBe('En el almacén');
  });
});

/* ------------------------------------------------------------------ */
/* Ronda 5: banco y cocina con habilidad                               */
/* ------------------------------------------------------------------ */

type SkillJob = { recipeId: string; progress: number; by?: string; hitAt?: unknown; flip?: unknown };

/** Partida con una caña tuya en marcha en el banco (10 min de receta). */
function benchSim(): { sim: Simulation; banco: ModuleInstance; job: () => SkillJob } {
  const sim = new Simulation(createNewGame(1));
  const banco = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
  addItem(sim.state.player.inventory, 'madera', 4);
  addItem(sim.state.player.inventory, 'cuerda', 4);
  expect(sim.queueCraft(banco.id, 'cana', 1).ok).toBe(true);
  sim.tick(1);
  return { sim, banco, job: () => banco.queue[0] as SkillJob };
}

/** Partida con un pescado tuyo al fuego (8 min de receta) y leña en el fogón. */
function stoveSim(): { sim: Simulation; cocina: ModuleInstance; job: () => SkillJob } {
  const sim = new Simulation(createNewGame(1));
  const cocina = sim.state.ship.modules.find((m) => m.type === 'cocina')!;
  cocina.fuelInv!.slots[0] = { id: 'madera', qty: 10 };
  addItem(sim.state.player.inventory, 'pescado_crudo', 2);
  expect(sim.queueCraft(cocina.id, 'pescado_asado', 1).ok).toBe(true);
  return { sim, cocina, job: () => cocina.queue[0] as SkillJob };
}

describe('banco con martillo (ronda 5)', () => {
  it('golpe bueno: adelanta un 8 % del tiempo de la receta, y el adelanto se queda', () => {
    const a = benchSim();
    const b = benchSim(); // la misma partida sin jugar el minijuego
    expect(a.job().progress).toBeCloseTo(b.job().progress, 9);
    expect(a.sim.stationSkill(a.banco.id)).toMatchObject({ kind: 'martillo', coolLeft: 0 });
    expect(a.sim.hammerStrike(a.banco.id, true).ok).toBe(true);
    expect(a.job().progress - b.job().progress).toBeCloseTo(HAMMER_BONUS * 10, 9);
    a.sim.tick(1);
    b.sim.tick(1);
    expect(a.job().progress - b.job().progress).toBeCloseTo(HAMMER_BONUS * 10, 6);
  });

  it('golpe flojo: no adelanta nada ni castiga (tarda lo mismo que sin jugar)', () => {
    const a = benchSim();
    const b = benchSim();
    const inv = JSON.stringify(a.sim.state.player.inventory);
    expect(a.sim.hammerStrike(a.banco.id, false).ok).toBe(true);
    expect(a.job().progress).toBeCloseTo(b.job().progress, 9);
    expect(JSON.stringify(a.sim.state.player.inventory)).toBe(inv);
    let ta = 0;
    let tb = 0;
    while (a.banco.queue.some((j) => j.recipeId === 'cana') && ta < 40) (a.sim.tick(0.5), (ta += 0.5));
    while (b.banco.queue.some((j) => j.recipeId === 'cana') && tb < 40) (b.sim.tick(0.5), (tb += 0.5));
    expect(ta).toBe(tb);
    expect(a.sim.state.player.inventory.slots.some((s) => s?.id === 'cana')).toBe(true);
  });

  it('espera entre golpes: no vale machacar el clic (tampoco tras un golpe flojo)', () => {
    const { sim, banco, job } = benchSim();
    expect(sim.hammerStrike(banco.id, false).ok).toBe(true);
    const p = job().progress;
    const again = sim.hammerStrike(banco.id, true);
    expect(again.ok).toBe(false);
    expect(job().progress).toBe(p);
    const sk = sim.stationSkill(banco.id);
    expect(sk?.kind === 'martillo' && sk.coolLeft > 0).toBe(true);
    sim.tick(HAMMER_COOLDOWN_MIN / 3);
    expect(sim.hammerStrike(banco.id, true).ok).toBe(false);
    sim.tick(HAMMER_COOLDOWN_MIN);
    const before = job().progress;
    expect(sim.hammerStrike(banco.id, true).ok).toBe(true);
    expect(job().progress - before).toBeCloseTo(HAMMER_BONUS * 10, 9);
  });

  it('el golpe que remata la pieza la entrega ya; lo de los gatitos no se martillea', () => {
    const { sim, banco, job } = benchSim();
    job().progress = 9.5;
    expect(sim.hammerStrike(banco.id, true).ok).toBe(true);
    expect(banco.queue.some((j) => j.recipeId === 'cana' && !(j as SkillJob).by)).toBe(false);
    expect(sim.state.player.inventory.slots.some((s) => s?.id === 'cana')).toBe(true);

    const g = new Simulation(createNewGame(1));
    const b2 = g.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    b2.queue.length = 0;
    b2.queue.push({ recipeId: 'cana', progress: 2, by: 'npc' });
    expect(g.stationSkill(b2.id)).toBeNull();
    expect(g.hammerStrike(b2.id, true).ok).toBe(false);
    expect(b2.queue[0]!.progress).toBe(2);
  });
});

describe('cocina: «¡Dale la vuelta!» (ronda 5)', () => {
  it('a tiempo: «¡Perfecto!», el plato adelanta su punto (una sola vez)', () => {
    const a = stoveSim();
    const b = stoveSim();
    const r = RECIPES['pescado_asado']!;
    const w = flipWindow(r);
    expect(w.from).toBeGreaterThan(0);
    expect(w.to).toBeLessThan(r.time);
    // Antes de la mitad, aún no.
    expect(a.sim.stationSkill(a.cocina.id)).toMatchObject({ kind: 'vuelta', state: 'pronto' });
    expect(a.sim.flipFood(a.cocina.id).ok).toBe(false);
    for (const s of [a, b]) while (s.job().progress < w.from + 0.5) s.sim.tick(0.25);
    const sk = a.sim.stationSkill(a.cocina.id);
    expect(sk?.kind === 'vuelta' && sk.state === 'abierta' && sk.left > 0 && sk.left <= 1).toBe(true);
    expect(a.sim.flipFood(a.cocina.id).ok).toBe(true);
    expect(a.job().flip).toBe(true);
    expect(a.job().progress - b.job().progress).toBeCloseTo(FLIP_BONUS * r.time, 6);
    expect(a.sim.stationSkill(a.cocina.id)).toMatchObject({ state: 'hecha' });
    expect(a.sim.flipFood(a.cocina.id).ok).toBe(false);
  });

  it('si no le das: sale normal, sin castigo; tarde ya no vale', () => {
    const a = stoveSim();
    const b = stoveSim();
    const w = flipWindow(RECIPES['pescado_asado']!);
    for (const s of [a, b]) while (s.job().progress <= w.to + 0.1) s.sim.tick(0.25);
    expect(a.sim.stationSkill(a.cocina.id)).toMatchObject({ state: 'pasada' });
    expect(a.sim.flipFood(a.cocina.id).ok).toBe(false);
    expect(a.job().progress).toBeCloseTo(b.job().progress, 9);
    for (const s of [a, b]) while (s.cocina.queue.some((j) => j.recipeId === 'pescado_asado')) s.sim.tick(0.5);
    const n = (s: Simulation) => s.state.player.inventory.slots.reduce((t, x) => t + (x?.id === 'pescado_asado' ? x.qty : 0), 0);
    expect(n(a.sim)).toBe(1);
    expect(n(b.sim)).toBe(1);
  });

  it('destilar agua no se voltea', () => {
    expect(flippable(RECIPES['destilar'])).toBe(false);
    expect(flippable(RECIPES['guiso'])).toBe(true);
    expect(flippable(RECIPES['cana'])).toBe(false);
  });
});

describe('tope del martillo (ola 6)', () => {
  /** Un kit de reparación tuyo en marcha en el banco (15 min de receta). */
  function kitSim(): { sim: Simulation; banco: ModuleInstance; job: () => SkillJob } {
    const sim = new Simulation(createNewGame(1));
    const banco = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    addItem(sim.state.player.inventory, 'madera', 6);
    addItem(sim.state.player.inventory, 'tornillos', 4);
    addItem(sim.state.player.inventory, 'cuerda', 2);
    banco.queue.length = 0;
    expect(sim.queueCraft(banco.id, 'kit_reparacion', 1).ok).toBe(true);
    return { sim, banco, job: () => banco.queue[0] as SkillJob };
  }

  it('el martillo adelanta como mucho la mitad del tiempo de la receta; luego la pieza va sola', () => {
    const a = kitSim();
    const b = kitSim(); // la misma partida sin martillar
    const time = RECIPES['kit_reparacion']!.time;
    let hits = 0;
    for (let i = 0; i < 9; i++) {
      if (a.sim.hammerStrike(a.banco.id, true).ok) hits++;
      a.sim.tick(HAMMER_COOLDOWN_MIN + 0.001);
      b.sim.tick(HAMMER_COOLDOWN_MIN + 0.001);
    }
    // El martillo no pasa de la mitad del tiempo de la receta (antes, 13 golpes la acababan).
    expect(a.banco.queue.some((j) => j.recipeId === 'kit_reparacion')).toBe(true);
    expect(a.job().progress - b.job().progress).toBeCloseTo(HAMMER_MAX_SHARE * time, 6);
    expect(hits).toBe(Math.ceil(HAMMER_MAX_SHARE / HAMMER_BONUS));
    expect(a.sim.stationSkill(a.banco.id)).toBeNull();
    expect(a.sim.hammerStrike(a.banco.id, true).ok).toBe(false);
    // El resto llega a su ritmo: termina antes que sin martillo, pero no al instante.
    let ta = 0;
    while (a.banco.queue.some((j) => j.recipeId === 'kit_reparacion') && ta < 60) (a.sim.tick(0.25), (ta += 0.25));
    expect(ta).toBeGreaterThan(1);
    expect(a.sim.state.player.inventory.slots.some((s) => s?.id === 'kit_reparacion')).toBe(true);
  });

  it('el tope se guarda con la pieza (un valor raro cuenta como 0)', () => {
    const a = benchSim();
    for (let i = 0; i < 8; i++) {
      a.sim.hammerStrike(a.banco.id, true);
      a.sim.tick(HAMMER_COOLDOWN_MIN + 0.01);
    }
    expect(a.sim.stationSkill(a.banco.id)).toBeNull();
    const s1 = new Simulation(deserialize(serialize(a.sim.state)));
    const b1 = s1.state.ship.modules.find((m) => m.id === a.banco.id)!;
    expect(s1.stationSkill(b1.id)).toBeNull();
    expect(s1.hammerStrike(b1.id, true).ok).toBe(false);
    const raw = JSON.parse(serialize(a.sim.state));
    raw.ship.modules.find((m: { id: number }) => m.id === a.banco.id).queue[0].ham = 'mucho';
    const s2 = new Simulation(deserialize(JSON.stringify(raw)));
    expect(s2.stationSkill(a.banco.id)).toMatchObject({ kind: 'martillo' });
  });

  it('banco averiado con el kit de reparación en cola: la ficha enseña el kit, que es lo que avanza', () => {
    const { sim, banco } = benchSim();
    banco.status = 'broken';
    banco.queue.push({ recipeId: 'kit_reparacion', progress: 0 });
    expect(craftableWhileBroken(banco, RECIPES['kit_reparacion'])).toBe(true);
    const ss = sim.stationStatus(banco.id)!;
    expect(ss.jobs[0]!.recipe.id).toBe('kit_reparacion');
    expect(ss.jobs[0]!.index).toBe(1);
    expect(ss.jobs.map((j) => j.index).sort()).toEqual([0, 1]);
    const sk = sim.stationSkill(banco.id);
    if (sk) expect(sk.recipeId).toBe('kit_reparacion');
    // Con el banco sano, el orden de la cola de siempre.
    banco.status = 'active';
    expect(sim.stationStatus(banco.id)!.jobs[0]!.recipe.id).toBe('cana');
  });
});

describe('guardado del minijuego (SAVE_VERSION 1, campos opcionales)', () => {
  it('la espera del martillo y la vuelta del guiso sobreviven a guardar y cargar', () => {
    const a = benchSim();
    expect(a.sim.hammerStrike(a.banco.id, true).ok).toBe(true);
    const s1 = new Simulation(deserialize(serialize(a.sim.state)));
    const b1 = s1.state.ship.modules.find((m) => m.id === a.banco.id)!;
    expect((b1.queue[0] as SkillJob).hitAt).toBe(a.job().hitAt);
    expect(s1.hammerStrike(b1.id, true).ok).toBe(false); // sigue la espera

    const c = stoveSim();
    const w = flipWindow(RECIPES['pescado_asado']!);
    while (c.job().progress < w.from + 0.5) c.sim.tick(0.25);
    expect(c.sim.flipFood(c.cocina.id).ok).toBe(true);
    const s2 = new Simulation(deserialize(serialize(c.sim.state)));
    const c2 = s2.state.ship.modules.find((m) => m.id === c.cocina.id)!;
    expect((c2.queue[0] as SkillJob).flip).toBe(true);
    expect(s2.flipFood(c2.id).ok).toBe(false);
  });

  it('valores raros o ausentes no rompen nada: cuentan como «sin golpe» y «sin vuelta»', () => {
    const a = benchSim();
    const raw = JSON.parse(serialize(a.sim.state));
    const bench = raw.ship.modules.find((m: { id: number }) => m.id === a.banco.id);
    bench.queue[0].hitAt = 'ayer';
    const s1 = new Simulation(deserialize(JSON.stringify(raw)));
    const b1 = s1.state.ship.modules.find((m) => m.id === a.banco.id)!;
    expect(s1.stationSkill(b1.id)).toMatchObject({ kind: 'martillo', coolLeft: 0 });
    expect(s1.hammerStrike(b1.id, true).ok).toBe(true);
    // Un minuto «del futuro» tampoco bloquea el martillo para siempre.
    (b1.queue[0] as SkillJob).hitAt = s1.state.time + 999;
    expect(s1.hammerStrike(b1.id, false).ok).toBe(true);

    const c = stoveSim();
    const w = flipWindow(RECIPES['pescado_asado']!);
    while (c.job().progress < w.from + 0.5) c.sim.tick(0.25);
    const raw2 = JSON.parse(serialize(c.sim.state));
    raw2.ship.modules.find((m: { id: number }) => m.id === c.cocina.id).queue[0].flip = 'sí';
    const s2 = new Simulation(deserialize(JSON.stringify(raw2)));
    const c2 = s2.state.ship.modules.find((m) => m.id === c.cocina.id)!;
    expect(s2.stationSkill(c2.id)).toMatchObject({ state: 'abierta' });
    expect(s2.flipFood(c2.id).ok).toBe(true);
  });
});

describe('panel: el minijuego vive en «En marcha» (ronda 5)', () => {
  it('banco: «Martillar» con la tecla dibujada; cocina: «¡Dale la vuelta!» solo en su momento', () => {
    const a = benchSim();
    const t = vtext(renderStation(fakeEnv(a.sim), a.banco.id));
    expect(t).toContain('Martillar');
    expect(t).toContain('Clic');
    const c = stoveSim();
    c.sim.tick(0.25);
    expect(vtext(renderStation(fakeEnv(c.sim), c.cocina.id))).not.toContain('¡Dale la vuelta!');
    const w = flipWindow(RECIPES['pescado_asado']!);
    while (c.job().progress < w.from + 0.5) c.sim.tick(0.25);
    expect(vtext(renderStation(fakeEnv(c.sim), c.cocina.id))).toContain('¡Dale la vuelta!');
  });
});

/* ------------------------------------------------------------------ */
/* Ronda 7: con un trabajo tuyo en marcha, el panel se centra en él    */
/* ------------------------------------------------------------------ */

type VN = { tag?: string; props?: Record<string, unknown>; children?: unknown[] };

/** Nodos del árbol virtual con una clase. */
function byClass(v: unknown, cls: string, out: VN[] = []): VN[] {
  if (!v || typeof v !== 'object') return out;
  if (Array.isArray(v)) {
    for (const c of v) byClass(c, cls, out);
    return out;
  }
  const n = v as VN & Record<string, unknown>;
  if (n.tag !== undefined) {
    const c = String(n.props?.['class'] ?? '');
    if (c.split(/\s+/).includes(cls)) out.push(n);
    for (const k of n.children ?? []) byClass(k, cls, out);
    return out;
  }
  for (const k of ['head', 'tabs', 'body', 'foot']) byClass(n[k], cls, out);
  return out;
}

describe('estación con trabajo en marcha (ronda 7)', () => {
  it('banco martillando: sin carrusel, sin «Fabricar» ni «Más»; el martillo en grande con Espacio y Clic', () => {
    const a = benchSim();
    const env = fakeEnv(a.sim);
    const view = renderStation(env, a.banco.id);
    expect(byClass(view, 'st-focus')).toHaveLength(1);
    expect(byClass(view, 'rc-carousel')).toHaveLength(0);
    expect(byClass(view, 'st-go')).toHaveLength(0);
    expect(byClass(view, 'st-more')).toHaveLength(0);
    expect(byClass(view, 'st-now-big')).toHaveLength(1);
    expect(byClass(view, 'st-beat')).toHaveLength(1);
    const t = vtext(view);
    expect(t).toContain('Martillar');
    expect(t).toContain('Espacio');
    expect(t).toContain('Clic');
    expect(t).toContain('Otra receta');
    // El consejo «Fabricar ×1» no sale mientras martilleas.
    expect(byClass(view, 'st-tut')).toHaveLength(0);
  });

  it('«Otra receta» devuelve la vista completa, y «Fabricar» no late mientras trabajas', () => {
    const a = benchSim();
    const env = fakeEnv(a.sim);
    const view = renderStation(env, a.banco.id);
    const other = byClass(view, 'st-other')[0];
    expect(other).toBeDefined();
    (other!.props!['onclick'] as (e: unknown) => void)({ stopPropagation: () => {} });
    const full = renderStation(env, a.banco.id);
    expect(byClass(full, 'st-focus')).toHaveLength(0);
    expect(byClass(full, 'rc-carousel')).toHaveLength(1);
    expect(byClass(full, 'st-go')).toHaveLength(1);
    expect(byClass(full, 'busy')).toHaveLength(1);
    expect(byClass(full, 'st-tut')).toHaveLength(0);
    // La ficha «En marcha» sigue ahí, en su tira de siempre.
    expect(byClass(full, 'st-now')).toHaveLength(1);
    expect(byClass(full, 'st-now-big')).toHaveLength(0);
  });

  it('lo de los gatitos no centra el panel (no es tuyo ni se martillea)', () => {
    const sim = new Simulation(createNewGame(1));
    const banco = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    banco.queue.length = 0;
    banco.queue.push({ recipeId: 'cana', progress: 2, by: 'npc' } as never);
    const view = renderStation(fakeEnv(sim), banco.id);
    expect(byClass(view, 'st-focus')).toHaveLength(0);
    expect(byClass(view, 'rc-carousel')).toHaveLength(1);
  });

  it('cocina dando la vuelta: «¡Dale la vuelta!» en grande, sin pestañas ni recetas', () => {
    const c = stoveSim();
    const w = flipWindow(RECIPES['pescado_asado']!);
    while (c.job().progress < w.from + 0.5) c.sim.tick(0.25);
    const view = renderStation(fakeEnv(c.sim), c.cocina.id);
    expect(byClass(view, 'st-focus')).toHaveLength(1);
    expect(view?.tabs ?? null).toBeNull();
    expect(byClass(view, 'rc-carousel')).toHaveLength(0);
    const t = vtext(view);
    expect(t).toContain('¡Dale la vuelta!');
    expect(t).toContain('Espacio');
  });

  it('primera vez en el banco con «Fabrica una caña» pendiente: la caña sale elegida y la primera', () => {
    const sim = new Simulation(createNewGame(1));
    const banco = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    banco.queue.length = 0;
    sim.state.tutorial.done = sim.state.tutorial.done.filter((id) => id !== 'fabricar');
    const view = renderStation(fakeEnv(sim), banco.id);
    const rows = byClass(view, 'rc-row');
    expect(rows.length).toBeGreaterThan(1);
    expect(String(rows[0]!.props!['class'])).toContain('sel');
    expect((rows[0] as { key?: unknown }).key).toBe('cana');
    expect(rows.filter((r) => String(r.props!['class']).split(' ').includes('sel'))).toHaveLength(1);
  });
});
