// Los dones de la isla: lo único que puede hacer el jugador. No da órdenes: cambia las circunstancias (llueve, se
// cargan de frutos los arbustos, alguien tiene un momento de lucidez, el mar trae a alguien, cae un rayo) y cada
// habitante reacciona por su cuenta, como reaccionaría a cualquier cosa que le pasa.
// También acá vive el tiempo (la lluvia natural): el don de la lluvia sólo la llama.
import type { Sim } from './sim';
import { Agent, feel, remember, ageYears, injure } from './agent';
import { clamp, dist, TICKS_PER_DAY, DAYS_PER_YEAR, WORLD } from './core';
import { BUILD } from './economy';
import { BOAT, type Bote, type BoatKind, elBote } from './boats';
import * as ev from './events';
import * as cg from './cognition';

export type PowerId = 'lluvia' | 'frutos' | 'inspirar' | 'naufrago' | 'rayo' | 'tormenta';
export interface Power { id: PowerId; name: string; cost: number; target: 'nada' | 'lugar' | 'alma'; hint: string; aim: string; }
export const POWERS: Power[] = [
  { id: 'lluvia', name: 'Lluvia', cost: 30, target: 'nada', aim: '',
    hint: 'Llueve unas horas: reverdece lo comido, se apagan los fuegos y la tierra rinde más unos días.' },
  { id: 'frutos', name: 'Frutos', cost: 25, target: 'lugar', aim: 'Elegí dónde se cargan de frutos los arbustos',
    hint: 'Los arbustos de un lugar amanecen cargados de bayas.' },
  { id: 'inspirar', name: 'Inspirar', cost: 20, target: 'alma', aim: 'Elegí a quién inspirar',
    hint: 'Alguien siente de golpe que puede con todo: descubre algo, entiende lo que aprendía o se le afina la mano.' },
  { id: 'naufrago', name: 'Náufrago', cost: 45, target: 'nada', aim: '',
    hint: 'El mar trae a alguien a la playa. Si lo ayudan o no, lo deciden ellos.' },
  { id: 'rayo', name: 'Rayo', cost: 35, target: 'lugar', aim: 'Elegí dónde cae el rayo',
    hint: 'Cae un rayo: parte un árbol o prende una casa de madera. Ellos verán si apagan el fuego.' },
  { id: 'tormenta', name: 'Tormenta', cost: 45, target: 'nada', aim: '',
    hint: 'Se pone negro el cielo sobre el mar: viento, lluvia a cántaros y rayos. Los que están en el agua corren a la orilla.' },
];
export const powerById = (id: PowerId) => POWERS.find(p => p.id === id)!;

/** «del bosque del norte», «de la costa del este». */
const de = (place: string) => (place.startsWith('el ') ? `del ${place.slice(3)}` : `de ${place}`);
const en = (place: string) => `en ${place}`;

/** Usa un don. Devuelve null si salió, o por qué no se pudo (y entonces no cuesta nada). */
export function cast(s: Sim, id: PowerId, x = 0, z = 0, who = 0): string | null {
  switch (id) {
    case 'lluvia': return rain(s, false);
    case 'frutos': return bounty(s, x, z);
    case 'inspirar': return inspire(s, s.byId(who));
    case 'naufrago': return castaway(s);
    case 'rayo': return lightning(s, x, z);
    case 'tormenta': return brewStorm(s, false);
  }
}

// ------------------------------------------------------------------ la lluvia
export function rain(s: Sim, natural: boolean): string | null {
  const w = s.weather;
  if (w.until > s.tick) return 'Ya está lloviendo';
  w.until = s.tick + (natural ? s.rng.int(8, 22) : 20);
  w.natural = natural;
  if (!natural) {
    s.log('El cielo se cierra sobre la isla: llueve', 'isla');
    s.emit('lluvia', s.town.x, s.town.z, 'Lluvia');
  }
  return null;
}

/** Cada cuarto de hora: la lluvia empieza y termina de a poco; mientras llueve, crece lo verde, se apagan los
 *  fuegos y nadie pasa sed. A veces llueve sola (más o menos una vez por semana). */
