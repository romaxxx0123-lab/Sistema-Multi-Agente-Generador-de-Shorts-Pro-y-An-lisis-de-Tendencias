/**
 * [AGENTE game-player] CAÑA DE PESCAR.
 *
 * Fases: `casting` (impulso) → `flying` (el corcho vuela al agua, a unos metros de la borda)
 * → `waiting` (`sim.fishBiteDelay()` segundos, con algún mordisqueo de aviso) → `bite` (el
 * corcho se hunde: hay BITE_WINDOW s para hacer clic → `sim.catchFish()`) → `reeling`
 * (el pez sale del agua hacia la mano) → `retract` (el corcho vuelve a la punta).
 * Si no se hace clic a tiempo: "Se ha escapado" y se sigue esperando otra picada.
 *
 * Pecera (src/sim/collection.ts): al picar, `sim.hookFish()` decide la especie y su talla (un pez raro o
 * legendario se anuncia con destellos en el corcho), que marcan el carácter del pez en la pelea
 * (rápido, tirones, nervioso…), su viveza y la silueta que sube por la barra; al sacarlo, `catchFish`
 * devuelve la captura anotada y sale la tarjeta grande (`showCatchCard`). Si se escapa, se rompe el
 * sedal o se recoge la caña, `sim.releaseFish()`.
 *
 * Primer pez del juego (`firstFishPending`: ninguno en las estadísticas ni en la Pecera): pelea sin
 * carácter, zona verde un 30 % más ancha y la pista grande «Mantén» junto a la barra. Desde el
 * segundo, como siempre.
 *
 * Mostrar, no decir (ronda 9): un lanzamiento que no puede llegar al agua (lejos de la borda, mirando
 * a cubierta, bajo techo) no da texto. La caña se lanza igual y el corcho cae en seco (`castDry`,
 * `dryCastPoint`): rebota en la cubierta o en la regala con un «toc» y vuelve a la punta. El pez que
 * se escapa lo cuentan el corcho que salta y la palabra de la barra, sin aviso en el carril.
 */
import * as THREE from 'three';
import type { PromptInfo } from '../types';
import { clamp01, easeOutCubic, segmentBlocked, type V3 } from './aim';
import type { AABB } from '../../sim/ship';
import { BULWARK_H } from '../../render/ship/hull';
import { finiteVec } from './effects';
import type { ToolEnv } from './env';
import type { RailInfo } from './targets';
import { type CoachCue, fightLabel, FIRST_FISH_ZONE, fishLabel, fishVivo, ReelGame, ReelView } from './minigame';
import type { CatchResult, HookedView } from '../../sim/collection';
import { fishSvg, showCatchCard, watchCollection } from '../../ui/collection';
import { FISH } from '../../data/fish';
import type { RodLook } from '../../render/PlayerAvatar';

/** Lo que la pesca usa del gatito en tercera persona (ver PlayerAvatar.setRodLook y catchPoint). */
interface RodAvatar {
  setRodLook?: (look: RodLook | null) => void;
  catchPoint?: (out: THREE.Vector3) => THREE.Vector3;
}

/**
 * `fight`: tras el clic en la picada, pelea con el pez (ver `ReelGame`): mantener el clic tira,
 * soltarlo afloja. Sin el clic en la picada todo sigue como antes (el pez se escapa y se espera otra).
 */
export type FishPhase = 'idle' | 'casting' | 'flying' | 'waiting' | 'bite' | 'fight' | 'reeling' | 'retract';

/** Tiempo para reaccionar cuando pica (s). */
export const BITE_WINDOW = 1.4;
const CAST_RELEASE = 0.39;
const FLIGHT_TIME = 0.62;
const RETRACT_TIME = 0.45;
const FISH_FLIGHT = 0.6;
/** Lanzamiento en seco: hasta dónde llega el corcho por cubierta (m) y cuánto dura el bote (s). */
export const DRY_REACH = 2.4;
export const DRY_HOP = 0.26;

/** Tamaño del bocadillo «!» de la picada (m: se lee bien a la distancia del corcho). */
export const ALERT_SIZE = 0.85;

/** Rebote de entrada del «!» (0 → 1,25 → 1 en 0,22 s). */
export function alertPop(t: number): number {
  const u = Math.max(0, Math.min(1, t / 0.22));
  const c1 = 2.4;
  return 1 + (c1 + 1) * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
}

const _a = new THREE.Vector3();
const _c = new THREE.Vector3();
const _tint = new THREE.Color();

/** Escala del modelo del pez capturado según su talla en cm (0,7 la sardina … 1,6 el pez espada). */
export function fishSizeScale(cm: number | null): number {
  if (cm === null || !Number.isFinite(cm) || cm <= 0) return 1;
  return Math.max(0.7, Math.min(1.6, 0.7 + 0.25 * Math.log2(cm / 25)));
}
/** Azul del modelo del pez capturado (effects.ts): el tinte de cada especie es relativo a él. */
const FISH_BASE = (() => {
  const c = new THREE.Color('#8ecae6');
  return { r: Math.max(0.04, c.r), g: Math.max(0.04, c.g), b: Math.max(0.04, c.b) };
})();

