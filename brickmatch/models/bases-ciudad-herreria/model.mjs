// Bases de ciudad, opción Ninjago: las dos placas verdes convertidas en un
// barrio viejo de NINJAGO con las piezas del set 71858 Four Weapons Blacksmith.
//   Placa A (mechas): contra la pared, una fila de casas: a la izquierda una
//   tienda de madera con techo negro empinado, en el medio la fragua (el gran
//   arco del set como frente, el fuego adentro, alero de tejas negras y piso
//   alto blanco) y a la derecha un depósito blanco (kura). Adelante, todo
//   pavimentado: una calle negra entre los mechas, plazas gris oscuro, la
//   vereda gris clara frente a las casas, un cantero alrededor del arbusto,
//   un arce rojo y dos faroles.
//   Placa C2 (pileta): un pabellón de té abierto hacia la plaza con el otro
//   arco, techo negro a cuatro aguas y piso de madera; adelante, dos puestos
//   de comida con toldo de tejas, una plaza negra y dos farolitos rojos.
// Lo que ya está en el escritorio (mechas, pileta, plaza beige, mesas, banco,
// piedras) no se toca: se pavimenta alrededor.
import { escritorio, gente, prune, informe, rand, TOP } from '../bases-verdes/comun.mjs';
import { topStud } from '../bases-verdes/ramas.mjs';
import { freeCells, cells, pave, wall, ventana } from '../bases-ciudad/kit.mjs';

export const meta = {
  order: 13,
  title: 'Bases de ciudad: barrio viejo Ninjago (71858)',
  prompt: 'Pensá en grande: unas plantas o un estanque no hacen la diferencia entre un piso con algunos bloques y una ciudad',
  description: 'Las dos placas verdes convertidas en un barrio viejo de NINJAGO solo con las piezas del set 71858 Four Weapons Blacksmith: detrás de los mechas, una fila de casas (tienda de madera, fragua con el gran arco del set y piso alto blanco, depósito blanco); junto a la pileta, un pabellón de té con techo negro y dos puestos de comida con toldo de tejas; faroles, un arce rojo y el piso pavimentado: calle negra entre los mechas, plazas gris oscuro y negra, vereda gris clara y pisos de madera.',
  donors: ['71858-1'],
};

const G = TOP;
const RB = 'Reddish Brown', DB = 'Dark Brown', W = 'White', BK = 'Black', DBG = 'Dark Bluish Gray', LBG = 'Light Bluish Gray', GOLD = 'Pearl Gold';
const WALL = ['2x8', '2x4', '2x2', '1x8', '1x6', '1x4', '1x3', '1x2', '1x1'];

// Minifiguras de prueba paradas sobre el pavimento (una plate arriba de la placa).
const P1 = G + 1;
const PEOPLE = [
  [6, P1, 3], [9, P1, 8], [25, P1, 4], [27, P1, 7], [16, P1, 20], [7, P1, 25], [12, P1, 27],
  [66, P1, 1], [80, P1, 3], [84, P1, 9], [72, P1, 9], [76, P1, 6], [90, P1, 9],
];

