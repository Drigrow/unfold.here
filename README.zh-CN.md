# unfold.here

[English](README.md) · **简体中文**

一个基于 Astro 静态前台、轻量 Go 单作者后台、Git 内容版本控制与本地图片存储的双语个人博客。

中文与英文页面一同构建发布。写作内容涵盖技术笔记与项目进展，「项目」页会按第一枚标签自动归组文章；「摄影」提供独立的相册视图。后台支持可视化照片管理、剪贴板/拖放图片上传、浏览器端 EXIF 提取与 WebP 压缩、实时 Markdown 预览，以及可选的 BYOK 翻译和标签建议。

日常写作与发布说明见 [写作与发布指南](USAGE.zh-CN.md)。历史书本原型保留在 `design/`，不参与公开构建。

## 运行环境要求

| 环境 | 要求 |
| --- | --- |
| 服务主机 | 编译后的 Go 二进制、Git 与本地磁盘；可选反代或直接暴露 IP:端口 |
| 构建机 | Node.js 22.12+、npm 与 Python 3.11+ |
| 编译 Go 服务 | Go 1.22+ |

Go 服务端和 Python 构建脚本均仅依赖标准库。Linux 安装默认配齐构建环境并在服务器执行 Astro 构建；小内存服务主机可显式选择 `--without-worker`，由其他电脑或 CI 构建。服务进程的目标运行环境为单核 512 MB 内存与约 5 GB 磁盘；256 MB 内存尚未做实机压测。

## 本地启动与使用

先在 `site/` 中运行一次 `npm ci` 安装前台依赖，再回到仓库根目录执行：

```sh
python scripts/start_local.py --open
```

启动脚本会编译 Go 服务端并同时拉起构建助手，自动选择一个空闲本地端口，打印后台地址与访问密钥，并在使用 `--open` 时自动打开浏览器。若需固定端口，可加上 `--port 8081`。请保持终端开启，按 Ctrl+C 停止全部进程。

使用终端打印的 `/admin/` 地址登录。本地构建助手会复用 `site/node_modules`，因此每次发布无需重新运行 `npm ci`；仅在站点依赖锁文件变化时再重新执行 `npm ci`。启动器将本地凭据与日志保存在 `.runtime/`，内容保存在 `data/`。

在后台创建「文章」或「摄影」内容，填写标题和正文（支持仅填中文或仅填英文的单语发布）并保存草稿；网址留空会自动生成。支持 Ctrl+V 粘贴截图、拖放图片或点击按钮插入图片，也支持 `![描述](asset:... "图注")` 为正文图片添加图注。相册支持可视化排序、图注、可选拍摄参数（自动提取 EXIF）与封面选择。所属项目对应第一个标签，其余标签用逗号分隔。

编辑器的「中文 / English」标签页用于编辑同一条目的双语版本；缺少另一语言翻译时，对应站点会自动回退显示原文并给出提示。后台界面语言可在右上角独立切换。

点击「生成网页预览」等待预览链接就绪后检查排版，再点击「发布」。当状态面板显示线上版本已更新时即发布完成。首次发布成功前，公开首页返回 HTTP 503，后台仍可正常访问。

## 前台开发与静态样例预览

```sh
cd site
npm ci
npm run dev
```

默认的 `content/published/` 目录为空，避免示例内容误上线。若需带样例开发，请设置 `CONTENT_SNAPSHOT=../examples/published`。旧文件 `r3g.md` 为未完成的写作提纲，`reading-check.md` 为排版测试样例。

如需在 PowerShell 中构建完整的双语静态样例并预览：

```powershell
cd site
npm ci
$env:CONTENT_SNAPSHOT='../examples/published'
$env:BUILD_OUTPUT='../preview'
npm run build
Remove-Item Env:CONTENT_SNAPSHOT
Remove-Item Env:BUILD_OUTPUT
cd ..
python scripts/preview.py
```

