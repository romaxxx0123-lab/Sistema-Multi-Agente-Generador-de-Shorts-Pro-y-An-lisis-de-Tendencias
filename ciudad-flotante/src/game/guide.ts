/**
 * [AGENTE tutorial] GUÍA EN EL MUNDO.
 *
 * Sobre el objetivo del paso del tutorial que se ve en la tarjeta (`ui.guideStep`) flota una flecha
 * que bota y, en el suelo, un aro que late. La flecha se dibuja por encima de paredes y techos (es un
 * marcador de juego, no un objeto del barco), así que se ve en tercera persona y en primera. Si el
 * objetivo no está en pantalla, una flecha redonda en el borde señala hacia él con la distancia.
 *
 * Los objetivos salen del estado de la simulación (solo se lee): el resto flotante más cercano de tu
 * costado (gancho; si el más cercano está al otro lado, la borda de ese costado), las estanterías del almacén, el banco, la borda (pescar), el fogón, el depósito de agua,
 * la cama, el timón, lo dañado, el huerto y Marina en la bienvenida. Los pasos que se hacen con la
 * barra rápida (gancho, caña, comida con F) hacen latir su ranura (`guideSlot` del HUD).
 *
 * Ayudas de primera vez (dos veces como mucho cada una, recordadas en localStorage): apuntar el
 * gancho, la picada del pez, la pelea con la caña y el modo construcción. Un dibujo y la tecla.
 */
import * as THREE from 'three';
import { moduleDef } from '../data/modules';
import { CELL, HOOK_RANGE, LEVEL_H } from '../sim/constants';
import { hullBounds } from '../sim/debris';
import { cellMin, getCell, localToShip } from '../sim/ship';
import { welcomeGiver } from '../sim/tutorial';
import type { ModuleInstance } from '../sim/types';
import { glyph } from '../ui/icons';
import type { GameContext } from './context';
import { hookLineClear } from './tools/hullView';
import '../ui/guide.css';

type Frame = 'ship' | 'world';
export interface GuideTarget {
  frame: Frame;
  x: number;
  /** Altura del suelo del objetivo. */
  y: number;
  z: number;
  /** Altura extra de la flecha sobre el suelo (m). */
  lift: number;
}

/** Mueble (`interact` de los props del módulo) que busca cada paso. */
const STEP_PROP: Record<string, string> = {
  almacen: 'almacen',
  fabricar: 'banco',
  cocinar: 'cocina',
  beber: 'deposito',
  dormir: 'dormir',
  timon: 'timon',
  plantar: 'huerto',
};

/** Más cerca que esto (m) del objetivo, la flecha del borde sobra (ya estás ahí). */
export const EDGE_HIDE_NEAR = 2.5;
/**
 * Más cerca que esto (m) de la CÁMARA, la flecha 3D se oculta: en un interior bajo (la cocina) quedaba
 * pegada al objetivo de la cámara como una gran forma amarilla en una esquina. Hasta
 * `ARROW_CAM_SHRINK` se va encogiendo.
 */
export const ARROW_CAM_HIDE = 1.5;
const ARROW_CAM_SHRINK = 3;

/** Escala de la flecha 3D según su distancia a la cámara (0 = oculta). */
export function arrowCamScale(d: number): number {
  if (!(d >= ARROW_CAM_HIDE)) return 0;
  if (d >= ARROW_CAM_SHRINK) return 1;
  return 0.35 + (0.65 * (d - ARROW_CAM_HIDE)) / (ARROW_CAM_SHRINK - ARROW_CAM_HIDE);
}
/** A menos de esto (m) del objetivo, la flecha que asoma por el borde de arriba se oculta. */
export const ARROW_TOP_CUT_NEAR = 3.5;
/**
 * ¿La flecha 3D asoma cortada por el borde de arriba con el jugador al pie del objetivo? En la cocina
 * (techo bajo, cámara cerca) era una forma amarilla en una esquina, a más de `ARROW_CAM_HIDE` de la
 * cámara. Ahí sobra: queda el aro del suelo y el aviso del mueble.
 */
export function arrowTopCut(distToPlayer: number, ndcY: number, behind: boolean): boolean {
  return !behind && distToPlayer < ARROW_TOP_CUT_NEAR && ndcY > 0.75;
}
/** Altura del aro del suelo sobre la cubierta o el agua (m): por encima de las tablas, siempre visible. */
const RING_LIFT = 0.14;

