import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { retargetClip } from 'three/addons/utils/SkeletonUtils.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

// --- State & Globals ---
let currentVrm = null;
let scene, camera, renderer, clock, controls;
let audioContext = null;
let analyser = null;
let isSpeaking = false;
let blinkTimer = 0;
let nextBlinkTime = 3;
let mixers = []; // crossfade: {mixer, action, weight, state: 'in'|'full'|'out'}
const bones = {};
const mouseNdc = { x: 0, y: 0 };

const DEFAULT_VRM_FALLBACK = 'https://pixiv.github.io/three-vrm/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm';

window.addEventListener('pointermove', (e) => {
  mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouseNdc.y = (e.clientY / window.innerHeight) * 2 - 1;
});

window.addEventListener('error', (e) => {
  const el = document.getElementById('load-error');
  if (el) el.textContent = 'Error: ' + (e.message || e.error);
});
window.addEventListener('unhandledrejection', (e) => {
  const el = document.getElementById('load-error');
  if (el) el.textContent = 'Error: ' + (e.reason?.message || e.reason);
});

// --- Init Three.js Scene ---
function initScene() {
  const container = document.getElementById('canvas-container');
  clock = new THREE.Clock();

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff);

  camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 20.0);
  camera.position.set(0.0, 1.30, 1.45);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0.0, 1.3, 0.0);
  controls.enablePan = false;
  controls.minDistance = 0.5;
  controls.maxDistance = 3.0;
  controls.update();

  const light = new THREE.DirectionalLight(0xffffff, 1.5);
  light.position.set(1.0, 2.0, 1.0).normalize();
  scene.add(light);

  const ambient = new THREE.AmbientLight(0xffffff, 0.8);
  scene.add(ambient);

  window.addEventListener('resize', onWindowResize);
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

