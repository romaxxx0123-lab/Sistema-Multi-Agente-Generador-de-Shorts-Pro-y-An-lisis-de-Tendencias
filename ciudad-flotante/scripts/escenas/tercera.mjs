/**
 * ESCENA: recorrido corto en TERCERA PERSONA (la vista de serie desde la ronda 5).
 *
 *   node scripts/shot.mjs --query "seed=1" --script scripts/escenas/tercera.mjs
 *
 * Pasa por cubierta, camarote, cocina, banco, bodega, timón, pesca en la borda, gancho,
 * construcción (B), inventario (Tab), diario (J), charla con un gatito, recompensa y cama, y hace
 * una captura en cada sitio. Comprueba que la vista es la tercera persona, que la mira está en el
 * centro y que lo que queda bajo la mira es lo que se usa, que en interiores la cámara no pasa del
 * techo y que, con la cámara pegada, el gatito se oculta.
 * Variables: SHOTS=0 (sin capturas), OUT=carpeta (por defecto test-output/ola5/camara3p/).
 * Imprime ✓/✗ por paso y termina con código 1 si alguno falla.
 */
import { install, stepUntil, shot, useProp, closePanel, setOut } from './lib.mjs';

const SHOTS = process.env.SHOTS !== '0';

export default async (page, h) => {
  setOut(process.env.OUT ?? 'test-output/ola5/camara3p/');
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
  /**
   * Tope de la cámara en interiores (el mismo que cameraRig.verticalLimits): alto de pared WALL_H
   * (3 m) en las cubiertas y LEVEL_H (3,2 m) en la bodega, menos 0,18 m; +1 cm de tolerancia.
   */
  const techo = (c) => c.feetY + (c.feetY < 1 ? 3.2 : 3.0) - 0.17;
  // La captura tarda y el mundo sigue: se congela la simulación mientras se toma.
  const freeze = (on) => ev((on) => { const s = __game.ctx.sim; if (!s.__tick) s.__tick = s.tick; s.tick = on ? () => {} : s.__tick; }, on);
  /** Apunta la MIRA (rayo de la cámara) a un punto: la cámara se mueve al girar, se repite. */
  const aimCross = async (x, y, z) => {
    for (let i = 0; i < 4; i++) {
      await ev(([x, y, z]) => {
        const c = __game.ctx.player.camera.position;
        const st = __game.state.player;
        const cam = __game.ctx.player.camera;
        const dx = x - c.x, dy = y - c.y, dz = z - c.z;
        const yaw = Math.atan2(-dx, -dz);
        const pitch = Math.atan2(dy, Math.hypot(dx, dz));
        // La cámara puede llevar un sesgo de cabeceo (asomarse): se descuenta.
        const bias = Number.isFinite(cam.rotation.x) ? cam.rotation.x - st.pitch : 0;
        __game.cmd.look(yaw, pitch - (Math.abs(bias) < 0.5 ? bias : 0));
      }, [x, y, z]);
      await h.step(3);
    }
  };
  /** Cámara: distancia a la cabeza del gatito, techo de la sala y si el avatar se ve. */
  const camInfo = () => ev(() => {
    const p = __game.state.player.pos;
    const c = __game.ctx.player.camera.position;
    const av = __game.ctx.avatar ?? __game.ctx.player?.avatar;
    const cross = document.querySelector('.hud-cross');
    const r = cross?.getBoundingClientRect();
    return {
      head: Math.hypot(c.x - p.x, c.y - (p.y + 0.85), c.z - p.z),
      camY: c.y,
      feetY: p.y,
      indoor: __game.ctx.player.isIndoor(),
      avatar: av?.object?.visible ?? null,
      cross: r ? { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight } : null,
    };
  });
  /** Ve a un mueble (sin pulsar), centra la mira en él y comprueba que el aviso es suyo. */
  const visit = async (key, label, file, aimY = 0.9) => {
    const info = await ev((k) => window.__qa.propStand(k), key);
    if (!info) {
      check(`${label}: existe`, false, key);
      return null;
    }
    await useProp(page, h, key, { label, press: false, aimY });
    await aimCross(info.prop.x, info.prop.y + aimY, info.prop.z);
    await h.step(30);
    const s = await j();
    const c = await camInfo();
    check(`${label}: la mira está sobre el mueble`, s.focus === `prop:${key}` || (s.focus ?? '').includes(key), `foco ${s.focus} · ${s.prompt?.key ?? ''} ${s.prompt?.text ?? 'sin aviso'}`);
    if (c.indoor) check(`${label}: la cámara no pasa del techo`, c.camY <= techo(c), `cámara ${c.camY.toFixed(2)} · techo ${techo(c).toFixed(2)}`);
    await freeze(true);
    await sh(file);
    await freeze(false);
    return { s, c, info };
  };

  page.on('dialog', (d) => d.dismiss());
  await ev(() => { __game.ctx.input.lockUnavailable = true; });
  await install(page);
  await h.step(20);
  await ev(() => { if (__game.ctx.ui.panelOpen) __game.ctx.ui.closePanel(); __game.cmd.setHour(10); });
  await h.step(10);

  // 0) Tercera persona de serie, con la mira en el centro.
  let s = await j();
  check('tercera persona por defecto', s.perspective === 'third' && (await ev(() => __game.ctx.settings.perspective)) === 'third', s.perspective);

  // 1) Cubierta.
  await ev(() => { __game.cmd.herramienta('martillo'); __game.cmd.teleport(4, 3.2, 3); __game.cmd.look(-Math.PI / 2, -0.12); });
  await h.step(60);
  let c = await camInfo();
  check('cubierta: el gatito se ve y la mira está en el centro', c.avatar === true && !!c.cross && Math.abs(c.cross.x - 0.5) < 0.02 && Math.abs(c.cross.y - 0.5) < 0.02, JSON.stringify(c));
  await sh('01-cubierta.png');

  // 2) Camarote (estrecho), 3) cocina, 4) banco, 5) bodega, 6) timón.
  await visit('2:0', 'camarote', '02-camarote.png', 0.5);
  await visit('3:0', 'cocina', '03-cocina.png');
  await visit('6:0', 'banco', '04-banco.png');
  await visit('9:0', 'bodega', '05-bodega.png');
  // Escaleras: mirando hacia arriba desde la bodega (la cámara no se mete en el forjado).
  await ev(() => { const st = __game.state.player; st.pitch = 0.6; });
  await h.step(40);
  c = await camInfo();
  check('bodega mirando arriba: la cámara no pasa del techo', c.camY <= techo(c), `cámara ${c.camY.toFixed(2)} · techo ${techo(c).toFixed(2)}`);
  await sh('05b-bodega-arriba.png');
  await visit('10:0', 'timon', '06-timon.png');

  // 7) Cámara pegada al gatito (de espaldas a una pared): se oculta en vez de llenar la pantalla.
  const wall = await ev(() => {
    const p = __game.state.player.pos;
    const sim = __game.ctx.sim;
    // Gira hasta que el brazo de cámara choque de cerca con algo.
    for (let k = 0; k < 48; k++) {
      __game.cmd.look((k / 48) * Math.PI * 2, -0.1);
      for (let i = 0; i < 20; i++) __game.cmd.step(1);
      const c = __game.ctx.player.camera.position;
      const d = Math.hypot(c.x - p.x, c.y - (p.y + 0.85), c.z - p.z);
      if (d < 0.9) return { d, visible: __game.ctx.player?.avatar?.object?.visible ?? null, yaw: (k / 48) * Math.PI * 2, sim: !!sim };
    }
    return null;
  });
  if (wall) {
    check('cámara pegada: el gatito se oculta', wall.visible === false, JSON.stringify(wall));
    await sh('07-pegada.png');
  } else console.log('· sin rincón donde la cámara quede pegada (se omite)');

  // 8) Pesca en la borda (asomado, sobre el hombro).
  await ev(() => { __game.cmd.herramienta('cana'); __game.cmd.teleport(6, 3.2, 6.7); __game.cmd.look(Math.PI, -0.45); });
  await h.step(60);
  await ev(() => __game.cmd.pulsar('Mouse0', 2));
  await h.step(100);
  s = await j();
  check('pesca: lanza desde la mira', s.tools?.fishing && s.tools.fishing !== 'idle', JSON.stringify(s.tools));
  await sh('08-pesca.png');
  await ev(() => __game.cmd.pulsar('Mouse0', 2));
  await h.step(30);

  // 9) Gancho: diana bajo la mira.
  await ev(() => { __game.cmd.herramienta('gancho'); __game.cmd.look(Math.PI, -0.3); });
  await h.step(10);
  const id = await ev(() => __game.cmd.resto('barril', 7, 1));
  for (let i = 0; i < 4; i++) { await ev((id) => __game.cmd.mirarResto(id), id); await h.step(6); }
  await freeze(true);
  await h.step(2);
  s = await j();
  const mark = await ev(() => __game.ctx.interaction.fx.marker.visible);
  check('gancho: diana sobre el resto', mark && /Lanzar/.test(s.prompt?.text ?? ''), s.prompt?.text ?? 'sin aviso');
  await sh('09-gancho.png');
  await freeze(false);

  // 10) Modo construcción (B).
  await ev(() => { __game.cmd.herramienta('martillo'); __game.cmd.teleport(4, 3.2, 2); __game.cmd.look(-Math.PI / 2, -0.2); });
  await h.step(20);
  await page.keyboard.press('KeyB');
  await h.step(40);
  check('construcción con B', (await ev(() => __game.ctx.mode)) === 'build');
  await sh('10-construccion.png');
  await page.keyboard.press('KeyB');
  await h.step(20);
  if ((await ev(() => __game.ctx.mode)) === 'build') { await page.keyboard.press('Escape'); await h.step(20); }

  // 11) Inventario (Tab) y 12) diario (J): plano de frente a tu gatito.
  await page.keyboard.press('Tab');
  await h.step(45);
  check('inventario con Tab', (await ev(() => __game.ctx.ui.currentPanel?.kind)) === 'inventory');
  await sh('11-inventario.png');
  await closePanel(page, h);
  await h.step(30);
  await page.keyboard.press('KeyJ');
  await h.step(45);
  check('diario con J', !!(await ev(() => __game.ctx.ui.panelOpen)));
  await sh('12-diario.png');
  await closePanel(page, h);
  await h.step(30);

  // 13) Charla con un gatito (se le trae a cubierta y se le mira con la mira).
  const n = await ev(() => {
    const w = __game.state.npcs.find((n) => n.awayUntil === null && n.activity !== 'sleeping');
    if (!w) return null;
    w.pos = { x: 2.4, y: 3.2, z: 1.2 };
    w.path = [];
    w.activity = 'idle';
    return { id: w.id, pos: { ...w.pos } };
  });
  if (n) {
    await ev((n) => { __game.cmd.teleport(n.pos.x + 2.0, n.pos.y, n.pos.z + 0.4); }, n);
    await h.step(4);
    for (let i = 0; i < 3; i++) {
      const p = await ev((id) => __game.state.npcs.find((x) => x.id === id).pos, n.id);
      await aimCross(p.x, p.y + 0.75, p.z);
      await h.step(4);
    }
    s = await j();
    check('gatito bajo la mira', (s.focus ?? '').includes(n.id), `foco ${s.focus}`);
    await ev(() => __game.cmd.pulsar('KeyE', 2));
    await h.step(45);
    check('charla abierta', (await ev(() => __game.ctx.ui.currentPanel?.kind)) === 'npc');
    await sh('13-charla.png');
    await closePanel(page, h);
    await h.step(30);
  } else check('charla con un gatito', false, 'sin gatitos');

  // 14) Momento de recompensa.
  await ev(() => { __game.cmd.teleport(2, 3.2, 0); __game.cmd.look(0.6, -0.1); __game.cmd.recompensa('pez', 'dorada'); });
  await h.step(52);
  s = await j();
  check('momento de recompensa', !!s.reward);
  await sh('14-recompensa.png');
  await h.step(160);

  // 15) Durmiendo en la cama (tercera persona: desde arriba, sin atravesar el techo).
  await ev(() => __game.cmd.setHour(21.2));
  await h.step(10);
  await useProp(page, h, '2:0', { label: 'cama' });
  await h.step(90, 0.05);
  c = await camInfo();
  const sleeping = await ev(() => !!__game.state.player.sleeping);
  check('durmiendo: la cámara no pasa del techo', sleeping && c.camY <= techo(c), `dormido ${sleeping} · cámara ${c.camY.toFixed(2)} · pies ${c.feetY.toFixed(2)}`);
  await sh('15-dormir.png');

  const bad = results.filter((r) => !r.ok);
  console.log(`\nResumen tercera persona: ${results.length - bad.length}/${results.length} OK`);
  if (bad.length) process.exitCode = 1;
};
