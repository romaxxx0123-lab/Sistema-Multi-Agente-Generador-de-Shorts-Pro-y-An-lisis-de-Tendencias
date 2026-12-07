import antes from '../piso-ciudad-antes/model.mjs';
import { Stock } from '../../lib/stock.mjs';
import { gate } from './puerta.mjs';
import { pagoda } from './pagoda.mjs';
import { hall } from './salon.mjs';
import { well } from './aljibe.mjs';
import { shrine } from './santuario.mjs';
import { topLayer, paths, bottomLayer, restingCells, seenCells, pathCells, darkEdges, zoneColors, reserveFront } from './piso.mjs';
import { fillCavity } from './bloque.mjs';
import { cellsOf } from '../../lib/stock.mjs';
import { C } from './comun.mjs';
import { sala, salasPorton, salaCells, SALAS, RESERVA } from './salas.mjs';
import { adornos } from './decor.mjs';
import { plantar } from './adornos.mjs';
import { entrenamiento } from './entrenamiento.mjs';

export const meta = { title: 'Templo del Bounty (prueba)', donors: ['71848-1'] };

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
