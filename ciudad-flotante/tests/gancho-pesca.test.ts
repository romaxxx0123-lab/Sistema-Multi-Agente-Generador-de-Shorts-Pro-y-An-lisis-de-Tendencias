/**
 * Ronda 7 · gancho y primer pez que no frustran (informe de la crítica 5, puntos 3 y 7).
 *
 * - Gancho: con el resto en la mira (aro verde) el garfio va a la posición PREVISTA del resto al caer
 *   (posición + deriva relativa al barco × tiempo de impulso y vuelo); con el barco navegando, apuntar
 *   encima basta. Mientras el paso «gancho» del tutorial siga abierto, 1,5 m más de radio de captura.
 *   El fallo dice «¡Casi!».
 * - Primer pez del juego: pelea sin carácter, zona verde un 30 % más ancha y la pista grande «Mantén»
 *   junto a la barra. Desde el segundo pez, todo como siempre.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { GameContext } from '../src/game/context';
import { ToolEffects } from '../src/game/tools/effects';
import type { ToolEnv } from '../src/game/tools/env';
import { FishingTool, firstFishPending } from '../src/game/tools/fishing';
import {
  driftAhead,
  HOOK_LESSON_BONUS,
  HOOK_MISS_TEXT,
  hookCatchRadius,
  hookFlight,
  hookLessonPending,
  HookTool,
  hookTimeToLand,
} from '../src/game/tools/hook';
import { coachCue, COACH_WORD, type CoachCue, FIRST_FISH_ZONE, ReelGame, REEL_TIME, zoneHalf } from '../src/game/tools/minigame';
import type { DebrisTarget, RailInfo } from '../src/game/tools/targets';
import type { ViewModel } from '../src/game/tools/viewmodel';
import { DEBRIS_RADIUS } from '../src/render/ship/debrisModels';
import { SEA_CURRENT, spawnDebris } from '../src/sim/debris';
import { TIME_SCALE, VISUAL_DRIFT } from '../src/sim/constants';
import { createNewGame } from '../src/sim/newGame';
import { Simulation } from '../src/sim/Simulation';
import { dismissTutorial, markTutorial } from '../src/sim/tutorial';
import type { Debris, DebrisKind } from '../src/sim/types';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Gancho                                                              */
/* ------------------------------------------------------------------ */

/** Deriva de los restos a 6 nudos (m por minuto de juego = m/s reales). */
const DRIFT_6KN = VISUAL_DRIFT + SEA_CURRENT;

interface HookRig {
  env: ToolEnv;
  sim: Simulation;
  collected: number[];
  toasts: string[];
}

function hookRig(lesson: boolean): HookRig {
  const sim = new Simulation(createNewGame(1));
  sim.state.player.pos = { x: 4, y: 3.2, z: 6.8 };
  if (!lesson) markTutorial(sim, 'gancho');
  const collected: number[] = [];
  const toasts: string[] = [];
  (sim as unknown as { collectDebris: (id: number) => unknown }).collectDebris = (id: number) => {
    collected.push(id);
    return { ok: true, msg: 'ok' };
  };
  const env: ToolEnv = {
    ctx: { sim, renderer: { worldRoot: new THREE.Group() } } as unknown as GameContext,
    vm: { play() {}, stop() {}, setPart() {}, kick() {} } as unknown as ViewModel,
    fx: new ToolEffects(new THREE.Scene()),
    handWorld: (_a, out) => out.set(4, 4.6, 7.2),
    shipToWorld: (x, y, z, out) => out.set(x, y, z),
    waterHeight: () => 0,
    sfx() {},
    toast: (t) => {
      toasts.push(t);
    },
    toolUsed() {},
  };
  return { env, sim, collected, toasts };
}

