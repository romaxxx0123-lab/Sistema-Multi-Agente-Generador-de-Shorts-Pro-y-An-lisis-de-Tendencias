/**
 * Bienvenida y gatitos con personalidad (ola 2): Marina te recibe al empezar, cada paso del
 * tutorial lo pide un gatito con un «!», la primera charla con cada uno es su presentación y
 * «Charlar» ofrece temas según el contexto. Determinista, sin gastar `sim.rng`, y guardable.
 */
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { createNewGame } from '../src/sim/newGame';
import { deserialize, serialize } from '../src/sim/save';
import {
  CALLOUT,
  THANKS_RANGE,
  WELCOME_RANGE,
  askLine,
  NEED_CRITICAL,
  WAKE_QUIET_MIN,
  currentTutorial,
  legacyWelcome,
  markTutorial,
  tickTutorial,
  sanitizeWelcome,
  stepGiver,
  thanksLine,
  welcomeLines,
} from '../src/sim/tutorial';
import { npcIntroLines } from '../src/sim/npc';
import { renderNpc } from '../src/ui/panels/npc';
import * as npcMod from '../src/ui/panels/npc';
import type { UiEnv } from '../src/ui/env';
import type { NpcState } from '../src/sim/types';

const newSim = (seed = 3): Simulation => new Simulation(createNewGame(seed));
const npc = (sim: Simulation, id: string): NpcState => sim.state.npcs.find((n) => n.id === id)!;
const dist = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Interfaz falsa para los paneles (como en tests/ui.test.ts). */
function fakeEnv(sim: Simulation): { env: UiEnv; toasts: string[]; closed: { n: number } } {
  const toasts: string[] = [];
  const closed = { n: 0 };
  const env = {
    ctx: { sim, bus: sim.bus, settings: { tutorial: true } },
    tip: { hide: () => {}, show: () => {} },
    drag: { begin: () => {}, swallowClick: false, active: false },
    ps: {},
    hover: null,
    toast: (text: string) => toasts.push(text),
    act: (res: { ok: boolean; msg?: string } | null | undefined) => {
      if (res?.msg) toasts.push(res.msg);
      return !!res?.ok;
    },
    open: () => {},
    close: () => {
      closed.n++;
    },
    refresh: () => {},
  };
  return { env: env as unknown as UiEnv, toasts, closed };
}

/** Marca hechos todos los pasos del tutorial salvo `keep` (para que ese sea el consejo a la vista). */
function onlyStep(sim: Simulation, keep: string): void {
  const all = ['mover', 'gancho', 'comer', 'cuaderno', 'almacen', 'fabricar', 'pescar', 'cocinar', 'beber', 'dormir', 'construir', 'mejorar', 'plantar', 'timon', 'reparar'];
  sim.state.tutorial.done = all.filter((s) => s !== keep);
}