随后打开 `http://127.0.0.1:4322/` 或 `/en/`。生成的 `preview/` 不会被 Git 跟踪；交付压缩包可附带该目录，此时只需执行最后的 Python 预览命令即可。静态样例仅作浏览，编辑与发布请使用 `scripts/start_local.py`。样例条目绝不会自动导入私有内容仓库。

首页介绍位于 `site/src/pages/index.astro`，关于页位于 `site/src/pages/about.astro`，全站样式位于 `site/src/styles/global.css`。若修改了后台 Markdown 渲染器，请在 `site/` 中运行 `npm run build:admin` 重新打包内置脚本。

## 发布架构

私有内容 Git 仓库是唯一权威数据源。保存草稿会生成不可变的 Markdown 版本并更新草稿指针；发布则会选定版本并生成固定快照，后续草稿修改不会影响已发布内容。

构建助手每 5 秒轮询队列，一次处理一个任务，复用已安装的前台依赖、同时构建中英文站点并上传发布 ZIP。依赖按 package.json、锁文件、Node/npm 版本和平台缓存，每组只安装一次。每次发布的源码、文章和照片仍使用全新的隔离工作目录。Go 服务端校验并安装产物，然后切换线上发布指针。构建失败会保留旧版本在线，并可在后台重试。构建助手离线时，任务会留在队列中等待恢复。

每个站点只运行一个构建助手（同机有重复启动保护）。首次安装依赖或依赖、工具链变更时需要访问 npm 源；普通文章、照片更新直接复用已安装的包。systemd 托管的构建助手将缓存放在 `DATA_DIR/worker-cache/builds`，并以低于服务进程的 CPU 优先级运行。外置构建默认使用 `~/.cache/unfold`，可通过 `UNFOLD_BUILD_CACHE` 更改路径。需要释放磁盘时，先停止构建助手再删除其依赖缓存，下次构建会自动重新安装。

```sh
export ADMIN_TOKEN='替换为服务器后台访问密钥'
export SITE_URL=https://unfold.here
python3 scripts/build_worker.py --server https://unfold.here
```

请将密钥占位文字替换为服务器后台访问密钥。Windows 请使用 PowerShell 的 `$env:ADMIN_TOKEN`、`$env:SITE_URL`，并将 `python3` 改为 `python`。在已安装的服务器上，执行 `sudo bash /opt/unfold/current/update.sh --configure-only --with-worker` 即可自动安装 Node、读取已有凭证并启用常驻构建。手动启动时会为匹配的站点或本地服务自动读取 `/etc/unfold/unfold.env`；自定义配置可用 `--env-file PATH` 指定，已设置的环境变量优先。可用 `--once` 处理完当前队列后退出，或直接处理指定任务：

```sh
python scripts/build_runner.py --server https://unfold.here --job JOB_ID
```

构建助手可运行在开发电脑、另一台服务器或 CI 上；本项目未预置任何外部 CI 账号或仓库绑定。

## BYOK AI 工具

在后台左侧打开「AI / BYOK 设置」，添加任意 OpenAI 兼容服务商（填写 Base URL、模型 ID 与 API Key），支持保存多组配置。模型支持 JSON 输出时请开启开关；若服务商报错不支持 `response_format`，关闭后重试即可。

每个标签在「标签语言」中分别填写中文和英文，缺少译名时会在后台提示。可人工填写、逐个点击 AI 补全，或一次补全全部缺失译名。保存仅保留当前填写状态，不会请求 AI；前台优先显示当前语言，缺少时显示已有的单语名称。AI 标签建议优先复用相关的已有项目和标签，文章已填写时也会参考文章内容。

翻译按钮会填充另一语言的标题、简介和正文；标签建议按钮会根据当前正文与可选自然语言要求填写建议，第一个标签将作为所属项目。结果仅填入草稿供审阅，绝不会自动保存或发布。

密钥仅保存在服务端的 `DATA_DIR/settings/ai.json`，不会下发到浏览器，也不进入内容 Git 历史或内容备份 ZIP。从纯内容备份恢复后需重新配置 AI 服务。点击对应的 AI 按钮时才会发送文章文本或标签。

