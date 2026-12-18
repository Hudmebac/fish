import * as THREE from 'three';
import { createFish, updateEyeVisibility } from '../fish/fish.js';
import { floorAt } from './world.js';
import { clampToPlace } from './habitats.js';

const clamp = THREE.MathUtils.clamp;
const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _cur = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _rv = new THREE.Vector3();
const _ra = new THREE.Vector3();
const _up2 = new THREE.Vector3();
const _side2 = new THREE.Vector3();
const _dir2 = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const rand = (a, b) => a + Math.random() * (b - a);

// every food source spawns 20% fewer items than before
const FOOD_AMOUNT = 0.8;

/* face a direction and stay upright: yaw and pitch only, never roll.
   The pitch is capped so a steep climb or dive cannot make the up vector
   vanish and spin the fish upside down. */
const MAX_PITCH_Y = 0.8; // about 53 degrees up or down
function uprightQuat(out, dir) {
  _dir2.copy(dir);
  if (_dir2.lengthSq() < 1e-8) _dir2.set(1, 0, 0);
  else _dir2.normalize();
  if (Math.abs(_dir2.y) > MAX_PITCH_Y) {
    const flat = Math.hypot(_dir2.x, _dir2.z);
    const k = Math.sqrt(1 - MAX_PITCH_Y * MAX_PITCH_Y) / Math.max(1e-6, flat);
    _dir2.x *= k;
    _dir2.z *= k;
    _dir2.y = Math.sign(_dir2.y) * MAX_PITCH_Y;
  }
  _up2.copy(UP).addScaledVector(_dir2, -UP.dot(_dir2));
  if (_up2.lengthSq() < 1e-6) _up2.set(0, 0, 1);
  _up2.normalize();
  _side2.crossVectors(_dir2, _up2);
  _m4.makeBasis(_dir2, _up2, _side2);
  return out.setFromRotationMatrix(_m4);
}

/* ------------------------------------------------------------ food cycle */
/* The sea is not always full. Small life blooms, dies off, and blooms again. */
const CYCLE = [
  { id: 'rise', sec: 24, from: 0.28, to: 1 },
  { id: 'rich', sec: 24, from: 1, to: 1 },
  { id: 'fall', sec: 26, from: 1, to: 0.2 },
  { id: 'thin', sec: 18, from: 0.2, to: 0.2 },
];

const NOTE = {
  rise: 'Small life is coming back. Food will grow.',
  rich: 'The water is rich. Eat while it lasts.',
  fall: 'Food is dying off.',
  thin: 'Food is thin now. Wait for the next bloom.',
};

/* a height in the water above a floor. It never goes above y = -1: the top
   metre is air and the fish cannot reach it */
function swimHeight(floor, low, span) {
  const bottom = floor + low;
  const top = -1.0;
  if (bottom >= top) return top - 0.05;
  return bottom + Math.random() * Math.min(span, top - bottom);
}

/* a point on the water surface plane, pulled inside the place */
const _xz = new THREE.Vector3();
function wetSpot(place, x, z, margin) {
  _xz.set(x, 0, z);
  clampToPlace(place, _xz, margin);
  return _xz;
}

/* a random spot inside the place */
function spotIn(place, margin = 0) {
  const b = place.bounds;
  if (b.type === 'box') {
    return [(Math.random() * 2 - 1) * Math.max(0.6, b.x - margin), (Math.random() * 2 - 1) * Math.max(0.6, b.z - margin)];
  }
  if (b.type === 'river') {
    return [(Math.random() * 2 - 1) * Math.max(0.5, b.half - margin), (Math.random() * 2 - 1) * b.len * 0.9];
  }
  const a = Math.random() * 6.28;
  const r = Math.pow(Math.random(), 0.75) * Math.max(2, b.r - margin);
  return [Math.cos(a) * r, Math.sin(a) * r];
}

/* --------------------------------------------------------------- species */
const SPECIES = [
  { name: 'Chromis', length: 0.34, girth: 0.85, body: 0, tail: 2, pattern: 4, glow: 0.35, eyeSize: 0.9, eyeColor: 1, back: '#f0c040', belly: '#fff6cc', accent: '#8a6000' },
  { name: 'Damsel', length: 0.4, girth: 0.86, body: 0, tail: 1, pattern: 2, glow: 0.25, eyeSize: 0.9, eyeColor: 0, back: '#2f9ee0', belly: '#e2f6ff', accent: '#0b3550' },
  { name: 'Wrasse', length: 0.5, girth: 0.94, body: 2, tail: 3, pattern: 1, glow: 0.2, eyeSize: 1, eyeColor: 2, back: '#ff7058', belly: '#ffe6c9', accent: '#7a1f10' },
  { name: 'Sardine', length: 0.46, girth: 0.8, body: 0, tail: 2, pattern: 0, glow: 0.4, eyeSize: 0.9, eyeColor: 1, back: '#8fb8c6', belly: '#f4fcff', accent: '#26454f' },
  { name: 'Idol', length: 0.62, girth: 1.25, body: 1, tail: 4, pattern: 1, glow: 0.15, eyeSize: 1.05, eyeColor: 0, back: '#3a5688', belly: '#ffeab6', accent: '#0e1a30' },
];

const HUNTERS = [
  { name: 'Barracuda', length: 2.0, girth: 0.85, body: 0, tail: 2, pattern: 0, glow: 0.1, eyeSize: 1, eyeColor: 0, back: '#5d7a86', belly: '#d2e6ec', accent: '#17262f' },
  { name: 'Grouper', length: 2.3, girth: 1.25, body: 2, tail: 3, pattern: 2, glow: 0.1, eyeSize: 1, eyeColor: 0, back: '#7a5f3a', belly: '#e6d5aa', accent: '#2c2210' },
  { name: 'Reef shark', length: 2.9, girth: 0.95, body: 0, tail: 2, pattern: 0, glow: 0.08, eyeSize: 0.95, eyeColor: 2, back: '#4a6b7c', belly: '#dcf0f8', accent: '#0f2029' },
];

export class Life {
  constructor(scene, quality, world, place, opts = {}) {
    this.scene = scene;
    this.world = world;
    this.quality = quality;
    this.place = place;
    this.huntersOn = opts.hunters !== false;
    this.maxHunters = opts.maxHunters ?? 3;
    this.foodBoost = !!opts.food;
    // Growth mode: some hunters stay smaller than the player and can be eaten,
    // and an eaten hunter comes back later so the pack stays strong
    this.mixHunters = !!opts.mixHunters;
    this.eatHunters = !!opts.eatHunters;
    // Predator rounds: each round has its own prey style and mobility, and
    // bigger, faster hunters as the round number goes up
    this.predator = opts.predator || null;
    this.hunterSpeed = this.predator ? this.predator.hunterSpeed : 1;
    this.maxChasers = this.predator ? Math.min(4, 1 + Math.ceil(this.predator.round / 2)) : 2;
    // while calm, hunters stop hunting and swim away
    this.calm = 0;
    this.schools = [];
    this.hunters = [];
    this.jellies = [];
    this.bigLife = [];
    this.raiders = [];
    this.playerHit = false;
    this.hitDir = new THREE.Vector3();

    // food comes and goes in a slow cycle
    this.foodStage = 0;
    this.foodT = 0;
    this.bloom = CYCLE[0].from;
    this.note = null;

    this.buildPlankton();
    this.buildDebris();
    this.buildSchools();
    this.buildHunters();
    this.buildJellies();
    this.buildBigLife();
    this.buildRaiders();
  }

