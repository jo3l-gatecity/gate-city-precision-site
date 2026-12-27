#!/usr/bin/env node
'use strict';

const assert = require('assert');
const config = require('../pricing-config.js');
const pricing = require('../pricing.js');
const cad = require('../cad.js');

function almostEqual(actual, expected, eps) {
  assert.ok(Math.abs(actual - expected) <= (eps || 1e-9), actual + ' != ' + expected);
}

assert.strictEqual(config.ENABLE_SUBMIT, false, 'draft must not submit');
assert.strictEqual(config.MACHINE_RATE_USD_PER_HOUR, 105);
assert.strictEqual(config.SETUP_RATE_USD_PER_HOUR, 105);
assert.strictEqual(config.PROGRAMMING_RATE_USD_PER_HOUR, 105);
assert.strictEqual(config.TOOLING_ALLOWANCE_USD_PER_HOUR, 3);
assert.strictEqual(config.MATERIAL_MARKUP, 0.15);
assert.strictEqual(config.OUTSIDE_SERVICES_MARKUP, 0.10);

const clock = {
  bboxIn: [3.3, 3.3, 1.0],
  volumeIn3: 7.3115,
  surfaceAreaIn2: 39.7136,
  faceCount: 50
};

const clockQuote = pricing.estimate({
  measurements: clock,
  process: 'mill',
  materialId: 'al-6061',
  tolerance: 'standard',
  finishId: 'as-machined',
  quantity: 1,
  leadTime: 'standard',
  itarCui: 'no'
}, config);

assert.strictEqual(clockQuote.manual, false);
assert.ok(clockQuote.current.cycleTimeMin > 11 && clockQuote.current.cycleTimeMin < 13, 'clock cycle time should land near 12 minutes');
assert.strictEqual(clockQuote.current.operationCount, 2);
const stock = pricing.stockFromBbox(clock.bboxIn, config.STOCK_ALLOWANCE_IN);
almostEqual(stock.x, 3.55);
almostEqual(stock.y, 3.55);
almostEqual(stock.z, 1.25);
const stockVolume = 3.55 * 3.55 * 1.25;
almostEqual(clockQuote.current.stockVolumeIn3, stockVolume);
almostEqual(clockQuote.current.removedVolumeIn3, stockVolume - 7.3115);
assert.strictEqual(clockQuote.breaks.length, 5);
assert.ok(clockQuote.current.perPartLow <= clockQuote.current.perPart);
assert.ok(clockQuote.current.perPartHigh > clockQuote.current.perPart);
assert.ok(clockQuote.current.orderTotal + 1e-9 >= clockQuote.current.costFloor);
assert.ok(clockQuote.current.perPartLow + 1e-9 >= clockQuote.current.costFloor / clockQuote.current.quantity);

const qty10 = pricing.priceForQuantity(clock, {
  materialId: 'al-6061', finishId: 'as-machined', process: 'mill', tolerance: 'standard', leadTime: 'standard'
}, 10, config);
assert.ok(Math.abs(qty10.programmingCost - clockQuote.current.programmingCost) < 1e-9, 'programming is charged once per order');

const discounted = JSON.parse(JSON.stringify(config));
discounted.DISCOUNT = 0.90;
const floored = pricing.priceForQuantity(clock, {
  materialId: 'al-6061', finishId: 'as-machined', process: 'mill', tolerance: 'standard', leadTime: 'standard'
}, 1, discounted);
assert.ok(floored.orderTotal + 1e-9 >= floored.costFloor);
assert.ok(floored.floorApplied);

const titanium = pricing.estimate({
  measurements: clock,
  process: 'mill',
  materialId: 'titanium',
  tolerance: 'standard',
  finishId: 'as-machined',
  quantity: 1,
  leadTime: 'standard'
}, config);
assert.strictEqual(titanium.manual, true);
assert.ok(titanium.reasons.some((r) => /Titanium/.test(r)));

const tight = pricing.estimate({
  measurements: clock,
  process: 'mill',
  materialId: 'al-6061',
  tolerance: 'tight',
  finishId: 'as-machined',
  quantity: 1,
  leadTime: 'standard'
}, config);
assert.strictEqual(tight.manual, true);

assert.ok(!config.MATERIALS.some((m) => m.removalRateIn3PerHour), 'removal rates must be derived from the machine profile');
const cut6061 = pricing.deriveCut(config.MATERIALS[0], config.MACHINE_PROFILE);
assert.ok(cut6061.feedIpm <= config.MACHINE_PROFILE.maxCuttingFeedIpm + 1e-9);
assert.ok(cut6061.rpm <= config.MACHINE_PROFILE.maxSpindleRpm + 1e-9);
const slowerMachine = JSON.parse(JSON.stringify(config));
slowerMachine.MACHINE_PROFILE.maxCuttingFeedIpm = 20;
const slowerCut = pricing.deriveCut(slowerMachine.MATERIALS[0], slowerMachine.MACHINE_PROFILE);
assert.ok(slowerCut.feedIpm < cut6061.feedIpm);
assert.ok(slowerCut.removalRateIn3PerHour < cut6061.removalRateIn3PerHour);

const large = pricing.estimate({
  measurements: { bboxIn: [22, 10, 0.75], volumeIn3: 165, surfaceAreaIn2: 488, faceCount: 6 },
  process: 'mill',
  materialId: 'al-6061',
  tolerance: 'standard',
  finishId: 'as-machined',
  quantity: 1,
  leadTime: 'standard'
}, config);
assert.strictEqual(large.manual, true);
assert.ok(large.reasons.some((r) => /work envelope/.test(r)));