describe('bienvenida de Marina', () => {
  it('una partida nueva empieza con la bienvenida pendiente y Marina con su «!»', () => {
    const sim = newSim();
    expect(sim.state.welcome).toEqual({ stage: 'pendiente', met: [], asked: [], thanks: [] });
    sim.tick(0.5);
    expect(sim.tutorialCallout()).toEqual({ npcId: 'npc1', step: 'bienvenida' });
    expect(npc(sim, 'npc1').say?.text).toBe(CALLOUT);
    // Los demás no llevan «!» mientras tanto.
    expect(npc(sim, 'npc2').say?.text).not.toBe(CALLOUT);
  });

  it('al empezar desde el menú Marina espera a tu lado mirándote y la charla puede abrirse sola', () => {
    const sim = newSim();
    expect(sim.welcomeCall()).toBeNull(); // está en la cocina, lejos
    expect(sim.beginWelcome()).toBe(true);
    const m = npc(sim, 'npc1');
    const p = sim.state.player.pos;
    // Aparece algo más lejos, delante, y se acerca andando.
    const d0 = dist(m.pos, p);
    expect(d0).toBeGreaterThan(WELCOME_RANGE);
    expect(m.activity).toBe('walking');
    for (let i = 0; i < 12 && sim.welcomeCall() === null; i++) sim.tick(0.5);
    expect(sim.welcomeCall()).toBe('npc1');
    // Llega y le espera un rato mirándole, sin irse.
    for (let i = 0; i < 8; i++) sim.tick(0.5);
    expect(dist(m.pos, p)).toBeGreaterThan(2);
    expect(dist(npc(sim, 'npc1').pos, p)).toBeLessThan(WELCOME_RANGE);
    const yaw = Math.atan2(-(p.x - m.pos.x), -(p.z - m.pos.z));
    expect(Math.abs(Math.atan2(Math.sin(m.yaw - yaw), Math.cos(m.yaw - yaw)))).toBeLessThan(0.05);
    // Solo una vez por partida.
    expect(sim.beginWelcome()).toBe(false);
  });

  it('la bienvenida se dice una vez: se presenta, te recibe y encarga el gancho', () => {
    const sim = newSim();
    const open = sim.startTalk('npc1');
    expect(open.welcome).toBe(true);
    expect(open.lines).toHaveLength(3);
    expect(open.lines[0]).toBe('¡Grumete! Soy Marina, la cocinera.');
    expect(open.lines[2]).toMatch(/gancho \(1\)/i);
    for (const l of open.lines) expect(l.length).toBeLessThanOrEqual(60);
    const w = sim.state.welcome!;
    expect(w.stage).toBe('hecha');
    expect(w.met).toContain('npc1');
    expect(w.asked).toContain('gancho');
    expect(sim.welcomeCall()).toBeNull();
    // La segunda charla ya no repite nada.
    expect(sim.startTalk('npc1')).toMatchObject({ lines: [], welcome: false, firstMeet: false, thanked: false });
    sim.tick(0.5);
    expect(npc(sim, 'npc1').say?.text).not.toBe(CALLOUT);
  });

  it('si ya sacaste restos, la bienvenida lo celebra en vez de pedirlo', () => {
    const sim = newSim();
    markTutorial(sim, 'gancho');
    const lines = welcomeLines(sim, npc(sim, 'npc1'));
    expect(lines[2]).toMatch(/Así me gusta/);
  });

  it('pasada la mañana del día 1, Marina se presenta como los demás (sin bienvenida que tape las opciones)', () => {
    const sim = newSim();
    sim.state.time = 2 * 1440 + 9 * 60;
    const open = sim.startTalk('npc1');
    expect(open.welcome).toBe(false);
    expect(open.lines[0]).toMatch(/^¡Hola! Soy Marina/);
    expect(sim.state.welcome!.stage).toBe('hecha');
  });

  it('en la interfaz: solo «¡A la orden!», que cierra (como Esc), con la cinta «¡A bordo!»', () => {
    const sim = newSim();
    const { env, closed } = fakeEnv(sim);
    const m = npc(sim, 'npc1');
    m.activity = 'idle';
    const view = renderNpc(env, 'npc1')!;
    const st = npcMod.dialogState(env, m);
    expect(st.welcome).toBe(true);
    expect(st.lines[0]).toMatch(/^¡Grumete!/);
    const opts = npcMod.dialogOptions(env, m);
    expect(opts.map((o) => o.label)).toEqual(['¡A la orden!']);
    expect(JSON.stringify(view.body)).toContain('¡A bordo!');
    // Espacio pasa las frases; al final, elige «¡A la orden!» y cierra.
    for (let i = 0; i < 10 && closed.n === 0; i++) {
      st.skip = true;
      npcMod.dialogKey(env, 'npc1', 'Space');
    }
    expect(closed.n).toBe(1);
    expect(st.line).toBe(2);
    // Y Marina te despide en su bocadillo.
    expect(m.say?.text).toBe('¡Al agua, grumete! ¡Suerte!');
  });

  it('la bienvenida se abre sola tras un instante quieto (no con ?autostart, salvo ?bienvenida)', () => {
    const sim = newSim();
    const opened: string[] = [];
    const host = { panelOpen: false, menuOpen: false, transitioning: false, openPanel: (p: { npcId: string }) => opened.push(p.npcId) };
    const ctx = { sim, mode: 'play', paused: false };
    expect(npcMod.welcomeTick(host, ctx, 0.1, '?autostart&seed=1')).toBe(false);
    expect(npc(sim, 'npc1').pos.x).not.toBeCloseTo(sim.state.player.pos.x + 3, 0);
    const sim2 = newSim();
    const ctx2 = { sim: sim2, mode: 'play', paused: false };
    // Marina se acerca andando (1 s real = 1 min de juego) y, ya cerca, la charla se abre sola.
    let open = false;
    for (let i = 0; i < 60 && !open; i++) {
      open = npcMod.welcomeTick(host, ctx2, 0.1, '?seed=1');
      sim2.tick(0.1);
    }
    expect(open).toBe(true);
    expect(opened).toEqual(['npc1']);
    // Con ?autostart&bienvenida también (capturas).
    const sim3 = newSim();
    let open3 = false;
    for (let i = 0; i < 60 && !open3; i++) {
      open3 = npcMod.welcomeTick(host, { sim: sim3, mode: 'play', paused: false }, 0.1, '?autostart&bienvenida');
      sim3.tick(0.1);
    }
    expect(open3).toBe(true);
    // En un navegador automático (Playwright) Marina sale a tu encuentro, pero la charla no se abre
    // sola (no tapa las escenas de regresión) salvo con ?bienvenida.
    const sim4 = newSim();
    const ctx4 = { sim: sim4, mode: 'play', paused: false };
    let open4 = false;
    for (let i = 0; i < 80; i++) {
      open4 = npcMod.welcomeTick(host, ctx4, 0.1, '?seed=1', true) || open4;
      sim4.tick(0.1);
    }
    expect(open4).toBe(false);
    expect(sim4.welcomeCall()).toBe('npc1'); // ya a tu lado, esperando con su «!»
    const sim5 = newSim();
    let open5 = false;
    for (let i = 0; i < 60 && !open5; i++) {
      open5 = npcMod.welcomeTick(host, { sim: sim5, mode: 'play', paused: false }, 0.1, '?seed=1&bienvenida', true);
      sim5.tick(0.1);
    }
    expect(open5).toBe(true);
  });

  it('si echas a andar antes, no insiste: Marina te espera con su «!»', () => {
    const sim = newSim();
    const host = { panelOpen: false, menuOpen: false, transitioning: false, openPanel: () => {} };
    const ctx = { sim, mode: 'play', paused: false };
    npcMod.welcomeTick(host, ctx, 0.1, '');
    sim.state.player.pos.x += 1.5;
    let open = false;
    for (let i = 0; i < 20; i++) open = npcMod.welcomeTick(host, ctx, 0.1, '') || open;
    expect(open).toBe(false);
    expect(sim.state.welcome!.stage).toBe('pendiente');
    sim.tick(0.5);
    expect(npc(sim, 'npc1').say?.text).toBe(CALLOUT);
  });

  it('no se repite al cargar y las partidas anteriores no la ven', () => {
    const sim = newSim();
    sim.startTalk('npc1');
    const loaded = deserialize(serialize(sim.state));
    expect(loaded.welcome!.stage).toBe('hecha');
    expect(loaded.welcome!.met).toEqual(['npc1']);
    expect(loaded.welcome!.asked).toContain('gancho');
    const sim2 = new Simulation(loaded);
    expect(sim2.welcomeCall()).toBeNull();
    expect(sim2.startTalk('npc1').welcome).toBe(false);
    // Partida sin `welcome` (anterior a la ola 2): ya hecha y con todos presentados.
    const old = createNewGame(5) as unknown as Record<string, unknown>;
    delete old['welcome'];
    const st = deserialize(JSON.stringify(old));
    expect(st.welcome).toEqual(legacyWelcome(st.npcs.map((n) => n.id)));
    const sim3 = new Simulation(st);
    expect(sim3.tutorialCallout()?.step).not.toBe('bienvenida');
    expect(sim3.startTalk('npc1').lines).toEqual([]);
    expect(sim3.startTalk('npc2').lines).toEqual([]);
  });

  it('valida lo guardado: etapas, gatitos y pasos desconocidos fuera', () => {
    expect(sanitizeWelcome({ stage: 'rara' }, ['npc1'])).toBeNull();
    expect(sanitizeWelcome(null, ['npc1'])).toBeNull();
    const w = sanitizeWelcome({ stage: 'hecha', met: ['npc1', 'npc9', 3, 'npc1'], asked: ['gancho', 'volar'], thanks: ['npc1:pescar', 'npc9:pescar', 'npc1:volar', 'x'] }, ['npc1', 'npc2']);
    expect(w).toEqual({ stage: 'hecha', met: ['npc1'], asked: ['gancho'], thanks: ['npc1:pescar'] });
  });
});

