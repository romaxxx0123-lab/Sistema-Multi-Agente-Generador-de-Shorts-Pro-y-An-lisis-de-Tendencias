// El portón del templo: cuatro postes de troncos, las dos puertas de
// empalizada del Bounty abiertas hacia el patio, una viga con ménsulas y un
// techo de templo hecho con las veinte tejas curvas (los parabrisas negros del
// barco), con cumbrera de lingotes dorados.
import { compose } from '../../lib/ldraw.mjs';
import { rotY } from '../../lib/builder.mjs';
import { C, G, FZ } from './comun.mjs';

export const gateOrder = [
  'Portón: primeras hiladas de los postes', 'Portón: bisagras de abajo', 'Portón: postes hasta las bisagras de arriba',
  'Portón: postes hasta la viga', 'Portón: puertas de empalizada', 'Portón: vanos de los costados',
  'Portón: viga y ménsulas', 'Portón: brazos y aleros', 'Portón: lomo del techo', 'Portón: tejas', 'Portón: cumbrera dorada',
];

const OUT = [10, 32]; // postes de afuera, de 2×2: x 10-11 y 32-33 (llevan los brazos del techo)
const IN = [16, 27]; // postes de las puertas, de 1×2: x 16 y 27 (el vano del medio va de x 17 a 26)
const XA = 10, LEN = 24; // la viga y los aleros van de x 10 a 33

