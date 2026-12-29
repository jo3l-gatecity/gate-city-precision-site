#!/usr/bin/env node
'use strict';

// Programming face-count filter checks: cosmetic edge breaks, modeled threads,
// and slivers are left out of faceCount. No prices or rates here.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const occtimportjs = require('../vendor/occt-import-js.js');
const cad = require('../cad.js');
const settings = require('../quote-settings.js');

assert.strictEqual(settings.FACE_FILTER_EDGE_BREAK_MAX_IN, 0.06);

const FIXTURES = path.join(__dirname, '../../test-fixtures');

async function measure(file) {
  const occt = await occtimportjs({ locateFile: (name) => path.join(__dirname, '../vendor', name) });
  const result = occt.ReadStepFile(new Uint8Array(fs.readFileSync(path.join(FIXTURES, file))), {
    linearUnit: 'inch', linearDeflectionType: 'absolute_value', linearDeflection: 0.0005, angularDeflection: 0.3
  });
  assert.ok(result && result.meshes && result.meshes.length, file + ' did not parse');
  return cad.measureMeshes(cad.findSolidBodies(result.meshes).solids);
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('PASS  ' + name);
}

(async () => {
  const plain = await measure('milled_block.step');
  const chamfered = await measure('chamfered_block.step');
  const chamfer006 = await measure('chamfer_006_block.step');
  const largeChamfer = await measure('large_chamfer_block.step');
  const filleted = await measure('edge_fillet_block.step');
  const clock = await measure('clock_template.step');
  const threadedHole = await measure('threaded_hole_block.step');
  const threadedBoss = await measure('threaded_boss_plate.step');
  const dome = await measure('sculpted_dome.step');
  const holes = await measure('turned_bushing.step');
  const cylFloor = await measure('horizontal_cyl_floor.step');
  const radiusBlock = await measure('fillet_radius_block.step');
  const plainBlock = await measure('milled_block.step');

  for (const [name, m] of Object.entries({ plain, chamfered, chamfer006, largeChamfer, filleted, clock, threadedHole, threadedBoss, dome })) {
    console.log(name, JSON.stringify({ rawFaceCount: m.rawFaceCount, faceCount: m.faceCount, cosmeticFaces: m.cosmeticFaces, has_3d_surfacing: m.has_3d_surfacing }));
  }

  check('a plain block keeps all 6 faces', () => {
    assert.strictEqual(plain.rawFaceCount, 6);
    assert.strictEqual(plain.faceCount, 6);
  });
  check('a block with all 12 edges chamfered 0.03 counts like the plain block', () => {
    assert.strictEqual(chamfered.rawFaceCount, 26);
    assert.strictEqual(chamfered.cosmeticFaces.chamfer, 20);
    assert.strictEqual(chamfered.faceCount, 6);
  });
  check('0.06 in chamfers on the top edges are left out', () => {
    assert.strictEqual(chamfer006.rawFaceCount, 10);
    assert.strictEqual(chamfer006.faceCount, 6);
  });
  check('large 0.25 in corner chamfers stay counted', () => {
    assert.strictEqual(largeChamfer.rawFaceCount, 10);
    assert.strictEqual(largeChamfer.faceCount, 10);
  });
  check('a block with all 12 edges filleted R0.03 counts like the plain block', () => {
    assert.strictEqual(filleted.rawFaceCount, 26);
    assert.strictEqual(filleted.cosmeticFaces.fillet, 20);
    assert.strictEqual(filleted.faceCount, 6);
  });
  check('clock part drops its chamfers and conical edge breaks', () => {
    assert.strictEqual(clock.rawFaceCount, 50);
    assert.strictEqual(clock.faceCount, 24);
    assert.strictEqual(clock.has_3d_surfacing, false);
  });
  check('a modeled internal thread counts about one face', () => {
    assert.strictEqual(threadedHole.rawFaceCount, 60);
    // 6 block faces plus the threaded hole.
    assert.strictEqual(threadedHole.faceCount, 7);
  });
  check('a modeled external thread does not trigger 3D surfacing', () => {
    assert.strictEqual(threadedBoss.rawFaceCount, 13);
    assert.ok(threadedBoss.faceCount <= 8, String(threadedBoss.faceCount));
    assert.strictEqual(threadedBoss.has_3d_surfacing, false);
  });
  check('a sculpted dome keeps its faces and 3D surfacing', () => {
    assert.strictEqual(dome.faceCount, dome.rawFaceCount);
    assert.strictEqual(dome.has_3d_surfacing, true);
  });
  check('turned bushing face count is unchanged', () => {
    assert.strictEqual(holes.faceCount, holes.rawFaceCount);
  });
  check('filtered count is never below 1 and never above the raw count', () => {
    for (const m of [plain, chamfered, filleted, clock, threadedHole, threadedBoss]) {
      assert.ok(m.faceCount >= 1 && m.faceCount <= m.rawFaceCount);
    }
  });
  check('a large horizontal cylindrical floor counts as 3D surfacing', () => {
    assert.strictEqual(cylFloor.has_3d_surfacing, true);
    assert.ok(cylFloor.freeform_area_in2 > 0.5, String(cylFloor.freeform_area_in2));
    assert.ok(cylFloor.freeform_area_pct > 3, String(cylFloor.freeform_area_pct));
  });
  check('R0.07 and R0.10 fillets stay in the face count', () => {
    assert.strictEqual(radiusBlock.rawFaceCount, 18);
    assert.strictEqual(radiusBlock.cosmeticFaces.fillet, 4);
    assert.strictEqual(radiusBlock.faceCount, 14);
    assert.strictEqual(radiusBlock.has_3d_surfacing, false);
  });
  check('a plain block is not 3D surfacing', () => {
    assert.strictEqual(plainBlock.has_3d_surfacing, false);
  });
  check('customer page does not show face counts', () => {
    const wizard = fs.readFileSync(path.join(__dirname, '../wizard.js'), 'utf8');
    assert.ok(!/face count/i.test(wizard.replace(/rawFaceCount|faceCount/g, '')));
  });
  console.log(passed + ' face filter tests passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
