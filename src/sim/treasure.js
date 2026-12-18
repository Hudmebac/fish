/* Buried treasure.

   A few small chests lie under the sand of every place. You cannot see them
   from far away: only a faint gold glint marks the spot. Swim low over the
   sand and the sand lifts. If the sand is gold, a chest is close. Hold over
   the spot and the chest rises out of the sand. */

import * as THREE from 'three';
import { floorAt } from './world.js';

function spotIn(place, margin) {
  const b = place.bounds;
  if (b.type === 'circle') {
    const a = Math.random() * 6.28;
    const r = Math.sqrt(Math.random()) * Math.max(1, b.r - margin);
    return [Math.cos(a) * r, Math.sin(a) * r];
  }
  if (b.type === 'box') {
    return [(Math.random() * 2 - 1) * (b.x - margin), (Math.random() * 2 - 1) * (b.z - margin)];
  }
  return [(Math.random() * 2 - 1) * (b.half - margin), (Math.random() * 2 - 1) * (b.len - margin)];
}

/* a soft warm spot, so a chest can be seen in water that has no light */
function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,226,150,1)');
  r.addColorStop(0.42, 'rgba(255,201,95,0.42)');
  r.addColorStop(1, 'rgba(255,190,80,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeChest(glowMap) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0xb9803f, roughness: 0.76, metalness: 0.02, emissive: 0x2a1608, emissiveIntensity: 0.6 });
  const gold = new THREE.MeshStandardMaterial({
    color: 0xffc93c,
    roughness: 0.5,
    metalness: 0.08,
    emissive: 0x9a6200,
    emissiveIntensity: 0.85,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.3, 0.36), wood);
  body.position.y = 0.15;
  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 0.39), wood);
  lid.position.y = 0.35;
  const bandL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.46, 0.4), gold);
  bandL.position.set(-0.16, 0.21, 0);
  const bandR = bandL.clone();
  bandR.position.x = 0.16;
  const lock = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.13, 0.05), gold);
  lock.position.set(0, 0.31, 0.2);

  g.add(body, lid, bandL, bandR, lock);
  g.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });

  const glow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowMap,
      color: 0xffd98a,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  glow.scale.setScalar(1.1);
  glow.position.y = 0.55;
  g.add(glow);
  g.userData.glow = glow;
  return g;
}

export class Treasure {
  constructor(scene, place, quality = 'high') {
    this.items = [];

    const small = place.bounds.type === 'box';
    const n = small ? 2 : quality === 'low' ? 4 : 7;

    const glintGeo = new THREE.OctahedronGeometry(0.08, 0);
    const glowMap = glowTexture();
    for (let i = 0; i < n; i++) {
      const [x, z] = spotIn(place, small ? 2.2 : 12);
      const baseY = floorAt(x, z) - 0.26;
      const group = makeChest(glowMap);
      group.position.set(x, baseY, z);
      group.rotation.y = Math.random() * 6.28;

      // the faint gold mark on the sand, so a careful swimmer can find it
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffd36a,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.52, 22), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.29;
      group.add(ring);

      // a small sparkle in the water above the chest
      const glintMat = new THREE.MeshBasicMaterial({
        color: 0xffd76a,
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glint = new THREE.Mesh(glintGeo, glintMat);
      glint.position.y = 0.72;
      group.add(glint);

      scene.add(group);
      this.items.push({
        x,
        z,
        baseY,
        group,
        ring,
        glint,
        glow: group.userData.glow,
        ph: Math.random() * 6.28,
        dig: 0,
        reveal: 0,
        taken: false,
        ping: 0,
      });
    }
  }

  /* the first chest that is still buried, within a radius (null if none) */
  at(x, z, r = 4) {
    for (const t of this.items) {
      if (!t.taken && Math.hypot(t.x - x, t.z - z) < r) return t;
    }
    return null;
  }

  /* a light pulse shows every glint for a moment */
  ping(pos, radius = 18) {
    for (const t of this.items) {
      if (t.taken) continue;
      if (Math.hypot(t.x - pos.x, t.z - pos.z) < radius) t.ping = 2.2;
    }
  }

  take(t) {
    t.taken = true;
    t.group.visible = false;
  }

  /* returns the chests that came out of the sand in this step */
  update(dt, time, player) {
    const found = [];
    for (const t of this.items) {
      if (t.taken) continue;

      // the mark on the sand moves a little, and the pulse makes it bright
      t.ping = Math.max(0, t.ping - dt);
      const breath = Math.sin(time * 1.4 + t.ph);
      t.glint.material.opacity = 0.22 + 0.1 * breath + t.ping * 0.35;
      t.glow.material.opacity = 0.22 + 0.1 * breath + t.ping * 0.3;
      t.glow.scale.setScalar(0.95 + 0.12 * breath + t.ping * 0.4);
      t.glint.rotation.y += dt * (0.8 + t.ping * 4);
      t.glint.position.y = 0.7 + Math.sin(time * 1.7 + t.ph) * 0.05;

      if (t.reveal > 0) {
        t.reveal += dt;
        const k = Math.min(1, t.reveal / 0.7);
        // the chest rises, turns, and floats up a little
        t.group.position.y = t.baseY + k * 0.55 + Math.max(0, t.reveal - 0.7) * 0.4;
        t.group.rotation.y += dt * 5 * (1 - k * 0.6);
        t.ring.material.opacity = 0;
        t.ring.visible = false;
        if (t.reveal > 1.5) found.push(t);
        continue;
      }

      const d = Math.hypot(player.pos.x - t.x, player.pos.z - t.z);
      const lift = player.pos.y - t.baseY;
      if (d < 1.35 && lift < 1.4) {
        // the fish stirs the sand over the chest
        t.dig += dt * 1.6;
        t.ring.material.opacity = 0.2 + t.dig * 0.5;
        t.group.position.y = t.baseY + Math.min(0.12, t.dig * 0.1);
        if (t.dig > 0.7) t.reveal = 0.001;
      } else {
        t.dig = Math.max(0, t.dig - dt * 1.2);
        t.ring.material.opacity = 0.16;
        t.group.position.y = t.baseY + t.dig * 0.06;
      }
    }
    return found;
  }
}
