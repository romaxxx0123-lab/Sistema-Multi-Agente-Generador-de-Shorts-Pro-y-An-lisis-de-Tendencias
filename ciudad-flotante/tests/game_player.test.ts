/**
 * Pruebas del área game-player: puntería, selección de objetivos, borda, cámara en tercera
 * persona, locomoción (incluidas las escaleras) y textos de los avisos.
 */
import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { GameContext } from '../src/game/context';
import { HIT_STOP, HOLD_PANEL, Interaction, TOOL_SHAKE } from '../src/game/Interaction';
import { COYOTE_TIME, jumpDecision, LOOK_GRACE_FRAMES, LOOK_GRACE_TIME, PlayerController, SHAKE_MAX } from '../src/game/PlayerController';
import { NEED_POPUP_MIN, needJumps, PickupPopups, POPUP_LIFE, POPUP_MAX, popScale, popupLook } from '../src/game/tools/popups';
import { ALERT_SIZE, alertPop } from '../src/game/tools/fishing';
import { DEFAULT_SETTINGS, migrateSettings, SETTINGS_VERSION, type PanelRequest, type PromptInfo } from '../src/game/types';
import type { PlayerAvatar } from '../src/render/PlayerAvatar';
import { CELL, HOOK_RANGE, INTERACT_RANGE, LEVEL_H } from '../src/sim/constants';
import { spawnDebris } from '../src/sim/debris';
import { startFire } from '../src/sim/events';
import { addItem, countItem } from '../src/sim/inventory';
import { createNewGame } from '../src/sim/newGame';
import { EYE_HEIGHT, PLAYER_RADIUS, type Body } from '../src/sim/physics';
import { cellCenter } from '../src/sim/ship';
import { Simulation } from '../src/sim/Simulation';
import type { ModuleInstance } from '../src/sim/types';
import { angleTo, boxAt, lookDir, rayAabb, segmentBlocked, wrapAngle, yawPitchTo, type V3 } from '../src/game/tools/aim';
import { ARM_LENGTH, armPosition, boomFor, computeArm, preferredShoulder, shoulderRoom, verticalLimits } from '../src/game/tools/cameraRig';
import { Rope, ToolEffects } from '../src/game/tools/effects';
import type { ToolEnv } from '../src/game/tools/env';
import { HookTool } from '../src/game/tools/hook';
import { approachVelocity, NPC_RADIUS, NPC_SQUEEZE_TIME, NpcCollider, pushOutOfObstacles, steerAround, stepAssist, type Obstacle } from '../src/game/tools/locomotion';
import { chooseBed, cratePrompt, crateQuick, holdPrompt, npcPrompt, propAction, propPrompt, propQuick, sitePrompt } from '../src/game/tools/prompts';
import { canHookFrom, railFacing, scanDebris, scanFire, scanFocus, scanRepair, type Aim } from '../src/game/tools/targets';
import { equipPop, FIDGET_DUR, FIDGET_EVERY, fidgetPose, samplePose, ViewModel } from '../src/game/tools/viewmodel';
import { TRANSITION_TIMING } from '../src/ui/transition';

function aimAt(sim: Simulation, feet: V3, target: V3): Aim {
  const eye = { x: feet.x, y: feet.y + EYE_HEIGHT, z: feet.z };
  const yp = yawPitchTo(eye, target);
  return { sim, pos: feet, eye, dir: lookDir(yp.yaw, yp.pitch) };
}

function aimDir(sim: Simulation, feet: V3, yaw: number, pitch: number): Aim {
  return { sim, pos: feet, eye: { x: feet.x, y: feet.y + EYE_HEIGHT, z: feet.z }, dir: lookDir(yaw, pitch) };
}

/** Simula al jugador avanzando con velocidad constante (con la ayuda de escalones). */
function walk(sim: Simulation, body: Body, vx: number, vz: number, seconds: number): void {
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    const { x, y, z } = body.pos;
    const grounded = body.onGround;
    sim.collision.move(body, vx, vz, dt, false);
    if (grounded) stepAssist(sim.collision, body, x, y, z, vx, vz, dt);
  }
}

describe('aim (geometría de puntería)', () => {
  const box = { minX: -1, maxX: 1, minY: 0, maxY: 2, minZ: -1, maxZ: 1 };

  it('rayAabb: impacto, fallo y origen dentro', () => {
    expect(rayAabb({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, box)).toBeCloseTo(4);
    expect(rayAabb({ x: -5, y: 3, z: 0 }, { x: 1, y: 0, z: 0 }, box)).toBeNull();
    expect(rayAabb({ x: -5, y: 1, z: 0 }, { x: -1, y: 0, z: 0 }, box)).toBeNull();
    expect(rayAabb({ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, box)).toBe(0);
    expect(rayAabb({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, box, 3)).toBeNull();
  });

  it('segmentBlocked: una caja entre medias tapa; las que contienen los extremos no', () => {
    expect(segmentBlocked({ x: -5, y: 1, z: 0 }, { x: 5, y: 1, z: 0 }, [box])).toBe(true);
    expect(segmentBlocked({ x: -5, y: 1, z: 3 }, { x: 5, y: 1, z: 3 }, [box])).toBe(false);
    expect(segmentBlocked({ x: 0, y: 1, z: 0 }, { x: 5, y: 1, z: 0 }, [box])).toBe(false);
  });

  it('lookDir y yawPitchTo son inversas; wrapAngle normaliza', () => {
    const d = lookDir(0.7, -0.3);
    expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1);
    const yp = yawPitchTo({ x: 0, y: 0, z: 0 }, d);
    expect(yp.yaw).toBeCloseTo(0.7);
    expect(yp.pitch).toBeCloseTo(-0.3);
    // yaw 0 mira hacia -z (convención three.js)
    expect(lookDir(0, 0).z).toBeCloseTo(-1);
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI * 1.5)).toBeCloseTo(Math.PI / 2);
    expect(angleTo({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 5 })).toBeCloseTo(Math.PI / 2);
  });
});

describe('locomoción', () => {
  let sim: Simulation;
  beforeEach(() => {
    sim = new Simulation(createNewGame(1));
  });

  it('acelera y frena de forma progresiva', () => {
    const v = { x: 0, z: 0 };
    approachVelocity(v, 3.4, 0, 26, 1 / 60);
    expect(v.x).toBeGreaterThan(0.3);
    expect(v.x).toBeLessThan(0.6);
    for (let i = 0; i < 30; i++) approachVelocity(v, 3.4, 0, 26, 1 / 60);
    expect(v.x).toBeCloseTo(3.4);
    approachVelocity(v, 0, 0, 32, 1 / 60);
    expect(v.x).toBeGreaterThan(2.5);
  });

  it('baja a la bodega y vuelve a subir a cubierta por la escalera', () => {
    const top = cellCenter(7, 3, sim.state.ship.width);
    const body: Body = { pos: { x: top.x, y: LEVEL_H, z: top.z + 1 }, vy: 0, onGround: true };
    walk(sim, body, 0, -3.4, 3.5);
    expect(body.pos.y).toBeLessThan(0.05);
    const bottomZ = body.pos.z;
    walk(sim, body, 0, 3.4, 4);
    expect(body.pos.y).toBeCloseTo(LEVEL_H, 2);
    expect(body.pos.z).toBeGreaterThan(top.z - CELL / 2);
    expect(bottomZ).toBeLessThan(top.z - CELL);
  });

  it('sube al puente: rampa hasta el techo del camarote y entra por la puerta', () => {
    const body: Body = { pos: { x: 2.5, y: LEVEL_H, z: -6 }, vy: 0, onGround: true };
    walk(sim, body, -3.4, 0, 5);
    expect(body.pos.y).toBeCloseTo(2 * LEVEL_H, 2);
    // Puerta del puente en x = -8: ya dentro del puente.
    expect(body.pos.x).toBeLessThan(-8.5);
    // Y vuelve a bajar.
    walk(sim, body, 3.4, 0, 5);
    expect(body.pos.y).toBeCloseTo(LEVEL_H, 2);
  });

  it('la ayuda de escalón no sirve para atravesar paredes ni barandillas', () => {
    // Contra la barandilla de babor.
    const b: Body = { pos: { x: 4, y: LEVEL_H, z: -6 }, vy: 0, onGround: true };
    walk(sim, b, 0, -4, 2);
    expect(b.pos.z).toBeGreaterThan(-8);
    // Contra la pared del almacén (sin puerta en ese tramo).
    const c = cellCenter(4, 3, sim.state.ship.width);
    const w: Body = { pos: { x: c.x, y: LEVEL_H, z: c.z }, vy: 0, onGround: true };
    walk(sim, w, -4, 0, 2);
    expect(w.pos.x).toBeGreaterThan(cellCenter(3, 3, sim.state.ship.width).x + 2);
  });
});

describe('selección de objetivos', () => {
  let sim: Simulation;
  beforeEach(() => {
    sim = new Simulation(createNewGame(1));
  });

  it('enfoca la estantería del almacén desde la puerta y propone abrirlo', () => {
    const shelf = sim.layout.props.find((p) => p.interact === 'almacen')!;
    const feet = { x: -6, y: LEVEL_H, z: 5.3 };
    const f = scanFocus(aimAt(sim, feet, { x: shelf.x, y: shelf.y + 1, z: shelf.z }));
    expect(f?.kind).toBe('prop');
    expect(f?.prop?.interact).toBe('almacen');
    expect(propAction(sim, f!.prop!)).toEqual({ kind: 'station', moduleId: shelf.moduleId });
    expect(propPrompt(sim, f!.prop!)?.text).toBe('Almacén');
  });

  it('no enfoca nada a través de una pared ni fuera de alcance', () => {
    const shelf = sim.layout.props.find((p) => p.interact === 'almacen' && p.kind === 'estanteria')!;
    // Desde la cubierta, al otro lado de la pared lateral del almacén.
    const feet = { x: -2.5, y: LEVEL_H, z: 6 };
    const f = scanFocus(aimAt(sim, feet, { x: shelf.x, y: shelf.y + 1, z: shelf.z }));
    expect(f?.prop?.moduleId === shelf.moduleId).toBe(false);
    // Muy lejos.
    const far = scanFocus(aimAt(sim, { x: 10, y: LEVEL_H, z: 0 }, { x: shelf.x, y: shelf.y + 1, z: shelf.z }));
    expect(far).toBeNull();
  });

  it('prefiere al habitante al que se mira y no ve objetos de otro nivel', () => {
    const npc = sim.state.npcs[0]!;
    const feet = { x: npc.pos.x + 2, y: LEVEL_H, z: npc.pos.z };
    const f = scanFocus(aimAt(sim, feet, { x: npc.pos.x, y: npc.pos.y + 1.4, z: npc.pos.z }));
    expect(f?.kind).toBe('npc');
    expect(f?.npc?.id).toBe(npc.id);
    // Desde la bodega, justo debajo, no se le puede hablar.
    const below = scanFocus(aimAt(sim, { x: npc.pos.x + 2, y: 0, z: npc.pos.z }, { x: npc.pos.x, y: 1.4, z: npc.pos.z }));
    expect(below?.npc?.id === npc.id).toBe(false);
  });

  it('un gatito plantado en el sitio de uso del fogón no le roba la E: manda el mueble; mirándole a la cara, se le habla', () => {
    const marina = sim.state.npcs.find((n) => n.name === 'Marina')!;
    marina.pos = { x: -10.25, y: LEVEL_H, z: 6.75 };
    const feet = { x: -10.25, y: LEVEL_H, z: 5.2 };
    // Apuntando al fogón a través de Marina: la cocina.
    const f = scanFocus(aimAt(sim, feet, { x: -9.8, y: LEVEL_H + 0.84, z: 7.1 }));
    expect(f?.kind).toBe('prop');
    expect(f?.prop?.interact).toBe('cocina');
    // A la cabeza (por encima del mueble): hablar con ella.
    const head = scanFocus(aimAt(sim, feet, { x: -10.25, y: LEVEL_H + 1.35, z: 6.75 }));
    expect(head?.kind).toBe('npc');
    expect(head?.npc?.id).toBe(marina.id);
    // Lejos de cualquier mueble, el gatito sigue ganando (preferencia de siempre).
    marina.pos = { x: -10, y: LEVEL_H, z: 2 };
    const open = scanFocus(aimAt(sim, { x: -10, y: LEVEL_H, z: 0.4 }, { x: -10, y: LEVEL_H + 0.8, z: 2 }));
    expect(open?.kind).toBe('npc');
  });

  it('las cajas sueltas y las obras se pueden enfocar', () => {
    sim.state.crates.push({ id: 900, pos: { x: 6, y: LEVEL_H, z: -2 }, inventory: { slots: [{ id: 'madera', qty: 3 }] }, label: 'Caja de prueba' });
    const f = scanFocus(aimAt(sim, { x: 4.2, y: LEVEL_H, z: -2 }, { x: 6, y: LEVEL_H + 0.3, z: -2 }));
    expect(f?.kind).toBe('crate');
    const r = sim.placeModule('colector', 1, 9, 2, 0);
    expect(r.ok).toBe(true);
    const c = cellCenter(9, 2, sim.state.ship.width);
    const site = scanFocus(aimAt(sim, { x: c.x - 3.2, y: LEVEL_H, z: c.z }, { x: c.x, y: LEVEL_H + 1, z: c.z }));
    expect(site?.kind).toBe('site');
    expect(site?.moduleId).toBe(r.moduleId);
    const p = sitePrompt(sim, r.moduleId!, true, false)!;
    expect(p.key).toBe('Mantén E');
    expect(p.text).toContain('Colector de lluvia');
    expect(sitePrompt(sim, r.moduleId!, false, false)?.disabled).toBe(true);
  });

  it('elige la cama propia y explica por qué no se puede dormir de día', () => {
    const bed = sim.layout.props.find((p) => p.moduleType === 'camarote' && p.interact === 'dormir')!;
    sim.state.player.pos = { x: bed.x, y: LEVEL_H, z: bed.z + 1.6 };
    expect(chooseBed(sim, bed)).toBe(0);
    const pr = propPrompt(sim, bed)!;
    expect(pr.text).toBe('Dormir');
    // A las 7:00 con energía 90 no tiene sueño.
    expect(pr.disabled).toBe(true);
    expect(pr.sub).toMatch(/sueño/);
    // Literas del dormitorio: son de Marina y Tomás.
    const litera = sim.layout.props.find((p) => p.kind === 'litera' && p.index === 0)!;
    sim.state.player.pos = { x: litera.x, y: LEVEL_H, z: litera.z + 1.6 };
    expect(propPrompt(sim, litera)?.sub).toMatch(/Marina|Tomás/);
  });

  it('detecta módulos dañados para reparar y fuegos al alcance del cubo', () => {
    const almacen = sim.state.ship.modules.find((m) => m.type === 'almacen')!;
    almacen.condition = 30;
    const feet = { x: -6, y: LEVEL_H, z: 2.6 };
    const aim = aimDir(sim, feet, Math.PI, -0.1);
    const r = scanRepair(aim, scanFocus(aim));
    expect(r?.module.id).toBe(almacen.id);
    expect(r?.info.tool).toBe('martillo');
    expect(r?.info.ok).toBe(false); // falta el kit
    addItem(sim.state.player.inventory, 'kit_reparacion', 1);
    expect(scanRepair(aim, null)?.info.ok).toBe(true);
    // Fuego en la cocina, visto desde su puerta.
    const cocina = sim.state.ship.modules.find((m) => m.type === 'cocina')!;
    startFire(sim, cocina, 40);
    const fire = scanFire(aimAt(sim, { x: -14, y: LEVEL_H, z: 2.3 }, { x: -11, y: LEVEL_H + 1.1, z: 6.5 }));
    expect(fire?.module.id).toBe(cocina.id);
    // Lejos del fuego, nada.
    expect(scanFire(aimDir(sim, { x: 10, y: LEVEL_H, z: 0 }, 0, 0))).toBeNull();
  });
});

describe('avisos y acciones de la tecla E', () => {
  let sim: Simulation;
  beforeEach(() => {
    sim = new Simulation(createNewGame(1));
  });

  it('el timón y la carta abren el panel del timón; las camas acuestan; el resto abre su estación', () => {
    const timon = sim.layout.props.find((p) => p.kind === 'timon')!;
    const carta = sim.layout.props.find((p) => p.kind === 'carta_nautica')!;
    expect(propAction(sim, timon)).toEqual({ kind: 'helm' });
    expect(propAction(sim, carta)).toEqual({ kind: 'helm' });
    expect(propPrompt(sim, timon)?.text).toMatch(/Timón/);
    const cama = sim.layout.props.find((p) => p.moduleType === 'camarote' && p.interact === 'dormir')!;
    expect(propAction(sim, cama)).toEqual({ kind: 'sleep', moduleId: cama.moduleId, bed: 0 });
    for (const kind of ['fogon', 'despensa', 'banco', 'colector', 'deposito'] as const) {
      const prop = sim.layout.props.find((p) => p.kind === kind)!;
      expect(propAction(sim, prop)).toEqual({ kind: 'station', moduleId: prop.moduleId });
      expect(propPrompt(sim, prop)?.key).toBe('E');
    }
    // Aviso de juego: verbo corto y, sin nada que bloquee, sin segunda línea.
    const dep = propPrompt(sim, sim.layout.props.find((p) => p.kind === 'deposito')!)!;
    expect(dep.text).toBe('Beber');
    expect(dep.sub).toBeUndefined();
  });

  it('avisa del estado del módulo (avería, fuego) en el texto secundario', () => {
    const banco = sim.layout.props.find((p) => p.kind === 'banco')!;
    const m = sim.state.ship.modules.find((mm) => mm.id === banco.moduleId)!;
    m.condition = 20;
    expect(propPrompt(sim, banco)?.sub).toMatch(/Dañado/);
    m.status = 'broken';
    m.brokenReason = 'Desgaste';
    expect(propPrompt(sim, banco)?.sub).toMatch(/Averiado: Desgaste/);
  });

  it('habitantes y cajas', () => {
    const npc = sim.state.npcs[0]!;
    const p = npcPrompt(sim, npc);
    expect(p.text).toBe(`Hablar con ${npc.name}`);
    const c = cratePrompt({ id: 1, pos: { x: 0, y: 0, z: 0 }, label: 'Restos', inventory: { slots: [{ id: 'madera', qty: 2 }, null, { id: 'cuerda', qty: 1 }] } });
    expect(c.text).toBe('Abrir restos');
    expect(c.sub).toBeUndefined();
  });
});

describe('borda, gancho y restos', () => {
  let sim: Simulation;
  beforeEach(() => {
    sim = new Simulation(createNewGame(1));
  });

  it('railFacing: junto a la borda mirando al agua sí; mirando hacia dentro o lejos, no', () => {
    const feet = { x: 6, y: LEVEL_H, z: -6.6 };
    expect(railFacing(sim, feet, lookDir(0, -0.3)).ok).toBe(true);
    const inward = railFacing(sim, feet, lookDir(Math.PI, -0.3));
    expect(inward.ok).toBe(false);
    expect(inward.posOk).toBe(true);
    const far = railFacing(sim, { x: 6, y: LEVEL_H, z: -2 }, lookDir(0, -0.3));
    expect(far.ok).toBe(false);
    expect(far.posOk).toBe(false);
    expect(railFacing(sim, { x: 10, y: 0, z: -6.6 }, lookDir(0, -0.3)).reason).toMatch(/cubierta/);
  });

  it('el gancho solo se lanza desde cubierta a cielo abierto', () => {
    expect(canHookFrom(sim, { x: 4, y: LEVEL_H, z: -6 })).toBeNull();
    expect(canHookFrom(sim, { x: 10, y: 0, z: -2 })).toMatch(/cubierta/);
    expect(canHookFrom(sim, { x: -6, y: LEVEL_H, z: 6 })).toMatch(/cubierta/);
  });

  it('scanDebris elige el resto cercano al rayo de la cámara y respeta el alcance', () => {
    const near = spawnDebris(sim, 'caja', { x: 6, z: -17 });
    const other = spawnDebris(sim, 'barril', { x: -10, z: -15 });
    const feet = { x: 4, y: LEVEL_H, z: -6.4 };
    const eye = { x: feet.x, y: feet.y + EYE_HEIGHT, z: feet.z };
    const yp = yawPitchTo(eye, { x: near.pos.x, y: 1.2, z: near.pos.z });
    const t = scanDebris(sim.state.debris, eye, lookDir(yp.yaw, yp.pitch), feet, () => 1, () => 0.6, HOOK_RANGE + 10);
    expect(t?.debris.id).toBe(near.id);
    expect(t!.dist).toBeLessThan(HOOK_RANGE);
    // Mirando al otro, el otro.
    const yp2 = yawPitchTo(eye, { x: other.pos.x, y: 1.2, z: other.pos.z });
    expect(scanDebris(sim.state.debris, eye, lookDir(yp2.yaw, yp2.pitch), feet, () => 1, () => 0.6, HOOK_RANGE + 10)?.debris.id).toBe(other.id);
    // Mirando al cielo, ninguno.
    expect(scanDebris(sim.state.debris, eye, lookDir(yp.yaw, 0.9), feet, () => 1, () => 0.6, HOOK_RANGE + 10)).toBeNull();
  });
});