export function tickWeather(s: Sim) {
  const w = s.weather;
  if (w.until <= s.tick && s.tick - s.rainedAt > TICKS_PER_DAY * 2 && s.rng.chance(0.15 / TICKS_PER_DAY)) rain(s, true);
  // la tormenta: unas cuatro por año (nunca el día de la fiesta, ni en los primeros días en la isla)
  if (!w.stormAt && s.day >= 12 && s.tick - w.lastStorm > TICKS_PER_DAY * 6 && s.day % DAYS_PER_YEAR !== 0 && s.rng.chance(0.07 / TICKS_PER_DAY)) brewStorm(s, true);
  if (w.stormAt) {
    const coming = s.tick < w.stormAt, over = s.tick >= w.stormEnd;
    const aim = over ? 0 : coming ? 0.22 : w.power;
    const was = w.storm;
    w.storm = aim > w.storm ? Math.min(aim, w.storm + (coming ? 0.05 : 0.14)) : Math.max(aim, w.storm - 0.1);
    if (was < 0.4 && w.storm >= 0.4) for (const a of s.agents) if (a.alive && !a.afloat && !a.swim) a.replan = 1;   // se larga: todos lo piensan de nuevo
    if (!coming && !over) {
      if (w.until < w.stormEnd) { w.until = w.stormEnd; w.natural = true; }        // llueve a cántaros
      if (w.storm > 0.45 && s.rng.chance(0.4 * w.storm)) stormBolt(s);
      if (w.storm > 0.3) stormSea(s);
    }
    if (over && w.storm <= 0) calm(s);
  }
  for (const b of s.fleet) if (b.adrift) drift(s, b);
  const blow = 0.12 + w.storm * 0.88 + w.rain * 0.08;
  w.wind = clamp(w.wind + (blow - w.wind) * 0.35, 0, 1);
  const want = w.until > s.tick;
  w.rain = clamp(w.rain + (want ? (w.storm > 0.3 ? 0.35 : 0.25) : -0.2), 0, 1);
  if (w.rain > 0.3) {
    s.rainedAt = s.tick;
    if (!w.was) {
      w.was = true;
      for (const a of s.agents) if (a.alive && ageYears(a) >= 4 && s.rng.chance(0.25)) cg.think(a, s, ageYears(a) < 13 ? '¡Llueve!' : 'Se largó a llover.');
    }
    if (s.tick % 2 === 0) s.world.regrow(s.rng);                     // la lluvia hace crecer lo verde
    for (const f of s.fires) if (!f.done) ev.douse(s, f, 0.09 * w.rain);
    for (const a of s.agents) if (a.alive && a.needs.sed > 0.15) a.needs.sed = Math.max(0.15, a.needs.sed - 0.012 * w.rain);
  } else if (w.was && w.rain === 0) {
    w.was = false;
    if (!w.natural) { s.log('Escampa: la isla huele a tierra mojada', 'isla'); s.emit('escampa', s.town.x, s.town.z, 'Escampa'); }
  }
}

// ------------------------------------------------------------------ las tormentas
// Primero se pone negro el cielo sobre el mar y se levanta viento: los que saben leer el cielo (los viejos, los
// pescadores) lo ven venir, los botes vuelven y nadie sale. Después llueve a cántaros, el mar se encrespa y caen
// rayos: la gente corre a resguardarse, y al bote que agarra afuera lo puede dar vuelta una ola (y al que va en él
// le toca nadar). Cuando pasa, se cuentan los daños.
/** Se viene (todavía no llegó). */
export const stormComing = (s: Sim) => s.weather.stormAt > 0 && s.tick < s.weather.stormAt;
/** Se viene o está encima: nadie sale al mar. */
export const stormSoon = (s: Sim) => s.weather.stormAt > 0 && s.tick < s.weather.stormEnd;
/** Está encima: a resguardo. */
export const stormy = (s: Sim) => s.weather.storm > 0.4;
/** ¿Lo ve venir? Los que saben del mar, los grandes, y algunos más (cada tormenta, otros). */
export const readsSky = (a: Agent, s: Sim) => s.weather.omen && (a.skills.pesca > 0.25 || ageYears(a) > 45 || (a.id * 7919 + s.weather.stormAt) % 10 < 3);

/** lead: cuánto tarda en llegar (en cuartos de hora). Las naturales, casi siempre se ven venir de lejos; a veces es
 *  una turbonada que se arma en media hora y agarra afuera a los que estaban en el mar. */
