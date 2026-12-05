const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
class Element{
 constructor(tag='div'){this.tagName=tag.toUpperCase();this.value='';this.textContent='';this.innerHTML='';this.dataset={};this.children=[];this.listeners={};this.attributes={};this.hidden=false;this.checked=false;this.files=[];this.selectionStart=this.selectionEnd=0;this.classList={add(){},remove(){},toggle(){}}}
 append(...nodes){this.children.push(...nodes)}
 replaceChildren(...nodes){this.children=nodes}
 setAttribute(k,v){this.attributes[k]=v}
 getAttribute(k){return this.attributes[k]??null}
 getBoundingClientRect(){return {height:this.textContent?48:0}}
 addEventListener(k,fn){(this.listeners[k]??=[]).push(fn)}
 querySelectorAll(){return []}
 setRangeText(s,start,end){this.value=this.value.slice(0,start)+s+this.value.slice(end);this.selectionStart=this.selectionEnd=start+s.length}
 reportValidity(){return true} focus(){} click(){this.onclick?.()} showModal(){this.open=true} close(){this.open=false}
}
async function setup(){
 const html=fs.readFileSync(path.join(root,'admin/index.html'),'utf8');
 const nodes=new Map(),localized=[],formats=[],radios=[new Element('input'),new Element('input')],bodyWrapper=new Element();radios[0].value='post';radios[0].checked=true;radios[1].value='photo';
 for(const m of html.matchAll(/<([a-z]+)\b([^>]*\bid="([^"]+)"[^>]*)>/g)){const e=new Element(m[1]);e.id=m[3];e.hidden=/\bhidden\b/.test(m[2]);nodes.set(e.id,e)}
 for(const m of html.matchAll(/<([a-z]+)\b([^>]*data-i18n="([^"]+)"[^>]*)>([^<]*)/g)){const id=m[2].match(/\bid="([^"]+)"/);const e=id?nodes.get(id[1]):new Element(m[1]);e.dataset.i18n=m[3];e.textContent=m[4];localized.push(e)}
 const placeholders=[];for(const m of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*data-placeholder="([^"]+)"[^>]*>/g)){const e=nodes.get(m[1]);e.dataset.placeholder=m[2];placeholders.push(e)}
 for(const m of html.matchAll(/data-format="([^"]+)"/g)){const b=new Element('button');b.dataset.format=m[1];formats.push(b)}
 nodes.get('show-preview').checked=true;nodes.get('login').elements={token:new Element('input')};
 const doc={documentElement:Object.assign(new Element('html'),{lang:'zh-CN'}),getElementById:id=>{assert(nodes.has(id),'Missing DOM id '+id);return nodes.get(id)},createElement:tag=>new Element(tag),querySelector:s=>s==='.editor-body'?bodyWrapper:s.includes('[name="kind"][value=')?radios.find(r=>s.includes('"'+r.value+'"')):s==='[name="kind"]:checked'?radios.find(r=>r.checked):null,querySelectorAll:s=>s==='[data-i18n]'?localized:s==='[data-placeholder]'?placeholders:s==='[name="kind"]'?radios:s==='[data-format]'?formats:[]};
 doc.documentElement.style={setProperty(k,v){doc.documentElement.attributes[k]=v}};
 let uploaded=0,provider={providers:[],active:''},saved,held,modelRequest,aiRequest,aiError=false;
 const aiRequests=[];
 const response=value=>({ok:true,status:200,text:async()=>JSON.stringify(value)});
 const context=vm.createContext({document:doc,console,FormData,File,Blob,TextEncoder,crypto:require('node:crypto').webcrypto,localStorage:{getItem(){return null},setItem(){}},location:{},confirm:()=>true,prompt:()=>null,setInterval:()=>0,clearInterval(){},addEventListener(){},fetch:async(url,options={})=>{
  const input=options.body&&!(options.body instanceof FormData)?JSON.parse(options.body):null;
  if(url==='/api/entries'&&options.method==='POST'){saved={...input,id:'a'.repeat(32),revision:'b'.repeat(64),slug:input.slug||'entry-auto'};return response(saved)}
  if(url.startsWith('/api/entries/')&&options.method==='PUT'){saved={...input.document,revision:'c'.repeat(64)};return response(saved)}
  if(url==='/api/entries')return response({entries:{}});
  if(url==='/api/jobs')return response({jobs:[],deployed:'',target:''});
  if(url==='/api/media'){uploaded++;if(held)await held;return response({id:'f'.repeat(64),reference:'asset:'+'f'.repeat(64)})}
  if(url==='/api/ai/settings'){if(input)provider={...input,providers:input.providers.map(p=>({...p,apiKey:undefined,hasKey:true}))};return response(provider)}
  if(url==='/api/ai/models'){modelRequest=input;return response({models:['org/model-a','model-b']})}
  if(url==='/api/ai/translations'){aiRequest=input;aiRequests.push(input);if(aiError)throw Error('AI provider connection failed');return response({id:'t',status:'ready',result:{title:'English title',summary:'English summary',body:'English body\n'+input.body}})}
  if(url==='/api/ai/generate'){aiRequest=input;aiRequests.push(input);if(aiError)throw Error('AI provider connection failed');return response(input.task==='translate_tags'?{tags:input.tags.map(tag=>({'项目':'Project','网络':'Networking','摄影':'Photography','Project':'项目','Networking':'网络','Photography':'摄影'}[tag]||tag))}:input.task==='tags'?{tags:['OpenWrt','Networking']}:{title:'English title',summary:'English summary',body:'English body\n'+input.body,tags:['OpenWrt','Networking']})}
  throw Error('Unexpected test request '+url)
 }});
 context.window=context;for(const name of ['i18n.js','markdown.js','tags.js','app.js','ai.js'])vm.runInContext(fs.readFileSync(path.join(root,'admin',name),'utf8'),context,{filename:name});
 const flush=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate)};await flush();
 return {nodes,context,formats,flush,aiRequests,failAI(){aiError=true},evaluate:s=>vm.runInContext(s,context),holdUpload(){let release;held=new Promise(r=>release=r);return ()=>{held=null;release()}},get uploads(){return uploaded},get saved(){return saved},get modelRequest(){return modelRequest},get aiRequest(){return aiRequest},get provider(){return provider},configure(){provider={providers:[{id:'test',name:'Test',model:'test',baseUrl:'https://invalid.example/v1'}],active:'test'}}};
}
test('Bilingual editing, paste image upload and draft serialization',async()=>{
 const app=await setup();app.nodes.get('title').value='中文标题';app.nodes.get('body').value='中文正文';app.nodes.get('body').selectionStart=app.nodes.get('body').selectionEnd=4;
 const release=app.holdUpload();let prevented=false;
 app.nodes.get('body').listeners.paste[0]({preventDefault(){prevented=true},clipboardData:{items:[{kind:'file',type:'image/png',getAsFile:()=>new File([new Uint8Array([1,2,3])],'paste.png',{type:'image/png'})}]}});
 assert(prevented);assert.match(app.nodes.get('body').value,/upload-/);
 app.nodes.get('edit-en').onclick();app.nodes.get('title').value='English title';app.nodes.get('body').value='English draft';app.evaluate('capture()');release();await app.flush();
 assert.equal(app.nodes.get('body').value,'English draft');assert.equal(app.uploads,1);assert.match(app.evaluate('texts.zh.body'),/asset:fff/);assert.doesNotMatch(app.evaluate('texts.zh.body'),/upload-/);
 app.nodes.get('ui-en').onclick();assert.equal(app.context.document.documentElement.lang,'en');assert.match(app.nodes.get('title-label').textContent,/English/);
 app.nodes.get('project-name').value='OpenWrt';app.nodes.get('tags').value='Networking, Routers';await app.evaluate('save()');assert.equal(app.saved.title,'中文标题');assert.equal(app.saved.english.body,'English draft');assert.deepEqual(app.saved.tags,['OpenWrt','Networking','Routers']);assert.match(app.saved.body,/asset:fff/);
});
test('Invalid clipboard image is removed from the editor without changing text',async()=>{
 const app=await setup();app.nodes.get('body').value='Keep this text';app.nodes.get('body').selectionStart=app.nodes.get('body').selectionEnd=14;
 await app.evaluate('insertImages([new File([new Uint8Array(21*1024*1024)],"huge.png",{type:"image/png"})])');assert.match(app.nodes.get('body').value,/Keep this text/);assert.doesNotMatch(app.nodes.get('body').value,/upload-/);assert.equal(app.uploads,0);assert.match(app.nodes.get('message').textContent,/20 MiB/);
});
test('Translation and tag suggestions fill separate fields without saving', async () => {
 const app = await setup();
 app.configure();
 const node = id => app.nodes.get(id);
 node('title').value = '中文标题';
 node('body').value = '需要翻译的正文';
 node('project-name').value = 'Original project';
 node('tags').value = 'Original tag';
 node('ai-note').value = 'OpenWrt 的校园网配置';
 assert.equal(node('ai-translate').textContent, '翻译成英文');
 await node('ai-translate').onclick();
 assert.equal(app.aiRequest.instruction, '');
 assert.deepEqual(app.aiRequest.tags, []);
 assert.equal(node('title').value, 'English title');
 assert.match(node('body').value, /English body/);
 assert.equal(node('ai-translate').textContent, '翻译成中文');
 assert.equal(node('project-name').value, 'Original project');
 assert.equal(node('tags').value, 'Original tag');
 await node('ai-tags').onclick();
 assert.equal(app.aiRequests.findLast(request=>request.task==='tags').instruction, 'OpenWrt 的校园网配置');
 assert.equal(node('project-name').value, 'OpenWrt');
 assert.equal(node('tags').value, 'Networking');
 assert.equal(node('title').value, 'English title');
 assert.match(node('body').value, /English body/);
 assert.equal(app.saved, undefined);
});

