/**
 * [AGENTE game-player] TEXTOS DE LOS AVISOS DE INTERACCIÓN (puro, sin three.js).
 *
 * Traduce el objetivo enfocado (mueble, habitante, caja, obra) a un aviso de juego: verbo corto
 * + tecla ("[E] Almacén") y, solo si algo bloquea o urge, una segunda línea de 1–3 palabras
 * ("Sin combustible", "¡Ardiendo!"). El detalle está en el panel. También decide en qué cama de
 * un mueble (las literas tienen dos) se acostaría el jugador.
 *
 * Interacciones físicas: en los objetivos de uso frecuente, pulsar E hace la acción directa
 * (beber del depósito, cosechar o limpiar un bancal, coger todo lo de una caja) y mantener E
 * abre el panel con el resto de opciones (`propQuick`, `crateQuick`).
 */
import { HULL_EXPANSION, moduleDef, type InteractKind } from '../../data/modules';
import { sleepBlocker } from '../../sim/actions';
import { WATER_PER_DRINK } from '../../sim/constants';
import { findModule } from '../../sim/helpers';
import { SLEEP_THIRST_WARN } from '../../sim/needs';
import { viveroStatus } from '../../sim/stations';
import { addItem, cloneInventory } from '../../sim/inventory';
import type { PropInstance } from '../../sim/ship';
import type { Simulation } from '../../sim/Simulation';
import type { LooseCrate, ModuleInstance, NpcState } from '../../sim/types';
import type { PromptInfo } from '../types';

/** Panel o acción directa que corresponde a cada tipo de mueble interactivo. */
export type PropAction = { kind: 'station'; moduleId: number } | { kind: 'helm' } | { kind: 'sleep'; moduleId: number; bed: number };

/** Acción directa de la tecla E (pulsar); mantener E abre el panel. */
export type QuickAction =
  | { kind: 'drink'; moduleId: number }
  | { kind: 'take'; crateId: number }
  | { kind: 'harvest'; moduleId: number; plot: number }
  | { kind: 'tend'; moduleId: number; plot: number };

/** Lo que se abre al mantener E en vez de la acción directa (texto del aviso). */
const HOLD_TEXT: Record<QuickAction['kind'], string> = {
  drink: 'Depósito',
  take: 'Abrir',
  harvest: 'Bancal',
  tend: 'Bancal',
};

/** Acción directa de un mueble (null = E abre el panel al momento). */
export function propQuick(sim: Simulation, prop: PropInstance): QuickAction | null {
  if (prop.interact !== 'deposito' && prop.interact !== 'huerto') return null;
  const m = findModule(sim, prop.moduleId);
  if (!m || m.status === 'construction') return null;
  if (prop.interact === 'deposito') return { kind: 'drink', moduleId: m.id };
  const p = m.plots[prop.index];
  if (!p) return null;
  // Plantas secas o plaga: se limpian; cultivo maduro: se cosecha. Vacío o creciendo: el panel.
  if (p.dead || (p.pest && !(p.crop && p.growth >= 1))) return { kind: 'tend', moduleId: m.id, plot: prop.index };
  if (p.crop && p.growth >= 1) return { kind: 'harvest', moduleId: m.id, plot: prop.index };
  return null;
}

/** ¿Cabe todo el contenido de la caja en el inventario del jugador? */
export function crateFits(sim: Simulation, crate: LooseCrate): boolean {
  const inv = cloneInventory(sim.state.player.inventory);
  for (const s of crate.inventory.slots) if (s && addItem(inv, s.id, s.qty) > 0) return false;
  return true;
}

/** Caja suelta: si cabe todo, E lo coge de una vez; si no, E abre la caja para elegir. */
export function crateQuick(sim: Simulation, crate: LooseCrate): QuickAction | null {
  if (!crate.inventory.slots.some((s) => !!s)) return null;
  return crateFits(sim, crate) ? { kind: 'take', crateId: crate.id } : null;
}

/** Aviso mientras se mantiene E (anillo de progreso hasta abrir el panel). */
export function holdPrompt(q: QuickAction, progress: number): PromptInfo {
  return { key: 'Mantén E', text: HOLD_TEXT[q.kind], progress: Math.max(0, Math.min(1, progress)) };
}

