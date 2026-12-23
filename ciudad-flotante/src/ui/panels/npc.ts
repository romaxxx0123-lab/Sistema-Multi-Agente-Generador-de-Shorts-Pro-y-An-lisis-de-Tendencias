/**
 * Panel de HABITANTE como conversación de RPG cartoon: placa con nombre y oficio, carita de ánimo y
 * corazones de aprecio, caja de diálogo con el texto letra a letra (clic/Espacio lo completa) y
 * blips de voz con el tono de cada gatito, encargo como nota clavada y opciones como botones
 * grandes numerados (1–9, flechas/WASD e Intro): cuidados (mediar, curar, vendar), Charlar, Dar
 * objeto, Entregar y «Sobre <nombre>». «Sobre…» es un carné de tripulante con polaroid y sellos:
 * necesidades, por qué se siente así, relaciones y puesto de trabajo (Esc vuelve a la charla).
 * «Charlar» abre 2–3 temas según el momento (¿Qué necesitas?, algo del mundo, su oficio o su ánimo).
 * La primera vez que hablas con un gatito se presenta (cinta «¡Nuevo amigo!»), y al empezar partida
 * Marina sale a tu encuentro y te recibe con la cinta «¡A bordo!» (`welcomeTick`).
 */
import { ITEMS } from '../../data/items';
import { ROLES, TRAITS } from '../../data/names';
import { hash01 } from '../../render/ship/geo';
import { lookFromAppearance } from '../../render/ship/character';
import { furFor } from '../../render/ship/characterModel';
import { FRIEND_AT, npcAdj, npcMoodFactors, npcRoleName, npcTraitName, RIVAL_AT } from '../../sim/npc';
import { QUEST_ACTION_GLYPH, questFavor, type QuestView } from '../../sim/quests';
import { CALLOUT, type TalkOpening } from '../../sim/tutorial';
import type { NpcRole, NpcState } from '../../sim/types';
import type { UiEnv } from '../env';
import { duration, itemName, signed } from '../fmt';
import { shade } from '../icons';
import { listPitch, tabPitch } from '../pitch';
import { cx, h, type VNode } from '../vdom';
import { empty, gl, grid, icon } from '../widgets';
import type { PanelView } from './index';

