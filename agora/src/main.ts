// Arranque, bucle de tiempo y mandos.
import './style.css';
import { Sim } from './sim';
import { Renderer } from './render';
import { UI } from './ui';
import { TICKS_PER_YEAR, hourOf } from './core';
import * as ev from './events';
import { Guide } from './guide';
import { Sound } from './audio';
import * as pw from './powers';
import { Music, MoodWatch } from './music';
import { Effects } from './fx';
import { Bubbles } from './bubbles';
import { CHAT } from './chatter';
import { Dones } from './dones';
import { Hitos } from './hitos';
import { futuro } from './debug';
import { Avatar } from './avatar';
import { Play } from './play';
import { Legacy } from './legacy';
import { Minimap } from './minimap';
import { relation, TALK_RANGE } from './talk';
import { dist } from './core';
import { layoutOf } from './interior';
import { listSaves, readSave, restore, snapshot, writeSave, deleteSave, metaOf, type SaveView } from './save';

// pasos de 15 min por segundo en cada velocidad: en la I se ve caminar a la gente; en la V pasan los años
const TPS = [0, 0.15, 1, 6, 40, 240, 1500];                 // VI: tan rápido como dé la compu (para ver pasar los siglos)

// ---------------------------------------------------------------- inicio
// ?seed=N&warp=Y arranca directo (isla N, Y años ya vividos); si no, se elige en la pantalla de inicio
const params = new URLSearchParams(location.search);
const boot = document.getElementById('boot') as HTMLElement;
const sound = new Sound();
const music = new Music(sound), moods = new MoodWatch();
// los navegadores no dejan sonar hasta que se toca algo: el primer toque o tecla lo habilita
const unlock = () => sound.unlock();
addEventListener('pointerdown', unlock, { once: false, passive: true });
addEventListener('keydown', unlock);
if (params.has('seed') || params.has('warp')) {
  boot.innerHTML = `<div class="menu"><div class="t">Ágora</div><div class="prog" id="m-prog" hidden><i id="m-bar"></i><span id="m-txt"></span><em id="m-ev"></em></div></div>`;
  start(Number(params.get('seed') ?? 0) || Math.floor(Math.random() * 1e6), Number(params.get('warp') ?? 0));
} else menu();

function menu() {
  const seed = 1 + Math.floor(Math.random() * 99998);
  boot.innerHTML = `<div class="menu">
    <div class="t">Ágora</div>
    <div class="s">Catorce personas desembarcan en una isla sin nombre</div>
    <div class="saves" id="m-saves" hidden></div>
    <label class="f" for="m-seed"><span>Isla nº</span><input id="m-seed" inputmode="numeric" autocomplete="off" value="${seed}"></label>
    <div class="opts">
      <button class="btn big" data-warp="0">Desde el desembarco</button>
      <button class="btn big" data-warp="25">Veinticinco años después</button>
      <button class="btn big" data-warp="50">Medio siglo después</button>
      <button class="btn big" data-warp="100">Un siglo después</button>
    </div>
    <div class="h">Saltar años lleva un rato: cada día de cada vida se vive igual, sólo que sin dibujarlo.</div>
    <div class="prog" id="m-prog" hidden><i id="m-bar"></i><span id="m-txt"></span><em id="m-ev"></em></div>
  </div>`;
  boot.querySelectorAll<HTMLButtonElement>('[data-warp]').forEach(b => b.addEventListener('click', () => {
    const v = Number((document.getElementById('m-seed') as HTMLInputElement).value.replace(/\D/g, '')) || seed;
    boot.querySelectorAll<HTMLButtonElement>('button').forEach(x => (x.disabled = true));
    sound.unlock(); sound.play('click');
    start(v, Number(b.dataset.warp));
  }));
  showSaves();
}

