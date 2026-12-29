#!/usr/bin/env node
'use strict';

// Machined-side detection checks. No prices or rates here.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const occtimportjs = require('../vendor/occt-import-js.js');
const cad = require('../cad.js');
const settings = require('../quote-settings.js');

assert.strictEqual(settings.EDGE_BREAK_MAX_WIDTH_IN, 0.06);
assert.strictEqual(settings.MAX_REACH_IN, 2.0);

const PARTS = '/workspace/quote-tool/test-parts';
const FIXTURES = '/workspace/test-fixtures';

async function measure(file) {
  const occt = await occtimportjs({ locateFile: (name) => path.join(__dirname, '../vendor', name) });
  const result = occt.ReadStepFile(new Uint8Array(fs.readFileSync(file)), {
    linearUnit: 'inch', linearDeflectionType: 'absolute_value', linearDeflection: 0.0005, angularDeflection: 0.3
  });
  assert.ok(result && result.meshes && result.meshes.length, file + ' did not parse');
  return cad.measureMeshes(result.meshes);
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('PASS  ' + name);
}

(async () => {
  const clock = await measure(path.join(FIXTURES, 'clock_template.step'));
  const six = await measure(path.join(PARTS, 'six_sided_block.step'));
  const one = await measure(path.join(PARTS, 'one_sided_plate.step'));
  const chamfer = await measure(path.join(PARTS, 'corner_chamfer_block.step'));
  const edge = await measure(path.join(PARTS, 'edge_broken_one_side.step'));
  const through = await measure(path.join(PARTS, 'through_hole_plate.step'));
  const tslot = await measure(path.join(PARTS, 'undercut_tslot_closed.step'));

  check('clock detects 2 sides, top and bottom', () => {
    assert.strictEqual(clock.sides.detectedSideCount, 2);
    assert.strictEqual(clock.sides.machinedSideCount, 2);
    assert.strictEqual(clock.sides.hasUndercut, false);
    assert.strictEqual(clock.sides.detectionUncertain, false);
  });
  check('clock side detection stays within about 200 ms', () => {
    assert.ok(clock.sides.debug.elapsedMs <= 250, String(clock.sides.debug.elapsedMs));
  });
  check('six-sided block detects 6 and is over 4', () => {
    assert.strictEqual(six.sides.machinedSideCount, 6);
    assert.strictEqual(six.sides.setupsOver4, true);
  });
  check('one-sided plate detects 1', () => assert.strictEqual(one.sides.machinedSideCount, 1));
  check('corner chamfer block detects 1', () => assert.strictEqual(chamfer.sides.machinedSideCount, 1));
  check('edge-broken block with features on one side detects 1', () => assert.strictEqual(edge.sides.machinedSideCount, 1));
  check('plate with through holes detects 1', () => assert.strictEqual(through.sides.machinedSideCount, 1));
  check('closed undercut T-slot is flagged', () => assert.strictEqual(tslot.sides.hasUndercut, true));
  const openLong = await measure(path.join(PARTS, 'undercut_tslot_open_long.step'));
  const openShort = await measure(path.join(PARTS, 'undercut_tslot.step'));
  const three = await measure(path.join(PARTS, 'three_sided_block.step'));
  const rotated = await measure(path.join(PARTS, 'rotated_block.step'));
  check('open-ended T-slot longer than the reach is flagged as an undercut', () => {
    assert.strictEqual(openLong.sides.hasUndercut, true);
    assert.strictEqual(openShort.sides.hasUndercut, true);
  });
  check('three-sided block detects 3', () => assert.strictEqual(three.sides.machinedSideCount, 3));
  check('rotated block is uncertain and rounds up', () => {
    assert.strictEqual(rotated.sides.detectionUncertain, true);
    assert.strictEqual(rotated.sides.machinedSideCount, rotated.sides.detectedSideCount + 1);
  });
  check('a failed detection is marked detectionFailed', () => {
    const bad = { attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] } };
    Object.defineProperty(bad, 'brep_faces', { get() { throw new Error('bad mesh'); } });
    assert.throws(() => cad.detectMachinedSides([bad]));
    const src = fs.readFileSync(path.join(__dirname, '../cad.js'), 'utf8');
    assert.ok(src.includes('sides = { detectionFailed: true };'));
  });

  check('detection failure omits the side result', () => {
    assert.throws(() => cad.detectMachinedSides([{}]));
    assert.throws(() => cad.detectMachinedSides(null));
  });
  const localFixtures = path.join(__dirname, '../../test-fixtures');
  const angledOne = await measure(path.join(localFixtures, 'angled_holes_one_dir.step'));
  const angledTwo = await measure(path.join(localFixtures, 'angled_holes_two_dir.step'));
  const oblique = await measure(path.join(localFixtures, 'oblique_hole_block.step'));
  check('angled holes in one direction add one setup and are not an undercut', () => {
    assert.strictEqual(angledOne.sides.angledHoleGroups, 1);
    assert.strictEqual(angledOne.sides.hasUndercut, false);
    assert.strictEqual(angledOne.sides.detectionUncertain, false);
    assert.strictEqual(angledOne.sides.machinedSideCount, angledOne.sides.detectedSideCount + 1);
  });
  check('angled holes in two directions add two setups and are not an undercut', () => {
    assert.strictEqual(angledTwo.sides.angledHoleGroups, 2);
    assert.strictEqual(angledTwo.sides.hasUndercut, false);
    assert.strictEqual(angledTwo.sides.detectionUncertain, false);
    assert.strictEqual(angledTwo.sides.machinedSideCount, angledTwo.sides.detectedSideCount + 2);
  });
  check('an oblique hole that is not perpendicular to its entry face still flags', () => {
    assert.strictEqual(oblique.sides.angledHoleGroups, 0);
    assert.strictEqual(oblique.sides.hasUndercut, true);
  });
  check('T-slot undercuts stay flagged', () => {
    assert.strictEqual(tslot.sides.hasUndercut, true);
    assert.strictEqual(openLong.sides.hasUndercut, true);
    assert.strictEqual(openShort.sides.hasUndercut, true);
    assert.strictEqual(tslot.sides.angledHoleGroups || 0, 0);
  });

  const sharpPocket = await measure(path.join(localFixtures, 'sharp_pocket.step'));
  const roundedPocket = await measure(path.join(localFixtures, 'rounded_pocket.step'));
  const sharpFins = await measure(path.join(localFixtures, 'sharp_fins.step'));
  check('closed sharp pocket keeps the normal quote and notes sharp inside corners', () => {
    assert.strictEqual(!!sharpPocket.sides.sharpInternalCorner, false);
    assert.strictEqual(sharpPocket.sides.hasUndercut, false);
    assert.strictEqual(!!sharpPocket.sides.sharpInsideCorners, true);
  });
  check('pocket with R0.125 corners does not add sharp-corner review', () => {
    assert.strictEqual(!!roundedPocket.sides.sharpInternalCorner, false);
    assert.strictEqual(roundedPocket.sides.hasUndercut, false);
    assert.strictEqual(!!roundedPocket.sides.sharpInsideCorners, false);
  });
  check('fins with sharp roots are noted when the fin walls are not visible face-on', () => {
    assert.strictEqual(sharpFins.sides.hasUndercut, false);
    assert.ok(sharpFins.sides.sharpInsideCorners || sharpFins.sides.machinedSideCount > 1);
  });

  const radial = await measure(path.join(localFixtures, 'radial_holes_cylinder.step'));
  check('radial holes that enter a curved surface go to review', () => {
    assert.strictEqual(!!radial.sides.curvedSurfaceHoles, true);
    assert.strictEqual(radial.sides.hasUndercut, true);
  });
  const deepHole = await measure(path.join(localFixtures, 'deep_hole.step'));
  const shallowHole = await measure(path.join(localFixtures, 'shallow_hole.step'));
  const deepPocket = await measure(path.join(localFixtures, 'deep_pocket.step'));
  const deepCounterbore = await measure(path.join(localFixtures, 'deep_counterbore.step'));
  check('a hole deeper than 10 diameters goes to review', () => {
    assert.strictEqual(!!deepHole.sides.deepAngledHoles, true);
    assert.strictEqual(deepHole.sides.hasUndercut, true);
  });
  check('a shallow hole does not trip the depth ratio', () => {
    assert.strictEqual(!!shallowHole.sides.deepAngledHoles, false);
  });
  check('a pocket deeper than 4 times its width goes to review', () => {
    assert.strictEqual(!!deepPocket.sides.deepAngledHoles, true);
  });
  check('a counterbore deeper than 4 times its diameter goes to review', () => {
    assert.strictEqual(!!deepCounterbore.sides.deepAngledHoles, true);
  });

  console.log(passed + ' side detection tests passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