function tagField(app, key, locale) {
 for(const row of app.nodes.get('tag-translations').children) {
  for(const label of row.children[1].children) {
   const input=label.children[1];
   if(input.dataset.tagKey===key && input.dataset.locale===locale)return input;
  }
 }
 throw Error('Missing tag field '+key+' '+locale);
}

test('Saving single-language tags makes no AI request and keeps missing-language hints', async () => {
 const app=await setup();app.configure();
 app.nodes.get('title').value='标题';app.nodes.get('project-name').value='项目';app.nodes.get('tags').value='Photography';
 app.evaluate('renderTagTranslations()');
 assert.match(app.nodes.get('tag-language-summary').textContent,/2 个标签待补全/);
 assert.equal(tagField(app,'项目','en').value,'');
 assert.equal(tagField(app,'Photography','zh').value,'');
 await app.evaluate('save()');
 assert.equal(app.aiRequests.length,0);
 assert.deepEqual(app.saved.tagLabels,[{key:'项目',zh:'项目',en:''},{key:'Photography',zh:'',en:'Photography'}]);
 assert.match(app.nodes.get('tag-language-summary').textContent,/2 个标签待补全/);
});

test('Manual tag completion persists both labels and survives reorder', async () => {
 const app=await setup();
 app.nodes.get('title').value='标题';app.nodes.get('project-name').value='项目';app.nodes.get('tags').value='网络, 摄影';
 app.evaluate('renderTagTranslations()');
 for(const [key,text] of [['项目','Project'],['网络','Networking'],['摄影','Photography']]) {
  const field=tagField(app,key,'en');field.value=text;field.oninput();
 }
 assert.match(app.nodes.get('tag-language-summary').textContent,/所有标签/);
 await app.evaluate('save()');
 app.nodes.get('tags').value='摄影, 网络';await app.evaluate('save()');
 assert.deepEqual(app.saved.english.tags,['Project','Photography','Networking']);
 assert.equal(app.saved.tagLabels[1].en,'Photography');
 assert.equal(app.aiRequests.length,0);
});

