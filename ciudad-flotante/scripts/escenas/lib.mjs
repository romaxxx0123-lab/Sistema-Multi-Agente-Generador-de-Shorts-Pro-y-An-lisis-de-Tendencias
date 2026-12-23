/**
 * Ayudas para escenas de juego automatizado con Playwright (scripts/shot.mjs --script).
 * Juegan con teclado y ratón reales; leen el estado con window.__game.
 */
import { mkdirSync } from 'node:fs';
export let OUT = 'test-output/escenas/';
/** Carpeta de capturas de la escena actual. */
export function setOut(dir) {
  OUT = dir.endsWith('/') ? dir : dir + '/';
}
const T0 = Date.now();
const el = () => ((Date.now() - T0) / 1000).toFixed(0) + 's';

// Funciones auxiliares instaladas en la página (no tocan el juego: solo leen estado y usan cmd.mouse/cmd.step).
export async function install(page) {
  await page.evaluate(() => {
    const g = () => window.__game;
    const sens = () => g().ctx.settings.sensitivity / 1000;
    const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
    const R = g().ctx.renderer;
    if (!R.__qaOrig) { R.__qaOrig = R.render.bind(R); R.render = (cam) => { if (window.__qaRender) R.__qaOrig(cam); }; }
    window.__qaRender = false;
    window.__qa = {
      // Gira con deltas de ratón hacia un punto (mismo camino que el ratón real).
      // En tercera persona se apunta con la MIRA (rayo de la cámara), como una jugadora: el gancho
      // y la caña salen de ahí. La cámara se mueve al girar y, asomada a la borda, lleva un sesgo de
      // cabeceo: se descuenta y se corrige un par de veces. En primera persona, igual que siempre.
      aim(x, y, z) {
        const pl = g().ctx.player;
        const third = pl.perspective === 'third' && !pl.firstPersonView;
        for (let i = 0; i < (third ? 3 : 1); i++) {
          const p = g().state.player, e = third ? pl.camera.position : pl.eye();
          const dx = x - e.x, dy = y - e.y, dz = z - e.z;
          const yawT = Math.atan2(-dx, -dz), pitchT = Math.atan2(dy, Math.hypot(dx, dz));
          const bias = third && Number.isFinite(pl.camera.rotation.x) ? pl.camera.rotation.x - p.pitch : 0;
          g().cmd.mouse(-wrap(yawT - p.yaw) / sens(), -(pitchT - (Math.abs(bias) < 0.5 ? bias : 0) - p.pitch) / sens());
          g().cmd.step(1);
        }
      },
      aimYaw(x, z, pitch = -0.1) {
        const p = g().state.player;
        const yawT = Math.atan2(-(x - p.pos.x), -(z - p.pos.z));
        g().cmd.mouse(-wrap(yawT - p.yaw) / sens(), -(pitch - p.pitch) / sens());
      },
      // Sigue una ruta (con W pulsada desde fuera). Devuelve info.
      follow(tx, ty, tz, tol = 0.6, maxFrames = 2400) {
        const sim = g().sim, p = g().state.player;
        const path = sim.nav.findPath({ ...p.pos }, { x: tx, y: ty, z: tz }) ?? [{ x: tx, y: ty, z: tz }];
        const pts = path.concat([{ x: tx, y: ty, z: tz }]);
        let i = 0, frames = 0, stuck = 0, last = { ...p.pos };
        while (frames < maxFrames) {
          while (i < pts.length - 1 && Math.hypot(pts[i].x - p.pos.x, pts[i].z - p.pos.z) < 0.7) i++;
          const w = pts[i];
          const d = Math.hypot(w.x - p.pos.x, w.z - p.pos.z);
          if (i === pts.length - 1 && d < tol) break;
          this.aimYaw(w.x, w.z);
          g().cmd.step(1);
          frames++;
          if (frames % 30 === 0) {
            if (Math.hypot(p.pos.x - last.x, p.pos.z - last.z) < 0.05) { stuck++; if (stuck > 3) break; } else stuck = 0;
            last = { ...p.pos };
          }
          if (g().ctx.ui.panelOpen || p.sleeping) break;
        }
        const dEnd = Math.hypot(tx - p.pos.x, tz - p.pos.z);
        return { ok: dEnd < tol + 0.4 && Math.abs(ty - p.pos.y) < 1.2, frames, pos: [p.pos.x, p.pos.y, p.pos.z].map((v) => +v.toFixed(2)), wp: pts.length, stuck };
      },
      stepUntil(fnSrc, maxFrames = 600, dt = 1 / 60) {
        const fn = new Function('g', 'return (' + fnSrc + ')');
        let f = 0;
        while (f < maxFrames) { if (fn(g())) return { ok: true, f }; g().cmd.step(1, dt); f++; }
        return { ok: !!fn(g()), f };
      },
      propStand(key) {
        const pr = g().sim.layout.props.find((q) => q.key === key);
        if (!pr) return null;
        const sp = g().sim.nav.standPoint(pr);
        return { stand: sp, prop: { x: pr.x, y: pr.y, z: pr.z } };
      },
    };
  });
}

