---
name: flame-startpage
description: 引导用户从零搭好自建 Flame 导航页：先探测有没有现成实例，没有才按用户给的端口/持久化路径/密码帮其部署（Docker 或本地 Node 或反向代理），有就跳过安装；拿到用户的浏览器收藏夹 HTML 后先核对结构、让用户选分类策略再导入；随后配置 Flame 内置能力（搜索引擎/主题/天气/服务器应用入口）、安装一键收藏扩展、配好备份与新标签页。当用户提到 Flame、导航页、新标签页、收藏夹导入、或本仓库的收藏扩展时使用。
license: MIT
metadata:
  version: "2.0.0"
  author: suenweb
---

# Flame 导航页：引导式搭建

这是**操作流程**，不是文档汇编。按阶段推进，每个阶段有明确的判断点；判断点没拿到用户回答就停住，不要替用户选。
所有接口契约都对着真实实例验证过，细节见 `reference/`：`api.md`（接口）、`data-model.md`（数据与限制）、`capabilities.md`（内置能力与 Docker）、`deploy.md`（部署与反代）、`icons.md`（图标）、`custom-css.md`（自定义 CSS 与中文化）、`pitfalls.md`（坑）。

## 铁律

1. **一次只问一组问题**，问完等回答。不要一口气抛十个问题。
2. **端口、持久化路径、访问密码必须由用户给**，不许用默认值替他决定（可以给建议值并说明理由）。
3. **任何写操作前先给出结果预览**（导入用 `--check` / `--dry-run`，配置变更先说清会改什么）。
4. **对真实实例做批量写之前，先导出快照**：`GET /api/bookmarks|categories|apps` 存成 JSON 放到 `/tmp`，出问题能逐条回滚。清理测试数据时**只删自己新建的 id**，绝不清表。
5. 用户没说清楚的地方就问，不要用「先按我的理解做」推进。
6. 密码只在命令行参数或 `.env` 里出现，不要写进仓库文件、不要回显在总结里。

---

## 阶段 1 · 定分支（只问三个问题）

一次问完这三条，拿到回答再动：

1. 你现在有没有一个**能打开的** Flame 实例？有的话把地址发我（形如 `http://192.168.1.10:5005` 或 `https://flame.example.com`）。
2. 你自己那些服务（NAS、自建应用）**是跑在 Docker 里吗**？哪些是容器、哪些是本地进程、哪些挂在反代后面？
3. 你的浏览器**收藏夹导出文件**准备好了吗？（没有的话我给导出步骤）

第 2 问和第 2 阶段问的「怎么部署 Flame」是**两件不同的事**，别混：
- 第 2 问关心的是**你的服务**怎么跑 → 决定它们在 Flame 里能不能显示容器运行状态；
- 阶段 2 关心的是**Flame 本身**怎么部署 → 决定 Base URL 长什么样。

按回答走：

| 有实例 | 有 Docker | 走 |
|---|---|---|
| 有 | 无所谓 | 跳过阶段 2，直接 **阶段 3** |
| 没有 | 有 | **阶段 2A**（Docker 部署） |
| 没有 | 没有 | **阶段 2B**（本地 Node 部署，先看代价） |

---

## 阶段 2A · Docker 部署

### 2A.1 先确认三件事（问用户，给建议值）

| 项 | 建议 | 为什么要问 |
|---|---|---|
| 端口 | `5005` | 可能被占。先跑 `ss -lntp \| grep -w 5005` 或 `lsof -i :5005` 确认 |
| 持久化路径 | 数据盘上一个固定目录，如 `/app/flame` 或 `/volume1/docker/flame` | 数据库、图标、JWT 密钥全在里面，丢了等于实例重置 |
| 访问密码 | **让用户自己想一个**，并明确告知：不要用 `123456` 这类，改完必须重建容器才生效 | 这就是唯一的一道门 |

### 2A.2 生成 compose

用户实测可用的模板（来自他自己的实例）：

```yaml
services:
  flame:
    ports:
      - '5005:5005'
    volumes:
      - /app/flame:/app/data
    environment:
      - PASSWORD=123456
    image: pawelmalak/flame
```

把三个变量替换成用户给的值，并补上三项工程建议：

```yaml
services:
  flame:
    image: pawelmalak/flame
    container_name: flame
    ports:
      - '<端口>:5005'
    volumes:
      - <持久化路径>:/app/data
    environment:
      - PASSWORD=<用户给的密码>
      # 可选：固定 JWT 密钥，留空则首次启动自动生成到 data/.secret
      - SECRET=
      # 可选：容器时区（影响日志时间，不影响数据）
      - TZ=Asia/Shanghai
    restart: unless-stopped
```