/** Veces que se enseña cada ayuda de primera vez. */
const HELP_TIMES = 2;
const HELP_KEY = 'cf-ayudas';

/**
 * Objetivo del paso en el mundo (o null si el paso no tiene sitio: moverse, comer, construir…).
 * Solo lee el estado; `px/pz` es la posición del jugador en el barco.
 */
export function guideTarget(ctx: Pick<GameContext, 'sim'>, step: string | null, fwd: { x: number; z: number } | null = null): GuideTarget | null {
  if (!step) return null;
  const st = ctx.sim.state;
  const p = st.player.pos;
  const width = st.ship.width;
  if (step === 'bienvenida') {
    // Quien da la bienvenida (Marina o, si no está, el primero a bordo): no un id a fuego.
    const n = welcomeGiver(ctx.sim);
    return n ? { frame: 'ship', x: n.pos.x, y: n.pos.y, z: n.pos.z, lift: 2.3 } : null;
  }
  if (step === 'gancho') {
    // El resto más cercano que se puede apuntar desde aquí (tu costado, por delante de la proa o por
    // detrás de la popa: `hookLineClear`) y el más cercano de todos.
    const hb = hullBounds(ctx.sim);
    let best: { x: number; z: number } | null = null;
    let bd = Infinity;
    let near: { x: number; z: number } | null = null;
    let nd = Infinity;
    for (const d of st.debris) {
      const dd = Math.hypot(d.pos.x - p.x, d.pos.z - p.z);
      if (dd < nd) {
        nd = dd;
        near = d.pos;
      }
      if (dd < bd && hookLineClear(hb, p, d.pos)) {
        bd = dd;
        best = d.pos;
      }
    }
    // A tiro desde tu costado (o el más cercano, si es de tu costado): la flecha sobre él.
    if (best && (bd <= HOOK_RANGE || best === near)) return { frame: 'world', x: best.x, y: 0, z: best.z, lift: 1.7 };
    // El más cercano está al otro lado: a la borda de ESE costado, a su altura (la flecha sobre el
    // agua se vería a través del barco y el cabo lo cruzaría).
    if (near) {
      const a = cellMin(0, 0, width);
      const b = cellMin(st.ship.length, width, width);
      return railSpot(ctx, near.z > (a.z + b.z) / 2, near.x, false);
    }
    // Sin restos a la vista: a la borda, que es por donde llegan.
  }
  if (step === 'pescar' || step === 'gancho') {
    // La borda de la cubierta principal, un poco por delante de donde mira la cámara (`fwd`, en
    // el marco del barco): a un lado del jugador quedaría siempre fuera de la pantalla.
    const a = cellMin(0, 0, width);
    const b = cellMin(st.ship.length, width, width);
    const ahead = fwd ? p.x + fwd.x * 5 : p.x;
    const side = fwd && Math.abs(fwd.z) > 0.3 ? fwd.z > 0 : p.z >= (a.z + b.z) / 2;
    return railSpot(ctx, side, ahead, true);
  }
  if (step === 'reparar') {
    const m = nearestModule(ctx, (m) => m.status === 'broken' || (m.status === 'active' && (m.condition < 50 || !!m.leak)));
    return m ? { frame: 'ship', ...m.pos, lift: 2.4 } : null;
  }
  // «Bebe agua» con agua potable encima (barra o mochila): se bebe ahí mismo, sin flecha al depósito.
  if (step === 'beber' && st.player.inventory.slots.some((s) => s?.id === 'agua_potable')) return null;
  const kind = STEP_PROP[step];
  if (!kind) return null;
  let best: GuideTarget | null = null;
  let bd = Infinity;
  for (const m of st.ship.modules) {
    if (m.status !== 'active') continue;
    const def = moduleDef(m.type);
    for (const pr of def.props ?? []) {
      if ((pr as { interact?: string }).interact !== kind) continue;
      const q = localToShip(m, pr.u, pr.v, width);
      const y = m.level * LEVEL_H;
      const dd = Math.hypot(q.x - p.x, q.z - p.z) + Math.abs(y - p.y) * 2;
      if (dd < bd) {
        bd = dd;
        best = { frame: 'ship', x: q.x, y, z: q.z, lift: 2.1 };
      }
    }
  }
  return best;
}

