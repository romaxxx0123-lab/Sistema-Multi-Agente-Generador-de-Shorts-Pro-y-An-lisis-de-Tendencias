// Bases de ciudad, opción moderna: la placa verde de los mechas convertida en
// una avenida de ciudad con las piezas del set 76350 Spider-Man vs. Hulk Epic
// Clash. Al fondo de la calle, un edificio de vidrio de tres pisos (vidrieras,
// puerta negra, banda de ventanas y último piso de paneles grises); a los
// costados, dos locales más bajos con vidrieras. Adelante, la calle gris oscuro
// entre los mechas, veredas y plazas gris claro, un cantero y dos faroles.
// La placa de la pileta queda como está: con este set no alcanza el piso para
// las dos (el puesto de panchos del set se arma tal cual y va ahí).
import { escritorio, gente, prune, informe, centered, TOP } from '../bases-verdes/comun.mjs';
import { SIZES } from '../../lib/helpers.mjs';
import { freeCells, cells, pave, wall } from '../bases-ciudad/kit.mjs';

export const meta = {
  order: 14,
  title: 'Bases de ciudad: avenida moderna (76350)',
  prompt: 'Pensá en grande: unas plantas o un estanque no hacen la diferencia entre un piso con algunos bloques y una ciudad',
  description: 'La placa verde de los mechas convertida en una avenida moderna solo con las piezas del set 76350 Spider-Man vs. Hulk Epic Clash: al fondo de la calle, un edificio de vidrio de tres pisos; a los costados, dos locales con vidrieras; adelante, la calle gris oscuro entre los mechas, veredas y plazas gris claro, un cantero y dos faroles. La placa de la pileta queda como está.',
  donors: ['76350-1'],
};

const G = TOP;
const LBG = 'Light Bluish Gray', DBG = 'Dark Bluish Gray', BK = 'Black', TAN = 'Tan', GLASS = 'Trans-Clear';
// Ladrillos del set: los 1x4 y 1x2 gris claro son de "piedra" (masonry).
const BRICKS = { ...SIZES.brick, '1x4': '15533', '1x2': '98283' };

const P1 = G + 1;
const PEOPLE = [
  [4, P1, 3], [8, P1, 8], [25, P1, 4], [28, P1, 7], [19, P1, 20], [6, P1, 25], [14, P1, 27],
];

