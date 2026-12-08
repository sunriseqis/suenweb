# suenweb 3.1.0

连接自建 Flame 的浏览器扩展。沿用旧版 SuenWeb 的交互：**点图标 → 选分类 → 收藏完成并关闭**，一屏一操作。

## 视觉

**跟随 Flame，不用旧版 SuenWeb 的 Metro 风格。** 令牌与组件样式直接对应 Flame 客户端源码：

| 来源 | 用到的部分 |
|---|---|
| `client/src/index.css` | `--color-background` / `--color-primary` / `--color-accent` / `--spacing-ui`，Roboto 14px |
| `UI/Buttons/Button` | 1px accent 边框，hover 反色填充，4px 圆角 |
| `UI/Forms/InputGroup` | 无边框输入、primary 底色、反色文字、10px padding |
| `Apps/AppCard` | hover `rgba(0,0,0,.2)`、次级文字用 accent、细节大写 |

默认令牌 = Flame 的 **tron** 主题（`#242b33 / #effbff / #6ee2ff`，也是 Flame 的默认主题），
浅色系统下切到 **cloud** 主题的三色（`#f1f2f0 / #35342f / #37bbe4`）。
唯一自加的是 `--color-danger`：Flame 调色板没有错误色，但断线提示必须能一眼看出来。

## 交互

```
点扩展图标
  ├─ 未配置      → 直接打开设置页（后台把 popup 置空）
  ├─ 已配置      → 弹窗：页面标题 + 服务地址 + 分类网格
  │                 点任意分类 = 立即收藏并关闭
  │                 上次用过的分类高亮
  │                 每个分类右侧显示已有条数
  └─ 连不上      → 原地给出原因（连不上 / 超时 / 密码错 / 没权限）+ 重试 / 检查设置
```

同一网址重复收藏会先 `confirm`，并告诉你它已经在哪个分类里。

## 三块功能

| 功能 | 说明 |
|---|---|
| 收藏 | 网格点选，落库后写 token 失效自动重登 |
| 新标签页 | 填了地址就接管；用 `tabs.onCreated + onUpdated` 双监听跳转，不用 `chrome_url_overrides` |
| 导出 HTML | Flame 没有导出功能，这里补上：拉分类、书签与 Apps 生成 Netscape HTML 直接下载；Apps 统一归到「常用应用」分组 |

### 为什么新标签页不用 override

`chrome_url_overrides.newtab` 一旦被用户在浏览器里"恢复默认"，扩展就再也拿不回来，等于永久失效。
双监听虽然多两个事件，但用户随时能关掉开关、也随时能恢复。旧版踩过这个坑，这里不重复。

### 为什么主页只能"复制 + 指导"

浏览器不允许扩展在运行期写主页：主页地址只能是清单里的编译期常量，而 Flame 地址是运行时填的。
设置页给的是一键复制地址 + 该浏览器的设置页路径，粘贴即完成。


## 权限

| 权限 | 用途 |
|---|---|
| `storage` | 存地址、密码、token、上次分类、新标签页开关 |
| `tabs` | 读当前标签页标题/网址；新标签页跳转 |
| `alarms` | 清理新标签页跳转锁 |
| `host_permissions`（MV3）/ `permissions` 里的 `http(s)://*/*`（MV2） | **安装时一次性授予**全站访问：Flame 与 WebDAV 都可能在任意地址上。不用运行时申请，避免临时扩展重载后权限被清空 |

安装时 Firefox / Chrome 会提示「读取并更改所有网站上的数据」，允许一次即可，之后不再弹窗。
（早期版本用的是按需申请，但 Firefox 的临时扩展**每次重新载入都会清空已授权的权限**，所以改成静态授予。）

## 错误提示

| 场景 | 提示 |
|---|---|
| 请求发不出去 | 连不上 Flame（查地址/端口/容器/权限） |
| 未授权站点 | 没有站点访问权限（去设置页点一次登录） |
| 8 秒无响应 | Flame 没有响应（超时） |
| 401 | 密码不对（改 PASSWORD 后必须重建容器） |
| 404 | 地址不对（Base URL 不是 Flame 本体） |
| 非 Flame 响应 | 返回的不是 Flame 的数据（被登录页/反代拦了） |
| 5xx | Flame 内部错误（看容器日志） |

## 安装

```bash
node extension/scripts/pack.mjs
# dist/suenweb-chrome.zip   (Manifest V3 + service worker)
# dist/suenweb-firefox.zip  (Manifest V2 + background scripts)
```

- Chromium：`chrome://extensions` → 开发者模式 → 加载已解压 → 选 `extension/`
- Firefox：`about:debugging#/runtime/this-firefox` → 临时载入 → 选 `extension/manifest.firefox.json`

## 数据在哪

全部在 `storage.local`：`baseUrl`、`password`（明文）、`flameToken`、`lastCategoryId`、`newtabEnabled`。
密码是为了 token 过期后自动重登，自用可接受；别把 Flame 端口暴露到公网。