export class FishingTool {
  phase: FishPhase = 'idle';
  private t = 0;
  /** Punto de caída del corcho (coordenadas del océano: x, z). */
  private tx = 0;
  private tz = 0;
  private readonly from = new THREE.Vector3();
  private readonly bob = new THREE.Vector3();
  private readonly retractFrom = new THREE.Vector3();
  private biteAt = 0;
  private nibbles: number[] = [];
  private nibble = 0;
  private windowLeft = 0;
  private fishFlying = 0;
  /** Pelea en curso con el pez. */
  game: ReelGame | null = null;
  /** Clic mantenido este frame (lo pasa `Interaction`). */
  holding = false;
  /** Peleas perfectas seguidas. */
  streak = 0;
  /** Resultado de la última pelea (pruebas y depuración). */
  lastFight: { result: string; perfect: boolean } | null = null;
  private readonly view = new ReelView();
  private reelSfx = 0;
  /** Tirones del pez ya sentidos (sacudida y sonido en cada uno nuevo). */
  private jerksSeen = 0;
  /** Eje lateral del lanzamiento (a lo largo de la borda): por él se va el corcho con el pez. */
  private sideX = 1;
  private sideZ = 0;
  /** Punto donde cayó el corcho (el pez lo mueve, pero no lo aleja más de 1 m de aquí). */
  private castX = 0;
  private castZ = 0;
  /** Escala del pez que sale del agua según su talla (una sardina es pequeña; un atún, enorme). */
  fishScale = 1;
  /** Material propio del pez que sale del agua (teñido según la especie). */
  private fishMat: THREE.MeshLambertMaterial | null = null;

  /** Pez enganchado en la pelea en curso (especie y talla de la Pecera). */
  hooked: HookedView | null = null;
  /** Estado de la caña para el gatito en tercera persona (se rellena cada fotograma). */
  private readonly look: RodLook = { phase: 'idle', t: 0, target: new THREE.Vector3(), tension: 0, pull: false, jerk: false, fish: false, release: CAST_RELEASE };
  /** Clic mantenido en el último paso de la pelea (el de la jugadora o el automático). */
  private lastHold = false;
  /**
   * Corcho colgando de la punta mientras se lanza en tercera persona (péndulo: se balancea con el
   * impulso y sale volando de ahí en el latigazo). `hangOk`: hay una posición válida.
   */
  private readonly hang = new THREE.Vector3();
  private readonly hangV = new THREE.Vector3();
  private hangOk = false;
  /** La pelea en curso es la del primer pez del juego (fácil: sin carácter, zona ancha y pista grande). */
  firstFight = false;
  /**
   * Lanzamiento en seco en curso: punto de cubierta o de la regala (marco del barco) donde cae el
   * corcho, que rebota y vuelve. Null en un lanzamiento normal al agua.
   */
  private dry: { x: number; y: number; z: number; rail: boolean } | null = null;
  /** Segundos desde que el corcho tocó cubierta (bote), -1 antes. */
  private dryT = -1;
  /** Último lanzamiento en seco (pruebas y depuración). */
  lastDry: { x: number; y: number; z: number; rail: boolean } | null = null;

  constructor(
    private readonly env: ToolEnv,
    private readonly rng: () => number = Math.random,
  ) {
    // Tarjetas de los tesoros de los cofres (evento de la Pecera en el bus).
    watchCollection((env.ctx as { bus?: Parameters<typeof watchCollection>[0] }).bus);
  }

  get busy(): boolean {
    return this.phase !== 'idle';
  }

  get avatarAction(): string {
    if (this.phase === 'casting' || this.phase === 'flying') return 'cast';
    if (this.phase === 'idle') return 'idle';
    return 'reel';
  }

  /** Segundos que quedan para que pique (pruebas y depuración). */
  get secondsToBite(): number {
    return this.phase === 'waiting' ? Math.max(0, this.biteAt - this.t) : 0;
  }

  get prompt(): PromptInfo | null {
    switch (this.phase) {
      case 'casting':
      case 'flying':
        // Mientras vuela el corcho no hay nada que hacer: sin cartel (la caña y el corcho ya lo cuentan).
        return null;
      case 'waiting':
        return { key: 'Clic', text: 'Recoger' };
      case 'bite':
        return { key: 'Clic', text: '¡Ha picado!', progress: clamp01(this.windowLeft / BITE_WINDOW) };
      case 'fight':
        // Una sola instrucción en la pelea: la de la barra de tensión («Clic · Mantén y suelta»).
        return null;
      case 'reeling':
      case 'retract':
        return null;
      default:
        return null;
    }
  }

  /** Lanza el corcho hacia el agua frente a la borda. `look` = dirección de la mirada. */
  cast(rail: RailInfo, look: V3): void {
    if (this.busy) return;
    // Distancia al agua: algo más allá del costado; desplazamiento lateral según la mirada.
    const out = 3.2 + clamp01(this.rng()) * 2.6;
    const tx = -rail.nz;
    const tz = rail.nx;
    const hl = Math.hypot(look.x, look.z) || 1;
    const lat = ((look.x * tx + look.z * tz) / hl) * 7;
    const lateral = Number.isFinite(lat) ? Math.max(-4, Math.min(4, lat)) : 0;
    this.tx = rail.edgeX + rail.nx * out + tx * lateral;
    this.tz = rail.edgeZ + rail.nz * out + tz * lateral;
    this.sideX = tx;
    this.sideZ = tz;
    this.castX = this.tx;
    this.castZ = this.tz;
    this.dry = null;
    this.dryT = -1;
    this.phase = 'casting';
    this.t = 0;
    this.env.vm.play('cast');
    this.env.toolUsed('cana', 'start');
  }

