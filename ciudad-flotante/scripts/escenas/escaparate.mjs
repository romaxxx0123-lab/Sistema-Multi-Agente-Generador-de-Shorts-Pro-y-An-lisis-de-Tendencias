/**
 * ESCAPARATE: las mismas vistas de siempre para comparar el aspecto del mundo antes y después.
 *
 *   node scripts/shot.mjs --query "autostart&seed=1&quality=alta" --size 1280x720 --script scripts/escenas/escaparate.mjs
 *
 * Variables: OUT=carpeta (test-output/escaparate/), VISTAS=cara,mano,banco,… (solo esas; por defecto
 * todas: juego, cara, mano, banco, fogon, mesa, cama, timon, deposito, generador, restos, barco, noche).
 * Con dos procesos a la vez (la mitad de las vistas cada uno) tarda la mitad.
 * No comprueba nada: solo saca capturas con cámara libre (`cmd.vista`) y sin interfaz.
 */
import { mkdirSync } from 'node:fs';

const OUT = (process.env.OUT ?? 'test-output/escaparate/').replace(/\/?$/, '/');
const ONLY = (process.env.VISTAS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export default async (page, h) => {
  mkdirSync(OUT, { recursive: true });
  const ev = (js, arg) => page.evaluate(js, arg);
  page.on('dialog', (d) => d.dismiss());
  await ev(() => {
    const g = window.__game;
    g.ctx.input.lockUnavailable = true;
    g.cmd.step(20);
    if (g.ctx.ui.panelOpen) g.ctx.ui.closePanel();
    g.cmd.setHour(10);
    g.ctx.player.perspective = 'third';
    // Mientras se hace una captura el mundo no avanza.
    const s = g.ctx.sim;
    if (!s.__tick) s.__tick = s.tick;
    window.__hielo = (on) => { s.tick = on ? () => {} : s.__tick; };
    // Solo se dibuja al hacer la foto: los pasos intermedios no pintan (mucho más rápido).
    const R = g.ctx.renderer;
    const pinta = R.render.bind(R);
    R.render = (cam) => { if (window.__foto) pinta(cam); };
    window.__foto = false;
    const st = document.createElement('style');
    st.textContent = '#app > :not(canvas) { opacity: 0 !important; }';
    document.head.appendChild(st);
  });
  const quiere = (n) => !ONLY.length || ONLY.includes(n);
  const foto = async (n) => {
    const t0 = Date.now();
    await ev(() => { window.__foto = true; __game.cmd.step(2); });
    await page.screenshot({ path: `${OUT}${n}.png`, timeout: 120000 });
    await ev(() => { window.__foto = false; });
    console.log(`captura: ${OUT}${n}.png ${Date.now() - t0}ms`);
  };
  const vista = (px, py, pz, tx, ty, tz, fov = 45) => ev((a) => __game.cmd.vista(...a), [px, py, pz, tx, ty, tz, fov]);
  /** Cámara delante de un mueble (por tipo): a `d` metros, `up` de alto, girada `giro` grados. */
  const mueble = (kind, d, up, ty, giro = 25, fov = 45) => ev(([kind, d, up, ty, giro, fov]) => {
    const p = __game.sim.layout.props.find((q) => q.kind === kind);
    if (!p) return null;
    const stand = __game.sim.nav.standPoint(p) ?? { x: p.x + 1, y: p.y, z: p.z };
    let dx = stand.x - p.x, dz = stand.z - p.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const a = (giro * Math.PI) / 180;
    const rx = dx * Math.cos(a) - dz * Math.sin(a), rz = dx * Math.sin(a) + dz * Math.cos(a);
    __game.cmd.vista(p.x + rx * d, p.y + up, p.z + rz * d, p.x, p.y + ty, p.z, fov);
    return [p.x, p.y, p.z];
  }, [kind, d, up, ty, giro, fov]);

  // 1) La vista normal de juego (tercera persona, cubierta).
  if (quiere('juego')) { await ev(() => { __game.cmd.teleport(4, 3.2, 3); __game.cmd.look(-0.9, -0.12); __game.cmd.step(40); }); await foto('juego'); }

  // 2) Caras de los gatitos, a la distancia de la charla.
  const npcs = await ev(() => __game.state.npcs.map((n) => ({ id: n.id, name: n.name })));
  for (const [i, n] of npcs.slice(0, 3).entries()) {
    const key = `cara-${i + 1}`;
    if (!quiere(key) && !quiere('cara')) continue;
    await ev((id) => {
      const g = __game;
      window.__hielo(true);
      const s = g.state.npcs.find((q) => q.id === id);
      const y = s.yaw ?? 0;
      const fx = -Math.sin(y), fz = -Math.cos(y);
      const a = 0.35;
      const rx = fx * Math.cos(a) - fz * Math.sin(a), rz = fx * Math.sin(a) + fz * Math.cos(a);
      g.cmd.vista(s.pos.x + rx * 1.35, s.pos.y + 1.0, s.pos.z + rz * 1.35, s.pos.x, s.pos.y + 0.78, s.pos.z, 45);
    }, n.id);
    await foto(key);
    await ev(() => window.__hielo(false));
  }

  // 3) Tu gatito con cada herramienta, de frente y en tres cuartos.
  for (const id of ['gancho', 'martillo', 'llave_inglesa', 'cana', 'cubo', 'pescado_asado', 'agua_potable']) {
    const key = `mano-${id}`;
    if (!quiere(key) && !quiere('mano')) continue;
    await ev((id) => {
      const g = __game;
      g.cmd.teleport(6, 3.2, 0);
      g.cmd.look(-Math.PI / 2, -0.05);
      g.cmd.give(id, 1);
      g.cmd.herramienta(id);
      g.cmd.step(30);
      const p = g.state.player;
      const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
      const a = -0.6;
      const rx = fx * Math.cos(a) - fz * Math.sin(a), rz = fx * Math.sin(a) + fz * Math.cos(a);
      g.cmd.vista(p.pos.x + rx * 1.9, p.pos.y + 1.15, p.pos.z + rz * 1.9, p.pos.x, p.pos.y + 0.68, p.pos.z, 45);
    }, id);
    await foto(key);
  }

  // 4) Muebles y máquinas de cerca.
  await ev(() => __game.cmd.teleport(6, 3.2, 0));
  if (quiere('banco')) { await mueble('banco', 2.3, 1.75, 0.95); await foto('banco'); }
  if (quiere('fogon')) { await mueble('fogon', 2.1, 1.7, 0.85); await foto('fogon'); }
  if (quiere('mesa')) { await mueble('mesa', 2.4, 1.7, 0.6, 35); await foto('mesa'); }
  if (quiere('cama')) { await mueble('cama', 2.4, 1.7, 0.5, 30); await foto('cama'); }
  if (quiere('timon')) { await mueble('timon', 2.4, 1.8, 0.9, 30); await foto('timon'); }
  if (quiere('deposito')) { await mueble('deposito', 3.4, 1.9, 1.3, 30, 55); await foto('deposito'); }
  if (quiere('generador')) { await mueble('generador', 2.8, 1.8, 0.7, 30, 50); await foto('generador'); }

  // 5) Restos flotando.
  if (quiere('restos')) {
    await ev(() => {
      const g = __game;
      g.cmd.teleport(8, 3.2, 6);
      g.cmd.look(Math.PI, -0.2);
      let i = 0;
      for (const k of ['barril', 'caja', 'cofre', 'tablones', 'bidon', 'red']) g.cmd.resto(k, 9 + (i % 2) * 2.4, (i++ - 2.5) * 2.1);
      g.cmd.step(30);
      const c = g.state.debris.slice(-6);
      const x = c.reduce((s, d) => s + d.pos.x, 0) / c.length, z = c.reduce((s, d) => s + d.pos.z, 0) / c.length;
      g.cmd.vista(x, 3.2, z - 7.5, x, 0.2, z, 50);
    });
    await foto('restos');
  }

  // 6) El barco desde fuera y la cubierta de noche.
  if (quiere('barco')) { await vista(34, 15, 34, 0, 3, 0, 40); await foto('barco'); }
  if (quiere('noche')) { await ev(() => { __game.cmd.setHour(22); __game.cmd.step(10); }); await vista(13, 6.2, 9, 0, 3.6, 0, 50); await foto('noche'); }
};
