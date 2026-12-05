import { readFileSync } from 'node:fs';
import { getCollection, type CollectionEntry } from 'astro:content';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import mediaBase from './media-base.mjs';
import { buildTopics } from './topic-routes.mjs';
import { base, rootBase, lang, t, section, kindLabel, date, link, tagName, siteDescription } from './content';

export type SiteLanguage = 'zh' | 'en';
export type EntryKind = 'post' | 'photo' | 'project';
export type EntrySection = 'posts' | 'photos' | 'projects';

export interface ContentTag {
  raw: string;
  name: string;
  url: string;
  isProject: boolean;
}

export interface ContentMedia {
  id: string;
  url: string;
  srcset?: string;
}

export interface ContentPhoto {
  asset: string;
  src: string;
  srcset?: string;
  alt: string;
  caption: string;
  focalLength?: string;
  iso?: string;
  aperture?: string;
  shutter?: string;
  flash?: string;
}

export interface ContentProjectLinks {
  stack: string[];
  source?: string;
  demo?: string;
}

export interface EntrySummary {
  id: string;
  kind: EntryKind;
  kindLabel: string;
  slug: string;
  section: EntrySection;
  url: string;
  contentUrl: string;
  title: string;
  summary: string;
  cover?: ContentMedia;
  tags: ContentTag[];
  project?: string;
  category?: string;
  publishedAt: string;
  updatedAt?: string;
  dateLabel: string;
  photoCount: number;
  hasEnglish: boolean;
}

export interface EntryHeading {
  depth: number;
  slug: string;
  text: string;
}

export interface EntryDetail extends EntrySummary {
  toc: EntryHeading[];
  html: string;
  isFallbackLanguage: boolean;
  gallery: ContentPhoto[];
  projectLinks?: ContentProjectLinks;
  related: EntrySummary[];
}

export interface ProjectGroup {
  raw: string;
  name: string;
  url: string;
  count: number;
  items: EntrySummary[];
  slug: string;
  paths: {zh: string; en: string};
}

export interface TagSummary {
  raw: string;
  name: string;
  url: string;
  count: number;
  slug: string;
  paths: {zh: string; en: string};
}

export interface SiteContentManifest {
  version: 1;
  language: SiteLanguage;
  site: {
    title: string;
    description: string;
    basePath: string;
    rootBasePath: string;
    alternateLanguagePath: string;
    nav: Array<{ id: string; label: string; url: string }>;
  };
  counts: {
    total: number;
    writing: number;
    photos: number;
    projects: number;
  };
  projects: ProjectGroup[];
  tags: TagSummary[];
}

const markdownProcessor = createMarkdownProcessor({
  syntaxHighlight: 'shiki',
  remarkPlugins: [remarkMath],
  rehypePlugins: [rehypeKatex, mediaBase],
});

async function renderMarkdownBody(body: string) {
  const normalized = (body || '').replace(/asset:([a-f0-9]{64})/g, '/media/$1');
  return (await markdownProcessor).render(normalized);
}

let imageVariants: Record<string, Array<{id:string; width:number}>> = {};
try { if(process.env.MEDIA_VARIANTS_PATH) imageVariants=JSON.parse(readFileSync(process.env.MEDIA_VARIANTS_PATH,'utf8')); } catch {}
const imageSrcset = (id:string) => imageVariants[id]?.map(item=>`${rootBase}/media/${item.id} ${item.width}w`).join(', ') || undefined;

function mediaUrl(assetId?: string): ContentMedia | undefined {
  if (!assetId) return undefined;
  return { id:assetId, url:`${rootBase}/media/${assetId}`, srcset:imageSrcset(assetId) };
}

export async function getTopics() {
  return buildTopics(await getCollection('entries'), rootBase);
}