export function brewStorm(s: Sim, natural: boolean, lead = natural ? (s.rng.chance(0.3) ? s.rng.int(1, 2) : s.rng.int(6, 10)) : 2): string | null {
  const w = s.weather;
  if (stormSoon(s)) return 'Ya se viene una tormenta';
  w.stormAt = s.tick + lead;
  w.omen = natural && lead > 2;                                         // la del don (o una turbonada) no avisa
  w.stormEnd = w.stormAt + s.rng.int(8, 16);
  w.power = s.rng.range(0.62, 1);
  w.windDir = s.rng.range(0, Math.PI * 2);
  w.toll = [0, 0, 0, 0];
  s.log('Se pone negro el cielo sobre el mar y se levanta viento: se viene una tormenta', 'isla');
  s.emit('tormenta', s.town.x, s.town.z, 'Se viene una tormenta');
  for (const a of s.agents) {
    if (!w.omen || !a.alive || ev.noThink(a) || ageYears(a) < 6) continue;
    const y = ageYears(a);
    if (!a.afloat && !readsSky(a, s)) continue;
    cg.think(a, s, a.afloat ? 'Se viene una tormenta: hay que volver ya.' : y < 13 ? '¡Qué negro está el cielo!'
      : s.rng.pick(['Se viene una tormenta.', 'Mirá el cielo sobre el mar: se viene feo.', 'Ese viento trae tormenta.']));
    if (y < 13) a.needs.miedo = clamp(a.needs.miedo + 0.12, 0, 1);
  }
  return null;
}
/** Un rayo de la tormenta: casi siempre al mar; a veces a un árbol alto; rara vez a una casa (la lluvia ayuda a apagarla). */
function stormBolt(s: Sim) {
  const W = s.world, r = s.rng.next();
  if (r < 0.7) {
    for (let k = 0; k < 12; k++) {
      const x = s.rng.range(-WORLD / 2 + 4, WORLD / 2 - 4), z = s.rng.range(-WORLD / 2 + 4, WORLD / 2 - 4);
      if (W.heightAt(x, z) < -1.2) { s.emit('rayo', x, z, ''); scare(s, x, z, 0.12); return; }
    }
    return;
  }
  if (r < 0.9) {
    const trees = W.res.filter(t => t.kind === 'arbol' && !t.dead && !t.cleared && t.scale > 0.95);
    if (!trees.length) return;
    const t = s.rng.pick(trees);
    t.amount = 0; t.dead = true; s.weather.toll[3]++;
    s.emit('rayo', t.x, t.z, '');
    scare(s, t.x, t.z, 0.35);
    for (const a of s.agentsNear(t.x, t.z, 9)) if (!ev.noThink(a)) remember(a, s.tick, 'En la tormenta cayó un rayo a unos pasos', 0.6);
    return;
  }
  if (r < 0.994) {                                                       // en campo abierto: el susto y nada más
    for (let k = 0; k < 12; k++) {
      const x = s.rng.range(-WORLD / 2 + 4, WORLD / 2 - 4), z = s.rng.range(-WORLD / 2 + 4, WORLD / 2 - 4);
      if (!W.walkable(x, z) || s.structs.some(q => dist(q.x, q.z, x, z) < 9)) continue;
      s.emit('rayo', x, z, ''); scare(s, x, z, 0.25); return;
    }
    return;
  }
  // muy de vez en cuando, sobre algo construido: lo más alto atrae el rayo (torres, varios pisos)
  const built = s.structs.filter(q => q.built);
  if (!built.length) return;
  const wt = built.map(q => { const f = s.designById(q.design)?.floors ?? 1; return f * f; });
  let left = s.rng.next() * wt.reduce((p, q) => p + q, 0), st = built[0];
  for (let i = 0; i < built.length; i++) { left -= wt[i]; if (left <= 0) { st = built[i]; break; } }
  lightning(s, st.x, st.z);
}
/** El trueno asusta: más cerca, más; a los chicos, más. */
function scare(s: Sim, x: number, z: number, k: number) {
  for (const a of s.agentsNear(x, z, 26)) {
    if (ev.noThink(a)) continue;
    const near = dist(a.x, a.z, x, z) < 10 ? 2 : 1, kid = ageYears(a) < 10 ? 1.6 : 1;
    a.needs.miedo = clamp(a.needs.miedo + k * near * kid, 0, 1);
  }
}
const TIP: Record<BoatKind, number> = { canoa: 0.09, bote: 0.06, velero: 0.045, lancha: 0.02 };
/** El mar encrespado: los botes afuera se sacuden y alguno se da vuelta; los amarrados se golpean contra la orilla. */
function stormSea(s: Sim) {
  const w = s.weather;
  for (const b of s.fleet) {
    if (b.prog < 1) continue;
    if (!b.out) { if (!b.adrift && s.rng.chance(0.015 * w.storm)) b.hp -= 0.05; continue; }
    const a = s.byId(b.out);
    if (!a || !a.alive || a.afloat !== b.id) continue;
    const far = clamp(dist(a.x, a.z, b.wx, b.wz) / BOAT[b.kind].reach, 0, 1.4);
    if (s.rng.chance(TIP[b.kind] * w.storm * (0.35 + far) * (1.25 - a.skills.pesca * 0.6))) capsize(s, a, b);
  }
}
/** Una ola da vuelta el bote: el bote queda a la deriva (vuelve solo a su playa, golpeado, o se pierde) y quien iba
 *  en él nada hasta la orilla más cercana. Lejos, viejo, chico o lastimado, puede no llegar. */
