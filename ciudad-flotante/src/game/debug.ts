/**
 * API de depuración en `window.__game` (para pruebas automáticas con Playwright y para
 * desarrollo). Cada módulo puede registrar comandos propios con `registerDebug`.
 */
import { TIME_SCALE } from '../sim/constants';
import type { GameContext } from './context';

type DebugFn = (...args: never[]) => unknown;
const registry: Record<string, DebugFn> = {};

export function registerDebug(name: string, fn: DebugFn): void {
  registry[name] = fn;
}

export function installDebug(ctx: GameContext): void {
  const api = {
    get ctx() {
      return ctx;
    },
    get sim() {
      return ctx.sim;
    },
    get state() {
      return ctx.sim.state;
    },
    cmd: registry,
  };
  // Ronda 8: el banco solo fabrica a martillazos y el plato pide su vuelta (ver más abajo).
  registerDebug('martillar', ((n?: number, moduleId?: number) => martillar(ctx, n, moduleId)) as never);
  registerDebug('voltear', ((moduleId?: number) => voltear(ctx, moduleId)) as never);
  (window as unknown as { __game: typeof api }).__game = api;
}

/* ---------- Ronda 8: banco a martillazos y plato con su vuelta (escenas y probadores) ---------- */

/**
 * Deja pasar `minutes` minutos de juego: con el paso del juego (fotogramas de 1/60 s, como
 * `cmd.step`) y, si el juego está en pausa, con la simulación directamente.
 */
function waitMinutes(ctx: GameContext, minutes: number): void {
  const sim = ctx.sim;
  const t0 = sim.state.time;
  const step = registry['step'] as unknown as ((frames?: number, dt?: number) => void) | undefined;
  const perFrame = (1 / 60) * TIME_SCALE * (Number.isFinite(sim.timeScale) && sim.timeScale > 0 ? sim.timeScale : 1);
  if (step) step(Math.max(1, Math.ceil(minutes / perFrame)), 1 / 60);
  const left = minutes - (sim.state.time - t0);
  if (left > 1e-9) sim.tick(left);
}

/** Estaciones de un tipo (o solo la indicada) donde ahora hay un minijuego tuyo de esa clase. */
function skillAt(ctx: GameContext, type: string, kind: 'martillo' | 'vuelta', moduleId?: number): number | null {
  const sim = ctx.sim;
  for (const m of sim.state.ship.modules) {
    if (m.type !== type || (moduleId !== undefined && m.id !== moduleId)) continue;
    if (sim.stationSkill(m.id)?.kind === kind) return m.id;
  }
  return null;
}

/**
 * `cmd.martillar(n = 99, moduleId?)`: da hasta `n` golpes BUENOS a tus piezas del banco, respetando
 * la espera entre golpes (deja pasar el juego entre uno y otro). Para cuando no queda nada tuyo.
 * Devuelve los golpes dados, lo que queda de la pieza actual y las piezas terminadas.
 */
function martillar(ctx: GameContext, n = 99, moduleId?: number): { golpes: number; hechas: number; pieza: string | null; quedan: number } {
  const sim = ctx.sim;
  let golpes = 0;
  let hechas = 0;
  for (let i = 0; i < n; i++) {
    const id = skillAt(ctx, 'banco_trabajo', 'martillo', moduleId);
    const sk = id !== null ? sim.stationSkill(id) : null;
    if (id === null || sk?.kind !== 'martillo') break;
    if (sk.coolLeft > 0) waitMinutes(ctx, sk.coolLeft + 0.01);
    if (!sim.hammerStrike(id, true).ok) break;
    golpes++;
    if (sk.hits + 1 >= sk.need) hechas++;
  }
  const id = skillAt(ctx, 'banco_trabajo', 'martillo', moduleId);
  const sk = id !== null ? sim.stationSkill(id) : null;
  return { golpes, hechas, pieza: sk?.kind === 'martillo' ? sk.recipeId : null, quedan: sk?.kind === 'martillo' ? sk.need - sk.hits : 0 };
}

/**
 * `cmd.voltear(moduleId?)`: espera (dejando pasar el juego) a que se abra la vuelta de tu plato y se
 * la da. Devuelve si la dio y en qué momento ('abierta' = a tiempo, 'pasada' = tarde).
 */
function voltear(ctx: GameContext, moduleId?: number): { ok: boolean; estado: string | null } {
  const sim = ctx.sim;
  for (let k = 0; k < 900; k++) {
    const id = skillAt(ctx, 'cocina', 'vuelta', moduleId);
    const sk = id !== null ? sim.stationSkill(id) : null;
    if (id === null || sk?.kind !== 'vuelta') return { ok: false, estado: null };
    if (sk.state === 'hecha') return { ok: false, estado: 'hecha' };
    if (sk.state === 'abierta' || sk.state === 'pasada') return { ok: sim.flipFood(id).ok, estado: sk.state };
    waitMinutes(ctx, 0.1);
  }
  return { ok: false, estado: 'pronto' };
}
