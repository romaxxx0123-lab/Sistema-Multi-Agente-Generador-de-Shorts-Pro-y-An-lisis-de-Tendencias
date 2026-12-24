/**
 * [AGENTE ui] INTERFAZ: HUD discreto, barra rápida, avisos, paneles (inventario, fabricación,
 * diario, estado del barco, estaciones, almacenes, cajas, habitantes, timón, comercio), menús
 * (principal, pausa, muerte, ajustes, controles, guardar/cargar) y tutorial no intrusivo.
 *
 * Capas (de abajo arriba): HUD → paneles (con fondo que cierra al hacer clic) → lector de hojas
 * del cuaderno → menús (y la pantalla de llegada a Puerto Esperanza) → descripción emergente y
 * fantasma de arrastre. Todas cuelgan de una capa escalada (zoom CSS)
 * para que la interfaz se lea igual de bien a 1280×720 que a 1920×1080.
 *
 * La UI solo LEE `ctx.sim.state` y cambia el estado con comandos de `Simulation` (y las funciones
 * de descartar/reactivar el tutorial de `sim/tutorial`). Los paneles se describen con nodos
 * virtuales (`vdom.ts`) y se repintan varias veces por segundo con datos vivos.
 */
import type { NotifyKind } from '../core/EventBus';
import type { GameContext } from '../game/context';
import type { PanelRequest, PromptInfo } from '../game/types';
import { CELL, SHIP_ORIGIN_X } from '../sim/constants';
import { cellAtPoint } from '../sim/ship';
import type { ActionResult, InvRef, Simulation } from '../sim/Simulation';
import { registerDebug } from '../game/debug';
import { dismissTutorial, resumeTutorial } from '../sim/tutorial';
import { DragManager } from './drag';
import { refKey, type PanelState, type UiEnv } from './env';
import { Hud } from './hud';
import { Intro, introWanted } from './intro';
import { welcomeTick } from './panels/npc';
import { Menus } from './menus';
import { Transition, type TransitionKind } from './transition';
import { listPitch, tabPitch } from './pitch';
import { renderPanel } from './panels/index';
import { groupSpot, stageCats, unstageCats, type StagedCats } from './stage';
import { newPages, PageReader, pageDestination } from './story';
import { ProgressUi } from './progress';
import { Tooltip } from './tooltip';
import { cx, h, patch } from './vdom';
import { gl, kbd } from './widgets';
import './hud.css';
import './panels.css';
import './menus.css';
import './story.css';
// La capa cartoon va la última (también detrás del CSS del modo construcción) para vestirlo todo.
import '../build/build.css';
import './theme.css';
// Capas de la ronda «interfaz de juego» (después del tema: lo afinan por zonas).
import './panels-game.css';
import './dialog.css';
import './chart.css';
import './menus-game.css';
import './intro.css';
import '../build/build-game.css';
// HUD de juego (ola 2): medidores que se esconden, carril de avisos y aviso de acción apuntada.
import './hud-game.css';
import './station-game.css';
import { dismissCatchCards, recentNewSpecies, setCardToastHold, updateCatchCards } from './collection';
import { overflowThought, thoughtForNotice, thoughtForText } from '../game/thought';

/**
 * Segundos de celebración que se ven (despierto, sin pausa y al aire libre o en el puente) antes de
 * abrir la pantalla de llegada.
 */
export const ARRIVAL_SCREEN_DELAY = 7;
/**
 * Si el jugador sigue a cubierto tanto tiempo (s, despierto y sin pausa), la pantalla de llegada se
 * abre igualmente, con el plano de cortesía (`arrivalShot`) sobre la fiesta: así aún quedan unos
 * 50 s de los 80 de fuegos para verlos detrás de la pantalla.
 */
export const ARRIVAL_INDOOR_MAX = 25;
/** Aviso para salir a cubierta cuando la llegada pilla al jugador a cubierto (p. ej. al despertar). */
export const ARRIVAL_NUDGE = '¡Puerto Esperanza! Sal a cubierta a ver la fiesta de la llegada';

/** Plano de cámara alrededor del barco (coordenadas del barco): posición, punto al que mira y giro final (rad). */
export interface OrbitShot {
  pos: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  turn: number;
}

/**
 * Plano de cortesía de la pantalla de llegada: la cámara sale del barco y, desde popa y un poco a
 * babor, mira por encima de la cubierta hacia proa, al fondeadero y a su cielo, donde estallan los
 * fuegos y suben los farolillos (el puerto queda delante y a los costados). El barco queda en la
 * mitad derecha, junto a la pantalla. Avanza muy despacio (como mucho 10 m). Así la pantalla nunca se
 * abre sobre una pared, esté donde esté el jugador. `t`: segundos del plano.
 */
export function arrivalShot(shipLengthCells: number, t: number): OrbitShot {
  const len = Math.max(1, shipLengthCells) * CELL;
  const stern = -SHIP_ORIGIN_X;
  const bow = len - SHIP_ORIGIN_X;
  const time = Number.isFinite(t) ? Math.max(0, t) : 0;
  const dolly = 10 * (1 - Math.exp(-time / 40));
  return {
    pos: { x: stern - 28 + dolly, y: 11 + Math.sin(time * 0.18) * 0.6, z: -15 },
    target: { x: bow + 140, y: 30, z: 12 },
    turn: 0.2,
  };
}

/**
 * ¿Ve el jugador el cielo del puerto desde donde está? Al aire libre, sí; en una habitación o en la
 * bodega, no. El puente de mando cuenta como fuera: sus ventanales a proa y a los costados dejan ver
 * los fuegos desde el timón, que es donde se suele estar al entrar en el puerto.
 */
export function seesCelebration(sim: Simulation): boolean {
  const p = sim.state.player.pos;
  const c = cellAtPoint(sim.layout, p.x, p.y, p.z);
  if (!c?.indoor) return true;
  const m = c.moduleId === null ? null : sim.state.ship.modules.find((mm) => mm.id === c.moduleId);
  return m?.type === 'puente';
}

/** Espera de la pantalla de llegada (ver `arrivalCountdown`). */
export interface ArrivalWait {
  /** Segundos a la vista de la celebración que faltan. */
  delay: number;
  /** Segundos que lleva a cubierto desde la llegada. */
  indoor: number;
  /** Ya se le avisó de que salga a cubierta. */
  nudged: boolean;
}

/**
 * Cuenta atrás de la pantalla de llegada. Solo corre mientras el jugador ve la celebración: despierto,
 * sin pausa y al aire libre o en el puente (`seesCelebration`), o en el modo construcción, con la
 * cámara fuera del barco. Si la llegada lo pilla a cubierto (al despertar en el camarote, que es
 * frecuente al entrar de noche), espera a que salga (con un aviso) para que vea los fuegos con sus
 * ojos; como mucho `ARRIVAL_INDOOR_MAX` s. Al abrirse, la pantalla va sobre el plano de cortesía
 * (`arrivalShot`), nunca sobre una pared. `nudge`: hay que dar el aviso ahora.
 */
export function arrivalCountdown(w: ArrivalWait, dt: number, o: { running: boolean; outdoors: boolean }): ArrivalWait & { nudge: boolean } {
  const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  if (!o.running) return { ...w, nudge: false };
  if (o.outdoors) return { delay: Math.max(0, w.delay - step), indoor: w.indoor, nudged: w.nudged, nudge: false };
  const indoor = w.indoor + step;
  return { delay: indoor >= ARRIVAL_INDOOR_MAX ? 0 : w.delay, indoor, nudged: true, nudge: !w.nudged };
}

/** Intervalo de repintado de los paneles (s). */
const PANEL_REFRESH = 0.15;

/**
 * Opciones de un panel que recorre el cursor de selección (flechas/WASD): ranuras, recetas, botones,
 * selectores y lo que se marque con `data-nav`. Las pestañas van con Q/E y el cierre con Esc.
 */
/** Gesto de una estación que manda sobre lo elegido (voltear el plato, martillar la pieza). */
const SKILL_SEL = '.pn-body [data-act="voltear"]:not(:disabled), .pn-body [data-act="martillar"]:not(:disabled)';
export const PANEL_NAV_SEL = '.pn-body .inv-slot, .pn-body .rc-row, .pn-body .btn, .pn-body .seg-btn, .pn-body .q-x, .pn-body [data-nav], .pn-foot .btn';
/** Lo que suena al pasar el ratón (además de las opciones): pestañas y cierre. */
const PANEL_HOVER_SEL = `${PANEL_NAV_SEL}, .pn-tabs .tab, .pn-close`;
/** Pausa mínima entre dos sonidos de paso por encima (ms). */
const HOVER_SFX_GAP = 70;
/** Duración de la salida del panel (ms; la animación CSS dura un poco menos). */
const PANEL_LEAVE_MS = 200;
/**
 * Leyendas de teclas de los paneles («WASD Elegir · Intro Aceptar · Esc Salir», Q/E de las lengüetas):
 * solo en los primeros paneles que se abren; después, con «?» (o clic en la «?» del marco).
 */
