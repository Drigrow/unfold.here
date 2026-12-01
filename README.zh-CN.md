# unfold.here

[English](README.md) · **简体中文**

日常写作、图片粘贴、双语和 BYOK 设置见 [USAGE.md](USAGE.md)。Windows 可用 `python scripts/start_local.py` 一次启动后台与构建助手。

Astro 静态博客 + Go 单作者后台 + Markdown / Git 内容版本 + 本地图片。

本版提供中英双语的首页、文章、摄影、项目归档、标签、全文搜索、目录、代码高亮与复制、数学公式、明暗主题、RSS 和站点地图。项目按文章首标签归档，旧项目内容合并到文章列表。正文随页面滚动，手机上正常重排。无第三方字体、广告或统计脚本。历史书本原型保留在 `design/`，不参与构建与公开输出。

## 先看效果

交付 ZIP 可附带 `preview/` 静态样例；Git 仓库不跟踪生成产物。从源码生成样例（PowerShell）：

```powershell
cd site
npm ci
$env:CONTENT_SNAPSHOT='../examples/published'
$env:BUILD_OUTPUT='../preview'
npm run build
Remove-Item Env:CONTENT_SNAPSHOT
Remove-Item Env:BUILD_OUTPUT
cd ..
```

然后在根目录运行：

```sh
python scripts/preview.py
```

打开 `http://127.0.0.1:4322/`，停止按 Ctrl+C。预览无需安装 Node 或 Go。样例不会自动导入后台。

开发前台需要 Node 22.12+ 与 npm：

```sh
cd site
npm ci
npm run dev
```

默认 `content/published/` 为空，避免示例误上线。查看样例时，PowerShell 先设置 `$env:CONTENT_SNAPSHOT='../examples/published'`；Bash 使用 `CONTENT_SNAPSHOT=../examples/published npm run dev`。`r3g.md` 是原交接中的写作框架。

## 本地完整发文

服务端编译需要 Go 1.22+，运行需要系统 Git。服务仅使用 Go 标准库。构建电脑还需要 Node 22.12+、npm、Python 3.11+。

在根目录打开第一个 PowerShell：

```powershell
go build -o bin/unfold.exe ./cmd/unfold
$env:ADMIN_TOKEN='替换为至少32字符的随机令牌'
$env:PUBLIC_ORIGIN='http://127.0.0.1:8080'
$env:COOKIE_SECURE='false'
$env:DATA_DIR='./data'
./bin/unfold.exe
```

第二个 PowerShell：

```powershell
$env:ADMIN_TOKEN='与服务端相同的令牌'
$env:SITE_URL='http://127.0.0.1:8080'
python scripts/build_worker.py --server http://127.0.0.1:8080
```

访问 `/admin/` 登录，填写标题和正文并保存。网址留空自动生成。支持正文文件导入、工具栏排版、Ctrl+V 图片粘贴和拖放上传。相册与封面使用可视表单，无需填写资产 ID 或 JSON。所属项目对应第一个标签，其他标签用逗号分隔。

点击“整页预览”，等记录显示“预览可用”后打开；点击“发布”，等“已上线”再查看网站。修改和撤回也经过构建队列。没有首个发布产物时首页返回 503，后台可用。

助手每 5 秒取队列，一次处理一个任务；隔离源码和快照、执行 npm ci、Astro 构建并回传产物。成功才切换线上版本，失败保留旧版并可重试。助手离线时任务保留到下次启动。**同一站点只运行一个助手**；本机提供重复启动保护。临时构建需访问 npm，下载缓存会复用。

单次处理当前队列：`python scripts/build_worker.py --server https://unfold.here --once`。单独处理任务：`python scripts/build_runner.py --server https://unfold.here --job JOB_ID`。助手运行在开发电脑、另一台服务器或 CI，低配服务机不运行 npm。本包未绑定任何外部 CI 账号。

## Linux 部署

将源码解压到 `/opt/unfold`，在构建机编译 Linux 二进制后上传到 `bin/unfold`，或在具备 Go 的机器编译：

```sh
go build -trimpath -ldflags='-s -w' -o bin/unfold ./cmd/unfold
sudo useradd --system --home /var/lib/unfold --shell /usr/sbin/nologin unfold
sudo install -d -o unfold -g unfold /var/lib/unfold
sudo cp deploy/unfold.service /etc/systemd/system/unfold.service
sudo install -m 600 .env.example /etc/unfold.env
```

编辑 `/etc/unfold.env`：

