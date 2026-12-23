/**
 * Panel de COMERCIO con el mercante: ofertas (`sim.tradeOffers`) con lo que das y lo que recibes,
 * lo que tienes, y el intercambio real (`sim.trade`). Paga con tu inventario y los almacenes.
 * El mercado del muelle de Puerto Esperanza (`data.port`) es un mercante más, con su nombre.
 */
import { eventStatusText } from '../../sim/events';
import { payInventories } from '../../sim/helpers';
import { countIn } from '../../sim/inventory';
import type { UiEnv } from '../env';
import { stacksText } from '../fmt';
import { cx, h } from '../vdom';
import { btn, chip, empty, gl, stackList } from '../widgets';
import type { PanelView } from './index';
import { helpTip } from './tip';

export function renderTrade(env: UiEnv, eventId: number): PanelView | null {
  const sim = env.ctx.sim;
  const ev = sim.state.events.active.find((e) => e.id === eventId && e.type === 'mercante');
  if (!ev) return null;
  const offers = sim.tradeOffers(eventId);
  const invs = payInventories(sim);
  const have = (id: string): number => countIn(invs, id);
  const despedir = ev.choices.find((c) => c.id === 'despedir');
  const port = !!(ev.data as { port?: boolean }).port;
  const rows = offers.map((o) =>
    h(
      'div',
      { key: o.index, class: cx('offer', o.done && 'done', o.canAfford && 'can') },
      h('div', { class: 'offer-side' }, h('div', { class: 'faint small' }, 'Das'), stackList(o.give, have)),
      h('div', { class: 'offer-arrow' }, gl('swap')),
      h('div', { class: 'offer-side' }, h('div', { class: 'faint small' }, 'Recibes'), stackList(o.get)),
      h(
        'div',
        { class: 'offer-act' },
        o.done
          ? chip('Trato hecho', 'good', 'check')
          : btn('Intercambiar', () => {
              // Trato hecho: sonido de aceptar y la chapa «Trato hecho» cae como un sello.
              if (env.act(sim.trade(eventId, o.index), 'good')) env.ctx.bus.emit('sfx', { name: 'ui_ok' });
            }, { primary: o.canAfford, disabled: !o.canAfford, glyph: 'swap', title: o.canAfford ? 'Se paga con tu inventario y los almacenes' : `Te faltan: ${stacksText(o.missing)}` }),
        !o.done && !o.canAfford ? h('div', { class: 'warn small' }, `Faltan: ${stacksText(o.missing)}`) : null,
      ),
    ),
  );
  return {
    title: port ? ev.title : 'Comercio',
    glyph: 'merchant',
    head: h('div', { class: 'pn-chips' }, chip(eventStatusText(sim, ev), 'info', 'clock'), helpTip(`${ev.description} Cada trato se puede hacer una vez. ${port ? 'Los puestos cierran cuando se acabe el tiempo.' : 'El mercante se irá cuando se acabe el tiempo.'}`)),
    body: h('div', { class: 'trade' }, rows.length ? rows : empty('Nada más que ofrecer')),
    foot: despedir
      ? h('div', { class: 'foot-row' }, btn('Volver al timón', () => env.open({ kind: 'helm' }), { small: true, glyph: 'back' }), btn(port ? despedir.label : 'Despedir al mercante', () => {
          if (env.act(sim.eventChoice(eventId, 'despedir'), 'info')) env.close();
        }, { small: true, danger: true }))
      : null,
    cls: 'pn-mid',
  };
}
