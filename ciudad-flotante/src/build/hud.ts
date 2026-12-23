/**
 * Interfaz DOM del modo construcción, como la de un juego de construir (Townscaper, Happy Home):
 *
 *  - Muelle inferior de madera: categorías como pestañas de iconos grandes, herramientas como botones
 *    redondos solo con icono, como mucho tres pistas de teclas (p. ej. Clic Colocar · R Girar · Esc
 *    Soltar) y una fila de piezas: miniatura 3D del módulo
 *    (`thumbs.ts`; si no hay WebGL, su icono), nombre corto y coste con iconos (en rojo lo que no
 *    alcanza), candado y plano si falta. Los detalles van en una ficha flotante sobre la pieza.
 *  - Arriba a la derecha, medidores compactos (energía, agua, camas, eslora).
 *  - A la izquierda, el selector de nivel como un corte lateral del barco con sus pisos.
 *  - Rótulo junto al cursor, ficha del módulo señalado y diálogo de confirmación.
 *  - Los demás atajos (Tab, U, X, F, B, Re Pág, 1–9…) van en el `title` de cada botón y en la ayuda
 *    (H o «?»): al abrirla, las letras aparecen también sobre los botones.
 *
 * El DOM se crea una vez y se actualiza por partes: cada bloque se repinta solo cuando cambia su
 * HTML, y los clics se atienden por delegación (`data-act`), así que repintar no pierde manejadores.
 * Las miniaturas y las barras de progreso se parchean en su sitio (no relanzan animaciones). Los
 * constructores de HTML son funciones puras exportadas (los tests las usan sin DOM). Estilos:
 * `build.css` (base) y `build-game.css` (aspecto de juego; UI.ts la importa después de theme.css).
 */
import './build.css';
import { MODULES, type ModuleCategory } from '../data/modules';
import { glyph, itemIcon, MODULE_GLYPH } from '../ui/icons';
import {
  blueprintItemId,
  CATEGORIES,
  fmtNum,
  LEVEL_SHORT,
  levelName,
  shortModuleName,
  tierRoman,
  UPGRADE_STALL_HINT,
  type CardInfo,
  type CostLine,
  type DemolishPreview,
  type ExpansionInfo,
  type ModuleInfo,
  type ShipSummary,
  type StatChip,
  type UpgradePreview,
} from './catalog';
import { durationText } from '../sim/construction';

/** Acciones que la interfaz pide al modo construcción. */
export interface HudActions {
  selectModule(type: string): void;
  selectCategory(cat: ModuleCategory): void;
  toggleDemolish(): void;
  requestExpand(): void;
  setLevel(level: number): void;
  rotate(): void;
  resetView(): void;
  exit(): void;
  confirm(): void;
  cancel(): void;
  hoverExpansion(on: boolean): void;
  /** Herramienta Mejorar (U). */
  toggleUpgrade(): void;
  /** Elegir un módulo de la lista de mejoras (encarga o cancela su mejora). */
  pickUpgrade(moduleId: number): void;
  /** El puntero pasa por la ficha de mejora de un módulo (null = la deja). */
  hoverUpgrade(moduleId: number | null): void;
  /** Sonido de interfaz (ui_hover, ui_tab…), por el bus; `pitch` opcional (1 = normal). */
  sfx?(name: string, pitch?: number): void;
}

export interface PaletteModel {
  category: ModuleCategory;
  selected: string | null;
  demolish: boolean;
  /** Herramienta Mejorar activa: la paleta muestra los módulos del barco que admiten mejoras. */
  upgrade: boolean;
  cards: CardInfo[];
  expansion: ExpansionInfo | null;
  /** Lista de mejoras (solo con la herramienta Mejorar). */
  upgrades: UpgradePreview[] | null;
}

export interface TipModel {
  tone: 'ok' | 'bad' | 'warn' | 'info';
  title: string;
  text: string;
  sub?: string;
  /** Burbujita con icono (HTML de game/thought.ts) que sustituye al texto (la razón larga, en el tooltip). */
  icon?: string;
}

export interface ConfirmModel {
  kind: 'demolish' | 'expand' | 'upgrade' | 'cancelUpgrade';
  title: string;
  glyph: string;
  /** Párrafos de texto. */
  lines: string[];
  /** Efectos (mejoras): "+12 huecos", "×1,5 velocidad"... */
  chips?: StatChip[];
  /** Barra de progreso (obra de mejora que se cancelaría), 0..1. */
  progress?: number;
  /** Color de la barra: obra en marcha (`work`) o parada (`bad`). */
  progressTone?: 'work' | 'bad';
  /** Lista de objetos (reembolso o coste). */
  items: { id: string; name: string; qty: number; have?: number }[];
  itemsLabel: string;
  /** Avisos de peligro (agua o carga que se perderán), en rojo antes de los botones. */
  warnings?: string[];
  note?: string;
  confirmLabel: string;
  danger: boolean;
}

/** Miniatura (URL de imagen) de un tipo de módulo, o null si aún no está o no hay WebGL. */
export type ThumbSource = (type: string) => string | null;

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);
}

const gl = (name: string, cls = 'bm-gl'): string => `<i class="${cls}">${glyph(name)}</i>`;

/** Glifos que usa la interfaz del modo construcción (los tests comprueban que existen). */
export const HUD_GLYPHS = ['alert', 'arrow', 'battery', 'bed', 'box', 'check', 'clock', 'drop', 'exit', 'eye', 'fire', 'hammer', 'info', 'keyboard', 'lock', 'map', 'medical', 'people', 'power', 'ship', 'star', 'swap', 'trash', 'wrench'] as const;
const kbd = (k: string): string => `<span class="kbd">${esc(k)}</span>`;

/**
 * Las teclas de un consejo, dibujadas como chapitas: «(Re Pág)», «(X)» y «Pulsa R» (el texto ya
 * viene escapado; las chapitas que ya trae se quedan como están).
 */
export function drawKeys(html: string): string {
  return html.replace(/\((Re Pág|Av Pág|Esc|Tab|[A-Z])\)/g, (_m, k: string) => kbd(k)).replace(/\bPulsa ([A-Z])\b/g, (_m, k: string) => `Pulsa ${kbd(k)}`);
}

/** Estructura de un diálogo (lo que no se puede parchear sin repintarlo). */
function confirmShape(c: ConfirmModel): string {
  return [c.kind, c.title, c.lines.length, c.progress !== undefined, c.items.length, c.warnings?.length ?? 0].join('|');
}

function el(tag: string, cls: string, parent?: HTMLElement): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  if (parent) parent.appendChild(e);
  return e;
}

function setHtml(e: HTMLElement, html: string): boolean {
  if (e.dataset.html === html) return false;
  e.innerHTML = html;
  e.dataset.html = html;
  return true;
}

/** Coste "tengo/necesito" (fichas flotantes, diálogos de mejora). */
function costHtml(c: CostLine): string {
  return `<span class="bm-cost${c.ok ? '' : ' miss'}" data-tip="${esc(`${c.name}: tienes ${c.have}, necesitas ${c.need}`)}"><i class="bm-item">${itemIcon(c.id)}</i><b>${c.have}</b><span class="bm-need">/${c.need}</span></span>`;
}

/**
 * Coste compacto de una pieza de la barra: icono del material y cantidad; en rojo (`miss`) si no
 * alcanza lo que hay a bordo.
 */
export function costChipHtml(c: CostLine): string {
  return `<span class="bm-chip${c.ok ? '' : ' miss'}" aria-label="${esc(`${c.name}: ${c.need} (tienes ${c.have})`)}"><i class="bm-item">${itemIcon(c.id)}</i><b>${c.need}</b></span>`;
}

function statHtml(s: StatChip): string {
  return `<span class="bm-stat ${s.tone}" data-tip="${esc(s.title)}">${gl(s.glyph)}${esc(s.text)}</span>`;
}

/**
 * Progreso de una mejora en obras: «40 % · faltan 25 min · 2 habitantes ayudan» o, parada mientras
 * arde, «40 % · obra parada mientras arde» (sin cuenta atrás: no baja). `short`: para la ficha de la
 * lista («2 ayudan», «parada: arde»).
 */
