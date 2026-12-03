#!/usr/bin/env node
// 把浏览器导出的 bookmarks.html 批量导入 Flame。
// 零依赖，需要 Node >= 18（用全局 fetch）。
//
// 用法：
//   node import-bookmarks.mjs --html bookmarks.html --base http://host:5005 --password xxx --dry-run
//   node import-bookmarks.mjs --html bookmarks.html --base http://host:5005 --password xxx
//
// 幂等：按归一化 URL 去重，重复执行不会产生重复书签。

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { assignIcons, loadDictionary, loadOverrides } from './icons/pick.mjs';

// ---------- 参数 ----------

function parseArgs(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const cur = args[i];
    if (!cur.startsWith('--')) {
      out._.push(cur);
      continue;
    }
    const raw = cur.slice(2);
    const isNeg = raw.startsWith('no-');
    const key = isNeg ? raw.slice(3) : raw;
    const next = args[i + 1];
    if (!isNeg && next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = !isNeg;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

if (!args.html) {
  console.error('缺少 --html <bookmarks.html>');
  process.exit(1);
}

const config = {
  html: String(args.html),
  base: String(args.base || process.env.FLAME_BASE || '').replace(/\/+$/, ''),
  password: String(args.password || process.env.FLAME_PASSWORD || ''),
  dryRun: Boolean(args['dry-run']),
  check: Boolean(args.check),
  json: Boolean(args.json),
  leaf: Boolean(args.leaf),
  depth: args.depth === undefined ? 0 : Number(args.depth),
  defaultCategory: String(args['default-category'] || '未分类'),
  keepRoots: Boolean(args['keep-roots']),
  dataDir: args['data-dir'] ? String(args['data-dir']) : null,
  limit: args.limit ? Number(args.limit) : 0,
  concurrency: args.concurrency ? Number(args.concurrency) : 4,
  // 内网/自建服务：--apps 建成 Flame 的 Apps（可联动 Docker 状态），--skip-internal 直接跳过
  asApps: Boolean(args.apps),
  skipInternal: Boolean(args['skip-internal']),
  // 图标：按域名/关键词挑 MDI 图标名；--icon-overrides 用手写表覆盖
  icons: Boolean(args.icons),
  iconOverrides: args['icon-overrides'] ? String(args['icon-overrides']) : '',
  preferUploadedIcons: Boolean(args['prefer-uploaded-icons']),
};

// 只读模式（--check / --dry-run / --json）不需要实例地址与密码：
// 用于「用户刚发来一份收藏夹，先核对结构再决定怎么导入」的场景。
const readOnly = config.check || config.dryRun || config.json;

if (!readOnly && (!config.base || !config.password)) {
  console.error('缺少 --base 或 --password（只读核对请用 --check / --dry-run / --json）');
  process.exit(1);
}

// ---------- HTML 解析（Netscape Bookmark 格式） ----------

const TOKEN = /<DT>\s*<H3([^>]*)>([\s\S]*?)<\/H3>|<DT>\s*<A\s([^>]*)>([\s\S]*?)<\/A>|<DL[^>]*>|<\/DL>/gi;

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => (ENTITIES[name.toLowerCase()] !== undefined ? ENTITIES[name.toLowerCase()] : m));
}

function stripTags(text) {
  return text.replace(/<[^>]*>/g, '');
}

function cleanText(raw) {
  return decodeEntities(stripTags(raw)).replace(/\s+/g, ' ').trim();
}

function readAttr(attrs, name) {
  if (!attrs) return null;
  const quoted = new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i').exec(attrs);
  if (quoted) return decodeEntities(quoted[1]);
  const single = new RegExp(name + "\\s*=\\s*'([^']*)'", 'i').exec(attrs);
  if (single) return decodeEntities(single[1]);
  const bare = new RegExp(name + '\\s*=\\s*([^\\s>]+)', 'i').exec(attrs);
  if (bare) return decodeEntities(bare[1]);
  return null;
}

