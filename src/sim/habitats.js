import * as THREE from 'three';

/* --------------------------------------------------------------------------
   Places and modes.

   A place is everything about where you swim: the shape of the ground, the
   colour of the water, the light, what grows there and what lives there.
   A mode is the rule: what you must do, and what can hurt you.
-------------------------------------------------------------------------- */

const clamp = THREE.MathUtils.clamp;
const smoothstep = (x, a, b) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/* ---------------------------------------------------------------- noise --- */
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}
export function fbm(x, y) {
  let s = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < 4; i++) {
    s += vnoise(x * f, y * f) * amp;
    f *= 2.03;
    amp *= 0.5;
  }
  return s;
}

const dunes = (x, z, a = 6.2, b = 1.5) =>
  (fbm(x * 0.021 + 3, z * 0.021 - 7) - 0.5) * a + (fbm(x * 0.07, z * 0.07) - 0.5) * b;

const clockText = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/* Growth mode climbs this ladder. Each step is a clear jump in size:
   5 cm, 10 cm, 20 cm, 30 cm, 50 cm, 75 cm, 1 m ... up to 34 m. */
export const SIZE_STEPS = [0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 2, 3, 5, 8, 13, 21, 34];

/* a length in words: small fish in cm, big fish in m */
export function fmtSize(m) {
  if (m < 1) return `${Math.round(m * 100)} cm`;
  const r = Math.round(m * 10) / 10;
  return Number.isInteger(r) ? `${r} m` : `${r.toFixed(1)} m`;
}

/* ----------------------------------------------------------------- modes */
export const MODES = [
  {
    id: 'explore',
    name: 'Explorer',
    blurb: 'Free swim. Nothing hunts you, and you never get hungry.',
    tag: 'No danger · no hunger',
    food: 0,
    rest: 0.22,
    damage: 0,
    goal: (s) => `Free swim · ${s.placesSeen} ${s.placesSeen === 1 ? 'zone' : 'zones'} · ${s.treasure || 0} gold`,
  },
  {
    id: 'growth',
    name: 'Growth',
    blurb: 'Start as a 5 cm fry and evolve. Growth is slow alone. One meal sets a x1.0 growth rate, each meal within 10 s adds 0.1, and a 10 s gap drops it to x0.5. Hunters grow with you.',
    tag: 'Goal · evolve 5 cm → 34 m',
    food: 0.8,
    rest: 0.4,
    damage: 0.5,
    goal: (s) => {
      const i = Math.max(0, Math.min(SIZE_STEPS.length - 1, s.stage ?? 0));
      if (i >= SIZE_STEPS.length - 1) return `Top size · ${fmtSize(SIZE_STEPS[i])}`;
      const pct = Math.floor(Math.max(0, Math.min(1, (s.growth ?? 0) / Math.max(0.0001, s.need || 1))) * 100);
      return `Evolve: ${fmtSize(SIZE_STEPS[i])} → ${fmtSize(SIZE_STEPS[i + 1])} · ${pct}%`;
    },
  },
  {
    id: 'survival',
    name: 'Survival',
    blurb: 'Food drains away. Eat a lot and grow, but hunters grow too. Stay alive as long as you can.',
    tag: 'Goal · stay alive',
    food: 0.75,
    rest: 0.45,
    damage: 1,
    goal: (s) => `Survive ${s.clock} · ${fmtSize(s.size ?? 0)}${s.best > 0 ? (s.beatBest ? ' · new best' : ` · best ${clockText(s.best)}`) : ''}`,
  },
  {
    id: 'predator',
    name: 'Predator',
    blurb: 'You are the hunter. Eat fish to clear a round. Each round brings new fish, new moves and bigger hunters.',
    tag: 'Goal · eat 20 fish · endless rounds',
    food: 1.1,
    rest: 0.5,
    damage: 0.8,
    goal: (s) => `Round ${s.round || 1} · Eat ${s.eaten} of ${s.goalEat}`,
  },
];

export const modeById = (id) => MODES.find((m) => m.id === id) || MODES[0];

/* Predator rounds never stop. Each round has its own fish style and way of
   moving, and is a little harder than the last: a longer goal, more and
   bigger hunters, faster hunters and harder bites. */
