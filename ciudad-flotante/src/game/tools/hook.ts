/**
 * [AGENTE game-player] GANCHO DE RESCATE.
 *
 * Fases: `windup` (el brazo toma impulso) → `flying` (el garfio vuela en parábola con la
 * cuerda desenrollándose y persigue al resto, que sigue derivando) → `pulling` (~1,2 s
 * arrastrando el resto hacia el casco, con estela de espuma) → `sim.collectDebris(id)` →
 * `retract` (el garfio vuelve a la mano). Sin objetivo, el garfio cae al agua y se recoge.
 *
 * El desplazamiento visual del resto arrastrado se aplica en `late()`, que se llama justo antes
 * de dibujar (después de que `DebrisView` haya colocado el resto en su posición de simulación).
 *
 * Tiro con previsión (ronda 7): con el resto en la mira (aro verde) el garfio no cae donde estaba
 * el resto al pulsar, sino donde ESTARÁ al caer: su posición más su deriva relativa al barco por el
 * tiempo del impulso y del vuelo (`driftAhead`). Así, con el barco a 6 nudos, apuntar encima basta.
 * Mientras siga abierto el paso «gancho» del tutorial engancha con `HOOK_LESSON_BONUS` m de margen.
 * El fallo dice solo «¡Casi!».
 *
 * Mostrar, no decir (ronda 9): un resto más allá del cabo (`HOOK_RANGE` < distancia ≤
 * `HOOK_SCAN_RANGE`) no da texto. El garfio SE LANZA hacia él con el mismo impulso y el mismo vuelo y
 * cae corto, a la distancia máxima del cabo y en la línea del resto (`shortLanding`, siempre fuera del
 * casco): chapoteo, onda y sonido; el cabo se tensa en el aire con un tironcito (`taut`), queda un aro
 * tenue en el agua que marca el alcance máximo y el garfio se recoge a la mano. Bajo techo o en la
 * bodega (`throwDry`), tampoco hay texto: el garfio sale, da en la tabla de delante con un «toc» y vuelve.
 */
import * as THREE from 'three';
import { DEBRIS_NAMES, hullBounds } from '../../sim/debris';
import { HOOK_RANGE, TIME_SCALE } from '../../sim/constants';
import { type HullPlan, MARKER_HULL_GAP, outOfHull } from './hullView';
import type { PromptInfo } from '../types';
import { clamp01, easeInOutSine, easeOutCubic } from './aim';
import { finiteVec } from './effects';
import type { ToolEnv } from './env';
import type { DebrisTarget } from './targets';
import { HaulRhythm, HEAVY_DEBRIS, HEAVY_PULL_TIME } from './minigame';

/** `taut`: el garfio ha caído corto (resto fuera del alcance del cabo) y el cabo se tensa con un tironcito. */
export type HookPhase = 'idle' | 'windup' | 'flying' | 'pulling' | 'taut' | 'retract';

