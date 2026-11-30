/**
 * ENCARGOS DE LA TRIPULACIÓN: objetivos cortos con recompensa.
 *
 * Cada mañana (desde el día 2) uno o dos habitantes piden algo concreto y alcanzable con lo que el
 * barco tiene: «3 pescados», «2 placas de metal», «rescatar 2 restos»… con plazo (6–24 h) y una
 * recompensa útil (a veces un plano aún no aprendido), ánimo y aprecio de quien lo pidió.
 *  - Encargos de OBJETO: se entregan desde la ficha del habitante («Entregar»), que coge lo pedido
 *    de la mochila y después de los almacenes y bandejas.
 *  - Encargos de ACCIÓN (pescar, rescatar, reparar, fabricar, construir): se cumplen solos al
 *    hacerlo (cuentan las estadísticas del jugador desde que se pidió).
 * Fallar el plazo baja un poco el ánimo de quien lo pidió.
 *
 * Determinismo: los dados de los encargos salen de un RNG propio derivado de la semilla de la
 * partida, el día y el contador de encargos (no se mueve la secuencia de `sim.rng` del resto de
 * sistemas). Los ids son propios (`seq`), no consumen `state.nextId`.
 */
import { Rng } from '../core/Rng';
import { ITEMS } from '../data/items';
import { nextBlueprint } from './events';
import { giveToPlayer, itemName, modulesOfType, payInventories, shipCount } from './helpers';
import { consume, countIn } from './inventory';
import type { Simulation } from './Simulation';
import type { ItemId, ItemStack, NpcRole, NpcState, PlayerStats } from './types';
import { dayOf, hourOf } from './time';

/** Acciones que se cumplen solas al hacerlas (cuentan las estadísticas del jugador). */
export type QuestAction = 'pescar' | 'rescatar' | 'reparar' | 'fabricar' | 'construir' | 'apagar';

/** Un encargo activo (se guarda tal cual en `state.quests`). */
export interface Quest {
  id: number;
  /** Quién lo pidió. */
  npcId: string;
  /** Objeto pedido (encargo de entregar) o… */
  item?: ItemId;
  /** …acción que hay que hacer (se cumple sola). */
  action?: QuestAction;
  qty: number;
  /** Valor de la estadística al pedirlo (encargos de acción). */
  base?: number;
  startedAt: number;
  /** Minuto de juego en que vence el plazo. */
  endsAt: number;
  reward: ItemStack[];
  /** Ánimo que gana quien lo pidió al cumplirlo. */
  mood: number;
  /** Frase corta de quien lo pide. */
  say: string;
}

export interface QuestsState {
  /** Últimos encargos pedidos («madera», «pescar»…) para no repetirlos seguidos (opcional). */
  recent?: string[];
  active: Quest[];
  /** Siguiente id de encargo. */
  seq: number;
  /** Último día en que se repartieron los encargos de la mañana. */
  lastDay: number;
  /** Encargos ofrecidos hoy. */
  today: number;
  /** Minuto a partir del cual alguien pide un encargo de relevo (null = ninguno pendiente). */
  nextAt: number | null;
  done: number;
  failed: number;
  /** Encargos cumplidos para cada habitante (aprecio por el jugador). */
  favors?: Record<string, number>;
}

/** Hora del día a la que se piden los encargos de la jornada. */
export const QUEST_HOUR = 7;
/** Día en que empiezan los encargos (el primero es para aprender a jugar). */
export const QUEST_FIRST_DAY = 2;
/** Encargos activos a la vez como mucho. */
export const QUEST_MAX_ACTIVE = 2;
/** Encargos que se ofrecen como mucho en un mismo día (los de la mañana y los de relevo). */
export const QUEST_MAX_PER_DAY = 3;
/** Minutos tras cumplir uno hasta que alguien pide otro (si queda cupo en el día). */
export const QUEST_RELAY_MIN = 120;
/** Ánimo que gana quien lo pidió al cumplirlo y que pierde si vence el plazo. */
export const QUEST_MOOD_GAIN = 12;
export const QUEST_MOOD_LOSS = 5;

