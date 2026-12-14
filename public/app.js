import { bindWorkspace } from './ui/workspace.js';
import { renderOverview, renderJobs } from './ui/overview.js';
import { api, escapeHtml } from './ui/api.js';
import { WARMER_CONFIG_FIELDS } from './ui/registry.js';
import {
  applyPortfolioPreset,
  renderAnalysis,
  renderPortfolioModal,
  mountStaticShell,
  populateWarmerConfigForm,
  renderAccounts,
  renderCaptchaBanner,
  renderClips,
  renderLogs,
  renderPortfolios,
  renderProxies,
  renderSummary,
  renderWarmer,
  showToast,
  updateWarmerCountdowns,
} from './ui/render.js';
import { bindLibrary, refreshLibrary } from './ui/library.js';
import { bindReview, loadTranscript, saveWords, updatePreview } from './ui/review.js';
import { bindPostEditor, openPost } from './ui/post.js';
import { state } from './ui/state.js';

async function refreshPortfolios() {
  const data = await api('/api/portfolios');
  state.portfolios = data.portfolios;
  state.totalAccounts = data.totalAccounts;
  renderPortfolios();
  renderOverview();
}

async function refreshAccounts() {
  const params = new URLSearchParams();
  if (state.activePortfolioId) params.set('portfolioId', state.activePortfolioId);
  if (state.search.trim()) params.set('search', state.search.trim());

  const data = await api(`/api/accounts?${params.toString()}`);
  state.accounts = data.accounts;
  state.summary = data.summary;

  if (state.activePortfolioId === 'all' && !state.search.trim()) {
    state.allAccounts = data.accounts;
  } else {
    const allData = await api('/api/accounts');
    state.allAccounts = allData.accounts;
  }

  const validIds = new Set(state.accounts.map((a) => a.id));
  for (const id of Array.from(state.selectedAccountIds)) {
    if (!validIds.has(id)) state.selectedAccountIds.delete(id);
  }

  renderSummary();
  renderAccounts();
  renderCaptchaBanner();
  renderOverview();
}

async function refreshWarmer(forceForm = false) {
  state.warmer = await api('/api/warmer/status');
  renderWarmer(forceForm);
  renderJobs();
}

async function refreshProxies() {
  const data = await api('/api/proxies');
  state.proxies = data.proxies;
  renderProxies();
}

async function refreshLogs() {
  const data = await api('/api/logs?limit=100');
  state.logs = data.logs;
  renderLogs();
  renderOverview();
}

function applyClipFilter() {
  state.clipsData.clips = state.clipFilterStatus === 'all' ? state.allClips :
    state.allClips.filter(c => c.status === state.clipFilterStatus);
  renderClips();
}

let clipRequest = 0;
async function refreshClips() {
  const request = ++clipRequest;
  const data = await api('/api/clips/status');
  if (request !== clipRequest) return;
  state.allClips = data.clips;
  state.clipsData = data;
  applyClipFilter();
  renderOverview();
}

async function refreshAll() {
  await Promise.all([refreshPortfolios(), refreshAccounts(), refreshProxies(), refreshWarmer(), refreshClips()]);
  renderClips();
}

function populateAccountModalSelects(selectedPortfolioId) {
  const portSelect = document.getElementById('accPortfolio');
  portSelect.innerHTML = state.portfolios
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
    .join('');
  portSelect.value = selectedPortfolioId || (state.activePortfolioId !== 'all' ? state.activePortfolioId : 'default');

  const proxySelect = document.getElementById('accSavedProxy');
  proxySelect.innerHTML = [
    '<option value="">-- Select from saved proxies --</option>',
    ...state.proxies.map((p) => `<option value="${escapeHtml(p.raw)}">${escapeHtml(p.masked)}</option>`),
  ].join('');
}

