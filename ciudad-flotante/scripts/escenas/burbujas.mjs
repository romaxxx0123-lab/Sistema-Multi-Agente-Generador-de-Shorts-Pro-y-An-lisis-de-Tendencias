/**
 * ESCENA: MOSTRAR, NO DECIR. Burbujas de pensamiento y gestos del gatito en lugar de textos de fallo.
 *
 *   node scripts/shot.mjs --query "autostart&seed=1" --script scripts/escenas/burbujas.mjs
 *
 * En tercera persona: la cama con sed (el aviso ya enseña la gota; al pulsar E, burbuja de la gota,
 * el gatito se relame y el medidor late), agotado (jadea con gotitas), mochila llena (burbuja de la
 * mochila tachada, la barra tiembla y la madera rebota y cae) y el banco sin material (burbuja de la
 * madera tachada y su ficha temblando en rojo). En primera persona: el martillo que falta, la mochila
 * llena y la cama con sed, junto a la mira. Comprueba que no sale ningún aviso de texto.
 * Variables: SHOTS=0 (sin capturas), OUT=carpeta.
 */
import { install, useProp, closePanel, setOut, shot } from './lib.mjs';

const SHOTS = process.env.SHOTS !== '0';

export default async (page, h) => {
  setOut(process.env.OUT ?? 'test-output/burbujas/');
  const results = [];
  const check = (name, ok, info = '') => {
    results.push({ name, ok: !!ok, info });
    console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' · ' + info : ''}`);
  };
  const ev = (js, arg) => page.evaluate(js, arg);
  const freeze = (on) => ev((on) => { const s = __game.ctx.sim; if (!s.__tick) s.__tick = s.tick; s.tick = on ? () => {} : s.__tick; }, on);
  const sh = async (n) => {
    if (!SHOTS) return;
    await freeze(true);
    await shot(page, h, n);
    await freeze(false);
  };
  /** Lo que se ve: burbuja, su contenido, avisos de texto del carril, gesto y reacciones. */
  const look = () =>
    ev(() => {
      const b = document.querySelector('.cf-thought');
      const r = b?.getBoundingClientRect();
      return {
        bubble: !!b,
        cls: b?.className ?? null,
        text: b ? b.textContent.trim() : null,
        at: r ? { x: Math.round(r.left), y: Math.round(r.top) } : null,
        toasts: [...document.querySelectorAll('.hud-toasts .toast')].map((t) => t.textContent.trim()),
        gesture: __game.ctx.avatar?.gesturing ?? null,
        bag: !!document.querySelector('.hud-hotbar.th-react-bag'),
        need: [...document.querySelectorAll('.need.th-react')].map((n) => n.className),
        chip: [...document.querySelectorAll('.th-chip-shake, [data-th-shook]')].map((n) => n.getAttribute('data-item')),
        live: __game.ctx.interaction.thoughts.current?.key ?? null,
        prompt: (() => { const p = document.querySelector('.hud-prompt'); return p ? { text: p.innerText.replace(/\s+/g, ' ').trim(), need: !!p.querySelector('.pr-need') } : null; })(),
      };
    });
  /** Espera a que la burbuja de antes se vaya y no cuente como repetida. */
  const settle = async () => {
    await h.step(130);
  };

  page.on('dialog', (d) => d.dismiss());
  await ev(() => { __game.ctx.input.lockUnavailable = true; });
  await install(page);
  await h.step(20);
  await ev(() => { if (__game.ctx.ui.panelOpen) __game.ctx.ui.closePanel(); __game.cmd.setHour(10); });
  await h.step(10);
  check('tercera persona', (await ev(() => __game.ctx.player.perspective)) === 'third');

  // A) La cama con sed: el aviso ya enseña la gota (sin «Bebe antes»); E → burbuja, se relame, el medidor late.
  await ev(() => { __game.state.player.needs.thirst = 30; });
  await useProp(page, h, '2:0', { label: 'cama', press: false, aimY: 0.5 });
  await h.step(6);
  let s = await look();
  check('cama: el aviso enseña la gota, sin «Bebe antes»', s.prompt?.need && !/Bebe antes/.test(s.prompt.text), JSON.stringify(s.prompt));
  await sh('a0-3p-aviso-cama-gota.png');
  await ev(() => { __game.state.player.needs.thirst = 4; });
  await h.step(3);
  await page.keyboard.press('KeyE');
  await h.step(16);
  s = await look();
  check('cama con sed: burbuja de la gota', s.bubble && /thirst/.test(s.live ?? ''), JSON.stringify({ live: s.live, cls: s.cls }));
  check('cama con sed: se relame y la sed late', s.gesture === 'lick' && s.need.some((c) => /n-thirst/.test(c)), JSON.stringify({ g: s.gesture, need: s.need }));
  // «¡Te estás deshidratando!» es un peligro (salud): ese sí sigue en el carril; «Tienes sed», no.
  check('cama con sed: ningún texto de fallo ni de necesidad', !s.toasts.some((t) => /dormir|^Tienes sed/i.test(t)), JSON.stringify(s.toasts));
  check('cama con sed: la burbuja no lleva frase', (s.text ?? '').length === 0, JSON.stringify(s.text));
  await sh('a-3p-cama-sed.png');
  await ev(() => { __game.state.player.needs.thirst = 80; });
  await settle();

  // B) Agotado: jadea con gotitas, burbuja del rayo con el reloj.
  await ev(() => __game.ctx.interaction.toast('Estás agotado: aún no puedes levantarte', 'warn'));
  await h.step(20);
  s = await look();
  check('agotado: jadeo y burbuja del rayo', s.gesture === 'pant' && /energy/.test(s.live ?? ''), JSON.stringify({ g: s.gesture, live: s.live }));
  check('agotado: las gotitas de sudor', await ev(() => __game.ctx.renderer.shipRoot.children.some((c) => c.name === 'sudor' && c.visible)));
  await sh('b-3p-agotado.png');
  await settle();

  // C) Mochila llena: burbuja de la mochila tachada, la barra tiembla y la madera rebota y cae.
  await ev(() => {
    const inv = __game.state.player.inventory;
    for (let i = 0; i < inv.slots.length; i++) if (!inv.slots[i]) inv.slots[i] = { id: 'chatarra', qty: 1 };
    __game.ctx.sim.notify('Inventario lleno: 2× Madera en una caja a tus pies', 'warn');
  });
  await h.step(14);
  s = await look();
  check('mochila llena: burbuja de la mochila tachada', /bag\|no/.test(s.live ?? '') && /th-m-no/.test(s.cls ?? ''), s.live);
  check('mochila llena: la barra tiembla y ningún texto', s.bag && !s.toasts.some((t) => /lleno/i.test(t)), JSON.stringify({ bag: s.bag, toasts: s.toasts }));
  check('mochila llena: la madera rebota', await ev(() => !!document.querySelector('.cf-thought .th-bounce')));
  check('mochila llena: el texto sigue en el Diario', await ev(() => __game.state.log.some((l) => /^Inventario lleno/.test(l.text))));
  await sh('c-3p-mochila-llena.png');
  await ev(() => {
    const inv = __game.state.player.inventory;
    for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i]?.id === 'chatarra' && inv.slots[i].qty === 1) inv.slots[i] = null;
  });
  await settle();

  // D) El banco sin material: burbuja de la madera tachada y su ficha tiembla en rojo. De verdad: sin
  // madera ni cuerda (mochila y almacenes), el botón queda en gris y se pulsa E como una jugadora.
  await ev(() => {
    const ids = ['madera', 'cuerda'];
    const inv = __game.state.player.inventory;
    for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i] && ids.includes(inv.slots[i].id)) inv.slots[i] = null;
    for (const m of __game.state.ship.modules) if (m.inventory) for (let i = 0; i < m.inventory.slots.length; i++) if (m.inventory.slots[i] && ids.includes(m.inventory.slots[i].id)) m.inventory.slots[i] = null;
  });
  await useProp(page, h, '6:0', { label: 'banco' });
  await h.step(40);
  const panel = await ev(() => __game.ctx.ui.panelOpen);
  check('banco: panel abierto', panel);
  const short = await ev(() => [...document.querySelectorAll('.wb-mat.short[data-item]')].map((n) => ({ id: n.getAttribute('data-item'), name: (n.getAttribute('title') ?? '').split(':')[0] })));
  await page.keyboard.press('KeyE');
  await h.step(4);
  await page.waitForTimeout(250);
  s = await look();
  check('banco: burbuja del material tachado', s.bubble && /falta/.test(s.cls ?? ''), JSON.stringify({ live: s.live, short }));
  check('banco: su ficha tiembla en rojo', s.chip.length > 0 && s.chip[0] === short[0]?.id, JSON.stringify({ chip: s.chip, short }));
  check('banco: ningún texto en el carril', !s.toasts.some((t) => /Faltan/i.test(t)), JSON.stringify(s.toasts));
  await sh('d-3p-banco-falta.png');
  await closePanel(page, h);
  await settle();

  // E-G) Primera persona: junto a la mira.
  await page.keyboard.press('KeyV');
  await h.step(30);
  check('primera persona', await ev(() => __game.ctx.player.firstPersonView));
  await ev(() => __game.ctx.interaction.toast('Necesitas un martillo para ayudar en la obra', 'warn'));
  await h.step(14);
  s = await look();
  check('1P martillo: burbuja junto a la mira', s.bubble && /martillo/.test(s.live ?? '') && !!s.at, JSON.stringify({ live: s.live, at: s.at }));
  check('1P: la cámara dice «no» flojito', await ev(() => { const a = __game.ctx.player.shakeAngles(); return Math.abs(a.y) > 1e-4 || Math.abs(a.x) > 1e-4; }));
  await sh('e-1p-falta-martillo.png');
  await settle();
  await ev(() => {
    const inv = __game.state.player.inventory;
    for (let i = 0; i < inv.slots.length; i++) if (!inv.slots[i]) inv.slots[i] = { id: 'chatarra', qty: 1 };
    __game.ctx.sim.notify('Inventario lleno: 1× Pescado crudo en una caja a tus pies', 'warn');
  });
  await h.step(14);
  s = await look();
  check('1P mochila llena: burbuja y barra que tiembla', s.bubble && s.bag, JSON.stringify({ live: s.live, bag: s.bag }));
  await sh('f-1p-mochila-llena.png');
  await ev(() => {
    const inv = __game.state.player.inventory;
    for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i]?.id === 'chatarra' && inv.slots[i].qty === 1) inv.slots[i] = null;
  });
  await settle();
  await ev(() => { __game.state.player.needs.thirst = 4; });
  await useProp(page, h, '2:0', { label: 'cama 1P', aimY: 0.5 });
  await h.step(16);
  s = await look();
  check('1P cama con sed: burbuja de la gota', s.bubble && /thirst/.test(s.live ?? ''), s.live);
  check('1P cama con sed: ningún texto de fallo', !s.toasts.some((t) => /dormir|^Tienes sed/i.test(t)), JSON.stringify(s.toasts));
  await sh('g-1p-cama-sed.png');
  await ev(() => { __game.state.player.needs.thirst = 80; });
  await settle();
  await ev(() => __game.ctx.interaction.toast('Estás agotado: aún no puedes levantarte', 'warn'));
  await h.step(16);
  await sh('h-1p-agotado.png');

  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} comprobaciones`);
  if (bad.length) process.exitCode = 1;
};
