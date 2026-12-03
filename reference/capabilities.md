# Flame 的内置能力（它没有插件系统）

先把话说死：**Flame 没有插件商店，没有第三方插件机制，没有扩展点。**
用户说的「插件」在这里对应四组内置能力，全部是配置项，配置入口在设置页（左下齿轮）或 REST API。

| 能力 | 存哪 | 写接口 |
|---|---|---|
| 搜索引擎 | 内置 11 个在 `client/src/utility/searchQueries.json`；自建的追加到 `data/customQueries.json` | `POST /api/queries`（需 token） |
| 主题 | `data/themes.json`（内置 + 自定义都在这里） | `POST /api/themes`（需 token） |
| 自定义 CSS | `data/flame.css`，启动时复制到 `public/` | `PUT /api/config/css` |
| 天气 | `config` 表里的键 | `PUT /api/config` |
| 服务器应用入口 Apps | `apps` 表 | `POST /api/apps`（需 token） |

## 搜索

### 使用方式

- 直接输入 → 用默认引擎（`config.defaultSearchProvider`，默认 `l` = 本地过滤图标墙）
- `/g 关键词` → 用前缀 `g` 的引擎（Google）
- 输入一个网址或 IP → 直接跳转，不搜索

### 内置引擎（部分）

`d` DuckDuckGo、`g` Google、`l` 本地过滤、`r` Reddit、`im` IMDb、`sp` Spotify、`dz` Deezer、`ds` Disroot，等等，全量见 `client/src/utility/searchQueries.json`。

### 自建引擎

字段只有三个：

```json
{"name": "知乎", "prefix": "zh", "template": "https://www.zhihu.com/search?type=content&q="}
```

- `prefix` 必须唯一，重复返回 400 `Prefix must be unique`
- `template` 是**拼在关键词前面的前缀**，不是带 `%s` 的模板——引擎端做的是 `template + encodeURIComponent(关键词)`

```bash
curl -s -X POST <BaseURL>/api/queries \
  -H 'Content-Type: application/json' \
  -H "Authorization-Flame: Bearer $T" \
  -d '{"name":"知乎","prefix":"zh","template":"https://www.zhihu.com/search?type=content&q="}'
```

删除：`DELETE /api/queries/<prefix>`。

注意：`controllers/queries/addQuery.js` 的注释写着 `@access Public`，但路由上挂的是 `requireAuth`，**实测无 token 返回 401**。

## 主题

`data/themes.json` 的结构：

```json
{
  "themes": [
    {
      "name": "blackboard",
      "colors": { "background": "#1a1a1a", "primary": "#FFFDEA", "accent": "#5c5c5c" },
      "isCustom": false
    }
  ]
}
```

自定义主题就是加一个 `isCustom: true` 的三色对象。实测可写：

```bash
curl -s -X POST <BaseURL>/api/themes \
  -H 'Content-Type: application/json' \
  -H "Authorization-Flame: Bearer $T" \
  -d '{"name":"mytheme","colors":{"background":"#101010","primary":"#eeeeee","accent":"#1ba1e2"},"isCustom":true}'
```

内置十几套（blackboard / gazette / espresso / cab / tron …），大多数场景直接用内置的就够了，定制交给 `flame.css`。

## 自定义 CSS

`data/flame.css` 启动时被复制到 `public/`，所以改完要重启容器才生效；走 `PUT /api/config/css` 则会同时写文件与生效。

## 天气

需要 **weatherapi.com** 的 key（Flame 写死 `api.weatherapi.com`，不是 OpenWeather），加经纬度：

| 键 | 含义 |
|---|---|
| `WEATHER_API_KEY` | weatherapi.com 的 key，空则组件不工作；key 错会在 `/api/weather/update` 返回 401 |
| `lat` / `long` | 坐标，决定显示哪里的天气 |
| `isCelsius` | 摄氏还是华氏 |

验证：`GET /api/weather/update` 手动触发一次拉取；成功返回 `tempC / cloud / isDay / conditionText` 等，key 无效返回 `{"success":false,"error":"External API request failed"}`。

天气数据通过 **WebSocket** 推给前端（`Socket.js`），所以反向代理必须转发 `Upgrade` 头，否则页面正常但天气不刷新。

## 服务器应用入口（Apps）与 Docker 状态

`apps` 与 `bookmarks` 是两个不同的东西：

- `bookmarks` = 你要收藏的网址（按分类组织）
- `apps` = 你自己服务器上的服务入口：可置顶、可带描述、**可以联动 Docker 显示容器运行状态**

字段：`name`、`url`、`icon`（默认 `cancel` = 占位图）、`isPinned`、`isPublic`、`orderId`、`description`。

```bash
curl -s -X POST <BaseURL>/api/apps \
  -H 'Content-Type: application/json' \
  -H "Authorization-Flame: Bearer $T" \
  -d '{"name":"Jellyfin","url":"http://192.168.1.10:8096","description":"影音","isPinned":true}'
```

删除：`DELETE /api/apps/:id`。

### Docker 自动发现（`controllers/apps/docker/useDocker.js`）

三个开关：

| 配置键 | 作用 |
|---|---|
| `dockerApps` | 总开关，默认 false |
| `dockerHost` | 默认 `localhost` → 用 `socketPath: /var/run/docker.sock`；填其他地址则走 TCP 调用远端 Docker API |
| `unpinStoppedApps` | true 时先把**所有** App 取消置顶，再把当前运行的容器对应 App 置顶回来 |

发现逻辑（逐条都对过代码）：

1. 只查 `status=running` 的容器——**停掉的容器不会出现**；
2. 过滤掉**没有任何标签**的容器；
3. 容器必须同时有 `flame.name` 与 `flame.url`，且 `flame.type` 以 `app` 开头；
4. 若没有 `flame.url` 但有 Traefik 标签（v1 `frontend.rule` / v2 `rule` 里的 `Host(...)`），会从中推导 URL；
5. `flame.name` / `flame.url` / `flame.icon` 都支持用 `;` 分隔写多个值，一个容器出多个入口；
6. `icon` 取 `flame.icon`，缺省为字符串 `docker`（内置图标）；值为 `custom` 时保留已有图标不覆盖；
7. 写库是**按 name upsert**：同名更新（并把 `isPinned` 置 true），不同名新建。

最小可用标签：

```yaml
labels:
  flame.type: app
  flame.name: Jellyfin
  flame.url: http://192.168.1.10:8096
  flame.icon: jellyfin
```

### 没有 Docker 的时候

本地进程（systemd / NAS 套件 / 直接 `node xxx`）、或者反代后面的服务，都只能手工加 App，**没有状态显示**。
反代场景填反代后的 https 地址；如果上游其实是容器，标签照样能让 Flame 认出它。

### 风险

挂 `docker.sock` 等于把宿主机 Docker 控制权交给这个 Web 应用。自用内网可以接受，但要清楚代价；只想有几个入口的话手工加 Apps 更安全。

## 明确不存在的能力（别去找）

- 插件 / 扩展市场
- 多用户、权限组、分享链接
- 书签嵌套分组（分类只能一层）
- 标签、点击统计、访问历史
- 自动抓 favicon
- **导出**：`routes/` 里没有任何 export 端点，客户端设置页也没有导入导出入口；仓库里只有 `.dev/bookmarks_importer.py`（导入）和 `db/utils/backupDb.js`（启动时的数据库备份）。要导出成浏览器可吃的 HTML，用本仓库扩展的「导出收藏夹」。
- 原生「自定义新标签页」——必须靠浏览器侧扩展