// --- Bones helper ---
function grabBones(vrm) {
  const names = ['hips', 'spine', 'chest', 'neck', 'head',
    'leftUpperArm', 'leftLowerArm', 'leftHand',
    'rightUpperArm', 'rightLowerArm', 'rightHand',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
    'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
  for (const n of names) bones[n] = vrm.humanoid?.getNormalizedBoneNode(n) || null;
}

// Natural A-pose: lower the arms from T-pose.
// Sign auto-detected: try both, keep the one putting the hand below the shoulder.
function applyRestPose(vrm) {
  vrm.update(0);
  for (const side of ['left', 'right']) {
    const arm = bones[side + 'UpperArm'];
    const hand = bones[side + 'Hand'];
    if (!arm || !hand) continue;

    const test = (sign) => {
      arm.rotation.set(0, 0, sign * 1.15);
      vrm.update(0);
      const handY = new THREE.Vector3();
      hand.getWorldPosition(handY);
      return handY.y;
    };
    arm.rotation.set(0, 0, 0);
    vrm.update(0);
    const shoulderY = new THREE.Vector3();
    arm.getWorldPosition(shoulderY);

    const downSign = test(-1) < test(1) ? -1 : 1;
    arm.rotation.set(0.05, 0, downSign * (1.15 + Math.random() * 0.05));
  }
  vrm.update(0);
}

// --- Load VRM Model ---
function loadVRM(url) {
  const status = document.getElementById('load-status');
  const loader = new GLTFLoader();
  loader.crossOrigin = 'anonymous';
  loader.register((parser) => new VRMLoaderPlugin(parser));

  status.textContent = 'Loading Avatar...';
  document.getElementById('loading-screen').style.display = 'flex';
  document.getElementById('loading-screen').style.opacity = '1';

  loader.load(
    url,
    (gltf) => {
      const vrm = gltf.userData.vrm;
      if (!vrm) {
        alert('Invalid VRM file.');
        return;
      }

      if (currentVrm) {
        scene.remove(currentVrm.scene);
        VRMUtils.deepDispose(currentVrm.scene);
      }
      mixers = [];

      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.removeUnnecessaryJoints(gltf.scene);

      currentVrm = vrm;
      scene.add(vrm.scene);
      VRMUtils.rotateVRM0(vrm);
      grabBones(vrm);
      applyRestPose(vrm);
      storeRestPose();
      const rawHip = vrm.humanoid?.getBoneNode('hips');
      rawHipRest = rawHip ? rawHip.position.clone() : null;

      const head = bones.head;
      if (head) {
        const headPos = new THREE.Vector3();
        head.getWorldPosition(headPos);
        camera.position.set(0.0, headPos.y + 0.10, 1.45);
        controls.target.set(0.0, headPos.y - 0.10, 0.0);
        controls.update();
      }

      document.getElementById('loading-screen').style.opacity = '0';
      setTimeout(() => {
        document.getElementById('loading-screen').style.display = 'none';
      }, 500);

      if (!greeted && animationFiles.includes(GREETING_FILE)) {
        greeted = true;
        mode = 'greeting';
        playVRMA(GREETING_FILE, { once: true, onEnd: () => { mode = 'idle'; idleGap = 0; } });
      } else if (autoMode) {
        greeted = true;
        mode = 'idle';
        idleGap = 0;
      } else if (currentAnim) {
        playVRMA(currentAnim);
      }
    },
    (progress) => {
      if (progress.total > 0) {
        status.textContent = `Loading: ${Math.round((progress.loaded / progress.total) * 100)}%`;
      }
    },
    (error) => {
      console.warn('VRM load failed:', error);
      if (url !== DEFAULT_VRM_FALLBACK) {
        loadVRM(DEFAULT_VRM_FALLBACK);
      } else {
        status.textContent = 'Failed to load model. Use top-right button to pick a .vrm file.';
      }
    }
  );
}

// --- Animations (VRMA native + FBX Mixamo retarget) + auto-rotate ---
let animationFiles = [];
let currentAnim = null;
let autoMode = false;
let autoIndex = 0;
let mode = 'idle';          // 'greeting' | 'anim' | 'idle' | 'speech' | 'manual'
let greeted = false;
let idleGap = 0;
let pendingEnd = null;
const GREETING_FILE = 'hello_wave.vrma';
const IDLE_FILE = 'Idle.vrma';
const AUTO_IDLE_SEC = 10;
const FADE_SEC = 0.8;

const MIXAMO_MAP = {
  'mixamorig:Hips': 'hips',
  'mixamorig:Spine': 'spine',
  'mixamorig:Spine1': 'chest',
  'mixamorig:Spine2': 'upperChest',
  'mixamorig:Neck': 'neck',
  'mixamorig:Head': 'head',
  'mixamorig:HeadTop_End': 'head',
  'mixamorig:LeftShoulder': 'leftShoulder',
  'mixamorig:LeftArm': 'leftUpperArm',
  'mixamorig:LeftForeArm': 'leftLowerArm',
  'mixamorig:LeftHand': 'leftHand',
  'mixamorig:RightShoulder': 'rightShoulder',
  'mixamorig:RightArm': 'rightUpperArm',
  'mixamorig:RightForeArm': 'rightLowerArm',
  'mixamorig:RightHand': 'rightHand',
  'mixamorig:LeftUpLeg': 'leftUpperLeg',
  'mixamorig:LeftLeg': 'leftLowerLeg',
  'mixamorig:LeftFoot': 'leftFoot',
  'mixamorig:LeftToeBase': 'leftToes',
  'mixamorig:RightUpLeg': 'rightUpperLeg',
  'mixamorig:RightLeg': 'rightLowerLeg',
  'mixamorig:RightFoot': 'rightFoot',
  'mixamorig:RightToeBase': 'rightToes',
  // fingers
  'mixamorig:LeftHandThumb1': 'leftThumbMetacarpal',
  'mixamorig:LeftHandThumb2': 'leftThumbProximal',
  'mixamorig:LeftHandThumb3': 'leftThumbDistal',
  'mixamorig:LeftHandIndex1': 'leftIndexProximal',
  'mixamorig:LeftHandIndex2': 'leftIndexMiddle',
  'mixamorig:LeftHandIndex3': 'leftIndexDistal',
  'mixamorig:LeftHandMiddle1': 'leftMiddleProximal',
  'mixamorig:LeftHandMiddle2': 'leftMiddleMiddle',
  'mixamorig:LeftHandMiddle3': 'leftMiddleDistal',
  'mixamorig:LeftHandRing1': 'leftRingProximal',
  'mixamorig:LeftHandRing2': 'leftRingMiddle',
  'mixamorig:LeftHandRing3': 'leftRingDistal',
  'mixamorig:LeftHandPinky1': 'leftLittleProximal',
  'mixamorig:LeftHandPinky2': 'leftLittleMiddle',
  'mixamorig:LeftHandPinky3': 'leftLittleDistal',
  'mixamorig:RightHandThumb1': 'rightThumbMetacarpal',
  'mixamorig:RightHandThumb2': 'rightThumbProximal',
  'mixamorig:RightHandThumb3': 'rightThumbDistal',
  'mixamorig:RightHandIndex1': 'rightIndexProximal',
  'mixamorig:RightHandIndex2': 'rightIndexMiddle',
  'mixamorig:RightHandIndex3': 'rightIndexDistal',
  'mixamorig:RightHandMiddle1': 'rightMiddleProximal',
  'mixamorig:RightHandMiddle2': 'rightMiddleMiddle',
  'mixamorig:RightHandMiddle3': 'rightMiddleDistal',
  'mixamorig:RightHandRing1': 'rightRingProximal',
  'mixamorig:RightHandRing2': 'rightRingMiddle',
  'mixamorig:RightHandRing3': 'rightRingDistal',
  'mixamorig:RightHandPinky1': 'rightLittleProximal',
  'mixamorig:RightHandPinky2': 'rightLittleMiddle',
  'mixamorig:RightHandPinky3': 'rightLittleDistal',
};

let rawHipRest = null;

// Convert Mixamo hip track (centimeters, absolute) to VRM meters + rest offset
function fixFbxClip(clip, srcClip) {
  if (!rawHipRest || !currentVrm) return clip;
  const hipsName = currentVrm.humanoid?.getBoneNode('hips')?.name;
  if (!hipsName) return clip;
  const srcTrack = srcClip.tracks.find((t) => t.name === 'mixamorig:Hips.position');
  if (!srcTrack) return clip;
  const s0 = [srcTrack.values[0], srcTrack.values[1], srcTrack.values[2]];
  for (const track of clip.tracks) {
    if (track.name !== hipsName + '.position') continue;
    const v = track.values;
    for (let i = 0; i < v.length; i += 3) {
      v[i] = rawHipRest.x + (v[i] - s0[0]) * 0.01;
      v[i + 1] = rawHipRest.y + (v[i + 1] - s0[1]) * 0.01;
      v[i + 2] = rawHipRest.z + (v[i + 2] - s0[2]) * 0.01;
    }
  }
  return clip;
}

function playClipOnVrm(clip, opts = {}) {
  // fade-out semua animasi lama
  for (const m of mixers) if (m.state !== "out") m.state = "out";

  const mixer = new THREE.AnimationMixer(currentVrm.scene);
  const action = mixer.clipAction(clip);
  action.setEffectiveWeight(0); // mulai dari 0 -> fade-in halus
  action.play();
  if (opts.once) {
    action.setLoop(THREE.LoopOnce);
    action.clampWhenFinished = false;
  }
  const entry = { mixer, action, weight: 0, state: "in", elapsed: 0, maxDur: opts.maxDur || 0 };
  mixers.push(entry);

  if (opts.once) {
    pendingEnd = opts.onEnd || null;
    mixer.addEventListener("finished", () => {
      // fade-out halus, bukan snap kaku
      if (entry.state !== "dead") {
        entry.state = "out";
        // onEnd akan dipanggil setelah fade selesai di loop animate
      }
    });
  } else {
    pendingEnd = null;
  }
}

function finishEntryNow(entry) {
  if (entry.state === "dead") return;
  entry.state = "dead";
  mixers = mixers.filter((m) => m !== entry);
  resetToRest();
  const cb = pendingEnd;
  pendingEnd = null;
  if (cb) cb();
}

function animPlaying() {
  return mixers.some((m) => m.state === "in" || m.state === "full");
}

function fadeOutAllAnims() {
  pendingEnd = null;
  for (const m of mixers) if (m.state !== "out") m.state = "out";
}

async function playVRMA(name, opts = {}) {
  currentAnim = name;
  pendingEnd = null;
  idleGap = 0;
  if (!name || !currentVrm) {
    fadeOutAllAnims();
    resetToRest();
    return;
  }

  try {
    if (name.toLowerCase().endsWith('.fbx')) {
      new FBXLoader().load(
        '/animations/' + encodeURIComponent(name),
        (fbxRoot) => {
          if (!currentVrm || !fbxRoot.animations.length) return;
          const names = {};
          for (const [m, h] of Object.entries(MIXAMO_MAP)) {
            const bone = currentVrm.humanoid?.getBoneNode(h);
            if (bone) names[m] = bone.name;
          }
          const srcClip = fbxRoot.animations[0];
          const clip = retargetClip(currentVrm.scene, fbxRoot, srcClip, {
            names,
            preserveHipPosition: false,
          });
          fixFbxClip(clip, srcClip);
          if (!clip || clip.duration < 0.02) {
            console.warn('animation empty, skipping:', name);
            return;
          }
          playClipOnVrm(clip, opts);
        },
        undefined,
        (e) => console.warn('FBX load failed:', name, e)
      );
      return;
    }

    const { VRMAnimationLoaderPlugin, createVRMAnimationClip } = await import('@pixiv/three-vrm-animation');
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
    loader.load(
      '/animations/' + encodeURIComponent(name),
      (gltf) => {
        const vrma = gltf.userData.vrmAnimations?.[0];
        if (!vrma || !currentVrm) return;
        const clip = createVRMAnimationClip(vrma, currentVrm);
        if (!clip || clip.duration < 0.02) {
          console.warn('animation empty, skipping:', name);
          return;
        }
        playClipOnVrm(clip, opts);
      },
      undefined,
      (e) => console.warn('VRMA load failed:', e)
    );
  } catch (e) {
    console.warn('animation plugin unavailable:', e);
  }
}

// Auto state machine: idle 10s -> play anim once -> idle 10s -> next ... (greeting & idle excluded)
function autoPlaylist() {
  return animationFiles.filter((f) => f !== GREETING_FILE && f !== IDLE_FILE);
}

function updateAutoState(delta) {
  if (!autoMode || !currentVrm || mode === 'speech') return;
  // jika ada animasi auto (bukan idle) yang sedang jalan, tunggu
  const hasNonIdleAnim = mixers.some(m => (m.state === "in" || m.state === "full") && currentAnim !== IDLE_FILE);
  if (hasNonIdleAnim) return;
  idleGap += delta;
  if (idleGap < AUTO_IDLE_SEC) return;
  idleGap = 0;

  const list = autoPlaylist();
  if (!list.length) return;
  autoIndex = (autoIndex + 1) % list.length;
  playVRMA(list[autoIndex], {
    once: true,
    onEnd: () => { mode = 'idle'; idleGap = 0; },
  });
}

const restPose = {};

function storeRestPose() {
  for (const n in bones) {
    const b = bones[n];
    if (b) restPose[n] = { pos: b.position.clone(), rot: b.rotation.clone() };
  }
}

function resetToRest() {
  for (const n in restPose) {
    const b = bones[n];
    if (b) {
      b.position.copy(restPose[n].pos);
      b.rotation.copy(restPose[n].rot);
    }
  }
}

// --- Animation Loop ---
function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.1); // clamp: no physics explosion after tab switch
  const time = clock.getElapsedTime();

  updateAutoState(delta);

  if (currentVrm) {
    // update semua mixer aktif + fade in/out
    let anyAnim = false;
    for (const m of mixers) {
      if (m.state === "in") {
        m.weight = Math.min(1, m.weight + delta / FADE_SEC);
        if (m.weight >= 1) m.state = "full";
      } else if (m.state === "out") {
        m.weight -= delta / FADE_SEC;
        if (m.weight <= 0) {
          m.state = "dead";
          // panggil onEnd setelah fade selesai (untuk once)
          if (pendingEnd) {
            const cb = pendingEnd;
            pendingEnd = null;
            resetToRest();
            if (cb) cb();
            // jangan reset lagi di finished handler
            pendingEnd = null;
          }
        }
      }
      m.elapsed += delta;
      if (m.maxDur && m.elapsed >= m.maxDur && m.state !== "out" && m.state !== "dead") {
        finishEntryNow(m);
        continue;
      }
      m.action.setEffectiveWeight(m.weight);
      m.mixer.update(delta);
      if (m.state !== "dead" && m.state !== "out") anyAnim = true;
    }
    mixers = mixers.filter((m) => m.state !== "dead");

    if (anyAnim) {
      // sedang crossfade / animasi jalan — procedural hanya melengkapi
    } else if (animationFiles.includes(IDLE_FILE) && currentVrm && mode !== 'speech') {
      // idle file-based: mainkan Idle.vrma secara loop (sekali saja, tidak spam tiap frame)
      if (currentAnim !== IDLE_FILE) {
        playVRMA(IDLE_FILE);
      }
    } else {
      proceduralMotion(delta, time);
    }

    // Natural Blinking (double-blink sometimes)
    blinkTimer += delta;
    if (blinkTimer > nextBlinkTime) {
      const blinkProgress = (blinkTimer - nextBlinkTime) / 0.15;
      if (blinkProgress <= 1.0) {
        setExpression('blink', Math.sin(blinkProgress * Math.PI));
      } else {
        setExpression('blink', 0);
        blinkTimer = 0;
        nextBlinkTime = Math.random() < 0.15 ? 0.25 : 2 + Math.random() * 4;
      }
    }

// Smooth lip-sync: adaptive normalization keeps mouth visible at any volume
const mouth = { aa: 0, ih: 0, oh: 0 };
let audioPeak = 0.15;

function updateLipSync(delta) {
  let tAa = 0, tIh = 0, tOh = 0;
  if (isSpeaking && analyser) {
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);
    const n = data.length;
    let low = 0, mid = 0, high = 0, all = 0;
    const nLow = Math.floor(n * 0.3), nMid = Math.floor(n * 0.35);
    for (let i = 0; i < n; i++) {
      const v = data[i];
      all += v;
      if (i < nLow) low += v;
      else if (i < nLow + nMid) mid += v;
      else high += v;
    }
    const level = all / n / 255;
    audioPeak = Math.max(audioPeak * 0.995, level, 0.12);
    const norm = Math.min(1.3, level / audioPeak);

    low = low / (nLow || 1) / 255 / Math.max(audioPeak, 0.001);
    mid = mid / (nMid || 1) / 255 / Math.max(audioPeak, 0.001);
    high = high / (n - nLow - nMid || 1) / 255 / Math.max(audioPeak, 0.001);

    const speaking = norm > 0.25 ? 1 : 0.35;
    tAa = Math.min(0.38, (0.12 + low * 0.45) * speaking * norm);
    tIh = Math.min(0.22, mid * 0.38 * speaking * norm);
    tOh = Math.min(0.28, high * 0.45 * speaking * norm);
  }

  const kAttack = Math.min(1, delta * 12);
  const kRelease = Math.min(1, delta * 5);
  mouth.aa += (tAa - mouth.aa) * (tAa > mouth.aa ? kAttack : kRelease);
  mouth.ih += (tIh - mouth.ih) * (tIh > mouth.ih ? kAttack : kRelease);
  mouth.oh += (tOh - mouth.oh) * (tOh > mouth.oh ? kAttack : kRelease);

  setExpression('aa', mouth.aa);
  setExpression('ih', mouth.ih);
  setExpression('oh', mouth.oh);
}

    updateLipSync(delta);

    currentVrm.update(delta);
  }

  controls.update();
  renderer.render(scene, camera);
}

