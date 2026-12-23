// La barra de dones: la fuerza de la isla, que se junta con el tiempo, y los seis dones para gastarla.
// Los que piden un lugar o una persona se apuntan con un clic (o un toque) sobre el mapa.
import type { Sim } from './sim';
import type { UI } from './ui';
import type { Renderer } from './render';
import type { Sound } from './audio';
import { POWERS, PowerId, Power, cast, powerById } from './powers';

const SVG = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON: Record<PowerId, string> = {
  lluvia: SVG('<path d="M7 14.5a4 4 0 0 1 .4-8 5 5 0 0 1 9.4 1.6A3.3 3.3 0 0 1 16.8 14.5Z"/><path d="M8.5 17.5l-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5"/>'),
  frutos: SVG('<circle cx="8.5" cy="15.5" r="3"/><circle cx="15.5" cy="15.5" r="3"/><circle cx="12" cy="10" r="3"/><path d="M12 7c.4-2.6 2.4-4 5-4-.6 2.3-2.4 3.8-5 4Z"/>'),
  inspirar: SVG('<path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5M5.3 5.3l3.4 3.4M15.3 15.3l3.4 3.4M18.7 5.3l-3.4 3.4M8.7 15.3l-3.4 3.4"/>'),
  naufrago: SVG('<path d="M2.5 18c2.2 0 2.2-1.6 4.7-1.6S9.8 18 12 18s2.4-1.6 4.8-1.6S19.3 18 21.5 18"/><path d="M5.5 13.5h13l-2.2 2.4H7.7Z"/><path d="M12 13.5V4.5l5 6.5h-5"/>'),
  rayo: SVG('<path d="M13.5 2.5 5.5 13.5h6l-1.5 8 8.5-11.5h-6.2Z"/>'),
  tormenta: SVG('<path d="M6.8 12.2a3.7 3.7 0 0 1 .4-7.3 4.7 4.7 0 0 1 8.8 1.5 3 3 0 0 1 1 5.8"/><path d="M12.6 9.6 10.2 13.4h3l-1.3 3.4"/><path d="M2.5 20.5c2.2 0 2.2-1.6 4.7-1.6s2.6 1.6 4.8 1.6 2.4-1.6 4.8-1.6 2.5 1.6 4.7 1.6"/>'),
};

export class Dones {
  fuerza = 60;
  readonly max = 100;
  armed: Power | null = null;
  used = 0;
  private el = document.createElement('div');
  private hint = document.createElement('div');
  private mira = document.createElement('div');
  private tip = document.createElement('div');
  private hintUntil = 0;
  private touch = matchMedia('(pointer: coarse)').matches;
  private bar!: HTMLElement; private num!: HTMLElement; private btns: [Power, HTMLElement][] = [];
  private shownF = -1; private shownArmed = '';

  constructor(private sim: Sim, private ui: UI, private rend: Renderer, private sound: Sound) {
    this.el.id = 'dones'; this.el.className = 'panel';
    this.el.innerHTML = `<div class="fz" title="La fuerza de la isla: se junta con el tiempo"><b><i></i></b><span></span></div>
      <div class="row">${POWERS.map(p => `<div class="don" data-p="${p.id}">${ICON[p.id]}<em>${p.cost}</em></div>`).join('')}</div>`;
    this.hint.id = 'apuntar'; this.mira.id = 'mira'; this.tip.id = 'don-tip'; this.tip.className = 'panel';
    const hud = document.getElementById('hud')!;
    hud.append(this.el, this.hint, this.mira, this.tip);
    this.el.addEventListener('click', e => {
      const d = (e.target as HTMLElement).closest('.don') as HTMLElement | null;
      if (d) this.pick(d.dataset.p as PowerId);
    });
    this.el.addEventListener('pointerover', e => {
      const d = (e.target as HTMLElement).closest('.don') as HTMLElement | null;
      if (!d || this.touch) return;
      const p = powerById(d.dataset.p as PowerId);
      this.tip.innerHTML = `<div class="hd"><span class="dot"></span>${p.name}<span class="r">${p.cost} de fuerza</span></div><div class="bd">${p.hint}</div>`;
      const r = d.getBoundingClientRect();
      this.tip.style.display = 'block';
      this.tip.style.left = `${Math.min(innerWidth - this.tip.offsetWidth - 16, Math.max(16, r.left + r.width / 2 - this.tip.offsetWidth / 2))}px`;
      this.tip.style.top = `${r.top - this.tip.offsetHeight - 10}px`;
    });
    this.el.addEventListener('pointerout', () => { this.tip.style.display = 'none'; });
    this.bar = this.el.querySelector('.fz b i') as HTMLElement; this.num = this.el.querySelector('.fz span') as HTMLElement;
    this.btns = [...this.el.querySelectorAll<HTMLElement>('.don')].map(d => [powerById(d.dataset.p as PowerId), d]);
    this.refresh();
  }

