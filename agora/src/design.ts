// Arquitectura emergente: los diseños se inventan, se copian entre vecinos y evolucionan con lo que saben.
import type { Agent } from './agent';
import type { RNG } from './core';
import { Inv, Item, Know, SKind, BUILD, ITEMS, add } from './economy';

export type Wall = 'madera' | 'tabla' | 'adobe' | 'piedra' | 'ladrillo' | 'hormigon' | 'cristal';
export type Roof = 'ramas' | 'paja' | 'tablas' | 'teja' | 'losa' | 'chapa' | 'terraza' | 'solar';
export type Shape = 'conico' | 'dosaguas' | 'cuatroaguas' | 'plano' | 'cupula';
export type Orn = 'ninguno' | 'tallas' | 'rejas';

export interface Design {
  id: number; kind: SKind; name: string; sig: string;
  wall: Wall; roof: Roof; shape: Shape; floors: number; size: number; columns: number;
  porch: boolean; chimney: boolean; glass: boolean; orn: Orn; hue: number;
  inventor: number; inventorName: string; house: string; born: number; uses: number;
  cost: Inv; work: number; prestige: number;
}

const WALLS: Wall[] = ['madera', 'tabla', 'adobe', 'piedra', 'ladrillo', 'hormigon', 'cristal'];
const ROOFS: Roof[] = ['ramas', 'paja', 'tablas', 'teja', 'losa', 'chapa', 'terraza', 'solar'];
const SHAPES: Shape[] = ['conico', 'dosaguas', 'cuatroaguas', 'plano', 'cupula'];

export const WALL: Record<Wall, { need: Know | null; need2?: Know; item: Item; tier: number; label: string; maxFloors: number }> = {
  madera:   { need: null,          item: 'madera',   tier: 0,   label: 'troncos',  maxFloors: 2 },
  tabla:    { need: 'carpinteria', item: 'tabla',    tier: 1,   label: 'tablas',   maxFloors: 3 },
  adobe:    { need: 'alfareria',   item: 'adobe',    tier: 1.5, label: 'adobe',    maxFloors: 2 },
  piedra:   { need: 'mamposteria', item: 'piedra',   tier: 2.4, label: 'piedra',   maxFloors: 4 },
  ladrillo: { need: 'alfareria',   item: 'ladrillo', tier: 3,   label: 'ladrillo', maxFloors: 5 },
  hormigon: { need: 'hormigon',    item: 'cemento',  tier: 4,   label: 'hormigón', maxFloors: 8 },
  cristal:  { need: 'electricidad', need2: 'vidrieria', item: 'acero', tier: 5.2, label: 'vidrio y acero', maxFloors: 14 },
};
export const ROOF: Record<Roof, { need: Know | null; item: Item; tier: number; label: string }> = {
  ramas:   { need: null,          item: 'madera',   tier: 0,   label: 'ramas' },
  paja:    { need: 'agricultura', item: 'paja',     tier: 0.8, label: 'paja' },
  tablas:  { need: 'carpinteria', item: 'tabla',    tier: 1,   label: 'tablas' },
  teja:    { need: 'alfareria',   item: 'teja',     tier: 2.2, label: 'teja' },
  losa:    { need: 'mamposteria', item: 'piedra',   tier: 1.6, label: 'losa' },
  chapa:   { need: 'vapor',       item: 'acero',    tier: 1.8, label: 'chapa' },
  terraza: { need: 'hormigon',    item: 'cemento',  tier: 2.6, label: 'terraza' },
  solar:   { need: 'computacion', item: 'circuito', tier: 3.8, label: 'paneles solares' },
};
/** Techos que sólo van sobre azotea plana. */
const FLAT_ONLY: Roof[] = ['terraza', 'solar'];
export const SHAPE: Record<Shape, { need: Know | null; tier: number }> = {
  conico:      { need: null,           tier: 0 },
  dosaguas:    { need: 'carpinteria',  tier: 1 },
  cuatroaguas: { need: 'carpinteria',  tier: 1.3 },
  plano:       { need: 'mamposteria',  tier: 1.1 },
  cupula:      { need: 'arquitectura', tier: 3 },
};
/** Obras sin techo ni plantas: una base de piedra, ladrillo u hormigón (la antena y la plataforma suman su acero). */
export const SOLID: SKind[] = ['pozo', 'monumento', 'torre', 'plataforma'];

