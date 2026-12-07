// La pagoda de tres techos, en la esquina de adelante a la izquierda. Los
// techos son las doce esquinas curvas y los dieciséis aleros curvos del Bounty:
// 9×9, 7×7 y 6×6. Cada techo es un anillo: sus studs quedan en el borde de
// adentro y el resto cuelga un plate hacia afuera.
import { C, G } from './comun.mjs';
import { cellsOf } from '../../lib/stock.mjs';

// Colores para rellenos que no se ven (o casi): primero los que más sobran.
const FILL = [C.roof, C.stone, C.dark, C.wood, C.pale, C.ground, C.floor, C.wall, C.red];
// Tiles del borde, abajo de los aleros: se ven apenas, como una línea oscura.
const TILE = [C.roof, C.dark, C.stone, C.wood, C.wall, C.pale, C.ground, C.floor, C.red];

export const pagodaOrder = [
  'Pagoda: planta baja', 'Pagoda: ventanas de la planta baja', 'Pagoda: cierre de la planta baja', 'Pagoda: primer techo',
  'Pagoda: segundo piso', 'Pagoda: segundo techo', 'Pagoda: tercer piso', 'Pagoda: tercer techo', 'Pagoda: remate dorado',
];

// Anillo de techo de n×n (n = 9, 7 o 6) con su esquina suroeste en (x0, z0).
// Los aleros van de a uno por celda entre esquina y esquina.
function ring(m, x0, y, z0, n, edgeColor) {
  const k = n - 3;
  const out = [
    m.add('73682', C.roof, x0, y, z0, { rot: 0 }),
    m.add('73682', C.roof, x0, y, z0 + k, { rot: 1 }),
    m.add('73682', C.roof, x0 + k, y, z0 + k, { rot: 2 }),
    m.add('73682', C.roof, x0 + k, y, z0, { rot: 3 }),
  ];
  for (let i = 3; i < k; i++) {
    const c = typeof edgeColor === 'function' ? edgeColor(i - 3) : edgeColor;
    out.push(
      m.add('70681', c, x0 + i, y, z0, { rot: 0 }), // frente
      m.add('70681', c, x0 + i, y, z0 + k, { rot: 2 }), // fondo
      m.add('70681', c, x0, y, z0 + i, { rot: 1 }), // oeste
      m.add('70681', c, x0 + k, y, z0 + i, { rot: 3 }), // este
    );
  }
  return out;
}