test('Per-tag AI completion fills only the selected missing label', async () => {
 const app=await setup();app.configure();
 app.nodes.get('title').value='标题';app.nodes.get('project-name').value='项目';app.nodes.get('tags').value='网络';
 app.evaluate('renderTagTranslations()');
 await app.evaluate('completeTagTranslations("网络")');
 assert.equal(app.aiRequests.length,1);
 assert.deepEqual(app.aiRequest.tags,['网络']);
 assert.equal(tagField(app,'网络','en').value,'Networking');
 assert.equal(tagField(app,'项目','en').value,'');
 assert.equal(app.saved,undefined);
 await app.evaluate('save()');
 assert.equal(app.aiRequests.length,1);
 assert.deepEqual(app.saved.english.tags,['','Networking']);
});

test('Bulk AI completion works in both directions and preserves existing manual labels', async () => {
 const app=await setup();app.configure();
 app.context.fixture={title:'标题',tags:['项目','网络','Photography'],tagLabels:[{key:'项目',zh:'项目',en:'Custom project'},{key:'网络',zh:'网络'},{key:'Photography',en:'Photography'}]};
 app.evaluate('fill(fixture)');
 await app.nodes.get('complete-tags').onclick();
 assert.equal(app.aiRequests.length,2);
 assert.equal(app.aiRequests[0].sourceLanguage,'zh');
 assert.equal(app.aiRequests[1].sourceLanguage,'en');
 assert.equal(tagField(app,'项目','en').value,'Custom project');
 assert.equal(tagField(app,'网络','en').value,'Networking');
 assert.equal(tagField(app,'Photography','zh').value,'摄影');
 assert.equal(app.saved,undefined);
});

