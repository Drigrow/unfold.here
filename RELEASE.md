# Maintenance: bilingual URLs, publishing reliability and metadata privacy

## Changes — 2026-12-06

- Reconciled the preserved Windows worktree with cc16b27 and continued directly on main.
- Added English tag/project slugs, stable topic matching, collision handling, correct language counterparts and sitemaps, plus permanent redirects for legacy English URLs.
- Added private persisted translation jobs with Markdown protection, progress, failed-part resume and concise gateway errors; original drafts and existing translations are kept on failure.
- Added on-demand Mermaid rendering, an accessible album viewer, categories, portable bilingual Markdown/image export, external image import and responsive image variants with private sanitized high-resolution masters.
- Restricted photo fields to focal length, ISO, aperture, shutter and flash. Scrubbed EXIF/XMP, GPS, camera/lens/device identifiers, comments and thumbnails on upload/import/export/rebuild; preserved GIF animation. Added an explicit existing-media purge command without rewriting article history.
- Replaced personal default descriptions, identity and editor examples with generic defaults and configurable optional author/profile fields.
- Added scoped build credentials, retained-install migration, optional GitHub Actions dispatch and conservative daily artifact retention.

Validation includes real Go/Astro bilingual publication and authenticated previews, English topic/counterpart/sitemap/308 checks, translation failure-and-resume tests, image privacy and GIF tests, export/retention/credential tests, browser checks of routing/Mermaid/editor fields and a 390 px album viewer, Node admin/topic regressions, Python lifecycle/cache tests, clean npm ci and Linux packaging. Production deployment, actual low-memory-host measurement and search-engine recrawling remain target-environment acceptance items; fixtures stay local.

---

# Flat frontend and server lifecycle

## Changes — 2026-12-03

- Added independent Chinese and English labels for tags and projects. AI suggestions prefer existing labels; missing-language hints support manual, per-tag AI or bulk AI completion. Saving preserves the current labels without requesting AI, and single-language tags remain publishable.
- Reconciled worker credential loading and dependency lockfile repairs with the Windows deployment, cache, backup and sticky-layout improvements.
- Cached installed frontend dependencies by package/lockfile, Node/npm version and platform, keeping each publication's source, text and media isolated. Ordinary publications no longer run npm installation. Concurrent cold builds share an installer lock; failed installs never become reusable caches.
- Limited the legacy `npm install` fallback to lockfile synchronization errors and lowered the managed worker's CPU priority with `Nice=10` and `CPUWeight=20`.
- Excluded rebuildable worker caches from server backup archives and their free-space estimates.
- Made the sticky sidebar and anchor navigation reserve the notification banner's measured height, including wrapping and window resizing. Long notifications scroll within a bounded area; mobile content navigation remains collapsible.
- Made new Linux installations install the build runtime and enable the systemd worker by default. External builds are an explicit `--without-worker` option; updates retain the recorded choice.
- Shared Python 3.11+ discovery/bootstrap across lifecycle scripts, used the selected interpreter in the worker unit, and added a worker heartbeat check to setup/update health verification.
- Updated bilingual offline recovery instructions and deployment documentation for existing installations.

Windows snapshot validation: 24 deployment/cache regression tests and 5 editor tests passed. Two real Go/Python/Astro publications reused a dependency cache seeded from the installed development packages, preserving both languages, private drafts, and per-release media isolation without registry access. Real Chrome checks covered desktop banner/sidebar geometry, wrapped notifications, resizing, anchor navigation, and a 390 px mobile layout in dark mode. The deployment heartbeat check also passed against a disposable Go service and a real Python worker. Actual apt installation and systemd execution require a Linux host; this workspace is Windows.

Merged Linux validation: 30 Python tests, 12 admin regression tests, the full Go suite with real bilingual Astro publication/preview integration, shell syntax checks and setup dry-run passed. Two real worker publications passed; the first installed dependencies and the second reused the same installed-package cache. This merged run did not execute production apt/systemd operations or browser visual checks.

## Changes — 2026-12-02

- Refined the flat frontend with system-font typography, a blue accent, clearer article lists, original-ratio photography frames, and shared admin styling. Both language builds remain available.
- Added Linux setup, update and uninstall scripts with dependency preparation, a dedicated service account, systemd startup/restart, private backups and health-check rollback.
- Added explicit own-proxy, direct IP:port and optional managed Caddy modes. Caddy can be enabled later without fetching application code. DNS and firewall rules remain user-managed.
- Added cross-platform Linux server packaging with a precompiled Go binary and an empty bilingual bootstrap site.
- Added authenticated published-only site rebuilds after application updates, retaining private drafts and the current public release until a build succeeds.
- Documented service controls, external and optional local workers, configuration changes, rollback and uninstall in `deploy/README.md`.

Validation: deployment regression tests, bilingual sample/bootstrap builds, Go tests including real Astro publishing/preview integration, `go vet`, and admin regression tests. Actual Linux/systemd/Caddy installation and browser visual inspection were unavailable in this Windows execution environment.

---

# Bilingual publishing and editor update

## Changes — 2026-12-02

- Added Chinese and English interfaces, separate content versions, and combined bilingual builds and publication.
- Merged legacy project entries into writing. Projects now group articles by their first tag; photography uses a separate album list.
- Replaced asset ID and JSON inputs with cover uploads, visual photo ordering, captions, and camera detail fields.
- Added formatting controls, live Markdown previews, clipboard image pasting, drag-and-drop uploads, and automatic page addresses.
- Added configurable OpenAI-compatible BYOK providers, optional JSON output, translation, and natural-language project/tag suggestions. Generated results stay in the draft.
- Kept API keys on the server and excluded provider settings from content backups.
- Added `python scripts/start_local.py` to start the local server and build worker together.

## Validation

- Bilingual static builds passed. Sample page links, asset links, language counterparts, translated Markdown, math rendering, and English full-text indexing were checked.
- Go tests passed, including real Astro publication, bilingual authenticated previews, draft isolation, withdrawal, and failed-build retries.
- Admin regression tests passed for image pasting, language switching during uploads, upload failure cleanup, draft serialization, translation, and tag controls.
- BYOK tests verified credential handling, JSON request/response behavior, tag validation, and backup exclusions with a mock provider. No paid model was called.
- JavaScript and Python syntax checks and `go vet` passed.

Browser control was unavailable, so desktop and mobile visual inspection remains incomplete. No production host was connected and no real personal article was published. The default content directory remains empty.

## Existing foundation

The initial blog provides independent reading pages, a responsive layout, light/dark themes, a table of contents, code highlighting and copying, math, RSS, and sitemaps. Its Go service manages immutable Markdown revisions, private content Git history, local media, fixed snapshots, authenticated previews, release installation, and backups. Publication runs through an external build worker and switches the live pointer only after successful validation.

Historical book prototypes remain under `design/` and are excluded from public output. A previous disposable HTTP workflow verified article creation, queue polling, an npm/Astro build, artifact installation, full-text indexing, and Git backup.

## Remaining work

Image derivatives and private originals, a richer photo viewer, automatic artifact retention, separate build credentials, external CI integration, email entry points, and book effects remain later work. The 256 MB serving target has not been tested on hardware.