// (x0, z0): esquina suroeste del primer techo (9×9).
export function pagoda(m, { rect }, stock, x0 = 0, z0 = -32) {
  const bx = x0 + 1, bz = z0 + 1; // planta baja de 7×7
  const at = (dx, dz) => [bx + dx, bz + dz];

  m.step('Pagoda: planta baja', 'Cuatro columnas en las esquinas y una al medio de cada cara (los ladrillos altos de 1×1). Entre columna y columna, un tronco claro.');
  const pillars = [[0, 0], [6, 0], [0, 6], [6, 6], [3, 0], [3, 6], [0, 3], [6, 3]];
  pillars.forEach(([dx, dz], i) => {
    const [x, z] = at(dx, dz);
    m.add('14716', i < 6 ? C.dark : C.wood, x, G, z);
  });
  // troncos de la primera hilada: dos por cara, a cada lado de la columna del medio
  const faceLogs = (y) => {
    for (const dx of [1, 4]) {
      m.add('30136', C.log, bx + dx, y, bz);
      m.add('30136', C.log, bx + dx, y, bz + 6);
      m.add('30136', C.log, bx, y, bz + dx, { rot: 1 });
      m.add('30136', C.log, bx + 6, y, bz + dx, { rot: 1 });
    }
  };
  faceLogs(G);

  m.step('Pagoda: ventanas de la planta baja', 'Dos ventanas por cara, con la celosía dorada mirando hacia afuera. Las de atrás van sin celosía.');
  const win = (x, z, face, lattice, color = C.dark) => {
    const f = m.add('60592', color, x, G + 3, z, { face });
    if (lattice) m.addRaw('38320', C.gold, f.matrix, { on: f });
  };
  for (const dx of [1, 4]) {
    win(bx + dx, bz, 'S', true);
    win(bx, bz + dx, 'W', true);
    win(bx + 6, bz + dx, 'E', true);
    win(bx + dx, bz + 6, 'N', false, C.roof);
  }

  // Cada techo cuelga un plate por debajo de sus studs: lo que queda abajo del
  // alero termina en tiles lisos (si tuviera studs, el alero los aplastaría).
  const edge = (x, z, n) => cellsOf(x, z, n, n, (i, j) => i > x && i < x + n - 1 && j > z && j < z + n - 1);
  const fill = (colors, x, z, w, d, y, opts = {}) => {
    const cells = cellsOf(x, z, w, d);
    stock.pack(opts.kind || 'plate', colors, cells, y, opts);
    if (cells.size) throw new Error(`Pagoda: faltan piezas para cubrir ${[...cells].join(' ')} en y ${y}`);
  };
  const ringTiles = (x, z, n, y) => {
    const cells = edge(x, z, n);
    stock.pack('tile', TILE, cells, y);
    if (cells.size) throw new Error(`Pagoda: faltan tiles para ${[...cells].join(' ')} en y ${y}`);
  };

  m.step('Pagoda: cierre de la planta baja', 'Otra hilada de troncos con un ladrillo oscuro arriba de cada columna. Encima, placas de 7×7; en el borde, una vuelta de tiles lisos y, al medio, dos capas de 5×5: ahí se apoya el primer techo.');
  faceLogs(G + 9);
  for (const [dx, dz] of pillars) m.add('3005', C.dark, bx + dx, G + 9, bz + dz);
  fill([C.roof, C.dark, C.wood, C.stone], bx, bz, 7, 7, 14);
  ringTiles(bx, bz, 7, 15);
  fill(FILL, bx + 1, bz + 1, 5, 5, 15, { order: 'zx' });
  fill(FILL, bx + 1, bz + 1, 5, 5, 16);

  m.step('Pagoda: primer techo', 'Cuatro esquinas curvas y doce aleros: cada pieza encastra por el stud de su punta de adentro y cuelga hacia afuera, apoyada en los tiles. El hueco del medio se tapa con dos placas de 3×3.');
  ring(m, x0, 17, z0, 9, C.roof);
  rect('plate', C.roof, x0 + 3, 17, z0 + 3, 3, 3);
  rect('plate', C.roof, x0 + 3, 18, z0 + 3, 3, 3);

  m.step('Pagoda: segundo piso', 'Un cuadrado de 5×5: columnas oscuras en las esquinas y, en cada cara, un tronco y un ladrillo claro, alternados de una hilada a la otra. Arriba, placas de 5×5, tiles en el borde y placas de 3×3 al medio.');
  const sx = x0 + 2, sz = z0 + 2;
  for (const y of [19, 22]) {
    for (const [dx, dz] of [[0, 0], [4, 0], [0, 4], [4, 4]]) m.add('3005', C.dark, sx + dx, y, sz + dz);
    const f = y === 22; // la segunda hilada da vuelta el orden: así se traban las juntas
    m.add('30136', C.log, sx + (f ? 2 : 1), y, sz);
    m.add('3005', C.floor, sx + (f ? 1 : 3), y, sz);
    m.add('30136', C.log, sx + (f ? 1 : 2), y, sz + 4);
    m.add('3005', C.floor, sx + (f ? 3 : 1), y, sz + 4);
    m.add('30136', C.log, sx, y, sz + (f ? 2 : 1), { rot: 1 });
    m.add('3005', C.floor, sx, y, sz + (f ? 1 : 3));
    m.add('30136', C.log, sx + 4, y, sz + (f ? 1 : 2), { rot: 1 });
    m.add('3005', C.floor, sx + 4, y, sz + (f ? 3 : 1));
  }
  fill([C.roof, C.dark, C.stone, C.wood], sx, sz, 5, 5, 25);
  ringTiles(sx, sz, 5, 26);
  fill(FILL, sx + 1, sz + 1, 3, 3, 26);
  fill(FILL, sx + 1, sz + 1, 3, 3, 27, { order: 'zx' });

  m.step('Pagoda: segundo techo', 'Cuatro esquinas curvas y un alero marrón al medio de cada lado. El agujero del medio lleva dos placas de 1×1.');
  ring(m, x0 + 1, 28, z0 + 1, 7, C.wood);
  fill(FILL, x0 + 4, z0 + 4, 1, 1, 28);
  fill(FILL, x0 + 4, z0 + 4, 1, 1, 29);

  m.step('Pagoda: tercer piso', 'Va corrido medio stud: se apoya en la placa redonda de un solo stud. Encima, una placa de 4×4 y un cuadrado de ladrillos; arriba, otra placa de 4×4, tiles en el borde y dos placas de 2×2 al medio.');
  // El tercer techo (6×6) es par y el segundo (7×7) impar: la placa redonda con
  // un stud al centro corre todo medio stud en x y en z.
  m.add('18674', C.stone, x0 + 3, 30, z0 + 3);
  const tx = x0 + 2.5, tz = z0 + 2.5;
  fill([C.wood, C.wall, C.dark, C.roof, C.stone, C.pale, C.ground, C.floor, C.red], tx, tz, 4, 4, 31, { sizes: ['4x4'] });
  for (const y of [32, 35]) {
    // molinete: en cada cara un tronco y un ladrillo de 1×1; la segunda hilada gira al revés
    const f = y === 35;
    const put = (part, x, z, rot = 0) => m.add(part, part === '3005' ? C.dark : C.log, tx + x, y, tz + z, { rot });
    if (!f) {
      put('30136', 0, 0, 1); put('3005', 0, 2);
      put('30136', 0, 3); put('3005', 2, 3);
      put('30136', 3, 2, 1); put('3005', 3, 1);
      put('30136', 2, 0); put('3005', 1, 0);
    } else {
      put('3005', 0, 0); put('30136', 0, 1, 1);
      put('3005', 0, 3); put('30136', 1, 3);
      put('3005', 3, 3); put('30136', 3, 1, 1);
      put('3005', 3, 0); put('30136', 1, 0);
    }
  }
  fill([C.wall, C.wood, C.dark, C.roof, C.stone, C.pale, C.ground, C.floor, C.red], tx, tz, 4, 4, 38);
  ringTiles(tx, tz, 4, 39);
  fill(FILL, tx + 1, tz + 1, 2, 2, 39);
  fill(FILL, tx + 1, tz + 1, 2, 2, 40, { order: 'zx' });

  m.step('Pagoda: tercer techo', 'Las últimas cuatro esquinas curvas, encontradas en el medio.');
  ring(m, x0 + 1.5, 41, z0 + 1.5, 6, C.roof);

  m.step('Pagoda: remate dorado', 'Un ladrillo redondo negro, la placa redonda de un stud y el cono dorado.');
  m.add('3941', C.roof, tx + 1, 43, tz + 1);
  m.add('18674', C.pale, tx + 1, 46, tz + 1);
  m.add('59900', C.gold, tx + 1.5, 47, tz + 1.5);
}