## Linux 部署

完整服务器部署指南见 [deploy/README.md](deploy/README.md)（英文），包含环境准备、预构建安装包、systemd 服务、升级、回滚、备份与卸载。

```sh
sudo bash setup.sh
```

安装脚本会先询问使用自备反向代理还是直接暴露 IP:端口；自动配置 Caddy 与域名为可选项，默认不启用，之后也可通过 `update.sh --configure-only --mode caddy --domain blog.example.com` 单独开启。DNS 与防火墙始终由你自主控制。

非交互式安装可任选其一：

```sh
sudo bash setup.sh --mode proxy --origin https://blog.example.com
sudo bash setup.sh --mode direct --origin http://203.0.113.10:8080
sudo bash setup.sh --mode caddy --domain blog.example.com
```

安装默认自动准备 Python 3.11+ 和 Node LTS，并由 systemd 启动、保活构建助手，设置开机启动。脚本会等到后台收到真实心跳才确认成功。Python 脚本仅使用标准库，无需 pip 包或虚拟环境。需要外置构建时显式选择 `--without-worker`。预构建服务端包内置空白双语首页，绝不包含私有内容。

更新会保留原有的构建方式。旧安装可运行 `sudo bash /opt/unfold/current/update.sh --configure-only --with-worker`，自动安装所需 Node、配置并启动构建服务，继续处理排队中的发布任务。

```sh
sudo systemctl start unfold
sudo systemctl stop unfold
sudo systemctl restart unfold
sudo systemctl status unfold --no-pager
sudo journalctl -u unfold -f
sudo bash /opt/unfold/current/update.sh
sudo bash /opt/unfold/current/uninstall.sh
```

运行时配置位于 `/etc/unfold/unfold.env`。后台采用单一访问密钥与 `HttpOnly`、`SameSite=Strict` 会话 Cookie；所有 `/api/` 与 `/preview/` 路由均要求认证并带有 `X-Robots-Tag: noindex, nofollow`。构建凭据共用访问密钥，请仅在可信机器上运行构建助手。使用 Cloudflare 等缓存时请绕过 `/api/*`、`/admin/*` 与 `/preview/*`，并保留公开 HTML 的再验证；若前面还有 Access 保护，需额外为构建助手提供鉴权方式。

## 数据与备份

`DATA_DIR/content/` 是独立的私有 Git 仓库，日常请通过后台或 API 修改，不要放进公开源码仓库。

| `DATA_DIR` 下路径 | 用途 |
| --- | --- |
| `content/index.json` | 草稿与发布版本指针，以及目标构建任务 |
| `content/entries/<id>/<revision>.md` | 不可变 Markdown 版本（JSON 格式 YAML frontmatter） |
| `media/<sha256>` | 上传的图片；仅被快照引用的媒体才会进入公开产物 |
| `jobs/<job-id>/` | 固定构建快照与任务状态 |
| `releases/<job-id>/` | 已安装的静态构建产物 |
| `current.json` | 当前实际线上生效的版本指针 |
| `settings/ai.json` | 私有 BYOK 服务商配置 |
| `settings/site.json` | 站点表述与社交分享卡片图片配置 |

文章类型与网址 slug 在首次发布后固定，标题仍可随时编辑。文章使用 `/posts/<slug>/`，相册使用 `/photos/<slug>/`，旧项目 URL 保持可访问；项目分组位于 `/projects/topic/<first-tag>/`。英文页面位于 `/en/` 下，媒体文件双语共享。公开搜索索引只包含当前发布快照（默认不索引图片哈希/名称，可在搜索页勾选），预览索引需要认证。构建时同步生成解耦后的静态 JSON 接口（`/content/site.json`、`/content/entries.json`、`/content/entries/<section>/<slug>.json`），便于后续大幅重构前端 UI。