export const PREDATOR_STYLES = [
  { name: 'Reef shoals' },
  {
    name: 'Neon darts',
    backs: ['#ff4fa3', '#2ee6ff', '#9dff4f', '#ffd23f'], bellies: ['#fff0f8', '#e8ffff', '#f4ffd8'],
    accents: ['#4a0a3a', '#063a4a', '#1a3a08'], tail: [3, 4], pattern: 1,
    finSize: 1.3, lengthMul: 0.9, girthMul: 1.05, glow: 0.45,
  },
  {
    name: 'Shadow pack',
    backs: ['#1c2634', '#2a2f3c', '#24202e'], bellies: ['#8fb8c8', '#a8bcb4', '#9aa8c8'],
    accents: ['#05080e'], tail: [2], pattern: 2,
    finSize: 1.25, lengthMul: 1.15, girthMul: 0.82, glow: 0.06,
  },
  {
    name: 'Tiger stripes',
    backs: ['#f0a020', '#e0741e', '#e8c838'], bellies: ['#fff4d0', '#ffe8d8', '#fff8c0'],
    accents: ['#2a1408'], tail: [1, 4], pattern: 3,
    finSize: 1.1, lengthMul: 0.95, girthMul: 1.15, glow: 0.2,
  },
  {
    name: 'Spotted giants',
    backs: ['#3c9a78', '#4a7ec8', '#8a62b8'], bellies: ['#d8f4e4', '#dcecff', '#f0e4ff'],
    accents: ['#102a22', '#0a1e40', '#2a1040'], tail: [4], pattern: 4, body: 1,
    finSize: 1.4, lengthMul: 1.2, girthMul: 1.25, glow: 0.3,
  },
  {
    name: 'Ghost school',
    backs: ['#c4e6f0', '#d4d8f0', '#e6e0ce'], bellies: ['#ffffff', '#f4fbff'],
    accents: ['#7aa8c4', '#9a8cc0'], tail: [4, 2], pattern: 0,
    finSize: 1.5, lengthMul: 1.05, girthMul: 1, glow: 0.8,
  },
];

export const PREDATOR_MOBILITY = [
  { id: 'cruise', name: 'cruisers' },
  { id: 'dart', name: 'darters' },
  { id: 'weave', name: 'weavers' },
  { id: 'glide', name: 'gliders' },
  { id: 'hover', name: 'hoverers' },
];

export function predatorRoundInfo(round) {
  const n = Math.max(1, Math.floor(Number(round) || 1));
  const si = (n - 1) % PREDATOR_STYLES.length;
  const mi = (n - 1) % PREDATOR_MOBILITY.length;
  const grow = Math.max(0, n - 2);
  return {
    round: n,
    goal: 20 + 2 * (n - 1),
    hunters: n <= 1 ? 0 : Math.min(7, n),
    hunterRatio: Math.min(2.1, 1.45 + 0.08 * grow),
    hunterSpeed: Math.min(1.65, 1 + 0.07 * grow),
    hunterDamage: Math.min(1.9, 1 + 0.1 * grow),
    styleId: si,
    style: PREDATOR_STYLES[si],
    styleName: PREDATOR_STYLES[si].name,
    mobility: PREDATOR_MOBILITY[mi].id,
    mobilityName: PREDATOR_MOBILITY[mi].name,
  };
}

/* ---------------------------------------------------------------- species */
const sp = (o) => ({ finSize: 1, eyeSize: 1, girth: 0.9, body: 0, tail: 0, pattern: 0, glow: 0.2, eyeColor: 0, ...o });

