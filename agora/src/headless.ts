declare const process: { argv: string[] };
// Prueba sin gráficos: ¿la civilización progresa sola?
import { Sim } from './sim';
import { ageYears, worstInjury } from './agent';
import { TICKS_PER_YEAR, TICKS_PER_DAY } from './core';
import { BUILD, SKIND_LIST, KNOW, KNOW_LIST } from './economy';

const YEARS = Number(process.argv[2] ?? 30);
const seed = Number(process.argv[3] ?? 7);
const sim = new Sim(seed);
const t0 = Date.now();
let lastEra = -1;

for (let t = 0; t < TICKS_PER_YEAR * YEARS; t++) {
  sim.step();
  if (sim.era !== lastEra) { lastEra = sim.era; console.log(`  [año ${Math.floor(sim.tick / TICKS_PER_YEAR) + 1}] EDAD ${sim.era} · ${sim.eraName()} · ${sim.living()} almas`); }
}
const ms = Date.now() - t0;
console.log(`\n=== ${YEARS} años simulados en ${(ms / 1000).toFixed(1)}s (${Math.round(TICKS_PER_YEAR * YEARS / (ms / 1000))} ticks/s) ===`);
console.log(`Era: ${sim.era} ${sim.eraName()} · población ${sim.living()} · estructuras ${sim.structs.filter(s => s.built).length}`);
console.log('Edificios:', SKIND_LIST.map(k => [k, sim.structs.filter(s => s.kind === k && s.built).length]).filter(([, n]) => (n as number) > 0).map(([k, n]) => `${k}:${n}`).join(' ') || 'ninguno');
console.log('Saberes:', KNOW_LIST.map(k => `${k}:${sim.agents.filter(a => a.alive && a.know.has(k)).length}`).join(' '));
console.log('Contadores:', JSON.stringify(sim.counters));
const g = sim.gov;
console.log(`Gobierno: presidente=${g.president ? sim.byId(g.president)?.name : '—'} mandatos=${g.term} tesoro=${g.treasury} guardias=${g.guards.length} proscritos=${g.outlaws.size} escándalos=${g.scandals}`);
console.log(`Conjuras: ${sim.counters.plots} urdidas, ${sim.plots.filter(p => !p.done).length} activas`);
const alive = sim.agents.filter(a => a.alive);
const rich = [...alive].sort((a, b) => b.status - a.status).slice(0, 5);
console.log('\nNotables:');
for (const a of rich) console.log(`  ${a.name} ${a.house} (${Math.floor(ageYears(a))}a, ${a.role}) prestigio ${Math.round(a.status)} · ⦿${a.coins} · saberes ${a.know.size} · hijos ${a.children.length} · meta ${a.plan?.goal ?? '—'} → ${a.plan?.steps[a.plan.i]?.label ?? a.thought}`);
const hurt = alive.filter(a => a.needs.dolor > 0.1);
console.log(`\nHeridos ahora: ${hurt.length}`);
for (const a of hurt.slice(0, 4)) { const w = worstInjury(a); console.log(`  ${a.name}: ${w?.kind} en ${w?.part} ${Math.round((w?.severity ?? 0) * 100)}% → ${a.plan?.goal}: ${a.plan?.steps.map(s => s.label).join(' · ')}`); }
const causes: Record<string, number> = {};
for (const a of sim.agents) if (!a.alive) causes[a.cause] = (causes[a.cause] ?? 0) + 1;
console.log('Causas de muerte:', JSON.stringify(causes), `· niños muertos de hambre: ${sim.counters.childHunger}`);
console.log(`\nArquitectura: ${sim.designs.length} diseños · recursos que el mundo creó a pedido: ${[...sim.ensuredAt.keys()].join(', ') || '—'}`);
for (const d of [...sim.designs].sort((x, y) => y.uses - x.uses).slice(0, 10)) console.log(`  ${String(d.uses).padStart(3)}× ${d.name} — de ${d.inventorName} (prestigio ${d.prestige.toFixed(1)})`);
console.log('\nÚltimos hechos:');
for (const e of sim.chron.entries.slice(-14)) console.log(`  [${e.tone}] ${e.text}`);
const avg = (f: (a: any) => number) => (alive.reduce((s, a) => s + f(a), 0) / Math.max(1, alive.length)).toFixed(2);
console.log(`\nMedias: hambre ${avg(a => a.needs.hambre)} sed ${avg(a => a.needs.sed)} dolor ${avg(a => a.needs.dolor)} salud ${avg(a => a.health)} monedas ${avg(a => a.coins)} saberes ${avg(a => a.know.size)}`);
console.log(`Sin plan: ${alive.filter(a => !a.plan).length}/${alive.length} · vagando: ${alive.filter(a => a.plan?.goal === 'vagar').length}`);
