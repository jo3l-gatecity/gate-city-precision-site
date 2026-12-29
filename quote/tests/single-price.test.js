#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const mock = require('../mock-pricing.js');

const src = fs.readFileSync(path.join(__dirname, '../wizard.js'), 'utf8');
function slice(start, end) {
  const a = src.indexOf(start), b = src.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return src.slice(a, b);
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('PASS  ' + name);
}

const state = {
  quantity: 1, materialId: 'al-6061', file: { name: 'clock_template.step' },
  itarCui: '', measurements: null, tolerance: 'standard'
};
const ctx = {
  state,
  config: { MATERIALS: [{ id: 'al-6061', label: '6061 aluminum' }] },
  finishLabel: () => 'As-machined',
  addonSummary: () => 'None',
  document: { getElementById: () => ({ value: '' }) },
  lastEstimate: null,
  customerReviewMessages: () => []
};
vm.createContext(ctx);
vm.runInContext(slice('  function money(n)', '  function isProductionHost()') +
  slice('  function estimateSummaryText(estimate)', '  function showConfirmation(payload, estimate)'), ctx);

// Invented values only.
const rows = [
  { quantity: 1, perPart: 100.10, orderTotal: 100.10, perPartLow: 100.10, perPartHigh: 120.34 },
  { quantity: 5, perPart: 20.11, orderTotal: 100.57, perPartLow: 20.11, perPartHigh: 30.53 },
  { quantity: 10, perPart: 12, orderTotal: 120.03, perPartLow: 12, perPartHigh: 16 }
];

check('per-part price is the midpoint rounded to cents', () => {
  assert.strictEqual(ctx.estimatedPrice(rows[0], 1).each, 110.22);
  assert.strictEqual(ctx.estimatedPrice(rows[1], 5).each, 25.32);
  assert.strictEqual(ctx.estimatedPrice(rows[2], 10).each, 14);
  assert.strictEqual(ctx.estimatedPrice({ perPartLow: 10.00, perPartHigh: 10.01 }, 3).each, 10.01);
});
check('order total is the displayed per-part price times quantity', () => {
  assert.strictEqual(ctx.estimatedPrice(rows[0], 1).total, 110.22);
  assert.strictEqual(ctx.estimatedPrice(rows[1], 5).total, 126.60);
  assert.strictEqual(ctx.estimatedPrice(rows[2], 10).total, 140);
});
check('a row without bounds falls back to its per-part price', () => {
  const p = ctx.estimatedPrice({ perPart: 12.5 }, 2);
  assert.strictEqual(p.each, 12.5);
  assert.strictEqual(p.total, 25);
});
check('copied estimate shows single prices and keeps the approval wording', () => {
  state.quantity = 5;
  const summary = ctx.estimateSummaryText({ current: rows[1], breaks: rows, leadTimeDays: 10 });
  assert.ok(summary.includes('Estimated price: $25.32 per part'), summary);
  assert.ok(summary.includes('Estimated total: $126.60 for 5'), summary);
  assert.ok(summary.includes('Qty 1: $110.22 each, $110.22 total'), summary);
  assert.ok(summary.includes('Qty 10: $14.00 each, $140.00 total'), summary);
  assert.ok(summary.includes('business days after approval'));
  assert.ok(!/range/i.test(summary), summary);
  assert.ok(!summary.includes('$20.11') && !summary.includes('$30.53'), summary);
});
check('mock pricing displays one consistent midpoint', () => {
  const m = mock.fakePrice({ process: 'milling', materialId: 'al-6061', quantity: 5, tolerance: 'standard',
    measurements: { bboxIn: [2, 2, 1], volumeIn3: 3, surfaceAreaIn2: 10, faceCount: 6 } });
  state.quantity = 5;
  const p = ctx.estimatedPrice(m, 5);
  assert.strictEqual(p.each, Math.round((m.perPartLow + m.perPartHigh) * 50) / 100);
  const summary = ctx.estimateSummaryText({ current: m, breaks: m.breaks, leadTimeDays: m.leadTimeDays });
  assert.ok(summary.includes('Estimated price: ' + ctx.money(p.each) + ' per part'), summary);
});
check('both submission payloads keep the internal low and high estimates', () => {
  assert.strictEqual((src.match(/estimateLowUsd: current \? current\.perPartLow : null/g) || []).length, 2);
  assert.strictEqual((src.match(/estimateHighUsd: current \? current\.perPartHigh : null/g) || []).length, 2);
  assert.ok(src.includes('quantityBreaks: estimate && estimate.breaks ? estimate.breaks : []'));
});
console.log(passed + ' single price tests passed');
