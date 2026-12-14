import { api } from './api.js';
import { state } from './state.js';
import { showToast } from './render.js';

const el = id => document.getElementById(id);
const caption = () => [el('clipPreviewCaption').value.trim(), el('postHashtags').value.trim()].filter(Boolean).join(' ');

function drawCover() {
  const post = state.post;
  const canvas = el('coverImage');
  const ready = Boolean(post?.frame);
  canvas.hidden = !ready;
  el('downloadCover').disabled = !ready;
  el('removeCover').hidden = !post?.cover;
  el('coverStatus').textContent = post?.cover ? `Cover at ${post.cover.time.toFixed(2)}s` : 'Pause the clip and choose a frame for the cover.';
  if (!ready) return;
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.drawImage(post.frame, 0, 0);
  const headline = el('coverHeadline').value.trim();
  if (!headline) return;
  let size = Math.round(width * 0.085);
  let lines;
  do {
    ctx.font = `bold ${size}px Arial`;
    lines = [''];
    for (const word of headline.split(/\s+/)) {
      const next = (lines.at(-1) + ' ' + word).trim();
      if (lines.at(-1) && ctx.measureText(next).width > width * 0.82) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    if (lines.length * size * 1.2 < height * 0.42 || size <= 18) break;
    size -= 4;
  } while (true);
  const top = height * 0.55 - lines.length * size * 0.6;
  ctx.fillStyle = 'rgba(27,26,24,0.85)';
  ctx.fillRect(width * 0.05, top - size * 0.25, width * 0.90, (lines.length * 1.2 + 0.5) * size);
  ctx.fillStyle = '#FAF8F3';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line, width / 2, top + (i + 0.5) * size * 1.2, width * 0.82));
}

function capture(video) {
  if (!state.post || video.readyState < 2 || video.seeking) return showToast('Wait for a frame to load.', true);
  video.pause();
  const frame = document.createElement('canvas');
  frame.width = el('coverImage').width = video.videoWidth;
  frame.height = el('coverImage').height = video.videoHeight;
  frame.getContext('2d').drawImage(video, 0, 0);
  state.post.frame = frame;
  state.post.cover = { time: video.currentTime };
  drawCover();
}

export function openPost(clip) {
  const post = { clip, cover: clip.cover || null, frame: null };
  state.post = post;
  const account = state.allAccounts.find(a => a.id === clip.accountId);
  el('postAccount').textContent = account ? `${account.username} · ${account.platform}` : 'Unassigned clip';
  el('clipPreviewTitle').textContent = 'Post editor // ' + clip.filename;
  const text = clip.caption || '';
  const tags = text.match(/(?:^|\s)(?:#[^\s#]+\s*)+$/u)?.[0] || '';
  const plan = clip.plannedAt && new Date(clip.plannedAt);
  el('postPlan').value = plan ? new Date(plan.getTime() - plan.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  el('postRevenue').value = clip.revenueCents == null ? '' : (clip.revenueCents / 100).toFixed(2);
  el('postTitle').value = clip.postTitle || '';
  el('clipPreviewCaption').value = text.slice(0, text.length - tags.length).trimEnd();
  el('postHashtags').value = tags.trim();
  el('coverHeadline').value = clip.cover?.headline || '';
  const video = el('clipPreviewVideo');
  video.src = `/api/clips/${encodeURIComponent(clip.id)}/media`;
  el('downloadClip').href = video.src;
  el('downloadClip').download = clip.filename;
  video.onloadeddata = () => {
    if (state.post !== post || !post.cover) return;
    if (post.cover.time === 0) capture(video);
    else {
      video.onseeked = () => {
        video.onseeked = null;
        if (state.post === post && post.cover) capture(video);
      };
      video.currentTime = Math.min(post.cover.time, video.duration);
    }
  };
  drawCover();
  el('clipPreviewModal').classList.remove('hidden');
  el('postTitle').focus();
}

export function bindPostEditor() {
  const video = el('clipPreviewVideo');
  el('chooseCover').onclick = () => capture(video);
  el('coverHeadline').oninput = drawCover;
  el('removeCover').onclick = () => {
    state.post.frame = state.post.cover = null;
    el('coverHeadline').value = '';
    drawCover();
  };
  el('downloadCover').onclick = () => {
    const link = document.createElement('a');
    link.download = state.post.clip.filename.replace(/\.[^.]+$/, '') + '-cover.jpg';
    link.href = el('coverImage').toDataURL('image/jpeg', 0.94);
    link.click();
  };
  el('copyPost').onclick = async () => {
    try {
      await navigator.clipboard.writeText([el('postTitle').value.trim(), caption()].filter(Boolean).join('\n\n'));
      showToast('Post copied.');
    } catch (err) { showToast(err.message, true); }
  };
  el('savePost').onclick = async () => {
    const post = state.post;
    if (!post.cover && el('coverHeadline').value.trim()) return showToast('Choose a frame for the headline first.', true);
    if (!el('postPlan').reportValidity() || !el('postRevenue').reportValidity()) return;
    const payload = {
      plannedAt: el('postPlan').value ? new Date(el('postPlan').value).toISOString() : null,
      revenueCents: el('postRevenue').value ? Math.round(el('postRevenue').valueAsNumber * 100) : null,
      postTitle: el('postTitle').value, caption: caption(),
      cover: post.cover && { time: post.cover.time, headline: el('coverHeadline').value } };
    try {
      const { clip } = await api('/api/clips/' + encodeURIComponent(post.clip.id), {
        method: 'PATCH', body: JSON.stringify(payload),
      });
      const current = state.clipsData.clips.find(c => c.id === clip.id);
      if (current) Object.assign(current, clip);
      showToast('Post saved locally.');
    } catch (err) { showToast(err.message, true); }
  };
  el('btnCloseClipPreview').onclick = () => {
    state.post = null;
    video.onseeked = video.onloadeddata = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    el('clipPreviewModal').classList.add('hidden');
  };
  el('clipPreviewModal').onkeydown = e => {
    if (e.key === 'Escape') el('btnCloseClipPreview').click();
  };
}
