/**
 * Panel de INVENTARIO con pestañas:
 *  - Objetos: 24 ranuras (las 8 primeras = barra rápida), arrastrar y soltar, usar (clic derecho o
 *    doble clic), ficha del objeto, prenda equipada con "Quitar", estado del jugador.
 *  - Fabricar: recetas a mano (se fabrican aquí) y de referencia por estación (tengo/necesito).
 *  - Diario: situaciones en curso con objetivos, diario de a bordo, travesía, estadísticas, consejos;
 *    y el Cuaderno del Albatros (hojas leídas y las que faltan, ver story.ts).
 *  - Barco: energía, agua, tripulación y camas, despensa y módulos con problemas.
 */
import { helpTip } from './tip';
import { ITEMS } from '../../data/items';
import { REGIONS } from '../../data/regions';
import type { StationKind } from '../../data/recipes';
import { npcRoleName } from '../../sim/npc';
import { HOTBAR_SLOTS } from '../../sim/constants';
import { eventStatusText } from '../../sim/events';
import { healthRatePerHour, playerConditions, warmthEnvironment } from '../../sim/needs';
import { clockText, dayOf } from '../../sim/time';
import { resumeTutorial } from '../../sim/tutorial';
import { currentRegion, isAnchored } from '../../sim/voyage';
import { weatherName } from '../../sim/weather';
import type { UiEnv } from '../env';
import { dayClock, duration, itemName, num, signed } from '../fmt';
import { EVENT_GLYPH, MODULE_GLYPH } from '../icons';
import { bedSummary, CATEGORY_NAMES, eventTone, foodSummary, itemEffects, moduleIssues, recipeRows, sortedEvents, sortInventory, toolUse, useVerb } from '../model';
import { cx, h, type VInput, type VNode } from '../vdom';
import { storyStatus } from '../../sim/actions';
import { ensureNotebookFont, notebookView } from '../story';
import { collectionPage } from '../collection';
import { achievementCount, achievementsView, rankCard } from './achievements';
import { bar, btn, empty, gl, grid, icon, kbd, meter, section, type SlotOpts } from '../widgets';
import type { PanelView } from './index';
import { craftFeedback, mainOutput, STATION_GLYPH, STATION_LABEL, recipeDetail, recipeRow } from './crafting';

const TABS: { id: string; label: string; glyph: string; key: string }[] = [
  { id: 'objetos', label: 'Objetos', glyph: 'bag', key: 'Tab' },
  { id: 'fabricar', label: 'Fabricar', glyph: 'hammer', key: 'C' },
  { id: 'diario', label: 'Diario', glyph: 'book', key: 'J' },
  { id: 'barco', label: 'Barco', glyph: 'ship', key: '' },
];

export function renderInventory(env: UiEnv): PanelView {
  const tab = env.ps.tab ?? 'objetos';
  const tabs = h(
    'nav',
    { class: 'pn-tabs', role: 'tablist' },
    TABS.map((t) =>
      h(
        'button',
        {
          key: t.id,
          type: 'button',
          role: 'tab',
          class: cx('tab', tab === t.id && 'active'),
          'aria-selected': tab === t.id ? 'true' : 'false',
          onclick: () => {
            env.ps.tab = t.id;
            env.tip.hide();
            env.refresh();
          },
        },
        gl(t.glyph),
        t.label,
        t.key ? kbd(t.key) : null,
      ),
    ),
  );
  let body: VInput;
  switch (tab) {
    case 'fabricar':
      body = craftTab(env);
      break;
    case 'diario':
      body = diaryTab(env);
      break;
    case 'barco':
      body = shipTab(env);
      break;
    default:
      body = itemsTab(env);
  }
  const st = env.ctx.sim.state;
  const used = st.player.inventory.slots.filter((s) => !!s).length;
  return {
    title: 'Inventario',
    // Huecos: la mochila con un aro que se llena (rojo si no cabe nada más), sin cifras.
    head: h('div', { class: 'pn-chips' }, bagFill(used, st.player.inventory.slots.length)),
    glyph: 'bag',
    tabs,
    body,
    // Material de cada pestaña (lona de la mochila, libro de recetas, cuaderno, plano del barco).
    cls: `pn-wide inv-tab-${tab}`,
  };
}

/* ================================================================== */
/* Objetos                                                             */
/* ================================================================== */

/** Ranura que se enseña si no hay ninguna elegida: la de la mano o, si está vacía, la primera con algo. */
export function shownSlot(slots: readonly ({ id: string } | null | undefined)[], hotbar: number): number | null {
  if (slots[hotbar]) return hotbar;
  const i = slots.findIndex((s) => !!s);
  return i >= 0 ? i : null;
}

