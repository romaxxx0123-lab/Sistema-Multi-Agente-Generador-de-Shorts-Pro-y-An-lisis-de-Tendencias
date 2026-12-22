// Lo común a las opciones para decorar las dos placas verdes del escritorio
// (A, la de los mechas, y C2, la de la pileta) con las piezas de un set.
// Cada opción dibuja primero el escritorio como está hoy (piso-ciudad-antes)
// y después agrega solo piezas de su caja: el Stock avisa si falta alguna.
//
// Lo que ya hay y no se toca (studs, x hacia la derecha, z hacia la pared):
//   A  (x 0-31):  mecha oscuro con los pies en x 0-9, z 13-17 y el cuerpo en
//                 x 0-12, z 12-22 desde 9 plates de alto; mecha dorado con los
//                 pies en x 25-31, z 10-13 y x 26-30, z 17-21 y el cuerpo en
//                 x 23-31, z 10-21; borde gris en z 0 (x 7-31); dos piedras
//                 ovaladas (x 25-28, z 25-26 y x 22-25, z 28-29); una planta
//                 de hojas lima en x 14-16, z 11-15.
//   C2 (x 64-95): borde gris en z 0; pileta en x 64-74, z 22-31; plaza beige
//                 en x 77-89, z 18-31; mesas en x 65-67 y 72-74, z 13-15;
//                 banco en x 67-72, z 18-20.
import antes from '../piso-ciudad-antes/model.mjs';
import { Stock } from '../../lib/stock.mjs';
import { validate } from '../../lib/validate.mjs';
import { applyPoint } from '../../lib/ldraw.mjs';
import { TOP } from '../piso-ciudad/placas.mjs';
export { TOP, C } from '../piso-ciudad/placas.mjs';

// Escritorio de hoy + la caja (o las cajas) de donde salen las piezas nuevas.
export function escritorio(m, h, sets) {
  antes(m, h);
  const stock = new Stock(m, sets);
  m.stock = stock;
  return stock;
}

// Pieza redonda centrada en su origen (flores, coronas, plates 1x1 redondas)
// sobre el stud (x, z) de lo que haya abajo, a la altura y (plates).
export function centered(m, part, color, x, y, z, { turn = 0 } = {}) {
  const def = m.partDef(part);
  const box = m.localBox(def);
  const c = Math.cos(turn), s = Math.sin(turn);
  return m.addRaw(part, color, [c, 0, s, 0, 1, 0, -s, 0, c, x * 20 + 10, -y * 8 - box.max[1], z * 20 + 10]);
}

// Cuánto de la caja se usó: { usadas, total, sobran: [{ part, name, color, qty }] }
export function resumen(stock) {
  const left = stock.remaining();
  const sobran = left.reduce((n, r) => n + r.qty, 0);
  const over = stock.over();
  if (over.length) console.warn(`Faltan piezas en la caja: ${over.join(', ')}`);
  return { usadas: stock.total - sobran, total: stock.total, sobran: left };
}

// Imprime el resumen agrupado por categoría (para elegir qué más usar).
export function informe(stock, title) {
  const r = resumen(stock);
  console.log(`\n${title}: usa ${r.usadas} de ${r.total} piezas (${Math.round((100 * r.usadas) / r.total)} %). Sobran ${r.total - r.usadas}:`);
  const groups = new Map();
  for (const x of r.sobran) {
    const k = x.category;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(`${x.qty}× ${x.part} ${x.color}`);
  }
  for (const [k, v] of [...groups].sort((a, b) => b[1].length - a[1].length)) console.log(`  [${k}] ${v.join(', ')}`);
  return r;
}

// Minifiguras de prueba (no son piezas): comprueban que sigue habiendo lugar.
const SUITS = ['Red', 'Blue', 'Black', 'White', 'Green', 'Dark Bluish Gray', 'Orange', 'Tan', 'Dark Red', 'Medium Azure', 'Lime', 'Bright Pink'];
export function gente(m, spots) {
  spots.forEach(([x, y, z, face = 'S'], i) => m.fig(x, y, z, { face, color: SUITS[i % SUITS.length] }));
}
export { TOP as PISO };

