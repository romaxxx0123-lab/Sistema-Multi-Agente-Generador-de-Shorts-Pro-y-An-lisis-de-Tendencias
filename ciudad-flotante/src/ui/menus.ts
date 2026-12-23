/**
 * MENÚS de juego a pantalla completa (área menús):
 *  - portada «Pulsa cualquier tecla» (logo con letras que caen, olas y el barquito meciéndose sobre
 *    el plano orbital del barco) y menú principal (Continuar, Nueva partida, Cargar, Ajustes,
 *    Controles);
 *  - pausa (opciones a la izquierda y una postal con el estado de la travesía a la derecha);
 *  - muerte, llegada a Puerto Esperanza (story.ts `arrivalView`) y sus tableros: guardar, cargar,
 *    ajustes con lengüetas (Juego, Imagen, Sonido, Controles), salir y nueva partida.
 *
 * Todo son listas de opciones grandes con un cursor de zarpa que salta a la elegida. Teclado:
 * ↑/↓ (o W/S, Tab) eligen, ←/→ (o A/D) cambian el valor de un ajuste, Intro/Espacio aceptan, Q/E
 * cambian de lengüeta y Esc vuelve. El ratón elige al pasar por encima y acepta con un clic.
 * Sonidos de interfaz por el bus (`sfx`): ui_hover, ui_ok, ui_tab, ui_pop, ui_mover, ui_swoosh,
 * ui_cerrar y ui_error.
 */
import type { GameContext } from '../game/context';
import { DEFAULT_SETTINGS, type Quality, type Settings } from '../game/types';
import { STORY_PAGES } from '../data/story';
import { slotName, type SaveSlotInfo } from '../sim/save';
import { dayOf, clockText } from '../sim/time';
import { currentTutorial, restartTutorial, resumeTutorial, TUTORIAL_CORE } from '../sim/tutorial';
import { currentRegion } from '../sim/voyage';
import type { UiEnv } from './env';
import { realDate } from './fmt';
import { WEATHER_GLYPH } from './icons';
import { latestPlayableSave, sortedSaves } from './model';
import { listPitch, tabPitch } from './pitch';
import type { TransitionKind } from './transition';
import { cx, h, patch, type VInput, type VNode } from './vdom';
import { arrivalView } from './story';
import { gl, kbd } from './widgets';
import { rankPostal } from './panels/achievements';

type Root = 'title' | 'main' | 'pause' | 'death' | 'arrival';
type Sub = 'settings' | 'controls' | 'load' | 'save' | 'quit' | 'new';
export type SettingsTab = 'juego' | 'imagen' | 'sonido' | 'controles';

/** Versión que se ve en la esquina del menú principal. */
export const GAME_VERSION = 'v0.8';

const MANUAL_SLOTS = ['manual', 'manual2', 'manual3'];
const TABS: { id: SettingsTab; label: string; glyph: string }[] = [
  { id: 'juego', label: 'Juego', glyph: 'star' },
  { id: 'imagen', label: 'Imagen', glyph: 'eye' },
  { id: 'sonido', label: 'Sonido', glyph: 'radio' },
  { id: 'controles', label: 'Controles', glyph: 'keyboard' },
];

/** Una opción navegable de la pantalla actual. */
export interface MenuOpt {
  key: string;
  label: string;
  disabled?: boolean;
  /** Intro, Espacio o clic. */
  act?: () => void;
  /** ← (ajustes). */
  left?: () => void;
  /** → (ajustes). */
  right?: () => void;
}

/** Enganches con la interfaz (transiciones y partida nueva con intro). Por defecto, sin efectos. */
export interface MenuHooks {
  transition(kind: TransitionKind, mid: () => void): void;
  newGame(): void;
}

/** Ajustes con deslizador: rango y paso del teclado. */
const RANGES: Record<'sensitivity' | 'fov' | 'volume' | 'cameraMotion' | 'musicVolume', { min: number; max: number; step: number; key: number; fmt: (v: number) => string; scale: number }> = {
  sensitivity: { min: 0.5, max: 6, step: 0.1, key: 0.2, fmt: (v) => v.toFixed(1), scale: 1 },
  fov: { min: 55, max: 100, step: 1, key: 3, fmt: (v) => `${Math.round(v)}°`, scale: 1 },
  cameraMotion: { min: 0, max: 1, step: 0.05, key: 0.1, fmt: (v) => `${Math.round(v * 100)} %`, scale: 100 },
  volume: { min: 0, max: 1, step: 0.01, key: 0.05, fmt: (v) => `${Math.round(v * 100)} %`, scale: 100 },
  musicVolume: { min: 0, max: 1, step: 0.01, key: 0.05, fmt: (v) => `${Math.round(v * 100)} %`, scale: 100 },
};

export class Menus {
  readonly el: HTMLElement;
  private root: Root | null = null;
  private sub: Sub | null = null;
  private confirm: string | null = null;
  private timer = 0;
  private saves: SaveSlotInfo[] | null = null;
  /** Pantalla de llegada: qué hacer con «Ir al mercado del muelle». */
  private onMarket: ((eventId: number) => void) | null = null;
  /** Se navega con el teclado: el foco del documento sigue a la opción elegida. */
  private kbNav = false;
  /** Ya se pasó la portada «Pulsa cualquier tecla» (al volver de una partida no sale). */
  private pastTitle = false;
  /** Opciones de la pantalla pintada (en orden) y la elegida. */
  private opts: MenuOpt[] = [];
  private sel = 0;
  /** Opción elegida por pantalla (al volver de un tablero, la zarpa vuelve a donde estaba). */
  private readonly selBy = new Map<string, number>();
  /** Lengüeta de los ajustes. */
  private tab: SettingsTab = 'juego';
  private lastHover = -1e9;
  /**
   * Foto desenfocada del mundo para el fondo de la pausa (se toma una vez, justo después de un
   * dibujado): el fondo queda quieto y desenfocado sin filtros que se recalculen cada frame.
   */
  private snap: string | null = null;
  private snapWanted = false;
  /** Ranura recién guardada (sello «¡Guardado!» en su fila hasta cerrar el tablero). */
  private justSaved: { slot: string; n: number } | null = null;
  hooks: MenuHooks;

  constructor(
    layer: HTMLElement,
    private readonly ctx: GameContext,
    private readonly env: UiEnv,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'ui-menus';
    layer.appendChild(this.el);
    // Con el ratón ya no se navega con el teclado (no se mueve el foco por sorpresa).
    this.el.addEventListener?.('mousedown', () => (this.kbNav = false), true);
    // Salir de pantalla completa con Esc (lo hace el navegador): el interruptor se pone al día.
    document.addEventListener?.('fullscreenchange', () => {
      if (this.root) this.refresh();
    });
    this.hooks = {
      transition: (_kind, mid) => mid(),
      newGame: () => this.ctx.newGame(),
    };
  }

  get open(): boolean {
    return this.root !== null;
  }

  /** Pantalla actual (para pruebas): 'main', 'pause/settings'… */
  get screen(): string | null {
    return this.root ? (this.sub ? `${this.root}/${this.sub}` : this.root) : null;
  }

  /** Opciones de la pantalla actual (pruebas). */
  get options(): string[] {
    return this.opts.map((o) => o.label);
  }

  /** Texto de la opción elegida (pruebas). */
  get selected(): string | null {
    return this.opts[this.sel]?.label ?? null;
  }

  /** Lengüeta abierta de los ajustes. */
  get settingsTab(): SettingsTab {
    return this.tab;
  }

  showMain(): void {
    this.go(this.pastTitle ? 'main' : 'title');
  }

  showPause(): void {
    this.go('pause');
  }

