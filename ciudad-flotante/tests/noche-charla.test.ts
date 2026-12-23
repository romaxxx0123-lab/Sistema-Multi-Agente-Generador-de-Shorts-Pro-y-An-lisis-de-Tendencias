/**
 * Ola 6 · noche-charla: la cama avisa de la sed, el despertar por sed habla poco, quien te pide algo
 * («!») gana al mueble al apuntar y no se para pegado a una estación, y un mismo hecho no sale en
 * dos avisos casi iguales.
 */
import { describe, expect, it } from 'vitest';
import { propPrompt } from '../src/game/tools/prompts';
import { callerNearRay, CALLER_RAY_DIST, scanFocus, type Aim } from '../src/game/tools/targets';
import { INTERACT_RANGE } from '../src/sim/constants';
import { createNewGame } from '../src/sim/newGame';
import { SLEEP_THIRST_WARN, WAKE_THIRST_TEXT } from '../src/sim/needs';
import type { PropInstance } from '../src/sim/ship';
import { Simulation } from '../src/sim/Simulation';
import { CALLOUT } from '../src/sim/tutorial';
import type { NpcState } from '../src/sim/types';
import { EVENT_HEADLINE, toastHeadline } from '../src/ui/hud';
import { factKey, ToastLane, type ToastEntry } from '../src/ui/lane';