// Idle + talking motion, all procedural (no assets needed)
let glanceTimer = 0;
let glanceHold = 0;
let glanceTarget = { y: 0, x: 0 };

function proceduralMotion(delta, time) {
  const restZ = { left: 1.15, right: 1.15 };

  // Glance hidup: lebih sering & lebih terlihat
  glanceTimer += delta;
  if (glanceHold > 0) {
    glanceHold -= delta;
  } else if (glanceTimer > 5 + Math.random() * 5) {
    glanceTimer = 0;
    glanceHold = 1.0 + Math.random() * 1.6;
    glanceTarget.y = (Math.random() - 0.5) * 0.9;
    glanceTarget.x = (Math.random() - 0.5) * 0.35;
  }

  // Hips: breathing + weight shift lebih hidup
  if (bones.hips) {
    if (bones.hips.userData.restY === undefined) bones.hips.userData.restY = bones.hips.position.y;
    if (bones.hips.userData.restX === undefined) bones.hips.userData.restX = bones.hips.position.x;
    bones.hips.position.y = bones.hips.userData.restY + Math.sin(time * 1.6) * 0.012;
    bones.hips.position.x = bones.hips.userData.restX + Math.sin(time * 0.5) * 0.008;
    bones.hips.rotation.y = Math.sin(time * 0.35) * 0.08;
    bones.hips.rotation.z = Math.sin(time * 0.5) * 0.035;
  }
  // Spine/chest: napas lebih terlihat
  if (bones.spine) {
    bones.spine.rotation.x = Math.sin(time * 1.6) * 0.035;
    bones.spine.rotation.z = Math.sin(time * 0.5 + 1.0) * 0.035;
  }
  if (bones.chest) {
    bones.chest.rotation.y = Math.sin(time * 0.35 + Math.PI) * 0.07;
    bones.chest.rotation.x = Math.sin(time * 1.4) * 0.015;
  }
  // Kaki: goyangan halus biar tidak kaku patung
  if (bones.leftUpperLeg) bones.leftUpperLeg.rotation.z = Math.sin(time * 0.6) * 0.02;
  if (bones.rightUpperLeg) bones.rightUpperLeg.rotation.z = Math.sin(time * 0.6 + Math.PI) * 0.02;
  if (bones.leftLowerLeg) bones.leftLowerLeg.rotation.x = Math.sin(time * 0.9) * 0.015;
  if (bones.rightLowerLeg) bones.rightLowerLeg.rotation.x = Math.sin(time * 0.9 + Math.PI) * 0.015;

  // Head: follow mouse cursor + occasional soft glance
  if (bones.head) {
    let targetY, targetX;
    if (glanceHold > 0) {
      targetY = glanceTarget.y;
      targetX = glanceTarget.x;
      const k = Math.min(1, delta * 2.5);
      bones.head.rotation.y += (targetY - bones.head.rotation.y) * k;
      bones.head.rotation.x += (targetX - bones.head.rotation.x) * k;
    } else {
      targetY = mouseNdc.x * 0.35 + Math.sin(time * 0.5) * 0.03;
      targetX = mouseNdc.y * 0.18 + Math.sin(time * 0.8) * 0.015;
      bones.head.rotation.y += (targetY - bones.head.rotation.y) * Math.min(1, delta * 1.2);
      bones.head.rotation.x += (targetX - bones.head.rotation.x) * Math.min(1, delta * 1.2);
    }
    bones.head.rotation.z = Math.cos(time * 0.8) * 0.015;
  }

  // Arms: sway lebih hidup
  for (const side of ['left', 'right']) {
    const arm = bones[side + 'UpperArm'];
    const fore = bones[side + 'LowerArm'];
    if (!arm) continue;
    const phase = side === 'left' ? 0 : Math.PI;
    arm.rotation.z = (arm.rotation.z < 0 ? -1 : 1) * restZ[side] + Math.sin(time * 0.8 + phase) * 0.07;
    arm.rotation.x = Math.sin(time * 0.6 + phase) * 0.08;
    if (fore) {
      fore.rotation.x = -0.15 + Math.sin(time * 1.1 + phase) * 0.05;
      fore.rotation.z *= 0.97;
    }
  }
}