export function capsize(s: Sim, a: Agent, b: Bote) {
  const w = s.weather, W = s.world;
  b.out = 0; a.afloat = 0;
  b.hp -= s.rng.range(0.15, 0.45);
  w.toll[0]++;
  if (b.hp <= 0) { w.toll[1]++; s.fleet = s.fleet.filter(x => x !== b); }     // se partió: se lo llevó el mar
  else {                                                                  // quilla arriba, a la deriva: el viento lo aparta
    const ox = a.x + Math.cos(w.windDir) * 2.6, oz = a.z + Math.sin(w.windDir) * 2.6;
    b.adrift = W.heightAt(ox, oz) < -0.6 ? { x: ox, z: oz, t: s.tick } : { x: a.x, z: a.z, t: s.tick };
  }
  let land: { x: number; z: number } | null = null, far = 0;
  for (let r = 2; r <= 70 && !land; r += 2) for (let k = 0; k < 24 && !land; k++) {
    const an = (k / 24) * Math.PI * 2, x = a.x + Math.cos(an) * r, z = a.z + Math.sin(an) * r;
    if (W.walkable(x, z)) { land = { x, z }; far = r; }
  }
  if (!land) { land = { x: b.x, z: b.z }; far = dist(a.x, a.z, b.x, b.z); }
  const y = ageYears(a);
  const weak = (y > 62 ? 0.25 : 0) + (y < 14 ? 0.15 : 0) + a.needs.dolor * 0.4 + (1 - a.health) * 0.3;
  const sink = s.ctrl !== a.id && s.rng.chance(clamp((far - 8) / 60 + weak - a.skills.pesca * 0.15, 0, 0.6) * w.storm);   // a quien vivís no se lo lleva el mar
  a.swim = s.tick;
  a.plan = { goal: 'refugio', steps: [{ op: 'nadar', label: 'nadar hasta la orilla', a1: b.id, a2: sink ? 1 : 0, s1: '', x: land.x, z: land.z }], i: 0, urg: 3, mine: s.ctrl === a.id };
  a.opTimer = 0; a.path = null; a.stuck = 0; a.moving = 0.6;
  a.needs.miedo = 1;
  feel(a, 'inquietud', 0.6, `la tormenta le dio vuelta ${elBote(b.kind)}`);
  s.log(`A ${a.name} se le dio vuelta ${elBote(b.kind)} en la tormenta: nada hacia la orilla`, 'bad');
  for (const id of [a.partner, ...a.parents, ...a.children]) {
    const k = id ? s.byId(id) : undefined;
    if (k && k.alive && !ev.noThink(k) && ageYears(k) >= 6) feel(k, 'inquietud', 0.45, `a ${a.name} lo agarró la tormenta en el mar`, a.id);
  }
}
/** El bote dado vuelta, a la deriva: el mar lo va llevando hacia su playa (por el agua, rodeando la tierra), y ahí
 *  queda, golpeado. Si se traba, al otro día lo encuentran varado y lo traen. */
