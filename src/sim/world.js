import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addCaustics, addSway, addToon, addNearFade, makeRadialTexture, makeShaftTexture, makeBubbleTexture, G } from '../gfx/materials.js';
import { currentAt } from './habitats.js';

const clamp = THREE.MathUtils.clamp;
const smoothstep = (x, a, b) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/* the ground of the place you are in: set once, when the world is built */
let activePlace = null;
export function floorAt(x, z) {
  return activePlace ? activePlace.floor(x, z) : -10;
}

export function waveHeight(x, z, t, amp = 1) {
  return (
    (Math.sin(x * 0.055 + t * 0.75) * 0.42 +
      Math.sin(z * 0.041 - t * 0.61 + 1.7) * 0.34 +
      Math.sin((x + z) * 0.031 + t * 0.47) * 0.26) *
    amp
  );
}

const FOG_DENSITY = {
  lagoon: 0.0112,
  deep: 0.0152,
  lake: 0.019,
  river: 0.016,
  pond: 0.02,
  tank: 0.007,
};

const _fogC = new THREE.Color();

export class World {
  constructor(scene, renderer, quality = 'high', place) {
    this.scene = scene;
    this.renderer = renderer;
    this.quality = quality;
    this.place = place;
    this.t = 0;
    this.colliders = [];
    this.grid = new Map();
    this.sunDir = new THREE.Vector3(0.46, 0.62, 0.34).normalize();
    activePlace = place;

    const fog0 = place.fog[0].c;
    scene.fog = new THREE.FogExp2(fog0.getHex(), FOG_DENSITY[place.id] ?? 0.012);
    scene.background = fog0.clone();

    this.surfaceWeed = null;
    this.submarine = null;
    this.mine = null;
    this.tankFx = null;
    this.buildLight();
    this.buildTerrain();
    this.buildRocks();
    this.buildHides();
    if (place.props.coral) this.buildCoral();
    if (place.props.kelp) this.buildKelp();
    if (place.props.reeds) this.buildReeds();
    if (place.props.lilies) this.buildLilies();
    this.buildSurface();
    this.buildRays();
    this.buildSnow();
    this.buildBubbles();
    if (place.props.boats) this.buildBoats();
    if (place.props.surfaceWeed) this.buildSurfaceWeed();
    if (place.props.wreck) this.buildWreck();
    if (place.props.submarine) this.buildSubmarine();
    if (place.props.mine) this.buildMine();
    if (place.props.glass) this.buildGlass();
    if (place.props.tankExtras) this.buildTankExtras();
  }

  /* a random spot inside this place */
  spot(margin = 0) {
    const b = this.place.bounds;
    if (b.type === 'box') {
      return [(Math.random() * 2 - 1) * Math.max(0.5, b.x - margin), (Math.random() * 2 - 1) * Math.max(0.5, b.z - margin)];
    }
    if (b.type === 'river') {
      return [(Math.random() * 2 - 1) * Math.max(0.5, b.half - margin), (Math.random() * 2 - 1) * b.len * 0.9];
    }
    const a = Math.random() * 6.28;
    const r = Math.pow(Math.random(), 0.7) * Math.max(2, b.r - margin);
    return [Math.cos(a) * r, Math.sin(a) * r];
  }

  /* ---------------------------------------------------------------- light */
  buildLight() {
    const scene = this.scene;
    const L = this.place.light;
    this.hemi = new THREE.HemisphereLight(new THREE.Color(L.hemiSky), new THREE.Color(L.hemiGround), L.hemi);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(new THREE.Color(L.sunColor), L.sun);
    this.sun.position.copy(this.sunDir).multiplyScalar(80);
    this.sun.castShadow = true;
    const sm = this.quality === 'low' ? 1024 : 2048;
    this.sun.shadow.mapSize.set(sm, sm);
    this.sun.shadow.camera.left = -50;
    this.sun.shadow.camera.right = 50;
    this.sun.shadow.camera.top = 50;
    this.sun.shadow.camera.bottom = -50;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 220;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.sunTarget = new THREE.Object3D();
    scene.add(this.sunTarget);
    this.sun.target = this.sunTarget;
    scene.add(this.sun);

    this.bounce = new THREE.DirectionalLight(0x59c2d2, L.bounce);
    this.bounce.position.set(-20, -60, -10);
    scene.add(this.bounce);

    this.rim = new THREE.DirectionalLight(0x8ce8ff, L.rim);
    this.rim.position.set(-40, 22, -70);
    scene.add(this.rim);

    this.light = L;
  }

  /* The light pulse lifts the light of the whole place for a moment.
     k is 1 at the flash and 0 when it has gone. The update loop adds it, so
     the light of the water keeps following the depth. */
  setPulse(k) {
    this.pulseK = Math.max(0, Math.min(1, k));
  }

