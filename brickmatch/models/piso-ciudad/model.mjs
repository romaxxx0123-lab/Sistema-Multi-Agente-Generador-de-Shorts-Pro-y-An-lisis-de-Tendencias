// Piso de la ciudad multiverso mejorado: las mismas placas base y en el mismo
// lugar que hoy (ver piso-ciudad-antes), sin sumar sets. Solo piezas sueltas
// encima: bordes y veredas, una calle de verdad, pileta con agua lisa, terraza
// para las mesas, plaza beige prolija, senderos, faroles y plantas.
// Lo que ya está arriba del piso (mechas, buggy, puesto, mesas, banco y el
// edificio gris) va como siluetas de vidrio con su tamaño.
import { C, TOP, D_TOP, DX, placas, pasilloBeige, objetos } from './placas.mjs';

export const meta = {
  order: 7,
  title: 'Piso de la ciudad (mejorado)',
  prompt: 'Mostrame cómo quedaría el piso: las placas exactas como te las mostré, pero mejoradas (sin sumar sets)',
  description: 'Tus mismas placas, en el mismo lugar, mejoradas solo con piezas sueltas: calle con veredas, senda peatonal y faroles; pileta con agua lisa y borde completo; terraza beige para las mesas; plaza beige prolija con faroles de piedra; sendero entre los mechas; estacionamiento para el buggy; árboles, bambú y flores. Comparalo con "Piso de la ciudad (antes)".',
};

