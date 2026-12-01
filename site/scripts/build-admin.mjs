import {build} from 'vite';
import {resolve} from 'node:path';
await build({configFile:false,build:{outDir:resolve('../admin'),emptyOutDir:false,lib:{entry:resolve('src/admin-markdown.ts'),name:'UnfoldMarkdown',formats:['iife'],fileName:()=> 'markdown.js'},minify:true}});
