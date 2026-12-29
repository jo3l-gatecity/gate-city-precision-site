import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

(function () {
  'use strict';

  var config = window.GCP_QUOTE_SETTINGS;
  var cad = window.GCPCad;
  var estimateTimer = null;
  var estimateSeq = 0;
  var estimateAbort = null;
  var priceCache = {};
  var lastWarmAt = 0;
  var lastPricedHtml = '';
  var lastEstimate = {
    manual: true,
    reasons: [],
    messages: [],
    quantity: 1,
    current: null,
    breaks: []
  };

  var STEPS = ['material', 'tolerance', 'finish', 'addons', 'quantity', 'contact'];
  var STEP_LABELS = {
    material: 'Material',
    tolerance: 'Tolerance',
    finish: 'Finish',
    addons: 'Add-ons',
    quantity: 'Quantity',
    contact: 'Contact'
  };

  var state = {
    file: null,
    drawing: null,
    parseFailed: false,
    multiBody: false,
    parseError: '',
    measurements: null,
    process: 'milling',
    looksRound: false,
    materialId: 'al-6061',
    tolerance: 'standard',
    finish: 'as-machined',
    beadBlast: false,
    anodize: false,
    anodizeColor: '',
    dimensionalReport: false,
    firstArticle: false,
    certificateOfConformance: false,
    quantity: 1,
    leadTime: 'standard',
    itarCui: '',
    stepIndex: 0,
    occt: null
  };

  var els = {
    uploadStage: document.getElementById('upload-stage'),
    wizardStage: document.getElementById('wizard-stage'),
    confirmStage: document.getElementById('confirm-stage'),
    dropzone: document.getElementById('dropzone'),
    cadFile: document.getElementById('cad-file'),
    uploadError: document.getElementById('upload-error'),
    parseStatus: document.getElementById('parse-status'),
    fileLabel: document.getElementById('file-label'),
    measureList: document.getElementById('measure-list'),
    processReason: document.getElementById('process-reason'),
    materialChoices: document.getElementById('material-choices'),
    drawingField: document.getElementById('drawing-field'),
    drawingFile: document.getElementById('drawing-file'),
    drawingError: document.getElementById('drawing-error'),
    drawingOk: document.getElementById('drawing-ok'),
    quantity: document.getElementById('quantity'),
    qtyBreaks: document.getElementById('qty-breaks'),
    estimateBody: document.getElementById('estimate-body'),
    contactError: document.getElementById('contact-error'),
    itarBlock: document.getElementById('itar-block'),
    backStep: document.getElementById('back-step'),
    nextStep: document.getElementById('next-step'),
    sendReview: document.getElementById('send-review'),
    stepNav: document.getElementById('step-nav'),
    payloadView: document.getElementById('payload-view'),
    confirmSummary: document.getElementById('confirm-summary'),
    appsScriptNote: document.getElementById('apps-script-note'),
    canvas: document.getElementById('viewer')
  };

  var viewer = null;

  function ext(name) {
    var i = name.lastIndexOf('.');
    return i === -1 ? '' : name.slice(i + 1).toLowerCase();
  }

  function show(el) { el.hidden = false; }
  function hide(el) { el.hidden = true; el.textContent = ''; }

  function setError(el, message) {
    el.textContent = message;
    el.hidden = !message;
  }

  function money(n) {
    return '$' + Number(n).toFixed(2);
  }

  // Customers see one estimated price: the midpoint of the values returned by pricing.
  // The order total is that rounded per-part price times the quantity.
  function estimatedPrice(row, quantity) {
    var hasBounds = row.perPartLow != null && row.perPartHigh != null &&
      isFinite(Number(row.perPartLow)) && isFinite(Number(row.perPartHigh));
    var cents = hasBounds
      ? Math.round((Math.round(Number(row.perPartLow) * 100) + Math.round(Number(row.perPartHigh) * 100)) / 2)
      : Math.round(Number(row.perPart) * 100);
    var q = Number(quantity);
    var total = isFinite(q) && q > 0 ? Math.round(cents * q) / 100 : Number(row.orderTotal);
    return { each: cents / 100, total: total };
  }

  function isProductionHost() {
    var host = window.location.hostname;
    return host === 'gatecityprecision.com' || host === 'www.gatecityprecision.com';
  }

  function applyHostCopy() {
    var banner = document.getElementById('draft-banner');
    if (!banner) return;
    if (isProductionHost()) {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    document.title = 'Aluminum instant estimate draft | Gate City Precision';
    var robots = document.getElementById('robots-meta');
    if (robots) robots.setAttribute('content', 'noindex, nofollow');
  }

  var MULTI_BODY_MESSAGE = 'This file has more than one solid body. Please upload one part per file.';

  function renderMultiBody() {
    return renderEstimate({ multiBody: true, calculating: false, manual: false, reasons: [], messages: [], quantity: state.quantity, current: null, breaks: [] });
  }

  function customerReviewMessages(estimate) {
    var reasons = estimate.reasons || [];
    var joined = (estimate.messages || []).join(' ');
    var messages = [];
    if (reasons.indexOf('material_on_request') !== -1) {
      messages.push('This material is quoted on request. Continue and tell Joel which material you need in the notes.');
    }
    if (estimate.unavailable || reasons.indexOf('pricing_unavailable') !== -1) {
      messages.push('This part could not be priced here. Continue and send it to Joel with Request a Quote.');
    }
    if (state.parseFailed || reasons.indexOf('parse_failed') !== -1 || /could not be opened/i.test(joined)) {
      messages.push('The CAD file could not be opened, so this part needs a hand quote.');
    }
    if (state.tolerance === 'tight' || reasons.indexOf('tight_tolerance') !== -1) {
      messages.push('Tolerances tighter than ±0.005 in need a hand quote.');
    }
    if (state.looksRound || reasons.indexOf('looks_round') !== -1) {
      messages.push('This part looks round, so it needs a hand quote. Continue and send it to Joel with Request a Quote.');
    }
    if (reasons.indexOf('oversize') !== -1 || /larger than/i.test(joined)) {
      messages.push('This part is larger than our machine can hold, so it needs a hand quote.');
    }
    var sharpCorner = !!(state.measurements && state.measurements.sides && state.measurements.sides.sharpInternalCorner);
    if (reasons.indexOf('undercut') !== -1 && sharpCorner) {
      messages.push('This part has sharp inside corners that need special machining, so Joel will review it. Continue and send it to Joel with Request a Quote.');
    } else if (reasons.indexOf('undercut') !== -1) {
      var sides = state.measurements && state.measurements.sides;
      var curvedHoles = !!(sides && sides.curvedSurfaceHoles);
      var deepHoles = !!(sides && sides.deepAngledHoles);
      if (curvedHoles) {
        messages.push('This part has holes drilled into curved surfaces that need special setups, so Joel will review it. Continue and send it to Joel with Request a Quote.');
      }
      if (deepHoles) {
        messages.push('This part has deep features that need extra-long tooling, so Joel will review it. Continue and send it to Joel with Request a Quote.');
      }
      if (!curvedHoles && !deepHoles) {
        messages.push('This part has features that may not be reachable from the top, bottom or straight sides of a 3-axis mill, so Joel will review it. Continue and send it to Joel with Request a Quote.');
      }
    }
    if (reasons.indexOf('setups_over_4') !== -1) {
      messages.push('This part needs more than 4 setups on a 3-axis mill, so Joel will review it. Continue and send it to Joel with Request a Quote.');
    }
    if (reasons.indexOf('detection_failed') !== -1 && reasons.indexOf('undercut') === -1 && reasons.indexOf('setups_over_4') === -1) {
      messages.push('This part needs a quick review by Joel. Continue and send it to Joel with Request a Quote.');
    }
    if (!messages.length) {
      messages.push('This part needs a hand quote. Continue and send it to Joel with Request a Quote.');
    }
    return messages;
  }

  function looksLikeStep(text) {
    return /ISO-10303-21/i.test(text.slice(0, 200));
  }

  function looksLikeIges(text) {
    var start = text.slice(0, 80);
    return /S\s*1/.test(start) || /^.{72}S/.test(text.slice(0, 80));
  }

  function readHeader(file) {
    return file.slice(0, 256).text();
  }

  function applyFinish(finish) {
    state.finish = finish || 'as-machined';
    state.beadBlast = state.finish === 'bead-blast';
    state.anodize = state.finish === 'anodize-clear' || state.finish === 'anodize-black';
    state.anodizeColor = state.finish === 'anodize-clear' ? 'clear' : state.finish === 'anodize-black' ? 'black' : '';
  }

  function finishLabel() {
    if (state.finish === 'bead-blast') return 'Bead blast';
    if (state.finish === 'anodize-clear') return 'Type II anodize clear';
    if (state.finish === 'anodize-black') return 'Type II anodize black';
    return 'As-machined';
  }

  function currentOptions() {
    return {
      measurements: state.measurements,
      parseFailed: state.parseFailed,
      process: 'milling',
      looksRound: state.looksRound,
      materialId: state.materialId,
      tolerance: state.tolerance,
      beadBlast: state.beadBlast,
      anodize: state.anodize,
      anodizeColor: state.anodizeColor,
      dimensionalReport: state.dimensionalReport,
      firstArticle: state.firstArticle,
      certificateOfConformance: state.certificateOfConformance,
      quantity: state.quantity,
      leadTime: state.leadTime,
      itarCui: state.itarCui
    };
  }

  function renderChoices() {
    els.materialChoices.innerHTML = '';
    config.MATERIALS.filter(function (material) {
      return config.ENABLED_MATERIALS.indexOf(material.id) !== -1;
    }).concat(config.OTHER_MATERIAL ? [config.OTHER_MATERIAL] : []).forEach(function (material) {
      var label = document.createElement('label');
      label.className = 'choice';
      var input = document.createElement('input');
      input.type = 'radio';
      input.name = 'material';
      input.value = material.id;
      input.checked = material.id === state.materialId;
      input.addEventListener('change', function () {
        state.materialId = material.id;
        updateEstimate();
      });
      var span = document.createElement('span');
      span.textContent = material.label;
      label.appendChild(input);
      label.appendChild(span);
      els.materialChoices.appendChild(label);
    });

    els.qtyBreaks.innerHTML = '';
    config.QUANTITY_BREAKS.forEach(function (qty) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = String(qty);
      btn.setAttribute('aria-pressed', qty === state.quantity ? 'true' : 'false');
      btn.addEventListener('click', function () {
        state.quantity = qty;
        els.quantity.value = String(qty);
        updateEstimate();
        renderQtyPressed();
      });
      els.qtyBreaks.appendChild(btn);
    });

    els.stepNav.innerHTML = '';
    STEPS.forEach(function (step, index) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = (index + 1) + '. ' + STEP_LABELS[step];
      btn.addEventListener('click', function () { goToStep(index); });
      li.appendChild(btn);
      els.stepNav.appendChild(li);
    });
  }

  function renderQtyPressed() {
    Array.prototype.forEach.call(els.qtyBreaks.querySelectorAll('button'), function (btn) {
      btn.setAttribute('aria-pressed', Number(btn.textContent) === state.quantity ? 'true' : 'false');
    });
  }

  function renderMeasures() {
    els.measureList.innerHTML = '';
    if (state.multiBody) {
      var multiRow = document.createElement('div');
      multiRow.innerHTML = '<dt>CAD</dt><dd>' + MULTI_BODY_MESSAGE + '</dd>';
      els.measureList.appendChild(multiRow);
      els.processReason.textContent = MULTI_BODY_MESSAGE;
      return;
    }
    if (state.parseFailed || !state.measurements) {
      var fail = document.createElement('div');
      fail.innerHTML = '<dt>CAD</dt><dd>File did not open</dd>';
      els.measureList.appendChild(fail);
      els.processReason.textContent = 'The file could not be measured.';
      return;
    }
    var m = state.measurements;
    [
      ['Size', cad.formatIn(m.bboxIn[0]) + ' × ' + cad.formatIn(m.bboxIn[1]) + ' × ' + cad.formatIn(m.bboxIn[2]) + ' in'],
      ['Volume', cad.formatIn(m.volumeIn3, 3) + ' in³']
    ].forEach(function (row) {
      var wrap = document.createElement('div');
      var dt = document.createElement('dt');
      dt.textContent = row[0];
      var dd = document.createElement('dd');
      dd.textContent = row[1];
      wrap.appendChild(dt);
      wrap.appendChild(dd);
      els.measureList.appendChild(wrap);
    });
  }

  function isPreviewHost() {
    var host = window.location.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === 'apps.grok.bot' || /\.apps\.grok\.bot$/.test(host);
  }

  function quoteEndpoint() {
    var endpoint = config.QUOTE_ENDPOINT || '';
    var host = window.location.hostname;
    if ((host === 'localhost' || host === '127.0.0.1') && window.location.search) {
      var params = new URLSearchParams(window.location.search);
      if (params.get('quote')) endpoint = params.get('quote');
    }
    return endpoint;
  }

  function isTestSubmit() {
    return new URLSearchParams(window.location.search).get('test') === '1';
  }

  function pricingEndpoint() {
    var endpoint = config.PRICING_ENDPOINT || '';
    var host = window.location.hostname;
    if ((host === 'localhost' || host === '127.0.0.1') && window.location.search) {
      var params = new URLSearchParams(window.location.search);
      if (params.get('pricing')) endpoint = params.get('pricing');
    }
    return endpoint;
  }

  function fallbackEstimate(message) {
    return {
      manual: true,
      unavailable: true,
      reasons: ['pricing_unavailable'],
      messages: [message || 'This part could not be priced here. Continue and send it to Joel with Request a Quote.'],
      quantity: state.quantity,
      current: null,
      breaks: []
    };
  }

  function loadPreviewMock() {
    var host = window.location.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') return Promise.resolve(false);
    if (window.GCP_FAKE_PRICING) return Promise.resolve(true);
    return new Promise(function (resolve) {
      var script = document.createElement('script');
      script.src = 'mock-pricing.js';
      script.onload = function () { resolve(!!window.GCP_FAKE_PRICING); };
      script.onerror = function () { resolve(false); };
      document.head.appendChild(script);
    });
  }

  function renderEstimate(estimate) {
    lastEstimate = estimate;
    var html = '';
    if (estimate.calculating) {
      html += '<div class="calculating" role="status"><span class="spinner" aria-hidden="true"></span> Calculating your price…</div>';
      if (lastPricedHtml) html += '<div class="stale-price" aria-hidden="true">' + lastPricedHtml + '</div>';
    } else if (estimate.multiBody) {
      html += '<div class="manual-box" id="multi-body-message"><strong>' + MULTI_BODY_MESSAGE + '</strong>';
      html += '<p>Or send it to Joel with <a href="../index.html?quote=1">Request a Quote</a>.</p></div>';
    } else if (estimate.manual) {
      var messages = customerReviewMessages(estimate);
      html += '<div class="manual-box"><strong>' + (estimate.unavailable ? 'Price not available' : 'This part needs a hand quote') + '</strong><ul>';
      messages.forEach(function (text) {
        html += '<li>' + text + '</li>';
      });
      html += '</ul></div>';
    } else if (estimate.current) {
      var cur = estimate.current;
      var price = estimatedPrice(cur, estimate.quantity);
      html += '<p class="lead-line">Estimated price</p>';
      html += '<p class="price-range">' + money(price.each) + ' per part</p>';
      html += '<p class="price-each">' + money(price.total) + ' total for ' + estimate.quantity + '</p>';
      html += '<p class="lead-line">Ships about ' + estimate.leadTimeDays + ' business days after approval.</p>';
      if (estimate.mock && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
        html += '<p class="lead-line">Preview is using fake mock prices. These are not shop prices.</p>';
      }
      if (state.measurements && state.measurements.has_3d_surfacing) {
        html += '<p class="lead-line">Curved 3D surfaces found. These need extra programming and slower finishing passes, which are included in this price.</p>';
      }
      if (state.measurements && state.measurements.sides && state.measurements.sides.sharpInsideCorners) {
        html += '<p class="lead-line">Some inside corners are drawn sharp; standard machining leaves a small radius unless noted.</p>';
      }
      html += '<ul class="breakdown-list">';
      (cur.finishLines || []).forEach(function (line) {
        html += '<li>' + line.label + ': ' + money(line.cost) + ', +' + line.extraLeadDays + ' days</li>';
      });
      (cur.addonLines || []).forEach(function (line) {
        html += '<li>' + line.label + ': ' + money(line.cost) + ', +' + line.extraLeadDays + ' days</li>';
      });
      html += '</ul>';
      html += '<table class="break-table"><thead><tr><th>Qty</th><th>Each</th><th>Total</th></tr></thead><tbody>';
      estimate.breaks.forEach(function (row) {
        var breakPrice = estimatedPrice(row, row.quantity);
        html += '<tr><td>' + row.quantity + '</td><td>' + money(breakPrice.each) + '</td><td>' + money(breakPrice.total) + '</td></tr>';
      });
      html += '</tbody></table>';
    } else {
      html += '<p>Upload a part to see an estimate.</p>';
    }
    els.estimateBody.innerHTML = html;
    if (!estimate.calculating && estimate.current) lastPricedHtml = html;
    renderQtyPressed();
    return estimate;
  }

  function warmPricing(force) {
    var endpoint = config.PRICING_ENDPOINT || '';
    if (!endpoint) return;
    if (!force && lastWarmAt && Date.now() - lastWarmAt < 5 * 60 * 1000) return;
    lastWarmAt = Date.now();
    fetch(endpoint, { method: 'GET' }).catch(function () {});
  }

  function priceCacheKey(payload) {
    return JSON.stringify(payload);
  }

  // Side-detection fields for the pricing request. Nothing here is shown to the customer.
  function sideDetectionFields(measurements) {
    var sides = measurements && measurements.sides;
    if (!sides || !(sides.machinedSideCount >= 1)) return null;
    return {
      machinedSideCount: sides.machinedSideCount,
      setupsOver4: !!sides.setupsOver4,
      hasUndercut: !!sides.hasUndercut,
      detectionUncertain: !!sides.detectionUncertain,
      angledHoleGroups: sides.angledHoleGroups || 0
    };
  }

  function timingMeasurementFields(measurements) {
    var t = measurements && measurements.timing;
    if (!t || !Array.isArray(t.holes)) return null;
    function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
    // Measurements only; the private pricing service decides whether the part is a plate.
    return {
      holes: t.holes.slice(0, 500).map(function (h) {
        return {
          diameterIn: num(h.diameterIn),
          depthIn: num(h.depthIn),
          through: !!h.through,
          axis: Array.isArray(h.axis) ? h.axis.map(Number) : null
        };
      }),
      minFeatureWidthIn: num(t.minFeatureWidthIn),
      minInsideCornerRadiusIn: num(t.minInsideCornerRadiusIn),
      wallAreaIn2: num(t.wallAreaIn2),
      wallHeightIn: num(t.wallHeightIn),
      floorAreaIn2: num(t.floorAreaIn2),
      edgeLengthIn: num(t.edgeLengthIn),
      nonHoleFaceCount: num(t.nonHoleFaceCount),
      plate: t.plate ? {
        thicknessAxis: t.plate.thicknessAxis || null,
        thicknessRatio: num(t.plate.thicknessRatio),
        stockFacesPlanar: !!t.plate.stockFacesPlanar,
        stockFaceAreaIn2: num(t.plate.stockFaceAreaIn2),
        interiorFloorAreaIn2: num(t.plate.interiorFloorAreaIn2),
        outerProfileLengthIn: num(t.plate.outerProfileLengthIn)
      } : null
    };
  }

  function pricingRequestBody() {
    var options = currentOptions();
    var body = {
      measurements: options.measurements ? {
        bboxIn: options.measurements.bboxIn,
        volumeIn3: options.measurements.volumeIn3,
        surfaceAreaIn2: options.measurements.surfaceAreaIn2,
        faceCount: options.measurements.faceCount
      } : null,
      rawFaceCount: options.measurements && options.measurements.rawFaceCount != null ? options.measurements.rawFaceCount : null,
      parseFailed: !!options.parseFailed,
      looksRound: !!options.looksRound,
      looks_round: !!options.looksRound,
      has_3d_surfacing: !!(options.measurements && options.measurements.has_3d_surfacing),
      freeform_area_in2: options.measurements ? Number(options.measurements.freeform_area_in2.toFixed(4)) : 0,
      freeform_area_pct: options.measurements ? Number(options.measurements.freeform_area_pct.toFixed(2)) : 0,
      planar_area_in2: options.measurements ? Number(options.measurements.planar_area_in2.toFixed(4)) : 0,
      wall_area_in2: options.measurements ? Number(options.measurements.wall_area_in2.toFixed(4)) : 0,
      planar_faces: options.measurements ? options.measurements.planar_faces : 0,
      wall_faces: options.measurements ? options.measurements.wall_faces : 0,
      freeform_faces: options.measurements ? options.measurements.freeform_faces : 0,
      process: 'milling',
      materialId: options.materialId,
      tolerance: options.tolerance,
      beadBlast: !!options.beadBlast,
      anodize: !!options.anodize,
      anodizeColor: options.anodizeColor || '',
      dimensionalReport: !!options.dimensionalReport,
      firstArticle: !!options.firstArticle,
      certificateOfConformance: !!options.certificateOfConformance,
      quantity: options.quantity,
      leadTime: options.leadTime,
      itarCui: options.itarCui || ''
    };
    // Optional geometry for machine-time estimates on the private pricing service.
    // Measurements only. Older pricing versions ignore fields they do not know.
    var timing = timingMeasurementFields(options.measurements);
    if (timing && !options.parseFailed) body.timingMeasurements = timing;
    var sides = sideDetectionFields(options.measurements);
    if (sides && sides.detectionFailed && !options.parseFailed) {
      body.detectionFailed = true;
    } else if (sides && !options.parseFailed) {
      body.machinedSideCount = sides.machinedSideCount;
      body.setupsOver4 = sides.setupsOver4;
      body.hasUndercut = sides.hasUndercut;
      body.detectionUncertain = sides.detectionUncertain;
      body.angledHoleGroups = sides.angledHoleGroups || 0;
    }
    return body;
  }

  function normalizePricingResponse(data) {
    if (!data || data.ok === false) {
      return fallbackEstimate(data && data.messages && data.messages[0]);
    }
    return {
      manual: !!data.manual,
      reasons: data.reasons || [],
      messages: data.messages || [],
      quantity: data.quantity || state.quantity,
      leadTimeDays: data.leadTimeDays,
      cycleTimeMin: data.mock ? null : data.cycleTimeMin,
      operationCount: data.mock ? null : data.operationCount,
      setupCount: data.mock ? null : data.setupCount,
      mock: !!data.mock && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'),
      breaks: data.breaks || [],
      current: data.manual ? null : {
        perPartLow: data.perPartLow,
        perPartHigh: data.perPartHigh,
        perPart: data.perPart,
        orderTotal: data.orderTotal,
        finishLines: data.finishLines || [],
        addonLines: data.addonLines || []
      }
    };
  }

  // Only enabled materials get an instant price. Everything else goes to manual review.
  function manualMaterialEstimate() {
    if (config.ENABLED_MATERIALS.indexOf(state.materialId) !== -1) return null;
    if (estimateTimer) clearTimeout(estimateTimer);
    estimateTimer = null;
    estimateSeq += 1;
    if (estimateAbort) estimateAbort.abort();
    estimateAbort = null;
    lastPricedHtml = '';
    return renderEstimate({
      manual: true,
      reasons: ['material_on_request'],
      messages: [],
      quantity: state.quantity,
      current: null,
      breaks: []
    });
  }

  function requestEstimate() {
    if (state.multiBody) return Promise.resolve(renderMultiBody());
    var manualMaterial = manualMaterialEstimate();
    if (manualMaterial) return Promise.resolve(manualMaterial);
    var seq = ++estimateSeq;
    var payload = pricingRequestBody();
    var cacheKey = priceCacheKey(payload);
    if (priceCache[cacheKey]) {
      if (estimateAbort) estimateAbort.abort();
      estimateAbort = null;
      return Promise.resolve(renderEstimate(priceCache[cacheKey]));
    }
    if (estimateAbort) estimateAbort.abort();
    var endpoint = pricingEndpoint();
    if (!endpoint) {
      var host = window.location.hostname;
      if (host !== 'localhost' && host !== '127.0.0.1') {
        return Promise.resolve(renderEstimate(fallbackEstimate()));
      }
      return loadPreviewMock().then(function (ready) {
        if (seq !== estimateSeq) return lastEstimate;
        if (!ready) return renderEstimate(fallbackEstimate());
        var mockEstimate = normalizePricingResponse(window.GCP_FAKE_PRICING.fakePrice(payload));
        priceCache[cacheKey] = mockEstimate;
        return renderEstimate(mockEstimate);
      });
    }
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    estimateAbort = controller;
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, config.PRICING_TIMEOUT_MS || 15000);
    return fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      if (!response.ok) throw new Error('Pricing request failed');
      return response.json();
    }).then(function (data) {
      if (seq !== estimateSeq) return lastEstimate;
      var estimate = normalizePricingResponse(data);
      if (!estimate.unavailable) priceCache[cacheKey] = estimate;
      return renderEstimate(estimate);
    }).catch(function () {
      if (seq !== estimateSeq) return lastEstimate;
      return renderEstimate(fallbackEstimate());
    }).then(function (estimate) {
      clearTimeout(timer);
      if (estimateAbort === controller) estimateAbort = null;
      return estimate;
    });
  }

  function updateEstimate() {
    if (state.multiBody) return renderMultiBody();
    var manualMaterial = manualMaterialEstimate();
    if (manualMaterial) return manualMaterial;
    var payload = pricingRequestBody();
    var cached = priceCache[priceCacheKey(payload)];
    if (cached) {
      if (estimateTimer) clearTimeout(estimateTimer);
      estimateTimer = null;
      estimateSeq += 1;
      if (estimateAbort) estimateAbort.abort();
      estimateAbort = null;
      return renderEstimate(cached);
    }
    renderEstimate({ calculating: true, manual: false, reasons: [], messages: [], quantity: state.quantity, current: null, breaks: [] });
    if (estimateTimer) clearTimeout(estimateTimer);
    estimateTimer = setTimeout(function () {
      requestEstimate();
    }, config.PRICING_DEBOUNCE_MS || 400);
    return lastEstimate;
  }

  function waitForEstimate() {
    if (estimateTimer) {
      clearTimeout(estimateTimer);
      estimateTimer = null;
    }
    return requestEstimate();
  }

  function goToStep(index) {
    state.stepIndex = Math.max(0, Math.min(STEPS.length - 1, index));
    STEPS.forEach(function (step, i) {
      var panel = document.querySelector('[data-step="' + step + '"]');
      panel.hidden = i !== state.stepIndex;
    });
    Array.prototype.forEach.call(els.stepNav.querySelectorAll('button'), function (btn, i) {
      if (i === state.stepIndex) btn.setAttribute('aria-current', 'step');
      else btn.removeAttribute('aria-current');
    });
    els.backStep.hidden = state.stepIndex === 0;
    els.nextStep.hidden = state.stepIndex === STEPS.length - 1;
    els.sendReview.hidden = state.stepIndex !== STEPS.length - 1;
  }

  function needsDrawing() {
    return state.dimensionalReport || state.firstArticle;
  }

  function validateStep() {
    if (STEPS[state.stepIndex] === 'addons' && needsDrawing() && !state.drawing) {
      setError(els.drawingError, 'Attach a drawing PDF for the dimensional inspection report or FAI.');
      return false;
    }
    if (STEPS[state.stepIndex] === 'quantity') {
      var qty = parseInt(els.quantity.value, 10);
      if (!qty || qty < 1 || qty > 100000) {
        els.quantity.setAttribute('aria-invalid', 'true');
        return false;
      }
      els.quantity.removeAttribute('aria-invalid');
      state.quantity = qty;
    }
    return true;
  }

  function validateContact() {
    var name = document.getElementById('contact-name');
    var company = document.getElementById('contact-company');
    var email = document.getElementById('contact-email');
    var phone = document.getElementById('contact-phone');
    var problems = [];
    [name, company, email, phone].forEach(function (el) { el.removeAttribute('aria-invalid'); });
    if (!name.value.trim()) problems.push(name);
    if (!company.value.trim()) problems.push(company);
    if (!email.value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) problems.push(email);
    var itar = document.querySelector('input[name="itarCui"]:checked');
    if (!itar) {
      setError(els.contactError, 'Please fill in name, company, a valid email, and whether the part is ITAR or CUI controlled.');
      problems.forEach(function (el) { el.setAttribute('aria-invalid', 'true'); });
      if (problems[0]) problems[0].focus();
      return false;
    }
    if (problems.length) {
      problems.forEach(function (el) { el.setAttribute('aria-invalid', 'true'); });
      setError(els.contactError, 'Please fill in name, company, a valid email, and whether the part is ITAR or CUI controlled.');
      problems[0].focus();
      return false;
    }
    hide(els.contactError);
    state.itarCui = itar.value;
    return true;
  }

  function ensureViewer() {
    if (viewer) return viewer;
    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: true, alpha: false });
    } catch (err) {
      viewer = { failed: true };
      return viewer;
    }
    if (!renderer.getContext()) {
      viewer = { failed: true };
      return viewer;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0e12);
    var camera = new THREE.PerspectiveCamera(45, 1, 0.01, 5000);
    var controls = new OrbitControls(camera, els.canvas);
    controls.enableDamping = true;
    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    var key = new THREE.DirectionalLight(0xfff1d6, 1.05);
    key.position.set(4, 6, 8);
    scene.add(key);
    var fill = new THREE.DirectionalLight(0x9bb4c8, 0.45);
    fill.position.set(-6, -2, -4);
    scene.add(fill);
    var group = new THREE.Group();
    scene.add(group);

    function resize() {
      var width = els.canvas.clientWidth || 320;
      var height = els.canvas.clientHeight || 280;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }

    function tick() {
      controls.update();
      renderer.render(scene, camera);
      viewer.frame = requestAnimationFrame(tick);
    }

    viewer = {
      renderer: renderer,
      scene: scene,
      camera: camera,
      controls: controls,
      group: group,
      resize: resize,
      frame: 0
    };
    window.addEventListener('resize', resize);
    resize();
    tick();
    return viewer;
  }

  function clearViewer() {
    if (!viewer || viewer.failed) return;
    while (viewer.group.children.length) {
      var child = viewer.group.children.pop();
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
  }

  function showMeshes(meshes, measurements) {
    var view = ensureViewer();
    if (view.failed) {
      els.canvas.setAttribute('aria-label', '3D preview is unavailable in this browser. Measurements are still shown.');
      return;
    }
    clearViewer();
    meshes.forEach(function (mesh) {
      var geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.attributes.position.array, 3));
      if (mesh.attributes.normal) {
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.attributes.normal.array, 3));
      } else {
        geometry.computeVertexNormals();
      }
      geometry.setIndex(mesh.index.array);
      var material = new THREE.MeshStandardMaterial({
        color: 0xb7c2cb,
        metalness: 0.35,
        roughness: 0.45
      });
      view.group.add(new THREE.Mesh(geometry, material));
      var ranges = mesh._freeformRanges || [];
      if (ranges.length && measurements.has_3d_surfacing) {
        var freeIndex = [];
        ranges.forEach(function (range) {
          for (var t = range.first; t <= range.last; t++) {
            freeIndex.push(mesh.index.array[t * 3], mesh.index.array[t * 3 + 1], mesh.index.array[t * 3 + 2]);
          }
        });
        var freeGeometry = new THREE.BufferGeometry();
        freeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.attributes.position.array, 3));
        if (mesh.attributes.normal) {
          freeGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.attributes.normal.array, 3));
        } else {
          freeGeometry.computeVertexNormals();
        }
        freeGeometry.setIndex(freeIndex);
        var freeMaterial = new THREE.MeshStandardMaterial({
          color: 0xf0c27a,
          metalness: 0.2,
          roughness: 0.4,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        });
        view.group.add(new THREE.Mesh(freeGeometry, freeMaterial));
      }
    });
    var size = Math.max(measurements.bboxIn[0], measurements.bboxIn[1], measurements.bboxIn[2], 0.5);
    var center = [
      (measurements.min[0] + measurements.max[0]) / 2,
      (measurements.min[1] + measurements.max[1]) / 2,
      (measurements.min[2] + measurements.max[2]) / 2
    ];
    view.group.position.set(-center[0], -center[1], -center[2]);
    view.camera.position.set(size * 1.6, size * 1.2, size * 1.8);
    view.controls.target.set(0, 0, 0);
    view.controls.update();
    view.resize();
  }

  async function loadOcct() {
    if (state.occt) return state.occt;
    if (typeof occtimportjs !== 'function') {
      throw new Error('CAD reader failed to load.');
    }
    state.occt = await occtimportjs({
      locateFile: function (path) { return 'vendor/' + path; }
    });
    return state.occt;
  }

  async function parseCad(file) {
    var occt = await loadOcct();
    var buffer = new Uint8Array(await file.arrayBuffer());
    var params = {
      linearUnit: 'inch',
      linearDeflectionType: 'absolute_value',
      linearDeflection: 0.0005,
      angularDeflection: 0.3
    };
    var kind = ext(file.name);
    var result = (kind === 'iges' || kind === 'igs')
      ? occt.ReadIgesFile(buffer, params)
      : occt.ReadStepFile(buffer, params);
    if (!result || !result.success || !result.meshes || !result.meshes.length) {
      throw new Error('The CAD file could not be opened.');
    }
    // Drop surface, sheet, and reference bodies, then count solid bodies.
    var bodies = cad.findSolidBodies(result.meshes);
    if (!bodies.solidCount) {
      throw new Error('The CAD file could not be opened.');
    }
    if (bodies.solidCount > 1) {
      var multi = new Error(MULTI_BODY_MESSAGE);
      multi.multiBody = true;
      throw multi;
    }
    // Price and preview only the one solid body.
    result.meshes = bodies.solids;
    return result;
  }

  function resetToUpload() {
    state.file = null;
    state.drawing = null;
    state.parseFailed = false;
    state.multiBody = false;
    state.measurements = null;
    lastPricedHtml = '';
    estimateSeq += 1;
    state.itarCui = '';
    els.cadFile.value = '';
    els.drawingFile.value = '';
    hide(els.uploadError);
    hide(els.parseStatus);
    els.uploadStage.hidden = false;
    els.wizardStage.hidden = true;
    els.confirmStage.hidden = true;
    clearViewer();
  }

  async function handleCadFile(file) {
    setError(els.uploadError, '');
    if (!file) return;
    var kind = ext(file.name);
    if (config.ALLOWED_CAD_EXT.indexOf(kind) === -1) {
      setError(els.uploadError, 'Please export your part as a STEP (.step/.stp) file and upload that.');
      return;
    }
    if (file.size > config.MAX_CAD_BYTES) {
      setError(els.uploadError, '"' + file.name + '" is over the 50 MB limit.');
      return;
    }
    if (file.size < 32) {
      setError(els.uploadError, '"' + file.name + '" is too small to be a CAD file.');
      return;
    }
    var header = await readHeader(file);
    if ((kind === 'step' || kind === 'stp') && !looksLikeStep(header)) {
      setError(els.uploadError, '"' + file.name + '" does not look like a STEP file. The contents are not ISO-10303-21.');
      return;
    }
    if ((kind === 'iges' || kind === 'igs') && !looksLikeIges(header) && header.indexOf('S      1') === -1) {
      // IGES headers vary; still try to parse, but reject obvious non-IGES binaries such as JPEG.
      if (header.charCodeAt(0) === 0xff || header.indexOf('%PDF') === 0 || header.indexOf('ISO-10303') === -1 && /[^\x09\x0a\x0d\x20-\x7e]/.test(header)) {
        setError(els.uploadError, '"' + file.name + '" does not look like an IGES file.');
        return;
      }
    }

    state.file = file;
    state.measurements = null;
    state.parseFailed = false;
    state.multiBody = false;
    lastPricedHtml = '';
    estimateSeq += 1;
    if (estimateAbort) estimateAbort.abort();
    warmPricing(false);
    els.parseStatus.hidden = false;
    els.parseStatus.textContent = 'Opening ' + file.name + '…';

    try {
      var result = await parseCad(file);
      var measurements = cad.measureMeshes(result.meshes);
      var suggestion = cad.roundPartCheck(measurements);
      state.parseFailed = false;
      state.multiBody = false;
      state.parseError = '';
      state.measurements = measurements;
      state.looksRound = !!suggestion.isRound;
      state.process = 'milling';
      els.processReason.textContent = suggestion.isRound
        ? 'This part looks round, so it needs a hand quote. Continue and send it to Joel with Request a Quote.'
        : '';
      els.fileLabel.textContent = file.name;
      renderMeasures();
      showMeshes(result.meshes, measurements);
      els.uploadStage.hidden = true;
      els.wizardStage.hidden = false;
      els.confirmStage.hidden = true;
      goToStep(0);
      renderEstimate({ calculating: true, manual: false, reasons: [], messages: [], quantity: state.quantity, current: null, breaks: [] });
      requestEstimate();
      hide(els.parseStatus);
    } catch (err) {
      state.multiBody = !!(err && err.multiBody);
      state.parseFailed = !state.multiBody;
      state.parseError = err && err.message ? err.message : 'The CAD file could not be opened.';
      state.measurements = null;
      state.looksRound = false;
      els.fileLabel.textContent = file.name;
      renderMeasures();
      clearViewer();
      els.processReason.textContent = state.parseError;
      els.uploadStage.hidden = true;
      els.wizardStage.hidden = false;
      goToStep(0);
      updateEstimate();
      if (state.multiBody) {
        renderMeasures();
        els.processReason.textContent = MULTI_BODY_MESSAGE;
        hide(els.parseStatus);
        return;
      }
      els.parseStatus.hidden = false;
      els.parseStatus.textContent = state.parseError + ' You can still send the file for a hand quote.';
    }
  }

  function buildPayload(estimate) {
    var itarYes = state.itarCui === 'yes';
    var material = config.MATERIALS.concat(config.OTHER_MATERIAL || []).filter(function (m) { return m.id === state.materialId; })[0];
    var files = [];
    if (!itarYes && state.file) {
      files.push({
        name: state.file.name,
        mimeType: state.file.type || 'application/octet-stream',
        sizeBytes: state.file.size,
        role: 'cad',
        dataOmittedInDryRun: true
      });
    }
    if (!itarYes && state.drawing) {
      files.push({
        name: state.drawing.name,
        mimeType: state.drawing.type || 'application/pdf',
        sizeBytes: state.drawing.size,
        role: 'drawing',
        dataOmittedInDryRun: true
      });
    }
    var bbox = state.measurements ? state.measurements.bboxIn : [null, null, null];
    var current = estimate.current || null;
    return {
      source: 'instant-quote-wizard-draft',
      dryRun: config.ENABLE_SUBMIT !== true,
      enableSubmit: config.ENABLE_SUBMIT === true,
      name: document.getElementById('contact-name').value.trim(),
      company: document.getElementById('contact-company').value.trim(),
      email: document.getElementById('contact-email').value.trim(),
      phone: document.getElementById('contact-phone').value.trim(),
      notes: document.getElementById('contact-notes').value.trim(),
      page: window.location.href,
      fileName: !itarYes && state.file ? state.file.name : '',
      parseFailed: state.parseFailed,
      bboxXIn: bbox[0] == null ? null : Number(bbox[0].toFixed(4)),
      bboxYIn: bbox[1] == null ? null : Number(bbox[1].toFixed(4)),
      bboxZIn: bbox[2] == null ? null : Number(bbox[2].toFixed(4)),
      volumeIn3: state.measurements ? Number(state.measurements.volumeIn3.toFixed(4)) : null,
      surfaceAreaIn2: state.measurements ? Number(state.measurements.surfaceAreaIn2.toFixed(4)) : null,
      faceCount: state.measurements ? state.measurements.faceCount : null,
      rawFaceCount: state.measurements && state.measurements.rawFaceCount != null ? state.measurements.rawFaceCount : null,
      has_3d_surfacing: !!(state.measurements && state.measurements.has_3d_surfacing),
      freeform_area_in2: state.measurements ? Number(state.measurements.freeform_area_in2.toFixed(4)) : null,
      freeform_area_pct: state.measurements ? Number(state.measurements.freeform_area_pct.toFixed(2)) : null,
      planar_area_in2: state.measurements ? Number(state.measurements.planar_area_in2.toFixed(4)) : null,
      wall_area_in2: state.measurements ? Number(state.measurements.wall_area_in2.toFixed(4)) : null,
      planar_faces: state.measurements ? state.measurements.planar_faces : null,
      wall_faces: state.measurements ? state.measurements.wall_faces : null,
      freeform_faces: state.measurements ? state.measurements.freeform_faces : null,
      looks_round: !!state.looksRound,
      process: 'milling',
      estimatedOperationCount: estimate.operationCount || null,
      estimatedSetupCount: estimate.setupCount || null,
      estimatedCycleTimeMin: estimate.cycleTimeMin == null ? null : Number(estimate.cycleTimeMin.toFixed(2)),
      material: material ? material.label : '',
      materialId: state.materialId,
      tolerance: state.tolerance,
      finish: finishLabel(),
      beadBlast: !!state.beadBlast,
      anodize: !!state.anodize,
      anodizeColor: state.anodize ? state.anodizeColor : '',
      dimensionalReport: !!state.dimensionalReport,
      firstArticle: !!state.firstArticle,
      certificateOfConformance: !!state.certificateOfConformance,
      quantity: state.quantity,
      leadTime: state.leadTime,
      itarCui: state.itarCui,
      itar_cui: state.itarCui === 'yes',
      manualReviewReasons: estimate.reasons.slice(),
      estimateLowUsd: current ? current.perPartLow : null,
      estimateHighUsd: current ? current.perPartHigh : null,
      estimateEachUsd: current ? current.perPart : null,
      estimateOrderUsd: current ? current.orderTotal : null,
      description: (!itarYes && state.file ? state.file.name : 'CAD file') + ' · milling',
      delivery: state.leadTime === 'rush' ? 'Rush' : 'Standard lead time',
      deliveryDate: '',
      website: '',
      fileNames: files.map(function (f) { return f.name; }),
      files: files
    };
  }

  function addonSummary() {
    var addons = [];
    if (state.certificateOfConformance) addons.push('Certificate of Conformance');
    if (state.dimensionalReport) addons.push('Dimensional inspection report');
    if (state.firstArticle) addons.push('AS9102 First Article');
    return addons.length ? addons.join(', ') : 'None';
  }

  function estimateSummaryText(estimate) {
    var lines = [
      'Gate City Precision estimate',
      'Part file: ' + (state.file ? state.file.name : 'Not attached'),
      'Material: ' + ((config.MATERIALS.concat(config.OTHER_MATERIAL || []).filter(function (m) { return m.id === state.materialId; })[0] || {}).label || state.materialId),
      'Quantity: ' + state.quantity,
      'Finish: ' + finishLabel(),
      'Add-ons: ' + addonSummary()
    ];
    if (estimate && estimate.current && !estimate.manual) {
      var price = estimatedPrice(estimate.current, state.quantity);
      lines.push('Estimated price: ' + money(price.each) + ' per part');
      lines.push('Estimated total: ' + money(price.total) + ' for ' + state.quantity);
      lines.push('Lead time: ships about ' + estimate.leadTimeDays + ' business days after approval');
      (estimate.current.finishLines || []).forEach(function (line) {
        lines.push(line.label + ': ' + money(line.cost) + ', +' + line.extraLeadDays + ' days');
      });
      (estimate.current.addonLines || []).forEach(function (line) {
        lines.push(line.label + ': ' + money(line.cost) + ', +' + line.extraLeadDays + ' days');
      });
      (estimate.breaks || []).forEach(function (row) {
        var breakPrice = estimatedPrice(row, row.quantity);
        lines.push('Qty ' + row.quantity + ': ' + money(breakPrice.each) + ' each, ' + money(breakPrice.total) + ' total');
      });
    } else {
      lines.push('Estimated price: needs a hand quote');
      customerReviewMessages(estimate || lastEstimate).forEach(function (text) {
        lines.push(text);
      });
      lines.push('Lead time: Joel confirms timing after he receives the request');
    }
    if (state.itarCui === 'yes') {
      lines.push('ITAR/CUI: yes. Do not upload the controlled CAD file.');
    }
    if (state.itarCui === 'no' && document.getElementById('contact-notes').value.trim()) {
      lines.push('Notes: ' + document.getElementById('contact-notes').value.trim());
    }
    return lines.join('\n');
  }

  function showConfirmation(payload, estimate) {
    var summary = estimateSummaryText(estimate);
    els.uploadStage.hidden = true;
    els.wizardStage.hidden = true;
    els.confirmStage.hidden = false;
    document.getElementById('estimate-summary').textContent = summary;
    document.getElementById('copy-status').hidden = true;
    document.getElementById('submit-error').hidden = true;
    document.getElementById('sent-confirm').hidden = true;
    document.getElementById('request-quote').hidden = config.ENABLE_SUBMIT !== true;
    document.getElementById('request-quote').disabled = false;
    var otherMaterial = !!(estimate && estimate.reasons && estimate.reasons.indexOf('material_on_request') !== -1);
    document.getElementById('confirm-heading').textContent = otherMaterial ? 'Send for review' : 'Estimate ready';
    document.getElementById('request-quote').textContent = otherMaterial ? 'Send for review' : 'Request this quote';
    document.getElementById('handoff-note').textContent = state.itarCui === 'yes'
      ? 'Do not upload the controlled CAD file. Paste your estimate, and email or call Joel if he needs the file.'
      : 'Attach your CAD file and paste your estimate so Joel can confirm the price within 1 business day.';
    els.payloadView.textContent = JSON.stringify(payload, null, 2);
    els.appsScriptNote.textContent = '';
    try {
      sessionStorage.setItem('gcpQuoteHandoff', JSON.stringify({
        summary: summary,
        name: payload.name,
        company: payload.company,
        email: payload.email,
        phone: payload.phone
      }));
    } catch (err) {}
    var header = document.querySelector('.site-header');
    var offset = (header ? header.getBoundingClientRect().height : 0) + 16;
    var top = els.confirmStage.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo(0, Math.max(0, top));
  }

  function copyEstimate() {
    var text = document.getElementById('estimate-summary').textContent;
    var status = document.getElementById('copy-status');
    function done(ok) {
      status.hidden = false;
      status.textContent = ok ? 'Estimate copied.' : 'Copy the estimate text above.';
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }).catch(function () { done(false); });
      return;
    }
    done(false);
  }

  async function submitDraft(event) {
    event.preventDefault();
    if (!validateContact()) return;
    if (needsDrawing() && !state.drawing) {
      goToStep(3);
      setError(els.drawingError, 'Attach a drawing PDF for the dimensional inspection report or FAI.');
      return;
    }
    var estimate = await waitForEstimate();
    var payload = buildPayload(estimate);
    showConfirmation(payload, estimate);
  }

  function readFileBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var result = String(reader.result || '');
        var comma = result.indexOf(',');
        resolve(comma === -1 ? result : result.slice(comma + 1));
      };
      reader.onerror = function () { reject(new Error('The file could not be read.')); };
      reader.readAsDataURL(file);
    });
  }

  function showSubmitError(message) {
    var error = document.getElementById('submit-error');
    error.hidden = false;
    error.textContent = message;
    document.getElementById('send-to-joel').className = 'button';
    document.getElementById('request-quote').disabled = false;
    document.getElementById('request-quote').textContent = 'Request this quote';
  }

  async function buildSubmitPayload(estimate) {
    var itarYes = state.itarCui === 'yes';
    var files = [];
    var total = 0;
    if (!itarYes && state.file) {
      total += state.file.size;
      files.push({
        name: state.file.name,
        mimeType: state.file.type || 'application/octet-stream',
        sizeBytes: state.file.size,
        role: 'cad',
        data: await readFileBase64(state.file)
      });
    }
    if (!itarYes && state.drawing) {
      total += state.drawing.size;
      files.push({
        name: state.drawing.name,
        mimeType: state.drawing.type || 'application/pdf',
        sizeBytes: state.drawing.size,
        role: 'drawing',
        data: await readFileBase64(state.drawing)
      });
    }
    if (total > (config.MAX_SUBMIT_BYTES || 15 * 1024 * 1024)) {
      throw new Error('The files are over the 15 MB upload limit. Use Request a Quote and attach a smaller file, or email Joel.');
    }
    var material = config.MATERIALS.concat(config.OTHER_MATERIAL || []).filter(function (m) { return m.id === state.materialId; })[0];
    var summary = document.getElementById('estimate-summary').textContent;
    var current = estimate && estimate.current;
    var payload = {
      source: 'instant-quote-wizard',
      test: isTestSubmit(),
      name: document.getElementById('contact-name').value.trim(),
      company: document.getElementById('contact-company').value.trim(),
      email: document.getElementById('contact-email').value.trim(),
      phone: document.getElementById('contact-phone').value.trim(),
      notes: document.getElementById('contact-notes').value.trim(),
      page: window.location.href,
      website: '',
      fileName: !itarYes && state.file ? state.file.name : '',
      material: material ? material.label : '',
      quantity: state.quantity,
      finish: finishLabel(),
      addons: addonSummary(),
      tolerance: state.tolerance,
      leadTime: state.leadTime,
      delivery: state.leadTime === 'rush' ? 'Rush' : 'Standard lead time',
      itarCui: state.itarCui,
      itar_cui: itarYes,
      manualReviewReasons: estimate && estimate.reasons ? estimate.reasons.slice() : [],
      estimateSummary: summary,
      estimateLowUsd: current ? current.perPartLow : null,
      estimateHighUsd: current ? current.perPartHigh : null,
      estimateEachUsd: current ? current.perPart : null,
      estimateOrderUsd: current ? current.orderTotal : null,
      leadTimeDays: estimate ? estimate.leadTimeDays : null,
      quantityBreaks: estimate && estimate.breaks ? estimate.breaks : [],
      finishLines: current ? current.finishLines || [] : [],
      addonLines: current ? current.addonLines || [] : [],
      bboxXIn: state.measurements ? Number(state.measurements.bboxIn[0].toFixed(4)) : null,
      bboxYIn: state.measurements ? Number(state.measurements.bboxIn[1].toFixed(4)) : null,
      bboxZIn: state.measurements ? Number(state.measurements.bboxIn[2].toFixed(4)) : null,
      volumeIn3: state.measurements ? Number(state.measurements.volumeIn3.toFixed(4)) : null,
      files: files
    };
    // Internal note for Joel's email (printed in the structured payload). Never shown to the customer.
    var submitSides = sideDetectionFields(state.measurements);
    payload.machinedSideCount = submitSides ? submitSides.machinedSideCount : null;
    payload.detectionUncertain = submitSides ? submitSides.detectionUncertain : null;
    payload.angledHoleGroups = submitSides ? submitSides.angledHoleGroups : null;
    if (state.measurements && state.measurements.sides && state.measurements.sides.detectionFailed) payload.detectionFailed = true;
    return payload;
  }

  async function requestThisQuote() {
    if (config.ENABLE_SUBMIT !== true) return;
    var button = document.getElementById('request-quote');
    button.disabled = true;
    button.textContent = 'Sending…';
    document.getElementById('submit-error').hidden = true;
    try {
      var estimate = lastEstimate;
      var payload = await buildSubmitPayload(estimate);
      var endpoint = quoteEndpoint();
      if (!endpoint) throw new Error('The quote request could not be sent.');
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (controller) controller.abort();
      }, config.SUBMIT_TIMEOUT_MS || 90000);
      var response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });
      clearTimeout(timer);
      var data = await response.json();
      if (!response.ok || !data || data.ok !== true) {
        throw new Error((data && data.error) || 'The quote request could not be sent.');
      }
      document.getElementById('confirm-lead').hidden = true;
      document.getElementById('estimate-summary').hidden = true;
      document.getElementById('copy-estimate').hidden = true;
      document.getElementById('request-quote').hidden = true;
      document.getElementById('handoff-note').hidden = true;
      document.getElementById('send-to-joel').hidden = true;
      document.getElementById('sent-confirm').hidden = false;
      document.getElementById('confirm-heading').textContent = 'Sent to Joel';
    } catch (err) {
      var timedOut = err && err.name === 'AbortError';
      showSubmitError(timedOut
        ? 'The request timed out and was not confirmed. Use Send to Joel with Request a Quote, or try again.'
        : ((err && err.message) || 'The quote request could not be sent.') + ' Use Send to Joel with Request a Quote.');
    }
  }

  function bind() {
    renderChoices();
    goToStep(0);

    ['dragenter', 'dragover'].forEach(function (ev) {
      els.dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        els.dropzone.classList.add('is-drag');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      els.dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        els.dropzone.classList.remove('is-drag');
      });
    });
    els.dropzone.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleCadFile(e.dataTransfer.files[0]);
      }
    });
    els.cadFile.addEventListener('change', function () {
      if (els.cadFile.files && els.cadFile.files[0]) handleCadFile(els.cadFile.files[0]);
    });
    document.getElementById('replace-file').addEventListener('click', resetToUpload);
    document.getElementById('start-over').addEventListener('click', function () {
      document.getElementById('wizard-form').reset();
      state.materialId = 'al-6061';
      state.tolerance = 'standard';
      applyFinish('as-machined');
      state.dimensionalReport = false;
      state.firstArticle = false;
      state.certificateOfConformance = false;
      state.quantity = 1;
      state.leadTime = 'standard';
      state.process = 'milling';
      resetToUpload();
      renderChoices();
    });

    document.querySelectorAll('input[name="tolerance"]').forEach(function (input) {
      input.addEventListener('change', function () {
        state.tolerance = input.value;
        updateEstimate();
      });
    });
    function syncDrawingField() {
      els.drawingField.hidden = !needsDrawing();
    }
    document.querySelectorAll('input[name="finish"]').forEach(function (input) {
      input.addEventListener('change', function () {
        applyFinish(input.value);
        updateEstimate();
      });
    });
    [
      ['addon-dimensional', 'dimensionalReport'],
      ['addon-fai', 'firstArticle'],
      ['addon-coc', 'certificateOfConformance']
    ].forEach(function (pair) {
      document.getElementById(pair[0]).addEventListener('change', function (e) {
        state[pair[1]] = e.target.checked;
        syncDrawingField();
        updateEstimate();
      });
    });
    els.drawingFile.addEventListener('change', function () {
      var file = els.drawingFile.files && els.drawingFile.files[0];
      state.drawing = null;
      hide(els.drawingOk);
      if (!file) return;
      if (ext(file.name) !== 'pdf') {
        setError(els.drawingError, 'Attach a PDF drawing.');
        els.drawingFile.value = '';
        return;
      }
      if (file.size > config.MAX_DRAWING_BYTES) {
        setError(els.drawingError, 'The drawing is over the 15 MB limit.');
        els.drawingFile.value = '';
        return;
      }
      hide(els.drawingError);
      state.drawing = file;
      els.drawingOk.hidden = false;
      els.drawingOk.textContent = file.name + ' attached.';
    });
    els.quantity.addEventListener('input', function () {
      var qty = parseInt(els.quantity.value, 10);
      if (qty >= 1 && qty <= 100000) {
        state.quantity = qty;
        updateEstimate();
      }
    });
    document.querySelectorAll('input[name="leadTime"]').forEach(function (input) {
      input.addEventListener('change', function () {
        state.leadTime = input.value;
        updateEstimate();
      });
    });
    document.querySelectorAll('input[name="itarCui"]').forEach(function (input) {
      input.addEventListener('change', function () {
        state.itarCui = input.value;
        els.itarBlock.hidden = input.value !== 'yes';
        updateEstimate();
      });
    });

    els.nextStep.addEventListener('click', function () {
      if (!validateStep()) return;
      goToStep(state.stepIndex + 1);
    });
    els.backStep.addEventListener('click', function () {
      goToStep(state.stepIndex - 1);
    });
    document.getElementById('wizard-form').addEventListener('submit', submitDraft);
    document.getElementById('copy-estimate').addEventListener('click', copyEstimate);
    document.getElementById('request-quote').addEventListener('click', requestThisQuote);
    document.getElementById('send-to-joel').addEventListener('click', function () {
      var summary = document.getElementById('estimate-summary').textContent;
      try {
        var saved = JSON.parse(sessionStorage.getItem('gcpQuoteHandoff') || '{}');
        saved.summary = summary;
        sessionStorage.setItem('gcpQuoteHandoff', JSON.stringify(saved));
      } catch (err) {}
    });
  }

  applyHostCopy();
  bind();
  warmPricing(true);
})();
