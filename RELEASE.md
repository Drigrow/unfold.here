# Flat frontend and server lifecycle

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
