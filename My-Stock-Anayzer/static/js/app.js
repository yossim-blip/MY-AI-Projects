/* ============================================================
   Stock Analyzer – Frontend App
   ============================================================ */

const API = '';          // same origin
let stocksData     = [];    // cached full list
let sortCol        = null;  // null = use saved custom order from server
let sortDir        = 'asc';
let activeTab      = 'dashboard';
let dragSrc        = null;  // drag-and-drop source element
let selectedSymbol = null;  // currently highlighted row
let chartInstance  = null;  // Chart.js instance

// ── Init ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  setupTabs();
  loadDashboard();
  setupManageForm();
  document.getElementById('btn-refresh-all').addEventListener('click', refreshAll);
  document.getElementById('btn-reset-sort').addEventListener('click', resetSort);
  document.getElementById('btn-analyze').addEventListener('click', () => openChart(selectedSymbol));
  document.getElementById('btn-close-chart').addEventListener('click', closeChart);

  // Portfolio tab
  document.getElementById('btn-save-config')?.addEventListener('click', savePortfolioConfig);
  document.getElementById('btn-calc-rec')?.addEventListener('click', loadRecommendation);
  document.getElementById('btn-add-holding')?.addEventListener('click', openAddHolding);
  document.getElementById('btn-save-holding')?.addEventListener('click', saveHolding);
  document.getElementById('modal-kind')?.addEventListener('change', updateModalKindFields);

  // Click outside the table → deselect any highlighted row
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#stocks-tbody') && !e.target.closest('#btn-analyze')) {
      document.querySelectorAll('#stocks-tbody tr.row-selected')
              .forEach(r => r.classList.remove('row-selected'));
      selectedSymbol = null;
      updateAnalyzeBtn();
    }
  });
});

// ── Tabs ──────────────────────────────────────────────────────────────────────
function setupTabs() {
  document.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
}

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.add('d-none'));
  document.getElementById(`tab-${tab}`).classList.remove('d-none');
  if (tab === 'manage') loadManage();
  if (tab === 'dashboard') loadDashboard();
  if (tab === 'portfolio') loadPortfolio();
}

// ── Dashboard ─────────────────────────────────────────────────────────────────
async function loadDashboard() {
  show('dashboard-loading');
  hide('dashboard-empty');
  hide('dashboard-table-wrap');

  try {
    const stocks = await apiFetch('/api/stocks');
    stocksData = stocks;
    renderDashboard(stocks);
    const now = new Date();
    document.getElementById('last-updated').textContent =
      `Updated ${now.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}`;
  } catch (e) {
    showToast('Failed to load stocks: ' + e.message, 'danger');
    hide('dashboard-loading');
  }
}

function renderDashboard(stocks) {
  hide('dashboard-loading');

  if (!stocks || stocks.length === 0) {
    show('dashboard-empty');
    return;
  }

  show('dashboard-table-wrap');
  document.getElementById('stock-count').textContent = `${stocks.length} stock${stocks.length !== 1 ? 's' : ''} tracked`;

  setupSortHeaders();
  setupColumnResize();
  renderTableBody(stocks);
}

function setupSortHeaders() {
  document.querySelectorAll('th.sortable').forEach(th => {
    th.onclick = () => {
      const col = th.dataset.col;
      if (sortCol === col && sortDir === 'desc') {
        sortCol = null;
        sortDir = 'asc';
      } else if (sortCol === col) {
        sortDir = 'desc';
      } else {
        sortCol = col;
        sortDir = 'asc';
      }
      document.querySelectorAll('th.sortable').forEach(h => {
        h.classList.remove('sort-asc', 'sort-desc');
      });
      if (sortCol !== null) {
        th.classList.add(sortDir === 'asc' ? 'sort-asc' : 'sort-desc');
      }
      updateResetSortBtn();
      renderTableBody(stocksData);
    };
  });
}

function updateResetSortBtn() {
  const btn = document.getElementById('btn-reset-sort');
  if (btn) btn.classList.toggle('d-none', sortCol === null);
}

function resetSort() {
  sortCol = null;
  sortDir = 'asc';
  document.querySelectorAll('th.sortable').forEach(h => h.classList.remove('sort-asc', 'sort-desc'));
  updateResetSortBtn();
  renderTableBody(stocksData);
}

// ── Column resizing ────────────────────────────────────────────────────────────
function setupColumnResize() {
  const table   = document.getElementById('stocks-table');
  const headers = [...table.querySelectorAll('thead th')];

  headers.forEach((th, i) => {
    // Only attach once
    if (th.querySelector('.col-resize-handle')) return;

    th.style.position = 'relative';

    // Restore saved width
    const saved = localStorage.getItem(`stock-col-${i}`);
    if (saved) th.style.width = saved;

    // Create drag handle
    const handle = document.createElement('span');
    handle.className = 'col-resize-handle';
    handle.title = 'Drag to resize · Double-click to reset';
    th.appendChild(handle);

    // Drag to resize
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();

      const startX = e.pageX;
      const startW = th.offsetWidth;
      table.classList.add('col-resizing');

      const onMove = (e) => {
        const newW = Math.max(40, startW + (e.pageX - startX));
        th.style.width = newW + 'px';
      };

      const onUp = () => {
        table.classList.remove('col-resizing');
        localStorage.setItem(`stock-col-${i}`, th.style.width);
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    // Double-click to reset column to auto
    handle.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      th.style.width = '';
      localStorage.removeItem(`stock-col-${i}`);
    });
  });
}

