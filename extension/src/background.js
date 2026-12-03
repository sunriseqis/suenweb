// suenweb 3.1.0 后台：新标签页接管 + 定时 WebDAV 备份
// MV3 是经典 service worker，可用 importScripts 引入公共层；MV2 由 manifest 直接加载两份脚本。
if (typeof importScripts === 'function') {
  try { importScripts('/src/api.js'); } catch {}
}
const API = globalThis.SuenwebAPI;

const NEWTAB_PATTERNS = [
  'about:newtab', 'about:home',
  'chrome://newtab/', 'chrome://newtab', 'chrome://new-tab-page/',
  'edge://newtab/',
];
const REDIRECT_LOCK = new Set();
const LOCK_PREFIX = 'suenweb-lock-';
const BACKUP_ALARM = 'suenweb-backup';

// ---------- 新标签页 ----------
async function handleNewTab(tab) {
  try {
    const stored = await EXT_STORAGE({ baseUrl: '' });
    if (!stored.baseUrl) return;
    const url = String(tab.pendingUrl || tab.url || '').toLowerCase();
    if (!url || !NEWTAB_PATTERNS.some((p) => url.startsWith(p))) return;
    if (REDIRECT_LOCK.has(tab.id)) return;
    REDIRECT_LOCK.add(tab.id);
    await API.EXT.tabs.update(tab.id, { url: stored.baseUrl.replace(/\/+$/, '') + '/' });
    if (API.EXT.alarms) API.EXT.alarms.create(LOCK_PREFIX + tab.id, { when: Date.now() + 2000 });
  } catch {}
}

function EXT_STORAGE(defaults) {
  return new Promise((resolve) => API.EXT.storage.local.get(defaults, resolve));
}

if (API.EXT.tabs && API.EXT.tabs.onCreated) API.EXT.tabs.onCreated.addListener((tab) => void handleNewTab(tab));
if (API.EXT.tabs && API.EXT.tabs.onUpdated) {
  API.EXT.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === 'loading') {
      void handleNewTab({ ...tab, id: tabId, pendingUrl: changeInfo.url || (tab && tab.pendingUrl) });
    }
  });
}
if (API.EXT.alarms && API.EXT.alarms.onAlarm) {
  API.EXT.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name && alarm.name.startsWith(LOCK_PREFIX)) {
      REDIRECT_LOCK.delete(Number(alarm.name.slice(LOCK_PREFIX.length)));
    }
    if (alarm && alarm.name === BACKUP_ALARM) void runBackup();
  });
}

// ---------- 未配置时点击图标直接进设置页 ----------
async function syncPopup() {
  const action = API.EXT.action || API.EXT.browserAction;
  if (!action || !action.setPopup) return;
  try {
    const stored = await EXT_STORAGE({ baseUrl: '', password: '' });
    await action.setPopup({ popup: stored.baseUrl && stored.password ? 'src/popup.html' : '' });
  } catch {}
}

const actionApi = API.EXT.action || API.EXT.browserAction;
if (actionApi && actionApi.onClicked) {
  actionApi.onClicked.addListener(() => void API.EXT.runtime.openOptionsPage());
}

API.EXT.runtime.onInstalled.addListener(() => { void syncPopup(); void syncBackupAlarm(); });
if (API.EXT.runtime.onStartup) API.EXT.runtime.onStartup.addListener(() => { void syncPopup(); void syncBackupAlarm(); });
if (API.EXT.storage.onChanged) {
  API.EXT.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.baseUrl || changes.password) void syncPopup();
    if (changes.webdav || changes.baseUrl || changes.password) void syncBackupAlarm();
  });
}

// ---------- WebDAV 自动备份 ----------
async function syncBackupAlarm() {
  if (!API.EXT.alarms) return;
  const cfg = await API.getConfig();
  try { await API.EXT.alarms.clear(BACKUP_ALARM); } catch {}
  const wd = cfg.webdav || {};
  if (!wd.enabled || !wd.url || !cfg.baseUrl) return;
  const hours = Math.max(1, Number(wd.intervalHours) || 12);
  API.EXT.alarms.create(BACKUP_ALARM, { delayInMinutes: 1, periodInMinutes: hours * 60 });
}

async function runBackup() {
  const cfg = await API.getConfig();
  const wd = cfg.webdav || {};
  if (!cfg.baseUrl || !wd.url) return;
  try {
    let token = cfg.token;
    if (!token && cfg.password) {
      token = await API.login(cfg.baseUrl, cfg.password);
      await API.setConfig({ flameToken: token });
    }
    const [categories, bookmarks] = await Promise.all([
      API.request(cfg.baseUrl, '/api/categories', { token }),
      API.request(cfg.baseUrl, '/api/bookmarks', { token }),
    ]);
    const html = API.buildNetscapeHtml(categories, bookmarks);
    await API.webdavPut(wd, 'flame-backup.html', html);
    await API.setConfig({ webdav: Object.assign({}, wd, { lastRunAt: new Date().toISOString(), lastError: '' }) });
  } catch (error) {
    await API.setConfig({ webdav: Object.assign({}, wd, { lastRunAt: new Date().toISOString(), lastError: error.message }) });
  }
}

void syncPopup();
void syncBackupAlarm();
