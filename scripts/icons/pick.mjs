// 根据收藏夹里的网址与标题挑一个 MDI 图标名。
//
// 规则（顺序即优先级）：
//   1. 手工覆盖表（--icon-overrides 或字典里的 domains）
//   2. 域名精确匹配 / 逐级去掉子域后匹配
//   3. 关键词子串匹配（域名 + 标题）
//   4. 通用池轮转：优先「全库用得最少」且「本分类还没用过」的图标
//
// 所有候选都会对 scripts/icons/mdi-names.txt 校验，写错的图标不会静默退化成 mdiCancel。

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

let cachedNames = null;

export function loadIconNames() {
  if (!cachedNames) {
    const raw = readFileSync(join(here, 'mdi-names.txt'), 'utf8');
    cachedNames = new Set(raw.split('\n').map((line) => line.trim()).filter(Boolean));
  }
  return cachedNames;
}

export function loadDictionary() {
  const dict = JSON.parse(readFileSync(join(here, 'dictionary.json'), 'utf8'));
  const names = loadIconNames();

  const invalid = [];
  for (const [domain, icon] of Object.entries(dict.domains)) {
    if (!names.has(icon)) invalid.push(`domains.${domain} -> ${icon}`);
  }
  for (const [keyword, icon] of dict.keywords) {
    if (!names.has(icon)) invalid.push(`keywords.${keyword} -> ${icon}`);
  }
  for (const icon of dict.fallback) {
    if (!names.has(icon)) invalid.push(`fallback -> ${icon}`);
  }
  if (invalid.length) {
    throw new Error('字典里有不存在的 MDI 图标名：\n  ' + invalid.join('\n  '));
  }

  // 长关键词优先，避免 "mail" 抢在 "gmail" 前面
  dict.keywords.sort((a, b) => b[0].length - a[0].length);

  return dict;
}

export function loadOverrides(path) {
  if (!path) return {};
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const map = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') continue;
    map[normalizeKey(key)] = value.trim();
  }
  return map;
}

export function normalizeKey(input) {
  const text = String(input).trim().toLowerCase();
  try {
    const u = new URL(text);
    return u.hostname.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname);
  } catch {
    return text.replace(/^www\./, '');
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function matchIcon(item, dict, overrides) {
  const names = loadIconNames();
  const host = hostOf(item.url);

  // 1. 手工覆盖：整条 URL 或纯域名
  if (overrides) {
    const byUrl = overrides[normalizeKey(item.url)];
    if (byUrl) return { icon: byUrl, source: 'override' };
    if (host && overrides[host]) return { icon: overrides[host], source: 'override' };
  }

  // 2. 域名匹配：mail.google.com -> mail.google.com -> google.com -> com
  const labels = host.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const candidate = labels.slice(i).join('.');
    const icon = dict.domains[candidate];
    if (icon) return { icon, source: 'domain' };
  }

  // 3. 关键词匹配
  const haystack = (host + ' ' + (item.name || '')).toLowerCase();
  for (const [keyword, icon] of dict.keywords) {
    if (haystack.includes(keyword)) return { icon, source: 'keyword' };
  }

  return { icon: null, source: 'fallback' };
}

// 同一个分类内撞图标时，按这张表换成语义相近但不同的图标。
// 目的：满足「同一分类里不出现两个相同图标」，又不至于把语义换丢。
const ALTERNATIVES = {
  'movie-open': ['movie-open-outline', 'television-classic', 'filmstrip', 'play-circle'],
  'video': ['movie-open', 'television-classic', 'play-circle'],
  'download': ['cloud-download', 'tray-arrow-down', 'magnet'],
  'magnet': ['download', 'cloud-download'],
  'forum': ['comment-text-multiple', 'account-group', 'chat'],
  'docker': ['server', 'package-variant'],
  'sync': ['swap-horizontal', 'refresh', 'cloud-sync'],
  'microsoft-windows': ['laptop', 'desktop-tower-monitor'],
  'palette': ['brush', 'format-paint'],
  'music': ['music-note', 'album', 'headphones'],
  'send': ['message-text', 'email-outline'],
  'server': ['server-network', 'harddisk'],
  'server-network': ['server', 'harddisk'],
  'api': ['webhook', 'code-braces'],
  'notebook-edit': ['notebook', 'note-text'],
  'nas': ['harddisk', 'server'],
  'cloud-outline': ['cloud', 'web'],
  'cloud-upload': ['cloud-download', 'cloud'],
};

