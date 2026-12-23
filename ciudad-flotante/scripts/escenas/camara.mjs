/**
 * ESCENA DE REGRESIÓN: cámara y sensación de juego (ola 2).
 *
 *   node scripts/shot.mjs --script scripts/escenas/camara.mjs
 *
 * Comprueba y fotografía: asomarse a la borda con la caña, la diana del gancho (primera y tercera
 * persona), la tercera persona pescando sobre el hombro, el momento de recompensa, un gatito que
 * te mira, el timón con la rueda, el despertar mirando a la puerta y el atasco B10 (empujar a un
 * gatito quieto tras hablar con él).
 * Ola 6 (tercera persona pulida): pesca a un lado y por detrás (sin picado cenital), gancho
 * apuntando con el hombro abierto, un gatito entre la cámara y el tuyo (se oculta), banco y timón
 * con el panel (sin tu gatito tapando el mueble), charla (la caña guardada) y polvo al correr.
 * Variables: SHOTS=0 (sin capturas), OUT=carpeta (por defecto test-output/ola6/camara/).
 * Imprime ✓/✗ por paso y termina con código 1 si alguno falla.
 */
import { install, aim, stepUntil, shot, useProp, closePanel, setOut } from './lib.mjs';

const SHOTS = process.env.SHOTS !== '0';

