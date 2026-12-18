import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeFishMaterial, addSwim } from '../gfx/materials.js';

const clamp = THREE.MathUtils.clamp;

export const TAIL_STYLES = [
  { id: 0, name: 'Fan' },
  { id: 1, name: 'Fork' },
  { id: 2, name: 'Lunate' },
  { id: 3, name: 'Round' },
  { id: 4, name: 'Veil' },
];

export const PATTERNS = [
  { id: 0, name: 'None' },
  { id: 1, name: 'Stripes' },
  { id: 2, name: 'Spots' },
  { id: 3, name: 'Band' },
  { id: 4, name: 'Neon' },
];

/* body shapes, taken from the shape of real fish */
export const BODY_STYLES = [
  { id: 0, name: 'Torpedo', height: 1, width: 1, fin: 1 },
  { id: 1, name: 'Deep', height: 1.42, width: 0.78, fin: 1.35 },
  { id: 2, name: 'Round', height: 1.16, width: 1.08, fin: 0.9 },
];

export const EYE_COLORS = [
  { id: 0, name: 'Gold', iris: '#e0a92e', glow: '#201404' },
  { id: 1, name: 'Dark', iris: '#38556b', glow: '#0a1a26' },
  { id: 2, name: 'Ice', iris: '#5cc4ef', glow: '#0c2634' },
];

/* ready made fish, so a player can start from a look they know */
export const FISH_PRESETS = [
  {
    name: 'Tetra',
    design: { length: 0.62, girth: 0.72, body: 0, tail: 1, pattern: 4, finSize: 0.8, eyeColor: 1, eyeSize: 0.9, glow: 0.35, back: '#3d86b8', belly: '#e9f8ff', accent: '#12324f' },
  },
  {
    name: 'Angelfish',
    design: { length: 1.1, girth: 1.2, body: 1, tail: 4, pattern: 1, finSize: 1.35, eyeColor: 0, eyeSize: 1.1, glow: 0.18, back: '#4b8390', belly: '#dfe9e6', accent: '#16262c' },
  },
  {
    name: 'Cichlid',
    design: { length: 1.0, girth: 1.0, body: 0, tail: 3, pattern: 2, finSize: 1.05, eyeColor: 0, eyeSize: 1, glow: 0.3, back: '#2f7fd0', belly: '#bfe6ff', accent: '#0a2a4a' },
  },
  {
    name: 'Goldfish',
    design: { length: 1.0, girth: 1.15, body: 2, tail: 4, pattern: 0, finSize: 1.5, eyeColor: 0, eyeSize: 1, glow: 0.15, back: '#ef8a1e', belly: '#ffd9a0', accent: '#8a3a00' },
  },
  {
    name: 'Betta',
    design: { length: 0.9, girth: 1.1, body: 1, tail: 4, pattern: 0, finSize: 1.65, eyeColor: 2, eyeSize: 1.05, glow: 0.5, back: '#8a2fb0', belly: '#ff8ad0', accent: '#3a0a4a' },
  },
];

export const DEFAULT_DESIGN = {
  length: 1.0, // metres
  girth: 0.9, // body depth
  body: 0, // body shape
  tail: 0,
  finSize: 1,
  back: '#1f6fae',
  belly: '#e8f7ff',
  accent: '#06253a',
  pattern: 0,
  glow: 0.15,
  eyeSize: 1,
  eyeColor: 0,
};

const bodyStyleOf = (id) =>
  BODY_STYLES[Math.min(BODY_STYLES.length - 1, Math.max(0, Math.round(id || 0)))];

/* smooth 1D curve through control points */
function curve1(points, t) {
  const tt = clamp(t, 0, 1);
  for (let i = 0; i < points.length - 1; i++) {
    const [t0, v0] = points[i];
    const [t1, v1] = points[i + 1];
    if (tt <= t1) {
      const u = (tt - t0) / (t1 - t0);
      const s = u * u * (3 - 2 * u);
      return v0 + (v1 - v0) * s;
    }
  }
  return points[points.length - 1][1];
}