  /**
   * Lanzamiento que no llega al agua: la caña se lanza igual y el corcho cae en `at` (marco del barco:
   * cubierta, o la regala con `rail`), rebota y vuelve a la punta. Sin texto: se ve.
   */
  castDry(at: { x: number; y: number; z: number; rail: boolean }): void {
    if (this.busy || ![at.x, at.y, at.z].every(Number.isFinite)) return;
    this.dry = { ...at };
    this.lastDry = { ...at };
    this.dryT = -1;
    const w = this.env.shipToWorld(at.x, at.y, at.z, _a);
    this.tx = w.x;
    this.tz = w.z;
    this.castX = this.tx;
    this.castZ = this.tz;
    this.phase = 'casting';
    this.t = 0;
    this.env.vm.play('cast');
    this.env.toolUsed('cana', 'start');
  }

  /** ¿El lanzamiento en curso es en seco? (rebota en cubierta y vuelve). */
  get dryCast(): boolean {
    return !!this.dry && this.busy;
  }

  /** Clic con la caña lanzada: recoger (si ha picado, captura). */
  click(): void {
    if (this.phase === 'bite') this.startFight();
    else if (this.phase === 'waiting') this.startRetract();
  }

  /** Juega sola la pelea (escenas automáticas y depuración). */
  auto = false;

  /** Clic mantenido (lo llama `Interaction` cada frame). */
  setHold(down: boolean): void {
    this.holding = !!down;
  }

  /** Pista grande de la pelea del primer pez («Mantén» / «Suelta»), o null si no la hay. */
  get coach(): CoachCue | null {
    return this.phase === 'fight' && this.firstFight && this.view.coach ? this.view.cue : null;
  }

  /**
   * Empieza la pelea: el pez es más vivo cuanto más grande, más raro y cuantos más días se llevan, y
   * pelea según el carácter de su especie (la decide la Pecera al picar). El primero del juego, sin
   * carácter, con la zona más ancha y la pista grande «Mantén».
   */
  private startFight(): void {
    const sim = this.env.ctx.sim;
    const hooked = this.hooked ?? (typeof sim.hookFish === 'function' ? sim.hookFish() : null);
    this.hooked = hooked;
    const size = hooked ? hooked.size : clamp01(this.rng());
    const days = sim.state.player.stats?.daysSurvived ?? 0;
    const first = firstFishPending(sim.state);
    this.firstFight = first;
    const temper = first ? null : (hooked?.temper ?? null);
    this.game = new ReelGame(this.rng, Math.min(1, fishVivo(days, size) + (hooked?.vivo ?? 0)), temper, first ? { zoneScale: FIRST_FISH_ZONE } : {});
    this.phase = 'fight';
    this.t = 0;
    this.reelSfx = 0;
    this.holding = true;
    const motion = (this.env.ctx as { settings?: { cameraMotion?: number } }).settings?.cameraMotion;
    this.view.show(hooked ? fightLabel(temper, hooked.rarity, size) : fishLabel(size), motion === 0, hooked?.rarity ?? null, hooked ? fishSvg(hooked.id, 'reel') : null, first);
    this.jerksSeen = 0;
    this.sparkleRare(1);
    this.env.vm.kick(0.8);
    this.env.sfx('carrete', this.env.ctx.sim.state.player.pos);
  }

  /** Fin de la pelea: captura (con premio si fue perfecta) o se escapa. */
  private endFight(): void {
    const g = this.game;
    this.game = null;
    if (!g) return;
    this.lastFight = { result: g.result, perfect: g.perfect };
    if (g.result === 'caught') {
      // Si el pez enganchado no llega (la sim saca otra cosa del agua), la barra lo cuenta.
      const hadFish = !!this.hooked;
      const fish = this.catchNow(g.perfect);
      if (hadFish && !fish && !g.perfect) this.view.end('¡Se soltó!', false);
      else this.view.end(g.perfect ? '¡Perfecta!' : '¡Lo tienes!', true);
      return;
    }
    this.streak = 0;
    this.releaseHooked();
    this.env.toolUsed('cana', 'fail');
    this.env.sfx(g.result === 'snapped' ? 'sedal_roto' : 'escapado', { x: this.tx, y: this.bob.y, z: this.tz });
    if (g.result === 'snapped') {
      // Sedal roto: el corcho vuelve suelto; hay que lanzar otra vez.
      // La barra ya lo dice en dos palabras; sin repetirlo en el carril.
      this.view.end('¡Sedal roto!', false);
      this.env.fx.particles.burst(this.bob, { count: 10, color: '#e8f4f2', speed: 1.4, up: 2, life: 0.45, size: 0.05, gravity: 8, floor: this.bob.y - 0.2 });
      this.startRetract();
    } else {
      // El corcho se queda donde lo dejó el pez (sin saltos, a 1 m como mucho de donde cayó).
      if (finiteVec(this.bob)) {
        const dx = this.bob.x - this.castX;
        const dz = this.bob.z - this.castZ;
        const f = Math.min(1, 1 / (Math.hypot(dx, dz) || 1));
        this.tx = this.castX + dx * f;
        this.tz = this.castZ + dz * f;
      }
      // La barra lo dice en dos palabras y el corcho salpica; sin repetirlo en el carril.
      this.view.end('Se escapa', false);
      this.env.fx.ripples.spawn(this.bob, 1.3, 0.7);
      this.startWaiting();
    }
  }