export const LEGEND_FIRST_USES = 6;
const LEGEND_STORE = 'ciudad-flotante.leyendas';

/** Paneles abiertos hasta ahora (para las leyendas de teclas). Sin almacenamiento, 0. */
function readLegendUses(): number {
  try {
    const v = Number(globalThis.localStorage?.getItem(LEGEND_STORE) ?? 0);
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  } catch {
    return 0;
  }
}

function writeLegendUses(n: number): void {
  try {
    globalThis.localStorage?.setItem(LEGEND_STORE, String(n));
  } catch {
    /* sin almacenamiento */
  }
}

/** Caja de una opción del panel (px de pantalla). */
export interface NavBox<T> {
  el: T;
  l: number;
  t: number;
  r: number;
  b: number;
}

/**
 * Siguiente opción en una dirección (navegación espacial de los paneles): de las que quedan del todo
 * a ese lado, la más cercana, penalizando lo que se aparta del eje (nada si se solapan en él).
 * `null` si no hay nada más allá.
 */
export function nextInDirection<T>(from: Omit<NavBox<T>, 'el'>, dir: { dx: number; dy: number }, items: NavBox<T>[]): T | null {
  const TOL = 8;
  const cx = (b: Omit<NavBox<T>, 'el'>): number => (b.l + b.r) / 2;
  const cy = (b: Omit<NavBox<T>, 'el'>): number => (b.t + b.b) / 2;
  // Primero, lo que queda del todo a ese lado; si no hay nada, lo que tenga el centro más allá.
  for (const strict of [true, false]) {
    let best: T | null = null;
    let bestScore = Infinity;
    for (const it of items) {
      let gap: number;
      let across: number;
      if (dir.dx !== 0) {
        const beyond = strict ? (dir.dx > 0 ? it.l >= from.r - TOL : it.r <= from.l + TOL) : dir.dx > 0 ? cx(it) > cx(from) + 2 : cx(it) < cx(from) - 2;
        if (!beyond) continue;
        gap = Math.max(0, dir.dx > 0 ? it.l - from.r : from.l - it.r);
        const overlap = Math.min(it.b, from.b) - Math.max(it.t, from.t);
        across = overlap > 0 ? 0 : Math.abs(cy(it) - cy(from));
      } else {
        const beyond = strict ? (dir.dy > 0 ? it.t >= from.b - TOL : it.b <= from.t + TOL) : dir.dy > 0 ? cy(it) > cy(from) + 2 : cy(it) < cy(from) - 2;
        if (!beyond) continue;
        gap = Math.max(0, dir.dy > 0 ? it.t - from.b : from.t - it.b);
        const overlap = Math.min(it.r, from.r) - Math.max(it.l, from.l);
        across = overlap > 0 ? Math.abs(cx(it) - cx(from)) * 0.15 : Math.abs(cx(it) - cx(from));
      }
      const score = gap + across * 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = it.el;
      }
    }
    if (best !== null) return best;
  }
  return null;
}

/** Distancia (m) de la cámara a los gatitos de la portada. */
const TITLE_DIST = 3.3;

export class UI {
  readonly root: HTMLElement;
  private readonly layer: HTMLElement;
  private readonly hud: Hud;
  private readonly panelLayer: HTMLElement;
  private readonly overLayer: HTMLElement;
  private readonly tip: Tooltip;
  private readonly drag: DragManager;
  private readonly menus: Menus;
  /** Transiciones de pantalla completa (iris de gatito, fundidos, sueño y amanecer). */
  private readonly fx: Transition;
  /** Intro de partida nueva (cine con rótulos). */
  private readonly intro: Intro;
  /** La partida que se va a crear tendrá intro: el «Día 1» lo pone la intro al acabar. */
  private introNext = false;
  /** ¿Dormía el jugador el frame anterior? (fundido al dormirse, amanecer al despertar) */
  private wasSleeping = false;
  private readonly env: UiEnv;
  private panel: PanelRequest | null = null;
  private ps: PanelState = {};
  private panelTimer = 0;
  /** Vista del panel pintada la última vez (tipo y pestaña): al cambiar, el panel se monta de nuevo. */
  private panelView: string | null = null;
  /** El panel montado viene de un cambio de pestaña (sin animación de entrada mientras viva). */
  private panelSwap = false;
  /** Repintados del panel montado (al segundo se marca `pn-settled`, que fuerza un repintado entero). */
  private panelPaints = 0;
  /** El panel se abrió en este frame: la E que lo abrió no debe cerrarlo. */
  private skipE = false;
  private scale = 1;
  private lastSize = '';
  /** Tiempo del plano orbital del menú principal. */
  private menuTime = 0;
  /** 1 en la portada (barco más bajo, bajo el logo), 0 en el menú; se mezcla suave al pulsar. */
  private titleBlend = 1;
  /** Tiempo del plano de cortesía de la pantalla de llegada (`arrivalShot`). */
  private arrivalShotTime = 0;
  /** Lector no bloqueante de las hojas del cuaderno. */
  private readonly reader: PageReader;
  /** Rango nuevo, sellos de logro y tarjeta «Día N completado» (progress.ts). */
  private readonly progress: ProgressUi;
  /** Hojas del cuaderno ya leídas la última vez que se miró (para abrir el lector con las nuevas). */
  private seenPages: number[] = [];
  /** ¿Se había llegado a Puerto Esperanza la última vez que se miró? */
  private seenArrived = false;
  /** La llegada acaba de ocurrir: la pantalla se abre en cuanto se pueda (con los recién llegados). */
  private arrivalPending = false;
  /**
   * Espera de la pantalla de llegada: la pantalla pausa la partida, así que antes se deja ver la
   * primera andanada de fuegos y farolillos de la celebración, desde fuera (`arrivalCountdown`).
   */
  private arrivalWait: ArrivalWait = { delay: 0, indoor: 0, nudged: false };
  /** Capa donde el panel que se cierra hace su salida (ya fuera del DOM virtual). */
  private readonly leaveLayer: HTMLElement;
  /** Cursor de selección animado (aro de latón) que salta entre las opciones del panel. */
  private readonly cursor: HTMLElement;
  /** Opción del panel bajo el cursor (teclado o ratón). */
  private navEl: Element | null = null;
  /** Último gesto de estación visto en el panel («¡Dale la vuelta!», la barra del martillo). */
  private skillSeen: Element | null = null;
  /** Hasta cuándo esperar a que el contenido recién montado aterrice antes de mostrar el cursor. */
  private cursorHold = 0;
  /** Clic hecho por el cursor de teclado al elegir (sin el «pop» del clic de ratón). */
  private quietClick = false;
  /** La opción se eligió con el teclado (muestra su descripción emergente). */
  private navByKey = false;
  private cursorKey = '';
  private lastHoverSfx = 0;
  /** Tono de la próxima lengüeta (1 hacia atrás, 1,06 hacia delante). */
  private tabPitch = 1;
  private lastHoverEl: Element | null = null;
  /** Pestaña activa del panel montado (para el sentido del deslizamiento al cambiar). */
  private tabIdx = -1;
  /** Portada: la tripulación junta en cubierta (y su sitio de antes) y el punto del corro. */
  private titleCats: { sim: Simulation; staged: StagedCats; spot: { x: number; y: number; z: number }; dir: { x: number; z: number } } | null = null;
  /** Paneles abiertos (persistente): las leyendas de teclas salen en los primeros. */
  private legendUses = readLegendUses();
  /** Leyendas de teclas pedidas con «?». */
  private legendsOn = false;
  /**
   * Modo de entrada en los paneles: teclado (la última opción se eligió con WASD/flechas, Intro o Q/E)
   * o ratón. La leyenda de teclas del pie solo sale con el teclado; con el ratón, el marco va limpio.
   */
  private kbdNav = false;
  /**
   * Al volver al ratón, el aro de latón del teclado se aparta (si no, quedaban dos marcas a la vez:
   * el aro en la última opción del teclado y la que señala el ratón). Vuelve al señalar otra opción.
   */
  private ringAway = false;
  /** Posición del ratón al pasar a teclado (solo un movimiento de verdad vuelve al modo ratón). */
  private kbdMouseAt = { x: 0, y: 0 };
  private mouseAt = { x: 0, y: 0 };
  /** Esta apertura del panel ya contó como uno de los primeros usos con leyenda. */
  private legendCounted = false;