test('Failed explicit completion keeps the original labels and saving remains available', async () => {
 const app=await setup();app.configure();app.failAI();
 app.nodes.get('title').value='标题';app.nodes.get('project-name').value='项目';app.evaluate('renderTagTranslations()');
 await app.evaluate('completeTagTranslations("项目")');
 assert.equal(tagField(app,'项目','zh').value,'项目');assert.equal(tagField(app,'项目','en').value,'');
 assert.match(app.nodes.get('ai-tag-status').textContent,/连接失败/);
 await app.evaluate('save()');assert.deepEqual(app.saved.tags,['项目']);assert.equal(app.aiRequests.length,1);
});

test('Existing tags reuse canonical identities and bilingual labels without article text', async () => {
 const app=await setup();app.configure();
 app.context.catalog=[{document:{tags:['OpenWrt','Networking'],tagLabels:[{key:'OpenWrt',zh:'OpenWrt',en:'OpenWrt'},{key:'Networking',zh:'网络',en:'Networking'}]},state:{}}];
 app.evaluate('items=catalog;updateTagCatalog()');
 app.nodes.get('tags').value='网络';
 assert.deepEqual(Array.from(app.evaluate('tags()')),['Networking']);
 app.nodes.get('tags').value='';
 await app.nodes.get('ai-tags').onclick();
 assert.equal(app.aiRequest.task,'tags');assert.equal(app.aiRequest.body,'');
 assert.equal(tagField(app,'Networking','zh').value,'网络');
 assert.equal(app.aiRequests.length,1);
});

test('Fetch and save a model before the provider exists', async () => {
 const app = await setup();
 const node = id => app.nodes.get(id);
 await node('ai-settings-open').onclick();
 node('provider-base').value = 'https://invalid.example/v1';
 node('provider-key').value = 'test-secret';
 await node('provider-fetch-models').onclick();
 assert.deepEqual(app.modelRequest, {providerId:'',baseUrl:'https://invalid.example/v1',apiKey:'test-secret'});
 assert.equal(app.provider.providers.length, 0);
 assert.equal(node('provider-model-list-row').hidden, false);
 assert.equal(node('provider-model').value, '');
 node('provider-model-list').value = 'org/model-a';
 node('provider-model-list').onchange();
 await node('provider-form').onsubmit();
 assert.equal(app.provider.providers[0].model, 'org/model-a');
 assert.equal(node('ai-dialog').open, false);
});