function parseNetscape(html) {
  const items = [];
  const stack = [];
  let pending = undefined;

  TOKEN.lastIndex = 0;
  let m;
  while ((m = TOKEN.exec(html)) !== null) {
    const full = m[0];
    const h3text = m[2];
    const aattrs = m[3];
    const atext = m[4];

    if (h3text !== undefined) {
      // 上一个文件夹如果没有跟随 <DL>，说明是空文件夹，直接丢弃
      pending = cleanText(h3text);
      continue;
    }

    if (atext !== undefined) {
      pending = undefined;
      const href = readAttr(aattrs, 'HREF');
      if (href) {
        items.push({
          name: cleanText(atext) || href,
          url: href,
          icon: readAttr(aattrs, 'ICON'),
          path: stack.filter((p) => typeof p === 'string' && p.length > 0),
        });
      }
      continue;
    }

    if (/^<\/DL/i.test(full)) {
      stack.pop();
      continue;
    }

    // <DL>
    if (pending !== undefined) {
      stack.push(pending);
      pending = undefined;
    } else {
      stack.push(null);
    }
  }

  return items;
}

// ---------- URL 归一化 ----------

const TRACKING_RE = /^(utm_|fbclid$|gclid$|yclid$|msclkid$|spm$|scm$|from_source$)/i;

function normalizeUrl(input) {
  try {
    const u = new URL(input);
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
    return `${u.protocol}//${host}${port}${path}${qs}`;
  } catch {
    return null;
  }
}

// ---------- 分类命名 ----------

const ROOT_CONTAINERS = /^(书签栏|书签工具栏|书签菜单|其他书签|移动端书签|收藏夹栏|Bookmarks Bar|Bookmarks Toolbar|Bookmarks Menu|Other Bookmarks|Mobile Bookmarks|Favorites Bar|Favorites)$/i;

function categoryNameFor(path) {
  let segments = [...path];
  if (!config.keepRoots && segments.length > 0 && ROOT_CONTAINERS.test(segments[0])) {
    segments.shift();
  }
  if (config.leaf) {
    segments = segments.slice(-1);
  } else if (config.depth > 0) {
    segments = segments.slice(0, config.depth);
  }
  return segments.length > 0 ? segments.join(' / ') : config.defaultCategory;
}

// ---------- 自建服务识别 ----------
//
// 收藏夹里混着「公网站点」和「自己部署的服务」。后者更适合做成 Flame 的 Apps，
// 而不是普通书签——Apps 才能联动 Docker 显示容器运行状态。
// 这里只做启发式判断，最终由用户确认，不自动替他决定。

const PRIVATE_V4 = /^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|127\.\d+\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0)$/;
const LOCAL_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal', '.localdomain', '.home', '.intranet'];
const LOOPBACK = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', '::1', '[::1]']);

// NAS / 常见自建服务的默认端口，用来给用户提示（不作为判定依据）
const SERVICE_PORTS = new Set([
  3000, 32400, 5000, 5001, 5173, 5601, 6006, 6900, 7000, 7878, 8080, 8081, 8096, 8112, 8384, 8920, 8989,
  9000, 9090, 9091, 9443, 10000, 51413,
]);

function classifyService(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;

    let reason = null;
    if (LOOPBACK.has(host)) reason = 'localhost';
    else if (PRIVATE_V4.test(host)) reason = '内网 IP';
    else if (host.startsWith('[') || host.includes(':')) {
      const bare = host.replace(/^\[|\]$/g, '');
      if (bare === '::1') reason = 'localhost';
      else if (/^f[cd]/i.test(bare)) reason = 'IPv6 内网';
      else if (/^fe80/i.test(bare)) reason = 'IPv6 链路本地';
    } else if (LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) reason = '内网域名';
    else if (!host.includes('.')) reason = '无 TLD 主机名';

    const isInternal = reason !== null;
    return {
      kind: isInternal ? 'internal' : 'public',
      reason,
      host,
      port,
      knownServicePort: SERVICE_PORTS.has(port),
    };
  } catch {
    return { kind: 'public', reason: null, host: '', port: 0, knownServicePort: false };
  }
}


// ---------- API ----------

