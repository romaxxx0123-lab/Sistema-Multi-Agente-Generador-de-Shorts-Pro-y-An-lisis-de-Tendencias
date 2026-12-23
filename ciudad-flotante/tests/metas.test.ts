/**
 * Tests de las METAS (área metas): la tarjeta de meta tras el tutorial (src/sim/progress.ts
 * `nextGoal`, src/ui/progress.ts `goalCardWanted`), el momento de obra terminada («¡Camarote listo!»
 * con su recompensa, `onWorkFinished`) y la sorpresa del día 2 (src/sim/surprises.ts): un cofre a
 * la deriva escrito en la partida, una vez, guardado y sin tocar `sim.rng`.
 */
import { describe, expect, it } from 'vitest';
import { MAX_RANK, RANKS } from '../src/data/ranks';
import { nextUpgrade } from '../src/sim/moduleStats';
import { makeNpc } from '../src/sim/newGame';
import { nextGoal, OBRA_MOOD, onProgressEvent, onWorkFinished, progressOf, sanitizeProgress, sanitizeSurprise, tickProgress, type ProgressEvent } from '../src/sim/progress';
import { deserialize, serialize } from '../src/sim/save';
import { instantiateModule } from '../src/sim/ship';
import { Simulation } from '../src/sim/Simulation';
import { CHEST_LOOT, CHEST_WAIT_MIN, chestSpot, surpriseChest, surpriseDue, SURPRISE_DAY, tickSurprises } from '../src/sim/surprises';
import { TUTORIAL_CORE } from '../src/sim/tutorial';
import type { Rotation } from '../src/sim/types';
import { goalCardWanted, workGlyph, workTitle } from '../src/ui/progress';

const DAY = 1440;

function listen(sim: Simulation): ProgressEvent[] {
  const out: ProgressEvent[] = [];
  onProgressEvent(sim.bus, (e) => out.push(e));
  return out;
}

function fresh(seed = 11): Simulation {
  const sim = Simulation.newGame(seed);
  tickProgress(sim);
  return sim;
}

/** Día 2 a las `hour`, despierto. */
function morning(sim: Simulation, hour = 7): void {
  sim.state.time = DAY + hour * 60;
  sim.state.player.sleeping = null;
  tickProgress(sim);
}

describe('meta visible tras el tutorial', () => {
  it('la tarjeta sale solo con los 8 pasos hechos (o sin guía)', () => {
    expect(goalCardWanted({ done: [] })).toBe(false);
    expect(goalCardWanted({ done: TUTORIAL_CORE.slice(0, 7) })).toBe(false);
    expect(goalCardWanted({ done: [...TUTORIAL_CORE] })).toBe(true);
    expect(goalCardWanted({ done: [], dismissed: true })).toBe(true);
  });

  it('enseña el siguiente rango con sus requisitos cumplidos y el que toca', () => {
    const sim = fresh();
    const p = progressOf(sim);
    const g = nextGoal(sim);
    expect(g.kind).toBe('rango');
    expect(g.rank).toBe(p.rank + 1);
    expect(g.title).toBe(RANKS[p.rank + 1]!.name);
    expect(g.total).toBe(RANKS[p.rank + 1]!.reqs.length);
    expect(g.done).toBeGreaterThanOrEqual(0);
    expect(g.done).toBeLessThan(g.total);
    expect(g.frac).toBeGreaterThanOrEqual(0);
    expect(g.frac).toBeLessThan(1);
    expect(g.focus).not.toBeNull();
    // Habla poco: el título son 2-4 palabras y la cifra es corta.
    expect(g.title.split(' ').length).toBeLessThanOrEqual(4);
    expect(g.focus!.text.length).toBeLessThanOrEqual(14);
  });

  it('se actualiza sola: un requisito cumplido sube el contador y cambia la clave', () => {
    const sim = fresh();
    const st = sim.state;
    // Rango 1 → 2 (Aldea flotante): habitantes, instalaciones y taller.
    st.progress!.rank = 1;
    const a = nextGoal(sim);
    expect(a.title).toBe('Aldea flotante');
    while (st.npcs.length < 3) st.npcs.push(makeNpc(`m${st.npcs.length}`, `Gato${st.npcs.length}`, 'libre', 'tranquilo', { x: 0, y: 0, z: 0 }, st.npcs.length + 3, 1));
    const b = nextGoal(sim);
    expect(b.done).toBe(a.done + 1);
    expect(b.key).not.toBe(a.key);
    expect(b.frac).toBeGreaterThan(a.frac);
  });

  it('en el último rango la meta es la siguiente región, con millas', () => {
    const sim = fresh();
    sim.state.progress!.rank = MAX_RANK;
    const g = nextGoal(sim);
    expect(g.kind).toBe('region');
    expect(g.focus!.text).toMatch(/^\d+ mi$/);
    expect(g.title.length).toBeGreaterThan(0);
  });
});

