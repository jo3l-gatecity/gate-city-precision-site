/* Homepage hero button labels. Change them here. */
(function () {
  'use strict';

  var HOMEPAGE_PRIMARY_CTA_LABEL = 'Instant Estimate';
  var HOMEPAGE_SECONDARY_CTA_LABEL = 'Request a Quote';

  document.querySelectorAll('[data-homepage-primary-cta]').forEach(function (el) {
    el.textContent = HOMEPAGE_PRIMARY_CTA_LABEL;
  });
  document.querySelectorAll('[data-homepage-secondary-cta]').forEach(function (el) {
    el.textContent = HOMEPAGE_SECONDARY_CTA_LABEL;
  });

  if (new URLSearchParams(window.location.search).get('quote') === '1') {
    window.setTimeout(function () {
      var wantsOther = new URLSearchParams(window.location.search).get('material') === 'other';
      var openBtn = (wantsOther && document.querySelector('[data-quote-open][data-other-material]')) || document.querySelector('[data-quote-open]');
      if (openBtn) openBtn.click();
    }, 0);
  }
})();
