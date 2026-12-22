// Los globos de lo que se dice: sobre la cabeza de quien habla, una frase por vez, con su voz (sílabas sin palabras,
// con el tono de cada uno: un chico, una mujer, un viejo; alegre, triste, enojado, en voz baja). Sólo se oyen las
// charlas de cerca y cuando el tiempo corre despacio; a toda velocidad, la isla es un murmullo y no se anota nada.
// Entre charla y charla, lo suelto: lo que se le escapa a cada uno mientras hace lo suyo, y el saludo al cruzarse (barks.ts).
// Mirar no cambia nada: las frases salen de chatter.ts y barks.ts, que sólo leen.
import type { Sim } from './sim';
import type { Renderer } from './render';
import type { Sound } from './audio';
import { CHAT, Chat, Line, linesOf } from './chatter';
import { barkOf, greetingOf } from './barks';
import { Agent, ageYears } from './agent';
import { seedOf } from './speech';
import { TICKS_PER_DAY } from './core';
import { occupancy, FH, BASE } from './interior';

/** Quiénes están hablando ahora (para no ponerles encima el "…" de los gestos). */
export const TALKING = new Set<number>();

interface Conv {
  a: number; b: number; lines: Line[]; i: number;
  until: number;            // cuándo termina la frase que se ve
  el: HTMLElement; tx: HTMLElement; who: number; tone: string;
  near: number;             // qué tan cerca está (para la voz y para dejarle lugar a otra charla más cerca)
  parting: boolean;         // se están yendo: termina la frase y listo
  loose: boolean;           // algo suelto (un saludo, lo que se le escapa a alguien): cede el lugar a una charla
  w: number; h: number;     // lo que ocupa el globo en pantalla (para no taparse con otro)
}
const SLOTS = 5, TALKS = 3, LOOSE = 2;
const stepOf = (x: Agent) => x.plan?.steps[x.plan.i];

export class Bubbles {
  private hud = document.getElementById('hud') as HTMLElement;
  private convs: Conv[] = [];
  private free: HTMLElement[] = [];
  private seen = CHAT.seq;
  private frame = 0;
  private nextScan = 0; private nextLoose = 0;
  private quiet = new Map<number, number>();   // quién no dice nada suelto hasta cuándo (ms)
  private met = new Map<number, number>();     // cada par, cuándo se saludó (paso)

  constructor(private sim: Sim, private rend: Renderer, private sound: Sound, private speed: () => number, private avatar: () => number) {
    for (let i = 0; i < SLOTS; i++) {
      const el = document.createElement('div');
      el.className = 'globo';
      el.innerHTML = '<span></span>';
      this.hud.appendChild(el); this.free.push(el);
    }
  }

  /** ¿Se oyen las charlas? De cerca, y con el tiempo a paso de gente (a toda velocidad no se entiende nada). */
  private listening(): boolean {
    const sp = this.speed(), r = this.rend;
    return sp >= 0 && sp <= 3 && !r.fastForward && r.dolly < 100 && !document.hidden;
  }
  /** Dónde está el que mira: el alma que vive el jugador, o el centro de la cámara. */
  private eye(): { x: number; z: number } {
    const me = this.avatar() ? this.sim.byId(this.avatar()) : undefined;
    return me ? { x: me.rx, z: me.rz } : { x: this.rend.target.x, z: this.rend.target.z };
  }
  private reach(): number { return 30 + this.rend.dolly * 0.85; }
  /** ¿Se ve en pantalla? (con un margen: el globo va arriba de la cabeza) */
  private onScreen(x: number, y: number, z: number): boolean {
    const p = this.rend.project(x, y, z);
    return p.vis && p.x > -30 && p.x < innerWidth + 30 && p.y > 30 && p.y < innerHeight + 20;
  }