/** Resto a `dist` m del jugador (por su costado, algo hacia proa) derivando hacia popa a `drift` m/s. */
function place(sim: Simulation, kind: DebrisKind, dist: number, drift: number): DebrisTarget {
  const p = sim.state.player.pos;
  const dx = 3;
  const d = spawnDebris(sim, kind, { x: p.x + dx, z: p.z + Math.sqrt(dist * dist - dx * dx) }, { loot: [], lateral: 0, spin: 0 });
  d.vel.x = -drift;
  d.vel.z = 0;
  return { debris: d, dist: Math.hypot(d.pos.x - p.x, d.pos.z - p.z), point: { x: d.pos.x, y: 0.25, z: d.pos.z } };
}

/**
 * La diana como la calcula `Interaction.hookAim` con la mira CENTRADA en el resto: el punto del rayo
 * más cercano al resto (el propio resto) más media deriva de ayuda; aro verde si el resto, adelantado
 * su deriva durante el vuelo, queda dentro del radio. Al gancho le llega `radius + 0.35`.
 */
function centeredAim(t: DebrisTarget): { at: { x: number; y: number; z: number }; radius: number; ok: boolean } {
  const d = t.debris;
  const flight = hookFlight(t.dist);
  const vx = d.vel.x * TIME_SCALE;
  const vz = d.vel.z * TIME_SCALE;
  const at = { x: d.pos.x + vx * flight * 0.5, y: 0, z: d.pos.z + vz * flight * 0.5 };
  const radius = (DEBRIS_RADIUS[d.kind] ?? 1) + 0.9 + t.dist * 0.035;
  const ok = Math.hypot(d.pos.x + vx * flight - at.x, d.pos.z + vz * flight - at.z) <= radius;
  return { at, radius, ok };
}

/**
 * Juega el lanzamiento como `Game.step`: en el fotograma del clic la simulación avanza después de la
 * herramienta, y en cada fotograma siguiente la herramienta va antes que la deriva. Devuelve la
 * posición del resto en el fotograma en que cae el garfio.
 */
function playThrow(h: HookTool, d: Debris, dt: number, max = 6): { x: number; z: number } | null {
  const move = () => {
    d.pos.x += d.vel.x * TIME_SCALE * dt;
    d.pos.z += d.vel.z * TIME_SCALE * dt;
  };
  move();
  let landedAt: { x: number; z: number } | null = null;
  for (let t = 0; t < max && h.busy && !landedAt; t += dt) {
    const before = { x: d.pos.x, z: d.pos.z };
    const was = h.phase;
    h.update(dt);
    h.late(dt);
    if (was === 'flying' && h.phase !== 'flying') landedAt = before;
    move();
  }
  return landedAt;
}

