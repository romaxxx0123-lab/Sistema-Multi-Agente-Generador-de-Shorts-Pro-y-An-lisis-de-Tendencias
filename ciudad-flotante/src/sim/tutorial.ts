/**
 * [AGENTE sim-survival] TUTORIAL PROGRESIVO (docs/SISTEMAS.md §4).
 *
 * Consejos que se muestran de uno en uno, sin bloquear, con al menos `TUTORIAL_GAP_MIN` minutos
 * de juego (≈ 20 s reales) entre completar el consejo a la vista y el siguiente (un paso hecho por
 * adelantado, con otro consejo en pantalla, no lo esconde ni abre esa pausa). Cada paso se completa cuando
 * el sistema correspondiente llama a `markTutorial(sim, id)`; el paso 'mover' lo detecta
 * `tickTutorial` (el jugador recorre 5 m) y se da por hecho en cuanto el jugador completa un paso
 * que exige caminar hasta un mueble (almacén, banco, cocina, depósito, cama, timón...) o recibe la
 * bienvenida de Marina (que le encarga el gancho: la guía pasa directa a «Rescatar restos»).
 *
 * Tono: los pasos llevan la estrella neutra; `urgent` (oportuno) solo los adelanta. El tono de aviso
 * (`warn`) queda para una necesidad de verdad baja (`NEED_CRITICAL`). Al despertar, la guía calla
 * `WAKE_QUIET_MIN` minutos de juego.
 *
 * No es estrictamente secuencial:
 *  - Cada paso puede declarar cuándo tiene sentido (`when`: 'pescar' solo con una caña, 'dormir'
 *    cuando ya se puede dormir...). Mientras no lo tenga, se muestra el siguiente aplicable.
 *  - Si un paso es oportuno ahora (`now`: 'dormir' al anochecer o agotado, 'timon' con una decisión
 *    pendiente, 'reparar' con algo dañado, 'comer'/'beber' con hambre o sed), se muestra antes que
 *    el primer pendiente aunque vaya después en la lista.
 *  - Un paso aplazable (`defer`: 'dormir') que tiene sentido pero no es oportuno no tapa a los
 *    siguientes: solo se muestra si no queda otro pendiente aplicable. Así una siesta posible a media
 *    mañana no retiene «Construir», «Mejorar» ni «Cultivar» hasta la noche.
 *  - Los pasos hechos por adelantado (o fuera de orden) quedan marcados y se saltan.
 * Los textos describen la acción física (teclas y muebles), no menús, salvo donde el juego usa un
 * panel de estación.
 *
 * Ronda de contenido 2: 'cuaderno' (leer la hoja del cuaderno del Albatros que se lleva en la
 * mochila: lo marca actions.readDocument) y 'mejorar' (la herramienta Mejorar del modo
 * construcción, cuando hay una mejora que se puede pagar; oportuno con un almacén lleno). Ambos se
 * dan también por hechos en `tickTutorial` si el estado lo demuestra (hojas leídas, una mejora en
 * obras o terminada), así que no dependen de quién encargue la mejora.
 *
 * Estado transitorio (no se guarda): posición anterior y distancia recorrida para 'mover' y minuto
 * del último paso completado. Se reinicia al cargar (el primer consejo pendiente aparece de inmediato).
 */
import { ITEMS } from '../data/items';
import { pageByItem } from '../data/story';
import { WAKE_HOUR_TO } from './needs';
import { hourOf } from './time';
import { countItem } from './inventory';
import { payInventories, shipCount } from './helpers';
import { moduleTier, nextUpgrade } from './moduleStats';
import { START_HOUR } from './constants';
import { holdNpc, isFemaleNpc, npcIntroLines, npcRoleName, stageNpcAt } from './npc';
import type { Simulation } from './Simulation';
import type { ModuleInstance, NpcRole, NpcState, Vec3 } from './types';

export interface TutorialStep {
  id: string;
  title: string;
  text: string;
  /** Posición del paso (1..total) en la lista de pasos. */
  index?: number;
  /** Número total de pasos. */
  total?: number;
  /** El paso se muestra antes de tiempo porque es oportuno ahora (noche, decisión pendiente...). */
  urgent?: boolean;
  /**
   * Tono de aviso: una necesidad del paso está de verdad baja (por debajo de `NEED_CRITICAL`). Solo
   * entonces la píldora sale en naranja con «!»; el resto de pasos, oportunos o no, llevan la estrella.
   */
  warn?: boolean;
  /**
   * Fase del paso cuando el siguiente gesto es otro (ronda 8): 'martillar' en «Fabrica una caña»
   * con tu pieza esperando en el banco (solo sale a martillazos) y 'voltear' en «Cocinar» con tu
   * plato pidiendo la vuelta. El texto del paso cambia con ella; la tarjeta puede cambiar su verbo.
   */
  phase?: 'martillar' | 'voltear';
}

interface StepDef {
  id: string;
  title: string;
  text: string;
  /** El paso solo se muestra cuando tiene sentido (si no, se pasa al siguiente). */
  when?: (sim: Simulation) => boolean;
  /** El paso es oportuno ahora: se muestra antes que los pendientes anteriores. */
  now?: (sim: Simulation) => boolean;
  /**
   * Aplicable pero aplazable: mientras no sea oportuno (`now`), solo se muestra si no queda ningún
   * otro pendiente aplicable (no retiene los consejos que van detrás).
   */
  defer?: boolean;
  /** Frase que se añade al texto según el estado (p. ej. qué mejora se puede pagar ya). */
  detail?: (sim: Simulation) => string | null;
  /** Fase con su propio texto según el estado (ver `TutorialStep.phase`). */
  phase?: (sim: Simulation) => { id: 'martillar' | 'voltear'; text: string } | null;
}

/** Minutos de juego mínimos entre completar un paso y mostrar el siguiente (consejos de después). */
export const TUTORIAL_GAP_MIN = 20;
/**
 * Hueco corto (≈ 3 s reales) antes de un paso del recorrido principal (la cinta «N/8»): el primer
 * día va seguido, sin silencios de 20 s entre «Rescata restos», «Fabrica una caña» y «Pesca».
 */
export const TUTORIAL_GAP_CORE_MIN = 3;
/** Metros que hay que recorrer para completar el paso 'mover'. */
export const MOVE_STEP_METERS = 5;
/** Un salto mayor que esto entre dos pasos de simulación es un teletransporte (reaparición, carga), no un paseo. */
const MOVE_JUMP_METERS = 4;
/** Pasos que obligan a caminar hasta un mueble: completarlos da por hecho 'mover'. */
const IMPLIES_MOVING = new Set(['almacen', 'fabricar', 'pescar', 'cocinar', 'beber', 'dormir', 'plantar', 'timon', 'reparar']);

