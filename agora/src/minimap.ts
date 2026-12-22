// El mapa chico, abajo a la izquierda: la isla vista desde arriba, girada como la cámara (arriba es hacia donde mirás).
// Mirando la isla: toda entera, con el pueblo, la gente y lo que estás mirando; un clic lleva la cámara ahí.
// Viviendo una vida: alrededor tuyo, con tu familia, tus amigos y los que no te quieren en colores; los tuyos que
// quedan lejos asoman en el borde, del lado donde están.
import type { Sim } from './sim';
import type { Renderer } from './render';
import type { Avatar } from './avatar';
import { WORLD, clamp } from './core';
import { WATER_LEVEL } from './world';
import { footprint } from './design';
import { groundColor } from './render';
import { ROOF_COLOR, tintHue } from './kit';
import * as THREE from 'three';

const SIZE = 150;                      // en píxeles de pantalla
const R = SIZE / 2 - 3;
const H = SIZE / 2;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix = (c1: number[], c2: number[], t: number) => c1.map((v, i) => lerp(v, c2[i], clamp(t, 0, 1)));
const hex = (h: number) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const ss = (x: number, a: number, b: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Minimap {
  root = document.createElement('div');
  on = true;
  private cv = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private nEl = document.createElement('i');
  private base: HTMLCanvasElement | null = null;
  private baseAt = 0;
  private ground: Float32Array | null = null;          // el suelo sin pisar (r, g, b, sombra del relieve), calculado una vez
  private roofs = new Map<number, string>();           // el color del techo de cada diseño
  private last = 0;
  private view = { cx: 0, cz: 0, k: 1, yaw: 0 };

  constructor(private sim: Sim, private rend: Renderer, private av: Avatar, private selected: () => number) {
    this.root.id = 'minimapa';
    this.root.title = 'El mapa · M lo esconde';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cv.width = this.cv.height = Math.round(SIZE * dpr);
    this.cv.style.width = this.cv.style.height = `${SIZE}px`;
    this.ctx = this.cv.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    this.root.appendChild(this.cv);
    this.nEl.className = 'n'; this.nEl.textContent = 'N';
    this.root.appendChild(this.nEl);
    document.getElementById('hud')!.appendChild(this.root);
    try { this.on = localStorage.getItem('agora.mapa') !== '0'; } catch { /* sin almacenamiento */ }
    this.root.classList.toggle('off', !this.on);
    document.body.classList.toggle('mapa', this.on);
    // un clic (mirando la isla) lleva la cámara a ese lugar
    this.root.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      if (this.av.id) return;
      const r = this.cv.getBoundingClientRect();
      const sx = e.clientX - r.left - H, sy = e.clientY - r.top - H;
      if (Math.hypot(sx, sy) > R) return;
      const { cx, cz, k, yaw } = this.view, c = Math.cos(yaw), s = Math.sin(yaw);
      this.rend.flyTo(cx + (sx * c + sy * s) / k, cz + (-sx * s + sy * c) / k);   // la vuelta del giro
    });
  }

  toggle() {
    this.on = !this.on;
    this.root.classList.toggle('off', !this.on);
    document.body.classList.toggle('mapa', this.on);
    try { localStorage.setItem('agora.mapa', this.on ? '1' : '0'); } catch { /* sin almacenamiento */ }
    this.last = 0;
  }

  /** El suelo de la isla tal cual el terreno (mismos colores, el agua según lo honda), con el relieve. Una sola vez. */
  private groundOnce(): Float32Array {
    const N = 192, w = this.sim.world, step = WORLD / N, out = new Float32Array(N * N * 4), c = new THREE.Color();
    const deep = hex(0x1d3f5c), shallow = hex(0x3f7f95), foam = [236, 244, 240];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -WORLD / 2 + (i + 0.5) * step, z = -WORLD / 2 + (j + 0.5) * step;
      const h = w.heightAt(x, z), o = (j * N + i) * 4;
      let col: number[], shade = 1;
      if (h < WATER_LEVEL) {
        col = mix(shallow, deep, ss(-h, 0.2, 4.5));
        if (h > -0.35) col = mix(col, foam, 0.35);                            // la espuma de la orilla
      } else {
        col = hex(groundColor(w, x, z, c).getHex());
        const d = w.heightAt(x - step, z - step) - w.heightAt(x + step, z + step);   // relieve: la luz viene del noroeste
        shade = clamp(1 + d * 0.09, 0.74, 1.2);
      }
      out[o] = col[0]; out[o + 1] = col[1]; out[o + 2] = col[2]; out[o + 3] = h < WATER_LEVEL ? -1 : shade;
    }
    return out;
  }

  /** La isla de hoy: el suelo, los senderos y caminos que se marcan al andar, y el bosque. */
  private paint(): HTMLCanvasElement {
    const N = 192, w = this.sim.world, step = WORLD / N;
    this.ground ??= this.groundOnce();
    const c = this.base ?? document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d')!, img = g.createImageData(N, N), gd = this.ground, wear = w.wear;
    const era = this.sim.era, path = hex(0xa08660), road = hex(era >= 12 ? 0x4a4d52 : 0x948e84), roadOn = era >= 7 ? 1 : 0;
    for (let k = 0; k < N * N; k++) {
      const o = k * 4, sh = gd[o + 3];
      let r = gd[o], gg = gd[o + 1], b = gd[o + 2];
      if (sh >= 0) {
        const wv = wear[k] ?? 0, pth = ss(wv, 0.13, 0.36) * 0.85;
        if (pth > 0) {
          const rd = roadOn * ss(wv, 0.42, 0.62), pr = lerp(path[0], road[0], rd), pg = lerp(path[1], road[1], rd), pb = lerp(path[2], road[2], rd);
          r = lerp(r, pr, pth); gg = lerp(gg, pg, pth); b = lerp(b, pb, pth);
        }
        r *= sh; gg *= sh; b *= sh;
      }
      img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    g.fillStyle = 'rgba(38,62,34,0.62)';      // el bosque: manchitas donde hay árboles
    for (const r of w.res) if (r.kind === 'arbol' && !r.dead) g.fillRect((r.x + WORLD / 2) / step - 1, (r.z + WORLD / 2) / step - 1, 2, 2);
    return c;
  }

  update(now: number) {
    if (!this.on || now - this.last < 220) return;
    if (window.innerWidth <= 820) return;    // en el teléfono no hay lugar
    this.last = now;
    if (!this.base || now - this.baseAt > 15000) { this.base = this.paint(); this.baseAt = now; }   // senderos y árboles cambian despacio
    this.draw(now);
  }

  private draw(now: number) {
    const s = this.sim, g = this.ctx, me = this.av.agent, yaw = this.rend.yaw;
    const cx = me ? me.rx : 0, cz = me ? me.rz : 0, k = me ? 1.9 : (2 * R) / (WORLD * 0.8);
    this.view = { cx, cz, k, yaw };
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const P = (x: number, z: number) => { const dx = x - cx, dz = z - cz; return { x: H + (dx * c - dz * sn) * k, y: H + (dx * sn + dz * c) * k }; };
    g.clearRect(0, 0, SIZE, SIZE);
    g.save();
    g.beginPath(); g.arc(H, H, R, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#16314a'; g.fillRect(0, 0, SIZE, SIZE);
    // la isla y lo construido, girados
    g.save();
    g.translate(H, H); g.rotate(yaw); g.scale(k, k); g.translate(-cx, -cz);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.base!, -WORLD / 2, -WORLD / 2, WORLD, WORLD);
    for (const st of s.structs) {
      const d = s.designById(st.design); if (!d) continue;
      const f = footprint(d, st.x, st.z, st.rot);
      let roof = this.roofs.get(d.id);
      if (!roof) { const h = tintHue(ROOF_COLOR[d.roof], d.hue, 0.08); roof = `rgb(${(h >> 16) & 255},${(h >> 8) & 255},${h & 255})`; this.roofs.set(d.id, roof); }
      g.globalAlpha = st.built ? (st.integrity < 0.5 ? 0.55 : 1) : 0.4;
      g.fillStyle = st.kind === 'granja' ? '#b9a85e' : st.kind === 'pozo' ? '#8fb7cc' : roof;
      g.beginPath();
      for (const [a, b] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) g.lineTo(f.cx + f.sx * f.hw * a + f.fx * f.hd * b, f.cz + f.sz * f.hw * a + f.fz * f.hd * b);
      g.closePath(); g.fill();
      g.globalAlpha = 1;
      const mine = st.id === me?.home;
      g.strokeStyle = mine ? '#efcb72' : 'rgba(18,14,10,0.6)'; g.lineWidth = (mine ? 1.6 : 0.6) / k;
      g.stroke();
    }
    g.restore();
    // la gente: puntitos; los tuyos en color
    const fam = new Set<number>(), friend = new Set<number>(), foe = new Set<number>();
    if (me) {
      for (const id of [me.partner, ...me.children, ...me.parents]) if (id) fam.add(id);
      if (me.parents.length) for (const b of s.agents) if (b.alive && b !== me && b.parents.some(p => me.parents.includes(p))) fam.add(b.id);
      for (const [id, o] of me.op) { if (o.aff > 0.45) friend.add(id); else if (o.aff < -0.4) foe.add(id); }
      if (me.grudge) foe.add(me.grudge);
    }
    const disc = (x: number, y: number, r: number, col: string) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
    const dot = (x: number, z: number, r: number, col: string, edge = false) => {
      let p = P(x, z);
      const d = Math.hypot(p.x - H, p.y - H);
      if (d > R - 3) { if (!edge) return; const t = (R - 4) / d; p = { x: H + (p.x - H) * t, y: H + (p.y - H) * t }; r *= 0.85; }
      disc(p.x, p.y, r + 0.9, 'rgba(12,16,24,.7)'); disc(p.x, p.y, r, col);
    };
    for (const a of s.agents) {
      if (!a.alive || a === me || fam.has(a.id)) continue;
      const p = P(a.rx, a.rz);
      if (Math.hypot(p.x - H, p.y - H) > R) continue;
      disc(p.x, p.y, me ? 1.5 : 1.1, foe.has(a.id) ? '#e8806e' : friend.has(a.id) ? '#a9d985' : me ? 'rgba(236,226,200,0.5)' : 'rgba(244,236,214,0.85)');
    }
    for (const id of fam) { const a = s.byId(id); if (a?.alive) dot(a.rx, a.rz, 2.2, '#8cc3f2', true); }
    // a quién vas a buscar: un anillo que late
    const seek = this.av.seeking ? s.byId(this.av.seeking) : undefined;
    if (seek?.alive) {
      dot(seek.rx, seek.rz, 2.4, '#efcb72', true);
      const p = P(seek.rx, seek.rz);
      if (Math.hypot(p.x - H, p.y - H) < R - 3) { g.strokeStyle = `rgba(239,203,114,${0.5 + 0.4 * Math.sin(now / 180)})`; g.lineWidth = 1.2; g.beginPath(); g.arc(p.x, p.y, 5 + 1.5 * Math.sin(now / 180), 0, Math.PI * 2); g.stroke(); }
    }
    if (!me) { const a = s.byId(this.selected()); if (a?.alive) dot(a.rx, a.rz, 2.6, '#efcb72', true); }
    // vos (una flecha hacia donde mirás) o lo que mira la cámara (un abanico hacia arriba)
    if (me) {
      const p = P(me.rx, me.rz);
      g.save(); g.translate(p.x, p.y); g.rotate(me.facing + yaw);
      g.fillStyle = '#efcb72'; g.strokeStyle = 'rgba(20,15,8,.9)'; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(6.5, 0); g.lineTo(-4, 4.2); g.lineTo(-1.8, 0); g.lineTo(-4, -4.2); g.closePath(); g.fill(); g.stroke();
      g.restore();
    } else {
      const p = P(this.rend.target.x, this.rend.target.z), r = clamp(this.rend.dolly * k * 0.9, 12, 48);
      const grad = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      grad.addColorStop(0, 'rgba(239,203,114,.38)'); grad.addColorStop(1, 'rgba(239,203,114,0)');
      g.fillStyle = grad;
      g.beginPath(); g.moveTo(p.x, p.y); g.arc(p.x, p.y, r, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); g.closePath(); g.fill();
      disc(p.x, p.y, 2, '#efcb72');
    }
    g.restore();
    // el norte, sobre el borde
    this.nEl.style.transform = `translate(${H + Math.sin(yaw) * (R - 1) - 5}px, ${H - Math.cos(yaw) * (R - 1) - 7}px)`;
  }
}
