/**
 * [AGENTE game-player] INTERACCIÓN CON EL MUNDO.
 *
 * Cada frame:
 *  1. Elige objetivos: el mejor para la tecla E (muebles, habitantes, cajas, obras y la
 *     ampliación del casco; ver `tools/targets.ts`), el módulo a reparar, el fuego al alcance del
 *     cubo, el resto flotante cerca del rayo de la cámara (gancho) y la borda (caña y cubo).
 *  2. Procesa la entrada:
 *     - E: abre el panel (estación, almacén, huerto, agua, energía, timón, habitante, caja) o se
 *       acuesta; mantener E (o el clic con el martillo) en una obra ayuda a construir. En una
 *       mejora, el clic con el martillo sobre el mueble del módulo (o sobre la propia sala si no
 *       tiene ninguno interactivo) ayuda a la obra.
 *       En los usos frecuentes la tecla es física: pulsar E bebe del depósito, cosecha o limpia
 *       un bancal y coge todo lo de una caja (si cabe); mantener E abre el panel.
 *     - R en el depósito: llena una botella (si no hay que repararlo).
 *     - Clic: usa la herramienta de la barra rápida (gancho, caña, cubo, cubo con agua,
 *       martillo y llave en reparaciones).
 *     - R: repara el módulo dañado o averiado al que se apunta (con la herramienta adecuada).
 *     - Clic derecho o F: usa el consumible seleccionado (comer, beber, curarse, leer, vestirse).
 *  3. Publica el aviso (`ui.setPrompt`), el resaltado (`ctx.highlight`) y la pose del avatar,
 *     y anima el modelo en mano.
 *
 * Los comandos fallidos se muestran con `ui.toast(msg, 'warn')`.
 */
import * as THREE from 'three';
import type { ModuleInstance } from '../sim/types';
import type { NotifyKind } from '../core/EventBus';
import { ITEMS, type ToolKind } from '../data/items';
import { moduleDef } from '../data/modules';
import { DEBRIS_RADIUS } from '../render/ship/debrisModels';
import { HOOK_RANGE, HOTBAR_SLOTS, INTERACT_RANGE, TIME_SCALE, WATERLINE_Y } from '../sim/constants';
import { hullBounds, spawnDebris } from '../sim/debris';
import { distanceToModule, EXTINGUISH_RANGE, moduleLabel } from '../sim/events';
import { findModule } from '../sim/helpers';
import { addItem, countItem } from '../sim/inventory';
import { levelOfY } from '../sim/ship';
import type { DebrisKind, ItemId } from '../sim/types';
import type { GameContext } from './context';
import { registerDebug } from './debug';
import type { HighlightTarget, PromptInfo } from './types';
import { lookDir, wrapAngle, yawPitchTo } from './tools/aim';
import { aimRayLimit } from './tools/cameraRig';
import { ToolEffects } from './tools/effects';
import type { ToolEnv } from './tools/env';
import { dryCastPoint, FishingTool } from './tools/fishing';
import { HOOK_SCAN_RANGE, hookFlight, HookTool, quietPickup } from './tools/hook';
import { finiteVec } from './tools/effects';
import { MARKER_HULL_GAP, outOfHull, visibleFraction } from './tools/hullView';
import { cratePrompt, crateFits, crateQuick, holdPrompt, npcPrompt, propAction, propPrompt, propQuick, sitePrompt, type QuickAction } from './tools/prompts';
import {
  canHookFrom,
  losBoxes,
  railFacing,
  REPAIR_RANGE,
  scanDebris,
  scanFire,
  scanAttention,
  scanFocus,
  scanRepair,
  ATTENTION_RANGE,
  type Aim,
  type DebrisTarget,
  type FireTarget,
  type Focus,
  type RailInfo,
  type RepairTarget,
} from './tools/targets';
import { ViewModel } from './tools/viewmodel';
import { shakeCrosshair } from '../ui/hud';
import { overflowThought, Thoughts, thoughtForText, type Thought } from './thought';

/** Acción con duración (reparar, llenar o volcar el cubo, comer…). */
interface TimedAction {
  kind: 'repair' | 'fill' | 'pour' | 'eat';
  t: number;
  dur: number;
  /** Objeto que se ve en la mano mientras dura. */
  show: ItemId | null;
  /** Pose y herramienta del avatar. */
  avatar: string;
  avatarTool: ToolKind | null;
  prompt: PromptInfo | null;
  events: { t: number; fn: () => void; done: boolean }[];
  /** Si devuelve un motivo, la acción se interrumpe. */
  check?: () => string | null;
  onEnd?: () => void;
}

/** Duración de una reparación (s). */
export const REPAIR_TIME = 1.25;
/** Manteniendo E este tiempo (s) se abre el panel en vez de hacer la acción directa. */
export const HOLD_PANEL = 0.45;
/** El anillo de «Mantén E» aparece a partir de aquí (antes es una pulsación normal). */
const HOLD_HINT = 0.12;
/** Congelado de la animación en cada martillazo (s): el golpe «pesa» sin frenar el ritmo. */
export const HIT_STOP = 0.06;
/**
 * Sacudida de cámara (0..1, «trauma») por herramienta y fase: el golpe del martillo, el garfio
 * que engancha, la picada y la captura se notan; empezar o fallar, no. El giro crece con el
 * cuadrado (0,5 → ¼ de SHAKE_MAX, unos 0,3°) y se apaga en ~0,2 s.
 */
export const TOOL_SHAKE: Record<string, Partial<Record<'start' | 'hit' | 'success' | 'fail', number>>> = {
  martillo: { hit: 0.42, success: 0.5 },
  llave: { hit: 0.3, success: 0.4 },
  gancho: { hit: 0.55, success: 0.45 },
  cana: { hit: 0.6, success: 0.5 },
  cubo: { success: 0.25 },
  cubo_agua: { success: 0.25 },
};

/** Obra en curso: módulo en construcción o con una mejora en obras. */
const isBuildSite = (m?: ModuleInstance | null): m is ModuleInstance => !!m && (m.status === 'construction' || !!m.upgrade);

const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _w = new THREE.Vector3();
const _cl = new THREE.Vector3();
const _pl = new THREE.Vector3();

export class Interaction implements ToolEnv {
  readonly fx: ToolEffects;
  private _vm: ViewModel | null = null;
  private readonly hook: HookTool;
  private readonly fishing: FishingTool;
  private timed: TimedAction | null = null;
  /** F o clic derecho pulsados mientras aún se come o se bebe: se toma al acabar (segundos de margen). */
  private useBuffer = 0;
  /** Obra en la que se está ayudando con el martillo (-1 = ampliación del casco). */
  private building: { id: number; hits: number } | null = null;
  /** E pulsada sobre un objetivo con acción directa: al soltar se hace; si se mantiene, panel. */
  private eHold: { focus: Focus; quick: QuickAction; t: number } | null = null;
  /** La entrada estaba activa el frame anterior (para no usar un clic de recuperar el control). */
  private wasEnabled = false;

  /** Objetivos del último frame (lectura para depuración y pruebas). */
  focus: Focus | null = null;
  /** Gatito al que se mira de cerca: se para y te mira (ver `updateAttention`). */
  attention: string | null = null;
  /** Gatito que esta mirada mantiene parado, y el último con el que se habló (se sueltan al andar). */
  private heldNpc: string | null = null;
  private talkedNpc: string | null = null;
  repairTarget: RepairTarget | null = null;
  fireTarget: FireTarget | null = null;
  debrisTarget: DebrisTarget | null = null;
  rail: RailInfo | null = null;
  /** Último aviso publicado. */
  prompt: PromptInfo | null = null;
  private promptKey = '';
  private lastDt = 0;
  private toastAt = new Map<string, number>();
  private clock = 0;
  /** Últimos avisos emergentes (depuración: `__game.cmd.jugador().toasts`). */
  readonly recentToasts: string[] = [];
  /** Burbuja de pensamiento del gatito (fallos y bloqueos sin frase; ver thought.ts). */
  readonly thoughts = new Thoughts();

  constructor(readonly ctx: GameContext) {
    this.fx = new ToolEffects(ctx.renderer.scene);
    this.hook = new HookTool(this);
    this.fishing = new FishingTool(this);
    // Game llama a lateUpdate() justo antes de dibujar (antes se enganchaba a scene.onBeforeRender).
    this.registerDebugCommands();
    // El aro del resto apuntado (DebrisView) se apaga si el barco queda entre la cámara y él.
    if (ctx.debrisView) ctx.debrisView.occlusion = (x, y, z, r) => this.waterVisibility(x, y, z, r);
    // Al morir no se vuelve a actualizar la interacción: soltar herramientas y ocultar la mano.
    ctx.bus.on('playerDied', () => {
      this.cancelAll();
      this.hideViewModel();
    });
  }

  /** Oculta el modelo en mano (modo construcción, muerte…). Lo llama también PlayerController. */
  hideViewModel(): void {
    if (this._vm) this._vm.setVisible(false);
  }

  /** Modelo en mano (se crea al primer uso: necesita la cámara del jugador). */
  get vm(): ViewModel {
    if (!this._vm) this._vm = new ViewModel(this.ctx.player.camera);
    return this._vm;
  }

