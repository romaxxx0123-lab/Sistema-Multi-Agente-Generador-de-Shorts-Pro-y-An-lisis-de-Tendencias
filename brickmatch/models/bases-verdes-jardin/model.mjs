// Opción 3 para las bases verdes: jardín japonés con las piezas del set 10315
// Tranquil Garden. Del set salen el estanque (agua celeste sobre fondo negro,
// con nenúfares), los faroles de piedra, un cerezo grande, el bambú, los pinos,
// los helechos, las cercas negras y las piedras para cruzar. La casa de té
// (techo negro, ventanas, placas grandes) queda en la caja.
import { escritorio, centered, informe, gente, prune, rand, TOP } from '../bases-verdes/comun.mjs';
import { cellsOf } from '../../lib/stock.mjs';
import { topStud, barInto } from '../bases-verdes/ramas.mjs';

export const meta = {
  order: 11,
  title: 'Bases verdes: jardín japonés (10315)',
  prompt: 'Renderizá cómo quedarían las bases verdes decoradas con las piezas de cada set y pensá en más opciones',
  description: 'Las dos placas verdes del escritorio decoradas solo con las piezas del set 10315 Tranquil Garden: un estanque con nenúfares atrás del mecha oscuro, faroles de piedra, pinos, bambú, helechos, un cerezo grande en la esquina de la pileta, cercas negras al frente y piedras para cruzar el pasto hasta la plaza y hasta los mechas.',
  donors: ['10315-1'],
};

const LBG = 'Light Bluish Gray', DBG = 'Dark Bluish Gray', RB = 'Reddish Brown';
const PEOPLE = [
  [5, TOP, 5], [11, TOP, 4], [20, TOP, 5], [25, TOP, 7], [17, TOP, 11], [19, TOP, 19, 'E'], [21, TOP, 24],
  [68, TOP, 6], [74, TOP, 9], [85, TOP, 10], [90, TOP, 22, 'E'], [86, TOP, 5],
];