  /**
   * El pez que sale del agua lleva el color de su especie: material propio (el de los efectos es
   * compartido) teñido con la proporción entre el color de la especie y el azul del modelo.
   */
  private tintFish(id: string | null): void {
    const fish = this.env.fx.fish as THREE.Mesh | undefined;
    if (!fish) return;
    if (!this.fishMat || fish.material !== this.fishMat) {
      const base = fish.material as THREE.MeshLambertMaterial | undefined;
      if (!base || typeof base.clone !== 'function' || !base.color) return;
      this.fishMat?.dispose();
      this.fishMat = base.clone();
      fish.material = this.fishMat;
    }
    const sp = id ? FISH[id] : undefined;
    if (!sp) {
      this.fishMat.color.setRGB(1, 1, 1);
      return;
    }
    _tint.set(sp.look.body);
    this.fishMat.color.setRGB(_tint.r / FISH_BASE.r, _tint.g / FISH_BASE.g, _tint.b / FISH_BASE.b);
  }

  /** Pica: la Pecera decide ya qué pez es (un pez raro o legendario se anuncia con destellos). */
  private hookAtBite(): void {
    const sim = this.env.ctx.sim;
    this.hooked = typeof sim.hookFish === 'function' ? sim.hookFish() : null;
    this.sparkleRare(1.3);
  }

  /** Destellos en el corcho si el pez enganchado es raro (lila) o legendario (dorado). */
  private sparkleRare(k: number): void {
    const r = this.hooked?.rarity;
    if (r !== 'rara' && r !== 'legendaria') return;
    const gold = r === 'legendaria';
    this.env.fx.particles.burst(this.bob, { count: Math.round((gold ? 24 : 14) * k), color: gold ? '#ffe070' : '#c39bff', color2: '#ffffff', speed: 1.8, up: 3.4, life: 0.9, size: 0.08, gravity: 5, floor: this.bob.y - 0.3 });
  }

  /** El pez enganchado se pierde (escapa, sedal roto o se recoge la caña). */
  private releaseHooked(): void {
    if (!this.hooked) return;
    this.hooked = null;
    const sim = this.env.ctx.sim;
    if (typeof sim.releaseFish === 'function') sim.releaseFish();
  }

  cancel(message?: string): void {
    if (!this.busy) return;
    if (message) this.env.toast(message, 'info');
    if (this.game) {
      this.game = null;
      this.view.hide();
      this.releaseHooked();
    }
    if (this.phase === 'casting') {
      this.finish();
      return;
    }
    if (this.phase !== 'retract') this.startRetract();
  }

  abort(): void {
    this.finish();
    this.view.hide();
  }

  private startRetract(): void {
    this.phase = 'retract';
    this.t = 0;
    this.retractFrom.copy(this.bob);
    // Sale del agua con unas gotas (en seco, de la madera: sin gotas).
    if (!this.dry) this.env.fx.particles.burst(this.bob, { count: 6, color: '#e8f4f2', speed: 0.8, up: 1.4, life: 0.4, size: 0.05, gravity: 7, floor: this.bob.y - 0.1 });
  }

  private finish(): void {
    this.phase = 'idle';
    this.t = 0;
    this.dry = null;
    this.dryT = -1;
    const fx = this.env.fx;
    fx.bobber.visible = false;
    fx.fishLine.visible = false;
    fx.fish.visible = false;
    fx.alert.visible = false;
    this.fishFlying = 0;
    this.lastHold = false;
    if (this.game) this.view.hide();
    this.game = null;
    this.releaseHooked();
    this.env.vm.setPart('colgante', true);
    this.env.vm.stop();
  }

  private startWaiting(): void {
    this.phase = 'waiting';
    this.t = 0;
    this.biteAt = Math.max(1.5, this.env.ctx.sim.fishBiteDelay());
    const n = 1 + Math.min(2, Math.floor(clamp01(this.rng()) * 3));
    this.nibbles = [];
    for (let i = 0; i < n; i++) this.nibbles.push(this.biteAt * (0.25 + clamp01(this.rng()) * 0.65));
    this.nibbles.sort((a, b) => a - b);
    this.env.vm.play('wait');
  }

  /** Saca lo que haya picado; `true` si salió un pez de la Pecera (con su tarjeta). */
  private catchNow(perfect = false): boolean {
    const sim = this.env.ctx.sim;
    const bus = (this.env.ctx as { bus?: Parameters<typeof showCatchCard>[1] }).bus ?? null;
    const before = sim.state.player.stats.fishCaught;
    const res: CatchResult = sim.catchFish();
    this.hooked = null;
    if (res.ok) {
      // Un pez sale en su tarjeta grande (especie y talla): el aviso solo si no cabía en la mochila.
      if (res.fish) {
        showCatchCard(res.fish, bus);
        if (res.msg && /caja/.test(res.msg)) this.env.toast(res.msg, 'good');
      } else this.env.toast(res.msg ?? '¡Captura!', 'good');
      if (perfect) {
        // Premio a la pelea perfecta: otra tirada de la sim (con su misma probabilidad) y racha.
        this.streak++;
        const extra: CatchResult = sim.catchFish();
        this.env.toast(this.streak > 1 ? `¡Perfecta! Racha ×${this.streak}` : '¡Perfecta! +1 tirada', 'good');
        if (extra.ok && extra.fish) showCatchCard(extra.fish, bus, true);
        else if (extra.ok && extra.msg) this.env.toast(extra.msg, 'good');
        this.env.toolUsed('cana', 'hit');
        this.env.sfx('pesca_perfecta', sim.state.player.pos);
        this.env.fx.particles.burst(this.bob, { count: 22, color: '#ffe070', color2: '#8fe06a', speed: 2.2, up: 4, life: 0.8, size: 0.08, gravity: 7, floor: this.bob.y - 0.3 });
      } else this.streak = 0;
      this.env.toolUsed('cana', 'success');
      this.env.sfx('carrete', sim.state.player.pos);
      // El pez sale del agua hacia la mano (si lo que ha picado es un pez).
      if (sim.state.player.stats.fishCaught > before) {
        this.fishFlying = 1e-6;
        this.fishScale = fishSizeScale(res.fish?.cm ?? null);
        this.tintFish(res.fish?.id ?? null);
        this.env.fx.fish.visible = true;
      }
      this.env.fx.particles.burst(this.bob, { count: 16, color: '#e8f4f2', color2: '#9ed8e6', speed: 1.6, up: 3.2, life: 0.6, size: 0.07, gravity: 9, floor: this.bob.y - 0.2 });
      this.env.fx.ripples.spawn(this.bob, 1.2, 0.8);
    } else {
      // La sim no dejó sacarlo (caso raro: sin caña, dormido…): el corcho vuelve vacío; se ve, sin aviso.
      this.env.toolUsed('cana', 'fail');
    }
    this.phase = 'reeling';
    this.t = 0;
    this.retractFrom.copy(this.bob);
    this.env.vm.play('reel');
    return !!(res.ok && res.fish);
  }

