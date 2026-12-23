// La vida de cada uno: que no sea un agente que reacciona, sino alguien con una historia.
// - Biografía: lo que le pasó y a qué edad (nacer, perder a un padre, su amigo de la infancia, aprender un oficio,
//   casarse, los hijos, la casa, el negocio, las pérdidas). De ahí sale quién es: "carpintera, viuda, madre de tres".
// - La infancia deja marca: los chicos juegan entre ellos (el amigo de la infancia dura toda la vida), admiran a un
//   grande y quieren ser como él; eso pesa en lo que sueñan de grandes.
// - El carácter cambia con lo vivido: al que rescataron se vuelve más compasivo, al que le pegaron le queda miedo o
//   rabia, el que cumplió sus sueños se anima a más, el viudo se cierra; los años aplacan la ambición. Y en la mesa
//   familiar los hijos se van pareciendo a los padres.
// - Lugares con memoria: donde se casó, donde se le quemó la casa, donde encontró al chico perdido; al pasar, se
//   acuerda. Y su lugar: adonde va en sus ratos libres.
// - Ratos libres con sentido: mirar el mar, tallar, cantar en la plaza, jugar a los dados con los amigos, caminar,
//   jugar con el perro; los viejos les cuentan a los chicos su vida (y así la historia del pueblo pasa de mano).
// - La cena en familia; el cariño de pareja que se cuida o se gasta; las discusiones y las reconciliaciones; los
//   aniversarios.
// - Cómo ve su vida: conforme, feliz, con altibajos o desencantado, y por qué.
// - Cuando duda entre dos cosas, lo dice: "Dudé entre trabajar e ir al velorio de Haro. Fui al velorio: era mi amigo".
import type { Sim } from './sim';
import { Agent, Traits, Pastime, feel, nudge, opinion, remember, isAdult, ageYears, eat } from './agent';
import { BUILD, SKind, Skill, SKILL_LIST, Item } from './economy';
import { TICKS_PER_DAY, DAYS_PER_YEAR, clamp, dist, hourOf } from './core';
import { kinOf, noThink, isSick, topDuty, gatherGo } from './events';
import { think, MIND, firstPerson, dreamDo } from './cognition';
import * as nw from './news';

const gx = (a: Agent, m: string, f: string) => (a.sex === 'f' ? f : m);
const o_ = (a: Agent) => gx(a, 'o', 'a');
const lo = (a: Agent) => gx(a, 'lo', 'la');
const YEAR = TICKS_PER_DAY * DAYS_PER_YEAR;
const awake = (a: Agent) => a.plan?.steps[a.plan.i]?.op !== 'dormir';

