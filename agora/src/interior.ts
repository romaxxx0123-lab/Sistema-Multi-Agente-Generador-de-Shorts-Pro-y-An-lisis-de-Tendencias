// Por dentro. Cada casa y cada taller tiene piso, paredes, muebles y un lugar para cada uno: la cama grande de la
// pareja, los catres de los chicos, la cuna; el fuego (un fogón de piedras en la choza de troncos, un hogar con campana,
// una cocina de hierro, una cocina eléctrica); la mesa con lo que hay para comer, el arcón, el hacha contra la pared,
// los libros en el estante. Lo que hay depende de lo que se sabe en la isla, de lo que da la casa (troncos o vidrio y
// acero), de quiénes viven ahí y de lo que tienen. Los talleres tienen lo suyo: el banco del carpintero, el horno del
// panadero, la fragua y el yunque, los pupitres de la escuela, las camas del hospital.
import * as THREE from 'three';
import type { Sim } from './sim';
import { Agent, ageYears } from './agent';
import type { Structure } from './structures';
import type { Design } from './design';
import type { Item } from './economy';
import { Kit, box, WALL_COLOR, WALL_PAT, WOOD, STONE, IRON, STEEL, GOLD, Pat, MODERN, tintHue, hash3 } from './kit';
import { dist } from './core';
import { bedridden } from './events';

export const FH = 2.1, BASE = 0.25, WT = 0.14;           // alto de cada planta, zócalo, grosor de las paredes
export const DOOR_W = 0.86;                               // el vano de la puerta: pasa una persona
export const SIZE_W = [0, 3.0, 4.4, 6.0], SIZE_D = [0, 2.6, 3.6, 4.8];
/** Tiene adentro: lo que tiene paredes y puerta (el pozo, el monumento, la antena y la plataforma, no). */
export const roomy = (d: Design | undefined): d is Design =>
  !!d && d.kind !== 'pozo' && d.kind !== 'monumento' && d.kind !== 'torre' && d.kind !== 'plataforma';

export type Pose = 'pie' | 'tendido' | 'sentado' | 'suelo';
export type SpotKind = 'cama' | 'asiento' | 'fuego' | 'trabajo' | 'pupitre' | 'arcon' | 'escalera' | 'suelo';
export interface Spot {
  kind: SpotKind; f: number;                 // qué es y en qué planta
  x: number; z: number; y: number;           // en el plano del edificio; y: altura del cuerpo sobre el piso de la planta
  rot: number;                               // hacia dónde mira (tendido: hacia dónde va la cabeza), ángulo en el plano
  who: number;                               // de quién es (la cama de cada uno); 0: de cualquiera
  pose: Pose; label: string;
  to?: number;                               // escalera: a qué planta lleva
  wool?: number;                             // cama: el color de la manta
}
export interface Solid { f: number; x: number; z: number; hw: number; hd: number; }
type FurnT = 'cama' | 'cama2' | 'catre' | 'cuna' | 'jergon' | 'jergon2' | 'mesa' | 'fogon' | 'hogar' | 'cocina' | 'cocina2' | 'heladera'
  | 'arcon' | 'canasto' | 'estante' | 'escalera' | 'hueco' | 'alfombra' | 'lampara' | 'banco' | 'caballete' | 'hornoPan' | 'artesa'
  | 'bolsas' | 'mostrador' | 'yunque' | 'fragua' | 'barril' | 'horno' | 'pilas' | 'fardos' | 'cajones' | 'pupitre' | 'pizarron'
  | 'mesaLarga' | 'sitial' | 'estandarte' | 'maquina' | 'generador' | 'tablero' | 'camilla' | 'armario' | 'mesada' | 'globo' | 'escritorio' | 'estanteria';
interface Furn { t: FurnT; f: number; x: number; z: number; phi: number; w: number; d: number; v: number; seats?: number }
export interface Layout {
  st: number; key: string; kind: string; W: number; D: number; floors: number; tier: number;
  spots: Spot[]; solids: Solid[]; furn: Furn[]; light: { f: number; x: number; z: number; y: number } | null;
}

// --------------------------------------------------------------- la época de la casa
/** Qué muebles hay: lo que se sabe hacer en la isla, hasta donde da la casa (en una choza de troncos no hay heladera). */
export function tierOf(s: Sim, d: Design): number {
  const k = s.knownAlive;
  const town = k.has('computacion') ? 5 : s.power || k.has('electricidad') ? 4 : k.has('herreria') || k.has('escritura') ? 3
    : k.has('mamposteria') || k.has('alfareria') ? 2 : k.has('carpinteria') ? 1 : 0;
  const cap = { madera: 1, tabla: 2, adobe: 2, piedra: 3, ladrillo: 4, hormigon: 5, cristal: 5 }[d.wall];
  return Math.min(town, cap);
}

// --------------------------------------------------------------- quiénes viven
let RES: { s: Sim | null; t: number; map: Map<number, Agent[]> } = { s: null, t: -1, map: new Map() };
/** Los de la casa: el dueño, su pareja y después del más grande al más chico. */
export function residents(s: Sim, id: number): Agent[] {
  const t = Math.floor(s.tick / 8);
  if (RES.s !== s || RES.t !== t) {
    RES = { s, t, map: new Map() };
    for (const a of s.agents) if (a.alive && a.home) { let l = RES.map.get(a.home); if (!l) RES.map.set(a.home, l = []); l.push(a); }
    for (const [hid, l] of RES.map) {
      const st = s.structById(hid), own = st ? st.owner : 0;
      const rank = (a: Agent) => (a.id === own ? 0 : own && a.partner === own ? 1 : 2);
      l.sort((p, q) => rank(p) - rank(q) || q.ageDays - p.ageDays);
    }
  }
  return RES.map.get(id) ?? [];
}

// --------------------------------------------------------------- el plano
/** De la planta del edificio al mundo y vuelta (la figura mira hacia +z local). */
export function toWorld(st: { x: number; z: number; rot: number }, lx: number, lz: number) {
  const c = Math.cos(st.rot), s = Math.sin(st.rot);
  return { x: st.x + lx * c + lz * s, z: st.z - lx * s + lz * c };
}
export function toLocal(st: { x: number; z: number; rot: number }, x: number, z: number) {
  const c = Math.cos(st.rot), s = Math.sin(st.rot), dx = x - st.x, dz = z - st.z;
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}
/** Un ángulo del plano, en el mundo (y al revés). */
export const angWorld = (st: { rot: number }, a: number) => a - st.rot;
export const angLocal = (st: { rot: number }, a: number) => a + st.rot;

/** Acomodar muebles: contra una pared o en el medio, sin pisar nada ni tapar la puerta ni la escalera. */
class Pack {
  iw: number; id: number; sol: Solid[] = []; keep: Solid[] = [];
  constructor(public L: Layout, public f: number) {
    this.iw = L.W / 2 - WT; this.id = L.D / 2 - WT;
    for (const o of L.solids) if (o.f === f) this.sol.push(o);
    if (f === 0) this.keep.push({ f, x: 0, z: this.id - 0.5, hw: DOOR_W / 2 + 0.2, hd: 0.55 });   // el paso de la puerta
  }
  free(x: number, z: number, hw: number, hd: number, m = 0.05) {
    const e = 1e-6;
    if (x - hw < -this.iw - e || x + hw > this.iw + e || z - hd < -this.id - e || z + hd > this.id + e) return false;
    for (const o of this.sol) if (Math.abs(x - o.x) < hw + o.hw + m && Math.abs(z - o.z) < hd + o.hd + m) return false;
    for (const o of this.keep) if (Math.abs(x - o.x) < hw + o.hw && Math.abs(z - o.z) < hd + o.hd) return false;
    return true;
  }
  /** walls: b (fondo), f (frente), l (izquierda), r (derecha), m (en el medio). El frente del mueble mira al cuarto. */
  fit(w: number, d: number, walls: string, score: (x: number, z: number, phi: number) => number, step = 0.05) {
    let best: { x: number; z: number; phi: number; hw: number; hd: number } | null = null, bs = -Infinity;
    const at = (x: number, z: number, phi: number, hw: number, hd: number) => {
      if (!this.free(x, z, hw, hd)) return;
      const sc = score(x, z, phi);
      if (sc > bs) { bs = sc; best = { x, z, phi, hw, hd }; }
    };
    const { iw, id } = this;
    if (walls.includes('b')) for (let x = -iw + w / 2; x <= iw - w / 2 + 1e-6; x += step) at(x, -id + d / 2, Math.PI / 2, w / 2, d / 2);
    if (walls.includes('f')) for (let x = -iw + w / 2; x <= iw - w / 2 + 1e-6; x += step) at(x, id - d / 2, -Math.PI / 2, w / 2, d / 2);
    if (walls.includes('l')) for (let z = -id + w / 2; z <= id - w / 2 + 1e-6; z += step) at(-iw + d / 2, z, 0, d / 2, w / 2);
    if (walls.includes('r')) for (let z = -id + w / 2; z <= id - w / 2 + 1e-6; z += step) at(iw - d / 2, z, Math.PI, d / 2, w / 2);
    if (walls.includes('m')) for (let x = -iw + 0.1; x <= iw - 0.1; x += step * 2) for (let z = -id + 0.1; z <= id - 0.1; z += step * 2) {
      at(x, z, Math.PI / 2, w / 2, d / 2);
      if (Math.abs(w - d) > 0.05) at(x, z, 0, d / 2, w / 2);
    }
    return best as { x: number; z: number; phi: number; hw: number; hd: number } | null;
  }
  take(r: { x: number; z: number; hw: number; hd: number }) {
    const o = { f: this.f, x: r.x, z: r.z, hw: r.hw, hd: r.hd };
    this.sol.push(o); this.L.solids.push(o);
  }
}
/** Un punto delante del mueble (a dist del centro, hacia donde mira su frente). */
const ahead = (r: { x: number; z: number; phi: number }, dd: number, side = 0) =>
  ({ x: r.x + Math.cos(r.phi) * dd - Math.sin(r.phi) * side, z: r.z + Math.sin(r.phi) * dd + Math.cos(r.phi) * side });

/** El plano de un edificio terminado: muebles y lugares. Se guarda hasta que cambia la casa o la familia. */
const LAY = new Map<number, Layout>();
/** Al abrir una isla guardada: ningún plano viejo sirve. */
export function clearLayouts() { LAY.clear(); }
export function layoutOf(s: Sim, st: Structure): Layout | null {
  const d = s.designById(st.design);
  if (!st.built || !roomy(d)) return null;
  const tier = tierOf(s, d);
  const res = st.kind === 'choza' ? residents(s, st.id) : [];
  const key = `${st.design}|${tier}|${res.map(a => `${a.id}${a.partner}${ageYears(a) < 2 ? 'b' : ageYears(a) < 9 ? 'c' : ''}`).join(',')}`;
  const c = LAY.get(st.id);
  if (c && c.key === key) return c;
  const L: Layout = { st: st.id, key, kind: st.kind, W: SIZE_W[d.size], D: SIZE_D[d.size], floors: d.floors, tier, spots: [], solids: [], furn: [], light: null };
  if (d.floors > 1) stairs(L);
  if (st.kind === 'choza') dwelling(L, d, res);
  else workplace(L, d, st);
  for (let f = 0; f < L.floors; f++) floorSpots(L, f);
  LAY.set(st.id, L);
  if (LAY.size > 600) LAY.delete(LAY.keys().next().value!);
  return L;
}