export default function build(m, h) {
  const stock = escritorio(m, h, '76350-1');
  const from = m.placements.length;
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const row = (xs, z) => () => new Set(xs.map((x) => `${x},${z}`));

  // ------------------------------------------- edificio de vidrio (x 10-21)
  m.step('Edificio de vidrio: planta baja', 'Al fondo de la calle, contra la pared: columnas gris claro de ladrillos 1x1x3, dos vidrieras de dos paneles de vidrio cada una y el marco negro de la puerta en el medio.');
  for (const [x, z] of [[10, 30], [10, 31], [21, 30], [21, 31], [13, 30], [18, 30]]) for (let k = 0; k < 2; k++) m.add('14716', LBG, x, G + 9 * k, z);
  for (const x of [11, 19]) for (let k = 0; k < 2; k++) m.add('87544', GLASS, x, G + 9 * k, 30);
  m.add('60596', BK, 14, G, 30);
  m.step('Edificio de vidrio: primer piso', 'Una plate 2x12 gris claro encima y una banda de seis paneles de vidrio de punta a punta.');
  m.add('2445', LBG, 10, G + 18, 30);
  for (let x = 10; x <= 20; x += 2) m.add('87544', GLASS, x, G + 19, 30);
  m.step('Edificio de vidrio: último piso', 'Otra plate 2x12, dos paneles grises 1x6x5 y una cornisa de baldosas.');
  m.add('2445', LBG, 10, G + 28, 30);
  for (const x of [10, 16]) m.add('59349', LBG, x, G + 29, 30);
  for (const x of [10, 16]) m.add('6636', LBG, x, G + 44, 30);

  // ------------------------------------------- local de la derecha (x 26-31)
  m.step('Local de la derecha: planta baja', 'A la derecha, un local de 6 de ancho: tres paneles de vidrio al frente y una pared gris clara atrás.');
  for (let x = 26; x <= 30; x += 2) m.add('87544', GLASS, x, G, 30);
  wall(stock, [LBG], row(range(26, 31), 31), G, 3, { ids: BRICKS, label: 'local derecho atrás' });
  pave(stock, cells([26, 31, 30, 31]), [LBG], G + 9, { tiles: false });
  m.step('Local de la derecha: primer piso', 'Una ventana de vidrio entre dos columnas de ladrillo de piedra, pared atrás y techo plano.');
  m.add('87544', GLASS, 28, G + 10, 30);
  wall(stock, [LBG], row([26, 27, 30, 31], 30), G + 10, 3, { ids: BRICKS, label: 'local derecho frente' });
  wall(stock, [LBG], row(range(26, 31), 31), G + 10, 3, { ids: BRICKS, label: 'local derecho atrás 2' });
  pave(stock, cells([26, 31, 30, 31]), [LBG, DBG], G + 19, { tiles: false });

  // ------------------------------------------- local de la izquierda (x 0-9)
  m.step('Local de la izquierda', 'A la izquierda, detrás del mecha: un local de 10 de ancho con dos vidrieras entre columnas de ladrillos 1x1x3, pared atrás y techo plano.');
  for (const x of [0, 1, 4, 5, 8, 9]) m.add('14716', LBG, x, G, 30);
  for (const x of [2, 6]) m.add('87544', GLASS, x, G, 30);
  wall(stock, [LBG], row(range(0, 9), 31), G, 3, { ids: BRICKS, label: 'local izquierdo atrás' });
  pave(stock, cells([0, 9, 30, 31]), [LBG, DBG], G + 9, { tiles: false });

  // ------------------------------------------------------------ pavimento
  // Calle gris oscuro (como asfalto), veredas y plazas gris claro, y lo que
  // falte en beige. Debajo de los mechas no alcanza el piso: queda verde, y
  // casi no se ve.
  m.step('Cantero', 'El arbusto verde que ya está en la placa queda adentro de un cantero: un cordón de plates gris claro alrededor.');
  pave(stock, cells([13, 13, 10, 15], [17, 17, 10, 15], [14, 16, 10, 10], [14, 16, 15, 15]), [LBG], G, { tiles: false });
  m.step('Calle', 'Entre los mechas, desde el frente hasta el edificio: una calle de plates grandes gris oscuro.');
  const calle = freeCells(m, 12, 21, 1, 29);
  pave(stock, calle, [DBG], G, { tiles: false });
  pave(stock, calle, [DBG]);
  m.step('Veredas y plazas', 'Frente a los locales y a los costados de la calle, plates gris claro; lo que falta, en beige.');
  const bajoMechas = new Set([...freeCells(m, 0, 11, 12, 22), ...freeCells(m, 22, 31, 10, 21)]);
  const plaza = freeCells(m, 0, 31, 0, 31);
  for (const c of bajoMechas) plaza.delete(c);
  pave(stock, plaza, [LBG], G, { tiles: false });
  pave(stock, plaza, [DBG, TAN], G, { tiles: false });
  for (const [size, id] of [['1x2', '15573']]) stock.pack('plate', [TAN], plaza, G, { sizes: [size], ids: { [size]: id } });
  pave(stock, plaza, [TAN, LBG, DBG]);
  console.log(`Sin pavimentar: plaza ${plaza.size} studs (${[...plaza].join(' ')}), debajo de los mechas ${bajoMechas.size}`);

  m.step('Faroles', 'Dos faroles modernos encima del piso, a los lados de la calle: poste gris claro, pantalla negra y luz celeste.');
  for (const [x, z] of [[11, 2], [22, 2]]) {
    m.add('2453b', LBG, x, G + 1, z);
    m.add('85861', BK, x, G + 16, z);
    centered(m, '4740', BK, x, G + 17, z);
    centered(m, '6141', 'Trans-Light Blue', x, G + 18, z);
  }

  gente(m, PEOPLE);
  prune(m, from, stock);
  informe(stock, 'Avenida moderna (76350)');
}