/** Las islas que se dejaron a medias: se retoman donde quedaron (cada vida sigue desde ese mismo cuarto de hora). */
async function showSaves() {
  const box = document.getElementById('m-saves');
  const saves = await listSaves();
  if (!box || !saves.length || !document.getElementById('m-seed')) return;
  const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  box.innerHTML = `<div class="k">Seguir</div>` + saves.slice(0, 4).map(m => `<div class="sv">
      <button class="btn big save" data-slot="${esc(m.slot)}"><b>Isla nº ${m.seed}</b><span>Año ${m.year} · ${esc(m.era)} · ${m.alive} almas${m.who ? ` · eras ${esc(m.who)}` : ''}</span><em>${ago(m.savedAt)}</em></button>
      <button class="btn x" data-del="${esc(m.slot)}" title="Olvidar esta isla" aria-label="Olvidar esta isla">×</button></div>`).join('')
    + `<div class="k">O una isla nueva</div>`;
  box.hidden = false;
  box.querySelectorAll<HTMLButtonElement>('[data-del]').forEach(b => b.addEventListener('click', async () => {
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '¿Olvidar?'; b.classList.add('sure'); return; }
    await deleteSave(b.dataset.del!);
    b.closest('.sv')?.remove();
    if (!box.querySelector('.sv')) box.hidden = true;
  }));
  box.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach(b => b.addEventListener('click', async () => {
    boot.querySelectorAll<HTMLButtonElement>('button').forEach(x => (x.disabled = true));
    sound.unlock(); sound.play('click');
    const txt = document.getElementById('m-txt'), prog = document.getElementById('m-prog');
    if (prog) prog.hidden = false;
    if (txt) txt.textContent = 'Abriendo la isla…';
    await new Promise(r => setTimeout(r, 30));
    try {
      const text = await readSave(b.dataset.slot!);
      if (!text) throw new Error('vacía');
      const { sim, view } = restore(text);
      const meta = saves.find(m => m.slot === b.dataset.slot);
      start(sim.seed, 0, { sim, view, slot: b.dataset.slot!, started: meta?.started ?? Date.now() });
    } catch (e) {
      console.warn('no se pudo abrir la isla', e);
      if (txt) txt.textContent = 'No se pudo abrir esta isla';
      boot.querySelectorAll<HTMLButtonElement>('button').forEach(x => (x.disabled = false));
    }
  }));
}

/** Hace cuánto: como lo diría alguien. */
function ago(t: number) {
  const m = Math.max(0, (Date.now() - t) / 60000);
  if (m < 2) return 'recién';
  if (m < 60) return `hace ${Math.round(m)} minutos`;
  const h = m / 60;
  if (h < 1.5) return 'hace una hora';
  if (h < 24) return `hace ${Math.round(h)} horas`;
  const d = h / 24;
  return d < 1.5 ? 'ayer' : d < 30 ? `hace ${Math.round(d)} días` : 'hace mucho';
}

/** Vive los años pedidos de a pedazos, para que la pantalla muestre el avance. */
async function warpYears(sim: Sim, years: number) {
  const total = Math.round(years * TICKS_PER_YEAR);
  if (!total) return;
  const prog = document.getElementById('m-prog'), bar = document.getElementById('m-bar'), txt = document.getElementById('m-txt'), evl = document.getElementById('m-ev');
  if (prog) prog.hidden = false;
  let done = 0;
  while (done < total) {
    const until = performance.now() + 90;                        // de a tandas largas: la barra igual se mueve
    while (done < total && performance.now() < until) { sim.step(); done++; }
    if (bar) bar.style.width = `${(done / total) * 100}%`;
    if (txt) txt.textContent = `Año ${Math.min(years, Math.floor(done / TICKS_PER_YEAR) + 1)} de ${years} · ${sim.eraName()} · ${sim.living()} almas`;
    // lo último que marcó a la isla (una era, un descubrimiento, el primer cohete): la espera se lee como una crónica
    let big: (typeof sim.chron.entries)[number] | undefined;
    for (let i = sim.chron.entries.length - 1; i >= 0 && !big; i--) { const e = sim.chron.entries[i]; if (e.tone === 'epic' || (e.tone === 'tech' && / descubre /.test(e.text))) big = e; }
    if (evl && big && evl.dataset.t !== String(big.t)) { evl.dataset.t = String(big.t); evl.textContent = `Año ${Math.floor(big.t / TICKS_PER_YEAR) + 1} · ${big.text}`; }
    await new Promise(r => setTimeout(r, 0));
  }
}