const REEF_FISH = [
  sp({ name: 'Chromis', length: 0.34, girth: 0.85, tail: 2, pattern: 4, glow: 0.35, eyeSize: 0.9, eyeColor: 1, back: '#f0c040', belly: '#fff6cc', accent: '#8a6000' }),
  sp({ name: 'Damsel', length: 0.4, girth: 0.86, tail: 1, pattern: 2, glow: 0.25, eyeSize: 0.9, back: '#2f9ee0', belly: '#e2f6ff', accent: '#0b3550' }),
  sp({ name: 'Wrasse', length: 0.5, girth: 0.94, body: 2, tail: 3, pattern: 1, eyeSize: 1, eyeColor: 2, back: '#ff7058', belly: '#ffe6c9', accent: '#7a1f10' }),
  sp({ name: 'Sardine', length: 0.46, girth: 0.8, tail: 2, glow: 0.4, eyeSize: 0.9, eyeColor: 1, back: '#8fb8c6', belly: '#f4fcff', accent: '#26454f' }),
  sp({ name: 'Idol', length: 0.62, girth: 1.25, body: 1, tail: 4, pattern: 1, eyeSize: 1.05, back: '#3a5688', belly: '#ffeab6', accent: '#0e1a30' }),
  sp({ name: 'Clownfish', length: 0.3, girth: 1.05, body: 1, tail: 3, pattern: 3, glow: 0.25, eyeSize: 1, back: '#ff7a1e', belly: '#fff2d8', accent: '#f4f4f4' }),
  sp({ name: 'Blue tang', length: 0.42, girth: 1.15, body: 1, tail: 3, pattern: 0, glow: 0.3, eyeSize: 1, eyeColor: 1, back: '#2a6ee0', belly: '#ffe35a', accent: '#102a60' }),
];

const REEF_HUNTERS = [
  sp({ name: 'Barracuda', length: 2.0, girth: 0.85, tail: 2, glow: 0.1, back: '#5d7a86', belly: '#d2e6ec', accent: '#17262f' }),
  sp({ name: 'Grouper', length: 2.3, girth: 1.25, body: 2, tail: 3, pattern: 2, eyeSize: 1, back: '#7a5f3a', belly: '#e6d5aa', accent: '#2c2210' }),
  sp({ name: 'Reef shark', length: 2.9, girth: 0.95, tail: 2, glow: 0.08, eyeSize: 0.95, eyeColor: 2, back: '#4a6b7c', belly: '#dcf0f8', accent: '#0f2029' }),
];

const DEEP_FISH = [
  sp({ name: 'Lanternfish', length: 0.4, girth: 0.8, tail: 2, pattern: 2, glow: 0.9, eyeSize: 1.15, eyeColor: 2, back: '#1c3a58', belly: '#7ff0ff', accent: '#0a1626' }),
  sp({ name: 'Hatchetfish', length: 0.44, girth: 1.3, body: 1, tail: 1, pattern: 0, glow: 0.7, eyeSize: 1.2, eyeColor: 2, back: '#2a2040', belly: '#ffb0e0', accent: '#120a1c' }),
  sp({ name: 'Viperfish', length: 0.55, girth: 0.78, tail: 2, pattern: 4, glow: 0.8, eyeSize: 1, back: '#24143a', belly: '#a86aff', accent: '#0d0618' }),
  sp({ name: 'Oarfish', length: 2.2, girth: 0.32, body: 0, tail: 4, pattern: 4, glow: 0.8, eyeSize: 0.8, back: '#9fb8cc', belly: '#e8f4ff', accent: '#c84a4a' }),
  sp({ name: 'Fangtooth', length: 0.45, girth: 1.5, body: 2, tail: 3, pattern: 2, glow: 0.55, eyeSize: 1.6, eyeColor: 2, back: '#2c1a22', belly: '#7a4a4a', accent: '#120a0c' }),
  sp({ name: 'Blobfish', length: 0.55, girth: 1.7, body: 2, tail: 3, pattern: 0, glow: 0.35, eyeSize: 0.9, back: '#c88a8a', belly: '#f0c8c0', accent: '#6a3a3a' }),
  sp({ name: 'Ghost fish', length: 0.6, girth: 1.1, body: 1, tail: 4, pattern: 0, glow: 0.95, eyeSize: 1, eyeColor: 2, back: '#dff6ff', belly: '#ffffff', accent: '#8ab8d0' }),
];

const DEEP_HUNTERS = [
  sp({ name: 'Angler', length: 3.1, girth: 1.2, body: 2, tail: 1, pattern: 2, glow: 0.35, eyeSize: 1.2, back: '#161c2a', belly: '#4a5a70', accent: '#060a12' }),
  sp({ name: 'Gulper', length: 2.7, girth: 1.35, body: 2, tail: 4, pattern: 0, glow: 0.25, eyeSize: 1, back: '#241a2a', belly: '#6a4a6a', accent: '#0a0610' }),
  sp({ name: 'Deep shark', length: 3.4, girth: 0.95, body: 0, tail: 2, pattern: 0, glow: 0.05, eyeSize: 0.95, eyeColor: 2, back: '#3a5064', belly: '#cfe6f0', accent: '#0a1620' }),
];

