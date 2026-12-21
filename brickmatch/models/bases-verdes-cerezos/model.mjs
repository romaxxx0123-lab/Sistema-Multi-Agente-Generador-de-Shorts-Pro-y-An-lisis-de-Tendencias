// Opción 1 para las bases verdes: cerezos con las piezas del set 40725
// Cherry Blossoms. Las ramas del set se rearman como seis cerezos chicos
// (tronco de plates redondas, dos pisos de ramas cruzadas) y lo que sobra de
// flores, hojas, coronas y pétalos va en canteros al pie de cada árbol.
import { escritorio, centered, informe, gente, prune, rand, TOP } from '../bases-verdes/comun.mjs';
import { barInto, sideStuds, topStud } from '../bases-verdes/ramas.mjs';

export const meta = {
  order: 9,
  title: 'Bases verdes: cerezos (40725)',
  prompt: 'Renderizá cómo quedarían las bases verdes decoradas con las piezas de cada set y pensá en más opciones',
  description: 'Las dos placas verdes del escritorio (la de los mechas y la de la pileta) decoradas solo con las piezas del set 40725 Cherry Blossoms: seis cerezos con flores rosas y blancas, tres atrás de los mechas y tres en fila sobre el borde derecho de la placa de la pileta, con canteros de flores, hojas y pétalos al pie y dos arbustos floridos adelante.',
  donors: ['40725-1'],
};

const RB = 'Reddish Brown';
// Combinaciones de flor (abajo) y corona de pétalos (arriba) de cada rama.
const BLOSSOMS = [['Bright Pink', 'White'], ['Dark Pink', 'Bright Pink'], ['Dark Red', 'White'], ['Bright Pink', 'Bright Pink'], ['Dark Pink', 'White']];
// Árboles: [x, z, ramas del piso de arriba]
const TREES = [[3, 28, 4], [15, 27, 2], [29, 29, 4], [93, 28, 4], [93, 16, 2], [93, 4, 4]];
const BUSHES = [[1, 2, 'White'], [31, 2, 'Bright Pink']];
// Minifiguras de prueba: adelante de los mechas, entre ellos, entre los cerezos
// y en la placa de la pileta (los canteros no las tapan).
const PEOPLE = [
  [4, TOP, 4], [10, TOP, 5], [17, TOP, 4], [24, TOP, 5], [17, TOP, 11], [19, TOP, 19, 'E'], [8, TOP, 29], [21, TOP, 24],
  [69, TOP, 5], [79, TOP, 6], [86, TOP, 12], [90, TOP, 22, 'E'], [84, TOP, 3],
];

