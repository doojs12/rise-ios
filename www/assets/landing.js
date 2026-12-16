/* Rise — landing: the four figures show their final values from the first frame. */
(function () {
  'use strict';
  const put = (el, n) => { el.textContent = n.toFixed(+el.dataset.dec || 0) + (el.dataset.suffix || ''); };
  document.querySelectorAll('[data-count]').forEach((el) => put(el, +el.dataset.count));
})();
