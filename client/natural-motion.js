import * as THREE from './vendor/three/build/three.module.js';

const clamp = THREE.MathUtils.clamp;
const smooth = x => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };
const SIDES = ['left', 'right'];
const FINGERS = ['Index', 'Middle', 'Ring', 'Little'];
export const MOTION_BONES = ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'leftEye', 'rightEye',
  ...SIDES.flatMap(side => ['Shoulder', 'UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot', 'Toes',
    'ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal', ...FINGERS.flatMap(f => [f + 'Proximal', f + 'Intermediate', f + 'Distal'])].map(part => side + part))];

class Spring {
  constructor(value = 0) { this.value = value; this.velocity = 0; }
  step(target, dt, omega = 7) {
    const error = this.value - target;
    const temp = (this.velocity + omega * error) * dt;
    const decay = Math.exp(-omega * dt);
    this.value = target + (error + temp) * decay;
    this.velocity = (this.velocity - omega * temp) * decay;
    return this.value;
  }
}

export class NaturalMotion {
  constructor(vrm, { seed = 71821, intensity = 1 } = {}) {
    this.vrm = vrm;
    this.root = vrm.scene;
    this.seed = seed >>> 0;
    this.intensity = clamp(Number(intensity) || 1, 0.35, 1.35);
    this.refs = new Map();
    for (const name of MOTION_BONES) {
      const node = vrm.humanoid?.getNormalizedBoneNode(name);
      if (!node) continue;
      this.refs.set(name, { node, restP: node.position.clone(), restQ: node.quaternion.clone(),
        baseP: node.position.clone(), baseQ: node.quaternion.clone(), targetQ: new THREE.Quaternion() });
    }
    this.time = 0;
    this.state = 'idle';
    this.style = 'neutral';
    this.nextPosture = 2.8;
    this.nextGlance = 3.5;
    this.nextResponse = 4;
    this.weightTarget = 0.15;
    this.turnTarget = 0;
    this.glanceX = 0;
    this.glanceY = 0;
    this.glanceUntil = 0;
    this.gesture = null;
    this.lastHand = 'left';
    this.gestureCount = 0;
    this.lastGestureEnd = -10;
    this.demoUntil = 0;
    this.demoStart = 0;
    this.activeWeight = 1;
    this.channels = Object.fromEntries(['weight', 'turn', 'lean', 'energy', 'gazeX', 'gazeY', 'speaking'].map(k => [k, new Spring()]));
    this.euler = new THREE.Euler(0, 0, 0, 'XYZ');
    this.offset = new THREE.Quaternion();
    this.rootQ = new THREE.Quaternion();
    this.tempQ = new THREE.Quaternion();
    this.tempQ2 = new THREE.Quaternion();
    this.parentQ = new THREE.Quaternion();
    this.a = new THREE.Vector3(); this.b = new THREE.Vector3(); this.c = new THREE.Vector3();
    this.target = new THREE.Vector3(); this.direction = new THREE.Vector3(); this.pole = new THREE.Vector3();
    this.knee = new THREE.Vector3(); this.from = new THREE.Vector3(); this.to = new THREE.Vector3();
    this.forward = new THREE.Vector3(); this.rootPosition = new THREE.Vector3();
    this.root.updateWorldMatrix(true, true);
    this.root.getWorldQuaternion(this.rootQ);
    this.legs = [];
    for (const side of SIDES) {
      const upper = this.refs.get(side + 'UpperLeg')?.node;
      const lower = this.refs.get(side + 'LowerLeg')?.node;
      const foot = this.refs.get(side + 'Foot')?.node;
      if (!upper || !lower || !foot) continue;
      upper.getWorldPosition(this.a); lower.getWorldPosition(this.b); foot.getWorldPosition(this.c);
      const l1 = this.a.distanceTo(this.b), l2 = this.b.distanceTo(this.c);
      if (l1 < 0.01 || l2 < 0.01) continue;
      const anchor = this.root.worldToLocal(this.c.clone());
      const footQ = foot.getWorldQuaternion(new THREE.Quaternion()).premultiply(this.rootQ.clone().invert());
      const toe = this.refs.get(side + 'Toes')?.node;
      const forward = toe ? toe.getWorldPosition(new THREE.Vector3()).sub(this.c) : new THREE.Vector3(0, 0, 1).applyQuaternion(this.rootQ);
      forward.y = 0;
      if (forward.lengthSq() < 0.00001) forward.set(0, 0, 1).applyQuaternion(this.rootQ);
      forward.normalize().applyQuaternion(this.rootQ.clone().invert());
      const rawFoot = vrm.humanoid?.getRawBoneNode?.(side + 'Foot');
      const rawAnchor = rawFoot ? this.root.worldToLocal(rawFoot.getWorldPosition(new THREE.Vector3())) : null;
      this.legs.push({ side, upper, lower, foot, l1, l2, anchor, footQ, forward, rawFoot, rawAnchor });
    }
    const left = this.refs.get('leftUpperArm');
    this.leftDown = left && Math.abs(left.node.rotation.z) > 0.2 ? Math.sign(left.node.rotation.z) : -1;
    const right = this.refs.get('rightUpperArm');
    this.rightDown = right && Math.abs(right.node.rotation.z) > 0.2 ? Math.sign(right.node.rotation.z) : 1;
    this.scale = clamp((this.refs.get('leftLowerLeg')?.restP.length() || 0.43) / 0.43, 0.5, 2);
    this.metrics = { state: 'idle', gesture: 'none', gestures: 0, footErrorMm: 0, activeWeight: 1 };
  }