/**
 * Un sitio de la borda de la cubierta principal desde el que se pesca o se lanza el gancho: la casilla
 * de cubierta ABIERTA del costado `high` (z alta) más cercana a `aheadX`. Las casillas de borda que
 * ocupa un camarote, la cocina o una obra no valen: el aro quedaba dentro de una habitación. Sin
 * ninguna libre en ese costado, el otro si `otherSide`; sin ninguna, la borda tal cual.
 */
export function railSpot(ctx: Pick<GameContext, 'sim'>, high: boolean, aheadX: number, otherSide: boolean): GuideTarget {
  const st = ctx.sim.state;
  const width = st.ship.width;
  const len = st.ship.length;
  const a = cellMin(0, 0, width);
  const b = cellMin(len, width, width);
  const pick = (hi: boolean): number | null => {
    const lay = ctx.sim.layout;
    const zi = hi ? width - 1 : 0;
    let bx: number | null = null;
    let bd = Infinity;
    for (let xi = 0; xi < len; xi++) {
      if (getCell(lay, 1, xi, zi)?.kind !== 'deck') continue;
      const cx = cellMin(xi, zi, width).x + CELL / 2;
      const d = Math.abs(cx - aheadX);
      if (d < bd) {
        bd = d;
        bx = cx;
      }
    }
    // Dentro de la casilla, lo más cerca posible de donde se mira (sin pasar de su borde).
    return bx === null ? null : Math.max(bx - CELL * 0.35, Math.min(bx + CELL * 0.35, aheadX));
  };
  let hi = high;
  let x = pick(hi);
  if (x === null && otherSide) {
    hi = !hi;
    x = pick(hi);
  }
  if (x === null) x = Math.max(a.x + CELL * 0.75, Math.min(b.x - CELL * 0.75, aheadX));
  return { frame: 'ship', x, y: LEVEL_H, z: hi ? b.z - 0.35 : a.z + 0.35, lift: 1.9 };
}

function nearestModule(ctx: Pick<GameContext, 'sim'>, ok: (m: ModuleInstance) => boolean): { pos: { x: number; y: number; z: number } } | null {
  const st = ctx.sim.state;
  const p = st.player.pos;
  let best: { pos: { x: number; y: number; z: number } } | null = null;
  let bd = Infinity;
  for (const m of st.ship.modules) {
    if (!ok(m)) continue;
    const def = moduleDef(m.type);
    const o = cellMin(m.x, m.z, st.ship.width);
    const rotated = m.rot % 2 === 1;
    const w = (rotated ? def.size[1] : def.size[0]) * CELL;
    const d = (rotated ? def.size[0] : def.size[1]) * CELL;
    const pos = { x: o.x + w / 2, y: m.level * LEVEL_H, z: o.z + d / 2 };
    const dd = Math.hypot(pos.x - p.x, pos.z - p.z);
    if (dd < bd) {
      bd = dd;
      best = { pos };
    }
  }
  return best;
}

function outlined(geo: THREE.BufferGeometry, color: number, scale = 1.14): THREE.Group {
  const g = new THREE.Group();
  // Sin niebla ni tono de la escena: amarillo vivo también lejos (si no, a 10 m sale verde oliva).
  const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, fog: false, toneMapped: false }));
  const line = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x1d2a44, side: THREE.BackSide, depthTest: false, transparent: true, fog: false, toneMapped: false }));
  line.scale.setScalar(scale);
  fill.renderOrder = 1001;
  line.renderOrder = 1000;
  g.add(line, fill);
  return g;
}

export class WorldGuide {
  private readonly marker = new THREE.Group();
  private readonly arrow = new THREE.Group();
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly edge: HTMLDivElement;
  private readonly edgeArrow: HTMLDivElement;
  private readonly edgeDist: HTMLDivElement;
  private readonly tag: HTMLDivElement;
  private readonly help: HTMLDivElement;
  private helpKey = '';
  private helpSeen: Record<string, number> = {};
  private helpNow: string | null = null;
  private t = 0;
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();

