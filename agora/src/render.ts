// Presentación 3D: isla estilizada, ciclo día/noche y figuras instanciadas.
import * as THREE from 'three';
import { MAP, TILE, WORLD, clamp, lerp, hourOf, TICKS_PER_DAY } from './core';
import { Sim } from './sim';
import { Agent, ageYears } from './agent';
import { BUILD, SKind } from './economy';
import { Structure } from './structures';

const TINTS = [0x8d5a3b, 0x6b7f8f, 0x8a7f5c, 0x7a5b6e, 0x5f7a5e, 0x9a6b4a, 0x4f5f78, 0x7d7468];
const ROOF: Record<SKind, number> = {
  choza: 0x6b4a32, almacen: 0x5a4733, taller: 0x7a4b2e, granja: 0x8a7a3c, panaderia: 0x9b6a3a,
  botica: 0x3f6f62, mercado: 0x8c4a44, pozo: 0x5c5c62, ayuntamiento: 0x7a6a48, monumento: 0xa39270,
};

export class Renderer {
  rr: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  cam: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  sky!: THREE.Mesh;
  stars!: THREE.Points;
  water!: THREE.Mesh;
  bodies!: THREE.InstancedMesh;
  heads!: THREE.InstancedMesh;
  trees!: THREE.InstancedMesh; leaves!: THREE.InstancedMesh;
  rocks!: THREE.InstancedMesh; bushes!: THREE.InstancedMesh; herbs!: THREE.InstancedMesh;
  ring: THREE.Mesh;
  structGroups = new Map<number, THREE.Group>();
  windows: THREE.Mesh[] = [];
  dummy = new THREE.Object3D();
  col = new THREE.Color();
  target = new THREE.Vector3();
  yaw = 0.7; pitch = 0.92; dolly = 62;
  follow = 0;
  time = 0;
  private resDirty = true;
  private MAXA = 440;

  constructor(canvas: HTMLCanvasElement, private sim: Sim) {
    this.rr = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.rr.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.rr.shadowMap.enabled = true;
    this.rr.shadowMap.type = THREE.PCFSoftShadowMap;
    this.rr.toneMapping = THREE.ACESFilmicToneMapping;
    this.rr.toneMappingExposure = 1.05;

    this.cam = new THREE.PerspectiveCamera(48, 1, 0.5, 900);
    this.target.set(sim.town.x, sim.world.heightAt(sim.town.x, sim.town.z), sim.town.z);

    this.scene.fog = new THREE.Fog(0xbfc9c0, 120, 420);
    this.hemi = new THREE.HemisphereLight(0xbfd4ff, 0x4a4030, 0.55);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -90; sc.right = 90; sc.top = 90; sc.bottom = -90; sc.near = 1; sc.far = 400;
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun, this.sun.target);

    this.buildSky();
    this.buildTerrain();
    this.buildWater();
    this.buildResources();
    this.buildAgents();