不要加 `docker.sock` 挂载，除非用户明确要「自动发现容器」——那等于把宿主机 Docker 控制权交给这个 Web 应用。

### 2A.3 起容器并验证

```bash
docker compose up -d
sleep 5
docker compose logs --tail=20
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<端口>/
```

`200` 才算成功。然后让用户：浏览器打开地址 → 用密码登录 → **先建一个分类**（书签必须挂在分类下）。

### 2A.4 确认数据卷挂对了

```bash
docker inspect flame --format '{{json .Mounts}}'
ls <持久化路径>/          # 应能看到 db.sqlite
```

---

## 阶段 2B · 没有 Docker 的本地部署

先如实告知代价，再让用户决定：

- 需要 Node 20；装 `sqlite3` 原生模块要编译，Linux 上得先有 `python3`、`make`、`g++`
- 前端要先构建（`client` 目录 `npm install && npm run build`，产物挪到 `public/`）
- 没有自动重启、没有开机自启，升级要手动重来一遍

用户坚持的话按这个顺序：

```bash
git clone https://github.com/pawelmalak/flame && cd flame
npm install --production
cd client && npm install && npm run build && cd ..
mv client/build/* public/
PASSWORD='<密码>' node server.js      # 默认监听 5005
```

想长期跑就用 systemd 包一层，否则 SSH 一断就没了。

### 反向代理（可选，但推荐）

只要有域名或想上 HTTPS，就在前面加一层。**必须转发 WebSocket**（天气组件靠它推送，不转发只是天气不刷新，页面本身正常）。

nginx：

```nginx
location / {
    proxy_pass http://127.0.0.1:5005;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_read_timeout 3600s;
}
```

Caddy（WebSocket 自动处理）：

```
flame.example.com {
    reverse_proxy 127.0.0.1:5005
}
```

反代之后 **Base URL 变成 `https://flame.example.com`（没有端口）**，后面所有命令都用这个。

---

## 阶段 3 · 确认接入方式，定下 Base URL

四种形态，Base URL 不一样，弄错后续全 401 或连不上：

| 形态 | Base URL | 注意 |
|---|---|---|
| Docker 直连 | `http://<内网IP>:<端口>` | 最省事 |
| 本地 Node 直跑 | `http://127.0.0.1:5005` | 只能本机用 |
| 反代（http） | `http://<域名>` | 注意端口可能被外层改写 |
| 反代（https） | `https://<域名>` | 证书得有效，否则扩展请求会失败 |

验证一条命令即可：

```bash
curl -s -o /dev/null -w '%{http_code}\n' <BaseURL>/
curl -s <BaseURL>/api/config | head -c 120
```

第二条能返回 `{"success":true,...}` 就说明 API 通了。

---

## 阶段 4 · 收藏夹导入（全新环境的核心）

### 4.1 拿文件

让用户把导出的 `bookmarks.html` 放到工作区（或直接发给你）。没有文件时给导出路径：

- Chrome / Edge：`chrome://bookmarks` → 右上角三个点 → 导出书签
- Firefox：`Ctrl+Shift+O` → 导入和备份 → 导出书签为 HTML

### 4.2 **先核对，不导入**

```bash
node scripts/import-bookmarks.mjs --html <bookmarks.html> --check
```

这一步不连实例、不写任何数据。把报告里的内容讲给用户听：

- 总条数 / 可用条数 / 跳过了什么（非 http 链接、重复 URL）
- 文件夹最深层级、顶层文件夹名
- 是否带图标（**只有 Firefox 导出才带 `ICON`**，Chrome 导出一律没有）
- **哪些条目其实是你自己部署的服务**（见 4.3）
- 默认策略下的分类计划（前 10 个 + 各自条数）

需要机器可读的结果时加 `--json`。

### 4.3 把「自建服务」从收藏夹里挑出来（关键一步）

收藏夹里混着两类东西，**不能一视同仁**：

| 类型 | 例子 | 该进哪 |
|---|---|---|
| 公网站点 | github.com、zhihu.com | 书签（按分类） |
| 你自己部署的服务 | `http://192.168.1.10:8096`、`http://nas.local:5000`、`http://router/`、`http://localhost:3000` | **Flame 的 Apps**——只有 Apps 能联动 Docker 显示容器运行状态 |