describe('[ronda 7] gancho con previsión', () => {
  it('driftAhead: posición + deriva × tiempo; sin deriva o con datos no finitos, la posición', () => {
    const d = { pos: { x: 10, z: 20 }, vel: { x: -2, z: 0.5 } };
    expect(driftAhead(d, 1.5)).toEqual({ x: 10 - 3 * TIME_SCALE, z: 20 + 0.75 * TIME_SCALE });
    expect(driftAhead(d, 1, 2)).toEqual({ x: 6, z: 21 });
    expect(driftAhead({ pos: { x: 1, z: 2 }, vel: { x: Number.NaN, z: 0 } }, 3)).toEqual({ x: 1, z: 2 });
    expect(driftAhead(d, Number.NaN)).toEqual({ x: 10, z: 20 });
    expect(driftAhead(d, -4)).toEqual({ x: 10, z: 20 });
    expect(hookTimeToLand(20)).toBeGreaterThan(hookFlight(20));
  });

  it('con la mira encima de un resto que deriva (6-8 nudos), el garfio cae donde estará y lo engancha', () => {
    let wouldMiss = 0;
    let cases = 0;
    for (const drift of [DRIFT_6KN, 3.4]) {
      for (const kind of ['caja', 'bidon', 'tablones', 'barril'] as const) {
        for (const dist of [12, 18, 23]) {
          for (const dt of [1 / 60, 1 / 30, 0.1]) {
            const { env, sim, collected, toasts } = hookRig(false);
            const t = place(sim, kind, dist, drift);
            const a = centeredAim(t);
            expect(a.ok, `${kind} a ${dist} m: aro verde con la mira encima`).toBe(true);
            const h = new HookTool(env);
            h.throwAt(t, { at: a.at, radius: a.radius + 0.35 });
            expect(h.leading).toBe(true);
            const landed = playThrow(h, t.debris, dt);
            const label = `${kind} a ${dist} m, deriva ${drift.toFixed(2)} m/s, dt ${dt.toFixed(3)}`;
            expect(h.phase, label).toBe('pulling');
            expect(toasts, label).not.toContain(HOOK_MISS_TEXT);
            // El garfio cae encima del resto (no a metros por detrás).
            expect(landed, label).not.toBeNull();
            const g = env.fx.grapnel.position;
            expect(Math.hypot(g.x - t.debris.pos.x, g.z - t.debris.pos.z), label).toBeLessThan(1);
            // Antes caía en la diana: ¿habría fallado?
            cases++;
            if (landed && Math.hypot(landed.x - a.at.x, landed.z - a.at.z) > h.catchRadius) wouldMiss++;
            // Se recoge al terminar el arrastre.
            for (let k = 0; k < 400 && h.phase === 'pulling'; k++) h.update(1 / 60);
            expect(collected, label).toEqual([t.debris.id]);
          }
        }
      }
    }
    // Estos tiros con la mira centrada se iban «¡Al agua!» con la diana fija (el fallo de la crítica 5).
    expect(wouldMiss).toBeGreaterThan(cases / 4);
  });

  it('aro rojo (la mira lejos del resto): cae en la diana y dice solo «¡Casi!»', () => {
    const { env, sim, collected, toasts } = hookRig(false);
    const t = place(sim, 'caja', 16, DRIFT_6KN);
    const a = centeredAim(t);
    const at = { x: a.at.x + 7, y: 0, z: a.at.z };
    const h = new HookTool(env);
    h.throwAt(t, { at, radius: a.radius + 0.35 });
    expect(h.leading).toBe(false);
    playThrow(h, t.debris, 1 / 60);
    expect(h.phase).toBe('retract');
    expect(toasts).toEqual([HOOK_MISS_TEXT]);
    expect(HOOK_MISS_TEXT).toBe('¡Casi!');
    // El garfio cayó en la diana, no en el resto.
    expect(Math.hypot(env.fx.grapnel.position.x - at.x, env.fx.grapnel.position.z - at.z)).toBeLessThan(1.5);
    for (let k = 0; k < 200 && h.busy; k++) h.update(1 / 60);
    expect(h.busy).toBe(false);
    expect(collected).toEqual([]);
  });

  it('si el barco frena en pleno vuelo, la previsión se corrige sola y sigue enganchando', () => {
    const { env, sim, collected } = hookRig(false);
    const t = place(sim, 'bidon', 20, 3.4);
    const a = centeredAim(t);
    const h = new HookTool(env);
    h.throwAt(t, { at: a.at, radius: a.radius + 0.35 });
    // Media vuelta de vuelo y el barco se para (fondeo): el resto deja de derivar.
    const dt = 1 / 60;
    t.debris.pos.x += t.debris.vel.x * dt;
    for (let k = 0; k < 600 && h.busy && h.phase !== 'pulling'; k++) {
      if (k === 40) t.debris.vel.x = 0;
      h.update(dt);
      h.late(dt);
      t.debris.pos.x += t.debris.vel.x * dt;
    }
    expect(h.phase).toBe('pulling');
    for (let k = 0; k < 400 && h.phase === 'pulling'; k++) h.update(dt);
    expect(collected).toEqual([t.debris.id]);
  });

  it('sin deriva (restos del primer encargo, quietos en el marco del barco) todo sigue igual', () => {
    const { env, sim, collected } = hookRig(false);
    const t = place(sim, 'tablones', 14, 0);
    const a = centeredAim(t);
    const h = new HookTool(env);
    h.throwAt(t, { at: a.at, radius: a.radius + 0.35 });
    playThrow(h, t.debris, 1 / 60);
    expect(h.phase).toBe('pulling');
    for (let k = 0; k < 400 && h.phase === 'pulling'; k++) h.update(1 / 60);
    expect(collected).toEqual([t.debris.id]);
  });
});