// --------------------------------------------------------------- biografía
/** Algo que le pasó y lo marcó: queda en su biografía, con la edad que tenía. Lo "primero" pasa una sola vez. */
export function chapter(s: Sim, a: Agent | undefined, text: string, w: number, kind = '') {
  if (!a) return;
  if (kind.startsWith('primer') && a.bio.some(e => e.kind === kind)) return;
  a.bio.push({ t: s.tick, age: Math.floor(ageYears(a)), text, w, kind });
  if (a.bio.length > 28) {                                  // se olvida lo que menos lo marcó (nunca cómo empezó)
    let k = -1, low = Infinity;
    a.bio.forEach((e, i) => { if (i > 0 && e.w < low) { low = e.w; k = i; } });
    if (k > 0) a.bio.splice(k, 1);
  }
}
/** Cómo se cuenta su muerte. */
export function deathText(a: Agent, cause: string): string {
  if (cause === 'vejez') return `murió de ${gx(a, 'viejo', 'vieja')}`;
  if (cause === 'hambre' || cause === 'sed') return `murió de ${cause}`;
  if (cause === 'el parto' || cause === 'el naufragio') return `murió en ${cause}`;
  if (cause === 'enfermedad') return 'murió de una enfermedad';
  if (cause === 'fiebres de la infancia') return 'murió de fiebres';
  if (cause === 'sus heridas') return 'murió de sus heridas';
  if (cause.startsWith('se ')) return cause;                            // «se ahogó en la tormenta»
  const fight = cause.match(/^heridas tras la pelea con (.+)$/);
  if (fight) return `murió de las heridas de la pelea con ${fight[1]}`;
  return `murió: ${cause}`;
}
/** Aprendió un saber: de grande, con quién; de chico, todo junto ("de chico aprendió herboristería, medicina y moneda"). */
export function learned(s: Sim, a: Agent, what: string, teacher: string) {
  const age = Math.floor(ageYears(a));
  if (age >= 14) { chapter(s, a, `aprendió ${what}${teacher ? ` con ${teacher}` : ''}`, 0.6, 'saber'); return; }
  const e = a.bio.find(x => x.kind === 'saberChico');
  if (!e) { chapter(s, a, `de chic${o_(a)} aprendió ${what}`, 0.45, 'saberChico'); return; }
  const items = (e.kind2 ?? e.text.replace(/^de chic[oa] aprendió /, '')).split('|').filter(Boolean);
  if (!items.includes(what)) items.push(what);
  e.kind2 = items.join('|');
  const shown = items.slice(0, 3), more = items.length - shown.length;
  e.text = `de chic${o_(a)} aprendió ${more > 0 ? `${shown.join(', ')} y ${more === 1 ? 'un saber más' : `${more} saberes más`}` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} y ${shown[shown.length - 1]}` : shown[0]}`;
}
/** Su vida en pocas líneas, de lo más viejo a lo más nuevo (lo que más lo marcó). */
export function lifeLines(a: Agent, max = 8): { age: number; text: string }[] {
  const top = [...a.bio].sort((p, q) => q.w - p.w).slice(0, max);
  return a.bio.filter(e => top.includes(e)).map(e => ({ age: e.age, text: e.text }));
}

// --------------------------------------------------------------- quién es
const TRADE: Record<Skill, [string, string]> = {
  tala: ['leñador', 'leñadora'], cantera: ['cantero', 'cantera'], carpinteria: ['carpintero', 'carpintera'],
  construccion: ['albañil', 'albañil'], agricultura: ['granjero', 'granjera'], cocina: ['cocinero', 'cocinera'],
  herboristeria: ['herbolario', 'herbolaria'], comercio: ['comerciante', 'comerciante'], retorica: ['orador', 'oradora'],
  lucha: ['peleador', 'peleadora'], alfareria: ['alfarero', 'alfarera'], herreria: ['herrero', 'herrera'],
  ciencia: ['científico', 'científica'], mecanica: ['mecánico', 'mecánica'], pesca: ['pescador', 'pescadora'],
};
const SHOP_TRADE: Partial<Record<SKind, [string, string]>> = {
  panaderia: ['panadero', 'panadera'], botica: ['boticario', 'boticaria'], taller: ['carpintero', 'carpintera'],
  granja: ['granjero', 'granjera'], mercado: ['mercader', 'mercader'], horno: ['alfarero', 'alfarera'],
  fragua: ['herrero', 'herrera'], almacen: ['almacenero', 'almacenera'],
  universidad: ['profesor', 'profesora'], fabrica: ['fabricante', 'fabricante'], laboratorio: ['científico', 'científica'],
};
/** Quien trabaja para otro: en la fábrica es obrero, no fabricante. */
const JOB_TRADE: Partial<Record<SKind, [string, string]>> = { fabrica: ['obrero', 'obrera'] };
/** Su oficio, dicho como se dice en el pueblo. */
export function tradeOf(s: Sim, a: Agent): string {
  const f = a.sex === 'f' ? 1 : 0;
  if (a.role === 'presidente') return gx(a, 'presidente', 'presidenta');
  if (a.role === 'guardia') return 'guardia';
  const shop = a.owns.map(id => s.structById(id)).find(st => !!st && st.built && SHOP_TRADE[st.kind]);
  if (shop) return SHOP_TRADE[shop.kind]![f];
  const job = a.job ? s.structById(a.job.at) : undefined;
  if (job && (JOB_TRADE[job.kind] ?? SHOP_TRADE[job.kind])) return (JOB_TRADE[job.kind] ?? SHOP_TRADE[job.kind])![f];
  const best = SKILL_LIST.filter(k => k !== 'lucha' && k !== 'retorica').reduce((p, q) => (a.skills[q] > a.skills[p] ? q : p), 'tala' as Skill);
  return a.skills[best] > 0.3 ? TRADE[best][f] : '';
}
/** De qué oficio es un oficio (para la vocación): el negocio que tendría, o el saber que le hace falta. */
function vocationOf(s: Sim, b: Agent): string {
  const shop = [...b.owns, b.job?.at ?? 0].map(id => s.structById(id)).find(st => !!st && st.built && SHOP_TRADE[st.kind]);
  if (shop) return shop.kind;
  const best = SKILL_LIST.filter(k => k !== 'lucha').reduce((p, q) => (b.skills[q] > b.skills[p] ? q : p), 'tala' as Skill);
  return b.skills[best] > 0.3 ? `oficio:${best}` : '';
}
export function vocationName(a: Agent): string {
  const v = a.vocation, f = a.sex === 'f' ? 1 : 0;
  if (!v) return '';
  if (v.startsWith('oficio:')) return TRADE[v.slice(7) as Skill]?.[f] ?? '';
  return SHOP_TRADE[v as SKind]?.[f] ?? '';
}
/** Quién es, en pocas palabras: su oficio, su familia, de dónde viene y lo que hizo. */
export function identity(s: Sim, a: Agent): string[] {
  const out: string[] = [];
  const y = ageYears(a);
  const orphan = a.bio.find(e => e.kind === 'orfandad' && e.age < 13);
  if (y < 15) {
    out.push(y < 3 ? 'bebé' : gx(a, 'chico', 'chica'));
    if (orphan) out.push(gx(a, 'huérfano', 'huérfana'));
    const f = s.byId(a.childFriend); if (f && f.alive) out.push(`amig${o_(a)} de ${f.name}`);
    const idol = s.byId(a.idol); if (idol && y >= 6) out.push(`quiere ser como ${idol.name}`);
    return out.slice(0, 3);
  }
  const trade = tradeOf(s, a); if (trade) out.push(trade);
  if (!a.partner && a.bio.some(e => e.kind === 'viudez')) out.push(gx(a, 'viudo', 'viuda'));
  const kids = a.children.map(id => s.byId(id)).filter((k): k is Agent => !!k && k.alive);
  const grand = kids.flatMap(k => k.children).filter(id => s.byId(id)?.alive).length;
  if (grand) out.push(`${gx(a, 'abuelo', 'abuela')} de ${grand === 1 ? s.byId(kids.flatMap(k => k.children).find(id => s.byId(id)?.alive)!)!.name : grand}`);
  else if (kids.length) out.push(`${gx(a, 'padre', 'madre')} de ${kids.length === 1 ? kids[0].name : kids.length}`);
  if (a.bio.some(e => e.kind === 'naufrago')) out.push('llegó del mar');
  else if (a.bio.some(e => e.kind === 'fundador')) out.push(gx(a, 'de los fundadores', 'de las fundadoras'));
  if (orphan) out.push(gx(a, 'huérfano de chico', 'huérfana de chica'));
  if (a.role !== 'presidente' && a.bio.some(e => e.kind === 'presidencia')) out.push(gx(a, 'ex presidente', 'ex presidenta'));
  const deed = a.bio.filter(e => e.kind === 'rescate').slice(-1)[0];
  const saved = deed?.text.match(/encontró a (\S+)/)?.[1];
  if (saved) out.push(`${gx(a, 'el', 'la')} que rescató a ${saved}`);
  return out.slice(0, 4);
}

// --------------------------------------------------------------- el carácter cambia con lo vivido
const ADJ: Record<keyof Traits, [string, string, string, string]> = {   // [más m, más f, menos m, menos f]
  industria: ['más trabajador', 'más trabajadora', 'más desganado', 'más desganada'],
  ambicion: ['más ambicioso', 'más ambiciosa', 'menos ambicioso', 'menos ambiciosa'],
  empatia: ['más compasivo', 'más compasiva', 'más duro', 'más dura'],
  agresion: ['más brusco', 'más brusca', 'más manso', 'más mansa'],
  curiosidad: ['más curioso', 'más curiosa', 'más cerrado', 'más cerrada'],
  codicia: ['más agarrado', 'más agarrada', 'más desprendido', 'más desprendida'],
  valor: ['más valiente', 'más valiente', 'más miedoso', 'más miedosa'],
};
/** Lo vivido le cambia el carácter, de a poco y hasta cierto punto (nadie se vuelve otro). Cuando el cambio ya se nota,
 *  queda en su historia: "desde que murió Kael, se volvió más cerrada". */
export function shape(s: Sim, a: Agent, k: keyof Traits, d: number, why: string, quiet = false, mine = '') {
  if (!MIND.on || !a.base) return;
  const before = a.traits[k] - a.base[k];
  const after = clamp(before + d, -0.25, 0.25);
  a.traits[k] = clamp(a.base[k] + after, 0.02, 0.98);
  if (quiet || Math.abs(after) < 0.1 || Math.abs(before) >= 0.1 || Math.sign(after) !== Math.sign(d)) return;
  const adj = ADJ[k][(after > 0 ? 0 : 2) + (a.sex === 'f' ? 1 : 0)];
  chapter(s, a, `${why}, se volvió ${adj}`, 0.55, `rasgo:${k}`);
  const m = mine || why;
  think(a, s, `${m.charAt(0).toUpperCase()}${m.slice(1)}, me volví ${adj}.`);
}

// --------------------------------------------------------------- lugares con memoria
/** Un lugar que le queda marcado (lindo o feo). why, en primera persona: "encontré a Osmo cuando se perdió". */
export function addPlace(s: Sim, a: Agent, x: number, z: number, why: string, f: number, mine = false) {
  if (!MIND.on) return;
  const near = a.places.find(p => !!p.mine === mine && dist(p.x, p.z, x, z) < 8);
  if (near) { if (mine || Math.abs(f) >= Math.abs(near.feel)) { near.why = why; near.feel = f; near.t = s.tick; near.x = x; near.z = z; } return; }
  a.places.push({ x, z, why, feel: f, t: s.tick, seen: s.tick, mine });
  if (a.places.length > 7) {
    let k = -1, low = Infinity;
    a.places.forEach((p, i) => { if (!p.mine && Math.abs(p.feel) < low) { low = Math.abs(p.feel); k = i; } });
    if (k >= 0) a.places.splice(k, 1);
  }
}
/** Al pasar por un lugar que le dice algo, se acuerda (no más de un recuerdo por día, ni del mismo lugar seguido). */
export function tickLife(s: Sim) {
  if (!MIND.on || s.tick % 4) return;
  const half = (s.tick >> 2) & 1;
  for (const a of s.agents) {
    if (!a.alive || (a.id & 1) !== half || !a.moving || !a.places.length || s.tick - a.recallAt < TICKS_PER_DAY) continue;
    for (const p of a.places) {
      if (p.mine || s.tick - p.seen < TICKS_PER_DAY * 20 || (a.x - p.x) ** 2 + (a.z - p.z) ** 2 > 49) continue;
      p.seen = s.tick; a.recallAt = s.tick;
      const yrs = Math.floor((s.tick - p.t) / YEAR);
      const when = yrs < 1 ? 'hace poco' : yrs === 1 ? 'hace un año' : `hace ${yrs} años`;
      if (p.feel > 0) { feel(a, 'alegria', 0.06, 'pasó por un lugar que le trae lindos recuerdos'); think(a, s, `Por acá ${p.why}, ${when}. Qué lindo recuerdo.`); }
      else { feel(a, p.feel < -0.5 ? 'pena' : 'inquietud', 0.07, 'pasó por un lugar que le trae malos recuerdos'); think(a, s, `Por acá ${p.why}, ${when}. No me gusta pasar por acá.`); }
      break;
    }
  }
}

// --------------------------------------------------------------- ratos libres
const PAST_DONE: Record<Pastime, string> = {
  mar: 'estuvo mirando el mar', tallar: 'estuvo tallando', cantar: 'cantó en la plaza', historias: 'les contó historias a los chicos',
  dados: 'jugó a los dados', pasear: 'salió a caminar', perro: 'jugó con el perro', pescar: 'estuvo pescando',
};
const PAST: Record<Pastime, string> = {
  mar: 'mirar el mar', tallar: 'tallar madera en la puerta de casa', cantar: 'cantar en la plaza', historias: 'contarles historias a los chicos',
  dados: 'jugar a los dados con los amigos', pasear: 'salir a caminar', perro: 'jugar con el perro', pescar: 'pescar en la orilla',
};
export const pastimeText = (a: Agent) => (a.pastime ? PAST[a.pastime] : '');
/** Lo que le gusta hacer, según cómo es (y lo que tiene cerca). */
function choosePastime(s: Sim, a: Agent): Pastime {
  const t = a.traits, home = s.structById(a.home);
  const wd = home ? s.world.waterDist(home.x, home.z) * 2 : 99;
  const sc: [Pastime, number][] = [
    ['mar', 0.3 + t.curiosidad * 0.3 + (wd < 40 ? 0.3 : 0) + (1 - t.industria) * 0.1],
    ['tallar', 0.2 + a.skills.carpinteria * 1.2 + t.industria * 0.3 + (a.know.has('carpinteria') ? 0.2 : 0)],
    ['cantar', 0.15 + t.empatia * 0.4 + (1 - t.agresion) * 0.2 + a.skills.retorica * 0.4],
    ['dados', 0.15 + t.codicia * 0.4 + t.agresion * 0.15 + (1 - t.empatia) * 0.1],
    ['pasear', 0.25 + t.curiosidad * 0.35 + t.valor * 0.1],
    ['pescar', 0.17 + (wd < 40 ? 0.32 : 0) + a.skills.pesca * 1.3 + (1 - t.agresion) * 0.08 + t.industria * 0.06],
  ];
  if (s.dogs.some(d => d.alive && d.owner === a.id)) sc.push(['perro', 0.6 + t.empatia * 0.3]);
  if (ageYears(a) >= 45) sc.push(['historias', 0.6 + t.empatia * 0.4 + a.skills.retorica * 0.5 + (ageYears(a) - 45) * 0.02]);
  return sc.map(([p, v]) => [p, v + s.rng.range(0, 0.25)] as [Pastime, number]).sort((p, q) => q[1] - p[1])[0][0];
}
/** Su lugar para los ratos libres: la orilla, un alto con vista, la plaza o la puerta de su casa. */
function pickSpot(s: Sim, a: Agent): { x: number; z: number } | null {
  const home = s.structById(a.home);
  const hx = home ? home.x : a.x, hz = home ? home.z : a.z;
  switch (a.pastime) {
    case 'mar': return s.world.nearestWater(hx, hz);
    case 'pescar': {                                                   // su lugar de pesca: el pesquero más cerca de casa
      s.ensureResource('pesca', a);
      const r = s.world.nearestRes('pesca', hx, hz, 200, true);
      return r ? { x: r.x, z: r.z } : s.world.nearestWater(hx, hz);
    }
    case 'pasear': {
      let best: { x: number; z: number } | null = null, bh = -Infinity;
      const comp = s.world.compAt(hx, hz);
      for (let k = 0; k < 16; k++) {
        const ang = s.rng.range(0, Math.PI * 2), r = s.rng.range(22, 48);
        const x = hx + Math.cos(ang) * r, z = hz + Math.sin(ang) * r;
        if (!s.world.walkable(x, z) || s.world.compAt(x, z) !== comp) continue;
        const h = s.world.heightAt(x, z);
        if (h > bh) { bh = h; best = { x, z }; }
      }
      return best;
    }
    case 'cantar': case 'historias': case 'dados': {
      const ang = a.id * 2.4, x = s.town.x + Math.cos(ang) * 3.5, z = s.town.z + Math.sin(ang) * 3.5;
      return s.world.walkable(x, z) ? { x, z } : { x: s.town.x, z: s.town.z };
    }
    default: return home ? { x: home.x + 1.6, z: home.z + 1.6 } : null;
  }
}
export function spotOf(s: Sim, a: Agent): { x: number; z: number; name: string } | null {
  const p = a.places.find(x => x.mine);
  if (!p) return null;
  const name = a.pastime === 'mar' || a.pastime === 'pescar' ? s.placeName(p.x, p.z) : a.pastime === 'pasear' ? `su lugar en ${s.placeName(p.x, p.z)}` : a.pastime === 'cantar' || a.pastime === 'historias' || a.pastime === 'dados' ? 'la plaza' : 'la puerta de su casa';
  return { x: p.x, z: p.z, name };
}
function setPastime(s: Sim, a: Agent, p: Pastime) {
  a.pastime = p;
  a.places = a.places.filter(x => !x.mine);
  const spot = pickSpot(s, a);
  if (spot) addPlace(s, a, spot.x, spot.z, 'mi lugar', 0.6, true);
}
/** Terminó el rato libre: le hace bien, y a veces a los demás también. */
export function pastimeDone(s: Sim, a: Agent, with_: number) {
  a.emo.pena = Math.max(0, a.emo.pena - 0.06); a.emo.inquietud = Math.max(0, a.emo.inquietud - 0.1);
  if (a.pastime) feel(a, 'alegria', 0.06, PAST_DONE[a.pastime]);
  const near = (r: number) => s.agentsNear(a.x, a.z, r, a.id).filter(b => !noThink(b) && awake(b));
  switch (a.pastime) {
    case 'mar':
      a.emo.pena = Math.max(0, a.emo.pena - 0.08);
      if (s.rng.chance(a.emo.pena > 0.2 ? 0.3 : 0.05)) think(a, s, a.emo.pena > 0.2 ? 'Mirar el mar me calma.' : 'Qué lindo está el mar hoy.');
      return;
    case 'cantar': {
      const hear = near(14);
      for (const b of hear) { feel(b, 'alegria', 0.04, `oyó cantar a ${a.name}`, a.id); nudge(b, a.id, { aff: 0.01 }); }
      if (hear.length && s.rng.chance(0.3)) { const b = s.rng.pick(hear); think(b, s, `Qué lindo canta ${a.name}.`); }
      a.needs.social = clamp(a.needs.social - 0.15 * Math.min(3, hear.length), 0, 1);
      return;
    }
    case 'pescar': {
      a.emo.inquietud = Math.max(0, a.emo.inquietud - 0.06);
      const n = a.inv.pescado ?? 0;
      if (n >= 2 && s.rng.chance(0.3)) think(a, s, n >= 5 ? `Hoy picaron como nunca: vuelvo con ${n} pescados.` : `Vuelvo con ${n} pescados para la cena.`);
      else if (!n && s.rng.chance(0.25)) think(a, s, 'Hoy no picó nada. Pero qué tranquilo se está en la orilla.');
      return;
    }
    case 'historias': {
      if (s.story?.who === a.id && s.story.heard.size) { a.needs.social = clamp(a.needs.social - 0.3, 0, 1); feel(a, 'alegria', 0.08, 'les contó historias a los chicos'); }
      return;
    }
    case 'dados': {
      const b = s.byId(with_);
      if (!b || !b.alive) return;
      nudge(a, b.id, { aff: 0.04 }); nudge(b, a.id, { aff: 0.04 });
      a.needs.social = clamp(a.needs.social - 0.35, 0, 1); b.needs.social = clamp(b.needs.social - 0.35, 0, 1);
      const [w, l] = s.rng.chance(0.5) ? [a, b] : [b, a];
      const bet = Math.min(l.coins, s.rng.int(1, 3));
      l.coins -= bet; w.coins += bet;
      if (bet && s.rng.chance(0.2)) think(l, s, `Perdí ${bet === 1 ? 'una moneda' : `${bet} monedas`} a los dados con ${w.name}. La próxima me desquito.`);
      return;
    }
    case 'tallar': {
      const kid = a.children.map(id => s.byId(id)).find(k => !!k && k.alive && ageYears(k) < 10 && k.home === a.home);
      if (kid && s.rng.chance(0.12)) {
        feel(kid, 'alegria', 0.3, `${a.name} le talló un juguete`, a.id); nudge(kid, a.id, { aff: 0.06 });
        think(kid, s, `${gx(a, 'Papá', 'Mamá')} me talló un juguete.`);
        think(a, s, `Le tallé un juguete a ${kid.name}. Le encantó.`);
      }
      return;
    }
    case 'perro': {
      const d = s.dogs.find(x => x.alive && x.owner === a.id);
      if (d) d.trust.set(a.id, Math.min(1, (d.trust.get(a.id) ?? 0) + 0.02));
      return;
    }
    default: if (s.rng.chance(0.1)) think(a, s, 'Desde acá arriba se ve todo el pueblo.');
  }
}
/** El viejo cuenta: a cada chico que se acerca, un pedazo de su vida (así la historia del pueblo pasa de mano). */
export function tellStory(s: Sim, a: Agent) {
  const st = s.story;
  if (!st || st.who !== a.id) return;
  // lo que vale la pena contar: la llegada, los rescates, las pérdidas, el casamiento, el fuego, el mando (no las lecciones)
  const dull = new Set(['nacimiento', 'muerte', 'saber', 'saberChico', 'primerTrabajo', 'reforma', 'grande', 'perro']);
  const told = a.bio.filter(e => e.w >= 0.6 && !dull.has(e.kind) && !e.kind.startsWith('rasgo'));
  if (!told.length) return;
  const pick = () => { let r = s.rng.next() * told.reduce((n, e) => n + e.w * e.w, 0); for (const e of told) { r -= e.w * e.w; if (r <= 0) return e; } return told[told.length - 1]; };
  for (const k of s.agentsNear(a.x, a.z, 14, a.id)) {
    if (ageYears(k) < 5 || ageYears(k) >= 15 || st.heard.has(k.id) || noThink(k)) continue;
    st.heard.add(k.id);
    nudge(k, a.id, { aff: 0.04, trust: 0.02 });
    feel(k, 'alegria', 0.06, `${a.name} contó historias`, a.id);
    const e = pick();
    const grand = k.parents.some(p => s.byId(p)?.parents.includes(a.id));
    const rel = grand ? gx(a, 'El abuelo', 'La abuela') : gx(a, 'El viejo', 'La vieja');
    think(k, s, `${rel} ${a.name} contó que, a los ${e.age} años, ${e.text}.`);
    if (k.heard.size < 40) remember(k, s.tick, `${rel} ${a.name} me contó que, a los ${e.age} años, ${e.text}`, 0.45, a.id);
  }
}
/** Con quién jugar a los dados: un amigo cerca y libre. */
export function cardMate(s: Sim, a: Agent): Agent | null {
  let best: Agent | null = null, bs = 0.3;
  for (const b of s.agentsNear(a.x, a.z, 60, a.id)) {
    if (!isAdult(b) || noThink(b) || !awake(b) || b.plan?.goal === 'deber' || b.plan?.goal === 'oficio') continue;
    const sc = (a.op.get(b.id)?.aff ?? 0) + (b.pastime === 'dados' ? 0.3 : 0);
    if (sc > bs) { bs = sc; best = b; }
  }
  return best;
}

// --------------------------------------------------------------- infancia
/** Con quién jugar: el amigo de siempre, o algún chico cerca; si un viejo cuenta historias en la plaza, allá van. */
export function playmate(s: Sim, a: Agent): Agent | null {
  const f = s.byId(a.childFriend);
  const free = (b: Agent) => b.alive && ageYears(b) >= 4 && ageYears(b) < 14 && !noThink(b) && awake(b) && b.plan?.goal !== 'escuela';
  if (f && free(f) && dist(a.x, a.z, f.x, f.z) < 70) return f;
  let best: Agent | null = null, bs = -Infinity;
  for (const b of s.agentsNear(a.x, a.z, 55, a.id)) {
    if (!free(b)) continue;
    const sc = (a.op.get(b.id)?.aff ?? 0) - Math.abs(ageYears(a) - ageYears(b)) * 0.05 - dist(a.x, a.z, b.x, b.z) * 0.01;
    if (sc > bs) { bs = sc; best = b; }
  }
  return best;
}
/** Terminaron de jugar: se quieren un poco más (o se pelean y al rato se amigan); así nace el amigo de la infancia. */
export function played(s: Sim, a: Agent, b: Agent) {
  for (const [x, y] of [[a, b], [b, a]] as [Agent, Agent][]) {
    x.needs.social = clamp(x.needs.social - 0.45, 0, 1);
    feel(x, 'alegria', 0.06, `jugó con ${y.name}`, y.id);
  }
  if (s.rng.chance(0.01 + (a.traits.agresion + b.traits.agresion) * 0.02)) {
    nudge(a, b.id, { aff: -0.1 }); nudge(b, a.id, { aff: -0.1 });
    think(a, s, `Me peleé con ${b.name}. No juego más con ${b.sex === 'f' ? 'ella' : 'él'}.`);
    return;
  }
  if (a.inner.some(t => t.text.startsWith(`Me peleé con ${b.name}.`))) think(a, s, `Ya nos amigamos con ${b.name}.`);
  const w = 0.05 + (a.traits.empatia + b.traits.empatia) * 0.02;
  nudge(a, b.id, { aff: w, trust: 0.03 }); nudge(b, a.id, { aff: w, trust: 0.03 });
  if (!a.childFriend && !b.childFriend && opinion(a, b.id).aff > 0.55 && opinion(b, a.id).aff > 0.55) {
    a.childFriend = b.id; b.childFriend = a.id;
    for (const [x, y] of [[a, b], [b, a]] as [Agent, Agent][]) {
      chapter(s, x, `se hizo amig${o_(x)} de ${y.name}, su amig${o_(y)} de la infancia`, 0.6, 'primerAmigo');
      think(x, s, `${y.name} es mi mejor amig${o_(y)}.`);
    }
  }
}
/** De chico se admira a alguien (casi siempre un padre; a veces otro) y se quiere ser como él. */
function chooseIdol(s: Sim, a: Agent) {
  let best: Agent | null = null, bs = 0.45;
  for (const [id, o] of a.op) {
    const b = s.byId(id);
    if (!b || !b.alive || !isAdult(b)) continue;
    const sc = o.aff + (a.parents.includes(id) ? 0.35 : 0) + Math.min(0.4, b.status * 0.01) + Math.min(0.3, b.fame * 0.01) + (tradeOf(s, b) ? 0.1 : 0);
    if (sc > bs) { bs = sc; best = b; }
  }
  if (!best || best.id === a.idol) return;
  const v = vocationOf(s, best);
  a.idol = best.id; if (v) a.vocation = v;
  const tr = vocationName(a);
  think(a, s, `Cuando sea grande quiero ser como ${best.name}${tr ? `: ${tr}` : ''}.`);
}
/** Lo que soñó de chico pesa en lo que quiere de grande: el negocio de su ídolo. */
export function vocationShop(a: Agent): SKind | null {
  return a.vocation && !a.vocation.startsWith('oficio:') ? a.vocation as SKind : null;
}

// --------------------------------------------------------------- la cena en familia
/** La familia se sienta a la mesa: se cuentan el día, los chicos se van pareciendo a los padres, la pareja se cuida
 *  (o discute, si el día fue malo; y al otro día se amigan). Una vez por casa y por día. */
export function dinner(s: Sim, a: Agent) {
  a.dinnerDay = s.day;
  const home = s.structById(a.home);
  if (!home) return;
  // algo de comer, si hay hambre: de lo que lleva o de lo que hay en la casa
  if (a.needs.hambre > 0.25) {
    const FOOD: Item[] = ['pan', 'pescado', 'grano', 'baya'];
    const food = FOOD.find(i => (a.inv[i] ?? 0) > 0) ?? FOOD.find(i => (home.stock[i] ?? 0) > 0);
    if (food) { if ((a.inv[food] ?? 0) <= 0) { home.stock[food] = (home.stock[food] ?? 0) - 1; a.inv[food] = (a.inv[food] ?? 0) + 1; } eat(a, food); }
  }
  if ((s.dinners.get(home.id) ?? -1) === s.day) return;
  const fam = s.agents.filter(b => b.alive && b.home === home.id && dist(b.x, b.z, home.x, home.z) < 7 && awake(b) && !noThink(b));
  if (fam.length < 2) return;
  s.dinners.set(home.id, s.day);
  for (const x of fam) {
    x.dinnerDay = s.day;
    x.needs.social = clamp(x.needs.social - 0.25, 0, 1);
    for (const y of fam) if (x !== y) { nudge(x, y.id, { aff: 0.015 }); nw.share(s, x, y); }
  }
  // los chicos se van pareciendo a los padres
  const parents = fam.filter(x => isAdult(x));
  for (const k of fam.filter(x => ageYears(x) < 15 && ageYears(x) >= 3)) {
    const ps = parents.filter(p => k.parents.includes(p.id));
    if (!ps.length) continue;
    for (const t of ['empatia', 'agresion', 'industria', 'codicia'] as (keyof Traits)[]) {
      const avg = ps.reduce((n, p) => n + p.traits[t], 0) / ps.length;
      shape(s, k, t, (avg - k.traits[t]) * 0.004, '', true);
    }
  }
  // la pareja
  const pa = fam.find(x => x.partner && fam.some(y => y.id === x.partner));
  if (!pa) return;
  const pb = s.byId(pa.partner)!;
  const stress = (x: Agent) => Math.max(x.needs.hambre - 0.4, x.emo.enojo, x.emo.inquietud - 0.2, x.needs.dolor - 0.3, 0);
  const st = stress(pa) + stress(pb), calm = (pa.traits.empatia + pb.traits.empatia) / 2;
  const cold = clamp(0.35 - opinion(pa, pb.id).aff, 0, 1) + clamp(0.35 - opinion(pb, pa.id).aff, 0, 1);
  if (s.rng.chance(clamp(0.008 + st * 0.12 * (1.2 - calm) + cold * 0.05, 0, 0.3))) {
    for (const [x, y] of [[pa, pb], [pb, pa]] as [Agent, Agent][]) { nudge(x, y.id, { aff: -0.07 }); feel(x, 'enojo', 0.25, `discutió con ${y.name}`, y.id); }
    think(pa, s, `Discutí con ${pb.name} en la cena. Estoy ${gx(pa, 'cansado', 'cansada')} de todo.`);
    think(pb, s, `${pa.name} se la agarró conmigo en la cena. No era para tanto.`);
    if (s.rng.chance(0.15)) s.log(`${pa.name} y ${pb.name} discuten en la cena`, 'social');
  } else if ((pa.emo.about.enojo === pb.id && pa.emo.enojo > 0.1) || (pb.emo.about.enojo === pa.id && pb.emo.enojo > 0.1)) {
    for (const [x, y] of [[pa, pb], [pb, pa]] as [Agent, Agent][]) {
      if (x.emo.about.enojo === y.id) { x.emo.enojo = 0; delete x.emo.about.enojo; delete x.emo.why.enojo; }
      nudge(x, y.id, { aff: 0.06 });
    }
    think(pa, s, `Con ${pb.name} nos amigamos en la cena.`);
  } else for (const [x, y] of [[pa, pb], [pb, pa]] as [Agent, Agent][]) nudge(x, y.id, { aff: 0.02 });
}

// --------------------------------------------------------------- cómo ve su vida
type Part = { w: number; t3: string; t1: string };
/** El balance de su vida: lo que tiene, lo que perdió, lo que logró. Sale una frase (y lo que siente de eso). */
export function appraiseLife(s: Sim, a: Agent) {
  const good: Part[] = [], bad: Part[] = [];
  const g = (w: number, t3: string, t1: string) => good.push({ w, t3, t1 });
  const b = (w: number, t3: string, t1: string) => bad.push({ w, t3, t1 });
  const p = a.partner ? s.byId(a.partner) : undefined;
  if (p && p.alive) { const aff = opinion(a, p.id).aff; if (aff > 0.25) g(0.06 + aff * 0.08, `${p.name}`, `${p.name}`); else b(0.1, `cómo está con ${p.name}`, `cómo estoy con ${p.name}`); }
  else {
    const wid = a.bio.filter(e => e.kind === 'viudez').slice(-1)[0];
    if (wid) { const yrs = (s.tick - wid.t) / YEAR; b(Math.max(0.06, 0.3 - yrs * 0.03), wid.text.replace(/^murió /, 'la muerte de ').replace(/,.*$/, ''), wid.text.replace(/^murió /, 'la muerte de ').replace(/,.*$/, '')); }
    else if (ageYears(a) > 28) b(0.12, 'no haber formado pareja', 'no haber formado pareja');
  }
  const kids = a.children.map(id => s.byId(id)).filter((k): k is Agent => !!k && k.alive);
  if (kids.length) g(Math.min(0.15, 0.05 + kids.length * 0.03), kids.length === 1 ? `${kids[0].name}` : 'sus hijos', kids.length === 1 ? `${kids[0].name}` : 'mis hijos');
  for (const e of a.bio.filter(x => x.kind === 'muerteHijo' && s.tick - x.t < YEAR * 15)) b(Math.max(0.1, 0.28 - (s.tick - e.t) / YEAR * 0.012), e.text.replace(/^murió /, 'la muerte de '), e.text.replace(/^murió /, 'la muerte de ').replace(/\bsu\b/, 'mi'));
  const y = ageYears(a), here = (s.tick - (a.bio[0]?.t ?? 0)) / YEAR;   // cuánto hace que vive en la isla
  if (y < 30) g(0.1 * (30 - y) / 15, 'toda la vida por delante', 'toda la vida por delante');
  const own = s.structs.find(st => st.built && st.kind === 'choza' && st.owner === a.id);
  if (own) g(0.08, 'su casa', 'mi casa'); else if (!a.home && here > 2) b(0.15, 'no tener casa', 'no tener casa');
  else if (s.agents.filter(x => x.alive && x.home === a.home).length >= 6) b(0.06, 'vivir amontonados', 'vivir amontonados');
  const shop = a.owns.map(id => s.structById(id)).find(st => !!st && st.built && BUILD[st.kind].sells.length > 0);
  if (shop) g(0.08, `su ${BUILD[shop.kind].label.toLowerCase()}`, `mi ${BUILD[shop.kind].label.toLowerCase()}`);
  else if (a.job) g(0.03, 'su trabajo', 'mi trabajo');
  else if (a.coins < 5 && isAdult(a)) b(0.08, 'la pobreza', 'no tener ni para comer');
  const friends = a.beliefs.filter(x => x.kind === 'amigo').length;
  if (friends) g(Math.min(0.1, friends * 0.03), friends === 1 ? `su amistad con ${s.byId(a.beliefs.find(x => x.kind === 'amigo')!.about)?.name ?? '?'}` : 'sus amigos', friends === 1 ? `mi amistad con ${s.byId(a.beliefs.find(x => x.kind === 'amigo')!.about)?.name ?? '?'}` : 'mis amigos');
  if (a.needs.social > 0.75) b(0.1, 'la soledad', 'la soledad');
  if (a.achieved.length) g(Math.min(0.12, a.achieved.length * 0.04), `haber logrado ${dreamDo(a.achieved[a.achieved.length - 1])}`, `haber logrado ${firstPerson(dreamDo(a.achieved[a.achieved.length - 1]))}`);
  const stuck = a.aspir.find(x => s.tick - x.since > YEAR * 8);
  if (stuck) b(0.06, `no haber podido ${dreamDo(stuck.label).replace(/^que /, 'lograr que ')}`, `no haber podido ${firstPerson(dreamDo(stuck.label)).replace(/^que /, 'lograr que ')}`);
  if (a.bio.some(e => e.kind === 'renuncia')) b(0.05, 'lo que no pudo ser', 'lo que no pudo ser');
  if (a.health < 0.5 || isSick(a)) b(0.15, 'la salud', 'la salud');
  if (ageYears(a) > 65) b(0.05, 'los años', 'los años');
  if (a.status > 40) g(0.05, 'el respeto del pueblo', 'el respeto del pueblo');
  else if (a.status < 0) b(0.05, 'que no lo tengan en cuenta', 'que no me tengan en cuenta');
  if (a.crimes > 2 || s.gov.outlaws.has(a.id)) b(0.1, 'su mala fama', 'mi mala fama');
  if (a.grudge && s.byId(a.grudge)?.alive) b(0.05, `lo de ${s.byId(a.grudge)!.name}`, `lo de ${s.byId(a.grudge)!.name}`);
  const sum = good.reduce((n, x) => n + x.w, 0) - bad.reduce((n, x) => n + x.w, 0);
  const prev = a.lifeSat;
  a.lifeSat = clamp(0.42 + sum, 0, 1);
  good.sort((x, y) => y.w - x.w); bad.sort((x, y) => y.w - x.w);
  const verdict = a.lifeSat >= 0.82 ? 'feliz con su vida' : a.lifeSat >= 0.6 ? 'conforme con su vida' : a.lifeSat >= 0.4 ? 'con altibajos' : gx(a, 'desencantado con su vida', 'desencantada con su vida');
  const uniq = (xs: Part[]) => xs.filter((x, i) => !xs.slice(0, i).some(y => y.t3.includes('casa') && x.t3.includes('casa')));
  const top = uniq(good).slice(0, 2);
  const has = top.map(x => x.t3).join(' y ');
  a.lifeWhy = a.lifeSat < 0.4
    ? `${verdict}${bad.length ? `: le pesa ${bad[0].t3}` : ''}${has ? `; lo bueno: ${has}` : ''}`
    : `${verdict}${has ? `: ${has}` : ''}${bad.length ? `; le pesa ${bad[0].t3}` : ''}`;
  if (!MIND.on) return;
  // lo dice para sí cuando cambia (o cada tanto)
  const cat = (v: number) => (v >= 0.82 ? 3 : v >= 0.6 ? 2 : v >= 0.4 ? 1 : 0);
  if (cat(prev) !== cat(a.lifeSat) || s.rng.chance(0.25)) {
    const me = top.map(x => x.t1).join(' y ');
    if (a.lifeSat < 0.4) think(a, s, `No sé qué hice con mi vida.${bad.length ? ` Me pesa ${bad[0].t1}.` : ''}${me ? ` Lo bueno: ${me}.` : ''}`);
    else {
      const v1 = a.lifeSat >= 0.82 ? 'Soy feliz' : a.lifeSat >= 0.6 ? 'Estoy conforme con mi vida' : 'Mi vida tiene de todo';
      think(a, s, `${v1}${me ? `: ${me}` : ''}.${bad.length ? ` Me pesa ${bad[0].t1}.` : ''}`);
    }
  }
  if (a.lifeSat < 0.3) { feel(a, 'pena', 0.08, 'siente que no llegó a nada'); a.dreamAt -= YEAR * 0.25; }   // y busca un cambio
  else if (a.lifeSat > 0.75) feel(a, 'alegria', 0.05, 'está en paz con su vida');
}

// --------------------------------------------------------------- dudar en voz alta
const DO: Record<string, string> = {
  oficio: 'trabajar', fundar: 'seguir con mi obra', compania: 'ir a ver a alguien', pareja: 'buscar pareja', poder: 'meterme en política',
  venganza: 'ajustar cuentas', cena: 'cenar con los míos', jugar: 'jugar', cobijo: 'buscar dónde vivir', escuela: 'ir a la escuela',
  hijo: 'buscar un hijo', robar: 'robar algo', orden: 'perseguir al proscrito', guardar: 'guardar lo que llevo', perro: 'ocuparme del perro', viaje: 'seguir viaje',
  reconocer: 'recorrer la isla', campamento: 'volver al fuego',
};
function doText(s: Sim, a: Agent, goal: string, chosen = false): string {
  if (chosen && goal === 'compania' && a.plan?.goal === 'compania') {
    const who = a.plan.steps[0]?.label.match(/(?:a ver a|buscar a) (.+)$/)?.[1];
    if (who) return `ir a ver a ${who}`;
  }
  if (goal === 'ocio') return firstPerson(pastimeText(a)).replace(/^caminar hasta mi lugar$/, 'salir a caminar') || 'descansar';
  if (goal === 'deber') {
    const t = topDuty(s, a);
    if (!t) return 'cumplir con lo mío';
    const w = s.byId(t.d.who)?.name ?? '?';
    switch (t.d.kind) {
      case 'reunion': { const gg = s.gatherings.find(x => x.id === t.d.ref); return gg ? (gg.kind === 'boda' && gg.who.includes(a.id) ? 'casarme' : gatherGo(gg, a)) : 'ir a la reunión'; }
      case 'visita': return `visitar a ${w}`;
      case 'disculpa': return `pedirle perdón a ${w}`;
      case 'agradecer': return `llevarle algo a ${w}`;
      case 'ayudar': return `ayudar a ${w} con su obra`;
      case 'ensenar': return `enseñarle a ${w}`;
      case 'acompanar': return `pasar a ver a ${w}`;
      case 'tumba': return `llevarle flores a ${w}`;
      default: return 'cumplir con lo mío';
    }
  }
  return DO[goal] ?? goal;
}
function becauseText(s: Sim, a: Agent, goal: string): string {
  const e = a.emo;
  switch (goal) {
    case 'deber': {
      const t = topDuty(s, a); const b = t ? s.byId(t.d.who) : undefined;
      if (!t || !b) return 'es lo que corresponde';
      const close = kinOf(a, b) || (a.op.get(b.id)?.aff ?? 0) > 0.4;
      if (t.d.kind === 'ayudar' || t.d.kind === 'ensenar' || t.d.kind === 'acompanar') return `se lo prometí a ${b.name}`;
      if (t.d.kind === 'disculpa') return 'no puedo seguir así';
      if (t.d.kind === 'reunion') return close ? `${b.name} era de los míos` : 'hay que estar';
      return close ? `${b.name} me importa` : 'es lo que corresponde';
    }
    case 'oficio': return a.coins < 6 ? 'necesito las monedas' : a.aspir.some(x => x.kind === 'fortuna' || x.kind === 'negocio') ? `quiero ${firstPerson(dreamDo(a.aspir.find(x => x.kind === 'fortuna' || x.kind === 'negocio')!.label))}` : 'el trabajo no espera';
    case 'fundar': return a.aspir[0] ? `quiero ${firstPerson(dreamDo(a.aspir[0].label))}` : 'quiero algo mío';
    case 'compania': return e.pena > 0.35 ? 'necesito hablar con alguien' : 'tengo ganas de ver gente';
    case 'ocio': return e.pena > 0.3 || e.inquietud > 0.3 ? 'necesito despejarme' : 'me hace bien';
    case 'cena': return 'a la noche se come en familia';
    case 'pareja': return `no quiero estar ${gx(a, 'solo', 'sola')}`;
    case 'poder': return 'quiero que me tengan en cuenta';
    case 'venganza': return `lo que me hizo ${s.byId(a.grudge)?.name ?? '?'} no queda así`;
    case 'jugar': return 'quiero jugar';
    case 'cobijo': return 'necesito un techo';
    case 'reconocer': return 'no sabemos ni dónde estamos';
    case 'campamento': return 'de noche hace falta el fuego';
    case 'hijo': return 'queremos tener un hijo';
    case 'viaje': return 'ya estoy en camino';
    case 'perro': { const d = s.dogs.find(x => x.alive && (x.owner === a.id || x.keeper === a.id)); return d ? `${d.name} me necesita` : 'el perro me necesita'; }
    default: return 'es lo que hay que hacer';
  }
}
const QUIET = new Set(['sed', 'hambre', 'sueno', 'dolor', 'miedo', 'vagar', 'escuela', 'guardar']);
/** Cuando dos cosas pesan casi lo mismo, se nota que duda: queda dicho qué eligió y por qué. */
export function deliberate(s: Sim, a: Agent, chosen: string, u1: number, other: string, u2: number) {
  if (!MIND.on || QUIET.has(chosen) || QUIET.has(other) || chosen === other || u2 < u1 * 0.86 || s.tick - a.delibAt < TICKS_PER_DAY / 4 || ageYears(a) < 8) return;
  const x = doText(s, a, chosen, true), y = doText(s, a, other);
  if (x === y) return;
  const y2 = /^h?i/.test(y) && !/^hie/.test(y) ? `e ${y}` : `y ${y}`;
  const text = `Dudé entre ${x} ${y2}. Me decidí por ${x}: ${becauseText(s, a, chosen)}.`;
  if (text === a.delibLast && s.tick - a.delibAt < TICKS_PER_DAY * 8) return;   // la misma duda de siempre ya no se anota
  a.delibAt = s.tick; a.delibLast = text;
  think(a, s, text);
}

// --------------------------------------------------------------- cada día
/** Una vez por día: la infancia (ídolo, vocación), el paso a grande, el pasatiempo, los años, los aniversarios, el
 *  cariño de pareja que se gasta si no se cuida, y cada tanto el balance de la vida. */
export function dailyLife(s: Sim) {
  if (!MIND.on) return;
  for (const a of s.agents) {
    if (!a.alive) continue;
    const y = ageYears(a), stagger = (s.day + a.id) % 6 === 0;
    if (y >= 6 && y < 15 && stagger) chooseIdol(s, a);
    // se hace grande: lo que quiso ser de chico
    if (y >= 15 && y < 16 && !a.bio.some(e => e.kind === 'grande')) {
      const idol = s.byId(a.idol), tr = vocationName(a);
      chapter(s, a, idol ? `de chic${o_(a)} admiraba a ${idol.name}${tr ? ` y quería ser ${tr}` : ''}` : 'se hizo grande', 0.5, 'grande');
      if (idol) think(a, s, `Ya soy grande. ${tr ? `Quiero ser ${tr}, como ${idol.name}.` : `Quiero ser como ${idol.name}.`}`);
    }
    // el pasatiempo: se elige de grande; de viejo, se cuentan historias
    if (y >= 15 && (!a.pastime || (y >= 48 && a.pastime !== 'historias' && stagger && s.rng.chance(0.12))
      || (a.pastime === 'perro' && !s.dogs.some(d => d.alive && d.owner === a.id)))) setPastime(s, a, choosePastime(s, a));
    else if (a.pastime && !a.places.some(p => p.mine) && stagger) { const sp = pickSpot(s, a); if (sp) addPlace(s, a, sp.x, sp.z, 'mi lugar', 0.6, true); }
    // los años
    if ((s.day + a.id) % DAYS_PER_YEAR === 0) {
      if (y >= 13 && y < 20) { shape(s, a, 'agresion', 0.01, 'con la adolescencia', true); shape(s, a, 'curiosidad', 0.008, '', true); }
      if (y >= 45) { shape(s, a, 'ambicion', -0.012, 'con los años'); shape(s, a, 'empatia', 0.006, 'con los años'); shape(s, a, 'agresion', -0.008, 'con los años'); }
    }
    // aniversario de casados
    if (a.wed && s.tick - a.wed >= YEAR && Math.floor((s.tick - a.wed) / TICKS_PER_DAY) % DAYS_PER_YEAR === 0) {
      const n = Math.floor((s.tick - a.wed) / YEAR), p = s.byId(a.partner);
      const ys = n === 1 ? 'un año' : `${n} años`;
      if (p && p.alive) { feel(a, 'alegria', 0.2, `cumplió ${ys} de casad${o_(a)} con ${p.name}`, p.id); nudge(a, p.id, { aff: 0.04 }); think(a, s, `Hoy hace ${ys} que nos casamos con ${p.name}.`); }
      else if (a.bio.some(e => e.kind === 'viudez')) { feel(a, 'pena', 0.2, 'el aniversario de su casamiento'); think(a, s, `Hoy hace ${n} años que me casé. ${a.bio.filter(e => e.kind === 'viudez').slice(-1)[0].text.replace(/^murió /, '').replace(/,.*$/, '')}... cuánto l${o_(a) === 'o' ? 'a' : 'o'} extraño.`); }
    }
    // la pareja que no comparte la mesa en días se va enfriando
    if (a.partner && a.home && s.day - a.dinnerDay > 5 && !a.trip) nudge(a, a.partner, { aff: -0.004 });
    if (isAdult(a) && (s.day + a.id) % 9 === 0) appraiseLife(s, a);
  }
}
