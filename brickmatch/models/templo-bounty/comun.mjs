// Medidas y colores que comparten todas las partes del Templo del Bounty.
//
// El templo va en el lugar libre del escritorio, adelante de la placa verde de
// los mechas (x 0-33, z -32..-1), sobre un podio de dos capas de placas.
// La grilla es la del piso de la ciudad: x hacia la derecha, z hacia la pared
// (el frente mira a -z), y en plates.
//
//   z -1  ┌───────────────────┬────┬──────────────┐
//         │ sala principal    │sen-│ santuario y  │
//         │ (casa de té)      │dero│ pozo         │
//   z -12 ├───────────────────┘    └──────────────┤
//         │ patio de entrenamiento │  armería      │
//   z -24 ├─────────┬──────────────┴───────────────┤
//         │ pagoda  │        portón (eje x 22)     │
//   z -32 └─────────┴──────────────────────────────┘
//         x 0       x 9                           x 33
export const C = {
  ground: 'Dark Tan', floor: 'Tan', wood: 'Reddish Brown', dark: 'Dark Brown', wall: 'Dark Red', red: 'Red',
  roof: 'Black', stone: 'Dark Bluish Gray', pale: 'Light Bluish Gray', gold: 'Pearl Gold', log: 'Tan',
};

export const G = 2; // arriba del podio (dos capas de placas sobre la mesa)
export const FZ = -25; // línea del portón: los postes ocupan z -25 y -24
export const AXIS = 22; // eje del portón y del sendero (línea entre las columnas 21 y 22)
export const W = 34; // ancho del lugar libre (x 0-33)
export const Z0 = -32; // borde de adelante (la mesa termina ahí)
