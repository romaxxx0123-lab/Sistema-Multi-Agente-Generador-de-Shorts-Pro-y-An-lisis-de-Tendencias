// La guía de la primera vez: siete pasos cortos, tallados en la misma piedra que el resto.
// Avanza cuando el jugador hace lo que se le pide (tocar a alguien, cambiar el tiempo, usar un don); se puede saltar
// y no vuelve a aparecer (salvo que se la pida con «?»).
import type { Sim } from './sim';
import type { UI } from './ui';
import type { Renderer } from './render';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from './core';
import { LANDING } from './landing';

const KEY = 'agora.guia';
type Wait = 'boton' | 'elegir' | 'tiempo' | 'pueblo' | 'don';
interface Paso { t: string; desk: string; touch?: string; on?: (narrow: boolean) => HTMLElement | null; wait: Wait; ok?: string; where?: 'centro' | 'abajo' | 'junto' }

const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const PASOS: Paso[] = [
  { t: 'Una isla sin nombre', where: 'abajo', wait: 'boton', ok: 'Empezar',
    desk: 'Catorce personas acaban de desembarcar. Nadie las maneja: cada una piensa, siente y decide por su cuenta. Vos sos la isla.' },
  { t: 'Una vida', where: 'abajo', wait: 'elegir',
    desk: 'Hacé clic sobre una persona para leerle la mente.', touch: 'Tocá a una persona para leerle la mente.' },
  { t: 'Su alma', where: 'junto', wait: 'boton', ok: 'Seguir', on: () => $('#dossier'),
    desk: 'Qué hace y por qué, qué siente, qué pensó para hoy y todo lo que vivió. Nadie le dice qué hacer… salvo que toques «Vivir su vida»: ahí sos esa persona, en su casa, con su gente y su trabajo.' },
  { t: 'El tiempo', where: 'junto', wait: 'tiempo', on: () => $('#t-spd'),
    desk: 'Ahora el tiempo pasa despacio, para ver cada paso. Probá otra velocidad: en la V pasan los años.' },
  { t: 'Los dones', where: 'junto', wait: 'don', on: () => $('#dones'),
    desk: 'No das órdenes, pero podés cambiar lo que les pasa: lluvia, frutos, una inspiración, alguien que trae el mar, un rayo. La fuerza se junta sola. Probá uno.' },
  { t: 'La crónica', where: 'junto', wait: 'boton', ok: 'Seguir', on: n => (n ? $('#tabs [data-tab="pueblo"]') : $('#chron')),
    desk: 'A la derecha, la crónica: lo que pasa en la isla, mientras pasa.', touch: 'En «Pueblo» está la crónica: lo que pasa en la isla, mientras pasa.' },
  { t: 'Mirar', where: 'abajo', wait: 'boton', ok: 'Listo', on: () => $('#b-fol'),
    desk: 'Arrastrá para girar · rueda para acercar · WASD o clic derecho para moverte · ⌖ sigue a quien elegiste. Cuando pasa algo, tocá el aviso para ir a verlo.',
    touch: 'Un dedo gira la vista · dos dedos acercan · ⌖ sigue a quien elegiste. Cuando pasa algo, tocá el aviso para ir a verlo.' },
];

export class Guide {
  private box = document.createElement('div');
  private halo = document.createElement('div');
  private mark = document.createElement('div');
  private i = -1;
  private spd0 = 0; private pau0 = false; private used0 = 0;
  private target: HTMLElement | null = null;
  private bye = 0;