export function assignIcons(items, options = {}) {
  const dict = options.dict || loadDictionary();
  const overrides = options.overrides || {};
  const names = loadIconNames();

  const globalUse = new Map();
  const categoryUse = new Map();
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  const pickFallback = (category) => {
    let best = null;
    let bestScore = Infinity;
    for (const icon of dict.fallback) {
      const inCategory = categoryUse.get(category + '|' + icon) || 0;
      const total = globalUse.get(icon) || 0;
      // 先保证同分类不重复，再在全局上摊平
      const score = inCategory * 1000 + total;
      if (score < bestScore) {
        bestScore = score;
        best = icon;
      }
    }
    return best || 'web';
  };

  const assignments = new Map();
  const needsReview = [];

  for (const item of items) {
    const match = matchIcon(item, dict, overrides);
    let icon = match.icon;
    let reason = null;

    if (icon && !names.has(icon)) {
      // 覆盖表里写了不存在的名字：记下原因，再回退
      reason = `图标名 "${icon}" 不存在于 MDI 6.4.95`;
      icon = null;
    }

    if (!icon) {
      icon = pickFallback(item.category || '未分类');
      reason = reason ? reason + '；已回退到通用图标' : '没有域名/关键词命中，用通用图标';
    }

    // 每条最多一条待确认记录，避免同一个 URL 出现两次
    if (reason) needsReview.push({ item, reason });

    assignments.set(item, icon);
    bump(globalUse, icon);
    bump(categoryUse, (item.category || '未分类') + '|' + icon);
  }

  // 第二遍：同分类内撞图标的，换成语义相近但未被占用的
  const byCategory = new Map();
  for (const [item, icon] of assignments) {
    const key = item.category || '未分类';
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key).push(item);
  }

  for (const [category, members] of byCategory) {
    const usedInCategory = new Set();
    for (const item of members) {
      const icon = assignments.get(item);
      if (!usedInCategory.has(icon)) {
        usedInCategory.add(icon);
        continue;
      }
      const candidates = ALTERNATIVES[icon] || [];
      const replacement =
        candidates.find((c) => names.has(c) && !usedInCategory.has(c)) ||
        dict.fallback.find((c) => !usedInCategory.has(c)) ||
        icon;
      assignments.set(item, replacement);
      usedInCategory.add(replacement);
      if (!needsReview.some((entry) => entry.item === item)) {
        needsReview.push({ item, reason: `与同分类其它条目图标重复，已换成近义图标 ${replacement}` });
      }
    }
  }

  const stats = {
    total: items.length,
    matched: items.length - needsReview.length,
    bySource: {},
    iconCounts: {},
    dist: {}
  };

  for (const [item, icon] of assignments) {
    const match = matchIcon(item, dict, overrides);
    const source = match.icon === icon ? match.source : 'fallback';
    stats.bySource[source] = (stats.bySource[source] || 0) + 1;
    stats.iconCounts[icon] = (stats.iconCounts[icon] || 0) + 1;
  }

  const duplicated = Object.entries(stats.iconCounts)
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1]);

  stats.dist = Object.fromEntries(duplicated);
  stats.duplicateIcons = duplicated.length;
  stats.distinctIcons = Object.keys(stats.iconCounts).length;

  return { assignments, needsReview, stats };
}