/** Estadística del jugador que cuenta para cada acción. */
const ACTION_STAT: Record<QuestAction, keyof PlayerStats> = {
  pescar: 'fishCaught',
  rescatar: 'debrisCollected',
  reparar: 'repairs',
  fabricar: 'itemsCrafted',
  construir: 'modulesBuilt',
  apagar: 'firesPutOut',
};

/** Icono (glifo) de cada acción para la interfaz. */
export const QUEST_ACTION_GLYPH: Record<QuestAction, string> = {
  pescar: 'fish',
  rescatar: 'lifebuoy',
  reparar: 'wrench',
  fabricar: 'hammer',
  construir: 'hammer',
  apagar: 'fire',
};

/** Texto corto de cada acción («Pescar 3»). */
const ACTION_LABEL: Record<QuestAction, string> = {
  pescar: 'Pescar',
  rescatar: 'Rescatar restos',
  reparar: 'Reparar',
  fabricar: 'Fabricar',
  construir: 'Construir',
  apagar: 'Apagar fuegos',
};

type Phase = 0 | 1 | 2;

interface QuestTemplate {
  item?: ItemId;
  action?: QuestAction;
  qty: [number, number];
  /** Horas de plazo [mín, máx] (siempre dentro de 6..24). */
  hours: [number, number];
  /** Fase mínima del juego (0 = días 2–3, 1 = días 4–7, 2 = día 8 en adelante). */
  phase?: Phase;
  /** Módulo activo que hace falta tener para poder cumplirlo. */
  needs?: string;
  /** Plano aprendido que hace falta. */
  unlock?: string;
  /** Solo si hay algo que hacer (p. ej. algo que reparar). */
  when?: (sim: Simulation) => boolean;
  /** Frase de quien lo pide (corta). */
  say: string;
}

/** Plantillas por oficio. «libre» sirve de comodín para cualquiera. */
export const QUEST_TEMPLATES: Record<NpcRole, QuestTemplate[]> = {
  cocinero: [
    { item: 'pescado_crudo', qty: [2, 4], hours: [6, 12], say: '¿Me traes pescado fresco?' },
    { item: 'pescado_asado', qty: [2, 3], hours: [8, 16], needs: 'cocina', say: 'Necesito pescado asado para la cena.' },
    { item: 'sopa', qty: [1, 2], hours: [12, 24], needs: 'cocina', phase: 1, say: 'Hoy toca sopa caliente.' },
    { item: 'hortaliza', qty: [2, 4], hours: [12, 24], needs: 'huerto', say: 'Me faltan verduras.' },
    { item: 'agua_potable', qty: [2, 3], hours: [6, 12], say: 'Tráeme agua para la olla.' },
    { action: 'pescar', qty: [3, 4], hours: [6, 12], say: '¡Pesca algo para la olla!' },
  ],
  mecanico: [
    { item: 'placa_metal', qty: [2, 3], hours: [8, 18], needs: 'banco_trabajo', say: 'Necesito placas de metal.' },
    { item: 'tornillos', qty: [6, 10], hours: [6, 14], needs: 'banco_trabajo', say: 'Me he quedado sin tornillos.' },
    { item: 'chatarra', qty: [5, 8], hours: [6, 14], say: 'Tráeme chatarra.' },
    { item: 'pieza_mecanica', qty: [1, 2], hours: [12, 24], needs: 'taller', phase: 1, say: 'Me hace falta una pieza mecánica.' },
    { action: 'reparar', qty: [1, 1], hours: [12, 24], phase: 1, when: somethingToRepair, say: 'Repara algo averiado, anda.' },
    { action: 'construir', qty: [1, 1], hours: [18, 24], phase: 1, say: '¡Construyamos algo nuevo!' },
  ],
  jardinero: [
    { item: 'semilla_hortaliza', qty: [2, 3], hours: [8, 18], say: 'Busco semillas para el huerto.' },
    { item: 'fibra', qty: [4, 6], hours: [8, 16], say: 'Necesito fibra.' },
    { item: 'agua_potable', qty: [2, 3], hours: [6, 12], say: 'El huerto tiene sed.' },
    { item: 'hortaliza', qty: [3, 4], hours: [12, 24], needs: 'huerto', phase: 1, say: 'A ver esa cosecha.' },
    { action: 'rescatar', qty: [2, 3], hours: [6, 12], say: 'Pesca restos: igual hay semillas.' },
  ],
  pescador: [
    { action: 'pescar', qty: [3, 5], hours: [6, 12], say: '¿Pescamos? Te reto.' },
    { item: 'pescado_crudo', qty: [3, 5], hours: [6, 12], say: 'Tráeme pescado, que no pican.' },
    { item: 'cuerda', qty: [2, 3], hours: [8, 16], say: 'Me hace falta cuerda.' },
    { item: 'pescado_asado', qty: [2, 3], hours: [8, 16], needs: 'cocina', phase: 1, say: 'Me apetece pescado asado.' },
  ],
  recolector: [
    { action: 'rescatar', qty: [2, 4], hours: [6, 12], say: '¡Rescata restos del mar!' },
    { item: 'madera', qty: [4, 8], hours: [6, 12], say: 'Necesito madera.' },
    { item: 'cuerda', qty: [2, 3], hours: [8, 16], say: 'Tráeme cuerda.' },
    { item: 'plastico', qty: [3, 5], hours: [8, 16], say: 'Busco plástico.' },
    { item: 'combustible', qty: [1, 1], hours: [12, 24], phase: 1, say: 'Hace falta combustible.' },
  ],
  libre: [
    { item: 'madera', qty: [4, 6], hours: [6, 12], say: '¿Me traes madera?' },
    { item: 'vendaje', qty: [1, 2], hours: [8, 18], say: 'Un vendaje, por si acaso.' },
    { item: 'tela', qty: [1, 2], hours: [12, 24], needs: 'banco_trabajo', phase: 1, say: 'Necesito tela.' },
    { item: 'sopa', qty: [1, 1], hours: [12, 24], needs: 'cocina', phase: 1, say: 'Me apetece una sopa.' },
    { action: 'fabricar', qty: [2, 3], hours: [8, 16], say: 'Fabrica algo útil.' },
    { action: 'pescar', qty: [2, 3], hours: [6, 12], say: '¡A pescar!' },
  ],
};