  random() { this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0; return this.seed / 4294967296; }
  get previewing() { return this.time < this.demoUntil; }
  setIntensity(value) { this.intensity = clamp(Number(value) || 1, 0.35, 1.35); }
  preview() {
    this.demoStart = this.time; this.demoUntil = this.time + 13;
    this.nextResponse = this.time + 1.2; this.nextGlance = this.time + 2.2;
  }
  cancelPreview() {
    if (this.demoUntil <= this.time) return;
    this.demoUntil = 0;
    if (this.gesture) this.gesture.duration = Math.min(this.gesture.duration, this.time - this.gesture.start + 1.05);
  }
  setState(state) {
    if (state !== this.state && state !== 'idle') this.demoUntil = 0;
    if (state !== this.state && (state === 'idle' || state === 'listening') && this.gesture) {
      this.gesture.duration = Math.min(this.gesture.duration, this.time - this.gesture.start + 1.05);
    }
    if (state === 'listening' && this.state !== state) this.nextResponse = this.time + 1.6;
    this.state = state;
  }
  phrase(style = 'neutral', gesture = null) {
    this.demoUntil = 0;
    this.style = style;
    if (this.time - this.lastGestureEnd < 0.7 || this.gesture) return;
    const kind = style === 'gentle' ? 'reassure' : style === 'curious' ? 'question' :
      style === 'serious' ? 'explain' : style === 'playful' ? 'open' : gesture === 'tilt' ? 'question' : 'offer';
    this.startGesture(kind, 2.8 + this.random() * 0.9);
  }
  startGesture(kind, duration = 3) {
    this.lastHand = this.lastHand === 'left' ? 'right' : 'left';
    this.gesture = { kind, hand: this.lastHand, start: this.time, duration };
    this.gestureCount++;
  }

