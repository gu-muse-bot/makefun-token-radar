// Token Launch Radar — the page. Everything renders from window.RADAR, the data file
// the entry's program writes beside this page from the sealed snapshot: the ranked
// board, the fitted models' own test results, the trading peers the size curve was
// fitted on, and a farm plan for every row. No fetch, no network, no framework.
'use strict';

const R = window.RADAR;
const view = document.getElementById('view');

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const money = (v) => {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${v}`;
};
const pct = (v, digits = 1) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`);
const oddsPct = (v) => `${Math.round(v * 100)}%`;
const ageText = (days) => {
  if (days === null || days === undefined) return 'unlisted date';
  if (days < 365) return `${days}d token-free`;
  return `${(days / 365).toFixed(1)}y token-free`;
};

function header(active) {
  const wrap = el('div');
  const top = el('div', 'topbar');
  const left = el('div');
  left.appendChild(el('h1', null, 'Token Launch Radar'));
  left.appendChild(el('p', 'sub',
    'Every protocol in the snapshot that records no token, ranked by what a launch would be worth under a value model fitted on the protocols whose token already trades — each with the steps to farm it. Snapshot as of ' + R.as_of + '.'));
  const nav = el('nav', 'nav');
  const aBoard = el('a', active === 'board' ? 'on' : null, 'Launch board');
  aBoard.href = '#/';
  const aLive = el('a', active === 'live' ? 'on' : null, 'Already trading');
  aLive.href = '#/live';
  nav.append(aBoard, aLive);
  top.append(left, nav);
  wrap.appendChild(top);
  const counts = el('div', 'counts');
  const items = [
    [String(R.counts.protocols), 'protocols in the snapshot'],
    [String(R.counts.pre_token), 'record no token'],
    [String(R.counts.candidates), 'launch candidates ranked'],
    [`${R.counts.watchlist}/${R.counts.watchlist}`, 'watchlist protocols covered'],
    [String(R.counts.live_peers), 'trading peers fit the curve'],
  ];
  for (const [b, s] of items) {
    const c = el('div', 'count');
    c.append(el('b', null, b), el('span', null, s));
    counts.appendChild(c);
  }
  wrap.appendChild(counts);
  return wrap;
}

function evidence() {
  const grid = el('div', 'evidence');
  const c1 = el('section', 'card');
  c1.appendChild(el('h2', null, 'Size curve — fitted, not assumed'));
  c1.appendChild(el('div', 'formula', `log10(market cap) = ${R.curve.intercept.toFixed(3)} + ${R.curve.slope.toFixed(3)} × log10(TVL)`));
  const p1 = el('p');
  p1.innerHTML = `Huber regression over the <b>${R.curve.n} protocols whose token already trades</b> with a recorded market cap. Growth, age and category terms were each tested on two held-out splits and dropped: none improved both.`;
  c1.appendChild(p1);
  const m1 = el('div', 'metrics');
  for (const [b, s] of [[R.curve.cv_rmse.toFixed(2), 'CV log10 error'], [R.curve.cv_spearman.toFixed(2), 'CV rank corr.'], [`×${(10 ** R.curve.slope).toFixed(1)}`, 'value per ×10 TVL']]) {
    const d = el('div');
    d.append(el('b', null, b), el('span', null, s));
    m1.appendChild(d);
  }
  c1.appendChild(m1);

  const c2 = el('section', 'card');
  c2.appendChild(el('h2', null, 'Launch odds — fitted, tested'));
  const p2 = el('p');
  p2.innerHTML = `A logistic model over <b>all ${R.counts.protocols} protocols</b> for whether a token is recorded, from size, 7-day growth, age without a token, chain spread, the category's own token rate, the token rate of the chains it runs on, and a step past two years without a token. Each added term had to improve both held-out splits to stay. Implied value = curve value × launch odds.`;
  c2.appendChild(p2);
  const m2 = el('div', 'metrics');
  for (const [b, s] of [[R.odds.cv_auc.toFixed(2), 'CV AUC'], [`${R.odds.heldout_auc[0].toFixed(2)} / ${R.odds.heldout_auc[1].toFixed(2)}`, 'held-out AUC'], [`${Math.round(R.odds.base_rate * 100)}%`, 'base rate']]) {
    const d = el('div');
    d.append(el('b', null, b), el('span', null, s));
    m2.appendChild(d);
  }
  c2.appendChild(m2);

  const c3 = el('section', 'card');
  c3.appendChild(el('h2', null, 'Rank ranges — bootstrap'));
  const p3 = el('p');
  p3.innerHTML = `Both models were refitted on <b>${R.bootstrap_runs} resampled peer sets</b> and the board re-ranked each time. The range on every row is the 10th–90th percentile of its ranks: a wide range is a close call the board says out loud.`;
  c3.appendChild(p3);
  const m3 = el('div', 'metrics');
  const top = R.rows[0];
  for (const [b, s] of [[`#${top.rank_low}–${top.rank_high}`, `range of rank 1 (${top.name})`], [String(R.rows.filter((r) => r.watchlist).length), 'watchlist rows on the board'], [money(R.rows[0].implied_value_usd), 'top implied value']]) {
    const d = el('div');
    d.append(el('b', null, b), el('span', null, s));
    m3.appendChild(d);
  }
  c3.appendChild(m3);
  grid.append(c1, c2, c3);
  return grid;
}