function itemsTab(env: UiEnv): VNode {
  const sim = env.ctx.sim;
  const p = sim.state.player;
  const inv = p.inventory;
  // Sin elegir nada, la ficha enseña lo que llevas en la mano (o lo primero que haya): nunca una
  // hoja en blanco pidiendo que elijas.
  const sel = env.ps.sel ?? shownSlot(inv.slots, p.hotbar);
  const selStack = sel !== null ? inv.slots[sel] : null;
  const player = { kind: 'player' as const };

  const slotOpts = (i: number): Partial<SlotOpts> => {
    const s = inv.slots[i];
    const def = s ? ITEMS[s.id] : undefined;
    const verb = def ? useVerb(def, i) : null;
    const hints = ['Arrastra para mover · 1-8: a la barra rápida'];
    if (verb) hints.unshift(`Clic derecho o doble clic: ${verb}`);
    return {
      selected: sel === i,
      hotkey: i < HOTBAR_SLOTS ? i + 1 : undefined,
      cls: i < HOTBAR_SLOTS && i === p.hotbar ? 'held' : undefined,
      hints,
      onClick: () => {
        env.ps.sel = env.ps.sel === i ? null : i;
        env.refresh();
      },
      onUse: () => useSlot(env, i),
    };
  };

  return h(
    'div',
    { class: 'inv-layout' },
    h(
      'div',
      { class: 'inv-left' },
      h('div', { class: 'grid-label', title: 'Teclas 1-8 · rueda del ratón' }, gl('hand'), 'Barra rápida'),
      grid(env, player, 8, (i) => slotOpts(i), 0, HOTBAR_SLOTS),
      h(
        'div',
        { class: 'grid-label' },
        gl('bag'),
        'Mochila',
        // Los controles, en la «?» junto al título (sin frases bajo la rejilla).
        helpTip('Arrastra para ordenar · Clic der. o doble clic: usar o empuñar (una herramienta de la mochila pasa a la barra) · Con el ratón encima, 1–8 la lleva a la barra rápida'),
        h('span', { class: 'grid-label-act' }, btn('Ordenar', () => sortBackpack(env), { small: true, title: 'Junta las pilas y ordena la mochila por tipo (la barra rápida no se toca)' })),
      ),
      grid(env, player, 8, (i) => slotOpts(i), HOTBAR_SLOTS),
    ),
    h('div', { class: 'inv-right scroll' }, detailSection(env, sel, selStack)),
    // Abajo, a lo ancho: la prenda puesta y tu estado en fichas con icono.
    h('div', { class: 'inv-bottom' }, equipSection(env), statusSection(env)),
  );
}

/** Ordena la mochila (ranuras 9-24) con movimientos reales de la simulación. */
function sortBackpack(env: UiEnv): void {
  const sim = env.ctx.sim;
  const inv = sim.state.player.inventory;
  const player = { kind: 'player' as const };
  const n = sortInventory(inv, HOTBAR_SLOTS, inv.slots.length, (a, b) => sim.moveItem(player, a, player, b).ok);
  env.ps.sel = null;
  env.toast(n ? 'Mochila ordenada' : 'La mochila ya estaba ordenada', 'info');
  env.refresh();
}

function useSlot(env: UiEnv, i: number): void {
  const sim = env.ctx.sim;
  const s = sim.state.player.inventory.slots[i];
  if (!s) return;
  if (i >= HOTBAR_SLOTS && ITEMS[s.id]?.category === 'herramienta') {
    const to = wieldFromSlot(env, i);
    if (to >= 0 && env.ps.sel === i) env.ps.sel = to;
    return;
  }
  env.act(sim.useItem(i), 'good');
}

/**
 * Empuña una herramienta de la mochila: la lleva a la barra rápida (a un hueco libre o, si está
 * llena, cambiándola por lo menos útil que no sea herramienta) y la selecciona. Devuelve la
 * ranura de la barra donde queda (o -1).
 */
export function wieldFromSlot(env: UiEnv, slot: number): number {
  const sim = env.ctx.sim;
  const player = { kind: 'player' as const };
  const inv = sim.state.player.inventory;
  let to = -1;
  for (let i = 0; i < HOTBAR_SLOTS; i++) {
    if (!inv.slots[i]) {
      to = i;
      break;
    }
  }
  if (to < 0) {
    // Barra llena: se intercambia con lo menos útil que no sea herramienta.
    const rank: Record<string, number> = { material: 0, pieza: 1, semilla: 2, combustible: 3, plano: 4, ropa: 5, medicina: 6, comida: 7, bebida: 8 };
    let best = Infinity;
    for (let i = HOTBAR_SLOTS - 1; i >= 0; i--) {
      const c = ITEMS[inv.slots[i]?.id ?? '']?.category;
      if (!c || c === 'herramienta') continue;
      const r = rank[c] ?? 9;
      if (r < best) {
        best = r;
        to = i;
      }
    }
  }
  if (to < 0) {
    env.act({ ok: false, msg: 'La barra rápida está llena de herramientas: arrastra una a la mochila' }, 'info');
    return -1;
  }
  const mv = sim.moveItem(player, slot, player, to);
  if (!mv.ok) {
    env.act(mv, 'info');
    return -1;
  }
  env.act(sim.useItem(to), 'good');
  return to;
}

/** Primera ranura libre de la barra rápida (o la seleccionada si están todas ocupadas). */
function hotbarTarget(env: UiEnv): number {
  const p = env.ctx.sim.state.player;
  for (let i = 0; i < HOTBAR_SLOTS; i++) if (!p.inventory.slots[i]) return i;
  return p.hotbar;
}