const LAKE_FISH = [
  sp({ name: 'Roach', length: 0.4, girth: 0.95, tail: 2, pattern: 0, glow: 0.1, back: '#5a7a5a', belly: '#e8f0d8', accent: '#243a24' }),
  sp({ name: 'Perch', length: 0.48, girth: 1.05, body: 1, tail: 3, pattern: 1, glow: 0.1, back: '#4a7a4a', belly: '#f0e8b0', accent: '#1a3a1a' }),
  sp({ name: 'Bream', length: 0.6, girth: 1.35, body: 2, tail: 3, pattern: 0, glow: 0.08, back: '#6a6050', belly: '#e0d8b8', accent: '#2a2418' }),
  sp({ name: 'Carp', length: 0.85, girth: 1.2, body: 2, tail: 3, pattern: 1, glow: 0.08, back: '#a87a3a', belly: '#f0d89a', accent: '#5a3a14' }),
  sp({ name: 'Tench', length: 0.65, girth: 1.05, body: 1, tail: 3, pattern: 0, glow: 0.08, back: '#4a6a3a', belly: '#d8c86a', accent: '#203018' }),
  sp({ name: 'Catfish', length: 0.9, girth: 1.15, body: 0, tail: 3, pattern: 0, glow: 0.06, eyeSize: 0.7, back: '#4a4030', belly: '#c8b890', accent: '#241c10' }),
];

const LAKE_HUNTERS = [sp({ name: 'Pike', length: 2.2, girth: 0.8, tail: 2, pattern: 2, glow: 0.08, eyeSize: 1.05, back: '#405a34', belly: '#d8e0b0', accent: '#16220f' })];

const RIVER_FISH = [
  sp({ name: 'Minnow', length: 0.24, girth: 0.82, tail: 1, glow: 0.15, back: '#7a8a6a', belly: '#eef4e0', accent: '#2a3222' }),
  sp({ name: 'Trout', length: 0.55, girth: 0.95, tail: 2, pattern: 2, glow: 0.15, back: '#5a7a86', belly: '#ffe8d8', accent: '#1e2e36' }),
  sp({ name: 'Dace', length: 0.34, girth: 0.86, tail: 1, pattern: 0, glow: 0.15, back: '#8a8a6a', belly: '#f2f2dc', accent: '#30301e' }),
  sp({ name: 'Salmon', length: 0.75, girth: 1.0, body: 0, tail: 2, pattern: 2, glow: 0.12, back: '#6a8090', belly: '#ffd8c8', accent: '#c85040' }),
  sp({ name: 'Eel', length: 1.3, girth: 0.35, body: 0, tail: 4, pattern: 0, glow: 0.12, eyeSize: 0.7, back: '#3a5a3a', belly: '#b8c070', accent: '#16240f' }),
  sp({ name: 'Chub', length: 0.5, girth: 1.1, body: 1, tail: 3, pattern: 0, glow: 0.1, back: '#7a8a6a', belly: '#eef0d8', accent: '#30381c' }),
];

const RIVER_HUNTERS = [sp({ name: 'Pike', length: 2.0, girth: 0.78, tail: 2, pattern: 2, glow: 0.08, eyeSize: 1, back: '#42582f', belly: '#dbe2b2', accent: '#161f0f' })];

const POND_FISH = [
  sp({ name: 'Goldfish', length: 0.3, girth: 1.15, body: 2, tail: 4, pattern: 0, glow: 0.2, back: '#e8761e', belly: '#ffd9a0', accent: '#8a3a00' }),
  sp({ name: 'Minnow', length: 0.22, girth: 0.84, tail: 1, glow: 0.2, back: '#7c8a5c', belly: '#eef4d8', accent: '#2a3220' }),
  sp({ name: 'Rudd', length: 0.32, girth: 0.92, tail: 1, pattern: 0, glow: 0.15, back: '#b08a3a', belly: '#f4ecd0', accent: '#4a3410' }),
];