describe('cámara en tercera persona', () => {
  let sim: Simulation;
  beforeEach(() => {
    sim = new Simulation(createNewGame(1));
  });

  it('con una pared pegada al hombro derecho la cámara pasa al izquierdo (con histéresis)', () => {
    expect(preferredShoulder({ right: 0.9, left: 0.9 })).toBe(1);
    expect(preferredShoulder({ right: 0.1, left: 0.9 })).toBe(-1);
    // Los dos lados apretados: se queda en el derecho.
    expect(preferredShoulder({ right: 0.1, left: 0.2 })).toBe(1);
    // Ya en el izquierdo: no vuelve por poco.
    expect(preferredShoulder({ right: 0.5, left: 0.5 }, -1)).toBe(-1);
    expect(preferredShoulder({ right: 0.9, left: 0.1 }, -1)).toBe(1);
    // Caja pegada a la derecha del gatito (mira hacia +x: la derecha es +z).
    const feet = { x: 6, y: LEVEL_H, z: 0 };
    const wall = { minX: 5, maxX: 7, minY: LEVEL_H, maxY: LEVEL_H + 2.5, minZ: 0.4, maxZ: 0.6 };
    const room = shoulderRoom(sim.layout, feet, -Math.PI / 2, [wall]);
    expect(room.right).toBeLessThan(room.left);
    expect(preferredShoulder(room)).toBe(-1);
    // La cámara con el hombro izquierdo queda al otro lado (lado −z), lejos de la caja.
    const r = computeArm({ layout: sim.layout, feet, yaw: -Math.PI / 2, pitch: -0.1, length: ARM_LENGTH, shoulder: -1, obstacles: [wall] });
    expect(r.pos.z).toBeLessThan(-0.2);
  });

  it('al girarse de espaldas a una pared la cámara no sale disparada hacia el hombro (margen en metros)', () => {
    // Hueco libre muy corto detrás (2 cm) con el hombro a 0,55 m: el brazo suavizado aún va 0,1 m
    // por delante. Antes se escalaba en proporción (×6): la cámara acababa a más de 3 m, en la pared.
    const res = { pivot: { x: 0, y: 1, z: 0 }, pos: { x: 0.55, y: 1.12, z: 0.02 }, length: 0.02, blocked: true };
    const ahead = armPosition(res, 0.12, 0.1);
    expect(Math.hypot(ahead.x - res.pos.x, ahead.y - res.pos.y, ahead.z - res.pos.z)).toBeLessThanOrEqual(0.1 + 1e-9);
    // Nunca más de ARM_SLACK aunque el brazo vaya muy por delante, ni con valores raros.
    const far = armPosition(res, 2.5, 0.1);
    expect(Math.hypot(far.x - res.pos.x, far.y - res.pos.y, far.z - res.pos.z)).toBeLessThanOrEqual(0.1 + 1e-9);
    expect(armPosition(res, Number.NaN, 0.1)).toEqual(res.pos);
    expect(armPosition({ ...res, length: 0 }, 0, 0.1)).toEqual(res.pos);
    // Más corto que lo libre: entre el pivote y la posición libre, como siempre.
    const open = { pivot: { x: 0, y: 1, z: 0 }, pos: { x: 0.5, y: 1.1, z: 2 }, length: 2, blocked: false };
    const mid = armPosition(open, 1, 0.1);
    expect(mid.z).toBeCloseTo(1, 6);
    expect(mid.x).toBeCloseTo(0.25, 6);
    expect(armPosition(open, 2, 0.1)).toEqual(open.pos);
  });

  it('pared a la espalda: el brazo sube por encima de la cabezota en vez de acabar en sus ojos', () => {
    expect(boomFor(3)).toBe(0);
    expect(boomFor(0.2)).toBe(1);
    expect(boomFor(Number.NaN)).toBe(0);
    // Mira hacia +x; pared baja (hasta 1,3 m) justo detrás, en x = 5,4.
    const feet = { x: 6, y: LEVEL_H, z: 0 };
    const wall = { minX: 5.2, maxX: 5.4, minY: LEVEL_H, maxY: LEVEL_H + 1.3, minZ: -3, maxZ: 3 };
    const flat = computeArm({ layout: sim.layout, feet, yaw: -Math.PI / 2, pitch: 0, length: ARM_LENGTH, obstacles: [wall] });
    expect(flat.blocked).toBe(true);
    expect(boomFor(flat.length)).toBeGreaterThan(0.5);
    const up = computeArm({ layout: sim.layout, feet, yaw: -Math.PI / 2, pitch: 0, length: ARM_LENGTH, obstacles: [wall], boom: 1 });
    expect(up.length).toBeGreaterThan(flat.length + 0.3);
    expect(up.pos.y).toBeGreaterThan(flat.pos.y + 0.3);
  });

  it('en cubierta abierta el brazo queda completo', () => {
    const r = computeArm({ layout: sim.layout, feet: { x: 6, y: LEVEL_H, z: 0 }, yaw: -Math.PI / 2, pitch: -0.2, length: ARM_LENGTH });
    expect(r.blocked).toBe(false);
    expect(r.length).toBeCloseTo(ARM_LENGTH, 3);
    // Detrás del jugador (mira hacia +x, la cámara queda en -x).
    expect(r.pos.x).toBeLessThan(6);
  });

  it('se acorta contra una pared y no atraviesa el techo de una habitación', () => {
    // Dentro del almacén mirando hacia su puerta: detrás está la pared del fondo.
    const feet = { x: -6, y: LEVEL_H, z: 5.2 };
    const r = computeArm({ layout: sim.layout, feet, yaw: Math.PI * 0 + Math.PI, pitch: 0.9, length: ARM_LENGTH });
    expect(r.length).toBeLessThan(ARM_LENGTH);
    const lim = verticalLimits(sim.layout, feet);
    expect(r.pos.y).toBeLessThanOrEqual(lim.ceil + 1e-6);
    expect(lim.ceil).toBeLessThan(2 * LEVEL_H);
    // En la bodega el techo es la cubierta.
    expect(verticalLimits(sim.layout, { x: 10, y: 0, z: -2 }).ceil).toBeLessThan(LEVEL_H);
  });

  it('el pivote está a la altura de la cabeza del gatito chibi', () => {
    const r = computeArm({ layout: sim.layout, feet: { x: 6, y: LEVEL_H, z: 0 }, yaw: 0, pitch: 0, length: 0 });
    // Cabeza del gatito: centro a ~0,85 m y coronilla a ~1,15 m sobre los pies.
    expect(r.pivot.y).toBeGreaterThan(LEVEL_H + 0.8);
    expect(r.pivot.y).toBeLessThan(LEVEL_H + 1.2);
    expect(r.pos).toEqual(r.pivot);
  });
});

describe('animaciones del modelo en mano', () => {
  it('samplePose interpola entre fotogramas clave', () => {
    const def = { dur: 1, keys: [{ t: 0, p: {} }, { t: 1, p: { rx: 1, y: -0.5 } }] };
    const out = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 };
    samplePose(def, 0, out);
    expect(out.rx).toBe(0);
    samplePose(def, 0.5, out);
    expect(out.rx).toBeCloseTo(0.5);
    samplePose(def, 2, out);
    expect(out.rx).toBe(1);
    expect(out.y).toBe(-0.5);
  });
});

describe('alcances', () => {
  it('el alcance de interacción es razonable para el tamaño de las celdas', () => {
    expect(INTERACT_RANGE).toBeLessThan(CELL);
  });
});

/* ====================================================================== */
/* Regresiones de la ronda de QA 1                                         */
/* ====================================================================== */

const finite3 = (v: { x: number; y: number; z: number }): boolean => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

describe('[0] sin NaN en el modelo en mano ni en las cuerdas', () => {
  it('la inercia del modelo en mano es estable a 10 fps (antes divergía hasta NaN)', () => {
    const cam = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 3000);
    const vm = new ViewModel(cam);
    vm.show('gancho');
    const mo = { bobPhase: 0, bobAmount: 0, yaw: 0, pitch: 0, landKick: 0, light: 1 };
    const out = new THREE.Vector3();
    // 3000 frames a dt = 0,1 s (render por software): con la integración explícita del muelle
    // la oscilación crecía ×1,5 por frame y a los ~1700 frames el garfio estaba en NaN.
    for (let i = 0; i < 3000; i++) {
      mo.yaw = Math.sin(i * 0.7) * 0.08;
      mo.pitch = Math.cos(i * 0.5) * 0.05;
      vm.update(0.1, mo, false);
      expect(Math.abs(vm.sway.x)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(vm.sway.y)).toBeLessThanOrEqual(0.1);
    }
    const a = vm.anchorWorld('garfio', out);
    expect(a).not.toBeNull();
    expect(finite3(out)).toBe(true);
    // El garfio sigue delante de la cámara, en la mano (a menos de un metro).
    expect(out.length()).toBeLessThan(1);
    // Una mirada corrupta (NaN) no contamina el modelo.
    mo.yaw = Number.NaN;
    vm.update(0.016, mo, false);
    expect(finite3(vm.handOffset)).toBe(true);
  });

  it('la cuerda ignora extremos no finitos y mantiene su esfera envolvente a mano', () => {
    const scene = new THREE.Scene();
    const rope = new Rope(scene, '#ffffff', 8);
    rope.visible = true;
    // Sin tender todavía no se dibuja (three.js calcularía la esfera con lo que hubiera).
    expect(rope.line.visible).toBe(false);
    expect(rope.set(new THREE.Vector3(0, 1, 0), new THREE.Vector3(4, 0, 3), 0.3, 0.05, 0.016)).toBe(true);
    expect(rope.line.visible).toBe(true);
    const geo = rope.line.geometry;
    const r0 = geo.boundingSphere!.radius;
    expect(Number.isFinite(r0)).toBe(true);
    expect(r0).toBeGreaterThan(2);
    expect(rope.set(new THREE.Vector3(Number.NaN, 0, 0), new THREE.Vector3(1, 1, 1), 0.2)).toBe(false);
    expect(rope.line.visible).toBe(false);
    const pos = geo.getAttribute('position').array as Float32Array;
    expect(Array.from(pos).every(Number.isFinite)).toBe(true);
    // three.js no tiene que calcular nada: la esfera ya existe y es finita.
    expect(geo.boundingSphere).not.toBeNull();
    expect(Number.isFinite(geo.boundingSphere!.radius)).toBe(true);
  });

  it('un lanzamiento con la mano o el punto de caída en NaN no deja NaN en la cuerda', () => {
    const sim = new Simulation(createNewGame(1));
    const scene = new THREE.Scene();
    const fx = new ToolEffects(scene);
    let handNaN = false;
    const vmStub = { play() {}, stop() {}, setPart() {}, kick() {} };
    const env: ToolEnv = {
      ctx: { sim, renderer: { worldRoot: new THREE.Group() } } as unknown as GameContext,
      vm: vmStub as unknown as ViewModel,
      fx,
      handWorld: (_a, out) => (handNaN ? out.set(Number.NaN, Number.NaN, Number.NaN) : out.set(1, 4.5, -2)),
      shipToWorld: (x, y, z, out) => out.set(x, y, z),
      waterHeight: () => 0,
      sfx() {},
      toast() {},
      toolUsed() {},
    };
    const hook = new HookTool(env);
    const ropePos = () => Array.from(fx.hookRope.line.geometry.getAttribute('position').array as Float32Array);
    // 1) Punto de caída no finito: se corrige a un punto del agua junto al costado.
    hook.throwMiss(new THREE.Vector3(Number.NaN, 0, Number.NaN));
    for (let i = 0; i < 200 && hook.busy; i++) {
      hook.update(1 / 30);
      hook.late(1 / 30);
      expect(ropePos().every(Number.isFinite)).toBe(true);
    }
    expect(hook.busy).toBe(false);
    // 2) La mano devuelve NaN (modelo en mano corrupto): no se lanza nada y la cuerda no se toca.
    handNaN = true;
    hook.throwMiss(new THREE.Vector3(3, 0, -12));
    for (let i = 0; i < 60 && hook.busy; i++) {
      hook.update(1 / 30);
      hook.late(1 / 30);
    }
    expect(hook.busy).toBe(false);
    expect(fx.hookRope.visible).toBe(false);
    expect(ropePos().every(Number.isFinite)).toBe(true);
    expect(finite3(fx.grapnel.position)).toBe(true);
  });

  it('las partículas descartan ráfagas con origen no finito', () => {
    const fx = new ToolEffects(new THREE.Scene());
    fx.particles.burst(new THREE.Vector3(Number.NaN, 0, 0), { count: 10, color: '#fff', speed: 1 });
    expect(fx.particles.active).toBe(0);
    fx.particles.burst(new THREE.Vector3(0, 1, 0), { count: 10, color: '#fff', speed: 1, life: Number.NaN });
    fx.particles.update(0.016);
    expect(fx.particles.active).toBe(10);
    expect(fx.particles.mesh.boundingSphere).not.toBeNull();
  });
});

/* ---------------------------------------------------------------------- */
/* Contexto de juego mínimo para PlayerController / Interaction             */
/* ---------------------------------------------------------------------- */

class FakeInput {
  enabled = true;
  locked = false;
  mouseX = 0;
  mouseY = 0;
  private held = new Set<string>();
  private justDown = new Set<string>();
  dx = 0;
  dy = 0;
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
    return { dx: this.dx, dy: this.dy };
  }
  wheel(): number {
    return 0;
  }
  endFrame(): void {
    this.justDown.clear();
    this.dx = 0;
    this.dy = 0;
  }
}

interface Harness {
  sim: Simulation;
  input: FakeInput;
  ui: { panelOpen: boolean; opened: PanelRequest | null; prompt: PromptInfo | null; toasts: string[]; setPrompt(p: PromptInfo | null): void; toast(t: string): void; openPanel(r: PanelRequest): void; closePanel(): void };
  ctx: GameContext;
  ia: Interaction;
  frame(n?: number): void;
  tap(code: string): void;
}

