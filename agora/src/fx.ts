// Lo que se ve y se oye cuando pasa algo: carteles que suben desde el lugar, avisos que llevan la cámara hasta
// ahí, el estandarte de una edad nueva, el fogonazo del rayo, chispas, y los gestos sobre la gente que está cerca.
// Todo sale de los avisos que deja la simulación (sim.fx): mirar no cambia nada de lo que pasa.
import type { Sim, Fx, FxKind } from './sim';
import type { Renderer } from './render';
import type { Sound, Cue } from './audio';
import { ageYears } from './agent';
import { TALKING } from './bubbles';
import { occupancy, FH, BASE } from './interior';

interface Lbl { el: HTMLElement; x: number; y: number; z: number; until: number; }
interface Kind { glyph: string; cls: string; label: boolean; toast: string; cue: Cue | ''; major: boolean; }
const K: Record<FxKind, Kind> = {
  nace:     { glyph: '✦', cls: 'nace', label: true, toast: 'Nacimiento', cue: 'nace', major: false },
  muere:    { glyph: '†', cls: 'muere', label: true, toast: 'Despedida', cue: 'muere', major: false },
  pareja:   { glyph: '♥', cls: 'amor', label: true, toast: '', cue: 'pareja', major: false },
  boda:     { glyph: '♥', cls: 'amor', label: true, toast: 'Boda', cue: 'boda', major: false },
  casa:     { glyph: '⌂', cls: 'obra', label: true, toast: '', cue: 'casa', major: false },
  primera:  { glyph: '⌂', cls: 'obra', label: true, toast: '', cue: 'casa', major: true },          // el hito ya lo anuncia
  hallazgo: { glyph: '◆', cls: 'hallazgo', label: true, toast: 'Hallazgo', cue: 'hallazgo', major: false },
  fuego:    { glyph: '◆', cls: 'fuego', label: true, toast: '', cue: 'fuego', major: true },
  pelea:    { glyph: '✕', cls: 'pelea', label: true, toast: '', cue: 'pelea', major: false },
  incendio: { glyph: '!', cls: 'pelea', label: true, toast: 'Incendio', cue: 'incendio', major: true },
  naufrago: { glyph: '≈', cls: 'mar', label: true, toast: 'Náufrago', cue: 'naufrago', major: true },
  descubre: { glyph: '✦', cls: 'saber', label: true, toast: 'Descubrimiento', cue: 'descubre', major: true },
  era:      { glyph: '', cls: '', label: false, toast: '', cue: 'era', major: true },
  lluvia:   { glyph: '', cls: '', label: false, toast: '', cue: 'don', major: false },
  escampa:  { glyph: '', cls: '', label: false, toast: '', cue: '', major: false },
  rayo:     { glyph: '', cls: '', label: false, toast: '', cue: 'trueno', major: false },
  frutos:   { glyph: '✿', cls: 'hallazgo', label: true, toast: '', cue: 'frutos', major: false },
  inspira:  { glyph: '✦', cls: 'saber', label: true, toast: '', cue: 'inspira', major: false },
  despegue: { glyph: '▲', cls: 'saber', label: true, toast: 'Despegue', cue: 'despegue', major: true },
  bote:     { glyph: '≈', cls: 'mar', label: true, toast: '', cue: 'hallazgo', major: true },          // el hito ya lo anuncia
  fiesta:   { glyph: '♪', cls: 'fuego', label: true, toast: 'Fiesta del desembarco', cue: 'boda', major: true },
  tormenta: { glyph: '≈', cls: 'mar', label: true, toast: 'Se viene una tormenta', cue: 'trueno', major: true },
  calma:    { glyph: '', cls: '', label: false, toast: '', cue: '', major: false },
};

// íconos de los gestos: dibujos chicos, del mismo trazo que la barra de dones
const SVG = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON: Record<string, string> = {
  obra: SVG('<path d="M4 20l8-8M13 5l6 6-3 3-6-6z"/>'),
  tala: SVG('<path d="M6 20L16 6M13 4c3 0 6 2 6 6-3 0-6-2-6-6z"/>'),
  pico: SVG('<path d="M5 20l9-9M4 9c4-4 10-5 16-3-5 0-9 3-11 6"/>'),
  baya: SVG('<circle cx="9" cy="15" r="3"/><circle cx="15" cy="15" r="3"/><circle cx="12" cy="10" r="3"/>'),
};

export class Effects {
  private hud = document.getElementById('hud') as HTMLElement;
  private lbls: Lbl[] = [];
  private cartas = document.createElement('div');
  private banner = document.createElement('div');
  private flash = document.createElement('div');
  private queue: { t: string; sub: string; cue: Cue }[] = [];
  private bannerUntil = 0;
  private gestures: HTMLElement[] = [];
  private shown: { el: HTMLElement; id: number }[] = [];
  private lastId = 0;
  private frame = 0;