  showDeath(): void {
    this.go('death');
  }

  /** Pantalla de llegada a Puerto Esperanza. `onMarket` abre el comercio con el mercado del muelle. */
  showArrival(onMarket: (eventId: number) => void): void {
    this.onMarket = onMarket;
    this.go('arrival');
  }

  /** Abre una subpantalla (depuración y pruebas). */
  showSub(sub: Sub): void {
    if (!this.root) return;
    if (this.root === 'title') this.root = 'main';
    if (sub === 'controls') this.tab = 'controles';
    else if (sub === 'settings' && this.tab === 'controles') this.tab = 'juego';
    this.openSub(sub, false);
  }

  hide(): void {
    this.root = null;
    this.sub = null;
    this.confirm = null;
    this.opts = [];
    patch(this.el, null);
    this.el.classList.remove('open');
  }

  private go(root: Root): void {
    if (root === 'pause') this.sfx('ui_abrir');
    this.snap = null;
    this.snapWanted = root === 'pause';
    this.root = root;
    this.sub = null;
    this.confirm = null;
    // Cada vez que se abre una pantalla raíz, la zarpa empieza en la primera opción.
    this.sel = -1;
    this.selBy.delete(this.screenKey());
    this.refresh(true);
  }

  private screenKey(): string {
    const tabbed = this.sub === 'settings' || this.sub === 'controls';
    return `${this.root}/${this.sub ?? ''}${tabbed ? `:${this.tab}` : ''}${this.confirm ? '?' : ''}`;
  }

  private sfx(name: string, pitch?: number): void {
    this.ctx.bus?.emit('sfx', pitch === undefined || pitch === 1 ? { name } : { name, pitch });
  }

  /* ================================================================== */
  /* Teclado y selección                                                 */
  /* ================================================================== */

  /**
   * Teclado de los menús. Devuelve true si consumió la tecla (entonces el juego no la ve). En la
   * pausa sin tablero, Esc no se consume: el juego la usa para reanudar.
   */
  onKey(e: KeyboardEvent): boolean {
    if (!this.root) return false;
    const code = e.code;
    if (this.root === 'title') {
      if (/^(F\d+|Meta|Alt|Control|Shift|OS)/.test(code)) return false;
      e.preventDefault();
      if (!e.repeat) this.pressStart();
      return true;
    }
    const tabbed = this.sub === 'settings' || this.sub === 'controls';
    if (code === 'Tab' || code === 'ArrowDown' || code === 'ArrowUp' || code === 'KeyW' || code === 'KeyS') {
      e.preventDefault();
      this.kbNav = true;
      this.moveSel(code === 'ArrowUp' || code === 'KeyW' || (code === 'Tab' && e.shiftKey) ? -1 : 1);
      return true;
    }
    if (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'KeyA' || code === 'KeyD') {
      const o = this.opts[this.sel];
      const fn = code === 'ArrowLeft' || code === 'KeyA' ? o?.left : o?.right;
      if (!fn) return code.startsWith('Arrow');
      e.preventDefault();
      this.kbNav = true;
      fn();
      return true;
    }
    if (tabbed && (code === 'KeyQ' || code === 'KeyE')) {
      e.preventDefault();
      this.kbNav = true;
      this.switchTab(code === 'KeyQ' ? -1 : 1);
      return true;
    }
    if (code === 'Space' || code === 'Enter' || code === 'NumpadEnter') {
      if (!this.opts.length) return false;
      e.preventDefault();
      this.kbNav = true;
      if (!e.repeat) this.activate(this.sel);
      return true;
    }
    if ((code === 'Delete' || code === 'KeyX') && this.sub === 'load' && !this.confirm) {
      const info = this.list[this.sel];
      if (info) {
        this.setConfirm(`del:${info.slot}`);
        return true;
      }
    }
    if (code !== 'Escape') return false;
    return this.back();
  }

  /** Esc o «Volver»: cierra la pregunta, el tablero o (en la muerte y el menú) nada. */
  private back(): boolean {
    if (this.confirm) {
      this.confirm = null;
      this.sfx('ui_cerrar');
      this.refresh();
      return true;
    }
    if (this.sub) {
      this.sub = null;
      this.sfx('ui_cerrar');
      this.sel = this.selBy.get(this.screenKey()) ?? -1;
      this.refresh();
      return true;
    }
    return false;
  }

  /** Portada → menú principal. */
  pressStart(): void {
    if (this.root !== 'title') return;
    this.pastTitle = true;
    this.sfx('ui_ok');
    this.root = 'main';
    this.sel = -1;
    this.refresh(true);
  }

  private firstEnabled(from: number, dir: 1 | -1): number {
    const n = this.opts.length;
    if (from < 0 && this.sel < 0) from = dir > 0 ? 0 : n - 1;
    for (let k = 0; k < n; k++) {
      const i = (((from + dir * k) % n) + n) % n;
      if (!this.opts[i]!.disabled) return i;
    }
    return -1;
  }

  /** Mueve la zarpa a la opción siguiente (1) o anterior (−1), saltando las desactivadas. */
  moveSel(dir: 1 | -1): void {
    if (!this.opts.length) return;
    const next = this.firstEnabled(this.sel + dir, dir);
    if (next < 0 || next === this.sel) return;
    this.select(next);
  }