function openAccountModal(account = null) {
  const modal = document.getElementById('accountModal');
  const title = document.getElementById('accountModalTitle');
  const pwdInput = document.getElementById('accPassword');
  pwdInput.type = 'password';
  document.getElementById('btnToggleModalPassword').textContent = 'Show';

  populateAccountModalSelects(account?.portfolioId);

  if (account) {
    title.textContent = `Edit Account // ${account.username}`;
    document.getElementById('accId').value = account.id;
    document.getElementById('accUsername').value = account.username || '';
    document.getElementById('accPlatform').value = account.platform || 'tiktok';
    document.getElementById('accFullName').value = account.fullName || '';
    document.getElementById('accEmail').value = account.email || '';
    document.getElementById('accPassword').value = account.password || '';
    document.getElementById('accStatus').value = account.status || 'new';
    document.getElementById('accProxy').value = account.proxy || '';
    document.getElementById('accKeywords').value = (account.keywords || []).join(', ');
    document.getElementById('accNotes').value = account.notes || '';
  } else {
    title.textContent = 'Add Account';
    document.getElementById('accountForm').reset();
    document.getElementById('accId').value = '';
    populateAccountModalSelects();
  }

  modal.classList.remove('hidden');
}

function closeAccountModal() {
  document.getElementById('accountModal').classList.add('hidden');
}

function openPortfolioModal(portfolio) {
  state.editingPortfolioId = portfolio?.id || null;
  renderPortfolioModal(portfolio);
}

function readPreset(prefix) {
  return {
    highlightMode: document.getElementById(prefix + 'HighlightMode').value,
    framing: document.getElementById(prefix + 'Framing').value,
    captionPreset: document.getElementById(prefix + 'CaptionPreset').value,
    defaultHashtags: document.getElementById(prefix + 'Hashtags').value,
  };
}

function closePortfolioModal() {
  document.getElementById('portfolioModal').classList.add('hidden');
}

