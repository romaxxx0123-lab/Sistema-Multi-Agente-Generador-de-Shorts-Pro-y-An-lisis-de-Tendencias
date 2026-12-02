// Los hitos de la isla: lo que el pueblo va logrando (o atravesando), del primer fuego al imperio.
// Se anuncian con un estandarte y quedan en el panel del pueblo; no cambian nada de lo que pasa.
import type { Sim } from './sim';
import { WALL } from './design';

export interface Hito { id: string; name: string; test: (s: Sim) => boolean; }
const built = (s: Sim, k: string) => s.structs.some(x => x.built && x.kind === k);
export const HITOS: Hito[] = [
  { id: 'fuego', name: 'El primer fuego', test: s => !!s.camp && s.camp.first > 0 },
  { id: 'techo', name: 'Un techo', test: s => built(s, 'choza') },
  { id: 'todos', name: 'Nadie al raso', test: s => !!s.camp && s.camp.first > 0 && s.camp.out > 0 },
  { id: 'pareja', name: 'Dos que se eligen', test: s => s.agents.some(a => a.alive && a.partner) },
  { id: 'nacido', name: 'Nacido en la isla', test: s => s.counters.births > 0 },
  { id: 'boda', name: 'La primera boda', test: s => s.agents.some(a => a.wed > 0) },
  { id: 'granja', name: 'La tierra da', test: s => built(s, 'granja') },
  { id: 'taller', name: 'Manos de artesano', test: s => built(s, 'taller') },
  { id: 'treinta', name: 'Treinta almas', test: s => s.living() >= 30 },
  { id: 'mercado', name: 'Día de mercado', test: s => built(s, 'mercado') },
  { id: 'presidente', name: 'El primer presidente', test: s => s.gov.president !== 0 },
  { id: 'piedra', name: 'Casas de piedra', test: s => s.structs.some(x => x.built && x.kind === 'choza' && (WALL[s.designById(x.design)?.wall ?? 'madera']?.tier ?? 0) >= 2.4) },
  { id: 'letras', name: 'Las letras', test: s => s.agents.some(a => a.alive && a.know.has('escritura')) },
  { id: 'republica', name: 'La República', test: s => s.era >= 5 },
  { id: 'cien', name: 'Cien almas', test: s => s.living() >= 100 },
  { id: 'imperio', name: 'El Imperio', test: s => s.era >= 7 },
];

export class Hitos {
  got = new Set<string>();
  constructor(private sim: Sim, private onGet: (h: Hito) => void) {
    for (const h of HITOS) if (h.test(sim)) this.got.add(h.id);       // lo logrado antes de mirar, sin anuncio
  }
  check() { for (const h of HITOS) if (!this.got.has(h.id) && h.test(this.sim)) { this.got.add(h.id); this.onGet(h); } }
}