/** Duración del impulso antes de soltar el garfio (coincide con la animación 'throw'). */
const WINDUP = 0.31;
/** Tiempo de arrastre del resto hasta el casco. */
export const PULL_TIME = 1.2;
const RETRACT_TIME = 0.42;
const MISS_DRAG_TIME = 0.55;
/** Garfio corto: el cabo se tensa (s) y da el tironcito (s desde la caída); luego se recoge. */
export const TAUT_TIME = 0.55;
const TUG_AT = 0.24;
/** Aro tenue del alcance máximo en el agua (radio en m; dura lo que el tirón y la recogida, ~1 s). */
export const REACH_RING_R = 1.3;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export class HookTool {
  phase: HookPhase = 'idle';
  private t = 0;
  private targetId: number | null = null;
  private targetName = '';
  private flightDur = 1;
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly grap = new THREE.Vector3();
  /** Punto junto al casco hacia donde se arrastra el resto (coordenadas del océano). */
  private readonly hull = new THREE.Vector3();
  /** 0..1 cuánto se ha arrastrado el resto (para el desplazamiento visual). */
  private pullU = 0;
  /** Al fallar la recogida, el resto vuelve a su sitio suavemente. */
  private release = false;
  private splashTimer = 0;
  private tugTimer = 0;
  private retractFrom = new THREE.Vector3();
  private group: THREE.Object3D | null = null;
  /** Altura del resto sobre el agua según DebrisView (cabeceo, hundimiento): se conserva al arrastrarlo. */
  private floatY = 0;
  /** Lanzamiento con puntería: el garfio cae en `aimAt` y engancha si el resto está a `catchR` m. */
  private aimed = false;
  private readonly aimAt = new THREE.Vector3();
  private catchR = 0;
  /** Tiro con previsión (resto en la mira): `aimAt` sigue la posición prevista del resto al caer. */
  private lead = false;
  private kind = '';
  /** Tirones con ritmo (restos pesados). */
  haul: HaulRhythm | null = null;
  /** Avance visual suavizado del arrastre (el tirón se nota como un estirón, no un salto). */
  private visU = 0;
  private lastTaut = 0;
  /** El lanzamiento en curso cae corto (el resto está más allá del cabo). */
  private short = false;
  /** Punto de caída del garfio corto (océano) y si ya dio el tironcito. */
  private readonly shortAt = new THREE.Vector3();
  private tugged = false;
  /** Segundos desde que cayó el garfio corto (aro del alcance). */
  private reachT = -1;
  /** Lanzamiento en seco (bajo techo): punto de la tabla donde da el garfio (marco del barco). */
  private dryAt: { x: number; y: number; z: number } | null = null;
  /** Último lanzamiento corto: punto de caída y su distancia al jugador en planta (pruebas y depuración). */
  lastShort: { x: number; z: number; dist: number } | null = null;

  constructor(private readonly env: ToolEnv) {}

  get busy(): boolean {
    return this.phase !== 'idle';
  }

  /** Resto que se está arrastrando o persiguiendo (para no resaltar otro). */
  get targetDebris(): number | null {
    return this.targetId;
  }

  /** Pose del avatar en tercera persona. */
  get avatarAction(): string {
    if (this.phase === 'windup' || this.phase === 'flying') return 'throw';
    if (this.phase === 'pulling' || this.phase === 'taut' || this.phase === 'retract') return 'reel';
    return 'idle';
  }

  get prompt(): PromptInfo | null {
    switch (this.phase) {
      case 'windup':
      case 'flying':
        // El tiro corto (o en seco) no dice nada: lo cuenta el garfio al caer antes de llegar.
        if (this.short || this.dryAt) return null;
        return { key: '', text: this.targetId !== null ? `Lanzando el gancho a: ${this.targetName}` : 'Lanzando el gancho…' };
      case 'pulling':
        if (this.haul) return { key: 'Clic', text: this.haul.combo > 1 ? `¡Tirón! ×${this.haul.combo}` : 'Clic al tensarse', progress: this.haul.u };
        return { key: '', text: 'Recogiendo…', progress: clamp01(this.t / PULL_TIME) };
      case 'taut':
        return null;
      case 'retract':
        return this.short || this.dryAt ? null : { key: '', text: 'Recogiendo el cabo…' };
      default:
        return null;
    }
  }

  /** ¿Tiro con previsión en curso? (resto en la mira al lanzar: el garfio va adonde estará). */
  get leading(): boolean {
    return this.lead && this.busy;
  }

  /** Radio de captura del lanzamiento en curso (m; 0 sin puntería). Pruebas y depuración. */
  get catchRadius(): number {
    return this.aimed ? this.catchR : 0;
  }

  /**
   * Lanza el garfio a un resto concreto. Con `aim` (la diana): si el resto está en la mira (`ok`, el
   * aro verde; si no se indica, se calcula igual que el aro con el radio dado), el garfio va a la
   * posición PREVISTA del resto al caer; si no, cae en la diana y engancha si el resto queda cerca.
   */
  throwAt(target: DebrisTarget, aim?: { at: { x: number; y: number; z: number }; radius: number; ok?: boolean }): void {
    if (this.busy) return;
    this.targetId = target.debris.id;
    this.targetName = DEBRIS_NAMES[target.debris.kind] ?? 'Resto';
    this.kind = target.debris.kind;
    this.begin();
    this.to.set(target.point.x, target.point.y, target.point.z);
    this.flightDur = hookFlight(target.dist);
    // Con puntería: cae donde marca la diana; engancha si el resto (que deriva) sigue cerca.
    if (aim && Number.isFinite(aim.at.x) && Number.isFinite(aim.at.y) && Number.isFinite(aim.at.z) && Number.isFinite(aim.radius)) {
      this.aimed = true;
      this.catchR = hookCatchRadius(aim.radius, hookLessonPending(this.env.ctx.sim));
      // Aro verde: el resto, adelantado por su deriva durante el vuelo, cae dentro de la diana.
      const seen = driftAhead(target.debris, this.flightDur, this.driftScale());
      const green = aim.ok === true || Math.hypot(seen.x - aim.at.x, seen.z - aim.at.z) <= this.catchR;
      if (green && this.leadPoint(WINDUP + this.flightDur, target.debris)) this.lead = true;
      else this.aimAt.set(aim.at.x, aim.at.y, aim.at.z);
      this.to.copy(this.aimAt);
    }
  }

  /** Minutos de juego que pasan por segundo real (la deriva de los restos va en m/min de juego). */
  private driftScale(): number {
    const s = (this.env.ctx.sim as { timeScale?: number }).timeScale;
    return TIME_SCALE * (typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 1);
  }

  /** `aimAt` = dónde estará el resto dentro de `secs` s. False si no hay resto o datos no finitos. */
  private leadPoint(secs: number, debris?: { pos: { x: number; z: number }; vel: { x: number; z: number } }): boolean {
    const d = debris ?? this.env.ctx.sim.state.debris.find((x) => x.id === this.targetId);
    if (!d) return false;
    const p = driftAhead(d, secs, this.driftScale());
    const y = this.env.waterHeight(p.x, p.z);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || !Number.isFinite(y)) return false;
    this.aimAt.set(p.x, y + 0.05, p.z);
    return true;
  }

  /** Clic durante el arrastre: tirón con ritmo (restos pesados). */
  click(): void {
    if (this.phase !== 'pulling' || !this.haul) return;
    const r = this.haul.tug();
    if (r !== 'hit') return;
    const p = this.env.ctx.sim.state.player.pos;
    this.env.sfx('tiron', p);
    this.env.toolUsed('gancho', 'hit');
    this.env.vm.kick(0.9);
    const pt = this.debrisPoint(_a);
    if (pt) {
      _b.copy(pt).lerp(this.hull, this.visU);
      _b.y = this.env.waterHeight(_b.x, _b.z) + 0.05;
      const n = 10 + Math.min(4, this.haul.combo) * 3;
      this.env.fx.particles.burst(_b, { count: n, color: '#e8f4f2', color2: '#ffe070', speed: 2.2, up: 3.4, life: 0.6, size: 0.09, gravity: 8, floor: _b.y - 0.15 });
      this.env.fx.ripples.spawn(_b, 1.3, 0.7);
    }
  }

  /** ¿El lanzamiento en curso cae corto? (resto más allá del cabo). */
  get falling(): boolean {
    return this.short && this.busy;
  }

  /**
   * Resto más allá del cabo: el garfio se lanza hacia él igual que siempre (impulso y vuelo) y cae
   * corto, a `HOOK_RANGE` m del jugador en la línea del resto y fuera del casco (`shortLanding`). No
   * engancha nada ni dice nada. False (sin lanzar) si no hay un punto de caída válido.
   */
  throwShort(target: DebrisTarget): boolean {
    if (this.busy) return false;
    const sim = this.env.ctx.sim;
    const p = sim.state.player.pos;
    const at = shortLanding(hullBounds(sim), p, target.debris.pos);
    if (!at) return false;
    const y = this.env.waterHeight(at.x, at.z);
    this.targetId = null;
    this.targetName = '';
    this.begin();
    this.short = true;
    this.to.set(at.x, Number.isFinite(y) ? y : 0, at.z);
    this.shortAt.copy(this.to);
    this.flightDur = hookFlight(Math.hypot(at.x - p.x, at.z - p.z));
    this.lastShort = { x: at.x, z: at.z, dist: Math.hypot(at.x - p.x, at.z - p.z) };
    return true;
  }

  /**
   * Sin cielo ni agua delante (bajo techo, en la bodega): el garfio sale igual, da en la tabla en `at`
   * (marco del barco: `dryCastPoint`) con un «toc» y vuelve a la mano. False si `at` no vale.
   */
  throwDry(at: { x: number; y: number; z: number }): boolean {
    if (this.busy || ![at.x, at.y, at.z].every(Number.isFinite)) return false;
    this.targetId = null;
    this.targetName = '';
    this.begin();
    this.dryAt = { x: at.x, y: at.y, z: at.z };
    this.env.shipToWorld(at.x, at.y, at.z, this.to);
    this.flightDur = 0.3;
    return true;
  }

  /** Lanza el garfio al agua sin objetivo (punto en coordenadas de mundo). */
  throwMiss(point: THREE.Vector3): void {
    if (this.busy) return;
    this.targetId = null;
    this.targetName = '';
    this.begin();
    const p = this.env.ctx.sim.state.player.pos;
    if (finiteVec(point)) this.to.copy(point);
    else {
      // Punto inválido (rayo degenerado): al agua, por el costado del jugador.
      const b = hullBounds(this.env.ctx.sim);
      const z = (Math.sign(p.z) || 1) * (b.halfW + 6);
      this.to.set(p.x, this.env.waterHeight(p.x, z), z);
    }
    const d = Math.hypot(this.to.x - p.x, this.to.z - p.z);
    this.flightDur = 0.32 + (Number.isFinite(d) ? d : 10) / 26;
  }

  private begin(): void {
    this.phase = 'windup';
    this.t = 0;
    this.pullU = 0;
    this.visU = 0;
    this.aimed = false;
    this.lead = false;
    this.haul = null;
    this.release = false;
    this.group = null;
    this.short = false;
    this.tugged = false;
    this.reachT = -1;
    this.dryAt = null;
    this.env.vm.play('throw');
    this.env.toolUsed('gancho', 'start');
    this.env.sfx('gancho_impulso', this.env.ctx.sim.state.player.pos);
  }

  /** Suelta la presa y recoge el cabo (cambio de herramienta, dormir, resto perdido…). */
  cancel(message?: string): void {
    if (!this.busy) return;
    if (message) this.env.toast(message, 'info');
    if (this.phase === 'windup') {
      this.finish();
      return;
    }
    if (this.phase !== 'retract') this.startRetract(true);
  }

  /** Corte inmediato sin animación (nueva partida). */
  abort(): void {
    this.finish();
    this.pullU = 0;
  }

  private startRetract(release: boolean): void {
    this.phase = 'retract';
    this.t = 0;
    this.release = release;
    this.retractFrom.copy(this.grap);
    this.env.vm.play('pull');
  }

  private finish(): void {
    this.phase = 'idle';
    this.t = 0;
    this.targetId = null;
    this.group = null;
    this.release = false;
    this.aimed = false;
    this.lead = false;
    this.haul = null;
    this.short = false;
    this.reachT = -1;
    this.dryAt = null;
    const fx = this.env.fx;
    fx.grapnel.visible = false;
    fx.hookRope.visible = false;
    fx.setReach(null);
    this.env.vm.setPart('garfio', true);
    this.env.vm.stop();
  }

  /** Posición de simulación del resto (agua) o null si ya no existe. */
  private debrisPoint(out: THREE.Vector3): THREE.Vector3 | null {
    if (this.targetId === null) return null;
    const d = this.env.ctx.sim.state.debris.find((x) => x.id === this.targetId);
    if (!d) return null;
    return out.set(d.pos.x, this.env.waterHeight(d.pos.x, d.pos.z) + 0.15, d.pos.z);
  }

  /** Punto del casco más cercano al resto, por el costado del jugador. */
  private computeHullPoint(): void {
    const sim = this.env.ctx.sim;
    const b = hullBounds(sim);
    const p = sim.state.player.pos;
    const d = this.to;
    let x: number;
    let z: number;
    if (Math.abs(d.z) >= b.halfW - 0.5) {
      x = Math.max(b.sternX + 1, Math.min(b.bowX - 1, p.x + (d.x - p.x) * 0.25));
      z = Math.sign(d.z) * (b.halfW + 1.1);
    } else if (d.x > 0) {
      x = b.bowX + 1.6;
      z = Math.max(-b.halfW + 0.6, Math.min(b.halfW - 0.6, p.z));
    } else {
      x = b.sternX - 1.6;
      z = Math.max(-b.halfW + 0.6, Math.min(b.halfW - 0.6, p.z));
    }
    this.hull.set(x, this.env.waterHeight(x, z) + 0.1, z);
  }

  update(dt: number): void {
    if (!this.busy) return;
    this.t += dt;
    const fx = this.env.fx;
    switch (this.phase) {
      case 'windup': {
        if (this.t >= WINDUP) {
          this.env.handWorld('garfio', this.from);
          if (!finiteVec(this.from)) {
            // Sin un punto de partida válido no se lanza nada (nunca NaN en la cuerda).
            this.finish();
            break;
          }
          this.grap.copy(this.from);
          this.env.vm.setPart('garfio', false);
          fx.grapnel.visible = true;
          fx.hookRope.visible = true;
          this.phase = 'flying';
          this.t = 0;
          // Tiro con previsión: el impulso pudo durar un pelín más (fotogramas); se vuelve a prever.
          if (this.lead && this.leadPoint(this.flightDur)) this.to.copy(this.aimAt);
          this.env.sfx('gancho', this.env.ctx.sim.state.player.pos);
        }
        break;
      }
      case 'flying': {
        // El objetivo sigue derivando: el garfio lo persigue (salvo con puntería: va a la diana). Con
        // previsión, la diana es dónde estará el resto al caer (fija si la deriva no cambia; si el
        // barco frena o acelera en pleno vuelo, se corrige sola).
        if (this.targetId !== null && this.aimed) {
          if (!this.env.ctx.sim.state.debris.some((x) => x.id === this.targetId)) this.targetId = null;
          else if (this.lead && this.leadPoint(Math.max(0, this.flightDur - this.t))) this.to.copy(this.aimAt);
        } else if (this.targetId !== null) {
          const ok = this.debrisPoint(_a);
          if (ok && finiteVec(ok)) this.to.copy(ok);
          else if (ok) {
            // Posición del resto corrupta: se suelta como si se hubiera perdido.
            this.targetId = null;
          } else {
            // Se perdió el resto (lo recogió otro o se alejó): cae al agua y se recoge (se ve, sin aviso).
            this.targetId = null;
          }
        }
        const dry = this.dryAt;
        // En seco el punto va con el barco (se balancea) y el arco es bajo (hay techo).
        if (dry) this.env.shipToWorld(dry.x, dry.y, dry.z, this.to);
        const u = clamp01(this.t / this.flightDur);
        const dist = this.from.distanceTo(this.to);
        _c.copy(this.from).add(this.to).multiplyScalar(0.5);
        _c.y = Math.max(this.from.y, this.to.y) + (dry ? 0.3 : 1.2 + dist * 0.16);
        // Bézier cuadrática.
        const iu = 1 - u;
        this.grap.set(
          iu * iu * this.from.x + 2 * iu * u * _c.x + u * u * this.to.x,
          iu * iu * this.from.y + 2 * iu * u * _c.y + u * u * this.to.y,
          iu * iu * this.from.z + 2 * iu * u * _c.z + u * u * this.to.z,
        );
        if (u >= 1) this.land();
        break;
      }
      case 'pulling': {
        const pt = this.debrisPoint(_a);
        if (!pt) {
          // El resto ya no está: el cabo vuelve flojo, sin aviso (se ve).
          this.startRetract(true);
          this.env.toolUsed('gancho', 'fail');
          break;
        }
        const haul = this.haul;
        if (haul) {
          haul.update(dt);
          this.visU += (haul.u - this.visU) * Math.min(1, dt * 10);
          this.pullU = easeInOutSine(clamp01(this.visU));
          // El cabo se tensa a pulsos: crujido flojito para marcar el ritmo.
          const taut = haul.taut;
          if (taut > 0.6 && this.lastTaut <= 0.6) this.env.sfx('tirar_cabo', this.env.ctx.sim.state.player.pos);
          this.lastTaut = taut;
        } else {
          this.pullU = easeInOutSine(clamp01(this.t / PULL_TIME));
          this.tugTimer -= dt;
          if (this.tugTimer <= 0) {
            this.tugTimer = 0.42;
            this.env.sfx('tirar_cabo', this.env.ctx.sim.state.player.pos);
          }
        }
        this.splashTimer -= dt;
        if (this.splashTimer <= 0) {
          this.splashTimer = 0.18;
          _b.copy(pt).lerp(this.hull, this.pullU);
          _b.y = this.env.waterHeight(_b.x, _b.z) + 0.05;
          fx.particles.burst(_b, { count: 5, color: '#e8f4f2', color2: '#9ed8e6', speed: 1.2, up: 1.6, life: 0.5, size: 0.07, gravity: 7, floor: _b.y - 0.1 });
        }
        if (haul ? haul.finished && this.visU > 0.97 : this.t >= PULL_TIME) this.collect();
        break;
      }
      case 'taut': {
        // El garfio, corto, en el agua; el cabo se tensa y da un tironcito hacia ti (no llega).
        const p = this.env.ctx.sim.state.player.pos;
        const w = this.shortAt;
        let back = 0;
        if (this.t >= TUG_AT) {
          if (!this.tugged) {
            this.tugged = true;
            this.env.sfx('tirar_cabo', p);
            this.env.vm.kick(0.6);
            _a.set(w.x, this.env.waterHeight(w.x, w.z) + 0.02, w.z);
            fx.particles.burst(_a, { count: 7, color: '#e8f4f2', color2: '#9ed8e6', speed: 1.1, up: 1.8, life: 0.45, size: 0.06, gravity: 8, floor: _a.y - 0.12 });
            fx.ripples.spawn(_a, 0.8, 0.6);
          }
          // Arrastrado medio metro hacia la borda, con un saltito, y se queda ahí tenso.
          const k = clamp01((this.t - TUG_AT) / 0.16);
          back = 0.55 * easeOutCubic(k);
        }
        const dx = p.x - w.x;
        const dz = p.z - w.z;
        const l = Math.hypot(dx, dz) || 1;
        const x = w.x + (dx / l) * back;
        const z = w.z + (dz / l) * back;
        const lift = back > 0 ? Math.sin(clamp01((this.t - TUG_AT) / 0.16) * Math.PI) * 0.22 : 0;
        this.grap.set(x, this.env.waterHeight(x, z) + 0.04 + lift, z);
        if (!finiteVec(this.grap)) {
          this.finish();
          break;
        }
        if (this.t >= TAUT_TIME) this.startRetract(true);
        break;
      }
      case 'retract': {
        const u = clamp01(this.t / (this.targetId === null && this.release ? MISS_DRAG_TIME : RETRACT_TIME));
        if (this.release) this.pullU = Math.max(0, this.pullU - dt / 0.4);
        this.env.handWorld('garfio', _a);
        if (!finiteVec(_a)) {
          this.finish();
          break;
        }
        const e = easeOutCubic(u);
        this.grap.lerpVectors(this.retractFrom, _a, e);
        // Sale del agua con un pequeño arco.
        this.grap.y += Math.sin(u * Math.PI) * 0.6;
        if (u >= 1) this.finish();
        break;
      }
      default:
        break;
    }
  }

  private land(): void {
    const fx = this.env.fx;
    const w = this.to;
    if (this.dryAt) {
      // Da en la madera: «toc», serrín, respingo de la mano y vuelve (sin agua ni aviso).
      this.grap.copy(w);
      fx.particles.burst(w, { count: 6, color: '#c9a36b', color2: '#e8d2a8', speed: 0.9, up: 1.5, life: 0.35, size: 0.04, gravity: 9, floor: w.y - 0.02 });
      this.env.sfx('soltar', this.dryAt);
      this.env.vm.kick(0.5);
      this.env.toolUsed('gancho', 'fail');
      this.startRetract(true);
      return;
    }
    _a.set(w.x, this.env.waterHeight(w.x, w.z) + 0.02, w.z);
    fx.particles.burst(_a, { count: 18, color: '#e8f4f2', color2: '#9ed8e6', speed: 1.8, up: 3.6, life: 0.7, size: 0.08, gravity: 9, floor: _a.y - 0.2 });
    fx.ripples.spawn(_a, 1.6, 1.1);
    this.env.sfx('chapoteo', { x: w.x, y: _a.y, z: w.z });
    if (this.short) {
      // Corto: el cabo no da más de sí. Se tensa (tironcito) y se recoge; el aro marca hasta dónde llega.
      this.phase = 'taut';
      this.t = 0;
      this.tugged = false;
      this.reachT = 0;
      this.grap.copy(_a);
      this.env.vm.play('pull');
      this.env.toolUsed('gancho', 'fail');
      return;
    }
    if (this.targetId !== null && this.aimed) {
      // ¿Ha caído junto al resto? Si no, al agua (sin castigo: se recoge y se vuelve a lanzar).
      const d = this.env.ctx.sim.state.debris.find((x) => x.id === this.targetId);
      const miss = !d || Math.hypot(d.pos.x - w.x, d.pos.z - w.z) > this.catchR;
      if (miss) {
        this.targetId = null;
        this.env.toast(HOOK_MISS_TEXT, 'info');
        this.env.toolUsed('gancho', 'fail');
      } else this.grap.set(d.pos.x, this.env.waterHeight(d.pos.x, d.pos.z) + 0.15, d.pos.z);
    }
    if (this.targetId !== null) {
      this.haul = HEAVY_DEBRIS.has(this.kind) ? new HaulRhythm(HEAVY_PULL_TIME) : null;
      this.visU = 0;
      this.lastTaut = 0;
      this.phase = 'pulling';
      this.t = 0;
      this.tugTimer = 0;
      this.splashTimer = 0;
      this.computeHullPoint();
      this.env.vm.play('pull');
      this.env.toolUsed('gancho', 'hit');
    } else {
      this.startRetract(true);
    }
  }

  private collect(): void {
    const id = this.targetId;
    if (id === null) return;
    const sim = this.env.ctx.sim;
    const res = sim.collectDebris(id);
    if (res.ok) {
      // Solo objetos: ya lo cuentan los «+N» de lo recogido (sin aviso repetido). Con náufragos,
      // un resto vacío o la mochila llena (caja a tus pies), el aviso sí dice algo nuevo.
      if (!quietPickup(res.msg)) this.env.toast(res.msg ?? 'Recuperas el resto', 'good');
      this.env.toolUsed('gancho', 'success');
      this.env.sfx('recoger', sim.state.player.pos);
      this.pullU = 0;
      this.targetId = null;
      this.startRetract(false);
      this.retractFrom.copy(this.hull);
      this.retractFrom.y += 1.2;
    } else {
      // No se pudo subir (caso raro: dormido, sin gancho…): el resto se suelta y vuelve a su sitio
      // mientras el cabo se recoge; se ve, sin aviso de texto.
      this.env.toolUsed('gancho', 'fail');
      this.startRetract(true);
    }
  }

  /** Justo antes de dibujar: arrastre visual del resto y cuerda con las transformaciones finales. */
  late(dtRender: number): void {
    if (!this.busy) return;
    const fx = this.env.fx;
    // Resto enganchado: desplazarlo hacia el casco. Se calcula siempre desde la posición de
    // simulación, así da igual cuántas veces se dibuje la escena (o que el juego esté en pausa).
    if ((this.phase === 'pulling' || (this.phase === 'retract' && this.release)) && this.targetId !== null && this.pullU > 0) {
      const g = this.findGroup();
      const d = this.env.ctx.sim.state.debris.find((x) => x.id === this.targetId);
      if (g && d) {
        // Recién colocado por DebrisView en su sitio: se toma su altura sobre el agua (oleaje, cabeceo).
        if (Math.abs(g.position.x - d.pos.x) < 1e-6 && Math.abs(g.position.z - d.pos.z) < 1e-6) this.floatY = g.position.y - this.env.waterHeight(d.pos.x, d.pos.z);
        _b.set(d.pos.x, 0, d.pos.z).lerp(_a.set(this.hull.x, 0, this.hull.z), this.pullU);
        // Lo van izando un poco al final.
        _b.y = this.env.waterHeight(_b.x, _b.z) + this.floatY + this.pullU * this.pullU * 0.5;
        g.position.copy(_b);
        g.updateMatrixWorld(true);
        g.getWorldPosition(this.grap);
        this.grap.y += 0.35;
      }
    }
    // Aro tenue del alcance máximo donde cayó el garfio corto: se apaga a lo largo del tirón y la recogida.
    if (this.reachT >= 0) {
      this.reachT += Number.isFinite(dtRender) ? Math.max(0, dtRender) : 0;
      const w = this.shortAt;
      const wy = this.env.waterHeight(w.x, w.z);
      const k = 1 - clamp01(this.reachT / (TAUT_TIME + MISS_DRAG_TIME));
      fx.setReach(k > 0 && Number.isFinite(wy) ? { x: w.x, y: wy, z: w.z } : null, REACH_RING_R, k);
    }
    if (this.phase === 'windup') return;
    this.env.handWorld('mano', _c);
    if (!finiteVec(this.grap) || !finiteVec(_c)) {
      // Nunca se dibuja un garfio o una cuerda con coordenadas no finitas.
      fx.grapnel.visible = false;
      fx.hookRope.visible = false;
      return;
    }
    fx.grapnel.visible = true;
    fx.hookRope.visible = true;
    fx.grapnel.position.copy(this.grap);
    // El garfio mira en la dirección del vuelo / del cabo.
    fx.grapnel.lookAt(_c);
    fx.grapnel.rotateX(Math.PI / 2);
    let sag = 0.25;
    let wobble = 0;
    if (this.phase === 'flying') sag = 0.15 + 0.5 * clamp01(this.t / this.flightDur);
    else if (this.phase === 'pulling') {
      // Resto pesado: el cabo se afloja y se tensa a pulsos (el momento del tirón).
      const taut = this.haul ? this.haul.taut : 1;
      sag = 0.08 + (1 - taut) * 0.3;
      wobble = 0.04 + taut * 0.05;
    } else if (this.phase === 'taut') {
      // Se tensa del todo: el cabo queda recto, con un temblor al dar el tirón.
      const u = clamp01(this.t / TUG_AT);
      sag = 0.28 * (1 - u) + 0.01;
      wobble = this.tugged ? 0.05 * (1 - clamp01((this.t - TUG_AT) / 0.25)) : 0;
    } else if (this.phase === 'retract') sag = 0.35 * (1 - clamp01(this.t / RETRACT_TIME));
    fx.hookRope.set(_c, this.grap, sag, wobble, dtRender);
  }

  private findGroup(): THREE.Object3D | null {
    const id = this.targetId;
    if (id === null) return null;
    if (this.group && this.group.parent && (this.group.userData as { debrisId?: number }).debrisId === id) return this.group;
    this.group = null;
    for (const c of this.env.ctx.renderer.worldRoot.children) {
      if ((c.userData as { debrisId?: number }).debrisId === id) {
        this.group = c;
        break;
      }
    }
    return this.group;
  }
}

