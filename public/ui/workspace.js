import { state } from './state.js';
import { icon } from './icons.js';
import { NAV_ITEMS } from './registry.js';
import { renderOverview } from './overview.js';
import { openSource } from './library.js';
import { openPost } from './post.js';

const el = id => document.getElementById(id);
const read = key => localStorage.getItem('aw.' + key);
const save = (key, value) => localStorage.setItem('aw.' + key, value);
const studio = {
  library: 'Import a YouTube video or drop a local file. Open a source to start editing.',
  clipper: 'Select a source, then analyze speech or audio peaks for suggested cuts.',
  editor: 'Review the frame, trim a range and choose optional captions.',
  clips: 'Assign finished clips, prepare each post and track publication.',
};

const narrow = () => matchMedia('(max-width: 760px)').matches;

function rail(collapsed) {
  document.documentElement.classList.toggle('rail-small', collapsed);
  el('toggleSidebar').setAttribute('aria-expanded', String(!collapsed));
}

function navigate(tab) {
  if (narrow()) rail(true);
  const item = NAV_ITEMS.find(n => n.id === tab) || NAV_ITEMS[0];
  tab = state.activeTab = item.id;
  if (el('rememberTab').checked) save('page', tab);
  el('breadcrumb').textContent = item.group + ' / ' + item.label;
  for (const button of el('navList').querySelectorAll('button')) {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  const panel = studio[tab] ? 'clips' : el('tab-' + tab) ? tab : 'overview';
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + panel));
  if (!['clipper', 'editor'].includes(tab)) el('sourcePreview').pause();
  if (studio[tab]) {
    el('tab-clips').dataset.mode = tab;
    el('studioTitle').textContent = item.label;
    el('studioHint').textContent = studio[tab];
    const target = el('clipTargetPortfolio').closest('label');
    if (tab === 'clips') document.querySelector('.routing-row').prepend(target);
    else el('importTools').append(target);
    if (tab === 'library') {
      el('importDock').append(el('importTools'));
      el('sourceLibrary').open = true;
    } else {
      el('clipForm').prepend(el('importTools'));
      el('sourceLibrary').open = false;
    }
  }
  document.querySelector('.content-area').scrollTop = 0;
  renderOverview();
}

function preferences() {
  const root = document.documentElement;
  for (const key of ['theme', 'density']) {
    const select = el(key);
    if ([...select.options].some(o => o.value === read(key))) select.value = read(key);
    root.dataset[key] = select.value;
    select.onchange = () => save(key, root.dataset[key] = select.value);
  }
  el('displayName').value = read('name') || '';
  el('displayName').oninput = e => save('name', e.target.value);
  el('rememberTab').checked = read('remember') !== 'false';
  el('rememberTab').onchange = e => {
    save('remember', e.target.checked);
    save('page', e.target.checked ? state.activeTab : 'dashboard');
  };
  el('toggleSidebar').innerHTML = icon('sidebar');
  const adapt = () => rail(narrow() || read('collapsed') === 'true');
  matchMedia('(max-width: 760px)').addEventListener('change', adapt);
  adapt();
  el('toggleSidebar').onclick = () => {
    const collapsed = !root.classList.contains('rail-small');
    rail(collapsed);
    if (!narrow()) save('collapsed', collapsed);
  };
  function drawer(collapsed) {
    el('logDrawer').classList.toggle('collapsed', collapsed);
    el('btnToggleLogs').textContent = collapsed ? 'Expand' : 'Collapse';
    el('btnToggleLogs').setAttribute('aria-expanded', String(!collapsed));
  }
  drawer(read('logs') !== 'false');
  el('logDrawerToggle').onclick = () => {
    const collapsed = !el('logDrawer').classList.contains('collapsed');
    drawer(collapsed);
    save('logs', collapsed);
  };
}

