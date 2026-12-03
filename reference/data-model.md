# 数据模型与它的硬限制

Flame 用 Sequelize + SQLite，库文件固定为 `data/db.sqlite`。
`models/` 下只有 5 个 model：`App`、`Bookmark`、`Category`、`Config`、`Weather`。

**主题与搜索引擎不在库里**：它们分别是 `data/themes.json` 和 `data/customQueries.json`，由 `utils/File.js` 直接读写文件（已核对 `controllers/themes/addTheme.js`、`controllers/queries/addQuery.js`）。所以备份只拷 `db.sqlite` 是不够的。

## Bookmark（`bookmarks` 表）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK 自增 | |
| `name` | STRING NOT NULL | 显示名 |
| `url` | STRING NOT NULL | **不做任何归一化**，原样存 |
| `categoryId` | INTEGER NOT NULL | 分类 id，无外键约束 |
| `icon` | STRING 默认 `''` | **只存 `data/uploads/` 下的文件名** |
| `isPublic` | INTEGER 默认 1 | 0 时对未登录访客隐藏 |
| `orderId` | INTEGER 默认 NULL | 手工排序位；NULL 时按 createdAt |
| `createdAt` / `updatedAt` | DATE | Sequelize 自动维护 |

## Category（`categories` 表）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK | |
| `name` | STRING NOT NULL | **无唯一约束**，可以建出同名分类 |
| `isPinned` | BOOLEAN 默认 false | **是否显示在首页**（实测：全 false 时书签区整块消失）；新建默认值由 `pinCategoriesByDefault` 决定 |
| `orderId` | INTEGER 默认 NULL | 手工排序位 |
| `isPublic` | INTEGER 默认 1 | |
| `createdAt` / `updatedAt` | DATE | |

## App（`apps` 表）

比 Bookmark 多 `description`（STRING NOT NULL 默认空串），`icon` 默认值是固定字符串 `cancel`（表示用默认占位图）。

## 那几个必须记住的限制

1. **没有去重机制**。`createBookmark` 直接 `Bookmark.create(body)`，同一 URL 点十次就是十条。去重只能由调用方做。
2. **URL 不做归一化**。`https://a.com/`、`https://a.com`、`http://a.com` 是三条不同记录。要做「是否已收藏」判断，必须自己归一化后再比。
3. **分类不能嵌套**。没有 `parentId`，浏览器里三层收藏夹结构到了 Flame 只能压平。
4. **没有标签、没有描述（书签层面）、没有点击统计、没有访问历史**。书签能承载的信息就是名字 + 网址 + 分类 + 图标。
5. **图标是文件不是 URL**。数据库只认 `data/uploads/` 下的文件名；想用外链图标必须先把文件放进去。
6. **`isPublic` 是唯一的可见性开关**，没有多用户、没有分享链接、没有权限组。`isPublic=0` 的条目对未登录访客（以及 `GET` 公开接口）应当不可见——但注意公开 `GET /api/bookmarks` 是否真的按 `isPublic` 过滤，本仓库未逐条验证，涉及隐私时请自行确认。
7. **分类名不唯一**。脚本导入时按名字匹配分类是安全的做法，但手工在 UI 里可以造出重名分类，导入前建议先去重。

## 与「导航页」相关的两个隐含约定

- **置顶**：`isPinned` 决定是否出现在首页固定区，`config.pinAppsByDefault` / `pinCategoriesByDefault` 控制新建时的默认值。
- **排序**：`config.useOrdering` 决定用 `createdAt` 还是 `orderId`。手工拖拽会写 `orderId`。

## 备份范围

需要备份的东西全在 `data/` 下：

```
data/db.sqlite          # 数据库（bookmarks / categories / apps / config / weather）
data/.secret            # JWT 密钥（丢了等于所有 token 失效，重登即可，数据无损）
data/uploads/           # 图标文件
data/themes.json        # 主题（含自定义），不在数据库里
data/customQueries.json # 自建搜索引擎，不在数据库里
data/flame.css          # 自定义 CSS
data/backup/            # Flame 自己生成的库备份（启动时 backupDB）
```

只备份 `db.sqlite` 会丢主题、自建引擎和图标——这是最容易踩的备份坑。