/** Misma semilla que usa NpcView para el aspecto (pelo, gorro). */
function seedOf(id: string): number {
  let hh = 0;
  for (let i = 0; i < id.length; i++) hh = (hh * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(hh % 1000) + hash01(hh) * 0.001;
}

/**
 * Retrato cartoon del habitante: un gatito redondo con los colores reales del personaje (su tipo de
 * pelaje, `furFor`, el mismo que pinta el modelo 3D: atigrado, carey, siamés…; ropa y gorro), ojos
 * grandes del color de su tipo con brillos, hocico, bigotes y una expresión según su ánimo
 * (contento, serio o triste; ojos cerrados si duerme; mofletes verdes si está enfermo, tirita si
 * está herido). Las orejas salen por encima del gorro de lana; la gorra de marinero va entre ellas.
 */
export function portrait(npc: NpcState): string {
  const seed = seedOf(npc.id);
  const look = lookFromAppearance(npc.appearance, seed);
  const cat = furFor(look);
  const tint = (c: string): string => (npc.sick ? shade(c, 0.92) : c);
  const fur = tint(cat.base);
  const mood = npc.needs.mood;
  const sleeping = npc.activity === 'sleeping';
  const iris = cat.eyes;
  const O = '#1b2233';
  const S = `stroke="${O}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"`;
  // Hocico y pechera: blancos si su tipo los tiene; el siamés lleva la cara oscura (máscara).
  const points = cat.points ? tint(cat.points) : null;
  const muzzle = cat.muzzle ?? (points ? null : shade(fur, 1.12));
  const cream = cat.muzzle ?? shade(fur, 1.12);
  // Manoplas y patitas: calcetines blancos o puntas oscuras si su tipo los tiene.
  const paws = cat.socks ?? points ?? fur;
  const body = look.coat ?? look.shirt;
  const ear = (sx: number): string => {
    // Oreja izquierda (sx = -1) o derecha (sx = 1), con su interior rosa.
    const x = (v: number): number => 50 + sx * v;
    const earFur = points ?? (cat.patches && sx > 0 ? tint(cat.patches[1]) : fur);
    return (
      `<path d="M${x(13)} 37 L${x(25)} 11 Q${x(27)} 8 ${x(29)} 12 L${x(32)} 40 Z" fill="${earFur}" ${S}/>` +
      `<path d="M${x(17)} 33 L${x(25)} 17 L${x(27)} 33 Z" fill="#ffb3c4"/>`
    );
  };
  const ears = ear(-1) + ear(1);
  const eye = (cx: number): string =>
    sleeping
      ? `<path d="M${cx - 6} 46 Q${cx} 51 ${cx + 6} 46" fill="none" stroke="${O}" stroke-width="2.8" stroke-linecap="round"/>`
      : `<ellipse cx="${cx}" cy="46" rx="6.6" ry="7.6" fill="${iris}" ${S}/>` +
        `<ellipse cx="${cx}" cy="46.6" rx="3.6" ry="5.6" fill="${O}"/>` +
        `<circle cx="${cx - 2.2}" cy="43.2" r="2.2" fill="#fff"/><circle cx="${cx + 2}" cy="49" r="1.1" fill="#fff"/>`;
  const mouth =
    mood >= 60
      ? `<path d="M44.5 59 Q47 63.5 50 59.5 Q53 63.5 55.5 59" fill="none" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>` +
        `<path d="M47.6 61.4 Q50 66 52.4 61.4 Z" fill="#ff7b8c" stroke="${O}" stroke-width="1.4" stroke-linejoin="round"/>`
      : mood >= 35
        ? `<path d="M45 60 Q47.5 62 50 60 Q52.5 62 55 60" fill="none" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>`
        : `<path d="M45 62.5 Q50 58 55 62.5" fill="none" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>`;
  const cheeks = npc.sick ? '#9dcf7a' : '#ff9fb1';
  const whiskers =
    `<g stroke="${O}" stroke-width="1.5" stroke-linecap="round" opacity="0.85" fill="none">` +
    `<path d="M33 56 L17 53 M33 59 L16 60 M34 62 L19 66 M67 56 L83 53 M67 59 L84 60 M66 62 L81 66"/></g>`;
  // Dibujo del pelaje en la cara: rayas de atigrado en la frente, manchas de carey o máscara de siamés.
  let coat = '';
  if (cat.stripes)
    coat =
      `<g stroke="${tint(cat.stripes)}" stroke-width="3.2" stroke-linecap="round" fill="none">` +
      `<path d="M50 26.5 V33 M43.5 28 L45.5 33.5 M56.5 28 L54.5 33.5 M28.5 49 L34 50 M29 54 L34 54 M71.5 49 L66 50 M71 54 L66 54"/></g>`;
  else if (cat.patches)
    coat = `<ellipse cx="38" cy="35" rx="9" ry="7" fill="${tint(cat.patches[0])}"/><ellipse cx="62" cy="31" rx="8" ry="6" fill="${tint(cat.patches[1])}"/>`;
  else if (points) coat = `<ellipse cx="50" cy="52" rx="18" ry="15" fill="${points}" opacity="0.9"/>`;
  let hat = '';
  if (look.hat === 'beanie')
    hat =
      `<path d="M27 37 C27 14 73 14 73 37 Z" fill="${look.hatColor}" ${S}/>` +
      `<rect x="25.5" y="33" width="49" height="8" rx="4" fill="${shade(look.hatColor, 0.8)}" ${S}/>` +
      `<circle cx="50" cy="16" r="5" fill="${shade(look.hatColor, 1.25)}" ${S}/>`;
  else if (look.hat === 'cap')
    hat =
      `<path d="M37 27 C37 15 63 15 63 27 Z" fill="${look.hatColor}" ${S}/>` +
      `<rect x="35.5" y="25" width="29" height="5.5" rx="2.5" fill="#264653" ${S}/>` +
      `<path d="M37 30 Q50 36 63 30" fill="none" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>`;
  const bandage = npc.injured
    ? `<g transform="rotate(-18 62 34)"><rect x="54" y="30" width="17" height="8" rx="3" fill="#f6e3c4" ${S}/>` +
      `<path d="M60 34 h5 M62.5 31.5 v5" stroke="#e5604d" stroke-width="1.8" stroke-linecap="round"/></g>`
    : '';
  const sweat = npc.sick ? `<path d="M74 30 Q71 36 74 38 Q77 36 74 30 Z" fill="#8fd3ff" ${S}/>` : '';
  return (
    `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
    `<defs><linearGradient id="pbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd6f5"/><stop offset="1" stop-color="#3b8fc0"/></linearGradient></defs>` +
    `<rect width="100" height="100" rx="14" fill="url(#pbg)"/>` +
    `<circle cx="18" cy="20" r="9" fill="#fff" opacity="0.35"/><circle cx="84" cy="28" r="6" fill="#fff" opacity="0.3"/>` +
    `<path d="M0 84 C20 79 30 88 50 84 C70 79 80 88 100 84 L100 100 L0 100 Z" fill="#1d5c84" opacity="0.55"/>` +
    // Cuerpo CHIBI de cuerpo entero (como el gatito 3D): colita, cuerpecito de pera más estrecho
    // que la cabezota, pantalón, patitas y manoplas; la pechera de pelo claro bajo la barbilla.
    `<path d="M63 90 Q78 92 76 77" fill="none" stroke="${O}" stroke-width="8.6" stroke-linecap="round"/>` +
    `<path d="M63 90 Q78 92 76 77" fill="none" stroke="${points ?? fur}" stroke-width="4.4" stroke-linecap="round"/>` +
    `<ellipse cx="42" cy="95.5" rx="6.4" ry="3.8" fill="${paws}" ${S}/><ellipse cx="58" cy="95.5" rx="6.4" ry="3.8" fill="${paws}" ${S}/>` +
    `<path d="M38 71 C31 77 30 88 34 93 L66 93 C70 88 69 77 62 71 Z" fill="${body}" ${S}/>` +
    `<path d="M33.5 86 L66.5 86 C67 90 66 93 64 94 L36 94 C34 93 33 90 33.5 86 Z" fill="${look.pants}" ${S}/>` +
    `<path d="M44 71 L50 80 L56 71 Z" fill="${cream}" ${S}/>` +
    `<circle cx="32" cy="83" r="5.4" fill="${paws}" ${S}/><circle cx="68" cy="83" r="5.4" fill="${paws}" ${S}/>` +
    (look.hat === 'beanie' ? '' : ears) +
    // Cabezota redonda con mofletes de pelo a los lados.
    `<path d="M26 50 C24 30 36 21 50 21 C64 21 76 30 74 50 L78 55 L73 57 C70 68 60 73 50 73 C40 73 30 68 27 57 L22 55 Z" fill="${fur}" ${S}/>` +
    (look.hat === 'none' || !cat.stripes ? coat : '') +
    (muzzle ? `<ellipse cx="44.5" cy="58" rx="7.5" ry="6" fill="${muzzle}"/><ellipse cx="55.5" cy="58" rx="7.5" ry="6" fill="${muzzle}"/>` : '') +
    `<ellipse cx="33" cy="55" rx="4.6" ry="2.8" fill="${cheeks}" opacity="0.75"/><ellipse cx="67" cy="55" rx="4.6" ry="2.8" fill="${cheeks}" opacity="0.75"/>` +
    eye(40) +
    eye(60) +
    `<path d="M46.5 53.2 Q50 52 53.5 53.2 L50 57 Z" fill="#ff7b9c" stroke="${O}" stroke-width="1.8" stroke-linejoin="round"/>` +
    mouth +
    whiskers +
    hat +
    (look.hat === 'beanie' ? ears : '') +
    bandage +
    sweat +
    `</svg>`
  );
}


const NEEDS = [
  { k: 'hunger', label: 'Hambre', glyph: 'hunger' },
  { k: 'thirst', label: 'Sed', glyph: 'thirst' },
  { k: 'energy', label: 'Energía', glyph: 'energy' },
  { k: 'health', label: 'Salud', glyph: 'health' },
] as const;

/* ================================================================== */
/* Conversación de RPG cartoon                                         */
/* ================================================================== */

/** Milisegundos por letra del texto que aparece letra a letra (rápido). */
export const CHAR_MS = 22;
/** Cada cuántas letras suena un «blip» de voz. */
const BLIP_EVERY = 3;

/** Reloj de la interfaz (inyectable en las pruebas). */
let clock: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/** Cambia el reloj del diálogo (pruebas). Sin argumento vuelve al real. */
export function setDialogClock(fn?: () => number): void {
  clock = fn ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
}

/** Estado de la conversación abierta (vive mientras viva el estado del panel). */
export interface DialogState {
  npcId: string;
  /** Línea que se está diciendo (índice en `lines`). */
  line: number;
  /** Texto de la línea en pantalla (si cambia, vuelve a escribirse). */
  text: string;
  /** Momento en que empezó a escribirse (ms del reloj). */
  start: number;
  /** El jugador la completó con un clic o Espacio. */
  skip: boolean;
  /** Opción bajo el cursor de selección. */
  cursor: number;
  /** Ficha: elemento bajo el cursor (clave de `fichaKeys`). */
  fsel: string | null;
  /** Fin de la última frase (`npc.say`) ya mostrada: una nueva pasa a la caja de diálogo. */
  sayUntil: number;
  /** Texto de esa frase (una respuesta nueva puede acabar en el mismo minuto que la anterior). */
  sayText: string | null;
  /** Frase dicha en respuesta (charlar, dar, entregar…), si la hay. */
  reply: string | null;
  /** Lo que dice al abrir la conversación (fijo: los cambios de la partida no reinician la caja). */
  lines: string[];
  /** El jugador acaba de elegir algo: la próxima frase del habitante es la respuesta. */
  expect: boolean;
  /** Letras ya «habladas» (para los blips). */
  spoken: number;
  /** Es la bienvenida de Marina: solo se ofrece «¡A la orden!» (Esc también la cierra). */
  welcome: boolean;
  /** «Charlar» abierto: las opciones son los temas de conversación (Esc vuelve). */
  topics: boolean;
  /** Temas ya preguntados en esta charla (se ven más apagados). */
  seen: string[];
  /** Primera vez que habláis: se presenta (cinta «¡Nuevo amigo!»). */
  firstMeet: boolean;
  /** Abre dándote las gracias por un paso del tutorial (cinta «¡Bien hecho!»). */
  thanked: boolean;
}

const STATES = new WeakMap<object, DialogState>();

/** Estado de la conversación del panel (se crea al abrirlo; otro panel empieza de cero). */
export function dialogState(env: UiEnv, npc: NpcState): DialogState {
  let st = STATES.get(env.ps);
  if (!st || st.npcId !== npc.id) {
    st = { npcId: npc.id, line: 0, text: '', start: clock(), skip: false, cursor: 0, fsel: null, sayUntil: npc.say?.until ?? -1, sayText: npc.say?.text ?? null, reply: null, lines: [], expect: false, spoken: 0, welcome: false, topics: false, seen: [], firstMeet: false, thanked: false };
    STATES.set(env.ps, st);
  }
  return st;
}

/** Tono de voz propio de cada habitante (0,8..1,3), estable por su id. */
export function voicePitch(id: string): number {
  let hh = 7;
  for (let i = 0; i < id.length; i++) hh = (hh * 33 + id.charCodeAt(i)) | 0;
  return 0.8 + (Math.abs(hh) % 1000) / 2000;
}

/** ¿Ha terminado de escribirse la línea? */
export function lineDone(st: DialogState, now = clock()): boolean {
  return st.skip || now - st.start >= [...st.text].length * CHAR_MS;
}

/** Letras visibles ahora mismo de la línea. */
export function visibleChars(st: DialogState, now = clock()): number {
  const n = [...st.text].length;
  if (st.skip) return n;
  return Math.max(0, Math.min(n, Math.floor((now - st.start) / CHAR_MS)));
}

/** Pone una línea nueva en la caja (vuelve a escribirse letra a letra). */
function setLine(st: DialogState, text: string): void {
  if (st.text === text) return;
  st.text = text;
  st.start = clock();
  st.skip = false;
  st.spoken = 0;
}

/** Lo que dice el habitante: lo que pide (encargo) y sus frases, sin repetir lo que hace. */
export function dialogLines(env: UiEnv, npc: NpcState): string[] {
  const sim = env.ctx.sim;
  const talk = sim.talkTo(npc.id);
  if (!talk) return [];
  let asks: string | null = null;
  try {
    asks = sim.quests().find((x) => x.npcId === npc.id && !x.ready)?.say ?? null;
  } catch {
    asks = null;
  }
  const said = talk.lines.filter((l) => !/^Ahora mismo\b/i.test(l));
  const out = [...(asks ? [asks] : []), ...said];
  return out.length ? out.slice(0, 4) : ['…'];
}

/** Opción de la conversación (botón grande numerado). */
export interface DialogOption {
  id: string;
  label: string;
  glyph: string;
  enabled: boolean;
  tone?: 'primary' | 'good' | 'warn';
  cls?: string;
  title?: string;
  run: () => void;
}

/** Sonido de interfaz por el bus. */
export function uiSfx(env: UiEnv, name: string, pitch?: number): void {
  const bus = env.ctx.bus as unknown as { emit?: (t: string, e: unknown) => void } | undefined;
  bus?.emit?.('sfx', pitch === undefined ? { name } : { name, pitch });
}

let lastHover = 0;
/** Sonido de hover (como mucho uno cada 70 ms). */
export function hoverSfx(env: UiEnv, index = 0): void {
  const now = clock();
  if (now - lastHover < 70) return;
  lastHover = now;
  uiSfx(env, 'ui_hover', listPitch(index));
}

/** Opciones de la conversación, en orden: cuidados, Charlar, Dar objeto, Entregar y Ficha. */
export function dialogOptions(env: UiEnv, npc: NpcState): DialogOption[] {
  const sim = env.ctx.sim;
  const talk = sim.talkTo(npc.id);
  const away = npc.awayUntil !== null;
  const out: DialogOption[] = [];
  const st = STATES.get(env.ps);
  const before = (): void => {
    // La respuesta del habitante (su próxima frase, npc.say) pasa a la caja de diálogo.
    if (st) st.expect = true;
  };
  const after = (): void => {
    env.refresh();
  };
  // Bienvenida de Marina: una sola respuesta (Esc o E también la cierran).
  if (st?.welcome && talk && !away) {
    const aye = (): void => {
      try {
        env.ctx.sim.welcomeSendOff(npc.id);
      } catch {
        /* simulación sin bienvenida */
      }
      env.close();
    };
    return [{ id: 'orden', label: '¡A la orden!', glyph: 'check', enabled: true, tone: 'primary', cls: 'dlg-aye', run: aye }];
  }
  // «Charlar»: temas de conversación según el contexto y «Volver».
  if (st?.topics && talk && !away) {
    let topics: { id: string; label: string; glyph: string }[] = [];
    try {
      topics = sim.npcTopics(npc.id);
    } catch {
      topics = [];
    }
    for (const t of topics) {
      out.push({
        id: t.id,
        label: t.label,
        glyph: t.glyph,
        enabled: true,
        cls: cx('dlg-topic', st.seen.includes(t.id) && 'seen'),
        run: () => {
          before();
          if (!st.seen.includes(t.id)) st.seen.push(t.id);
          env.act(sim.npcOption(npc.id, t.id), 'good');
          after();
        },
      });
    }
    out.push({ id: 'volver', label: 'Volver', glyph: 'back', enabled: true, cls: 'dlg-topic-back', run: () => closeTopics(env, st) });
    return out;
  }
  if (talk && !away) {
    const care: Record<string, { label: string; glyph: string }> = {
      mediar: { label: 'Mediar', glyph: 'chat' },
      curar: { label: 'Curar', glyph: 'medical' },
      vendar: { label: 'Vendar', glyph: 'health' },
    };
    for (const o of talk.options) {
      const c = care[o.id];
      if (!c) continue;
      out.push({ id: o.id, label: c.label, glyph: c.glyph, enabled: o.enabled, tone: o.enabled ? 'good' : undefined, title: o.label, run: () => (before(), env.act(sim.npcOption(npc.id, o.id), 'good'), after()) });
    }
    const chat = talk.options.find((o) => o.id === 'charlar');
    if (chat)
      out.push({
        id: 'charlar',
        label: 'Charlar',
        glyph: 'chat',
        enabled: chat.enabled,
        title: chat.enabled ? '' : 'Está durmiendo',
        run: () => {
          // Abre los temas de conversación (sin gastar la charla todavía).
          if (!st) return;
          st.topics = true;
          st.cursor = 0;
          uiSfx(env, 'ui_tab', tabPitch(1));
          env.refresh();
        },
      });
    out.push({
      id: 'dar',
      label: 'Dar objeto',
      glyph: 'hand',
      enabled: true,
      cls: env.ps.giving ? 'active' : undefined,
      run: () => {
        env.ps.giving = !env.ps.giving;
        env.refresh();
      },
    });
    let q: QuestView | undefined;
    try {
      q = sim.quests().find((x) => x.npcId === npc.id);
    } catch {
      q = undefined;
    }
    if (q && !q.action) {
      const quest = q;
      out.push({
        id: 'entregar',
        label: 'Entregar',
        glyph: 'star',
        enabled: quest.ready,
        tone: quest.ready ? 'primary' : undefined,
        cls: 'q-deliver',
        title: quest.ready ? `Dar ${quest.label} a ${npc.name}` : `Te faltan ${quest.qty - quest.have}`,
        run: () => (before(), env.act(sim.deliverQuest(quest.id), 'good'), after()),
      });
    }
  }
  out.push({
    id: 'ficha',
    label: `Sobre ${npc.name}`,
    glyph: 'book',
    enabled: true,
    run: () => {
      env.ps.tab = 'ficha';
      env.ps.giving = false;
      uiSfx(env, 'ui_tab', tabPitch(1));
      env.refresh();
    },
  });
  return out;
}

/** Ejecuta una opción (con su sonido); las desactivadas suenan a error. */
function choose(env: UiEnv, o: DialogOption): void {
  if (!o.enabled) {
    uiSfx(env, 'ui_error');
    return;
  }
  if (o.id !== 'ficha' && o.id !== 'charlar' && o.id !== 'volver') uiSfx(env, 'ui_ok');
  o.run();
}

/** Cierra los temas de «Charlar» y vuelve a las opciones de siempre (cursor en «Charlar»). */
function closeTopics(env: UiEnv, st: DialogState | undefined): void {
  if (!st) return;
  st.topics = false;
  st.cursor = 0;
  uiSfx(env, 'ui_tab', tabPitch(-1));
  env.refresh();
}

/* ------------------------------------------------------------------ */
/* Teclado: 1–9, flechas/WASD, Intro/Espacio y Esc (de la ficha vuelve) */
/* ------------------------------------------------------------------ */

/** Conversación activa (la última pintada) para el teclado. */
interface KeyTarget {
  env: UiEnv;
  npcId: string;
  handle: (code: string) => boolean;
}
let keyTarget: KeyTarget | null = null;
const keyHandlers: { kind: string; get: () => KeyTarget | null }[] = [];
let keysBound = false;

/**
 * Registra el teclado propio de un panel (conversación y carta): un único oyente en fase de captura
 * que solo actúa con ese panel abierto y sin menús, y se queda la tecla si la usa.
 */
export function bindPanelKeys(kind: string, get: () => KeyTarget | null): void {
  if (!keyHandlers.some((k) => k.kind === kind)) keyHandlers.push({ kind, get });
  if (keysBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  keysBound = true;
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      for (const k of keyHandlers) {
        const target = k.get();
        if (!target) continue;
        const ui = (target.env.ctx as unknown as { ui?: { currentPanel?: { kind: string } | null; menuOpen?: boolean } }).ui;
        if (!ui || ui.menuOpen || ui.currentPanel?.kind !== k.kind) continue;
        if (e.repeat && !/^Arrow|^Key[WASD]$/.test(e.code)) continue;
        if (target.handle(e.code)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
      }
    },
    true,
  );
}

/** Mueve el cursor de una rejilla de `cols` columnas. */
export function moveCursor(cur: number, n: number, code: string, cols = 2): number {
  if (n <= 0) return 0;
  const step = code === 'ArrowLeft' || code === 'KeyA' ? -1 : code === 'ArrowRight' || code === 'KeyD' ? 1 : code === 'ArrowUp' || code === 'KeyW' ? -cols : code === 'ArrowDown' || code === 'KeyS' ? cols : 0;
  if (!step) return cur;
  const next = cur + step;
  if (next < 0) return Math.abs(step) === 1 ? n - 1 : cur;
  if (next >= n) return Math.abs(step) === 1 ? 0 : cur;
  return next;
}

/** Lo que se puede elegir en la Ficha, en orden: volver, puestos, relaciones y Adiós. */
export function fichaKeys(env: UiEnv, npc: NpcState): string[] {
  let rels: { id: string }[] = [];
  try {
    rels = env.ctx.sim.npcRelations(npc.id);
  } catch {
    rels = [];
  }
  const away = npc.awayUntil !== null;
  return ['back', ...(away ? [] : (Object.keys(ROLES) as NpcRole[]).map((r) => `role:${r}`)), ...rels.map((r) => `rel:${r.id}`), 'bye'];
}

/** Ejecuta un elemento de la Ficha (teclado o clic). */
function fichaRun(env: UiEnv, npc: NpcState, key: string): void {
  const sim = env.ctx.sim;
  if (key === 'back') {
    env.ps.tab = undefined;
    uiSfx(env, 'ui_tab', tabPitch(-1));
    env.refresh();
  } else if (key === 'bye') {
    env.close();
  } else if (key.startsWith('role:')) {
    const r = key.slice(5) as NpcRole;
    if (npc.role === r) {
      uiSfx(env, 'ui_error');
      return;
    }
    uiSfx(env, 'ui_ok');
    env.act(sim.setNpcRole(npc.id, r), 'good');
  } else if (key.startsWith('rel:')) {
    env.open({ kind: 'npc', npcId: key.slice(4) });
    env.ps.tab = 'ficha';
    uiSfx(env, 'ui_tab');
    env.refresh();
  }
}

/** Tecla en la conversación: devuelve true si la usa. */
export function dialogKey(env: UiEnv, npcId: string, code: string): boolean {
  const sim = env.ctx.sim;
  const npc = sim.state.npcs.find((n) => n.id === npcId);
  if (!npc) return false;
  if (env.ps.tab === 'ficha') {
    if (code === 'Escape' || code === 'Backspace' || code === 'KeyQ') {
      fichaRun(env, npc, 'back');
      return true;
    }
    // Flechas/WASD recorren volver, puestos, relaciones y Adiós; Intro/Espacio lo elige.
    const st = dialogState(env, npc);
    const keys = fichaKeys(env, npc);
    if (/^Arrow|^Key[WASD]$/.test(code)) {
      const i = st.fsel ? keys.indexOf(st.fsel) : -1;
      const back = code === 'ArrowLeft' || code === 'ArrowUp' || code === 'KeyA' || code === 'KeyW';
      st.fsel = keys[i < 0 ? (back ? keys.length - 1 : 0) : (i + (back ? keys.length - 1 : 1)) % keys.length] ?? null;
      uiSfx(env, 'ui_hover', listPitch(st.fsel ? keys.indexOf(st.fsel) : 0));
      env.refresh();
      return true;
    }
    if ((code === 'Enter' || code === 'NumpadEnter' || code === 'Space') && st.fsel && keys.includes(st.fsel)) {
      fichaRun(env, npc, st.fsel);
      return true;
    }
    return false;
  }
  // Esc da un paso atrás: con la mochila de «Dar objeto» abierta, solo la cierra.
  if ((code === 'Escape' || code === 'Backspace') && env.ps.giving) {
    env.ps.giving = false;
    uiSfx(env, 'ui_tab', tabPitch(-1));
    env.refresh();
    return true;
  }
  if (env.hover && /^Digit/.test(code)) return false;
  const st = dialogState(env, npc);
  // Con los temas de «Charlar» abiertos, Esc vuelve a las opciones de siempre.
  if ((code === 'Escape' || code === 'Backspace') && st.topics) {
    closeTopics(env, st);
    return true;
  }
  const opts = dialogOptions(env, npc);
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  if (digit) {
    const o = opts[Number(digit[1]) - 1];
    if (!o) return false;
    st.cursor = Number(digit[1]) - 1;
    choose(env, o);
    return true;
  }
  if (/^Arrow|^Key[WASD]$/.test(code)) {
    const next = moveCursor(st.cursor, opts.length, code);
    if (next !== st.cursor) {
      st.cursor = next;
      uiSfx(env, 'ui_hover', listPitch(next));
      env.refresh();
    }
    return true;
  }
  if (code === 'Space' || code === 'Enter' || code === 'NumpadEnter') {
    if (!lineDone(st)) {
      st.skip = true;
      env.refresh();
      return true;
    }
    const lines = st.lines.length ? st.lines : dialogLines(env, npc);
    if (!st.reply && st.line < lines.length - 1) {
      st.line++;
      env.refresh();
      return true;
    }
    const o = opts[Math.min(st.cursor, opts.length - 1)];
    if (o) choose(env, o);
    return true;
  }
  return false;
}

bindPanelKeys('npc', () => keyTarget);

/** Blips de voz mientras se escribe la línea (uno cada BLIP_EVERY letras). */
let blipTimer: ReturnType<typeof setInterval> | null = null;
function startBlips(env: UiEnv, st: DialogState): void {
  if (blipTimer !== null || typeof window === 'undefined' || typeof setInterval !== 'function') return;
  const pitch = voicePitch(st.npcId);
  blipTimer = setInterval(() => {
    const cur = STATES.get(env.ps);
    const ui = (env.ctx as unknown as { ui?: { currentPanel?: { kind: string } | null } }).ui;
    if (cur !== st || ui?.currentPanel?.kind !== 'npc' || env.ps.tab === 'ficha' || lineDone(st)) {
      if (blipTimer !== null) clearInterval(blipTimer);
      blipTimer = null;
      return;
    }
    const vis = visibleChars(st);
    if (vis - st.spoken >= BLIP_EVERY) {
      st.spoken = vis;
      // Cada blip con un pelín de variación: suena a maullido que habla.
      uiSfx(env, 'voz_gato', pitch * (0.94 + ((vis * 7) % 5) * 0.03));
    }
  }, 40);
}

/** Texto que aparece letra a letra (CSS con retraso por letra; con `key` estable por línea). */
function typedText(st: DialogState): VNode {
  const chars = [...st.text];
  return h(
    'p',
    { key: `ln-${st.start}`, class: cx('dlg-text', st.skip && 'instant') },
    chars.map((c, i) => h('span', { key: i, class: 'ch', style: `animation-delay:${i * CHAR_MS}ms` }, c)),
  );
}

/** Carita de ánimo (glifo y tono). */
export function moodFace(mood: number): { glyph: string; tone: 'good' | 'warn' | 'danger'; label: string } {
  if (mood >= 60) return { glyph: 'smile', tone: 'good', label: 'Contento' };
  if (mood >= 35) return { glyph: 'meh', tone: 'warn', label: 'Regular' };
  return { glyph: 'frown', tone: 'danger', label: 'Triste' };
}

/** Corazones de aprecio (encargos cumplidos): 5 huecos, con «×n» si pasa de 5. */
function hearts(favor: number): VNode {
  const full = Math.max(0, Math.min(5, favor));
  return h(
    'span',
    { class: 'dlg-hearts', title: `Aprecio: ${favor} encargo${favor === 1 ? '' : 's'} cumplido${favor === 1 ? '' : 's'}`, 'aria-label': `Aprecio ${favor}` },
    [0, 1, 2, 3, 4].map((i) => h('i', { key: i, class: cx('hrt', i < full && 'on') }, gl('heart'))),
    favor > 5 ? h('b', null, `×${favor}`) : null,
  );
}

/** Placa con el nombre, el oficio, la carita de ánimo y los corazones. */
function nameplate(npc: NpcState, favor: number): VNode {
  const face = moodFace(npc.needs.mood);
  return h(
    'div',
    { class: 'dlg-plate' },
    h('div', { class: 'dlg-avatar', html: portrait(npc) }),
    h('div', { class: 'dlg-who' }, h('b', { class: 'dlg-name' }, npc.name), h('span', { class: 'dlg-role' }, gl('wrench'), npcRoleName(npc, npc.role))),
    h('span', { class: cx('dlg-mood', `tone-${face.tone}`), title: `Ánimo: ${face.label} (${Math.round(npc.needs.mood)})` }, gl(face.glyph)),
    hearts(favor),
  );
}

/** Nota clavada con el encargo: lo que pide, cuánto tienes, el plazo y la recompensa. */
export function questSection(env: UiEnv, npc: NpcState, _away: boolean): VNode | null {
  const sim = env.ctx.sim;
  let q: QuestView | undefined;
  try {
    q = sim.quests().find((x) => x.npcId === npc.id);
  } catch {
    q = undefined;
  }
  if (!q) return null;
  const what = q.item ? icon(q.item, 'ico q-big') : gl(q.action ? QUEST_ACTION_GLYPH[q.action] : 'star', 'gl q-big');
  return h(
    'div',
    { key: `q${q.id}`, class: cx('npc-quest', 'dlg-note', q.ready && 'ready', q.left < 120 && !q.ready && 'urgent'), title: `«${q.say}»` },
    h('i', { class: 'pin' }),
    h('div', { class: 'q-head' }, gl('star'), h('b', null, 'Encargo'), h('span', { class: 'q-time' }, gl('clock'), duration(q.left))),
    h(
      'div',
      { class: 'q-body' },
      what,
      h('div', { class: 'q-what' }, h('b', null, q.label), h('div', { class: 'q-bar' }, h('i', { style: { width: `${Math.round((q.have / q.qty) * 100)}%` } }), h('span', null, `${q.have}/${q.qty}`))),
      q.action ? h('span', { class: cx('q-auto', q.ready && 'ready') }, gl(q.ready ? 'check' : 'eye'), q.ready ? '¡Hecho!' : 'Solo') : null,
    ),
    h(
      'div',
      { class: 'q-reward', title: 'Recompensa' },
      gl('plus'),
      q.reward.map((r, i) => h('span', { key: i, class: 'q-rw', title: itemName(r.id) }, icon(r.id, 'ico ico-sm'), r.qty > 1 ? h('b', null, `×${r.qty}`) : null)),
      h('span', { class: 'q-rw mood', title: 'Ánimo' }, gl('smile')),
    ),
  );
}

/** «Adiós»: cierra la conversación (como Esc o E), en una lengüeta sobre la caja. */
function byeButton(env: UiEnv, sel = false): VNode {
  return h(
    'button',
    {
      key: 'bye',
      type: 'button',
      class: cx('dlg-bye', sel && 'sel'),
      onmouseenter: () => hoverSfx(env),
      title: 'Terminar la charla (Esc o E)',
      onclick: (e: MouseEvent) => {
        e?.stopPropagation?.();
        env.close();
      },
    },
    h('span', null, 'Adiós'),
    h('kbd', { class: 'kbd' }, 'Esc'),
  );
}

/** Botón grande numerado de una opción. */
function optionButton(env: UiEnv, st: DialogState, o: DialogOption, i: number): VNode {
  const sel = st.cursor === i;
  return h(
    'button',
    {
      key: o.id,
      type: 'button',
      class: cx('dlg-opt', sel && 'sel', o.tone && `tone-${o.tone}`, o.cls),
      disabled: !o.enabled,
      title: o.title || false,
      'aria-label': `${i + 1}. ${o.label}`,
      onmouseenter: () => {
        if (st.cursor !== i) {
          st.cursor = i;
          hoverSfx(env, i);
          env.refresh();
        }
      },
      onclick: (e: MouseEvent) => {
        e?.stopPropagation?.();
        st.cursor = i;
        choose(env, o);
      },
    },
    sel ? h('span', { key: 'paw', class: 'dlg-paw', 'aria-hidden': 'true' }, gl('play')) : null,
    h('span', { class: 'dlg-num' }, String(i + 1)),
    gl(o.glyph, 'gl dlg-ico'),
    h('span', { class: 'dlg-lbl' }, o.label),
  );
}

/** Ficha de tripulante (carné con polaroid y sellos): necesidades, ánimo, relaciones y puesto. */
function fichaView(env: UiEnv, npc: NpcState): VNode {
  const sim = env.ctx.sim;
  const fst = dialogState(env, npc);
  /** Props comunes de lo elegible en la Ficha: sonido al pasar (y cursor) y clic. */
  const pick = (key: string): Record<string, unknown> => ({
    onmouseenter: () => {
      if (fst.fsel !== key) {
        fst.fsel = key;
        hoverSfx(env, Math.max(0, fichaKeys(env, npc).indexOf(key)));
        env.refresh();
      }
    },
    onclick: (e: MouseEvent) => {
      e?.stopPropagation?.();
      fst.fsel = key;
      fichaRun(env, npc, key);
    },
  });
  const trait = TRAITS[npc.trait];
  const away = npc.awayUntil !== null;
  let factors: { label: string; value: number }[] = [];
  try {
    factors = npcMoodFactors(sim, npc).filter((f) => f.label !== 'Ánimo de base');
  } catch {
    factors = [];
  }
  const stamps: VNode[] = [];
  if (npc.sick) stamps.push(h('span', { key: 'sick', class: 'stamp red' }, npcAdj(npc, 'Enfermo')));
  if (npc.injured) stamps.push(h('span', { key: 'inj', class: 'stamp red' }, npcAdj(npc, 'Herido')));
  if (!npc.bed) stamps.push(h('span', { key: 'bed', class: 'stamp red' }, 'Sin cama'));
  if (away) stamps.push(h('span', { key: 'away', class: 'stamp blue' }, 'De expedición'));
  if (!stamps.length) stamps.push(h('span', { key: 'ok', class: 'stamp green' }, 'A bordo'));
  const face = moodFace(npc.needs.mood);
  const needs = h(
    'div',
    { class: 'id-needs' },
    NEEDS.map((d) => {
      const v = Math.max(0, Math.min(100, (npc.needs as unknown as Record<string, number>)[d.k] ?? 0));
      return h(
        'div',
        { key: d.k, class: cx('id-need', v < 30 && 'low'), title: `${d.label}: ${Math.round(v)}` },
        gl(d.glyph, 'gl need-ico'),
        h('span', { class: 'id-gauge' }, h('i', { style: { width: `${v}%`, background: `var(--${d.k})` } })),
      );
    }),
  );
  const card = h(
    'div',
    { key: 'card', class: 'id-card' },
    h('div', { class: 'id-band' }, gl('anchor'), h('span', null, 'Tripulación'), h('b', null, `Nº ${npc.id.replace(/\D/g, '').slice(-3) || '1'}`)),
    h(
      'div',
      { class: 'id-main' },
      h('div', { class: 'polaroid' }, h('div', { class: 'pol-pic', html: portrait(npc) }), h('div', { class: 'pol-name' }, npc.name), h('i', { class: 'tape' })),
      h(
        'div',
        { class: 'id-fields' },
        h('div', { class: 'id-field' }, h('small', null, 'Oficio'), h('b', null, npcRoleName(npc, npc.role))),
        h('div', { class: 'id-field', title: trait?.desc ?? '' }, h('small', null, 'Carácter'), h('b', null, npcTraitName(npc))),
        h('div', { class: cx('id-field', 'id-moodf', `tone-${face.tone}`) }, h('small', null, 'Ánimo'), h('b', null, gl(face.glyph), String(Math.round(npc.needs.mood)))),
        needs,
      ),
      h('div', { class: 'id-stamps' }, stamps),
    ),
  );
  const why = factors.length
    ? h(
        'div',
        { key: 'why', class: 'id-sheet' },
        h('h4', null, gl('smile'), '¿Cómo se siente?'),
        h(
          'ul',
          { class: 'mini-list mood-factors' },
          factors.slice(0, 6).map((f, i) => h('li', { key: i }, h('span', { class: 'ml-name' }, f.label), h('span', { class: cx('ml-val', f.value > 0 ? 'good' : 'danger') }, signed(f.value)))),
        ),
      )
    : null;
  const roles = h(
    'div',
    { key: 'roles', class: 'id-sheet' },
    h('h4', null, gl('wrench'), 'Puesto'),
    h(
      'div',
      { class: 'role-grid' },
      (Object.keys(ROLES) as NpcRole[]).map((r) =>
        h(
          'button',
          {
            key: r,
            type: 'button',
            class: cx('role', npc.role === r && 'active', fst.fsel === `role:${r}` && 'sel'),
            title: ROLES[r].desc,
            disabled: away,
            ...pick(`role:${r}`),
          },
          h('b', null, npcRoleName(npc, r)),
        ),
      ),
    ),
  );
  const back = h(
    'button',
    {
      key: 'back',
      type: 'button',
      class: cx('dlg-back', fst.fsel === 'back' && 'sel'),
      title: 'Volver a la charla (Esc)',
      ...pick('back'),
    },
    gl('back'),
    h('span', null, 'Charla'),
    h('kbd', { class: 'kbd' }, 'Esc'),
  );
  return h('div', { key: 'ficha', class: 'dlg-ficha' }, h('div', { class: 'dlg-ficha-top' }, back, byeButton(env, fst.fsel === 'bye')), card, h('div', { class: 'id-cols' }, why, relationsSection(env, npc)), roles);
}

export function renderNpc(env: UiEnv, npcId: string): PanelView | null {
  const sim = env.ctx.sim;
  const npc = sim.state.npcs.find((n) => n.id === npcId);
  if (!npc) return null;
  const talk = sim.talkTo(npc.id);
  if (!talk) return null;
  const away = npc.awayUntil !== null;
  const favor = questFavor(sim, npc.id);
  const st = dialogState(env, npc);
  keyTarget = { env, npcId: npc.id, handle: (code) => dialogKey(env, npc.id, code) };
  // Mientras dura la conversación el gatito espera (si la simulación sabe hacerlo: `holdNpc`).
  const live = (env.ctx as unknown as { ui?: { currentPanel?: { kind: string; npcId?: string } | null } }).ui?.currentPanel;
  if (live?.kind === 'npc' && live.npcId === npc.id) sim.holdNpc(npc.id, 2);

  if (env.ps.tab === 'ficha') {
    return { title: npc.name, glyph: 'person', body: h('div', { class: 'dlg-wrap ficha' }, fichaView(env, npc)), cls: 'pn-wide pn-dlg pn-dlg-ficha' };
  }

  // Línea en la caja: la respuesta a lo último que hizo el jugador (npc.say) manda; si no, lo que
  // dijo al abrir, una frase tras otra. Lo que comenta por su cuenta no interrumpe la caja.
  if (!st.lines.length) st.lines = openingLines(env, npc, st);
  const lines = st.lines;
  // El «!» de aviso (bocadillo) no es una respuesta.
  if (npc.say && (npc.say.until !== st.sayUntil || npc.say.text !== st.sayText) && npc.say.text !== CALLOUT) {
    st.sayUntil = npc.say.until;
    st.sayText = npc.say.text;
    if (st.expect && sim.state.time < npc.say.until) {
      st.reply = npc.say.text;
      st.expect = false;
    }
  }
  const lineIdx = Math.max(0, Math.min(st.line, lines.length - 1));
  setLine(st, st.reply ?? lines[lineIdx] ?? '…');
  const done = lineDone(st);
  const more = !st.reply && lineIdx < lines.length - 1;
  if (!done) startBlips(env, st);

  const opts = dialogOptions(env, npc);
  if (st.cursor >= opts.length) st.cursor = Math.max(0, opts.length - 1);
  const box = h(
    'div',
    {
      key: 'box',
      class: cx('dlg-box', done && 'done'),
      role: 'button',
      tabindex: 0,
      'aria-label': 'Diálogo (clic o Espacio para seguir)',
      onclick: (e: MouseEvent) => {
        e?.stopPropagation?.();
        if (!lineDone(st)) st.skip = true;
        else if (more) st.line++;
        env.refresh();
      },
    },
    nameplate(npc, favor),
    byeButton(env),
    st.welcome
      ? h('div', { class: 'dlg-status', title: 'Ahora mismo' }, gl('anchor'), h('span', null, 'Te recibe a bordo'))
      : h('div', { class: 'dlg-status', title: 'Ahora mismo' }, gl('eye'), h('span', null, sim.npcStatus(npc.id) || '—')),
    typedText(st),
    done && more ? h('span', { key: 'next', class: 'dlg-next', 'aria-hidden': 'true' }, gl('chevron-down')) : null,
    h('i', { class: 'dlg-tail' }),
  );
  const giving =
    env.ps.giving && !away
      ? h(
          'div',
          { key: 'give', class: 'dlg-give' },
          h('div', { class: 'dlg-give-head' }, gl('hand'), h('b', null, `¿Qué le das a ${npc.name}?`)),
          grid(env, { kind: 'player' }, 8, (i, s) => ({
            noDrag: true,
            hints: s ? [`Clic: dárselo a ${npc.name}`] : [],
            onClick: () => {
              if (!s) return;
              uiSfx(env, 'ui_ok');
              st.expect = true;
              env.act(sim.giveItemToNpc(npc.id, i), 'good');
            },
            dim: !!s && !['comida', 'bebida', 'medicina'].includes(ITEMS[s.id]?.category ?? ''),
          })),
        )
      : null;
  const options = h(
    'div',
    { key: st.topics ? 'opts-t' : st.welcome ? 'opts-w' : 'opts', class: cx('dlg-opts', opts.length > 4 && 'many', st.topics && 'topics', st.welcome && 'welcome') },
    opts.map((o, i) => optionButton(env, st, o, i)),
  );
  // Bienvenida: cinta «¡A bordo!» sobre la caja; primer encuentro: «¡Nuevo amigo!».
  const ribbon = st.welcome
    ? h('div', { key: 'rib-w', class: 'dlg-ribbon' }, gl('anchor'), h('span', null, '¡A bordo!'))
    : st.firstMeet
      ? h('div', { key: 'rib-m', class: 'dlg-ribbon meet' }, gl('heart'), h('span', null, '¡Nuevo amigo!'))
      : st.thanked
        ? h('div', { key: 'rib-t', class: 'dlg-ribbon thanks' }, gl('star'), h('span', null, '¡Bien hecho!'))
        : null;
  const body = h(
    'div',
    { class: cx('dlg-wrap', st.welcome && 'is-welcome') },
    questSection(env, npc, away),
    giving,
    ribbon,
    box,
    away ? h('div', { key: 'away', class: 'dlg-away' }, gl('ship'), 'De expedición') : null,
    options,
  );
  return { title: npc.name, glyph: 'person', body, cls: 'pn-wide pn-dlg' };
}

/**
 * Lo que dice al abrir la charla (una vez): la bienvenida de Marina, su presentación la primera
 * vez, las gracias que te debía y lo que te pide con su «!» (`sim.startTalk`, que lo apunta); y,
 * si no hay nada de eso, lo de siempre (`dialogLines`). Con algo que contar, solo añade el encargo.
 */
function openingLines(env: UiEnv, npc: NpcState, st: DialogState): string[] {
  const sim = env.ctx.sim;
  let open: TalkOpening = { lines: [], welcome: false };
  try {
    open = sim.startTalk(npc.id);
  } catch {
    open = { lines: [], welcome: false };
  }
  if (!open.lines.length) return dialogLines(env, npc);
  st.welcome = open.welcome;
  // Primer encuentro (sin la bienvenida): «¡Nuevo amigo!» sobre la caja; si te da las gracias por
  // un paso cumplido, «¡Bien hecho!».
  st.firstMeet = !open.welcome && !!open.firstMeet;
  st.thanked = !open.welcome && !!open.thanked;
  let asks: string | null = null;
  if (!open.welcome) {
    try {
      asks = sim.quests().find((x) => x.npcId === npc.id && !x.ready)?.say ?? null;
    } catch {
      asks = null;
    }
  }
  return [...open.lines, ...(asks ? [asks] : [])].slice(0, 5);
}

/* ------------------------------------------------------------------ */
/* Bienvenida: la charla se abre sola al empezar partida                */
/* ------------------------------------------------------------------ */

/** Lo que necesita `welcomeTick` de la interfaz (UI.ts). */
export interface WelcomeHost {
  readonly panelOpen: boolean;
  readonly menuOpen: boolean;
  readonly transitioning: boolean;
  openPanel(p: { kind: 'npc'; npcId: string }): void;
}

/** Segundos quieto (con Marina al lado) antes de que la bienvenida se abra sola. */
export const WELCOME_BEAT = 0.7;
/** Metros que puedes moverte antes de que la bienvenida deje de abrirse sola (te espera con su «!»). */
const WELCOME_MOVE = 0.6;

const welcomeRun = { sim: null as unknown, beat: 0, from: null as { x: number; z: number } | null, gaveUp: false, staged: false, thanksT: 0 };

/**
 * ¿Se abre sola la bienvenida? Sí al empezar desde el menú (con o sin intro); con `?autostart`
 * (escenas y pruebas automáticas) solo si la URL pide `bienvenida`: allí Marina espera en su sitio
 * con su «!» y te recibe cuando hablas con ella.
 */
export function autoWelcomeAllowed(search: string): boolean {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return !q.has('autostart') || q.has('bienvenida');
}

/**
 * ¿Lo maneja un navegador automático (Playwright)? Allí Marina sale a tu encuentro igual, pero la
 * charla no se abre sola (taparía los pasos de las escenas de regresión) salvo con `?bienvenida`.
 */
function automatedBrowser(): boolean {
  return typeof navigator !== 'undefined' && (navigator as { webdriver?: boolean }).webdriver === true;
}

/**
 * Cada frame (UI.update). Al empezar partida (tras la intro), Marina espera a tu lado mirándote
 * (`sim.beginWelcome`) y, tras un instante quieto, la charla de bienvenida se abre sola; si echas a
 * andar antes, no insiste: te espera con su «!». Además, quien te debe las gracias por un paso del
 * tutorial te las dice en voz alta al pasar cerca (`sim.deliverThanks`). Devuelve true si abre.
 */
export function welcomeTick(
  host: WelcomeHost,
  ctx: { sim: UiEnv['ctx']['sim']; mode: string; paused: boolean },
  dt: number,
  search = typeof location !== 'undefined' ? location.search : '',
  automated = automatedBrowser(),
): boolean {
  const sim = ctx.sim;
  if (welcomeRun.sim !== sim) {
    welcomeRun.sim = sim;
    welcomeRun.beat = 0;
    welcomeRun.from = null;
    welcomeRun.gaveUp = false;
    welcomeRun.staged = false;
    welcomeRun.thanksT = 0;
  }
  const playing = ctx.mode === 'play' && !ctx.paused && !host.menuOpen;
  // Gracias en voz alta (cada medio segundo).
  welcomeRun.thanksT += Math.max(0, dt);
  if (playing && welcomeRun.thanksT >= 0.5) {
    welcomeRun.thanksT = 0;
    try {
      sim.deliverThanks();
    } catch {
      /* simulación sin bienvenida */
    }
  }
  if (welcomeRun.gaveUp) return false;
  if (!autoWelcomeAllowed(search)) {
    welcomeRun.gaveUp = true;
    return false;
  }
  if (ctx.mode !== 'play' || host.menuOpen) {
    welcomeRun.beat = 0;
    return false;
  }
  // Primer frame de juego (bajo el fundido de la intro): Marina sale a tu encuentro.
  const p = sim.state.player.pos;
  if (!welcomeRun.staged) {
    welcomeRun.staged = true;
    welcomeRun.from = { x: p.x, z: p.z };
    try {
      sim.beginWelcome();
    } catch {
      /* simulación sin bienvenida */
    }
  }
  // Si echas a andar antes de que llegue, no insiste: te espera con su «!».
  if (welcomeRun.from && Math.hypot(p.x - welcomeRun.from.x, p.z - welcomeRun.from.z) > WELCOME_MOVE) {
    welcomeRun.gaveUp = true;
    return false;
  }
  let id: string | null = null;
  try {
    id = sim.welcomeCall();
  } catch {
    id = null;
  }
  if (!id) return false;
  if (ctx.paused || host.transitioning || host.panelOpen) {
    welcomeRun.beat = 0;
    return false;
  }
  // En un navegador automático te espera con su «!» (E para hablar), salvo con `?bienvenida`.
  if (automated && !new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).has('bienvenida')) return false;
  welcomeRun.beat += Math.max(0, dt);
  if (welcomeRun.beat < WELCOME_BEAT) return false;
  welcomeRun.gaveUp = true;
  host.openPanel({ kind: 'npc', npcId: id });
  return true;
}

/** Tono y glifo de una afinidad (−100..100). */
export function relationTone(value: number): { tone: 'good' | 'warn' | 'danger'; glyph: string } {
  if (value >= FRIEND_AT) return { tone: 'good', glyph: 'heart' };
  if (value > 0) return { tone: 'good', glyph: 'smile' };
  if (value <= RIVAL_AT) return { tone: 'danger', glyph: 'frown' };
  return { tone: 'warn', glyph: 'meh' };
}

/**
 * Relaciones con el resto de la tripulación (`sim.npcRelations`, de la mejor a la peor), con una
 * barra de afinidad centrada en cero. Clic en un nombre abre su ficha.
 */
function relationsSection(env: UiEnv, npc: NpcState): VNode {
  const sim = env.ctx.sim;
  const fst = dialogState(env, npc);
  let rels: { id: string; name: string; value: number; label: string }[] = [];
  try {
    rels = sim.npcRelations(npc.id);
  } catch {
    rels = [];
  }
  const alone = sim.state.npcs.length <= 1;
  return h(
    'div',
    { key: 'rels', class: 'id-sheet' },
    h('h4', null, gl('people'), 'Relaciones'),
    rels.length
      ? h(
          'ul',
          { class: 'mini-list relations' },
          rels.map((r) => {
            const t = relationTone(r.value);
            const v = Math.max(-100, Math.min(100, r.value));
            return h(
              'li',
              { key: r.id, class: `rel-${t.tone}` },
              gl(t.glyph, `gl ${t.tone}`),
              h(
                'button',
                {
                  type: 'button',
                  class: cx('rel-name', fst.fsel === `rel:${r.id}` && 'sel'),
                  title: `Ver la ficha de ${r.name}`,
                  onmouseenter: () => {
                    if (fst.fsel !== `rel:${r.id}`) {
                      fst.fsel = `rel:${r.id}`;
                      hoverSfx(env);
                      env.refresh();
                    }
                  },
                  onclick: (e: MouseEvent) => {
                    e?.stopPropagation?.();
                    fichaRun(env, npc, `rel:${r.id}`);
                  },
                },
                r.name,
              ),
              h('span', { class: 'rel-bar', title: `Afinidad ${v > 0 ? '+' : ''}${v}` }, h('i', { class: v >= 0 ? 'pos' : 'neg', style: { width: `${Math.abs(v) / 2}%` } })),
              h('span', { class: `ml-val ${t.tone}` }, r.label),
            );
          }),
        )
      : empty(alone ? 'Sin más tripulación' : 'Sin amigos ni roces', 'people'),
  );
}
