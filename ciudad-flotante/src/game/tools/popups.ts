/**
 * [AGENTE game-player] «+3 Madera» FLOTANTE.
 *
 * Al conseguir algo mientras se juega (gancho, caña, cubo, almacén, huerto…), su icono y la
 * cantidad saltan en el mundo, donde estaba la acción (el punto al que miraba el jugador o, sin
 * él, un poco delante de la cámara): aparecen con un rebote cartoon, suben y se desvanecen. Lo
 * mismo varias veces seguidas se suma en el mismo cartel («+1» → «+3») con otro saltito; cosas
 * distintas a la vez se apilan en cascada.
 *
 * Es una capa propia del núcleo sobre el lienzo (DOM, sin eventos de ratón): el punto vive en
 * coordenadas del barco y se proyecta cada frame con la cámara, así que sigue al barco cuando se
 * balancea y se queda en su sitio si el jugador se gira. Con un panel o menú abierto no se crea
 * ninguno (el resumen de la interfaz ya lo cuenta) y los que hubiera se ocultan.
 */
import * as THREE from 'three';
import { ITEMS } from '../../data/items';
import { itemIcon } from '../../ui/icons';

/** Vida de un cartel (s). */
export const POPUP_LIFE = 1.7;
/** Lo mismo antes de este tiempo se suma al cartel que ya está (s). */
export const POPUP_MERGE = 0.8;
/** Carteles a la vez como mucho (los más viejos se van). */
export const POPUP_MAX = 6;
/** Pausa entre carteles de una misma ráfaga (cascada) (s). */
const STAGGER = 0.12;
/** Píxeles que sube un cartel en su vida y separación entre carteles apilados. */
const RISE_PX = 70;
const LANE_PX = 50;
/** Distancia delante de la cámara cuando no hay punto de acción (m). */
const AHEAD = 1.4;

/** Rebote de entrada: sobrepasa un poco y vuelve (easeOutBack). */
export function popScale(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  const c1 = 2.2;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
}

/** Opacidad y escala de un cartel con `age` segundos (0..1 cada una). */
export function popupLook(age: number, bumpAge = Infinity): { opacity: number; scale: number; rise: number } {
  if (age < 0) return { opacity: 0, scale: 0, rise: 0 };
  const inT = age / 0.24;
  let scale = popScale(inT);
  // Saltito al sumarse otra unidad.
  if (bumpAge < 0.25) scale *= 1 + 0.22 * Math.sin((bumpAge / 0.25) * Math.PI);
  const out = Math.max(0, (age - (POPUP_LIFE - 0.45)) / 0.45);
  const opacity = Math.max(0, Math.min(1, inT * 3)) * (1 - out * out);
  scale *= 1 - 0.25 * out;
  const u = Math.min(1, age / POPUP_LIFE);
  const rise = 1 - Math.pow(1 - u, 3);
  return { opacity, scale, rise };
}

interface Popup {
  id: string;
  qty: number;
  age: number;
  /** Edad del último saltito al sumarse (Infinity si no lo hubo). */
  bump: number;
  lane: number;
  /** Punto de la acción en coordenadas del barco. */
  at: THREE.Vector3;
  el: HTMLDivElement;
  qtyEl: HTMLElement;
}

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();

const STYLE = `
.cf-popups{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:45;font-family:var(--font,'Nunito',system-ui,sans-serif);}
.cf-pop{position:absolute;left:0;top:0;display:flex;align-items:center;gap:6px;white-space:nowrap;will-change:transform,opacity;transform-origin:50% 60%;}
.cf-pop img{width:46px;height:46px;filter:drop-shadow(0 3px 0 rgba(38,22,10,.38));}
.cf-pop b{font-size:32px;font-weight:900;color:#ffd84d;letter-spacing:.5px;line-height:1;
  text-shadow:3px 0 #3b2414,-3px 0 #3b2414,0 3px #3b2414,0 -3px #3b2414,2px 2px #3b2414,-2px -2px #3b2414,2px -2px #3b2414,-2px 2px #3b2414,0 6px 0 rgba(38,22,10,.35);}
.cf-pop span{font-size:19px;font-weight:900;color:#fff;line-height:1;
  text-shadow:2px 0 #3b2414,-2px 0 #3b2414,0 2px #3b2414,0 -2px #3b2414,2px 2px #3b2414,-2px -2px #3b2414,2px -2px #3b2414,-2px 2px #3b2414,0 4px 0 rgba(38,22,10,.3);}
`;

let styleInstalled = false;

export class PickupPopups {
  readonly root: HTMLDivElement;
  private items: Popup[] = [];
  private visible = true;
  /** Momento del último cartel creado (para la cascada). */
  private lastSpawn = -Infinity;
  private clock = 0;

  constructor(container: HTMLElement) {
    if (!styleInstalled && typeof document !== 'undefined') {
      styleInstalled = true;
      const st = document.createElement('style');
      st.textContent = STYLE;
      document.head.appendChild(st);
    }
    this.root = document.createElement('div');
    this.root.className = 'cf-popups';
    this.root.setAttribute('aria-hidden', 'true');
    container.appendChild(this.root);
  }

