/**
 * Pruebas del área «pulido» (ola 2): HUD con panel acoplado y menús, sonidos con tono, textos
 * cortos de los avisos y comida a mano.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sleepShort } from '../src/game/tools/prompts';
import { createNewGame } from '../src/sim/newGame';
import { Simulation } from '../src/sim/Simulation';
import { FEED_GROUP, holdForMenu, Hud, NEED_SHOW_BELOW, pushToast, type ToastEntry } from '../src/ui/hud';
import { LANE_SEEN, LANE_WAIT, ToastLane } from '../src/ui/lane';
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
    (hud as unknown as { banners: object[] }).banners.push({ kind: 'unlock', title: '¡Plano aprendido!', name: 'Farol', text: '', itemId: null, born: 0, ttl: 6 });
    const open = root({ panelOpen: true, menuOpen: false });
    const side = vfind(open, hasClass('hud-side'));
    expect(side).toHaveLength(1);
    expect(vfind(side[0], hasClass('hud-toasts'))).toHaveLength(1);
    expect(vfind(side[0], hasClass('hud-banner'))).toHaveLength(1);
    expect(vtext(side[0])).toContain('Farol');
    expect(vfind(open, hasClass('hud-events'))).toHaveLength(0);
    // Sin panel: cada cosa en su sitio y las fichas de vuelta.
    const closed = root({ panelOpen: false, menuOpen: false });
    expect(vfind(closed, hasClass('hud-side'))).toHaveLength(0);
    expect(vfind(closed, hasClass('hud-events'))).toHaveLength(1);
  });

  it('el rótulo del día no tapa al gatito con el que se habla: espera a que se cierre el panel', () => {
    const { hud, root } = mkHud();
    const panel = { panelOpen: true, menuOpen: false };
    hud.newDay(2);
    expect(vtext(root({ panelOpen: false, menuOpen: false }))).toContain('Día 2');
    expect(vtext(root(panel))).not.toContain('Día 2');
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

  it('carril: con dos a la vista, lo más grave va arriba aunque llegue después', () => {
    const { hud, root } = mkHud();
    hud.toast('¡Encargo cumplido!', 'good');
    hud.toast('¡Fuego en la cocina!', 'danger');
    const toasts = vfind(root({ panelOpen: false, menuOpen: false }), hasClass('toast')).map(vtext);
    expect(toasts).toHaveLength(2);
    expect(toasts[0]).toMatch(/Fuego/);
    expect(toasts[1]).toMatch(/Encargo/);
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
    expect(sleepShort('No tienes sueño (energía 100 %). Podrás dormir a partir de las 21:00 o cuando estés cansado')).toBe('Aún no tienes sueño');
    expect(sleepShort('La cama está ocupada (Marina). Busca otra')).toBe('La cama está ocupada');
    expect(sleepShort('Enfermería: está destrozada, repárala antes de dormir aquí')).toBe('Enfermería: está destrozada, repárala antes de dormir aquí');
  });
});

/** Mini-DOM para que `Hud.update` pueda pintar (lo justo que usa `vdom.patch`). */
class FakeNode {
  childNodes: FakeNode[] = [];
  className = '';
  innerHTML = '';
  nodeValue: string | null = null;
  parentNode: FakeNode | null = null;
  readonly style = { setProperty() {}, removeProperty() {} };
  readonly classList = { add() {}, remove() {} };
  constructor(
    readonly tagName: string,
    readonly namespaceURI: string | null = null,
  ) {}
  appendChild(c: FakeNode): FakeNode {
    return this.insertBefore(c, null);
  }
  insertBefore(c: FakeNode, ref: FakeNode | null): FakeNode {
    if (c.parentNode) c.parentNode.removeChild(c);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(c);
    else this.childNodes.splice(i, 0, c);
    c.parentNode = this;
    return c;
  }
  removeChild(c: FakeNode): FakeNode {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    c.parentNode = null;
    return c;
  }
  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  setAttribute(): void {}
  removeAttribute(): void {}
  addEventListener(): void {}
}
function fakeDocument(): unknown {
  return {
    createElement: (t: string) => new FakeNode(t),
    createElementNS: (ns: string, t: string) => new FakeNode(t, ns),
    createTextNode: (t: string) => {
      const n = new FakeNode('#text');
      n.nodeValue = t;
      return n;
    },
  };
}

