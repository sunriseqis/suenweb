// suenweb 3.0.0 弹窗：页面名 / 服务地址 / 分类网格（点即收藏）
// 交互沿用旧版：一屏一操作，点分类就完成收藏并关闭；失败时原地给出原因与重试。
(function () {
  const API = globalThis.SuenwebAPI;
  const EXT = API.EXT;

  const titleNode = document.getElementById('pageTitle');
  const serverLine = document.getElementById('serverLine');
  const groupsNode = document.getElementById('groups');
  const loginBox = document.getElementById('loginBox');
  const offlineBox = document.getElementById('offlineBox');
  const offlineTitle = document.getElementById('offlineTitle');
  const offlineDetail = document.getElementById('offlineDetail');
  const beatNode = document.getElementById('beat');

  let cfg = null;
  let tab = null;
  let existingByUrl = new Map();
  let countByCategory = new Map();
  let lastNameById = new Map();
  let lastGroupId = null;
  let busy = false;

  function setBeat(text, isError) {
    beatNode.textContent = text || '';
    beatNode.className = 'status' + (isError ? ' error' : '');
  }

  function showOnly(which) {
    loginBox.hidden = which !== 'login';
    offlineBox.hidden = which !== 'offline';
    groupsNode.hidden = which !== 'groups';
  }

  function openOptions() {
    EXT.runtime.openOptionsPage();
    window.close();
  }

  function showOffline(error) {
    const info = API.describeError(error);
    offlineTitle.textContent = info.title;
    offlineDetail.textContent = info.detail || '';
    setBeat('', false);
    showOnly('offline');
  }

  function renderGroups(categories) {
    groupsNode.textContent = '';
    const ordered = [...categories].sort((a, b) => {
      if (Boolean(b.isPinned) !== Boolean(a.isPinned)) return b.isPinned ? 1 : -1;
      return (a.orderId || 0) - (b.orderId || 0);
    });

    for (const category of ordered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'group-btn' + (category.id === lastGroupId ? ' last' : '');

      const name = document.createElement('span');
      name.className = 'g-name';
      name.textContent = category.name;

      const count = document.createElement('span');
      count.className = 'g-count';
      count.textContent = String(countByCategory.get(category.id) || 0);

      btn.append(name, count);
      btn.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        groupsNode.querySelectorAll('button').forEach((node) => (node.disabled = true));
        try {
          await capture(category.id, category.name);
        } catch (error) {
          const info = API.describeError(error);
          setBeat(info.title + (info.detail ? '：' + info.detail : ''), true);
        } finally {
          busy = false;
          groupsNode.querySelectorAll('button').forEach((node) => (node.disabled = false));
        }
      });
      groupsNode.appendChild(btn);
    }

    showOnly('groups');
  }

  async function capture(categoryId, categoryName) {
    const url = tab.url;
    const name = tab.title || url;
    const normalized = API.normalizeUrl(url);

    if (normalized && existingByUrl.has(normalized)) {
      const found = existingByUrl.get(normalized);
      const where = lastNameById.get(found.categoryId) || '其他分类';
      if (!window.confirm('该网址已存在于分类「' + where + '」。\n仍要再收藏一份到「' + categoryName + '」吗？')) {
        setBeat('已跳过');
        return;
      }
    }

    setBeat('收藏中...');
    await API.authed(cfg.baseUrl, cfg.password, '/api/bookmarks', {
      method: 'POST',
      body: { name, url, categoryId },
    });
    await API.setConfig({ lastCategoryId: categoryId });
    setBeat('已收藏到 ' + categoryName);
    setTimeout(() => window.close(), 500);
  }

  async function loadGroups() {
    setBeat('连接中...');

    const granted = await API.hasHostPermission(cfg.baseUrl);
    if (!granted) {
      showOffline({ code: 'PERMISSION' });
      return;
    }

    try {
      const [categories, bookmarks] = await Promise.all([
        API.request(cfg.baseUrl, '/api/categories'),
        API.request(cfg.baseUrl, '/api/bookmarks'),
      ]);

      if (!categories || categories.length === 0) {
        offlineTitle.textContent = 'Flame 里还没有分类';
        offlineDetail.textContent = '先去 Flame 建一个分类，再回来收藏。';
        setBeat('', false);
        showOnly('offline');
        return;
      }

      countByCategory = new Map();
      existingByUrl = new Map();
      lastNameById = new Map(categories.map((c) => [Number(c.id), c.name]));

      for (const bookmark of bookmarks || []) {
        countByCategory.set(bookmark.categoryId, (countByCategory.get(bookmark.categoryId) || 0) + 1);
        const normalized = API.normalizeUrl(bookmark.url);
        if (normalized && !existingByUrl.has(normalized)) existingByUrl.set(normalized, bookmark);
      }

      renderGroups(categories);
      setBeat('在线 · ' + categories.length + ' 个分类 · 点分类即收藏');
    } catch (error) {
      showOffline(error);
    }
  }

  async function init() {
    cfg = await API.getConfig();
    tab = await API.getActiveTab();

    if (tab) titleNode.textContent = tab.title || tab.url || '未命名页面';
    if (cfg.baseUrl) serverLine.textContent = cfg.baseUrl;

    if (!cfg.baseUrl || !cfg.password) {
      serverLine.textContent = cfg.baseUrl || '未连接';
      showOnly('login');
      setBeat(cfg.baseUrl ? '已填地址，还缺密码' : '还没配置 Flame 地址');
      return;
    }

    if (!tab || !API.normalizeUrl(tab.url)) {
      offlineTitle.textContent = '这个页面不能收藏';
      offlineDetail.textContent = '只支持 http / https 页面（浏览器内部页、扩展页、新标签页都不行）。';
      showOnly('offline');
      return;
    }

    lastGroupId = cfg.lastCategoryId;
    await loadGroups();
  }

  document.getElementById('openOptions').addEventListener('click', openOptions);
  document.getElementById('goLogin').addEventListener('click', openOptions);
  document.getElementById('settingsBtn').addEventListener('click', openOptions);
  document.getElementById('retryBtn').addEventListener('click', () => {
    setBeat('重试中...');
    void loadGroups();
  });

  void init();
})();