  /* ------------------------------------------------------------- plankton */
  buildPlankton() {
    const baseCount = (this.place.plankton ?? 1200) * 0.55 * FOOD_AMOUNT;
    let n = this.quality === 'low' ? Math.round(baseCount * 0.6) : Math.round(baseCount);
    if (this.foodBoost) n = Math.round(n * 1.35);
    const band = Math.max(3, Math.min(24, (this.place.depth ?? 30) * 0.8));
    const pos = new Float32Array(n * 3);
    const phase = new Float32Array(n);
    this.clusters = [];
    // many small clouds spread across the whole place, not a few dense ones
    const cloudR = clamp((this.place.planktonR ?? 100) * 0.09, 2.2, 12);
    for (let i = 0; i < 24; i++) {
      const [x, z] = spotIn(this.place, 4);
      this.clusters.push({ x, z, r: cloudR * (0.8 + Math.random() * 0.9) });
    }
    // two small clouds near the middle, so food is in sight from the start
    for (const [cx, cz] of [[0, 10], [-12, 18]]) {
      this.clusters.push({ x: cx, z: cz, r: cloudR * 0.5 });
    }
    for (let i = 0; i < n; i++) {
      const c = this.clusters[i % this.clusters.length];
      const a = Math.random() * 6.28;
      const rr = Math.pow(Math.random(), 0.6) * c.r;
      const x = c.x + Math.cos(a) * rr;
      const z = c.z + Math.sin(a) * rr;
      const s = wetSpot(this.place, x, z, 4);
      pos[i * 3] = s.x;
      pos[i * 3 + 1] = swimHeight(floorAt(s.x, s.z), 1.0, band);
      pos[i * 3 + 2] = s.z;
      phase[i] = Math.random() * 6.28;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffc45a,
      size: 0.3,
      map: foodTexture(),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.plankton = new THREE.Points(geo, mat);
    this.plankton.frustumCulled = false;
    this.planktonCount = n;
    this.planktonBand = band;
    this.planktonPhase = phase;
    this.planktonBase = pos.slice();
    // only a part of the swarm is alive at one time; the cycle moves this count
    this.planktonVisible = Math.max(40, Math.round(n * this.bloom));
    geo.setDrawRange(0, this.planktonVisible);
    this.scene.add(this.plankton);
  }

  /* the cycle: plankton swarms and plant litter grow, rot, and grow again */
  updateFoodCycle(dt) {
    const seg = CYCLE[this.foodStage];
    this.foodT += dt;
    if (this.foodT >= seg.sec) {
      this.foodT -= seg.sec;
      this.foodStage = (this.foodStage + 1) % CYCLE.length;
      this.note = NOTE[CYCLE[this.foodStage].id];
    }
    const now = CYCLE[this.foodStage];
    const p = clamp(this.foodT / now.sec, 0, 1);
    const s = p * p * (3 - 2 * p);
    this.bloom = now.from + (now.to - now.from) * s;

    const vis = Math.max(40, Math.round(this.planktonCount * this.bloom));
    if (vis !== this.planktonVisible) {
      this.planktonVisible = vis;
      this.plankton.geometry.setDrawRange(0, vis);
    }
  }

  /* a message for the player when the cycle turns over */
  takeNote() {
    const n = this.note;
    this.note = null;
    return n;
  }

  /* --------------------------------------------------------- plant debris */
  /* dead leaves and broken weed, drifting down. A fish can eat them. */
  buildDebris() {
    const n = this.quality === 'low' ? 48 : Math.round(110 * FOOD_AMOUNT);
    const pos = new Float32Array(n * 3);
    // each leaf rots after a while, then a new one can grow somewhere else
    this.debrisTtl = new Float32Array(n);
    this.debrisWait = new Float32Array(n);
    this.debrisShown = new Uint8Array(n);
    this.debrisLive = n;
    this.debrisMin = Math.round(n * 0.2);
    for (let i = 0; i < n; i++) {
      this.respawnDebris(i, pos, true);
      this.debrisTtl[i] = rand(16, 34);
      this.debrisShown[i] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xd9b878,
      size: 0.24,
      map: leafTexture(),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.debris = new THREE.Points(geo, mat);
    this.debris.frustumCulled = false;
    this.debrisCount = n;
    this.scene.add(this.debris);
  }

  respawnDebris(i, arr, init = false) {
    const p = this.place;
    let x;
    let z;
    if (p.id === 'tank') {
      x = (Math.random() * 2 - 1) * 10;
      z = (Math.random() * 2 - 1) * 6;
    } else if (Math.random() < 0.25) {
      // a smaller share of the debris floats where a fish starts out
      const a = Math.random() * 6.28;
      const r = 6 + Math.random() * 34;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    } else {
      [x, z] = spotIn(p, 4);
    }
    const s = wetSpot(p, x, z, 4);
    const base = floorAt(s.x, s.z);
    arr[i * 3] = s.x;
    arr[i * 3 + 1] = swimHeight(base, 0.3, init ? 6 : 3.5);
    arr[i * 3 + 2] = s.z;
  }

  updateDebris(dt, time) {
    const arr = this.debris.geometry.attributes.position.array;
    for (let i = 0; i < this.debrisCount; i++) {
      // a rotted leaf waits under the sand until the next bloom
      if (!this.debrisShown[i]) {
        this.debrisWait[i] -= dt;
        // litter comes back with the bloom, and a few leaves always float
        if (this.debrisWait[i] <= 0 && (this.bloom > 0.35 || this.debrisLive < this.debrisMin)) {
          this.respawnDebris(i, arr);
          this.debrisTtl[i] = rand(16, 34);
          this.debrisShown[i] = 1;
          this.debrisLive++;
        }
        continue;
      }

      arr[i * 3] += Math.sin(time * 0.6 + i) * dt * 0.12;
      arr[i * 3 + 1] -= dt * (0.05 + (i % 3) * 0.04);
      arr[i * 3 + 2] += Math.cos(time * 0.5 + i * 1.7) * dt * 0.12;

      // on the bottom it rots twice as fast, then it is gone
      const fl = floorAt(arr[i * 3], arr[i * 3 + 2]) + 0.25;
      const onFloor = arr[i * 3 + 1] < fl;
      if (onFloor) arr[i * 3 + 1] = fl;
      this.debrisTtl[i] -= dt * (onFloor ? 2.4 : 1);

      if (this.debrisTtl[i] <= 0) {
        this.debrisShown[i] = 0;
        this.debrisWait[i] = rand(8, 26) * (1 + (1 - this.bloom) * 2);
        arr[i * 3 + 1] = -9999;
        this.debrisLive--;
      }
    }
    this.debris.geometry.attributes.position.needsUpdate = true;
  }

  /* -------------------------------------------------------------- schools */
  buildSchools() {
    const pool = this.place.species && this.place.species.length ? this.place.species : SPECIES;
    let count = this.quality === 'low' ? 5 : (this.place.schools ?? (this.place.id === 'tank' ? 5 : 8));
    if (this.foodBoost) count += 2;
    count = Math.max(2, Math.round(count * FOOD_AMOUNT));
    const style = this.predator ? this.predator.style : null;
    const mob = this.predator ? this.predator.mobility : 'cruise';
    for (let i = 0; i < count; i++) {
      const look = pool[i % pool.length];
      const design = { ...look, finSize: 0.95, eyeSize: look.eyeSize ?? 1 };
      // Predator rounds after the first restyle every school: new colours,
      // fins, tails, patterns and body shapes, so each round looks new
      if (style && this.predator.styleId > 0) {
        const rd = this.predator.round || 1;
        const pick = (arr) => arr[(i + rd) % arr.length];
        design.back = pick(style.backs);
        design.belly = pick(style.bellies);
        design.accent = pick(style.accents);
        if (style.tail) design.tail = style.tail[(i + rd) % style.tail.length];
        if (style.pattern !== undefined) design.pattern = style.pattern;
        if (style.body !== undefined) design.body = style.body;
        if (style.finSize) design.finSize = style.finSize * (0.92 + ((i * 3 + rd) % 4) * 0.04);
        const sizeK = 0.9 + ((i * 7 + rd) % 5) * 0.06;
        design.length = Math.min(1.45, look.length * (style.lengthMul || 1) * sizeK);
        if (style.girthMul) design.girth = (look.girth ?? 0.9) * style.girthMul;
        if (style.glow !== undefined) design.glow = style.glow;
      }
      const n = 5 + Math.floor(Math.random() * 4);
      const group = new THREE.Group();
      this.scene.add(group);
      const members = [];
      for (let j = 0; j < n; j++) {
        const fish = createFish(design, { detailed: false });
        fish.scale.setScalar(design.length / 2);
        fish.traverse((o) => { if (o.isMesh) o.castShadow = true; });
        group.add(fish);
        members.push({
          fish,
          pos: new THREE.Vector3(),
          vel: new THREE.Vector3(rand(-1, 1), 0, rand(-1, 1)),
          off: new THREE.Vector3(rand(-2.6, 2.6), rand(-0.8, 1.0), rand(-2.6, 2.6)),
          phase: Math.random() * 6.28,
          alive: true,
        });
      }
      const [hx, hz] = spotIn(this.place, this.place.id === 'tank' ? 2 : 6);
      const home = new THREE.Vector3(hx, 0, hz);
      // keep the shoal under the surface, also in the shallow places
      home.y = Math.max(floorAt(hx, hz) + 1.2, Math.min(floorAt(hx, hz) + rand(1.8, Math.min(7, (this.place.depth ?? 20) * 0.6)), -2.2));
      for (const m of members) m.pos.copy(home).add(m.off);
      this.schools.push({
        design,
        group,
        members,
        home,
        centre: home.clone(),
        radius: this.place.id === 'tank' ? rand(2.5, 5) : rand(11, 20),
        speed: rand(0.8, 1.4),
        turn: rand(1.6, 2.6),
        t: Math.random() * 20,
        fright: 0,
        yawDir: Math.random() * 6.28,
        mobility: mob,
        mobPh: Math.random() * 6.28,
      });
    }
  }

  /* ------------------------------------------------------------- hunters */
  buildHunters() {
    // a place that lists no hunters has none: the pond and the tank stay quiet.
    // In later Predator rounds big hunters come in, also to quiet places.
    const pred = this.predator;
    let looks = Array.isArray(this.place.hunters) ? this.place.hunters : HUNTERS;
    if (pred && !looks.length) looks = HUNTERS;
    if (!this.huntersOn || !looks.length) return;
    const n = Math.max(0, Math.min(this.maxHunters, 8));
    if (!n) return;
    const baseMul = pred ? Math.min(1.85, 1 + 0.09 * Math.max(0, pred.round - 2)) : 1;
    // the swim starts here (same spot as Player.reset), so the pack starts a
    // short swim away and not a hundred metres off
    const sz = this.place.id === 'river' ? 42 : this.place.id === 'tank' ? 2 : 22;
    const sy = this.place.id === 'tank' ? -2.4 : floorAt(0, sz) * 0.55;
    for (let i = 0; i < n; i++) {
      const look = looks[(i + (pred ? pred.round : 0)) % looks.length];
      const lookLen = look.length * baseMul;
      const fish = createFish({ ...look, finSize: 1.05, eyeSize: look.eyeSize ?? 1 }, { detailed: true, outline: true });
      const ink = fish.userData.outlineMat;
      fish.traverse((o) => {
        if (o.isMesh) o.castShadow = o.material !== ink;
      });
      fish.scale.setScalar(lookLen / 2);
      this.scene.add(fish);
      const a = (i / n) * 6.28 + rand(-0.5, 0.5);
      const r = rand(20, 34);
      const pos = new THREE.Vector3(Math.cos(a) * r, 0, sz + Math.sin(a) * r);
      clampToPlace(this.place, pos, 6);
      const fl = floorAt(pos.x, pos.z) + 1.5;
      pos.y = Math.max(fl, Math.min(-2.4, sy + rand(-1.5, 1.5)));
      fish.position.copy(pos);
      this.hunters.push({
        fish,
        look,
        pos,
        vel: new THREE.Vector3(rand(-1, 1), 0, rand(-1, 1)),
        home: new THREE.Vector3(pos.x, pos.y, pos.z),
        size: lookLen,
        baseSize: lookLen,
        state: 'patrol',
        cool: rand(1, 4),
        t: Math.random() * 10,
        alive: true,
        lungeT: 0,
        slot: i,
        // Growth mode always starts with a mix: every other hunter is a runt
        ratio: this.mixHunters ? (i % 2 === 0 ? rand(0.6, 0.78) : rand(1.28, 1.5)) : pred ? pred.hunterRatio : 1.35,
        respawn: rand(9, 16),
        deadT: 0,
      });
    }
  }

  /* How big a hunter stays next to the player. Growth mode mixes runts
     (0.55 to 0.8 of the player: food once the player is bigger) with big
     hunters (1.25 to 1.5 of the player: always a danger). */
  hunterRatio() {
    if (!this.mixHunters) return 1.35;
    return Math.random() < 0.45 ? rand(0.55, 0.8) : rand(1.25, 1.5);
  }

  /* ------------------------------------------------------------- big life */
  /* Harmless giants and oddities: whales, dolphins and a turtle in the deep,
     crabs in the river. They never hunt and cannot be eaten. */
  buildBigLife() {
    this.bigLife = [];
    const cfg = this.place.bigLife;
    if (!cfg) return;
    const low = this.quality === 'low';
    const whales = low ? Math.min(1, cfg.whales ?? 0) : (cfg.whales ?? 0);
    const dolphins = low ? Math.min(3, cfg.dolphins ?? 0) : (cfg.dolphins ?? 0);
    const turtles = cfg.turtles ?? 0;
    const crabs = low ? Math.round((cfg.crabs ?? 0) * 0.6) : (cfg.crabs ?? 0);
    const boundR = this.place.bounds.r ?? 110;

    for (let i = 0; i < whales; i++) {
      const g = new THREE.Group();
      const skin = new THREE.MeshStandardMaterial({ color: i === 0 ? 0x4a6f8a : 0x3f5a72, roughness: 0.62, metalness: 0.04 });
      const pale = new THREE.MeshStandardMaterial({ color: 0xb8d4e0, roughness: 0.7 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x0a1218, roughness: 0.4 });
      const body = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), skin);
      body.scale.set(5.4, 1.95, 1.7);
      g.add(body);
      const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), pale);
      belly.scale.set(4.9, 1.35, 1.45);
      belly.position.set(0.3, -0.55, 0);
      g.add(belly);
      const head = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), skin);
      head.scale.set(1.8, 1.5, 1.5);
      head.position.set(4.0, 0.12, 0);
      g.add(head);
      // the tail is a small group, so it can sway on its own
      const tail = new THREE.Group();
      tail.position.set(-4.2, 0, 0);
      const stock = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.4, 2.6, 10), skin);
      stock.rotation.z = Math.PI / 2;
      stock.position.x = -1.2;
      tail.add(stock);
      for (const s of [-1, 1]) {
        const fluke = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), skin);
        fluke.scale.set(1.1, 0.13, 1.0);
        fluke.position.set(-2.55, 0.02, s * 1.0);
        fluke.rotation.y = s * 0.35;
        tail.add(fluke);
      }
      g.add(tail);
      for (const s of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), skin);
        fin.scale.set(1.35, 0.16, 0.62);
        fin.position.set(1.7, -1.05, s * 1.7);
        fin.rotation.x = s * 0.45;
        g.add(fin);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), dark);
        eye.position.set(4.05, 0.15, s * 1.32);
        g.add(eye);
      }
      const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.1, 8), skin);
      dorsal.position.set(-1.2, 1.9, 0);
      dorsal.rotation.z = -0.35;
      g.add(dorsal);
      this.scene.add(g);
      this.bigLife.push({
        type: 'whale',
        group: g,
        tail,
        a0: rand(0, 6.28),
        r: rand(32, Math.min(78, boundR - 14)),
        depth: rand(-34, -20),
        speed: rand(0.028, 0.045) * (i % 2 ? -1 : 1),
        phase: rand(0, 6.28),
      });
    }

    if (dolphins > 0) {
      // one pod: a shared wide loop, with each dolphin a little apart
      const podA = rand(0, 6.28);
      const podR = rand(34, Math.min(60, boundR - 14));
      const podSpeed = rand(0.085, 0.11);
      for (let i = 0; i < dolphins; i++) {
        const g = new THREE.Group();
        const skin = new THREE.MeshStandardMaterial({ color: i % 2 ? 0x5a7f96 : 0x4f748c, roughness: 0.55, metalness: 0.05 });
        const pale = new THREE.MeshStandardMaterial({ color: 0xd8e8f0, roughness: 0.65 });
        const dark = new THREE.MeshStandardMaterial({ color: 0x08121a, roughness: 0.4 });
        const body = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), skin);
        body.scale.set(1.15, 0.33, 0.3);
        g.add(body);
        const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), pale);
        belly.scale.set(1.0, 0.22, 0.26);
        belly.position.set(0.1, -0.14, 0);
        g.add(belly);
        const snout = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.62, 8), skin);
        snout.rotation.z = -Math.PI / 2;
        snout.position.set(1.36, -0.04, 0);
        g.add(snout);
        const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.5, 6), skin);
        dorsal.position.set(-0.05, 0.45, 0);
        dorsal.rotation.z = -0.5;
        g.add(dorsal);
        for (const s of [-1, 1]) {
          const fluke = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), skin);
          fluke.scale.set(0.3, 0.05, 0.26);
          fluke.position.set(-1.15, 0, s * 0.16);
          fluke.rotation.y = s * 0.5;
          g.add(fluke);
          const pec = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), skin);
          pec.scale.set(0.26, 0.05, 0.2);
          pec.position.set(0.35, -0.28, s * 0.42);
          pec.rotation.x = s * 0.6;
          g.add(pec);
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 5), dark);
          eye.position.set(0.95, 0.05, s * 0.24);
          g.add(eye);
        }
        this.scene.add(g);
        this.bigLife.push({
          type: 'dolphin',
          group: g,
          a0: podA + i * 0.32,
          r: podR + rand(-2.5, 2.5),
          depth: rand(-2.5, -1.9),
          speed: podSpeed,
          phase: i * 1.35 + rand(-0.25, 0.25),
          leap: i % 2 ? 1 : 0.75,
        });
      }
    }

    for (let i = 0; i < turtles; i++) {
      const g = new THREE.Group();
      const shellMat = new THREE.MeshStandardMaterial({ color: 0x55633a, roughness: 0.8 });
      const shellLight = new THREE.MeshStandardMaterial({ color: 0x8a8a52, roughness: 0.8 });
      const skin = new THREE.MeshStandardMaterial({ color: 0x7a8458, roughness: 0.7 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x0a0f0a, roughness: 0.4 });
      const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), shellMat);
      shell.scale.set(0.85, 0.34, 0.68);
      g.add(shell);
      for (const [sx, sz] of [[0, 0], [0.35, 0.28], [0.35, -0.28], [-0.35, 0], [0, 0.4], [0, -0.4]]) {
        const plate = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), shellLight);
        plate.scale.set(1.15, 0.25, 1.0);
        plate.position.set(sx, 0.27, sz);
        g.add(plate);
      }
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.35, 8), skin);
      neck.rotation.z = -Math.PI / 2;
      neck.position.set(0.95, 0.02, 0);
      g.add(neck);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), skin);
      head.scale.set(1.25, 0.95, 0.9);
      head.position.set(1.28, 0.04, 0);
      g.add(head);
      for (const s of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 5), dark);
        eye.position.set(1.4, 0.12, s * 0.13);
        g.add(eye);
      }
      const flippers = [];
      for (const [fx, fz, big] of [[0.5, 0.7, 1], [0.5, -0.7, 1], [-0.55, 0.55, 0.7], [-0.55, -0.55, 0.7]]) {
        const pivot = new THREE.Group();
        pivot.position.set(fx, -0.02, fz);
        const flip = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), skin);
        flip.scale.set(0.42 * big, 0.07, 0.22);
        flip.position.set(0, 0, Math.sign(fz) * 0.4 * big);
        pivot.add(flip);
        g.add(pivot);
        flippers.push({ pivot, side: Math.sign(fz) });
      }
      this.scene.add(g);
      this.bigLife.push({
        type: 'turtle',
        group: g,
        flippers,
        a0: rand(0, 6.28),
        r: rand(26, Math.min(58, boundR - 14)),
        depth: rand(-20, -9),
        speed: rand(0.035, 0.05),
        phase: rand(0, 6.28),
      });
    }

    const bounds = this.place.bounds;
    if (crabs > 0 && bounds.type === 'river') {
      for (let i = 0; i < crabs; i++) {
        const g = new THREE.Group();
        const shellMat = new THREE.MeshStandardMaterial({ color: i % 3 === 0 ? 0xb5542a : i % 3 === 1 ? 0x9a4a30 : 0xc06a3a, roughness: 0.6, metalness: 0.15 });
        const dark = new THREE.MeshStandardMaterial({ color: 0x0a0f0a, roughness: 0.4 });
        const body = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), shellMat);
        body.scale.set(0.3, 0.13, 0.24);
        body.position.y = 0.16;
        g.add(body);
        for (const s of [-1, 1]) {
          for (let k = 0; k < 3; k++) {
            const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.015, 0.35, 4), shellMat);
            leg.position.set((k - 1) * 0.16, 0.1, s * 0.26);
            leg.rotation.x = s * 0.9;
            g.add(leg);
          }
          const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.26, 5), shellMat);
          arm.position.set(0.28, 0.16, s * 0.2);
          arm.rotation.z = -0.9;
          arm.rotation.x = s * 0.35;
          g.add(arm);
          const claw = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), shellMat);
          claw.scale.set(0.11, 0.07, 0.09);
          claw.position.set(0.4, 0.23, s * 0.27);
          g.add(claw);
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 5), dark);
          eye.position.set(0.24, 0.32, s * 0.09);
          g.add(eye);
        }
        const side = i % 2 ? 1 : -1;
        const bankX = side * Math.max(1.5, bounds.half - 2.4 - rand(0, 2.2));
        const z0 = rand(-bounds.len * 0.78, bounds.len * 0.78);
        this.scene.add(g);
        this.bigLife.push({
          type: 'crab',
          group: g,
          x: bankX,
          z: z0,
          speed: rand(0.18, 0.34) * (Math.random() < 0.5 ? -1 : 1),
          phase: rand(0, 6.28),
          clutch: rand(0, 6.28),
        });
      }
    }
  }

  /* ------------------------------------------------------------- raiders */
  /* Attackers that strike from above the water: a heron over the lake and a
     bear on the river bank. They only attack when hunting is on. */
  buildRaiders() {
    this.raiders = [];
    const cfg = this.place.raiders;
    if (!cfg) return;
    const low = this.quality === 'low';
    const birds = low ? Math.min(1, cfg.birds ?? 0) : (cfg.birds ?? 0);
    const bears = cfg.bears ?? 0;

    for (let i = 0; i < birds; i++) {
      const g = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({ color: i % 2 ? 0xe8eef2 : 0x9fb0b8, roughness: 0.75 });
      const wingMat = new THREE.MeshStandardMaterial({ color: 0xd8e2e8, roughness: 0.8, side: THREE.DoubleSide });
      const beakMat = new THREE.MeshStandardMaterial({ color: 0xe8a03a, roughness: 0.6 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x0a0f12, roughness: 0.4 });
      const torso = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), bodyMat);
      torso.scale.set(0.52, 0.2, 0.22);
      g.add(torso);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.5, 6), bodyMat);
      neck.position.set(0.52, 0.16, 0);
      neck.rotation.z = -0.55;
      g.add(neck);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 8, 6), bodyMat);
      head.position.set(0.76, 0.34, 0);
      g.add(head);
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.38, 6), beakMat);
      beak.rotation.z = -Math.PI / 2;
      beak.position.set(1.0, 0.32, 0);
      g.add(beak);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 6, 5), dark);
      eye.position.set(0.81, 0.37, 0.095);
      g.add(eye);
      const wings = [];
      for (const s of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(0.05, 0.12, s * 0.18);
        const wing = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), wingMat);
        wing.scale.set(0.3, 0.035, 0.75);
        wing.position.z = s * 0.62;
        pivot.add(wing);
        g.add(pivot);
        wings.push({ pivot, side: s });
      }
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.36, 6), bodyMat);
      tail.rotation.z = Math.PI / 2;
      tail.position.set(-0.64, 0.02, 0);
      g.add(tail);
      this.scene.add(g);
      this.raiders.push({
        type: 'bird',
        group: g,
        wings,
        state: 'circle',
        cool: rand(2, 6),
        swoopT: 0,
        t: rand(0, 6),
        ang: rand(0, 6.28),
        orbit: rand(13, 20),
        alt: rand(6.5, 9),
        speed: rand(5.5, 7),
      });
    }

    for (let i = 0; i < bears; i++) {
      const g = new THREE.Group();
      const fur = new THREE.MeshStandardMaterial({ color: 0x5d4026, roughness: 0.92 });
      const furLight = new THREE.MeshStandardMaterial({ color: 0x8a6a44, roughness: 0.9 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x0a0806, roughness: 0.4 });
      const body = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), fur);
      body.scale.set(0.95, 0.72, 0.62);
      body.position.set(0, 1.35, 0);
      g.add(body);
      for (const s of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), fur);
        leg.scale.set(0.32, 0.5, 0.28);
        leg.position.set(-0.45, 0.5, s * 0.34);
        g.add(leg);
        const ear = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), fur);
        ear.position.set(0.68, 2.32, s * 0.28);
        g.add(ear);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.042, 6, 5), dark);
        eye.position.set(1.16, 2.06, s * 0.2);
        g.add(eye);
      }
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.44, 12, 9), fur);
      head.position.set(0.86, 1.95, 0);
      g.add(head);
      const snout = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), furLight);
      snout.scale.set(0.3, 0.24, 0.26);
      snout.position.set(1.24, 1.86, 0);
      g.add(snout);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), dark);
      nose.position.set(1.5, 1.9, 0);
      g.add(nose);
      const paws = [];
      for (const s of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(0.6, 1.6, s * 0.38);
        const paw = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), fur);
        paw.scale.set(0.23, 0.52, 0.19);
        paw.position.set(0.24, -0.34, 0);
        pivot.add(paw);
        pivot.rotation.z = -0.15;
        g.add(pivot);
        paws.push(pivot);
      }
      const b = this.place.bounds;
      const bx = b.half - 0.8;
      const bz = rand(-b.len * 0.4, b.len * 0.4);
      // the bear stands on the bank and looks across the water, toward -x
      g.rotation.y = Math.PI;
      g.position.set(bx, floorAt(bx, bz), bz);
      this.scene.add(g);
      this.raiders.push({
        type: 'bear',
        group: g,
        paws,
        bx,
        bz,
        state: 'watch',
        cool: rand(1, 3),
        swipeT: 0,
        hitDone: false,
        t: rand(0, 6),
      });
    }
  }

  /* ------------------------------------------------------------- jellies */
  buildJellies() {
    const bellMat = new THREE.MeshStandardMaterial({
      color: 0xffb0e4,
      emissive: 0xff58c8,
      emissiveIntensity: 0.9,
      roughness: 0.35,
      metalness: 0,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    const tentMat = new THREE.MeshStandardMaterial({
      color: 0xffd0f2,
      emissive: 0xff7ad8,
      emissiveIntensity: 0.5,
      roughness: 0.5,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });

    const count = Math.round((this.place.jellies ?? 0) * FOOD_AMOUNT);
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const bell = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), bellMat);
      g.add(bell);
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2;
        const len = rand(1.2, 2.4);
        const tent = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.02, len, 4, 3), tentMat);
        tent.position.set(Math.cos(a) * 0.32, -len * 0.5 - 0.2, Math.sin(a) * 0.32);
        tent.rotation.z = Math.cos(a) * 0.14;
        tent.rotation.x = Math.sin(a) * 0.14;
        g.add(tent);
      }
      const [x, z] = spotIn(this.place, 4);
      const base = floorAt(x, z) + rand(1.6, Math.min(10, (this.place.depth ?? 20) * 0.7));
      g.position.set(x, base, z);
      g.scale.setScalar(rand(0.7, 1.3));
      this.scene.add(g);
      this.jellies.push({
        group: g,
        pos: g.position,
        base,
        ph: Math.random() * 6.28,
        rate: rand(0.5, 0.9),
        drift: new THREE.Vector3(rand(-0.2, 0.2), 0, rand(-0.2, 0.2)),
        alive: true,
      });
    }
  }

  /* --------------------------------------------------------------- update */
  update(dt, time, player, cameraPos) {
    this.playerHit = false;
    this.updateFoodCycle(dt);
    this.updatePlankton(dt, time);
    this.updateDebris(dt, time);
    this.updateSchools(dt, time, player);
    this.updateHunters(dt, time, player);
    this.updateJellies(dt, time);
    this.updateBigLife(dt, time);
    this.updateRaiders(dt, time, player);
    // an eye shows only from its own side of the head, on every fish
    if (cameraPos) {
      for (const s of this.schools) {
        for (const m of s.members) if (m.alive) updateEyeVisibility(m.fish, cameraPos, dt);
      }
      for (const h of this.hunters) if (h.alive) updateEyeVisibility(h.fish, cameraPos, dt);
    }
  }

  updatePlankton(dt, time) {
    const arr = this.plankton.geometry.attributes.position.array;
    const base = this.planktonBase;
    const ph = this.planktonPhase;
    for (let i = 0; i < this.planktonCount; i++) {
      const s = Math.sin(time * 0.5 + ph[i]);
      const c = Math.cos(time * 0.37 + ph[i] * 1.7);
      arr[i * 3] = base[i * 3] + c * 0.35;
      arr[i * 3 + 1] = base[i * 3 + 1] + s * 0.3;
      arr[i * 3 + 2] = base[i * 3 + 2] + s * 0.28;
    }
    this.plankton.geometry.attributes.position.needsUpdate = true;
  }

  updateSchools(dt, time, player) {
    for (const s of this.schools) {
      s.t += dt;

      // a fish that gets eaten comes back after a while, so the sea stays full
      for (const m of s.members) {
        if (m.alive) continue;
        m.deadT = (m.deadT || 0) + dt;
        if (m.deadT > 16 + (1 - this.bloom) * 34 && this.bloom > 0.25) {
          const [rx, rz] = spotIn(this.place, 10);
          m.pos.set(rx, floorAt(rx, rz) + rand(2, 6), rz);
          m.alive = true;
          m.deadT = 0;
          m.fish.visible = true;
        }
      }

      // how this school moves: steady cruisers, quick darters, weavers that
      // rise and fall, wide slow gliders, or hoverers that hug the floor
      const mob = s.mobility || 'cruise';
      const burst = mob === 'dart' ? Math.pow(Math.max(0, Math.sin(s.t * 1.7 + (s.mobPh || 0))), 2) : 0;
      let rate = 0.09 * s.speed;
      let rad = s.radius * 0.55;
      let ampY = 1.4;
      let cyc = 0.22;
      if (mob === 'dart') rate *= 0.3 + 3.4 * burst;
      else if (mob === 'glide') { rate *= 0.5; rad *= 1.3; ampY = 0.6; cyc = 0.12; }
      else if (mob === 'weave') { rate *= 1.25; rad *= 0.8; ampY = 3.4; cyc = 0.62; }
      else if (mob === 'hover') { rate *= 0.6; rad *= 0.55; ampY = 0.45; cyc = 0.45; }
      s.mobA = (s.mobA ?? s.t * 0.09 * s.speed) + dt * rate;
      const a = s.mobA;
      let goalX = s.home.x + Math.cos(a) * rad;
      let goalZ = s.home.z + Math.sin(a * 1.13) * rad;
      let goalY = s.home.y + Math.sin(s.t * cyc) * ampY;
      if (mob === 'weave') {
        goalX += Math.cos(a * 2.7) * rad * 0.35;
        goalZ += Math.sin(a * 3.3) * rad * 0.35;
      } else if (mob === 'hover') {
        goalY = floorAt(goalX, goalZ) + 1.5 + Math.sin(s.t * 0.7 + (s.mobPh || 0)) * 0.45;
      }

      // is anything hunting them?
      let threat = null;
      let threatD = 1e9;
      for (const h of this.hunters) {
        if (!h.alive) continue;
        const d = h.pos.distanceTo(s.centre);
        if (d < 14 && d < threatD) {
          threatD = d;
          threat = h.pos;
        }
      }
      const pd = player.pos.distanceTo(s.centre);
      const nearR = mob === 'dart' ? 11 : mob === 'glide' ? 7 : 8;
      const playerNear = pd < nearR && player.size > s.design.length * 0.8;
      if (playerNear) {
        threat = player.pos;
        threatD = pd;
      }
      const scared = !!threat;
      s.fright += ((scared ? 1 : 0) - s.fright) * Math.min(1, dt * 2.2);

      let cx = 0;
      let cy = 0;
      let cz = 0;
      let alive = 0;
      for (const m of s.members) {
        if (!m.alive) continue;
        cx += m.pos.x;
        cy += m.pos.y;
        cz += m.pos.z;
        alive++;
      }
      if (alive === 0) continue;
      s.centre.set(cx / alive, cy / alive, cz / alive);

      for (const m of s.members) {
        if (!m.alive) continue;

        _v.set(goalX + m.off.x, goalY + m.off.y, goalZ + m.off.z).sub(m.pos);
        const dist = _v.length();
        _v.multiplyScalar(1 / Math.max(0.001, dist));

        // separation, so the school keeps its gaps
        _v2.set(0, 0, 0);
        for (const o of s.members) {
          if (o === m || !o.alive) continue;
          const dx = m.pos.x - o.pos.x;
          const dy = m.pos.y - o.pos.y;
          const dz = m.pos.z - o.pos.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < 1.8 && d2 > 1e-5) {
            const k = (1.8 - d2) / 1.8;
            _v2.x += dx * k;
            _v2.y += dy * k;
            _v2.z += dz * k;
          }
        }
        _v2.multiplyScalar(1.9);

        // run from the threat, and swim faster while doing it
        let speed = s.design.length * 2.6 + 0.35;
        if (mob === 'dart') speed *= 0.75 + 1.7 * burst;
        else if (mob === 'glide') speed *= 0.8;
        else if (mob === 'weave') speed *= 1.12;
        else if (mob === 'hover') speed *= 0.65;
        if (threat) {
          _axis.subVectors(m.pos, threat);
          const td = _axis.length();
          if (td < 18) {
            _axis.multiplyScalar(1 / Math.max(0.001, td));
            _v2.addScaledVector(_axis, (18 - td) * 0.16);
            speed *= 1 + s.fright * 1.1;
          }
        }

        _v2.addScaledVector(_v, 1.2);

        // never swim into the sand
        const ahead = 2.2;
        const fx = m.pos.x + _v2.x * ahead;
        const fz = m.pos.z + _v2.z * ahead;
        const floor = floorAt(fx, fz);
        if (m.pos.y < floor + 1.6) _v2.y += (floor + 1.6 - m.pos.y) * 0.8;
        if (m.pos.y > -1.6) _v2.y -= (m.pos.y + 1.6) * 0.6;

        // turn the nose toward the new direction, at a fish's turn rate
        const desired = _v2.lengthSq() > 1e-6 ? _v2.normalize() : _v.set(0, 0, -1);
        const cur = _cur.copy(m.vel);
        if (cur.lengthSq() > 1e-6) cur.normalize();
        else cur.copy(desired);
        const ang = cur.angleTo(desired);
        const maxA = s.turn * dt;
        if (ang > maxA) {
          _axis.crossVectors(cur, desired);
          if (_axis.lengthSq() < 1e-8) _axis.set(0, 1, 0);
          _axis.normalize();
          cur.applyAxisAngle(_axis, maxA);
        } else {
          cur.lerp(desired, 0.5).normalize();
        }
        const targetSpeed = speed * (0.85 + Math.min(1, s.fright) * 0.5);
        m.vel.copy(cur).multiplyScalar(targetSpeed);
        m.pos.addScaledVector(m.vel, dt);

        // a hard floor
        const fl = floorAt(m.pos.x, m.pos.z) + 0.35;
        if (m.pos.y < fl) {
          m.pos.y = fl;
          m.vel.y = Math.abs(m.vel.y) * 0.3 + 0.1;
        }

        // face the way it swims and stay upright: no roll
        uprightQuat(_q, cur);
        m.fish.quaternion.slerp(_q, 1 - Math.exp(-6 * dt));
        m.fish.position.copy(m.pos);

        const sp = m.vel.length();
        const u = m.fish.userData.bodyMat.userData.u;
        u.uSwimSpeed.value = 0;
        u.uPhase.value = m.phase + s.t * (1.2 + sp * 1.8);
        u.uWiggle.value = 0.11 + Math.min(0.1, sp * 0.03);
        m.fish.userData.finMat.userData.u.uPhase.value = u.uPhase.value;
        m.fish.userData.finMat.userData.u.uWiggle.value = u.uWiggle.value;
        m.fish.userData.finMat.userData.u.uSwimSpeed.value = 0;
      }
    }
  }

  /* the fish is out of sight: every hunter gives up for a while */
  calmFor(sec) {
    this.calm = Math.max(this.calm, sec);
    for (const h of this.hunters) {
      if (!h.alive) continue;
      h.state = 'veer';
      h.cool = Math.max(h.cool, sec);
    }
  }

  updateHunters(dt, time, player) {
    this.calm = Math.max(0, this.calm - dt);
    // only two of the pack hunt at one time; the rest keep patrol
    let chasing = 0;
    for (const h of this.hunters) {
      if (h.alive && (h.state === 'stalk' || h.state === 'lunge')) chasing++;
    }
    for (const h of this.hunters) {
      if (!h.alive) {
        // an eaten hunter comes back a swim away, as a runt or a big hunter
        if (this.eatHunters) {
          h.deadT = (h.deadT || 0) + dt;
          if (h.deadT > (h.respawn || 12)) this.respawnHunter(h, player);
        }
        continue;
      }
      h.t += dt;
      h.cool = Math.max(0, h.cool - dt);

      // a hunter grows with the player, all the way up the ladder. Big ones
      // stay a little bigger than the player; runts stay smaller and are food.
      const want = Math.max(h.baseSize, player.size * (h.ratio ?? 1.35));
      if (Math.abs(want - h.size) > 0.002) {
        h.size += (want - h.size) * Math.min(1, dt * 0.4);
        h.fish.scale.setScalar(h.size / 2);
      }

      const d = h.pos.distanceTo(player.pos);
      const bigger = player.size > h.size * 0.92;

      if (this.calm > 0 && h.state !== 'veer') h.state = 'patrol';

      // a lunge lasts a few seconds at most: a fish that cannot catch you gives
      // up and swims off, and so does a hunter that is now smaller than you
      if (h.state === 'lunge') {
        h.lungeT = (h.lungeT || 0) + dt;
        if (bigger || this.calm > 0 || d > 30 || h.lungeT > 6) {
          h.state = 'veer';
          h.cool = Math.max(h.cool, this.calm, rand(4, 7));
        }
      } else {
        const able = this.calm <= 0 && !bigger && h.cool <= 0 && d < 21;
        if (h.state === 'stalk') {
          // a hunter already on you may strike; it does not need a free slot
          if (!able || d > 28) h.state = 'patrol';
          else if (d < 9) {
            h.state = 'lunge';
            h.lungeT = 0;
          }
        } else if (h.state === 'patrol' && able && chasing < this.maxChasers) {
          chasing++;
          if (d < 9) {
            h.state = 'lunge';
            h.lungeT = 0;
          } else {
            h.state = 'stalk';
          }
        }
      }

      // a bigger hunter is a little faster, but not as much as its size grows
      let speed = (h.baseSize * 0.85 + 0.7) * Math.min(1.35, Math.max(1, h.size / h.baseSize)) * (this.hunterSpeed || 1);
      if (bigger) {
        // smaller than the player: run, do not hunt
        _v.copy(h.pos).sub(player.pos);
        if (_v.lengthSq() < 1e-6) _v.set(1, 0, 0);
        _v.normalize();
        speed *= 1.4;
      } else if (h.state === 'stalk') {
        _v.copy(player.pos).sub(h.pos).normalize();
        speed *= 1.15;
      } else if (h.state === 'lunge') {
        // aim a little ahead of the fish, then burst
        _v.copy(player.pos).addScaledVector(player.heading, player.speed * 0.35).sub(h.pos).normalize();
        speed *= 2.1;
        if (d < 0.9 + player.size * 0.45 + h.size * 0.35) {
          h.state = 'veer';
          h.cool = rand(7, 11);
          this.playerHit = true;
          this.hitDir.copy(h.pos).sub(player.pos).normalize();
        }
      } else if (h.state === 'veer') {
        _v.copy(h.pos).sub(player.pos).normalize();
        speed *= 1.3;
        if (h.cool <= 0) h.state = 'patrol';
      } else {
        // patrol a slow loop near home. The home drifts after the player, so
        // the pack keeps finding the fish as it travels through the place.
        _v2.set(player.pos.x - h.home.x, 0, player.pos.z - h.home.z);
        const hd = _v2.length();
        if (hd > 24) h.home.addScaledVector(_v2.multiplyScalar(1 / hd), Math.min(hd - 24, 2.2 * dt));
        const a = h.t * 0.16 + h.home.x * 0.01;
        _v.set(h.home.x + Math.cos(a) * 23 - h.pos.x, h.home.y + Math.sin(h.t * 0.2) * 2 - h.pos.y, h.home.z + Math.sin(a) * 23 - h.pos.z);
        if (_v.lengthSq() < 1e-4) _v.set(0, 0, 1);
        _v.normalize();
      }

      const cur = _cur.copy(h.vel);
      if (cur.lengthSq() > 1e-6) cur.normalize();
      else cur.copy(_v);
      const ang = cur.angleTo(_v);
      const maxA = (h.state === 'lunge' ? 2.2 : 1.3) * dt;
      if (ang > maxA) {
        _axis.crossVectors(cur, _v).normalize();
        if (_axis.lengthSq() < 1e-8) _axis.set(0, 1, 0);
        cur.applyAxisAngle(_axis, maxA);
      } else {
        cur.lerp(_v, 0.3).normalize();
      }
      h.vel.copy(cur).multiplyScalar(speed);
      h.pos.addScaledVector(h.vel, dt);

      const fl = floorAt(h.pos.x, h.pos.z) + h.size * 0.55;
      if (h.pos.y < fl) h.pos.y = fl;
      if (h.pos.y > -2.2) h.pos.y = -2.2;
      // the rocks are solid and the place has walls: a hunter swims around them
      const hr = Math.min(h.size * 0.28, 3);
      clampToPlace(this.place, h.pos, hr);
      if (this.world && this.world.resolve) this.world.resolve(h.pos, hr);

      h.fish.position.copy(h.pos);
      uprightQuat(_q, cur);
      h.fish.quaternion.slerp(_q, 1 - Math.exp(-4 * dt));
      const u = h.fish.userData.bodyMat.userData.u;
      u.uPhase.value += (1.4 + speed * 1.6) * dt;
      u.uWiggle.value = 0.12 + (h.state === 'lunge' ? 0.05 : 0);
      h.fish.userData.finMat.userData.u.uPhase.value = u.uPhase.value;
      h.fish.userData.finMat.userData.u.uWiggle.value = u.uWiggle.value;
    }
  }

  /* an eaten hunter returns a good swim away from the player */
  respawnHunter(h, player) {
    const b = this.place.bounds ?? {};
    const r = Math.max(18, Math.min((b.r ?? 60) * 0.7, 34));
    for (let k = 0; k < 10; k++) {
      const a = Math.random() * 6.283;
      _v.set(player.pos.x + Math.cos(a) * r, 0, player.pos.z + Math.sin(a) * r);
      clampToPlace(this.place, _v, 6);
      if (Math.hypot(_v.x - player.pos.x, _v.z - player.pos.z) > r * 0.6) break;
    }
    const fl = floorAt(_v.x, _v.z) + 1.8;
    _v.y = Math.max(fl, Math.min(-2.4, player.pos.y + rand(-5, 2)));
    h.pos.copy(_v);
    h.home.copy(_v);
    // the same slot keeps its part in the pack: runts come back as runts
    h.ratio = this.mixHunters ? (h.slot % 2 === 0 ? rand(0.6, 0.78) : rand(1.28, 1.5)) : this.predator ? this.predator.hunterRatio : 1.35;
    h.size = Math.max(h.baseSize, player.size * h.ratio);
    h.fish.scale.setScalar(h.size / 2);
    h.fish.position.copy(h.pos);
    h.vel.set(rand(-1, 1), 0, rand(-1, 1));
    h.state = 'patrol';
    h.cool = rand(3, 7);
    h.lungeT = 0;
    h.t = Math.random() * 10;
    h.alive = true;
    h.deadT = 0;
    h.fish.visible = true;
  }

  updateBigLife(dt, time) {
    for (const e of this.bigLife) {
      const g = e.group;
      if (e.type === 'whale') {
        const a = e.a0 + time * e.speed;
        g.position.set(Math.cos(a) * e.r, e.depth + Math.sin(time * 0.13 + e.phase) * 2.2, Math.sin(a) * e.r);
        const vx = -Math.sin(a) * e.speed;
        const vz = Math.cos(a) * e.speed;
        g.rotation.y = Math.atan2(-vz, vx);
        g.rotation.z = Math.sin(time * 0.3 + e.phase) * 0.06;
        e.tail.rotation.y = Math.sin(time * 0.9 + e.phase) * 0.22;
      } else if (e.type === 'dolphin') {
        const a = e.a0 + time * e.speed;
        const leap = Math.pow(Math.max(0, Math.sin(time * 0.85 + e.phase)), 1.6);
        g.position.set(Math.cos(a) * e.r, e.depth + leap * 1.5 * e.leap, Math.sin(a) * e.r);
        const vx = -Math.sin(a) * e.speed;
        const vz = Math.cos(a) * e.speed;
        g.rotation.y = Math.atan2(-vz, vx) + Math.sin(time * 0.85 + e.phase) * 0.05;
        g.rotation.z = -0.08 + leap * 0.42;
      } else if (e.type === 'turtle') {
        const a = e.a0 + time * e.speed;
        g.position.set(Math.cos(a) * e.r, e.depth + Math.sin(time * 0.1 + e.phase) * 1.8, Math.sin(a) * e.r);
        const vx = -Math.sin(a) * e.speed;
        const vz = Math.cos(a) * e.speed;
        g.rotation.y = Math.atan2(-vz, vx);
        const stroke = time * 1.4 + e.phase;
        for (const f of e.flippers) {
          f.pivot.rotation.x = Math.sin(stroke + (f.side > 0 ? 0 : Math.PI)) * 0.5 * f.side;
        }
      } else if (e.type === 'crab') {
        const bounds = this.place.bounds;
        e.z += e.speed * dt;
        const lim = bounds.len * 0.86;
        if (e.z > lim) {
          e.z = lim;
          e.speed = -Math.abs(e.speed);
        } else if (e.z < -lim) {
          e.z = -lim;
          e.speed = Math.abs(e.speed);
        }
        const x = e.x + Math.sin(time * 0.5 + e.phase) * 0.5;
        const y = floorAt(x, e.z) + 0.02 + Math.abs(Math.sin(time * 3 + e.clutch)) * 0.02;
        g.position.set(x, y, e.z);
        g.rotation.y = (e.speed > 0 ? -Math.PI / 2 : Math.PI / 2) + Math.sin(time * 2.4 + e.clutch) * 0.12;
      }
    }
  }

  updateRaiders(dt, time, player) {
    if (!this.raiders.length || !player) return;
    const p = player.pos;
    const active = this.huntersOn && this.calm <= 0;
    for (const r of this.raiders) {
      r.t += dt;
      r.cool = Math.max(0, r.cool - dt);

      if (r.type === 'bird') {
        const g = r.group;
        const fl = Math.sin(r.t * (r.state === 'circle' ? 7 : 3)) * (r.state === 'circle' ? 0.55 : 0.22);
        for (const w of r.wings) w.pivot.rotation.x = fl * w.side;

        if (r.state === 'circle') {
          // drift in a wide slow loop above the player
          r.ang += dt * 0.35 * (r.speed / 6);
          _ra.set(p.x + Math.cos(r.ang) * r.orbit, r.alt + Math.sin(r.t * 1.2) * 0.8, p.z + Math.sin(r.ang) * r.orbit);
          clampToPlace(this.place, _ra, 2);
          g.position.copy(_ra);
          g.rotation.y = Math.atan2(-Math.cos(r.ang), -Math.sin(r.ang));
          g.rotation.z = Math.sin(r.t * 1.6) * 0.12;
          // dive only when the player swims near the top of the water
          if (active && r.cool <= 0 && p.y > -4.0 && Math.hypot(p.x - g.position.x, p.z - g.position.z) < 22) {
            r.state = 'swoop';
            r.swoopT = 0;
            r.cool = 99;
          }
        } else if (r.state === 'swoop') {
          r.swoopT += dt;
          _rv.copy(p).sub(g.position);
          const d = _rv.length();
          if (d > 1e-4) _rv.multiplyScalar(1 / d);
          g.position.addScaledVector(_rv, Math.min(d, 17 * dt));
          g.rotation.y = Math.atan2(-_rv.z, _rv.x);
          g.rotation.z = -0.45;
          if (d < 1.2 + player.size * 0.3) {
            if (!this.playerHit) {
              this.playerHit = true;
              this.hitDir.copy(p).sub(g.position);
              if (this.hitDir.lengthSq() < 1e-6) this.hitDir.set(0, 1, 0);
              this.hitDir.normalize();
            }
            r.state = 'climb';
            r.cool = 8 + Math.random() * 6;
          } else if (r.swoopT > 4 || g.position.y < floorAt(g.position.x, g.position.z) + 0.4) {
            r.state = 'climb';
            r.cool = 5 + Math.random() * 4;
          }
        } else {
          // climb back up to the sky, then circle again
          g.position.y += dt * 9;
          g.rotation.z = 0.35;
          if (g.position.y > r.alt + 2) {
            r.state = 'circle';
            r.ang = Math.atan2(g.position.z - p.z, g.position.x - p.x);
          }
        }
      } else if (r.type === 'bear') {
        const g = r.group;
        // wade slowly along the bank, keeping level with the player
        const step = clamp(p.z - r.bz, -1.7 * dt, 1.7 * dt);
        r.bz += step;
        const lim = this.place.bounds.len * 0.86;
        r.bz = clamp(r.bz, -lim, lim);
        g.position.set(r.bx, floorAt(r.bx, r.bz) + (Math.abs(step) > 1e-4 ? Math.abs(Math.sin(r.t * 3)) * 0.04 : 0), r.bz);
        // the paws land a little way into the water, away from the bank
        _ra.set(r.bx - 1.0, g.position.y + 1.3, r.bz);
        const d = _ra.distanceTo(p);
        const reach = 4.8 + player.size * 0.4;
        if (r.state === 'watch') {
          for (const paw of r.paws) paw.rotation.z = -0.15 + Math.sin(r.t * 1.1) * 0.05;
          if (active && r.cool <= 0 && Math.abs(p.x - r.bx) < 6 && d < reach) {
            r.state = 'swipe';
            r.swipeT = 0;
            r.hitDone = false;
          }
        } else if (r.state === 'swipe') {
          r.swipeT += dt;
          const k = clamp(r.swipeT / 0.28, 0, 1);
          const swing = Math.sin(k * Math.PI);
          r.paws[0].rotation.z = -0.15 - swing * 1.15;
          r.paws[1].rotation.z = -0.15 - swing * 0.8;
          if (!r.hitDone && r.swipeT >= 0.2) {
            r.hitDone = true;
            if (active && d < reach + 1.2 && !this.playerHit) {
              this.playerHit = true;
              this.hitDir.copy(p).sub(_ra);
              if (this.hitDir.lengthSq() < 1e-6) this.hitDir.set(0, 1, 0);
              this.hitDir.normalize();
            }
            r.cool = 9 + Math.random() * 4;
          }
          if (r.swipeT > 0.9) {
            r.state = 'watch';
            for (const paw of r.paws) paw.rotation.z = -0.15;
          }
        }
      }
    }
  }

  updateJellies(dt, time) {
    for (const j of this.jellies) {
      if (!j.alive) {
        // an eaten jelly comes back with the bloom, like the fish do
        j.deadT = (j.deadT || 0) + dt;
        if (j.deadT > 40 + (1 - this.bloom) * 30 && this.bloom > 0.25) {
          const [jx, jz] = spotIn(this.place, 8);
          j.base = floorAt(jx, jz) + rand(1.6, Math.min(10, (this.place.depth ?? 20) * 0.7));
          j.pos.set(jx, j.base, jz);
          j.drift.set(rand(-0.2, 0.2), 0, rand(-0.2, 0.2));
          j.group.visible = true;
          j.alive = true;
          j.deadT = 0;
        }
        continue;
      }
      const pulse = 1 + Math.sin(time * j.rate * 2 + j.ph) * 0.09;
      j.group.scale.set(pulse, 2 - pulse, pulse);
      j.pos.y = j.base + Math.sin(time * j.rate + j.ph) * 1.1;
      j.pos.x += j.drift.x * dt;
      j.pos.z += j.drift.z * dt;
      const fl = floorAt(j.pos.x, j.pos.z) + 1.4;
      if (j.pos.y < fl) j.pos.y = fl;
      j.group.rotation.y = time * 0.08 + j.ph;
    }
  }

  /* ----------------------------------------------------------------- food */
  nearestFood(point, reach, preySize = 0) {
    let best = null;
    let bestD = reach;

    for (const s of this.schools) {
      for (const m of s.members) {
        if (!m.alive) continue;
        const d = point.distanceTo(m.pos);
        if (d < bestD) {
          bestD = d;
          best = { type: 'fish', dist: d, pos: m.pos, ref: { school: s, member: m } };
        }
      }
    }
    // a hunter that is smaller than the player can be eaten
    if (this.eatHunters && preySize > 0) {
      for (const h of this.hunters) {
        if (!h.alive || preySize <= h.size * 1.05) continue;
        const d = point.distanceTo(h.pos);
        if (d < bestD) {
          bestD = d;
          best = { type: 'hunter', dist: d, pos: h.pos, ref: h };
        }
      }
    }
    for (const j of this.jellies) {
      if (!j.alive) continue;
      const d = point.distanceTo(j.pos);
      if (d < bestD) {
        bestD = d;
        best = { type: 'jelly', dist: d, pos: j.pos, ref: j };
      }
    }
    if (this.debris) {
      const arr = this.debris.geometry.attributes.position.array;
      for (let i = 0; i < this.debrisCount; i++) {
        if (!this.debrisShown[i]) continue;
        const dx = arr[i * 3] - point.x;
        const dy = arr[i * 3 + 1] - point.y;
        const dz = arr[i * 3 + 2] - point.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < bestD) {
          bestD = d;
          best = { type: 'plant', dist: d, pos: new THREE.Vector3(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]), index: i };
        }
      }
    }
    if (this.plankton) {
      const arr = this.plankton.geometry.attributes.position.array;
      for (let i = 0; i < this.planktonVisible; i++) {
        const dx = arr[i * 3] - point.x;
        const dy = arr[i * 3 + 1] - point.y;
        const dz = arr[i * 3 + 2] - point.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < bestD) {
          bestD = d;
          best = { type: 'plankton', dist: d, pos: new THREE.Vector3(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]), index: i };
        }
      }
    }
    return best;
  }

  /* plankton drifts to the mouth when the fish swims at it */
  attract(point, radius, dt) {
    const arr = this.plankton.geometry.attributes.position.array;
    const r2 = radius * radius;
    for (let i = 0; i < this.planktonVisible; i++) {
      const dx = point.x - arr[i * 3];
      const dy = point.y - arr[i * 3 + 1];
      const dz = point.z - arr[i * 3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2 || d2 < 1e-4) continue;
      const pull = (1 - Math.sqrt(d2) / radius) * dt * 2.8;
      arr[i * 3] += dx * pull;
      arr[i * 3 + 1] += dy * pull;
      arr[i * 3 + 2] += dz * pull;
      // updatePlankton rebuilds every point from its base each frame, so the
      // base must move too or the pull is lost at once
      this.planktonBase[i * 3] = arr[i * 3];
      this.planktonBase[i * 3 + 1] = arr[i * 3 + 1];
      this.planktonBase[i * 3 + 2] = arr[i * 3 + 2];
    }
    this.plankton.geometry.attributes.position.needsUpdate = true;
  }

  eat(food) {
    if (food.type === 'fish') {
      const { school, member } = food.ref;
      member.alive = false;
      member.fish.visible = false;
      school.fright = 1;
    } else if (food.type === 'hunter') {
      const h = food.ref;
      h.alive = false;
      h.fish.visible = false;
      h.deadT = 0;
      h.state = 'patrol';
      h.cool = rand(6, 12);
    } else if (food.type === 'jelly') {
      food.ref.alive = false;
      food.ref.group.visible = false;
    } else if (food.type === 'plant') {
      // a eaten leaf is gone; the cycle brings a new one later
      const arr = this.debris.geometry.attributes.position.array;
      this.debrisShown[food.index] = 0;
      this.debrisWait[food.index] = rand(10, 30) * (1 + (1 - this.bloom) * 2);
      arr[food.index * 3 + 1] = -9999;
      this.debrisLive--;
      this.debris.geometry.attributes.position.needsUpdate = true;
    } else if (food.type === 'plankton') {
      const arr = this.plankton.geometry.attributes.position.array;
      const c = this.clusters[Math.floor(Math.random() * this.clusters.length)];
      const a = Math.random() * 6.28;
      const rr = Math.random() * c.r;
      const s = wetSpot(this.place, c.x + Math.cos(a) * rr, c.z + Math.sin(a) * rr, 4);
      const y = swimHeight(floorAt(s.x, s.z), 1.4, this.planktonBand ?? 12);
      arr[food.index * 3] = s.x;
      arr[food.index * 3 + 1] = y;
      arr[food.index * 3 + 2] = s.z;
      this.planktonBase[food.index * 3] = s.x;
      this.planktonBase[food.index * 3 + 1] = y;
      this.planktonBase[food.index * 3 + 2] = s.z;
      this.plankton.geometry.attributes.position.needsUpdate = true;
    }
  }
}

/* food: a warm flake with a bright core, so it stands out in blue water */
function foodTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,238,190,0.95)');
  g.addColorStop(0.55, 'rgba(255,190,90,0.45)');
  g.addColorStop(1, 'rgba(255,160,60,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function leafTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(0,0,0,0)';
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.beginPath();
  ctx.ellipse(16, 16, 11, 6.5, 0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(7, 21);
  ctx.lineTo(25, 11);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