const roundOversize = pricing.estimate({
  measurements: { bboxIn: [22, 22, 4], volumeIn3: 800, surfaceAreaIn2: 900, faceCount: 4 },
  process: 'mill',
  materialId: 'al-6061',
  tolerance: 'standard',
  finishId: 'as-machined',
  quantity: 1,
  leadTime: 'standard'
}, config);
assert.strictEqual(roundOversize.manual, true);
assert.ok(roundOversize.reasons.some((r) => /work envelope/.test(r)));

const inspection = pricing.estimate({
  measurements: clock,
  process: 'mill',
  materialId: 'al-6061',
  tolerance: 'standard',
  finishId: 'as-machined',
  quantity: 5,
  leadTime: 'rush',
  inspectionReport: true
}, config);
assert.strictEqual(inspection.manual, false);
assert.ok(inspection.current.addonCostOrder > 0);
assert.strictEqual(inspection.leadTimeDays, config.LEAD_TIME_DAYS.rush + config.ADDONS[0].extraLeadDays);
assert.ok(inspection.current.orderTotal > clockQuote.current.orderTotal);

[1, 10, 50].forEach(function (qty) {
  const base = pricing.estimate({
    measurements: clock, process: 'mill', materialId: 'al-6061', tolerance: 'standard',
    finishId: 'as-machined', quantity: qty, leadTime: 'standard'
  }, config);
  const withInspection = pricing.estimate({
    measurements: clock, process: 'mill', materialId: 'al-6061', tolerance: 'standard',
    finishId: 'as-machined', quantity: qty, leadTime: 'standard', inspectionReport: true
  }, config);
  const withFai = pricing.estimate({
    measurements: clock, process: 'mill', materialId: 'al-6061', tolerance: 'standard',
    finishId: 'as-machined', quantity: qty, leadTime: 'standard', firstArticle: true
  }, config);
  assert.strictEqual(base.manual, false);
  assert.strictEqual(withInspection.manual, false);
  assert.strictEqual(withFai.manual, false);
  assert.ok(withInspection.current.orderTotal > base.current.orderTotal);
  assert.ok(withFai.current.orderTotal > base.current.orderTotal);
  assert.strictEqual(withInspection.leadTimeDays, config.LEAD_TIME_DAYS.standard + config.ADDONS[0].extraLeadDays);
  assert.strictEqual(withFai.leadTimeDays, config.LEAD_TIME_DAYS.standard + config.ADDONS[1].extraLeadDays);
});

assert.ok(!config.TURN_ENVELOPE_IN);
assert.ok(!config.SETUP_HOURS.turn);
assert.ok(!config.OPERATION_COUNT.turn);

const block = {
  bboxIn: [2, 1.5, 0.5],
  volumeIn3: 1.5,
  surfaceAreaIn2: 9.5,
  faceCount: 6
};
const blockQuote = pricing.priceForQuantity(block, {
  materialId: 'ss-304',
  finishId: 'bead-blast',
  process: 'mill',
  tolerance: 'standard',
  leadTime: 'rush'
}, 10, config);
assert.ok(blockQuote.orderTotal > 0);

const round = cad.roundPartCheck({
  bboxIn: [1.25, 1.25, 1.5],
  vertices: (function () {
    const verts = [];
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      verts.push(Math.cos(a) * 0.625, Math.sin(a) * 0.625, 0);
      verts.push(Math.cos(a) * 0.625, Math.sin(a) * 0.625, 1.5);
    }
    return verts;
  })()
});
assert.strictEqual(round.isRound, true);
assert.strictEqual(round.suggestedProcess, 'mill');
assert.strictEqual(round.reason, 'This part looks round, so Joel will review the best way to make it and get back to you within one business day.');

const roundQuote = pricing.estimate({
  measurements: clock,
  process: 'milling',
  looksRound: true,
  materialId: 'al-6061',
  tolerance: 'standard',
  finishId: 'as-machined',
  quantity: 1,
  leadTime: 'standard'
}, config);
assert.strictEqual(roundQuote.manual, true);
assert.ok(roundQuote.reasons.indexOf('looks_round') !== -1);

const millTurn = pricing.estimate({
  measurements: clock,
  process: 'milling_turning',
  looksRound: false,
  materialId: 'al-6061',
  tolerance: 'standard',
  finishId: 'as-machined',
  quantity: 1,
  leadTime: 'standard'
}, config);
assert.strictEqual(millTurn.manual, true);
assert.ok(millTurn.reasons.some(function (r) { return /Milling \+ turning/.test(r); }));

const square = cad.roundPartCheck({
  bboxIn: [3.3, 3.3, 1],
  vertices: [
    -1.65, -1.65, 0, 1.65, -1.65, 0, 1.65, 1.65, 0, -1.65, 1.65, 0,
    -1.65, -1.65, 1, 1.65, -1.65, 1, 1.65, 1.65, 1, -1.65, 1.65, 1
  ]
});
assert.strictEqual(square.suggestedProcess, 'mill');

console.log('pricing tests passed');
console.log(JSON.stringify({
  clockQty1: clockQuote.current,
  blockQty10Rush304: blockQuote
}, null, 2));