function resolveTags(entry: CollectionEntry<'entries'>, topics: Map<string, any>): ContentTag[] {
  const isWriting = entry.data.kind !== 'photo';
  return (entry.data.tags || []).map((raw, index) => {
    const isProject = index === 0 && isWriting;
    return {
      raw,
      name: topics.get(raw)?.[lang] || topics.get(raw)?.zh || topics.get(raw)?.en || tagName(entry, raw),
      url: topics.get(raw).paths(isProject ? 'projects/topic' : 'tags')[lang],
      isProject,
    };
  });
}

function toSummary(entry: CollectionEntry<'entries'>, topics: Map<string, any>): EntrySummary {
  const d = entry.data;
  const entrySection = section[d.kind];
  const publishedAt = d.publishedAt || d.createdAt;
  const localizedTitle = lang === 'en' ? (d.english?.title || d.title) : (d.title || d.english?.title || '');
  const localizedSummary = lang === 'en' ? (d.english?.summary || d.summary) : (d.summary || d.english?.summary || '');
  const resolvedTags = resolveTags(entry, topics);
  const coverAsset = d.cover || (d.kind === 'photo' ? String(d.gallery?.[0]?.asset || '') : '');

  return {
    id: d.id,
    kind: d.kind,
    kindLabel: kindLabel[d.kind],
    slug: d.slug,
    section: entrySection,
    url: link(entry),
    contentUrl: `${base}/content/entries/${entrySection}/${encodeURIComponent(d.slug)}.json`,
    title: localizedTitle,
    summary: localizedSummary || '',
    cover: mediaUrl(coverAsset || undefined),
    tags: resolvedTags,
    project: d.kind !== 'photo' ? resolvedTags[0]?.name : undefined,
    category: d.category,
    publishedAt,
    updatedAt: d.updatedAt,
    dateLabel: date(publishedAt),
    photoCount: d.gallery?.length || 0,
    hasEnglish: Boolean(d.english?.body || d.english?.title),
  };
}

function sortedRawEntries(raw: CollectionEntry<'entries'>[]) {
  return [...raw].sort((a, b) =>
    (b.data.publishedAt || b.data.createdAt).localeCompare(a.data.publishedAt || a.data.createdAt),
  );
}

/** Return normalized, localized entry summaries ordered newest-first. */
export async function getEntrySummaries(): Promise<EntrySummary[]> {
  const raw = sortedRawEntries(await getCollection('entries'));
  const topics = await getTopics();
  return raw.map(entry => toSummary(entry, topics));
}

/** Return grouped project summaries for writing entries. */
export async function getProjectGroups(): Promise<ProjectGroup[]> {
  const topics = await getTopics();
  const raw = sortedRawEntries(await getCollection('entries')).filter((e) => e.data.kind !== 'photo');
  const map = new Map<string, ProjectGroup>();
  for (const entry of raw) {
    const firstTag = entry.data.tags?.[0];
    if (!firstTag) continue;
    let group = map.get(firstTag);
    if (!group) {
      group = {
        raw: firstTag,
        name: topics.get(firstTag)?.[lang] || topics.get(firstTag)?.zh || topics.get(firstTag)?.en || tagName(entry, firstTag),
        url: topics.get(firstTag).paths('projects/topic')[lang],
        slug: lang === 'en' ? topics.get(firstTag).slug : firstTag,
        paths: topics.get(firstTag).paths('projects/topic'),
        count: 0,
        items: [],
      };
      map.set(firstTag, group);
    }
    group.items.push(toSummary(entry, topics));
    group.count++;
  }
  return [...map.values()];
}

/** Return all tag summaries across published entries. */
export async function getTagSummaries(): Promise<TagSummary[]> {
  const topics = await getTopics();
  const raw = sortedRawEntries(await getCollection('entries'));
  const map = new Map<string, TagSummary>();
  for (const entry of raw) {
    for (const rawTag of entry.data.tags || []) {
      let tag = map.get(rawTag);
      if (!tag) {
        tag = {
          raw: rawTag,
          name: topics.get(rawTag)?.[lang] || topics.get(rawTag)?.zh || topics.get(rawTag)?.en || tagName(entry, rawTag),
          url: topics.get(rawTag).paths('tags')[lang],
          slug: lang === 'en' ? topics.get(rawTag).slug : rawTag,
          paths: topics.get(rawTag).paths('tags'),
          count: 0,
        };
        map.set(rawTag, tag);
      }
      tag.count++;
    }
  }
  return [...map.values()];
}

