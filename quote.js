/* ------------------------------------------------------------------
   Gate City Precision - "Get a Quote" popup
   Sends the form to a Google Apps Script Web App, which emails the
   request to joel@gatecityprecision.com and saves uploaded prints to
   Drive (Gate City Precision > Quote Requests).
   ------------------------------------------------------------------ */

// >>> Paste the deployed Apps Script Web App URL (ends in /exec) here. <<<
const QUOTE_ENDPOINT = 'https://script.google.com/macros/s/AKfycbwTSyBhhx3L7-LpHZOt2PU-IGEHRPbIDL3Mexhtf04ox6izzls_a76CgvWjqcOJvxyvqA/exec';

(function () {
  'use strict';

  var MAX_TOTAL_BYTES = 15 * 1024 * 1024; // 15 MB total per request
  var ALLOWED_EXT = ['pdf', 'step', 'stp', 'iges', 'igs', 'dxf', 'dwg', 'sldprt', 'sldasm', 'x_t', 'x_b', 'zip'];
  var TIMEOUT_MS = 90000;

  var overlay = document.getElementById('quote-overlay');
  if (!overlay) return;
  var dialog = document.getElementById('quote-dialog');
  var formPanel = document.getElementById('quote-form-panel');
  var successPanel = document.getElementById('quote-success-panel');
  var errorPanel = document.getElementById('quote-error-panel');
  var form = document.getElementById('quote-form');
  var submitBtn = document.getElementById('quote-submit');
  var submitLabel = submitBtn.querySelector('.quote-submit-label');
  var fileInput = document.getElementById('qf-files');
  var drop = document.getElementById('qf-drop');
  var fileList = document.getElementById('qf-file-list');
  var fileError = document.getElementById('qf-file-error');
  var formError = document.getElementById('qf-error');
  var summary = document.getElementById('quote-summary');

  // Temporary material restriction. Both quote forms use ENABLED_MATERIALS.
  var materialSelect = document.getElementById('qf-material');
  var materialSettings = window.GCP_QUOTE_SETTINGS;
  if (materialSelect && materialSettings && materialSettings.ENABLED_MATERIALS) {
    var enabledMaterials = materialSettings.ENABLED_MATERIALS;
    materialSelect.innerHTML = '';
    function addMaterialOption(value, label) {
      var option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      materialSelect.appendChild(option);
    }
    addMaterialOption('', 'Select material…');
    materialSettings.MATERIALS.concat(materialSettings.HOMEPAGE_EXTRA_MATERIALS || []).forEach(function (material) {
      if (enabledMaterials.indexOf(material.id) !== -1) addMaterialOption(material.label, material.label);
    });
    if (materialSettings.OTHER_MATERIAL) {
      addMaterialOption(materialSettings.OTHER_MATERIAL.label, materialSettings.OTHER_MATERIAL.label);
    }
  }

  if (materialSettings && materialSettings.HOMEPAGE_OPTIONAL_FINISHES) {
    materialSettings.HOMEPAGE_OPTIONAL_FINISHES.forEach(function (finish) {
      if (!finish.show) return;
      var boxes = Array.prototype.slice.call(form.querySelectorAll('input[name="finish"]'));
      var before = boxes.filter(function (el) { return el.value === finish.before; })[0];
      if (!before) return;
      var original = before.closest('label');
      var label = original.cloneNode(true);
      label.querySelector('input').value = finish.label;
      label.querySelector('input').checked = false;
      label.querySelector('span').textContent = finish.label;
      original.parentNode.insertBefore(label, original);
    });
  }

  var files = [];
  var lastFocus = null;
  var sending = false;

  // ------------------------------------------------------------ open / close

  function showPanel(panel) {
    [formPanel, successPanel, errorPanel].forEach(function (p) { p.hidden = p !== panel; });
    var title = panel.querySelector('.quote-title');
    dialog.setAttribute('aria-labelledby', title.id || 'quote-title');
    overlay.scrollTop = 0;
  }

  function openQuote(trigger) {
    lastFocus = trigger || document.activeElement;
    overlay.hidden = false;
    document.body.classList.add('quote-locked');
    if (!successPanel.hidden && !sending) { /* keep as is */ }
    if (formPanel.hidden && successPanel.hidden === false) resetAll();
    showPanel(formPanel);
    if (trigger && trigger.hasAttribute && trigger.hasAttribute('data-other-material') && materialSettings && materialSettings.OTHER_MATERIAL) {
      document.getElementById('qf-material').value = materialSettings.OTHER_MATERIAL.label;
    }
    setTimeout(function () {
      var first = document.getElementById('qf-name');
      (first || dialog).focus();
    }, 0);
  }

  function closeQuote() {
    if (sending) return; // don't close mid-send
    overlay.hidden = true;
    document.body.classList.remove('quote-locked');
    if (!successPanel.hidden) resetAll();
    showPanel(formPanel);
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }

  function resetAll() {
    form.reset();
    files = [];
    renderFiles();
    hide(fileError);
    hide(formError);
    form.querySelectorAll('[aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
    showPanel(formPanel);
  }

  document.querySelectorAll('[data-quote-open]').forEach(function (btn) {
    btn.addEventListener('click', function () { openQuote(btn); });
  });
  overlay.querySelectorAll('[data-quote-close]').forEach(function (btn) {
    btn.addEventListener('click', closeQuote);
  });
  overlay.addEventListener('mousedown', function (e) {
    if (e.target === overlay) closeQuote();
  });
  document.getElementById('quote-retry').addEventListener('click', function () {
    showPanel(formPanel);
    document.getElementById('qf-name').focus();
  });

  document.addEventListener('keydown', function (e) {
    if (overlay.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closeQuote(); return; }
    if (e.key !== 'Tab') return;
    // Keep keyboard focus inside the dialog.
    var focusable = Array.prototype.filter.call(
      dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'),
      function (el) { return el.offsetParent !== null && el.tabIndex !== -1; }
    );
    if (!focusable.length) return;
    var first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  });

  // ------------------------------------------------------------ files

  function ext(name) {
    var i = name.lastIndexOf('.');
    return i === -1 ? '' : name.slice(i + 1).toLowerCase();
  }

  function fmtSize(b) {
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function totalBytes() {
    return files.reduce(function (t, f) { return t + f.size; }, 0);
  }

  function addFiles(list) {
    var problems = [];
    Array.prototype.forEach.call(list, function (f) {
      if (ALLOWED_EXT.indexOf(ext(f.name)) === -1) {
        problems.push('"' + f.name + '" is not an accepted file type.');
        return;
      }
      var dup = files.some(function (x) { return x.name === f.name && x.size === f.size; });
      if (dup) return;
      if (totalBytes() + f.size > MAX_TOTAL_BYTES) {
        problems.push('Adding "' + f.name + '" would go over the 15 MB total limit.');
        return;
      }
      files.push(f);
    });
    if (problems.length) { fileError.textContent = problems.join(' '); fileError.hidden = false; }
    else hide(fileError);
    renderFiles();
  }

  function renderFiles() {
    fileList.innerHTML = '';
    files.forEach(function (f, i) {
      var li = document.createElement('li');
      var name = document.createElement('span');
      name.className = 'qf-file-name';
      name.textContent = f.name;
      var size = document.createElement('span');
      size.className = 'qf-file-size';
      size.textContent = fmtSize(f.size);
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'qf-file-remove';
      rm.setAttribute('aria-label', 'Remove ' + f.name);
      rm.innerHTML = '&times;';
      rm.addEventListener('click', function () {
        files.splice(i, 1);
        hide(fileError);
        renderFiles();
        fileInput.focus();
      });
      li.appendChild(name); li.appendChild(size); li.appendChild(rm);
      fileList.appendChild(li);
    });
  }

  fileInput.addEventListener('change', function () {
    addFiles(fileInput.files);
    fileInput.value = '';
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('is-drag'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('is-drag'); });
  });
  drop.addEventListener('drop', function (e) {
    if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
  });
  // Don't let a file dropped outside the box navigate away from the page.
  ['dragover', 'drop'].forEach(function (ev) {
    overlay.addEventListener(ev, function (e) { if (e.target !== drop && !drop.contains(e.target)) e.preventDefault(); });
  });

  function readAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result);
        resolve(s.slice(s.indexOf(',') + 1));
      };
      r.onerror = function () { reject(r.error || new Error('read failed')); };
      r.readAsDataURL(file);
    });
  }

  // ------------------------------------------------------------ validation

  function hide(el) { el.hidden = true; el.textContent = ''; }

  function validate() {
    var problems = [];
    var name = form.elements.name, email = form.elements.email, desc = form.elements.description;
    [name, email, desc].forEach(function (el) { el.removeAttribute('aria-invalid'); });
    if (!name.value.trim()) { problems.push(name); }
    if (!email.value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) { problems.push(email); }
    if (!desc.value.trim()) { problems.push(desc); }
    problems.forEach(function (el) { el.setAttribute('aria-invalid', 'true'); });
    if (problems.length) {
      formError.textContent = 'Please fill in your name, a valid email address, and a short part description.';
      formError.hidden = false;
      problems[0].focus();
      return false;
    }
    hide(formError);
    return true;
  }

  // ------------------------------------------------------------ submit

  function setLoading(on) {
    sending = on;
    submitBtn.disabled = on;
    submitBtn.classList.toggle('is-loading', on);
    submitLabel.textContent = on ? 'Sending…' : 'Submit Quote Request';
    overlay.querySelectorAll('[data-quote-close]').forEach(function (b) { b.disabled = on; });
  }

  function val(n) { var el = form.elements[n]; return el ? String(el.value || '').trim() : ''; }

  function checkedValues(n) {
    return Array.prototype.filter.call(form.querySelectorAll('[name="' + n + '"]'), function (el) { return el.checked; })
      .map(function (el) { return el.value; });
  }

  function fillSummary(payload) {
    summary.innerHTML = '';
    [['Material', payload.material], ['Quantity', payload.quantity],
     ['Finish', payload.finish.join(', ')],
     ['Delivery', payload.delivery + (payload.deliveryDate ? ' (' + payload.deliveryDate + ')' : '')],
     ['Files', payload.fileNames.length ? payload.fileNames.length + (payload.fileNames.length === 1 ? ' file' : ' files') : '']
    ].forEach(function (row) {
      if (!row[1]) return;
      var d = document.createElement('div');
      var dt = document.createElement('dt'); dt.textContent = row[0];
      var dd = document.createElement('dd'); dd.textContent = row[1];
      d.appendChild(dt); d.appendChild(dd);
      summary.appendChild(d);
    });
  }

  function endpointReady() {
    return /^https:\/\/script\.google\.com\/macros\/s\/[^\/]+\/exec/.test(QUOTE_ENDPOINT);
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending) return;
    if (!validate()) return;

    // Honeypot filled in: act like it worked, send nothing.
    if (val('website')) {
      fillSummary({ material: '', quantity: '', finish: [], delivery: '', deliveryDate: '', fileNames: [] });
      showPanel(successPanel);
      return;
    }

    var payload = {
      name: val('name'),
      company: val('company'),
      email: val('email'),
      phone: val('phone'),
      description: val('description'),
      material: val('material'),
      quantity: checkedValues('quantity')[0] || '',
      finish: checkedValues('finish'),
      delivery: val('delivery'),
      deliveryDate: val('deliveryDate'),
      notes: val('notes'),
      website: '',
      page: window.location.href,
      files: []
    };
    payload.fileNames = files.map(function (f) { return f.name; });

    if (!endpointReady()) {
      console.warn('Quote form: QUOTE_ENDPOINT is not set to the Apps Script Web App URL yet.');
      showPanel(errorPanel);
      document.getElementById('quote-error-title').focus();
      return;
    }

    setLoading(true);
    Promise.all(files.map(function (f) {
      return readAsBase64(f).then(function (data) {
        return { name: f.name, mimeType: f.type || 'application/octet-stream', data: data };
      });
    })).then(function (encoded) {
      payload.files = encoded;
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, TIMEOUT_MS) : null;
      // text/plain keeps this a "simple" request, so the browser does not send a
      // CORS preflight (OPTIONS), which Apps Script web apps cannot answer.
      return fetch(QUOTE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        redirect: 'follow',
        signal: controller ? controller.signal : undefined
      }).then(function (res) {
        if (timer) clearTimeout(timer);
        return res.text().then(function (text) {
          var json = null;
          try { json = JSON.parse(text); } catch (ignore) {}
          if (!res.ok || !json || json.ok !== true) throw new Error('Request failed');
        });
      });
    }).then(function () {
      setLoading(false);
      fillSummary(payload);
      showPanel(successPanel);
      document.getElementById('quote-success-title').focus();
      form.reset();
      files = [];
      renderFiles();
    }).catch(function (err) {
      console.error('Quote form submission failed:', err);
      setLoading(false);
      showPanel(errorPanel);
      document.getElementById('quote-error-title').focus();
    });
  });
})();
