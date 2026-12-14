import { api } from './api.js';
import { state } from './state.js';
import { renderAnalysis, segmentLine, showToast } from './render.js';
import { captionCues, styles } from './cues.js';

const el = id => document.getElementById(id);
const review = state.review;
let cues = [];
let stopAt = null;
let rangeLine = '';
let frameRequest;

function draw() {
  const video = el('sourcePreview');
  const canvas = el('framingPreview');
  const framing = el('clipFraming').value;
  const box = canvas.parentElement;
  box.dataset.framing = framing;
  const caption = el('captionPreview');
  caption.replaceChildren();
  if (video.readyState < 2 || !video.videoWidth) return;
  const aspect = framing === 'original' ? video.videoWidth / video.videoHeight : 9 / 16;
  const w = Math.round(640 * Math.min(aspect, 1));
  const h = Math.round(w / aspect);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  box.style.aspectRatio = w + ' / ' + h;
  const ctx = canvas.getContext('2d');
  const fill = Math.max(w / video.videoWidth, h / video.videoHeight);
  const fit = Math.min(w / video.videoWidth, h / video.videoHeight);
  function paint(scale) {
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    ctx.drawImage(video, (w - width) / 2, (h - height) / 2, width, height);
  }
  if (framing === 'blur') {
    ctx.filter = 'blur(9px)';
    paint(fill * 1.14);
    ctx.filter = 'none';
  }
  paint(framing === 'crop' ? fill : fit);
  const time = video.currentTime - Number(el('reviewStart').value);
  const cue = cues.find(c => c.start <= time && c.end > time);
  if (!cue) return;
  const preset = el('clipCaptionPreset').value;
  caption.dataset.preset = preset;
  caption.style.fontSize = (styles[preset].size * box.clientHeight / 1920) + 'px';
  cue.parts.forEach((part, index) => {
    if (index === cue.split) caption.append(document.createElement('br'));
    else if (index) caption.append(' ');
    const span = document.createElement('span');
    if (index === cue.active) span.className = 'active-word';
    span.textContent = part;
    caption.append(span);
  });
}

export function updatePreview() {
  const start = +el('reviewStart').value;
  const end = +el('reviewEnd').value;
  const preset = el('clipCaptionPreset').value;
  cues = captionCues(review.transcript, start, end, preset);
  el('reviewHint').textContent = preset === 'srt' ? 'SRT captions appear in the finished clip.'
    : preset !== 'none' && !review.transcript ? 'Analyze in Transcript mode to preview and edit words.'
    : 'Preview uses source timing. Silence cuts apply during export.';
  el('editCount').textContent = review.edits.size ? review.edits.size + ' pending' : '';
  draw();
}

function selectLine(line) {
  rangeLine = line;
  el('updateRange').disabled = !line;
}

function setRange(start, end) {
  el('reviewStart').value = el('trimStart').value = start;
  el('reviewEnd').value = el('trimEnd').value = end;
  updatePreview();
}

export async function saveWords() {
  if (!review.edits.size) return;
  const { filename, edits } = review;
  const sent = [...edits.entries()];
  const result = await api('/api/clips/transcript', { method: 'PATCH', body: JSON.stringify({
    sourceFilename: filename, edits: sent.map(([, edit]) => edit),
  }) });
  for (const [key, edit] of sent) if (edits.get(key) === edit) edits.delete(key);
  if (review.filename !== filename || edits.size) return;
  review.transcript = result.transcript;
  review.selected = null;
  el('wordTiming').classList.add('hidden');
  renderAnalysis();
  updatePreview();
}

export async function loadTranscript(filename) {
  const data = await api('/api/clips/transcript?' + new URLSearchParams({ sourceFilename: filename }));
  if (review.filename !== filename) return;
  review.transcript = data.transcript;
  review.selected = null;
  el('wordTiming').classList.add('hidden');
  for (const edit of review.edits.values()) {
    const word = review.transcript.segments[edit.segment]?.words[edit.index];
    if (word) Object.assign(word, { word: edit.text, start: edit.start, end: edit.end });
  }
  renderAnalysis();
  updatePreview();
}

