// Genera las piezas de ldraw-extra/parts: piezas del Temple Bounty (71848) que
// la librería LDraw instalada (2023) todavía no dibuja. Cada archivo es una
// aproximación con el mismo tamaño y los mismos encastres que la pieza real,
// armada con piezas oficiales o con triángulos propios.
//   node scripts/make-extra-parts.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'ldraw-extra', 'parts');
fs.mkdirSync(dir, { recursive: true });

const head = (name, title) => [
  `0 ${title}`,
  `0 Name: ${name}.dat`,
  '0 Author: BrickMatch (aproximación)',
  '0 !LDRAW_ORG Unofficial_Part',
  '0 BFC NOCERTIFY',
  '',
];
const write = (name, title, body) => {
  fs.writeFileSync(path.join(dir, `${name}.dat`), [...head(name, title), ...body, ''].join('\n'));
  console.log(`${name}.dat  ${title}`);
};
const f = (n) => +n.toFixed(3);
const ref = (x, y, z, m, file) => `1 16 ${f(x)} ${f(y)} ${f(z)} ${m.map(f).join(' ')} ${file}`;
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const ROT = [0, 0, 1, 0, 1, 0, -1, 0, 0]; // +X local → -Z (cuarto de vuelta)

// Plate 3 x 3 Corner (77844): una L de 1 de ancho con brazos de 3.
// Origen en la celda de la esquina; un brazo va hacia +X y el otro hacia +Z.
write('bm77844', 'Plate 3 x 3 Corner (Bounty, aproximada)', [
  ref(20, 0, 0, I, '3623.dat'),
  ref(0, 0, 30, ROT, '3023.dat'),
]);

// Brick Curved 2 x 6 Inverted (6806): dos curvas invertidas de 6 x 1 juntas.
write('bm6806', 'Brick Curved 2 x 6 Inverted (Bounty, aproximada)', [
  ref(-10, 0, 0, I, '42023.dat'),
  ref(10, 0, 0, I, '42023.dat'),
]);

// Brick Arch 1 x 5 x 3 1/3 Curved Top (5845): el arco 1 x 6 de curva alta,
// achicado a 5 de largo. Arriba no lleva nada (sus studs quedan corridos).
write('bm5845', 'Brick Arch 1 x 5 x 3 1/3 Curved Top (Bounty, aproximada)', [
  ref(0, 0, -8.333, [1, 0, 0, 0, 1, 0, 0, 0, 5 / 6], '6060.dat'),
]);

// Velas impresas del Bounty: la vela trapezoidal de 15 x 28 escalada a cada medida.
// Es una lámina en el plano X = 0 que cuelga desde Y = 0 hacia abajo.
const sail = (name, w, h, title) => write(name, title, [ref(0, 34 * h / 28, 19 * w / 15, [1, 0, 0, 0, h / 28, 0, 0, 0, w / 15], '36069a.dat')]);
sail('bm113944', 17, 28, 'Sail 17 x 28 Tattered (Bounty, aproximada)');
sail('bm113945', 12, 16, 'Sail 12 x 16 Tattered (Bounty, aproximada)');
sail('bm113947', 13, 13, 'Sail 13 x 13 Tattered (Bounty, aproximada)');

// Brick Curved, Internal Double, 3 x 3 Corner (73682): la esquina de los aleros
// curvos (70681). El stud va en la celda de adentro (origen); hacia -X y -Z la
// curva baja 2/3 de ladrillo y cuelga 1 plate más que la celda del stud, igual
// que el alero recto. Se arma con triángulos: superficie h = perfil(max(u, v)).
{
  const lines = [];
  const top = (t) => (t <= 0 ? 0 : 16 * Math.pow(Math.min(t, 40) / 40, 1.6)); // altura (Y hacia abajo)
  const bottom = (t) => (t <= 0 ? 16 : 24);
  const N = 12, lo = -50, hi = 10, step = (hi - lo) / N;
  const T = (x, z) => Math.max(-10 - x, -10 - z, 0);
  const P = (x, y, z) => `${f(x)} ${f(y)} ${f(z)}`;
  const quad = (a, b, c, d) => lines.push(`4 16 ${a} ${b} ${c} ${d}`);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x0 = lo + i * step, x1 = x0 + step, z0 = lo + j * step, z1 = z0 + step;
      // arriba (mirando hacia -Y) y abajo
      quad(P(x0, top(T(x0, z0)), z0), P(x0, top(T(x0, z1)), z1), P(x1, top(T(x1, z1)), z1), P(x1, top(T(x1, z0)), z0));
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, b = bottom(T(cx, cz));
      if (cx > -10 && cz > -10) continue; // celda del stud: abajo lleva el hueco (más abajo)
      quad(P(x0, b, z0), P(x1, b, z0), P(x1, b, z1), P(x0, b, z1));
    }
  }
  // Abajo de la celda del stud, el hueco donde entra el stud de la pieza de abajo
  // (como en el alero 70681): un marco de 4 de ancho y un hueco de 12 x 12.
  const S = [[-10, -10, -6, -6], [10, -10, 6, -6], [10, 10, 6, 6], [-10, 10, -6, 6]];
  for (let k = 0; k < 4; k++) {
    const [ax, az, ix, iz] = S[k], [bx, bz, jx, jz] = S[(k + 1) % 4];
    quad(P(ax, 16, az), P(bx, 16, bz), P(jx, 16, jz), P(ix, 16, iz));
    quad(P(ix, 16, iz), P(jx, 16, jz), P(jx, 4, jz), P(ix, 4, iz));
  }
  quad(P(-6, 4, -6), P(6, 4, -6), P(6, 4, 6), P(-6, 4, 6));
  // costados: los cuatro bordes del cuadrado de 3 x 3
  for (let i = 0; i < N; i++) {
    const a = lo + i * step, c = a + step;
    for (const [fix, alongX] of [[lo, true], [hi, true], [lo, false], [hi, false]]) {
      const pt = (s, yfun) => (alongX ? [s, yfun(T(s, fix)), fix] : [fix, yfun(T(fix, s)), s]);
      const p1 = pt(a, top), p2 = pt(c, top), p3 = pt(c, (t) => bottom(t)), p4 = pt(a, (t) => bottom(t));
      quad(P(...p1), P(...p2), P(...p3), P(...p4));
    }
  }
  lines.push(ref(0, 0, 0, I, 'stud.dat'));
  write('bm73682', 'Brick Curved Internal Double 3 x 3 Corner (Bounty, aproximada)', lines);
}
