function svg(paths) {
  return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${paths}</svg>`;
}

export const ICONS = {
  dashboard: svg('<path d="M2 2h5v5H2zM10 2h4v5h-4zM2 10h5v4H2zM10 10h4v4h-4z"/>'),
  folder: svg('<path d="M1 4h5l2 2h7v8H1z"/>'),
  calendar: svg('<path d="M2 4h12v10H2zM5 2v4m6-4v4M2 8h12"/>'),
  chart: svg('<path d="M2 2v12h12M5 11V8m4 3V4m4 7V6"/>'),
  revenue: svg('<path d="M12 4H6a2 2 0 0 0 0 4h4a2 2 0 0 1 0 4H4M8 2v12"/>'),
  settings: svg('<path d="M2 5h4m3 0h5M2 11h7m3 0h2M6 3h3v4H6zM9 9h3v4H9z"/>'),
  logs: svg('<path d="M2 3h12M2 8h12M2 13h8"/>'),
  sidebar: svg('<path d="M1 2h14v12H1zM6 2v12"/>'),
  search: svg('<circle cx="7" cy="7" r="5"/><path d="m11 11 4 4"/>'),
  waveform: svg('<path d="M2 7v2M5 4v8M8 2v12M11 5v6M14 7v2"/>'),
  route: svg('<path d="M2 8h4l3-4h5M6 8l3 4h5M12 2l2 2-2 2M12 10l2 2-2 2"/>'),
  accounts: svg('<rect x="2" y="2.5" width="7" height="7"/><path d="M5.5 13.5V9.5H13.5V13.5"/><path d="M10.5 2.5H13.5V6.5"/>'),
  proxies: svg('<rect x="2" y="2" width="12" height="12"/><path d="M2 8H14"/><path d="M8 2V14"/>'),
  warmer: svg('<path d="M8 2L13 8L8 14L3 8Z"/><path d="M8 5.5V10.5"/>'),
  clips: svg('<rect x="2" y="3" width="12" height="10"/><path d="M6.5 6L11 8L6.5 10Z"/>'),
  plus: svg('<path d="M8 3V13"/><path d="M3 8H13"/>'),
  play: svg('<path d="M5 3.5L12.5 8L5 12.5Z"/>'),
  stop: svg('<rect x="4" y="4" width="8" height="8"/>'),
  browser: svg('<rect x="2" y="3" width="12" height="10"/><path d="M2 6.5H14"/>'),
  edit: svg('<path d="M10.5 2.5L13.5 5.5L5.5 13.5H2.5V10.5Z"/>'),
  trash: svg('<path d="M3 4.5H13"/><path d="M6 2.5H10"/><path d="M4.5 4.5V13.5H11.5V4.5"/>'),
  download: svg('<path d="M8 2.5V10.5"/><path d="M4.5 7.5L8 11L11.5 7.5"/><path d="M3 13.5H13"/>'),
  eye: svg('<path d="M1.5 8C3.2 4.8 5.4 3.5 8 3.5C10.6 3.5 12.8 4.8 14.5 8C12.8 11.2 10.6 12.5 8 12.5C5.4 12.5 3.2 11.2 1.5 8Z"/><rect x="6.5" y="6.5" width="3" height="3"/>'),
  eyeOff: svg('<path d="M2 2L14 14"/><path d="M4 5.5C2.9 6.3 2.1 7.1 1.5 8C3.2 11.2 5.4 12.5 8 12.5C9.3 12.5 10.5 12.2 11.5 11.5"/><path d="M6.5 3.7C7 3.6 7.5 3.5 8 3.5C10.6 3.5 12.8 4.8 14.5 8C14 8.9 13.4 9.7 12.7 10.3"/>'),
  alert: svg('<path d="M8 2L14.5 13.5H1.5Z"/><path d="M8 6.5V9.5"/><path d="M8 11.5V12"/>'),
  close: svg('<path d="M3.5 3.5L12.5 12.5"/><path d="M12.5 3.5L3.5 12.5"/>'),
  check: svg('<path d="M3 8.5L6.5 12L13 4.5"/>'),
};

export function icon(name) {
  return ICONS[name] || '';
}
