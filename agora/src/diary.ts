// El diario del día: lo que escribe quien vivís antes de dormirse, con su voz (en primera persona). Sale de lo que hizo
// de verdad (cada paso de su plan, pasado de «trabajar la tierra» a «Trabajé la tierra»), de con quién habló, de lo que
// le quedó grabado hoy, de cómo le fue con la plata, de lo que aprendió, de con quién se lleva mejor o peor, de cómo se
// acuesta y de lo que quiere para mañana.
import type { Sim } from './sim';
import { type Agent, ageYears } from './agent';
import { SKILL_LIST, SKILL_LABEL, ITEMS, ITEM_LIST, BUILD, type Skill } from './economy';
import { fmtDate } from './core';
import { gx, la } from './speech';
import { projectOf, firstPerson } from './cognition';

export interface Day {
  t: number;                               // cuándo empezó (al despertarse, o al empezar a vivirla)
  coins: number;
  skills: Record<Skill, number>;
  aff: Map<number, number>;
  did: Map<string, string>;                // lo que hizo, ya escrito en primera persona (sin repetir)
  talked: Set<number>;                     // con quién habló
  job: number;                             // dónde trabajaba al empezar el día (0: en ningún lado)
  fish: number; fished: boolean;           // los pescados que tenía al levantarse, y si salió a pescar
}

export function startDay(a: Agent, s: Sim): Day {
  const aff = new Map<number, number>();
  for (const [id, o] of a.op) aff.set(id, o.aff);
  return { t: s.tick, coins: a.coins, skills: { ...a.skills }, aff, did: new Map(), talked: new Set(), job: a.job?.at ?? 0, fish: a.inv.pescado ?? 0, fished: false };
}

// ------------------------------------------------------------------ de «llevarle flores» a «le llevé flores»
const IRREG: Record<string, string> = {
  ir: 'fui', ser: 'fui', dar: 'di', ver: 'vi', hacer: 'hice', deshacer: 'deshice', poner: 'puse', componer: 'compuse', tener: 'tuve',
  mantener: 'mantuve', estar: 'estuve', decir: 'dije', traer: 'traje', poder: 'pude', venir: 'vine', saber: 'supe', querer: 'quise',
  andar: 'anduve', producir: 'produje', conducir: 'conduje', caber: 'cupe', haber: 'hube', huir: 'hui', oír: 'oí', reír: 'reí',
};
/** El verbo en infinitivo, en primera persona del pretérito: «picar» → «piqué», «pedir» → «pedí», «hacer» → «hice». */
export function preterite(v: string): string | null {
  if (IRREG[v]) return IRREG[v];
  const m = /^(.+?)(ar|er|ir|ír)$/.exec(v);
  if (!m) return null;
  const [, st, end] = m;
  if (end !== 'ar') return st + 'í';
  if (st.endsWith('c')) return st.slice(0, -1) + 'qué';
  if (st.endsWith('gu')) return st.slice(0, -2) + 'güé';
  if (st.endsWith('g')) return st + 'ué';
  if (st.endsWith('z')) return st.slice(0, -1) + 'cé';
  return st + 'é';
}
const CLITIC = /^(.+?(?:ar|er|ir|ír))(les|le|los|las|lo|la|se|me|te|nos)$/;
/** «llevarle flores a Ana» → «le llevé flores a Ana»; «curarse el golpe» → «me curé el golpe»; «trabajar la tierra» → «trabajé la tierra». */
export function pastFirst(label: string): string | null {
  const m = /^(\S+)(.*)$/.exec(label.trim());
  if (!m) return null;
  let verb = m[1].toLowerCase(), cl = '';
  const rest = m[2];
  const c = CLITIC.exec(verb);
  if (c && !IRREG[verb]) { verb = c[1]; cl = c[2]; }                  // un infinitivo nunca termina en «le», «se», «la»…
  const p = preterite(verb);
  if (!p) return null;
  const pro = cl === 'se' ? 'me ' : cl ? cl + ' ' : '';
  // «su»/«sus» pasan a «mi»/«mis» sólo si no hay otro nombre antes (en «devolver a Ana a su familia», «su» es de Ana)
  const tail = /\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+\b.*\bsus?\b/.test(rest) ? rest : firstPerson(rest);
  return pro + p + tail;
}

// lo que no se cuenta: andar, esperar, comer, dormir, agarrar y descargar cosas
const SKIP = new Set(['ir', 'irAg', 'irRec', 'etapa', 'dormir', 'beber', 'comer', 'retirar', 'guardar', 'soltar', 'engendrar', 'hablar', 'usar']);
const SCHEME = /^(urdir|tejer|tramar|conspirar)/;