function harness(): Harness {
  const sim = new Simulation(createNewGame(1));
  const st = sim.state.player;
  const input = new FakeInput();
  const ui = {
    panelOpen: false,
    opened: null as PanelRequest | null,
    prompt: null as PromptInfo | null,
    toasts: [] as string[],
    setPrompt(p: PromptInfo | null) {
      this.prompt = p;
    },
    toast(t: string) {
      this.toasts.push(t);
    },
    openPanel(r: PanelRequest) {
      this.panelOpen = true;
      this.opened = r;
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
  // El primer frame con control no usa clics (recuperar el control): se consume aquí.
  frame();
  return { sim, input, ui, ctx, ia, frame, tap };
}

/** Coloca al jugador delante de un mueble interactivo, mirándolo. */
function faceProp(h: Harness, interact: string): { moduleId: number } {
  const sim = h.sim;
  const prop = sim.layout.props.find((p) => p.interact === interact)!;
  const st = sim.state.player;
  for (const [ox, oz] of [
    [prop.hx + 0.8, 0],
    [-(prop.hx + 0.8), 0],
    [0, prop.hz + 0.8],
    [0, -(prop.hz + 0.8)],
  ] as const) {
    const x = prop.x + ox;
    const z = prop.z + oz;
    if (!sim.collision.isFree(x, z, prop.y)) continue;
    st.pos = { x, y: prop.y, z };
    const yp = yawPitchTo({ x, y: prop.y + EYE_HEIGHT, z }, { x: prop.x, y: prop.y + 1, z: prop.z });
    st.yaw = yp.yaw;
    st.pitch = yp.pitch;
    h.frame();
    if (h.ia.focus?.prop?.interact === interact) return { moduleId: prop.moduleId };
  }
  throw new Error(`No se pudo mirar a ${interact}`);
}

describe('[22] E física en el depósito, las cajas y los bancales', () => {
  it('E bebe al momento del depósito; R llena una botella; mantener E abre el panel', () => {
    const h = harness();
    const st = h.sim.state.player;
    const { moduleId } = faceProp(h, 'deposito');
    expect(h.ui.prompt?.text).toBe('Beber');
    expect(h.ui.prompt?.sub).toBeUndefined();
    expect(h.ui.prompt?.alt).toEqual({ key: 'R', text: 'Llenar botella', disabled: false });
    st.needs.thirst = 40;
    const water0 = h.sim.state.utilities.waterL;
    h.tap('KeyE');
    expect(h.ui.panelOpen).toBe(false);
    expect(st.needs.thirst).toBeCloseTo(80, 5);
    expect(h.sim.state.utilities.waterL).toBeCloseTo(water0 - 1, 5);
    // R: una botella más en el inventario.
    h.frame(60);
    const bottles = countItem(st.inventory, 'agua_potable');
    h.tap('KeyR');
    expect(countItem(st.inventory, 'agua_potable')).toBe(bottles + 1);
    // Mantener E: anillo de progreso y, al llegar, el panel del depósito (sin beber).
    const thirst = st.needs.thirst;
    h.input.key('KeyE', true);
    h.frame(15);
    expect(h.ui.prompt?.key).toBe('Mantén E');
    expect(h.ui.prompt?.progress).toBeGreaterThan(0);
    expect(h.ui.panelOpen).toBe(false);
    h.frame(Math.ceil(HOLD_PANEL * 60));
    expect(h.ui.panelOpen).toBe(true);
    expect(h.ui.opened).toEqual({ kind: 'station', moduleId });
    h.input.key('KeyE', false);
    h.frame();
    expect(st.needs.thirst).toBe(thirst);
  });

  it('si el depósito necesita reparación, R repara en vez de llenar la botella', () => {
    const h = harness();
    const { moduleId } = faceProp(h, 'deposito');
    const m = h.sim.state.ship.modules.find((mm) => mm.id === moduleId)!;
    m.condition = 30;
    h.frame();
    expect(h.ui.prompt?.alt?.text).toMatch(/^Reparar/);
  });

  it('E en una caja suelta lo coge todo si cabe; si no cabe, la abre', () => {
    const h = harness();
    const sim = h.sim;
    const st = sim.state.player;
    st.pos = { x: 4.2, y: LEVEL_H, z: -2 };
    const yp = yawPitchTo({ x: 4.2, y: LEVEL_H + EYE_HEIGHT, z: -2 }, { x: 6, y: LEVEL_H + 0.3, z: -2 });
    st.yaw = yp.yaw;
    st.pitch = yp.pitch;
    sim.state.crates.push({ id: 900, pos: { x: 6, y: LEVEL_H, z: -2 }, inventory: { slots: [{ id: 'madera', qty: 3 }, { id: 'cuerda', qty: 1 }] }, label: 'Restos' });
    h.frame();
    expect(h.ia.focus?.kind).toBe('crate');
    expect(h.ui.prompt?.text).toBe('Coger todo');
    const wood = countItem(st.inventory, 'madera');
    h.tap('KeyE');
    expect(h.ui.panelOpen).toBe(false);
    expect(countItem(st.inventory, 'madera')).toBe(wood + 3);
    expect(sim.state.crates.some((c) => c.id === 900)).toBe(false);
    // Inventario lleno: la caja se abre para elegir.
    for (let i = 0; i < st.inventory.slots.length; i++) if (!st.inventory.slots[i]) st.inventory.slots[i] = { id: 'chatarra', qty: 1 };
    for (const s of st.inventory.slots) if (s && s.id !== 'chatarra') s.qty = Math.max(s.qty, 99);
    sim.state.crates.push({ id: 901, pos: { x: 6, y: LEVEL_H, z: -2 }, inventory: { slots: [{ id: 'plano_taller', qty: 1 }] }, label: 'Cofre' });
    h.frame();
    expect(h.ui.prompt?.text).toBe('Abrir cofre');
    expect(h.ui.prompt?.sub).toBe('No cabe todo');
    h.tap('KeyE');
    expect(h.ui.opened).toEqual({ kind: 'crate', crateId: 901 });
  });

  it('bancales: E cosecha lo maduro y limpia lo seco; vacío o creciendo abre el panel', () => {
    const sim = new Simulation(createNewGame(1));
    const base = sim.state.ship.modules[0]!;
    const plot = (crop: string | null, growth: number, dead = false, pest = false) => ({ crop, growth, dryHours: 0, dead, pest });
    const m = { ...structuredClone(base), id: 999, type: 'huerto', status: 'active', inventory: null, plots: [plot('hortaliza', 1), plot('hortaliza', 0.5, true), plot('hortaliza', 0.4, false, true), plot(null, 0)] } as unknown as ModuleInstance;
    sim.state.ship.modules.push(m);
    const prop = (index: number) => ({ ...sim.layout.props[0]!, key: `999:${index}`, moduleId: 999, moduleType: 'huerto', kind: 'bancal' as const, interact: 'huerto' as const, index });
    expect(propQuick(sim, prop(0))).toEqual({ kind: 'harvest', moduleId: 999, plot: 0 });
    expect(propPrompt(sim, prop(0))?.text).toBe('Cosechar');
    expect(propPrompt(sim, prop(0))?.sub).toBeUndefined();
    expect(propQuick(sim, prop(1))).toEqual({ kind: 'tend', moduleId: 999, plot: 1 });
    expect(propPrompt(sim, prop(1))?.text).toBe('Limpiar');
    expect(propQuick(sim, prop(2))).toEqual({ kind: 'tend', moduleId: 999, plot: 2 });
    expect(propPrompt(sim, prop(2))?.text).toBe('Quitar plaga');
    expect(propQuick(sim, prop(3))).toBeNull();
    expect(propPrompt(sim, prop(3))?.text).toBe('Bancal');
    // Obra en curso: nada directo.
    m.status = 'construction';
    expect(propQuick(sim, prop(0))).toBeNull();
  });

  it('textos de las cajas y del anillo de «Mantén E»', () => {
    const sim = new Simulation(createNewGame(1));
    const crate = { id: 5, pos: { x: 0, y: 0, z: 0 }, label: 'Restos', inventory: { slots: [{ id: 'madera', qty: 2 }, null] } };
    expect(crateQuick(sim, crate)).toEqual({ kind: 'take', crateId: 5 });
    expect(cratePrompt(crate, true)).toEqual({ key: 'E', text: 'Coger todo' });
    expect(cratePrompt(crate, false).sub).toBe('No cabe todo');
    expect(crateQuick(sim, { ...crate, inventory: { slots: [null] } })).toBeNull();
    expect(holdPrompt({ kind: 'drink', moduleId: 1 }, 0.5)).toEqual({ key: 'Mantén E', text: 'Depósito', progress: 0.5 });
    expect(holdPrompt({ kind: 'take', crateId: 1 }, 2).progress).toBe(1);
  });
});

describe('[35] el clic que devuelve el control no usa la herramienta', () => {
  it('al cerrar un panel, el clic de ese frame no lanza el gancho; el siguiente sí', () => {
    const h = harness();
    const st = h.sim.state.player;
    st.pos = { x: 4, y: LEVEL_H, z: -6 };
    st.yaw = 0;
    st.pitch = -0.3;
    h.frame();
    h.ui.panelOpen = true;
    h.frame(3);
    h.ui.panelOpen = false;
    h.input.key('Mouse0', true);
    h.frame();
    h.input.key('Mouse0', false);
    h.frame();
    expect(h.ia.toolState.hook).toBe('idle');
    h.tap('Mouse0');
    expect(h.ia.toolState.hook).not.toBe('idle');
  });
});

describe('[16] la vista no salta al capturar el ratón', () => {
  function controller(input: FakeInput): PlayerController {
    const ctx = { settings: { fov: 72, perspective: 'first', sensitivity: 2.2, invertY: false }, input } as unknown as GameContext;
    return new PlayerController(ctx, {} as PlayerAvatar);
  }

  it('descarta los deltas al recuperar el control y al capturar el puntero', () => {
    const input = new FakeInput();
    const pc = controller(input);
    /** Frames descartados (con `dt` por frame) hasta que pasa un delta. */
    const drained = (dt: number): number => {
      let n = 0;
      input.dx = 5;
      input.dy = -3;
      while (pc.lookDelta(true, dt) === null && n < 100) n++;
      return n;
    };
    // Menú: sin control.
    expect(pc.lookDelta(false)).toBeNull();
    // Primer frame de juego con el salto del navegador (−posición del cursor).
    input.dx = -246;
    input.dy = -378;
    expect(pc.lookDelta(true, 1 / 60)).toBeNull();
    // A 60 fps se descartan ~0,15 s (9–10 frames); luego el ratón gira la vista con normalidad.
    const frames60 = drained(1 / 60) + 1;
    expect(frames60).toBeGreaterThanOrEqual(Math.round(LOOK_GRACE_TIME * 60));
    expect(frames60).toBeLessThanOrEqual(Math.round(LOOK_GRACE_TIME * 60) + 1);
    expect(pc.lookDelta(true, 1 / 60)).toEqual({ dx: 5, dy: -3 });
    // La captura llega unos frames después: también se descarta (a 10 fps, LOOK_GRACE_FRAMES).
    input.locked = true;
    expect(drained(0.1)).toBe(LOOK_GRACE_FRAMES);
    // Saltos absurdos o no finitos nunca giran la vista.
    input.dx = 5000;
    expect(pc.lookDelta(true)).toBeNull();
    input.dx = Number.NaN;
    expect(pc.lookDelta(true)).toBeNull();
    // Salto de Chromium con el puntero capturado: exactamente menos la posición del cursor (que
    // estaba en 640, 360 antes de capturarlo).
    input.locked = false;
    input.mouseX = 640;
    input.mouseY = 360;
    pc.lookDelta(false);
    input.locked = true;
    for (let i = 0; i < 20; i++) pc.lookDelta(true, 0.1);
    input.dx = -640;
    input.dy = -360;
    expect(pc.lookDelta(true)).toBeNull();
    // Dos saltos en el mismo frame.
    input.dx = -1280;
    input.dy = -720;
    expect(pc.lookDelta(true)).toBeNull();
    input.dy = -360;
    input.dx = -639;
    expect(pc.lookDelta(true)).toEqual({ dx: -639, dy: -360 });
    // Con el puntero capturado el navegador puede informar del cursor en (0, 0): el salto se
    // reconoce con la última posición libre del cursor.
    input.mouseX = 0;
    input.mouseY = 0;
    input.dx = -640;
    input.dy = -360;
    expect(pc.lookDelta(true)).toBeNull();
    input.dx = 12;
    input.dy = 4;
    expect(pc.lookDelta(true)).toEqual({ dx: 12, dy: 4 });
    // Abrir y cerrar un panel vuelve a descartar.
    expect(pc.lookDelta(false)).toBeNull();
    expect(pc.lookDelta(true)).toBeNull();
  });
});

describe('[19] los habitantes son sólidos', () => {
  let sim: Simulation;
  beforeEach(() => {
    sim = new Simulation(createNewGame(1));
  });

  const step = (body: Body, vx: number, vz: number, obstacles: Obstacle[], seconds: number) => {
    const dt = 1 / 60;
    let minD = Infinity;
    for (let t = 0; t < seconds; t += dt) {
      sim.collision.move(body, vx, vz, dt, false);
      pushOutOfObstacles(sim.collision, body, obstacles, { x: -1, z: 0 });
      for (const o of obstacles) minD = Math.min(minD, Math.hypot(body.pos.x - o.x, body.pos.z - o.z));
    }
    return minD;
  };

  it('caminar contra un habitante no lo atraviesa y se rodea deslizando', () => {
    const npc: Obstacle = { x: 6, y: LEVEL_H, z: 0, r: NPC_RADIUS, h: 1.8 };
    const body: Body = { pos: { x: 3, y: LEVEL_H, z: 0 }, vy: 0, onGround: true };
    const minD = step(body, 3.4, 0, [npc], 2);
    expect(minD).toBeGreaterThanOrEqual(NPC_RADIUS + PLAYER_RADIUS - 0.02);
    expect(body.pos.x).toBeLessThan(npc.x);
    // Un poco de ángulo: lo rodea y sigue adelante.
    const b2: Body = { pos: { x: 3, y: LEVEL_H, z: 0.1 }, vy: 0, onGround: true };
    const minD2 = step(b2, 3.4, 0, [npc], 3);
    expect(minD2).toBeGreaterThanOrEqual(NPC_RADIUS + PLAYER_RADIUS - 0.02);
    expect(b2.pos.x).toBeGreaterThan(npc.x + 0.5);
  });

  it('el empuje nunca mete al jugador en una pared; centros coincidentes y otro nivel', () => {
    // Pegado a la barandilla de babor (z ≈ -7,7) con un habitante encima: no sale por la borda.
    const body: Body = { pos: { x: 4, y: LEVEL_H, z: -6 }, vy: 0, onGround: true };
    step(body, 0, -4, [], 1);
    const railZ = body.pos.z;
    const npc: Obstacle = { x: body.pos.x, y: LEVEL_H, z: railZ + 0.2, r: NPC_RADIUS, h: 1.8 };
    pushOutOfObstacles(sim.collision, body, [npc], { x: 0, z: -1 });
    expect(body.pos.z).toBeGreaterThanOrEqual(railZ - 1e-6);
    expect(sim.collision.isFree(body.pos.x, body.pos.z, body.pos.y)).toBe(true);
    // Centros coincidentes: sale hacia la dirección de escape.
    const b2: Body = { pos: { x: 6, y: LEVEL_H, z: 0 }, vy: 0, onGround: true };
    expect(pushOutOfObstacles(sim.collision, b2, [{ x: 6, y: LEVEL_H, z: 0, r: NPC_RADIUS, h: 1.8 }], { x: -1, z: 0 })).toBe(true);
    expect(b2.pos.x).toBeCloseTo(6 - NPC_RADIUS - PLAYER_RADIUS, 2);
    // Un habitante en la bodega, justo debajo, no empuja.
    const b3: Body = { pos: { x: 6, y: LEVEL_H, z: 0 }, vy: 0, onGround: true };
    expect(pushOutOfObstacles(sim.collision, b3, [{ x: 6, y: 0, z: 0, r: NPC_RADIUS, h: 1.8 }], { x: -1, z: 0 })).toBe(false);
  });

  it('de frente contra un habitante en cubierta abierta, se le rodea sin tocarlo ni esperar', () => {
    const npc: Obstacle = { x: 6, y: LEVEL_H, z: 0, r: NPC_RADIUS, h: 1.8 };
    const body: Body = { pos: { x: 3, y: LEVEL_H, z: 0 }, vy: 0, onGround: true };
    const nc = new NpcCollider();
    const dt = 1 / 60;
    let minD = Infinity;
    let t = 0;
    for (; t < 4 && body.pos.x < npc.x + 1; t += dt) {
      const from = { x: body.pos.x, z: body.pos.z };
      const mv = steerAround(body.pos, 3.4, 0, [npc]);
      sim.collision.move(body, mv.x, mv.z, dt, false);
      nc.resolve(sim.collision, body, [npc], { x: -1, z: 0 }, from, true, dt);
      minD = Math.min(minD, Math.hypot(body.pos.x - npc.x, body.pos.z - npc.z));
    }
    expect(body.pos.x).toBeGreaterThan(npc.x + 1);
    expect(minD).toBeGreaterThanOrEqual(NPC_RADIUS + PLAYER_RADIUS - 0.02);
    // Sin la espera de emergencia: lo ha rodeado enseguida, sin atravesarlo.
    expect(t).toBeLessThan(2);
    expect(nc.ghost).toBe(false);
    // Alejándose o sin tocarlo, la velocidad no cambia.
    expect(steerAround({ x: 3, y: LEVEL_H, z: 0 }, 3.4, 0, [npc])).toEqual({ x: 3.4, z: 0 });
    expect(steerAround({ x: 5.4, y: LEVEL_H, z: 0 }, -3.4, 0, [npc])).toEqual({ x: -3.4, z: 0 });
  });

  it('un habitante quieto no deja encerrado al jugador: tras empujar un segundo sin avanzar, se pasa (B10)', () => {
    const npc: Obstacle = { x: 6, y: LEVEL_H, z: 0, r: NPC_RADIUS, h: 1.8 };
    const body: Body = { pos: { x: 4, y: LEVEL_H, z: 0 }, vy: 0, onGround: true };
    const nc = new NpcCollider();
    const dt = 1 / 60;
    let t = 0;
    let firstInside = -1;
    for (; t < NPC_SQUEEZE_TIME + 3; t += dt) {
      const from = { x: body.pos.x, z: body.pos.z };
      sim.collision.move(body, 3.4, 0, dt, false);
      nc.resolve(sim.collision, body, [npc], { x: -1, z: 0 }, from, true, dt);
      const d = Math.hypot(body.pos.x - npc.x, body.pos.z - npc.z);
      if (d < NPC_RADIUS + PLAYER_RADIUS - 0.05 && firstInside < 0) firstInside = t;
      if (body.pos.x > npc.x + 1.5) break;
    }
    // Primero choca (no lo atraviesa enseguida) y, pasado el tiempo de espera, pasa al otro lado.
    expect(firstInside).toBeGreaterThan(NPC_SQUEEZE_TIME - 0.1);
    expect(body.pos.x).toBeGreaterThan(npc.x + 1.5);
    // Separado del habitante, vuelve a ser sólido.
    nc.resolve(sim.collision, body, [npc], { x: -1, z: 0 }, { x: body.pos.x, z: body.pos.z }, false, dt);
    expect(nc.ghost).toBe(false);
  });

  it('la cámara en tercera persona se acorta antes de meterse en un habitante', () => {
    const feet = { x: 6, y: LEVEL_H, z: 0 };
    // Mira hacia +x: la cámara queda en -x, donde está el habitante.
    const free = computeArm({ layout: sim.layout, feet, yaw: -Math.PI / 2, pitch: -0.2, length: ARM_LENGTH });
    const npcBox = boxAt(feet.x - 1.6, LEVEL_H, feet.z + 0.3, NPC_RADIUS, NPC_RADIUS, 1.8);
    const r = computeArm({ layout: sim.layout, feet, yaw: -Math.PI / 2, pitch: -0.2, length: ARM_LENGTH, obstacles: [npcBox] });
    expect(r.length).toBeLessThan(free.length);
    expect(r.blocked).toBe(true);
    // La cámara queda fuera de la caja del habitante.
    const inside = r.pos.x > npcBox.minX && r.pos.x < npcBox.maxX && r.pos.z > npcBox.minZ && r.pos.z < npcBox.maxZ && r.pos.y < npcBox.maxY;
    expect(inside).toBe(false);
  });
});

/* ---------------------------------------------------------------------- */
/* fix3 (ronda de pruebas 2): martillo en mejoras, aviso de la caña, hoja   */
/* ---------------------------------------------------------------------- */

import { buildItemModel } from '../src/game/tools/models';
import { losBoxes, moduleBox } from '../src/game/tools/targets';
import { centerOf } from '../src/game/tools/aim';
import { checkPlacement, instantiateModule, levelY } from '../src/sim/ship';
import type { Rotation } from '../src/sim/types';

describe('[fix3] martillo en las mejoras, aviso de la caña en interiores y hoja en la mano', () => {
  const ALL_UNLOCKS = ['taller', 'energia', 'agua', 'solar', 'enfermeria', 'casco', 'invernadero', 'acuicultura', 'grua', 'radar', 'motor'];

  /** Coloca un módulo ya terminado (sin obra) y lo pone en obras de mejora al nivel 2. */
  function upgrading(sim: Simulation, type: string, levels: number[]): ModuleInstance {
    const ship = sim.state.ship;
    for (const level of levels)
      for (let x = ship.length - 1; x >= 0; x--)
        for (let z = 0; z < ship.width; z++)
          for (const rot of [0, 1, 2, 3] as Rotation[]) {
            if (!checkPlacement(ship, ALL_UNLOCKS, type, level, x, z, rot).ok) continue;
            const m = instantiateModule(sim.nextId(), type, level, x, z, rot, 'active');
            ship.modules.push(m);
            sim.shipChanged();
            m.upgrade = { toTier: 2, progress: 0 };
            return m;
          }
    throw new Error(`No cabe ${type}`);
  }

  /** Jugador de pie junto a un mueble (punto de la navegación) y mirándolo. */
  function standAndLook(h: Harness, moduleId: number, kind: string): void {
    const sim = h.sim;
    const prop = sim.layout.props.find((p) => p.moduleId === moduleId && p.kind === kind)!;
    expect(prop).toBeTruthy();
    const sp = sim.nav.standPoint(prop)!;
    expect(sp).toBeTruthy();
    const st = sim.state.player;
    st.pos = { x: sp.x, y: sp.y, z: sp.z };
    const yp = yawPitchTo({ x: sp.x, y: sp.y + EYE_HEIGHT, z: sp.z }, { x: prop.x, y: prop.y + 0.5, z: prop.z });
    st.yaw = yp.yaw;
    st.pitch = yp.pitch;
    h.frame();
  }

  function holdClick(h: Harness, frames: number): void {
    h.input.key('Mouse0', true);
    h.frame(frames);
    h.input.key('Mouse0', false);
    h.frame();
  }

  for (const [type, levels, kind] of [
    ['sala_comun', [1, 0], 'sofa'],
    ['sala_comun', [1, 0], 'mesa_juegos'],
    ['comedor', [0, 1], 'mesa'],
  ] as const) {
    it(`${type}: dentro, mirando ${kind === 'sofa' ? 'el sofá' : 'la mesa'}, la mejora es el objetivo y el martillo la acelera`, () => {
      const h = harness();
      const sim = h.sim;
      sim.state.npcs = [];
      const m = upgrading(sim, type, [...levels]);
      const st = sim.state.player;
      st.inventory.slots[st.hotbar] = { id: 'martillo', qty: 1 };
      standAndLook(h, m.id, kind);
      expect(h.ia.focus?.kind).toBe('site');
      expect(h.ia.focus?.moduleId).toBe(m.id);
      const name = sim.constructionStatus(m.id)!.name;
      expect(h.ui.prompt?.text).toBe(`Mejora: ${name} 0 %`);
      expect(h.ui.prompt?.disabled).toBeFalsy();
      expect(h.ctx.highlight).toEqual({ kind: 'module', id: m.id });
      // Los golpes saltan delante de la mirada, dentro del módulo (no en el centro de la sala).
      const box = moduleBox(m, sim.layout.width);
      const pt = h.ia.focus!.point;
      expect(pt.x).toBeGreaterThanOrEqual(box.minX);
      expect(pt.x).toBeLessThanOrEqual(box.maxX);
      expect(Math.hypot(pt.x - st.pos.x, pt.z - st.pos.z)).toBeLessThan(1.3);
      // Clic mantenido con el martillo: la obra avanza (la simulación no corre en el arnés).
      const p0 = m.upgrade!.progress;
      holdClick(h, 60);
      const dClick = m.upgrade!.progress - p0;
      expect(dClick).toBeGreaterThan(0.005);
      // Mantener E también ayuda (en estos módulos E no tiene otro uso).
      const p1 = m.upgrade!.progress;
      h.input.key('KeyE', true);
      h.frame(60);
      expect(h.ia.toolState.building).toBe(m.id);
      expect(h.ui.prompt?.sub).toMatch(/Martilleando/);
      h.input.key('KeyE', false);
      h.frame();
      expect(m.upgrade!.progress - p1).toBeCloseTo(dClick, 3);
      expect(h.ia.toolState.building).toBeNull();
    });
  }

  it('sin martillo, el aviso de la mejora lo explica y E no hace nada', () => {
    const h = harness();
    const sim = h.sim;
    sim.state.npcs = [];
    const inv = sim.state.player.inventory;
    for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i]?.id === 'martillo') inv.slots[i] = null;
    const m = upgrading(sim, 'sala_comun', [1, 0]);
    standAndLook(h, m.id, 'sofa');
    expect(h.ia.focus?.kind).toBe('site');
    expect(h.ui.prompt?.disabled).toBe(true);
    expect(h.ui.prompt?.sub).toBe('Falta martillo');
    h.tap('KeyE');
    expect(h.ia.toolState.building).toBeNull();
    expect(m.upgrade!.progress).toBe(0);
  });

  it('desde fuera, a través de la pared, la mejora de la sala no se enfoca', () => {
    const h = harness();
    const sim = h.sim;
    sim.state.npcs = [];
    const m = upgrading(sim, 'sala_comun', [1, 0]);
    const box = moduleBox(m, sim.layout.width);
    const c = centerOf(box);
    const walls = losBoxes(sim.layout);
    const st = sim.state.player;
    let tested = 0;
    for (const [x, z] of [
      [box.minX - 0.9, c.z],
      [box.maxX + 0.9, c.z],
      [c.x, box.minZ - 0.9],
      [c.x, box.maxZ + 0.9],
    ] as const) {
      const y = levelY(m.level);
      if (!sim.collision.isFree(x, z, y)) continue;
      const eye = { x, y: y + EYE_HEIGHT, z };
      if (!segmentBlocked(eye, { x: c.x, y: y + 1, z: c.z }, walls)) continue;
      st.pos = { x, y, z };
      const yp = yawPitchTo(eye, { x: c.x, y: y + 1, z: c.z });
      st.yaw = yp.yaw;
      st.pitch = yp.pitch;
      h.frame();
      expect(h.ia.focus?.moduleId === m.id && h.ia.focus?.kind === 'site').toBe(false);
      tested++;
    }
    expect(tested).toBeGreaterThan(0);
  });

  it('un camarote en mejora conserva el foco en la cama (E duerme); con el martillo, el clic ayuda y el aviso lo dice', () => {
    const h = harness();
    const sim = h.sim;
    sim.state.npcs = [];
    const m = upgrading(sim, 'camarote', [1, 0]);
    const st = sim.state.player;
    st.inventory.slots[st.hotbar] = { id: 'martillo', qty: 1 };
    standAndLook(h, m.id, 'cama');
    expect(h.ia.focus?.kind).toBe('prop');
    expect(h.ia.focus?.prop?.interact).toBe('dormir');
    expect(h.ui.prompt?.text).toMatch(/^Dormir/);
    // Su aviso habla del sueño: con el martillo en la mano, la segunda línea dice que el clic ayuda.
    expect(h.ui.prompt?.alt).toEqual({ key: 'Clic', text: 'Martillear 0 %' });
    const p0 = m.upgrade!.progress;
    holdClick(h, 60);
    expect(m.upgrade!.progress).toBeGreaterThan(p0);
    // Con otra cosa en la mano, ni la línea del martillo ni la obra.
    st.inventory.slots[st.hotbar] = { id: 'cana', qty: 1 };
    h.frame();
    expect(h.ia.focus?.prop?.interact).toBe('dormir');
    expect(h.ui.prompt?.alt).toBeUndefined();
  });

  it('con la caña en la mano, «Lanzar la caña» desactivado no sale bajo la cama, la cocina ni el timón', () => {
    const h = harness();
    const st = h.sim.state.player;
    st.inventory.slots[st.hotbar] = { id: 'cana', qty: 1 };
    for (const interact of ['dormir', 'cocina', 'timon']) {
      // De pie donde se usa el mueble (punto de la navegación), mirándolo.
      const prop = h.sim.layout.props.find((p) => p.interact === interact && !!h.sim.nav.standPoint(p))!;
      standAndLook(h, prop.moduleId, prop.kind);
      expect(h.ia.focus?.prop?.interact).toBe(interact);
      expect(h.ia.rail?.ok).toBe(false);
      expect(h.ui.prompt?.key).toBe('E');
      // Antes: alt = { key: 'Clic', text: 'Lanzar la caña', disabled: true }.
      expect(h.ui.prompt?.alt?.text ?? null).not.toBe('Lanzar la caña');
    }
    // En cubierta, junto a la borda y mirando al agua: la caña sí se ofrece.
    st.pos = { x: 6, y: LEVEL_H, z: -6.6 };
    st.yaw = 0;
    st.pitch = -0.3;
    h.frame();
    expect(h.ui.prompt).toMatchObject({ key: 'Clic', text: 'Lanzar la caña' });
    expect(h.ui.prompt?.disabled).toBeFalsy();
    // Junto a la borda mirando hacia dentro: el aviso en gris, sin el porqué (ronda 9: al lanzar, el
    // corcho rebota en cubierta y vuelve; se ve).
    st.yaw = Math.PI;
    h.frame();
    expect(h.ui.prompt).toMatchObject({ key: 'Clic', text: 'Lanzar la caña', disabled: true });
    expect(h.ui.prompt?.sub).toBeUndefined();
    // Con una caja delante y mirando al agua, la caña utilizable sigue como segunda acción.
    h.sim.state.crates.push({ id: 950, pos: { x: 6, y: LEVEL_H, z: -7.3 }, inventory: { slots: [{ id: 'madera', qty: 1 }] }, label: 'Restos' });
    const yp = yawPitchTo({ x: 6, y: LEVEL_H + EYE_HEIGHT, z: -6.6 }, { x: 6, y: LEVEL_H + 0.3, z: -7.3 });
    st.yaw = yp.yaw;
    st.pitch = yp.pitch;
    h.frame();
    expect(h.ia.focus?.kind).toBe('crate');
    expect(h.ui.prompt?.alt).toEqual({ key: 'Clic', text: 'Lanzar la caña' });
  });

  it('la hoja del cuaderno en la mano es una hoja de papel fina, curvada y con renglones', () => {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const lineMat = new THREE.LineBasicMaterial();
    for (const id of ['pagina_1', 'pagina_7'] as const) {
      const model = buildItemModel(id, mat, lineMat);
      const mesh = model.parts.get('hoja') as THREE.Mesh | undefined;
      expect(mesh, 'pieza «hoja»').toBeTruthy();
      expect(model.parts.has('objeto')).toBe(false);
      const geo = mesh!.geometry;
      geo.computeBoundingBox();
      const size = geo.boundingBox!.getSize(new THREE.Vector3());
      const dims = [size.x, size.y, size.z].sort((a, b) => a - b);
      // Ancho y alto de una hoja de cuaderno (no un cubo de 8 cm); el fondo es solo la curva.
      expect(dims[1]).toBeGreaterThan(0.12);
      expect(dims[2]).toBeGreaterThan(0.16);
      expect(dims[0]).toBeLessThan(dims[1] * 0.6);
      // Fina: un rayo que atraviesa la hoja entra y sale en menos de 5 mm (cara, renglones y dorso).
      const probe = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      const ray = new THREE.Raycaster();
      const bb = geo.boundingBox!;
      let crossed = 0;
      for (const fx of [0.3, 0.5, 0.7]) {
        for (const fy of [0.3, 0.6, 0.85]) {
          const x = bb.min.x + (bb.max.x - bb.min.x) * fx;
          const y = bb.min.y + (bb.max.y - bb.min.y) * fy;
          ray.set(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1));
          const hits = ray.intersectObject(probe);
          if (hits.length < 2) continue;
          crossed++;
          expect(hits[hits.length - 1]!.distance - hits[0]!.distance).toBeLessThan(0.005);
        }
      }
      expect(crossed).toBeGreaterThanOrEqual(6);
      // Curvada: las caras del papel no son coplanarias (varias normales distintas).
      const nrm = geo.getAttribute('normal');
      const col = geo.getAttribute('color');
      const normals = new Set<string>();
      const colors = new Set<string>();
      for (let i = 0; i < nrm.count; i++) {
        normals.add(`${nrm.getX(i).toFixed(2)},${nrm.getY(i).toFixed(2)},${nrm.getZ(i).toFixed(2)}`);
        colors.add(`${col.getX(i).toFixed(2)},${col.getY(i).toFixed(2)},${col.getZ(i).toFixed(2)}`);
      }
      expect(normals.size).toBeGreaterThanOrEqual(6);
      // Papel por delante y por detrás, renglones y texto insinuado.
      expect(colors.size).toBeGreaterThanOrEqual(4);
      // Encuadre: no sube por encima de la mitad de la pantalla ni tapa la mira.
      expect(model.pose.y + geo.boundingBox!.max.y * model.scale).toBeLessThan(0);
    }
  });
});