/** Cama que usaría el jugador en un mueble: la suya, una libre, la de alguien ausente o la primera. */
export function chooseBed(sim: Simulation, prop: PropInstance): number {
  const m = findModule(sim, prop.moduleId);
  const beds = prop.kind === 'litera' ? [prop.index, prop.index + 1] : [prop.index];
  if (!m) return beds[0]!;
  const valid = beds.filter((b) => b >= 0 && b < m.beds.length);
  if (!valid.length) return beds[0]!;
  const mine = valid.find((b) => m.beds[b] === 'player');
  if (mine !== undefined) return mine;
  const sleeperIn = (b: number): boolean => sim.state.npcs.some((n) => n.activity === 'sleeping' && n.bed?.moduleId === m.id && n.bed.index === b);
  const free = valid.find((b) => m.beds[b] === null && !sleeperIn(b));
  if (free !== undefined) return free;
  const away = valid.find((b) => {
    const owner = m.beds[b];
    const npc = sim.state.npcs.find((n) => n.id === owner);
    return !!npc && npc.awayUntil !== null && !sleeperIn(b);
  });
  return away ?? valid[0]!;
}

/** Qué hace la tecla E sobre un mueble. */
export function propAction(sim: Simulation, prop: PropInstance): PropAction | null {
  if (!prop.interact) return null;
  if (prop.interact === 'timon') return { kind: 'helm' };
  if (prop.interact === 'dormir') return { kind: 'sleep', moduleId: prop.moduleId, bed: chooseBed(sim, prop) };
  return { kind: 'station', moduleId: prop.moduleId };
}

/** Verbo o nombre corto del aviso (el panel ya explica el resto). */
const VERB: Record<Exclude<InteractKind, 'dormir'>, string> = {
  cocina: 'Cocinar',
  almacen: 'Almacén',
  banco: 'Fabricar',
  taller: 'Taller',
  huerto: 'Bancal',
  colector: 'Colector',
  deposito: 'Beber',
  potabilizadora: 'Potabilizadora',
  generador: 'Generador',
  bateria: 'Baterías',
  panel: 'Panel solar',
  timon: 'Timón',
  motor: 'Motor',
  ahumadero: 'Ahumar',
  vivero: 'Vivero',
  grua: 'Grúa',
  radar: 'Radar',
};

/** Solo cuando importa: almacén lleno. */
function fullSlots(m: ModuleInstance): string | null {
  const inv = m.inventory;
  if (!inv) return null;
  return inv.slots.every((s) => !!s) ? 'Lleno' : null;
}

/** Solo cuando importa: apagado o sin energía (encendido y con energía no dice nada). */
function offNote(m: ModuleInstance): string | null {
  if (!m.on) return 'Apagado';
  return m.powered ? null : 'Sin energía';
}

/** Estado del módulo que conviene saber antes de usarlo (avería, fuego…), en 1–3 palabras. */
function moduleWarning(m: ModuleInstance): string | null {
  if (m.fire > 0) return '¡Ardiendo!';
  if (m.status === 'broken') return `Averiado: ${m.brokenReason ?? 'reparar'}`;
  if (m.leak) return 'Fuga de agua';
  if (m.condition < 50) return `Dañado ${Math.round(m.condition)} %`;
  return null;
}

/** Estado de una estación solo si bloquea (sin combustible, sin energía…); "Lista", "Cocinando…" no. */
function blockingStatus(status: string | null | undefined): string | null {
  if (!status) return null;
  return /^(sin |falta|apagad|bandeja llena|en obras|no )/i.test(status) ? status : null;
}

