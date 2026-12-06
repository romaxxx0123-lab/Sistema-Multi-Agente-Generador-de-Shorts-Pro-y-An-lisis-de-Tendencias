// Lo que ya está en el escritorio y no cambia entre el "antes" y el "después":
// las placas base, la placa gris de adelante con sus placas 8x16, el pasillo
// beige con los braseros, y las siluetas de vidrio de lo que va arriba (los dos
// mechas, buggy, puesto de comida, mesas y el edificio gris de la derecha).
// Medidas sacadas de las fotos del 26/11 y del 1/12 (aproximadas, ±1 stud).
//
// Grilla en studs: x hacia la derecha, z hacia la pared (el frente mira a -z),
// y en plates. Origen: esquina delantera izquierda de la placa verde de los
// mechas. Una placa base mide medio plate de alto, así que lo que va encima
// arranca en y = 0,5.
//
//          pared
//   ┌──────────┬─────┬─────┬──────────┐
//   │ A verde  │ B   │ C1  │ C2 verde │   z 0..32
//   │ (mechas) │ gris│calle│ pileta   │
//   └──────────┴┬────┴─────┴─┬────────┘
//               │ D gris     │ E edificio
//               │ (buggy)    │   z -32..0
//               └────────────┘
//   x: A 0-32, B 32-48, C1 48-64, C2 64-96, D 34-66, E 67-81

export const C = {
  grass: 'Bright Green',
  grassD: 'Green',
  grassDark: 'Dark Green',
  lime: 'Lime',
  pale: 'Light Bluish Gray',
  asphalt: 'Dark Bluish Gray',
  sand: 'Tan',
  dirt: 'Dark Tan',
  wood: 'Reddish Brown',
  stone: 'Dark Orange', // las baldosas ovaladas (66857 no salió en marrón)
  water: 'Blue',
  water2: 'Medium Azure',
  glass: 'Trans-Light Blue',
  red: 'Red',
  orange: 'Orange',
  white: 'White',
  black: 'Black',
};

export const TOP = 0.5; // arriba de una placa base
export const D_TOP = 1.5; // arriba de las placas 8x16 que cubren la placa D
export const DX = 34; // borde izquierdo de la placa D (2 studs a la derecha de la A)
export const PASILLO = DX + 28; // pasillo beige: 2 de ancho, a 2 studs del borde derecho de D

// Placas base (las cinco zonas) y las placas 8x16 grises que tapan la D.
// Devuelve las piezas donde se apoyan las siluetas.
export function placas(m, { rect }) {
  m.step('Placas base', 'Las mismas placas que hay hoy en el escritorio, en el mismo lugar.');
  const A = m.add('3811', C.grass, 0, 0, 0); // A: verde de los mechas
  const B = [rect('plate', C.pale, 32, 0, 0, 16, 16), rect('plate', C.pale, 32, 0, 16, 16, 16)]; // B: franja gris
  const C1 = m.add('3857', C.grass, 48, 0, 0, { rot: 1 }); // C1: la de la calle (16x32)
  const C2 = m.add('3811', C.grass, 64, 0, 0); // C2: pileta, mesas y plaza beige
  const D = m.add('3811', C.grassD, DX, 0, -32); // D: abajo de las placas grises

  m.step('Placas grises de adelante', 'Ocho placas 8x16 gris oscuro tapan toda la placa D.');
  const grey = [];
  for (const z of [-32, -24, -16, -8]) for (const x of [DX, DX + 16]) grey.push(rect('plate', C.asphalt, x, TOP, z, 16, 8));
  return { A, B, C1, C2, D, grey };
}

