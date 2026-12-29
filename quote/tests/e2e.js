#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const puppeteer = require('/tmp/quote-e2e/node_modules/puppeteer-core');

const MOCK = process.env.MOCK_PRICING_URL || 'http://127.0.0.1:8091/';
const PAGE = process.env.QUOTE_URL || 'http://127.0.0.1:8080/quote/';
const QUOTE_MOCK = process.env.MOCK_QUOTE_URL || 'http://127.0.0.1:8092/';
const BASE = PAGE + (PAGE.indexOf('?') === -1 ? '?' : '&') + 'pricing=' + encodeURIComponent(MOCK) + '&quote=' + encodeURIComponent(QUOTE_MOCK) + '&test=1';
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
  // One-page layout: wait until the file is loaded, needs a hand quote, is rejected, or shows an error.
  await page.waitForFunction(() => {
    const stage = document.getElementById('wizard-stage');
    const err = document.getElementById('upload-error');
    const state = stage && stage.getAttribute('data-state');
    return (err && !err.hidden) || state === 'loaded' || state === 'parse' || state === 'multi';
  }, { timeout: 30000 });
}

async function waitEstimate(page) {
  await page.waitForFunction(() => {
    const wizard = document.getElementById('wizard-stage');
    if (!wizard || wizard.hidden) return true;
    if (wizard.getAttribute('data-state') === 'processing') return false;
    const body = document.getElementById('estimate-body');
    return body && body.textContent && !/Calculating your price/.test(body.textContent) && !/Calculating estimate/.test(body.textContent);
  }, { timeout: 15000 });
}

async function text(page, selector) {
  if (selector === '#estimate-body') await waitEstimate(page);
  return page.$eval(selector, (el) => el.textContent.trim());
}

async function visible(page, selector) {
  return page.$eval(selector, (el) => !el.hidden && el.offsetParent !== null || (!el.hidden && getComputedStyle(el).display !== 'none'));
}

