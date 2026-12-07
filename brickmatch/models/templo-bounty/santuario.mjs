// El santuario del dragón, atrás de la pagoda: un pabellón chico con los
// últimos cuatro paneles curvos del casco y la cabeza de dragón roja en un
// pedestal, con ofrendas a los costados.
import { C, G } from './comun.mjs';
import { cellsOf } from '../../lib/stock.mjs';

export const shrineOrder = ['Santuario: losa y postes', 'Santuario: vigas y arcos', 'Santuario: altar del dragón', 'Santuario: techo de paja'];

// (ox, oz): esquina suroeste de un cuadrado de 8 × 8 studs (la losa ocupa z 1-6).
export function shrine(m, { rect }, stock, ox = 1, oz = -23) {
  const add = (part, color, x, y, z, opts) => m.add(part, color, ox + x, G + y, oz + z, opts);
  const box = (kind, color, x, y, z, w, d) => rect(kind, color, ox + x, G + y, oz + z, w, d);

  m.step('Santuario: losa y postes', 'Una losa de piedra de 8×6 y cuatro postes negros con la cara inclinada hacia afuera; arriba de cada uno, un ladrillo oscuro.');
  const slab = cellsOf(ox, oz + 1, 8, 6);
  stock.pack('plate', [C.stone, C.pale, C.roof], slab, G);
  if (slab.size) throw new Error('Santuario: faltan placas para la losa');
  for (const x of [0, 7]) {
    add('4460b', C.roof, x, 1, 1, { face: 'S' });
    add('4460b', C.roof, x, 1, 5, { face: 'N' });
    add('3005', C.dark, x, 10, 2);
    add('3005', C.dark, x, 10, 5);
  }

  m.step('Santuario: vigas y arcos', 'Dos vigas oscuras de lado a lado. En cada punta, una placa y dos arcos marrones que sostienen el techo; arriba, placas rojas.');
  for (const z of [2, 5]) box('plate', C.dark, 0, 13, z, 8, 1);
  for (const x of [0, 7]) {
    box('plate', C.ground, x, 14, 2, 1, 4);
    add('3659', C.wood, x, 15, 2, { rot: 1 });
    add('3659', C.wood, x, 18, 2, { rot: 1 });
    for (const z of [2, 4]) add('3023', C.red, x, 21, z, { rot: 1 });
  }
  for (const x of [0, 2, 4, 6]) box('plate', C.red, x, 22, 2, 2, 4);

  m.step('Santuario: altar del dragón', 'La cabeza de dragón va sobre un pedestal negro, mirando al patio. A un costado, la mesa de las copas y el trofeo; al otro, la de las velas doradas.');
  add('3003', C.roof, 3, 1, 3);
  const ped = add('4032a', C.stone, 3, 4, 3);
  const head = m.addRaw('7243pr0003', C.red, [1, 0, 0, 0, 1, 0, 0, 0, 1, (ox + 4) * 20, -(G + 5) * 8 - 7.3, (oz + 4) * 20], { on: ped });
  // mesas de ofrendas: cuatro patas redondas y una placa de 2×2
  for (const tx of [1, 5]) {
    for (const [dx, dz] of [[0, 0], [1, 1]]) add('3062b', C.roof, tx + dx, 1, 3 + dz);
    add('3022', C.stone, tx, 4, 3);
  }
  add('2343', C.gold, 1, 5, 3);
  add('2343', C.gold, 2, 5, 4);
  add('90398', C.gold, 1, 5, 4);
  add('59900', C.gold, 2, 5, 3);
  add('59900', C.gold, 6, 5, 4);
  add('85975', C.gold, 5, 5, 3);
  void head;

  m.step('Santuario: techo de paja', 'Los últimos cuatro paneles curvos del casco, dos de cada lado. Arriba, placas que atan las barras, los rollizos claros, tejas lisas en los bordes y, al medio, cuatro lingotes dorados como el lomo del portón.');
  for (const x of [0, 4]) {
    add('18910', C.wood, x, 23, 2);
    add('18910', C.wood, x, 23, 5, { face: 'N' });
  }
  for (const x of [0, 2, 4, 6]) box('plate', C.ground, x, 24, 2, 2, 4);
  for (const x of [1, 5]) {
    box('plate', C.floor, x, 25, 2, 2, 4);
    for (const dx of [0, 1]) add('35480', C.floor, x + dx, 26, 3, { rot: 1 });
  }
  for (const x of [0, 7]) {
    add('63864', C.roof, x, 25, 2, { rot: 1 });
    add('3070b', C.roof, x, 25, 5);
  }
  // al medio, lingotes dorados a lo largo, como el lomo del portón: es el único techo de paja con oro
  for (let z = 2; z <= 5; z++) add('99563', C.gold, 3, 25, z);
}