function stairs(L: Layout) {
  const iw = L.W / 2 - WT, id = L.D / 2 - WT, w = 0.78, len = Math.min(1.9, 2 * id - 0.5);
  const x = iw - w / 2, z = -id + len / 2;
  for (let f = 0; f < L.floors; f++) {
    const up = f < L.floors - 1, down = f > 0;
    if (up) { L.furn.push({ t: 'escalera', f, x, z, phi: Math.PI / 2, w, d: len, v: 0 }); L.solids.push({ f, x, z, hw: w / 2, hd: len / 2 }); }
    else if (down) { L.furn.push({ t: 'hueco', f, x, z, phi: Math.PI / 2, w, d: len, v: 0 }); L.solids.push({ f, x, z, hw: w / 2, hd: len / 2 }); }
    if (up) L.spots.push({ kind: 'escalera', f, x, z: z + len / 2 + 0.3, y: 0, rot: -Math.PI / 2, who: 0, pose: 'pie', label: 'subir', to: f + 1 });
    if (down) L.spots.push({ kind: 'escalera', f, x: x - w / 2 - 0.32, z: -id + 0.4, y: 0, rot: 0, who: 0, pose: 'pie', label: 'bajar', to: f - 1 });
  }
}

function dwelling(L: Layout, d: Design, res: Agent[]) {
  const t = L.tier, P0 = new Pack(L, 0), iw = L.W / 2 - WT, id = L.D / 2 - WT;
  // el fuego: en la choza, un fogón de piedras; con mampostería, un hogar bajo la chimenea; después, la cocina
  if (t === 0) {
    const r = P0.fit(0.8, 0.8, 'm', (x, z) => -Math.abs(x + L.W * 0.18) - Math.abs(z + L.D * 0.08));
    if (r) { P0.take(r); L.furn.push({ t: 'fogon', f: 0, x: r.x, z: r.z, phi: Math.PI / 2, w: 0.8, d: 0.8, v: 0 }); L.light = { f: 0, x: r.x, z: r.z, y: 0.6 };
      L.spots.push({ kind: 'fuego', f: 0, ...ahead(r, 0.72), y: 0, rot: r.phi + Math.PI, who: 0, pose: 'suelo', label: 'el fogón' }); }
  } else {
    const kind: FurnT = t >= 5 ? 'cocina2' : t === 4 ? 'cocina' : 'hogar';
    const w = kind === 'cocina2' ? Math.min(1.6, L.W - 1.2) : kind === 'cocina' ? 0.8 : 1.0, dd = kind === 'hogar' ? 0.55 : 0.62;
    const r = P0.fit(w, dd, 'bl', (x, z, phi) => -Math.abs(x + L.W * 0.28) * 2 - Math.abs(z + id) * 0.5 + (phi === Math.PI / 2 ? 0.3 : 0));
    if (r) {
      P0.take(r); L.furn.push({ t: kind, f: 0, x: r.x, z: r.z, phi: r.phi, w, d: dd, v: t });
      const fr = ahead(r, dd / 2 + 0.45);
      L.spots.push({ kind: 'fuego', f: 0, ...fr, y: 0, rot: r.phi + Math.PI, who: 0, pose: 'pie', label: kind === 'hogar' ? 'el hogar' : 'la cocina' });
      L.light = { f: 0, ...ahead(r, 0.2), y: kind === 'hogar' ? 0.5 : 1.6 };
      if (kind === 'cocina2') {
        const h = P0.fit(0.62, 0.62, 'blr', (x, z) => -dist(x, z, r.x, r.z));
        if (h) { P0.take(h); L.furn.push({ t: 'heladera', f: 0, x: h.x, z: h.z, phi: h.phi, w: 0.62, d: 0.62, v: 0 }); }
      }
    }
  }
  // la mesa con sus sillas (o, en la choza, los troncos alrededor del fuego)
  const eaters = Math.max(2, Math.min(6, res.length));
  if (t === 0) {
    const fire = L.furn.find(f => f.t === 'fogon');
    if (fire) for (let i = 0; i < eaters; i++) {
      const a = Math.PI / 2 + (i - (eaters - 1) / 2) * 0.95, x = fire.x + Math.cos(a) * 0.78, z = fire.z + Math.sin(a) * 0.78;
      if (!P0.free(x, z, 0.16, 0.16, 0)) continue;
      L.spots.push({ kind: 'asiento', f: 0, x, z, y: 0, rot: a + Math.PI, who: 0, pose: 'suelo', label: 'junto al fuego' });
      if (i % 2 === 0) L.furn.push({ t: 'canasto', f: 0, x: fire.x + Math.cos(a + 0.5) * 1.05, z: fire.z + Math.sin(a + 0.5) * 1.05, phi: 0, w: 0.3, d: 0.3, v: i });
    }
  } else {
    const tw = L.W >= 4 ? 1.2 : 0.86, td = L.W >= 4 ? 0.74 : 0.62;
    const fire = L.furn.find(f => f.t === 'hogar' || f.t === 'cocina' || f.t === 'cocina2');
    const r = P0.fit(tw + 0.1, td + 1.0, 'm', (x, z) => -Math.abs(x - L.W * 0.08) * 0.6 - Math.abs(z - L.D * 0.06) - (fire && dist(x, z, fire.x, fire.z) < 1.4 ? 3 : 0), 0.05)
      ?? P0.fit(tw + 0.1, td + 0.55, 'm', (x, z) => -Math.abs(x) - Math.abs(z), 0.05);
    if (r) {
      P0.take(r);
      const along = r.hw > r.hd ? 0 : Math.PI / 2;                   // el largo de la mesa
      const two = r.hd * 2 >= td + 0.9 || r.hw * 2 >= td + 0.9;
      L.furn.push({ t: 'mesa', f: 0, x: r.x, z: r.z, phi: along + Math.PI / 2, w: tw, d: td, v: t, seats: two ? 2 : 1 });
      const n = Math.min(eaters, two ? 4 : 2);
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1, off = (Math.floor(i / 2) - (n > 2 ? 0.5 : 0)) * (tw * 0.5);
        const nx = Math.cos(along + Math.PI / 2), nz = Math.sin(along + Math.PI / 2);   // hacia las sillas
        const ax = Math.cos(along), az = Math.sin(along);
        const sx = r.x + nx * side * (td / 2 + 0.3) + ax * off, sz = r.z + nz * side * (td / 2 + 0.3) + az * off;
        if (!two && side > 0) continue;
        L.spots.push({ kind: 'asiento', f: 0, x: sx, z: sz, y: 0.46, rot: Math.atan2(-nz * side, -nx * side), who: 0, pose: 'sentado', label: 'la mesa' });
      }
      if (t >= 3) L.furn.push({ t: 'alfombra', f: 0, x: r.x, z: r.z, phi: along, w: tw + 0.9, d: td + 0.9, v: res[0]?.tint ?? 0 });
    }
  }
  // las camas: arriba si hay planta alta; si no entran, abajo; y si no, un jergón en el piso
  const floors = L.floors > 1 ? [...Array(L.floors - 1)].map((_, i) => i + 1).concat([0]) : [0];
  const packs = floors.map(f => (f === 0 ? P0 : new Pack(L, f)));
  const done = new Set<number>();
  const bedFor = (who: number[], kind: FurnT, w: number, dd: number) => {
    for (const P of packs) {
      const r = P.fit(w, dd, 'blrf', (x, z, phi) => dist(x, z, 0, P.f === 0 ? id : -id) * (P.f === 0 ? 1 : 0.2) + (phi === Math.PI / 2 ? 0.25 : 0) - Math.abs(x) * 0.05, 0.05);
      if (!r) continue;
      P.take(r);
      const v = who.length ? (who[0] * 7) % 8 : 0;
      L.furn.push({ t: kind, f: P.f, x: r.x, z: r.z, phi: r.phi, w, d: dd, v });
      // la altura del colchón (ahí se acuesta)
      const top = kind === 'cama' || kind === 'cama2' ? (t >= 4 ? 0.58 : 0.51) : kind === 'catre' ? (t >= 4 ? 0.5 : 0.47) : kind === 'cuna' ? 0.43 : 0.13;
      const c = ahead(r, 0.08);
      if (who.length === 2) {
        for (const [k, side] of [[0, -1], [1, 1]] as [number, number][])
          L.spots.push({ kind: 'cama', f: P.f, ...ahead(r, 0.08, side * 0.33), y: top, rot: r.phi + Math.PI, who: who[k], pose: 'tendido', label: 'la cama', wool: v });
      } else L.spots.push({ kind: 'cama', f: P.f, ...c, y: top, rot: r.phi + Math.PI, who: who[0] ?? 0, pose: 'tendido', label: kind === 'cuna' ? 'la cuna' : 'la cama', wool: v });
      return true;
    }
    return false;
  };
  for (const a of res) {
    if (done.has(a.id)) continue;
    const y = ageYears(a), mate = a.partner ? res.find(b => b.id === a.partner) : undefined;
    if (mate && !done.has(mate.id)) {
      done.add(a.id); done.add(mate.id);
      if (!bedFor([a.id, mate.id], t === 0 ? 'jergon2' : 'cama2', t === 0 ? 1.3 : 1.42, t === 0 ? 1.8 : 1.98)) bedFor([a.id, mate.id], 'jergon2', 1.25, 1.75);
      continue;
    }
    done.add(a.id);
    const [kind, w, dd]: [FurnT, number, number] = y < 2 ? ['cuna', 0.6, 1.0] : y < 9 ? [t === 0 ? 'jergon' : 'catre', 0.66, 1.4]
      : t === 0 ? ['jergon', 0.76, 1.78] : ['cama', 0.9, 1.96];
    if (!bedFor([a.id], kind, w, dd)) bedFor([a.id], 'jergon', 0.62, 1.5);
  }
  if (!res.length) bedFor([], t === 0 ? 'jergon' : 'cama', 0.9, 1.9);   // casa vacía: igual tiene su cama
  // guardar: el arcón (o los canastos), y con alfarería, un estante con cacharros
  const r = P0.fit(t === 0 ? 0.62 : 0.82, 0.46, 'blr', (x, z) => -dist(x, z, 0, id) * -0.3 - Math.abs(z + id * 0.3));
  if (r) { P0.take(r); L.furn.push({ t: t === 0 ? 'canasto' : 'arcon', f: 0, x: r.x, z: r.z, phi: r.phi, w: 0.82, d: 0.46, v: t });
    L.spots.push({ kind: 'arcon', f: 0, ...ahead(r, 0.62), y: 0, rot: r.phi + Math.PI, who: 0, pose: 'pie', label: t === 0 ? 'los canastos' : 'el arcón' }); }
  if (t >= 2) {
    const sh = P0.fit(1.0, 0.3, 'lrb', (x, z) => -Math.abs(z) - (x > 0 ? 0 : 0.2));
    if (sh) { P0.take(sh); L.furn.push({ t: 'estante', f: 0, x: sh.x, z: sh.z, phi: sh.phi, w: 1.0, d: 0.3, v: t }); }
  }
  if (t >= 4) {
    const lp = P0.fit(0.36, 0.36, 'blrf', (x, z) => Math.abs(x) + Math.abs(z));
    if (lp) { P0.take(lp); L.furn.push({ t: 'lampara', f: 0, x: lp.x, z: lp.z, phi: lp.phi, w: 0.36, d: 0.36, v: t }); }
  }
  for (let f = 1; f < L.floors; f++) {                     // las plantas de arriba: un arcón y, si hay de dónde, un escritorio
    const P = packs[floors.indexOf(f)] ?? new Pack(L, f);
    const a = P.fit(0.82, 0.46, 'blr', (x, z) => -Math.abs(z));
    if (a) { P.take(a); L.furn.push({ t: 'arcon', f, x: a.x, z: a.z, phi: a.phi, w: 0.82, d: 0.46, v: t }); }
    if (t >= 3) {
      const e = P.fit(1.0, 0.55, 'lrb', (x, z) => -Math.abs(x));
      if (e) { P.take(e); L.furn.push({ t: 'escritorio', f, x: e.x, z: e.z, phi: e.phi, w: 1.0, d: 0.55, v: t });
        L.spots.push({ kind: 'asiento', f, ...ahead(e, 0.55), y: 0.46, rot: e.phi + Math.PI, who: 0, pose: 'sentado', label: 'el escritorio' }); }
    }
  }
}

