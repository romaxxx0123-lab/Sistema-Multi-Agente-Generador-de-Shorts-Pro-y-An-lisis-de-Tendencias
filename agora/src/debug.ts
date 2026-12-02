// Herramientas de consola para mirar el futuro sin esperar un siglo (no se usan en el juego).
// En la consola del navegador: agora.futuro() levanta la ciudad moderna sobre la isla que se está mirando.
import type { Sim } from './sim';
import { KNOW_LIST, SKind } from './economy';
import { finalize, Design } from './design';
import { isAdult } from './agent';

export function futuro(s: Sim): string {
  const adults = s.agents.filter(a => a.alive && isAdult(a));
  if (!adults.length) return 'no hay adultos';
  for (const a of adults) for (const k of KNOW_LIST) a.know.add(k);
  for (const k of KNOW_LIST) s.knownAlive.add(k);
  const pres = adults.sort((x, y) => y.fame - x.fame)[0];
  const kinds: SKind[] = ['universidad', 'fabrica', 'usina', 'hospital', 'torre', 'laboratorio', 'plataforma'];
  for (const k of kinds) {
    if (s.structs.some(st => st.kind === k && st.built)) continue;
    const st = s.foundSite(pres, s.pickDesign(pres, k));
    if (st) s.finishStructure(st, pres);
  }
  // las casas de los más ricos, rehechas en hormigón o en vidrio y acero
  const houses = s.structs.filter(st => st.built && st.kind === 'choza').slice(0, 24);
  houses.forEach((st, i) => {
    const old = s.designById(st.design); if (!old) return;
    const d: Design = finalize({ ...old, id: 0, sig: '', wall: i % 3 === 0 ? 'hormigon' : 'cristal', roof: i % 4 === 0 ? 'solar' : 'terraza', shape: 'plano',
      floors: [4, 6, 8, 10, 12, 14][i % 6], size: 1 + (i % 3), glass: true, columns: 0, porch: false, chimney: false, orn: 'ninguno' });
    const reg = s.register(d, null);
    st.design = reg.id; st.name = reg.name;
  });
  s.built = new Set(s.structs.filter(st => st.built).map(st => st.kind));
  return `listo: ${kinds.filter(k => s.has(k)).length} edificios nuevos y ${houses.length} casas modernas`;
}
