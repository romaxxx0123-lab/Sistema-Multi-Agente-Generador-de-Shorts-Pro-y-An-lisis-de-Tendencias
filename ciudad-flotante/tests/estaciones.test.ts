/**
 * Pruebas del área «estaciones» (ola 4): lo terminado va a tu inventario, la tira de la bandeja
 * con un único «Recoger» y la despensa de la cocina, que es de todos y no se vacía de un clic.
 */
import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/sim/newGame';
import { Simulation } from '../src/sim/Simulation';
import type { UiEnv } from '../src/ui/env';
import { craftReady } from '../src/ui/hud';
import { renderStation } from '../src/ui/panels/station';

function fakeEnv(sim: Simulation): UiEnv {
  const env = {
    ctx: { sim, bus: sim.bus, settings: { tutorial: true } },
    tip: { hide: () => {}, show: () => {} },
    drag: { begin: () => {}, swallowClick: false, active: false },
    ps: {},
    hover: null,
    toast: () => {},
    act: (res: { ok: boolean } | null | undefined) => !!res?.ok,
    open: () => {},
    close: () => {},
    refresh: () => {},
  };
  return env as unknown as UiEnv;
}

function vtext(v: unknown): string {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(vtext).join('');
  const n = v as { tag?: string; children?: unknown[] };
  if (n.tag !== undefined) return vtext(n.children ?? []);
  const pv = v as Record<string, unknown>;
  return ['title', 'subtitle', 'head', 'tabs', 'body', 'foot'].map((k) => vtext(pv[k])).join(' | ');
}

describe('estaciones de juego (ola 4)', () => {
  it('la despensa de la cocina se ve, pero sin un «Recoger» que se lleve la comida de todos', () => {
    const sim = new Simulation(createNewGame(1));
    const cocina = sim.state.ship.modules.find((m) => m.type === 'cocina')!;
    expect(cocina.inventory!.slots.some((s) => !!s)).toBe(true);
    const t = vtext(renderStation(fakeEnv(sim), cocina.id));
    expect(t).toContain('Despensa');
    expect(t).not.toContain('Recoger');
  });

  it('banco: sin nada esperando no hay tira; con algo (de un gatito o que no cupo), un único «Recoger»', () => {
    const sim = new Simulation(createNewGame(1));
    const banco = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo')!;
    banco.inventory!.slots.fill(null);
    expect(vtext(renderStation(fakeEnv(sim), banco.id))).not.toContain('Recoger');
    banco.inventory!.slots[0] = { id: 'tornillos', qty: 4 };
    const t = vtext(renderStation(fakeEnv(sim), banco.id));
    expect(t.match(/Recoger/g)).toHaveLength(1);
    expect(t).not.toContain('Tomar todo');
    expect(t).not.toContain('¡Listo!');
  });

  it('el revelado dice dónde quedó en dos palabras', () => {
    expect(craftReady('Caña de pescar lista en el banco de trabajo (a la barra · 3)')?.where).toBe('Barra · 3');
    expect(craftReady('Tornillería lista en el banco de trabajo (a la mochila)')?.where).toBe('¡A la mochila!');
    expect(craftReady('Martillo listo en el banco de trabajo (mochila llena: en la bandeja)')?.where).toBe('En la bandeja');
    expect(craftReady('Pescado asado listo en la cocina (mochila llena: en la despensa)')?.where).toBe('En la despensa');
    expect(craftReady('Martillo listo en el banco de trabajo (bandeja llena: se ha guardado en el almacén)')?.where).toBe('En el almacén');
  });
});
