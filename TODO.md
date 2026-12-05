# Progress and remaining work

## Completed maintenance work

- [x] Reconcile the Windows snapshot with cc16b27, preserve it in a named stash, and continue directly on main.
- [x] English tag/project slugs, collision handling, shared topic identities, language counterparts, canonical/hreflang, public JSON links and sitemaps; HTTP 308 redirects and static fallback pages for legacy English paths.
- [x] Private persisted background translation jobs, protected Markdown, progress, failed-part resume and original-draft preservation; concise bilingual gateway errors.
- [x] On-demand Mermaid diagrams and an accessible photo viewer with thumbnails, keyboard navigation and fullscreen.
- [x] Category editing/navigation; bilingual Markdown and relatively linked image export; external inline-image import in place.
- [x] Sanitized private high-resolution masters and client-generated responsive display variants; public-only media snapshots.
- [x] Strip EXIF/XMP, GPS, camera/lens identifiers, comments and thumbnails. Keep only focal length, ISO, aperture, shutter and flash as structured photo fields. Preserve GIF animations.
- [x] Scrub historical media on rebuild and provide --purge-metadata for existing stored/built copies. Filter old gallery fields in reads, exports and new publications; preserve immutable article history.
- [x] Generic defaults/placeholders and explicitly configured optional author/profile.
- [x] Separate scoped BUILD_TOKEN, managed-install migration and optional GitHub Actions dispatch workflow.
- [x] Daily artifact retention protecting current/target/queued jobs, recent publications and every historical article asset.

## Deployment acceptance

- [ ] Deploy the tested package, back up and purge existing image metadata, and rebuild published content. Source pushes do not deploy content.
- [ ] Confirm production worker/service lifecycle and measure on actual 256/512 MB hardware. A local Go memory target is not that measurement.
- [ ] Confirm independent article indexing after deployment and recrawling; indexing is controlled by the search engine.
- [ ] Publish real photography through the owner's workflow. Test fixtures must stay local.

## Deferred by the original scope decision

- [ ] Natural-language email entry and model-assisted email workflows.
- [ ] Book/3D reading with ordinary-page fallback, desktop/mobile layout, 3–5 bindings, saved/random preferences and position-preserving binding changes.
- [ ] Optional R2 storage; local storage remains the default.

Router experiments inside a published article (throughput, IPv6 relay endpoints, recovery, STUN and reboot persistence) belong to that router project.
