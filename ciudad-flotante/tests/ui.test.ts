/**
 * Tests de la interfaz (área ui): iconos SVG, formato de textos, datos derivados para los paneles
 * y reconciliación del DOM virtual (con un mini-DOM, sin navegador). Lo visual y la interacción
 * real con ratón y teclado se prueban en el navegador con scripts/shot.mjs.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ITEM_IDS, ITEMS } from '../src/data/items';
import { MODULE_LIST } from '../src/data/modules';
import { RECIPE_LIST } from '../src/data/recipes';
import { REGION_LIST, REGIONS } from '../src/data/regions';
import { EVENT_TYPES } from '../src/sim/events';
import { addItem, countItem, createInventory, moveStack } from '../src/sim/inventory';
import { createNewGame } from '../src/sim/newGame';
import type { SaveSlotInfo } from '../src/sim/save';
import { Simulation } from '../src/sim/Simulation';
import type { ActiveEvent } from '../src/sim/types';
import { WEATHER_KINDS } from '../src/sim/weather';
import { parseRef, refKey } from '../src/ui/env';
import { agoText, dayClock, duration, num, signed, stacksText } from '../src/ui/fmt';
import { EVENT_GLYPH, glyph, GLYPH_NAMES, hasGlyph, hasItemIcon, hasPaintedIcon, hasRenderedIcon, itemIcon, itemIconUrl, MODULE_GLYPH, paintedItemIcon, setRenderedIcons, shade, WEATHER_GLYPH } from '../src/ui/icons';
import {
  bedSummary,
  CHART_POS,
  foodSummary,
  ingredientRows,
  itemEffects,
  latestPlayableSave,
  moduleIssues,
  recipeRows,
  sortedEvents,
  sortedSaves,
  sortInventory,
  useVerb,
} from '../src/ui/model';
import { h, patch, type VNode } from '../src/ui/vdom';
import { richKeys } from '../src/ui/widgets';
import type { UiEnv } from '../src/ui/env';
import { EVENT_HEADLINE, firstClause, Hud, MAX_TOASTS, pushToast, toastHeadline, toastShape, type ToastEntry } from '../src/ui/hud';
import { diaryShort, progressRing, wieldFromSlot } from '../src/ui/panels/inventory';
import { addFuel, demolishLossNote, FUEL_BATCH, stationTutorial } from '../src/ui/panels/station';
import { clickMode, containerGrid, modeQty, playerSlotFor, quickMove, storeAll, takeAllFrom } from '../src/ui/panels/transfer';
import { CELL, HOTBAR_SLOTS, LEVEL_H, SHIP_ORIGIN_X } from '../src/sim/constants';
import type { InvRef } from '../src/sim/Simulation';
import { STORY_PAGES } from '../src/data/story';
import { DEFAULT_SETTINGS } from '../src/game/types';
import { storyStatus } from '../src/sim/actions';
import { startEvent } from '../src/sim/events';
import { cellCenter, checkPlacement, instantiateModule, levelY } from '../src/sim/ship';
import type { ModuleInstance } from '../src/sim/types';
import { CAPTAIN_COURSE_LABEL } from '../src/sim/voyage';
import { SIGHTING_GLYPH } from '../src/ui/icons';
import { Menus } from '../src/ui/menus';
import { Intro, INTRO_LINES, introShots, introWanted } from '../src/ui/intro';
import { Transition, TRANSITION_TIMING } from '../src/ui/transition';
import { ARRIVAL_INDOOR_MAX, ARRIVAL_SCREEN_DELAY, arrivalCountdown, arrivalShot, nextInDirection, PANEL_NAV_SEL, panelViewKey, seesCelebration, type ArrivalWait } from '../src/ui/UI';
import { craftFeedback, recipeDetail } from '../src/ui/panels/crafting';
import { RECIPES } from '../src/data/recipes';
import { slot as slotNode } from '../src/ui/widgets';
import { CATEGORY_NAMES, moduleSubtitle, radioMessages, upgradeEffectsText } from '../src/ui/model';
import { DANGER_WORD, dangerLevel, FISH_HINT_MIN, finalRegionOnChart, helmNotices, renderHelm } from '../src/ui/panels/helm';
import { diaryStamps, renderInventory } from '../src/ui/panels/inventory';
import { craftReady } from '../src/ui/hud';
import { applyWeatherLook, groupSpot, introWeather, mixLook, OVERCAST_LOOK, stageCats, STORM_LOOK, unstageCats, weatherLook } from '../src/ui/stage';
import { relationTone, renderNpc } from '../src/ui/panels/npc';
import { gruaObjective, quietQueued, renderStation, upgradeLine } from '../src/ui/panels/station';
import { DEBRIS_NAMES } from '../src/sim/debris';
import { renderTrade } from '../src/ui/panels/trade';
import { arrivalStats, arrivalView, defaultPage, firstSentence, listNames, newPages, PageReader, pageDestination, paragraphs, readingSeconds } from '../src/ui/story';

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function newSim(seed = 7): Simulation {
  return new Simulation(createNewGame(seed));
}

/** Comprueba que las etiquetas de un SVG están bien anidadas y cerradas. */
function wellFormed(svg: string): boolean {
  const stack: string[] = [];
  const re = /<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    const [, close, tag, , self] = m;
    if (self) continue;
    if (close) {
      if (stack.pop() !== tag) return false;
    } else stack.push(tag!);
  }
  return stack.length === 0;
}

/* ------------------------------------------------------------------ */
/* Iconos                                                              */
/* ------------------------------------------------------------------ */

describe('iconos', () => {
  it('cada objeto tiene un dibujo propio, bien formado y distinto de los demás', () => {
    const seen = new Map<string, string>();
    for (const id of ITEM_IDS) {
      expect(hasItemIcon(id), `falta el icono de ${id}`).toBe(true);
      const svg = itemIcon(id);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('viewBox="0 0 48 48"');
      expect(wellFormed(svg), `SVG mal formado: ${id}`).toBe(true);
      expect(svg).not.toMatch(/NaN|undefined/);
      expect(seen.has(svg), `${id} repite el icono de ${seen.get(svg)}`).toBe(false);
      seen.set(svg, id);
    }
  });

  it('los planos comparten silueta pero cada uno tiene su emblema', () => {
    const planos = ITEM_IDS.filter((id) => ITEMS[id]!.category === 'plano');
    expect(planos.length).toBeGreaterThan(5);
    const bodies = new Set(planos.map((id) => itemIcon(id)));
    expect(bodies.size).toBe(planos.length);
    // También en el respaldo pintado.
    expect(new Set(planos.map((id) => paintedItemIcon(id))).size).toBe(planos.length);
  });

  it('un objeto desconocido no rompe la interfaz', () => {
    const svg = itemIcon('objeto_que_no_existe');
    expect(wellFormed(svg)).toBe(true);
    expect(svg).toContain('<text');
    expect(hasRenderedIcon('objeto_que_no_existe')).toBe(false);
    expect(itemIconUrl('objeto_que_no_existe')).toBeNull();
  });

  it('iconos 3D: todos los objetos tienen su render (src/assets/icons, `npm run icons`)', () => {
    const missing = ITEM_IDS.filter((id) => !hasRenderedIcon(id));
    expect(missing, `sin icono renderizado: ${missing.join(', ')}`).toEqual([]);
    const urls = new Set<string>();
    for (const id of ITEM_IDS) {
      const url = itemIconUrl(id)!;
      expect(url, id).toBeTruthy();
      urls.add(url);
      const svg = itemIcon(id);
      expect(svg).toContain('viewBox="0 0 48 48"');
      expect(svg).toContain(`<image href="${url}"`);
      // Ocupa la celda entera, sin deformar, con reducción suave (256 px → 48-150 px).
      expect(svg).toContain('width="48" height="48" preserveAspectRatio="xMidYMid meet"');
      expect(svg).toContain('image-rendering="optimizeQuality"');
    }
    expect(urls.size).toBe(ITEM_IDS.length);
  });

  it('iconos 3D: la cadena es corta (blob URL hecho una vez, no KB de base64 en cada nodo)', () => {
    for (const id of ITEM_IDS) {
      const svg = itemIcon(id);
      expect(svg.length, id).toBeLessThan(400);
      expect(svg).not.toContain('base64');
      expect(itemIcon(id)).toBe(svg); // cacheada: misma cadena en cada repintado
    }
  });

  it('iconos 3D: el manifiesto dice de dónde sale cada uno y los WebP pesan poco', () => {
    type Manifest = { size: number; items: Record<string, { fuente: string; bytes: number; vista_previa?: boolean }> };
    const manifest = Object.values(import.meta.glob('../src/assets/icons/manifest.json', { import: 'default', eager: true }))[0] as Manifest;
    const webp = import.meta.glob('../src/assets/icons/*.webp', { query: '?inline', import: 'default', eager: true }) as Record<string, string>;
    expect(manifest, 'falta src/assets/icons/manifest.json (npm run icons)').toBeTruthy();
    expect(manifest.size).toBeGreaterThanOrEqual(192);
    let total = 0;
    for (const id of ITEM_IDS) {
      const e = manifest.items[id];
      expect(e, `manifiesto sin ${id}`).toBeTruthy();
      expect(e!.fuente).toMatch(/^(icons\/items\/|respaldo)/);
      expect(e!.vista_previa, `${id} es una vista previa: regenera sin --preview`).toBeFalsy();
      const url = webp[`../src/assets/icons/${id}.webp`];
      expect(url, id).toMatch(/^data:image\/webp;base64,/);
      const bytes = Math.floor(((url!.length - url!.indexOf(',') - 1) * 3) / 4);
      expect(bytes, id).toBeLessThan(40 * 1024);
      total += bytes;
    }
    // Todos juntos (van en base64 dentro del HTML de un solo archivo).
    expect(total).toBeLessThan(900 * 1024);
  });

  it('iconos 3D: cada WebP es un render propio (256 px con alfa) y no sobra ninguno', () => {
    // Las cadenas de itemIcon siempre son distintas (cada blob URL es único), así que «distinto»
    // hay que comprobarlo en los bytes: dos objetos con el mismo render pasarían los tests de arriba.
    const webp = import.meta.glob('../src/assets/icons/*.webp', { query: '?inline', import: 'default', eager: true }) as Record<string, string>;
    const ids = Object.keys(webp).map((p) => p.slice(p.lastIndexOf('/') + 1, -'.webp'.length));
    const known = new Set<string>(ITEM_IDS);
    // Un WebP de un objeto que ya no existe (o renombrado) iría en el HTML sin que nadie lo use.
    expect(ids.filter((id) => !known.has(id)), 'WebP sin objeto en src/data/items.ts').toEqual([]);
    type Manifest = { items: Record<string, { bytes: number }> };
    const manifest = Object.values(import.meta.glob('../src/assets/icons/manifest.json', { import: 'default', eager: true }))[0] as Manifest;
    const byData = new Map<string, string>();
    for (const id of ids) {
      const url = webp[`../src/assets/icons/${id}.webp`]!;
      const data = url.slice(url.indexOf(',') + 1);
      // El manifiesto apunta el WebP que hay de verdad (no uno de otra ejecución o cambiado a mano).
      const bytes = (data.length * 3) / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
      expect(manifest.items[id]?.bytes, `${id}: el manifiesto no corresponde al WebP (si había un \`npm run icons\` en marcha, repite al acabar)`).toBe(bytes);
      expect(byData.has(data), `${id} es el mismo render que ${byData.get(data)}`).toBe(false);
      byData.set(data, id);
      // Cabecera RIFF/WEBP extendida (VP8X): bandera de alfa y lienzo de 256×256.
      const head = atob(data.slice(0, 40));
      const u24 = (o: number): number => head.charCodeAt(o) | (head.charCodeAt(o + 1) << 8) | (head.charCodeAt(o + 2) << 16);
      expect(head.slice(0, 4) + head.slice(8, 16), id).toBe('RIFFWEBPVP8X');
      expect(head.charCodeAt(20) & 0x10, `${id} sin canal alfa`).toBe(0x10);
      expect([u24(24) + 1, u24(27) + 1], id).toEqual([256, 256]);
    }
  });

  it('el respaldo pintado sigue entero: cada objeto tiene su dibujo, bien formado y distinto', () => {
    const seen = new Map<string, string>();
    for (const id of ITEM_IDS) {
      expect(hasPaintedIcon(id), `falta el dibujo de ${id}`).toBe(true);
      const svg = paintedItemIcon(id);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('viewBox="0 0 48 48"');
      expect(svg).not.toContain('<image');
      expect(wellFormed(svg), `SVG mal formado: ${id}`).toBe(true);
      expect(seen.has(svg), `${id} repite el dibujo de ${seen.get(svg)}`).toBe(false);
      seen.set(svg, id);
    }
  });

  it('sin render, itemIcon cae en el dibujo pintado (respaldo) y vuelve al render', () => {
    const conRender = itemIcon('madera');
    setRenderedIcons(false);
    try {
      for (const id of ITEM_IDS) {
        expect(itemIcon(id)).toBe(paintedItemIcon(id));
        expect(itemIconUrl(id)).toBeNull();
      }
    } finally {
      setRenderedIcons(true);
    }
    expect(itemIcon('madera')).toBe(conRender);
    expect(conRender).toContain('<image');
  });

  it('glifos: todos bien formados y cubren módulos, eventos y climas', () => {
    for (const name of GLYPH_NAMES) {
      const svg = glyph(name);
      expect(wellFormed(svg), `glifo mal formado: ${name}`).toBe(true);
      expect(svg).toContain('viewBox="0 0 24 24"');
    }
    for (const m of MODULE_LIST) expect(hasGlyph(MODULE_GLYPH[m.id] ?? ''), `módulo sin glifo: ${m.id}`).toBe(true);
    for (const t of EVENT_TYPES) expect(hasGlyph(EVENT_GLYPH[t] ?? ''), `evento sin glifo: ${t}`).toBe(true);
    for (const w of WEATHER_KINDS) expect(hasGlyph(WEATHER_GLYPH[w] ?? ''), `clima sin glifo: ${w}`).toBe(true);
    // Glifos usados directamente por el HUD y los paneles.
    for (const g of ['hunger', 'thirst', 'energy', 'health', 'warmth', 'moon', 'sun', 'compass', 'anchor', 'helm', 'bag', 'book', 'ship', 'hammer', 'pot', 'hand', 'skull']) {
      expect(hasGlyph(g), g).toBe(true);
    }
  });

  it('shade aclara y oscurece sin salirse de rango', () => {
    expect(shade('#808080', 0.5)).toBe('#404040');
    expect(shade('#808080', 2)).toBe('#ffffff');
    expect(shade('#000000', 1.5)).toBe('#808080');
  });
});

/* ------------------------------------------------------------------ */
/* Formato                                                             */
/* ------------------------------------------------------------------ */

