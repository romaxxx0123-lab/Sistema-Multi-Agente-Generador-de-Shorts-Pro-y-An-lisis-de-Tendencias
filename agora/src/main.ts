// Arranque, bucle de tiempo y mandos.
import './style.css';
import { Sim } from './sim';
import { Renderer } from './render';
import { UI } from './ui';
import { TICKS_PER_YEAR } from './core';
import * as ev from './events';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const seed = Number(new URLSearchParams(location.search).get('seed') ?? 0) || Math.floor(Math.random() * 1e6);
const sim = new Sim(seed);
// ?warp=N simula N años completos (mismo detalle, sin dibujar) antes de mostrar: útil para ver un pueblo ya crecido
const warp = Number(new URLSearchParams(location.search).get('warp') ?? 0);
for (let i = 0; i < warp * TICKS_PER_YEAR; i++) sim.step();
const rend = new Renderer(canvas, sim);
const ui = new UI(sim);

// pasos de 15 min por segundo en cada velocidad: en la I se ve caminar a la gente; en la V pasan los años
const TPS = [0, 0.15, 1, 6, 40, 240];
let speed = 1, paused = false;
ui.onSpeed = n => { if (n === 0) { paused = true; } else { paused = false; speed = n; } };
ui.onFollow = () => { ui.followOn = !ui.followOn; rend.follow = ui.followOn ? ui.selected : 0; };

// ------------------------------------------------------------------- entrada
let drag = 0, lx = 0, ly = 0, downX = 0, downY = 0, panning = false;
canvas.addEventListener('pointerdown', e => {
  drag = 1; lx = downX = e.clientX; ly = downY = e.clientY;
  panning = e.button === 2 || e.button === 1 || e.shiftKey;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - lx, dy = e.clientY - ly;
  lx = e.clientX; ly = e.clientY;
  if (panning) {
    const k = rend.dolly * 0.0016;
    const s = Math.sin(rend.yaw), c = Math.cos(rend.yaw);
    rend.target.x -= (dx * c - dy * s) * k; rend.target.z += (dx * s + dy * c) * k;
    rend.target.y = sim.world.heightAt(rend.target.x, rend.target.z);
    ui.followOn = false; rend.follow = 0;
  } else {
    rend.yaw -= dx * 0.005;
    rend.pitch = Math.max(0.18, Math.min(1.45, rend.pitch + dy * 0.004));
  }
});
canvas.addEventListener('pointerup', e => {
  drag = 0;
  if (Math.hypot(e.clientX - downX, e.clientY - downY) < 5 && !panning) {
    const id = rend.pickAgent(e.clientX, e.clientY);
    ui.selected = id;
    if (id && ui.followOn) rend.follow = id;
  }
});
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  rend.dolly = Math.max(10, Math.min(260, rend.dolly * (1 + Math.sign(e.deltaY) * 0.1)));
}, { passive: false });

const keys = new Set<string>();
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  keys.add(k);
  if (k === ' ') { paused = !paused; ui.paused = paused; e.preventDefault(); }
  if (k === 'escape') { ui.selected = 0; rend.follow = 0; ui.followOn = false; }
  if (k === 'f') { ui.followOn = !ui.followOn; rend.follow = ui.followOn ? ui.selected : 0; }
  const lv = Number(k);
  if (lv >= 1 && lv <= 5) { speed = lv; paused = false; ui.speed = speed; ui.paused = false; }
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('resize', () => rend.resize());

// -------------------------------------------------------------------- bucle
let acc = 0, last = performance.now(), frame = 0;

function loop(now: number) {
  const dt = Math.min(0.06, (now - last) / 1000);
  last = now;
  frame++;

  // teclado: desplazar la vista
  const k = rend.dolly * 0.03;
  let mx = 0, mz = 0;
  if (keys.has('w') || keys.has('arrowup')) mz -= 1;
  if (keys.has('s') || keys.has('arrowdown')) mz += 1;
  if (keys.has('a') || keys.has('arrowleft')) mx -= 1;
  if (keys.has('d') || keys.has('arrowright')) mx += 1;
  if (mx || mz) {
    const sn = Math.sin(rend.yaw), cs = Math.cos(rend.yaw);
    rend.target.x += (mx * cs - mz * sn) * k * dt * 12;
    rend.target.z += (mx * sn + mz * cs) * k * dt * 12;
    rend.target.y = sim.world.heightAt(rend.target.x, rend.target.z);
    ui.followOn = false; rend.follow = 0;
  }

  if (!paused) {
    acc += dt * TPS[speed];
    let n = Math.min(Math.floor(acc), 400);
    acc -= Math.floor(acc);
    const budget = performance.now() + 22;          // nunca bloquear el cuadro
    while (n-- > 0) { sim.step(); if (performance.now() > budget) break; }
  }

  rend.fastForward = !paused && TPS[speed] > 40;
  rend.alpha = Math.min(1, acc);
  rend.frame(dt, ui.selected);
  if (frame % 10 === 0) { rend.syncStructures(); rend.maybeSyncResources(true); }
  if (frame % 6 === 0) ui.update(rend);
  requestAnimationFrame(loop);
}

const boot = document.getElementById('boot');
if (boot) { boot.style.opacity = '0'; setTimeout(() => boot.remove(), 700); }
requestAnimationFrame(loop);

// consola: para fisgonear
(window as any).sim = sim;
(window as any).rend = rend;
(window as any).ui = ui;
(window as any).ev = ev;