/** Aviso de un mueble interactivo. */
export function propPrompt(sim: Simulation, prop: PropInstance): PromptInfo | null {
  const m = findModule(sim, prop.moduleId);
  if (!m || !prop.interact) return null;
  const st = sim.state;
  const def = moduleDef(m.type);
  const cs = m.upgrade ? sim.constructionStatus(m.id) : null;
  const warn = moduleWarning(m) ?? (cs ? `Mejorando ${Math.floor(cs.progress * 100)} %` : null);
  const join = (...parts: (string | null | undefined)[]): string | undefined => {
    const s = parts.filter((p) => !!p).join(' · ');
    return s || undefined;
  };
  switch (prop.interact) {
    case 'dormir': {
      const bed = chooseBed(sim, prop);
      const why = sleepBlocker(sim, m.id, bed);
      // Solo se dice de quién es la cama si es de otro habitante (la ocuparías tú).
      const owner = m.beds[bed];
      const npc = owner && owner !== 'player' ? st.npcs.find((n) => n.id === owner) : null;
      // Con poca sed la cama avisa (deja dormir igual): si no, la sed despierta de madrugada.
      const thirsty = !why && st.player.needs.thirst < SLEEP_THIRST_WARN;
      return { key: 'E', text: 'Dormir', sub: why ? sleepShort(why) : thirsty ? 'Bebe antes' : npc ? `Cama de ${npc.name}` : undefined, disabled: !!why };
    }
    case 'cocina': {
      const ss = sim.stationStatus(m.id);
      if (prop.kind === 'despensa') return { key: 'E', text: 'Despensa', sub: join(warn, fullSlots(m)) };
      // Tu plato pide la vuelta: el aviso lo dice (E abre el fogón con el botón grande).
      const sk = sim.stationSkill(m.id);
      if (sk?.kind === 'vuelta' && (sk.state === 'abierta' || sk.state === 'pasada')) return { key: 'E', text: 'Dar la vuelta', sub: join(warn) };
      const noFuel = ss && ss.fuelMinutes !== null && ss.fuelMinutes <= 0 ? 'Sin combustible' : null;
      return { key: 'E', text: VERB.cocina, sub: join(warn, noFuel ?? blockingStatus(ss?.status)) };
    }
    case 'banco':
    case 'taller': {
      // Tu pieza espera martillazos: el aviso lo pide (sin golpes no sale).
      if (sim.stationSkill(m.id)?.kind === 'martillo') return { key: 'E', text: 'Martillar', sub: join(warn) };
      const ss = sim.stationStatus(m.id);
      return { key: 'E', text: VERB[prop.interact], sub: join(warn, blockingStatus(ss?.status)) };
    }
    case 'almacen':
      return { key: 'E', text: VERB.almacen, sub: join(warn, fullSlots(m)) };
    case 'huerto': {
      const q = propQuick(sim, prop);
      if (q?.kind === 'harvest') return { key: 'E', text: 'Cosechar', sub: join(warn) };
      if (q?.kind === 'tend') {
        const dead = !!m.plots[prop.index]?.dead;
        return { key: 'E', text: dead ? 'Limpiar' : 'Quitar plaga', sub: join(warn) };
      }
      return { key: 'E', text: VERB.huerto, sub: join(warn) };
    }
    case 'colector': {
      return { key: 'E', text: VERB.colector, sub: join(warn) };
    }
    case 'deposito': {
      // E bebe al momento, R llena una botella y mantener E abre el panel del depósito.
      const u = st.utilities;
      const empty = u.waterL < WATER_PER_DRINK;
      const note = empty ? 'Vacío' : st.player.needs.thirst >= 99 ? 'Sin sed' : null;
      return { key: 'E', text: 'Beber', sub: join(warn, note), alt: { key: 'R', text: 'Llenar botella', disabled: empty } };
    }
    case 'potabilizadora':
    case 'generador':
    case 'motor': {
      let extra: string | null = null;
      if (m.fuelInv) {
        const fuel = m.fuelInv.slots.reduce((n, s) => n + (s ? s.qty : 0), 0);
        extra = m.fuelBurn > 0 || fuel > 0 ? null : 'Sin combustible';
      }
      return { key: 'E', text: VERB[prop.interact], sub: join(warn, offNote(m), extra) };
    }
    case 'bateria': {
      const u = st.utilities;
      return { key: 'E', text: VERB.bateria, sub: join(warn, u.batteryKWh < 0.05 ? 'Descargadas' : null) };
    }
    case 'panel':
      return { key: 'E', text: VERB.panel, sub: join(warn, offNote(m)) };
    case 'timon': {
      const text = prop.kind === 'carta_nautica' ? 'Carta náutica' : VERB.timon;
      const v = st.voyage;
      let sub: string | null = null;
      if (v.nextChoices && v.nextChoices.length && !v.chosenNext) sub = '¡Elige rumbo!';
      else if (st.events.active.some((e) => e.choices.some((c) => c.enabled))) sub = '¡Decisión pendiente!';
      else if (v.anchoredUntil !== null) sub = 'Fondeados';
      return { key: 'E', text, sub: join(warn, sub) };
    }
    case 'ahumadero': {
      const ss = sim.stationStatus(m.id);
      return { key: 'E', text: VERB.ahumadero, sub: join(warn, blockingStatus(ss?.status)) };
    }
    case 'vivero': {
      const vs = viveroStatus(sim, m.id);
      const stock = vs && vs.stock > 0 ? `${vs.stock} ${vs.stock === 1 ? 'pez' : 'peces'}` : null;
      return { key: 'E', text: VERB.vivero, sub: join(warn, blockingStatus(vs?.status), stock) };
    }
    case 'grua': {
      // Solo si está apagada, sin energía o con la bandeja llena (la avería ya la dice `warn`).
      return { key: 'E', text: VERB.grua, sub: join(warn, offNote(m), fullSlots(m)) };
    }
    case 'radar':
      return { key: 'E', text: VERB.radar, sub: join(warn, offNote(m)) };
    default:
      return { key: 'E', text: def.name, sub: join(warn) };
  }
}