async function api(path, options = {}) {
  const { method = 'GET', token, body } = options;
  const res = await fetch(config.base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization-Flame': 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  if (!res.ok || !payload || payload.success !== true) {
    const message = payload && payload.error ? payload.error : `${res.status} ${text.slice(0, 120)}`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return payload.data;
}

async function login() {
  const data = await api('/api/auth', {
    method: 'POST',
    body: { password: config.password, duration: '1d' },
  });
  if (!data || !data.token) throw new Error('登录成功但没有拿到 token');
  return data.token;
}

// ---------- 图标落盘 ----------

function saveIcon(dataUri, name) {
  if (!config.dataDir || !dataUri) return null;
  const m = /^data:image\/([a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(dataUri.trim());
  if (!m) return null;
  const rawExt = m[1].toLowerCase();
  const ext = rawExt.includes('svg') ? 'svg' : rawExt === 'jpeg' ? 'jpg' : rawExt === 'x-icon' ? 'ico' : rawExt;
  if (!['png', 'jpg', 'gif', 'webp', 'svg', 'ico'].includes(ext)) return null;
  try {
    const dir = join(config.dataDir, 'uploads');
    mkdirSync(dir, { recursive: true });
    const slug = (name || 'icon').replace(/[^\w\u4e00-\u9fa5-]+/g, '').slice(0, 24) || 'icon';
    const filename = `${Date.now()}--${slug}.${ext}`;
    writeFileSync(join(dir, filename), Buffer.from(m[2], 'base64'));
    return filename;
  } catch {
    return null;
  }
}

// ---------- 并发池 ----------

async function runPool(items, worker, concurrency) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      try {
        results[index] = { ok: true, value: await worker(items[index], index) };
      } catch (error) {
        results[index] = { ok: false, error };
      }
    }
  });
  await Promise.all(runners);
  return results;
}

// ---------- 主流程 ----------

