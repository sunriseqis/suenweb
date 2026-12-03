# 备份

Flame 的所有状态都在 `data/` 一个目录里，所以备份就是搬目录。分两层做，不要混。

## 一、本地：Flame 自己已经在做

`db/index.js` 每次启动都会调 `backupDB()` 生成一份库备份（在 `data/backup/` 下）。
它只在**启动时**做，所以「跑了一年没重启」的实例其实没有新备份——不要把它当唯一保障。

## 二、异地：rclone + cron（推荐，零代码）

### 1. 装 rclone 并配 WebDAV

```bash
rclone config
# n) New remote
# name> webdav
# Storage> webdav
# url> https://dav.example.com/remote.php/dav/files/user/
# vendor> other
# user> <用户名>
# pass> <密码或 App Password>
```

验证：

```bash
rclone lsd webdav:
```

### 2. 同步脚本

`/usr/local/bin/flame-backup.sh`：

```bash
#!/usr/bin/env bash
set -euo pipefail

SRC=/volume1/docker/flame/data
DST=webdav:backup/flame
STAMP=$(date +%Y%m%d-%H%M)

# 当日快照目录（保留最近 14 天由 rclone --backup-dir 处理滚动）
rclone sync "$SRC" "$DST/current" \
  --backup-dir "$DST/history/$STAMP" \
  --log-file /var/log/flame-backup.log \
  --log-level INFO \
  --retries 3

# 清理 30 天前的历史快照
rclone delete "$DST/history" --min-age 30d --rmdirs
```

```bash
chmod +x /usr/local/bin/flame-backup.sh
```

### 3. 定时

```cron
17 4 * * * /usr/local/bin/flame-backup.sh
```

选凌晨、避开整点（整点是各家 NAS 的集中备份时段）。

### 4. 恢复

停容器 → 用备份覆盖 `data/` → 起容器：

```bash
docker compose stop flame
rclone copy webdav:backup/flame/current ./data
docker compose start flame
```

注意 `data/.secret` 也在备份里，恢复后已发出的 token 依然有效；如果只想换数据不想保留会话，删掉 `data/.secret` 让它重新生成即可。

## 三、最小可用版（不想装 rclone）

每天把 `data/` 打成 tar 放到另一个盘：

```bash
#!/usr/bin/env bash
set -euo pipefail
cd /volume1/docker/flame
tar --exclude='./data/backup' -czf "/volume2/backup/flame-$(date +%F).tar.gz" ./data
find /volume2/backup -name 'flame-*.tar.gz' -mtime +30 -delete
```

比 rclone 差在没有校验与重试，但聊胜于无。

## 四、验证备份真的可用

每季度做一次（5 分钟）：

1. 在另一台机器或另一个端口起一个空实例；
2. 把备份的 `data/` 拷进去；
3. 用原密码登录，确认分类数、书签数、图标都在。

没验证过的备份等于没有备份。
