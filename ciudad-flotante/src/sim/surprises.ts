/**
 * [AGENTE metas] SORPRESAS ESCRITAS EN LA PARTIDA.
 *
 * Día 2, la primera mañana: al despertar (de día y despierto) aparece un COFRE A LA DERIVA junto al
 * costado del jugador, con buen botín (agua, conservas y piezas). Espera quieto en el marco del barco
 * `CHEST_WAIT_MIN` minutos, al alcance del gancho desde la borda; luego se suelta y deriva como
 * cualquier resto. Una vez por partida: queda escrito en `progress.surprise` (campo opcional y
 * validado en `sanitizeProgress`). La interfaz lo anuncia con un cartel corto y una flecha
 * (src/ui/progress.ts, evento 'sorpresa').
 *
 * Sin azar: no toca `sim.rng` (sitio, botín y giro fijos).
 */
import { hullBounds, spawnDebris } from './debris';
import { WAKE_HOUR_FROM } from './needs';
import { emitProgressEvent } from './progress';
import type { Simulation } from './Simulation';
import { dayOf, hourOf } from './time';
import type { ItemStack } from './types';

/** Día de la sorpresa (la primera mañana). */
export const SURPRISE_DAY = 2;
/** Hasta esta hora del día 2 puede salir (después ya no es «al despertar»). */
export const SURPRISE_HOUR_TO = 18;
/** Botín fijo del cofre. */
export const CHEST_LOOT: readonly ItemStack[] = [
  { id: 'agua_potable', qty: 2 },
  { id: 'conserva', qty: 2 },
  { id: 'componentes', qty: 1 },
  { id: 'tornillos', qty: 4 },
];
/** Metros fuera de la borda y metros por delante del jugador. */
export const CHEST_OUT = 5;
export const CHEST_AHEAD = 6;
/** Minutos que el cofre espera quieto junto al costado antes de soltarse. */
export const CHEST_WAIT_MIN = 360;

/** ¿Toca la sorpresa del día 2 ahora? (día 2, de día, despierto y sin haber salido ya). */
export function surpriseDue(sim: Simulation): boolean {
  const st = sim.state;
  const p = st.player;
  if (!st.progress || st.progress.surprise || !p.alive || p.sleeping) return false;
  if (dayOf(st.time) !== SURPRISE_DAY) return false;
  const h = hourOf(st.time);
  return h >= WAKE_HOUR_FROM && h < SURPRISE_HOUR_TO;
}

/** Sitio fijo del cofre: por el costado del jugador, un poco hacia proa (dentro de la eslora). */
export function chestSpot(sim: Simulation): { x: number; z: number } {
  const p = sim.state.player.pos;
  const b = hullBounds(sim);
  const side = p.z < 0 ? -1 : 1;
  const x = Math.max(b.sternX + 3, Math.min(b.bowX - 3, p.x + CHEST_AHEAD));
  return { x, z: side * (b.halfW + CHEST_OUT) };
}

/** Echa el cofre al agua y lo anuncia (una vez por partida). Devuelve el id del resto. */
export function startDay2Surprise(sim: Simulation): number | null {
  const st = sim.state;
  if (!st.progress || st.progress.surprise) return null;
  const spot = chestSpot(sim);
  const d = spawnDebris(sim, 'cofre', spot, { loot: CHEST_LOOT.map((l) => ({ ...l })), lateral: 0, spin: 0.9 });
  d.vel.x = 0;
  d.vel.z = 0;
  st.progress.surprise = { at: st.time, chestId: d.id, x: d.pos.x, z: d.pos.z };
  sim.log('¡Un cofre a la deriva junto al barco!', 'good', false);
  emitProgressEvent(sim, { kind: 'sorpresa', id: 'cofre', debrisId: d.id });
  return d.id;
}

/** Cada paso (tras los restos): saca la sorpresa cuando toca y mantiene el cofre a su sitio. */
export function tickSurprises(sim: Simulation): void {
  const st = sim.state;
  const s = st.progress?.surprise;
  if (!s) {
    if (surpriseDue(sim)) startDay2Surprise(sim);
    return;
  }
  if (s.chestId === null) return;
  const d = st.debris.find((x) => x.id === s.chestId);
  // Recogido (por ti, un gatito o la grúa) o perdido: ya no hay nada que esperar.
  if (!d || st.time - s.at > CHEST_WAIT_MIN) {
    s.chestId = null;
    return;
  }
  d.pos.x = s.x;
  d.pos.z = s.z;
  d.vel.x = 0;
  d.vel.z = 0;
}

/** Cofre de la sorpresa que sigue esperando (para la flecha de la interfaz), o null. */
export function surpriseChest(sim: Simulation): { id: number; x: number; z: number } | null {
  const s = sim.state.progress?.surprise;
  if (!s || s.chestId === null) return null;
  const d = sim.state.debris.find((x) => x.id === s.chestId);
  return d ? { id: d.id, x: d.pos.x, z: d.pos.z } : null;
}