describe('[jugosidad] cámara, aterrizaje, carteles y picada con carácter', () => {
  function controller(motion = 1): PlayerController {
    const ctx = { settings: { fov: 72, perspective: 'first', sensitivity: 2.2, invertY: false, cameraMotion: motion }, input: new FakeInput() } as unknown as GameContext;
    return new PlayerController(ctx, {} as PlayerAvatar);
  }

  it('la sacudida sube con los impactos, satura en 1, se apaga sola en menos de medio segundo y no marea', () => {
    const pc = controller();
    expect(pc.shakeLevel).toBe(0);
    expect(pc.shakeAngles()).toEqual({ x: 0, y: 0, z: 0 });
    pc.shake(0.3);
    expect(pc.shakeLevel).toBeCloseTo(0.3, 5);
    pc.shake(5);
    expect(pc.shakeLevel).toBe(1);
    pc.shake(Number.NaN);
    pc.shake(-1);
    expect(pc.shakeLevel).toBe(1);
    // Nunca más de SHAKE_MAX (≈1°) y se mueve de verdad (no es un giro fijo).
    let maxAbs = 0;
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const a = pc.shakeAngles();
      expect(Math.abs(a.x)).toBeLessThanOrEqual(SHAKE_MAX.x + 1e-9);
      expect(Math.abs(a.y)).toBeLessThanOrEqual(SHAKE_MAX.y + 1e-9);
      expect(Math.abs(a.z)).toBeLessThanOrEqual(SHAKE_MAX.z + 1e-9);
      maxAbs = Math.max(maxAbs, Math.abs(a.x), Math.abs(a.z));
      seen.add(a.x.toFixed(4));
      pc.tickFeel(1 / 60);
    }
    expect(maxAbs).toBeGreaterThan(0.005);
    expect(seen.size).toBeGreaterThan(10);
    for (let i = 0; i < 30; i++) pc.tickFeel(1 / 60);
    expect(pc.shakeLevel).toBe(0);
    expect(pc.shakeAngles()).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('salto que perdona: un pelín tarde al salir de un borde aún salta; tras saltar, no hay doble salto', () => {
    expect(jumpDecision(true, 0, 0, 0)).toBeNull();
    expect(jumpDecision(true, COYOTE_TIME, 0, 0.1)).toBe('ground');
    // Acaba de dejar el suelo (cayendo) y quedan unos ms de margen.
    expect(jumpDecision(false, COYOTE_TIME * 0.5, -1, 0.1)).toBe('late');
    // Sin margen (lleva rato en el aire) o subiendo (ya saltó): nada.
    expect(jumpDecision(false, 0, -1, 0.1)).toBeNull();
    expect(jumpDecision(false, COYOTE_TIME, 3, 0.1)).toBeNull();
    expect(jumpDecision(false, COYOTE_TIME, -1, Number.NaN)).toBeNull();
    expect(COYOTE_TIME).toBeGreaterThan(0.05);
    expect(COYOTE_TIME).toBeLessThanOrEqual(0.15);
  });

  it('con «movimiento de cámara» a 0 no hay sacudida (ajuste para quien se marea)', () => {
    const pc = controller(0);
    pc.shake(1);
    pc.tickFeel(1 / 60);
    const a = pc.shakeAngles();
    expect(a.x === 0 && a.y === 0 && a.z === 0).toBe(true);
  });

  it('el aterrizaje rebota como un muelle: se hunde, sube un pelín por encima y se asienta, igual a 30 y a 144 fps', () => {
    const run = (fps: number): { min: number; max: number; end: number; tPeak: number } => {
      const pc = controller();
      pc.land(1);
      let min = 0;
      let max = 0;
      let tPeak = 0;
      for (let t = 0; t < 1.2; t += 1 / fps) {
        pc.tickFeel(1 / fps);
        if (pc.landKick > max) {
          max = pc.landKick;
          tPeak = t;
        }
        min = Math.min(min, pc.landKick);
      }
      return { min, max, end: pc.landKick, tPeak };
    };
    const a = run(60);
    // Hundimiento claro pero corto (pico antes de 0,15 s) y rebote visible sin marear.
    expect(a.max).toBeGreaterThan(0.3);
    expect(a.max).toBeLessThan(0.6);
    expect(a.tPeak).toBeLessThan(0.15);
    expect(a.min).toBeLessThan(-0.03);
    expect(a.min).toBeGreaterThan(-0.2);
    expect(Math.abs(a.end)).toBeLessThan(0.01);
    for (const fps of [30, 144]) {
      const b = run(fps);
      expect(Math.abs(b.max - a.max), `${fps} fps`).toBeLessThan(0.03);
      expect(Math.abs(b.min - a.min), `${fps} fps`).toBeLessThan(0.03);
    }
    // Golpes absurdos no rompen nada.
    const pc = controller();
    pc.land(Number.NaN);
    pc.land(50);
    for (let i = 0; i < 120; i++) pc.tickFeel(1 / 60);
    expect(Number.isFinite(pc.landKick)).toBe(true);
    expect(Math.abs(pc.landKick)).toBeLessThan(0.01);
  });

  it('los impactos de las herramientas sacuden la cámara; empezar o fallar, no', () => {
    const h = harness();
    const shakes: number[] = [];
    (h.ctx.player as unknown as { shake: (k: number) => void }).shake = (k) => shakes.push(k);
    h.ia.toolUsed('martillo', 'start');
    h.ia.toolUsed('gancho', 'fail');
    expect(shakes).toEqual([]);
    h.ia.toolUsed('martillo', 'hit');
    h.ia.toolUsed('gancho', 'hit');
    h.ia.toolUsed('cana', 'hit');
    expect(shakes).toEqual([TOOL_SHAKE['martillo']!.hit, TOOL_SHAKE['gancho']!.hit, TOOL_SHAKE['cana']!.hit]);
    for (const k of shakes) {
      // Se nota (≥ 0,1° de giro) pero no marea (≤ 0,5°): el giro va con el cuadrado.
      expect(k * k * SHAKE_MAX.x).toBeGreaterThan(0.0017);
      expect(k * k * SHAKE_MAX.x).toBeLessThan(0.0088);
    }
  });

  it('martillazo con «hit-stop»: la acción se congela un instante en cada golpe sin perder el ritmo', () => {
    type Peek = { action: { t: number } | null };
    const swings = (stop: boolean): { hits: number; frozen: number } => {
      const cam = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 100);
      const vm = new ViewModel(cam);
      const mo = { bobPhase: 0, bobAmount: 0, yaw: 0, pitch: 0, landKick: 0, light: 1 };
      vm.show('martillo');
      for (let i = 0; i < 30; i++) vm.update(1 / 60, mo, false);
      let hits = 0;
      let frozen = 0;
      let justHit = false;
      vm.play('swing', (ev) => {
        if (ev !== 'hit') return;
        hits++;
        justHit = true;
        if (stop) vm.hitStop(HIT_STOP);
      });
      for (let frame = 0; frame < 120; frame++) {
        const before = (vm as unknown as Peek).action?.t ?? 0;
        const wasHit = justHit;
        justHit = false;
        vm.update(1 / 60, mo, false);
        const after = (vm as unknown as Peek).action?.t ?? 0;
        if (wasHit && after === before) frozen++;
      }
      vm.dispose();
      return { hits, frozen };
    };
    const a = swings(false);
    const b = swings(true);
    expect(a.hits).toBeGreaterThanOrEqual(3);
    expect(a.frozen).toBe(0);
    // Cada golpe congela el frame siguiente, con el mismo ritmo (como mucho un golpe menos en 2 s).
    expect(b.frozen).toBe(b.hits);
    expect(b.hits).toBeGreaterThanOrEqual(a.hits - 1);
    expect(HIT_STOP).toBeGreaterThan(0.03);
    expect(HIT_STOP).toBeLessThanOrEqual(0.1);
  });

  it('gesto de reposo: solo estando quieto un buen rato, corto y suave, y se corta al moverse', () => {
    // La pose del gesto es 0 fuera de su duración y pequeña dentro.
    expect(fidgetPose(-1)).toEqual({ y: 0, rx: 0, rz: 0 });
    expect(fidgetPose(FIDGET_DUR)).toEqual({ y: 0, rx: 0, rz: 0 });
    for (let t = 0; t < FIDGET_DUR; t += 0.05) {
      const f = fidgetPose(t);
      expect(Math.abs(f.y)).toBeLessThanOrEqual(0.0121);
      expect(Math.abs(f.rx)).toBeLessThanOrEqual(0.071);
      expect(Math.abs(f.rz)).toBeLessThanOrEqual(0.091);
    }
    type Peek = { fidgetT: number };
    const cam = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 100);
    const vm = new ViewModel(cam);
    const still = { bobPhase: 0, bobAmount: 0, yaw: 0, pitch: 0, landKick: 0, light: 1 };
    const walking = { ...still, bobAmount: 1 };
    vm.show('martillo');
    // Andando nunca juguetea.
    let started = 0;
    for (let i = 0; i < 60 * 20; i++) {
      vm.update(1 / 60, walking, false);
      if ((vm as unknown as Peek).fidgetT >= 0) started++;
    }
    expect(started).toBe(0);
    // Quieto: el primer gesto llega entre FIDGET_EVERY[0]/2 y FIDGET_EVERY[1] s.
    let firstAt = -1;
    for (let i = 0; i < 60 * 20 && firstAt < 0; i++) {
      vm.update(1 / 60, still, false);
      if ((vm as unknown as Peek).fidgetT >= 0) firstAt = i / 60;
    }
    expect(firstAt).toBeGreaterThanOrEqual(FIDGET_EVERY[0] * 0.5 - 0.1);
    expect(firstAt).toBeLessThanOrEqual(FIDGET_EVERY[1]);
    // Moverse lo corta al momento.
    vm.update(1 / 60, walking, false);
    expect((vm as unknown as Peek).fidgetT).toBe(-1);
    vm.dispose();
  });

  it('sacar un objeto da un saltito: sube, se pasa un pelín (≤ 6 %) y se asienta', () => {
    expect(equipPop(0)).toBeCloseTo(0, 6);
    expect(equipPop(1)).toBeCloseTo(1, 6);
    let peak = 0;
    for (let u = 0; u <= 1; u += 0.01) peak = Math.max(peak, equipPop(u));
    expect(peak).toBeGreaterThan(1.02);
    expect(peak).toBeLessThan(1.06);
    expect(equipPop(-1)).toBe(equipPop(0));
    expect(equipPop(2)).toBe(equipPop(1));
  });

  it('«+3 Madera»: el cartel entra con rebote, sube siempre y se desvanece del todo al final de su vida', () => {
    expect(popScale(0)).toBeCloseTo(0, 5);
    expect(popScale(1)).toBeCloseTo(1, 5);
    let peak = 0;
    for (let t = 0; t <= 1; t += 0.02) peak = Math.max(peak, popScale(t));
    expect(peak).toBeGreaterThan(1.1);
    expect(peak).toBeLessThan(1.35);
    let lastRise = -1;
    for (let age = 0; age < POPUP_LIFE; age += 0.05) {
      const l = popupLook(age);
      expect(l.rise).toBeGreaterThanOrEqual(lastRise);
      lastRise = l.rise;
      expect(l.opacity).toBeGreaterThanOrEqual(0);
      expect(l.opacity).toBeLessThanOrEqual(1);
    }
    expect(popupLook(0.5).opacity).toBe(1);
    expect(popupLook(POPUP_LIFE).opacity).toBeCloseTo(0, 5);
    expect(popupLook(-0.1).opacity).toBe(0);
    // Al sumarse otra unidad da un saltito.
    expect(popupLook(0.6, 0.12).scale).toBeGreaterThan(popupLook(0.6).scale * 1.1);
  });

  it('carteles flotantes: se suman, se apilan en cascada, siguen al barco, se ocultan con los paneles y se van solos', () => {
    // DOM mínimo (Node no tiene): elementos con estilo, hijos y texto.
    class El {
      style: Record<string, string> = {};
      children: El[] = [];
      parentElement: El | null = null;
      textContent = '';
      innerHTML = '';
      className = '';
      src = '';
      alt = '';
      clientWidth = 0;
      clientHeight = 0;
      setAttribute(): void {}
      appendChild(c: El): El {
        c.parentElement = this;
        this.children.push(c);
        return c;
      }
      append(...cs: El[]): void {
        for (const c of cs) this.appendChild(c);
      }
      remove(): void {
        if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
      }
    }
    const g = globalThis as unknown as { document?: unknown };
    const had = g.document;
    g.document = { createElement: () => new El(), head: new El() };
    try {
      const container = new El();
      container.clientWidth = 1280;
      container.clientHeight = 720;
      const pops = new PickupPopups(container as unknown as HTMLElement);
      const root = pops.root as unknown as El;
      const shipRoot = new THREE.Group();
      const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 100);
      shipRoot.add(camera);
      camera.position.set(0, 1.6, 0);
      pops.gained('madera', 1, null, camera, shipRoot);
      pops.gained('madera', 2, null, camera, shipRoot);
      expect(pops.active.map((p) => `${p.id}+${p.qty}`)).toEqual(['madera+3']);
      expect(root.children[0]!.children.map((c) => c.textContent)).toContain('+3');
      // Varias cosas a la vez: en cascada (las siguientes esperan) y cada una en su carril.
      pops.gained('chatarra', 3, { x: 0, y: 1, z: -2 }, camera, shipRoot);
      pops.gained('tornillos', 3, null, camera, shipRoot);
      expect(pops.active.length).toBe(3);
      expect(pops.active[2]!.age).toBeLessThan(0);
      // Desconocidos o cantidades no positivas: nada.
      pops.gained('no_existe', 1, null, camera, shipRoot);
      pops.gained('madera', 0, null, camera, shipRoot);
      pops.needGained('thirst', 34, camera, shipRoot);
      expect(pops.active.length).toBe(4);
      pops.update(0.3, camera, shipRoot, true);
      const el = root.children[0]!;
      expect(el.style['transform']).toMatch(/^translate\(-?[\d.]+px, -?[\d.]+px\)/);
      expect(Number(el.style['opacity'])).toBeGreaterThan(0.5);
      // El barco se balancea (y la cámara con él): el cartel sigue en el mismo punto del barco,
      // así que en pantalla no se mueve de lado.
      const xOf = (e: El): number => Number(/translate\((-?[\d.]+)px/.exec(e.style['transform'] ?? '')?.[1]);
      const x0 = xOf(el);
      shipRoot.position.set(3, 0.5, -2);
      shipRoot.rotation.z = 0.05;
      pops.update(1 / 60, camera, shipRoot, true);
      expect(Number.isFinite(x0)).toBe(true);
      expect(Math.abs(xOf(el) - x0)).toBeLessThan(0.5);
      // Con un panel abierto se oculta la capa entera.
      pops.update(1 / 60, camera, shipRoot, false);
      expect(root.style['display']).toBe('none');
      pops.update(1 / 60, camera, shipRoot, true);
      expect(root.style['display']).toBe('');
      // Se van solos al acabar su vida; nunca más de POPUP_MAX a la vez.
      for (let i = 0; i < 20; i++) pops.gained(i % 2 ? 'madera' : 'tela', 1, null, camera, shipRoot);
      expect(pops.active.length).toBeLessThanOrEqual(POPUP_MAX);
      for (let t = 0; t < POPUP_LIFE + 1; t += 0.1) pops.update(0.1, camera, shipRoot, true);
      expect(pops.active.length).toBe(0);
      expect(root.children.length).toBe(0);
      pops.dispose();
      expect(root.parentElement).toBeNull();
    } finally {
      g.document = had;
    }
  });

  it('comer y beber hacen saltar la necesidad que sube de golpe («+34 Sed»); lo que sube despacio, no', () => {
    const base = { health: 80, hunger: 50, thirst: 60, energy: 70, mood: 50 };
    expect(needJumps(null, base)).toEqual([]);
    // Beber del depósito: la sed sube 34 de golpe; la energía, una décima (natural).
    expect(needJumps(base, { ...base, thirst: 94, energy: 70.1 })).toEqual([{ need: 'thirst', amount: 34 }]);
    // Un guiso: hambre y salud a la vez.
    expect(needJumps(base, { ...base, hunger: 80, health: 86 }).map((j) => j.need).sort()).toEqual(['health', 'hunger']);
    // Por debajo del umbral, bajadas, el ánimo y valores rotos no saltan.
    expect(needJumps(base, { ...base, thirst: 60 + NEED_POPUP_MIN - 0.5, hunger: 10, mood: 90 })).toEqual([]);
    expect(needJumps(base, { ...base, thirst: Number.NaN })).toEqual([]);
  });

  it('picada: el bocadillo «!» entra con rebote, existe en los efectos y se oculta con todo lo demás', () => {
    expect(alertPop(0)).toBeCloseTo(0, 5);
    expect(alertPop(0.22)).toBeCloseTo(1, 5);
    let peak = 0;
    for (let t = 0; t < 0.22; t += 0.01) peak = Math.max(peak, alertPop(t));
    expect(peak).toBeGreaterThan(1.1);
    expect(ALERT_SIZE).toBeGreaterThan(0.3);
    const fx = new ToolEffects(new THREE.Scene());
    expect(fx.alert.visible).toBe(false);
    fx.alert.visible = true;
    fx.hideAll();
    expect(fx.alert.visible).toBe(false);
    fx.dispose();
  });
});

/* ------------------------------------------------------------------ */
/* [habilidad] pelea con el pez y tirones del gancho                   */
/* ------------------------------------------------------------------ */
import { FishingTool, BITE_WINDOW } from '../src/game/tools/fishing';
import { hookFlight } from '../src/game/tools/hook';
import { fishVivo, HaulRhythm, HEAVY_PULL_TIME, PERFECT_SLACK, REEL_TIME, ReelGame, TUG_BEAT, zoneHalf } from '../src/game/tools/minigame';
import type { DebrisTarget, RailInfo } from '../src/game/tools/targets';

