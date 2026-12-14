export const NAV_ITEMS = [
  ['Overview', 'dashboard', 'Dashboard', 'dashboard'],
  ['Management', 'accounts', 'Accounts', 'accounts'],
  ['Management', 'portfolios', 'Portfolios', 'folder'],
  ['Management', 'proxies', 'Proxies', 'proxies'],
  ['Management', 'warmer', 'Warmer', 'warmer'],
  ['Content studio', 'library', 'Source Library', 'download'],
  ['Content studio', 'clipper', 'AI Clipper', 'waveform'],
  ['Content studio', 'editor', 'Video Editor', 'edit'],
  ['Content studio', 'clips', 'Clips Queue', 'clips'],
  ['Publishing', 'calendar', 'Calendar', 'calendar'],
  ['Publishing', 'history', 'Post History', 'check'],
  ['Insights', 'analytics', 'Analytics', 'chart'],
  ['Insights', 'revenue', 'Revenue', 'revenue'],
  ['System', 'settings', 'Settings', 'settings'],
  ['System', 'logs', 'Activity Logs', 'logs'],
].map(([group, id, label, icon]) => ({ group, id, label, icon }));

export const DASHBOARD_METRICS = [
  ['Accounts', 'total', 'accounts', 'accounts'],
  ['Ready', 'ready', 'check', 'accounts', 'sage'],
  ['Warming', 'warming', 'warmer', 'warmer', 'ochre'],
  ['Needs CAPTCHA', 'captcha', 'alert', 'accounts', 'danger'],
  ['Queued clips', 'queued', 'clips', 'clips', 'accent'],
  ['Posted', 'posted', 'check', 'history', 'sage'],
  ['Sources', 'sources', 'folder', 'library'],
  ['Video storage', 'storage', 'download', 'library'],
];

export const KPI_DEFINITIONS = [
  { id: 'kpiTotal', label: 'Total', tone: 'neutral' },
  { id: 'kpiReady', label: 'Ready', tone: 'ready' },
  { id: 'kpiWarming', label: 'Warming', tone: 'warming' },
  { id: 'kpiCaptcha', label: 'CAPTCHA', tone: 'captcha' },
];

export const PLATFORMS = {
  tiktok: { label: 'TikTok' },
  instagram: { label: 'Instagram' },
};

export const ACCOUNT_STATUSES = {
  new: { label: 'New', tone: 'new' },
  warming: { label: 'Warming', tone: 'warming' },
  ready: { label: 'Ready', tone: 'ready' },
  captcha: { label: 'CAPTCHA', tone: 'captcha' },
  disabled: { label: 'Disabled', tone: 'disabled' },
};

export const ACCOUNT_TOOLBAR_ACTIONS = [
  { id: 'btnAddAccount', label: 'Add Account', variant: 'btn-primary', icon: 'plus' },
  { id: 'btnStartWarmerSelected', label: 'Start Warmer', variant: 'btn-accent', icon: 'play' },
  { id: 'btnStopWarmerSelected', label: 'Stop Warmer', variant: 'btn-secondary', icon: 'stop' },
  { id: 'btnLaunchSelected', label: 'Launch Browser', variant: 'btn-sage', icon: 'browser' },
  { id: 'btnCloseSelected', label: 'Close Browser', variant: 'btn-secondary', icon: 'close' },
  { id: 'btnExportJson', label: 'Export JSON', variant: 'btn-ghost', icon: 'download' },
  { id: 'btnExportCsv', label: 'Export CSV', variant: 'btn-ghost', icon: 'download' },
  { id: 'btnDeleteSelected', label: 'Delete Selected', variant: 'btn-danger', icon: 'trash' },
];

export const ACCOUNT_COLUMNS = [
  { key: 'check', label: '', isCheckboxAll: true, className: 'col-check' },
  { key: 'index', label: '#', className: 'col-num' },
  { key: 'username', label: 'Username' },
  { key: 'platform', label: 'Platform' },
  { key: 'password', label: 'Password' },
  { key: 'fullName', label: 'Full Name' },
  { key: 'email', label: 'Email' },
  { key: 'portfolio', label: 'Portfolio' },
  { key: 'proxy', label: 'Proxy' },
  { key: 'status', label: 'Status' },
  { key: 'warmTime', label: 'Warm Time' },
  { key: 'actions', label: 'Actions', className: 'col-actions' },
];

