// Opción 2 para las bases verdes: canteros y senderos con las piezas del set
// 42693 Creative Flower Shop (la florería de Friends). Se usan las flores, las
// hojas, los ladrillos marrones, las plates verdes con un stud (como cerco),
// las baldosas beige y las piedras ovaladas; el local en sí (paredes blancas,
// vidrios, puertas) queda en la caja.
import { escritorio, centered, informe, gente, prune, rand, TOP } from '../bases-verdes/comun.mjs';
import { barInto, topStud } from '../bases-verdes/ramas.mjs';

export const meta = {
  order: 10,
  title: 'Bases verdes: florería (42693)',
  prompt: 'Renderizá cómo quedarían las bases verdes decoradas con las piezas de cada set y pensá en más opciones',
  description: 'Las dos placas verdes del escritorio decoradas solo con las piezas del set 42693 Creative Flower Shop: jardineras de ladrillos marrones con cerco verde y flores, un sendero beige que va del borde hasta la plaza, piedras ovaladas para cruzar el pasto entre los mechas y un cantero grande de tierra con girasoles, peonías y tulipanes.',
  donors: ['42693-1'],
};

const RB = 'Reddish Brown';
const PEOPLE = [
  [6, TOP, 4], [12, TOP, 6], [20, TOP, 4], [24, TOP, 7], [17, TOP, 11], [19, TOP, 19, 'E'], [9, TOP, 24], [21, TOP, 24],
  [69, TOP, 7], [76, TOP, 6], [83, TOP, 12], [90, TOP, 22, 'E'], [86, TOP, 5],
];

