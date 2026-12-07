// Adornos del templo con las piezas sueltas del Bounty: faroles de piedra, las
// seis minifiguras con sus armas, el rack de katanas, el gong y las ofrendas.
// Van antes del piso: así el piso pone studs justo donde se apoyan.
import { compose, applyPoint } from '../../lib/ldraw.mjs';
import { rotY } from '../../lib/builder.mjs';
import { C, G } from './comun.mjs';

const r3 = (M) => M.map((v) => Math.round(v * 1000) / 1000 + 0);
const at = (M, dx, dy, dz) => r3([...M.slice(0, 9), M[9] + dx, M[10] + dy, M[11] + dz]);

// Farol de piedra: base redonda, poste, la luz (una cabeza celeste), techito y
// remate. cap: 'dish' (plato 2x2), un sombrero cónico (va en el stud de la luz)
// o null (farol angosto). flame: una llama metida en el stud hueco del remate.
export function farol(m, x, z, o = {}) {
  const { y = G, post = 'platos', postColor = C.roof, cap = 'dish', capColor = C.roof, top = '59900', topColor = C.gold, flame = null, flameColor = 'Light Aqua' } = o;
  m.add('6141', C.roof, x, y, z);
  let h = 3;
  if (post === 'platos') for (let k = 0; k < 3; k++) m.add('6141', postColor, x, y + 1 + k, z);
  else {
    m.add(post, postColor, x, y + 1, z);
    if (post === '64644') h = 5;
  }
  const head = m.add('28621', 'Light Aqua', x, y + 1 + h, z);
  let yt = y + 4 + h;
  if (cap === 'dish') {
    m.add('4740', capColor, x - 0.5, yt, z - 0.5);
    yt += 1;
  } else if (cap) {
    m.addRaw(cap, capColor, at(head.matrix, 0, 0, 0), { on: head });
    return;
  }
  if (!top) return;
  const t = m.add(top, topColor, x, yt, z);
  // la llama entra por el stud hueco de arriba del remate
  if (flame) m.addRaw(flame, flameColor, at(t.matrix, 0, -4, 0), { on: t });
}

// Minifigura armada con las piezas del Bounty. (x, z): esquina de los dos studs
// donde se para; face: hacia dónde mira. Las piezas de una misma figura encajan
// unas en otras (piernas en el torso, cabeza en el cuello, manijas en las manos).
const HAND = {
  R: [0.985, -0.1202, 0.1202, 0.17, 0.6964, -0.6964, 0, 0.707, 0.707, -23.6904, 26.774, -9.8982],
  L: [0.985, 0.1202, -0.1202, -0.17, 0.6964, -0.6964, 0, 0.707, 0.707, 23.6904, 26.774, -9.8982],
};
// El agarre de la mano va de (0, 4.5, -8.5) a (0, -6.15, -11.27): la manija
// del accesorio (su eje Y) entra ahí, con la hoja hacia arriba y adelante.
const GRIP = [1, 0, 0, 0, 0.968, -0.25, 0, 0.25, 0.968, 0, -0.823, -9.895];
const FLIP = [-1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0]; // la hoja hacia abajo y atrás

export function figura(m, name, x, z, o = {}) {
  const { y = G, face = 'S', legs, torso, head, hat = null, neck = null, R = null, L = null } = o;
  const k = { S: 0, W: 1, N: 2, E: 3 }[face];
  const side = face === 'E' || face === 'W';
  const F = [...rotY(k).slice(0, 9), (x + (side ? 0.5 : 1)) * 20, -y * 8, (z + (side ? 1 : 0.5)) * 20];
  const nest = `minifig:${name}`;
  const put = (part, color, local, on) => m.addRaw(part, color, r3(compose(F, local)), { nest, on, note: name });
  const I = (dy) => [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, dy, 0];
  const pl = put(legs[0], legs[1], I(-40));
  const pt = put(torso[0], torso[1], I(-72), pl);
  const ph = put(head[0], head[1], I(-96), pt);
  if (hat) put(hat[0], hat[1], I(-96), ph);
  if (neck) put(neck[0], neck[1], I(-72), pt);
  for (const [s, item] of [['R', R], ['L', L]]) {
    if (!item) continue;
    const [part, color, down = false] = item;
    const g = down ? compose(GRIP, FLIP) : GRIP;
    put(part, color, compose(I(-72), compose(HAND[s], g)), pt);
  }
  return pl;
}

// Después del piso: cada pie de una minifigura de verdad tiene que caer justo
// sobre un stud; se declara la unión con la pieza de ese stud.
export function plantar(m) {
  const studAt = new Map();
  const key = (v) => v.map((n) => Math.round(n)).join('|');
  for (const q of m.placements) for (const s of m.studsOf(q)) if (s.axis[1] < -0.99) studAt.set(key(s.base), q);
  const loose = [];
  for (const p of m.placements) {
    if (p.def.ld !== '3815c01' && p.def.ld !== '36036' || !String(p.nest).startsWith('minifig:')) continue;
    let feet = 0;
    for (const side of [-10, 10]) {
      const q = studAt.get(key(applyPoint(p.matrix, side, 40, 0)));
      if (!q) continue;
      feet++;
      m.attach(p, q);
    }
    if (feet < 2) loose.push(`${p.note}: ${feet} de 2 pies sobre studs`);
  }
  return loose;
}