// half-height and half-width along the body (t: 0 tail -> 1 snout)
const HEIGHT_PROFILE = [
  [0.0, 0.05],
  [0.05, 0.075],
  [0.12, 0.115],
  [0.2, 0.165],
  [0.3, 0.225],
  [0.4, 0.275],
  [0.5, 0.312],
  [0.6, 0.338],
  [0.68, 0.347],
  [0.74, 0.34],
  [0.8, 0.318],
  [0.85, 0.285],
  [0.9, 0.238],
  [0.94, 0.205],
  [0.97, 0.152],
  [1.0, 0.075],
];
const WIDTH_PROFILE = [
  [0.0, 0.024],
  [0.08, 0.052],
  [0.18, 0.088],
  [0.3, 0.12],
  [0.42, 0.145],
  [0.55, 0.16],
  [0.66, 0.164],
  [0.75, 0.156],
  [0.84, 0.136],
  [0.9, 0.112],
  [0.96, 0.086],
  [1.0, 0.048],
];

export function bodyTopAt(x, girth = 1, bodyStyle = 0) {
  const t = (x + 1) / 2;
  return curve1(HEIGHT_PROFILE, t) * girth * bodyStyleOf(bodyStyle).height;
}

/* one point on the skin of the body. t: 0 tail -> 1 snout.
   ang: 0 on the back, PI/2 on the right side, PI on the belly */
function bodyPoint(t, ang, girth, st) {
  const h = curve1(HEIGHT_PROFILE, t) * girth * st.height;
  const w = curve1(WIDTH_PROFILE, t) * girth * st.width;
  const cy = Math.cos(ang);
  const sy = Math.sin(ang);
  // an oval with a sharper ridge on the back and a round belly
  const yy = Math.sign(cy || 1) * Math.pow(Math.abs(cy), cy > 0 ? 0.74 : 0.98);
  const zz = Math.sign(sy || 1) * Math.pow(Math.abs(sy), 1.1);
  // a slight arch over the back and a gentle belly line
  const spine = Math.sin(t * Math.PI) * 0.014 + Math.max(0, t - 0.74) * 0.04;
  return new THREE.Vector3(-1 + 2 * t, yy * h + spine, zz * w);
}

