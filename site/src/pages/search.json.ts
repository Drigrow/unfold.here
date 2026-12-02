import { entries, link, lang } from '../lib/content';

function stripMarkdownForSearch(raw: string) {
  const imageNames: string[] = [];
  const withoutImages = (raw || '').replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => {
    if (alt && alt.trim()) imageNames.push(alt.trim());
    return ' ';
  });
  const plainBody = withoutImages
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s<>)]+/g, ' ')
    .replace(/(?:asset:|\/media\/)[a-f0-9]{64}/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { plainBody, imageNames };
}

export async function GET() {
  const all = await entries();
  return Response.json(
    all.map((e) => {
      const rawBody =
        lang === 'en'
          ? e.data.english?.body || e.body || ''
          : e.body || e.data.english?.body || '';
      const { plainBody, imageNames } = stripMarkdownForSearch(rawBody);
      const galleryText = (e.data.gallery || [])
        .flatMap((p) => {
          const cap = lang === 'en' ? p.captionEn || p.caption : p.caption;
          const alt = lang === 'en' ? p.altEn || p.alt : p.alt;
          return [cap, alt].filter((v): v is string => typeof v === 'string' && v.trim() !== '');
        });
      return {
        title: e.data.title,
        summary: e.data.summary,
        tags: [...new Set([...e.data.tags, ...(e.data.english?.tags || []), ...(e.data.tagLabels || []).flatMap(tag => [tag.zh, tag.en])].filter(Boolean))],
        url: link(e),
        body: plainBody,
        imageText: [...imageNames, ...galleryText].join(' '),
      };
    }),
  );
}