  /** Pose del avatar en tercera persona según la acción en curso. */
  get avatarAction(): string {
    if (this.timed) return this.timed.avatar;
    if (this.building) return 'hammer';
    if (this.hook.busy) return this.hook.avatarAction;
    if (this.fishing.busy) return this.fishing.avatarAction;
    return 'idle';
  }

  /** La caña o el gancho están en uso junto a la borda (la cámara se asoma: tools/lean.ts). */
  get busyAtRail(): boolean {
    return this.fishing.busy || this.hook.busy;
  }

  /** Herramienta que el avatar lleva en la mano si la acción la impone (undefined = la seleccionada). */
  get avatarTool(): ToolKind | null | undefined {
    if (this.timed) return this.timed.avatarTool;
    if (this.building) return 'martillo';
    return undefined;
  }

  /** Estado de las herramientas (depuración). */
  get toolState(): { hook: string; fishing: string; timed: string | null; building: number | null; bite: number; holdE: string | null } {
    return {
      hook: this.hook.phase,
      fishing: this.fishing.phase,
      timed: this.timed?.kind ?? null,
      building: this.building?.id ?? null,
      bite: this.fishing.secondsToBite,
      holdE: this.eHold ? this.eHold.quick.kind : null,
    };
  }

  reset(): void {
    this.hook.abort();
    this.fishing.abort();
    this.timed = null;
    this.building = null;
    this.eHold = null;
    this.fx.hideAll();
    this.focus = null;
    this.repairTarget = null;
    this.fireTarget = null;
    this.debrisTarget = null;
    this.rail = null;
    this.prompt = null;
    this.promptKey = '';
    this.ctx.ui.setPrompt(null);
    this.ctx.highlight = null;
    if (this._vm) {
      this._vm.stop();
      this._vm.show(null);
    }
  }

  /* ================================================================== */
  /* ToolEnv                                                             */
  /* ================================================================== */

  handWorld(anchor: string, out: THREE.Vector3): THREE.Vector3 {
    const player = this.ctx.player;
    if (player.firstPersonView && this.vm.visible) {
      const a = this.vm.anchorWorld(anchor, out);
      if (a) return a;
      this.ctx.player.camera.localToWorld(out.set(0.33, -0.28, -0.55));
    } else player.handWorld(out, anchor);
    if (finiteVec(out)) return out;
    // Último recurso: el pecho del jugador (las cuerdas nunca reciben coordenadas no finitas).
    const p = this.ctx.sim.state.player.pos;
    return this.shipToWorld(p.x, p.y + 1.3, p.z, out);
  }

  shipToWorld(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    return this.ctx.renderer.shipRoot.localToWorld(out.set(x, y, z));
  }

  waterHeight(x: number, z: number): number {
    return this.ctx.renderer.waterHeight(x, z);
  }

  sfx(name: string, at?: { x: number; y: number; z: number }): void {
    const p = at ?? this.ctx.sim.state.player.pos;
    this.ctx.bus.emit('sfx', { name, x: p.x, y: p.y, z: p.z });
  }

  toast(text: string, kind: NotifyKind): void {
    // Lo conseguido que no cabe en la mochila: el aviso dice solo lo conseguido y lo demás se ve (la
    // mochila tachada y el objeto que rebota y cae a tus pies), sin «(no cabía todo…)».
    const over = kind === 'good' ? overflowThought(text) : null;
    if (over) {
      this.think(over.thought);
      text = over.text;
      // Un rescate normal no dice nada (lo cuentan los objetos que vuelan a la mochila): con la
      // burbuja de la mochila llena, tampoco hace falta «Recuperas 2× Tornillería».
      if (quietPickup(text)) return;
    }
    // El mismo aviso repetido en ráfaga (clics seguidos) solo se muestra una vez por segundo.
    const key = `${kind}|${text}`;
    const last = this.toastAt.get(key) ?? -Infinity;
    if (this.clock - last < 1) return;
    this.toastAt.set(key, this.clock);
    if (this.toastAt.size > 40) this.toastAt.clear();
    // Mostrar, no decir: un fallo del jugador es una burbuja con icono y un gesto, no una frase
    // (thought.ts). Lo que no es un fallo reconocible sigue como aviso.
    const th = kind === 'warn' || kind === 'info' ? thoughtForText(text) : null;
    this.recentToasts.push(`[${th ? 'burbuja' : kind}] ${text}`);
    if (this.recentToasts.length > 8) this.recentToasts.shift();
    if (th) {
      this.think(th);
      return;
    }
    this.ctx.ui.toast(text, kind);
  }

  /**
   * El gatito piensa una burbuja (icono + marca) y hace su gesto; la nueva sustituye a la anterior
   * y la misma seguida no se repite antes de 2 s. `anchor` (barco): dónde se ancla si no es el gatito.
   */
  think(t: Thought, anchor: { x: number; y: number; z: number } | null = null): boolean {
    if (!this.thoughts.show(t, this.thoughts.now, anchor)) return false;
    this.sfx('pensar');
    return true;
  }

  toolUsed(tool: string, phase: 'start' | 'hit' | 'success' | 'fail'): void {
    this.ctx.bus.emit('toolUsed', { tool, phase });
    // Los impactos se notan en la cámara (sacudida breve; ver PlayerController.shake).
    const k = TOOL_SHAKE[tool]?.[phase];
    if (k) this.ctx.player?.shake?.(k);
  }

  /**
   * Punto de la acción en curso (coordenadas del barco): lo que mira el jugador. Ahí saltan los
   * carteles «+3 Madera» (sin él, delante de la cámara).
   */
  get actionPoint(): { x: number; y: number; z: number } | null {
    const pt = this.focus?.point;
    return pt ? { x: pt.x, y: pt.y, z: pt.z } : null;
  }

  /* ================================================================== */
  /* Bucle                                                               */
  /* ================================================================== */

  update(dtReal: number): void {
    const dt = Math.max(0, Math.min(0.1, dtReal));
    this.lastDt = dt;
    this.clock += dt;
    const ctx = this.ctx;
    const sim = ctx.sim;
    const p = sim.state.player;
    const input = ctx.input;
    this.fx.update(dt);

    const held = p.inventory.slots[p.hotbar] ?? null;
    const heldId = held?.id ?? null;
    const tool = heldId ? (ITEMS[heldId]?.tool ?? null) : null;

    if (!p.alive || p.sleeping || ctx.mode !== 'play') {
      this.cancelAll();
      this.wasEnabled = false;
      this.focus = null;
      if (this.attention) {
        this.attention = null;
        ctx.npcView?.setAttention?.(null, null);
      }
      this.repairTarget = null;
      this.fireTarget = null;
      this.debrisTarget = null;
      this.rail = null;
      this.fx.setMarker(null, false);
      if (ctx.debrisView) ctx.debrisView.aimed = false;
      this.publish(p.alive && p.sleeping ? this.sleepPrompt() : null, null);
      this.updateViewModel(dt, heldId);
      return;
    }

    // Durante un momento de recompensa (la cámara enseña a tu gatito) las herramientas esperan.
    const enabled = input.enabled && !ctx.ui.panelOpen && !ctx.player?.rewardActive;
    // El primer frame con el control recuperado (al cerrar un panel o el menú, al capturar el
    // ratón) no usa la herramienta: ese clic era para volver al juego, no para lanzar el gancho.
    if (enabled && !this.wasEnabled) {
      input.consume('Mouse0');
      input.consume('Mouse2');
    }
    this.wasEnabled = enabled;
    if (!enabled) {
      this.eHold = null;
      this.fishing.setHold(false);
    }
    const aim = this.makeAim();

    // --- Objetivos ---
    this.focus = scanFocus(aim);
    // Tercera persona: manda lo que hay bajo la mira; si la mira no está sobre nada, vale lo que el
    // gatito tiene justo delante (rayo desde sus ojos que converge con el de la mira).
    if (!this.focus && this.aimNear) this.focus = scanFocus(this.aimNear);
    this.updateAttention(aim, enabled);
    this.repairTarget = scanRepair(aim, this.focus);
    this.fireTarget = sim.state.ship.modules.some((m) => m.fire > 0) ? scanFire(aim) : null;
    // Desde la bodega no se ve el mar: no se buscan restos.
    this.debrisTarget = tool === 'gancho' && !this.hook.busy && sim.state.debris.length && levelOfY(p.pos.y) >= 1 ? this.scanDebrisTarget() : null;
    this.rail = tool === 'cana' || tool === 'cubo' ? railFacing(sim, p.pos, aim.dir) : null;

    // --- Continuidad de las herramientas en curso ---
    if (this.hook.busy && tool !== 'gancho') this.hook.cancel();
    if (this.fishing.busy) {
      if (tool !== 'cana') this.fishing.cancel();
      else {
        const r = this.rail ?? railFacing(sim, p.pos, aim.dir);
        // Te alejas de la borda: el sedal se recoge solo (se ve), sin aviso. El lanzamiento en seco
        // (lejos de la borda, bajo techo) ya vuelve solo: no se corta.
        if (!this.fishing.dryCast && FishingTool.tooFar(r)) this.fishing.cancel();
      }
    }
    this.hook.update(dt);
    this.fishing.update(dt);
    this.updateTimed(dt);

    // --- Entrada ---
    if (enabled) this.handleInput(dt, aim, heldId, tool);
    else if (this.building) {
      this.building = null;
      this.vm.stop();
    }

    // --- Diana del gancho: dónde caerá el garfio ---
    const dt0 = this.debrisTarget;
    const showMark = enabled && tool === 'gancho' && !!dt0 && dt0.dist <= HOOK_RANGE && !this.hook.busy && !this.timed;
    const mark = showMark && dt0 ? this.hookAim(dt0) : null;
    // Si el barco la tapa del todo desde la cámara, no se dibuja; a medias la tapan la regala y el
    // casco (prueba de profundidad), nunca se ve a través.
    const markSize = mark ? mark.radius / 0.9 : 1;
    const markVis = mark ? this.waterVisibility(mark.at.x, mark.at.y, mark.at.z, 0.9 * Math.max(0.5, Math.min(3, markSize))) : 0;
    this.fx.setMarker(mark && markVis > 0 ? mark.at : null, !!mark?.ok, markSize, markVis);
    // Con la diana puesta (o el garfio en marcha) sobra el aro amarillo del resto apuntado.
    if (ctx.debrisView) ctx.debrisView.aimed = (!!mark && markVis > 0) || this.hook.busy;

    // --- Aviso y resaltado ---
    // Con el panel abierto y la cámara encuadrando el mueble, sin brillo de resaltado (lo lavaba).
    if (ctx.player?.rewardActive) this.publish(null, null);
    else if (ctx.ui.panelOpen) this.publish(null, ctx.player?.focus?.active ? null : this.focusHighlight(this.focus));
    else this.composePrompt(heldId, tool);
    this.updateViewModel(dt, heldId);
  }