describe('formato de textos', () => {
  it('reloj, duraciones y tiempo relativo', () => {
    expect(dayClock(7 * 60)).toBe('Día 1 · 07:00');
    expect(dayClock(1440 * 2 + 13 * 60 + 5)).toBe('Día 3 · 13:05');
    expect(duration(45)).toBe('45 min');
    expect(duration(90)).toBe('1 h 30 min');
    expect(duration(120)).toBe('2 h');
    expect(duration(-5)).toBe('0 min');
    expect(duration(Number.POSITIVE_INFINITY)).toBe('—');
    expect(agoText(100, 100.5)).toBe('ahora');
    expect(agoText(100, 130)).toBe('hace 30 min');
    expect(agoText(0, 1440 + 60 * 9)).toBe('ayer 00:00');
  });

  it('números en español', () => {
    expect(num(2)).toBe('2');
    expect(num(2.46)).toBe('2,5');
    expect(num(Number.NaN)).toBe('—');
    expect(signed(3)).toBe('+3');
    expect(signed(-2.25, 1)).toBe('−2,3');
    expect(signed(0)).toBe('0');
    expect(stacksText({ madera: 3, cuerda: 1 })).toBe('3× Madera, 1× Cuerda');
  });

  it('referencias de inventario ida y vuelta', () => {
    for (const ref of [{ kind: 'player' as const }, { kind: 'crate' as const, id: 12 }, { kind: 'module' as const, id: 4, slot: 'fuel' as const }, { kind: 'module' as const, id: 9, slot: 'inventory' as const }]) {
      expect(parseRef(refKey(ref))).toEqual(ref);
    }
    expect(parseRef('module:3:otra')).toBeNull();
    expect(parseRef(null)).toBeNull();
  });

  it('las teclas se resaltan en los consejos sin confundir preposiciones', () => {
    const keys = (t: string): string[] =>
      richKeys(t)
        .filter((x): x is VNode => typeof x === 'object' && x !== null && !Array.isArray(x))
        .map((x) => String(x.children[0]));
    expect(keys('WASD para moverte, Mayús para correr, Espacio para saltar.')).toEqual(['WASD', 'Mayús', 'Espacio']);
    expect(keys('Selecciona el gancho (1) y haz clic.')).toEqual(['1', 'Clic']);
    // Las acciones del ratón también se muestran como teclas (el consejo enseña el gesto, no un menú).
    expect(keys('Elige la comida en la barra rápida y pulsa F o clic derecho.')).toEqual(['F', 'Clic der.']);
    expect(keys('F1 oculta los consejos; Ctrl+clic coge una.')).toEqual(['F1', 'Ctrl', 'Clic']);
    expect(keys('Un clicado no es un clic')).toEqual(['Clic']);
    expect(keys('Pulsa B para el modo construcción')).toEqual(['B']);
    expect(keys('Guarda lo que no necesites (E sobre las estanterías).')).toEqual(['E']);
    expect(keys('A cielo abierto crecen mejor. Y de noche, menos.')).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Datos derivados                                                     */
/* ------------------------------------------------------------------ */

describe('datos para los paneles', () => {
  it('despensa: cuenta la comida de almacenes, despensa e inventario', () => {
    const sim = newSim();
    const f = foodSummary(sim);
    const ids = Object.fromEntries(f.items.map((i) => [i.id, i.qty]));
    // Partida nueva: 4 latas en el almacén + 2 en el inventario; 2 pescados y 2 hortalizas en la cocina.
    expect(ids['conserva']).toBe(6);
    expect(ids['pescado_crudo']).toBe(2);
    expect(ids['hortaliza']).toBe(2);
    expect(f.crew).toBe(3);
    expect(f.hungerPoints).toBe(6 * 35 + 2 * 12 + 2 * 12);
    expect(f.days).toBeGreaterThan(0);
    expect(f.days).toBeLessThan(5);
  });

  it('camas: totales, ocupadas y habitantes sin cama', () => {
    const sim = newSim();
    const b = bedSummary(sim);
    expect(b.total).toBe(5);
    expect(b.assigned).toBe(3);
    expect(b.homeless).toEqual([]);
    sim.state.npcs[0]!.bed = null;
    expect(bedSummary(sim).homeless).toEqual([sim.state.npcs[0]!.name]);
  });

  it('módulos con problemas, de más a menos grave', () => {
    const sim = newSim();
    expect(moduleIssues(sim)).toEqual([]);
    const dep = sim.state.ship.modules.find((m) => m.type === 'deposito')!;
    const coc = sim.state.ship.modules.find((m) => m.type === 'cocina')!;
    dep.leak = true;
    coc.fire = 40;
    const issues = moduleIssues(sim);
    expect(issues[0]!.kind).toBe('fire');
    expect(issues[0]!.severity).toBe('danger');
    expect(issues.some((i) => i.kind === 'leak' && i.module === dep)).toBe(true);
  });

  it('recetas: bloqueadas con el plano que falta, ingredientes tengo/necesito', () => {
    const sim = newSim();
    const taller = recipeRows(sim, 'taller');
    expect(taller.length).toBe(RECIPE_LIST.filter((r) => r.station === 'taller').length);
    expect(taller.every((r) => r.locked && /^Necesitas el Plano: /.test(r.reason ?? ''))).toBe(true);
    expect(taller.find((r) => r.recipe.id === 'pieza_mecanica')!.reason).toContain('Taller mecánico');
    expect(taller.find((r) => r.recipe.id === 'celula_solar')!.reason).toContain('Paneles solares');
    const banco = recipeRows(sim, 'banco');
    const cana = banco.find((r) => r.recipe.id === 'cana')!;
    // 24 madera en el almacén y 6 cuerdas: la caña se puede pagar con los almacenes.
    expect(cana.affordable).toBe(true);
    const rows = ingredientRows(sim, { madera: 2, cuerda: 2 });
    expect(rows.find((r) => r.id === 'madera')).toMatchObject({ need: 2, carried: 0, have: 24 });
    addItem(sim.state.player.inventory, 'madera', 3);
    expect(ingredientRows(sim, { madera: 2 })[0]).toMatchObject({ carried: 3, have: 27 });
  });

  it('efectos y verbo de uso de los objetos', () => {
    const fx = itemEffects(ITEMS['pescado_crudo']!);
    expect(fx.find((e) => e.label === 'Hambre')).toMatchObject({ value: '+12', tone: 'good' });
    expect(fx.find((e) => e.label === 'Riesgo de enfermar')).toMatchObject({ value: '30 %', tone: 'bad' });
    const salt = itemEffects(ITEMS['cubo_agua']!);
    expect(salt.find((e) => e.label === 'Sed')).toMatchObject({ value: '−8', tone: 'bad' });
    expect(itemEffects(ITEMS['plano_taller']!, ['taller'])[0]!.label).toBe('Plano ya aprendido');
    expect(useVerb(ITEMS['agua_potable']!, 10)).toBe('Beber');
    expect(useVerb(ITEMS['abrigo']!, 10)).toBe('Ponérselo');
    expect(useVerb(ITEMS['gancho']!, 2)).toBe('Empuñar');
    // Desde la mochila también: el inventario la pasa a la barra rápida y la selecciona.
    expect(useVerb(ITEMS['gancho']!, 12)).toBe('Empuñar');
    expect(useVerb(ITEMS['madera']!, 0)).toBeNull();
  });

  it('eventos ordenados por urgencia', () => {
    const ev = (id: number, type: string): ActiveEvent => ({ id, type, title: type, description: '', startedAt: id, endsAt: null, stage: 0, objectives: [], choices: [], data: {} });
    const sorted = sortedEvents([ev(1, 'mercante'), ev(2, 'incendio'), ev(3, 'naufragio'), ev(4, 'tormenta')]);
    expect(sorted.map((e) => e.type)).toEqual(['incendio', 'tormenta', 'naufragio', 'mercante']);
  });

  it('guardados: del más reciente al más antiguo; Continuar salta los dañados y los de muerte', () => {
    const s = (slot: string, savedAt: number, extra: Partial<SaveSlotInfo> = {}): SaveSlotInfo => ({ slot, day: 1, time: 0, savedAt, region: 'X', label: slot, ...extra });
    const list = [s('a', 10), s('b', 30, { corrupt: true }), s('c', 20, { alive: false }), s('d', 5)];
    expect(sortedSaves(list).map((x) => x.slot)).toEqual(['b', 'c', 'a', 'd']);
    expect(latestPlayableSave(list)?.slot).toBe('a');
    expect(latestPlayableSave([])).toBeNull();
  });

  it('ordenar la mochila junta pilas, ordena por tipo y no pierde nada', () => {
    const inv = createInventory(12);
    inv.slots[0] = { id: 'gancho', qty: 1 }; // fuera del rango: no se toca
    inv.slots[3] = { id: 'madera', qty: 20 };
    inv.slots[5] = { id: 'conserva', qty: 2 };
    inv.slots[7] = { id: 'madera', qty: 15 };
    inv.slots[8] = { id: 'martillo', qty: 1 };
    inv.slots[10] = { id: 'conserva', qty: 3 };
    const before = { madera: countItem(inv, 'madera'), conserva: countItem(inv, 'conserva') };
    const moves = sortInventory(inv, 2, 12, (a, b) => moveStack(inv, a, inv, b));
    expect(moves).toBeGreaterThan(0);
    expect(inv.slots[0]).toEqual({ id: 'gancho', qty: 1 });
    expect(inv.slots.slice(2, 5).map((s) => s?.id)).toEqual(['martillo', 'conserva', 'madera']);
    expect(inv.slots[3]!.qty).toBe(5); // las dos latas juntas
    expect(inv.slots[4]!.qty).toBe(35); // la madera junta (límite 50)
    expect(inv.slots.slice(5).every((s) => !s)).toBe(true);
    expect({ madera: countItem(inv, 'madera'), conserva: countItem(inv, 'conserva') }).toEqual(before);
    // Ya ordenado: no hace nada.
    expect(sortInventory(inv, 2, 12, (a, b) => moveStack(inv, a, inv, b))).toBe(0);
  });

  it('la carta náutica sitúa todas las regiones dentro del dibujo', () => {
    for (const r of REGION_LIST) {
      const p = CHART_POS[r.id];
      expect(p, r.id).toBeDefined();
      expect(p!.x).toBeGreaterThan(30);
      expect(p!.x).toBeLessThan(330);
      expect(p!.y).toBeGreaterThan(20);
      expect(p!.y).toBeLessThan(190);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Paneles: mover pilas, combustible, guardar, empuñar y avisos        */
/* ------------------------------------------------------------------ */

/** Entorno de interfaz mínimo (sin DOM) sobre una simulación real: registra los avisos. */
function fakeEnv(sim: Simulation): { env: UiEnv; toasts: { text: string; kind: string }[] } {
  const toasts: { text: string; kind: string }[] = [];
  const env = {
    ctx: { sim, bus: sim.bus, settings: { tutorial: true } },
    tip: { hide: () => {}, show: () => {} },
    drag: { begin: () => {}, swallowClick: false, active: false },
    ps: {},
    hover: null,
    toast: (text: string, kind = 'info') => toasts.push({ text, kind }),
    act: (res: { ok: boolean; msg?: string } | null | undefined, okKind = 'good') => {
      if (res?.msg) toasts.push({ text: res.msg, kind: res.ok ? okKind : 'warn' });
      return !!res?.ok;
    },
    open: () => {},
    close: () => {},
    refresh: () => {},
  };
  return { env: env as unknown as UiEnv, toasts };
}

function mod(sim: Simulation, type: string) {
  return sim.state.ship.modules.find((m) => m.type === type)!;
}

const PLAYER: InvRef = { kind: 'player' };

describe('paneles: pilas, combustible, guardar y avisos', () => {
  it('esquema de clics: clic = pila, clic derecho = la mitad, Ctrl = una, Mayús = todo lo de ese tipo', () => {
    expect(clickMode({})).toBe('stack');
    expect(clickMode({ ctrlKey: true })).toBe('one');
    expect(clickMode({ metaKey: true })).toBe('one');
    expect(clickMode({ shiftKey: true, ctrlKey: true })).toBe('all');
    expect(modeQty('stack', 24)).toBeUndefined();
    expect(modeQty('half', 24)).toBe(12);
    expect(modeQty('half', 5)).toBe(3);
    expect(modeQty('one', 24)).toBe(1);
    // De una sola unidad, la mitad o una es la pila entera.
    expect(modeQty('half', 1)).toBeUndefined();
    expect(modeQty('one', 1)).toBeUndefined();
  });

  it('[18] coger del almacén la mitad o una unidad no se lleva la pila entera', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const alm = mod(sim, 'almacen');
    const ref: InvRef = { kind: 'module', id: alm.id, slot: 'inventory' };
    const i = alm.inventory!.slots.findIndex((x) => x?.id === 'madera');
    expect(alm.inventory!.slots[i]!.qty).toBe(24);
    quickMove(env, ref, i, PLAYER, 'half');
    expect(countItem(sim.state.player.inventory, 'madera')).toBe(12);
    expect(countItem(alm.inventory!, 'madera')).toBe(12);
    quickMove(env, ref, i, PLAYER, 'one');
    expect(countItem(sim.state.player.inventory, 'madera')).toBe(13);
    expect(countItem(alm.inventory!, 'madera')).toBe(11);
    // Los materiales van a la mochila, no a la barra rápida.
    const pinv = sim.state.player.inventory;
    expect(pinv.slots.slice(0, HOTBAR_SLOTS).some((x) => x?.id === 'madera')).toBe(false);
    // Y de vuelta: guardar una unidad desde tu inventario.
    const j = pinv.slots.findIndex((x) => x?.id === 'madera');
    quickMove(env, PLAYER, j, ref, 'one');
    expect(countItem(pinv, 'madera')).toBe(12);
    expect(countItem(alm.inventory!, 'madera')).toBe(12);
    // Clic normal: la pila entera.
    quickMove(env, PLAYER, j, ref, 'stack');
    expect(countItem(pinv, 'madera')).toBe(0);
    expect(countItem(alm.inventory!, 'madera')).toBe(24);
  });

  it('[18] «Echar madera» echa 1 (40 min); Mayús o ×5 echa 5; nunca la pila entera', () => {
    const sim = newSim();
    const { env, toasts } = fakeEnv(sim);
    const coc = mod(sim, 'cocina');
    const pinv = sim.state.player.inventory;
    addItem(pinv, 'madera', 22);
    const fuel0 = countItem(coc.fuelInv!, 'madera');
    expect(addFuel(env, coc, 'madera', 1)).toBe(1);
    expect(countItem(coc.fuelInv!, 'madera')).toBe(fuel0 + 1);
    expect(countItem(pinv, 'madera')).toBe(21);
    expect(toasts.at(-1)!.text).toBe('Echas 1× Madera al fogón');
    expect(addFuel(env, coc, 'madera', FUEL_BATCH)).toBe(5);
    expect(countItem(coc.fuelInv!, 'madera')).toBe(fuel0 + 6);
    expect(countItem(pinv, 'madera')).toBe(16);
    // Con varias pilas pequeñas, toma de varias sin pasarse.
    sim.state.player.inventory.slots.fill(null);
    pinv.slots[10] = { id: 'madera', qty: 2 };
    pinv.slots[12] = { id: 'madera', qty: 2 };
    expect(addFuel(env, coc, 'madera', 3)).toBe(3);
    expect(countItem(pinv, 'madera')).toBe(1);
    // Sin madera encima: aviso, nada se mueve.
    expect(addFuel(env, coc, 'combustible', 1)).toBe(0);
    expect(toasts.at(-1)!.kind).toBe('warn');
  });

  it('[17] «Guardar todo» guarda la mochila; con la barra, todo menos las herramientas', () => {
    const sim = newSim();
    const { env, toasts } = fakeEnv(sim);
    const alm = mod(sim, 'almacen');
    const ref: InvRef = { kind: 'module', id: alm.id, slot: 'inventory' };
    const pinv = sim.state.player.inventory;
    // La partida nueva lleva la hoja 1 del cuaderno en la mochila: este caso es el de la mochila vacía.
    expect(pinv.slots[8]?.id).toBe('pagina_1');
    pinv.slots[8] = null;
    // Lo de la QA: materiales en la barra rápida y la mochila vacía.
    pinv.slots[5] = { id: 'madera', qty: 4 };
    pinv.slots[6] = { id: 'tela', qty: 2 };
    pinv.slots[7] = { id: 'tornillos', qty: 2 };
    storeAll(env, ref);
    // Sin atajos de escritorio (Mayús+clic): el botón «Guardar también la barra».
    expect(toasts.at(-1)!.text).toMatch(/usa «Guardar también la barra»/);
    expect(toasts.at(-1)!.text).not.toMatch(/Mayús/);
    expect(countItem(pinv, 'madera')).toBe(4);
    storeAll(env, ref, true);
    expect(pinv.slots.slice(0, HOTBAR_SLOTS).map((x) => x?.id ?? null)).toEqual(['gancho', 'martillo', 'cubo', null, null, null, null, null]);
    expect(countItem(alm.inventory!, 'tela')).toBe(6);
    expect(countItem(alm.inventory!, 'conserva')).toBe(6);
    // La mochila también se guarda.
    pinv.slots[15] = { id: 'chatarra', qty: 3 };
    storeAll(env, ref);
    expect(pinv.slots[15]).toBeNull();
    expect(toasts.at(-1)!.text).toBe('Guardas todo lo de la mochila');
  });

  it('[17] una herramienta de la bandeja va a la barra rápida aunque esté llena de materiales', () => {
    const sim = newSim();
    const { env, toasts } = fakeEnv(sim);
    const banco = mod(sim, 'banco_trabajo');
    const tray: InvRef = { kind: 'module', id: banco.id, slot: 'inventory' };
    const pinv = sim.state.player.inventory;
    pinv.slots[5] = { id: 'madera', qty: 4 };
    pinv.slots[6] = { id: 'tela', qty: 2 };
    pinv.slots[7] = { id: 'tornillos', qty: 2 };
    banco.inventory!.slots[0] = { id: 'cana', qty: 1 };
    expect(playerSlotFor(pinv, 'cana')).toBeGreaterThanOrEqual(HOTBAR_SLOTS);
    quickMove(env, tray, 0, PLAYER, 'stack');
    const k = pinv.slots.findIndex((x) => x?.id === 'cana');
    expect(k).toBeGreaterThanOrEqual(0);
    expect(k).toBeLessThan(HOTBAR_SLOTS);
    // Cede el sitio un material (nunca una herramienta) y no se pierde nada.
    expect(['gancho', 'martillo', 'cubo'].every((id) => pinv.slots.slice(0, HOTBAR_SLOTS).some((x) => x?.id === id))).toBe(true);
    expect(countItem(pinv, 'madera') + countItem(pinv, 'tela') + countItem(pinv, 'tornillos')).toBe(8);
    expect(toasts.at(-1)!.text).toMatch(new RegExp(`^Caña de pescar en la barra rápida \\(tecla ${k + 1}\\)\\. A la mochila: `));
    // Con hueco libre en la barra, va directa al hueco.
    const sim2 = newSim();
    const e2 = fakeEnv(sim2).env;
    const b2 = mod(sim2, 'banco_trabajo');
    b2.inventory!.slots[0] = { id: 'llave_inglesa', qty: 1 };
    quickMove(e2, { kind: 'module', id: b2.id, slot: 'inventory' }, 0, PLAYER, 'stack');
    expect(sim2.state.player.inventory.slots[5]?.id).toBe('llave_inglesa');
  });

  it('la comida de la bandeja de la cocina va a la barra rápida (para comer con F) aunque esté llena de materiales', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const coc = mod(sim, 'cocina');
    const tray: InvRef = { kind: 'module', id: coc.id, slot: 'inventory' };
    const pinv = sim.state.player.inventory;
    pinv.slots[3] = { id: 'conserva', qty: 1 };
    pinv.slots[4] = { id: 'agua_potable', qty: 1 };
    pinv.slots[5] = { id: 'madera', qty: 4 };
    pinv.slots[6] = { id: 'tela', qty: 2 };
    pinv.slots[7] = { id: 'tornillos', qty: 2 };
    coc.inventory!.slots[0] = { id: 'pescado_asado', qty: 1 };
    quickMove(env, tray, 0, PLAYER, 'stack');
    const k = pinv.slots.findIndex((x) => x?.id === 'pescado_asado');
    expect(k).toBeGreaterThanOrEqual(0);
    expect(k).toBeLessThan(HOTBAR_SLOTS);
    // Cede un material; la otra comida, la bebida y las herramientas siguen a mano. Nada se pierde.
    for (const id of ['gancho', 'martillo', 'cubo', 'conserva', 'agua_potable']) expect(pinv.slots.slice(0, HOTBAR_SLOTS).some((x) => x?.id === id), id).toBe(true);
    expect(countItem(pinv, 'madera') + countItem(pinv, 'tela') + countItem(pinv, 'tornillos')).toBe(8);
    // Con la barra llena de herramientas y comida, a la mochila (no desplaza nada útil).
    const sim2 = newSim();
    const e2 = fakeEnv(sim2).env;
    const c2 = mod(sim2, 'cocina');
    const p2 = sim2.state.player.inventory;
    for (let i = 3; i < HOTBAR_SLOTS; i++) p2.slots[i] = { id: 'conserva', qty: 1 + i };
    p2.slots[3] = { id: 'agua_potable', qty: 1 };
    c2.inventory!.slots[0] = { id: 'pescado_asado', qty: 1 };
    quickMove(e2, { kind: 'module', id: c2.id, slot: 'inventory' }, 0, PLAYER, 'stack');
    expect(p2.slots.findIndex((x) => x?.id === 'pescado_asado')).toBeGreaterThanOrEqual(HOTBAR_SLOTS);
  });

  it('«Tomar todo» coloca herramientas y comida en la barra y los materiales en la mochila', () => {
    const sim = newSim();
    const { env, toasts } = fakeEnv(sim);
    const alm = mod(sim, 'almacen');
    const ref: InvRef = { kind: 'module', id: alm.id, slot: 'inventory' };
    takeAllFrom(env, ref);
    expect(toasts.at(-1)!.text).toBe('Lo coges todo');
    const pinv = sim.state.player.inventory;
    const hot = pinv.slots.slice(0, HOTBAR_SLOTS).map((x) => x?.id);
    expect(hot).not.toContain('madera');
    expect(hot).not.toContain('chatarra');
    expect(countItem(pinv, 'madera')).toBe(24);
    expect(alm.inventory!.slots.every((x) => !x)).toBe(true);
  });

  it('empuñar una herramienta desde la mochila la lleva a la barra y la selecciona', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const pinv = sim.state.player.inventory;
    for (let i = 5; i < HOTBAR_SLOTS; i++) pinv.slots[i] = { id: 'madera', qty: 1 };
    pinv.slots[9] = { id: 'cana', qty: 1 };
    const to = wieldFromSlot(env, 9);
    expect(to).toBeGreaterThanOrEqual(0);
    expect(to).toBeLessThan(HOTBAR_SLOTS);
    expect(pinv.slots[to]?.id).toBe('cana');
    expect(sim.state.player.hotbar).toBe(to);
    // Lo que había en esa ranura de la barra pasa a la mochila (intercambio).
    expect(pinv.slots[9]?.id).toBe('madera');
  });

  it('avisos: se agrupan por forma, como mucho 2 en pantalla y un peligro no lo tapa una ráfaga', () => {
    expect(toastShape('Bebes agua del depósito (quedan 56 L)')).toBe(toastShape('Bebes agua del depósito (quedan 55 L)'));
    let list: ToastEntry[] = [];
    let id = 1;
    const push = (text: string, kind: ToastEntry['kind'], born = 0): void => {
      list = pushToast(list, { id: id++, text, kind, born, ttl: 5 }, MAX_TOASTS);
    };
    push('Bebes agua del depósito (quedan 56 L)', 'good');
    push('Bebes agua del depósito (quedan 55 L)', 'good', 1);
    expect(list.length).toBe(1);
    expect(list[0]).toMatchObject({ text: 'Bebes agua del depósito (quedan 55 L)', count: 1, born: 1 });
    // Mismo texto: contador. Solo cambian las cifras: texto nuevo y sin contador (no «5× ×2»).
    push('Echas 1× Madera al fogón', 'info', 1);
    push('Echas 1× Madera al fogón', 'info', 1);
    expect(list.at(-1)).toMatchObject({ text: 'Echas 1× Madera al fogón', count: 2 });
    push('Echas 5× Madera al fogón', 'info', 1);
    expect(list.at(-1)).toMatchObject({ text: 'Echas 5× Madera al fogón', count: 1 });
    expect(list.length).toBe(2);
    push('¡Fuego en la cocina!', 'danger', 1);
    for (let i = 0; i < 6; i++) push(`Aviso ${String.fromCharCode(65 + i)}`, 'info', 2);
    expect(list.length).toBe(MAX_TOASTS);
    expect(MAX_TOASTS).toBe(2);
    expect(list.some((t) => t.kind === 'danger')).toBe(true);
    expect(list.at(-1)!.text).toBe('Aviso F');
  });

  it('avisos: titular corto (2–7 palabras) por tabla o por la primera cláusula; el cambio de región no sale', () => {
    const words = (t: string): number => t.split(/\s+/).length;
    expect(toastHeadline('¡Fuego en la cocina! Llena un cubo de agua de mar en la borda y apágalo antes de que se extienda.')!.title).toBe('¡Fuego en la cocina!');
    expect(toastHeadline('Obra terminada: Taller')!.title).toBe('Obra terminada');
    expect(toastHeadline('Algo se ha enganchado en el anzuelo: 1× Chatarra')).toEqual({ title: '+1 Chatarra', glyph: 'fish' });
    expect(toastHeadline('Algo se ha enganchado en el anzuelo: 2× Bolsa de plástico (inventario lleno: está en una caja a tus pies)')!.title).toBe('+2 Bolsa de plástico');
    expect(toastHeadline('Almacén mejorado a Almacén con altillo')!.title).toBe('Mejora terminada');
    expect(toastHeadline('El radar detecta un frente de tormenta y el barómetro empieza a caer: llegará en unas dos horas. Prepara el barco y busca refugio')!.title).toBe('¡Tormenta en camino!');
    expect(toastHeadline('Dejamos atrás las Aguas Templadas. Entramos en el Mar de Niebla. Bancos de bruma.')).toBeNull();
    // Sin regla: primera cláusula, recortada si es larga (el texto entero va al tooltip y al Diario).
    expect(firstClause('Consejos ocultos. F1 los vuelve a mostrar')).toBe('Consejos ocultos');
    expect(firstClause('Guardas todo lo de la mochila (la hoja del cuaderno se queda contigo)')).toBe('Guardas todo lo de la mochila');
    // Largo: se corta en un enlace natural («para», «en»…) o, si no hay, con «…».
    expect(toastHeadline('Necesitas un martillo para ayudar en la obra')!.title).toBe('Necesitas un martillo');
    const long = toastHeadline('Rumbo norte siempre recto bajo cielo gris hacia tierras lejanas nuevas')!.title;
    expect(words(long)).toBeLessThanOrEqual(7);
    expect(long.endsWith('…')).toBe(true);
    for (const t of Object.values(EVENT_HEADLINE)) expect(words(t)).toBeLessThanOrEqual(5);
  });

  it('[21] el banco preselecciona la caña mientras el tutorial la pide (y la cocina, el pescado)', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    expect(stationTutorial(env, mod(sim, 'banco_trabajo'))?.recipe).toBe('cana');
    expect(stationTutorial(env, mod(sim, 'cocina'))?.recipe).toBe('pescado_asado');
    expect(stationTutorial(env, mod(sim, 'almacen'))).toBeNull();
    sim.state.tutorial.done.push('fabricar');
    expect(stationTutorial(env, mod(sim, 'banco_trabajo'))).toBeNull();
    sim.state.tutorial.dismissed = true;
    expect(stationTutorial(env, mod(sim, 'cocina'))).toBeNull();
  });

  it('[22] el panel del depósito avisa del agua que se perdería al desmontarlo', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const dep = mod(sim, 'deposito');
    const u = sim.state.utilities;
    const note = demolishLossNote(env, dep);
    expect(note).not.toBeNull();
    // A la vista, la cifra; la frase completa, al pasar el ratón.
    expect(String(note!.children.at(-1))).toMatch(/^ −\d+ L$/);
    expect(String(note!.props['title'])).toMatch(/^Si lo desmontas ahora, se perderían \d+ L de agua \(la capacidad bajaría a \d+ L\)\.$/);
    // Sin agua de más, no hay aviso.
    u.waterL = 5;
    expect(demolishLossNote(env, dep)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* DOM virtual (con un mini-DOM)                                       */
/* ------------------------------------------------------------------ */

class FNode {
  childNodes: FNode[] = [];
  parentNode: FNode | null = null;
  constructor(readonly nodeType: number) {}
  get firstChild(): FNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): FNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get isConnected(): boolean {
    return true;
  }
  appendChild(n: FNode): FNode {
    return this.insertBefore(n, null);
  }
  insertBefore(n: FNode, ref: FNode | null): FNode {
    if (n.parentNode) n.parentNode.removeChild(n);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n);
    else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  removeChild(n: FNode): FNode {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    return n;
  }
}

class FText extends FNode {
  constructor(public nodeValue: string) {
    super(3);
  }
}

class FElement extends FNode {
  attrs = new Map<string, string>();
  className = '';
  html = '';
  styleProps = new Map<string, string>();
  style = {
    setProperty: (k: string, v: string) => this.styleProps.set(k, v),
    removeProperty: (k: string) => this.styleProps.delete(k),
  };
  [key: string]: unknown;
  constructor(
    readonly localName: string,
    readonly namespaceURI: string | null = null,
  ) {
    super(1);
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  set innerHTML(v: string) {
    this.html = v;
    this.childNodes = [];
  }
  get innerHTML(): string {
    return this.html;
  }
  get textContent(): string {
    return this.childNodes.map((c) => (c instanceof FText ? c.nodeValue : (c as FElement).textContent)).join('');
  }
}

describe('DOM virtual', () => {
  const g = globalThis as unknown as { document?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = g.document;
    g.document = {
      createElement: (t: string) => new FElement(t),
      createElementNS: (ns: string, t: string) => new FElement(t, ns),
      createTextNode: (t: string) => new FText(t),
    };
  });
  afterEach(() => {
    g.document = saved;
  });

  it('crea, actualiza texto y atributos y quita lo que sobra', () => {
    const root = new FElement('div');
    patch(root as unknown as Element, h('ul', { class: 'a', title: 'x' }, h('li', null, 'uno'), h('li', null, 'dos')));
    const ul = root.childNodes[0] as FElement;
    expect(ul.className).toBe('a');
    expect(ul.getAttribute('title')).toBe('x');
    expect(ul.textContent).toBe('unodos');
    const li0 = ul.childNodes[0];
    patch(root as unknown as Element, h('ul', { class: 'b' }, h('li', null, 'UNO')));
    expect(root.childNodes[0]).toBe(ul); // mismo elemento
    expect(ul.className).toBe('b');
    expect(ul.getAttribute('title')).toBeNull();
    expect(ul.childNodes.length).toBe(1);
    expect(ul.childNodes[0]).toBe(li0);
    expect(ul.textContent).toBe('UNO');
  });

  it('las claves conservan la identidad al reordenar', () => {
    const root = new FElement('div');
    patch(root as unknown as Element, ['a', 'b', 'c'].map((k) => h('i', { key: k }, k)));
    const [a, b, c] = root.childNodes;
    patch(root as unknown as Element, ['c', 'a', 'b'].map((k) => h('i', { key: k }, k)));
    expect(root.childNodes).toEqual([c, a, b]);
    patch(root as unknown as Element, ['b', 'd'].map((k) => h('i', { key: k }, k)));
    expect(root.childNodes[0]).toBe(b);
    expect((root.childNodes[1] as FElement).textContent).toBe('d');
    expect(root.childNodes.length).toBe(2);
  });

  it('cambia de etiqueta, aplica html, estilos, manejadores y SVG', () => {
    const root = new FElement('div');
    const clicks: string[] = [];
    patch(root as unknown as Element, h('span', { html: '<b>x</b>', style: { width: '10%' }, onclick: () => clicks.push('a') }));
    const span = root.childNodes[0] as FElement;
    expect(span.innerHTML).toBe('<b>x</b>');
    expect(span.styleProps.get('width')).toBe('10%');
    (span['onclick'] as () => void)();
    patch(root as unknown as Element, h('span', { html: '<b>x</b>', style: { opacity: '0.5' }, onclick: () => clicks.push('b') }));
    expect(root.childNodes[0]).toBe(span);
    expect(span.styleProps.has('width')).toBe(false);
    expect(span.styleProps.get('opacity')).toBe('0.5');
    (span['onclick'] as () => void)();
    expect(clicks).toEqual(['a', 'b']);
    patch(root as unknown as Element, h('svg', { viewBox: '0 0 10 10' }, h('circle', { r: 2 })));
    const svg = root.childNodes[0] as FElement;
    expect(svg.localName).toBe('svg');
    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect((svg.childNodes[0] as FElement).namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect((svg.childNodes[0] as FElement).getAttribute('r')).toBe('2');
  });

  it('ignora nulos y aplana listas anidadas', () => {
    const root = new FElement('div');
    patch(root as unknown as Element, h('p', null, 'a', null, false, ['b', ['c', 3]], undefined));
    expect((root.childNodes[0] as FElement).textContent).toBe('abc3');
  });
});


/* ------------------------------------------------------------------ */
/* Ronda de contenido 2 (c2-ui)                                        */
/* ------------------------------------------------------------------ */

/** Texto plano de un árbol de nodos virtuales (o de un PanelView entero). */
function vtext(v: unknown): string {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(vtext).join('');
  const n = v as { tag?: string; children?: unknown[]; title?: unknown; body?: unknown };
  if (n.tag !== undefined) return vtext(n.children ?? []);
  // PanelView
  const pv = v as Record<string, unknown>;
  return ['title', 'subtitle', 'head', 'tabs', 'body', 'foot'].map((k) => vtext(pv[k])).join(' | ');
}

/** Como `vtext`, pero también con los textos de ayuda al pasar el ratón (`title`). */
function vtips(v: unknown): string {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(vtips).join('');
  const n = v as { tag?: string; children?: unknown[]; props?: { title?: unknown } };
  if (n.tag !== undefined) return (typeof n.props?.title === 'string' ? `[${n.props.title}]` : '') + vtips(n.children ?? []);
  const pv = v as Record<string, unknown>;
  return ['title', 'subtitle', 'head', 'tabs', 'body', 'foot'].map((k) => vtips(pv[k])).join(' | ');
}

/** Busca nodos por clase en un árbol virtual. */
function findByClass(v: unknown, cls: string, out: VNode[] = []): VNode[] {
  if (!v || typeof v !== 'object') return out;
  if (Array.isArray(v)) {
    for (const c of v) findByClass(c, cls, out);
    return out;
  }
  const n = v as VNode;
  if (n.tag !== undefined) {
    if (String(n.props?.['class'] ?? '').split(/\s+/).includes(cls)) out.push(n);
    for (const c of n.children) findByClass(c, cls, out);
    return out;
  }
  for (const k of ['head', 'tabs', 'body', 'foot']) findByClass((v as Record<string, unknown>)[k], cls, out);
  return out;
}

const C2_UNLOCKS = ['taller', 'energia', 'agua', 'enfermeria', 'solar', 'invernadero', 'motor', 'acuicultura', 'grua', 'radar', 'casco'];

/** Coloca un módulo terminado en el primer hueco válido del nivel dado. */
function placeModule(sim: Simulation, type: string, level: number): ModuleInstance {
  const ship = sim.state.ship;
  for (let x = ship.length - 1; x >= 0; x--) {
    for (let z = 0; z < ship.width; z++) {
      for (const rot of [0, 1, 2, 3] as const) {
        if (!checkPlacement(ship, C2_UNLOCKS, type, level, x, z, rot).ok) continue;
        const m = instantiateModule(sim.nextId(), type, level, x, z, rot, 'active');
        ship.modules.push(m);
        sim.shipChanged();
        return m;
      }
    }
  }
  throw new Error(`no cabe ${type} en el nivel ${level}`);
}

describe('c2-ui: objetos, glifos y datos nuevos', () => {
  it('iconos propios para el pescado ahumado, los planos nuevos y las siete hojas (con su número)', () => {
    for (const id of ['pescado_ahumado', 'plano_acuicultura', 'plano_grua', 'plano_radar']) expect(hasItemIcon(id), id).toBe(true);
    const pages = [1, 2, 3, 4, 5, 6, 7].map((n) => itemIcon(`pagina_${n}`));
    expect(new Set(pages).size).toBe(7);
    pages.forEach((svg) => expect(wellFormed(svg)).toBe(true));
    // El dibujo de respaldo lleva el número (el render lo lleva en relieve, en tinta).
    [1, 2, 3, 4, 5, 6, 7].forEach((n) => expect(paintedItemIcon(`pagina_${n}`)).toContain(`>${n}</text>`));
    // El pescado ahumado no es el crudo ni el asado.
    expect(itemIcon('pescado_ahumado')).not.toBe(itemIcon('pescado_crudo'));
    expect(itemIcon('pescado_ahumado')).not.toBe(itemIcon('pescado_asado'));
  });

  it('glifos de los módulos nuevos, de la llegada y de las herramientas de mejora y del cuaderno', () => {
    expect(MODULE_GLYPH['sala_comun']).toBe('sofa');
    expect(MODULE_GLYPH['grua']).toBe('crane');
    expect(MODULE_GLYPH['radar']).toBe('radar');
    expect(EVENT_GLYPH['llegada']).toBe('anchor');
    for (const g of ['sofa', 'smoke', 'crane', 'radar', 'radio', 'upgrade', 'chevrons', 'page', 'quill', 'heart', 'flag', 'lighthouse']) {
      expect(hasGlyph(g), g).toBe(true);
      expect(wellFormed(glyph(g)), g).toBe(true);
    }
    for (const k of ['naufragio', 'isla', 'balsa', 'mercante', 'estructura']) expect(hasGlyph(SIGHTING_GLYPH[k] ?? ''), k).toBe(true);
  });

  it('las hojas del cuaderno se leen, tienen categoría propia y se ordenan junto a los planos', () => {
    const page = ITEMS['pagina_3']!;
    expect(useVerb(page, 10)).toBe('Leer');
    expect(CATEGORY_NAMES['documento']).toBe('Hoja del cuaderno');
    expect(itemEffects(page).some((e) => /Cuaderno del Diario/.test(e.label))).toBe(true);
    // La U de la herramienta Mejorar se resalta como tecla en los consejos.
    const rk = richKeys('Pulsa U para mejorar');
    expect(rk.some((x) => typeof x === 'object' && x !== null && (x as VNode).props?.['class'] === 'kbd' && (x as VNode).children[0] === 'U')).toBe(true);
    const inv = createInventory(6);
    inv.slots[0] = { id: 'madera', qty: 3 };
    inv.slots[1] = { id: 'pagina_2', qty: 1 };
    inv.slots[2] = { id: 'plano_grua', qty: 1 };
    inv.slots[3] = { id: 'pescado_ahumado', qty: 2 };
    sortInventory(inv, 0, 6, (a, b) => moveStack(inv, a, inv, b));
    expect(inv.slots.slice(0, 4).map((x) => x?.id)).toEqual(['pescado_ahumado', 'plano_grua', 'pagina_2', 'madera']);
  });

  it('«Guardar todo» deja contigo las hojas sin leer y lo explica', () => {
    const sim = newSim();
    const { env, toasts } = fakeEnv(sim);
    const alm = mod(sim, 'almacen');
    const ref: InvRef = { kind: 'module', id: alm.id, slot: 'inventory' };
    const pinv = sim.state.player.inventory;
    pinv.slots[12] = { id: 'chatarra', qty: 3 };
    storeAll(env, ref);
    expect(pinv.slots[8]?.id).toBe('pagina_1');
    expect(pinv.slots[12]).toBeNull();
    expect(toasts.at(-1)!.text).toBe('Guardas todo lo de la mochila (la hoja del cuaderno se queda contigo: léela con clic derecho)');
    // Solo la hoja en la mochila (y comida en la barra): no hay nada más que guardar.
    storeAll(env, ref);
    expect(toasts.at(-1)!.text).toMatch(/^En la mochila solo llevas hojas del cuaderno, que se quedan contigo\. Para guardar también la barra rápida/);
    // Con la barra, la hoja sigue sin guardarse.
    storeAll(env, ref, true);
    expect(pinv.slots[8]?.id).toBe('pagina_1');
    expect(countItem(alm.inventory!, 'pagina_1')).toBe(0);
  });

  it('la carta sitúa Puerto Esperanza más allá del faro y solo la muestra con el rumbo revelado', () => {
    expect(CHART_POS['esperanza']!.x).toBeGreaterThan(CHART_POS['faro']!.x);
    const sim = newSim();
    expect(finalRegionOnChart(sim)).toBe(false);
    let helm = vtext(renderHelm(fakeEnv(sim).env));
    expect(helm).not.toContain('Puerto Esperanza');
    expect(helm).not.toContain(CAPTAIN_COURSE_LABEL);
    sim.state.story!.pages = [1, 2, 3, 4, 5];
    sim.state.story!.revealed = true;
    expect(finalRegionOnChart(sim)).toBe(true);
    const view = renderHelm(fakeEnv(sim).env);
    helm = vtext(view);
    expect(helm).toContain('Puerto Esperanza');
    expect(helm).toContain(CAPTAIN_COURSE_LABEL);
    expect(findByClass(view, 'captain-badge').length).toBe(1);
    // El rumbo dorado de la región actual a Puerto Esperanza, en la carta.
    expect(findByClass(view, 'captain').some((n) => n.tag === 'path')).toBe(true);
  });

  it('carta: el peligro es un sello de 1 a 3 olas y los pececitos solo salen cuando ayudan', () => {
    expect([1, 2, 3, 4, 5].map(dangerLevel)).toEqual([1, 2, 2, 3, 3]);
    expect(Object.values(DANGER_WORD)).toEqual(['Tranquilo', 'Movido', 'Peligroso']);
    const sim = newSim();
    let view = renderHelm(fakeEnv(sim).env);
    // Sin calaveras ni círculos: un sello de olas con su nivel.
    expect(findByClass(view, 'ch-skulls').length).toBe(0);
    const marks = findByClass(view, 'ch-danger');
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((m) => /lv[123]/.test(String(m.props['class'])))).toBe(true);
    // Al principio (menos de FISH_HINT_MIN especies) la carta no lleva números de peces.
    expect(findByClass(view, 'ch-fish').length).toBe(0);
    // Con varias especies, solo las regiones con especies que faltan y aquí no pican; nunca la actual.
    sim.state.collection = { fish: {}, seq: 0 };
    for (const id of ['sardina', 'caballa', 'dorada', 'calamar', 'pez_volador', 'pez_globo'].slice(0, FISH_HINT_MIN + 1)) sim.state.collection.fish[id] = { n: 1, best: 20, first: 0 };
    view = renderHelm(fakeEnv(sim).env);
    const fish = findByClass(view, 'ch-fish');
    expect(fish.length).toBeGreaterThan(0);
    expect(vtext(fish[0])).toMatch(/te faltan? y aquí no/);
  });

  it('lengüetas del diario: aro de progreso sin fracción, y nada a cero', () => {
    expect(progressRing(0, 20, 'x')).toBeNull();
    const r = progressRing(5, 20, 'Especies pescadas: 5 de 20')!;
    expect(r.props['title']).toBe('Especies pescadas: 5 de 20');
    expect(vtext(r)).not.toMatch(/\d+\/\d+/);
    expect(String(progressRing(20, 20, 'x')!.props['class'])).toContain('full');
  });

  it('efectos de una mejora en pocas palabras y subtítulo según el nivel', () => {
    expect(upgradeEffectsText('almacen', { storageSlots: 32 })).toBe('32 huecos');
    expect(upgradeEffectsText('generador', { powerGen: 8, fuelEfficiency: 1.3 })).toBe('8 kW, combustible ×1,3');
    expect(upgradeEffectsText('huerto', { waterUseMult: 0.6, growthMult: 1.2 })).toBe('crecimiento ×1,2, agua ×0,6');
    expect(upgradeEffectsText('grua', { workSpeed: 1.6 }, 2)).toMatch(/^velocidad ×1,6, alcance \d+ m$/);
    expect(moduleSubtitle({ type: 'almacen', tier: 1 })).toBe(MODULE_LIST.find((m) => m.id === 'almacen')!.desc);
    expect(moduleSubtitle({ type: 'almacen', tier: 2 })).toMatch(/^Un altillo y más baldas/);
  });

  it('mensajes de radio del diario, del más reciente al más antiguo', () => {
    const log = [
      { at: 10, text: 'Radio: el «Marea» saluda.', kind: 'info' as const },
      { at: 20, text: 'Cosechas hortalizas', kind: 'good' as const },
      { at: 30, text: 'Radio: se espera mar de fondo.', kind: 'info' as const },
    ];
    expect(radioMessages(log, 5)).toEqual([
      { at: 30, text: 'Se espera mar de fondo.' },
      { at: 10, text: 'El «Marea» saluda.' },
    ]);
    expect(radioMessages(log, 1).length).toBe(1);
  });
});

describe('c2-ui: paneles de estación por nivel y módulos nuevos', () => {
  it('el pie dice «Nivel N/M» y la mejora siguiente; con la mejora en obras, su progreso', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const alm = mod(sim, 'almacen');
    let t = vtext(renderStation(env, alm.id));
    // A la vista, solo la chapita; qué da la mejora y dónde se hace, al pasar el ratón.
    expect(t).toContain('Nv 1/3 ↑');
    expect(vtips(renderStation(env, alm.id))).toContain('Mejora: Almacén con altillo (32 huecos). En el modo construcción (B), herramienta Mejorar (U).');
    // Mejora en obras: se paga y el panel enseña el progreso (el módulo sigue en uso).
    // Lo que cueste la mejora (el equilibrio puede cambiar las cantidades).
    for (const [id, qty] of Object.entries(sim.checkUpgrade(alm.id).cost)) addItem(sim.state.player.inventory, id, qty);
    expect(sim.startUpgrade(alm.id).ok).toBe(true);
    alm.upgrade!.progress = 0.4;
    t = vtext(renderStation(env, alm.id));
    expect(t).toContain('Almacén con altillo');
    expect(t).toContain('40 %');
    expect(vtips(renderStation(env, alm.id))).not.toContain('Mejora: Almacén con altillo');
    expect(moduleIssues(sim).some((i) => i.module === alm && /Mejorando a nivel 2 · 40 %/.test(i.text))).toBe(true);
    // Terminada: el título es el del nivel y la siguiente mejora es la tercera.
    alm.tier = 2;
    alm.upgrade = null;
    const view = renderStation(env, alm.id)!;
    expect(view.title).toBe('Almacén con altillo');
    t = vtext(view);
    expect(t).toContain('Nv 2/3');
    expect(vtips(view)).toContain('Almacén reforzado (48 huecos)');
    alm.tier = 3;
    expect(vtips(renderStation(env, alm.id))).toContain('Nivel máximo');
  });

  it('los paneles leen las capacidades del nivel actual (moduleStat), no las de la definición', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const dep = mod(sim, 'deposito');
    expect(vtips(renderStation(env, dep.id))).toMatch(/aporta 120 L de capacidad/);
    dep.tier = 2;
    expect(vtips(renderStation(env, dep.id))).toMatch(/aporta 220 L de capacidad/);
    // Un módulo sin mejoras no enseña niveles.
    const esc = sim.state.ship.modules.find((m) => m.type === 'escalera');
    if (esc) expect(upgradeLine(env, esc)).toBeNull();
  });

  it('ahumadero: estación con la receta de ahumar, verbo propio y bandeja', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const m = placeModule(sim, 'ahumadero', 1);
    const view = renderStation(env, m.id)!;
    const t = vtext(view);
    expect(view.title).toBe('Ahumadero');
    expect(t).toContain('Ahumar ×1');
    expect(vtips(view)).toMatch(/La leña va en la receta/);
    // Vista rápida: sin bandeja vacía ni nivel a la vista; lo que espera sale con un único «Recoger».
    expect(t).not.toContain('Bandeja');
    expect(t).not.toContain('Nv 1/2');
    expect(t).not.toContain('Recoger');
    m.inventory!.slots[0] = { id: 'pescado_ahumado', qty: 2 };
    const ready = vtext(renderStation(env, m.id));
    expect(ready).toContain('Recoger');
    expect(ready).not.toContain('Tomar todo');
    // Ronda 8: sin pliegue «Más»; la cantidad va con − y + redondos a los lados del botón. Lo
    // encargado se ve en grande con su relojito (el ahumadero va con el tiempo, sin minijuego).
    expect(findByClass(view, 'wb-step').length).toBe(2);
    expect(findByClass(view, 'wb-grid').length).toBe(1);
    addItem(sim.state.player.inventory, 'pescado_crudo', 3);
    expect(sim.queueCraft(m.id, 'ahumar', 1).ok).toBe(true);
    const smoking = renderStation(env, m.id);
    expect(findByClass(smoking, 'st-focus').length).toBe(1);
    expect(findByClass(smoking, 'wb-eta').length).toBe(1);
    expect(findByClass(smoking, 'wb-strike').length).toBe(0);
  });

  it('vivero: estado, avance hacia el siguiente pescado, consumo e interruptor; bandeja con «Recoger»', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const m = placeModule(sim, 'vivero', 1);
    const t = vtext(renderStation(env, m.id));
    expect(t).toContain('Siguiente pescado');
    expect(t).toMatch(/un pescado cada \d/);
    expect(t).toContain('kW mientras cría');
    expect(t).toContain('Recoger');
    expect(findByClass(renderStation(env, m.id), 'switch').length).toBe(1);
  });

  it('grúa: estado, costado y alcance, objetivo y bandeja de lo rescatado', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const m = placeModule(sim, 'grua', 1);
    const gs = sim.gruaStatus(m.id)!;
    const t = vtext(renderStation(env, m.id));
    expect(t).toContain(gs.status);
    expect(t).toMatch(new RegExp(`trabaja por (babor|estribor) · alcance ${Math.round(gs.range)} m`));
    expect(t).toContain('Objetivo');
    expect(t).toContain('Restos a su alcance');
    expect(t).toContain('Recoger');
  });

  it('grúa: el objetivo no dice «ninguno» si hay restos a su alcance mientras recoge el cable o iza', () => {
    const target = { debrisId: 1, kind: 'barril' as const, pos: { x: 3, z: 4 }, progress: 0.5 };
    expect(gruaObjective({ phase: 'enganchando', target, inRange: 1 }, 5, true)).toBe(`${DEBRIS_NAMES.barril} a 5 m`);
    expect(gruaObjective({ phase: 'recargando', target: null, inRange: 2 }, null, true)).toBe('El más cercano, en cuanto recoja el cable');
    expect(gruaObjective({ phase: 'recargando', target: null, inRange: 0 }, null, true)).toBe('Ninguno a su alcance');
    expect(gruaObjective({ phase: 'izando', target: null, inRange: 3 }, null, true)).toBe('Subiendo la carga a bordo');
    expect(gruaObjective({ phase: 'esperando', target: null, inRange: 0 }, null, true)).toBe('Ninguno a su alcance');
    expect(gruaObjective({ phase: 'parada', target: null, inRange: 4 }, null, false)).toBe('—');
  });

  it('radar: estado, avistamientos y los últimos mensajes de radio', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const m = placeModule(sim, 'radar', 2);
    sim.state.voyage.sightings.push({ id: 991, kind: 'isla', name: 'Isla del Loro', expiresAt: sim.state.time + 120, side: -1, distance: 140, x: 60 } as never);
    sim.state.log.push({ at: sim.state.time - 30, text: 'Radio: el «Marea» avisa de mar de fondo.', kind: 'info' });
    const t = vtext(renderStation(env, m.id));
    expect(t).toContain('Avistamientos');
    expect(t).toContain('Isla del Loro');
    expect(t).toContain('babor · 140 m');
    expect(t).toContain('El «Marea» avisa de mar de fondo.');
    expect(t).toContain('Barómetro');
  });
});

describe('c2-ui: relaciones, cuaderno y llegada', () => {
  it('la ficha del habitante muestra sus relaciones de la mejor a la peor', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const [a, b] = sim.state.npcs;
    expect(a && b).toBeTruthy();
    // Las relaciones van en la Ficha (carné de tripulante), no en la charla.
    env.ps.tab = 'ficha';
    let t = vtext(renderNpc(env, a!.id));
    expect(t).toContain('Relaciones');
    expect(t).toMatch(/Sin amigos ni roces/);
    (a!.relations ??= {})[b!.id] = 60;
    (b!.relations ??= {})[a!.id] = 60;
    const view = renderNpc(env, a!.id);
    t = vtext(view);
    const rel = sim.npcRelations(a!.id)[0]!;
    expect(rel.name).toBe(b!.name);
    expect(t).toContain(rel.label);
    expect(findByClass(view, 'rel-name').length).toBe(1);
    expect(relationTone(60).glyph).toBe('heart');
    expect(relationTone(-60).tone).toBe('danger');
  });

  it('el Cuaderno del Diario: resumen, huecos con pista y la hoja leída con su texto completo', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    env.ps.tab = 'diario';
    env.ps.diary = 'cuaderno';
    let t = vtext(renderInventory(env));
    // La sección va en un marcador de libro con su nombre corto.
    expect(t).toContain('Cuaderno');
    expect(t).toContain(storyStatus(sim).summary);
    expect(t).toContain('Pág. 1');
    expect(t).toContain('¿?');
    // La hoja 1 está en la mochila sin leer: la pista lo dice.
    expect(t).toMatch(/La llevas en la mochila sin leer/);
    // Leerla (clic derecho) la archiva: el cuaderno enseña su título y sus párrafos.
    expect(sim.useItem(8).ok).toBe(true);
    env.ps.page = 1;
    t = vtext(renderInventory(env));
    expect(t).toContain('«A quien encuentre esto»');
    for (const p of paragraphs(STORY_PAGES[0]!.text)) expect(t).toContain(p);
    expect(t).toContain('Elena Duarte, capitana del Albatros');
    // Una hoja que falta: hueco con la región donde suele aparecer.
    env.ps.page = 4;
    t = vtext(renderInventory(env));
    expect(t).toMatch(/Esta hoja falta/);
    expect(t).toContain(storyStatus(sim).pages[3]!.hint!);
    // Con el rumbo revelado, se destaca en el cuaderno.
    sim.state.story!.revealed = true;
    expect(vtext(renderInventory(env))).toMatch(new RegExp(`${CAPTAIN_COURSE_LABEL}: fíjalo en el timón`));
    // El diario de a bordo sigue siendo la vista por defecto: el cuaderno manuscrito por días.
    env.ps.diary = undefined;
    expect(findByClass(renderInventory(env), 'diary-book')).toHaveLength(1);
    expect(vtext(renderInventory(env))).toMatch(/Día \d+/);
  });

  it('utilidades del lector: hojas nuevas, párrafos, tiempo de lectura y hoja por defecto', () => {
    expect(newPages([1, 2], [1, 2, 4])).toEqual([4]);
    expect(newPages([], [])).toEqual([]);
    expect(paragraphs('Uno.\n\nDos.\n\n\nTres.')).toEqual(['Uno.', 'Dos.', 'Tres.']);
    const sec = readingSeconds(STORY_PAGES[0]!.text);
    expect(sec).toBeGreaterThanOrEqual(16);
    expect(sec).toBeLessThanOrEqual(50);
    expect(readingSeconds('pocas palabras')).toBe(16);
    const st = storyStatus(newSim());
    expect(defaultPage(st)).toBe(1);
    expect(defaultPage({ ...st, read: [1, 3] }, null)).toBe(3);
    expect(defaultPage(st, 6)).toBe(6);
    expect(defaultPage(st, 99)).toBe(1);
    expect(listNames(['Ana'])).toBe('Ana');
    expect(listNames(['Ana', 'Luis', 'Marta'])).toBe('Ana, Luis y Marta');
  });

  it('pantalla de llegada: textos de story.ts, estadísticas de la travesía y botones', () => {
    const sim = newSim(21);
    sim.state.voyage.regionId = 'esperanza';
    sim.state.story!.pages = [1, 2, 3, 4, 5];
    sim.state.story!.revealed = true;
    sim.state.player.stats.debrisCollected = 37;
    expect(startEvent(sim, 'llegada')).not.toBeNull();
    const sum = sim.arrivalSummary()!;
    const stats = arrivalStats(sim, sum);
    expect(stats.find((s) => s.label === 'Restos rescatados')!.value).toBe('37');
    expect(stats.find((s) => s.label === 'Hojas del cuaderno')!.value).toBe('5 de 7');
    expect(stats.find((s) => /Habitantes a bordo/.test(s.label))!.value).toBe(String(sum.crew.length));
    let cont = 0;
    let market = -1;
    const view = arrivalView(sim, sum, { onContinue: () => cont++, onMarket: (id) => (market = id) });
    const t = vtext(view);
    expect(t).toContain('Puerto Esperanza');
    for (const p of sum.paragraphs) expect(t).toContain(p);
    // El epílogo, en una línea (la primera frase; entero en el título).
    expect(t).toContain(firstSentence(sum.epilogue));
    expect(findByClass(view, 'arr-epilogue')[0]!.props['title']).toBe(sum.epilogue);
    // Chapitas solo de lo conseguido: hay restos (37) pero ningún pez.
    expect(t).toContain('Restos rescatados');
    expect(t).not.toContain('Peces pescados');
    expect(t).toContain('Seguir navegando');
    if (sum.newcomers.length) expect(t).toContain(listNames(sum.newcomers));
    // Los botones llaman a sus acciones (el del mercado, con el evento del muelle).
    const buttons = findByClass(view, 'btn');
    (buttons.find((b) => vtext(b).includes('Seguir navegando'))!.props['onclick'] as (e: unknown) => void)({ stopPropagation() {} });
    expect(cont).toBe(1);
    expect(sum.marketEventId).not.toBeNull();
    (buttons.find((b) => vtext(b).includes('Ir al mercado'))!.props['onclick'] as (e: unknown) => void)({ stopPropagation() {} });
    expect(market).toBe(sum.marketEventId);
    // El comercio del muelle lleva su nombre y su despedida.
    const trade = renderTrade(fakeEnv(sim).env, sum.marketEventId!)!;
    expect(trade.title).toBe('Mercado de Puerto Esperanza');
    expect(vtext(trade)).toContain('Despedirse del mercado');
    expect(vtips(trade)).toContain('Los puestos cierran cuando se acabe el tiempo');
    // Después de la llegada, el Cuaderno ofrece volver a verla.
    const { env } = fakeEnv(sim);
    let shown = 0;
    (env as unknown as { showArrival: () => void }).showArrival = () => shown++;
    env.ps.tab = 'diario';
    env.ps.diary = 'cuaderno';
    const inv = renderInventory(env);
    expect(vtext(inv)).toContain('Llegaste a Puerto Esperanza');
    (findByClass(inv, 'btn').find((b) => vtext(b).includes('Volver a ver la llegada'))!.props['onclick'] as (e: unknown) => void)({ stopPropagation() {} });
    expect(shown).toBe(1);
  });
});

