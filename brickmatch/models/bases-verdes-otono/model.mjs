// Opción 4 para las bases verdes: jardín de otoño con las piezas del set 11372
// Autumn Cottage Garden. Del set salen dos árboles de hojas rojas, naranjas y
// amarillas, un estanque oscuro rodeado de rocas, un camino de piedras gris
// oscuro, una vereda de baldosas hasta la plaza, canteros de madera con
// flores, macetas, helechos, hojas caídas y los animalitos (ardilla, dos
// pájaros y la rana). La casita (paredes, ventanas, techo) queda en la caja.
//
// Piezas nuevas que la librería 3D no trae y se dibujan con otra parecida (ver
// lib/palette.mjs): las hojas apiladas 5058 se ven como la hoja 6x5 y el tile
// medio círculo 5520 como el tile 1x2 de puntas redondas.
import { escritorio, centered, informe, gente, prune, quitar, rand, TOP } from '../bases-verdes/comun.mjs';
import { cellsOf } from '../../lib/stock.mjs';
import { topStud, barInto } from '../bases-verdes/ramas.mjs';
import { rotY } from '../../lib/builder.mjs';

export const meta = {
  order: 12,
  title: 'Bases verdes: jardín de otoño (11372)',
  prompt: 'Renderizá cómo quedarían las bases verdes decoradas con las piezas de cada set y pensá en más opciones',
  description: 'Las dos placas verdes del escritorio decoradas solo con las piezas del set 11372 Autumn Cottage Garden: un arce rojo y un árbol de otoño, un estanque oscuro con rocas y una rana, un camino de piedras entre los mechas con macetas, una vereda de baldosas hasta la plaza, canteros de madera con flores, helechos, hojas caídas, una ardilla y dos pájaros.',
  donors: ['11372-1'],
};

const RB = 'Reddish Brown', DBG = 'Dark Bluish Gray', DB = 'Dark Brown';
const PEOPLE = [
  [5, TOP, 5], [11, TOP, 4], [22, TOP, 5], [25, TOP, 8], [13, TOP, 10], [21, TOP, 16], [14, TOP, 20], [23, TOP, 23],
  [70, TOP, 8], [76, TOP, 12], [79, TOP, 17], [86, TOP, 15], [88, TOP, 10],
];

