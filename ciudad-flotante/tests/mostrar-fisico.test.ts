/**
 * Ronda 9 · «mostrar, no decir»: las acciones físicas que fallan A LA VISTA (área «físico»).
 *
 * - Gancho a un resto más allá del cabo (HOOK_RANGE < distancia ≤ HOOK_SCAN_RANGE): el garfio SE LANZA
 *   (mismo impulso y vuelo), cae corto a la distancia máxima del cabo en la línea del resto y siempre
 *   fuera del casco (chapoteo, onda), el cabo se tensa con un tironcito (`taut`), queda un aro tenue
 *   que marca el alcance y vuelve a la mano. Sin una palabra.
 * - Caña sin agua delante (lejos de la borda, mirando a cubierta): la caña se lanza igual y el corcho
 *   rebota en la cubierta o en la regala y vuelve. Sin una palabra.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { GameContext } from '../src/game/context';
import { ToolEffects } from '../src/game/tools/effects';
import type { ToolEnv } from '../src/game/tools/env';
import { DRY_REACH, dryCastPoint, FishingTool } from '../src/game/tools/fishing';
import { HOOK_SCAN_RANGE, HookTool, REACH_RING_R, shortLanding, TAUT_TIME } from '../src/game/tools/hook';
import { insideHullPlan, MARKER_HULL_GAP } from '../src/game/tools/hullView';
import type { DebrisTarget, RailInfo } from '../src/game/tools/targets';
import type { ViewModel } from '../src/game/tools/viewmodel';
import { BULWARK_H } from '../src/render/ship/hull';
import { HOOK_RANGE, LEVEL_H } from '../src/sim/constants';
import { hullBounds, spawnDebris } from '../src/sim/debris';
import { createNewGame } from '../src/sim/newGame';
import { Simulation } from '../src/sim/Simulation';
import type { AABB } from '../src/sim/ship';
import { Interaction } from '../src/game/Interaction';
import { lookDir, yawPitchTo } from '../src/game/tools/aim';
import { EYE_HEIGHT } from '../src/sim/physics';
import type { PromptInfo } from '../src/game/types';

/* ------------------------------------------------------------------ */
/* Gancho corto                                                        */
/* ------------------------------------------------------------------ */

interface Rig {
  env: ToolEnv;
  sim: Simulation;
  fx: ToolEffects;
  toasts: string[];
  sounds: string[];
  used: string[];
  collected: number[];
}

function rig(): Rig {
  const sim = new Simulation(createNewGame(1));
  sim.state.debris = [];
  sim.state.player.pos = { x: 4, y: 3.2, z: -6.8 };
  const toasts: string[] = [];
  const sounds: string[] = [];
  const used: string[] = [];
  const collected: number[] = [];
  (sim as unknown as { collectDebris: (id: number) => unknown }).collectDebris = (id: number) => {
    collected.push(id);
    return { ok: true, msg: 'ok' };
  };
  const fx = new ToolEffects(new THREE.Scene());
  const env: ToolEnv = {
    ctx: { sim, renderer: { worldRoot: new THREE.Group() } } as unknown as GameContext,
    vm: { play() {}, stop() {}, setPart() {}, kick() {} } as unknown as ViewModel,
    fx,
    handWorld: (_a, out) => out.set(4, 4.6, -7.2),
    shipToWorld: (x, y, z, out) => out.set(x, y, z),
    waterHeight: () => 0,
    sfx: (n) => {
      sounds.push(n);
    },
    toast: (t) => {
      toasts.push(t);
    },
    toolUsed: (tool, phase) => {
      used.push(`${tool}:${phase}`);
    },
  };
  return { env, sim, fx, toasts, sounds, used, collected };
}

/** Resto quieto a `dist` m del jugador, por su costado (babor) y algo hacia proa. */
function farDebris(sim: Simulation, dist: number, dx = 6): DebrisTarget {
  const p = sim.state.player.pos;
  const d = spawnDebris(sim, 'barril', { x: p.x + dx, z: p.z - Math.sqrt(dist * dist - dx * dx) }, { loot: [], lateral: 0, spin: 0 });
  d.vel.x = 0;
  d.vel.z = 0;
  return { debris: d, dist: Math.hypot(d.pos.x - p.x, d.pos.z - p.z), point: { x: d.pos.x, y: 0.25, z: d.pos.z } };
}