describe('HUD mínimo (con un mini-DOM)', () => {
  const g = globalThis as unknown as { document?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = g.document;
    g.document = {
      createElement: (t: string) => new FElement(t),
      createElementNS: (ns: string, t: string) => new FElement(t, ns),
      createTextNode: (t: string) => new FText(t),
    };
  });
  afterEach(() => {
    g.document = saved;
  });

  const hudFor = (sim: Simulation) => {
    const ctx = { sim, bus: sim.bus, settings: { tutorial: true }, mode: 'play' };
    const hud = new Hud(new FElement('div') as unknown as HTMLElement, ctx as never);
    const toasts = (): ToastEntry[] => (hud as unknown as { toasts: ToastEntry[] }).toasts;
    return { hud, toasts };
  };

  it('avisos: la charla y los de tipo info van al Diario; el arranque de un suceso es un titular con el texto en el tooltip', () => {
    const sim = newSim();
    const { hud, toasts } = hudFor(sim);
    hud.notify('Radio: el «Gaviota» informa de mar en calma hacia el norte', 'info');
    expect(toasts()).toHaveLength(0);
    // El suceso empieza (bus) y, en el mismo instante, llega su texto del diario: un solo aviso.
    hud.eventStarted(99, 'naufragio');
    hud.notify('Naufragio a la vista: el «Brisa de Levante» flota a la deriva por babor. Decide en el timón si nos detenemos.', 'info');
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toMatchObject({ text: '¡Naufragio a la vista!', glyph: 'wreck' });
    expect(toasts()[0]!.detail).toMatch(/Brisa de Levante/);
    hud.update(0.1, { panelOpen: false, menuOpen: false });
    hud.eventStarted(100, 'incendio');
    hud.notify('¡Fuego en la cocina! Llena un cubo de agua de mar en la borda y apágalo antes de que se extienda.', 'danger');
    expect(toasts().at(-1)).toMatchObject({ text: '¡Fuego en la cocina!', kind: 'danger' });
    // Como mucho dos a la vez; repetidos, agrupados.
    hud.notify('Cosecha lista en el huerto: Patata', 'good');
    hud.notify('Cosecha lista en el huerto: Zanahoria', 'good');
    expect(toasts().length).toBeLessThanOrEqual(MAX_TOASTS);
    expect(toasts().at(-1)).toMatchObject({ text: '¡Cosecha lista!', count: 2 });
    expect(toasts().some((t) => t.kind === 'danger')).toBe(true);
    // Un suceso que no cabe (dos peligros en pantalla) no se pega a otro aviso ni lo renombra.
    hud.update(0.1, { panelOpen: false, menuOpen: false });
    hud.notify('¡Fuego en el almacén! Llena un cubo de agua de mar en la borda.', 'danger');
    hud.eventStarted(101, 'isla');
    hud.notify('Tierra a la vista: una isla por proa.', 'info');
    expect(toasts().map((t) => t.text)).toEqual(['¡Fuego en la cocina!', '¡Fuego en el almacén!']);
  });

  it('pantalla limpia: sin región ni millas ni frases fijas; ratón con pulso solo mientras falte el clic', () => {
    const sim = newSim();
    const { hud } = hudFor(sim);
    hud.update(0.1, { panelOpen: false, menuOpen: false });
    const el = hud.el as unknown as FElement;
    const text = el.textContent;
    expect(text).not.toMatch(/ mi\b|Aguas Templadas|°C|Haz clic/);
    expect(text).toMatch(/\d\d:\d\d/);
    hud.setAwaitingClick(true);
    hud.update(0.1, { panelOpen: false, menuOpen: false });
    expect(el.textContent).toMatch(/Clic/);
    expect(el.textContent).not.toMatch(/Haz clic en la pantalla/);
    hud.setAwaitingClick(false);
    hud.update(0.1, { panelOpen: false, menuOpen: false });
    expect(el.textContent).not.toMatch(/Clic/);
    // La tarjeta del tutorial se reconoce como tutorial: cinta «Tutorial 1/8» (los 8 pasos del primer
    // día, no los 15 consejos), verbo + objeto y la tecla dibujada. Partida nueva: primero, Marina.
    expect(el.textContent).toMatch(/Tutorial1\/8Habla con MarinaE/);
    expect(el.textContent).not.toMatch(/\d+\/15/);
    // Al entrar en una región nueva, su nombre sale en grande (y no se queda fijo en pantalla).
    const other = Object.keys(REGIONS).find((id) => id !== sim.state.voyage.regionId)!;
    sim.state.voyage.regionId = other;
    hud.update(0.3, { panelOpen: false, menuOpen: false });
    expect(el.textContent).toContain(REGIONS[other]!.name);
    for (let i = 0; i < 30; i++) hud.update(0.3, { panelOpen: false, menuOpen: false });
    expect(el.textContent).not.toContain(REGIONS[other]!.name);
    // Hambre baja: lo dice el medidor; no hay chapita «Hambriento» encima.
    sim.state.player.needs.hunger = 10;
    hud.update(0.3, { panelOpen: false, menuOpen: false });
    expect(el.textContent).not.toMatch(/Hambriento/);
  });
});

