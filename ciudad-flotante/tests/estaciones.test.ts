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
import { craftableWhileBroken, FLIP_BONUS, flippable, flipWindow, HAMMER_COOLDOWN_MIN, HAMMER_HITS_MAX, HAMMER_HITS_MIN, hammerHitsFor, waitsForPlayer } from '../src/sim/stations';
import { fuelMinutes } from '../src/sim/utilities';
import { currentTutorial } from '../src/sim/tutorial';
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

/** Golpes buenos, con su espera, hasta `n` aciertos (o hasta que no quede nada tuyo en el banco). */
function strikes(sim: Simulation, banco: ModuleInstance, n: number): number {
  let ok = 0;
  for (let i = 0; i < n * 3 && ok < n; i++) {
    if (sim.hammerStrike(banco.id, true).ok) ok++;
    sim.tick(HAMMER_COOLDOWN_MIN + 0.01);
  }
  return ok;
}

/** La misma partida sin gatitos a bordo (no comen de la despensa ni encargan nada mientras esperas). */
function quiet<T extends { sim: Simulation }>(x: T): T {
  x.sim.state.npcs = [];
  return x;
}

const canas = (sim: Simulation): number => sim.state.player.inventory.slots.reduce((t, x) => t + (x?.id === 'cana' ? x.qty : 0), 0);

