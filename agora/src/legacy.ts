// Cuando muere la persona que estabas viviendo: quién fue, de qué murió, qué logró y qué le quedó pendiente, los
// momentos que la marcaron y a quién deja. Desde ahí seguís con alguien de su sangre (o volvés a mirar la isla).
import type { Sim } from './sim';
import { Agent, ageYears } from './agent';
import { TICKS_PER_DAY, DAYS_PER_YEAR } from './core';
import { deathText, identity, lifeLines } from './life';
import { gx } from './speech';
import { portrait } from './ui';

const el = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const YEAR = TICKS_PER_DAY * DAYS_PER_YEAR;

export interface Heir { a: Agent; rel: string; }

/** Quiénes siguen: los hijos grandes, la pareja, los hijos chicos, los nietos y los hermanos (los de su sangre primero). */
export function heirsOf(s: Sim, a: Agent, max = 6): Heir[] {
  const out: Heir[] = [], seen = new Set<number>([a.id]);
  const put = (b: Agent | undefined, rel: string) => { if (b && b.alive && !seen.has(b.id)) { seen.add(b.id); out.push({ a: b, rel }); } };
  const kids = a.children.map(id => s.byId(id)).filter((k): k is Agent => !!k && k.alive).sort((p, q) => ageYears(q) - ageYears(p));
  for (const k of kids) if (ageYears(k) >= 14) put(k, gx(k, 'su hijo', 'su hija'));
  const p = s.byId(a.partner);
  if (p) put(p, gx(p, 'su marido', 'su mujer'));
  for (const k of kids) put(k, gx(k, 'su hijo', 'su hija'));
  const grand = kids.flatMap(k => k.children.map(id => s.byId(id))).filter((g): g is Agent => !!g && g.alive).sort((x, y) => ageYears(y) - ageYears(x));
  for (const g of grand) put(g, gx(g, 'su nieto', 'su nieta'));
  if (a.parents.length) for (const b of s.agents) if (b.alive && b.parents.some(x => a.parents.includes(x))) put(b, gx(b, 'su hermano', 'su hermana'));
  return out.slice(0, max);
}

/** Cuántos de su sangre quedan vivos: hijos, nietos y bisnietos. */
function descendants(s: Sim, a: Agent): { kids: number; grand: number; more: number } {
  const alive = (id: number) => !!s.byId(id)?.alive;
  const kids = a.children, grand = kids.flatMap(id => s.byId(id)?.children ?? []), more = grand.flatMap(id => s.byId(id)?.children ?? []);
  return { kids: kids.filter(alive).length, grand: grand.filter(alive).length, more: more.filter(alive).length };
}

export class Legacy {
  root = el('div', 'panel legado');
  on = false;
  /** Las vidas que viviste una tras otra, de padres a hijos. */
  line: string[] = [];
  onPick: (id: number) => void = () => {};
  onClose: () => void = () => {};

  constructor(private sim: Sim) {
    document.getElementById('hud')!.appendChild(this.root);
    this.root.addEventListener('pointerdown', e => {
      const t = (e.target as HTMLElement).closest('[data-heir],[data-close]') as HTMLElement | null;
      if (!t) return;
      e.preventDefault();
      if (t.dataset.heir !== undefined) this.onPick(Number(t.dataset.heir));
      else this.onClose();
    });
  }

  show(id: number) {
    const s = this.sim, a = s.byId(id);
    if (!a) return;
    const y = Math.floor(ageYears(a)), year = Math.floor((a.deathTick || s.tick) / YEAR) + 1;
    const who = identity(s, a);
    const done = a.achieved, left = a.aspir[0]?.label;
    const lines = lifeLines(a, 6);
    const d = descendants(s, a);
    const heirs = heirsOf(s, a);
    const leaves = [d.kids ? `${d.kids} ${d.kids === 1 ? 'hijo' : 'hijos'}` : '', d.grand ? `${d.grand} ${d.grand === 1 ? 'nieto' : 'nietos'}` : '',
      d.more ? `${d.more} ${d.more === 1 ? 'bisnieto' : 'bisnietos'}` : ''].filter(Boolean);
    const at = (n: number) => (n < 1 ? 'al nacer' : n === 1 ? 'con un año' : `a los ${n}`);
    const gen = this.line.length;
    this.root.innerHTML = `
      <div class="hd"><span class="dot"></span>Fin de una vida<span class="r">Año ${year}</span></div>
      <div class="bd">
        <div class="lg-who">${portrait(s, a, 46, 56)}
          <div><div class="nm">${esc(a.name)}</div><div class="hs">Casa ${esc(a.house)} · ${y < 1 ? 'meses' : y === 1 ? 'un año' : `${y} años`}</div>
            <div class="dd">${esc(cap(deathText(a, a.cause)))}</div></div></div>
        ${who.length ? `<div class="lg-id">${esc(who.join(' · '))}</div>` : ''}
        ${a.lifeWhy && y >= 15 ? `<div class="lg-q">«${esc(cap(a.lifeWhy))}»</div>` : ''}
        ${done.length || left ? `<div class="lg-sec"><b>Sus sueños</b>${done.map(t => `<div class="lg-d ok">✓ ${esc(t)}</div>`).join('')}${left ? `<div class="lg-d">✗ ${esc(left)}</div>` : ''}</div>` : ''}
        ${lines.length ? `<div class="lg-sec"><b>Su vida</b>${lines.map(l => `<div class="lg-l"><i>${at(l.age)}</i>${esc(l.text)}</div>`).join('')}</div>` : ''}
        <div class="lg-sec"><b>Deja</b><div class="lg-l">${leaves.length ? esc(leaves.join(' · ')) : 'a nadie de su sangre'}</div></div>
        ${gen > 1 ? `<div class="lg-sec"><b>Tu linaje · ${gen} vidas</b><div class="lg-l">${esc(this.line.join(' → '))}</div></div>` : ''}
        <div class="lg-sec"><b>${heirs.length ? 'Seguir con' : 'Nadie de su sangre sigue en la isla'}</b>
          ${heirs.map(h => `<div class="lg-h" data-heir="${h.a.id}">${portrait(s, h.a, 30, 37)}<div><div class="hn">${esc(h.a.name)}</div><span>${esc(h.rel)} · ${Math.floor(ageYears(h.a)) < 1 ? 'meses' : `${Math.floor(ageYears(h.a))} años`}</span></div><span class="btn">Vivir</span></div>`).join('')}
        </div>
      </div>
      <div class="lg-foot"><span class="btn" data-close>Mirar la isla</span></div>`;
    this.on = true;
    this.root.classList.remove('on'); void this.root.offsetWidth; this.root.classList.add('on');
    document.body.classList.add('fin');
  }
  hide() {
    this.on = false;
    this.root.classList.remove('on');
    document.body.classList.remove('fin');
  }
}
