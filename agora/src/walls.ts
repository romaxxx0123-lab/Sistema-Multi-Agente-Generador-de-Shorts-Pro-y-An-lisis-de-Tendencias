// Las paredes también son paredes para los que caminan. La gente se mueve por una grilla del terreno que no sabe de
// casas; al dibujarla, cada tramo que cruzaría un edificio se desvía: quien pasa de largo lo rodea por las esquinas,
// quien va adentro entra por la puerta (y sale por ella), y quien quedó parado contra una pared, queda del lado de afuera.
// Es sólo cómo se la ve caminar: la vida de cada uno (adónde va, cuándo llega) no cambia.
import type { Sim } from './sim';
import { SIZE_W, SIZE_D, BASE, roomy } from './interior';
import type { Agent } from './agent';

const M = 0.34;                 // medio cuerpo: nadie roza la pared
const E = 0.06;                 // un poquito más afuera, para que el rodeo no vuelva a tocar la casa
const CELL = 8;

interface Box { id: number; x: number; z: number; y: number; c: number; s: number; hw: number; hd: number; door: number }
interface Pt { x: number; z: number; ign: number }   // ign: la casa por la que este tramo pasa a propósito (la puerta)

export class Walls {
  private boxes: Box[] = [];
  private byId = new Map<number, Box>();
  private grid = new Map<number, Box[]>();
  private sig = '';
  constructor(private s: Sim) {}

  /** Rehace la lista de edificios cuando se termina, se agranda o se cae alguno. */
  sync() {
    let n = 0, sum = 0;
    for (const st of this.s.structs) if (st.built) { n++; sum = (sum * 31 + st.id * 7 + st.design) % 1e9; }
    const sig = `${n}:${sum}`;
    if (sig === this.sig) return;
    this.sig = sig;
    this.boxes = []; this.byId.clear(); this.grid.clear();
    for (const st of this.s.structs) {
      if (!st.built) continue;
      const d = this.s.designById(st.design);
      if (!d) continue;
      let hw: number, hd: number, door = 0;
      const kind = d.kind, size = d.size;
      if (roomy(d)) { hw = SIZE_W[size] / 2; hd = SIZE_D[size] / 2; door = hd; }
      else if (kind === 'pozo') hw = hd = 0.8 + size * 0.2;
      else if (kind === 'monumento') hw = hd = 1.7 * (0.8 + size * 0.35);
      else continue;                                   // la antena y la plataforma: se pasa entre las patas, se sube
      const b: Box = { id: st.id, x: st.x, z: st.z, y: st.y, c: Math.cos(st.rot), s: Math.sin(st.rot), hw: hw + M, hd: hd + M, door };
      this.boxes.push(b); this.byId.set(b.id, b);
      const r = Math.hypot(b.hw, b.hd);
      for (let gx = Math.floor((b.x - r) / CELL); gx <= Math.floor((b.x + r) / CELL); gx++)
        for (let gz = Math.floor((b.z - r) / CELL); gz <= Math.floor((b.z + r) / CELL); gz++) {
          const k = key(gx, gz), l = this.grid.get(k);
          if (l) l.push(b); else this.grid.set(k, [b]);
        }
    }
  }

  has(id: number) { return this.byId.has(id); }
  /** ¿Está adentro de ese edificio (contando el medio cuerpo)? */
  inside(id: number, x: number, z: number) { const b = this.byId.get(id); return !!b && inBox(b, x, z); }
  /** La altura del piso, si está adentro de un edificio con puerta (para que no camine por debajo del piso). */
  floorAt(id: number): number { const b = this.byId.get(id); return b && b.door ? b.y + BASE : -Infinity; }

  /** El piso del edificio (con puerta) en que está ese punto; si no está adentro de ninguno, -Infinity. */
  floorUnder(x: number, z: number): number {
    const l = this.grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (l) for (const b of l) if (b.door && inBox(b, x, z)) { const q = local(b, x, z); if (Math.abs(q.x) < b.hw - M && Math.abs(q.z) < b.hd - M) return b.y + BASE; }
    return -Infinity;
  }

  private near(x0: number, z0: number, x1: number, z1: number): Box[] {
    const out: Box[] = [];
    for (let gx = Math.floor((Math.min(x0, x1) - 1) / CELL); gx <= Math.floor((Math.max(x0, x1) + 1) / CELL); gx++)
      for (let gz = Math.floor((Math.min(z0, z1) - 1) / CELL); gz <= Math.floor((Math.max(z0, z1) + 1) / CELL); gz++) {
        const l = this.grid.get(key(gx, gz));
        if (l) for (const b of l) if (!out.includes(b)) out.push(b);
      }
    return out;
  }