  update(now: number) {
    this.frame++;
    const on = this.listening();
    CHAT.on = on;
    if (!on) { if (this.convs.length) this.clear(); this.seen = CHAT.seq; return; }
    // lo nuevo que se habló
    if (CHAT.seq > this.seen) {
      const fresh: Chat[] = [];
      for (let i = CHAT.log.length - 1; i >= 0 && CHAT.log[i].id > this.seen; i--) fresh.push(CHAT.log[i]);
      this.seen = CHAT.seq;
      for (const c of fresh.reverse()) this.consider(c, now);
    }
    const sp = Math.max(1, this.speed());
    this.ambient(now, sp);
    // cada charla, frase por frase
    for (const v of this.convs.slice()) {
      const A = this.sim.byId(v.a), B = this.sim.byId(v.b);
      if (!A || !B || !A.alive || !B.alive) { this.drop(v); continue; }
      if (!v.parting && Math.hypot(A.rx - B.rx, A.rz - B.rz) > 10) v.parting = true;      // cada uno siguió su camino
      if (now < v.until) continue;
      if (v.parting || v.i + 1 >= v.lines.length) { this.drop(v); continue; }
      this.show(v, v.i + 1, now, sp);
    }
    // que sigan a quien habla (si está adentro de una casa cerrada, se lo oye desde afuera: el globo, sobre el techo)
    const e = this.eye(), R = this.reach(), occ = occupancy(this.sim, this.rend.cut);
    const W = innerWidth, H = innerHeight;
    const put: { v: Conv; x: number; y: number; k: number }[] = [];
    TALKING.clear();
    for (const v of this.convs) {
      const who = this.sim.byId(v.who);
      if (!who) continue;
      TALKING.add(v.a); TALKING.add(v.b);
      const pl = occ.get(who.id), shut = !!pl && pl.st.id !== this.rend.cut;
      const sc = ageYears(who) < 16 ? 0.78 : 1;
      const top = shut ? pl!.st.y + BASE + FH * (this.sim.designById(pl!.st.design)?.floors ?? 1) + 1.3 : 0;
      const p = shut ? this.rend.project(pl!.st.x, top, pl!.st.z) : this.rend.project(who.rx, who.ry + 2.2 * sc, who.rz);
      v.el.classList.toggle('adentro', shut);
      const d = Math.hypot(who.rx - e.x, who.rz - e.z);
      v.near = d;
      const vis = p.vis && p.x > -60 && p.x < W + 60 && p.y > 20 && p.y < H + 40 && d < R * 1.25;
      v.el.style.display = vis ? 'block' : 'none';
      if (vis) put.push({ v, x: p.x, y: p.y, k: Math.max(0.72, Math.min(1, 1.12 - this.rend.dolly / 160 - d / 140)) });
    }
    // que no se tapen: el de más abajo en la pantalla queda; los de arriba se corren hacia arriba
    put.sort((p, q) => q.y - p.y);
    for (let i = 0; i < put.length; i++) {
      const P = put[i];
      for (let j = 0; j < i; j++) {
        const Q = put[j];
        const wp = P.v.w * P.k, wq = Q.v.w * Q.k, hp = P.v.h * P.k, hq = Q.v.h * Q.k;
        if (Math.abs(P.x - Q.x) > (wp + wq) / 2 + 4) continue;
        const pTop = P.y - 11 * P.k - hp, qTop = Q.y - 11 * Q.k - hq;
        if (P.y - 11 * P.k < qTop - 3 || pTop > Q.y - 11 * Q.k) continue;
        P.y = qTop - 4 + 11 * P.k;
      }
    }
    for (const P of put) P.v.el.style.transform = `translate(${P.x.toFixed(1)}px, ${P.y.toFixed(1)}px) scale(${P.k.toFixed(3)})`;
  }

  /** Una charla nueva: si es cerca y hay lugar (o si sigue una que ya se oía), se oye. */
  private consider(c: Chat, now: number) {
    const s = this.sim, me = this.avatar();
    if (c.a === me || c.b === me) return;                       // lo tuyo se habla en el panel de la charla
    const A = s.byId(c.a), B = s.byId(c.b);
    if (!A || !B) return;
    const e = this.eye(), mx = (A.rx + B.rx) / 2, mz = (A.rz + B.rz) / 2, d = Math.hypot(mx - e.x, mz - e.z);
    if (d > this.reach() || !this.onScreen(mx, (A.ry + B.ry) / 2 + 2, mz)) return;
    const sp = Math.max(1, this.speed());
    for (const v of this.convs.slice()) if (v.loose && [c.a, c.b].some(x => x === v.a || x === v.b)) this.drop(v);   // la charla tapa el saludo
    const same = this.convs.find(v => !v.loose && ((v.a === c.a && v.b === c.b) || (v.a === c.b && v.b === c.a)));
    if (same) {                                                  // siguen hablando (junto al fuego): sin saludarse de nuevo
      const more = condense(linesOf(s, c, false), sp);
      if (!more.length) return;
      same.lines = same.lines.slice(0, same.i + 1).filter(l => l.k !== 'x').concat(more);
      same.parting = false;
      return;
    }
    const lines = condense(linesOf(s, c, true), sp);
    if (!lines.length) return;
    const talks = this.convs.filter(v => !v.loose);
    if (talks.length >= TALKS) {                                 // sin lugar: se deja la charla más lejana, si esta está más cerca
      const far = talks.reduce((p, q) => (q.near > p.near ? q : p));
      if (far.near < d + 6) return;
      this.drop(far);
    }
    if (!this.free.length) { const lo = this.convs.find(v => v.loose); if (lo) this.drop(lo); }
    this.open(c.a, c.b, lines, false, d, now, sp);
  }