  /** Carteles vivos (pruebas y depuración). */
  get active(): readonly { id: string; qty: number; age: number }[] {
    return this.items;
  }

  /**
   * Has conseguido `qty` de `id`. `shipPoint` es el punto de la acción en coordenadas del barco;
   * sin él, se pone delante de la cámara (`camera` y `shipRoot` para pasarlo al barco).
   */
  gained(id: string, qty: number, shipPoint: { x: number; y: number; z: number } | null, camera: THREE.Camera, shipRoot: THREE.Object3D): void {
    if (!(qty > 0) || !ITEMS[id]) return;
    const same = this.items.find((p) => p.id === id && p.age < POPUP_MERGE);
    if (same) {
      same.qty += qty;
      same.qtyEl.textContent = `+${same.qty}`;
      same.bump = 0;
      // Que dure entero desde la última unidad.
      same.age = Math.min(same.age, 0.3);
      return;
    }
    const at = new THREE.Vector3();
    if (shipPoint && Number.isFinite(shipPoint.x) && Number.isFinite(shipPoint.y) && Number.isFinite(shipPoint.z)) {
      at.set(shipPoint.x, shipPoint.y + 0.15, shipPoint.z);
    } else {
      camera.updateWorldMatrix(true, false);
      camera.getWorldPosition(_v);
      camera.getWorldDirection(_d);
      _v.addScaledVector(_d, AHEAD);
      // Un pelín por encima de la mira: el cartel nunca tapa lo que se está apuntando.
      _v.y += 0.2;
      shipRoot.updateWorldMatrix(true, false);
      at.copy(shipRoot.worldToLocal(_v));
    }
    // Cascada: los que llegan juntos esperan un poco y se apilan hacia arriba.
    const burst = this.items.filter((p) => p.age < 0.5);
    const lane = burst.length ? Math.max(...burst.map((p) => p.lane)) + 1 : 0;
    const wait = Math.max(0, this.lastSpawn + STAGGER - this.clock);
    this.lastSpawn = this.clock + wait;
    const el = document.createElement('div');
    el.className = 'cf-pop';
    el.style.opacity = '0';
    const img = document.createElement('img');
    img.alt = '';
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(itemIcon(id));
    const b = document.createElement('b');
    b.textContent = `+${qty}`;
    const name = document.createElement('span');
    name.textContent = ITEMS[id]!.name;
    el.append(img, b, name);
    this.root.appendChild(el);
    this.items.push({ id, qty, age: -wait, bump: Infinity, lane: lane % 4, at, el, qtyEl: b });
    while (this.items.length > POPUP_MAX) this.remove(this.items[0]!);
  }

  /** Avanza y coloca los carteles (tras mover la cámara y antes de dibujar). */
  update(dt: number, camera: THREE.Camera, shipRoot: THREE.Object3D, show: boolean): void {
    this.clock += dt;
    if (show !== this.visible) {
      this.visible = show;
      this.root.style.display = show ? '' : 'none';
    }
    if (!this.items.length) return;
    const w = this.root.clientWidth || (this.root.parentElement?.clientWidth ?? 0);
    const h = this.root.clientHeight || (this.root.parentElement?.clientHeight ?? 0);
    // Solo sus propias matrices (no los miles de hijos del barco: eso ya lo hace el render).
    camera.updateWorldMatrix(true, false);
    shipRoot.updateWorldMatrix(true, false);
    for (const p of [...this.items]) {
      p.age += dt;
      p.bump += dt;
      if (p.age >= POPUP_LIFE) {
        this.remove(p);
        continue;
      }
      if (!show || w <= 0 || h <= 0) continue;
      _v.copy(p.at);
      shipRoot.localToWorld(_v);
      _v.project(camera);
      const look = popupLook(p.age, p.bump);
      // Detrás de la cámara o muy fuera de pantalla: no se dibuja.
      if (_v.z > 1 || Math.abs(_v.x) > 1.3 || Math.abs(_v.y) > 1.3 || look.opacity <= 0) {
        p.el.style.opacity = '0';
        continue;
      }
      const x = (_v.x * 0.5 + 0.5) * w;
      const y = (-_v.y * 0.5 + 0.5) * h - look.rise * RISE_PX - p.lane * LANE_PX;
      p.el.style.opacity = look.opacity.toFixed(3);
      p.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${look.scale.toFixed(3)})`;
    }
  }

  private remove(p: Popup): void {
    p.el.remove();
    this.items = this.items.filter((q) => q !== p);
  }

  /** Quita todos (nueva partida, carga, menú). */
  reset(): void {
    for (const p of this.items) p.el.remove();
    this.items = [];
    this.lastSpawn = -Infinity;
  }

  dispose(): void {
    this.reset();
    this.root.remove();
  }
}