export async function dump(page, extra = '') {
  return page.evaluate((extra) => {
    const g = window.__game, st = g.state, p = st.player;
    const j = g.cmd.jugador();
    // La tarjeta del tutorial es `.tut-card` (ronda 5); `.hud-tut` solo queda como hueco oculto.
    const tut = document.querySelector('.tut-card:not(.under)');
    const pr = document.querySelector('.hud-prompt:not(.hidden)');
    const toasts = [...document.querySelectorAll('.hud-toasts .toast')].map((t) => t.textContent);
    const hot = p.inventory.slots.slice(0, 8).map((s) => (s ? `${s.id}x${s.qty}` : '-'));
    const mm = Math.floor(st.time % 1440);
    return {
      mode: g.ctx.mode, panel: g.ctx.ui.panelOpen, time: `${Math.floor(st.time / 1440) + 1}d ${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(Math.floor(mm % 60)).padStart(2, '0')}`,
      pos: [p.pos.x.toFixed(2), p.pos.y.toFixed(2), p.pos.z.toFixed(2)].join(','), yaw: +p.yaw.toFixed(2), pitch: +p.pitch.toFixed(2),
      needs: Object.fromEntries(Object.entries(p.needs).map(([k, v]) => [k, Math.round(v)])), sick: p.sick, sleeping: !!p.sleeping,
      hotbar: p.hotbar, hot, inv: p.inventory.slots.slice(8).filter(Boolean).map((s) => `${s.id}x${s.qty}`),
      tut: tut ? tut.textContent : null, rtoasts: j.toasts.slice(-3), tutDone: st.tutorial.done.join(','), prompt: pr ? pr.textContent : null, toasts, focus: j.focus, tools: j.tools, hand: j.hand + (j.handVisible ? '' : '(oculta)'),
      debris: st.debris.length, events: st.events.active.map((e) => e.type), extra: extra ? eval(extra) : undefined,
    };
  }, extra);
}
export async function log(page, label, extra) {
  const d = await dump(page, extra);
  console.log(`== [${el()}] ${label}: ` + JSON.stringify(d));
  return d;
}
export async function goTo(page, h, x, y, z, { run = false, tol = 0.6, label = '' } = {}) {
  if (run) await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  const r = await page.evaluate(([x, y, z, tol]) => window.__qa.follow(x, y, z, tol), [x, y, z, tol]);
  await page.keyboard.up('KeyW');
  if (run) await page.keyboard.up('ShiftLeft');
  await h.step(6);
  console.log(`[${el()}] goTo ${label} (${x},${y},${z}) -> ${r.ok ? 'OK' : 'FALLO'} ${JSON.stringify(r)}`);
  return r.ok;
}
export async function aim(page, h, x, y, z) {
  await page.evaluate(([x, y, z]) => window.__qa.aim(x, y, z), [x, y, z]);
}
export async function stepUntil(page, cond, maxFrames = 600, dt = 1 / 60) {
  return page.evaluate(([c, m, d]) => window.__qa.stepUntil(c, m, d), [cond, maxFrames, dt]);
}
export async function press(page, h, key, frames = 2) {
  await page.keyboard.down(key);
  await h.step(frames);
  await page.keyboard.up(key);
  await h.step(1);
}
export async function hold(page, h, key, frames) {
  await page.keyboard.down(key);
  await h.step(frames);
  await page.keyboard.up(key);
  await h.step(2);
}
export async function click(page, h, button = 'left', frames = 2) {
  await page.mouse.down({ button });
  await h.step(frames);
  await page.mouse.up({ button });
  await h.step(1);
}
export async function shot(page, h, name) {
  for (let i = 0; i < 2; i++) {
    try {
      const t0 = Date.now();
      await page.evaluate(() => { window.__qaRender = true; });
      await h.step(2);
      if (await page.evaluate(() => __game.ctx.ui.panelOpen)) await page.waitForTimeout(600);
      mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: OUT + name, timeout: 90000 });
      await page.evaluate(() => { window.__qaRender = false; });
      console.log(`[${el()}] captura: ${name} ${Date.now() - t0}ms`);
      return true;
    } catch (e) {
      console.log('captura FALLIDA', name, String(e).split('\n')[0]);
    }
  }
  return false;
}
/** Clic real en un elemento del DOM (botón de panel) buscando por texto. */
export async function clickText(page, h, selector, text, opts = {}) {
  const loc = page.locator(selector, { hasText: text }).first();
  const n = await loc.count();
  if (!n) { console.log(`clickText: no encuentro ${selector} "${text}"`); return false; }
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const box = await loc.boundingBox();
  if (!box) { console.log(`clickText: sin caja ${selector} "${text}"`); return false; }
  if (opts.shift) await page.keyboard.down('ShiftLeft');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: opts.button ?? 'left' });
  if (opts.shift) await page.keyboard.up('ShiftLeft');
  await h.step(2);
  return true;
}
export async function panelText(page) {
  return page.evaluate(() => { const p = document.querySelector('.ui-panels .pn-wrap'); return p ? p.innerText.slice(0, 1500) : null; });
}