describe('c2-ui: lector de hojas y menús (con un mini-DOM)', () => {
  const g = globalThis as unknown as { document?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = g.document;
    g.document = {
      createElement: (t: string) => new FElement(t),
      createElementNS: (ns: string, t: string) => new FElement(t, ns),
      createTextNode: (t: string) => new FText(t),
      head: null,
    };
  });
  afterEach(() => {
    g.document = saved;
  });

  it('el lector enseña la hoja, no corre oculto (menú o panel abierto) y se cierra solo', () => {
    const layer = new FElement('div');
    const r = new PageReader(layer as unknown as HTMLElement);
    expect(r.visible).toBe(false);
    r.show(2);
    expect(r.current).toBe(2);
    const total = r.remaining;
    expect(total).toBe(readingSeconds(`${STORY_PAGES[1]!.title} ${STORY_PAGES[1]!.text}`));
    r.update(1, { hidden: false });
    expect(r.remaining).toBeCloseTo(total - 1, 5);
    const el = layer.childNodes[0] as FElement;
    expect(el.textContent).toContain(STORY_PAGES[1]!.title);
    expect(el.textContent).toContain('abre el cuaderno');
    const sheetClass = (): string => (el.childNodes[0] as FElement).className;
    expect(sheetClass()).toContain('page-reader');
    expect(sheetClass()).not.toContain('hidden');
    // Oculto (con un menú o un panel abierto) no se ve y el tiempo no corre: espera a que se cierre.
    r.update(5, { hidden: true });
    expect(r.remaining).toBeCloseTo(total - 1, 5);
    expect(sheetClass()).toContain('hidden');
    expect(r.visible).toBe(true);
    r.update(0, { hidden: false });
    expect(sheetClass()).not.toContain('hidden');
    r.update(total, { hidden: false });
    expect(r.visible).toBe(false);
    expect(layer.childNodes[0]?.childNodes.length ?? 0).toBe(0);
  });

  it('la clave de vista del panel cambia con la pestaña y la vista del Diario (el panel se monta de nuevo), no al repintar', () => {
    const inv = { kind: 'inventory' } as const;
    expect(panelViewKey(inv, {})).toBe(panelViewKey(inv, { tab: 'objetos' }));
    expect(panelViewKey(inv, { tab: 'objetos' })).not.toBe(panelViewKey(inv, { tab: 'diario' }));
    expect(panelViewKey(inv, { tab: 'diario' })).toBe(panelViewKey(inv, { tab: 'diario', diary: 'log' }));
    expect(panelViewKey(inv, { tab: 'diario', diary: 'log' })).not.toBe(panelViewKey(inv, { tab: 'diario', diary: 'cuaderno' }));
    // La hoja abierta, el objeto seleccionado o la vista del Diario fuera de esa pestaña no cuentan.
    expect(panelViewKey(inv, { tab: 'diario', diary: 'cuaderno', page: 2 })).toBe(panelViewKey(inv, { tab: 'diario', diary: 'cuaderno', page: 5 }));
    expect(panelViewKey(inv, { tab: 'objetos', diary: 'cuaderno' })).toBe(panelViewKey(inv, { tab: 'objetos' }));
    // Estaciones: una clave por módulo (cambiar de estación vuelve a montar el panel); sin lengüeta
    // (o en la primera, Cocinar) la misma; la Despensa se monta aparte; la receta elegida no cuenta.
    const st = { kind: 'station', moduleId: 3 } as const;
    expect(panelViewKey(st, {})).toBe(panelViewKey(st, { recipe: 'pescado_asado' }));
    expect(panelViewKey(st, { tab: 'despensa' })).not.toBe(panelViewKey(st, {}));
    expect(panelViewKey(st, { tab: 'fabricar' })).toBe(panelViewKey(st, {}));
    expect(panelViewKey({ kind: 'station', moduleId: 4 }, {})).not.toBe(panelViewKey(st, {}));
  });

  it('una hoja leída desde la mochila se abre en el Cuaderno; si no, en el lector (que nunca tapa un panel)', () => {
    expect(pageDestination('inventory')).toBe('cuaderno');
    for (const k of [null, undefined, 'station', 'helm', 'npc', 'trade', 'crate']) expect(pageDestination(k)).toBe('lector');
  });

  it('[P3] «Valores por defecto» también aplica la perspectiva de la cámara', () => {
    // La vista de serie es la tercera persona: quien eligió la primera vuelve a la de serie.
    const settings = { ...DEFAULT_SETTINGS, perspective: 'first' as const, fov: 90 };
    const player = { perspective: 'first' };
    let saves = 0;
    const ctx = { settings, player, saveSettings: () => saves++, renderer: { needsReloadFor: () => false } };
    const menus = new Menus(new FElement('div') as unknown as HTMLElement, ctx as never, {} as never);
    menus.resetSettings();
    expect(settings.perspective).toBe(DEFAULT_SETTINGS.perspective);
    expect(settings.fov).toBe(DEFAULT_SETTINGS.fov);
    expect(player.perspective).toBe(DEFAULT_SETTINGS.perspective);
    expect(saves).toBe(1);
  });

  it('[P6] los ajustes avisan si la calidad elegida necesita recargar para el suavizado de bordes', () => {
    let need = true;
    const ctx = { settings: { ...DEFAULT_SETTINGS }, renderer: { needsReloadFor: () => need } };
    const menus = new Menus(new FElement('div') as unknown as HTMLElement, ctx as never, {} as never);
    expect(menus.qualityNeedsReload()).toBe(true);
    need = false;
    expect(menus.qualityNeedsReload()).toBe(false);
    // Sin renderizador (pruebas) no avisa ni falla.
    const bare = new Menus(new FElement('div') as unknown as HTMLElement, { settings: { ...DEFAULT_SETTINGS } } as never, {} as never);
    expect(bare.qualityNeedsReload()).toBe(false);
  });

  /** Elemento del mini-DOM con foco, clic, `contains`, `classList` y `querySelectorAll` sencillos. */
  class FFocus extends FElement {
    classList = { add: () => {}, remove: () => {} };
    get tagName(): string {
      return this.localName.toUpperCase();
    }
    get offsetParent(): unknown {
      return this.parentNode;
    }
    focus(): void {
      (g.document as { activeElement?: unknown }).activeElement = this;
    }
    click(): void {
      (this['onclick'] as ((e: unknown) => void) | null)?.({ stopPropagation() {}, detail: 0 });
    }
    contains(n: unknown): boolean {
      for (let p = n as FNode | null; p; p = p.parentNode) if (p === this) return true;
      return false;
    }
    querySelectorAll(): FElement[] {
      const out: FElement[] = [];
      const walk = (e: FElement): void => {
        for (const c of e.childNodes) {
          if (!(c instanceof FElement)) continue;
          if (c.getAttribute('data-opt') !== null) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  /** Menús con un contexto de mentira: sonidos emitidos, ajustes guardados y partida en pausa. */
  const menusFor = (over: Record<string, unknown> = {}) => {
    const doc = g.document as { activeElement?: unknown; createElement: (t: string) => FElement };
    doc.createElement = (t: string) => new FFocus(t);
    const sim = newSim();
    const sounds: string[] = [];
    let saved = 0;
    const ctx = {
      sim,
      settings: { ...DEFAULT_SETTINGS },
      paused: true,
      bus: { emit: (_t: string, e: { name: string }) => sounds.push(e.name) },
      listSaves: () => [],
      saveSettings: () => saved++,
      newGame: () => sounds.push('<partida nueva>'),
      ...over,
    };
    const layer = new FFocus('div');
    const menus = new Menus(layer as unknown as HTMLElement, ctx as never, {} as never);
    const key = (code: string, shiftKey = false): { used: boolean; prevented: boolean } => {
      let prevented = false;
      const used = menus.onKey({ code, shiftKey, repeat: false, preventDefault: () => (prevented = true) } as unknown as KeyboardEvent);
      return { used, prevented };
    };
    return { menus, ctx, sounds, key, layer, saves: () => saved };
  };

  it('[P7] los menús se recorren con el teclado: la zarpa salta (↑↓, W/S, Tab) saltando lo desactivado; Intro y Espacio aceptan; Esc vuelve', () => {
    const { menus, ctx, sounds, key, layer } = menusFor();
    menus.showPause();
    expect(menus.screen).toBe('pause');
    // Al abrir, la zarpa está en la primera opción.
    // La guía del tutorial se enciende o se salta y se repite desde la pausa.
    expect(menus.options).toEqual(['Continuar', 'Guardar partida', 'Cargar partida', 'Ajustes', 'Controles', expect.stringMatching(/^Guía: (Sí|No)$/), 'Repetir tutorial', 'Salir al menú principal']);
    expect(menus.selected).toBe('Continuar');
    expect(key('ArrowDown')).toEqual({ used: true, prevented: true });
    expect(menus.selected).toBe('Guardar partida');
    expect(sounds).toContain('ui_hover');
    // «Cargar partida» está desactivado (no hay guardados): la zarpa lo salta.
    key('KeyS');
    expect(menus.selected).toBe('Ajustes');
    key('Tab', true);
    expect(menus.selected).toBe('Guardar partida');
    key('KeyW');
    expect(menus.selected).toBe('Continuar');
    // Da la vuelta por los extremos.
    key('ArrowUp');
    expect(menus.selected).toBe('Salir al menú principal');
    key('Tab');
    expect(menus.selected).toBe('Continuar');
    // El foco del documento acompaña a la zarpa (lectores de pantalla).
    const doc = g.document as { activeElement?: FElement };
    expect(doc.activeElement?.textContent).toContain('Continuar');
    // Intro sobre «Ajustes»: se abre el tablero con su lengüeta «Juego».
    key('ArrowDown');
    key('ArrowDown');
    expect(key('Enter')).toEqual({ used: true, prevented: true });
    expect(sounds).toContain('ui_ok');
    expect(menus.screen).toBe('pause/settings');
    expect(menus.settingsTab).toBe('juego');
    expect(layer.contains(doc.activeElement)).toBe(true);
    // Q/E cambian de lengüeta.
    key('KeyE');
    expect(menus.settingsTab).toBe('imagen');
    expect(sounds).toContain('ui_tab');
    key('KeyQ');
    key('KeyQ');
    expect(menus.settingsTab).toBe('controles');
    key('KeyE');
    // Esc vuelve a la pausa con la zarpa donde estaba.
    expect(key('Escape').used).toBe(true);
    expect(menus.screen).toBe('pause');
    expect(menus.selected).toBe('Ajustes');
    // Espacio sobre «Continuar» reanuda la partida y cierra el menú.
    key('ArrowUp');
    key('ArrowUp');
    expect(menus.selected).toBe('Continuar');
    expect(key('Space')).toEqual({ used: true, prevented: true });
    expect(ctx.paused).toBe(false);
    expect(menus.open).toBe(false);
    // Sin menú abierto, el teclado es del juego.
    expect(key('Tab')).toEqual({ used: false, prevented: false });
  });

  it('portada «Pulsa cualquier tecla»: cualquier tecla (no F1–F12) lleva al menú principal; al volver de una partida ya no sale', () => {
    const { menus, key, sounds } = menusFor({ settings: { ...DEFAULT_SETTINGS }, paused: false });
    menus.showMain();
    expect(menus.screen).toBe('title');
    expect(menus.options).toEqual([]);
    expect(key('F5').used).toBe(false);
    expect(menus.screen).toBe('title');
    expect(key('KeyK').used).toBe(true);
    expect(menus.screen).toBe('main');
    expect(sounds).toContain('ui_ok');
    // Sin guardados: no hay «Continuar» y «Cargar partida» está desactivado.
    expect(menus.options).toEqual(['Nueva partida', 'Cargar partida', 'Ajustes', 'Controles']);
    expect(menus.selected).toBe('Nueva partida');
    // «Controles» abre los ajustes por su lengüeta.
    key('ArrowUp');
    expect(menus.selected).toBe('Controles');
    key('Enter');
    expect(menus.screen).toBe('main/controls');
    expect(menus.settingsTab).toBe('controles');
    key('Escape');
    // «Nueva partida» pide la partida a la interfaz (iris + intro).
    let asked = 0;
    menus.hooks = { transition: (_k, mid) => mid(), newGame: () => asked++ };
    key('ArrowDown');
    expect(menus.selected).toBe('Nueva partida');
    key('Enter');
    expect(asked).toBe(1);
    // De vuelta al menú (tras una partida), sin portada.
    menus.hide();
    menus.showMain();
    expect(menus.screen).toBe('main');
  });

  it('guardar desde la pausa: Intro en una ranura vacía guarda en ella y la sella con «¡Guardado!»', () => {
    const slots: string[] = [];
    const { menus, key, layer, sounds } = menusFor({ saveGame: (slot: string) => slots.push(slot) });
    menus.showPause();
    key('ArrowDown');
    expect(menus.selected).toBe('Guardar partida');
    key('Enter');
    expect(menus.screen).toBe('pause/save');
    expect(menus.options.length).toBe(3);
    const text0 = (layer as unknown as { textContent: string }).textContent;
    expect(text0).not.toContain('¡Guardado!');
    key('Enter');
    expect(slots.length).toBe(1);
    expect(sounds).toContain('ui_pop');
    expect((layer as unknown as { textContent: string }).textContent).toContain('¡Guardado!');
    // Al volver a abrir el tablero, el sello ya no está.
    key('Escape');
    key('Enter');
    expect(menus.screen).toBe('pause/save');
    expect((layer as unknown as { textContent: string }).textContent).not.toContain('¡Guardado!');
  });

  it('ajuste de Música (lengüeta Sonido): ←/→ lo cambian en pasos del 5 %, dentro de 0..1, y se guarda', () => {
    const { menus, ctx, key, saves, sounds } = menusFor();
    menus.showPause();
    menus.showSub('settings');
    key('KeyE');
    key('KeyE');
    expect(menus.settingsTab).toBe('sonido');
    expect(menus.options).toEqual(['Volumen', 'Música', 'Valores por defecto']);
    key('ArrowDown');
    expect(menus.selected).toBe('Música');
    const before = ctx.settings.musicVolume;
    const s0 = saves();
    key('ArrowRight');
    expect(ctx.settings.musicVolume).toBeCloseTo(before + 0.05, 5);
    expect(saves()).toBe(s0 + 1);
    expect(sounds).toContain('ui_mover');
    for (let i = 0; i < 30; i++) key('KeyA');
    expect(ctx.settings.musicVolume).toBe(0);
    expect(sounds.at(-1)).toBe('ui_error');
    // «Valores por defecto» la devuelve a su valor.
    key('ArrowDown');
    key('Enter');
    expect(ctx.settings.musicVolume).toBe(DEFAULT_SETTINGS.musicVolume);
    // Lengüeta Imagen: calidad, pantalla completa, campo de visión y FPS.
    key('KeyQ');
    expect(menus.settingsTab).toBe('imagen');
    expect(menus.options).toEqual(['Calidad', 'Pantalla completa', 'Campo de visión', 'Mostrar FPS', 'Valores por defecto']);
    // Interruptores: Intro o ←/→ (lengüeta Juego, «Consejos»).
    key('KeyQ');
    expect(menus.settingsTab).toBe('juego');
    expect(menus.selected).toBe('Consejos');
    key('Enter');
    expect(ctx.settings.tutorial).toBe(false);
    key('ArrowRight');
    expect(ctx.settings.tutorial).toBe(true);
  });

  it('transición: tapa, llama a su callback una vez con la pantalla tapada y destapa (sin animationend)', () => {
    const layer = new FElement('div');
    const sounds: string[] = [];
    const tr = new Transition(layer as unknown as HTMLElement, (n) => sounds.push(n));
    let mid = 0;
    let ended = 0;
    tr.run('iris', () => mid++, { onEnd: () => ended++ });
    expect(tr.active).toBe(true);
    expect(tr.current).toBe('iris');
    expect(sounds).toContain('ui_swoosh');
    expect(tr.cover).toBe(0);
    // (Cada paso se recorta a 0,25 s.)
    tr.update(0.25);
    expect(mid).toBe(0);
    expect(tr.cover).toBeGreaterThan(0.3);
    tr.update(0.2);
    tr.update(TRANSITION_TIMING.iris.inDur - 0.45 + 0.01);
    expect(mid).toBe(1);
    expect(tr.covered).toBe(true);
    // Un paso largo (frame lento) puede cruzar varias fases; el callback no se repite.
    tr.update(0.25);
    tr.update(0.25);
    tr.update(0.25);
    tr.update(0.25);
    expect(mid).toBe(1);
    expect(tr.active).toBe(false);
    expect(ended).toBe(1);
    expect(tr.completed).toBe(1);
    // Fundido de despertar: empieza tapado.
    tr.run('amanecer');
    expect(tr.cover).toBe(1);
    // Otra transición encima termina la anterior (su callback se llama igualmente).
    let a = 0;
    let b = 0;
    tr.run('fundido', () => a++);
    tr.run('sueno', () => b++);
    expect(a).toBe(1);
    expect(tr.current).toBe('sueno');
    tr.finish();
    expect(b).toBe(1);
    expect(tr.active).toBe(false);
    // Un callback que lanza otra transición (saltar la intro) la deja en marcha.
    tr.run('fundido', () => tr.run('fundido', null, { inDur: 0, hold: 0.1, outDur: 0.5 }));
    for (let i = 0; i < 4; i++) tr.update(0.12);
    expect(tr.active).toBe(true);
    for (let i = 0; i < 10; i++) tr.update(0.12);
    expect(tr.active).toBe(false);
  });

  it('intro: planos con rótulos letra a letra, saltable (Esc, Espacio, Intro, clic) y omitida con autostart', () => {
    expect(introWanted('')).toBe(true);
    expect(introWanted('?seed=1')).toBe(true);
    expect(introWanted('?autostart&seed=1')).toBe(false);
    expect(introWanted('?autostart&intro')).toBe(true);
    const sim = newSim();
    const shots = introShots(sim);
    expect(shots.length).toBeGreaterThanOrEqual(4);
    expect(shots.length).toBeLessThanOrEqual(5);
    expect(shots.map((s) => s.text)).toEqual(INTRO_LINES.slice(0, shots.length));
    const total = shots.reduce((a, s) => a + s.dur, 0);
    expect(total).toBeLessThanOrEqual(25);
    for (const t of INTRO_LINES) expect(t.split(/\s+/).length).toBeLessThanOrEqual(7);
    const poses: unknown[] = [];
    let skips = 0;
    let done = 0;
    const blips: string[] = [];
    const intro = new Intro(new FElement('div') as unknown as HTMLElement, (p) => poses.push(p), (n) => blips.push(n), () => skips++);
    intro.play(sim, () => done++);
    expect(intro.playing).toBe(true);
    expect(intro.duration).toBeCloseTo(total, 5);
    // El rótulo se escribe letra a letra.
    intro.update(0.5);
    const early = intro.shot.text.length;
    for (let i = 0; i < 10; i++) intro.update(0.1);
    expect(intro.shot.text.length).toBeGreaterThan(early);
    expect(INTRO_LINES[0]!.startsWith(intro.shot.text)).toBe(true);
    expect(blips).toContain('voz_gato');
    expect(poses.length).toBeGreaterThan(5);
    // Esc, Espacio e Intro piden saltarla; otras teclas no.
    for (const code of ['Escape', 'Space', 'Enter']) expect(intro.onKey({ code, repeat: false, preventDefault() {} } as unknown as KeyboardEvent)).toBe(true);
    expect(intro.onKey({ code: 'KeyW', repeat: false, preventDefault() {} } as unknown as KeyboardEvent)).toBe(false);
    expect(skips).toBe(3);
    // En el último plano cae el logotipo del juego («golpe de título»).
    expect(intro.logoVisible).toBe(false);
    for (let guard = 0; intro.playing && !intro.logoVisible && guard < 400; guard++) intro.update(0.1);
    expect(intro.logoVisible).toBe(true);
    expect(intro.shot.index).toBe(shots.length - 1);
    expect(blips).toContain('logo_fanfarria');
    // Sin saltarla, acaba sola tras todos los planos.
    for (let t = 0; t < total + 1; t += 0.1) intro.update(0.1);
    expect(done).toBe(1);
    expect(intro.playing).toBe(false);
    expect(intro.onKey({ code: 'Escape', repeat: false, preventDefault() {} } as unknown as KeyboardEvent)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Ronda de pruebas 2 (fix-ui)                                          */
/* ------------------------------------------------------------------ */

describe('fix-ui: mejora parada, confort, almacén grande, cuaderno, llegada y timón', () => {
  it('panel de una estación con la mejora parada por el fuego: sin cuenta atrás, sin «sigue funcionando» ni el martillo', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const alm = mod(sim, 'almacen');
    for (const [id, qty] of Object.entries(sim.checkUpgrade(alm.id).cost)) addItem(sim.state.player.inventory, id, qty);
    expect(sim.startUpgrade(alm.id).ok).toBe(true);
    alm.upgrade!.progress = 0.08;
    let line = vtips(upgradeLine(env, alm));
    expect(line).toMatch(/8 % · ≈ \d+ min/);
    expect(line).toContain('Sigue funcionando');
    alm.fire = 40;
    line = vtips(upgradeLine(env, alm));
    expect(line).toContain('8 % · parada');
    expect(line).toContain('Parada por el fuego');
    expect(line).toContain('Apaga el fuego con el cubo');
    expect(line).not.toMatch(/≈|Sigue funcionando|martillo/);
    const t = vtext(renderStation(env, alm.id));
    expect(t).toContain('Mejora parada · 8 %');
    expect(t).not.toContain('Mejorando · 8 %');
    expect(moduleIssues(sim).some((i) => i.module === alm && i.text === 'Mejora a nivel 2 parada mientras arde · 8 %')).toBe(true);
    // Averiado (sin fuego): la obra sigue, pero no «sigue funcionando».
    alm.fire = 0;
    alm.status = 'broken';
    line = vtips(upgradeLine(env, alm));
    expect(line).not.toContain('Sigue funcionando');
    expect(line).toContain('La obra sigue aunque no funcione hasta repararlo');
  });

  it('el confort de un dormitorio no promete más descanso; el de un camarote acogedor sí, con su número', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const titleOf = (m: ModuleInstance): string => {
      const div = findByClass(renderStation(env, m.id), 'faint').find((n) => /^Confort:/.test(vtext(n)));
      return String(div?.props?.['title'] ?? '');
    };
    const dorm = placeModule(sim, 'dormitorio', 1);
    dorm.tier = 2;
    expect(titleOf(dorm)).toMatch(/ánimo/);
    expect(titleOf(dorm)).not.toMatch(/descans|energía/);
    const cam = mod(sim, 'camarote');
    cam.tier = 2;
    expect(titleOf(cam)).toMatch(/sus camas dan \+2 de energía por hora durmiendo/);
  });

  it('la rejilla de un almacén se ensancha con sus huecos: el reforzado (48) se ve entero', () => {
    expect(containerGrid(20, 5)).toEqual({ cols: 5, dense: false });
    expect(containerGrid(12, 4)).toEqual({ cols: 4, dense: false });
    // Despensa mejorada (18): una columna más y cuatro filas.
    expect(containerGrid(18, 4)).toEqual({ cols: 5, dense: false });
    expect(containerGrid(24, 5)).toEqual({ cols: 6, dense: false });
    // Almacén con altillo (32) y reforzado (48): ranuras compactas en 8 columnas (4 y 6 filas).
    expect(containerGrid(32, 5)).toEqual({ cols: 8, dense: true });
    expect(containerGrid(48, 5)).toEqual({ cols: 8, dense: true });
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const alm = mod(sim, 'almacen');
    alm.tier = 3;
    alm.inventory!.slots.length = 48;
    for (let i = 0; i < 48; i++) alm.inventory!.slots[i] ??= null;
    const view = renderStation(env, alm.id)!;
    const box = findByClass(view, 'xfer-scroll')[0]!;
    expect(String(box.props?.['class'])).toContain('dense');
    const grid = findByClass(box, 'slot-grid')[0]!;
    expect(String(grid.props?.['style'])).toBe('--cols:8');
  });

  it('cuaderno: Anterior/Siguiente van fuera de la hoja que se desplaza (siempre a la vista)', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    env.ps.tab = 'diario';
    env.ps.diary = 'cuaderno';
    const view = renderInventory(env);
    const desk = findByClass(view, 'nb-desk')[0]!;
    expect(String(desk.props?.['class'])).not.toContain('scroll');
    const kids = desk.children as VNode[];
    expect(String(kids[0]!.props?.['class'])).toContain('nb-sheet');
    expect(String(kids[0]!.props?.['class'])).toContain('scroll');
    expect(String(kids[1]!.props?.['class'])).toBe('nb-nav');
    expect(findByClass(kids[0], 'nb-nav').length).toBe(0);
  });

  it('la pantalla de llegada espera a que el jugador vea la fiesta desde fuera (no sobre la pared del camarote)', () => {
    let w: ArrivalWait = { delay: ARRIVAL_SCREEN_DELAY, indoor: 0, nudged: false };
    // Dormido o con pausa: no corre.
    let r = arrivalCountdown(w, 1, { running: false, outdoors: true });
    expect(r.delay).toBe(ARRIVAL_SCREEN_DELAY);
    // Despierta en el camarote: avisa una vez de que salga y no cuenta.
    r = arrivalCountdown(w, 1, { running: true, outdoors: false });
    expect(r.nudge).toBe(true);
    expect(r.delay).toBe(ARRIVAL_SCREEN_DELAY);
    w = r;
    r = arrivalCountdown(w, 5, { running: true, outdoors: false });
    expect(r.nudge).toBe(false);
    expect(r.delay).toBe(ARRIVAL_SCREEN_DELAY);
    w = r;
    // Sale a cubierta: ahora sí cuenta, y a los 7 s se abre.
    for (let i = 0; i < 6; i++) w = arrivalCountdown(w, 1, { running: true, outdoors: true });
    expect(w.delay).toBeCloseTo(1);
    w = arrivalCountdown(w, 1, { running: true, outdoors: true });
    expect(w.delay).toBe(0);
    // Si se queda dentro demasiado tiempo, se abre igualmente.
    w = { delay: ARRIVAL_SCREEN_DELAY, indoor: 0, nudged: false };
    for (let t = 0; t < ARRIVAL_INDOOR_MAX + 1; t++) w = arrivalCountdown(w, 1, { running: true, outdoors: false });
    expect(w.delay).toBe(0);
    expect(arrivalCountdown({ delay: 3, indoor: 0, nudged: true }, Number.NaN, { running: true, outdoors: true }).delay).toBe(3);
  });

  it('pantalla de llegada: plano de cortesía fuera del barco, por popa y mirando a proa, al cielo del puerto', () => {
    for (const cells of [10, 18, 30]) {
      const stern = -SHIP_ORIGIN_X;
      const bow = cells * CELL - SHIP_ORIGIN_X;
      for (const t of [0, 20, 80, 600, Number.NaN]) {
        const s = arrivalShot(cells, t);
        for (const v of [s.pos.x, s.pos.y, s.pos.z, s.target.x, s.target.y, s.target.z, s.turn]) expect(Number.isFinite(v)).toBe(true);
        // Fuera del casco, por popa (ni pared ni techo delante) y a la altura de un mástil.
        expect(s.pos.x).toBeLessThan(stern - 10);
        expect(s.pos.y).toBeGreaterThan(2 * LEVEL_H);
        // Mira por encima del barco hacia proa y hacia arriba (donde estallan los fuegos).
        expect(s.target.x).toBeGreaterThan(bow);
        expect(s.target.y).toBeGreaterThan(s.pos.y);
      }
    }
    // Se mueve despacio y poco: como mucho 10 m, por mucho que se lea la pantalla.
    const a0 = arrivalShot(18, 0).pos;
    const a1 = arrivalShot(18, 1e6).pos;
    expect(Math.hypot(a1.x - a0.x, a1.z - a0.z)).toBeLessThanOrEqual(10);
  });

  it('la fiesta se ve desde cubierta y desde el timón (ventanales del puente), no desde el camarote', () => {
    const sim = newSim();
    const at = (type: string, kind?: RegExp): void => {
      const m = mod(sim, type);
      const prop = sim.layout.props.find((p) => p.moduleId === m.id && (!kind || kind.test(p.kind)))!;
      const sp = sim.nav.standPoint(prop)!;
      Object.assign(sim.state.player.pos, sp);
    };
    at('camarote', /cama|bed/);
    expect(seesCelebration(sim)).toBe(false);
    at('puente', /timon/);
    expect(seesCelebration(sim)).toBe(true);
    // Al aire libre, en la cubierta (celda transitable sin techo).
    const deck = sim.layout.cells[1]!.flat().find((c) => c.walkable && !c.indoor && c.sky)!;
    const c = cellCenter(deck.x, deck.z, sim.layout.width);
    Object.assign(sim.state.player.pos, { x: c.x, y: levelY(1) + 0.05, z: c.z });
    expect(seesCelebration(sim)).toBe(true);
    // En la bodega (nivel 0), no.
    const hold = sim.layout.cells[0]!.flat().find((cc) => cc.walkable)!;
    const hc = cellCenter(hold.x, hold.z, sim.layout.width);
    Object.assign(sim.state.player.pos, { x: hc.x, y: levelY(0) + 0.05, z: hc.z });
    expect(seesCelebration(sim)).toBe(false);
  });

  it('timón: fondeados en la bocana hasta el amanecer, cruzando el puerto y con la decisión del rumbo pendiente', () => {
    const sim = newSim();
    const st = sim.state;
    const story = st.story!;
    story.pages = [1, 2, 3, 4, 5];
    story.revealed = true;
    // (a) De noche en la bocana: entraremos al amanecer (y no una cuenta atrás que no baja).
    st.voyage.regionId = 'esperanza';
    st.voyage.regionLength = 140;
    st.voyage.regionDistance = 0;
    st.time = Math.floor(st.time / 1440) * 1440 + 22 * 60;
    sim.tick(1);
    let n = helmNotices(sim);
    expect(n.map((x) => x.id)).toEqual(['bocana']);
    expect(n[0]!.text).toBe('Fondeados en la bocana de Puerto Esperanza: entraremos al amanecer, a las 6:00 (dentro de unas 8 horas).');
    let t = vtext(renderHelm(fakeEnv(sim).env));
    expect(t).toContain('Fondeados en la bocana de Puerto Esperanza');
    expect(t).not.toContain('Levamos anclas en');
    // (b) Tras la llegada, cruzando el fondeadero: cuándo salimos.
    story.arrived = true;
    st.time = Math.floor(st.time / 1440) * 1440 + 1440 + 10 * 60;
    sim.tick(1);
    n = helmNotices(sim);
    expect(n.map((x) => x.id)).toEqual(['puerto']);
    expect(n[0]!.text).toMatch(/^Cruzamos el fondeadero de Puerto Esperanza: saldremos a mar abierto en unas \d+ horas\.$/);
    expect(vtext(renderHelm(fakeEnv(sim).env))).toContain('Cruzamos el fondeadero de Puerto Esperanza');
    // (c) Al final de una región con el rumbo de la capitana en oferta: el barco espera la decisión.
    const sim2 = newSim();
    const s2 = sim2.state;
    s2.story!.pages = [1, 2, 3, 4, 5];
    s2.story!.revealed = true;
    const v = s2.voyage;
    v.regionDistance = v.regionLength;
    v.nextChoices = [...REGION_LIST.find((r) => r.id === v.regionId)!.next.filter((id) => id !== 'esperanza'), 'esperanza'];
    v.chosenNext = null;
    s2.story!.course = { awake: 0, holdAt: s2.time, told: true };
    n = helmNotices(sim2);
    expect(n.map((x) => x.id)).toEqual(['decision']);
    expect(n[0]!.text).toMatch(/^El barco espera tu decisión al final de [^:]+: ¿tomamos el rumbo de la capitana hacia Puerto Esperanza\? Si no eliges, en 30 min el piloto seguirá hacia /);
    t = vtext(renderHelm(fakeEnv(sim2).env));
    expect(t).toContain('El barco espera tu decisión');
    // Con el rumbo fijado ya no espera nada.
    v.chosenNext = 'esperanza';
    expect(helmNotices(sim2)).toEqual([]);
  });
});

describe('retrato de habitante (gatito cartoon)', () => {
  it('dibuja un gatito con orejas, ojos, hocico y bigotes, con los colores del personaje', async () => {
    const { portrait } = await import('../src/ui/panels/npc');
    const sim = newSim(3);
    for (const npc of sim.state.npcs) {
      const svg = portrait(npc);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      expect(svg).not.toMatch(/NaN|undefined/);
      // Orejas con su interior rosa, nariz rosa y bigotes.
      expect(svg).toContain('#ffb3c4');
      expect(svg).toContain('#ff7b9c');
      expect(svg).toMatch(/M33 56 L17 53/);
      // Cuerpo entero chibi, como el gatito 3D: cuerpecito más estrecho que la cabezota (que va de
      // x = 22 a 78), patitas abajo y colita.
      expect(svg).toContain('M38 71 C31 77 30 88 34 93 L66 93 C70 88 69 77 62 71 Z');
      expect(svg).toMatch(/<ellipse cx="42" cy="95.5"/);
      expect(svg).toContain('M63 90 Q78 92 76 77');
    }
  });

  it('usa el mismo tipo de pelaje (color y ojos) que el gato 3D', async () => {
    const { portrait } = await import('../src/ui/panels/npc');
    const { FURS } = await import('../src/render/ship/characterModel');
    for (const seed of [1, 3, 7, 11]) {
      for (const npc of newSim(seed).state.npcs) {
        const svg = portrait(npc);
        expect(FURS.some((f) => svg.includes(`fill="${f.base}"`) && svg.includes(`fill="${f.eyes}"`))).toBe(true);
      }
    }
  });

  it('cambia la cara con el ánimo, el sueño, la enfermedad y las heridas', async () => {
    const { portrait } = await import('../src/ui/panels/npc');
    const npc = structuredClone(newSim(3).state.npcs[0]!);
    npc.needs.mood = 90;
    const happy = portrait(npc);
    npc.needs.mood = 10;
    const sad = portrait(npc);
    expect(happy).not.toBe(sad);
    // Contento: boca en «w» con la lengüita fuera; triste: boca hacia abajo.
    expect(happy).toContain('#ff7b8c');
    expect(sad).not.toContain('#ff7b8c');
    npc.activity = 'sleeping';
    const asleep = portrait(npc);
    // Dormido: sin pupilas ni brillos (ojos cerrados).
    expect(asleep).not.toContain('r="2.2" fill="#fff"');
    npc.sick = true;
    npc.injured = true;
    const ill = portrait(npc);
    expect(ill).toContain('#9dcf7a');
    expect(ill).toContain('#f6e3c4');
  });
});

describe('encargos en la interfaz', () => {
  const g = globalThis as unknown as { document?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = g.document;
    g.document = {
      createElement: (t: string) => new FElement(t),
      createElementNS: (ns: string, t: string) => new FElement(t, ns),
      createTextNode: (t: string) => new FText(t),
    };
  });
  afterEach(() => {
    g.document = saved;
  });

  /** Partida en el día 3 con un encargo de madera pedido por el primer habitante. */
  const withQuest = () => {
    const sim = newSim();
    sim.state.time = 2 * 1440 + 9 * 60;
    sim.state.quests = { active: [], seq: 1, lastDay: 3, today: 0, nextAt: null, done: 0, failed: 0, favors: {} };
    const npc = sim.state.npcs[0]!;
    sim.state.quests.active.push({ id: 1, npcId: npc.id, item: 'madera', qty: 3, startedAt: sim.state.time, endsAt: sim.state.time + 600, reward: [{ id: 'cuerda', qty: 2 }], mood: 12, say: '¿Me traes madera?' });
    for (const inv of [sim.state.player.inventory, ...sim.state.ship.modules.map((m) => m.inventory)]) if (inv) for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i]?.id === 'madera') inv.slots[i] = null;
    return { sim, npc };
  };

  it('la ficha del habitante enseña su encargo con «Entregar» (activo solo si hay lo pedido)', () => {
    const { sim, npc } = withQuest();
    const { env, toasts } = fakeEnv(sim);
    let view = renderNpc(env, npc.id);
    expect(vtext(view)).toContain('Encargo');
    expect(vtext(view)).toContain('0/3');
    let btn = findByClass(view, 'q-deliver')[0]!;
    expect(btn).toBeTruthy();
    expect((btn.props as Record<string, unknown>)['disabled']).toBe(true);
    addItem(sim.state.player.inventory, 'madera', 3);
    view = renderNpc(env, npc.id);
    expect(vtext(view)).toContain('3/3');
    btn = findByClass(view, 'q-deliver')[0]!;
    expect((btn.props as Record<string, unknown>)['disabled']).toBe(false);
    ((btn.props as Record<string, unknown>)['onclick'] as (e: unknown) => void)({ stopPropagation: () => {} });
    expect(toasts.at(-1)?.text).toMatch(/^¡Encargo cumplido!/);
    expect(sim.quests()).toHaveLength(0);
    // Sin encargo: queda el aprecio ganado (un corazón lleno en la placa), sin párrafos ni botón.
    const after = renderNpc(env, npc.id);
    expect(findByClass(after, 'hrt').filter((n) => String(n.props?.['class']).split(' ').includes('on'))).toHaveLength(1);
    expect(findByClass(after, 'q-deliver')).toHaveLength(0);
  });

  it('el HUD pinta una ficha por encargo (0/3, inicial y tiempo) y celebra el cumplido con un rótulo', () => {
    const { sim, npc } = withQuest();
    const ctx = { sim, bus: sim.bus, settings: { tutorial: false }, mode: 'play' };
    const hud = new Hud(new FElement('div') as unknown as HTMLElement, ctx as never);
    hud.update(0.1, { panelOpen: false, menuOpen: false });
    const el = hud.el as unknown as FElement;
    expect(el.textContent).toContain('0/3');
    expect(el.textContent).toContain(npc.name.slice(0, 1));
    expect(el.textContent).toMatch(/10h/);
    addItem(sim.state.player.inventory, 'madera', 3);
    expect(sim.deliverQuest(1).ok).toBe(true);
    hud.update(0.1, { panelOpen: false, menuOpen: false });
    expect(el.textContent).toContain('¡Encargo cumplido!');
    expect(el.textContent).toContain('+2 Cuerda');
    // El aviso del diario no se duplica como titular (lo celebra el rótulo).
    expect(toastHeadline('¡Encargo cumplido! +2 Cuerda')).toBeNull();
    expect(toastHeadline('Encargo perdido: 3× Madera (Marina)')?.title).toBe('Encargo perdido');
  });

  it('un encargo nuevo sale como titular corto «Encargo de …»', () => {
    const sim = newSim();
    sim.state.time = 2 * 1440 + 9 * 60;
    const ctx = { sim, bus: sim.bus, settings: { tutorial: false }, mode: 'play' };
    const hud = new Hud(new FElement('div') as unknown as HTMLElement, ctx as never);
    const q = sim.offerQuest(sim.state.npcs[0]!.id);
    expect(q).toBeTruthy();
    const toasts = (hud as unknown as { toasts: ToastEntry[] }).toasts;
    expect(toasts.at(-1)?.text).toBe(`Encargo de ${sim.state.npcs[0]!.name}`);
  });
});

/* ------------------------------------------------------------------ */
/* Paneles de juego (ola 1): marco, cursor, fichas y materiales        */
/* ------------------------------------------------------------------ */

describe('paneles de juego: cursor, fichas y materiales', () => {
  it('el cursor salta a la opción más cercana en cada dirección y se queda quieto en el borde', () => {
    // Rejilla 3×2 de ranuras (centros) y un botón ancho debajo.
    const items = [
      { el: 'a', x: 0, y: 0 },
      { el: 'b', x: 60, y: 0 },
      { el: 'c', x: 120, y: 0 },
      { el: 'd', x: 0, y: 60 },
      { el: 'e', x: 60, y: 60 },
      { el: 'f', x: 120, y: 60 },
      { el: 'btn', x: 100, y: 140 },
    ];
    // Cajas de 50×50 alrededor de cada centro (el botón, más ancho).
    const box = (i: { el: string; x: number; y: number }) => ({ el: i.el, l: i.x - (i.el === 'btn' ? 60 : 25), r: i.x + (i.el === 'btn' ? 60 : 25), t: i.y - 25, b: i.y + 25 });
    const at = (id: string) => box(items.find((i) => i.el === id)!);
    const others = (id: string) => items.filter((i) => i.el !== id).map(box);
    expect(nextInDirection(at('a'), { dx: 1, dy: 0 }, others('a'))).toBe('b');
    expect(nextInDirection(at('b'), { dx: 0, dy: 1 }, others('b'))).toBe('e');
    expect(nextInDirection(at('e'), { dx: 0, dy: 1 }, others('e'))).toBe('btn');
    expect(nextInDirection(at('btn'), { dx: 0, dy: -1 }, others('btn'))).toBe('f');
    expect(nextInDirection(at('c'), { dx: 1, dy: 0 }, others('c'))).toBeNull();
    expect(nextInDirection(at('a'), { dx: 0, dy: -1 }, others('a'))).toBeNull();
    // Lo que se aparta del eje pesa más que la distancia: de «d» a la derecha va a «e», no a «b».
    expect(nextInDirection(at('d'), { dx: 1, dy: 0 }, others('d'))).toBe('e');
    // Solo cuenta lo que queda del todo a ese lado: una lista a la izquierda con chapitas encima
    // (que asoman a la derecha de su centro) lleva a la derecha a la ficha, no a las chapitas.
    const list = { el: 'fila', l: 0, r: 260, t: 100, b: 140 };
    const chips = [0, 1, 2].map((k) => ({ el: `chip${k}`, l: 150 + k * 45, r: 190 + k * 45, t: 20, b: 50 }));
    const action = { el: 'fabricar', l: 300, r: 450, t: 180, b: 230 };
    expect(nextInDirection(list, { dx: 1, dy: 0 }, [...chips, action])).toBe('fabricar');
    expect(nextInDirection(list, { dx: 0, dy: -1 }, [...chips, action])).toMatch(/^chip/);
    // El cursor recorre ranuras, recetas y botones del cuerpo y del pie (no las pestañas: Q/E).
    expect(PANEL_NAV_SEL).toContain('.inv-slot');
    expect(PANEL_NAV_SEL).toContain('.rc-row');
    expect(PANEL_NAV_SEL).toContain('.pn-foot .btn');
    expect(PANEL_NAV_SEL).not.toContain('.tab');
  });

  it('ficha de receta: dibujo grande, tiempo con icono e ingredientes con contador verde o rojo', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const r = RECIPES['cana'] ?? Object.values(RECIPES)[0]!;
    const view = recipeDetail(env, r, null, null);
    expect(findByClass(view, 'rd-hero').length).toBe(1);
    expect(findByClass(view, 'rd-ico').length).toBe(1);
    // Sin el rótulo «Ingredientes»: los dibujos con su cifra lo dicen solos.
    expect(vtext(view)).not.toContain('Ingredientes');
    const ings = findByClass(view, 'ing');
    expect(ings.length).toBe(Object.keys(r.inputs).length);
    for (const ing of ings) {
      expect(findByClass(ing, 'ing-count').length).toBe(1);
      expect(String(ing.props['class'])).toMatch(/\b(ok|short)\b/);
      // El detalle (tienes/necesitas y almacenes), al pasar el ratón.
      expect(String(ing.props['title'])).toMatch(/tienes \d+ de \d+/);
    }
    // Con todo de sobra, todos en verde; sin nada, en rojo.
    for (const id of Object.keys(r.inputs)) addItem(sim.state.player.inventory, id, 99);
    expect(findByClass(recipeDetail(env, r, null, null), 'short').length).toBe(0);
    sim.state.player.inventory.slots.fill(null);
    for (const m of sim.state.ship.modules) m.inventory?.slots.fill(null);
    expect(findByClass(recipeDetail(env, r, null, null), 'ok').length).toBe(0);
  });

  it('fabricar con éxito suena a «aceptar»; si falla, no (el error lo pone la interfaz)', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const heard: string[] = [];
    sim.bus.on('sfx', (e) => heard.push(e.name));
    craftFeedback(env, null, 'cuerda', false, '.nada');
    expect(heard).toEqual([]);
    craftFeedback(env, null, 'cuerda', true, '.nada');
    expect(heard).toEqual(['ui_ok']);
  });

  it('ranuras: el dibujo lleva clave por objeto y la cifra por cantidad (pop y rebote al cambiar)', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const a = slotNode(env, { ref: PLAYER, index: 3, stack: { id: 'madera', qty: 4 } });
    const b = slotNode(env, { ref: PLAYER, index: 3, stack: { id: 'madera', qty: 5 } });
    const c = slotNode(env, { ref: PLAYER, index: 3, stack: { id: 'cuerda', qty: 5 } });
    const ico = (n: VNode) => findByClass(n, 'ico')[0]!;
    const qty = (n: VNode) => findByClass(n, 'qty')[0]!;
    expect(ico(a).key).toBe(ico(b).key);
    expect(ico(b).key).not.toBe(ico(c).key);
    expect(qty(a).key).not.toBe(qty(b).key);
    expect(qty(b).key).toBe(qty(c).key);
    // Orden de aparición al montar (escalonado).
    expect(String(a.props['style'])).toBe('--i:3');
  });

  it('Objetos: ficha del objeto sin párrafos, franja de estado con iconos y material por pestaña', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    env.ps.tab = 'objetos';
    let view = renderInventory(env);
    expect(view.cls).toContain('inv-tab-objetos');
    // Al abrir, la ficha enseña lo que llevas en la mano (nunca una hoja en blanco).
    const inHand = sim.state.player.inventory.slots[sim.state.player.hotbar]!;
    expect(findByClass(view, 'it-none').length).toBe(0);
    expect(vtext(findByClass(view, 'it-detail')[0])).toContain(ITEMS[inHand.id]!.name);
    expect(findByClass(view, 'inv-bottom').length).toBe(1);
    const pills = findByClass(view, 'nt-row');
    expect(pills.length).toBe(5);
    for (const p of pills) expect(String(p.props['aria-label'])).toMatch(/^(Salud|Hambre|Sed|Energía|Calor): \d+$/);
    // Con un objeto elegido: dibujo grande que flota, nombre y la descripción solo al pasar el ratón.
    const i = sim.state.player.inventory.slots.findIndex((x) => !!x);
    env.ps.sel = i;
    view = renderInventory(env);
    const def = ITEMS[sim.state.player.inventory.slots[i]!.id]!;
    const hero = findByClass(view, 'it-hero')[0]!;
    expect(String(hero.props['title'])).toContain(def.desc);
    expect(findByClass(view, 'it-desc').length).toBe(0);
    expect(vtext(view)).toContain(def.name);
    env.ps.tab = 'fabricar';
    expect(renderInventory(env).cls).toContain('inv-tab-fabricar');
  });

  it('Fabricar: marcapáginas de mesa con icono; el nombre, solo en la elegida', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    env.ps.tab = 'fabricar';
    const view = renderInventory(env);
    const segs = findByClass(view, 'seg-btn');
    expect(segs.length).toBe(5);
    const active = segs.filter((n) => String(n.props['class']).includes('active'));
    expect(active.length).toBe(1);
    expect(vtext(active[0])).toContain('A mano');
    for (const n of segs) expect(String(n.props['aria-label'])).toBeTruthy();
    expect(segs.filter((n) => vtext(n).includes('Banco de trabajo')).length).toBe(0);
  });

  it('banco: «Fabricar» sin material se puede pulsar, suena el «no» y no encarga nada (la burbuja enseña lo que falta)', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const banco = mod(sim, 'banco_trabajo');
    for (const i of [sim.state.player.inventory, ...sim.state.ship.modules.map((m) => m.inventory)]) if (i) i.slots.fill(null);
    const sfx: string[] = [];
    sim.bus.on('sfx', (e: { name: string }) => void sfx.push(e.name));
    const go = findByClass(renderStation(env, banco.id), 'wb-go')[0]!;
    // Gris (clase y aria), pero no `disabled`: un botón apagado del navegador se tragaría el clic.
    expect(String(go.props['class']).split(' ')).toContain('off');
    expect(go.props['aria-disabled']).toBe('true');
    expect(go.props['disabled']).toBeFalsy();
    const before = banco.queue.length;
    (go.props['onclick'] as (e: unknown) => void)({ stopPropagation() {}, currentTarget: null });
    expect(sfx).toContain('ui_error');
    expect(banco.queue.length).toBe(before);
    // Con el material, el mismo botón fabrica.
    addItem(sim.state.player.inventory, 'madera', 20);
    addItem(sim.state.player.inventory, 'cuerda', 10);
    const on = findByClass(renderStation(env, banco.id), 'wb-go')[0]!;
    expect(on.props['aria-disabled']).toBe('false');
    expect(String(on.props['class']).split(' ')).not.toContain('off');
  });

  it('estaciones: clase por tipo de módulo (material) y fogón dibujado que se enciende', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const coc = mod(sim, 'cocina');
    const view = renderStation(env, coc.id)!;
    expect(view.cls).toContain('st-cocina');
    // Cocinar ×1 sigue siendo la acción principal (la escena primer-dia la pulsa por su texto).
    expect(vtext(view)).toContain('Cocinar ×1');
    // Vista rápida: un solo botón grande y el fogón en una línea (dibujo que se enciende).
    expect(findByClass(view, 'st-go').length).toBe(1);
    expect(view.cls).toContain('pn-quick');
    expect(findByClass(view, 'st-fuel-art').length).toBe(1);
    const fuel = findByClass(view, 'st-fuel')[0]!;
    expect(String(fuel.props['class'])).not.toContain('lit');
    coc.fuelBurn = 1;
    coc.powered = true;
    const lit = findByClass(renderStation(env, coc.id), 'st-fuel')[0]!;
    expect(String(lit.props['class'])).toContain('lit');
    // B7 (ronda 8, sin frases): sin madera en la mochila, la ficha de la leña sale en rojo con «0».
    const pinv = sim.state.player.inventory;
    pinv.slots = pinv.slots.map((x) => (x && (x.id === 'madera' || x.id === 'combustible') ? null : x));
    const noWood = renderStation(env, coc.id);
    const wood = findByClass(noWood, 'wb-wood')[0]!;
    expect(String(wood.props['class'])).toContain('short');
    expect(wood.props['data-act']).toBe('lena');
    expect(vtext(wood)).toContain('0');
    expect(vtext(noWood)).not.toContain('Sin madera ni bidones');
    // El fogón completo (ranuras y ×5) sigue en la vista de la despensa.
    env.ps.tab = 'despensa';
    expect(findByClass(renderStation(env, coc.id), 'fuel-art').length).toBe(1);
    env.ps.tab = 'fabricar';
    const ban = mod(sim, 'banco_trabajo');
    expect(renderStation(env, ban.id)!.cls).toContain('st-banco_trabajo');
  });

  it('almacén: la «?» de los controles va junto a «Guardar todo», no suelta al pie del panel', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const alm = mod(sim, 'almacen');
    const view = renderStation(env, alm.id)!;
    expect(findByClass(view, 'help-line').length).toBe(0);
    const rows = findByClass(view, 'xfer-actions');
    const store = rows.find((r) => vtext(r).includes('Guardar todo'))!;
    expect(store).toBeTruthy();
    const tip = findByClass(store, 'help-tip')[0]!;
    expect(String(tip.props['title'])).toContain('Clic der.');
  });
});

