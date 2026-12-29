import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import * as THREE from '../client/vendor/three/build/three.module.js';
import { NaturalMotion } from '../client/natural-motion.js';

function rig({ optional = true, rootScale = 1 } = {}) {
  const scene = new THREE.Group(); scene.scale.setScalar(rootScale);
  const bones = {};
  function bone(name, parent, x, y, z = 0) {
    const node = new THREE.Object3D(); node.name = name; node.position.set(x,y,z);
    (bones[parent] || scene).add(node); bones[name] = node; return node;
  }
  bone('hips', null, 0, 1.02);
  bone('spine','hips',0,.13);bone('chest','spine',0,.15);bone('upperChest','chest',0,.12);
  bone('neck','upperChest',0,.11);bone('head','neck',0,.12);
  for(const side of ['left','right']) {
    const s=side==='left'?1:-1;
    bone(side+'UpperLeg','hips',s*.09,-.02);bone(side+'LowerLeg',side+'UpperLeg',0,-.43);
    bone(side+'Foot',side+'LowerLeg',0,-.43);
    if(optional) bone(side+'Toes',side+'Foot',0,-.03,.12);
    bone(side+'Shoulder','upperChest',s*.07,0);
    bone(side+'UpperArm',side+'Shoulder',s*.09,0).rotation.z=-s*1.36;
    bone(side+'LowerArm',side+'UpperArm',s*.28,0).rotation.y=-s*.18;
    bone(side+'Hand',side+'LowerArm',s*.24,0);
    if(optional) for(const finger of ['Index','Middle','Ring','Little']) {
      bone(side+finger+'Proximal',side+'Hand',s*.055,0);
      bone(side+finger+'Intermediate',side+finger+'Proximal',s*.025,0);
      bone(side+finger+'Distal',side+finger+'Intermediate',s*.02,0);
    }
  }
  scene.updateMatrixWorld(true);
  return { scene, bones, humanoid:{ getNormalizedBoneNode:name=>bones[name] || null } };
}

const tests=[];
function test(name,run){tests.push([name,run]);}

test('feet stay planted while the torso shifts and gestures',()=>{
  const model=rig(),motion=new NaturalMotion(model,{seed:23});
  const anchors=['leftFoot','rightFoot'].map(name=>model.bones[name].getWorldPosition(new THREE.Vector3()));
  let maxDrift=0,maxArm=0;
  for(let frame=0;frame<3600;frame++){
    const time=frame/60;motion.restoreBase();
    const state=time<4?'idle':time<10?'listening':time<13?'thinking':'speaking';
    motion.setState(state);
    if(frame===780||frame===1500||frame===2400) motion.phrase(['warm','gentle','curious'][[780,1500,2400].indexOf(frame)]);
    motion.step(1/60,{state,speaking:state==='speaking',style:'warm',energy:.45,gaze:{x:.3,y:-.15}});
    model.scene.updateMatrixWorld(true);
    ['leftFoot','rightFoot'].forEach((name,index)=>{maxDrift=Math.max(maxDrift,model.bones[name].getWorldPosition(new THREE.Vector3()).distanceTo(anchors[index]));});
    maxArm=Math.max(maxArm,Math.abs(model.bones.rightLowerArm.rotation.y+.18));
    for(const node of Object.values(model.bones)){
      assert(node.quaternion.toArray().every(Number.isFinite));
      assert(Math.abs(node.quaternion.length()-1)<1e-6);
    }
  }
  assert(maxDrift<.001,`feet drifted ${maxDrift} m`);
  assert(maxArm>.35,'forearms never produced a visible gesture');
  console.log(JSON.stringify({maxFootDriftMm:maxDrift*1000,maxForearmRadians:maxArm}));
});

test('layers restore the exact underlying animation pose without accumulating',()=>{
  const model=rig(),motion=new NaturalMotion(model);
  const q=new THREE.Quaternion().setFromEuler(new THREE.Euler(.3,.25,-.7));
  for(let i=0;i<1200;i++){
    motion.restoreBase();model.bones.leftUpperArm.quaternion.copy(q);
    motion.step(1/60,{speaking:true,style:'playful',energy:.6});
    motion.restoreBase();
    assert(model.bones.leftUpperArm.quaternion.angleTo(q)<1e-7);
  }
});

test('fully weighted manual clips retain their authored transforms',()=>{
  const model=rig(),motion=new NaturalMotion(model);
  const arm=new THREE.Quaternion().setFromEuler(new THREE.Euler(.2,.7,-.3));
  for(let i=0;i<120;i++){
    motion.restoreBase();model.bones.leftUpperArm.quaternion.copy(arm);
    motion.step(1/60,{externalWeight:1,speaking:true,style:'playful',energy:1});
    assert(model.bones.leftUpperArm.quaternion.angleTo(arm)<1e-7);
  }
});

test('reduced motion keeps breathing subtle and suppresses hand gestures',()=>{
  const full=rig(),quiet=rig();const a=new NaturalMotion(full,{seed:10}),b=new NaturalMotion(quiet,{seed:10});
  a.phrase('warm');b.phrase('warm');let peak=0,quietPeak=0;
  for(let i=0;i<300;i++){
    a.restoreBase();b.restoreBase();
    a.step(1/60,{speaking:true,energy:.8});b.step(1/60,{speaking:true,energy:.8,reducedMotion:true});
    peak=Math.max(peak,Math.abs(full.bones.rightLowerArm.rotation.y-.18));
    quietPeak=Math.max(quietPeak,Math.abs(quiet.bones.rightLowerArm.rotation.y-.18));
    assert.equal(b.metrics.gesture,'none');
  }
  assert(quietPeak<peak*.25);
});