  constructor(
    container: HTMLElement,
    private readonly ctx: GameContext,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'ui-root';
    container.appendChild(this.root);

    this.layer = document.createElement('div');
    this.layer.className = 'ui-layer';
    this.root.appendChild(this.layer);

    this.hud = new Hud(this.layer, ctx);
    // Mientras se ve la tarjeta de un pez o un tesoro, los avisos esperan (no se tapan).
    setCardToastHold((s) => this.hud.holdToasts(s));
    this.hud.onDismissTutorial = () => {
      dismissTutorial(this.ctx.sim);
      this.hud.toast('Consejos ocultos', 'info', 'consejos');
    };

    this.panelLayer = document.createElement('div');
    this.panelLayer.className = 'ui-panels';
    this.layer.appendChild(this.panelLayer);
    this.leaveLayer = document.createElement('div');
    // Sin la clase `ui-panels`: las escenas y pruebas que buscan el panel abierto no lo confunden.
    this.leaveLayer.className = 'ui-panels-out';
    this.layer.appendChild(this.leaveLayer);
    // Ratón por encima de las opciones: el cursor de latón va con él y suena un toque suave.
    this.panelLayer.addEventListener('mouseover', (e) => this.onPanelHover(e));

    this.reader = new PageReader(this.layer);
    this.progress = new ProgressUi(this.layer, ctx, (name, pitch) => this.ctx.bus.emit('sfx', pitch === undefined ? { name } : { name, pitch }));

    this.overLayer = document.createElement('div');
    this.overLayer.className = 'ui-layer ui-over';
    this.root.appendChild(this.overLayer);
    this.cursor = document.createElement('div');
    this.cursor.className = 'pn-cursor';
    this.cursor.setAttribute('aria-hidden', 'true');
    this.cursor.innerHTML = '<i class="pc-ring"></i><i class="pc-paw"></i>';
    this.overLayer.appendChild(this.cursor);

    this.tip = new Tooltip(this.overLayer);
    this.drag = new DragManager(this.overLayer, (from, fromSlot, to, toSlot) => this.onDrop(from, fromSlot, to, toSlot));
    this.drag.onStart = () => this.tip.hide();

    const self = this;
    this.env = {
      get ctx() {
        return self.ctx;
      },
      tip: this.tip,
      drag: this.drag,
      get ps() {
        return self.ps;
      },
      hover: null,
      toast: (text, kind = 'info') => this.toast(text, kind),
      act: (res, okKind = 'good') => this.act(res, okKind),
      open: (p) => this.openPanel(p),
      close: () => this.closePanel(),
      refresh: () => this.renderPanelNow(),
      showArrival: () => this.showArrival(),
    };

    this.menus = new Menus(this.layer, ctx, this.env);
    this.intro = new Intro(this.layer, (pose) => this.placeCamera(pose), (name, pitch) => this.ctx.bus.emit('sfx', pitch === undefined ? { name } : { name, pitch }), () => this.skipIntro());
    this.fx = new Transition(this.root, (name) => this.sfx(name));
    this.menus.hooks = {
      transition: (kind, mid) => this.transition(kind, mid),
      newGame: () => this.startNewGame(),
    };

    const bus = ctx.bus;
    bus.on('notify', (e) => {
      // Mientras se duerme solo pasan los peligros: el resto se resume al despertar («Mientras dormías…»).
      if (this.ctx.sim.state.player.sleeping && e.kind !== 'danger') return;
      // Fallos del jugador (mochila llena, la cocina sin leña, construir sin materiales o donde no se
      // puede): burbuja con icono y gesto en vez de frase (game/thought.ts); el texto queda en el Diario.
      const th = thoughtForNotice(e.text, e.kind);
      if (th && this.ctx.interaction?.think) {
        this.ctx.interaction.think(th);
        return;
      }
      // Titular corto; los de tipo info (y la charla) se quedan en el Diario.
      this.hud.notify(e.text, e.kind);
    });
    bus.on('itemGained', (e) => this.hud.itemGained(e.id, e.qty));
    bus.on('unlocked', (e) => this.hud.unlocked(e.key, e.name));
    bus.on('newDay', (e) => this.hud.newDay(e.day));
    bus.on('worldEventStarted', (e) => {
      this.hud.eventStarted(e.eventId, e.type);
      if (e.type === 'llegada') this.queueArrival();
    });
    bus.on('tutorialStep', () => this.hud.tutorialDone());

    bus.on('simReplaced', (e) => {
      // Con intro, el «Día 1» sale al acabarla. Al cargar, el rótulo del día y la región (como un
      // capítulo) sale mientras se abre el iris.
      if (e.reason === 'new' && !this.introNext) this.hud.newDay(1);
      else if (e.reason === 'load') this.hud.newDay(Math.floor(this.ctx.sim.state.time / 1440) + 1);
    });

    // Depuración y pruebas automáticas: pantalla de menú actual y subpantallas.
    registerDebug('uiScreen', (() => this.menus.screen) as never);
    registerDebug('uiMenu', ((sub: 'settings' | 'controls' | 'load' | 'save' | 'quit' | 'new') => this.menus.showSub(sub)) as never);
    // Intro y transiciones (pruebas y capturas): estado, saltar la intro y lanzar una transición.
    registerDebug('uiIntro', (() => ({ playing: this.intro.playing, ...this.intro.shot, transition: this.fx.current })) as never);
    registerDebug('uiIntroSaltar', (() => this.skipIntro()) as never);
    registerDebug('uiTransicion', ((kind: TransitionKind) => this.transition(kind)) as never);
    registerDebug('uiPortada', (() => this.menus.pressStart()) as never);
    // Hilo narrativo: lector de una hoja y pantalla de llegada (pruebas y capturas).
    registerDebug('uiLeer', ((n: number) => {
      this.reader.show(n);
      return this.reader.current;
    }) as never);
    registerDebug('uiLector', (() => ({ pagina: this.reader.current, quedan: Math.round(this.reader.remaining * 10) / 10 })) as never);
    registerDebug('uiLlegada', (() => this.showArrival()) as never);
    // Toma por vistas las hojas y la llegada tal como están ahora (órdenes de depuración que las
    // cambian, como puerto(millas, llegado)): no se abre el lector ni la pantalla de llegada.
    registerDebug('uiHistoriaVista', (() => this.syncStory()) as never);
    this.syncStory();

    window.addEventListener('keydown', (e) => this.onKey(e));
    // Modo ratón o teclado según la última entrada: mover el ratón (de verdad) o pulsar vuelve al ratón.
    window.addEventListener('mousemove', (e) => {
      this.mouseAt = { x: e.clientX, y: e.clientY };
      if (this.kbdNav && Math.abs(e.clientX - this.kbdMouseAt.x) + Math.abs(e.clientY - this.kbdMouseAt.y) > 6) this.setInputMode(false);
    });
    window.addEventListener('mousedown', () => this.setInputMode(false));
    // Tras un clic, el botón suelta el foco: así Espacio o Intro no lo repiten al volver al juego.
    // En fase de captura: los botones de los paneles paran la propagación de su clic y, si no,
    // conservaban el foco (y no sonaban).
    this.root.addEventListener(
      'click',
      (e) => {
        const b = (e.target as Element | null)?.closest?.('button');
        if (b) {
          // Con el teclado (Tab + Intro/Espacio, `detail` 0) un botón de menú conserva el foco para
          // seguir navegando; los menús desaparecen al volver al juego, así que no se repite nada.
          if ((e as MouseEvent).detail !== 0 || !b.closest('.ui-menus')) b.blur();
          // Las lengüetas de los paneles pasan página con su propio sonido.
          // (Los menús ponen sus propios sonidos: aceptar, lengüeta, error.)
          if (!b.closest('.ui-menus')) {
            if (b.classList.contains('tab') && b.closest('.ui-panels')) this.sfx('ui_tab', this.tabPitch);
            // En gris pero pulsable («Fabricar» sin material, un trato que no llegas a pagar): suena su «no».
            else if (b.getAttribute('aria-disabled') !== 'true') this.sfx('ui_clic');
          }
        } else if (!this.quietClick && (e.target as Element | null)?.closest?.('.ui-panels .inv-slot:not(.empty), .ui-panels .rc-row')) {
          // Ranuras y recetas (no son botones): un «pop» al cogerlas o elegirlas.
          this.sfx('ui_pop');
        }
      },
      true,
    );
    this.updateScale();
  }

  /* ================================================================== */
  /* API pública (contrato)                                              */
  /* ================================================================== */

  /** Paso del tutorial que enseña la tarjeta del HUD (lo sigue la guía del mundo), o null. */
  get guideStep(): string | null {
    return this.hud.guideStep;
  }

  get panelOpen(): boolean {
    return this.panel !== null;
  }

  /** Panel abierto (para el foco de cámara y el audio), o null. */
  get currentPanel(): PanelRequest | null {
    return this.panel;
  }

  /** true si hay un menú (principal, pausa, muerte) a pantalla completa o la intro en marcha. */
  get menuOpen(): boolean {
    return this.menus.open || this.intro.playing;
  }

  /** La intro de partida nueva está en marcha. */
  get introPlaying(): boolean {
    return this.intro.playing;
  }