function renderTableBody(stocks) {
  // If no column selected, use the server's custom order (sort_order from DB)
  const sorted = sortCol === null ? [...stocks] : [...stocks].sort((a, b) => {
    let va = a[sortCol], vb = b[sortCol];
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    if (typeof va === 'string') va = va.toLowerCase();
    if (typeof vb === 'string') vb = vb.toLowerCase();
    if (va < vb) return sortDir === 'asc' ? -1 : 1;
    if (va > vb) return sortDir === 'asc' ? 1 : -1;
    return 0;
  });

  const tbody = document.getElementById('stocks-tbody');
  tbody.innerHTML = sorted.map((s, i) => {
    const close    = s.last_close != null ? fmtPrice(s.last_close, s.currency) : '—';
    const chgCls   = s.trend === 'up' ? 'change-up' : s.trend === 'down' ? 'change-down' : 'text-muted';
    const date     = s.last_date ? s.last_date : '—';
    const movement = movementCell(s);
    const row = `<tr class="stock-row" data-symbol="${s.symbol}" style="cursor:pointer">
      <td><span class="fw-bold">${s.symbol}</span></td>
      <td class="text-muted">${s.name || '—'}</td>
      <td class="fw-semibold">${close}</td>
      <td class="${chgCls}">${movement}</td>
      <td>${smaCell(s.sma_150, s.last_close, s.currency)}</td>
      <td class="fw-semibold">${s.year_high != null ? fmtPrice(s.year_high, s.currency, 2) : '<span class="text-muted small">N/A</span>'}</td>
      <td>${distCell(s.sma_dist_pct, s.sma_gap, s.currency)}</td>
      <td>${distCell(s.high_dist_pct, s.high_gap, s.currency)}</td>
      <td>${tomNashCell(s.tom_nash)}</td>
      <td>${weightCell(s.dca_weight)}</td>
      <td class="text-muted">${date}</td>
      <td class="text-muted">${s.last_updated || '—'}</td>
      <td>
        <span class="col-currency">${s.currency || '—'}</span>
        ${s.market ? `<span class="col-market-sep">·</span><span class="col-market market-${s.market}">${s.market}</span>` : ''}
      </td>
    </tr>`;
    const sep = s.group_after
      ? `<tr class="group-separator-row"><td colspan="100"></td></tr>`
      : '';
    return row + sep;
  }).join('');

  // Row highlight — click to select, click again or outside to deselect
  tbody.querySelectorAll('tr.stock-row').forEach(tr => {
    tr.addEventListener('click', () => {
      const sym     = tr.dataset.symbol;
      const already = tr.classList.contains('row-selected');
      tbody.querySelectorAll('tr.row-selected').forEach(r => r.classList.remove('row-selected'));
      if (!already) {
        tr.classList.add('row-selected');
        selectedSymbol = sym;
      } else {
        selectedSymbol = null;
      }
      updateAnalyzeBtn();
      // If chart is open, update it to the newly selected stock
      if (selectedSymbol && !document.getElementById('chart-panel').classList.contains('d-none')) {
        openChart(selectedSymbol);
      }
    });
  });
}

function trendIcon(trend) {
  if (trend === 'up')   return '<span class="trend-up"><i class="bi bi-arrow-up-circle-fill"></i> Up</span>';
  if (trend === 'down') return '<span class="trend-down"><i class="bi bi-arrow-down-circle-fill"></i> Down</span>';
  return '<span class="trend-flat"><i class="bi bi-dash-circle"></i> Flat</span>';
}

function movementCell(s) {
  if (s.change == null && s.change_pct == null) {
    return '<span class="text-muted">—</span>';
  }
  const iconCls = s.trend === 'up'   ? 'movement-icon-up   bi bi-arrow-up-circle-fill'
                : s.trend === 'down' ? 'movement-icon-down bi bi-arrow-down-circle-fill'
                :                      'movement-icon-flat bi bi-dash-circle';
  const chg    = s.change     != null ? fmtChange(s.change, s.currency) : '—';
  const chgPct = s.change_pct != null ? fmtChangePct(s.change_pct)      : '—';
  return `<i class="${iconCls} me-1"></i>`
       + `<span class="fw-bold">${chgPct}</span>`
       + `<span class="movement-pct ms-1">(${chg})</span>`;
}

function smaCell(sma, lastClose, currency) {
  if (sma == null) return '<span class="text-muted small">N/A</span>';
  const val = fmtPrice(sma, currency, 2);
  if (lastClose == null) return `<span class="fw-semibold">${val}</span>`;
  const above = lastClose > sma;
  const cls   = above ? 'sma-above' : 'sma-below';
  const icon  = above ? '<i class="bi bi-arrow-up-short"></i>' : '<i class="bi bi-arrow-down-short"></i>';
  const title = above ? 'Price is above SMA-150 (bullish)' : 'Price is below SMA-150 (bearish)';
  return `<span class="fw-semibold">${val}</span> `
       + `<span class="${cls}" title="${title}">${icon}</span>`;
}

function tomNashCell(signal) {
  if (!signal) return '<span class="text-muted small">N/A</span>';
  const cfg = {
    '2xDCA':   { cls: 'tom-nash-2x',   icon: 'bi-arrow-up-circle-fill',   label: '2× (buy)' },
    'DCA':     { cls: 'tom-nash-dca',  icon: 'bi-circle-fill',            label: '1×'       },
    '1/2 DCA': { cls: 'tom-nash-half', icon: 'bi-arrow-down-circle-fill', label: '½×'       },
  };
  const { cls, icon, label } = cfg[signal] || { cls: '', icon: 'bi-circle', label: signal };
  return `<span class="tom-nash-badge ${cls}"><i class="bi ${icon} me-1"></i>${label}</span>`;
}

function weightCell(weight) {
  if (weight == null) return '<span class="text-muted small">N/A</span>';
  const cls = weight >= 2 ? 'dca-weight-high'
            : weight <= 0.5 ? 'dca-weight-low'
            : 'dca-weight-mid';
  return `<span class="dca-weight ${cls}">${weight.toFixed(1)}</span>`;
}

function distCell(pct, gap, currency) {
  if (pct == null || gap == null) return '<span class="text-muted small">N/A</span>';
  const positive = pct >= 0;
  const cls      = positive ? 'change-up' : 'change-down';
  const pctSign  = positive ? '+' : '';
  const gapSign  = gap >= 0 ? '+' : '-';
  const sym      = currencySymbol(currency);
  const gapAbs   = Math.abs(gap).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
  return `<span class="${cls} fw-bold">${pctSign}${pct.toFixed(2)}%</span>`
       + `<span class="movement-pct ms-1">(${gapSign}${sym}${gapAbs})</span>`;
}

// ── Manage Stocks ──────────────────────────────────────────────────────────────
async function loadManage() {
  show('manage-loading');
  hide('manage-empty');
  document.getElementById('managed-stocks-list').innerHTML = '';

  try {
    const stocks = await apiFetch('/api/stocks');
    stocksData = stocks;
    renderManageList(stocks);
  } catch (e) {
    showToast('Failed to load stocks: ' + e.message, 'danger');
    hide('manage-loading');
  }
}