describe('cada paso lo pide un gatito con «!»', () => {
  it('el consejo a la vista pone un «!» sobre quien lo pide; al hablarle te lo pide y se apaga', () => {
    const sim = newSim();
    sim.startTalk('npc1'); // bienvenida dada
    onlyStep(sim, 'fabricar');
    const giver = stepGiver(sim, 'fabricar')!;
    expect(giver.id).toBe('npc2'); // Tomás, el mecánico
    npc(sim, 'npc2').activity = 'idle';
    sim.tick(0.5);
    expect(sim.tutorialCallout()).toEqual({ npcId: 'npc2', step: 'fabricar' });
    expect(npc(sim, 'npc2').say?.text).toBe(CALLOUT);
    const open = sim.startTalk('npc2');
    // Primera charla con Tomás: se presenta (gruñón) y te pide la caña.
    expect(open.lines[0]).toBe('Hmm. Soy Tomás, el mecánico.');
    expect(open.lines).toContain(askLine(npc(sim, 'npc2'), 'fabricar'));
    expect(open.lines.at(-1)).toMatch(/^Oye, tú\. /);
    expect(sim.state.welcome!.asked).toContain('fabricar');
    sim.tick(0.5);
    expect(sim.tutorialCallout()).toBeNull();
    expect(npc(sim, 'npc2').say?.text).not.toBe(CALLOUT);
  });

  it('al cumplirlo te da las gracias: en voz alta si pasas cerca o al volver a hablarle', () => {
    const sim = newSim();
    sim.startTalk('npc1');
    sim.startTalk('npc2');
    markTutorial(sim, 'fabricar');
    expect(sim.state.welcome!.thanks).toContain('npc2:fabricar');
    // Lejos: no lo dice todavía.
    const t = npc(sim, 'npc2');
    t.activity = 'idle';
    sim.state.player.pos = { x: t.pos.x + THANKS_RANGE + 5, y: t.pos.y, z: t.pos.z };
    expect(sim.deliverThanks()).toBeNull();
    // Cerca: lo dice en su bocadillo (gruñón: a su manera).
    sim.state.player.pos = { x: t.pos.x + 2, y: t.pos.y, z: t.pos.z };
    expect(sim.deliverThanks()).toBe('npc2');
    expect(t.say?.text).toBe(thanksLine(t, 'fabricar'));
    expect(sim.state.welcome!.thanks).toEqual([]);
    // Si no pasas cerca, te lo dice al hablarle.
    markTutorial(sim, 'construir');
    const open = sim.startTalk('npc2');
    expect(open.lines[0]).toBe(thanksLine(t, 'construir'));
    expect(open.thanked).toBe(true);
    expect(open.firstMeet).toBe(false);
    // En la interfaz, la cinta dorada «¡Bien hecho!».
    markTutorial(sim, 'reparar');
    const { env } = fakeEnv(sim);
    const view = renderNpc(env, 'npc2')!;
    expect(npcMod.dialogState(env, t).thanked).toBe(true);
    expect(JSON.stringify(view.body)).toContain('¡Bien hecho!');
  });

  it('cada carácter pide las cosas a su manera y los agradecimientos de los demás son del paso', () => {
    const sim = newSim();
    const m = npc(sim, 'npc1');
    expect(askLine(m, 'pescar')).toMatch(/^¡Grumete! /);
    expect(thanksLine(m, 'pescar')).toBe('¡Menudo pez! Hoy hay festín, gracias a ti.');
    expect(askLine({ trait: 'miedoso' }, 'reparar')).toMatch(/^Pe-perdona… /);
  });
});

