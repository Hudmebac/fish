import * as THREE from 'three';
import { createFish } from '../fish/fish.js';
import { floorAt } from './world.js';
import { clampToPlace } from './habitats.js';

const clamp = THREE.MathUtils.clamp;
const FORWARD = new THREE.Vector3(1, 0, 0);
const _q = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();
const _head = new THREE.Vector3();
const _cur = new THREE.Vector3();

const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/* --------------------------------------------------------------------------
   The fish you swim as.

   It moves the way a fish moves: the nose leads, the body follows, and the
   tail beats faster when it goes faster. Nothing here is on rails.
-------------------------------------------------------------------------- */
export class Player {
  constructor(scene, design, place) {
    this.scene = scene;
    this.place = place;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.pos = this.group.position;

    this.yaw = Math.PI;
    this.pitch = 0;
    this.roll = 0;
    this.yawRate = 0;
    this.pitchRate = 0;
    this.speed = 0;
    this.phase = 0;
    this.bend = 0;
    this.elapsed = 0;
    this.eatPulse = 0;
    this.burst = 0;
    this.size = design.length;
    this.heading = new THREE.Vector3(0, 0, -1);

    this.light = new THREE.PointLight(0xb0f4ff, 2.6, 18, 2);
    this.light.position.set(0, 0.8, 0);
    this.group.add(this.light);

    this.body = null;
    this.setDesign(design);
    this.reset();
  }

  setDesign(design) {
    this.design = { ...design };
    if (this.body) {
      this.group.remove(this.body);
      disposeTree(this.body);
    }
    this.body = createFish(this.design, { detailed: true, outline: true });
    this.group.add(this.body);
    const ink = this.body.userData.outlineMat;
    this.body.traverse((o) => {
      if (o.isMesh) o.castShadow = o.material !== ink;
    });
    this.applyScale();
  }

  applyScale() {
    const s = this.design.length / 2;
    if (this.body) this.body.scale.setScalar(s);
    this.radius = this.design.length * 0.42;
    this.light.distance = 10 + this.design.length * 8;
  }

  /* grow (or shrink) the fish; used by the Growth and Survival modes and by the Predator start */
  setSize(len) {
    // Growth climbs to 34 m, so the top must cover it
    this.design.length = clamp(len, 0.03, 40);
    this.applyScale();
  }

  get depth() {
    return Math.max(0, -this.pos.y);
  }

  get maxSpeed() {
    // a giant fish stays quick enough to cross the place: the drag stops
    // growing past 3 m
    const L = Math.min(this.design.length, 3);
    return 7.4 / (0.62 + L * 0.22);
  }