// Pasillo beige de la placa D con un brasero en cada punta (ya existe).
export function pasilloBeige(m, { rect }) {
  m.step('Pasillo beige y braseros', 'La llama entra con su perno en el stud hueco del ladrillo redondo blanco.');
  const x = PASILLO;
  rect('plate', C.sand, x, D_TOP, -27, 2, 10);
  rect('plate', C.sand, x, D_TOP, -17, 2, 12);
  // Punta del fondo (contra la placa C): rejilla roja, dos rampas naranjas y la llama.
  m.add('2877', C.red, x, D_TOP + 1, -6);
  m.add('3040b', C.orange, x, D_TOP + 1, -8, { face: 'S' });
  m.add('3040b', C.orange, x + 1, D_TOP + 1, -8, { face: 'S' });
  flame(m, x + 1, D_TOP, -5);
  // Punta de adelante.
  m.add('2877', C.red, x, D_TOP + 1, -27);
  m.add('3040b', C.orange, x, D_TOP + 1, -26, { face: 'N' });
  m.add('3040b', C.orange, x + 1, D_TOP + 1, -26, { face: 'N' });
  flame(m, x + 1, D_TOP, -28);
}

// Ladrillo redondo blanco con una llama naranja traslúcida arriba.
export function flame(m, x, y, z) {
  m.add('3062b', C.white, x, y, z);
  m.addRaw('6126b', 'Trans-Orange', [1, 0, 0, 0, 0, -1, 0, 1, 0, (x + 0.5) * 20, -8 * (y + 3) - 6, (z + 0.5) * 20]);
}

// Lo que va arriba del piso y no se toca: siluetas de vidrio con su tamaño,
// paradas sobre los studs de la pieza que las sostiene.
//   P: lo que devuelve placas()
//   on: { clave: [pieza, y de su cara de arriba] } si en el "después" una
//       silueta queda sobre otra pieza; move: { clave: [dx, dz] } si se corre.
// Cada silueta es una o más cajas [x, z, ancho, fondo, alto, cuánto arranca
// arriba del piso]; la primera es la que apoya.
export function objetos(m, P, { on = {}, move = {} } = {}) {
  const put = (key, base, top, boxes, label, color) => {
    const [piece, y] = on[key] ?? [base, top];
    const [dx, dz] = move[key] ?? [0, 0];
    boxes.forEach(([x, z, w, d, h, up = 0], i) => {
      const box = m.envelope(x + dx, y + 0.5 + up, z + dz, w, d, h, { label, color });
      if (i === 0) m.propLinks.push([box, piece]);
    });
  };
  // Los mechas, donde están en las fotos del 1/12: abajo los pies y, desde los
  // tobillos para arriba, el cuerpo (ahí abajo no entra una minifigura).
  // El oscuro (llamas y espadas naranjas) tiene los dos pies juntos contra el
  // borde izquierdo; el dorado, un pie adelante y otro atrás contra la franja gris.
  put('mechaA', P.A, TOP, [[0, 13, 10, 5, 9], [0, 12, 13, 11, 43, 9]], 'mecha oscuro', 'Trans-Orange');
  put('mechaB', P.A, TOP, [[25, 10, 7, 4, 9], [26, 17, 5, 5, 9], [23, 10, 9, 12, 49, 9]], 'mecha dorado', 'Trans-Clear');
  put('buggy', P.grey[4], D_TOP, [[DX + 2, -29, 17, 25, 30]], 'buggy', 'Trans-Dark Blue');
  put('puesto', P.C1, TOP, [[58, 23, 5, 6, 14]], 'puesto de comida', 'Trans-Red');
  put('banco', P.C2, TOP, [[67, 18, 6, 3, 7]], 'banco rojo', 'Trans-Red');
  put('mesa1', P.C2, TOP, [[65, 13, 3, 3, 6]], 'mesa blanca', 'Trans-Clear');
  put('mesa2', P.C2, TOP, [[72, 13, 3, 3, 6]], 'mesa celeste', 'Trans-Light Blue');
  m.envelope(DX + 33, 0, -18, 14, 14, 33, { label: 'edificio gris', color: 'Trans-Clear' });
}