function detailSection(env: UiEnv, sel: number | null, stack: { id: string; qty: number } | null | undefined): VNode {
  const sim = env.ctx.sim;
  if (sel === null || !stack) {
    // Hueco vacío o mochila sin nada: solo la silueta de la mochila.
    return h('div', { class: 'it-detail it-none' }, h('div', { class: 'it-hero' }, gl('bag', 'gl it-ph')));
  }
  const def = ITEMS[stack.id];
  if (!def) return h('div', { class: 'it-detail it-none' }, empty('Objeto desconocido'));
  const verb = useVerb(def, sel);
  const effects = itemEffects(def, sim.state.unlocks);
  const use = toolUse(def);
  const actions: VInput[] = [];
  const isTool = def.category === 'herramienta';
  const held = isTool && sel < HOTBAR_SLOTS && sim.state.player.hotbar === sel;
  if (verb) {
    actions.push(
      btn(held ? 'En la mano' : verb, () => useSlot(env, sel), {
        primary: !held,
        disabled: held,
        glyph: def.category === 'plano' || def.category === 'documento' ? 'book' : def.category === 'ropa' ? 'shirt' : 'hand',
        title: isTool && sel >= HOTBAR_SLOTS ? 'La pasa a la barra rápida y la lleva en la mano' : undefined,
      }),
    );
  }
  if (sel >= HOTBAR_SLOTS && !isTool) {
    actions.push(
      btn('A la barra rápida', () => {
        const to = hotbarTarget(env);
        if (env.act(sim.moveItem({ kind: 'player' }, sel, { kind: 'player' }, to), 'info')) env.ps.sel = to;
        env.refresh();
      }, { glyph: 'arrow' }),
    );
  }
  actions.push(
    btn('Dejar en el suelo', () => {
      if (env.act(sim.dropItem(sel), 'info')) env.ps.sel = null;
    }, { glyph: 'box', title: 'Deja la pila en una caja a tus pies (no se pierde)' }),
  );
  // Ficha de juego: el dibujo grande flotando, el nombre grande, la categoría y los efectos con
  // icono; la descripción y el uso, al pasar el ratón por el dibujo.
  return h(
    'div',
    { class: 'it-detail', key: `it-${def.id}` },
    h('div', { class: 'it-hero', title: [def.desc, use].filter(Boolean).join(' ') || false }, h('i', { class: 'it-shadow' }), icon(def.id, 'ico it-ico')),
    h('div', { class: 'it-name' }, def.name, stack.qty > 1 ? h('span', { class: 'it-qty' }, ` ×${stack.qty}`) : null),
    h('div', { class: `it-cat cat-${def.category}` }, CATEGORY_NAMES[def.category]),
    effects.length ? h('div', { class: 'tip-fx it-fx' }, effects.map((e) => h('div', { class: `fx fx-${e.tone}` }, h('span', null, e.label), e.value ? h('b', { style: e.need ? `color: var(--${e.need})` : '' }, e.value) : null))) : null,
    h('div', { class: 'it-actions' }, actions),
  );
}

function equipSection(env: UiEnv): VNode {
  const sim = env.ctx.sim;
  const p = sim.state.player;
  const c = p.clothing;
  const def = c ? ITEMS[c] : undefined;
  return h(
    'div',
    { class: 'inv-equip' },
    h(
      'div',
      { class: 'equip-row', title: def ? `${def.name} · protección contra el frío ${Math.round((def.warmthProtection ?? 0) * 100)} %` : 'Ropa: sin abrigo' },
      h('div', { class: cx('slot', 'equip-slot', !c && 'empty'), title: def?.name ?? 'Sin abrigo' }, c ? icon(c) : gl('shirt', 'gl ph')),
      h(
        'div',
        { class: 'equip-info' },
        def ? h('div', { class: 'equip-pct' }, gl('thermo'), ` ${Math.round((def.warmthProtection ?? 0) * 100)} %`) : h('span', { class: 'muted' }, 'Sin abrigo'),
      ),
      c ? btn('Quitar', () => env.act(sim.unequipClothing(), 'info'), { small: true }) : null,
    ),
  );
}

const NEED_ROWS = [
  { k: 'health', label: 'Salud', glyph: 'health' },
  { k: 'hunger', label: 'Hambre', glyph: 'hunger' },
  { k: 'thirst', label: 'Sed', glyph: 'thirst' },
  { k: 'energy', label: 'Energía', glyph: 'energy' },
  { k: 'warmth', label: 'Calor', glyph: 'warmth' },
] as const;