/** Return full entry detail including rendered HTML, TOC, gallery, and related entries. */
export async function getEntryDetailById(entryId: string): Promise<EntryDetail | null> {
  const topics = await getTopics();
  const raw = sortedRawEntries(await getCollection('entries'));
  const found = raw.find((e) => e.data.id === entryId);
  if (!found) return null;

  const summary = toSummary(found, topics);
  const d = found.data;
  const useEnglishBody = (lang === 'en' && Boolean(d.english?.body)) || (lang === 'zh' && !found.body?.trim() && Boolean(d.english?.body));
  const bodySource = useEnglishBody ? (d.english?.body || '') : (found.body || '');
  const rendered = await renderMarkdownBody(bodySource);

  const photoText = (p: Record<string, unknown>, key: string) =>
    String(lang === 'en' ? (p[`${key}En`] || p[key] || '') : (p[key] || ''));

  const gallery: ContentPhoto[] = (d.gallery || []).map((p) => {
    const asset = String(p.asset || '');
    return {
      asset,
      src: `${rootBase}/media/${asset}`,
      srcset:imageSrcset(asset),
      alt: photoText(p, 'alt') || photoText(p, 'caption'),
      caption: photoText(p, 'caption'),
      ...Object.fromEntries(['focalLength','iso','aperture','shutter','flash'].filter(key => typeof p[key] === 'string').map(key => [key,p[key]])),
    };
  });

  const firstRawTag = d.tags?.[0];
  const related = firstRawTag
    ? raw
        .filter((e) => e.data.id !== d.id && e.data.tags?.[0] === firstRawTag)
        .slice(0, 3)
        .map(entry => toSummary(entry, topics))
    : [];

  return {
    ...summary,
    toc: (rendered.metadata?.headings || []) as EntryHeading[],
    html: rendered.code,
    isFallbackLanguage:
      (lang === 'en' && !d.english?.body && Boolean(found.body?.trim())) ||
      (lang === 'zh' && !found.body?.trim() && Boolean(d.english?.body?.trim())),
    gallery,
    projectLinks: d.project
      ? {
          stack: d.project.stack || [],
          source: d.project.source,
          demo: d.project.demo,
        }
      : undefined,
    related,
  };
}

/** Return the top-level site content manifest for headless/UI-decoupled consumers. */
export async function getSiteContentManifest(): Promise<SiteContentManifest> {
  const [summaries, projects, tags] = await Promise.all([
    getEntrySummaries(),
    getProjectGroups(),
    getTagSummaries(),
  ]);
  const writing = summaries.filter((e) => e.kind !== 'photo');
  const photos = summaries.filter((e) => e.kind === 'photo');

  return {
    version: 1,
    language: lang,
    site: {
      title: 'unfold.here',
      description: siteDescription,
      basePath: `${base}/`,
      rootBasePath: `${rootBase}/`,
      alternateLanguagePath: lang === 'en' ? `${rootBase}/` : `${rootBase}/en/`,
      nav: [
        { id: 'posts', label: t('文章', 'Writing'), url: `${base}/posts/` },
        { id: 'photos', label: t('摄影', 'Photography'), url: `${base}/photos/` },
        { id: 'projects', label: t('项目', 'Projects'), url: `${base}/projects/` },
        { id: 'about', label: t('关于', 'About'), url: `${base}/about/` },
      ],
    },
    counts: {
      total: summaries.length,
      writing: writing.length,
      photos: photos.length,
      projects: projects.length,
    },
    projects,
    tags,
  };
}