  /** Tocó un don en la barra. */
  pick(id: PowerId) {
    this.sound.play('click');
    const p = powerById(id);
    if (this.armed?.id === id && (p.target !== 'nada' || !this.touch)) { this.disarm(); return; }
    if (this.fuerza < p.cost) { this.say(`Falta fuerza: ${p.name.toLowerCase()} pide ${p.cost}`, true); this.shake(id); return; }
    if (p.target === 'nada') {
      // en el teléfono, un toque para elegir y otro para confirmar: que no se gaste por error
      if (this.touch && this.armed?.id !== id) { this.arm(p, `${p.name}: ${p.hint} Tocá otra vez para usarlo.`); return; }
      this.fire(p); return;
    }
    if (p.target === 'alma' && this.ui.selected) { this.fire(p, 0, 0, this.ui.selected); return; }
    this.arm(p, p.aim + (this.touch ? '' : ' · Esc para cancelar'));
  }
  private arm(p: Power, text: string) {
    this.armed = p;
    document.body.classList.add('apuntando');
    this.say(text, false, 0);
    this.refresh();
  }
  disarm() {
    this.armed = null;
    document.body.classList.remove('apuntando');
    this.mira.style.display = 'none';
    if (!this.hintUntil) this.hint.style.display = 'none';
    this.refresh();
  }
  private fire(p: Power, x = 0, z = 0, who = 0): boolean {
    const why = cast(this.sim, p.id, x, z, who);
    if (why) { this.say(why, true); this.disarm(); return false; }
    this.fuerza -= p.cost; this.used++;
    if (p.id === 'naufrago') this.sound.play('don');
    this.disarm();
    this.hint.style.display = 'none'; this.hintUntil = 0;
    return true;
  }
  /** Tocó el mapa con un don en la mano. Devuelve true si el toque era para el don (y no para elegir a alguien). */
  aimAt(sx: number, sy: number): boolean {
    const p = this.armed;
    if (!p) return false;
    if (p.target === 'nada') { this.disarm(); return false; }
    if (p.target === 'alma') {
      const id = this.rend.pickAgent(sx, sy, this.touch ? 56 : 40);
      if (!id) { this.say('Tocá sobre una persona', true, 1600, true); return true; }
      this.fire(p, 0, 0, id);
      return true;
    }
    const g = this.rend.groundAt(sx, sy);
    if (g) this.fire(p, g.x, g.z);
    return true;
  }
  /** El puntero se mueve sobre el mapa: la mira lo sigue. */
  hover(sx: number, sy: number) {
    if (!this.armed || this.armed.target !== 'lugar' || this.touch) { this.mira.style.display = 'none'; return; }
    this.mira.style.display = 'block';
    this.mira.style.transform = `translate(${sx}px, ${sy}px)`;
  }
  /** Un mensaje corto arriba (qué apuntar, o por qué no se pudo). */
  private say(text: string, bad: boolean, ms = 1800, keepArmed = false) {
    this.hint.textContent = text;
    this.hint.classList.toggle('bad', bad);
    this.hint.style.display = 'block';
    this.hintUntil = ms ? performance.now() + ms : 0;
    if (bad && !keepArmed) this.armed = null;
  }
  private shake(id: PowerId) {
    const b = this.el.querySelector(`[data-p="${id}"]`) as HTMLElement | null;
    if (!b) return;
    b.classList.remove('no'); void b.offsetWidth; b.classList.add('no');
  }
  /** Cada cuadro: la fuerza se junta mientras corre el tiempo. */
  tick(dt: number, running: boolean) {
    if (running) this.fuerza = Math.min(this.max, this.fuerza + dt * 0.6);
    if (this.hintUntil && performance.now() > this.hintUntil) {
      this.hintUntil = 0;
      if (this.armed) this.say(this.armed.aim || this.armed.name, false, 0); else this.hint.style.display = 'none';
    }
    this.refresh();
  }
  private refresh() {
    const f = Math.floor(this.fuerza), armed = this.armed?.id ?? '';
    if (f === this.shownF && armed === this.shownArmed) return;           // nada cambió a la vista
    this.shownF = f; this.shownArmed = armed;
    this.bar.style.width = `${(this.fuerza / this.max) * 100}%`;
    this.num.textContent = String(f);
    for (const [p, d] of this.btns) { d.classList.toggle('off', this.fuerza < p.cost); d.classList.toggle('on', armed === p.id); }
  }
}
