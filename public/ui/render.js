import { escapeHtml, formatDateShort, formatRemaining, formatTime, padIndex } from './api.js';
import { icon } from './icons.js';
import {
  ACCOUNT_COLUMNS,
  ACCOUNT_STATUSES,
  ACCOUNT_TOOLBAR_ACTIONS,
  CAPTION_PRESETS,
  HIGHLIGHT_MODES,
  SOURCE_QUALITIES,
  CLIP_COLUMNS,
  CLIP_FRAMINGS,
  CLIP_STATUSES,
  KPI_DEFINITIONS,
  NAV_ITEMS,
  PLATFORMS,
  PROXY_COLUMNS,
  WARMER_CONFIG_FIELDS,
  WARMER_PHASES,
} from './registry.js';
import { state } from './state.js';

function getPortfolioName(portfolioId) {
  const match = state.portfolios.find((p) => p.id === portfolioId);
  return match ? match.name : 'General';
}

function renderColumnHeaders(columns) {
  return `<tr>${columns
    .map((col) => {
      const cls = col.className ? ` class="${escapeHtml(col.className)}"` : '';
      if (col.isCheckboxAll) {
        return `<th${cls}><input type="checkbox" id="selectAllAccounts" aria-label="Select all accounts" /></th>`;
      }
      return `<th${cls}>${escapeHtml(col.label)}</th>`;
    })
    .join('')}</tr>`;
}

export function mountStaticShell() {
  document.getElementById('navList').innerHTML = NAV_ITEMS.map((item, index) => {
    const heading = NAV_ITEMS[index - 1]?.group !== item.group
      ? `<div class="nav-section-label">${escapeHtml(item.group)}</div>` : '';
    return `${heading}<button class="nav-item" data-tab="${escapeHtml(item.id)}" type="button"
      aria-label="${escapeHtml(item.label)}" title="${escapeHtml(item.label)}">
      <span class="nav-icon">${icon(item.icon)}</span>
      <span class="nav-name">${escapeHtml(item.label)}</span>
    </button>`;
  }).join('');

  document.getElementById('kpiGrid').innerHTML = KPI_DEFINITIONS.map(
    (kpi) => `<div class="kpi-card kpi-${escapeHtml(kpi.tone)}">
      <div class="kpi-label">${escapeHtml(kpi.label)}</div>
      <div class="kpi-value" id="${escapeHtml(kpi.id)}">0</div>
    </div>`
  ).join('');

  document.getElementById('accountsToolbarActions').innerHTML = ACCOUNT_TOOLBAR_ACTIONS.map(
    (act) => `<button class="btn ${escapeHtml(act.variant)}" id="${escapeHtml(act.id)}" type="button">
      ${icon(act.icon)}
      <span>${escapeHtml(act.label)}</span>
    </button>`
  ).join('');

  document.getElementById('accountsTableHead').innerHTML = renderColumnHeaders(ACCOUNT_COLUMNS);
  document.getElementById('proxiesTableHead').innerHTML = renderColumnHeaders(PROXY_COLUMNS);

  const fieldsHtml = WARMER_CONFIG_FIELDS.map((field) => {
    if (field.type === 'checkbox') {
      return `<label class="checkbox-field field-full">
        <input type="checkbox" id="${escapeHtml(field.id)}" />
        <span>${escapeHtml(field.label)}</span>
      </label>`;
    }
    return `<label class="field${field.fullWidth ? ' field-full' : ''}">
      <span>${escapeHtml(field.label)}</span>
      <input type="number" id="${escapeHtml(field.id)}" class="input mono" min="${field.min}" max="${field.max}" required />
    </label>`;
  }).join('');

  document.getElementById('warmerConfigForm').innerHTML = `${fieldsHtml}
    <div class="card-actions field-full">
      <button type="submit" class="btn btn-primary" id="btnSaveWarmerConfig">${icon('check')}<span>Save Settings</span></button>
    </div>`;

  document.getElementById('accPlatform').innerHTML = Object.entries(PLATFORMS)
    .map(([value, meta]) => `<option value="${escapeHtml(value)}">${escapeHtml(meta.label)}</option>`)
    .join('');

  document.getElementById('accStatus').innerHTML = Object.entries(ACCOUNT_STATUSES)
    .map(([value, meta]) => `<option value="${escapeHtml(value)}">${escapeHtml(meta.label)}</option>`)
    .join('');

  document.getElementById('clipsTableHead').innerHTML = renderColumnHeaders(CLIP_COLUMNS);

  for (const prefix of ['clip', 'port']) {
    const captions = prefix === 'port' ? CAPTION_PRESETS : { srt: 'Matching or pasted SRT', ...CAPTION_PRESETS };
    for (const [field, options] of Object.entries({ HighlightMode: HIGHLIGHT_MODES, Framing: CLIP_FRAMINGS, CaptionPreset: captions })) {
      document.getElementById(prefix + field).innerHTML = Object.entries(options)
        .map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join('');
    }
  }
  document.getElementById('btnAutoAssign').innerHTML = icon('route') + '<span>Auto-Assign (Round-Robin)</span>';
  document.getElementById('youtubeQuality').innerHTML = SOURCE_QUALITIES.map(n =>
    `<option value="${escapeHtml(n)}">Up to ${escapeHtml(n)}p</option>`).join('');
  renderAnalysis();
}