  constructor(private sim: Sim, private rend: Renderer, private sound: Sound, private speed: () => number, private selected: () => number = () => 0) {
    this.cartas.id = 'cartas'; this.banner.id = 'estandarte'; this.flash.id = 'fogonazo';
    this.hud.append(this.cartas, this.banner, this.flash);
    for (let k = 0; k < 14; k++) { const g = document.createElement('div'); g.className = 'gesto'; this.hud.appendChild(g); this.gestures.push(g); }
    this.cartas.addEventListener('click', e => {
      const c = (e.target as HTMLElement).closest('.carta') as HTMLElement | null;
      if (!c) return;
      this.sound.play('click');
      this.rend.flyTo(+(c.dataset.x ?? 0), +(c.dataset.z ?? 0));
      c.classList.add('out'); setTimeout(() => c.remove(), 300);
    });
    this.lastId = sim.fx.length ? sim.fx[sim.fx.length - 1].id : 0;      // lo que pasó antes de mirar, no se anuncia
  }

  /** Un estandarte en el centro: una edad nueva, un hito. */
  announce(title: string, sub: string, cue: Cue) { this.queue.push({ t: title, sub, cue }); }

  /** Cada cuadro. */
  update(now: number) {
    this.frame++;
    const s = this.sim, sp = this.speed();
    for (const f of s.fx) {
      if (f.id <= this.lastId) continue;
      this.lastId = f.id;
      if (s.tick - f.t > 12) continue;                                    // viejo (pasó mientras se saltaban años)
      this.handle(f, sp, now);
    }
    // carteles: siguen a su lugar mientras suben
    this.lbls = this.lbls.filter(l => {
      if (now > l.until) { l.el.remove(); return false; }
      const p = this.rend.project(l.x, l.y, l.z);
      l.el.style.display = p.vis ? 'block' : 'none';
      l.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      return true;
    });
    // estandartes, de a uno
    if (now > this.bannerUntil && this.queue.length) {
      const b = this.queue.shift()!;
      this.banner.innerHTML = `<div class="k">${b.sub}</div><div class="t">${b.t}</div>`;
      this.banner.classList.remove('on'); void this.banner.offsetWidth; this.banner.classList.add('on');
      this.bannerUntil = now + 4200;
      this.sound.play(b.cue);
    }
    if (this.frame % 2 === 0) this.updateGestures(this.frame % 6 === 0);
  }

  private handle(f: Fx, sp: number, now: number) {
    // el primer cohete es un acontecimiento; los siguientes se ven despegar, pero a toda velocidad no rugen ni avisan
    const k = f.k === 'despegue' && f.text !== 'El primer cohete' ? { ...K.despegue, major: false } : K[f.k];
    const d = Math.hypot(f.x - this.rend.target.x, f.z - this.rend.target.z);
    const fast = sp >= 4, faster = sp >= 5;
    const vol = Math.max(0.3, 1 - d / 180);
    if (k.cue && (!fast || k.major)) this.sound.play(k.cue, vol);
    const who = f.who ? this.sim.byId(f.who) : undefined;
    switch (f.k) {
      case 'era': this.announce(f.text, 'Una nueva edad', 'era'); return;
      case 'despegue': this.rend.launch(); if (f.text === 'El primer cohete') this.announce('El primer cohete', 'La isla mira el cielo', 'hito'); break;
      case 'rayo': this.rend.strike(f.x, f.z); if (d < 70 || !f.text && d < 110) { this.flash.classList.remove('on'); void this.flash.offsetWidth; this.flash.classList.add('on'); } break;   // el de lejos ilumina el cielo, no la pantalla
      case 'frutos': for (let i = 0; i < 4; i++) this.rend.burst(f.x + (Math.random() - 0.5) * 14, this.sim.world.heightAt(f.x, f.z) + 0.8, f.z + (Math.random() - 0.5) * 14, 14, i % 2 ? 0x9ad66a : 0xf2d06b, 1.4, 1.8, 1.8); break;
      case 'inspira': if (who) this.rend.burst(who.x, who.y + 1.2, who.z, 40, 0xf6d782, 1.1, 2.8, 2.2); break;
      case 'boda': this.rend.burst(f.x, this.sim.world.heightAt(f.x, f.z) + 1, f.z, 30, 0xf4b6c2, 2.2, 3, 2); break;
      case 'nace': this.rend.burst(f.x, this.sim.world.heightAt(f.x, f.z) + 1.4, f.z, 16, 0xfff1d0, 0.8, 1.6, 1.6); break;
      case 'casa': case 'primera': this.rend.burst(f.x, this.sim.world.heightAt(f.x, f.z) + 2.4, f.z, f.k === 'primera' ? 30 : 12, 0xe8c678, 2, 2.4, 1.6); break;
    }
    // un cartel que sube desde el lugar (si se ve y no está todo lleno)
    if (k.label && (!fast || k.major) && this.lbls.length < 7 && d < 160) {
      const el = document.createElement('div');
      el.className = `fx-lbl ${k.cls}`;
      el.innerHTML = `<i>${k.glyph ? `<b>${k.glyph}</b>` : ''}${esc(f.text)}</i>`;
      this.hud.appendChild(el);
      this.lbls.push({ el, x: f.x, y: this.sim.world.heightAt(f.x, f.z) + 3.2, z: f.z, until: now + 2600 });
    }
    // un aviso al costado, que lleva la cámara hasta ahí
    if (k.toast && (!faster || k.major) && (!fast || k.major || f.k === 'nace' || f.k === 'muere' || f.k === 'boda')) {
      const text = f.k === 'descubre' && who ? `${who.name} descubre ${f.text.toLowerCase()}` : f.k === 'hallazgo' && who ? `${who.name}: ${f.text.toLowerCase()}` : f.text;
      this.toast(k.toast, text, f.x, f.z, k.cls);
    }
  }