/** Hay algo dañado o averiado que reparar. */
function somethingToRepair(sim: Simulation): boolean {
  return sim.state.ship.modules.some((m) => m.status === 'broken' || (m.status === 'active' && m.condition < 50));
}

/** Clave de una plantilla para no repetirla seguida. */
function tplKey(t: { item?: ItemId; action?: QuestAction }): string {
  return t.item ?? t.action ?? '';
}

/** Recompensas por fase: objetos útiles o escasos. */
const REWARDS: Record<Phase, ItemStack[][]> = {
  0: [[{ id: 'cuerda', qty: 2 }], [{ id: 'conserva', qty: 2 }], [{ id: 'vendaje', qty: 2 }], [{ id: 'tornillos', qty: 6 }], [{ id: 'semilla_hortaliza', qty: 3 }], [{ id: 'agua_potable', qty: 2 }, { id: 'conserva', qty: 1 }]],
  1: [[{ id: 'pieza_mecanica', qty: 1 }], [{ id: 'kit_reparacion', qty: 1 }], [{ id: 'botiquin', qty: 1 }], [{ id: 'combustible', qty: 1 }], [{ id: 'tela', qty: 2 }], [{ id: 'componentes', qty: 1 }]],
  2: [[{ id: 'componentes', qty: 2 }], [{ id: 'pieza_mecanica', qty: 2 }], [{ id: 'botiquin', qty: 1 }, { id: 'conserva', qty: 2 }], [{ id: 'combustible', qty: 2 }], [{ id: 'celula_solar', qty: 1 }]],
};

/* ------------------------------------------------------------------ */
/* Estado                                                               */
/* ------------------------------------------------------------------ */

export function emptyQuests(): QuestsState {
  return { active: [], seq: 1, lastDay: 0, today: 0, nextAt: null, done: 0, failed: 0, favors: {} };
}

/** Estado de los encargos (se crea al vuelo en partidas que no lo tienen). */
export function questsOf(sim: Simulation): QuestsState {
  return (sim.state.quests ??= emptyQuests());
}