// Generador pseudoaleatorio fijo (para que los canteros salgan siempre iguales).
export function rand(seed = 1) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// Lugares de un cantero alrededor de (cx, cz): los más cercanos primero, con
// un poco de desorden. skip(x, z) descarta los que no se pueden usar.
export function bedSpots(cx, cz, r = 2, { seed = 1, skip = null } = {}) {
  const rnd = rand(seed);
  const out = [];
  for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
    if (!dx && !dz) continue;
    const x = cx + dx, z = cz + dz;
    if (skip && skip(x, z)) continue;
    out.push({ x, z, d: Math.hypot(dx, dz) + rnd() * 0.9 });
  }
  return out.sort((a, b) => a.d - b.d);
}

// Saca las piezas sueltas (desde el índice "from") que chocan con algo o aplastan
// un stud, de la última hacia atrás, y vuelve a contar la caja. Sirve para
// canteros: se ofrecen más lugares de los que entran y quedan los que caben.
// Pensado para piezas sueltas (flores, hojas, baldosas, ramitas).
// Con figs, también cuentan las minifiguras de prueba y las siluetas de los
// mechas que ya estén puestas: lo que les choque se saca.
// Como en scripts/build-model.mjs, cada pie de minifigura que cae sobre un stud
// queda unido a esa pieza: si no, el stud de abajo contaría como aplastado y se
// sacaría la pieza donde la minifigura está parada.
function conFiguras(m) {
  if (!m.props?.length) return m;
  const N = m.placements.length;
  m.props.forEach((p, i) => { p.index = N + i; });
  const both = Object.create(m);
  both.placements = [...m.placements, ...m.props];
  both.links = [...m.links, ...m.propLinks.map(([a, b]) => [a.index, b.index])];
  const key = (x, y, z) => `${Math.round(x)}|${Math.round(y)}|${Math.round(z)}`;
  const studAt = new Map();
  for (const q of m.placements) for (const st of m.studsOf(q)) if (st.axis[1] < -0.99) studAt.set(key(...st.base), q.index);
  for (const p of m.props) {
    if (p.def.ld !== '3815c01') continue;
    for (const side of [-10, 10]) {
      const q = studAt.get(key(...applyPoint(p.matrix, side, 40, 0)));
      if (q !== undefined) both.links.push([p.index, q]);
    }
  }
  return both;
}

// Saca piezas puntuales (las mismas que devolvió add/onStud) y vuelve a contar
// la caja: por ejemplo, el tallo que quedó solo porque su hoja no entraba.
export function quitar(m, list, stock = m.stock) {
  const out = new Set(list);
  if (!out.size) return 0;
  const gone = new Set(m.placements.filter((p) => out.has(p)).map((p) => p.index));
  const keep = m.placements.filter((p) => !out.has(p));
  const map = new Map(keep.map((p, i) => [p.index, i]));
  m.links = m.links.filter(([a, b]) => !gone.has(a) && !gone.has(b)).map(([a, b]) => [map.get(a), map.get(b)]);
  keep.forEach((p, i) => { p.index = i; });
  m.placements.length = 0;
  m.placements.push(...keep);
  if (stock) stock.recount();
  return gone.size;
}

export function prune(m, from, stock = m.stock, { rounds = 6, figs = true } = {}) {
  let removed = 0;
  for (let r = 0; r < rounds; r++) {
    const res = validate(figs ? conFiguras(m) : m);
    const bad = new Set();
    for (const e of res.errors) {
      if (/^Pieza sin sostén/.test(e)) {
        // lo que quedó flotando porque se sacó lo de abajo
        const id = +(e.match(/#(\d+) /) || [])[1];
        if (id >= from) bad.add(id);
        continue;
      }
      if (!/^(Choque|Stud aplastado|Pieza duplicada)/.test(e)) continue;
      const ids = [...e.matchAll(/#(\d+) /g)].map((x) => +x[1]).filter((i) => i >= from);
      if (ids.length) bad.add(Math.max(...ids));
    }
    if (!bad.size) break;
    if (process.env.PRUNE_DEBUG) for (const e of res.errors) if ([...bad].some((i) => e.includes(`#${i} `))) console.log('  prune:', e);
    // Las uniones declaradas de lo que se saca se van con la pieza; lo que
    // quede colgando de ella se saca en la vuelta siguiente (queda sin sostén).
    const keep = m.placements.filter((p) => !bad.has(p.index));
    const map = new Map(keep.map((p, i) => [p.index, i]));
    m.links = m.links.filter(([a, b]) => !bad.has(a) && !bad.has(b)).map(([a, b]) => [map.get(a), map.get(b)]);
    keep.forEach((p, i) => { p.index = i; });
    m.placements.length = 0;
    m.placements.push(...keep);
    removed += bad.size;
  }
  if (stock) stock.recount();
  return removed;
}