  toast(title: string, text: string, x: number, z: number, cls = '') {
    const c = document.createElement('div');
    c.className = `carta ${cls}`;
    c.dataset.x = String(x); c.dataset.z = String(z);
    c.innerHTML = `<span class="tt">${esc(title)}</span><span class="tx">${esc(text)}</span><span class="go">ver</span>`;
    this.cartas.prepend(c);
    while (this.cartas.children.length > 3) this.cartas.lastElementChild?.remove();
    setTimeout(() => { c.classList.add('out'); setTimeout(() => c.remove(), 400); }, 7000);
  }

  /** Gestos sobre la gente que está cerca de la cámara: qué está haciendo, de un vistazo. */
  private updateGestures(pick: boolean) {
    const s = this.sim, r = this.rend;
    if (pick) {
      let near: { id: number; d: number; k: string; x: number; z: number }[] = [];
      if (r.dolly < 85) {
        for (const a of s.agents) {
          if (!a.alive) continue;
          const d = Math.hypot(a.rx - r.target.x, a.rz - r.target.z);
          const k = d < 34 + r.dolly * 0.2 && a.id !== this.selected() && !TALKING.has(a.id) ? gestureOf(s, a.id) : '';   // el elegido ya tiene su nombre encima; al que habla se le ve el globo
          if (k) near.push({ id: a.id, d, k, x: a.rx, z: a.rz });
        }
        near.sort((p, q) => p.d - q.d);
        // los que duermen bajo un mismo techo: una sola marca
        near = near.filter((n, i) => n.k !== 'zz' || !near.slice(0, i).some(o => o.k === 'zz' && Math.hypot(o.x - n.x, o.z - n.z) < 4.5));
      }
      this.shown = near.slice(0, this.gestures.length).map((n, i) => ({ el: this.gestures[i], id: n.id }));
      for (let i = this.shown.length; i < this.gestures.length; i++) this.gestures[i].style.display = 'none';
      for (const g of this.shown) {
        const kind = gestureOf(s, g.id);
        if (g.el.dataset.k !== kind) { g.el.dataset.k = kind; g.el.innerHTML = ICON[kind] ?? `<span>${kind === 'zz' ? 'z<i>z</i><b>z</b>' : kind === 'charla' ? '…' : kind === 'amor' ? '♥' : kind === 'pelea' ? '✕' : kind === 'mira' ? '?' : kind === 'fuego' ? '◆' : ''}</span>`; }
      }
    }
    const occ = this.shown.length ? occupancy(s, r.cut) : null;
    for (const g of this.shown) {
      const a = s.byId(g.id);
      if (!a || !a.alive) { g.el.style.display = 'none'; continue; }
      const sc = ageYears(a) < 16 ? 0.75 : 1;
      const pl = occ?.get(a.id);                                    // adentro de una casa cerrada: la marca, sobre el techo
      const p = pl && pl.st.id !== r.cut ? r.project(pl.st.x, pl.st.y + BASE + FH * (s.designById(pl.st.design)?.floors ?? 1) + 1.1, pl.st.z)
        : r.project(a.rx, a.ry + 2.15 * sc, a.rz);
      g.el.style.display = p.vis ? 'grid' : 'none';
      g.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
  }
}

/** Qué gesto le toca a alguien según lo que hace ahora ('' si nada que mostrar). */
function gestureOf(s: Sim, id: number): string {
  const a = s.byId(id);
  if (!a || !a.plan) return '';
  const op = a.plan.steps[a.plan.i]?.op;
  if (op === 'dormir') return 'zz';
  if (op === 'golpear') return 'pelea';
  if (op === 'cortejar') return 'amor';
  if (op === 'hablar' || (op === 'fogon' && s.tick - a.lastTalk < 3)) return 'charla';
  if (op === 'obrar' || op === 'reformar') return 'obra';
  if (op === 'talar') return 'tala';
  if (op === 'minar') return 'pico';
  if (op === 'forrajear') return 'baya';
  if (op === 'explorar') return 'mira';
  if (op === 'atizar') return 'fuego';
  return '';
}
const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
