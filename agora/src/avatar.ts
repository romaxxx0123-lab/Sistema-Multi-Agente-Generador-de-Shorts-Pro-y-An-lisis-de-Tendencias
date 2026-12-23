// Vivir la vida de otro: lo manejás vos. Caminás (las paredes y los muebles no se atraviesan: a las casas se entra por
// la puerta), subís la escalera, te sentás a la mesa, te acostás en tu cama, trabajás en lo tuyo, hablás con quien te
// cruces. Lo que no elegís, no lo hace; pero el cuerpo sigue siendo el suyo: tiene hambre, sed y sueño, y la gente lo
// trata como lo que es. Y si no sabés qué hacer, te dice lo que haría él.
import type { Sim } from './sim';
import type { Renderer } from './render';
import { Agent, Step, ageYears, isAdult, opinion } from './agent';
import type { Structure } from './structures';
import type { Design } from './design';
import { BUILD, ITEMS, Item, askPrice } from './economy';
import { clamp, dist, hourOf, isNight, lerp } from './core';
import { layoutOf, roomy, toLocal, toWorld, wallSegs, WT, BASE, FH, SIZE_W, SIZE_D, occupancy, dirtyOcc, spotWorld, Spot, prefer, residents, Seg } from './interior';
import { mkStep, rankGoals, adopt, order, backToShore, act, roofAt, needsFix, fixWood } from './mind';
import { BOAT, BOAT_RANK, Bote, alBote, bestKind, elBote, unBote, waterFrom } from './boats';
import { bedridden, addDuty, bloodOf, danceAsk, acceptDance, declineDance, partyNow, partyHere, joinDance, leaveDance, canToast, partyToast, canTell, partyStory, partyEat, spotAt, gatherGo, gatherBe, type Gathering } from './events';
import * as cg from './cognition';
import { Talk, yo, doing, holdFace, TALK_RANGE } from './talk';

export interface Act { id: string; label: string; run: () => void; }
export interface Idea { id: string; name: string; why: string; }
const FOOD: Item[] = ['pan', 'pescado', 'baya', 'grano'];
const R = 0.24;                                   // el radio de una persona (para no atravesar nada)

// ------------------------------------------------------------------ choques
/** Empuja un punto fuera de un segmento grueso (una pared). */
function pushSeg(p: { x: number; z: number }, g: Seg, r: number) {
  const dx = g.x1 - g.x0, dz = g.z1 - g.z0, l2 = dx * dx + dz * dz || 1;
  const t = clamp(((p.x - g.x0) * dx + (p.z - g.z0) * dz) / l2, 0, 1);
  const cx = g.x0 + dx * t, cz = g.z0 + dz * t, ex = p.x - cx, ez = p.z - cz, d = Math.hypot(ex, ez);
  if (d >= r) return p;
  if (d < 1e-6) return { x: p.x - dz / Math.sqrt(l2) * r, z: p.z + dx / Math.sqrt(l2) * r };
  return { x: cx + (ex / d) * r, z: cz + (ez / d) * r };
}
/** Fuera de una caja (un mueble), por el lado más corto. */
function pushBox(p: { x: number; z: number }, bx: number, bz: number, hw: number, hd: number, r: number) {
  const qx = clamp(p.x, bx - hw, bx + hw), qz = clamp(p.z, bz - hd, bz + hd), ex = p.x - qx, ez = p.z - qz, d = Math.hypot(ex, ez);
  if (d >= r) return p;
  if (d > 1e-6) return { x: qx + (ex / d) * r, z: qz + (ez / d) * r };
  const l = p.x - (bx - hw), rr = bx + hw - p.x, b = p.z - (bz - hd), f = bz + hd - p.z, m = Math.min(l, rr, b, f);   // adentro: por el borde más cerca
  return m === l ? { x: bx - hw - r, z: p.z } : m === rr ? { x: bx + hw + r, z: p.z } : m === b ? { x: p.x, z: bz - hd - r } : { x: p.x, z: bz + hd + r };
}
function pushCircle(p: { x: number; z: number }, cx: number, cz: number, cr: number, r: number) {
  const ex = p.x - cx, ez = p.z - cz, d = Math.hypot(ex, ez);
  if (d >= cr + r) return p;
  if (d < 1e-6) return { x: cx + cr + r, z: cz };
  return { x: cx + (ex / d) * (cr + r), z: cz + (ez / d) * (cr + r) };
}
/** Dónde queda parado quien se levanta de un mueble: lo más cerca posible, sin muebles ni paredes encima. */
function standPoint(L: { W: number; D: number; solids: { f: number; x: number; z: number; hw: number; hd: number }[] }, f: number, lx: number, lz: number) {
  const m = R * 0.9;
  const free = (x: number, z: number) => Math.abs(x) < L.W / 2 - WT / 2 - R && Math.abs(z) < L.D / 2 - WT / 2 - R
    && L.solids.every(o => o.f !== f || Math.abs(x - o.x) > o.hw + m || Math.abs(z - o.z) > o.hd + m);
  if (free(lx, lz)) return { x: lx, z: lz };
  const toC = Math.atan2(-lz, -lx);                                   // primero hacia el medio de la pieza
  for (let r = 0.15; r <= 2.6; r += 0.15) for (let k = 0; k < 16; k++) {
    const ang = toC + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
    const x = lx + Math.cos(ang) * r, z = lz + Math.sin(ang) * r;
    if (free(x, z)) return { x, z };
  }
  return { x: 0, z: 0 };
}
type Ob = { x: number; z: number; r: number } | { x: number; z: number; hw: number; hd: number };
/** Lo que el edificio tiene afuera (el horno, la torre de enfriamiento, los puestos, las columnas): en su plano. */
function annexes(d: Design, W: number, D: number): Ob[] {
  const fx = W / 2, fz = D / 2, o: Ob[] = [];
  switch (d.kind) {
    case 'taller': o.push({ x: fx + 1.1, z: fz - 0.3, hw: 0.7, hd: 0.35 }, { x: fx + 1.0, z: fz + 0.9, r: 0.34 }); break;
    case 'granja': o.push({ x: 0, z: -(fz + 0.5), hw: W / 2 + 0.45, hd: 0.06 }); break;
    case 'panaderia': o.push({ x: fx + 1.2, z: 0, r: 1.0 }); break;
    case 'mercado': for (const sx of [-1, 1]) o.push({ x: sx * W * 0.3, z: fz + 1.8, hw: 0.9, hd: 0.5 }); break;
    case 'almacen': for (let i = 0; i < 3; i++) o.push({ x: fx + 0.6, z: -fz + 0.6 + i * 0.75, r: 0.3 }); break;
    case 'horno': o.push({ x: fx + 1.5, z: 0, r: 1.3 }); break;
    case 'fragua': o.push({ x: fx + 1.1, z: 0.4, hw: 0.55, hd: 0.45 }, { x: fx + 1.1, z: fz + 1.0, r: 0.34 }); break;
    case 'fabrica': o.push({ x: fx + 0.7, z: -fz + 1.2, hw: 0.35, hd: 0.75 }); break;
    case 'usina': o.push({ x: fx + 3.0, z: 0, r: 2.4 }); for (let i = 0; i < 3; i++) o.push({ x: -fx - 0.8, z: -fz + 0.6 + i * 1.1, hw: 0.4, hd: 0.4 }); break;
    case 'choza': if (d.size === 1) o.push({ x: fx + 0.4, z: -fz + 0.53, hw: 0.65, hd: 0.26 }); break;
    default: break;
  }
  if (d.columns) for (let i = 0; i < d.columns; i++) o.push({ x: -W / 2 + 0.35 + ((W - 0.7) * i) / (d.columns - 1), z: fz + 0.9, r: 0.22 });
  else if (d.porch) for (const sx of [-1, 1]) o.push({ x: sx * W * 0.35, z: fz + 1.3, r: 0.09 });
  return o;
}

