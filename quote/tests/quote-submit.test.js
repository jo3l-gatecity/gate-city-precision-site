#!/usr/bin/env node
'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');

const PORT = 18092;
const endpoint = 'http://127.0.0.1:' + PORT + '/';
const child = spawn(process.execPath, [path.join(__dirname, 'mock-quote-server.js')], {
  env: Object.assign({}, process.env, { MOCK_QUOTE_PORT: String(PORT) }),
  stdio: ['ignore', 'pipe', 'pipe']
});

function post(url, payload) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  }).then((res) => res.json());
}

async function waitReady() {
  const started = Date.now();
  while (Date.now() - started < 4000) {
    try {
      const res = await fetch(endpoint);
      if (res.ok) return;
    } catch (err) {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('mock quote server did not start');
}

(async () => {
  await waitReady();
  const base = {
    source: 'instant-quote-wizard',
    test: true,
    name: 'Test Buyer',
    email: 'buyer@example.com',
    fileName: 'clock_template.step',
    itarCui: 'no',
    files: [{ name: 'clock_template.step', mimeType: 'application/step', data: Buffer.from('solid').toString('base64') }]
  };

  const ok = await post(endpoint, base);
  assert.strictEqual(ok.ok, true);
  assert.ok(ok.id);

  const failed = await post(endpoint + '?fail=1', base);
  assert.strictEqual(failed.ok, false);

  const itar = await post(endpoint, Object.assign({}, base, { itarCui: 'yes', itar_cui: true, files: [], fileName: '' }));
  assert.strictEqual(itar.ok, true);
  const last = await fetch(endpoint + 'last').then((res) => res.json());
  assert.deepStrictEqual(last.files, []);

  const huge = Buffer.alloc(21 * 1024 * 1024, 1).toString('base64');
  const large = await post(endpoint, Object.assign({}, base, {
    files: [{ name: 'large.step', mimeType: 'application/step', data: huge }]
  }));
  assert.strictEqual(large.ok, false);
  assert.match(large.error, /size limit/);

  console.log('mock quote submit tests passed');
  child.kill();
})().catch((err) => {
  console.error(err);
  child.kill();
  process.exit(1);
});