export function gate(m, { rect }) {
  // Poste de afuera: dos troncos por hilada, cruzados respecto de la de abajo.
  const logs = (x, y, color, alongX) => {
    if (alongX) for (const dz of [0, 1]) m.add('30136', color, x, y, FZ + dz);
    else for (const dx of [0, 1]) m.add('30136', color, x + dx, y, FZ, { rot: 1 });
  };
  // Poste de la puerta: un tronco por hilada, de adelante hacia atrás.
  const post = (x, y, color) => m.add('30136', color, x, y, FZ, { rot: 1 });
  // Hilada con el clip de la bisagra: el clip va atrás y mira al vano del medio.
  const hinge = (x, y, color) => {
    const clip = m.add('60897', color, x, y, FZ + 1, { face: x === IN[0] ? 'E' : 'W' });
    m.add('3024', C.roof, x, y, FZ);
    return clip;
  };

  m.step('Portón: primeras hiladas de los postes', 'Los postes de afuera son de 2×2: dos troncos por hilada, cruzados respecto de la hilada de abajo. Los de las puertas son de un tronco por hilada. Las placas grises son los zunchos de hierro.');
  for (const x of OUT) {
    logs(x, G, C.roof, true);
    logs(x, G + 3, C.dark, false);
    logs(x, G + 6, C.dark, true);
    rect('plate', C.stone, x, G + 9, FZ, 2, 2);
  }
  for (const x of IN) {
    post(x, G, C.roof);
    post(x, G + 3, C.dark);
    post(x, G + 6, C.dark);
    rect('plate', C.roof, x, G + 9, FZ, 1, 2);
  }

  m.step('Portón: bisagras de abajo', 'En los postes de las puertas, el clip va atrás, mirando al vano del medio.');
  const low = {};
  for (const x of OUT) rect('plate', C.stone, x, 12, FZ, 2, 2);
  for (const x of IN) low[x] = hinge(x, 12, C.wood);

  m.step('Portón: postes hasta las bisagras de arriba', 'Otra hilada de troncos, dos zunchos y los clips de arriba.');
  const high = {};
  for (const x of OUT) {
    logs(x, 13, C.dark, false);
    for (const y of [16, 17, 18]) rect('plate', C.stone, x, y, FZ, 2, 2);
  }
  for (const x of IN) {
    post(x, 13, C.dark);
    for (const y of [16, 17]) rect('plate', C.roof, x, y, FZ, 1, 2);
    high[x] = hinge(x, 18, C.roof);
  }

  m.step('Portón: postes hasta la viga', 'Tres hiladas más de troncos. Los postes de afuera terminan en una placa de 2×4 que asoma adelante y atrás.');
  for (const x of OUT) {
    logs(x, 19, C.dark, true);
    logs(x, 22, C.dark, false);
    logs(x, 25, C.wood, true);
    rect('plate', C.wood, x, 28, FZ - 1, 2, 4);
  }
  for (const x of IN) {
    post(x, 19, C.dark);
    post(x, 22, C.dark);
    post(x, 25, C.wood);
    rect('plate', C.roof, x, 28, FZ, 1, 2);
  }

  m.step('Portón: puertas de empalizada', 'Las dos puertas del Bounty cuelgan de los clips por sus dos pernos y quedan abiertas hacia el patio.');
  // La puerta tiene la bisagra en su origen y se extiende hacia -x local; acá
  // ese lado apunta al patio (+z). Cuelga 5 LDU arriba del piso.
  for (const x of IN) {
    const hx = (x === IN[0] ? x + 1.5 : x - 0.5) * 20;
    const door = m.addRaw('87601', 'Dark Tan', [0, 0, 1, 0, 1, 0, -1, 0, 0, hx, -124, (FZ + 1.5) * 20], { on: low[x] });
    m.attach(door, high[x]);
  }

  m.step('Portón: vanos de los costados', 'Entre cada poste de afuera y el de la puerta va un muro de cuatro studs, al ras del frente: una celosía dorada abajo, una ventana en el medio y una celosía negra arriba.');
  for (const x0 of [OUT[0] + 2, IN[1] + 1]) {
    rect('brick', C.roof, x0, G, FZ, 4, 1);
    m.add('32932', C.gold, x0, 5, FZ);
    rect('plate', C.roof, x0, 11, FZ, 4, 1);
    const f = m.add('60592', C.dark, x0 + 1, 12, FZ, { face: 'S' });
    m.addRaw('38320', C.gold, f.matrix, { on: f });
    for (const x of [x0, x0 + 3]) for (const y of [12, 15]) m.add('3005', C.dark, x, y, FZ);
    rect('plate', C.dark, x0, 18, FZ, 4, 1);
    m.add('32932', C.roof, x0, 19, FZ);
    for (const dx of [0, 2]) rect('plate', C.dark, x0 + dx, 25, FZ, 2, 1);
    rect('brick', C.roof, x0, 26, FZ, 4, 1);
  }

  m.step('Portón: viga y ménsulas', 'La viga son tres capas de placas con las juntas corridas. Las dos ménsulas negras van paradas en la placa que asoma de cada poste de afuera.');
  for (const x of [10, 18, 26]) rect('plate', C.wood, x, 29, FZ, 8, 2);
  rect('plate', C.wood, 10, 30, FZ, 10, 2);
  m.add('91988', C.wood, 20, 30, FZ);
  rect('plate', C.wood, 10, 31, FZ, 4, 2);
  rect('plate', C.wood, 14, 31, FZ, 8, 2);
  rect('plate', C.wood, 22, 31, FZ, 8, 2);
  rect('plate', C.wood, 30, 31, FZ, 4, 2);
  for (const x of OUT) m.add('76959', C.roof, x, 29, FZ - 2, { face: 'S' });

  m.step('Portón: brazos y aleros', 'Cada brazo son dos placas de 2×16 apiladas, apoyadas en la viga y en la ménsula. En las puntas van los aleros: dos capas de placas angostas con las juntas corridas.');
  for (const x of OUT) for (const y of [32, 33]) rect('plate', C.wood, x, y, FZ - 7, 2, 16);
  for (const z of [FZ - 7, FZ + 8]) {
    rect('plate', C.roof, XA, 34, z, 12, 1);
    rect('plate', C.roof, XA + 12, 34, z, 12, 1);
    for (const x of [XA, XA + 8, XA + 16]) rect('plate', z < FZ ? C.roof : C.dark, x, 35, z, 8, 1);
    m.add('99563', C.gold, XA, 36, z);
    m.add('99563', C.gold, XA + LEN - 2, 36, z);
  }

  m.step('Portón: lomo del techo', 'Es la pared que queda escondida bajo las tejas: contra ella descansan las puntas.');
  // la primera hilada del lomo son ladrillos Technic (no se ven: quedan bajo las tejas)
  m.add('32018', C.stone, XA + 2, 32, FZ);
  m.add('3894', C.pale, XA + 16, 32, FZ);
  m.add('3894', C.pale, XA + 2, 32, FZ + 1);
  m.add('32018', C.stone, XA + 8, 32, FZ + 1);
  rect('brick', C.roof, XA + 2, 35, FZ, 12, 1);
  rect('brick', C.roof, XA + 14, 35, FZ, 8, 1);
  rect('brick', C.roof, XA + 2, 35, FZ + 1, 8, 1);
  rect('brick', C.roof, XA + 10, 35, FZ + 1, 12, 1);
  rect('brick', C.roof, XA + 2, 38, FZ, 10, 2);
  rect('brick', C.roof, XA + 12, 38, FZ, 6, 2);
  rect('brick', C.roof, XA + 18, 38, FZ, 4, 2);
  rect('plate', C.roof, XA + 2, 41, FZ, 12, 2);
  rect('plate', C.roof, XA + 14, 41, FZ, 8, 2);
  for (const x of [XA + 2, XA + 8, XA + 14]) rect('plate', C.roof, x, 42, FZ, 6, 2);
  rect('plate', C.stone, XA + 20, 42, FZ, 2, 2);
  // los postes de afuera siguen por arriba de los brazos y cierran las puntas del techo
  for (const x of OUT) {
    rect('brick', C.wood, x, 34, FZ, 2, 2);
    for (const dx of [0, 1]) for (const dz of [0, 1]) m.add('3005', C.dark, x + dx, 37, FZ + dz);
    rect('plate', C.dark, x, 40, FZ, 2, 2);
    rect('plate', C.dark, x, 41, FZ, 2, 2);
    for (const dz of [0, 1]) rect('plate', C.dark, x, 42, FZ + dz, 2, 1);
  }

  m.step('Portón: tejas', 'Cada teja va dada vuelta, con la canaleta para arriba: su barra se abrocha al alero y la punta descansa contra el lomo. Diez miran al frente y diez al patio. Un lingote negro tapa cada abrochadura.');
  const FLIP = (tx) => [-1, 0, 0, 0, -1, 0, 0, 0, 1, tx, 2, -20];
  const END = (tz) => [0, 0, -1, 0, -1, 0, -1, 0, 0, 30, 2, tz];
  const tile = (i, face, kind, color) => {
    const x = XA + 2 + 2 * i, z = face === 'N' ? FZ - 7 : FZ + 8, side = face === 'S' ? 10 : -10;
    if (kind === 'double') {
      const a = m.add('60470b', color, x, 36, z, { face });
      m.addRaw('92474', C.roof, compose(a.matrix, FLIP(0)), { on: a });
      m.add('99563', C.roof, x, 37, z);
      return;
    }
    // Dos clips sueltos lado a lado hacen lo mismo que la placa de doble clip.
    const part = kind === 'pair' ? '61252' : '63868';
    const a = m.add(part, color, x, 36, z, { face });
    const b = m.add(part, color, x + 1, 36, z, { face });
    const w = m.addRaw('92474', C.roof, compose(a.matrix, kind === 'pair' ? FLIP(side) : END(side)), { on: a });
    m.attach(w, b);
    if (kind === 'pair') m.add('99563', C.roof, x, 37, z);
    else for (const dx of [0, 1]) m.add('99563', C.roof, x + dx, 37, z, { rot: 1 });
  };
  for (let i = 0; i < 10; i++) {
    tile(i, 'N', i === 0 || i === 9 ? 'pair' : 'double', 'Black');
    if (i < 2 || i > 7) tile(i, 'S', 'end', 'Black');
    else if (i === 4) tile(i, 'S', 'pair', C.dark);
    else tile(i, 'S', 'double', C.stone);
  }

  m.step('Portón: cumbrera dorada', 'Dos tiras de placas negras tapan las puntas de las tejas. Arriba, la fila de lingotes dorados y un rulo dorado en cada punta.');
  m.add('91988', C.roof, XA, 43, FZ - 1);
  rect('plate', C.roof, XA + 14, 43, FZ - 1, 6, 2);
  rect('plate', C.roof, XA + 20, 43, FZ - 1, 4, 2);
  rect('plate', C.roof, XA, 43, FZ + 1, 6, 2);
  rect('plate', C.wood, XA + 6, 43, FZ + 1, 4, 2);
  m.add('91988', C.roof, XA + 10, 43, FZ + 1);
  for (let i = 0; i < 4; i++) {
    rect('tile', C.roof, XA + 6 * i, 44, FZ - 1, 6, 1);
    rect('tile', C.roof, XA + 6 * i, 44, FZ + 2, 6, 1);
  }
  for (let i = 0; i < 10; i++) for (const dz of [0, 1]) m.add('99563', C.gold, XA + 2 + 2 * i, 44, FZ + dz);
  for (const [x, k] of [[XA, 1], [XA + LEN - 2, 3]]) {
    m.add('18674', C.roof, x, 44, FZ);
    const base = m.add('3062b', C.roof, x + 0.5, 45, FZ + 0.5);
    m.addRaw('28870', C.gold, [...rotY(k).slice(0, 9), (x + 1) * 20, -(48 * 8 + 4), (FZ + 1) * 20], { on: base });
  }
}
