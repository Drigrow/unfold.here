# unfold.here

**English** · [简体中文](README.zh-CN.md)

A bilingual personal blog with an Astro static frontend, a lightweight Go admin service, Markdown content versioned in Git, and local image storage.

Chinese and English pages are built together. Writing includes technical notes and project updates; the Projects page groups articles by their first tag. Photography has its own album view. The editor supports visual photo management, clipboard image uploads, live Markdown previews, and optional BYOK translation and tag suggestions.

Start with the [writing and publishing guide](USAGE.md). Planned improvements are tracked in [TODO.md](TODO.md). Historical book animations are kept under `design/` and are excluded from the public build.

## Requirements

| Environment | Requirements |
| --- | --- |
| Serving host | Compiled Go binary, Git and local disk; choose direct IP:port or a reverse proxy |
| Build runtime (on the server by default, or on a separate computer) | Node.js 22.12+, npm, and Python 3.11+ |
| Building the Go service | Go 1.22+ |

The Go service and Python build scripts use only their standard libraries. Linux setup installs the build runtime and runs Astro builds on the server by default. For a small serving host, choose `--without-worker` and build on a separate computer or CI. The serving target is a single-core host with 512 MB RAM and around 5 GB disk; 256 MB operation has not been measured on hardware.

## Local setup

Install the Astro dependencies once with `npm ci` in `site/`. Then, from the repository root:

```sh
python scripts/start_local.py --open
```

The launcher compiles the Go service and starts it alongside the build worker. It chooses an available local port, prints the admin URL and access key, and opens the admin when launched with `--open`. Use `--port 8081` if you want a fixed port. Keep the terminal open; press Ctrl+C to stop both processes.

Sign in at the printed `/admin/` address. The local worker reuses `site/node_modules`, so publishing does not run `npm ci` every time. Run `npm ci` again when the site's dependency lockfile changes. The launcher keeps local credentials and logs under `.runtime/`; content is stored under `data/`.

Create an Article or Photography entry, write its title and text (either single-language or bilingual), and save a draft. Page addresses are generated when left blank. Paste images with Ctrl+V, drop files into the editor or album area, or use the upload buttons; add inline captions with `![alt](asset:... "caption")`. Albums extract the permitted five camera settings in the browser and provide visual ordering, captions, and cover selection. The project field becomes the first tag; additional tags are comma-separated.

Use the editor's Chinese and English tabs for two versions of the same entry. A missing translation falls back to the available language with a clear notice on the public page. UI language can be changed independently.

Preview the full page, wait for the preview link, then publish. Publication is complete when the progress panel reports that the release is live. Until the first release is installed, the public homepage returns HTTP 503 while the admin remains available.

## Frontend development and sample preview

```sh
cd site
npm ci
npm run dev
```

The default `content/published/` directory is empty so sample content cannot be published accidentally. To develop with samples, set `CONTENT_SNAPSHOT=../examples/published`. The old `r3g.md` is an unfinished writing outline; `reading-check.md` is a typography fixture.

For a complete bilingual static sample, run this in PowerShell:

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

Open `http://127.0.0.1:4322/` or `/en/`. Generated `preview/` files are not tracked in Git. Release ZIPs may include them, in which case only the final Python command is needed. The static sample is for browsing only. Use `scripts/start_local.py` for editing and publishing. Sample entries are never imported into the private content repository.

The homepage introduction is in `site/src/pages/index.astro`, the about page is in `site/src/pages/about.astro`, and shared styles are in `site/src/styles/global.css`. After changing the admin Markdown renderer, rebuild its checked-in browser bundle with `npm run build:admin` from `site/`.

## Publishing architecture

The private content Git repository is the authoritative source. Saving creates an immutable Markdown revision and updates its draft pointer. Publishing selects a revision and creates a fixed snapshot; later draft edits cannot change it.

The build worker polls every five seconds, processes one task at a time, reuses installed frontend dependencies, builds both languages, and uploads a release ZIP. Dependencies are installed once per package manifest, lockfile, Node/npm version and platform. Each publication still uses a fresh source/content/media workspace. The Go service validates and installs the artifact, then switches the live release pointer. A failed build keeps the previous release online and can be retried from the admin. Pending jobs remain queued while the worker is offline.

Run exactly one worker per site. Duplicate workers are prevented on the same computer. npm registry access is required for the first dependency installation or after dependencies/toolchains change; ordinary article and photo updates reuse the installed packages. The managed worker stores them under `DATA_DIR/worker-cache/builds` and runs at a lower CPU priority than the serving process. External workers default to `~/.cache/unfold`; set `UNFOLD_BUILD_CACHE` to choose another cache directory. Stop the worker before removing its dependency cache to reclaim disk space; the next build reinstalls it.

```sh
export BUILD_TOKEN='replace-with-the-scoped-build-key'
export SITE_URL=https://unfold.here
python3 scripts/build_worker.py --server https://unfold.here
```

