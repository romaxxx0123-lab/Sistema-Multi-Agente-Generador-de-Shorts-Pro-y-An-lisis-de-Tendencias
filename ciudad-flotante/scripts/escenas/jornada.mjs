/**
 * ESCENA LARGA DE PULIDO: una jornada completa como la jugaría alguien exigente, con capturas en
 * cada paso (portada → menú → nueva partida con intro → tutorial → pescar → cocinar → hablar con
 * un gatito → timón → construir → pausa → dormir → día 2).
 *
 *   node scripts/shot.mjs --query "seed=1" --script scripts/escenas/jornada.mjs
 *
 * Variables: SHOTS=0 (sin capturas), OUT=carpeta (por defecto test-output/ola2/pulido/jornada/).
 * Imprime cada paso OK/FALLO y termina con código 1 si alguno falla.
 */
import { install, log, goTo, aim, stepUntil, press, click, shot, clickText, useProp, closePanel, invOf, slotClick, setOut, encargar, echarLena, voltear } from './lib.mjs';

const SHOTS = process.env.SHOTS !== '0';

export default async (page, h) => {
  setOut(process.env.OUT ?? 'test-output/ola2/pulido/jornada/');
  const results = [];
  const check = (name, ok, info = '') => {
    results.push({ name, ok: !!ok, info });
    console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' · ' + info : ''}`);
  };
  const sh = async (n) => {
    if (SHOTS) await shot(page, h, n);
  };
  const ev = (js, arg) => page.evaluate(js, arg);
  page.on('dialog', (d) => d.dismiss());
  await ev(() => {
    __game.ctx.input.lockUnavailable = true;
  });
  await install(page);

  // 1. Portada y menú principal.
  check('arranca en la portada', (await ev(() => __game.cmd.uiScreen())) === 'title');
  await sh('00-portada.png');
  await page.keyboard.press('Enter');
  await h.step(20);
  check('cualquier tecla lleva al menú', (await ev(() => __game.cmd.uiScreen())) === 'main');
  await sh('01-menu.png');

  // 2. Nueva partida con intro (con el teclado: ↓/↑ hasta «Nueva partida» e Intro).
  const btn = page.locator('button', { hasText: 'Nueva partida' }).first();
  const box = await btn.boundingBox();
  if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await h.step(5);
  if (await page.locator('button', { hasText: 'Empezar' }).count()) await clickText(page, h, 'button', 'Empezar');
  await stepUntil(page, "g.ctx.mode === 'play' && g.ctx.ui.introPlaying", 120, 0.05);
  check('la intro empieza tras el iris', await ev(() => __game.ctx.ui.introPlaying));
  await stepUntil(page, 'false', 70, 0.05);
  await sh('02-intro.png');
  const logo = await stepUntil(page, '!g.ctx.ui.introPlaying || g.cmd.uiIntro().index >= 3', 900, 0.05);
  await stepUntil(page, 'false', 40, 0.05);
  await sh('03-intro-final.png');
  check('la intro llega al final', logo.ok);
  await stepUntil(page, '!g.ctx.ui.introPlaying && !g.ctx.ui.transitioning', 900, 0.05);
  if (await ev(() => __game.ctx.ui.introPlaying)) {
    await page.keyboard.press('Escape');
    await stepUntil(page, '!g.ctx.ui.introPlaying && !g.ctx.ui.transitioning', 200, 0.05);
  }
  await h.step(30);
  check('tras la intro, a jugar', (await ev(() => __game.ctx.mode)) === 'play' && !(await ev(() => __game.ctx.paused)));
  await sh('04-inicio.png');
  await log(page, 'inicio');

  // 3. Pescar desde la borda (caña regalada: aquí se mira la interfaz, no la fabricación).
  await ev(() => __game.cmd.give('cana', 1));
  await h.step(2);
  const rodSlot = await ev(() => __game.state.player.inventory.slots.findIndex((s) => s && s.id === 'cana'));
  if (rodSlot >= 0 && rodSlot < 8) await press(page, h, `Digit${rodSlot + 1}`);
  else if (rodSlot >= 8) {
    await ev((i) => __game.sim.moveItem({ kind: 'player' }, i, { kind: 'player' }, 7), rodSlot);
    await press(page, h, 'Digit8');
  }
  await goTo(page, h, 6, 3.2, 7.0, { label: 'borda estribor' });
  let fish = 0;
  for (let attempt = 0; attempt < 6 && fish < 1; attempt++) {
    await aim(page, h, 6 + attempt * 0.3, 0, 14);
    await click(page, h);
    await stepUntil(page, `g.cmd.jugador().tools.fishing === 'bite' || g.cmd.jugador().tools.fishing === 'idle'`, 3000, 1 / 30);
    if ((await ev(() => __game.cmd.jugador().tools.fishing)) !== 'bite') continue;
    if (attempt === 0 || fish === 0) await sh('05-pica.png');
    await click(page, h);
    await ev(() => __game.cmd.pescaAuto(true));
    await stepUntil(page, `g.cmd.jugador().tools.fishing === 'idle'`, 600);
    await ev(() => __game.cmd.pescaAuto(false));
    fish = await ev(() => __game.state.player.stats.fishCaught);
  }
  check('pescar con la caña', fish >= 1, `${fish} capturas`);

  // 4. Cocinar el pescado (E en el fogón: foco de cámara en el mueble).
  let u = await useProp(page, h, '3:0', { label: 'fogon' });
  check('abrir la cocina', u?.panel);
  const t0 = await ev(() => __game.state.time);
  await encargar(page, h, 'pescado_asado', 'Pescado asado', 'cocinar');
  await echarLena(page, h);
  // Ronda 8: el plato no se termina sin su vuelta. Aquí se le da tarde (al final de su ventana), así
  // sale en sus 8 min de siempre: lo que viene (la charla con Marina) depende de dónde ande cada
  // gatito a esa hora. La vuelta a tiempo la prueba primer-dia.mjs.
  const flip = await voltear(page, h, { tarde: true });
  console.log(`vuelta: ${JSON.stringify(flip)} · ${((await ev(() => __game.state.time)) - t0).toFixed(1)} min`);
  await stepUntil(page, `!g.state.ship.modules.find(m=>m.id===3).queue.some((j) => j.by !== 'npc')`, 1200, 0.1);
  await sh('06-cocina.png');
  const ktray = await invOf(page, { kind: 'module', id: 3, slot: 'inventory' });
  const asado = ktray?.find((e) => e.includes(':pescado_asado'));
  if (asado) await slotClick(page, h, 'module:3:inventory', Number(asado.split(':')[0]));
  const food = await ev(() => __game.state.player.inventory.slots.findIndex((s) => s && s.id === 'pescado_asado'));
  check('el pescado asado va a la barra rápida', food >= 0 && food < 8, `ranura ${food}`);
  await closePanel(page, h);
  check('Esc cierra la cocina', !(await ev(() => __game.ctx.ui.panelOpen)));

  // 5. Hablar con Marina: diálogo, «Dar objeto» y Esc paso a paso.
  const m = await ev(() => {
    const n = __game.state.npcs.find((x) => x.name === 'Marina') ?? __game.state.npcs[0];
    return { id: n.id, x: n.pos.x, y: n.pos.y, z: n.pos.z };
  });
  await goTo(page, h, m.x + 1.6, m.y, m.z, { label: 'junto a Marina', tol: 0.5 });
  // Si ha seguido paseando mientras llegábamos, se la alcanza otra vez (como haría un jugador).
  for (let i = 0; i < 3; i++) {
    const far = await ev((id) => {
      const n = __game.state.npcs.find((x) => x.id === id);
      const p = __game.state.player.pos;
      return Math.hypot(n.pos.x - p.x, n.pos.z - p.z) > 2.2 ? { x: n.pos.x, y: n.pos.y, z: n.pos.z } : null;
    }, m.id);
    if (!far) break;
    await goTo(page, h, far.x + 1.4, far.y, far.z, { label: 'alcanzar a Marina', tol: 0.5 });
  }
  const m2 = await ev((id) => {
    const n = __game.state.npcs.find((x) => x.id === id);
    return { x: n.pos.x, y: n.pos.y, z: n.pos.z };
  }, m.id);
  await aim(page, h, m2.x, m2.y + 1.0, m2.z);
  await h.step(2);
  await page.keyboard.press('KeyE');
  await stepUntil(page, 'false', 40);
  let talk = await ev(() => __game.ctx.ui.currentPanel?.kind);
  check('E sobre el gatito abre la charla', talk === 'npc', String(talk));
  await stepUntil(page, 'false', 30);
  await sh('07-dialogo.png');
  // La primera charla con Marina es su bienvenida (una sola opción, «¡A la orden!»): se acepta y se
  // vuelve a hablar para ver las opciones de siempre.
  if (talk === 'npc' && (await ev(() => !!document.querySelector('.dlg-opts.welcome')))) {
    for (let i = 0; i < 6 && (await ev(() => !!document.querySelector('.dlg-opts.welcome'))); i++) {
      await page.keyboard.press('Digit1');
      await stepUntil(page, 'false', 20);
    }
    if (await ev(() => __game.ctx.ui.currentPanel?.kind === 'npc')) await page.keyboard.press('Escape');
    await stepUntil(page, 'false', 20);
    const m3 = await ev((id) => {
      const n = __game.state.npcs.find((x) => x.id === id);
      return { x: n.pos.x, y: n.pos.y, z: n.pos.z };
    }, m.id);
    await aim(page, h, m3.x, m3.y + 1.0, m3.z);
    await h.step(2);
    await page.keyboard.press('KeyE');
    await stepUntil(page, 'false', 40);
    talk = await ev(() => __game.ctx.ui.currentPanel?.kind);
    await stepUntil(page, 'false', 30);
  }
  if (talk === 'npc') {
    await page.keyboard.press('Digit2');
    await h.step(10);
    await sh('08-dar-objeto.png');
    await page.keyboard.press('Escape');
    await h.step(4);
    const still = await ev(() => __game.ctx.ui.currentPanel?.kind === 'npc' && !__game.ctx.ui.ps?.giving);
    check('Esc cierra solo «Dar objeto» (un paso atrás)', still);
    await page.keyboard.press('Escape');
    await h.step(4);
    check('Esc otra vez termina la charla', !(await ev(() => __game.ctx.ui.panelOpen)));
  }

  // 6. Timón y carta náutica.
  u = await useProp(page, h, '10:0', { label: 'timon' });
  check('abrir el timón', u?.panel);
  await stepUntil(page, 'false', 30);
  await sh('09-timon.png');
  await closePanel(page, h);

  // 7. Modo construcción con miniaturas.
  await press(page, h, 'KeyB');
  await stepUntil(page, 'false', 40);
  check('B entra en construcción', (await ev(() => __game.ctx.mode)) === 'build');
  await sh('10-construir.png');
  await page.keyboard.press('Escape');
  await h.step(6);
  if ((await ev(() => __game.ctx.mode)) === 'build') {
    await page.keyboard.press('Escape');
    await h.step(6);
  }
  check('Esc vuelve al barco', (await ev(() => __game.ctx.mode)) === 'play');

  // 8. Pausa (y guardar desde ella: sin aviso encima de la postal).
  await page.keyboard.press('Escape');
  await h.step(8);
  check('Esc pausa', await ev(() => __game.ctx.paused));
  await ev(() => __game.ctx.saveGame?.('auto'));
  await h.step(6);
  const toastOverMenu = await ev(() => [...document.querySelectorAll('.hud-toasts .toast')].map((t) => t.textContent));
  check('sin avisos encima de la pausa', !toastOverMenu.some((t) => /guardada/i.test(t)), JSON.stringify(toastOverMenu));
  await sh('11-pausa.png');
  await page.keyboard.press('Escape');
  await h.step(6);
  check('Esc reanuda', !(await ev(() => __game.ctx.paused)));

  // 9. Dormir y día 2.
  await ev(() => __game.cmd.setHour(21.5));
  await h.step(5);
  u = await useProp(page, h, '2:0', { label: 'cama camarote' });
  const slept = await ev(() => !!__game.state.player.sleeping);
  check('dormir en el camarote', slept);
  await stepUntil(page, 'false', 25);
  await sh('12-dormir.png');
  if (slept) {
    const woke = await stepUntil(page, `!g.state.player.sleeping`, 20000, 0.1);
    check('despertar al día siguiente', woke.ok);
    await stepUntil(page, 'false', 30);
    await sh('13-dia2.png');
  }
  await log(page, 'final');
  const bad = results.filter((r) => !r.ok);
  console.log(`\nRESUMEN jornada: ${results.length - bad.length}/${results.length} pasos correctos`);
  for (const r of bad) console.log(`  FALLO: ${r.name} ${r.info}`);
  if (bad.length) process.exitCode = 1;
};
