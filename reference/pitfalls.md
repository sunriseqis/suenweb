# 已知坑

按踩到的频率排序。

## 1. 鉴权头不是标准的 `Authorization`

```bash
# 错，会 401，而且不报错原因
-H "Authorization: Bearer $T"
# 对
-H "Authorization-Flame: Bearer $T"
```

来源：`middleware/auth.js` 读的是 `req.header('Authorization-Flame')`。

## 2. 读接口不需要 token，写接口必须要

`GET /api/bookmarks`、`GET /api/categories` 只挂了 `auth` 中间件（解析 token 但不强制），所以**未登录也能读到全部数据**。
不要因为「能读到」就以为 token 生效了——写操作会 401。这也意味着：**Flame 一旦暴露到公网，等于你的收藏夹公开可读**，必须靠反向代理做认证。

## 3. 改密码后必须重启容器

密码来自环境变量 `PASSWORD`，`POST /api/auth` 里是 `process.env.PASSWORD == password` 直接比对字符串。
改 `.env` 不重建容器的话，内存里还是旧值。

## 4. JWT 密钥藏在 `data/.secret`

首次启动如果没有 `SECRET` 环境变量，会生成 32 字节随机串写进 `data/.secret`（`utils/init/initSecret.js`）。
后果：**换数据卷 / 删 `data/` → 所有已发出的 token 立刻失效**（数据不受影响，重新登录即可）。
想让它稳定，就显式给一个 `SECRET` 环境变量。

## 5. 没有去重，也没有 URL 归一化

同一 URL 反复收藏会产生多条记录；`https://a.com` 和 `https://a.com/` 在库里就是两条。
本仓库的导入脚本与扩展都做了归一化去重（协议小写、去默认端口、丢 hash、去 `utm_*`/`fbclid` 等跟踪参数、query 排序、去尾斜杠）。

## 6. 图标是文件名不是链接

数据库 `icon` 字段存 `data/uploads/` 下的**文件名**。
手工往库里塞一个 `https://.../favicon.ico` 不会显示，只会破图。
Chrome/Edge 导出的 `bookmarks.html` **不含图标**（只有 Firefox 带 `ICON="data:image/..."`），所以 Chrome 用户的图标只能后续在 UI 里补。

## 7. 分类平铺，嵌套必丢

没有 `parentId`。浏览器里 `工作/项目A/文档` 三层结构，到 Flame 只能是一个名字（默认 `工作 / 项目A / 文档`，或 `--leaf` 时只留 `文档`）。

## 8. 不存在的 id 不报 404

`GET /api/bookmarks/999` 返回 `{"success":true,"data":null}`。写代码时别指望用状态码判存在性。

## 9. 不要挂 `docker.sock`

挂上之后 Flame 能自动发现容器并加入导航页，但也等于把这个 Web 应用提到「可控制宿主机 Docker」的位置。
只在一次性的自动发现场景临时开，事后删掉挂载。

## 10. 5005 端口不要直接暴露公网

没有速率限制、没有账户体系、没有 2FA，只有一个共享密码；读接口还是公开的。
要么只在内网/Tailscale 里用，要么前面套一层带认证的反向代理。

## 11. 别把 WebDAV 备份写进浏览器扩展

浏览器不开就不备份——备份策略最怕依赖「当时开着浏览器」。
rclone + cron 在服务端做（见 `scripts/backup.md`），扩展只负责收藏。

## 12. 搜索模板是「前缀拼接」，不是占位符替换

自建引擎的 `template` 会直接拼在编码后的关键词前面：

```
template + encodeURIComponent("关键词")
```

所以 `https://example.com/search?q=` 是对的，`https://example.com/search?q=%s` 会变成 `...?q=%s关键词`。
（这点和很多导航站用的 `{1}` / `%s` 占位风格不同，容易照抄出错。）

## 13. 主题与自建引擎不在数据库里

`data/themes.json`、`data/customQueries.json`、`data/flame.css` 是独立文件，由 `utils/File.js` 直接读写。
只备份 `db.sqlite` 会丢主题、自建引擎和自定义样式——备份要拷整个 `data/`。

## 14. `/api/queries` 写接口的注释是错的

`controllers/queries/addQuery.js` 注释写 `@access Public`，但 `routes/queries.js` 上挂的是 `requireAuth`。
实测无 token 返回 401。别照注释写客户端。

## 15. 天气不刷新通常是反代没转发 WebSocket

Flame 用 WebSocket 推送天气（`Socket.js` / `Sockets.js`）。nginx 少了 `Upgrade` / `Connection` 两行头，
页面一切正常，只有天气定格——很容易被当成 bug 去查代码。

## 16. 容器没打 `flame.*` 标签就不会出现在 Apps 里

这是 Docker 自动发现最常见的「我明明开了却什么都没有」：
必须同时满足「有标签」「有 `flame.name`」「有 `flame.url`」「`flame.type` 以 `app` 开头」。
裸容器（一个标签都没有）会被直接过滤掉。

## 17. 自动发现只认运行中的容器

查询参数写死了 `status=running`，停止的容器根本不在结果里。
配合 `unpinStoppedApps=true` 的效果就是：容器一停，它的入口从首页消失。这是设计，不是 bug。

## 18. 自动发现按名字 upsert，改标签名会产生重复

同名 → 更新；不同名 → 新建。所以把 `flame.name` 从 `Jellyfin` 改成 `影音`，Apps 里会多一条，旧的要手工删。

## 19. Apps 与书签不能互换

内网服务当书签导进去，就永远没有容器状态；公网站点当天 App 加，则丢掉分类组织。
导入脚本的 `--apps` 就是按「内网 → Apps、公网 → 书签」拆的；默认行为是全当书签（最保守）。

