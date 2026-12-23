/**
 * Pruebas del área «pulido» (ola 2): HUD con panel acoplado y menús, sonidos con tono, textos
 * cortos de los avisos y comida a mano.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sleepShort } from '../src/game/tools/prompts';
import { createNewGame } from '../src/sim/newGame';
import { Simulation } from '../src/sim/Simulation';
import { holdForMenu, Hud, pushToast, type ToastEntry } from '../src/ui/hud';
import { listPitch, tabPitch } from '../src/ui/pitch';
import type { VChild, VNode } from '../src/ui/vdom';

function vfind(n: VChild | null | undefined, pred: (v: VNode) => boolean, out: VNode[] = []): VNode[] {
  if (!n || typeof n === 'string') return out;
  if (pred(n)) out.push(n);
  for (const c of n.children) vfind(c, pred, out);
  return out;
}
function vtext(n: VChild | null | undefined): string {
  if (!n) return '';
  return typeof n === 'string' ? n : n.children.map(vtext).join('');
}
const hasClass = (cls: string) => (v: VNode): boolean => String(v.props['class'] ?? '').split(/\s+/).includes(cls);

describe('HUD con paneles y menús', () => {
  const g = globalThis as unknown as { document?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = g.document;
    const el = (): unknown => ({ className: '', childNodes: [], appendChild() {}, classList: { add() {}, remove() {} } });
    g.document = { createElement: el, createElementNS: el, createTextNode: (t: string) => ({ nodeValue: t }) };
  });
  afterEach(() => {
    g.document = saved;
  });

  const mkHud = () => {
    const sim = new Simulation(createNewGame(1));
    const ctx = { sim, bus: sim.bus, settings: { tutorial: true, showFps: false }, mode: 'play' };
    const hud = new Hud({ appendChild() {} } as unknown as HTMLElement, ctx as never);
    const raw = hud as unknown as { render(o: { panelOpen: boolean; menuOpen: boolean }): VNode[]; menuHold: boolean };
    const root = (o: { panelOpen: boolean; menuOpen: boolean }): VNode => ({ tag: 'div', props: {}, children: raw.render(o), key: null }) as unknown as VNode;
    return { sim, hud, raw, root };
  };

  it('con un panel abierto, rótulos y avisos van en una columna bajo el reloj y las fichas de sucesos se apartan', () => {
    const { hud, root } = mkHud();
    hud.toast('Recuperas 2× Madera', 'good');
    hud.newDay(2);
    const open = root({ panelOpen: true, menuOpen: false });
    const side = vfind(open, hasClass('hud-side'));
    expect(side).toHaveLength(1);
    expect(vfind(side[0], hasClass('hud-toasts'))).toHaveLength(1);
    expect(vfind(side[0], hasClass('hud-banner'))).toHaveLength(1);
    expect(vtext(side[0])).toContain('Día 2');
    expect(vfind(open, hasClass('hud-events'))).toHaveLength(0);
    // Sin panel: cada cosa en su sitio y las fichas de vuelta.
    const closed = root({ panelOpen: false, menuOpen: false });
    expect(vfind(closed, hasClass('hud-side'))).toHaveLength(0);
    expect(vfind(closed, hasClass('hud-events'))).toHaveLength(1);
  });

  it('con un panel, el único aviso que se ve es el peligro más reciente aunque llegue después un «+1»', () => {
    const { hud, root } = mkHud();
    hud.toast('¡Fuego en la cocina!', 'danger');
    hud.toast('Recuperas 2× Madera', 'good');
    const side = vfind(root({ panelOpen: true, menuOpen: false }), hasClass('hud-side'))[0]!;
    const toasts = vfind(side, hasClass('toast'));
    expect(toasts).toHaveLength(1);
    expect(vtext(toasts[0])).toMatch(/Fuego/);
  });

  it('con un menú delante, los avisos que no son de peligro esperan sin caducar y «Partida guardada» no se repite', () => {
    const { hud, raw, root } = mkHud();
    hud.toast('Bebes agua', 'good');
    hud.toast('¡Fuego en la cocina!', 'danger');
    raw.menuHold = true;
    // Guardar desde la pausa: el tablero ya lo confirma.
    hud.toast('Partida guardada', 'good');
    const inMenu = vfind(root({ panelOpen: false, menuOpen: true }), hasClass('toast')).map(vtext);
    expect(inMenu.some((t) => /Fuego/.test(t))).toBe(true);
    expect(inMenu.some((t) => /Bebes|guardada/.test(t))).toBe(false);
    raw.menuHold = false;
    const after = vfind(root({ panelOpen: false, menuOpen: false }), hasClass('toast')).map(vtext);
    expect(after.some((t) => /Bebes/.test(t))).toBe(true);
    expect(after.some((t) => /guardada/.test(t))).toBe(false);
  });

  it('holdForMenu: el reloj de los avisos (menos los peligros) y del rótulo no corre', () => {
    let list: ToastEntry[] = [];
    list = pushToast(list, { id: 1, text: 'Bebes agua', kind: 'good', born: 0, ttl: 4 });
    list = pushToast(list, { id: 2, text: '¡Fuego!', kind: 'danger', born: 0, ttl: 6 });
    const banner = { born: 0 };
    holdForMenu(list, banner, 10);
    expect(list.find((t) => t.id === 1)!.born).toBe(10);
    expect(list.find((t) => t.id === 2)!.born).toBe(0);
    expect(banner.born).toBe(10);
    holdForMenu(list, undefined, Number.NaN);
    expect(list.find((t) => t.id === 1)!.born).toBe(10);
  });
});

describe('sonidos con tono y textos cortos', () => {
  it('el «tic» de las listas sube 0,03 por puesto (hasta el 10.º) y la lengüeta va a 1,06 hacia delante', () => {
    expect(listPitch(0)).toBe(1);
    expect(listPitch(1)).toBeCloseTo(1.03, 6);
    expect(listPitch(4)).toBeCloseTo(1.12, 6);
    expect(listPitch(50)).toBeCloseTo(1.3, 6);
    expect(listPitch(-3)).toBe(1);
    expect(listPitch(Number.NaN)).toBe(1);
    expect(tabPitch(1)).toBeCloseTo(1.06, 6);
    expect(tabPitch(-1)).toBe(1);
  });

  it('el aviso de la cama sin sueño es un titular corto, no el párrafo de la simulación', () => {
    expect(sleepShort('No tienes sueño (energía 100 %). Podrás dormir a partir de las 21:00 o cuando estés cansado')).toBe('Sin sueño · desde las 21:00');
    expect(sleepShort('La cama está ocupada (Marina). Busca otra')).toBe('La cama está ocupada');
    expect(sleepShort('Enfermería: está destrozada, repárala antes de dormir aquí')).toBe('Enfermería: está destrozada, repárala antes de dormir aquí');
  });
});