export interface Opts {
  walls: Wall[]; roofs: Roof[]; shapes: Shape[]; maxFloors: number; maxCols: number;
  porch: boolean; chimney: boolean; glass: boolean; orns: Orn[];
}
/** Lo que alguien sabe hacer limita lo que puede imaginar. */
export function allowed(know: Set<Know>): Opts {
  const ok = (k: Know | null) => !k || know.has(k);
  const orns: Orn[] = ['ninguno'];
  if (know.has('carpinteria')) orns.push('tallas');
  if (know.has('herreria')) orns.push('rejas');
  return {
    walls: WALLS.filter(w => ok(WALL[w].need) && ok(WALL[w].need2 ?? null)),
    roofs: ROOFS.filter(r => ok(ROOF[r].need)),
    shapes: SHAPES.filter(s => ok(SHAPE[s].need)),
    // la altura la dan el saber (y el ascensor): piedra y ladrillo hasta cuatro o cinco; hormigón, ocho; vidrio y acero, rascacielos
    maxFloors: know.has('computacion') ? 14 : know.has('electricidad') ? 10 : know.has('hormigon') ? 8 : know.has('arquitectura') ? 3 : know.has('carpinteria') ? 2 : 1,
    maxCols: know.has('arquitectura') ? 4 : know.has('mamposteria') ? 2 : 0,
    porch: know.has('carpinteria'), chimney: know.has('mamposteria'), glass: know.has('vidrieria'), orns,
  };
}
export function feasible(d: Design, know: Set<Know>): boolean {
  const o = allowed(know);
  const k = BUILD[d.kind].know;
  return o.walls.includes(d.wall) && o.roofs.includes(d.roof) && o.shapes.includes(d.shape)
    && d.floors <= Math.min(o.maxFloors, WALL[d.wall].maxFloors) && d.columns <= o.maxCols && (!d.porch || o.porch) && (!d.chimney || o.chimney)
    && (!d.glass || o.glass) && o.orns.includes(d.orn) && (!k || know.has(k));
}

/** Avances que el agente domina y que ningún diseño conocido usa todavía: invitan a innovar. */
export function hasNewTech(o: Opts, known: Design[]): boolean {
  if (!known.length) return false;
  const mw = Math.max(...known.map(d => WALL[d.wall].tier));
  const mr = Math.max(...known.map(d => ROOF[d.roof].tier));
  const mf = Math.max(...known.map(d => d.floors));
  return o.walls.some(w => WALL[w].tier > mw) || o.roofs.some(r => ROOF[r].tier > mr + 0.5) || o.maxFloors > mf
    || (o.glass && !known.some(d => d.glass)) || (o.shapes.includes('cupula') && !known.some(d => d.shape === 'cupula'))
    || (o.orns.includes('rejas') && !known.some(d => d.orn === 'rejas'));
}