export class Avatar {
  id = 0;
  inside: { st: number; f: number } | null = null;
  move = { x: 0, z: 0 };            // lo que pide el jugador: x a la derecha, z hacia adelante (en pantalla)
  run = false;                      // el botón de correr (en el teléfono)
  sprint = false;                   // Shift apretado
  talk: Talk | null = null;
  note = ''; noteUntil = 0;         // un aviso corto ("ahora no se puede")
  onEnd: ((why: string, name: string, id: number) => void) | null = null;
  /** A quién fuiste a buscar: al llegar, se abre la charla. */
  seeking = 0;
  private lastPlace: { st: number; f: number; lx: number; lz: number; y: number } | null = null;
  private manual = false;
  private speed = 0;
  private camFree = 0;               // hasta cuándo la cámara es tuya (la giraste con la mano)
  private seenPlan: unknown = null; private seenStep = -1;
  private name = '';
  private askSeen = -1; private danceWith = -1;       // en la fiesta: la última invitación que viste, con quién bailabas
  constructor(private sim: Sim, private rend: Renderer) {}

  /** Giraste la cámara con la mano: un rato no se acomoda sola. */
  touchCam() { this.camFree = performance.now() + 2600; }
  get agent(): Agent | undefined { const a = this.id ? this.sim.byId(this.id) : undefined; return a && a.alive ? a : undefined; }
  private tell(t: string) { this.note = t; this.noteUntil = performance.now() + 2600; }

  /** Pasás a ser esta persona: lo que estaba haciendo, lo sigue haciendo hasta que la muevas. */
  possess(id: number): boolean {
    const a = this.sim.byId(id);
    if (!a || !a.alive) return false;
    if (this.id) this.release(false);
    this.id = id; this.name = a.name; this.sim.ctrl = id; this.rend.ctrl = id; this.rend.follow = 0;
    if (a.plan) a.plan.mine = true;
    this.inside = null; this.lastPlace = null; this.manual = false; this.speed = 0;
    this.detectInside(a);
    const f = a.facing;
    this.rend.ease = { dolly: this.inside ? 8 : 10.5, pitch: this.inside ? 0.95 : 0.5, yaw: Math.atan2(-Math.cos(f), -Math.sin(f)) };
    return true;
  }
  /** Volvés a mirar la isla desde arriba (y esa persona sigue su vida sola). */
  release(follow = true) {
    const a = this.id ? this.sim.byId(this.id) : undefined;
    if (a && a.plan) a.plan.mine = false;
    this.talk = null;
    this.sim.ctrl = 0; this.rend.ctrl = 0;
    if (a && a.alive && follow) { this.rend.follow = a.id; this.rend.ease = { dolly: 24, pitch: 0.82 }; }
    if (a) prefer.delete(a.id);
    this.id = 0; this.inside = null; this.lastPlace = null; this.move.x = this.move.z = 0;
  }

