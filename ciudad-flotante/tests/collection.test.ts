/**
 * Tests de la PECERA (src/sim/collection.ts y src/data/fish.ts): especies según región, hora y
 * tiempo con su RNG propio, pez enganchado, récords, nuevo/repetido, tesoros de los cofres, guardado
 * y carga, y que la economía de la pesca (lo que da y la secuencia de `sim.rng`) no cambia.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { FishTemper } from '../src/data/fish';
import type { GameContext } from '../src/game/context';
import { ToolEffects } from '../src/game/tools/effects';
import type { ToolEnv } from '../src/game/tools/env';
import { FishingTool, fishSizeScale } from '../src/game/tools/fishing';
import { fightLabel, REEL_TIME, ReelGame } from '../src/game/tools/minigame';
import type { RailInfo } from '../src/game/tools/targets';
import type { ViewModel } from '../src/game/tools/viewmodel';
import { cardDuration, cardStamp, catchCardHtml, catchCardShowing, clearCards, collectionPage, dismissCatchCards, fishHint, fishSvg, showCatchCard, treasureSvg, updateCatchCards } from '../src/ui/collection';
import type { UiEnv } from '../src/ui/env';
import { renderInventory } from '../src/ui/panels/inventory';
import type { VNode } from '../src/ui/vdom';
import { FISH, FISH_IDS, FISH_SPECIES, RARITY_STARS, REGION_SHORT, TREASURES } from '../src/data/fish';
import { REGIONS } from '../src/data/regions';
import {
  bitingNow,
  collectionView,
  emptyCollection,
  fishTime,
  HOOK_FRESH,
  catchPitch,
  hookFish,
  newSpeciesIn,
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

describe('[pecera] sonido de la captura', () => {
  it('el chapoteo suena más grave cuanto más grande es el pez (la basura, sin tono)', () => {
    expect(catchPitch(15)).toBe(1.3);
    expect(catchPitch(300)).toBe(0.75);
    expect(catchPitch(40)).toBeGreaterThan(catchPitch(120));
    expect(catchPitch(Number.NaN)).toBe(1);
    const sim = fishing(33);
    const sfx: { name: string; pitch?: number }[] = [];
    sim.bus.on('sfx', (e) => sfx.push(e));
    for (let i = 0; i < 40; i++) sim.catchFish();
    const fish = sfx.filter((e) => e.name === 'pez');
    const junk = sfx.filter((e) => e.name === 'pesca_basura');
    expect(fish.length).toBeGreaterThan(0);
    for (const e of fish) expect(e.pitch).toBeGreaterThanOrEqual(0.75);
    for (const e of junk) expect(e.pitch).toBeUndefined();
  });
});

describe('[pecera] especies por descubrir en cada región', () => {
  it('cuenta las que viven allí y aún no se han pescado (sin tocar nada)', () => {
    const sim = fishing(12);
    const all = newSpeciesIn(sim, 'cementerio').map((s) => s.id);
    expect(all).toContain('pez_fantasma');
    expect(all).toContain('sardina');
    expect(all).not.toContain('pez_payaso');
    expect(sim.state.collection).toBeUndefined();
    sim.state.collection = emptyCollection();
    sim.state.collection.fish['sardina'] = { n: 1, best: 15, first: 0 };
    const after = newSpeciesIn(sim, 'cementerio').map((s) => s.id);
    expect(after).not.toContain('sardina');
    expect(after.length).toBe(all.length - 1);
    for (const id of Object.keys(REGIONS)) expect(newSpeciesIn(sim, id).length).toBeGreaterThan(0);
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

describe('[pecera] colección completa', () => {
  it('la última especie que falta completa la Pecera: fiesta a bordo y diario', () => {
    const sim = fishing(61);
    for (const n of sim.state.npcs) n.needs.mood = 40;
    sim.state.collection = emptyCollection();
    for (const sp of FISH_SPECIES.slice(0, -1)) sim.state.collection.fish[sp.id] = { n: 1, best: sp.cm[0], first: 0 };
    const last = FISH_SPECIES[FISH_SPECIES.length - 1]!;
    sim.state.collection.hooked = { id: last.id, cm: last.cm[1], at: sim.state.time };
    const c = recordCatch(sim, 1);
    expect(c.caught).toBe(c.total);
    expect(sim.state.log.some((l) => /Pecera completa/.test(l.text))).toBe(true);
    expect(sim.state.npcs.every((n) => n.needs.mood >= 50)).toBe(true);
    expect(collectionView(sim).caught).toBe(FISH_SPECIES.length);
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

/* ------------------------------------------------------------------ */
/* Presentación: carácter en la pelea, dibujos, tarjeta y página        */
/* ------------------------------------------------------------------ */

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function playReel(g: ReelGame, strat: (g: ReelGame) => boolean, fps = 60): ReelGame {
  for (let i = 0; i < REEL_TIME * fps + 10 && g.result === 'playing'; i++) g.step(1 / fps, strat(g));
  return g;
}