function statusSection(env: UiEnv): VNode {
  const sim = env.ctx.sim;
  const p = sim.state.player;
  const n = p.needs as unknown as Record<string, number>;
  let rate = 0;
  let target = 50;
  let conds: { id: string; label: string; kind: string }[] = [];
  try {
    rate = healthRatePerHour(sim);
    target = warmthEnvironment(sim).target;
    conds = playerConditions(sim);
  } catch {
    /* estado incompleto */
  }
  return h(
    'div',
    { class: 'inv-status' },
    h(
      'div',
      { class: 'need-table' },
      NEED_ROWS.map((d) => {
        const v = Math.max(0, Math.min(100, n[d.k] ?? 0));
        let extra: string | null = null;
        if (d.k === 'health' && Math.abs(rate) > 0.05) extra = `${signed(rate, 1)}/h`;
        if (d.k === 'warmth' && Math.abs(target - v) > 2) extra = `tiende a ${Math.round(target)}`;
        return h(
          'div',
          // Sin cifras a la vista (como en el HUD): la barra lo dice; el número, en el título.
          { key: d.k, class: cx('nt-row', `n-${d.k}`, v < 30 && 'low'), title: `${d.label}: ${Math.round(v)} %${extra ? ` · ${extra}` : ''}`, 'aria-label': `${d.label}: ${Math.round(v)}` },
          gl(d.glyph, 'gl need-ico'),
          bar(v / 100, `var(--${d.k})`),
        );
      }),
    ),
    conds.length ? h('div', { class: 'cond-row' }, conds.map((c) => h('span', { key: c.id, class: `cond cond-${c.kind}` }, c.label))) : null,
  );
}

/* ================================================================== */
/* Fabricar                                                            */
/* ================================================================== */

const STATIONS: StationKind[] = ['mano', 'banco', 'taller', 'cocina', 'ahumadero'];

/** Dónde se fabrica lo de cada estación (pestaña Fabricar, recetas de consulta). */
const STATION_WHERE: Record<string, { where: string; missing: string; type: string }> = {
  banco: { where: 'En el banco de trabajo', missing: 'banco de trabajo', type: 'banco_trabajo' },
  taller: { where: 'En el taller (con electricidad)', missing: 'taller mecánico', type: 'taller' },
  cocina: { where: 'En la cocina (con fuego)', missing: 'cocina', type: 'cocina' },
  ahumadero: { where: 'En el ahumadero', missing: 'ahumadero', type: 'ahumadero' },
};

function craftTab(env: UiEnv): VNode {
  const sim = env.ctx.sim;
  const station = (env.ps.station as StationKind | undefined) ?? 'mano';
  const rows = recipeRows(sim, station);
  // A mano: la disponibilidad real viene de la simulación.
  const hand = station === 'mano' ? sim.stationRecipes(null) : [];
  const stateOf = (id: string): 'ok' | 'missing' | 'locked' => {
    const r = rows.find((x) => x.recipe.id === id)!;
    if (r.locked) return 'locked';
    return r.affordable ? 'ok' : 'missing';
  };
  let selId = env.ps.recipe ?? null;
  if (!selId || !rows.some((r) => r.recipe.id === selId)) selId = rows.find((r) => r.affordable)?.recipe.id ?? rows[0]?.recipe.id ?? null;
  const selRow = rows.find((r) => r.recipe.id === selId) ?? null;

  const chips = h(
    'div',
    { class: 'seg' },
    STATIONS.map((s) => {
      const n = recipeRows(sim, s).filter((r) => r.affordable).length;
      return h(
        'button',
        {
          key: s,
          type: 'button',
          class: cx('seg-btn', station === s && 'active'),
          // Marcapáginas con su icono; el nombre, solo en el elegido (y al pasar el ratón).
          title: STATION_LABEL[s],
          'aria-label': STATION_LABEL[s],
          onclick: () => {
            env.ps.station = s;
            env.ps.recipe = null;
            env.refresh();
          },
        },
        gl(STATION_GLYPH[s]),
        station === s ? STATION_LABEL[s] : null,
        // Sin cifra: un punto verde si en ese banco hay algo que ya puedes hacer.
        n ? h('span', { class: 'seg-dot can', title: n === 1 ? 'Hay 1 receta que puedes hacer ya' : `Hay ${n} recetas que puedes hacer ya`, 'aria-label': 'Puedes fabricar algo' }) : null,
      );
    }),
  );

  let detail: VNode;
  if (!selRow) detail = empty('No hay recetas aquí.');
  else {
    const r = selRow.recipe;
    if (station === 'mano') {
      const av = hand.find((a) => a.recipe.id === r.id);
      const reason = av?.reason ?? null;
      detail = recipeDetail(env, r, reason, btn('Fabricar', (e) => craftFeedback(env, e, mainOutput(r), env.act(sim.craftByHand(r.id), 'good'), '.ui-panels .pn-tabs .tab'), { primary: true, disabled: !av?.canCraft, glyph: 'hand' }), null);
    } else {
      const w = STATION_WHERE[station] ?? STATION_WHERE['banco']!;
      const has = sim.state.ship.modules.some((m) => m.status !== 'construction' && m.type === w.type);
      detail = recipeDetail(env, r, selRow.locked ? selRow.reason : null, null, h('span', null, gl(has ? 'info' : 'alert'), has ? w.where : `Falta ${w.missing} (B)`));
    }
  }
  return h(
    'div',
    { class: 'craft-layout' },
    h(
      'div',
      { class: 'craft-left' },
      chips,
      h(
        'div',
        { class: 'rc-list scroll' },
        rows.map((row) =>
          recipeRow(row.recipe, stateOf(row.recipe.id), row.recipe.id === selId, () => {
            env.ps.recipe = row.recipe.id;
            env.refresh();
          }),
        ),
      ),
    ),
    h('div', { class: 'craft-right scroll' }, detail),
  );
}