/** Fase del juego: por días y por lo que ya hay a bordo (taller o planos aprendidos adelantan). */
export function questPhase(sim: Simulation): Phase {
  const day = dayOf(sim.state.time);
  const unlocks = sim.state.unlocks.length;
  if (day >= 8 || unlocks >= 4) return 2;
  if (day >= 4 || unlocks >= 2 || modulesOfType(sim, 'taller').length > 0) return 1;
  return 0;
}

function hasModule(sim: Simulation, type: string): boolean {
  return modulesOfType(sim, type).length > 0;
}

/** Plantillas que el jugador puede cumplir ahora mismo según su progreso. */
export function availableTemplates(sim: Simulation, role: NpcRole): QuestTemplate[] {
  const phase = questPhase(sim);
  const ok = (t: QuestTemplate) => (t.phase ?? 0) <= phase && (!t.needs || hasModule(sim, t.needs)) && (!t.unlock || sim.state.unlocks.includes(t.unlock)) && (!t.when || t.when(sim));
  const own = QUEST_TEMPLATES[role].filter(ok);
  return own.length ? own : QUEST_TEMPLATES.libre.filter(ok);
}

function questRng(sim: Simulation, q: QuestsState): Rng {
  const day = dayOf(sim.state.time);
  let s = (sim.state.seed ^ Math.imul(day + 1, 0x9e3779b1) ^ Math.imul(q.seq + 7, 0x85ebca6b)) >>> 0;
  if (s === 0) s = 0x1234567;
  const r = new Rng(s);
  r.next();
  return r;
}

function present(n: NpcState): boolean {
  return n.awayUntil === null && n.needs.health > 0;
}

/* ------------------------------------------------------------------ */
/* Generación                                                           */
/* ------------------------------------------------------------------ */

/**
 * Pide un encargo nuevo (a un habitante a bordo sin encargo activo). Devuelve el encargo o null
 * si no hay nadie a quien encargárselo. `npcId` fuerza quién lo pide (tests y depuración).
 */
export function offerQuest(sim: Simulation, npcId?: string): Quest | null {
  const st = sim.state;
  const q = questsOf(sim);
  const busy = new Set(q.active.map((x) => x.npcId));
  const pool = st.npcs.filter((n) => present(n) && !busy.has(n.id) && (!npcId || n.id === npcId));
  if (!pool.length) return null;
  const rng = questRng(sim, q);
  const npc = pool[rng.int(0, pool.length - 1)]!;
  const tpls = availableTemplates(sim, npc.role);
  // Sin repetir el mismo objeto/acción que otro encargo activo y, si se puede, ni los últimos pedidos.
  const recent = q.recent ?? [];
  const notActive = tpls.filter((t) => !q.active.some((a) => tplKey(a) === tplKey(t)));
  // Mejor algo que aún no hay a bordo (que haya que salir a buscarlo), si se puede.
  const needed = notActive.filter((t) => !t.item || shipCount(sim, t.item) < t.qty[0]);
  const pick = (l: QuestTemplate[]) => l.filter((t) => !recent.includes(tplKey(t)));
  const list = [pick(needed), needed, pick(notActive), notActive, tpls].find((l) => l.length) ?? [];
  if (!list.length) return null;
  const t = list[rng.int(0, list.length - 1)]!;
  const qty = rng.int(t.qty[0], t.qty[1]);
  const hours = Math.max(6, Math.min(24, rng.int(t.hours[0], t.hours[1])));
  const phase = questPhase(sim);
  // Recompensa: a veces un plano aún no aprendido (desde la fase 1), si no, un lote útil.
  let reward: ItemStack[];
  const bp = phase >= 1 && rng.chance(0.25) ? nextBlueprint(sim) : null;
  if (bp && !q.active.some((a) => a.reward.some((r) => r.id === bp))) reward = [{ id: bp, qty: 1 }];
  else reward = REWARDS[phase][rng.int(0, REWARDS[phase].length - 1)]!.map((s) => ({ ...s }));
  const quest: Quest = {
    id: q.seq++,
    npcId: npc.id,
    qty,
    startedAt: st.time,
    endsAt: st.time + hours * 60,
    reward,
    mood: QUEST_MOOD_GAIN,
    say: t.say,
  };
  if (t.item) quest.item = t.item;
  if (t.action) {
    quest.action = t.action;
    quest.base = st.player.stats[ACTION_STAT[t.action]];
  }
  q.active.push(quest);
  q.today++;
  q.recent = [...recent, tplKey(t)].slice(-4);
  sim.log(`Encargo de ${npc.name}: ${questLabel(quest)}`, 'info');
  emitQuest(sim, { kind: 'nuevo', questId: quest.id, npcId: npc.id });
  return quest;
}