function setExpression(name, val) {
  if (!currentVrm || !currentVrm.expressionManager) return;
  currentVrm.expressionManager.setValue(name, val);
}

// --- Audio & Lip-Sync Engine ---
function playAudioWithLipSync(base64Audio, mime = 'audio/wav') {
  if (!audioContext) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
  }

  const binary = atob(base64Audio);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);

  audioContext.decodeAudioData(bytes.buffer, (buffer) => {
    const source = audioContext.createBufferSource();
    source.buffer = buffer;

    analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;

    source.connect(analyser);
    analyser.connect(audioContext.destination);

    // Raiden mulai bicara: fade-out halus animasi berjalan, lalu idle
    fadeOutAllAnims();
    mode = 'speech';

    isSpeaking = true;
    source.start(0);

    source.onended = () => {
      isSpeaking = false;
      if (autoMode) {
        mode = 'idle';
        idleGap = 0; // 10 detik idle, lalu rotasi auto lanjut
      }
    };
  }, (err) => console.warn('audio decode failed:', err));
}

// --- UI & Backend Integration ---
const input = document.getElementById('chat-input');
const sendBtn = document.getElementById('send-btn');
const micBtn = document.getElementById('mic-btn');
const subtitles = document.getElementById('subtitles');

function showSubtitle(text, durationMs = 6000) {
  subtitles.textContent = text;
  subtitles.style.opacity = '1';
  clearTimeout(subtitles._timer);
  if (durationMs > 0) {
    subtitles._timer = setTimeout(() => {
      subtitles.style.opacity = '0';
    }, durationMs);
  }
}