describe('banco: sin martillo no se fabrica (ronda 8)', () => {
  it('cada pieza pide de 3 a 7 golpes buenos según el tiempo de su receta', () => {
    expect(hammerHitsFor(RECIPES['tornillos']!)).toBe(3);
    expect(hammerHitsFor(RECIPES['cana']!)).toBe(4);
    expect(hammerHitsFor(RECIPES['kit_reparacion']!)).toBe(5);
    expect(hammerHitsFor(RECIPES['botiquin']!)).toBe(6);
    expect(hammerHitsFor(RECIPES['abrigo']!)).toBe(7);
    expect(hammerHitsFor(RECIPES['pieza_improvisada']!)).toBe(7);
    for (const r of Object.values(RECIPES).filter((x) => x.station === 'banco')) {
      expect(hammerHitsFor(r)).toBeGreaterThanOrEqual(HAMMER_HITS_MIN);
      expect(hammerHitsFor(r)).toBeLessThanOrEqual(HAMMER_HITS_MAX);
    }
  });

  it('sin golpes no avanza nunca, ni en horas: la pieza espera en el banco', () => {
    const { sim, banco, job } = quiet(benchSim());
    for (let i = 0; i < 20; i++) sim.tick(30);
    expect(banco.queue.some((j) => j.recipeId === 'cana')).toBe(true);
    expect(job().progress).toBe(0);
    expect(canas(sim)).toBe(0);
    expect(sim.state.tutorial.done).not.toContain('fabricar');
    const ss = sim.stationStatus(banco.id)!;
    expect(ss.status).toBe('Esperando martillazos');
    expect(ss.jobs[0]).toMatchObject({ etaMin: null, hits: 0, need: 4, progress: 0 });
    // Mientras haya una pieza tuya hay minijuego (con sus golpes).
    expect(sim.stationSkill(banco.id)).toMatchObject({ kind: 'martillo', hits: 0, need: 4, coolLeft: 0 });
  });

  it('golpe bueno: +1 golpe y avance = golpes / necesarios; con el último, la caña sale ya', () => {
    const { sim, banco, job } = benchSim();
    const r = RECIPES['cana']!;
    for (let k = 1; k <= 3; k++) {
      expect(sim.hammerStrike(banco.id, true).ok).toBe(true);
      expect(job().progress).toBeCloseTo((k / 4) * r.time, 9);
      expect(sim.stationSkill(banco.id)).toMatchObject({ hits: k, need: 4 });
      expect(sim.stationStatus(banco.id)!.jobs[0]).toMatchObject({ hits: k, need: 4, etaMin: null });
      sim.tick(HAMMER_COOLDOWN_MIN + 0.01);
      // El tiempo no suma nada entre golpe y golpe.
      expect(job().progress).toBeCloseTo((k / 4) * r.time, 9);
    }
    expect(sim.hammerStrike(banco.id, true).ok).toBe(true);
    expect(banco.queue.some((j) => j.recipeId === 'cana')).toBe(false);
    expect(canas(sim)).toBe(1);
    expect(sim.state.tutorial.done).toContain('fabricar');
    expect(sim.stationSkill(banco.id)).toBeNull();
  });

  it('golpe flojo: no avanza nada, suena a golpe sordo y pide la misma espera', () => {
    const { sim, banco, job } = benchSim();
    const sfx: string[] = [];
    sim.bus.on('sfx', (e) => sfx.push(e.name));
    const inv = JSON.stringify(sim.state.player.inventory);
    expect(sim.hammerStrike(banco.id, false).ok).toBe(true);
    expect(job().progress).toBe(0);
    expect(sim.stationSkill(banco.id)).toMatchObject({ hits: 0 });
    expect(sfx).toContain('herramienta_falla');
    expect(sfx).not.toContain('martillo');
    expect(JSON.stringify(sim.state.player.inventory)).toBe(inv);
    expect(sim.hammerStrike(banco.id, true).ok).toBe(false); // la espera
    // Solo con golpes flojos, nunca sale.
    for (let i = 0; i < 30; i++) {
      sim.hammerStrike(banco.id, false);
      sim.tick(HAMMER_COOLDOWN_MIN + 0.01);
    }
    expect(job().progress).toBe(0);
    expect(canas(sim)).toBe(0);
  });

  it('espera entre golpes: no vale machacar el clic (tampoco tras un golpe flojo)', () => {
    const { sim, banco, job } = benchSim();
    expect(sim.hammerStrike(banco.id, false).ok).toBe(true);
    const again = sim.hammerStrike(banco.id, true);
    expect(again.ok).toBe(false);
    expect(job().progress).toBe(0);
    const sk = sim.stationSkill(banco.id);
    expect(sk?.kind === 'martillo' && sk.coolLeft > 0).toBe(true);
    sim.tick(HAMMER_COOLDOWN_MIN / 3);
    expect(sim.hammerStrike(banco.id, true).ok).toBe(false);
    sim.tick(HAMMER_COOLDOWN_MIN);
    expect(sim.hammerStrike(banco.id, true).ok).toBe(true);
    expect(job().progress).toBeCloseTo(10 / 4, 9);
  });

  it('lo tuyo espera sin bloquear a los gatitos: el banco sigue con lo de ellos', () => {
    const { sim, banco, job } = quiet(benchSim());
    banco.queue.push({ recipeId: 'tornillos', progress: 0, by: 'npc' } as never);
    const tray0 = banco.inventory!.slots.reduce((t, x) => t + (x?.id === 'tornillos' ? x.qty : 0), 0);
    for (let i = 0; i < 8; i++) sim.tick(1);
    // La tornillería de los gatitos (6 min) ya está en la bandeja; tu caña, como la dejaste.
    expect(banco.queue.some((j) => (j as SkillJob).by === 'npc')).toBe(false);
    expect(banco.inventory!.slots.reduce((t, x) => t + (x?.id === 'tornillos' ? x.qty : 0), 0)).toBe(tray0 + 4);
    expect(job().recipeId).toBe('cana');
    expect(job().progress).toBe(0);
    expect(strikes(sim, banco, 4)).toBe(4);
    expect(canas(sim)).toBe(1);
  });

  it('waitsForPlayer: tu pieza del banco y tu plato sin vuelta esperan al jugador; lo de los gatitos, no', () => {
    const { sim, banco } = quiet(benchSim());
    expect(waitsForPlayer(banco, banco.queue[0]!)).toBe(true);
    expect(waitsForPlayer(banco, { recipeId: 'tornillos', progress: 0, by: 'npc' } as never)).toBe(false);
    const s = quiet(stoveSim());
    const w = flipWindow(RECIPES['pescado_asado']!);
    expect(waitsForPlayer(s.cocina, s.cocina.queue[0]!)).toBe(false); // aún se asa
    while (s.job().progress < w.to - 1e-6) s.sim.tick(0.25);
    expect(waitsForPlayer(s.cocina, s.cocina.queue[0]!)).toBe(true); // espera la vuelta
    expect(s.sim.flipFood(s.cocina.id).ok).toBe(true);
    expect(waitsForPlayer(s.cocina, s.cocina.queue[0]!)).toBe(false);
    expect(sim.state.time).toBeGreaterThan(0);
  });

  it('lo de los gatitos no se martillea ni pide golpes', () => {
    const g = new Simulation(createNewGame(1));
    const b2 = g.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    b2.queue.length = 0;
    b2.queue.push({ recipeId: 'cana', progress: 2, by: 'npc' });
    expect(g.stationSkill(b2.id)).toBeNull();
    expect(g.hammerStrike(b2.id, true).ok).toBe(false);
    expect(b2.queue[0]!.progress).toBe(2);
    expect(g.stationStatus(b2.id)!.jobs[0]!.etaMin).not.toBeNull();
    g.tick(9);
    expect(b2.queue).toHaveLength(0);
  });

  it('el golpe que remata una pieza pasa la espera a la siguiente tuya', () => {
    const { sim, banco } = benchSim();
    addItem(sim.state.player.inventory, 'chatarra', 2);
    expect(sim.queueCraft(banco.id, 'tornillos', 1).ok).toBe(true);
    expect(strikes(sim, banco, 3)).toBe(3);
    expect(sim.hammerStrike(banco.id, true).ok).toBe(true); // el cuarto remata la caña
    expect(canas(sim)).toBe(1);
    expect(sim.stationSkill(banco.id)).toMatchObject({ recipeId: 'tornillos', hits: 0, need: 3 });
    expect(sim.hammerStrike(banco.id, true).ok).toBe(false); // sigue la espera
  });

  it('banco averiado: el kit de reparación tuyo también va a martillazos', () => {
    const sim = new Simulation(createNewGame(1));
    const banco = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    banco.queue.length = 0;
    banco.status = 'broken';
    banco.queue.push({ recipeId: 'kit_reparacion', progress: 0 });
    for (let i = 0; i < 10; i++) sim.tick(10);
    expect(banco.queue).toHaveLength(1);
    expect(sim.stationSkill(banco.id)).toMatchObject({ kind: 'martillo', recipeId: 'kit_reparacion', need: 5 });
    expect(strikes(sim, banco, 5)).toBe(5);
    expect(banco.queue).toHaveLength(0);
    expect(sim.state.player.inventory.slots.some((s) => s?.id === 'kit_reparacion')).toBe(true);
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
    expect(sim.stationSkill(banco.id)).toMatchObject({ recipeId: 'kit_reparacion' });
    // Con el banco sano, el orden de la cola de siempre.
    banco.status = 'active';
    expect(sim.stationStatus(banco.id)!.jobs[0]!.recipe.id).toBe('cana');
  });
});