  /** Hay una transición de pantalla en marcha. */
  get transitioning(): boolean {
    return this.fx.active;
  }

  /**
   * Transición de pantalla completa: 'iris' (cabeza de gatito), 'fundido', 'sueno' o 'amanecer'.
   * `mid` corre con la pantalla tapada del todo (cambiar de partida o de pantalla).
   */
  transition(kind: TransitionKind, mid?: () => void): void {
    this.fx.run(kind, mid ?? null);
  }

  /** Partida nueva desde los menús: iris, partida y (salvo con `autostart` en la URL) la intro. */
  startNewGame(): void {
    if (this.fx.active) return;
    const intro = introWanted(typeof location !== 'undefined' ? location.search : '');
    this.fx.run('iris', () => {
      this.introNext = intro;
      try {
        this.ctx.newGame();
      } finally {
        this.introNext = false;
      }
      if (intro) this.playIntro();
    });
  }

  /** Intro de partida nueva sobre la partida recién creada (en pausa). Esc, Espacio o clic la saltan. */
  playIntro(): void {
    const ctx = this.ctx;
    if (ctx.mode !== 'play' || !ctx.sim.state.player.alive) return;
    this.closePanel();
    this.reader.hide();
    // La partida espera a que acabe la intro: el «Día 1» del HUD sale al final.
    this.hud.reset();
    ctx.paused = true;
    ctx.interaction?.hideViewModel();
    this.intro.play(ctx.sim, () => this.endIntro());
  }

  /** Salta la intro con un fundido a negro. */
  skipIntro(): void {
    if (!this.intro.playing || this.fx.current === 'fundido') return;
    // Si aún se está abriendo el iris de la partida nueva, se termina ya.
    if (this.fx.active) this.fx.finish();
    this.sfx('ui_ok');
    this.fx.run('fundido', () => this.endIntro(), { inDur: 0.35, hold: 0.05, outDur: 0.05 });
  }

  /** Fin de la intro (pantalla en negro): la partida arranca con el rótulo del primer día. */
  private endIntro(): void {
    this.intro.stop();
    if (this.ctx.mode === 'play') this.ctx.paused = false;
    this.hud.newDay(Math.floor(this.ctx.sim.state.time / 1440) + 1);
    this.fx.run('fundido', null, { inDur: 0, hold: 0.15, outDur: 0.9 });
  }

  openPanel(p: PanelRequest): void {
    const same = this.panel && JSON.stringify(this.panel) === JSON.stringify(p);
    if (!same) {
      this.ps = {};
      if (p.kind === 'inventory') this.ps.tab = p.tab ?? 'objetos';
    } else if (p.kind === 'inventory' && p.tab) this.ps.tab = p.tab;
    // Con una hoja en el lector, el Diario (J) se abre en el Cuaderno por esa hoja. Cualquier otro
    // panel retira el lector: no debe tapar sus botones (la hoja ya está en el Cuaderno).
    if (p.kind === 'inventory' && p.tab === 'diario' && this.reader.visible) {
      this.ps.diary = 'cuaderno';
      this.ps.page = this.reader.current;
      this.reader.hide();
    } else if (!same && this.reader.visible) this.reader.hide();
    else if (!same && p.kind === 'inventory' && p.tab === 'diario' && recentNewSpecies()) this.ps.diary = 'pecera';
    if (!this.panel) {
      this.sfx('ui_abrir');
      this.legendCounted = false;
      // Si el anterior aún sale, se va ya: el nuevo entra limpio.
      this.leaveLayer.textContent = '';
    }
    if (!same) this.setNav(null);
    // La tarjeta del pez o del tesoro no queda encima del panel (las de la cola esperan a cerrarlo).
    dismissCatchCards();
    this.panel = p;
    this.skipE = true;
    this.env.hover = null;
    this.tip.hide();
    this.renderPanelNow();
  }

  closePanel(): void {
    if (!this.panel) return;
    this.sfx('ui_cerrar');
    this.panel = null;
    this.ps = {};
    this.panelView = null;
    this.panelSwap = false;
    this.panelPaints = 0;
    this.env.hover = null;
    this.tip.hide();
    this.drag.cancel();
    this.setNav(null);
    this.tabIdx = -1;
    // Salida rápida: el panel deja el DOM virtual y se desliza fuera desde la capa de salida.
    const wrap = this.panelLayer.firstElementChild as HTMLElement | null;
    if (wrap && typeof window !== 'undefined') {
      this.panelLayer.removeChild(wrap);
      wrap.classList.add('pn-leaving');
      this.leaveLayer.textContent = '';
      this.leaveLayer.appendChild(wrap);
      window.setTimeout(() => {
        if (wrap.parentNode === this.leaveLayer) this.leaveLayer.removeChild(wrap);
      }, PANEL_LEAVE_MS);
    }
    patch(this.panelLayer, null);
    this.panelLayer.classList.remove('open');
  }

  setPrompt(p: PromptInfo | null): void {
    this.hud.setPrompt(p);
  }

  toast(text: string, kind: 'info' | 'good' | 'warn' | 'danger' = 'info'): void {
    // Fabricado o recibido que no cabe en la mochila: sin «(no cabía todo…)», la burbuja de la mochila.
    const over = kind === 'good' ? overflowThought(text) : null;
    if (over && this.ctx.interaction?.think) {
      this.ctx.interaction.think(over.thought);
      text = over.text;
    }
    // Mostrar, no decir: los fallos (paneles, estaciones, inventario) son una burbuja con icono, un
    // gesto y la ficha que falta temblando, no una frase en el carril (game/thought.ts).
    const th = kind === 'warn' ? thoughtForText(text) : null;
    if (th && this.ctx.interaction?.think) {
      this.ctx.interaction.think(th);
      return;
    }
    this.hud.toast(text, kind);
  }

  /**
   * Congela el carril de avisos durante un «momento» (captura, plano de cámara…): lo que no sea
   * peligro, lo recogido y los rótulos esperan sin caducar ni verse y salen después. 0 lo suelta.
   */
  holdToasts(seconds: number): void {
    this.hud.holdToasts(seconds);
  }

  /** El juego espera un clic para capturar el ratón: icono de ratón en el centro del HUD. */
  setAwaitingClick(on: boolean): void {
    this.hud.setAwaitingClick(on);
  }

  showMainMenu(): void {
    this.closePanel();
    this.menus.showMain();
  }

  showPauseMenu(): void {
    this.closePanel();
    this.menus.showPause();
  }

  showDeath(): void {
    this.closePanel();
    this.hud.clearToasts();
    this.menus.showDeath();
  }

  hideMenus(): void {
    this.menus.hide();
  }

  /** Reinicio tras nueva partida / carga. */
  reset(): void {
    if (this.intro.playing) this.intro.stop();
    this.wasSleeping = !!this.ctx.sim.state.player.sleeping;
    this.closePanel();
    this.hud.reset();
    this.tip.hide();
    this.drag.cancel();
    this.reader.hide();
    this.syncStory();
    this.progress.reset();
  }

  /**
   * Toma como vistas las hojas leídas y la llegada de la partida actual: al cargar una partida no
   * se abre el lector ni la pantalla de llegada por lo que ya pasó.
   */
  private syncStory(): void {
    const story = this.ctx.sim.state.story;
    this.seenPages = [...(story?.pages ?? [])];
    this.seenArrived = !!story?.arrived;
    this.arrivalPending = false;
  }

  /**
   * Pantalla de llegada a Puerto Esperanza (si ya se llegó). Pausa la partida, sale del modo
   * construcción y cierra el panel abierto; «Seguir navegando» (o Esc) la cierra.
   */
  showArrival(): boolean {
    const ctx = this.ctx;
    const sum = ctx.sim.arrivalSummary();
    if (!sum || !ctx.sim.state.player.alive || ctx.mode === 'menu' || ctx.mode === 'dead') return false;
    if (ctx.mode === 'build') ctx.setMode('play');
    this.closePanel();
    this.reader.hide();
    ctx.paused = true;
    // La celebración se ve sin la mano en primera persona delante (vuelve sola al seguir jugando).
    ctx.interaction?.hideViewModel();
    this.menus.showArrival((eventId) => {
      // El mercado del muelle: un evento de mercante normal.
      if (ctx.sim.state.events.active.some((e) => e.id === eventId)) this.openPanel({ kind: 'trade', eventId });
      else this.toast('El mercado del muelle ya ha cerrado', 'info');
    });
    return true;
  }

  private queueArrival(): void {
    if (!this.arrivalPending) this.arrivalWait = { delay: ARRIVAL_SCREEN_DELAY, indoor: 0, nudged: false };
    this.arrivalPending = true;
  }

