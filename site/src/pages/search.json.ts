import {entries,link,lang} from '../lib/content';
export async function GET(){return Response.json((await entries()).map(e=>({title:e.data.title,summary:e.data.summary,tags:[...e.data.tags,...(e.data.english?.tags||[])],url:link(e),body:lang==='en'?(e.data.english?.body||e.body||''):(e.body||'')})))}
