import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {readFileSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
const require=createRequire(import.meta.url),manifestPath=require.resolve('astro/package.json');
const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
const cli=resolve(dirname(manifestPath),typeof manifest.bin==='string'?manifest.bin:manifest.bin.astro);
const output=resolve(process.env.BUILD_OUTPUT||'./dist');
const root=(process.env.BASE_PATH||'/').replace(/\/$/,'');
const emptyPublic=resolve('.astro/empty-public');mkdirSync(emptyPublic,{recursive:true});
for(const language of ['zh','en']){
 const result=spawnSync(process.execPath,[cli,'build',...process.argv.slice(2)],{stdio:'inherit',env:{...process.env,ASTRO_TELEMETRY_DISABLED:'1',SITE_LANGUAGE:language,PUBLIC_ASSETS:language==='en'?emptyPublic:resolve('public'),BASE_PATH:root+(language==='en'?'/en/':'/'),BUILD_OUTPUT:language==='en'?resolve(output,'en'):output,BUILD_CACHE:process.env.BUILD_CACHE?resolve(process.env.BUILD_CACHE,language):undefined}});
 if(result.error)throw result.error;if(result.status!==0)process.exit(result.status??1);
}
