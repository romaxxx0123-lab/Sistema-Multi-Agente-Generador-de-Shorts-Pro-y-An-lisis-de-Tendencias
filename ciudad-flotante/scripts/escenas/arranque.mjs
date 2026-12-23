/**
 * ESCENA: los primeros minutos de una partida nueva en TERCERA persona (ronda 6, área «arranque»).
 *
 *   node scripts/shot.mjs --query "autostart&seed=1&bienvenida" --script scripts/escenas/arranque.mjs
 *
 * Bienvenida de Marina → «Rescata restos» con restos a tiro en el primer minuto → un resto fuera de
 * alcance (el garfio se lanza, cae corto a la distancia máxima, se tensa y vuelve; sin texto) →
 * «Fabrica una caña» en el banco → «Pesca en la borda».
 * Comprueba: restos a 12-18 m nada más empezar, el cartel GRANDE de cada paso nuevo, una sola pista
 * con el gancho en la mano, la mira-aro de 3.ª persona y que la cinta «N/8» no cuenta hacia atrás.
 * Variables: SHOTS=0 (sin capturas), SHOT_ONLY=a.png,b.png (solo esas), OUT=carpeta (por defecto
 * test-output/ola6/arranque/).
 * Imprime ✓/✗ por paso y termina con código 1 si alguno falla.
 */
import { install, stepUntil, shot, useProp, closePanel, setOut, press, click, aim, goTo, clickText, invOf, slotClick, encargar, martillar } from './lib.mjs';

const SHOTS = process.env.SHOTS !== '0';

