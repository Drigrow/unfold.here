# Writing and publishing

**English** · [简体中文](USAGE.zh-CN.md)


Install dependencies once with `npm ci` in `site/`. From the project root, run `python scripts/start_local.py --open`. It starts the server and build worker, picks an available local port, and opens `/admin/`. Sign in with the access key printed in the terminal. Keep the window open; press Ctrl+C to stop. The static sample preview supports browsing only.

Use the top-right language switch for the interface. The editor’s Chinese and English tabs edit two versions of the same entry. Missing English text is shown with an explicit original-text notice on the English site.

Choose Article for writing and project notes, or Photography for an album. The project field is the first tag; articles are grouped by it automatically. Optional fields can be left blank, including the page address, which is generated for you.

Write plain text, use formatting buttons, paste images with Ctrl+V, or drag images into the editor. The live preview shows the result. Albums have visual photo ordering, captions, optional camera details and cover selection.

In AI settings, add your OpenAI-compatible provider URL, model ID and API key. Enable JSON output if the model supports it. Translate to the other language, or describe what your article is about and generate project/tag suggestions. Results go into the draft for review and are never published automatically. Keys stay on the server and are excluded from content backups.

Save a draft, open the full-page preview, then publish. The progress section distinguishes queued builds, failures and live releases. Chinese and English pages are built and installed together.

## AI provider setup

Open AI settings in the sidebar. Add a name, the OpenAI-compatible base URL (usually ending in `/v1`), a model ID, and your API key. Save and use the provider. You can keep several provider configurations. Saving settings makes no model request.

Enable JSON output when supported; disable it if the provider rejects `response_format`. The translation action fills the other language's title, summary and body. Tag generation uses your current text and optional natural-language guidance; the first tag becomes the project. Existing target text or tags require confirmation before replacement.

Each tag has independent Chinese and English labels under Tag languages. Missing labels are marked in the admin; fill them manually, use the per-tag AI button, or complete all missing labels with AI. Saving keeps the current labels without making an AI request. Public pages use their own language when available and otherwise show the existing label. Tag suggestions prefer relevant existing projects and tags and can also reference article text when written.

Review the generated draft, save it, preview the full page, and publish explicitly. Provider keys are stored in `DATA_DIR/settings/ai.json` and omitted from content backup ZIPs. Reconfigure providers after a content-only restore.

## Photos and page addresses

Choose Photography and add one or several photos. Each photo has a caption, optional accessible description, focal length, ISO, aperture, shutter, and flash fields. Move photos up or down, remove them, or select a cover. Switch the content language to edit the other language's captions.

Page addresses are optional and generated when blank. A custom address uses lowercase letters, numbers, and hyphens; it becomes fixed after the first publication. Source code and demo URLs are optional. Previously published project entries retain their existing URLs and appear in the writing list.

## Publication state

Saving only changes the draft. A preview builds an authenticated copy without changing the public release. Publishing and unpublishing both wait for the build worker; a failed build keeps the previous public release. Retry failed builds in the progress panel. To revert content, restore a revision as a draft and publish it explicitly.


## Maintenance controls

Configure author/profile explicitly; defaults are generic. Categories can be edited and browsed from Writing. Translation shows background progress; retry the same source to resume completed parts. Export article and images provides relatively linked bilingual Markdown. Import external images retains their position; save the draft afterward.

Photo metadata is restricted to focal length, ISO, aperture, shutter and flash. Device/lens/location data are removed. Sanitized masters stay private, with display variants published. Open album images for thumbnails, arrow keys, Escape and optional fullscreen. English tag/project links use English slugs and switch to the same topic in the other language.