/** Duración del vuelo del garfio hasta `dist` m. */
export function hookFlight(dist: number): number {
  return 0.32 + (Number.isFinite(dist) ? Math.max(0, dist) : 10) / 26;
}

/** Alcance máximo para mostrar un resto como objetivo (los más lejanos salen como "demasiado lejos"). */
export const HOOK_SCAN_RANGE = HOOK_RANGE + 14;

/**
 * Punto de caída del garfio corto: a `range` m de `from` (pies del jugador) en la recta hacia el resto
 * `to`, en planta, y nunca dentro del casco (con el aro del alcance entero fuera). Null si no hay
 * dirección (datos no finitos o el resto encima) o si para salir del casco habría que pasar del cabo.
 */
export function shortLanding(b: HullPlan, from: { x: number; z: number }, to: { x: number; z: number }, range: number = HOOK_RANGE): { x: number; z: number } | null {
  if (![from.x, from.z, to.x, to.z, range].every(Number.isFinite) || range <= 0) return null;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const d = Math.hypot(dx, dz);
  if (!(d > 1e-6)) return null;
  const k = Math.min(1, range / d);
  const q = outOfHull(b, { x: from.x + dx * k, z: from.z + dz * k }, to, MARKER_HULL_GAP + REACH_RING_R);
  if (![q.x, q.z].every(Number.isFinite)) return null;
  if (Math.hypot(q.x - from.x, q.z - from.z) > range + 0.5) return null;
  return q;
}

