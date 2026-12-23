/**
 * [AGENTE camara] MOMENTO DE RECOMPENSA («¡lo tengo!»).
 *
 * Al conseguir algo importante —una especie de pez nueva o un récord, la primera herramienta de un
 * tipo, un tesoro nuevo o un rango— la cámara enseña a TU gatito de frente levantando el objeto
 * durante `REWARD_TIME` s (también en primera persona: sale a tercera y vuelve), con fanfarria corta
 * y el carril de avisos quieto. Lo que se consigue con un panel abierto espera a que se cierre.
 *
 * - `RewardDirector` (puro, reloj inyectado): cola corta, sin repetir, con enfriamiento entre
 *   momentos y caducidad (lo que espera demasiado ya no se celebra). Nunca en bucle.
 * - `RewardWatch`: escucha el bus y el estado (Pecera) y empuja momentos al director.
 * - `trophyModel`: el objeto que el gatito sostiene sobre la cabezota (pez de su color o el modelo
 *   del objeto en mano).
 *
 * Con `cameraMotion` = 0 no hay giro de cámara: solo la fanfarria y el gesto.
 */
import * as THREE from 'three';
import { ITEMS } from '../../data/items';
import { FISH } from '../../data/fish';
import { onCollectionEvent } from '../../sim/collection';
import { onProgressEvent } from '../../sim/progress';
import { countItem } from '../../sim/inventory';
import type { GameState } from '../../sim/types';
import { GeoBuilder } from '../../render/ship/geo';
import { buildFish, buildItemModel, FISH_RAW } from './models';

/** Duración del momento (s): entra la cámara, se ve al gatito con el objeto en alto y vuelve. */
export const REWARD_TIME = 1.9;
/** Deslizamiento de la cámara de ida y de vuelta dentro del momento (s). */
export const REWARD_SWOOP = 0.32;
/** Separación mínima entre dos momentos (s): nunca en bucle. */
export const REWARD_COOLDOWN = 8;
/** Lo que espera más que esto (s) a que se cierre un panel ya no se celebra. */
export const REWARD_MAX_WAIT = 12;
/** Como mucho tantos momentos en cola (los demás se descartan). */
export const REWARD_QUEUE = 2;
/** Espera tras el suceso antes de empezar (s): el pez llega a la zarpa, la tarjeta sale… */
export const REWARD_DELAY: Record<RewardKind, number> = { pez: 0.7, objeto: 0.3, tesoro: 0.5, rango: 0.6, logro: 0.8 };

/** 'logro' es el de menos peso: solo si no hay otro momento cerca (ver `RewardDirector.pushQuiet`). */
export type RewardKind = 'pez' | 'objeto' | 'tesoro' | 'rango' | 'logro';

export interface RewardMoment {
  kind: RewardKind;
  /** Objeto que se levanta (id de ITEMS) o especie de pez (id de FISH); null = solo el gesto. */
  item: string | null;
  /** Clave para no repetir el mismo momento seguido. */
  key: string;
}

interface Pending {
  m: RewardMoment;
  /** Segundos esperando. */
  wait: number;
}

/** Cola y reloj de los momentos (sin three.js ni DOM). */
export class RewardDirector {
  enabled = true;
  private queue: Pending[] = [];
  private cur: { m: RewardMoment; t: number } | null = null;
  private cool = 0;
  /** Momentos celebrados (pruebas y depuración). */
  played = 0;

  /** Añade un momento (se descarta si está desactivado, repetido o la cola está llena). */
  push(m: RewardMoment): boolean {
    if (!this.enabled) return false;
    if (this.cur?.m.key === m.key || this.queue.some((p) => p.m.key === m.key)) return false;
    // Un logro que llega a la vez que su pez u objeto no se celebra dos veces: manda lo concreto.
    if (m.kind !== 'logro') this.queue = this.queue.filter((p) => p.m.kind !== 'logro');
    // El rango manda: se cuela delante; lo demás, a la cola.
    if (m.kind === 'rango') this.queue.unshift({ m, wait: 0 });
    else this.queue.push({ m, wait: 0 });
    while (this.queue.length > REWARD_QUEUE) this.queue.pop();
    return true;
  }

  /** Añade un momento solo si no hay otro en curso, en cola ni reciente (logros). */
  pushQuiet(m: RewardMoment): boolean {
    if (this.cur || this.queue.length || this.cool > 0) return false;
    return this.push(m);
  }

  get active(): boolean {
    return this.cur !== null;
  }

  get current(): RewardMoment | null {
    return this.cur?.m ?? null;
  }