脚本会自动识别后者（内网 IP、localhost、`.local/.lan/.home.arpa` 域名、无 TLD 主机名），并在报告里单独列出。看到这份清单后**逐条问用户**：

- 这个服务是 **Docker 容器**吗？（是 → 后面可以打 `flame.*` 标签，Flame 就能显示它跑没跑）
- 还是**本地进程**（systemd / 直接跑 / NAS 套件）？（是 → 只能是普通 App，没有状态）
- 还是**反代在后面**？（是 → App 里填反代后的 https 地址；如果上游是容器，标签仍然有效）

三种去向，让用户选：

```bash
# A. 内网服务进 Apps，公网站点进书签（推荐）
--apps

# B. 只导公网站点，内网服务全部跳过（先不管它们）
--skip-internal

# C. 什么都不加 —— 全部当书签导入（默认，最保守）
```

### 4.4 让用户选分类策略

Flame 的分类**不能嵌套**，所以多层文件夹必须压平。三个选项，讲清代价让用户选：

| 策略 | 命令 | 结果 | 适合 |
|---|---|---|---|
| 全路径 | 默认 | `书签栏 / 开发 / 前端` 这种名字，层级信息全保留，但分类名长 | 层级对你重要 |
| 只留末级 | `--leaf` | 都叫 `前端`，不同父目录的同名文件夹会合并 | 想要短名字 |
| 截断到 N 层 | `--depth 1` | 只按第一层分组 | 想分组少一点 |

再补一条：`--keep-roots` 会保留「书签栏 / 其他书签」这两个浏览器顶层容器，默认是剥掉的（否则每个分类都带前缀）。

### 4.5 图标：用 MDI，不抓 favicon

Flame 的 `icon` 字段不以 `.png/.jpg/.ico/.svg` 结尾时，会被当成 **MDI 短横线名**（`nas`、`github`、`chart-line`）。
名字不存在**不会报错**，只会静默变成 `mdiCancel`——所以必须对真实名字表校验。细节见 `reference/icons.md`。

先让脚本给一版自动分配：

```bash
node scripts/import-bookmarks.mjs --html <bookmarks.html> --check --icons --apps
```

报告会说明命中情况，并列出需要人工确认的条目，**每条后面带原因**（域名/关键词都没命中，或覆盖表里写了不存在的图标名）。对这批**逐条处理**：

1. 先问用户这是什么站、主要用途；
2. 或 `web_fetch` 看一眼标题/描述自己判断；
3. 结论写进覆盖表 `overrides.json`：

```json
{
  "https://www.zhihu.com/": "chat-question",
  "flame.example.com": "fire",
  "http://192.168.1.10:8096": "filmstrip"
}
```

查名字是否存在：

```bash
grep -x 'chat-question' scripts/icons/mdi-names.txt
```

带覆盖表复核，直到 needsReview 只剩确实无所谓的条目：

```bash
node scripts/import-bookmarks.mjs --html <bookmarks.html> --check --icons --apps --icon-overrides overrides.json
```

判断标准：**同一分类里不要出现两个相同图标**；跨分类重复可以接受，但优先让每条都有区分度。
脚本用「本分类未用过 + 全库用得最少」来摊平兜底图标，所以没命中的站点不会挤成同一个。

Firefox 导出的真实 favicon 默认被 MDI 覆盖；想让真实图标优先，加 `--prefer-uploaded-icons` 与 `--data-dir`。

### 4.6 用选定策略再预览一次

```bash
node scripts/import-bookmarks.mjs --html <bookmarks.html> --check --apps
```

注意报告开头的「书签 N 条 / M 个分类」已经按去向拆过：`--apps` 时内网服务不占分类。
把分类计划贴给用户确认：「将创建 M 个分类、N 条书签、K 个 Apps，确认吗？」

### 4.7 真导入

```bash
node scripts/import-bookmarks.mjs \
  --html <bookmarks.html> \
  --base <BaseURL> --password '<密码>' \
  --apps \
  --icons [--icon-overrides overrides.json] \
  [--leaf | --depth N] \
  [--data-dir <持久化路径>] [--prefer-uploaded-icons]
```

脚本按归一化 URL 去重，**可反复执行**。输出会分别报告书签与 Apps 的新建数。

### 4.8 校验

```bash
curl -s <BaseURL>/api/bookmarks | python3 -c 'import json,sys;print(len(json.load(sys.stdin)["data"]))'
curl -s <BaseURL>/api/apps     | python3 -c 'import json,sys;print(len(json.load(sys.stdin)["data"]))'
```