export function upgradeProgressText(u: Pick<UpgradePreview, 'progress' | 'etaMin' | 'builders' | 'paused'>, short = false): string {
  const p = `${Math.floor((u.progress ?? 0) * 100)} %`;
  if (u.paused) return `${p} · ${short ? 'parada por el fuego' : 'obra parada mientras arde'}`;
  const eta = u.etaMin !== null ? ` · faltan ${durationText(u.etaMin)}` : '';
  const help = u.builders ? ` · ${u.builders} ${short ? (u.builders === 1 ? 'ayuda' : 'ayudan') : u.builders === 1 ? 'habitante ayuda' : 'habitantes ayudan'}` : '';
  return `${p}${eta}${help}`;
}

/**
 * Niveles de mejora como placas (I · II · III): las alcanzadas encendidas y, si hay una mejora en
 * obras, la siguiente en color de obra.
 */
function tierPips(tier: number, max: number, working = false): string {
  if (max <= 1) return '';
  let html = '';
  for (let t = 1; t <= max; t++) {
    const cls = t <= tier ? ' on' : working && t === tier + 1 ? ' work' : '';
    html += `<span class="bm-pip${cls}">${tierRoman(t)}</span>`;
  }
  return `<span class="bm-pips" data-tip="${esc(`Nivel ${tier} de ${max}`)}">${html}</span>`;
}

/** "+5", "−1,5" o "0" (sin signo si es cero). */
function signedKw(v: number, sign: string): string {
  const t = fmtNum(v);
  return t === '0' ? '0' : `${sign}${t}`;
}

/** Escala de la interfaz (misma fórmula que la UI general, para que todo case). */
export function uiScale(w: number, h: number): number {
  const base = Math.min(w / 1280, h / 720);
  const s = Math.max(0.72, Math.min(1.6, 1 + (base - 1) * 0.62));
  return Math.round(s * 100) / 100;
}

export interface TooltipBox {
  /** Cursor y tamaño del rótulo, en px de pantalla. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Escala de la interfaz (los márgenes junto al cursor crecen con ella). */
  scale: number;
  viewW: number;
  viewH: number;
  /** Borde superior de la paleta si el rótulo no debe pisarla (null = puede llegar abajo del todo). */
  paletteTop: number | null;
}

/**
 * Posición (px de pantalla) de un rótulo junto al cursor: a su derecha y debajo; a la izquierda si no
 * cabe; encima si no cabe debajo. Si no cabe ni debajo ni encima (fichas altas de la herramienta
 * Mejorar), lo más abajo posible sin pisar la paleta: va a un lado del cursor, así que no lo tapa, y
 * no sube hasta el borde superior, donde salen los avisos.
 */
export function tooltipPos(b: TooltipBox): { left: number; top: number } {
  const s = b.scale;
  const bottom = b.paletteTop !== null && b.y < b.paletteTop ? b.paletteTop - 6 : b.viewH - 8;
  let left = b.x + 18 * s;
  let top = b.y + 20 * s;
  if (left + b.w > b.viewW - 8) left = b.x - b.w - 14 * s;
  if (top + b.h > bottom) {
    const above = b.y - b.h - 12 * s;
    top = above >= 6 ? above : bottom - b.h;
  }
  return { left: Math.max(6, left), top: Math.max(6, top) };
}

/* ------------------------------------------------------------------ */
/* Constructores de HTML (puros)                                       */
/* ------------------------------------------------------------------ */

export type PaletteTool = 'build' | 'demolish' | 'upgrade';

/**
 * Pestañas de categoría: iconos grandes; la activa enseña su nombre. La tecla (Tab / Mayús+Tab) va en
 * el `title`; los «bumpers» dibujados a los lados solo se ven con la ayuda abierta (H o «?»).
 */
export function tabsHtml(category: ModuleCategory, tool: PaletteTool): string {
  const tabs = CATEGORIES.map((c) => {
    const on = c.id === category && tool === 'build';
    return `<button type="button" class="bm-tab${on ? ' on' : ''}" data-act="cat" data-v="${c.id}" aria-label="${esc(c.label)}" aria-pressed="${on}" data-label="${esc(c.label)}">${gl(c.glyph, 'bm-gl bm-tab-gl')}<span class="bm-tab-lbl">${esc(c.label)}</span></button>`;
  }).join('');
  // Mayús dibujada (glifo SVG), no el símbolo «⇧» de la fuente del sistema.
  return `<span class="bm-bumper l" aria-hidden="true"><span class="kbd">${gl('shift')}Tab</span></span>${tabs}<span class="bm-bumper r" aria-hidden="true">${kbd('Tab')}</span>`;
}

const TOOLS: { act: string; glyph: string; label: string; key: string }[] = [
  { act: 'rotate', glyph: 'swap', label: 'Girar', key: 'R' },
  { act: 'upgrade', glyph: 'star', label: 'Mejorar', key: 'U' },
  { act: 'demolish', glyph: 'trash', label: 'Demoler', key: 'X' },
  { act: 'recenter', glyph: 'eye', label: 'Vista', key: 'F' },
  { act: 'exit', glyph: 'exit', label: 'Salir', key: 'B' },
];

/**
 * Herramientas: botones redondos solo con icono (el nombre, en un cartelito al pasar; la tecla, en el
 * `title`). La letra de la tecla está en el HTML pero solo se ve con la ayuda abierta (H o «?»).
 */