describe('foco: conversación con un habitante y carta náutica del timón', () => {
  /** Primer habitante a bordo y despierto (con la bienvenida de Marina ya dada: ver tests/bienvenida.test.ts). */
  const awakeNpc = (sim: Simulation) => {
    const n = sim.state.npcs.find((x) => x.awayUntil === null)!;
    n.activity = 'idle';
    if (sim.state.welcome) sim.state.welcome.stage = 'hecha';
    return n;
  };

  it('la conversación: opciones grandes numeradas, texto letra a letra (reloj inyectado) y teclas 1–9, flechas, Espacio y Esc', async () => {
    const npcMod = await import('../src/ui/panels/npc');
    let now = 1000;
    npcMod.setDialogClock(() => now);
    try {
      const sim = newSim();
      const npc = awakeNpc(sim);
      const { env } = fakeEnv(sim);
      let view = renderNpc(env, npc.id)!;
      expect(view.cls).toContain('pn-dlg');
      const labels = findByClass(view, 'dlg-lbl').map((n) => vtext(n));
      // «Ficha» pasa a «Sobre <nombre>» (sigue siendo la última opción).
      expect(labels).toEqual(expect.arrayContaining(['Charlar', 'Dar objeto', `Sobre ${npc.name}`]));
      // Cada opción lleva su número y la primera tiene el cursor de selección.
      expect(findByClass(view, 'dlg-num').map((n) => vtext(n))).toEqual(labels.map((_, i) => String(i + 1)));
      expect(String(findByClass(view, 'dlg-opt')[0]!.props['class'])).toContain('sel');
      // El texto aparece letra a letra: cada letra con su retraso, y la línea entera en el árbol.
      const st = npcMod.dialogState(env, npc);
      expect(st.text.length).toBeGreaterThan(3);
      expect(npcMod.lineDone(st, now)).toBe(false);
      expect(npcMod.visibleChars(st, now + npcMod.CHAR_MS * 5 + 1)).toBe(5);
      expect(findByClass(view, 'ch').length).toBe([...st.text].length);
      // Espacio completa la línea; con la línea completa, Espacio pasa a la siguiente (si hay).
      expect(npcMod.dialogKey(env, npc.id, 'Space')).toBe(true);
      expect(npcMod.lineDone(st, now)).toBe(true);
      // Flechas: el cursor salta entre las opciones (rejilla de 2 columnas).
      expect(npcMod.dialogKey(env, npc.id, 'ArrowRight')).toBe(true);
      expect(st.cursor).toBe(1);
      expect(npcMod.moveCursor(1, 3, 'ArrowRight')).toBe(2);
      expect(npcMod.moveCursor(2, 3, 'ArrowRight')).toBe(0);
      expect(npcMod.moveCursor(0, 3, 'ArrowDown')).toBe(2);
      // «2» = Dar objeto: aparece la bandeja con la mochila.
      const darIdx = labels.indexOf('Dar objeto');
      expect(npcMod.dialogKey(env, npc.id, `Digit${darIdx + 1}`)).toBe(true);
      expect(env.ps.giving).toBe(true);
      view = renderNpc(env, npc.id)!;
      expect(findByClass(view, 'dlg-give')).toHaveLength(1);
      expect(vtext(view)).toContain(`¿Qué le das a ${npc.name}?`);
      // La última opción es la Ficha: carné de tripulante; Esc vuelve a la charla.
      expect(npcMod.dialogKey(env, npc.id, `Digit${labels.length}`)).toBe(true);
      expect(env.ps.tab).toBe('ficha');
      view = renderNpc(env, npc.id)!;
      expect(findByClass(view, 'id-card')).toHaveLength(1);
      expect(findByClass(view, 'polaroid')).toHaveLength(1);
      expect(findByClass(view, 'stamp').length).toBeGreaterThan(0);
      expect(vtext(view)).toContain('Puesto');
      expect(npcMod.dialogKey(env, npc.id, 'Digit1')).toBe(false);
      expect(npcMod.dialogKey(env, npc.id, 'Escape')).toBe(true);
      expect(env.ps.tab).toBeUndefined();
      // Un número sin opción no hace nada.
      expect(npcMod.dialogKey(env, npc.id, 'Digit9')).toBe(false);
    } finally {
      npcMod.setDialogClock();
    }
  });

  it('cada gatito tiene su tono de voz y la carita/corazones de la placa siguen su ánimo y su aprecio', async () => {
    const npcMod = await import('../src/ui/panels/npc');
    const sim = newSim();
    const pitches = sim.state.npcs.map((n) => npcMod.voicePitch(n.id));
    for (const p of pitches) expect(p).toBeGreaterThanOrEqual(0.8), expect(p).toBeLessThanOrEqual(1.3);
    expect(npcMod.voicePitch(sim.state.npcs[0]!.id)).toBe(pitches[0]);
    if (pitches.length > 1) expect(new Set(pitches).size).toBeGreaterThan(1);
    expect(npcMod.moodFace(80).glyph).toBe('smile');
    expect(npcMod.moodFace(40).glyph).toBe('meh');
    expect(npcMod.moodFace(10).glyph).toBe('frown');
    const npc = awakeNpc(sim);
    const { env } = fakeEnv(sim);
    const view = renderNpc(env, npc.id)!;
    expect(findByClass(view, 'dlg-plate')).toHaveLength(1);
    expect(findByClass(view, 'hrt')).toHaveLength(5);
    expect(vtext(findByClass(view, 'dlg-plate')[0])).toContain(npc.name);
  });

  it('Charlar: la respuesta del gatito pasa a la caja de diálogo (lo que comenta por su cuenta no la interrumpe)', async () => {
    const npcMod = await import('../src/ui/panels/npc');
    const sim = newSim();
    const npc = awakeNpc(sim);
    const { env, toasts } = fakeEnv(sim);
    renderNpc(env, npc.id);
    const st = npcMod.dialogState(env, npc);
    const first = st.text;
    // Un comentario suyo (sin que el jugador haga nada) no cambia la caja.
    npc.say = { text: 'Hoy hace buen día.', until: sim.state.time + 30 };
    renderNpc(env, npc.id);
    expect(st.text).toBe(first);
    const chat = npcMod.dialogOptions(env, npc).findIndex((o) => o.id === 'charlar');
    // «Charlar» abre los temas (qué necesita, el mundo y su oficio) y «Volver»; elegir uno es charlar.
    expect(npcMod.dialogKey(env, npc.id, `Digit${chat + 1}`)).toBe(true);
    expect(st.topics).toBe(true);
    const topics = npcMod.dialogOptions(env, npc);
    expect(topics.map((o) => o.id)).toEqual(['tema:necesitas', 'tema:mundo', 'tema:oficio', 'volver']);
    expect(npcMod.dialogKey(env, npc.id, 'Digit3')).toBe(true);
    expect(toasts.at(-1)?.text).toMatch(/se anima con la charla/);
    const view = renderNpc(env, npc.id)!;
    expect(st.reply).toBe(npc.say!.text);
    expect(st.text).toBe(npc.say!.text);
    expect(vtext(findByClass(view, 'dlg-text')[0])).toBe(npc.say!.text);
  });

  it('curar desde la conversación (opción verde si llevas botiquín) y De expedición solo deja la Ficha', async () => {
    const npcMod = await import('../src/ui/panels/npc');
    const sim = newSim();
    const npc = awakeNpc(sim);
    npc.sick = true;
    const { env } = fakeEnv(sim);
    let opts = npcMod.dialogOptions(env, npc);
    const cure = opts.find((o) => o.id === 'curar')!;
    expect(cure.enabled).toBe(false);
    addItem(sim.state.player.inventory, 'botiquin', 1);
    opts = npcMod.dialogOptions(env, npc);
    expect(opts.find((o) => o.id === 'curar')!.enabled).toBe(true);
    expect(opts.find((o) => o.id === 'curar')!.tone).toBe('good');
    npc.awayUntil = sim.state.time + 600;
    expect(npcMod.dialogOptions(env, npc).map((o) => o.id)).toEqual(['ficha']);
  });

  it('carta: flechas señalan un rumbo, salta su ficha (temperatura y sello de olas) e Intro lo fija; clic en la región también', async () => {
    const helmMod = await import('../src/ui/panels/helm');
    const sim = newSim();
    const { env } = fakeEnv(sim);
    let view = renderHelm(env);
    expect(view.cls).toContain('pn-chart');
    // Pergamino con rosa de los vientos, monstruo marino, barco y niebla en lo desconocido.
    for (const cls of ['ch-paper', 'ch-rose', 'ch-monster', 'ch-ship', 'ch-fog']) expect(findByClass(view, cls).length, cls).toBeGreaterThan(0);
    // Instrumentos: corredera, regla del tramo, reloj y barómetro.
    for (const cls of ['ins-log', 'ins-leg', 'ins-clock', 'ins-baro']) expect(findByClass(view, cls), cls).toHaveLength(1);
    const opts = findByClass(view, 'option').filter((n) => n.tag === 'g');
    expect(opts.length).toBeGreaterThan(0);
    expect(findByClass(view, 'ch-pop')).toHaveLength(0);
    expect(helmMod.helmKey(env, 'ArrowRight')).toBe(true);
    const sel = helmMod.chartSelection(env)!;
    expect(sel).toBeTruthy();
    view = renderHelm(env);
    const pop = findByClass(view, 'ch-pop');
    expect(pop).toHaveLength(1);
    expect(vtext(pop[0])).toContain('Fijar rumbo');
    expect(vtext(pop[0])).toContain('°C');
    // Peligro: un sello de olas con una palabra corta, sin calaveras en fila.
    expect(findByClass(pop[0], 'ch-danger')).toHaveLength(1);
    expect(vtext(pop[0])).toMatch(/Tranquilo|Movido|Peligroso/);
    expect(helmMod.helmKey(env, 'Enter')).toBe(true);
    expect(sim.state.voyage.chosenNext).toBe(sel);
    expect(vtext(renderHelm(env))).toContain('Rumbo a');
    // Clic en otra región: se señala (y otro clic la suelta).
    const other = findByClass(renderHelm(env), 'option').find((n) => n.tag === 'g' && n.key !== sel) ?? opts[0]!;
    ((other.props['onclick'] as (e: unknown) => void) ?? (() => {}))({ stopPropagation: () => {} });
    expect(helmMod.chartSelection(env)).toBe(other.key);
    expect(helmMod.helmKey(env, 'Escape')).toBe(true);
    expect(helmMod.chartSelection(env)).toBeNull();
  });

  it('carta: sin rumbo elegido, una banderita «Piloto» en la región del piloto (sin píldora cortada)', async () => {
    const { routeOptions } = await import('../src/sim/voyage');
    const sim = newSim();
    const { env } = fakeEnv(sim);
    const v = sim.state.voyage;
    v.nextChoices = ['sargazos', 'archipielago'];
    v.chosenNext = null;
    let view = renderHelm(env);
    const flag = findByClass(view, 'ch-pilot-flag');
    expect(flag).toHaveLength(1);
    expect(flag[0]!.tag).toBe('g');
    expect(vtext(flag[0])).toBe('Piloto');
    expect(vtext(view)).not.toContain('Piloto:');
    expect(findByClass(view, 'ch-pilot')).toHaveLength(0);
    // Clavada junto a la región a la que seguiría el piloto.
    const auto = routeOptions(sim).find((o) => o.autopilot)!.id;
    const [fx, fy] = String(flag[0]!.props['transform']).match(/-?\d+(\.\d+)?/g)!.map(Number);
    expect(Math.abs(fx! - CHART_POS[auto]!.x)).toBeLessThanOrEqual(16);
    expect(Math.abs(fy! - CHART_POS[auto]!.y)).toBeLessThanOrEqual(6);
    // Con rumbo fijado ya no hay bandera.
    v.chosenNext = auto;
    view = renderHelm(env);
    expect(findByClass(view, 'ch-pilot-flag')).toHaveLength(0);
  });

  it('cartelito corto: debajo si encima taparía el título de su tarjeta (ficha de mejora)', async () => {
    const { coversCardTitle } = await import('../src/ui/tooltip');
    const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height });
    const title = { getBoundingClientRect: () => rect(100, 100, 200, 24), contains: () => false };
    const card = { querySelectorAll: () => [title] };
    const anchor = { closest: () => card, contains: (n: unknown) => n === anchor };
    // Encima del ancla, justo donde está la cabecera de la ficha: choca.
    expect(coversCardTitle(anchor as never, { left: 120, top: 96, right: 260, bottom: 126 })).toBe(true);
    // Más abajo (o fuera de una tarjeta): no choca.
    expect(coversCardTitle(anchor as never, { left: 120, top: 140, right: 260, bottom: 170 })).toBe(false);
    expect(coversCardTitle({ closest: () => null } as never, { left: 120, top: 96, right: 260, bottom: 126 })).toBe(false);
  });

  it('carta: los avistamientos son notas clavadas con sus decisiones (Detenerse a rescatar)', () => {
    const sim = newSim();
    const ev = startEvent(sim, 'naufragio');
    expect(ev).not.toBeNull();
    const { env } = fakeEnv(sim);
    const view = renderHelm(env);
    const notes = findByClass(view, 'ch-note');
    expect(notes.length).toBeGreaterThan(0);
    const t = vtext(notes);
    expect(t).toContain(ev!.title);
    expect(t).toMatch(/Detenerse a rescatar/);
  });
});

