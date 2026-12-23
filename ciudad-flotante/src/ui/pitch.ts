/**
 * Tono de los sonidos de interfaz (bus 'sfx', campo `pitch`): una misma familia de «tics» que
 * cuenta dónde está el cursor.
 *  - Lista: cada puesto suena un pelín más agudo (1 + 0,03·índice, hasta el 10.º).
 *  - Lengüetas: hacia delante (E) 1,06; hacia atrás (Q) 1.
 */

/** Tono del «tic» al pasar por el puesto `index` (0 = el primero) de una lista. */
export function listPitch(index: number): number {
  const i = Number.isFinite(index) ? Math.max(0, Math.min(10, Math.floor(index))) : 0;
  return Math.round((1 + 0.03 * i) * 1000) / 1000;
}

/** Tono de la lengüeta según la dirección (>0 hacia delante). */
export function tabPitch(dir: number): number {
  return dir > 0 ? 1.06 : 1;
}