「修改历史」可将早期版本恢复为草稿，确认后再显式发布。「下载完整备份」包含内容 Git 历史与媒体文件，不含可重建的 `jobs`/`releases` 与私有 `settings`。整机迁移请先停服务再复制完整 `DATA_DIR`；从备份 ZIP 恢复时，请解压到新的空数据目录、修复文件属主、启动服务并重新发布以重建静态产物，并在验证无误前保留原目录。

后台会在浏览器端提取照片 EXIF 元数据，并将 JPEG / PNG / WebP 图片转换为 WebP 压缩上传（默认目标 `< 1 MiB`，勾选「高清大图」后为 `< 4 MiB`；GIF 动图保持原格式）。服务端接收 JPEG、PNG、GIF 与 WebP 上传（上限 20 MiB）。相册页面点击图片可查看上传后的大图。

请通过 `du -sh /var/lib/unfold/*` 关注磁盘占用。旧产物与任务不会自动垃圾回收；停服务后可手动清理无用产物，但务必保留 `current.json` 指向的线上版本、`manifest` 中的 `targetJob` 以及仍在使用的预览。调整保留策略前请先备份。systemd 中的 192 MB 是资源限制，并非实测内存保证。

## 测试与验证

```powershell
cd site
npm ci
npm run build
cd ..
$env:UNFOLD_ASTRO_INTEGRATION='1'
go test -count=1 -v ./...
node --test tests/admin.test.cjs
python scripts/verify_worker.py
```

Go 集成测试会执行真实的 Astro 构建，覆盖双语发布、认证预览、草稿隔离、撤回与失败重试；后台回归测试覆盖剪贴板上传、上传期间切换语言、失败清理、草稿序列化与 AI 控件（BYOK 测试使用本地 Mock 服务，不消耗真实额度）。

`verify_worker.py` 会启动一个一次性本地服务，检验队列轮询、真实 npm/Astro 构建、产物回传、全文索引与 Git 备份，不连接生产环境，运行需要 npm 网络访问权限。

## 源码结构与许可协议

| 目录 | 职责 |
| --- | --- |
| `site/src/` | 公开前端页面、内容解耦接口（`content-api.ts`）与静态 JSON 端点 |
| `admin/` | 双语后台管理界面与内置 Markdown 预览脚本 |
| `cmd/unfold/` | 内容管理、Git 存储、鉴权、AI 适配与发布服务 |
| `scripts/` | 构建助手、本地启动器、服务端打包与验证脚本 |
| `design/` | 历史书本原型，不参与公开站点输出 |

可选的 `english` 字段兼容历史内容。书本动效、邮件订阅入口与多尺寸图片衍生留待后续版本。

源码基于 **MIT** 协议开源；个人文章与摄影作品除非另有说明，均采用 **CC BY-NC-SA 4.0** 协议发布。运行时数据、访问密钥与 `node_modules` 均排除在源码仓库之外。


## 维护更新

英文标签／项目使用英文 slug，语言切换、canonical/hreflang 与 sitemap 对应正确地址，旧英文中文路径返回 308。翻译改为有进度、可失败续传的私有后台任务，保留代码、公式、链接及图片引用，全部完成后才填入草稿。网关 HTML 不再直接显示。

图片清除 EXIF/XMP、定位、相机及镜头标识、注释和内嵌缩略图。拍摄信息只保留焦距、ISO、光圈、快门与闪光灯，GIF 动画保留。高清母版清理后私有保存，展示图生成响应式尺寸。已有媒体在重建时清理；也可先备份，再运行 `sudo -u unfold env DATA_DIR=/var/lib/unfold /opt/unfold/current/bin/unfold --purge-metadata`，随后重建网站。此操作不重写内容 Git 历史或远端/CDN 副本。

后台支持分类、包含相对图片路径的中英文 Markdown 导出、外链图片原位置导入；相册支持缩略图、方向键和全屏。默认作者、描述和示例为通用内容，个人信息需要显式配置。新增独立 BUILD_TOKEN、可选外部 CI 与产物保留管理。推送源码不会自动部署内容。