function bindSearch(editAccount, editPortfolio) {
  const dialog = el('quickSearch');
  const query = el('quickQuery');
  const results = el('quickResults');
  el('openSearch').innerHTML = icon('search') + ' Search <kbd>Ctrl K</kbd>';
  function list() {
    const term = query.value.trim().toLowerCase();
    const items = [
      ...NAV_ITEMS.map(n => [n.label, n.group, () => navigate(n.id)]),
      ...state.portfolios.map(p => [p.name, 'Portfolio', () => editPortfolio(p)]),
      ...state.allAccounts.map(a => [a.username, a.platform, () => editAccount(a)]),
      ...state.sources.map(s => [s.title || s.name, 'Source', () => openSource(s.name), s.name]),
      ...state.allClips.map(c => [c.postTitle || c.filename, 'Clip', () => openPost(c), c.filename]),
    ];
    results.replaceChildren();
    for (const [label, group, run, extra] of items) {
      if (![label, group, extra].join(' ').toLowerCase().includes(term)) continue;
      const button = document.createElement('button');
      button.className = 'overview-row';
      const tag = document.createElement('small');
      tag.textContent = group;
      button.append(label, tag);
      button.onclick = () => { dialog.close(); run(); };
      results.append(button);
      if (results.childElementCount >= 50) break;
    }
    if (!results.childElementCount) results.textContent = 'No matches.';
    results.scrollTop = 0;
  }
  el('openSearch').onclick = () => {
    query.value = '';
    list();
    dialog.showModal();
    query.focus();
  };
  el('closeSearch').onclick = () => dialog.close();
  query.oninput = list;
  dialog.onkeydown = e => {
    if (e.key === 'Enter' && e.target === query) {
      e.preventDefault();
      results.firstElementChild?.click();
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const next = e.target === query ? results.firstElementChild
        : e.key === 'ArrowUp' ? e.target.previousElementSibling || query : e.target.nextElementSibling;
      next?.focus();
    }
  };
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('.modal-backdrop:not(.hidden)')) {
      e.preventDefault();
      el('openSearch').click();
    }
  });
}

function bindRowActions() {
  const menu = el('rowActions');
  const close = () => { menu.hidden = true; };
  window.addEventListener('blur', close);
  document.addEventListener('scroll', e => { if (!menu.contains(e.target)) close(); }, true);
  document.addEventListener('click', close);
  menu.onfocusout = e => { if (!menu.contains(e.relatedTarget)) close(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  document.addEventListener('contextmenu', e => {
    close();
    const row = e.target.closest('#accountsTableBody tr, #clipsTableBody tr, [data-source]');
    if (!row || e.target.closest('input, select, textarea')) return;
    const actions = row.dataset.source ? [row] : [...row.querySelectorAll('button:not(:disabled)')]
      .filter(button => button.textContent.trim() && !button.classList.contains('btn-danger'));
    if (!actions.length) return;
    e.preventDefault();
    menu.replaceChildren();
    for (const action of actions) {
      const button = document.createElement('button');
      button.className = 'overview-row';
      button.textContent = action === row ? 'Open in editor' : action.textContent.trim();
      button.onclick = () => action.click();
      menu.append(button);
    }
    menu.hidden = false;
    menu.style.left = Math.max(0, Math.min(innerWidth - menu.offsetWidth, e.clientX)) + 'px';
    menu.style.top = Math.max(0, Math.min(innerHeight - menu.offsetHeight, e.clientY)) + 'px';
    menu.firstElementChild.focus({ preventScroll: true });
  });
}

function bindResize() {
  const bar = el('panelResize');
  const grid = bar.parentElement;
  let width = Number(read('width')) || 400;
  function resize(value) {
    const max = Math.max(340, Math.min(680, grid.clientWidth - 460));
    const current = Math.max(340, Math.min(value, max));
    grid.style.setProperty('--tools-width', current + 'px');
    bar.setAttribute('aria-valuenow', current);
    bar.setAttribute('aria-valuemin', 340);
    bar.setAttribute('aria-valuemax', max);
    return current;
  }
  new ResizeObserver(() => resize(width)).observe(grid);
  bar.onpointerdown = e => bar.setPointerCapture(e.pointerId);
  bar.onpointermove = e => {
    if (bar.hasPointerCapture(e.pointerId)) width = resize(e.clientX - grid.getBoundingClientRect().left);
  };
  bar.onlostpointercapture = () => save('width', width);
  bar.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    width = resize(resize(width) + (e.key === 'ArrowLeft' ? -20 : 20));
    save('width', width);
  };
}

export function bindWorkspace(editAccount, editPortfolio) {
  preferences();
  bindSearch(editAccount, editPortfolio);
  bindRowActions();
  bindResize();
  el('tab-overview').addEventListener('change', e => {
    if (e.target.id !== 'calendarDay') return;
    state.calendarDay = e.target.value;
    renderOverview();
  });
  document.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.tab || data.go) navigate(data.tab || data.go);
    if (data.allDays !== undefined) {
      state.calendarDay = '';
      renderOverview();
    }
    if (data.post) openPost(state.allClips.find(c => c.id === data.post));
    if (data.preset) editPortfolio(state.portfolios.find(p => p.id === data.preset));
    if (data.newPortfolio !== undefined) el('btnNewPortfolio').click();
    if (data.accounts) {
      navigate('accounts');
      el('portfolioList').querySelector('[data-portfolio-id="' + CSS.escape(data.accounts) + '"]')?.click();
    }
  });
  navigate(el('rememberTab').checked ? read('page') : 'dashboard');
  setInterval(() => { if (state.activeTab === 'dashboard') renderOverview(); }, 60000);
}