/** Necesidad (hambre o sed) por debajo de la que comer o beber es oportuno. */
const NEED_LOW = 40;
/** Hambre por debajo de la que «Come algo» tiene sentido (si no, no se pide). */
const HUNGRY = 60;
/** Sed por debajo de la que «Bebe agua» tiene sentido (o tras cocinar). */
const THIRSTY = 60;
/** Necesidad por debajo de la que el consejo sale en tono de aviso (peligro de verdad, no un recordatorio). */
export const NEED_CRITICAL = 20;
/** Minutos de juego (≈ segundos reales) que la guía calla al despertar. */
export const WAKE_QUIET_MIN = 6;

/** ¿Está de verdad baja la necesidad que atiende el paso? (comer: hambre o sed; beber: sed; dormir: energía). */
function needCritical(sim: Simulation, id: string): boolean {
  const n = sim.state.player.needs;
  if (id === 'comer') return n.hunger < NEED_CRITICAL || n.thirst < NEED_CRITICAL;
  if (id === 'beber') return n.thirst < NEED_CRITICAL;
  if (id === 'dormir') return n.energy < NEED_CRITICAL;
  return false;
}

/** ¿Hay que decidir algo en el timón (un avistamiento, un mercante o el rumbo)? */
function helmDecisionPending(sim: Simulation): boolean {
  const st = sim.state;
  if (st.events.active.some((e) => e.choices.length > 0)) return true;
  const v = st.voyage;
  return !!v.nextChoices && v.nextChoices.length > 1 && !v.chosenNext;
}

/** Algo del barco necesita reparación (avería, daños o fuga). */
function somethingDamaged(sim: Simulation): boolean {
  return sim.state.ship.modules.some((m) => m.status === 'broken' || (m.status === 'active' && (m.condition < 50 || m.leak)));
}

/** ¿Ya se puede dormir? (de noche o con cansancio; ver `actions.sleepBlocker`). */
function canSleepNow(sim: Simulation): boolean {
  const h = hourOf(sim.state.time);
  return h >= 21 || h < 5 || sim.state.player.needs.energy < 80;
}

/** Energía por debajo de la que dormir es oportuno a cualquier hora (cansancio de verdad). */
const ENERGY_TIRED = 40;

/**
 * ¿Es oportuno acostarse? De noche, al anochecer con sueño (desde `WAKE_HOUR_TO`, las 20 h, quien se
 * acuesta ya duerme hasta el amanecer: `needs.checkWake`) o con cansancio de verdad. Siempre implica
 * `canSleepNow`, así que el consejo nunca pide algo que `sleepBlocker` rechace.
 */
function sleepIsTimely(sim: Simulation): boolean {
  if (!canSleepNow(sim)) return false;
  const h = hourOf(sim.state.time);
  return h >= WAKE_HOUR_TO || h < 5 || sim.state.player.needs.energy < ENERGY_TIRED;
}

/** Hay pescado crudo a mano (encima o en los almacenes). */
function hasRawFish(sim: Simulation): boolean {
  return countItem(sim.state.player.inventory, 'pescado_crudo') > 0 || shipCount(sim, 'pescado_crudo') > 0;
}

/** Hay semillas a mano o un huerto ya construido. */
function canPlant(sim: Simulation): boolean {
  const st = sim.state;
  if (st.ship.modules.some((m) => m.type === 'huerto' && m.status === 'active')) return true;
  return ['semilla_hortaliza', 'semilla_lino'].some((id) => countItem(st.player.inventory, id) > 0 || shipCount(sim, id) > 0);
}

/** ¿Lleva el jugador encima una hoja del cuaderno sin leer? */
export function hasUnreadPage(sim: Simulation): boolean {
  const read = sim.state.story?.pages ?? [];
  return sim.state.player.inventory.slots.some((s) => {
    if (!s || ITEMS[s.id]?.category !== 'documento') return false;
    const page = pageByItem(s.id);
    return !!page && !read.includes(page.n);
  });
}

/**
 * Módulos que se pueden mejorar ahora mismo: terminados, sin avería ni fuego ni otra mejora en
 * obras, con la mejora siguiente desbloqueada y su coste a mano (jugador, almacenes y bandejas,
 * como paga construction.startUpgrade).
 */
export function affordableUpgrades(sim: Simulation): ModuleInstance[] {
  const st = sim.state;
  let have: Map<string, number> | null = null;
  const out: ModuleInstance[] = [];
  for (const m of st.ship.modules) {
    if (m.status !== 'active' || m.fire > 0 || m.upgrade) continue;
    const up = nextUpgrade(m);
    if (!up || (up.unlock && !st.unlocks.includes(up.unlock))) continue;
    if (!have) {
      have = new Map();
      for (const inv of payInventories(sim)) for (const s of inv.slots) if (s) have.set(s.id, (have.get(s.id) ?? 0) + s.qty);
    }
    const stock = have;
    if (Object.entries(up.cost).every(([id, q]) => (stock.get(id) ?? 0) >= q)) out.push(m);
  }
  return out;
}

/** Un almacén está lleno y se puede ampliar ya: mejorar es oportuno. */
function storageFullAndUpgradable(sim: Simulation): boolean {
  return affordableUpgrades(sim).some((m) => m.type === 'almacen' && !!m.inventory && m.inventory.slots.every((s) => !!s));
}