  constructor(
    private readonly ctx: GameContext,
    container: HTMLElement,
  ) {
    const head = outlined(new THREE.ConeGeometry(0.34, 0.6, 20), 0xffd166);
    head.rotation.x = Math.PI;
    head.position.y = 0.3;
    const shaft = outlined(new THREE.CylinderGeometry(0.13, 0.13, 0.5, 14), 0xffd166, 1.3);
    shaft.position.y = 0.82;
    this.arrow.add(head, shaft);
    // Aro más grande y grueso, un palmo por encima de la cubierta (antes se hundía entre las tablas).
    this.ringMat = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.22, 48), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.renderOrder = 999;
    this.marker.add(this.arrow, this.ring);
    this.marker.visible = false;
    this.marker.name = 'guia-tutorial';
    // Marcador de juego, no un objeto: los rayos de apuntar (gancho, caña, E) lo atraviesan.
    this.marker.traverse((o) => {
      o.raycast = () => {};
    });

    this.edge = document.createElement('div');
    this.edge.className = 'guide-edge';
    this.edgeArrow = document.createElement('div');
    this.edgeArrow.className = 'ge-arrow';
    this.edgeArrow.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3 L21 13 H15.5 V21 H8.5 V13 H3 Z" fill="#1d2a44"/></svg>';
    this.edgeDist = document.createElement('div');
    this.edgeDist.className = 'ge-dist';
    this.edge.append(this.edgeArrow, this.edgeDist);
    this.tag = document.createElement('div');
    this.tag.className = 'guide-tag';
    this.help = document.createElement('div');
    this.help.className = 'guide-help';
    container.append(this.edge, this.tag, this.help);
    try {
      this.helpSeen = JSON.parse(localStorage.getItem(HELP_KEY) ?? '{}') as Record<string, number>;
    } catch {
      this.helpSeen = {};
    }
  }

  /** Paso que guía ahora (lo decide la tarjeta del HUD). */
  private step(): string | null {
    const ui = this.ctx.ui as unknown as { guideStep?: string | null };
    return ui.guideStep ?? null;
  }

  update(dt: number, camera: THREE.Camera, active: boolean): void {
    this.t += dt;
    const step = active ? this.step() : null;
    const r0 = this.ctx.renderer;
    // Hacia dónde mira la cámara, en el marco del barco (para elegir la borda de delante).
    camera.getWorldDirection(this.w);
    this.v.copy(this.w).add(camera.getWorldPosition(new THREE.Vector3()));
    r0.shipRoot.worldToLocal(this.v);
    const c0 = r0.shipRoot.worldToLocal(camera.getWorldPosition(new THREE.Vector3()));
    const fl = Math.hypot(this.v.x - c0.x, this.v.z - c0.z) || 1;
    const fwd = { x: (this.v.x - c0.x) / fl, z: (this.v.z - c0.z) / fl };
    // Con un panel o una charla abiertos (ya estás en el sitio, o la cámara enfoca al gatito), la
    // guía se aparta como la tarjeta: ni flecha, ni distancia, ni flecha al borde.
    const target = active && !this.ctx.ui.panelOpen && this.ctx.settings.tutorial !== false ? guideTarget(this.ctx, step, fwd) : null;
    // Las ayudas de primera vez son parte de la guía: «Guía: No» (o F1) también las calla.
    this.updateHelp(active && this.ctx.settings.tutorial !== false && !this.ctx.sim.state.tutorial.dismissed);
    if (!target) {
      this.marker.visible = false;
      this.edge.classList.remove('on');
      this.tag.classList.remove('on');
      return;
    }
    const r = this.ctx.renderer;
    const parent = target.frame === 'world' ? r.worldRoot : r.shipRoot;
    if (this.marker.parent !== parent) parent.add(this.marker);
    let y = target.y;
    if (target.frame === 'world') y = r.waterHeight(target.x, target.z);
    const bob = Math.abs(Math.sin(this.t * 3.2)) * 0.35;
    this.marker.position.set(target.x, y + RING_LIFT, target.z);
    // En primera persona la flecha crece con la distancia (lejos seguía siendo un punto); de cerca,
    // su tamaño normal. En tercera, la cámara ya la ve desde atrás y arriba: tamaño fijo.
    const pl0 = this.ctx.sim.state.player.pos;
    const near = target.frame === 'ship' ? Math.hypot(target.x - pl0.x, target.z - pl0.z) : this.worldDistToPlayer(target);
    const first = (this.ctx.player as { perspective?: string } | undefined)?.perspective === 'first';
    const grow = first ? Math.max(1, Math.min(2.6, near / 7)) : 1;
    this.arrow.scale.setScalar(grow);
    this.arrow.position.y = target.lift + bob * grow;
    this.arrow.rotation.y = this.t * 1.6;
    const pulse = (this.t * 0.9) % 1;
    this.ring.scale.setScalar(0.85 + pulse * 0.6);
    this.ringMat.opacity = 0.35 + 0.6 * (1 - pulse);
    this.marker.visible = true;
    this.marker.updateMatrixWorld(true);
    // Casi encima de la cámara (interiores bajos), la flecha se encoge y, a menos de `ARROW_CAM_HIDE`, se oculta.
    const camK = arrowCamScale(this.arrow.getWorldPosition(this.v).distanceTo(camera.getWorldPosition(this.w)));
    this.arrow.visible = camK > 0;
    if (camK > 0 && camK < 1) {
      this.arrow.scale.setScalar(grow * camK);
      this.arrow.updateMatrixWorld(true);
    }

    // ¿En pantalla? Punto de la flecha en coordenadas de pantalla.
    this.arrow.getWorldPosition(this.v);
    const pl = this.ctx.sim.state.player.pos;
    this.w.set(pl.x, pl.y, pl.z);
    r.shipRoot.localToWorld(this.w);
    const dist = Math.hypot(this.v.x - this.w.x, this.v.z - this.w.z);
    const cam = camera as THREE.PerspectiveCamera;
    const ndc = this.v.clone().project(cam);
    const camDir = new THREE.Vector3();
    cam.getWorldDirection(camDir);
    const toT = this.v.clone().sub(cam.getWorldPosition(new THREE.Vector3()));
    const behind = camDir.dot(toT) < 0;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const inside = !behind && Math.abs(ndc.x) < 0.94 && Math.abs(ndc.y) < 0.9;
    // Al pie del objetivo, la flecha cortada por el borde de arriba no se dibuja (`arrowTopCut`).
    if (arrowTopCut(dist, ndc.y, behind)) this.arrow.visible = false;
    const label = `${Math.max(1, Math.round(dist))} m`;
    // Con el gancho en la mano en «Rescata restos», la distancia ya la dice el aviso («Lanzar · 8 m»):
    // una sola pista, sin la cifra bajo la flecha.
    const p0 = this.ctx.sim.state.player;
    const hookInHand = step === 'gancho' && p0.inventory.slots[p0.hotbar]?.id === 'gancho';
    if (inside || dist < EDGE_HIDE_NEAR) {
      this.edge.classList.remove('on');
      // Lejos, la distancia bajo la flecha; cerca sobra.
      if (inside && dist > 7 && !hookInHand) {
        this.tag.textContent = label;
        this.tag.style.transform = `translate(${((ndc.x + 1) / 2) * W}px, ${((1 - ndc.y) / 2) * H + 8}px) translate(-50%, 0)`;
        this.tag.classList.add('on');
      } else this.tag.classList.remove('on');
      return;
    }
    this.tag.classList.remove('on');
    // Dirección en pantalla hacia el objetivo (detrás: se invierte).
    let dx = ndc.x;
    let dy = ndc.y;
    if (behind) {
      dx = -dx;
      // A la espalda, la flecha va SIEMPRE abajo («date la vuelta»), hacia el lado que toque: si el
      // objetivo queda más alto que la cámara (la flecha flota sobre él), arriba parecería «adelante».
      dy = -Math.max(0.6, Math.abs(dy));
    }
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const mx = W / 2 - 60;
    const my = H / 2 - 70;
    const k = Math.min(mx / Math.max(1e-3, Math.abs(dx)), my / Math.max(1e-3, Math.abs(dy)));
    const sx = W / 2 + dx * k;
    let sy = H / 2 - dy * k;
    // La esquina de la tarjeta del tutorial (arriba a la izquierda) queda libre, y la barra rápida
    // (abajo): con el objetivo a la espalda, la flecha queda encima de ella, no sobre las ranuras.
    if (sx < 340 && sy < 230) sy = 230;
    // Nunca sobre la barra rápida (abajo, en el centro) ni sobre la mira: encima de la barra.
    sy = Math.min(sy, H - 150);
    if (Math.abs(sx - W / 2) < 300) sy = Math.min(sy, H - 170);
    const ang = Math.atan2(dx, dy);
    this.edge.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    // Se gira el dibujo, no el círculo: el latido (`ge-pulse`, guide.css) anima el `transform` del
    // círculo y taparía el giro (la flecha apuntaría siempre hacia arriba).
    const svg = this.edgeArrow.querySelector('svg');
    if (svg) svg.style.transform = `rotate(${ang.toFixed(3)}rad)`;
    this.edgeDist.textContent = label;
    this.edge.classList.add('on');
  }

  /** Distancia en planta (m) del jugador a un objetivo en el marco del mundo (un resto en el agua). */
  private worldDistToPlayer(t: GuideTarget): number {
    const pl = this.ctx.sim.state.player.pos;
    const q = new THREE.Vector3(pl.x, pl.y, pl.z);
    this.ctx.renderer.shipRoot.localToWorld(q);
    return Math.hypot(t.x - q.x, t.z - q.z);
  }

  /* ---------------- Ayudas de primera vez ---------------- */

  private updateHelp(active: boolean): void {
    let want: string | null = null;
    if (active) want = this.helpWanted();
    if (want && want !== this.helpNow && (this.helpSeen[want] ?? 0) >= HELP_TIMES) want = null;
    if (want !== this.helpNow) {
      // Una ayuda que se va cuenta como vista.
      if (this.helpNow) {
        this.helpSeen[this.helpNow] = (this.helpSeen[this.helpNow] ?? 0) + 1;
        try {
          localStorage.setItem(HELP_KEY, JSON.stringify(this.helpSeen));
        } catch {
          /* sin almacenamiento */
        }
      }
      this.helpNow = want;
    }
    const key = want ?? '';
    if (key === this.helpKey) return;
    this.helpKey = key;
    this.help.className = cxs('guide-help', want && 'on', want === 'bite' && 'hot');
    this.help.innerHTML = want ? helpHtml(want) : '';
  }

  /** ¿Qué ayuda toca ahora? (según la herramienta en la mano y su fase). */
  private helpWanted(): string | null {
    const ctx = this.ctx;
    if (ctx.mode === 'build') return 'build';
    if (ctx.mode !== 'play' || ctx.ui.panelOpen || ctx.ui.menuOpen || ctx.paused) return null;
    let ts: { hook: string; fishing: string } | null = null;
    try {
      ts = ctx.interaction.toolState;
    } catch {
      ts = null;
    }
    if (!ts) return null;
    if (ts.fishing === 'bite') return 'bite';
    if (ts.fishing === 'fight') return 'fight';
    const p = ctx.sim.state.player;
    const held = p.inventory.slots[p.hotbar]?.id;
    // «Apunta · Clic» solo cuando toca: con el paso del gancho en la tarjeta (o ya sin tutorial) y con
    // algún resto a tiro. Con otro paso a la vista («Habla con Marina») o con los restos lejos, calla.
    if (held === 'gancho' && ts.hook === 'idle') {
      const step = this.step();
      if (step !== null && step !== 'gancho') return null;
      // Una sola pista: con cualquier aviso a la vista («Clic Lanzar · 8 m» al apuntar a un resto,
      // «E Hablar con Marina»…) esta calla.
      if (ctx.interaction.debrisTarget || ctx.interaction.prompt) return null;
      const pos = p.pos;
      // Solo los de tu costado: a los del otro no se apunta a través del barco.
      const hb = hullBounds(ctx.sim);
      const near = ctx.sim.state.debris.some((d) => Math.hypot(d.pos.x - pos.x, d.pos.z - pos.z) <= HOOK_RANGE + 2 && hookLineClear(hb, pos, d.pos));
      if (near) return 'aim';
    }
    return null;
  }
}

function cxs(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

const K = (t: string): string => `<span class="kbd">${t}</span>`;
const SEP = '<span class="gh-sep">·</span>';

function helpHtml(id: string): string {
  const pic = (name: string): string => `<span class="gh-pic">${glyph(name)}</span>`;
  switch (id) {
    case 'aim':
      return `${pic('eye')}<b>Apunta</b>${SEP}${K('Clic')}`;
    case 'bite':
      return `${pic('fish')}<b>¡Pica!</b>${K('Clic')}`;
    case 'fight':
      return `<b>Mantén</b>${K('Clic')}${SEP}<b>Suelta</b>${pic('fish')}`;
    case 'build':
      return `${pic('hammer')}${K('Clic')}<b>coloca</b>${SEP}${K('R')}<b>gira</b>${SEP}${K('B')}<b>sal</b>`;
    default:
      return '';
  }
}