  headingAt(target) {
    const cp = Math.cos(this.pitch);
    return target.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  bite() {
    this.eatPulse = 1;
  }

  /* input: { thrust, turn, climb, sprint } with turn and climb in -1..1 */
  update(dt, input, world) {
    this.elapsed += dt;
    const L = this.design.length;
    const sprint = !!input.sprint;
    const ratio = clamp(Math.abs(this.speed) / this.maxSpeed, 0, 1.4);

    const turn = clamp(input.turn || 0, -1, 1);
    const climb = clamp(input.climb || 0, -1, 1);

    // a fish turns slower when it is going fast
    const turnRate = 2.15 - 0.75 * Math.min(1, ratio);
    this.yawRate += (turn * turnRate - this.yawRate) * damp(7.5, dt);
    this.yaw += this.yawRate * dt;

    const climbRate = 1.5 - 0.35 * Math.min(1, ratio);
    if (climb !== 0) this.pitch += climb * climbRate * dt;
    else this.pitch -= this.pitch * damp(1.5, dt);
    this.pitch = clamp(this.pitch, -1.15, 1.15);

    const top0 = this.maxSpeed * (sprint ? 1.5 : 1);
    const top = top0 * (this.tired ? 0.62 : 1);
    const wants = input.rest ? 0 : clamp(input.thrust || 0, -1, 1);
    const target = wants > 0 ? top * (0.28 + 0.72 * wants) : 0;
    // a released fish glides: the drag is light, so it coasts a while
    const accel = wants > 0 ? (sprint ? 4.2 : 2.7) : 0.9;
    this.speed += (target - this.speed) * damp(accel, dt);
    if (wants < 0) this.speed = Math.max(0, this.speed + wants * 5 * dt);
    this.speed = clamp(this.speed, 0, top);
    this.burst += ((sprint && wants > 0 ? 1 : 0) - this.burst) * damp(4, dt);

    // the tail works harder when the fish works harder, and barely stirs
    // when the fish holds still in the water
    this.phase += (1.5 + 16.4 * Math.min(1, ratio + (sprint ? 0.25 : 0))) * dt;

    this.headingAt(this.heading);
    const px0 = this.pos.x;
    const pz0 = this.pos.z;
    this.pos.addScaledVector(this.heading, this.speed * dt);

    // the sea pushes a little, so you never glide in a straight line for long
    world.current(this.pos, _cur);
    this.pos.addScaledVector(_cur, dt * 0.5);

    // the floor is solid, the surface is a ceiling
    clampToPlace(this.place, this.pos, this.radius);
    const floor = floorAt(this.pos.x, this.pos.z) + this.radius * 1.15 + 0.22;
    if (this.pos.y < floor) {
      this.pos.y = floor;
      // a little nose-up off the sand, so the belly does not trail in it
      if (this.pitch < 0.05) this.pitch = 0.05;
      this.speed *= Math.exp(-0.9 * dt);
    }
    if (this.pos.y > -0.7) {
      this.pos.y = -0.7;
      if (this.pitch > -0.1) this.pitch = -0.1;
      this.speed *= Math.exp(-0.6 * dt);
    }

    // a giant fish does not let a small rock stop it, so the bump radius is capped
    if (world.resolve(this.pos, Math.min(this.radius, 3))) {
      // how much of the forward step the rock left the fish: 1 is a free
      // glide past it, 0 is a head-on bump. A graze costs a little speed, a
      // head-on bump stops the fish. These rates are per second, not per
      // frame, so the fish handles the same on a slow screen and a fast one.
      const want = this.speed * dt;
      const moved = (this.pos.x - px0) * this.heading.x + (this.pos.z - pz0) * this.heading.z;
      const free = want > 1e-6 ? moved / want : 0;
      this.speed *= Math.exp(-(free < 0.5 ? 6.3 : 1.5) * dt);
      this.hit = true;
    } else {
      this.hit = false;
    }

    // bank into the turn: a right turn (yawRate below zero) rolls the top to
    // the right side, so the fish leans the same way the camera does
    const bank = clamp(-this.yawRate * 0.26, -0.55, 0.55) * (0.4 + 0.6 * Math.min(1, ratio));
    this.roll += (bank - this.roll) * damp(4.5, dt);

    _q.setFromUnitVectors(FORWARD, this.heading);
    _qRoll.setFromAxisAngle(FORWARD, this.roll);
    _q.multiply(_qRoll);
    this.group.quaternion.slerp(_q, damp(12, dt));

    // the body bows into the turn: the tail swings to the outside
    const bendTarget = clamp(this.yawRate * 0.14, -0.3, 0.3);
    this.bend += (bendTarget - this.bend) * damp(5, dt);

    const u = this.body.userData.bodyMat.userData.u;
    const uf = this.body.userData.finMat.userData.u;
    for (const m of [u, uf]) {
      m.uPhase.value = this.phase;
      m.uSwimSpeed.value = 0;
      m.uWiggle.value = 0.1 + 0.12 * Math.min(1.1, ratio);
      m.uBend.value = this.bend;
    }

    // the pectoral fins scull when the fish is slow and fold away at speed
    const pecs = this.body.userData.pecs;
    if (pecs) {
      const idle = 1 - Math.min(1, ratio);
      const scull = Math.sin(this.elapsed * 3.1);
      for (const p of pecs) {
        p.rotation.x = scull * (0.12 + idle * 0.3) * p.userData.side - this.roll * 0.2;
        p.rotation.y = (0.1 + Math.min(1, ratio) * 0.55) * p.userData.side;
      }
    }

    // the whole body eases up and down in the water
    this.body.position.y = Math.sin(this.elapsed * 1.05) * 0.018 * (1 - Math.min(1, ratio));
    this.body.rotation.set(0, 0, 0);

    const s = L / 2;
    if (this.eatPulse > 0) {
      this.eatPulse = Math.max(0, this.eatPulse - dt * 4.5);
      this.body.scale.setScalar(s * (1 + Math.sin(this.eatPulse * Math.PI) * 0.08));
    } else if (Math.abs(this.body.scale.x - s) > 1e-4) {
      this.body.scale.setScalar(s);
    }

    return this.speed;
  }

  reset() {
    const p = this.place;
    const sz = p.id === 'river' ? 42 : p.id === 'tank' ? 2 : 22;
    const sy = p.id === 'tank' ? -2.4 : floorAt(0, sz) * 0.55;
    this.pos.set(0, sy, sz);
    this.yaw = Math.PI;
    this.pitch = 0;
    this.yawRate = 0;
    this.pitchRate = 0;
    this.speed = 0;
    this.roll = 0;
    this.bend = 0;
    this.phase = 0;
    this.heading.set(0, 0, -1);
    this.applyScale();
  }
}

function disposeTree(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const m = o.material;
    if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
    else if (m) m.dispose();
  });
}
