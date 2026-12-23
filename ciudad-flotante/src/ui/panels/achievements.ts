/**
 * PÁGINA «LOGROS» DEL DIARIO, FICHA DE RANGO DE LA PESTAÑA BARCO Y RANGO DE LA POSTAL DE PAUSA
 * (área progresión; datos de src/sim/progress.ts).
 *
 *  - Logros: rejilla de sellos; los conseguidos, en color con su día; el resto, en silueta con la
 *    pista y el avance («12/25»).
 *  - Ficha de rango: insignia, nombre, barra hacia el siguiente y sus requisitos como chapitas
 *    (verdes las cumplidas); con el último rango, «¡Rango máximo!».
 *  - Postal de pausa: insignia pequeña, nombre y «Siguiente: +1 habitante · Taller».
 */
import type { Simulation } from '../../sim/Simulation';
import { dayOf } from '../../sim/time';
import type { UiEnv } from '../env';
import { itemName } from '../fmt';
import { glyph, itemIcon } from '../icons';
import { rankBadge } from '../progress';
import { cx, h, type VNode } from '../vdom';
import { bar, gl } from '../widgets';

/** Página Logros: cabecera con el recuento y la rejilla de sellos. */
export function achievementsView(env: UiEnv): VNode {
  const list = env.ctx.sim.achievements();
  const got = list.filter((a) => a.done).length;
  return h(
    'div',
    { class: 'ach-page scroll' },
    h('div', { class: 'ach-head' }, gl('star'), `${got} de ${list.length}`, bar(list.length ? got / list.length : 0, 'var(--brass)')),
    h(
      'div',
      { class: 'ach-grid' },
      list.map((a) =>
        h(
          'div',
          {
            key: a.id,
            class: cx('ach', !a.done && 'locked'),
            style: { '--c': a.color },
            title: a.done ? `${a.name}: ${a.hint}` : a.hint,
            'aria-label': a.done ? `${a.name}, conseguido` : `Logro pendiente: ${a.hint}`,
            'data-nav': '',
          },
          h('span', { class: 'ach-seal', html: glyph(a.glyph) }),
          h('b', null, a.done ? a.name : '¿?'),
          a.done ? h('small', null, a.at !== null ? `Día ${dayOf(a.at)}` : '') : h('small', null, a.hint),
          !a.done && a.goal > 1 ? h('span', { class: 'ach-prog', title: `${a.have}/${a.goal}` }, h('i', { style: { width: `${Math.round((a.have / a.goal) * 100)}%` } })) : null,
        ),
      ),
    ),
  );
}

/** Recuento de logros para la lengüeta del Diario («5/24»). */
export function achievementCount(sim: Simulation): { got: number; total: number } {
  const list = sim.achievements();
  return { got: list.filter((a) => a.done).length, total: list.length };
}

/** Ficha de rango de la pestaña Barco. */
export function rankCard(env: UiEnv): VNode {
  const r = env.ctx.sim.rank();
  const next = r.next;
  return h(
    'div',
    { class: 'rk-card', 'aria-label': `Rango: ${r.name}` },
    rankBadge(r.index),
    h('div', { class: 'rk-title' }, h('small', null, 'Rango de la ciudad'), h('b', null, r.name)),
    next
      ? h('div', { class: 'rk-next' }, h('span', null, 'Siguiente: ', h('b', null, next.name)), bar(next.frac, 'var(--brass)'))
      : h('div', { class: 'rk-max' }, '¡Rango máximo!'),
    next
      ? h(
          'div',
          { class: 'rk-reqs' },
          next.reqs.map((q) =>
            h(
              'span',
              { key: `${q.kind}-${q.label}`, class: cx('rk-req', q.done && 'done', q.locked && 'locked'), title: q.done ? `${q.label}: hecho` : q.locked ? `${q.label}: hace falta su plano` : `${q.label}: falta ${q.missing}` },
              gl(q.done ? 'check' : q.locked ? 'lock' : q.glyph),
              q.label,
              q.kind === 'modulo' || q.done ? null : h('em', null, ` ${Math.min(q.have, q.need)}/${q.need}`),
            ),
          ),
        )
      : h('div', { class: 'rk-reqs' }, r.motto),
    next ? rewardRow(next.reward, next.blueprint, next.decorLabel) : null,
  );
}

/** Premio del siguiente rango: iconos con su cantidad, el plano y el adorno del barco. */
function rewardRow(items: { id: string; qty: number }[], blueprint: boolean, decor: string | null): VNode {
  return h(
    'div',
    { class: 'rk-gift', title: 'Premio del siguiente rango' },
    gl('star', 'gl rk-gift-star'),
    h('span', { class: 'rk-gift-cap' }, 'Premio'),
    blueprint ? h('span', { key: 'plano', class: 'rk-gift-it', title: 'Plano nuevo' }, h('span', { class: 'ico', html: itemIcon('plano_taller') }), h('b', null, '?')) : null,
    items.map((it) => h('span', { key: it.id, class: 'rk-gift-it', title: itemName(it.id) }, h('span', { class: 'ico', html: itemIcon(it.id) }), h('b', null, `×${it.qty}`))),
    decor ? h('span', { key: 'decor', class: 'rk-gift-it decor', title: decor }, gl('flag'), h('b', null, decor)) : null,
  );
}

/** Rango en la postal de pausa (insignia, nombre y lo que falta). */
export function rankPostal(sim: Simulation): VNode {
  const r = sim.rank();
  return h(
    'div',
    { class: 'pc-rank', 'aria-label': `Rango: ${r.name}` },
    rankBadge(r.index),
    h('span', null, h('b', null, r.name), h('small', null, r.next ? `Siguiente: ${r.next.missingText || r.next.name}` : '¡Rango máximo!')),
  );
}