  /**
   * Gatito al que se mira de cerca (≤ ATTENTION_RANGE): se para (`sim.holdNpc`, renovado mientras se
   * le mira) y gira la cabeza hacia la cámara (NpcView.setAttention). El objetivo de la E, si es un
   * gatito cercano, manda. Así se le puede hablar aunque estuviera paseando.
   */
  private updateAttention(aim: Aim, enabled: boolean): void {
    const ctx = this.ctx;
    const f = this.focus;
    const panel = ctx.ui?.currentPanel ?? null;
    if (panel?.kind === 'npc') {
      // De charla: la interfaz lo mantiene quieto; al cerrar y echar a andar se le suelta.
      this.talkedNpc = panel.npcId;
      this.heldNpc = null;
    }
    let id: string | null = null;
    if (enabled) {
      if (f?.kind === 'npc' && f.npc && f.dist <= ATTENTION_RANGE) id = f.npc.id;
      else if (!f || f.kind !== 'prop') id = scanAttention(aim)?.id ?? null;
    }
    // Se para quien pasea o está de charla (así se le puede hablar aunque fuera andando: B9);
    // quien trabaja, come o está sentado sigue con lo suyo (solo gira la cabeza). Si el jugador va
    // andando y ya lo tiene encima, no se le planta delante (se le rodea o sigue su camino: B10).
    // Andando, o empujando para andar aunque algo le frene (un gatito en el marco de una puerta).
    const input = ctx.input as { down?: (c: string) => boolean } | undefined;
    const pushing = !!input?.down && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown'].some((c) => input.down!(c));
    const moving = (ctx.player?.speed ?? 0) > 1.0 || pushing;
    const n = id ? ctx.sim.state.npcs.find((o) => o.id === id) : null;
    const pp = ctx.sim.state.player.pos;
    const close = !!n && Math.hypot(n.pos.x - pp.x, n.pos.z - pp.z) < 1.6;
    let holdId: string | null = null;
    if (n && !(moving && close) && (n.activity === 'walking' || n.activity === 'idle' || n.activity === 'socializing' || n.path.length > 0)) {
      if (ctx.sim.holdNpc?.(n.id, 0.6)) holdId = n.id;
    }
    if (panel?.kind !== 'npc') {
      // Suelta al que ya no se mira, y al de la última charla en cuanto el jugador echa a andar
      // (la espera de la charla duraba aún un rato y podía cortarle el paso: B10).
      if (this.heldNpc && this.heldNpc !== holdId) ctx.sim.holdNpc?.(this.heldNpc, 0);
      this.heldNpc = holdId;
      if (this.talkedNpc && moving) {
        if (this.talkedNpc !== holdId) ctx.sim.holdNpc?.(this.talkedNpc, 0);
        this.talkedNpc = null;
      }
    }
    this.attention = id;
    const cam = ctx.player.camera;
    ctx.npcView?.setAttention?.(id, id ? { x: cam.position.x, y: cam.position.y, z: cam.position.z } : null);
  }

  /**
   * Tercera persona: rayo desde los ojos del gatito que converge con el de la mira (lo que tiene
   * delante). Se usa si la mira no está sobre nada. Null en primera persona.
   */
  private aimNear: Aim | null = null;

  private makeAim(): Aim {
    this.aimNear = null;
    const player = this.ctx.player;
    const eye = player.eye();
    let dir = player.lookDirection();
    if (!player.firstPersonView) {
      // En tercera persona se apunta con la MIRA (centro de la pantalla): el rayo de la cámara,
      // que empieza a la altura del gatito (donde el rayo pasa junto a sus ojos, sobre el hombro).
      // Lo que queda bajo la mira es lo que se usa, sin el desvío entre la cámara y la cara, y lo
      // que hay entre la cámara y el gatito no cuenta.
      const cam = player.camera;
      const cd = lookDir(cam.rotation.y, cam.rotation.x);
      const cp = cam.position;
      if (Number.isFinite(cd.x + cd.y + cd.z + cp.x + cp.y + cp.z)) {
        const along = Math.max(0, (eye.x - cp.x) * cd.x + (eye.y - cp.y) * cd.y + (eye.z - cp.z) * cd.z);
        const start = { x: cp.x + cd.x * along, y: cp.y + cd.y * along, z: cp.z + cd.z * along };
        // Rayo de los ojos que converge con el de la mira un poco más allá del alcance.
        const camEye = cp.distanceTo(_o.set(eye.x, eye.y, eye.z));
        const reach = camEye + INTERACT_RANGE + 0.8;
        const tx = cp.x + cd.x * reach - eye.x;
        const ty = cp.y + cd.y * reach - eye.y;
        const tz = cp.z + cd.z * reach - eye.z;
        const l = Math.hypot(tx, ty, tz) || 1;
        dir = { x: tx / l, y: ty / l, z: tz / l };
        // Por si la cámara estuviera lejos (transición): la mira, solo si su rayo pasa cerca de los
        // ojos. El margen depende del brazo de cámara actual (con el gancho o la caña el hombro va más
        // abierto: ~0,85 m apuntando, ~1,15 m pescando; un 1,25 fijo dejaba 8 cm): cameraRig.aimRayLimit.
        if (Math.hypot(start.x - eye.x, start.y - eye.y, start.z - eye.z) <= aimRayLimit(camEye)) {
          this.aimNear = { sim: this.ctx.sim, pos: this.ctx.sim.state.player.pos, eye, dir };
          return { sim: this.ctx.sim, pos: this.ctx.sim.state.player.pos, eye: start, dir: cd };
        }
      }
    }
    return { sim: this.ctx.sim, pos: this.ctx.sim.state.player.pos, eye, dir };
  }

  /** Rayo de la cámara en coordenadas de mundo (océano). */
  private cameraRay(): { o: THREE.Vector3; d: THREE.Vector3 } {
    const cam = this.ctx.player.camera;
    cam.updateWorldMatrix(true, false);
    cam.getWorldPosition(_o);
    cam.getWorldDirection(_d);
    return { o: _o, d: _d };
  }

