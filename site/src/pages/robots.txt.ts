import { rootBase } from '../lib/content';

export function GET({ site }: { site: URL }) {
  if (process.env.PREVIEW_BUILD === 'true') {
    return new Response('User-agent: *\nDisallow: /\n', {
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    });
  }
  const text = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /admin/',
    'Disallow: /preview/',
    'Disallow: /content/',
    'Disallow: /en/content/',
    'Disallow: /search.json',
    'Disallow: /en/search.json',
    `Sitemap: ${new URL(`${rootBase}/sitemap.xml`, site)}`,
    `Sitemap: ${new URL(`${rootBase}/en/sitemap.xml`, site)}`,
    '',
  ].join('\n');
  return new Response(text, {
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
  });
}