/** Los talleres, por oficio: el mueble de trabajo (y el lugar de quien trabaja) y lo que delata lo que se hace ahí. */
function workplace(L: Layout, d: Design, st: Structure) {
  const P = new Pack(L, 0), id = L.D / 2 - WT, t = L.tier;
  const put = (tt: FurnT, w: number, dd: number, walls: string, score: (x: number, z: number, phi: number) => number, v = 0) => {
    const r = P.fit(w, dd, walls, score);
    if (!r) return null;
    P.take(r); L.furn.push({ t: tt, f: 0, x: r.x, z: r.z, phi: r.phi, w, d: dd, v });
    return r;
  };
  const work = (r: { x: number; z: number; phi: number } | null, dd: number, label: string, pose: Pose = 'pie', kind: SpotKind = 'trabajo', side = 0) => {
    if (r) L.spots.push({ kind, f: 0, ...ahead(r, dd, side), y: pose === 'sentado' ? 0.46 : 0, rot: r.phi + Math.PI, who: 0, pose, label });
  };
  const back = (x: number, z: number) => -z * 0.5 - Math.abs(x) * 0.2;
  switch (st.kind) {
    case 'taller': {
      const b = put('banco', Math.min(1.6, L.W - 1.0), 0.62, 'b', back); work(b, 0.72, 'el banco');
      const c = put('caballete', 1.2, 0.5, 'm', (x, z) => -Math.abs(z) - Math.abs(x - 0.4)); work(c, 0.6, 'el caballete');
      put('pilas', 0.5, 1.2, 'lr', (x, z) => -Math.abs(z), 0);
      put('barril', 0.45, 0.45, 'lrb', (x, z) => z);
      break;
    }
    case 'panaderia': {
      const h = put('hornoPan', 1.2, 1.0, 'b', (x, z) => -Math.abs(x + L.W * 0.2)); work(h, 0.9, 'el horno');
      if (h) L.light = { f: 0, ...ahead(h, 0.3), y: 0.5 };
      const a = put('artesa', 1.1, 0.62, 'm', (x, z) => -Math.abs(x) - Math.abs(z)); work(a, 0.62, 'la artesa');
      put('bolsas', 0.9, 0.45, 'lr', (x, z) => -z);
      put('mostrador', Math.min(1.6, L.W - 1.4), 0.5, 'f', (x) => -Math.abs(x - L.W * 0.25), 1);
      break;
    }
    case 'botica': {
      put('estanteria', Math.min(1.8, L.W - 0.8), 0.34, 'b', (x) => -Math.abs(x), 1);
      put('estanteria', 1.2, 0.34, 'lr', (x, z) => -Math.abs(z), 1);
      const m = put('mostrador', Math.min(1.6, L.W - 1.4), 0.5, 'm', (x, z) => z * 0.5 - Math.abs(x), 2); work(m, -0.6, 'el mostrador');
      break;
    }
    case 'fragua': {
      const f = put('fragua', 1.0, 0.8, 'bl', (x, z) => -Math.abs(x + L.W * 0.25) - Math.abs(z + id)); work(f, 0.75, 'la fragua');
      if (f) L.light = { f: 0, ...ahead(f, 0.1), y: 0.9 };
      const y = put('yunque', 0.6, 0.5, 'm', (x, z) => -Math.abs(x) - Math.abs(z)); work(y, 0.62, 'el yunque');
      put('barril', 0.5, 0.5, 'lrb', (x, z) => -Math.abs(z));
      break;
    }
    case 'horno': {
      const h = put('horno', 1.3, 1.1, 'b', (x) => -Math.abs(x + L.W * 0.2)); work(h, 0.95, 'el horno');
      if (h) L.light = { f: 0, ...ahead(h, 0.3), y: 0.5 };
      const m = put('artesa', 1.0, 0.6, 'm', (x, z) => -Math.abs(x) - Math.abs(z), 1); work(m, 0.6, 'la mesa de moldes');
      put('pilas', 0.7, 0.9, 'lr', (x, z) => -Math.abs(z), 1);
      break;
    }
    case 'granja': {
      put('fardos', 1.3, 0.75, 'b', back);
      put('bolsas', 0.9, 0.45, 'lr', (x, z) => -Math.abs(z));
      const b = put('banco', 1.2, 0.55, 'lr', (x, z) => z, 1); work(b, 0.65, 'el banco');
      break;
    }
    case 'almacen': {
      for (let i = 0; i < 6; i++) put(i % 2 ? 'barril' : 'cajones', 0.7, 0.7, 'blr', (x, z) => -z * 0.3 + hash3(st.id, i, Math.round(x * 10)) * 0.2);
      put('estanteria', Math.min(1.8, L.W - 1), 0.4, 'b', (x) => -Math.abs(x), 0);
      L.spots.push({ kind: 'trabajo', f: 0, x: 0, z: 0, y: 0, rot: -Math.PI / 2, who: 0, pose: 'pie', label: 'el almacén' });
      break;
    }
    case 'mercado': {
      const a = put('mostrador', Math.min(1.8, L.D - 1.2), 0.55, 'l', (x, z) => -Math.abs(z), 3); work(a, 0.6, 'el puesto');
      const b = put('mostrador', Math.min(1.8, L.D - 1.2), 0.55, 'r', (x, z) => -Math.abs(z), 4); work(b, 0.6, 'el puesto');
      put('cajones', 0.7, 0.7, 'b', (x) => -Math.abs(x));
      break;
    }
    case 'ayuntamiento': {
      put('estandarte', 1.0, 0.12, 'b', (x) => -Math.abs(x));
      const m = put('mesaLarga', Math.min(2.4, L.W - 1.4), 0.9, 'm', (x, z) => -Math.abs(x) - Math.abs(z + 0.2));
      if (m) {
        const n = Math.max(2, Math.floor((m.hw > m.hd ? m.hw : m.hd) * 2 / 0.6));
        const along = m.hw > m.hd ? 0 : Math.PI / 2, ax = Math.cos(along), az = Math.sin(along), nx = -az, nz = ax;
        for (let i = 0; i < n; i++) for (const side of [-1, 1]) {
          const off = (i - (n - 1) / 2) * 0.6, sx = m.x + ax * off + nx * side * 0.72, sz = m.z + az * off + nz * side * 0.72;
          L.spots.push({ kind: 'asiento', f: 0, x: sx, z: sz, y: 0.46, rot: Math.atan2(-nz * side, -nx * side), who: 0, pose: 'sentado', label: 'la mesa del consejo' });
        }
        L.spots.push({ kind: 'trabajo', f: 0, x: m.x - ax * ((m.hw > m.hd ? m.hw : m.hd) + 0.45), z: m.z - az * ((m.hw > m.hd ? m.hw : m.hd) + 0.45), y: 0.5, rot: along, who: 0, pose: 'sentado', label: 'la cabecera' });
      }
      break;
    }
    case 'escuela': case 'universidad': {
      put('pizarron', Math.min(1.8, L.W - 1.2), 0.1, 'b', (x) => -Math.abs(x));
      const m = put('escritorio', 1.0, 0.55, 'm', (x, z) => -z * 2 - Math.abs(x) * 0.5 - (z < -id + 1.0 ? 5 : 0)); work(m, -0.55, 'el escritorio del maestro', 'pie');
      if (st.kind === 'universidad') { put('estanteria', 1.2, 0.36, 'lr', (x, z) => -Math.abs(z), 2); put('globo', 0.5, 0.5, 'blr', (x, z) => -z); }
      for (let k = 0; k < 12; k++) {
        const p = put('pupitre', 0.62, 0.5, 'm', (x, z) => z * 2 - Math.abs(x) * 0.3);
        if (!p) break;
        L.spots.push({ kind: 'pupitre', f: 0, ...ahead(p, 0.42), y: 0.42, rot: p.phi + Math.PI, who: 0, pose: 'sentado', label: 'un pupitre' });
      }
      break;
    }
    case 'fabrica': {
      for (let k = 0; k < 3; k++) { const m = put('maquina', 1.1, 0.8, k === 2 ? 'm' : 'blr', (x, z) => -Math.abs(x) * 0.2 - z * 0.3, k); work(m, 0.72, 'la máquina'); }
      put('cajones', 0.7, 0.7, 'blr', (x, z) => z);
      break;
    }
    case 'usina': {
      const g = put('generador', Math.min(2.2, L.W - 1.2), 1.1, 'b', (x) => -Math.abs(x)); work(g, 0.9, 'el generador');
      const tb = put('tablero', 1.2, 0.35, 'lr', (x, z) => -Math.abs(z)); work(tb, 0.55, 'el tablero');
      break;
    }
    case 'hospital': {
      put('armario', 0.9, 0.42, 'b', (x) => -Math.abs(x + L.W * 0.3));
      for (let k = 0; k < 6; k++) {
        const c = put('camilla', 0.82, 1.9, 'blr', (x, z) => -z * 0.2 - Math.abs(x) * 0.1, k);
        if (!c) break;
        L.spots.push({ kind: 'cama', f: 0, ...ahead(c, 0.08), y: 0.58, rot: c.phi + Math.PI, who: 0, pose: 'tendido', label: 'una cama del hospital', wool: 1 });
      }
      const e = put('escritorio', 1.0, 0.55, 'm', (x, z) => z - Math.abs(x)); work(e, 0.55, 'el escritorio', 'sentado');
      break;
    }
    case 'laboratorio': {
      for (let k = 0; k < 3; k++) { const m = put('mesada', Math.min(1.8, L.W - 1.2), 0.62, k ? 'lr' : 'b', (x, z) => -Math.abs(x) * 0.2 - Math.abs(z) * 0.2, k); work(m, 0.62, 'la mesada'); }
      const e = put('escritorio', 1.0, 0.55, 'm', (x, z) => z - Math.abs(x), 1); work(e, 0.55, 'la computadora', 'sentado');
      break;
    }
    default: break;
  }
  if (t >= 4 && !L.light) L.light = { f: 0, x: 0, z: 0, y: 1.8 };
  for (let f = 1; f < L.floors; f++) {                     // arriba: depósito, oficinas
    const Pf = new Pack(L, f);
    for (let k = 0; k < 3; k++) {
      const r = Pf.fit(k ? 0.7 : 1.0, k ? 0.7 : 0.55, k ? 'blr' : 'lrb', (x, z) => -Math.abs(z) + k * 0.1);
      if (!r) break;
      Pf.take(r); L.furn.push({ t: k ? 'cajones' : 'escritorio', f, x: r.x, z: r.z, phi: r.phi, w: k ? 0.7 : 1.0, d: k ? 0.7 : 0.55, v: t });
      if (!k) L.spots.push({ kind: 'asiento', f, ...ahead(r, 0.55), y: 0.46, rot: r.phi + Math.PI, who: 0, pose: 'sentado', label: 'el escritorio' });
    }
  }
}