  update(dt: number): void {
    this.view.tick(dt);
    if (!this.busy) {
      this.publishLook();
      return;
    }
    this.t += dt;
    const fx = this.env.fx;
    const water = (x: number, z: number) => this.env.waterHeight(x, z);
    switch (this.phase) {
      case 'casting':
        if (this.t >= CAST_RELEASE) {
          this.env.handWorld('punta', this.from);
          // En tercera persona el corcho sale de donde colgaba de la punta (sin salto).
          if (this.hangOk && finiteVec(this.hang) && this.hang.distanceTo(this.from) < 1) this.from.copy(this.hang);
          this.hangOk = false;
          if (!finiteVec(this.from) || !Number.isFinite(this.tx) || !Number.isFinite(this.tz)) {
            this.finish();
            break;
          }
          this.bob.copy(this.from);
          this.env.vm.setPart('colgante', false);
          fx.bobber.visible = true;
          fx.fishLine.visible = true;
          this.phase = 'flying';
          this.t = 0;
          this.env.sfx('cana', this.env.ctx.sim.state.player.pos);
        }
        break;
      case 'flying': {
        if (this.dry) {
          this.flyDry(dt);
          break;
        }
        const u = clamp01(this.t / FLIGHT_TIME);
        const wy = water(this.tx, this.tz);
        _c.set((this.from.x + this.tx) / 2, Math.max(this.from.y, wy) + 1.8, (this.from.z + this.tz) / 2);
        const iu = 1 - u;
        this.bob.set(
          iu * iu * this.from.x + 2 * iu * u * _c.x + u * u * this.tx,
          iu * iu * this.from.y + 2 * iu * u * _c.y + u * u * wy,
          iu * iu * this.from.z + 2 * iu * u * _c.z + u * u * this.tz,
        );
        if (u >= 1) {
          _a.set(this.tx, wy, this.tz);
          fx.ripples.spawn(_a, 0.9, 0.9);
          fx.particles.burst(_a, { count: 8, color: '#e8f4f2', speed: 1, up: 2, life: 0.5, size: 0.05, gravity: 8, floor: wy - 0.1 });
          this.env.sfx('chapoteo_corcho', { x: this.tx, y: wy, z: this.tz });
          this.startWaiting();
        }
        break;
      }
      case 'waiting': {
        // Mordisqueos: el corcho tiembla un instante.
        if (this.nibbles.length && this.t >= this.nibbles[0]!) {
          this.nibbles.shift();
          this.nibble = 0.35;
          fx.ripples.spawn(this.bob, 0.45, 0.6);
          this.env.vm.kick(0.25);
          // Se oye el mordisqueo (flojito): la picada de verdad suena muy distinta.
          this.env.sfx('mordisqueo', { x: this.tx, y: this.bob.y, z: this.tz });
        }
        this.nibble = Math.max(0, this.nibble - dt);
        const dip = this.nibble > 0 ? Math.sin(this.nibble * 30) * 0.05 : 0;
        this.floatAt(this.tx, this.tz, dip);
        if (this.t >= this.biteAt) {
          this.phase = 'bite';
          this.t = 0;
          this.windowLeft = BITE_WINDOW;
          this.hookAtBite();
          this.env.vm.kick(1);
          fx.ripples.spawn(this.bob, 1.1, 0.8);
          fx.particles.burst(this.bob, { count: 10, color: '#e8f4f2', speed: 1.2, up: 2.2, life: 0.5, size: 0.06, gravity: 8, floor: this.bob.y - 0.2 });
          this.env.sfx('picada', { x: this.tx, y: this.bob.y, z: this.tz });
          this.env.toolUsed('cana', 'hit');
        }
        break;
      }
      case 'fight': {
        const g = this.game;
        if (!g) {
          this.startWaiting();
          break;
        }
        const hold = this.auto ? g.autoHold() : this.holding;
        this.lastHold = hold;
        const res = g.step(dt, hold);
        this.view.render(g, dt);
        // Tirón del pez: la caña da un respingo, suena el sedal y salpica.
        if (g.jerks > this.jerksSeen) {
          this.jerksSeen = g.jerks;
          this.env.vm.kick(0.7);
          this.env.sfx('tiron', { x: this.tx, y: this.bob.y, z: this.tz });
          fx.ripples.spawn(this.bob, 1, 0.7);
          fx.particles.burst(this.bob, { count: 8, color: '#e8f4f2', speed: 1.4, up: 2.4, life: 0.45, size: 0.06, gravity: 8, floor: this.bob.y - 0.2 });
        }
        // El corcho se hunde y da tirones tanto más fuertes cuanto más vivo es el pez; además sigue al
        // pez de la barra (el rápido se va de lado, el nervioso zigzaguea) y se hunde en cada tirón.
        const k = 0.1 + g.vivo * 0.22;
        const drift = Number.isFinite(g.center) ? (g.center - 0.48) * 1.6 : 0;
        const sink = -0.18 - Math.abs(Math.sin(this.t * (10 + g.vivo * 8))) * 0.1 - g.danger * 0.08 - (g.jerking ? 0.16 : 0);
        this.floatAt(this.tx + Math.sin(this.t * (7 + g.vivo * 6)) * k + this.sideX * drift, this.tz + Math.cos(this.t * (5 + g.vivo * 5)) * k + this.sideZ * drift, sink);
        if (this.t % 0.3 < dt) fx.ripples.spawn(this.bob, 0.5 + g.vivo * 0.5, 0.45);
        this.reelSfx -= dt;
        if ((this.auto || this.holding) && g.inZone && this.reelSfx <= 0) {
          this.reelSfx = 0.34;
          this.env.sfx('carrete', this.env.ctx.sim.state.player.pos);
          this.env.vm.kick(0.15);
        }
        if (res !== 'playing') this.endFight();
        break;
      }
      case 'bite': {
        this.windowLeft -= dt;
        // El corcho se hunde y tira hacia los lados.
        const sink = -0.22 - Math.abs(Math.sin(this.t * 13)) * 0.08;
        this.floatAt(this.tx + Math.sin(this.t * 9) * 0.12, this.tz + Math.cos(this.t * 7) * 0.12, sink);
        if (this.t % 0.35 < dt) fx.ripples.spawn(this.bob, 0.7, 0.5);
        if (this.windowLeft <= 0) {
          this.releaseHooked();
          // Se escapa: sin aviso. El corcho salta, salpica y vuelve a flotar (y suena «escapado»).
          this.nibble = 0.35;
          fx.ripples.spawn(this.bob, 1.3, 0.7);
          fx.particles.burst(this.bob, { count: 12, color: '#e8f4f2', color2: '#9ed8e6', speed: 1.6, up: 3, life: 0.5, size: 0.06, gravity: 8, floor: this.bob.y - 0.2 });
          this.env.toolUsed('cana', 'fail');
          this.env.sfx('escapado', { x: this.tx, y: this.bob.y, z: this.tz });
          // El corcho vuelve a flotar: otra oportunidad.
          this.startWaiting();
        }
        break;
      }
      case 'reeling':
      case 'retract': {
        const dur = this.phase === 'reeling' ? FISH_FLIGHT : RETRACT_TIME;
        const u = clamp01(this.t / dur);
        this.env.handWorld('punta', _a);
        if (!finiteVec(_a)) {
          this.finish();
          break;
        }
        _a.y -= 0.25;
        // En tercera persona el pez llega delante del pecho del gatito (no a la punta, en lo alto).
        const av = this.phase === 'reeling' && this.fishFlying > 0 ? this.avatar3P() : null;
        if (av?.catchPoint) {
          av.catchPoint(_c);
          if (finiteVec(_c)) _a.set(_c.x, _c.y + 0.42 * this.fishScale, _c.z);
        }
        this.bob.lerpVectors(this.retractFrom, _a, easeOutCubic(u));
        this.bob.y += Math.sin(u * Math.PI) * 0.9;
        if (u >= 1) this.finish();
        break;
      }
      default:
        break;
    }
    // Pez capturado: cuelga del anzuelo, bajo el corcho, coleteando mientras sale del agua.
    if (this.fishFlying > 0) {
      this.fishFlying += dt;
      const u = clamp01(this.fishFlying / FISH_FLIGHT);
      fx.fish.position.set(this.bob.x, this.bob.y - 0.42 * this.fishScale, this.bob.z);
      fx.fish.rotation.set(Math.sin(this.fishFlying * 28) * 0.6, this.fishFlying * 3, Math.PI / 2 + Math.sin(this.fishFlying * 19) * 0.35);
      fx.fish.scale.setScalar((0.6 + 0.4 * Math.min(1, u * 3)) * this.fishScale);
      if (u >= 1) {
        this.fishFlying = 0;
        fx.fish.visible = false;
      }
    }
    this.publishLook();
  }