export default function build(m, h) {
  const stock = escritorio(m, h, '42693-1');
  const pick = (part, colors) => colors.flatMap((c) => Array.from({ length: stock.left(part, c) }, () => c));
  const shuffle = (list, seed) => { const r = rand(seed); return list.map((x) => [r(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]); };

  // Jardinera: ladrillos marrones 2x4 en fila y, arriba, plates verde oscuro con
  // un stud en el medio (parecen un cerco recortado). Devuelve esas plates.
  const jardinera = (x, z, n, along = 'x') => {
    const tops = [];
    for (let i = 0; i < n; i++) {
      const [bx, bz] = along === 'x' ? [x + 4 * i, z] : [x, z + 4 * i];
      m.add('3001', RB, bx, TOP, bz, { rot: along === 'x' ? 0 : 1 });
      for (const k of [0, 2]) tops.push(m.add('87580', 'Dark Green', along === 'x' ? bx + k : bx, TOP + 3, along === 'x' ? bz : bz + k));
    }
    return tops;
  };

  m.step('Jardineras de la placa de los mechas', 'Atrás, tres ladrillos marrones 2x4 en fila; adelante a la izquierda, uno de 2x8 parado a lo largo del borde, y en la esquina derecha uno de 2x4. Arriba, las plates 2x2 verde oscuro con un stud en el medio.');
  const tops = [...jardinera(6, 29, 3), ...jardinera(28, 1, 1)];
  m.add('3007', RB, 0, TOP, 1, { rot: 1 });
  for (const z of [1, 3, 5, 7]) tops.push(m.add('87580', 'Dark Green', 0, TOP + 3, z));
  m.step('Jardineras de la placa de la pileta', 'Al frente, cinco ladrillos marrones 2x4: cuatro seguidos a la izquierda del sendero y uno a la derecha, con su cerco verde arriba.');
  tops.push(...jardinera(64, 1, 4), ...jardinera(82, 1, 1));

  // Flores con perno en el stud del medio de cada cerco; donde no alcanzan,
  // flores 1x1 encastradas en ese stud.
  m.step('Flores de las jardineras', 'En el stud hueco del medio de cada plate verde va una flor de siete pétalos (entra con su perno) o una peonía.');
  const pins = shuffle(pick('4367', ['Bright Light Orange', 'Dark Pink', 'Lavender', 'White']), 3);
  const peonies = shuffle(pick('5904', ['Orange', 'Dark Pink', 'Yellow', 'Medium Lavender']), 8);
  tops.forEach((t, i) => {
    if ((i % 2 === 0 || !peonies.length) && pins.length) barInto(m, t, topStud(m, t), '4367', pins.shift());
    else if (peonies.length) m.onStud(t, topStud(m, t), '5904', peonies.shift(), { center: true });
  });
  const small = shuffle(pick('24866', ['Bright Light Orange', 'Lavender', 'Magenta', 'Bright Light Yellow', 'Green']), 4);

  m.step('Sendero beige hasta la plaza', 'Dos filas de baldosas beige desde el borde de adelante hasta la plaza; a la mitad sale un ramal hacia las mesas.');
  const col = (x, sizes) => { let z = 1; for (const n of sizes) { m.add(n === 6 ? '6636' : n === 4 ? '2431' : n === 2 ? '3069b' : '3070b', 'Tan', x, TOP, z, { rot: 1 }); z += n; } };
  col(80, [6, 6, 4, 1]);
  col(81, [1, 6, 6, 4]);
  for (const x of [76, 78]) { m.add('3069b', 'Tan', x, TOP, 11); m.add('3069b', 'Tan', x, TOP, 12); }
  m.add('2431', 'Tan', 76, TOP, 10);
  m.add('2431', 'Tan', 76, TOP, 13);

  m.step('Piedras para cruzar el pasto', 'Tres baldosas ovaladas color nougat desde el borde hasta entre los mechas y tres en la placa de la pileta, del sendero al cantero grande.');
  for (const [x, z] of [[15, 1], [18, 5], [20, 9]]) m.add('66857', 'Nougat', x, TOP, z);
  for (const [x, z] of [[83, 7], [85, 10], [83, 13]]) m.add('66857', 'Nougat', x, TOP, z);

  // Cantero grande: la plate 8x16 color tierra del local, con girasoles,
  // peonías, tulipanes, hojas y las flores 1x1 que quedan. Las piezas que no
  // entran sin chocar quedan en la caja.
  m.step('Cantero grande de tierra', 'La plate 8x16 color tierra a lo largo del borde derecho de la placa de la pileta, con girasoles, peonías, tulipanes y hojas en filas.');
  m.add('92438', 'Dark Tan', 88, TOP, 1, { rot: 1 });
  const bedFrom = m.placements.length;
  const Y = TOP + 1;
  const used = new Set();
  const free = (x, z) => x >= 88 && x <= 95 && z >= 1 && z <= 16 && !used.has(`${x},${z}`);
  const sun = shuffle(pick('6901', ['Yellow', 'Blue Violet', 'Bright Pink', 'White']), 5);
  // Girasoles 2x2 en grilla, con un stud libre entre uno y otro.
  for (const z of [1, 4, 7, 10, 13, 15]) for (const x of [88, 94]) {
    if (!sun.length) break;
    m.add('6901', sun.shift(), x, Y, z);
    for (let dx = 0; dx < 2; dx++) for (let dz = 0; dz < 2; dz++) used.add(`${x + dx},${z + dz}`);
  }
  // Entre los girasoles: peonías, tulipanes y las flores 1x1 que quedan; donde
  // hay lugar, la flor va arriba de una plate de hojas.
  // Cuatro matas: plate 2x2 verde con un stud, con un tulipán arriba.
  const tulips = shuffle(pick('5903', ['Dark Purple', 'Yellow', 'Bright Pink', 'Lime']), 9);
  for (const [x, z] of [[90, 3], [93, 6], [90, 9], [93, 12]]) {
    const j = m.add('87580', 'Dark Green', x, Y, z);
    for (let dx = 0; dx < 2; dx++) for (let dz = 0; dz < 2; dz++) used.add(`${x + dx},${z + dz}`);
    if (tulips.length) m.onStud(j, topStud(m, j), '5903', tulips.shift(), { center: true });
  }
  const rest = shuffle([...small.map((c) => ['24866', c]), ...tulips.map((c) => ['5903', c]), ...peonies.map((c) => ['5904', c])], 6);
  const leaves = shuffle(pick('32607', ['Bright Green', 'Green', 'Lime', 'Yellowish Green']), 7);
  for (let z = 1; z <= 16; z++) for (let x = 88; x <= 95; x++) {
    if (!free(x, z) || !rest.length) continue;
    const [p, c] = rest.shift();
    if ((x + z) % 2 === 0 && leaves.length) {
      const lf = centered(m, '32607', leaves.shift(), x, Y, z, { turn: (x * 2.1 + z * 1.3) % 6.28 });
      m.onStud(lf, 0, p, c, { center: true });
    } else centered(m, p, c, x, Y, z);
    used.add(`${x},${z}`);
  }
  let sacadas = prune(m, bedFrom);
  // Las hojas que no entraron, sueltas al pie de las jardineras de los mechas.
  const more = pick('32607', ['Bright Green', 'Green', 'Lime', 'Yellowish Green']);
  const from2 = m.placements.length;
  // [x, z, hacia dónde apuntan las hojas (dx, dz)]
  const spots = [
    [5, 29, -1, 0], [18, 29, 1, 0], [7, 27, 0, -1], [11, 27, 0, -1], [15, 27, 0, -1], [2, 2, 1, 0], [2, 6, 1, 0],
    [27, 2, -1, 0], [66, 3, 0, 1], [70, 3, 0, 1], [74, 3, 0, 1], [78, 3, 0, 1], [83, 3, 0, 1], [87, 18, 0, 1],
  ];
  for (const [x, z, dx, dz] of spots) {
    if (!more.length) break;
    centered(m, '32607', more.shift(), x, TOP, z, { turn: -Math.PI / 4 - Math.atan2(dz, dx) });
  }
  sacadas += prune(m, from2);
  if (sacadas) console.log(`Cantero: ${sacadas} pieza(s) no entraban y quedan en la caja`);

  gente(m, PEOPLE);
  informe(stock, 'Florería (42693)');
}