```ini
LISTEN=127.0.0.1:8080
DATA_DIR=/var/lib/unfold
PUBLIC_ORIGIN=https://unfold.here
ADMIN_TOKEN=替换为至少32字符的随机令牌
COOKIE_SECURE=true
```

程序不会自动读取 `.env`，systemd 通过 `EnvironmentFile` 加载。确保服务用户可读取 `admin/` 与执行二进制：

```sh
sudo chmod +x /opt/unfold/bin/unfold
sudo systemctl daemon-reload
sudo systemctl enable --now unfold
sudo journalctl -u unfold -n 50 --no-pager
```

将 `deploy/Caddyfile` 合入现有 Caddy 配置。DNS 指向主机，Cloudflare 使用 Full (strict)。前台、后台、API 和预览由同一 Go 服务提供；Cloudflare 对 `/api/*`、`/admin/*`、`/preview/*` 绕过缓存，公开 HTML 保持源站重验证，避免撤回后命中旧页面。

在构建电脑设置管理令牌和 `SITE_URL=https://unfold.here`，启动助手，再通过后台首发。可使用 Cloudflare Access 保护管理入口；若同时保护 API，需要另配助手的 Access 凭据，本版脚本仅发送 Go 管理令牌。

后台采用单管理员令牌和 HttpOnly / SameSite=Strict Cookie，生产使用 HTTPS。API 与草稿预览要求认证，预览 no-store / noindex。构建凭据仍与管理员令牌共用，仅在受信任构建机运行助手。

## 内容、备份与限制

`DATA_DIR/content/` 是专用私有 Git 仓库，日常经后台/API 修改，不放进公开源码库。

| 路径 | 内容 |
| --- | --- |
| `content/index.json` | ID 到草稿、发布版本指针及目标任务 |
| `content/entries/<id>/<revision>.md` | 不可变 Markdown 版本，JSON 格式 YAML frontmatter |
| `media/<sha256>` | 本地图片；仅快照引用的图片进入公开产物 |
| `jobs/<job-id>/` | 固定快照与构建状态 |
| `releases/<job-id>/` | 静态构建产物 |
| `current.json` | 当前实际线上版本 |

首次发布后 kind/slug 固定，标题可改。URL 为 `/posts/<slug>/`、`/photos/<slug>/`、`/projects/<slug>/`。分类和标签有独立页面，不可含 URL 分隔符。草稿修改不影响线上；公开全文索引只含发布快照，私有预览索引需要认证。

“历史版本”恢复为草稿后可重新发布。“导出备份”含内容 Git 历史和图片，不含可重建的 jobs/releases，也不含 BYOK 的 settings 配置。迁移可停服务复制完整 DATA_DIR；从 ZIP 恢复时，停服务、解压到新空目录、恢复属主、启动并重新发布，以重建产物。保留原数据直到新站验证完成。

图片目前按上传尺寸发布，支持 JPEG/PNG/GIF，最大 8 MiB；尚无原图/展示图分离、多尺寸与自动压缩。摄影集点击打开原尺寸图。建议先处理好公开图片再上传。

5 GB 磁盘下需监控 `du -sh /var/lib/unfold/*`。未自动回收产物；停服务后可人工清理不用的 jobs/releases，保留 current.json 指向版本、manifest targetJob 和仍需使用的预览。内容历史与图片先备份再处理。256 MB 尚未实机压测，systemd 的 192 MB 仅是限制。

## 验证与修改位置

```powershell
cd site
npm ci
npm run build
cd ..
$env:UNFOLD_ASTRO_INTEGRATION='1'
go test -count=1 -v ./...
python scripts/verify_worker.py
```

集成测试验证真实 Astro 发布、认证预览、草稿隔离、撤回与失败重试。`verify_worker.py` 创建一次性本机服务，检查队列轮询、构建、回传、全文索引和 Git 备份，不连接线上，需要 npm 网络。

前台 `site/src/`，后台界面 `admin/`，内容与发布服务 `cmd/unfold/`，构建工具 `scripts/`。首页简介在 `site/src/pages/index.astro`，关于页在 `about.astro`，全站样式在 `site/src/styles/global.css`。Go 与 Astro 共享内容协议，english 翻译字段可选，兼容旧数据。中文和英文同时构建，媒体在两种语言间共享。自定义 BYOK 支持一键翻译和自然语言生成项目标签；书本、邮件和图片衍生留后续扩展。

代码 MIT。个人文章、照片和第三方素材单独授权。源码包不包含管理令牌、真实内容数据或 node_modules。