export function npcPrompt(_sim: Simulation, npc: NpcState): PromptInfo {
  // El nombre basta; lo que hace se ve (y está en su ficha). Dormido: zzz.
  const sleeping = npc.activity === 'sleeping';
  return { key: 'E', text: `Hablar con ${npc.name}`, sub: sleeping ? 'Zzz…' : undefined };
}

/**
 * Aviso de una caja suelta. `fits` (si se sabe): true → E coge todo de una vez; false → E abre la
 * caja porque no cabe todo en el inventario.
 */
export function cratePrompt(crate: LooseCrate, fits?: boolean): PromptInfo {
  const n = crate.inventory.slots.reduce((acc, s) => acc + (s ? 1 : 0), 0);
  if (fits === true && n > 0) return { key: 'E', text: 'Coger todo' };
  if (fits === false && n > 0) return { key: 'E', text: `Abrir ${crate.label.toLowerCase()}`, sub: 'No cabe todo' };
  return { key: 'E', text: `Abrir ${crate.label.toLowerCase()}`, sub: n === 0 ? 'Vacía' : undefined };
}

/** Obra en curso (`moduleId` = -1 para la ampliación del casco). En una mejora, «Mejora: …». */
export function sitePrompt(sim: Simulation, moduleId: number, hasHammer: boolean, working: boolean): PromptInfo | null {
  const cs = sim.constructionStatus(moduleId);
  if (!cs) return null;
  const pct = Math.floor(cs.progress * 100);
  const name = moduleId === -1 ? HULL_EXPANSION.name : cs.name;
  const what = cs.toTier !== undefined ? 'Mejora' : 'Obra';
  const helpers = cs.builders > 0 ? `${cs.builders} ${cs.builders === 1 ? 'ayuda' : 'ayudan'}` : undefined;
  const sub = hasHammer ? (working ? `Martilleando… ${helpers ?? ''}`.trim() : helpers) : 'Falta martillo';
  return { key: 'Mantén E', text: `${what}: ${name} ${pct} %`, sub, progress: cs.progress, disabled: !hasHammer };
}

/**
 * Motivo para no dormir, en corto para el aviso del HUD (el juego habla poco): «Aún no tienes sueño»
 * en vez del párrafo de la simulación; los demás, hasta el primer paréntesis o punto.
 */
export function sleepShort(why: string): string {
  if (/^No tienes sueño/.test(why)) return 'Aún no tienes sueño';
  const cut = why.search(/ \(|\. /);
  return cut > 0 ? why.slice(0, cut) : why;
}