describe('carril único de avisos (ola 2, interfaz)', () => {
  const open = { cap: 2, frozen: false };
  const entry = (id: number, text: string, kind: ToastEntry['kind'], ttl = 4): Omit<ToastEntry, 'count'> => ({ id, text, kind, born: 0, ttl });

  it('lo que no cabe espera en cola y sale en orden de importancia (peligro > aviso > logro > información)', () => {
    const lane = new ToastLane();
    lane.push(entry(1, 'Uno', 'info'), 0, open);
    lane.push(entry(2, 'Dos', 'info'), 0, open);
    lane.push(entry(3, 'Cosecha lista', 'good'), 0.1, open);
    lane.push(entry(4, 'Tres', 'info'), 0.2, open);
    // El logro aparta a una información que apenas se ha visto (vuelve a la cola, no se pierde).
    expect(lane.visible.map((t) => t.text)).toEqual(['Dos', 'Cosecha lista']);
    expect(lane.queue.map((t) => t.text).sort()).toEqual(['Tres', 'Uno']);
    // Al caducar los de la vista, sale lo siguiente (el más viejo de la cola) con su reloj desde cero.
    lane.update(4.5, 4.5, open);
    expect(lane.visible).toHaveLength(2);
    expect(lane.visible.every((t) => t.born === 4.5)).toBe(true);
    // Lo que espera demasiado deja de tener sentido.
    const late = new ToastLane();
    late.push(entry(1, 'A', 'danger', 30), 0, { cap: 1, frozen: false });
    late.push(entry(2, 'B', 'info'), 0, { cap: 1, frozen: false });
    late.update(LANE_WAIT.info + 0.1, LANE_WAIT.info + 0.1, { cap: 1, frozen: false });
    expect(late.queue).toHaveLength(0);
    expect(late.visible.map((t) => t.text)).toEqual(['A']);
  });

  it('un peligro nunca espera: aparta al menos grave; los repetidos se agrupan también en la cola', () => {
    const lane = new ToastLane();
    lane.push(entry(1, 'Uno', 'good'), 0, open);
    lane.push(entry(2, 'Dos', 'good'), 0, open);
    lane.update(LANE_SEEN + 0.5, LANE_SEEN + 0.5, open);
    const id = lane.push(entry(3, '¡Fuego!', 'danger', 6), LANE_SEEN + 0.5, open);
    expect(id).toBe(3);
    expect(lane.visible.some((t) => t.text === '¡Fuego!')).toBe(true);
    // El apartado ya se había leído: no vuelve.
    expect(lane.queue.some((t) => t.text === 'Uno')).toBe(false);
    lane.push(entry(4, 'Bebes agua (quedan 5 L)', 'info'), 2, open);
    lane.push(entry(5, 'Bebes agua (quedan 4 L)', 'info'), 2.1, open);
    expect(lane.queue.filter((t) => /Bebes/.test(t.text))).toHaveLength(1);
    expect(lane.queue.find((t) => /Bebes/.test(t.text))!.text).toBe('Bebes agua (quedan 4 L)');
  });

  it('congelado (menú o «momento»): solo pasan peligros; lo demás espera sin caducar y sale después', () => {
    const lane = new ToastLane();
    const frozen = { cap: 2, frozen: true };
    lane.push(entry(1, 'Uno', 'good'), 0, open);
    lane.push(entry(2, 'Dos', 'info'), 0, frozen);
    lane.push(entry(3, '¡Golpe de mar!', 'danger'), 0, frozen);
    expect(lane.shown(frozen).map((t) => t.text)).toEqual(['¡Golpe de mar!']);
    lane.update(30, 30, frozen);
    expect(lane.visible.find((t) => t.text === 'Uno')).toBeDefined();
    expect(lane.queue.find((t) => t.text === 'Dos')).toBeDefined();
    lane.update(0.1, 30.1, open);
    expect(lane.shown(open).map((t) => t.text)).toContain('Uno');
  });

  it('el HUD expone holdToasts: durante el momento no se ven avisos ni «+1» y el consejo calla', () => {
    const g = globalThis as unknown as { document?: unknown };
    const saved = g.document;
    g.document = fakeDocument();
    try {
      const sim = new Simulation(createNewGame(1));
      const ctx = { sim, bus: sim.bus, settings: { tutorial: true, showFps: false }, mode: 'play' };
      const hud = new Hud(new FakeNode('div') as unknown as HTMLElement, ctx as never);
      const raw = hud as unknown as { render(o: { panelOpen: boolean; menuOpen: boolean }): VNode[] };
      const root = (): VNode => ({ tag: 'div', props: {}, children: raw.render({ panelOpen: false, menuOpen: false }), key: null }) as unknown as VNode;
      hud.update(0.1, { panelOpen: false, menuOpen: false });
      expect(hud.tutorialQuiet()).toBe(false);
      hud.holdToasts(1.5);
      expect(hud.toastsHeld).toBe(true);
      expect(hud.tutorialQuiet()).toBe(true);
      hud.toast('Recuperas 2× Madera', 'good');
      hud.itemGained('madera', 2);
      hud.update(0.5, { panelOpen: false, menuOpen: false });
      expect(vfind(root(), hasClass('toast'))).toHaveLength(0);
      expect(vfind(root(), hasClass('feed-row'))).toHaveLength(0);
      hud.update(1.2, { panelOpen: false, menuOpen: false });
      expect(hud.toastsHeld).toBe(false);
      expect(vfind(root(), hasClass('toast')).map(vtext).join()).toMatch(/Madera/);
      expect(vfind(root(), hasClass('feed-row'))).toHaveLength(1);
      // 0 suelta el carril ya.
      hud.holdToasts(10);
      hud.holdToasts(0);
      expect(hud.toastsHeld).toBe(false);
      // Un suceso de peligro (tormenta) también calla el consejo.
      sim.state.events.active.push({ id: 900, type: 'tormenta', title: 'Tormenta', startedAt: 0, endsAt: 60, choices: [], objectives: [] } as never);
      expect(hud.tutorialQuiet()).toBe(true);
    } finally {
      g.document = saved;
    }
  });

  it('lo recogido seguido va en una fila; los medidores llenos se esconden y salen al bajar o al cambiar', () => {
    const g = globalThis as unknown as { document?: unknown };
    const saved = g.document;
    g.document = fakeDocument();
    try {
      const sim = new Simulation(createNewGame(1));
      const ctx = { sim, bus: sim.bus, settings: { tutorial: true, showFps: false }, mode: 'play' };
      const hud = new Hud(new FakeNode('div') as unknown as HTMLElement, ctx as never);
      hud.itemGained('pescado_crudo', 1);
      hud.itemGained('lata_conserva', 1);
      hud.itemGained('pescado_crudo', 1);
      expect(hud.feedRows).toEqual([
        [
          { item: 'pescado_crudo', qty: 2 },
          { item: 'lata_conserva', qty: 1 },
        ],
      ]);
      hud.update(FEED_GROUP + 0.1, { panelOpen: false, menuOpen: false });
      hud.itemGained('madera', 3);
      expect(hud.feedRows).toHaveLength(2);
      // Medidores: lleno y quieto, fuera; bajo el umbral, a la vista; tras un cambio brusco, un rato.
      // (Claves de prueba: el HUD ya leyó las de verdad al pintar.)
      expect(hud.needVisible('prueba_a', 95)).toBe(false);
      expect(hud.needVisible('prueba_a', 95)).toBe(false);
      expect(hud.needVisible('prueba_a', NEED_SHOW_BELOW - 1)).toBe(true);
      expect(hud.needVisible('prueba_b', 70)).toBe(false);
      expect(hud.needVisible('prueba_b', 90)).toBe(true);
      hud.update(5, { panelOpen: false, menuOpen: false });
      expect(hud.needVisible('prueba_b', 90)).toBe(false);
      // Sin cifras en el HUD: el valor solo en el tooltip.
      const raw = hud as unknown as { render(o: { panelOpen: boolean; menuOpen: boolean }): VNode[] };
      sim.state.player.needs.hunger = 20;
      const tree = { tag: 'div', props: {}, children: raw.render({ panelOpen: false, menuOpen: false }), key: null } as unknown as VNode;
      const needs = vfind(tree, hasClass('need'));
      expect(needs).toHaveLength(5);
      expect(needs.every((n) => vtext(n) === '')).toBe(true);
      const hunger = needs.find(hasClass('n-hunger'))!;
      expect(hasClass('low')(hunger)).toBe(true);
      expect(hasClass('gone')(hunger)).toBe(false);
      expect(String(hunger.props['title'])).toMatch(/Hambre: 20/);
      // Con un panel abierto, el HUD se aparta.
      const withPanel = { tag: 'div', props: {}, children: raw.render({ panelOpen: true, menuOpen: false }), key: null } as unknown as VNode;
      expect(vfind(withPanel, hasClass('away'))).toHaveLength(1);
    } finally {
      g.document = saved;
    }
  });
});