/** Cuánto recorre el centro de la zona verde en la pelea (lo que corre el pez). */
function zoneTravel(g: ReelGame): number {
  let d = 0;
  for (let t = 1.5; t < REEL_TIME; t += 0.02) d += Math.abs(g.centerAt(t + 0.02) - g.centerAt(t));
  return d;
}

describe('[pecera] carácter del pez en la pelea', () => {
  it('sin carácter la pelea es la de siempre; con él, cada uno se juega distinto y se puede ganar', () => {
    const a = playReel(new ReelGame(lcg(7), 0.5), (g) => g.autoHold());
    const b = playReel(new ReelGame(lcg(7), 0.5, null), (g) => g.autoHold());
    expect({ r: a.result, t: a.t, p: a.progress }).toEqual({ r: b.result, t: b.t, p: b.progress });
    const tempers: FishTemper[] = ['tranquilo', 'rapido', 'tirones', 'nervioso'];
    for (const temper of tempers) {
      for (const vivo of [0.2, 0.55, 0.9]) {
        const g = playReel(new ReelGame(lcg(11), vivo, temper), (x) => x.autoHold());
        expect(g.result, `${temper} ${vivo}`).toBe('caught');
      }
    }
    expect(zoneTravel(new ReelGame(lcg(3), 0.5, 'rapido'))).toBeGreaterThan(zoneTravel(new ReelGame(lcg(3), 0.5, 'tranquilo')) * 1.5);
    expect(zoneTravel(new ReelGame(lcg(3), 0.5, 'nervioso'))).toBeGreaterThan(zoneTravel(new ReelGame(lcg(3), 0.5)));
  });

  it('tirones: la tensión sube de golpe cada poco (aflojar a tiempo); sin soltar se rompe antes', () => {
    const g = new ReelGame(lcg(5), 0.4, 'tirones');
    let jumped = 0;
    let prev = g.tension;
    for (let i = 0; i < 5 * 60; i++) {
      g.step(1 / 60, false);
      if (g.jerking && g.tension > prev) jumped++;
      prev = g.tension;
    }
    expect(g.jerks).toBeGreaterThanOrEqual(2);
    expect(jumped).toBeGreaterThan(0);
    const calm = playReel(new ReelGame(lcg(5), 0.4), () => true);
    const jerky = playReel(new ReelGame(lcg(5), 0.4, 'tirones'), () => true);
    expect(calm.result).toBe('snapped');
    expect(jerky.result).toBe('snapped');
    expect(jerky.t).toBeLessThanOrEqual(calm.t);
  });

  it('el titular de la pelea anuncia el carácter (la especie se ve al sacarlo)', () => {
    expect(fightLabel('rapido', 'comun', 0.5)).toBe('¡Pez rápido!');
    expect(fightLabel('tirones', 'rara', 0.5)).toBe('¡Da tirones!');
    expect(fightLabel('nervioso', 'poco_comun', 0.5)).toBe('¡Pez nervioso!');
    expect(fightLabel('tranquilo', 'comun', 0.9)).toBe('¡Pez grande!');
    expect(fightLabel('rapido', 'legendaria', 0.1)).toBe('¡Algo brilla!');
    expect(fightLabel(null, null, 0.9)).toBe('¡Pez grande!');
  });
});