describe('[ronda 7] gancho en el tutorial: radio de captura más generoso', () => {
  it('hookLessonPending: abierto en una partida nueva; cerrado al hacer el paso o descartar el tutorial', () => {
    const sim = new Simulation(createNewGame(1));
    expect(hookLessonPending(sim)).toBe(true);
    markTutorial(sim, 'gancho');
    expect(hookLessonPending(sim)).toBe(false);
    const sim2 = new Simulation(createNewGame(2));
    dismissTutorial(sim2);
    expect(hookLessonPending(sim2)).toBe(false);
    expect(hookLessonPending({ state: {} })).toBe(false);
  });

  it('hookCatchRadius: +1,5 m (al menos) con la lección abierta; mínimo 0,5 m y nunca NaN', () => {
    expect(HOOK_LESSON_BONUS).toBeGreaterThanOrEqual(1.5);
    expect(hookCatchRadius(2, false)).toBe(2);
    expect(hookCatchRadius(2, true)).toBe(2 + HOOK_LESSON_BONUS);
    expect(hookCatchRadius(0.1, false)).toBe(0.5);
    expect(hookCatchRadius(Number.NaN, false)).toBe(0.5);
    expect(hookCatchRadius(Number.NaN, true)).toBe(0.5 + HOOK_LESSON_BONUS);
  });

  it('un tiro desviado 3 m engancha mientras el paso «gancho» sigue abierto; después, «¡Casi!»', () => {
    const run = (lesson: boolean) => {
      const rig = hookRig(lesson);
      const t = place(rig.sim, 'caja', 15, 0);
      const h = new HookTool(rig.env);
      // Diana a 3 m del resto, con un radio de 2 m (fuera del aro).
      h.throwAt(t, { at: { x: t.debris.pos.x + 3, y: 0, z: t.debris.pos.z }, radius: 2 });
      const r = h.catchRadius;
      playThrow(h, t.debris, 1 / 60);
      const phase = h.phase;
      for (let k = 0; k < 400 && h.busy; k++) h.update(1 / 60);
      return { r, phase, collected: rig.collected.length, toasts: rig.toasts };
    };
    const tut = run(true);
    expect(tut.r).toBeCloseTo(2 + HOOK_LESSON_BONUS, 9);
    expect(tut.phase).toBe('pulling');
    expect(tut.collected).toBe(1);
    expect(tut.toasts).not.toContain(HOOK_MISS_TEXT);
    const after = run(false);
    expect(after.r).toBeCloseTo(2, 9);
    expect(after.phase).toBe('retract');
    expect(after.collected).toBe(0);
    expect(after.toasts).toContain(HOOK_MISS_TEXT);
  });
});

/* ------------------------------------------------------------------ */
/* Primer pez                                                          */
/* ------------------------------------------------------------------ */

interface FishRig {
  env: ToolEnv;
  stats: { fishCaught: number; daysSurvived: number };
  toasts: string[];
}

/** Caña con una sim mínima: siempre pica una sardina (carácter «nervioso», como en la crítica 5). */
function fishRig(fishCaught: number, pecera?: Record<string, unknown>): FishRig {
  const toasts: string[] = [];
  const stats = { fishCaught, daysSurvived: 0 };
  const sim = {
    state: { player: { pos: { x: 0, y: 3.2, z: 6 }, stats }, collection: pecera ? { fish: pecera, seq: 0 } : undefined },
    fishBiteDelay: () => 2,
    hookFish: () => ({ id: 'sardina', name: 'Sardina', rarity: 'comun', temper: 'nervioso', cm: 18, size: 0.6, vivo: 0 }),
    releaseFish: () => {},
    catchFish: () => {
      stats.fishCaught++;
      return { ok: true, msg: '¡Pescas un pescado!' };
    },
  };
  const env: ToolEnv = {
    ctx: { sim } as unknown as GameContext,
    vm: { play() {}, stop() {}, setPart() {}, kick() {} } as unknown as ViewModel,
    fx: new ToolEffects(new THREE.Scene()),
    handWorld: (_a, out) => out.set(0, 4.5, 6.5),
    shipToWorld: (x, y, z, out) => out.set(x, y, z),
    waterHeight: () => 0,
    sfx() {},
    toast: (t) => {
      toasts.push(t);
    },
    toolUsed() {},
  };
  return { env, stats, toasts };
}

