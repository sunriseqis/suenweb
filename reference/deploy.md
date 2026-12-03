# 部署细节

## 三种形态怎么选

| 形态 | 适合 | 代价 |
|---|---|---|
| Docker（推荐） | 有 Docker 的任何机器、NAS | 需要 Docker；升级最省事 |
| 本地 Node | 没有 Docker，或有 Node 生态洁癖 | 要编译 sqlite3、要构建前端、没有自启与自动重启 |
| 本地 Node + 反代 | 想上域名与 HTTPS | 多一层配置，WebSocket 要单独放行 |

不管哪种，**数据目录只有一个**：`/app/data`（容器内）或仓库下的 `data/`（本地）。里面是 `db.sqlite`、`.secret`、`uploads/`、`backup/`。

## Docker

### compose

```yaml
services:
  flame:
    image: pawelmalak/flame
    container_name: flame
    ports:
      - '5005:5005'
    volumes:
      - /app/flame:/app/data
    environment:
      - PASSWORD=<自己设>
      - SECRET=
      - TZ=Asia/Shanghai
    restart: unless-stopped
```

三个环境变量的作用：

- `PASSWORD`：登录密码，**明文比对**，改完必须重建容器（`docker compose up -d` 会重建）。
- `SECRET`：JWT 签名密钥。留空 → 首次启动生成随机值写进 `data/.secret`。想让 token 在换机器后继续有效，就固定它。
- `TZ`：只影响日志时间戳，不影响存库的 ISO 时间。

### 起停与排查

```bash
docker compose up -d
docker compose logs --tail=50 -f
docker compose restart
docker compose down            # 不删数据卷
```

### NAS 上的常见坑

| 坑 | 表现 | 处理 |
|---|---|---|
| 卷路径写错 | 容器起来了但重启后数据没了 | `docker inspect flame --format '{{json .Mounts}}'` 确认 `/app/data` 指向宿主机真实目录 |
| 目录权限 | 启动报 `EACCES` / 数据库只读 | 让容器用户可写，或 `chown -R` 到映射用户 |
| SELinux | 挂载被拒 | 路径后加 `:z` 或 `:Z` |
| 端口被占 | `bind: address already in use` | `ss -lntp \| grep -w 5005` 找到占用者，或换端口 |
| 反向代理在本机 | 容器内 `127.0.0.1` 不是宿主机 | 用宿主 IP 或 `host.docker.internal` |

### 资源

Flame 是单进程 Node + SQLite，内存占用低。书签数量到几千条时首页仍然很快；上万条且都带图标时首次加载会明显变慢（图标是独立 HTTP 请求）。

## 本地 Node

```bash
git clone https://github.com/pawelmalak/flame && cd flame
npm install --production          # sqlite3 会编译，需要 python3 / make / g++
cd client && npm install && npm run build && cd ..
mv client/build/* public/
PASSWORD='<密码>' node server.js
```

长期跑用 systemd：

```ini
[Unit]
Description=Flame
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/flame
Environment=PASSWORD=<密码>
ExecStart=/usr/bin/node server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

## 反向代理

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name flame.example.com;

    ssl_certificate     /etc/letsencrypt/live/flame.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/flame.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:5005;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;      # WebSocket（天气推送）
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

`Upgrade` 这两行不写，天气组件不会刷新（页面其他部分正常），很容易被误判成 bug。

### Caddy

```
flame.example.com {
    reverse_proxy 127.0.0.1:5005
}
```

Caddy 自动处理 WebSocket 与证书，适合不想折腾 TLS 的人。

### 反代后的 Base URL

- 有证书：`https://flame.example.com`
- 无证书：`http://flame.example.com`
- **不要带容器端口**：外层已经接管了端口

Base URL 会用在：导入脚本的 `--base`、扩展的设置页、新标签页跳转地址。填错的表现是 401 或 `连不上 Flame`。

### 加一层认证

Flame 读接口是公开的，所以对外必须加认证。两条路：

1. nginx `auth_basic`（最简单，一个 htpasswd 文件）；
2. Authelia / Authentik 之类的统一认证（顺带能上 2FA）。

## 升级

```bash
# 1. 先备份（见 scripts/backup.md）
# 2. 拉新镜像并重建
docker compose pull
docker compose up -d
# 3. 看迁移是否跑完
docker compose logs --tail=50
```

数据库迁移在启动时由 umzug 自动执行，不需要手动跑 SQL。日志里会有 `Executing pending migrations`。

## 回滚

镜像换回旧 tag **不一定**兼容已升级的库结构。所以回滚的正确姿势是：

```bash
docker compose stop flame
rclone copy webdav:backup/flame/current ./data     # 或 tar 还原
# 把 image 改回旧 tag
docker compose up -d
```

## 迁移到新机器

```bash
# 旧机器
docker compose stop flame
tar -czf flame-data.tar.gz -C /app flame

# 新机器
mkdir -p /app/flame && tar -xzf flame-data.tar.gz -C /app
docker compose up -d
```

`data/.secret` 一起带走，已发出的 token 继续有效；不带的话所有会话失效，重新登录即可，数据无损。