describe('[mostrar] el gancho a un resto fuera de alcance se lanza y cae corto', () => {
  it('lanza, cae a la distancia máxima del cabo en la línea del resto, fuera del casco, y vuelve a idle sin texto', () => {
    const r = rig();
    const t = farDebris(r.sim, 31);
    expect(t.dist).toBeGreaterThan(HOOK_RANGE);
    expect(t.dist).toBeLessThanOrEqual(HOOK_SCAN_RANGE);
    const h = new HookTool(r.env);
    expect(h.throwShort(t)).toBe(true);
    expect(h.phase).toBe('windup');
    expect(h.falling).toBe(true);
    const phases: string[] = [h.phase];
    let flewVisible = false;
    let ringSeen = false;
    let grapAtLand: THREE.Vector3 | null = null;
    let prompts = 0;
    for (let s = 0; s < 6 && h.busy; s += 1 / 60) {
      const was = h.phase;
      h.update(1 / 60);
      h.late(1 / 60);
      if (h.prompt) prompts++;
      if (h.phase !== phases[phases.length - 1]) phases.push(h.phase);
      if (h.phase === 'flying' && r.fx.grapnel.visible && r.fx.hookRope.visible) flewVisible = true;
      if (r.fx.reach.visible) ringSeen = true;
      if (was === 'flying' && h.phase === 'taut') grapAtLand = r.fx.grapnel.position.clone();
    }
    expect(phases).toEqual(['windup', 'flying', 'taut', 'retract', 'idle']);
    expect(flewVisible).toBe(true);
    // Ni un aviso en el carril ni en la pista de acción durante todo el tiro.
    expect(r.toasts).toEqual([]);
    expect(prompts).toBe(0);
    expect(r.collected).toEqual([]);
    // Punto de caída: a HOOK_RANGE m del jugador (en planta), en la recta hacia el resto, fuera del casco.
    const land = h.lastShort!;
    expect(land).toBeTruthy();
    const p = r.sim.state.player.pos;
    expect(land.dist).toBeCloseTo(HOOK_RANGE, 1);
    const ux = (t.debris.pos.x - p.x) / t.dist;
    const uz = (t.debris.pos.z - p.z) / t.dist;
    const cross = Math.abs((land.x - p.x) * uz - (land.z - p.z) * ux);
    expect(cross).toBeLessThan(0.05);
    expect(insideHullPlan(hullBounds(r.sim), land.x, land.z, MARKER_HULL_GAP + REACH_RING_R)).toBe(false);
    // El garfio cayó ahí (chapoteo y onda), con un tironcito y el aro tenue del alcance, que se apaga.
    expect(grapAtLand).toBeTruthy();
    expect(Math.hypot(grapAtLand!.x - land.x, grapAtLand!.z - land.z)).toBeLessThan(0.1);
    expect(r.sounds).toContain('gancho');
    expect(r.sounds).toContain('chapoteo');
    expect(r.sounds).toContain('tirar_cabo');
    expect(r.used).toContain('gancho:fail');
    expect(ringSeen).toBe(true);
    expect(r.fx.reach.visible).toBe(false);
    expect(r.fx.grapnel.visible).toBe(false);
    expect(h.falling).toBe(false);
  });

  it('el cabo se tensa en el aire (sin comba) y el garfio da un tirón hacia la borda', () => {
    const r = rig();
    const t = farDebris(r.sim, 28, 2);
    const h = new HookTool(r.env);
    h.throwShort(t);
    for (let s = 0; s < 4 && h.phase !== 'taut'; s += 1 / 60) {
      h.update(1 / 60);
      h.late(1 / 60);
    }
    expect(h.phase).toBe('taut');
    const land = h.lastShort!;
    const p = r.sim.state.player.pos;
    let minDist = Infinity;
    for (let s = 0; s < TAUT_TIME && h.phase === 'taut'; s += 1 / 60) {
      h.update(1 / 60);
      h.late(1 / 60);
      minDist = Math.min(minDist, Math.hypot(r.fx.grapnel.position.x - p.x, r.fx.grapnel.position.z - p.z));
    }
    // El tirón lo arrastra hacia ti un palmo (pero sigue en el agua, lejos del casco).
    expect(minDist).toBeLessThan(land.dist - 0.3);
    expect(minDist).toBeGreaterThan(land.dist - 1.2);
    expect(h.phase).toBe('retract');
  });

  it('shortLanding: nunca dentro del barco; sin salida por el cabo, null (la mira tiembla)', () => {
    const sim = new Simulation(createNewGame(1));
    const b = hullBounds(sim);
    // Desde la borda de babor, a un resto lejano de ese costado: en la recta, a HOOK_RANGE m.
    const a = shortLanding(b, { x: 4, z: -6.8 }, { x: 10, z: -38 })!;
    expect(Math.hypot(a.x - 4, a.z + 6.8)).toBeCloseTo(HOOK_RANGE, 3);
    expect(insideHullPlan(b, a.x, a.z, MARKER_HULL_GAP)).toBe(false);
    // Desde el centro de la cubierta hacia un costado lejano: a HOOK_RANGE m, fuera de la huella.
    const c = shortLanding(b, { x: 0, z: 0 }, { x: 3, z: -40 })!;
    expect(c).toBeTruthy();
    expect(Math.hypot(c.x, c.z)).toBeCloseTo(HOOK_RANGE, 3);
    expect(insideHullPlan(b, c.x, c.z, MARKER_HULL_GAP)).toBe(false);
    // Desde el centro hacia proa: a 24 m aún se está sobre la cuña de proa; no hay caída válida.
    expect(shortLanding(b, { x: 0, z: 0 }, { x: 60, z: 0 })).toBeNull();
    // Desde la popa a lo largo del barco hasta más allá de la proa: a 24 m caería en cubierta y para
    // salir del casco habría que pasar del cabo.
    expect(shortLanding(b, { x: b.sternX + 1, z: -2 }, { x: b.bowX + 40, z: -2 })).toBeNull();
    // Datos no finitos o el resto encima: null.
    expect(shortLanding(b, { x: Number.NaN, z: 0 }, { x: 30, z: 0 })).toBeNull();
    expect(shortLanding(b, { x: 4, z: -30 }, { x: 4, z: -30 })).toBeNull();
  });

  it('bajo techo: el garfio sale, da en la tabla con un «toc» y vuelve, sin agua ni texto', () => {
    const r = rig();
    const h = new HookTool(r.env);
    expect(h.throwDry({ x: 4, y: 3.23, z: -4.4 })).toBe(true);
    const phases: string[] = [h.phase];
    for (let s = 0; s < 4 && h.busy; s += 1 / 60) {
      h.update(1 / 60);
      h.late(1 / 60);
      expect(h.prompt).toBeNull();
      if (h.phase !== phases[phases.length - 1]) phases.push(h.phase);
    }
    expect(phases).toEqual(['windup', 'flying', 'retract', 'idle']);
    expect(r.sounds).toContain('soltar');
    expect(r.sounds).not.toContain('chapoteo');
    expect(r.toasts).toEqual([]);
    expect(r.fx.reach.visible).toBe(false);
    expect(h.throwDry({ x: Number.NaN, y: 0, z: 0 })).toBe(false);
  });

  it('con el gancho ocupado no se lanza otro', () => {
    const r = rig();
    const t = farDebris(r.sim, 30);
    const h = new HookTool(r.env);
    expect(h.throwShort(t)).toBe(true);
    expect(h.throwShort(t)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Caña en seco                                                        */
/* ------------------------------------------------------------------ */

function fishRig(): { env: ToolEnv; toasts: string[]; sounds: string[]; fx: ToolEffects } {
  const toasts: string[] = [];
  const sounds: string[] = [];
  const stats = { fishCaught: 0, daysSurvived: 0 };
  const sim = {
    state: { player: { pos: { x: 0, y: 3.2, z: 3 }, stats } },
    fishBiteDelay: () => 2,
    hookFish: () => null,
    releaseFish: () => {},
    catchFish: () => ({ ok: true, msg: 'x' }),
  };
  const fx = new ToolEffects(new THREE.Scene());
  const env: ToolEnv = {
    ctx: { sim } as unknown as GameContext,
    vm: { play() {}, stop() {}, setPart() {}, kick() {} } as unknown as ViewModel,
    fx,
    handWorld: (_a, out) => out.set(0, 4.5, 3.3),
    shipToWorld: (x, y, z, out) => out.set(x, y, z),
    waterHeight: () => 0,
    sfx: (n) => {
      sounds.push(n);
    },
    toast: (t) => {
      toasts.push(t);
    },
    toolUsed() {},
  };
  return { env, toasts, sounds, fx };
}

describe('[mostrar] la caña sin agua delante: el corcho rebota y vuelve', () => {
  const pos = { x: 0, y: 3.2, z: 3 };
  const railPort: Pick<RailInfo, 'nx' | 'nz' | 'edgeDist'> = { nx: 0, nz: 1, edgeDist: 4.3 };

  it('dryCastPoint: lejos de la borda, en cubierta delante; con la borda a tiro, en la regala', () => {
    // Mirando hacia la borda, a 4,3 m (más que el alcance): cae en cubierta, a DRY_REACH m.
    const deck = dryCastPoint(pos, { x: 0, y: -0.2, z: 1 }, railPort);
    expect(deck.rail).toBe(false);
    expect(Math.hypot(deck.x - pos.x, deck.z - pos.z)).toBeCloseTo(DRY_REACH, 3);
    expect(deck.y).toBeCloseTo(pos.y + 0.03, 3);
    // A 2,2 m de la borda (se pasó del uso): rebota en la tapa de la regala, antes del canto.
    const rail = dryCastPoint(pos, { x: 0, y: -0.2, z: 1 }, { ...railPort, edgeDist: 2.2 });
    expect(rail.rail).toBe(true);
    expect(rail.y).toBeCloseTo(pos.y + BULWARK_H + 0.04, 3);
    expect(rail.z - pos.z).toBeLessThan(2.2);
    expect(rail.z - pos.z).toBeGreaterThan(1.8);
    // Mirando a cubierta (de espaldas a la borda): en cubierta, hacia donde mira.
    const inward = dryCastPoint(pos, { x: 0, y: -0.1, z: -1 }, { ...railPort, edgeDist: 0.8 });
    expect(inward.rail).toBe(false);
    expect(inward.z).toBeLessThan(pos.z);
    // Una pared delante: se acorta para no cruzarla.
    const wall: AABB = { min: { x: -3, y: 0, z: 4.2 }, max: { x: 3, y: 6, z: 4.6 } } as unknown as AABB;
    const short = dryCastPoint(pos, { x: 0, y: -0.2, z: 1 }, railPort, [wall]);
    expect(short.z).toBeLessThan(4.2);
    // Mirada degenerada: hacia fuera por la borda más cercana; siempre finito.
    const nan = dryCastPoint(pos, { x: Number.NaN, y: 0, z: Number.NaN }, railPort);
    expect([nan.x, nan.y, nan.z].every(Number.isFinite)).toBe(true);
  });

  it('se lanza igual, toca cubierta, bota y vuelve a la punta sin esperar picada ni decir nada', () => {
    const r = fishRig();
    const f = new FishingTool(r.env, () => 0.5);
    const at = dryCastPoint(pos, { x: 0, y: -0.2, z: -1 }, railPort);
    f.castDry(at);
    expect(f.phase).toBe('casting');
    expect(f.dryCast).toBe(true);
    const phases: string[] = [f.phase];
    let lowest = Infinity;
    for (let s = 0; s < 4 && f.busy; s += 1 / 60) {
      f.update(1 / 60);
      f.late(1 / 60);
      if (f.phase !== phases[phases.length - 1]) phases.push(f.phase);
      if (f.phase === 'flying' && r.fx.bobber.visible) lowest = Math.min(lowest, r.fx.bobber.position.y);
      expect(f.prompt).toBeNull();
    }
    expect(phases).toEqual(['casting', 'flying', 'retract', 'idle']);
    // Tocó la cubierta (no el agua): el punto más bajo del vuelo es la tabla, no el mar.
    expect(lowest).toBeGreaterThan(at.y - 0.05);
    expect(lowest).toBeLessThan(at.y + 0.1);
    expect(r.sounds.filter((n) => n === 'soltar').length).toBe(2);
    expect(r.sounds).not.toContain('chapoteo_corcho');
    expect(r.toasts).toEqual([]);
    expect(r.fx.bobber.visible).toBe(false);
    expect(f.dryCast).toBe(false);
    // Lanzar al agua después funciona como siempre (espera la picada).
    f.cast({ ok: true, reason: null, nx: 0, nz: 1, edgeX: 0, edgeZ: 7, edgeDist: 0.5, posOk: true }, { x: 0, y: -0.3, z: 1 });
    for (let s = 0; s < 3 && f.phase !== 'waiting'; s += 1 / 60) {
      f.update(1 / 60);
      f.late(1 / 60);
    }
    expect(f.phase).toBe('waiting');
  });
});

/* ------------------------------------------------------------------ */
/* Con la interacción de verdad (primera persona)                      */
/* ------------------------------------------------------------------ */

class FakeInput {
  enabled = true;
  locked = false;
  mouseX = 0;
  mouseY = 0;
  private held = new Set<string>();
  private justDown = new Set<string>();
  key(code: string, down: boolean): void {
    if (down) {
      if (!this.held.has(code)) this.justDown.add(code);
      this.held.add(code);
    } else this.held.delete(code);
  }
  pressed(c: string): boolean {
    return this.justDown.has(c);
  }
  down(c: string): boolean {
    return this.held.has(c);
  }
  released(): boolean {
    return false;
  }
  consume(c: string): void {
    this.justDown.delete(c);
  }
  mouseDelta(): { dx: number; dy: number } {
    return { dx: 0, dy: 0 };
  }
  wheel(): number {
    return 0;
  }
  endFrame(): void {
    this.justDown.clear();
  }
}

function play(): { sim: Simulation; ia: Interaction; ui: { prompt: PromptInfo | null; toasts: string[] }; frame: (n?: number) => void; tap: (c: string) => void } {
  const sim = new Simulation(createNewGame(1));
  sim.state.debris = [];
  const st = sim.state.player;
  const input = new FakeInput();
  const ui = {
    panelOpen: false,
    prompt: null as PromptInfo | null,
    toasts: [] as string[],
    setPrompt(p: PromptInfo | null) {
      this.prompt = p;
    },
    toast(t: string) {
      this.toasts.push(t);
    },
    openPanel() {
      this.panelOpen = true;
    },
    closePanel() {
      this.panelOpen = false;
    },
  };
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 3000);
  const shipRoot = new THREE.Group();
  shipRoot.add(camera);
  const player = {
    camera,
    firstPersonView: true,
    bobPhase: 0,
    bobAmount: 0,
    landKick: 0,
    eye: () => ({ x: st.pos.x, y: st.pos.y + EYE_HEIGHT, z: st.pos.z }),
    lookDirection: () => lookDir(st.yaw, st.pitch),
    isIndoor: () => false,
    handWorld: (out: THREE.Vector3) => out.set(st.pos.x, st.pos.y + 1.2, st.pos.z),
  };
  const ctx = {
    sim,
    bus: sim.bus,
    renderer: { scene: new THREE.Scene(), shipRoot, worldRoot: new THREE.Group(), waterHeight: () => 0, renderer: { shadowMap: { enabled: false } } },
    input,
    ui,
    player,
    mode: 'play',
    highlight: null,
    settings: { fov: 72, perspective: 'first', sensitivity: 2.2, invertY: false },
  } as unknown as GameContext;
  const ia = new Interaction(ctx);
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) {
      camera.position.set(st.pos.x, st.pos.y + EYE_HEIGHT, st.pos.z);
      camera.rotation.set(st.pitch, st.yaw, 0, 'YXZ');
      ia.update(1 / 60);
      input.endFrame();
    }
  };
  const tap = (code: string) => {
    input.key(code, true);
    frame();
    input.key(code, false);
    frame();
  };
  frame();
  return { sim, ia, ui, frame, tap };
}

describe('[mostrar] en el juego: clic a un resto lejano y caña mirando a cubierta', () => {
  it('gancho: «Lanzar» en gris sin «Muy lejos»; el clic lanza, cae corto y vuelve, sin un aviso', () => {
    const g = play();
    const st = g.sim.state.player;
    st.inventory.slots[st.hotbar] = { id: 'gancho', qty: 1 };
    st.pos = { x: 4, y: LEVEL_H, z: -6.6 };
    const d = spawnDebris(g.sim, 'barril', { x: 14, z: -36 }, { loot: [{ id: 'madera', qty: 1 }], lateral: 0, spin: 0 });
    d.vel.x = 0;
    d.vel.z = 0;
    const yp = yawPitchTo({ x: st.pos.x, y: st.pos.y + EYE_HEIGHT, z: st.pos.z }, { x: d.pos.x, y: 0.25, z: d.pos.z });
    st.yaw = yp.yaw;
    st.pitch = yp.pitch;
    g.frame(2);
    expect(g.ui.prompt).toMatchObject({ key: 'Clic', text: 'Lanzar', disabled: true });
    expect(g.ui.prompt?.sub).toBeUndefined();
    g.tap('Mouse0');
    expect(g.ia.toolState.hook).not.toBe('idle');
    const phases: string[] = [];
    for (let i = 0; i < 400 && (phases.length < 2 || g.ia.toolState.hook !== 'idle'); i++) {
      const ph = g.ia.toolState.hook;
      if (phases[phases.length - 1] !== ph) phases.push(ph);
      g.frame();
    }
    expect(phases).toEqual(expect.arrayContaining(['flying', 'taut', 'retract']));
    expect(g.ia.toolState.hook).toBe('idle');
    expect(g.ui.toasts).toEqual([]);
    expect(g.sim.state.debris.some((x) => x.id === d.id)).toBe(true);
  });

  it('gancho en la bodega: el clic lanza en seco y vuelve, sin el aviso «Sube a cubierta»', () => {
    const g = play();
    const st = g.sim.state.player;
    st.inventory.slots[st.hotbar] = { id: 'gancho', qty: 1 };
    st.pos = { x: 0, y: 0, z: 0 };
    st.yaw = 0;
    st.pitch = -0.2;
    g.frame(2);
    g.tap('Mouse0');
    expect(g.ia.toolState.hook).not.toBe('idle');
    for (let i = 0; i < 300 && g.ia.toolState.hook !== 'idle'; i++) g.frame();
    expect(g.ia.toolState.hook).toBe('idle');
    expect(g.ui.toasts).toEqual([]);
  });

  it('caña: mirando a cubierta, el clic lanza en seco (rebota y vuelve) sin un aviso', () => {
    const g = play();
    const st = g.sim.state.player;
    st.inventory.slots[st.hotbar] = { id: 'cana', qty: 1 };
    st.pos = { x: 6, y: LEVEL_H, z: -6.6 };
    st.yaw = Math.PI;
    st.pitch = -0.3;
    g.frame(2);
    g.tap('Mouse0');
    expect(g.ia.toolState.fishing).toBe('casting');
    const phases: string[] = [];
    for (let i = 0; i < 300 && (phases.length < 2 || g.ia.toolState.fishing !== 'idle'); i++) {
      const ph = g.ia.toolState.fishing;
      if (phases[phases.length - 1] !== ph) phases.push(ph);
      g.frame();
    }
    expect(phases).not.toContain('waiting');
    expect(phases).toEqual(expect.arrayContaining(['casting', 'flying', 'retract']));
    expect(g.ia.toolState.fishing).toBe('idle');
    expect(g.ui.toasts).toEqual([]);
  });

  it('caña lejos de la borda (en mitad de cubierta, mirando al agua): rebota y vuelve entero, sin aviso', () => {
    const g = play();
    const st = g.sim.state.player;
    st.inventory.slots[st.hotbar] = { id: 'cana', qty: 1 };
    st.pos = { x: 6, y: LEVEL_H, z: -3.2 };
    st.yaw = 0;
    st.pitch = -0.3;
    g.frame(2);
    expect(g.ia.rail?.posOk).toBe(false);
    g.tap('Mouse0');
    const phases: string[] = [];
    for (let i = 0; i < 300 && (phases.length < 2 || g.ia.toolState.fishing !== 'idle'); i++) {
      const ph = g.ia.toolState.fishing;
      if (phases[phases.length - 1] !== ph) phases.push(ph);
      g.frame();
    }
    // No se corta al primer fotograma por estar lejos de la borda: vuela, toca, bota y vuelve.
    expect(phases).toEqual(['casting', 'flying', 'retract']);
    expect(g.ia.toolState.fishing).toBe('idle');
    expect(g.ui.toasts).toEqual([]);
  });
});
