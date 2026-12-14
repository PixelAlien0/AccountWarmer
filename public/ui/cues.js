export const styles = {
  streamer_pop: { size: 86, bold: -1, outline: 6, limit: 4, width: 18 },
  editorial_clean: { size: 62, bold: 0, outline: 3, limit: 12, width: 26 },
  minimal: { size: 46, bold: 0, outline: 2, limit: 7, width: 34 },
};

export function sliceWords(transcript, startSec, endSec) {
  const result = [];
  for (const segment of transcript.segments || []) {
    for (const word of segment.words || []) {
      const text = String(word.word ?? '').trim();
      const start = Math.max(0, word.start - startSec);
      const end = Math.min(endSec, word.end) - startSec;
      if (text && end > start) result.push({ text, start, end });
    }
  }
  return result;
}

function phrases(words, style, pop) {
  const groups = [];
  let group = [];
  let length = 0;
  for (const word of words) {
    const last = group.at(-1);
    if (last && (word.start - last.end > 0.55 || /[.!?。！？]["']?$/.test(last.text)
        || group.length >= style.limit || length + word.text.length > style.width * (pop ? 1.6 : 2))) {
      groups.push(group);
      group = [];
      length = 0;
    }
    group.push(word);
    length += word.text.length + 1;
  }
  if (group.length) groups.push(group);
  if (pop) {
    // Avoid a lone trailing word when a four-word group can spare one.
    for (let i = 1; i < groups.length; i++) {
      const prev = groups[i - 1];
      if (groups[i].length === 1 && prev.length === 4 && groups[i][0].start - prev.at(-1).end < 0.55
          && !/[.!?。！？]$/.test(prev.at(-1).text)) groups[i].unshift(prev.pop());
    }
  }
  return groups;
}

export function captionCues(transcript, startSec, endSec, preset) {
  if (!transcript || !Object.hasOwn(styles, preset)) return [];
  const style = styles[preset];
  const pop = preset === 'streamer_pop';
  const words = sliceWords(transcript, startSec, endSec);
  const cues = [];
  let sentenceStart = true;
  for (const group of phrases(words, style, pop)) {
    const parts = group.map(({ text }) => {
      const value = sentenceStart ? text[0].toUpperCase() + text.slice(1) : text;
      sentenceStart = /[.!?。！？]["']?$/.test(text);
      return pop ? text.toUpperCase() : value;
    });
    let split = -1;
    const length = parts.join(' ').length;
    if (length > style.width) {
      let distance = Infinity;
      for (let i = 1; i < parts.length; i++) {
        const diff = Math.abs(parts.slice(0, i).join(' ').length - length / 2);
        if (diff < distance) {
          split = i;
          distance = diff;
        }
      }
    }
    function add(start, end, active) {
      if (end > start) cues.push({ start, end, active, parts, split });
    }
    if (!pop) {
      add(group[0].start, group.at(-1).end, -1);
      continue;
    }
    group.forEach((word, i) => {
      const next = group[i + 1];
      add(word.start, Math.min(word.end, next?.start ?? Infinity), i);
      if (next && word.end < next.start) add(word.end, next.start, -1);
    });
  }
  return cues;
}
