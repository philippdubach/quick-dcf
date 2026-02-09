(function () {
  'use strict';

  // ─── Constants ───
  const API_BASE = 'https://query1.finance.yahoo.com/v10/finance/quoteSummary';
  const MODULES = 'financialData,defaultKeyStatistics,incomeStatementHistory,cashflowStatementHistory,price';

  // ─── State ───
  let state = {
    ticker: '',
    rawData: null,
    metrics: null,
    dcfInputs: { growthRate: 10, discountRate: 10, terminalGrowth: 2.5 }
  };

  // ─── DOM Cache ───
  const DOM = {};

  // ─── Helpers ───

  function raw(obj) {
    if (obj == null) return null;
    if (typeof obj === 'number') return obj;
    if (typeof obj === 'object' && 'raw' in obj) return obj.raw;
    return null;
  }

  function formatLarge(n) {
    if (n == null || isNaN(n)) return '--';
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (abs >= 1e12) return sign + '$' + (abs / 1e12).toFixed(2) + 'T';
    if (abs >= 1e9) return sign + '$' + (abs / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return sign + '$' + (abs / 1e3).toFixed(1) + 'K';
    return sign + '$' + abs.toFixed(0);
  }

  function formatRatio(n) {
    if (n == null || isNaN(n)) return '--';
    return n.toFixed(1) + 'x';
  }

  function formatPct(n) {
    if (n == null || isNaN(n)) return '--';
    return (n * 100).toFixed(1) + '%';
  }

  function formatCurrency(n) {
    if (n == null || isNaN(n)) return '--';
    return '$' + n.toFixed(2);
  }

  // ─── API (cookie + crumb auth) ───

  let cachedCrumb = null;

  async function ensureCrumb() {
    if (cachedCrumb) return cachedCrumb;

    // Step 1: Hit a lightweight Yahoo endpoint to establish session cookies
    // fc.yahoo.com returns a minimal response (no scripts/HTML) avoiding CSP noise
    try {
      await fetch('https://fc.yahoo.com/', { credentials: 'include' });
    } catch (e) {
      // Expected to 404 — cookies are still set via response headers
    }

    // Step 2: Fetch crumb token (returned as plain text)
    let response;
    try {
      response = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
        credentials: 'include'
      });
    } catch (e) {
      throw new Error('Network error. Check your connection.');
    }

    if (!response.ok) {
      throw new Error('Failed to authenticate with Yahoo Finance.');
    }

    cachedCrumb = await response.text();
    if (!cachedCrumb || cachedCrumb.length < 5) {
      cachedCrumb = null;
      throw new Error('Failed to get auth token. Try again.');
    }
    return cachedCrumb;
  }

  async function fetchTickerData(ticker) {
    const crumb = await ensureCrumb();
    const url = `${API_BASE}/${encodeURIComponent(ticker.toUpperCase())}?modules=${MODULES}&crumb=${encodeURIComponent(crumb)}`;
    let response;
    try {
      response = await fetch(url, { credentials: 'include' });
    } catch (e) {
      throw new Error('Network error. Check your connection.');
    }

    if (response.status === 401) {
      // Crumb expired — clear and retry once
      cachedCrumb = null;
      const newCrumb = await ensureCrumb();
      const retryUrl = `${API_BASE}/${encodeURIComponent(ticker.toUpperCase())}?modules=${MODULES}&crumb=${encodeURIComponent(newCrumb)}`;
      try {
        response = await fetch(retryUrl, { credentials: 'include' });
      } catch (e) {
        throw new Error('Network error. Check your connection.');
      }
    }

    if (!response.ok) {
      if (response.status === 404) throw new Error(`Ticker "${ticker}" not found`);
      if (response.status === 429) throw new Error('Rate limited. Try again in a moment.');
      throw new Error(`API error (${response.status})`);
    }

    const data = await response.json();
    const result = data?.quoteSummary?.result?.[0];
    if (!result) throw new Error(`No data found for "${ticker}"`);
    return result;
  }

  // ─── Parser ───

  function parseMetrics(data) {
    const fd = data.financialData || {};
    const ks = data.defaultKeyStatistics || {};
    const pr = data.price || {};
    const cf = (data.cashflowStatementHistory?.cashflowStatements || [])[0] || {};
    const inc = data.incomeStatementHistory?.incomeStatementHistory || [];

    const currentPrice = raw(fd.currentPrice) || raw(pr.regularMarketPrice);
    const marketCap = raw(pr.marketCap);
    const sharesOutstanding = raw(ks.sharesOutstanding);
    const enterpriseValue = raw(ks.enterpriseValue);
    const ebitda = raw(fd.ebitda);
    const trailingEps = raw(ks.trailingEps);
    const forwardPE = raw(ks.forwardPE) || raw(fd.forwardPE);

    // FCF: prefer financialData, fallback to cashflow statement
    let freeCashflow = raw(fd.freeCashflow);
    if (freeCashflow == null) {
      const opCash = raw(cf.totalCashFromOperatingActivities);
      const capex = raw(cf.capitalExpenditures); // typically negative
      if (opCash != null && capex != null) freeCashflow = opCash + capex;
    }

    // Revenue growth: prefer financialData, fallback to manual calc
    let revenueGrowth = raw(fd.revenueGrowth);
    if (revenueGrowth == null && inc.length >= 2) {
      const rev0 = raw(inc[0].totalRevenue);
      const rev1 = raw(inc[1].totalRevenue);
      if (rev0 && rev1) revenueGrowth = (rev0 / rev1) - 1;
    }

    // Derived
    const trailingPE = (trailingEps > 0) ? currentPrice / trailingEps : null;
    const evEbitda = (ebitda > 0 && enterpriseValue) ? enterpriseValue / ebitda : null;
    const fcfYield = (marketCap > 0 && freeCashflow != null) ? freeCashflow / marketCap : null;
    const companyName = pr.shortName || pr.longName || state.ticker.toUpperCase();

    return {
      currentPrice, marketCap, sharesOutstanding, enterpriseValue,
      freeCashflow, trailingEps, trailingPE, forwardPE, evEbitda,
      fcfYield, revenueGrowth, ebitda, companyName
    };
  }

  // ─── DCF Engine ───

  function calculateDCF(metrics, inputs) {
    const { freeCashflow, sharesOutstanding, currentPrice } = metrics;
    const g = inputs.growthRate / 100;
    const r = inputs.discountRate / 100;
    const gT = inputs.terminalGrowth / 100;

    if (!freeCashflow || freeCashflow <= 0) return { error: 'negative-fcf' };
    if (!sharesOutstanding) return { error: 'no-shares' };
    if (r <= gT) return { error: 'discount-lte-terminal' };

    // Stage 1: 10-year projection
    const projections = [];
    let pvSum = 0;
    for (let i = 1; i <= 10; i++) {
      const fcf = freeCashflow * Math.pow(1 + g, i);
      const pv = fcf / Math.pow(1 + r, i);
      pvSum += pv;
      projections.push({ year: i, fcf, pv });
    }

    // Stage 2: Terminal value (Gordon Growth)
    const fcf11 = projections[9].fcf * (1 + gT);
    const terminalValue = fcf11 / (r - gT);
    const pvTerminal = terminalValue / Math.pow(1 + r, 10);

    const intrinsicEV = pvSum + pvTerminal;
    const perShare = intrinsicEV / sharesOutstanding;
    const upside = (perShare - currentPrice) / currentPrice;

    return { intrinsicEV, perShare, upside, projections, terminalValue, pvTerminal, error: null };
  }

  // ─── Renderers ───

  function renderMetrics(metrics) {
    const cards = [
      { label: 'Market Cap', value: formatLarge(metrics.marketCap) },
      { label: 'P/E (TTM)', value: formatRatio(metrics.trailingPE) },
      { label: 'P/E (Fwd)', value: formatRatio(metrics.forwardPE) },
      { label: 'EV/EBITDA', value: formatRatio(metrics.evEbitda) },
      { label: 'FCF Yield', value: formatPct(metrics.fcfYield) },
      { label: 'Revenue Growth', value: formatPct(metrics.revenueGrowth) },
    ];
    DOM.metricsGrid.innerHTML = cards.map(c =>
      `<div class="metric-card"><div class="metric-label">${c.label}</div><div class="metric-value">${c.value}</div></div>`
    ).join('');
  }

  function renderDCF(result) {
    if (result.error === 'negative-fcf') {
      DOM.dcfResult.innerHTML = '<div class="dcf-warning">Negative or zero Free Cash Flow. DCF not meaningful for this company.</div>';
      DOM.projectionBody.innerHTML = '';
      return;
    }
    if (result.error === 'no-shares') {
      DOM.dcfResult.innerHTML = '<div class="dcf-warning">Insufficient data (missing shares outstanding) for DCF calculation.</div>';
      DOM.projectionBody.innerHTML = '';
      return;
    }
    if (result.error === 'discount-lte-terminal') {
      DOM.dcfResult.innerHTML = '<div class="dcf-error">Discount rate must be greater than terminal growth rate.</div>';
      DOM.projectionBody.innerHTML = '';
      return;
    }

    const isUp = result.upside >= 0;
    const bgClass = isUp ? 'upside-bg' : 'downside-bg';
    const colorClass = isUp ? 'upside' : 'downside';
    const arrow = isUp ? '\u25B2' : '\u25BC';
    const pctText = (result.upside * 100).toFixed(1) + '%';

    DOM.dcfResult.innerHTML = `
      <div class="dcf-result-box ${bgClass}">
        <div>
          <div class="dcf-value">${formatCurrency(result.perShare)}</div>
          <div style="font-size:10px;color:#767676">Intrinsic Value</div>
        </div>
        <div class="dcf-vs">vs</div>
        <div>
          <div class="dcf-price">${formatCurrency(state.metrics.currentPrice)}</div>
          <div style="font-size:10px;color:#767676">Current Price</div>
        </div>
      </div>
      <div class="dcf-upside ${colorClass}">${arrow} ${pctText} ${isUp ? 'upside' : 'downside'}</div>
      <div class="dcf-terminal">Terminal Value: ${formatLarge(result.terminalValue)} (PV: ${formatLarge(result.pvTerminal)})</div>
    `;

    // Projection table
    DOM.projectionBody.innerHTML = result.projections.map(p =>
      `<tr><td>${p.year}</td><td>${formatLarge(p.fcf)}</td><td>${formatLarge(p.pv)}</td></tr>`
    ).join('');
  }

  // ─── UI State ───

  function showView(view) {
    DOM.loading.classList.toggle('hidden', view !== 'loading');
    DOM.error.classList.toggle('hidden', view !== 'error');
    DOM.results.classList.toggle('hidden', view !== 'results');
  }

  function showError(msg) {
    DOM.error.textContent = msg;
    showView('error');
  }

  // ─── Event Handlers ───

  async function handleSearch() {
    const ticker = DOM.tickerInput.value.trim();
    if (!/^[A-Za-z0-9.]{1,10}$/.test(ticker)) {
      showError('Invalid ticker format');
      return;
    }

    state.ticker = ticker;
    showView('loading');

    try {
      state.rawData = await fetchTickerData(ticker);
      state.metrics = parseMetrics(state.rawData);

      // Seed growth slider from historical revenue growth
      if (state.metrics.revenueGrowth != null) {
        const seeded = Math.round(state.metrics.revenueGrowth * 100 * 2) / 2; // nearest 0.5
        const clamped = Math.max(-10, Math.min(40, seeded));
        DOM.growthRate.value = clamped;
        state.dcfInputs.growthRate = clamped;
        DOM.growthVal.textContent = clamped + '%';
      }

      DOM.companyName.textContent = state.metrics.companyName;
      DOM.currentPrice.textContent = formatCurrency(state.metrics.currentPrice);

      renderMetrics(state.metrics);
      renderDCF(calculateDCF(state.metrics, state.dcfInputs));
      showView('results');

      try { localStorage.setItem('quickdcf_ticker', ticker); } catch (e) { /* ignore */ }
    } catch (err) {
      showError(err.message);
    }
  }

  function onSliderChange() {
    state.dcfInputs.growthRate = parseFloat(DOM.growthRate.value);
    state.dcfInputs.discountRate = parseFloat(DOM.discountRate.value);
    state.dcfInputs.terminalGrowth = parseFloat(DOM.terminalRate.value);

    DOM.growthVal.textContent = state.dcfInputs.growthRate + '%';
    DOM.discountVal.textContent = state.dcfInputs.discountRate + '%';
    DOM.terminalVal.textContent = state.dcfInputs.terminalGrowth + '%';

    if (!state.metrics) return;
    renderDCF(calculateDCF(state.metrics, state.dcfInputs));
  }

  // ─── Init ───

  function init() {
    DOM.disclaimerOverlay = document.getElementById('disclaimer-overlay');
    DOM.acceptBtn = document.getElementById('accept-btn');
    DOM.app = document.getElementById('app');
    DOM.tickerInput = document.getElementById('ticker-input');
    DOM.searchBtn = document.getElementById('search-btn');
    DOM.loading = document.getElementById('loading');
    DOM.error = document.getElementById('error');
    DOM.results = document.getElementById('results');
    DOM.companyName = document.getElementById('company-name');
    DOM.currentPrice = document.getElementById('current-price');
    DOM.metricsGrid = document.getElementById('metrics-grid');
    DOM.growthRate = document.getElementById('growth-rate');
    DOM.discountRate = document.getElementById('discount-rate');
    DOM.terminalRate = document.getElementById('terminal-rate');
    DOM.growthVal = document.getElementById('growth-val');
    DOM.discountVal = document.getElementById('discount-val');
    DOM.terminalVal = document.getElementById('terminal-val');
    DOM.dcfResult = document.getElementById('dcf-result');
    DOM.projectionBody = document.getElementById('projection-body');

    // Wire events
    DOM.searchBtn.addEventListener('click', handleSearch);
    DOM.tickerInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') handleSearch();
    });
    DOM.growthRate.addEventListener('input', onSliderChange);
    DOM.discountRate.addEventListener('input', onSliderChange);
    DOM.terminalRate.addEventListener('input', onSliderChange);

    // Disclaimer gate
    let accepted = false;
    try { accepted = localStorage.getItem('quickdcf_disclaimer_accepted') === '1'; } catch (e) { /* ignore */ }

    if (!accepted) {
      DOM.acceptBtn.addEventListener('click', function () {
        try { localStorage.setItem('quickdcf_disclaimer_accepted', '1'); } catch (e) { /* ignore */ }
        DOM.disclaimerOverlay.classList.add('hidden');
        DOM.app.classList.remove('hidden');
        startApp();
      });
      return;
    }

    DOM.disclaimerOverlay.classList.add('hidden');
    DOM.app.classList.remove('hidden');
    startApp();
  }

  function startApp() {
    DOM.tickerInput.focus();
    try {
      const last = localStorage.getItem('quickdcf_ticker');
      if (last) {
        DOM.tickerInput.value = last;
        handleSearch();
      }
    } catch (e) { /* ignore */ }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
