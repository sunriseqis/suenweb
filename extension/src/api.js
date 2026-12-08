// suenweb 3.1.0 —— Flame 通信、HTML 导入导出、WebDAV 备份的公共层
(function () {
  const EXT = globalThis.browser ?? globalThis.chrome;
  const TIMEOUT_MS = 15000;
  const KEYS = {
    base: 'baseUrl',
    password: 'password',
    token: 'flameToken',
    lastCategory: 'lastCategoryId',
    webdav: 'webdav',
  };

  // ---------- 存储（Promise / 回调双兼容） ----------
  function callApi(fn, arg) {
    return new Promise((resolve, reject) => {
      try {
        const maybe = fn(arg, (value) => resolve(value));
        if (maybe && typeof maybe.then === 'function') maybe.then(resolve, reject);
        else if (maybe !== undefined && fn.length < 2) resolve(maybe);
      } catch (error) {
        reject(error);
      }
    });
  }

  const storageGet = (d) => callApi((a, cb) => EXT.storage.local.get(a, cb), d);
  const storageSet = (o) => callApi((a, cb) => EXT.storage.local.set(a, cb), o);
  const storageRemove = (k) => callApi((a, cb) => EXT.storage.local.remove(a, cb), k);

  async function getConfig() {
    const v = await storageGet({
      [KEYS.base]: '',
      [KEYS.password]: '',
      [KEYS.token]: '',
      [KEYS.lastCategory]: null,
      [KEYS.webdav]: { url: '', username: '', password: '', enabled: false, intervalHours: 12 },
    });
    return {
      baseUrl: normalizeBaseUrl(v[KEYS.base]),
      password: v[KEYS.password] || '',
      token: v[KEYS.token] || '',
      lastCategoryId: v[KEYS.lastCategory] ?? null,
      webdav: Object.assign({ url: '', username: '', password: '', enabled: false, intervalHours: 12 }, v[KEYS.webdav] || {}),
    };
  }

  const setConfig = (patch) => storageSet(patch);
  const clearToken = () => storageRemove([KEYS.token]);

  // ---------- 地址与权限 ----------
  function normalizeBaseUrl(raw) {
    let url = String(raw || '').trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
    try {
      const parsed = new URL(url);
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    } catch {
      return '';
    }
  }

  /** Firefox 的 match pattern 不允许带端口，统一剥掉；不带端口即匹配任意端口 */
  function permissionPattern(rawUrl) {
    const url = normalizeBaseUrl(rawUrl) || String(rawUrl || '').trim();
    if (!url) return '';
    try {
      const u = new URL(url);
      return u.protocol + '//' + u.hostname + '/*';
    } catch {
      return '';
    }
  }

  async function hasHostPermission(url) {
    const pattern = permissionPattern(url);
    if (!pattern) return false;
    if (!EXT.permissions || !EXT.permissions.contains) return true;
    try {
      return await EXT.permissions.contains({ origins: [pattern] });
    } catch {
      return true;
    }
  }

  async function ensureHostPermission(url) {
    const pattern = permissionPattern(url);
    if (!pattern) throw makeError('BAD_URL', '地址不合法');
    // 安装时已静态授予 http/https 全站权限，正常情况这里直接通过
    if (await hasHostPermission(url)) return true;
    if (!EXT.permissions || !EXT.permissions.request) return true;
    try {
      return await EXT.permissions.request({ origins: [pattern] });
    } catch (error) {
      // 静态权限下 request 会抛错（不在 optional 清单里），视为已授权
      console.warn('[suenweb] permissions.request 不可用，按静态权限处理:', error && error.message);
      return true;
    }
  }

  // ---------- 错误 ----------
  function makeError(code, message, extra) {
    const error = new Error(message);
    error.code = code;
    if (extra) Object.assign(error, extra);
    return error;
  }

  function describeError(error) {
    switch (error && error.code) {
      case 'NETWORK': return { title: '连不上 Flame', detail: '检查地址与端口、容器是否在跑、这台机器能否访问，以及是否已授予站点权限。' };
      case 'PERMISSION': return { title: '没有站点访问权限', detail: '去设置页点一次「登录」或「测试」，浏览器会弹出授权。' };
      case 'TIMEOUT': return { title: '请求超时', detail: '先在浏览器里打开 Flame 地址看看能不能进。' };
      case 'AUTH': return { title: '密码不对', detail: 'PASSWORD 是容器环境变量，改过必须重建容器才生效。' };
      case 'NOT_FOUND': return { title: '地址不对', detail: '这个地址上没有 Flame 接口。' };
      case 'NOT_FLAME': return { title: '返回的不是 Flame 的数据', detail: '可能被登录页或反代错误页拦了。' };
      case 'SERVER': return { title: 'Flame 内部错误', detail: '看容器日志。' };
      case 'WEBDAV': return { title: 'WebDAV 不通', detail: '检查地址、账号密码，以及是否已授予该站点权限。' };
      default: return { title: (error && error.message) || '操作失败', detail: '' };
    }
  }

  // ---------- Flame 请求 ----------
  async function request(baseUrl, path, options) {
    const opts = options || {};
    const headers = { 'Content-Type': 'application/json' };
    if (opts.token) headers['Authorization-Flame'] = 'Bearer ' + opts.token;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(normalizeBaseUrl(baseUrl) + path, {
        method: opts.method || 'GET',
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch (error) {
      if (error && error.name === 'AbortError') throw makeError('TIMEOUT', '请求超时');
      throw makeError('NETWORK', '网络请求失败');
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    let payload = null;
    try { payload = JSON.parse(text); } catch { payload = null; }

    if (res.status === 401) throw makeError('AUTH', (payload && payload.error) || 'Unauthorized', { status: 401 });
    if (res.status === 404) throw makeError('NOT_FOUND', '接口不存在', { status: 404 });
    if (res.status >= 500) throw makeError('SERVER', (payload && payload.error) || '服务端错误', { status: res.status });
    if (!res.ok) throw makeError('HTTP', (payload && payload.error) || res.status + ' ' + text.slice(0, 120), { status: res.status });
    if (!payload || payload.success !== true) throw makeError('NOT_FLAME', '响应格式不是 Flame 的');
    return payload.data;
  }

  async function login(baseUrl, password) {
    const data = await request(baseUrl, '/api/auth', {
      method: 'POST',
      body: { password: String(password || ''), duration: '3650d' },
    });
    if (!data || !data.token) throw makeError('NOT_FLAME', '登录成功但没有 token');
    return data.token;
  }

  async function authed(baseUrl, password, path, options) {
    const cfg = await getConfig();
    let token = cfg.token;
    if (!token) {
      token = await login(baseUrl, password);
      await setConfig({ [KEYS.token]: token });
    }
    try {
      return await request(baseUrl, path, Object.assign({}, options, { token }));
    } catch (error) {
      if (!error || error.code !== 'AUTH') throw error;
      token = await login(baseUrl, password);
      await setConfig({ [KEYS.token]: token });
      return await request(baseUrl, path, Object.assign({}, options, { token }));
    }
  }

  // ---------- URL 归一化（导入去重用） ----------
  const TRACKING_RE = /^(utm_|fbclid$|gclid$|yclid$|msclkid$|spm$|scm$|from_source$)/i;

  function normalizeUrl(input) {
    try {
      const u = new URL(String(input));
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      const host = u.hostname.toLowerCase();
      const defaultPort = (u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443');
      const port = u.port && !defaultPort ? ':' + u.port : '';
      let path = u.pathname;
      if (path === '/') path = '';
      else if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
      const params = [...u.searchParams.entries()]
        .filter(([k]) => !TRACKING_RE.test(k))
        .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
      const qs = params.length ? '?' + params.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&') : '';
      return u.protocol + '//' + host + port + path + qs;
    } catch {
      return null;
    }
  }

  function getActiveTab() {
    return new Promise((resolve) => EXT.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve((tabs && tabs[0]) || null)));
  }

  // ---------- HTML 导出 ----------
  function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toUnix(dateString) {
    const t = Date.parse(dateString);
    return Number.isFinite(t) ? String(Math.floor(t / 1000)) : '';
  }

  /** Apps 在导出产物里统一归到这个分组（Flame 的 Apps 是独立模型，不属于任何书签分类） */
  const APP_GROUP_NAME = '常用应用';

  function buildNetscapeHtml(categories, bookmarks, apps, appGroupName) {
    const byCategory = new Map();
    for (const c of categories || []) byCategory.set(c.id, []);
    const orphans = [];
    for (const b of bookmarks || []) {
      if (byCategory.has(b.categoryId)) byCategory.get(b.categoryId).push(b);
      else orphans.push(b);
    }
    const appItems = (apps || []).filter((a) => a && a.url);
    const lines = [
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
      '<!-- 由 suenweb 扩展从 Flame 导出 -->',
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      '<TITLE>Bookmarks</TITLE>',
      '<H1>Bookmarks</H1>',
      '<DL><p>',
    ];
    const emit = (name, items) => {
      lines.push(`    <DT><H3>${escapeHtml(name)}</H3>`);
      lines.push('    <DL><p>');
      for (const item of items) {
        const add = toUnix(item.createdAt);
        lines.push(`        <DT><A HREF="${escapeHtml(item.url)}"${add ? ` ADD_DATE="${add}"` : ''}>${escapeHtml(item.name)}</A>`);
      }
      lines.push('    </DL><p>');
    };
    for (const c of categories || []) emit(c.name, byCategory.get(c.id) || []);
    if (appItems.length) emit(appGroupName || APP_GROUP_NAME, appItems);
    if (orphans.length) emit('未分类', orphans);
    lines.push('</DL><p>');
    return lines.join('\n') + '\n';
  }

  // ---------- HTML 解析（导入） ----------
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const ROOT_FOLDERS = /^(书签栏|书签工具栏|书签菜单|其他书签|移动端书签|收藏夹栏|Bookmarks Bar|Bookmarks Toolbar|Bookmarks Menu|Other Bookmarks|Mobile Bookmarks|Favorites Bar|Favorites)$/i;

  function decodeEntities(text) {
    return text
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
      .replace(/&([a-z]+);/gi, (m, n) => (ENTITIES[n.toLowerCase()] !== undefined ? ENTITIES[n.toLowerCase()] : m));
  }

  const clean = (raw) => decodeEntities(String(raw).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

  function readAttr(attrs, name) {
    if (!attrs) return null;
    const q = new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i').exec(attrs);
    if (q) return decodeEntities(q[1]);
    const s = new RegExp(name + "\\s*=\\s*'([^']*)'", 'i').exec(attrs);
    if (s) return decodeEntities(s[1]);
    const b = new RegExp(name + '\\s*=\\s*([^\\s>]+)', 'i').exec(attrs);
    return b ? decodeEntities(b[1]) : null;
  }

  function parseNetscapeHtml(html) {
    const TOKEN = /<DT>\s*<H3([^>]*)>([\s\S]*?)<\/H3>|<DT>\s*<A\s([^>]*)>([\s\S]*?)<\/A>|<DL[^>]*>|<\/DL>/gi;
    const items = [];
    const stack = [];
    let pending;
    let m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(html)) !== null) {
      const full = m[0];
      const h3 = m[2];
      const aAttrs = m[3];
      const aText = m[4];
      if (h3 !== undefined) { pending = clean(h3); continue; }
      if (aText !== undefined) {
        pending = undefined;
        const href = readAttr(aAttrs, 'HREF');
        if (href) items.push({ name: clean(aText) || href, url: href, path: stack.filter(Boolean) });
        continue;
      }
      if (/^<\/DL/i.test(full)) { stack.pop(); continue; }
      if (pending !== undefined) { stack.push(pending); pending = undefined; }
      else stack.push(null);
    }
    return items;
  }

  /** 取最后一级文件夹作为分类名（剥掉浏览器顶层容器） */
  function categoryOf(path) {
    const segs = (path || []).filter(Boolean);
    if (segs.length && ROOT_FOLDERS.test(segs[0])) segs.shift();
    const leaf = segs.length ? segs[segs.length - 1] : '';
    return leaf || '未分类';
  }

  // ---------- 下载 ----------
  function timestampSuffix(date) {
    const d = date || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  function downloadText(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ---------- WebDAV ----------
  function joinUrl(base, name) {
    const b = String(base || '').trim().replace(/\/+$/, '');
    return b + '/' + String(name).replace(/^\/+/, '');
  }

  function basicAuth(username, password) {
    if (!username && !password) return null;
    return 'Basic ' + btoa(unescape(encodeURIComponent(username + ':' + (password || ''))));
  }

  async function davRequest(method, url, creds, body, contentType) {
    const headers = {};
    const auth = basicAuth(creds.username, creds.password);
    if (auth) headers.Authorization = auth;
    if (contentType) headers['Content-Type'] = contentType;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      return await fetch(url, { method, headers, body, signal: controller.signal });
    } catch (error) {
      if (error && error.name === 'AbortError') throw makeError('WEBDAV', '请求超时（30 秒）');
      throw makeError('WEBDAV', '连接失败：' + (error && error.message ? error.message : '网络错误'));
    } finally {
      clearTimeout(timer);
    }
  }

  /** 逐级创建目录：多数 WebDAV 不支持 PUT 自动建目录，会返回 409/404 */
  async function ensureCollections(baseUrl, creds) {
    const u = new URL(baseUrl);
    const segments = u.pathname.split('/').filter(Boolean);
    let path = '';
    for (const seg of segments) {
      path += '/' + seg;
      const target = u.origin + path + '/';
      const res = await davRequest('MKCOL', target, creds).catch(() => null);
      // 201 新建成功；405/301/403 表示已存在或无权限，继续尝试下一级
      void res;
    }
  }

  async function webdavPut(creds, filename, text) {
    if (!creds || !creds.url) throw makeError('WEBDAV', '没填 WebDAV 地址');
    const target = joinUrl(creds.url, filename);

    const attempt = async () => davRequest('PUT', target, creds, text, 'text/html;charset=utf-8');
    let res = await attempt();

    // 目录不存在：建目录后重试一次
    if (res.status === 404 || res.status === 409) {
      await ensureCollections(creds.url, creds);
      res = await attempt();
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const detail = body ? '：' + body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) : '';
      throw makeError('WEBDAV', 'PUT ' + target + ' 返回 HTTP ' + res.status + detail);
    }
    return { path: target, status: res.status };
  }

  /** 一次拉全备份所需的三类数据。apps 拉不到就整体失败，避免「静默少一组」的旧问题重演 */
  async function fetchSnapshot(baseUrl, token) {
    const [categories, bookmarks, apps] = await Promise.all([
      request(baseUrl, '/api/categories', { token }),
      request(baseUrl, '/api/bookmarks', { token }),
      request(baseUrl, '/api/apps', { token }),
    ]);
    return { categories: categories || [], bookmarks: bookmarks || [], apps: apps || [] };
  }

  /** 抓取全部数据并生成备份 HTML */
  async function buildBackup(baseUrl, password) {
    const cfg = await getConfig();
    const { categories, bookmarks, apps } = await fetchSnapshot(baseUrl, cfg.token || undefined);
    void password;
    return {
      html: buildNetscapeHtml(categories, bookmarks, apps),
      count: bookmarks.length,
      categories: categories.length,
      apps: apps.length,
    };
  }

  globalThis.SuenwebAPI = {
    EXT, KEYS, APP_GROUP_NAME,
    getConfig, setConfig, clearToken, storageGet, storageSet,
    normalizeBaseUrl, permissionPattern, hasHostPermission, ensureHostPermission,
    describeError, makeError,
    request, login, authed,
    normalizeUrl, getActiveTab,
    escapeHtml, buildNetscapeHtml, parseNetscapeHtml, categoryOf,
    timestampSuffix, downloadText,
    webdavPut, ensureCollections, fetchSnapshot, buildBackup, joinUrl,
  };
})();