/** Huecos libres en el piso: para el que duerme de prestado o se sienta donde puede. */
function floorSpots(L: Layout, f: number) {
  const P = new Pack(L, f);
  let n = 0;
  for (let z = P.id - 0.5; z > -P.id + 0.3 && n < 10; z -= 0.62) for (let x = -P.iw + 0.4; x < P.iw - 0.3 && n < 10; x += 0.7) {
    if (!P.free(x, z, 0.3, 0.3, 0.02)) continue;
    L.spots.push({ kind: 'suelo', f, x, z, y: 0.1, rot: Math.PI / 2 + (n % 2) * 0.4, who: 0, pose: 'suelo', label: 'el piso' });
    P.sol.push({ f, x, z, hw: 0.32, hd: 0.32 }); n++;
  }
}

// ------------------------------------------------------- quién está dónde, adentro
export interface Place { st: Structure; spot: Spot; L: Layout; pose: Pose; }
/** Qué lugar busca alguien adentro, según lo que hace: la cama para dormir, la mesa para cenar, su banco para trabajar. */
function wants(s: Sim, a: Agent): { st: number; kinds: SpotKind[]; pose?: Pose } | null {
  if (a.stranded || a.escort || a.lost) return null;
  if (bedridden(a) && a.home) return { st: a.home, kinds: ['cama', 'suelo'], pose: 'tendido' };
  const p = a.plan, step = p?.steps[p.i];
  if (!step) return null;
  switch (step.op) {
    case 'dormir': return step.a1 ? { st: step.a1, kinds: ['cama', 'suelo'], pose: 'tendido' } : null;
    case 'engendrar': return a.home ? { st: a.home, kinds: ['cama'], pose: 'tendido' } : null;
    case 'cenar': return { st: step.a1, kinds: ['asiento', 'suelo'] };
    case 'comer': { const h = step.a1 || a.home; return h ? { st: h, kinds: ['asiento', 'fuego', 'suelo'] } : null; }
    case 'esperar': return step.a1 ? { st: step.a1, kinds: ['asiento', 'fuego', 'suelo', 'pupitre'] } : p!.goal === 'vagar' && a.home ? { st: a.home, kinds: ['asiento', 'fuego', 'suelo'] } : null;
    case 'pasatiempo': return !step.a1 && a.home && (a.pastime === 'tallar' || a.pastime === 'cantar') ? { st: a.home, kinds: ['asiento', 'fuego', 'suelo'] } : null;
    case 'turno': case 'fabricar': case 'abastecer': return step.a1 ? { st: step.a1, kinds: ['trabajo', 'asiento'] } : null;
    case 'estudiar': return step.a1 ? { st: step.a1, kinds: ['pupitre', 'asiento', 'suelo'] } : null;
    case 'gobernar': { const h = s.structs.find(x => x.built && x.kind === 'ayuntamiento'); return h ? { st: h.id, kinds: ['trabajo', 'asiento'] } : null; }
    default: return null;
  }
}
/** Adentro de qué edificios hace falta ver a la gente: las casas siempre; los talleres de puertas adentro; y aquel en
 *  que está quien vive su vida (ahí se ve todo). */
/** El lugar exacto que eligió quien vive su vida (esa silla, ese lado de la cama): se respeta si está libre. */
export const prefer = new Map<number, { st: number; spot: Spot }>();
const same = (a: Spot, b: Spot) => a.kind === b.kind && a.f === b.f && Math.abs(a.x - b.x) < 0.02 && Math.abs(a.z - b.z) < 0.02;
const INDOOR = new Set(['choza', 'panaderia', 'botica', 'escuela', 'universidad', 'laboratorio', 'ayuntamiento', 'hospital', 'usina', 'fabrica']);
let OCC: { s: Sim | null; tick: number; cut: number; map: Map<number, Place> } = { s: null, tick: -1, cut: -1, map: new Map() };
/** Alguien cambió de idea en medio de un paso (se levantó, se sentó): hay que volver a ubicar a todos. */
export function dirtyOcc() { OCC.tick = -1; }
export function occupancy(s: Sim, cut: number): Map<number, Place> {
  if (OCC.s === s && OCC.tick === s.tick && OCC.cut === cut) return OCC.map;
  const map = new Map<number, Place>();
  const by = new Map<number, { a: Agent; w: { kinds: SpotKind[]; pose?: Pose } }[]>();
  for (const a of s.agents) {
    if (!a.alive) continue;
    const w = wants(s, a);
    if (!w) continue;
    const st = s.structById(w.st);
    if (!st || !st.built || (!INDOOR.has(st.kind) && st.id !== cut)) continue;
    const L = layoutOf(s, st);
    if (!L) continue;
    const r = Math.max(L.W, L.D) / 2 + 2.2;
    if (dist(a.x, a.z, st.x, st.z) > r) continue;               // todavía no llegó
    let l = by.get(st.id); if (!l) by.set(st.id, l = []);
    l.push({ a, w });
  }
  for (const [sid, list] of by) {
    const st = s.structById(sid)!, L = layoutOf(s, st)!;
    const used = new Set<Spot>();
    // primero los que tienen su lugar (su cama), después el resto, en orden
    const mine = (a: Agent, k: SpotKind) => L.spots.find(sp => sp.kind === k && sp.who === a.id && !used.has(sp));
    for (const { a, w } of list) {                               // lo que eligió el jugador, antes que nada
      const pf = prefer.get(a.id);
      if (!pf || pf.st !== sid || !w.kinds.includes(pf.spot.kind)) continue;
      const spot = L.spots.find(sp => same(sp, pf.spot) && !used.has(sp));
      if (!spot) continue;
      used.add(spot);
      map.set(a.id, { st, spot, L, pose: w.pose ?? spot.pose });
    }
    for (const pass of [0, 1]) for (const { a, w } of list) {
      if (map.has(a.id)) continue;
      let spot: Spot | undefined;
      for (const k of w.kinds) {
        spot = mine(a, k);
        if (!spot && pass === 1) spot = L.spots.find(sp => sp.kind === k && !used.has(sp) && (!sp.who || map.has(sp.who) || !list.some(o => o.a.id === sp.who)));
        if (spot) break;
      }
      if (!spot) continue;
      used.add(spot);
      map.set(a.id, { st, spot, L, pose: w.pose ?? spot.pose });
    }
  }
  OCC = { s, tick: s.tick, cut, map };
  return map;
}
/** Dónde queda un lugar en el mundo (la altura del piso de su planta, más la del cuerpo). */
export function spotWorld(st: Structure, sp: Spot) {
  const p = toWorld(st, sp.x, sp.z);
  return { x: p.x, z: p.z, y: st.y + BASE + FH * sp.f, rot: angWorld(st, sp.rot) };
}