两个数字应与脚本报告一致。再让用户刷新页面亲眼看一眼。

---

## 阶段 5 · 内置能力（用户口中的「插件」）

**先说清楚一件事**：Flame 没有插件商店，也没有第三方插件机制。它的「插件」等价物是四组内置能力，全部走配置，不要去找插件市场。

逐组问用户要不要配，别一次性全上：

### 5.1 搜索引擎

输入框 `关键词` 直接搜（用默认引擎），`/g 关键词` 用前缀指定的引擎。11 个内置（Google、DuckDuckGo、IMDb、Reddit、Spotify、Deezer 等），`l` 是本地过滤。

自建引擎（**模板是前缀拼接，不加 `%s` 占位符**）：

```bash
curl -s -X POST <BaseURL>/api/queries \
  -H 'Content-Type: application/json' \
  -H "Authorization-Flame: Bearer $T" \
  -d '{"name":"知乎","prefix":"zh","template":"https://www.zhihu.com/search?type=content&q="}'
```

字段就三个：`name`、`prefix`（唯一，重复会 400）、`template`（拼在编码后的关键词前面）。写接口需要 token（虽然有 controller 注释写着 public，实测 401）。

### 5.2 主题

内置十几套（blackboard / gazette / espresso / cab …），外加自定义 CSS。自定义主题就是一个 JSON 文件里的三色对象：

```json
{"name": "mytheme", "colors": {"background": "#101010", "primary": "#eeeeee", "accent": "#1ba1e2"}, "isCustom": true}
```

`POST /api/themes` 写入（需 token）。也可以直接在 UI 的主题编辑器里点出来，比 curl 快。

### 5.3 天气

需要一个 **weatherapi.com** 的 key（不是 OpenWeather，Flame 写死了 `api.weatherapi.com`），加经纬度。配置键：`WEATHER_API_KEY`、`lat`、`long`、`isCelsius`（`PUT /api/config`）。key 填错会直接在 `GET /api/weather/update` 上返回 401。

问用户：有 weatherapi.com 账号吗？（免费档够首页用）没有的话这个组件可以先空着——它不影响任何其他功能。

### 5.4 服务器应用入口（Apps）与 Docker 状态

`apps` 和书签是两个不同的东西：

- `bookmarks` = 要收藏的网址，按分类组织
- `apps` = **你自己服务器上的服务入口**，可置顶、可带描述，并且能联动 Docker 显示容器跑没跑

这就是阶段 4.3 要把内网服务单独挑出来的原因：只有 Apps 能拿到容器状态，书签不行。

按服务形态分别处理，**逐条问用户属于哪种**：

| 形态 | 怎么做 | 能否显示状态 |
|---|---|---|
| Docker 容器 | 给容器打 `flame.*` 标签，开 `dockerApps`，挂 `docker.sock`，让 Flame 自动发现 | 能 |
| 本地进程（systemd / NAS 套件 / 直接跑） | 手工加一个 App（`POST /api/apps` 或界面里加） | 不能 |
| 反代在后面的服务 | App 里填**反代后的 https 地址**；若上游是容器，标签照样有效 | 取决于上游 |

给容器的标签示例：

```yaml
services:
  jellyfin:
    image: jellyfin/jellyfin
    labels:
      flame.type: app
      flame.name: Jellyfin
      flame.url: http://192.168.1.10:8096
      flame.icon: jellyfin        # 可选；不写则用内置 docker 图标
```

自动发现的三条硬规则（不满足就不会出现，这是最常见的困惑）：

1. `dockerApps` 打开且能连上 Docker（`dockerHost` 默认 `localhost` → 走 `/var/run/docker.sock`）；
2. 容器**至少有一个标签**，且必须有 `flame.name` + `flame.url`，`flame.type` 以 `app` 开头；
3. **只查运行中的容器**（`status=running`）——停掉的容器不会出现在列表里。

另外两点要知道：

- 自动发现是**按名字 upsert** 的。改了容器标签里的 `flame.name`，会在 Apps 里多出一条新记录，旧的那条要手工删。
- `unpinStoppedApps` 打开时，Flame 会先把所有 App 取消置顶，再把当前运行中的容器对应 App 置顶回来——效果就是「停掉的容器从首页消失」。

挂 `docker.sock` 等于把这个 Web 应用提到「能控制宿主机 Docker」的位置。**先把风险讲清楚再让用户决定**；只是想有几个入口的话，手工加 Apps 更安全。