describe('[pecera] dibujos, tarjeta y página', () => {
  it('cada especie y tesoro tiene su dibujo SVG (sin valores rotos) y recortes propios por sitio', () => {
    for (const sp of FISH_SPECIES) {
      const s = fishSvg(sp.id, 'pz');
      expect(s.startsWith('<svg')).toBe(true);
      expect(s).not.toMatch(/undefined|NaN/);
      expect(s).toContain(sp.look.body);
      const ids = [...s.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
      for (const id of ids) expect(fishSvg(sp.id, 'det')).not.toContain(`id="${id}"`);
    }
    for (const t of TREASURES) {
      const s = treasureSvg(t.id);
      expect(s.startsWith('<svg')).toBe(true);
      expect(s).not.toMatch(/undefined|NaN/);
    }
    // Formas distintas: no hay dos especies con el mismo dibujo.
    expect(new Set(FISH_SPECIES.map((sp) => fishSvg(sp.id, 'u'))).size).toBe(FISH_SPECIES.length);
  });

  it('pistas cortas, sello y duración de la tarjeta', () => {
    expect(fishHint(FISH['sardina']!).where).toBe('Todo el mar');
    expect(fishHint(FISH['anguila']!).where).toBe('Sargazos');
    // Sin abreviaturas: si pica donde está el barco, «Aquí».
    expect(fishHint(FISH['caballa']!, 'templadas')).toMatchObject({ where: 'Aquí', here: true });
    expect(fishHint(FISH['anguila']!, 'templadas').where).toBe('Sargazos');
    expect(fishHint(FISH['pez_fantasma']!)).toMatchObject({ when: ['noche'], weather: ['niebla'] });
    expect(cardStamp({ isNew: true, isRecord: false })).toBe('¡Nuevo!');
    expect(cardStamp({ isNew: false, isRecord: true })).toBe('¡Récord!');
    expect(cardStamp({ isNew: false, isRecord: false })).toBeNull();
    expect(cardDuration({ isNew: true, rarity: 'legendaria' })).toBeGreaterThan(cardDuration({ isNew: true, rarity: 'comun' }));
    expect(cardDuration({ isNew: false, isRecord: false })).toBeLessThan(cardDuration({ isNew: false, isRecord: true }));
    // Sin navegador, la tarjeta no hace nada (ni falla).
    expect(() => showCatchCard({ id: 'caballa', name: 'Caballa', rarity: 'comun', cm: 30, qty: 1, isNew: true, isRecord: false, prevBest: 0, count: 1, caught: 1, total: 20 })).not.toThrow();
    // La tarjeta: nombre, talla, contador, sello y, en la doble captura, la pegatina «×2».
    const base = { id: 'caballa', name: 'Caballa', rarity: 'comun' as const, cm: 30, qty: 1, isNew: false, isRecord: true, prevBest: 26, count: 4, caught: 5, total: 20 };
    const one = catchCardHtml(base);
    expect(one).toContain('¡Caballa!');
    expect(one).toContain('<b>30</b> cm');
    expect(one).toContain('<b>5/20</b>');
    expect(one).toContain('¡Récord!');
    expect(one).toContain('Antes: 26 cm');
    expect(one).not.toContain('cf-qty');
    expect(catchCardHtml({ ...base, qty: 2 })).toContain('<div class="cf-qty">×2</div>');
    expect(catchCardHtml({ ...base, isNew: true, isRecord: false, caught: 2 })).toContain('Diario › Pecera');
    expect(catchCardHtml({ ...base, isNew: true, isRecord: false, caught: 9 })).not.toContain('Diario › Pecera');
    expect(catchCardHtml(base, true)).toContain('cf-bonus');
    expect(catchCardHtml({ ...base, isNew: true, isRecord: false, caught: 20, total: 20 })).toContain('¡Pecera completa!');
    expect(catchCardHtml({ ...base, isNew: false, caught: 20, total: 20 })).not.toContain('¡Pecera completa!');
    expect(cardDuration({ isNew: true, rarity: 'comun', caught: 20, total: 20 })).toBe(cardDuration({ isNew: true, rarity: 'legendaria' }));
  });

  it('página Pecera: todas las especies, las pescadas con récord y capturas, las otras en silueta con pista', () => {
    const sim = fishing(40, { region: 'templadas', hour: 23 });
    sim.state.collection = emptyCollection();
    sim.state.collection.fish['caballa'] = { n: 5, best: 39, first: 0 };
    sim.state.collection.fish['calamar'] = { n: 2, best: 41, first: 0 };
    sim.state.collection.treasures = { moneda: 1 };
    let refreshed = 0;
    const env = { ctx: { sim, bus: sim.bus }, refresh: () => refreshed++ } as unknown as UiEnv;
    const page = collectionPage(env);
    const all: VNode[] = [];
    const walk = (n: VNode | string): void => {
      if (typeof n === 'string') return;
      all.push(n);
      n.children.forEach(walk);
    };
    walk(page);
    const cls = (n: VNode) => String(n.props['class'] ?? '');
    const text = (n: VNode | string): string => (typeof n === 'string' ? n : n.children.map(text).join(''));
    const cells = all.filter((n) => /(^|\s)pz-cell(\s|$)/.test(cls(n)));
    expect(cells.length).toBe(FISH_SPECIES.length);
    expect(cells.filter((n) => /is-caught/.test(cls(n))).length).toBe(2);
    const cab = cells.find((n) => n.key === 'caballa')!;
    expect(text(cab)).toContain('Caballa');
    expect(text(cab)).toContain('39');
    const unknown = cells.find((n) => n.key === 'pez_fantasma')!;
    expect(text(unknown)).toContain('?');
    expect(text(unknown)).not.toContain('Pez fantasma');
    expect(String(unknown.props['aria-label'])).toMatch(/sin pescar/i);
    // La pista de cada casilla es una línea corta: región y, como mucho, dos iconos (el fantasma, niebla).
    for (const c of cells.filter((n) => /is-unknown/.test(cls(n)))) {
      const hint = c.children.find((k): k is VNode => typeof k !== 'string' && cls(k) === 'pz-hint')!;
      expect(hint).toBeDefined();
      expect(hint.children.filter((k) => typeof k !== 'string' && cls(k) === 'pz-tag').length).toBeLessThanOrEqual(2);
    }
    const fogHint = unknown.children.find((k): k is VNode => typeof k !== 'string' && cls(k) === 'pz-hint')!;
    expect(text(fogHint)).toContain('Cementerio');
    expect(text(fogHint)).not.toMatch(/\+\d/);
    expect(JSON.stringify(fogHint)).toContain('Niebla');
    // Las que faltan y pican ahora (noche en Templadas: la sardina sí, el calamar ya está) llevan burbuja.
    const sardina = cells.find((n) => n.key === 'sardina')!;
    expect(/is-now/.test(cls(sardina))).toBe(true);
    expect(text(page)).toContain('2/20'.replace('20', String(FISH_SPECIES.length)));
    // Chapa verde «N ¡pican ya!»: especies nuevas que pican aquí ahora; cada clic enseña la siguiente.
    const freshN = cells.filter((n) => /is-now/.test(cls(n)) && /is-unknown/.test(cls(n))).length;
    const chipNow = all.find((n) => /pz-chip-now/.test(cls(n)))!;
    expect(freshN).toBeGreaterThan(0);
    expect(text(chipNow)).toContain(`${freshN}`);
    (chipNow.props['onclick'] as () => void)();
    expect(refreshed).toBe(1);
    refreshed = 0;
    expect(all.filter((n) => /(^|\s)pz-tr(\s|$)/.test(cls(n))).length).toBe(TREASURES.length);
    // Elegir una especie repinta.
    (cab.props['onclick'] as () => void)();
    expect(refreshed).toBe(1);
    // Los tesoros de la vitrina también se eligen: ficha con su nombre (o «???» si falta).
    const trs = all.filter((n) => /(^|\s)pz-tr(\s|$)/.test(cls(n)));
    const coin = trs.find((n) => n.key === 'moneda')!;
    (coin.props['onclick'] as () => void)();
    expect(refreshed).toBe(2);
    const det = (p: VNode): VNode => {
      const out: VNode[] = [];
      const w = (n: VNode | string): void => {
        if (typeof n === 'string') return;
        if (/(^|\s)pz-detail(\s|$)/.test(cls(n))) out.push(n);
        n.children.forEach(w);
      };
      w(p);
      return out[0]!;
    };
    const coinName = TREASURES.find((t) => t.id === 'moneda')!.name;
    let d = det(collectionPage(env));
    expect(cls(d)).toContain('is-treasure');
    expect(text(d)).toContain(coinName);
    expect(text(d)).toContain('×1');
    (trs.find((n) => n.key === 'corona')!.props['onclick'] as () => void)();
    d = det(collectionPage(env));
    expect(text(d)).toContain('???');
    expect(text(d)).not.toContain(TREASURES.find((t) => t.id === 'corona')!.name);
    // Volver a una especie.
    (cab.props['onclick'] as () => void)();
    expect(text(det(collectionPage(env)))).toContain('Caballa');
  });

  it('la caña pelea con el pez enganchado (carácter y rareza) y lo suelta si se escapa', () => {
    const sim = fishing(50, { region: 'templadas', hour: 12 });
    let released = 0;
    const realRelease = sim.releaseFish.bind(sim);
    sim.releaseFish = () => {
      released++;
      realRelease();
    };
    const toasts: string[] = [];
    const env: ToolEnv = {
      ctx: { sim, bus: sim.bus } as unknown as GameContext,
      vm: { play() {}, stop() {}, setPart() {}, kick() {} } as unknown as ViewModel,
      fx: new ToolEffects(new THREE.Scene()),
      handWorld: (_a, out) => out.set(0, 4.5, 6.5),
      shipToWorld: (x, y, z, out) => out.set(x, y, z),
      waterHeight: () => 0,
      sfx() {},
      toast: (t) => {
        toasts.push(t);
      },
      toolUsed() {},
    };
    const rail = { ok: true, reason: null, nx: 0, nz: 1, edgeX: 0, edgeZ: 7, edgeDist: 0.5, posOk: true } as RailInfo;
    const run = (f: FishingTool, phase: string, max = 30) => {
      for (let t = 0; f.phase !== phase && t < max; t += 1 / 60) {
        f.update(1 / 60);
        f.late(1 / 60);
      }
    };
    const f = new FishingTool(env, lcg(3));
    f.cast(rail, { x: 0, y: 0, z: 1 });
    run(f, 'bite');
    // Al picar ya se sabe qué pez es; si no se hace clic a tiempo, se suelta.
    expect(f.hooked).not.toBeNull();
    expect(sim.state.collection!.hooked?.id).toBe(f.hooked!.id);
    run(f, 'waiting', 3);
    expect(f.hooked).toBeNull();
    expect(sim.state.collection!.hooked).toBeUndefined();
    expect(released).toBe(1);
    run(f, 'bite');
    f.click();
    expect(f.phase).toBe('fight');
    expect(f.hooked).not.toBeNull();
    // El primer pez del juego pelea sin carácter (ronda 7, tests/gancho-pesca.test.ts); luego, el de su especie.
    expect(f.game!.temper).toBe(f.firstFight ? null : FISH[f.hooked!.id]!.temper);
    expect(sim.state.collection!.hooked?.id).toBe(f.hooked!.id);
    f.setHold(false);
    run(f, 'waiting', REEL_TIME + 1);
    expect(f.lastFight?.result).toBe('escaped');
    expect(released).toBe(2);
    // El corcho sigue al pez, pero se queda cerca de donde cayó (sin saltos ni NaN).
    const inner = f as unknown as { bob: THREE.Vector3; castX: number; castZ: number };
    for (let i = 0; i < 30; i++) {
      f.update(1 / 60);
      expect(Number.isFinite(inner.bob.x) && Number.isFinite(inner.bob.z)).toBe(true);
      expect(Math.hypot(inner.bob.x - inner.castX, inner.bob.z - inner.castZ)).toBeLessThan(1.6);
    }
    expect(sim.state.collection!.hooked).toBeUndefined();
    // Otra picada, jugada bien: sale el pez enganchado (sin el aviso de texto: va en su tarjeta).
    run(f, 'bite');
    f.click();
    const id = f.hooked!.id;
    for (let t = 0; f.phase === 'fight' && t < REEL_TIME + 1; t += 1 / 60) {
      f.setHold(f.game!.autoHold());
      f.update(1 / 60);
      f.late(1 / 60);
    }
    expect(f.lastFight?.result).toBe('caught');
    const got = sim.fishCollection().entries.filter((e) => e.caught).map((e) => e.sp.id);
    if (sim.state.player.stats.fishCaught > 0) {
      expect(got).toContain(id);
      // El pez que sale del agua lleva el color de su especie, sin teñir el garfio ni el corcho.
      const mat = env.fx.fish.material as THREE.MeshLambertMaterial;
      expect(mat).not.toBe(env.fx.grapnel.material);
      expect((env.fx.grapnel.material as THREE.MeshLambertMaterial).color.getHex()).toBe(0xffffff);
      if (FISH[id]!.look.body.toLowerCase() !== '#8ecae6') expect(mat.color.getHex()).not.toBe(0xffffff);
      // …y su tamaño según la talla (sardina pequeña, pez espada enorme).
      expect(f.fishScale).toBeGreaterThanOrEqual(0.7);
      expect(f.fishScale).toBeLessThanOrEqual(1.6);
      expect(fishSizeScale(15)).toBe(0.7);
      expect(fishSizeScale(500)).toBe(1.6);
      expect(fishSizeScale(300)).toBeGreaterThan(1.5);
      expect(fishSizeScale(50)).toBeCloseTo(0.95, 5);
      expect(fishSizeScale(40)).toBeLessThan(fishSizeScale(120));
      expect(fishSizeScale(null)).toBe(1);
      expect(fishSizeScale(Number.NaN)).toBe(1);
    }
    expect(toasts.some((t) => /^¡Pescas un pescado!/.test(t))).toBe(false);
    env.fx.dispose();
  });
});

describe('[pecera] página del Diario', () => {
  it('el Diario tiene la vista «Pecera» con su contador y abre la colección', () => {
    const sim = fishing(70);
    sim.state.collection = emptyCollection();
    sim.state.collection.fish['sardina'] = { n: 2, best: 18, first: 0 };
    const env = {
      ctx: { sim, bus: sim.bus, settings: { tutorial: true } },
      tip: { hide() {}, show() {} },
      drag: { begin() {}, swallowClick: false, active: false },
      ps: { tab: 'diario' },
      hover: null,
      toast() {},
      act: () => true,
      open() {},
      close() {},
      refresh() {},
    } as unknown as UiEnv;
    const nodes = (v: unknown, out: VNode[] = []): VNode[] => {
      if (!v || typeof v !== 'object') return out;
      if (Array.isArray(v)) {
        v.forEach((c) => nodes(c, out));
        return out;
      }
      const n = v as VNode;
      if (n.tag !== undefined) {
        out.push(n);
        n.children.forEach((c) => nodes(c, out));
      }
      return out;
    };
    const txt = (n: VNode | string): string => (typeof n === 'string' ? n : n.children.map(txt).join(''));
    let all = nodes(renderInventory(env).body);
    const seg = all.find((n) => String(n.props['class'] ?? '').includes('seg-btn') && txt(n).includes('Pecera'))!;
    expect(seg).toBeDefined();
    // La lengüeta no lleva fracción: un aro de progreso con la cuenta en el `title`.
    expect(txt(seg)).not.toMatch(/\d+\/\d+/);
    const ring = nodes(seg).find((n) => String(n.props['class'] ?? '').includes('seg-ring'))!;
    expect(ring.props['title']).toBe(`Especies pescadas: 1 de ${FISH_SPECIES.length}`);
    (seg.props['onclick'] as () => void)();
    expect(env.ps.diary as string).toBe('pecera');
    all = nodes(renderInventory(env).body);
    expect(all.filter((n) => /(^|\s)pz-cell(\s|$)/.test(String(n.props['class'] ?? ''))).length).toBe(FISH_SPECIES.length);
    // La pestaña elegida (marcador de libro) lleva la clase «active».
    expect(all.some((n) => /(^|\s)seg-btn(\s|$)/.test(String(n.props['class'] ?? '')) && /(^|\s)active(\s|$)/.test(String(n.props['class'] ?? '')) && txt(n).includes('Pecera'))).toBe(true);
  });
});

describe('tarjeta de captura en pantalla: tiempo de juego y paneles', () => {
  /** Documento mínimo: la tarjeta solo crea un nodo, lo cuelga del cuerpo y le cambia clases. */
  function fakeDom() {
    const body: FakeCard[] = [];
    class FakeCard {
      className = '';
      innerHTML = '';
      attrs = new Map<string, string>();
      classes = new Set<string>();
      classList = {
        add: (c: string) => void this.classes.add(c),
        contains: (c: string) => this.classes.has(c),
        toggle: (c: string, on?: boolean) => {
          const want = on ?? !this.classes.has(c);
          if (want) this.classes.add(c);
          else this.classes.delete(c);
          return want;
        },
      };
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      querySelector(sel: string): object | null {
        return this.innerHTML.includes(sel.replace('.', '')) ? {} : null;
      }
      remove(): void {
        const i = body.indexOf(this);
        if (i >= 0) body.splice(i, 1);
      }
    }
    const doc = { body: { appendChild: (e: FakeCard) => void body.push(e) }, createElement: () => new FakeCard(), querySelectorAll: () => [...body] };
    return { doc, body };
  }

  it('cuenta su duración con el reloj del juego, se retira al abrir un panel y la cola espera a cerrarlo', () => {
    const g = globalThis as unknown as { document?: unknown };
    const saved = g.document;
    const { doc, body } = fakeDom();
    g.document = doc;
    const run = (secs: number, paused = false) => {
      for (let t = 0; t < secs; t += 0.1) updateCatchCards(0.1, { paused });
    };
    try {
      clearCards();
      updateCatchCards(0, { paused: false });
      const fish = { id: 'caballa', name: 'Caballa', rarity: 'comun' as const, cm: 30, qty: 1, isNew: false, isRecord: false, prevBest: 30, count: 2, caught: 3, total: 20 };
      showCatchCard(fish);
      expect(body.length).toBe(1);
      expect(catchCardShowing()).toBe(true);
      // Sin frames de juego no pasa el tiempo: sigue en pantalla.
      expect(body.length).toBe(1);
      // Con la pausa (o un menú) espera escondida y no gasta su tiempo.
      run(cardDuration(fish) + 2, true);
      expect(body.length).toBe(1);
      expect(body[0]!.classes.has('held')).toBe(true);
      expect(catchCardShowing()).toBe(false);
      run(0.2);
      expect(body[0]!.classes.has('held')).toBe(false);
      // Se va sola al cumplir su tiempo de juego.
      run(cardDuration(fish) + 0.6);
      expect(body.length).toBe(0);
      expect(catchCardShowing()).toBe(false);

      // Abrir un panel la retira (ya vista) y lo que llegue espera a que se cierre.
      showCatchCard(fish);
      run(1);
      expect(body.length).toBe(1);
      dismissCatchCards();
      expect(body.length).toBe(0);
      showCatchCard({ ...fish, name: 'Sardina', id: 'sardina' });
      expect(body.length).toBe(0);
      run(3, true);
      expect(body.length).toBe(0);
      run(0.1);
      expect(body.length).toBe(1);
      expect(body[0]!.attrs.get('aria-label')).toContain('Sardina');

      // Una recién salida (apenas vista) vuelve a la cola y sale al cerrar el panel.
      clearCards();
      showCatchCard(fish);
      dismissCatchCards();
      expect(body.length).toBe(0);
      run(0.1);
      expect(body.length).toBe(1);
      expect(body[0]!.attrs.get('aria-label')).toContain('Caballa');
    } finally {
      clearCards();
      updateCatchCards(0, { paused: false });
      g.document = saved;
    }
  });

  it('las estrellas de rareza son SVG, no el símbolo de texto', () => {
    const html = catchCardHtml({ id: 'caballa', name: 'Caballa', rarity: 'rara', cm: 30, qty: 1, isNew: true, isRecord: false, prevBest: 0, count: 1, caught: 1, total: 20 });
    expect(html).not.toContain('★');
    expect(html).toMatch(/class="cf-stars"><i class="on"><svg/);
  });
});