// ------------------------------------------------------------- los muebles, de a uno
export const WOOL = [0x9c4a3a, 0x4a6a8c, 0xa88a4a, 0x6a4a7a, 0x4f7a55, 0xb0703c, 0x445577, 0x8a7a68];
const DARK = 0x4d3420, SHEET = 0xe9e3d3, STRAW = 0xc9b267, HIDE = 0x8a6a4a, CLAY = 0xa8643e, EMBER = 0xff7a26, BRASS = 0xc8a04a;
type Put = (g: THREE.BufferGeometry, c: number, p: Pat, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number, glow?: boolean) => void;
/** Las piezas de un mueble, en su marco: x a lo ancho, z hacia el frente (lo que da al cuarto), y hacia arriba. */
function frameAt(k: Kit, cx: number, cz: number, phi: number): Put {
  const psi = Math.PI / 2 - phi, c = Math.cos(psi), s = Math.sin(psi);
  return (g, col, pat, x, y, z, rx = 0, ry = 0, rz = 0, glow = false) => {
    if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.rotateY(psi);
    k.add(g, col, pat, cx + x * c + z * s, y, cz - x * s + z * c, 0, 0, 0, glow);
  };
}
const legs = (p: Put, w: number, d: number, h: number, col: number, t = 0.06) => {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p(box(t, h, t, 1), col, 'liso', sx * (w / 2 - t), h / 2, sz * (d / 2 - t));
};
function bed(p: Put, w: number, d: number, kind: FurnT, v: number, tier: number) {
  const wool = WOOL[v % WOOL.length];
  if (kind === 'jergon' || kind === 'jergon2') {
    p(box(w, 0.12, d, 2), STRAW, 'paja', 0, 0.06, 0);
    p(box(w * 0.92, 0.05, d * 0.55, 1), tier ? wool : HIDE, 'liso', 0, 0.14, d * 0.18);
    p(box(w * 0.5, 0.08, 0.26, 1), 0xd9cdb0, 'liso', 0, 0.15, -d / 2 + 0.2);
    return;
  }
  if (kind === 'cuna') {
    p(box(w, 0.06, d, 1), WOOD, 'tablas', 0, 0.32, 0);
    for (let i = 0; i <= 6; i++) for (const sx of [-1, 1]) p(box(0.03, 0.4, 0.03, 1), WOOD, 'liso', sx * (w / 2 - 0.02), 0.52, -d / 2 + (d * i) / 6);
    for (const sx of [-1, 1]) p(box(0.04, 0.04, d, 1), WOOD, 'liso', sx * (w / 2 - 0.02), 0.72, 0);
    legs(p, w, d, 0.3, WOOD);
    p(box(w * 0.85, 0.08, d * 0.9, 1), SHEET, 'liso', 0, 0.39, 0);
    p(box(w * 0.86, 0.04, d * 0.5, 1), wool, 'liso', 0, 0.44, d * 0.18);
    return;
  }
  const h = kind === 'catre' ? 0.28 : tier >= 4 ? 0.36 : 0.32, frame = tier >= 4 ? 0xd8d2c4 : tier >= 3 ? DARK : WOOD;
  legs(p, w, d, h, frame);
  p(box(w, 0.1, d, 1), frame, 'tablas', 0, h, 0);
  p(box(w - 0.06, tier >= 4 ? 0.2 : 0.14, d - 0.06, 1), tier >= 2 ? SHEET : STRAW, tier >= 2 ? 'liso' : 'paja', 0, h + 0.12, 0);
  p(box(w - 0.02, 0.05, d * 0.6, 1), wool, 'liso', 0, h + (tier >= 4 ? 0.24 : 0.21), d * 0.19);
  const pil = kind === 'cama2' ? [-w / 4, w / 4] : [0];
  for (const px of pil) p(box(Math.min(0.5, w * 0.42), 0.09, 0.3, 1), 0xf2eee4, 'liso', px, h + 0.24, -d / 2 + 0.24);
  if (kind !== 'catre') p(box(w, tier >= 3 ? 0.75 : 0.55, 0.07, 1), frame, 'tablas', 0, h + (tier >= 3 ? 0.36 : 0.26), -d / 2 + 0.035);
}
function furniture(k: Kit, f: Furn, L: Layout) {
  const p = frameAt(k, f.x, f.z, f.phi), t = L.tier, w = f.w, d = f.d;
  switch (f.t) {
    case 'cama': case 'cama2': case 'catre': case 'cuna': case 'jergon': case 'jergon2': bed(p, w, d, f.t, f.v, t); break;
    case 'mesa': {
      const top = t >= 4 ? 0xd8d2c4 : t >= 3 ? DARK : WOOD;
      p(box(w, 0.05, d, 2), top, 'tablas', 0, 0.74, 0);
      legs(p, w, d, 0.72, top);
      // las sillas (banquetas al principio; sillas con respaldo después)
      const n = f.seats === 2 ? 2 : 1;
      for (let i = 0; i < (w > 1 ? 2 : 1); i++) for (const side of n === 2 ? [-1, 1] : [-1]) {
        const off = (w > 1 ? (i - 0.5) * (w * 0.5) : 0), z = side * (d / 2 + 0.3);
        p(box(0.36, 0.04, 0.36, 1), top, 'tablas', off, 0.44, z);
        legs(p, 0.36, 0.36, 0.43, top, 0.04);
        if (t >= 2) p(box(0.36, 0.42, 0.04, 1), top, 'tablas', off, 0.66, z + side * 0.17);
      }
      break;
    }
    case 'fogon': {
      for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; p(new THREE.DodecahedronGeometry(0.1, 0), STONE, 'piedra', Math.cos(a) * 0.3, 0.07, Math.sin(a) * 0.3); }
      for (let i = 0; i < 3; i++) p(new THREE.CylinderGeometry(0.04, 0.05, 0.5, 6), 0x5a3d24, 'troncos', 0, 0.1, 0, Math.PI / 2, (i * Math.PI) / 3, 0);
      p(new THREE.ConeGeometry(0.16, 0.34, 6), EMBER, 'liso', 0, 0.26, 0, 0, 0, 0, true);
      p(new THREE.ConeGeometry(0.09, 0.22, 5), 0xffd27a, 'liso', 0.04, 0.3, 0.02, 0, 0, 0, true);
      break;
    }
    case 'hogar': {
      const sc = t >= 3 ? 0x8a7f72 : 0x958b7c;
      p(box(w, 0.12, d + 0.2, 1), sc, 'piedra', 0, 0.06, 0.1);
      p(box(w, 1.2, 0.16, 1.6), sc, 'piedra', 0, 0.6, -d / 2 + 0.08);
      for (const sx of [-1, 1]) p(box(0.18, 1.0, d, 1.6), sc, 'piedra', sx * (w / 2 - 0.09), 0.5, 0);
      p(box(w + 0.12, 0.1, d + 0.1, 1), DARK, 'tablas', 0, 1.05, 0);              // la repisa
      p(box(w * 0.75, FH - 1.1, d * 0.6, 1.4), sc, 'piedra', 0, 1.1 + (FH - 1.1) / 2, -d * 0.2);   // la campana, hasta el techo
      for (let i = 0; i < 3; i++) p(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 6), 0x5a3d24, 'troncos', 0, 0.2, 0.02, 0, (i - 1) * 0.5, Math.PI / 2);
      p(new THREE.ConeGeometry(0.17, 0.4, 6), EMBER, 'liso', 0, 0.36, 0, 0, 0, 0, true);
      if (t >= 3) { p(new THREE.SphereGeometry(0.16, 8, 6), IRON, 'liso', 0.05, 0.62, 0.05); p(box(0.02, 0.3, 0.02, 1), IRON, 'liso', 0.05, 0.9, 0.05); }
      p(new THREE.CylinderGeometry(0.07, 0.06, 0.16, 8), CLAY, 'liso', w / 2 - 0.2, 1.18, 0);
      break;
    }
    case 'cocina': {
      p(box(w, 0.8, d, 1), 0x2e2c2a, 'liso', 0, 0.4, 0);
      p(box(w * 0.9, 0.04, d * 0.9, 1), 0x1c1b1a, 'liso', 0, 0.82, 0);
      p(box(0.3, 0.16, 0.04, 1), EMBER, 'liso', 0, 0.3, d / 2 + 0.01, 0, 0, 0, true);
      p(new THREE.CylinderGeometry(0.07, 0.07, FH - 0.8, 8), 0x2e2c2a, 'liso', -w * 0.3, 0.8 + (FH - 0.8) / 2, -d * 0.3);
      p(new THREE.CylinderGeometry(0.15, 0.13, 0.18, 10), 0x8a8f94, 'liso', w * 0.15, 0.93, 0.05);
      break;
    }
    case 'cocina2': {
      p(box(w, 0.88, d, 1), 0xe8e4dc, 'liso', 0, 0.44, 0);
      p(box(w, 0.05, d, 1), 0x5a5f66, 'liso', 0, 0.9, 0);
      for (const sx of [-0.18, 0.18]) p(new THREE.CylinderGeometry(0.09, 0.09, 0.02, 12), 0x1a1a1a, 'liso', -w / 2 + 0.4 + sx, 0.93, 0);
      p(box(0.42, 0.06, 0.34, 1), 0xb8c0c8, 'liso', w / 2 - 0.35, 0.92, 0);
      p(box(w, 0.5, 0.34, 1), 0xe8e4dc, 'liso', 0, 1.6, -d / 2 + 0.17);
      break;
    }
    case 'heladera': p(box(w, 1.72, d, 1), 0xf0eee8, 'liso', 0, 0.86, 0); p(box(0.04, 0.5, 0.04, 1), 0x9aa3ab, 'liso', w / 2 - 0.1, 1.2, d / 2 + 0.02); break;
    case 'arcon': {
      const c = t >= 3 ? DARK : WOOD;
      p(box(w, 0.42, d, 1.5), c, 'tablas', 0, 0.21, 0);
      p(box(w + 0.02, 0.06, d + 0.02, 1), c, 'tablas', 0, 0.45, 0);
      if (t >= 3) for (const sx of [-0.3, 0.3]) p(box(0.05, 0.46, d + 0.04, 1), IRON, 'liso', sx * w, 0.23, 0);
      break;
    }
    case 'canasto': {
      p(new THREE.CylinderGeometry(0.16, 0.12, 0.26, 9, 2), STRAW, 'paja', 0, 0.13, 0);
      if (f.v % 2 === 0) p(new THREE.SphereGeometry(0.11, 6, 4), 0xa03a3a, 'liso', 0, 0.24, 0);
      break;
    }
    case 'estante': {
      const c = t >= 4 ? 0xd8d2c4 : DARK;
      for (const sx of [-1, 1]) p(box(0.04, 1.5, d, 1), c, 'tablas', sx * (w / 2 - 0.02), 0.75, 0);
      for (let i = 0; i < 4; i++) p(box(w, 0.04, d, 1), c, 'tablas', 0, 0.1 + i * 0.45, 0);
      for (let i = 0; i < 3; i++) p(new THREE.CylinderGeometry(0.07, 0.06, 0.18, 8), [CLAY, 0xd8c9a8, 0x6e8a9a][i], 'liso', -w / 2 + 0.22 + i * 0.28, 0.66, 0);
      break;
    }
    case 'lampara': {
      p(new THREE.CylinderGeometry(0.12, 0.14, 0.04, 10), 0x2a2a2a, 'liso', 0, 0.02, 0);
      p(new THREE.CylinderGeometry(0.02, 0.02, 1.45, 6), 0x2a2a2a, 'liso', 0, 0.75, 0);
      p(new THREE.CylinderGeometry(0.13, 0.2, 0.22, 10, 1, true), 0xf3e2b8, 'liso', 0, 1.5, 0, 0, 0, 0, true);
      break;
    }
    case 'alfombra': p(box(w, 0.015, d, 1), WOOL[f.v % WOOL.length], 'liso', 0, 0.008, 0); p(box(w - 0.2, 0.017, d - 0.2, 1), tintHue(WOOL[f.v % WOOL.length], 0.8, 0.3), 'liso', 0, 0.009, 0); break;
    case 'escalera': {
      const n = 9, rise = FH / n, run = d / n;
      for (let i = 0; i < n; i++) p(box(w, rise * (i + 1), run, 1), t >= 4 ? 0xb9b3a8 : WOOD, t >= 4 ? 'hormigon' : 'tablas', 0, (rise * (i + 1)) / 2, d / 2 - run * (i + 0.5));
      p(box(0.04, 0.9, d, 1), DARK, 'liso', -w / 2, 0.45 + FH / 2, 0, -Math.atan2(FH, d), 0, 0);
      break;
    }
    case 'hueco': {
      for (const sx of [-1]) p(box(0.04, 0.9, d, 1), DARK, 'liso', sx * w / 2, 0.45, 0);
      p(box(w, 0.9, 0.04, 1), DARK, 'liso', 0, 0.45, d / 2);
      p(box(w - 0.02, 0.02, d - 0.02, 1), 0x1a1714, 'liso', 0, 0.005, 0);
      break;
    }
    case 'banco': {
      p(box(w, 0.08, d, 1.5), WOOD, 'tablas', 0, 0.85, 0); legs(p, w, d, 0.82, DARK, 0.08);
      p(box(w, 0.06, d, 1), WOOD, 'tablas', 0, 0.25, 0);
      p(box(0.5, 0.04, 0.12, 1), 0x9aa3ab, 'liso', -w * 0.25, 0.9, 0.05);        // el serrucho
      p(box(0.08, 0.06, 0.26, 1), DARK, 'liso', w * 0.2, 0.92, 0);
      for (let i = 0; i < 4; i++) p(box(0.03, 0.22, 0.03, 1), [IRON, WOOD, IRON, STEEL][i], 'liso', -w * 0.3 + i * 0.18, 1.35, -d / 2 + 0.02);
      break;
    }
    case 'caballete': {
      for (const sx of [-1, 1]) { p(box(0.06, 0.55, 0.5, 1), DARK, 'liso', sx * (w / 2 - 0.1), 0.28, 0); }
      p(box(w, 0.05, 0.26, 1), 0xc9a873, 'tablas', 0, 0.58, 0);
      break;
    }
    case 'pilas': {
      const c = f.v === 1 ? 0xa9583c : 0xc9a873;
      for (let i = 0; i < 4; i++) p(box(w * 0.9, 0.08, d * 0.95, 1), c, f.v === 1 ? 'ladrillo' : 'tablas', 0, 0.04 + i * 0.09, 0);
      break;
    }
    case 'barril': p(new THREE.CylinderGeometry(0.22, 0.2, 0.62, 12, 3), 0x7a5532, 'tablas', 0, 0.31, 0); p(new THREE.CylinderGeometry(0.225, 0.225, 0.04, 12), IRON, 'liso', 0, 0.45, 0); break;
    case 'hornoPan': {
      p(box(w, 0.5, d, 1.5), 0xa0664a, 'ladrillo', 0, 0.25, 0);
      p(new THREE.SphereGeometry(Math.min(w, d) * 0.48, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0xb59a7a, 'adobe', 0, 0.5, 0);
      p(box(0.34, 0.26, 0.04, 1), EMBER, 'liso', 0, 0.66, d * 0.47, 0, 0, 0, true);
      p(box(0.12, FH - 1.0, 0.12, 1), 0xa0664a, 'ladrillo', 0, 1.0 + (FH - 1.0) / 2, -d * 0.3);
      break;
    }
    case 'artesa': {
      p(box(w, 0.06, d, 1), WOOD, 'tablas', 0, 0.82, 0); legs(p, w, d, 0.8, DARK);
      p(box(w * 0.4, 0.08, d * 0.5, 1), 0xe6dcc4, 'liso', -w * 0.15, 0.88, 0);
      if (f.v === 1) for (let i = 0; i < 3; i++) p(box(0.18, 0.06, 0.1, 1), 0xa9583c, 'ladrillo', w * 0.12 + i * 0.12, 0.88, 0.1);
      else for (let i = 0; i < 3; i++) p(new THREE.SphereGeometry(0.08, 6, 4), 0xc8924a, 'liso', w * 0.15 + i * 0.12, 0.9, 0.05);
      break;
    }
    case 'bolsas': for (let i = 0; i < 3; i++) p(new THREE.CylinderGeometry(0.15, 0.18, 0.5, 8), 0xd9c9a0, 'liso', -w / 2 + 0.18 + i * 0.28, 0.25, 0); break;
    case 'mostrador': {
      const c = t >= 4 ? 0xcfc8ba : DARK;
      p(box(w, 0.95, d, 1.5), c, 'tablas', 0, 0.475, 0);
      p(box(w + 0.06, 0.05, d + 0.06, 1), t >= 4 ? 0x8a8f94 : WOOD, 'tablas', 0, 0.97, 0);
      const goods = [[0xc8924a, 0xb07a3a], [0x3f9e8a, 0xd8d0b8, 0x7a4a8a], [0x6e5a3a, 0x9aa3ab], [0xc0392b, 0xd4a017], [0x6c8c3c, 0xa8514a]][f.v % 5];
      for (let i = 0; i < 4; i++) p(new THREE.CylinderGeometry(0.06, 0.06, 0.16, 8), goods[i % goods.length], 'liso', -w / 2 + 0.25 + i * (w - 0.5) / 3, 1.08, 0);
      break;
    }
    case 'yunque': {
      p(new THREE.CylinderGeometry(0.22, 0.26, 0.5, 9), 0x5a3d24, 'troncos', 0, 0.25, 0);
      p(box(0.5, 0.16, 0.2, 1), IRON, 'liso', 0, 0.58, 0);
      p(new THREE.ConeGeometry(0.08, 0.22, 6), IRON, 'liso', 0.33, 0.6, 0, 0, 0, -Math.PI / 2);
      break;
    }
    case 'fragua': {
      p(box(w, 0.8, d, 1.5), 0x5d5a55, 'piedra', 0, 0.4, 0);
      p(box(w * 0.66, 0.06, d * 0.6, 1), EMBER, 'liso', 0, 0.83, 0, 0, 0, 0, true);
      p(new THREE.ConeGeometry(w * 0.62, 0.7, 4), 0x4a4744, 'liso', 0, 1.55, 0, 0, Math.PI / 4, 0);
      p(box(0.3, FH - 1.9, 0.3, 1), 0x4a4744, 'liso', 0, 1.9 + (FH - 1.9) / 2, 0);
      p(box(0.3, 0.3, 0.5, 1), 0x6b4a32, 'liso', w / 2 + 0.05, 0.6, 0);         // el fuelle
      break;
    }
    case 'horno': {
      p(box(w, 1.25, d, 1.5), 0xa0664a, 'ladrillo', 0, 0.62, 0);
      p(box(0.5, 0.42, 0.04, 1), EMBER, 'liso', 0, 0.42, d / 2 + 0.01, 0, 0, 0, true);
      p(box(0.3, FH - 1.25, 0.3, 1), 0x7a5a48, 'ladrillo', 0, 1.25 + (FH - 1.25) / 2, -d * 0.25);
      break;
    }
    case 'fardos': for (let i = 0; i < 3; i++) p(box(0.6, 0.4, d * 0.9, 2), STRAW, 'paja', -w / 2 + 0.32 + (i % 2) * 0.64, 0.2 + Math.floor(i / 2) * 0.4, 0); break;
    case 'cajones': for (let i = 0; i < 3; i++) p(box(0.5, 0.42, 0.5, 1), [0x8a6a44, 0x7a5a38, 0x9a7a50][i], 'tablas', (i % 2) * 0.12 - 0.06, 0.21 + Math.floor(i / 2) * 0.42, (i % 2) * 0.1 - 0.05, 0, i * 0.3, 0); break;
    case 'pupitre': {
      p(box(0.56, 0.04, 0.38, 1), WOOD, 'tablas', 0, 0.68, -0.04, 0.12, 0, 0); legs(p, 0.5, 0.34, 0.66, DARK, 0.04);
      p(box(0.4, 0.04, 0.3, 1), WOOD, 'tablas', 0, 0.42, 0.42); legs(p, 0.36, 0.28, 0.41, DARK, 0.04);
      if (t >= 3) p(box(0.18, 0.03, 0.14, 1), 0xf0e6cc, 'liso', 0.08, 0.72, -0.02);
      break;
    }
    case 'pizarron': p(box(w, 0.95, 0.05, 1), 0x2f4a3a, 'liso', 0, 1.35, 0); p(box(w + 0.1, 0.06, 0.1, 1), WOOD, 'liso', 0, 0.86, 0.04); p(box(w * 0.5, 0.02, 0.01, 1), 0xe8e8e0, 'liso', -w * 0.1, 1.5, 0.03); break;
    case 'mesaLarga': p(box(w, 0.06, d, 2), DARK, 'tablas', 0, 0.76, 0); legs(p, w, d, 0.74, DARK, 0.08); break;
    case 'estandarte': p(box(0.04, 1.8, 0.04, 1), GOLD, 'liso', 0, 0.9, 0); p(box(0.8, 1.0, 0.03, 1), 0xb03a2e, 'liso', 0, 1.3, 0.04); p(new THREE.CircleGeometry(0.16, 10), GOLD, 'liso', 0, 1.35, 0.065); break;
    case 'escritorio': {
      const c = t >= 4 ? 0xd8d2c4 : DARK;
      p(box(w, 0.05, d, 1), c, 'tablas', 0, 0.74, 0); legs(p, w, d, 0.72, c);
      p(box(0.42, 0.04, 0.42, 1), c, 'tablas', 0, 0.44, d / 2 + 0.3); legs(p, 0.38, 0.38, 0.43, c, 0.04);
      if (t >= 5) { p(box(0.5, 0.32, 0.03, 1), 0x6ec6ff, 'liso', 0, 0.98, -d / 4, 0, 0, 0, true); p(box(0.06, 0.18, 0.06, 1), 0x2a2a2a, 'liso', 0, 0.84, -d / 4 - 0.03); }
      else if (t >= 3) { p(box(0.3, 0.03, 0.22, 1), 0xf0e6cc, 'liso', -0.1, 0.78, 0); p(new THREE.CylinderGeometry(0.03, 0.04, 0.12, 6), 0xf6efd8, 'liso', w / 2 - 0.12, 0.83, -0.1); }
      break;
    }
    case 'estanteria': {
      for (const sx of [-1, 1]) p(box(0.05, 1.9, d, 1), DARK, 'tablas', sx * (w / 2 - 0.025), 0.95, 0);
      for (let i = 0; i < 5; i++) p(box(w, 0.04, d, 1), DARK, 'tablas', 0, 0.12 + i * 0.44, 0);
      for (let r = 0; r < 4; r++) for (let i = 0; i < Math.floor(w / 0.16); i++) {
        const c = f.v === 1 ? [0x3f9e8a, 0xd8c9a8, 0x7a4a8a, 0x6e8a9a][(i + r) % 4] : [0x8a3e22, 0x3d5a7a, 0x5a6a3a, 0x7a6a4a][(i * 3 + r) % 4];
        if (f.v === 1) p(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 6), c, 'liso', -w / 2 + 0.1 + i * 0.16, 0.22 + r * 0.44, 0);
        else p(box(0.06, 0.28, d * 0.8, 1), c, 'liso', -w / 2 + 0.1 + i * 0.16, 0.28 + r * 0.44, 0);
      }
      break;
    }
    case 'globo': p(new THREE.CylinderGeometry(0.03, 0.12, 0.8, 8), DARK, 'liso', 0, 0.4, 0); p(new THREE.SphereGeometry(0.2, 12, 8), 0x4a7aa8, 'liso', 0, 0.98, 0); break;
    case 'maquina': {
      p(box(w, 0.9, d, 1), [0x55606a, 0x6a5a4a, 0x4a5a55][f.v % 3], 'chapa', 0, 0.45, 0);
      p(new THREE.CylinderGeometry(0.28, 0.28, 0.1, 14), STEEL, 'liso', w / 2 + 0.06, 0.7, 0, 0, 0, Math.PI / 2);
      p(new THREE.CylinderGeometry(0.06, 0.06, 0.6, 8), BRASS, 'liso', -w * 0.2, 1.15, 0);
      p(box(0.12, 0.08, 0.02, 1), 0x8cf08c, 'liso', 0.1, 0.75, d / 2 + 0.01, 0, 0, 0, true);
      break;
    }
    case 'generador': {
      p(new THREE.CylinderGeometry(d * 0.45, d * 0.45, w * 0.8, 18), 0x3e6a8a, 'liso', 0, d * 0.5, 0, 0, 0, Math.PI / 2);
      p(box(w, 0.12, d, 1), 0x4a4d50, 'liso', 0, 0.06, 0);
      for (const sx of [-1, 1]) p(new THREE.CylinderGeometry(d * 0.47, d * 0.47, 0.08, 18), STEEL, 'liso', sx * w * 0.4, d * 0.5, 0, 0, 0, Math.PI / 2);
      break;
    }
    case 'tablero': {
      p(box(w, 1.6, d, 1), 0x6b7178, 'liso', 0, 0.8, 0);
      for (let i = 0; i < 6; i++) p(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 10), i % 2 ? 0xf0ead8 : 0x8cf08c, 'liso', -w / 2 + 0.2 + (i % 3) * 0.4, 1.1 + Math.floor(i / 3) * 0.3, d / 2 + 0.01, Math.PI / 2, 0, 0, true);
      break;
    }
    case 'camilla': bed(p, w, d, 'cama', 1, 4); break;
    case 'armario': p(box(w, 1.8, d, 1), 0xe8e4dc, 'liso', 0, 0.9, 0); p(box(0.24, 0.24, 0.02, 1), 0xc0392b, 'liso', 0, 1.4, d / 2 + 0.01); break;
    case 'mesada': {
      p(box(w, 0.9, d, 1), 0xd8d6d0, 'liso', 0, 0.45, 0);
      p(box(w, 0.04, d, 1), 0x2a2d30, 'liso', 0, 0.92, 0);
      for (let i = 0; i < 3; i++) p(new THREE.CylinderGeometry(0.04, 0.07, 0.2, 8), [0x8cd0f0, 0xa0f0a0, 0xf0d080][i], 'liso', -w / 2 + 0.3 + i * 0.25, 1.04, 0, 0, 0, 0, true);
      if (f.v !== 2) p(box(0.46, 0.3, 0.03, 1), 0x6ec6ff, 'liso', w / 2 - 0.4, 1.12, -d / 4, 0, 0, 0, true);
      break;
    }
    case 'sitial': break;
  }
}

