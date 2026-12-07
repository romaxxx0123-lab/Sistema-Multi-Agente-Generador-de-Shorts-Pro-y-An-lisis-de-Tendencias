import antes from '../piso-ciudad-antes/model.mjs';
import { Stock } from '../../lib/stock.mjs';
import { gate, gateOrder } from './puerta.mjs';
import { pagoda, pagodaOrder } from './pagoda.mjs';
import { hall, hallOrder } from './salon.mjs';
import { well, wellOrder } from './aljibe.mjs';
import { shrine, shrineOrder } from './santuario.mjs';
import { topLayer, paths, bottomLayer, restingCells, seenCells, pathCells, darkEdges, zoneColors, reserveFront } from './piso.mjs';
import { fillCavity } from './bloque.mjs';
import { cellsOf } from '../../lib/stock.mjs';
import { C } from './comun.mjs';
import { sala, salasPorton, salaCells, SALAS, RESERVA, salasOrder } from './salas.mjs';
import { adornos } from './decor.mjs';
import { plantar } from './adornos.mjs';
import { entrenamiento } from './entrenamiento.mjs';

export const meta = {
  order: 8,
  title: 'Templo del Bounty',
  prompt: 'Qué podría rehacer con el Temple Bounty que valga desarmarlo: darle un uso a sus piezas en el lugar libre del escritorio, que sigue como en las fotos, y que quede lo más lindo posible aunque sobren más',
  description: 'El Temple Bounty (71848) desarmado y vuelto a armar como un templo Ninjago en el lugar libre del escritorio (34 × 32 studs, unos 27 × 26 cm, adelante de la placa verde de los mechas), sobre un podio de dos capas de placas. Portón con techo curvo negro, lomo de lingotes dorados y puertas de empalizada; pagoda de tres techos; salón con techo de paja; aljibe con torno, cadena y balde; santuario con la cabeza de dragón roja y mesas de ofrendas; patio de entrenamiento con tatami, muñeco de paja y soporte de katanas; faroles y las seis minifiguras del set. Usa 1.613 de las 2.388 piezas de la caja.',
  donors: ['71848-1'],
};

// Orden en que conviene armarlo de verdad (el código lo escribe en otro orden:
// los edificios primero, para que el piso sepa dónde van studs). Primero el
// podio y lo que se levanta desde la mesa en los huecos sin piso; después cada
// edificio de abajo hacia arriba, y al final los adornos y las figuras. Cada
// parte agrupa capítulos (los títulos de m.step).
export const buildOrder = [
  ['El escritorio como está hoy', [
    'Placas base', 'Placas grises de adelante', 'Borde y piedras de la placa verde', 'Calle', 'Pileta', 'Plaza beige', 'Pasillo beige y braseros',
  ]],
  ['El podio y lo que va desde la mesa', [
    'Piso: capa de abajo', 'Pagoda: columna del medio', 'Salón: relleno debajo del piso', ...salasOrder.slice(0, 4),
    'Piso: capa de arriba', 'Piso: sendero principal', 'Piso: sendero al salón',
  ]],
  ['El portón', gateOrder],
  ['La pagoda', pagodaOrder],
  ['El salón', hallOrder],
  ['El aljibe y el santuario', [...wellOrder, ...shrineOrder]],
  ['El patio y las figuras', [
    'Faroles', 'Patio de entrenamiento: tatami del dragón', 'Patio de entrenamiento: muñeco de paja',
    'Patio de entrenamiento: flores doradas', 'Patio de entrenamiento: soporte de katanas', 'Minifiguras',
  ]],
];

export default function build(m, h) {
  antes(m, h);
  const start = m.placements.length;
  const stock = new Stock(m, '71848-1');
  m.stock = stock;
  gate(m, h);
  pagoda(m, h, stock, 0, -23);
  hall(m, h, stock);
  well(m, h, 25, -8);
  shrine(m, h, stock, 25, -16);
  adornos(m, h, stock);
  entrenamiento(m);
  // piso: primero la capa de arriba (con studs donde se apoya algo), después los senderos y la de abajo
  const { main, hall: toHall } = pathCells();
  const need = new Set([...restingCells(m, start), ...main, ...toHall]);
  // huecos cerrados que no llevan piso: se rellenan desde la mesa
  const hallVoid = cellsOf(2, -10, 14, 6), pagodaVoid = cellsOf(2, -21, 5, 5);
  const rooms = ['este', 'oeste', 'deposito']; // la este primero: su cara de afuera da a la ciudad
  const skip = new Set([...hallVoid, ...pagodaVoid, ...rooms.flatMap((r) => [...salaCells(SALAS[r])])]);
  const releaseFront = reserveFront(stock); // las negras largas del frente de la capa de abajo
  const { gaps: gapTop, pieces: topPieces, covered: topCovered } = topLayer(m, stock, need, skip, seenCells(m, start));
  paths(m, stock);
  releaseFront();
  const bottomStart = m.placements.length;
  const gapBottom = bottomLayer(m, stock, skip, topPieces);
  const bottomPieces = m.placements.slice(bottomStart);
  const sueltas = plantar(m);
  if (sueltas.length) console.warn('Minifiguras mal paradas:', sueltas.join('; '));
  const bloques = [...salasPorton(m, stock, ['este', 'oeste']), sala(m, stock, 'deposito')];
  m.step('Salón: relleno debajo del piso', 'Antes del zócalo: el hueco debajo del piso del salón se llena con piezas apiladas, hasta la altura del piso. No se ve y lo hace firme.');
  const fillStart = m.placements.length;
  fillCavity(m, stock, hallVoid, 0, 5, { exclude: RESERVA });
  m.step('Pagoda: columna del medio', 'Adentro de la planta baja va una columna maciza, como el pilar central de las pagodas de verdad.');
  fillCavity(m, stock, pagodaVoid, 0, 14, { prefer: [C.roof, C.dark, C.wood, C.stone, C.wall], exclude: RESERVA });
  // la franja de abajo del podio, oscura: cambia colores con piezas iguales de los rellenos cerrados
  darkEdges(m, bottomPieces, [...topCovered, ...m.placements.slice(fillStart)]);
  // lo que se ve de la capa de arriba, del color de su zona (igual: con piezas escondidas)
  zoneColors(m, topPieces, bottomPieces, [...topCovered, ...m.placements.slice(fillStart)]);
  m.bloques = bloques;
  m.floorGaps = { top: [...gapTop], sinApoyo: gapBottom };
}