手工加一条（实测可用）：

```bash
curl -s -X POST <BaseURL>/api/apps \
  -H 'Content-Type: application/json' \
  -H "Authorization-Flame: Bearer $T" \
  -d '{"name":"Jellyfin","url":"http://192.168.1.10:8096","description":"影音","isPinned":true}'
```

`icon` 不传时默认 `cancel`（占位图）。

---

## 阶段 6 · suenweb 扩展（收藏 / 导入导出 / WebDAV 备份 / 新标签页）

```bash
node extension/scripts/pack.mjs
# dist/suenweb-chrome.zip  (Manifest V3)
# dist/suenweb-firefox.zip (Manifest V2；复制成 .xpi 更好载入)
```

- Chromium：`chrome://extensions` → 开发者模式 → 加载已解压 → 选 `extension/`
- Firefox：`about:debugging` → 临时载入附加组件 → 选 `.xpi`

**安装时要求允许「访问所有网站」**：Flame 与 WebDAV 都可能在任何地址上，权限改成安装时一次性授予。
早期版本用按需申请，但 **Firefox 的临时扩展每次重新载入都会清空运行期权限**，等于每次换包都要重新授权——别再用那个方案。

### 6.1 交互：一屏一操作

点图标 → 弹窗直接列出分类网格（名字 + 条数，上次用的高亮）→ 点任意分类即收藏并关闭。
**不要改成"下拉选分类再点保存"的两步交互**——锁定的是"点图标即用"。

未配置时点图标直接打开设置页（后台把 popup 置空），不是弹空窗。

### 6.2 当场验五件事

1. 开个网页点扩展 → 点分类 → 状态行「已收藏到「X」」→ 自动关闭 → Flame 里能看到；
2. 再收藏同一页面 → 先弹 `confirm`，写明已在哪个分类；
3. 停掉容器再点 → 「连不上 Flame」+ 该查什么，按钮为「重试 / 检查设置」；
4. 密码改错 → 「密码不对」；
5. `chrome://` 之类页面 → 「这个页面不能收藏」。

### 6.3 导入 / 导出

**导出**：设置页「导出为 HTML」→ 拉 `/api/categories` + `/api/bookmarks` + `/api/apps` → Netscape HTML → 下载。
Flame 自己没有导出功能（只有 `.dev/bookmarks_importer.py` 与数据库备份）。
**Apps 统一归到「常用应用」分组**——Flame 的 Apps 是独立模型（`apps` 表），不属于任何书签分类，
所以不按 `categoryId` 混进分类文件夹；分组名由 `extension/src/api.js` 的 `APP_GROUP_NAME` 决定。

**导入**：设置页「导入 HTML」→ 选浏览器导出的书签文件 → 解析 → **按归一化 URL 去重** →
预览「文件内 N 条 → 待导入 X 条，已存在跳过 Y 条，涉及 Z 个分类」→ 确认后才写。
分类取**最后一级文件夹名**，剥掉「书签栏 / 其他书签」这类浏览器顶层容器，没有目录的归「未分类」。

### 6.4 WebDAV 自动备份

设置页填目录地址、用户名、密码、间隔（小时），启用后由 `alarms` 定时把全量书签与 Apps 导出成
`flame-backup.html` 覆盖上传；「立即备份一次」用于当场验证。
产物与 6.3 的「导出为 HTML」是**同一份生成逻辑**（`fetchSnapshot` + `buildNetscapeHtml`），Apps 同样进「常用应用」分组。

五个必须知道的点：

1. **浏览器开着才会备份**——`alarms` 是浏览器进程内的定时器。要 7×24 就别放扩展里，用 NAS 上的 cron + rclone。
2. **目标目录不存在会 409**。多数 WebDAV 不支持 PUT 自动建目录，扩展会先逐级 `MKCOL` 再重试 PUT；自建别的客户端时也要处理这一步。
3. 文件名固定 `flame-backup.html`（覆盖，不做轮转——轮转要 PROPFIND 列目录，复杂度不划算）。
4. **这份 HTML 恢复不出 Apps**。Netscape 书签格式没有 App 的概念，`description` 也无处可放；导入时「常用应用」只是个普通分类，Apps 会退化成书签、失去联动 Docker 状态的能力。要无损恢复 Apps 只能走 `data/db.sqlite`（阶段 8）。
5. **`/api/apps` 拉不到时备份整体失败并报错**，不会静默只备书签——刻意如此，避免再出现「产物里悄悄少一组」。

### 6.5 新标签页

