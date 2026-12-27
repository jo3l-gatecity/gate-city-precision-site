/* Prefill the existing Request a Quote form from an instant estimate. Does not submit the form. */
(function () {
  'use strict';

  function readHandoff() {
    try {
      return JSON.parse(sessionStorage.getItem('gcpQuoteHandoff') || 'null');
    } catch (err) {
      return null;
    }
  }

  function setIfEmpty(id, value) {
    var el = document.getElementById(id);
    if (!el || !value || el.value) return;
    el.value = value;
  }

  function applyHandoff() {
    var data = readHandoff();
    if (!data || !data.summary) return;
    setIfEmpty('qf-name', data.name);
    setIfEmpty('qf-company', data.company);
    setIfEmpty('qf-email', data.email);
    setIfEmpty('qf-phone', data.phone);
    setIfEmpty('qf-description', data.summary);
    setIfEmpty('qf-notes', data.summary);
  }

  if (new URLSearchParams(window.location.search).get('quote') !== '1') return;
  window.setTimeout(applyHandoff, 0);
  window.setTimeout(applyHandoff, 250);
})();
