/**
 * ESCENA DE REGRESIÓN: cámara y sensación de juego (ola 2).
 *
 *   node scripts/shot.mjs --script scripts/escenas/camara.mjs
 *
 * Comprueba y fotografía: asomarse a la borda con la caña, la diana del gancho (primera y tercera
 * persona), la tercera persona pescando sobre el hombro, el momento de recompensa, un gatito que
 * te mira, el timón con la rueda, el despertar mirando a la puerta y el atasco B10 (empujar a un
 * gatito quieto tras hablar con él). Variables: SHOTS=0 (sin capturas), OUT=carpeta (por defecto
 * test-output/escenas/camara/).
 * Imprime ✓/✗ por paso y termina con código 1 si alguno falla.
 */
import { install, aim, stepUntil, shot, useProp, closePanel, setOut } from './lib.mjs';

const SHOTS = process.env.SHOTS !== '0';

export default async (page, h) => {
  setOut(process.env.OUT ?? 'test-output/escenas/camara/');
  const results = [];
  const check = (name, ok, info = '') => {
    results.push({ name, ok: !!ok, info });
    console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' · ' + info : ''}`);
  };
  const sh = async (n) => {
    if (SHOTS) await shot(page, h, n);
  };
  const ev = (js, arg) => page.evaluate(js, arg);
  const j = () => ev(() => __game.cmd.jugador());
  // La captura tarda y el mundo sigue: se congela la simulación mientras se toma (el resto deriva).
  const freeze = (on) => ev((on) => { const s = __game.ctx.sim; if (!s.__tick) s.__tick = s.tick; s.tick = on ? () => {} : s.__tick; }, on);

  page.on('dialog', (d) => d.dismiss());
  await ev(() => { __game.ctx.input.lockUnavailable = true; });
  await install(page);
  await h.step(20);
  await ev(() => { if (__game.ctx.ui.panelOpen) __game.ctx.ui.closePanel(); __game.cmd.setHour(10); });

  // 0) Consejo de la V (una vez) tras un rato en primera persona.
  await ev(() => { try { localStorage.removeItem('cf-consejo-v'); } catch {} __game.cmd.teleport(4, 3.2, 3); __game.cmd.look(-Math.PI / 2, -0.05); __game.ctx.player.vTipDone = false; __game.ctx.player.firstPersonTime = 29.6; });
  // Puede esperar en la cola del carril de avisos a que salgan los del arranque.
  const tip = await stepUntil(page, `(g.ctx.ui.hud?.toasts ?? []).some((t) => /Pulsa V/.test(t.text))`, 600);
  check('consejo «Pulsa V para ver a tu gatito»', tip?.ok, `${tip?.f} frames`);

  // 1) Asomarse a la borda con la caña (primera persona).
  await ev(() => { __game.cmd.herramienta('cana'); __game.cmd.teleport(6, 3.2, 6.7); __game.cmd.look(Math.PI, -0.4); });
  await h.step(60);
  let s = await j();
  check('con la caña junto a la borda, la cámara se asoma', s.lean > 0.8 && s.camera.y > 3.2 + 1.6 + 0.25, `lean ${s.lean?.toFixed(2)} · cámara y ${s.camera.y.toFixed(2)}`);
  await ev(() => __game.cmd.pulsar('Mouse0', 2));
  await h.step(90);
  await sh('01-asomado-pesca.png');
  await ev(() => __game.cmd.pulsar('Mouse0', 2));
  await h.step(30);

  // 2) Diana del gancho.
  await ev(() => { __game.cmd.herramienta('gancho'); __game.cmd.look(Math.PI, -0.3); });
  await h.step(10);
  const id = await ev(() => __game.cmd.resto('barril', 7, 1));
  for (let i = 0; i < 4; i++) { await ev((id) => __game.cmd.mirarResto(id), id); await h.step(6); }
  await freeze(true);
  await h.step(2);
  s = await j();
  const mark = await ev(() => __game.ctx.interaction.fx.marker.visible);
  check('diana del gancho sobre el resto', mark && /Lanzar/.test(s.prompt?.text ?? ''), s.prompt?.text ?? 'sin aviso');
  await sh('02-gancho-diana.png');
  await freeze(false);

  // 3) Tercera persona sobre el hombro, con la caña.
  await ev(() => { __game.cmd.herramienta('cana'); __game.cmd.look(Math.PI, -0.45); __game.ctx.player.perspective = 'third'; });
  await h.step(40);
  await ev(() => __game.cmd.pulsar('Mouse0', 2));
  await h.step(100);
  s = await j();
  check('tercera persona asomada: la cámara se acerca a la borda', s.lean > 0.8 && s.camera.z < 7.2, `cámara ${s.camera.x.toFixed(1)}, ${s.camera.y.toFixed(1)}, ${s.camera.z.toFixed(1)}`);
  await sh('03-tercera-pesca.png');
  await ev(() => __game.cmd.pulsar('Mouse0', 2));
  await ev(() => { __game.ctx.player.perspective = 'first'; __game.cmd.herramienta('martillo'); });
  await h.step(20);

  // 4) Momento de recompensa: de frente a tu gatito con el pez en alto.
  await ev(() => { __game.cmd.teleport(2, 3.2, 0); __game.cmd.look(0.6, -0.1); __game.cmd.recompensa('pez', 'dorada'); });
  await h.step(52);
  s = await j();
  const front = await ev(() => {
    const p = __game.state.player;
    const c = __game.ctx.player.camera.position;
    return (c.x - p.pos.x) * -Math.sin(p.yaw) + (c.z - p.pos.z) * -Math.cos(p.yaw);
  });
  check('momento de recompensa: la cámara enseña al gatito de frente', !!s.reward && front > 0.5, `delante ${front.toFixed(2)} m`);
  await sh('04-recompensa.png');
  await h.step(140);
  check('la recompensa termina sola', !(await j()).reward);

  // 5) Un gatito al que miras de cerca se para y te mira (se le trae a cubierta abierta, paseando).
  const n = await ev(() => {
    const w = __game.state.npcs.find((n) => n.awayUntil === null && n.activity !== 'sleeping');
    if (!w) return null;
    w.pos = { x: 2.4, y: 3.2, z: 1.2 };
    w.path = [];
    w.activity = 'idle';
    return { id: w.id, pos: { ...w.pos } };
  });
  if (n) {
    await ev((n) => { __game.cmd.teleport(n.pos.x + 1.9, n.pos.y, n.pos.z + 0.6); }, n);
    await h.step(4);
    for (let i = 0; i < 6; i++) {
      const p = await ev((id) => __game.state.npcs.find((x) => x.id === id).pos, n.id);
      await aim(page, h, p.x, p.y + 0.85, p.z);
      await h.step(8);
    }
    const att = await ev(() => __game.ctx.npcView?.attentionOf ?? __game.ctx.interaction.attention);
    check('el gatito mirado te presta atención', att === n.id, String(att));
    await sh('05-gatito-mira.png');
  } else check('el gatito mirado te presta atención', false, 'sin gatitos');

  // 6) Timón: rueda a la vista y «Llegada en …».
  await useProp(page, h, '10:0', { label: 'timon' });
  await h.step(40);
  const helm = await ev(() => ({ panel: __game.ctx.ui.currentPanel?.kind ?? null, txt: document.body.innerText.includes('Llegada en') }));
  check('timón con la llegada en titular', helm.panel === 'helm' && helm.txt, JSON.stringify(helm));
  await sh('06-timon.png');
  await closePanel(page, h);
  await h.step(10);

  // 7) B10: tras hablar con un gatito que se queda trabajando delante, W no deja atascado.
  const b10 = await ev(() => {
    const st = __game.state;
    const w = st.npcs.find((n) => n.awayUntil === null && n.activity === 'working' && Math.abs(n.pos.y - 3.2) < 0.3) ?? st.npcs.find((n) => n.awayUntil === null && n.activity !== 'sleeping');
    if (!w) return null;
    __game.cmd.teleport(w.pos.x + 0.62, w.pos.y, w.pos.z);
    __game.cmd.look(Math.PI / 2, -0.15);
    return { id: w.id, x: w.pos.x, z: w.pos.z };
  });
  if (b10) {
    await h.step(6);
    await ev(() => __game.cmd.pulsar('KeyE', 2));
    await h.step(20);
    await ev(() => { if (__game.ctx.ui.panelOpen) __game.ctx.ui.closePanel(); });
    await h.step(10);
    const a = await ev(() => ({ ...__game.state.player.pos }));
    await ev(() => __game.cmd.key('KeyW', true));
    await h.step(110);
    await ev(() => __game.cmd.key('KeyW', false));
    const b = await ev(() => ({ ...__game.state.player.pos }));
    const moved = Math.hypot(b.x - a.x, b.z - a.z);
    check('B10: no se queda atascado contra un gatito quieto', moved > 1, `${moved.toFixed(2)} m en 110 frames`);
  }

  // 8) Dormir y despertar mirando a la puerta, sin avisos apagados.
  await ev(() => __game.cmd.setHour(21.2));
  await h.step(10);
  await useProp(page, h, '2:0', { label: 'cama' });
  await h.step(30, 0.05);
  const woke = await stepUntil(page, `!g.state.player.sleeping`, 20000, 0.1);
  await h.step(30, 0.05);
  s = await j();
  const facing = await ev(() => {
    const st = __game.state.player;
    const doors = __game.ctx.sim.layout.doors.filter((d) => Math.abs(d.y - st.pos.y) < 1.5);
    let best = null;
    for (const d of doors) { const dd = Math.hypot(d.x - st.pos.x, d.z - st.pos.z); if (!best || dd < best.dd) best = { d, dd }; }
    if (!best) return null;
    const yaw = Math.atan2(-(best.d.x - st.pos.x), -(best.d.z - st.pos.z));
    return Math.abs(Math.atan2(Math.sin(yaw - st.yaw), Math.cos(yaw - st.yaw)));
  });
  check('despierta mirando a la puerta', !!woke?.ok && facing !== null && facing < 0.35, `desvío ${facing?.toFixed(2)} rad`);
  check('sin avisos desactivados al despertar', !s.prompt || !s.prompt.disabled, JSON.stringify(s.prompt));
  await sh('07-despertar.png');

  const bad = results.filter((r) => !r.ok);
  console.log(`\nResumen cámara: ${results.length - bad.length}/${results.length} OK`);
  if (bad.length) process.exitCode = 1;
};
