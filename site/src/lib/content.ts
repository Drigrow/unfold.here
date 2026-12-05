import { getCollection } from 'astro:content';
import { readFileSync } from 'node:fs';
export const lang=process.env.SITE_LANGUAGE==='en'?'en':'zh';
export const t=(zh:string,en:string)=>lang==='en'?en:zh;
const defaults={authorName:'Unfold',profileUrl:'',descriptionZh:'文字、摄影与项目记录。',descriptionEn:'Writing, photography and ongoing projects.',socialImageMode:'none',socialImage:''};
let siteCfg=defaults;
try{if(process.env.SITE_SETTINGS_PATH)siteCfg={...defaults,...JSON.parse(readFileSync(process.env.SITE_SETTINGS_PATH,'utf8'))}}catch{}
export const siteDescription=lang==='en'?(siteCfg.descriptionEn||defaults.descriptionEn):(siteCfg.descriptionZh||defaults.descriptionZh);
export const siteSocialImage=siteCfg.socialImageMode==='custom'&&siteCfg.socialImage?siteCfg.socialImage:undefined;
export const section={post:'posts',photo:'photos',project:'projects'} as const;
export const base=import.meta.env.BASE_URL.replace(/\/$/,'');
export const rootBase=lang==='en'?base.replace(/\/en$/,''):base;
export const kindLabel={post:t('文章','Article'),photo:t('摄影','Photography'),project:t('文章','Article')};
export const link=(entry:{data:{kind:keyof typeof section,slug:string}})=>`${base}/${section[entry.data.kind]}/${entry.data.slug}/`;
export const date=(value:string)=>value.slice(0,10);
export const projectLink=(tag:string)=>`${base}/projects/topic/${encodeURIComponent(tag)}/`;
export function tagName(entry:any,tag:string){const labels=entry.data.tagLabels?.find((label:any)=>label.key===tag);if(labels)return labels[lang]||labels[lang==='zh'?'en':'zh']||tag;const index=entry.data.tags.indexOf(tag);return lang==='en'?(entry.data.english?.tags?.[index]||tag):tag}
export async function entries(){const all=await getCollection('entries');return all.map(e=>({...e,data:{...e.data,title:lang==='en'?(e.data.english?.title||e.data.title):(e.data.title||e.data.english?.title||''),summary:lang==='en'?(e.data.english?.summary||e.data.summary):(e.data.summary||e.data.english?.summary||'')}})).sort((a,b)=>(b.data.publishedAt||b.data.createdAt).localeCompare(a.data.publishedAt||a.data.createdAt))}

export const siteAuthor = siteCfg.authorName || 'Unfold';
export const siteProfile = /^https?:\/\//.test(siteCfg.profileUrl || '') ? siteCfg.profileUrl : undefined;
