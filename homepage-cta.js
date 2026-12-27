/* Homepage primary call-to-action label. Change it here. */
(function () {
  'use strict';

  var HOMEPAGE_PRIMARY_CTA_LABEL = 'Instant Estimate';

  document.querySelectorAll('[data-homepage-primary-cta]').forEach(function (el) {
    el.textContent = HOMEPAGE_PRIMARY_CTA_LABEL;
  });
})();