async function launchAccountBrowser(id) {
  try {
    await api(`/api/accounts/${encodeURIComponent(id)}/browser/launch`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    await refreshAccounts();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function closeAccountBrowser(id) {
  try {
    await api(`/api/accounts/${encodeURIComponent(id)}/browser/close`, {
      method: 'POST',
    });
    await refreshAccounts();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function startWarmingAccounts(ids) {
  try {
    const res = await api('/api/warmer/start', {
      method: 'POST',
      body: JSON.stringify({ accountIds: ids }),
    });
    state.warmer = res.status;
    renderWarmer();
    renderJobs();
    await refreshAccounts();
    showToast(`Started: ${res.started.length}, Queued: ${res.queued.length}`);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function stopWarmingAccount(id) {
  try {
    const res = await api('/api/warmer/stop', {
      method: 'POST',
      body: JSON.stringify({ accountId: id }),
    });
    state.warmer = res.status;
    renderWarmer();
    renderJobs();
    await refreshAccounts();
  } catch (err) {
    showToast(err.message, true);
  }
}

function setupEventSource() {
  const statusEl = document.getElementById('sseStatus');
  const es = new EventSource('/api/events');

  es.addEventListener('connected', () => {
    statusEl.innerHTML = '<span class="dot dot-online"></span><span>LIVE CONNECTED</span>';
  });

  es.addEventListener('log', (evt) => {
    const entry = JSON.parse(evt.data);
    state.logs.push(entry);
    if (state.logs.length > 300) state.logs = state.logs.slice(-300);
    renderLogs();
    renderOverview();
  });

  es.addEventListener('state_changed', () => {
    refreshAll().catch(() => {});
  });

  es.addEventListener('warmer_updated', (evt) => {
    try {
      state.warmer = JSON.parse(evt.data);
      renderWarmer();
      renderJobs();
    } catch {
      refreshWarmer().catch(() => {});
    }
  });

  es.addEventListener('warmer_captcha', (evt) => {
    try {
      const payload = JSON.parse(evt.data);
      showToast(payload.message || 'CAPTCHA detected -- manual verification required.', true);
    } catch {
      showToast('CAPTCHA detected -- manual verification required.', true);
    }
    refreshAll().catch(() => {});
  });

  es.addEventListener('clips_updated', event => {
    refreshClips().catch(() => {});
    if (!JSON.parse(event.data).clipper?.processing) refreshLibrary().catch(err => showToast(err.message, true));
  });

  es.onerror = () => {
    statusEl.innerHTML = '<span class="dot dot-offline"></span><span>RECONNECTING...</span>';
  };
}

function bindEvents() {


  document.getElementById('portfolioList').addEventListener('click', async (e) => {
    const edit = e.target.closest('[data-edit-portfolio]');
    if (edit) return openPortfolioModal(state.portfolios.find(p => p.id === edit.dataset.editPortfolio));
    const delBtn = e.target.closest('[data-delete-portfolio]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.deletePortfolio;
      try {
        await api(`/api/portfolios/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (state.activePortfolioId === id) state.activePortfolioId = 'all';
        await refreshAll();
        showToast('Portfolio deleted.');
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    const item = e.target.closest('[data-portfolio-id]');
    if (item) {
      state.activePortfolioId = item.dataset.portfolioId;
      renderPortfolios();
      renderOverview();
      await refreshAccounts();
    }
  });

  let searchTimer = null;
  document.getElementById('accountSearch').addEventListener('input', (e) => {
    state.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => refreshAccounts(), 180);
  });

  document.getElementById('selectAllAccounts').addEventListener('change', (e) => {
    if (e.target.checked) {
      for (const acc of state.accounts) state.selectedAccountIds.add(acc.id);
    } else {
      state.selectedAccountIds.clear();
    }
    renderAccounts();
  });

  document.getElementById('accountsTableBody').addEventListener('click', async (e) => {
    const check = e.target.closest('[data-select-account]');
    if (check) {
      const id = check.dataset.selectAccount;
      if (check.checked) state.selectedAccountIds.add(id);
      else state.selectedAccountIds.delete(id);
      return;
    }

    const pwdBtn = e.target.closest('[data-toggle-pwd]');
    if (pwdBtn) {
      const id = pwdBtn.dataset.togglePwd;
      if (state.revealedPasswords.has(id)) state.revealedPasswords.delete(id);
      else state.revealedPasswords.add(id);
      renderAccounts();
      return;
    }

    const launchBtn = e.target.closest('[data-launch-browser]');
    if (launchBtn) {
      await launchAccountBrowser(launchBtn.dataset.launchBrowser);
      return;
    }

    const closeBtn = e.target.closest('[data-close-browser]');
    if (closeBtn) {
      await closeAccountBrowser(closeBtn.dataset.closeBrowser);
      return;
    }

    const startWarmBtn = e.target.closest('[data-start-warmer]');
    if (startWarmBtn) {
      await startWarmingAccounts([startWarmBtn.dataset.startWarmer]);
      return;
    }

    const stopWarmBtn = e.target.closest('[data-stop-warmer]');
    if (stopWarmBtn) {
      await stopWarmingAccount(stopWarmBtn.dataset.stopWarmer);
      return;
    }

    const editBtn = e.target.closest('[data-edit-account]');
    if (editBtn) {
      const acc = state.accounts.find((a) => a.id === editBtn.dataset.editAccount);
      if (acc) openAccountModal(acc);
    }
  });

  document.getElementById('btnAddAccount').addEventListener('click', () => openAccountModal());
  document.getElementById('btnNewPortfolio').addEventListener('click', () => openPortfolioModal());

  document.getElementById('btnStartWarmerSelected').addEventListener('click', async () => {
    const ids = Array.from(state.selectedAccountIds);
    if (!ids.length) return showToast('Select at least one account first.', true);
    await startWarmingAccounts(ids);
  });

  document.getElementById('btnStopWarmerSelected').addEventListener('click', async () => {
    const ids = Array.from(state.selectedAccountIds);
    if (!ids.length) return showToast('Select at least one account first.', true);
    for (const id of ids) {
      await stopWarmingAccount(id);
    }
  });

  document.getElementById('btnLaunchSelected').addEventListener('click', async () => {
    const ids = Array.from(state.selectedAccountIds);
    if (!ids.length) return showToast('Select at least one account first.', true);
    for (const id of ids) {
      await launchAccountBrowser(id);
    }
  });

  document.getElementById('btnCloseSelected').addEventListener('click', async () => {
    const ids = Array.from(state.selectedAccountIds);
    if (!ids.length) return showToast('Select at least one account first.', true);
    for (const id of ids) {
      await closeAccountBrowser(id);
    }
  });

  document.getElementById('btnDeleteSelected').addEventListener('click', async () => {
    const ids = Array.from(state.selectedAccountIds);
    if (!ids.length) return showToast('Select at least one account to delete.', true);
    if (!window.confirm(`Delete ${ids.length} selected account(s)?`)) return;
    try {
      await api('/api/accounts', {
        method: 'DELETE',
        body: JSON.stringify({ ids, deleteProfiles: true }),
      });
      state.selectedAccountIds.clear();
      await refreshAll();
      showToast(`Deleted ${ids.length} account(s).`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btnExportJson').addEventListener('click', () => {
    const params = new URLSearchParams({ format: 'json', portfolioId: state.activePortfolioId, search: state.search });
    window.location.href = `/api/accounts/export?${params.toString()}`;
  });

  document.getElementById('btnExportCsv').addEventListener('click', () => {
    const params = new URLSearchParams({ format: 'csv', portfolioId: state.activePortfolioId, search: state.search });
    window.location.href = `/api/accounts/export?${params.toString()}`;
  });

  document.getElementById('btnCloseAccountModal').addEventListener('click', closeAccountModal);
  document.getElementById('btnCancelAccountModal').addEventListener('click', closeAccountModal);
  document.getElementById('btnToggleModalPassword').addEventListener('click', (e) => {
    const input = document.getElementById('accPassword');
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    e.target.textContent = isHidden ? 'Hide' : 'Show';
  });
  document.getElementById('accSavedProxy').addEventListener('change', (e) => {
    if (e.target.value) document.getElementById('accProxy').value = e.target.value;
  });

  document.getElementById('accountForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('accId').value;
    const payload = {
      username: document.getElementById('accUsername').value,
      platform: document.getElementById('accPlatform').value,
      fullName: document.getElementById('accFullName').value,
      email: document.getElementById('accEmail').value,
      password: document.getElementById('accPassword').value,
      portfolioId: document.getElementById('accPortfolio').value,
      status: document.getElementById('accStatus').value,
      proxy: document.getElementById('accProxy').value,
      keywords: document.getElementById('accKeywords').value,
      notes: document.getElementById('accNotes').value,
    };

    try {
      if (id) {
        await api(`/api/accounts/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showToast('Account updated.');
      } else {
        await api('/api/accounts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Account created.');
      }
      closeAccountModal();
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btnClosePortfolioModal').addEventListener('click', closePortfolioModal);
  document.getElementById('btnCancelPortfolioModal').addEventListener('click', closePortfolioModal);
  document.getElementById('portfolioForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const id = state.editingPortfolioId;
      await api(id ? `/api/portfolios/${encodeURIComponent(id)}` : '/api/portfolios', {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify({
          name: document.getElementById('portName').value,
          keywords: document.getElementById('portKeywords').value,
          clipPreset: readPreset('port'),
        }),
      });
      closePortfolioModal();
      await refreshPortfolios();
      if (id && id === state.targetPortfolioId) {
        applyPortfolioPreset();
        updatePreview();
      }
      showToast(id ? 'Portfolio saved.' : 'Portfolio created.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btnAddProxies').addEventListener('click', async () => {
    const input = document.getElementById('proxyBulkInput');
    const lines = input.value.trim();
    if (!lines) return showToast('Paste at least one proxy line.', true);
    try {
      const data = await api('/api/proxies', {
        method: 'POST',
        body: JSON.stringify({ lines }),
      });
      input.value = '';
      await refreshProxies();
      showToast(`Added ${data.added.length} proxy entry(s).`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('proxiesTableBody').addEventListener('click', async (e) => {
    const testBtn = e.target.closest('[data-test-proxy]');
    if (testBtn) {
      const id = testBtn.dataset.testProxy;
      testBtn.disabled = true;
      testBtn.textContent = 'Testing...';
      try {
        await api(`/api/proxies/${encodeURIComponent(id)}/test`, { method: 'POST' });
        await refreshProxies();
      } catch (err) {
        showToast(err.message, true);
      } finally {
        testBtn.disabled = false;
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-proxy]');
    if (delBtn) {
      try {
        await api(`/api/proxies/${encodeURIComponent(delBtn.dataset.deleteProxy)}`, { method: 'DELETE' });
        await refreshProxies();
        showToast('Proxy removed.');
      } catch (err) {
        showToast(err.message, true);
      }
    }
  });

  document.getElementById('warmerConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {};
    for (const field of WARMER_CONFIG_FIELDS) {
      const el = document.getElementById(field.id);
      if (!el) continue;
      payload[field.key] = field.type === 'checkbox' ? el.checked : Number(el.value);
    }
    try {
      const res = await api('/api/warmer/config', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      state.warmer.config = res.config;
      populateWarmerConfigForm(true);
      showToast('Warmer settings saved.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btnWarmAllEligible').addEventListener('click', async () => {
    const ids = state.accounts
      .filter((a) => (a.status === 'new' || a.status === 'warming') && !a.warmerState)
      .map((a) => a.id);
    if (!ids.length) {
      return showToast('No eligible "New" or "Warming" accounts in current view.', true);
    }
    await startWarmingAccounts(ids);
  });

  document.getElementById('btnStopAllWarmers').addEventListener('click', async () => {
    try {
      const res = await api('/api/warmer/stop', {
        method: 'POST',
        body: JSON.stringify({ all: true }),
      });
      state.warmer = res.status;
      renderWarmer();
      renderJobs();
      await refreshAccounts();
      showToast('Stopped all warmer sessions.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('warmerActiveBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-stop-warmer]');
    if (btn) await stopWarmingAccount(btn.dataset.stopWarmer);
  });

  document.getElementById('warmerQueueBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-stop-warmer]');
    if (btn) await stopWarmingAccount(btn.dataset.stopWarmer);
  });

  document.getElementById('warmerCaptchaBanner').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-captcha-browser]');
    if (btn) await launchAccountBrowser(btn.dataset.captchaBrowser);
  });

  // Clips Queue controls
  bindLibrary();
  bindReview();
  bindPostEditor();
  document.getElementById('clipTargetPortfolio').addEventListener('change', e => {
    state.targetPortfolioId = e.target.value;
    applyPortfolioPreset();
    updatePreview();
  });
  function resetAnalysis() {
    state.analysis = { suggestions: [] };
    renderAnalysis();
  }
  document.getElementById('clipHighlightMode').addEventListener('change', resetAnalysis);
  document.getElementById('clipCaptionPreset').addEventListener('change', renderAnalysis);
  document.getElementById('clipKeyword').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btnAnalyze').click();
    }
  });
  document.getElementById('btnAnalyze').addEventListener('click', async () => {
    const sourceFilename = document.getElementById('clipSourceFile').value;
    if (!sourceFilename) return showToast('Select a source video first.', true);
    const highlightMode = document.getElementById('clipHighlightMode').value;
    const keyword = highlightMode === 'transcript' ? document.getElementById('clipKeyword').value.trim() : '';
    const job = { suggestions: [], keyword, busy: true, message: highlightMode === 'transcript'
      ? 'Reading speech locally. The first pass can take several minutes.' : 'Scanning audio levels...' };
    state.analyzing++;
    renderJobs();
    state.analysis = job;
    renderAnalysis();
    try {
      const result = await api('/api/clips/analyze', {
        method: 'POST', body: JSON.stringify({ sourceFilename, highlightMode, keyword }),
      });
      if (state.analysis !== job) return;
      job.suggestions = result.suggestions;
      job.message = job.suggestions.length ? 'Select a range to add it to Segments. Review before rendering.'
        : 'No matching highlights. Try a different keyword, mode or manual range.';
      if (highlightMode === 'transcript') {
        await loadTranscript(sourceFilename);
        await refreshLibrary();
      }
    } catch (err) {
      job.message = err.message;
    } finally {
      state.analyzing--;
      renderJobs();
      job.busy = false;
      if (state.analysis === job) renderAnalysis();
    }
  });
  document.getElementById('btnAutoAssign').addEventListener('click', async () => {
    try {
      const result = await api('/api/clips/auto-assign', {
        method: 'POST', body: JSON.stringify({ portfolioId: state.targetPortfolioId }),
      });
      await refreshClips();
      showToast(`Assigned ${result.assigned} clip(s). Skipped ${result.skipped} with duplicate or missing hashes.`);
    } catch (err) {
      showToast(err.message, true);
    }
  });
  document.getElementById('clipForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      sourceFilename: document.getElementById('clipSourceFile').value,
      segmentsText: document.getElementById('clipSegments').value,
      ...readPreset('clip'),
      portfolioId: state.targetPortfolioId || null,
      tightenSilence: document.getElementById('clipTightenSilence').checked,
      accountId: document.getElementById('clipTargetAccount').value || null,
      srtText: document.getElementById('clipSrtInput').value,
      normalizeAudio: document.getElementById('clipNormalizeAudio').checked,
    };
    try {
      if (!['none', 'srt'].includes(payload.captionPreset)) {
        await saveWords();
        if (state.review.filename !== payload.sourceFilename || state.review.edits.size) return;
      }
      const res = await api('/api/clips/process', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast(`Rendering ${res.totalSegments} clip(s)...`);
      await refreshClips();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btnSyncClips').addEventListener('click', async () => {
    try {
      const res = await api('/api/clips/sync', { method: 'POST' });
      await refreshClips();
      showToast(`Imported ${res.added.length} clip(s) from clips/.`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('clipStatusFilter').addEventListener('change', async (e) => {
    state.clipFilterStatus = e.target.value;
    applyClipFilter();
  });

  document.getElementById('clipsTableBody').addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-clip-assign]');
    if (!sel) return;
    const id = sel.dataset.clipAssign;
    try {
      await api(`/api/clips/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ accountId: sel.value || null }),
      });
      await refreshClips();
    } catch (err) {
      renderClips();
      showToast(err.message, true);
    }
  });

  document.getElementById('clipsTableBody').addEventListener('click', async (e) => {
    const previewBtn = e.target.closest('[data-preview-clip]');
    if (previewBtn) {
      const id = previewBtn.dataset.previewClip;
      const clip = state.clipsData.clips.find((c) => c.id === id);
      if (!clip) return;
      openPost(clip);
      return;
    }

    const uploadBtn = e.target.closest('[data-upload-clip]');
    if (uploadBtn) {
      const id = uploadBtn.dataset.uploadClip;
      try {
        await api(`/api/clips/${encodeURIComponent(id)}/open-uploader`, { method: 'POST' });
        await refreshAccounts();
        showToast('Opened uploader in isolated account browser.');
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    const statusBtn = e.target.closest('[data-toggle-clip-status]');
    if (statusBtn) {
      const id = statusBtn.dataset.toggleClipStatus;
      const nextStatus = statusBtn.dataset.nextStatus;
      try {
        await api(`/api/clips/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        });
        await refreshClips();
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-clip]');
    if (delBtn) {
      const id = delBtn.dataset.deleteClip;
      if (!window.confirm('Delete this clip record and file from clips/?')) return;
      try {
        await api(`/api/clips/${encodeURIComponent(id)}`, { method: 'DELETE' });
        await refreshClips();
        showToast('Clip deleted.');
      } catch (err) {
        showToast(err.message, true);
      }
    }
  });

  bindWorkspace(openAccountModal, openPortfolioModal);
}

async function init() {
  mountStaticShell();
  bindEvents();
  setupEventSource();
  await Promise.all([refreshAll(), refreshLogs()]);
  setInterval(updateWarmerCountdowns, 1000);
  await refreshLibrary();
}

init().catch((err) => showToast(err.message, true));