  private open(a: number, b: number, lines: Line[], loose: boolean, d: number, now: number, sp: number) {
    const el = this.free.pop();
    if (!el) return;
    const v: Conv = { a, b, lines, i: -1, until: 0, el, tx: el.firstElementChild as HTMLElement, who: 0, tone: '', near: d, parting: false, loose, w: 0, h: 0 };
    this.convs.push(v);
    this.show(v, 0, now, sp);
  }

  /** Lo suelto: el saludo de dos conocidos que se cruzan, y lo que se le escapa a alguien que está a la vista. */
  private ambient(now: number, sp: number) {
    if (now < this.nextScan) return;
    this.nextScan = now + 300;
    if (this.convs.filter(v => v.loose).length >= LOOSE || !this.free.length) return;
    const s = this.sim, meId = this.avatar(), me = meId ? s.byId(meId) : undefined, e = this.eye(), R = this.reach() * 0.8;
    const calm = (id: number) => (this.quiet.get(id) ?? 0) <= now;
    const near: Agent[] = [];
    for (const a of s.agents) {
      if (!a.alive || a.id === meId || TALKING.has(a.id) || a.stranded) continue;
      if (Math.abs(a.rx - e.x) > R || Math.abs(a.rz - e.z) > R || Math.hypot(a.rx - e.x, a.rz - e.z) > R) continue;
      if (!this.onScreen(a.rx, a.ry + 2, a.rz)) continue;
      near.push(a);
    }
    if (!near.length) return;
    const busy = (a: Agent, b: Agent) => { const st = stepOf(a); return !!st && (st.op === 'hablar' || st.op === 'irAg' || st.op === 'dormir') && (st.a1 === b.id || st.op === 'dormir'); };
    // se cruzan dos que se conocen (o alguien te cruza a vos): se saludan
    const pair = (a: Agent, b: Agent, toMe: boolean): boolean => {
      if (!calm(a.id) || (!toMe && !calm(b.id))) return false;
      if (Math.abs(a.rx - b.rx) > 3.2 || Math.abs(a.rz - b.rz) > 3.2 || Math.hypot(a.rx - b.rx, a.rz - b.rz) > 3.2) return false;
      if (busy(a, b) || busy(b, a)) return false;
      const key = Math.min(a.id, b.id) * 100003 + Math.max(a.id, b.id);
      if (s.tick - (this.met.get(key) ?? -1e9) < TICKS_PER_DAY / 3) return false;
      this.met.set(key, s.tick);
      let lines = greetingOf(s, a, b, seedOf(s.tick, key));
      if (toMe) lines = lines.filter(l => l.who === a.id);          // lo tuyo lo decís vos
      if (!lines.length) return false;
      this.quiet.set(a.id, now + 15000); this.quiet.set(b.id, now + 15000);
      this.open(a.id, b.id, lines, true, Math.hypot(a.rx - e.x, a.rz - e.z), now, sp);
      this.nextLoose = now + (sp >= 3 ? 700 : sp === 2 ? 900 : 1200);
      return true;
    };
    if (now < this.nextLoose) return;
    for (const a of near) {
      if (me && pair(a, me, true)) return;
      if (!a.moving) continue;
      for (const b of near) if (b !== a && pair(a, b, false)) return;
    }
    // alguien dice algo mientras hace lo suyo
    const k0 = seedOf(s.tick, Math.floor(now / 700)) % near.length;
    for (let k = 0; k < Math.min(near.length, 8); k++) {
      const a = near[(k0 + k) % near.length];
      if (!calm(a.id)) continue;
      const sd = seedOf(s.tick, a.id, Math.floor(now / 6000));
      const l = barkOf(s, a, sd);
      if (!l) { this.quiet.set(a.id, now + 6000 + (sd % 8000)); continue; }   // no tiene nada para decir: un rato sin preguntarle
      this.quiet.set(a.id, now + 20000 + (sd % 10000));
      this.open(a.id, a.id, [l], true, Math.hypot(a.rx - e.x, a.rz - e.z), now, sp);
      this.nextLoose = now + (sp >= 3 ? 1000 : sp === 2 ? 1400 : 1900);
      break;
    }
    if (this.met.size > 3000) for (const [k, t] of this.met) if (s.tick - t > TICKS_PER_DAY) this.met.delete(k);
    if (this.quiet.size > 600) for (const [k, t] of this.quiet) if (t < now) this.quiet.delete(k);
  }

