// Piso de la ciudad multiverso mejorado: las mismas placas base y en el mismo
// lugar que hoy (ver piso-ciudad-antes), sin sumar sets. Solo piezas sueltas
// encima, de las que se compran en BrickLink. Los detalles van juntos en pocos
// lugares y el resto queda libre, para que no se vea recargado:
//   - jardín de los mechas con torii, estanque de peces koi, puente rojo y cerezo
//   - plaza gris con un árbol, bancos, tachos y dos canteros
//   - calle con veredas, semáforos, senda peatonal y líneas de pare
//   - terraza del café con jardineras, pileta y jardín zen de arena rastrillada
//   - estacionamiento del buggy con lugar para otro auto y un banco
// Lo que ya está arriba del piso (mechas, buggy, puesto, mesas, banco y el
// edificio gris) va como siluetas de vidrio con su tamaño, los mechas donde
// están en las fotos del 1/12. Al final, 55 minifiguras de prueba repartidas
// donde están hoy comprueban que todo entra.
import { C, TOP, D_TOP, DX, placas, pasilloBeige, objetos } from './placas.mjs';

export const meta = {
  order: 7,
  title: 'Piso de la ciudad (mejorado)',
  prompt: 'Las placas exactas como te las mostré, pero mejoradas; más detallado para comprarlo por BrickLink, sin que quede recargado',
  description: 'Tus mismas placas, en el mismo lugar, mejoradas solo con piezas sueltas de BrickLink: jardín Ninjago con torii, estanque de peces koi, puente rojo y cerezo; plaza gris con árbol, bancos y canteros; calle con semáforos y senda peatonal; terraza del café con jardineras; pileta; jardín zen de arena rastrillada; lugar para otro auto junto al buggy. Los detalles van agrupados: entran los dos mechas donde están hoy y 55 minifiguras de prueba, todas paradas sobre studs. Comparalo con "Piso de la ciudad (antes)".',
};