export default async (page, h) => {
  setOut(process.env.OUT ?? 'test-output/ola6/camara/');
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

  // 0) Consejo de la V (una vez) tras V_TIP_AFTER (90 s) jugando en tercera persona (la de serie).
  await ev(() => { try { localStorage.removeItem('cf-consejo-v3'); } catch {} __game.cmd.teleport(4, 3.2, 3); __game.cmd.look(-Math.PI / 2, -0.05); __game.ctx.player.perspective = 'third'; __game.ctx.player.vTipDone = false; __game.ctx.player.viewTipTime = 89.6; });
  // Puede esperar en la cola del carril de avisos a que salgan los del arranque.
  const tip = await stepUntil(page, `(g.ctx.ui.hud?.toasts ?? []).some((t) => /V para mirar con sus ojos/.test(t.text))`, 600);
  check('consejo «V para mirar con sus ojos»', tip?.ok, `${tip?.f} frames`);

  // ---- Ola 6: tercera persona pulida ----
  const third = () => ev(() => { __game.ctx.player.perspective = 'third'; });
  /** Cámara respecto a tu gatito: picado, lado (m a la derecha de la mirada) y si se ve. */
  const camRel = () => ev(() => {
    const st = __game.state.player;
    const cam = __game.ctx.player.camera;
    const c = cam.position;
    const rx = Math.cos(st.yaw), rz = -Math.sin(st.yaw);
    const av = __game.ctx.player?.avatar ?? __game.ctx.avatar;
    return { pitch: cam.rotation.x, side: (c.x - st.pos.x) * rx + (c.z - st.pos.z) * rz, up: c.y - st.pos.y, avatar: av?.object?.visible ?? null };
  });
  await third();
  await h.step(30);

  // A) Pesca en tercera persona: a un lado y por detrás, picado ≤ 0,7 rad, corcho y mar a la vista.
  await ev(() => { __game.cmd.herramienta('cana'); __game.cmd.teleport(6, 3.2, 6.7); __game.cmd.look(Math.PI, -0.45); });
  await h.step(60);
  await ev(() => __game.cmd.pulsar('Mouse0', 2));
  await h.step(100);
  // Aunque el jugador baje mucho la vista, el picado tiene tope.
  await ev(() => { __game.state.player.pitch = -1.3; });
  await h.step(30);
  let r = await camRel();
  let s = await j();
  check('pesca 3P: picado como mucho 0,7 rad, cámara a un lado y el gatito a la vista', s.tools?.fishing && s.tools.fishing !== 'idle' && r.pitch >= -0.7 && Math.abs(r.side) > 0.6 && r.avatar === true, JSON.stringify({ ...r, fishing: s.tools?.fishing }));
  await freeze(true);
  await sh('pesca.png');
  await freeze(false);
  await ev(() => __game.cmd.pulsar('Mouse0', 2));
  await h.step(30);

  // B) Gancho apuntando: hombro abierto (~0,85 m) y cámara más alta; diana sobre el resto.
  await ev(() => { __game.cmd.herramienta('gancho'); __game.cmd.teleport(6, 3.2, 5.2); __game.cmd.look(Math.PI, -0.2); });
  await h.step(40);
  const idB = await ev(() => __game.cmd.resto('barril', 9, 2));
  for (let i = 0; i < 4; i++) { await ev((id) => __game.cmd.mirarResto(id), idB); await h.step(8); }
  await freeze(true);
  await h.step(2);
  r = await camRel();
  s = await j();
  const markB = await ev(() => __game.ctx.interaction.fx.marker.visible);
  check('gancho 3P: hombro abierto y diana sobre el resto', markB && r.side > 0.6 && r.avatar === true, JSON.stringify({ ...r, prompt: s.prompt?.text ?? null }));
  await sh('gancho-apuntando.png');
  await freeze(false);

  // C) Cocina con un gatito entre la cámara y el tuyo: se oculta en vez de tapar la pantalla.
  await ev(() => __game.cmd.herramienta('martillo'));
  const ck = await ev(() => window.__qa.propStand('3:0'));
  if (ck) {
    await useProp(page, h, '3:0', { label: 'cocina', press: false });
    await aim(page, h, ck.prop.x, ck.prop.y + 0.9, ck.prop.z);
    await h.step(30);
    // Se congela la simulación para que el gatito no se vaya a su sitio mientras se comprueba.
    await freeze(true);
    const nc = await ev(() => {
      const st = __game.state.player;
      const c = __game.ctx.player.camera.position;
      const w = __game.state.npcs.find((n) => n.awayUntil === null && n.activity !== 'sleeping');
      if (!w) return null;
      // A medio camino entre tu gatito y la cámara (en planta).
      w.pos = { x: st.pos.x + (c.x - st.pos.x) * 0.5, y: st.pos.y, z: st.pos.z + (c.z - st.pos.z) * 0.5 };
      w.path = [];
      w.task = null;
      w.activity = 'idle';
      return w.id;
    });
    await h.step(6);
    const hid = nc ? await ev((id) => __game.ctx.npcView.occludes(id), nc) : false;
    check('cocina: el gatito entre la cámara y el tuyo se oculta', !!nc && hid, String(nc));
    await sh('cocina-gatito-detras.png');
    await freeze(false);
  } else check('cocina: existe', false);

  // D) Banco y E) timón con su panel: el mueble encuadrado sin tu gatito tapando media pantalla.
  for (const [key, label, file, kind] of [['6:0', 'banco', 'banco-panel.png', 'station'], ['10:0', 'timon', 'timon-panel.png', 'helm']]) {
    await useProp(page, h, key, { label });
    await h.step(45);
    const pf = await ev(() => ({ kind: __game.ctx.ui.currentPanel?.kind ?? null, hide: !!__game.ctx.player.focus.shot?.hideAvatar, avatar: (__game.ctx.player?.avatar ?? __game.ctx.avatar)?.object?.visible ?? null, cam: { ...__game.ctx.player.camera.position }, pos: { ...__game.state.player.pos } }));
    const headD = Math.hypot(pf.cam.x - pf.pos.x, pf.cam.y - (pf.pos.y + 0.85), pf.cam.z - pf.pos.z);
    check(`${label} con panel: tu gatito no tapa el mueble`, pf.kind === kind && (pf.avatar === false || !pf.hide), JSON.stringify({ kind: pf.kind, hide: pf.hide, avatar: pf.avatar, headD: headD.toFixed(2) }));
    await sh(file);
    await closePanel(page, h);
    await h.step(20);
  }

  // F) Charla (con la caña en la mano: se guarda en el primer plano).
  await ev(() => __game.cmd.herramienta('cana'));
  const nf = await ev(() => {
    const w = __game.state.npcs.find((n) => n.awayUntil === null && n.activity !== 'sleeping');
    if (!w) return null;
    w.pos = { x: 2.4, y: 3.2, z: 1.2 };
    w.path = [];
    w.activity = 'idle';
    return { id: w.id, pos: { ...w.pos } };
  });
  if (nf) {
    await ev((n) => { __game.cmd.teleport(n.pos.x + 2.0, n.pos.y, n.pos.z + 0.4); }, nf);
    await h.step(4);
    for (let i = 0; i < 4; i++) {
      const p = await ev((id) => __game.state.npcs.find((x) => x.id === id).pos, nf.id);
      await aim(page, h, p.x, p.y + 0.75, p.z);
      await h.step(4);
    }
    await ev(() => __game.cmd.pulsar('KeyE', 2));
    await h.step(50);
    const tf = await ev(() => ({ kind: __game.ctx.ui.currentPanel?.kind ?? null, rod: (__game.ctx.player?.avatar ?? __game.ctx.avatar)?.rig?.root?.getObjectByName('herramienta')?.visible ?? null }));
    check('charla: la caña no se cuela en el primer plano', tf.kind === 'npc' && tf.rod !== true, JSON.stringify(tf));
    await sh('charla.png');
    await closePanel(page, h);
    await h.step(30);
  } else check('charla', false, 'sin gatitos');

  // G) Correr con polvo (bocanadas suaves: esfera sin luz, beis claro) y la caña al hombro.
  await ev(() => { __game.cmd.herramienta('cana'); __game.cmd.teleport(-2, 3.2, 3.2); __game.cmd.look(-Math.PI / 2, -0.12); });
  await h.step(20);
  await ev(() => { __game.cmd.key('ShiftLeft', true); __game.cmd.key('KeyW', true); });
  await h.step(42);
  const dust = await ev(() => { let m = null; __game.ctx.shipView.group?.traverse?.((o) => { if (o.name === 'particulas-polvo') m = o; }); return m ? { count: m.count, basic: m.material.type } : null; });
  check('correr: polvo en bocanadas suaves', !!dust && dust.count > 0 && dust.basic === 'MeshBasicMaterial', JSON.stringify(dust));
  const rodRest = await ev(() => (__game.ctx.player?.avatar ?? __game.ctx.avatar)?.rodRested ?? null);
  check('correr con la caña: al hombro, inclinada hacia atrás', rodRest !== null && rodRest > 0.9, String(rodRest));
  await freeze(true);
  await sh('correr-polvo.png');
  await freeze(false);
  await ev(() => { __game.cmd.key('ShiftLeft', false); __game.cmd.key('KeyW', false); });
  await h.step(10);

  // 1) Asomarse a la borda con la caña (primera persona).
  await ev(() => { __game.ctx.player.perspective = 'first'; __game.cmd.herramienta('cana'); __game.cmd.teleport(6, 3.2, 6.7); __game.cmd.look(Math.PI, -0.4); });
  await h.step(60);
  s = await j();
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