  /**
   * Vuelo del corcho en seco: arco corto hasta la cubierta o la regala (se mueve con el barco), «toc»
   * al tocar, un bote y vuelta a la punta (fase `retract`).
   */
  private flyDry(dt: number): void {
    const d = this.dry!;
    const fx = this.env.fx;
    const w = this.env.shipToWorld(d.x, d.y, d.z, _c);
    if (!finiteVec(w)) {
      this.finish();
      return;
    }
    if (this.dryT < 0) {
      const u = clamp01(this.t / (FLIGHT_TIME * 0.7));
      const mx = (this.from.x + w.x) / 2;
      const mz = (this.from.z + w.z) / 2;
      const my = Math.max(this.from.y, w.y) + 0.7;
      const iu = 1 - u;
      this.bob.set(
        iu * iu * this.from.x + 2 * iu * u * mx + u * u * w.x,
        iu * iu * this.from.y + 2 * iu * u * my + u * u * w.y,
        iu * iu * this.from.z + 2 * iu * u * mz + u * u * w.z,
      );
      if (u >= 1) {
        // Toca madera: «toc», un poco de serrín y la caña da un respingo.
        this.dryT = 0;
        this.env.sfx('soltar', d);
        this.env.vm.kick(0.35);
        fx.particles.burst(w, { count: 6, color: '#c9a36b', color2: '#e8d2a8', speed: 0.9, up: 1.6, life: 0.35, size: 0.04, gravity: 9, floor: w.y - 0.02 });
        this.env.toolUsed('cana', 'fail');
      }
      return;
    }
    // Bote: sube un palmo y vuelve a tocar; luego el sedal lo recoge.
    this.dryT += dt;
    const k = clamp01(this.dryT / DRY_HOP);
    this.bob.set(w.x, w.y + Math.sin(k * Math.PI) * 0.32, w.z);
    if (k >= 1) {
      this.env.sfx('soltar', d);
      this.startRetract();
    }
  }