function renderManageList(stocks) {
  hide('manage-loading');
  document.getElementById('tracked-count').textContent = stocks.length;

  const list = document.getElementById('managed-stocks-list');
  if (!stocks || stocks.length === 0) {
    show('manage-empty');
    list.innerHTML = '';
    return;
  }
  hide('manage-empty');

  list.innerHTML = stocks.map(s => `
    <li class="list-group-item managed-stock-item" id="manage-item-${s.symbol}"
        draggable="true" data-symbol="${s.symbol}">
      <div class="d-flex align-items-center gap-2 flex-grow-1 overflow-hidden">
        <span class="drag-handle" title="Drag to reorder">
          <i class="bi bi-grip-vertical"></i>
        </span>
        <div class="overflow-hidden">
          <span class="managed-stock-symbol">${s.symbol}</span>
          <span class="managed-stock-meta ms-2">${s.name || ''}</span>
          <br/>
          <span class="managed-stock-meta">
            ${s.market ? `<i class="bi bi-building me-1"></i>${s.market}` : ''}
            ${s.currency ? `&nbsp;&nbsp;<i class="bi bi-currency-exchange me-1"></i>${s.currency}` : ''}
            ${s.last_date ? `&nbsp;&nbsp;<i class="bi bi-calendar3 me-1"></i>Last: ${s.last_date}` : ''}
          </span>
        </div>
      </div>
      <div class="d-flex gap-2 flex-shrink-0">
        <button class="btn btn-sm ${s.group_after ? 'btn-secondary' : 'btn-outline-secondary'}"
                onclick="toggleSeparator('${s.symbol}')"
                title="${s.group_after ? 'Remove group separator after this stock' : 'Add group separator after this stock'}">
          <i class="bi bi-layout-split"></i>
        </button>
        <button class="btn btn-sm btn-outline-primary" onclick="refreshSingle('${s.symbol}')" title="Refresh data">
          <i class="bi bi-arrow-clockwise"></i>
        </button>
        <button class="btn btn-sm btn-outline-danger" onclick="removeStock('${s.symbol}')" title="Remove stock">
          <i class="bi bi-trash3"></i>
        </button>
      </div>
    </li>
    ${s.group_after ? `<li class="list-group-item p-0 manage-separator-row"><div class="manage-separator-line"></div></li>` : ''}
    `).join('');

  attachDragEvents();
}

// ── Drag-and-drop reordering ───────────────────────────────────────────────────
function attachDragEvents() {
  document.querySelectorAll('#managed-stocks-list [draggable="true"]').forEach(item => {
    item.addEventListener('dragstart',  onDragStart);
    item.addEventListener('dragover',   onDragOver);
    item.addEventListener('dragleave',  onDragLeave);
    item.addEventListener('drop',       onDrop);
    item.addEventListener('dragend',    onDragEnd);
  });
}

function onDragStart(e) {
  dragSrc = this;
  this.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', this.dataset.symbol);
}

function onDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  if (this !== dragSrc) this.classList.add('drag-over');
}

function onDragLeave() {
  this.classList.remove('drag-over');
}

async function onDrop(e) {
  e.preventDefault();
  this.classList.remove('drag-over');
  if (!dragSrc || dragSrc === this) return;

  const list = document.getElementById('managed-stocks-list');
  const items = [...list.querySelectorAll('[draggable="true"]')];
  const srcIdx = items.indexOf(dragSrc);
  const tgtIdx = items.indexOf(this);

  // Re-insert dragged element before or after target
  if (srcIdx < tgtIdx) {
    list.insertBefore(dragSrc, this.nextSibling);
  } else {
    list.insertBefore(dragSrc, this);
  }

  // Persist new order to backend
  const newOrder = [...list.querySelectorAll('[draggable="true"]')].map(el => el.dataset.symbol);
  try {
    await apiFetch('/api/stocks/reorder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols: newOrder }),
    });
    showToast('Order saved.', 'success');
  } catch (err) {
    showToast('Failed to save order: ' + err.message, 'danger');
  }
}

function onDragEnd() {
  this.classList.remove('dragging');
  document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
  dragSrc = null;
}

function setupManageForm() {
  // ── Symbol Lookup ──────────────────────────────────────────────────────────
  const btnLookup  = document.getElementById('btn-lookup');
  const inputSym   = document.getElementById('input-symbol');

  btnLookup.addEventListener('click', async () => {
    const symbol = inputSym.value.trim().toUpperCase();
    if (!symbol) { inputSym.focus(); return; }
    setLookupLoading(true);
    hide('lookup-result');
    hide('lookup-error');
    try {
      const info = await apiFetch(`/api/stocks/lookup?symbol=${encodeURIComponent(symbol)}`);
      // Fill name preview
      document.getElementById('lookup-name').textContent     = info.name;
      document.getElementById('lookup-market').textContent   = info.market || '—';
      document.getElementById('lookup-currency').textContent = info.currency || '—';
      document.getElementById('lookup-result').className = 'alert alert-success py-2 mb-2 small';
      show('lookup-result');
      // Auto-fill market & currency if empty
      const mktInput = document.getElementById('input-market');
      const curInput = document.getElementById('input-currency');
      if (!mktInput.value) mktInput.value = info.market || '';
      if (!curInput.value) curInput.value = info.currency || '';
    } catch (err) {
      document.getElementById('lookup-error').textContent = err.message;
      show('lookup-error');
    } finally {
      setLookupLoading(false);
    }
  });

  // Trigger lookup on Enter inside the symbol field
  inputSym.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); btnLookup.click(); }
  });

  // Clear preview when symbol changes
  inputSym.addEventListener('input', () => {
    hide('lookup-result');
    hide('lookup-error');
    document.getElementById('input-market').value   = '';
    document.getElementById('input-currency').value = '';
  });

  // ── Add Stock form submit ──────────────────────────────────────────────────
  document.getElementById('add-stock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const symbol   = document.getElementById('input-symbol').value.trim().toUpperCase();
    const market   = document.getElementById('input-market').value.trim();
    const currency = document.getElementById('input-currency').value.trim().toUpperCase();

    if (!symbol) {
      showFormError('Please enter a stock symbol.');
      return;
    }

    hide('add-error');
    hide('add-success');
    setAddBtnLoading(true);

    try {
      const res = await apiFetch('/api/stocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, market: market || null, currency: currency || null }),
      });
      showFormSuccess(`Added ${res.symbol} — ${res.name}. Fetched ${res.new_records} price records.`);
      document.getElementById('add-stock-form').reset();
      loadManage();
    } catch (e) {
      showFormError(e.message);
    } finally {
      setAddBtnLoading(false);
    }
  });
}