describe('foco: todo con teclado en la Ficha y en la carta', () => {
  it('Ficha: flechas recorren volver, puestos, relaciones y Adiós; Intro cambia el puesto', async () => {
    const npcMod = await import('../src/ui/panels/npc');
    const sim = newSim();
    const npc = sim.state.npcs.find((x) => x.awayUntil === null)!;
    const { env, toasts } = fakeEnv(sim);
    env.ps.tab = 'ficha';
    renderNpc(env, npc.id);
    const keys = npcMod.fichaKeys(env, npc);
    expect(keys[0]).toBe('back');
    expect(keys.at(-1)).toBe('bye');
    const other = keys.find((k) => k.startsWith('role:') && k !== `role:${npc.role}`)!;
    let guard = 0;
    while (npcMod.dialogState(env, npc).fsel !== other && guard++ < 40) expect(npcMod.dialogKey(env, npc.id, 'ArrowRight')).toBe(true);
    const view = renderNpc(env, npc.id)!;
    expect(findByClass(view, 'role').some((n) => String(n.props['class']).split(' ').includes('sel'))).toBe(true);
    expect(npcMod.dialogKey(env, npc.id, 'Enter')).toBe(true);
    expect(npc.role).toBe(other.slice(5));
    expect(toasts.length).toBeGreaterThan(0);
    // Esc vuelve a la charla.
    expect(npcMod.dialogKey(env, npc.id, 'Escape')).toBe(true);
    expect(env.ps.tab).toBeUndefined();
  });

  it('carta: las flechas pasan de los rumbos a los botones de las notas e Intro decide (Detenerse a rescatar)', async () => {
    const helmMod = await import('../src/ui/panels/helm');
    const sim = newSim();
    const ev = startEvent(sim, 'naufragio')!;
    const { env } = fakeEnv(sim);
    renderHelm(env);
    const items = helmMod.helmItems(env);
    const want = `ev:${ev.id}:rescatar`;
    expect(items).toContain(want);
    let guard = 0;
    while (guard++ < 30) {
      helmMod.helmKey(env, 'ArrowRight');
      const view = renderHelm(env);
      if (findByClass(view, 'sel').some((n) => n.tag === 'button' && vtext(n).startsWith('Detenerse a rescatar'))) break;
    }
    expect(guard).toBeLessThan(30);
    expect(helmMod.helmKey(env, 'Enter')).toBe(true);
    expect(sim.state.voyage.anchoredUntil).not.toBeNull();
  });
});

