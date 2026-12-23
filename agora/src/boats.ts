// Los botes de la isla: la canoa de un tronco ahuecado, el bote de remos, el velero y la lancha a motor.
// Cada uno es de alguien, tiene su lugar en la orilla, se gasta con los años y se hereda. Con él se sale a pescar
// mar adentro, donde pica más que en la orilla.
import type { Agent } from './agent';
import { ageYears } from './agent';
import type { Sim } from './sim';
import { TICKS_PER_YEAR, TICKS_PER_DAY, dist } from './core';
import { footprint, type Foot } from './design';

export type BoatKind = 'canoa' | 'bote' | 'velero' | 'lancha';
export interface Bote {
  id: number; owner: number; kind: BoatKind;
  x: number; z: number;          // dónde se amarra: en tierra, al borde del agua
  wx: number; wz: number;        // dónde flota cuando está amarrado
  rot: number;                   // hacia el agua
  prog: number;                  // cuánto falta para terminarlo (1: listo y en el agua)
  hp: number;                    // 1 nuevo; en 0 se deshace
  built: number;                 // cuándo se terminó
  out: number;                   // quién lo tiene en el agua (0: amarrado)
  color: number;                 // de qué color lo pintó
  maker: number;                 // quién lo hizo
  adrift?: { x: number; z: number; t: number };   // dado vuelta por la tormenta: flota quilla arriba hasta que el mar lo devuelve
}
export const BOAT: Record<BoatKind, { label: string; fem: boolean; speed: number; wood: number; work: number; reach: number; life: number }> = {
  canoa:  { label: 'canoa',  fem: true,  speed: 0.55, wood: 8,  work: 22, reach: 15, life: 10 },
  bote:   { label: 'bote',   fem: false, speed: 0.62, wood: 12, work: 30, reach: 19, life: 14 },
  velero: { label: 'velero', fem: false, speed: 0.95, wood: 16, work: 40, reach: 28, life: 18 },
  lancha: { label: 'lancha', fem: true,  speed: 1.7,  wood: 10, work: 34, reach: 34, life: 24 },
};
export const BOAT_RANK: BoatKind[] = ['canoa', 'bote', 'velero', 'lancha'];
export const PAINT = [0x2f5d8a, 0xa13a2a, 0x2e6b48, 0xe2dccd, 0x30343a, 0xc98b2b, 0x6a8fa8, 0x7d3f5c];
/** «la canoa», «el velero». */
export const elBote = (k: BoatKind) => (BOAT[k].fem ? 'la ' : 'el ') + BOAT[k].label;
/** «una canoa», «un velero». */
export const unBote = (k: BoatKind) => (BOAT[k].fem ? 'una ' : 'un ') + BOAT[k].label;
/** «a la canoa», «al bote» (para subir). */
export const alBote = (k: BoatKind) => (BOAT[k].fem ? 'a la ' : 'al ') + BOAT[k].label;

/** Lo mejor que sabe hacer: de un tronco ahuecado a una lancha a motor. */
export function bestKind(a: Agent, s: Sim): BoatKind {
  if (a.know.has('electricidad') && s.structs.some(st => st.built && st.kind === 'usina')) return 'lancha';
  if (a.know.has('herreria') && a.skills.pesca + a.skills.carpinteria >= 0.85) return 'velero';
  if (a.know.has('carpinteria')) return 'bote';
  return 'canoa';
}

/** Hacia dónde está el agua honda desde un punto de la orilla, y dónde flotaría el bote amarrado. */
export function waterFrom(s: Sim, x: number, z: number): { rot: number; wx: number; wz: number; deep: number } | null {
  const w = s.world;
  let best: { rot: number; wx: number; wz: number; deep: number } | null = null;
  for (let k = 0; k < 16; k++) {
    const ang = (k / 16) * Math.PI * 2, c = Math.cos(ang), sn = Math.sin(ang);
    let wx = NaN, wz = NaN;
    for (let d = 1.4; d <= 3.4; d += 0.4) {
      const px = x + c * d, pz = z + sn * d;
      if (!w.inBounds(px, pz)) break;
      if (w.heightAt(px, pz) < -0.35) { wx = px; wz = pz; break; }
    }
    if (wx !== wx) continue;
    const far = -w.heightAt(x + c * 6, z + sn * 6);                      // que más allá siga habiendo agua
    if (far < 0.5) continue;
    const deep = far - w.heightAt(wx, wz) * 0.5;
    if (!best || deep > best.deep) best = { rot: ang, wx, wz, deep };
  }
  return best;
}