function bindWordTiming(video) {
  const lines = el('transcriptLines');
  for (const [button, step] of [['prevWords', -1], ['nextWords', 1]]) {
    el(button).onclick = () => {
      state.analysis.page += step;
      el('wordTiming').classList.add('hidden');
      renderAnalysis();
      lines.scrollTop = 0;
    };
  }
  lines.addEventListener('focusin', e => {
    const input = e.target.closest('[data-word]');
    if (!input) return;
    const segment = Number(input.dataset.segment);
    const index = Number(input.dataset.word);
    const word = review.transcript.segments[segment].words[index];
    review.selected = { segment, index, word };
    el('wordTiming').classList.remove('hidden');
    el('selectedWord').textContent = word.word;
    el('wordStart').value = word.start;
    el('wordEnd').value = word.end;
    video.pause();
    if (Number.isFinite(word.start)) video.currentTime = word.start;
  });
  function edit(e) {
    if (!review.selected) return;
    const { segment, index, word } = review.selected;
    if (e.target.matches('[data-word]')) word.word = e.target.value;
    else {
      word.start = el('wordStart').valueAsNumber;
      word.end = el('wordEnd').valueAsNumber;
    }
    el('selectedWord').textContent = word.word;
    review.edits.set(segment + ':' + index, { segment, index, text: word.word, start: word.start, end: word.end });
    updatePreview();
  }
  lines.oninput = edit;
  el('wordTiming').oninput = edit;
  el('saveTranscript').onclick = async () => {
    try {
      await saveWords();
      showToast('Transcript edits saved.');
    } catch (err) { showToast(err.message, true); }
  };
}

// Keep cut history scoped to one source. Committed transcript changes stay on disk.
function bindCutHistory(video, field) {
  const stack = [];
  let cursor = -1;
  const undo = el('undoCut');
  const redo = el('redoCut');
  function buttons() {
    undo.disabled = cursor <= 0;
    redo.disabled = cursor >= stack.length - 1;
  }
  function snapshot() {
    return JSON.stringify([el('reviewStart').value, el('reviewEnd').value, field.value, rangeLine,
      el('clipFraming').value, el('clipCaptionPreset').value]);
  }
  function record() {
    if (!review.filename) return;
    const frame = snapshot();
    if (stack[cursor] === frame) return;
    stack.splice(cursor + 1);
    stack.push(frame);
    if (stack.length > 80) stack.shift();
    cursor = stack.length - 1;
    buttons();
  }
  function restore(step) {
    if (!stack[cursor + step]) return;
    cursor += step;
    const [start, end, segments, line, framing, preset] = JSON.parse(stack[cursor]);
    field.value = segments;
    selectLine(line);
    el('clipFraming').value = framing;
    el('clipCaptionPreset').value = preset;
    renderAnalysis();
    setRange(start, end);
    video.pause();
    if (start) video.currentTime = +start;
    buttons();
  }
  undo.onclick = () => restore(-1);
  redo.onclick = () => restore(1);
  for (const id of ['trimStart', 'trimEnd', 'reviewStart', 'reviewEnd', 'clipSegments', 'clipFraming', 'clipCaptionPreset']) {
    el(id).addEventListener('change', record);
  }
  for (const id of ['setReviewStart', 'setReviewEnd', 'addRange', 'updateRange', 'clipSuggestions']) {
    el(id).addEventListener('click', record);
  }
  document.addEventListener('keydown', e => {
    if (!['editor', 'clipper'].includes(state.activeTab) || !review.filename || e.defaultPrevented ||
        e.target.closest('input, textarea, select, [contenteditable], [role="separator"]') ||
        document.querySelector('dialog[open], .modal-backdrop:not(.hidden), #rowActions:not([hidden])')) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key !== 'z' && key !== 'y') return;
      e.preventDefault();
      restore(e.shiftKey || key === 'y' ? 1 : -1);
      return;
    }
    if (e.altKey || e.shiftKey || !Number.isFinite(video.duration)) return;
    if (key === ' ' && !e.target.closest('button, summary')) {
      if (video.paused) video.play().catch(err => showToast(err.message, true));
      else video.pause();
    } else if (key === 'i' || key === 'o') {
      el(key === 'i' ? 'setReviewStart' : 'setReviewEnd').click();
    } else if (key === 'arrowleft' || key === 'arrowright') {
      video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + (key === 'arrowleft' ? -1 : 1)));
    } else return;
    e.preventDefault();
    // Handle native video keys before Chromium also applies its default seek.
    if (e.target === video) e.stopPropagation();
  }, true);
  return () => {
    stack.length = 0;
    cursor = -1;
    buttons();
    record();
  };
}

