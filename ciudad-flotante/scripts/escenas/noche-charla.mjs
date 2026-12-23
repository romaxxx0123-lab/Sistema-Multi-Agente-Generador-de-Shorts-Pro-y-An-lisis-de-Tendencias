/**
 * ESCENA (ola 6 · noche-charla): charla con quien pide algo junto al banco, la cama que avisa de la
 * sed, el despertar de madrugada sin tarjeta del día y la tarjeta al despertar de día.
 *
 *   node scripts/shot.mjs --query "autostart&seed=1" --script scripts/escenas/noche-charla.mjs
 *
 * Variables: SHOTS=0 (sin capturas), OUT=carpeta (por defecto test-output/ola6/noche-charla/).
 * Imprime ✓/✗ por paso y termina con código 1 si alguno falla.
 */
import { install, shot, useProp, setOut, aim } from './lib.mjs';

const SHOTS = process.env.SHOTS !== '0';

export default async (page, h) => {
  setOut(process.env.OUT ?? 'test-output/ola6/noche-charla/');
  const results = [];
  const check = (name, ok, info = '') => {
    results.push({ name, ok: !!ok, info });
    console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' · ' + info : ''}`);
  };
  const ev = (js, arg) => page.evaluate(js, arg);
  const j = () => ev(() => __game.cmd.jugador());
  const freeze = (on) => ev((on) => { const s = __game.ctx.sim; if (!s.__tick) s.__tick = s.tick; s.tick = on ? () => {} : s.__tick; }, on);
  const sh = async (n) => {
    if (!SHOTS) return;
    await freeze(true);
    await shot(page, h, n);
    await freeze(false);
  };
  const dayCard = () => ev(() => !!document.querySelector('.pg-day'));
  const toasts = () => ev(() => __game.cmd.jugador().toasts.map((t) => (typeof t === 'string' ? t : t.text ?? JSON.stringify(t))));

  page.on('dialog', (d) => d.dismiss());
  await ev(() => { __game.ctx.input.lockUnavailable = true; });
  await install(page);
  await h.step(20);
  await ev(() => { if (__game.ctx.ui.panelOpen) __game.ctx.ui.closePanel(); __game.cmd.setHour(8); });
  await h.step(10);
  // Celebraciones activas (en sesiones automáticas van apagadas).
  await ev(() => __game.cmd.progresoCelebrar(true));

  // 1) Quien tiene el «!», detrás del banco: al apuntar al banco, «E Hablar».
  const bench = await ev(() => {
    const pr = __game.ctx.sim.layout.props.find((p) => p.interact === 'banco');
    const sp = pr ? __game.ctx.sim.nav.standPoint(pr) : null;
    return pr ? { key: pr.key, x: pr.x, y: pr.y, z: pr.z, sx: sp?.x ?? pr.x, sz: sp?.z ?? pr.z } : null;
  });
  check('hay banco', !!bench);
  await useProp(page, h, bench.key, { label: 'banco', press: false });
  const caller = await ev(() => __game.state.npcs.find((n) => n.say?.text === '!')?.name ?? null);
  check('alguien tiene el «!»', !!caller, caller ?? 'nadie');
  // Lo planta detrás del banco (donde lo vio el probador) y lo deja quieto mirando al jugador.
  const place = async (mode) => ev(([b, mode]) => {
    const st = __game.state;
    const n = st.npcs.find((o) => o.say?.text === '!');
    if (!n) return null;
    const bx = b.x - b.sx, bz = b.z - b.sz;
    const l = Math.hypot(bx, bz) || 1;
    const ux = bx / l, uz = bz / l;
    const p = mode === 'detras' ? { x: b.x + ux * 0.9, z: b.z + uz * 0.9 } : { x: b.x - uz * 1.0, z: b.z + ux * 1.0 };
    n.pos = { x: p.x, y: st.player.pos.y, z: p.z };
    n.path = [];
    n.task = null;
    n.activity = 'idle';
    n.yaw = Math.atan2(st.player.pos.x - p.x, st.player.pos.z - p.z);
    __game.ctx.sim.holdNpc?.(n.id, 5);
    return { name: n.name, x: p.x, z: p.z };
  }, [bench, mode]);
  let where = await place('detras');
  await aim(page, h, bench.x, bench.y + 0.8, bench.z);
  await h.step(4);
  let s = await j();
  if (!(s.focus ?? '').startsWith('npc:')) {
    // Detrás puede haber pared: a un lado del banco.
    where = await place('lado');
    await aim(page, h, bench.x, bench.y + 0.8, bench.z);
    await h.step(4);
    s = await j();
  }
  check('apuntando al banco con el «!» cerca: «E Hablar»', (s.focus ?? '').startsWith('npc:') && /Hablar/.test(s.prompt?.text ?? ''), `foco ${s.focus} · ${s.prompt?.key ?? ''} ${s.prompt?.text ?? ''} · ${JSON.stringify(where)}`);
  await sh('04-charla-banco.png');

  // 2) A la cama con poca sed: «Dormir · Bebe antes» (y se puede dormir).
  await ev(() => { __game.cmd.setHour(21.3); const n = __game.state.player.needs; n.thirst = 30; n.hunger = 80; n.energy = 40; });
  await h.step(10);
  const bed = await useProp(page, h, '2:0', { label: 'cama', press: false, aimY: 0.5 });
  check('la cama avisa: Bebe antes', bed?.prompt?.text === 'Dormir' && bed?.prompt?.sub === 'Bebe antes' && !bed?.prompt?.disabled, JSON.stringify(bed?.prompt));
  await sh('01-cama-sed.png');

  // 3) Duerme; de madrugada (03:05 del día 2) la sed le despierta: «¡Sed, bebe!» y sin tarjeta del día.
  await page.keyboard.press('KeyE');
  await h.step(20);
  check('se acuesta', await ev(() => !!__game.state.player.sleeping));
  await ev(() => {
    const st = __game.state;
    st.time = 1440 + 3 * 60 + 5;
    st.player.needs.thirst = 8.4;
    st.player.needs.energy = 70;
  });
  let woke = null;
  for (let i = 0; i < 60; i++) {
    await h.step(4, 1 / 30);
    woke = await ev(() => ({ sleeping: !!__game.state.player.sleeping, hour: (__game.state.time % 1440) / 60 }));
    if (!woke.sleeping) break;
  }
  await h.step(20, 1 / 60);
  const t1 = await toasts();
  const lastLog = await ev(() => __game.state.log.slice(-3).map((l) => l.text));
  const hudText = await ev(() => document.querySelector('.ui-root')?.textContent ?? document.body.textContent ?? '');
  check('la sed le despierta de madrugada con un aviso corto', !woke.sleeping && woke.hour < 6 && lastLog.some((t) => /¡Sed, bebe!/.test(t)) && /¡Sed, bebe!/.test(hudText), `${JSON.stringify(woke)} · ${JSON.stringify(t1)} · ${JSON.stringify(lastLog)}`);
  await sh('02-despertar-noche-sed.png');
  await h.step(330, 1 / 60);
  check('de madrugada no sale la tarjeta del día', !(await dayCard()));
  await sh('02b-despertar-noche-sin-tarjeta.png');

  // 4) Bebe, vuelve a dormir y despierta de día: ahora sí, la tarjeta (con sol).
  await ev(() => { const n = __game.state.player.needs; n.thirst = 95; n.hunger = 90; });
  const bed2 = await useProp(page, h, '2:0', { label: 'cama 2', aimY: 0.5 });
  check('vuelve a dormir', !!bed2?.sleeping, JSON.stringify(bed2?.prompt));
  await ev(() => { const st = __game.state; st.time = 1440 + 6 * 60 + 50; st.player.needs.energy = 99.5; });
  await h.step(120, 1 / 30);
  const woke2 = await ev(() => ({ sleeping: !!__game.state.player.sleeping, hour: (__game.state.time % 1440) / 60 }));
  check('despierta de día', !woke2.sleeping && woke2.hour >= 6, JSON.stringify(woke2));
  let card = false;
  for (let i = 0; i < 12 && !card; i++) {
    await h.step(30, 1 / 60);
    card = await dayCard();
  }
  const sun = await ev(() => document.querySelector('.pg-day-sun')?.className ?? '');
  check('al despertar de día sale la tarjeta del día, con sol', card && !/pg-night/.test(sun), sun);
  await h.step(40, 1 / 60);
  await sh('03-despertar-dia-tarjeta.png');

  const bad = results.filter((r) => !r.ok);
  console.log(`\nResumen noche-charla: ${results.length - bad.length}/${results.length} OK`);
  if (bad.length) process.exitCode = 1;
};
