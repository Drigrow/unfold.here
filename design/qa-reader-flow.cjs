const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const source = fs.readFileSync(__dirname + '/../site/public/book-reader.js','utf8');
const script = source.replace(/\}\)\(\);\s*$/, 'globalThis.qa = {model,wanted,articleCache,positions,pump,requestEntry,requestContents,requestMaterial,interruptForResize,get running(){return running;}}; })();');
function environment(options = {}) {
  const trace = [];
  const store = options.store ?? new Map();
  const writes = [];
  const env = { width: options.width ?? 736 };
  class Element {
    constructor(key = '', tag = 'div') {
      this.key = key;
      this.tag = tag;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.nodes = new Map();
      this.events = new Map();
      this.style = { setProperty(name, value) { this[name] = value; } };
      this.open = false;
      this.textContent = '';
      this._html = '';
      this.scrollTop = 0;
    }
    get innerHTML() { return this._html; }
    set innerHTML(value) { this._html=value;this.children=value?[new Element('content')]:[]; }
    querySelector(key) {
      if (key === '[data-book-article]') return null;
      if (!this.nodes.has(key)) this.nodes.set(key, new Element(key));
      return this.nodes.get(key);
    }
    querySelectorAll(key) {
      if (key === '.uf-choice') return choices;
      if (key === '[data-entry]') return chapterButtons;
      if (key === '[data-pick-material]') return pickButtons;
      if (key === '[data-view="contents"]') return [contentsButton];
      return [];
    }
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    removeAttribute(key) { this.attributes.delete(key); }
    hasAttribute(key) { return this.attributes.has(key); }
    contains() { return true; }
    closest(key) { return key === 'button' && this.tag === 'button' ? this : null; }
    addEventListener(key, fn) {
      if (!this.events.has(key)) this.events.set(key, []);
      this.events.get(key).push(fn);
    }
    fire(key, detail = {}) { for (const fn of this.events.get(key) ?? []) fn({ target: this, ...detail }); }
    appendChild(child) { this.children.push(child); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    getBoundingClientRect() { return { left: 220, top: 200, width: this === root ? env.width : 286, height: 400, right: 506, bottom: 600 }; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    animate(frames, timing) {
      trace.push({ key: this.className ?? this.key, frames, timing });
      let ended = false;
      let reject;
      const finished = new Promise((resolve, fail) => {
        reject = fail;
        setTimeout(() => { ended = true; resolve(); }, 1);
      });
      return { finished, cancel() { if (!ended) { ended = true; reject(new Error('animation-interrupted')); } } };
    }
  }
  const root = new Element('root');
  const calls = [];
  const histories = [];
  const listeners = new Map();
  const location = {href:'https://unfold.test/',origin:'https://unfold.test',hash:'',reload(){throw Error('unexpected reload');}};
  const config = {initialId:'',homeHref:'/',homeTitle:'unfold.here'};
  root.querySelector('[data-book-config]').textContent = JSON.stringify(config);
  root.querySelector('[data-book-entries]').textContent = JSON.stringify(options.entries ?? Array.from({length:6},(_,i)=>({id:String(i),title:'Entry '+i,section:'Entry '+i,category:'Test',body:'Entry summary',kind:i<4?'post':i===4?'photo':'project',href:'/posts/entry-'+i+'/'})));
  const choices = ['magic', 'linen', 'pulp'].map(id => { const e = new Element(id, 'button'); e.dataset.material = id; return e; });
  const pickButtons = ['magic', 'linen', 'pulp'].map(id => { const e = new Element(id, 'button'); e.dataset.pickMaterial = id; return e; });
  const chapterButtons = [0,4,5].map(id => { const e = new Element('chapter', 'button'); e.dataset.entry = String(id); return e; });
  const contentsButton = new Element('contents', 'button');
  const media = { matches: Boolean(options.reduced), addEventListener() {} };
  const context = {
    document: { getElementById: () => root, createElement: tag => new Element('', tag),querySelector:()=>null,dispatchEvent(){},addEventListener(){} },
    URL,AbortController,clearTimeout,
    CustomEvent: class {constructor(type){this.type=type;}},
    DOMParser:class {parseFromString(html) {return {querySelector(){const id = html.match(/data-book-article="([^"]+)"/)[1];return {dataset:{bookArticle:id},outerHTML:html};}};}},
    async fetch(href) {
      calls.push(href);
      await new Promise(resolve=>setTimeout(resolve,options.delay??1));
      if (options.fail?.()) throw Error('offline');
      const id=href.match(/entry-(\d+)/)[1];
      return {ok:true,url:new URL(href,location.href).href,text:async()=>`<article data-book-article="${options.mismatch?'wrong-id':id}"><h1>FULL ARTICLE ${id}</h1><p>End of complete article ${id}</p></article>`};
    },
    window: {
      location,
      history:{scrollRestoration:'auto',pushState(state,title,url){histories.push(url);location.href=new URL(url,location.href).href;location.hash=new URL(location.href).hash;}},
      localStorage: {
        getItem(key) { if (options.denied) throw new Error('storage denied'); return store.get(key) ?? null; },
        setItem(key, value) { if (options.denied) throw new Error('storage denied'); store.set(key, value); writes.push(['set',key]); },
        removeItem(key) { if (options.denied) throw new Error('storage denied'); store.delete(key); writes.push(['remove',key]); }
      },
      addEventListener(type,fn) {listeners.set(type,fn);},
      openai: { setWidgetState() { return Promise.resolve(); } }
    },
    matchMedia: () => media,
    getComputedStyle: () => ({ getPropertyValue: () => env.width <= 570 ? '-75%' : '-50%' }),
    ResizeObserver: class { observe() {} },
    Math: Object.assign(Object.create(Math), { random: () => options.random ?? .1 }),
    console,
    setTimeout,
    qaErrors: []
  };
  vm.createContext(context);
  vm.runInContext(script, context, { timeout: 1000 });
  return { calls,histories,location,listeners,qa: context.qa, errors: context.qaErrors, root, trace, store, writes, env, Element };
}

async function settled(e) {
  const deadline = Date.now() + 1000;
  do {
    await new Promise(resolve => setTimeout(resolve, 2));
    if (Date.now() > deadline) throw new Error('animation state did not settle');
  } while (e.qa.running);

}

(async () => {
  const e=environment();
  await e.qa.requestEntry(0);await settled(e);
  assert.match(e.root.querySelector('.uf-page-content').innerHTML,/FULL ARTICLE 0/);
  assert.equal(e.histories.at(-1),'/posts/entry-0/');
  let start=e.trace.length;
  await e.qa.requestEntry(1);await settled(e);
  assert.equal(e.trace.slice(start).filter(a=>a.key==='uf-turn-sheet').length,1);
  start=e.trace.length;
  await e.qa.requestEntry(5);await settled(e);
  assert.equal(e.trace.slice(start).filter(a=>a.key==='uf-turn-sheet').length,4);
  assert.match(e.root.querySelector('.uf-page-content').innerHTML,/End of complete article 5/);
  const page=e.root.querySelector('.uf-page-content');page.scrollTop=386;page.fire('scroll');
  await e.qa.requestEntry(0);await settled(e);
  await e.qa.requestEntry(5);await settled(e);
  assert.equal(page.scrollTop,386,'reading positions must restore by stable ID');
  e.qa.requestMaterial('linen');await settled(e);
  assert.equal(page.scrollTop,386,'book swaps must preserve the current scroll');
  assert.equal(e.qa.model.entry,5);
  const previousHistory=e.histories.length;
  e.location.href='https://unfold.test/posts/entry-0/';
  e.listeners.get('popstate')();await settled(e);
  assert.equal(e.qa.model.entry,0,'browser back must navigate within the book');
  assert.equal(e.histories.length,previousHistory,'popstate must not create a new history entry');

  const rapid=environment({delay:15});
  rapid.qa.requestEntry(1);rapid.qa.requestEntry(3);rapid.qa.requestEntry(5);await settled(rapid);
  assert.equal(rapid.qa.model.entry,5);
  assert.match(rapid.root.querySelector('.uf-page-content').innerHTML,/FULL ARTICLE 5/);
  assert.equal(rapid.calls.includes('/posts/entry-3/'),false,'obsolete destinations should be skipped');
  const resized=environment({delay:15});
  resized.qa.requestEntry(4);resized.env.width=320;resized.qa.interruptForResize();
  await new Promise(resolve=>setTimeout(resolve,55));await settled(resized);
  assert.equal(resized.qa.model.entry,4,'resizing during loading must resume the pending destination');
  assert.equal(resized.root.querySelector('.uf-cover-inside').inert,true);

  let fail=true;const offline=environment({fail:()=>fail});
  await offline.qa.requestEntry(2);await settled(offline);
  assert.equal(offline.qa.model.view,'contents','failed loading must keep the original content');
  assert.match(offline.root.querySelector('.uf-status').textContent,/加载失败/);
  fail=false;await offline.qa.requestEntry(2);await settled(offline);
  assert.match(offline.root.querySelector('.uf-page-content').innerHTML,/FULL ARTICLE 2/);
  const wrong=environment({mismatch:true});
  await wrong.qa.requestEntry(3);await settled(wrong);
  assert.equal(wrong.qa.model.view,'contents','unexpected IDs must never be displayed');
  const reduced=environment({reduced:true});
  await reduced.qa.requestEntry(5);await settled(reduced);
  assert.match(reduced.root.querySelector('.uf-page-content').innerHTML,/FULL ARTICLE 5/);
  assert.equal(reduced.trace.length,0);
  const bounded=environment({reduced:true});
  for(let i=0;i<6;i++){await bounded.qa.requestEntry(i);await settled(bounded);}
  assert.equal(bounded.qa.articleCache.size,5,'full article memory must be bounded');
  console.log('PASS: full article loading, single/multiple sheets, stable-ID scroll, material swap, history, rapid requests, loading resize, offline retry, ID verification, reduced motion, bounded cache.');
})().catch(error=>{console.error(error);process.exitCode=1;});