  private show(v: Conv, i: number, now: number, sp: number) {
    const l = v.lines[i];
    v.i = i; v.who = l.who;
    v.tx.textContent = l.text;
    v.el.className = `globo ${l.tone}${v.loose ? ' suelto' : ''}`;
    const was = v.el.style.display;
    v.el.style.display = 'block';
    v.w = v.tx.offsetWidth; v.h = v.tx.offsetHeight;               // lo que ocupa (se mide una vez por frase)
    v.el.style.display = was;
    v.el.classList.add('pop');
    // lo que tarda en decirse (y en leerse): más rápido si el tiempo corre más
    const secs = Math.min(5.6, Math.max(2.1, 1.3 + l.text.length * 0.058)) * (sp >= 3 ? 0.62 : sp === 2 ? 0.8 : 1);
    v.until = now + secs * 1000;
    this.speak(v, l);
  }

  /** La voz: sílabas con el tono de quien habla. Sólo la charla más cercana se oye fuerte. */
  private speak(v: Conv, l: Line) {
    const who = this.sim.byId(l.who);
    if (!who) return;
    const nearest = this.convs.every(o => o === v || o.near >= v.near);
    const d = v.near, dolly = this.rend.dolly;
    const letters = l.text.replace(/[^A-Za-zÀ-ÿ]/g, '');
    if (!letters || /^z+$/i.test(letters)) return;                    // el que duerme, el silencio
    const vol = (nearest ? 1 : 0.35) * (v.loose ? 0.6 : 1) * Math.max(0.12, 1 - d / 90) * Math.max(0.3, 1 - dolly / 140);
    if (vol < 0.05) return;
    const p = this.rend.project(who.rx, who.ry + 1.5, who.rz);
    const pan = Math.max(-0.8, Math.min(0.8, (p.x / Math.max(1, innerWidth)) * 2 - 1));
    const syl = Math.round(Math.min(15, Math.max(2, letters.length / 2.6)));
    this.sound.voice({ f0: pitchOf(who), syl, vol: 0.3 * vol, pan, mood: l.tone, ask: /\?\s*$/.test(l.text) });
  }

  private drop(v: Conv) {
    v.el.style.display = 'none'; v.el.className = 'globo';
    this.free.push(v.el);
    this.convs.splice(this.convs.indexOf(v), 1);
  }
  private clear() { for (const v of this.convs.slice()) this.drop(v); TALKING.clear(); }
}

/** Con el tiempo más rápido, la charla se oye a pedazos: lo que importa, y nada más. */
function condense(lines: Line[], sp: number): Line[] {
  if (sp <= 1) return lines;
  const core = lines.filter(l => l.k === 't');
  const pick = core.length ? core : lines.filter(l => l.k === 'c');
  return (pick.length ? pick : lines.slice(0, 2)).slice(0, sp >= 3 ? 2 : 4);
}
/** El tono de voz de cada uno: fijo para cada persona (varía un poco de una a otra). */
export function pitchOf(a: Agent): number {
  const y = ageYears(a), h = (((a.id * 2654435761) >>> 0) % 1000) / 1000;
  let f = y < 12 ? 290 + (12 - y) * 11 : a.sex === 'f' ? 210 : 120;
  if (y >= 12 && y < 16) f = a.sex === 'f' ? 240 : 175;
  if (y > 64) f *= 0.92;
  return f * (0.9 + h * 0.2);
}
