/**
 * Ayuda bajo demanda de los paneles: una chapita «?» cuyo texto sale al pasar el ratón.
 * Los paneles muestran títulos, iconos, cifras y acciones; lo que antes se explicaba con frases
 * fijas (subtítulos, pies con consejos) vive aquí.
 */
import { h, type VNode } from '../vdom';

export function helpTip(text: string | null | undefined): VNode | null {
  if (!text) return null;
  return h('span', { class: 'chip chip-dim help-tip', title: text, 'aria-label': text, role: 'note', style: 'cursor:help;align-self:flex-start;flex:none;width:auto' }, '?');
}