const TANK_FISH = [
  sp({ name: 'Goldfish', length: 0.26, girth: 1.2, body: 2, tail: 4, pattern: 0, glow: 0.25, back: '#f08a1e', belly: '#ffe0b0', accent: '#8a3a00' }),
  sp({ name: 'Neon', length: 0.2, girth: 0.8, tail: 1, pattern: 4, glow: 0.7, eyeColor: 2, back: '#2a6ac0', belly: '#e8f8ff', accent: '#c83a3a' }),
  sp({ name: 'Guppy', length: 0.22, girth: 0.9, body: 1, tail: 4, pattern: 2, glow: 0.4, back: '#5ac0a0', belly: '#fff0c0', accent: '#2a5040' }),
  sp({ name: 'Angelfish', length: 0.34, girth: 1.1, body: 1, tail: 4, pattern: 1, glow: 0.25, finSize: 1.2, back: '#e8eef2', belly: '#ffffff', accent: '#20262a' }),
  sp({ name: 'Platy', length: 0.26, girth: 1.0, body: 0, tail: 2, pattern: 2, glow: 0.35, back: '#ff5a4a', belly: '#ffd0b0', accent: '#8a1a10' }),
  sp({ name: 'Cory', length: 0.24, girth: 1.05, body: 0, tail: 1, pattern: 2, glow: 0.25, back: '#7a6a4a', belly: '#e8dcc0', accent: '#2a2010' }),
];

/* ---------------------------------------------------------------- places */
const PALETTE = {
  lagoon: ['#1a7e96', '#136c88', '#0d5472', '#083d58', '#042437'],
  deep: ['#0a3a52', '#082c40', '#05202f', '#03151f', '#010a12'],
  lake: ['#3a7a5a', '#2e6a4c', '#1e4a36', '#123024', '#0a1c14'],
  river: ['#3a7a74', '#2e6a62', '#1e4a48', '#123033', '#0a1c20'],
  pond: ['#4f8a72', '#417a66', '#31604f', '#21423a', '#132a28'],
  tank: ['#9fd8e8', '#8ecfe2', '#7fc2d8', '#6fb0c8', '#5a97b0'],
};

const place = (id, name, blurb, floor, o) => ({
  id,
  name,
  blurb,
  floor,
  ...o,
  fog: PALETTE[id].map((c, i) => ({ d: [0, 12, 28, 46, 75][i], c: new THREE.Color(c) })),
});