/** Camina hasta un mueble, lo mira y pulsa E. Devuelve el estado tras pulsar. */
export async function useProp(page, h, key, { aimY = 0.9, label = key, press: doPress = true } = {}) {
  const info = await page.evaluate((k) => window.__qa.propStand(k), key);
  if (!info) { console.log('useProp: no existe', key); return null; }
  const s = info.stand ?? info.prop;
  await goTo(page, h, s.x, s.y, s.z, { label, tol: 0.35 });
  await aim(page, h, info.prop.x, info.prop.y + aimY, info.prop.z);
  await h.step(2);
  const f = await page.evaluate(() => ({ focus: __game.cmd.jugador().focus, prompt: __game.cmd.jugador().prompt }));
  console.log(`useProp ${label}: focus=${f.focus} prompt=${JSON.stringify(f.prompt)}`);
  if (!doPress) return f;
  await page.keyboard.press('KeyE');
  await h.step(3);
  const st = await page.evaluate(() => ({ panel: __game.ctx.ui.panelOpen, sleeping: !!__game.state.player.sleeping, toasts: __game.cmd.jugador().toasts.slice(-3) }));
  console.log(`useProp ${label} tras E: ${JSON.stringify(st)}`);
  return { ...f, ...st };
}
export async function closePanel(page, h) {
  await page.keyboard.press('Escape');
  await h.step(3);
  const open = await page.evaluate(() => __game.ctx.ui.panelOpen);
  if (open) console.log('closePanel: sigue abierto');
}
export async function slotClick(page, h, inv, slot, opts = {}) {
  const loc = page.locator(`.ui-panels [data-inv="${inv}"][data-slot="${slot}"]`).first();
  if (!(await loc.count())) { console.log('slotClick: no hay', inv, slot); return false; }
  const box = await loc.boundingBox();
  if (opts.shift) await page.keyboard.down('ShiftLeft');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: opts.button ?? 'left' });
  if (opts.shift) await page.keyboard.up('ShiftLeft');
  await h.step(2);
  return true;
}
export async function invOf(page, ref) {
  return page.evaluate((ref) => { const inv = __game.sim.inventoryOf(ref); return inv ? inv.slots.map((s, i) => s ? `${i}:${s.id}x${s.qty}` : null).filter(Boolean) : null; }, ref);
}

/* ---------- Ronda 8: el banco solo fabrica a martillazos y el plato pide su vuelta ---------- */

/** Primer elemento que exista de `tries` ([selector, texto?]): los del contrato del panel primero, luego los textos de antes. */
async function firstLoc(page, tries) {
  for (const [sel, text] of tries) {
    const loc = text ? page.locator(sel, { hasText: text }).first() : page.locator(sel).first();
    if (await loc.count()) return loc;
  }
  return null;
}
/** Clic real en el primero que exista de `tries`. Con `quiet`, sin aviso si no hay ninguno. */
export async function clickFirst(page, h, tries, label = '', { quiet = false } = {}) {
  const loc = await firstLoc(page, tries);
  if (!loc) { if (!quiet) console.log(`clickFirst: no encuentro ${label || JSON.stringify(tries)}`); return false; }
  await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
  // El panel se redibuja: si el nodo ya no está, sin esperar 30 s (quien llama tiene su plan B).
  const box = await loc.boundingBox({ timeout: 3000 }).catch(() => null);
  if (!box) { if (!quiet) console.log(`clickFirst: sin caja ${label}`); return false; }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await h.step(2);
  return true;
}
/**
 * Elige una receta en la estación abierta y pulsa su botón (`act`: 'fabricar' en el banco,
 * 'cocinar' en la cocina). Selectores `[data-recipe]` y `[data-act]`; si no están, los de antes.
 */