Replace the key placeholder with the server's access key. On Windows, use PowerShell's `$env:BUILD_TOKEN` and `$env:SITE_URL`, and `python` instead of `python3`. On a managed server, enable persistent automatic builds with `sudo bash /opt/unfold/current/update.sh --configure-only --with-worker`; this installs Node and loads the existing credentials. Manual workers automatically read `/etc/unfold/unfold.env` for the matching site or local service; use `--env-file PATH` for a custom configuration. Explicit environment values take precedence. Use `--once` to process the current queue and exit, or run a specific job:

```sh
python scripts/build_runner.py --server https://unfold.here --job JOB_ID
```

Workers can run on a development computer, another server, or CI. No external CI account or repository is configured by this project.

## BYOK AI tools

Open AI settings in the admin and add an OpenAI-compatible provider with a base URL, model ID, and your API key. Multiple provider configurations are supported. Enable JSON output when the model supports it; disable it if the provider rejects `response_format`.

Each tag has independent Chinese and English labels under Tag languages. Missing labels are marked in the admin; fill them manually, use the per-tag AI button, or complete all missing labels with AI. Saving keeps the current labels without making an AI request. Public pages use their own language when available and otherwise show the existing label. Tag suggestions prefer relevant existing projects and tags and can also reference article text when written.

The translation button fills the other language's title, summary and body. Tag suggestions use the current text and an optional natural-language instruction; the first suggestion becomes the project. Results stay in the draft for review and are never saved or published automatically.

Keys are stored only in `DATA_DIR/settings/ai.json`, are not returned to the browser, and are excluded from content Git history and content backup ZIPs. Restore AI settings separately after restoring a content-only backup. Article text or tag labels are sent only when the corresponding AI button is clicked.

## Linux deployment

Start with the [server deployment guide](deploy/README.md), including environment preparation, prebuilt bundles, systemd services, updates, rollback, backups, and uninstall.

```sh
sudo bash setup.sh
```

Setup asks whether to use your own reverse proxy or expose an IP:port. Automatic Caddy and domain configuration is optional and defaults to No. It can also be enabled later with `update.sh --configure-only --mode caddy --domain blog.example.com`. DNS and firewall settings stay under your control.

For noninteractive installation, choose one:

```sh
sudo bash setup.sh --mode proxy --origin https://blog.example.com
sudo bash setup.sh --mode direct --origin http://203.0.113.10:8080
sudo bash setup.sh --mode caddy --domain blog.example.com
```

Setup automatically prepares Python 3.11+, installs Node LTS, and enables the build worker under systemd, including boot startup and restart on failure. It checks for a real worker heartbeat before reporting success. Python uses the standard library, so no pip packages or virtual environment are needed. For a separate build computer, explicitly select `--without-worker`. A prebuilt server bundle includes an empty bilingual homepage; private content is never bundled.

Updates preserve the installation's existing worker choice. To enable automatic builds on an older installation, run `sudo bash /opt/unfold/current/update.sh --configure-only --with-worker`. This installs Node if needed, writes the worker service, starts it, and lets queued publications continue.

```sh
sudo systemctl start unfold
sudo systemctl stop unfold
sudo systemctl restart unfold
sudo systemctl status unfold --no-pager
sudo journalctl -u unfold -f
sudo bash /opt/unfold/current/update.sh
sudo bash /opt/unfold/current/uninstall.sh
```

Runtime configuration lives in `/etc/unfold/unfold.env`. The admin uses a single access token and an HttpOnly, SameSite=Strict session cookie. API routes and draft previews require authentication. Build credentials share the admin token, so run workers on a trusted computer. When using Cloudflare or another cache, bypass `/api/*`, `/admin/*`, and `/preview/*` and preserve public HTML revalidation. An Access-protected API requires additional worker authentication beyond the supplied admin token.

## Data and backups

`DATA_DIR/content/` is a dedicated private Git repository. Modify it through the admin or API and keep it out of the public source repository.

| Path under `DATA_DIR` | Purpose |
| --- | --- |
| `content/index.json` | Draft and publication revision pointers, plus the target build job |
| `content/entries/<id>/<revision>.md` | Immutable Markdown with JSON-formatted YAML frontmatter |
| `media/<sha256>` | Uploaded images; only snapshot references enter public releases |
| `jobs/<job-id>/` | Fixed snapshots and build status |
| `releases/<job-id>/` | Installed static artifacts |
| `current.json` | The actual live release pointer |
| `settings/ai.json` | Private BYOK provider configuration |
| `settings/site.json` | Site description and social sharing card image configuration |

Entry type and slug are fixed after the first publication; titles remain editable. New writing uses `/posts/<slug>/`, albums use `/photos/<slug>/`, and legacy project URLs remain accessible. Project groups use `/projects/topic/<first-tag>/`. English pages live under `/en/`, with shared media. Public search indexes contain only the selected published snapshot; preview indexes require authentication. Static JSON content endpoints (`/content/site.json`, `/content/entries.json`, and `/content/entries/<section>/<slug>.json`) decouple site content from Astro templates for future UI redesigns.