/** Generador pseudoaleatorio fijo (reloj y azar inyectados: pruebas deterministas). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function playReel(g: ReelGame, fps: number, strat: (g: ReelGame) => boolean): ReelGame {
  for (let i = 0; i < fps * (REEL_TIME + 1) && g.result === 'playing'; i++) g.step(1 / fps, strat(g));
  return g;
}

describe('[habilidad] pelea con el pez', () => {
  it('es determinista: mismo azar y mismas entradas, mismo resultado', () => {
    const a = playReel(new ReelGame(lcg(7), 0.5), 60, (g) => g.autoHold());
    const b = playReel(new ReelGame(lcg(7), 0.5), 60, (g) => g.autoHold());
    expect(a.result).toBe(b.result);
    expect(a.t).toBe(b.t);
    expect(a.tension).toBe(b.tension);
  });

  it('bien jugada se captura (y perfecta), a 30, 60 y 144 fps, en 3–6 s', () => {
    for (const vivo of [0, 0.4, 0.9]) {
      for (const fps of [30, 60, 144]) {
        const g = playReel(new ReelGame(lcg(3 + fps), vivo), fps, (x) => x.autoHold());
        expect(g.result, `vivo ${vivo} a ${fps} fps`).toBe('caught');
        expect(g.t).toBeGreaterThan(2.5);
        expect(g.t).toBeLessThan(REEL_TIME);
        expect(g.outTime).toBeLessThanOrEqual(PERFECT_SLACK);
        expect(g.perfect).toBe(true);
      }
    }
  });

  it('mantener el clic sin soltar rompe el sedal; no hacer nada deja escapar al pez', () => {
    const hold = playReel(new ReelGame(lcg(1), 0.2), 60, () => true);
    expect(hold.result).toBe('snapped');
    expect(hold.t).toBeLessThan(2);
    const idle = playReel(new ReelGame(lcg(1), 0.2), 60, () => false);
    expect(idle.result).toBe('escaped');
    expect(idle.t).toBeGreaterThanOrEqual(REEL_TIME - 1e-6);
  });

  it('fácil al principio: los peces pequeños del primer día son tranquilos (zona ancha y quieta al empezar)', () => {
    expect(fishVivo(0, 0)).toBeLessThan(0.15);
    expect(fishVivo(10, 1)).toBeGreaterThan(fishVivo(0, 1));
    expect(fishVivo(0, 1)).toBeGreaterThan(fishVivo(0, 0));
    expect(zoneHalf(fishVivo(0, 0))).toBeGreaterThan(zoneHalf(fishVivo(10, 1)));
    expect(fishVivo(Number.NaN, Number.NaN)).toBeGreaterThanOrEqual(0);
    const g = new ReelGame(lcg(9), 0.9);
    // Los primeros instantes la zona no se mueve y está al alcance desde la tensión inicial.
    expect(Math.abs(g.centerAt(0.5) - g.centerAt(0))).toBeLessThan(1e-9);
    // Zona siempre dentro de la barra y lejos del punto de rotura.
    for (let t = 0; t < REEL_TIME; t += 0.05) {
      const c = g.centerAt(t);
      expect(c - g.half).toBeGreaterThan(0);
      expect(c + g.half).toBeLessThanOrEqual(0.9 + 1e-9);
    }
  });

  it('un jugador torpe pero razonable (reacciona tarde) también la saca en los peces tranquilos', () => {
    let lag = 0;
    let wantHold = false;
    const g = playReel(new ReelGame(lcg(5), 0.1), 60, (x) => {
      if (++lag % 9 === 0) wantHold = x.tension < x.center;
      return wantHold;
    });
    expect(g.result).toBe('caught');
  });
});

function fishEnv(): { env: ToolEnv; caught: () => number; toasts: string[] } {
  let calls = 0;
  const toasts: string[] = [];
  const stats = { fishCaught: 0, daysSurvived: 0 };
  const sim = {
    state: { player: { pos: { x: 0, y: 3.2, z: 6 }, stats } },
    fishBiteDelay: () => 2,
    catchFish: () => {
      calls++;
      stats.fishCaught++;
      return { ok: true, msg: '¡Pescas un pescado!' };
    },
  };
  const env: ToolEnv = {
    ctx: { sim } as unknown as GameContext,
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
  return { env, caught: () => calls, toasts };
}

const RAIL = { ok: true, reason: null, nx: 0, nz: 1, edgeX: 0, edgeZ: 7, edgeDist: 0.5, posOk: true } as RailInfo;

function runUntil(f: FishingTool, phase: string, max = 20): number {
  let t = 0;
  while (f.phase !== phase && t < max) {
    f.update(1 / 60);
    f.late(1 / 60);
    t += 1 / 60;
  }
  return t;
}

describe('[habilidad] la caña con la pelea', () => {
  it('sin tocar nada se comporta como antes: pica, se escapa y vuelve a esperar, sin capturas', () => {
    const { env, caught, toasts } = fishEnv();
    const f = new FishingTool(env, lcg(2));
    f.cast(RAIL, { x: 0, y: 0, z: 1 });
    runUntil(f, 'bite');
    expect(f.phase).toBe('bite');
    const t = runUntil(f, 'waiting', 5);
    expect(f.phase).toBe('waiting');
    expect(t).toBeGreaterThan(BITE_WINDOW - 0.05);
    expect(t).toBeLessThan(BITE_WINDOW + 0.1);
    expect(caught()).toBe(0);
    // Ronda 9 (mostrar, no decir): sin aviso en el carril; lo cuentan el corcho que salta y la onda.
    expect(toasts).toEqual([]);
    expect(env.fx.root.children.some((c) => c.name === 'onda' && c.visible)).toBe(true);
    expect(f.game).toBeNull();
  });

  it('clic en la picada abre la pelea; jugada bien, captura (perfecta: premio de otra tirada y racha)', () => {
    const { env, caught, toasts } = fishEnv();
    const f = new FishingTool(env, lcg(4));
    f.cast(RAIL, { x: 0, y: 0, z: 1 });
    runUntil(f, 'bite');
    f.click();
    expect(f.phase).toBe('fight');
    // Una sola instrucción durante la pelea: la barra del minijuego (sin aviso «¡Tira!» encima).
    expect(f.prompt).toBeNull();
    let t = 0;
    while (f.phase === 'fight' && t < REEL_TIME + 1) {
      f.setHold(f.game!.autoHold());
      f.update(1 / 60);
      f.late(1 / 60);
      t += 1 / 60;
    }
    expect(f.lastFight).toEqual({ result: 'caught', perfect: true });
    expect(caught()).toBe(2);
    expect(f.streak).toBe(1);
    expect(toasts.some((s) => s.startsWith('¡Perfecta!'))).toBe(true);
    runUntil(f, 'idle', 3);
    expect(f.phase).toBe('idle');
  });

  it('clic en la picada y luego nada: el pez se escapa y se sigue esperando (sin captura)', () => {
    const { env, caught } = fishEnv();
    const f = new FishingTool(env, lcg(6));
    f.cast(RAIL, { x: 0, y: 0, z: 1 });
    runUntil(f, 'bite');
    f.click();
    f.setHold(false);
    runUntil(f, 'waiting', REEL_TIME + 1);
    expect(f.phase).toBe('waiting');
    expect(f.lastFight?.result).toBe('escaped');
    expect(caught()).toBe(0);
  });

  it('tirar sin soltar rompe el sedal: el corcho vuelve y hay que lanzar otra vez', () => {
    const { env, caught, toasts } = fishEnv();
    const f = new FishingTool(env, lcg(8));
    f.cast(RAIL, { x: 0, y: 0, z: 1 });
    runUntil(f, 'bite');
    f.click();
    f.setHold(true);
    runUntil(f, 'idle', 4);
    expect(f.phase).toBe('idle');
    expect(f.lastFight?.result).toBe('snapped');
    // Ronda 9: «¡Sedal roto!» lo dice la barra de la pelea (dos palabras), no un aviso en el carril.
    expect(toasts).not.toContain('¡Sedal roto!');
    expect(caught()).toBe(0);
    expect(env.fx.fishLine.line.geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
  });
});

describe('[habilidad] gancho: puntería y tirones', () => {
  it('sin tirones, un resto pesado se recoge igual (más despacio); acertar acelera, fallar no castiga', () => {
    const run = (clicks: 'none' | 'good' | 'bad'): number => {
      const r = new HaulRhythm(HEAVY_PULL_TIME);
      let t = 0;
      while (!r.finished && t < 10) {
        r.update(1 / 60);
        t += 1 / 60;
        if (clicks === 'good' && r.inWindow) expect(r.tug()).toBe('hit');
        if (clicks === 'bad' && !r.inWindow && Math.round(t * 60) % 7 === 0) r.tug();
      }
      return t;
    };
    const none = run('none');
    const good = run('good');
    const bad = run('bad');
    expect(none).toBeCloseTo(HEAVY_PULL_TIME, 1);
    expect(good).toBeLessThan(none * 0.7);
    expect(bad).toBeCloseTo(none, 1);
  });

  it('el cabo se tensa a pulsos regulares (pista para el tirón) y un pulso no vale dos veces', () => {
    const r = new HaulRhythm();
    const peaks: number[] = [];
    let prev = 0;
    for (let i = 0; i < 180; i++) {
      r.update(1 / 60);
      if (r.taut >= 0.8 && prev < 0.8) peaks.push(r.t);
      prev = r.taut;
    }
    expect(peaks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]! - peaks[i - 1]!).toBeCloseTo(TUG_BEAT, 1);
    const q = new HaulRhythm();
    while (!q.inWindow) q.update(1 / 60);
    expect(q.tug()).toBe('hit');
    q.update(0.2);
    expect(q.tug()).not.toBe('hit');
  });

  function hookEnv(): { env: ToolEnv; sim: Simulation; collected: number[] } {
    const sim = new Simulation(createNewGame(1));
    const collected: number[] = [];
    (sim as unknown as { collectDebris: (id: number) => unknown }).collectDebris = (id: number) => {
      collected.push(id);
      return { ok: true, msg: 'ok' };
    };
    const env: ToolEnv = {
      ctx: { sim, renderer: { worldRoot: new THREE.Group() } } as unknown as GameContext,
      vm: { play() {}, stop() {}, setPart() {}, kick() {} } as unknown as ViewModel,
      fx: new ToolEffects(new THREE.Scene()),
      handWorld: (_a, out) => out.set(0, 4.5, 6),
      shipToWorld: (x, y, z, out) => out.set(x, y, z),
      waterHeight: () => 0,
      sfx() {},
      toast() {},
      toolUsed() {},
    };
    return { env, sim, collected };
  }

  function target(sim: Simulation, kind: 'barril' | 'caja'): DebrisTarget {
    const d = spawnDebris(sim, kind, { x: 2, z: 14 });
    d.vel.x = 0;
    d.vel.z = 0;
    return { debris: d, dist: Math.hypot(d.pos.x, d.pos.z - 6), point: { x: d.pos.x, y: 0.15, z: d.pos.z } };
  }

  function tick(h: HookTool, max: number, until: () => boolean): number {
    let t = 0;
    while (!until() && t < max) {
      h.update(1 / 60);
      h.late(1 / 60);
      t += 1 / 60;
    }
    return t;
  }

  it('apuntando bien engancha el barril (con tirones); apuntando lejos cae al agua sin recogerlo', () => {
    const { env, sim, collected } = hookEnv();
    const h = new HookTool(env);
    const t = target(sim, 'barril');
    h.throwAt(t, { at: { x: t.debris.pos.x + 0.5, y: 0, z: t.debris.pos.z }, radius: 2 });
    tick(h, 5, () => h.phase === 'pulling' || h.phase === 'retract');
    expect(h.phase).toBe('pulling');
    expect(h.haul).not.toBeNull();
    const pullT = tick(h, 6, () => h.phase !== 'pulling');
    expect(collected).toEqual([t.debris.id]);
    expect(pullT).toBeGreaterThan(HEAVY_PULL_TIME - 0.1);
    tick(h, 3, () => !h.busy);

    const h2 = new HookTool(env);
    const t2 = target(sim, 'barril');
    h2.throwAt(t2, { at: { x: t2.debris.pos.x + 6, y: 0, z: t2.debris.pos.z }, radius: 2 });
    tick(h2, 5, () => h2.phase === 'pulling' || h2.phase === 'retract');
    expect(h2.phase).toBe('retract');
    tick(h2, 3, () => !h2.busy);
    expect(collected).toEqual([t.debris.id]);
  });

  it('sin puntería (llamada antigua) y con un resto ligero, todo como antes: lo persigue y lo recoge en PULL_TIME', () => {
    const { env, sim, collected } = hookEnv();
    const h = new HookTool(env);
    const t = target(sim, 'caja');
    h.throwAt(t);
    const fly = tick(h, 5, () => h.phase === 'pulling');
    expect(fly).toBeLessThan(0.31 + hookFlight(t.dist) + 0.1);
    expect(h.haul).toBeNull();
    tick(h, 3, () => h.phase !== 'pulling');
    expect(collected).toEqual([t.debris.id]);
    expect(env.fx.hookRope.line.geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
  });

  it('la diana del garfio se oculta con datos no finitos y nunca deja NaN', () => {
    const fx = new ToolEffects(new THREE.Scene());
    fx.setMarker({ x: 1, y: 0, z: 9 }, true, 2);
    expect(fx.marker.visible).toBe(true);
    fx.setMarker({ x: Number.NaN, y: 0, z: 9 }, true, 2);
    expect(fx.marker.visible).toBe(false);
    fx.setMarker({ x: 1, y: 0, z: 9 }, false, Number.NaN);
    expect(Number.isFinite(fx.marker.scale.x)).toBe(true);
    fx.hideAll();
    expect(fx.marker.visible).toBe(false);
    fx.dispose();
  });
});

describe('[foco] cámara que encuadra lo que se usa (paneles ligados al mundo)', async () => {
  const focus = await import('../src/game/tools/focus');
  const { cameraBoxes } = await import('../src/game/tools/targets');
  const { sweep, CAMERA_RADIUS } = await import('../src/game/tools/cameraRig');
  const { talkPose, TALK_WAVE } = await import('../src/render/NpcView');

  const newSim = (seed = 7): Simulation => new Simulation(createNewGame(seed));
  /** Pose de los ojos del jugador mirando a un punto. */
  const eyeLooking = (sim: Simulation, target: V3): import('../src/game/tools/focus').CamPose => {
    const p = sim.state.player.pos;
    const eye = { x: p.x, y: p.y + EYE_HEIGHT, z: p.z };
    const yp = yawPitchTo(eye, target);
    return { ...eye, yaw: yp.yaw, pitch: yp.pitch, fov: 72 };
  };
  /** Posición horizontal en pantalla (0..1) de un punto visto desde una pose. */
  const screenX = (pose: import('../src/game/tools/focus').CamPose, t: V3, aspect: number): number => {
    const dy = wrapAngle(Math.atan2(-(t.x - pose.x), -(t.z - pose.z)) - pose.yaw);
    const halfH = Math.atan(Math.tan(((pose.fov * Math.PI) / 180) / 2) * aspect);
    return (1 - Math.tan(dy) / Math.tan(halfH)) / 2;
  };
  const free = (sim: Simulation, a: V3, b: V3): boolean => sweep(a, b, cameraBoxes(sim.layout), CAMERA_RADIUS * 0.9) >= 0.999;

  it('el desvío de la mirada deja el objeto en el 40 % izquierdo (centrado con ventanas estrechas)', () => {
    const off = focus.screenOffsetYaw(60, 16 / 9);
    expect(off).toBeGreaterThan(0.3);
    expect(focus.screenOffsetYaw(60, 16 / 9, 0.5)).toBeCloseTo(0, 9);
    const pose = { x: 0, y: 0, z: 0, yaw: -off, pitch: 0, fov: 60 };
    expect(screenX(pose, { x: 0, y: 0, z: -5 }, 16 / 9)).toBeCloseTo(focus.FOCUS_SCREEN_X, 5);
  });

  it('habitante: primer plano de cabeza y torso a su altura, a la izquierda, más cerca y sin atravesar paredes', () => {
    const sim = newSim();
    const npc = sim.state.npcs.find((n) => n.awayUntil === null)!;
    npc.activity = 'idle';
    // El jugador a 2 m del gatito, mirándolo.
    const p = sim.state.player.pos;
    p.x = npc.pos.x + 2;
    p.y = npc.pos.y;
    p.z = npc.pos.z;
    const eye = eyeLooking(sim, { x: npc.pos.x, y: npc.pos.y + 0.8, z: npc.pos.z });
    const shot = focus.focusShot({ req: { kind: 'npc', npcId: npc.id }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 })!;
    expect(shot).not.toBeNull();
    expect(shot.npcId).toBe(npc.id);
    expect(shot.target.y).toBeCloseTo(npc.pos.y + 0.8 * npc.appearance.height, 5);
    const d = Math.hypot(shot.pose.x - shot.target.x, shot.pose.y - shot.target.y, shot.pose.z - shot.target.z);
    expect(d).toBeLessThanOrEqual(1.56);
    expect(shot.pose.fov).toBeLessThan(72);
    if (!shot.fallback) {
      expect(d).toBeGreaterThanOrEqual(focus.FOCUS_MIN_DIST);
      expect(free(sim, shot.target, shot.pose)).toBe(true);
    }
    expect(screenX(shot.pose, shot.target, 16 / 9)).toBeCloseTo(focus.FOCUS_SCREEN_X, 2);
    // A su altura: casi horizontal.
    expect(Math.abs(shot.pose.pitch)).toBeLessThan(0.3);
    // Ventana estrecha: el panel va centrado y el gatito también.
    const narrow = focus.focusShot({ req: { kind: 'npc', npcId: npc.id }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 4 / 3, viewWidth: 900 })!;
    expect(screenX(narrow.pose, narrow.target, 4 / 3)).toBeCloseTo(0.5, 2);
    // …y más arriba: el diálogo va abajo y no puede taparle la cara.
    const up = Math.atan2(narrow.target.y - narrow.pose.y, Math.hypot(narrow.target.x - narrow.pose.x, narrow.target.z - narrow.pose.z)) - narrow.pose.pitch;
    expect(0.5 - Math.tan(up) / Math.tan((narrow.pose.fov * Math.PI) / 360) / 2).toBeCloseTo(focus.TALK_SCREEN_Y_NARROW, 2);
    // Un habitante de expedición no tiene foco.
    npc.awayUntil = sim.state.time + 100;
    npc.activity = 'away';
    expect(focus.focusShot({ req: { kind: 'npc', npcId: npc.id }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 })).toBeNull();
  });

  it('charla con una mesa en medio: la cámara sube o se aparta para que ninguna taza tape la cara', () => {
    const sim = newSim();
    const mesa = sim.layout.props.find((p) => p.kind === 'mesa')!;
    expect(mesa).toBeTruthy();
    const c = mesa.collider!;
    const npc = sim.state.npcs.find((n) => n.awayUntil === null)!;
    npc.activity = 'idle';
    // El gatito a un lado de la mesa y el jugador al otro, como al sentarse a comer.
    const cz = (c.minZ + c.maxZ) / 2;
    const p = sim.state.player.pos;
    let checked = 0;
    for (const s of [-1, 1]) {
      npc.pos.x = s < 0 ? c.minX - 0.3 : c.maxX + 0.3;
      npc.pos.y = c.minY;
      npc.pos.z = cz;
      p.x = s < 0 ? c.maxX + 0.5 : c.minX - 0.5;
      p.y = c.minY;
      p.z = cz;
      const face = { x: npc.pos.x, y: npc.pos.y + 0.8 * npc.appearance.height + focus.TALK_FACE_UP, z: npc.pos.z };
      const shot = focus.focusShot({ req: { kind: 'npc', npcId: npc.id }, state: sim.state, layout: sim.layout, eye: eyeLooking(sim, face), fov: 72, aspect: 16 / 9, viewWidth: 1280 })!;
      if (!shot || shot.fallback) continue;
      checked++;
      // Sube por encima de la mesa o se aparta a un lado: la cara se ve y la cámara no pega con el mueble.
      expect(focus.tabletopBetween(sim.layout, shot.pose, face)).toBe(false);
      expect(focus.besideLowProp(sim.layout, shot.pose)).toBe(false);
      expect(free(sim, shot.target, shot.pose)).toBe(true);
    }
    expect(checked).toBeGreaterThan(0);
    // Con la cámara baja, la mesa sí estorbaba (la prueba mide algo de verdad).
    const face = { x: c.minX - 0.3, y: c.minY + 0.8 + focus.TALK_FACE_UP, z: cz };
    expect(focus.tabletopBetween(sim.layout, { x: c.minX + 1.2, y: c.minY + 0.91, z: cz }, face)).toBe(true);
  });

  it('estaciones y timón: encuadran su mueble sin salir de la habitación ni atravesar el techo', () => {
    const sim = newSim();
    let checked = 0;
    for (const m of sim.state.ship.modules) {
      const prop = sim.layout.props.find((pp) => pp.moduleId === m.id && pp.interact);
      if (!prop) continue;
      // El jugador delante del mueble (a 1,4 m de su frente).
      const p = sim.state.player.pos;
      p.x = prop.x - Math.sin(prop.yaw) * 1.4;
      p.y = prop.y;
      p.z = prop.z - Math.cos(prop.yaw) * 1.4;
      const eye = eyeLooking(sim, { x: prop.x, y: prop.y + 0.8, z: prop.z });
      const req = prop.interact === 'timon' ? ({ kind: 'helm' } as const) : ({ kind: 'station', moduleId: m.id } as const);
      const shot = focus.focusShot({ req, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 });
      expect(shot, m.type).not.toBeNull();
      const lim = verticalLimits(sim.layout, { x: shot!.pose.x, y: p.y, z: shot!.pose.z });
      expect(shot!.pose.y, m.type).toBeLessThanOrEqual(lim.ceil);
      if (!shot!.fallback) expect(free(sim, shot!.target, shot!.pose), m.type).toBe(true);
      expect(screenX(shot!.pose, shot!.target, 16 / 9), m.type).toBeCloseTo(focus.FOCUS_SCREEN_X, 2);
      expect([shot!.pose.x, shot!.pose.y, shot!.pose.z, shot!.pose.yaw, shot!.pose.pitch, shot!.pose.fov].every(Number.isFinite)).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
  });

  it('estación vista de lado: encuadra el mueble al que se mira y desde su frente (no un tablero liso)', () => {
    const sim = newSim();
    const desp = sim.layout.props.find((pp) => pp.kind === 'despensa')!;
    const fogon = sim.layout.props.find((pp) => pp.kind === 'fogon')!;
    // El jugador, pegado al costado de la despensa (donde se atascaba la escena del primer día).
    Object.assign(sim.state.player.pos, { x: -11.94, y: desp.y, z: 7.01 });
    const eye = eyeLooking(sim, { x: desp.x, y: desp.y + 1, z: desp.z });
    const shot = focus.focusShot({ req: { kind: 'station', moduleId: desp.moduleId }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 })!;
    expect(shot).not.toBeNull();
    expect(Math.hypot(shot.target.x - desp.x, shot.target.z - desp.z)).toBeLessThan(0.01);
    // La cámara queda por delante del mueble (su frente mira a −z local).
    const front = { x: -Math.sin(desp.yaw), z: -Math.cos(desp.yaw) };
    expect((shot.pose.x - desp.x) * front.x + (shot.pose.z - desp.z) * front.z).toBeGreaterThan(0.4);
    // Mirando al fogón, se encuadra el fogón.
    const eye2 = eyeLooking(sim, { x: fogon.x, y: fogon.y + 0.8, z: fogon.z });
    const shot2 = focus.focusShot({ req: { kind: 'station', moduleId: fogon.moduleId }, state: sim.state, layout: sim.layout, eye: eye2, fov: 72, aspect: 16 / 9, viewWidth: 1280 })!;
    expect(Math.hypot(shot2.target.x - fogon.x, shot2.target.z - fogon.z)).toBeLessThan(0.01);
  });

  it('sin balanceo de cámara, el foco corta tras un parpadeo corto (≈0,2 s) y no a pantalla descubierta', () => {
    const t = TRANSITION_TIMING.parpadeo;
    expect(t.inDur + t.hold + t.outDur).toBeGreaterThanOrEqual(0.15);
    expect(t.inDur + t.hold + t.outDur).toBeLessThanOrEqual(0.25);
    expect(focus.focusKey(null)).toBe('');
    expect(focus.focusKey({ kind: 'npc', target: { x: 0, y: 0, z: 0 }, pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 60 }, avatar: false, npcId: 'a', fallback: false })).toBe('npc:a');
  });

  it('inventario: de frente a tu gatito si hay sitio; encerrado entre paredes, el mundo se queda como está', () => {
    const sim = newSim();
    const s = sim.collision.safeSpawn();
    Object.assign(sim.state.player.pos, s);
    sim.state.player.yaw = 0.4;
    const eye = { x: s.x, y: s.y + EYE_HEIGHT, z: s.z, yaw: 0.4, pitch: 0, fov: 72 };
    const shot = focus.focusShot({ req: { kind: 'inventory' }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 });
    expect(shot).not.toBeNull();
    expect(shot!.avatar).toBe(true);
    // La cámara queda delante del gatito (mira hacia él, de cara).
    const f = lookDir(0.4, 0);
    expect((shot!.pose.x - s.x) * f.x + (shot!.pose.z - s.z) * f.z).toBeGreaterThan(0.5);
    // Rodeado de obstáculos: sin foco.
    const box = (dx: number, dz: number) => ({ minX: s.x + dx - 0.2, maxX: s.x + dx + 0.2, minY: s.y - 1, maxY: s.y + 3, minZ: s.z + dz - 0.2, maxZ: s.z + dz + 0.2 });
    const ring = [];
    for (let i = 0; i < 24; i++) ring.push(box(Math.cos((i / 24) * Math.PI * 2) * 0.75, Math.sin((i / 24) * Math.PI * 2) * 0.75));
    expect(focus.focusShot({ req: { kind: 'inventory' }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280, obstacles: ring })).toBeNull();
    // Paneles sin objeto: nada.
    expect(focus.focusShot({ req: null, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 })).toBeNull();
    expect(focus.focusShot({ req: { kind: 'station', moduleId: -5 }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 })).toBeNull();
  });

  it('el deslizamiento dura FOCUS_TIME con ida y vuelta suaves (reloj inyectado) y es un corte sin movimiento de cámara', () => {
    const shot = { kind: 'npc' as const, target: { x: 0, y: 1, z: 0 }, pose: { x: 2, y: 1, z: 0, yaw: 1.2, pitch: -0.1, fov: 56 }, avatar: false, npcId: 'a', fallback: false };
    const player = { x: 0, y: 1.6, z: 3, yaw: 0, pitch: 0, fov: 72 };
    const d = new focus.FocusDriver();
    expect(d.pose(player)).toEqual(player);
    d.update(focus.FOCUS_TIME / 2, shot);
    expect(d.t).toBeCloseTo(0.5, 6);
    expect(d.blend).toBeCloseTo(0.5, 6);
    const mid = d.pose(player);
    expect(mid.x).toBeCloseTo(1, 6);
    expect(mid.fov).toBeCloseTo(64, 6);
    // Ease-in-out: lento al principio y al final.
    expect(focus.easeInOut(0.1)).toBeLessThan(0.1);
    expect(focus.easeInOut(0.9)).toBeGreaterThan(0.9);
    d.update(focus.FOCUS_TIME, shot);
    expect(d.t).toBe(1);
    expect(d.pose(player)).toEqual(shot.pose);
    expect(d.age).toBeCloseTo(focus.FOCUS_TIME * 1.5, 6);
    // Al cerrar vuelve desde el último encuadre hasta la vista del jugador.
    d.update(focus.FOCUS_TIME / 2, null);
    expect(d.active).toBe(true);
    expect(d.pose(player).x).toBeCloseTo(1, 6);
    d.update(focus.FOCUS_TIME, null);
    expect(d.active).toBe(false);
    expect(d.shot).toBeNull();
    expect(d.pose(player)).toEqual(player);
    // Con cameraMotion = 0: corte.
    d.update(0.016, shot, 0);
    expect(d.t).toBe(1);
    d.update(0.016, null, 0);
    expect(d.t).toBe(0);
    // Los ángulos van por el camino corto.
    expect(focus.mixPose({ ...player, yaw: 3.0 }, { ...player, yaw: -3.0 }, 0.5).yaw).toBeCloseTo(Math.PI, 3);
    // Del encuadre de un panel al de otro (timón → comercio): se desliza desde donde estaba, sin corte.
    const d2 = new focus.FocusDriver();
    const other = { ...shot, kind: 'trade' as const, npcId: null, pose: { x: -4, y: 2, z: 1, yaw: -0.5, pitch: 0, fov: 66 } };
    d2.update(focus.FOCUS_TIME, shot);
    expect(d2.pose(player)).toEqual(shot.pose);
    d2.update(0.01, other);
    const p1 = d2.pose(player);
    expect(Math.hypot(p1.x - shot.pose.x, p1.z - shot.pose.z)).toBeLessThan(0.05);
    d2.update(focus.FOCUS_TIME, other);
    expect(d2.pose(player)).toEqual(other.pose);
  });

  it('con el foco puesto no se dibuja la zarpa en primer plano', () => {
    const ctx = { settings: { fov: 72, perspective: 'first', sensitivity: 2.2, invertY: false, cameraMotion: 1 }, input: new FakeInput() } as unknown as GameContext;
    const pc = new PlayerController(ctx, {} as PlayerAvatar);
    expect(pc.firstPersonView).toBe(true);
    pc.focus.update(0.1, { kind: 'station', target: { x: 0, y: 0, z: 0 }, pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 60 }, avatar: false, npcId: null, fallback: false });
    expect(pc.firstPersonView).toBe(false);
    pc.focus.update(1, null);
    expect(pc.firstPersonView).toBe(true);
  });

  it('el gatito con el que hablas se vuelve hacia ti, saluda y luego gesticula; sentado o andando sigue a lo suyo', () => {
    const base = { pose: 'stand' as const, tool: null, carry: false, limp: false, x: 0, y: 0, z: 0, yaw: 0, snap: false, blanket: null };
    const me = { x: 2, y: 0, z: 0, age: 0.2 };
    const wave = talkPose(base, me, 0);
    expect(wave.pose).toBe('wave');
    // Mira hacia +x (yaw = −π/2).
    expect(wave.yaw).toBeCloseTo(-Math.PI / 2, 6);
    expect(talkPose(base, { ...me, age: TALK_WAVE + 0.1 }, 0).pose).toBe('talk');
    const sit = { ...base, pose: 'sit' as const, snap: true };
    expect(talkPose(sit, me, 0)).toBe(sit);
    expect(talkPose(base, me, 1.2)).toBe(base);
  });
});

