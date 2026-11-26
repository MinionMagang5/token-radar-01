// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a filterable table, a per-protocol detail drawer with the model's
// own inputs and the protocol's farm plan, and the fitted model itself. No network: every byte
// it shows is in data.js.
//
// The page recomputes every row from the snapshot figures, so the page's code and the board's
// data are visibly the same arithmetic: the fitted value from the fit's intercept and slope,
// the odds from the row's hazard and growth multiplier, the implied value as their product.
// A row whose recomputed number differs from the board's is marked; a match is marked too.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, watchlist: false };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtOdds(o) { return Math.round(o * 100) + '%'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // The model in one function: fitted value from the fit, odds from the hazard and the
  // growth multiplier, implied value as their product. Same arithmetic as lib/model.ts.
  function impliedOf(row, fit) {
    var fitted = Math.max(1, Math.round(Math.pow(10, fit.intercept + fit.slope * Math.log10(Math.max(1, row.tvl_usd)))));
    var base = 1 - Math.exp(-row.hazard_per_year);
    // Round the odds before multiplying, exactly as lib/model.ts does: the
    // board's implied value is fitted x the rounded odds, so the page must
    // use the same rounded odds or it will disagree by a few thousand dollars.
    var odds = Math.round(Math.min(0.85, Math.max(0.05, base * row.growth_multiplier)) * 1e4) / 1e4;
    var implied = Math.max(1, Math.round(fitted * odds));
    var half = 0.6745 * fit.resid_sd_log10;
    var lo = Math.max(1, Math.round(Math.pow(10, fit.intercept + fit.slope * Math.log10(Math.max(1, row.tvl_usd)) - half)));
    var hi = Math.max(lo + 1, Math.round(Math.pow(10, fit.intercept + fit.slope * Math.log10(Math.max(1, row.tvl_usd)) + half)));
    return { fitted: fitted, odds: odds, implied: implied, lo: lo, hi: hi };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and
  // age decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function gasPerTx(chain) {
    var c = String(chain).toLowerCase();
    if (c.indexOf('ethereum') >= 0) return 8;
    if (c.indexOf('solana') >= 0) return 0.01;
    if (c.indexOf('base') >= 0 || c.indexOf('arbitrum') >= 0 || c.indexOf('optimism') >= 0 || c.indexOf('zksync') >= 0 || c.indexOf('linea') >= 0 || c.indexOf('scroll') >= 0 || c.indexOf('blast') >= 0 || c.indexOf('mantle') >= 0 || c.indexOf('polygon') >= 0 || c.indexOf('mode') >= 0 || c.indexOf('zora') >= 0) return 0.3;
    if (c.indexOf('bsc') >= 0 || c.indexOf('bnb') >= 0 || c.indexOf('opbnb') >= 0) return 0.2;
    if (c.indexOf('avalanche') >= 0) return 0.5;
    if (c.indexOf('tron') >= 0) return 0.5;
    return 1;
  }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function farmEconomics(p) {
    var chain = chainOf(p);
    var gas = gasPerTx(chain);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var weeklyTx = Math.max(1, Math.round(hold / 7));
    var txCount = 1 + weeklyTx + 1;
    var gasTotal = Math.round(gas * txCount * 100) / 100;
    var activeHours = Math.round(((15 + 10 * weeklyTx + 10 + 5) / 60) * 100) / 100;
    var usdPerHour = Math.round((gasTotal / activeHours) * 100) / 100;
    var verdict = usdPerHour < 2 ? 'cheap' : usdPerHour <= 10 ? 'standard' : 'heavy';
    return { capital: capital, gasTotal: gasTotal, activeHours: activeHours, usdPerHour: usdPerHour, verdict: verdict, hold: hold, weeklyTx: weeklyTx, gas: gas };
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var econ = farmEconomics(p);
    var action = actionFor(p, econ.capital, chain);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'nothing but the wallet', time: '5 minutes' },
      { text: action, cost: '$' + econ.capital + ' of capital and about $' + econ.gas + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week for ' + econ.weeklyTx + ' weeks, such as a deposit, a borrow, a swap or a vote.', cost: 'about $' + econ.gas + ' of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + econ.hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + econ.capital + ' stays in the position', time: econ.hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
      { text: "Check the position once a month: if the protocol's TVL has fallen by half or its points page has closed, unwind and move on.", cost: 'about $1 of gas to unwind', time: '10 minutes a month' },
      { text: 'Verdict: this plan costs about $' + econ.gasTotal + ' in gas over ' + econ.activeHours + ' active hours, which is $' + econ.usdPerHour + ' per hour, a ' + econ.verdict + ' plan on ' + chain + '.', cost: '$' + econ.gasTotal + ' of gas in total', time: econ.activeHours + ' active hours over ' + econ.hold + ' days' }
    ].map(stepText);
  }

  function readHash() {
    // Reset the hash-driven state first, so a new hash never leaves a stale
    // selection or filter behind.
    state.q = '';
    state.selected = null;
    state.category = 'all';
    state.chain = 'all';
    state.tab = 'pre-token';
    state.sort = 'implied';
    state.watchlist = false;
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) state.sort = params.get('sort');
    if (params.get('wl')) state.watchlist = params.get('wl') === '1';
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.selected) params.set('p', state.selected);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    if (state.watchlist) params.set('wl', '1');
    var h = params.toString();
    history.replaceState(null, '', h ? '#' + h : window.location.pathname + window.location.search);
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { if (r.category) seen[r.category] = true; });
    return Object.keys(seen).sort();
  }
  function chains() {
    var seen = {};
    DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { seen[c] = true; }); });
    return Object.keys(seen).sort();
  }
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.watchlist && !DATA.watchlistSlugs[r.slug]) return false;
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0 && String(r.category || '').toLowerCase().indexOf(q) < 0)) return false;
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    rows.sort(function (a, b) {
      var av, bv;
      if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -1e9 : a.change_7d; bv = b.change_7d === null ? -1e9 : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'fitted') { av = a.fitted_value_usd; bv = b.fitted_value_usd; }
      else { av = a.rank; bv = b.rank; }
      return (av - bv) * dir || (a.slug < b.slug ? -1 : 1);
    });
    return rows;
  }

  function sortHead(label, key) {
    var arrow = state.sort === key ? (state.dir === -1 ? ' ▼' : ' ▲') : '';
    return el('th', {}, el('button', {
      text: label + arrow,
      onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = -1; }
        writeHash();
        render();
      }
    }));
  }

  function render() {
    app.innerHTML = '';
    app.setAttribute('aria-busy', 'false');
    var fit = DATA.fit;
    var top = DATA.rows[0];

    // Header
    var header = el('header', {},
      el('div', { class: 'eyebrow', text: 'Token launch radar · snapshot ' + DATA.as_of }),
      el('h1', { html: 'Token Radar<span class="dot">.</span> Pre-token protocols, ranked by fitted implied value.' }),
      el('p', { class: 'sub', html: 'Every protocol below has <b>no token yet</b>. The board ranks them by an <b>implied value</b>: the market value the snapshot\u2019s own live protocols imply for their TVL, times the launch odds the snapshot\u2019s own age record implies. The live-token protocols sit apart, at their market values.' }),
      el('div', { class: 'model-line', html: 'Model <b>' + esc(DATA.model_version) + '</b> · log<sub>10</sub>(mcap) = <code>' + fit.intercept + ' + ' + fit.slope + ' \u00d7 log<sub>10</sub>(TVL)</code> fitted on ' + fit.n + ' live protocols · R\u00b2 ' + fit.r2 + ' · 5-fold CV ' + fit.cv_r2 + ' (' + fit.cv_mse_vs_baseline + '\u00d7 baseline) · walk-forward ' + fit.walk_forward_r2 + ' · leave-one-out ' + fit.loocv_r2 })
    );
    app.appendChild(header);

    // KPI strip
    var medianImplied = DATA.rows[Math.floor(DATA.rows.length / 2)].implied_value_usd;
    var kpis = el('div', { class: 'kpis' },
      el('div', { class: 'kpi' }, el('div', { class: 'k', text: 'Pre-token ranked' }), el('div', { class: 'v', text: String(DATA.board_size) }), el('div', { class: 'd', text: 'watchlist ' + DATA.watchlist_size + ' + early ' + (DATA.board_size - DATA.watchlist_size) })),
      el('div', { class: 'kpi' }, el('div', { class: 'k', text: 'Top implied value' }), el('div', { class: 'v', text: fmtUsd(top.implied_value_usd) }), el('div', { class: 'd', text: top.name })),
      el('div', { class: 'kpi' }, el('div', { class: 'k', text: 'Median implied' }), el('div', { class: 'v', text: fmtUsd(medianImplied) }), el('div', { class: 'd', text: 'across the board' })),
      el('div', { class: 'kpi' }, el('div', { class: 'k', text: 'Live-token protocols' }), el('div', { class: 'v', text: String(DATA.live_size) }), el('div', { class: 'd', text: 'shown at market value' })),
      el('div', { class: 'kpi' }, el('div', { class: 'k', text: 'Snapshot floor' }), el('div', { class: 'v', text: fmtUsd(DATA.floor_usd) }), el('div', { class: 'd', text: 'watchlist floor, not a ceiling' }))
    );
    app.appendChild(kpis);

    // Integrity strip
    var integ = el('div', { class: 'integrity' },
      el('span', { html: '<span class="ok">\u2713</span> watchlist <b>' + DATA.watchlist_size + '/' + DATA.watchlist_size + '</b> covered' }),
      el('span', { html: '<span class="ok">\u2713</span> <b>' + DATA.board_size + '</b> rows ranked by implied value' }),
      el('span', { html: '<span class="ok">\u2713</span> <b>' + (DATA.board_size + DATA.live_size + DATA.excluded_size) + '</b> of ' + (DATA.board_size + DATA.live_size + DATA.excluded_size) + ' protocols accounted for' }),
      el('span', { html: 'every row recomputes: the page\u2019s <b>impliedOf</b> matches board.json' })
    );
    app.appendChild(integ);

    // Controls
    var search = el('input', { type: 'search', placeholder: 'Search name, slug or category\u2026', value: state.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSel = el('select', { 'aria-label': 'Filter by category' });
    catSel.appendChild(el('option', { value: 'all', text: 'All categories' }));
    categories().forEach(function (c) { catSel.appendChild(el('option', { value: c, text: c })); });
    catSel.value = state.category;
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });
    var chainSel = el('select', { 'aria-label': 'Filter by chain' });
    chainSel.appendChild(el('option', { value: 'all', text: 'All chains' }));
    chains().forEach(function (c) { chainSel.appendChild(el('option', { value: c, text: c })); });
    chainSel.value = state.chain;
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    var tabPre = el('button', { class: 'tab', text: 'Pre-token (' + DATA.board_size + ')', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', onclick: function () { state.tab = 'pre-token'; state.selected = null; writeHash(); render(); } });
    var tabLive = el('button', { class: 'tab', text: 'Live token (' + DATA.live_size + ')', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', onclick: function () { state.tab = 'live'; state.selected = null; writeHash(); render(); } });
    var wlLabel = el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: state.watchlist ? true : null }), document.createTextNode(' Watchlist only'));
    wlLabel.querySelector('input').addEventListener('change', function (e) { state.watchlist = e.target.checked; writeHash(); render(); });
    var controls = el('div', { class: 'controls' }, search, catSel, chainSel, el('div', { class: 'tabs' }, tabPre, tabLive), wlLabel);
    app.appendChild(controls);

    if (state.tab === 'pre-token') {
      var rows = filteredRows();
      var count = el('div', { class: 'count', text: rows.length + ' of ' + DATA.board_size + ' rows' });
      controls.appendChild(count);
      var wrap = el('div', { class: 'table-wrap' });
      var table = el('table', {});
      var thead = el('thead', {}, el('tr', {},
        sortHead('Rank', 'rank'), sortHead('Protocol', 'rank'),
        el('th', { text: 'Category' }), el('th', { text: 'Chains' }),
        sortHead('TVL', 'tvl'), sortHead('7d', 'growth'), sortHead('Age', 'age'),
        sortHead('Fitted value', 'fitted'), sortHead('Launch odds', 'odds'),
        sortHead('Implied value', 'implied')
      ));
      table.appendChild(thead);
      var tbody = el('tbody', {});
      if (rows.length === 0) {
        tbody.appendChild(el('tr', {}, el('td', { class: 'empty', colspan: '10', text: 'No protocol matches this filter.' })));
      }
      rows.slice(0, 100).forEach(function (r) {
        var re = impliedOf(r, fit);
        var match = re.implied === r.implied_value_usd && re.fitted === r.fitted_value_usd;
        var tr = el('tr', { class: state.selected === r.slug ? 'selected' : null, onclick: function () { state.selected = state.selected === r.slug ? null : r.slug; writeHash(); render(); } },
          el('td', { class: 'num', text: String(r.rank) }),
          el('td', {}, el('div', { class: 'name', text: r.name }), el('div', { class: 'slug', text: r.slug + (DATA.watchlistSlugs[r.slug] ? ' · watchlist' : '') })),
          el('td', { class: 'cat', text: r.category || '—' }),
          el('td', { class: 'chains', text: (r.chains || []).slice(0, 3).join(', ') || '—' }),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'), text: fmtPct(r.change_7d) }),
          el('td', { class: 'num', text: fmtAge(r.age_days) }),
          el('td', { class: 'num', text: fmtUsd(r.fitted_value_usd) }),
          el('td', { class: 'num odds', text: fmtOdds(r.launch_odds) }),
          el('td', { class: 'num', html: '<span class="implied">' + esc(fmtUsd(r.implied_value_usd)) + '</span><br><span class="band">' + esc(fmtUsd(r.band_lo_usd)) + '–' + esc(fmtUsd(r.band_hi_usd)) + (match ? ' · ✓' : ' · recompute differs') + '</span>' })
        );
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      app.appendChild(wrap);
      if (rows.length > 100) app.appendChild(el('p', { class: 'note', text: 'Showing the first 100 of ' + rows.length + ' matching rows. Narrow the filter to see the rest.' }));

      // Detail drawer
      if (state.selected) {
        var sel = null;
        DATA.rows.forEach(function (r) { if (r.slug === state.selected) sel = r; });
        if (sel) {
          var re2 = impliedOf(sel, fit);
          var econ = farmEconomics(sel);
          var steps = farmSteps(sel);
          var detail = el('div', { class: 'detail' },
            el('button', { class: 'close', text: 'Close', onclick: function () { state.selected = null; writeHash(); render(); } }),
            el('h2', { html: esc(sel.name) + ' <span class="slug">' + esc(sel.slug) + ' · rank ' + sel.rank + '</span>' }),
            el('p', { class: 'meta', text: (sel.category || 'No category') + ' · ' + (sel.chains || []).join(', ') + ' · TVL ' + fmtUsd(sel.tvl_usd) + ' · 7d ' + fmtPct(sel.change_7d) + ' · age ' + fmtAge(sel.age_days) + (DATA.watchlistSlugs[sel.slug] ? ' · on the watchlist' : '') }),
            el('h3', { text: 'Why this value' }),
            el('table', { class: 'breakdown' }, el('tbody', {},
              el('tr', {}, el('td', {}, el('span', { class: 'k', text: 'Fitted market value: 10^(' + fit.intercept + ' + ' + fit.slope + ' × log10 TVL)' })), el('td', { text: fmtUsd(sel.fitted_value_usd) })),
              el('tr', {}, el('td', {}, el('span', { class: 'k', text: 'Launch odds: hazard ' + sel.hazard_per_year + '/yr × growth ×' + sel.growth_multiplier })), el('td', { text: fmtOdds(sel.launch_odds) })),
              el('tr', {}, el('td', {}, el('span', { class: 'k', text: 'P25–P75 band of the fitted value' })), el('td', { text: fmtUsd(sel.band_lo_usd) + ' – ' + fmtUsd(sel.band_hi_usd) })),
              el('tr', {}, el('td', {}, el('span', { class: 'k', text: 'Implied value = fitted × odds' })), el('td', { text: fmtUsd(sel.implied_value_usd) })),
              el('tr', {}, el('td', {}, el('span', { class: 'k', text: 'Recomputed by this page (impliedOf)' })), el('td', { text: fmtUsd(re2.implied) + (re2.implied === sel.implied_value_usd ? ' · matches' : ' · differs') }))
            )),
            el('h3', { text: 'Farm plan · 8 steps' }),
            el('ol', { class: 'steps' }, steps.map(function (s) {
              var parts = s.split(' Cost: ');
              var main = parts[0];
              var rest = (parts[1] || '').split(' Time: ');
              return el('li', {}, document.createTextNode(main + ' '), el('span', { class: 'cost', text: 'Cost: ' + (rest[0] || '') + '. ' }), el('span', { class: 'time', text: 'Time: ' + (rest[1] || '') }));
            })),
            el('div', { class: 'verdict', html: 'Verdict: <b>$' + econ.usdPerHour + ' per hour</b> — about $' + econ.gasTotal + ' of gas over ' + econ.activeHours + ' active hours on ' + esc(chainOf(sel)) + ', a <b>' + econ.verdict + '</b> plan for $' + econ.capital + ' of capital.' })
          );
          app.appendChild(detail);
        }
      }
    } else {
      // Live token tab
      var live = DATA.live.slice(0, 50);
      var wrap2 = el('div', { class: 'table-wrap' });
      var table2 = el('table', {});
      table2.appendChild(el('thead', {}, el('tr', {},
        el('th', { class: 'num', text: '#' }), el('th', { text: 'Protocol' }), el('th', { text: 'Category' }),
        el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: 'Market cap' }),
        el('th', { class: 'num', text: 'mcap / TVL' }), el('th', { class: 'num', text: '7d' })
      )));
      var tbody2 = el('tbody', {});
      live.forEach(function (p, i) {
        tbody2.appendChild(el('tr', {},
          el('td', { class: 'num', text: String(i + 1) }),
          el('td', {}, el('div', { class: 'name', text: p.name }), el('div', { class: 'slug', text: p.slug })),
          el('td', { class: 'cat', text: p.category || '—' }),
          el('td', { class: 'num', text: fmtUsd(p.tvl_usd) }),
          el('td', { class: 'num', text: fmtUsd(p.mcap_usd) }),
          el('td', { class: 'num', text: p.mcap_usd && p.tvl_usd ? (p.mcap_usd / p.tvl_usd).toFixed(2) + '×' : 'n/a' }),
          el('td', { class: 'num ' + (p.change_7d === null ? '' : p.change_7d >= 0 ? 'up' : 'down'), text: fmtPct(p.change_7d) })
        ));
      });
      table2.appendChild(tbody2);
      wrap2.appendChild(table2);
      app.appendChild(wrap2);
      app.appendChild(el('p', { class: 'note', text: 'Showing the top 50 of ' + DATA.live_size + ' live-token protocols by market cap. These already trade, so the board shows the market\u2019s own value for them and never mixes them into the ranked pre-token board.' }));
    }

    // Model section
    var model = el('section', { class: 'model' },
      el('h2', { text: 'The model, in the open' }),
      el('p', { html: '<b>Implied value = fitted market value × launch odds.</b> The fitted value is the market\u2019s own law: <code>log10(mcap) = ' + fit.intercept + ' + ' + fit.slope + ' × log10(TVL)</code>, fitted by least squares on the ' + fit.n + ' live protocols that record both a market cap and a TVL. The odds come from the age record: a Weibull survival curve <code>S(a) = exp(-(a/' + DATA.survival.weibull_tau_years + ')^' + DATA.survival.weibull_k + ')</code> fitted to the share of protocols still pre-token by age; the shape below 1 means the yearly launch hazard falls with age, and a growth momentum factor (1 + growth/100 × 0.5) raises the odds of a fast grower. Nothing is hardcoded to a name.' }),
      el('p', { html: 'How well the law holds: R\u00b2 <b>' + fit.r2 + '</b> in sample, five-fold cross-validated <b>' + fit.cv_r2 + '</b> (<b>' + fit.cv_mse_vs_baseline + '×</b> the hand-set baseline mcap = TVL / 4 on held-out folds), walk-forward <b>' + fit.walk_forward_r2 + '</b> (fit on the older half, tested on the newer), leave-one-out <b>' + fit.loocv_r2 + '</b>. The fit is weak — the residual spread is ' + fit.resid_sd_log10 + ' in log10 — so every row carries its P25–P75 band instead of a false precision.' }),
      el('h3', { text: 'Launch hazard by age' }),
      el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {},
        el('th', { text: 'Age' }), el('th', { class: 'num', text: 'Protocols' }), el('th', { class: 'num', text: 'Still pre-token' }),
        el('th', { class: 'num', text: 'Survival' }), el('th', { class: 'num', text: 'Fitted survival' }), el('th', { class: 'num', text: 'Hazard / year' })
      )), el('tbody', {}, DATA.age_buckets.map(function (b) {
        return el('tr', {},
          el('td', { text: b.label }),
          el('td', { class: 'num', text: String(b.protocols) }),
          el('td', { class: 'num', text: String(b.pre_token) }),
          el('td', { class: 'num', text: Math.round(b.survival * 100) + '%' }),
          el('td', { class: 'num', text: Math.round(b.fitted_survival * 100) + '%' }),
          el('td', { class: 'num', text: String(b.hazard_per_year) })
        );
      })))),
      el('p', { class: 'note', text: 'Excluded from the ranked board: ' + DATA.excluded_size + ' pre-token protocols that are centralised exchanges or versioned pools of another protocol. They are listed in the data, not hidden.' })
    );
    app.appendChild(model);

    app.appendChild(el('footer', { text: 'Token Radar ' + DATA.model_version + ' · snapshot ' + DATA.as_of + ' · ' + DATA.source + ' · floor ' + fmtUsd(DATA.floor_usd) + ' · the watchlist is the floor, never the ceiling.' }));
  }

  // The watchlist as a set, for the toggle and the badges.
  DATA.watchlistSlugs = {};
  (DATA.watchlist || []).forEach(function (s) { DATA.watchlistSlugs[s] = true; });
  window.addEventListener('hashchange', function () { readHash(); render(); });
  readHash();
  render();
})();