  // ------------------------------------------------------------------ cada cuadro
  update(dt: number) {
    if (!this.id) return;
    const a = this.agent;
    if (!a) { const name = this.name, id = this.id; this.release(false); this.onEnd?.('murió', name, id); return; }
    const s = this.sim;
    // cambió lo que hace (se levantó, se sentó) sin que pase un paso del reloj: que se vea ya
    if (a.plan !== this.seenPlan || (a.plan?.i ?? -1) !== this.seenStep) { this.seenPlan = a.plan; this.seenStep = a.plan?.i ?? -1; dirtyOcc(); }
    // acomodado (en la cama, a la mesa, en su banco): manda la vida; al levantarse, queda ahí al lado
    const pl = occupancy(s, this.rend.cut).get(a.id);
    if (pl) {
      const w = spotWorld(pl.st, pl.spot);
      this.inside = roomy(s.designById(pl.st.design)) ? { st: pl.st.id, f: pl.spot.f } : null;
      this.lastPlace = { st: pl.st.id, f: pl.spot.f, lx: pl.spot.x, lz: pl.spot.z, y: w.y };
    } else if (this.lastPlace) {
      const lp = this.lastPlace; this.lastPlace = null;
      const st = s.structById(lp.st), L = st ? layoutOf(s, st) : null;
      if (st && L && (!a.plan || a.plan.steps[a.plan.i]?.op !== 'ir')) {
        const q = standPoint(L, lp.f, lp.lx, lp.lz), w = toWorld(st, q.x, q.z);   // se levanta al lado (no adentro del mueble)
        a.x = w.x; a.z = w.z; a.y = lp.y;
        this.inside = { st: st.id, f: lp.f };
        a.px = a.x; a.pz = a.z; a.py = a.y; a.trail.length = 0;
      }
    }
    // lo movés vos
    const mv = Math.min(1, Math.hypot(this.move.x, this.move.z));
    const stuck = a.stranded || !!a.escort || !!a.lost || bedridden(a) || ageYears(a) < 1.2 || !!a.swim;
    if (mv > 0.08 && stuck && performance.now() > this.noteUntil) {
      this.tell(a.swim ? 'Nado con todo lo que tengo hacia la orilla' : ageYears(a) < 1.2 ? 'Todavía no sé caminar' : bedridden(a) ? 'No me puedo levantar' : a.escort ? 'Me llevan en brazos' : a.lost ? 'No sé para dónde ir' : 'No tengo fuerzas');
    }
    if (mv > 0.08 && !stuck) {
      const pg = partyNow(s); if (pg) this.offFloor(a, pg);
      if (a.plan) { a.plan = null; a.opTimer = 0; a.path = null; }
      this.seeking = 0;
      prefer.delete(a.id);
      if (this.talk) this.talk = null;
      this.manual = true;
      const yaw = this.rend.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
      let dx = rx * this.move.x + fx * this.move.z, dz = rz * this.move.x + fz * this.move.z;
      const n = Math.hypot(dx, dz) || 1; dx /= n; dz /= n;
      if (a.afloat) this.steer(a, dx, dz, mv, dt);
      else {                                                       // a pie
        const y = ageYears(a);
        const age = y < 6 ? 0.6 : y < 12 ? 0.85 : y > 70 ? 0.68 : y > 58 ? 0.85 : 1;
        let want = ((this.run || this.sprint) && !this.inside ? 7.2 : 3.6) * age * (1 - a.needs.dolor * 0.45) * (a.needs.sueno > 0.9 ? 0.75 : 1) * mv;
        if (this.inside) want = Math.min(want, 2.4);
        this.speed = lerp(this.speed, want, Math.min(1, dt * 8));
        let nx = a.x + dx * this.speed * dt, nz = a.z + dz * this.speed * dt;
        if (!this.ground(a.x, a.z, nx, nz)) { if (this.ground(a.x, a.z, nx, a.z)) nz = a.z; else if (this.ground(a.x, a.z, a.x, nz)) nx = a.x; else { nx = a.x; nz = a.z; } }
        const c = this.collide(nx, nz);
        a.x = c.x; a.z = c.z;
        let da = Math.atan2(dz, dx) - a.facing;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        a.facing += da * Math.min(1, dt * 12);
        a.moving = clamp(this.speed / 3.6, 0, 1.6);
        this.detectInside(a);
        a.y = this.heightHere(a);
        a.px = a.x; a.pz = a.z; a.py = a.y; a.trail.length = 0;
      }
    } else if (this.manual && !a.plan && a.afloat) {
      this.speed = lerp(this.speed, 0, Math.min(1, dt * 0.9));          // el bote sigue de largo un poco
      this.glide(a, dt);
    } else if (this.manual && !a.plan) {
      this.speed = 0; a.moving = Math.max(0, a.moving - dt * 8);
      if (!pl) this.detectInside(a);
      a.y = this.heightHere(a);
      a.px = a.x; a.pz = a.z; a.py = a.y; a.trail.length = 0;
    } else if (a.plan) this.manual = false;                      // la vida sigue sola: va a dormir, trabaja
    if (!pl) this.detectInside(a);
    // en la fiesta: te sacan a bailar, o el que bailaba con vos se va a sentar
    const pg = partyNow(s);
    if (pg) {
      const inv = danceAsk(s, pg, a), q = pg.asks?.get(a.id);
      if (inv && q && q.t !== this.askSeen) { this.askSeen = q.t; this.tell(`${inv.name.split(' ')[0]} te saca a bailar`); }
      const dn = pg.dance?.get(a.id) ?? -1;
      if (this.danceWith > 0 && dn !== this.danceWith) {
        const o = s.byId(this.danceWith);
        if (o && dn === 0) this.tell(`${o.name.split(' ')[0]} se fue a sentar`);
      }
      this.danceWith = dn;
    } else this.danceWith = -1;
    // fuiste a buscar a alguien: al llegar le hablás; si no se pudo llegar, se avisa
    if (this.seeking) {
      const b = s.byId(this.seeking);
      if (!b || !b.alive || this.talk) this.seeking = 0;
      else if (dist(a.x, a.z, b.x, b.z) < TALK_RANGE + 0.4) { this.seeking = 0; this.startTalk(b); }
      else if (!a.plan || a.plan.steps[a.plan.i]?.op !== 'irAg') { this.seeking = 0; this.tell(`No llegué hasta ${b.name}`); }
    }
    // la charla: el otro se queda, mirándote
    if (this.talk) {
      const b = this.talk.b;
      if (!b.alive || dist(a.x, a.z, b.x, b.z) > TALK_RANGE + 2.5) this.talk = null;
      else if (!this.talk.done) holdFace(s, a, b);
    }
    // la casa en que estás se abre (y la cámara se acomoda)
    const cut = this.inside ? this.inside.st : 0, cf = this.inside ? this.inside.f : 0;
    if (cut !== this.rend.cut || cf !== this.rend.cutFloor) {
      const entering = !!cut && !this.rend.cut;
      this.rend.cut = cut; this.rend.cutFloor = cf;
      if (entering) this.rend.ease = { dolly: Math.min(this.rend.dolly, 8.5), pitch: Math.max(this.rend.pitch, 0.95) };
      else if (!cut) this.rend.ease = { pitch: Math.min(this.rend.pitch, 0.6) };
    }
    this.chase(a, dt);
  }
  /** Mientras anda, la cámara se acomoda despacio detrás (no adentro de una casa, ni en una charla, ni si la giraste vos hace poco). */
  private chase(a: Agent, dt: number) {
    const r = this.rend;
    if (this.inside || this.talk || a.moving < 0.25 || performance.now() < this.camFree || (r.ease && r.ease.yaw !== undefined)) return;
    const want = Math.atan2(-Math.cos(a.facing), -Math.sin(a.facing));
    const d = Math.atan2(Math.sin(want - r.yaw), Math.cos(want - r.yaw));
    if (Math.abs(d) > 2.1) return;                                     // si viene hacia la cámara, no se da vuelta
    const how = this.manual ? (this.move.z > 0.3 ? 1 : 0.2) : 0.6;     // de costado, apenas
    r.yaw += d * Math.min(1, dt * (a.afloat ? 1.0 : 1.5) * how * Math.min(1, a.moving));
  }
  /** En el bote: la proa gira de a poco hacia donde querés ir, y se avanza hacia donde mira (más, cuanto más derecho). */
  private steer(a: Agent, dx: number, dz: number, mv: number, dt: number) {
    const b = this.sim.boatById(a.afloat); if (!b) return;
    let da = Math.atan2(dz, dx) - a.facing;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    const turn = (b.kind === 'lancha' ? 2.3 : b.kind === 'canoa' ? 1.9 : b.kind === 'velero' ? 1.1 : 1.5) * dt;
    a.facing += clamp(da, -turn, turn);
    const y = ageYears(a), push = this.run || this.sprint ? (b.kind === 'lancha' ? 1.35 : 1.45) : 1;
    const w = this.sim.weather;
    const want = 4.2 * BOAT[b.kind].speed * push * (y > 66 ? 0.75 : y < 15 ? 0.85 : 1) * (1 - a.needs.dolor * 0.4) * mv * Math.max(0.15, Math.cos(da))
      * (1 - w.storm * (b.kind === 'lancha' ? 0.3 : 0.55));               // con la tormenta, las olas frenan
    this.speed = lerp(this.speed, want, Math.min(1, dt * (b.kind === 'lancha' ? 2.6 : 1.4)));
    this.glide(a, dt);
    if (w.storm > 0.3) {                                               // y el viento te lleva
      const k = w.storm * 0.9 * dt, nx = a.x + Math.cos(w.windDir) * k, nz = a.z + Math.sin(w.windDir) * k;
      if (this.sim.world.heightAt(nx, nz) < -0.22) { a.x = nx; a.z = nz; a.px = a.x; a.pz = a.z; }
    }
  }
  /** El bote avanza hacia la proa; con tierra adelante se frena (y si se puede, se desliza por la costa). */
  private glide(a: Agent, dt: number) {
    const d = this.speed * dt, c = Math.cos(a.facing), sn = Math.sin(a.facing);
    const nx = a.x + c * d, nz = a.z + sn * d;
    if (this.wet(nx, nz)) { a.x = nx; a.z = nz; }
    else if (this.wet(nx, a.z)) { a.x = nx; this.speed *= 0.97; }
    else if (this.wet(a.x, nz)) { a.z = nz; this.speed *= 0.97; }
    else this.speed *= 0.4;
    a.moving = clamp(this.speed / 2.6, 0, 1.4);
    a.y = 0; a.px = a.x; a.pz = a.z; a.py = 0; a.trail.length = 0;
    this.inside = null;
  }
  /** ¿Flota el bote ahí? */
  private wet(x: number, z: number) { const w = this.sim.world; return w.inBounds(x, z) && w.heightAt(x, z) < -0.22; }
  /** Dónde se puede bajar a tierra desde el bote: la orilla más cerca que se pise y que lleve a la isla (no a un islote). */
  private landing(a: Agent, b: Bote): { x: number; z: number } | null {
    const w = this.sim.world, comp = w.compAt(b.x, b.z);
    let best: { x: number; z: number } | null = null, bd = 9;
    for (let k = 0; k < 16; k++) {
      const ang = (k / 16) * Math.PI * 2;
      for (let d = 0.9; d <= 3.1; d += 0.55) {
        const x = a.x + Math.cos(ang) * d, z = a.z + Math.sin(ang) * d;
        if (!w.inBounds(x, z)) break;
        const h = w.heightAt(x, z);
        if (h < 0.05) continue;
        if (h > 1.7 || !w.walkable(x, z) || w.slopeAt(x, z) > 0.55 || w.compAt(x, z) !== comp) break;
        if (d < bd) { bd = d; best = { x, z }; }
        break;
      }
    }
    return best;
  }
  /** Bajar en esta orilla: el bote queda amarrado acá (y la próxima vez se lo viene a buscar acá). */
  private landHere(a: Agent, b: Bote, p: { x: number; z: number }) {
    b.x = p.x; b.z = p.z; b.wx = a.x; b.wz = a.z; b.rot = Math.atan2(a.z - p.z, a.x - p.x);   // la proa mirando al agua
    this.speed = 0;
    order(a, 'bote', [mkStep('amarrar', `amarrar ${elBote(b.kind)}`, b.id)]);
    act(a, this.sim);
  }
  /** ¿Se puede pisar? En el agua, hasta las rodillas; y las barrancas no se trepan (bajarlas, sí). */
  private ground(x0: number, z0: number, x: number, z: number) {
    const w = this.sim.world;
    if (!w.inBounds(x, z)) return false;
    if (this.inside) return true;                                  // adentro, el piso es parejo
    const h = w.heightAt(x, z);
    if (h <= -0.25) return false;
    if (this.onBuilding(x, z) || this.onBuilding(x0, z0)) return true;   // el zócalo y la galería se pisan aunque el cerro siga abajo
    return h - w.heightAt(x0, z0) <= Math.max(0.03, Math.hypot(x - x0, z - z0) * 1.5);
  }
  /** ¿Está sobre el zócalo, la galería o la plataforma de algún edificio? */
  private onBuilding(x: number, z: number) {
    const s = this.sim;
    for (const st of s.structs) {
      if (!st.built || Math.abs(st.x - x) > 9 || Math.abs(st.z - z) > 9) continue;
      const d = s.designById(st.design); if (!d) continue;
      if (d.kind === 'plataforma') { if (Math.abs(x - st.x) < 5 && Math.abs(z - st.z) < 5) return true; continue; }
      if (!roomy(d)) continue;
      const p = toLocal(st, x, z), W = SIZE_W[d.size], D = SIZE_D[d.size];
      if (Math.abs(p.x) <= W / 2 + 0.3 && p.z >= -D / 2 - 0.3 && p.z <= D / 2 + (d.columns ? 1.35 : d.porch ? 1.5 : 0.3)) return true;
    }
    return false;
  }
  private detectInside(a: Agent) {
    const s = this.sim;
    if (a.afloat) { this.inside = null; return; }
    if (this.inside) {
      const st = s.structById(this.inside.st), L = st && st.built ? layoutOf(s, st) : null;
      if (!st || !L) { this.inside = null; return; }
      const p = toLocal(st, a.x, a.z);
      if (Math.abs(p.x) > L.W / 2 - WT * 0.5 || Math.abs(p.z) > L.D / 2 - WT * 0.5) this.inside = null;   // salió por la puerta
      return;
    }
    for (const st of s.structs) {
      if (!st.built || Math.abs(st.x - a.x) > 7 || Math.abs(st.z - a.z) > 7) continue;
      if (!roomy(s.designById(st.design))) continue;
      const L = layoutOf(s, st); if (!L) continue;
      const p = toLocal(st, a.x, a.z);
      if (Math.abs(p.x) < L.W / 2 - WT && Math.abs(p.z) < L.D / 2 - WT && Math.abs(a.y - (st.y + BASE)) < 1.2) { this.inside = { st: st.id, f: 0 }; return; }
    }
  }
  /** A qué altura se pisa: el piso de la planta, el zócalo de piedra, la galería, la plataforma o el suelo. */
  private heightHere(a: Agent): number {
    const s = this.sim;
    if (a.afloat) return 0;
    if (this.inside) { const st = s.structById(this.inside.st); if (st) return st.y + BASE + FH * this.inside.f; }
    let y = Math.max(-0.25, s.world.heightAt(a.x, a.z));
    for (const st of s.structs) {
      if (!st.built || Math.abs(st.x - a.x) > 9 || Math.abs(st.z - a.z) > 9) continue;
      const d = s.designById(st.design); if (!d) continue;
      if (d.kind === 'plataforma') { if (Math.abs(a.x - st.x) < 5 && Math.abs(a.z - st.z) < 5) y = Math.max(y, st.y + 0.5); continue; }
      if (!roomy(d)) continue;
      const p = toLocal(st, a.x, a.z), W = SIZE_W[d.size], D = SIZE_D[d.size];
      if (Math.abs(p.x) <= W / 2 + 0.2 && Math.abs(p.z) <= D / 2 + 0.2) y = Math.max(y, st.y + BASE);
      else if (d.columns && Math.abs(p.x) <= W / 2 + 0.2 && p.z > D / 2 && p.z < D / 2 + 1.25) y = Math.max(y, st.y + BASE + 0.14);
      else if (d.porch && Math.abs(p.x) <= W * 0.375 && p.z > D / 2 && p.z < D / 2 + 1.4) y = Math.max(y, st.y + BASE + 0.12);
    }
    return y;
  }
  /** Lo que no se atraviesa: paredes (salvo la puerta), muebles, hornos y torres, columnas, árboles y piedras. */
  private collide(x: number, z: number): { x: number; z: number } {
    const s = this.sim;
    let p = { x, z };
    for (let pass = 0; pass < 3; pass++) {
      for (const st of s.structs) {
        if (!st.built || Math.abs(st.x - p.x) > 12 || Math.abs(st.z - p.z) > 12) continue;
        const d = s.designById(st.design); if (!d) continue;
        if (d.kind === 'pozo') { p = pushCircle(p, st.x, st.z, 1.15 + d.size * 0.25, R); continue; }
        if (d.kind === 'monumento' || d.kind === 'torre') {
          const h = d.kind === 'torre' ? 2.0 : 2.1 * (0.8 + d.size * 0.35);
          const q = toLocal(st, p.x, p.z), r = pushBox(q, 0, 0, h, h, R); p = toWorld(st, r.x, r.z); continue;
        }
        if (!roomy(d)) continue;
        const L = layoutOf(s, st); if (!L) continue;
        const here = this.inside?.st === st.id;
        let q = toLocal(st, p.x, p.z);
        if (Math.abs(q.x) > L.W / 2 + 4 && Math.abs(q.z) > L.D / 2 + 4) continue;
        for (const g of wallSegs(L, here ? this.inside!.f : 0)) q = pushSeg(q, g, R + WT / 2);
        if (here) { for (const o of L.solids) if (o.f === this.inside!.f) q = pushBox(q, o.x, o.z, o.hw, o.hd, R * 0.85); }
        else for (const o of annexes(d, L.W, L.D)) q = 'r' in o ? pushCircle(q, o.x, o.z, o.r, R) : pushBox(q, o.x, o.z, o.hw, o.hd, R);
        p = toWorld(st, q.x, q.z);
      }
      if (this.inside) continue;
      for (const r of s.world.res) {
        if (r.dead || Math.abs(r.x - p.x) > 2.5 || Math.abs(r.z - p.z) > 2.5) continue;
        const rr = r.kind === 'arbol' ? 0.3 * r.scale : r.kind === 'roca' ? 0.55 * r.scale : 0;
        if (rr) p = pushCircle(p, r.x, r.z, rr, R);
      }
    }
    return p;
  }