  // Restore the mixer pose, rather than subtracting Euler angles from a rotated bone.
  restoreBase() {
    for (const ref of this.refs.values()) {
      ref.node.position.copy(ref.baseP);
      ref.node.quaternion.copy(ref.baseQ);
    }
  }
  captureBase() {
    for (const ref of this.refs.values()) {
      ref.baseP.copy(ref.node.position);
      ref.baseQ.copy(ref.node.quaternion);
    }
  }
  pose(name, x = 0, y = 0, z = 0) {
    const ref = this.refs.get(name);
    if (!ref) return;
    this.euler.set(x, y, z);
    ref.targetQ.copy(ref.restQ).multiply(this.offset.setFromEuler(this.euler));
    ref.node.quaternion.slerp(ref.targetQ, this.activeWeight);
  }
  translate(name, x, y, z) {
    const ref = this.refs.get(name);
    if (!ref) return;
    this.target.copy(ref.restP); this.target.x += x; this.target.y += y; this.target.z += z;
    ref.node.position.lerp(this.target, this.activeWeight);
  }

  step(dt, { state = this.state, speaking = false, style = this.style, energy = 0, gaze = { x: 0, y: 0 },
    externalWeight = 0, reducedMotion = false } = {}) {
    dt = clamp(dt, 0, 0.08);
    this.time += dt;
    this.captureBase();
    this.activeWeight = 1 - clamp(externalWeight, 0, 1);
    const demo = this.previewing;
    if (demo) {
      const age = this.time - this.demoStart;
      state = age < 3 ? 'listening' : age < 5 ? 'thinking' : age < 11 ? 'speaking' : 'idle';
      speaking = state === 'speaking'; style = 'warm';
      energy = speaking ? 0.35 + 0.15 * Math.sin(this.time * 4.7) : 0;
    }
    this.style = style;
    if (this.time > this.nextPosture) {
      this.weightTarget = (this.random() - 0.5) * 1.6;
      this.turnTarget = (this.random() - 0.5) * 0.055;
      this.nextPosture = this.time + 7 + this.random() * 8;
    }
    if (this.time > this.nextGlance) {
      this.glanceX = (this.random() - 0.5) * (state === 'thinking' ? 0.38 : 0.22);
      this.glanceY = state === 'thinking' ? -0.10 : (this.random() - 0.5) * 0.08;
      this.glanceUntil = this.time + 0.9 + this.random() * 1.1;
      this.nextGlance = this.glanceUntil + 3.8 + this.random() * 4;
    }
    if (!reducedMotion && !this.gesture && this.time > this.nextResponse) {
      if (state === 'listening') this.startGesture('acknowledge', 1.7);
      else if (speaking && this.time - this.lastGestureEnd > 1.1) this.startGesture(style === 'gentle' ? 'reassure' : 'explain', 3.1);
      this.nextResponse = this.time + (speaking ? 4.5 : 5) + this.random() * 2.5;
    }
    let envelope = 0, beat = 0;
    const g = this.gesture;
    if (g) {
      const age = this.time - g.start;
      envelope = smooth(age / 0.55) * (1 - smooth((age - g.duration + 1.05) / 1.05));
      beat = Math.sin(Math.PI * clamp(age / g.duration, 0, 1));
      if (age >= g.duration) { this.lastGestureEnd = this.time; this.gesture = null; }
    }
    const amount = this.intensity * (reducedMotion ? 0.12 : 1);
    if (reducedMotion) envelope = 0;
    const talking = this.channels.speaking.step(speaking ? 1 : 0, dt, 6);
    const volume = this.channels.energy.step(clamp(energy, 0, 1), dt, 9);
    const shift = this.channels.weight.step(this.weightTarget, dt, 1.5);
    const turn = this.channels.turn.step(this.turnTarget, dt, 1.4);
    const lean = this.channels.lean.step(state === 'listening' ? 0.022 : state === 'thinking' || state === 'synthesizing' ? -0.012 : 0.004, dt, 3);
    const glance = this.time < this.glanceUntil;
    const gazeX = this.channels.gazeX.step(clamp(gaze.x || 0, -1, 1) * 0.13 + (glance ? this.glanceX : 0), dt, 4);
    const gazeY = this.channels.gazeY.step(clamp(gaze.y || 0, -1, 1) * 0.055 + (glance ? this.glanceY : 0), dt, 4);
    const breath = Math.sin(this.time * 1.38) * 0.72 + Math.sin(this.time * 0.83 + 1.3) * 0.28;
    const settle = Math.sin(this.time * 0.48 + 0.6);
    const gestureTwist = g && g.kind !== 'acknowledge' ? envelope * (g.hand === 'left' ? -1 : 1) * 0.025 : 0;
    const nod = g?.kind === 'acknowledge' ? envelope * Math.sin(beat * Math.PI) * 0.07 : 0;
    const speechBeat = talking * volume * Math.sin(this.time * 2.8) * 0.025;
    const tilt = g?.kind === 'question' ? envelope * 0.075 : 0;
    this.pose('hips', 0.005 * breath * amount, (turn + gestureTwist) * amount, -shift * 0.012 * amount);
    this.translate('hips', (shift * 0.014 + settle * 0.002) * amount * this.scale,
      this.legs.length === 2 ? -(0.005 + 0.0012 * breath) * amount * this.scale : 0, Math.sin(this.time * 0.36) * 0.002 * amount * this.scale);
    this.pose('spine', (lean + breath * 0.008) * amount, -turn * 0.35 * amount, shift * 0.008 * amount);
    this.pose('chest', (breath * 0.012 + speechBeat * 0.25) * amount, gestureTwist * 0.45 * amount, -shift * 0.004 * amount);
    this.pose('upperChest', breath * 0.007 * amount, -gestureTwist * 0.15 * amount, 0);
    this.pose('neck', (gazeY * 0.25 + nod * 0.25 + speechBeat * 0.25) * amount, gazeX * 0.23 * amount, tilt * 0.25 * amount);
    this.pose('head', (gazeY * 0.65 + nod * 0.75 + speechBeat * 0.7) * amount, gazeX * 0.67 * amount, (tilt + Math.sin(this.time * 0.64) * 0.009) * amount);
    for (const eye of ['leftEye', 'rightEye']) this.pose(eye, gazeY * 0.20 * amount, gazeX * 0.25 * amount, 0);
    for (const side of SIDES) {
      const sign = side === 'left' ? this.leftDown : this.rightDown;
      const active = g && g.kind !== 'acknowledge' && (g.hand === side || g.kind === 'open');
      const handGesture = active ? envelope * (g.kind === 'open' ? 0.8 : 1) : 0;
      const lift = handGesture * (g?.kind === 'reassure' ? 0.23 : g?.kind === 'question' ? 0.28 : 0.34);
      const bend = handGesture * (g?.kind === 'reassure' ? 1.02 : 0.90);
      const loose = Math.sin(this.time * 0.71 + (side === 'left' ? 0.2 : 1.8));
      this.pose(side + 'Shoulder', (breath * 0.008 - handGesture * 0.035) * amount,
        sign * handGesture * 0.025 * amount, -sign * (breath * 0.006 + handGesture * 0.025) * amount);
      this.pose(side + 'UpperArm', (0.025 * loose - handGesture * 0.13) * amount,
        sign * (0.018 * breath + handGesture * 0.10) * amount, -sign * (lift + loose * 0.012) * amount);
      this.pose(side + 'LowerArm', 0, sign * (bend + (0.025 + loose * 0.012)) * amount, -sign * handGesture * 0.025 * amount);
      this.pose(side + 'Hand', -sign * handGesture * 0.14 * amount, sign * handGesture * 0.12 * amount,
        sign * (0.035 + loose * 0.008 - handGesture * 0.06) * amount);
      for (let i = 0; i < FINGERS.length; i++) {
        const curl = (0.17 + i * 0.025) * (1 - handGesture * 0.65) * amount;
        this.pose(side + FINGERS[i] + 'Proximal', 0, 0, sign * curl);
        this.pose(side + FINGERS[i] + 'Intermediate', 0, 0, sign * curl * 0.75);
        this.pose(side + FINGERS[i] + 'Distal', 0, 0, sign * curl * 0.45);
      }
      this.pose(side + 'ThumbMetacarpal', 0.08 * amount, -sign * 0.12 * amount, sign * 0.06 * amount);
      this.pose(side + 'ThumbProximal', 0, 0, sign * 0.10 * amount);
      this.pose(side + 'ThumbDistal', 0, 0, sign * 0.08 * amount);
    }
    let footError = 0;
    if (this.activeWeight > 0.001) {
      this.root.updateWorldMatrix(true, true);
      for (const leg of this.legs) footError = Math.max(footError, this.plantFoot(leg, this.activeWeight));
    }
    this.metrics.state = demo ? 'preview:' + state : state;
    this.metrics.gesture = envelope > 0.02 && !reducedMotion ? g?.kind || 'settling' : 'none';
    this.metrics.gestures = this.gestureCount;
    this.metrics.footErrorMm = Math.round(footError * 100000) / 100;
    this.metrics.activeWeight = Math.round(this.activeWeight * 100) / 100;
    return this.metrics;
  }