  /** El gatito (si se juega en tercera persona); en primera, o sin él (pruebas), null. */
  private avatar3P(): RodAvatar | null {
    const ctx = this.env.ctx as { avatar?: RodAvatar; player?: { firstPersonView?: boolean } };
    return ctx.avatar && ctx.player?.firstPersonView === false ? ctx.avatar : null;
  }

  /** Le pasa al gatito el estado de la caña (fase, corcho, tensión…) para animarla en tercera persona. */
  private publishLook(): void {
    const av = (this.env.ctx as { avatar?: RodAvatar }).avatar;
    if (typeof av?.setRodLook !== 'function') return;
    if (!this.busy) {
      av.setRodLook(null);
      return;
    }
    const l = this.look;
    l.phase = this.phase;
    l.t = this.t;
    // Al lanzar, aún no hay corcho en el agua: el punto donde caerá.
    if (this.phase === 'casting' && this.dry) this.env.shipToWorld(this.dry.x, this.dry.y, this.dry.z, l.target);
    else if (this.phase === 'casting') l.target.set(this.tx, this.env.waterHeight(this.tx, this.tz), this.tz);
    else l.target.copy(this.bob);
    if (!finiteVec(l.target)) l.target.set(Number.isFinite(this.tx) ? this.tx : 0, 0, Number.isFinite(this.tz) ? this.tz : 0);
    const g = this.game;
    l.tension = g && Number.isFinite(g.tension) ? g.tension : 0;
    l.pull = this.phase === 'fight' && this.lastHold;
    l.jerk = this.phase === 'fight' && !!g?.jerking;
    l.fish = this.fishFlying > 0;
    l.release = CAST_RELEASE;
    av.setRodLook(l);
  }

  /** Corcho flotando en (x, z) con oleaje y un desplazamiento vertical extra. */
  private floatAt(x: number, z: number, dy: number): void {
    const wy = this.env.waterHeight(x, z);
    this.bob.set(x, wy + 0.02 + Math.sin(this.t * 2.3) * 0.015 + dy, z);
  }

  /** Antes de dibujar: corcho y sedal con las transformaciones finales de la caña. */
  late(dtRender: number): void {
    this.updateAlert();
    if (this.phase === 'casting') {
      this.hangFromTip(dtRender);
      return;
    }
    this.hangOk = false;
    if (!this.busy) return;
    const fx = this.env.fx;
    this.env.handWorld('punta', _a);
    if (!finiteVec(this.bob) || !finiteVec(_a)) {
      fx.bobber.visible = false;
      fx.fishLine.visible = false;
      return;
    }
    fx.bobber.visible = true;
    fx.fishLine.visible = true;
    fx.bobber.position.copy(this.bob);
    // Lejos se ve diminuto: crece con la distancia (×1 hasta 4 m, ×2 desde 8 m) para que se lea.
    fx.bobber.scale.setScalar(bobberScale(_a.distanceTo(this.bob)));
    const thrash = this.phase === 'bite' || this.phase === 'fight';
    fx.bobber.rotation.set(thrash ? Math.sin(this.t * 17) * 0.4 : 0, 0, thrash ? Math.cos(this.t * 13) * 0.4 : 0);
    // Esperando, el sedal cuelga de la punta con una curva suave; en la pelea, tenso y recto.
    let sag = 0.55;
    let wobble = 0;
    if (this.phase === 'flying') sag = 0.12;
    else if (this.phase === 'bite') {
      sag = 0.02;
      wobble = 0.03;
    } else if (this.phase === 'fight') {
      // Sedal tenso con el clic; flojo al soltar; vibra cerca de romperse.
      const g = this.game;
      sag = g ? 0.04 * (1 - g.tension) : 0.02;
      wobble = 0.015 + (g ? g.danger * 0.06 : 0);
    } else if (this.phase === 'reeling' || this.phase === 'retract') sag = 0.1;
    fx.fishLine.set(_a, this.bob, sag, wobble, dtRender);
  }