describe('cocina: sin vuelta no se termina (ronda 8)', () => {
  const fuel = (c: ModuleInstance): number => fuelMinutes(c);
  const asados = (s: Simulation): number => s.state.player.inventory.slots.reduce((t, x) => t + (x?.id === 'pescado_asado' ? x.qty : 0), 0);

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
    let t = 0;
    while (a.cocina.queue.length && t < 30) (a.sim.tick(0.25), (t += 0.25));
    expect(asados(a.sim)).toBe(1);
  });

  it('sin vuelta: al final de la ventana espera en el fuego, sin gastar leña, y no sale nunca', () => {
    const { sim, cocina, job } = quiet(stoveSim());
    const w = flipWindow(RECIPES['pescado_asado']!);
    while (job().progress < w.to - 1e-6) sim.tick(0.25);
    expect(job().progress).toBeCloseTo(w.to, 9);
    expect(sim.stationSkill(cocina.id)).toMatchObject({ kind: 'vuelta', state: 'pasada' });
    expect(sim.stationStatus(cocina.id)!.status).toBe('Esperando la vuelta');
    // Sin cuenta atrás congelada: el plato no tiene hora hasta que le des la vuelta.
    expect(sim.stationStatus(cocina.id)!.jobs[0]!.etaMin).toBeNull();
    const f0 = fuel(cocina);
    for (let i = 0; i < 12; i++) sim.tick(10);
    expect(job().progress).toBeCloseTo(w.to, 9);
    expect(fuel(cocina)).toBeCloseTo(f0, 6);
    expect(cocina.powered).toBe(false);
    expect(asados(sim)).toBe(0);
    expect(sim.state.tutorial.done).not.toContain('cocinar');
  });

  it('tarde: la vuelta aún vale, sin adelanto, y entonces el plato se termina', () => {
    const { sim, cocina, job } = quiet(stoveSim());
    const r = RECIPES['pescado_asado']!;
    const w = flipWindow(r);
    for (let i = 0; i < 20; i++) sim.tick(1);
    expect(sim.stationSkill(cocina.id)).toMatchObject({ state: 'pasada' });
    expect(sim.flipFood(cocina.id).ok).toBe(true);
    expect(job().flip).toBe(true);
    expect(job().progress).toBeCloseTo(w.to, 9); // sin adelanto
    expect(sim.stationSkill(cocina.id)).toMatchObject({ state: 'hecha' });
    sim.tick(r.time - w.to - 0.25);
    expect(asados(sim)).toBe(0);
    sim.tick(0.5);
    expect(asados(sim)).toBe(1);
    expect(sim.state.tutorial.done).toContain('cocinar');
  });

  it('lo de los gatitos se cocina solo y el plato que espera no frena lo de detrás', () => {
    const { sim, cocina, job } = quiet(stoveSim());
    cocina.queue.push({ recipeId: 'pescado_asado', progress: 0, by: 'npc' } as never);
    const pantry0 = cocina.inventory!.slots.reduce((t, x) => t + (x?.id === 'pescado_asado' ? x.qty : 0), 0);
    for (let i = 0; i < 8; i++) sim.tick(1);
    // Con tu plato esperando la vuelta, la hora del de detrás no cuenta lo que te falta a ti.
    const st = sim.stationStatus(cocina.id)!;
    const back = RECIPES['pescado_asado']!.time - cocina.queue[1]!.progress;
    expect(st.jobs[0]!.etaMin).toBeNull();
    expect(st.jobs[1]!.etaMin).toBeCloseTo(back / st.speed, 6);
    for (let i = 0; i < 12; i++) sim.tick(1);
    expect(job().by).toBeUndefined();
    expect(cocina.queue).toHaveLength(1);
    expect(cocina.inventory!.slots.reduce((t, x) => t + (x?.id === 'pescado_asado' ? x.qty : 0), 0)).toBe(pantry0 + 1);
  });

  it('destilar agua no se voltea (y sale con el tiempo, como siempre)', () => {
    expect(flippable(RECIPES['destilar'])).toBe(false);
    expect(flippable(RECIPES['guiso'])).toBe(true);
    expect(flippable(RECIPES['cana'])).toBe(false);
  });
});