export default function build(m, h) {
  const stock = escritorio(m, h, '40725-1');
  let k = 0;
  const blossom = (holder, si) => {
    const [flower, shell] = BLOSSOMS[k++ % BLOSSOMS.length];
    const br = barInto(m, holder, si, '65578', 'Dark Red');
    const fl = m.onStud(br, 0, '24866', flower, { center: true });
    m.onStud(fl, 0, '39262', shell, { center: true });
  };
  // Ladrillo 1x1 con studs a los costados, girado medio cuarto de vuelta sobre su stud.
  const node45 = (x, y, z) => {
    const c = Math.SQRT1_2;
    return m.addRaw('4733', RB, [c, 0, c, 0, 1, 0, -c, 0, c, x * 20 + 10, -y * 8 - 24, z * 20 + 10]);
  };
  // Cerezo: tronco de plates redondas, un nudo con 4 ramas, un separador y otro
  // nudo girado con 4 (o 2) ramas más; arriba, una flor con su corona.
  const cerezo = (x, z, upper) => {
    let y = TOP;
    for (let i = 0; i < 3; i++) centered(m, '85861', RB, x, y++, z);
    const n1 = m.add('4733', RB, x, y, z);
    y += 3;
    for (const si of sideStuds(m, n1)) blossom(n1, si);
    centered(m, '85861', RB, x, y++, z);
    const n2 = node45(x, y, z);
    const s2 = sideStuds(m, n2);
    for (const si of upper === 4 ? s2 : [s2[0], s2[2]]) blossom(n2, si);
    const [flower, shell] = BLOSSOMS[k++ % BLOSSOMS.length];
    const fl = m.onStud(n2, topStud(m, n2), '24866', flower, { center: true });
    m.onStud(fl, 0, '39262', shell, { center: true });
  };
  // Arbusto florido: cono marrón, ladrillo 1x1 con studs a los costados y una
  // corona de pétalos en cada stud.
  const arbusto = (x, z, color) => {
    centered(m, '59900', RB, x, TOP, z);
    const b = m.add('4733', RB, x, TOP + 3, z);
    for (const si of sideStuds(m, b)) m.onStud(b, si, '39262', color, { center: true });
    m.onStud(b, topStud(m, b), '39262', color, { center: true });
  };

  m.step('Cerezos atrás de los mechas', 'Tres plates redondas marrones de tronco, un ladrillo 1x1 con studs a los costados y cuatro ramas; otra plate redonda, el segundo ladrillo girado medio cuarto de vuelta (va sobre un solo stud y gira) con sus ramas, y una flor arriba. Cada rama es una barra inclinada roja oscura metida en el stud hueco, con una flor y una corona de pétalos.');
  for (const [x, z, up] of TREES.slice(0, 3)) cerezo(x, z, up);
  m.step('Cerezos en el borde derecho de la pileta', 'Los mismos cerezos, en fila sobre el borde derecho de la placa: uno atrás, otro al lado de la plaza beige y otro adelante.');
  for (const [x, z, up] of TREES.slice(3)) cerezo(x, z, up);
  m.step('Arbustos floridos', 'Un cono marrón, un ladrillo 1x1 con studs a los costados y una corona de pétalos en cada stud, en las dos esquinas de adelante de la placa de los mechas.');
  for (const [x, z, color] of BUSHES) arbusto(x, z, color);

  // Canteros: lo que queda de flores, coronas, hojas y pétalos, alrededor de
  // cada tronco. Primero las flores pegadas al tronco, las coronas en las
  // esquinas, después más flores, hojas y pétalos caídos; lo que no entra sin
  // chocar se saca y queda en la caja.
  m.step('Canteros al pie de los cerezos', 'Flores, coronas de pétalos, hojas verdes y pétalos sueltos en los studs alrededor de cada tronco.');
  const from = m.placements.length;
  const pool = (part, colors) => colors.flatMap((c) => Array.from({ length: stock.left(part, c) }, () => [part, c]));
  const mixColors = (list) => { const r = rand(5); return list.map((x) => [r(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]); };
  const flowers = mixColors(pool('24866', ['Bright Pink', 'Dark Pink', 'Dark Red']));
  const shells = mixColors(pool('39262', ['White', 'Bright Pink']));
  const leaves = pool('32607', ['Lime']);
  const swirls = mixColors(pool('15470', ['White', 'Bright Pink']));
  const busy = new Set(PEOPLE.flatMap(([x, , z, f = 'S']) => (f === 'E' || f === 'W' ? [[x, z], [x, z + 1]] : [[x, z], [x + 1, z]]).map(([a, b]) => `${a},${b}`)));
  const slots = TREES.map(([cx, cz]) => {
    const s = { near: [], corner: [], cross: [], side: [], diag: [] };
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      if (!dx && !dz) continue;
      const x = cx + dx, z = cz + dz;
      if (x < 0 || x > 95 || z < 1 || z > 31 || (x > 31 && x < 64) || busy.has(`${x},${z}`)) continue;
      const ax = Math.abs(dx), az = Math.abs(dz);
      const kind = ax === 2 && az === 2 ? 'corner' : !dx || !dz ? (ax + az === 1 ? 'near' : 'cross') : ax === 1 && az === 1 ? 'diag' : 'side';
      s[kind].push([x, z, dx, dz]);
    }
    return s;
  });
  const put = (kind, list, part) => {
    let placed = true;
    while (list.length && placed) {
      placed = false;
      for (const s of slots) {
        if (!list.length) break;
        const spot = s[kind].shift();
        if (!spot) continue;
        const [x, z, dx, dz] = spot;
        const [, color] = list.shift();
        // Las hojas miran hacia afuera del tronco.
        const turn = part === '32607' ? -Math.PI / 4 - Math.atan2(dz, dx) : (x * 1.7 + z) % 6.28;
        centered(m, part, color, x, TOP, z, { turn });
        placed = true;
      }
    }
  };
  put('near', flowers, '24866');
  put('corner', shells, '39262');
  put('cross', flowers, '24866');
  put('cross', swirls, '15470');
  put('side', leaves, '32607');
  put('diag', leaves, '32607');
  put('side', flowers, '24866');
  put('side', swirls, '15470');
  put('diag', flowers, '24866');
  // Las hojas que no entraron en los canteros van de a una cada dos studs,
  // como pasto alto, en los bordes: atrás de la placa de los mechas y entre los
  // cerezos del borde derecho.
  let sacadas = prune(m, from);
  const edgeLeaves = pool('32607', ['Lime']);
  const edge = [];
  for (let x = 6; x <= 26; x += 2) edge.push([x, 31, 0, 1]);
  for (const z of [7, 9, 11, 13, 19, 21, 23, 25]) edge.push([95, z, 1, 0]);
  for (const [x, z, dx, dz] of edge) {
    if (!edgeLeaves.length) break;
    if (busy.has(`${x},${z}`)) continue;
    const [, color] = edgeLeaves.shift();
    centered(m, '32607', color, x, TOP, z, { turn: -Math.PI / 4 - Math.atan2(dz, dx) });
  }
  sacadas += prune(m, from);
  if (sacadas) console.log(`Canteros: ${sacadas} pieza(s) no entraban y quedan en la caja`);

  gente(m, PEOPLE);
  informe(stock, 'Cerezos (40725)');
}
