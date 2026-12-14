import { state } from './state.js';
import { escapeHtml as h, formatDateShort, formatTime } from './api.js';
import { DASHBOARD_METRICS, NAV_ITEMS } from './registry.js';
import { icon } from './icons.js';

const el = id => document.getElementById(id);
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const bytes = items => items.reduce((n, item) => n + Number(item.sizeBytes || 0), 0);
const timeOf = c => c.status === 'posted' ? c.postedAt : c.plannedAt;

function header(group, title, action = '') {
  return `<header class="page-header"><div><div class="page-kicker">${h(group)}</div>
    <h1>${h(title)}</h1></div>${action}</header>`;
}

function card(title, body, action = '') {
  return `<article class="overview-card"><div class="card-title"><h2>${h(title)}</h2>${action}</div>${body}</article>`;
}

function link(tab, label, primary = false) {
  return `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary btn-sm'}"
    data-go="${h(tab)}">${h(label)}</button>`;
}

function empty(message) {
  return `<p class="quiet">${h(message)}</p>`;
}

function activity(limit) {
  return state.logs.slice(-limit).reverse().map(log => `<div class="overview-row">
    <small>${h(formatTime(log.timestamp))}</small><span>${h(log.message)}</span></div>`).join('')
    || empty('No activity recorded yet.');
}

function clipList(items, fallback, revenue = false) {
  return items.map(c => {
    const account = state.allAccounts.find(a => a.id === c.accountId)?.username || 'Unassigned';
    const detail = revenue ? usd.format(c.revenueCents / 100) : timeOf(c) ? formatDateShort(timeOf(c)) : c.archived ? 'Date unknown' : 'Edit post';
    const status = c.archived ? 'Archived' : c.status === 'posted' ? 'Posted' : c.plannedAt ? 'Planned' : 'Queued';
    const body = `<span>${h(c.postTitle || c.filename)}<small>${h(account)} / ${h(status)}</small></span>
      <strong>${h(detail)}</strong>`;
    if (c.archived) return `<div class="overview-row">${body}</div>`;
    return `<button class="overview-row" data-post="${h(c.id)}" type="button">${body}</button>`;
  }).join('') || empty(fallback);
}

function dashboard(schedule) {
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = el('displayName').value.trim();
  const date = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const size = bytes(state.sources) + bytes(state.allClips);
  const metrics = { ...state.summary, ...state.clipsData.summary, total: state.summary.total,
    sources: state.sources.length, storage: size >= 2 ** 30 ? (size / 2 ** 30).toFixed(1) + ' GB' : (size / 2 ** 20).toFixed(1) + ' MB' };
  const tiles = DASHBOARD_METRICS.map(([label, key, glyph, tab, tone]) =>
    `<button type="button" class="metric" data-tone="${h(tone)}" data-go="${h(tab)}">
      <span>${h(label)}${icon(glyph)}</span><strong data-metric="${h(key)}">${h(metrics[key])}</strong></button>`).join('');
  const today = schedule.filter(c => new Date(timeOf(c)).toDateString() === now.toDateString());
  return header(date, greeting + (name ? ', ' + name : ''), link('library', 'Import video', true)) +
    `<div class="overview-body"><div class="metrics">${tiles}</div><div class="overview-columns">
      <div class="agenda">
        ${card("Today's schedule", clipList(today, 'No posts planned today. Set a time in the post editor.'), link('calendar', 'Calendar'))}
        ${card('Latest queued clips', clipList(state.allClips.filter(c => c.status === 'queued').slice(0, 3),
          'Your rendered clips will appear here.'), link('clips', 'Open queue'))}
      </div>
      ${card('Recent activity', activity(5), link('logs', 'View all'))}
    </div></div>`;
}

function portfolioRows() {
  return state.portfolios.map(p => `<div class="overview-row">
    <button class="btn btn-ghost" data-accounts="${h(p.id)}">${h(p.name)}</button>
    <small>${h(p.accountCount)} accounts</small>
    <button class="btn btn-secondary btn-sm" data-preset="${h(p.id)}">Edit preset</button></div>`).join('');
}

