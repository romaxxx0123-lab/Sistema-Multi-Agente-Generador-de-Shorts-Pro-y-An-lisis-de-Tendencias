// El salón principal, al fondo a la izquierda: la casa de té de la Ciudadela
// achicada a 16 de ancho y subida a un zócalo de piedra oscura, como los
// templos de verdad. El techo son ocho paneles curvos del casco del barco.
import { C, G } from './comun.mjs';
import { cellsOf } from '../../lib/stock.mjs';

export const hallOrder = [
  'Salón: zócalo de piedra', 'Salón: piso de madera', 'Salón: pared del fondo', 'Salón: paredes de los costados',
  'Salón: frente con mostradores de cajones', 'Salón: tatamis, mesa y almohadones', 'Salón: solera', 'Salón: cabriadas del techo',
  'Salón: techo de paja', 'Salón: cumbrera',
];

// Medidas en el sistema de la casa de té (x 2-17, z 0-7, piso en y 1): el
// salón va con su esquina en x 1, z -11 y cuatro plates más arriba (podio y zócalo).
const OX = -1, OZ = -11, DY = 4;

export function hall(m, { rect }, stock) {
  const add = (part, color, x, y, z, opts) => m.add(part, color, OX + x, y + DY, OZ + z, opts);
  const box = (kind, color, x, y, z, w, d) => rect(kind, color, OX + x, y + DY, OZ + z, w, d);
  const fill = (kind, colors, x, z, w, d, y, opts = {}) => {
    const cells = cellsOf(OX + x, OZ + z, w, d);
    stock.pack(kind, colors, cells, y + DY, opts);
    if (cells.size) throw new Error(`Salón: faltan piezas (${kind}) para ${[...cells].join(' ')} en y ${y + DY}`);
  };

  m.step('Salón: zócalo de piedra', 'Una vuelta de ladrillos oscuros, de un ladrillo de alto: el salón queda levantado sobre el patio. El ladrillo Technic largo va atrás.');
  for (const x of [2, 10]) add('3008', C.roof, x, -2, 0);
  add('32018', C.stone, 2, -2, 7);
  add('3004', C.roof, 16, -2, 7);
  for (const z of [1, 4]) add('3622', C.roof, 2, -2, z, { rot: 1 });
  for (const z of [1, 3, 5]) add('3004', C.roof, 17, -2, z, { rot: 1 });

  m.step('Salón: piso de madera', 'Placas marrones encima del zócalo: cada una apoya en el borde de piedra.');
  const later = [['3020', C.wood, 3], ['3710', C.wood, 2]]; // la mesa, la cumbrera y la faja del fondo
  for (const [p, c, n] of later) stock.hold(p, c, n);
  fill('plate', [C.wood, C.dark], 2, 0, 16, 8, 1);
  for (const [p, c, n] of later) stock.release(p, c, n);

  m.step('Salón: pared del fondo', 'Troncos claros, dos ventanas anchas y, arriba, una faja de placas oscuras con las juntas corridas.');
  for (let i = 0; i < 8; i++) add('30136', C.log, 2 + 2 * i, 2, 7);
  for (const y of [5, 8, 11]) {
    for (const x of [3, 9, 15]) add('30136', C.log, x, y, 7);
    for (const x of [2, 17]) add('3005', C.wood, x, y, 7);
  }
  for (const x of [5, 11]) add('60594', C.dark, x, 5, 7);
  for (const x of [2, 10]) add('3460', C.dark, x, 14, 7);
  add('3710', C.wood, 2, 15, 7);
  add('3460', C.dark, 6, 15, 7);
  add('3710', C.wood, 14, 15, 7);
  for (const x of [2, 10]) add('3460', C.dark, x, 16, 7);
  add('3009', C.wood, 2, 17, 7);
  add('3009', C.wood, 8, 17, 7);
  add('3010', C.wood, 14, 17, 7);

  m.step('Salón: paredes de los costados', 'Adelante, los dos postes negros altos de la galería. Cada costado es de troncos, con una ventana angosta y su hoja marrón adentro.');
  for (const [x, face] of [[2, 'W'], [17, 'E']]) {
    add('2454b', C.roof, x, 2, 1, { rot: 1 });
    for (const z of [1, 2]) add('3005', C.roof, x, 17, z);
    for (const z of [3, 5]) add('30136', C.log, x, 2, z, { rot: 1 });
    const win = add('60593', C.dark, x, 5, 3, { face });
    m.addRaw('60602', C.dark, win.matrix, { on: win });
    for (const y of [5, 8, 11]) add('30136', C.log, x, y, 5, { rot: 1 });
    for (const y of [14, 17]) for (const z of [3, 5]) add('30136', C.log, x, y, z, { rot: 1 });
  }

  m.step('Salón: frente con mostradores de cajones', 'La puerta oscura va al medio. A cada lado, un mostrador: cada escuadra marrón cuelga su cara de cuatro studs hacia la galería y ahí van dos cajones (las tejuelas claras con manija).');
  add('60596', C.dark, 8, 2, 2);
  add('78329', C.roof, 3, 2, 2);
  add('78329', C.roof, 12, 2, 2);
  for (const y of [3, 4]) add('78329', C.floor, 3, y, 2);
  for (const y of [5, 6]) { box('plate', C.floor, 3, y, 2, 4, 1); add('3024', C.floor, 7, y, 2); }
  for (const y of [3, 4, 5, 6]) { add('3024', C.floor, 12, y, 2); box('plate', C.floor, 13, y, 2, 4, 1); }
  add('3024', C.dark, 7, 7, 2);
  add('3024', C.dark, 12, 7, 2);
  for (const x of [3, 5, 13, 15]) {
    const b = add('44728', C.wood, x, 3, 2);
    m.onStud(b, 3, '2432', C.floor, { twist: 0 });
    m.onStud(b, 4, '2432', C.floor, { twist: 0 });
  }
  box('tile', C.dark, 3, 8, 2, 4, 1);
  box('tile', C.dark, 13, 8, 2, 4, 1);
  add('3070b', C.roof, 7, 8, 2);
  add('3070b', C.roof, 12, 8, 2);

  m.step('Salón: tatamis, mesa y almohadones', 'Las dos placas rojas lisas son los tatamis. La mesa va en el medio, sobre los studs donde se juntan.');
  add('6180', C.wall, 4, 2, 3);
  add('6180', C.wall, 10, 2, 3);
  add('4032a', C.stone, 9, 3, 4);
  box('plate', C.wood, 8, 4, 4, 4, 2);
  m.addRaw('23986', 'White', [1, 0, 0, 0, 1, 0, 0, 0, 1, (OX + 9.5) * 20, -((5 + DY) * 8 + 24), (OZ + 4.5) * 20]);
  add('38799', 'White', 11, 5, 5);
  add('95228', 'Trans-Clear', 8, 3, 6);
  for (const x of [5, 13]) add('35480', C.floor, x, 3, 6);
  for (const x of [4, 15]) add('35480', C.floor, x, 3, 4, { rot: 1 });

  m.step('Salón: solera', 'Dos capas de placas oscuras de 1×8 con las juntas corridas atan las paredes, el marco de la puerta y los postes; la de arriba sobresale a los costados. Sobre cada costado, dos placas rojas.');
  for (const z of [2, 7]) {
    for (const x of [2, 10]) add('3460', C.dark, x, 20, z);
    for (const x of [1, 9]) add('3460', C.dark, x, 21, z);
    add('3023', C.dark, 17, 21, z);
  }
  for (const y of [20, 21]) for (const x of [2, 17]) add('3710', C.red, x, y, 3, { rot: 1 });

  m.step('Salón: cabriadas del techo', 'Un tabique en cada punta y una cabriada al medio sostienen la base del techo. En cada punta, el ladrillo negro con stud al costado lleva la flor dorada.');
  const crests = [];
  for (const [x, face] of [[2, 'W'], [17, 'E']]) {
    for (const z of [3, 5]) add('3004', C.wall, x, 22, z, { rot: 1 });
    add('3005', C.roof, x, 25, 3);
    crests.push(add('86876', C.roof, x, 25, 4, { face }));
    add('3005', C.roof, x, 25, 6);
    for (const z of [3, 5]) add('3023', C.roof, x, 28, z, { rot: 1 });
  }
  // La cabriada del medio queda un plate más baja que los tabiques: por arriba pasa la curva del techo.
  for (const z of [2, 7]) {
    add('3005', C.roof, 10, 22, z);
    add('3024', C.dark, 10, 25, z);
    add('3024', C.dark, 10, 26, z);
  }
  add('3666', C.roof, 10, 27, 2, { rot: 1 });
  for (const z of [3, 5]) add('3023', C.roof, 10, 28, z, { rot: 1 });
  for (const b of crests) m.onStud(b, 2, '24866', C.gold);
  box('plate', C.ground, 2, 29, 3, 12, 4);
  for (const x of [14, 16]) box('plate', C.ground, x, 29, 3, 2, 4);

  m.step('Salón: techo de paja', 'Ocho paneles curvos del casco del barco: cada uno encastra por los dos studs del medio de su barra y cuelga hacia afuera. Cuatro miran al patio y cuatro al fondo.');
  for (let i = 0; i < 4; i++) {
    add('18910', C.wood, 2 + 4 * i, 30, 3);
    add('18910', C.wood, 2 + 4 * i, 30, 6, { face: 'N' });
  }

  m.step('Salón: cumbrera', 'Placas anchas atan las barras de los paneles. Arriba, tejuelas negras a los costados y, al medio, rollizos claros con flores doradas entre uno y otro.');
  for (const x of [2, 12]) box('plate', C.roof, x, 31, 3, 6, 4);
  for (const x of [8, 10]) box('plate', C.wood, x, 31, 3, 2, 4);
  for (const x of [2, 10]) add('4162', C.roof, x, 32, 3);
  for (const x of [2, 6, 10, 14]) add('2431', C.roof, x, 32, 6);
  for (let cx = 2; cx < 18; cx++) {
    if (cx % 4 === 2) {
      add('35480', C.floor, cx, 32, 4, { rot: 1 });
      add('35480', C.floor, cx, 33, 4, { rot: 1 });
    } else {
      const j = add('15573', C.roof, cx, 32, 4, { rot: 1 });
      if (cx % 4 === 0) m.onStud(j, 0, '24866', C.gold);
    }
  }
}