// --------------------------------------------------------------- lo que hay en la casa
/** Lo que delata la vida de la casa: el pan en la mesa, la leña junto al fuego, el hacha, los libros, la guitarra. */
function decor(k: Kit, s: Sim, st: Structure, L: Layout, f: number) {
  const res = st.kind === 'choza' ? residents(s, st.id) : [];
  const n = (it: Item) => res.reduce((m, a) => m + (a.inv[it] ?? 0), 0) + (st.stock[it] ?? 0);
  const table = L.furn.find(x => x.f === f && (x.t === 'mesa' || x.t === 'mostrador' || x.t === 'artesa'));
  const fire = L.furn.find(x => x.f === f && (x.t === 'fogon' || x.t === 'hogar' || x.t === 'cocina'));
  const chest = L.furn.find(x => x.f === f && (x.t === 'arcon' || x.t === 'canasto'));
  const shelf = L.furn.find(x => x.f === f && x.t === 'estante');
  if (table && table.t === 'mesa') {
    const p = frameAt(k, table.x, table.z, table.phi);
    const pan = Math.min(3, n('pan'));
    for (let i = 0; i < pan; i++) p(new THREE.SphereGeometry(0.09, 8, 5), 0xc8924a, 'liso', -0.18 + i * 0.16, 0.82, 0.02, 0, 0, 0);
    if (n('baya') > 0) { p(new THREE.CylinderGeometry(0.13, 0.1, 0.08, 10), STRAW, 'paja', 0.22, 0.81, -0.08); for (let i = 0; i < 5; i++) p(new THREE.SphereGeometry(0.035, 5, 3), 0xa03a3a, 'liso', 0.2 + (i % 3) * 0.04, 0.86, -0.1 + Math.floor(i / 3) * 0.05); }
    if (L.tier >= 2) for (let i = 0; i < Math.min(4, res.length || 2); i++) p(new THREE.CylinderGeometry(0.1, 0.08, 0.03, 10), L.tier >= 4 ? 0xf0eee8 : CLAY, 'liso', (i % 2 ? 1 : -1) * table.w * 0.3, 0.78, (i < 2 ? -1 : 1) * table.d * 0.25);
    if (L.tier >= 2 && L.tier < 4) { p(new THREE.CylinderGeometry(0.025, 0.03, 0.14, 6), 0xf6efd8, 'liso', 0, 0.84, -0.15); p(new THREE.SphereGeometry(0.025, 5, 3), 0xffd27a, 'liso', 0, 0.93, -0.15, 0, 0, 0, true); }
    if (res.some(a => a.pastime === 'dados')) for (let i = 0; i < 2; i++) p(box(0.04, 0.04, 0.04, 1), 0xf2eee4, 'liso', -0.05 + i * 0.07, 0.79, 0.15, 0, i * 0.6, 0);
  }
  if (fire) {
    const p = frameAt(k, fire.x, fire.z, fire.phi);
    const logs = Math.min(5, Math.ceil(n('madera') / 3));
    for (let i = 0; i < logs; i++) p(new THREE.CylinderGeometry(0.06, 0.06, 0.48, 6), 0x6d5236, 'troncos', fire.w / 2 + 0.3, 0.06 + Math.floor(i / 3) * 0.11, -0.12 + (i % 3) * 0.12, Math.PI / 2, 0, 0);
  }
  if (chest) {
    const p = frameAt(k, chest.x, chest.z, chest.phi);
    if (n('grano') > 0) p(new THREE.CylinderGeometry(0.16, 0.2, 0.46, 8), 0xd9c9a0, 'liso', chest.w / 2 + 0.25, 0.23, 0);
    if (n('hacha') > 0) { p(box(0.04, 0.7, 0.04, 1), WOOD, 'liso', -chest.w / 2 - 0.15, 0.35, -0.12, 0.15, 0, 0); p(box(0.16, 0.1, 0.02, 1), STEEL, 'liso', -chest.w / 2 - 0.15, 0.68, -0.07); }
    if (n('pico') > 0) { p(box(0.04, 0.7, 0.04, 1), WOOD, 'liso', -chest.w / 2 - 0.3, 0.35, -0.12, 0.15, 0, 0); p(box(0.3, 0.05, 0.04, 1), STEEL, 'liso', -chest.w / 2 - 0.3, 0.68, -0.07); }
  }
  if (shelf) {
    const p = frameAt(k, shelf.x, shelf.z, shelf.phi);
    const books = Math.min(7, n('libro') + (L.tier >= 3 && res.some(a => a.know.has('escritura')) ? 3 : 0));
    for (let i = 0; i < books; i++) p(box(0.05, 0.24, 0.18, 1), [0x8a3e22, 0x3d5a7a, 0x5a6a3a, 0x7a6a4a][i % 4], 'liso', -shelf.w / 2 + 0.1 + i * 0.06, 1.13, 0);
    if (n('remedio') > 0) for (let i = 0; i < 3; i++) p(new THREE.CylinderGeometry(0.03, 0.03, 0.12, 6), 0x3f9e8a, 'liso', 0.1 + i * 0.08, 1.52, 0);
    if (res.some(a => a.pastime === 'tallar')) for (let i = 0; i < 3; i++) p(new THREE.ConeGeometry(0.035, 0.13, 5), 0xb08a5a, 'liso', -0.25 + i * 0.1, 1.96, 0);
    if (L.tier >= 4 && s.knownAlive.has('radio')) { p(box(0.3, 0.2, 0.16, 1), 0x6b4a32, 'liso', 0.2, 0.22, 0); p(new THREE.CircleGeometry(0.05, 10), 0xffd27a, 'liso', 0.14, 0.22, 0.081, 0, 0, 0, true); }
  }
  // en el piso: la guitarra contra la pared, la red del que pesca, el juguete de los chicos, la cama del perro
  if (f === 0 && st.kind === 'choza') {
    const P = new Pack(L, 0);
    const spot = (w: number, d: number, walls = 'blr') => { const r = P.fit(w, d, walls, (x, z) => hash3(st.id, Math.round(x * 10), Math.round(z * 10))); if (r) P.take({ ...r, hw: r.hw, hd: r.hd }); return r; };
    if (res.some(a => a.pastime === 'cantar')) { const r = spot(0.3, 0.2); if (r) { const p = frameAt(k, r.x, r.z, r.phi); p(new THREE.CylinderGeometry(0.15, 0.15, 0.08, 10), 0xa0703a, 'liso', 0, 0.3, 0, Math.PI / 2 - 0.25, 0, 0); p(box(0.05, 0.5, 0.03, 1), DARK, 'liso', 0, 0.7, -0.08, -0.25, 0, 0); } }
    if (res.some(a => a.pastime === 'pescar' || a.skills.pesca > 0.35)) {       // la red colgada (con sus corchos) y la caña contra la pared
      const r = spot(0.7, 0.14, 'blr');
      if (r) {
        const p = frameAt(k, r.x, r.z, r.phi), NET = 0x6e6a58;
        for (let i = 0; i < 4; i++) p(box(0.5, 0.012, 0.012, 1), NET, 'liso', 0.08, 1.05 + i * 0.16, -0.045);
        for (let i = 0; i < 5; i++) p(box(0.012, 0.5, 0.012, 1), NET, 'liso', -0.14 + i * 0.11, 1.29, -0.045, 0, 0, (i - 2) * 0.05);
        for (const x of [-0.1, 0.08, 0.26]) p(box(0.05, 0.04, 0.03, 1), 0xc8783a, 'liso', x, 1.55, -0.04);
        p(box(0.03, 1.75, 0.03, 1), 0x7a5634, 'liso', -0.28, 0.88, -0.02, 0.06, 0, 0.1);
      }
    }
    if (res.some(a => a.pastime === 'mar')) { const r = spot(0.6, 0.12, 'blr'); if (r) { const p = frameAt(k, r.x, r.z, r.phi); p(box(0.6, 0.5, 0.02, 1), 0x8a7a58, 'liso', 0, 1.3, -0.04); } }
    if (res.some(a => ageYears(a) >= 1 && ageYears(a) < 10)) { const r = spot(0.3, 0.3, 'm'); if (r) { const p = frameAt(k, r.x, r.z, r.phi); p(box(0.24, 0.1, 0.08, 1), 0x9a6a3a, 'liso', 0, 0.16, 0); p(box(0.06, 0.12, 0.06, 1), 0x9a6a3a, 'liso', 0.1, 0.24, 0); for (const sx of [-0.08, 0.08]) p(box(0.03, 0.1, 0.06, 1), 0x9a6a3a, 'liso', sx, 0.05, 0); } }
    if (res.some(a => s.dogs.some(dg => dg.alive && dg.owner === a.id))) { const r = spot(0.6, 0.5); if (r) { const p = frameAt(k, r.x, r.z, r.phi); p(new THREE.CylinderGeometry(0.28, 0.3, 0.08, 12), HIDE, 'liso', 0, 0.04, 0); } }
  }
}