export default function build(m, h) {
  const { rect, fill } = h;
  const P = placas(m, h);

  // ------------------------------------------------------------ piezas chicas
  // Árbol: tronco de ladrillos redondos y dos capas de hojas cruzadas.
  const tree = (x, y, z, trunk = 3, leaf = C.grassD) => {
    for (let i = 0; i < trunk; i++) m.add('3062b', C.wood, x, y + 3 * i, z);
    m.add('2417', leaf, x, y + 3 * trunk, z);
    m.add('2417', leaf, x, y + 3 * trunk + 1, z, { rot: 1 });
  };
  // Bambú: ladrillos redondos con hojas apilados.
  const bamboo = (x, y, z, n = 3) => {
    for (let i = 0; i < n; i++) m.add('30176', C.grassD, x, y + 3 * i, z);
  };
  // Farol de calle: poste gris oscuro, luz amarilla y tapa negra.
  const lamp = (x, y, z) => {
    for (let i = 0; i < 4; i++) m.add('3062b', C.asphalt, x, y + 3 * i, z);
    m.add('3062b', 'Trans-Yellow', x, y + 12, z);
    m.add('98138', C.black, x, y + 15, z);
  };
  // Farol de piedra (estilo Ninjago), 2x2.
  const lantern = (x, y, z) => {
    m.add('87580', C.pale, x, y, z);
    m.add('3062b', C.asphalt, x + 0.5, y + 1, z + 0.5);
    m.add('6141', 'Yellow', x + 0.5, y + 4, z + 0.5);
    m.add('14769', C.pale, x, y + 5, z);
  };
  const flowers = (y, list) => list.forEach(([x, z, color]) => m.add('24866', color, x, y, z));
  // Cantero: placa verde oscuro con flores encima.
  const bed = (x, y, z, w, d, list) => {
    rect('plate', C.grassD, x, y, z, w, d);
    flowers(y + 1, list);
  };
  // Banco: asiento liso marrón sobre dos ladrillos 1x1.
  const bench = (x, y, z) => {
    m.add('3005', C.asphalt, x, y, z);
    m.add('3005', C.asphalt, x + 3, y, z);
    rect('tile', C.wood, x, y + 3, z, 4, 1);
  };
  const TILES = ['2x4', '1x8', '1x4', '2x2', '1x2', '1x1'];
  // Las veredas van con baldosas largas de 1 de ancho: así se reaprovechan las
  // 1x8 grises de la calle de hoy.
  const WALK = ['1x8', '1x6', '1x4', '1x3', '1x2', '1x1'];

  // ---------------------------------------------- A: jardín de los mechas
  m.step('Jardín: borde y sendero', 'El borde gris ahora cruza toda la placa. El sendero beige pasa entre los dos mechas y termina en las piedras.');
  for (let x = 0; x < 32; x += 8) rect('tile', C.pale, x, TOP, 0, 8, 1);
  rect('plate', C.sand, 21, TOP, 1, 2, 6);
  rect('plate', C.sand, 20, TOP, 7, 2, 6);
  rect('plate', C.sand, 19, TOP, 13, 2, 6);
  rect('plate', C.sand, 20, TOP, 19, 2, 6);
  rect('plate', C.sand, 21, TOP, 25, 2, 3);
  m.add('66857', C.stone, 22, TOP, 28, { rot: 1 });
  m.add('66857', C.stone, 23, TOP, 25, { rot: 1 });
  lantern(16, TOP, 4);
  lantern(25, TOP, 4);

  m.step('Jardín: plantas', 'Un rincón de bambú al fondo, un árbol adelante y flores junto al sendero.');
  rect('plate', C.grassD, 1, TOP, 27, 8, 4);
  bamboo(2, TOP + 1, 28);
  bamboo(7, TOP + 1, 29);
  rect('plate', C.grassD, 1, TOP, 3, 6, 4);
  tree(3, TOP + 1, 5);
  flowers(TOP + 1, [[6, 3, C.red], [6, 5, 'Yellow']]);
  bed(16, TOP, 6, 2, 4, [[16, 6, C.red], [17, 7, 'Yellow'], [16, 8, C.white], [17, 9, C.red]]);
  bed(24, TOP, 8, 2, 4, [[24, 8, 'Yellow'], [25, 9, C.red], [24, 10, C.white], [25, 11, 'Yellow']]);
  m.add('2423', C.lime, 15, TOP, 14);

  // ---------------------------------------------- B: la plaza gris
  m.step('Plaza gris', 'Borde liso al frente, un árbol con su cantero en el medio y dos bancos; el resto queda con studs para las minifiguras.');
  rect('tile', C.pale, 32, 1, 0, 8, 1);
  rect('tile', C.pale, 40, 1, 0, 8, 1);
  tree(39, 1, 15);
  rect('tile', C.asphalt, 37, 1, 13, 4, 1);
  rect('tile', C.asphalt, 41, 1, 13, 1, 1);
  rect('tile', C.asphalt, 37, 1, 17, 4, 1);
  rect('tile', C.asphalt, 41, 1, 17, 1, 1);
  rect('tile', C.asphalt, 37, 1, 14, 1, 3);
  rect('tile', C.asphalt, 41, 1, 14, 1, 3);
  flowers(1, [[38, 14, C.red], [40, 16, 'Yellow'], [38, 16, C.white]]);
  bench(37, 1, 10);
  bench(37, 1, 20);

  // ---------------------------------------------- C1: la calle
  // Vereda 2 + carril 3 + línea 1 + carril 3 + vereda 2 = 11 de ancho, de punta
  // a punta de la placa (z 0-32). En el frente desemboca en la placa D.
  m.step('Calle: veredas', 'Baldosas grises claras. Donde va un farol queda un stud libre.');
  const lamps = [[48, 8], [48, 24], [58, 16]];
  const isLamp = (x, z) => lamps.some(([lx, lz]) => lx === x && lz === z);
  fill('tile', C.pale, 48, TOP, 0, 2, 32, { sizes: WALK, skip: isLamp });
  fill('tile', C.pale, 57, TOP, 0, 2, 32, { sizes: WALK, skip: isLamp });
  for (const [x, z] of lamps) lamp(x, TOP, z);

  m.step('Calle: asfalto y senda peatonal', 'Baldosas gris oscuro, línea del medio cortada y una senda peatonal cerca del frente.');
  for (const x of [50, 52, 54, 56]) rect('tile', C.white, x, TOP, 2, 1, 4);
  for (const x of [51, 53, 55]) rect('tile', C.asphalt, x, TOP, 2, 1, 4);
  for (const x0 of [50, 54]) {
    fill('tile', C.asphalt, x0, TOP, 0, 3, 2, { sizes: TILES });
    fill('tile', C.asphalt, x0, TOP, 6, 3, 26, { sizes: TILES });
  }
  rect('tile', C.asphalt, 53, TOP, 0, 1, 2);
  for (let z = 6; z < 32; z += 4) {
    rect('tile', C.white, 53, TOP, z, 1, 2);
    if (z + 2 < 32) rect('tile', C.asphalt, 53, TOP, z + 2, 1, 2);
  }

  m.step('Cantero entre la calle y la pileta', 'El puesto de comida se corre 1 stud a la derecha para dejar lugar a la vereda.');
  tree(61, TOP, 9, 2);
  flowers(TOP, [[60, 4, C.red], [62, 4, 'Yellow'], [60, 18, C.white], [62, 19, C.red], [61, 30, 'Yellow']]);

  // ---------------------------------------------- C2: vereda, terraza, pileta y plaza
  m.step('Vereda del frente', 'Dos filas de baldosas a lo largo de toda la placa verde.');
  fill('tile', C.pale, 59, TOP, 0, 37, 2, { sizes: WALK });

  m.step('Terraza del café', 'Placas beige bajo las mesas y el banco (la 4x6 y las dos 4x4 salen de la plaza de hoy), con un borde liso al frente y un sendero hasta la vereda.');
  const terrace = [
    rect('plate', C.sand, 64, TOP, 10, 6, 6),
    rect('plate', C.sand, 70, TOP, 10, 6, 6),
    rect('plate', C.sand, 64, TOP, 16, 4, 6),
    rect('plate', C.sand, 68, TOP, 16, 4, 4),
    rect('plate', C.sand, 72, TOP, 16, 4, 4),
    rect('plate', C.sand, 68, TOP, 20, 8, 2),
  ];
  rect('tile', C.sand, 64, TOP + 1, 10, 6, 1);
  rect('tile', C.sand, 70, TOP + 1, 10, 6, 1);
  rect('plate', C.sand, 69, TOP, 2, 2, 8);

  m.step('Pileta', 'Borde de ladrillos grises en los tres lados y agua lisa con baldosas celestes; el panel celeste queda donde estaba.');
  rect('brick', C.pale, 64, TOP, 22, 1, 6);
  rect('brick', C.pale, 64, TOP, 28, 1, 4);
  rect('brick', C.pale, 65, TOP, 22, 8, 1);
  rect('brick', C.pale, 73, TOP, 22, 2, 1);
  rect('brick', C.pale, 75, TOP, 22, 1, 6);
  rect('brick', C.pale, 75, TOP, 28, 1, 4);
  rect('tile', C.pale, 64, TOP + 3, 22, 1, 6);
  rect('tile', C.pale, 64, TOP + 3, 28, 1, 4);
  rect('tile', C.pale, 65, TOP + 3, 22, 8, 1);
  rect('tile', C.pale, 73, TOP + 3, 22, 2, 1);
  rect('tile', C.pale, 75, TOP + 3, 22, 1, 6);
  rect('tile', C.pale, 75, TOP + 3, 28, 1, 4);
  fill('plate', C.water, 65, TOP, 23, 10, 9, { sizes: ['4x8', '4x6', '4x4', '2x4', '2x2', '1x2', '1x1'] });
  rect('plate', C.grassD, 67, TOP + 1, 30, 6, 2);
  m.add('59349', C.glass, 67, TOP + 2, 31);
  const shine = [[66, 24, 4, 1], [70, 27, 4, 1]];
  for (const [x, z, w, d] of shine) rect('tile', C.glass, x, TOP + 1, z, w, d);
  const inShine = (x, z) => shine.some(([sx, sz, w, d]) => x >= sx && x < sx + w && z >= sz && z < sz + d);
  fill('tile', C.water2, 65, TOP + 1, 23, 10, 7, { sizes: TILES, skip: inShine });
  rect('tile', C.water, 65, TOP + 1, 30, 2, 2);
  rect('tile', C.water, 73, TOP + 1, 30, 2, 2);

  m.step('Plaza beige', 'La misma plaza, pero pareja: un rectángulo con un escalón al frente, las tres piedras y dos faroles de piedra.');
  rect('plate', C.sand, 76, TOP, 16, 4, 2); // sendero desde la terraza
  for (const [x, z] of [[78, 20], [84, 20], [78, 26], [84, 26]]) rect('plate', C.sand, x, TOP, z, 6, 6);
  rect('plate', C.sand, 90, TOP, 20, 2, 12);
  rect('plate', C.sand, 80, TOP, 16, 8, 4);
  rect('plate', C.sand, 88, TOP, 16, 2, 4);
  m.add('66857', C.stone, 80, TOP + 1, 28, { rot: 1 });
  m.add('66857', C.stone, 86, TOP + 1, 23);
  m.add('66857', C.stone, 86, TOP + 1, 29, { rot: 1 });
  lantern(80, TOP + 1, 16);
  lantern(88, TOP + 1, 16);

  m.step('Plantas de la placa verde', 'Árboles en las esquinas libres y flores sueltas; el resto queda con studs para las minifiguras.');
  tree(86, TOP, 8);
  tree(93, TOP, 25);
  bed(77, TOP, 4, 6, 2, [[77, 4, C.red], [79, 5, C.white], [81, 4, 'Yellow'], [82, 5, C.red]]);
  bed(92, TOP, 12, 2, 4, [[92, 12, 'Yellow'], [93, 13, C.red], [92, 14, C.white], [93, 15, 'Yellow']]);

  // ---------------------------------------------- D: estacionamiento del buggy
  m.step('Veredas de la placa gris', 'Una vereda al frente y otra a la izquierda; quedan studs libres para dos faroles.');
  const dLamps = [[DX, -22], [DX, -10]];
  const isDLamp = (x, z) => dLamps.some(([lx, lz]) => lx === x && lz === z);
  fill('tile', C.pale, DX, D_TOP, -32, 32, 2, { sizes: WALK });
  fill('tile', C.pale, DX, D_TOP, -30, 2, 30, { sizes: WALK, skip: isDLamp });
  for (const [x, z] of dLamps) lamp(x, D_TOP, z);

  m.step('Lugar del buggy', 'Líneas blancas que marcan su lugar.');
  for (const z of [-30, -22, -14]) rect('tile', C.white, DX + 20, D_TOP, z, 1, 8);
  rect('tile', C.white, DX + 2, D_TOP, -4, 8, 1);
  rect('tile', C.white, DX + 10, D_TOP, -4, 8, 1);
  rect('tile', C.white, DX + 18, D_TOP, -4, 3, 1);

  pasilloBeige(m, h);

  // Lo que ya hay arriba del piso: el puesto se corre 1 stud; mesas y banco
  // quedan arriba de la terraza.
  objetos(m, P, {
    move: { puesto: [1, 0] },
    on: { mesa1: [terrace[0], TOP + 1], mesa2: [terrace[1], TOP + 1], banco: [terrace[3], TOP + 1] },
  });
}
