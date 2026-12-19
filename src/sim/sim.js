import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { createFish, FISH_PRESETS, TAIL_STYLES, updateEyeVisibility } from '../fish/fish.js';
import { makeEnvironment } from '../gfx/materials.js';
import { World, floorAt } from './world.js';
import { Life } from './life.js';
import { Player } from './player.js';
import { SeaMusic } from './music.js';
import { Sfx } from './sfx.js';
import { Treasure } from './treasure.js';
import { MODES, PLACES, SIZE_STEPS, fmtSize, modeById, placeById, zoneAt, clampToPlace, predatorRoundInfo } from './habitats.js';

const clamp = THREE.MathUtils.clamp;
const wrap = (a) => (((a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
// let the browser paint the loading bar before a long build. A timer, not a
// frame request: a tab in the background never runs requestAnimationFrame.
const frame = () => new Promise((r) => setTimeout(r, 24));

const _v = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camLook = new THREE.Vector3();
const _right = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const _mouth = new THREE.Vector3();
const _aim = new THREE.Vector3();

// Growth mode: step i+1 (level i+1) needs level x MULT points. Swimming adds
// level x RATE x movement x food per second, so a full belly and strong
// swimming grow the fish faster at every level. Eating is the main way to
// grow: swimming alone adds little, and it stops while food is low.
//
// Growth is also slow by itself. A food chain lifts it: the first meal sets a
// multiplier of 1.0, each next meal within 10 s adds 0.1 (1.1, 1.2, 1.3...),
// and 10 s without food drops the multiplier to 0.5. Every growth point, from
// swimming or from a meal, is multiplied by this value.
const GROWTH_LEVEL_MULT = 1;
const GROWTH_XP_RATE = 0.02;
const GROWTH_FOOD_FLOOR = 20;
const GROWTH_CHAIN_WINDOW = 10;
const GROWTH_CHAIN_BASE = 0.5;
const GROWTH_CHAIN_START = 1;
const GROWTH_CHAIN_STEP = 0.1;

// Health: a predator hit takes a big bite out of the bar (the mode factor in
// habitats.js scales it), and time alone gives only a very slow trickle back.
// Food is the real way to heal.
const HUNTER_HIT_DAMAGE = 24;
const HEALTH_TIME_REGEN = 0.12;

const BACKS = ['#1f6fae', '#2f8f56', '#c85a30', '#8a54c0', '#2c3f52', '#d8a83a'];
const ACCENTS = ['#06253a', '#0f3a1c', '#3a1206', '#2a1040', '#101a20', '#4a3006'];

/* --------------------------------------------------------------------------
   The look of the water, drawn over the finished frame.

   It adds the things a camera in the sea cannot avoid: a cold blue cast that
   grows with depth, a stronger colour, and a soft dark edge.
-------------------------------------------------------------------------- */
const WaterShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uDepth: { value: 0 },
    uVision: { value: 0 },
    uHurt: { value: 0 },
    uPulse: { value: 0 },
    uSpeed: { value: 0 },
    uRing: { value: 0 },
    uRingAmt: { value: 1 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uDepth;
    uniform float uVision;
    uniform float uHurt;
    uniform float uPulse;
    uniform float uSpeed;
    uniform float uRing;
    uniform float uRingAmt;
    uniform vec2 uCenter;
    uniform float uAspect;
    varying vec2 vUv;

    void main() {
      // the water bends the picture a little: more at the edge of the view and
      // when the fish moves, like a slow ripple in front of the eye
      vec2 p0 = vUv - 0.5;
      float edge = smoothstep(0.14, 0.62, length(p0));
      float wob = 0.0020 * (0.3 + 0.7 * edge) * (0.5 + 0.5 * uSpeed) * (1.0 - 0.45 * uVision);
      vec2 wuv = vUv;
      wuv.x += sin(vUv.y * 13.0 + uTime * 1.35) * wob;
      wuv.y += cos(vUv.x * 11.0 + uTime * 1.05) * wob;
      vec3 col = texture2D(tDiffuse, wuv).rgb;

      // richer colour: a small push away from grey
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lum), col, 1.18 + uVision * 0.06);

      // everything seen through water loses its red first
      col = mix(col, col * vec3(0.8, 0.98, 1.08), 0.35);

      // a gentle S curve, so the sea has deep shadow and bright light
      col = clamp(col, 0.0, 1.6);
      vec3 s = col * col * (3.0 - 2.0 * clamp(col, 0.0, 1.0));
      col = mix(col, s, 0.36);

      // the cold of the deep, pulled back by deep sight
      float d = uDepth * (1.0 - 0.72 * uVision);
      col = mix(col, col * vec3(0.62, 0.88, 1.18) + vec3(0.0, 0.018, 0.05), d * 0.9);
      col *= 1.0 - uDepth * 0.1;

      // the edges sink into the water itself: darker and bluer, not black
      vec2 p = vUv - 0.5;
      float vig = smoothstep(0.92, 0.22, length(p));
      float rim = 1.0 - vig;
      col = mix(col, col * vec3(0.52, 0.84, 1.06) + vec3(0.0, 0.012, 0.035), rim * 0.85);

      // a slow shimmer near the surface, seen on the top of the frame
      float top = smoothstep(0.35, 1.0, vUv.y);
      col += vec3(0.02, 0.05, 0.055) * top * (0.45 + 0.55 * sin(uTime * 0.55)) * (1.0 - uDepth);

      // red edge when a hunter hits you
      col += vec3(0.45, 0.03, 0.05) * uHurt * smoothstep(0.95, 0.3, length(p));

      // the light pulse lifts the whole frame for a moment
      col += vec3(0.015, 0.04, 0.046) * uPulse * (0.4 + 0.6 * smoothstep(1.0, 0.2, length(p)));

      // A thin line runs out from the fish to the edge of the view, so the
      // pulse shows even in water that has no light of its own. The line keeps
      // a faint halo, and the width is the same in every direction.
      if (uRing > 0.001 && uRing < 1.2) {
        vec2 q = vec2((vUv.x - uCenter.x) * uAspect, vUv.y - uCenter.y);
        float rr = length(q) / 0.72;
        float d = abs(rr - uRing);
        float line = smoothstep(0.0065, 0.0012, d) * 1.15;
        float halo = smoothstep(0.028, 0.0, d) * 0.2;
        col += vec3(0.50, 0.88, 1.0) * (line + halo) * uRingAmt * (1.0 - uRing * 0.35);
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class Sim {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.quality = window.innerWidth < 900 ? 'low' : 'high';
    this.clock = new THREE.Clock();
    this.time = 0;
    this.state = 'design';
    this.design = { ...FISH_PRESETS[2].design };
    this.baseDesign = { ...this.design };
    this.vision = 0;
    this.eye = 0;
    this.hurt = 0;
    this.shake = 0;
    this.bites = 0;
    this.hudTimer = 0;
    this.modeId = 'explore';
    this.placeId = 'lagoon';
    this.mode = MODES[0];
    this.place = PLACES[0];
    // Predator rounds: 1 is the first swim, each win brings the next round
    this.predatorRound = 1;
    this.predInfo = null;
    this.awaitingNextRound = false;
    // touch screen: the Swim button keeps the fish moving without a finger on the water
    this.autoSwim = false;
    this.startLength = this.design.length;
    this.stats = { health: 100, food: 100, rest: 100 };
    this.run = { time: 0, eaten: 0, round: 1, goalSize: 3, goalEat: 20, clock: '0:00', deepest: 0, placesSeen: 1, treasure: 0, best: 0, beatBest: false };
    this.seen = new Set();

    this.aimYaw = Math.PI;
    this.aimPitch = 0;
    this.pointer = { locked: false, dragging: false, x: 0, y: 0, id: null };
    this.keys = new Set();
    this.touch = false;

    this.env = makeEnvironment(this.renderer);
    this.music = new SeaMusic();
    this.sfx = new Sfx(this.music);
    this.settings = this.loadSettings();
    this.bests = this.loadBests();
    this.tips = new Set();
    this.newBest = false;
    this.hintPriority = 0;
    this.hintUntil = 0;

    this.buildDesignScene();
    this.buildComposer();
    this.buildUI();
    this.bindInput();
    this.resize();
    window.addEventListener('resize', () => this.resize());

    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
  }

  /* ---------------------------------------------------------- design scene */
  buildDesignScene() {
    this.designScene = new THREE.Scene();
    this.designScene.background = new THREE.Color('#04121d');
    this.designScene.environment = this.env;
    this.designScene.environmentIntensity = 0.7;

    this.designCamera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.05, 60);

    const key = new THREE.DirectionalLight(0xfff3e4, 3.4);
    key.position.set(2.4, 3.6, 3.2);
    this.designScene.add(key);

    const fill = new THREE.DirectionalLight(0x66d8ff, 1.8);
    fill.position.set(-3.2, 0.6, -2.4);
    this.designScene.add(fill);

    const hemi = new THREE.HemisphereLight(0xbfeeff, 0x07202c, 0.9);
    this.designScene.add(hemi);

    const glow = new THREE.PointLight(0x7fe8ff, 3, 12, 2);
    glow.position.set(0, -1.2, 1.6);
    this.designScene.add(glow);

    // slow dust, so the background is not empty
    const n = 220;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 9;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 5;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 6 - 1.5;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xa8e8ff,
      size: 0.02,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dust = new THREE.Points(geo, mat);
    this.designScene.add(this.dust);

    this.previewHolder = new THREE.Group();
    this.designScene.add(this.previewHolder);
    this.previewFish = null;
    this.spin = 0.6;
    this.applyDesign(this.design, true);
  }

  layoutDesign() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / h;

    if (aspect < 0.95) {
      // a phone: the menu fills the bottom, so the fish swims above it
      const dist = 4.6 + this.design.length * 1.2;
      // the body sits a little behind its own middle, so it is nudged right
      // to stay in the middle of a narrow screen
      this.previewHolder.position.x = 0.16;
      this.designCamera.aspect = aspect;
      this.designCamera.position.set(0, 0.3, dist);
      this.designCamera.lookAt(0, -0.2 * dist, 0);
      this.designCamera.updateProjectionMatrix();
      return;
    }

    // a wide screen: the menu holds the left, the fish swims on the right
    const off = 1.0;
    const squeeze = Math.max(0, 1 / Math.max(aspect, 0.35) - 1) * 1.5;
    const dist = (3.1 + this.design.length * 1.35) * (1 + squeeze);
    this.previewHolder.position.x = off;
    this.designCamera.aspect = aspect;
    this.designCamera.position.set(off + 0.3, 0.55, dist);
    this.designCamera.lookAt(off - 1.05, 0.02, 0);
    this.designCamera.updateProjectionMatrix();
  }

  applyDesign(design, first = false) {
    this.design = { ...design };
    // the fish the player built in the menu; a grown swim never changes it
    this.baseDesign = { ...design };
    if (this.previewFish) {
      this.previewHolder.remove(this.previewFish);
      this.previewFish.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        const m = o.material;
        if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
        else if (m) m.dispose();
      });
    }
    this.previewFish = createFish(this.design, { detailed: true, outline: true });
    this.previewFish.scale.setScalar(this.design.length / 2);
    this.previewHolder.add(this.previewFish);
    this.layoutDesign();
    this.updateChips();
    this.updatePicks();
    const slider = document.getElementById('size');
    const val = document.getElementById('sizeVal');
    if (slider && Math.abs(parseFloat(slider.value) - this.design.length * 100) > 0.6) {
      slider.value = String(Math.round(this.design.length * 100));
    }
    if (val) val.textContent = `${this.design.length.toFixed(1)} m`;
    if (first) this.ui = this.ui || {};
  }

  /* --------------------------------------------------------------- chips */
  buildUI() {
    this.ui = {
      start: document.getElementById('start'),
      loading: document.getElementById('loading'),
      bar: document.getElementById('barFill'),
      loadText: document.getElementById('loadText'),
      hud: document.getElementById('hud'),
      depth: document.getElementById('depth'),
      hint: document.getElementById('hint'),
      goalMode: document.getElementById('goalMode'),
      goalText: document.getElementById('goalText'),
      growMeter: document.getElementById('growMeter'),
      gmFrom: document.getElementById('gmFrom'),
      gmTo: document.getElementById('gmTo'),
      gmFill: document.getElementById('gmFill'),
      gmMark: document.getElementById('gmMark'),
      growCombo: document.getElementById('growCombo'),
      gcMult: document.getElementById('gcMult'),
      gcLeft: document.getElementById('gcLeft'),
      gcFill: document.getElementById('gcFill'),
      gcStep: document.getElementById('gcStep'),
      barHealth: document.getElementById('barHealth'),
      barFood: document.getElementById('barFood'),
      barRest: document.getElementById('barRest'),
      end: document.getElementById('end'),
      endKicker: document.getElementById('endKicker'),
      endTitle: document.getElementById('endTitle'),
      endSub: document.getElementById('endSub'),
      endStats: document.getElementById('endStats'),
      hide: document.getElementById('hide'),
      fade: document.getElementById('fade'),
      bass: document.getElementById('bass'),
      bassSub: document.getElementById('bassSub'),
      bassStats: document.getElementById('bassStats'),
      sound: document.getElementById('sound'),
      soundMenu: document.getElementById('soundMenu'),
      pulseBtn: document.getElementById('pulseBtn'),
      swimBtn: document.getElementById('swimBtn'),
      radar: document.getElementById('radar'),
      aim: document.getElementById('aim'),
      depthM: document.getElementById('depthM'),
      depthZone: document.getElementById('depthZone'),
      depthLoot: document.getElementById('depthLoot'),
      gaugeFill: document.getElementById('gaugeFill'),
      gaugeMark: document.getElementById('gaugeMark'),
      gaugeBot: document.getElementById('gaugeBot'),
    };

    const modeCards = document.getElementById('modeCards');
    MODES.forEach((m, i) => {
      const b = document.createElement('button');
      b.className = 'pick';
      b.dataset.mode = m.id;
      b.innerHTML = `<span class="no">${i + 1}</span><span class="txt"><b>${m.name}</b><span>${m.blurb}</span><em>${m.tag}</em></span>`;
      b.addEventListener('click', () => {
        this.sfx.ui();
        this.selectMode(m.id);
      });
      modeCards.appendChild(b);
    });

    const placeCards = document.getElementById('placeCards');
    PLACES.forEach((p, i) => {
      const b = document.createElement('button');
      b.className = 'pick';
      b.dataset.place = p.id;
      b.innerHTML = `<span class="no">${i + 1}</span><span class="txt"><b>${p.name}</b><span>${p.blurb}</span><em>${p.depth} m deep · ${p.life}</em></span>`;
      b.addEventListener('click', () => {
        this.sfx.ui();
        this.selectPlace(p.id);
      });
      placeCards.appendChild(b);
    });

    document.getElementById('menu').addEventListener('click', () => this.toMenu());
    const againBtn = document.getElementById('again');
    againBtn.addEventListener('click', () => {
      if (this.awaitingNextRound) this.nextRound();
      else this.restart();
    });
    document.getElementById('change').addEventListener('click', () => this.toMenu());
    document.getElementById('bassAgain').addEventListener('click', () => this.restart());
    document.getElementById('bassMenu').addEventListener('click', () => this.toMenu());
    this.ui.sound.addEventListener('click', () => this.toggleSound());
    this.ui.soundMenu.addEventListener('click', () => this.toggleSound());

    // the tabs of the menu
    document.querySelectorAll('#tabs button').forEach((b) => {
      b.addEventListener('click', () => {
        this.sfx.ui();
        this.showPage(b.dataset.tab);
      });
    });

    this.buildSettings();
    this.selectMode(this.modeId);
    this.selectPlace(this.placeId);
    this.updatePicks();

    const presets = document.getElementById('presets');
    FISH_PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.textContent = p.name;
      b.dataset.preset = p.name;
      b.addEventListener('click', () => {
        const d = { ...p.design };
        this.applyDesign(d);
      });
      presets.appendChild(b);
    });

    const tails = document.getElementById('tails');
    TAIL_STYLES.forEach((t) => {
      const b = document.createElement('button');
      b.textContent = t.name;
      b.dataset.tail = String(t.id);
      b.addEventListener('click', () => this.applyDesign({ ...this.design, tail: t.id }));
      tails.appendChild(b);
    });

    const backs = document.getElementById('backs');
    BACKS.forEach((c, i) => {
      const b = document.createElement('button');
      b.style.background = c;
      b.title = `Colour ${i + 1}`;
      b.dataset.back = c;
      b.addEventListener('click', () => this.applyDesign({ ...this.design, back: c }));
      backs.appendChild(b);
    });

    const accents = document.getElementById('accents');
    ACCENTS.forEach((c, i) => {
      const b = document.createElement('button');
      b.style.background = c;
      b.title = `Fin colour ${i + 1}`;
      b.dataset.accent = c;
      b.addEventListener('click', () => this.applyDesign({ ...this.design, accent: c }));
      accents.appendChild(b);
    });

    const size = document.getElementById('size');
    size.addEventListener('input', () => {
      const len = parseFloat(size.value) / 100;
      this.applyDesign({ ...this.design, length: len });
    });

    if (this.ui.pulseBtn) this.ui.pulseBtn.addEventListener('click', () => this.pulse());
    if (this.ui.swimBtn) this.ui.swimBtn.addEventListener('click', () => this.toggleAutoSwim());
    if (this.ui.radar) this.radarCtx = this.ui.radar.getContext('2d');

    document.getElementById('random').addEventListener('click', () => this.randomise());
    document.getElementById('swim').addEventListener('click', () => this.start());
    this.updateChips();
  }

  updateChips() {
    document.querySelectorAll('#presets button').forEach((b) => {
      const p = FISH_PRESETS.find((x) => x.name === b.dataset.preset);
      b.classList.toggle('on', !!p && p.design.back === this.design.back && Math.abs(p.design.length - this.design.length) < 0.02);
    });
    document.querySelectorAll('#tails button').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.tail) === this.design.tail);
    });
    document.querySelectorAll('#backs button').forEach((b) => {
      b.classList.toggle('on', b.dataset.back === this.design.back);
    });
    document.querySelectorAll('#accents button').forEach((b) => {
      b.classList.toggle('on', b.dataset.accent === this.design.accent);
    });
  }

  randomise() {
    const p = FISH_PRESETS[Math.floor(Math.random() * FISH_PRESETS.length)];
    const back = BACKS[Math.floor(Math.random() * BACKS.length)];
    const accent = ACCENTS[Math.floor(Math.random() * ACCENTS.length)];
    this.applyDesign({
      ...p.design,
      back,
      accent,
      tail: Math.floor(Math.random() * TAIL_STYLES.length),
      pattern: Math.floor(Math.random() * 5),
      length: 0.7 + Math.random() * 0.9,
    });
  }

  /* ------------------------------------------------------------- composer */
  buildComposer() {
    // The composer draws to its own buffers, so the anti-alias flag of the
    // canvas never reaches the picture. A multisampled buffer (4 samples on
    // high quality) smooths every edge.
    const rt = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
      type: THREE.HalfFloatType,
      samples: this.quality === 'low' ? 0 : 4,
    });
    rt.texture.name = 'abyss.rt';
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.designScene, this.designCamera);
    this.composer.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.32, 0.62, 0.86);
    this.composer.addPass(this.bloom);
    this.waterPass = new ShaderPass(WaterShader);
    this.composer.addPass(this.waterPass);
    this.composer.addPass(new OutputPass());
  }

  /* the quality setting changed: build the frame buffers again */
  rebuildComposer() {
    if (!this.composer) return;
    if (this.bloom) this.bloom.dispose();
    this.composer.dispose();
    this.buildComposer();
    this.resize();
  }

  /* ------------------------------------------------------- mode and place */
  selectMode(id) {
    this.modeId = id;
    this.mode = modeById(id);
    document.querySelectorAll('#modeCards .pick').forEach((b) => b.classList.toggle('on', b.dataset.mode === id));
    this.updatePicks();
  }

  selectPlace(id) {
    this.placeId = id;
    this.place = placeById(id);
    document.querySelectorAll('#placeCards .pick').forEach((b) => b.classList.toggle('on', b.dataset.place === id));
    this.updatePicks();
  }

  /* the one line under the choices: what you will swim as, and where */
  updatePicks() {
    const el = document.getElementById('picks');
    if (!el) return;
    const mode = modeById(this.modeId);
    const place = placeById(this.placeId);
    el.innerHTML = `<b>${mode.name}</b><i>·</i><b>${place.name}</b><i>·</i><b>${this.design.length.toFixed(1)} m fish</b>`;
  }

  showPage(name) {
    document.querySelectorAll('.page').forEach((p) => p.classList.toggle('on', p.dataset.page === name));
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    const body = document.querySelector('.menu-body');
    if (body) body.scrollTop = 0;
  }

  /* ------------------------------------------------------------- settings */
  loadSettings() {
    const s = { music: 0.6, sfx: 0.8, sound: true, quality: this.quality };
    try {
      const raw = localStorage.getItem('abyss.settings');
      if (raw) Object.assign(s, JSON.parse(raw));
    } catch (e) {
      /* first visit, or no storage: the defaults are fine */
    }
    return s;
  }

  saveSettings() {
    try { localStorage.setItem('abyss.settings', JSON.stringify(this.settings)); } catch (e) { /* no storage */ }
  }

  /* per-mode records: the longest survival swim, the fastest win */
  loadBests() {
    try {
      const raw = localStorage.getItem('abyss.best');
      const b = raw ? JSON.parse(raw) : {};
      return b && typeof b === 'object' ? b : {};
    } catch (e) {
      return {};
    }
  }

  saveBests() {
    try { localStorage.setItem('abyss.best', JSON.stringify(this.bests)); } catch (e) { /* no storage */ }
  }

  recordRun(win) {
    const id = this.mode.id;
    if (id === 'explore') return false;
    // round down, as the clock does, so a new best always shows a smaller clock
    const v = Math.floor(this.run.time * 10) / 10;
    const prev = Number(this.bests[id]) || 0;
    const better = id === 'survival' ? v > prev : win && (prev === 0 || v < prev);
    if (better) {
      this.bests[id] = v;
      this.saveBests();
    }
    return better;
  }

  /* one owner for the hint bar. A longer message is not cut short by a short note */
  showHint(text, ms, priority = 0) {
    if (!this.ui || !this.ui.hint) return false;
    const now = performance.now();
    if (priority < this.hintPriority && now < this.hintUntil) return false;
    this.hintPriority = priority;
    this.hintUntil = now + ms;
    this.ui.hint.textContent = text;
    this.ui.hint.classList.add('show');
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => {
      this.ui.hint.classList.remove('show');
      this.hintPriority = 0;
    }, ms);
    return true;
  }

  /* a short message in the hint bar; each key shows once in a swim */
  tip(key, text) {
    if (!this.ui || !this.ui.hint || this.tips.has(key)) return;
    if (this.state !== 'swim' || this.run.time < 9) return;
    // a tip is marked as shown only when it really reached the bar
    if (this.showHint(text, 5200, 1)) this.tips.add(key);
  }

  buildSettings() {
    const s = this.settings;
    this.quality = s.quality === 'low' ? 'low' : s.quality === 'high' ? 'high' : this.quality;
    s.quality = this.quality;
    this.music.setLevel(s.music);
    this.sfx.setLevel(s.sfx);
    this.music.on = s.sound !== false;
    this.sfx.on = s.sound !== false;

    const musicVol = document.getElementById('musicVol');
    const musicVal = document.getElementById('musicVal');
    const sfxVol = document.getElementById('sfxVol');
    const sfxVal = document.getElementById('sfxVal');

    if (musicVol) {
      musicVol.value = String(Math.round(s.music * 100));
      if (musicVal) musicVal.textContent = musicVol.value;
      musicVol.addEventListener('input', () => {
        s.music = Number(musicVol.value) / 100;
        if (musicVal) musicVal.textContent = musicVol.value;
        this.music.setLevel(s.music);
        this.music.menuStart();
        this.saveSettings();
      });
    }
    if (sfxVol) {
      sfxVol.value = String(Math.round(s.sfx * 100));
      if (sfxVal) sfxVal.textContent = sfxVol.value;
      sfxVol.addEventListener('input', () => {
        s.sfx = Number(sfxVol.value) / 100;
        if (sfxVal) sfxVal.textContent = sfxVol.value;
        this.sfx.setLevel(s.sfx);
        this.saveSettings();
      });
      sfxVol.addEventListener('change', () => this.sfx.bubble());
    }

    document.querySelectorAll('[data-quality]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sfx.ui();
        this.quality = b.dataset.quality;
        s.quality = this.quality;
        this.saveSettings();
        this.rebuildComposer();
        this.syncSettings();
      });
    });

    // the menu comes alive on the first click, because the browser needs one
    const wake = () => {
      this.music.menuStart();
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
    };
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);

    this.syncSettings();
  }

  syncSettings() {
    const on = this.settings.sound !== false;
    for (const b of [this.ui.sound, this.ui.soundMenu]) {
      if (!b) continue;
      b.textContent = b === this.ui.sound ? (on ? 'Sound on' : 'Sound off') : (on ? 'On' : 'Off');
      b.classList.toggle('off', !on);
      b.classList.toggle('on', on);
    }
    document.querySelectorAll('[data-quality]').forEach((b) => {
      b.classList.toggle('on', b.dataset.quality === this.quality);
    });
  }

  /* -------------------------------------------------------------- the run */
  async start() {
    // the click is a gesture, so the browser lets the sound start here
    this.music.start();
    this.sfx.splash();
    this.ui.start.classList.add('hidden');
    this.ui.loading.classList.remove('hidden');
    this.state = 'loading';
    this.setProgress(0.12, `Raising the ${this.place.name.toLowerCase()}…`);
    await frame();
    await frame();

    this.setProgress(0.45, 'Filling the water…');
    await frame();
    this.buildWorld();

    this.setProgress(0.82, 'Waking the fish…');
    await frame();

    this.beginSwim();
  }

  toMenu() {
    if (document.pointerLockElement) document.exitPointerLock();
    this.music.setQuiet(false);
    this.music.menuStart();
    this.stopSing();
    this.predatorRound = 1;
    this.awaitingNextRound = false;
    const againBtn = document.getElementById('again');
    if (againBtn) againBtn.textContent = 'Swim again';
    this.state = 'design';
    this.keys.clear();
    this.ui.bass.classList.add('hidden');
    this.ui.fade.style.opacity = '0';
    this.ui.end.classList.add('hidden');
    this.ui.hud.classList.add('hidden');
    this.ui.loading.classList.add('hidden');
    this.ui.start.classList.remove('hidden');
    this.applyDesign({ ...(this.baseDesign || this.design) });
  }

  restart(keepRound = false) {
    if (document.pointerLockElement) document.exitPointerLock();
    this.stopSing();
    if (!keepRound) this.predatorRound = 1;
    this.awaitingNextRound = false;
    const againBtn = document.getElementById('again');
    if (againBtn) againBtn.textContent = 'Swim again';
    this.ui.bass.classList.add('hidden');
    this.ui.fade.style.opacity = '0';
    this.ui.end.classList.add('hidden');
    this.ui.loading.classList.remove('hidden');
    this.state = 'loading';
    this.teardown();
    this.start();
  }

  /* Predator: after a cleared round, build the next one with new fish,
     new moves and a little more danger */
  nextRound() {
    if (this.mode.id !== 'predator' || !this.awaitingNextRound) return;
    this.predatorRound += 1;
    this.restart(true);
  }

  /* touch screen: the Swim button toggles a steady forward swim. Tap it
     again and the fish glides to a stop, so rest can come back. */
  toggleAutoSwim() {
    this.setAutoSwim(!this.autoSwim);
    this.sfx.ui();
  }

  setAutoSwim(on) {
    this.autoSwim = !!on;
    const b = this.ui.swimBtn;
    if (!b) return;
    b.classList.toggle('on', this.autoSwim);
    b.setAttribute('aria-pressed', String(this.autoSwim));
    b.textContent = this.autoSwim ? 'Swim on' : 'Swim';
  }

  setProgress(p, text) {
    if (this.ui.bar) this.ui.bar.style.width = `${Math.round(p * 100)}%`;
    if (this.ui.loadText) this.ui.loadText.textContent = text;
  }

  buildWorld() {
    const place = placeById(this.placeId);
    const mode = modeById(this.modeId);
    this.place = place;
    this.mode = mode;
    this.startLength = clamp((this.baseDesign && this.baseDesign.length) || this.design.length, 0.45, 1.9);
    // Growth mode is an evolution climb: it starts as a 5 cm fry
    if (mode.id === 'growth') this.startLength = SIZE_STEPS[0];

    this.scene = new THREE.Scene();
    this.scene.environment = this.env;
    this.scene.environmentIntensity = place.id === 'tank' ? 0.7 : 0.45;

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.08, 460);
    this.world = new World(this.scene, this.renderer, this.quality, place);
    // Growth and Survival have hunters; Explorer is safe. In Predator the
    // first round is safe, then big hunters join in every later round.
    const pred = mode.id === 'predator' ? predatorRoundInfo(this.predatorRound) : null;
    this.predInfo = pred;
    const survival = mode.id === 'survival';
    const growth = mode.id === 'growth';
    const danger = growth || survival || (!!pred && pred.hunters > 0);
    const baseHunters = place.maxHunters ?? (survival ? 5 : 3);
    // Growth mode brings in two more hunters, since the smallest ones are food
    const growthHunters = growth && place.hunters && place.hunters.length ? Math.min(8, baseHunters + 2) : baseHunters;
    this.life = new Life(this.scene, this.quality, this.world, place, {
      hunters: danger,
      // each place sets how many hunters it holds (lagoon keeps it small)
      maxHunters: pred ? pred.hunters : growthHunters,
      // Growth: runts can be eaten, and big hunters stay a danger
      mixHunters: growth,
      eatHunters: growth,
      food: survival || growth,
      predator: pred,
    });
    this.player = new Player(this.scene, { ...this.design, length: this.startLength }, place);
    this.design.length = this.player.design.length;
    if (mode.id === 'predator') {
      this.player.setSize(Math.max(1.5, this.startLength * 1.7));
      this.design.length = this.player.design.length;
    }
    this.buildBursts(this.scene);
    this.buildSand(this.scene);
    this.buildPulse();
    this.treasure = new Treasure(this.scene, place, this.quality);
  }

  beginSwim() {
    this.state = 'swim';
    this.ui.loading.classList.add('hidden');
    this.ui.hud.classList.remove('hidden');
    this.ui.end.classList.add('hidden');
    this.ui.goalMode.textContent = this.mode.name;
    this.stats = { health: 100, food: 100, rest: 100 };
    const pred = this.mode.id === 'predator' ? predatorRoundInfo(this.predatorRound) : null;
    this.setAutoSwim(false);
    this.run = {
      time: 0,
      eaten: 0,
      round: this.predatorRound,
      info: pred,
      nextRound: null,
      goalSize: this.startLength * 3,
      goalEat: pred ? pred.goal : 20,
      clock: '0:00',
      deepest: 0,
      placesSeen: 1,
      treasure: 0,
      best: Number(this.bests.survival) || 0,
      beatBest: false,
      size: this.player.design.length,
      stage: 0,
      growth: 0,
      growTarget: 0,
      need: GROWTH_LEVEL_MULT,
      combo: GROWTH_CHAIN_BASE,
      comboT: GROWTH_CHAIN_WINDOW,
    };
    this.seen = new Set();
    this.tips = new Set();
    this.newBest = false;
    this.hurt = 0;
    this.vision = 0;
    this.eye = 0;
    this.shake = 0;
    this.bites = 0;
    this.player.tired = false;
    this.curHide = null;
    this.hideDrain = false;
    this.dead = false;
    this.dyingT = 0;
    this.singTimer = null;
    this.stopSing();
    this.ui.bass.classList.add('hidden');
    this.ui.fade.style.opacity = '0';
    for (const h of this.world.hides || []) {
      h.t = 0;
      h.coolUntil = 0;
      h.calmed = false;
      h.warned = false;
      h.glow.material.color.setHex(0x7fe8ff);
    }
    this.ui.hide.className = 'hidden';
    this.aimYaw = this.player.yaw;
    this.aimPitch = 0;
    this.resetCamera();
    this.clearPulse();
    if (this.ui.gaugeBot) this.ui.gaugeBot.textContent = String(Math.round(this.place.depth));
    this.showHint(this.touch
      ? 'Tap Swim to go · drag to steer · Pulse lights the gold'
      : 'Mouse steers · W glide · F pulse · low over the sand finds gold', 9000);
    if (pred) {
      const hunt = pred.hunters ? ` · ${pred.hunters} big hunter${pred.hunters === 1 ? '' : 's'}` : '';
      this.showHint(`Round ${pred.round} · ${pred.goal} fish · ${pred.styleName} · ${pred.mobilityName}${hunt}`, 7500, 1);
    }
    this.updateHud(true);
  }

  resetCamera() {
    const fwd = this.player.headingAt(_v);
    const dist = 1.95 + this.design.length * 0.85;
    this.camera.position.copy(this.player.pos).addScaledVector(fwd, -dist);
    this.camera.position.y += 0.45;
    this.camAim = this.player.pos.clone().addScaledVector(fwd, 1.8);
    this.camera.lookAt(this.camAim);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
  }

  /* --------------------------------------------------------------- bursts */
  buildBursts(scene) {
    const n = 90;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pos[i * 3 + 1] = -999;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xcaf6ff,
      size: 0.11,
      map: ringTexture(),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.bursts = new THREE.Points(geo, mat);
    this.bursts.frustumCulled = false;
    scene.add(this.bursts);
    this.burstData = Array.from({ length: n }, () => ({ life: 0, v: new THREE.Vector3(), p: new THREE.Vector3() }));
    this.burstCursor = 0;
  }

  burst(at, count = 8, up = 0.5) {
    for (let i = 0; i < count; i++) {
      const d = this.burstData[this.burstCursor];
      this.burstCursor = (this.burstCursor + 1) % this.burstData.length;
      d.life = 0.7 + Math.random() * 0.5;
      d.p.copy(at);
      d.v.set(rand(-0.9, 0.9), up + rand(-0.2, 0.9), rand(-0.9, 0.9));
    }
  }

  updateBursts(dt) {
    const arr = this.bursts.geometry.attributes.position.array;
    for (let i = 0; i < this.burstData.length; i++) {
      const d = this.burstData[i];
      if (d.life > 0) {
        d.life -= dt;
        d.v.y += dt * 1.1;
        d.p.addScaledVector(d.v, dt);
        arr[i * 3] = d.p.x;
        arr[i * 3 + 1] = d.life > 0 ? d.p.y : -999;
        arr[i * 3 + 2] = d.p.z;
      } else {
        arr[i * 3 + 1] = -999;
      }
    }
    this.bursts.geometry.attributes.position.needsUpdate = true;
  }

  /* ------------------------------------------------------------ sand dust */
  buildSand(scene) {
    // a small fast fish in a burst makes more dust than a big one
    const n = 240;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pos[i * 3 + 1] = -999;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const mat = new THREE.PointsMaterial({
      size: 0.11,
      map: ringTexture(),
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
      sizeAttenuation: true,
      vertexColors: true,
    });
    this.sand = new THREE.Points(geo, mat);
    this.sand.frustumCulled = false;
    scene.add(this.sand);
    // the dust is paler than the bed, so it shows on light sand and in deep water
    this.sandBase = new THREE.Color(this.place.sand ? this.place.sand[0] : '#b6a97f').lerp(new THREE.Color('#ffffff'), 0.45);
    this.sandGold = new THREE.Color('#ffe08a');
    this.sandData = Array.from({ length: n }, () => ({ life: 0, v: new THREE.Vector3(), p: new THREE.Vector3() }));
    this.sandCursor = 0;
    this.sandT = 0;
  }

  /* dust lifts under the head, so the fish sees it while it swims */
  sandPuff(count, gold, at) {
    if (!this.sand) return;
    const p = at || this.player.pos;
    const h = this.player.heading;
    // in the eye view the camera sits on the head, so the dust lifts a little
    // in front of the fish, where the swimmer can see the sand move
    const ahead = at ? 0 : this.design.length * 1.2 + 0.8;
    const col = this.sand.geometry.attributes.color;
    const c = gold ? this.sandGold : this.sandBase;
    for (let i = 0; i < count; i++) {
      const idx = this.sandCursor;
      this.sandCursor = (this.sandCursor + 1) % this.sandData.length;
      const d = this.sandData[idx];
      d.life = 1.1 + Math.random() * 0.9;
      const px = p.x + h.x * ahead + rand(-0.5, 0.5);
      const pz = p.z + h.z * ahead + rand(-0.5, 0.5);
      // loose sand lifts from the bed itself: it never starts inside the sand
      // and a big fish a metre or more above the bed still stirs it
      const py = at ? p.y + 0.3 + rand(-0.16, 0.16) : floorAt(px, pz) + rand(0.06, 0.2);
      d.p.set(px, py, pz);
      // the dust lofts up and a little forward, then the fish swims past it
      d.v.set(rand(-0.5, 0.5) + h.x * 0.8, rand(0.3, 0.7), rand(-0.5, 0.5) + h.z * 0.8);
      col.array[idx * 3] = c.r;
      col.array[idx * 3 + 1] = c.g;
      col.array[idx * 3 + 2] = c.b;
    }
    col.needsUpdate = true;
  }

  updateSand(dt) {
    if (!this.sand) return;
    const arr = this.sand.geometry.attributes.position.array;
    for (let i = 0; i < this.sandData.length; i++) {
      const d = this.sandData[i];
      if (d.life > 0) {
        d.life -= dt;
        d.v.multiplyScalar(1 - dt * 2.2);
        d.v.y += dt * 0.3;
        d.p.addScaledVector(d.v, dt);
        arr[i * 3] = d.p.x;
        arr[i * 3 + 1] = d.life > 0 ? d.p.y : -999;
        arr[i * 3 + 2] = d.p.z;
      } else {
        arr[i * 3 + 1] = -999;
      }
    }
    this.sand.geometry.attributes.position.needsUpdate = true;
  }

  /* ----------------------------------------------------------- light pulse */
  buildPulse() {
    // one lamp above the fish. It lights the water and the rocks around it, so
    // the sea shows itself. The ring of the pulse is drawn over the whole view.
    this.pulseLight = new THREE.PointLight(0xbff4ff, 0, 44, 2);
    this.pulseLight.position.set(0, 1.5, 0);
    if (this.player) this.player.group.add(this.pulseLight);
    this.pulseT = 0;
    this.pulseCool = 0;
  }

  /* a ring of light goes out from the fish and shows the dark water */
  pulse() {
    if (this.state !== 'swim' || this.pulseCool > 0) return;
    this.pulseCool = 4.5;
    this.pulseT = 1;
    // bright water needs less: the lamp is only there to show the dark
    this.pulseLight.intensity = 13 * clamp((this.player.depth - 4) / 34, 0.3, 1);
    this.sfx.pulse();
    if (this.treasure) this.treasure.ping(this.player.pos, 26);
    this.showHint('Pulse sent · gold glints and the radar marks it', 2600);
    this.updateHud(true);
  }

  /* The mouth outline on the screen: it shows the line the fish swims along,
     so a piece of food ahead can be lined up before it is reached. */
  updateAim(mouth) {
    const el = this.ui.aim;
    if (!el) return;
    if (this.eye < 0.25) {
      el.classList.remove('show', 'near');
      return;
    }
    _aim.copy(mouth).addScaledVector(this.player.heading, 4).project(this.camera);
    if (_aim.z > 1) {
      el.classList.remove('show', 'near');
      return;
    }
    const w = this.renderer.domElement.clientWidth;
    const h = this.renderer.domElement.clientHeight;
    el.style.left = `${Math.round((_aim.x * 0.5 + 0.5) * w)}px`;
    el.style.top = `${Math.round((-_aim.y * 0.5 + 0.5) * h)}px`;
    el.classList.add('show');
    // the marker gets stronger when food is close enough to reach
    const L = this.design.length;
    const food = this.life.nearestFood(mouth, 2.0 + L * 0.7, L);
    el.classList.toggle('near', !!food && food.dist < this.foodReach(food, L));
  }

  /* how close the mouth must be to eat this kind of food. The mouth is a
     wide scoop: food is caught when it touches the lips, not the centre. */
  foodReach(food, L) {
    if (food.type === 'hunter') return 1.25 + L * 0.45;
    if (food.type === 'plankton') return 1.3 + L * 0.5;
    if (food.type === 'plant') return 1.25 + L * 0.45;
    return 1.15 + L * 0.4;
  }

  /* take the pulse away at once: new swim, death or the end card */
  clearPulse() {
    this.pulseT = 0;
    this.pulseCool = 0;
    if (this.pulseLight) this.pulseLight.intensity = 0;
    if (this.world) this.world.setPulse(0);
    if (this.waterPass) {
      this.waterPass.uniforms.uPulse.value = 0;
      this.waterPass.uniforms.uRing.value = 0;
    }
  }

  updatePulse(dt) {
    this.pulseCool = Math.max(0, this.pulseCool - dt);
    this.pulseT = Math.max(0, this.pulseT - dt * 0.7);
    if (this.pulseLight) this.pulseLight.intensity = Math.max(0, this.pulseLight.intensity - dt * 22);
    // the whole place gets a little brighter while the ring is out, so the
    // pulse shows the water even where the sun never reaches
    if (this.world) this.world.setPulse(this.pulseT * this.pulseT);
    if (!this.waterPass) return;
    this.waterPass.uniforms.uPulse.value = Math.min(1, this.pulseT * 1.3);
    if (this.pulseT <= 0) {
      this.waterPass.uniforms.uRing.value = 0;
      return;
    }
    // the ring starts at the fish on the screen and runs out to the edges
    const u = this.waterPass.uniforms;
    _v.copy(this.player.pos).project(this.camera);
    // at the eyes the fish sits on the camera, so the ring starts at the middle
    const near = this.player.pos.distanceTo(this.camera.position) < 1.6;
    if (near || _v.z > 1) u.uCenter.value.set(0.5, 0.5);
    else u.uCenter.value.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5);
    u.uRingAmt.value = clamp((this.player.depth - 4) / 30, 0.6, 1);
    u.uRing.value = (1 - this.pulseT) * 1.15;
  }

  /* --------------------------------------------------------------- treasure */
  onTreasure(t) {
    this.treasure.take(t);
    this.run.treasure = (this.run.treasure || 0) + 1;
    this.sfx.treasure();
    this.burst(t.group.position, 18, 1.2);
    this.stats.food = Math.min(100, this.stats.food + 25);
    this.stats.health = Math.min(100, this.stats.health + 8);
    if (this.mode.id === 'growth') this.addGrowth(0.2);
    this.showHint(`Treasure found · ${this.run.treasure} in this swim`, 4200);
    this.updateHud(true);
  }

  /* ---------------------------------------------------------------- radar */
  drawRadar() {
    const cv = this.ui.radar;
    const ctx = this.radarCtx;
    if (!cv || !ctx || !this.player || !this.life) return;
    const W = cv.width;
    const H = cv.height;
    const cx = W / 2;
    const cy = H / 2;
    const R = W / 2 - 8;
    const range = 26;

    ctx.clearRect(0, 0, W, H);
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(3, 16, 26, 0.55)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(140, 220, 255, 0.3)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(140, 220, 255, 0.12)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (R * i) / 3, 0, Math.PI * 2);
      ctx.stroke();
    }

    // the field of vision: two lines spread out from the fish to the rim, so
    // you see how wide the view ahead is. It matches the camera lens.
    const half = clamp(
      Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * (this.camera.aspect || 1.6)),
      0.2,
      1.15
    );
    const up = -Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R - 1, up - half, up + half);
    ctx.closePath();
    ctx.fillStyle = 'rgba(111, 230, 255, 0.1)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(111, 230, 255, 0.65)';
    ctx.lineWidth = 2.5;
    for (const s of [-1, 1]) {
      const a = up + s * half;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * (R - 1), cy + Math.sin(a) * (R - 1));
      ctx.stroke();
    }

    // the sweep
    const sweep = (this.time * 0.9) % (Math.PI * 2);
    const grad = ctx.createLinearGradient(cx, cy, cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
    grad.addColorStop(0, 'rgba(111, 230, 255, 0.3)');
    grad.addColorStop(1, 'rgba(111, 230, 255, 0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
    ctx.stroke();

    // the fish looks up the screen, so forward is up
    const h = this.player.heading;
    const px = this.player.pos.x;
    const pz = this.player.pos.z;
    const put = (x, z, color, size, ring) => {
      const dx = x - px;
      const dz = z - pz;
      const fwd = dx * h.x + dz * h.z;
      const side = -dx * h.z + dz * h.x;
      const bx = cx + (side / range) * R;
      const by = cy - (fwd / range) * R;
      if (Math.hypot(bx - cx, by - cy) > R - 4) return;
      ctx.beginPath();
      ctx.arc(bx, by, size, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      if (ring) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(bx, by, size + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    for (const s of this.life.schools) {
      for (const m of s.members) if (m.alive) put(m.pos.x, m.pos.z, 'rgba(140, 242, 174, 0.85)', 3);
    }
    for (const hu of this.life.hunters) {
      if (hu.alive) put(hu.pos.x, hu.pos.z, 'rgba(255, 106, 106, 0.95)', 4.5, true);
    }
    for (const j of this.life.jellies) {
      if (j.alive) put(j.pos.x, j.pos.z, 'rgba(255, 150, 220, 0.7)', 2.5);
    }
    if (this.world && this.world.hides) {
      for (const hd of this.world.hides) {
        if (!(hd.coolUntil > this.run.time)) put(hd.x, hd.z, 'rgba(111, 230, 255, 0.65)', 2.5);
      }
    }
    if (this.treasure) {
      // a chest shows on the radar only while a pulse is still on it
      for (const t of this.treasure.items) if (!t.taken && t.ping > 0) put(t.x, t.z, 'rgba(255, 211, 106, 0.95)', 4);
    }

    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#eaf7ff';
    ctx.fill();
  }

  /* ---------------------------------------------------------------- input */
  bindInput() {
    const canvas = this.canvas;

    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      // a key held down repeats: a toggle must act once, not on every repeat
      if (!e.repeat) {
        if (e.code === 'KeyV' && this.state === 'swim') this.toggleVision();
        if (e.code === 'KeyM') this.toggleSound();
        if (e.code === 'KeyF') this.pulse();
      }
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.pointer.dragging = false;
    });

    canvas.addEventListener('click', () => {
      if (this.state === 'swim') this.lockPointer();
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (document.pointerLockElement === canvas) return;
      this.pointer.dragging = true;
      this.pointer.id = e.pointerId;
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
    });
    window.addEventListener('pointerup', () => {
      this.pointer.dragging = false;
      this.pointer.id = null;
    });

    document.addEventListener('mousemove', (e) => {
      const locked = document.pointerLockElement === canvas;
      if (!locked && !this.pointer.dragging) return;
      const dx = locked ? e.movementX || 0 : e.clientX - this.pointer.x;
      const dy = locked ? e.movementY || 0 : e.clientY - this.pointer.y;
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;

      if (this.state === 'design') {
        this.spin += dx * 0.01;
        return;
      }
      if (this.state !== 'swim') return;
      const sens = locked ? 0.0022 : 0.0055;
      this.aimYaw -= dx * sens;
      this.aimPitch = clamp(this.aimPitch - dy * sens * 0.8, -1.1, 1.1);
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointer.locked = document.pointerLockElement === canvas;
    });

    // a coarse pointer swims on its own, and drags to steer
    this.touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    document.documentElement.classList.toggle('is-touch', !!this.touch);

    canvas.addEventListener('touchstart', (e) => {
      if (this.state !== 'swim' || !e.touches[0]) return;
      this.pointer.dragging = true;
      this.pointer.x = e.touches[0].clientX;
      this.pointer.y = e.touches[0].clientY;
    }, { passive: true });
    canvas.addEventListener('touchmove', (e) => {
      if (this.state !== 'swim' || !e.touches[0]) return;
      const t = e.touches[0];
      this.aimYaw -= (t.clientX - this.pointer.x) * 0.006;
      this.aimPitch = clamp(this.aimPitch - (t.clientY - this.pointer.y) * 0.005, -1.1, 1.1);
      this.pointer.x = t.clientX;
      this.pointer.y = t.clientY;
    }, { passive: true });
    canvas.addEventListener('touchend', () => {
      this.pointer.dragging = false;
    }, { passive: true });
  }

  lockPointer() {
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (err) {
      /* the drag fallback still works */
    }
  }

  toggleSound() {
    const on = this.music.toggle();
    this.sfx.on = on;
    this.settings.sound = on;
    this.saveSettings();
    this.syncSettings();
  }

  toggleVision() {
    this.vision = this.vision > 0.5 ? 0 : 1;
    this.showHint(this.vision
      ? 'Deep sight on · V to turn it off'
      : this.touch
        ? 'Tap Swim to go · drag to steer'
        : 'Mouse steers · W glide · Shift burst · Space up · C down', 4000);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    // the composer sizes its buffers and every pass, bloom and water included
    if (this.composer) this.composer.setSize(w, h);
    // the ring of the pulse stays round on a wide screen
    if (this.waterPass) this.waterPass.uniforms.uAspect.value = w / h;
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    if (this.designCamera) {
      this.designCamera.aspect = w / h;
      this.designCamera.updateProjectionMatrix();
      this.layoutDesign();
    }
  }

  /* ----------------------------------------------------------------- loop */
  animate() {
    requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.time += dt;
    this.waterPass.uniforms.uTime.value = this.time;

    if (this.state === 'design' || this.state === 'loading') {
      this.updateDesign(dt);
      this.renderPass.scene = this.designScene;
      this.renderPass.camera = this.designCamera;
      this.waterPass.uniforms.uDepth.value = 0;
      this.waterPass.uniforms.uVision.value = 0;
      this.waterPass.uniforms.uHurt.value = 0;
      this.waterPass.uniforms.uPulse.value = 0;
      this.waterPass.uniforms.uSpeed.value = 0;
      this.waterPass.uniforms.uRing.value = 0;
      this.bloom.strength = 0.26;
      this.composer.render();
      return;
    }

    if (this.state === 'swim') {
      this.updateSwim(dt);
      this.updateHud();
    } else if (this.state === 'dying') {
      this.updateDying(dt);
    }
    if (!this.scene) return;

    this.renderPass.scene = this.scene;
    this.renderPass.camera = this.camera;
    this.composer.render();
  }

  updateDesign(dt) {
    if (!this.previewFish) return;
    this.spin += dt * 0.28;
    this.previewHolder.rotation.y = this.spin;
    this.previewFish.position.y = Math.sin(this.time * 1.1) * 0.025;
    this.previewFish.rotation.z = Math.sin(this.time * 0.85) * 0.02;
    const u = this.previewFish.userData.bodyMat.userData.u;
    u.uPhase.value = this.time * 4.4;
    u.uSwimSpeed.value = 0;
    this.previewFish.userData.finMat.userData.u.uPhase.value = u.uPhase.value;
    updateEyeVisibility(this.previewFish, this.designCamera.position, dt);
    this.dust.rotation.y += dt * 0.02;
    this.dust.position.y = Math.sin(this.time * 0.3) * 0.1;
  }

  /* ---------------------------------------------------------------- swim */
  updateSwim(dt) {
    if (this.state !== 'swim') return;
    const k = this.keys;
    const L = this.design.length;

    let thrust = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    // touch screen: a finger on the water swims, and the Swim button keeps
    // the fish going on its own. Tap it again and the fish glides to a stop,
    // so rest comes back and the camera shows the fish again.
    if (this.touch) thrust = this.pointer.dragging || this.autoSwim ? 1 : 0;

    // the fish follows where you point it
    let turn = wrap(this.aimYaw - this.player.yaw) * 2.4;
    let climb = (this.aimPitch - this.player.pitch) * 2.6;

    if (k.has('KeyA')) turn += 1.6;
    if (k.has('KeyD')) turn -= 1.6;
    if (k.has('Space')) climb += 1.4;
    if (k.has('KeyC')) climb -= 1.4;
    turn = clamp(turn, -1, 1);
    climb = clamp(climb, -1, 1);

    const input = {
      thrust: clamp(thrust, -1, 1),
      turn,
      climb,
      sprint: k.has('ShiftLeft') || k.has('ShiftRight'),
      rest: k.has('KeyR'),
    };

    this.player.update(dt, input, this.world);
    this.updateNeeds(dt, input);
    if (this.state !== 'swim') return;
    this.updateHide(dt);
    // the music follows the wave where the fish swims
    this.music.update(dt, this.player.depth, this.world.t, this.place.wave);
    if (Math.random() < dt * 0.4) this.sfx.bubble();

    // the food cycle tells the player when the water turns rich or thin
    const note = this.life.takeNote();
    if (note && this.run.time > 10) this.showHint(note, 5200);

    // keys steer the fish directly, so the aim follows it
    if (k.has('KeyA') || k.has('KeyD') || k.has('Space') || k.has('KeyC')) {
      this.aimYaw = this.player.yaw;
      this.aimPitch = this.player.pitch;
    }

    updateEyeVisibility(this.player.body, this.camera.position, dt);

    // --- eat what the mouth touches
    const mouth = _mouth.copy(this.player.pos).addScaledVector(this.player.heading, L * 0.5);
    if (this.player.speed > 0.7) this.life.attract(mouth, 3.2, dt);
    const food = this.life.nearestFood(mouth, 1.35 + L * 0.62, L);
    // food is caught as soon as it touches the mouth
    if (food && food.dist < this.foodReach(food, L)) this.onEat(food);
    this.updateAim(mouth);

    this.life.update(dt, this.time, {
      pos: this.player.pos,
      size: L,
      heading: this.player.heading,
      speed: this.player.speed,
    }, this.camera.position);

    if (this.life.hunters.some((h) => h.alive && (h.state === 'stalk' || h.state === 'lunge'))) {
      this.tip('hunt', 'A hunter hunts you · out-swim it or hide in a cave (cyan on the radar)');
    }
    if (this.mode.id === 'growth' && this.life.hunters.some((h) => h.alive && L > h.size * 1.05)) {
      this.tip('huntprey', 'A hunter is smaller than you · bite it to eat it');
    }

    if (this.life.playerHit) {
      this.hurt = 1;
      this.shake = 0.55;
      this.sfx.hurt();
      this.player.pos.addScaledVector(this.life.hitDir, 0.5);
      this.burst(this.player.pos, 14, 0.9);
      this.stats.health -= HUNTER_HIT_DAMAGE * this.hitDamageFactor();
    }
    this.hurt = Math.max(0, this.hurt - dt * 1.6);
    this.shake = Math.max(0, this.shake - dt * 1.8);

    this.updateBursts(dt);
    this.updateSand(dt);
    this.updatePulse(dt);

    // sand lifts when you swim low. Gold dust lifts from a buried chest, so a
    // careful swimmer sees the colour of the sand ahead.
    // the height of the belly over the bed: a long fish swims higher than a
    // short one and still stirs the sand under it
    const above = this.player.pos.y - floorAt(this.player.pos.x, this.player.pos.z) - this.player.radius * 1.15;
    if (above < 1.3 && this.player.speed > 1.1) {
      this.sandT += dt * (0.7 + this.player.speed * 0.4);
      if (this.sandT > 0.32) {
        this.sandT = 0;
        const chest = this.treasure && this.treasure.at(this.player.pos.x, this.player.pos.z, 5);
        if (chest) this.sandPuff(6, true, _v.set(chest.x, chest.baseY + 0.42, chest.z));
        else this.sandPuff(6, false);
        if (Math.random() < 0.22) this.sfx.sand();
      }
    } else {
      this.sandT = 0;
    }

    if (this.treasure) {
      const found = this.treasure.update(dt, this.time, this.player);
      for (const t of found) this.onTreasure(t);
    }

    this.world.update(dt, this.camera, this.player.pos, this.player);
    this.updateCamera(dt);

    const depth = this.player.depth;
    const d = clamp((depth - 6) / 58, 0, 1);
    this.waterPass.uniforms.uDepth.value = d;
    this.waterPass.uniforms.uVision.value = this.vision;
    this.waterPass.uniforms.uHurt.value = this.hurt;
    this.waterPass.uniforms.uSpeed.value = clamp(this.player.speed / Math.max(0.001, this.player.maxSpeed), 0, 1);
    this.bloom.strength = 0.3 + this.vision * 0.04 + this.pulseT * 0.12;
    this.renderer.toneMappingExposure = 1.0 + (this.vision ? 0.12 : 0) - d * 0.04;
  }

  updateCamera(dt) {
    const p = this.player;
    const fwd = p.heading;
    const L = this.design.length;
    // A phone shows a tall, narrow picture. There the camera sits farther back
    // and nearer the middle line, so the whole fish fits across the screen.
    const narrow = clamp((1.25 - (this.camera.aspect || 1.6)) / 0.8, 0, 1);
    // A tiny fry (Growth mode starts at 5 cm) gets a closer camera, so the
    // fish and every step of its growth stay easy to see. The camera pulls in
    // fast when the fish is small and meets the normal view at 75 cm. The
    // offsets below shrink with it.
    const fullBase = 1.8 + L * 0.75;
    const base = this.mode.id === 'growth' && L < 0.75
      ? 0.55 + Math.pow(L / 0.75, 1.2) * (2.3625 - 0.55)
      : fullBase;
    const camK = base / fullBase;
    const dist = base * (1 + 0.35 * narrow);
    // How low the fish is over the sand: 1 at the floor, 0 two metres up.
    const low = clamp(1 - (p.pos.y - floorAt(p.pos.x, p.pos.z) - 0.3) / 2.2, 0, 1);

    // When the fish swims forward, the camera lifts over its back and settles
    // at its eyes, so you look out as the fish does. It eases back behind the
    // fish when you slow down.
    const speed = clamp(p.speed / Math.max(0.001, p.maxSpeed), 0, 1);
    const wantEye = speed > 0.45 ? 1 : 0;
    this.eye += (wantEye - this.eye) * damp(wantEye > this.eye ? 2.2 : 1.5, dt);
    const eye = this.eye * this.eye * (3 - 2 * this.eye);
    const arc = Math.sin(Math.PI * eye);

    // Over the sand the camera comes down, so the fish and the dust it lifts
    // are not pushed to the bottom edge of the view.
    // Behind the fish the camera sits over its back and a little to one side,
    // so you see the whole fish from tail to snout and not just its tail. At
    // the eyes it moves just past the snout tip and drops to the eye line.
    _right.crossVectors(fwd, UP);
    if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
    else _right.normalize();
    _camTarget.copy(p.pos).addScaledVector(fwd, -dist + (dist + L * 0.78) * eye);
    // the same side angle at every distance, so a narrow screen still shows
    // the fish from three quarters and not as a body seen from straight behind
    _camTarget.addScaledVector(_right, (0.42 + L * 0.2) * camK * (dist / base) * (1 - 0.45 * narrow) * (1 - eye));
    _camTarget.y += (0.22 + L * 0.08) * camK * (1 - eye) * (1 - 0.45 * low) + (0.03 + L * 0.02) * eye;
    // the arc lifts the camera over the fish's own back on the way to the
    // eyes, so it never slides through the body
    _camTarget.y += (0.5 + L * 0.3) * camK * arc * (1 - 0.45 * low);

    // keep the camera inside the water and out of the rocks
    clampToPlace(this.place, _camTarget, 0.4);
    const fl = floorAt(_camTarget.x, _camTarget.z) + 0.65;
    if (_camTarget.y < fl) _camTarget.y = fl;
    if (_camTarget.y > -0.85) _camTarget.y = -0.85;

    if (this.world.solidAt(_camTarget.x, _camTarget.y, _camTarget.z, 0.4)) {
      // pull it in toward the fish, step by step
      let free = false;
      for (let i = 1; i <= 7; i++) {
        const t = 1 - i / 8;
        _v.copy(p.pos).lerp(_camTarget, t);
        if (!this.world.solidAt(_v.x, _v.y, _v.z, 0.35)) {
          _camTarget.copy(_v);
          free = true;
          break;
        }
      }
      // no free spot at all: sit just over the fish, so a rock never fills the view
      if (!free) {
        _camTarget.copy(p.pos).addScaledVector(fwd, -0.95);
        _camTarget.y += 0.32;
      }
    }

    // at the eyes the camera is fixed to the fish, so it never lags into the head
    this.camera.position.lerp(_camTarget, Math.min(1, damp(7.5, dt) + eye * eye));
    // a slow float of the view while the fish rests, so you feel the water hold you
    const drift = (1 - Math.min(1, speed / 0.3)) * (1 - eye);
    if (drift > 0.01) {
      this.camera.position.x += Math.sin(this.time * 0.62) * 0.03 * drift;
      this.camera.position.y += Math.sin(this.time * 0.97) * 0.035 * drift;
    }

    // Over the sand the camera looks down at the floor, which keeps the fish
    // and the lifted sand in the middle of the view.
    const ahead = (1.7 + L * 0.6) * camK * (1 - 0.5 * low * (1 - eye)) + eye * (5.5 - 2.2 * low);
    _camLook.copy(p.pos).addScaledVector(fwd, ahead);
    _camLook.y += (0.06 - 0.62 * low) * (1 - eye) + (0.02 - 0.34 * low) * eye;
    if (low > 0.01) {
      // never look into the sand, and never above the fish: a rising floor
      // ahead must not tip the view up and push the fish out of the frame
      const lookFloor = floorAt(_camLook.x, _camLook.z) + 0.35;
      if (_camLook.y < lookFloor) _camLook.y = lookFloor;
      if (_camLook.y > p.pos.y + 0.05) _camLook.y = p.pos.y + 0.05;
    }
    this.camAim.lerp(_camLook, Math.min(1, damp(9, dt) + eye * eye));
    this.camera.lookAt(this.camAim);
    // the camera banks with the fish: a right lean rolls the view clockwise
    this.camera.rotateZ(-p.roll * (0.24 - eye * 0.1));

    if (this.shake > 0) {
      const s = this.shake * 0.09;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }

    // a narrow picture also gets a wider view, so the fish and the water
    // ahead both stay in the frame
    const ratio = clamp(p.speed / p.maxSpeed, 0, 1);
    const fov = 58 + narrow * 12 + ratio * 6 + p.burst * 3;
    if (Math.abs(this.camera.fov - fov) > 0.02) {
      this.camera.fov += (fov - this.camera.fov) * damp(3.5, dt);
      this.camera.updateProjectionMatrix();
    }
  }

  /* a predator bite is scaled by the mode and, in Predator rounds, by the
     round number, so each round bites a little harder */
  hitDamageFactor() {
    const base = this.mode.damage || 0;
    if (this.mode.id === 'predator' && this.predInfo) return base * this.predInfo.hunterDamage;
    return base;
  }

  /* ---------------------------------------------------------- rules of the run */
  updateNeeds(dt, input) {
    const m = this.mode;
    const st = this.stats;
    const speed = Math.min(1.2, this.player.speed / Math.max(1, this.player.maxSpeed));

    if (m.food > 0) st.food -= m.food * dt * (0.5 + 0.75 * speed);

    // each mode has its own rest rate: the explorer tires slowly, the survivor fast
    const still = input.rest || this.player.speed < 0.4;
    // a sprint costs rest only while the fish really thrusts, not while it glides with Shift held
    const burst = input.sprint && input.thrust > 0;
    st.rest += (still ? 12 : -m.rest * (0.9 + (burst ? 4.4 : 0))) * dt;

    if (st.food <= 0) st.health -= 2.6 * dt;
    // the explorer has no danger and no hunger: low rest only slows the fish
    if (st.rest <= 0 && m.id !== 'explore') st.health -= 1.3 * dt;
    // no healing while a cave is draining you: the drain must win. Food heals
    // most of the damage; time alone gives only a very slow trickle back.
    if (st.health > 0 && st.health < 100 && !this.hideDrain && st.food > 0) st.health += HEALTH_TIME_REGEN * dt;

    st.food = clamp(st.food, 0, 100);
    st.rest = clamp(st.rest, 0, 100);
    st.health = clamp(st.health, 0, 100);
    this.player.tired = st.rest < 12;

    this.run.time += dt;

    // Growth mode: swimming keeps evolution moving, and each new step of the
    // ladder eases in as a short, clear swell in size
    if (m.id === 'growth') {
      const L = this.player.design.length;
      // the food chain cools down: 10 s without food drops the multiplier to 0.5
      this.run.comboT += dt;
      if (this.run.comboT >= GROWTH_CHAIN_WINDOW) this.run.combo = GROWTH_CHAIN_BASE;
      const move = clamp(this.player.speed / Math.max(0.001, this.player.maxSpeed), 0, 1.4);
      if (move > 0.05) {
        // growth rate = current level x multiplier x movement x food
        // food is the fuel: below GROWTH_FOOD_FLOOR motion adds no growth
        const level = this.run.stage + 1;
        const foodK = clamp((st.food - GROWTH_FOOD_FLOOR) / (100 - GROWTH_FOOD_FLOOR), 0, 1);
        this.addGrowth(level * GROWTH_XP_RATE * move * foodK * dt);
      }
      const to = this.run.growTarget || 0;
      if (to > L + 0.0005) {
        const next = Math.min(to, L + Math.max(0.0006, (to - L) * Math.min(1, dt * 3.2)));
        this.player.setSize(next);
        this.design.length = this.player.design.length;
      }
    }
    this.run.size = this.player.design.length;
    // the HUD keeps showing the old best until this swim passes it
    this.run.beatBest = this.run.best > 0 && this.run.time > this.run.best;
    // short tips when a bar runs low, so the player knows what to do
    if (m.food > 0 && st.food < 20) this.tip('food', m.id === 'growth' ? 'Food is low · eat to keep growing' : 'Food is low · eat fish, plankton or leaves');
    if (st.rest < 30) this.tip('rest', this.touch ? 'Rest is low · slow down to get it back' : 'Rest is low · slow down or hold R to rest');
    if (st.health < 35) this.tip('hurt', this.life.hunters.length ? 'Health is low · eat to heal and hide from hunters' : 'Health is low · eat to heal');
    this.run.deepest = Math.max(this.run.deepest, this.player.depth);
    const mm = Math.floor(this.run.time / 60);
    const ss = Math.floor(this.run.time % 60);
    this.run.clock = `${mm}:${String(ss).padStart(2, '0')}`;

    this.seen.add(zoneAt(this.place, this.player.depth));
    this.run.placesSeen = this.seen.size;

    const top = SIZE_STEPS[SIZE_STEPS.length - 1];
    if (m.id === 'growth' && this.run.stage >= SIZE_STEPS.length - 1 && this.player.design.length >= top - 0.001) this.end(true);
    else if (m.id === 'predator' && this.run.eaten >= this.run.goalEat) this.end(true);
    else if (m.id !== 'explore' && st.health <= 0) this.die();
  }

  onEat(food) {
    this.life.eat(food);
    this.player.bite();
    this.bites++;
    const hunter = food.type === 'hunter';
    const fish = food.type === 'fish';
    const plant = food.type === 'plant';
    this.burst(food.pos, hunter ? 20 : fish ? 12 : plant ? 6 : 4, hunter ? 0.8 : 0.5);
    this.sfx.bite(hunter ? 1 : fish ? 1 : 0.6);
    const m = this.mode;
    const foodGain = hunter ? 36 : fish ? 28 : plant ? 10 : 8;
    const heal = hunter ? 16 : fish ? 10 : plant ? 3 : 2;
    if (m.food > 0) this.stats.food = Math.min(100, this.stats.food + foodGain);
    // food also heals, so a good meal can save a bad swim
    this.stats.health = Math.min(100, this.stats.health + heal);
    if (fish || hunter) {
      this.sfx.grow();
      if (m.id === 'predator' && fish) this.run.eaten++;
    }
    if (m.id === 'growth') {
      // Growth mode: a meal pushes the evolution forward. A fish adds more
      // when it is close to your own size; a smaller hunter is a big meal.
      // The meal also feeds the food chain: it starts at 1.0, and each meal
      // within 10 s of the last adds 0.1.
      const run = this.run;
      const prevCombo = run.combo;
      if (run.combo >= GROWTH_CHAIN_START && run.comboT < GROWTH_CHAIN_WINDOW) {
        run.combo = Math.round((run.combo + GROWTH_CHAIN_STEP) * 10) / 10;
      } else {
        run.combo = GROWTH_CHAIN_START;
      }
      run.comboT = 0;
      this.popCombo(run.combo - prevCombo);
      const len = fish && food.ref && food.ref.school ? food.ref.school.design.length : 0.4;
      if (hunter) {
        const hs = (food.ref && food.ref.size) || len;
        this.addGrowth(0.2 + 0.25 * Math.min(1, hs / Math.max(0.05, this.player.design.length)));
      } else if (fish) {
        const rel = Math.min(1, len / Math.max(0.05, this.player.design.length));
        this.addGrowth(0.1 + 0.2 * rel);
      } else if (food.type === 'jelly') this.addGrowth(0.06);
      else if (plant) this.addGrowth(0.03);
      else this.addGrowth(0.02);
    } else if (m.id === 'survival') {
      // Survival: every meal adds a little size, and fish add the most
      const len = fish && food.ref && food.ref.school ? food.ref.school.design.length : 0.4;
      this.growFish(fish ? len * 0.09 : food.type === 'jelly' ? 0.004 : 0.002, 2.5);
    }
  }

  /* a meal that raises the multiplier pops it on the HUD: the number jumps,
     the chip flashes gold and the gain (+0.1, or +0.5 from the base 0.5)
     floats up for a moment */
  popCombo(gain) {
    const c = this.ui && this.ui.growCombo;
    if (!c || this.mode.id !== 'growth' || !(gain > 0.0001)) return;
    this.ui.gcStep.textContent = `+${gain.toFixed(1)}`;
    c.classList.remove('bump');
    void c.offsetWidth;
    c.classList.add('bump');
  }

  /* Growth mode: the evolution ladder. Each rung needs level x MULT points
     of growth, fed by eating and by swimming. The food chain multiplier
     (1.0, 1.1, 1.2..., or 0.5 with no food for 10 s) scales every point. */
  addGrowth(points) {
    const run = this.run;
    if (this.mode.id !== 'growth' || !run || run.stage >= SIZE_STEPS.length - 1) return;
    run.growth = (run.growth || 0) + points * (run.combo || GROWTH_CHAIN_BASE);
    while (run.growth >= (run.need || 1) && run.stage < SIZE_STEPS.length - 1) {
      run.growth -= run.need || 1;
      run.stage++;
      this.evolveStep();
    }
    if (run.stage >= SIZE_STEPS.length - 1) run.growth = 0;
  }

  evolveStep() {
    const st = this.run.stage;
    const len = SIZE_STEPS[st];
    this.run.growTarget = len;
    // the next level costs level x multiplier points
    this.run.need = (st + 1) * GROWTH_LEVEL_MULT;
    this.sfx.grow();
    const top = st >= SIZE_STEPS.length - 1;
    this.showHint(
      top ? `Top size · ${fmtSize(len)} · you made it` : `Evolved · ${fmtSize(len)} · next ${fmtSize(SIZE_STEPS[st + 1])}`,
      2800,
      1
    );
    this.updateHud(true);
  }

  /* Survival growth: the player grows with good eating, up to a cap that is a
     multiple of the starting length. */
  growFish(add, capMul) {
    const before = this.player.design.length;
    const next = Math.min(this.startLength * capMul, before + add);
    if (next <= before + 1e-5) return;
    this.player.setSize(next);
    this.design.length = this.player.design.length;
    // in Survival, say when the fish passes another 0.25 m
    if (this.mode.id === 'survival') {
      const step = 0.25;
      if (Math.floor(next / step) > Math.floor(before / step)) {
        this.showHint(`You grew · ${next.toFixed(1)} m · hunters grow too`, 3000, 1);
      }
    }
  }

  /* --------------------------------------------------------------- hiding */
  updateHide(dt) {
    const chip = this.ui.hide;
    const hides = this.world.hides;
    if (!chip) return;
    if (!hides || !hides.length) {
      chip.className = 'hidden';
      return;
    }
    const p = this.player.pos;
    let inside = null;
    let best = 1e9;
    for (const h of hides) {
      const d = Math.hypot(p.x - h.x, p.y - h.y, p.z - h.z);
      if (d < h.r && d < best) {
        best = d;
        inside = h;
      }
    }

    if (inside !== this.curHide) {
      const old = this.curHide;
      // a cave that held you is closed for a while
      if (old && old.t >= 5) old.coolUntil = this.run.time + 15;
      this.curHide = inside;
      if (inside) {
        inside.t = 0;
        inside.calmed = false;
        inside.warned = false;
      }
    }

    if (!this.curHide) {
      this.hideDrain = false;
      chip.className = 'hidden';
      return;
    }

    const h = this.curHide;
    const cooling = h.coolUntil > 0 && this.run.time < h.coolUntil;
    const left = Math.max(0, Math.ceil(h.coolUntil - this.run.time));
    chip.classList.remove('hidden');

    if (cooling) {
      this.hideDrain = false;
      chip.className = 'warn';
      chip.innerHTML = `<b>Spot used</b><span>${left} s</span>`;
      h.glow.material.color.setHex(0x6a7f8a);
      return;
    }

    h.t += dt;
    this.hideDrain = h.t > 10;
    if (h.t > 10) {
      this.stats.health -= 4.5 * dt;
      if (!h.warned) {
        h.warned = true;
        this.sfx.warn();
      }
      chip.className = 'bad';
      chip.innerHTML = `<b>Too long</b><span>move out · ${h.t.toFixed(1)} s</span>`;
      h.glow.material.color.setHex(0xff5a5a);
    } else if (h.t > 5) {
      chip.className = 'good';
      chip.innerHTML = '<b>Hidden</b><span>hunters lost you</span>';
      h.glow.material.color.setHex(0x6bff9a);
      if (!h.calmed) {
        h.calmed = true;
        this.sfx.safe();
        this.life.calmFor(8);
      }
    } else {
      chip.className = '';
      chip.innerHTML = `<b>Hiding</b><span>${(5 - h.t).toFixed(1)} s</span>`;
      h.glow.material.color.setHex(0x7fe8ff);
    }
  }

  /* -------------------------------------------------------- the death scene */
  die() {
    if (this.state !== 'swim') return;
    this.setAutoSwim(false);
    this.music.setQuiet(true);
    this.sfx.death();
    this.clearPulse();
    this.state = 'dying';
    this.dyingT = 0;
    this.dead = false;
    this.keys.clear();
    if (document.pointerLockElement) document.exitPointerLock();
    this.ui.hud.classList.add('hidden');
    this.stopSing();
    this.ui.bass.classList.add('hidden');
    this.ui.fade.style.opacity = '0';
  }

  updateDying(dt) {
    this.dyingT += dt;
    const p = this.player;
    // the fish rolls over, floats up and stops swimming
    p.roll += (Math.PI - p.roll) * Math.min(1, dt * 1.7);
    p.speed = 0;
    p.phase += dt * 2.4;
    p.pos.y = Math.min(-1.1, p.pos.y + dt * 0.55);
    const u = p.body.userData.bodyMat.userData.u;
    u.uPhase.value = p.phase;
    u.uWiggle.value = 0.04;
    p.body.userData.finMat.userData.u.uPhase.value = p.phase;
    p.body.rotation.z = p.roll;

    // the camera backs away and looks up at the fish
    _camTarget.copy(p.pos).addScaledVector(p.heading, -(3.4 + this.dyingT * 0.9));
    _camTarget.y += 1.2 + this.dyingT * 0.35;
    this.camera.position.lerp(_camTarget, damp(2.4, dt));
    this.camera.lookAt(p.pos.x, p.pos.y + 0.3, p.pos.z);

    this.updateBursts(dt);
    this.world.update(dt, this.camera, p.pos, p);
    this.waterPass.uniforms.uHurt.value = Math.max(0, 0.6 - this.dyingT * 0.5);
    this.waterPass.uniforms.uVision.value = 0;
    this.waterPass.uniforms.uSpeed.value *= Math.max(0, 1 - dt * 2);
    this.bloom.strength = 0.3;

    if (this.dyingT > 1.7) this.ui.fade.style.opacity = '1';
    if (this.dyingT > 2.7 && !this.dead) {
      this.dead = true;
      this.showBass();
    }
  }

  showBass() {
    this.newBest = this.recordRun(false);
    this.ui.bass.classList.remove('hidden');
    this.ui.bassSub.textContent = `${this.place.name} · ${this.mode.name}`;
    this.ui.bassStats.innerHTML = this.statsHtml();
    this.sing();
  }

  /* the small clip: the plaque sways wider, the jaw flaps on the beat and the
     bass sings one line over a short tune. then everything stops, so the card
     sits still while you read it */
  sing() {
    clearTimeout(this.singTimer);
    this.ui.bass.classList.remove('singing');
    void this.ui.bass.offsetWidth; // run the clip again from the top
    this.ui.bass.classList.add('singing');

    const t0 = performance.now();
    const finish = (delay) => {
      clearTimeout(this.singTimer);
      this.singTimer = setTimeout(() => this.ui.bass.classList.remove('singing'), Math.max(0, delay));
    };
    finish(2600); // the clip ends on its own if no sound plays

    if (this.settings.sound === false) return;
    const tune = this.sfx.singBass() * 1000; // the tune under the voice, in ms
    if (tune > 0) finish(tune + 900);
    try {
      if (!('speechSynthesis' in window)) return;
      // a bright, bouncy voice over the tune, so the line sounds sung
      const u = new SpeechSynthesisUtterance('Better luck next time.');
      u.rate = 0.92;
      u.pitch = 1.3;
      u.volume = Math.min(1, 0.45 + this.sfx.level * 0.6);
      // keep the jaw going until the tune has finished too
      u.onend = () => finish(Math.max(300, tune - (performance.now() - t0) + 250));
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch (e) {
      /* some browsers have no voice: the tune plays and the line is on the card */
    }
  }

  stopSing() {
    clearTimeout(this.singTimer);
    this.singTimer = null;
    this.ui.bass.classList.remove('singing');
    this.sfx.stopSing();
    try { window.speechSynthesis.cancel(); } catch (e) { /* no voice, no problem */ }
  }

  statsHtml() {
    const m = this.mode;
    const rows = [
      ['Time', this.run.clock],
      ['Eaten', String(this.bites)],
      ['Size', fmtSize(this.player.design.length)],
      ['Deepest', `${Math.round(this.run.deepest)} m`],
    ];
    rows.push(['Treasure', String(this.run.treasure || 0)]);
    if (m.id === 'predator') {
      rows.push(['Round', String(this.run.round || this.predatorRound)]);
      rows.push(['Goal', `${this.run.eaten} / ${this.run.goalEat}`]);
      const next = this.run.nextRound;
      if (next) rows.push(['Next round', `${next.goal} fish · ${next.styleName} · ${next.mobilityName}${next.hunters ? ` · ${next.hunters} hunters` : ''}`]);
    }
    if (m.id === 'growth') rows.push(['Goal', `Evolve to ${fmtSize(SIZE_STEPS[SIZE_STEPS.length - 1])}`]);
    const best = Number(this.bests[m.id]) || 0;
    if (best && (m.id === 'survival' || m.id === 'growth' || (m.id === 'predator' && this.predatorRound === 1))) {
      rows.push([m.id === 'survival' ? 'Best' : 'Best time', clockText(best) + (this.newBest ? ' · new' : '')]);
    }
    return rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  }

  end(win) {
    if (this.state !== 'swim') return;
    this.music.setQuiet(true);
    if (win) this.sfx.win();
    this.clearPulse();
    this.state = 'over';
    const m = this.mode;
    const predWin = win && m.id === 'predator';
    // Predator: each cleared round opens the next one. The timer record only
    // counts for round 1, so a later round never replaces the first clear.
    if (predWin) this.run.nextRound = predatorRoundInfo(this.predatorRound + 1);
    const recordWin = win && !(m.id === 'predator' && this.predatorRound > 1);
    this.newBest = this.recordRun(recordWin);
    if (document.pointerLockElement) document.exitPointerLock();
    this.keys.clear();
    this.awaitingNextRound = predWin;
    const againBtn = document.getElementById('again');
    if (againBtn) againBtn.textContent = predWin ? 'Next round' : 'Swim again';
    this.ui.endKicker.textContent = predWin ? 'ROUND COMPLETE' : win ? 'YOU MADE IT' : 'THE SWIM ENDS';
    this.ui.endTitle.textContent = predWin ? `Round ${this.predatorRound} cleared` : win ? `${m.name} complete` : 'Your swim is over';
    this.ui.endSub.textContent = predWin
      ? `${this.place.name} · Predator · Round ${this.predatorRound}`
      : `${this.place.name} · ${m.name}`;
    this.ui.endStats.innerHTML = this.statsHtml();
    this.ui.hud.classList.add('hidden');
    this.ui.end.classList.remove('hidden');
  }

  teardown() {
    this.keys.clear();
    if (!this.scene) return;
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const mat of mats) mat.dispose();
    });
    this.scene.clear();
    this.scene = null;
    this.world = null;
    this.life = null;
    this.player = null;
    this.bursts = null;
    this.sand = null;
    this.treasure = null;
    this.pulseLight = null;
  }

  updateHud(force = false) {
    this.hudTimer += 1;
    if (!force && this.hudTimer % 4 !== 0) return;
    if (!this.player) return;
    const depth = this.player.depth;
    const zone = zoneAt(this.place, depth);
    const f = clamp(depth / Math.max(1, this.place.depth), 0, 1);
    if (this.ui.depthM) {
      this.ui.depthM.textContent = `${depth.toFixed(0)} m`;
      this.ui.depthZone.textContent = zone;
      this.ui.depthLoot.textContent = `◇ ${this.run.treasure || 0}`;
      this.ui.gaugeFill.style.height = `${(f * 100).toFixed(1)}%`;
      this.ui.gaugeMark.style.top = `${(f * 100).toFixed(1)}%`;
    }
    if (this.ui.pulseBtn) {
      this.ui.pulseBtn.classList.toggle('cool', this.pulseCool > 0);
      this.ui.pulseBtn.textContent = this.pulseCool > 0 ? `Pulse ${Math.ceil(this.pulseCool)}` : 'Pulse';
    }
    this.drawRadar();
    this.ui.barHealth.style.width = `${this.stats.health.toFixed(1)}%`;
    this.ui.barFood.style.width = `${this.stats.food.toFixed(1)}%`;
    this.ui.barRest.style.width = `${this.stats.rest.toFixed(1)}%`;
    this.ui.goalText.textContent = this.mode.goal(this.run);

    // Growth mode shows a small ruler: [....|    ] from this size to the next
    if (this.ui.growMeter) {
      const grow = this.mode.id === 'growth';
      this.ui.growMeter.classList.toggle('hidden', !grow);
      if (grow) {
        const st = Math.max(0, Math.min(SIZE_STEPS.length - 1, this.run.stage || 0));
        const top = st >= SIZE_STEPS.length - 1;
        const pct = top ? 100 : Math.max(0, Math.min(1, (this.run.growth || 0) / Math.max(0.0001, this.run.need || 1))) * 100;
        this.ui.gmFrom.textContent = fmtSize(SIZE_STEPS[st]);
        this.ui.gmTo.textContent = top ? '' : fmtSize(SIZE_STEPS[st + 1]);
        this.ui.gmFill.style.width = `${pct.toFixed(1)}%`;
        this.ui.gmMark.style.left = `${pct.toFixed(1)}%`;
      }
    }

    // Growth mode shows the meal multiplier and the time left before it
    // drops: 1.0, 1.1, 1.2... with food, 0.5 after 10 s without food
    if (this.ui.growCombo) {
      const grow = this.mode.id === 'growth';
      this.ui.growCombo.classList.toggle('hidden', !grow);
      if (grow) {
        const combo = this.run.combo || GROWTH_CHAIN_BASE;
        const active = combo >= GROWTH_CHAIN_START && this.run.comboT < GROWTH_CHAIN_WINDOW;
        const left = active ? Math.max(0, GROWTH_CHAIN_WINDOW - this.run.comboT) : 0;
        this.ui.gcMult.textContent = `×${combo.toFixed(1)}`;
        this.ui.gcLeft.textContent = active ? `${left.toFixed(1)} s` : 'eat to start';
        this.ui.gcFill.style.width = `${((active ? left : 0) / GROWTH_CHAIN_WINDOW * 100).toFixed(1)}%`;
        this.ui.growCombo.classList.toggle('active', active);
        this.ui.growCombo.classList.toggle('low', active && left <= 3);
      }
    }
  }
}

function rand(a, b) {
  return a + Math.random() * (b - a);
}

function clockText(t) {
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
}

function ringTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.4, 'rgba(220,250,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
