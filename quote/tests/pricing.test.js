#!/usr/bin/env node
'use strict';

/* Public tests use the clearly fake mock only. Real shop prices are not in this repo. */

const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const settings = require('../quote-settings.js');

assert.strictEqual(settings.ENABLE_SUBMIT, false);
assert.ok(settings.PRICING_ENDPOINT.indexOf('https://script.google.com/macros/s/') === 0);
assert.ok(settings.PRICING_ENDPOINT.indexOf('/exec') !== -1);
assert.ok(!JSON.stringify(settings).includes('105'));
assert.ok(!Object.prototype.hasOwnProperty.call(settings, 'MACHINE_RATE_USD_PER_HOUR'));

const PORT = 18091;
const child = spawn(process.execPath, [path.join(__dirname, 'mock-pricing-server.js')], {
  env: Object.assign({}, process.env, { MOCK_PRICING_PORT: String(PORT) }),
  stdio: ['ignore', 'pipe', 'pipe']
});

function post(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/',
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(data) }); }
        catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function waitForServer() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    (function poll() {
      http.get({ hostname: '127.0.0.1', port: PORT, path: '/' }, (res) => {
        res.resume();
        resolve();
      }).on('error', () => {
        if (Date.now() - started > 4000) reject(new Error('fake mock did not start'));
        else setTimeout(poll, 50);
      });
    })();
  });
}

(async () => {
  try {
    await waitForServer();
    const priced = await post({
      measurements: { bboxIn: [2, 2, 1], volumeIn3: 3, surfaceAreaIn2: 10, faceCount: 6 },
      process: 'milling',
      materialId: 'al-6061',
      tolerance: 'standard',
      quantity: 1,
      leadTime: 'standard',
      itarCui: 'no'
    });
    assert.strictEqual(priced.json.ok, true);
    assert.strictEqual(priced.json.mock, true);
    assert.strictEqual(priced.json.manual, false);
    assert.ok(priced.json.perPart > 0);
    assert.ok(priced.json.breaks.length === 5);
    assert.strictEqual(priced.json.cycleTimeMin, undefined);
    assert.strictEqual(priced.json.operationCount, undefined);
    const leaked = JSON.stringify(priced.json);
    assert.ok(!/MACHINE_RATE|pricePerCubicInch|cutEfficiency|MATERIAL_MARKUP/.test(leaked));

    const surfaced = await post({
      measurements: { bboxIn: [2, 2, 1], volumeIn3: 3, surfaceAreaIn2: 10, faceCount: 6 },
      process: 'milling',
      materialId: 'al-6061',
      tolerance: 'standard',
      quantity: 1,
      leadTime: 'standard',
      itarCui: 'no',
      has_3d_surfacing: true,
      freeform_area_in2: 4
    });
    assert.strictEqual(surfaced.json.manual, false);
    assert.ok(surfaced.json.perPart > priced.json.perPart);

    const materials = ['al-6061', 'al-7075', 'delrin', 'ss-304', 'ss-303', 'ss-174', 'titanium'];
    const materialPrices = [];
    for (const materialId of materials) {
      const row = await post({
        measurements: { bboxIn: [3.3, 3.3, 1], volumeIn3: 7.3125, surfaceAreaIn2: 39.7187, faceCount: 50 },
        process: 'milling',
        materialId: materialId,
        tolerance: 'standard',
        quantity: 1,
        leadTime: 'standard',
        itarCui: 'no'
      });
      assert.strictEqual(row.json.manual, false);
      materialPrices.push(row.json.perPart);
    }
    assert.strictEqual(new Set(materialPrices).size, materials.length);
    for (let i = 1; i < materialPrices.length; i++) {
      assert.ok(materialPrices[i] > materialPrices[i - 1], materials[i] + ' should cost more than ' + materials[i - 1]);
    }
    assert.ok(materialPrices[0] < materialPrices[materialPrices.length - 1]);

    const larger = await post({
      measurements: { bboxIn: [6.6, 3.3, 1], volumeIn3: 7.3125, surfaceAreaIn2: 39.7187, faceCount: 50 },
      process: 'milling',
      materialId: 'al-6061',
      tolerance: 'standard',
      quantity: 1,
      leadTime: 'standard'
    });
    assert.ok(larger.json.perPart > materialPrices[0]);

    const titanium = await post({
      measurements: { bboxIn: [2, 2, 1], volumeIn3: 3, surfaceAreaIn2: 10, faceCount: 6 },
      process: 'milling',
      materialId: 'titanium',
      tolerance: 'standard',
      quantity: 1,
      leadTime: 'standard'
    });
    assert.strictEqual(titanium.json.manual, false);
    assert.ok(titanium.json.perPart > 0);

    const bulk = await post({
      measurements: { bboxIn: [2, 2, 1], volumeIn3: 3, surfaceAreaIn2: 10, faceCount: 6 },
      process: 'milling',
      materialId: 'al-6061',
      tolerance: 'standard',
      quantity: 150,
      leadTime: 'standard',
      itarCui: 'yes'
    });
    assert.strictEqual(bulk.json.manual, false);
    assert.ok(bulk.json.perPart > 0);

    const bad = await post({ process: 'milling' });
    assert.strictEqual(bad.json.ok, false);
    console.log('public mock pricing tests passed');
  } finally {
    child.kill();
  }
})().catch((err) => {
  child.kill();
  console.error(err);
  process.exit(1);
});