describe('obra terminada = momento', () => {
  it('«¡Camarote listo!»: rótulo concordado y sello del módulo', () => {
    expect(workTitle('Camarote')).toBe('¡Camarote listo!');
    expect(workTitle('Cocina')).toBe('¡Cocina lista!');
    expect(workGlyph('inventado')).toBe('hammer');
  });

  it('al terminar una obra: evento, ánimo para la tripulación y bocadillo, sin azar', () => {
    const sim = fresh();
    const ev = listen(sim);
    const st = sim.state;
    for (const n of st.npcs) n.needs.mood = 50;
    const m = instantiateModule(sim.nextId(), 'camarote', 1, 6, 3, 0 as Rotation, 'construction');
    m.buildProgress = 0.999;
    st.ship.modules.push(m);
    sim.tick(1);
    expect(m.status).toBe('active');
    const obra = ev.find((e) => e.kind === 'obra');
    expect(obra).toBeDefined();
    if (obra?.kind !== 'obra') throw new Error('sin obra');
    expect(obra.name).toBe('Camarote');
    expect(obra.upgrade).toBe(false);
    expect(obra.mood).toBe(OBRA_MOOD);
    const here = st.npcs.filter((n) => n.awayUntil === null && n.needs.health > 0);
    for (const n of here) expect(n.needs.mood).toBeGreaterThan(50);
    expect(here.some((n) => !!n.say)).toBe(true);
    // La recompensa no tira dados.
    const rng = sim.rng.state;
    onWorkFinished(sim, m);
    expect(sim.rng.state).toBe(rng);
  });

  it('al terminar una mejora también (con el nombre de la mejora)', () => {
    const sim = fresh();
    const ev = listen(sim);
    const m = sim.state.ship.modules.find((x) => x.status === 'active' && !!nextUpgrade(x));
    expect(m).toBeDefined();
    const up = nextUpgrade(m!)!;
    m!.upgrade = { toTier: up.tier, progress: 0.9999 };
    sim.tick(1);
    const obra = ev.find((e) => e.kind === 'obra');
    if (obra?.kind !== 'obra') throw new Error('sin obra de mejora');
    expect(obra.upgrade).toBe(true);
    expect(obra.name).toBe(up.name);
  });
});

