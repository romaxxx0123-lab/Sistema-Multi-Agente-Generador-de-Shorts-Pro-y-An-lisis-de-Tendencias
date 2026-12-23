/**
 * Piezas comunes de fabricación: fila de receta y ficha de receta (ingredientes tengo/necesito,
 * tiempo, estación, productos). Las usan la pestaña Fabricar y los paneles de estación.
 */
import { ITEMS } from '../../data/items';
import type { RecipeDef, StationKind } from '../../data/recipes';
import type { UiEnv } from '../env';
import { duration, itemName } from '../fmt';
import { ingredientRows } from '../model';
import { cx, h, type VInput, type VNode } from '../vdom';
import { chip, flyIcon, gl, icon } from '../widgets';

export const STATION_LABEL: Record<StationKind, string> = {
  mano: 'A mano',
  banco: 'Banco de trabajo',
  taller: 'Taller mecánico',
  cocina: 'Cocina',
  ahumadero: 'Ahumadero',
};

export const STATION_GLYPH: Record<StationKind, string> = {
  mano: 'hand',
  banco: 'hammer',
  taller: 'gear',
  cocina: 'pot',
  ahumadero: 'fire',
};

/** Primer producto de una receta (para el icono). */
export function mainOutput(r: RecipeDef): string {
  return Object.keys(r.outputs)[0] ?? Object.keys(r.inputs)[0] ?? '';
}

export type RecipeState = 'ok' | 'missing' | 'locked' | 'blocked';

/** Fila de la lista de recetas. */
export function recipeRow(r: RecipeDef, state: RecipeState, selected: boolean, onSelect: () => void): VNode {
  const out = mainOutput(r);
  const qty = r.outputs[out] ?? 1;
  const glyphName = state === 'ok' ? 'check' : state === 'locked' ? 'lock' : state === 'blocked' ? 'alert' : 'minus';
  return h(
    'div',
    { key: r.id, class: cx('rc-row', `st-${state}`, selected && 'sel'), onclick: onSelect, role: 'button', tabindex: 0 },
    icon(out, 'ico rc-ico'),
    h('div', { class: 'rc-name' }, h('b', null, r.name), qty > 1 ? h('span', { class: 'rc-qty' }, `×${qty}`) : null, r.time > 0 ? h('span', { class: 'rc-time' }, duration(r.time)) : null),
    gl(glyphName, 'gl rc-state'),
  );
}

/** Ficha completa de una receta. `reason` = por qué no se puede ahora (o null). */
export function recipeDetail(env: UiEnv, r: RecipeDef, reason: string | null, actions: VInput, note?: VInput): VNode {
  const out = mainOutput(r);
  const def = ITEMS[out];
  const rows = ingredientRows(env.ctx.sim, r.inputs);
  const outQty = r.outputs[out] ?? 1;
  const extra = Object.entries(r.outputs).filter(([id]) => id !== out);
  return h(
    'div',
    { class: 'rc-detail', key: `rd-${r.id}` },
    h(
      'div',
      // La descripción, al pasar el ratón: la ficha muestra el dibujo, cifras con icono y la acción.
      { class: 'rd-head', title: r.desc ?? def?.desc ?? false },
      h('div', { class: 'rd-hero' }, h('i', { class: 'rd-shadow' }), icon(out, 'ico rd-ico'), outQty > 1 ? h('b', { class: 'rd-mult' }, `×${outQty}`) : null),
      h(
        'div',
        { class: 'rd-titles' },
        h('div', { class: 'rd-name' }, r.name),
        h(
          'div',
          { class: 'rd-outs' },
          chip(r.time > 0 ? duration(r.time) : 'Al momento', 'dim', 'clock'),
          extra.map(([id, n]) => h('span', { key: id, class: 'rd-out', title: `${n}× ${itemName(id)}` }, icon(id, 'ico ico-sm'), `+${n}`)),
        ),
      ),
    ),
    // Ingredientes: dibujo con contador redondo (verde si alcanza, rojo si falta); el nombre, pequeño.
    h(
      'div',
      { class: 'rd-ings', title: 'Tienes / necesitas (cuenta lo de los almacenes)' },
      rows.map((row) => {
        const ok = row.have >= row.need;
        const stored = row.have - row.carried;
        return h(
          'div',
          { key: row.id, class: cx('ing', ok ? 'ok' : 'short'), title: `${itemName(row.id)}: tienes ${row.have} de ${row.need}${stored > 0 ? ` (${stored} en almacenes)` : ''}` },
          icon(row.id, 'ico ing-ico'),
          h('span', { key: `c${row.have}`, class: 'ing-count' }, h('b', null, String(row.have)), `/${row.need}`),
          h('span', { class: 'ing-name' }, itemName(row.id)),
        );
      }),
    ),
    reason ? h('div', { class: 'rd-reason' }, gl('alert'), reason) : null,
    note ? h('div', { class: 'rd-note' }, note) : null,
    actions ? h('div', { class: 'rd-actions' }, actions) : null,
  );
}

/**
 * Respuesta de una acción de fabricar que salió bien: sonido de aceptar y el dibujo del resultado
 * salta desde el botón y vuela a donde va (la mochila o la cola de la estación).
 */
export function craftFeedback(env: UiEnv, e: MouseEvent | null | undefined, itemId: string, ok: boolean, toSel: string): void {
  if (!ok) return;
  env.ctx.bus.emit('sfx', { name: 'ui_ok' });
  if (typeof document === 'undefined') return;
  const from = (e?.currentTarget as Element | null) ?? document.querySelector('.ui-panels .rd-actions .btn.primary');
  const to = document.querySelector(toSel);
  flyIcon(itemId, from, to);
}
