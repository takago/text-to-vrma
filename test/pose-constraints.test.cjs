const test = require('node:test');
const assert = require('node:assert/strict');

test('normalized pose conversion and strict validation', async () => {
  const { POSE_BONES, validatePose, fromNormalizedPose } = await import('../src/poseConstraints.js');
  const p = fromNormalizedPose({ hips: { position: [0,-.4,0] }, head:{rotation:[0,1,0,0]} }, 1.2);
  assert.equal(POSE_BONES.length,20);
  assert.ok(Math.abs(p.hipsOffset[1]+.3)<1e-12);
  assert.deepEqual(p.rotations.head,[0,1,0,0]);
  assert.deepEqual(p.rotations.leftFoot,[0,0,0,1]);
  assert.equal(validatePose(p),p);
  for (const bad of [null,{}, {...p,hipsOffset:[0,NaN,0]}, {...p,rotations:{...p.rotations,head:[0,0,0,0]}}, {...p,extra:true}])
    assert.throws(()=>validatePose(bad));
});