export default function build(m, h) {
  const stock = escritorio(m, h, '71858-1');
  const from = m.placements.length;
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  // Celdas de una hilada: xs en la fila z.
  const row = (xs, z) => (k) => new Set(xs(k).map((x) => `${x},${z}`));

  // ================================================================ placa A
  // --------------------------------------------- tienda de madera (x 0-9)
  m.step('Tienda: planta baja', 'Contra la pared, a la izquierda: un zócalo de madera 1x10 al frente y atrás, y arriba tres hiladas de madera con dos ventanas en las puntas.');
  wall(stock, [RB], row(() => range(0, 9), 30), G, 1, { label: 'tienda zócalo' });
  wall(stock, [RB], row(() => range(0, 9), 31), G, 1, { label: 'tienda zócalo atrás' });
  for (const x of [0, 8]) m.add('60593', RB, x, G + 3, 30, { face: 'S' });
  wall(stock, [RB], row(() => range(2, 7), 30), G + 3, 3, { label: 'tienda frente' });
  m.step('Tienda: techo', 'Cinco tejas negras empinadas (65°) de 2x2 a lo largo del frente.');
  for (let x = 0; x <= 8; x += 2) m.add('3678b', BK, x, G + 12, 30);

  // ------------------------------------------------- fragua (x 10-21, z 30-31)
  m.step('Fragua: postes', 'Dos postes de madera 1x1x5 en las puntas del frente.');
  for (const x of [10, 21]) m.add('2453b', RB, x, G, 30);
  m.step('Fragua: el arco', 'El gran arco 1x12x3 del set sobre los dos postes del frente: es la entrada abierta de la fragua.');
  m.add('18838', RB, 10, G + 15, 30);
  m.step('Fragua: el fuego', 'Al fondo, un hogar de ladrillos oscuros de dos hiladas con la rejilla negra arriba y las brasas naranjas transparentes.');
  wall(stock, [DBG, BK, LBG], row(() => range(11, 20), 31), G, 2, { label: 'hogar' });
  for (const x of [13, 17]) m.add('2412b', BK, x, G + 6, 31);
  m.add('6141', 'Trans-Orange', 15, G + 6, 31);
  m.add('22388', 'Trans-Orange', 16, G + 6, 31);
  m.step('Fragua: piso alto', 'Cuatro plates 3x3 gris oscuro sobre el arco (sobresalen un stud adelante y otro atrás), el alero de tejas negras y la pared blanca del piso alto con dos ventanas de madera.');
  pave(stock, cells([10, 21, 29, 31]), [DBG, LBG, BK], G + 24, { tiles: false, sizes: { plate: ['3x3', '2x3', '1x3'] } });
  for (let x = 10; x <= 20; x += 2) m.add('85984', BK, x, G + 25, 29, { face: 'S' });
  for (const x of [12, 18]) m.add('60593', RB, x, G + 28, 30, { face: 'S' });
  wall(stock, [W], row((k) => (k === 0 ? range(10, 21) : [10, 11, 14, 15, 16, 17, 20, 21]), 30), G + 25, 4, { label: 'fragua piso alto' });
  wall(stock, [W], row(() => [10, 21], 31), G + 25, 4, { label: 'fragua costados' });
  m.step('Fragua: techo', 'Tejas negras a 33° de 4 de ancho, con dos remates dorados en las puntas.');
  const roof = [10, 14, 18].map((x) => m.add('3297', BK, x, G + 37, 29, { face: 'S' }));
  for (const [r, end] of [[roof[0], 0], [roof[2], 1]]) {
    const studs = m.studsOf(r).map((s, i) => [s, i]).filter(([s]) => s.axis[1] < -0.99).sort((a, b) => a[0].base[0] - b[0].base[0]);
    m.onStud(r, studs[end ? studs.length - 1 : 0][1], '59900', GOLD);
  }

  // ------------------------------------------------- depósito blanco (x 24-31)
  m.step('Depósito: zócalo', 'Un depósito japonés (kura) de 8x2 contra la pared: primero una hilada gris claro.');
  wall(stock, [LBG, DBG], () => cells([24, 31, 30, 31]), G, 1, { sizes: WALL, label: 'kura zócalo' });
  m.step('Depósito: paredes', 'Seis hiladas blancas, con una ventanita de papel al frente.');
  ventana(m, '60592', RB, '60601', 'Tan', 27, G + 9, 30, 'S');
  wall(stock, [W], (k) => (k === 2 || k === 3 ? cells([24, 26, 30, 30], [29, 31, 30, 30], [24, 31, 31, 31]) : cells([24, 31, 30, 31])), G + 3, 6, { sizes: WALL, label: 'kura paredes' });
  m.step('Depósito: techo', 'Tejas negras a 45° a lo largo de todo el frente.');
  for (let x = 24; x <= 31; x++) m.add('3040b', BK, x, G + 21, 30, { face: 'S' });

  // ----------------------------------------------------- arce rojo (izquierda)
  m.step('Arce rojo', 'Frente a la tienda: tronco de ladrillos redondos y ladrillos con studs a los costados, marrones; seis hojas 4x3 rojas apiladas con separadores.');
  let trunk = m.add('3062b', RB, 2, G, 26);
  trunk = m.add('3062b', RB, 2, G + 3, 26);
  trunk = m.add('4733', RB, 2, G + 6, 26);
  trunk = m.add('4733', RB, 2, G + 9, 26);
  const r = rand(3);
  const spacers = [['85861', RB], ['85861', RB], ['85861', RB], ['6141', 'Tan'], ['6141', 'Tan']];
  let base = trunk, si = topStud(m, trunk);
  for (let i = 0; i < 6; i++) {
    const leaf = m.onStud(base, si, '2423', 'Red', { center: true, twist: Math.floor(r() * 4) });
    if (i === 5) break;
    const [sp, sc] = spacers[i];
    base = m.onStud(leaf, topStud(m, leaf), sp, sc, { center: true });
    si = topStud(m, base);
  }

  // ------------------------------------------------------- faroles (entrada)
  // Poste de madera 1x1x5, plate dorada, luz (ladrillo redondo transparente o
  // farolito rojo de papel) y sombrero dorado.
  // Van encima del pavimento (sobre una plate), así no dejan huecos en el piso.
  const farol = (x, z, light = 'Trans-Clear') => {
    const y = G + 1;
    m.add('2453b', RB, x, y, z);
    m.add('85861', GOLD, x, y + 15, z);
    m.add('3062b', light, x, y + 16, z);
    m.add('85861', GOLD, x, y + 19, z);
    m.add('59900', GOLD, x, y + 20, z);
  };

  // ================================================================ placa C2
  // Pabellón de té abierto hacia la plaza: arco al oeste (x 90).
  m.step('Pabellón de té: postes y arco', 'Cuatro postes de madera en las esquinas (los de atrás, alargados con ladrillos 1x1) y el otro arco grande mirando a la plaza.');
  for (const z of [19, 30]) m.add('2453b', RB, 90, G, z);
  for (const z of [19, 30]) { m.add('2453b', RB, 95, G, z); for (let k = 0; k < 3; k++) m.add('3005', RB, 95, G + 15 + 3 * k, z); }
  m.add('18838', RB, 90, G + 15, 19, { rot: 1 });
  m.step('Pabellón de té: soleras', 'Plates largas sobre el arco y sobre los postes de atrás, donde apoya el techo.');
  pave(stock, cells([90, 90, 19, 30]), [DBG, BK, RB], G + 24, { tiles: false });
  pave(stock, cells([95, 95, 19, 30]), [RB, DB, DBG, BK], G + 24, { tiles: false });
  m.step('Pabellón de té: techo', 'Techo a cuatro aguas de tejas negras: cuatro esquinas 3x3 y los tramos rectos de los costados.');
  h.roofRing(BK, 90, G + 25, 19, 6, 12);
  m.step('Pabellón de té: piso y mesa', 'Piso de baldosas de madera adentro del pabellón y una mesa baja de té.');
  m.add('3002', 'Tan', 92, G, 22, { rot: 1 });
  m.add('26603', 'Tan', 92, G + 3, 22, { rot: 1 });
  pave(stock, freeCells(m, 91, 94, 20, 29), [DB, RB], G, { plates: false });

  // Puesto de comida: pared blanca atrás, mostrador beige y toldo de tejas negras.
  const puesto = (x0) => {
    wall(stock, [W], row(() => range(x0, x0 + 7), 6), G, 3, { label: `puesto ${x0}` });
    stock.pack('brick', ['Tan', RB, DBG, W], cells([x0 + 1, x0 + 6, 3, 4]), G, { sizes: ['2x3', '2x4', '2x2'] });
    for (let i = 0; i < 4; i++) m.add('3298', BK, x0 + 2 * i, G + 9, 4, { face: 'S' });
  };
  m.step('Puestos de comida', 'Adelante, a los dos lados de la plaza: una pared blanca de 8, un mostrador beige y un toldo de tejas negras que sale sobre el mostrador.');
  puesto(64);
  puesto(88);

  // ------------------------------------------------------------ pavimento
  // Cada zona de un solo color: calle negra, plazas gris oscuro, vereda gris
  // clara, pisos de madera.
  m.step('Cantero', 'El arbusto verde que ya está en la placa queda adentro de un cantero: un marco de baldosas de madera alrededor.');
  pave(stock, cells([13, 13, 10, 15], [17, 17, 10, 15], [14, 16, 10, 10], [14, 16, 15, 15]), [RB], G, { plates: false });
  m.step('Calle', 'Entre los mechas, desde el frente hasta adentro de la fragua: una calle negra de baldosas lisas y plates.');
  const calle = freeCells(m, 12, 21, 1, 30);
  pave(stock, calle, [BK]);
  m.step('Vereda', 'Frente a la tienda y al depósito, una vereda de plates gris claro.');
  const vereda = new Set([...freeCells(m, 0, 9, 28, 29), ...freeCells(m, 26, 31, 28, 29)]);
  pave(stock, vereda, [LBG], G, { tiles: false });
  m.step('Plazas', 'Las plazas a los dos lados de la calle, de plates gris oscuro.');
  // Plates especiales del set con la misma huella que una plate común: 2x2 con
  // dos studs, 1x4 con dos studs y 1x2 jumper. Tapan los recortes del piso.
  const especiales = (set) => {
    for (const [size, id] of [['2x2', '33909'], ['1x4', '41740'], ['1x2', '15573']]) stock.pack('plate', [DBG, LBG, BK], set, G, { sizes: [size], ids: { [size]: id } });
  };
  // Debajo de los mechas el piso casi no se ve: se pavimenta al final con lo
  // que sobre, y ahí van a parar los recortes de otros colores.
  const bajoMechas = new Set([...freeCells(m, 0, 11, 12, 22), ...freeCells(m, 22, 31, 10, 21)]);
  const plazaA = freeCells(m, 0, 31, 0, 31);
  for (const c of bajoMechas) plazaA.delete(c);
  pave(stock, plazaA, [DBG], G, { tiles: false });
  pave(stock, plazaA, [LBG, BK], G, { tiles: false });
  especiales(plazaA);
  m.step('Pisos de los puestos', 'Adentro de cada puesto, piso de plates de madera.');
  for (const x0 of [64, 88]) pave(stock, freeCells(m, x0, x0 + 7, 3, 5), [RB, DB], G, { tiles: false });
  m.step('Plaza de la pileta', 'Adelante, una plaza negra con un borde gris claro del lado de las mesas.');
  const banda = freeCells(m, 64, 95, 11, 12);
  pave(stock, banda, [LBG], G, { tiles: false });
  const plazaC = freeCells(m, 64, 95, 1, 12);
  pave(stock, plazaC, [BK], G, { tiles: false });
  pave(stock, plazaC, [LBG, DBG], G, { tiles: false });
  especiales(plazaC);
  m.step('Debajo de los mechas', 'El piso debajo de los mechas, con las plates que quedan.');
  pave(stock, bajoMechas, [DBG, LBG, BK]);
  especiales(bajoMechas);
  const resto = new Set([...freeCells(m, 0, 31, 0, 31), ...freeCells(m, 64, 95, 0, 12)]);
  const antesResto = m.placements.length;
  pave(stock, resto, ['Dark Tan', 'Tan', DB, RB]);
  console.log(`Recortes en otro color: ${m.placements.length - antesResto} piezas; sin pavimentar: ${resto.size} studs`);
  m.step('Faroles', 'Cuatro faroles de madera y dorado encima del piso: dos con luz a los lados de la calle y dos con farolito rojo de papel a los lados de la plaza.');
  farol(11, 2);
  farol(22, 2);
  farol(72, 1, 'Red');
  farol(87, 1, 'Red');

  gente(m, PEOPLE);
  prune(m, from, stock);
  informe(stock, 'Barrio viejo (71858)');
}