export async function encargar(page, h, recipeId, name, act) {
  const okR = await clickFirst(page, h, [[`.ui-panels [data-recipe="${recipeId}"]`], ['.ui-panels .rc-row', name]], `receta ${recipeId}`);
  const okA = await clickFirst(page, h, [[`.ui-panels [data-act="${act}"]`], ['.ui-panels button', act === 'fabricar' ? 'Fabricar ×1' : 'Cocinar ×1']], `botón ${act}`);
  return okR && okA;
}
/** Echa leña al fogón de la cocina abierta si el panel lo ofrece (`[data-act="lena"]` o «Echar madera»). */
export async function echarLena(page, h) {
  return clickFirst(page, h, [['.ui-panels [data-act="lena"]'], ['.ui-panels button', 'Echar madera']], 'leña', { quiet: true });
}
/** Golpes buenos que lleva tu pieza del banco (-1 si no hay ninguna). */
async function benchHits(page) {
  return page.evaluate(() => {
    const g = window.__game;
    const b = g.state.ship.modules.find((m) => m.type === 'banco_trabajo' && g.sim.stationSkill(m.id)?.kind === 'martillo');
    const sk = b ? g.sim.stationSkill(b.id) : null;
    return sk ? sk.hits : -1;
  });
}
/**
 * Martilla de verdad la pieza del banco abierto: `reales` golpes con el ratón sobre el botón del
 * minijuego (buenos o flojos según dónde vaya la marca: eso lo decide el panel) y luego los que
 * falten con `cmd.martillar` (golpes buenos, con su espera). Devuelve { reales, buenos, auto }.
 */
export async function martillar(page, h, reales = 3) {
  let n = 0;
  let buenos = 0;
  for (let i = 0; i < reales; i++) {
    const before = await benchHits(page);
    if (before < 0) break;
    await page.waitForTimeout(520); // la espera de la interfaz entre golpes (STRIKE_GAP_MS)
    await h.step(30); // y la del juego (HAMMER_COOLDOWN_MIN)
    if (!(await clickFirst(page, h, [['.ui-panels [data-act="martillar"]'], ['.ui-panels .st-skill.hammer'], ['.ui-panels button', 'Martillar']], 'martillo'))) break;
    n++;
    const after = await benchHits(page);
    if (after > before || after < 0) buenos++;
  }
  const auto = await page.evaluate(() => window.__game.cmd.martillar(99));
  await h.step(3);
  return { reales: n, buenos, auto };
}
/**
 * Da la vuelta al plato de la cocina abierta: deja correr el juego hasta que se abre la vuelta y
 * pulsa su botón (`[data-act="voltear"]` o el de antes); si el clic no la dio, `cmd.voltear`.
 * Con `tarde`, espera a que el plato aguarde en el fuego al final de la ventana (sale en su tiempo
 * de siempre, sin adelanto).
 */
export async function voltear(page, h, { tarde = false } = {}) {
  const state = () => page.evaluate(() => {
    const g = window.__game;
    const c = g.state.ship.modules.find((m) => m.type === 'cocina' && g.sim.stationSkill(m.id)?.kind === 'vuelta');
    const sk = c ? g.sim.stationSkill(c.id) : null;
    return sk ? sk.state : null;
  });
  const wanted = tarde ? `sk.state !== 'pronto' && sk.state !== 'abierta'` : `sk.state !== 'pronto'`;
  await stepUntil(page, `(() => { const c = g.state.ship.modules.find((m) => m.type === 'cocina' && g.sim.stationSkill(m.id)?.kind === 'vuelta'); const sk = c ? g.sim.stationSkill(c.id) : null; return !sk || (${wanted}); })()`, 1500, 0.1);
  await h.step(3);
  const before = await state();
  let real = false;
  if (before === 'abierta' || before === 'pasada') {
    if (await clickFirst(page, h, [['.ui-panels [data-act="voltear"]'], ['.ui-panels .st-skill.flip'], ['.ui-panels button', 'vuelta']], 'vuelta')) {
      const after = await state();
      real = after === 'hecha' || after === null;
    }
  }
  const auto = real ? null : await page.evaluate(() => window.__game.cmd.voltear());
  await h.step(2);
  return { antes: before, real, auto };
}