  /** Lector de hojas y llegada: comprueba cada frame lo que ha cambiado en `state.story`. */
  private watchStory(): void {
    const ctx = this.ctx;
    const story = ctx.sim.state.story;
    const pages = story?.pages ?? [];
    if (pages.length !== this.seenPages.length || pages.some((n, i) => n !== this.seenPages[i])) {
      const fresh = newPages(this.seenPages, pages);
      this.seenPages = [...pages];
      const last = fresh[fresh.length - 1];
      if (last !== undefined && ctx.mode === 'play') {
        // Leída desde la mochila (o con el Cuaderno a la vista): el inventario pasa al Cuaderno del
        // Diario por esa hoja. Si no, el lector (con otro panel abierto, espera oculto a que se cierre).
        if (pageDestination(this.panel?.kind) === 'cuaderno') {
          this.ps.tab = 'diario';
          this.ps.diary = 'cuaderno';
          this.ps.page = last;
          this.renderPanelNow();
        } else this.reader.show(last);
      }
    }
    const arrived = !!story?.arrived;
    if (arrived && !this.seenArrived) this.queueArrival();
    this.seenArrived = arrived;
    if (this.arrivalPending && this.arrivalWait.delay <= 0 && !this.menuOpen && (ctx.mode === 'play' || ctx.mode === 'build') && ctx.sim.state.player.alive && !ctx.sim.state.player.sleeping) {
      this.arrivalPending = false;
      this.showArrival();
    }
  }

  update(dtReal: number): void {
    this.updateScale();
    const ctx = this.ctx;
    this.fx.update(dtReal);
    this.intro.update(dtReal);
    this.watchSleep();
    // Si el panel ya no tiene sentido (muerte, construcción, sueño), se cierra.
    if (this.panel && (ctx.mode !== 'play' || !ctx.sim.state.player.alive || ctx.sim.state.player.sleeping)) this.closePanel();
    // E cierra el panel (salvo en el frame en que se abrió).
    if (this.panel && !this.skipE && ctx.input.pressed('KeyE')) {
      ctx.input.consume('KeyE');
      this.closePanel();
    }
    this.skipE = false;

    if (this.panel) {
      this.panelTimer += dtReal;
      if (this.panelTimer >= PANEL_REFRESH) this.renderPanelNow();
    }
    this.placeCursor();
    // La espera solo corre mientras se ve la fiesta: despierto, sin pausa y al aire libre (o en el puente).
    if (this.arrivalPending && this.arrivalWait.delay > 0) {
      const p = ctx.sim.state.player;
      const running = !ctx.paused && !this.menuOpen && p.alive && !p.sleeping && (ctx.mode === 'play' || ctx.mode === 'build');
      const r = arrivalCountdown(this.arrivalWait, dtReal, { running, outdoors: ctx.mode === 'build' || seesCelebration(ctx.sim) });
      this.arrivalWait = { delay: r.delay, indoor: r.indoor, nudged: r.nudged };
      if (r.nudge) this.toast(ARRIVAL_NUDGE, 'good');
    }
    this.watchStory();
    // Bienvenida de Marina al empezar (la charla se abre sola) y gracias de los gatitos al pasar cerca.
    welcomeTick(this, ctx, dtReal);
    // Rango, logros y resumen del día: esperan a que no haya menú, transición ni modo construcción.
    const pl = ctx.sim.state.player;
    // Tarjeta del pez o del tesoro: cuenta en tiempo de juego y espera con un panel, un menú o la pausa.
    updateCatchCards(dtReal, { paused: this.panelOpen || this.menuOpen || ctx.paused });
    // `busy`: el revelado grande de lo fabricado está en pantalla (el sello espera a que se vaya).
    this.progress.update(dtReal, { blocked: this.menuOpen || this.fx.active || ctx.paused || ctx.mode !== 'play' || !pl.alive, sleeping: !!pl.sleeping, panelOpen: this.panelOpen, busy: !!this.hud.revealing });
    // La pantalla de llegada se ve sola, sobre la celebración: sin HUD ni avisos encima.
    this.hud.update(dtReal, { panelOpen: this.panelOpen, menuOpen: this.menuOpen, quiet: this.menus.screen === 'arrival' || this.intro.playing });
    this.reader.update(dtReal, { hidden: this.menuOpen || this.panelOpen || ctx.mode !== 'play' || !ctx.sim.state.player.alive });
    this.menus.update(dtReal);
    this.tip.update(dtReal);
    if (ctx.mode === 'menu') this.menuCamera(dtReal);
    else if (ctx.mode === 'play' && this.menus.screen?.startsWith('arrival')) this.arrivalCamera(dtReal);
    else this.arrivalShotTime = 0;
  }

