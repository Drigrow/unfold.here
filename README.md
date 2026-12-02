# unfold.here

**English** · [简体中文](README.zh-CN.md)

A bilingual personal blog with an Astro static frontend, a lightweight Go admin service, Markdown content versioned in Git, and local image storage.

Chinese and English pages are built together. Writing includes technical notes and project updates; the Projects page groups articles by their first tag. Photography has its own album view. The editor supports visual photo management, clipboard image uploads, live Markdown previews, and optional BYOK translation and tag suggestions.

Start with the [writing and publishing guide](USAGE.md). Historical book animations are kept under `design/` and are excluded from the public build.

## Requirements

| Environment | Requirements |
| --- | --- |
| Serving host | Compiled Go binary, Git and local disk; choose direct IP:port or a reverse proxy |
| Build machine | Node.js 22.12+, npm, and Python 3.11+ |
| Building the Go service | Go 1.22+ |

The Go service uses only the standard library. Astro builds run on a development computer or CI, keeping Node.js off the serving host. The target is a single-core host with 512 MB RAM and around 5 GB disk; 256 MB operation has not been measured on hardware.

## Local setup

Install the Astro dependencies once with `npm ci` in `site/`. Then, from the repository root:

```sh
python scripts/start_local.py --open
```

The launcher compiles the Go service and starts it alongside the build worker. It chooses an available local port, prints the admin URL and access key, and opens the admin when launched with `--open`. Use `--port 8081` if you want a fixed port. Keep the terminal open; press Ctrl+C to stop both processes.

Sign in at the printed `/admin/` address. The local worker reuses `site/node_modules`, so publishing does not run `npm ci` every time. Run `npm ci` again when the site's dependency lockfile changes. The launcher keeps local credentials and logs under `.runtime/`; content is stored under `data/`.

Create an Article or Photography entry, write its title and text (either single-language or bilingual), and save a draft. Page addresses are generated when left blank. Paste images with Ctrl+V, drop files into the editor or album area, or use the upload buttons; add inline captions with `![alt](asset:... "caption")`. Albums extract EXIF metadata in the browser and provide visual ordering, captions, camera details, and cover selection. The project field becomes the first tag; additional tags are comma-separated.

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

The build worker polls every five seconds, processes one task at a time, installs locked npm dependencies in an isolated copy, builds both languages, and uploads a release ZIP. The Go service validates and installs the artifact, then switches the live release pointer. A failed build keeps the previous release online and can be retried from the admin. Pending jobs remain queued while the worker is offline.

Run exactly one worker per site. Duplicate workers are prevented on the same computer. Temporary builds require npm registry access; the npm download cache is reused.

```sh
python scripts/build_worker.py --server https://unfold.here
```

Set `ADMIN_TOKEN` to the server's token and `SITE_URL=https://unfold.here` in the worker environment. Use `--once` to process the current queue and exit, or run a specific job:

```sh
python scripts/build_runner.py --server https://unfold.here --job JOB_ID
```

Workers can run on a development computer, another server, or CI. No external CI account or repository is configured by this project.

## BYOK AI tools

Open AI settings in the admin and add an OpenAI-compatible provider with a base URL, model ID, and your API key. Multiple provider configurations are supported. Enable JSON output when the model supports it; disable it if the provider rejects `response_format`.

The translation button fills the other language's title, summary, body, and tags. Tag suggestions use the current text and an optional natural-language instruction; the first suggestion becomes the project. Results stay in the draft for review and are never saved or published automatically.

Keys are stored only in `DATA_DIR/settings/ai.json`, are not returned to the browser, and are excluded from content Git history and content backup ZIPs. Restore AI settings separately after restoring a content-only backup. Text is sent to the selected provider only when an AI action is requested.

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

The default uses an external build worker to keep the server lightweight. Add `--with-worker` on a build-capable host to install Node and run the worker under systemd. A prebuilt server bundle includes an empty bilingual homepage; private content is never bundled.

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

Monitor disk use with `du -sh /var/lib/unfold/*`. Releases and jobs are not garbage-collected automatically. With the service stopped, remove unused artifacts while keeping the live release, the manifest's target job, and previews still in use. Back up content and images before changing their retention. The systemd 192 MB limit is a constraint, not a measured memory guarantee.

## Validation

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