async function toggleSeparator(symbol) {
  try {
    await apiFetch(`/api/stocks/${symbol}/separator`, { method: 'PATCH' });
    loadManage();
    if (activeTab === 'dashboard') loadDashboard();
  } catch (e) {
    showToast(`Failed to update separator: ${e.message}`, 'danger');
  }
}

async function removeStock(symbol) {
  if (!confirm(`Remove ${symbol} and all its data?`)) return;
  try {
    await apiFetch(`/api/stocks/${symbol}`, { method: 'DELETE' });
    showToast(`${symbol} removed.`, 'secondary');
    loadManage();
    if (activeTab === 'dashboard') loadDashboard();
  } catch (e) {
    showToast(`Failed to remove ${symbol}: ${e.message}`, 'danger');
  }
}

async function refreshSingle(symbol) {
  const item = document.getElementById(`manage-item-${symbol}`);
  if (item) item.classList.add('refreshing');
  try {
    const res = await apiFetch(`/api/stocks/${symbol}/refresh`, { method: 'POST' });
    showToast(`${symbol}: ${res.new_records} new record${res.new_records !== 1 ? 's' : ''} fetched.`, 'success');
    loadManage();
    if (activeTab === 'dashboard') loadDashboard();
  } catch (e) {
    showToast(`Failed to refresh ${symbol}: ${e.message}`, 'danger');
  } finally {
    if (item) item.classList.remove('refreshing');
  }
}

async function refreshAll() {
  const btn = document.getElementById('btn-refresh-all');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Refreshing\u2026';
  try {
    const results = await apiFetch('/api/refresh-all', { method: 'POST' });
    const entries = Object.entries(results);
    const failed  = entries.filter(([, r]) => r.status === 'error');
    const total   = entries.reduce((sum, [, r]) => sum + (r.new_records || 0), 0);
    if (failed.length) {
      // Surface per-symbol failures instead of reporting a false success.
      const names = failed.map(([sym]) => sym).join(', ');
      showToast(`Refresh failed for ${failed.length}/${entries.length} (${names}): ${failed[0][1].error}`, 'danger');
    } else {
      showToast(`Refreshed ${entries.length} stocks, ${total} new records.`, 'success');
    }
    loadDashboard();
    if (activeTab === 'manage') loadManage();
  } catch (e) {
    showToast('Refresh failed: ' + e.message, 'danger');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-arrow-clockwise me-1"></i>Refresh All';
  }
}

// ── Chart ─────────────────────────────────────────────────────────────────────

function updateAnalyzeBtn() {
  document.getElementById('btn-analyze').classList.toggle('d-none', !selectedSymbol);
}

async function openChart(symbol) {
  if (!symbol) return;
  const stock = stocksData.find(s => s.symbol === symbol);
  const name  = stock ? stock.name : symbol;

  show('chart-panel');
  show('chart-loading');
  document.getElementById('chart-title').textContent =
    `📈 ${symbol}${name && name !== symbol ? ' — ' + name : ''}  ·  Last 12 Months`;

  try {
    // Fetch full 2 years so SMA-150 has proper warm-up across the entire displayed year
    const history = await apiFetch(`/api/stocks/${symbol}/history?days=730`);
    if (!history || history.length === 0) {
      showToast(`No price history for ${symbol}`, 'warning');
      hide('chart-loading');
      return;
    }

    // Compute rolling SMA-150 over full 400-day set
    const allCloses = history.map(r => r.close);
    const allSMA    = computeRollingSMA(allCloses, 150);

    // Trim to last 365 days for display
    const cutIdx  = Math.max(0, history.length - 365);
    const dates   = history.slice(cutIdx).map(r => r.date);
    const closes  = allCloses.slice(cutIdx);
    const sma150  = allSMA.slice(cutIdx);

    renderChart(symbol, dates, closes, sma150, stock?.currency);
  } catch (e) {
    showToast(`Chart error: ${e.message}`, 'danger');
  } finally {
    hide('chart-loading');
  }
}

function closeChart() {
  hide('chart-panel');
  if (chartInstance) { chartInstance.destroy(); chartInstance = null; }
}

function computeRollingSMA(values, period) {
  return values.map((_, i) => {
    if (i < period - 1) return null;
    const slice = values.slice(i - period + 1, i + 1);
    return slice.reduce((sum, v) => sum + v, 0) / period;
  });
}

