// Dónde va cada adorno (las piezas y su armado están en adornos.mjs).
import { farol, figura } from './adornos.mjs';
import { C } from './comun.mjs';

export function adornos(m, h, stock) {
  m.step('Faroles', 'Faroles de piedra a los lados del sendero, en la salida del portón, en la puerta del salón y en el patio de entrenamiento: base redonda, poste, la luz celeste y el techito.');
  // adelante del portón, de a pares a los lados del sendero
  for (const x of [19, 24]) {
    farol(m, x, -31, { post: '64644', postColor: C.gold, top: '59900', topColor: C.gold, flame: '7105' });
    farol(m, x, -27, { post: '64644', postColor: C.roof, top: '59900', topColor: C.wood, flame: '64647', flameColor: 'Trans-Light Blue' });
  }
  // salida del portón al patio
  for (const x of [18, 25]) farol(m, x, -17, { post: 'platos', top: '20482', topColor: C.gold });
  // puerta del salón
  for (const x of [6, 11]) farol(m, x, -14, { post: '3062b', postColor: C.roof, top: '20482', topColor: C.red });
  // patio de entrenamiento (adelante de la pagoda)
  farol(m, 1, -31, { post: '3062b', postColor: 'Green', top: '59900', topColor: C.gold, flame: '7105' });
  farol(m, 8, -31, { post: '3062b', postColor: 'Opal Trans-Clear', top: '59900', topColor: 'Trans-Black', flame: '7105' });
  // costado del salón y entre el santuario y el pozo: faroles angostos (sin techito)
  farol(m, 19, -11, { post: 'platos', top: '59900', topColor: C.wood });
  farol(m, 24, -9, { post: 'platos', cap: null, top: '59900', topColor: 'Tan' });
  farol(m, 33, -9, { post: 'platos', cap: null, top: '20482', topColor: C.red });

  m.step('Minifiguras', 'Las seis minifiguras del Bounty, con sus pelos, sombreros y armas.');
  // guardias del portón
  figura(m, 'Cole', 14, -30, { face: 'S', legs: ['970c03pr0066', 'Black'], torso: ['973c75h03pr0006', 'Black'], head: ['3626cpr2258', 'Yellow'], hat: ['25378', 'Black'], neck: ['7104pat0001', 'Black'], R: ['21459', C.gold], L: ['21459', C.gold] });
  figura(m, 'Zane', 28, -30, { face: 'S', legs: ['970c27pr0034', 'White'], torso: ['973c27h03pr0020', 'White'], head: ['3626cpr0412', 'Flat Silver'], hat: ['25379', 'Flat Silver'], neck: ['7104pat0001', 'White'], R: ['21459', C.gold], L: ['21459', C.gold] });
  // entrenando en el patio de adelante de la pagoda
  figura(m, 'Nya', 1, -28, { face: 'E', legs: ['970c75pr0018', 'Pearl Titanium'], torso: ['973c75h03pr0005', 'Pearl Titanium'], head: ['3626cpr9888', 'Yellow'], hat: ['76917pat0001', 'Black'], neck: ['7104pat0001', 'Dark Azure'], R: ['21459', C.gold], L: ['25111', C.gold] });
  figura(m, 'Wyldfyre', 11, -28, { face: 'S', legs: ['970c10pr0004', 'Dark Red'], torso: ['973c01h03pr0006', 'Dark Red'], head: ['28621pr3996', 'Yellow'], hat: ['5311', 'Red'], neck: ['5501', C.gold], R: ['7182pat0001', C.gold] });
  // en el patio, con la sartén y la cuchilla
  figura(m, 'Rogue', 1, -14, { face: 'S', legs: ['970c05pr0013', 'Dark Blue'], torso: ['973e140pr0001', 'Dark Blue'], head: ['28621pr9756', 'Yellow'], hat: ['5987', 'Dark Blue'], neck: ['15619', 'Dark Blue'], R: ['4528', C.roof], L: ['79811', 'Flat Silver'] });
  // junto al pozo, con un farol de mano
  figura(m, 'Zarkt', 29, -9, { face: 'S', legs: ['36036pr0083', 'Dark Green'], torso: ['973c35h03pr0005', 'Dark Green'], head: ['28621pr9714', 'Black'], hat: ['5988', 'Black'], R: ['36017', C.gold], L: ['37776', 'Pearl Titanium'] });
}
