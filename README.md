# Flame 导航页工具包

一份**引导式**技能 + 一个薄扩展 + 一个导入脚本，用来把 [Flame](https://github.com/pawelmalak/flame) 从零搭成你自己的导航页。

本仓库原先是一个自托管书签服务（前后端 + 浏览器插件 + 加密备份），因为长期维护成本不可控，已整体切换成「用成熟软件 + 薄客户端 + 操作手册」的形态。
旧代码完整保留在远端仓库的 `main` 分支与 `v2.0.0` / `v2.0.2` tag 中，需要时 clone 即可取回。

## 它不是文档，是流程

`SKILL.md` 按阶段推进，每个阶段先问再动：

1. **定分支**——有没有现成实例、有没有 Docker、收藏夹文件是否就绪
2. **部署**（仅在没实例时）——端口、持久化路径、密码都由用户给；给 Docker / 本地 Node / 反向代理三种形态
3. **接入方式**——决定 Base URL 长什么样（带不带端口、http 还是 https）
4. **导入**——先 `--check` 核对结构；**把收藏夹里的自建服务（内网 IP / localhost / .local）单独挑出来**，让用户决定是进书签还是建成 Apps（只有 Apps 能联动 Docker 显示容器状态）；再按域名/关键词分配 **MDI 图标**（未命中的人工确认后写进覆盖表）；最后选分类策略，确认后才写
5. **内置能力**——搜索引擎 / 主题 / 天气 / 服务器应用入口（Flame 没有插件系统，别去找）
6. **扩展**——一键收藏
7. **新标签页**
8. **备份**
9. **安全复查**
10. **升级 / 迁移 / 回滚**
11. **排错**

## 内容

| 路径 | 作用 |
|---|---|
| `SKILL.md` | 引导流程本体（技能入口） |
| `reference/deploy.md` | 三种部署形态、反代配置（含 WebSocket）、升级与迁移 |
| `reference/capabilities.md` | 搜索前缀机制、主题、天气、Apps；明确「不存在什么」 |
| `reference/api.md` | REST 契约（对着真实实例验证过） |
| `reference/data-model.md` | 5 个 model、文件型数据、7 条硬限制 |
| `reference/pitfalls.md` | 15 个已知坑 |
| `scripts/compose.yml` | 部署模板（含 `.env.example`） |
| `reference/icons.md` | 图标机制：MDI 短横线名、自动分配、覆盖表、坑 |
| `reference/custom-css.md` | 自定义 CSS：布局配方、中文化做法与硬边界、选择器技巧、社区主题 |
| `scripts/icons/dictionary.json` | 域名 / 关键词 → 图标（97 域名、91 关键词、30 兜底） |
| `scripts/icons/mdi-names.txt` | @mdi/js 6.4.95 的全部 6495 个短横线名 |
| `scripts/import-bookmarks.mjs` | 收藏夹导入：`--check` 只读核对、`--json` 机器可读、`--apps` 分流、`--icons` 配图标、幂等写入 |
| `scripts/backup.md` | rclone + cron 异地备份与还原验证 |
| `checklists/setup.md` | 分阶段可勾选验收 |
| `extension/` | suenweb 3.0.0：点图标选分类即收藏 / 新标签页开关 / 导出 HTML（Chrome MV3 + Firefox MV2） |

## 安装成 DSH 技能

```bash
git clone <本仓库> ~/.dsh/skills/flame-startpage
```

## 常用命令

```bash
# 只核对收藏夹结构（不需要实例、不写数据）
node scripts/import-bookmarks.mjs --html ~/bookmarks.html --check

# 机器可读报告（含内网自建服务清单）
node scripts/import-bookmarks.mjs --html ~/bookmarks.html --json

# 真导入：内网服务 → Apps（可联动 Docker 状态），公网站点 → 书签，并分配 MDI 图标
node scripts/import-bookmarks.mjs --html ~/bookmarks.html \
  --base http://<host>:5005 --password '<密码>' --apps --icons

# 人工确认过图标后，用手写覆盖表复核
node scripts/import-bookmarks.mjs --html ~/bookmarks.html \
  --check --icons --apps --icon-overrides overrides.json

# 只导公网站点，内网服务先不管
node scripts/import-bookmarks.mjs --html ~/bookmarks.html \
  --base http://<host>:5005 --password '<密码>' --skip-internal

# 打包扩展
node extension/scripts/pack.mjs
```

## 边界

不提供：书签同步协议、加密备份格式、多用户、分享、访问统计、favicon 抓取。
Flame 是唯一数据源；本仓库只负责把它安排明白，以及补上「从当前页面一键收藏」这一个缺口。