/* ------------------------------------------------------------------ */
/* Progreso, entrega, plazo                                             */
/* ------------------------------------------------------------------ */

/** Texto corto del encargo: «3× Pescado crudo», «Pescar 3». */
export function questLabel(q: Quest): string {
  if (q.action) return `${ACTION_LABEL[q.action]} ${q.qty}`;
  return `${q.qty}× ${itemName(q.item ?? '')}`;
}

/** Lo que lleva hecho (objetos que hay a bordo o acciones hechas desde que se pidió), sin pasar de qty. */
export function questProgress(sim: Simulation, q: Quest): number {
  if (q.action) return Math.max(0, Math.min(q.qty, sim.state.player.stats[ACTION_STAT[q.action]] - (q.base ?? 0)));
  return Math.min(q.qty, countIn(payInventories(sim), q.item ?? ''));
}

/** Vista de un encargo para la interfaz. */
export interface QuestView {
  id: number;
  npcId: string;
  npcName: string;
  label: string;
  item: ItemId | null;
  action: QuestAction | null;
  qty: number;
  have: number;
  /** Se puede entregar ya (objeto) o ya está hecho (acción). */
  ready: boolean;
  /** Minutos que quedan. */
  left: number;
  /** 0..1 del plazo que queda. */
  frac: number;
  reward: ItemStack[];
  say: string;
}

export function questView(sim: Simulation, q: Quest): QuestView {
  const npc = sim.state.npcs.find((n) => n.id === q.npcId);
  const have = questProgress(sim, q);
  const span = Math.max(1, q.endsAt - q.startedAt);
  const left = Math.max(0, q.endsAt - sim.state.time);
  return {
    id: q.id,
    npcId: q.npcId,
    npcName: npc?.name ?? '—',
    label: questLabel(q),
    item: q.item ?? null,
    action: q.action ?? null,
    qty: q.qty,
    have,
    ready: have >= q.qty,
    left,
    frac: Math.max(0, Math.min(1, left / span)),
    reward: q.reward.map((r) => ({ ...r })),
    say: q.say,
  };
}

/** Encargos activos para la interfaz (los que vencen antes, primero). */
export function listQuests(sim: Simulation): QuestView[] {
  const q = sim.state.quests;
  if (!q) return [];
  return q.active.map((x) => questView(sim, x)).sort((a, b) => a.left - b.left || a.id - b.id);
}

/** Aprecio del jugador ganado con un habitante (encargos cumplidos). */
export function questFavor(sim: Simulation, npcId: string): number {
  return sim.state.quests?.favors?.[npcId] ?? 0;
}

export interface QuestResult {
  ok: boolean;
  msg?: string;
}

/** Entrega un encargo de objeto (o cierra uno de acción ya hecho). */
export function deliverQuest(sim: Simulation, questId: number): QuestResult {
  const st = sim.state;
  const q = questsOf(sim);
  const quest = q.active.find((x) => x.id === questId);
  if (!quest) return { ok: false, msg: 'Ese encargo ya no está' };
  const npc = st.npcs.find((n) => n.id === quest.npcId);
  if (!npc) return { ok: false, msg: 'Ya no está a bordo' };
  if (!present(npc)) return { ok: false, msg: `${npc.name} está de expedición` };
  if (!st.player.alive || st.player.sleeping) return { ok: false, msg: 'Ahora no puedes' };
  if (quest.action) {
    if (questProgress(sim, quest) < quest.qty) return { ok: false, msg: `Aún no: ${questProgress(sim, quest)}/${quest.qty}` };
  } else {
    const id = quest.item ?? '';
    const have = countIn(payInventories(sim), id);
    if (have < quest.qty) return { ok: false, msg: `Faltan ${quest.qty - have}× ${itemName(id)}` };
    // Primero la mochila del jugador y después almacenes y bandejas (payInventories va en ese orden).
    if (!consume(payInventories(sim), { [id]: quest.qty })) return { ok: false, msg: 'No se pudo entregar' };
  }
  complete(sim, quest, npc);
  return { ok: true, msg: `¡Encargo cumplido! ${rewardText(quest.reward)}` };
}