describe('[ola2 cámara] asomarse a la borda, recompensa, gatitos que te miran, timón y despertar', async () => {
  const lean = await import('../src/game/tools/lean');
  const reward = await import('../src/game/tools/reward');
  const focus = await import('../src/game/tools/focus');
  const targets = await import('../src/game/tools/targets');
  const { cameraInsideNpc, NPC_NEAR_HIDE } = await import('../src/render/NpcView');
  const { doorFacingYaw, WAKE_QUIET } = await import('../src/game/PlayerController');
  const { sweep, CAMERA_RADIUS } = await import('../src/game/tools/cameraRig');
  const newSim = (seed = 7): Simulation => new Simulation(createNewGame(seed));
  const base = { tool: 'cana', busy: false, deckOk: true, edgeDist: 1.2, nx: 0, nz: 1, yaw: Math.PI, pitch: -0.4 };

  it('se asoma con la caña o el gancho junto a la borda mirando al agua; nada con otra cosa, lejos o mirando dentro', () => {
    expect(lean.leanAmount(base)).toBeGreaterThan(0.95);
    expect(lean.leanAmount({ ...base, tool: 'gancho' })).toBeGreaterThan(0.95);
    expect(lean.leanAmount({ ...base, tool: 'martillo' })).toBe(0);
    expect(lean.leanAmount({ ...base, tool: null })).toBe(0);
    expect(lean.leanAmount({ ...base, deckOk: false })).toBe(0);
    expect(lean.leanAmount({ ...base, edgeDist: lean.LEAN_START_DIST + 0.1 })).toBe(0);
    // De espaldas a la borda (mirando hacia dentro del barco) o al cielo, no.
    expect(lean.leanAmount({ ...base, yaw: 0 })).toBe(0);
    expect(lean.leanAmount({ ...base, pitch: 0.8 })).toBe(0);
    // Con el sedal en el agua se mantiene asomado aunque gire la vista.
    expect(lean.leanAmount({ ...base, yaw: 0, busy: true })).toBeGreaterThan(0.8);
    expect(lean.leanAmount({ ...base, edgeDist: NaN })).toBe(0);
  });

  it('al asomarse la cámara sube y avanza hasta la barandilla sin pasarla, y una pared la frena', () => {
    const eye = { x: 0, y: 4.8, z: 6.8 };
    const off = lean.leanOffset(eye, 1, { edgeDist: 1.2, nx: 0, nz: 1 }, []);
    expect(off.y).toBeCloseTo(lean.LEAN_UP, 5);
    expect(off.z).toBeGreaterThan(0.9);
    expect(off.z).toBeLessThanOrEqual(1.2 - lean.LEAN_EDGE_GAP + 1e-9);
    expect(off.x).toBeCloseTo(0, 9);
    // A medias: la mitad.
    const half = lean.leanOffset(eye, 0.5, { edgeDist: 1.2, nx: 0, nz: 1 }, []);
    expect(half.y).toBeCloseTo(lean.LEAN_UP / 2, 5);
    // Pared delante: se recorta.
    const wall = { minX: -2, maxX: 2, minY: 3, maxY: 7, minZ: 7.2, maxZ: 7.4 };
    const blocked = lean.leanOffset(eye, 1, { edgeDist: 1.2, nx: 0, nz: 1 }, [wall]);
    expect(eye.z + blocked.z).toBeLessThan(7.2 - lean.LEAN_RADIUS + 0.01);
    expect(lean.leanOffset(eye, 0, { edgeDist: 1.2, nx: 0, nz: 1 }, [])).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('en tercera persona, asomado, el pivote se acerca a la borda y sube; la cámara mira más abajo', () => {
    const a = lean.leanArm(1, { edgeDist: 1.3, nx: 0, nz: 1 });
    expect(a.lift).toBeGreaterThan(0.3);
    expect(a.pitchBias).toBeLessThan(-0.1);
    expect(a.shift.z).toBeGreaterThan(0.5);
    expect(a.shift.z).toBeLessThanOrEqual(lean.LEAN_ARM_SHIFT);
    const zero = lean.leanArm(0, { edgeDist: 1.3, nx: 0, nz: 1 });
    expect(zero).toEqual({ length: 1, lift: 0, shoulder: 1, pitchBias: -0, shift: { x: 0, z: 0 } });
    // computeArm aplica la subida y el desplazamiento del pivote.
    const sim = newSim();
    const feet = { ...sim.state.player.pos };
    const plain = computeArm({ layout: sim.layout, feet, yaw: 0, pitch: -0.3, length: ARM_LENGTH });
    const lifted = computeArm({ layout: sim.layout, feet, yaw: 0, pitch: -0.3, length: ARM_LENGTH, lift: 0.5, shift: { x: 0.4, z: 0 } });
    expect(lifted.pivot.y).toBeGreaterThan(plain.pivot.y + 0.2);
    expect(lifted.pivot.x).toBeGreaterThan(plain.pivot.x + 0.1);
  });

  it('el director de recompensas: espera, no repite, enfría entre momentos y caduca', () => {
    const d = new reward.RewardDirector();
    expect(d.push({ kind: 'pez', item: 'sardina', key: 'pez:sardina' })).toBe(true);
    expect(d.push({ kind: 'pez', item: 'sardina', key: 'pez:sardina' })).toBe(false);
    // Con un panel abierto (no libre) espera.
    for (let i = 0; i < 4; i++) expect(d.update(0.25, false)).toBeNull();
    expect(d.active).toBe(false);
    expect(d.update(0.1, true)).toBe('start');
    expect(d.current?.item).toBe('sardina');
    expect(d.played).toBe(1);
    // El salto con clic no vale nada más empezar; luego sí.
    expect(d.skip()).toBe(false);
    d.update(0.5, true);
    let ev: string | null = null;
    for (let i = 0; i < 40 && ev !== 'end'; i++) ev = d.update(0.1, true);
    expect(ev).toBe('end');
    // Otro justo después espera al enfriamiento.
    d.push({ kind: 'objeto', item: 'cana', key: 'objeto:cana' });
    expect(d.update(1, true)).toBeNull();
    let started = false;
    for (let t = 0; t < reward.REWARD_COOLDOWN + 2 && !started; t += 0.25) started = d.update(0.25, true) === 'start';
    expect(started).toBe(true);
    // Lo que espera demasiado se descarta; la cola es corta y el rango se cuela.
    const q = new reward.RewardDirector();
    q.push({ kind: 'pez', item: 'a', key: 'a' });
    q.push({ kind: 'pez', item: 'b', key: 'b' });
    q.push({ kind: 'rango', item: null, key: 'r' });
    expect(q.pending).toBe(reward.REWARD_QUEUE);
    for (let i = 0; i < 4 && !q.active; i++) q.update(0.25, true);
    expect(q.current?.kind).toBe('rango');
    const old = new reward.RewardDirector();
    old.push({ kind: 'pez', item: 'a', key: 'a' });
    for (let t = 0; t < reward.REWARD_MAX_WAIT + 1; t += 0.25) old.update(0.25, false);
    expect(old.pending).toBe(0);
    // Sin sitio para la cámara se corta enseguida (sin dejar quieto al jugador).
    const c = new reward.RewardDirector();
    c.push({ kind: 'objeto', item: 'cana', key: 'c' });
    for (let i = 0; i < 4 && !c.active; i++) c.update(0.25, true);
    expect(c.active).toBe(true);
    c.cut();
    expect(c.update(1 / 60, true)).toBe('end');
    // Desactivado (escenas): no acepta nada.
    const off = new reward.RewardDirector();
    off.enabled = false;
    expect(off.push({ kind: 'pez', item: 'a', key: 'a' })).toBe(false);
  });

  it('la Pecera: especie nueva o récord merecen el momento; la primera herramienta de un tipo, también', () => {
    const before = new Map([['sardina', { n: 2, best: 18 }]]);
    expect(reward.fishNews(before, new Map([...before, ['dorada', { n: 1, best: 30 }]]))).toEqual({ id: 'dorada', isNew: true });
    expect(reward.fishNews(before, new Map([['sardina', { n: 3, best: 21 }]]))).toEqual({ id: 'sardina', isNew: false });
    expect(reward.fishNews(before, new Map([['sardina', { n: 3, best: 18 }]]))).toBeNull();
    expect(reward.rewardWorthy('cana')).toBe(true);
    expect(reward.rewardWorthy('martillo')).toBe(true);
    expect(reward.rewardWorthy('madera')).toBe(false);
    expect(reward.rewardWorthy('nada')).toBe(false);
    // La escucha del bus: itemGained de una herramienta nueva empuja un momento; repetida, no.
    const sim = newSim();
    const d = new reward.RewardDirector();
    const inv = sim.state.player.inventory;
    for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i]?.id === 'cana') inv.slots[i] = null;
    const w = new reward.RewardWatch({ sim, bus: sim.bus }, d);
    // Apunta lo que ya se tenía: sacar del almacén el martillo de siempre no se celebra.
    w.update();
    const hadHammer = countItem(inv, 'martillo') > 0;
    sim.bus.emit('itemGained', { id: 'martillo', qty: 1 });
    if (hadHammer) expect(d.pending).toBe(0);
    d.reset();
    addItem(inv, 'cana', 1);
    sim.bus.emit('itemGained', { id: 'cana', qty: 1 });
    expect(d.pending).toBe(1);
    sim.bus.emit('itemGained', { id: 'cana', qty: 1 });
    sim.bus.emit('itemGained', { id: 'madera', qty: 3 });
    expect(d.pending).toBe(1);
    // Un pez nuevo en la Pecera.
    w.update();
    sim.state.collection = { fish: { caballa: { n: 1, best: 30, first: 0 } }, seq: 0 };
    w.update();
    expect(d.pending).toBe(2);
    expect(hadHammer).toBe(true);
    w.dispose();
  });

  it('inventario: tu gatito se ve entero y pequeño; en un sitio estrecho la cámara se acerca y abre el FOV', () => {
    const sim = newSim();
    const s = sim.collision.safeSpawn();
    Object.assign(sim.state.player.pos, s);
    sim.state.player.yaw = 0.4;
    const eye = { x: s.x, y: s.y + EYE_HEIGHT, z: s.z, yaw: 0.4, pitch: 0, fov: 72 };
    // Fracción del alto de la pantalla que ocupa el chibi (~1,27 m) visto desde la pose.
    const frac = (shot: NonNullable<ReturnType<typeof focus.focusShot>>): number => {
      const d = Math.hypot(shot.pose.x - shot.target.x, shot.pose.y - shot.target.y, shot.pose.z - shot.target.z);
      return 1.27 / (2 * d * Math.tan((shot.pose.fov * Math.PI) / 360));
    };
    const open = focus.focusShot({ req: { kind: 'inventory' }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 });
    expect(open).not.toBeNull();
    expect(Math.hypot(open!.pose.x - open!.target.x, open!.pose.z - open!.target.z)).toBeGreaterThanOrEqual(focus.INVENTORY_MIN_DIST - 0.05);
    // Entero (de las orejas a las patas) y pequeño: menos de la mitad del alto (antes, la cabezota
    // ocupaba la izquierda de la pantalla).
    expect(frac(open!)).toBeLessThan(0.5);
    // Rodeado de paredes a ~2,2 m (camarote estrecho): no las atraviesa, se acerca y abre el FOV.
    const box = (dx: number, dz: number) => ({ minX: s.x + dx - 0.2, maxX: s.x + dx + 0.2, minY: s.y - 1, maxY: s.y + 3, minZ: s.z + dz - 0.2, maxZ: s.z + dz + 0.2 });
    const ring = [];
    for (let i = 0; i < 32; i++) ring.push(box(Math.cos((i / 32) * Math.PI * 2) * 2.2, Math.sin((i / 32) * Math.PI * 2) * 2.2));
    const tight = focus.focusShot({ req: { kind: 'inventory' }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280, obstacles: ring });
    expect(tight).not.toBeNull();
    const dt = Math.hypot(tight!.pose.x - s.x, tight!.pose.z - s.z);
    expect(dt).toBeLessThan(2.2 - 0.2);
    expect(dt).toBeGreaterThanOrEqual(focus.INVENTORY_MIN_DIST - 0.05);
    expect(tight!.pose.fov).toBeGreaterThan(open!.pose.fov);
    expect(tight!.pose.fov).toBeLessThanOrEqual(focus.FOCUS_MAX_FOV + 1e-6);
    expect(frac(tight!)).toBeLessThan(0.5);
  });

  it('inventario en ventana estrecha o alta: en un camarote estrecho el FOV apenas se abre (no estira la cabezota)', () => {
    const sim = newSim();
    const s = sim.collision.safeSpawn();
    Object.assign(sim.state.player.pos, s);
    sim.state.player.yaw = 0.4;
    const eye = { x: s.x, y: s.y + EYE_HEIGHT, z: s.z, yaw: 0.4, pitch: 0, fov: 72 };
    const box = (dx: number, dz: number) => ({ minX: s.x + dx - 0.2, maxX: s.x + dx + 0.2, minY: s.y - 1, maxY: s.y + 3, minZ: s.z + dz - 0.2, maxZ: s.z + dz + 0.2 });
    const ring = [];
    for (let i = 0; i < 32; i++) ring.push(box(Math.cos((i / 32) * Math.PI * 2) * 2.2, Math.sin((i / 32) * Math.PI * 2) * 2.2));
    const wide = focus.focusShot({ req: { kind: 'inventory' }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280, obstacles: ring })!;
    expect(wide).not.toBeNull();
    for (const [aspect, viewWidth] of [[4 / 3, 900], [0.6, 600], [0.9, 1300]] as const) {
      const narrow = focus.focusShot({ req: { kind: 'inventory' }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect, viewWidth, obstacles: ring });
      expect(narrow).not.toBeNull();
      // Como mucho el tope estrecho (o el FOV base del plano, 72 × 0,9, si ya es mayor).
      expect(narrow!.pose.fov).toBeLessThanOrEqual(Math.max(focus.FOCUS_MAX_FOV_NARROW, 72 * 0.9) + 1e-6);
      expect(narrow!.pose.fov).toBeLessThan(wide.pose.fov);
    }
  });

  it('ajustes guardados: la migración de una sola vez pone la tercera persona; luego se respeta la elección', () => {
    expect(DEFAULT_SETTINGS.perspective).toBe('third');
    // Sin versión (la vista antigua de serie era la primera persona): pasa a tercera.
    const old = migrateSettings({ fov: 80, perspective: 'first', sensitivity: 3, extra: 7 });
    expect(old.perspective).toBe('third');
    expect(old.fov).toBe(80);
    expect(old.sensitivity).toBe(3);
    expect(old.version).toBe(SETTINGS_VERSION);
    // Campos que esta versión no conoce: se conservan.
    expect((old as unknown as { extra: number }).extra).toBe(7);
    expect(migrateSettings({ perspective: 'first', version: 1 }).perspective).toBe('third');
    // Ya migrado: si eligió primera persona (V o Ajustes), se queda.
    expect(migrateSettings({ ...old, perspective: 'first' }).perspective).toBe('first');
    expect(migrateSettings({ ...old, perspective: 'third' }).perspective).toBe('third');
    // Basura: valores por defecto.
    for (const bad of [null, 3, 'x', [], { fov: 'abc', volume: 9, quality: 'ultra', perspective: 'lado' }]) {
      const m = migrateSettings(bad);
      expect(m.perspective).toBe('third');
      expect(Number.isFinite(m.fov)).toBe(true);
      expect(m.volume).toBeLessThanOrEqual(1);
      expect(['baja', 'media', 'alta']).toContain(m.quality);
    }
  });

  it('inventario: si de frente cabe (aunque más cerca), la cámara no se va a la espalda de tu gatito', () => {
    const sim = newSim();
    const s = sim.collision.safeSpawn();
    Object.assign(sim.state.player.pos, s);
    const yaw = 0.4;
    sim.state.player.yaw = yaw;
    const eye = { x: s.x, y: s.y + EYE_HEIGHT, z: s.z, yaw, pitch: 0, fov: 72 };
    // Pared en arco por delante y a los lados (±120°) a 2,3 m; por detrás, sitio de sobra.
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const phi0 = Math.atan2(fz, fx);
    const arc = [];
    for (let i = -20; i <= 20; i++) {
      const a = phi0 + (i / 20) * 2.1;
      const x = s.x + Math.cos(a) * 2.3;
      const z = s.z + Math.sin(a) * 2.3;
      arc.push({ minX: x - 0.2, maxX: x + 0.2, minY: s.y - 1, maxY: s.y + 3, minZ: z - 0.2, maxZ: z + 0.2 });
    }
    const shot = focus.focusShot({ req: { kind: 'inventory' }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280, obstacles: arc });
    expect(shot).not.toBeNull();
    const vx = shot!.pose.x - s.x;
    const vz = shot!.pose.z - s.z;
    const len = Math.hypot(vx, vz);
    // De frente o de perfil (no más de ~115° de la cara), dentro del arco y con el FOV abierto.
    expect((vx * fx + vz * fz) / len).toBeGreaterThan(-0.42);
    expect(len).toBeLessThan(2.3 - 0.2);
    expect(len).toBeGreaterThanOrEqual(focus.INVENTORY_MIN_DIST - 0.05);
    expect(shot!.pose.fov).toBeGreaterThan(72 * 0.9);
  });

  it('encuadre de la recompensa: de frente a tu gatito, centrado, sin atravesar paredes', () => {
    const sim = newSim();
    const p = sim.state.player;
    p.yaw = 0.4;
    const eye = { x: p.pos.x, y: p.pos.y + EYE_HEIGHT, z: p.pos.z, yaw: p.yaw, pitch: 0, fov: 72 };
    const shot = focus.rewardShot({ state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9 });
    expect(shot).not.toBeNull();
    expect(shot!.reward).toBe(true);
    expect(shot!.avatar).toBe(true);
    expect(focus.focusKey(shot)).toContain('premio');
    // Delante del gatito (en el sentido de su mirada).
    const f = lookDir(p.yaw, 0);
    expect((shot!.pose.x - p.pos.x) * f.x + (shot!.pose.z - p.pos.z) * f.z).toBeGreaterThan(0.5);
    // Centrado: mira derecho al gatito.
    const yawTo = Math.atan2(-(shot!.target.x - shot!.pose.x), -(shot!.target.z - shot!.pose.z));
    expect(Math.abs(wrapAngle(yawTo - shot!.pose.yaw))).toBeLessThan(0.02);
    expect(sweep(shot!.target, shot!.pose, targets.cameraBoxes(sim.layout), CAMERA_RADIUS * 0.9)).toBeGreaterThan(0.999);
    // La vuelta del conductor del foco con un deslizamiento propio, más corto.
    const drv = new focus.FocusDriver();
    drv.update(reward.REWARD_SWOOP / 2, shot, 1, reward.REWARD_SWOOP);
    expect(drv.t).toBeCloseTo(0.5, 5);
  });

  it('timón: el foco enseña la rueda desde el sitio del timonel', () => {
    const sim = newSim();
    const wheel = sim.layout.props.find((pp) => pp.kind === 'timon')!;
    expect(wheel).toBeTruthy();
    const p = sim.state.player.pos;
    p.x = wheel.x - Math.sin(wheel.yaw) * 1.2;
    p.y = wheel.y;
    p.z = wheel.z - Math.cos(wheel.yaw) * 1.2;
    const eye = { x: p.x, y: p.y + EYE_HEIGHT, z: p.z, yaw: 0, pitch: 0, fov: 72 };
    const shot = focus.focusShot({ req: { kind: 'helm' }, state: sim.state, layout: sim.layout, eye, fov: 72, aspect: 16 / 9, viewWidth: 1280 })!;
    expect(shot).not.toBeNull();
    expect(Math.hypot(shot.target.x - wheel.x, shot.target.z - wheel.z)).toBeLessThan(0.01);
    // La cámara está del lado del frente de la rueda (−z local del mueble).
    const fx = -Math.sin(wheel.yaw);
    const fz = -Math.cos(wheel.yaw);
    if (!shot.fallback) expect((shot.pose.x - wheel.x) * fx + (shot.pose.z - wheel.z) * fz).toBeGreaterThan(0.3);
  });

  it('un gatito al que miras de cerca te presta atención; lejos, detrás de una pared o dormido, no', () => {
    const sim = newSim();
    const npc = sim.state.npcs.find((n) => n.awayUntil === null)!;
    npc.activity = 'walking';
    const feet = { x: npc.pos.x + 2.2, y: npc.pos.y, z: npc.pos.z };
    const head = { x: npc.pos.x, y: npc.pos.y + 0.85, z: npc.pos.z };
    expect(targets.scanAttention(aimAt(sim, feet, head))?.id).toBe(npc.id);
    // Mirando a otro lado, no.
    expect(targets.scanAttention(aimDir(sim, feet, 0, 0))?.id ?? null).not.toBe(npc.id);
    // Lejos, no.
    const far = { x: npc.pos.x + targets.ATTENTION_RANGE + 0.6, y: npc.pos.y, z: npc.pos.z };
    expect(targets.scanAttention(aimAt(sim, far, head))).toBeNull();
    npc.activity = 'sleeping';
    expect(targets.scanAttention(aimAt(sim, feet, head))).toBeNull();
  });

  it('la hoja abierta de una puerta tapa a un gatito («Hablar con…» exige verlo)', () => {
    const sim = newSim();
    const leaves = targets.doorLeafBoxes(sim.layout);
    expect(leaves.length).toBe(sim.layout.doors.length);
    for (const b of leaves) {
      expect([b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ].every(Number.isFinite)).toBe(true);
      expect(b.maxY - b.minY).toBeGreaterThan(1.8);
    }
    // Un gatito justo detrás de la hoja: no se le ofrece hablar desde el otro lado.
    const d = sim.layout.doors[0]!;
    const leaf = targets.doorLeafBox(sim.layout, d)!;
    const cx = (leaf.minX + leaf.maxX) / 2;
    const cz = (leaf.minZ + leaf.maxZ) / 2;
    // Normal de la hoja: el eje en el que es más delgada.
    const thinX = leaf.maxX - leaf.minX < leaf.maxZ - leaf.minZ;
    const npc = sim.state.npcs.find((n) => n.awayUntil === null)!;
    npc.activity = 'idle';
    npc.pos = { x: cx + (thinX ? 0.9 : 0), y: d.y, z: cz + (thinX ? 0 : 0.9) };
    const feet = { x: cx - (thinX ? 1.1 : 0), y: d.y, z: cz - (thinX ? 1.1 : 0) };
    const f = scanFocus(aimAt(sim, feet, { x: npc.pos.x, y: npc.pos.y + 0.8, z: npc.pos.z }));
    expect(f?.kind === 'npc' && f.npc?.id === npc.id).toBe(false);
    expect(targets.npcLosBoxes(sim.layout).length).toBe(targets.losBoxes(sim.layout).length + leaves.length);
  });

  it('la cámara metida en un gatito lo oculta (sin cabezota cortada por el plano cercano)', () => {
    expect(cameraInsideNpc({ x: 0.3, y: 1, z: 0 }, 0, 0, 0, 1)).toBe(true);
    expect(cameraInsideNpc({ x: NPC_NEAR_HIDE + 0.05, y: 1, z: 0 }, 0, 0, 0, 1)).toBe(false);
    expect(cameraInsideNpc({ x: 0, y: 2.2, z: 0 }, 0, 0, 0, 1)).toBe(false);
    expect(cameraInsideNpc({ x: 0.2, y: -0.3, z: 0 }, 0, 0, 0, 1)).toBe(true);
  });

  it('al despertar se mira hacia la puerta más cercana y los avisos desactivados callan un rato', () => {
    const yaw = doorFacingYaw({ doors: [{ level: 1, x: 3, y: 3.2, z: 0 }, { level: 1, x: -8, y: 3.2, z: 0 }] }, { x: 0, y: 3.2, z: 0 });
    // Mira hacia +x (la puerta de x = 3).
    const f = lookDir(yaw!, 0);
    expect(f.x).toBeCloseTo(1, 5);
    expect(doorFacingYaw({ doors: [{ level: 2, x: 3, y: 6.4, z: 0 }] }, { x: 0, y: 3.2, z: 0 })).toBeNull();
    expect(WAKE_QUIET).toBeGreaterThan(2);
  });
});