  private select(i: number): void {
    if (i === this.sel || !this.opts[i] || this.opts[i]!.disabled) return;
    this.sel = i;
    this.selBy.set(this.screenKey(), i);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastHover > 70) {
      this.lastHover = now;
      this.sfx('ui_hover', listPitch(i));
    }
    this.refresh();
  }

  private activate(i: number): void {
    const o = this.opts[i];
    if (!o) return;
    if (o.disabled) {
      this.sfx('ui_error');
      return;
    }
    if (i !== this.sel) {
      this.sel = i;
      this.selBy.set(this.screenKey(), i);
    }
    if (o.act) {
      this.sfx('ui_ok');
      o.act();
    } else o.right?.();
  }

  private switchTab(dir: 1 | -1): void {
    const i = TABS.findIndex((t) => t.id === this.tab);
    this.setTab(TABS[(i + dir + TABS.length) % TABS.length]!.id, dir);
  }

  private setTab(t: SettingsTab, dir = 1): void {
    if (t === this.tab) return;
    this.tab = t;
    this.sfx('ui_tab', tabPitch(dir));
    this.sel = this.selBy.get(this.screenKey()) ?? -1;
    this.refresh();
  }

  /** Elementos del menú que pueden recibir el foco, en orden de lectura. */
  focusables(): HTMLElement[] {
    const list = Array.from(this.el.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])'));
    return list.filter((el) => !(el as HTMLButtonElement).disabled && el.offsetParent !== null);
  }

  /** Lleva la zarpa a la opción siguiente (1) o anterior (−1). */
  moveFocus(dir: 1 | -1): void {
    this.moveSel(dir);
  }

  update(dt: number): void {
    if (!this.root) return;
    // La UI se actualiza justo después de dibujar el mundo: es el momento de copiar el lienzo.
    if (this.snapWanted && this.root === 'pause') {
      this.snapWanted = false;
      this.snap = this.takeSnapshot();
      if (this.snap) this.refresh();
    }
    // La lista de guardados solo se relee al cambiar de pantalla o tras guardar/borrar
    // (leerla obliga a abrir cada partida del almacenamiento local).
    this.timer += dt;
    if (this.timer > 5) this.refresh();
  }

  /** Repinta el menú. `reload` vuelve a leer la lista de partidas guardadas. */
  refresh(reload = false): void {
    this.timer = 0;
    if (!this.root) return;
    if (reload || this.saves === null) {
      try {
        this.saves = sortedSaves(this.ctx.listSaves());
      } catch {
        this.saves = [];
      }
    }
    this.el.classList.add('open');
    this.opts = [];
    let tree = this.render();
    // La opción elegida tiene que existir y estar activa (la lista cambia al guardar o borrar).
    if (this.opts.length && (!this.opts[this.sel] || this.opts[this.sel]!.disabled)) {
      const fixed = this.firstEnabled(Math.max(0, Math.min(this.sel, this.opts.length - 1)), 1);
      if (fixed !== this.sel) {
        this.sel = fixed;
        this.opts = [];
        tree = this.render();
      }
    }
    patch(this.el, tree);
    // Con el teclado, el foco del documento acompaña a la zarpa (lectores de pantalla).
    if (this.kbNav && typeof document !== 'undefined') {
      const nodes = (typeof this.el.querySelectorAll === 'function' ? Array.from(this.el.querySelectorAll('[data-opt]')) : []) as HTMLElement[];
      const target = nodes.find((n) => n.getAttribute('data-opt') === String(this.sel));
      if (target && document.activeElement !== target) target.focus?.();
    }
  }

  private get list(): SaveSlotInfo[] {
    return this.saves ?? [];
  }

  /** Copia pequeña y desenfocada del lienzo 3D (data URL), o null si no se puede. */
  private takeSnapshot(): string | null {
    try {
      const src = this.ctx.renderer?.canvas;
      if (!src || !src.width || !src.height || typeof document === 'undefined') return null;
      const w = Math.max(1, Math.round(src.width / 5));
      const hh = Math.max(1, Math.round(src.height / 5));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = hh;
      const g = c.getContext('2d');
      if (!g) return null;
      g.filter = 'blur(2px) saturate(0.85)';
      g.drawImage(src, 0, 0, w, hh);
      return c.toDataURL('image/jpeg', 0.82);
    } catch {
      return null;
    }
  }

  /* ================================================================== */
  /* Piezas                                                              */
  /* ================================================================== */

  /** Registra una opción y devuelve su índice. */
  private reg(o: MenuOpt): number {
    this.opts.push(o);
    return this.opts.length - 1;
  }

  /** Lista de opciones grandes con la zarpa (menú principal, pausa, muerte, preguntas). */
  private bigList(items: (MenuOpt & { glyph: string; sub?: VInput; tone?: 'go' | 'danger' })[], cls = ''): VNode {
    const idx = items.map((o) => this.reg(o));
    const selRow = idx.indexOf(this.sel);
    return h(
      'nav',
      { key: `list-${cls || 'main'}`, class: cx('gm-list', cls), style: { '--sel': String(Math.max(0, selRow)) }, role: 'menu' },
      h('i', { key: 'paw', class: cx('gm-paw', selRow < 0 && 'hidden'), 'aria-hidden': 'true' }, h('i', { class: 'gm-paw-i', html: PAW_SVG })),
      items.map((o, k) => {
        const i = idx[k]!;
        return h(
          'button',
          {
            key: o.key,
            type: 'button',
            role: 'menuitem',
            'data-opt': String(i),
            class: cx('gm-opt', i === this.sel && 'sel', o.disabled && 'off', o.tone && `tone-${o.tone}`),
            'aria-disabled': o.disabled ? 'true' : false,
            style: { '--i': String(k) },
            onmouseenter: () => this.select(i),
            onclick: () => this.activate(i),
          },
          // Solo el texto: los medallones de color con icono parecían emojis (lo pidió la dueña).
          h('span', { class: 'gm-label' }, o.label),
          o.sub ? h('small', { class: 'gm-sub' }, o.sub) : null,
        );
      }),
    );
  }

  /** Tablero de madera con hoja de lona (subpantallas). */
  private board(key: string, glyphName: string, title: string, body: VInput, foot?: VInput | null, cls = ''): VNode {
    // Las preguntas ya tienen su opción «Volver» o «Cancelar» (y Esc): sin pie.
    const ask = cls.includes('gm-ask-board');
    return h(
      'section',
      { key: `board-${key}`, class: cx('gm-board', cls), role: 'dialog', 'aria-label': title },
      h('header', { class: 'gm-board-title' }, gl(glyphName, 'gl gm-board-ico'), h('h2', null, title)),
      body,
      ask
        ? null
        : h(
            'footer',
            { class: 'gm-board-foot' },
            foot ?? null,
            h('button', { type: 'button', class: 'gm-back', onclick: () => this.back() }, kbd('Esc'), h('span', null, 'Volver')),
          ),
    );
  }

  /** Pista de teclas al pie de un tablero. */
  private hints(...pairs: [string, string][]): VNode {
    return h('div', { class: 'gm-hints' }, pairs.map(([k, t], i) => h('span', { key: `h${i}`, class: 'gm-hint' }, keyCap(k), t)));
  }

  /** Fila de tablero (ajustes, partidas): uniforme para que la zarpa salte entre filas. */
  private rows(key: string, rows: { opt: MenuOpt; body: VInput; cls?: string }[]): VNode {
    const idx = rows.map((r) => this.reg(r.opt));
    const selRow = idx.indexOf(this.sel);
    return h(
      'div',
      { key: `rows-${key}`, class: 'gm-rows', style: { '--sel': String(Math.max(0, selRow)) }, role: 'menu' },
      h('i', { key: 'paw', class: cx('gm-paw small', selRow < 0 && 'hidden'), 'aria-hidden': 'true' }, h('i', { class: 'gm-paw-i', html: PAW_SVG })),
      rows.map((r, k) => {
        const i = idx[k]!;
        return h(
          'div',
          {
            key: r.opt.key,
            class: cx('gm-row', i === this.sel && 'sel', r.opt.disabled && 'off', r.cls),
            'data-opt': String(i),
            tabindex: '-1',
            role: 'menuitem',
            'aria-label': r.opt.label,
            style: { '--i': String(k) },
            onmouseenter: () => this.select(i),
            onclick: (e: MouseEvent) => {
              // Los controles de dentro (flechas, deslizador, interruptor) ya hacen lo suyo.
              const t = e.target as Element | null;
              if (t?.closest?.('button, input')) return;
              if (r.opt.act || r.opt.disabled) this.activate(i);
            },
          },
          r.body,
        );
      }),
    );
  }

  /* ================================================================== */
  /* Pintado                                                             */
  /* ================================================================== */

  private render(): VNode {
    switch (this.root) {
      case 'title':
      case 'main':
        return this.frontScreen();
      case 'pause':
        return this.pauseScreen();
      case 'arrival':
        return this.arrivalScreen();
      default:
        return this.deathScreen();
    }
  }

  private subBoard(): VNode | null {
    switch (this.sub) {
      case 'settings':
      case 'controls':
        return this.settingsBoard();
      case 'load':
        return this.loadBoard();
      case 'save':
        return this.saveBoard();
      case 'quit':
        return this.quitBoard();
      case 'new':
        return this.newBoard();
      default:
        return null;
    }
  }

  /* ---------------- Portada y menú principal ---------------- */

  private frontScreen(): VNode {
    const title = this.root === 'title';
    const latest = latestPlayableSave(this.list);
    const board = title ? null : this.subBoard();
    return h(
      'div',
      {
        key: 'front',
        class: cx('menu-screen gm-front interactive', title ? 'is-title' : 'is-main', board && 'has-board'),
        onclick: title ? () => this.pressStart() : null,
      },
      h('div', { key: 'shade', class: 'gm-shade' }),
      logo(),
      title
        ? h('div', { key: 'press', class: 'gm-press' }, h('i', { class: 'gm-press-paw', html: PAW_SVG }), h('span', { class: 'gm-press-t' }, 'Pulsa cualquier tecla'))
        : board
          ? null
          : this.bigList([
              ...(latest
                ? [{ key: 'cont', label: 'Continuar', glyph: 'play', tone: 'go' as const, sub: latest.label, act: () => this.load(latest.slot) }]
                : []),
              {
                key: 'new',
                label: 'Nueva partida',
                glyph: 'ship',
                tone: latest ? undefined : ('go' as const),
                act: () => {
                  if (latest) this.openSub('new');
                  else this.hooks.newGame();
                },
              },
              { key: 'load', label: 'Cargar partida', glyph: 'folder', disabled: this.list.length === 0, act: () => this.openSub('load') },
              { key: 'set', label: 'Ajustes', glyph: 'gear', act: () => this.openSettings('juego') },
              { key: 'ctl', label: 'Controles', glyph: 'keyboard', act: () => this.openSettings('controles') },
            ]),
      board ? h('div', { key: 'board-wrap', class: 'gm-board-wrap' }, board) : null,
      title || board ? null : h('div', { key: 'keys', class: 'gm-keys' }, this.hints(['↑↓', 'Elegir'], ['Intro', 'Aceptar'])),
      h('div', { key: 'ver', class: 'gm-version' }, GAME_VERSION),
    );
  }

  private openSettings(tab: SettingsTab): void {
    this.tab = tab;
    this.openSub(tab === 'controles' ? 'controls' : 'settings');
  }

  private newBoard(): VNode {
    return this.board(
      'new',
      'ship',
      '¿Nueva travesía?',
      h('div', { class: 'gm-sheet gm-ask' }, h('p', { class: 'gm-ask-note' }, gl('save'), 'Tus partidas guardadas no se tocan'), this.bigList([
        { key: 'go', label: 'Empezar', glyph: 'play', tone: 'go', act: () => this.hooks.newGame() },
        { key: 'no', label: 'Volver', glyph: 'back', act: () => this.back() },
      ], 'gm-ask-list')),
      null,
      'gm-ask-board',
    );
  }

  /* ---------------- Pausa ---------------- */

  private pauseScreen(): VNode {
    const board = this.subBoard();
    return h(
      'div',
      { key: 'pause', class: cx('menu-screen gm-pause interactive', board && 'has-board') },
      this.snap ? h('div', { key: 'snap', class: 'gm-snap', style: { 'background-image': `url(${this.snap})` } }) : null,
      h('div', { key: 'blur', class: cx('menu-blur gm-pause-blur', this.snap && 'on-snap') }),
      board
        ? h('div', { key: 'board-wrap', class: 'gm-board-wrap center' }, board)
        : [
            h(
              'div',
              { key: 'side', class: 'gm-pause-side' },
              h('h1', { class: 'gm-pause-title' }, letters('Pausa')),
              this.bigList([
                { key: 'resume', label: 'Continuar', glyph: 'play', tone: 'go', sub: kbd('Esc'), act: () => this.resume() },
                { key: 'save', label: 'Guardar partida', glyph: 'save', act: () => this.openSub('save') },
                { key: 'load', label: 'Cargar partida', glyph: 'folder', disabled: this.list.length === 0, act: () => this.openSub('load') },
                { key: 'set', label: 'Ajustes', glyph: 'gear', act: () => this.openSettings('juego') },
                { key: 'ctl', label: 'Controles', glyph: 'keyboard', act: () => this.openSettings('controles') },
                // Guía del tutorial: encenderla o saltarla, y repetirla desde el principio.
                { key: 'guide', label: `Guía: ${this.tipsOn() ? 'Sí' : 'No'}`, glyph: 'compass', act: () => this.setTips(!this.tipsOn()) },
                { key: 'retut', label: 'Repetir tutorial', glyph: 'swap', act: () => this.repeatTutorial() },
                { key: 'quit', label: 'Salir al menú principal', glyph: 'exit', act: () => this.openSub('quit') },
              ]),
            ),
            this.postcard(),
            this.firstSteps(),
            h('div', { key: 'keys', class: 'gm-keys' }, this.hints(['↑↓', 'Elegir'], ['Intro', 'Aceptar'], ['Esc', 'Seguir'])),
          ],
    );
  }

  /** «Repetir tutorial»: los pasos vuelven a empezar (sin azar) y se sigue jugando con la guía. */
  private repeatTutorial(): void {
    restartTutorial(this.ctx.sim);
    if (!this.ctx.settings.tutorial) this.set('tutorial', true);
    this.resume();
  }

  /** Tarjeta «Primeros pasos» (pausa): el recorrido del tutorial con sus palomitas. */
  private firstSteps(): VNode | null {
    const st = this.ctx.sim?.state;
    if (!st?.tutorial) return null;
    const done = st.tutorial.done;
    if (TUTORIAL_CORE.every((id) => done.includes(id))) return null;
    let now: string | null = null;
    try {
      now = currentTutorial(this.ctx.sim)?.id ?? null;
    } catch {
      now = null;
    }
    const NAMES: Record<string, string> = {
      mover: 'Muévete',
      gancho: 'Rescata restos',
      fabricar: 'Fabrica una caña',
      pescar: 'Pesca',
      cocinar: 'Cocina',
      comer: 'Come',
      construir: 'Construye',
      dormir: 'Duerme',
    };
    return h(
      'aside',
      { key: 'first-steps', class: 'gm-postcard gm-first-steps', 'aria-label': 'Primeros pasos' },
      h('div', { class: 'fs-title' }, gl('flag', 'gl'), 'Primeros pasos'),
      h(
        'ul',
        { class: 'tut-steps' },
        TUTORIAL_CORE.map((id) => {
          const ok = done.includes(id);
          return h('li', { key: id, class: cx(ok && 'ok', !ok && id === now && 'now') }, h('i', { class: 'tk' }, ok ? gl('check', 'gl') : null), h('span', null, NAMES[id] ?? id));
        }),
      ),
    );
  }

  /** Postal con el estado de la travesía (pausa). */
  private postcard(): VNode {
    const sim = this.ctx.sim;
    const st = sim.state;
    let region = '';
    try {
      region = currentRegion(sim).name;
    } catch {
      region = '';
    }
    const pages = st.story?.pages?.length ?? 0;
    const wx = WEATHER_GLYPH[st.weather?.kind ?? ''] ?? 'sun';
    const cell = (glyphName: string, value: string, label: string): VNode => h('div', { class: 'pc-cell' }, gl(glyphName, 'gl pc-ico'), h('b', null, value), h('span', null, label));
    return h(
      'aside',
      { key: 'postcard', class: 'gm-postcard', 'aria-label': 'Estado de la travesía' },
      h('div', { class: 'pc-stamp' }, gl('anchor', 'gl')),
      h('div', { class: 'pc-day' }, h('b', null, `Día ${dayOf(st.time)}`), h('span', { class: 'pc-clock' }, gl(wx, 'gl'), clockText(st.time))),
      region ? h('div', { class: 'pc-region' }, gl('compass', 'gl'), region) : null,
      typeof sim.rank === 'function' ? rankPostal(sim) : null,
      h(
        'div',
        { class: 'pc-grid' },
        cell('people', String(st.npcs.length), 'habitantes'),
        cell('waves', String(Math.round(st.voyage.distance)), 'millas'),
        cell('page', `${pages}/${STORY_PAGES.length}`, 'hojas'),
        cell('hammer', String(st.ship.modules.length), 'módulos'),
      ),
    );
  }

  private resume(): void {
    this.ctx.paused = false;
    this.hide();
  }

  /* ---------------- Llegada a Puerto Esperanza ---------------- */

  private arrivalScreen(): VNode {
    const sim = this.ctx.sim;
    const sum = sim.arrivalSummary();
    const onContinue = (): void => this.resume();
    const onMarket = (id: number): void => {
      this.resume();
      this.onMarket?.(id);
    };
    const market = sum?.marketEventId ?? null;
    // Opciones con la zarpa (teclado: ↑↓ e Intro; Esc sigue navegando).
    const options = sum
      ? this.bigList(
          [
            { key: 'seguir', label: 'Seguir navegando', glyph: 'ship', tone: 'go', act: onContinue },
            ...(market !== null ? [{ key: 'mercado', label: 'Ir al mercado del muelle', glyph: 'swap', act: () => onMarket(market) }] : []),
          ],
          'gm-arr-list',
        )
      : null;
    return h(
      'div',
      { key: 'arrival', class: 'menu-screen menu-arrival interactive' },
      h('div', { class: 'arrival-shade' }),
      h(
        'div',
        { class: 'arrival-wrap' },
        sum
          ? arrivalView(sim, sum, { onContinue, onMarket }, options)
          : this.board('arrival', 'lighthouse', 'Puerto Esperanza', h('div', { class: 'gm-sheet' }, 'Aún no habéis llegado.'), null, 'gm-ask-board'),
      ),
    );
  }

  private quitBoard(): VNode {
    return this.board(
      'quit',
      'exit',
      '¿Salir al menú?',
      h('div', { class: 'gm-sheet gm-ask' }, h('p', { class: 'gm-ask-note warn' }, gl('alert'), 'Lo no guardado se pierde'), this.bigList([
        { key: 'save', label: 'Guardar y salir', glyph: 'save', tone: 'go', act: () => this.quitToMenu(true) },
        { key: 'nosave', label: 'Salir sin guardar', glyph: 'exit', tone: 'danger', act: () => this.quitToMenu(false) },
        { key: 'no', label: 'Volver', glyph: 'back', act: () => this.back() },
      ], 'gm-ask-list')),
      null,
      'gm-ask-board',
    );
  }

  private quitToMenu(save: boolean): void {
    this.hooks.transition('iris', () => {
      if (save) this.ctx.saveGame('auto');
      this.ctx.paused = false;
      this.ctx.setMode('menu');
      this.showMain();
    });
  }

  /* ---------------- Muerte ---------------- */

  private deathScreen(): VNode {
    const st = this.ctx.sim.state;
    const p = st.player;
    const days = p.stats.daysSurvived;
    const latest = latestPlayableSave(this.list);
    const board = this.subBoard();
    const s = p.stats;
    // Solo lo conseguido (sin «0 días» ni «0 peces»): las millas y la tripulación, siempre.
    const stat = (glyphName: string, v: string | number, label: string): VNode | null =>
      v === 0 ? null : h('div', { class: 'ds-stat' }, gl(glyphName, 'gl'), h('b', null, String(v)), h('span', null, label));
    return h(
      'div',
      { key: 'death', class: cx('menu-screen gm-death interactive', board && 'has-board') },
      h('div', { key: 'shade', class: 'death-shade gm-death-shade' }),
      board
        ? h('div', { key: 'board-wrap', class: 'gm-board-wrap center' }, board)
        : h(
            'div',
            { key: 'center', class: 'gm-death-center' },
            h('div', { class: 'gm-skull', html: SKULL_SVG }),
            h('h1', { class: 'gm-death-title', 'aria-label': 'Has muerto' }, letters('Has muerto')),
            h('p', { class: 'gm-death-cause' }, p.deathCause ?? 'El mar se cobró su precio'),
            h(
              'div',
              { class: 'gm-death-stats' },
              stat('sun', days, days === 1 ? 'día' : 'días'),
              stat('waves', `${Math.round(st.voyage.distance)}`, 'millas'),
              stat('hammer', s.itemsCrafted, 'fabricados'),
              stat('lifebuoy', s.debrisCollected, 'rescatados'),
              stat('fish', s.fishCaught, 'peces'),
              stat('people', st.npcs.length, 'habitantes'),
            ),
            this.bigList(
              [
                ...(latest ? [{ key: 'last', label: 'Cargar la última', glyph: 'folder', tone: 'go' as const, sub: latest.label, act: () => this.load(latest.slot) }] : []),
                { key: 'new', label: 'Nueva partida', glyph: 'ship', tone: latest ? undefined : ('go' as const), act: () => this.hooks.newGame() },
                ...(this.list.length > 1 ? [{ key: 'other', label: 'Cargar otra', glyph: 'folder', act: () => this.openSub('load') }] : []),
                {
                  key: 'menu',
                  label: 'Menú principal',
                  glyph: 'exit',
                  act: () =>
                    this.hooks.transition('iris', () => {
                      this.ctx.setMode('menu');
                      this.showMain();
                    }),
                },
              ],
              'gm-death-list',
            ),
          ),
    );
  }

  /* ---------------- Guardar / cargar ---------------- */

  private openSub(sub: Sub, sound = true): void {
    this.sub = sub;
    this.confirm = null;
    this.justSaved = null;
    if (sound) this.sfx('ui_swoosh');
    this.sel = this.selBy.get(this.screenKey()) ?? -1;
    this.refresh(true);
  }

  private load(slot: string): void {
    this.hooks.transition('iris', () => {
      const ok = this.ctx.loadGame(slot);
      if (!ok) {
        this.sfx('ui_error');
        this.env.toast?.('No se pudo cargar la partida', 'danger');
      }
    });
  }

  private saveBoard(): VNode {
    const bySlot = new Map(this.list.map((s) => [s.slot, s]));
    const ask = this.confirm?.startsWith('save:') ? this.confirm.slice(5) : null;
    if (ask) {
      return this.board(
        'save-ask',
        'save',
        '¿Sobrescribir?',
        h('div', { class: 'gm-sheet gm-ask' }, h('p', { class: 'gm-ask-note' }, gl('save'), slotName(ask)), this.bigList([
          { key: 'yes', label: 'Sobrescribir', glyph: 'save', tone: 'go', act: () => this.doSave(ask) },
          { key: 'no', label: 'Cancelar', glyph: 'back', act: () => this.back() },
        ], 'gm-ask-list')),
        null,
        'gm-ask-board',
      );
    }
    return this.board(
      'save',
      'save',
      'Guardar partida',
      h(
        'div',
        { class: 'gm-sheet' },
        this.rows(
          'save',
          MANUAL_SLOTS.map((slot) => {
            const info = bySlot.get(slot);
            return {
              opt: { key: slot, label: slotName(slot), act: () => (info ? this.setConfirm(`save:${slot}`) : this.doSave(slot)) },
              cls: cx('gm-save', !info && 'empty'),
              body: [
                gl(info ? 'save' : 'plus', 'gl gm-save-ico'),
                h('div', { class: 'gm-save-info' }, h('b', null, slotName(slot)), h('small', null, info ? `${info.label} · ${realDate(info.savedAt)}` : 'Vacía')),
                // Recién guardada: el sello ocupa el sitio de la acción.
                this.justSaved?.slot === slot
                  ? h('span', { key: `stamp-${this.justSaved.n}`, class: 'gm-stamp' }, gl('check', 'gl'), '¡Guardado!')
                  : h('span', { key: 'act', class: 'gm-row-act' }, info ? 'Sobrescribir' : 'Guardar'),
              ],
            };
          }),
        ),
      ),
      this.hints(['Intro', 'Guardar']),
    );
  }

  private doSave(slot: string): void {
    this.ctx.saveGame(slot);
    this.justSaved = { slot, n: (this.justSaved?.n ?? 0) + 1 };
    this.confirm = null;
    this.sfx('ui_pop');
    this.refresh(true);
  }

  private setConfirm(c: string | null): void {
    this.confirm = c;
    this.sel = -1;
    this.sfx(c ? 'ui_swoosh' : 'ui_cerrar');
    this.refresh();
  }

  private loadBoard(): VNode {
    const ask = this.confirm?.startsWith('del:') ? this.confirm.slice(4) : null;
    if (ask) {
      const info = this.list.find((s) => s.slot === ask);
      return this.board(
        'del-ask',
        'trash',
        '¿Borrar partida?',
        h('div', { class: 'gm-sheet gm-ask' }, h('p', { class: 'gm-ask-note warn' }, gl('alert'), info ? `${info.slotName ?? slotName(info.slot)} · para siempre` : 'Para siempre'), this.bigList([
          { key: 'no', label: 'Cancelar', glyph: 'back', act: () => this.back() },
          { key: 'yes', label: 'Borrar', glyph: 'trash', tone: 'danger', act: () => this.doDelete(ask) },
        ], 'gm-ask-list')),
        null,
        'gm-ask-board',
      );
    }
    return this.board(
      'load',
      'folder',
      'Cargar partida',
      h(
        'div',
        { class: 'gm-sheet' },
        this.list.length
          ? this.rows(
              'load',
              this.list.map((info) => {
                const dead = info.alive === false;
                return {
                  opt: { key: info.slot, label: info.slotName ?? slotName(info.slot), disabled: !!info.corrupt, act: () => this.load(info.slot) },
                  cls: cx('gm-save', info.corrupt && 'corrupt'),
                  body: [
                    gl(info.corrupt ? 'alert' : dead ? 'skull' : info.slot === 'auto' ? 'clock' : 'save', 'gl gm-save-ico'),
                    h('div', { class: 'gm-save-info' }, h('b', null, info.slotName ?? slotName(info.slot)), h('small', null, info.corrupt ? 'Dañada' : `${info.label}${dead ? ' · muerto' : ''} · ${realDate(info.savedAt)}`)),
                    h(
                      'button',
                      {
                        type: 'button',
                        class: 'gm-trash',
                        title: 'Borrar',
                        'aria-label': 'Borrar',
                        onclick: (e: MouseEvent) => {
                          e.stopPropagation();
                          this.setConfirm(`del:${info.slot}`);
                        },
                      },
                      gl('trash'),
                    ),
                  ],
                };
              }),
            )
          : h('p', { class: 'gm-empty' }, gl('folder'), 'Sin partidas'),
      ),
      this.hints(['Intro', 'Cargar'], ['X', 'Borrar']),
    );
  }

  private doDelete(slot: string): void {
    this.ctx.deleteSave(slot);
    this.confirm = null;
    this.sfx('ui_pop');
    this.env.toast?.('Partida borrada', 'info');
    this.refresh(true);
  }

  /* ---------------- Ajustes ---------------- */

  private set<K extends keyof Settings>(k: K, v: Settings[K]): void {
    this.ctx.settings[k] = v;
    // La perspectiva es la preferencia del jugador (V también la cambia): se aplica ya.
    if (k === 'perspective' && this.ctx.player) this.ctx.player.perspective = v as Settings['perspective'];
    this.ctx.saveSettings();
    this.refresh();
  }

  /** Cambia un ajuste numérico con las flechas (paso del teclado, dentro de su rango). */
  nudge(k: keyof typeof RANGES, dir: 1 | -1): void {
    const r = RANGES[k];
    const cur = this.ctx.settings[k];
    const next = Math.round(Math.max(r.min, Math.min(r.max, cur + dir * r.key)) * 1000) / 1000;
    if (next === cur) {
      this.sfx('ui_error');
      return;
    }
    this.sfx('ui_mover');
    this.set(k, next);
  }

  /**
   * Restablece los ajustes. La perspectiva también se aplica al jugador (como al elegirla), para
   * que el control «Cámara» y la cámara real no queden distintos; y, en pausa, los consejos ocultos
   * con la X o F1 vuelven a verse (el valor por defecto es verlos).
   */
  /** ¿Está el juego a pantalla completa? (la del navegador con F11 no cuenta: no se puede quitar desde aquí) */
  private fullscreenOn(): boolean {
    return typeof document !== 'undefined' && !!document.fullscreenElement;
  }

  /** Pantalla completa de verdad (sin barras del navegador). Si el navegador no deja, suena el error. */
  private setFullscreen(on: boolean): void {
    if (typeof document === 'undefined') return;
    const done = () => this.refresh();
    const fail = () => {
      this.sfx('ui_error');
      this.refresh();
    };
    try {
      const p = on ? document.documentElement.requestFullscreen?.() : document.fullscreenElement ? document.exitFullscreen?.() : undefined;
      if (p) p.then(done, fail);
      else if (on) fail();
    } catch {
      fail();
    }
  }

  resetSettings(): void {
    Object.assign(this.ctx.settings, DEFAULT_SETTINGS);
    if (this.ctx.player) this.ctx.player.perspective = this.ctx.settings.perspective;
    if (this.ctx.settings.tutorial && this.tipsHiddenInGame()) resumeTutorial(this.ctx.sim);
    this.ctx.saveSettings();
    this.refresh();
  }

  /**
   * ¿Se han ocultado los consejos en la partida en curso (X del recuadro o F1)? Solo en pausa: en el
   * menú principal la partida de fondo no es la que se va a jugar y solo cuenta el ajuste.
   */
  private tipsHiddenInGame(): boolean {
    return this.root === 'pause' && !!this.ctx.sim?.state.tutorial.dismissed;
  }

  /**
   * El interruptor «Consejos» refleja si se ven (como F1, `UI.toggleTutorial`): el ajuste y no
   * haberlos ocultado en esta partida. Encenderlo los recupera de un solo clic; apagarlo los quita
   * en todas las partidas.
   */
  private tipsOn(): boolean {
    return !!this.ctx.settings.tutorial && !this.tipsHiddenInGame();
  }

  private setTips(on: boolean): void {
    if (on && this.tipsHiddenInGame()) resumeTutorial(this.ctx.sim);
    this.set('tutorial', on);
  }

  /**
   * ¿Hay que recargar para que la calidad elegida quede completa? (el suavizado de bordes solo se
   * fija al crear el contexto WebGL: `Renderer.needsReloadFor`).
   */
  qualityNeedsReload(): boolean {
    try {
      return !!this.ctx.renderer?.needsReloadFor?.(this.ctx.settings.quality);
    } catch {
      return false;
    }
  }

  /** Guarda (si hay partida en marcha) y recarga la página para aplicar el suavizado de bordes. */
  private reloadForQuality(): void {
    if (this.root === 'pause' && this.ctx.sim.state.player.alive) this.ctx.saveGame('auto');
    location.reload();
  }

  private settingsBoard(): VNode {
    const tab = this.tab;
    const tabs = h(
      'div',
      { class: 'gm-tabs', role: 'tablist' },
      h('span', { class: 'gm-tab-key' }, kbd('Q')),
      TABS.map((t) =>
        h(
          'button',
          {
            key: t.id,
            type: 'button',
            role: 'tab',
            'aria-selected': t.id === tab ? 'true' : 'false',
            class: cx('gm-tab', t.id === tab && 'on'),
            onclick: () => this.setTab(t.id),
          },
          gl(t.glyph, 'gl'),
          h('span', null, t.label),
        ),
      ),
      h('span', { class: 'gm-tab-key' }, kbd('E')),
    );
    const body = tab === 'controles' ? this.controlsSheet() : h('div', { key: `sheet-${tab}`, class: 'gm-sheet gm-set-sheet' }, this.rows(`set-${tab}`, this.settingRows(tab)));
    return this.board(
      'settings',
      'gear',
      'Ajustes',
      [tabs, body],
      tab === 'controles' ? this.hints(['Q', ''], ['E', 'Lengüetas']) : this.hints(['↑↓', 'Elegir'], ['←→', 'Cambiar'], ['Q', ''], ['E', 'Lengüetas']),
      cx('gm-settings', `tab-${tab}`),
    );
  }

  private settingRows(tab: SettingsTab): { opt: MenuOpt; body: VInput; cls?: string }[] {
    const s = this.ctx.settings;
    const slider = (k: keyof typeof RANGES, label: string, glyphName: string): { opt: MenuOpt; body: VInput } => {
      const r = RANGES[k];
      return {
        opt: { key: k, label, left: () => this.nudge(k, -1), right: () => this.nudge(k, 1) },
        body: [
          h('span', { class: 'gm-set-label' }, glyphName === 'note' ? h('span', { class: 'gl', html: NOTE_SVG }) : gl(glyphName, 'gl'), label),
          h(
            'div',
            { class: 'gm-set-val gm-slider' },
            h('button', { type: 'button', class: 'gm-chev', 'aria-label': `${label}: menos`, onclick: () => this.nudge(k, -1) }, '‹'),
            h('input', {
              type: 'range',
              min: r.min * r.scale,
              max: r.max * r.scale,
              step: r.step * r.scale,
              value: String(s[k] * r.scale),
              'aria-label': label,
              oninput: (e: Event) => {
                const v = Number((e.target as HTMLInputElement).value) / r.scale;
                this.ctx.settings[k] = v;
                this.ctx.saveSettings();
                const out = (e.target as HTMLElement).parentElement?.querySelector('output');
                if (out) out.textContent = r.fmt(v);
              },
              onchange: () => {
                this.sfx('ui_mover');
                this.refresh();
              },
            }),
            h('output', null, r.fmt(s[k])),
            h('button', { type: 'button', class: 'gm-chev', 'aria-label': `${label}: más`, onclick: () => this.nudge(k, 1) }, '›'),
          ),
        ],
      };
    };
    const toggle = (label: string, glyphName: string, on: boolean, setv: (v: boolean) => void): { opt: MenuOpt; body: VInput } => {
      const flip = () => {
        this.sfx('ui_pop');
        setv(!on);
      };
      return {
        opt: { key: label, label, act: flip, left: () => on && flip(), right: () => !on && flip() },
        body: [
          h('span', { class: 'gm-set-label' }, glyphName === 'full' ? h('span', { class: 'gl', html: FULL_SVG }) : gl(glyphName, 'gl'), label),
          h(
            'div',
            { class: 'gm-set-val' },
            h('button', { type: 'button', class: cx('switch gm-switch', on && 'on'), role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': label, onclick: flip }, h('i')),
            h('span', { key: on ? 'si' : 'no', class: cx('gm-switch-t', on && 'on') }, on ? 'Sí' : 'No'),
          ),
        ],
      };
    };
    const choice = <T extends string>(label: string, glyphName: string, options: [T, string][], cur: T, setv: (v: T) => void, extra?: VInput): { opt: MenuOpt; body: VInput } => {
      const i = Math.max(0, options.findIndex(([v]) => v === cur));
      const go = (d: 1 | -1) => {
        const j = i + d;
        if (j < 0 || j >= options.length) {
          this.sfx('ui_error');
          return;
        }
        this.sfx('ui_pop');
        setv(options[j]![0]);
      };
      return {
        opt: { key: label, label, left: () => go(-1), right: () => go(1), act: () => (i + 1 < options.length ? go(1) : (this.sfx('ui_pop'), setv(options[0]![0]))) },
        body: [
          h('span', { class: 'gm-set-label' }, gl(glyphName, 'gl'), label),
          h(
            'div',
            { class: 'gm-set-val gm-choice' },
            extra ?? null,
            h('button', { type: 'button', class: 'gm-chev', disabled: i === 0, 'aria-label': `${label}: anterior`, onclick: () => go(-1) }, '‹'),
            // La clave cambia con el valor: el nuevo valor entra con un saltito.
            h('b', { key: `v-${cur}`, class: 'gm-choice-v' }, options[i]![1]),
            h('span', { class: 'gm-dots' }, options.map(([v]) => h('i', { key: v, class: v === cur ? 'on' : '' }))),
            h('button', { type: 'button', class: 'gm-chev', disabled: i === options.length - 1, 'aria-label': `${label}: siguiente`, onclick: () => go(1) }, '›'),
          ),
        ],
      };
    };
    const reset = {
      opt: { key: 'reset', label: 'Valores por defecto', act: () => this.resetSettings() },
      cls: 'gm-row-action',
      body: [h('span', { class: 'gm-set-label' }, gl('swap', 'gl'), 'Valores por defecto')],
    };
    if (tab === 'imagen') {
      const reload = this.qualityNeedsReload();
      return [
        choice<Quality>('Calidad', 'star', [['baja', 'Baja'], ['media', 'Media'], ['alta', 'Alta']], s.quality, (v) => this.set('quality', v),
          reload
            ? h('button', { type: 'button', class: 'gm-reload', title: this.root === 'pause' ? 'Guarda y recarga para el suavizado de bordes' : 'Recarga para el suavizado de bordes', onclick: () => this.reloadForQuality() }, gl('swap', 'gl'), 'Recargar')
            : null),
        toggle('Pantalla completa', 'full', this.fullscreenOn(), (v) => this.setFullscreen(v)),
        slider('fov', 'Campo de visión', 'eye'),
        toggle('Mostrar FPS', 'speed', s.showFps, (v) => this.set('showFps', v)),
        reset,
      ];
    }
    if (tab === 'sonido') {
      return [slider('volume', 'Volumen', 'radio'), slider('musicVolume', 'Música', 'note'), reset];
    }
    return [
      toggle('Consejos', 'info', this.tipsOn(), (v) => this.setTips(v)),
      choice<'first' | 'third'>('Cámara', 'eye', [['first', '1.ª persona'], ['third', '3.ª persona']], s.perspective, (v) => this.set('perspective', v)),
      slider('sensitivity', 'Sensibilidad', 'hand'),
      toggle('Invertir eje Y', 'swap', s.invertY, (v) => this.set('invertY', v)),
      slider('cameraMotion', 'Balanceo', 'waves'),
      reset,
    ];
  }

  /* ---------------- Controles ---------------- */

  /** Tabla ilustrada de teclas (lengüeta Controles). */
  private controlsSheet(): VNode {
    const keycap = (k: string, wide = false): VNode => h('span', { class: cx('gm-key', wide && 'wide') }, k);
    const row = (keys: VInput, glyphName: string, text: string): VNode => h('div', { class: 'gm-ctl' }, h('span', { class: 'gm-ctl-keys' }, keys), gl(glyphName, 'gl gm-ctl-ico'), h('span', { class: 'gm-ctl-t' }, text));
    const group = (title: string, glyphName: string, rows: VNode[]): VNode => h('div', { class: 'gm-ctl-group' }, h('h3', null, gl(glyphName, 'gl'), title), rows);
    return h(
      'div',
      { key: 'sheet-controles', class: 'gm-sheet gm-ctl-sheet' },
      group('Moverse', 'person', [
        row([keycap('W'), keycap('A'), keycap('S'), keycap('D')], 'person', 'Andar'),
        row(keycap('Mayús', true), 'speed', 'Correr'),
        row(keycap('Espacio', true), 'arrow', 'Saltar'),
        row(keycap('Ratón', true), 'eye', 'Mirar'),
        row(keycap('V'), 'swap', 'Cámara'),
      ]),
      group('Hacer', 'hand', [
        row(keycap('E'), 'hand', 'Usar · hablar'),
        row(keycap('Clic', true), 'hammer', 'Herramienta'),
        row([keycap('F'), keycap('Clic der.', true)], 'food', 'Comer · beber'),
        row(keycap('R'), 'wrench', 'Reparar'),
        row([keycap('1 – 8')], 'bag', 'Barra rápida'),
      ]),
      group('Paneles', 'book', [
        row([keycap('Tab'), keycap('I')], 'bag', 'Mochila'),
        row(keycap('C'), 'gear', 'Fabricar'),
        row(keycap('J'), 'book', 'Diario'),
        row(keycap('B'), 'hammer', 'Construir'),
        row(keycap('Esc'), 'anchor', 'Pausa'),
      ]),
      group('Mochila', 'box', [
        row(keycap('Arrastrar', true), 'swap', 'Mover'),
        row(keycap('Clic der.', true), 'hand', 'Usar'),
        row(keycap('Mantener', true), 'hand', 'De una en una'),
        row([keycap('Mayús', true), keycap('Clic', true)], 'box', 'Pasar todo'),
        row(keycap('F1'), 'info', 'Consejos'),
      ]),
    );
  }
}

/** Letras sueltas (caen con rebote, escalonadas). */
/** Tecla de una pista: las flechas se dibujan (glifo SVG) y no dependen de la fuente del sistema. */
function keyCap(k: string): VNode {
  if (k === '↑↓') return h('span', { class: 'kbd kbd-gl', title: 'Flechas arriba y abajo' }, gl('arrows-v'));
  if (k === '←→') return h('span', { class: 'kbd kbd-gl', title: 'Flechas izquierda y derecha' }, gl('arrows-h'));
  return kbd(k);
}

function letters(text: string, base = 0): VNode[] {
  return Array.from(text).map((ch, i) => (ch === ' ' ? h('span', { key: `s${i}`, class: 'lg-sp' }, ' ') : h('span', { key: `c${i}`, class: 'lg-ch', style: { '--i': String(i + base) } }, ch)));
}

/** Logotipo: barquito que se mece, «Ciudad Flotante» con letras que caen y olas que corren. */
/** Logotipo del juego (portada, menú y el «golpe de título» al final de la intro). */
export function logo(): VNode {
  return h(
    'div',
    { key: 'logo', class: 'gm-logo', role: 'img', 'aria-label': 'Ciudad Flotante' },
    h('div', { class: 'gm-logo-boat', html: LOGO_SVG }),
    h('h1', { class: 'gm-logo-t' }, h('span', { class: 'gm-l1' }, letters('Ciudad')), h('span', { class: 'gm-l2' }, letters('Flotante', 6))),
    h('div', { class: 'gm-logo-waves', html: WAVES_SVG }),
  );
}

/** Zarpa de gatito que señala la opción elegida (atigrada, con almohadillas rosas y puño de marinero). */
export const PAW_SVG =
  // Puntero de latón con contorno de tinta (el mismo material que el aro de los paneles y la flecha
  // del modo construcción). Conserva el nombre por compatibilidad: antes era una zarpa con manga,
  // que se leía como un emoji.
  '<svg viewBox="0 0 56 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<defs><linearGradient id="gmPtrG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe28a"/><stop offset=".55" stop-color="#f4c242"/><stop offset="1" stop-color="#c98d1c"/></linearGradient></defs>' +
  '<path d="M15 8.5 L47 20 L15 31.5 L21.5 20 Z" fill="#12233a" opacity=".45" transform="translate(1.5 3)"/>' +
  '<path d="M15 8.5 L47 20 L15 31.5 L21.5 20 Z" fill="url(#gmPtrG)" stroke="#12233a" stroke-width="3" stroke-linejoin="round"/>' +
  '<path d="M20 12.6 L37.5 19" stroke="#fff6cf" stroke-width="2.6" stroke-linecap="round" opacity=".9"/>' +
  '<circle cx="21.5" cy="20" r="2.2" fill="#c98d1c" stroke="#12233a" stroke-width="1.4"/>' +
  '</svg>';

/** Cuatro esquinas (ajuste «Pantalla completa»; no hay glifo propio). */
const FULL_SVG =
  '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 9 V4 H9 M15 4 H20 V9 M20 15 V20 H15 M9 20 H4 V15"/></svg>';

/** Corchea (ajuste de Música; no hay glifo propio). */
const NOTE_SVG =
  '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M9 18 V5 L20 3 V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>';

/** Marca del título: velero low-poly. */
const LOGO_SVG =
  '<svg viewBox="0 0 120 80" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<path d="M58 8 L58 58 L22 58 Z" fill="#fff6e2" stroke="#12233a" stroke-width="3" stroke-linejoin="round"/>' +
  '<path d="M63 14 L63 58 L96 58 Z" fill="#ffc83d" stroke="#12233a" stroke-width="3" stroke-linejoin="round"/>' +
  '<path d="M60 4 L60 60" stroke="#12233a" stroke-width="3.5"/>' +
  '<path d="M60 4 L74 8.5 L60 13 Z" fill="#ff6a55" stroke="#12233a" stroke-width="2" stroke-linejoin="round"/>' +
  '<path d="M12 60 L108 60 L97 76 L23 76 Z" fill="#2f6fae" stroke="#12233a" stroke-width="3" stroke-linejoin="round"/>' +
  '<path d="M19 67 L101 67" stroke="#ff6a55" stroke-width="3.5"/>' +
  '<circle cx="40" cy="70.5" r="2.2" fill="#fff6e2"/><circle cx="60" cy="70.5" r="2.2" fill="#fff6e2"/><circle cx="80" cy="70.5" r="2.2" fill="#fff6e2"/>' +
  '</svg>';

/** Olas del logotipo (dos franjas que corren en sentidos opuestos). */
const WAVES_SVG =
  '<svg viewBox="0 0 240 28" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<g class="wv wv1"><path d="M0 12 C10 4 20 4 30 12 C40 20 50 20 60 12 C70 4 80 4 90 12 C100 20 110 20 120 12 C130 4 140 4 150 12 C160 20 170 20 180 12 C190 4 200 4 210 12 C220 20 230 20 240 12 C250 4 260 4 270 12 C280 20 290 20 300 12" fill="none" stroke="#7fd4ff" stroke-width="5" stroke-linecap="round"/></g>' +
  '<g class="wv wv2"><path d="M-30 22 C-20 15 -10 15 0 22 C10 29 20 29 30 22 C40 15 50 15 60 22 C70 29 80 29 90 22 C100 15 110 15 120 22 C130 29 140 29 150 22 C160 15 170 15 180 22 C190 29 200 29 210 22 C220 15 230 15 240 22 C250 29 260 29 270 22" fill="none" stroke="#fff6e2" stroke-width="3.5" stroke-linecap="round" opacity="0.85"/></g>' +
  '</svg>';

const SKULL_SVG =
  '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<path d="M32 6 C18 6 10 16 10 28 C10 36 14 41 19 44 L19 54 L45 54 L45 44 C50 41 54 36 54 28 C54 16 46 6 32 6 Z" fill="#fff6e2" stroke="#12233a" stroke-width="3.5" stroke-linejoin="round"/>' +
  '<path d="M20 30 L28 28 L28 36 L21 37 Z M44 30 L36 28 L36 36 L43 37 Z" fill="#12233a"/>' +
  '<path d="M32 38 L29 44 L35 44 Z" fill="#12233a"/>' +
  '<path d="M25 54 L25 48 M32 54 L32 48 M39 54 L39 48" stroke="#12233a" stroke-width="3"/>' +
  '</svg>';