## 20. 图标名写错不会报错，只会变成叉号

`icon` 不以 `.png/.jpg/.jpeg/.ico/.svg` 结尾就当 MDI 名处理，`MDIcons[name]` 查不到时静默回退 `mdiCancel`。
写 `mdiNas` 也是错的——`iconParser` 会拼成 `mdiMdiNas`。正确写法是纯短横线名：`nas`。

## 21. `icon` 里以图片后缀结尾会被当成文件路径

`star.png` 会被渲染成 `<img src="/uploads/star.png">`，文件不存在就破图；
`data:image/png;base64,...` 也不认，判定只看后缀。要图片就真的把文件放进 `data/uploads/`。

## 22. 改单个图标必须发全量字段

`PUT /api/bookmarks/:id` 只发 `{"icon":"star"}` 会返回 `Validation error`——
控制器里 `categoryId: parseInt(req.body.categoryId)` 在缺字段时得到 NaN，Sequelize 校验直接拒。
要带上 `name`、`url`、`categoryId` 三个必填字段一起发。

## 23. 扩展改不了主页，这是浏览器限制

主页地址只能是扩展清单里的**编译期常量**（Firefox 有 `chrome_settings_overrides.homepage`，Chromium 对这类覆盖收得更紧），
而 Flame 的地址是用户运行时填的。所以别指望「一键设为主页」能真的写进浏览器设置——
只能做成「复制地址 + 给出设置页路径」，或走「自定义新标签页扩展」那条路。

## 24. Flame 没有导出，备份不等于导出

`data/` 备份是给 Flame 自己还原用的（db.sqlite + 主题 + 图标），浏览器**不能**直接导入。
要给浏览器吃的，必须是 Netscape HTML——本仓库扩展的设置页里有「导出收藏夹」。

## 25. 扩展的站点权限用「安装时静态授予」，别用按需申请

按需申请（`optional_host_permissions` + `permissions.request`）看起来更干净，实际有两个坑：

1. **Firefox 的临时载入扩展每次重新载入都会清空运行期授予的权限**，换一次包就要重新授权一次；
2. 未授予时 `fetch` 直接抛 `NetworkError`，表现成"连不上服务器"，服务端日志里什么都没有。

所以本仓库的扩展把 `http://*/*`、`https://*/*` 写进 `host_permissions`（MV3）/ `permissions`（MV2），
安装时要求一次全站访问，之后不再弹窗、重载也不丢。

## 26. 新标签页不要用 chrome_url_overrides

`chrome_url_overrides.newtab` 一旦被用户在浏览器里"恢复默认"，扩展再也没法拿回来，等于永久失效。
用 `tabs.onCreated + tabs.onUpdated` 双监听（后者补新窗口首标签漏 `pendingUrl` 的情况）跳转，
配一个开关，用户随时能关、也随时能恢复。跳转锁用 `alarms` 清理，避免跨 service worker 生命周期丢失。

## 27. 未配置时不要弹空窗

点图标却没配置，弹一个"去设置"的空窗体验很差。正确做法是后台监听存储变化，
未配置时 `action.setPopup({popup: ''})`，点击直接进设置页；配置好后自动换回 popup。

## 28. 自定义 CSS 的选择器很容易误伤

`a[href="/settings"]::after { content: "主题" }` 这种写法会命中**页面上任何**指向 `/settings` 的链接，
包括右下角那个齿轮按钮——中文被追加到图标旁边，图标被挤歪。

规则：**改文字必须限定容器**：

```css
[class*="SettingsNav__"] a[href="/settings"]::after { content: "主题"; }
[class*="SettingsButton__"]::after { content: none !important; }
```

同类事故还有 `[class*="AppCard_AppCard"]` 同时命中 `AppCard_AppCardIcon` 与 `AppCard_AppCardDetails`，
把 24px 的图标压成 6px 方块。加 `__` 边界（`[class*="AppCard_AppCard__"]`）即可。

## 29. 分类的 isPinned 是「是否显示在首页」，不是排序

Flame 首页只渲染 `isPinned = true` 的分类。全部设为 false 时书签区**整个消失**（不是排序变化）。
设置页里分类的"默认置顶"来自 `pinCategoriesByDefault = true`，所以新建分类默认都可见。

想让某个分类排第一，没有"置顶排序"这种能力，只能把 `useOrdering` 切到 `orderId` 再重排——但那会
连带影响书签顺序（现有书签 `orderId` 为 null 时会乱），切之前要先回填。

## 30. WebDAV 上传要先建目录

多数 WebDAV 服务器不支持 PUT 自动建父目录，目录不存在时返回 `409 Conflict`（少数返回 404）。
正确顺序：PUT → 409/404 → 逐级 `MKCOL` → 再 PUT 一次。

另外：WebDAV 地址要填**目录**（例如 `https://dav.example.com/dav/我的目录`），文件名由客户端拼。

## 31. 往 Flame 页面注入脚本的可行性（仅供将来参考）

社区做法是用 content script 把 DOM 改造成 tab / 置顶块 / 右键菜单。实测能做，但代价明确：

- 只能靠扩展注入，Flame 的自定义 CSS 只有 CSS，做不了交互
- content script 里的**相对路径按扩展 origin 解析**，`fetch('/api/x')` 会变成 `moz-extension://…`，必须 `location.origin + path`
- React 重渲染会把搬走的节点还原，需要 `MutationObserver` + 防抖重建
- 一旦 Flame 改版换了 CSS Modules 名，全部失效

本仓库最终没有采用这条路（维护成本 > 收益），验证过的实现细节保留在此备查。