export function showToast(message, isError = false) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast${isError ? ' toast-error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

export function renderSummary() {
  const s = state.summary;
  document.getElementById('kpiTotal').textContent = s.total;
  document.getElementById('kpiReady').textContent = s.ready;
  document.getElementById('kpiWarming').textContent = s.warming;
  document.getElementById('kpiCaptcha').textContent = s.captcha;
  document.getElementById('runningSummary').textContent = `${s.running} BROWSER${s.running === 1 ? '' : 'S'} OPEN`;
}

export function renderPortfolios() {
  const list = document.getElementById('portfolioList');
  const items = [
    `<li class="portfolio-item${state.activePortfolioId === 'all' ? ' active' : ''}" data-portfolio-id="all">
      <span class="portfolio-item-name">All Accounts</span>
      <span class="portfolio-meta"><span class="count-chip">${state.totalAccounts}</span></span>
    </li>`,
  ];

  for (const p of state.portfolios) {
    const active = state.activePortfolioId === p.id ? ' active' : '';
    const delBtn = p.id !== 'default'
      ? `<button class="portfolio-del" data-delete-portfolio="${escapeHtml(p.id)}" title="Delete portfolio" type="button">${icon('close')}</button>`
      : '';
    items.push(
      `<li class="portfolio-item${active}" data-portfolio-id="${escapeHtml(p.id)}">
        <span class="portfolio-item-name">${escapeHtml(p.name)}</span>
        <span class="portfolio-meta">
          <span class="count-chip">${escapeHtml(p.accountCount)}</span>
          <button class="portfolio-del portfolio-edit" data-edit-portfolio="${escapeHtml(p.id)}" aria-label="Edit ${escapeHtml(p.name)}" title="Edit portfolio" type="button">${icon('edit')}</button>
          ${delBtn}
        </span>
      </li>`
    );
  }
  list.innerHTML = items.join('');
  const select = document.getElementById('clipTargetPortfolio');
  select.innerHTML = '<option value="">No portfolio</option>' + state.portfolios.map(p =>
    `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
  if (state.targetPortfolioId && !state.portfolios.some(p => p.id === state.targetPortfolioId)) {
    state.targetPortfolioId = '';
    applyPortfolioPreset();
  }
  select.value = state.targetPortfolioId;
  renderRouting();
}

export function renderPortfolioModal(portfolio) {
  document.getElementById('portfolioForm').reset();
  document.getElementById('portfolioModalTitle').textContent = portfolio ? 'Edit Portfolio' : 'New Portfolio';
  document.getElementById('btnSavePortfolio').textContent = portfolio ? 'Save Portfolio' : 'Create Portfolio';
  if (portfolio) {
    document.getElementById('portName').value = portfolio.name;
    document.getElementById('portKeywords').value = (portfolio.keywords || []).join(', ');
    fillPreset('port', portfolio.clipPreset);
  }
  document.getElementById('portfolioModal').classList.remove('hidden');
  document.getElementById('portName').focus();
}

function fillPreset(prefix, preset) {
  document.getElementById(prefix + 'HighlightMode').value = preset?.highlightMode || 'manual';
  document.getElementById(prefix + 'Framing').value = preset?.framing || 'blur';
  document.getElementById(prefix + 'CaptionPreset').value = preset?.captionPreset || 'srt';
  document.getElementById(prefix + 'Hashtags').value = preset?.defaultHashtags || '';
}

export function applyPortfolioPreset() {
  const target = state.portfolios.find(p => p.id === state.targetPortfolioId);
  fillPreset('clip', target?.clipPreset);
  document.getElementById('clipTargetAccount').value = '';
  state.analysis = { suggestions: [] };
  renderAnalysis();
  renderClips();
}

function renderRouting() {
  const target = state.portfolios.find(p => p.id === state.targetPortfolioId);
  document.getElementById('btnAutoAssign').disabled = !target;
  document.getElementById('routingHint').textContent = target
    ? `Route unassigned clips for ${target.name} and clips without a portfolio. Ready accounts first.`
    : 'Choose a target portfolio to distribute unassigned clips.';
}

function clock(seconds) {
  const ms = Math.round(seconds * 1000);
  const mins = String(Math.floor(ms / 60000)).padStart(2, '0');
  const rest = (ms % 60000 / 1000).toFixed(3).padStart(6, '0').replace(/\.?0+$/, '');
  return mins + ':' + rest;
}

export function segmentLine(item) {
  return `${clock(item.startSec)} - ${clock(item.endSec)} | ${item.snippet.replace(/\s+/g, ' ')}`;
}

export function renderAnalysis() {
  const mode = document.getElementById('clipHighlightMode').value;
  const { suggestions, busy, message, keyword } = state.analysis;
  const transcript = state.review.transcript;
  document.getElementById('analysisControls').classList.toggle('hidden', mode === 'manual');
  document.getElementById('clipKeyword').classList.toggle('hidden', mode !== 'transcript');
  document.getElementById('srtField').classList.toggle('hidden', document.getElementById('clipCaptionPreset').value !== 'srt');
  const button = document.getElementById('btnAnalyze');
  button.disabled = Boolean(busy);
  button.innerHTML = icon('waveform') + (busy ? 'Analyzing...' : 'Analyze');
  document.getElementById('analysisMessage').textContent = message || (mode === 'manual'
    ? 'Enter ranges manually or select Transcript or Audio peaks to find highlights.'
    : 'Select a video and analyze it locally to find 20–55 second highlights.');
  document.getElementById('clipSuggestions').innerHTML = suggestions.map((item, i) =>
    `<button type="button" class="suggestion" data-suggestion="${escapeHtml(i)}">
      <span class="mono">${escapeHtml(clock(item.startSec))} - ${escapeHtml(clock(item.endSec))}</span>
      <span>${escapeHtml(item.snippet)}</span>${icon('plus')}</button>`).join('');
  const details = document.getElementById('clipTranscript');
  details.classList.toggle('hidden', !transcript);
  const segments = transcript?.segments || [];
  const matches = segments.map((s, index) => ({ s, index })).filter(({ s }) =>
    !keyword || s.text.toLowerCase().includes(keyword.toLowerCase()));
  details.querySelector('summary').textContent = keyword ? `Transcript matches (${matches.length})` : 'Full transcript';
  if (keyword) details.open = Boolean(matches.length);
  const size = 20;
  const pages = Math.max(1, Math.ceil(matches.length / size));
  const page = Math.min(state.analysis.page || 0, pages - 1);
  state.analysis.page = page;
  document.getElementById('transcriptPages').classList.toggle('hidden', pages <= 1);
  document.getElementById('wordPage').textContent = `${page + 1} / ${pages}`;
  document.getElementById('prevWords').disabled = page === 0;
  document.getElementById('nextWords').disabled = page === pages - 1;
  document.getElementById('transcriptLines').innerHTML = matches.slice(page * size, (page + 1) * size).map(({ s, index }) => {
    return `<p><span class="mono">${escapeHtml(clock(s.start))}</span> ${(s.words || []).map((word, i) =>
      `<input class="transcript-word" aria-label="Word at ${escapeHtml(clock(word.start))}" data-segment="${escapeHtml(index)}" data-word="${escapeHtml(i)}" value="${escapeHtml(word.word)}" size="${Math.max(3, Math.min(20, word.word.length + 1))}" />`).join(' ')}</p>`;
  }).join('');
}

export function renderSources() {
  const query = document.getElementById('sourceSearch').value.trim().toLowerCase();
  const visible = state.sources.filter(item =>
    [item.name, item.title, item.portfolioId && getPortfolioName(item.portfolioId)].join(' ').toLowerCase().includes(query));
  document.getElementById('sourceCount').textContent = state.sources.length;
  document.getElementById('sourceRows').innerHTML = visible.map(item =>
    `<button type="button" class="library-row" data-source="${escapeHtml(item.name)}">
      <strong>${escapeHtml(item.title || item.name)}</strong>
      <span>${escapeHtml(item.portfolioId ? getPortfolioName(item.portfolioId) : 'No portfolio')}</span>
      <span class="mono">${escapeHtml(item.durationSec ? clock(Math.round(item.durationSec)) : '--')}</span>
      <span>${escapeHtml(item.hasTranscript ? 'Transcript ready' : item.hasSrt ? 'SRT available' : 'No transcript')}</span>
      <span class="library-open">Open</span>
    </button>`).join('') || '<p class="help-text">No matching sources. Import a video or place one in input/.</p>';
}

export function renderAccounts() {
  const tbody = document.getElementById('accountsTableBody');
  const selectAll = document.getElementById('selectAllAccounts');

  if (!state.accounts.length) {
    tbody.innerHTML = '<tr><td colspan="12" class="empty-cell">NO ACCOUNTS REGISTERED // SELECT "ADD ACCOUNT" TO INITIALIZE.</td></tr>';
    if (selectAll) selectAll.checked = false;
    return;
  }

  if (selectAll) {
    selectAll.checked = state.accounts.every((a) => state.selectedAccountIds.has(a.id));
  }

  tbody.innerHTML = state.accounts
    .map((acc, idx) => {
      const checked = state.selectedAccountIds.has(acc.id) ? 'checked' : '';
      const revealed = state.revealedPasswords.has(acc.id);
      const pwdDisplay = acc.password
        ? revealed
          ? escapeHtml(acc.password)
          : '••••••••'
        : '<span class="muted-dash">--</span>';
      const pwdBtn = acc.password
        ? `<button class="btn btn-sm btn-ghost" data-toggle-pwd="${escapeHtml(acc.id)}" type="button" title="${revealed ? 'Hide password' : 'Show password'}">${icon(revealed ? 'eyeOff' : 'eye')}</button>`
        : '';

      const statusMeta = ACCOUNT_STATUSES[acc.status] || { label: acc.status, tone: acc.status };
      const browserBadge = acc.browserRunning
        ? '<span class="stamp stamp-live">LIVE</span>'
        : '';
      const warmerBadge = acc.warmerState === 'running'
        ? '<span class="stamp stamp-warming">WARMING</span>'
        : acc.warmerState === 'queued'
          ? '<span class="stamp stamp-queued">QUEUED</span>'
          : '';

      const browserBtn = acc.browserRunning
        ? `<button class="btn btn-sm btn-danger" data-close-browser="${escapeHtml(acc.id)}" type="button">${icon('stop')}<span>Stop</span></button>`
        : `<button class="btn btn-sm btn-sage" data-launch-browser="${escapeHtml(acc.id)}" type="button">${icon('browser')}<span>Browser</span></button>`;
      const warmBtn = acc.warmerState
        ? `<button class="btn btn-sm btn-danger" data-stop-warmer="${escapeHtml(acc.id)}" type="button">${icon('stop')}<span>Halt</span></button>`
        : `<button class="btn btn-sm btn-primary" data-start-warmer="${escapeHtml(acc.id)}" type="button">${icon('play')}<span>Warm</span></button>`;

      const platformKey = acc.platform === 'instagram' ? 'instagram' : 'tiktok';
      const platformLabel = (PLATFORMS[platformKey] || PLATFORMS.tiktok).label;

      return `<tr>
        <td class="col-check"><input type="checkbox" data-select-account="${escapeHtml(acc.id)}" ${checked} /></td>
        <td class="col-num">${padIndex(idx + 1)}</td>
        <td><strong>${escapeHtml(acc.username)}</strong></td>
        <td><span class="stamp stamp-new">${escapeHtml(platformLabel)}</span></td>
        <td><div class="pwd-cell"><span class="mono">${pwdDisplay}</span>${pwdBtn}</div></td>
        <td>${escapeHtml(acc.fullName || '--')}</td>
        <td>${escapeHtml(acc.email || '--')}</td>
        <td>${escapeHtml(getPortfolioName(acc.portfolioId))}</td>
        <td class="mono">${escapeHtml(acc.proxyMasked || 'Direct')}</td>
        <td>
          <span class="stamp stamp-${escapeHtml(statusMeta.tone)}">${escapeHtml(statusMeta.label)}</span>
          ${browserBadge}${warmerBadge}
        </td>
        <td class="mono">${Number(acc.warmMinutes || 0)}m</td>
        <td class="col-actions">
          <div class="row-actions">
            ${warmBtn}
            ${browserBtn}
            <button class="btn btn-sm btn-secondary" data-edit-account="${escapeHtml(acc.id)}" type="button">${icon('edit')}<span>Edit</span></button>
          </div>
        </td>
      </tr>`;
    })
    .join('');
}

export function renderProxies() {
  document.getElementById('proxyCount').textContent = state.proxies.length;
  const tbody = document.getElementById('proxiesTableBody');
  if (!state.proxies.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">NO PROXIES SAVED.</td></tr>';
    return;
  }

  tbody.innerHTML = state.proxies
    .map((p, idx) => {
      const latency = p.latencyMs != null ? `${p.latencyMs} ms` : (p.lastError ? escapeHtml(p.lastError) : '--');
      return `<tr>
        <td class="col-num">${padIndex(idx + 1)}</td>
        <td class="mono">${escapeHtml(p.masked)}</td>
        <td><span class="stamp stamp-${escapeHtml(p.status)}">${escapeHtml(p.status)}</span></td>
        <td class="mono">${latency}</td>
        <td class="mono">${escapeHtml(formatDateShort(p.lastCheckedAt))}</td>
        <td class="col-actions">
          <div class="row-actions">
            <button class="btn btn-sm btn-secondary" data-test-proxy="${escapeHtml(p.id)}" type="button">Test</button>
            <button class="btn btn-sm btn-danger" data-delete-proxy="${escapeHtml(p.id)}" type="button">${icon('trash')}<span>Delete</span></button>
          </div>
        </td>
      </tr>`;
    })
    .join('');
}

export function populateWarmerConfigForm(force = false) {
  const cfg = state.warmer.config;
  if (!cfg) return;
  const form = document.getElementById('warmerConfigForm');
  if (!force && form.contains(document.activeElement)) return;

  for (const field of WARMER_CONFIG_FIELDS) {
    const el = document.getElementById(field.id);
    if (!el) continue;
    if (field.type === 'checkbox') {
      el.checked = Boolean(cfg[field.key]);
    } else {
      el.value = cfg[field.key];
    }
  }
}

export function renderCaptchaBanner() {
  const banner = document.getElementById('warmerCaptchaBanner');
  const captchaAccounts = state.allAccounts.filter((a) => a.status === 'captcha');
  if (!captchaAccounts.length) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }

  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div class="captcha-banner-title">${icon('alert')}<span>CAPTCHA VERIFICATION REQUIRED (${captchaAccounts.length}) — OPEN BROWSER TO SOLVE MANUALLY</span></div>
    <div class="captcha-banner-list">
      ${captchaAccounts
        .map(
          (acc) => `<div class="captcha-chip">
            <strong>${escapeHtml(acc.username)}</strong>
            <button class="btn btn-sm btn-primary" data-captcha-browser="${escapeHtml(acc.id)}" type="button">${icon('browser')}<span>Open Browser</span></button>
          </div>`
        )
        .join('')}
    </div>
  `;
}

export function renderWarmer(forceForm = false) {
  populateWarmerConfigForm(forceForm);
  renderCaptchaBanner();

  const { active, queued } = state.warmer;
  document.getElementById('warmerActiveCount').textContent = active.length;
  document.getElementById('warmerQueueCount').textContent = queued.length;

  const activeBody = document.getElementById('warmerActiveBody');
  if (!active.length) {
    activeBody.innerHTML = '<tr><td colspan="6" class="empty-cell">NO ACTIVE WARMING SESSIONS.</td></tr>';
  } else {
    activeBody.innerHTML = active
      .map(
        (job) => `<tr>
          <td><strong>${escapeHtml(job.username)}</strong></td>
          <td><span class="stamp stamp-warming">${escapeHtml(WARMER_PHASES[job.phase] || job.phase)}</span></td>
          <td class="mono">${Number(job.videosWatched || 0)}</td>
          <td class="mono">${Number(job.likesDone || 0)} / ${Number(job.savesDone || 0)}</td>
          <td class="mono" data-remaining-ts="${escapeHtml(job.targetEndAt)}">${escapeHtml(formatRemaining(job.targetEndAt))}</td>
          <td class="col-actions">
            <button class="btn btn-sm btn-danger" data-stop-warmer="${escapeHtml(job.accountId)}" type="button" ${job.stopRequested ? 'disabled' : ''}>
              ${icon('stop')}<span>${job.stopRequested ? 'Stopping…' : 'Stop'}</span>
            </button>
          </td>
        </tr>`
      )
      .join('');
  }

  const queueBody = document.getElementById('warmerQueueBody');
  if (!queued.length) {
    queueBody.innerHTML = '<tr><td colspan="3" class="empty-cell">QUEUE IS EMPTY.</td></tr>';
  } else {
    queueBody.innerHTML = queued
      .map(
        (item) => `<tr>
          <td class="col-num">${padIndex(item.position)}</td>
          <td><strong>${escapeHtml(item.username)}</strong></td>
          <td class="col-actions">
            <button class="btn btn-sm btn-danger" data-stop-warmer="${escapeHtml(item.accountId)}" type="button">${icon('close')}<span>Remove</span></button>
          </td>
        </tr>`
      )
      .join('');
  }
}

export function updateWarmerCountdowns() {
  if (!state.warmer.active.length) return;
  document.querySelectorAll('[data-remaining-ts]').forEach((el) => {
    el.textContent = formatRemaining(el.dataset.remainingTs);
  });
}

export function renderLogs() {
  document.getElementById('logCount').textContent = state.logs.length;
  const container = document.getElementById('logList');
  const recent = state.logs.slice(-120);
  container.innerHTML = recent
    .map((l) => {
      const lvl = escapeHtml(l.level || 'info');
      return `<div class="log-line">
        <span class="log-time">[${escapeHtml(formatTime(l.timestamp))}]</span>
        <span class="log-lvl-${lvl}">[${lvl.toUpperCase()}]</span>
        <span>${escapeHtml(l.message)}</span>
      </div>`;
    })
    .join('');
  container.scrollTop = container.scrollHeight;
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function renderClips() {
  const { capabilities, clipper, inputFiles, clips, summary } = state.clipsData;

  const capsEl = document.getElementById('clipCapabilities');
  const capItems = [
    { key: 'ffmpeg', label: 'FFMPEG' },
    { key: 'ffprobe', label: 'FFPROBE' },
    { key: 'whisper', label: 'WHISPER' },
    { key: 'subtitles', label: 'LIBASS' },
  ];
  capsEl.innerHTML = capItems
    .map((c) => {
      const ok = Boolean(capabilities?.[c.key]);
      const cls = ok ? 'stamp-ok' : c.key === 'whisper' ? 'stamp-untested' : 'stamp-failed';
      return `<span class="stamp ${cls}">${c.label}: ${ok ? 'READY' : c.key === 'whisper' ? 'OPTIONAL' : 'MISSING'}</span>`;
    })
    .join('');

  const srcSelect = document.getElementById('clipSourceFile');
  const prevSrc = srcSelect.value;
  srcSelect.innerHTML = [
    '<option value="">-- Select video in input/ --</option>',
    ...inputFiles.map((f) => {
      const srtTag = f.hasSrt ? ' [+SRT]' : '';
      const source = state.sources.find(item => item.name === f.name);
      return `<option value="${escapeHtml(f.name)}">${escapeHtml(source?.title || f.name)} (${formatBytes(f.sizeBytes)})${srtTag}</option>`;
    }),
  ].join('');
  if (prevSrc && inputFiles.some((f) => f.name === prevSrc)) {
    srcSelect.value = prevSrc;
  }

  const accSelect = document.getElementById('clipTargetAccount');
  const prevAcc = accSelect.value;
  accSelect.innerHTML = [
    '<option value="">-- Unassigned --</option>',
    ...state.allAccounts.filter(a => a.status !== 'disabled' && (!state.targetPortfolioId || a.portfolioId === state.targetPortfolioId)).map(
      (a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.username)} (${escapeHtml(a.platform || 'tiktok')})</option>`
    ),
  ].join('');
  if (prevAcc && [...accSelect.options].some(o => o.value === prevAcc)) {
    accSelect.value = prevAcc;
  }

  const renderStatus = document.getElementById('clipRenderStatus');
  const renderBtn = document.getElementById('btnRenderClips');
  if (clipper?.processing) {
    renderStatus.classList.remove('hidden');
    renderStatus.textContent = `RENDERING ${clipper.doneCount}/${clipper.totalCount} // ${clipper.currentFile}`;
    renderBtn.disabled = true;
  } else {
    renderStatus.classList.toggle('hidden', !clipper?.lastError);
    renderStatus.textContent = clipper?.lastError || '';
    renderBtn.disabled = false;
  }

  document.getElementById('clipsTotalCount').textContent = summary?.total || 0;
  document.getElementById('clipsQueuedCount').textContent = summary?.queued || 0;
  document.getElementById('clipsPostedCount').textContent = summary?.posted || 0;

  const tbody = document.getElementById('clipsTableBody');
  if (!clips.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">NO CLIPS IN QUEUE. RENDER FROM input/ OR SCAN clips/.</td></tr>';
    return;
  }

  const accountOptionsHtml = (selectedId) => [
    '<option value="">-- Unassigned --</option>',
    ...state.allAccounts.map(
      (a) => `<option value="${escapeHtml(a.id)}"${a.id === selectedId ? ' selected' : ''}>${escapeHtml(a.username)} (${escapeHtml(a.platform || 'tiktok')})</option>`
    ),
  ].join('');

  tbody.innerHTML = clips
    .map((clip, idx) => {
      const statusMeta = CLIP_STATUSES[clip.status] || CLIP_STATUSES.queued;
      const rangeStr = clip.startSec != null && clip.endSec != null
        ? `${clip.startSec}s-${clip.endSec}s`
        : 'Full';
      const nextStatus = clip.status === 'posted' ? 'queued' : 'posted';
      const toggleLabel = clip.status === 'posted' ? 'Requeue' : 'Mark Posted';

      return `<tr>
        <td class="col-num">${padIndex(idx + 1)}</td>
        <td>
          <strong>${escapeHtml(clip.filename)}</strong>
          <div class="clip-subline" title="${escapeHtml(clip.sha256)}">SHA ${escapeHtml(clip.sha256?.slice(0, 12) || '--')} · ${formatBytes(clip.sizeBytes)}</div>
          ${clip.portfolioId ? `<div class="clip-subline">${escapeHtml(getPortfolioName(clip.portfolioId))}</div>` : ''}
        </td>
        <td>
          <span>${escapeHtml(clip.sourceName)}</span>
          <div class="clip-subline">${escapeHtml(rangeStr)} · ${escapeHtml(Number(clip.durationSec || 0).toFixed(1))}s</div>
        </td>
        <td>
          <span class="stamp stamp-new">${escapeHtml(clip.framing || 'blur')}</span>
          ${clip.hasCaptions ? '<span class="stamp stamp-ok">CAPTIONS</span>' : ''}
        </td>
        <td>
          <select class="input clip-assign-select" aria-label="Assign ${escapeHtml(clip.filename)}" data-clip-assign="${escapeHtml(clip.id)}" ${clip.status === 'posted' ? 'disabled' : ''}>
            ${accountOptionsHtml(clip.accountId)}
          </select>
        </td>
        <td><span class="stamp stamp-${escapeHtml(statusMeta.tone)}">${escapeHtml(statusMeta.label)}</span></td>
        <td class="col-actions">
          <div class="row-actions">
            <button class="btn btn-sm btn-secondary" data-preview-clip="${escapeHtml(clip.id)}" type="button" title="Preview and prepare post">${icon('play')}<span>Post editor</span></button>
            <button class="btn btn-sm btn-sage" data-upload-clip="${escapeHtml(clip.id)}" type="button" ${clip.accountId && clip.status === 'queued' ? '' : 'disabled'}>${icon('browser')}<span>Upload</span></button>
            <button class="btn btn-sm btn-primary" data-toggle-clip-status="${escapeHtml(clip.id)}" data-next-status="${nextStatus}" type="button" ${!clip.accountId && clip.status === 'queued' ? 'disabled' : ''}>${toggleLabel}</button>
            <button class="btn btn-sm btn-danger" aria-label="Delete ${escapeHtml(clip.filename)}" data-delete-clip="${escapeHtml(clip.id)}" type="button">${icon('trash')}</button>
          </div>
        </td>
      </tr>`;
    })
    .join('');
}
