/**
 * COMERCIO: el puesto del mercante enseña los tratos con dibujos y números, no con frases. Lo que falta
 * sale en rojo y, al intentarlo, el gatito piensa en ello (burbuja) sin gastar nada.
 */
import { describe, expect, it } from 'vitest';
import { ITEMS } from '../src/data/items';
import { Simulation } from '../src/sim/Simulation';
import * as events from '../src/sim/events';
import { payInventories } from '../src/sim/helpers';
import { addItem, countItem } from '../src/sim/inventory';
import { createNewGame } from '../src/sim/newGame';
import type { Thought } from '../src/game/thought';
import { renderTrade } from '../src/ui/panels/trade';
import type { UiEnv } from '../src/ui/env';
import type { VNode } from '../src/ui/vdom';

function text(v: unknown): string {
  if (v === null || v === undefined || typeof v === 'boolean') return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(text).join(' ');
  return text((v as VNode).children ?? []);
}

function byClass(v: unknown, cls: string, out: VNode[] = []): VNode[] {
  if (!v || typeof v !== 'object') return out;
  if (Array.isArray(v)) {
    for (const c of v) byClass(c, cls, out);
    return out;
  }
  const n = v as VNode;
  if (String(n.props?.['class'] ?? '').split(/\s+/).includes(cls)) out.push(n);
  byClass(n.children, cls, out);
  return out;
}

function puesto(): { sim: Simulation; id: number; env: UiEnv; thoughts: Thought[]; sfx: string[] } {
  const sim = new Simulation(createNewGame(11));
  const ev = events.startEvent(sim, 'mercante')!;
  const thoughts: Thought[] = [];
  const sfx: string[] = [];
  sim.bus.on('sfx', (e: { name: string }) => void sfx.push(e.name));
  const env = {
    ctx: { sim, bus: sim.bus, settings: {}, interaction: { think: (t: Thought) => (thoughts.push(t), true) } },
    ps: {},
    act: (r: { ok: boolean }) => r.ok,
    open: () => {},
    close: () => {},
    refresh: () => {},
  } as unknown as UiEnv;
  return { sim, id: ev.id, env, thoughts, sfx };
}
const click = (b: VNode): void => (b.props['onclick'] as (e: unknown) => void)({ stopPropagation() {}, currentTarget: null });

describe('comercio: mostrar, no decir', () => {
  it('cada trato: fichas de lo que das, premio en grande y un botón; sin «Das», «Recibes» ni «Faltan»', () => {
    const { sim, id, env } = puesto();
    const v = renderTrade(env, id)!;
    const offers = sim.tradeOffers(id);
    const deals = byClass(v.body, 'deal');
    expect(deals.length).toBe(offers.length);
    deals.forEach((d, i) => {
      const o = offers[i]!;
      expect(byClass(d, 'wb-mat').length).toBe(Object.keys(o.give).length);
      expect(byClass(d, 'deal-prize').length).toBe(Object.keys(o.get).length);
      expect(byClass(d, 'deal-go').length).toBe(1);
      // La ficha dice «tienes/necesitas» en cifras y se pone en rojo si no llegas.
      for (const [item, n] of Object.entries(o.give)) {
        const chip = byClass(d, 'wb-mat').find((m) => m.props['data-mat'] === item)!;
        expect(text(chip).replace(/\s+/g, '')).toMatch(new RegExp(`^\\d+/${n}$`));
        const have = Number(text(chip).replace(/\s+/g, '').split('/')[0]);
        expect(String(chip.props['class']).split(' ')).toContain(have >= n ? 'ok' : 'short');
      }
    });
    const all = [text(v.head), text(v.body), text(v.foot)].join(' ');
    expect(all).not.toMatch(/\b(Das|Recibes|Faltan?|Te faltan|Intercambiar|Quedan)\b/);
    // Nada de párrafos: salvo los nombres de objetos, ninguna cadena visible pasa de cuatro palabras
    // (la descripción del mercante vive en el «?»).
    const names = new Set(Object.values(ITEMS).map((i) => i.name));
    const strings: string[] = [];
    const walk = (n: unknown): void => {
      if (typeof n === 'string') strings.push(n);
      else if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === 'object') walk((n as VNode).children);
    };
    walk([v.head, v.body, v.foot]);
    for (const s of strings) if (!names.has(s)) expect(s.trim().split(/\s+/).length, s).toBeLessThanOrEqual(4);
  });

  it('sin lo que pide: el gatito piensa en lo que falta, suena el «no» y no se gasta nada', () => {
    const { sim, id, env, thoughts, sfx } = puesto();
    for (const i of payInventories(sim)) i.slots.fill(null);
    const o = sim.tradeOffers(id)[0]!;
    expect(o.canAfford).toBe(false);
    const d = byClass(renderTrade(env, id)!.body, 'deal')[0]!;
    const go = byClass(d, 'deal-go')[0]!;
    expect(String(go.props['class']).split(' ')).toContain('off');
    expect(go.props['aria-disabled']).toBe('true');
    click(go);
    expect(thoughts.length).toBe(1);
    expect(thoughts[0]!.item).toBe(Object.keys(o.give)[0]);
    expect(thoughts[0]!.mark).toBe('falta');
    expect(sfx).toContain('ui_error');
    expect(sim.tradeOffers(id)[0]!.done).toBeFalsy();
  });

  it('con lo que pide: se hace el trato, suena bien y cae el sello', () => {
    const { sim, id, env, thoughts, sfx } = puesto();
    const inv = sim.state.player.inventory;
    inv.slots.fill(null);
    const o = sim.tradeOffers(id)[0]!;
    for (const [item, n] of Object.entries(o.give)) addItem(inv, item, n);
    click(byClass(byClass(renderTrade(env, id)!.body, 'deal')[0], 'deal-go')[0]!);
    expect(thoughts.length).toBe(0);
    expect(sfx).toContain('ui_ok');
    for (const [item, n] of Object.entries(o.get)) expect(countItem(inv, item)).toBeGreaterThanOrEqual(n);
    const after = byClass(renderTrade(env, id)!.body, 'deal')[0]!;
    expect(String(after.props['class']).split(' ')).toContain('done');
    expect(byClass(after, 'deal-stamp').length).toBe(1);
    expect(byClass(after, 'deal-go').length).toBe(0);
  });
});