describe('gatitos con personalidad', () => {
  it('la primera charla con cada uno es su presentación (solo una vez)', () => {
    const sim = newSim();
    sim.startTalk('npc1');
    const open2 = sim.startTalk('npc2');
    expect(open2.firstMeet).toBe(true);
    const first = open2.lines;
    expect(first.slice(0, 2)).toEqual(npcIntroLines(npc(sim, 'npc2')));
    expect(sim.startTalk('npc2').lines.slice(0, 2)).not.toEqual(npcIntroLines(npc(sim, 'npc2')));
    // Un recién llegado también se presenta.
    const lucia = { ...npc(sim, 'npc2'), id: 'npc7', name: 'Lucía', trait: 'hablador', role: 'pescador' as const };
    expect(npcIntroLines(lucia)).toEqual(['¡Hola! Soy Lucía, la pescadora.', '¿Sabías que las ballenas cantan? ¡Luego te cuento!']);
    expect(npcIntroLines({ ...lucia, trait: 'miedoso', name: 'Iker' })[0]).toBe('Ho-hola… soy Iker, el pescador.');
  });

  it('Charlar: tres temas según el contexto (qué necesita, el mundo, su oficio)', () => {
    const sim = newSim();
    const topics = sim.npcTopics('npc2');
    expect(topics.map((t) => t.id)).toEqual(['tema:necesitas', 'tema:mundo', 'tema:oficio']);
    expect(topics[1]!.label).toBe('¿Y esa hoja?');
    expect(topics[2]!.label).toBe('¿Cómo va el barco?');
    expect(sim.npcTopics('npc1')[2]!.label).toBe('¿Qué se cocina?');
    sim.state.story!.pages = [1];
    expect(sim.npcTopics('npc2')[1]!.label).toBe('¿Y la capitana Duarte?');
    sim.state.story!.revealed = true;
    expect(sim.npcTopics('npc2')[1]!.label).toBe('¿Y el faro?');
    sim.state.story!.arrived = true;
    expect(sim.npcTopics('npc2')[1]!.label).toBe('¿Y ahora qué?');
    // Herido, enfermo o de bajón: el tercer tema pregunta cómo está, y responde a eso.
    const tomas = sim.state.npcs.find((n) => n.id === 'npc2')!;
    tomas.injured = true;
    expect(sim.npcTopics('npc2')[2]!.label).toBe('¿Estás bien?');
    expect(sim.npcOption('npc2', 'tema:oficio').ok).toBe(true);
    expect(tomas.say?.text).toMatch(/pata|cojeo/);
    tomas.injured = false;
    tomas.needs.mood = 20;
    expect(sim.npcTopics('npc2')[2]!.label).toBe('¿Estás bien?');
    tomas.needs.mood = 80;
    expect(sim.npcTopics('npc2')[2]!.label).toBe('¿Cómo va el barco?');
    // Dormido no charla.
    npc(sim, 'npc2').activity = 'sleeping';
    expect(sim.npcTopics('npc2')).toEqual([]);
  });

  it('«¿Qué necesitas?»: su encargo, lo que pide el tutorial o algo de su carácter', () => {
    const sim = newSim();
    sim.startTalk('npc1');
    const m = npc(sim, 'npc1');
    m.activity = 'idle';
    // Con un encargo, lo pide.
    sim.state.quests = { active: [], seq: 1, lastDay: 1, today: 0, nextAt: null, done: 0, failed: 0, favors: {} };
    sim.state.quests.active.push({ id: 1, npcId: 'npc1', item: 'tela', qty: 30, startedAt: sim.state.time, endsAt: sim.state.time + 600, reward: [{ id: 'cuerda', qty: 2 }], mood: 12, say: '¿Me traes tela?' });
    expect(sim.npcOption('npc1', 'tema:necesitas').ok).toBe(true);
    expect(m.say?.text).toBe('¿Me traes tela?');
    sim.state.quests.active = [];
    // Con su paso del tutorial a la vista, lo pide (y apaga su «!»).
    onlyStep(sim, 'cocinar');
    sim.state.player.inventory.slots[7] = { id: 'pescado_crudo', qty: 1 };
    expect(sim.tutorialCallout()?.npcId).toBe('npc1');
    sim.npcOption('npc1', 'tema:necesitas');
    expect(m.say?.text).toBe(askLine(m, 'cocinar'));
    expect(sim.state.welcome!.asked).toContain('cocinar');
  });

  it('las respuestas no se repiten seguidas, son deterministas y no gastan sim.rng', () => {
    const a = newSim(9);
    const b = newSim(9);
    const said: string[] = [];
    for (const sim of [a, b]) {
      sim.tick(0.5);
      npc(sim, 'npc2').activity = 'idle';
    }
    const rng0 = a.rng.state;
    for (let i = 0; i < 8; i++) {
      const topic = ['tema:mundo', 'tema:oficio', 'tema:necesitas'][i % 3]!;
      expect(a.npcOption('npc2', topic).ok).toBe(true);
      expect(b.npcOption('npc2', topic).ok).toBe(true);
      expect(npc(a, 'npc2').say!.text).toBe(npc(b, 'npc2').say!.text);
      said.push(npc(a, 'npc2').say!.text);
    }
    expect(a.rng.state).toBe(rng0);
    // El mismo tema dos veces seguidas no repite frase (si tiene más de una).
    const m = newSim(4);
    npc(m, 'npc2').activity = 'idle';
    let last = '';
    for (let i = 0; i < 6; i++) {
      m.npcOption('npc2', 'tema:mundo');
      const now = npc(m, 'npc2').say!.text;
      expect(now).not.toBe(last);
      last = now;
    }
    // Cada carácter habla del mundo a su manera.
    expect(npc(m, 'npc2').say!.text).toMatch(/^Bah\. /);
    expect(said.length).toBe(8);
  });

  it('la primera charla del rato anima al gatito; la interfaz abre los temas con «Charlar» y Esc vuelve', () => {
    const sim = newSim();
    sim.startTalk('npc1');
    const m = npc(sim, 'npc1');
    m.activity = 'idle';
    m.needs.mood = 50;
    const r = sim.npcOption('npc1', 'tema:oficio');
    expect(r.ok).toBe(true);
    expect(r.msg).toMatch(/se anima/);
    expect(m.needs.mood).toBe(56);
    expect(sim.npcOption('npc1', 'tema:mundo').msg).toBe('');
    expect(sim.npcOption('npc1', 'tema:volar').ok).toBe(false);
    const { env } = fakeEnv(sim);
    renderNpc(env, 'npc1');
    const st = npcMod.dialogState(env, m);
    const chat = npcMod.dialogOptions(env, m).findIndex((o) => o.id === 'charlar');
    npcMod.dialogKey(env, 'npc1', `Digit${chat + 1}`);
    expect(st.topics).toBe(true);
    expect(npcMod.dialogOptions(env, m).map((o) => o.id)).toEqual(['tema:necesitas', 'tema:mundo', 'tema:oficio', 'volver']);
    npcMod.dialogKey(env, 'npc1', 'Digit2');
    renderNpc(env, 'npc1');
    expect(st.seen).toEqual(['tema:mundo']);
    expect(st.reply).toBe(m.say!.text);
    expect(npcMod.dialogKey(env, 'npc1', 'Escape')).toBe(true);
    expect(st.topics).toBe(false);
    // «Ficha» es ahora «Sobre Marina».
    expect(npcMod.dialogOptions(env, m).at(-1)!.label).toBe('Sobre Marina');
  });

  it('el «!» no cambia la vida a bordo: misma secuencia de sim.rng con y sin bienvenida', () => {
    const a = newSim(21);
    const b = newSim(21);
    delete b.state.welcome;
    for (let i = 0; i < 240; i++) {
      a.tick(1);
      b.tick(1);
    }
    expect(a.rng.state).toBe(b.rng.state);
    expect(a.state.npcs.map((n) => [n.pos.x, n.pos.z])).toEqual(b.state.npcs.map((n) => [n.pos.x, n.pos.z]));
  });
});