describe('sorpresa del día 2', () => {
  it('no sale el día 1, ni de madrugada, ni durmiendo', () => {
    const sim = fresh();
    sim.state.time = 10 * 60;
    expect(surpriseDue(sim)).toBe(false);
    sim.state.time = DAY + 3 * 60;
    expect(surpriseDue(sim)).toBe(false);
    sim.state.time = DAY + 8 * 60;
    sim.state.player.sleeping = { moduleId: null, since: sim.state.time } as never;
    expect(surpriseDue(sim)).toBe(false);
    sim.state.player.sleeping = null;
    expect(surpriseDue(sim)).toBe(true);
    expect(SURPRISE_DAY).toBe(2);
  });

  it('al despertar el día 2: un cofre junto al costado con su botín, anunciado y sin tocar sim.rng', () => {
    const sim = fresh();
    const ev = listen(sim);
    morning(sim);
    const rng = sim.rng.state;
    const before = sim.state.debris.length;
    const spot = chestSpot(sim);
    tickSurprises(sim);
    expect(sim.rng.state).toBe(rng);
    expect(sim.state.debris.length).toBe(before + 1);
    const s = sim.state.progress!.surprise!;
    expect(s).toBeDefined();
    const d = sim.state.debris.find((x) => x.id === s.chestId)!;
    expect(d.kind).toBe('cofre');
    expect(d.loot).toEqual(CHEST_LOOT.map((l) => ({ ...l })));
    expect(d.pos.x).toBeCloseTo(spot.x, 6);
    // Cerca del jugador: al alcance del gancho desde la borda.
    const p = sim.state.player.pos;
    expect(Math.hypot(d.pos.x - p.x, d.pos.z - p.z)).toBeLessThan(20);
    expect(ev.some((e) => e.kind === 'sorpresa' && e.debrisId === d.id)).toBe(true);
    expect(surpriseChest(sim)?.id).toBe(d.id);
  });

  it('el cofre espera quieto junto al barco y luego se suelta', () => {
    const sim = fresh();
    morning(sim);
    tickSurprises(sim);
    const s = sim.state.progress!.surprise!;
    const id = s.chestId!;
    const at = { x: s.x, z: s.z };
    sim.state.voyage.speed = 6;
    sim.tick(30);
    const d = sim.state.debris.find((x) => x.id === id);
    expect(d).toBeDefined();
    expect(d!.pos.x).toBeCloseTo(at.x, 6);
    expect(d!.pos.z).toBeCloseTo(at.z, 6);
    sim.state.time = s.at + CHEST_WAIT_MIN + 1;
    tickSurprises(sim);
    expect(sim.state.progress!.surprise!.chestId).toBeNull();
    expect(surpriseChest(sim)).toBeNull();
  });

  it('una vez por partida: recogido el cofre, no vuelve a salir', () => {
    const sim = fresh();
    const ev = listen(sim);
    morning(sim);
    tickSurprises(sim);
    const id = sim.state.progress!.surprise!.chestId!;
    sim.state.debris = sim.state.debris.filter((x) => x.id !== id);
    for (let i = 0; i < 5; i++) tickSurprises(sim);
    expect(sim.state.debris.some((x) => x.kind === 'cofre' && x.loot.length === CHEST_LOOT.length && x.id !== id)).toBe(false);
    expect(ev.filter((e) => e.kind === 'sorpresa')).toHaveLength(1);
    expect(sim.state.progress!.surprise!.chestId).toBeNull();
  });

  it('se guarda (campo opcional y validado) y al cargar no se repite', () => {
    const sim = fresh();
    morning(sim);
    tickSurprises(sim);
    const back = deserialize(serialize(sim.state));
    expect(back.progress?.surprise).toEqual(sim.state.progress!.surprise);
    const loaded = new Simulation(back);
    const ev = listen(loaded);
    tickSurprises(loaded);
    expect(ev.filter((e) => e.kind === 'sorpresa')).toHaveLength(0);
    // Valores dañados: se descarta la sorpresa sin tirar el resto del progreso.
    expect(sanitizeSurprise({ at: 'ayer' })).toBeNull();
    expect(sanitizeSurprise(null)).toBeNull();
    expect(sanitizeSurprise({ at: 100, chestId: -3, x: 'a' })).toEqual({ at: 100, chestId: null, x: 0, z: 0 });
    const raw = JSON.parse(serialize(sim.state));
    raw.progress.surprise = { at: 'nunca' };
    const pr = sanitizeProgress(raw.progress);
    expect(pr).not.toBeNull();
    expect(pr!.surprise).toBeUndefined();
  });

  it('dos partidas con la misma semilla dan la misma sorpresa (determinista)', () => {
    const a = fresh(5);
    const b = fresh(5);
    morning(a);
    morning(b);
    tickSurprises(a);
    tickSurprises(b);
    const da = a.state.debris.find((x) => x.id === a.state.progress!.surprise!.chestId)!;
    const db = b.state.debris.find((x) => x.id === b.state.progress!.surprise!.chestId)!;
    expect(da.pos).toEqual(db.pos);
    expect(a.rng.state).toBe(b.rng.state);
  });
});

/* ------------------------------------------------------------------ */
/* En pantalla (ProgressUi) con un mini-DOM                             */
/* ------------------------------------------------------------------ */

