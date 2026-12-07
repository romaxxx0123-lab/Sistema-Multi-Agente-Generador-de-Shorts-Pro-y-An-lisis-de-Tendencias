// El patio de entrenamiento, adelante de la pagoda: el muñeco de paja con el
// que practica Nya. Va antes del piso, así el piso pone un stud justo debajo
// del poste.
import { frameMatrix } from '../../lib/technic.mjs';
import { C, G } from './comun.mjs';

// Muñeco de paja: poste de dos ladrillos de madera, el cuerpo de paja con dos
// studs de costado, un brazo de madera acostado en cada uno, la cabeza de paja
// y el sombrero cónico. (x, z): la celda del poste; los brazos van a lo largo
// de x, así se lee de frente.
export function muneco(m, x, z) {
  m.add('4070', C.wood, x, G, z, { face: 'N' });
  m.add('4070', C.wood, x, G + 3, z, { face: 'N' });
  const torso = m.add('47905', 'Tan', x, G + 6, z, { rot: 1 });
  for (const s of m.studsOf(torso)) {
    if (Math.abs(s.axis[1]) > 0.5) continue;
    // el brazo se apoya por abajo en el stud del costado; el farolito mira al piso
    const M = frameMatrix([0, 24, 0], [0, 1, 0], [0, 0, 1], s.base, s.axis.map((v) => -v), [0, -1, 0]);
    m.addRaw('4070', C.wood, M, { on: torso });
  }
  const top = m.studsOf(torso).find((s) => s.axis[1] < -0.5);
  const H = [1, 0, 0, 0, 1, 0, 0, 0, 1, top.base[0], top.base[1] - 24, top.base[2]];
  const head = m.addRaw('28621', 'Tan', H, { on: torso });
  m.addRaw('93059', 'Tan', H, { on: head });
}

export function entrenamiento(m) {
  m.step('Patio de entrenamiento: muñeco de paja', 'Frente a Nya va el muñeco de paja: dos ladrillos de madera de poste, el cuerpo de paja con los brazos de madera a los costados, la cabeza y el sombrero cónico.');
  muneco(m, 8, -27);
}
