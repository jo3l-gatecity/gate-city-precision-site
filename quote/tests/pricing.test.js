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
  materialId: 'al-6061', process: 'mill', tolerance: 'standard', leadTime: 'standard'
}, 10, config);
assert.ok(Math.abs(qty10.programmingCost - clockQuote.current.programmingCost) < 1e-9, 'programming is charged once per order');

const discounted = JSON.parse(JSON.stringify(config));
discounted.DISCOUNT = 0.90;
const floored = pricing.priceForQuantity(clock, {
  materialId: 'al-6061', process: 'mill', tolerance: 'standard', leadTime: 'standard'
}, 1, discounted);
assert.ok(floored.orderTotal + 1e-9 >= floored.costFloor);
assert.ok(floored.floorApplied);

const titanium = pricing.estimate({
  measurements: clock,
  process: 'mill',
  materialId: 'titanium',
  tolerance: 'standard',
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
  quantity: 1,
  leadTime: 'standard'
}, config);
assert.strictEqual(roundOversize.manual, true);
assert.ok(roundOversize.reasons.some((r) => /work envelope/.test(r)));

assert.strictEqual(config.FINISHES.beadBlast.lot, 275);
assert.strictEqual(config.ADDONS.find((a) => a.id === 'firstArticle').lot, 695);

const blast = pricing.finishQuote({ beadBlast: true }, 1, config);
assert.strictEqual(blast.cost, 277);
assert.strictEqual(blast.leadDays, 3);

const black = pricing.finishQuote({ anodize: true, anodizeColor: 'black' }, 1, config);
assert.strictEqual(black.cost, 327);
assert.strictEqual(black.leadDays, 5);

const blastBlack = pricing.finishQuote({ beadBlast: true, anodize: true, anodizeColor: 'black' }, 1, config);
assert.strictEqual(blastBlack.cost, 325 + 120 + 2 + 2);
assert.strictEqual(blastBlack.leadDays, 5);

const clear = pricing.finishQuote({ anodize: true, anodizeColor: 'clear' }, 1, config);
assert.strictEqual(clear.cost, 302);
assert.strictEqual(clear.leadDays, 5);

const color = pricing.finishQuote({ anodize: true, anodizeColor: 'gold' }, 1, config);
assert.strictEqual(color.cost, 353);
assert.strictEqual(color.leadDays, 8);

const blastWithoutColor = pricing.finishQuote({ beadBlast: true, anodize: true, anodizeColor: '' }, 1, config);
assert.strictEqual(blastWithoutColor.cost, 277);

const inspect100 = pricing.estimate({
  measurements: clock, process: 'milling', materialId: 'al-6061', tolerance: 'standard',
  quantity: 10, leadTime: 'standard', inspection100: true
}, config);
assert.strictEqual(inspect100.current.addonCostOrder, 175 + 12 * 10);
assert.strictEqual(inspect100.leadTimeDays, 11);

const cmm = pricing.estimate({
  measurements: clock, process: 'milling', materialId: 'al-6061', tolerance: 'standard',
  quantity: 1, leadTime: 'standard', cmmReport: true
}, config);
assert.strictEqual(cmm.current.addonCostOrder, 325);
assert.strictEqual(cmm.leadTimeDays, 15);

const coc = pricing.estimate({
  measurements: clock, process: 'milling', materialId: 'al-6061', tolerance: 'standard',
  quantity: 1, leadTime: 'standard', certificateOfConformance: true
}, config);
assert.strictEqual(coc.current.addonCostOrder, 30);
assert.strictEqual(coc.leadTimeDays, 10);

const comboLead = pricing.estimate({
  measurements: clock, process: 'milling', materialId: 'al-6061', tolerance: 'standard',
  quantity: 1, leadTime: 'standard',
  beadBlast: true, anodize: true, anodizeColor: 'black',
  firstArticle: true, certificateOfConformance: true
}, config);
assert.strictEqual(comboLead.current.finishCostOrder, 325 + 120 + 2 + 2);
assert.strictEqual(comboLead.current.addonCostOrder, 695 + 30);
assert.strictEqual(comboLead.leadTimeDays, 10 + 5 + 10);
assert.strictEqual(comboLead.current.outsideServicesMarkupApplied, false);

const qty100 = pricing.estimate({
  measurements: clock, process: 'milling', materialId: 'al-6061', tolerance: 'standard',
  quantity: 100, leadTime: 'standard'
}, config);
assert.strictEqual(qty100.manual, true);

const dimensional = pricing.estimate({
  measurements: clock,
  process: 'milling',
  materialId: 'al-6061',
  tolerance: 'standard',
  quantity: 1,
  leadTime: 'standard',
  dimensionalReport: true
}, config);
assert.strictEqual(dimensional.manual, false);
assert.strictEqual(dimensional.current.addonCostOrder, 175);
assert.strictEqual(dimensional.leadTimeDays, 11);
assert.ok(dimensional.current.orderTotal > clockQuote.current.orderTotal);

const special = pricing.estimate({
  measurements: clock,
  process: 'milling',
  materialId: 'al-6061',
  tolerance: 'standard',
  quantity: 1,
  leadTime: 'standard',
  finishSpecial: true
}, config);
assert.strictEqual(special.manual, true);

[1, 10, 50].forEach(function (qty) {
  const base = pricing.estimate({
    measurements: clock, process: 'milling', materialId: 'al-6061', tolerance: 'standard',
    quantity: qty, leadTime: 'standard'
  }, config);
  const withBlast = pricing.estimate({
    measurements: clock, process: 'milling', materialId: 'al-6061', tolerance: 'standard',
    quantity: qty, leadTime: 'standard', beadBlast: true
  }, config);
  const withFai = pricing.estimate({
    measurements: clock, process: 'milling', materialId: 'al-6061', tolerance: 'standard',
    quantity: qty, leadTime: 'standard', firstArticle: true
  }, config);
  assert.strictEqual(base.manual, false);
  assert.strictEqual(withBlast.manual, false);
  assert.strictEqual(withFai.manual, false);
  assert.strictEqual(withBlast.current.finishCostOrder, 275 + 2 * qty);
  assert.strictEqual(withFai.current.addonCostOrder, 695);
  assert.ok(withBlast.current.orderTotal > base.current.orderTotal);
  assert.ok(withFai.current.orderTotal > base.current.orderTotal);
  assert.strictEqual(withBlast.leadTimeDays, 13);
  assert.strictEqual(withFai.leadTimeDays, 20);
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
  beadBlast: true,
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
