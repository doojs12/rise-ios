/* Rise — creator report: the creator's own links, what each brought in, and what they earned */
(function () {
  'use strict';
  const { $, esc, Account, openModal, toast } = window.Raise;
  const box = $('#pt');
  const AR = document.documentElement.lang === 'ar';
  const money = (n) => '$' + (+n || 0).toFixed(2);
  const num = (n) => (+n || 0).toLocaleString('en-US');

  function signedOut() {
    box.innerHTML = `<div class="pt-msg"><b>Sign in to see your report</b><p>Use the email your Rise contact set up for your creator link.</p><button class="btn btn-white" data-signin>Sign in</button></div>`;
  }
  function none() {
    box.innerHTML = `<div class="pt-msg"><b>No creator link on this account</b><p>Creator links are set up by Rise. If you're a creator and want one, write to us from the footer.</p></div>`;
  }
  // a 30-day bar strip of visits and sign-ups
  function bars(daily) {
    const max = Math.max(1, ...daily.map((d) => d.clicks));
    return `<div class="pt-bars" role="img" aria-label="Last 30 days">${daily.map((d) => `<span title="${d.day}: ${d.clicks} visits, ${d.signups} sign-ups"><i style="height:${Math.max(3, d.clicks / max * 100)}%"></i>${d.signups ? '<b></b>' : ''}</span>`).join('')}</div>`;
  }
  function card(s) {
    const link = `${location.origin}/?ref=${s.code}`;
    const conv = s.clicks ? Math.round(s.signups / s.clicks * 1000) / 10 : 0;
    return `<section class="pt-card">
      <div class="pt-head">
        <div><h2>${esc(s.name)}</h2><span class="pt-tag">${s.active ? 'Active' : 'Paused'} · ${num(s.percent)}% commission</span></div>
        <div class="pt-link"><code dir="ltr">${esc(link)}</code><button class="btn btn-white btn-sm" data-copy="${esc(link)}">Copy link</button></div>
      </div>
      <div class="pt-kpis">
        <div><small>Visits</small><b>${num(s.clicks)}</b><em>${num(s.clicks_30d)} in 30 days</em></div>
        <div><small>Sign-ups</small><b>${num(s.signups)}</b><em>${conv}% of visits</em></div>
        <div><small>Paying people</small><b>${num(s.buyers)}</b><em>${num(s.orders)} orders</em></div>
        <div><small>Sales</small><b>${money(s.sales)}</b><em>${money(s.sales_30d)} in 30 days</em></div>
      </div>
      <div class="pt-earn">
        <div><small>Earned</small><b>${money(s.earned)}</b></div>
        <div><small>Paid to you</small><b>${money(s.paid_out)}</b></div>
        <div class="pt-due"><small>Due</small><b>${money(s.due)}</b></div>
      </div>
      <div class="pt-chart"><div class="pt-chart-h"><b>Last 30 days</b><span><i class="v"></i>Visits <i class="s"></i>Sign-up</span></div>${bars(s.daily || [])}</div>
      <div class="pt-recent"><b>Latest sales</b>${(s.recent || []).length ? `<ul>${s.recent.map((r) => `<li><span>${new Date(r.at).toLocaleDateString(AR ? 'ar-SA-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' })}</span><span>${esc(r.kind)}</span><span dir="ltr">${money(r.amount)}</span><b dir="ltr">+${money(r.commission)}</b></li>`).join('')}</ul>` : '<p>No sales yet — share your link to get started.</p>'}</div>
    </section>`;
  }
  async function load() {
    const API = window.RiseAPI; if (!API || !API.signedIn()) return signedOut();
    try {
      const list = await window.RiseAPI.rpc('my_affiliate');
      if (!list || !list.length) return none();
      box.innerHTML = list.map(card).join('');
    } catch (e) { box.innerHTML = `<div class="pt-msg"><b>Couldn’t load the report</b><p>${esc(e.message || '')}</p></div>`; }
  }
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Link copied'); } catch { prompt('Copy your link', b.dataset.copy); }
  });
  Raise.onAccount(() => load());
  load();
})();
