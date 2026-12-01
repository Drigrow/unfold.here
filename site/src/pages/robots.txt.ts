import {base} from '../lib/content';
export function GET({site}:{site:URL}){const text=process.env.PREVIEW_BUILD==='true'?'User-agent: *\nDisallow: /\n':`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin/\nDisallow: /preview/\nSitemap: ${new URL(`${base}/sitemap.xml`,site)}\n`;return new Response(text,{headers:{'Content-Type':'text/plain;charset=utf-8'}})}