function rewardText(reward: ItemStack[]): string {
  return reward.map((r) => (ITEMS[r.id]?.category === 'plano' ? itemName(r.id) : `+${r.qty} ${itemName(r.id)}`)).join(' · ');
}

function complete(sim: Simulation, quest: Quest, npc: NpcState): void {
  const q = questsOf(sim);
  q.active = q.active.filter((x) => x.id !== quest.id);
  q.done++;
  q.favors = q.favors ?? {};
  q.favors[npc.id] = (q.favors[npc.id] ?? 0) + 1;
  npc.needs.mood = Math.max(0, Math.min(100, npc.needs.mood + quest.mood));
  npc.say = { text: '¡Gracias! Eres de lo mejor.', until: sim.state.time + 4 };
  for (const r of quest.reward) giveToPlayer(sim, r.id, r.qty);
  // Relevo: si queda cupo en el día, alguien pedirá otro al rato.
  q.nextAt = sim.state.time + QUEST_RELAY_MIN;
  sim.log(`¡Encargo cumplido! ${rewardText(quest.reward)}`, 'good');
  sim.bus.emit('sfx', { name: 'fanfarria' });
  emitQuest(sim, { kind: 'cumplido', questId: quest.id, npcId: npc.id, reward: quest.reward.map((r) => ({ ...r })) });
}

function fail(sim: Simulation, quest: Quest): void {
  const q = questsOf(sim);
  q.active = q.active.filter((x) => x.id !== quest.id);
  q.failed++;
  const npc = sim.state.npcs.find((n) => n.id === quest.npcId);
  if (npc) npc.needs.mood = Math.max(0, npc.needs.mood - QUEST_MOOD_LOSS);
  q.nextAt = sim.state.time + QUEST_RELAY_MIN;
  sim.log(`Encargo perdido: ${questLabel(quest)}${npc ? ` (${npc.name})` : ''}`, 'warn');
  emitQuest(sim, { kind: 'perdido', questId: quest.id, npcId: quest.npcId });
}

/* ------------------------------------------------------------------ */
/* Tick                                                                 */
/* ------------------------------------------------------------------ */

export function tickQuests(sim: Simulation): void {
  const st = sim.state;
  if (!st.player.alive) return;
  const q = questsOf(sim);
  const now = st.time;
  // Encargos de habitantes que ya no están: se retiran sin castigo.
  q.active = q.active.filter((x) => st.npcs.some((n) => n.id === x.npcId));
  for (const quest of [...q.active]) {
    if (quest.action && questProgress(sim, quest) >= quest.qty) {
      const npc = st.npcs.find((n) => n.id === quest.npcId)!;
      complete(sim, quest, npc);
    } else if (now >= quest.endsAt) fail(sim, quest);
  }
  const day = dayOf(now);
  if (day < QUEST_FIRST_DAY || st.player.sleeping) return;
  // Encargos de la mañana: 1 o 2 según la tripulación.
  if (day !== q.lastDay && hourOf(now) >= QUEST_HOUR) {
    q.lastDay = day;
    q.today = 0;
    q.nextAt = null;
    // Uno al principio; desde el día 4 (cuando sobra el tiempo), dos si hay tripulación para ello.
    const want = Math.min(QUEST_MAX_ACTIVE - q.active.length, day >= 4 || st.npcs.length >= 3 ? 2 : 1);
    for (let i = 0; i < want; i++) if (!offerQuest(sim)) break;
    return;
  }
  // Relevo durante el día: si no queda ninguno activo, alguien pide otro al rato.
  if (q.nextAt !== null && now >= q.nextAt && q.active.length === 0 && q.today < QUEST_MAX_PER_DAY && hourOf(now) < 21 && hourOf(now) >= QUEST_HOUR) {
    q.nextAt = null;
    offerQuest(sim);
  }
}

