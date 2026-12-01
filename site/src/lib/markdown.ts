import {createMarkdownProcessor,unified} from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import mediaBase from './media-base.mjs';
const renderer=createMarkdownProcessor({syntaxHighlight:'shiki',remarkPlugins:[remarkMath],rehypePlugins:[rehypeKatex,mediaBase]});
export async function renderEnglish(body:string){return (await renderer).render(body.replace(/asset:([a-f0-9]{64})/g,'/media/$1'))}
