/**
 * Tests de la PECERA (src/sim/collection.ts y src/data/fish.ts): especies según región, hora y
 * tiempo con su RNG propio, pez enganchado, récords, nuevo/repetido, tesoros de los cofres, guardado
 * y carga, y que la economía de la pesca (lo que da y la secuencia de `sim.rng`) no cambia.
 */
import { describe, expect, it } from 'vitest';
import { FISH, FISH_IDS, FISH_SPECIES, RARITY_STARS, REGION_SHORT, TREASURES } from '../src/data/fish';
import { REGIONS } from '../src/data/regions';
import {
  bitingNow,
  collectionView,
  emptyCollection,
  fishTime,
  HOOK_FRESH,
  hookFish,
  onCollectionEvent,
  openChestTreasure,
  recordCatch,
  rollFish,
  sanitizeCollection,
  speciesBites,
  type CollectionEvent,
} from '../src/sim/collection';
import { LEVEL_H } from '../src/sim/constants';
import * as debris from '../src/sim/debris';
import * as events from '../src/sim/events';
import { addItem } from '../src/sim/inventory';
import { createNewGame } from '../src/sim/newGame';
import { deserialize, serialize } from '../src/sim/save';
import { Simulation } from '../src/sim/Simulation';
import type { Vec3, WeatherKind } from '../src/sim/types';

const RAIL: Vec3 = { x: 2, y: LEVEL_H, z: -7.4 };

/** Partida en la borda con caña, sin director de eventos, con el tiempo y la hora pedidos. */
function fishing(seed = 21, opts: { region?: string; hour?: number; weather?: WeatherKind } = {}): Simulation {
  const sim = new Simulation(createNewGame(seed));
  sim.state.events.nextRollAt = 1e12;
  sim.state.events.scripted = events.SCRIPT.map((s) => s.id);
  const w = sim.state.weather;
  w.kind = opts.weather ?? 'despejado';
  w.next = w.kind;
  w.remaining = 1e9;
  if (opts.region) sim.state.voyage.regionId = opts.region;
  sim.state.time = 1440 + (opts.hour ?? 12) * 60;
  addItem(sim.state.player.inventory, 'cana', 1);
  Object.assign(sim.state.player.pos, RAIL);
  return sim;
}