export const PROXY_COLUMNS = [
  { key: 'index', label: '#', className: 'col-num' },
  { key: 'proxy', label: 'Proxy' },
  { key: 'status', label: 'Status' },
  { key: 'latency', label: 'Latency' },
  { key: 'checked', label: 'Last Checked' },
  { key: 'actions', label: 'Actions', className: 'col-actions' },
];

export const WARMER_CONFIG_FIELDS = [
  { key: 'sessionMinutes', id: 'cfgSessionMinutes', label: 'Session Minutes (1-120)', type: 'number', min: 1, max: 120 },
  { key: 'maxConcurrent', id: 'cfgMaxConcurrent', label: 'Max Concurrent (1-5)', type: 'number', min: 1, max: 5 },
  { key: 'minWatchSec', id: 'cfgMinWatchSec', label: 'Min Watch Sec (3-120)', type: 'number', min: 3, max: 120 },
  { key: 'maxWatchSec', id: 'cfgMaxWatchSec', label: 'Max Watch Sec (3-180)', type: 'number', min: 3, max: 180 },
  { key: 'searchKeywordCount', id: 'cfgSearchKeywordCount', label: 'Search Keywords / Run (0-5)', type: 'number', min: 0, max: 5 },
  { key: 'readyThresholdMinutes', id: 'cfgReadyThresholdMinutes', label: 'Ready Threshold Min', type: 'number', min: 1, max: 600 },
  { key: 'likeChance', id: 'cfgLikeChance', label: 'Like Chance % (0-100)', type: 'number', min: 0, max: 100 },
  { key: 'maxLikesPerSession', id: 'cfgMaxLikesPerSession', label: 'Max Likes / Session', type: 'number', min: 0, max: 50 },
  { key: 'saveChance', id: 'cfgSaveChance', label: 'Save Chance % (0-100)', type: 'number', min: 0, max: 100 },
  { key: 'maxSavesPerSession', id: 'cfgMaxSavesPerSession', label: 'Max Saves / Session', type: 'number', min: 0, max: 30 },
  {
    key: 'closeBrowserOnFinish',
    id: 'cfgCloseBrowserOnFinish',
    label: 'Close browser automatically when session finishes (kept open on CAPTCHA)',
    type: 'checkbox',
    fullWidth: true,
  },
];

export const WARMER_PHASES = {
  launching: 'Launching',
  niche_search: 'Niche Search',
  fyp_loop: 'FYP Loop',
  finishing: 'Finishing',
};

export const CLIPS_PIPELINE_SPECS = [
  {
    index: '01',
    title: 'Transcript & Timestamps',
    description: 'Drop source footage into input/, generate timestamped Whisper transcripts, and select highlight ranges.',
    meta: 'SOURCE // input/ -> WHISPER',
  },
  {
    index: '02',
    title: '9:16 Vertical Framing',
    description: 'Cut selected segments via ffmpeg, reframe to 1080x1920, burn styled captions, and normalize audio.',
    meta: 'ENGINE // FFMPEG 1080x1920',
  },
  {
    index: '03',
    title: 'Account Queue Dispatch',
    description: 'Strip container metadata for unique hashes and track Queued -> Posted state per warmed account.',
    meta: 'OUTPUT // clips/ -> REGISTRY',
  },
];

export const SOURCE_QUALITIES = [1080, 720, 480, 360];

export const HIGHLIGHT_MODES = {
  manual: 'Manual',
  transcript: 'Transcript',
  audio_peaks: 'Audio peaks',
};

export const CAPTION_PRESETS = {
  none: 'None',
  streamer_pop: 'Streamer pop',
  editorial_clean: 'Editorial clean',
  minimal: 'Minimal',
};

export const CLIP_FRAMINGS = {
  blur: '9:16 Blur Fill (1080x1920)',
  crop: '9:16 Center Crop (1080x1920)',
  original: 'Keep Original Aspect',
};

export const CLIP_STATUSES = {
  queued: { label: 'Queued', tone: 'queued' },
  posted: { label: 'Posted', tone: 'ready' },
};

export const CLIP_COLUMNS = [
  { key: 'index', label: '#', className: 'col-num' },
  { key: 'file', label: 'Clip / Hash' },
  { key: 'source', label: 'Source / Duration' },
  { key: 'framing', label: 'Format' },
  { key: 'account', label: 'Assigned Account' },
  { key: 'status', label: 'Status' },
  { key: 'actions', label: 'Actions', className: 'col-actions' },
];