export function famHue(house: string): number {
  let h = 2166136261;
  for (let i = 0; i < house.length; i++) { h ^= house.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000;
}
export const art = (d: Design) => (d.kind === 'choza' || BUILD[d.kind].fem ? 'una' : 'un');
export const designValue = (d: Design) =>
  (Object.keys(d.cost) as Item[]).reduce((v, i) => v + (d.cost[i] ?? 0) * ITEMS[i].value, 0);

function legalize(d: Design) {
  d.size = Math.max(1, Math.min(3, d.size));
  d.floors = Math.max(1, Math.min(WALL[d.wall].maxFloors, d.floors));          // con troncos no se sube a diez pisos
  if (d.floors > 4 && d.shape !== 'plano' && d.shape !== 'cupula') d.shape = 'plano';   // lo alto, de azotea
  if (FLAT_ONLY.includes(d.roof) && d.shape !== 'plano') d.shape = 'plano';
  d.columns = d.columns >= 4 ? 4 : d.columns >= 2 ? 2 : 0;
  if (SOLID.includes(d.kind)) {
    if (d.wall !== 'piedra' && d.wall !== 'ladrillo' && d.wall !== 'hormigon') d.wall = 'piedra';
    if (d.kind === 'plataforma') d.size = 3;
    d.floors = 1; d.porch = false; d.chimney = false; d.glass = false; d.roof = 'losa'; d.shape = 'plano';
    if (d.orn === 'tallas') d.orn = 'ninguno';
  }
  if (d.shape === 'conico') { d.size = 1; d.floors = 1; }
  if (d.shape === 'cupula' && d.size < 2) d.size = 2;
  if (d.shape === 'cupula' && d.kind === 'choza' && d.size < 3) d.shape = 'cuatroaguas';
}

const NUM = ['', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce'];
function nameOf(d: Design): string {
  const noun = d.kind === 'choza'
    ? (d.floors >= 10 ? 'Rascacielos' : d.floors >= 7 ? 'Torre' : d.floors >= 4 ? 'Edificio' : d.size >= 3 ? 'Casona' : d.size === 2 ? 'Casa' : 'Choza')
    : BUILD[d.kind].label;
  const f: string[] = [];
  if (d.shape === 'cupula') f.push('con cúpula');
  if (d.floors >= 2) f.push(`de ${NUM[d.floors] ?? d.floors} plantas`);
  if (d.columns >= 4) f.push('con columnata'); else if (d.columns) f.push('con columnas');
  if (d.glass) f.push('con vidrieras');
  if (d.orn === 'rejas') f.push('con rejas'); else if (d.orn === 'tallas') f.push('tallada');
  if (d.porch) f.push('con porche');
  if (!SOLID.includes(d.kind) && (d.roof === 'teja' || d.roof === 'paja') && f.length < 2) f.push(`con techo de ${ROOF[d.roof].label}`);
  if (!SOLID.includes(d.kind) && d.roof === 'solar' && f.length < 2) f.push('con paneles solares');
  if (d.kind === 'torre') return 'Antena de radio';
  if (d.kind === 'plataforma') return 'Plataforma de lanzamiento';
  let s = `${noun} de ${WALL[d.wall].label}`;
  if (f[0]) s += ` ${f[0]}`;
  if (f[1]) s += f[0].startsWith('con ') && f[1].startsWith('con ') ? ` y ${f[1].slice(4)}` : ` ${f[1]}`;
  return s;
}

/** Calcula firma, costo, trabajo, prestigio y nombre. Mismo diseño = misma firma (el tono familiar no cuenta). */
export function finalize(d: Design): Design {
  legalize(d);
  d.sig = [d.kind, d.wall, d.roof, d.shape, d.floors, d.size, d.columns, +d.porch, +d.chimney, +d.glass, d.orn].join('|');
  const area = [0, 1, 1.7, 2.6][d.size];
  const c: Inv = { ...BUILD[d.kind].cost };
  if (SOLID.includes(d.kind)) {
    add(c, WALL[d.wall].item, Math.round((d.kind === 'pozo' ? 10 : d.kind === 'torre' ? 12 : 26) * area));
    if (d.columns) add(c, 'piedra', d.columns * 2);
    if (d.orn === 'rejas') add(c, 'hierro', 2);
  } else {
    // de la cuarta planta para arriba se levanta con estructura: rinde más el material por piso
    add(c, WALL[d.wall].item, Math.round(7 * area * Math.min(d.floors, 3) + 3.5 * area * Math.max(0, d.floors - 3)));
    add(c, ROOF[d.roof].item, Math.round(4 * area));
    if (d.floors > 1) add(c, WALL[d.wall].tier >= 4 ? 'acero' : 'tabla', WALL[d.wall].tier >= 4 ? Math.ceil(d.floors / 3) : 3 * (d.floors - 1));
    if (d.floors > 5) add(c, 'maquina', Math.ceil((d.floors - 5) / 4));          // el ascensor
    if (d.columns) add(c, 'piedra', 2 * d.columns);
    if (d.porch) add(c, 'tabla', 3);
    if (d.chimney) add(c, 'piedra', 3);
    if (d.shape === 'cupula') add(c, 'piedra', 6 * d.size);
    if (d.glass) add(c, 'vidrio', d.floors * d.size);
    if (d.orn === 'tallas') add(c, 'tabla', 2);
    if (d.orn === 'rejas') add(c, 'hierro', d.floors + 1);
  }
  d.cost = c;
  const spec = BUILD[d.kind];
  d.work = Math.round(spec.work * (0.6 + 0.4 * area) * (0.75 + 0.25 * Math.min(d.floors, 4) + 0.45 * Math.max(0, d.floors - 4)) * (1 + WALL[d.wall].tier * 0.12));
  d.prestige = spec.prestige * 0.3 + WALL[d.wall].tier * 1.5 + ROOF[d.roof].tier + SHAPE[d.shape].tier + (d.floors - 1) * 2
    + d.columns * 0.6 + (d.porch ? 0.6 : 0) + (d.glass ? 2 : 0) + (d.orn === 'tallas' ? 1 : d.orn === 'rejas' ? 1.6 : 0) + (d.size - 1) * 1.2;
  d.name = nameOf(d);
  return d;
}

function blank(kind: SKind, a: Agent, born: number): Design {
  return {
    id: 0, kind, name: '', sig: '', wall: 'madera', roof: 'ramas', shape: 'conico', floors: 1, size: 1, columns: 0,
    porch: false, chimney: false, glass: false, orn: 'ninguno', hue: famHue(a.house),
    inventor: a.id, inventorName: a.name, house: a.house, born, uses: 0, cost: {}, work: 0, prestige: 0,
  };
}

/** Lo primero que se le ocurre a quien nunca vio ese tipo de edificio: sensato, no lo más caro. */
export function baseDesign(kind: SKind, a: Agent, born: number): Design {
  const o = allowed(a.know);
  const d = blank(kind, a, born);
  const cap = kind === 'choza' ? 1.6 : BUILD[kind].public ? 3 : 2.5;
  const pick = <T extends string>(arr: T[], tier: (x: T) => number) =>
    arr.filter(x => tier(x) <= cap).sort((x, y) => tier(y) - tier(x))[0] ?? arr[0];
  d.wall = pick(o.walls, w => WALL[w].tier);
  d.roof = pick(o.roofs, r => ROOF[r].tier);
  d.size = kind === 'choza' ? 1 : kind === 'ayuntamiento' || kind === 'universidad' || kind === 'fabrica' ? 3
    : kind === 'mercado' || kind === 'almacen' || kind === 'escuela' || kind === 'hospital' || kind === 'laboratorio' || kind === 'usina' ? 2 : 1;
  const nonCone = o.shapes.find(x => x === 'dosaguas') ?? o.shapes.find(x => x !== 'conico');
  d.shape = kind === 'ayuntamiento' && o.shapes.includes('cupula') ? 'cupula' : (nonCone ?? 'conico');
  if (d.shape === 'conico') d.size = 1;
  d.floors = kind === 'ayuntamiento' || kind === 'escuela' ? Math.min(2, o.maxFloors)
    : kind === 'universidad' || kind === 'hospital' ? Math.min(3, o.maxFloors) : kind === 'laboratorio' ? Math.min(4, o.maxFloors) : 1;
  if (kind === 'fabrica' || kind === 'usina') d.shape = o.shapes.includes('plano') ? 'plano' : d.shape;
  d.columns = kind === 'ayuntamiento' || kind === 'monumento' ? o.maxCols : 0;
  d.chimney = o.chimney && (kind === 'taller' || kind === 'panaderia' || kind === 'horno' || kind === 'fragua');
  if (kind === 'laboratorio' || kind === 'hospital') d.glass = o.glass;
  return d;
}

/** Variar un diseño conocido: el ambicioso sube de categoría, el curioso prueba formas nuevas. */
export function mutate(base: Design, a: Agent, rng: RNG, born: number): Design {
  const o = allowed(a.know);
  const d: Design = {
    ...base, id: 0, inventor: a.id, inventorName: a.name, house: a.house, born, uses: 0, cost: {},
    hue: (base.hue * 0.5 + famHue(a.house) * 0.5) % 1,
  };
  const amb = a.traits.ambicion, cur = a.traits.curiosidad;
  const solid = SOLID.includes(d.kind);
  const firstRoofed = () => o.shapes.find(x => x === 'dosaguas') ?? o.shapes.find(x => x !== 'conico') ?? 'conico';
  const n = 1 + (rng.chance(0.3 + cur * 0.3) ? 1 : 0);
  for (let k = 0; k < n; k++) {
    const opts: [() => void, number][] = [];
    const up = o.walls.filter(w => WALL[w].tier > WALL[d.wall].tier);
    if (up.length) opts.push([() => { d.wall = rng.pick(up); }, 1 + amb * 2]);
    const other = o.walls.filter(w => w !== d.wall);
    if (other.length) opts.push([() => { d.wall = rng.pick(other); }, 0.3 + cur]);
    const roofs = o.roofs.filter(r => r !== d.roof);
    if (roofs.length && !solid) opts.push([() => { d.roof = rng.pick(roofs); }, 0.6 + cur]);
    const shapes = o.shapes.filter(s => s !== d.shape && s !== 'conico');
    if (shapes.length && !solid) opts.push([() => { d.shape = rng.pick(shapes); }, 0.5 + cur * 1.2]);
    const top = Math.min(o.maxFloors, WALL[d.wall].maxFloors);
    if (d.floors < top && !solid) opts.push([() => { d.floors = Math.min(top, d.floors + (d.floors >= 3 ? rng.int(1, 3) : 1)); if (d.shape === 'conico') d.shape = firstRoofed(); }, 0.6 + amb * 1.6]);
    if (d.size < 3 && o.shapes.some(x => x !== 'conico')) opts.push([() => { d.size++; if (d.shape === 'conico') d.shape = firstRoofed(); }, 0.5 + amb * 1.4]);
    if (d.size > 1 && a.traits.codicia > 0.6) opts.push([() => { d.size--; }, 0.4]);
    if (d.columns < o.maxCols) opts.push([() => { d.columns += 2; }, 0.4 + amb]);
    if (o.porch && !d.porch && !solid) opts.push([() => { d.porch = true; }, 0.4 + a.traits.empatia]);
    if (o.chimney && !d.chimney && !solid) opts.push([() => { d.chimney = true; }, 0.35]);
    if (o.glass && !d.glass && !solid) opts.push([() => { d.glass = true; }, 1.2 + amb]);
    const orns = o.orns.filter(x => x !== d.orn);
    if (orns.length && o.orns.length > 1) opts.push([() => { d.orn = rng.pick(orns); }, 0.35 + cur * 0.6]);
    if (!opts.length) break;
    let r = rng.next() * opts.reduce((s, x) => s + x[1], 0);
    for (const [fn, w] of opts) { r -= w; if (r <= 0) { fn(); break; } }
  }
  return d;
}

/** El diseño con el que llegaron los colonos. */
export function foundersDesign(): Design {
  return finalize({
    id: 0, kind: 'choza', name: '', sig: '', wall: 'madera', roof: 'ramas', shape: 'conico', floors: 1, size: 1, columns: 0,
    porch: false, chimney: false, glass: false, orn: 'ninguno', hue: 0.1,
    inventor: 0, inventorName: 'los colonos', house: '—', born: 0, uses: 0, cost: {}, work: 0, prestige: 0,
  });
}

// ------------------------------------------------------------ la planta en el suelo
/** Lo que un edificio ocupa en el suelo: un rectángulo orientado con el alero, y adelante el pórtico, la galería o los
 *  puestos; al costado el anexo del oficio (banco, horno, fragua, la torre de la usina); atrás, los surcos de la granja. */
export interface Foot { cx: number; cz: number; sx: number; sz: number; fx: number; fz: number; hw: number; hd: number }
const ANNEX: Partial<Record<SKind, number>> = { taller: 1.8, panaderia: 2.2, almacen: 0.9, horno: 2.8, fragua: 1.7, fabrica: 1.1, usina: 5.4 };
export function footprint(d: Design, x: number, z: number, rot: number, pad = 0): Foot {
  let W: number, D: number, front = 0, back = 0, side = 0;
  if (d.kind === 'pozo') { W = D = 2.4 + d.size * 0.5; }
  else if (d.kind === 'monumento') { W = D = 4.2 * (0.8 + d.size * 0.35); }
  else if (d.kind === 'torre') { W = D = 4; }
  else if (d.kind === 'plataforma') { W = D = 10; }
  else {
    const w0 = [0, 3.0, 4.4, 6.0][d.size];
    W = w0 + 0.7; D = [0, 2.6, 3.6, 4.8][d.size] + 0.7;
    front = d.kind === 'mercado' ? 2.2 : d.columns || d.porch ? 1.0 : 0;
    if (d.kind === 'granja') { back = 7.1; side = Math.max(0, 5.3 - w0); }
    side = Math.max(side, ANNEX[d.kind] ?? 0);
  }
  // la figura mira hacia +z local; girada, el frente apunta a (sin rot, cos rot) y el costado a (cos rot, -sin rot)
  const sx = Math.cos(rot), sz = -Math.sin(rot), fx = Math.sin(rot), fz = Math.cos(rot);
  const ox = side / 2, oz = (front - back) / 2;
  return { cx: x + sx * ox + fx * oz, cz: z + sz * ox + fz * oz, sx, sz, fx, fz, hw: (W + side) / 2 + pad, hd: (D + front + back) / 2 + pad };
}
/** ¿Se pisan dos plantas? (ejes separadores: si en alguno no se tocan, no se cruzan). */
export function footsCross(A: Foot, B: Foot): boolean {
  const dx = A.cx - B.cx, dz = A.cz - B.cz;
  const rr = Math.hypot(A.hw, A.hd) + Math.hypot(B.hw, B.hd);
  if (dx * dx + dz * dz > rr * rr) return false;
  for (const [ax, az] of [[A.sx, A.sz], [A.fx, A.fz], [B.sx, B.sz], [B.fx, B.fz]]) {
    const ra = A.hw * Math.abs(A.sx * ax + A.sz * az) + A.hd * Math.abs(A.fx * ax + A.fz * az);
    const rb = B.hw * Math.abs(B.sx * ax + B.sz * az) + B.hd * Math.abs(B.fx * ax + B.fz * az);
    if (Math.abs(dx * ax + dz * az) > ra + rb) return false;
  }
  return true;
}