export const PLACES = [
  place(
    'lagoon',
    'Lagoon',
    'A bright reef rich in coral and caves. A few hunters and fishing boats above.',
    (x, z) => {
      const r = Math.hypot(x, z);
      const shelf = -13 - 62 * smoothstep(r, 40, 160);
      const mound = 5.4 * Math.exp(-((x * x + (z - 4) * (z - 4)) / (2 * 30 * 30)));
      return shelf + dunes(x, z) + mound;
    },
    {
      size: 420,
      bounds: { type: 'circle', r: 132 },
      depth: 75,
      light: { sun: 2.2, sunColor: '#fff2da', hemi: 0.5, hemiSky: '#74d2e8', hemiGround: '#0a2a36', rim: 0.6, bounce: 0.34 },
      sand: ['#b6a97f', '#86936c', '#4f7f92', '#26526a'],
      props: { rocks: 230, rockScale: 1, coral: true, kelp: 120, reeds: 0, lilies: 0, boats: true, glass: false, hides: 8, fishermen: 2 },
      coral: { patches: 8, perPatch: 44, fans: 380, brains: 220 },
      wave: 1,
      species: REEF_FISH,
      hunters: REEF_HUNTERS,
      maxHunters: 2,
      schools: 10,
      jellies: 9,
      plankton: 1500,
      planktonR: 120,
      life: 'Coral gardens, caves, reef fish, a fisherman and few hunters.',
    }
  ),
  place(
    'deep',
    'Deep sea',
    'Cold, dark and far down. Strange fish, sharks, whales, a submarine and a wreck. High waves above.',
    (x, z) => {
      const r = Math.hypot(x, z);
      const shelf = -52 - 46 * smoothstep(r, 26, 150);
      return shelf + dunes(x, z, 9, 2.4);
    },
    {
      size: 400,
      bounds: { type: 'circle', r: 128 },
      depth: 100,
      light: { sun: 0.7, sunColor: '#bfe6ff', hemi: 0.3, hemiSky: '#2a6a8a', hemiGround: '#04121c', rim: 0.35, bounce: 0.2 },
      sand: ['#4a6478', '#37505f', '#243c4c', '#12212e'],
      props: { rocks: 300, rockScale: 1.6, coral: false, kelp: 0, reeds: 0, lilies: 0, boats: true, glass: false, hides: 4, bigBoats: 2, surfaceWeed: 28, submarine: true, wreck: true, mine: true },
      wave: 1.5,
      species: DEEP_FISH,
      hunters: DEEP_HUNTERS,
      maxHunters: 4,
      schools: 12,
      bigLife: { whales: 2, dolphins: 5, turtles: 1 },
      jellies: 10,
      plankton: 900,
      planktonR: 110,
      life: 'Strange fish, sharks, whales, dolphins, a turtle, a sub and a wreck.',
    }
  ),
  place(
    'lake',
    'Lake',
    'Green water, soft mud and tall weeds. Boats and fishermen above, a heron that dives.',
    (x, z) => {
      const r = Math.hypot(x, z);
      const shelf = -9 - 10 * smoothstep(r, 24, 130);
      return shelf + dunes(x, z, 2.6, 0.7);
    },
    {
      size: 360,
      bounds: { type: 'circle', r: 118 },
      depth: 22,
      light: { sun: 1.7, sunColor: '#eef8c8', hemi: 0.55, hemiSky: '#9ad8a0', hemiGround: '#16301c', rim: 0.4, bounce: 0.3 },
      sand: ['#6d6a4a', '#5a5c40', '#3c4a34', '#26321f'],
      props: { rocks: 120, rockScale: 0.8, coral: false, kelp: 200, reeds: 90, lilies: 30, boats: true, glass: false, hides: 4, fishermen: 2 },
      wave: 0.5,
      species: LAKE_FISH,
      hunters: LAKE_HUNTERS,
      maxHunters: 1,
      schools: 9,
      raiders: { birds: 2 },
      jellies: 0,
      plankton: 1300,
      planktonR: 100,
      life: 'Roach, perch, bream, carp, tench, catfish, a pike, boats and a heron.',
    }
  ),
  place(
    'river',
    'River',
    'Fast water in a narrow channel. Trout, salmon, eels, crabs, and a bear on the bank.',
    (x, z) => {
      const bank = smoothstep(Math.abs(x), 10, 22);
      return -6.5 + 9 * bank + dunes(x, z, 1.6, 0.5);
    },
    {
      size: 320,
      bounds: { type: 'river', half: 17, len: 130 },
      depth: 14,
      current: 2.4,
      light: { sun: 2.0, sunColor: '#eaf8d8', hemi: 0.5, hemiSky: '#a8e0c8', hemiGround: '#14302c', rim: 0.45, bounce: 0.3 },
      sand: ['#7a7454', '#64644a', '#3a4a40', '#22302c'],
      props: { rocks: 90, rockScale: 0.6, coral: false, kelp: 80, reeds: 120, lilies: 0, boats: false, glass: false, hides: 3 },
      wave: 0.4,
      species: RIVER_FISH,
      hunters: RIVER_HUNTERS,
      maxHunters: 1,
      schools: 9,
      bigLife: { crabs: 10 },
      raiders: { bears: 1 },
      jellies: 0,
      plankton: 900,
      planktonR: 70,
      life: 'Trout, salmon, eels, minnows, crabs, a pike and a bear.',
    }
  ),
  place(
    'pond',
    'Pond',
    'Shallow, warm and quiet. Lily pads on top.',
    (x, z) => {
      const r = Math.hypot(x, z);
      const bowl = -2.4 - 1.4 * smoothstep(r, 8, 52);
      return bowl + dunes(x, z, 1.1, 0.35);
    },
    {
      size: 190,
      bounds: { type: 'circle', r: 58 },
      depth: 6,
      light: { sun: 1.9, sunColor: '#fff8d0', hemi: 0.6, hemiSky: '#c8e8a0', hemiGround: '#1c3020', rim: 0.35, bounce: 0.35 },
      sand: ['#5e6240', '#4c5436', '#37402a', '#232a1c'],
      props: { rocks: 40, rockScale: 0.5, coral: false, kelp: 70, reeds: 150, lilies: 46, boats: false, glass: false, hides: 2 },
      wave: 0.25,
      species: POND_FISH,
      hunters: [],
      jellies: 0,
      plankton: 700,
      planktonR: 54,
      life: 'Goldfish and minnows.',
    }
  ),
  place(
    'tank',
    'Fish tank',
    'A quiet glass tank. Fancy lights, ornaments and many small fish. No predators.',
    () => -5.2,
    {
      size: 60,
      bounds: { type: 'box', x: 13, z: 8.5 },
      depth: 5,
      light: { sun: 1.9, sunColor: '#fff6e8', hemi: 0.42, hemiSky: '#cfeaf6', hemiGround: '#4a6a78', rim: 0.34, bounce: 0.3 },
      sand: ['#bfb493', '#a9a083', '#948b70', '#7d745c'],
      props: { rocks: 18, rockScale: 0.4, coral: false, kelp: 20, reeds: 22, lilies: 0, boats: false, glass: true, hides: 1, tankExtras: true },
      wave: 0,
      species: TANK_FISH,
      hunters: [],
      maxHunters: 0,
      schools: 9,
      jellies: 0,
      plankton: 260,
      planktonR: 14,
      life: 'Goldfish, neons, guppies, angelfish and corys in a glass tank.',
    }
  ),
];