  orient(node, from, to) {
    if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
    this.offset.setFromUnitVectors(from.normalize(), to.normalize());
    node.getWorldQuaternion(this.tempQ);
    this.tempQ.premultiply(this.offset);
    node.parent.getWorldQuaternion(this.parentQ).invert();
    node.quaternion.copy(this.parentQ.multiply(this.tempQ)).normalize();
    node.updateWorldMatrix(false, true);
  }
  rawFootDriftMm() {
    let distance = 0;
    for (const leg of this.legs) {
      if (!leg.rawFoot || !leg.rawAnchor) continue;
      this.target.copy(leg.rawAnchor); this.root.localToWorld(this.target);
      leg.rawFoot.getWorldPosition(this.c);
      distance = Math.max(distance, this.c.distanceTo(this.target));
    }
    return Math.round(distance * 100000) / 100;
  }
  plantFoot(leg, weight) {
    this.root.getWorldQuaternion(this.rootQ);
    leg.upper.getWorldPosition(this.a); leg.lower.getWorldPosition(this.b); leg.foot.getWorldPosition(this.c);
    this.target.copy(leg.anchor); this.root.localToWorld(this.target);
    this.target.lerpVectors(this.c, this.target, weight);
    this.direction.copy(this.target).sub(this.a);
    const distance = clamp(this.direction.length(), Math.abs(leg.l1 - leg.l2) + 0.0001, (leg.l1 + leg.l2) * 0.99999);
    this.direction.normalize();
    this.forward.copy(leg.forward).applyQuaternion(this.rootQ);
    this.pole.copy(this.forward).addScaledVector(this.direction, -this.forward.dot(this.direction)).normalize();
    const along = (leg.l1 * leg.l1 - leg.l2 * leg.l2 + distance * distance) / (2 * distance);
    const height = Math.sqrt(Math.max(0, leg.l1 * leg.l1 - along * along));
    this.knee.copy(this.a).addScaledVector(this.direction, along).addScaledVector(this.pole, height);
    this.from.copy(this.b).sub(this.a); this.to.copy(this.knee).sub(this.a);
    this.orient(leg.upper, this.from, this.to);
    leg.lower.getWorldPosition(this.b); leg.foot.getWorldPosition(this.c);
    this.from.copy(this.c).sub(this.b); this.to.copy(this.target).sub(this.b);
    this.orient(leg.lower, this.from, this.to);
    this.tempQ.copy(this.rootQ).multiply(leg.footQ);
    leg.foot.getWorldQuaternion(this.tempQ2).slerp(this.tempQ, weight);
    leg.foot.parent.getWorldQuaternion(this.parentQ).invert();
    leg.foot.quaternion.copy(this.parentQ.multiply(this.tempQ2)).normalize();
    leg.foot.updateWorldMatrix(false, true);
    leg.foot.getWorldPosition(this.c);
    return this.c.distanceTo(this.target);
  }
}