  /* -------------------------------------------------------------- terrain */
  buildTerrain() {
    const size = this.place.size;
    const seg = this.quality === 'low' ? 150 : 230;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const [warm, green, blue, deep] = this.place.sand.map((h) => new THREE.Color(h));
    const dirtDark = new THREE.Color(this.place.sand[3]);
    const bounds = this.place.bounds;
    const falloff = 14;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      let y = this.place.floor(x, z);

      // outside a tank, river or pond the ground climbs into a wall, so the
      // fish never swims off the edge of the world
      if (this.place.id === 'tank') {
        y = this.place.floor(x, z);
      } else if (bounds.type === 'box') {
        const out = Math.max(Math.abs(x) - bounds.x, Math.abs(z) - bounds.z, 0);
        y += out * 2.5;
      } else if (bounds.type === 'circle') {
        const out = Math.hypot(x, z) - bounds.r;
        if (out > 0) y += out * 1.6;
      } else if (bounds.type === 'river') {
        const out = Math.abs(x) - bounds.half;
        if (out > 0) y += out * 2.2;
      }
      pos.setY(i, y);

      const depth = Math.max(0, -y);
      const n = Math.sin(x * 0.31 + z * 0.17) * 0.5 + 0.5;
      const n2 = Math.sin(x * 0.07 - z * 0.09) * 0.5 + 0.5;
      if (depth < 30) c.copy(warm).lerp(green, smoothstep(depth, 4, 26));
      else c.copy(blue).lerp(deep, smoothstep(depth, 30, 78));
      c.lerp(dirtDark, n2 * 0.22);
      c.offsetHSL(0, 0.03 * (n - 0.5), (n - 0.5) * 0.06);

      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.98,
      metalness: 0.0,
      envMapIntensity: 0.35,
    });
    addCaustics(mat, 0.18 * this.light.sun, 0x9fd8e8);

    const floor = new THREE.Mesh(geo, mat);
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.floorMesh = floor;

    this.wallMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0,
      side: THREE.DoubleSide,
    });
  }

  /* ---------------------------------------------------------------- rocks */
  addCollider(x, z, r, y0, y1) {
    const col = { x, z, r, y0, y1 };
    this.colliders.push(col);
    const cx = Math.floor(x / 12);
    const cz = Math.floor(z / 12);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const key = ix + ',' + iz;
        let cell = this.grid.get(key);
        if (!cell) {
          cell = [];
          this.grid.set(key, cell);
        }
        cell.push(col);
      }
    }
  }

  buildRocks() {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    geo.scale(1, 0.82, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: true,
      envMapIntensity: 0.3,
    });
    addCaustics(mat, 0.16 * this.light.sun, 0x9fd8e8);
    addToon(mat, { strength: 0.35 });

    const total = this.place.props.rocks;
    const inst = new THREE.InstancedMesh(geo, mat, total);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const scale = this.place.props.rockScale;
    let i = 0;

    const put = (x, z, s) => {
      if (i >= total) return;
      const y = this.place.floor(x, z);
      const h = s * 0.82;
      dummy.position.set(x, y + h * 0.42, z);
      dummy.rotation.set((Math.random() - 0.5) * 0.35, Math.random() * 6.28, (Math.random() - 0.5) * 0.35);
      dummy.scale.set(s * (0.8 + Math.random() * 0.5), s * (0.7 + Math.random() * 0.6), s * (0.8 + Math.random() * 0.5));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.55 + Math.random() * 0.04, 0.11 + Math.random() * 0.07, 0.22 + Math.random() * 0.12);
      if (this.place.id === 'tank') col.setHSL(0.1, 0.06, 0.52 + Math.random() * 0.12);
      inst.setColorAt(i, col);
      i++;
      // even a small rock is solid: you cannot swim through a stone
      if (s > 0.4 * scale) this.addCollider(x, z, s * 0.8, y - 1, y + h);
    };

    // rock groups, so the ground has clusters instead of dots
    const groups = Math.min(10, Math.max(3, Math.round(total / 26)));
    for (let g = 0; g < groups; g++) {
      const [cx, cz] = this.spot(4);
      const n = Math.round(total / groups);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * 6.28;
        const r = Math.pow(Math.random(), 0.65) * 9 * scale;
        put(cx + Math.cos(a) * r, cz + Math.sin(a) * r, scale * (0.45 + Math.pow(Math.random(), 1.7) * 1.6));
      }
    }
    while (i < total) {
      const [x, z] = this.spot(2);
      put(x, z, scale * (0.4 + Math.random() * 1.2));
    }

    inst.count = i;
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.scene.add(inst);
  }

  /* ------------------------------------------------------- hiding caves */
  /* a dark hole under a rock arch. A fish can go in to be out of sight. */
  buildHides() {
    const n = this.place.props.hides ?? 0;
    this.hides = [];
    if (!n) return;

    const rockMats = [0x5d686e, 0x53606a, 0x6a747a].map((c) => {
      const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.96, metalness: 0, flatShading: true, envMapIntensity: 0.25 });
      addToon(m, { strength: 0.3 });
      addCaustics(m, 0.09 * this.light.sun, 0x9fd8e8);
      return m;
    });
    const caveMat = new THREE.MeshStandardMaterial({
      color: 0x0a1014,
      roughness: 1,
      metalness: 0,
      side: THREE.BackSide,
      envMapIntensity: 0.15,
    });

    const placed = [];
    // many caves (the lagoon has 8) need a wider ring and a smaller gap
    const minGap = n > 5 ? 15 : 24;
    const attempts = n > 5 ? 90 : 40;
    for (let i = 0; i < n; i++) {
      const inTank = this.place.id === 'tank';
      let x = 0;
      let z = 0;
      let spotOk = false;
      // no two caves close enough to touch
      for (let attempt = 0; attempt < attempts && !spotOk; attempt++) {
        if (inTank) {
          x = 8;
          z = 5;
        } else if (this.place.bounds.type === 'river') {
          x = (Math.random() < 0.5 ? -1 : 1) * (this.place.bounds.half - 4);
          z = (Math.random() * 2 - 1) * this.place.bounds.len * 0.7;
        } else {
          const cap = Math.min(n > 5 ? 72 : 46, (this.place.bounds.r ?? 40) - 10);
          const a = Math.random() * 6.28;
          const r = Math.min(cap, i === 0 ? 14 : 18 + Math.random() * Math.max(12, cap - 18));
          x = Math.cos(a) * r;
          z = Math.sin(a) * r;
        }
        spotOk = placed.every((p) => Math.hypot(p.x - x, p.z - z) > minGap);
      }
      if (!spotOk) continue;
      placed.push({ x, z });
      const y = this.place.floor(x, z);
      const R = inTank ? 1.3 : 1.8 + Math.random() * 0.7;

      // the mouth faces the open water, so a cave is never buried in a wall
      const ry = Math.atan2(x, z) + (inTank ? 0 : (Math.random() - 0.5) * 0.9);
      const g = new THREE.Group();
      g.position.set(x, y + R * 0.55, z);
      g.rotation.y = ry;

      // a rock mound behind the arch, so the cave cannot be seen through from outside
      const hill = new THREE.Mesh(new THREE.ConeGeometry(R * 1.05, R * 2.3, 16, 1, true), rockMats[1]);
      hill.rotation.x = Math.PI / 2;
      hill.position.z = R * 1.15;
      hill.castShadow = true;
      hill.receiveShadow = true;
      g.add(hill);

      // the dark tunnel inside it, with a stone back wall at the end
      const cave = new THREE.Mesh(new THREE.ConeGeometry(R * 0.93, R * 2.15, 18, 1, true), caveMat);
      cave.rotation.x = Math.PI / 2;
      cave.position.z = R * 1.08;
      g.add(cave);

      // an arch built from boulders, so the rock looks broken, not moulded
      const chunks = 9;
      for (let k = 0; k <= chunks; k++) {
        const a = Math.PI * (k / chunks);
        const rr = R * (1.02 + Math.sin(k * 2.3) * 0.05);
        const rs = rr * (0.4 + Math.random() * 0.2);
        const lx = Math.cos(a) * rr;
        const ly = Math.sin(a) * rr;
        const lz = (Math.random() - 0.5) * 0.55;
        const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(rs, 0), rockMats[k % 3]);
        rock.position.set(lx, ly, lz);
        rock.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        rock.scale.set(1, 0.85 + Math.random() * 0.5, 0.9);
        rock.castShadow = true;
        rock.receiveShadow = true;
        g.add(rock);
        // the stone is solid, but the mouth between the boulders stays open
        this.addCollider(
          x + lx * Math.cos(ry) + lz * Math.sin(ry),
          z - lx * Math.sin(ry) + lz * Math.cos(ry),
          rs * 0.9,
          y + R * 0.55 + ly - rs,
          y + R * 0.55 + ly + rs
        );
      }

      // heavy feet at the sides
      for (const s of [-1, 1]) {
        const fs = R * (0.6 + Math.random() * 0.14);
        const foot = new THREE.Mesh(new THREE.IcosahedronGeometry(fs, 0), rockMats[1]);
        const fLx = s * R * 1.04;
        const fLz = 0.2;
        foot.position.set(fLx, -R * 0.52, fLz);
        foot.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        foot.scale.set(1.15, 0.85, 1.2);
        foot.castShadow = true;
        foot.receiveShadow = true;
        g.add(foot);
        this.addCollider(
          x + fLx * Math.cos(ry) + fLz * Math.sin(ry),
          z - fLx * Math.sin(ry) + fLz * Math.cos(ry),
          fs * 0.9,
          y + R * 0.55 - R * 0.52 - fs,
          y + R * 0.55 - R * 0.52 + fs
        );
      }

      // rubble on the sand in front of the mouth
      for (let k = 0; k < 5; k++) {
        const rub = new THREE.Mesh(new THREE.IcosahedronGeometry(R * (0.1 + Math.random() * 0.16), 0), rockMats[k % 3]);
        const aa = Math.random() * 6.28;
        const dd = R * (1.0 + Math.random() * 0.9);
        rub.position.set(Math.cos(aa) * dd, -R * 0.5, 0.5 + Math.sin(aa) * dd * 0.5);
        rub.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        rub.castShadow = true;
        g.add(rub);
      }

      // small stalactites under the arch
      for (let k = 0; k < 4; k++) {
        const st = new THREE.Mesh(new THREE.ConeGeometry(R * 0.08, R * (0.35 + Math.random() * 0.35), 5), rockMats[2]);
        st.position.set((k - 1.5) * R * 0.34, R * 0.72, 0.4);
        st.rotation.x = Math.PI;
        g.add(st);
      }

      // a rim of light around the mouth: the cave can be seen from far off
      const glow = new THREE.Mesh(
        new THREE.TorusGeometry(R * 0.93, 0.16, 6, 30, Math.PI),
        new THREE.MeshBasicMaterial({ color: 0x7fe8ff, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false })
      );
      glow.position.z = -0.55;
      g.add(glow);

      // a little light inside, so the hole reads as a space and not a black shape
      const lamp = new THREE.PointLight(0x9fe8ff, 2.2, 12, 2);
      lamp.position.set(0, -R * 0.1, 0.4);
      g.add(lamp);

      // the tunnel is solid stone: you can swim in a short way, not out the back
      const toWorld = (lx, lz) => [
        x + lx * Math.cos(ry) + lz * Math.sin(ry),
        z - lx * Math.sin(ry) + lz * Math.cos(ry),
      ];
      // the back of the tunnel: a row of stone, wide enough to close the hole
      for (const bx of [-0.6, 0, 0.6]) {
        const [wx, wz] = toWorld(bx * R, R * 1.7);
        this.addCollider(wx, wz, R * 0.75, g.position.y - R, g.position.y + R * 1.1);
      }
      // the sides of the tunnel, so a fish cannot slip out through the rock
      for (const sz of [0.7, 1.35]) {
        for (const sx of [-1, 1]) {
          const [wx, wz] = toWorld(sx * R * 0.95, R * sz);
          this.addCollider(wx, wz, R * 0.6, g.position.y - R, g.position.y + R * 1.1);
        }
      }

      this.scene.add(g);
      this.hides.push({ x, z, y: g.position.y, r: R * 1.05, group: g, glow, t: 0, coolUntil: 0, calmed: false });
    }
  }

  /* ---------------------------------------------------------------- coral */
  buildCoral() {
    const shape = new THREE.Shape();
    const lobes = 40;
    shape.moveTo(-0.07, 0.0);
    shape.bezierCurveTo(-0.34, 0.12, -0.66, 0.26, -0.74, 0.34);
    for (let i = 0; i <= lobes; i++) {
      const t = i / lobes;
      const a = Math.PI * 0.855 - t * Math.PI * 0.71;
      const r = 0.8 + 0.028 * Math.sin(i * 2.1) + 0.016 * Math.sin(i * 5.3);
      shape.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.98);
    }
    shape.bezierCurveTo(0.42, 0.26, 0.14, 0.1, 0.07, 0.0);
    shape.closePath();
    const fanGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.055, bevelEnabled: false, curveSegments: 1 });
    fanGeo.translate(0, 0, -0.028);

    const fanMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.4,
    });
    addCaustics(fanMat, 0.2 * this.light.sun, 0xd8f2ff);
    addToon(fanMat, { strength: 0.55 });
    // a coral right at the eye must not hide the fish
    addNearFade(fanMat, { near: 0.5, far: 1.6 });

    const cfg = this.place.coral || {};
    const patches = cfg.patches ?? 5;
    const perPatch = cfg.perPatch ?? 34;
    const maxFans = cfg.fans ?? 220;
    const maxBrains = cfg.brains ?? 120;
    const fans = new THREE.InstancedMesh(fanGeo, fanMat, maxFans);
    const brainGeo = new THREE.SphereGeometry(0.62, 12, 9);
    brainGeo.scale(1, 0.58, 1);
    const brainMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0,
      envMapIntensity: 0.3,
    });
    addCaustics(brainMat, 0.22 * this.light.sun, 0xd8f2ff);
    addToon(brainMat, { strength: 0.5 });
    addNearFade(brainMat, { near: 0.6, far: 1.9 });
    const brains = new THREE.InstancedMesh(brainGeo, brainMat, maxBrains);

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const fanColors = ['#f0703f', '#ffa054', '#e05a9c', '#a86adc', '#ffc44d', '#46c0b0', '#ff8f7a'];
    const brainColors = ['#e0b872', '#c49ab8', '#96b878', '#efd7a0', '#b8895e'];

    let fi = 0;
    let bi = 0;
    for (let p = 0; p < patches; p++) {
      const [px, pz] = this.spot(8);
      for (let k = 0; k < perPatch; k++) {
        const a = Math.random() * 6.28;
        const r = Math.pow(Math.random(), 0.7) * 13;
        const x = px + Math.cos(a) * r;
        const z = pz + Math.sin(a) * r;
        const y = this.place.floor(x, z);
        const s = 0.65 + Math.pow(Math.random(), 1.4) * 0.85;
        dummy.position.set(x, y - 0.1, z);
        dummy.rotation.set((Math.random() - 0.5) * 0.22, Math.random() * 6.28, (Math.random() - 0.5) * 0.18);
        dummy.scale.set(s, s * (0.95 + Math.random() * 0.45), s);
        dummy.updateMatrix();
        if (fi < maxFans) {
          fans.setMatrixAt(fi, dummy.matrix);
          if (s > 0.85) this.addCollider(x, z, s * 0.42, y - 0.4, y + s);
          col.set(fanColors[Math.floor(Math.random() * fanColors.length)]);
          col.offsetHSL((Math.random() - 0.5) * 0.05, -0.14 + (Math.random() - 0.5) * 0.1, -0.04 + (Math.random() - 0.5) * 0.08);
          fans.setColorAt(fi, col);
          fi++;
        }
        if (Math.random() < 0.55 && bi < maxBrains) {
          const bx = px + Math.cos(a + 1.2) * r * 0.7;
          const bz = pz + Math.sin(a + 1.2) * r * 0.7;
          const by = this.place.floor(bx, bz);
          const bs = 0.5 + Math.random() * 1.1;
          dummy.position.set(bx, by + bs * 0.1, bz);
          dummy.rotation.set(0, Math.random() * 6.28, 0);
          dummy.scale.setScalar(bs);
          dummy.updateMatrix();
          brains.setMatrixAt(bi, dummy.matrix);
          this.addCollider(bx, bz, bs * 0.72, by - 0.3, by + bs * 0.7);
          col.set(brainColors[Math.floor(Math.random() * brainColors.length)]);
          col.offsetHSL(0, 0, (Math.random() - 0.5) * 0.08);
          brains.setColorAt(bi, col);
          bi++;
        }
      }
    }
    fans.count = fi;
    brains.count = bi;
    fans.instanceMatrix.needsUpdate = true;
    brains.instanceMatrix.needsUpdate = true;
    fans.castShadow = true;
    fans.receiveShadow = true;
    brains.castShadow = true;
    brains.receiveShadow = true;
    if (fans.instanceColor) fans.instanceColor.needsUpdate = true;
    if (brains.instanceColor) brains.instanceColor.needsUpdate = true;
    this.scene.add(fans, brains);
  }

  /* ----------------------------------------------------------------- kelp */
  buildKelp() {
    const geo = new THREE.PlaneGeometry(0.6, 2.9, 2, 8);
    const kp = geo.attributes.position;
    for (let i = 0; i < kp.count; i++) {
      const y = kp.getY(i) + 1.45;
      const t = y / 2.9;
      kp.setX(i, kp.getX(i) * (1 - t * 0.72));
      kp.setY(i, y * (0.9 + 0.12 * Math.sin(y * 2.2)));
    }
    geo.computeVertexNormals();
    const blades = [0, Math.PI / 3, -Math.PI / 3].map((a) => {
      const g = geo.clone();
      g.rotateY(a);
      return g;
    });
    const plant = mergeGeometries(blades, false);
    blades.forEach((b) => b.dispose());
    geo.dispose();

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.8,
      metalness: 0,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      envMapIntensity: 0.3,
    });
    addSway(mat, { amount: 0.55, speed: 0.75 });
    addCaustics(mat, 0.16 * this.light.sun, 0xd8f6ff);
    // a tall blade must never fill the camera view
    addNearFade(mat, { near: 1.1, far: 2.8 });

    const count = this.place.props.kelp;
    const inst = new THREE.InstancedMesh(plant, mat, count);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let i = 0;
    for (let k = 0; k < count * 2 && i < count; k++) {
      const [x, z] = this.spot(3);
      const y = this.place.floor(x, z);
      const s = 0.55 + Math.random() * 0.7;
      dummy.position.set(x, y - 0.05, z);
      dummy.rotation.set(0, Math.random() * 6.28, (Math.random() - 0.5) * 0.18);
      dummy.scale.set(s, s * (0.75 + Math.random() * 0.8), s);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.3 + Math.random() * 0.08, 0.4 + Math.random() * 0.2, 0.22 + Math.random() * 0.14);
      inst.setColorAt(i, col);
      i++;
    }
    inst.count = i;
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.scene.add(inst);
  }

  /* --------------------------------------------------------------- reeds */
  buildReeds() {
    const geo = new THREE.ConeGeometry(0.05, 1.9, 4, 3);
    geo.translate(0, 0.95, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
    addSway(mat, { amount: 0.35, speed: 0.9 });
    addNearFade(mat, { near: 1.0, far: 2.5 });
    const count = this.place.props.reeds;
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let i = 0;
    for (let k = 0; k < count * 2 && i < count; k++) {
      const b = this.place.bounds;
      let x;
      let z;
      if (b.type === 'river') {
        x = (Math.random() < 0.5 ? -1 : 1) * (b.half - 1 - Math.random() * 3);
        z = (Math.random() * 2 - 1) * b.len * 0.9;
      } else if (b.type === 'box') {
        x = (Math.random() < 0.5 ? -1 : 1) * (b.x - 1.2 - Math.random() * 1.6);
        z = (Math.random() * 2 - 1) * (b.z - 1.2);
      } else {
        const a = Math.random() * 6.28;
        const r = b.r * (0.72 + Math.random() * 0.22);
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
      }
      const y = this.place.floor(x, z);
      if (y > -0.4) continue;
      const s = 0.7 + Math.random() * 0.7;
      dummy.position.set(x, y - 0.05, z);
      dummy.rotation.set((Math.random() - 0.5) * 0.14, Math.random() * 6.28, (Math.random() - 0.5) * 0.14);
      dummy.scale.set(s, s * (0.8 + Math.random() * 0.7), s);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.22 + Math.random() * 0.08, 0.45 + Math.random() * 0.2, 0.26 + Math.random() * 0.14);
      inst.setColorAt(i, col);
      i++;
    }
    inst.count = i;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.scene.add(inst);
  }

  /* ----------------------------------------------------------- lily pads */
  buildLilies() {
    const shape = new THREE.Shape();
    const seg = 26;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 1.85 + 0.14;
      const r = 0.55 + 0.06 * Math.sin(i * 1.7);
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.lineTo(0.04, 0);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape, 20);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
    const count = this.place.props.lilies;
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const [x, z] = this.spot(2);
      dummy.position.set(x, -0.06 + Math.random() * 0.02, z);
      dummy.rotation.set(0, Math.random() * 6.28, 0);
      dummy.scale.setScalar(0.7 + Math.random() * 0.9);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.28 + Math.random() * 0.06, 0.45, 0.24 + Math.random() * 0.12);
      inst.setColorAt(i, col);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.scene.add(inst);
  }

  /* -------------------------------------------------------------- surface */
  buildSurface() {
    const geo = new THREE.PlaneGeometry(2400, 2400, 160, 160);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSun: { value: this.sunDir },
        uFade: { value: 1 },
        uWave: { value: this.place.wave },
        uTint: { value: new THREE.Color(this.place.fog[1].c) },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uWave;
        varying vec3 vW;
        varying vec3 vN;
        varying float vH;
        float waveH(vec2 p, float t) {
          return sin(p.x * 0.055 + t * 0.75) * 0.42
               + sin(p.y * 0.041 - t * 0.61 + 1.7) * 0.34
               + sin((p.x + p.y) * 0.031 + t * 0.47) * 0.26;
        }
        void main() {
          vec3 p = position;
          float h = waveH(p.xz, uTime) * uWave;
          p.y += h;
          float e = 1.1;
          float hx = (waveH(p.xz + vec2(e, 0.0), uTime) - waveH(p.xz, uTime)) * uWave;
          float hz = (waveH(p.xz + vec2(0.0, e), uTime) - waveH(p.xz, uTime)) * uWave;
          vN = normalize(vec3(-hx / e, 1.0, -hz / e));
          vH = h;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun;
        uniform float uTime;
        uniform float uFade;
        uniform vec3 uTint;
        varying vec3 vW;
        varying vec3 vN;
        varying float vH;

        void main() {
          vec3 n = normalize(vN);
          vec3 viewDir = normalize(cameraPosition - vW);
          // The surface is seen from under the water. Straight up, the sky
          // shows through a bright window (Snell's window); at a shallow look
          // the surface mirrors the water around it and melts into the haze.
          float through = clamp(dot(-viewDir, n), 0.0, 1.0);
          float win = smoothstep(0.46, 0.86, through);
          float upDot = clamp(n.y, 0.0, 1.0);
          vec3 mirror = uTint * 0.72;
          vec3 sky = mix(uTint, vec3(0.9, 0.98, 1.0), 0.4);
          vec3 col = mix(mirror, sky, win);
          col = mix(col, col * 1.15, pow(upDot, 2.0) * 0.3);

          // fine ripples on the roof of the water: bright drifting lines
          float rp = sin(vW.x * 1.05 + uTime * 1.25 + sin(vW.z * 0.52 - uTime * 0.8) * 1.6)
                   + sin(vW.z * 1.25 - uTime * 1.05 + sin(vW.x * 0.47 + uTime * 0.7) * 1.4);
          float ripple = 0.5 + 0.25 * rp;
          col *= mix(0.62, 1.1, ripple * (0.35 + 0.65 * win));
          col += vec3(0.32, 0.6, 0.7) * smoothstep(0.6, 0.92, ripple) * win * 0.5;

          vec3 halfV = normalize(uSun + viewDir);
          col += vec3(1.0, 0.98, 0.92) * pow(max(dot(n, halfV), 0.0), 150.0) * 1.1;

          // the daylight comes down through the roof of the water: seen from
          // below, straight up is bright, so the surface is no dark lid
          col += vec3(0.03, 0.07, 0.08) * win * (0.72 + 0.28 * sin(uTime * 0.8));

          float crest = smoothstep(0.78, 1.05, vH);
          col += vec3(0.4, 0.62, 0.7) * crest * 0.3;

          float alpha = mix(0.94, 0.62, win);
          alpha = mix(alpha, 0.99, crest);

          // Far off, the surface runs out into the haze of the water, so it
          // never draws a hard line along the top of the view. Close above the
          // fish it keeps its waves.
          float farFade = smoothstep(10.0, 75.0, length(cameraPosition - vW));
          col = mix(col, uTint, farFade * 0.95);
          alpha *= 1.0 - farFade * 0.85;

          gl_FragColor = vec4(col * mix(0.4, 1.0, uFade), alpha * mix(0.8, 1.0, uFade));
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    });
    this.surface = new THREE.Mesh(geo, mat);
    this.surface.position.y = 0;
    this.surface.renderOrder = 3;
    this.scene.add(this.surface);
  }

  /* ----------------------------------------------------------- light rays */
  /* Sun shafts. Each shaft is two crossed planes, so it shows from every
     side. Shafts slant with the sun, start just under the surface and fade
     with depth. */
  buildRays() {
    const tex = makeShaftTexture();
    this.rays = new THREE.Group();
    const q0 = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.sunDir);
    const n = this.quality === 'low' ? 8 : 14;
    for (let i = 0; i < n; i++) {
      const w = 7 + Math.random() * 15;
      const h = 55 + Math.random() * 45;
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.25,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        color: new THREE.Color(i % 4 === 0 ? '#fff0d2' : '#c6edff'),
        fog: false,
      });
      const ray = new THREE.Group();
      const geo = new THREE.PlaneGeometry(w, h);
      const a = new THREE.Mesh(geo, mat);
      const b = new THREE.Mesh(geo, mat);
      b.rotation.y = Math.PI / 2;
      ray.add(a, b);
      ray.quaternion.copy(q0);
      const ang = Math.random() * 6.28;
      const r = 6 + Math.random() * 44;
      // the top end of the shaft sits just under the surface
      ray.position.set(Math.cos(ang) * r, 0.4 - this.sunDir.y * h * 0.5, Math.sin(ang) * r);
      ray.userData.mat = mat;
      ray.userData.base = 0.16 + Math.random() * 0.22;
      ray.userData.speed = 0.25 + Math.random() * 0.5;
      ray.userData.ph = Math.random() * 6.28;
      this.rays.add(ray);
    }
    this.scene.add(this.rays);
  }

  /* ---------------------------------------------------------------- snow */
  buildSnow() {
    const count = this.quality === 'low' ? 900 : 1800;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 70;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 40;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 70;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xdff4ff,
      size: 0.05,
      map: makeRadialTexture(32),
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      fog: true,
    });
    this.snow = new THREE.Points(geo, mat);
    this.snow.frustumCulled = false;
    this.scene.add(this.snow);
  }

  /* -------------------------------------------------------------- bubbles */
  /* Air bubbles rise around the fish, and a trail comes off its gills when
     it swims. They pop at the surface or when they drift too far away. */
  buildBubbles() {
    const count = this.quality === 'low' ? 36 : 72;
    const pos = new Float32Array(count * 3);
    this.bubbleData = [];
    for (let i = 0; i < count; i++) {
      pos[i * 3] = 0;
      pos[i * 3 + 1] = 999;
      pos[i * 3 + 2] = 0;
      this.bubbleData.push({
        x: 0,
        y: 999,
        z: 0,
        v: 0.35 + Math.random() * 0.55,
        ph: Math.random() * 6.28,
        wob: 0.08 + Math.random() * 0.22,
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xe8fbff,
      size: 0.17,
      map: makeBubbleTexture(64),
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      fog: true,
    });
    this.bubbles = new THREE.Points(geo, mat);
    this.bubbles.frustumCulled = false;
    this.scene.add(this.bubbles);
  }

  /* --------------------------------------------------------------- boats */
  buildBoats() {
    this.boats = [];
    const P = this.place.props;
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xeef6f8, roughness: 0.55, metalness: 0.1 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x2f4a58, roughness: 0.7, metalness: 0.2 });
    const sailMat = new THREE.MeshStandardMaterial({ color: 0xf6fbff, roughness: 0.9, side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b48c, roughness: 0.85 });
    const coatMat = new THREE.MeshStandardMaterial({ color: 0x3e6b84, roughness: 0.8 });
    const hatMat = new THREE.MeshStandardMaterial({ color: 0xd8c070, roughness: 0.9 });
    const rodMat = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.7 });
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xe6f3f7, transparent: true, opacity: 0.55 });

    // a simple seated fisherman with a hat, a rod and a line in the water
    const addFisher = (g) => {
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.62, 8), coatMat);
      torso.position.set(0.15, 0.92, 0.18);
      g.add(torso);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), skinMat);
      head.position.set(0.15, 1.38, 0.18);
      g.add(head);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.035, 12), hatMat);
      brim.position.set(0.15, 1.52, 0.18);
      g.add(brim);
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.16, 10), hatMat);
      crown.position.set(0.15, 1.6, 0.18);
      g.add(crown);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.55), coatMat);
      arm.position.set(0.24, 1.08, 0.5);
      g.add(arm);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.03, 2.7, 5), rodMat);
      rod.position.set(0.3, 1.75, 0.95);
      rod.rotation.x = 0.72;
      rod.rotation.z = -0.12;
      g.add(rod);
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 3.2, 4), lineMat);
      line.position.set(0.42, 0.85, 1.84);
      g.add(line);
    };

    const small =
      this.place.id === 'lagoon'
        ? [
            { x: 26, z: -18, r: 1.0, sail: true },
            { x: -46, z: 22, r: 1.3, sail: false },
            { x: 58, z: 34, r: 2.6, sail: false },
            { x: -24, z: -42, r: 1.15, sail: false, fisher: true },
            { x: 40, z: 12, r: 1.05, sail: false, fisher: true },
          ]
        : this.place.id === 'lake'
          ? [
              { x: 22, z: -20, r: 0.95, sail: false, fisher: true },
              { x: -34, z: 18, r: 1.05, sail: true },
              { x: 36, z: 30, r: 0.85, sail: false, fisher: true },
            ]
          : P.bigBoats
            ? []
            : [
                { x: 26, z: -18, r: 1.0, sail: true },
                { x: -46, z: 22, r: 1.3, sail: false },
                { x: 58, z: 34, r: 2.6, sail: false },
              ];

    const limit = this.place.bounds.type === 'circle' ? Math.min(90, this.place.bounds.r * 0.72) : 90;
    for (const s of small) {
      const g = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.28, 3.4, 10), hullMat);
      hull.rotation.z = Math.PI / 2;
      hull.scale.set(1, 1, 0.6);
      hull.position.y = 0.24;
      g.add(hull);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 1.1), trimMat);
      deck.position.y = 0.52;
      g.add(deck);
      if (s.sail) {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.2, 6), trimMat);
        mast.position.set(0.1, 2.1, 0);
        g.add(mast);
        const shape = new THREE.Shape();
        shape.moveTo(0, 0);
        shape.lineTo(1.5, 0);
        shape.lineTo(0, 2.5);
        shape.closePath();
        const sail = new THREE.Mesh(new THREE.ShapeGeometry(shape), sailMat);
        sail.position.set(0.16, 0.7, 0);
        sail.rotation.y = 0.2;
        g.add(sail);
      } else {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.8), hullMat);
        box.position.set(-0.6, 0.9, 0);
        g.add(box);
      }
      if (s.fisher) addFisher(g);
      g.position.set(s.x, 0, s.z);
      // keep the fishing boats turned broadside so the line shows from below
      g.rotation.y = s.fisher ? (Math.random() < 0.5 ? 0.2 : -0.2) : Math.random() * 6.28;
      g.scale.setScalar(s.r);
      g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      this.scene.add(g);
      this.boats.push({ g, kind: 'small', base: s.r, t: Math.random() * 10, drift: (Math.random() - 0.5) * 0.4, limit });
    }

    // large ships for the open deep sea: long hull, cabins and funnel
    const nBig = P.bigBoats || 0;
    const shipDark = new THREE.MeshStandardMaterial({ color: 0x7a2f28, roughness: 0.7, metalness: 0.15 });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x9a8a6a, roughness: 0.85 });
    const winMat = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, toneMapped: false });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xe8e2d0, roughness: 0.75 });
    const shipR = this.place.bounds.type === 'circle' ? this.place.bounds.r : 90;
    for (let i = 0; i < nBig; i++) {
      const L = 16 + Math.random() * 8;
      const W = 4.2 + Math.random() * 1.2;
      const g = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(W * 0.5, W * 0.3, L, 12), shipDark);
      hull.rotation.z = Math.PI / 2;
      hull.scale.set(1, 1, 0.62);
      hull.position.y = 0.3;
      g.add(hull);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(L * 0.86, 0.5, W * 0.85), deckMat);
      deck.position.y = 1.1;
      g.add(deck);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(L * 0.26, 2.6, W * 0.7), hullMat);
      cabin.position.set(-L * 0.1, 2.6, 0);
      g.add(cabin);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(L * 0.12, 1.4, W * 0.55), hullMat);
      bridge.position.set(-L * 0.1, 4.4, 0);
      g.add(bridge);
      const windows = new THREE.Mesh(new THREE.BoxGeometry(L * 0.115, 0.42, W * 0.57), winMat);
      windows.position.set(-L * 0.1, 4.55, 0);
      g.add(windows);
      const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.8, 2.8, 12), shipDark);
      funnel.position.set(L * 0.02, 5.2, 0);
      g.add(funnel);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.78, 0.5, 12), bandMat);
      band.position.set(L * 0.02, 5.9, 0);
      g.add(band);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 6, 6), shipDark);
      mast.position.set(L * 0.3, 4.2, 0);
      g.add(mast);
      const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 4.4, 6), shipDark);
      boom.rotation.z = Math.PI / 2;
      boom.position.set(L * 0.3, 5.6, 0);
      g.add(boom);
      const c1 = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.2, W * 0.45), new THREE.MeshStandardMaterial({ color: 0xc0563a, roughness: 0.8 }));
      c1.position.set(L * 0.2, 1.95, W * 0.12);
      g.add(c1);
      const c2 = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.2, W * 0.45), new THREE.MeshStandardMaterial({ color: 0x3e7fa0, roughness: 0.8 }));
      c2.position.set(L * 0.2, 1.95, -W * 0.32);
      g.add(c2);
      const z = (nBig === 1 ? 0 : (i / (nBig - 1)) * 2 - 1) * 42 + (Math.random() - 0.5) * 10;
      const range = Math.sqrt(Math.max(100, shipR * shipR - z * z)) * 0.82;
      const dir = Math.random() < 0.5 ? 1 : -1;
      g.position.set((Math.random() * 2 - 1) * range * 0.8, 0, z);
      g.rotation.y = dir > 0 ? 0 : Math.PI;
      g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      this.scene.add(g);
      this.boats.push({ g, kind: 'ship', len: L, t: Math.random() * 10, speed: dir * (1.0 + Math.random() * 0.8), range, drift: 0, base: 1 });
    }
  }

  /* ------------------------------------------------- surface weed (deep) */
  buildSurfaceWeed() {
    const count = this.quality === 'low' ? Math.round(this.place.props.surfaceWeed * 0.6) : this.place.props.surfaceWeed;
    const blade = new THREE.PlaneGeometry(1.5, 0.8, 2, 3);
    const bp = blade.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const x = bp.getX(i);
      const y = bp.getY(i);
      bp.setY(i, y + Math.sin(x * 2.2) * 0.12 - Math.pow(Math.abs(x) / 0.75, 2) * 0.18);
    }
    blade.computeVertexNormals();
    const parts = [0, Math.PI / 3, -Math.PI / 3].map((a) => {
      const g = blade.clone();
      g.rotateY(a);
      g.rotateX(Math.PI / 2);
      return g;
    });
    const clumpGeo = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    blade.dispose();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
    addSway(mat, { amount: 0.45, speed: 0.7 });
    addToon(mat, { strength: 0.3 });
    const inst = new THREE.InstancedMesh(clumpGeo, mat, count);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const [x, z] = this.spot(8);
      dummy.position.set(x, -0.35 - Math.random() * 0.5, z);
      dummy.rotation.set((Math.random() - 0.5) * 0.2, Math.random() * 6.28, (Math.random() - 0.5) * 0.2);
      dummy.scale.setScalar(0.8 + Math.random() * 1.5);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.27 + Math.random() * 0.09, 0.42 + Math.random() * 0.2, 0.2 + Math.random() * 0.14);
      inst.setColorAt(i, col);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;
    this.scene.add(inst);
    this.surfaceWeed = inst;
  }

  /* ------------------------------------------------- shipwreck (deep floor) */
  buildWreck() {
    const [x, z] = this.spot(22);
    const y = this.place.floor(x, z);
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const ry = Math.random() * 6.28;
    g.rotation.y = ry;
    const wood = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.95, metalness: 0 });
    const wood2 = new THREE.MeshStandardMaterial({ color: 0x3a2e22, roughness: 0.95, metalness: 0 });
    const moss = new THREE.MeshStandardMaterial({ color: 0x3c5a42, roughness: 0.95, metalness: 0 });
    addToon(wood, { strength: 0.25 });
    addToon(wood2, { strength: 0.25 });
    const add = (mesh, px, py, pz, rx = 0, rz = 0, ry2 = 0) => {
      mesh.position.set(px, py, pz);
      mesh.rotation.set(rx, ry2, rz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    // keel and ribs of a broken wooden hull
    add(new THREE.Mesh(new THREE.BoxGeometry(12, 0.4, 0.55), wood2), 0, 0.35, 0, 0, 0.04);
    for (let k = 0; k < 7; k++) {
      const rx = -5.1 + k * 1.7;
      for (const side of [-1, 1]) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.5 - Math.abs(k - 3) * 0.22, 0.32), k % 3 === 0 ? moss : wood);
        add(rib, rx, 1.35, side * 1.05, side * 0.52, 0);
      }
    }
    // a few planks still clinging to the ribs
    add(new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.26, 0.16), wood), -2.6, 1.9, 1.5, 0.5, 0.03);
    add(new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.26, 0.16), wood2), 1.8, 1.5, -1.42, -0.5, -0.02);
    add(new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.26, 0.16), moss), 3.9, 1.1, 1.32, 0.48, 0.05);
    // a broken bow post leaning out of the sand
    add(new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.2, 0.55), wood2), 5.4, 1.5, 0, 0, -0.55);
    // the mast, snapped and leaning across the hull
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.36, 8.5, 8), wood), -0.8, 3.6, 0.3, 0.5, 0.72);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 4.2, 6), wood2), -2.4, 5.8, 1.7, 0.5, 1.45);
    // a couple of crates spilled on the sand
    add(new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.85, 1.1), wood), -4.4, 0.5, -2.2, 0, 0.2, 0.5);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.7, 0.8), wood2), 3.2, 0.42, 2.3, 0, 0.1, -0.4);
    this.scene.add(g);

    // colliders along the hull, the bow post and the mast
    const cos = Math.cos(ry);
    const sin = Math.sin(ry);
    for (const lx of [-4, 0, 4]) {
      this.addCollider(x + lx * cos, z - lx * sin, 2.1, y - 1, y + 2.6);
    }
    this.addCollider(x - 0.8 * cos, z + 0.8 * sin, 0.8, y - 1, y + 7.5);
  }

  /* --------------------------------------------------- submarine (deep water) */
  buildSubmarine() {
    const g = new THREE.Group();
    const yellow = new THREE.MeshStandardMaterial({ color: 0xe8b83a, roughness: 0.45, metalness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a343a, roughness: 0.55, metalness: 0.45 });
    const glass = new THREE.MeshBasicMaterial({ color: 0x8ff0ff, toneMapped: false });
    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(1.15, 5.4, 4, 14), yellow);
    hull.rotation.z = Math.PI / 2;
    g.add(hull);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.72, 1.2, 10), yellow);
    tower.position.set(0.5, 1.45, 0);
    g.add(tower);
    const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.28, 10), dark);
    hatch.position.set(0.5, 2.16, 0);
    g.add(hatch);
    const peri = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.5, 5), dark);
    peri.position.set(0.8, 2.7, 0);
    g.add(peri);
    // side portholes glow cyan, so the sub is easy to spot in the dark
    for (const sx of [-2.0, -0.6, 0.8, 2.2]) {
      for (const sz of [-1, 1]) {
        const port = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 10), glass);
        port.rotation.x = Math.PI / 2;
        port.position.set(sx, 0.15, sz * 1.06);
        g.add(port);
      }
    }
    // nose lamp and propeller with three blades
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), glass);
    lamp.position.set(3.95, 0, 0);
    g.add(lamp);
    const prop = new THREE.Group();
    prop.position.set(-3.95, 0, 0);
    for (let k = 0; k < 3; k++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.3, 0.06), dark);
      blade.position.y = -0.45;
      const holder = new THREE.Group();
      holder.rotation.x = (k / 3) * Math.PI * 2;
      holder.add(blade);
      prop.add(holder);
    }
    g.add(prop);
    // skids under the hull
    for (const sz of [-0.8, 0.8]) {
      const skid = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.16, 0.22), dark);
      skid.position.set(0, -1.35, sz);
      g.add(skid);
      for (const sx of [-1.4, 1.4]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.7, 0.14), dark);
        strut.position.set(sx, -0.95, sz);
        g.add(strut);
      }
    }
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(g);
    this.submarine = {
      g,
      prop,
      t: Math.random() * 10,
      ang: Math.random() * 6.28,
      rx: 62 + Math.random() * 10,
      rz: 46 + Math.random() * 8,
      depth: 24 + Math.random() * 8,
      rate: 0.032,
    };
  }

  /* --------------------------------------------------- floating mine (deep) */
  buildMine() {
    const [x, z] = this.spot(14);
    const floor = this.place.floor(x, z);
    const baseY = -7 - Math.random() * 3;
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2c3338, roughness: 0.55, metalness: 0.45, flatShading: true });
    addToon(metal, { strength: 0.3 });
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(1.9, 1), metal);
    g.add(body);
    // spikes around the ball
    const dirs = [
      [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
      [0.7, 0.7, 0.7], [-0.7, 0.7, 0.7], [0.7, -0.7, 0.7], [-0.7, -0.7, 0.7],
      [0.7, 0.7, -0.7], [-0.7, 0.7, -0.7], [0.7, -0.7, -0.7], [-0.7, -0.7, -0.7],
    ];
    for (const [dx, dy, dz] of dirs) {
      const len = Math.hypot(dx, dy, dz);
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.95, 6), metal);
      spike.position.set((dx / len) * 2.15, (dy / len) * 2.15, (dz / len) * 2.15);
      spike.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / len, dy / len, dz / len));
      g.add(spike);
    }
    const eye = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.16, 8), new THREE.MeshBasicMaterial({ color: 0xff5a4a, toneMapped: false }));
    eye.rotation.z = Math.PI / 2;
    eye.position.set(1.9, 0.4, 0.2);
    g.add(eye);
    this.scene.add(g);

    // chain from the mine down to a small stone on the floor
    const chainLen = baseY - floor;
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, chainLen, 5), new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.7, metalness: 0.4 }));
    chain.position.set(x, floor + chainLen / 2, z);
    this.scene.add(chain);
    const stone = new THREE.Mesh(new THREE.IcosahedronGeometry(0.8, 0), new THREE.MeshStandardMaterial({ color: 0x445466, roughness: 0.95, flatShading: true }));
    stone.position.set(x, floor + 0.3, z);
    this.scene.add(stone);
    this.mine = { g, baseY, ph: Math.random() * 6.28 };
  }

  /* ------------------------------------------------------------ fish tank */
  buildGlass() {
    const b = this.place.bounds;
    const h = 7.4;
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0xcdeef8,
      metalness: 0,
      roughness: 0.06,
      transparent: true,
      opacity: 0.2,
      envMapIntensity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const frame = new THREE.MeshStandardMaterial({ color: 0x223038, roughness: 0.4, metalness: 0.5 });

    const pane = (w, hh, x, y, z, ry) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, hh), glass);
      m.position.set(x, y, z);
      m.rotation.y = ry;
      this.scene.add(m);
    };
    pane(b.x * 2, h, 0, h / 2 - 1.2, -b.z, 0);
    pane(b.x * 2, h, 0, h / 2 - 1.2, b.z, 0);
    pane(b.z * 2, h, -b.x, h / 2 - 1.2, 0, Math.PI / 2);
    pane(b.z * 2, h, b.x, h / 2 - 1.2, 0, Math.PI / 2);

    // the frame of the tank
    for (const [w, d, x, z] of [
      [b.x * 2 + 0.4, 0.28, 0, -b.z],
      [b.x * 2 + 0.4, 0.28, 0, b.z],
      [0.28, b.z * 2, -b.x, 0],
      [0.28, b.z * 2, b.x, 0],
    ]) {
      for (const y of [h - 1.25, -0.02]) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22, Math.max(0.26, d * 0.12 + 0.16)), frame);
        m.position.set(x, y, z);
        this.scene.add(m);
      }
    }
    // corner posts and a pale light strip under the lid, so the glass box
    // reads clearly as a tank from inside
    const postGeo = new THREE.BoxGeometry(0.34, h, 0.34);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, frame);
        post.position.set(sx * b.x, h / 2 - 1.2, sz * b.z);
        this.scene.add(post);
      }
    }
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xcff6ff, toneMapped: false });
    for (const sz of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(b.x * 2 - 0.9, 0.09, 0.16), stripMat);
      strip.position.set(0, h - 1.42, sz * (b.z - 0.2));
      this.scene.add(strip);
    }
    for (const sx of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, b.z * 2 - 0.9), stripMat);
      strip.position.set(sx * (b.x - 0.2), h - 1.42, 0);
      this.scene.add(strip);
    }

    // a little castle and a filter pipe, for a real tank
    const castleMat = new THREE.MeshStandardMaterial({ color: 0xb9a992, roughness: 0.85 });
    const castle = new THREE.Group();
    const keep = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.4, 2.0), castleMat);
    keep.position.y = 1.2;
    castle.add(keep);
    for (const [x, z] of [[-1.0, -0.8], [1.0, -0.8], [0, 1.0]]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 3.0, 8), castleMat);
      tower.position.set(x, 1.5, z);
      castle.add(tower);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.8, 8), new THREE.MeshStandardMaterial({ color: 0x8a5a4a, roughness: 0.9 }));
      roof.position.set(x, 3.4, z);
      castle.add(roof);
    }
    castle.position.set(this.place.floor(0, 0) + 0, 0, -2.4);
    castle.position.y = this.place.floor(0, -2.4);
    castle.rotation.y = 0.35;
    castle.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.scene.add(castle);
    this.addCollider(0, -2.4, 2.2, castle.position.y - 1, castle.position.y + 3);

    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 5.2, 10), new THREE.MeshStandardMaterial({ color: 0x3a4a52, roughness: 0.5, metalness: 0.4 }));
    pipe.position.set(b.x - 1.2, 1.4, -b.z + 1.2);
    this.addCollider(b.x - 1.2, -b.z + 1.2, 0.28, -1, 3.9);
    this.scene.add(pipe);
  }

  /* ------------------------------------------- tank ornaments and fancy lights */
  buildTankExtras() {
    const floor = this.place.floor(0, 0);
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6a4526, roughness: 0.8 });
    const woodDark = new THREE.MeshStandardMaterial({ color: 0x4a2e18, roughness: 0.85 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xe0b040, roughness: 0.35, metalness: 0.7 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x4f5c66, roughness: 0.55, metalness: 0.5, flatShading: true });
    addToon(woodMat, { strength: 0.25 });
    addToon(ironMat, { strength: 0.3 });
    const shadowAll = (g) => g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

    // a sunken treasure chest with gold coins inside
    const chest = new THREE.Group();
    const cBase = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.85, 1.15), woodMat);
    cBase.position.y = 0.43;
    chest.add(cBase);
    for (const bx of [-0.56, 0.56]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.92, 1.2), goldMat);
      band.position.set(bx, 0.44, 0);
      chest.add(band);
    }
    const cLid = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.24, 1.2), woodDark);
    cLid.position.set(0, 1.14, -0.34);
    cLid.rotation.x = -0.62;
    chest.add(cLid);
    for (let k = 0; k < 8; k++) {
      const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 10), goldMat);
      coin.position.set(-0.52 + Math.random() * 1.04, 0.9 + Math.random() * 0.08, -0.25 + Math.random() * 0.65);
      coin.rotation.set((Math.random() - 0.5) * 0.5, 0, (Math.random() - 0.5) * 0.5);
      chest.add(coin);
    }
    chest.position.set(4.8, floor, 2.4);
    chest.rotation.y = 0.5;
    shadowAll(chest);
    this.scene.add(chest);
    this.addCollider(4.8, 2.4, 1.15, floor - 0.5, floor + 1.5);

    // an old iron anchor, leaning by the front glass
    const anchor = new THREE.Group();
    const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 3.2, 8), ironMat);
    shank.position.y = 1.6;
    anchor.add(shank);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.09, 6, 14), ironMat);
    ring.position.y = 3.28;
    anchor.add(ring);
    const stock = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.8, 6), ironMat);
    stock.rotation.z = Math.PI / 2;
    stock.position.y = 2.75;
    anchor.add(stock);
    const arms = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.15, 6, 12, Math.PI), ironMat);
    arms.rotation.z = Math.PI;
    arms.position.y = 0.98;
    anchor.add(arms);
    for (const sx of [-1, 1]) {
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.6, 5), ironMat);
      tip.position.set(sx * 0.85, 0.98, 0);
      tip.rotation.z = -sx * 0.5;
      anchor.add(tip);
    }
    anchor.position.set(-6.2, floor + 0.25, 2.8);
    anchor.rotation.z = 0.26;
    anchor.rotation.y = 0.4;
    shadowAll(anchor);
    this.scene.add(anchor);
    this.addCollider(-6.2, 2.8, 1.0, floor - 0.5, floor + 3.3);

    // a sunken barrel on its side
    const barrel = new THREE.Group();
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 1.5, 10), woodDark);
    drum.rotation.z = Math.PI / 2;
    barrel.add(drum);
    for (const bx of [-0.45, 0.0, 0.45]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.06, 5, 12), goldMat);
      hoop.rotation.y = Math.PI / 2;
      hoop.position.x = bx;
      barrel.add(hoop);
    }
    barrel.position.set(7.4, floor + 0.68, -4.4);
    barrel.rotation.y = 0.6;
    shadowAll(barrel);
    this.scene.add(barrel);
    this.addCollider(7.4, -4.4, 0.9, floor - 0.5, floor + 1.4);

    // a bubbler ornament that sends a stream of air up the tank
    const potMat = new THREE.MeshStandardMaterial({ color: 0x6a7a86, roughness: 0.7 });
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, 0.9, 10), potMat);
    pot.position.set(-2.8, floor + 0.45, 5.9);
    pot.castShadow = true;
    this.scene.add(pot);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.09, 6, 12), potMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(-2.8, floor + 0.9, 5.9);
    this.scene.add(rim);
    this.addCollider(-2.8, 5.9, 0.7, floor - 0.5, floor + 1.1);

    const fx = { bubbles: null, bubbleData: [], bub: { x0: -2.8, z0: 5.9, y0: floor + 0.95, top: -0.75 }, lights: [], t: 0 };
    const bn = this.quality === 'low' ? 22 : 40;
    const bpos = new Float32Array(bn * 3);
    for (let i = 0; i < bn; i++) {
      const a = Math.random() * 6.28;
      const r = Math.random() * 0.26;
      bpos[i * 3] = fx.bub.x0 + Math.cos(a) * r;
      bpos[i * 3 + 1] = fx.bub.y0 + Math.random() * (fx.bub.top - fx.bub.y0);
      bpos[i * 3 + 2] = fx.bub.z0 + Math.sin(a) * r;
      fx.bubbleData.push({ v: 0.55 + Math.random() * 0.6, ph: Math.random() * 6.28 });
    }
    const bgeo = new THREE.BufferGeometry();
    bgeo.setAttribute('position', new THREE.BufferAttribute(bpos, 3));
    const bmat = new THREE.PointsMaterial({
      color: 0xe8fbff,
      size: 0.24,
      map: makeBubbleTexture(64),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const bpoints = new THREE.Points(bgeo, bmat);
    bpoints.frustumCulled = false;
    this.scene.add(bpoints);
    fx.bubbles = bpoints;

    // bright plastic plants, so the tank looks decorated
    const plantCols = [0xff7ab8, 0x3fc8b0, 0x9be05a, 0xff9a4a];
    const clumps = [[-9.8, -5.0], [9.8, 5.2], [-1.0, 6.9], [9.6, -1.2]];
    let ci = 0;
    for (const [cx, cz] of clumps) {
      const mat = new THREE.MeshStandardMaterial({ color: plantCols[ci % plantCols.length], roughness: 0.7 });
      addToon(mat, { strength: 0.3 });
      addNearFade(mat, { near: 0.9, far: 2.4 });
      const clump = new THREE.Group();
      for (let k = 0; k < 6; k++) {
        const hgt = 1.1 + Math.random() * 1.5;
        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.13 + Math.random() * 0.07, hgt, 5), mat);
        blade.position.set((Math.random() - 0.5) * 0.8, hgt * 0.5, (Math.random() - 0.5) * 0.8);
        blade.rotation.set((Math.random() - 0.5) * 0.4, Math.random() * 6.28, (Math.random() - 0.5) * 0.4);
        clump.add(blade);
      }
      clump.position.set(cx, floor - 0.05, cz);
      this.scene.add(clump);
      ci++;
    }

    // fancy coloured lights near the top of the tank
    const lightSpecs = [
      { color: 0xff6ad2, x: -7.5, y: 5.0, z: -4.5, base: 4.2, ph: 0 },
      { color: 0x5ae0ff, x: 0, y: 5.2, z: 5.4, base: 3.8, ph: 2.1 },
      { color: 0xffd27a, x: 7.5, y: 5.0, z: -0.6, base: 4.2, ph: 4.2 },
    ];
    for (const s of lightSpecs) {
      const light = new THREE.PointLight(s.color, s.base, 18, 2);
      light.position.set(s.x, s.y, s.z);
      this.scene.add(light);
      const lamp = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.3, 0.3, 10),
        new THREE.MeshBasicMaterial({ color: s.color, toneMapped: false })
      );
      lamp.position.set(s.x, 6.0, s.z);
      this.scene.add(lamp);
      fx.lights.push({ light, base: s.base, ph: s.ph });
    }
    this.tankFx = fx;
  }

  /* ---------------------------------------------------------- query / hit */
  solidAt(x, y, z, pad = 0.3) {
    if (y < floorAt(x, z) + pad) return true;
    const cx = Math.floor(x / 12);
    const cz = Math.floor(z / 12);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const cell = this.grid.get(ix + ',' + iz);
        if (!cell) continue;
        for (const c of cell) {
          if (y > c.y1 + pad || y < c.y0 - pad) continue;
          if (Math.hypot(x - c.x, z - c.z) < c.r + pad) return true;
        }
      }
    }
    return false;
  }

  resolve(pos, radius) {
    let hit = false;
    const cx = Math.floor(pos.x / 12);
    const cz = Math.floor(pos.z / 12);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const cell = this.grid.get(ix + ',' + iz);
        if (!cell) continue;
        for (const c of cell) {
          if (pos.y > c.y1 + radius * 0.5 || pos.y < c.y0 - radius * 0.5) continue;
          const dx = pos.x - c.x;
          const dz = pos.z - c.z;
          const d = Math.hypot(dx, dz);
          const min = c.r + radius;
          if (d >= min) continue;
          const nx = d > 1e-4 ? dx / d : 1;
          const nz = d > 1e-4 ? dz / d : 0;
          pos.x = c.x + nx * min;
          pos.z = c.z + nz * min;
          hit = true;
        }
      }
    }
    return hit;
  }

  current(pos, out) {
    return currentAt(this.place, pos, this.t, out);
  }

  /* ---------------------------------------------------------------- update */
  update(dt, camera, playerPos, player) {
    this.t += dt;
    // plants near the eye of the camera fade away
    G.camera.value.copy(camera.position);
    const t = this.t;
    const depth = Math.max(0, -playerPos.y);
    const place = this.place;

    this.sunTarget.position.copy(playerPos);
    this.sun.position.copy(playerPos).addScaledVector(this.sunDir, 70);

    // colour of the water by depth
    const stops = place.fog;
    let a = stops[0];
    let b = stops[stops.length - 1];
    for (let i = 0; i < stops.length - 1; i++) {
      if (depth >= stops[i].d && depth <= stops[i + 1].d) {
        a = stops[i];
        b = stops[i + 1];
        break;
      }
      if (depth > stops[i + 1].d) {
        a = b = stops[stops.length - 1];
      }
    }
    const k = b.d === a.d ? 0 : smoothstep(depth, a.d, b.d);
    _fogC.copy(a.c).lerp(b.c, k);
    this.scene.fog.color.copy(_fogC);
    this.scene.fog.density = (FOG_DENSITY[place.id] ?? 0.012) + smoothstep(depth, 4, 60) * 0.004;
    this.scene.background = _fogC;

    const fall = smoothstep(depth, 2, place.depth);
    const p = this.pulseK || 0;
    this.sun.intensity = this.light.sun * (1 - fall * 0.72) + p * 1.3;
    this.rim.intensity = this.light.rim * (1 - fall * 0.5) + p * 0.7;
    this.bounce.intensity = this.light.bounce * (1 - fall * 0.5) + p * 0.35;
    this.hemi.intensity = this.light.hemi * (1 - fall * 0.35) + p * 0.9;

    this.surface.position.x = camera.position.x;
    this.surface.position.z = camera.position.z;
    this.surface.material.uniforms.uTime.value = t;
    this.surface.material.uniforms.uFade.value = 1 - smoothstep(depth, 6, 42);
    // the surface melts into the water of its own depth at a shallow look
    this.surface.material.uniforms.uTint.value.copy(_fogC);

    const rayFade = Math.exp(-depth * 0.05);
    for (const r of this.rays.children) {
      r.userData.mat.opacity = r.userData.base * rayFade * (0.78 + 0.22 * Math.sin(t * r.userData.speed + r.userData.ph));
    }
    this.rays.visible = rayFade > 0.03;
    this.rays.position.set(camera.position.x, 0, camera.position.z);

    if (this.bubbles) {
      const arr = this.bubbles.geometry.attributes.position.array;
      const bd = this.bubbleData;
      const pspd = player ? player.speed : 0;
      const head = player ? player.heading : null;
      const back = player ? player.design.length : 1;
      for (let i = 0; i < bd.length; i++) {
        const b = bd[i];
        b.y += b.v * dt;
        b.x += Math.sin(t * 1.6 + b.ph) * b.wob * dt;
        b.z += Math.cos(t * 1.25 + b.ph * 1.6) * b.wob * dt;
        const dx = b.x - playerPos.x;
        const dz = b.z - playerPos.z;
        if (b.y > -0.45 || dx * dx + dz * dz > 22 * 22) {
          // a stream from the gills while the fish swims, otherwise a few loose ones
          if (head && pspd > 0.7 && Math.random() < 0.7) {
            const k = back * (0.3 + Math.random() * 0.8);
            b.x = playerPos.x - head.x * k + (Math.random() - 0.5) * 0.35;
            b.y = playerPos.y + (Math.random() - 0.5) * 0.3;
            b.z = playerPos.z - head.z * k + (Math.random() - 0.5) * 0.35;
            b.v = 0.3 + Math.random() * 0.35;
          } else {
            const a2 = Math.random() * 6.28;
            const rr = 2.5 + Math.random() * 16;
            b.x = playerPos.x + Math.cos(a2) * rr;
            b.z = playerPos.z + Math.sin(a2) * rr;
            const fl = floorAt(b.x, b.z) + 0.5;
            b.y = Math.max(fl, Math.min(-0.9, playerPos.y - 2.2 + Math.random() * 4.4));
            b.v = 0.35 + Math.random() * 0.6;
          }
        }
        arr[i * 3] = b.x;
        arr[i * 3 + 1] = b.y;
        arr[i * 3 + 2] = b.z;
      }
      this.bubbles.geometry.attributes.position.needsUpdate = true;
    }

    if (this.snow) {
      this.snow.position.copy(camera.position);
      const arr = this.snow.geometry.attributes.position.array;
      for (let i = 0; i < arr.length / 3; i++) {
        arr[i * 3 + 1] -= dt * (0.18 + (i % 5) * 0.03);
        if (arr[i * 3 + 1] < -20) arr[i * 3 + 1] += 40;
      }
      this.snow.geometry.attributes.position.needsUpdate = true;
    }

    if (this.boats) {
      for (const b of this.boats) {
        const pos = b.g.position;
        if (b.kind === 'ship') {
          // big ships ride the high waves a little, damped by their weight
          pos.x += b.speed * dt;
          if (pos.x > b.range) pos.x = -b.range;
          else if (pos.x < -b.range) pos.x = b.range;
          pos.y = waveHeight(pos.x, pos.z, t, place.wave) * 0.32;
          b.g.rotation.z = Math.sin(t * 0.42 + b.t) * 0.045;
          b.g.rotation.x = Math.cos(t * 0.35 + b.t) * 0.025;
        } else {
          pos.y = waveHeight(pos.x, pos.z, t, place.wave) * 0.9;
          pos.x += b.drift * dt;
          const lim = b.limit || 90;
          if (pos.x > lim) pos.x = -lim;
          else if (pos.x < -lim) pos.x = lim;
          b.g.rotation.z = Math.sin(t * 0.7 + b.t) * 0.04;
          b.g.rotation.x = Math.cos(t * 0.55 + b.t) * 0.03;
        }
      }
    }

    // floating weed rocks gently with the waves (the leaves sway in the shader)
    if (this.surfaceWeed) {
      this.surfaceWeed.position.y = Math.sin(t * 0.65) * 0.14;
      this.surfaceWeed.rotation.y = Math.sin(t * 0.06) * 0.03;
    }

    // the submarine cruises a slow wide loop and its propeller turns
    if (this.submarine) {
      const s = this.submarine;
      s.t += dt;
      s.ang += s.rate * dt;
      const x = Math.cos(s.ang) * s.rx;
      const z = Math.sin(s.ang) * s.rz;
      s.g.position.set(x, -s.depth + Math.sin(t * 0.3) * 1.6, z);
      s.g.rotation.y = Math.atan2(-Math.cos(s.ang) * s.rz, -Math.sin(s.ang) * s.rx);
      s.g.rotation.z = Math.cos(t * 0.4) * 0.03;
      s.prop.rotation.x += dt * 7;
    }

    // the old mine bobs on its chain
    if (this.mine) {
      const m = this.mine;
      m.g.position.y = m.baseY + Math.sin(t * 0.5 + m.ph) * 0.35;
      m.g.rotation.y = t * 0.06;
      m.g.rotation.z = Math.sin(t * 0.35 + m.ph) * 0.04;
    }

    // tank bubbles rise from the bubbler, and the fancy lights cycle softly
    if (this.tankFx) {
      const fx = this.tankFx;
      fx.t += dt;
      for (const l of fx.lights) {
        l.light.intensity = l.base * (0.72 + 0.28 * Math.sin(fx.t * 0.7 + l.ph));
      }
      if (fx.bubbles) {
        const arr = fx.bubbles.geometry.attributes.position.array;
        for (let i = 0; i < fx.bubbleData.length; i++) {
          const d = fx.bubbleData[i];
          arr[i * 3 + 1] += d.v * dt;
          arr[i * 3] += Math.sin(t * 2.1 + d.ph) * 0.22 * dt;
          arr[i * 3 + 2] += Math.cos(t * 1.7 + d.ph) * 0.22 * dt;
          if (arr[i * 3 + 1] > fx.bub.top) {
            arr[i * 3 + 1] = fx.bub.y0;
            const a = Math.random() * 6.28;
            const r = Math.random() * 0.26;
            arr[i * 3] = fx.bub.x0 + Math.cos(a) * r;
            arr[i * 3 + 2] = fx.bub.z0 + Math.sin(a) * r;
          }
        }
        fx.bubbles.geometry.attributes.position.needsUpdate = true;
      }
    }
  }
}
