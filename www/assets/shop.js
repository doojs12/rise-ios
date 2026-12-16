/* Rise — shop page */
(function () {
  'use strict';
  const { $, $$, esc, API, C, Account, toast, openModal, money } = window.Raise;
  // connected to the server: real checkout through the gateways enabled in the dashboard.
  // Plans are paid once per period (no auto-renewal), so there is no free trial to start.
  const PT = C.priceTable || {};
  if (API) { const em = $('#tabs [data-tab=premium] em'); if (em) em.remove(); }
  const PER = C.creditsPerDollar;
  $('#s-r').textContent = `${PER} per ${money(1)}`;
  // the preset amounts and the range note in the visitor's currency (amounts stay whole dollars underneath)
  $$('#presets button').forEach((b) => { b.firstChild.textContent = money(+b.dataset.v); });
  { const n = $('#amt') && $('#amt').closest('div') && $('#amt').closest('div').previousElementSibling;
    if (n && /\$5/.test(n.textContent)) n.textContent = `Or pick any amount · ${money(5)} – ${money(100)}`; }

  /* tabs */
  function show(tab) {
    $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    $$('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== tab));
  }
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { show(b.dataset.tab); history.replaceState(null, '', '?tab=' + b.dataset.tab); } });
  const q = new URLSearchParams(location.search).get('tab') || (location.hash === '#premium' ? 'premium' : location.hash === '#plus' ? 'plus' : 'credits');

  /* credits */
  let amount = 20;
  function paintAmount() {
    $('#amt').value = amount; $('#amt-l').textContent = money(amount);
    $$('#presets button').forEach((b) => b.classList.toggle('on', +b.dataset.v === amount));
    const credits = amount * PER;
    $('#s-c').textContent = credits.toLocaleString('en-US'); $('#s-t').textContent = money(amount);
    $('#buy').textContent = `Buy ${credits.toLocaleString('en-US')} credits · ${money(amount)}`;
    paintEst();
  }
  function paintEst() {
    const r = +$('#est-r .on').dataset.v, f = +$('#est-f .on').dataset.v, c = r + f;
    $('#est').textContent = c + ' credits'; $('#est-n').textContent = Math.floor(amount * PER / c);
  }
  $('#presets').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { amount = +b.dataset.v; paintAmount(); } });
  $('#amt').addEventListener('input', (e) => { amount = +e.target.value; paintAmount(); });
  $$('.seg').forEach((s) => s.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; $$('button', s).forEach((x) => x.classList.toggle('on', x === b)); paintEst(); }));

  function pickGateway() {
    const list = C.gateways || [];
    if (list.length < 2) return Promise.resolve(list[0] && list[0].id);
    return new Promise((res) => {
      document.body.insertAdjacentHTML('beforeend', `<div class="modal open" id="gwpick" role="dialog" aria-modal="true"><div class="box">
        <button class="x" data-gx aria-label="Close">✕</button><h3>Choose how to pay</h3><p>Every option is a secure page run by the payment provider.</p>
        <div class="oauth">${list.map((g) => `<button class="btn btn-ghost" data-gw="${esc(g.id)}"><span>${esc(g.name)}</span>${g.mode === 'test' ? '<span class="soon">TEST</span>' : ''}</button>`).join('')}</div></div></div>`);
      const m = $('#gwpick'), done = (v) => { m.remove(); res(v); };
      m.addEventListener('click', (e) => { const b = e.target.closest('[data-gw]'); if (b) done(b.dataset.gw); else if (e.target === m || e.target.closest('[data-gx]')) done(null); });
    });
  }
  async function serverCheckout(body, btn) {
    if (!(C.gateways || []).length) { toast('Payments are being set up — check back very soon.', 4000); return; }
    const gateway = await pickGateway(); if (!gateway) return;
    btn.disabled = true;
    try {
      const r = await API.fn('checkout', Object.assign({ gateway, return_to: location.href }, body));
      if (!r || !r.url) throw new Error((r && r.error) || 'Checkout is unavailable right now');
      location.href = r.url;
    } catch (e) { toast(e.message, 5000); btn.disabled = false; }
  }
  function checkout(link, agreeBox, onDemo, server, btn) {
    if (!agreeBox.checked) { toast('Please accept the Terms and Refund Policy first.'); agreeBox.focus(); return; }
    if (!Account.get()) { openModal('signin'); toast('Sign in first so the purchase lands on your account.'); return; }
    if (API) { serverCheckout(server, btn); return; }
    if (link) { location.href = link; return; }
    onDemo(); // no checkout configured yet — local demo
  }
  $('#buy').addEventListener('click', () => {
    const link = C.checkout.credits ? C.checkout.credits + (C.checkout.credits.includes('?') ? '&' : '?') + 'amount=' + amount : '';
    checkout(link, $('[data-pane=credits] .agree'), () => {
      const a = Account.get(); Account.update({ bonus: a.bonus + amount * PER });
      toast(`Demo mode: ${amount * PER} credits added. Add a checkout link in config.js to take real payments.`, 4500);
    }, { kind: 'credits', usd: amount }, $('#buy'));
  });

  /* subscriptions */
  const PRICES = {
    plus: { name: 'Rise Plus', sub: `${C.weeklyCredits.plus} credits every Monday`, desc: 'For regular creators who post most weeks and want a bigger allowance without keeping count.', trial: 0,
      periods: { monthly: [C.prices.plus, 'month', 30], half: [PT.plus_half || 24.99, '6 months', 182], yearly: [PT.plus_year || 44.99, 'year', 365] },
      perks: [`${C.weeklyCredits.plus} credits every Monday — an automatic weekly refill`, 'Up to 4K · 120 FPS · 1 GB per file', 'Everything in Free'] },
    premium: { name: 'Rise Premium', sub: 'Every video, unlimited', desc: 'For frequent creators who want the meter completely out of the way.', trial: API ? 0 : (C.trialDays ?? 3),
      periods: { monthly: [C.prices.premium, 'month', 30], half: [PT.premium_half || 49.99, '6 months', 182], yearly: [PT.premium_year || 89.99, 'year', 365] },
      perks: ['Unlimited processing — never top up, never wait for Monday', 'Never charged per video', 'Everything in Plus'] }
  };
  const LABEL = { monthly: 'Monthly', half: 'Half-yearly', yearly: 'Yearly' };
  function subPane(key) {
    const P = PRICES[key], pane = $(`[data-pane=${key}]`);
    let period = 'monthly';
    pane.innerHTML = `<div class="card" style="padding:24px"><span class="pname muted" style="font-size:13px;font-weight:700">${P.name}</span><h3 style="margin:4px 0 6px;font-size:26px">${P.sub}</h3><p class="muted" style="margin:0 0 16px">${P.desc}</p>
      <div class="tabs" data-period>${Object.keys(P.periods).map((k) => `<button data-p="${k}" class="${k === period ? 'on' : ''}">${LABEL[k]}${k === 'yearly' ? '<em>BEST VALUE</em>' : ''}</button>`).join('')}</div>
      <div style="margin:22px 0 6px;display:flex;align-items:baseline;gap:8px"><b data-price style="font-size:44px;letter-spacing:-.04em"></b><span class="muted" data-per></span></div>
      <p class="muted" style="font-size:13px;margin:0 0 18px" data-bill></p>
      <ul class="issues">${P.perks.map((x) => `<li class="info" style="border-color:var(--accent)">${x}</li>`).join('')}</ul>
      <p class="dim" style="font-size:12.5px;margin:0">${API ? 'Paid once for the whole period · no automatic renewal.' : 'Renews automatically · cancel anytime from your account.'}</p></div>
      <div class="card" style="padding:24px"><h3 style="margin:0 0 10px">Summary</h3>
        <div class="sum-row"><span class="muted">Plan</span><span data-s-plan></span></div>
        <div class="sum-row"><span class="muted">Then</span><span data-s-then></span></div>
        <div class="sum-row"><span>Due today</span><span data-s-due></span></div>
        <label class="check"><input type="checkbox" class="agree"><span>I agree to the <a href="terms.html">Terms of Service</a> and <a href="refund.html">Refund Policy</a>. ${API ? 'Plans are paid once per period and do not renew by themselves.' : 'Subscriptions renew until cancelled.'}</span></label>
        <button class="btn ${key === 'premium' ? 'btn-accent' : 'btn-white'} btn-block" data-sub></button>
        <p class="dim" style="font-size:12px;margin:12px 0 0">Secure checkout by your payment provider.</p></div>`;
    function paint() {
      const [price, unit, days] = P.periods[period];
      $$('[data-period] button', pane).forEach((b) => b.classList.toggle('on', b.dataset.p === period));
      $('[data-price]', pane).textContent = money(price); $('[data-per]', pane).textContent = '/ ' + unit;
      $('[data-bill]', pane).textContent = API ? `${money(price)} for ${days} days of ${key === 'plus' ? 'Plus' : 'Premium'}` : (P.trial ? `Free for ${P.trial} days, then ` : 'Billed ') + `${money(price)} every ${days} days · cancel anytime`;
      $('[data-s-plan]', pane).textContent = `${key === 'plus' ? 'Plus' : 'Premium'} · ${LABEL[period]}`;
      $('[data-s-then]', pane).textContent = API ? `${days} days` : `${money(price)} every ${days} days`;
      $('[data-s-due]', pane).textContent = P.trial ? money(0) : money(price);
      $('[data-sub]', pane).textContent = P.trial ? `Start ${P.trial}-day trial · then ${money(price)} / ${unit}` : API ? `Pay ${money(price)} · ${unit}` : `Subscribe · ${money(price)} / ${unit}`;
    }
    $('[data-period]', pane).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { period = b.dataset.p; paint(); } });
    $('[data-sub]', pane).addEventListener('click', () => {
      const link = C.checkout[key + { monthly: 'Monthly', half: 'HalfYear', yearly: 'Yearly' }[period]];
      checkout(link, $('.agree', pane), () => {
        Account.update({ plan: key, weekly: key === 'plus' ? C.weeklyCredits.plus : 0 });
        toast(`Demo mode: ${key === 'plus' ? 'Plus' : 'Premium'} activated on this device. Add checkout links in config.js for real billing.`, 4500);
      }, { kind: key, period }, $('[data-sub]', pane));
    });
    paint();
  }
  subPane('plus'); subPane('premium');

  /* back from a payment page */
  const pay = new URLSearchParams(location.search).get('pay');
  if (pay) {
    history.replaceState(null, '', location.pathname + (q !== 'credits' ? '?tab=' + q : ''));
    if (pay === 'ok') { toast('Payment received — thank you! Your account is updated.', 5000); if (Account.sync) Account.sync(); }
    else if (pay === 'cancel') toast('Payment cancelled — nothing was charged.', 4000);
    else toast('The payment could not be confirmed. If you were charged, contact support.', 6000);
  }
  paintAmount(); show(['credits', 'plus', 'premium'].includes(q) ? q : 'credits');
})();
