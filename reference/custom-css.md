# 自定义 CSS：把 Flame 改成你要的样子

Flame 唯一开放的定制口子就是 CSS。**交互做不了**（没有状态、不能插节点），
但布局、排版、配色、中文化全部可行——本文件是实做验证过的一套做法。

## 入口与存储

| 路径 | 说明 |
|---|---|
| 设置页 → CSS | 在线编辑，保存即写文件 |
| `PUT /api/config/0/css` | 请求体 `{ "styles": "…" }`（注意是 `/api/config/0/css`，不是 `/api/config/css`） |
| `data/flame.css` | 落盘位置，随 `data/` 一起备份 |
| `public/flame.css` | 服务端启动时从 `data/` 复制过去，页面用 `<link>` 引入 |

改完刷新页面即可，不用重启容器。

## 已验证能做的四类事

1. **布局**：书签从"每组一行一条"改成磁贴墙（本仓库实际在用）
2. **视觉**：背景渐变/图片、卡片圆角与描边、hover 提亮
3. **中文化**：把英文标题/标签换成中文（伪本地化，见下）
4. **隐藏**：藏掉不用的区块（搜索框、应用区等）

## 关键技巧

### 1. 用前缀匹配，不要写全类名

Flame 用 CSS Modules，编译后类名带哈希：`BookmarkCard_Bookmarks__alLCe`。
哈希随版本变，所以只匹配稳定前缀：

```css
[class*="BookmarkCard_Bookmarks__"] { … }
```

### 2. 必须 `!important`

模块样式在运行时注入，顺序在后。不加 `!important` 你的规则会被盖掉——症状是"改了没反应"。

### 3. 子串匹配会误伤，注意加 `__` 边界

```css
[class*="AppCard_AppCard"]     /* 会同时命中 AppCardIcon / AppCardDetails → 图标被压扁 */
[class*="AppCard_AppCard__"]   /* 只命中卡片本身 */
```

### 4. 改文字必须限定容器

```css
/* 错：命中页面上所有指向 /settings 的链接，包括右下角齿轮 */
a[href="/settings"]::after { content: "主题"; }

/* 对：只命中设置页左侧导航 */
[class*="SettingsNav__"] a[href="/settings"]::after { content: "主题"; }
```

### 5. 两个同名标题用 `:has()` 区分

首页的「Applications」和「Bookmarks」标题类名完全一样，都包在 `<a>` 里，
只能靠它后面的兄弟节点判断：

```css
a:has(> h2[class*="SectionHeadline__"]):has(+ [class*="AppGrid_AppGrid__"]) h2::after { content: "常用"; }
a:has(> h2[class*="SectionHeadline__"]):has(+ [class*="BookmarkGrid_BookmarkGrid__"]) h2::after { content: "书签"; }
```

## 中文化的做法与硬边界

做法是**伪中文化**：把原文字 `font-size: 0` 压掉，再用 `::after` 写中文。

```css
h2[class*="SettingsHeadline__"] { font-size: 0 !important; }
h2[class*="SettingsHeadline__"]::after { font-size: 15px; }
```

**做不了的两件事**：

1. `<option>` 里的文本——`True/False`、排序方式、主题名、搜索引擎名，这些是浏览器原生下拉控件渲染的，
   CSS 的 `content` 碰不到。要改只能改前端源码。
2. 带链接的句子（如「Flame version 2.4.0」「See changelog here」）——用伪元素替换会把链接一起吞掉。

## 布局配方（本仓库在用的版本）

```css
/* 分类整行铺开，不再切成 4 列 */
[class*="BookmarkGrid_BookmarkGrid__"] {
  display: grid !important;
  grid-template-columns: 1fr !important;
  gap: 0 !important;
}

/* 组内自适应磁贴 */
[class*="BookmarkCard_Bookmarks__"] {
  display: grid !important;
  grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)) !important;
  gap: 4px !important;
}

/* 应用区同样自适应 */
[class*="AppGrid_AppGrid__"] {
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)) !important;
  gap: 10px !important;
}
```

磁贴样式建议沿用 Flame 的令牌（`var(--color-accent)`、`var(--color-primary)`、4px 圆角），
这样换主题时不会打架。

## 回滚

设置页 CSS 页清空保存即可，页面立刻回到 Flame 原生样式，数据不受影响。

## 社区参考

- [Flame 官方 Custom CSS wiki](https://github.com/pawelmalak/flame/wiki/Custom-CSS)
- [Hecbert/flame-css](https://github.com/Hecbert/flame-css)：背景图 + 圆角卡片 + hover 模糊
- [ThisisErm/Flame-dashboard-css](https://github.com/ThisisErm/Flame-dashboard-css)
- [asophila/flame-custom-css-collection](https://github.com/asophila/flame-custom-css-collection)：Lumon 终端主题