  // ------------------------------------------------------------------ qué podés hacer acá
  /** El lugar de la casa que tenés al lado (la cama, la silla, el arcón, la escalera). */
  spotHere(): { st: Structure; sp: Spot } | null {
    const a = this.agent, s = this.sim;
    if (!a || !this.inside) return null;
    const st = s.structById(this.inside.st); if (!st) return null;
    const L = layoutOf(s, st); if (!L) return null;
    const p = toLocal(st, a.x, a.z);
    let best: Spot | null = null, bd = Infinity;
    for (const q of L.spots) {
      if (q.f !== this.inside.f) continue;
      const dd = Math.hypot(q.x - p.x, q.z - p.z), lim = q.kind === 'cama' ? 1.5 : q.kind === 'suelo' ? 0.5 : 0.9;
      if (dd < lim && dd < bd) { bd = dd; best = q; }
    }
    return best ? { st, sp: best } : null;
  }
  /** Con quién podés hablar (el más cerca, adelante). */
  personHere(): Agent | null {
    const a = this.agent; if (!a) return null;
    let best: Agent | null = null, bd = TALK_RANGE;
    for (const b of this.sim.agents) {
      if (!b.alive || b.id === a.id || Math.abs(b.ry - a.y) > 1.4) continue;
      const d = dist(a.x, a.z, b.rx, b.rz);
      const ahead = Math.cos(Math.atan2(b.rz - a.z, b.rx - a.x) - a.facing);
      const score = d - ahead * 0.5;
      if (d < TALK_RANGE && score < bd) { bd = score; best = b; }
    }
    return best;
  }
  actions(): Act[] {
    const a = this.agent; if (!a || this.talk) return [];
    const s = this.sim, out: Act[] = [];
    const step = a.plan?.steps[a.plan.i];
    const baby = ageYears(a) < 1.2;
    const g = partyNow(s), atParty = !!g && step?.op === 'reunirse' && step.a1 === g.id;
    if (step) out.push({ id: 'dejar', label: step.op === 'dormir' ? (baby ? 'Despertarte' : 'Levantarte') : atParty ? 'Irte de la fiesta' : 'Dejar lo que hacés',
      run: () => { a.plan = null; a.opTimer = 0; prefer.delete(a.id); if (g) leaveDance(g, a); } });
    if (baby && !a.stranded && !a.escort && !a.lost) { this.babyActs(a, step?.op === 'dormir', out); return out; }
    const stuck = a.stranded || !!a.escort || !!a.lost || bedridden(a) || ageYears(a) < 1.2 || !!a.swim;
    if (stuck) return out.filter(x => !(a.swim && x.id === 'dejar'));      // nadando no se deja de nadar
    const b = this.personHere();
    const talkAct = b ? { id: 'hablar', label: `Hablar con ${b.name}`, run: () => this.startTalk(b) } : null;
    if (a.afloat) { this.boatActs(a, out); if (talkAct) out.push(talkAct); return out; }
    if (g) {                                                    // la noche de la fiesta: primero la fiesta
      const fun: Act[] = [];
      this.partyActs(a, g, step, fun);
      if (atParty || (g.open && hourOf(s.tick) < 23)) out.unshift(...fun); else out.push(...fun);
      if (atParty) { if (talkAct) out.splice(fun.length, 0, talkAct); return out; }
    }
    if (talkAct && b && dist(a.x, a.z, b.rx, b.rz) < 1.5) out.push(talkAct);
    if (s.weather.storm >= 0.4 && !roofAt(s, a.x, a.z) && step?.op !== 'esperar' && a.plan?.goal !== 'refugio')   // la tormenta encima, a la intemperie
      out.unshift({ id: 'refugio', label: a.home && dist(a.x, a.z, s.structById(a.home)?.x ?? 1e9, s.structById(a.home)?.z ?? 1e9) < 90 ? 'Correr a casa' : 'Guarecerte de la tormenta',
        run: () => { if (!adopt(a, s, 'refugio')) this.tell('No hay dónde meterse'); } });
    if (!step) {
      const night = isNight(s.tick) || hourOf(s.tick) >= 21;
      const here = this.spotHere();
      if (here) this.spotActs(a, here.st, here.sp, night, out);
      if (!this.inside) this.outsideActs(a, out);
      const L = this.inside ? layoutOf(s, s.structById(this.inside.st)!) : null;
      // en la casa: lo que hay en el arcón, la cena con los suyos
      if (this.inside && L) {
        const st = s.structById(this.inside.st)!;
        if (!here || here.sp.kind !== 'asiento') {
          const h = hourOf(s.tick);
          if (st.id === a.home && h >= 19 && h <= 22 && a.dinnerDay !== s.day && residents(s, st.id).some(r => r.id !== a.id && dist(r.x, r.z, st.x, st.z) < 40))
            out.push({ id: 'cena', label: 'Llamar a cenar', run: () => this.dinner(a, st) });
        }
      }
      if (!this.inside || !here) out.push({ id: 'sentarse', label: 'Sentarte un rato', run: () => this.rest(a, this.inside ? s.structById(this.inside.st) : null) });
    }
    if (talkAct && !out.some(x => x.id === 'hablar')) out.splice(step ? 1 : 0, 0, talkAct);
    return out;
  }
  /** En el agua: pescar acá, volver a la orilla, amarrar donde se amarra o bajar en otra playa. */
  private boatActs(a: Agent, out: Act[]) {
    const s = this.sim, bt = s.boatById(a.afloat); if (!bt) return;
    const op = a.plan?.steps[a.plan.i]?.op;
    const atHome = dist(a.x, a.z, bt.wx, bt.wz) < 3.2;
    if (op !== 'pescarMar') out.push({ id: 'pescarMar', label: 'Pescar acá', run: () => { this.speed = 0; order(a, 'oficio', [mkStep('pescarMar', 'pescar mar adentro', bt.id, (a.inv.pescado ?? 0) + 3)]); } });
    if (atHome) out.push({ id: 'amarrar', label: `Amarrar ${elBote(bt.kind)}`, run: () => { this.speed = 0; order(a, 'bote', [mkStep('amarrar', `amarrar ${elBote(bt.kind)}`, bt.id)]); act(a, s); } });
    else {
      const land = this.landing(a, bt);
      if (land) out.push({ id: 'desembarcar', label: 'Bajar a tierra acá', run: () => this.landHere(a, bt, land) });
      if (op !== 'remar') out.push({ id: 'volver', label: 'Volver a la orilla', run: () => { this.speed = 0; order(a, 'bote', backToShore(a, s, bt)); } });
    }
  }
  /** En tierra: subir al bote de la casa, seguir con el que está a medio hacer, o empezar uno acá (si hay madera). */
  private shoreBoatActs(a: Agent, out: Act[]) {
    const s = this.sim, w = s.world, y = ageYears(a);
    if (y < 12 || this.inside) return;
    const ours = (b: Bote) => b.owner === a.id || (!!a.home && s.byId(b.owner)?.home === a.home);
    const bt = s.fleet.find(b => b.prog >= 1 && b.hp > 0 && !b.out && ours(b) && dist(a.x, a.z, b.x, b.z) < 3.4);
    if (bt) out.push({ id: 'zarpar', label: `Subir ${alBote(bt.kind)}`, run: () => { this.speed = 0; order(a, 'bote', [mkStep('zarpar', `subir ${alBote(bt.kind)}`, bt.id)]); act(a, s); } });   // se sube ya, sin esperar al reloj
    if (bt && bt.owner === a.id && needsFix(bt, s) && (a.inv.madera ?? 0) >= fixWood(bt))   // golpeado, y con la madera encima
      out.push({ id: 'arreglarBote', label: `Arreglar ${elBote(bt.kind)}`, run: () => order(a, 'bote', [mkStep('arreglarBote', `arreglar ${elBote(bt.kind)}`, bt.id)]) });
    const wip = s.fleet.find(b => b.prog < 1 && b.owner === a.id);
    if (wip) {
      if (dist(a.x, a.z, wip.x, wip.z) < 4) out.push({ id: 'hacerBote', label: `Seguir con ${elBote(wip.kind)}`, run: () => order(a, 'bote', [mkStep('hacerBote', `seguir con ${elBote(wip.kind)}`, wip.id)]) });
      return;
    }
    if (bt || y < 16 || !a.know.has('tala') || w.waterDist(a.x, a.z) > 1) return;
    const kind = bestKind(a, s), mine = s.boatOf(a);
    if (mine && BOAT_RANK.indexOf(kind) <= BOAT_RANK.indexOf(mine.kind) && mine.hp > 0.2) return;   // ya tiene uno igual de bueno
    const h = w.heightAt(a.x, a.z);
    if (h < 0.05 || h > 1.6 || w.slopeAt(a.x, a.z) > 0.5 || (a.inv.madera ?? 0) < BOAT[kind].wood || !waterFrom(s, a.x, a.z)) return;
    out.push({ id: 'hacerBote', label: `Hacer ${unBote(kind)} acá`, run: () => order(a, 'bote', [mkStep('hacerBote', `hacer ${unBote(kind)}`, 0, 0, kind, a.x, a.z)]) });
  }
  /** La fiesta del desembarco: ir (o quedarte), bailar en la ronda o de a dos, picar de la mesa, brindar, contarles a
   *  los chicos cómo llegaron. Lo que se puede depende de quién sos: tu pareja, si estás solo, si sos de los que llegaron. */
  private partyActs(a: Agent, g: Gathering, step: Step | undefined, out: Act[]) {
    const s = this.sim, y = ageYears(a), h = hourOf(s.tick);
    if (y < 4) return;
    const there = step?.op === 'reunirse' && step.a1 === g.id;
    const going = !!a.plan?.steps.some(x => x.op === 'reunirse' && x.a1 === g.id);
    const near = !this.inside && dist(a.x, a.z, g.x, g.z) < 14;
    if (!there) {
      if (going) return;                                          // ya vas para allá
      if (near) out.push({ id: 'fiesta', label: g.open ? 'Quedarte en la fiesta' : 'Esperar la fiesta', run: () => this.stay(a, g) });
      else if (g.open || g.start - s.tick <= 8) out.push({ id: 'fiesta', label: 'Ir a la fiesta', run: () => this.toParty(a, g) });
      return;
    }
    if (!g.open) return;
    const first = (b: Agent) => b.name.split(' ')[0];
    const inv = danceAsk(s, g, a);                                  // te sacaron a bailar: primero, contestar
    if (inv) {
      out.push({ id: 'aceptar', label: `Bailar con ${first(inv)}`, run: () => { acceptDance(s, g, a, inv); this.tell(`Bailás con ${first(inv)}`); } });
      out.push({ id: 'rechazar', label: `Decirle que no a ${first(inv)}`, run: () => { declineDance(s, g, a, inv); this.tell(`${first(inv)} se va a la ronda`); } });
    }
    const dn = g.dance?.get(a.id);
    const kid = y < 13;
    // a bailar: de a dos (tu pareja; o, si estás solo, a quien se te anime) o en la ronda, de la mano de todos
    const here = partyHere(s, g).filter(b => b.id !== a.id);
    const p = a.partner ? here.find(b => b.id === a.partner) : undefined;
    if (p && p !== inv && dn !== p.id && y >= 14) out.push({ id: 'bailar', label: `Bailar con ${first(p)}`, run: () => this.ask(a, g, p) });
    const busy = (b: Agent) => { const d = g.dance?.get(b.id); return !!d && d !== a.id; };   // bailando de a dos con otro
    const close = (b: Agent) => dn !== b.id && b.id !== a.partner && b !== inv && !busy(b) && dist(a.x, a.z, b.rx, b.rz) < 7 && b.needs.dolor < 0.3;
    const byDist = (u: Agent, v: Agent) => dist(a.x, a.z, u.rx, u.rz) - dist(a.x, a.z, v.rx, v.rz);
    let n = p && dn !== p.id && y >= 14 ? 1 : 0;
    if (!a.partner && y >= 16) {                                   // estás solo: a quien te guste
      const pool = here.filter(b => close(b) && !b.partner && b.sex !== a.sex && ageYears(b) >= 16 && Math.abs(ageYears(b) - y) <= 12 && !bloodOf(a, b))
        .sort(byDist).slice(0, 2);
      for (const b of pool) { out.push({ id: `bailar-${b.id}`, label: `Sacar a bailar a ${first(b)}`, run: () => this.ask(a, g, b) }); n++; }
    }
    // los tuyos y tus amigos: un hijo, tu madre, un hermano, alguien que querés mucho
    const mine = here.filter(b => close(b) && (bloodOf(a, b) || opinion(a, b.id).aff >= 0.45) && !out.some(x => x.id === `bailar-${b.id}`)
      && ageYears(b) >= 4 && (bloodOf(a, b) || (ageYears(b) >= 13 && !(b.partner && here.some(x => x.id === b.partner)))))   // el amigo con su pareja en la fiesta, baila con ella
      .sort((u, v) => (bloodOf(a, v) ? 1 : 0) - (bloodOf(a, u) ? 1 : 0) || byDist(u, v));
    for (const b of mine.slice(0, Math.max(0, 3 - n))) out.push({ id: `bailar-${b.id}`, label: `Bailar con ${first(b)}`, run: () => this.ask(a, g, b) });
    if (dn === undefined) out.push({ id: 'ronda', label: kid ? 'Correr en la ronda' : 'Sumarte a la ronda', run: () => { joinDance(s, g, a); this.tell(kid ? '¡A correr!' : 'Te suman a la ronda'); } });
    else out.push({ id: 'nobailar', label: 'Dejar de bailar', run: () => { this.offFloor(a, g); this.tell('Te sentás a mirar'); } });
    if (g.food > 0 && a.needs.hambre > 0.12) out.push({ id: 'mesa', label: 'Picar algo de la mesa', run: () => { if (partyEat(s, g, a)) this.tell(g.food ? 'Comés de lo que trajo cada casa' : 'Te comés lo último que quedaba'); } });
    if (canToast(s, g, a)) out.push({ id: 'brindar', label: 'Levantar el vaso', run: () => this.tell(`«${partyToast(s, g, a)}»`) });
    if (h >= 20 && canTell(g, a) && here.some(b => ageYears(b) >= 4 && ageYears(b) < 18))
      out.push({ id: 'contar', label: 'Contarles a los chicos cómo llegaron', run: () => { const n = partyStory(s, g, a); this.tell(n === 1 ? 'Te escucha con la boca abierta' : `${n} chicos te escuchan con la boca abierta`); } });
  }
  /** Ir a la plaza (al lugar de cada cual alrededor del fogón) y quedarse. */
  private toParty(a: Agent, g: Gathering) {
    const p = spotAt(this.sim, g, a);
    order(a, 'deber', [mkStep('ir', gatherGo(g, a), 0, 0, '', p.x, p.z), mkStep('reunirse', gatherBe(g, a), g.id)]);
  }
  /** Quedarte: si estás lejos del fogón, primero te acercás a tu lugar en la ronda de gente. */
  private stay(a: Agent, g: Gathering) {
    const p = spotAt(this.sim, g, a);
    if (dist(a.x, a.z, p.x, p.z) > 2.5) this.toParty(a, g);
    else order(a, 'deber', [mkStep('reunirse', gatherBe(g, a), g.id)]);
  }
  /** Sacar a bailar: dice que sí o que no según lo que siente por vos, si está con alguien, si está cansado. */
  private ask(a: Agent, g: Gathering, b: Agent) {
    const s = this.sim, first = (x: Agent) => x.name.split(' ')[0];
    if (joinDance(s, g, a, b)) { this.tell(b.id === a.partner ? `Bailás con ${first(b)}` : `${first(b)} te da la mano`); return; }
    const o = opinion(b, a.id).aff, mate = b.partner && b.partner !== a.id ? s.byId(b.partner) : undefined;
    const tired = b.needs.sueno > 0.75 || b.needs.dolor > 0.3, f = b.sex === 'f';
    if (bloodOf(a, b)) {                                           // los tuyos dicen que no a su manera
      this.tell(`${first(b)}: «${a.children.includes(b.id) ? (tired ? `Estoy cansad${f ? 'a' : 'o'}, ${a.sex === 'f' ? 'mamá' : 'papá'}` : `Ahora no, ${a.sex === 'f' ? 'mamá' : 'papá'}`)
        : b.children.includes(a.id) ? (tired ? 'Ya no tengo piernas para esto' : 'Andá a bailar con los de tu edad') : tired ? 'Estoy muert' + (f ? 'a' : 'o') : 'Ni loc' + (f ? 'a' : 'o') + ', con vos no'}»`);
      return;
    }
    if (b.id === a.partner) { this.tell(`${first(b)}: «${tired ? 'Estoy muert' + (f ? 'a' : 'o') + ', después' : 'Ahora no, mirá'}»`); return; }
    this.tell(mate ? `${first(b)}: «Gracias, pero bailo con ${first(mate)}»`
      : o < -0.25 ? `${first(b)}: «${b.sex === 'f' ? 'Ni loca' : 'Ni loco'}»`
      : b.needs.sueno > 0.6 ? `${first(b)}: «Estoy muerto de cansancio»`.replace('muerto', b.sex === 'f' ? 'muerta' : 'muerto')
      : o < 0.05 ? `${first(b)}: «No, gracias»` : `${first(b)}: «Más tarde, capaz»`);
  }
  /** Salir de la pista: quedás donde estabas bailando (no vuelve de golpe a donde estaba parado). */
  private offFloor(a: Agent, g: Gathering) {
    if (!g.dance?.has(a.id)) return;
    leaveDance(g, a);
    if (dist(a.x, a.z, a.rx, a.rz) < 8 && this.sim.world.walkable(a.rx, a.rz)) { a.x = a.rx; a.z = a.rz; a.px = a.x; a.pz = a.z; a.trail.length = 0; }
  }
  private rest(a: Agent, st: Structure | null | undefined) { order(a, 'vagar', [mkStep('esperar', 'descansar un rato', st ? st.id : 0, 6)]); }
  private dinner(a: Agent, st: Structure) {
    order(a, 'cena', [mkStep('cenar', 'cenar en familia', st.id)]);
    let n = 0;
    for (const r of residents(this.sim, st.id)) {
      if (r.id === a.id || !r.alive || ageYears(r) < 4 || r.plan?.steps[r.plan.i]?.op === 'dormir' || dist(r.x, r.z, st.x, st.z) > 40) continue;
      if (adopt(r, this.sim, 'cena')) n++;
    }
    this.tell(n ? 'Ya vienen a la mesa' : 'No hay nadie para cenar');
  }
  /** Un bebé no camina ni habla: duerme, y llora para que venga su madre (o su padre) a acunarlo. */
  private babyActs(a: Agent, asleep: boolean, out: Act[]) {
    const s = this.sim;
    if (!asleep) {
      const night = isNight(s.tick) || hourOf(s.tick) >= 21;
      out.push({ id: 'dormir', label: 'Dormirte', run: () => order(a, 'sueno', [mkStep('dormir', night ? 'dormir' : 'dormir la siesta', this.inside?.st ?? 0, night ? 0 : 8)]) });
    }
    out.push({ id: 'llorar', label: 'Llorar', run: () => {
      if (asleep) { a.plan = null; a.opTimer = 0; prefer.delete(a.id); }
      const ps = [a.parents[1], a.parents[0]].map(id => (id ? s.byId(id) : undefined)).filter((p): p is Agent => !!p && p.alive && p.id !== s.ctrl);
      const p = ps.find(q => !q.stranded && !q.lost && !q.escort && !bedridden(q));
      if (!p) { this.tell(ps.length ? 'Nadie puede venir ahora' : 'Nadie viene…'); return; }
      const coming = p.duties.some(d => d.kind === 'cuna' && d.who === a.id && d.until > s.tick);
      addDuty(s, p, 'cuna', a.id, 0, a.x, a.z, 2, 2.2);
      this.tell(coming ? `Ya viene ${p.name}` : `¡Buaaa! ${p.name} te oye`);
    } });
  }
  private spotActs(a: Agent, st: Structure, sp: Spot, night: boolean, out: Act[]) {
    const s = this.sim;
    const mine = st.id === a.home || st.owner === a.id;
    const sit = (label: string, goal: string, steps: ReturnType<typeof mkStep>[]) => out.push({ id: sp.kind, label, run: () => { prefer.set(a.id, { st: st.id, spot: sp }); order(a, goal, steps); } });
    switch (sp.kind) {
      case 'cama': {
        const fam = !sp.who || sp.who === a.id || sp.who === a.partner || a.children.includes(sp.who) || a.parents.includes(sp.who);
        if (!fam && !mine && st.kind === 'choza') { const o = s.byId(sp.who); out.push({ id: 'cama', label: `La cama de ${o?.name ?? 'otro'}`, run: () => this.tell('No es tu cama') }); break; }
        sit(night || a.needs.sueno > 0.6 ? 'Acostarte a dormir' : 'Echarte una siesta', 'sueno', [mkStep('dormir', night ? 'dormir' : 'dormir la siesta', st.id, night || a.needs.sueno > 0.6 ? 0 : 8)]);
        break;
      }
      case 'asiento': {
        const h = hourOf(s.tick);
        if (st.id === a.home && h >= 19 && h <= 22 && a.dinnerDay !== s.day && residents(s, st.id).some(r => r.id !== a.id))
          out.push({ id: 'cena', label: 'Cenar en familia', run: () => { prefer.set(a.id, { st: st.id, spot: sp }); this.dinner(a, st); } });
        const f = FOOD.find(it => (a.inv[it] ?? 0) > 0);
        if (f && a.needs.hambre > 0.2) sit(`Comer ${ITEMS[f].label.toLowerCase()}`, 'hambre', [mkStep('esperar', 'comer', st.id, 2), mkStep('comer', 'comer', st.id, 0, f)]);
        sit(sp.label === 'el escritorio' || sp.label === 'la computadora' ? 'Sentarte al escritorio' : 'Sentarte', 'vagar', [mkStep('esperar', 'descansar', st.id, 6)]);
        break;
      }
      case 'fuego': {
        const t = layoutOf(s, st)?.tier ?? 0;
        if (t < 4) sit(t === 0 ? 'Sentarte junto al fuego' : 'Calentarte junto al fuego', 'vagar', [mkStep('esperar', 'junto al fuego', st.id, 6)]);
        const f = FOOD.find(it => (a.inv[it] ?? 0) > 0);
        if (f && a.needs.hambre > 0.2) sit(`Comer ${ITEMS[f].label.toLowerCase()}`, 'hambre', [mkStep('esperar', 'comer', st.id, 2), mkStep('comer', 'comer', st.id, 0, f)]);
        break;
      }
      case 'arcon': {
        if (!mine) { out.push({ id: 'arcon', label: 'No es tuyo', run: () => this.tell('Lo de otro no se toca') }); break; }
        const carry = (Object.keys(a.inv) as Item[]).some(it => (a.inv[it] ?? 0) > (FOOD.includes(it) ? 4 : 0) && it !== 'hacha' && it !== 'pico');
        if (carry) out.push({ id: 'guardar', label: 'Guardar lo que llevás', run: () => order(a, 'guardar', [mkStep('guardar', 'guardar en el arcón', st.id)]) });
        const f = FOOD.find(it => (st.stock[it] ?? 0) > 0);
        if (f) out.push({ id: 'sacar', label: `Sacar ${ITEMS[f].label.toLowerCase()}`, run: () => order(a, 'hambre', [mkStep('retirar', `sacar ${ITEMS[f].label.toLowerCase()}`, st.id, 3, f)]) });
        break;
      }
      case 'escalera': {
        const to = sp.to ?? 0;
        out.push({ id: 'escalera', label: to > sp.f ? 'Subir la escalera' : 'Bajar la escalera', run: () => this.stairs(a, st, sp) });
        break;
      }
      case 'trabajo': {
        const B = BUILD[st.kind];
        const works = a.job?.at === st.id || st.owner === a.id;
        if (works && B.produce) sit('Trabajar', 'oficio', [mkStep('turno', 'trabajar', st.id)]);
        else if (works && st.kind === 'ayuntamiento' && a.role === 'presidente') sit('Gobernar', 'poder', [mkStep('gobernar', 'gobernar')]);
        else if (!works && !a.job && isAdult(a) && (B.produce || B.public) && st.workers.length < (B.public ? 4 : 3) && st.owner !== a.id)
          out.push({ id: 'empleo', label: 'Pedir trabajo acá', run: () => order(a, 'oficio', [mkStep('empleo', 'pedir trabajo', st.id)]) });
        break;
      }
      case 'pupitre': {
        if (st.kind === 'escuela' || st.kind === 'universidad') sit('Sentarte a estudiar', 'escuela', [mkStep('estudiar', 'estudiar', st.id)]);
        break;
      }
      case 'suelo': sit('Sentarte en el piso', 'vagar', [mkStep('esperar', 'descansar', st.id, 6)]); break;
    }
  }
  private outsideActs(a: Agent, out: Act[]) {
    const s = this.sim, w = s.world;
    // lo que da la isla
    let best: (typeof w.res)[number] | null = null, bd = 2.6;
    for (const r of w.res) {
      if (r.dead || r.amount <= 0 || Math.abs(r.x - a.x) > 3 || Math.abs(r.z - a.z) > 3) continue;
      if (r.kind !== 'arbol' && r.kind !== 'roca' && r.kind !== 'arbusto' && r.kind !== 'hierba' && r.kind !== 'cueva' && r.kind !== 'pesca') continue;
      const d = dist(a.x, a.z, r.x, r.z) - (r.kind === 'arbol' ? 0.3 * r.scale : r.kind === 'roca' ? 0.55 * r.scale : 0);
      if (d < bd) { bd = d; best = r; }
    }
    if (best) {
      const r = best;
      const [op, label, it]: [Parameters<typeof mkStep>[0], string, Item] = r.kind === 'arbol' ? ['talar', 'Talar el árbol', 'madera'] : r.kind === 'roca' ? ['minar', 'Picar piedra', 'piedra']
        : r.kind === 'arbusto' ? ['forrajear', 'Juntar bayas', 'baya'] : r.kind === 'hierba' ? ['hierba', 'Juntar hierbas', 'hierba']
        : r.kind === 'pesca' ? ['pescar', 'Pescar', 'pescado'] : ['excavar', 'Picar en la mina', 'mineral'];
      if (ageYears(a) >= (r.kind === 'arbusto' || r.kind === 'hierba' ? 5 : r.kind === 'pesca' ? 7 : 13))
        out.push({ id: op, label, run: () => order(a, 'oficio', [mkStep(op, label.toLowerCase(), r.id, (a.inv[it] ?? 0) + (it === 'baya' ? 4 : it === 'pescado' ? 3 : 6))]) });
    }
    this.shoreBoatActs(a, out);
    if (best?.kind !== 'pesca' && w.waterDist(a.x, a.z) <= 1 && ageYears(a) >= 7 && !this.inside)   // en cualquier orilla se puede tirar la línea
      out.push({ id: 'pescar', label: 'Tirar la línea', run: () => order(a, 'oficio', [mkStep('pescar', 'pescar', 0, (a.inv.pescado ?? 0) + 3)]) });
    if (w.waterDist(a.x, a.z) < 2.4) out.push({ id: 'beber', label: 'Tomar agua', run: () => order(a, 'sed', [mkStep('beber', 'tomar agua')]) });
    for (const st of s.structs) {
      if (Math.abs(st.x - a.x) > 9 || Math.abs(st.z - a.z) > 9) continue;
      const d = dist(a.x, a.z, st.x, st.z);
      if (st.kind === 'pozo' && st.built && d < 2.9) out.push({ id: 'pozo', label: 'Sacar agua del pozo', run: () => order(a, 'sed', [mkStep('beber', 'beber del pozo', st.id)]) });
      if (!st.built && d < 4.6) {
        const carried = (Object.keys(st.delivered ?? {}) as Item[]).length >= 0 && (['madera', 'piedra', 'ladrillo', 'vidrio', 'hierro', 'acero'] as Item[]).find(it => (a.inv[it] ?? 0) > 0);
        if (carried) out.push({ id: 'entregar', label: `Dejar ${ITEMS[carried].label.toLowerCase()} en la obra`, run: () => order(a, 'fundar', [mkStep('entregar', 'entregar materiales', st.id)]) });
        if (isAdult(a)) out.push({ id: 'obrar', label: 'Trabajar en la obra', run: () => order(a, 'fundar', [mkStep('obrar', 'construir', st.id)]) });
      }
      if (st.built && d < 5 && st.owner !== a.id) {
        const own = s.byId(st.owner);
        if (own) for (const it of BUILD[st.kind].sells.slice(0, 3)) {
          const n = st.stock[it] ?? 0;
          if (n <= 0) continue;
          const price = askPrice(own, it, n);
          out.push({ id: `comprar-${it}`, label: `Comprar ${ITEMS[it].label.toLowerCase()} · ${price} ⦿`, run: () => order(a, ITEMS[it].food > 0 ? 'hambre' : 'oficio', [mkStep('comprar', `comprar ${ITEMS[it].label.toLowerCase()}`, st.id, 1, it)]) });
        }
      }
    }
    const g = s.graves.find(x => dist(a.x, a.z, x.x, x.z) < 2.4);
    if (g) out.push({ id: 'tumba', label: `Visitar a ${g.name}`, run: () => order(a, 'deber', [mkStep('tumba', 'junto a la tumba', g.id)]) });
    const c = s.camp;
    if (c && !c.out && dist(a.x, a.z, c.x, c.z) < 4.5) {
      if (c.lit) out.push({ id: 'fogon', label: 'Sentarte junto al fuego', run: () => order(a, 'campamento', [mkStep('fogon', 'junto al fuego', 0, 8)]) });
      out.push({ id: 'atizar', label: c.lit ? 'Echarle leña al fuego' : 'Prender el fuego', run: () => order(a, 'campamento', [mkStep('atizar', 'atizar el fuego')]) });
    }
  }
  private stairs(a: Agent, st: Structure, sp: Spot) {
    const L = layoutOf(this.sim, st); if (!L || !this.inside) return;
    const to = sp.to ?? 0;
    const land = L.spots.find(q => q.kind === 'escalera' && q.f === to && q.to === sp.f) ?? L.spots.find(q => q.kind === 'escalera' && q.f === to);
    if (!land) return;
    const w = toWorld(st, land.x, land.z);
    this.inside = { st: st.id, f: to };
    a.x = w.x; a.z = w.z; a.y = st.y + BASE + FH * to;
    a.px = a.x; a.pz = a.z; a.py = a.y; a.trail.length = 0;
    this.manual = true;
  }