/** Anota lo que está haciendo ahora (si es algo que se cuenta), y con quién habla. */
export function noteStep(d: Day, a: Agent, s: Sim) {
  const st = a.plan?.steps[a.plan.i];
  if (!st) return;
  if ((st.op === 'hablar' || st.op === 'cortejar' || st.op === 'jugar' || st.op === 'visitar') && st.a1) { const b = s.byId(st.a1); if (b && b.alive && b !== a) d.talked.add(b.id); }
  if (SKIP.has(st.op) && !(st.op === 'hablar' && SCHEME.test(st.label))) return;
  if (st.op === 'esperar' && !SCHEME.test(st.label)) return;
  if (st.op === 'reunirse') {
    const g = s.gatherings.find(x => x.id === st.a1);
    if (g && g.kind === 'fiesta' && g.came.has(a.id)) {
      const p = g.dance?.get(a.id), o = p ? s.byId(p) : undefined;
      const prev = d.did.get(`fiesta:${g.id}`) ?? '';
      const text = o ? `bailé con ${o.name} en la fiesta del desembarco` : g.dance?.has(a.id) ? 'bailé en la ronda de la fiesta del desembarco' : 'fui a la fiesta del desembarco';
      const rank = (t: string) => (t.startsWith('bailé con') ? 3 : t.startsWith('bailé') ? 2 : t ? 1 : 0);
      if (rank(text) > rank(prev)) d.did.set(`fiesta:${g.id}`, text);
      return;
    }
  }
  let text: string | null;
  if (st.op === 'talar') text = 'corté leña';
  else if (st.op === 'pescar' || (st.op === 'pasatiempo' && a.pastime === 'pescar' && !st.a1)) { d.fished = true; text = 'salí a pescar'; }
  else if (st.op === 'pescarMar') { d.fished = true; text = 'pesqué mar adentro'; }
  else if (st.op === 'zarpar' || st.op === 'remar' || st.op === 'amarrar') {
    const b = s.boatById(st.a1 || a.afloat);
    text = b?.kind === 'velero' ? 'salí a navegar' : b?.kind === 'lancha' ? 'salí con la lancha' : b?.kind === 'canoa' ? 'salí en la canoa' : 'salí al mar';
  } else if (st.op === 'hacerBote') {
    const b = s.boatById(st.a1);
    text = b ? `trabajé en mi ${b.kind === 'bote' ? 'bote' : b.kind}` : 'empecé a hacer un bote';
  } else if (st.op === 'arreglarBote') {
    const b = s.boatById(st.a1);
    text = `arreglé mi ${b ? b.kind : 'bote'}`;
  }
  else if (st.op === 'abastecer' && st.label === 'poner precio') {   // el que vende: «puse precio» → «atendí mi mercado»
    const site = s.structById(st.a1), b = site ? s.byId(site.owner) : undefined;
    text = !site ? 'atendí el puesto' : site.owner === a.id ? `atendí mi ${BUILD[site.kind].label.toLowerCase()}` : `atendí ${la(site.kind)}${b && b.alive ? ` de ${b.name}` : ''}`;
  } else if (st.op === 'empleo') {                                     // «pedir empleo» → «le pedí trabajo a Tilde»
    const site = s.structById(st.a1), b = site ? s.byId(site.owner) : undefined;
    if (b && b.alive && b !== a) d.talked.add(b.id);
    text = b && b.alive && b !== a ? `le pedí trabajo a ${b.name}` : site ? `pedí trabajo en ${la(site.kind)}` : 'salí a buscar trabajo';
  }
  else if (st.op === 'obrar') {
    const site = s.structById(st.a1), own = site && site.owner === a.id, b = site ? s.byId(site.owner) : undefined;
    text = own ? (site!.kind === 'choza' ? 'trabajé en mi casa nueva' : 'trabajé en mi obra') : b && b.alive ? `ayudé en la obra de ${b.name}` : 'trabajé en una obra';
  } else text = pastFirst(st.label);
  if (text) for (const it of ITEM_LIST) text = text.replace(ITEMS[it].label, ITEMS[it].label.toLowerCase());   // «vendí Madera» → «vendí madera»
  if (!text) return;
  if (!d.did.has(text)) d.did.set(text, text);
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const dot = (t: string) => (/[.!?…»)]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`);   // cada recuerdo, con su punto
const list = (xs: string[]) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`;
const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const MOOD: [keyof Agent['emo'], (a: Agent) => string][] = [
  ['alegria', a => `content${gx(a, 'o', 'a')}`], ['pena', () => 'triste'], ['enojo', () => 'con bronca'], ['inquietud', a => `preocupad${gx(a, 'o', 'a')}`],
  ['culpa', () => 'con culpa'], ['verguenza', a => `avergonzad${gx(a, 'o', 'a')}`], ['orgullo', a => `orgullos${gx(a, 'o', 'a')}`],
  ['gratitud', a => `agradecid${gx(a, 'o', 'a')}`], ['esperanza', () => 'con esperanza'], ['envidia', () => 'con envidia'],
];

/** La página del diario de hoy. */
export function diaryHtml(d: Day, a: Agent, s: Sim): string {
  const dd = fmtDate(s.tick), lines: string[] = [];
  // lo que hizo
  const did = [...d.did.values()];
  if (did.length) lines.push(cap(list(did.slice(0, 6))) + '.');
  // la pesca del día
  if (d.fished) {
    const n = Math.max(0, (a.inv.pescado ?? 0) - d.fish);
    lines.push(n >= 5 ? `Saqué ${n} pescados: ¡qué día!` : n >= 2 ? `Saqué ${n} pescados.` : n === 1 ? 'Saqué un pescado, uno solo.' : 'No picó nada.');
  }
  // si consiguió (o perdió) el trabajo
  const job = a.job?.at ?? 0;
  if (job !== d.job) {
    const st = job ? s.structById(job) : undefined, b = st ? s.byId(st.owner) : undefined;
    if (st) lines.push(`¡Conseguí trabajo en ${la(st.kind)}${b && b.alive && b !== a ? ` de ${b.name}` : ''}!`);
    else lines.push('Me quedé sin trabajo.');
  } else if (!job && [...d.did.keys()].some(t => t.startsWith('le pedí trabajo') || t.startsWith('pedí trabajo'))) lines.push('Nadie me tomó. Mañana sigo buscando.');
  // con quién habló
  const names = [...d.talked].map(id => s.byId(id)).filter(b => b && b !== a).map(b => b!.name);
  if (names.length) lines.push(`Hablé con ${list(names.slice(0, 5))}${names.length > 5 ? ' y otros más' : ''}.`);
  // lo que le quedó grabado hoy (y lo último que pensó)
  const mems = a.mem.filter(m => m.t >= d.t).sort((x, y) => y.weight - x.weight).slice(0, 2).map(m => m.text);
  for (const m of mems) lines.push(`<q>${esc(dot(m))}</q>`);
  // la plata, lo aprendido
  const dc = Math.round(a.coins - d.coins);
  if (dc) lines.push(`Terminé el día con ${Math.abs(dc)} moneda${Math.abs(dc) === 1 ? '' : 's'} ${dc > 0 ? 'más' : 'menos'}.`);
  const learned = SKILL_LIST.map(k => [k, a.skills[k] - (d.skills[k] ?? 0)] as [Skill, number]).filter(([, v]) => v > 0.002).sort((x, y) => y[1] - x[1]).slice(0, 2);
  if (learned.length) lines.push(`Aprendí un poco más de ${list(learned.map(([k]) => SKILL_LABEL[k].toLowerCase()))}.`);
  // con quién se lleva mejor o peor
  let up: [number, number] | null = null, down: [number, number] | null = null;
  for (const [id, o] of a.op) {
    const dv = o.aff - (d.aff.get(id) ?? 0);
    if (dv > 0.06 && (!up || dv > up[1])) up = [id, dv];
    if (dv < -0.06 && (!down || dv < down[1])) down = [id, dv];
  }
  const nm = (p: [number, number] | null) => (p ? s.byId(p[0])?.name : undefined);
  const nu = nm(up), nd = nm(down);
  if (nu && nd) lines.push(`${nu} me cae cada vez mejor; con ${nd}, cada vez peor.`);
  else if (nu) lines.push(`${nu} me cae cada vez mejor.`);
  else if (nd) lines.push(`Con ${nd} me llevo cada vez peor.`);
  if (!lines.length) lines.push('Fue un día tranquilo.');
  // cómo se acuesta, lo último que pensó y lo que quiere mañana
  let best = 0.25, mood = `tranquil${gx(a, 'o', 'a')}`;
  for (const [k, f] of MOOD) { const v = a.emo[k] as number; if (v > best) { best = v; mood = f(a); } }
  const thought = a.inner.filter(t => t.t >= d.t).pop();
  const end = [`Me acuesto ${mood}.`];
  if (thought && !mems.includes(thought.text)) end.push(`<q>${esc(dot(thought.text))}</q>`);
  const p = ageYears(a) >= 14 ? projectOf(a, s) : null;
  const next = p?.next?.label;
  const tomorrow = next ? `Mañana: ${firstPerson(next).replace(/^./, c => c.toLowerCase())}.` : '';
  return `<div class="dia">
    <div class="dh"><b>Diario de ${esc(a.name)}</b><span>Año ${dd.y} · día ${dd.d}</span></div>
    ${lines.map((l, i) => `<p style="animation-delay:${0.5 + i * 0.45}s">${l}</p>`).join('')}
    <p class="fin" style="animation-delay:${0.5 + lines.length * 0.45}s">${end.join(' ')}</p>
    ${tomorrow ? `<p class="man" style="animation-delay:${0.95 + lines.length * 0.45}s">${esc(tomorrow)}</p>` : ''}
    <b class="seg" style="animation-delay:${1.4 + lines.length * 0.45}s">Dormir ›</b>
  </div>`;
}