export default function build(m, h) {
  const stock = escritorio(m, h, '11372-1');
  const pick = (part, colors) => colors.flatMap((c) => Array.from({ length: stock.left(part, c) }, () => c));
  const shuffle = (list, seed) => { const r = rand(seed); return list.map((x) => [r(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]); };
  const cells = (...segs) => {
    const s = new Set();
    for (const [x0, x1, z0, z1] of segs) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) s.add(`${x},${z}`);
    return s;
  };

  // ------------------------------------------------------------ estanque (A)
  m.step('Estanque: fondo negro', 'Una plate negra 6x16 atrás del mecha oscuro, de x 2 a 17 y de z 25 a 30.');
  m.add('3027', 'Black', 2, TOP, 25);
  m.step('Estanque: nenúfares, rana y agua', 'En cuatro studs, una plate negra 1x1 y arriba una plate redonda 1x1 con hojas verdes (los nenúfares, que quedan apoyados sobre el agua); la rana va sentada sobre uno. El resto, baldosas azul oscuro transparente.');
  const pads = [[4, 27], [9, 27], [12, 29], [15, 29]];
  pads.forEach(([x, z], i) => {
    m.add('3024', 'Black', x, TOP + 1, z);
    centered(m, '32607', i < 3 ? 'Bright Green' : 'Lime', x, TOP + 2, z, { turn: i * 1.1 });
  });
  centered(m, '33320', 'Olive Green', 12, TOP + 3, 29, { turn: Math.PI * 0.85 });
  const water = cellsOf(2, 25, 16, 6, (x, z) => pads.some(([a, b]) => a === x && b === z));
  stock.pack('tile', ['Trans-Dark Blue'], water, TOP + 1, { sizes: ['1x4', '1x2'] });
  if (water.size) console.warn(`Estanque: quedan ${water.size} studs sin agua`);

  // Rocas: plate 1x2 con garras de roca. El origen está entre los dos studs y
  // las garras salen hacia -z; dir es hacia dónde miran las garras.
  const rockDef = m.partDef('27261');
  const rockBox = m.localBox(rockDef);
  const roca = (x, z, dir) => {
    const k = { S: 0, W: 1, N: 2, E: 3 }[dir];
    const M = rotY(k);
    const along = k % 2 === 0;
    M[9] = along ? (x + 1) * 20 : x * 20 + 10;
    M[10] = -TOP * 8 - rockBox.max[1];
    M[11] = along ? z * 20 + 10 : (z + 1) * 20;
    return m.addRaw('27261', DB, M);
  };
  m.step('Rocas del estanque', 'Plates 1x2 con rocas marrón oscuro por delante y a la derecha del agua, con las rocas hacia afuera.');
  for (let x = 2; x <= 16; x += 2) roca(x, 24, 'S');
  for (const z of [25, 27, 29]) roca(18, z, 'E');

  // ---------------------------------------------------- camino de piedras (A)
  const twos = [...pick('5520', [DBG]).map((c) => ['5520', c]), ...pick('1126', [DBG]).map((c) => ['1126', c]), ...pick('99563', [DBG]).map((c) => ['99563', c])];
  const ones = pick('25269', [DBG]).map((c) => ['25269', c]);
  // Piedras salteadas: baldosas 1x2 en cualquier sentido y cuartos de círculo
  // donde queda un solo stud; un poco de pasto entre medio.
  const cobbles = (set, seed, gap = 0.18) => {
    const r = rand(seed);
    const keys = [...set].map((k) => k.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const used = new Set();
    for (const [x, z] of keys) {
      const k = `${x},${z}`;
      if (used.has(k)) continue;
      used.add(k);
      if (r() < gap) continue;
      let done = false;
      for (const [dx, dz] of r() < 0.5 ? [[1, 0], [0, 1]] : [[0, 1], [1, 0]]) {
        const k2 = `${x + dx},${z + dz}`;
        if (!set.has(k2) || used.has(k2) || !twos.length) continue;
        const [part, color] = twos.shift();
        m.add(part, color, x, TOP, z, { rot: dx ? 0 : 1 });
        used.add(k2);
        done = true;
        break;
      }
      if (!done && ones.length) {
        const [part, color] = ones.shift();
        m.add(part, color, x, TOP, z, { rot: Math.floor(r() * 4) });
      }
    }
  };
  m.step('Camino de piedras', 'Baldosas gris oscuro de puntas redondas, de medio círculo, lingotes y cuartos de círculo, salteadas con pasto entre medio: desde el borde de adelante, entre los mechas, hasta el estanque.');
  cobbles(cells([16, 18, 1, 10], [17, 19, 11, 14], [18, 20, 15, 23]), 11);

  // ------------------------------------------------------------ arce rojo (A)
  // Como los árboles LEGO: un racimo de hojas, un separador redondo sobre su
  // stud del medio, otro racimo girado, y así.
  const spacers = pick('6141', [DB]).map((c) => ['6141', c]);
  const copa = (top, studIndex, leaves, seed) => {
    const r = rand(seed);
    let base = top, si = studIndex;
    const out = [];
    for (let i = 0; i < leaves.length; i++) {
      const [part, color] = leaves[i];
      const leaf = m.onStud(base, si, part, color, { center: true, twist: Math.floor(r() * 4) });
      out.push(leaf);
      if (i === leaves.length - 1 || !spacers.length) break;
      const [sp, sc] = spacers.shift();
      base = m.onStud(leaf, topStud(m, leaf), sp, sc, { center: true });
      si = topStud(m, base);
    }
    return out;
  };
  m.step('Arce rojo: tronco', 'Un ladrillo 2x2 marrón y cuatro ladrillos esquina 2x2 marrones, cada uno girado, en la esquina de atrás de la placa de los mechas, entre las piedras ovaladas.');
  let y = TOP;
  let trunk = m.add('3003', RB, 27, y, 27);
  y += 3;
  for (let i = 0; i < 4; i++) { trunk = m.add('2357', RB, 27, y, 27, { rot: i % 4 }); y += 3; }
  m.step('Arce rojo: copa', 'Seis racimos de hojas rojo anaranjado, cada uno girado, con una plate redonda 1x1 marrón oscuro de separador entre uno y otro.');
  const maple = copa(trunk, topStud(m, trunk), Array.from({ length: 6 }, () => ['5058', 'Reddish Orange']), 5);

  // --------------------------------------------------- árbol de otoño (C2)
  m.step('Árbol de otoño: tronco', 'Tres ladrillos 2x2 marrones en la esquina de atrás de la placa de la pileta.');
  y = TOP;
  let trunk2;
  for (let i = 0; i < 3 && stock.left('3003', RB); i++) { trunk2 = m.add('3003', RB, 91, y, 26); y += 3; }
  m.step('Árbol de otoño: copa', 'Cuatro racimos de hojas rojo anaranjado con separadores marrón oscuro y, arriba de todo, una hoja 4x3 amarilla.');
  const autumn = copa(trunk2, topStud(m, trunk2), [...Array.from({ length: 4 }, () => ['5058', 'Reddish Orange']), ['2423', 'Yellow']], 8);

  m.step('Flores y pájaros en los árboles', 'Flores 1x1 rojo oscuro en los studs libres del arce y naranja claro y hojas amarillas en el otro árbol. Un pájaro arriba de cada árbol.');
  const treeFrom = m.placements.length;
  const birdOn = (leaves, part, color) => {
    const leaf = leaves[leaves.length - 1];
    const studs = m.studsOf(leaf).map((s, i) => [s, i]).filter(([s, i]) => s.axis[1] < -0.99 && i !== topStud(m, leaf));
    if (studs.length) m.onStud(leaf, studs[0][1], part, color, { center: true, twist: 1 });
  };
  birdOn(maple, '41835pr0004', 'Dark Tan');
  birdOn(autumn, '41835pr0005', 'Sand Blue');
  const decorate = (leaves, pool) => {
    leaves.forEach((l, li) => {
      const last = li === leaves.length - 1;
      m.studsOf(l).forEach((s, i) => {
        if (s.axis[1] > -0.99 || (i === topStud(m, l) && !last) || !pool.length) return;
        const [part, color] = pool.shift();
        m.onStud(l, i, part, color, { center: true, twist: i % 4 });
      });
    });
  };
  decorate(maple, shuffle(pick('24866', ['Dark Red']).map((c) => ['24866', c]), 3));
  decorate(autumn, shuffle([...pick('24866', ['Bright Light Orange']).map((c) => ['24866', c]), ...pick('32607', ['Yellow', 'Bright Light Orange']).map((c) => ['32607', c])], 4));
  const flojas = prune(m, treeFrom);
  if (flojas) console.log(`Árboles: ${flojas} flor(es) no entraban`);

  // ------------------------------------------------------------- vereda (C2)
  m.step('Vereda hasta la plaza', 'Baldosas 2x4 gris oscuro, cuatro de ancho, desde el borde de adelante hasta casi la plaza, con baldosas 1x8 gris oscuro de borde a los dos lados.');
  for (let z = 1; z <= 15; z += 2) m.add('87079', DBG, 79, TOP, z);
  for (const x of [78, 83]) for (const z of [1, 9]) m.add('4162', DBG, x, TOP, z, { rot: 1 });
  m.step('Camino al árbol', 'Más piedras salteadas desde la vereda hasta el árbol de otoño, por el costado de la plaza.');
  cobbles(cells([84, 89, 12, 13], [90, 92, 12, 23]), 23);

  // ---------------------------------------------------- canteros y macetas
  m.step('Canteros de madera', 'Marcos 4x4 marrones con hueco 2x2 a los dos lados de la vereda. En el hueco, una plate 2x2 con stud al medio y una flor; en las esquinas del marco, hojas verde oscuro y en el medio, flores.');
  const beds = [[69, 2], [74, 2], [84, 2], [89, 2], [84, 7]];
  const centerFlowers = shuffle([...pick('5904', ['Orange']).map((c) => ['5904', c]), ...pick('4367', ['Lavender']).map((c) => ['4367', c])], 6);
  const flowerOn = (holder) => {
    if (!centerFlowers.length) return;
    const [part, color] = centerFlowers.shift();
    if (part === '4367') barInto(m, holder, topStud(m, holder), part, color);
    else m.onStud(holder, topStud(m, holder), part, color, { center: true });
  };
  const jumpers = pick('87580', [DBG, 'Black']);
  const bedFrom = m.placements.length;
  const hedge = pick('32607', ['Dark Green']).map((c) => ['32607', c]);
  for (const [x, z] of beds) {
    if (!stock.left('64799', RB)) break;
    m.add('64799', RB, x, TOP, z);
    if (jumpers.length) flowerOn(m.add('87580', jumpers.shift(), x + 1, TOP, z + 1));
    for (const [cx, cz] of [[x, z], [x + 3, z], [x, z + 3], [x + 3, z + 3]]) {
      if (!hedge.length) break;
      const [part, color] = hedge.shift();
      centered(m, part, color, cx, TOP + 1, cz, { turn: (cx + cz) * 0.7 });
    }
  }
  m.step('Macetas a los lados del camino', 'Plates redondas 2x2 marrones con stud al medio y una flor arriba, a los dos lados del camino de piedras entre los mechas.');
  for (const [x, z] of [[14, 2], [20, 2], [14, 7], [20, 8]]) {
    if (!stock.left('18674', RB)) break;
    flowerOn(m.add('18674', RB, x, TOP, z));
  }
  m.step('Calabaza', 'La calabaza junto al cantero de la derecha.');
  centered(m, '51270', 'Dark Orange', 89, TOP, 8);
  const sinLugar = prune(m, bedFrom);
  if (sinLugar) console.log(`Canteros: ${sinLugar} pieza(s) no entraban`);

  // Las minifiguras de prueba van antes de lo que se reparte por el pasto: lo
  // que les choque se saca.
  gente(m, PEOPLE);

  // ------------------------------------------- helechos, hojas caídas, ardilla
  m.step('Ardilla', 'La ardilla al pie del arce, mirando el tronco.');
  const groundFrom = m.placements.length;
  centered(m, '80679pr0001', 'Dark Orange', 30, TOP, 24, { turn: Math.PI * 0.75 });
  // Lo ocupado en el piso (en studs) para no tirar nada encima: troncos,
  // piedras ovaladas, pies de los mechas, estanque con sus rocas, plaza,
  // caminos, canteros, mesas y gente.
  const busy = new Set();
  const block = (x0, x1, z0, z1) => { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) busy.add(`${x},${z}`); };
  block(26, 29, 26, 29); block(24, 29, 24, 27); block(21, 26, 27, 30); block(29, 31, 23, 25);
  block(0, 10, 12, 18); block(24, 31, 9, 14); block(25, 31, 16, 22);
  block(0, 20, 22, 31); block(15, 21, 0, 24); block(13, 17, 10, 16);
  block(90, 93, 25, 28); block(77, 89, 17, 31); block(78, 93, 0, 23); block(64, 75, 12, 31); block(68, 77, 1, 6);
  for (const [x, , z, f] of PEOPLE) block(x - 1, x + (f === 'E' ? 1 : 2), z - 1, z + (f === 'E' ? 2 : 1));
  // Lugares libres separados entre sí (al menos un stud de pasto entre dos).
  const chosen = [];
  const spaced = (x0, x1, z0, z1, seed, gap = 2) => {
    const r = rand(seed);
    const all = [];
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if (!busy.has(`${x},${z}`)) all.push([r(), x, z]);
    const out = [];
    for (const [, x, z] of all.sort((a, b) => a[0] - b[0])) {
      if (chosen.some(([a, b]) => Math.max(Math.abs(a - x), Math.abs(b - z)) < gap)) continue;
      chosen.push([x, z]);
      out.push([x, z]);
    }
    return out;
  };
  m.step('Helechos', 'Helechos verde arena y verde oscuro en los rincones libres: adelante a la izquierda y a la derecha de los mechas, y alrededor de la placa de la pileta.');
  const ferns = [...pick('2682', ['Dark Green']), ...pick('2682', ['Sand Green'])];
  [[2, 2], [9, 9], [27, 4], [94, 30], [66, 9], [94, 19]].forEach(([x, z], i) => {
    if (ferns.length) centered(m, '2682', ferns.shift(), x, TOP, z, { turn: (i * 1.9) % 6.28 });
    block(x - 3, x + 3, z - 3, z + 3);
  });
  m.step('Matas bajas', 'Las hojas 4x3 que sobran, cada una sobre una plate redonda 1x1 marrón oscuro, como matas bajas en el pasto.');
  const mats = [...pick('2423', ['Green']), ...pick('2423', ['Dark Orange']), ...pick('2423', ['Yellow'])];
  const matPairs = [];
  [[4, 8], [94, 9], [66, 3], [94, 24], [76, 8], [86, 13]].forEach(([x, z], i) => {
    if (!mats.length || !stock.left('6141', DB)) return;
    const stem = m.add('6141', DB, x, TOP, z);
    matPairs.push([stem, m.onStud(stem, topStud(m, stem), '2423', mats.shift(), { center: true, twist: i % 4 })]);
    block(x - 2, x + 2, z - 3, z + 2);
  });
  m.step('Hojas caídas', 'Plates redondas 1x1 con hojas naranjas y rojo anaranjado sueltas en el pasto, separadas entre sí, sobre todo cerca de los árboles.');
  const fallen = shuffle(pick('32607', ['Orange', 'Reddish Orange']).map((c) => ['32607', c]), 9);
  const leafSpots = [...spaced(18, 31, 18, 31, 7), ...spaced(84, 95, 12, 31, 9), ...spaced(0, 31, 0, 21, 13, 3), ...spaced(64, 95, 0, 31, 17, 3)];
  for (const [x, z] of leafSpots) {
    if (!fallen.length) break;
    const [part, color] = fallen.shift();
    centered(m, part, color, x, TOP, z, { turn: (x * 3 + z) * 0.7 });
  }
  let sacadas = prune(m, groundFrom);
  // El tallo cuya hoja no entró se saca también (y vuelve a la caja).
  const alive = new Set(m.placements);
  sacadas += quitar(m, matPairs.filter(([stem, leaf]) => alive.has(stem) && !alive.has(leaf)).map(([stem]) => stem));
  if (sacadas) console.log(`Pasto: ${sacadas} pieza(s) no entraban y quedan en la caja`);

  informe(stock, 'Jardín de otoño (11372)');
}