  // ------------------------------------------------------------------ lo que haría
  /** Lo que haría en su lugar, con sus razones (en sus palabras). */
  ideas(names: Record<string, string>): Idea[] {
    const a = this.agent; if (!a) return [];
    return rankGoals(a, this.sim, 4).map(g => ({ id: g.id, name: names[g.id] ?? g.id, why: yo(cg.explain(a, this.sim, g.id)) }));
  }
  follow(id: string) {
    const a = this.agent; if (!a) return;
    if (this.talk) this.talk = null;
    this.manual = false;
    if (!adopt(a, this.sim, id)) { this.tell('Ahora no se puede'); return; }
    const first = a.plan?.steps[0]?.op;
    if (a.afloat && a.plan && first !== 'remar' && first !== 'pescarMar' && first !== 'amarrar') a.plan.steps.unshift(...backToShore(a, this.sim));   // primero, a tierra
  }
  /** Lo que estás haciendo (en primera persona). */
  now(): string {
    const a = this.agent; if (!a) return '';
    const st = a.plan?.steps[a.plan.i];
    if (a.stranded) return a.escort ? 'Me llevan a cuestas' : 'Tirado en la arena, sin fuerzas';
    if (a.swim) return 'Nadando hacia la orilla';
    if (a.lost) return 'Perdido: no sé volver';
    if (bedridden(a)) return 'En cama: no me puedo levantar';
    if (!st && a.afloat && !this.talk) {
      const b = this.sim.boatById(a.afloat), k = b?.kind ?? 'bote';
      return a.moving > 0.15 ? (k === 'velero' ? 'Navego' : k === 'lancha' ? 'Ando en lancha' : 'Remo') : `En ${elBote(k)}, mar adentro`;
    }
    if (st?.op === 'reunirse' && !this.talk) {                       // en la fiesta: con quién bailás
      const g = partyNow(this.sim), dn = g && g.id === st.a1 ? g.dance?.get(a.id) : undefined;
      if (dn !== undefined) { const p = dn ? this.sim.byId(dn) : undefined; return p ? `Bailando con ${p.name}` : ageYears(a) < 13 ? 'Corriendo en la ronda' : 'Bailando en la ronda'; }
    }
    return st ? doing(st.label) : this.talk ? `Hablando con ${this.talk.b.name}` : '';
  }
  /** Lo que le pasa por la cabeza: primero el cuerpo, después lo último que pensó. */
  voice(): string {
    const a = this.agent; if (!a) return '';
    const n = a.needs, gx = (m: string, f: string) => (a.sex === 'f' ? f : m);
    if (n.sed > 0.75) return n.sed > 0.9 ? 'Me muero de sed.' : 'Tengo sed.';
    if (n.hambre > 0.72) return n.hambre > 0.9 ? 'Me muero de hambre.' : 'Tengo hambre.';
    if (n.dolor > 0.45) return 'Me duele todo el cuerpo.';
    if (n.sueno > 0.8) return `Estoy muert${gx('o', 'a')} de sueño.`;
    if (n.miedo > 0.5) return 'Tengo miedo.';
    if (n.social > 0.8) return `Me siento sol${gx('o', 'a')}. Necesito hablar con alguien.`;
    const t = a.inner[a.inner.length - 1];
    return t && this.sim.tick - t.t < 96 * 2 ? t.text : '';
  }
  /** Ir a buscar a alguien (camina solo, por donde se puede) y hablarle al llegar. */
  seek(b: Agent) {
    const a = this.agent; if (!a || b.id === a.id || !b.alive) return;
    if (dist(a.x, a.z, b.x, b.z) < TALK_RANGE + 0.4) { this.startTalk(b); return; }
    if (bedridden(a) || a.stranded || a.escort || ageYears(a) < 1.2) { this.tell('No puedo ir'); return; }
    this.talk = null; this.manual = false;
    prefer.delete(a.id);
    order(a, 'compania', [mkStep('irAg', `ir a buscar a ${b.name}`, b.id)]);
    this.seeking = b.id;
  }
  startTalk(b: Agent) {
    const a = this.agent; if (!a) return;
    if (a.plan) a.plan = null;
    this.manual = true;
    this.talk = new Talk(this.sim, a, b);
  }
  /** El tiempo que corre: dormido, la noche pasa volando; en una tarea larga, también. */
  tps(base: number): number {
    const a = this.agent;
    if (!a || this.talk) return base;
    const op = a.plan?.steps[a.plan.i]?.op;
    if (!op) return base;
    if (op === 'dormir') return Math.max(base, 20);
    if (op === 'ir' || op === 'irRec' || op === 'irAg' || op === 'hablar' || op === 'cortejar' || op === 'regalar' || op === 'remar' || op === 'zarpar' || op === 'amarrar') return base;
    if (op === 'reunirse') return base;                             // la fiesta, la boda, el velorio: se viven a su ritmo
    if (op === 'pescarMar') return Math.max(base, 3);
    // sentado (comer, descansar, junto al fuego, estudiar): sin apuro, que se vea; el trabajo largo, más ligero
    if (op === 'esperar' || op === 'comer' || op === 'cenar' || op === 'beber' || op === 'pasatiempo' || op === 'fogon' || op === 'tumba' || op === 'estudiar') return Math.max(base, 1.5);
    return Math.max(base, 6);
  }
  get asleep() { const a = this.agent; return !!a && a.plan?.steps[a.plan.i]?.op === 'dormir'; }
}