  /**
   * Lanzando en tercera persona: el corcho cuelga de la punta con un palmo de sedal y se balancea con
   * el impulso (péndulo con gravedad); en primera persona ya lo lleva el modelo en mano.
   */
  private hangFromTip(dt: number): void {
    const fx = this.env.fx;
    const tip = _a;
    this.env.handWorld('punta', tip);
    if (!this.avatar3P() || !finiteVec(tip)) {
      this.hangOk = false;
      fx.bobber.visible = false;
      fx.fishLine.visible = false;
      return;
    }
    const len = 0.24;
    const h = Math.min(0.05, Math.max(0, Number.isFinite(dt) ? dt : 0));
    if (!this.hangOk || !finiteVec(this.hang) || this.hang.distanceTo(tip) > 1.5) {
      this.hang.set(tip.x, tip.y - len, tip.z);
      this.hangV.set(0, 0, 0);
      this.hangOk = true;
    } else if (h > 0) {
      // Gravedad y algo de rozamiento; luego el sedal no deja que se aleje más de `len` de la punta.
      this.hangV.y -= 9.8 * h;
      this.hangV.multiplyScalar(Math.max(0, 1 - 1.5 * h));
      _c.copy(this.hang).addScaledVector(this.hangV, h);
      const d = _c.distanceTo(tip);
      if (d > len) _c.sub(tip).multiplyScalar(len / d).add(tip);
      this.hangV.subVectors(_c, this.hang).divideScalar(h);
      this.hang.copy(_c);
    }
    fx.bobber.visible = true;
    fx.fishLine.visible = true;
    fx.bobber.position.copy(this.hang);
    fx.bobber.scale.setScalar(1);
    fx.bobber.rotation.set(0, 0, 0);
    fx.fishLine.set(tip, this.hang, 0, 0, dt);
  }

  /**
   * Bocadillo «!» de cartoon sobre el corcho mientras dura la picada: entra con un rebote, tiembla
   * y se encoge a medida que se acaba la ventana para reaccionar (así se ve cuánto queda).
   */
  private updateAlert(): void {
    const a = this.env.fx.alert;
    if (this.phase !== 'bite' || !finiteVec(this.bob)) {
      a.visible = false;
      return;
    }
    const pop = alertPop(this.t);
    const left = Math.max(0, Math.min(1, this.windowLeft / BITE_WINDOW));
    const s = ALERT_SIZE * pop * (0.75 + 0.25 * left) * (1 + 0.06 * Math.sin(this.t * 24));
    a.visible = s > 0.01;
    a.scale.set(s, s, 1);
    a.position.set(this.bob.x, this.bob.y + 0.6 + s * 0.5, this.bob.z);
    a.material.rotation = Math.sin(this.t * 17) * 0.12;
  }

  /** ¿Se ha alejado el jugador de la borda? (se recoge el sedal). La regla ya tiene 0,5 m de margen. */
  static tooFar(rail: RailInfo): boolean {
    return !rail.posOk;
  }
}

/**
 * ¿Aún no se ha pescado ningún pez? (contador de las estadísticas y peces anotados en la Pecera). La
 * pelea de ese primer pez es la fácil.
 */
export function firstFishPending(state: { player?: { stats?: { fishCaught?: number } }; collection?: { fish?: Record<string, unknown> } }): boolean {
  const n = state?.player?.stats?.fishCaught;
  if (typeof n === 'number' && Number.isFinite(n) && n > 0) return false;
  const fish = state?.collection?.fish;
  return !fish || Object.keys(fish).length === 0;
}

/** Escala del corcho según su distancia a la punta de la caña: ×1 hasta 4 m y ×2 desde 8 m. */
export function bobberScale(dist: number): number {
  if (!Number.isFinite(dist)) return 1;
  return 1 + Math.max(0, Math.min(1, (dist - 4) / 4));
}

/**
 * Lanzamiento que no puede llegar al agua: dónde cae el corcho (marco del barco). Hacia la mirada en
 * planta, `DRY_REACH` m como mucho: si la borda queda antes, en la tapa de la regala (`rail`); si no,
 * en la cubierta (a los pies, `pos.y`). Con `walls`, nunca al otro lado de una pared (se acorta).
 */
export function dryCastPoint(pos: V3, look: V3, rail: Pick<RailInfo, 'nx' | 'nz' | 'edgeDist'> | null, walls?: readonly AABB[]): { x: number; y: number; z: number; rail: boolean } {
  let hx = Number.isFinite(look.x) ? look.x : 0;
  let hz = Number.isFinite(look.z) ? look.z : 0;
  let hl = Math.hypot(hx, hz);
  if (!(hl > 1e-3)) {
    hx = rail && Number.isFinite(rail.nx) ? rail.nx : 0;
    hz = rail && Number.isFinite(rail.nz) ? rail.nz : -1;
    hl = Math.hypot(hx, hz) || 1;
  }
  hx /= hl;
  hz /= hl;
  const px = Number.isFinite(pos.x) ? pos.x : 0;
  const py = Number.isFinite(pos.y) ? pos.y : 0;
  const pz = Number.isFinite(pos.z) ? pos.z : 0;
  // ¿La borda delante, a menos del alcance? Rebota en la regala, un pelín antes del canto.
  const facing = rail ? hx * rail.nx + hz * rail.nz : 0;
  if (rail && facing > 0.2 && Number.isFinite(rail.edgeDist)) {
    const toRail = rail.edgeDist / facing;
    if (toRail <= DRY_REACH + 0.3) {
      const l = Math.max(0.5, toRail - 0.12);
      const at = { x: px + hx * l, y: py + BULWARK_H + 0.04, z: pz + hz * l, rail: true };
      if (!walls || !segmentBlocked({ x: px, y: py + 0.6, z: pz }, { x: at.x, y: py + 0.6, z: at.z }, walls)) return at;
    }
  }
  for (const l of [DRY_REACH, 1.7, 1.1, 0.6]) {
    const at = { x: px + hx * l, y: py + 0.03, z: pz + hz * l, rail: false };
    if (!walls || !segmentBlocked({ x: px, y: py + 0.6, z: pz }, { x: at.x, y: py + 0.6, z: at.z }, walls)) return at;
  }
  return { x: px + hx * 0.45, y: py + 0.03, z: pz + hz * 0.45, rail: false };
}