/* the body: superellipse rings with a soft spine curve and a full belly */
function buildBody(girth, bodyStyle = 0) {
  const st = bodyStyleOf(bodyStyle);
  const SEG = 52;
  const RING = 24;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= SEG; i++) {
    const t = i / SEG;
    for (let j = 0; j <= RING; j++) {
      const a = (j / RING) * Math.PI * 2;
      const p = bodyPoint(t, a, girth, st);
      positions.push(p.x, p.y, p.z);
      uvs.push(t, j / RING);
    }
  }

  for (let i = 0; i < SEG; i++) {
    for (let j = 0; j < RING; j++) {
      const a = i * (RING + 1) + j;
      const b = a + RING + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const addCap = (ringOffset, xPos, flip) => {
    const centerIdx = positions.length / 3;
    positions.push(xPos, Math.max(0, xPos) * 0.0, 0);
    uvs.push(0.5, 0.5);
    for (let j = 0; j <= RING; j++) {
      const a = ringOffset + j;
      const b = ringOffset + ((j + 1) % (RING + 1));
      if (flip) indices.push(centerIdx, b, a);
      else indices.push(centerIdx, a, b);
    }
  };
  addCap(SEG * (RING + 1), 1.0, false);
  addCap(0, -1.0, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* ------------------------------------------------------------------ fins */

function tailShape(style, finSize) {
  const s = new THREE.Shape();
  const k = finSize;
  const base = 0.058;
  if (style === 0) {
    // fan
    s.moveTo(0, base);
    s.bezierCurveTo(-0.12, 0.17 * k, -0.32, 0.27 * k, -0.5, 0.31 * k);
    s.bezierCurveTo(-0.58, 0.25 * k, -0.6, 0.13 * k, -0.55, 0.0);
    s.bezierCurveTo(-0.6, -0.13 * k, -0.58, -0.25 * k, -0.5, -0.31 * k);
    s.bezierCurveTo(-0.32, -0.27 * k, -0.12, -0.17 * k, 0, -base);
  } else if (style === 1) {
    // fork
    s.moveTo(0, base);
    s.bezierCurveTo(-0.16, 0.21 * k, -0.36, 0.38 * k, -0.55, 0.52 * k);
    s.bezierCurveTo(-0.62, 0.36 * k, -0.52, 0.16 * k, -0.3, 0.02);
    s.lineTo(-0.3, -0.02);
    s.bezierCurveTo(-0.52, -0.16 * k, -0.62, -0.36 * k, -0.55, -0.52 * k);
    s.bezierCurveTo(-0.36, -0.38 * k, -0.16, -0.21 * k, 0, -base);
  } else if (style === 2) {
    // lunate crescent
    s.moveTo(0, base);
    s.bezierCurveTo(-0.22, 0.24 * k, -0.48, 0.46 * k, -0.7, 0.6 * k);
    s.bezierCurveTo(-0.74, 0.32 * k, -0.5, 0.12 * k, -0.32, 0.0);
    s.bezierCurveTo(-0.5, -0.12 * k, -0.74, -0.32 * k, -0.7, -0.6 * k);
    s.bezierCurveTo(-0.48, -0.46 * k, -0.22, -0.24 * k, 0, -base);
  } else if (style === 3) {
    // round paddle
    s.moveTo(0, base);
    s.bezierCurveTo(-0.16, 0.22 * k, -0.36, 0.28 * k, -0.5, 0.18 * k);
    s.bezierCurveTo(-0.6, 0.03, -0.56, -0.18 * k, -0.44, -0.22 * k);
    s.bezierCurveTo(-0.26, -0.26 * k, -0.1, -0.12, 0, -base);
  } else {
    // long veil, like a goldfish or a betta
    const kv = Math.min(1.15, k);
    s.moveTo(0, base);
    s.bezierCurveTo(-0.16, 0.17 * kv, -0.4, 0.24 * kv, -0.62, 0.2 * kv);
    s.bezierCurveTo(-0.7, 0.11 * kv, -0.66, -0.11 * kv, -0.62, -0.2 * kv);
    s.bezierCurveTo(-0.4, -0.24 * kv, -0.16, -0.17 * kv, 0, -base);
  }
  s.closePath();
  const geo = new THREE.ShapeGeometry(s, 20);
  geo.translate(-1.0, 0.0, 0);
  return geo;
}

function dorsalShape(finSize, girth, bodyStyle = 0) {
  const k = finSize * bodyStyleOf(bodyStyle).fin;
  const s = new THREE.Shape();
  const h = (x) => bodyTopAt(x, girth, bodyStyle) + Math.max(0, (x - 0.74) * 0.04);
  const xb = -0.34;
  s.moveTo(0.28, h(0.28) - 0.05);
  s.bezierCurveTo(0.24, h(0.24) + 0.075 * k, 0.16, h(0.16) + 0.115 * k, 0.06, h(0.06) + 0.125 * k);
  s.bezierCurveTo(-0.08, h(-0.08) + 0.11 * k, -0.22, h(-0.22) + 0.04, xb, h(xb) - 0.005);
  s.lineTo(xb, h(xb) - 0.03);
  s.lineTo(0.12, h(0.12) - 0.08);
  s.lineTo(0.28, h(0.28) - 0.05);
  s.closePath();
  return new THREE.ShapeGeometry(s, 18);
}

function analShape(finSize, girth, bodyStyle = 0) {
  const k = finSize * bodyStyleOf(bodyStyle).fin;
  const s = new THREE.Shape();
  const h = (x) => -bodyTopAt(x, girth, bodyStyle) + Math.sin((((x + 1) / 2) * Math.PI)) * 0.02;
  const x0 = -0.08;
  const x1 = -0.5;
  s.moveTo(x0, h(x0) + 0.02);
  s.bezierCurveTo(-0.2, h(-0.2) - 0.15 * k, -0.4, h(-0.4) - 0.12 * k, x1, h(x1) - 0.01);
  s.lineTo(x1, h(x1) + 0.03);
  s.bezierCurveTo(-0.34, h(-0.34) + 0.04, -0.2, h(-0.2) + 0.04, x0, h(x0) + 0.02);
  s.closePath();
  return new THREE.ShapeGeometry(s, 14);
}

function pectoralShape(size) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(-0.05, 0.05 * size, -0.14, 0.1 * size, -0.24, 0.085 * size);
  s.bezierCurveTo(-0.32, 0.06 * size, -0.3, 0.005 * size, -0.22, -0.02 * size);
  s.bezierCurveTo(-0.14, -0.045 * size, -0.05, -0.03 * size, 0, 0);
  s.closePath();
  return new THREE.ShapeGeometry(s, 14);
}

function pelvicShape(size) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(-0.03, -0.045 * size, -0.1, -0.075 * size, -0.17, -0.06 * size);
  s.bezierCurveTo(-0.16, -0.02 * size, -0.09, 0.005 * size, 0, 0);
  s.closePath();
  return new THREE.ShapeGeometry(s, 12);
}

/* a flat fin looks like paper. A small bend along the fin gives it shape,
   so the light runs across it and the fin reads as a 3D part of the fish. */
function bendFin(geo, amount, axis = 'x', from = -1.0, span = 0.6) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const v = axis === 'x' ? pos.getX(i) : pos.getY(i);
    const t = Math.min(1, Math.abs(v - from) / span);
    pos.setZ(i, pos.getZ(i) + amount * t * t);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export function buildFishGeometry(design, { pectorals = true } = {}) {
  const girth = design.girth ?? 1;
  const finSize = design.finSize ?? 1;
  const bodyStyle = design.body ?? 0;
  const st = bodyStyleOf(bodyStyle);

  const body = buildBody(girth, bodyStyle);
  const fins = [];

  fins.push(bendFin(tailShape(design.tail ?? 0, finSize), 0.05, 'x', -1.0, 0.6));
  fins.push(dorsalShape(finSize, girth, bodyStyle));
  fins.push(analShape(finSize, girth, bodyStyle));

  if (pectorals) {
    const size = 0.6 + finSize * 0.35;
    for (const side of [-1, 1]) {
      const p = bendFin(pectoralShape(size), 0.03, 'x', 0.0, 0.24);
      p.rotateX((Math.PI / 2) * side * -1 * 0.95);
      p.rotateZ(-0.28);
      const t = (0.34 + 1) / 2;
      const w = curve1(WIDTH_PROFILE, t) * girth * st.width * 0.82;
      p.translate(0.34, -0.06, w * side);
      fins.push(p);
    }
  }

  // small pelvic fins under the belly
  const pv = 0.7 + finSize * 0.4;
  for (const side of [-1, 1]) {
    const p = pelvicShape(pv);
    p.rotateX(Math.PI / 2);
    p.rotateZ(-0.35);
    const t = (0.16 + 1) / 2;
    const w = curve1(WIDTH_PROFILE, t) * girth * st.width * 0.55;
    p.translate(0.16, -bodyTopAt(0.16, girth, bodyStyle) * 0.95, w * side);
    fins.push(p);
  }

  const bodyGeo = body.toNonIndexed();
  const finGeos = fins.map((g) => g.toNonIndexed());
  const allFins = mergeGeometries(finGeos, false);
  const merged = mergeGeometries([bodyGeo, allFins], true);
  merged.computeVertexNormals();
  bodyGeo.dispose();
  finGeos.forEach((g) => g.dispose());
  allFins.dispose();
  body.dispose();

  // ---- eyes: one on each side of the head, lying flat on the outer skin
  const eyeT = (0.47 + 1) / 2;
  const eyeHalfH = curve1(HEIGHT_PROFILE, eyeT) * girth * st.height;
  const eyeHalfW = curve1(WIDTH_PROFILE, eyeT) * girth * st.width;
  // a cartoon eye is big, but the head width caps it, so it stays on the side
  const eyeR = Math.min(0.34 * eyeHalfH * (design.eyeSize ?? 1), eyeHalfW * 0.9);
  // the eye sits a little above the middle of the head
  const angle = Math.acos(Math.pow(0.34, 1 / 0.74));
  const eps = 0.004;
  const eyes = [];
  for (const side of [1, -1]) {
    const a = side > 0 ? angle : Math.PI * 2 - angle;
    const p = bodyPoint(eyeT, a, girth, st);
    // the two tangents of the skin give the way it faces
    const tx = bodyPoint(eyeT + eps, a, girth, st).sub(bodyPoint(eyeT - eps, a, girth, st));
    const ta = bodyPoint(eyeT, a + eps, girth, st).sub(bodyPoint(eyeT, a - eps, girth, st));
    const n = new THREE.Vector3().crossVectors(ta, tx).normalize();
    if (n.z * side < 0) n.negate();
    // a hair above the skin, so the white sits on it and not in it
    p.addScaledVector(n, eyeR * 0.02);
    eyes.push({ pos: [p.x, p.y, p.z], normal: [n.x, n.y, n.z], r: eyeR, side });
  }

  return {
    geometry: merged,
    eyes,
    mouth: [0.972, -0.01, 0.05 * girth],
  };
}

/* Build a complete fish Object3D from a design. */
/* grow a copy of a geometry by a fixed distance, so an outline stays the
   same width along the whole body, not only at the tail */
function inflateGeometry(geo, dist) {
  const grow = (d) => {
    const g = geo.clone();
    const pos = g.attributes.position;
    const nrm = g.attributes.normal;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(nrm, i);
      if (v.lengthSq() < 1e-8) continue;
      pos.setXYZ(i, pos.getX(i) + v.x * d, pos.getY(i) + v.y * d, pos.getZ(i) + v.z * d);
    }
    pos.needsUpdate = true;
    g.computeBoundingSphere();
    return g;
  };
  // the normals may point inward: keep the copy that is the bigger of the two
  const a = grow(dist);
  const b = grow(-dist);
  const bigger = a.boundingSphere.radius >= b.boundingSphere.radius ? a : b;
  (bigger === a ? b : a).dispose();
  return bigger;
}