填了地址就接管，**没有开关**。实现是 `tabs.onCreated + tabs.onUpdated` 双监听跳转，
不用 `chrome_url_overrides`：override 一旦被用户"恢复默认"就永久锁死。

### 6.6 主页（说清约束）

浏览器不允许扩展在运行期改主页——主页地址只能是清单里的常量，而 Flame 地址是运行时填的。
扩展不提供这个功能；要用就手动：Chromium `chrome://settings/onStartup`，Firefox `about:preferences#home`。

---

## 阶段 7 · 浏览器侧兜底（不用本扩展时）

阶段 6 的扩展已经能接管新标签页，所以这里只讲「用户不想装扩展」的替代方案：

- **新标签页**：Chromium 没有原生的「自定义新标签页 URL」，必须借一个跳转类扩展；Firefox 可用跳转扩展或 `about:config` 的 `browser.newtab.url`
- **首页**：各浏览器原生支持，手动填 `<BaseURL>` 即可

跟用户说清两者的差别：**接管新标签页** = 每开一个新标签都进导航页；**设为首页** = 只有点首页按钮才进。
绝大多数人说"设置主页"其实想要的是前者。

---

## 阶段 8 · 备份

问用户有没有 WebDAV。有就按 `scripts/backup.md` 配 rclone + cron；没有就退到「本地 tar 到另一块盘」。

**不要把备份写进浏览器扩展**：浏览器不开就不备份，这是备份策略最忌讳的依赖。

---

## 阶段 9 · 安全复查（收尾必做）

| 检查 | 命令 | 期望 |
|---|---|---|
| 端口有没有暴露到公网 | 从外网 `curl -m 5 http://公网IP:端口/` | 应当连不上 |
| 读接口是否公开 | `curl -s <BaseURL>/api/bookmarks`（不带 token） | **能读到**——这就是为什么不能暴露公网 |
| 密码是否还是默认值 | 看 `.env` | 已改过 |
| 数据是否在备份里 | 看备份目录 | 有 `db.sqlite`、`.secret`、`uploads/` |

要外网访问就上反向代理 + 认证（basic auth / Authelia），不要直接开端口。

---

## 阶段 10 · 升级、迁移、回滚

- **升级**：先备份 → `docker compose pull && docker compose up -d`。数据库迁移在启动时自动跑（umzug），不用手动执行 SQL。
- **迁移到新机器**：停容器 → 整个 `data/` 拷过去 → 新机器 `up -d`。`data/.secret` 一起带走的话，已发出的 token 继续有效。
- **回滚**：镜像换回旧 tag 不一定兼容已升级的库结构，所以**升级前必须先备份**，回滚 = 停容器 + 还原 `data/`。

---

## 阶段 11 · 排错

| 现象 | 原因 | 处理 |
|---|---|---|
| 登录 401 | 密码与容器环境变量不一致，改完没重建容器 | 改 `.env` → `docker compose up -d` 重建 |
| 登录成功但写接口 401 | 用了 `Authorization` 而不是 `Authorization-Flame` | 改请求头名 |
| 重启后 token 全失效 | `data/` 换了或清了，`.secret` 重新生成 | 保留数据卷，或固定 `SECRET` 环境变量 |
| 书签重复一堆 | Flame 不去重也不归一化 URL | 用本仓库脚本或扩展（都做了归一化） |
| 书签没有图标 | Flame 不抓 favicon；Chrome 导出也不带图标 | 预期行为；要图标只能手工上传或后续另行处理 |
| 分类全挤在一起 | 原收藏夹是嵌套的，而 Flame 分类不能嵌套 | 用 `--leaf` / `--depth` 调粒度 |
| 天气不刷新 | 反代没转发 WebSocket | 按阶段 2B 的 nginx 片段补 `Upgrade` 头 |
| 迁移后 500 | 库结构与镜像版本不匹配 | 用备份还原，或换回原版本镜像 |
| 页面空白 | 前端资源没构建（本地 Node 部署） | 回到阶段 2B 的构建步骤 |

---

## 完成标准

依次确认（`checklists/setup.md` 有可打勾版本）：

1. `curl <BaseURL>/` 返回 200，能登录
2. 至少一个分类存在
3. 书签导入完成，条数与脚本报告一致，复跑显示「新建 0 条」
4. 扩展装好，「测试连接」通过，真实收藏一次成功
5. 新标签页指向 BaseURL
6. 备份跑通一次，且验证过可还原
7. 阶段 9 的四项安全检查全过