async function sendTextMessage() {
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  showSubtitle('...', 0);

  try {
    const res = await fetch('/api/chat/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    const data = await res.json();
    if (data.reply) {
      showSubtitle(data.reply, 8000);
      if (data.audio) playAudioWithLipSync(data.audio, data.audio_mime || 'audio/wav');
    } else if (data.detail) {
      showSubtitle(`Error: ${data.detail}`, 5000);
    }
  } catch (err) {
    showSubtitle(`Failed: ${err.message}`, 5000);
  }
}

// Push to talk recording (converts to 16k WAV for backend)
let mediaRecorder = null;
let audioChunks = [];

async function toggleRecording() {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    micBtn.classList.remove('recording');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);

    mediaRecorder.ondataavailable = (e) => audioChunks.push(e.data);
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      showSubtitle('Processing speech...', 0);

      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      const wavBlob = await convertToWav16k(blob);

      try {
        const res = await fetch('/api/chat/voice', {
          method: 'POST',
          body: wavBlob
        });
        const data = await res.json();
        if (data.reply) {
          showSubtitle(data.reply, 8000);
          if (data.audio) playAudioWithLipSync(data.audio, data.audio_mime || 'audio/wav');
        } else if (data.error) {
          showSubtitle(`${data.error}`, 6000);
        }
      } catch (err) {
        showSubtitle(`Voice Error: ${err.message}`, 5000);
      }
    };

    mediaRecorder.start();
    micBtn.classList.add('recording');
    showSubtitle('Listening...', 0);
  } catch (err) {
    alert(`Microphone permission denied: ${err.message}`);
  }
}