const RAIL = { ok: true, reason: null, nx: 0, nz: 1, edgeX: 0, edgeZ: 7, edgeDist: 0.5, posOk: true } as RailInfo;

function runUntil(f: FishingTool, phase: string, max = 20): void {
  for (let t = 0; f.phase !== phase && t < max; t += 1 / 60) {
    f.update(1 / 60);
    f.late(1 / 60);
  }
}

/** Lanza, espera la picada y hace clic: devuelve la caña ya peleando. */
function hookOne(f: FishingTool): void {
  if (f.phase === 'idle') f.cast(RAIL, { x: 0, y: 0, z: 1 });
  runUntil(f, 'bite');
  f.click();
}

/** Jugadora novata: sigue la pista grande, pero reacciona `lag` fotogramas tarde. */
function followCoach(g: ReelGame, fps: number, lag: number): ReelGame {
  let cue: CoachCue = 'hold';
  const seen: boolean[] = [];
  for (let i = 0; i < fps * (REEL_TIME + 1) && g.result === 'playing'; i++) {
    cue = coachCue(g, cue);
    seen.push(cue === 'hold');
    const hold = seen.length > lag ? seen[seen.length - 1 - lag]! : true;
    g.step(1 / fps, hold);
  }
  return g;
}

describe('[ronda 7] primer pez fácil', () => {
  it('firstFishPending: ningún pez en las estadísticas ni en la Pecera', () => {
    expect(firstFishPending({ player: { stats: { fishCaught: 0 } } })).toBe(true);
    expect(firstFishPending({ player: { stats: { fishCaught: 1 } } })).toBe(false);
    expect(firstFishPending({ player: { stats: { fishCaught: 0 } }, collection: { fish: {} } })).toBe(true);
    expect(firstFishPending({ player: { stats: { fishCaught: 0 } }, collection: { fish: { sardina: { n: 1 } } } })).toBe(false);
    expect(firstFishPending({ player: { stats: { fishCaught: Number.NaN } } })).toBe(true);
    expect(firstFishPending({})).toBe(true);
    // Una partida nueva de verdad empieza sin peces.
    expect(firstFishPending(new Simulation(createNewGame(1)).state)).toBe(true);
  });

  it('la primera pelea: sin carácter, zona verde un 30 % más ancha y la pista grande «Mantén»', () => {
    const { env } = fishRig(0);
    const f = new FishingTool(env, lcg(4));
    hookOne(f);
    expect(f.phase).toBe('fight');
    expect(f.firstFight).toBe(true);
    expect(f.hooked?.temper).toBe('nervioso');
    const g = f.game!;
    expect(g.temper).toBeNull();
    expect(FIRST_FISH_ZONE).toBeCloseTo(1.3, 9);
    expect(g.half).toBeCloseTo(zoneHalf(g.vivo) * 1.3, 9);
    expect(f.coach).toBe('hold');
    expect(COACH_WORD.hold).toBe('Mantén');
    // Tirando sin parar, al pasar de la mitad de la zona la pista dice «Suelta» (antes de romper).
    for (let k = 0; k < 120 && f.coach === 'hold'; k++) {
      f.setHold(true);
      f.update(1 / 60);
    }
    expect(f.coach).toBe('release');
    expect(COACH_WORD.release).toBe('Suelta');
    expect(g.result).toBe('playing');
    expect(g.tension).toBeLessThan(0.9);
    // Sin carácter: nunca da tirones.
    for (let k = 0; k < 600 && f.phase === 'fight'; k++) {
      f.setHold(g.autoHold());
      f.update(1 / 60);
    }
    expect(g.jerks).toBe(0);
  });

  it('desde el segundo pez, todo como siempre (carácter, zona normal y sin pista grande)', () => {
    const { env, stats } = fishRig(0);
    const f = new FishingTool(env, lcg(6));
    hookOne(f);
    expect(f.firstFight).toBe(true);
    for (let k = 0; k < 60 * (REEL_TIME + 1) && f.phase === 'fight'; k++) {
      f.setHold(f.game!.autoHold());
      f.update(1 / 60);
      f.late(1 / 60);
    }
    expect(f.lastFight?.result).toBe('caught');
    expect(stats.fishCaught).toBeGreaterThan(0);
    runUntil(f, 'idle', 3);
    // Segundo pez.
    hookOne(f);
    expect(f.phase).toBe('fight');
    expect(f.firstFight).toBe(false);
    expect(f.game!.temper).toBe('nervioso');
    expect(f.game!.half).toBeCloseTo(zoneHalf(f.game!.vivo), 9);
    expect(f.coach).toBeNull();
    // Y una partida con peces ya anotados en la Pecera tampoco repite la pelea fácil.
    const old = fishRig(0, { sardina: { n: 2, best: 20, first: 0 } });
    const f2 = new FishingTool(old.env, lcg(8));
    hookOne(f2);
    expect(f2.firstFight).toBe(false);
    expect(f2.game!.temper).toBe('nervioso');
  });

  it('quien sigue la pista grande saca el primer pez aunque reaccione tarde (≈0,25 s)', () => {
    let caught = 0;
    let total = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const vivo of [0.08, 0.25, 0.4]) {
        const g = followCoach(new ReelGame(lcg(seed), vivo, null, { zoneScale: FIRST_FISH_ZONE }), 60, 15);
        total++;
        if (g.result === 'caught') caught++;
      }
    }
    expect(caught).toBe(total);
  });

  it('la zona más ancha no se sale de la barra ni toca la rotura', () => {
    for (const vivo of [0, 0.5, 1]) {
      const g = new ReelGame(lcg(3), vivo, null, { zoneScale: FIRST_FISH_ZONE });
      for (let t = 0; t < REEL_TIME; t += 0.05) {
        const c = g.centerAt(t);
        expect(c - g.half).toBeGreaterThan(0);
        expect(c + g.half).toBeLessThanOrEqual(0.9 + 1e-9);
      }
    }
    // Opciones raras: sin cambios (NaN) o acotadas.
    expect(new ReelGame(lcg(1), 0.2, null, { zoneScale: Number.NaN }).half).toBeCloseTo(zoneHalf(0.2), 9);
    expect(new ReelGame(lcg(1), 0.2, null, { zoneScale: 50 }).half).toBeLessThanOrEqual(zoneHalf(0.2) * 1.6 + 1e-9);
    expect(new ReelGame(lcg(1), 0.2).half).toBeCloseTo(zoneHalf(0.2), 9);
  });

  it('coachCue: «Suelta» por encima de la mitad de la zona, «Mantén» por debajo, con histéresis', () => {
    const g = { tension: 0.3, center: 0.5, half: 0.2 };
    expect(coachCue(g)).toBe('hold');
    expect(coachCue({ ...g, tension: 0.6 })).toBe('release');
    // Dentro de la banda central se mantiene lo último que dijo (no parpadea).
    expect(coachCue({ ...g, tension: 0.52 }, 'release')).toBe('release');
    expect(coachCue({ ...g, tension: 0.52 }, 'hold')).toBe('hold');
    expect(coachCue({ ...g, tension: 0.4 }, 'release')).toBe('hold');
    expect(coachCue({ ...g, tension: Number.NaN }, 'release')).toBe('hold');
  });
});