function analytics() {
  const groups = new Map(state.portfolios.map(p => [p.id, { name: p.name, queued: 0, posted: 0 }]));
  for (const c of state.allClips) {
    if (!groups.has(c.portfolioId)) groups.set(c.portfolioId, { name: 'Unassigned', queued: 0, posted: 0 });
    const group = groups.get(c.portfolioId);
    if (c.status === 'posted') group.posted++;
    else group.queued++;
  }
  return [...groups.values()].map(g => `<div class="overview-row"><span>${h(g.name)}</span>
    <strong>${h(g.queued)} queued</strong><strong>${h(g.posted)} posted</strong></div>`).join('');
}

export function renderJobs() {
  const job = state.clipsData.clipper;
  const jobs = [];
  if (el('addLocal').disabled || el('importYoutube').disabled) jobs.push('Importing');
  if (state.analyzing) jobs.push('Analyzing');
  if (job?.processing) jobs.push(`Rendering ${job.doneCount}/${job.totalCount}`);
  if (state.warmer.active.length) jobs.push('Warming ' + state.warmer.active.length);
  const status = el('jobStatus');
  status.textContent = jobs.join(' / ') || (job?.lastError ? 'Render failed' : 'Idle');
  status.dataset.go = jobs[0] === 'Importing' ? 'library' : jobs.length && jobs[0].startsWith('Warming') ? 'warmer'
    : jobs.length || job?.lastError ? 'clipper' : 'logs';
  status.dataset.busy = String(Boolean(jobs.length));
}

export function renderOverview() {
  renderJobs();
  const page = NAV_ITEMS.find(item => item.id === state.activeTab);
  const container = el('tab-overview');
  if (!container.classList.contains('active')) return;
  const records = [...state.allClips, ...(state.clipsData.archivedPosts || [])];
  const schedule = records.filter(timeOf).sort((a, b) => Date.parse(timeOf(a)) - Date.parse(timeOf(b)));
  if (page.id === 'dashboard') {
    container.innerHTML = dashboard(schedule);
    return;
  }
  let content = '';
  if (page.id === 'portfolios') content = card('Account groups', portfolioRows(),
    '<button class="btn btn-primary" data-new-portfolio>New portfolio</button>');
  if (page.id === 'logs') content = card('Latest events', activity(300));
  if (page.id === 'analytics') content = card('Clip status by portfolio', analytics(), link('clips', 'Open queue'));
  if (page.id === 'calendar') {
    const selected = schedule.filter(c => {
      const date = new Date(timeOf(c));
      const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
      return !state.calendarDay || local.toISOString().slice(0, 10) === state.calendarDay;
    });
    content = `<div class="input-row"><label class="field">Filter by local date
      <input id="calendarDay" type="date" class="input" value="${h(state.calendarDay)}" /></label>
      <button type="button" class="btn btn-secondary" data-all-days>All dates</button></div>` +
      card('Planned posts / local time', clipList(selected.filter(c => c.status === 'queued'),
        'No planned posts. Set a time in the post editor and publish manually.'), link('clips', 'Plan a post')) +
      card('Published', clipList(selected.filter(c => c.status === 'posted').reverse(), 'No posted clips for these dates.'));
  }
  if (page.id === 'history') {
    content = card('Published and archived posts', clipList(records.filter(c => c.status === 'posted')
      .sort((a, b) => (Date.parse(b.postedAt) || 0) - (Date.parse(a.postedAt) || 0)), 'No posted clips yet.'), link('clips', 'Open queue'));
  }
  if (page.id === 'revenue') {
    const entries = records.filter(c => c.revenueCents != null);
    const total = entries.reduce((n, c) => n + c.revenueCents, 0);
    content = card('Recorded earnings / ' + usd.format(total),
      clipList(entries, 'Enter earnings in the post editor to track revenue here.', true), link('clips', 'Open queue'));
  }
  container.innerHTML = header(page.group, page.label) + `<div class="overview-body">${content}</div>`;
}