export function createFish(design, { detailed = false, materialOverrides = {}, outline = false } = {}) {
  const { geometry, eyes, mouth } = buildFishGeometry(design, { pectorals: !detailed });
  const bodyMat = makeFishBodyMaterial(design, materialOverrides);
  const finMat = makeFishBodyMaterial(design, {
    ...materialOverrides,
    isFin: true,
    transparent: true,
    opacity: 0.92,
  });

  const mesh = new THREE.Mesh(geometry, [bodyMat, finMat]);
  const group = new THREE.Group();
  group.add(mesh);

  // cartoon ink line: a slightly bigger dark copy of the fish. It keeps no
  // depth, so the body hides all of it but the rim around the silhouette.
  let outlineMat = null;
  if (outline) {
    outlineMat = new THREE.MeshBasicMaterial({
      color: 0x07141d,
      side: THREE.FrontSide,
      depthWrite: false,
      fog: true,
    });
    outlineMat.userData.u = bodyMat.userData.u;
    addSwim(outlineMat);
    // drawn first and with no depth, so the body paints over it and only
    // the rim that sticks out past the fish stays dark
    const shell = new THREE.Mesh(inflateGeometry(geometry, 0.034), outlineMat);
    shell.renderOrder = -1;
    group.add(shell);
  }

  // ---- eyes: a pale ball with a coloured iris, a black pupil and two
  // catch lights. The pale ball is what makes the eye read as a cartoon eye.
  const globeMat = new THREE.MeshStandardMaterial({
    color: 0xf2fbff,
    roughness: 0.34,
    metalness: 0.0,
    envMapIntensity: 0.5,
  });
  const eyeCol = EYE_COLORS[Math.min(EYE_COLORS.length - 1, Math.max(0, Math.round(design.eyeColor ?? 0)))];
  const irisMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(eyeCol.iris),
    roughness: 0.3,
    metalness: 0.4,
    emissive: new THREE.Color(eyeCol.glow),
    emissiveIntensity: 0.45,
  });
  const pupilMat = new THREE.MeshStandardMaterial({
    color: 0x000000,
    roughness: 0.16,
    metalness: 0.2,
  });
  const shineMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });

  const globeGeo = new THREE.SphereGeometry(1, 24, 18);
  // a cap that opens toward +Z, to lie flat on the globe
  const cap = (angle) => {
    const g = new THREE.SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, angle);
    g.rotateX(Math.PI / 2);
    return g;
  };
  const irisGeo = cap(1.15);
  const pupilGeo = cap(0.5);
  const shineGeo = cap(0.14);
  const shine2Geo = cap(0.06);

  group.userData.eyes = [];

  for (const e of eyes) {
    const r = e.r;
    const eye = new THREE.Group();
    eye.position.set(e.pos[0], e.pos[1], e.pos[2]);
    // look straight out of the skin, so the eye lies on the side of the head
    eye.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(e.normal[0], e.normal[1], e.normal[2])
    );
    // a low dome, not a ball: the white sits on the skin
    eye.scale.set(1, 1, 0.5);
    const inset = -r * 0.7;

    const globe = new THREE.Mesh(globeGeo, globeMat);
    globe.scale.setScalar(r);
    globe.position.z = inset;
    eye.add(globe);

    const iris = new THREE.Mesh(irisGeo, irisMat);
    iris.scale.setScalar(r * 1.004);
    iris.position.z = inset;
    eye.add(iris);

    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.scale.setScalar(r * 1.009);
    pupil.position.z = inset;
    eye.add(pupil);

    // a big catch light up and toward the front, and a small one below it
    const shine = new THREE.Mesh(shineGeo, shineMat);
    shine.scale.setScalar(r * 1.014);
    shine.position.z = inset;
    shine.rotation.x = -0.3;
    shine.rotation.y = 0.24;
    eye.add(shine);

    const shine2 = new THREE.Mesh(shine2Geo, shineMat);
    shine2.scale.setScalar(r * 1.016);
    shine2.position.z = inset;
    shine2.rotation.x = 0.34;
    shine2.rotation.y = -0.3;
    eye.add(shine2);

    group.add(eye);
    group.userData.eyes.push({
      obj: eye,
      side: e.side,
      x: e.pos[0],
      baseZ: e.pos[2],
      baseQuat: eye.quaternion.clone(),
      open: 1,
    });
  }

  // the mouth is painted into the body material: a small dark jaw line at the snout
  const lips = null;

  const pecs = [];
  if (detailed) {
    // animated pectoral fins, one pivot per side
    const size = 0.7 + (design.finSize ?? 1) * 0.4;
    const t = (0.34 + 1) / 2;
    const w = curve1(WIDTH_PROFILE, t) * (design.girth ?? 1) * 0.9;
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(0.34, -0.06, side * w * 0.92);
      const fin = new THREE.Mesh(pectoralShape(size), finMat);
      fin.rotation.x = -Math.PI / 2;
      fin.rotation.y = side * 0.22;
      pivot.add(fin);
      pivot.userData.side = side;
      pivot.userData.base = 0;
      group.add(pivot);
      pecs.push(pivot);
    }
  }

  group.userData.bodyMat = bodyMat;
  group.userData.finMat = finMat;
  group.userData.pecs = pecs;
  group.userData.lips = lips;
  group.userData.outlineMat = outlineMat;
  group.userData.materials = [bodyMat, finMat, globeMat, irisMat, pupilMat, shineMat];
  if (outlineMat) group.userData.materials.push(outlineMat);
  return group;
}