/** ¿Hay un edificio (o una obra) encima de este punto, o a menos de `pad` de sus paredes? */
export function nearBuilding(s: Sim, x: number, z: number, pad: number): boolean {
  for (const st of s.structs) {
    if (Math.abs(st.x - x) > 16 || Math.abs(st.z - z) > 16) continue;
    const d = s.designById(st.design); if (!d) continue;
    const F = footprint(d, st.x, st.z, st.rot, pad), dx = x - F.cx, dz = z - F.cz;
    if (Math.abs(dx * F.sx + dz * F.sz) <= F.hw && Math.abs(dx * F.fx + dz * F.fz) <= F.hd) return true;
  }
  return false;
}
/** Lo que ocupa un bote en la playa: su amarre y, mientras se hace, los caballetes al costado (ahí no se edifica). */
export function boatFoot(b: Bote): Foot {
  const r = b.prog < 1 ? 2.8 : 1.8;
  return { cx: b.x, cz: b.z, sx: 1, sz: 0, fx: 0, fz: 1, hw: r, hd: r };
}
/** Dónde amarrar un bote nuevo: en la orilla cerca de casa, mejor si es cerca de un pesquero y sin otro bote encima. */
export function chooseMooring(a: Agent, s: Sim): { x: number; z: number; rot: number; wx: number; wz: number } | null {
  const w = s.world, home = a.home ? s.structById(a.home) : undefined;
  const cx = home ? home.x : a.x, cz = home ? home.z : a.z, comp = w.compAt(cx, cz);
  let best: { x: number; z: number; rot: number; wx: number; wz: number } | null = null, bs = Infinity;
  for (let dx = -44; dx <= 44; dx += 2) for (let dz = -44; dz <= 44; dz += 2) {
    const x = cx + dx, z = cz + dz;
    if (dx * dx + dz * dz > 44 * 44 || !w.inBounds(x, z)) continue;
    const h = w.heightAt(x, z);
    if (h < 0.05 || h > 1.6 || !w.walkable(x, z) || w.compAt(x, z) !== comp || w.waterDist(x, z) > 1 || w.slopeAt(x, z) > 0.5) continue;
    let sc = Math.hypot(dx, dz) + h * 2;
    if (s.fleet.some(b => b.hp > 0 && dist(b.x, b.z, x, z) < 3.4)) continue;   // cada bote, su lugar en la playa
    for (const r of w.res) if (r.kind === 'pesca' && !r.dead && dist(r.x, r.z, x, z) < 10) { sc -= 8; break; }
    if (sc >= bs) continue;
    if (nearBuilding(s, x, z, 1.8)) continue;                          // no contra la pared de nadie
    const wf = waterFrom(s, x, z);
    if (!wf) continue;
    bs = sc; best = { x, z, rot: wf.rot, wx: wf.wx, wz: wf.wz };
  }
  return best;
}

/** ¿El camino por el agua de un punto a otro está libre (sin tierra en el medio)? */
export function clearWater(s: Sim, x0: number, z0: number, x1: number, z1: number): boolean {
  const d = dist(x0, z0, x1, z1), n = Math.ceil(d);
  for (let i = 2; i <= n; i++) {
    const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
    if (!s.world.inBounds(x, z) || s.world.heightAt(x, z) > -0.3) return false;
  }
  return true;
}

/** Un lugar mar adentro, frente a donde se amarra, al que se llega derecho por el agua. */
export function seaSpot(s: Sim, b: Bote, reach: number): { x: number; z: number } | null {
  const lim = 96 - 5;
  for (let k = 0; k < 12; k++) {
    const ang = b.rot + s.rng.range(-0.8, 0.8), d = reach * s.rng.range(0.55, 1);
    const x = b.wx + Math.cos(ang) * d, z = b.wz + Math.sin(ang) * d;
    if (Math.abs(x) > lim || Math.abs(z) > lim) continue;
    if (s.world.heightAt(x, z) > -1.1 || !clearWater(s, b.wx, b.wz, x, z)) continue;
    return { x, z };
  }
  return null;
}

/** Los que lo siguen a uno a todos lados (los críos chicos de quien los cría): con ellos no se sale al mar. */
export function tiedToShore(a: Agent, s: Sim): boolean {
  for (const id of a.children) {
    const c = s.byId(id);
    if (c && c.alive && ageYears(c) < 2 && (c.parents[1] ?? c.parents[0]) === a.id) return true;
  }
  return !!a.carrying;
}

/** Cada día: los botes se gastan; el de quien murió pasa a los suyos; el que se deshace, se va. */
export function dailyBoats(s: Sim) {
  for (const b of s.fleet) {
    const o = s.byId(b.owner);
    if (b.prog < 1) {                                                   // a medio hacer: si su dueño ya no está, queda tirado
      if (!o || !o.alive) b.hp -= 1 / (TICKS_PER_YEAR / TICKS_PER_DAY);
      continue;
    }
    b.hp -= 1 / (BOAT[b.kind].life * TICKS_PER_YEAR / TICKS_PER_DAY) * (b.owner ? 1 : 3);
    if (!b.out && o && o.alive && nearBuilding(s, b.x, b.z, 0.9)) {      // le levantaron algo encima del amarre: se muda
      const m = chooseMooring(o, s);
      if (m) { b.x = m.x; b.z = m.z; b.wx = m.wx; b.wz = m.wz; b.rot = m.rot; }
    }
    if (b.owner && (!o || !o.alive) && !b.out) {
      let heir: Agent | null = null;
      const p = o ? s.byId(o.partner) : undefined;
      if (p && p.alive && !s.boatOf(p)) heir = p;
      for (const id of o?.children ?? []) {
        const c = s.byId(id);
        if (!heir && c && c.alive && ageYears(c) >= 14 && !s.boatOf(c)) heir = c;
      }
      b.owner = heir ? heir.id : 0;
      if (heir && o) s.log(`${heir.name} se queda con ${elBote(b.kind)} de ${o.name}`, 'neutral');
    }
  }
  const gone = s.fleet.filter(b => b.hp <= 0 && !b.out && !b.adrift);
  for (const b of gone) {
    const o = s.byId(b.owner);
    if (o && o.alive && b.prog >= 1) s.log(`${elBote(b.kind)[0].toUpperCase()}${elBote(b.kind).slice(1)} de ${o.name} ya no flota: se deshizo de viejo`, 'neutral');
  }
  if (gone.length) s.fleet = s.fleet.filter(b => !gone.includes(b));
}