/** «a», «a y b», «a, b y c». */
function listText(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

/** Qué mejoras se pueden pagar ya («Ya puedes: Camarote acogedor.»), para saber dónde usar U. */
function payableUpgradesText(sim: Simulation): string | null {
  const names = [...new Set(affordableUpgrades(sim).map((m) => nextUpgrade(m)?.name).filter((n): n is string => !!n))];
  return names.length ? `Ya puedes: ${listText(names)}.` : null;
}

/**
 * Ronda 8: lo tuyo del banco solo sale a martillazos. Con una pieza tuya esperando en un banco, el
 * paso «Fabrica una caña» pide martillar (con su tecla).
 */
function hammerPhase(sim: Simulation): { id: 'martillar'; text: string } | null {
  for (const m of sim.state.ship.modules) {
    if (m.type !== 'banco_trabajo') continue;
    const sk = sim.stationSkill(m.id);
    if (sk?.kind === 'martillo') return { id: 'martillar', text: `Martilla ${sk.recipeId === 'cana' ? 'la caña' : 'tu pieza'} en el banco: E o clic.` };
  }
  return null;
}

/** Ronda 8: tu plato no se termina sin su vuelta. Con la vuelta abierta (o ya tarde), el paso la pide. */
function flipPhase(sim: Simulation): { id: 'voltear'; text: string } | null {
  for (const m of sim.state.ship.modules) {
    if (m.type !== 'cocina') continue;
    const sk = sim.stationSkill(m.id);
    if (sk?.kind === 'vuelta' && (sk.state === 'abierta' || sk.state === 'pasada')) return { id: 'voltear', text: 'Dale la vuelta en el fogón: E o clic.' };
  }
  return null;
}

const STEPS: readonly StepDef[] = [
  // Ronda 6: el orden del primer día pone lo divertido antes (gancho → caña → pescar → cocinar), y
  // lo de inventario (cuaderno, almacén) va después de construir.
  { id: 'mover', title: 'Moverse', text: 'WASD moverte · Mayús correr · Espacio saltar.' },
  {
    id: 'gancho',
    title: 'Rescatar restos',
    text: 'Clic en los restos con el gancho (1).',
    // Con restos a la vista, o si ya te lo han pedido (la bienvenida de Marina lo encarga): la guía
    // no salta a otro consejo solo porque en ese instante no flote nada.
    when: (sim) => sim.state.debris.length > 0 || !!sim.state.welcome?.asked.includes('gancho'),
  },
  { id: 'fabricar', title: 'Fabricar', text: 'E en el banco: fabrica una caña.', phase: hammerPhase },
  {
    id: 'pescar',
    title: 'Pescar',
    text: 'Caña en la borda: clic lanzar, clic recoger.',
    when: (sim) => countItem(sim.state.player.inventory, 'cana') > 0,
  },
  {
    id: 'cocinar',
    title: 'Cocinar',
    text: 'E en la cocina: leña y pescado.',
    // Con tu plato ya al fuego el paso sigue aunque no te quede pescado crudo: falta la vuelta.
    when: (sim) => hasRawFish(sim) || flipPhase(sim) !== null,
    phase: flipPhase,
  },
  {
    id: 'comer',
    title: 'Comer',
    text: 'Comida en la barra · F.',
    // Solo con hambre (`HUNGRY`): nunca como un paso más tras el gancho (hambre 73, sed 64).
    when: (sim) => sim.state.player.needs.hunger < HUNGRY,
    now: (sim) => sim.state.player.needs.hunger < NEED_LOW,
  },
  {
    id: 'beber',
    title: 'Agua potable',
    // Con una botella encima se bebe ahí mismo (F); sin agua, al depósito (la tarjeta: hud.ts `beberCard`).
    text: 'Botella · F. Sin agua: depósito · E.',
    // Solo con sed o después de cocinar: nunca como un paso suelto a media mañana.
    when: (sim) => sim.state.player.needs.thirst < THIRSTY || sim.state.tutorial.done.includes('cocinar'),
    now: (sim) => sim.state.player.needs.thirst < NEED_LOW,
  },
  {
    id: 'dormir',
    title: 'Dormir',
    text: 'E en tu cama para dormir.',
    when: canSleepNow,
    now: sleepIsTimely,
    defer: true,
  },
  { id: 'construir', title: 'Construir', text: 'B construir · clic colocar · R girar.' },
  {
    id: 'cuaderno',
    title: 'El cuaderno',
    text: 'Tab mochila · clic derecho en la hoja.',
    when: hasUnreadPage,
  },
  { id: 'almacen', title: 'Almacén', text: 'E en las estanterías: guarda tus cosas.' },
  {
    id: 'mejorar',
    title: 'Mejorar',
    text: 'B y luego U: mejora lo construido.',
    when: (sim) => sim.state.tutorial.done.includes('construir') && affordableUpgrades(sim).length > 0,
    now: storageFullAndUpgradable,
    detail: payableUpgradesText,
  },
  {
    id: 'plantar',
    title: 'Cultivar',
    text: 'B huerto · E en el bancal: plantar.',
    when: canPlant,
  },
  {
    id: 'timon',
    title: 'El timón',
    text: 'E en el timón: rumbo y avistamientos.',
    now: helmDecisionPending,
  },
  {
    id: 'reparar',
    title: 'Reparar',
    text: 'R junto a lo dañado: reparar.',
    when: somethingDamaged,
    now: somethingDamaged,
  },
];

/** Lista pública de pasos (para la interfaz: progreso, repaso de consejos). */
export const TUTORIAL_STEPS: readonly TutorialStep[] = STEPS.map((s, i) => ({ id: s.id, title: s.title, text: s.text, index: i + 1, total: STEPS.length }));

/* ------------------------------------------------------------------ */
/* Estado transitorio                                                  */
/* ------------------------------------------------------------------ */

interface TutorialMemo {
  /** Posición de partida para el paso 'mover'. */
  origin: Vec3 | null;
  /** Posición en el paso anterior (para sumar lo recorrido). */
  last: Vec3 | null;
  /** Metros recorridos andando (sin contar teletransportes). */
  walked: number;
  /** Minuto de juego en que se completó el último paso. */
  lastDoneAt: number;
  /** Paso que devolvió `currentTutorial` la última vez (el consejo a la vista), o null. */
  shownId: string | null;
  /** El jugador dormía en el paso anterior (para saber cuándo despierta). */
  asleep: boolean;
  /** Minuto de juego en que despertó por última vez (la guía calla `WAKE_QUIET_MIN`). */
  wokeAt: number;
}

const memos = new WeakMap<Simulation, TutorialMemo>();

function memoOf(sim: Simulation): TutorialMemo {
  let m = memos.get(sim);
  if (!m) memos.set(sim, (m = { origin: null, last: null, walked: 0, lastDoneAt: -Infinity, shownId: null, asleep: false, wokeAt: -Infinity }));
  return m;
}

function allDone(sim: Simulation): boolean {
  const done = sim.state.tutorial.done;
  return STEPS.every((s) => done.includes(s.id));
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

export function tickTutorial(sim: Simulation, _dt: number): void {
  const st = sim.state;
  const t = st.tutorial;
  const memo = memoOf(sim);
  // Si el reloj retrocede (depuración), no bloqueamos los consejos.
  if (st.time < memo.lastDoneAt) memo.lastDoneAt = st.time - TUTORIAL_GAP_MIN;
  if (st.time < memo.wokeAt) memo.wokeAt = -Infinity;
  // Bienvenida de Marina y «!» de quien te pide algo.
  tickWelcome(sim);
  // Pasos que demuestra el propio estado: hojas ya leídas, una mejora encargada o terminada.
  if (!t.done.includes('cuaderno') && (st.story?.pages.length ?? 0) > 0) markTutorial(sim, 'cuaderno');
  if (!t.done.includes('mejorar') && st.ship.modules.some((m) => !!m.upgrade || moduleTier(m) > 1)) markTutorial(sim, 'mejorar');
  tickBeber(sim);
  // Al despertar, la guía calla unos instantes (`currentTutorial`): primero se despierta uno.
  const asleep = !!st.player.sleeping;
  if (memo.asleep && !asleep) memo.wokeAt = st.time;
  memo.asleep = asleep;
  if (t.dismissed || t.done.includes('mover')) return;
  const p = st.player;
  if (!p.alive || p.sleeping) return;
  if (!memo.origin) memo.origin = { ...p.pos };
  if (memo.last) {
    const step = Math.hypot(p.pos.x - memo.last.x, p.pos.y - memo.last.y, p.pos.z - memo.last.z);
    if (step <= MOVE_JUMP_METERS) memo.walked += step;
  }
  memo.last = { ...p.pos };
  const d = Math.hypot(p.pos.x - memo.origin.x, p.pos.z - memo.origin.z);
  if (d >= MOVE_STEP_METERS || memo.walked >= MOVE_STEP_METERS) markTutorial(sim, 'mover');
}

/**
 * «Bebe agua» también se cumple bebiéndose una botella (F o clic derecho en la mochila), no solo en el
 * depósito: `useItem` da por hecho 'comer' con cualquier bebida. Lo demuestra el estado, como
 * 'cuaderno': una botella menos y la sed más alta que en el paso anterior. Transitorio (no se guarda).
 */
const drinkSeen = new WeakMap<Simulation, { bottles: number; thirst: number }>();

function tickBeber(sim: Simulation): void {
  const p = sim.state.player;
  const now = { bottles: countItem(p.inventory, 'agua_potable'), thirst: p.needs.thirst };
  const prev = drinkSeen.get(sim);
  drinkSeen.set(sim, now);
  if (!prev || sim.state.tutorial.done.includes('beber')) return;
  if (now.bottles < prev.bottles && now.thirst > prev.thirst) markTutorial(sim, 'beber');
}

/** Marca un paso del tutorial como hecho (lo llaman los sistemas al ocurrir la acción). */
export function markTutorial(sim: Simulation, id: string): void {
  const t = sim.state.tutorial;
  if (t.done.includes(id)) return;
  const wasComplete = allDone(sim);
  t.done.push(id);
  // Quien ya ha llegado andando hasta un mueble sabe moverse: el paso se da por hecho en silencio.
  if (IMPLIES_MOVING.has(id) && !t.done.includes('mover')) t.done.push('mover');
  // La pausa entre consejos empieza al completar el que está a la vista (o si no hay ninguno): un
  // paso hecho por adelantado no esconde el consejo actual durante `TUTORIAL_GAP_MIN`.
  const memo = memoOf(sim);
  if (memo.shownId === null || t.done.includes(memo.shownId)) memo.lastDoneAt = sim.state.time;
  // Quien lo pide (o lo pediría) te da las gracias.
  thankFor(sim, id);
  sim.bus.emit('tutorialStep', { id });
  if (!wasComplete && !t.dismissed && allDone(sim)) {
    sim.notify('¡Tutorial completado!', 'good');
  }
}

/**
 * Paso actual a mostrar (o null si el tutorial está descartado, terminado o en pausa entre pasos):
 * primero el pendiente que sea oportuno ahora (p. ej. 'dormir' de noche) y, si no hay ninguno, el
 * primer pendiente que tenga sentido (los aplazables, solo si no queda otro). Recuerda el paso
 * devuelto: es el consejo a la vista (ver `markTutorial`).
 */
export function currentTutorial(sim: Simulation): TutorialStep | null {
  const memo = memoOf(sim);
  // Recién despierto, la guía calla unos instantes (salvo una necesidad de verdad baja).
  let step = pickStep(sim);
  if (step && !step.warn && sim.state.time - memo.wokeAt < WAKE_QUIET_MIN) step = null;
  memo.shownId = step?.id ?? null;
  return step;
}

function stepView(sim: Simulation, i: number, urgent: boolean): TutorialStep {
  const s = STEPS[i]!;
  const extra = s.detail?.(sim);
  const ph = s.phase?.(sim) ?? null;
  const text = ph ? ph.text : s.text;
  const out: TutorialStep = { id: s.id, title: s.title, text: extra ? `${text} ${extra}` : text, index: i + 1, total: STEPS.length };
  if (ph) out.phase = ph.id;
  if (urgent) out.urgent = true;
  if (needCritical(sim, s.id)) out.warn = true;
  return out;
}

/**
 * Da por hecho el paso 'mover' sin celebrarlo ni abrir la pausa entre consejos: quien acaba de
 * recibir la bienvenida pasa directamente a lo que le han pedido (rescatar restos con el gancho).
 */
function skipMoveStep(sim: Simulation): void {
  const t = sim.state.tutorial;
  if (!t.done.includes('mover')) t.done.push('mover');
}

function pickStep(sim: Simulation): TutorialStep | null {
  const st = sim.state;
  const t = st.tutorial;
  if (t.dismissed || !st.player.alive || st.player.sleeping) return null;
  const memo = memoOf(sim);
  // Pausa tras completar un paso: corta antes de un paso de la cinta, larga antes de un consejo de
  // después (`stepGap`). El paso que toca se elige sin mirar la pausa: así no cambia al cumplirse.
  const since = st.time - memo.lastDoneAt;
  if (since < TUTORIAL_GAP_CORE_MIN) return null;
  const view = pickCandidate(sim);
  return view && since < stepGap(view.id) ? null : view;
}

/** Minutos de pausa antes de mostrar el paso: cortos en el recorrido principal, 20 en el resto. */
function stepGap(id: string): number {
  return TUTORIAL_CORE.includes(id) ? TUTORIAL_GAP_CORE_MIN : TUTORIAL_GAP_MIN;
}

function pickCandidate(sim: Simulation): TutorialStep | null {
  const st = sim.state;
  const t = st.tutorial;
  // En plena tormenta o con fuego a bordo la guía calla lo que no corre prisa (solo lo oportuno).
  const busy = st.weather.kind === 'tormenta' || st.ship.modules.some((m) => m.fire > 0);
  let first = -1;
  let deferred = -1;
  for (let i = 0; i < STEPS.length; i++) {
    const s = STEPS[i]!;
    if (t.done.includes(s.id)) continue;
    if (s.when && !s.when(sim)) continue;
    if (s.now?.(sim)) return stepView(sim, i, true);
    if (busy) continue;
    if (s.defer) {
      if (deferred < 0) deferred = i;
      continue;
    }
    if (first < 0) first = i;
  }
  if (first < 0) first = deferred;
  return first < 0 ? null : stepView(sim, first, false);
}

/**
 * ¿Se acaba de completar el consejo que estaba a la vista? (para el «¡Hecho!» y su sonido: un paso
 * hecho por adelantado, con otro consejo en pantalla, no lo celebra). Válido al recibir `tutorialStep`.
 */
export function shownTutorialCompleted(sim: Simulation): boolean {
  const shown = memoOf(sim).shownId;
  return shown !== null && sim.state.tutorial.done.includes(shown);
}

/** Progreso del tutorial (pasos hechos / total). */
export function tutorialProgress(sim: Simulation): { done: number; total: number; complete: boolean } {
  const done = STEPS.filter((s) => sim.state.tutorial.done.includes(s.id)).length;
  return { done, total: STEPS.length, complete: done === STEPS.length };
}

/** El jugador descarta el tutorial (no se vuelven a mostrar consejos). */
export function dismissTutorial(sim: Simulation): void {
  sim.state.tutorial.dismissed = true;
}

/**
 * Pasos del recorrido principal, en el orden del primer día (la cinta «Tutorial 2/8»): moverse,
 * rescatar restos, la caña del banco, pescar, cocinar, comer, dormir y construir. El resto de pasos
 * (cuaderno, almacén, agua, mejorar, cultivar, timón, reparar) son consejos sueltos sin número.
 */
export const TUTORIAL_CORE: readonly string[] = ['mover', 'gancho', 'fabricar', 'pescar', 'cocinar', 'comer', 'dormir', 'construir'];

/** Número del paso en el recorrido principal (1..total) o null si es un consejo suelto. */
export function tutorialChapter(stepId: string): { n: number; total: number } | null {
  const i = TUTORIAL_CORE.indexOf(stepId);
  if (i < 0) return null;
  return { n: i + 1, total: TUTORIAL_CORE.length };
}

/**
 * Número que enseña la cinta para un paso del recorrido principal: los pasos de la cinta ya hechos
 * (sin contar este) + 1. Así la cinta NUNCA cuenta hacia atrás aunque los pasos lleguen fuera de
 * orden («Duerme» de noche antes que «Come algo», un paso hecho por adelantado): cada paso nuevo
 * sale con un número mayor o igual que el anterior. null si es un consejo suelto.
 */
export function tutorialChapterFor(sim: Simulation, stepId: string): { n: number; total: number } | null {
  if (!TUTORIAL_CORE.includes(stepId)) return null;
  const done = sim.state.tutorial.done;
  const before = TUTORIAL_CORE.filter((id) => id !== stepId && done.includes(id)).length;
  return { n: Math.min(TUTORIAL_CORE.length, before + 1), total: TUTORIAL_CORE.length };
}

/**
 * «Repetir tutorial»: todos los pasos vuelven a estar pendientes y los consejos se activan (sin
 * azar: no toca `sim.rng` ni la bienvenida de Marina, que ya se hizo). Los gatitos vuelven a pedir.
 */
export function restartTutorial(sim: Simulation): void {
  const st = sim.state;
  const t = st.tutorial;
  t.done = [];
  // Lo que el propio estado ya demuestra (hojas leídas, una mejora hecha) sigue hecho en silencio: si
  // no, `tickTutorial` lo volvería a marcar al instante, la guía callaría `TUTORIAL_GAP_MIN` y un
  // gatito daría unas gracias que nadie ha pedido.
  if ((st.story?.pages.length ?? 0) > 0) t.done.push('cuaderno');
  if (st.ship.modules.some((mod) => !!mod.upgrade || moduleTier(mod) > 1)) t.done.push('mejorar');
  t.dismissed = false;
  const w = sim.state.welcome;
  if (w) {
    w.asked = w.stage === 'hecha' ? ['gancho'] : [];
    w.thanks = [];
  }
  const m = memoOf(sim);
  m.origin = null;
  m.last = null;
  m.walked = 0;
  m.lastDoneAt = -Infinity;
  m.shownId = null;
}

/** Vuelve a activar los consejos (los pasos ya hechos siguen hechos). */
export function resumeTutorial(sim: Simulation): void {
  sim.state.tutorial.dismissed = false;
  memoOf(sim).lastDoneAt = -Infinity;
}

/* ------------------------------------------------------------------ */
/* Bienvenida y gatitos que piden los pasos (ola 2)                    */
/* ------------------------------------------------------------------ */
/*
 * Al empezar partida, Marina sale a tu encuentro andando, te espera a tu lado mirándote (`holdNpc`)
 * y te recibe con el diálogo: se presenta y te encarga lo primero (rescatar restos con el gancho).
 * La interfaz abre la charla sola si no te has movido (`welcomeCall`); si no, Marina lleva un «!»
 * encima hasta que hablas con ella. Al cerrar con «¡A la orden!» te despide (`welcomeSendOff`). Después, cada paso del tutorial lo pide un gatito (por oficio, `stepGiver`) con un «!»
 * sobre la cabeza (un bocadillo `CALLOUT`); al hablarle te lo pide y, al cumplirlo, te da las
 * gracias en voz alta si está cerca o cuando vuelvas a hablarle. La píldora del HUD sigue como
 * ayuda. Todo es determinista (frases por hash, sin `sim.rng`) y se guarda en `state.welcome`
 * (opcional: las partidas anteriores lo reciben ya hecho, sin bienvenida).
 */

/** Estado guardado de la bienvenida y de qué ha pedido cada gatito. */
export interface WelcomeState {
  /** 'pendiente': Marina aún no te ha recibido; 'hecha': ya lo hizo (o la saltaste con Esc). */
  stage: 'pendiente' | 'hecha';
  /** Gatitos que ya se han presentado (primer encuentro). */
  met: string[];
  /** Pasos que un gatito ya te ha pedido (su «!» se apaga). */
  asked: string[];
  /** Agradecimientos por decir, «npcId:paso» (al volver a hablar con quien lo pidió). */
  thanks: string[];
}

/** Estado de la bienvenida de una partida nueva. */
export function newWelcome(): WelcomeState {
  return { stage: 'pendiente', met: [], asked: [], thanks: [] };
}

/** Quien da la bienvenida (Marina, `npc1`). */
export const WELCOME_NPC = 'npc1';
/** Minutos de juego desde el arranque en que Marina te espera a tu lado. */
export const WELCOME_WINDOW_MIN = 12;
/** Distancia (m) a la que la bienvenida se abre sola. */
export const WELCOME_RANGE = 4.5;
/** Minutos desde el arranque en que Marina aún te da la bienvenida al hablarle (la mañana del día 1). */
export const WELCOME_DAY_MIN = 6 * 60;
/** Distancia (m) a la que Marina se queda esperándote al empezar. */
const WELCOME_WAIT_RANGE = 9;
/** Bocadillo de aviso sobre la cabeza de quien te pide algo. */
export const CALLOUT = '!';
/** Distancia (m) a la que un gatito te da las gracias en voz alta (si no, al hablarle). */
export const THANKS_RANGE = 14;
const MAX_THANKS = 4;

/** Quién pide cada paso: oficios por preferencia (si no hay ninguno, Marina o el primero a bordo). */
const STEP_GIVER: Readonly<Record<string, readonly NpcRole[]>> = {
  gancho: ['recolector', 'cocinero'],
  comer: ['cocinero'],
  cuaderno: ['libre', 'cocinero'],
  almacen: ['mecanico'],
  fabricar: ['mecanico'],
  pescar: ['pescador', 'cocinero'],
  cocinar: ['cocinero'],
  beber: ['cocinero'],
  dormir: ['cocinero'],
  construir: ['mecanico'],
  mejorar: ['mecanico'],
  plantar: ['jardinero', 'cocinero'],
  timon: ['pescador', 'mecanico'],
  reparar: ['mecanico'],
};

/**
 * Lo que pide cada gatito y cómo lo agradece. Cada petición es UNA frase corta: con el arranque de
 * su carácter (`ASK_LEAD`) quedan, como mucho, dos. Los agradecimientos, dos frases cortas a lo sumo.
 */
export const STEP_TALK: Readonly<Record<string, { ask: string; thanks: string }>> = {
  gancho: { ask: 'Lo primero: saca restos del mar con el gancho (1).', thanks: '¡Eso es! Todo lo que flota nos sirve.' },
  comer: { ask: 'Come algo, que el mar da hambre (F).', thanks: '¡Así me gusta, con la tripa llena!' },
  cuaderno: { ask: '¿Has leído la hoja de tu mochila (Tab)?', thanks: '¿La capitana Duarte? ¡Qué misterio!' },
  almacen: { ask: 'Lo que te sobre, ¡al almacén!', thanks: '¡Qué ordenadito! Así da gusto.' },
  fabricar: { ask: 'Sin caña no hay pescado: hazla en el banco.', thanks: '¡Qué caña tan buena! Vamos a estrenarla.' },
  pescar: { ask: 'Tráeme un pez: caña, borda y mucha paciencia.', thanks: '¡Menudo pez! Hoy hay festín, gracias a ti.' },
  cocinar: { ask: 'Ese pescado pide fogón y un poco de leña.', thanks: '¡Mmm! Ya huele a hogar.' },
  beber: { ask: 'Bebe un poco: el agua dulce está en la bodega.', thanks: 'Agüita fresca, ¿a que sí?' },
  dormir: { ask: 'Es tarde: tu cama te espera en el camarote.', thanks: '¿Has dormido bien? Yo ronqué un poquito.' },
  construir: { ask: 'El barco se nos queda pequeño: ¡a construir (B)!', thanks: '¡Eso es! Poco a poco, seremos ciudad.' },
  mejorar: { ask: 'Todo se puede mejorar: B y luego U.', thanks: '¡Ha quedado de lujo! Qué manos tienes.' },
  plantar: { ask: 'Planta semillas en el bancal y tendremos huerto.', thanks: '¡A crecer, plantitas!' },
  timon: { ask: 'Sube al puente y marca el rumbo en el timón.', thanks: '¡Buen rumbo, timonel!' },
  reparar: { ask: 'Algo cruje por ahí: repáralo con el martillo (R).', thanks: '¡Como nuevo! Ni se nota el arreglo.' },
};

/** Cómo arranca cada carácter al pedirte algo (su muletilla). */
const ASK_LEAD: Readonly<Record<string, string>> = {
  grunon: 'Oye, tú. ',
  miedoso: 'Pe-perdona… ',
  hablador: '¡Ah, por cierto! ',
  dormilon: '*Bostezo* ',
  gloton: '¡Ñam! ',
  madrugador: '¡Buenas! ',
  trabajador: 'Escucha: ',
  valiente: '¡Ánimo, grumete! ',
  optimista: '¡Grumete! ',
};

/** Agradecimientos de los gruñones (refunfuñan, pero se les nota el cariño). */
const GRUMPY_THANKS = ['Hmm. No está mal… para empezar.', 'Ya era hora. Pero bien hecho, ¿eh?', 'Vaya, vaya. Si hasta lo has hecho bien.'];

function hashOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return Math.abs(h);
}

function aboard(n: NpcState): boolean {
  return n.awayUntil === null && n.activity !== 'away';
}

/** Gatito que da la bienvenida (Marina), si sigue a bordo. */
export function welcomeGiver(sim: Simulation): NpcState | null {
  const n = sim.state.npcs.find((x) => x.id === WELCOME_NPC) ?? sim.state.npcs[0];
  return n && aboard(n) ? n : null;
}

/** Gatito que pide un paso del tutorial (por oficio; si no, Marina o el primero a bordo). */
export function stepGiver(sim: Simulation, stepId: string): NpcState | null {
  const roles = STEP_GIVER[stepId];
  if (!roles) return null;
  const crew = sim.state.npcs.filter(aboard);
  for (const r of roles) {
    const n = crew.find((x) => x.role === r);
    if (n) return n;
  }
  return crew.find((x) => x.id === WELCOME_NPC) ?? crew[0] ?? null;
}

/** Frase con la que un gatito te pide un paso (con el arranque de su carácter). */
export function askLine(npc: Pick<NpcState, 'trait'>, stepId: string): string {
  const t = STEP_TALK[stepId];
  return t ? `${ASK_LEAD[npc.trait] ?? ''}${t.ask}` : '';
}

/** Frase con la que un gatito agradece un paso cumplido. */
export function thanksLine(npc: Pick<NpcState, 'id' | 'trait'>, stepId: string): string {
  if (npc.trait === 'grunon') return GRUMPY_THANKS[hashOf(`${npc.id}:${stepId}`) % GRUMPY_THANKS.length]!;
  return STEP_TALK[stepId]?.thanks ?? '¡Gracias, grumete!';
}

/** Distancia horizontal al jugador si está en la misma cubierta (si no, Infinity). */
function playerDist(sim: Simulation, npc: NpcState): number {
  const p = sim.state.player.pos;
  if (Math.abs(p.y - npc.pos.y) > 1.6) return Infinity;
  return Math.hypot(p.x - npc.pos.x, p.z - npc.pos.z);
}

/** ¿Sigue abierto el rato del arranque en que Marina te espera? (día 1, primeros minutos). */
export function welcomeWindowOpen(sim: Simulation): boolean {
  const t0 = START_HOUR * 60;
  return sim.state.time >= t0 && sim.state.time < t0 + WELCOME_WINDOW_MIN;
}

/**
 * Quién lleva el «!» ahora mismo y por qué: la bienvenida pendiente (Marina) o el paso del tutorial
 * a la vista que aún no te ha pedido nadie. null si no hay (tutorial descartado, de noche dormido…).
 */
export function tutorialCallout(sim: Simulation): { npcId: string; step: string } | null {
  const st = sim.state;
  const w = st.welcome;
  if (!w || !st.player.alive || st.player.sleeping) return null;
  if (w.stage === 'pendiente' && st.time < START_HOUR * 60 + WELCOME_DAY_MIN) {
    const g = welcomeGiver(sim);
    return g && g.activity !== 'sleeping' ? { npcId: g.id, step: 'bienvenida' } : null;
  }
  if (st.tutorial.dismissed) return null;
  const step = pickStep(sim);
  if (!step || w.asked.includes(step.id) || !STEP_TALK[step.id]) return null;
  const g = stepGiver(sim, step.id);
  return g && g.activity !== 'sleeping' ? { npcId: g.id, step: step.id } : null;
}

/**
 * Gatito que te está esperando para darte la bienvenida, a tu lado y ahora: la interfaz abre la
 * charla sola (si no te has movido). null si no toca (ya hecha, pasó el rato, lejos, dormido…).
 */
export function welcomeCall(sim: Simulation): string | null {
  const st = sim.state;
  const w = st.welcome;
  if (!w || w.stage !== 'pendiente' || !st.player.alive || st.player.sleeping || !welcomeWindowOpen(sim)) return null;
  const g = welcomeGiver(sim);
  // Ya llegó a tu lado (no mientras se acerca andando).
  if (!g || g.activity === 'sleeping' || g.activity === 'walking' || playerDist(sim, g) > WELCOME_RANGE) return null;
  return g.id;
}

/** Bienvenida de Marina: se presenta, te recibe y te encarga lo primero (tres frases cortas). */
export function welcomeLines(sim: Simulation, npc: NpcState): string[] {
  const role = npcRoleName(npc, npc.role).toLowerCase();
  const who = npc.role === 'libre' ? `¡Grumete! Soy ${npc.name}.` : `¡Grumete! Soy ${npc.name}, ${isFemaleNpc(npc) ? 'la' : 'el'} ${role}.`;
  const first = sim.state.tutorial.done.includes('gancho') ? '¡Y ya sacas restos del mar! Así me gusta.' : STEP_TALK['gancho']!.ask;
  return [who, 'Este barco es tu casa. ¡Y la nuestra!', first];
}

/** Lo que dice un gatito al abrir la charla (`startTalk`). */
export interface TalkOpening {
  lines: string[];
  /** Es la bienvenida de Marina. */
  welcome: boolean;
  /** Primer encuentro: se acaba de presentar. */
  firstMeet?: boolean;
  /** Te da las gracias por un paso cumplido. */
  thanked?: boolean;
}

/**
 * Abre una charla con un gatito: devuelve lo que dice antes que nada y apunta lo que ya ha pasado
 * (se llama una vez por conversación). Por orden: la bienvenida (Marina, una sola vez), su
 * presentación la primera vez que habláis, las gracias que te debía y lo que te pide (su «!»).
 * `welcome` indica que es la bienvenida (la interfaz solo ofrece «¡A la orden!»).
 */
export function startTalk(sim: Simulation, npcId: string): TalkOpening {
  const st = sim.state;
  const npc = st.npcs.find((n) => n.id === npcId);
  const w = st.welcome;
  if (!npc || !w || !aboard(npc) || npc.activity === 'sleeping') return { lines: [], welcome: false };
  const lines: string[] = [];
  let welcome = false;
  let firstMeet = false;
  let thanked = false;
  if (w.stage === 'pendiente' && welcomeGiver(sim)?.id === npc.id && st.time < START_HOUR * 60 + WELCOME_DAY_MIN) {
    lines.push(...welcomeLines(sim, npc));
    w.stage = 'hecha';
    // Marina te acaba de encargar el gancho: la guía pasa a «Rescatar restos», no a «Moverse».
    skipMoveStep(sim);
    if (!w.met.includes(npc.id)) w.met.push(npc.id);
    if (!w.asked.includes('gancho')) w.asked.push('gancho');
    welcome = true;
  } else {
    // Pasada la mañana del primer día, Marina ya no da la bienvenida: se presenta como los demás.
    if (w.stage === 'pendiente' && welcomeGiver(sim)?.id === npc.id) w.stage = 'hecha';
    if (!w.met.includes(npc.id)) {
      lines.push(...npcIntroLines(npc));
      w.met.push(npc.id);
      firstMeet = true;
    }
    const k = w.thanks.findIndex((x) => x.startsWith(`${npc.id}:`));
    if (k >= 0) {
      const step = w.thanks[k]!.slice(npc.id.length + 1);
      w.thanks.splice(k, 1);
      lines.push(thanksLine(npc, step));
      thanked = true;
    }
    const call = tutorialCallout(sim);
    if (call && call.npcId === npc.id && call.step !== 'bienvenida') {
      lines.push(askLine(npc, call.step));
      w.asked.push(call.step);
    }
  }
  if (npc.say?.text === CALLOUT) npc.say = null;
  return { lines, welcome, firstMeet, thanked };
}

/**
 * Al cumplir un paso: quien lo pide (o lo pediría) te debe las gracias. Las dice en voz alta en
 * cuanto pasas cerca (`deliverThanks`, que llama la interfaz) o al hablarle (`startTalk`). La
 * simulación sola no habla: así las pruebas sin interfaz no cambian de comportamiento.
 */
function thankFor(sim: Simulation, stepId: string): void {
  const w = sim.state.welcome;
  if (!w || !STEP_TALK[stepId]) return;
  const g = stepGiver(sim, stepId);
  if (!g) return;
  if (!w.asked.includes(stepId)) w.asked.push(stepId);
  const key = `${g.id}:${stepId}`;
  if (!w.thanks.includes(key)) w.thanks.push(key);
  if (w.thanks.length > MAX_THANKS) w.thanks.splice(0, w.thanks.length - MAX_THANKS);
}

/**
 * Gracias en voz alta: el primer gatito que te las debe y está cerca (despierto, sin decir otra
 * cosa) las dice en su bocadillo. Devuelve su id (o null). Lo llama la interfaz cada poco.
 */
export function deliverThanks(sim: Simulation): string | null {
  const st = sim.state;
  const w = st.welcome;
  if (!w || !w.thanks.length || !st.player.alive || st.player.sleeping) return null;
  for (let i = 0; i < w.thanks.length; i++) {
    const key = w.thanks[i]!;
    const c = key.indexOf(':');
    const npc = st.npcs.find((n) => n.id === key.slice(0, c));
    if (!npc || !aboard(npc) || npc.activity === 'sleeping' || playerDist(sim, npc) > THANKS_RANGE) continue;
    if (npc.say && npc.say.until > st.time && npc.say.text !== CALLOUT) continue;
    w.thanks.splice(i, 1);
    npc.say = { text: thanksLine(npc, key.slice(c + 1)), until: st.time + 4 };
    return npc.id;
  }
  return null;
}

/** Partidas en las que Marina ya espera junto al jugador (lo pide la interfaz al empezar). */
const staged = new WeakSet<Simulation>();

/**
 * ¿Ha empezado esta partida desde el menú con la bienvenida de Marina (`beginWelcome`)? Entonces ya
 * flotan junto al barco los restos del primer encargo (debris.ts, `hookLessonOpen`).
 */
export function welcomeStaged(sim: Simulation): boolean {
  return staged.has(sim);
}

/**
 * «¡A la orden!» al cerrar la bienvenida: quien te recibió te despide con una frase corta en su
 * bocadillo y vuelve a lo suyo (suelta la espera). Sin azar: no toca `sim.rng`.
 */
export function welcomeSendOff(sim: Simulation, npcId: string): void {
  const npc = sim.state.npcs.find((n) => n.id === npcId);
  if (!npc || npc.activity === 'sleeping' || sim.state.welcome?.stage !== 'hecha') return;
  const line = sim.state.tutorial.done.includes('gancho') ? '¡Sigue así, grumete!' : '¡Al agua, grumete! ¡Suerte!';
  npc.say = { text: line, until: sim.state.time + 3 };
  holdNpc(sim, npcId, 0);
}

/**
 * Al empezar partida desde el menú (lo pide la interfaz): Marina se acerca andando hasta quedar a un
 * par de pasos delante del jugador, algo a su derecha, y le espera mirándole hasta que le recibe o
 * pasa el rato. Solo con la bienvenida pendiente en los primeros minutos del día 1. true si la trae.
 */
export function beginWelcome(sim: Simulation): boolean {
  const st = sim.state;
  const w = st.welcome;
  if (!w || w.stage !== 'pendiente' || staged.has(sim) || !welcomeWindowOpen(sim)) return false;
  const g = welcomeGiver(sim);
  const p = st.player;
  if (!g || g.activity === 'sleeping' || !p.alive || p.sleeping) return false;
  const fx = -Math.sin(p.yaw);
  const fz = -Math.cos(p.yaw);
  // Sale de algo más lejos (6 m delante) y se acerca andando hasta quedar a unos 3 m, un poco a la
  // derecha del jugador: así se la ve llegar al abrirse el plano (en tercera persona la cámara va
  // sobre el hombro derecho y tu gatito tapa lo que tiene justo delante y a su izquierda).
  const spot = (ahead: number, left: number): { x: number; y: number; z: number } => ({ x: p.pos.x + fx * ahead + fz * left, y: p.pos.y, z: p.pos.z + fz * ahead - fx * left });
  if (!stageNpcAt(sim, g, spot(6, -1.9), spot(3, -1.15))) return false;
  staged.add(sim);
  return true;
}

/**
 * Cada paso de simulación: Marina te espera a tu lado al empezar (si la interfaz la trajo) y el «!»
 * va sobre la cabeza de quien te pide algo (bocadillo que se renueva; se apaga en cuanto deja de
 * tocar; los saludos y comentarios de los gatitos pasan por encima de él).
 */
function tickWelcome(sim: Simulation): void {
  const st = sim.state;
  const w = st.welcome;
  if (!w) return;
  const now = st.time;
  const call = tutorialCallout(sim);
  if (w.stage === 'pendiente' && call && staged.has(sim) && welcomeWindowOpen(sim)) {
    // Ya a tu lado (no mientras se acerca andando), te espera mirándote.
    const g = st.npcs.find((n) => n.id === call.npcId);
    if (g && g.activity !== 'walking' && playerDist(sim, g) <= WELCOME_WAIT_RANGE) holdNpc(sim, g.id, 1);
  }
  for (const n of st.npcs) {
    if (call?.npcId === n.id && aboard(n) && n.activity !== 'sleeping') {
      if (!n.say || n.say.text === CALLOUT || n.say.until <= now) n.say = { text: CALLOUT, until: now + 2 };
    } else if (n.say?.text === CALLOUT) n.say = null;
  }
}

/** Valida el estado de la bienvenida guardado (null si no vale). */
export function sanitizeWelcome(raw: unknown, npcIds: readonly string[]): WelcomeState | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o['stage'] !== 'pendiente' && o['stage'] !== 'hecha') return null;
  const strs = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
  const ids = new Set(npcIds);
  const steps = new Set(STEPS.map((s) => s.id));
  return {
    stage: o['stage'],
    met: strs(o['met']).filter((id) => ids.has(id)),
    asked: strs(o['asked']).filter((id) => steps.has(id)),
    thanks: strs(o['thanks'])
      .filter((k) => {
        const i = k.indexOf(':');
        return i > 0 && ids.has(k.slice(0, i)) && !!STEP_TALK[k.slice(i + 1)];
      })
      .slice(-MAX_THANKS),
  };
}

/** Bienvenida de una partida anterior a la ola 2: ya hecha y con toda la tripulación presentada. */
export function legacyWelcome(npcIds: readonly string[]): WelcomeState {
  return { stage: 'hecha', met: [...npcIds], asked: [], thanks: [] };
}