  /**
   * Plano cinematográfico tras el menú principal: la cámara del jugador (que nadie mueve en el
   * modo menú) orbita despacio alrededor del barco, con el barco a la derecha del título.
   * Al empezar o cargar partida, el controlador del jugador vuelve a tomar la cámara.
   */
  private menuCamera(dt: number): void {
    this.menuTime += Math.min(0.1, Math.max(0, dt));
    const ship = this.ctx.sim.state.ship;
    const cx = (ship.length * CELL) / 2 - SHIP_ORIGIN_X;
    const r = Math.max(44, ship.length * CELL * 1.1);
    const a = 0.75 + this.menuTime * 0.03;
    // En la portada la cámara mira algo más arriba: el barco baja y el logo queda sobre el cielo.
    const title = this.menus.screen === 'title' ? 1 : 0;
    this.titleBlend += (title - this.titleBlend) * Math.min(1, Math.max(0, dt) * 1.8);
    const b = this.titleBlend;
    const far = { pos: { x: cx + Math.cos(a) * r, y: 10.5 + Math.sin(this.menuTime * 0.21) * 1.1, z: Math.sin(a) * r }, target: { x: cx, y: 3.2 + b * 6, z: 0 }, turn: 0.26 + b * 0.06 };
    // Portada: los gatitos, juntos en cubierta y en primer plano (con el logotipo encima); al pulsar
    // una tecla la cámara se aleja hasta el barco entero del menú.
    const tc = this.titleCatsFor(title === 1);
    if (!tc || b < 0.002) {
      this.placeCamera(far);
      return;
    }
    const sway = Math.sin(this.menuTime * 0.16) * 0.18;
    const dx = tc.dir.x * Math.cos(sway) - tc.dir.z * Math.sin(sway);
    const dz = tc.dir.x * Math.sin(sway) + tc.dir.z * Math.cos(sway);
    const near = {
      // De cerca y a la altura de sus ojos: las caras se ven bien y el logotipo queda sobre el cielo.
      pos: { x: tc.spot.x + dx * TITLE_DIST, y: tc.spot.y + 1.5 + Math.sin(this.menuTime * 0.4) * 0.05, z: tc.spot.z + dz * TITLE_DIST },
      target: { x: tc.spot.x, y: tc.spot.y + 1.5, z: tc.spot.z },
      turn: 0,
    };
    const k = b * b * (3 - 2 * b);
    const mix = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, z: p.z + (q.z - p.z) * k });
    this.placeCamera({ pos: mix(far.pos, near.pos), target: mix(far.target, near.target), turn: far.turn * (1 - k) });
  }

  /**
   * Corro de gatitos de la portada (solo en la portada del arranque, con la partida de fondo quieta).
   * Fuera de la portada, cada uno vuelve a su sitio.
   */
  private titleCatsFor(onTitle: boolean): { spot: { x: number; y: number; z: number }; dir: { x: number; z: number } } | null {
    const sim = this.ctx.sim;
    const tc = this.titleCats;
    if (tc && (tc.sim !== sim || (!onTitle && this.titleBlend < 0.01))) {
      if (tc.sim === sim) unstageCats(tc.staged);
      this.titleCats = null;
      if (this.ctx.npcView) this.ctx.npcView.greeting = false;
      return null;
    }
    if (tc) return tc;
    if (!onTitle || this.ctx.mode !== 'menu') return null;
    const g = groupSpot(sim, 7);
    if (!g) return null;
    const staged = stageCats(sim, g.spot, { x: g.spot.x + g.dir.x * 6.4, z: g.spot.z + g.dir.z * 6.4 });
    this.titleCats = { sim, staged, spot: g.spot, dir: g.dir };
    // Te reciben saludando con la pata, por turnos.
    if (this.ctx.npcView) this.ctx.npcView.greeting = true;
    return this.titleCats;
  }

  /**
   * Con la pantalla de llegada abierta (partida en pausa), la cámara del jugador hace el plano de
   * cortesía (`arrivalShot`): la fiesta se ve detrás de la pantalla aunque se abra con el jugador
   * a cubierto o mirando a una pared. Al cerrarla, el controlador del jugador vuelve a colocar la
   * cámara en su sitio (lo hace cada frame que no está en pausa).
   */
  private arrivalCamera(dt: number): void {
    this.arrivalShotTime += Math.min(0.1, Math.max(0, dt));
    this.placeCamera(arrivalShot(this.ctx.sim.state.ship.length, this.arrivalShotTime));
  }

  /** Fundido a negro con «Zzz» al dormirse y amanecer al despertar (no al morir ni al cargar). */
  private watchSleep(): void {
    const p = this.ctx.sim.state.player;
    const sl = !!p.sleeping;
    if (sl === this.wasSleeping) return;
    this.wasSleeping = sl;
    // Al despertar, la tarjeta del día (si pasó uno) sale tras el amanecer.
    if (!sl) this.progress.onWake();
    // Un parpadeo del foco de cámara no se come el fundido del sueño (run lo termina antes).
    if (!p.alive || (this.ctx.mode !== 'play' && this.ctx.mode !== 'build') || (this.fx.active && this.fx.current !== 'parpadeo')) return;
    this.fx.run(sl ? 'sueno' : 'amanecer');
    // Una nana muy bajita mientras se funde a negro al dormirse.
    if (sl) this.sfx('nana');
  }

  private placeCamera(shot: OrbitShot): void {
    const cam = this.ctx.player?.camera;
    if (!cam) return;
    const target = cam.position.clone().set(shot.target.x, shot.target.y, shot.target.z);
    // La cámara puede colgar del barco (tras una partida) o de nada (al arrancar el juego).
    cam.position.set(shot.pos.x, shot.pos.y, shot.pos.z);
    if (cam.parent) cam.parent.localToWorld(target);
    cam.lookAt(target);
    cam.rotateY(shot.turn);
  }

  /* ================================================================== */
  /* Interno                                                             */
  /* ================================================================== */

  private act(res: ActionResult | null | undefined, okKind: NotifyKind): boolean {
    if (!res) return false;
    if (!res.ok) this.sfx('ui_error');
    if (res.msg) this.toast(res.msg, res.ok ? okKind : 'warn');
    else if (!res.ok) this.toast('No se puede hacer eso ahora', 'warn');
    this.renderPanelNow();
    this.menus.refresh();
    return res.ok;
  }

  private onDrop(from: InvRef, fromSlot: number, to: InvRef, toSlot: number): void {
    const res = this.ctx.sim.moveItem(from, fromSlot, to, toSlot);
    if (res.ok) this.sfx('ui_mover');
    if (!res.ok || res.msg) this.act(res, 'info');
    else this.renderPanelNow();
  }

  /** Sonido de interfaz (sin posición): lo reproduce el área de audio si lo conoce. */
  private sfx(name: string, pitch?: number): void {
    this.ctx.bus.emit('sfx', pitch === undefined || pitch === 1 ? { name } : { name, pitch });
  }

  /* ------------------------------------------------------------------ */
  /* Cursor de selección y teclado dentro de los paneles                 */
  /* ------------------------------------------------------------------ */

  /**
   * «Tic» al mover el cursor por una lista: sube medio tono suave por cada puesto (1 + 0,03·índice,
   * hasta el 10.º), así se oye por dónde va la selección.
   */
  private hoverSfx(el?: Element | null): void {
    const now = performance.now();
    if (now - this.lastHoverSfx < HOVER_SFX_GAP) return;
    this.lastHoverSfx = now;
    let i = 0;
    if (el) {
      const items = this.navItems();
      i = Math.max(0, items.indexOf(el));
    }
    this.sfx('ui_hover', listPitch(i));
  }

  /** Conversación y timón llevan su propio cursor y teclado (área «foco»): ahí no se pinta el aro. */
  private ownKeys(): boolean {
    const k = this.panel?.kind;
    return k === 'npc' || k === 'helm';
  }

  private onPanelHover(e: MouseEvent): void {
    if (!this.panel || this.drag.active || this.ownKeys()) return;
    const t = e.target as Element | null;
    const over = t?.closest?.(PANEL_HOVER_SEL) ?? null;
    if (over !== this.lastHoverEl) {
      this.lastHoverEl = over;
      if (over && !over.matches(':disabled')) this.hoverSfx(over.closest(PANEL_NAV_SEL));
    }
    const nav = t?.closest?.(PANEL_NAV_SEL) ?? null;
    if (nav && nav !== this.navEl && nav.closest('.ui-panels .pn')) {
      this.setNav(nav);
      this.navByKey = false;
    }
  }

  /** Pone el cursor en `el` (o lo quita). Con el teclado, además, muestra su descripción emergente. */
  private setNav(el: Element | null, byKey = false): void {
    const prev = this.navEl;
    if (prev === el) return;
    prev?.classList.remove('nav-on');
    if (prev && this.navByKey && prev.isConnected) prev.dispatchEvent(new MouseEvent('mouseleave'));
    this.navEl = el;
    this.navByKey = byKey;
    if (!el) {
      this.cursor.classList.remove('on');
      return;
    }
    this.ringAway = false;
    el.classList.add('nav-on');
    // Recién puesto: el aro «salta» (clase que reinicia su animación de llegada).
    this.cursor.classList.remove('hop');
    void this.cursor.offsetWidth;
    this.cursor.classList.add('hop');
    // Con el teclado se comporta como pasar el ratón: descripción emergente y 1-8 a la barra rápida.
    if (byKey) el.dispatchEvent(new MouseEvent('mouseenter'));
    // En «Objetos», mover el cursor ya elige (como en consola): cambia la ficha de la derecha y no
    // sale el bocadillo encima de la rejilla.
    if (byKey && this.panel?.kind === 'inventory' && (this.ps.tab ?? 'objetos') === 'objetos' && el.matches('.inv-slot[data-inv="player"]')) {
      this.tip.hide();
      const i = Number((el as HTMLElement).dataset['slot']);
      const sel = el.classList.contains('empty') ? null : i;
      if (Number.isInteger(i) && (this.ps.sel ?? null) !== sel) {
        this.ps.sel = sel;
        this.renderPanelNow();
      }
    }
    // En las listas de recetas, mover el cursor ya elige la receta: su ficha cambia al momento.
    if (byKey && el.matches('.rc-row') && !el.classList.contains('sel')) {
      this.quietClick = true;
      try {
        (el as HTMLElement).click();
      } finally {
        this.quietClick = false;
      }
    }
  }

  /** Opciones visibles del panel abierto. */
  private navItems(): Element[] {
    const pn = this.panelLayer.querySelector('.pn');
    if (!pn) return [];
    return Array.from(pn.querySelectorAll(PANEL_NAV_SEL)).filter((el) => (el as HTMLElement).offsetParent !== null || el.getClientRects().length > 0);
  }

  /** Opción de partida al montar el panel: lo elegido, la acción principal o la primera. */
  private preferredNav(): Element | null {
    const items = this.navItems();
    const pick = (sel: string): Element | undefined => items.find((el) => el.matches(sel));
    return pick(SKILL_SEL) ?? pick('.rc-row.sel') ?? pick('.inv-slot.sel') ?? pick('.btn.primary:not(:disabled):not([aria-disabled="true"])') ?? pick('.inv-slot:not(.empty)') ?? items[0] ?? null;
  }

  private moveNav(dx: number, dy: number): void {
    const items = this.navItems();
    if (!items.length) return;
    const cur = this.navEl && this.navEl.isConnected && items.includes(this.navEl) ? this.navEl : null;
    if (!cur) {
      const first = this.preferredNav();
      this.setNav(first, true);
      this.hoverSfx(first);
      return;
    }
    const box = (el: Element): NavBox<Element> => {
      const r = el.getBoundingClientRect();
      return { el, l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const next = nextInDirection(
      box(cur),
      { dx, dy },
      items.filter((el) => el !== cur).map(box),
    );
    if (!next) {
      // Tope: el aro rebota contra el borde.
      this.cursor.classList.remove('bump');
      void this.cursor.offsetWidth;
      this.cursor.classList.add('bump');
      return;
    }
    this.setNav(next, true);
    (next as HTMLElement).scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    this.hoverSfx(next);
  }

  /** Intro/Espacio: la acción de la opción elegida (en una receta ya elegida, su acción principal). */
  private activateNav(): void {
    const el = this.navEl;
    if (!el || !el.isConnected) {
      this.setNav(this.preferredNav(), true);
      return;
    }
    let target: Element = el;
    if (el.matches('.rc-row.sel')) {
      // La receta queda elegida de verdad (no se cambia sola si se acaban sus ingredientes).
      (el as HTMLElement).click();
      const main = this.panelLayer.querySelector('.rd-actions .btn.primary');
      if (main) target = main;
    } else if (el.matches('.inv-slot.sel') && this.panel?.kind === 'inventory') {
      // La ranura ya elegida: su acción principal (comer, beber, llevar en la mano…); si no tiene,
      // el cursor salta a los botones de la ficha (barra rápida, dejar en el suelo).
      const use = this.panelLayer.querySelector('.it-actions .btn.primary:not(:disabled)');
      if (use) {
        this.pressFx(el);
        (use as HTMLElement).click();
        return;
      }
      const first = this.panelLayer.querySelector('.it-actions .btn:not(:disabled)');
      if (first) {
        this.setNav(first, true);
        this.hoverSfx(first);
        return;
      }
      this.sfx('ui_error');
      this.pressFx(el, true);
      return;
    }
    if (target.matches(':disabled')) {
      this.sfx('ui_error');
      this.pressFx(target, true);
      return;
    }
    this.pressFx(target, target.getAttribute('aria-disabled') === 'true');
    (target as HTMLElement).click();
  }

  /** Aplastamiento visible de lo pulsado con el teclado (y meneo si no se puede). */
  private pressFx(el: Element, denied = false): void {
    const cls = denied ? 'nav-deny' : 'nav-press';
    el.classList.remove(cls);
    void (el as HTMLElement).offsetWidth;
    el.classList.add(cls);
    window.setTimeout(() => el.classList.remove(cls), 260);
  }

  /** Q/E: lengüeta anterior o siguiente del panel (si tiene). */
  private switchTab(step: number): boolean {
    const tabs = Array.from(this.panelLayer.querySelectorAll('.pn .pn-tabs .tab')) as HTMLElement[];
    if (tabs.length < 2) return false;
    let i = tabs.findIndex((t) => t.classList.contains('active'));
    if (i < 0) i = 0;
    const next = tabs[(i + step + tabs.length) % tabs.length]!;
    // La lengüeta suena un poco más aguda hacia delante (E) que hacia atrás (Q).
    this.tabPitch = tabPitch(step);
    try {
      next.click();
    } finally {
      this.tabPitch = 1;
    }
    return true;
  }

  /** Teclas con un panel abierto. Devuelve true si la tecla era del panel (no llega al juego). */
  private panelKey(e: KeyboardEvent): boolean {
    if (this.ownKeys()) return false;
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) return false;
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    switch (e.code) {
      case 'ArrowUp':
      case 'KeyW':
        this.moveNav(0, -1);
        return true;
      case 'ArrowDown':
      case 'KeyS':
        this.moveNav(0, 1);
        return true;
      case 'ArrowLeft':
      case 'KeyA':
        this.moveNav(-1, 0);
        return true;
      case 'ArrowRight':
      case 'KeyD':
        this.moveNav(1, 0);
        return true;
      case 'Enter':
      case 'NumpadEnter':
      case 'Space':
        if (e.repeat) return true;
        this.activateNav();
        return true;
      case 'KeyQ':
        if (e.repeat) return true;
        return this.switchTab(-1);
      case 'KeyE':
        // Con lengüetas, E pasa a la siguiente; sin ellas, E cierra como siempre (en update).
        if (e.repeat) return this.panelLayer.querySelectorAll('.pn .pn-tabs .tab').length > 1;
        return this.switchTab(1);
      case 'KeyC':
      case 'KeyJ': {
        // En el inventario, C y J llevan a su pestaña; pulsadas en ella, cierran.
        if (this.panel?.kind !== 'inventory' || e.repeat) return false;
        const tab = e.code === 'KeyC' ? 'fabricar' : 'diario';
        if ((this.ps.tab ?? 'objetos') === tab) {
          this.closePanel();
          return true;
        }
        this.ps.tab = tab;
        this.tip.hide();
        this.sfx('ui_tab');
        this.renderPanelNow();
        return true;
      }
      default:
        return false;
    }
  }

  /** Coloca el aro de latón sobre la opción elegida (cada frame: sigue el desplazamiento de las listas). */
  private placeCursor(): void {
    const el = this.navEl;
    if (!this.panel || !el || this.ownKeys() || (this.ringAway && el.isConnected)) {
      if (this.cursor.classList.contains('on')) this.cursor.classList.remove('on');
      return;
    }
    if (!el.isConnected) {
      // El panel se montó de nuevo (otra pestaña): el cursor vuelve a lo elegido.
      this.navEl = null;
      this.setNav(this.preferredNav());
      return;
    }
    // Aparece el gesto de la estación («¡Dale la vuelta!», la barra del martillo): el aro salta a él,
    // para que Intro haga lo que pide el panel y no lo que estaba elegido antes (la leña).
    const skill = this.panelLayer.querySelector(SKILL_SEL);
    if (skill !== this.skillSeen) {
      this.skillSeen = skill;
      if (skill && skill !== el && this.navItems().includes(skill)) {
        this.setNav(skill);
        return;
      }
    }
    if (!el.classList.contains('nav-on')) el.classList.add('nav-on');
    if (performance.now() < this.cursorHold) {
      // El panel aún entra con muelle: el aro aparece cuando las ranuras ya están en su sitio.
      if (this.cursor.classList.contains('on')) this.cursor.classList.remove('on');
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      this.cursor.classList.remove('on');
      return;
    }
    const s = this.scale || 1;
    const pad = el.matches('.inv-slot') ? 5 : 4;
    const x = Math.round(r.left / s - pad);
    const y = Math.round(r.top / s - pad);
    const w = Math.round(r.width / s + pad * 2);
    const h2 = Math.round(r.height / s + pad * 2);
    const shape = el.matches('.inv-slot') ? 'slot' : el.matches('.rc-row') ? 'row' : 'btn';
    const key = `${x},${y},${w},${h2},${shape}`;
    const appearing = !this.cursor.classList.contains('on');
    if (key !== this.cursorKey || appearing) {
      this.cursorKey = key;
      // Al aparecer, en su sitio sin viajar desde la posición anterior (o desde la esquina).
      if (appearing) this.cursor.style.transition = 'none';
      this.cursor.style.transform = `translate(${x}px, ${y}px)`;
      this.cursor.style.width = `${w}px`;
      this.cursor.style.height = `${h2}px`;
      this.cursor.dataset['shape'] = shape;
    }
    if (appearing) {
      this.cursor.classList.add('on');
      void this.cursor.offsetWidth;
      this.cursor.style.transition = '';
    }
  }

  private renderPanelNow(): void {
    this.panelTimer = 0;
    const req = this.panel;
    if (!req) return;
    let view;
    try {
      view = renderPanel(this.env, req);
    } catch (err) {
      console.error('[UI] error al pintar el panel', err);
      view = null;
    }
    if (!view) {
      this.closePanel();
      return;
    }
    this.panelLayer.classList.add('open');
    // Al cambiar de pestaña (Objetos → Diario → Cuaderno…) el panel se monta entero otra vez, sin la
    // animación de entrada: reutilizar el mismo elemento con un contenido muy distinto dejaba sin
    // repintar parte de su fondo en Chromium.
    const viewKey = panelViewKey(req, this.ps);
    const mounted = viewKey !== this.panelView;
    if (mounted) {
      // La clase se queda mientras viva este elemento: quitarla relanzaría la animación de entrada.
      this.panelSwap = this.panelView !== null && this.panelView.split(':')[0] === req.kind;
      if (this.panelSwap) this.tip.hide();
      this.panelView = viewKey;
      this.panelPaints = 0;
    }
    const swapped = this.panelSwap;
    // Al segundo repintado (≈0,15 s después de montarlo) una clase sin efecto visible obliga a repintar
    // el panel entero: con mucho contenido nuevo, Chromium podía dejar sin pintar parte de su fondo.
    const settled = this.panelPaints++ > 0;
    // Leyendas de teclas: con el teclado (en los primeros usos) o tras pulsar «?»; con el ratón, el
    // marco va limpio.
    const legends = this.showLegends;
    if (legends && !this.legendsOn && !this.legendCounted) {
      this.legendCounted = true;
      writeLegendUses(++this.legendUses);
    }
    patch(
      this.panelLayer,
      h(
        'div',
        { key: 'wrap', class: 'pn-wrap' },
        h('div', {
          class: 'pn-backdrop interactive',
          onmousedown: (e: MouseEvent) => {
            if (e.target === e.currentTarget) this.closePanel();
          },
        }),
        h(
          'div',
          { key: `pn-${viewKey}`, class: cx('pn', 'interactive', `pn-${req.kind}`, swapped && 'pn-swap', settled && 'pn-settled', !legends && 'pn-quiet', view.cls), role: 'dialog', 'aria-label': view.title },
          h(
            'header',
            { class: 'pn-head' },
            view.glyph ? gl(view.glyph, 'gl pn-glyph') : null,
            h('div', { class: 'pn-titles' }, h('h2', { class: 'pn-title' }, view.title), view.subtitle ? h('div', { class: 'pn-sub' }, view.subtitle) : null),
            view.head ?? null,
            h(
              'button',
              { class: 'pn-close', type: 'button', 'data-tip': 'Cerrar · Esc', 'aria-label': 'Cerrar', onclick: () => this.closePanel() },
              kbd('Esc'),
              gl('close'),
            ),
          ),
          // Lengüetas de cuaderno con sus teclas Q/E a los lados.
          view.tabs
            ? h(
                'div',
                { class: 'pn-tabbar' },
                // Las teclas de las lengüetas también se pulsan con el ratón.
                h('span', { class: 'pn-tabkey', 'data-tip': 'Anterior · Q', onclick: () => this.switchTab(-1) }, legends ? kbd('Q') : gl('chevron-left')),
                view.tabs,
                h('span', { class: 'pn-tabkey', 'data-tip': 'Siguiente · E', onclick: () => this.switchTab(1) }, legends ? kbd('E') : gl('chevron-right')),
              )
            : null,
          h('div', { class: 'pn-body' }, view.body),
          view.foot ? h('footer', { class: 'pn-foot' }, view.foot) : null,
          // Botones de consola en el canto del marco: cómo se elige y se acepta, sin frases (solo en
          // los primeros usos o con «?»; si no, una «?» pequeña que las enseña).
          legends
            ? h('div', { class: 'pn-prompts', 'aria-hidden': 'true' }, h('span', { class: 'pp' }, kbd('WASD'), 'Elegir'), h('span', { class: 'pp' }, kbd('Intro'), 'Aceptar'), h('span', { class: 'pp' }, kbd('Esc'), 'Salir'))
            : h('button', { type: 'button', class: 'pn-legend-q', 'data-tip': 'Teclas · ?', 'aria-label': 'Ver las teclas', onclick: () => this.toggleLegends() }, '?'),
        ),
      ),
    );
    if (mounted) this.afterMount(swapped);
    else if (!this.navEl && !this.ownKeys()) this.setNav(this.preferredNav());
  }

  /**
   * Recién montado el panel (o una pestaña nueva): sentido del deslizamiento de la lengüeta y
   * cursor sobre lo elegido.
   */
  private afterMount(swapped: boolean): void {
    const pn = this.panelLayer.querySelector('.pn') as HTMLElement | null;
    if (!pn) return;
    const tabs = Array.from(pn.querySelectorAll('.pn-tabs .tab'));
    const idx = tabs.findIndex((t) => t.classList.contains('active'));
    if (swapped && idx >= 0 && this.tabIdx >= 0 && idx !== this.tabIdx) pn.dataset['dir'] = idx > this.tabIdx ? 'next' : 'prev';
    this.tabIdx = idx;
    // Recién abierto: espera a que el marco y las ranuras aterricen; al cambiar de pestaña, menos.
    this.cursorHold = performance.now() + (swapped ? 200 : 340);
    this.navEl = null;
    this.setNav(this.ownKeys() ? null : this.preferredNav());
  }

  private onKey(e: KeyboardEvent): void {
    // La intro se salta con Esc, Espacio o Intro; durante una transición de menú no se acepta nada.
    if (this.intro.onKey(e) || (this.fx.active && this.menuOpen && this.fx.current !== 'sueno' && this.fx.current !== 'amanecer')) {
      e.preventDefault?.();
      this.ctx.input.consume(e.code);
      return;
    }
    if (this.menus.onKey(e)) {
      this.ctx.input.consume(e.code);
      return;
    }
    // F1: ocultar o volver a mostrar los consejos del tutorial (sin necesidad de ratón).
    if (e.code === 'F1' && !e.repeat && (this.ctx.mode === 'play' || this.ctx.mode === 'build') && !this.menuOpen) {
      e.preventDefault();
      this.toggleTutorial();
      return;
    }
    // «?» con un panel abierto: leyendas de teclas.
    if (this.panel && !this.menuOpen && e.key === '?' && !e.repeat) {
      e.preventDefault();
      this.toggleLegends();
      return;
    }
    // Panel abierto: flechas/WASD mueven el cursor, Intro/Espacio aceptan, Q/E cambian de lengüeta.
    if (this.panel && !this.menuOpen && this.ctx.mode === 'play' && this.panelKey(e)) {
      e.preventDefault();
      this.ctx.input.consume(e.code);
      this.setInputMode(true);
      return;
    }
    // Con un panel abierto y el ratón sobre una ranura del jugador, 1-8 la lleva a la barra rápida.
    if (this.panel && /^Digit[1-8]$/.test(e.code)) {
      const hv = this.env.hover;
      if (hv && hv.ref.kind === 'player') {
        const to = Number(e.code.slice(5)) - 1;
        if (to !== hv.slot) {
          const res = this.ctx.sim.moveItem({ kind: 'player' }, hv.slot, { kind: 'player' }, to);
          if (!res.ok) this.act(res, 'info');
          else {
            this.env.hover = { ref: hv.ref, slot: to };
            this.renderPanelNow();
          }
        }
      }
    }
  }

  /**
   * ¿Se ven las leyendas de teclas de los paneles? Pedidas con «?», o navegando con el teclado en los
   * primeros usos. Con el ratón no salen. Si esta apertura ya contó como uno de esos usos, la leyenda
   * sigue hasta cerrar (si no, en el último uso salía un instante y se iba en el siguiente repintado).
   */
  get showLegends(): boolean {
    return this.legendsOn || (this.kbdNav && (this.legendCounted || this.legendUses <= LEGEND_FIRST_USES));
  }

  /** Modo de entrada actual de los paneles (pruebas y capturas). */
  get inputMode(): 'teclado' | 'raton' {
    return this.kbdNav ? 'teclado' : 'raton';
  }

  /** Cambia entre modo teclado y modo ratón; con un panel abierto, la leyenda aparece o se va. */
  setInputMode(kbd: boolean): void {
    if (this.kbdNav === kbd) return;
    this.kbdNav = kbd;
    if (kbd) this.kbdMouseAt = { ...this.mouseAt };
    this.root.classList.toggle('ui-kbd', kbd);
    this.ringAway = !kbd;
    if (!kbd) this.cursor.classList.remove('on');
    if (this.panel) this.renderPanelNow();
  }

  /** «?»: enseña u oculta las leyendas de teclas de los paneles. */
  toggleLegends(): void {
    this.legendsOn = !this.legendsOn;
    if (!this.legendsOn && this.legendUses <= LEGEND_FIRST_USES) {
      // Ocultarlas a mano cuenta como ya aprendidas.
      this.legendUses = LEGEND_FIRST_USES + 1;
      writeLegendUses(this.legendUses);
    }
    this.sfx('ui_tab');
    this.renderPanelNow();
  }

  /** Oculta o muestra los consejos (estado de la partida y ajuste global). */
  private toggleTutorial(): void {
    const sim = this.ctx.sim;
    const visible = this.ctx.settings.tutorial && !sim.state.tutorial.dismissed;
    if (visible) {
      dismissTutorial(sim);
      this.hud.toast('Consejos ocultos. F1 los vuelve a mostrar', 'info', 'consejos');
    } else {
      resumeTutorial(sim);
      if (!this.ctx.settings.tutorial) {
        this.ctx.settings.tutorial = true;
        this.ctx.saveSettings();
      }
      this.hud.toast('Consejos activados. F1 los oculta', 'info', 'consejos');
    }
  }

  /** Escala de la interfaz según el tamaño de la ventana (1 a 1280×720, ~1,3 a 1920×1080). */
  private updateScale(): void {
    const w = window.innerWidth;
    const hgt = window.innerHeight;
    const key = `${w}x${hgt}`;
    if (key === this.lastSize) return;
    this.lastSize = key;
    const base = Math.min(w / 1280, hgt / 720);
    const s = Math.max(0.72, Math.min(1.6, 1 + (base - 1) * 0.62));
    this.scale = Math.round(s * 100) / 100;
    // Con `zoom` estandarizado (Chromium 128+, Firefox 126+), los porcentajes de la capa se
    // resuelven en píxeles visuales: la capa ocupa el 100 % y solo su contenido se escala.
    for (const el of [this.layer, this.overLayer]) el.style.setProperty('zoom', String(this.scale));
    this.tip.scale = this.scale;
    this.drag.scale = this.scale;
  }

  /** Para depuración y pruebas: clave del inventario bajo el cursor. */
  get hoverKey(): string | null {
    return this.env.hover ? `${refKey(this.env.hover.ref)}#${this.env.hover.slot}` : null;
  }
}

/**
 * Clave de la vista de un panel: el tipo y, en el inventario, la pestaña y la vista del Diario.
 * Cambia al cambiar de pestaña (y entonces el panel se monta de nuevo); no cambia al repintar.
 */
export function panelViewKey(req: PanelRequest, ps: PanelState): string {
  if (req.kind === 'inventory') return `${req.kind}:${ps.tab ?? 'objetos'}:${ps.tab === 'diario' ? (ps.diary ?? 'log') : ''}`;
  // Cada estación se monta aparte (pasar de la cocina al banco entra con su muelle) y, en las que
  // tienen lengüetas (la cocina: Cocinar / Despensa y fogón), cada lengüeta se monta y se desliza.
  if (req.kind === 'station') return `station:${req.moduleId}${ps.tab && ps.tab !== 'fabricar' ? `:${ps.tab}` : ''}`;
  return req.kind;
}