export const placeById = (id) => PLACES.find((p) => p.id === id) || PLACES[0];

/* keep a swimmer inside the place */
export function clampToPlace(p, pos, radius = 0) {
  const b = p.bounds;
  if (b.type === 'circle') {
    const r = Math.hypot(pos.x, pos.z);
    const lim = Math.max(2, b.r - radius);
    if (r > lim) {
      pos.x = (pos.x / r) * lim;
      pos.z = (pos.z / r) * lim;
    }
  } else if (b.type === 'box') {
    // a very big fish still needs room to move, so the margin has a limit
    const rx = Math.min(radius, Math.max(0, b.x - 0.8));
    const rz = Math.min(radius, Math.max(0, b.z - 0.8));
    pos.x = clamp(pos.x, -b.x + rx, b.x - rx);
    pos.z = clamp(pos.z, -b.z + rz, b.z - rz);
  } else if (b.type === 'river') {
    const rx = Math.min(radius, Math.max(0.3, b.half - 0.8));
    pos.x = clamp(pos.x, -b.half + rx, b.half - rx);
    pos.z = clamp(pos.z, -b.len, b.len);
  }
  return pos;
}

/* the push of the water: strong in a river, gentle in a lagoon */
export function currentAt(p, pos, time, out) {
  const depth = Math.max(0, -pos.y);
  const base = Math.exp(-depth * 0.06);
  if (p.id === 'river') {
    out.set(0, 0.02, -p.current * base);
    return out;
  }
  if (p.id === 'tank' || p.id === 'pond') {
    const a = Math.sin(pos.x * 0.1 + time * 0.2);
    out.set(a * 0.06, 0, Math.cos(pos.z * 0.1 + time * 0.17) * 0.06);
    return out;
  }
  const s = clamp(base, 0.06, 1) * 0.5;
  const a = Math.sin(pos.x * 0.018 + time * 0.11) * 1.5 + Math.cos(pos.z * 0.015 - time * 0.09);
  out.set(Math.cos(a), Math.sin(time * 0.28 + pos.x * 0.03) * 0.12, Math.sin(a));
  out.multiplyScalar(s);
  return out;
}

/* the zone name shown in the corner */
export function zoneAt(p, depth) {
  if (p.id === 'tank') return depth > 3.6 ? 'tank floor' : 'tank';
  if (p.id === 'pond') return depth > 2.6 ? 'the mud' : 'shallows';
  if (p.id === 'river') return depth > 4.5 ? 'channel' : 'the run';
  if (p.id === 'lake') return depth > 13 ? 'deep hole' : depth > 6 ? 'weed bed' : 'the shelf';
  if (p.id === 'deep') return depth > 80 ? 'the abyss' : depth > 55 ? 'black water' : 'the wall';
  return depth > 42 ? 'the deep' : depth > 22 ? 'blue water' : depth > 9 ? 'reef' : 'lagoon';
}