  /**
   * Puntería del gancho: el garfio cae en el punto del rayo de la mirada más cercano al resto,
   * con media deriva de ayuda. Engancha si el resto (que sigue derivando) queda a `radius` m.
   */
  hookAim(t: DebrisTarget): { at: { x: number; y: number; z: number }; radius: number; ok: boolean } | null {
    const { o, d } = this.cameraRay();
    if (!finiteVec(o) || !finiteVec(d)) return null;
    const tp = t.point;
    const along = Math.max(0, (tp.x - o.x) * d.x + (tp.y - o.y) * d.y + (tp.z - o.z) * d.z);
    const flight = hookFlight(t.dist);
    const db = t.debris;
    const vx = Number.isFinite(db.vel?.x) ? db.vel.x * TIME_SCALE : 0;
    const vz = Number.isFinite(db.vel?.z) ? db.vel.z * TIME_SCALE : 0;
    const radius = (DEBRIS_RADIUS[db.kind] ?? 1) + 0.9 + t.dist * 0.035;
    const px = db.pos.x + vx * flight;
    const pz = db.pos.z + vz * flight;
    // Nunca dentro de la huella del casco (el rayo pasa por dentro del costado al apuntar corto o
    // de cerca): se lleva hacia el resto hasta salir del forro, con todo el aro fuera (su radio
    // dibujado es ~`radius`, hasta 2,9 m: ver ToolEffects.setMarker).
    const gap = Math.max(MARKER_HULL_GAP, Math.min(2.7, radius) * 1.08 + 0.1);
    const q = outOfHull(hullBounds(this.ctx.sim), { x: o.x + d.x * along + vx * flight * 0.5, z: o.z + d.z * along + vz * flight * 0.5 }, { x: px, z: pz }, gap);
    const x = q.x;
    const z = q.z;
    const at = { x, y: this.waterHeight(x, z), z };
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y) || !Number.isFinite(at.z)) return null;
    return { at, radius, ok: Math.hypot(px - x, pz - z) <= radius };
  }

  private scanDebrisTarget(): DebrisTarget | null {
    const { o, d } = this.cameraRay();
    return scanDebris(
      this.ctx.sim.state.debris,
      { x: o.x, y: o.y, z: o.z },
      { x: d.x, y: d.y, z: d.z },
      this.ctx.sim.state.player.pos,
      (x, z) => this.waterHeight(x, z),
      (db) => DEBRIS_RADIUS[db.kind] ?? 1,
      HOOK_SCAN_RANGE,
      // Los del otro costado no: el cabo cruzaría el barco (y la diana se vería a través de él).
      hullBounds(this.ctx.sim),
    );
  }

  /**
   * Cuánto se ve (0..1) un aro de radio `r` en el agua en (x, y, z) (marco del océano) desde la
   * cámara del jugador: 0 si el casco o una pared tapan su centro; menos de 1 si asoma a medias.
   */
  waterVisibility(x: number, y: number, z: number, r: number): number {
    const player = this.ctx.player;
    const root = this.ctx.renderer?.shipRoot;
    if (!player?.camera || !root || ![x, y, z, r].every(Number.isFinite)) return 1;
    player.camera.updateWorldMatrix(true, false);
    player.camera.getWorldPosition(_cl);
    root.updateWorldMatrix(true, false);
    root.worldToLocal(_cl);
    root.worldToLocal(_pl.set(x, y, z));
    if (!finiteVec(_cl) || !finiteVec(_pl)) return 1;
    // Al nivel del agua (en planta, el giro del barco no cambia la huella apreciablemente).
    const sim = this.ctx.sim;
    return visibleFraction(hullBounds(sim), { x: _cl.x, y: _cl.y, z: _cl.z }, { x: _pl.x, y: _pl.y, z: _pl.z }, r, losBoxes(sim.layout));
  }

  /** Punto del agua al que se apunta (para lanzar el gancho sin objetivo). Siempre finito. */
  missPoint(out: THREE.Vector3): THREE.Vector3 {
    const { o, d } = this.cameraRay();
    const p = this.ctx.sim.state.player.pos;
    const plane = WATERLINE_Y;
    // Rayo degenerado (cámara con NaN, mirada vertical): se lanza hacia delante en planta.
    const ok = finiteVec(o) && finiteVec(d);
    const ox = ok ? o.x : p.x;
    const oz = ok ? o.z : p.z;
    let dx = ok ? d.x : 0;
    let dz = ok ? d.z : 0;
    let hl = Math.hypot(dx, dz);
    if (!(hl > 1e-3)) {
      const f = lookDir(this.ctx.sim.state.player.yaw, 0);
      dx = Number.isFinite(f.x) ? f.x : 0;
      dz = Number.isFinite(f.z) ? f.z : -1;
      hl = Math.hypot(dx, dz) || 1;
    }
    const t = ok && d.y < -0.05 ? (plane - o.y) / d.y : Infinity;
    // Entre 6 y 14 m del jugador en planta.
    const horiz = Math.max(6, Math.min(14, Number.isFinite(t) ? t * hl : 10));
    out.set(ox + (dx / hl) * horiz, 0, oz + (dz / hl) * horiz);
    // Nunca dentro del casco.
    const b = hullBounds(this.ctx.sim);
    if (Math.abs(out.z) < b.halfW + 1.5 && out.x > b.sternX - 1 && out.x < b.bowX + 1) out.z = (Math.sign(out.z || p.z || 1) || 1) * (b.halfW + 2.5);
    if (!Number.isFinite(out.x) || !Number.isFinite(out.z)) out.set(p.x, 0, (Math.sign(p.z) || 1) * (b.halfW + 6));
    const wy = this.waterHeight(out.x, out.z);
    out.y = Number.isFinite(wy) ? wy : WATERLINE_Y;
    return out;
  }

  /** Suelta todo al instante (dormir, morir): no habrá frames de herramienta para animar la recogida. */
  private cancelAll(): void {
    if (this.hook.busy) this.hook.abort();
    if (this.fishing.busy) this.fishing.abort();
    if (this.timed || this.building) this.vm.stop();
    this.timed = null;
    this.building = null;
    this.eHold = null;
    this.useBuffer = 0;
  }

  /* ================================================================== */
  /* Entrada                                                             */
  /* ================================================================== */

  private handleInput(dt: number, aim: Aim, heldId: ItemId | null, tool: ToolKind | null): void {
    const ctx = this.ctx;
    const input = ctx.input;
    const sim = ctx.sim;
    const ePressed = input.pressed('KeyE');
    const eHeld = input.down('KeyE');
    const click = input.pressed('Mouse0');
    const clickHeld = input.down('Mouse0');
    const hasHammer = countItem(sim.state.player.inventory, 'martillo') > 0;
    const f = this.focus;
    const siteId = f?.kind === 'site' ? (f.moduleId ?? null) : f?.kind === 'expansion' ? -1 : null;
    // Mejora en obras: con el martillo en la mano, el clic sobre un mueble interactivo del módulo
    // ayuda (E sigue abriendo el panel o acostándose). Los módulos sin ninguno (sala común,
    // comedor) son objetivo 'site' por sí mismos (`scanFocus`) y ahí también vale mantener E.
    const upgradeId = f?.kind === 'prop' && f.moduleId !== undefined && findModule(sim, f.moduleId)?.upgrade ? f.moduleId : null;

    // --- Obras: mantener E (o el clic con el martillo) ---
    if (this.building) {
      const keep = (eHeld || (clickHeld && tool === 'martillo')) && this.siteInReach(this.building.id);
      if (!keep) {
        this.building = null;
        this.vm.stop();
      }
    } else if ((siteId !== null && !this.timed && (ePressed || (click && tool === 'martillo'))) || (upgradeId !== null && !this.timed && click && tool === 'martillo')) {
      if (!hasHammer) this.toast('Necesitas un martillo para ayudar en la obra', 'warn');
      else {
        this.building = { id: (siteId ?? upgradeId)!, hits: 0 };
        this.vm.play('swing', (ev) => this.onBuildHit(ev));
        this.toolUsed('martillo', 'start');
      }
    }
    if (this.building) {
      const res = sim.helpBuild(this.building.id, dt * TIME_SCALE);
      if (!res.ok) {
        this.toast(res.msg ?? 'No puedes ayudar en esta obra', 'warn');
        this.building = null;
      } else if (this.building.id === -1 ? !sim.state.ship.expansion : !isBuildSite(findModule(sim, this.building.id))) {
        // Obra terminada: la simulación ya lo anuncia en el diario.
        this.toolUsed('martillo', 'success');
        this.building = null;
      }
      if (!this.building) this.vm.stop();
      return;
    }

    // --- Gancho tirando de un resto pesado: clic al tensarse el cabo ---
    if (click && this.hook.busy) this.hook.click();

    // --- Caña lanzada: el clic recoge (en la pelea con el pez cuenta el clic mantenido) ---
    this.fishing.setHold(clickHeld);
    if (this.fishing.busy) {
      if (click) this.fishing.click();
    } else if (click && !this.timed && !this.hook.busy) {
      this.useTool(aim, heldId, tool);
    }

    // --- E: acción directa al pulsar (beber, cosechar, coger) o panel al mantener; si no, abrir / hablar / dormir ---
    if (this.eHold) this.updateHoldE(dt, eHeld);
    else if (ePressed && !this.timed && f && f.kind !== 'site' && f.kind !== 'expansion') {
      const quick = this.quickFor(f);
      if (quick) {
        this.eHold = { focus: f, quick, t: 0 };
        // Pulsación tan rápida que ya se soltó dentro del mismo frame.
        this.updateHoldE(0, eHeld);
      } else this.interact(f);
    }

    // --- R: reparar (o llenar una botella en el depósito) ---
    if (input.pressed('KeyR') && !this.timed && !this.hook.busy && !this.fishing.busy) {
      const tank = this.focusedTank();
      if (this.repairTarget && (tank === null || this.repairTarget.module.id === tank)) this.startRepair(this.repairTarget);
      else if (tank !== null) this.fillBottle();
      else this.toast('Aquí no hay nada que reparar', 'info');
    }

    // --- Clic derecho / F: consumible ---
    // Pulsado mientras aún se come o se bebe, no se pierde: se toma en cuanto se acaba.
    const usePressed = input.pressed('Mouse2') || input.pressed('KeyF');
    if (usePressed && this.timed?.kind === 'eat') this.useBuffer = Math.max(0, this.timed.dur - this.timed.t) + 0.3;
    else if (this.useBuffer > 0) this.useBuffer = Math.max(0, this.useBuffer - dt);
    if ((usePressed || this.useBuffer > 0) && !this.timed && !this.hook.busy && !this.fishing.busy) {
      this.useBuffer = 0;
      this.consume(heldId);
    }
  }

  /** Acción directa de la tecla E sobre el objetivo (null = E abre su panel al momento). */
  private quickFor(f: Focus): QuickAction | null {
    const sim = this.ctx.sim;
    if (f.kind === 'prop' && f.prop) return propQuick(sim, f.prop);
    if (f.kind === 'crate' && f.crate) return crateQuick(sim, f.crate);
    return null;
  }

  /** Módulo del depósito enfocado (null si no se mira a un depósito). */
  private focusedTank(): number | null {
    const f = this.focus;
    return f?.kind === 'prop' && f.prop?.interact === 'deposito' ? f.prop.moduleId : null;
  }

  /** E mantenida sobre un objetivo con acción directa: soltar pronto = acción; mantener = panel. */
  private updateHoldE(dt: number, held: boolean): void {
    const h = this.eHold;
    if (!h) return;
    // Mirar a otra parte mientras se mantiene E cancela (ni acción ni panel).
    if (this.focus?.key !== h.focus.key) {
      this.eHold = null;
      return;
    }
    if (!held) {
      this.eHold = null;
      if (h.t < HOLD_PANEL) this.runQuick(h.quick);
      return;
    }
    h.t += dt;
    if (h.t >= HOLD_PANEL) {
      this.eHold = null;
      this.interact(this.focus ?? h.focus);
    }
  }

  private runQuick(q: QuickAction): void {
    const ctx = this.ctx;
    const sim = ctx.sim;
    switch (q.kind) {
      case 'drink': {
        const res = sim.drinkFromTank();
        this.toast(res.msg ?? (res.ok ? 'Bebes agua del depósito' : 'No puedes beber ahora'), res.ok ? 'good' : 'warn');
        if (res.ok) {
          const show = this.ctx.sim.state.player.inventory.slots[this.ctx.sim.state.player.hotbar]?.id ?? null;
          this.vm.play('use');
          this.timed = { kind: 'eat', t: 0, dur: 0.8, show, avatar: 'drink', avatarTool: null, prompt: null, events: [] };
        }
        return;
      }
      case 'take': {
        const crate = sim.state.crates.find((c) => c.id === q.crateId);
        if (!crate) return;
        const res = sim.takeAll({ kind: 'crate', id: q.crateId });
        this.toast(res.msg ?? (res.ok ? 'Lo coges todo' : 'No puedes cogerlo'), res.ok ? 'good' : 'warn');
        if (res.ok) {
          this.vm.play('use');
          this.sfx('recoger', crate.pos);
        } else if (sim.state.crates.some((c) => c.id === q.crateId)) ctx.ui.openPanel({ kind: 'crate', crateId: q.crateId });
        return;
      }
      case 'harvest':
      case 'tend': {
        const res = q.kind === 'harvest' ? sim.harvest(q.moduleId, q.plot) : sim.tendPlot(q.moduleId, q.plot);
        this.toast(res.msg ?? (res.ok ? 'Hecho' : 'No se puede ahora'), res.ok ? 'good' : 'warn');
        if (res.ok) this.vm.play('use');
        return;
      }
    }
  }

  /** R en el depósito: llena una botella. */
  private fillBottle(): void {
    const res = this.ctx.sim.fillBottle();
    this.toast(res.msg ?? (res.ok ? 'Llenas una botella de agua' : 'No puedes llenar una botella'), res.ok ? 'good' : 'warn');
    if (res.ok) this.vm.play('use');
  }

  private siteInReach(id: number): boolean {
    const sim = this.ctx.sim;
    const p = sim.state.player.pos;
    if (id === -1) {
      if (!sim.state.ship.expansion) return false;
      return hullBounds(sim).bowX - p.x <= INTERACT_RANGE + 1.2;
    }
    const m = findModule(sim, id);
    if (!isBuildSite(m)) return false;
    // La obra aún no existe en el layout: distancia a sus celdas en el mismo nivel.
    return distanceToModule(sim, m, p) <= INTERACT_RANGE + 0.6;
  }

  private onBuildHit(ev: string): void {
    if (ev !== 'hit' || !this.building) return;
    this.building.hits++;
    this.sfx('martillo', this.focus?.point ?? this.ctx.sim.state.player.pos);
    this.toolUsed('martillo', 'hit');
    // Retroceso: el golpe vibra en la zarpa y la acción se congela un instante (impacto sólido).
    this.vm.kick(0.7);
    this.vm.hitStop(HIT_STOP);
    const pt = this.focus?.point;
    if (pt) {
      this.shipToWorld(pt.x, pt.y, pt.z, _w);
      this.fx.particles.burst(_w, { count: 6, color: '#c89f6c', color2: '#8b5e3c', speed: 1.6, up: 1.8, life: 0.55, size: 0.035, gravity: 9.8 });
    }
  }

  private interact(f: Focus): void {
    const ctx = this.ctx;
    const sim = ctx.sim;
    if (f.kind === 'npc' && f.npc) {
      ctx.ui.openPanel({ kind: 'npc', npcId: f.npc.id });
      this.vm.play('use');
      return;
    }
    if (f.kind === 'crate' && f.crate) {
      ctx.ui.openPanel({ kind: 'crate', crateId: f.crate.id });
      this.vm.play('use');
      return;
    }
    if (f.kind === 'prop' && f.prop) {
      const act = propAction(sim, f.prop);
      if (!act) return;
      if (act.kind === 'sleep') {
        const res = sim.sleep(act.moduleId, act.bed);
        if (res.ok) this.toast(res.msg ?? 'Te acuestas a dormir…', 'info');
        else this.toast(res.msg ?? 'No puedes dormir ahora', 'warn');
        return;
      }
      if (act.kind === 'helm') ctx.ui.openPanel({ kind: 'helm' });
      else ctx.ui.openPanel({ kind: 'station', moduleId: act.moduleId });
      this.vm.play('use');
    }
  }

  /** Clic izquierdo con la herramienta seleccionada. */
  private useTool(aim: Aim, heldId: ItemId | null, tool: ToolKind | null): void {
    const sim = this.ctx.sim;
    const p = sim.state.player;
    switch (tool) {
      case 'gancho': {
        const why = canHookFrom(sim, p.pos);
        if (why) {
          // Bajo techo o en la bodega: sin texto. El garfio sale, da en la tabla de delante y vuelve
          // (HookTool.throwDry). Solo si no hubiera dónde, el aviso de siempre.
          if (!this.hook.throwDry(dryCastPoint(p.pos, aim.dir, null, losBoxes(sim.layout)))) this.toast(why, 'warn');
          return;
        }
        const t = this.debrisTarget;
        if (t && t.dist > HOOK_RANGE) {
          // Más allá del cabo: sin texto. El garfio se lanza hacia el resto y cae corto, a la distancia
          // máxima (fuera del casco), el cabo se tensa con un tironcito y se recoge (HookTool.throwShort).
          // Solo si no hay dónde caer (geometría rara) la mira tiembla en rojo.
          if (!this.hook.throwShort(t)) shakeCrosshair();
          return;
        }
        if (t) {
          const a = this.hookAim(t);
          this.hook.throwAt(t, a ? { at: a.at, radius: a.radius + 0.35 } : undefined);
        } else this.hook.throwMiss(this.missPoint(_w));
        return;
      }
      case 'cana': {
        const r = this.rail ?? railFacing(sim, p.pos, aim.dir);
        if (!r.ok) {
          // Sin agua delante (lejos de la borda, mirando a cubierta, bajo techo): sin texto. La caña se
          // lanza igual y el corcho rebota en la cubierta o en la regala y vuelve (FishingTool.castDry).
          this.fishing.castDry(dryCastPoint(p.pos, aim.dir, r, losBoxes(sim.layout)));
          return;
        }
        this.fishing.cast(r, aim.dir);
        return;
      }
      case 'cubo': {
        const r = this.rail ?? railFacing(sim, p.pos, aim.dir);
        if (r.ok) this.startFill(r);
        else if (this.fireTarget) this.toast('El cubo está vacío: llénalo de agua de mar en la borda', 'warn');
        else this.toast(r.reason ?? 'Acércate a la borda', 'warn');
        return;
      }
      case 'cubo_lleno': {
        if (!this.fireTarget) {
          this.toast('Apunta a un fuego para echar el agua', 'info');
          return;
        }
        this.startPour(this.fireTarget);
        return;
      }
      case 'martillo':
      case 'llave': {
        const r = this.repairTarget;
        const wantTool = tool === 'martillo' ? 'martillo' : 'llave_inglesa';
        if (r && r.info.tool === wantTool) {
          this.startRepair(r);
          return;
        }
        if (r) {
          this.toast(r.info.tool === 'martillo' ? 'Esto se repara con el martillo y un kit de reparación' : 'Esto se repara con la llave inglesa y una pieza mecánica', 'info');
          return;
        }
        // Sin nada que hacer: un golpe al aire como respuesta.
        this.vm.play(tool === 'martillo' ? 'swing' : 'wrench');
        this.timed = {
          kind: 'repair',
          t: 0,
          dur: 0.6,
          show: heldId,
          avatar: 'hammer',
          avatarTool: tool,
          prompt: null,
          events: [],
          onEnd: () => this.vm.stop(),
        };
        return;
      }
      default:
        return;
    }
  }

  /* ================================================================== */
  /* Acciones con duración                                               */
  /* ================================================================== */

  private updateTimed(dt: number): void {
    const a = this.timed;
    if (!a) return;
    a.t += dt;
    const why = a.check?.() ?? null;
    if (why) {
      this.timed = null;
      this.vm.stop();
      this.toast(why, 'warn');
      return;
    }
    for (const ev of a.events) {
      if (!ev.done && a.t >= ev.t) {
        ev.done = true;
        ev.fn();
        if (this.timed !== a) return;
      }
    }
    if (a.prompt && a.prompt.progress !== undefined) a.prompt.progress = Math.min(1, a.t / a.dur);
    if (a.t >= a.dur) {
      this.timed = null;
      a.onEnd?.();
    }
  }

  private startRepair(r: RepairTarget): void {
    const sim = this.ctx.sim;
    const info = sim.repairInfo(r.module.id);
    if (!info.needed) return;
    if (!info.ok) {
      this.toast(info.reason ?? 'No puedes repararlo', 'warn');
      return;
    }
    const id = r.module.id;
    const name = moduleDef(r.module.type).name;
    const isHammer = info.tool === 'martillo';
    const show: ItemId = isHammer ? 'martillo' : 'llave_inglesa';
    this.vm.play(isHammer ? 'swing' : 'wrench', (ev) => {
      if (ev !== 'hit') return;
      this.sfx(isHammer ? 'martillo' : 'llave', this.focus?.point ?? sim.state.player.pos);
      this.toolUsed(isHammer ? 'martillo' : 'llave', 'hit');
      this.vm.kick(isHammer ? 0.7 : 0.45);
      this.vm.hitStop(isHammer ? HIT_STOP : HIT_STOP * 0.6);
      // Cada golpe salta: astillas con el martillo, chispas con la llave.
      const pt = this.focus?.point;
      if (pt) {
        this.shipToWorld(pt.x, pt.y, pt.z, _w);
        if (isHammer) this.fx.particles.burst(_w, { count: 7, color: '#c89f6c', color2: '#8b5e3c', speed: 1.7, up: 1.9, life: 0.55, size: 0.035, gravity: 9.8 });
        else this.fx.particles.burst(_w, { count: 8, color: '#fff3b0', color2: '#ffb347', speed: 2.2, up: 1.6, life: 0.35, size: 0.025, gravity: 9.8 });
      }
    });
    this.toolUsed(isHammer ? 'martillo' : 'llave', 'start');
    this.timed = {
      kind: 'repair',
      t: 0,
      dur: REPAIR_TIME,
      show,
      avatar: 'repair',
      avatarTool: isHammer ? 'martillo' : 'llave',
      prompt: { key: '', text: 'Reparando…', progress: 0 },
      events: [],
      check: () => {
        const m = findModule(sim, id);
        if (!m) return 'Ese módulo ya no existe';
        return distanceToModule(sim, m, sim.state.player.pos) > REPAIR_RANGE + 0.8 ? 'Te has alejado: reparación interrumpida' : null;
      },
      onEnd: () => {
        this.vm.stop();
        const res = sim.repair(id);
        if (res.ok) {
          this.toast(res.msg ?? `${name} reparado`, 'good');
          this.toolUsed(isHammer ? 'martillo' : 'llave', 'success');
        } else {
          this.toast(res.msg ?? 'No se ha podido reparar', 'warn');
          this.toolUsed(isHammer ? 'martillo' : 'llave', 'fail');
        }
      },
    };
  }

  private startFill(r: RailInfo): void {
    const sim = this.ctx.sim;
    this.vm.play('dip');
    this.toolUsed('cubo', 'start');
    const water = { x: r.edgeX + r.nx * 1.2, z: r.edgeZ + r.nz * 1.2 };
    this.timed = {
      kind: 'fill',
      t: 0,
      dur: 1.15,
      show: 'cubo',
      avatar: 'use',
      avatarTool: 'cubo',
      prompt: { key: '', text: 'Llenando el cubo…', progress: 0 },
      events: [
        {
          t: 0.56,
          done: false,
          fn: () => {
            const res = sim.fillBucket();
            const wy = this.waterHeight(water.x, water.z);
            _w.set(water.x, wy, water.z);
            if (res.ok) {
              this.fx.particles.burst(_w, { count: 14, color: '#e8f4f2', color2: '#9ed8e6', speed: 1.4, up: 2.6, life: 0.6, size: 0.07, gravity: 9, floor: wy - 0.2 });
              this.fx.ripples.spawn(_w, 1, 0.9);
              this.sfx('chapoteo', { x: water.x, y: wy, z: water.z });
              this.toolUsed('cubo', 'success');
              this.toast(res.msg ?? 'Llenas el cubo de agua de mar', 'info');
              if (this.timed) this.timed.show = 'cubo_agua';
            } else {
              this.toolUsed('cubo', 'fail');
              this.toast(res.msg ?? 'No puedes llenar el cubo aquí', 'warn');
            }
          },
        },
      ],
    };
  }

  private startPour(fire: FireTarget): void {
    const sim = this.ctx.sim;
    const id = fire.module.id;
    const label = moduleLabel(fire.module);
    this.vm.play('pour');
    this.toolUsed('cubo_agua', 'start');
    this.timed = {
      kind: 'pour',
      t: 0,
      dur: 0.85,
      show: 'cubo_agua',
      avatar: 'throw',
      avatarTool: 'cubo_lleno',
      prompt: { key: '', text: `Echando agua: ${label}`, progress: 0 },
      events: [
        {
          t: 0.34,
          done: false,
          fn: () => {
            // Chorro de agua desde la mano hacia las llamas.
            this.handWorld('boca', _o);
            const m = findModule(sim, id);
            const pt = m ? fire.point : null;
            if (pt) {
              this.shipToWorld(pt.x, pt.y, pt.z, _w);
              _d.copy(_w).sub(_o);
              const dist = _d.length();
              const flight = 0.32;
              _d.multiplyScalar(1 / flight);
              _d.y += 0.5 * 9 * flight;
              this.fx.particles.burst(_o, { count: 48, color: '#9ed8e6', color2: '#e8f4f2', speed: 0.6 + dist * 0.05, dir: _d, life: flight + 0.15, size: 0.08, gravity: 9 });
              this.fx.particles.burst(_w, { count: 18, color: '#d9e2e6', color2: '#ffffff', speed: 0.6, up: 2.4, life: 1.1, size: 0.12, gravity: -1.2 });
            }
            this.vm.setPart('agua', false);
            const res = sim.extinguish(id);
            this.sfx(res.ok ? 'agua_fuego' : 'chapoteo', pt ?? sim.state.player.pos);
            if (res.ok) {
              const mm = findModule(sim, id);
              this.toast(res.msg ?? 'Echas agua al fuego', mm && mm.fire > 0 ? 'info' : 'good');
              this.toolUsed('cubo_agua', 'success');
            } else {
              this.toast(res.msg ?? 'No llegas al fuego', 'warn');
              this.toolUsed('cubo_agua', 'fail');
            }
            if (this.timed) this.timed.show = res.ok ? 'cubo' : 'cubo_agua';
          },
        },
      ],
      check: () => {
        // Una vez lanzada el agua, alejarse ya no interrumpe nada.
        if (this.timed?.events[0]?.done) return null;
        const m = findModule(sim, id);
        if (!m) return 'Ese módulo ya no existe';
        return distanceToModule(sim, m, sim.state.player.pos) > EXTINGUISH_RANGE + 1 ? 'Acércate más al fuego' : null;
      },
    };
  }

  private consume(heldId: ItemId | null): void {
    const sim = this.ctx.sim;
    const p = sim.state.player;
    if (!heldId) {
      this.toast('No llevas nada en la mano', 'info');
      return;
    }
    const def = ITEMS[heldId];
    if (!def) return;
    if (heldId === 'cubo_agua') {
      this.toast('El agua de mar no se bebe: sirve para apagar fuegos o destilarla en la cocina', 'info');
      return;
    }
    if (def.category === 'herramienta') {
      this.toast(`${def.name}: usa el clic izquierdo`, 'info');
      return;
    }
    const slot = p.hotbar;
    if (slot < 0 || slot >= HOTBAR_SLOTS) return;
    const res = sim.useItem(slot);
    if (!res.ok) {
      this.toast(res.msg ?? 'No puedes usar esto', 'warn');
      return;
    }
    this.toast(res.msg ?? `Usas ${def.name}`, 'good');
    if (def.category === 'comida' || def.category === 'bebida' || def.category === 'medicina') {
      this.vm.play('eat');
      this.timed = {
        kind: 'eat',
        t: 0,
        dur: 0.95,
        show: heldId,
        avatar: def.category === 'comida' ? 'eat' : 'drink',
        avatarTool: null,
        prompt: null,
        events: [],
      };
    } else this.vm.play('use');
  }

  /* ================================================================== */
  /* Avisos y resaltado                                                  */
  /* ================================================================== */

  private sleepPrompt(): PromptInfo {
    const sim = this.ctx.sim;
    const s = sim.state.player.sleeping!;
    const energy = Math.round(sim.state.player.needs.energy);
    if (s.until !== null && sim.state.time < s.until) return { key: '', text: 'Desmayado', sub: `Energía ${energy} %`, disabled: true };
    return { key: 'E', text: 'Despertar', progress: Math.min(1, Math.max(0, energy / 100)) };
  }

  private focusHighlight(f: Focus | null): HighlightTarget | null {
    if (!f) return null;
    switch (f.kind) {
      case 'prop':
        return f.prop ? { kind: 'prop', key: f.prop.key } : null;
      case 'npc':
        return f.npc ? { kind: 'npc', id: f.npc.id } : null;
      case 'crate':
        return f.crate ? { kind: 'crate', id: f.crate.id } : null;
      case 'site':
        return f.moduleId !== undefined ? { kind: 'module', id: f.moduleId } : null;
      default:
        return null;
    }
  }

  private focusPrompt(f: Focus, hasHammer: boolean): PromptInfo | null {
    const sim = this.ctx.sim;
    switch (f.kind) {
      case 'prop':
        return f.prop ? propPrompt(sim, f.prop) : null;
      case 'npc':
        return f.npc ? npcPrompt(sim, f.npc) : null;
      case 'crate':
        return f.crate ? cratePrompt(f.crate, crateFits(sim, f.crate)) : null;
      case 'site':
        return f.moduleId !== undefined ? sitePrompt(sim, f.moduleId, hasHammer, false) : null;
      case 'expansion':
        return sitePrompt(sim, -1, hasHammer, false);
      default:
        return null;
    }
  }

  /**
   * Cama o camilla de un módulo en mejora con el martillo en la mano: el clic ayuda a la obra,
   * pero su aviso habla del sueño (las estaciones ya lo dicen en su texto secundario).
   */
  private upgradeHelpAlt(f: Focus, tool: ToolKind | null): PromptInfo['alt'] | null {
    if (tool !== 'martillo' || f.kind !== 'prop' || f.prop?.interact !== 'dormir' || f.moduleId === undefined) return null;
    const m = findModule(this.ctx.sim, f.moduleId);
    if (!m?.upgrade || m.status === 'construction') return null;
    const cs = this.ctx.sim.constructionStatus(m.id);
    return cs ? { key: 'Clic', text: `Martillear ${Math.floor(cs.progress * 100)} %` } : null;
  }

  /** Aviso de la herramienta seleccionada (gancho, caña, cubo) según lo que hay delante. */
  private toolPrompt(tool: ToolKind | null): PromptInfo | null {
    const sim = this.ctx.sim;
    const p = sim.state.player;
    switch (tool) {
      case 'gancho': {
        const t = this.debrisTarget;
        if (!t) return null;
        const dist = Math.round(t.dist);
        const why = canHookFrom(sim, p.pos);
        // Bajo techo: en gris, sin el porqué (al lanzar, el garfio da en la tabla y vuelve; se ve).
        if (why) return { key: 'Clic', text: 'Lanzar', disabled: true };
        // Más allá del cabo: «Lanzar» en gris, sin «Muy lejos» (al lanzar, el garfio cae corto y se ve).
        if (t.dist > HOOK_RANGE) return { key: 'Clic', text: 'Lanzar', disabled: true };
        const extra = t.debris.survivors ? ' · ¡Hay náufragos!' : '';
        return { key: 'Clic', text: `Lanzar · ${dist} m`, sub: extra ? extra.replace(/^\s*[·,]\s*/, '') : undefined };
      }
      case 'cana':
      case 'cubo': {
        const r = this.rail;
        if (!r) return null;
        const text = tool === 'cana' ? 'Lanzar la caña' : 'Llenar el cubo de agua de mar';
        if (r.ok) return { key: 'Clic', text };
        // Solo se insiste en cubierta y cerca de la borda: dentro (camarotes, bodega) el aviso gris
        // tapaba lo que importa, como hablar con el gatito que tienes delante.
        // La caña, en gris y sin el porqué: al lanzar, el corcho rebota en cubierta o en la regala y se ve.
        if (r.edgeDist <= 3.5 && r.reason && !/^(Sal|Sube) a cubierta/.test(r.reason)) return { key: 'Clic', text, sub: tool === 'cana' ? undefined : r.reason, disabled: true };
        return null;
      }
      default:
        return null;
    }
  }

  private composePrompt(heldId: ItemId | null, tool: ToolKind | null): void {
    const sim = this.ctx.sim;
    const hasHammer = countItem(sim.state.player.inventory, 'martillo') > 0;
    let prompt: PromptInfo | null = null;
    let hl: HighlightTarget | null = null;
    const fire = this.fireTarget;

    if (this.fishing.busy) {
      prompt = this.fishing.prompt;
    } else if (this.hook.busy) {
      prompt = this.hook.prompt;
      const id = this.hook.targetDebris;
      if (id !== null && this.hook.phase === 'flying') hl = { kind: 'debris', id };
    } else if (this.timed) {
      prompt = this.timed.prompt;
      if (this.timed.kind === 'repair' && this.repairTarget) hl = { kind: 'module', id: this.repairTarget.module.id };
      if (this.timed.kind === 'pour' && fire) hl = { kind: 'module', id: fire.module.id };
    } else if (this.building) {
      prompt = sitePrompt(sim, this.building.id, true, true);
      if (this.building.id >= 0) hl = { kind: 'module', id: this.building.id };
    } else if (this.eHold && this.eHold.t >= HOLD_HINT) {
      // Manteniendo E: anillo de progreso hasta abrir el panel.
      prompt = holdPrompt(this.eHold.quick, this.eHold.t / HOLD_PANEL);
      hl = this.focusHighlight(this.focus);
    } else {
      // 1) Fuego con el cubo de agua en la mano: lo más urgente.
      if (fire && heldId === 'cubo_agua') {
        prompt = { key: 'Clic', text: 'Apagar', progress: Math.min(1, Math.max(0, fire.module.fire / 100)) };
        hl = { kind: 'module', id: fire.module.id };
      }
      // 2) Objetivo de la tecla E.
      if (!prompt && this.focus) {
        prompt = this.focusPrompt(this.focus, hasHammer);
        hl = this.focusHighlight(this.focus);
        const help = this.upgradeHelpAlt(this.focus, tool);
        if (prompt && help && !prompt.alt) prompt = { ...prompt, alt: help };
      }
      // 3) Herramienta seleccionada. Como segunda acción solo si se puede usar ya: la línea
      //    secundaria no lleva el motivo, y un «Clic Lanzar la caña» gris bajo «E Dormir» (el
      //    camarote o la cocina están junto al costado) solo es ruido.
      const tp = this.toolPrompt(tool);
      if (tp) {
        if (!prompt) {
          prompt = tp;
          if (tool === 'gancho' && this.debrisTarget) hl = { kind: 'debris', id: this.debrisTarget.debris.id };
        } else if (!prompt.alt && !tp.disabled) prompt = { ...prompt, alt: { key: tp.key, text: tp.text } };
      }
      // 4) Reparación (R). Mirando al depósito, R llena una botella salvo que sea él el que se repara.
      const r = this.repairTarget;
      const tank = this.focusedTank();
      if (r && (tank === null || r.module.id === tank)) {
        const name = moduleDef(r.module.type).name;
        const what = r.module.status === 'broken' ? `Averiado: ${r.module.brokenReason ?? 'roto'}` : r.module.leak ? 'Tiene una fuga' : `Estado ${Math.round(r.module.condition)} %`;
        if (!prompt) {
          prompt = { key: 'R', text: 'Reparar', sub: r.info.ok ? undefined : (r.info.reason ?? what), disabled: !r.info.ok };
          hl = { kind: 'module', id: r.module.id };
        } else if (!prompt.alt || tank !== null) prompt = { ...prompt, alt: { key: 'R', text: `Reparar ${name}`, disabled: !r.info.ok } };
      }
      // 5) Fuego sin cubo de agua en la mano: pista.
      if (!prompt && fire) {
        const inv = sim.state.player.inventory;
        const sub =
          countItem(inv, 'cubo_agua') > 0
            ? 'Selecciona el cubo con agua y haz clic'
            : countItem(inv, 'cubo') > 0
              ? 'Llena el cubo de agua de mar en la borda'
              : 'Necesitas un cubo de agua de mar';
        prompt = { key: '', text: `¡Fuego en ${moduleLabel(fire.module)}!`, sub, disabled: true };
        hl = { kind: 'module', id: fire.module.id };
      }
    }
    this.publish(prompt, hl);
  }

  private publish(prompt: PromptInfo | null, hl: HighlightTarget | null): void {
    // Recién despierto, el HUD no insiste con lo que no se puede hacer («E Dormir» gris junto a la cama).
    if (prompt?.disabled && this.ctx.player?.justWoke) prompt = null;
    const key = prompt ? `${prompt.key}|${prompt.text}|${prompt.sub ?? ''}|${prompt.disabled ? 1 : 0}|${prompt.progress?.toFixed(3) ?? ''}|${prompt.alt ? `${prompt.alt.key}|${prompt.alt.text}|${prompt.alt.disabled ? 1 : 0}` : ''}` : '';
    if (key !== this.promptKey) {
      this.promptKey = key;
      this.prompt = prompt;
      this.ctx.ui.setPrompt(prompt);
    }
    const cur = this.ctx.highlight;
    const same = cur === hl || (!!cur && !!hl && JSON.stringify(cur) === JSON.stringify(hl));
    if (!same) this.ctx.highlight = hl;
  }

  /* ================================================================== */
  /* Modelo en mano                                                      */
  /* ================================================================== */

  private updateViewModel(dt: number, heldId: ItemId | null): void {
    const ctx = this.ctx;
    const player = ctx.player;
    const p = ctx.sim.state.player;
    const vm = this.vm;
    const show = this.timed ? this.timed.show : this.building ? 'martillo' : heldId;
    vm.show(show);
    // Con el gancho apuntando a un resto al alcance, el brazo se prepara (respuesta visual de "listo").
    const t = this.debrisTarget;
    const ready = show === 'gancho' && !!t && t.dist <= HOOK_RANGE && !this.hook.busy && !this.timed;
    if (ready && vm.actionName === null) vm.play('aim');
    else if (!ready && vm.actionName === 'aim') vm.stop();
    const visible = ctx.mode === 'play' && p.alive && !p.sleeping && player.firstPersonView;
    vm.setVisible(visible);
    const shadows = ctx.renderer.renderer.shadowMap.enabled;
    // Sin sombras, el interior se oscurece a mano para que el objeto no brille dentro de la bodega.
    const light = shadows ? 1 : player.isIndoor() ? 0.72 : 1;
    vm.update(dt, { bobPhase: player.bobPhase, bobAmount: player.bobAmount, yaw: p.yaw, pitch: p.pitch, landKick: player.landKick, light }, shadows);
  }

  /* ================================================================== */
  /* Justo antes de dibujar                                              */
  /* ================================================================== */

  /**
   * Cuerdas, corcho y resto arrastrado con las transformaciones definitivas del frame (después
   * de colocar los restos y mecer el barco, antes de dibujar). `Game` la llama una vez por frame
   * justo antes de `renderer.render`.
   */
  lateUpdate(): void {
    this.late();
  }

  private late(): void {
    try {
      this.hook.late(this.lastDt);
      this.fishing.late(this.lastDt);
    } catch (e) {
      console.error('[Interaction] error al preparar las herramientas', e);
    }
  }

  /* ================================================================== */
  /* Depuración                                                          */
  /* ================================================================== */

  private registerDebugCommands(): void {
    const ctx = this.ctx;
    registerDebug('jugador', (() => {
      const st = ctx.sim.state.player;
      const pl = ctx.player;
      return {
        pos: { ...st.pos },
        yaw: st.yaw,
        pitch: st.pitch,
        perspective: pl.perspective,
        onGround: pl.onGround,
        speed: pl.speed,
        focus: this.focus ? this.focus.key : null,
        prompt: this.prompt,
        highlight: ctx.highlight,
        tools: this.toolState,
        hand: this.vm.shownId,
        handVisible: this.vm.visible,
        toasts: [...this.recentToasts],
        debrisTarget: this.debrisTarget ? { id: this.debrisTarget.debris.id, dist: this.debrisTarget.dist } : null,
        rail: this.rail ? { ok: this.rail.ok, reason: this.rail.reason, edgeDist: this.rail.edgeDist } : null,
        repair: this.repairTarget ? { id: this.repairTarget.module.id, ok: this.repairTarget.info.ok, reason: this.repairTarget.info.reason } : null,
        fire: this.fireTarget ? { id: this.fireTarget.module.id, fire: this.fireTarget.module.fire } : null,
        lean: pl.leanK,
        reward: pl.rewards.current ? { ...pl.rewards.current, t: pl.rewards.time } : null,
        camera: { x: pl.camera.position.x, y: pl.camera.position.y, z: pl.camera.position.z, yaw: pl.camera.rotation.y, pitch: pl.camera.rotation.x },
      };
    }) as never);
    // Momento de recompensa a mano (escenas): recompensa('pez', 'dorada'), ('objeto', 'cana'), ('rango').
    registerDebug('recompensa', ((kind: 'pez' | 'objeto' | 'tesoro' | 'rango' = 'objeto', item: string | null = 'cana') => {
      const ok = ctx.player.rewards.push({ kind, item: kind === 'rango' || kind === 'tesoro' ? null : item, key: `debug:${kind}:${item}:${Math.random()}` });
      return { ok, pending: ctx.player.rewards.pending };
    }) as never);
    // Activa o desactiva los momentos de recompensa (escenas que no los quieren).
    registerDebug('recompensas', ((on = true) => {
      ctx.player.rewards.enabled = !!on;
      if (!on) ctx.player.rewards.reset();
      return ctx.player.rewards.enabled;
    }) as never);
    // Pone un objeto en la barra rápida (lo da si falta) y lo selecciona.
    registerDebug('herramienta', ((id: ItemId) => {
      const st = ctx.sim.state.player;
      const inv = st.inventory;
      let slot = inv.slots.findIndex((s) => s?.id === id);
      if (slot < 0) {
        addItem(inv, id, 1);
        slot = inv.slots.findIndex((s) => s?.id === id);
      }
      if (slot < 0) return -1;
      if (slot >= HOTBAR_SLOTS) {
        const target = st.hotbar;
        const tmp = inv.slots[target] ?? null;
        inv.slots[target] = inv.slots[slot] ?? null;
        inv.slots[slot] = tmp;
        slot = target;
      }
      ctx.sim.setHotbar(slot);
      return slot;
    }) as never);
    // Crea un resto flotante a `dist` m por el costado más cercano al jugador y devuelve su id.
    registerDebug('resto', ((kind: DebrisKind = 'caja', dist = 8, dx = 0, survivors = 0) => {
      const sim = ctx.sim;
      const p = sim.state.player.pos;
      const b = hullBounds(sim);
      const side = p.z >= 0 ? 1 : -1;
      const d = spawnDebris(sim, kind, { x: p.x + dx, z: side * (b.halfW + dist) }, survivors > 0 ? { survivors } : {});
      d.vel.x = 0;
      d.vel.z = 0;
      return d.id;
    }) as never);
    // Mira hacia un punto (coordenadas del barco) desde los ojos del jugador.
    registerDebug('mirarA', ((x: number, y: number, z: number) => {
      const st = ctx.sim.state.player;
      const e = ctx.player.eye();
      const yp = yawPitchTo(e, { x, y, z });
      st.yaw = yp.yaw;
      st.pitch = yp.pitch;
      return yp;
    }) as never);
    // Mira hacia un resto flotante.
    registerDebug('mirarResto', ((id: number) => {
      const d = ctx.sim.state.debris.find((x) => x.id === id);
      if (!d) return null;
      const st = ctx.sim.state.player;
      // Desde la cámara (asomada a la borda va por delante de los ojos; en tercera persona, detrás)
      // y descontando su inclinación respecto a la mirada, para que la mira quede encima del resto.
      const e = this.cameraRay().o;
      const yp = yawPitchTo({ x: e.x, y: e.y, z: e.z }, { x: d.pos.x, y: this.waterHeight(d.pos.x, d.pos.z) + 0.3, z: d.pos.z });
      const cam = ctx.player.camera;
      const tilt = Number.isFinite(cam.rotation.x) ? cam.rotation.x - st.pitch : 0;
      const turn = Number.isFinite(cam.rotation.y) ? wrapAngle(cam.rotation.y - st.yaw) : 0;
      st.yaw = yp.yaw - (Math.abs(turn) < 0.5 ? turn : 0);
      st.pitch = yp.pitch - (Math.abs(tilt) < 0.5 ? tilt : 0);
      return yp;
    }) as never);
    // Pulsa y suelta una tecla avanzando frames (simula una pulsación real).
    registerDebug('pulsar', ((code: string, frames = 2) => {
      const game = (window as unknown as { __game: { cmd: Record<string, (...a: unknown[]) => unknown> } }).__game;
      ctx.input.injectKey(code, true);
      game.cmd.step!(Math.max(1, frames));
      ctx.input.injectKey(code, false);
      game.cmd.step!(1);
      return this.toolState;
    }) as never);
    // Juega sola la pelea con el pez (escenas automáticas): pescaAuto(false) la devuelve al jugador.
    registerDebug('pescaAuto', ((on = true) => {
      this.fishing.auto = !!on;
      return { auto: this.fishing.auto, phase: this.fishing.phase, fight: this.fishing.game ? { tension: this.fishing.game.tension, progress: this.fishing.game.progress } : null, last: this.fishing.lastFight };
    }) as never);
    // Estado de los tirones del gancho (escenas automáticas).
    registerDebug('tirones', (() => {
      const h = this.hook.haul;
      const t = this.debrisTarget;
      const a = t ? this.hookAim(t) : null;
      const mk = this.fx.marker;
      return {
        phase: this.hook.phase,
        marker: { visible: mk.visible, color: mk.material.color.getHexString(), y: mk.position.y },
        aim: a ? { ok: a.ok, radius: a.radius, vel: { ...t!.debris.vel }, pos: { ...t!.debris.pos }, at: a.at } : null,
        haul: h ? { u: h.u, taut: h.taut, inWindow: h.inWindow, combo: h.combo, hits: h.hits } : null,
        // Garfio corto (resto fuera de alcance): dónde cayó, si el tiro en curso lo es y el aro del alcance.
        short: this.hook.lastShort ? { ...this.hook.lastShort, falling: this.hook.falling, reach: this.fx.reach.visible, grap: this.fx.grapnel.visible } : null,
        dry: this.fishing.lastDry ? { ...this.fishing.lastDry, now: this.fishing.dryCast } : null,
      };
    }) as never);
    // Hace que pique ya (para probar la pesca sin esperar).
    registerDebug('picarYa', (() => {
      const f = this.fishing as unknown as { phase: string; biteAt: number; t: number };
      if (f.phase === 'waiting') f.biteAt = f.t + 0.01;
      return f.phase;
    }) as never);
  }
}