const PINK = 'Bright Pink';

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
  const sakura = (x, y, z) => tree(x, y, z, 3, PINK);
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
  // Banco: asiento liso marrón sobre dos ladrillos 1x1.
  const bench = (x, y, z) => {
    m.add('3005', C.asphalt, x, y, z);
    m.add('3005', C.asphalt, x + 3, y, z);
    rect('tile', C.wood, x, y + 3, z, 4, 1);
  };
  // Matas de pasto alto: [x, y, z, color].
  const grass = (list) => list.forEach(([x, y, z, color]) => m.add('15279', color, x, y, z));
  // Roca: placa 2x2 gris oscuro, dos pendientes de espaldas y una punta clara.
  const rock = (x, y, z) => {
    rect('plate', C.asphalt, x, y, z, 2, 2);
    m.add('3040b', C.asphalt, x, y + 1, z, { face: 'W' });
    m.add('3040b', C.pale, x, y + 1, z + 1, { face: 'E' });
    m.add('54200', C.pale, x + 1, y + 4, z, { face: 'S' });
  };
  // Tacho de basura: ladrillo redondo 2x2 con tapa negra.
  const bin = (x, y, z) => {
    m.add('3941', C.asphalt, x, y, z);
    m.add('14769', C.black, x, y + 3, z);
  };
  // Boca de incendio: ladrillo redondo rojo, aro con salidas y tapa.
  const hydrant = (x, y, z) => {
    m.add('3062b', C.red, x, y, z);
    m.add('33291', C.red, x, y + 3, z);
    m.add('98138', C.red, x, y + 4, z);
  };
  // Semáforo: poste negro y tres ladrillos con stud al costado; las luces
  // (verde, amarilla y roja) miran hacia los autos que llegan.
  const trafficLight = (x, y, z, face) => {
    for (let i = 0; i < 3; i++) m.add('3062b', C.black, x, y + 3 * i, z);
    ['Trans-Green', 'Trans-Yellow', 'Trans-Red'].forEach((color, i) => {
      const head = m.add('87087', C.black, x, y + 9 + 3 * i, z, { face });
      const side = m.studsOf(head).findIndex((s) => Math.abs(s.axis[1]) < 0.5);
      m.onStud(head, side, '6141', color);
    });
    m.add('3070b', C.black, x, y + 18, z);
  };
  // Torii: dos postes rojos redondos, la viga de abajo a la altura justa para
  // que pase una minifigura, y la de arriba con una baldosa negra.
  const torii = (x, y, z, span) => {
    for (const px of [x, x + span]) {
      for (let i = 0; i < 4; i++) m.add('3062b', C.red, px, y + 3 * i, z);
      m.add('6141', C.red, px, y + 12, z);
    }
    rect('plate', C.red, x, y + 13, z, span + 1, 1);
    for (const px of [x, x + span]) m.add('3062b', C.red, px, y + 14, z);
    rect('plate', C.red, x, y + 17, z, span + 1, 1);
    rect('tile', C.black, x - 1, y + 18, z, span + 3, 1);
  };
  const TILES = ['2x4', '1x8', '1x4', '2x2', '1x2', '1x1'];
  // Las veredas van con baldosas largas de 1 de ancho: así se reaprovechan las
  // 1x8 grises de la calle de hoy.
  const WALK = ['1x8', '1x6', '1x4', '1x3', '1x2', '1x1'];
  const at = (list) => (x, z) => list.some(([px, pz]) => px === x && pz === z);

  // ---------------------------------------------- A: jardín de los mechas
  m.step('Jardín: borde, sendero y torii', 'El borde gris cruza toda la placa. El sendero beige entra por un torii rojo, pasa entre los dos mechas y termina en las piedras.');
  for (let x = 0; x < 32; x += 8) rect('tile', C.pale, x, TOP, 0, 8, 1);
  rect('plate', C.sand, 21, TOP, 1, 2, 6);
  rect('plate', C.sand, 20, TOP, 7, 2, 6);
  rect('plate', C.sand, 19, TOP, 13, 2, 6);
  rect('plate', C.sand, 20, TOP, 19, 2, 6);
  rect('plate', C.sand, 21, TOP, 25, 2, 3);
  m.add('66857', C.stone, 22, TOP, 28, { rot: 1 });
  m.add('66857', C.stone, 23, TOP, 25, { rot: 1 });
  torii(19, TOP, 2, 5);

  m.step('Jardín: estanque y puente', 'Borde de piedras grises, agua celeste sobre una placa azul, peces koi y nenúfares. El puente rojo apoya sus dos patas en el borde, sobre dos placas.');
  // Borde exterior x 4-14, z 6-12; el agua va de x 5 a 13 y de z 7 a 11. Atrás
  // queda una fila de pasto libre antes de los pies del mecha oscuro (z 13).
  const pz = 6;
  for (const z of [pz, pz + 5]) {
    rect('plate', C.asphalt, 4, TOP, z, 4, 1);
    rect('plate', C.asphalt, 10, TOP, z, 4, 1);
    rect('plate', C.asphalt, 8, TOP, z, 2, 1); // bajo cada pata del puente van dos placas
    rect('plate', C.asphalt, 8, TOP + 1, z, 2, 1);
  }
  rect('plate', C.asphalt, 4, TOP, pz + 1, 1, 4);
  rect('plate', C.asphalt, 13, TOP, pz + 1, 1, 4);
  const rim = [];
  for (const x of [4, 5, 6, 7, 10, 11, 12, 13]) rim.push([x, pz, 'S'], [x, pz + 5, 'N']);
  for (let z = pz + 1; z < pz + 5; z++) rim.push([4, z, 'W'], [13, z, 'E']);
  const deco = ['dark', 'round', 'light', 'dark', 'flat', 'light', 'round', 'dark'];
  rim.forEach(([x, z, face], i) => {
    const k = deco[i % deco.length];
    if (k === 'dark') m.add('54200', C.asphalt, x, TOP + 1, z, { face });
    else if (k === 'light') m.add('54200', C.pale, x, TOP + 1, z, { face });
    else if (k === 'round') m.add('98138', C.pale, x, TOP + 1, z);
    else m.add('3070b', C.asphalt, x, TOP + 1, z);
  });
  rect('plate', C.water, 5, TOP, pz + 1, 8, 4);
  const koi = [[6, pz + 2, C.orange], [11, pz + 3, C.white], [12, pz + 1, C.orange]];
  const pads = [[6, pz + 4], [11, pz + 1], [12, pz + 4]];
  fill('tile', C.glass, 5, TOP + 1, pz + 1, 8, 4, { sizes: ['1x4', '1x2', '1x1'], skip: at([...koi, ...pads]) });
  for (const [x, z, color] of koi) m.add('98138', color, x, TOP + 1, z);
  for (const [x, z] of pads) m.add('6141', C.grassD, x, TOP + 1, z);
  m.add('24866', PINK, 6, TOP + 2, pz + 4); // flor de loto
  for (const x of [8, 9]) {
    m.add('92950', C.red, x, TOP + 2, pz, { rot: 1 });
    rect('tile', C.wood, x, TOP + 5, pz, 1, 6);
  }

  m.step('Jardín: cerezo, faroles y bambú', 'Un cerezo rosa y un farol junto al estanque, otro farol donde termina el sendero y un rincón de bambú con una roca. El pasto entre los mechas y al frente queda libre para las minifiguras.');
  rect('plate', C.grassD, 1, TOP, 2, 6, 4);
  sakura(3, TOP + 1, 4);
  flowers(TOP + 1, [[1, 2, PINK], [6, 2, PINK], [5, 5, PINK], [1, 5, C.white]]);
  lantern(1, TOP, 9);
  lantern(29, TOP, 28);
  rect('plate', C.grassD, 1, TOP, 27, 8, 4);
  bamboo(2, TOP + 1, 28);
  bamboo(7, TOP + 1, 29);
  rock(5, TOP + 1, 28);
  grass([[4, TOP + 1, 30, C.grass]]);

  // ---------------------------------------------- B: la plaza gris
  m.step('Plaza gris', 'Borde liso al frente, un árbol con su cantero en el medio, dos bancos con su tacho y un cantero con pasto en cada punta de la vereda; el resto queda con studs para las minifiguras.');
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
  bin(42, 1, 9);
  bin(42, 1, 19);
  for (const z0 of [2, 22]) {
    rect('plate', C.grassD, 46, 1, z0, 2, 6);
    grass([[46, 2, z0 + 1, C.grass], [47, 2, z0 + 4, C.grass]]);
    flowers(2, [[47, z0 + 1, C.red], [46, z0 + 3, 'Yellow'], [46, z0 + 5, C.white]]);
  }

  // ---------------------------------------------- C1: la calle
  // Vereda 2 + carril 3 + línea 1 + carril 3 + vereda 2 = 11 de ancho, de punta
  // a punta de la placa (z 0-32). En el frente desemboca en la placa D.
  m.step('Calle: veredas', 'Baldosas grises claras. Donde va un farol, un semáforo o la boca de incendio queda un stud libre.');
  const lamps = [[48, 24], [58, 16]];
  const lights = [[49, 7, 'N'], [57, 1, 'S']]; // cada uno mira a los autos que llegan a la senda
  const hydrants = [[58, 20]];
  const posts = at([...lamps, ...lights, ...hydrants]);
  fill('tile', C.pale, 48, TOP, 0, 2, 32, { sizes: WALK, skip: posts });
  fill('tile', C.pale, 57, TOP, 0, 2, 32, { sizes: WALK, skip: posts });
  for (const [x, z] of lamps) lamp(x, TOP, z);
  for (const [x, z, face] of lights) trafficLight(x, TOP, z, face);
  for (const [x, z] of hydrants) hydrant(x, TOP, z);

  m.step('Calle: asfalto y senda peatonal', 'Baldosas gris oscuro, línea del medio cortada y senda peatonal con su línea de pare en cada carril.');
  for (const x of [50, 52, 54, 56]) rect('tile', C.white, x, TOP, 2, 1, 4);
  for (const x of [51, 53, 55]) rect('tile', C.asphalt, x, TOP, 2, 1, 4);
  const stops = [[54, 0], [50, 7]]; // 3 de ancho, un stud antes de la senda
  const busy = (x, z) => stops.some(([sx, sz]) => z === sz && x >= sx && x < sx + 3);
  for (const x0 of [50, 54]) {
    fill('tile', C.asphalt, x0, TOP, 0, 3, 2, { sizes: TILES, skip: busy });
    fill('tile', C.asphalt, x0, TOP, 6, 3, 26, { sizes: TILES, skip: busy });
  }
  for (const [x, z] of stops) rect('tile', C.white, x, TOP, z, 3, 1);
  rect('tile', C.asphalt, 53, TOP, 0, 1, 2);
  for (let z = 6; z < 32; z += 4) {
    rect('tile', C.white, 53, TOP, z, 1, 2);
    if (z + 2 < 32) rect('tile', C.asphalt, 53, TOP, z + 2, 1, 2);
  }

  m.step('Cantero entre la calle y la pileta', 'Un árbol y dos flores. El puesto de comida se corre 1 stud a la derecha para dejar lugar a la vereda.');
  tree(61, TOP, 9, 2);
  flowers(TOP, [[60, 4, C.red], [62, 4, 'Yellow']]);

  // ---------------------------------------------- C2: vereda, terraza, pileta y plaza
  m.step('Vereda del frente', 'Dos filas de baldosas a lo largo de toda la placa verde, con dos faroles.');
  const lamps2 = [[66, 1], [88, 1]];
  fill('tile', C.pale, 59, TOP, 0, 37, 2, { sizes: WALK, skip: at(lamps2) });
  for (const [x, z] of lamps2) lamp(x, TOP, z);

  m.step('Terraza del café', 'Placas beige bajo las mesas y el banco (la 4x6 y las dos 4x4 salen de la plaza de hoy), con un borde liso al frente, un sendero hasta la vereda y dos jardineras con flores.');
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
  for (const x of [65, 71]) {
    rect('brick', C.wood, x, TOP, 9, 4, 1);
    flowers(TOP + 3, [[x, 9, C.red], [x + 1, 9, 'Yellow'], [x + 2, 9, C.white], [x + 3, 9, C.red]]);
  }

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

  m.step('Jardín zen', 'Arena rastrillada alrededor de cada piedra: un anillo de baldosas beige con rejilla. Lo demás de la plaza queda con studs.');
  // Anillo de 1 de ancho con baldosas 1x2 de rejilla; (x0, z0) y medidas por fuera.
  const raked = (x0, z0, w, d) => {
    for (let x = x0; x < x0 + w; x += 2) {
      m.add('2412b', C.sand, x, TOP + 1, z0);
      m.add('2412b', C.sand, x, TOP + 1, z0 + d - 1);
    }
    for (let z = z0 + 1; z < z0 + d - 1; z += 2) {
      m.add('2412b', C.sand, x0, TOP + 1, z, { rot: 1 });
      m.add('2412b', C.sand, x0 + w - 1, TOP + 1, z, { rot: 1 });
    }
  };
  raked(79, 27, 6, 4);
  raked(85, 22, 4, 6);
  raked(85, 28, 6, 4);

  m.step('Plantas de la placa verde', 'Un cerezo junto al jardín zen, un árbol y una roca; el resto del pasto queda libre para las minifiguras.');
  tree(86, TOP, 8);
  sakura(93, TOP, 25);
  flowers(TOP, [[94, 28, PINK], [95, 23, PINK], [92, 21, PINK]]);
  rock(76, TOP, 24);

  // ---------------------------------------------- D: estacionamiento del buggy
  m.step('Veredas de la placa gris', 'Una vereda al frente y otra a la izquierda; quedan studs libres para un farol y un banco.');
  const dLamps = [[DX, -16]];
  const dBench = [42, -31];
  const dPosts = at([...dLamps, dBench, [dBench[0] + 3, dBench[1]]]);
  fill('tile', C.pale, DX, D_TOP, -32, 32, 2, { sizes: WALK, skip: dPosts });
  fill('tile', C.pale, DX, D_TOP, -30, 2, 30, { sizes: WALK, skip: dPosts });
  for (const [x, z] of dLamps) lamp(x, D_TOP, z);
  bench(dBench[0], D_TOP, dBench[1]);

  m.step('Lugar del buggy y de otro auto', 'Líneas blancas y un tope amarillo; el lugar de al lado queda libre para otro auto.');
  for (const z of [-30, -22, -14]) rect('tile', C.white, DX + 20, D_TOP, z, 1, 8);
  rect('tile', C.white, DX + 2, D_TOP, -4, 8, 1);
  rect('tile', C.white, DX + 10, D_TOP, -4, 8, 1);
  rect('tile', C.white, DX + 18, D_TOP, -4, 3, 1);
  rect('tile', 'Yellow', 57, D_TOP, -29, 4, 1);

  pasilloBeige(m, h);

  // Lo que ya hay arriba del piso: el puesto se corre 1 stud; mesas y banco
  // quedan arriba de la terraza.
  objetos(m, P, {
    move: { puesto: [1, 0] },
    on: { mesa1: [terrace[0], TOP + 1], mesa2: [terrace[1], TOP + 1], banco: [terrace[3], TOP + 1] },
  });

  // Minifiguras de prueba en las zonas donde las tenés hoy (fotos del 1/12).
  // No son piezas: sirven para comprobar que entran paradas sobre studs, sin
  // chocar con los mechas ni con los detalles nuevos. En las baldosas lisas
  // (calle, veredas, borde) también se paran, pero no quedan agarradas.
  const crowd = [
    // A: fila de adelante, frente al estanque, entre los mechas y al fondo
    [7, TOP, 2], [11, TOP, 1], [15, TOP, 3], [21, TOP + 1, 3], [25, TOP, 4], [28, TOP, 5],
    [17, TOP, 9], [14, TOP, 16], [15, TOP, 21, 'E'], [13, TOP, 27], [28, TOP, 24],
    // B: plaza gris
    [33, 1, 2], [36, 1, 4], [40, 1, 3], [43, 1, 6], [33, 1, 12, 'E'], [44, 1, 13],
    [34, 1, 18], [42, 1, 24], [37, 1, 25], [41, 1, 28], [34, 1, 30],
    // C1: cantero entre la calle y la pileta
    [60, TOP, 2], [60, TOP, 15], [61, TOP, 19],
    // C2: pasto, terraza del café y jardín zen
    [66, TOP, 4], [78, TOP, 4], [92, TOP, 6], [80, TOP, 12], [93, TOP, 15], [76, TOP, 19], [94, TOP, 30],
    [68, TOP + 1, 12], [70, TOP + 1, 14, 'E'], [64, TOP + 1, 19, 'E'], [73, TOP + 1, 17],
    [77, TOP + 1, 16], [83, TOP + 1, 17], [79, TOP + 1, 21], [86, TOP + 1, 20], [90, TOP + 1, 21],
    [79, TOP + 1, 24], [83, TOP + 1, 24], [78, TOP + 1, 27, 'E'], [80, TOP + 1, 31],
    // D: alrededor del buggy y en el lugar del otro auto
    [56, D_TOP, -25], [59, D_TOP, -20], [55, D_TOP, -12], [58, D_TOP, -8], [64, D_TOP, -24, 'W'],
    [64, D_TOP, -15, 'W'], [40, D_TOP, -2], [47, D_TOP, -2], [52, D_TOP, -2], [60, D_TOP, -2],
  ];
  const suits = ['Red', 'Blue', 'Black', 'White', 'Green', 'Dark Bluish Gray', 'Orange', 'Tan', 'Dark Red', 'Medium Azure', 'Lime', 'Bright Pink'];
  crowd.forEach(([x, y, z, face = 'S'], i) => m.fig(x, y, z, { face, color: suits[i % suits.length] }));
}