describe('guardado del minijuego (SAVE_VERSION 1, campos opcionales)', () => {
  it('los golpes, la espera del martillo y la vuelta del guiso sobreviven a guardar y cargar', () => {
    const a = benchSim();
    expect(strikes(a.sim, a.banco, 1)).toBe(1);
    expect(a.sim.hammerStrike(a.banco.id, true).ok).toBe(true);
    const s1 = new Simulation(deserialize(serialize(a.sim.state)));
    const b1 = s1.state.ship.modules.find((m) => m.id === a.banco.id)!;
    expect((b1.queue[0] as SkillJob).hitAt).toBe(a.job().hitAt);
    expect(s1.stationSkill(b1.id)).toMatchObject({ hits: 2, need: 4 });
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

  it('una pieza a medias de un guardado viejo pasa a golpes por su avance (hacia abajo)', () => {
    const a = benchSim();
    const raw = JSON.parse(serialize(a.sim.state));
    const q = raw.ship.modules.find((m: { id: number }) => m.id === a.banco.id).queue[0];
    delete q.hits; // antes de la ronda 8 no había golpes
    q.progress = 7.4; // 74 % de la caña: 2,96 golpes de 4 → 2
    q.ham = 3; // campo de la ronda 6: ya no cuenta
    const s1 = new Simulation(deserialize(JSON.stringify(raw)));
    const b1 = s1.state.ship.modules.find((m) => m.id === a.banco.id)!;
    expect(s1.stationSkill(b1.id)).toMatchObject({ kind: 'martillo', hits: 2, need: 4 });
    s1.tick(1);
    expect((b1.queue[0] as SkillJob & { hits?: number }).hits).toBe(2);
    expect(b1.queue[0]!.progress).toBeCloseTo(5, 9);
    expect(strikes(s1, b1, 2)).toBe(2);
    expect(s1.state.player.inventory.slots.some((s) => s?.id === 'cana')).toBe(true);
  });

  it('valores raros o ausentes no rompen nada: cuentan como «sin golpe» y «sin vuelta»', () => {
    const a = benchSim();
    const raw = JSON.parse(serialize(a.sim.state));
    const bench = raw.ship.modules.find((m: { id: number }) => m.id === a.banco.id);
    bench.queue[0].hitAt = 'ayer';
    bench.queue[0].hits = 'muchos';
    const s1 = new Simulation(deserialize(JSON.stringify(raw)));
    const b1 = s1.state.ship.modules.find((m) => m.id === a.banco.id)!;
    expect(s1.stationSkill(b1.id)).toMatchObject({ kind: 'martillo', coolLeft: 0, hits: 0 });
    expect(s1.hammerStrike(b1.id, true).ok).toBe(true);
    // Un minuto «del futuro» tampoco bloquea el martillo para siempre.
    (b1.queue[0] as SkillJob).hitAt = s1.state.time + 999;
    expect(s1.hammerStrike(b1.id, false).ok).toBe(true);
    // Un número de golpes desmesurado nunca da la pieza por hecha sin el golpe que la remata.
    (b1.queue[0] as SkillJob & { hits?: number }).hits = 99;
    expect(s1.stationSkill(b1.id)).toMatchObject({ hits: 3, need: 4 });
    s1.tick(5);
    expect(b1.queue.some((j) => j.recipeId === 'cana')).toBe(true);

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

describe('tutorial con el minijuego (ronda 8)', () => {
  it('«Fabrica una caña» con tu pieza en el banco pide martillar; al rematarla, se cumple', () => {
    const sim = new Simulation(createNewGame(1));
    sim.state.npcs = [];
    sim.state.tutorial.done.push('mover', 'gancho');
    sim.tick(5);
    expect(currentTutorial(sim)).toMatchObject({ id: 'fabricar' });
    expect(currentTutorial(sim)!.phase).toBeUndefined();
    const banco = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    addItem(sim.state.player.inventory, 'madera', 4);
    addItem(sim.state.player.inventory, 'cuerda', 4);
    expect(sim.queueCraft(banco.id, 'cana', 1).ok).toBe(true);
    sim.tick(1);
    const step = currentTutorial(sim)!;
    expect(step).toMatchObject({ id: 'fabricar', phase: 'martillar' });
    expect(step.text).toMatch(/^Martilla la caña/);
    expect(strikes(sim, banco, 4)).toBe(4);
    expect(sim.state.tutorial.done).toContain('fabricar');
  });

  it('«Cocinar» con tu plato pidiendo la vuelta la pide (aunque ya no quede pescado crudo)', () => {
    const { sim, cocina } = quiet(stoveSim());
    sim.state.tutorial.done.push('mover', 'gancho', 'fabricar', 'pescar');
    for (const inv of [sim.state.player.inventory, ...sim.state.ship.modules.map((m) => m.inventory)]) {
      if (inv) inv.slots = inv.slots.map((s) => (s?.id === 'pescado_crudo' ? null : s));
    }
    const w = flipWindow(RECIPES['pescado_asado']!);
    for (let i = 0; i < 40 && (sim.stationSkill(cocina.id) as { state?: string } | null)?.state !== 'abierta'; i++) sim.tick(0.25);
    const step = currentTutorial(sim);
    expect(step).toMatchObject({ id: 'cocinar', phase: 'voltear' });
    expect(cocina.queue[0]!.progress).toBeLessThan(w.to);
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
  it('banco martillando: sin recetas ni «Fabricar»; el martillo en grande con su tecla (E) y Clic', () => {
    const a = benchSim();
    const env = fakeEnv(a.sim);
    const view = renderStation(env, a.banco.id);
    expect(byClass(view, 'st-focus')).toHaveLength(1);
    expect(byClass(view, 'wb-grid')).toHaveLength(0);
    expect(byClass(view, 'st-go')).toHaveLength(0);
    expect(byClass(view, 'st-more')).toHaveLength(0);
    expect(byClass(view, 'st-now-big')).toHaveLength(1);
    expect(byClass(view, 'st-beat')).toHaveLength(1);
    const t = vtext(view);
    expect(t).toContain('Martillar');
    expect(t).toContain('Clic');
    expect(t).toContain('Otra receta');
    // Ronda 8: la barra entera es el botón del golpe (selector estable de las escenas), con E dibujada.
    const strike = byClass(view, 'wb-strike');
    expect(strike).toHaveLength(1);
    expect(strike[0]!.props!['data-act']).toBe('martillar');
    expect(vtext(strike[0])).toContain('E');
    // Los clavos: tantos como golpes pide la pieza, ninguno clavado aún; sin reloj ni minutos.
    expect(byClass(view, 'wb-nail')).toHaveLength(hammerHitsFor(RECIPES['cana']!));
    expect(byClass(view, 'in')).toHaveLength(0);
    expect(byClass(view, 'wb-eta')).toHaveLength(0);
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
    expect(byClass(full, 'wb-grid')).toHaveLength(1);
    expect(byClass(full, 'st-go')).toHaveLength(1);
    expect(byClass(full, 'busy')).toHaveLength(1);
    expect(byClass(full, 'st-tut')).toHaveLength(0);
    // Tu pieza sigue ahí, en su aro de la cola (clic: vuelve al martillo).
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
    expect(byClass(view, 'wb-grid')).toHaveLength(1);
  });

  it('cocina dando la vuelta: «¡Dale la vuelta!» en grande, sin pestañas ni recetas', () => {
    const c = stoveSim();
    const w = flipWindow(RECIPES['pescado_asado']!);
    while (c.job().progress < w.from + 0.5) c.sim.tick(0.25);
    const view = renderStation(fakeEnv(c.sim), c.cocina.id);
    expect(byClass(view, 'st-focus')).toHaveLength(1);
    expect(view?.tabs ?? null).toBeNull();
    expect(byClass(view, 'wb-grid')).toHaveLength(0);
    const t = vtext(view);
    expect(t).toContain('¡Dale la vuelta!');
    expect(t).toContain('Clic');
    expect(byClass(view, 'wb-flipbtn')[0]!.props!['data-act']).toBe('voltear');
    // La cocina sí lleva su relojito.
    expect(byClass(view, 'wb-eta')).toHaveLength(1);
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