describe('[ola2 cámara] hablar con un gatito sentado en la cocina-comedor (la línea de visión con puertas no lo impide)', async () => {
  const { sweep } = await import('../src/game/tools/cameraRig');
  it('desde cualquier punto a 1,4 m dentro de la sala, mirándole a la cabeza, se le habla', () => {
    const sim = new Simulation(createNewGame(1));
    const mod = sim.state.ship.modules.find((m) => m.type === 'cocina');
    expect(mod).toBeTruthy();
    const npc = sim.state.npcs.find((n) => n.awayUntil === null)!;
    const props = sim.layout.props.filter((p) => p.moduleId === mod!.id);
    let tried = 0;
    let ok = 0;
    for (const p of props) {
      for (const [dx, dz] of [[1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4]] as const) {
        // El gatito al lado del mueble; el jugador a 1,4 m de él, en suelo libre del mismo nivel.
        const nx = p.x + (p.hx + 0.4) * Math.sign(dx || 1e-9) * (dx !== 0 ? 1 : 0);
        const nz = p.z + (p.hz + 0.4) * Math.sign(dz || 1e-9) * (dz !== 0 ? 1 : 0);
        const g0 = sim.collision.groundAt(nx, nz, p.y + 0.5);
        const g1 = sim.collision.groundAt(nx + dx, nz + dz, p.y + 0.5);
        if (g0 === null || g1 === null || Math.abs(g0 - p.y) > 0.2 || Math.abs(g1 - p.y) > 0.2) continue;
        const r = sim.collision.resolve(nx + dx, nz + dz, p.y);
        if (Math.hypot(r.x - (nx + dx), r.z - (nz + dz)) > 0.01) continue;
        npc.pos = { x: nx, y: p.y, z: nz };
        npc.activity = 'eating';
        const feet = { x: nx + dx, y: p.y, z: nz + dz };
        // Sin pared entre medias (solo se mide la hoja de las puertas).
        const eye = { x: feet.x, y: feet.y + EYE_HEIGHT, z: feet.z };
        const head = { x: nx, y: p.y + 1.15, z: nz };
        const t = sweep(eye, head, losBoxes(sim.layout), 0.01);
        if (t < 0.999) continue;
        tried++;
        const f = scanFocus(aimAt(sim, feet, head));
        if (f?.kind === 'npc' && f.npc?.id === npc.id) ok++;
      }
    }
    expect(tried).toBeGreaterThan(2);
    // Mirándole a la cara se le habla siempre, aunque tenga detrás la despensa (antes ganaba el mueble).
    expect(ok).toBe(tried);
  });
});

describe('[ola2 cámara] logros y rangos en el momento de recompensa', async () => {
  const reward = await import('../src/game/tools/reward');
  const { PROGRESS_EVENT } = await import('../src/sim/progress');

  it('un logro solo se celebra si no hay otro momento cerca, y cede ante su pez u objeto', () => {
    const d = new reward.RewardDirector();
    expect(d.pushQuiet({ kind: 'logro', item: null, key: 'logro:a' })).toBe(true);
    // Llega el pez del mismo instante: el logro se retira de la cola.
    d.push({ kind: 'pez', item: 'sardina', key: 'pez:sardina' });
    expect(d.pending).toBe(1);
    let ev: string | null = null;
    for (let i = 0; i < 10 && ev !== 'start'; i++) ev = d.update(0.25, true);
    expect(d.current?.kind).toBe('pez');
    // Con un momento en curso (o recién acabado), otro logro no entra.
    expect(d.pushQuiet({ kind: 'logro', item: null, key: 'logro:b' })).toBe(false);
    for (let i = 0; i < 12; i++) d.update(0.25, true);
    expect(d.active).toBe(false);
    expect(d.pushQuiet({ kind: 'logro', item: null, key: 'logro:c' })).toBe(false);
    for (let t = 0; t < reward.REWARD_COOLDOWN + 1; t += 0.25) d.update(0.25, true);
    expect(d.pushQuiet({ kind: 'logro', item: null, key: 'logro:d' })).toBe(true);
  });

  it('el rango levanta su primer regalo; el logro, solo el gesto', () => {
    const sim = new Simulation(createNewGame(5));
    const d = new reward.RewardDirector();
    const w = new reward.RewardWatch({ sim, bus: sim.bus }, d);
    (sim.bus as unknown as { emit(t: string, p: unknown): void }).emit(PROGRESS_EVENT, { kind: 'rango', rank: 2, reward: [{ id: 'cuerda', qty: 2 }], decor: null });
    expect(d.pending).toBe(1);
    for (let i = 0; i < 6 && !d.active; i++) d.update(0.25, true);
    expect(d.current?.kind).toBe('rango');
    expect(d.current?.item).toBe('cuerda');
    // Un logro durante el rango no se suma.
    (sim.bus as unknown as { emit(t: string, p: unknown): void }).emit(PROGRESS_EVENT, { kind: 'logro', id: 'primer_pez' });
    expect(d.pending).toBe(0);
    w.dispose();
    expect(reward.trophyModel({ kind: 'logro', item: null, key: 'x' })).toBeNull();
  });
});

describe('[ola2 cámara] el gatito que nota que le miras da un saltito', async () => {
  const { noticeHop, NPC_NOTICE_TIME } = await import('../src/render/NpcView');
  it('estira y sube un poco a mitad y vuelve exactamente a su tamaño al acabar', () => {
    expect(noticeHop(-1)).toEqual([1, 1, 0]);
    const mid = noticeHop(NPC_NOTICE_TIME / 2);
    expect(mid[0]).toBeGreaterThan(1.05);
    expect(mid[1]).toBeLessThan(1);
    expect(mid[2]).toBeGreaterThan(0.03);
    expect(noticeHop(NPC_NOTICE_TIME)).toEqual([1, 1, 0]);
    expect(noticeHop(Number.NaN)).toEqual([1, 1, 0]);
  });
});

describe('[ola2 cámara] el momento de recompensa nunca roba el control', async () => {
  const { rewardInterrupted } = await import('../src/game/PlayerController');
  const fake = (pressed: string[], down: string[]) => ({ pressed: (c: string) => pressed.includes(c), down: (c: string) => down.includes(c) });
  it('andar o pulsar una acción lo corta; quedarse quieto (o mantener el clic) no', () => {
    expect(rewardInterrupted(fake([], []))).toBe(false);
    expect(rewardInterrupted(fake([], ['Mouse0']))).toBe(false);
    expect(rewardInterrupted(fake([], ['ShiftLeft']))).toBe(false);
    expect(rewardInterrupted(fake([], ['KeyW']))).toBe(true);
    expect(rewardInterrupted(fake([], ['ArrowLeft']))).toBe(true);
    for (const k of ['Mouse0', 'KeyE', 'KeyF', 'Space', 'Escape', 'Digit3', 'Tab']) expect(rewardInterrupted(fake([k], [])), k).toBe(true);
  });
});

describe('[ola2 cámara] B10: un gatito en el marco de una puerta no deja atascado al jugador', () => {
  it('pegado a él sin avanzar (aunque el desvío evite el empujón), al segundo se le puede atravesar', () => {
    const sim = new Simulation(createNewGame(7));
    const npc: Obstacle = { x: 6, y: LEVEL_H, z: 0, r: NPC_RADIUS, h: 1.8 };
    // Justo al lado, sin solaparse (no hay empujón), e intentando andar sin avanzar.
    const body: Body = { pos: { x: 6 - (NPC_RADIUS + PLAYER_RADIUS + 0.08), y: LEVEL_H, z: 0 }, vy: 0, onGround: true };
    const nc = new NpcCollider();
    const dt = 1 / 60;
    let t = 0;
    for (; t < NPC_SQUEEZE_TIME + 0.5 && !nc.ghost; t += dt) {
      nc.resolve(sim.collision, body, [npc], { x: -1, z: 0 }, { x: body.pos.x, z: body.pos.z }, true, dt);
    }
    expect(nc.ghost).toBe(true);
    expect(t).toBeLessThan(NPC_SQUEEZE_TIME + 0.1);
    // Sin intención de andar no cuenta.
    const idle = new NpcCollider();
    for (let i = 0; i < 120; i++) idle.resolve(sim.collision, body, [npc], { x: -1, z: 0 }, { x: body.pos.x, z: body.pos.z }, false, dt);
    expect(idle.ghost).toBe(false);
  });
});

describe('corcho legible a distancia', () => {
  it('crece con la distancia: ×1 cerca, ×2 desde 8 m', async () => {
    const { bobberScale } = await import('../src/game/tools/fishing');
    expect(bobberScale(2)).toBe(1);
    expect(bobberScale(4)).toBe(1);
    expect(bobberScale(6)).toBeCloseTo(1.5);
    expect(bobberScale(8)).toBe(2);
    expect(bobberScale(30)).toBe(2);
    expect(bobberScale(Number.NaN)).toBe(1);
  });
});

describe('gancho: sin aviso repetido al recoger objetos', () => {
  it('calla «Recuperas 2× Madera» pero avisa de náufragos, restos vacíos y mochila llena', async () => {
    const { quietPickup } = await import('../src/game/tools/hook');
    expect(quietPickup('Recuperas 2× Madera, 1× Chatarra')).toBe(true);
    expect(quietPickup('Recuperas barril vacío')).toBe(false);
    expect(quietPickup('¡Subes a bordo a Lía! También recuperas 1× Cuerda')).toBe(false);
    expect(quietPickup('Recuperas 2× Madera (inventario lleno: está en una caja a tus pies)')).toBe(false);
    expect(quietPickup(undefined)).toBe(false);
  });
});