class MNode {
  childNodes: MNode[] = [];
  parentNode: MNode | null = null;
  constructor(readonly nodeType: number) {}
  get firstChild(): MNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): MNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get isConnected(): boolean {
    return true;
  }
  appendChild(n: MNode): MNode {
    return this.insertBefore(n, null);
  }
  insertBefore(n: MNode, ref: MNode | null): MNode {
    if (n.parentNode) n.parentNode.removeChild(n);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n);
    else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  removeChild(n: MNode): MNode {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    return n;
  }
}
class MText extends MNode {
  constructor(public nodeValue: string) {
    super(3);
  }
}
class MEl extends MNode {
  attrs = new Map<string, string>();
  html = '';
  classes = new Set<string>();
  style: Record<string, unknown> = { setProperty: () => {}, removeProperty: () => {} };
  [key: string]: unknown;
  constructor(readonly localName: string, readonly namespaceURI: string | null = null) {
    super(1);
  }
  get className(): string {
    return [...this.classes].join(' ');
  }
  set className(v: string) {
    this.classes = new Set(v.split(/\s+/).filter(Boolean));
  }
  classList = {
    contains: (c: string) => this.classes.has(c),
    add: (c: string) => void this.classes.add(c),
    toggle: (c: string, on?: boolean) => {
      const want = on ?? !this.classes.has(c);
      if (want) this.classes.add(c);
      else this.classes.delete(c);
      return want;
    },
  };
  setAttribute(k: string, v: string): void {
    if (k === 'class') this.className = v;
    else this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return k === 'class' ? this.className : (this.attrs.get(k) ?? null);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  addEventListener(): void {}
  querySelectorAll(): MEl[] {
    return [];
  }
  get firstElementChild(): MEl | null {
    return (this.childNodes.find((c) => c instanceof MEl) as MEl | undefined) ?? null;
  }
  set innerHTML(v: string) {
    this.html = v;
    this.childNodes = [];
  }
  get innerHTML(): string {
    return this.html;
  }
  set textContent(v: string) {
    this.childNodes = v ? [new MText(v)] : [];
  }
  get textContent(): string {
    return this.childNodes.map((c) => (c instanceof MText ? c.nodeValue : (c as MEl).textContent)).join('');
  }
}

describe('metas en pantalla', () => {
  async function setup(seed = 31) {
    const g = globalThis as unknown as { document?: unknown };
    const saved = g.document;
    g.document = { createElement: (t: string) => new MEl(t), createElementNS: (ns: string, t: string) => new MEl(t, ns), createTextNode: (t: string) => new MText(t) };
    const { ProgressUi } = await import('../src/ui/progress');
    const sim = fresh(seed);
    const input = { pressed: () => false, consume: () => {} };
    const sounds: string[] = [];
    const parent = new MEl('div');
    const ui = new ProgressUi(parent as unknown as HTMLElement, { sim, bus: sim.bus, input } as never, (n) => sounds.push(n));
    ui.enabled = true;
    const layer = parent.childNodes[0] as MEl;
    const goal = parent.childNodes.find((c) => c instanceof MEl && c.classes.has('pg-goal-host')) as MEl;
    const run = (secs: number, o: Partial<{ blocked: boolean; sleeping: boolean; panelOpen: boolean }> = {}) => {
      for (let t = 0; t < secs; t += 0.1) ui.update(0.1, { blocked: false, sleeping: false, panelOpen: false, ...o });
    };
    return { sim, ui, run, sounds, layer, goal, restore: () => (g.document = saved) };
  }

  it('la tarjeta de meta sale tras los 8 pasos, se esconde con un panel y late al cumplir un requisito', async () => {
    const t = await setup();
    try {
      t.run(0.3);
      expect(t.goal.firstElementChild).toBeNull();
      t.sim.state.tutorial.done = [...TUTORIAL_CORE];
      t.run(0.3);
      const card = t.goal.firstElementChild!;
      expect(card.className).toContain('pg-goal');
      expect(card.textContent).toContain(nextGoal(t.sim).title);
      expect(card.textContent).toMatch(/\d\/\d/);
      t.run(0.3, { panelOpen: true });
      expect(t.goal.firstElementChild).toBeNull();
      t.run(0.3);
      // Un requisito cumplido (restos rescatados): latido y «pop».
      const before = nextGoal(t.sim).done;
      t.sim.state.player.stats.debrisCollected = 99;
      expect(nextGoal(t.sim).done).toBe(before + 1);
      t.run(0.2);
      expect(t.goal.firstElementChild!.className).toContain('pg-goal-tick');
      expect(t.sounds).toContain('ui_pop');
    } finally {
      t.restore();
    }
  });

  it('obra terminada: cartel grande con sello y la recompensa; sorpresa: cartel corto', async () => {
    const t = await setup();
    try {
      const m = instantiateModule(t.sim.nextId(), 'camarote', 1, 6, 3, 0 as Rotation, 'construction');
      m.buildProgress = 0.999;
      t.sim.state.ship.modules.push(m);
      t.sim.tick(1);
      t.run(0.2);
      const node = t.layer.firstElementChild!;
      expect(node.className).toContain('pg-work');
      expect(node.textContent).toContain('¡Camarote listo!');
      expect(node.textContent).toContain(`+${OBRA_MOOD} Ánimo`);
      t.run(5);
      // Se va sola (detrás puede venir el sello de un logro).
      expect(t.layer.firstElementChild?.className ?? '').not.toContain('pg-work');
      // Día 2 por la mañana: el cofre y su cartel (pasa delante de lo que espere en la cola).
      morning(t.sim);
      t.sim.tick(1);
      let seen = '';
      for (let i = 0; i < 80 && !seen.includes('pg-surprise'); i++) {
        t.run(0.1);
        seen = t.layer.firstElementChild?.className ?? '';
      }
      expect(seen).toContain('pg-surprise');
      expect(t.layer.firstElementChild!.textContent).toContain('¡Cofre a la deriva!');
    } finally {
      t.restore();
    }
  });

  it('con la interfaz a escala (800×600: zoom 0,77) la tarjeta queda bajo la columna del reloj, sin taparla', async () => {
    const t = await setup();
    try {
      // La capa lleva `zoom` (UI.ts): las medidas llegan en píxeles de pantalla y `top` va en los suyos.
      const host = t.ui['host' as never] as unknown as MEl;
      (host.style as Record<string, unknown>)['getPropertyValue'] = (k: string) => (k === 'zoom' ? '0.77' : '');
      host['getBoundingClientRect'] = () => ({ top: 0, left: 0, bottom: 600, right: 800, width: 800, height: 600 });
      const col = { getBoundingClientRect: () => ({ top: 10.8, left: 12.31, bottom: 135, right: 188, width: 175.7, height: 124.2 }) };
      host['querySelector'] = (sel: string) => (sel === '.hud-tl' ? col : null);
      t.sim.state.tutorial.done = [...TUTORIAL_CORE];
      t.run(0.3);
      const card = t.goal.firstElementChild!;
      const st = card.style as Record<string, unknown>;
      // En pantalla: 0,77 × 183 = 141 px, 6 px por debajo del borde de la columna (135 px).
      expect(st['top']).toBe('183px');
      expect(st['left']).toBe('16px');
      // Sin zoom, la misma cuenta de siempre.
      (host.style as Record<string, unknown>)['getPropertyValue'] = () => '';
      t.run(0.2);
      expect(st['top']).toBe('143px');
    } finally {
      t.restore();
    }
  });
});

describe('sorpresa guardada a medias', () => {
  it('un cofre sin sitio válido no se sujeta (no acaba dentro del casco)', () => {
    expect(sanitizeSurprise({ at: 100, chestId: 7 })).toEqual({ at: 100, chestId: null, x: 0, z: 0 });
    expect(sanitizeSurprise({ at: 100, chestId: 7, x: 3, z: Number.NaN })!.chestId).toBeNull();
    expect(sanitizeSurprise({ at: 100, chestId: 7, x: 3, z: -9 })).toEqual({ at: 100, chestId: 7, x: 3, z: -9 });
  });
});