async function singlePriceCheck(page, selector) {
  return page.$eval(selector, (el) => {
    const t = el.innerText;
    const num = (v) => Number(String(v).replace(/[^0-9.]/g, ''));
    const head = el.querySelector('.price-range');
    const each = el.querySelector('.price-each');
    const rows = [...el.querySelectorAll('.break-table tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent.trim()));
    const problems = [];
    if (!/Estimated price/.test(t)) problems.push('missing Estimated price label');
    if (!head || !/^\$[0-9]+\.[0-9]{2} per part$/.test(head.textContent.trim())) problems.push('headline: ' + (head && head.textContent));
    if (/\$[0-9.]+\s*(to|–|-)\s*\$/.test(t) || /\brange\b/i.test(t)) problems.push('range shown');
    if (!rows.length) problems.push('no quantity rows');
    for (const row of rows) {
      const total = Math.round(num(row[1]) * 100 * Number(row[0])) / 100;
      if (Math.abs(total - num(row[2])) > 0.001) problems.push('row total ' + row.join(','));
    }
    const m = each && each.textContent.match(/^\$([0-9.]+) total for ([0-9]+)$/);
    if (!m) problems.push('order total: ' + (each && each.textContent));
    else if (head) {
      const total = Math.round(num(head.textContent) * 100 * Number(m[2])) / 100;
      if (Math.abs(total - Number(m[1])) > 0.001) problems.push('order total mismatch');
    }
    if (head && m) {
      const row = rows.find((r) => r[0] === m[2]);
      if (row && num(row[1]) !== num(head.textContent)) problems.push('headline differs from table');
    }
    return { ok: problems.length === 0, detail: problems.length ? problems.join('; ') : t.replace(/\s+/g, ' ').slice(0, 200) };
  });
}

async function clickNext(page) {
  // One-page layout has no Next button; every option section is already visible.
}

async function chooseMaterial(page, id) {
  await page.$eval('#material-select', (el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, id);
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
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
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
  record(tag + ' renamed txt rejected', /couldn.t open this CAD file/i.test(err), err);

  await reset(page);
  await upload(page, path.join(FIXTURES, 'photo.jpg'));
  err = await text(page, '#upload-error');
  record(tag + ' jpg rejected', err === 'Please upload a STEP file (.step or .stp) or an IGES file (.iges or .igs).', err);

  await reset(page);
  await upload(page, path.join(FIXTURES, 'renamed_photo.step'));
  err = await text(page, '#upload-error');
  record(tag + ' renamed jpg rejected', /couldn.t open this CAD file/i.test(err), err);

  await reset(page);
  await upload(page, path.join(FIXTURES, 'corrupt.step'));
  const wizardVisible = await page.$eval('#wizard-stage', (el) => el.getAttribute('data-state') === 'parse');
  const estimate = await text(page, '#estimate-body');
  record(tag + ' corrupt STEP manual quote', wizardVisible && /hand quote/i.test(estimate) && /could not be opened/i.test(estimate), estimate.slice(0, 180));
  if (tag === 'desktop') await shot(page, 'desktop_manual_corrupt.png');

  // Multi-body handling
  const MB = 'This file has more than one solid body. Please upload one part per file.';
  await reset(page);
  await upload(page, path.join(FIXTURES, 'milled_block.step'));
  await page.waitForFunction(() => /per part/.test(document.getElementById('estimate-body').textContent), { timeout: 30000 });
  const plainBlock = await text(page, '#estimate-body');
  const plainMeasures = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));

  await reset(page);
  await upload(page, path.join(FIXTURES, 'solid_plus_surface.step'));
  await page.waitForFunction(() => /per part|hand quote|solid body/i.test(document.getElementById('estimate-body').textContent), { timeout: 30000 });
  const surfBlock = await text(page, '#estimate-body');
  const surfMeasures = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));
  record(tag + ' solid plus surface body priced as the solid alone', /per part/.test(surfBlock) && surfBlock === plainBlock && surfMeasures.join('|') === plainMeasures.join('|'), surfMeasures.join(' | ') + ' :: ' + surfBlock.slice(0, 120));

  await reset(page);
  await upload(page, path.join(FIXTURES, 'two_solids.step'));
  await new Promise((r) => setTimeout(r, 1500));
  const twoEst = await text(page, '#estimate-body');
  const twoLeft = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));
  const twoReason = await text(page, '#process-reason').catch(() => '');
  record(tag + ' two solids show multi-body message in both panels, no price',
    twoEst.includes(MB) && (twoLeft.join(' ').includes(MB) || twoReason.includes(MB)) && !/per part/.test(twoEst) && !/could not be opened/i.test(twoEst + twoLeft.join(' ') + twoReason) && !/did not open/i.test(twoLeft.join(' ')),
    twoLeft.join(' | ') + ' :: ' + twoEst.slice(0, 160));
  if (tag === 'desktop') await shot(page, 'desktop_multibody_message.png');

  // Clock part
  await reset(page);
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await page.waitForSelector('#viewer');
  const measures = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));
  record(tag + ' clock dimensions', /3\.300/.test(measures[0]) && /1\.000/.test(measures[0]), measures.join(' | '));
  record(tag + ' clock volume', /7\.31/.test(measures[1]), measures[1]);
  record(tag + ' part panel hides face count and surface area', measures.length === 3 && !/face/i.test(measures.join(' ')) && !/surface area/i.test(measures.join(' ')), measures.join(' | '));
  const processChoiceGone = await page.$('input[name="process"]') === null;
  const processNote = await page.$eval('.process-pick', (el) => el.textContent);
  record(tag + ' process choice removed', processChoiceGone && /CNC milling/.test(processNote) && !/Turning or lathe/.test(processNote) && !/Request a Quote/.test(processNote), processNote.trim());
  const priceText = await text(page, '#estimate-body');
  record(tag + ' clock estimate shown', /per part/.test(priceText) && !/cycle time/i.test(priceText) && !/operations/.test(priceText), priceText.slice(0, 200));
  const single = await singlePriceCheck(page, '#estimate-body');
  record(tag + ' clock shows one estimated price with consistent totals', single.ok, single.detail);
  record(tag + ' clock is not flagged for 3D surfacing', !/Curved 3D surfaces found/.test(priceText), priceText.slice(0, 180));

  await reset(page);
  await upload(page, path.join(FIXTURES, 'filleted_block.step'));
  const filletedPrice = await text(page, '#estimate-body');
  record(tag + ' filleted block stays prismatic', /per part/.test(filletedPrice) && !/Curved 3D surfaces found/.test(filletedPrice), filletedPrice.slice(0, 180));

  await reset(page);
  await upload(page, path.join(FIXTURES, 'sculpted_dome.step'));
  const sculptedPrice = await text(page, '#estimate-body');
  record(tag + ' sculpted dome gets an instant surfacing estimate', /per part/.test(sculptedPrice) && /Curved 3D surfaces found/.test(sculptedPrice) && !/surfacing time/.test(sculptedPrice) && !/hand quote/i.test(sculptedPrice), sculptedPrice.slice(0, 220));
  await shot(page, tag + '_surfacing_estimate.png');

  await reset(page);
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await waitEstimate(page);
  const disclaimer = await text(page, '.estimate-disclaimer');
  record(tag + ' exact disclaimer', disclaimer === 'Estimate only, Joel confirms the final price within 1 business day.', disclaimer);
  await shot(page, tag + '_02_preview_estimate.png');

  // Every enabled material
  const offered = await page.$$eval('#material-select option', (els) => els.filter((el) => el.value).map((el) => ({ id: el.value, label: el.textContent.trim(), checked: el.selected })));
  const expected = await page.evaluate(() => {
    const c = window.GCP_QUOTE_SETTINGS;
    return c.MATERIALS.filter((m) => c.ENABLED_MATERIALS.indexOf(m.id) !== -1).concat(c.OTHER_MATERIAL).map((m) => ({ id: m.id, label: m.label }));
  });
  record(tag + ' only enabled materials and manual option are shown',
    JSON.stringify(offered.map((m) => ({ id: m.id, label: m.label }))) === JSON.stringify(expected), JSON.stringify(offered));
  record(tag + ' 6061 aluminum is the default', offered.some((m) => m.id === 'al-6061' && m.checked), JSON.stringify(offered));
  const materials = expected.filter((m) => m.id !== 'other').map((m) => m.id);
  const materialPrices = {};
  for (const id of materials) {
    await chooseMaterial(page, id);
    const body = await text(page, '#estimate-body');
    record(tag + ' material ' + id + ' priced', /per part/.test(body) && !/hand quote/i.test(body), body.slice(0, 80));
    const each = await page.$eval('#estimate-body .price-range', (el) => el.textContent.match(/[0-9]+\.[0-9]{2}/));
    materialPrices[id] = each ? Number(each[0]) : NaN;
  }
  const uniqueMaterialPrices = new Set(Object.values(materialPrices));
  record(tag + ' material prices differ', uniqueMaterialPrices.size === materials.length, JSON.stringify(materialPrices));
  record(
    tag + ' 6061 aluminum is cheaper than 7075 aluminum',
    materialPrices['al-6061'] < materialPrices['al-7075'],
    JSON.stringify(materialPrices)
  );
  await chooseMaterial(page, 'other');
  const otherBody = await text(page, '#estimate-body');
  record(tag + ' other material needs a hand quote',
    /hand quote/i.test(otherBody) && /quoted on request/i.test(otherBody) && !otherBody.includes('$'), otherBody.slice(0, 160));

  await chooseMaterial(page, 'al-6061');

  await clickNext(page);
    await clickSel(page, 'input[name="tolerance"][value="tight"]');
  let body = await text(page, '#estimate-body');
  record(tag + ' tight tolerance manual', /hand quote/i.test(body) && /Tighter than/.test(body) || /tighter than/.test(body), body.slice(0, 140));
  await clickSel(page, 'input[name="tolerance"][value="standard"]');
  body = await text(page, '#estimate-body');
  record(tag + ' standard tolerance priced', /per part/.test(body), body.slice(0, 80));

  await clickNext(page);
  if (tag === 'desktop' || tag === 'mobile') await shot(page, tag + '_08_finish.png');
  const finishChoices = await page.$$eval('input[name="finish"]', (els) => els.map((el) => el.value));
  record(tag + ' finish choices are the four remaining options', finishChoices.join(',') === 'as-machined,bead-blast,anodize-clear,anodize-black', finishChoices.join(','));
  const removedFinish = await page.$('#finish-special, #finish-anodize, input[name="anodizeColor"][value="gold"]');
  record(tag + ' removed finish options are gone', !removedFinish);
  const finishHelp = await page.$eval('[data-step="finish"]', (el) => el.textContent);
  record(tag + ' other-finish line stays', /Need another finish\? Use Request a Quote\./.test(finishHelp), finishHelp.trim().slice(0, 160));
  await clickSel(page, 'input[name="finish"][value="bead-blast"]');
  body = await text(page, '#estimate-body');
  record(tag + ' bead blast priced', /per part/.test(body) && /Bead blast/.test(body), body.slice(0, 160));
  await clickSel(page, 'input[name="finish"][value="anodize-clear"]');
  body = await text(page, '#estimate-body');
  record(tag + ' clear anodize priced', /per part/.test(body) && /anodize clear/.test(body), body.slice(0, 160));
  await clickSel(page, 'input[name="finish"][value="anodize-black"]');
  body = await text(page, '#estimate-body');
  record(tag + ' black anodize priced', /per part/.test(body) && /anodize black/.test(body), body.slice(0, 160));
  await clickSel(page, 'input[name="finish"][value="as-machined"]');
  body = await text(page, '#estimate-body');
  record(tag + ' as-machined restores base price', /per part/.test(body) && !/Bead blast/.test(body) && !/anodize/.test(body), body.slice(0, 80));

  await clickNext(page);
  await clickSel(page, '#addon-dimensional');
  body = await text(page, '#estimate-body');
  let drawingShown = await page.$eval('#drawing-field', (el) => !el.hidden);
  record(tag + ' dimensional report priced and shows drawing', drawingShown && /per part/.test(body) && /Dimensional inspection report/.test(body) && !/hand quote/i.test(body), body.slice(0, 180));
  await clickSel(page, '#review-continue');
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
  record(tag + ' certificate alone needs no drawing', !drawingShown && /Certificate of Conformance/.test(body), body.slice(0, 160));
  await clickSel(page, '#addon-coc');
  await clickSel(page, '#addon-fai');
  body = await text(page, '#estimate-body');
  record(tag + ' FAI priced', /per part/.test(body) && /AS9102/.test(body) && !/hand quote/i.test(body), body.slice(0, 180));
  const removedAddons = await page.$('#addon-100, #addon-cmm');
  record(tag + ' removed quality add-ons are gone', !removedAddons);
  if (tag === 'desktop' || tag === 'mobile') await shot(page, tag + '_03_addons_drawing.png');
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
    el.value = '150';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  body = await text(page, '#estimate-body');
  const single150 = await singlePriceCheck(page, '#estimate-body');
  record(tag + ' quantity 150 shows one consistent price', single150.ok, single150.detail);
  record(tag + ' quantity 150 gets an instant price', /per part/.test(body) && /for 150/.test(body) && !/hand quote/i.test(body), body.slice(0, 120));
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
  await clickSel(page, '#review-continue');
  let contactErr = await text(page, '#contact-error');
  record(tag + ' contact validation empty', /Please fill in/i.test(contactErr), contactErr);

  await fillContact(page, { email: 'not-an-email', itar: '' });
  await clickSel(page, '#review-continue');
  contactErr = await text(page, '#contact-error');
  record(tag + ' contact validation bad email / missing ITAR', /Please fill in/i.test(contactErr), contactErr);

  await page.$eval('#contact-email', (el) => { el.value = 'buyer@example.com'; });
  await page.$eval('#contact-name', (el) => { if (!el.value) el.value = 'Test Buyer'; });
  await page.$eval('#contact-company', (el) => { if (!el.value) el.value = 'Example Co'; });
  await page.$eval('#contact-phone', (el) => { if (!el.value) el.value = '603-555-0100'; });
  await clickSel(page, 'input[name="itarCui"][value="yes"]');
  body = await text(page, '#estimate-body');
  const itarBlock = await page.$eval('#itar-block', (el) => !el.hidden);
  record(tag + ' ITAR yes still shows a price', itarBlock && /per part/.test(body) && !/hand quote/i.test(body), body.slice(0, 160));
  if (tag === 'desktop') await shot(page, 'desktop_itar_price.png');

  await clickSel(page, '#review-continue');
  await page.waitForSelector('#confirm-stage:not([hidden])');
  const payload = await text(page, '#payload-view');
  record(tag + ' ITAR payload omits CAD and keeps the flag', /"itar_cui": true/.test(payload) && /"itarCui": "yes"/.test(payload) && /"files": \[\]/.test(payload) && /"fileName": ""/.test(payload) && !/clock_template/.test(payload), payload.slice(0, 180));
  const confirmText = await page.$eval('#confirm-stage', (el) => el.innerText);
  const handoffHref = await page.$eval('#send-to-joel', (el) => el.getAttribute('href'));
  record(tag + ' estimate ready handoff', /estimate ready/i.test(confirmText) && /has not been sent to Joel yet/.test(confirmText) && /Copy estimate/.test(confirmText) && /Send to Joel with Request a Quote/.test(confirmText) && /Do not upload the controlled CAD file/.test(confirmText) && /\$[0-9]/.test(confirmText) && handoffHref === '../index.html?quote=1' && !/dry-run/i.test(confirmText) && !/Joel will review this estimate/.test(confirmText) && !/instant-quote-wizard-draft/.test(confirmText) && !/Apps Script/.test(confirmText), confirmText.slice(0, 400));
  record(tag + ' ready screen has not submitted yet', /"source": "instant-quote-wizard-draft"/.test(payload) && posts.every((url) => url.indexOf('8092') === -1), payload.slice(0, 120));
  record(tag + ' payload has contact', /buyer@example.com/.test(payload) && /Test Buyer/.test(payload));
  let parsedPayload = {};
  try { parsedPayload = JSON.parse(payload); } catch (err) { parsedPayload = {}; }
  const singleSummary = await page.$eval('#estimate-summary', (el) => el.textContent);
  const expectedSingle = typeof parsedPayload.estimateLowUsd === 'number' && typeof parsedPayload.estimateHighUsd === 'number'
    ? '$' + (Math.round((Math.round(parsedPayload.estimateLowUsd * 100) + Math.round(parsedPayload.estimateHighUsd * 100)) / 2) / 100).toFixed(2)
    : null;
  record(tag + ' estimate summary shows the single midpoint and payload keeps low and high',
    !!expectedSingle && singleSummary.includes('Estimated price: ' + expectedSingle + ' per part') &&
    !/\$[0-9.]+\s*(to|–)\s*\$/.test(singleSummary) && !/\brange\b/i.test(singleSummary) &&
    parsedPayload.estimateHighUsd > parsedPayload.estimateLowUsd,
    singleSummary.slice(0, 400));
  record(tag + ' payload quote-sheet fields', /"bboxXIn":/.test(payload) && /"looks_round":/.test(payload) && /"process": "milling"/.test(payload) && /"estimatedCycleTimeMin": null/.test(payload) && /"estimatedOperationCount": null/.test(payload) && /"manualReviewReasons":/.test(payload) && /"estimateLowUsd":/.test(payload) && /"has_3d_surfacing":/.test(payload) && /"freeform_area_in2":/.test(payload) && /"planar_faces":/.test(payload), payload.slice(0, 200));
  await shot(page, tag + '_04_dry_run.png');

  const livePosts = posts.filter((url) => /AKfycbzC9PCPjM4q3JDPziJKfN7/.test(url));
  record(tag + ' no POST to the live quote script during the form walk', livePosts.length === 0, livePosts.join(', ') || 'no live posts');
  record(tag + ' pricing requests went to the fake mock', posts.some((url) => url.indexOf('8091') !== -1), posts.slice(0, 3).join(', '));

  await clickSel(page, '#request-quote');
  await page.waitForFunction(() => /Sent to Joel/.test(document.getElementById('confirm-stage').innerText) && /he'll confirm within 1 business day/.test(document.getElementById('confirm-stage').innerText), { timeout: 15000 });
  const sentText = await page.$eval('#confirm-stage', (el) => el.innerText);
  const itarLast = await fetch(QUOTE_MOCK + 'last').then((res) => res.json());
  record(tag + ' ITAR submit omits the CAD and confirms only after ok', /Sent to Joel/.test(sentText) && Array.isArray(itarLast.files) && itarLast.files.length === 0 && itarLast.itarCui === 'yes' && itarLast.test === true && itarLast.source === 'instant-quote-wizard', JSON.stringify({ files: itarLast.files, itar: itarLast.itarCui, test: itarLast.test }));

  // Round part is routed to review. CNC milling is the only process.
  await reset(page);
  await upload(page, path.join(FIXTURES, 'turned_bushing.step'));
  const bushingEstimate = await text(page, '#estimate-body');
  const bushingMeasures = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));
  record(tag + ' bushing routed to review', /hand quote/i.test(bushingEstimate) && /This part looks round, so it needs a hand quote/.test(bushingEstimate) && !/Joel will review/.test(bushingEstimate), bushingEstimate.slice(0, 220) + ' | ' + bushingMeasures.join(' | '));
  if (tag === 'desktop' || tag === 'mobile') await shot(page, tag + '_06_bushing_review.png');

  // Large part
  await reset(page);
  await upload(page, path.join(FIXTURES, 'large_plate.step'));
  body = await text(page, '#estimate-body');
  record(tag + ' large part manual envelope', /hand quote/i.test(body) && /larger than our machine can hold/.test(body) && !/VF-1/.test(body) && !/envelope/.test(body), body.slice(0, 180));
  if (tag === 'desktop') await shot(page, 'desktop_manual_large.png');

  // IGES optional
  await reset(page);
  await upload(page, path.join(FIXTURES, 'milled_block.igs'));
  const igesMeasures = await page.$$eval('#measure-list dd', (els) => els.map((el) => el.textContent));
  record(tag + ' IGES block parses', /2\.000/.test(igesMeasures[0]) && /1\.500/.test(igesMeasures[0]), igesMeasures.join(' | '));

  await reset(page);
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await waitEstimate(page);
  for (let i = 0; i < 5; i++) await clickNext(page);
  await fillContact(page);
  await clickSel(page, '#review-continue');
  await page.waitForSelector('#confirm-stage:not([hidden])');
  await clickSel(page, '#request-quote');
  await page.waitForFunction(() => {
    const sent = document.getElementById('sent-confirm');
    return sent && !sent.hidden && /Sent to Joel/.test(sent.innerText);
  }, { timeout: 15000 });
  const successLast = await fetch(QUOTE_MOCK + 'last').then((res) => res.json());
  record(tag + ' quote submit success', successLast.source === 'instant-quote-wizard' && successLast.test === true && successLast.phone === '603-555-0100' && successLast.files && successLast.files[0] && successLast.files[0].data && /\$/.test(successLast.estimateSummary) && /Qty 1:/.test(successLast.estimateSummary), successLast.fileName);

  await reset(page);
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await waitEstimate(page);
  for (let i = 0; i < 5; i++) await clickNext(page);
  await fillContact(page, { phone: '' });
  const phoneLabel = await text(page, 'label[for="contact-phone"]');
  await clickSel(page, '#review-continue');
  await page.waitForSelector('#confirm-stage:not([hidden])');
  await clickSel(page, '#request-quote');
  await page.waitForFunction(() => {
    const sent = document.getElementById('sent-confirm');
    return sent && !sent.hidden && /Sent to Joel/.test(sent.innerText);
  }, { timeout: 15000 });
  const noPhoneLast = await fetch(QUOTE_MOCK + 'last').then((res) => res.json());
  record(tag + ' quote submit without a phone', phoneLabel === 'Phone (optional)' && noPhoneLast.phone === '' && noPhoneLast.source === 'instant-quote-wizard', JSON.stringify({ phoneLabel, phone: noPhoneLast.phone }));

  const failPage = PAGE + '?pricing=' + encodeURIComponent(MOCK) + '&quote=' + encodeURIComponent(QUOTE_MOCK + '?fail=1') + '&test=1';
  await page.goto(failPage, { waitUntil: 'domcontentloaded' });
  await upload(page, path.join(FIXTURES, 'turned_bushing.step'));
  await waitEstimate(page);
  for (let i = 0; i < 5; i++) await clickNext(page);
  await fillContact(page);
  await clickSel(page, '#review-continue');
  await page.waitForSelector('#confirm-stage:not([hidden])');
  await clickSel(page, '#request-quote');
  await page.waitForFunction(() => !document.getElementById('submit-error').hidden, { timeout: 15000 });
  const failText = await page.$eval('#confirm-stage', (el) => el.innerText);
  const failLast = await fetch(QUOTE_MOCK + 'last').then((res) => res.json());
  record(tag + ' quote submit failure keeps the fallback', /could not be sent|Mock quote endpoint failed/.test(failText) && /Send to Joel with Request a Quote/.test(failText) && !/Sent to Joel —/.test(failText) && Array.isArray(failLast.manualReviewReasons), failText.slice(0, 220));

  const bigPath = '/tmp/large_clock.step';
  fs.writeFileSync(bigPath, fs.readFileSync(path.join(FIXTURES, 'clock_template.step'), 'utf8') + '\n' + ' '.repeat(16 * 1024 * 1024));
  await reset(page);
  await upload(page, bigPath);
  await waitEstimate(page);
  const largeWarning = "This file is over 15 MB. You'll still get an estimate, but we'll ask you to email the file when you send it.";
  const viewerWarning = await page.$eval('#size-warning', (el) => el.hidden ? '' : el.textContent);
  record(tag + ' large file warning after upload', viewerWarning === largeWarning, viewerWarning);
  for (let i = 0; i < 5; i++) await clickNext(page);
  await fillContact(page);
  await clickSel(page, '#review-continue');
  await page.waitForSelector('#confirm-stage:not([hidden])');
  const reviewWarning = await page.$eval('#review-size-warning', (el) => el.hidden ? '' : el.textContent);
  record(tag + ' large file warning on review', reviewWarning.includes(largeWarning) && reviewWarning.includes('joel@gatecityprecision.com'), reviewWarning);
  await clickSel(page, '#request-quote');
  await page.waitForFunction(() => !document.getElementById('submit-error').hidden, { timeout: 15000 });
  const bigText = await text(page, '#submit-error');
  record(tag + ' large file is rejected before a live submit', /15 MB/.test(bigText) && /email .* to joel@gatecityprecision\.com/.test(bigText), bigText);

  await reset(page);
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await waitEstimate(page);
  const fallback = await text(page, '#estimate-body');
  record(tag + ' configured endpoint does not show the mock notice', !/fake mock prices/.test(fallback) && !/mock/i.test(fallback), fallback.slice(0, 180));
  await page.evaluateOnNewDocument(() => {
    const apply = () => {
      if (window.GCP_QUOTE_SETTINGS) window.GCP_QUOTE_SETTINGS.PRICING_ENDPOINT = '';
    };
    apply();
    document.addEventListener('DOMContentLoaded', apply);
  });
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { window.GCP_QUOTE_SETTINGS.PRICING_ENDPOINT = ''; });
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await waitEstimate(page);
  const localhostMock = await text(page, '#estimate-body');
  record(tag + ' localhost empty endpoint can still use the mock', /per part/.test(localhostMock) && /fake mock prices/.test(localhostMock), localhostMock.slice(0, 180));


  for (const finish of ['bead-blast', 'anodize-clear', 'anodize-black']) {
    await page.$eval('input[name="finish"][value="' + finish + '"]', (el) => el.click());
    const finishBody = await text(page, '#estimate-body');
    record(tag + ' preview ' + finish + ' shows fake price and finish line', /per part/.test(finishBody) && /fake mock prices/.test(finishBody) && /\$[0-9]/.test(finishBody) && !/hand quote/i.test(finishBody) && !/Send for review/.test(finishBody), finishBody.slice(0, 180));
  }
  if (tag === 'desktop') await shot(page, 'desktop_preview_finish_price.png');

  await page.close();
}