describe('la guía calla en plena tormenta o con fuego (salvo lo oportuno)', () => {
  it('con tormenta o fuego no insiste con «Rescatar restos»; lo urgente sí sale', () => {
    const sim = newSim();
    sim.state.tutorial.done = ['mover'];
    sim.state.debris.push({ id: 99, kind: 'tablones', pos: { x: 30, z: 8 }, vel: { x: 0, z: 0 }, loot: [], spin: 0 } as never);
    expect(currentTutorial(sim)?.id).toBe('gancho');
    sim.state.weather.kind = 'tormenta';
    expect(currentTutorial(sim)).toBeNull();
    // Con hambre, comer es oportuno y sí se muestra.
    sim.state.player.needs.hunger = 20;
    expect(currentTutorial(sim)?.id).toBe('comer');
    sim.state.player.needs.hunger = 90;
    sim.state.weather.kind = 'despejado';
    sim.state.ship.modules[0]!.fire = 0.5;
    expect(currentTutorial(sim)).toBeNull();
    sim.state.ship.modules[0]!.fire = 0;
    expect(currentTutorial(sim)?.id).toBe('gancho');
  });
});

describe('la guía deja objetivo y no regaña (crítica 2, puntos 4 y 5)', () => {
  const debris = (sim: Simulation): void => {
    sim.state.debris.push({ id: 98, kind: 'tablones', pos: { x: 30, z: 8 }, vel: { x: 0, z: 0 }, loot: [], spin: 0 } as never);
  };

  it('tras la bienvenida de Marina la guía pasa directa a «Rescatar restos», sin «Moverse» ni pausa', () => {
    const sim = newSim();
    debris(sim);
    expect(currentTutorial(sim)?.id).toBe('mover');
    const open = sim.startTalk('npc1');
    expect(open.welcome).toBe(true);
    // 'mover' se da por hecho en silencio: sin «¡Hecho!» ni la pausa entre consejos.
    expect(sim.state.tutorial.done).toContain('mover');
    expect(currentTutorial(sim)?.id).toBe('gancho');
    sim.welcomeSendOff('npc1');
    expect(currentTutorial(sim)?.id).toBe('gancho');
    // Marina ya lo pidió en la bienvenida: no vuelve a ponerse el «!» por el gancho.
    expect(sim.tutorialCallout()).toBeNull();
    // Aunque en ese instante no flote nada, la guía sigue con lo que pidió Marina.
    sim.state.debris.length = 0;
    expect(currentTutorial(sim)?.id).toBe('gancho');
  });

  it('la bienvenida no cambia la vida a bordo: misma secuencia de sim.rng', () => {
    const a = newSim(5);
    const b = newSim(5);
    a.startTalk('npc1');
    b.startTalk('npc1');
    b.state.tutorial.done = b.state.tutorial.done.filter((id) => id !== 'mover');
    for (let i = 0; i < 120; i++) {
      a.tick(1);
      b.tick(1);
    }
    expect(a.rng.state).toBe(b.rng.state);
  });

  it('los pasos oportunos llevan la estrella: el tono de aviso solo con una necesidad por debajo del 20 %', () => {
    const sim = newSim();
    sim.state.tutorial.done = ['mover', 'gancho'];
    sim.state.player.needs.hunger = 35;
    let step = currentTutorial(sim)!;
    expect(step.id).toBe('comer');
    expect(step.urgent).toBe(true);
    expect(step.warn).toBeUndefined();
    sim.state.player.needs.hunger = NEED_CRITICAL - 1;
    step = currentTutorial(sim)!;
    expect(step.id).toBe('comer');
    expect(step.warn).toBe(true);
    // El timón con una decisión pendiente es oportuno, no un peligro.
    sim.state.player.needs.hunger = 90;
    sim.state.tutorial.done = ['mover', 'gancho', 'comer', 'cuaderno', 'almacen', 'fabricar', 'pescar', 'cocinar', 'beber', 'dormir', 'construir', 'mejorar', 'plantar'];
    sim.state.events.active.push({ id: 941, type: 'naufragio', title: 'Naufragio a la vista', description: '', startedAt: sim.state.time, endsAt: null, stage: 0, objectives: [], choices: [{ id: 'rescatar', label: 'Rescatar', enabled: true }], data: {} } as never);
    step = currentTutorial(sim)!;
    expect(step.id).toBe('timon');
    expect(step.warn).toBeUndefined();
  });

  it('al despertar la guía calla unos instantes (salvo una necesidad de verdad baja)', () => {
    const sim = newSim();
    sim.state.tutorial.done = ['mover', 'gancho'];
    sim.state.player.needs.hunger = 35;
    expect(currentTutorial(sim)?.id).toBe('comer');
    sim.state.player.sleeping = { moduleId: null, bed: 0, until: null };
    tickTutorial(sim, 0.5);
    expect(currentTutorial(sim)).toBeNull();
    sim.state.time += 60;
    sim.state.player.sleeping = null;
    tickTutorial(sim, 0.5);
    expect(currentTutorial(sim)).toBeNull();
    sim.state.time += WAKE_QUIET_MIN - 1;
    expect(currentTutorial(sim)).toBeNull();
    sim.state.time += 1;
    expect(currentTutorial(sim)?.id).toBe('comer');
    // Recién despierto pero con hambre de verdad: eso sí se avisa.
    sim.state.player.sleeping = { moduleId: null, bed: 0, until: null };
    tickTutorial(sim, 0.5);
    sim.state.player.sleeping = null;
    tickTutorial(sim, 0.5);
    sim.state.player.needs.hunger = 10;
    expect(currentTutorial(sim)?.warn).toBe(true);
  });
});
