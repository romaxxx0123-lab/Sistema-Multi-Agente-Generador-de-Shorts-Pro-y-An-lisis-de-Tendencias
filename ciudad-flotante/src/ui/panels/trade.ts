/**
 * Panel de COMERCIO con el mercante: un puesto con tratos a la vista (`sim.tradeOffers`). Cada trato es
 * una tarjeta: a la izquierda, fichas redondas con lo que das («tienes/necesitas»); a la derecha, en
 * grande sobre su tarima, lo que te llevas; debajo, un solo botón. Sin «Das», «Recibes» ni «Faltan»:
 * si no llegas, la ficha sale en rojo y, al intentarlo, el gatito piensa en lo que falta
 * (game/thought.ts) y la ficha tiembla. Paga con tu inventario y los almacenes (`sim.trade`).
 * El mercado del muelle de Puerto Esperanza (`data.port`) es un mercante más, con su nombre.
 */
import { eventStatusText } from '../../sim/events';
import { payInventories } from '../../sim/helpers';
import { countIn } from '../../sim/inventory';
import { thoughtFor } from '../../game/thought';
import type { UiEnv } from '../env';
import { itemName } from '../fmt';
import { chipShaking, hudReact } from '../hud';
import { cx, h, type VNode } from '../vdom';
import { btn, empty, gl, icon } from '../widgets';
import type { PanelView } from './index';
import { helpTip } from './tip';

/**
 * Trato que se intentó sin poder pagarlo: solo sus fichas llevan `data-item`, así la burbuja del
 * gatito y el temblor salen en esa tarjeta aunque otro trato pida lo mismo.
 */
let asked = '';

/** Falta algo para el trato: burbuja del objeto tachado y su ficha que tiembla. */
function missingFx(env: UiEnv, deal: string, item: string, card: Element | null): void {
  asked = deal;
  if (card && typeof document !== 'undefined') {
    for (const el of document.querySelectorAll('.pn-trade .wb-mat[data-item]')) el.removeAttribute('data-item');
    for (const el of card.querySelectorAll('.wb-mat[data-mat]')) el.setAttribute('data-item', el.getAttribute('data-mat')!);
  }
  const inter = (env.ctx as { interaction?: { think?: (t: ReturnType<typeof thoughtFor>) => boolean } }).interaction;
  if (inter?.think?.(thoughtFor('falta', { item }))) hudReact('chip', item);
  env.ctx.bus.emit('sfx', { name: 'ui_error' });
  // El botón se menea (como el de fabricar).
  const go = card?.querySelector('.deal-go');
  if (go) {
    go.classList.remove('nav-deny');
    void (go as HTMLElement).offsetWidth;
    go.classList.add('nav-deny');
    setTimeout(() => go.classList.remove('nav-deny'), 260);
  }
}

/** Lo que das: ficha redonda con su dibujo y «tienes/necesitas» (la misma del banco y la cocina). */
function giveChip(id: string, need: number, have: number, mine: boolean): VNode {
  const ok = have >= need;
  return h(
    'div',
    { key: id, class: cx('wb-mat', ok ? 'ok' : 'short', mine && chipShaking(id, !ok) && 'th-chip-shake'), 'data-mat': id, 'data-item': mine ? id : false, title: itemName(id) },
    h('span', { class: 'wb-mat-disc' }, icon(id, 'ico')),
    h('span', { key: `c${have}-${need}`, class: 'wb-mat-n' }, h('b', null, String(have)), h('i', null, '/'), String(need)),
  );
}

/** Lo que te llevas: en grande, sobre su tarima, con la cantidad y el nombre. */
function prize(id: string, n: number): VNode {
  return h(
    'div',
    { key: id, class: 'deal-prize', title: itemName(id) },
    h(
      'div',
      { class: 'deal-stage' },
      h('i', { class: 'wb-spot' }),
      h('i', { class: 'wb-pedestal' }),
      h('span', { class: 'deal-art' }, icon(id, 'ico')),
      n > 1 ? h('b', { class: 'deal-n' }, `×${n}`) : null,
    ),
    h('div', { class: 'deal-name' }, itemName(id)),
  );
}

export function renderTrade(env: UiEnv, eventId: number): PanelView | null {
  const sim = env.ctx.sim;
  const ev = sim.state.events.active.find((e) => e.id === eventId && e.type === 'mercante');
  if (!ev) return null;
  const offers = sim.tradeOffers(eventId);
  const invs = payInventories(sim);
  const have = (id: string): number => countIn(invs, id);
  const despedir = ev.choices.find((c) => c.id === 'despedir');
  const port = !!(ev.data as { port?: boolean }).port;
  const deals = offers.map((o) => {
    const deal = `${eventId}:${o.index}`;
    const gives = Object.entries(o.give);
    const short = gives.find(([id, n]) => have(id) < n)?.[0] ?? null;
    return h(
      'div',
      { key: o.index, class: cx('deal', o.done ? 'done' : o.canAfford ? 'can' : 'cant') },
      h('div', { class: 'deal-give' }, gives.map(([id, n]) => giveChip(id, n, have(id), asked === deal))),
      h('div', { class: 'deal-arrow' }, gl('arrow')),
      h('div', { class: 'deal-get' }, Object.entries(o.get).map(([id, n]) => prize(id, n))),
      o.done
        ? h('div', { key: 'hecho', class: 'deal-stamp' }, gl('check'), '¡Hecho!')
        : h(
            'button',
            {
              key: 'cambiar',
              type: 'button',
              class: cx('btn', 'primary', 'deal-go', !o.canAfford && 'off'),
              'aria-disabled': o.canAfford ? 'false' : 'true',
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                if (!o.canAfford) {
                  if (short) missingFx(env, deal, short, (e.currentTarget as Element | null)?.closest('.deal') ?? null);
                  return;
                }
                // Trato hecho: sonido de aceptar, el sello cae sobre la tarjeta y lo recibido salta a la
                // mochila («+3 Placa de metal»). Sin aviso, salvo que falle o no quepa todo.
                const r = sim.trade(eventId, o.index);
                if (!r.ok || /no cab/i.test(r.msg ?? '')) env.act(r, 'good');
                if (r.ok) {
                  env.ctx.bus.emit('sfx', { name: 'ui_ok' });
                  env.refresh();
                }
              },
            },
            gl('swap'),
            h('span', null, 'Cambiar'),
          ),
    );
  });
  return {
    title: port ? ev.title : 'Comercio',
    glyph: 'merchant',
    head: h(
      'div',
      { class: 'pn-chips' },
      h('span', { class: 'chip chip-info deal-time', title: eventStatusText(sim, ev) }, gl('clock'), eventStatusText(sim, ev).replace(/^Quedan /, '')),
      helpTip(`${ev.description} Cada trato se puede hacer una vez y se paga con tu mochila y los almacenes. ${port ? 'Los puestos cierran cuando se acabe el tiempo.' : 'El mercante se irá cuando se acabe el tiempo.'}`),
    ),
    body: h('div', { class: 'trade' }, deals.length ? deals : empty('Nada más que ofrecer')),
    foot: despedir
      ? h('div', { class: 'foot-row' }, btn('Timón', () => env.open({ kind: 'helm' }), { small: true, glyph: 'back' }), btn(port ? despedir.label : 'Despedir', () => {
          if (env.act(sim.eventChoice(eventId, 'despedir'), 'info')) env.close();
        }, { small: true, danger: true }))
      : null,
    cls: 'pn-mid',
  };
}