function renderChart(symbol, dates, closes, sma150, currency) {
  const ctx = document.getElementById('stock-chart').getContext('2d');
  if (chartInstance) { chartInstance.destroy(); chartInstance = null; }

  const sym = currencySymbol(currency);

  chartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: dates,
      datasets: [
        {
          label: `${symbol} Close`,
          data: closes,
          borderColor: '#0d6efd',
          backgroundColor: 'rgba(13,110,253,0.07)',
          fill: true,
          tension: 0.2,
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 2,
          order: 1,
        },
        {
          label: 'SMA-150',
          data: sma150,
          borderColor: '#fd7e14',
          backgroundColor: 'transparent',
          fill: false,
          tension: 0.2,
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 2,
          borderDash: [6, 3],
          order: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) =>
              `${ctx.dataset.label}: ${sym}${Number(ctx.parsed.y).toLocaleString(undefined, {minimumFractionDigits:2, maximumFractionDigits:2})}`,
          },
        },
      },
      scales: {
        x: {
          ticks: {
            maxTicksLimit: 12,
            maxRotation: 0,
            font: { size: 11 },
          },
          grid: { color: 'rgba(0,0,0,0.04)' },
        },
        y: {
          position: 'right',
          ticks: {
            font: { size: 11 },
            callback: (v) => `${sym}${Number(v).toLocaleString(undefined, {minimumFractionDigits:2, maximumFractionDigits:2})}`,
          },
          grid: { color: 'rgba(0,0,0,0.04)' },
        },
      },
    },
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────
async function apiFetch(path, options = {}) {
  const res = await fetch(API + path, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
  return data;
}

function fmtPrice(val, currency, decimals = 4) {
  if (val == null) return '\u2014';
  const sym = currencySymbol(currency);
  return `${sym}${Number(val).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: decimals})}`;
}

function fmtChange(val, currency) {
  if (val == null) return '\u2014';
  const sym = currencySymbol(currency);
  const sign = val >= 0 ? '+' : '';
  return `${sign}${sym}${Number(val).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 4})}`;
}

function fmtChangePct(val) {
  if (val == null) return '\u2014';
  const sign = val >= 0 ? '+' : '';
  return `${sign}${Number(val).toFixed(2)}%`;
}

function currencySymbol(currency) {
  const map = { USD: '$', EUR: '\u20ac', GBP: '\u00a3', JPY: '\u00a5', ILS: '\u20aa' };
  return map[currency] || '';
}

function show(id) { document.getElementById(id)?.classList.remove('d-none'); }
function hide(id) { document.getElementById(id)?.classList.add('d-none'); }

function showFormError(msg) {
  const el = document.getElementById('add-error');
  el.textContent = msg;
  el.classList.remove('d-none');
}
function showFormSuccess(msg) {
  const el = document.getElementById('add-success');
  el.textContent = msg;
  el.classList.remove('d-none');
}

function setLookupLoading(loading) {
  const btn     = document.getElementById('btn-lookup');
  const spinner = document.getElementById('btn-lookup-spinner');
  const icon    = document.getElementById('btn-lookup-icon');
  btn.disabled  = loading;
  spinner.classList.toggle('d-none', !loading);
  icon.classList.toggle('d-none', loading);
}

function setAddBtnLoading(loading) {
  const btn = document.getElementById('btn-add');
  const spinner = document.getElementById('btn-add-spinner');
  btn.disabled = loading;
  spinner.classList.toggle('d-none', !loading);
}

function showToast(message, type = 'primary') {
  const container = document.getElementById('toast-container');
  const id = 'toast-' + Date.now();
  const html = `
    <div id="${id}" class="toast align-items-center text-bg-${type} border-0" role="alert">
      <div class="d-flex">
        <div class="toast-body">${message}</div>
        <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button>
      </div>
    </div>`;
  container.insertAdjacentHTML('beforeend', html);
  const toastEl = document.getElementById(id);
  const toast = new bootstrap.Toast(toastEl, { delay: 4000 });
  toast.show();
  toastEl.addEventListener('hidden.bs.toast', () => toastEl.remove());
}

// ── Portfolio ─────────────────────────────────────────────────────────────────

let portfolioChartAlloc = null;
let portfolioChartDonut = null;
let portfolioData       = null;   // last loaded summary
let holdingsSortCol     = null;
let holdingsSortDir     = 'asc';
window.window.portfolioDetailChart = null;   // bucket drill-down chart (window to avoid let scope conflicts)

async function loadPortfolio() {
  show('portfolio-loading');
  hide('portfolio-content');
  try {
    const fxOverride = parseFloat(document.getElementById('cfg-fx').value) || undefined;
    const url = fxOverride ? `/api/portfolio?fx=${fxOverride}` : '/api/portfolio';
    portfolioData = await apiFetch(url);
    renderPortfolioConfig(portfolioData.config, portfolioData.fx);
    renderBucketCards(portfolioData.buckets, portfolioData.grand_total);
    renderAllocationChart(portfolioData.buckets);
    renderDonutChart(portfolioData.buckets);
    renderHoldingsTable(portfolioData.holdings, portfolioData.buckets, portfolioData.grand_total);
    document.getElementById('rec-budget').value = portfolioData.config.monthly_budget || 7000;
    await loadRecommendation();
    hide('portfolio-loading');
    show('portfolio-content');
  } catch (e) {
    showToast('Failed to load portfolio: ' + e.message, 'danger');
    hide('portfolio-loading');
  }
}

function renderPortfolioConfig(cfg, liveFx) {
  document.getElementById('cfg-indexes').value = cfg.target_indexes ?? 40;
  document.getElementById('cfg-stocks').value  = cfg.target_stocks  ?? 55;
  document.getElementById('cfg-crypto').value  = cfg.target_crypto  ?? 5;
  document.getElementById('cfg-budget').value  = cfg.monthly_budget ?? 7000;
  document.getElementById('fx-live-label').textContent = `(live: ${Number(liveFx).toFixed(4)})`;
  if (cfg.fx_usd_nis && Math.abs(cfg.fx_usd_nis - liveFx) > 0.0001) {
    document.getElementById('cfg-fx').value = cfg.fx_usd_nis;
  }
}

function renderBucketCards(buckets, grandTotal) {
  const labels = { indexes: 'Indexes', stocks: 'Stocks', crypto: 'Crypto' };
  const icons  = { indexes: 'bi-bar-chart-steps', stocks: 'bi-graph-up-arrow', crypto: 'bi-currency-bitcoin' };
  const wrap   = document.getElementById('bucket-cards');
  wrap.innerHTML = Object.entries(buckets).map(([key, b]) => {
    const gapCls    = b.gap_pct > 0 ? 'text-success' : b.gap_pct < 0 ? 'text-danger' : 'text-muted';
    const gapSign   = b.gap_pct > 0 ? '+' : '';
    const gapNisSgn = b.gap_nis > 0 ? '+' : '';
    return `
      <div class="col-md-4">
        <div class="card h-100 portfolio-bucket-card">
          <div class="card-body">
            <div class="d-flex align-items-center gap-2 mb-2">
              <i class="bi ${icons[key]} fs-5 text-muted"></i>
              <span class="fw-bold">${labels[key]}</span>
            </div>
            <div class="fs-4 fw-bold">₪${Number(b.value_nis).toLocaleString(undefined,{maximumFractionDigits:0})}</div>
            <div class="small text-muted mb-1">${b.current_pct.toFixed(1)}% of portfolio · target ${b.target_pct}%</div>
            <div class="small ${gapCls} fw-semibold">
              Gap: ${gapSign}${b.gap_pct.toFixed(1)}pp
              (${gapNisSgn}₪${Math.abs(b.gap_nis).toLocaleString(undefined,{maximumFractionDigits:0})})
            </div>
          </div>
        </div>
      </div>`;
  }).join('');
}

function renderAllocationChart(buckets) {
  const ctx = document.getElementById('chart-allocation').getContext('2d');
  if (portfolioChartAlloc)  { portfolioChartAlloc.destroy();  portfolioChartAlloc  = null; }
  if (window.portfolioDetailChart) { window.portfolioDetailChart.destroy(); window.portfolioDetailChart = null; }
  document.getElementById('allocation-detail').classList.add('d-none');
  const labels  = ['Indexes', 'Stocks', 'Crypto'];
  const current = Object.values(buckets).map(b => b.current_pct);
  const target  = Object.values(buckets).map(b => b.target_pct);
  const bucketKeys = Object.keys(buckets);
  portfolioChartAlloc = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Current %', data: current, backgroundColor: 'rgba(13,110,253,0.7)', borderRadius: 4 },
        { label: 'Target %',  data: target,  backgroundColor: 'rgba(108,117,125,0.4)', borderRadius: 4 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: true,
      plugins: {
        legend: { position: 'top' },
        tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.parsed.y.toFixed(1)}%` } },
      },
      scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => v + '%' } } },
      onClick: (e, elements) => {
        if (!elements.length) {
          document.getElementById('allocation-detail').classList.add('d-none');
          if (window.portfolioDetailChart) { window.portfolioDetailChart.destroy(); window.portfolioDetailChart = null; }
          return;
        }
        const key = bucketKeys[elements[0].index];
        const b   = buckets[key];
        const budget       = portfolioData?.config?.monthly_budget || 7000;
        const bucketBudget = Math.round(budget * b.target_pct / 100);
        const bucketNames  = { indexes: 'Indexes', stocks: 'Stocks', crypto: 'Crypto' };
        const gapCls  = b.gap_pct > 0 ? 'text-success' : b.gap_pct < 0 ? 'text-danger' : 'text-muted';
        const gapSign = b.gap_pct > 0 ? '+' : '';
        const nisSign = b.gap_nis > 0 ? '+' : '';

        // Holdings in this bucket, sorted by value desc
        const bHoldings = (portfolioData?.holdings || [])
          .filter(h => h.bucket === key)
          .map(h => ({
            ...h,
            pct_bucket: b.value_nis > 0 ? h.value_nis / b.value_nis * 100 : 0,
            pct_total:  portfolioData.grand_total > 0 ? h.value_nis / portfolioData.grand_total * 100 : 0,
          }))
          .sort((a, c) => c.value_nis - a.value_nis);

        document.getElementById('allocation-detail').innerHTML = `
          <div class="border-top pt-3 mt-2">
            <!-- Summary row -->
            <div class="d-flex flex-wrap align-items-center gap-3 mb-3 small">
              <span class="fw-bold fs-6">${bucketNames[key]}</span>
              <span>Value: <b>₪${Number(b.value_nis).toLocaleString(undefined,{maximumFractionDigits:0})}</b></span>
              <span>Current: <b>${b.current_pct.toFixed(1)}%</b></span>
              <span>Target: <b>${b.target_pct}%</b></span>
              <span class="${gapCls}">Gap: <b>${gapSign}${b.gap_pct.toFixed(1)}pp</b>
                (${nisSign}₪${Math.abs(b.gap_nis).toLocaleString(undefined,{maximumFractionDigits:0})})</span>
              <span class="text-primary">Monthly budget: <b>₪${bucketBudget.toLocaleString()}</b></span>
            </div>
            <!-- Chart + table -->
            <div class="row g-3 align-items-start">
              <div class="col-lg-5">
                <canvas id="chart-bucket-detail"></canvas>
              </div>
              <div class="col-lg-7">
                <table class="table table-sm small mb-0 align-middle">
                  <thead class="table-secondary">
                    <tr>
                      <th>Holding</th>
                      <th class="text-end">Value (NIS)</th>
                      <th class="text-end">% Bucket</th>
                      <th class="text-end">% Total</th>
                      <th>Tom</th>
                      <th class="text-end">Weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${bHoldings.map(h => {
                      const wCls = h.tom_weight >= 2 ? 'dca-weight-high' : h.tom_weight <= 0.5 ? 'dca-weight-low' : 'dca-weight-mid';
                      return `<tr>
                        <td class="fw-semibold">${h.label}</td>
                        <td class="text-end">₪${Number(h.value_nis).toLocaleString(undefined,{maximumFractionDigits:0})}</td>
                        <td class="text-end">${h.pct_bucket.toFixed(1)}%</td>
                        <td class="text-end">${h.pct_total.toFixed(1)}%</td>
                        <td>${h.tom_action ? tomNashCell(h.tom_action) : '<span class="text-muted">—</span>'}</td>
                        <td class="text-end">${h.tom_weight != null
                          ? `<span class="dca-weight ${wCls}">${h.tom_weight.toFixed(1)}</span>`
                          : '<span class="text-muted">—</span>'}</td>
                      </tr>`;
                    }).join('')}
                  </tbody>
                  <tfoot class="table-light fw-semibold">
                    <tr>
                      <td>Total</td>
                      <td class="text-end">₪${Number(b.value_nis).toLocaleString(undefined,{maximumFractionDigits:0})}</td>
                      <td class="text-end">100%</td>
                      <td class="text-end">${b.current_pct.toFixed(1)}%</td>
                      <td colspan="2"></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>`;
        document.getElementById('allocation-detail').classList.remove('d-none');

        // Horizontal bar chart — one bar per holding
        if (window.portfolioDetailChart) { window.portfolioDetailChart.destroy(); window.portfolioDetailChart = null; }
        const COLORS = ['#0d6efd','#198754','#fd7e14','#6f42c1','#20c997','#dc3545','#ffc107','#0dcaf0','#adb5bd'];
        const detailCtx = document.getElementById('chart-bucket-detail').getContext('2d');
        window.portfolioDetailChart = new Chart(detailCtx, {
          type: 'bar',
          data: {
            labels: bHoldings.map(h => h.label),
            datasets: [{
              label: 'Value (NIS)',
              data: bHoldings.map(h => h.value_nis),
              backgroundColor: bHoldings.map((_, i) => COLORS[i % COLORS.length]),
              borderRadius: 4,
            }],
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { display: false },
              tooltip: {
                callbacks: {
                  label: ctx => {
                    const pct = b.value_nis > 0 ? (ctx.parsed.x / b.value_nis * 100).toFixed(1) : 0;
                    return ` ₪${Number(ctx.parsed.x).toLocaleString(undefined,{maximumFractionDigits:0})} (${pct}%)`;
                  },
                },
              },
            },
            scales: {
              x: {
                ticks: {
                  font: { size: 10 },
                  callback: v => '₪' + (v >= 1000 ? Math.round(v/1000) + 'k' : v),
                },
              },
              y: { ticks: { font: { size: 11 } } },
            },
          },
        });
        // Set canvas height proportional to number of holdings
        document.getElementById('chart-bucket-detail').style.height = Math.max(120, bHoldings.length * 36) + 'px';
      },
    },
  });
}

function renderDonutChart(buckets) {
  const ctx = document.getElementById('chart-donut').getContext('2d');
  if (portfolioChartDonut) { portfolioChartDonut.destroy(); portfolioChartDonut = null; }
  const labels = ['Indexes', 'Stocks', 'Crypto'];
  const values = Object.values(buckets).map(b => b.value_nis);
  const total = values.reduce((a, b) => a + b, 0);
  portfolioChartDonut = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: ['rgba(13,110,253,0.8)', 'rgba(25,135,84,0.8)', 'rgba(255,193,7,0.85)'],
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => {
              const val = ctx.parsed;
              const pct = total > 0 ? (val / total * 100).toFixed(1) : 0;
              return ` ₪${Number(val).toLocaleString(undefined,{maximumFractionDigits:0})} (${pct}%)`;
            },
          },
        },
      },
    },
  });
  // Custom legend with values + percentages
  const colors = ['rgba(13,110,253,0.8)', 'rgba(25,135,84,0.8)', 'rgba(255,193,7,0.85)'];
  document.getElementById('donut-legend').innerHTML = labels.map((lbl, i) => {
    const val = values[i];
    const pct = total > 0 ? (val / total * 100).toFixed(1) : '0.0';
    return `<div class="d-flex align-items-center justify-content-between py-1 border-bottom border-light">
      <div class="d-flex align-items-center gap-2">
        <span style="display:inline-block;width:11px;height:11px;border-radius:2px;background:${colors[i]};flex-shrink:0"></span>
        <span class="text-muted">${lbl}</span>
      </div>
      <div class="text-end ms-3">
        <span class="fw-semibold">₪${Number(val).toLocaleString(undefined,{maximumFractionDigits:0})}</span>
        <span class="text-muted ms-2">${pct}%</span>
      </div>
    </div>`;
  }).join('');
}

async function loadRecommendation() {
  const budget     = parseFloat(document.getElementById('rec-budget').value) || 7000;
  const fxOverride = parseFloat(document.getElementById('cfg-fx').value) || undefined;
  const url = `/api/portfolio/recommendation?budget=${budget}` + (fxOverride ? `&fx=${fxOverride}` : '');
  try {
    const data = await apiFetch(url);
    renderRecommendation(data);
  } catch (e) {
    document.getElementById('rec-body').innerHTML =
      `<div class="p-3 text-danger small">Failed to load recommendation: ${e.message}</div>`;
  }
}

function renderRecommendation(data) {
  const bucketLabels = { indexes: 'Indexes', stocks: 'Stocks', crypto: 'Crypto' };
  const body = document.getElementById('rec-body');
  body.innerHTML = `
    <table class="table table-sm align-middle mb-0 small">
      <thead class="table-secondary">
        <tr><th>Bucket / Holding</th><th>Tom</th><th>Weight</th><th class="text-end">NIS</th></tr>
      </thead>
      <tbody>
        ${Object.entries(data.by_bucket).map(([key, bkt]) => {
          const rows = (bkt.holdings || []).map(h => `
            <tr>
              <td class="ps-4 text-muted">${h.label}${h.used_baseline ? ' <span class="badge bg-secondary ms-1" title="No Tom weight; using baseline 1×">1×*</span>' : ''}</td>
              <td>${h.tom_action ? tomNashCell(h.tom_action) : '<span class="text-muted">—</span>'}</td>
              <td>${h.tom_weight != null ? h.tom_weight.toFixed(1) : '<span class="text-muted">—</span>'}</td>
              <td class="text-end fw-semibold">₪${Number(h.amount_nis).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
            </tr>`).join('');
          return `
            <tr class="table-light">
              <td class="fw-bold">${bucketLabels[key] || key}</td>
              <td colspan="2" class="text-muted small">Budget: ₪${Number(bkt.budget).toLocaleString(undefined,{maximumFractionDigits:0})}</td>
              <td class="text-end fw-bold">₪${Number(bkt.budget).toLocaleString(undefined,{maximumFractionDigits:0})}</td>
            </tr>${rows}`;
        }).join('')}
      </tbody>
      <tfoot class="table-dark">
        <tr>
          <td colspan="3" class="fw-bold">Total</td>
          <td class="text-end fw-bold">₪${Number(data.total_budget).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
        </tr>
      </tfoot>
    </table>`;
}

function setupHoldingsSortHeaders() {
  document.querySelectorAll('th.h-sortable').forEach(th => {
    th.style.cursor = 'pointer';
    th.onclick = () => {
      const col = th.dataset.hcol;
      if (holdingsSortCol === col && holdingsSortDir === 'desc') {
        holdingsSortCol = null; holdingsSortDir = 'asc';
      } else if (holdingsSortCol === col) {
        holdingsSortDir = 'desc';
      } else {
        holdingsSortCol = col; holdingsSortDir = 'asc';
      }
      document.querySelectorAll('th.h-sortable').forEach(h => h.classList.remove('sort-asc','sort-desc'));
      if (holdingsSortCol) th.classList.add(holdingsSortDir === 'asc' ? 'sort-asc' : 'sort-desc');
      if (portfolioData) renderHoldingsTable(portfolioData.holdings, portfolioData.buckets, portfolioData.grand_total);
    };
  });
}

function renderHoldingsTable(holdings, buckets, grandTotal) {
  const bucketTotals = {};
  Object.entries(buckets).forEach(([k, b]) => { bucketTotals[k] = b.value_nis; });
  const bucketLabels = { indexes: 'Indexes', stocks: 'Stocks', crypto: 'Crypto' };

  // Precompute sort fields on each holding
  holdings = holdings.map(h => ({
    ...h,
    pct_bucket: (bucketTotals[h.bucket] || 0) > 0 ? h.value_nis / bucketTotals[h.bucket] * 100 : 0,
    pct_total:  grandTotal > 0 ? h.value_nis / grandTotal * 100 : 0,
  }));

  // Sort
  if (holdingsSortCol) {
    holdings = [...holdings].sort((a, b) => {
      let va = a[holdingsSortCol], vb = b[holdingsSortCol];
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === 'string') va = va.toLowerCase();
      if (typeof vb === 'string') vb = vb.toLowerCase();
      if (va < vb) return holdingsSortDir === 'asc' ? -1 : 1;
      if (va > vb) return holdingsSortDir === 'asc' ? 1 : -1;
      return 0;
    });
  }

  const tbody = document.getElementById('holdings-tbody');
  tbody.innerHTML = holdings.map(h => {
    const pctBucket = h.pct_bucket;
    const pctTotal  = h.pct_total;
    const qtyOrVal  = h.kind === 'quantity'
      ? (h.quantity != null ? `${h.quantity} units` : '—')
      : `₪${Number(h.value_nis).toLocaleString(undefined,{maximumFractionDigits:0})}`;
    const price = h.native_price != null
      ? `${currencySymbol(h.currency)}${Number(h.native_price).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:4})}`
      : '—';
    const noteHtml = h.note ? ` <span class="badge bg-warning text-dark ms-1" title="${h.note}">!</span>` : '';
    const weightCls = h.tom_weight >= 2 ? 'dca-weight-high' : h.tom_weight <= 0.5 ? 'dca-weight-low' : 'dca-weight-mid';

    return `<tr>
      <td><span class="badge bg-secondary">${bucketLabels[h.bucket] || h.bucket}</span></td>
      <td class="fw-semibold">${h.label}${noteHtml}</td>
      <td class="text-muted small">${h.kind}</td>
      <td class="small">${qtyOrVal}</td>
      <td class="small text-muted">${price}</td>
      <td class="fw-semibold">₪${Number(h.value_nis).toLocaleString(undefined,{minimumFractionDigits:0,maximumFractionDigits:0})}</td>
      <td class="small">${pctBucket.toFixed(1)}%</td>
      <td class="small">${pctTotal.toFixed(1)}%</td>
      <td>${h.tom_action ? tomNashCell(h.tom_action) : '<span class="text-muted small">—</span>'}</td>
      <td>${h.tom_weight != null ? `<span class="dca-weight ${weightCls}">${h.tom_weight.toFixed(1)}</span>` : '<span class="text-muted small">—</span>'}</td>
      <td class="text-end">
        <button class="btn btn-sm btn-outline-secondary me-1" onclick="openEditHolding(${h.id})" title="Edit">
          <i class="bi bi-pencil"></i>
        </button>
        <button class="btn btn-sm btn-outline-danger" onclick="deleteHolding(${h.id})" title="Delete">
          <i class="bi bi-trash3"></i>
        </button>
      </td>
    </tr>`;
  }).join('');
  setupHoldingsSortHeaders();
}

// ── Config save ───────────────────────────────────────────────────────────────

async function savePortfolioConfig() {
  const idx    = parseFloat(document.getElementById('cfg-indexes').value);
  const stk    = parseFloat(document.getElementById('cfg-stocks').value);
  const cry    = parseFloat(document.getElementById('cfg-crypto').value);
  const budget = parseFloat(document.getElementById('cfg-budget').value);
  const fxRaw  = document.getElementById('cfg-fx').value.trim();
  const fx     = fxRaw ? parseFloat(fxRaw) : null;

  const warn = document.getElementById('cfg-sum-warning');
  if (Math.abs(idx + stk + cry - 100) > 0.01) {
    warn.classList.remove('d-none');
    return;
  }
  warn.classList.add('d-none');

  try {
    await apiFetch('/api/portfolio/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_indexes: idx, target_stocks: stk, target_crypto: cry,
        monthly_budget: budget, fx_usd_nis: fx,
      }),
    });
    showToast('Settings saved.', 'success');
    loadPortfolio();
  } catch (e) {
    showToast('Failed to save settings: ' + e.message, 'danger');
  }
}

// ── Holdings CRUD ─────────────────────────────────────────────────────────────

function openAddHolding() {
  document.getElementById('holdingModalTitle').textContent = 'Add Holding';
  document.getElementById('modal-holding-id').value  = '';
  document.getElementById('modal-bucket').value      = 'stocks';
  document.getElementById('modal-label').value       = '';
  document.getElementById('modal-kind').value        = 'quantity';
  document.getElementById('modal-symbol').value      = '';
  document.getElementById('modal-quantity').value    = '';
  document.getElementById('modal-value-nis').value   = '';
  document.getElementById('modal-error').classList.add('d-none');
  updateModalKindFields();
  new bootstrap.Modal(document.getElementById('holdingModal')).show();
}

function openEditHolding(holdingId) {
  if (!portfolioData) return;
  const h = portfolioData.holdings.find(x => x.id === holdingId);
  if (!h) return;
  document.getElementById('holdingModalTitle').textContent = 'Edit Holding';
  document.getElementById('modal-holding-id').value  = h.id;
  document.getElementById('modal-bucket').value      = h.bucket;
  document.getElementById('modal-label').value       = h.label;
  document.getElementById('modal-kind').value        = h.kind;
  document.getElementById('modal-symbol').value      = h.symbol || '';
  document.getElementById('modal-quantity').value    = h.quantity ?? '';
  document.getElementById('modal-value-nis').value   = h.value_nis ?? '';
  document.getElementById('modal-error').classList.add('d-none');
  updateModalKindFields();
  new bootstrap.Modal(document.getElementById('holdingModal')).show();
}

function updateModalKindFields() {
  const isQty = document.getElementById('modal-kind').value === 'quantity';
  document.getElementById('modal-qty-group').classList.toggle('d-none', !isQty);
  document.getElementById('modal-val-group').classList.toggle('d-none',  isQty);
}

async function saveHolding() {
  const hid    = document.getElementById('modal-holding-id').value;
  const bucket = document.getElementById('modal-bucket').value;
  const label  = document.getElementById('modal-label').value.trim();
  const kind   = document.getElementById('modal-kind').value;
  const symbol = document.getElementById('modal-symbol').value.trim().toUpperCase() || null;
  const qty    = parseFloat(document.getElementById('modal-quantity').value) || null;
  const valNis = parseFloat(document.getElementById('modal-value-nis').value) || null;

  const errEl = document.getElementById('modal-error');
  errEl.classList.add('d-none');
  if (!label) { errEl.textContent = 'Label is required.'; errEl.classList.remove('d-none'); return; }

  const url    = hid ? `/api/holdings/${hid}` : '/api/holdings';
  const method = hid ? 'PUT' : 'POST';

  try {
    await apiFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket, label, kind, symbol, quantity: qty, value_nis: valNis }),
    });
    bootstrap.Modal.getInstance(document.getElementById('holdingModal'))?.hide();
    showToast(hid ? 'Holding updated.' : 'Holding added.', 'success');
    loadPortfolio();
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.remove('d-none');
  }
}

async function deleteHolding(hid) {
  if (!confirm('Remove this holding?')) return;
  try {
    await apiFetch(`/api/holdings/${hid}`, { method: 'DELETE' });
    showToast('Holding removed.', 'secondary');
    loadPortfolio();
  } catch (e) {
    showToast('Failed to remove holding: ' + e.message, 'danger');
  }
}
