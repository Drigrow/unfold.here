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
 let uploaded=0,provider={providers:[],active:''},saved,held,modelRequest,aiRequest;
 const response=value=>({ok:true,status:200,text:async()=>JSON.stringify(value)});
 const context=vm.createContext({document:doc,console,FormData,File,Blob,crypto:require('node:crypto').webcrypto,localStorage:{getItem(){return null},setItem(){}},location:{},confirm:()=>true,prompt:()=>null,setInterval:()=>0,clearInterval(){},addEventListener(){},fetch:async(url,options={})=>{
  const input=options.body&&!(options.body instanceof FormData)?JSON.parse(options.body):null;
  if(url==='/api/entries'&&options.method==='POST'){saved={...input,id:'a'.repeat(32),revision:'b'.repeat(64),slug:input.slug||'entry-auto'};return response(saved)}
  if(url==='/api/entries')return response({entries:{}});
  if(url==='/api/jobs')return response({jobs:[],deployed:'',target:''});
  if(url==='/api/media'){uploaded++;if(held)await held;return response({id:'f'.repeat(64),reference:'asset:'+'f'.repeat(64)})}
  if(url==='/api/ai/settings'){if(input)provider={...input,providers:input.providers.map(p=>({...p,apiKey:undefined,hasKey:true}))};return response(provider)}
  if(url==='/api/ai/models'){modelRequest=input;return response({models:['org/model-a','model-b']})}
  if(url==='/api/ai/generate'){aiRequest=input;return response(input.task==='tags'?{tags:['OpenWrt','Networking']}:{title:'English title',summary:'English summary',body:'English body\n'+input.body,tags:['OpenWrt','Networking']})}
  throw Error('Unexpected test request '+url)
 }});
 context.window=context;for(const name of ['i18n.js','markdown.js','app.js','ai.js'])vm.runInContext(fs.readFileSync(path.join(root,'admin',name),'utf8'),context,{filename:name});
 const flush=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate)};await flush();
 return {nodes,context,formats,flush,evaluate:s=>vm.runInContext(s,context),holdUpload(){let release;held=new Promise(r=>release=r);return ()=>{held=null;release()}},get uploads(){return uploaded},get saved(){return saved},get modelRequest(){return modelRequest},get aiRequest(){return aiRequest},get provider(){return provider},configure(){provider={providers:[{id:'test',name:'Test',model:'test',baseUrl:'https://invalid.example/v1'}],active:'test'}}};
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
 node('project-name-en').value = 'English project';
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
 assert.equal(node('project-name-en').value, 'English project');
 assert.equal(node('tags').value, 'Original tag');
 await node('ai-tags').onclick();
 assert.equal(app.aiRequest.instruction, 'OpenWrt 的校园网配置');
 assert.equal(node('project-name').value, 'OpenWrt');
 assert.equal(node('tags').value, 'Networking');
 assert.equal(node('title').value, 'English title');
 assert.match(node('body').value, /English body/);
 assert.equal(app.saved, undefined);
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