export default function build(m, h) {
  const stock = escritorio(m, h, '10315-1');
  const pick = (part, colors) => colors.flatMap((c) => Array.from({ length: stock.left(part, c) }, () => c));
  const shuffle = (list, seed) => { const r = rand(seed); return list.map((x) => [r(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]); };

  // ------------------------------------------------------------ estanque (A)
  m.step('Estanque: fondo negro', 'Cuatro placas negras 2x16 atrás del mecha oscuro, de x 2 a 17: el agua se ve oscura y profunda.');
  for (const z of [24, 26, 28, 30]) m.add('4282', 'Black', 2, TOP, z);
  m.step('Estanque: agua y nenúfares', 'Baldosas celestes transparentes sobre el fondo negro; en algunos studs, una plate 1x1 celeste con una flor verde arriba (los nenúfares).');
  const pads = [[4, 25], [7, 29], [11, 26], [14, 30], [16, 25], [9, 31], [3, 30], [13, 24]];
  for (const [x, z] of pads) {
    const p = m.add('3024', 'Trans-Light Blue', x, TOP + 1, z);
    m.onStud(p, 0, '24866', 'Bright Green', { center: true });
  }
  const water = cellsOf(2, 24, 16, 8, (x, z) => pads.some(([a, b]) => a === x && b === z));
  stock.pack('tile', ['Trans-Light Blue'], water, TOP + 1, { sizes: ['1x4', '1x2'] });
  stock.pack('plate', ['Trans-Light Blue'], water, TOP + 1, { sizes: ['1x1'] });
  if (water.size) console.warn(`Estanque: quedan ${water.size} studs sin agua`);

  // ------------------------------------------------------- faroles de piedra
  // Como los del set: un cono 1x1 gris de pie, el plato 2x2 invertido (se
  // agarra de un solo stud), el ladrillo 1x1 con studs a los costados como
  // caja de la luz, un techito gris oscuro y una cúpula 1x1 arriba.
  let roofs = 0;
  const farol = (x, z) => {
    const post = m.add('59900', LBG, x, TOP, z);
    const dish = m.onStud(post, topStud(m, post), '4740', LBG, { center: true });
    const body = m.onStud(dish, topStud(m, dish), '4733', LBG, { center: true });
    let top = body;
    if (roofs++ < 3) top = m.onStud(body, topStud(m, body), '33492', DBG, { center: true });
    m.onStud(top, topStud(m, top), '58176', LBG, { center: true });
  };
  m.step('Faroles de piedra', 'Cinco faroles: dos a los lados de la entrada entre los mechas, uno junto al estanque y dos a los lados del sendero de la pileta. Tres llevan techito; los otros dos, solo la cúpula.');
  farol(13, 1);
  farol(21, 1);
  farol(19, 27);
  farol(78, 1);
  farol(83, 1);

  // ------------------------------------------------------- piedras para cruzar
  m.step('Piedras para cruzar', 'Baldosas 2x2 gris oscuro con una esquina cortada, salteadas: del borde hasta entre los mechas y del borde hasta la plaza; algunas baldosas 2x2 color nougat.');
  const stones = [[16, 2, 0], [18, 5, 1], [16, 8, 2], [79, 2, 3], [81, 5, 0], [79, 8, 1], [81, 11, 2], [79, 14, 3]];
  for (const [x, z, r] of stones) m.add('27263', DBG, x, TOP, z, { rot: r });
  for (const [x, z] of [[19, 9], [81, 16], [77, 12]]) m.add('3068b', 'Medium Nougat', x, TOP, z);

  // ------------------------------------------------------------------ pinos
  m.step('Pinos', 'Una plate redonda 2x2 marrón con el cono dentado verde oscuro arriba.');
  for (const [x, z] of [[1, 1], [29, 1], [29, 23], [65, 2], [70, 3], [88, 2], [87, 12]]) {
    const base = m.add('18674', RB, x, TOP, z);
    m.onStud(base, topStud(m, base), '28598', 'Dark Green', { center: true });
  }

  // --------------------------------------------------------------- cerezos
  // Como se arman los árboles LEGO: una hoja 6x5, un separador redondo sobre
  // su stud del medio, otra hoja girada, y así. La copa queda redonda y las
  // hojas no se tocan; arriba de cada hoja van flores rosas.
  const copa = (top, studIndex, n, spacers, seed) => {
    const r = rand(seed);
    let base = top, si = studIndex;
    const out = [];
    for (let i = 0; i < n; i++) {
      const leaf = m.onStud(base, si, '2417', i === n - 1 && stock.left('2417', 'Dark Green') > 0 && seed > 5 ? 'Dark Green' : 'White', { center: true, twist: Math.floor(r() * 4) });
      out.push(leaf);
      if (i === n - 1) break;
      const [part, color] = spacers.shift();
      base = m.onStud(leaf, topStud(m, leaf), part, color, { center: true });
      si = topStud(m, base);
    }
    return out;
  };
  const spacers = [...pick('85975', [RB]).map((c) => ['85975', c]), ...pick('59900', [RB]).map((c) => ['59900', c]), ...pick('3062b', [RB]).map((c) => ['3062b', c])];
  m.step('Cerezo grande: tronco', 'Cinco ladrillos esquina 2x2 marrones, cada uno girado un cuarto de vuelta respecto del de abajo, en la esquina de atrás de la placa de la pileta.');
  let y = TOP;
  let trunk;
  for (let i = 0; i < 5; i++) { trunk = m.add('2357', RB, 91, y, 27, { rot: i % 4 }); y += 3; }
  m.step('Cerezo grande: copa', 'Hojas 6x5 blancas, cada una girada, con un cono marrón de separador entre una y otra.');
  const big = copa(trunk, topStud(m, trunk), 6, spacers, 3);
  m.step('Flores de los cerezos', 'Flores rosas 1x1 en los studs de las hojas que quedan libres y, en la hoja de arriba, flores de siete pétalos con perno.');
  const pinks = pick('24866', ['Bright Pink']);
  const pins = pick('32606', ['Dark Pink']);
  const treeFrom = m.placements.length;
  for (const leaves of [big]) {
    leaves.forEach((l, li) => {
      const last = li === leaves.length - 1;
      m.studsOf(l).forEach((s, i) => {
        if (s.axis[1] > -0.99 || (i === topStud(m, l) && !last)) return;
        if (last && i % 2 === 0 && pins.length) barInto(m, l, i, '32606', pins.shift());
        else if (pinks.length) m.onStud(l, i, '24866', pinks.shift(), { center: true });
      });
    });
  }
  const flojas = prune(m, treeFrom);
  if (flojas) console.log(`Cerezos: ${flojas} flor(es) no entraban`);

  // ------------------------------------------------------------------ torii
  // Con los ladrillos naranja oscuro de la casa de té: dos columnas, la viga de
  // abajo, tres separadores, la viga de arriba y una tapa negra.
  m.step('Torii', 'Un portal rojo en la entrada entre los mechas, sobre el camino de piedras: columnas de dos ladrillos 1x1x3 naranja oscuro, una viga 1x8, ladrillos 1x1 encima de las columnas y dos en el medio, otra viga 1x8 y arriba dos ladrillos negros 1x4 con los studs del costado hacia atrás.');
  const TX = 13, TZ = 3, DO = 'Dark Orange';
  for (const px of [TX + 1, TX + 6]) { m.add('14716', DO, px, TOP, TZ); m.add('14716', DO, px, TOP + 9, TZ); }
  m.add('3008', DO, TX, TOP + 18, TZ);
  for (const px of [TX + 1, TX + 3, TX + 4, TX + 6]) m.add('3005', DO, px, TOP + 21, TZ);
  m.add('3008', DO, TX, TOP + 24, TZ);
  for (const px of [TX, TX + 4]) m.add('30414', 'Black', px, TOP + 27, TZ, { rot: 2 });

  // --------------------------------------------------------------- arbustos
  m.step('Arbustos podados', 'En la esquina de atrás de la placa de los mechas: un cono 1x1 verde, un plato 2x2 verde y dos plates redondas 2x2 verde oscuro, como los arbustos recortados de los jardines japoneses.');
  for (const [x, z] of [[30, 29], [27, 30], [30, 26], [23, 31]]) {
    if (!stock.left('4740', 'Green') || stock.left('4032a', 'Dark Green') < 2) break;
    const stem = m.add('59900', 'Bright Green', x, TOP, z);
    const dish = m.onStud(stem, topStud(m, stem), '4740', 'Green', { center: true });
    const r1 = m.onStud(dish, topStud(m, dish), '4032a', 'Dark Green', { center: true });
    const up = r1.matrix.slice(); up[10] -= 8;
    m.addRaw('4032a', 'Dark Green', up);
  }

  // ------------------------------------------------------------------ bambú
  m.step('Bambú', 'Tres cañas de tres ladrillos redondos con hojas, sobre el borde derecho de la placa de la pileta, con las hojas hacia adentro.');
  const bam = [...pick('30176', ['Green']), ...pick('30176', ['Lime'])];
  for (const [x, z] of [[95, 9], [94, 14], [95, 19]]) {
    for (let k = 0; k < 3 && bam.length; k++) centered(m, '30176', bam.shift(), x, TOP + 3 * k, z, { turn: Math.PI + k * 0.9 });
  }

  // ------------------------------------------------------------------ cercas
  m.step('Cercas negras', 'Cercas ornamentales negras 1x4 a lo largo del borde de adelante de la placa de la pileta, a los dos lados del sendero, y una en la esquina de adelante de la placa de los mechas.');
  for (const x of [65, 69, 73, 85, 89]) m.add('32932', 'Black', x, TOP, 1);
  m.add('32932', 'Black', 3, TOP, 1);

  // ----------------------------------------------------------------- helechos
  // Lo que queda de plantas va al pie de los árboles, del estanque y de los
  // faroles; lo que no entra sin chocar queda en la caja.
  // Las minifiguras de prueba van antes de las plantas: lo que les choque se saca.
  gente(m, PEOPLE);
  m.step('Helechos y plantas', 'Helechos, hojas y flores alrededor del estanque, del cerezo, de los faroles y de los pinos.');
  const spots = [];
  for (let x = 2; x <= 17; x += 2) spots.push([x, 22]);
  for (const z of [24, 27, 30]) spots.push([0, z], [19, z + 1]);
  for (const [x, z] of [[88, 24], [88, 30], [94, 24], [94, 31], [86, 27], [89, 21]]) spots.push([x, z]);
  for (const [x, z] of [[11, 1], [23, 1], [75, 1], [85, 3], [14, 4], [21, 4], [3, 3], [27, 3], [67, 5], [72, 6], [90, 5], [85, 13], [92, 9], [92, 17], [23, 27], [21, 30]]) spots.push([x, z]);
  const ferns = pick('2682', ['Dark Green']);
  const small = shuffle([...pick('32607', ['Lime', 'Dark Green']).map((c) => ['32607', c]), ...pick('24866', ['Bright Pink', 'Bright Green']).map((c) => ['24866', c])], 4);
  const groundFrom = m.placements.length;
  spots.forEach(([x, z], i) => {
    if (ferns.length) centered(m, '2682', ferns.shift(), x, TOP, z, { turn: (i * 1.9) % 6.28 });
    else if (small.length) { const [p, c] = small.shift(); centered(m, p, c, x, TOP, z, { turn: (i * 1.3) % 6.28 }); }
  });
  const sacadas = prune(m, groundFrom);
  if (sacadas) console.log(`Plantas: ${sacadas} no entraban y quedan en la caja`);

  informe(stock, 'Jardín japonés (10315)');
}
