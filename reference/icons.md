# 图标：MDI 短横线名

## 一句话

`icon` 字段不以 `.png / .jpg / .jpeg / .ico / .svg` 结尾时，Flame 把它当成 **MDI 图标名**，交给 `iconParser` 转成 `mdiXxx` 去 `@mdi/js` 里查。
所以 `nas`、`github`、`chart-line` 这类短横线名就是唯一需要记住的格式。

## 三种形态与判定顺序

`client/src/components/Bookmarks/BookmarkCard/BookmarkCard.tsx` 与 `Apps/AppCard/AppCard.tsx` 用的是同一套逻辑：

| 判定 | 条件 | 渲染 |
|---|---|---|
| 图片 | `isImage(icon)`：以 `.jpeg/.jpg/.png/.ico` 结尾 | `<img src>`：`isUrl(icon)` 时直连，否则拼 `/uploads/<icon>` |
| SVG | `isSvg(icon)`：以 `.svg` 结尾 | 外部 SVG 加载器 |
| MDI | 其余全部 | `iconParser(icon)` → `MDIcons[...]` |

`iconParser` 的实现（`client/src/utility/iconParser.ts`）：

```
'nas'          -> 'mdiNas'
'chart-line'   -> 'mdiChartLine'
'ab-testing'   -> 'mdiAbTesting'
'mdiNas'       -> 'mdiMdiNas'   <- 不存在，静默退化成 mdiCancel
```

**最大的坑**：名字写错不会报错，只是悄悄变成 `mdiCancel`（一个叉号）。所以本仓库的字典会在加载时校验，写错直接抛错。

## 名字在哪来

`scripts/icons/mdi-names.txt`：6495 行，一行一个短横线名，从 `@mdi/js@6.4.95` 的 `mdi.d.ts` 反推（去掉 `mdi` 前缀 + 按大写切词 + 转小写）。
Flame 的 `client/package.json` 依赖就是 `@mdi/js ^6.4.95`，所以这份表与实例里能用的图标一致。

要查某个名字存不存在：

```bash
grep -x 'jellyfin' scripts/icons/mdi-names.txt
```

## 自动分配怎么做的

`scripts/icons/dictionary.json` + `scripts/icons/pick.mjs`，顺序是：

1. **覆盖表**（`--icon-overrides` 传入的 JSON）：整条 URL 或纯域名
2. **域名精确匹配**：逐级剥子域，`mail.google.com` → `mail.google.com` → `google.com`
3. **关键词子串匹配**：在「域名 + 标题」里找（长关键词优先，避免 `mail` 抢 `gmail`）
4. **通用池轮转**：选「本分类还没用过」且「全库用得最少」的图标

第 4 步就是「尽量不重复」的落地：三个都没命中的站点会拿到 `web`、`earth`、`compass`，而不是三个 `web`。

当前字典规模：97 个域名、91 个关键词、30 个通用兜底图标。

## 需要人工确认的那批

`--icons` 会输出：

```
图标：8 条 → 8 个不同 MDI 图标（domain 1 / fallback 2 / keyword 5）
  需要人工确认的 2 条（域名与关键词都没命中）：
    https://www.zhihu.com/  知乎
    https://flame.example.com/  反代后的 Flame
```

处理方式（二选一，或都做）：

- **问用户**：这是什么站、主要用来干什么
- **看一眼**：`web_fetch` 该 URL，从标题/描述判断性质

结论写进覆盖表：

```json
{
  "https://www.zhihu.com/": "chat-question",
  "flame.example.com": "fire",
  "http://192.168.1.10:8096": "filmstrip"
}
```

键可以是完整 URL 也可以只写域名；值必须是 `scripts/icons/mdi-names.txt` 里存在的名字。
再跑一次 `--check --icons --icon-overrides overrides.json` 复核，确认没有 needsReview 再真导入。

## 单个条目事后改图标

`PUT /api/bookmarks/:id` **必须带全量字段**，只发 `{"icon":"star"}` 会返回 `Validation error`（`categoryId` 被 `parseInt(undefined)` 变成 NaN）：

```bash
curl -s -X PUT <BaseURL>/api/bookmarks/<id> \
  -H 'Content-Type: application/json' \
  -H "Authorization-Flame: Bearer $T" \
  -d '{"name":"原名称","url":"原地址","categoryId":<原分类 id>,"icon":"star"}'
```

实测有效。Apps 同理走 `PUT /api/apps/:id`。

## 什么时候用真实 favicon

Firefox 导出会带 `ICON="data:image/..."`，Chrome/Edge 不带。

```bash
# 把 data URI 落成文件写进 uploads/，并让真实图标优先于 MDI
node scripts/import-bookmarks.mjs ... --data-dir <data 目录> --prefer-uploaded-icons
```

默认是 **MDI 优先**（你的取向）：MDI 是矢量、跟随主题色、永远不破图；真实 favicon 更像原站，但分辨率与配色不可控。

## 不做的事

- Flame 本身**不抓 favicon**，别指望它自动补图标
- 本仓库也不抓（除了读 HTML 里已有的 `ICON`）
- 不要往 `icon` 里塞 `data:image/...`，判定规则不认前缀，只会退化成 mdiCancel