describe('[ola6 cámara] tercera persona pulida: pesca, apuntar, hombro, gatitos que tapan y estaciones', async () => {
  const lean = await import('../src/game/tools/lean');
  const rig = await import('../src/game/tools/cameraRig');
  const focus = await import('../src/game/tools/focus');
  const { NpcView, npcBlocksView } = await import('../src/render/NpcView');

  it('pescando, el picado tiene tope (~0,6 rad) y la cámara queda a un lado y por detrás, no en la vertical', () => {
    // Sin caña, el picado de siempre; con la caña asomada, como mucho FISH_PITCH_MIN.
    expect(rig.thirdPitch(-1.3, 0)).toBe(rig.THIRD_PITCH_MIN);
    expect(rig.thirdPitch(-1.3, 1)).toBe(rig.FISH_PITCH_MIN);
    expect(rig.FISH_PITCH_MIN).toBeGreaterThanOrEqual(-0.7);
    expect(rig.FISH_PITCH_MIN).toBeLessThanOrEqual(-0.55);
    expect(rig.thirdPitch(-0.3, 1)).toBeCloseTo(-0.3, 9);
    expect(rig.thirdPitch(Number.NaN, 1)).toBe(0);
    // Junto a la borda (normal +z), mirando al agua (yaw π) y con la vista muy abajo.
    const sim = new Simulation(createNewGame(1));
    const feet = { x: 6, y: LEVEL_H, z: 6.7 };
    const rail = { edgeDist: 1.3, nx: 0, nz: 1 };
    const la = rig.toolArm(lean.leanArm(1, rail), 1, 1);
    const pitch = rig.thirdPitch(-1.3 + la.pitchBias, 1);
    const res = computeArm({ layout: sim.layout, feet, yaw: Math.PI, pitch, length: ARM_LENGTH * la.length, shoulder: la.shoulder, lift: la.lift, shift: la.shift });
    const fwd = lookDir(Math.PI, 0);
    const right = { x: Math.cos(Math.PI), z: -Math.sin(Math.PI) };
    const back = -((res.pos.x - feet.x) * fwd.x + (res.pos.z - feet.z) * fwd.z);
    const side = (res.pos.x - feet.x) * right.x + (res.pos.z - feet.z) * right.z;
    // Por detrás del gatito y a un lado (el gatito y la caña abajo a un lado, el corcho en el centro).
    expect(back).toBeGreaterThan(0.6);
    expect(Math.abs(side)).toBeGreaterThan(0.9);
    // Ángulo desde la cámara a la cabezota: lejos de la vertical (antes ~60°).
    const head = { x: feet.x, y: feet.y + 0.85, z: feet.z };
    const drop = Math.atan2(res.pos.y - head.y, Math.hypot(res.pos.x - head.x, res.pos.z - head.z));
    expect(drop).toBeLessThan(0.95);
    // El asomado de antes (sin el encuadre de pesca) dejaba la cámara casi encima.
    const old = lean.leanArm(1, rail);
    const prev = computeArm({ layout: sim.layout, feet, yaw: Math.PI, pitch: Math.max(rig.THIRD_PITCH_MIN, -1.3 + old.pitchBias), length: ARM_LENGTH, shoulder: old.shoulder, lift: old.lift, shift: old.shift });
    const prevDrop = Math.atan2(prev.pos.y - head.y, Math.hypot(prev.pos.x - head.x, prev.pos.z - head.z));
    expect(drop).toBeLessThan(prevDrop - 0.2);
  });

  it('apuntando con el gancho o la caña: hombro a ~0,85 m y cámara más alta (la mira arriba a la derecha)', () => {
    const none = { length: 1, lift: 0, shoulder: 1, pitchBias: 0, shift: { x: 0, z: 0 } };
    const a = rig.toolArm(none, 1, 0);
    expect(a.shoulder * rig.ARM_SHOULDER).toBeCloseTo(rig.AIM_SHOULDER, 6);
    expect(rig.AIM_SHOULDER).toBeGreaterThanOrEqual(0.8);
    expect(rig.AIM_SHOULDER).toBeLessThanOrEqual(0.9);
    expect(a.lift).toBeCloseTo(rig.AIM_LIFT, 6);
    expect(rig.toolArm(none, 0, 0)).toEqual(none);
    const sim = new Simulation(createNewGame(1));
    const feet = { x: 6, y: LEVEL_H, z: 0 };
    const plain = computeArm({ layout: sim.layout, feet, yaw: -Math.PI / 2, pitch: -0.15, length: ARM_LENGTH });
    const aimed = computeArm({ layout: sim.layout, feet, yaw: -Math.PI / 2, pitch: -0.15, length: ARM_LENGTH, shoulder: a.shoulder, lift: a.lift });
    // Mira hacia +x: la derecha es +z.
    expect(aimed.pos.z).toBeGreaterThan(0.8);
    expect(aimed.pos.z).toBeGreaterThan(plain.pos.z + 0.25);
    expect(aimed.pos.y).toBeGreaterThan(plain.pos.y + 0.2);
  });

  it('bajo techo, con el gancho en la mano, no abre el hombro (ahí no se usa y sacaba al gatito del plano)', () => {
    const sim = new Simulation(createNewGame(1));
    const st = sim.state.player;
    const slot = st.inventory.slots.findIndex((s) => s?.id === 'gancho');
    expect(slot).toBeGreaterThanOrEqual(0);
    st.hotbar = slot;
    const ctx = { sim, mode: 'play', ui: { panelOpen: false }, settings: { fov: 72, perspective: 'third', sensitivity: 2.2, invertY: false, cameraMotion: 1 }, input: new FakeInput() } as unknown as GameContext;
    const pc = new PlayerController(ctx, {} as PlayerAvatar);
    pc.perspective = 'third';
    const run = (x: number, z: number): number => {
      st.pos = { x, y: LEVEL_H, z };
      st.yaw = 0;
      st.pitch = -0.1;
      for (let i = 0; i < 90; i++) (pc as unknown as { updateCamera(dt: number): void }).updateCamera(1 / 60);
      return pc.aimK;
    };
    // En cubierta, al aire libre: hombro abierto.
    expect(run(6, 0)).toBeGreaterThan(0.9);
    // En la cocina (interior): de vuelta al hombro de siempre.
    st.pos = { x: -10.25, y: LEVEL_H, z: 6.75 };
    expect(pc.isIndoor()).toBe(true);
    expect(run(-10.25, 6.75)).toBeLessThan(0.05);
  });

  it('el hombro vuelve a la derecha en cuanto la derecha vuelve a estar libre', () => {
    // En el izquierdo con la derecha libre: vuelve.
    expect(preferredShoulder({ right: rig.SHOULDER_PROBE, left: rig.SHOULDER_PROBE }, -1)).toBe(1);
    expect(preferredShoulder({ right: rig.SHOULDER_BACK_ROOM, left: 0.2 }, -1)).toBe(1);
    // La derecha aún justa: sigue en el izquierdo (sin ir y venir).
    expect(preferredShoulder({ right: 0.5, left: 0.5 }, -0.4)).toBe(-1);
    // Con una caja pegada a la derecha pasa al izquierdo; quitada la caja, vuelve.
    const sim = new Simulation(createNewGame(1));
    const feet = { x: 6, y: LEVEL_H, z: 0 };
    const wall = { minX: 5, maxX: 7, minY: LEVEL_H, maxY: LEVEL_H + 2.5, minZ: 0.4, maxZ: 0.6 };
    let side: number = preferredShoulder(shoulderRoom(sim.layout, feet, -Math.PI / 2, [wall]), 1);
    expect(side).toBe(-1);
    side = preferredShoulder(shoulderRoom(sim.layout, feet, -Math.PI / 2, []), side);
    expect(side).toBe(1);
  });

  it('un gatito entre la cámara y el tuyo se oculta (sigue siendo sólido) y vuelve a verse al apartarse', () => {
    const cam = { x: 0, y: LEVEL_H + 1.8, z: 3.3 };
    const target = { x: 0, y: LEVEL_H + 0.7, z: 0 };
    expect(npcBlocksView(cam, target, 0, LEVEL_H, 1.6)).toBe(true);
    expect(npcBlocksView(cam, target, 1.5, LEVEL_H, 1.6)).toBe(false);
    // Delante de tu gatito (no entre él y la cámara): no.
    expect(npcBlocksView(cam, target, 0, LEVEL_H, -1.2)).toBe(false);
    // En otro nivel: no.
    expect(npcBlocksView(cam, target, 0, LEVEL_H * 2, 1.6)).toBe(false);
    expect(npcBlocksView(cam, cam, 0, LEVEL_H, 1.6)).toBe(false);
    // Pegado a la cámara por un lado (a ~1,15 m en planta, fuera de la línea de mira): también se
    // oculta (si no, asoma enorme por una esquina al correr).
    expect(npcBlocksView(cam, target, 0.9, LEVEL_H, 2.6)).toBe(true);
    const st = createNewGame(1);
    const root = new THREE.Group();
    const v = new NpcView(root);
    const n = st.npcs.find((o) => o.awayUntil === null && o.activity !== 'sleeping' && o.activity !== 'away')!;
    n.pos = { x: 0, y: LEVEL_H, z: 1.6 };
    n.path = [];
    n.activity = 'idle';
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
    camera.position.set(cam.x, cam.y, cam.z);
    v.setViewTarget(target);
    v.sync(st, 1 / 60, null, camera);
    expect(v.occludes(n.id)).toBe(true);
    // Ola 7: no desaparece de golpe; se desvanece (tramado) en NPC_FADE_TIME y luego se oculta.
    const rigOf = (): THREE.Object3D => v.objectOf(n.id)!.getObjectByName(`habitante-${n.id}`)!;
    expect(v.fadeOf(n.id)).toBeGreaterThan(0);
    expect(v.fadeOf(n.id)).toBeLessThan(0.2);
    expect(rigOf().visible).toBe(true);
    for (let i = 0; i < 15; i++) v.sync(st, 1 / 60, null, camera);
    expect(v.fadeOf(n.id)).toBe(1);
    // El contenedor sigue visible: para el choque y la cámara sigue ahí.
    expect(v.objectOf(n.id)!.visible).toBe(true);
    expect(rigOf().visible).toBe(false);
    // Se aparta: vuelve a verse al momento y se funde de vuelta.
    n.pos = { x: 1.6, y: LEVEL_H, z: 1.6 };
    for (let i = 0; i < 3; i++) v.sync(st, 1 / 60, null, camera);
    expect(v.occludes(n.id)).toBe(false);
    expect(rigOf().visible).toBe(true);
    expect(v.fadeOf(n.id)).toBeGreaterThan(0.3);
    for (let i = 0; i < 15; i++) v.sync(st, 1 / 60, null, camera);
    expect(v.fadeOf(n.id)).toBe(0);
    // Sin objetivo (primera persona o foco de un panel), nadie se oculta.
    n.pos = { x: 0, y: LEVEL_H, z: 1.6 };
    v.setViewTarget(null);
    v.sync(st, 1 / 60, null, camera);
    expect(v.occludes(n.id)).toBe(false);
  });

  it('con el panel de una estación, si tu gatito tapa el mueble se oculta durante el encuadre', () => {
    const P = { x: 0, y: LEVEL_H + 0.9, z: 0 };
    // Cámara detrás del gatito, que está entre ella y el mueble.
    expect(focus.avatarBlocks({ x: 0, y: LEVEL_H + 1.6, z: 3 }, P, { x: 0, y: LEVEL_H, z: 1.2 })).toBe(true);
    // Cámara casi encima de la cabezota.
    expect(focus.avatarBlocks({ x: 0.3, y: LEVEL_H + 1.2, z: 1.2 }, P, { x: 0, y: LEVEL_H, z: 1.0 })).toBe(true);
    // Gatito a un lado, fuera de la línea de mira: no.
    expect(focus.avatarBlocks({ x: 0, y: LEVEL_H + 1.6, z: 3 }, P, { x: 2.6, y: LEVEL_H, z: 1.2 })).toBe(false);
    // Gatito detrás de la cámara: no.
    expect(focus.avatarBlocks({ x: 0, y: LEVEL_H + 1.6, z: 3 }, P, { x: 0, y: LEVEL_H, z: 4.5 })).toBe(false);
    expect(focus.avatarBlocks({ x: Number.NaN, y: 0, z: 0 }, P, { x: 0, y: 0, z: 0 })).toBe(false);
  });
});

describe('[ola7 cámara] tu gatito nunca llena la pantalla', async () => {
  const pcm = await import('../src/game/PlayerController');
  const rig = await import('../src/game/tools/cameraRig');
  const { npcNearFade, cameraInsideNpc, NPC_NEAR_HIDE, NPC_NEAR_FADE } = await import('../src/render/NpcView');
  const ctxFor = (sim: Simulation): GameContext =>
    ({ sim, mode: 'play', ui: { panelOpen: false }, settings: { fov: 72, perspective: 'third', sensitivity: 2.2, invertY: false, cameraMotion: 1 }, input: new FakeInput() }) as unknown as GameContext;
  /** Avatar de pega que apunta el fundido y la visibilidad que le pide el controlador. */
  const stubAvatar = (): { av: PlayerAvatar; last: { fade: number; visible: boolean } } => {
    const last = { fade: 0, visible: true };
    const av = {
      celebrating: false,
      update: (pose: { fade?: number }, _dt: number, visible: boolean) => {
        last.fade = pose.fade ?? 0;
        last.visible = visible;
      },
    } as unknown as PlayerAvatar;
    return { av, last };
  };

  it('el fundido sube con la cercanía de la cámara a la cabezota: entero lejos, tramado a media distancia, oculto pegado', () => {
    expect(pcm.avatarFadeFor(pcm.AVATAR_FADE_FAR + 0.5)).toBe(0);
    expect(pcm.avatarFadeFor(pcm.AVATAR_FADE_FAR)).toBe(0);
    expect(pcm.avatarFadeFor(pcm.AVATAR_FADE_NEAR)).toBe(1);
    expect(pcm.avatarFadeFor(0.2)).toBe(1);
    expect(pcm.avatarFadeFor(Number.NaN)).toBe(0);
    // A media distancia, medio tramado; con el brazo de menos de ~1,2 m (pared a la espalda) casi del
    // todo: la boina no tapa la esquina de la pantalla.
    expect(pcm.avatarFadeFor((pcm.AVATAR_FADE_NEAR + pcm.AVATAR_FADE_FAR) / 2)).toBeCloseTo(0.5, 9);
    expect(pcm.avatarFadeFor(1.3)).toBeGreaterThan(0.6);
    expect(pcm.avatarFadeFor(1.2)).toBeGreaterThan(0.85);
    // Pegada a menos de 0,9 m, oculto del todo (como antes).
    expect(pcm.AVATAR_FADE_NEAR).toBeGreaterThanOrEqual(0.9);
    // Monótono y sin saltos.
    let prev = 1;
    for (let d = 0.5; d <= 2.2; d += 0.01) {
      const f = pcm.avatarFadeFor(d);
      expect(f).toBeLessThanOrEqual(prev + 1e-9);
      expect(prev - f).toBeLessThan(0.04);
      prev = f;
    }
    // Brazo normal (3,3 m) e interiores (2,35 m): entero.
    expect(pcm.avatarFadeFor(rig.ARM_INDOOR - 0.2)).toBe(0);
    // Sube al momento (nunca tapa la vista) y baja suave, sin quedarse a medias.
    expect(pcm.nextAvatarFade(0.2, 0.9, 1 / 60)).toBe(0.9);
    const down = pcm.nextAvatarFade(1, 0, 1 / 60);
    expect(down).toBeGreaterThan(0.8);
    expect(down).toBeLessThan(1);
    let f = 1;
    for (let i = 0; i < 60; i++) f = pcm.nextAvatarFade(f, 0, 1 / 60);
    expect(f).toBe(0);
    expect(pcm.nextAvatarFade(Number.NaN, Number.NaN, 1 / 60)).toBe(0);
  });

  it('cámara a media distancia: el gatito se ve tramado (no desaparece de golpe); pegada, se oculta; al alejarse vuelve suave', () => {
    const sim = new Simulation(createNewGame(1));
    const st = sim.state.player;
    st.pos = { x: 6, y: LEVEL_H, z: 0 };
    const { av, last } = stubAvatar();
    const pc = new PlayerController(ctxFor(sim), av);
    pc.perspective = 'third';
    const priv = pc as unknown as { armFree: number; arm: number; updateAvatar(dt: number, moving: boolean): void };
    priv.armFree = rig.ARM_INDOOR;
    priv.arm = 1.2;
    const head = { x: st.pos.x, y: st.pos.y + pcm.AVATAR_HEAD_Y, z: st.pos.z };
    const at = (d: number): void => {
      pc.camera.position.set(head.x, head.y + d * 0.6, head.z + d * 0.8);
      priv.updateAvatar(1 / 60, false);
    };
    at(3);
    expect(last.visible).toBe(true);
    expect(last.fade).toBe(0);
    at(1.3);
    expect(last.visible).toBe(true);
    expect(last.fade).toBeCloseTo(pcm.avatarFadeFor(1.3), 6);
    expect(last.fade).toBeGreaterThan(0.2);
    at(0.7);
    expect(last.visible).toBe(false);
    expect(pc.avatarFadeLevel).toBe(1);
    // Se aleja: vuelve a verse enseguida pero tramado, y en medio segundo entero.
    at(3);
    expect(last.visible).toBe(true);
    expect(last.fade).toBeGreaterThan(0.5);
    for (let i = 0; i < 40; i++) at(3);
    expect(last.fade).toBe(0);
  });

  it('en la cocina, de espaldas a cualquier pared, el gatito nunca llena la pantalla: se desvanece según la distancia', () => {
    const sim = new Simulation(createNewGame(1));
    const st = sim.state.player;
    const { av, last } = stubAvatar();
    const pc = new PlayerController(ctxFor(sim), av);
    pc.perspective = 'third';
    const priv = pc as unknown as { updateCamera(dt: number): void; updateAvatar(dt: number, moving: boolean): void };
    st.pos = { x: -10.25, y: LEVEL_H, z: 6.75 };
    expect(pc.isIndoor()).toBe(true);
    let partial = 0;
    for (let k = 0; k < 48; k++) {
      st.yaw = (k / 48) * Math.PI * 2;
      st.pitch = -0.1;
      for (let i = 0; i < 45; i++) {
        priv.updateCamera(1 / 60);
        priv.updateAvatar(1 / 60, false);
      }
      const c = pc.camera.position;
      const d = Math.hypot(c.x - st.pos.x, c.y - (st.pos.y + pcm.AVATAR_HEAD_Y), c.z - st.pos.z);
      // La cabezota a menos de 1,2 m nunca se dibuja entera; pegada, nada.
      if (d < 1.2) expect(last.fade).toBeGreaterThan(0.45);
      if (d < pcm.AVATAR_FADE_NEAR - 0.02) expect(last.visible).toBe(false);
      if (d > pcm.AVATAR_FADE_FAR + 0.05) expect(last.fade).toBeLessThan(0.05);
      if (last.visible && last.fade > 0.05 && last.fade < 0.95) partial++;
    }
    // Hay orientaciones con la pared detrás en las que se ve tramado (en vez de desaparecer de golpe).
    expect(partial).toBeGreaterThan(0);
  });

  it('gancho asomado a la borda: el picado tiene el mismo tope que pescando (no baja a la vertical sobre la boina)', () => {
    const run = (tool: string): { pc: PlayerController; pitch: number } => {
      const sim = new Simulation(createNewGame(1));
      const st = sim.state.player;
      if (!st.inventory.slots.some((s) => s?.id === tool)) addItem(st.inventory, tool as never, 1);
      const slot = st.inventory.slots.findIndex((s) => s?.id === tool);
      expect(slot).toBeGreaterThanOrEqual(0);
      st.hotbar = slot;
      const pc = new PlayerController(ctxFor(sim), {} as PlayerAvatar);
      pc.perspective = 'third';
      st.pos = { x: 6, y: LEVEL_H, z: 6.7 };
      st.yaw = Math.PI;
      for (let i = 0; i < 120; i++) {
        st.pitch = -1.3;
        (pc as unknown as { updateCamera(dt: number): void }).updateCamera(1 / 60);
      }
      return { pc, pitch: pc.camera.rotation.x };
    };
    const hook = run('gancho');
    expect(hook.pc.leanK).toBeGreaterThan(0.5);
    expect(hook.pc.pitchCapK).toBeGreaterThan(0.5);
    expect(hook.pitch).toBeGreaterThanOrEqual(rig.FISH_PITCH_MIN - 0.02);
    // La caña, igual que antes.
    const rod = run('cana');
    expect(rod.pitch).toBeGreaterThanOrEqual(rig.FISH_PITCH_MIN - 0.02);
    // Con otra cosa en la mano no se asoma: el picado de siempre.
    const ham = run('martillo');
    expect(ham.pc.pitchCapK).toBe(0);
    expect(ham.pitch).toBeLessThan(rig.FISH_PITCH_MIN - 0.2);
  });

  it('puntería con la mira: el margen depende del brazo de cámara (pescando, de sobra; cerca, el de siempre)', () => {
    expect(rig.aimRayLimit(0.5)).toBe(rig.AIM_RAY_MIN);
    expect(rig.aimRayLimit(Number.NaN)).toBe(rig.AIM_RAY_MIN);
    expect(rig.aimRayLimit(50)).toBe(rig.AIM_RAY_MAX);
    // Pescando: cámara a ~3 m de los ojos con el hombro a 1,15 m (más la subida): margen de medio metro o más.
    const fishOffset = Math.hypot(rig.FISH_SHOULDER, rig.FISH_LIFT);
    expect(rig.aimRayLimit(rig.ARM_LENGTH * rig.FISH_LENGTH)).toBeGreaterThan(fishOffset + 0.5);
    // Apuntando con el gancho y en interiores, también de sobra.
    expect(rig.aimRayLimit(rig.ARM_INDOOR)).toBeGreaterThan(Math.hypot(rig.AIM_SHOULDER, rig.AIM_LIFT) + 0.5);
    // Con la cámara cerca, el rayo nunca pasa más lejos de los ojos que la propia cámara.
    for (const d of [0.3, 0.8, 1.2]) expect(rig.aimRayLimit(d)).toBeGreaterThanOrEqual(d);
    let prev = 0;
    for (let d = 0; d < 6; d += 0.1) {
      expect(rig.aimRayLimit(d)).toBeGreaterThanOrEqual(prev);
      prev = rig.aimRayLimit(d);
    }
  });

  it('un gatito pegado a la cámara se desvanece según la distancia (oculto solo metido en él)', () => {
    const y = LEVEL_H;
    const cam = (d: number): V3 => ({ x: d, y: y + 1.2, z: 0 });
    expect(npcNearFade(cam(NPC_NEAR_HIDE - 0.05), 0, y, 0)).toBe(1);
    expect(cameraInsideNpc(cam(NPC_NEAR_HIDE - 0.05), 0, y, 0)).toBe(true);
    expect(npcNearFade(cam(NPC_NEAR_HIDE + NPC_NEAR_FADE + 0.01), 0, y, 0)).toBe(0);
    const mid = npcNearFade(cam(NPC_NEAR_HIDE + NPC_NEAR_FADE / 2), 0, y, 0);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    // Por encima de la coronilla o de otro nivel: nada.
    expect(npcNearFade({ x: 0.3, y: y + 2.4, z: 0 }, 0, y, 0)).toBe(0);
    expect(npcNearFade({ x: Number.NaN, y, z: 0 }, 0, y, 0)).toBe(0);
  });
});