/* ================================================================== */
/* Diario                                                              */
/* ================================================================== */

/** Pestaña Diario: el diario de a bordo, el Cuaderno del Albatros o la Pecera (colección de peces). */
/**
 * Aro de progreso pequeño para una lengüeta: se llena con lo conseguido, sin cifras (la cuenta
 * exacta queda en el `title` y dentro de la página). A cero no se dibuja: nada que contar aún.
 */
export function progressRing(done: number, total: number, title: string): VNode | null {
  if (total <= 0 || done <= 0) return null;
  const f = Math.min(1, done / total);
  const c = 2 * Math.PI * 5;
  return h(
    'span',
    { class: cx('seg-ring', f >= 1 && 'full'), title, 'aria-label': title },
    h(
      'svg',
      { viewBox: '0 0 14 14', 'aria-hidden': 'true' },
      h('circle', { cx: 7, cy: 7, r: 5, class: 'trk' }),
      h('circle', { cx: 7, cy: 7, r: 5, class: 'arc', 'stroke-dasharray': `${(f * c).toFixed(2)} ${c.toFixed(2)}`, transform: 'rotate(-90 7 7)' }),
    ),
  );
}

/** Mochila de la cabecera con un aro que se llena según los huecos ocupados (rojo si está llena). */
function bagFill(used: number, total: number): VNode {
  const f = total > 0 ? Math.min(1, used / total) : 0;
  const c = 2 * Math.PI * 15;
  const title = `Mochila: ${used} de ${total} huecos ocupados`;
  return h(
    'span',
    { class: cx('bag-fill', f >= 1 && 'full', f >= 0.8 && f < 1 && 'almost'), title, 'aria-label': title },
    h(
      'svg',
      { viewBox: '0 0 36 36', 'aria-hidden': 'true' },
      h('circle', { cx: 18, cy: 18, r: 15, class: 'trk' }),
      f > 0 ? h('circle', { cx: 18, cy: 18, r: 15, class: 'arc', 'stroke-dasharray': `${(f * c).toFixed(2)} ${c.toFixed(2)}`, transform: 'rotate(-90 18 18)' }) : null,
    ),
    gl('bag'),
  );
}

function diaryTab(env: UiEnv): VNode {
  const view: string = env.ps.diary ?? 'log';
  const fish = typeof env.ctx.sim.fishCollection === 'function' ? env.ctx.sim.fishCollection() : null;
  let story: { read: number; total: number; aboard: boolean } = { read: 0, total: 0, aboard: false };
  try {
    const st = storyStatus(env.ctx.sim);
    story = { read: st.read.length, total: st.total, aboard: st.missing.some((p) => p.aboard !== null) };
  } catch {
    /* partida sin hilo narrativo */
  }
  const ach = typeof env.ctx.sim.achievements === 'function' ? achievementCount(env.ctx.sim) : null;
  // Marcadores de libro (no una segunda fila de pestañas): cintas de colores con su icono que asoman
  // por el canto derecho de la página; la elegida sale más y se une al papel.
  const tab = (id: 'log' | 'cuaderno' | 'pecera' | 'logros', glyphName: string, label: string, extra?: VInput): VNode =>
    h(
      'button',
      {
        key: id,
        type: 'button',
        class: cx('seg-btn', 'dmark', `dmark-${id}`, view === id && 'active'),
        'aria-label': label,
        onclick: () => {
          (env.ps as { diary?: string }).diary = id;
          env.refresh();
        },
      },
      h('span', { class: 'dmark-ico' }, gl(glyphName)),
      h('span', { class: 'dmark-t' }, label),
      extra ?? null,
    );
  const seg = h(
    'div',
    { class: 'diary-bar diary-marks', role: 'tablist' },
    tab('log', 'book', 'Diario'),
    // Sin fracciones: un sello si hay una hoja a bordo sin leer, si no un aro de progreso.
    tab(
      'cuaderno',
      'quill',
      'Cuaderno',
      story.aboard ? h('span', { class: 'seg-dot', 'data-tip': 'Hoja sin leer', 'aria-label': 'Hoja sin leer' }) : progressRing(story.read, story.total, `Hojas leídas: ${story.read} de ${story.total}`),
    ),
    fish && tab('pecera', 'fish', 'Pecera', progressRing(fish.caught, fish.total, `Especies pescadas: ${fish.caught} de ${fish.total}`)),
    ach && tab('logros', 'star', 'Logros', progressRing(ach.got, ach.total, `Logros conseguidos: ${ach.got} de ${ach.total}`)),
  );
  const page = view === 'cuaderno' ? notebookView(env) : view === 'pecera' && fish ? collectionPage(env) : view === 'logros' && ach ? achievementsView(env) : logTab(env);
  return h('div', { class: cx('diary', 'diary-with-marks', `diary-on-${view}`) }, h('div', { class: 'diary-pagewrap' }, page), seg);
}