async function main() {
  const html = readFileSync(config.html, 'utf8');
  const raw = parseNetscape(html);

  let skippedScheme = 0;
  let skippedDuplicate = 0;
  const seen = new Set();
  const planned = [];

  for (const item of raw) {
    const normalized = normalizeUrl(item.url);
    if (!normalized) {
      skippedScheme++;
      continue;
    }
    if (seen.has(normalized)) {
      skippedDuplicate++;
      continue;
    }
    seen.add(normalized);
    planned.push({
      name: item.name,
      url: item.url,
      normalized,
      icon: item.icon,
      category: categoryNameFor(item.path),
      ...classifyService(item.url),
    });
    if (config.limit > 0 && planned.length >= config.limit) break;
  }

  const internalItems = planned.filter((item) => item.kind === 'internal');
  const publicItems = planned.filter((item) => item.kind === 'public');

  // 分类计划只统计「真正会变成书签」的那部分：
  // --apps 时内网服务转 Apps，--skip-internal 时整批跳过，两种都不占分类。
  const plannedBookmarks = config.asApps || config.skipInternal ? publicItems : planned;

  // 图标规划（可选）：MDI 图标名，不是文件名
  let iconPlan = null;
  if (config.icons) {
    const dict = loadDictionary();
    const overrides = loadOverrides(config.iconOverrides);
    iconPlan = assignIcons(planned, { dict, overrides });
  }

  const byCategory = new Map();
  for (const item of plannedBookmarks) {
    if (!byCategory.has(item.category)) byCategory.set(item.category, []);
    byCategory.get(item.category).push(item);
  }

  const maxFolderDepth = raw.reduce((max, item) => Math.max(max, item.path.length), 0);
  const withIcon = planned.filter((item) => item.icon).length;
  const topLevel = new Set(raw.map((item) => item.path[0]).filter(Boolean));

  const summary = {
    file: config.html,
    total: raw.length,
    usable: planned.length,
    skippedNonHttp: skippedScheme,
    skippedDuplicate,
    publicCount: publicItems.length,
    internalCount: internalItems.length,
    internal: internalItems.map((item) => ({
      name: item.name,
      url: item.url,
      reason: item.reason,
      host: item.host,
      port: item.port,
      knownServicePort: item.knownServicePort,
    })),
    categories: [...byCategory.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([name, list]) => ({ name, count: list.length })),
    maxFolderDepth,
    topLevelFolders: [...topLevel],
    withIcon,
    mode: {
      leaf: config.leaf,
      depth: config.depth,
      keepRoots: config.keepRoots,
      defaultCategory: config.defaultCategory,
      asApps: config.asApps,
      skipInternal: config.skipInternal,
      icons: config.icons,
    },
    icons: iconPlan
      ? {
          stats: iconPlan.stats,
          needsReview: iconPlan.needsReview.slice(0, 50).map((entry) => ({
            name: entry.item.name,
            url: entry.item.url,
            category: entry.item.category,
            reason: entry.reason,
          })),
        }
      : null,
    samples: planned.slice(0, 5).map((s) => ({ category: s.category, name: s.name, url: s.url })),
    // 全量清单：给「把整张表贴给用户确认」用，最多 2000 条
    items: planned.slice(0, 2000).map((item) => ({
      name: item.name,
      url: item.url,
      category: item.category,
      kind: item.kind,
      icon: iconPlan ? iconPlan.assignments.get(item) || null : null,
    })),
  };

  if (config.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log(`解析 ${raw.length} 条，可用 ${planned.length} 条，书签 ${plannedBookmarks.length} 条，${byCategory.size} 个分类`);
  if (skippedScheme) console.log(`  跳过非 http(s) 链接：${skippedScheme}`);
  if (skippedDuplicate) console.log(`  跳过文件内重复：${skippedDuplicate}`);
  console.log(`  文件夹最深 ${maxFolderDepth} 层，顶层文件夹：${[...topLevel].join('、') || '（无）'}`);
  console.log(`  带图标（Firefox 导出才有）：${withIcon} / ${planned.length}`);
  if (maxFolderDepth > 1) {
    console.log('  注意：Flame 分类不能嵌套，深层结构会被压成扁平名字。');
    console.log('        想只保留末级用 --leaf，想截断用 --depth N，想看原始全路径用 --keep-roots。');
  }

  if (internalItems.length > 0) {
    console.log(`\n其中 ${internalItems.length} 条看起来是你自己部署的服务（内网 IP / localhost / 内网域名）：`);
    for (const item of internalItems.slice(0, 15)) {
      const portNote = item.knownServicePort ? '  [常见服务端口]' : '';
      console.log(`  ${item.reason.padEnd(10)} ${item.url}  ${item.name}${portNote}`);
    }
    if (internalItems.length > 15) console.log(`  ... 另有 ${internalItems.length - 15} 条`);
    console.log('  这类更适合做成 Flame 的 Apps（能联动 Docker 显示容器运行状态）：');
    console.log('    --apps            内网服务 → Apps，公网站点 → 书签（推荐）');
    console.log('    --skip-internal   只导公网站点，内网服务全部跳过');
    console.log('    什么都不加        全部当书签导入（默认，最保守）');
  }

  if (iconPlan) {
    const s = iconPlan.stats;
    const sources = Object.entries(s.bySource)
      .map(([k, v]) => `${k} ${v}`)
      .join(' / ');
    console.log(`\n图标：${s.total} 条 → ${s.distinctIcons} 个不同 MDI 图标（${sources}）`);
    if (s.duplicateIcons > 0) {
      const top = Object.entries(s.dist)
        .slice(0, 5)
        .map(([icon, count]) => `${icon}×${count}`)
        .join('、');
      console.log(`  重复使用的图标 ${s.duplicateIcons} 个：${top}`);
    }
    if (iconPlan.needsReview.length > 0) {
      console.log(`  需要人工确认的 ${iconPlan.needsReview.length} 条：`);
      for (const entry of iconPlan.needsReview.slice(0, 12)) {
        console.log(`    ${entry.item.url}  ${entry.item.name}  — ${entry.reason}`);
      }
      if (iconPlan.needsReview.length > 12) {
        console.log(`    ... 另有 ${iconPlan.needsReview.length - 12} 条`);
      }
      console.log('  处理方式：问用户这是什么站，或抓一次页面标题/描述判断，');
      console.log('            结论写进 --icon-overrides 覆盖表，再重跑即生效。');
    }
  }

  console.log('\n分类计划：');
  for (const [name, list] of [...byCategory.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${String(list.length).padStart(5)}  ${name}`);
  }

  const samples = planned.slice(0, 3);
  if (samples.length) {
    console.log('\n样例：');
    for (const s of samples) console.log(`  [${s.category}] ${s.name} -> ${s.url}`);
  }

  if (readOnly) {
    console.log('\n只读模式结束，未连接实例、未写入任何数据');
    return;
  }

  console.log('\n登录 ...');
  const token = await login();

  // 内网/自建服务的去向：默认仍按书签导入（最保守），--apps 时改建成 Apps。
  const bookmarkItems = config.asApps || config.skipInternal ? publicItems : planned;
  const appItems = config.asApps ? internalItems : [];

  if (config.skipInternal && internalItems.length > 0) {
    console.log(`\n按 --skip-internal 跳过 ${internalItems.length} 条内网服务`);
  }
  if (appItems.length > 0) {
    console.log(`\n${appItems.length} 条内网服务将建成 Flame Apps（不建分类、不进书签）`);
  }

  console.log('读取现有分类与书签 ...');
  const [categories, bookmarks] = await Promise.all([
    api('/api/categories', { token }),
    api('/api/bookmarks', { token }),
  ]);

  const categoryIdByName = new Map();
  for (const c of categories || []) {
    const key = String(c.name).trim();
    if (!categoryIdByName.has(key)) categoryIdByName.set(key, c.id);
  }

  const existing = new Set();
  for (const b of bookmarks || []) {
    const n = normalizeUrl(b.url);
    if (n) existing.add(n);
  }
  console.log(`  已有 ${(bookmarks || []).length} 条书签 / ${(categories || []).length} 个分类`);

  // 补建分类（只为真正要进书签的那部分建）
  const needCategories = new Set(bookmarkItems.map((item) => item.category));
  const missing = [...needCategories].filter((name) => !categoryIdByName.has(name));
  if (missing.length) {
    console.log(`新建分类 ${missing.length} 个 ...`);
    for (const name of missing) {
      const created = await api('/api/categories', { method: 'POST', token, body: { name, isPinned: false } });
      categoryIdByName.set(name, created.id);
      process.stdout.write('.');
    }
    process.stdout.write('\n');
  }

  // 先把 Apps 处理掉（它有自己的去重集合）
  let appsCreated = 0;
  let appsFailed = 0;
  const failures = [];
  if (appItems.length > 0) {
    const existingApps = await api('/api/apps', { token });
    const appUrls = new Set();
    for (const a of existingApps || []) {
      const n = normalizeUrl(a.url);
      if (n) appUrls.add(n);
    }
    const pendingApps = appItems.filter((item) => !appUrls.has(item.normalized));
    console.log(`待写入 Apps ${pendingApps.length} 条（已存在跳过 ${appItems.length - pendingApps.length} 条）`);

    const appResults = await runPool(
      pendingApps,
      async (item) => {
        const body = { name: item.name, url: item.url, description: '', isPinned: true };
        if (iconPlan) body.icon = iconPlan.assignments.get(item);
        return api('/api/apps', { method: 'POST', token, body });
      },
      config.concurrency
    );

    appResults.forEach((r, i) => {
      if (r && r.ok) {
        appsCreated++;
      } else {
        appsFailed++;
        failures.push({ item: pendingApps[i], error: r && r.error ? r.error.message : 'unknown', target: 'app' });
      }
    });
    console.log(`Apps 新建 ${appsCreated} 条，失败 ${appsFailed} 条`);
  }

  const todo = bookmarkItems.filter((item) => !existing.has(item.normalized));
  const already = bookmarkItems.length - todo.length;
  console.log(`待写入书签 ${todo.length} 条（已存在跳过 ${already} 条）`);

  let created = 0;
  let failed = 0;

  const results = await runPool(
    todo,
    async (item) => {
      const body = {
        name: item.name,
        url: item.url,
        categoryId: categoryIdByName.get(item.category),
      };
      let iconValue = iconPlan ? iconPlan.assignments.get(item) : '';
      const iconFile = saveIcon(item.icon, item.name);
      // 默认 MDI 图标优先；加 --prefer-uploaded-icons 才让导出的真实 favicon 覆盖它
      if (iconFile && (!iconPlan || config.preferUploadedIcons)) iconValue = iconFile;
      if (iconValue) body.icon = iconValue;
      return api('/api/bookmarks', { method: 'POST', token, body });
    },
    config.concurrency
  );

  results.forEach((r, i) => {
    if (r && r.ok) {
      created++;
      if (created % 25 === 0) process.stdout.write(`\r写入 ${created}/${todo.length}   `);
    } else {
      failed++;
      failures.push({ item: todo[i], error: r && r.error ? r.error.message : 'unknown' });
    }
  });

  console.log(`\n完成：新建书签 ${created} 条，失败 ${failed} 条，跳过 ${already + skippedDuplicate} 条`);
  if (appItems.length > 0) {
    console.log(`      Apps 新建 ${appsCreated} 条，失败 ${appsFailed} 条`);
  }
  if (config.skipInternal && internalItems.length > 0) {
    console.log(`      内网服务按 --skip-internal 跳过 ${internalItems.length} 条`);
  }

  if (failures.length) {
    console.log('\n失败明细（前 10 条）：');
    for (const f of failures.slice(0, 10)) {
      console.log(`  [${f.target || 'bookmark'}] ${f.item.url}  <-  ${f.error}`);
    }
  }
}

main().catch((error) => {
  console.error('导入失败：' + error.message);
  process.exit(1);
});
