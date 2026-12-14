import { captionCues, styles } from '../public/ui/cues.js';
export { sliceWords } from '../public/ui/cues.js';

function time(sec) {
  const cs = Math.round(sec * 100);
  const pad = n => String(n).padStart(2, '0');
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
}

function escapeAss(text) {
  return text.replace(/\\/g, '＼').replace(/{/g, '｛').replace(/}/g, '｝').replace(/\s+/g, ' ');
}

export function generateAss(transcript, startSec, endSec, preset, aspect = 1080 / 1920) {
  if (preset === 'none') return '';
  const style = styles[preset];
  if (!style) throw new Error('Unknown caption preset.');
  const events = [];
  function add(start, end, text) {
    if (end > start && time(start) !== time(end)) events.push(`Dialogue: 0,${time(start)},${time(end)},Default,,0,0,0,,${text}`);
  }

  for (const { start, end, active, parts, split } of captionCues(transcript, startSec, endSec, preset)) {
    const text = parts.map((raw, i) => {
      const part = escapeAss(raw);
      const prefix = i === split ? '\\N' : i ? ' ' : '';
      return prefix + (active === i ? `{\\1c&H003AC8FF&}${part}{\\r}` : part);
    }).join('');
    add(start, end, text);
  }
  if (!events.length) return '';
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${Math.round(1920 * aspect)}
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,${style.size},&H00FFFFFF,&H003AC8FF,&H00181A1B,&H80000000,${style.bold},0,0,0,100,100,0,0,1,${style.outline},0,2,80,80,240,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`;
}