  constructor(private sim: Sim, private ui: UI, private rend: Renderer, private used: () => number = () => 0) {
    this.box.id = 'guia'; this.box.className = 'panel';
    this.halo.id = 'guia-halo'; this.mark.id = 'guia-mark';
    this.box.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('[data-g]') as HTMLElement | null;
      if (!b) return;
      if (b.dataset.g === 'saltar') this.end(); else this.next();
    });
  }
  /** ¿Ya la vio? (sin almacenamiento disponible, se muestra: mejor de más que de menos) */
  static seen(): boolean { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } }
  get on() { return this.i >= 0; }

  start() {
    const hud = document.getElementById('hud');
    if (!hud) return;
    clearTimeout(this.bye); this.box.classList.remove('out');           // si la pidió de nuevo mientras se iba
    hud.append(this.halo, this.mark, this.box);
    this.i = -1;
    this.next();
  }
  private narrow() { return matchMedia('(max-width: 820px)').matches; }
  private touch() { return matchMedia('(pointer: coarse)').matches; }

  private next() {
    this.i++;
    if (this.i >= PASOS.length) { this.end(); return; }
    const p = PASOS[this.i], n = this.narrow();
    this.spd0 = this.ui.speed; this.pau0 = this.ui.paused; this.used0 = this.used();
    if (p.wait === 'elegir') this.ui.selected = 0;                  // que elija él
    let text = (this.touch() && p.touch) || p.desk;
    const lived = this.sim.tick - LANDING;
    if (this.i === 0 && lived > TICKS_PER_DAY) {                      // empezó años después: la isla ya tiene historia
      const y = Math.floor(lived / TICKS_PER_YEAR);
      text = `Hace ${y >= 2 ? `${y} años` : y === 1 ? 'un año' : 'unos meses'} que catorce personas desembarcaron acá; hoy viven ${this.sim.living()}. Nadie las maneja: cada una piensa, siente y decide por su cuenta. Vos mirás.`;
    }
    this.box.dataset.where = p.where ?? 'abajo';
    this.box.innerHTML = `<div class="hd"><span class="dot"></span>${p.t}<span class="r">${this.i + 1} / ${PASOS.length}</span></div>
      <div class="bd"><p>${text}</p><div class="row">
        ${this.i < PASOS.length - 1 ? '<span class="btn ghost" data-g="saltar">Saltar guía</span>' : ''}
        ${p.wait === 'boton' ? `<span class="btn go" data-g="ok">${p.ok}</span>` : p.wait === 'don' ? '<span class="btn ghost2" data-g="ok">Después</span>' : '<span class="wait">esperando…</span>'}
      </div></div>`;
    this.target = p.on ? p.on(n) : null;
    this.box.classList.remove('in'); void this.box.offsetWidth; this.box.classList.add('in');
    this.tick();
  }

  /** Cada pocos cuadros: ¿hizo lo que se le pidió?, y acomodar el resaltado. */
  tick() {
    if (this.i < 0) return;
    const p = PASOS[this.i];
    if (p.wait === 'elegir' && this.ui.selected) { this.next(); return; }
    if (p.wait === 'tiempo' && (this.ui.speed !== this.spd0 || this.ui.paused !== this.pau0)) { this.next(); return; }
    if (p.wait === 'don' && this.used() > this.used0) { this.next(); return; }
    if (p.wait === 'boton' && p.t === 'La crónica' && document.body.classList.contains('sheet-pueblo')) { this.next(); return; }
    // el resaltado sobre lo que se explica
    const t = this.target;
    const r = t && t.offsetParent !== null ? t.getBoundingClientRect() : null;
    if (r && r.width > 0) {
      const m = 5;
      Object.assign(this.halo.style, { display: 'block', left: `${r.left - m}px`, top: `${r.top - m}px`, width: `${r.width + m * 2}px`, height: `${r.height + m * 2}px` });
    } else this.halo.style.display = 'none';
    // junto a lo que se explica (en pantallas chicas, siempre arriba, debajo de la barra)
    if (this.narrow()) {
      const tb = document.getElementById('top')?.getBoundingClientRect();
      if (this.box.dataset.where === 'centro') Object.assign(this.box.style, { left: '', top: '', right: '', bottom: '', transform: '' });
      else Object.assign(this.box.style, { left: '', right: '', bottom: 'auto', top: `${Math.round((tb ? tb.bottom : 80) + 10)}px`, transform: 'none' });
    } else if (this.box.dataset.where === 'junto' && r) {
      const bw = this.box.offsetWidth, bh = this.box.offsetHeight, W = innerWidth, H = innerHeight;
      let x = r.right + 14, y = r.top;
      if (x + bw > W - 16) { x = r.left - bw - 14; }
      if (x < 16) { x = Math.min(W - bw - 16, Math.max(16, r.left)); y = r.bottom + 14; }
      y = Math.min(Math.max(16, y), H - bh - 16);
      Object.assign(this.box.style, { left: `${x}px`, top: `${y}px`, right: '', bottom: 'auto', transform: 'none' });
    } else Object.assign(this.box.style, { left: '', top: '', right: '', bottom: '', transform: '' });
    // a quién tocar: el más cerca del centro de la pantalla
    if (p.wait === 'elegir') {
      let best: { x: number; y: number } | null = null, bd = Infinity;
      const br = this.box.getBoundingClientRect(), tb = document.getElementById('top')?.getBoundingClientRect();
      const top = (tb ? tb.bottom : 0) + 36, low = innerHeight - (this.narrow() ? 90 : 50);
      const under = (x: number, y: number) => x > br.left - 30 && x < br.right + 30 && y > br.top - 44 && y < br.bottom + 44;
      const cx = innerWidth / 2, cy = (top + low) / 2;
      for (const a of this.sim.agents) {
        if (!a.alive) continue;
        const q = this.rend.project(a.rx, a.ry + 2.3, a.rz);
        if (!q.vis || q.x < 24 || q.x > innerWidth - 24 || q.y < top || q.y > low || under(q.x, q.y)) continue;   // que no quede tapado por la guía
        const d = (q.x - cx) ** 2 + (q.y - cy) ** 2;
        if (d < bd) { bd = d; best = q; }
      }
      if (best) Object.assign(this.mark.style, { display: 'block', left: `${best.x}px`, top: `${best.y}px` });
      else this.mark.style.display = 'none';
    } else this.mark.style.display = 'none';
  }

  private end() {
    try { localStorage.setItem(KEY, '1'); } catch { /* sin almacenamiento: la guía volverá la próxima vez */ }
    this.i = -1; this.target = null;
    this.box.classList.add('out');
    this.halo.style.display = 'none'; this.mark.style.display = 'none';
    this.bye = window.setTimeout(() => { this.box.remove(); this.halo.remove(); this.mark.remove(); this.box.classList.remove('out'); }, 450);
  }
}