async function convertToWav16k(blob) {
  const buf = await blob.arrayBuffer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const decoded = await ctx.decodeAudioData(buf);
  ctx.close();

  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  const samples = rendered.getChannelData(0);

  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); ws(8, 'WAVE');
  ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ws(36, 'data'); v.setUint32(40, samples.length * 2, true);

  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }
  return new Blob([header, pcm], { type: 'audio/wav' });
}

// User model upload
document.getElementById('file-vrm').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) {
    const blobUrl = URL.createObjectURL(file);
    loadVRM(blobUrl);
  }
});

// Health check badges
async function checkHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    document.getElementById('b-openai').textContent = `LLM: ${data.openai ? 'OK' : 'off'}`;
    document.getElementById('b-openai').className = `badge ${data.openai ? 'ok' : 'bad'}`;
    document.getElementById('b-sovits').textContent = `Voice: ${data.sovits ? 'OK' : 'off'}`;
    document.getElementById('b-sovits').className = `badge ${data.sovits ? 'ok' : 'bad'}`;
  } catch {}
}

// Model & animation lists: auto-detect in client/models/ and client/animations/
async function initModels() {
  const select = document.getElementById('model-select');
  const animSelect = document.getElementById('anim-select');
  try {
    const res = await fetch('/api/models');
    const data = await res.json();

    animationFiles = data.animations || [];
    animSelect.innerHTML = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'Motion: auto';
    animSelect.appendChild(noneOpt);
    animationFiles.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name.replace('.vrma', '');
      animSelect.appendChild(opt);
    });
    animSelect.value = '';
    currentAnim = null;
    autoMode = true;
    mode = 'idle';
    idleGap = 0;

    if (!data.models.length) {
      loadVRM(DEFAULT_VRM_FALLBACK);
      return;
    }
    select.innerHTML = '';
    data.models.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      select.appendChild(opt);
    });
    select.value = data.preferred;
    loadVRM('/models/' + encodeURIComponent(data.preferred));
  } catch {
    loadVRM(DEFAULT_VRM_FALLBACK);
  }
}

// --- Start ---
sendBtn.addEventListener('click', sendTextMessage);
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendTextMessage(); });
micBtn.addEventListener('click', toggleRecording);
document.getElementById('model-select').addEventListener('change', (e) => {
  loadVRM('/models/' + encodeURIComponent(e.target.value));
});
document.getElementById('anim-select').addEventListener('change', (e) => {
  const v = e.target.value;
  autoMode = !v;
  idleGap = 0;
  if (!v) {
    mode = 'idle';
    resetToRest();
  } else {
    mode = 'manual';
    playVRMA(v, { once: true, onEnd: () => { mode = 'idle'; idleGap = 0; } });
  }
});

initScene();
initModels();
animate();
checkHealth();
setInterval(checkHealth, 15000);
