#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const puppeteer = require('/tmp/quote-e2e/node_modules/puppeteer-core');

const MOCK = process.env.MOCK_PRICING_URL || 'http://127.0.0.1:8091/';
const PAGE = process.env.QUOTE_URL || 'http://127.0.0.1:8080/quote/';
const BASE = PAGE + (PAGE.indexOf('?') === -1 ? '?' : '&') + 'pricing=' + encodeURIComponent(MOCK);
const FIXTURES = '/workspace/test-fixtures';
const ARTIFACTS = '/opt/cursor/artifacts';
const CHROME = '/usr/bin/google-chrome';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail: detail || '' });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' — ' + detail : ''));
}

async function shot(page, name) {
  const file = path.join(ARTIFACTS, name);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

async function upload(page, filePath) {
  const input = await page.$('#cad-file');
  await input.uploadFile(filePath);
  await page.waitForFunction(() => {
    const wizard = document.getElementById('wizard-stage');
    const err = document.getElementById('upload-error');
    return (wizard && !wizard.hidden) || (err && !err.hidden);
  }, { timeout: 30000 });
}

async function waitEstimate(page) {
  await page.waitForFunction(() => {
    const wizard = document.getElementById('wizard-stage');
    if (!wizard || wizard.hidden) return true;
    const body = document.getElementById('estimate-body');
    return body && body.textContent && !/Calculating estimate/.test(body.textContent);
  }, { timeout: 15000 });
}

async function text(page, selector) {
  if (selector === '#estimate-body') await waitEstimate(page);
  return page.$eval(selector, (el) => el.textContent.trim());
}

async function visible(page, selector) {
  return page.$eval(selector, (el) => !el.hidden && el.offsetParent !== null || (!el.hidden && getComputedStyle(el).display !== 'none'));
}

async function clickNext(page) {
  await page.$eval('#next-step', (el) => el.click());
}

async function clickSel(page, selector) {
  await page.$eval(selector, (el) => {
    el.scrollIntoView({ block: 'center' });
    el.click();
  });
}

async function fillContact(page, overrides) {
  const data = Object.assign({
    name: 'Test Buyer',
    company: 'Example Co',
    email: 'buyer@example.com',
    phone: '603-555-0100',
    itar: 'no'
  }, overrides || {});
  await page.$eval('#contact-name', (el, value) => { el.value = value; }, data.name);
  await page.$eval('#contact-company', (el, value) => { el.value = value; }, data.company);
  await page.$eval('#contact-email', (el, value) => { el.value = value; }, data.email);
  await page.$eval('#contact-phone', (el, value) => { el.value = value; }, data.phone);
  if (data.itar) {
    await clickSel(page, 'input[name="itarCui"][value="' + data.itar + '"]');
  }
}

async function reset(page) {
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#dropzone');
}

async function runViewport(browser, width, height, tag) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  const posts = [];
  page.on('request', (req) => {
    if (req.method() === 'POST') posts.push(req.url());
  });
  page.on('pageerror', (err) => {
    record(tag + ' pageerror', false, String(err));
  });

  await reset(page);
  const banner = await text(page, '.draft-banner');
  record(tag + ' draft banner', banner === 'Draft – placeholder pricing', banner);
  await shot(page, tag + '_01_upload.png');

  // Bad files
  await upload(page, path.join(FIXTURES, 'renamed_text.step'));
  let err = await text(page, '#upload-error');
  record(tag + ' renamed txt rejected', /does not look like a STEP file/i.test(err), err);

  await reset(page);
  await upload(page, path.join(FIXTURES, 'photo.jpg'));
  err = await text(page, '#upload-error');
  record(tag + ' jpg rejected', /not a STEP or IGES file/i.test(err), err);

  await reset(page);
  await upload(page, path.join(FIXTURES, 'renamed_photo.step'));
  err = await text(page, '#upload-error');
  record(tag + ' renamed jpg rejected', /does not look like a STEP file/i.test(err), err);

  await reset(page);
  await upload(page, path.join(FIXTURES, 'corrupt.step'));
  const wizardVisible = await page.$eval('#wizard-stage', (el) => !el.hidden);
  const estimate = await text(page, '#estimate-body');
  record(tag + ' corrupt STEP manual quote', wizardVisible && /hand quote/i.test(estimate) && /could not be opened/i.test(estimate), estimate.slice(0, 180));
  if (tag === 'desktop') await shot(page, 'desktop_manual_corrupt.png');

  // Clock part
  await reset(page);
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await page.waitForSelector('#viewer');
  const measures = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));
  record(tag + ' clock dimensions', /3\.300/.test(measures[0]) && /1\.000/.test(measures[0]), measures.join(' | '));
  record(tag + ' clock volume', /7\.31/.test(measures[1]), measures[1]);
  const millingOnly = await page.$eval('input[name="process"][value="milling"]', (el) => el.checked);
  record(tag + ' clock defaults to milling only', millingOnly);
  const priceText = await text(page, '#estimate-body');
  record(tag + ' clock estimate shown', /per part/.test(priceText) && /cycle time/.test(priceText), priceText.slice(0, 200));
  const disclaimer = await text(page, '.estimate-disclaimer');
  record(tag + ' exact disclaimer', disclaimer === 'Estimate only, Joel confirms the final price within 1 business day.', disclaimer);
  await shot(page, tag + '_02_preview_estimate.png');

  // Every material
  const materials = ['al-6061', 'al-7075', 'ss-303', 'ss-304', 'ss-174', 'delrin', 'titanium'];
  for (const id of materials) {
    await page.$eval('input[name="material"][value="' + id + '"]', (el) => el.click());
    const body = await text(page, '#estimate-body');
    if (id === 'titanium') {
      record(tag + ' titanium quote-only', /hand quote/i.test(body) && /Titanium/.test(body), body.slice(0, 140));
      if (tag === 'desktop') await shot(page, 'desktop_manual_titanium.png');
    } else {
      record(tag + ' material ' + id + ' priced', /per part/.test(body) && !/hand quote/i.test(body), body.slice(0, 80));
    }
  }
  await clickSel(page, 'input[name="material"][value="al-6061"]');

  await clickNext(page);
    await clickSel(page, 'input[name="tolerance"][value="tight"]');
  let body = await text(page, '#estimate-body');
  record(tag + ' tight tolerance manual', /hand quote/i.test(body) && /Tighter than/.test(body) || /tighter than/.test(body), body.slice(0, 140));
  await clickSel(page, 'input[name="tolerance"][value="standard"]');
  body = await text(page, '#estimate-body');
  record(tag + ' standard tolerance priced', /per part/.test(body), body.slice(0, 80));

  await clickNext(page);
  if (tag === 'desktop' || tag === 'mobile') await shot(page, tag + '_08_finish.png');
  await clickSel(page, '#finish-blast');
  body = await text(page, '#estimate-body');
  record(tag + ' bead blast priced', /per part/.test(body) && /Bead blast/.test(body), body.slice(0, 160));
  await clickSel(page, '#finish-anodize');
  const anodizeVisible = await page.$eval('#anodize-color-field', (el) => !el.hidden);
  record(tag + ' anodize color field', anodizeVisible);
  await clickSel(page, '#next-step');
  const finishErr = await text(page, '#finish-error');
  record(tag + ' anodize requires color', /anodize color/i.test(finishErr), finishErr);
  await clickSel(page, 'input[name="anodizeColor"][value="black"]');
  body = await text(page, '#estimate-body');
  record(tag + ' blast plus black anodize priced', /Bead blast with anodize/.test(body) && /anodize black/.test(body), body.slice(0, 200));
  await clickSel(page, '#finish-special');
  body = await text(page, '#estimate-body');
  record(tag + ' special finish routes to hand quote', /hand quote/i.test(body) && /Masking/.test(body), body.slice(0, 160));
  await clickSel(page, '#finish-special');
  await clickSel(page, '#finish-blast');
  await clickSel(page, '#finish-anodize');
  body = await text(page, '#estimate-body');
  record(tag + ' neither finish restores as-machined price', /per part/.test(body) && !/Bead blast/.test(body), body.slice(0, 80));

  await clickNext(page);
  await clickSel(page, '#addon-dimensional');
  body = await text(page, '#estimate-body');
  let drawingShown = await page.$eval('#drawing-field', (el) => !el.hidden);
  record(tag + ' dimensional report priced and shows drawing', drawingShown && /per part/.test(body) && /Dimensional report/.test(body) && !/hand quote/i.test(body), body.slice(0, 180));
  await clickSel(page, '#next-step');
  const drawingErr = await text(page, '#drawing-error');
  record(tag + ' drawing required for dimensional report', /drawing PDF/i.test(drawingErr), drawingErr);
  const drawingInput = await page.$('#drawing-file');
  await drawingInput.uploadFile(path.join(FIXTURES, 'drawing.pdf'));
  await page.waitForFunction(() => !document.getElementById('drawing-ok').hidden);
  if (tag === 'desktop' || tag === 'mobile') await shot(page, tag + '_03_addons_drawing.png');

  await clickSel(page, '#addon-dimensional');
  await clickSel(page, '#addon-coc');
  drawingShown = await page.$eval('#drawing-field', (el) => !el.hidden);
  body = await text(page, '#estimate-body');
  record(tag + ' certificate alone needs no drawing', !drawingShown && /Certificate of conformance/.test(body), body.slice(0, 160));
  await clickSel(page, '#addon-coc');
  await clickSel(page, '#addon-fai');
  body = await text(page, '#estimate-body');
  record(tag + ' FAI priced', /per part/.test(body) && /AS9102/.test(body) && !/hand quote/i.test(body), body.slice(0, 180));
  await clickSel(page, '#addon-100');
  await clickSel(page, '#addon-cmm');
  body = await text(page, '#estimate-body');
  record(tag + ' inspection add-ons together', /100% inspection/.test(body) && /CMM report/.test(body) && /AS9102/.test(body), body.slice(0, 220));
  if (tag === 'desktop' || tag === 'mobile') await shot(page, tag + '_05_estimate_addons.png');
  await clickSel(page, '#addon-100');
  await clickSel(page, '#addon-cmm');
  await clickSel(page, '#addon-fai');
  body = await text(page, '#estimate-body');
  record(tag + ' add-ons cleared restores price', /per part/.test(body), body.slice(0, 80));

  await clickNext(page);
  for (const qty of [1, 5, 10, 25, 50, 7]) {
    await page.$eval('#quantity', (el, value) => {
      el.value = String(value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, qty);
    body = await text(page, '#estimate-body');
    record(tag + ' quantity ' + qty, body.indexOf('for ' + qty) !== -1, body.slice(0, 100));
  }
  await page.$eval('#quantity', (el) => {
    el.value = '1';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await clickSel(page, 'input[name="leadTime"][value="rush"]');
  const rushPrice = await text(page, '#estimate-body');
  await clickSel(page, 'input[name="leadTime"][value="standard"]');
  const stdPrice = await text(page, '#estimate-body');
  record(tag + ' rush changes price', rushPrice !== stdPrice, rushPrice.slice(0, 80) + ' vs ' + stdPrice.slice(0, 80));

  await clickNext(page);
  await clickSel(page, '#send-review');
  let contactErr = await text(page, '#contact-error');
  record(tag + ' contact validation empty', /Please fill in/i.test(contactErr), contactErr);

  await fillContact(page, { email: 'not-an-email', itar: '' });
  await clickSel(page, '#send-review');
  contactErr = await text(page, '#contact-error');
  record(tag + ' contact validation bad email / missing ITAR', /Please fill in/i.test(contactErr), contactErr);

  await page.$eval('#contact-email', (el) => { el.value = 'buyer@example.com'; });
  await page.$eval('#contact-name', (el) => { if (!el.value) el.value = 'Test Buyer'; });
  await page.$eval('#contact-company', (el) => { if (!el.value) el.value = 'Example Co'; });
  await page.$eval('#contact-phone', (el) => { if (!el.value) el.value = '603-555-0100'; });
  await clickSel(page, 'input[name="itarCui"][value="yes"]');
  body = await text(page, '#estimate-body');
  const itarBlock = await page.$eval('#itar-block', (el) => !el.hidden);
  record(tag + ' ITAR yes blocks price', itarBlock && /hand quote/i.test(body) && /ITAR or CUI/.test(body), body.slice(0, 160));
  if (tag === 'desktop') await shot(page, 'desktop_manual_itar.png');

  await clickSel(page, 'input[name="itarCui"][value="no"]');
  body = await text(page, '#estimate-body');
  record(tag + ' ITAR no restores price', /per part/.test(body), body.slice(0, 80));

  await clickSel(page, '#send-review');
  await page.waitForSelector('#confirm-stage:not([hidden])');
  const payload = await text(page, '#payload-view');
  record(tag + ' dry-run confirmation', /instant-quote-wizard-draft/.test(payload) && /"dryRun": true/.test(payload) && /"enableSubmit": false/.test(payload), payload.slice(0, 120));
  record(tag + ' payload has contact', /buyer@example.com/.test(payload) && /Test Buyer/.test(payload));
  record(tag + ' payload quote-sheet fields', /"bboxXIn":/.test(payload) && /"looks_round":/.test(payload) && /"process": "milling"/.test(payload) && /"estimatedCycleTimeMin":/.test(payload) && /"manualReviewReasons":/.test(payload) && /"estimateLowUsd":/.test(payload), payload.slice(0, 200));
  await shot(page, tag + '_04_dry_run.png');

  const livePosts = posts.filter((url) => /script\.google\.com/.test(url));
  record(tag + ' no POST to the live quote script while ENABLE_SUBMIT false', livePosts.length === 0, livePosts.join(', ') || 'no live posts');
  record(tag + ' pricing requests went to the fake mock', posts.some((url) => url.indexOf('8091') !== -1), posts.slice(0, 3).join(', '));

  // Round part is routed to review even when Milling only is selected.
  await reset(page);
  await upload(page, path.join(FIXTURES, 'turned_bushing.step'));
  const bushingEstimate = await text(page, '#estimate-body');
  const bushingMeasures = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));
  record(tag + ' bushing routed to review', /hand quote/i.test(bushingEstimate) && /This part looks round, so Joel will review the best way to make it and get back to you within one business day\./.test(bushingEstimate), bushingEstimate.slice(0, 220) + ' | ' + bushingMeasures.join(' | '));
  if (tag === 'desktop' || tag === 'mobile') await shot(page, tag + '_06_bushing_review.png');

  await reset(page);
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await clickSel(page, 'input[name="process"][value="milling_turning"]');
  const millTurnEstimate = await text(page, '#estimate-body');
  record(tag + ' clock milling plus turning skips price', /Milling \+ turning parts are quoted by hand\. We'll get back to you within one business day\./.test(millTurnEstimate) && !/\$[0-9]/.test(millTurnEstimate), millTurnEstimate.slice(0, 200));
  if (tag === 'desktop' || tag === 'mobile') await shot(page, tag + '_07_milling_turning.png');

  // Large part
  await reset(page);
  await upload(page, path.join(FIXTURES, 'large_plate.step'));
  body = await text(page, '#estimate-body');
  record(tag + ' large part manual envelope', /hand quote/i.test(body) && /work envelope/.test(body), body.slice(0, 180));
  if (tag === 'desktop') await shot(page, 'desktop_manual_large.png');

  // IGES optional
  await reset(page);
  await upload(page, path.join(FIXTURES, 'milled_block.igs'));
  const igesMeasures = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));
  record(tag + ' IGES block parses', /2\.000/.test(igesMeasures[0]) && /1\.500/.test(igesMeasures[0]), igesMeasures.join(' | '));

  await reset(page);
  await page.goto(PAGE, { waitUntil: 'networkidle0' });
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await waitEstimate(page);
  const fallback = await text(page, '#estimate-body');
  record(tag + ' unset pricing endpoint falls back with no price', /Send for review/.test(fallback) && !/\$[0-9]/.test(fallback), fallback.slice(0, 180));

  await page.close();
}

(async () => {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  const mock = spawn(process.execPath, [path.join(__dirname, 'mock-pricing-server.js')], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const started = Date.now();
    mock.stdout.on('data', () => resolve());
    mock.on('error', reject);
    const timer = setInterval(() => {
      if (Date.now() - started > 4000) {
        clearInterval(timer);
        reject(new Error('fake mock did not start'));
      }
    }, 50);
    mock.stdout.on('data', () => clearInterval(timer));
  });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox']
  });
  try {
    await runViewport(browser, 1440, 1100, 'desktop');
    await runViewport(browser, 390, 844, 'mobile');
  } finally {
    await browser.close();
    mock.kill();
  }
  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync('/tmp/quote-e2e-results.json', JSON.stringify({ results, failed: failed.length }, null, 2));
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
  if (failed.length) {
    failed.forEach((f) => console.log('FAILED: ' + f.name + ' — ' + f.detail));
    process.exit(1);
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