  /** Segundos desde que empezó el momento actual (0 si no hay). */
  get time(): number {
    return this.cur?.t ?? 0;
  }

  get pending(): number {
    return this.queue.length;
  }

  /**
   * Avanza `dt` s. `free` = se puede empezar ahora (jugando, sin panel, menú, transición ni
   * sueño); `keep` = el que está en curso puede seguir (por defecto, lo mismo: un parpadeo de
   * cámara no lo corta, un panel sí). Devuelve 'start' el frame en que empieza y 'end' en el que acaba.
   */
  update(dt: number, free: boolean, keep = free): 'start' | 'end' | null {
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
    this.cool = Math.max(0, this.cool - step);
    if (this.cur) {
      this.cur.t += step;
      if (this.cur.t >= REWARD_TIME || !keep) {
        this.cur = null;
        this.cool = REWARD_COOLDOWN;
        return 'end';
      }
      return null;
    }
    for (const p of this.queue) p.wait += step;
    this.queue = this.queue.filter((p) => p.wait <= REWARD_MAX_WAIT);
    const next = this.queue[0];
    if (!next || !free || this.cool > 0 || next.wait < REWARD_DELAY[next.m.kind]) return null;
    this.queue.shift();
    this.cur = { m: next.m, t: 0 };
    this.played++;
    return 'start';
  }

  /** Termina ya el momento en curso (tecla o clic): devuelve true si había uno. */
  skip(): boolean {
    if (!this.cur || this.cur.t < 0.35) return false;
    this.cur.t = REWARD_TIME;
    return true;
  }

  /** Lo acaba ya, sin espera (no hay sitio para la cámara y en primera persona no se vería). */
  cut(): void {
    if (this.cur) this.cur.t = REWARD_TIME;
  }

  reset(): void {
    this.queue = [];
    this.cur = null;
    this.cool = 0;
  }
}

/** Objetos cuya primera unidad merece un momento: herramientas, ropa de abrigo y planos. */
export function rewardWorthy(id: string): boolean {
  const def = ITEMS[id];
  if (!def) return false;
  return def.category === 'herramienta' || def.category === 'ropa' || !!def.tool;
}

/** Huella de la Pecera: especies pescadas y récords (para notar una especie nueva o un récord). */
export function fishSnapshot(st: GameState): Map<string, { n: number; best: number }> {
  const out = new Map<string, { n: number; best: number }>();
  const fish = st.collection?.fish;
  if (fish) for (const [id, r] of Object.entries(fish)) if (r && r.n > 0) out.set(id, { n: r.n, best: r.best });
  return out;
}

/**
 * Compara dos huellas: la especie nueva, o la que bate su récord (no en la primera captura), que
 * merece el momento. null si no hay nada que celebrar.
 */
export function fishNews(before: Map<string, { n: number; best: number }>, after: Map<string, { n: number; best: number }>): { id: string; isNew: boolean } | null {
  let rec: string | null = null;
  for (const [id, r] of after) {
    const b = before.get(id);
    if (!b) return { id, isNew: true };
    // Récord que se nota (un 12 % más grande): no cada pez un poco mayor.
    if (r.best > b.best * 1.12 + 0.5 && b.n > 0) rec = id;
  }
  return rec ? { id: rec, isNew: false } : null;
}

type LooseBus = { on(type: string, fn: (p: unknown) => void): () => void };

/** Contexto mínimo que necesita la escucha (GameContext lo cumple). */
export interface RewardWatchCtx {
  readonly sim: { state: GameState };
  readonly bus?: unknown;
}

/**
 * Escucha lo que merece un momento y lo empuja al director: herramienta nueva (`itemGained` de la
 * simulación: los comandos de depuración no lo emiten), tesoro nuevo, rango, y la Pecera (especie
 * nueva o récord, comparando el estado cada frame: no depende de la caña).
 */
export class RewardWatch {
  private fish: Map<string, { n: number; best: number }> | null = null;
  private seen = new Set<string>();
  /** Hay que apuntar lo que el jugador ya tenía (al empezar o cargar una partida). */
  private needSeed = true;
  private offs: (() => void)[] = [];

  /**
   * Las herramientas que el jugador ya tiene (mochila, almacenes, bandejas y cajas) no se celebran:
   * sacar del almacén el gancho de siempre no es un logro. Lo fabricado después, sí.
   */
  private seed(): void {
    this.needSeed = false;
    const st = this.ctx.sim.state as Partial<GameState>;
    const add = (inv: { slots?: readonly ({ id: string } | null)[] } | null | undefined): void => {
      for (const s of inv?.slots ?? []) if (s && rewardWorthy(s.id)) this.seen.add(s.id);
    };
    add(st.player?.inventory);
    for (const m of st.ship?.modules ?? []) add(m.inventory);
    for (const c of st.crates ?? []) add(c.inventory);
  }