test('GIF uploads preserve their bytes and enforce the server size limit', async () => {
 const app = await setup();
 app.context.HTMLCanvasElement = class {};
 app.context.createImageBitmap = () => { throw Error('GIF must bypass Canvas decoding'); };
 const check = async (name, type, size, highResolution) => {
  app.nodes.get('upload-hq').checked = highResolution;
  app.context.gifInput = new File([new Uint8Array(size)], name, {type});
  const output = await app.evaluate('prepareImageForUpload(gifInput)');
  assert.equal(output, app.context.gifInput);
  assert.deepEqual(await output.arrayBuffer(), await app.context.gifInput.arrayBuffer());
 };
 await check('animation.gif', 'image/gif', 2 * 1024 * 1024, false);
 await check('animation.GIF', '', 5 * 1024 * 1024, true);
 await check('animation.gif', 'image/gif', 20 * 1024 * 1024, false);
 app.context.gifInput = new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'too-large.gif', {type:'image/gif'});
 await assert.rejects(app.evaluate('prepareImageForUpload(gifInput)'), /20 MiB/);
});

test('Offline worker guidance uses managed setup in both languages', async () => {
 const app = await setup();
 app.context.location.hostname = 'unfold.here';
 for (const language of ['ui-zh', 'ui-en']) {
  app.nodes.get(language).onclick();
  assert.match(app.evaluate('workerRecovery()'), /update\.sh --configure-only --with-worker/);
  assert.doesNotMatch(app.evaluate('workerRecovery()'), /python scripts\/build_worker/);
 }
 app.context.location.hostname = 'localhost';
 assert.match(app.evaluate('workerRecovery()'), /start_local\.py/);
});


test('EXIF extraction retains only focal length, ISO, aperture, shutter and flash', async () => {
  const app=await setup();
  const bytes=new Uint8Array(512),v=new DataView(bytes.buffer);
  const short=(p,n)=>v.setUint16(p,n,true),long=(p,n)=>v.setUint32(p,n,true);
  short(0,0x4949);short(2,42);long(4,8);short(8,2);
  short(10,0x8769);short(12,4);long(14,1);long(18,38);
  short(22,0x010f);short(24,2);long(26,12);long(30,400);
  bytes.set(Buffer.from('owner-secret'),400);
  const tags=[[0x920a,5,50,1],[0x8827,3,200],[0x829d,5,8,1],[0x829a,5,1,125],[0x9209,3,1],[0xa434,2,400],[0xa431,2,400]];
  short(38,tags.length);let rational=180;
  tags.forEach(([tag,type,a,b],i)=>{const p=40+i*12;short(p,tag);short(p+2,type);long(p+4,1);if(type===5){long(p+8,rational);long(rational,a);long(rational+4,b);rational+=8;}else if(type===3)short(p+8,a);else long(p+8,a);});
  app.context.exifFixture=v;
  const result=app.evaluate('parseTiffExif(exifFixture,0,512)');
  assert.deepEqual(Object.keys(result).sort(),['aperture','flash','focalLength','iso','shutter']);
  assert.equal(result.focalLength,'50 mm');assert.equal(result.shutter,'1/125 s');assert.equal(result.flash,'Fired');
  assert.doesNotMatch(JSON.stringify(result),/owner-secret|camera|lens|gps/i);
});

test('Gateway HTML is replaced with a concise error without changing the draft',async()=>{
  const app=await setup();app.nodes.get('body').value='Keep original draft';
  app.context.fetch=async()=>({ok:false,status:502,text:async()=>'<html>Cloudflare private diagnostic data</html>'});
  await app.nodes.get('ai-translate').onclick();
  assert.equal(app.nodes.get('body').value,'Keep original draft');
  assert.match(app.nodes.get('ai-translation-status').textContent,/HTTP 502/);
  assert.doesNotMatch(app.nodes.get('ai-translation-status').textContent,/html|Cloudflare|private/i);
});


test('Editor defaults use generic examples',()=>{
  for(const name of ['app.js','i18n.js','index.html']) {
    const source=fs.readFileSync(path.join(root,'admin',name),'utf8');
    assert.doesNotMatch(source,/Maxwell|校园网|Drigrow 的|Drigrow’s/);
  }
});