export default async (page, h) => {
  setOut(process.env.OUT ?? 'test-output/ola6/arranque/');
  const results = [];
  const check = (name, ok, info = '') => {
    results.push({ name, ok: !!ok, info });
    console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' · ' + info : ''}`);
  };
  // SHOT_ONLY=a.png,b.png: solo esas capturas (con SHOTS=0, para no esperar a todas).
  const ONLY = (process.env.SHOT_ONLY ?? '').split(',').filter(Boolean);
  const sh = async (n) => {
    if (SHOTS || ONLY.includes(n)) await shot(page, h, n);
  };
  const ev = (js, arg) => page.evaluate(js, arg);
  const ribbon = () => ev(() => document.querySelector('.tut-card .tc-ribbon b')?.textContent ?? null);
  const ribbons = [];
  const noteRibbon = async () => {
    const r = await ribbon();
    if (r) ribbons.push(Number(r.split('/')[0]));
  };
  const nearDebris = () => ev(() => {
    const p = __game.state.player.pos;
    return __game.state.debris.map((d) => ({ id: d.id, x: d.pos.x, z: d.pos.z, dist: Math.hypot(d.pos.x - p.x, d.pos.z - p.z) })).sort((a, b) => a.dist - b.dist);
  });
  /** El cartel va en tiempo real y la captura tarda: se congela su animación en el momento grande. */
  const heroAt = (ms) => ev((ms) => {
    const el = document.querySelector('.tut-card.hero');
    if (!el) return false;
    for (const a of el.getAnimations()) {
      a.pause();
      a.currentTime = ms;
    }
    return true;
  }, ms);
  const heroRelease = () => ev(() => {
    for (const a of document.querySelector('.tut-card')?.getAnimations() ?? []) a.play();
  });
  const finish = () => {
    const ok = results.filter((r) => r.ok).length;
    console.log(`\n${ok}/${results.length} pasos correctos`);
    if (ok !== results.length) process.exitCode = 1;
  };

  await install(page);
  // Dónde quedó el ratón (los clics reales van a lo que haya debajo del puntero).
  await ev(() => {
    const rec = (e) => { window.__mxy = [e.clientX, e.clientY]; };
    window.addEventListener('mousemove', rec, true);
    window.addEventListener('mousedown', (e) => { rec(e); window.__mdown = (() => { const el = document.elementFromPoint(e.clientX, e.clientY); return el ? `${el.tagName.toLowerCase()}.${String(el.className).split(' ').join('.')}` : null; })(); }, true);
  });
  await h.step(20);
  const t0 = await ev(() => __game.state.time);

  // 0. Arranque: tercera persona, Marina viene, restos ya a tiro.
  check('tercera persona de serie', (await ev(() => __game.ctx.player.perspective)) === 'third');
  let deb = await nearDebris();
  check('restos a tiro nada más empezar (12-18 m)', deb.filter((d) => d.dist >= 11.5 && d.dist <= 18.5).length >= 2, deb.slice(0, 3).map((d) => d.dist.toFixed(1)).join(', '));
  check('cartel grande «Habla con Marina»', await ev(() => !!document.querySelector('.tut-card.hero[data-step="bienvenida"]')));
  await heroAt(1400);
  await sh('00-arranque.png');
  await heroRelease();

  // 1. Bienvenida: la charla se abre sola.
  const opened = await stepUntil(page, 'g.ctx.ui.panelOpen', 1500, 1 / 30);
  check('la bienvenida se abre sola', opened.ok);
  await sh('01-bienvenida.png');
  await clickText(page, h, '.ui-panels button', 'A la orden');
  await h.step(10);
  check('bienvenida aceptada', await ev(() => __game.state.welcome?.stage === 'hecha' && !__game.ctx.ui.panelOpen));
  const tAccept = await ev(() => __game.state.time);
  await h.step(20);
  check('cartel grande «Rescata restos»', await ev(() => !!document.querySelector('.tut-card.hero[data-step="gancho"]')));
  await noteRibbon();
  await heroAt(1400);
  await sh('02-rescata-restos.png');
  await heroAt(2900);
  await sh('02b-vuela-a-la-esquina.png');
  await heroRelease();
  deb = await nearDebris();
  check('los restos siguen a tiro tras la charla', deb.filter((d) => d.dist <= 24).length >= 2, deb.slice(0, 2).map((d) => d.dist.toFixed(1)).join(', '));

  // 2. Gancho: a la borda de ese costado, una sola pista y la mira-aro.
  await press(page, h, 'Digit1');
  const side = (await nearDebris())[0].z < 0 ? -1 : 1;
  const px = await ev(() => __game.state.player.pos.x);
  await goTo(page, h, px + 2, 3.2, side * 6.8, { label: 'borda' });
  await h.step(150); // el rótulo de la ranura y el cartel se van
  let got = 0;
  for (let attempt = 0; attempt < 4 && got < 1; attempt++) {
    const tgt = (await nearDebris())[0];
    const wy = await ev(([x, z]) => __game.ctx.renderer.waterHeight(x, z), [tgt.x, tgt.z]);
    await aim(page, h, tgt.x, wy + 0.3, tgt.z);
    await h.step(4);
    if (attempt === 0) {
      const hints = await ev(() => ({
        prompt: document.querySelector('.hud-prompt:not(.hidden)')?.textContent ?? null,
        help: !!document.querySelector('.guide-help.on'),
        name: !!document.querySelector('.hb-name.show'),
        tag: !!document.querySelector('.guide-tag.on'),
        ring: (() => {
          const c = document.querySelector('.hud-cross.third.tool');
          return c ? Math.round(c.getBoundingClientRect().width) : 0;
        })(),
      }));
      check('una sola pista con el gancho en la mano', !!hints.prompt && !hints.help && !hints.name && !hints.tag, JSON.stringify(hints));
      check('mira-aro de 16-18 px con herramienta (3.ª persona)', hints.ring >= 15 && hints.ring <= 20, `${hints.ring} px`);
      await sh('03-gancho-apuntar.png');
    }
    const before = await ev(() => { const t = __game.cmd.tirones(); return { ok: t.aim?.ok ?? null, marker: t.marker.visible }; });
    // Intento 0: clic real del ratón. Si no rescata, los siguientes pulsan el clic con cmd.pulsar (sin
    // ratón: en el navegador automático no hay captura y el puntero libre mueve la vista).
    if (attempt === 0) await click(page, h);
    else await ev(() => __game.cmd.pulsar('Mouse0', 2));
    const thrown = await ev(() => { const hk = __game.ctx.interaction.hook; return { hook: hk.phase, target: hk.targetDebris, under: window.__mdown ?? null, toasts: __game.cmd.jugador().toasts.slice(-2) }; });
    console.log(`gancho intento ${attempt}: antes ${JSON.stringify(before)} · tras el clic ${JSON.stringify(thrown)}`);
    await stepUntil(page, `g.cmd.jugador().tools.hook === 'idle'`, 1500);
    got = await ev(() => __game.state.player.stats.debrisCollected);
  }
  const tHook = (await ev(() => __game.state.time)) - tAccept;
  check('resto rescatado en el primer minuto tras la bienvenida', got >= 1 && tHook <= 60, `${got} restos a los ${tHook.toFixed(0)} min de juego (arranque ${t0.toFixed(0)})`);
  await h.step(20);
  await sh('04-gancho-hecho.png');

  // 3. Fuera de alcance: sin texto. El garfio se lanza hacia el resto, cae corto a la distancia máxima
  // del cabo (fuera del casco, en la línea del resto), el cabo se tensa con un tironcito, queda un aro
  // tenue en el agua y vuelve a la mano.
  await ev(() => {
    const st = __game.state;
    const p = st.player.pos;
    const side = p.z < 0 ? -1 : 1;
    st.debris.push({ id: __game.sim.nextId(), kind: 'barril', pos: { x: p.x + 16, z: p.z + side * 21 }, vel: { x: 0, z: 0 }, loot: [{ id: 'plastico', qty: 1 }], spin: 0 });
  });
  const far = (await nearDebris()).find((d) => d.dist > 25);
  await stepUntil(page, `g.cmd.jugador().tools.hook === 'idle'`, 600);
  if (far) {
    const fy = await ev(([x, z]) => __game.ctx.renderer.waterHeight(x, z), [far.x, far.z]);
    await aim(page, h, far.x, fy + 0.3, far.z);
    await h.step(3);
    const before = await ev(() => __game.state.player.stats.debrisCollected);
    const aimed = await ev(() => { const t = __game.ctx.interaction.debrisTarget; return t ? { id: t.debris.id, dist: +t.dist.toFixed(1) } : null; });
    console.log(`resto lejano bajo la mira: ${JSON.stringify(aimed)} (el lejano es ${far.id})`);
    // Jugador y resto en el momento del clic (el resto deriva con la corriente mientras se prepara).
    const at0 = await ev((id) => { const d = __game.state.debris.find((x) => x.id === id); return { p: { ...__game.state.player.pos }, d: d ? { x: d.pos.x, z: d.pos.z } : null }; }, far.id);
    await ev(() => __game.cmd.pulsar('Mouse0', 1));
    // El tiro, por tramos: vuela (sin pista de texto), cae corto y se tensa (aro del alcance), vuelve.
    const phases = [await ev(() => __game.cmd.jugador().tools.hook)];
    const sample = () => ev(() => ({ ph: __game.cmd.jugador().tools.hook, prompt: document.querySelector('.hud-prompt:not(.hidden)')?.textContent ?? '', short: __game.cmd.tirones().short }));
    await stepUntil(page, `g.cmd.jugador().tools.hook === 'flying'`, 120);
    const fly = await sample();
    phases.push(fly.ph);
    await stepUntil(page, `g.cmd.jugador().tools.hook !== 'flying'`, 240);
    await h.step(8);
    const taut = await sample();
    phases.push(taut.ph);
    // Captura del momento (el juego no avanza mientras): garfio corto en el agua, cabo tenso, aro tenue.
    await sh('04b-cae-corto.png');
    await stepUntil(page, `g.cmd.jugador().tools.hook === 'retract' || g.cmd.jugador().tools.hook === 'idle'`, 120);
    const back = await sample();
    phases.push(back.ph);
    await stepUntil(page, `g.cmd.jugador().tools.hook === 'idle'`, 240);
    phases.push(await ev(() => __game.cmd.jugador().tools.hook));
    const seen = { phases, reach: !!taut.short?.reach, prompts: [fly, taut, back].filter((x) => x.ph !== 'idle' && x.prompt).length, short: taut.short };
    const p = at0.p;
    const after = await ev(() => ({
      toasts: __game.cmd.jugador().toasts.slice(-3),
      lane: [...document.querySelectorAll('.hud-toasts .toast')].map((t) => t.textContent),
      hook: __game.cmd.jugador().tools.hook,
      got: __game.state.player.stats.debrisCollected,
      half: __game.state.ship.width / 2,
    }));
    const s = seen.short;
    const dist = s ? Math.hypot(s.x - p.x, s.z - p.z) : 0;
    // En la línea del resto: el producto vectorial (distancia a la recta jugador→resto) es pequeño.
    const fd = at0.d ?? { x: far.x, z: far.z };
    const fl = Math.hypot(fd.x - p.x, fd.z - p.z) || 1;
    const off = s ? Math.abs((s.x - p.x) * (fd.z - p.z) / fl - (s.z - p.z) * (fd.x - p.x) / fl) : 99;
    const outside = !!s && Math.abs(s.z) > after.half + 1;
    check(
      'fuera de alcance: el garfio se lanza y cae corto (sin texto), tironcito y vuelve',
      seen.phases.includes('flying') && seen.phases.includes('taut') && after.hook === 'idle' && Math.abs(dist - 24) < 1 && off < 1.2 && outside && after.got === before && !after.toasts.some((t) => /lejos|alcance/i.test(t)) && !after.lane.some((t) => /lejos|alcance/i.test(t)),
      JSON.stringify({ phases: seen.phases, dist: +dist.toFixed(2), off: +off.toFixed(2), outside, toasts: after.toasts, lane: after.lane }),
    );
    check('fuera de alcance: aro tenue del alcance y ninguna frase durante el tiro', seen.reach && seen.prompts === 0, JSON.stringify({ reach: seen.reach, prompts: seen.prompts }));
    await ev((id) => { __game.state.debris = __game.state.debris.filter((d) => d.id !== id); }, far.id);
  } else check('fuera de alcance: resto lejano preparado', false);

  // 4. El siguiente paso sale en segundos (no 20): «Fabrica una caña», en grande.
  const tDone = await ev(() => __game.state.time);
  const fab = await stepUntil(page, `!!document.querySelector('.tut-card[data-step="fabricar"]')`, 900, 1 / 30);
  const gap = (await ev(() => __game.state.time)) - tDone;
  check('«Fabrica una caña» llega enseguida', fab.ok && gap <= 8, `${gap.toFixed(1)} min de juego`);
  await h.step(15);
  check('cartel grande «Fabrica una caña»', await ev(() => !!document.querySelector('.tut-card.hero[data-step="fabricar"]')));
  await noteRibbon();
  await heroAt(1400);
  await sh('05-cartel-cana.png');
  await heroRelease();
  await h.step(200);
  await sh('05b-tarjeta-esquina.png');

  // 5. Banco: fabricar la caña.
  let u = await useProp(page, h, '6:0', { label: 'banco' });
  check('abrir el banco', u?.panel);
  await sh('06-banco.png');
  await encargar(page, h, 'cana', 'Caña de pescar', 'fabricar');
  // Ronda 8: la caña solo sale a martillazos (unos con el ratón, el resto con cmd.martillar).
  const ham = await martillar(page, h, 2);
  await stepUntil(page, `!g.state.ship.modules.find(m=>m.id===6).queue.some((j) => j.by !== 'npc')`, 300, 0.1);
  const tray = await invOf(page, { kind: 'module', id: 6, slot: 'inventory' });
  if (tray && tray.length) await slotClick(page, h, 'module:6:inventory', Number(tray[0].split(':')[0]));
  check('caña fabricada', await ev(() => __game.state.player.inventory.slots.some((s) => s && s.id === 'cana')), `golpes con el ratón ${ham.reales} (buenos ${ham.buenos}) + ${ham.auto?.golpes ?? 0} con cmd.martillar`);
  await closePanel(page, h);

  // 6. Pescar: el paso nuevo llega y se cumple en la borda.
  const pes = await stepUntil(page, `!!document.querySelector('.tut-card[data-step="pescar"]')`, 900, 1 / 30);
  check('«Pesca en la borda» llega enseguida', pes.ok);
  await h.step(15);
  await noteRibbon();
  await sh('07-cartel-pescar.png');
  const rodSlot = await ev(() => __game.state.player.inventory.slots.findIndex((s) => s && s.id === 'cana'));
  if (rodSlot >= 0 && rodSlot < 8) await press(page, h, `Digit${rodSlot + 1}`);
  await goTo(page, h, 6, 3.2, 7.0, { label: 'borda estribor' });
  let fish = 0;
  for (let attempt = 0; attempt < 6 && fish < 1; attempt++) {
    await aim(page, h, 6 + attempt * 0.3, 0, 14);
    // Como con el gancho: el primer intento con el ratón; luego, el clic con cmd.pulsar.
    if (attempt === 0) await click(page, h);
    else await ev(() => __game.cmd.pulsar('Mouse0', 2));
    console.log(`caña intento ${attempt}: ${JSON.stringify(await ev(() => ({ tools: __game.cmd.jugador().tools, dry: __game.cmd.tirones().dry, rail: __game.ctx.interaction.rail?.ok ?? null })))}`);
    await stepUntil(page, `g.cmd.jugador().tools.fishing === 'bite' || g.cmd.jugador().tools.fishing === 'idle'`, 3000, 1 / 30);
    if ((await ev(() => __game.cmd.jugador().tools.fishing)) !== 'bite') continue;
    if (attempt === 0) await sh('08-pica.png');
    await click(page, h);
    await ev(() => __game.cmd.pescaAuto(true));
    await stepUntil(page, `g.cmd.jugador().tools.fishing === 'idle'`, 600);
    await ev(() => __game.cmd.pescaAuto(false));
    fish = await ev(() => __game.state.player.stats.fishCaught);
  }
  check('pescar con la caña', fish >= 1, `${fish} capturas`);
  await h.step(30);
  await sh('09-tras-pescar.png');
  check('la cinta «N/8» nunca cuenta hacia atrás', ribbons.every((n, i) => i === 0 || n >= ribbons[i - 1]), ribbons.join(' → '));
  finish();
};
