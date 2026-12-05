import { getEntrySummaries, getProjectGroups, getTagSummaries } from '../lib/content-api';
import { base } from '../lib/content';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function GET({ site }: { site: URL }) {
  const [all, projects, tags] = await Promise.all([
    getEntrySummaries(),
    getProjectGroups(),
    getTagSummaries(),
  ]);

  const urls: Array<{ path: string; lastmod?: string; paths?: {zh: string; en: string} }> = [
    { path: `${base}/` },
    ...['posts', 'photos', 'projects', 'about', 'categories'].map((p) => ({ path: `${base}/${p}/` })),
    ...all.map((e) => ({ path: e.url, lastmod: e.updatedAt || e.publishedAt })),
    ...projects.map((p) => ({ path: p.url, paths: p.paths })),
    ...tags.map((t) => ({ path: t.url, paths: t.paths })),
    ...[...new Set(all.map((e) => e.category).filter(Boolean))].map((c) => ({
      path: `${base}/categories/${encodeURIComponent(c!)}/`,
    })),
  ];

  const body = urls
    .map(
      ({ path, lastmod, paths }) =>
        `<url><loc>${xml(new URL(path, site).href)}</loc>${lastmod ? `<lastmod>${xml(lastmod.slice(0, 10))}</lastmod>` : ''}${paths ? `<xhtml:link rel="alternate" hreflang="zh-CN" href="${xml(new URL(paths.zh, site).href)}"/><xhtml:link rel="alternate" hreflang="en" href="${xml(new URL(paths.en, site).href)}"/>` : ''}</url>`,
    )
    .join('');

  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${body}</urlset>`,
    { headers: { 'Content-Type': 'application/xml;charset=utf-8' } },
  );
}
