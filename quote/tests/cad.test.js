#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const occtimportjs = require('../vendor/occt-import-js.js');
const cad = require('../cad.js');
const settings = require('../quote-settings.js');

assert.strictEqual(settings.SURFACING_MIN_AREA_IN2, 0.5);
assert.strictEqual(settings.SURFACING_MIN_AREA_PCT, 3);
assert.ok(!JSON.stringify(settings).includes('105'));

const FIXTURES = '/workspace/test-fixtures';

async function measure(file) {
  const occt = await occtimportjs({
    locateFile: (name) => path.join(__dirname, '../vendor', name)
  });
  const buf = fs.readFileSync(path.join(FIXTURES, file));
  const result = occt.ReadStepFile(new Uint8Array(buf), {
    linearUnit: 'inch',
    linearDeflectionType: 'absolute_value',
    linearDeflection: 0.0005,
    angularDeflection: 0.3
  });
  assert.ok(result && result.success !== false && result.meshes && result.meshes.length, file + ' did not parse');
  return cad.measureMeshes(result.meshes);
}

function report(name, m) {
  console.log(name, JSON.stringify({
    has_3d_surfacing: m.has_3d_surfacing,
    freeform_area_in2: Number(m.freeform_area_in2.toFixed(4)),
    freeform_area_pct: Number(m.freeform_area_pct.toFixed(2)),
    planar_area_in2: Number(m.planar_area_in2.toFixed(4)),
    wall_area_in2: Number(m.wall_area_in2.toFixed(4)),
    planar_faces: m.planar_faces,
    wall_faces: m.wall_faces,
    freeform_faces: m.freeform_faces,
    bboxIn: m.bboxIn.map((n) => Number(n.toFixed(3))),
    volumeIn3: Number(m.volumeIn3.toFixed(4)),
    surfaceAreaIn2: Number(m.surfaceAreaIn2.toFixed(4)),
    faceCount: m.faceCount
  }));
}

(async () => {
  const clock = await measure('clock_template.step');
  const filleted = await measure('filleted_block.step');
  const sculpted = await measure('sculpted_dome.step');
  report('clock', clock);
  report('filleted', filleted);
  report('sculpted', sculpted);

  assert.strictEqual(clock.has_3d_surfacing, false);
  assert.ok(clock.freeform_area_in2 < settings.SURFACING_MIN_AREA_IN2);
  assert.strictEqual(filleted.has_3d_surfacing, false);
  assert.ok(filleted.wall_faces > 0);
  assert.strictEqual(sculpted.has_3d_surfacing, true);
  assert.ok(sculpted.freeform_area_in2 > settings.SURFACING_MIN_AREA_IN2);
  assert.ok(sculpted.freeform_area_pct > settings.SURFACING_MIN_AREA_PCT);
  async function bodies(file) {
    const occt = await occtimportjs({ locateFile: (name) => path.join(__dirname, '../vendor', name) });
    const buf = fs.readFileSync(path.join(FIXTURES, file));
    const result = occt.ReadStepFile(new Uint8Array(buf), { linearUnit: 'inch', linearDeflectionType: 'absolute_value', linearDeflection: 0.0005, angularDeflection: 0.3 });
    return { result, bodies: cad.findSolidBodies(result.meshes) };
  }
  const plain = await bodies('milled_block.step');
  assert.strictEqual(plain.bodies.solidCount, 1);
  const withSurface = await bodies('solid_plus_surface.step');
  assert.strictEqual(withSurface.result.meshes.length, 2);
  assert.strictEqual(withSurface.bodies.solidCount, 1);
  assert.strictEqual(withSurface.bodies.ignoredSurfaceBodies, 1);
  const solidOnly = cad.measureMeshes(withSurface.bodies.solids);
  const plainM = cad.measureMeshes(plain.bodies.solids);
  assert.deepStrictEqual(solidOnly.bboxIn, plainM.bboxIn);
  assert.ok(Math.abs(solidOnly.volumeIn3 - plainM.volumeIn3) < 1e-6);
  const two = await bodies('two_solids.step');
  assert.strictEqual(two.bodies.solidCount, 2);
  const dome = await bodies('sculpted_dome.step');
  assert.strictEqual(dome.bodies.solidCount, 1);
  console.log('cad surfacing tests passed');
  console.log('cad solid body tests passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
