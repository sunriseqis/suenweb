# Flame REST 接口契约

全部结论对着 Flame 2.4.x 源码与实例实测核对，实测实例：`http://192.168.89.3:5005`。

## 通用约定

| 项 | 值 |
|---|---|
| 前缀 | `/api` |
| 成功响应 | `{"success": true, "data": ...}` |
| 失败响应 | `{"success": false, "error": "Unauthorized"}`（`error` 是**字符串**，不是对象） |
| 鉴权头 | `Authorization-Flame: Bearer <jwt>`（**不是**标准 `Authorization`） |
| 读接口 | `GET` 只挂 `auth` 中间件，**无需 token**（token 无效也照常返回数据） |
| 写接口 | 挂 `requireAuth`，需要有效 token，否则 401 |
| Content-Type | 写接口用 `application/json` 即可；需要上传图标文件时用 `multipart/form-data`，字段名 `icon` |

## 鉴权

### 登录

```
POST /api/auth
{"password": "<PASSWORD 环境变量里的明文>", "duration": "3650d"}
-> {"success": true, "data": {"token": "<jwt>"}}
```

`duration` 直接传给 `jsonwebtoken` 的 `expiresIn`，所以 `1d` / `30d` / `3650d` 都成立。密码错了返回 401 `{"success":false,"error":"Invalid credentials"}`。

### 校验

```
POST /api/auth/validate
{"token": "<jwt>"}
```

## 书签

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/api/bookmarks` | 否 | 全量数组 |
| POST | `/api/bookmarks` | 是 | 新建 |
| GET | `/api/bookmarks/:id` | 否 | 单条 |
| PUT | `/api/bookmarks/:id` | 是 | 更新 |
| DELETE | `/api/bookmarks/:id` | 是 | 删除 |
| PUT | `/api/bookmarks/0/reorder` | 是 | 批量排序 |

新建请求体：

```json
{"name": "页面标题", "url": "https://example.com/", "categoryId": 1, "icon": "", "isPublic": 1, "orderId": null}
```

- `name`、`url`、`categoryId` 必填；`categoryId` 由服务端 `parseInt`，必须是**真实存在的分类 id**（没有外键约束，但页面渲染会找不到分类）
- `icon` 存的是**文件名**，不是 URL、不是 data URI；文件必须在 `data/uploads/` 下
- 响应回填 `id`、`createdAt`、`updatedAt`

实测：

```bash
curl -s -X POST http://HOST:5005/api/bookmarks \
  -H 'Content-Type: application/json' \
  -H "Authorization-Flame: Bearer $T" \
  -d '{"name":"适配测试","url":"https://example.com/","categoryId":1}'
# -> {"success":true,"data":{"icon":"","isPublic":1,"orderId":null,"id":1,...}}
```

## 分类

| 方法 | 路径 | 鉴权 |
|---|---|---|
| GET | `/api/categories` | 否 |
| POST | `/api/categories` | 是 |
| GET / PUT / DELETE | `/api/categories/:id` | 读否 / 写是 |
| PUT | `/api/categories/0/reorder` | 是 |

新建请求体：`{"name": "分类名", "isPinned": true, "isPublic": 1}`。
**分类是平铺的**，没有 parentId，不能嵌套。

## 配置与主题

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/config` | 公开读，返回 `customTitle`、`defaultSearchProvider`、`hideSearch` 等一堆键 |
| PUT | `/api/config` | 改配置（需 token） |
| GET / PUT | `/api/config/0/css` | 自定义 CSS，请求体 `{"styles": "…"}`（`/api/config/css` 是 404） |
| GET | `/api/themes` | 公开读 |
| POST / PUT / DELETE | `/api/themes` `/api/themes/:name` | 需 token |

主题**不在数据库**，存在 `data/themes.json`（结构 `{themes:[{name, colors:{background,primary,accent}, isCustom}]}`）。

## 搜索引擎

| 方法 | 路径 | 鉴权 |
|---|---|---|
| GET | `/api/queries` | 否 |
| POST | `/api/queries` | **是**（controller 注释写 public，实测 401） |
| PUT / DELETE | `/api/queries/:prefix` | 是 |

自建引擎的请求体只有三个字段：

```json
{"name": "知乎", "prefix": "zh", "template": "https://www.zhihu.com/search?type=content&q="}
```

- `prefix` 唯一，重复返回 400 `Prefix must be unique`
- `template` 是**拼在关键词前面的前缀**，不是带占位符的模板：前端做的是 `template + encodeURIComponent(query)`
- 存 `data/customQueries.json`，不在数据库里

## 应用（Apps）

与书签同构的一套 CRUD：`/api/apps`、`/api/apps/:id`、`/api/apps/0/reorder`。
App 比 Bookmark 多一个 `description`，且 `icon` 默认值固定为字符串 `cancel`。

## 天气

`GET /api/weather`、`PUT /api/weather`（写经纬度与 API key）；另有 WebSocket 推送天气数据。

## 状态码约定

| 码 | 场景 |
|---|---|
| 200 | 读/改/删成功 |
| 201 | 新建成功 |
| 401 | 密码错（`Invalid credentials`）或写接口缺/失效 token（`Unauthorized`） |
| 500 | 服务端异常，`error` 为异常消息 |

注意：**没有 404 处理**，访问不存在的 id 会返回 `{"success":true,"data":null}`，调用方要自己判空。