// ------------------------------------------------------------ la casa abierta (el corte)
export interface Room { group: THREE.Group; walls: THREE.Group[]; key: string; floor: number; st: number; tier: number; light: THREE.Vector3 | null; lamp: boolean; }
/** Interior de una planta: el piso, las cuatro paredes (cada una aparte: las que dan a la cámara se bajan para ver
 *  adentro), las ventanas, la puerta abierta, los muebles y lo que hay. Se arma en el lugar del edificio. */
export function buildRoom(s: Sim, st: Structure, floor: number, mats: { body: THREE.Material; glow: THREE.Material; win: THREE.Material }): Room | null {
  const d = s.designById(st.design), L = layoutOf(s, st);
  if (!roomy(d) || !L) return null;
  const W = L.W, D = L.D, t = L.tier, f = floor;
  const wallC = tintHue(WALL_COLOR[d.wall], d.hue, 0.04), wpat = WALL_PAT[d.wall];
  const modern = MODERN(d.wall), glass = d.wall === 'cristal';
  const inner = d.wall === 'madera' || d.wall === 'tabla' ? wallC : modern ? 0xece8e0 : t >= 2 ? 0xe2d7c2 : wallC;
  const innerPat: Pat = d.wall === 'madera' || d.wall === 'tabla' ? wpat : 'adobe';
  const g = new THREE.Group();
  const mesh = (k: Kit, cast = true) => {
    const geo = k.build(), m = new THREE.Mesh(geo.body, mats.body);
    m.castShadow = cast; m.receiveShadow = true;
    const out = new THREE.Group(); out.add(m);
    if (geo.wins) { const w = new THREE.Mesh(geo.wins, mats.glow); out.add(w); }
    return out;
  };
  // el piso
  const fk = new Kit();
  const [fc, fp]: [number, Pat] = t === 0 ? [0x6f5a40, 'adobe'] : modern ? [0xbdb7ab, 'hormigon'] : d.wall === 'ladrillo' ? [0xa5654a, 'ladrillo']
    : d.wall === 'piedra' ? [0x8d877b, 'losa'] : [0x8b6a46, 'tablas'];
  fk.add(box(W - 0.02, 0.06, D - 0.02, 2.4), fc, fp, 0, 0.03, 0);
  if (t === 0) for (let i = 0; i < 14; i++) fk.add(box(0.5, 0.01, 0.04, 1), STRAW, 'paja', (hash3(st.id, i, 1) - 0.5) * (W - 0.6), 0.065, (hash3(st.id, i, 2) - 0.5) * (D - 0.6), 0, hash3(st.id, i, 3) * 3, 0);
  g.add(mesh(fk, false));
  // las paredes
  const walls: THREE.Group[] = [];
  const wall = (len: number, cx: number, cz: number, nx: number, nz: number, segs: [number, number][], door: boolean) => {
    const k = new Kit(), along = nz !== 0 ? 0 : Math.PI / 2;   // a lo largo de x (fondo y frente) o de z (costados)
    const ax = Math.cos(along), az = Math.sin(along);
    for (const [a0, a1] of segs) {
      const l = a1 - a0, m = (a0 + a1) / 2;
      if (l < 0.02) continue;
      const px = cx + ax * m, pz = cz + az * m;
      if (glass) {
        k.add(box(nz ? l : WT, 0.18, nz ? WT : l, 1), 0x2c3a44, 'liso', px, FH - 0.09, pz);
        k.add(box(nz ? l : WT, 0.12, nz ? WT : l, 1), 0x2c3a44, 'liso', px, 0.06, pz);
        k.add(box(nz ? l : 0.04, FH - 0.3, nz ? 0.04 : l, 1), 0xcfe6f2, 'liso', px, FH / 2, pz, 0, 0, 0, true);
        for (let i = 0; i <= Math.floor(l / 1.1); i++) { const o = a0 + Math.min(l, i * 1.1); k.add(box(0.06, FH, 0.06, 1), 0x2c3a44, 'liso', cx + ax * o, FH / 2, cz + az * o); }
        continue;
      }
      k.add(box(nz ? l : WT - 0.03, FH, nz ? WT - 0.03 : l, 1.4), wallC, wpat, px + nx * 0.015, FH / 2, pz + nz * 0.015);
      k.add(box(nz ? l : 0.03, FH, nz ? 0.03 : l, 1.2), inner, innerPat, px - nx * (WT / 2 - 0.015), FH / 2, pz - nz * (WT / 2 - 0.015));
      if (t >= 2 && !modern) k.add(box(nz ? l : 0.035, 0.12, nz ? 0.035 : l, 1), DARK, 'liso', px - nx * (WT / 2), 0.06, pz - nz * (WT / 2));   // el zócalo
    }
    if (door && !glass) {                                       // el marco y la puerta abierta hacia adentro
      for (const sx of [-1, 1]) k.add(box(0.08, 1.98, WT + 0.04, 1), DARK, 'tablas', cx + sx * (DOOR_W / 2 + 0.02), 0.99, cz);
      k.add(box(DOOR_W + 0.2, 0.1, WT + 0.04, 1), DARK, 'tablas', cx, 1.98, cz);
      k.add(box(DOOR_W - 0.04, 1.92, 0.05, 2), modern ? 0x3a3f45 : 0x5a3d24, modern ? 'liso' : 'tablas', cx - DOOR_W / 2 + 0.03, 0.97, cz - nz * (DOOR_W / 2), 0, Math.PI / 2, 0);
    }
    // las ventanas, donde están por fuera
    const winAt = (o: number) => {
      const wx = cx + ax * o, wz = cz + az * o, wy = FH * 0.6;
      k.add(box(nz ? 0.56 : 0.05, 0.66, nz ? 0.05 : 0.56, 1), 0xffffff, 'liso', wx - nx * (WT / 2 + 0.005), wy, wz - nz * (WT / 2 + 0.005), 0, 0, 0, true);
      k.add(box(nz ? 0.66 : 0.12, 0.06, nz ? 0.12 : 0.66, 1), modern ? 0xd2cdc3 : WOOD, 'liso', wx - nx * (WT / 2 + 0.04), wy - 0.36, wz - nz * (WT / 2 + 0.04));
    };
    if (!glass) {
      if (nz > 0) { const nF = d.size + (f > 0 ? 1 : 0) + (modern ? 1 : 0); for (let i = 0; i < nF; i++) { const o = -W / 2 + (W * (i + 1)) / (nF + 1); if (f === 0 && Math.abs(o) < 0.6) continue; winAt(o); } }
      else if (nz < 0 && modern) { const nF = d.size + 1; for (let i = 0; i < nF; i++) winAt(-W / 2 + (W * (i + 1)) / (nF + 1)); }
      else if (nx !== 0) { const nS = Math.max(1, d.size - 1); for (let i = 0; i < nS; i++) winAt(-D / 2 + (D * (i + 1)) / (nS + 1)); }
    }
    const grp = mesh(k);
    grp.userData.n = [nx, nz]; grp.userData.c = [cx, cz]; grp.userData.h = 1;
    // la ventana usa el material de las ventanas de adentro (claras de día, oscuras de noche)
    grp.children.forEach((m, i) => { if (i === 1) (m as THREE.Mesh).material = mats.win; });
    walls.push(grp); g.add(grp);
  };
  const hw = W / 2 - WT / 2, hd = D / 2 - WT / 2;
  wall(W, 0, -hd, 0, -1, [[-W / 2, W / 2]], false);
  wall(D - 2 * WT, -hw, 0, -1, 0, [[-D / 2 + WT, D / 2 - WT]], false);
  wall(D - 2 * WT, hw, 0, 1, 0, [[-D / 2 + WT, D / 2 - WT]], false);
  if (f === 0) wall(W, 0, hd, 0, 1, [[-W / 2, -DOOR_W / 2], [DOOR_W / 2, W / 2]], true);
  else wall(W, 0, hd, 0, 1, [[-W / 2, W / 2]], false);
  if (f === 0 && !glass) {                                     // el dintel sobre la puerta, con la pared del frente
    const k = new Kit(); k.add(box(DOOR_W, FH - 2.03, WT, 1), wallC, wpat, 0, 2.03 + (FH - 2.03) / 2, hd);
    const lg = mesh(k); lg.userData.n = [0, 1]; lg.userData.c = [0, hd]; lg.userData.h = 1; lg.userData.lintel = true; walls.push(lg); g.add(lg);
  }
  // los muebles y lo que hay
  const k = new Kit();
  for (const fu of L.furn) if (fu.f === f) furniture(k, fu, L);
  decor(k, s, st, L, f);
  if (k.parts.length) g.add(mesh(k));
  g.position.set(st.x, st.y + BASE + FH * f, st.z); g.rotation.y = st.rot;
  const lt = L.light && L.light.f === f ? toWorld(st, L.light.x, L.light.z) : null;
  // arriba no hay fuego: una vela (o la lámpara) en el medio de la pieza
  const c = toWorld(st, 0, 0);
  return { group: g, walls, key: '', floor: f, st: st.id, tier: t, lamp: !lt,
    light: lt ? new THREE.Vector3(lt.x, st.y + BASE + FH * f + (L.light!.y), lt.z) : new THREE.Vector3(c.x, st.y + BASE + FH * f + 1.55, c.z) };
}
/** Lo que cambia lo de adentro (para rehacerlo): la familia, la época y lo que tienen a mano. */
export function roomKey(s: Sim, st: Structure, floor: number): string {
  const L = layoutOf(s, st);
  if (!L) return '';
  const res = st.kind === 'choza' ? residents(s, st.id) : [];
  const n = (it: Item) => Math.min(9, res.reduce((m, a) => m + (a.inv[it] ?? 0), 0) + (st.stock[it] ?? 0));
  return `${L.key}|${floor}|${(['pan', 'baya', 'grano', 'madera', 'hacha', 'pico', 'libro', 'remedio'] as Item[]).map(i => Math.min(n(i), i === 'madera' ? 9 : 3)).join('')}`;
}

// ------------------------------------------------------------- paredes y estorbos (para caminar)
export interface Seg { x0: number; z0: number; x1: number; z1: number; }
/** Las paredes de una planta, como segmentos en el plano (con el vano de la puerta en la planta baja). */
export function wallSegs(L: { W: number; D: number }, f: number): Seg[] {
  const hw = L.W / 2 - WT / 2, hd = L.D / 2 - WT / 2;
  const out: Seg[] = [
    { x0: -hw, z0: -hd, x1: hw, z1: -hd }, { x0: -hw, z0: -hd, x1: -hw, z1: hd }, { x0: hw, z0: -hd, x1: hw, z1: hd },
  ];
  if (f === 0) { out.push({ x0: -hw, z0: hd, x1: -DOOR_W / 2, z1: hd }, { x0: DOOR_W / 2, z0: hd, x1: hw, z1: hd }); }
  else out.push({ x0: -hw, z0: hd, x1: hw, z1: hd });
  return out;
}