    const rg = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.45, 28),
      new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    );
    rg.rotation.x = -Math.PI / 2; rg.visible = false;
    this.ring = rg; this.scene.add(rg);
    this.resize();
  }

  // ------------------------------------------------------------------- cielo
  private buildSky() {
    const mat = new THREE.ShaderMaterial({
      uniforms: { top: { value: new THREE.Color(0x3d72b4) }, bot: { value: new THREE.Color(0xd8e4ea) }, hz: { value: 0.0 } },
      vertexShader: 'varying vec3 vp; void main(){ vp = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 bot; varying vec3 vp;
        void main(){ float h = clamp(normalize(vp).y*0.5+0.5, 0.0, 1.0);
        gl_FragColor = vec4(mix(bot, top, pow(h, 0.75)), 1.0); }`,
      side: THREE.BackSide, depthWrite: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(600, 24, 16), mat);
    this.scene.add(this.sky);

    const N = 700, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random() * Math.PI * 2, v = Math.acos(Math.random() * 0.9 + 0.05), r = 520;
      pos[i * 3] = Math.sin(v) * Math.cos(u) * r; pos[i * 3 + 1] = Math.cos(v) * r * 0.9 + 40; pos[i * 3 + 2] = Math.sin(v) * Math.sin(u) * r;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff6e0, size: 2.4, sizeAttenuation: false, transparent: true, opacity: 0 }));
    this.scene.add(this.stars);
  }

  // ----------------------------------------------------------------- terreno
  private buildTerrain() {
    const g = new THREE.PlaneGeometry(WORLD, WORLD, MAP, MAP);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const h = this.sim.world.heightAt(x, z);
      p.setY(i, h);
      const slope = this.sim.world.slopeAt(x, z);
      if (h < 0.35) c.setHex(0xd9cba3);
      else if (h < 1.6) c.setHex(0xcfc292);
      else if (h < 9) c.setHex(slope > 0.35 ? 0x6e7352 : 0x57753f);
      else if (h < 17) c.setHex(slope > 0.4 ? 0x6d6a5e : 0x5d6b45);
      else if (h < 23) c.setHex(0x7b7468);
      else c.setHex(0xcfd3d6);
      c.offsetHSL(0, 0, (Math.sin(x * 2.7 + z * 1.3) * 0.5 + 0.5) * 0.045 - 0.02);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial({ vertexColors: true });
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }
  private buildWater() {
    const g = new THREE.PlaneGeometry(WORLD * 1.9, WORLD * 1.9, 1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshPhongMaterial({ color: 0x27506b, transparent: true, opacity: 0.84, shininess: 90, specular: 0x9fd4ff });
    this.water = new THREE.Mesh(g, m);
    this.water.position.y = 0.08;
    this.scene.add(this.water);
  }

  // --------------------------------------------------------------- recursos
  private buildResources() {
    const n = this.sim.world.res.length + 64;
    const mk = (geo: THREE.BufferGeometry, color: number, count: number, shadow = true) => {
      const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color }), count);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = shadow; im.receiveShadow = false; im.frustumCulled = false;
      this.scene.add(im);
      return im;
    };
    this.trees = mk(new THREE.CylinderGeometry(0.17, 0.26, 2.4, 5), 0x5a3f2a, n);
    this.leaves = mk(new THREE.ConeGeometry(1.25, 3.4, 7), 0x2f5c35, n);
    this.rocks = mk(new THREE.IcosahedronGeometry(0.95, 0), 0x7d8086, n);
    this.bushes = mk(new THREE.SphereGeometry(0.62, 7, 5), 0x4a6b3c, n, false);
    this.herbs = mk(new THREE.ConeGeometry(0.3, 0.75, 5), 0x8fae5a, n, false);
    this.syncResources();
  }
  syncResources() {
    const d = this.dummy;
    let ti = 0, ri = 0, bi = 0, hi = 0;
    for (const r of this.sim.world.res) {
      const frac = clamp(r.amount / r.max, 0, 1);
      if (r.kind === 'arbol') {
        const s = r.scale * (0.35 + frac * 0.75);
        d.position.set(r.x, r.y, r.z); d.rotation.set(0, r.variant * 1.1, 0); d.scale.set(s, s, s);
        d.updateMatrix(); this.trees.setMatrixAt(ti, d.matrix);
        d.position.y = r.y + 2.1 * s; d.scale.set(s * (0.3 + frac * 0.8), s, s * (0.3 + frac * 0.8));
        d.updateMatrix(); this.leaves.setMatrixAt(ti, d.matrix); ti++;
      } else if (r.kind === 'roca') {
        const s = r.scale * (0.45 + frac * 0.7);
        d.position.set(r.x, r.y + s * 0.35, r.z); d.rotation.set(r.variant * 0.7, r.variant * 1.4, 0.3); d.scale.set(s, s * 0.75, s);
        d.updateMatrix(); this.rocks.setMatrixAt(ri++, d.matrix);
      } else if (r.kind === 'arbusto') {
        const s = r.scale * (0.5 + frac * 0.7);
        d.position.set(r.x, r.y + 0.35 * s, r.z); d.rotation.set(0, r.variant, 0); d.scale.set(s, s * 0.8, s);
        d.updateMatrix(); this.bushes.setMatrixAt(bi++, d.matrix);
      } else {
        const s = r.scale * (0.6 + frac * 0.5);
        d.position.set(r.x, r.y + 0.3 * s, r.z); d.rotation.set(0, r.variant, 0); d.scale.set(s, s, s);
        d.updateMatrix(); this.herbs.setMatrixAt(hi++, d.matrix);
      }
    }
    this.trees.count = ti; this.leaves.count = ti; this.rocks.count = ri; this.bushes.count = bi; this.herbs.count = hi;
    for (const m of [this.trees, this.leaves, this.rocks, this.bushes, this.herbs]) m.instanceMatrix.needsUpdate = true;
  }

  // ----------------------------------------------------------------- figuras
  private buildAgents() {
    const bg = new THREE.CapsuleGeometry(0.3, 0.62, 3, 7);
    this.bodies = new THREE.InstancedMesh(bg, new THREE.MeshLambertMaterial(), this.MAXA);
    const hg = new THREE.SphereGeometry(0.235, 8, 6);
    this.heads = new THREE.InstancedMesh(hg, new THREE.MeshLambertMaterial(), this.MAXA);
    for (const m of [this.bodies, this.heads]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = true; m.frustumCulled = false;
      this.scene.add(m);
    }
  }

  // --------------------------------------------------------------- edificios
  private makeStructMesh(st: Structure): THREE.Group {
    const g = new THREE.Group();
    const spec = BUILD[st.kind];
    const wallC = st.kind === 'monumento' ? 0xb9ad92 : st.kind === 'ayuntamiento' ? 0xcfc3a6 : 0xb49b78;
    const wall = new THREE.MeshLambertMaterial({ color: wallC });
    const roof = new THREE.MeshLambertMaterial({ color: ROOF[st.kind] });
    const wood = new THREE.MeshLambertMaterial({ color: 0x6d5236 });
    const size = st.kind === 'ayuntamiento' ? 2.1 : st.kind === 'mercado' ? 1.8 : st.kind === 'choza' ? 1 : 1.35;

    if (st.kind === 'pozo') {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.25, 0.9, 12), new THREE.MeshLambertMaterial({ color: 0x8b8b90 }));
      ring.position.y = 0.45; g.add(ring);
      const water = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.1, 12), new THREE.MeshPhongMaterial({ color: 0x2d5f7d, shininess: 80 }));
      water.position.y = 0.8; g.add(water);
      for (const sx of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2, 0.16), wood); p.position.set(sx * 0.9, 1.3, 0); g.add(p); }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 0.16), wood); bar.position.y = 2.3; g.add(bar);
    } else if (st.kind === 'monumento') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(4, 0.7, 4), wall); base.position.y = 0.35; g.add(base);
      const ob = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.9, 8.5, 4), new THREE.MeshLambertMaterial({ color: 0xd8cdb2 }));
      ob.position.y = 4.9; ob.rotation.y = 0.78; g.add(ob);
      const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.5), new THREE.MeshLambertMaterial({ color: 0xe3c074 }));
      cap.position.y = 9.3; g.add(cap);
    } else {
      const h = st.kind === 'ayuntamiento' ? 3.4 : 2.1;
      const body = new THREE.Mesh(new THREE.BoxGeometry(size * 2.2, h, size * 1.9), wall);
      body.position.y = h / 2; g.add(body);
      const rf = new THREE.Mesh(new THREE.ConeGeometry(size * 1.85, size * 1.5, 4), roof);
      rf.position.y = h + size * 0.72; rf.rotation.y = Math.PI / 4; g.add(rf);
      // puerta y ventana (la ventana se enciende de noche)
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.05, 0.08), wood);
      door.position.set(0, 0.52, size * 0.96); g.add(door);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.06), new THREE.MeshBasicMaterial({ color: 0xffc766 }));
      win.position.set(size * 0.75, h * 0.62, size * 0.97); win.visible = false;
      g.add(win); this.windows.push(win);
      if (st.kind === 'ayuntamiento') {
        for (const sx of [-1.6, -0.55, 0.55, 1.6]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 3.2, 8), new THREE.MeshLambertMaterial({ color: 0xded3b8 }));
          col.position.set(sx, 1.6, size * 1.2); g.add(col);
        }
      }
      if (st.kind === 'mercado') {
        const awn = new THREE.Mesh(new THREE.BoxGeometry(size * 3.2, 0.1, 1.6), new THREE.MeshLambertMaterial({ color: 0xa8514a }));
        awn.position.set(0, 1.9, size * 1.8); awn.rotation.x = -0.18; g.add(awn);
        for (const sx of [-1.4, 1.4]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.9, 0.12), wood); p.position.set(sx, 0.95, size * 2.4); g.add(p); }
      }
      if (st.kind === 'taller' || st.kind === 'panaderia') {
        const ch = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.3, 0.42), new THREE.MeshLambertMaterial({ color: 0x6a5a4a }));
        ch.position.set(-size * 0.7, h + 0.8, -size * 0.5); g.add(ch);
      }
      if (st.kind === 'botica') {
        const sign = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.07), new THREE.MeshBasicMaterial({ color: 0x4fae9b }));
        sign.position.set(-size * 0.8, 1.6, size * 0.99); sign.rotation.z = 0.78; g.add(sign);
      }
      if (st.kind === 'granja') {
        for (let i = 0; i < 12; i++) {
          const row = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.5, 2.6), new THREE.MeshLambertMaterial({ color: 0x8e9a44 }));
          row.position.set(-2.2 + (i % 6) * 0.75, 0.25, (i < 6 ? -3.2 : -5.9)); g.add(row);
        }
      }
    }
    g.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.position.set(st.x, st.y, st.z);
    g.rotation.y = st.rot;
    return g;
  }

  private scaffold(st: Structure): THREE.Group {
    const g = new THREE.Group();
    const wood = new THREE.MeshLambertMaterial({ color: 0x8a6f4a });
    const frac = clamp(st.progress / st.work, 0, 1);
    const h = 0.6 + frac * 2.4;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as [number, number][]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.14, h, 0.14), wood);
      p.position.set(sx * 1.3, h / 2, sz * 1.2); p.castShadow = true; g.add(p);
    }
    const stack = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 1.1), new THREE.MeshLambertMaterial({ color: 0x7b6240 }));
    stack.position.y = 0.22; stack.castShadow = true; g.add(stack);
    g.position.set(st.x, st.y, st.z); g.rotation.y = st.rot;
    return g;
  }

  syncStructures() {
    for (const st of this.sim.structs) {
      const cur = this.structGroups.get(st.id);
      const want = st.built ? 'built' : `site${Math.floor(clamp(st.progress / st.work, 0, 1) * 4)}`;
      if (cur && (cur.userData.state === want)) continue;
      if (cur) { this.scene.remove(cur); this.disposeGroup(cur); }
      const g = st.built ? this.makeStructMesh(st) : this.scaffold(st);
      g.userData.state = want; g.userData.sid = st.id;
      this.scene.add(g); this.structGroups.set(st.id, g);
    }
  }
  private disposeGroup(g: THREE.Group) {
    g.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        this.windows = this.windows.filter(w => w !== m);
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach(x => x.dispose());
      }
    });
  }

  // -------------------------------------------------------------------- loop
  frame(dt: number, selected: number) {
    this.time += dt;
    const s = this.sim;
    const h = hourOf(s.tick);

    // sol y luz
    const t = (h - 6) / 12 * Math.PI;             // amanece a las 6, anochece a las 18
    const day = clamp(Math.sin(t), -0.25, 1);
    const sx = Math.cos(t) * 170, sy = Math.sin(t) * 150, sz = 60;
    this.sun.position.set(this.target.x + sx, Math.max(-20, sy), this.target.z + sz);
    this.sun.target.position.copy(this.target);
    this.sun.intensity = clamp(day, 0, 1) * 2.3;
    const warm = clamp(1 - Math.abs(Math.sin(t)) * 1.4, 0, 1);
    this.sun.color.setHSL(lerp(0.13, 0.06, warm), lerp(0.25, 0.75, warm), 0.62);
    this.hemi.intensity = lerp(0.14, 0.62, clamp(day + 0.25, 0, 1));
    const skyMat = this.sky.material as THREE.ShaderMaterial;
    const topC = new THREE.Color().setHSL(0.6, 0.55, lerp(0.07, 0.42, clamp(day + 0.15, 0, 1)));
    const botC = new THREE.Color().setHSL(lerp(0.07, 0.56, clamp(day, 0, 1)), lerp(0.5, 0.25, clamp(day, 0, 1)), lerp(0.1, 0.84, clamp(day + 0.2, 0, 1)));
    skyMat.uniforms.top.value.copy(topC); skyMat.uniforms.bot.value.copy(botC);
    (this.scene.fog as THREE.Fog).color.copy(botC).lerp(topC, 0.3);
    (this.stars.material as THREE.PointsMaterial).opacity = clamp(-day * 2.4, 0, 0.9);
    (this.water.material as THREE.MeshPhongMaterial).color.setHSL(0.56, 0.45, lerp(0.07, 0.26, clamp(day, 0, 1)));
    this.water.position.y = 0.08 + Math.sin(this.time * 0.7) * 0.05;
    const night = day < 0.08;
    for (const w of this.windows) w.visible = night;

    // cámara
    if (this.follow) {
      const a = s.byId(this.follow);
      if (a && a.alive) this.target.lerp(new THREE.Vector3(a.rx, a.ry + 1, a.rz), 0.12);
    }
    const cx = this.target.x + Math.sin(this.yaw) * Math.cos(this.pitch) * this.dolly;
    const cz = this.target.z + Math.cos(this.yaw) * Math.cos(this.pitch) * this.dolly;
    const cy = this.target.y + Math.sin(this.pitch) * this.dolly;
    this.cam.position.set(cx, cy, cz);
    this.cam.lookAt(this.target);

    // figuras
    const d = this.dummy;
    let i = 0;
    for (const a of s.agents) {
      if (!a.alive || i >= this.MAXA) continue;
      a.rx = lerp(a.rx, a.x, 0.22); a.rz = lerp(a.rz, a.z, 0.22); a.ry = lerp(a.ry, a.y, 0.22);
      const y = ageYears(a);
      const sc = (y < 16 ? lerp(0.52, 1, clamp(y / 16, 0, 1)) : 1) * a.height;
      const bob = a.moving > 0.1 ? Math.abs(Math.sin(this.time * 7 + a.id)) * 0.09 : 0;
      const slump = a.needs.dolor > 0.35 ? 0.1 : 0;
      d.position.set(a.rx, a.ry + 0.62 * sc + bob, a.rz);
      d.rotation.set(slump, -a.facing + Math.PI / 2, Math.sin(this.time * 7 + a.id) * 0.06 * a.moving);
      d.scale.set(sc, sc, sc); d.updateMatrix();
      this.bodies.setMatrixAt(i, d.matrix);
      d.position.y = a.ry + 1.22 * sc + bob; d.rotation.set(0, 0, 0); d.updateMatrix();
      this.heads.setMatrixAt(i, d.matrix);
      const base = a.role === 'presidente' ? 0xd8b24c : a.role === 'guardia' ? 0x5b6f8c
        : s.gov.outlaws.has(a.id) ? 0x7a2f2f : TINTS[a.tint];
      this.col.setHex(base);
      if (a.needs.dolor > 0.3) this.col.lerp(new THREE.Color(0x9c3b3b), 0.3);
      if (a.plot) this.col.lerp(new THREE.Color(0x4a3355), 0.25);
      this.bodies.setColorAt(i, this.col);
      this.col.setHSL(0.08, 0.35, lerp(0.72, 0.38, a.skin / 4));
      this.heads.setColorAt(i, this.col);
      i++;
    }
    this.bodies.count = i; this.heads.count = i;
    this.bodies.instanceMatrix.needsUpdate = true; this.heads.instanceMatrix.needsUpdate = true;
    if (this.bodies.instanceColor) this.bodies.instanceColor.needsUpdate = true;
    if (this.heads.instanceColor) this.heads.instanceColor.needsUpdate = true;

    const sel = selected ? s.byId(selected) : undefined;
    if (sel && sel.alive) { this.ring.visible = true; this.ring.position.set(sel.rx, sel.ry + 0.06, sel.rz); }
    else this.ring.visible = false;

    this.rr.render(this.scene, this.cam);
  }

  markResourcesDirty() { this.resDirty = true; }
  maybeSyncResources(force = false) { if (this.resDirty || force) { this.syncResources(); this.resDirty = false; } }

  project(x: number, y: number, z: number): { x: number; y: number; vis: boolean } {
    const v = new THREE.Vector3(x, y, z).project(this.cam);
    const el = this.rr.domElement;
    return { x: (v.x * 0.5 + 0.5) * el.clientWidth, y: (-v.y * 0.5 + 0.5) * el.clientHeight, vis: v.z < 1 };
  }
  pickAgent(mx: number, my: number): number {
    let best = 0, bd = 36 * 36;
    for (const a of this.sim.agents) {
      if (!a.alive) continue;
      const p = this.project(a.rx, a.ry + 1, a.rz);
      if (!p.vis) continue;
      const d = (p.x - mx) * (p.x - mx) + (p.y - my) * (p.y - my);
      if (d < bd) { bd = d; best = a.id; }
    }
    return best;
  }
  resize() {
    const el = this.rr.domElement;
    const w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight;
    this.rr.setSize(w, h, false);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
  }
}