type V = { x: number; y: number; z: number };
const norm = (v: V): V => {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

describe('la cama avisa de la sed (sin impedir dormir)', () => {
  /** Una cama que el jugador puede usar ahora, con el jugador delante. */
  function bedSim(): { sim: Simulation; prop: PropInstance } {
    const sim = new Simulation(createNewGame(1));
    const n = sim.state.player.needs;
    n.energy = 30;
    n.hunger = 90;
    n.thirst = 90;
    for (const prop of sim.layout.props) {
      if (prop.interact !== 'dormir') continue;
      const sp = sim.nav.standPoint(prop) ?? { x: prop.x, y: prop.y, z: prop.z };
      sim.state.player.pos = { ...sp };
      const p = propPrompt(sim, prop);
      if (p && !p.disabled) return { sim, prop };
    }
    throw new Error('sin cama libre');
  }

  it(`con sed por debajo de ${SLEEP_THIRST_WARN}: «Dormir · Bebe antes», y se puede dormir igual`, () => {
    const { sim, prop } = bedSim();
    expect(propPrompt(sim, prop)?.sub ?? '').not.toContain('Bebe antes');
    sim.state.player.needs.thirst = SLEEP_THIRST_WARN - 5;
    const p = propPrompt(sim, prop)!;
    expect(p.text).toBe('Dormir');
    expect(p.sub).toBe('Bebe antes');
    expect(p.disabled).toBe(false);
    expect(p.sub!.split(/\s+/).length).toBeLessThanOrEqual(3);
    // Con la sed justo en el aviso, ya no insiste.
    sim.state.player.needs.thirst = SLEEP_THIRST_WARN;
    expect(propPrompt(sim, prop)?.sub ?? '').not.toContain('Bebe antes');
  });

  it('el despertar por sed es corto («¡Sed, bebe!») y el HUD lo enseña entero', () => {
    expect(WAKE_THIRST_TEXT).toBe('¡Sed, bebe!');
    expect(WAKE_THIRST_TEXT.split(/\s+/).length).toBeLessThanOrEqual(3);
    expect(toastHeadline(WAKE_THIRST_TEXT)?.title).toBe('¡Sed, bebe!');
  });
});

describe('quien te pide algo («!») gana al mueble al apuntar', () => {
  /** El jugador delante del banco, mirándolo, y Marina (con o sin «!») a su lado. */
  function benchScene(side: number, call: boolean): { sim: Simulation; aim: Aim; npc: NpcState; bench: PropInstance } {
    const sim = new Simulation(createNewGame(1));
    const bench = sim.layout.props.find((p) => p.interact === 'banco')!;
    const sp = sim.nav.standPoint(bench)!;
    sim.state.player.pos = { ...sp };
    const eye = { x: sp.x, y: sp.y + 1.5, z: sp.z };
    const dir = norm({ x: bench.x - eye.x, y: bench.y + 0.8 - eye.y, z: bench.z - eye.z });
    // A un lado de la línea de la mirada (perpendicular en planta).
    const px = -dir.z;
    const pz = dir.x;
    const pl = Math.hypot(px, pz) || 1;
    const npc = sim.state.npcs[0]!;
    npc.pos = { x: (sp.x + bench.x) / 2 + (px / pl) * side, y: sp.y, z: (sp.z + bench.z) / 2 + (pz / pl) * side };
    npc.activity = 'idle';
    npc.awayUntil = null;
    npc.say = call ? { text: CALLOUT, until: sim.state.time + 2 } : null;
    for (const o of sim.state.npcs) if (o !== npc) o.pos = { x: o.pos.x + 40, y: o.pos.y, z: o.pos.z + 40 };
    return { sim, aim: { sim, pos: sim.state.player.pos, eye, dir }, npc, bench };
  }

  it('sin «!», mirando al banco sale el banco; con «!» y cerca del rayo, el gatito (E Hablar)', () => {
    const a = benchScene(0.9, false);
    expect(scanFocus(a.aim)?.kind).toBe('prop');
    const b = benchScene(0.9, true);
    const f = scanFocus(b.aim);
    expect(f?.kind).toBe('npc');
    expect(f?.npc?.id).toBe(b.npc.id);
  });

  it(`lejos del rayo (más de ${CALLER_RAY_DIST} m) o fuera de la distancia de charla, manda el mueble`, () => {
    const far = benchScene(CALLER_RAY_DIST + 0.6, true);
    expect(callerNearRay(far.aim)).toBeNull();
    expect(scanFocus(far.aim)?.kind).toBe('prop');
    const c = benchScene(0.5, true);
    // Detrás del jugador (el rayo no va hacia él): no cuenta.
    expect(callerNearRay({ ...c.aim, dir: { x: -c.aim.dir.x, y: -c.aim.dir.y, z: -c.aim.dir.z } })).toBeNull();
    // Más allá de la distancia de charla.
    c.npc.pos = { x: c.aim.pos.x + c.aim.dir.x * (INTERACT_RANGE + 2), y: c.npc.pos.y, z: c.aim.pos.z + c.aim.dir.z * (INTERACT_RANGE + 2) };
    expect(callerNearRay(c.aim)).toBeNull();
  });

  it('el «!» que ya se apagó no roba el foco', () => {
    const b = benchScene(0.9, true);
    b.npc.say = { text: CALLOUT, until: b.sim.state.time - 1 };
    expect(scanFocus(b.aim)?.kind).toBe('prop');
  });
});

describe('un mismo hecho, un solo aviso', () => {
  const opts = { cap: 2, frozen: false };
  const toast = (id: number, text: string, kind: ToastEntry['kind'], glyph?: string): Omit<ToastEntry, 'count'> => ({ id, text, kind, born: 0, ttl: 6, ...(glyph ? { glyph } : {}) });

  it('«¡Estalla la tormenta!» y «¡Tormenta!» (y el estruendo al despertar) salen como uno', () => {
    const weather = toastHeadline('¡Estalla la tormenta! Ponte a cubierto y vigila el barco')!.title;
    const wake = toastHeadline('Te despierta el estruendo de la tormenta')!.title;
    expect(factKey(weather)).toBe('tormenta');
    expect(factKey(EVENT_HEADLINE['tormenta']!)).toBe('tormenta');
    expect(factKey(wake)).toBe('tormenta');
    const lane = new ToastLane();
    lane.push(toast(1, weather, 'danger'), 0, opts);
    lane.push(toast(2, EVENT_HEADLINE['tormenta']!, 'danger', 'storm'), 0, opts);
    lane.push(toast(3, wake, 'warn'), 0.1, opts);
    expect(lane.visible).toHaveLength(1);
    expect(lane.visible[0]!.count).toBe(1);
    expect(lane.visible[0]!.glyph).toBe('storm');
    expect(lane.queue).toHaveLength(0);
    // Lo que no es el mismo hecho sí sale: la tormenta amaina, el barómetro avisa.
    expect(factKey('La tormenta amaina')).toBeNull();
    expect(factKey('¡Tormenta en camino!')).toBeNull();
  });

  it('el fuego que salta y el que te despierta son el mismo aviso', () => {
    const wake = toastHeadline('¡Fuego a bordo! Te despiertas sobresaltado')!.title;
    expect(factKey(wake)).toBe('fuego');
    expect(factKey('¡Fuego en la cocina!')).toBe('fuego');
    expect(factKey('¡El fuego se extiende!')).toBeNull();
    const lane = new ToastLane();
    lane.push(toast(1, '¡Fuego en la cocina!', 'danger', 'fire'), 0, opts);
    lane.push(toast(2, wake, 'danger'), 0.2, opts);
    expect(lane.visible).toHaveLength(1);
    expect(lane.visible[0]!.text).toBe('¡Fuego en la cocina!');
    expect(lane.visible[0]!.count).toBe(1);
    // Dos fuegos distintos sí son dos avisos.
    lane.push(toast(3, '¡Fuego en el almacén!', 'danger', 'fire'), 0.3, opts);
    expect(lane.visible.map((x) => x.text)).toEqual(['¡Fuego en la cocina!', '¡Fuego en el almacén!']);
  });

  it('pasado el aviso, el mismo hecho otra vez vuelve a salir', () => {
    const lane = new ToastLane();
    lane.push(toast(1, '¡Tormenta!', 'danger'), 0, opts);
    lane.update(7, 7, opts);
    expect(lane.visible).toHaveLength(0);
    lane.push({ ...toast(2, '¡Estalla la tormenta!', 'danger'), born: 7 }, 7, opts);
    expect(lane.visible).toHaveLength(1);
  });
});