  constructor(
    private readonly ctx: RewardWatchCtx,
    private readonly director: RewardDirector,
  ) {
    const bus = ctx.bus as LooseBus | undefined;
    if (!bus || typeof bus.on !== 'function') return;
    this.offs.push(
      bus.on('itemGained', (p) => {
        const e = p as { id?: string; qty?: number } | null;
        if (this.needSeed) this.seed();
        if (!e?.id || !rewardWorthy(e.id) || this.seen.has(e.id)) return;
        // Solo la primera de su tipo (antes no había ninguna en la mochila).
        const have = countItem(this.ctx.sim.state.player.inventory, e.id);
        if (have > Math.max(1, e.qty ?? 1)) return;
        this.seen.add(e.id);
        this.director.push({ kind: 'objeto', item: e.id, key: `objeto:${e.id}` });
      }),
    );
    this.offs.push(
      bus.on('simReplaced', () => {
        this.fish = null;
        this.seen.clear();
        this.needSeed = true;
        this.director.reset();
      }),
    );
    try {
      this.offs.push(
        onCollectionEvent(bus, (e) => {
          if (e.kind === 'tesoro' && e.isNew) this.director.push({ kind: 'tesoro', item: null, key: `tesoro:${e.id}` });
        }),
      );
      this.offs.push(
        onProgressEvent(bus, (e) => {
          // El rango levanta su primer regalo. Los logros no mueven la cámara: al principio llegan
          // muchos seguidos (primer resto, primer guiso, primer trago…) y ya tienen su tarjeta.
          if (e.kind === 'rango') this.director.push({ kind: 'rango', item: e.reward?.[0]?.id ?? null, key: `rango:${e.rank}` });
        }),
      );
    } catch {
      /* bus sin suscripciones sueltas */
    }
  }

  /** Compara la Pecera con la del frame anterior. */
  update(): void {
    if (this.needSeed) this.seed();
    const st = this.ctx.sim.state;
    const now = fishSnapshot(st);
    if (this.fish) {
      const news = fishNews(this.fish, now);
      if (news) this.director.push({ kind: 'pez', item: news.id, key: `pez:${news.id}:${now.get(news.id)?.n ?? 0}` });
    }
    this.fish = now;
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs = [];
  }
}

let trophyMat: THREE.MeshLambertMaterial | null = null;
let trophyLine: THREE.LineBasicMaterial | null = null;

/**
 * Lo que el gatito levanta: un pez con los colores de su especie, el modelo del objeto (el mismo de
 * la primera persona) o, sin objeto, null (solo el gesto). Tamaño ~0,45 m, centrado en su origen.
 */
export function trophyModel(m: RewardMoment): THREE.Object3D | null {
  if (!m.item) return null;
  trophyMat ??= new THREE.MeshLambertMaterial({ vertexColors: true });
  trophyLine ??= new THREE.LineBasicMaterial({ color: '#d9c7a0' });
  const g = new THREE.Group();
  g.name = 'trofeo';
  if (m.kind === 'pez') {
    // El pez del modelo de Blender (crudo), teñido con el color de su especie y un brillo suave.
    const sp = FISH[m.item];
    const b = new GeoBuilder();
    buildFish(b, FISH_RAW.color, FISH_RAW.belly, 2.3);
    const mat = trophyMat.clone();
    const tint = new THREE.Color(sp?.look.body ?? '#ffffff').lerp(new THREE.Color('#ffffff'), 0.35);
    mat.color.copy(tint);
    mat.emissive.set(sp?.look.accent ?? sp?.look.body ?? '#ffe070').multiplyScalar(0.18);
    const mesh = new THREE.Mesh(b.build(), mat);
    mesh.name = 'trofeo-pez';
    g.add(mesh);
    g.userData['spin'] = false;
  } else {
    try {
      const model = buildItemModel(m.item as never, trophyMat, trophyLine);
      model.group.scale.setScalar(1.15);
      g.add(model.group);
    } catch {
      return null;
    }
  }
  // Centrado: el objeto gira sobre sí mismo encima de la cabezota.
  const box = new THREE.Box3().setFromObject(g);
  if (Number.isFinite(box.min.x) && Number.isFinite(box.max.x)) {
    const c = box.getCenter(new THREE.Vector3());
    for (const ch of g.children) ch.position.sub(c);
  }
  return g;
}