test('optional fingers, toes and eyes are safe to omit',()=>{
  const model=rig({optional:false}),motion=new NaturalMotion(model);
  for(let i=0;i<600;i++){motion.restoreBase();motion.step(1/30,{speaking:true,energy:.5});}
  assert(Number.isFinite(motion.metrics.footErrorMm));
  const empty=new NaturalMotion({scene:new THREE.Group(),humanoid:{getNormalizedBoneNode:()=>null}});
  assert.doesNotThrow(()=>empty.step(1/60));
});

test('scaled and rotated avatars maintain contact',()=>{
  for(const scale of [.65,1.4]){
    const model=rig({rootScale:scale});model.scene.rotation.y=Math.PI;
    const motion=new NaturalMotion(model),anchor=model.bones.leftFoot.getWorldPosition(new THREE.Vector3());
    for(let i=0;i<300;i++) {motion.restoreBase();motion.step(1/60,{state:'listening'});}
    model.scene.updateMatrixWorld(true);
    assert(model.bones.leftFoot.getWorldPosition(new THREE.Vector3()).distanceTo(anchor)<.001);
  }
});

test('conversation transitions do not snap the arms',()=>{
  const model=rig(),motion=new NaturalMotion(model);let previous=model.bones.rightLowerArm.quaternion.clone(),maxJump=0;
  for(let i=0;i<900;i++){
    motion.restoreBase();const state=i<60?'idle':i<180?'listening':i<240?'thinking':i<450?'speaking':'idle';
    motion.setState(state);if(i===240)motion.phrase('curious');
    motion.step(1/60,{state,speaking:state==='speaking',energy:state==='speaking'?.8:0});
    maxJump=Math.max(maxJump,model.bones.rightLowerArm.quaternion.angleTo(previous));previous.copy(model.bones.rightLowerArm.quaternion);
  }
  assert(maxJump<.08,`largest frame rotation ${maxJump}`);
});

test('preview starts and cancels without altering conversation state',()=>{
  const model=rig(),motion=new NaturalMotion(model);motion.preview();
  for(let i=0;i<360;i++){motion.restoreBase();motion.step(1/60);}
  assert(motion.metrics.state.startsWith('preview:'));
  motion.cancelPreview();motion.restoreBase();motion.step(1/60);
  assert.equal(motion.metrics.state,'idle');
  motion.preview();motion.setState('listening');motion.restoreBase();motion.step(1/60);
  assert.equal(motion.metrics.state,'listening');
});

test('interruption lets the gesture settle within a second',()=>{
  const model=rig(),motion=new NaturalMotion(model);motion.setState('speaking');motion.phrase('warm');
  for(let i=0;i<60;i++){motion.restoreBase();motion.step(1/60,{speaking:true,energy:.6});}
  motion.setState('listening');let previous=model.bones.rightLowerArm.quaternion.clone(),maxJump=0;
  for(let i=0;i<70;i++){
    motion.restoreBase();motion.step(1/60,{state:'listening'});
    maxJump=Math.max(maxJump,model.bones.rightLowerArm.quaternion.angleTo(previous));previous.copy(model.bones.rightLowerArm.quaternion);
  }
  assert.equal(motion.metrics.gesture,'none');assert(maxJump<.08);
});

test('low frame rate keeps the same posture and timing',()=>{
  const models=[rig(),rig()],motions=models.map(model=>new NaturalMotion(model,{seed:8}));
  for(let index=0;index<2;index++){
    const fps=index===0?30:60,motion=motions[index];motion.setState('listening');
    for(let i=0;i<fps*3;i++){motion.restoreBase();motion.step(1/fps,{state:'listening',gaze:{x:.4,y:.2}});}
  }
  for(const name of ['hips','spine','head','leftUpperArm','rightLowerArm']){
    assert(models[0].bones[name].quaternion.angleTo(models[1].bones[name].quaternion)<.015,name+' differs at 30 fps');
  }
});

test('idle and thinking stay visibly alive rather than frozen like a statue',()=>{
  const model=rig(),motion=new NaturalMotion(model,{seed:11});
  const baseHead=model.bones.head.quaternion.clone();
  const baseArm=model.bones.rightLowerArm.quaternion.clone();
  const baseHip=model.bones.hips.position.clone();
  let idleHeadMove=0,idleArmMove=0,idleHipMove=0,thinkArmMove=0;
  for(let i=0;i<600;i++){
    motion.restoreBase();motion.step(1/60,{state:'idle'});
    idleHeadMove=Math.max(idleHeadMove,model.bones.head.quaternion.angleTo(baseHead));
    idleArmMove=Math.max(idleArmMove,model.bones.rightLowerArm.quaternion.angleTo(baseArm));
    idleHipMove=Math.max(idleHipMove,model.bones.hips.position.distanceTo(baseHip));
  }
  motion.setState('thinking');
  for(let i=0;i<120;i++){
    motion.restoreBase();motion.step(1/60,{state:'thinking'});
    thinkArmMove=Math.max(thinkArmMove,model.bones.rightLowerArm.quaternion.angleTo(baseArm));
  }
  assert(idleHeadMove>.05,`idle head barely moved (${idleHeadMove})`);
  assert(idleArmMove>.18,`idle arm barely moved (${idleArmMove})`);
  assert(idleHipMove>.012,`idle hip sway too subtle (${idleHipMove})`);
  assert(thinkArmMove>.45,`thinking pose not visibly expressive (${thinkArmMove})`);
});

let failed=0;const start=performance.now();
for(const [name,run] of tests){try{run();console.log('PASS '+name);}catch(error){failed++;console.error('FAIL '+name+'\n'+error.stack);}}
console.log(JSON.stringify({tests:tests.length,failed,elapsedMs:Math.round(performance.now()-start)}));
if(failed)process.exitCode=1;
