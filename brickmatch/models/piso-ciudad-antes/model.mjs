// Piso de la ciudad multiverso tal como está hoy (fotos del 26/11 y del 1/12):
// las mismas placas base, la calle gris, la pileta, la plaza beige y la placa
// gris de adelante. Sirve para comparar con el piso mejorado (piso-ciudad).
// Medidas aproximadas (±1 stud). Los mechas, el buggy, el puesto de comida, las
// mesas, el banco y el edificio gris van como siluetas de vidrio; el Daily
// Bugle y las minifiguras no están.
import { C, TOP, DX, placas, pasilloBeige, objetos } from '../piso-ciudad/placas.mjs';

export const meta = {
  order: 6,
  title: 'Piso de la ciudad (antes)',
  prompt: 'Mostrame cómo quedaría el piso: las placas exactas como te las mostré, pero mejoradas (sin sumar sets)',
  description: 'El piso de la ciudad como está hoy, rearmado a partir de las fotos: placa verde de los mechas, franja gris, calle, pileta con mesas, plaza beige y la placa gris del buggy con su pasillo de braseros. Medidas aproximadas. Comparalo con "Piso de la ciudad (mejorado)".',
};

export default function build(m, h) {
  const { rect } = h;
  const P = placas(m, h);

  // ---------------------------------------------------------------- placa A
  m.step('Borde y piedras de la placa verde', 'Una fila de baldosas grises al frente y dos baldosas ovaladas al fondo.');
  for (const x of [7, 15, 23]) rect('tile', C.pale, x, TOP, 0, 8, 1); // borde del frente
  rect('tile', C.pale, 31, TOP, 0, 1, 1);
  rect('tile', C.pale, 32, 1, 0, DX - 32, 1); // sigue sobre la franja gris hasta la placa D
  m.add('66857', C.stone, 22, TOP, 28, { rot: 1 });
  m.add('66857', C.stone, 25, TOP, 25, { rot: 1 });
  m.add('2423', C.lime, 15, TOP, 14);

  // ------------------------------------------------------------- la calle (C1)
  m.step('Calle', 'Franjas de baldosas grises claras, dos filas de pasto y un carril de studs gris oscuro en el medio.');
  // Una columna de 1 de ancho a lo largo de toda la calle (z 1-31).
  const col = (x, color) => {
    for (const z of [1, 9, 17]) rect('tile', color, x, TOP, z, 1, 8);
    rect('tile', color, x, TOP, 25, 1, 6);
  };
  for (const x of [48, 49, 51, 54, 56, 57]) col(x, C.pale);
  for (const z of [1, 11, 21]) rect('plate', C.asphalt, 52, TOP, z, 2, 10);
  // Bordes: el del frente sigue por toda la placa C; el del fondo cruza la calle.
  for (let x = 48; x < 96; x += 8) rect('tile', C.pale, x, TOP, 0, 8, 1);
  rect('tile', C.pale, 48, TOP, 31, 8, 1);
  rect('tile', C.pale, 56, TOP, 31, 2, 1);

  // ------------------------------------------------------------- pileta (C2)
  m.step('Pileta', 'Agua de placas azules, borde gris a la izquierda y al frente, y el panel celeste al fondo.');
  rect('brick', C.pale, 64, TOP, 22, 1, 6);
  rect('brick', C.pale, 64, TOP, 28, 1, 4);
  rect('tile', C.pale, 64, TOP + 3, 22, 1, 6);
  rect('tile', C.pale, 64, TOP + 3, 28, 1, 4);
  rect('plate', C.pale, 65, TOP, 22, 8, 1);
  rect('plate', C.pale, 73, TOP, 22, 2, 1);
  rect('tile', C.pale, 65, TOP + 1, 22, 8, 1);
  rect('tile', C.sand, 73, TOP + 1, 22, 2, 1);
  h.fill('plate', C.water, 65, TOP, 23, 10, 9, { sizes: ['4x8', '4x6', '4x4', '2x4', '2x2', '1x2', '1x1'] });
  rect('tile', C.water2, 66, TOP + 1, 24, 4, 1);
  rect('tile', C.water2, 70, TOP + 1, 26, 4, 1);
  rect('tile', C.water2, 66, TOP + 1, 28, 1, 4);
  rect('plate', C.grassD, 67, TOP + 1, 30, 6, 2);
  m.add('59349', C.glass, 67, TOP + 2, 31);

  // ------------------------------------------------------------ plaza beige (C2)
  m.step('Plaza beige', 'Placas beige escalonadas con tres baldosas ovaladas.');
  rect('plate', C.sand, 77, TOP, 26, 6, 6);
  rect('plate', C.sand, 83, TOP, 26, 6, 6);
  rect('plate', C.sand, 80, TOP, 22, 6, 4);
  rect('plate', C.sand, 86, TOP, 20, 4, 4);
  rect('plate', C.sand, 86, TOP, 24, 4, 2);
  rect('plate', C.sand, 82, TOP, 18, 4, 4);
  m.add('66857', C.stone, 78, TOP + 1, 28, { rot: 1 });
  m.add('66857', C.stone, 84, TOP + 1, 21);
  m.add('66857', C.stone, 84, TOP + 1, 28, { rot: 1 });

  // --------------------------------------------------------------- placa D
  pasilloBeige(m, h);

  objetos(m, P);
}