/* --------------------------------------------------------------------------
   Keep the eyes on the skin and on their own side of the head.

   1. The body bends in the vertex shader (the swim wave and the turn bend).
      The eyes are separate meshes, so they get the same offset and tilt here,
      or they would slide off the head when the fish swims.
   2. An eye shows from the side, from the front and from behind. It hides
      only when the camera is well on the other side of the head. The test
      is the angle between the way the eye faces and the way to the camera:
      about 99 degrees off the side is the limit. The eye opens and closes
      smoothly, so it never pops in or out.
-------------------------------------------------------------------------- */
const EYE_SIDE_DOT = -0.15;
const EYE_OPEN_RATE = 14;
const _eyePos = new THREE.Vector3();
const _eyeNormal = new THREE.Vector3();
const _eyeQuat = new THREE.Quaternion();
const _eyeToCam = new THREE.Vector3();
const _eyeYaw = new THREE.Quaternion();
const _eyeUp = new THREE.Vector3(0, 1, 0);

export function updateEyeVisibility(fish, cameraPos, dt = 0.016) {
  const eyes = fish.userData.eyes;
  if (!eyes) return;
  const u = fish.userData.bodyMat && fish.userData.bodyMat.userData.u;
  for (const e of eyes) {
    const eye = e.obj;
    if (u) {
      // the same wave as SWIM_VERTEX in materials.js, at the eye's place on the body
      const ft = clamp((1 - e.x) * 0.5, 0, 1);
      const w = Math.pow(ft, 1.9);
      const phase = u.uPhase.value + u.uTime.value * u.uSwimSpeed.value;
      const wave = Math.sin(phase - ft * 3.3);
      const wig = u.uWiggle.value;
      const bend = u.uBend.value;
      eye.position.z = e.baseZ + (wave * wig + bend) * w;
      // the slope of the skin at the eye, so the eye lies flat on it
      const dw = 1.9 * Math.pow(ft, 0.9);
      const dzdx = -0.5 * (wig * (Math.cos(phase - ft * 3.3) * -3.3 * w + wave * dw) + bend * dw);
      eye.quaternion.copy(e.baseQuat).multiply(_eyeYaw.setFromAxisAngle(_eyeUp, -Math.atan(dzdx)));
    }
    eye.getWorldPosition(_eyePos);
    eye.getWorldQuaternion(_eyeQuat);
    _eyeNormal.set(0, 0, 1).applyQuaternion(_eyeQuat);
    _eyeToCam.subVectors(cameraPos, _eyePos).normalize();
    const want = _eyeNormal.dot(_eyeToCam) > EYE_SIDE_DOT ? 1 : 0;
    e.open += (want - e.open) * (1 - Math.exp(-EYE_OPEN_RATE * dt));
    if (Math.abs(e.open - want) < 0.01) e.open = want;
    eye.visible = e.open > 0.02;
    // never scale to zero: a zero scale makes the world matrix give a NaN
    // quaternion, and then the eye would stay shut for good
    const k = Math.max(e.open, 0.001);
    eye.scale.set(k, k, 0.5 * k);
  }
}

function makeFishBodyMaterial(design, overrides = {}) {
  const st = bodyStyleOf(design.body ?? 0);
  const girth = design.girth ?? 1;
  return makeFishMaterial({
    bodyH: st.height * girth,
    // half width at the mouth, so the smile is the same shape on every body
    mouthW: curve1(WIDTH_PROFILE, 0.88) * girth * st.width,
    back: new THREE.Color(design.back).getHex(),
    belly: new THREE.Color(design.belly).getHex(),
    accent: new THREE.Color(design.accent).getHex(),
    // fins stay close to the back colour, or the fish turns pale and washed out
    fin: new THREE.Color(design.back).lerp(new THREE.Color(design.belly), 0.12).getHex(),
    pattern: design.pattern ?? 0,
    glow: design.glow ?? 0,
    glowColor: new THREE.Color(design.belly).lerp(new THREE.Color('#66eaff'), 0.55).getHex(),
    wiggle: 0.15,
    swimSpeed: 5.5,
    roughness: 0.58,
    metalness: 0.02,
    ...overrides,
  });
}
