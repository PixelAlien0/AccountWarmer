import { renderOverview, renderJobs } from './overview.js';
import { api } from './api.js';
import { state } from './state.js';
import { renderClips, renderSources, showToast } from './render.js';

const el = id => document.getElementById(id);
let generation = 0;

export async function refreshLibrary() {
  const token = ++generation;
  const data = await api('/api/sources');
  if (generation !== token) return;
  state.sources = data.sources;
  state.clipsData.inputFiles = data.sources;
  renderOverview();
  renderSources();
  renderClips();
}

export function openSource(name) {
  const item = state.sources.find(s => s.name === name);
  if (!item) return showToast('Refresh the library and try again.', true);
  if (item.portfolioId && state.portfolios.some(p => p.id === item.portfolioId)) {
    el('clipTargetPortfolio').value = item.portfolioId;
    el('clipTargetPortfolio').dispatchEvent(new Event('change'));
  }
  if (!['clipper', 'editor'].includes(state.activeTab)) {
    document.querySelector('[data-tab="editor"]').click();
  }
  el('sourceLibrary').open = false;
  el('clipSourceFile').value = name;
  el('clipSourceFile').dispatchEvent(new Event('change'));
}

export function bindLibrary() {
  const status = el('youtubeStatus');
  el('sourceSearch').addEventListener('input', renderSources);
  el('sourceRows').addEventListener('click', e => {
    const button = e.target.closest('[data-source]');
    if (button) openSource(button.dataset.source);
  });
  el('btnRefreshInputs').onclick = () => refreshLibrary().catch(err => showToast(err.message, true));
  el('addLocal').onclick = () => el('localFile').click();
  const library = el('sourceLibrary');
  library.ondragover = e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    library.classList.add('dropping');
  };
  library.ondragleave = e => {
    if (!library.contains(e.relatedTarget)) library.classList.remove('dropping');
  };
  library.ondrop = e => {
    e.preventDefault();
    library.classList.remove('dropping');
    if (e.dataTransfer.files.length !== 1) return showToast('Drop one video at a time.', true);
    importVideo(e.dataTransfer.files[0]);
  };
  el('localFile').onchange = e => importVideo(e.target.files[0]);

  function imported(filename) {
    if (['library', 'clipper', 'editor'].includes(state.activeTab)) openSource(filename);
    else showToast('Import complete. Open Source Library to edit.');
  }
  async function importVideo(file) {
    if (!file || el('addLocal').disabled) return;
    const message = el('libraryMessage');
    el('addLocal').disabled = true; renderJobs();
    message.textContent = 'Importing ' + file.name;
    try {
      const params = new URLSearchParams({ name: file.name, portfolioId: state.targetPortfolioId });
      const { source } = await api('/api/sources/local?' + params, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
      });
      await refreshLibrary();
      message.textContent = '';
      imported(source.name);
    } catch (err) { message.textContent = err.message; }
    finally {
      el('localFile').value = '';
      el('addLocal').disabled = false; renderJobs();
    }
  }

  el('inspectYoutube').onclick = async () => {
    status.textContent = 'Checking video...';
    el('inspectYoutube').disabled = true;
    try {
      const info = await api('/api/sources/youtube/inspect', { method: 'POST',
        body: JSON.stringify({ url: el('youtubeUrl').value }) });
      status.textContent = [info.title, Math.round(info.duration || 0) + 's', info.qualities.map(q => q + 'p').join(', ')].join(' · ');
    } catch (err) { status.textContent = err.message; }
    finally { el('inspectYoutube').disabled = false; }
  };
  async function track(job) {
    el('importYoutube').disabled = true; renderJobs();
    try {
      while (job.status === 'downloading') {
        status.textContent = job.progress;
        await new Promise(resolve => setTimeout(resolve, 1200));
        job = await api('/api/sources/youtube/status');
      }
      if (job.status === 'error') throw new Error(job.error);
      await refreshLibrary();
      imported(job.filename);
      status.textContent = 'Import complete.';
    } catch (err) { status.textContent = err.message; }
    finally { el('importYoutube').disabled = false; renderJobs(); }
  }
  el('importYoutube').onclick = async () => {
    el('importYoutube').disabled = true; renderJobs();
    try {
      await track(await api('/api/sources/youtube/import', { method: 'POST', body: JSON.stringify({
        url: el('youtubeUrl').value, quality: el('youtubeQuality').value, portfolioId: state.targetPortfolioId,
      }) }));
    } catch (err) {
      status.textContent = err.message;
      el('importYoutube').disabled = false; renderJobs();
    }
  };
  api('/api/sources/youtube/status').then(job => {
    if (job.status === 'downloading') track(job);
  }).catch(err => { status.textContent = err.message; });
}