describe('interfaz de juego, ola 2: diario, lo terminado, intro y portada', () => {
  it('diario manuscrito: fechas del barco, sin «hace…», sellos solo de lo conseguido y sin barra de consejos', () => {
    const sim = newSim();
    const { env } = fakeEnv(sim);
    env.ps.tab = 'diario';
    const t = vtext(renderInventory(env));
    expect(t).toMatch(/Día 1/);
    expect(t).not.toMatch(/hace \d+ min/);
    expect(t).not.toMatch(/aprendidos/);
    // B6: el primer día no hay sello «Días 0» (ni ninguna casilla a cero).
    expect(diaryStamps(env)).toEqual([]);
    expect(findByClass(renderInventory(env), 'stamp')).toHaveLength(0);
    sim.state.player.stats.daysSurvived = 2;
    sim.state.player.stats.fishCaught = 3;
    const stamps = diaryStamps(env);
    expect(stamps.map((x) => x.key)).toEqual(['dias', 'peces']);
    expect(findByClass(renderInventory(env), 'stamp')).toHaveLength(2);
    // Las entradas van por día con la hora del barco.
    expect(findByClass(renderInventory(env), 'diary-date').length).toBeGreaterThan(0);
    // Sin líneas de servicio: el guardado no es parte de la travesía.
    sim.state.log.push({ at: sim.state.log.at(-1)?.at ?? 0, text: 'Partida guardada automáticamente', kind: 'info' });
    expect(vtext(renderInventory(env))).not.toMatch(/Partida guardada/);
  });

  it('con el panel delante, «En cola en…» no se anuncia (salvo si hay matiz o falla)', () => {
    expect(quietQueued({ ok: true, msg: 'En cola en el banco de trabajo: Martillo' })).toEqual({ ok: true });
    expect(quietQueued({ ok: true, msg: 'En cola en la cocina: Pescado asado ×3 (solo alcanzaba para 3)' }).msg).toMatch(/solo alcanzaba/);
    expect(quietQueued({ ok: false, msg: 'Faltan: 2 Madera' })).toEqual({ ok: false, msg: 'Faltan: 2 Madera' });
  });

  it('lo terminado en una estación se reconoce para saltar a la vista en grande', () => {
    expect(craftReady('Caña de pescar lista en el banco de trabajo')).toEqual({ itemId: 'cana', name: 'Caña de pescar', where: 'En la bandeja' });
    expect(craftReady('Pescado asado listo en la cocina')?.where).toBe('En la despensa');
    expect(craftReady('Pescado asado listo en la cocina (bandeja llena: se ha guardado en el almacén)')?.where).toBe('En el almacén');
    expect(craftReady('Cosecha lista en el huerto: Patata')).toBeNull();
    expect(craftReady('¡Fuego en la cocina!')).toBeNull();
  });

  it('intro: tormenta que amaina, nublado y vuelta al tiempo real; los gatitos vuelven a su sitio', () => {
    const sim = newSim();
    const w = sim.state.weather;
    const real = weatherLook(w);
    expect(introWeather(0, 0, real)).toEqual(STORM_LOOK);
    expect(introWeather(0, 1, real).rain).toBeLessThan(STORM_LOOK.rain);
    expect(introWeather(1, 1, real)).toEqual(OVERCAST_LOOK);
    expect(introWeather(4, 1, real)).toEqual(mixLook(OVERCAST_LOOK, real, 1));
    applyWeatherLook(w, STORM_LOOK);
    expect(w.rain).toBe(STORM_LOOK.rain);
    applyWeatherLook(w, real);
    expect(weatherLook(w)).toEqual(real);
    // El corro: juntos y de cara a la cámara; al acabar, cada uno exactamente donde estaba.
    const before = JSON.stringify(sim.state.npcs);
    const g = groupSpot(sim, 6);
    expect(g).not.toBeNull();
    const cam = { x: g!.spot.x + g!.dir.x * 5, z: g!.spot.z + g!.dir.z * 5 };
    const staged = stageCats(sim, g!.spot, cam);
    for (const n of sim.state.npcs) {
      expect(Math.hypot(n.pos.x - g!.spot.x, n.pos.z - g!.spot.z)).toBeLessThan(2.5);
      expect(n.activity).toBe('idle');
    }
    unstageCats(staged);
    expect(JSON.stringify(sim.state.npcs)).toBe(before);
  });
});

describe('ola6: diario corto', () => {
  it('diaryShort deja las entradas en pocas palabras (también las de partidas viejas)', () => {
    expect(diaryShort('Obra iniciada: Camarote (40 min; ayuda con el martillo para acabar antes)')).toBe('Camarote en obra');
    expect(diaryShort('Mejora iniciada: Almacén con altillo (1 h). Mientras dura la obra se puede seguir usando')).toBe('Almacén con altillo en obra');
    expect(diaryShort('Caña de pescar lista en el banco de trabajo (a la barra · 6)')).toBe('Caña de pescar lista');
    expect(diaryShort('Ampliación del casco iniciada (2 h; ayuda con el martillo en la proa)')).toBe('Ampliación del casco iniciada');
    expect(diaryShort('Camarote en obra')).toBe('Camarote en obra');
  });

  it('el diario de una partida nueva arranca con entradas cortas (3 a 6 palabras)', () => {
    const st = createNewGame(1);
    for (const e of st.log) {
      const words = diaryShort(e.text).split(/\s+/).filter(Boolean).length;
      expect(words, e.text).toBeGreaterThanOrEqual(3);
      expect(words, e.text).toBeLessThanOrEqual(6);
    }
  });
});