  /** El camino de un tramo (los puntos por los que pasó en este cuarto de hora) con las paredes respetadas.
   *  was: el edificio donde estaba adentro; dest: si ese edificio es adonde va (y se queda). Devuelve el camino y
   *  en qué edificio queda adentro al final (0: afuera). */
  route(pts: number[], was: number, dest: (id: number) => boolean): { tr: number[]; inside: number } {
    const n = pts.length >> 1;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) { const x = pts[i * 2], z = pts[i * 2 + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    const wasB = was ? this.byId.get(was) : undefined;
    const near = this.near(x0, z0, x1, z1);
    if (wasB && !near.includes(wasB)) near.push(wasB);
    if (!near.length) return { tr: pts, inside: 0 };
    const start = { x: pts[0], z: pts[1] }, end = { x: pts[(n - 1) * 2], z: pts[(n - 1) * 2 + 1] };
    let len = 0;
    for (let i = 1; i < n; i++) len += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
    const still = len < 0.05;
    // sigue adentro (duerme, come, trabaja ahí): quieto, o moviéndose adentro; no hay nada que rodear
    if (wasB && wasB.door && dest(wasB.id) && (still || (inBox(wasB, start.x, start.z) && inBox(wasB, end.x, end.z)))) return { tr: pts, inside: wasB.id };
    const head: Pt[] = [], tail: Pt[] = [];
    let inside = 0, headB: Box | undefined, tailB: Box | undefined;

    // dónde empieza: adentro de donde estaba (sale por la puerta), o contra una pared ajena (del lado de afuera)
    const sb = near.find(b => inBox(b, start.x, start.z));
    if (sb && sb === wasB && sb.door) headB = sb;
    else if (sb && still && sb.door && dest(sb.id)) return { tr: pts, inside: sb.id };   // ya estaba ahí adentro (al abrir la isla)
    else if (sb) { const q = pushOut(sb, start.x, start.z); start.x = q.x; start.z = q.z; }
    else if (wasB && wasB.door) headB = wasB;                       // lo dibujábamos adentro: primero sale por la puerta
    // dónde termina: adentro de adonde va (entra por la puerta), o contra una pared ajena (queda afuera)
    const eb = near.find(b => inBox(b, end.x, end.z));
    if (eb && eb.door && eb !== headB && dest(eb.id)) { tailB = eb; inside = eb.id; }
    else if (eb) { const q = pushOut(eb, end.x, end.z); end.x = q.x; end.z = q.z; }
    // va a quedar acomodado adentro (su cama, su silla) pero el paso terminó afuera, cerca: entra por la puerta
    if (!inside) for (const b of near) if (b.door && b !== headB && dest(b.id) && this.closeTo(b, end.x, end.z)) { tailB = b; inside = b.id; break; }

    if (headB) {
      const di = doorIn(headB), dout = doorOut(headB);
      if (inBox(headB, start.x, start.z)) head.push({ x: start.x, z: start.z, ign: headB.id });
      head.push({ ...di, ign: headB.id }, { ...dout, ign: 0 });
      if (!inBox(headB, start.x, start.z)) head.push({ x: start.x, z: start.z, ign: 0 });
    } else head.push({ x: start.x, z: start.z, ign: 0 });
    // lo del medio: los puntos que quedaron adentro de una casa no sirven (el rodeo o la puerta los reemplazan)
    const mid: Pt[] = [];
    for (let i = 1; i < n - 1; i++) {
      const x = pts[i * 2], z = pts[i * 2 + 1];
      if (near.some(b => inBox(b, x, z))) continue;
      mid.push({ x, z, ign: 0 });
    }
    if (tailB) {
      tail.push({ ...doorOut(tailB), ign: tailB.id }, { ...doorIn(tailB), ign: tailB.id });
      tail.push(inBox(tailB, end.x, end.z) ? { x: end.x, z: end.z, ign: 0 } : { ...stepIn(tailB), ign: 0 });
    } else tail.push({ x: end.x, z: end.z, ign: 0 });

    const path = [...head, ...mid, ...tail];
    // cada tramo que todavía cruza un edificio, lo rodea por el lado más corto
    const out: number[] = [];
    for (let i = 0; i < path.length; i++) {
      const a = path[i];
      out.push(a.x, a.z);
      if (i === path.length - 1) break;
      let ax = a.x, az = a.z;
      const bx = path[i + 1].x, bz = path[i + 1].z;
      for (let guard = 0; guard < 8; guard++) {
        let best: { b: Box; t0: number; t1: number } | null = null;
        for (const b of near) {
          if (b.id === a.ign || inBox(b, a.x, a.z) || inBox(b, bx, bz)) continue;
          const c = clip(b, ax, az, bx, bz);
          if (c && (!best || c[0] < best.t0)) best = { b, t0: c[0], t1: c[1] };
        }
        if (!best) break;
        const way = around(best.b, ax + (bx - ax) * best.t0, az + (bz - az) * best.t0, ax + (bx - ax) * best.t1, az + (bz - az) * best.t1);
        for (const p of way) out.push(p.x, p.z);
        const last = way[way.length - 1];
        ax = last.x; az = last.z;
      }
    }
    return { tr: out, inside };
  }
  private closeTo(b: Box, x: number, z: number) { const l = local(b, x, z); return Math.abs(l.x) < b.hw + 2.6 && Math.abs(l.z) < b.hd + 2.6; }
}

/** Adónde va (o dónde se queda) alguien, para saber si entra a un edificio: donde lo acomodan (su cama, su silla), el
 *  edificio de lo que está haciendo, su casa si lo que hace no es en otro lado, y donde estaba si no tiene nada que hacer. */
export function destOf(s: Sim, w: Walls, a: Agent, placedIn: number, was: number): (id: number) => boolean {
  const step = a.plan?.steps[a.plan.i];
  const there = !!step && (step.x !== 0 || step.z !== 0);
  const target = !!step && step.a1 > 0 && !!s.structById(step.a1);
  return (id: number) => id === placedIn
    || (!!step && (step.a1 === id || (there && w.inside(id, step.x, step.z))))
    || (!step && id === was)
    || (id === a.home && !target && !there);
}

const key = (gx: number, gz: number) => ((gx + 512) << 11) | (gz + 512);
function local(b: Box, x: number, z: number) { const dx = x - b.x, dz = z - b.z; return { x: dx * b.c - dz * b.s, z: dx * b.s + dz * b.c }; }
function world(b: Box, lx: number, lz: number) { return { x: b.x + lx * b.c + lz * b.s, z: b.z - lx * b.s + lz * b.c }; }
function inBox(b: Box, x: number, z: number) { const l = local(b, x, z); return Math.abs(l.x) < b.hw && Math.abs(l.z) < b.hd; }
const doorOut = (b: Box) => world(b, 0, b.door + M + 0.5);
const doorIn = (b: Box) => world(b, 0, b.door - 0.5);
const stepIn = (b: Box) => world(b, 0, Math.max(0, b.door - 1.1));
/** Del lado de afuera, por la pared más cercana. */
function pushOut(b: Box, x: number, z: number) {
  const l = local(b, x, z);
  if (b.hw - Math.abs(l.x) < b.hd - Math.abs(l.z)) l.x = (l.x < 0 ? -1 : 1) * (b.hw + E);
  else l.z = (l.z < 0 ? -1 : 1) * (b.hd + E);
  return world(b, l.x, l.z);
}
/** Dónde entra y sale el tramo del rectángulo (0..1), si lo cruza. */
function clip(b: Box, ax: number, az: number, bx: number, bz: number): [number, number] | null {
  const p = local(b, ax, az), q = local(b, bx, bz), dx = q.x - p.x, dz = q.z - p.z;
  let t0 = 0, t1 = 1;
  const edges: [number, number][] = [[-dx, p.x + b.hw], [dx, b.hw - p.x], [-dz, p.z + b.hd], [dz, b.hd - p.z]];
  for (const [pp, qq] of edges) {
    if (pp === 0) { if (qq <= 0) return null; continue; }
    const r = qq / pp;
    if (pp < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
    else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return t1 - t0 > 1e-3 ? [t0, t1] : null;
}
/** Bordeando el rectángulo desde donde entraría hasta donde saldría, por el lado más corto, un poco afuera. */
function around(b: Box, ex: number, ez: number, xx: number, xz: number): { x: number; z: number }[] {
  const hw = b.hw, hd = b.hd, P = 4 * hw + 4 * hd;
  const per = (lx: number, lz: number) => {
    const db = Math.abs(lz + hd), dr = Math.abs(lx - hw), dt = Math.abs(lz - hd), dl = Math.abs(lx + hw), m = Math.min(db, dr, dt, dl);
    if (m === db) return lx + hw;
    if (m === dr) return 2 * hw + (lz + hd);
    if (m === dt) return 2 * hw + 2 * hd + (hw - lx);
    return 4 * hw + 2 * hd + (hd - lz);
  };
  const le = local(b, ex, ez), lx = local(b, xx, xz);
  const sE = per(le.x, le.z), sX = per(lx.x, lx.z);
  const fwd = ((sX - sE) % P + P) % P, dir = fwd <= P - fwd ? 1 : -1, span = dir > 0 ? fwd : P - fwd;
  const corners = [{ s: 0, x: -1, z: -1 }, { s: 2 * hw, x: 1, z: -1 }, { s: 2 * hw + 2 * hd, x: 1, z: 1 }, { s: 4 * hw + 2 * hd, x: -1, z: 1 }];
  const on = corners
    .map(c => ({ c, d: dir > 0 ? ((c.s - sE) % P + P) % P : ((sE - c.s) % P + P) % P }))
    .filter(o => o.d > 1e-6 && o.d < span - 1e-6)
    .sort((a, b2) => a.d - b2.d);
  const off = (l: { x: number; z: number }) => {          // el punto, corrido hacia afuera de su pared
    const ax = Math.abs(Math.abs(l.x) - hw), az = Math.abs(Math.abs(l.z) - hd);
    return ax < az ? world(b, (l.x < 0 ? -1 : 1) * (hw + E), l.z) : world(b, l.x, (l.z < 0 ? -1 : 1) * (hd + E));
  };
  return [off(le), ...on.map(o => world(b, o.c.x * (hw + E), o.c.z * (hd + E))), off(lx)];
}