function drift(s: Sim, b: Bote) {
  const d = b.adrift!, W = s.world;
  const dd = dist(d.x, d.z, b.wx, b.wz);
  const stuck = s.tick - d.t > TICKS_PER_DAY;
  if (dd > 1.5 && !stuck) {
    const sp = Math.min(dd, 2.2 + s.weather.storm * 2.5), base = Math.atan2(b.wz - d.z, b.wx - d.x);
    for (let k = 0; k < 9; k++) {
      const ang = base + (k === 0 ? 0 : (k % 2 ? 1 : -1) * 0.45 * Math.ceil(k / 2));
      const nx = d.x + Math.cos(ang) * sp, nz = d.z + Math.sin(ang) * sp;
      if (W.inBounds(nx, nz) && (W.heightAt(nx, nz) < -0.22 || dist(nx, nz, b.wx, b.wz) < 2.2)) { d.x = nx; d.z = nz; break; }
    }
    return;
  }
  b.adrift = undefined;
  const o = s.byId(b.owner);
  if (o && o.alive) {
    s.log(`${stuck ? `Encuentran varad${BOAT[b.kind].fem ? 'a' : 'o'}` : 'El mar devuelve'} ${elBote(b.kind)} de ${o.name}${stuck ? ` y ${BOAT[b.kind].fem ? 'la' : 'lo'} traen a su playa` : ' a su playa'}: golpead${BOAT[b.kind].fem ? 'a' : 'o'}, pero flota`, 'neutral');
    if (!ev.noThink(o)) { remember(o, s.tick, `El mar me devolvió ${elBote(b.kind).replace(/^(el|la) /, 'mi ')}`, 0.4); feel(o, 'alegria', 0.15, `volvió ${elBote(b.kind)}`); }
  }
}
/** Llegó nadando (o no llegó). */
export function ashore(s: Sim, a: Agent, b: Bote | undefined) {
  a.swim = 0; a.y = s.world.heightAt(a.x, a.z); a.moving = 0;
  injure(a, 'golpe', s.rng.pick(['brazo izq', 'brazo der', 'pierna izq', 'pierna der', 'torso'] as const), s.rng.range(0.15, 0.35), s.day);
  a.needs.sueno = clamp(a.needs.sueno + 0.35, 0, 1);
  a.needs.miedo = 0.6;
  const what = b ? elBote(b.kind).replace(/^(el|la) /, b.owner === a.id ? 'mi ' : '$1 ') : 'el bote';
  remember(a, s.tick, `La tormenta me dio vuelta ${what}: llegué nadando a la orilla`, 0.8);
  feel(a, 'alegria', 0.2, 'llegó vivo a la orilla');
  cg.think(a, s, 'Llegué… Pensé que no la contaba.');
  s.log(`${a.name} llega nadando a la orilla, golpeado pero vivo`, 'neutral');
}
/** No llegó: el mar lo devuelve después a la playa a la que nadaba. */
export function drown(s: Sim, a: Agent, x: number, z: number) {
  a.swim = 0;
  s.weather.toll[2]++;
  a.x = x; a.z = z; a.y = s.world.heightAt(x, z); a.trail.length = 0;
  s.kill(a, 'se ahogó en la tormenta');
}
/** Pasó: se cuentan los daños. */
function calm(s: Sim) {
  const w = s.weather, [cap, lost, gone, trees] = w.toll;
  w.stormAt = 0; w.stormEnd = 0; w.storm = 0; w.lastStorm = s.tick;
  const bits: string[] = [];
  if (cap) bits.push(cap === 1 ? 'se dio vuelta un bote' : `se dieron vuelta ${cap} botes`);
  if (lost) bits.push(lost === 1 ? (cap === 1 ? 'y se perdió' : 'uno se perdió') : `se perdieron ${lost}`);
  if (gone) bits.push(gone === 1 ? 'alguien no volvió del mar' : `${gone} no volvieron del mar`);
  if (trees) bits.push(trees === 1 ? 'un rayo partió un árbol' : `los rayos partieron ${trees} árboles`);
  s.log(`Pasó la tormenta${bits.length ? `: ${bits.join(', ').replace(', y se perdió', ' y se perdió')}` : ', sin daños'}`, 'isla');
  s.emit('calma', s.town.x, s.town.z, '');
  w.last = [...w.toll];
  for (const a of s.agents) if (a.alive && !ev.noThink(a) && ageYears(a) >= 6 && s.rng.chance(0.2)) cg.think(a, s, ageYears(a) < 13 ? '¡Ya pasó!' : 'Pasó la tormenta.');
  w.toll = [0, 0, 0, 0];
}