Revision history restores an earlier version as a draft, which can then be published explicitly. Content backups include Git history and media, excluding rebuildable jobs/releases and private AI settings. For a full migration, stop the service and copy `DATA_DIR`. To restore a content ZIP, unpack it into a new empty data directory, restore ownership, start the service, and republish to rebuild artifacts. Keep the original directory until the restored site is verified.

The admin extracts EXIF metadata from photos in the browser and converts JPEG/PNG/WebP images to WebP before upload (targeting `< 1 MiB` by default, or `< 4 MiB` when the high-res option is checked; animated GIFs are preserved). The server accepts JPEG, PNG, GIF, and WebP uploads up to 20 MiB. Album images link to their full uploaded versions.

Monitor disk use with `du -sh /var/lib/unfold/*`. Daily artifact retention is described below. Immutable content history and backups remain explicit owner-managed data. The systemd 192 MB limit is a constraint, not a measured memory guarantee.



## Maintenance update

Default authorship, descriptions and editor examples are generic. Configure the optional author name/profile under Site & sharing card.

English tag/project archives use English slugs, such as `/en/tags/network/`, with matching language links, canonical/hreflang and sitemaps. The Go service returns HTTP 308 for old English paths containing Chinese topic keys; static exports include canonical, noindex redirect pages. Missing translations retain their available label and receive an ASCII fallback URL. Colliding names remain separate topics.

Article translations run as private persisted background jobs. Progress is polled separately. Retrying the same source resumes failed parts; code fences, inline code, formulas, image references and URLs are protected. Complete results fill the draft without saving or publishing it. Provider keys are not stored in job records. Gateway HTML is replaced by an actionable bilingual error.

Uploads/imports strip EXIF, XMP, GPS, camera/lens IDs, comments and embedded thumbnails. Only focal length, ISO, aperture, shutter and flash are retained as separate photo fields. GIF timing/looping is preserved. Sanitized high-resolution masters remain private; public builds include only display images and responsive variants. Historical media are scrubbed during rebuild. After backing up, purge existing stored/built files with:

```sh
sudo -u unfold env DATA_DIR=/var/lib/unfold /opt/unfold/current/bin/unfold --purge-metadata
```

Then rebuild published content to remove legacy gallery fields and install the new routes. This does not rewrite immutable article Git history or remote/CDN copies.

Export article and images creates bilingual Markdown with working relative image paths. Import external images downloads inline Markdown images in place, without forwarding credentials, and rejects private-network destinations. Categories are editable and browsable. Albums have a keyboard-accessible fullscreen viewer; Mermaid loads on demand.

Daily retention protects the current public release, target/queued jobs, recent builds, and at least the latest five successful publications. Artifacts older than RETAIN_DAYS (default 7) and unsaved/unreferenced media past that grace period can be removed. Every immutable article revision and its referenced assets is retained. RETAIN_RELEASES defaults to 5, with a minimum of 2.

External builders use BUILD_TOKEN, generated on setup and added during updates without changing the admin key. It permits build jobs, snapshots, artifact/failure uploads and heartbeats, while denying content administration, backups, previews and AI settings. ADMIN_TOKEN remains a legacy fallback. See the deployment guide for the optional GitHub Actions workflow.

## Validation

```powershell
cd site
npm ci
npm run build
cd ..
$env:UNFOLD_ASTRO_INTEGRATION='1'
go test -count=1 -v ./...
node --test tests/*.test.cjs
python scripts/verify_worker.py
```

Go integration tests build real Astro artifacts and cover bilingual publication, authenticated previews, draft isolation, withdrawal, and failed-build retries. Admin regression tests cover clipboard uploads, language switching during uploads, failure cleanup, draft serialization, and AI controls. BYOK tests use a mock provider rather than a paid model.

`verify_worker.py` starts a disposable local service and checks queue polling, a real npm/Astro build, artifact upload, full-text indexing, and Git backup. It does not connect to the production site and requires npm network access.

## Source layout and license

| Directory | Responsibility |
| --- | --- |
| `site/src/` | Public frontend, decoupled content API (`content-api.ts`), and JSON endpoints |
| `admin/` | Bilingual editing interface and generated Markdown preview bundle |
| `cmd/unfold/` | Content operations, Git storage, authentication, AI adapters, and publication |
| `scripts/` | Build worker, local launcher, packaging, and verification |
| `design/` | Historical book prototypes, excluded from public output |

The optional `english` field preserves compatibility with older content. Book effects, email entry points, and image derivatives remain later work.

Code is licensed under MIT. Personal writing and photographs are distributed under CC BY-NC-SA 4.0 unless otherwise noted. Runtime data, access tokens, and `node_modules` are excluded from the source repository.