/**
 * Entrada del diario en pocas palabras («Caña de pescar lista», «Camarote en obra»): sin el detalle
 * entre paréntesis ni dónde quedó. El texto completo sale en el cartelito al pasar el ratón.
 */
export function diaryShort(text: string): string {
  let t = text.trim();
  // Partidas guardadas antes del cambio: «Obra iniciada: Camarote (…)» y «Mejora iniciada: …».
  const obra = /^(?:Obra|Mejora) iniciada: ([^(.]+?)\s*(?:\(.*)?$/.exec(t);
  if (obra) return `${obra[1]} en obra`;
  // «Caña de pescar lista en el banco de trabajo (a la barra · 6)» → «Caña de pescar lista».
  const listo = /^(.+? list[oa]s?) en (?:el|la|los|las) [^(]+?(?:\s*\(.*\))?$/.exec(t);
  if (listo) return listo[1]!;
  // Detalle final entre paréntesis fuera.
  t = t.replace(/\s*\([^()]*\)\s*$/, '');
  return t;
}

/**
 * Diario de a bordo: un cuaderno manuscrito. A la izquierda, lo que pasa ahora (si pasa algo) y las
 * entradas agrupadas por día con la hora del barco («Día 1» · «07:00»); a la derecha, la travesía
 * y los sellos de lo conseguido (sin casillas a cero). Los consejos no se cuentan aquí.
 */
function logTab(env: UiEnv): VNode {
  // Letra manuscrita del cuaderno (la misma que las hojas de la capitana).
  ensureNotebookFont();
  const sim = env.ctx.sim;
  const st = sim.state;
  const evs = sortedEvents(st.events.active);
  // El diario cuenta la travesía: sin las líneas de servicio («Partida guardada…»).
  const log = [...st.log]
    .reverse()
    .filter((e) => !/^Partida guardada/.test(e.text))
    .slice(0, 60);
  const region = currentRegion(sim);
  const route = st.voyage.route;
  // Entradas por día (del más reciente al más antiguo).
  const days: { day: number; items: { at: number; text: string; kind: string; i: number }[] }[] = [];
  log.forEach((e, i) => {
    const d = dayOf(e.at);
    let g = days[days.length - 1];
    if (!g || g.day !== d) days.push((g = { day: d, items: [] }));
    g.items.push({ at: e.at, text: e.text, kind: e.kind, i });
  });
  const stamps = diaryStamps(env);
  return h(
    'div',
    { class: 'log-layout diary-book' },
    h(
      'div',
      { class: 'log-left scroll nb-paper diary-page' },
      evs.length
        ? h(
            'div',
            { class: 'ev-list diary-now' },
            evs.map((ev) =>
              h(
                'div',
                { key: ev.id, class: cx('ev-card', 'big', 'diary-note', `tone-${eventTone(ev.type)}`) },
                h('div', { class: 'ev-head' }, gl(EVENT_GLYPH[ev.type] ?? 'alert', 'gl ev-ico'), h('b', null, ev.title), h('span', { class: 'ev-time' }, eventStatusText(sim, ev))),
                ev.objectives.length
                  ? h(
                      'ul',
                      { class: 'ev-objs' },
                      ev.objectives.map((o, i) => h('li', { key: i, class: o.done ? 'done' : '' }, h('span', { class: 'ev-check' }, o.done ? gl('check') : null), o.text)),
                    )
                  : null,
                ev.choices.length ? h('div', { class: 'ev-hint' }, gl('helm'), 'Decide en el timón') : null,
              ),
            ),
          )
        : null,
      h(
        'div',
        { class: 'diary-days' },
        days.length
          ? days.map((g) =>
              h(
                'section',
                { key: `d${g.day}`, class: 'diary-day' },
                h('h3', { class: 'diary-date' }, `Día ${g.day}`),
                h(
                  'ol',
                  { class: 'log-list hand' },
                  g.items.map((e) => {
                    const short = diaryShort(e.text);
                    return h(
                      'li',
                      { key: `${e.at}-${e.i}-${e.text.length}`, class: `log-${e.kind}`, 'data-tip': short !== e.text ? e.text : dayClock(e.at) },
                      h('span', { class: 'log-at' }, clockText(e.at)),
                      h('span', { class: 'log-text' }, short),
                    );
                  }),
                ),
              ),
            )
          : h('p', { class: 'diary-empty' }, 'Página en blanco… por ahora.'),
      ),
    ),
    h(
      'div',
      { class: 'log-right scroll nb-paper diary-page right' },
      h(
        'div',
        { class: 'diary-voyage' },
        h('h3', { class: 'diary-date' }, region.name),
        h(
          'p',
          { class: 'diary-line' },
          `Día ${dayOf(st.time)} · ${weatherName(st.weather.kind).toLowerCase()} · ${isAnchored(sim) ? 'fondeados' : `${num(st.voyage.speed, 1)} nudos`}`,
        ),
        h('p', { class: 'diary-line faint' }, `${num(st.voyage.distance, 1)} millas navegadas`),
        route.length > 1 ? h('div', { class: 'route-chips' }, route.map((id, i) => h('span', { key: `${id}-${i}`, class: cx('route-chip', i === route.length - 1 && 'now') }, REGIONS[id]?.name ?? id))) : null,
      ),
      stamps.length
        ? h(
            'div',
            { class: 'diary-stamps' },
            stamps.map((x, i) => h('div', { key: x.key, class: 'stamp', style: `--r:${((i * 37) % 13) - 6}deg`, title: x.full, 'aria-label': `${x.full}: ${x.v}` }, gl(x.glyph), h('b', null, String(x.v)), h('span', null, x.label))),
          )
        : null,
      st.events.history.length
        ? h(
            'ul',
            { class: 'mini-list history hand' },
            [...st.events.history]
              .reverse()
              .slice(0, 6)
              .map((ev, i) =>
                h(
                  'li',
                  { key: `${ev.at}-${i}`, title: dayClock(ev.at) },
                  gl(EVENT_GLYPH[ev.type] ?? 'info', cx('gl', ev.success === true ? 'good' : ev.success === false ? 'danger' : '')),
                  h('span', { class: 'ml-name' }, ev.title),
                  h(
                    'span',
                    { class: 'ml-val faint' },
                    // Acierto o fallo con glifo SVG (antes «✓»/«✗», que dependían de la fuente).
                    ev.success === true ? [gl('check', 'gl ml-ok'), ' '] : ev.success === false ? [gl('close', 'gl ml-ko'), ' '] : null,
                    `Día ${dayOf(ev.at)}`,
                  ),
                ),
              ),
          )
        : null,
      // Con los consejos ocultos, una forma discreta de recuperarlos (sin contar cuántos se aprendieron).
      st.tutorial.dismissed
        ? btn(
            'Mostrar consejos',
            () => {
              resumeTutorial(sim);
              env.ctx.settings.tutorial = true;
              env.ctx.saveSettings();
              env.toast('Los consejos vuelven a aparecer', 'info');
              env.refresh();
            },
            { small: true, glyph: 'star' },
          )
        : null,
    ),
  );
}

/**
 * Sellos del diario: solo lo conseguido (nada de casillas a cero; «Días» cuenta los días completos a
 * bordo, así que no sale el primer día).
 */
export function diaryStamps(env: UiEnv): { key: string; glyph: string; label: string; full: string; v: number }[] {
  const st = env.ctx.sim.state;
  const s = st.player.stats;
  const all = [
    { key: 'dias', glyph: 'sun', label: 'Días', full: 'Días a bordo', v: s.daysSurvived },
    { key: 'hechos', glyph: 'hammer', label: 'Hechos', full: 'Objetos fabricados', v: s.itemsCrafted },
    { key: 'restos', glyph: 'waves', label: 'Restos', full: 'Restos rescatados', v: s.debrisCollected },
    { key: 'peces', glyph: 'fish', label: 'Peces', full: 'Peces pescados', v: s.fishCaught },
    { key: 'modulos', glyph: 'box', label: 'Obras', full: 'Módulos construidos', v: s.modulesBuilt },
    { key: 'arreglos', glyph: 'wrench', label: 'Arreglos', full: 'Reparaciones', v: s.repairs },
    { key: 'fuegos', glyph: 'fire', label: 'Fuegos', full: 'Fuegos apagados', v: s.firesPutOut },
  ];
  return all.filter((x) => Number.isFinite(x.v) && x.v > 0);
}

/** Ampliación del casco en obra (si la hay). */
function expansionMeter(env: UiEnv): VNode | null {
  const cs = env.ctx.sim.constructionStatus(-1);
  if (!cs) return null;
  return meter([gl('hammer'), cs.name], `${Math.floor(cs.progress * 100)} % · ≈ ${duration(cs.etaMin)}`, cs.progress, 'var(--accent)');
}

function kv(k: string, v: VInput): VNode {
  return h('div', { class: 'kv-row' }, h('span', { class: 'kv-k' }, k), h('span', { class: 'kv-v' }, v));
}


/* ================================================================== */
/* Barco                                                               */
/* ================================================================== */

function shipTab(env: UiEnv): VNode {
  const sim = env.ctx.sim;
  const st = sim.state;
  const u = st.utilities;
  const pw = u.power;
  const breakdown = sim.powerBreakdown();
  const food = foodSummary(sim);
  const beds = bedSummary(sim);
  const issues = moduleIssues(sim);
  const net = u.water.inPerHour - u.water.outPerHour;
  const present = st.npcs.filter((n) => n.awayUntil === null).length;

  const energy = section(
    h('span', null, gl('power'), 'Energía'),
    breakdown.length
      ? [
          h(
            'div',
            { class: 'kv' },
            kv('Generación', `${num(pw.generation, 1)} kW`),
            kv('Demanda', `${num(pw.demand, 1)} kW`),
            kv('Suministro', h('span', { class: pw.satisfaction < 0.5 ? 'danger' : pw.satisfaction < 0.95 ? 'warn' : 'good' }, `${Math.round(pw.satisfaction * 100)} %`)),
          ),
          pw.capacityKWh > 0 ? meter([gl('battery'), 'Baterías'], `${num(u.batteryKWh, 1)} / ${Math.round(pw.capacityKWh)} kWh`, u.batteryKWh / pw.capacityKWh, 'var(--energy)') : null,
          h(
            'ul',
            { class: 'mini-list' },
            breakdown.map((b) =>
              h(
                'li',
                { key: b.moduleId },
                gl(b.role === 'gen' ? 'power' : b.role === 'battery' ? 'battery' : 'plug'),
                h('span', { class: 'ml-name' }, b.name),
                h('span', { class: cx('ml-val', !b.on ? 'faint' : b.powered ? 'good' : 'warn') }, !b.on ? 'Apagado' : b.role === 'battery' ? 'Conectada' : b.role === 'gen' ? (b.powered ? `+${num(b.kw, 1)} kW` : 'Parado') : b.powered ? `−${num(b.kw, 1)} kW` : 'Sin energía'),
              ),
            ),
          ),
        ]
      : empty('Sin instalación eléctrica', 'plug'),
  );

  const water = section(
    h('span', null, gl('drop'), 'Agua potable'),
    meter('Depósitos', `${Math.floor(u.waterL)} / ${Math.round(u.water.capacityL)} L`, u.water.capacityL > 0 ? u.waterL / u.water.capacityL : 0, 'var(--thirst)'),
    h(
      'div',
      { class: 'kv' },
      kv('Entrada', `${num(u.water.inPerHour, 1)} L/h`),
      kv('Consumo y pérdidas', `${num(u.water.outPerHour, 1)} L/h`),
      kv('Balance', h('span', { class: net < -0.05 ? 'warn' : net > 0.05 ? 'good' : '' }, `${signed(net, 1)} L/h`)),
    ),
    st.ship.modules.some((m) => m.leak) ? h('div', { class: 'note warn' }, gl('leak'), 'Fuga en un depósito') : null,
  );

  const crew = section(
    h('span', null, gl('people'), 'Tripulación'),
    h('div', { class: 'kv' }, kv('A bordo', `${present + 1} (tú y ${present} habitante${present === 1 ? '' : 's'})`), kv('Camas', `${beds.assigned} ocupadas de ${beds.total}`)),
    beds.homeless.length ? h('div', { class: 'note warn' }, gl('bed'), `Sin cama: ${beds.homeless.join(', ')}`) : null,
    h(
      'ul',
      { class: 'mini-list' },
      st.npcs.map((n) =>
        h(
          'li',
          { key: n.id },
          gl(n.needs.mood >= 60 ? 'smile' : n.needs.mood >= 35 ? 'meh' : 'frown', cx('gl', n.needs.mood >= 60 ? 'good' : n.needs.mood >= 35 ? 'warn' : 'danger')),
          h('span', { class: 'ml-name' }, h('b', null, n.name), h('small', { class: 'faint' }, ` · ${npcRoleName(n, n.role)}`)),
          h('span', { class: 'ml-val muted' }, sim.npcStatus(n.id)),
        ),
      ),
    ),
  );

  const pantry = section(
    h('span', null, gl('food'), 'Despensa'),
    food.items.length
      ? [
          h(
            'div',
            { class: 'food-grid' },
            food.items.map((f) => h('div', { key: f.id, class: 'food-item', title: itemName(f.id) }, icon(f.id, 'ico ico-md'), h('b', null, String(f.qty)))),
          ),
          h('div', { class: cx('note', food.days < 1 ? 'warn' : '') }, gl('clock'), `≈ ${num(food.days, 1)} días · ${food.crew} bocas`),
        ]
      : empty('¡Sin comida!', 'alert'),
  );

  const status = section(
    h('span', null, gl('wrench'), 'Estado del barco'),
    h('div', { class: 'kv' }, kv('Eslora', `${st.ship.length * 4} m`), kv('Módulos', String(st.ship.modules.filter((m) => m.status !== 'construction').length))),
    expansionMeter(env),
    issues.length
      ? h(
          'ul',
          { class: 'mini-list issues' },
          issues.map((iss, i) =>
            h(
              'li',
              { key: `${iss.module.id}-${iss.kind}-${i}`, class: `sev-${iss.severity}` },
              gl(iss.kind === 'fire' ? 'fire' : iss.kind === 'leak' ? 'leak' : iss.kind === 'construction' ? 'hammer' : MODULE_GLYPH[iss.module.type] ?? 'wrench'),
              h('span', { class: 'ml-name' }, iss.name),
              h('span', { class: 'ml-val' }, iss.text),
            ),
          ),
        )
      : h('div', { class: 'note good' }, gl('check'), 'Todo en orden'),
  );

  const rank = typeof env.ctx.sim.rank === 'function' ? rankCard(env) : null;
  return h('div', { class: 'ship-layout scroll' }, rank, h('div', { class: 'ship-col' }, energy, water, status), h('div', { class: 'ship-col' }, crew, pantry));
}