// ------------------------------------------------------------------ los frutos
function bounty(s: Sim, x: number, z: number): string | null {
  let n = 0;
  for (const r of s.world.res) {
    if ((r.kind !== 'arbusto' && r.kind !== 'hierba') || r.cleared || dist(r.x, r.z, x, z) > 14) continue;
    r.amount = r.max; r.dead = false;
    if (r.kind === 'arbusto') n++;
  }
  if (!n) return 'No hay arbustos ahí';
  const place = s.placeName(x, z);
  s.log(`Los arbustos ${de(place)} amanecen cargados de bayas`, 'isla');
  s.emit('frutos', x, z, 'Frutos');
  for (const a of s.agentsNear(x, z, 26)) {
    if (ageYears(a) < 4) continue;
    feel(a, 'alegria', 0.15, 'los arbustos se cargaron de bayas');
    remember(a, s.tick, 'Los arbustos se cargaron de bayas de un día para otro', 0.4);
  }
  return null;
}

// ------------------------------------------------------------------ la inspiración
function inspire(s: Sim, a: Agent | undefined): string | null {
  if (!a || !a.alive) return 'Elegí a una persona';
  if (ageYears(a) < 6) return 'Es muy chico todavía';
  s.log(`${a.name} siente de golpe que puede con todo`, 'isla');
  const what = s.inspire(a);
  feel(a, 'esperanza', 0.45, 'sintió de golpe que podía con todo');
  feel(a, 'alegria', 0.25, 'tuvo un momento de lucidez');
  remember(a, s.tick, 'Un día se me abrió la cabeza: de golpe entendí cosas que antes no', 0.7);
  cg.think(a, s, what.startsWith('descubre') ? '¡Se me ocurrió algo que nadie pensó!' : what.startsWith('adelanta') ? '¡Ya sé cómo seguir con lo que estamos investigando!'
    : what.startsWith('entiende') ? 'Ahora sí lo entiendo.' : 'Hoy me sale todo.');
  s.emit('inspira', a.x, a.z, a.name, a.id);
  return null;
}

// ------------------------------------------------------------------ el náufrago
function castaway(s: Sim): string | null {
  if (s.living() >= s.maxPop) return 'La isla ya está llena';
  const n = s.castaways.length;
  ev.spawnCastaway(s);
  if (s.castaways.length === n) return 'El mar no encuentra una playa';
  return null;
}

// ------------------------------------------------------------------ el rayo
function lightning(s: Sim, x: number, z: number): string | null {
  let hx = x, hz = z, what = '';
  const st = s.structs.filter(q => q.built && dist(q.x, q.z, x, z) < 6).sort((p, q) => dist(p.x, p.z, x, z) - dist(q.x, q.z, x, z))[0];
  if (st) {
    hx = st.x; hz = st.z;
    const o = s.byId(st.owner);
    const la = st.kind === 'choza' || BUILD[st.kind].fem ? 'la' : 'el';
    const name = st.kind === 'choza' ? `la casa${o ? ` de ${o.name}` : ''}` : `${la} ${BUILD[st.kind].label.toLowerCase()}${o ? ` de ${o.name}` : ''}`;
    if (ev.flammable(s, st)) { ev.startFire(s, st, 'un rayo'); what = `Un rayo cae sobre ${name}: se prende fuego`; }
    else what = `Un rayo cae sobre ${name}: la piedra aguanta`;
  } else {
    const tree = s.world.res.filter(r => r.kind === 'arbol' && !r.dead && !r.cleared && dist(r.x, r.z, x, z) < 7)
      .sort((p, q) => dist(p.x, p.z, x, z) - dist(q.x, q.z, x, z))[0];
    if (tree) { hx = tree.x; hz = tree.z; tree.amount = 0; tree.dead = true; what = `Un rayo parte un árbol ${en(s.placeName(hx, hz))}`; }
    else what = `Cae un rayo ${en(s.placeName(x, z))}`;
  }
  s.log(what, 'isla');
  s.emit('rayo', hx, hz, 'Rayo');
  for (const a of s.agentsNear(hx, hz, 20)) {
    if (ev.noThink(a)) continue;
    a.needs.miedo = clamp(a.needs.miedo + (dist(a.x, a.z, hx, hz) < 8 ? 0.5 : 0.25), 0, 1);
    feel(a, 'inquietud', 0.3, 'cayó un rayo cerca');
    if (dist(a.x, a.z, hx, hz) < 10) remember(a, s.tick, 'Cayó un rayo a unos pasos de donde estaba', 0.6);
  }
  return null;
}