async function start(seed: number, warp: number, from?: { sim: Sim; view?: SaveView; slot: string; started: number }) {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const sim = from?.sim ?? new Sim(seed);
  if (!from) {
    await warpYears(sim, warp);
    if (warp > 0) while (hourOf(sim.tick) < 8) sim.step();    // que se vea de día: arranca a la mañana
  }
  const rend = new Renderer(canvas, sim);
  const ui = new UI(sim);
  // recién desembarcados: desde el mar, con la barca y la gente adelante y la isla detrás
  if (!from && warp === 0 && sim.boat) {
    const live = sim.agents.filter(a => a.alive);
    const fx = live.reduce((n, a) => n + a.x, 0) / live.length, fz = live.reduce((n, a) => n + a.z, 0) / live.length;
    const vx = fx - sim.town.x, vz = fz - sim.town.z, d = Math.hypot(vx, vz) || 1;
    const cx = fx - vx * 0.3, cz = fz - vz * 0.3;
    rend.target.set(cx, sim.world.heightAt(cx, cz), cz);
    rend.yaw = Math.atan2(vx / d, vz / d);
    rend.dolly = Math.max(46, Math.min(80, d * 0.6 + 34));
  }
  const fx = new Effects(sim, rend, sound, () => (paused ? 0 : speed), () => ui.selected);
  const dones = new Dones(sim, ui, rend, sound);
  const hitos = new Hitos(sim, h => fx.announce(h.name, 'Hito', 'hito'));
  ui.hitos = hitos;
  // el botón ♪ va y viene: música y sonido → sólo sonido → silencio
  ui.onSound = () => {
    if (sound.on && music.on) music.set(false);
    else if (sound.on) sound.toggle();
    else { sound.toggle(); music.set(true); }
  };
  ui.soundOn = () => sound.on;
  ui.musicOn = () => sound.on && music.on;
  sound.onMajor = () => music.duck();
  document.getElementById('hud')!.addEventListener('click', e => { if ((e.target as HTMLElement).closest('.btn')) sound.play('click'); });
  const guide = new Guide(sim, ui, rend, () => dones.used);
  ui.onHelp = () => { if (!guide.on) guide.start(); };
  // vivir la vida de alguien: lo manejás vos, en su casa, con su gente
  const avatar = new Avatar(sim, rend);
  const bubbles = new Bubbles(sim, rend, sound, () => (paused ? 0 : speed), () => avatar.id);   // lo que se oye al pasar
  const play = new Play(sim, avatar);
  const legacy = new Legacy(sim);                                   // cuando muere quien vivías: su legado y quién sigue
  const minimap = new Minimap(sim, rend, avatar, () => ui.selected);   // la isla desde arriba, girada como la cámara
  // los golpes del trabajo (el hacha, el pico, el martillo, la pala): se oyen de cerca, del lado donde están
  rend.onStrike = (kind, x, z) => {
    if (paused || TPS[speed] > 6 || !sound.on) return;
    const d = Math.hypot(x - rend.target.x, z - rend.target.z);
    const vol = Math.max(0, 1 - d / 36) * Math.max(0, 1 - rend.dolly / 95);
    if (vol < 0.04) return;
    const p = rend.project(x, sim.world.heightAt(x, z) + 1, z);
    sound.hit(kind, 0.5 * vol, Math.max(-0.8, Math.min(0.8, (p.x / Math.max(1, innerWidth)) * 2 - 1)));
  };
  // el agua: un pescado que sale del agua o uno que salta y vuelve a caer
  const splash = (x: number, z: number, v: number) => {
    if (paused || TPS[speed] > 6 || !sound.on) return;
    const d = Math.hypot(x - rend.target.x, z - rend.target.z);
    const vol = Math.max(0, 1 - d / 30) * Math.max(0, 1 - rend.dolly / 80);
    if (vol < 0.05) return;
    const p = rend.project(x, 0.2, z);
    sound.hit('agua', v * vol, Math.max(-0.8, Math.min(0.8, (p.x / Math.max(1, innerWidth)) * 2 - 1)));
  };
  rend.onCatch = (x, z, big) => splash(x, z, big ? 0.6 : 0.45);
  rend.onSplash = (x, z) => splash(x, z, 0.3);
  const live = (id: number, heir = false) => {
    if (!avatar.possess(id)) return;
    const nm = avatar.agent!.name;
    legacy.line = heir ? [...legacy.line, nm] : [nm];
    if (legacy.on) legacy.hide();
    endIntro();
    if (dones.armed) dones.disarm();
    play.show(true);
    speed = 1; paused = false; ui.speed = 1; ui.paused = false;   // a su ritmo: cada paso se ve
    ui.selected = id; ui.followOn = false;
  };
  const unlive = () => {
    const id = avatar.id;
    avatar.release(true);
    play.show(false);
    ui.selected = id; ui.followOn = !!id;
  };
  ui.onLive = live;
  play.onExit = unlive;
  avatar.onEnd = (_why, _name, id) => {
    play.show(false); ui.selected = 0; ui.followOn = false;
    paused = true; ui.paused = true;                               // la isla espera mientras leés su vida
    const a = sim.byId(id);
    if (a) { rend.follow = 0; rend.ease = { dolly: 26, pitch: 0.78 }; rend.flyTo(a.x, a.z); }
    sound.play('muere');
    legacy.show(id);
  };
  legacy.onPick = id => live(id, true);
  legacy.onClose = () => { legacy.hide(); paused = false; ui.paused = false; };
  play.onDream = label => fx.announce(label.charAt(0).toUpperCase() + label.slice(1), 'Cumpliste tu sueño', 'hito');
  play.onStep = label => { avatar.note = `✓ ${label}`; avatar.noteUntil = performance.now() + 3200; sound.play('hallazgo'); };
  // la entrada: desde el mar, la cámara se acerca a la playa donde quedó la barca
  let intro: { t: number; dur: number; x0: number; z0: number; d0: number; p0: number; x1: number; z1: number; d1: number; p1: number } | null = null;
  if (!from && warp === 0 && sim.boat) {
    const vx = sim.boat.x - sim.town.x, vz = sim.boat.z - sim.town.z, d = Math.hypot(vx, vz) || 1;
    intro = { t: 0, dur: 5.5, x0: rend.target.x + (vx / d) * 60, z0: rend.target.z + (vz / d) * 60, d0: 170, p0: 0.36,
      x1: rend.target.x, z1: rend.target.z, d1: rend.dolly, p1: rend.pitch };
    fx.announce('Una isla sin nombre', 'Año 1 · Día 1', 'naufrago');
  }
  const endIntro = () => { if (!intro) return; rend.target.set(intro.x1, sim.world.heightAt(intro.x1, intro.z1), intro.z1); rend.dolly = intro.d1; rend.pitch = intro.p1; intro = null; };
  let speed = 1, paused = false;
  ui.onSpeed = n => { if (n === 0) { paused = true; } else { paused = false; speed = n; } };
  ui.onFollow = () => { ui.followOn = !ui.followOn; rend.follow = ui.followOn ? ui.selected : 0; };

  // ------------------------------------------------------------------- entrada
  // un dedo (o el mouse) gira; dos dedos acercan y alejan; clic o toque elige un alma
  const pts = new Map<number, { x: number; y: number }>();
  let pinch = 0, lx = 0, ly = 0, downX = 0, downY = 0, panning = false, moved = false;
  canvas.addEventListener('pointerdown', e => {
    endIntro();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    if (pts.size === 2) { const [p, q] = [...pts.values()]; pinch = Math.hypot(p.x - q.x, p.y - q.y); moved = true; return; }
    lx = downX = e.clientX; ly = downY = e.clientY; moved = false;
    panning = !avatar.id && (e.button === 2 || e.button === 1 || e.shiftKey);
  });
  canvas.addEventListener('pointermove', e => {
    dones.hover(e.clientX, e.clientY);
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2) {
      const [p, q] = [...pts.values()], d = Math.hypot(p.x - q.x, p.y - q.y);
      if (pinch > 0 && d > 0) rend.dolly = avatar.id ? Math.max(3.5, Math.min(60, rend.dolly * (pinch / d))) : Math.max(10, Math.min(260, rend.dolly * (pinch / d)));
      pinch = d;
      return;
    }
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) { moved = true; rend.stopFly(); }
    if (panning) {
      const k = rend.dolly * 0.0016;
      const s = Math.sin(rend.yaw), c = Math.cos(rend.yaw);
      rend.target.x -= (dx * c - dy * s) * k; rend.target.z += (dx * s + dy * c) * k;
      rend.target.y = sim.world.heightAt(rend.target.x, rend.target.z);
      ui.followOn = false; rend.follow = 0;
    } else {
      rend.yaw -= dx * 0.005;
      if (avatar.id) avatar.touchCam();
      rend.pitch = Math.max(avatar.id ? 0.06 : 0.18, Math.min(1.45, rend.pitch + dy * 0.004));
      if (rend.ease) { delete rend.ease.yaw; delete rend.ease.pitch; }   // la mano manda sobre la cámara que se acomoda
    }
  });
  const up = (e: PointerEvent) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size) { pinch = 0; const [p] = [...pts.values()]; lx = p.x; ly = p.y; return; }
    if (!moved && !panning && avatar.id) {                         // viviendo una vida: tocar a alguien es hablarle
      const me = avatar.agent;
      const id = rend.pickAgent(e.clientX, e.clientY, e.pointerType === 'touch' ? 56 : 36);
      const b = id && id !== avatar.id ? sim.byId(id) : undefined;
      if (me && b && b.alive) {
        if (dist(me.x, me.z, b.rx, b.rz) < TALK_RANGE + 1.2) avatar.startTalk(b);
        else { avatar.note = `${b.name}, ${relation(sim, me, b)}: está lejos`; avatar.noteUntil = performance.now() + 2400; }
      }
      return;
    }
    if (!moved && !panning) {
      if (dones.aimAt(e.clientX, e.clientY)) return;              // con un don en la mano, el toque es para el don
      const id = rend.pickAgent(e.clientX, e.clientY, e.pointerType === 'touch' ? 56 : 36);
      ui.selected = id;
      if (id && ui.followOn) rend.follow = id;
    }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', e => { e.preventDefault(); if (dones.armed) dones.disarm(); });
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); endIntro(); rend.stopFly();
    const lo = avatar.id ? 3.5 : 10, hi = avatar.id ? 60 : 260;
    rend.dolly = Math.max(lo, Math.min(hi, rend.dolly * (1 + Math.sign(e.deltaY) * 0.1)));
    if (rend.ease) delete rend.ease.dolly;
  }, { passive: false });

  const keys = new Set<string>();
  addEventListener('keydown', e => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    keys.add(k);
    if (legacy.on) { if (k === 'escape' || k === 'enter') legacy.onClose(); e.preventDefault(); return; }
    if (play.key(k)) { e.preventDefault(); return; }            // viviendo una vida: E, Q, 1-9 en la charla, Esc
    if (k === ' ') { paused = !paused; ui.paused = paused; e.preventDefault(); }
    if (avatar.id && (k === 'arrowup' || k === 'arrowdown' || k === 'arrowleft' || k === 'arrowright')) e.preventDefault();
    endIntro();
    if (k === 'escape') { if (dones.armed) dones.disarm(); else { ui.selected = 0; rend.follow = 0; ui.followOn = false; } }
    if (k === 'm') minimap.toggle();
    if (k === 'f' && !avatar.id) { ui.followOn = !ui.followOn; rend.follow = ui.followOn ? ui.selected : 0; }
    const lv = Number(k);
    if (lv >= 1 && lv <= 6) { speed = lv; paused = false; ui.speed = speed; ui.paused = false; }
  });
  addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => keys.clear());                  // que no quede caminando solo al cambiar de ventana
  addEventListener('resize', () => rend.resize());

  // ------------------------------------------------------------------ guardar
  // la isla se guarda sola cada dos minutos y al salir (cerrar, cambiar de pestaña): la próxima vez, "Seguir"
  const slot = from?.slot ?? `isla-${sim.seed}-${Date.now().toString(36)}`, started = from?.started ?? Date.now();
  let savedTick = from ? sim.tick : -1, saving = false, savedAt = performance.now();
  const badge = document.createElement('div');
  badge.className = 'saved'; badge.title = 'Isla guardada';
  badge.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h11l3 3v15H5z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 3v5h7V3M8 21v-7h8v7" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
  document.body.appendChild(badge);
  const saveNow = async () => {
    if (saving || sim.tick === savedTick || intro) return false;
    saving = true;
    try {
      const view: SaveView = { x: rend.target.x, z: rend.target.z, yaw: rend.yaw, pitch: rend.pitch, dolly: rend.dolly, sel: ui.selected || 0, live: avatar.id || 0, speed, line: avatar.id ? legacy.line : undefined };
      await writeSave(metaOf(sim, slot, started, avatar.agent?.name), snapshot(sim, view));
      savedTick = sim.tick;
      badge.classList.remove('on'); void badge.offsetWidth; badge.classList.add('on');
      return true;
    } catch (e) { console.warn('no se pudo guardar la isla', e); return false; }
    finally { saving = false; savedAt = performance.now(); }
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
  addEventListener('pagehide', () => { saveNow(); });
  if (from?.view) {                                               // seguir exactamente donde se dejó
    const v = from.view;
    rend.target.set(v.x, sim.world.heightAt(v.x, v.z), v.z);
    rend.yaw = v.yaw; rend.pitch = v.pitch; rend.dolly = v.dolly;
    if (v.speed >= 1 && v.speed <= 6) { speed = v.speed; ui.speed = speed; }
    if (v.sel && sim.byId(v.sel)?.alive) ui.selected = v.sel;
    if (v.live && sim.byId(v.live)?.alive) { live(v.live); if (v.line?.length) legacy.line = v.line; }
  }

  // -------------------------------------------------------------------- bucle
  let acc = 0, last = performance.now(), frame = 0;
  function loop(now: number) {
    const dt = Math.min(0.06, (now - last) / 1000);
    last = now;
    frame++;
    // teclado: desplazar la vista (o, viviendo una vida, caminar)
    const k = rend.dolly * 0.03;
    let mx = 0, mz = 0;
    if (keys.has('w') || keys.has('arrowup')) mz -= 1;
    if (keys.has('s') || keys.has('arrowdown')) mz += 1;
    if (keys.has('a') || keys.has('arrowleft')) mx -= 1;
    if (keys.has('d') || keys.has('arrowright')) mx += 1;
    if (avatar.id) {
      if (!play.stickOn) { avatar.move.x = mx; avatar.move.z = -mz; }
      avatar.sprint = keys.has('shift');
    } else if (mx || mz) {
      rend.stopFly();
      const sn = Math.sin(rend.yaw), cs = Math.cos(rend.yaw);       // adelante en pantalla es (-sen, -cos); derecha, (cos, -sen)
      rend.target.x += (mx * cs + mz * sn) * k * dt * 12;
      rend.target.z += (-mx * sn + mz * cs) * k * dt * 12;
      rend.target.y = sim.world.heightAt(rend.target.x, rend.target.z);
      ui.followOn = false; rend.follow = 0;
    }
    if (!paused && !play.reading) {                  // leyendo el diario de la noche, la isla espera
      acc += dt * (avatar.id ? avatar.tps(TPS[speed]) : TPS[speed]);
      let n = Math.min(Math.floor(acc), 400);
      acc -= Math.floor(acc);
      const budget = performance.now() + 22;          // nunca bloquear el cuadro
      while (n-- > 0) { sim.step(); if (performance.now() > budget) break; }
    }
    rend.fastForward = !paused && TPS[speed] > 40;
    rend.alpha = Math.min(1, acc);
    if (intro) {
      intro.t += dt;
      const f = Math.min(1, intro.t / intro.dur), e = 1 - Math.pow(1 - f, 3);
      const x = intro.x0 + (intro.x1 - intro.x0) * e, z = intro.z0 + (intro.z1 - intro.z0) * e;
      rend.target.set(x, Math.max(0, sim.world.heightAt(x, z)), z);
      rend.dolly = intro.d0 + (intro.d1 - intro.d0) * e; rend.pitch = intro.p0 + (intro.p1 - intro.p0) * e;
      if (f >= 1) intro = null;
    }
    avatar.update(dt);
    rend.frame(dt, avatar.id ? 0 : ui.selected);
    if (frame % 4 === 0) play.update(now);
    dones.tick(dt, !paused);
    fx.update(now);
    bubbles.update(now);
    minimap.update(now);
    if (frame % 10 === 0) hitos.check();
    if (frame % 6 === 0) {
      const c = sim.camp, near = c && !c.out && c.lit ? Math.max(0, 1 - Math.hypot(c.x - rend.target.x, c.z - rend.target.z) / 70) * (rend.dolly < 110 ? 1 : 0) : 0;
      sound.ambience({ hour: hourOf(sim.tick), zoom: rend.dolly, rain: rend.rainLevel, fire: near, running: !paused, fast: TPS[speed] > 40, storm: rend.stormLevel });
      const party = sim.gatherings.some(g => g.kind === 'fiesta' && g.open && !g.done && sim.tick < g.end);
      music.update({ hour: hourOf(sim.tick), era: sim.era, rain: rend.rainLevel, mood: moods.update(sim.fx, now, avatar.agent, party, rend.stormLevel), fast: TPS[speed] > 40 });
    }
    if (frame % 10 === 0) { rend.syncStructures(); rend.maybeSyncResources(true); }
    if (frame % (avatar.id ? 15 : 6) === 0) ui.update(rend);
    if (frame % 3 === 0 && !avatar.id) guide.tick();      // la guía responde enseguida a lo que hace el jugador
    if (now - savedAt > 120000) { savedAt = now; saveNow(); }
    requestAnimationFrame(loop);
  }
  boot.style.opacity = '0';
  setTimeout(() => boot.remove(), 700);
  requestAnimationFrame(loop);
  if (!Guide.seen()) setTimeout(() => guide.start(), intro ? 5200 : 900);   // la primera vez, una guía corta (después de la entrada)

  // consola: para fisgonear
  (window as any).sim = sim;
  (window as any).rend = rend;
  (window as any).ui = ui;
  (window as any).ev = ev;
  (window as any).dones = dones;
  (window as any).agora = { chat: CHAT, bubbles, futuro: () => futuro(sim), layout: (id: number) => { const st = sim.structById(id); return st ? layoutOf(sim, st) : null; } };
  (window as any).sound = sound; (window as any).music = music;
  (window as any).avatar = avatar;
  (window as any).play = play;
  (window as any).agora.save = saveNow;
  (window as any).agora.pw = pw;
}
