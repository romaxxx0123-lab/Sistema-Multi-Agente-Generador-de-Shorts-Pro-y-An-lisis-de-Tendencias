/**
 * ESCENA: construir donde no se puede o sin materiales. El fantasma rojo tiembla, sobre él sale la
 * burbuja con lo que falta (o el icono de la razón) y el rótulo enseña un icono en vez de la frase.
 *
 *   node scripts/shot.mjs --query "autostart&seed=1" --script scripts/escenas/burbujas-obra.mjs
 */
import { install, setOut, shot } from './lib.mjs';

const SHOTS = process.env.SHOTS !== '0';

export default async (page, h) => {
  setOut(process.env.OUT ?? 'test-output/burbujas/');
  const ev = (js, arg) => page.evaluate(js, arg);
  let ok = 0;
  let total = 0;
  const check = (name, cond, info = '') => {
    total++;
    if (cond) ok++;
    console.log(`${cond ? '✓' : '✗'} ${name}${info ? ' · ' + info : ''}`);
  };
  page.on('dialog', (d) => d.dismiss());
  await ev(() => { __game.ctx.input.lockUnavailable = true; });
  await install(page);
  await h.step(20);
  await ev(() => { if (__game.ctx.ui.panelOpen) __game.ctx.ui.closePanel(); __game.cmd.setHour(10); });
  // Sin materiales: la mochila y los almacenes vacíos de lo que pide la obra.
  await ev(() => {
    const inv = __game.state.player.inventory;
    for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i] && ['madera', 'chatarra', 'placa_metal', 'tornillos', 'cuerda', 'tela'].includes(inv.slots[i].id)) inv.slots[i] = null;
    for (const m of __game.state.ship.modules) if (m.inventory) for (let i = 0; i < m.inventory.slots.length; i++) if (m.inventory.slots[i] && ['madera', 'chatarra', 'placa_metal', 'tornillos', 'cuerda', 'tela'].includes(m.inventory.slots[i].id)) m.inventory.slots[i] = null;
  });
  await page.keyboard.press('KeyB');
  await h.step(40);
  const info = await ev(() => __game.cmd.buildInfo());
  const types = (info?.paleta ?? info?.palette ?? []).map((p) => p.id ?? p).filter(Boolean);
  const pick = types.find((t) => /cocina|almacen|huerto|camarote|taller/.test(t)) ?? types[0] ?? 'almacen';
  await ev((t) => __game.cmd.buildSelect(t), pick);
  await h.step(10);
  // Busca una celda de la cubierta donde el fantasma quede en pantalla y haga clic.
  let placed = false;
  for (const [x, z] of [[2, 0], [3, 1], [1, -1], [4, 0], [0, 0], [5, 1]]) {
    const at = await ev(([x, z]) => __game.cmd.buildCellToScreen(__game.cmd.buildInfo()?.nivel ?? 1, x, z), [x, z]);
    if (!at || !Number.isFinite(at.x)) continue;
    await page.mouse.move(at.x, at.y);
    await h.step(6);
    await page.mouse.click(at.x, at.y);
    await h.step(14);
    const s = await ev(() => ({ live: __game.ctx.interaction.thoughts.current?.key ?? null, anchor: __game.ctx.interaction.thoughts.current?.anchor ?? null, bubble: !!document.querySelector('.cf-thought'), tip: document.querySelector('.bm-tip')?.innerHTML ?? '', toasts: [...document.querySelectorAll('.hud-toasts .toast')].map((t) => t.textContent.trim()) }));
    if (s.live) {
      placed = true;
      check('obra: burbuja sobre el fantasma', s.bubble && !!s.anchor, JSON.stringify({ live: s.live, pick }));
      check('obra: el rótulo lleva icono en vez de frase', /th-mini/.test(s.tip), s.tip.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 80));
      check('obra: ningún texto de fallo en el carril', !s.toasts.some((t) => /Faltan|soporte|casco|ocupado/i.test(t)), JSON.stringify(s.toasts));
      if (SHOTS) await shot(page, h, 'i-obra-fantasma.png');
      break;
    }
  }
  if (!placed) check('obra: un clic fallido', false, pick);
  console.log(`\n${ok}/${total} comprobaciones`);
  if (ok !== total) process.exitCode = 1;
};