export function toolsHtml(tool: PaletteTool, rotateEnabled: boolean): string {
  return TOOLS.map((t) => {
    const on = (t.act === 'upgrade' && tool === 'upgrade') || (t.act === 'demolish' && tool === 'demolish');
    const off = t.act === 'rotate' && !rotateEnabled;
    const cls = ['bm-toolbtn', t.act, on ? 'on' : '', off ? 'off' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="${cls}" data-act="${t.act}" data-label="${esc(`${t.label} · ${t.key}`)}" aria-label="${esc(`${t.label} (${t.key})`)}" aria-pressed="${on}">${gl(t.glyph, 'bm-gl bm-tool-gl')}<span class="bm-tool-key">${t.key}</span></button>`;
  }).join('');
}

/** Hueco de la miniatura: el icono del módulo hasta que llega su imagen 3D (`data-thumb`). */
function thumbSlot(type: string, glyphName: string): string {
  return `<span class="bm-thumb" data-thumb="${esc(type)}">${gl(glyphName, 'bm-gl bm-thumb-gl')}</span>`;
}

/**
 * Pieza de la barra: miniatura, nombre corto y coste con iconos (rojo si no alcanza); bloqueada,
 * candado y el plano que falta. Sin más líneas: lo demás va en la ficha flotante.
 */
export function moduleTileHtml(c: CardInfo, index: number, selected: boolean): string {
  const d = c.def;
  const cls = ['bm-card', 'bm-tile', selected ? 'sel' : '', c.locked ? 'locked' : '', !c.locked && !c.affordable ? 'poor' : ''].filter(Boolean).join(' ');
  const key = index < 9 ? `<span class="bm-card-key">${index + 1}</span>` : '';
  const up = c.maxTier > 1 ? `<span class="bm-card-up">${gl('star')}${tierRoman(c.maxTier)}</span>` : '';
  const name = shortModuleName(d);
  const cost = c.cost.length ? c.cost.map(costChipHtml).join('') : `<span class="bm-free">Gratis</span>`;
  const plan = blueprintItemId(d.unlock);
  const lock = c.locked ? `<span class="bm-tile-lock" aria-label="${esc(c.lockReason ?? 'Bloqueado')}">${gl('lock', 'bm-gl bm-lock-gl')}${plan ? `<i class="bm-item bm-plan">${itemIcon(plan)}</i>` : ''}</span>` : '';
  return (
    `<div class="${cls}" role="button" data-act="mod" data-v="${d.id}" data-tile="m:${d.id}" aria-label="${esc(d.name)}" style="--i:${index}">` +
    key +
    up +
    thumbSlot(d.id, MODULE_GLYPH[d.id] ?? 'box') +
    `<span class="bm-card-name${name.length > 10 ? ' long' : ''}">${esc(name)}</span>` +
    `<span class="bm-card-cost">${cost}</span>` +
    lock +
    `</div>`
  );
}

/** Pieza «Ampliar casco» (Estructura): coste, o la obra en curso con su barra. */
export function expansionTileHtml(x: ExpansionInfo, index: number): string {
  const busy = x.progress !== null;
  const poor = !x.locked && !busy && x.cost.some((c) => !c.ok);
  const cls = ['bm-card', 'bm-tile', 'bm-expand', x.locked ? 'locked' : '', poor ? 'poor' : '', busy ? 'busy' : '', !x.ok && !x.locked && !poor && !busy ? 'na' : ''].filter(Boolean).join(' ');
  const key = index < 9 ? `<span class="bm-card-key">${index + 1}</span>` : '';
  let foot: string;
  if (busy) {
    const p = Math.floor((x.progress ?? 0) * 100);
    foot = `<span class="bm-tile-prog"><b data-prog-text="expansion">${p} %</b><span class="bm-bar work"><i data-prog="expansion" style="width:${p}%"></i></span></span>`;
  } else foot = `<span class="bm-card-cost">${x.cost.map(costChipHtml).join('')}</span>`;
  const lock = x.locked ? `<span class="bm-tile-lock" aria-label="${esc(x.reason ?? 'Bloqueado')}">${gl('lock', 'bm-gl bm-lock-gl')}<i class="bm-item bm-plan">${itemIcon('plano_casco')}</i></span>` : '';
  return (
    `<div class="${cls}" role="button" data-act="expand" data-hover="expand" data-tile="x" aria-label="Ampliar el casco" style="--i:${index}">` +
    key +
    `<span class="bm-thumb bm-thumb-ship">${gl('ship', 'bm-gl bm-thumb-gl')}</span>` +
    `<span class="bm-card-name">Ampliar</span>` +
    foot +
    lock +
    `</div>`
  );
}

/** Pieza de la lista de mejoras: módulo, placas de nivel y coste (o la obra con su barra). */
export function upgradeTileHtml(u: UpgradePreview, index: number): string {
  const busy = u.state === 'busy';
  const cls = ['bm-card', 'bm-tile', 'bm-upcard', `up-${u.state}`, busy && u.paused ? 'paused' : ''].filter(Boolean).join(' ');
  const key = index < 9 ? `<span class="bm-card-key">${index + 1}</span>` : '';
  let foot = '';
  if (u.state === 'max') foot = `<span class="bm-tile-max">${gl('check')}Máx.</span>`;
  else if (busy)
    foot = `<span class="bm-tile-prog"><b class="bm-up-prog" data-up-text="${u.id}"></b><span class="bm-bar ${u.paused ? 'bad' : 'work'}"><i data-up-bar="${u.id}" style="width:0%"></i></span></span>`;
  else foot = `<span class="bm-card-cost">${u.cost.map(costChipHtml).join('')}</span>`;
  const lock = u.state === 'blocked' ? `<span class="bm-tile-lock" aria-label="${esc(u.reason ?? 'No se puede mejorar')}">${gl('lock', 'bm-gl bm-lock-gl')}</span>` : '';
  // Nombre corto del tipo (el de su nivel va en la ficha; las placas dicen el nivel).
  const base = MODULES[u.type];
  const upName = base ? shortModuleName(base) : u.name;
  return (
    `<div class="${cls}" role="button" data-act="upmod" data-v="${u.id}" data-upid="${u.id}" data-tile="u:${u.id}" aria-label="${esc(`Mejorar ${u.name}`)}" style="--i:${index}">` +
    key +
    `<span class="bm-tile-pips">${tierPips(u.tier, u.maxTier, busy && !u.paused)}</span>` +
    thumbSlot(u.type, MODULE_GLYPH[u.type] ?? 'box') +
    `<span class="bm-card-name${upName.length > 10 ? ' long' : ''}">${esc(upName)}</span>` +
    foot +
    lock +
    `</div>`
  );
}

/** Ficha flotante de una pieza: nombre, lo que hace, coste «tengo/necesito», tamaño y pisos. */
export function moduleFichaHtml(c: CardInfo): string {
  const d = c.def;
  const stats = c.stats.map(statHtml).join('');
  const cost = c.cost.length ? c.cost.map(costHtml).join('') : `<span class="bm-free">Gratis</span>`;
  const up = c.maxTier > 1 ? `<span class="bm-card-up">${gl('star')}${tierRoman(c.maxTier)}</span>` : '';
  let foot = `<div class="bm-ficha-foot">${gl('map')}<span>${esc(c.sizeText)} · ${esc(c.levelsText)}</span></div>`;
  if (c.locked) foot = `<div class="bm-ficha-foot bad">${gl('lock')}<span>${esc(c.lockReason ?? 'Bloqueado')}</span></div>`;
  else if (!c.affordable) foot += `<div class="bm-ficha-foot warn">${gl('alert')}<span>Faltan materiales</span></div>`;
  return (
    `<div class="bm-ficha-head">${gl(MODULE_GLYPH[d.id] ?? 'box', 'bm-gl bm-ficha-gl')}<b>${esc(d.name)}</b>${up}</div>` +
    `<div class="bm-card-stats">${stats}</div>` +
    `<div class="bm-card-cost">${cost}</div>` +
    foot
  );
}

function expansionFichaHtml(x: ExpansionInfo): string {
  const stats =
    statHtml({ glyph: 'clock', text: x.timeText, tone: 'dim', title: 'Tiempo de obra' }) +
    statHtml({ glyph: 'ship', text: x.atMax ? `${x.lengthNowM} m (máx.)` : `${x.lengthNowM} → ${x.lengthAfterM} m`, tone: 'good', title: 'Eslora del barco' });
  let foot = '';
  if (x.progress !== null) foot = `<div class="bm-ficha-foot">${gl('hammer')}<span>En obras${x.etaMin !== null ? ` · faltan ${esc(durationText(x.etaMin))}` : ''}</span></div>`;
  else if (x.locked) foot = `<div class="bm-ficha-foot bad">${gl('lock')}<span>${esc(x.reason ?? 'Bloqueado')}</span></div>`;
  else if (!x.ok && x.reason) foot = `<div class="bm-ficha-foot warn">${gl('alert')}<span>${esc(x.reason)}</span></div>`;
  return `<div class="bm-ficha-head">${gl('ship', 'bm-gl bm-ficha-gl')}<b>Ampliar el casco</b></div><div class="bm-card-stats">${stats}</div><div class="bm-card-cost">${x.cost.map(costHtml).join('')}</div>${foot}`;
}

function upgradeFichaHtml(u: UpgradePreview): string {
  let html = `<div class="bm-ficha-head">${gl(MODULE_GLYPH[u.type] ?? 'box', 'bm-gl bm-ficha-gl')}<b>${esc(u.name)}</b>${tierPips(u.tier, u.maxTier, u.state === 'busy' && !u.paused)}</div>`;
  if (u.state === 'max') return html + `<div class="bm-ficha-foot good">${gl('check')}<span>Nivel máximo</span></div>`;
  html += `<div class="bm-up-next">${gl(u.state === 'busy' ? (u.paused ? 'fire' : 'hammer') : 'arrow')}<span>${u.state === 'busy' ? 'Mejorando a ' : ''}<b>${esc(u.nextName ?? '')}</b></span></div>`;
  if (u.state === 'busy') {
    html += `<div class="bm-ficha-foot ${u.paused ? 'bad' : ''}">${gl(u.paused ? 'fire' : 'clock')}<span>${esc(upgradeProgressText(u, true))}</span></div>`;
    return html + `<div class="bm-ficha-foot dim">${gl('trash')}<span>Clic: cancelar (recuperas todo)</span></div>`;
  }
  if (u.effects.length) html += `<div class="bm-card-stats">${u.effects.map(statHtml).join('')}</div>`;
  html += `<div class="bm-card-cost">${u.cost.map(costHtml).join('')}</div>`;
  if (u.timeText) html += `<div class="bm-ficha-foot">${gl('clock')}<span>${esc(u.timeText)} · ${esc(levelName(u.level))}</span></div>`;
  if (u.state === 'blocked' || u.state === 'cost') html += `<div class="bm-ficha-foot ${u.state === 'blocked' ? 'bad' : 'warn'}">${gl(u.state === 'blocked' ? 'lock' : 'alert')}<span>${esc(u.reason ?? '')}</span></div>`;
  return html;
}

export type BuildHintMode = 'inspect' | 'place' | 'demolish' | 'upgrade';

/**
 * Pistas de teclas en pantalla: como mucho tres, las más útiles para lo que se está haciendo. El
 * resto de atajos va en la ayuda (H o «?») y en el `title` de cada botón.
 */
export const BUILD_HINTS: Record<BuildHintMode, readonly (readonly [string, string])[]> = {
  place: [['Clic', 'Colocar'], ['R', 'Girar'], ['Esc', 'Soltar']],
  demolish: [['Clic', 'Demoler'], ['Esc', 'Volver']],
  upgrade: [['Clic', 'Mejorar'], ['Esc', 'Volver']],
  inspect: [['Clic', 'Elegir'], ['Q E', 'Vista'], ['Esc', 'Salir']],
};

export function hintsHtml(mode: BuildHintMode): string {
  return BUILD_HINTS[mode]
    .slice(0, 3)
    .map(([k, t]) => `<span class="bm-hint">${k.split(' ').map(kbd).join('')}<span class="bm-hint-t">${esc(t)}</span></span>`)
    .join('');
}

/**
 * Selector de nivel como corte lateral del barco: cubierta superior (camareta), cubierta y bodega
 * (dentro del casco, bajo la línea de flotación). El piso actual se ilumina; los que no admiten la
 * pieza elegida salen rayados.
 */
export function levelsHtml(levels: number, current: number, allowed: (l: number) => boolean | null): string {
  let floors = '';
  for (let l = levels - 1; l >= 0; l--) {
    const ok = allowed(l);
    const on = l === current;
    const cls = ['bm-level', 'bm-floor', `f${Math.min(l, 2)}`, on ? 'on' : '', ok === false ? 'na' : ''].filter(Boolean).join(' ');
    const label = ok === false ? `${levelName(l)}: la pieza no va aquí` : levelName(l);
    floors +=
      `<button type="button" class="${cls}" data-act="level" data-v="${l}" aria-label="${esc(label)}" data-tip="${esc(`${label} (Re Pág / Av Pág)`)}" aria-pressed="${on}">` +
      `<span class="bm-floor-n">${l}</span><span class="bm-floor-name">${esc(LEVEL_SHORT[l] ?? levelName(l))}</span>` +
      (on ? `<span class="bm-floor-here" aria-hidden="true"></span>` : '') +
      `</button>`;
  }
  return `<div class="bm-xsec"><span class="bm-xsec-mast" aria-hidden="true"></span>${floors}<span class="bm-xsec-sea" aria-hidden="true"></span></div><div class="bm-levels-keys">${kbd('Re Pág')}${kbd('Av Pág')}</div>`;
}

/** Medidores compactos del barco (arriba a la derecha). */
export function summaryHtml(s: ShipSummary): string {
  const pct = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 100);
  const meter = (cls: string, g: string, val: string, fill: number | null, label: string) =>
    `<div class="bm-meter ${cls}" aria-label="${esc(label)}" data-label="${esc(label.split(':')[0] ?? '')}"><span class="bm-meter-ico">${gl(g)}</span><span class="bm-meter-val">${val}</span>${fill !== null ? `<span class="bm-meter-bar"><i style="width:${pct(fill)}%"></i></span>` : ''}</div>`;
  const short = s.demandKW > s.genKW + 0.05 && s.batteryKWh < 0.5;
  const powerFill = s.batteryCapKWh > 0 ? s.batteryKWh / s.batteryCapKWh : s.demandKW > 0 ? Math.min(1, s.genKW / s.demandKW) : s.genKW > 0 ? 1 : 0;
  const powerLabel = `Energía: genera ${fmtNum(s.genKW)} kW, consume ${fmtNum(s.demandKW)} kW${s.batteryCapKWh > 0 ? `; baterías ${fmtNum(s.batteryKWh, 0)} de ${fmtNum(s.batteryCapKWh, 0)} kWh` : ''}`;
  let html = meter(`power${short ? ' bad' : ''}`, 'power', `<b>${signedKw(s.genKW, '+')}</b><small>/${signedKw(s.demandKW, '−')}</small>`, powerFill, powerLabel);
  const net = s.waterInPerHour - s.waterOutPerHour;
  const waterLow = s.waterCapL > 0 && s.waterL / s.waterCapL < 0.2;
  html += meter(
    `water${waterLow ? ' bad' : ''}`,
    'drop',
    `<b>${fmtNum(s.waterL, 0)}</b><small>/${fmtNum(s.waterCapL, 0)}</small>${Math.abs(net) >= 0.05 ? `<em class="${net >= 0 ? 'good' : 'bad'}">${gl(net >= 0 ? 'tri-up' : 'tri-down')}</em>` : ''}`,
    s.waterCapL > 0 ? s.waterL / s.waterCapL : 0,
    `Agua: ${fmtNum(s.waterL, 0)} de ${fmtNum(s.waterCapL, 0)} L${Math.abs(net) >= 0.05 ? ` (${net >= 0 ? '+' : '−'}${fmtNum(Math.abs(net))} L/h)` : ''}`,
  );
  const bedsShort = s.beds < s.inhabitants;
  html += meter(`beds${bedsShort ? ' bad' : ''}`, 'bed', `<b>${s.beds}</b><small>${gl('people', 'bm-gl bm-mini-gl')}${s.inhabitants}</small>`, null, `Camas: ${s.beds} para ${s.inhabitants} a bordo${s.healingBeds ? `; ${s.healingBeds} camillas` : ''}`);
  html += meter('ship', 'ship', `<b>${s.lengthM}</b><small>/${s.maxLengthM} m</small>`, s.maxLengthM > 0 ? s.lengthM / s.maxLengthM : 0, `Eslora: ${s.lengthM} de ${s.maxLengthM} m`);
  let badges = '';
  if (s.works) badges += `<span class="bm-badge work" aria-label="${s.works} obras en curso">${gl('hammer')}${s.works}</span>`;
  if (s.upgrades) badges += `<span class="bm-badge work" aria-label="${s.upgrades} mejoras en obras">${gl('star')}${s.upgrades}</span>`;
  if (s.expansion) badges += `<span class="bm-badge work" aria-label="Ampliación del casco">${gl('ship')}${Math.floor(s.expansion.progress * 100)} %</span>`;
  return `<div class="bm-meters">${html}</div>${badges ? `<div class="bm-badges">${badges}</div>` : ''}`;
}

/* ------------------------------------------------------------------ */
/* Interfaz                                                            */
/* ------------------------------------------------------------------ */

/** Lo que enseña la ficha flotante (lo último pintado de cada pieza). */
export type FichaData = { kind: 'mod'; card: CardInfo } | { kind: 'x'; x: ExpansionInfo } | { kind: 'u'; u: UpgradePreview };

/** La fila de piezas se completa con huecos vacíos hasta este número. */
const EMPTY_SLOTS_TO = 8;

/**
 * Las piezas de la bandeja (y los datos de su ficha flotante). Vacía, un solo cartel a lo ancho de
 * la fila, sin huecos al lado que lo estrujen (B8).
 */
export function paletteTilesHtml(m: PaletteModel): { html: string; fichas: Map<string, FichaData> } {
  // Piezas (y los datos de su ficha flotante).
  const fichas = new Map<string, FichaData>();
  let html = '';
  if (m.upgrade && m.upgrades) {
    m.upgrades.forEach((u, i) => {
      html += upgradeTileHtml(u, i);
      fichas.set(`u:${u.id}`, { kind: 'u', u });
    });
    if (!m.upgrades.length) html = `<div class="bm-empty">${gl('star', 'bm-gl bm-empty-gl')}<span>Nada que mejorar aún</span></div>`;
  } else {
    m.cards.forEach((c, i) => {
      html += moduleTileHtml(c, i, m.selected === c.def.id && !m.demolish);
      fichas.set(`m:${c.def.id}`, { kind: 'mod', card: c });
    });
    if (m.expansion) {
      html += expansionTileHtml(m.expansion, m.cards.length);
      fichas.set('x', { kind: 'x', x: m.expansion });
    }
    // Bandeja vacía: un cartel a lo ancho de la fila (sin huecos al lado que lo estrujen).
    if (!html) html = `<div class="bm-empty">${gl('box', 'bm-gl bm-empty-gl')}<span>No hay piezas aquí</span></div>`;
    else {
      // Huecos vacíos hasta 8, como la barra de un juego (la fila no queda coja).
      const n = m.cards.length + (m.expansion ? 1 : 0);
      for (let i = n; i < EMPTY_SLOTS_TO; i++) html += `<div class="bm-slot-empty" aria-hidden="true" style="--i:${i}"></div>`;
    }
  }
  return { html, fichas };
}

/** Milisegundos mínimos entre dos sonidos de «pasar por encima». */
const HOVER_SFX_GAP = 70;

export class BuildHud {
  readonly root: HTMLElement;
  private readonly levels: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly keys: HTMLElement;
  private readonly palette: HTMLElement;
  private readonly tabs: HTMLElement;
  private readonly tools: HTMLElement;
  /** Como mucho tres pistas de teclas, en la cabecera del muelle (según la herramienta). */
  private readonly hints: HTMLElement;
  private readonly cards: HTMLElement;
  private readonly ficha: HTMLElement;
  private readonly tip: HTMLElement;
  private readonly info: HTMLElement;
  private readonly modal: HTMLElement;
  private scale = 1;
  private sizeKey = '';
  /** Ayuda plegada de partida: la chapita «?» (o las teclas H y «?») la despliega (pantalla limpia). */
  private keysCollapsed = true;
  private palH = 0;
  /** Estructura del diálogo abierto (`confirmShape`). */
  private confirmShape = '';
  /** El puntero está sobre un panel de la interfaz (no sobre el lienzo). */
  pointerOverUi = false;
  /** Miniaturas 3D (opcional: sin ellas, iconos). */
  private thumbSource: ThumbSource | null = null;
  /** Datos de cada pieza pintada (para la ficha flotante), por `data-tile`. */
  private fichas = new Map<string, FichaData>();
  /** Pieza bajo el puntero y pieza elegida (su ficha se ve si no se señala otra). */
  private hoverTile: string | null = null;
  private selectedTile: string | null = null;
  private fichaKey = '';
  /** Qué lista hay en la barra (categoría o herramienta): al cambiar, las piezas entran escalonadas. */
  private listKey = '';
  private enterTimer: ReturnType<typeof setTimeout> | null = null;
  private leaveTimer: ReturnType<typeof setTimeout> | null = null;
  private lastHoverSfx = 0;
  /** Colocando una pieza (el fantasma sigue al cursor): la ficha de la elegida se calla. */
  private placing = false;

  constructor(parent: HTMLElement, private readonly actions: HudActions) {
    this.root = el('div', 'bm-root', parent);
    this.root.setAttribute('aria-label', 'Modo construcción');
    this.levels = el('div', 'bm-levels panel interactive', this.root);
    this.levels.setAttribute('aria-label', 'Nivel');
    const side = el('div', 'bm-side', this.root);
    this.summary = el('div', 'bm-summary', side);
    this.keys = el('div', 'bm-keys interactive', side);
    this.palette = el('div', 'bm-palette panel interactive', this.root);
    const head = el('div', 'bm-head', this.palette);
    this.tabs = el('div', 'bm-tabs', head);
    this.tabs.setAttribute('role', 'tablist');
    this.hints = el('div', 'bm-hints', head);
    this.hints.setAttribute('aria-hidden', 'true');
    this.tools = el('div', 'bm-tools', head);
    this.cards = el('div', 'bm-cards', this.palette);
    this.ficha = el('div', 'bm-ficha', this.root);
    this.tip = el('div', 'bm-tip', this.root);
    this.info = el('div', 'bm-info panel', this.root);
    this.modal = el('div', 'bm-modal interactive', this.root);
    this.root.style.display = 'none';

    // Clics por delegación.
    this.root.addEventListener('click', (e) => this.onClick(e));
    // Que los botones no se queden con el foco (Espacio/Intro no deben repetir el clic).
    this.root.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('[data-act]')) e.preventDefault();
    });
    // Rueda sobre las piezas: desplazamiento horizontal.
    this.cards.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          this.cards.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false },
    );
    // Sonido al pasar por botones y piezas (como mucho uno cada 70 ms).
    this.root.addEventListener('mouseover', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      const from = (e.relatedTarget as HTMLElement | null)?.closest?.('[data-act]');
      if (t && t !== from && !t.classList.contains('off')) {
        // Las piezas suenan como teclas de xilófono, de izquierda a derecha.
        const i = Number(t.style.getPropertyValue('--i') || NaN);
        this.hoverSfx(Number.isFinite(i) ? 0.94 + (i % 6) * 0.035 : undefined);
      }
    });
    // Ficha flotante de la pieza señalada.
    this.cards.addEventListener('mouseover', (e) => {
      const tile = (e.target as HTMLElement).closest<HTMLElement>('[data-tile]');
      if (tile && tile.dataset.tile !== this.hoverTile) {
        this.hoverTile = tile.dataset.tile ?? null;
        this.updateFicha();
      }
    });
    this.cards.addEventListener('mouseleave', () => {
      this.hoverTile = null;
      this.updateFicha();
    });
    // Vista previa de la ampliación del casco al pasar por su pieza.
    this.cards.addEventListener('mouseover', (e) => {
      if ((e.target as HTMLElement).closest('[data-hover="expand"]')) this.actions.hoverExpansion(true);
    });
    this.cards.addEventListener('mouseout', (e) => {
      const from = (e.target as HTMLElement).closest('[data-hover="expand"]');
      const to = (e.relatedTarget as HTMLElement | null)?.closest?.('[data-hover="expand"]');
      if (from && from !== to) this.actions.hoverExpansion(false);
    });
    // Piezas de la lista de mejoras: resaltan su módulo en el barco.
    this.cards.addEventListener('mouseover', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('[data-upid]');
      if (card) this.actions.hoverUpgrade(Number(card.dataset.upid));
    });
    this.cards.addEventListener('mouseout', (e) => {
      const from = (e.target as HTMLElement).closest('[data-upid]');
      const to = (e.relatedTarget as HTMLElement | null)?.closest?.('[data-upid]');
      if (from && !to) this.actions.hoverUpgrade(null);
    });
    // Al desplazar la fila, la ficha sigue a su pieza.
    this.cards.addEventListener('scroll', () => this.placeFicha(), { passive: true });
    for (const p of [this.levels, this.keys, this.palette, this.modal]) {
      p.addEventListener('mouseenter', () => (this.pointerOverUi = true));
      p.addEventListener('mouseleave', () => (this.pointerOverUi = false));
    }
  }

  /** Fuente de miniaturas 3D (BuildMode la crea con `thumbs.ts`). */
  setThumbSource(src: ThumbSource | null): void {
    this.thumbSource = src;
    this.refreshThumbs();
  }

  /** Pone las miniaturas que ya estén hechas en sus huecos (sin repintar las piezas). */
  refreshThumbs(): void {
    const src = this.thumbSource;
    if (!src) return;
    for (const slot of Array.from(this.root.querySelectorAll<HTMLElement>('[data-thumb]:not(.has-img)'))) {
      const url = src(slot.dataset.thumb ?? '');
      if (!url) continue;
      slot.classList.add('has-img');
      slot.innerHTML = `<img class="bm-thumb-img" src="${url}" alt="" draggable="false">`;
    }
  }

  private hoverSfx(pitch?: number): void {
    const now = performance.now();
    if (now - this.lastHoverSfx < HOVER_SFX_GAP) return;
    this.lastHoverSfx = now;
    this.actions.sfx?.('ui_hover', pitch);
  }

  get visible(): boolean {
    return this.root.style.display !== 'none' && !this.root.classList.contains('bm-leaving');
  }

  show(): void {
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = null;
    this.root.classList.remove('bm-leaving');
    this.root.style.display = '';
    this.syncHelp();
    this.updateScale();
  }

  /** Las letras de las teclas sobre los botones (R, U, X, F, B, Tab, Re Pág, 1–9) solo con la ayuda abierta. */
  private syncHelp(): void {
    this.root.classList.toggle('bm-help', !this.keysCollapsed);
  }

  hide(): void {
    this.hideConfirm();
    this.setTip(null, 0, 0);
    this.setInfo(null, 0, 0);
    this.hoverTile = null;
    this.updateFicha();
    this.pointerOverUi = false;
    if (this.root.style.display === 'none' || this.root.classList.contains('bm-leaving')) return;
    // Salida: la barra baja y los paneles se van a los lados; luego se oculta.
    this.root.classList.add('bm-leaving');
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null;
      this.root.classList.remove('bm-leaving');
      this.root.style.display = 'none';
    }, 240);
  }

  dispose(): void {
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    if (this.enterTimer) clearTimeout(this.enterTimer);
    this.root.remove();
  }

  /** Recalcula la escala si cambió el tamaño de la ventana. */
  updateScale(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const key = `${w}x${h}`;
    if (key === this.sizeKey) return;
    this.sizeKey = key;
    this.scale = uiScale(w, h);
    // Con `zoom` estandarizado (Chromium 128+, Firefox 126+) los porcentajes se resuelven en
    // píxeles visuales: la capa ocupa el 100 % y solo su contenido se escala (igual que la UI).
    this.root.style.setProperty('zoom', String(this.scale));
    this.measurePalette();
  }

  /** Alto (en píxeles de pantalla) que ocupa la paleta, para encuadrar el barco por encima. */
  get paletteHeightPx(): number {
    return this.visible ? this.palH : 0;
  }

  /** Mide la paleta (solo tras repintarla o cambiar el tamaño: evita forzar maquetación cada frame). */
  private measurePalette(): void {
    if (!this.visible) return;
    // Mientras sube con su rebote, su caja no es la final: se mide en el siguiente repintado.
    if (this.palette.getAnimations?.().some((an) => an.playState === 'running')) return;
    const r = this.palette.getBoundingClientRect();
    this.palH = Math.max(0, window.innerHeight - r.top);
  }

  private onClick(e: MouseEvent): void {
    const t = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    if (!t) {
      // Clic en el fondo del diálogo: cancelar.
      if (e.target === this.modal) this.actions.cancel();
      return;
    }
    // Aplastamiento al pulsar (se relanza en cada clic); bloqueada, dice que no con la cabeza.
    const fx = t.classList.contains('locked') ? 'bm-shake' : 'bm-press';
    t.classList.remove('bm-press', 'bm-shake');
    void t.offsetWidth;
    t.classList.add(fx);
    const v = t.dataset.v ?? '';
    switch (t.dataset.act) {
      case 'cat':
        this.actions.selectCategory(v as ModuleCategory);
        break;
      case 'mod':
        this.actions.selectModule(v);
        break;
      case 'demolish':
        this.actions.toggleDemolish();
        break;
      case 'expand':
        this.actions.requestExpand();
        break;
      case 'upgrade':
        this.actions.toggleUpgrade();
        break;
      case 'upmod':
        this.actions.pickUpgrade(Number(v));
        break;
      case 'level':
        this.actions.setLevel(Number(v));
        break;
      case 'rotate':
        this.actions.rotate();
        break;
      case 'recenter':
        this.actions.resetView();
        break;
      case 'exit':
        this.actions.exit();
        break;
      case 'confirm':
        this.actions.confirm();
        break;
      case 'cancel':
        this.actions.cancel();
        break;
      case 'keys':
        this.toggleKeys();
        this.actions.sfx?.('ui_clic');
        break;
    }
  }

  /* ---------------- Selector de nivel ---------------- */

  renderLevels(levels: number, current: number, allowed: (l: number) => boolean | null): void {
    setHtml(this.levels, levelsHtml(levels, current, allowed));
  }

  /* ---------------- Paleta ---------------- */

  renderPalette(m: PaletteModel, rotateEnabled: boolean): void {
    const tool: PaletteTool = m.upgrade ? 'upgrade' : m.demolish ? 'demolish' : 'build';
    setHtml(this.tabs, tabsHtml(m.category, tool));
    setHtml(this.tools, toolsHtml(tool, rotateEnabled));

    const { html, fichas } = paletteTilesHtml(m);
    this.fichas = fichas;
    // Lista nueva (otra categoría o herramienta): las piezas entran escalonadas, con rebote.
    const listKey = `${tool}|${tool === 'build' ? m.category : ''}`;
    if (listKey !== this.listKey) {
      const first = this.listKey === '';
      this.listKey = listKey;
      if (!first) this.cards.scrollLeft = 0;
      this.cards.classList.add('bm-enter');
      if (this.enterTimer) clearTimeout(this.enterTimer);
      this.enterTimer = setTimeout(() => {
        this.enterTimer = null;
        this.cards.classList.remove('bm-enter');
      }, 900);
    }
    if (setHtml(this.cards, html)) this.refreshThumbs();
    if (m.upgrade && m.upgrades) this.patchUpgradeProgress(m.upgrades);
    this.palette.classList.toggle('demolishing', m.demolish);
    this.palette.classList.toggle('upgrading', m.upgrade);
    const sel = m.selected && !m.demolish && !m.upgrade ? `m:${m.selected}` : null;
    if (sel && sel !== this.selectedTile) {
      // Elegida con 1–9: si la fila no cabe, se desliza hasta ella.
      this.cards.querySelector<HTMLElement>(`[data-tile="${CSS.escape(sel)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
    this.selectedTile = sel;
    this.updateFicha();
    this.measurePalette();
  }

  /* ---------------- Ficha flotante ---------------- */

  /** Con el fantasma en el barco, el rótulo del cursor ya cuenta la pieza: su ficha se oculta. */
  setPlacing(on: boolean): void {
    if (on === this.placing) return;
    this.placing = on;
    this.updateFicha();
  }

  private updateFicha(): void {
    const key = this.hoverTile ?? (this.placing ? null : this.selectedTile);
    const data = key ? this.fichas.get(key) : undefined;
    if (!key || !data || !this.visible) {
      if (this.fichaKey) {
        this.ficha.classList.remove('show');
        this.fichaKey = '';
      }
      return;
    }
    const html = data.kind === 'mod' ? moduleFichaHtml(data.card) : data.kind === 'x' ? expansionFichaHtml(data.x) : upgradeFichaHtml(data.u);
    setHtml(this.ficha, html);
    this.ficha.classList.toggle('sel', key === this.selectedTile);
    if (key !== this.fichaKey) {
      // Otra pieza: la ficha vuelve a saltar.
      this.fichaKey = key;
      this.ficha.classList.remove('show');
      void this.ficha.offsetWidth;
      this.ficha.classList.add('show');
    }
    this.placeFicha();
  }

  /** Coloca la ficha encima de su pieza, sin salirse de la pantalla. */
  private placeFicha(): void {
    if (!this.fichaKey) return;
    const tile = this.cards.querySelector<HTMLElement>(`[data-tile="${CSS.escape(this.fichaKey)}"]`);
    if (!tile) return;
    const s = this.scale;
    const r = tile.getBoundingClientRect();
    const pr = this.palette.getBoundingClientRect();
    const w = this.ficha.getBoundingClientRect().width || 260 * s;
    const vw = window.innerWidth;
    let left = r.left + r.width / 2 - w / 2;
    // Dentro del muelle (no tapa el corte del barco de la izquierda) y de la pantalla.
    left = Math.max(Math.max(8, pr.left), Math.min(vw - w - 8, left));
    this.ficha.style.left = `${left / s}px`;
    // Por encima de las pestañas, que asoman sobre el borde del muelle.
    this.ficha.style.bottom = `${(window.innerHeight - pr.top) / s + 40}px`;
    // Pico de la ficha apuntando a la pieza.
    const arrow = Math.max(18, Math.min(w - 18, r.left + r.width / 2 - left));
    this.ficha.style.setProperty('--arrow', `${arrow / s}px`);
  }

  /** Progreso de las mejoras en obras (sin repintar las piezas: no se pierde el clic). */
  private patchUpgradeProgress(list: UpgradePreview[]): void {
    for (const u of list) {
      if (u.state !== 'busy') continue;
      const pct = Math.floor((u.progress ?? 0) * 100);
      const bar = this.cards.querySelector<HTMLElement>(`[data-up-bar="${u.id}"]`);
      const txt = this.cards.querySelector<HTMLElement>(`[data-up-text="${u.id}"]`);
      if (bar) bar.style.width = `${pct}%`;
      if (txt) {
        const t = `${pct} %`;
        if (txt.textContent !== t) txt.textContent = t;
      }
    }
  }

  /** Actualiza solo la barra de progreso de la ampliación (cambia cada frame). */
  setExpansionProgress(p: number): void {
    const bar = this.cards.querySelector<HTMLElement>('[data-prog="expansion"]');
    const txt = this.cards.querySelector<HTMLElement>('[data-prog-text="expansion"]');
    const pct = Math.floor(p * 100);
    if (bar) bar.style.width = `${pct}%`;
    if (txt) txt.textContent = `${pct} %`;
  }

  /* ---------------- Resumen del barco ---------------- */

  renderSummary(s: ShipSummary): void {
    setHtml(this.summary, summaryHtml(s));
  }

  /* ---------------- Atajos ---------------- */

  renderKeys(mode: BuildHintMode): void {
    setHtml(this.hints, hintsHtml(mode));
    if (this.keysCollapsed) {
      setHtml(this.keys, `<button type="button" class="bm-keys-toggle" data-act="keys" aria-label="Ayuda (H)" data-tip="Ayuda (H)"><span class="bm-keys-q">?</span></button>`);
      this.keys.classList.remove('open');
      return;
    }
    this.keys.classList.add('open');
    const rows: [string, string][] = [];
    if (mode === 'place') {
      rows.push(['Clic', 'Construir'], ['R', 'Girar'], ['Clic der. · Esc', 'Soltar']);
    } else if (mode === 'demolish') {
      rows.push(['Clic', 'Desmontar'], ['Clic der. · Esc', 'Dejar de demoler']);
    } else if (mode === 'upgrade') {
      rows.push(['Clic · 1–9', 'Mejorar'], ['Clic der. · Esc · U', 'Dejar de mejorar']);
    } else {
      rows.push(['1–9', 'Elegir pieza'], ['Tab · Mayús+Tab', 'Categoría'], ['U', 'Mejorar'], ['X', 'Demoler']);
    }
    rows.push(['Q E · Arrastre der.', 'Girar vista'], ['Rueda', 'Zoom'], ['WASD', 'Mover'], ['F', 'Centrar vista'], ['Re Pág · Av Pág', 'Nivel'], ['B · Esc', 'Salir']);
    const body = rows.map(([k, t]) => `<div class="bm-key"><span class="k">${k.split(' · ').map(kbd).join('')}</span><span class="t">${esc(t)}</span></div>`).join('');
    setHtml(this.keys, `<div class="bm-keys-title">${gl('keyboard')}Atajos<button type="button" class="bm-keys-hide" data-act="keys" aria-label="Cerrar la ayuda (H)" data-tip="Cerrar (H)">${kbd('H')}</button></div>${body}`);
  }

  toggleKeys(): void {
    this.keysCollapsed = !this.keysCollapsed;
    this.keys.dataset.html = '';
    this.syncHelp();
  }

  /* ---------------- Rótulo junto al cursor ---------------- */

  /** `x`, `y` en píxeles de pantalla relativos al lienzo. */
  setTip(m: TipModel | null, x: number, y: number): void {
    if (!m) {
      this.tip.classList.remove('show');
      return;
    }
    const html = `<div class="bm-tip-title">${m.tone === 'bad' || m.tone === 'warn' ? gl('alert') : m.tone === 'ok' ? gl('check') : gl('info')}<b>${esc(m.title)}</b></div>${m.icon ? `<div class="bm-tip-text bm-tip-ico" title="${esc(m.text)}">${m.icon}</div>` : m.text ? `<div class="bm-tip-text">${esc(m.text)}</div>` : ''}${m.sub ? `<div class="bm-tip-sub">${drawKeys(m.sub)}</div>` : ''}`;
    setHtml(this.tip, html);
    this.tip.className = `bm-tip show ${m.tone}`;
    this.position(this.tip, x, y, true);
  }

  /** Ficha de información de un módulo (y vista previa de demolición si procede). */
  setInfo(m: ModuleInfo | null, x: number, y: number, demolish?: DemolishPreview | null, upgrade?: UpgradePreview | null): void {
    if (!m) {
      this.info.classList.remove('show');
      return;
    }
    const glyphName = MODULE_GLYPH[m.type] ?? 'box';
    let html = `<div class="bm-info-head">${gl(glyphName)}<b>${esc(m.name)}</b><span class="bm-info-lvl">${esc(levelName(m.level))}</span></div>`;
    if (m.maxTier > 1) html += `<div class="bm-info-tier">${tierPips(m.tier, m.maxTier, !!m.upgrade)}</div>`;
    html += `<div class="bm-info-state ${m.tone}">${esc(m.state)}</div>`;
    if (m.progress !== null) html += `<div class="bm-bar work"><i style="width:${Math.round(m.progress * 100)}%"></i></div>`;
    // Mejora en obras (la ficha de la herramienta Mejorar la cuenta con más detalle).
    if (m.upgrade && !upgrade) {
      const up = m.upgrade;
      const p = Math.floor(up.progress * 100);
      const when = up.paused ? 'parada mientras arde' : up.etaMin !== null ? `faltan ${durationText(up.etaMin)}` : '';
      html += `<div class="bm-info-line ${up.paused ? 'bad' : 'warn'}">Mejorando a ${esc(up.name)} · ${p} %${when ? ` · ${esc(when)}` : ''}</div><div class="bm-bar ${up.paused ? 'bad' : 'work'}"><i style="width:${p}%"></i></div>`;
    }
    if (m.condition !== null) {
      const c = Math.round(m.condition);
      html += `<div class="bm-info-cond" aria-label="Condición">${gl('wrench')}<div class="bm-bar ${c < 50 ? 'bad' : c < 80 ? 'warnb' : 'goodb'}"><i style="width:${c}%"></i></div><b>${c} %</b></div>`;
    }
    for (const l of m.lines) html += `<div class="bm-info-line">${esc(l)}</div>`;
    if (demolish) {
      if (demolish.ok) {
        const refund = demolish.refund.length ? demolish.refund.map((r) => `${r.qty}× ${esc(r.name)}`).join(', ') : 'nada';
        html += `<div class="bm-info-foot bad">${gl('trash')}<span><b>Clic: ${demolish.inConstruction ? 'cancelar la obra' : 'desmontar'}</b><br>Recuperas: ${refund}</span></div>`;
        for (const l of demolish.losses) html += `<div class="bm-info-loss">${gl('alert')}<span>${esc(l)}</span></div>`;
      } else {
        const hint = demolish.hint ? `<br><span class="bm-info-hint">${esc(demolish.hint)}</span>` : '';
        html += `<div class="bm-info-foot warn">${gl('lock')}<span>${esc(demolish.reason ?? 'No se puede desmontar')}${hint}</span></div>`;
      }
    }
    if (upgrade) html += this.upgradeInfoHtml(upgrade);
    setHtml(this.info, html);
    this.info.classList.add('show');
    this.info.classList.toggle('wide', !!upgrade);
    this.position(this.info, x, y, true);
  }

  /** Parte de la ficha con la mejora siguiente (herramienta Mejorar). */
  private upgradeInfoHtml(u: UpgradePreview): string {
    const hint = (h: string | null) => (h ? `<br><span class="bm-info-hint">${esc(h)}</span>` : '');
    if (u.state === 'none') return `<div class="bm-info-foot dim">${gl('info')}<span>${esc(u.reason ?? 'No admite mejoras')}</span></div>`;
    if (u.state === 'max') return `<div class="bm-info-foot good">${gl('check')}<span><b>${esc(u.reason ?? 'Nivel máximo')}</b></span></div>`;
    if (u.state === 'busy') {
      const p = Math.floor((u.progress ?? 0) * 100);
      // Parada (arde): ni cuenta atrás, ni «se sigue usando», ni el martillo, que ahora no ayuda.
      const how = u.paused
        ? `<div class="bm-info-line bad">${esc(upgradeProgressText(u))}.</div><div class="bm-info-line"><span class="bm-info-hint">${esc(u.hint ?? UPGRADE_STALL_HINT)}</span></div>`
        : `<div class="bm-info-line" data-tip="${u.inUse ? 'Se sigue usando mientras tanto; el martillo acelera la obra' : 'El martillo acelera la obra'}">${esc(upgradeProgressText(u))}</div>`;
      return (
        `<div class="bm-up-next">${gl(u.paused ? 'fire' : 'hammer')}<span>Mejorando a <b>${esc(u.nextName ?? '')}</b></span></div>` +
        `<div class="bm-bar ${u.paused ? 'bad' : 'work'}"><i style="width:${p}%"></i></div>` +
        how +
        `<div class="bm-info-foot bad">${gl('trash')}<span><b>Clic: cancelar la mejora</b><br>Recuperas: ${u.cost.map((c) => `${c.need}× ${esc(c.name)}`).join(', ')}</span></div>`
      );
    }
    let html =
      `<div class="bm-up-next" data-tip="${esc(u.desc ?? '')}">${gl('arrow')}<span>Nv ${u.toTier ?? ''}: <b>${esc(u.nextName ?? '')}</b></span></div>` +
      (u.effects.length ? `<div class="bm-card-stats">${u.effects.map(statHtml).join('')}</div>` : '') +
      `<div class="bm-card-cost">${u.cost.map(costHtml).join('')}</div>` +
      (u.timeText ? `<div class="bm-info-line" data-tip="Se sigue usando mientras dura la obra">${gl('clock')} ${esc(u.timeText)}</div>` : '');
    if (u.state === 'ok') html += `<div class="bm-info-foot good">${gl('star')}<span><b>Clic: mejorar</b></span></div>`;
    else if (u.state === 'cost') html += `<div class="bm-info-foot warn">${gl('alert')}<span>${esc(u.reason ?? '')}${hint(u.hint)}</span></div>`;
    else html += `<div class="bm-info-foot bad">${gl('lock')}<span>${esc(u.reason ?? 'No se puede mejorar')}${hint(u.hint)}</span></div>`;
    return html;
  }

  /**
   * Coloca un rótulo junto al cursor sin salirse de la pantalla (ver `tooltipPos`).
   * `avoidPalette`: si el cursor está por encima de la paleta, el rótulo no se mete encima de ella.
   */
  private position(e: HTMLElement, x: number, y: number, avoidPalette = false): void {
    const s = this.scale;
    const r = e.getBoundingClientRect();
    const p = tooltipPos({
      x,
      y,
      w: r.width || 240 * s,
      h: r.height || 80 * s,
      scale: s,
      viewW: window.innerWidth,
      viewH: window.innerHeight,
      paletteTop: avoidPalette ? window.innerHeight - this.paletteHeightPx : null,
    });
    // Los px de estilo dentro de la capa se multiplican por su zoom.
    e.style.left = `${p.left / s}px`;
    e.style.top = `${p.top / s}px`;
  }

  /* ---------------- Confirmación ---------------- */

  get confirmOpen(): boolean {
    return this.modal.classList.contains('show');
  }

  showConfirm(c: ConfirmModel): void {
    const items = c.items.length
      ? `${c.itemsLabel ? `<div class="bm-confirm-label">${esc(c.itemsLabel)}</div>` : ''}<div class="bm-confirm-items">${c.items
          .map((i) => {
            const miss = i.have !== undefined && i.have < i.qty;
            return `<span class="bm-cost big${miss ? ' miss' : ''}"><i class="bm-item">${itemIcon(i.id)}</i>${i.have !== undefined ? `<b>${i.have}</b><span class="bm-need">/${i.qty}</span>` : `<b>${i.qty}×</b>`}<span class="bm-cost-name">${esc(i.name)}</span></span>`;
          })
          .join('')}</div>`
      : '';
    const html =
      `<div class="bm-confirm panel${c.danger ? ' danger' : ''}" role="dialog" aria-modal="true" aria-label="${esc(c.title)}">` +
      `<div class="bm-confirm-title">${gl(c.glyph)}<span>${esc(c.title)}</span></div>` +
      c.lines.map((l, i) => `<p data-cf-line="${i}">${esc(l)}</p>`).join('') +
      (c.progress !== undefined ? `<div class="bm-bar ${c.progressTone ?? 'work'} bm-confirm-bar"><i data-cf-bar style="width:${Math.round(Math.max(0, Math.min(1, c.progress)) * 100)}%"></i></div>` : '') +
      (c.chips?.length ? `<div class="bm-card-stats bm-confirm-chips">${c.chips.map(statHtml).join('')}</div>` : '') +
      items +
      (c.note ? `<div class="bm-confirm-note">${gl('box')}<span>${esc(c.note)}</span></div>` : '') +
      (c.warnings ?? []).map((w) => `<div class="bm-confirm-warn" role="alert">${gl('alert')}<span>${esc(w)}</span></div>`).join('') +
      // Como un mando: la tecla dibujada y el verbo («Esc Volver», «Intro Mejorar»).
      `<div class="bm-confirm-actions"><button type="button" class="btn" data-act="cancel">${kbd('Esc')} Volver</button><button type="button" class="btn primary${c.danger ? ' bm-danger' : ''}" data-act="confirm">${kbd('Intro')} ${esc(c.confirmLabel)}</button></div>` +
      `</div>`;
    setHtml(this.modal, html);
    this.modal.classList.add('show');
    this.confirmShape = confirmShape(c);
  }

  /**
   * Pone al día el diálogo abierto (la obra avanza o se para mientras se lee). Si solo cambian los
   * textos y la barra, los parchea sin repintar: así no se pierde un clic a medias en sus botones.
   */
  patchConfirm(c: ConfirmModel): void {
    if (!this.confirmOpen) return;
    if (confirmShape(c) !== this.confirmShape) {
      this.showConfirm(c);
      return;
    }
    c.lines.forEach((l, i) => {
      const p = this.modal.querySelector<HTMLElement>(`[data-cf-line="${i}"]`);
      if (p && p.textContent !== l) p.textContent = l;
    });
    const bar = this.modal.querySelector<HTMLElement>('[data-cf-bar]');
    if (bar && c.progress !== undefined) {
      bar.style.width = `${Math.round(Math.max(0, Math.min(1, c.progress)) * 100)}%`;
      // Obra en marcha o parada (arde): el color de la barra, sin repintar el diálogo.
      const tone = c.progressTone ?? 'work';
      const box = bar.parentElement;
      if (box && !box.classList.contains(tone)) {
        box.classList.remove('work', 'bad');
        box.classList.add(tone);
      }
    }
  }

  hideConfirm(): void {
    if (!this.modal.classList.contains('show')) return;
    this.modal.classList.remove('show');
    this.pointerOverUi = false;
  }
}