describe('[pecera] datos de las especies', () => {
  it('18–24 especies con ids únicos, regiones existentes, tallas y dibujo', () => {
    expect(FISH_SPECIES.length).toBeGreaterThanOrEqual(18);
    expect(FISH_SPECIES.length).toBeLessThanOrEqual(24);
    expect(new Set(FISH_IDS).size).toBe(FISH_IDS.length);
    for (const sp of FISH_SPECIES) {
      expect(FISH[sp.id]).toBe(sp);
      expect(sp.name.length).toBeGreaterThan(2);
      expect(sp.cm[0]).toBeGreaterThan(0);
      expect(sp.cm[1]).toBeGreaterThan(sp.cm[0]);
      for (const r of sp.regions ?? []) expect(REGIONS[r], `${sp.id}: ${r}`).toBeDefined();
      expect(sp.look.body).toMatch(/^#[0-9a-f]{6}$/i);
      expect(RARITY_STARS[sp.rarity]).toBeGreaterThan(0);
    }
    for (const id of Object.keys(REGIONS)) expect(REGION_SHORT[id], id).toBeDefined();
    const rarities = new Set(FISH_SPECIES.map((s) => s.rarity));
    expect([...rarities].sort()).toEqual(['comun', 'legendaria', 'poco_comun', 'rara']);
  });

  it('en cada región pican varias especies de día y de noche (siempre hay algo que pescar)', () => {
    for (const region of Object.keys(REGIONS)) {
      for (const t of ['amanecer', 'dia', 'noche'] as const) {
        const n = FISH_SPECIES.filter((sp) => speciesBites(sp, region, t, 'despejado')).length;
        expect(n, `${region} ${t}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe('[pecera] especie según región, hora y tiempo', () => {
  it('franjas: amanecer 5–8, día 8–20, noche 20–5', () => {
    expect(fishTime(4.99 * 60)).toBe('noche');
    expect(fishTime(5 * 60)).toBe('amanecer');
    expect(fishTime(7.9 * 60)).toBe('amanecer');
    expect(fishTime(8 * 60)).toBe('dia');
    expect(fishTime(19.9 * 60)).toBe('dia');
    expect(fishTime(20 * 60)).toBe('noche');
    expect(fishTime(1440 * 3 + 2 * 60)).toBe('noche');
  });

  it('solo pican las especies de la región, la franja y el tiempo de ahora', () => {
    const night = bitingNow(fishing(1, { region: 'templadas', hour: 23 })).map((s) => s.id);
    expect(night).toContain('calamar');
    expect(night).toContain('sardina');
    expect(night).not.toContain('pez_volador');
    expect(night).not.toContain('bacalao');

    const day = bitingNow(fishing(1, { region: 'boreal', hour: 12 })).map((s) => s.id);
    expect(day).toContain('bacalao');
    expect(day).not.toContain('calamar');
    expect(day).not.toContain('pez_payaso');

    // Legendarias: el pez fantasma solo de noche con niebla (en sus mares) y el dorado al amanecer despejado.
    expect(bitingNow(fishing(1, { region: 'cementerio', hour: 2, weather: 'niebla' })).map((s) => s.id)).toContain('pez_fantasma');
    expect(bitingNow(fishing(1, { region: 'cementerio', hour: 2, weather: 'nublado' })).map((s) => s.id)).not.toContain('pez_fantasma');
    expect(bitingNow(fishing(1, { region: 'templadas', hour: 6, weather: 'despejado' })).map((s) => s.id)).toContain('pez_dorado');
    expect(bitingNow(fishing(1, { region: 'templadas', hour: 13, weather: 'despejado' })).map((s) => s.id)).not.toContain('pez_dorado');
    // El pez relámpago, solo con tormenta.
    expect(bitingNow(fishing(1, { region: 'faro', hour: 13, weather: 'tormenta' })).map((s) => s.id)).toContain('pez_relampago');
    expect(bitingNow(fishing(1, { region: 'faro', hour: 13, weather: 'lluvia' })).map((s) => s.id)).not.toContain('pez_relampago');
  });

  it('las tiradas salen de las que pican, las comunes más que las raras, con talla en su rango', () => {
    const sim = fishing(5, { region: 'templadas', hour: 12 });
    const ok = new Set(bitingNow(sim).map((s) => s.id));
    const n: Record<string, number> = {};
    for (let i = 0; i < 3000; i++) {
      const h = rollFish(sim);
      expect(ok.has(h.id)).toBe(true);
      const [lo, hi] = FISH[h.id]!.cm;
      expect(h.cm).toBeGreaterThanOrEqual(lo);
      expect(h.cm).toBeLessThanOrEqual(hi);
      n[h.id] = (n[h.id] ?? 0) + 1;
    }
    expect(n['sardina']!).toBeGreaterThan((n['atun'] ?? 0) * 3);
    expect(n['atun'] ?? 0).toBeGreaterThan(0);
    expect(Object.keys(n).length).toBe(ok.size);
  });

  it('RNG propio derivado de la semilla: determinista y sin tocar sim.rng', () => {
    const a = fishing(77);
    const b = fishing(77);
    const c = fishing(78);
    const before = a.rng.state;
    const seqA = Array.from({ length: 40 }, () => rollFish(a)).map((h) => `${h.id}:${h.cm}`);
    const seqB = Array.from({ length: 40 }, () => rollFish(b)).map((h) => `${h.id}:${h.cm}`);
    const seqC = Array.from({ length: 40 }, () => rollFish(c)).map((h) => `${h.id}:${h.cm}`);
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    expect(a.rng.state).toBe(before);
    expect(a.state.collection!.seq).toBe(40);
  });
});

describe('[pecera] captura: nuevo, repetido y récord', () => {
  it('recordCatch anota capturas y récord; nuevo solo la primera vez', () => {
    const sim = fishing(3);
    sim.state.collection = emptyCollection();
    sim.state.collection.hooked = { id: 'caballa', cm: 30, at: sim.state.time };
    const a = recordCatch(sim, 1);
    expect(a).toMatchObject({ id: 'caballa', name: 'Caballa', cm: 30, isNew: true, isRecord: false, count: 1, caught: 1, total: FISH_SPECIES.length });
    expect(sim.state.collection.hooked).toBeUndefined();

    sim.state.collection.hooked = { id: 'caballa', cm: 28, at: sim.state.time };
    const b = recordCatch(sim, 2);
    expect(b).toMatchObject({ isNew: false, isRecord: false, count: 3, prevBest: 30 });

    sim.state.collection.hooked = { id: 'caballa', cm: 39, at: sim.state.time };
    const c = recordCatch(sim, 1);
    expect(c).toMatchObject({ isNew: false, isRecord: true, prevBest: 30, count: 4 });
    expect(sim.state.collection.fish['caballa']).toMatchObject({ n: 4, best: 39 });

    const v = collectionView(sim);
    expect(v.caught).toBe(1);
    expect(v.catches).toBe(4);
    expect(v.entries.find((e) => e.sp.id === 'caballa')).toMatchObject({ caught: true, n: 4, best: 39 });
    expect(v.entries.filter((e) => !e.caught).length).toBe(FISH_SPECIES.length - 1);
  });

  it('la pelea usa el pez enganchado; si es viejo o no hay, se decide al sacarlo', () => {
    const sim = fishing(9);
    let fishSeen = 0;
    for (let i = 0; i < 40; i++) {
      const h = sim.hookFish()!;
      expect(h).not.toBeNull();
      expect(sim.state.collection!.hooked).toMatchObject({ id: h.id, cm: h.cm });
      const r = sim.catchFish();
      expect(r.ok).toBe(true);
      expect(sim.state.collection!.hooked).toBeUndefined();
      if (r.fish) {
        fishSeen++;
        expect(r.fish.id).toBe(h.id);
        expect(r.fish.cm).toBe(h.cm);
      }
    }
    expect(fishSeen).toBeGreaterThan(25);

    // Enganchado hace mucho: no vale (se tira otro al sacarlo).
    sim.state.collection!.hooked = { id: 'pez_fantasma', cm: 80, at: sim.state.time - HOOK_FRESH - 5 };
    const seq = sim.state.collection!.seq;
    const r = recordCatch(sim, 1);
    expect(r.id).not.toBe('pez_fantasma');
    expect(sim.state.collection!.seq).toBe(seq + 1);

    // Sin pez enganchado, catchFish decide uno en el momento.
    delete sim.state.collection!.hooked;
    for (let i = 0; i < 10; i++) {
      const res = sim.catchFish();
      if (res.fish) expect(FISH[res.fish.id]).toBeDefined();
    }
    // Soltar el pez (escapa o se rompe el sedal).
    sim.hookFish();
    sim.releaseFish();
    expect(sim.state.collection!.hooked).toBeUndefined();
  });

  it('dormido o muerto no se engancha nada', () => {
    const sim = fishing(4);
    sim.state.player.sleeping = { moduleId: null, bed: 0, until: null };
    expect(hookFish(sim)).toBeNull();
  });

  it('la primera rara o legendaria alegra a la tripulación (una sola vez) y queda en el diario', () => {
    const sim = fishing(6);
    for (const n of sim.state.npcs) n.needs.mood = 50;
    sim.state.collection = emptyCollection();
    sim.state.collection.hooked = { id: 'pez_dorado', cm: 60, at: sim.state.time };
    recordCatch(sim, 1);
    expect(sim.state.npcs.every((n) => n.needs.mood > 50)).toBe(true);
    expect(sim.state.log[sim.state.log.length - 1]!.text).toMatch(/Pez dorado de 60 cm/);
    const moods = sim.state.npcs.map((n) => n.needs.mood);
    sim.state.collection.hooked = { id: 'pez_dorado', cm: 40, at: sim.state.time };
    recordCatch(sim, 1);
    expect(sim.state.npcs.map((n) => n.needs.mood)).toEqual(moods);
    // Una común no.
    sim.state.collection.hooked = { id: 'sardina', cm: 15, at: sim.state.time };
    recordCatch(sim, 1);
    expect(sim.state.npcs.map((n) => n.needs.mood)).toEqual(moods);
  });
});

describe('[pecera] la economía de la pesca no cambia', () => {
  it('misma semilla: lo que sale y la secuencia de sim.rng son los de siempre (con o sin pelea)', () => {
    const N = 120;
    const ref = fishing(31);
    const expected = Array.from({ length: N }, () => debris.rollCatch(ref)).map((c) => `${c.id}×${c.qty}`);

    const play = fishing(31);
    /** Todo lo que tiene el jugador (mochila y cajas a sus pies), por objeto. */
    const holdings = (): Record<string, number> => {
      const out: Record<string, number> = {};
      const add = (s: { id: string; qty: number } | null) => {
        if (s) out[s.id] = (out[s.id] ?? 0) + s.qty;
      };
      play.state.player.inventory.slots.forEach(add);
      play.state.crates.forEach((c) => c.inventory.slots.forEach(add));
      return out;
    };
    const got: string[] = [];
    for (let i = 0; i < N; i++) {
      if (i % 3 !== 0) play.hookFish(); // dos de cada tres con pelea (pez enganchado), el resto sin ella
      const before = holdings();
      const r = play.catchFish();
      expect(r.ok).toBe(true);
      const after = holdings();
      const diff = Object.keys(after)
        .filter((id) => (after[id] ?? 0) !== (before[id] ?? 0))
        .map((id) => `${id}×${(after[id] ?? 0) - (before[id] ?? 0)}`);
      expect(diff.length).toBe(1);
      got.push(diff[0]!);
      if (r.fish) expect(diff[0]).toBe(`pescado_crudo×${r.fish.qty}`);
      else expect(diff[0]!.startsWith('pescado_crudo')).toBe(false);
    }
    expect(got).toEqual(expected);
    expect(play.rng.state).toBe(ref.rng.state);
    expect(play.state.player.stats.fishCaught).toBe(expected.filter((s) => s.startsWith('pescado_crudo')).reduce((a, s) => a + Number(s.split('×')[1]), 0));
    expect(play.fishCollection().catches).toBe(play.state.player.stats.fishCaught);
  });
});

describe('[pecera] tesoros de los cofres', () => {
  it('un cofre del jugador guarda a veces un tesoro (RNG propio) y lo avisa a la interfaz', () => {
    const sim = fishing(12);
    const seen: CollectionEvent[] = [];
    onCollectionEvent(sim.bus, (e) => seen.push(e));
    const rng = sim.rng.state;
    let found = 0;
    for (let i = 0; i < 60; i++) if (openChestTreasure(sim)) found++;
    expect(sim.rng.state).toBe(rng);
    expect(found).toBeGreaterThan(20);
    expect(found).toBeLessThan(55);
    expect(seen.length).toBe(found);
    expect(seen.filter((e) => e.isNew).length).toBe(Object.keys(sim.state.collection!.treasures!).length);
    const v = collectionView(sim);
    expect(v.treasures.length).toBe(TREASURES.length);
    expect(v.treasuresFound).toBeGreaterThanOrEqual(4);
  });

  it('el gancho sobre un cofre pasa por la apertura de tesoros', () => {
    const sim = fishing(14);
    addItem(sim.state.player.inventory, 'gancho', 1);
    let tries = 0;
    while (!sim.state.collection?.treasures && tries < 30) {
      const d = debris.spawnDebris(sim, 'cofre', { x: RAIL.x, z: RAIL.z - 4 });
      debris.collectDebrisFor(sim, d.id, 'player', { ...RAIL });
      tries++;
    }
    expect(sim.state.collection?.treasures).toBeDefined();
  });
});

describe('[pecera] guardado y carga', () => {
  it('la colección se guarda y se carga; lo inválido se descarta', () => {
    const sim = fishing(8);
    for (let i = 0; i < 30; i++) {
      sim.hookFish();
      sim.catchFish();
    }
    openChestTreasure(sim);
    openChestTreasure(sim);
    sim.hookFish();
    const back = deserialize(serialize(sim.state));
    expect(back.collection).toEqual(sim.state.collection);

    const raw = JSON.parse(serialize(sim.state));
    raw.collection.fish['no_existe'] = { n: 3, best: 10, first: 0 };
    raw.collection.fish['sardina'] = { n: 'mucho', best: 10 };
    raw.collection.fish['caballa'] = { n: 2, best: -4, first: 'ayer' };
    raw.collection.hooked = { id: 'tiburon', cm: 300, at: 0 };
    raw.collection.treasures = { moneda: 2, dragon: 1, botella: 0 };
    raw.collection.seq = -3;
    const fixed = deserialize(JSON.stringify(raw)).collection!;
    expect(fixed.fish['no_existe']).toBeUndefined();
    expect(fixed.fish['sardina']).toBeUndefined();
    expect(fixed.fish['caballa']).toEqual({ n: 2, best: 0, first: 0 });
    expect(fixed.hooked).toBeUndefined();
    expect(fixed.treasures).toEqual({ moneda: 2 });
    expect(fixed.seq).toBe(0);

    raw.collection = 'roto';
    expect(deserialize(JSON.stringify(raw)).collection).toBeUndefined();
  });

  it('una partida vieja (sin Pecera) carga y empieza la colección al pescar', () => {
    const sim = fishing(10);
    const raw = JSON.parse(serialize(sim.state));
    delete raw.collection;
    const st = deserialize(JSON.stringify(raw));
    expect(st.collection).toBeUndefined();
    const again = new Simulation(st);
    expect(again.fishCollection().caught).toBe(0);
    let got = false;
    for (let i = 0; i < 20 && !got; i++) got = !!again.catchFish().fish;
    expect(got).toBe(true);
    expect(again.fishCollection().caught).toBe(1);
    expect(sanitizeCollection(null)).toBeNull();
    expect(sanitizeCollection({})).toEqual(emptyCollection());
  });
});
