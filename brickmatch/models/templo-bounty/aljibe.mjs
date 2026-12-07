// El aljibe techado, al fondo a la derecha del sendero: el de la Ciudadela con
// un torno de verdad. Un eje cruza de un tabique Technic al otro; de él cuelga
// la cadena con el balde y el timón del barco hace de manivela.
import { C, G } from './comun.mjs';

export const wellOrder = ['Aljibe: losa, brocal y postes', 'Aljibe: vigas y tabiques', 'Aljibe: torno con cadena y balde', 'Aljibe: techo de paja'];

// (ox, oz): esquina suroeste de un cuadrado de 8 × 8 studs, apoyado en el podio.
export function well(m, { rect }, ox = 25, oz = -11) {
  const add = (part, color, x, y, z, opts) => m.add(part, color, ox + x, G + y, oz + z, opts);
  const box = (kind, color, x, y, z, w, d) => rect(kind, color, ox + x, G + y, oz + z, w, d);

  m.step('Aljibe: losa, brocal y postes', 'El brocal son ocho esquineros en dos capas. Adentro, los platos transparentes son el agua. Los cuatro postes claros van en las esquinas de la losa, con la cara inclinada hacia afuera.');
  box('plate', C.stone, 0, 0, 1, 8, 6);
  // brocal de 4×4 con el hueco de 2×2 al medio
  [[2, 2, 0], [4, 2, 3], [4, 4, 2], [2, 4, 1]].forEach(([x, z, rot], i) => {
    add('2420', C.wood, x, 1, z, { rot, nest: 'brocal' });
    add('2420', i % 2 ? C.wood : C.dark, x, 2, z, { rot });
  });
  // el agua va en el hueco del brocal: cada plato queda en la esquina vacía de un esquinero
  ['Trans-Light Blue', 'Trans-Clear', 'Bright Green', 'Trans-Clear'].forEach((color, i) => add('6141', color, 3 + (i % 2), 1, 3 + (i >> 1), { nest: 'brocal' }));
  for (const x of [0, 7]) {
    add('4460b', C.floor, x, 1, 1, { face: 'S' });
    add('4460b', C.floor, x, 1, 5, { face: 'N' });
    add('3005', C.floor, x, 10, 2);
    add('3005', C.floor, x, 10, 5);
  }

  m.step('Aljibe: vigas y tabiques', 'Dos vigas oscuras de lado a lado y, en cada punta, una placa roja y dos ladrillos Technic marrones: son los tabiques que sostienen el techo y el torno.');
  for (const z of [2, 5]) box('plate', C.dark, 0, 13, z, 8, 1);
  const gables = [];
  for (const x of [0, 7]) {
    box('plate', C.red, x, 14, 2, 1, 4);
    gables.push(add('3701', C.wood, x, 15, 2, { rot: 1 }));
    gables.push(add('3701', C.wood, x, 18, 2, { rot: 1 }));
    for (const z of [2, 4]) add('3023', C.dark, x, 21, z, { rot: 1 });
  }
  add('64799', C.roof, 0, 22, 2);
  add('64799', C.roof, 4, 22, 2);

  m.step('Aljibe: torno con cadena y balde', 'El eje negro pasa por el agujero del medio de los dos tabiques de arriba. De él cuelga la cadena hasta el balde, que apoya en el agua. El timón se enchufa en el agujero del medio del tabique de abajo, del lado del sendero.');
  const cz = (oz + 4) * 20; // centro de los tabiques (z 2-5)
  const hole = (top) => -(G + top) * 8 + 10; // los agujeros van 10 LDU abajo del borde de arriba
  const axle = m.addRaw('3707', C.roof, [1, 0, 0, 0, 1, 0, 0, 0, 1, (ox + 4) * 20, hole(21), cz], { on: gables[1] });
  m.attach(axle, gables[3]);
  // La cadena cuelga derecha desde abajo del eje y entra en el balde.
  m.addRaw('92338', C.stone, [1, 0, 0, 0, 0, 1, 0, -1, 0, (ox + 4) * 20, hole(21) + 14, cz], { on: axle });
  add('61780', C.wood, 3, 2, 3);
  // El timón: el perno entra en el agujero del tabique y la rueda queda afuera.
  m.addRaw('4790b', C.wood, [0, 1, 0, 1, 0, 0, 0, 0, -1, ox * 20 - 20, hole(18), cz], { on: gables[0] });

  m.step('Aljibe: techo de paja', 'Cuatro paneles curvos del casco, dos de cada lado. Arriba, dos placas claras tapan los huecos y llevan los rollizos; a los costados y al medio, tejas lisas.');
  for (const x of [0, 4]) {
    add('18910', C.wood, x, 23, 2);
    add('18910', C.wood, x, 23, 5, { face: 'N' });
    add('64799', C.roof, x, 24, 2);
  }
  for (const x of [1, 5]) {
    box('plate', C.floor, x, 25, 2, 2, 4);
    for (const dx of [0, 1]) add('35480', C.floor, x + dx, 26, 3, { rot: 1 });
  }
  for (const x of [0, 7]) box('tile', C.dark, x, 25, 2, 1, 4);
  box('tile', C.roof, 3, 25, 2, 2, 4);
}