/* ------------------------------------------------------------------ */
/* Evento del bus                                                       */
/* ------------------------------------------------------------------ */

/** Nombre del evento del bus de los encargos (la UI se suscribe con `onQuestEvent`). */
export const QUEST_EVENT = 'quest';

export interface QuestEvent {
  kind: 'nuevo' | 'cumplido' | 'perdido';
  questId: number;
  npcId: string;
  reward?: ItemStack[];
}

type LooseBus = { emit(type: string, payload: unknown): void; on(type: string, fn: (p: unknown) => void): () => void };

function emitQuest(sim: Simulation, e: QuestEvent): void {
  (sim.bus as unknown as LooseBus).emit(QUEST_EVENT, e);
}

/** Suscripción tipada al evento de encargos (devuelve la función para darse de baja). */
export function onQuestEvent(bus: unknown, fn: (e: QuestEvent) => void): () => void {
  return (bus as LooseBus).on(QUEST_EVENT, (p) => fn(p as QuestEvent));
}

/* ------------------------------------------------------------------ */
/* Guardado                                                             */
/* ------------------------------------------------------------------ */

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Valida el campo `quests` de una partida guardada (null si no vale: se descarta). */
export function sanitizeQuests(raw: unknown, npcIds: string[]): QuestsState | null {
  if (!isObj(raw)) return null;
  const out = emptyQuests();
  for (const k of ['seq', 'lastDay', 'today', 'done', 'failed'] as const) if (isNum(raw[k]) && raw[k] >= 0) out[k] = Math.floor(raw[k] as number);
  out.seq = Math.max(1, out.seq);
  out.nextAt = isNum(raw['nextAt']) ? (raw['nextAt'] as number) : null;
  if (Array.isArray(raw['recent'])) out.recent = (raw['recent'] as unknown[]).filter((x): x is string => typeof x === 'string').slice(-4);
  if (isObj(raw['favors'])) for (const [id, v] of Object.entries(raw['favors'])) if (isNum(v) && v > 0) out.favors![id] = Math.floor(v);
  const acts = Array.isArray(raw['active']) ? (raw['active'] as unknown[]) : [];
  for (const a of acts) {
    if (!isObj(a)) continue;
    const ok = isNum(a['id']) && typeof a['npcId'] === 'string' && npcIds.includes(a['npcId']) && isNum(a['qty']) && (a['qty'] as number) > 0 && isNum(a['startedAt']) && isNum(a['endsAt']);
    if (!ok) continue;
    const item = typeof a['item'] === 'string' && ITEMS[a['item']] ? (a['item'] as string) : undefined;
    const action = typeof a['action'] === 'string' && a['action'] in ACTION_STAT ? (a['action'] as QuestAction) : undefined;
    if (!item === !action) continue;
    const reward = (Array.isArray(a['reward']) ? (a['reward'] as unknown[]) : []).filter((r): r is ItemStack => isObj(r) && typeof r['id'] === 'string' && !!ITEMS[r['id']] && isNum(r['qty']) && (r['qty'] as number) > 0);
    const quest: Quest = {
      id: Math.floor(a['id'] as number),
      npcId: a['npcId'] as string,
      qty: Math.floor(a['qty'] as number),
      startedAt: a['startedAt'] as number,
      endsAt: a['endsAt'] as number,
      reward: reward.map((r) => ({ id: r.id, qty: Math.floor(r.qty) })),
      mood: isNum(a['mood']) ? (a['mood'] as number) : QUEST_MOOD_GAIN,
      say: typeof a['say'] === 'string' ? (a['say'] as string) : '',
    };
    if (item) quest.item = item;
    if (action) {
      quest.action = action;
      quest.base = isNum(a['base']) ? (a['base'] as number) : 0;
    }
    if (out.active.length < QUEST_MAX_ACTIVE + 1 && !out.active.some((x) => x.id === quest.id)) out.active.push(quest);
    out.seq = Math.max(out.seq, quest.id + 1);
  }
  return out;
}