export function bindReview() {
  const video = el('sourcePreview');
  const field = el('clipSegments');
  let selection = 0;
  bindWordTiming(video);
  function playback() {
    if (stopAt !== null && video.currentTime >= stopAt) {
      video.pause();
      stopAt = null;
    }
    draw();
    if (!video.paused && !video.ended) frameRequest = requestAnimationFrame(playback);
  }
  video.onplay = () => { cancelAnimationFrame(frameRequest); playback(); };
  video.onpause = () => { stopAt = null; cancelAnimationFrame(frameRequest); draw(); };
  video.onseeked = video.onloadeddata = draw;
  video.onerror = () => {
    if (video.hasAttribute('src')) el('reviewHint').textContent = 'This browser cannot play the source. Try an H.264 MP4.';
  };
  new ResizeObserver(draw).observe(el('framingPreview'));
  el('clipFraming').onchange = updatePreview;
  el('clipCaptionPreset').onchange = updatePreview;

  for (const edge of ['Start', 'End']) {
    const number = el('review' + edge);
    const slider = el('trim' + edge);
    slider.oninput = () => {
      number.value = slider.value;
      video.currentTime = +number.value;
      updatePreview();
    };
    number.oninput = () => { slider.value = number.value; updatePreview(); };
    el('setReview' + edge).onclick = () => {
      number.value = slider.value = video.currentTime.toFixed(2);
      updatePreview();
    };
  }
  function validRange() {
    const start = el('reviewStart').valueAsNumber;
    const end = el('reviewEnd').valueAsNumber;
    if (start >= 0 && end > start && end <= +el('reviewEnd').max + 0.001) return true;
    showToast('Choose a start and end inside the source video.', true);
    return false;
  }
  el('previewRange').onclick = () => {
    if (!validRange()) return;
    video.currentTime = +el('reviewStart').value;
    stopAt = +el('reviewEnd').value;
    video.play().catch(err => showToast(err.message, true));
  };
  function append(line) {
    if (!field.value.split('\n').includes(line)) field.value = [field.value.trimEnd(), line].filter(Boolean).join('\n');
    selectLine(line);
    field.scrollTop = field.scrollHeight;
  }
  field.oninput = () => selectLine('');
  el('addRange').onclick = () => {
    if (validRange()) append(el('reviewStart').value + ' - ' + el('reviewEnd').value);
  };
  el('updateRange').onclick = () => {
    if (!validRange()) return;
    const lines = field.value.split('\n');
    const i = lines.indexOf(rangeLine);
    if (i < 0) return;
    const suffix = rangeLine.includes('|') ? ' ' + rangeLine.slice(rangeLine.indexOf('|')) : '';
    lines[i] = el('reviewStart').value + ' - ' + el('reviewEnd').value + suffix;
    field.value = lines.join('\n');
    selectLine(lines[i]);
  };
  el('clipSuggestions').onclick = e => {
    const button = e.target.closest('[data-suggestion]');
    if (!button) return;
    const item = state.analysis.suggestions[button.dataset.suggestion];
    setRange(item.startSec, item.endSec);
    video.currentTime = item.startSec;
    append(segmentLine(item));
    el('reviewPanel').scrollIntoView({ block: 'nearest' });
  };
  const resetHistory = bindCutHistory(video, field);
  el('clipSourceFile').onchange = async e => {
    const token = ++selection;
    const filename = e.target.value;
    if (review.filename) review.drafts.set(review.filename, {
      edits: review.edits, segments: field.value, srt: el('clipSrtInput').value,
    });
    const draft = review.drafts.get(filename);
    Object.assign(review, { filename, transcript: null, selected: null, edits: draft?.edits || new Map() });
    field.value = draft?.segments || '';
    el('clipSrtInput').value = draft?.srt || '';
    selectLine('');
    el('wordTiming').classList.add('hidden');
    el('clipTranscript').open = false;
    state.analysis = { suggestions: [] };
    renderAnalysis();
    video.pause();
    video.removeAttribute('src');
    video.load();
    el('framingPreview').getContext('2d').clearRect(0, 0, 640, 640);
    el('reviewPanel').classList.toggle('hidden', !filename);
    const meta = el('clipSourceMeta');
    meta.textContent = filename ? 'Reading video...' : 'Select a video from your library.';
    if (!filename) return resetHistory();
    const duration = state.sources.find(item => item.name === filename)?.durationSec || 30;
    const bounds = ['trimStart','trimEnd','reviewStart','reviewEnd'];
    for (const id of bounds) el(id).max = duration;
    setRange(0, Math.min(30, duration));
    resetHistory();
    video.src = '/api/sources/media?' + new URLSearchParams({ filename });
    try {
      const { info, hasTranscript } = await api('/api/clips/probe', { method: 'POST', body: JSON.stringify({ filename }) });
      if (token !== selection) return;
      meta.textContent = `${info.width}x${info.height} · ${Math.round(info.durationSec)}s · ${info.hasAudio ? 'Audio' : 'No audio'}`;
      for (const id of bounds) el(id).max = info.durationSec;
      if (+el('reviewEnd').value > info.durationSec) {
        setRange(+el('reviewStart').value, info.durationSec);
        resetHistory();
      }
      if (hasTranscript) await loadTranscript(filename);
    } catch (err) { if (review.filename === filename) meta.textContent = err.message; }
  };
}