async function runProductionHost(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 1 });
  const production = 'http://gatecityprecision.com:8080/quote/';
  await page.goto(production, { waitUntil: 'domcontentloaded' });
  const host = await page.evaluate(() => location.hostname);
  const mockLoaded = await page.evaluate(() => !!window.GCP_FAKE_PRICING || !!document.querySelector('script[src="mock-pricing.js"]'));
  record('production host is gatecityprecision.com', host === 'gatecityprecision.com', host);
  record('production host does not load the mock script', mockLoaded === false, String(mockLoaded));
  const productionCopy = await page.evaluate(() => ({
    bannerHidden: document.getElementById('draft-banner').hidden,
    text: document.body.innerText,
    title: document.title
  }));
  record(
    'production host hides draft and dry-run wording',
    productionCopy.bannerHidden && !/Draft/.test(productionCopy.text) && !/placeholder pricing/i.test(productionCopy.text) && !/dry-run/i.test(productionCopy.text) && !/draft/i.test(productionCopy.title),
    productionCopy.title + ' | banner hidden ' + productionCopy.bannerHidden
  );

  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await waitEstimate(page);
  const empty = await text(page, '#estimate-body');
  record(
    'production configured endpoint shows the live price and no mock',
    (await singlePriceCheck(page, '#estimate-body')).ok && !/mock/i.test(empty) && !/cycle time/i.test(empty) && !/Calculating/.test(empty),
    empty.slice(0, 220)
  );

  await page.goto(production, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    window.GCP_QUOTE_SETTINGS.PRICING_ENDPOINT = 'http://127.0.0.1:9/';
    window.GCP_QUOTE_SETTINGS.PRICING_TIMEOUT_MS = 1500;
  });
  await upload(page, path.join(FIXTURES, 'clock_template.step'));
  await waitEstimate(page);
  const failed = await text(page, '#estimate-body');
  const mockStillAbsent = await page.evaluate(() => !window.GCP_FAKE_PRICING);
  record(
    'production failing endpoint shows review with no price or mock',
    mockStillAbsent && /Price not available/.test(failed) && /could not be priced here/.test(failed) && !/Joel will review/.test(failed) && !/\$[0-9]/.test(failed) && !/mock/i.test(failed),
    failed.slice(0, 220)
  );
  await page.close();
}

(async () => {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  const mock = spawn(process.execPath, [path.join(__dirname, 'mock-pricing-server.js')], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const quoteMock = spawn(process.execPath, [path.join(__dirname, 'mock-quote-server.js')], {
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
  await new Promise((resolve, reject) => {
    const started = Date.now();
    quoteMock.stdout.on('data', () => resolve());
    quoteMock.on('error', reject);
    const timer = setInterval(() => {
      if (Date.now() - started > 4000) {
        clearInterval(timer);
        reject(new Error('fake quote mock did not start'));
      }
    }, 50);
    quoteMock.stdout.on('data', () => clearInterval(timer));
  });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--host-resolver-rules=MAP gatecityprecision.com 127.0.0.1, MAP www.gatecityprecision.com 127.0.0.1']
  });
  try {
    await runViewport(browser, 1440, 1100, 'desktop');
    await runViewport(browser, 390, 844, 'mobile');
    await runProductionHost(browser);
  } finally {
    await browser.close();
    mock.kill();
    quoteMock.kill();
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