/** Aviso del garfio que cae al agua sin enganchar (corto: se recoge y se vuelve a lanzar). */
export const HOOK_MISS_TEXT = '¡Casi!';

/** Margen extra de captura (m) mientras siga abierto el paso «gancho» del tutorial. */
export const HOOK_LESSON_BONUS = 1.5;

/** ¿Sigue abierto el paso «gancho» del tutorial? (el primer rescate perdona más). */
export function hookLessonPending(sim: { state: { tutorial?: { done?: readonly string[]; dismissed?: boolean } } }): boolean {
  const t = sim?.state?.tutorial;
  return !!t && !t.dismissed && !(Array.isArray(t.done) && t.done.includes('gancho'));
}

/** Radio de captura del garfio (m): el de la diana (≥ 0,5) y, en el tutorial del gancho, `HOOK_LESSON_BONUS` más. */
export function hookCatchRadius(radius: number, lesson: boolean): number {
  const r = Math.max(0.5, Number.isFinite(radius) ? radius : 0.5);
  return lesson ? r + HOOK_LESSON_BONUS : r;
}

/**
 * Dónde estará un resto dentro de `secs` s reales: su posición más su deriva relativa al barco
 * (`vel`, en m por minuto de juego; `scale` = minutos de juego por segundo real). Datos no finitos:
 * sin deriva.
 */
export function driftAhead(
  d: { pos: { x: number; z: number }; vel?: { x: number; z: number } },
  secs: number,
  scale: number = TIME_SCALE,
): { x: number; z: number } {
  const s = Number.isFinite(secs) ? Math.max(0, secs) : 0;
  const k = Number.isFinite(scale) ? scale : TIME_SCALE;
  const vx = Number.isFinite(d.vel?.x) ? d.vel!.x : 0;
  const vz = Number.isFinite(d.vel?.z) ? d.vel!.z : 0;
  return { x: d.pos.x + vx * k * s, z: d.pos.z + vz * k * s };
}

/** Tiempo (s) desde el clic hasta que el garfio cae a `dist` m: impulso más vuelo. */
export function hookTimeToLand(dist: number): number {
  return WINDUP + hookFlight(dist);
}

/** ¿El aviso de un resto recogido solo enumera objetos? (lo cuentan ya los «+N» del HUD). */
export function quietPickup(msg: string | undefined): boolean {
  return !!msg && /^Recuperas \d/.test(msg) && !/caja a tus pies/.test(msg);
}