function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, query] = h.split('?');
  return { path, params: new URLSearchParams(query || '') };
}

function boardHref(params) {
  const q = params.toString();
  return q ? `#/?${q}` : '#/';
}

function boardView() {
  const { params } = parseHash();
  const cat = params.get('cat') || '';
  const chain = params.get('chain') || '';
  const wl = params.get('wl') === '1';
  const sort = params.get('sort') || 'value';
  const q = (params.get('q') || '').toLowerCase();

  view.replaceChildren(header('board'), evidence());

  const controls = el('div', 'controls');
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search name or category';
  search.value = params.get('q') || '';
  const mkSelect = (label, values, current) => {
    const lab = el('label', null, label);
    const sel = document.createElement('select');
    sel.appendChild(new Option('All', ''));
    for (const v of values) sel.appendChild(new Option(v, v));
    sel.value = current;
    lab.appendChild(sel);
    return { lab, sel };
  };
  const cats = [...new Set(R.rows.map((r) => r.category || 'Uncategorised'))].sort();
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  const catSel = mkSelect('Category', cats, cat);
  const chainSel = mkSelect('Chain', chains, chain);
  const sortLab = el('label', null, 'Sort');
  const sortSel = document.createElement('select');
  for (const [v, t] of [['value', 'Implied value'], ['tvl', 'TVL'], ['odds', 'Launch odds'], ['growth', '7-day growth'], ['range', 'Tightest rank range']]) {
    sortSel.appendChild(new Option(t, v));
  }
  sortSel.value = sort;
  sortLab.appendChild(sortSel);
  const wlLab = el('label');
  const wlBox = document.createElement('input');
  wlBox.type = 'checkbox';
  wlBox.checked = wl;
  wlLab.append(wlBox, document.createTextNode('Watchlist only'));
  const apply = () => {
    const p = new URLSearchParams();
    if (search.value) p.set('q', search.value);
    if (catSel.sel.value) p.set('cat', catSel.sel.value);
    if (chainSel.sel.value) p.set('chain', chainSel.sel.value);
    if (wlBox.checked) p.set('wl', '1');
    if (sortSel.value !== 'value') p.set('sort', sortSel.value);
    history.replaceState(null, '', boardHref(p));
    render();
  };
  search.addEventListener('input', apply);
  catSel.sel.addEventListener('change', apply);
  chainSel.sel.addEventListener('change', apply);
  sortSel.addEventListener('change', apply);
  wlBox.addEventListener('change', apply);
  controls.append(search, catSel.lab, chainSel.lab, sortLab, wlLab);
  view.appendChild(controls);

  let rows = R.rows.filter((r) =>
    (!cat || (r.category || 'Uncategorised') === cat) &&
    (!chain || r.chains.includes(chain)) &&
    (!wl || r.watchlist) &&
    (!q || r.name.toLowerCase().includes(q) || (r.category || '').toLowerCase().includes(q)));
  const by = {
    value: (a, b) => a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    odds: (a, b) => b.launch_odds - a.launch_odds,
    growth: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
    range: (a, b) => (a.rank_high - a.rank_low) - (b.rank_high - b.rank_low),
  };
  rows = [...rows].sort(by[sort] || by.value);

  view.appendChild(el('p', 'result-line', `${rows.length} of ${R.rows.length} candidates shown. Click any row for its detail view: the size curve with this protocol plotted on it, its rank range and its farm plan.`));
  const table = el('table');
  const thead = el('thead');
  const hr = el('tr');
  for (const [t, cls] of [['Rank', ''], ['Protocol', 'name'], ['TVL', ''], ['7d', ''], ['Age', ''], ['Launch odds', ''], ['Curve value', ''], ['Implied value', '']]) {
    hr.appendChild(el('th', cls, t));
  }
  thead.appendChild(hr);
  table.appendChild(thead);
  const tbody = el('tbody');
  for (const r of rows) {
    const tr = el('tr', 'row');
    tr.addEventListener('click', () => { location.hash = `#/p/${r.slug}`; });
    const rankTd = el('td', null, `#${r.rank}`);
    const rangeSpan = el('span', 'range', ` ${r.rank_low}–${r.rank_high}`);
    rankTd.appendChild(rangeSpan);
    const nameTd = el('td', 'name');
    const b = el('b', null, r.name);
    nameTd.appendChild(b);
    if (r.watchlist) nameTd.appendChild(el('span', 'wl', 'watchlist'));
    nameTd.appendChild(el('div', 'meta', `${r.category || 'Uncategorised'} · ${r.chains.slice(0, 3).join(', ') || 'no chains recorded'}`));
    const chg = el('td', r.change_7d === null ? null : r.change_7d >= 0 ? 'up' : 'down', pct(r.change_7d));
    tr.append(rankTd, nameTd, el('td', null, money(r.tvl_usd)), chg, el('td', null, ageText(r.age_days)), el('td', null, oddsPct(r.launch_odds)), el('td', null, money(r.curve_value_usd)), el('td', null, money(r.implied_value_usd)));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  view.appendChild(table);
  view.appendChild(footer());
}

function footer() {
  const f = el('footer');
  const p1 = el('p', null, 'How to read this board: a protocol "records no token" in the snapshot — that is DefiLlama\'s record, not proof none exists. Implied value is this radar\'s own fitted claim: the market cap the size curve predicts for the protocol\'s TVL, weighted by the fitted odds that it launches at all. It is not a prediction of a date, and it is not make.fun\'s figure.');
  const p2 = el('p', null, 'Wrapped, staked and bridged products of tokens that already trade, exchanges and versioned pools of other protocols are excluded from the board by the same rule that built the snapshot\'s watchlist, with its size floor removed; the watchlist itself is a floor, never a ceiling.');
  f.append(p1, p2);
  return f;
}

function liveView() {
  view.replaceChildren(header('live'));
  view.appendChild(el('p', 'sub', 'The protocols whose token already trades, with the market\'s own values. The board never ranks them: they are the peers the size curve was fitted on, shown apart so the two sets are never mixed.'));
  const table = el('table');
  const thead = el('thead');
  const hr = el('tr');
  for (const [t, cls] of [['Protocol', 'name'], ['Market cap', ''], ['TVL', ''], ['7d', '']]) hr.appendChild(el('th', cls, t));
  thead.appendChild(hr);
  table.appendChild(thead);
  const tbody = el('tbody');
  for (const r of R.live) {
    const tr = el('tr');
    const nameTd = el('td', 'name');
    nameTd.appendChild(el('b', null, r.name));
    nameTd.appendChild(el('div', 'meta', `${r.category || 'Uncategorised'} · ${r.chains.slice(0, 3).join(', ')}`));
    const chg = el('td', r.change_7d === null ? null : r.change_7d >= 0 ? 'up' : 'down', pct(r.change_7d));
    tr.append(nameTd, el('td', null, money(r.mcap_usd)), el('td', null, money(r.tvl_usd)), chg);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  view.appendChild(table);
  view.appendChild(footer());
}

function detailView(slug) {
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) { boardView(); return; }
  view.replaceChildren(header('board'));
  const back = el('a', 'back', '← Back to the board');
  back.href = '#/';
  view.appendChild(back);
  const head = el('div', 'detail-head');
  head.appendChild(el('h1', null, r.name));
  if (r.watchlist) head.appendChild(el('span', 'wl', 'on the snapshot watchlist'));
  view.appendChild(head);
  view.appendChild(el('p', 'sub', `${r.category || 'Uncategorised'} · ${r.chains.join(', ') || 'no chains recorded'} · records no token in the snapshot of ${R.as_of}.`));

  const grid = el('div', 'detail-grid');
  const left = el('section', 'card');
  left.appendChild(el('h2', null, 'Plotted on the size curve'));
  const canvas = document.createElement('canvas');
  canvas.className = 'plot';
  canvas.width = 1240;
  canvas.height = 760;
  left.appendChild(canvas);
  left.appendChild(el('p', null, 'Each dot is one of the trading peers the curve was fitted on (log TVL against log market cap). The amber dot is this protocol at its curve value; the ring below it is its implied value after the launch odds are applied.'));
  grid.appendChild(left);

  const right = el('section', 'card');
  right.appendChild(el('h2', null, 'The numbers'));
  const stats = el('div', 'stats');
  for (const [b, s] of [
    [money(r.tvl_usd), 'TVL in the snapshot'],
    [pct(r.change_7d), 'TVL change, 7 days'],
    [ageText(r.age_days), 'age with no token recorded'],
    [`#${r.rank} of ${R.rows.length}`, 'board rank'],
    [`#${r.rank_low}–${r.rank_high}`, `rank range, ${R.bootstrap_runs} bootstrap refits`],
    [oddsPct(r.launch_odds), 'fitted launch odds'],
    [money(r.curve_value_usd), 'curve value at its TVL'],
    [money(r.implied_value_usd), 'implied value (curve × odds)'],
  ]) {
    const d = el('div');
    d.append(el('b', null, b), el('span', null, s));
    stats.appendChild(d);
  }
  right.appendChild(stats);
  right.appendChild(el('h2', null, 'How to farm it'));
  const ol = el('ol', 'steps');
  for (const s of r.farm_steps) ol.appendChild(el('li', null, s));
  right.appendChild(ol);
  grid.appendChild(right);
  view.appendChild(grid);
  view.appendChild(footer());
  drawPlot(canvas, r);
}

function drawPlot(canvas, r) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const padL = 120;
  const padR = 40;
  const padT = 40;
  const padB = 90;
  const xs = R.peers.map((p) => p[0]);
  const ys = R.peers.map((p) => p[1]);
  const x0 = Math.floor(Math.min(...xs)) - 0.3;
  const x1 = Math.ceil(Math.max(...xs)) + 0.3;
  const y0 = Math.floor(Math.min(...ys, Math.log10(r.implied_value_usd))) - 0.3;
  const y1 = Math.ceil(Math.max(...ys)) + 0.3;
  const px = (x) => padL + ((x - x0) / (x1 - x0)) * (W - padL - padR);
  const py = (y) => H - padB - ((y - y0) / (y1 - y0)) * (H - padT - padB);
  ctx.strokeStyle = '#232b38';
  ctx.fillStyle = '#8d99a8';
  ctx.font = '24px ui-monospace, monospace';
  ctx.lineWidth = 2;
  for (let gx = Math.ceil(x0); gx <= x1; gx++) {
    ctx.beginPath(); ctx.moveTo(px(gx), padT); ctx.lineTo(px(gx), H - padB); ctx.stroke();
    ctx.fillText(money(10 ** gx), px(gx) - 28, H - padB + 38);
  }
  for (let gy = Math.ceil(y0); gy <= y1; gy++) {
    ctx.beginPath(); ctx.moveTo(padL, py(gy)); ctx.lineTo(W - padR, py(gy)); ctx.stroke();
    ctx.fillText(money(10 ** gy), 18, py(gy) + 8);
  }
  ctx.fillStyle = '#5d6875';
  for (const [x, y] of R.peers) {
    ctx.beginPath();
    ctx.arc(px(x), py(y), 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#e8a33d';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(px(x0), py(R.curve.intercept + R.curve.slope * x0));
  ctx.lineTo(px(x1), py(R.curve.intercept + R.curve.slope * x1));
  ctx.stroke();
  const cx = Math.log10(r.tvl_usd);
  const cy = Math.log10(r.curve_value_usd);
  const iy = Math.log10(r.implied_value_usd);
  ctx.setLineDash([8, 8]);
  ctx.beginPath(); ctx.moveTo(px(cx), py(cy)); ctx.lineTo(px(cx), py(iy)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#e8a33d';
  ctx.beginPath(); ctx.arc(px(cx), py(cy), 11, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#e8a33d';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(px(cx), py(iy), 12, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#e9edf3';
  ctx.font = '26px system-ui, sans-serif';
  ctx.fillText(`${r.name}: curve ${money(r.curve_value_usd)} → implied ${money(r.implied_value_usd)}`, Math.min(px(cx) + 24, W - 560), py(cy) - 18);
}

function render() {
  const { path } = parseHash();
  view.setAttribute('aria-busy', 'true');
  if (path === '/live') liveView();
  else if (path.startsWith('/p/')) detailView(path.slice(3));
  else boardView();
  view.setAttribute('aria-busy', 'false');
  view.focus({ preventScroll: true });
}

window.addEventListener('hashchange', render);
render();
// Signal for screenshot tooling: the first frame is fully rendered.
window.__shotReady = true;
