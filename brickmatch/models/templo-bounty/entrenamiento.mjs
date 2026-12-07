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

// Tatami de 4 × 4 con los ocho azulejos rojos del dragón, de a dos por fila.
export function tatami(m, x0, z0) {
  for (let j = 0; j < 4; j++) for (const i of [0, 2]) m.add('3069bpr9910', C.wall, x0 + i, G, z0 + j);
}

// Soporte de katanas (como un katana-kake): dos placas rojas con clip arriba,
// escalonadas, sostienen dos katanas doradas por la empuñadura; las hojas, con
// el filo para arriba, se apoyan en dos tarugos rojos del otro lado. Rojo
// laqueado: en negro se perdía contra el piso y las katanas parecían tiradas.
// (x, z): la celda del clip de adelante; las katanas van hacia +x.
// La hoja baja con la curva: a 1,8 studs del clip queda justo sobre el tarugo.
const KATANA = [0, -1, 0, 0, 0, 1, -1, 0, 0]; // empuñadura hacia -x, filo arriba
export function soporteKatanas(m, x, z) {
  const clips = [m.add('44861', C.red, x, G, z, { rot: 1 })];
  m.add('3024', C.red, x, G, z + 2);
  clips.push(m.add('44861', C.red, x, G + 1, z + 1, { rot: 1 }));
  m.add('24866', C.gold, x, G + 2, z + 2);
  for (const [i, clip] of clips.entries()) {
    // centro del clip: 10 LDU al costado del stud y 6 arriba de la placa; la
    // empuñadura entra 4 LDU antes del centro, así sobresale un poco
    const [cx, cy, cz] = [(x + 0.5) * 20, -(G + i + 1) * 8 - 6, (z + i + 0.5) * 20];
    m.addRaw('21459', C.gold, [...KATANA, cx + 4, cy, cz], { on: clip });
    // tarugo: placas y arriba una tile lisa (un stud chocaría con la hoja)
    for (let k = 0; k < i; k++) m.add('3024', C.red, x + 2, G + k, z + i);
    m.add('3070b', C.red, x + 2, G + i, z + i);
  }
}

export function entrenamiento(m) {
  m.step('Patio de entrenamiento: tatami del dragón', 'Entre Nya y el muñeco, un tatami de 4×4 con los ocho azulejos rojos del dragón, de a dos por fila.');
  tatami(m, 3, -29);
  m.step('Patio de entrenamiento: muñeco de paja', 'Frente a Nya va el muñeco de paja: dos ladrillos de madera de poste, el cuerpo de paja con los brazos de madera a los costados, la cabeza y el sombrero cónico.');
  muneco(m, 8, -27);
  m.step('Patio de entrenamiento: flores doradas', 'Al pie de la pagoda, entre el tatami y la pared, una fila de flores doradas.');
  for (const x of [0, 2, 4, 6]) m.add('24866', C.gold, x, G, -24);
  m.step('Patio de entrenamiento: soporte de katanas', 'Adelante del tatami, un soporte bajo: dos placas rojas con clip, una arriba de la otra y corrida un stud para atrás, con una flor dorada de remate. Cada clip agarra una katana dorada por la empuñadura, con el filo para arriba; la hoja se apoya en los tarugos rojos, que terminan en una tile lisa.');
  soporteKatanas(m, 3, -32);
}
