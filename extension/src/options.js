// suenweb 3.1.0 设置页：连接 / 导入导出 / WebDAV 自动备份
(function () {
  const API = globalThis.SuenwebAPI;
  const EXT = API.EXT;
  const isFirefox = /firefox/i.test(navigator.userAgent || '');

  const el = {
    loginForm: document.getElementById('loginForm'),
    accountBox: document.getElementById('accountBox'),
    baseUrl: document.getElementById('baseUrl'),
    password: document.getElementById('password'),
    serverLine: document.getElementById('serverLine'),
    status: document.getElementById('status'),
    exportBtn: document.getElementById('export'),
    importPick: document.getElementById('importPick'),
    importFile: document.getElementById('importFile'),
    importPreview: document.getElementById('importPreview'),
    importCommit: document.getElementById('importCommit'),
    wdUrl: document.getElementById('wdUrl'),
    wdUser: document.getElementById('wdUser'),
    wdPass: document.getElementById('wdPass'),
    wdInterval: document.getElementById('wdInterval'),
    wdEnabled: document.getElementById('wdEnabled'),
    wdSave: document.getElementById('wdSave'),
    wdTest: document.getElementById('wdTest'),
    wdStatus: document.getElementById('wdStatus'),
  };

  let pendingImport = null;

  function setStatus(text, isError) {
    el.status.textContent = text || '';
    el.status.className = 'status' + (isError ? ' error' : '');
  }
  function setWdStatus(text, isError) {
    el.wdStatus.textContent = text || '';
    el.wdStatus.className = 'note' + (isError ? ' status error' : '');
  }

  async function refresh() {
    const cfg = await API.getConfig();
    const connected = Boolean(cfg.baseUrl && cfg.password);
    el.loginForm.hidden = connected;
    el.accountBox.hidden = !connected;
    if (connected) el.serverLine.textContent = cfg.baseUrl;
    else el.baseUrl.value = cfg.baseUrl || '';

    const wd = cfg.webdav || {};
    el.wdUrl.value = wd.url || '';
    el.wdUser.value = wd.username || '';
    el.wdPass.value = wd.password || '';
    el.wdInterval.value = wd.intervalHours || 12;
    el.wdEnabled.checked = Boolean(wd.enabled);
    if (wd.lastRunAt) {
      setWdStatus('上次备份：' + new Date(wd.lastRunAt).toLocaleString() + (wd.lastError ? '（失败：' + wd.lastError + '）' : '（成功）'), Boolean(wd.lastError));
    }
    return cfg;
  }

  // ---------- 连接 ----------
  async function doLogin() {
    const baseUrl = API.normalizeBaseUrl(el.baseUrl.value);
    const password = el.password.value;
    if (!baseUrl) return setStatus('地址不合法，应为 http://IP:端口', true);
    if (!password) return setStatus('密码不能为空', true);

    const btn = document.getElementById('login');
    btn.disabled = true;
    setStatus('登录中...');
    try {
      const perm = await ensureSitePermission(baseUrl);
      if (!perm.ok) return setStatus('需要授权 ' + perm.pattern + '（在弹窗里点「允许」）', true);
      const token = await API.login(baseUrl, password);
      await API.setConfig({ baseUrl, password, flameToken: token });
      el.password.value = '';
      await refresh();
      setStatus('已登录');
    } catch (error) {
      const info = API.describeError(error);
      setStatus(info.title + (info.detail ? '：' + info.detail : ''), true);
    } finally {
      btn.disabled = false;
    }
  }

  async function doTest() {
    const baseUrl = API.normalizeBaseUrl(el.baseUrl.value);
    if (!baseUrl) return setStatus('地址不合法，应为 http://IP:端口', true);
    const btn = document.getElementById('test');
    btn.disabled = true;
    setStatus('测试中...');
    try {
      const perm = await ensureSitePermission(baseUrl);
      if (!perm.ok) return setStatus('需要授权 ' + perm.pattern + '（在弹窗里点「允许」）', true);
      const config = await API.request(baseUrl, '/api/config');
      const [categories, bookmarks] = await Promise.all([
        API.request(baseUrl, '/api/categories'),
        API.request(baseUrl, '/api/bookmarks'),
      ]);
      setStatus('连通 · 标题「' + ((config && config.customTitle) || 'Flame') + '」 · ' +
        (categories || []).length + ' 个分类 / ' + (bookmarks || []).length + ' 条书签');
    } catch (error) {
      const info = API.describeError(error);
      setStatus('不通 · ' + info.title + (info.detail ? '：' + info.detail : ''), true);
    } finally {
      btn.disabled = false;
    }
  }

  async function doLogout() {
    await API.clearToken();
    await API.setConfig({ password: '' });
    await refresh();
    setStatus('已登出');
  }

  // ---------- 导出 ----------
  async function doExport() {
    const cfg = await API.getConfig();
    if (!cfg.baseUrl) return setStatus('先连接 Flame', true);
    el.exportBtn.disabled = true;
    setStatus('读取 Flame 数据...');
    try {
      const [categories, bookmarks] = await Promise.all([
        API.request(cfg.baseUrl, '/api/categories'),
        API.request(cfg.baseUrl, '/api/bookmarks'),
      ]);
      const total = (bookmarks || []).length;
      if (!total) return setStatus('Flame 里还没有书签', true);
      const html = API.buildNetscapeHtml(categories, bookmarks);
      const filename = 'suenweb-flame-' + API.timestampSuffix() + '.html';
      API.downloadText(filename, html, 'text/html;charset=utf-8');
      setStatus('已导出 ' + (categories || []).length + ' 个分类 / ' + total + ' 条书签 → ' + filename);
    } catch (error) {
      setStatus('导出失败 · ' + API.describeError(error).title, true);
    } finally {
      el.exportBtn.disabled = false;
    }
  }

  // ---------- 导入（含去重） ----------
  el.importPick.addEventListener('click', () => el.importFile.click());

  el.importFile.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const cfg = await API.getConfig();
    if (!cfg.baseUrl) return setStatus('先连接 Flame', true);

    try {
      const text = await file.text();
      const parsed = API.parseNetscapeHtml(text);
      if (!parsed.length) {
        el.importPreview.textContent = '这个文件里没有解析出书签';
        el.importCommit.hidden = true;
        return;
      }

      const existing = await API.request(cfg.baseUrl, '/api/bookmarks', { token: cfg.token });
      const seen = new Set((existing || []).map((b) => API.normalizeUrl(b.url)).filter(Boolean));
      const fresh = [];
      const categories = new Set();
      let skippedScheme = 0;
      let duplicated = 0;

      for (const item of parsed) {
        const normalized = API.normalizeUrl(item.url);
        if (!normalized) { skippedScheme++; continue; }
        if (seen.has(normalized)) { duplicated++; continue; }
        seen.add(normalized);
        const category = API.categoryOf(item.path);
        categories.add(category);
        fresh.push({ name: item.name, url: item.url, category });
      }

      pendingImport = fresh;
      el.importCommit.hidden = fresh.length === 0;
      el.importPreview.textContent =
        '文件内 ' + parsed.length + ' 条 → 待导入 ' + fresh.length + ' 条，' +
        '已存在跳过 ' + duplicated + ' 条' +
        (skippedScheme ? '，非网页链接跳过 ' + skippedScheme + ' 条' : '') +
        '，涉及 ' + categories.size + ' 个分类';
    } catch (error) {
      setStatus('读取文件失败 · ' + error.message, true);
    } finally {
      event.target.value = '';
    }
  });

  el.importCommit.addEventListener('click', async () => {
    if (!pendingImport || !pendingImport.length) return;
    const cfg = await API.getConfig();
    el.importCommit.disabled = true;
    setStatus('导入中，共 ' + pendingImport.length + ' 条...');
    try {
      const cats = await API.request(cfg.baseUrl, '/api/categories', { token: cfg.token });
      const idByName = new Map((cats || []).map((c) => [String(c.name).trim(), c.id]));
      for (const name of new Set(pendingImport.map((i) => i.category))) {
        if (!idByName.has(name)) {
          const created = await API.authed(cfg.baseUrl, cfg.password, '/api/categories', {
            method: 'POST', body: { name, isPinned: true },
          });
          idByName.set(name, created.id);
        }
      }
      let ok = 0;
      let failed = 0;
      for (const item of pendingImport) {
        try {
          await API.authed(cfg.baseUrl, cfg.password, '/api/bookmarks', {
            method: 'POST',
            body: { name: item.name, url: item.url, categoryId: idByName.get(item.category) },
          });
          ok++;
          if (ok % 20 === 0) setStatus('导入中 ' + ok + '/' + pendingImport.length + '...');
        } catch {
          failed++;
        }
      }
      setStatus('导入完成：新增 ' + ok + ' 条' + (failed ? '，失败 ' + failed + ' 条' : ''));
      pendingImport = null;
      el.importCommit.hidden = true;
      el.importPreview.textContent = '';
    } catch (error) {
      setStatus('导入失败 · ' + API.describeError(error).title, true);
    } finally {
      el.importCommit.disabled = false;
    }
  });

  /** 申请某个站点的权限，返回 { ok, pattern }；失败时把要授权的 pattern 带出来 */
  async function ensureSitePermission(url) {
    const pattern = API.permissionPattern(url);
    try {
      if (await API.hasHostPermission(url)) return { ok: true, pattern };
      let granted = false;
      try {
        granted = await API.ensureHostPermission(url);
      } catch (error) {
        console.warn('[suenweb] 权限申请异常', error);
      }
      if (!granted) granted = await API.hasHostPermission(url);
      return { ok: Boolean(granted), pattern };
    } catch (error) {
      return { ok: false, pattern };
    }
  }

  // ---------- WebDAV ----------
  function readWebdav() {
    return {
      url: String(el.wdUrl.value || '').trim(),
      username: el.wdUser.value || '',
      password: el.wdPass.value || '',
      intervalHours: Math.max(1, Number(el.wdInterval.value) || 12),
      enabled: el.wdEnabled.checked,
    };
  }

  el.wdSave.addEventListener('click', async () => {
    const wd = readWebdav();
    if (wd.enabled && !wd.url) return setWdStatus('启用前要填 WebDAV 地址', true);
    if (wd.url) {
      const perm = await ensureSitePermission(wd.url);
      if (!perm.ok) {
        return setWdStatus(
          '需要授权 ' + perm.pattern + '。点「保存备份设置」时应弹出授权框并点「允许」；' +
          '临时载入的扩展每次重新加载都会清空权限，需要再授权一次。',
          true
        );
      }
    }
    const cfg = await API.getConfig();
    await API.setConfig({ webdav: Object.assign({}, cfg.webdav, wd) });
    setWdStatus(wd.enabled ? '已保存，每 ' + wd.intervalHours + ' 小时自动备份一次' : '已保存（未启用自动备份）');
  });

  el.wdTest.addEventListener('click', async () => {
    const wd = readWebdav();
    if (!wd.url) return setWdStatus('先填 WebDAV 地址', true);
    const cfg = await API.getConfig();
    el.wdTest.disabled = true;
    setWdStatus('上传中...');
    try {
      const perm = await ensureSitePermission(wd.url);
      if (!perm.ok) {
        return setWdStatus('需要授权 ' + perm.pattern + '（在弹窗里点「允许」）', true);
      }
      const [categories, bookmarks] = await Promise.all([
        API.request(cfg.baseUrl, '/api/categories'),
        API.request(cfg.baseUrl, '/api/bookmarks'),
      ]);
      const html = API.buildNetscapeHtml(categories, bookmarks);
      const result = await API.webdavPut(wd, 'flame-backup.html', html);
      await API.setConfig({ webdav: Object.assign({}, cfg.webdav, wd, { lastRunAt: new Date().toISOString(), lastError: '' }) });
      setWdStatus('已上传 ' + (bookmarks || []).length + ' 条书签到 ' + result.path);
    } catch (error) {
      setWdStatus('上传失败 · ' + (error && error.message ? error.message : '未知错误'), true);
    } finally {
      el.wdTest.disabled = false;
    }
  });

  // ---------- 绑定 ----------
  document.getElementById('login').addEventListener('click', () => void doLogin());
  document.getElementById('test').addEventListener('click', () => void doTest());
  document.getElementById('logout').addEventListener('click', () => void doLogout());
  el.exportBtn.addEventListener('click', () => void doExport());
  el.password.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void doLogin(); } });

  void refresh().then(() => {
    setStatus('suenweb ' + EXT.runtime.getManifest().version + (isFirefox ? '（Firefox）' : '（Chromium）'));
  });
})();
