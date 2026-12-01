const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const html = fs.readFileSync(process.env.UNFOLD_BOOK_SHELL || __dirname + '/unfold-bookshelf.html', 'utf8');
let script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
script = script.replace('} catch (error) {', '} catch (error) { globalThis.qaErrors.push(error.message);');
script = script.replace(/\}\)\(\);\s*$/, 'globalThis.qa = {model,wanted,preferences,pump,requestEntry,requestContents,requestMaterial,showPhoto,interruptForResize,get running(){return running;}}; })();');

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
      this.innerHTML = '';
    }
    querySelector(key) {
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
  root.querySelector('[data-book-entries]').textContent = JSON.stringify(options.entries ?? Array.from({length:6},(_,i)=>({id:String(i),title:'Entry '+i,section:'Entry '+i,category:'Test',body:'Entry summary',kind:i<4?'post':i===4?'photo':'project',href:'/posts/entry-'+i+'/'})));
  const choices = ['magic', 'linen', 'pulp'].map(id => { const e = new Element(id, 'button'); e.dataset.material = id; return e; });
  const pickButtons = ['magic', 'linen', 'pulp'].map(id => { const e = new Element(id, 'button'); e.dataset.pickMaterial = id; return e; });
  const chapterButtons = [0,4,5].map(id => { const e = new Element('chapter', 'button'); e.dataset.entry = String(id); return e; });
  const contentsButton = new Element('contents', 'button');
  const media = { matches: Boolean(options.reduced), addEventListener() {} };
  const context = {
    document: { getElementById: () => root, createElement: tag => new Element('', tag) },
    window: {
      localStorage: {
        getItem(key) { if (options.denied) throw new Error('storage denied'); return store.get(key) ?? null; },
        setItem(key, value) { if (options.denied) throw new Error('storage denied'); store.set(key, value); writes.push(['set',key]); },
        removeItem(key) { if (options.denied) throw new Error('storage denied'); store.delete(key); writes.push(['remove',key]); }
      },
      addEventListener() {},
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
  return { qa: context.qa, errors: context.qaErrors, root, trace, store, writes, env, Element };
}

async function settled(e) {
  const deadline = Date.now() + 1000;
  do {
    await new Promise(resolve => setTimeout(resolve, 2));
    if (Date.now() > deadline) throw new Error('animation state did not settle');
  } while (e.qa.running);
  assert.equal(e.errors.filter(message => message !== 'animation-interrupted').length, 0);
}

(async () => {
  const e = environment();
  assert.equal(e.qa.model.view, 'contents');
  assert.equal(e.qa.model.opened, false);
  assert.equal(e.writes.length, 0, 'initial random choice must not write preferences');
  e.qa.wanted.opened = true;
  await e.qa.pump();
  assert.equal(e.qa.model.opened, true);
  assert.match(e.root.querySelector('.uf-page-content').innerHTML, /uf-index-list/);
  assert.ok(e.trace.length >= 5, 'cover opening must run its motion sequence');

  const directoryButton = new e.Element('directory item','button');
  directoryButton.dataset.entry = '2';
  directoryButton.setAttribute('data-entry','2');
  e.root.fire('click',{target:directoryButton});
  await settled(e);
  assert.equal(e.qa.model.entry, 2);
  assert.equal(e.qa.model.view, 'entry');
  let start = e.trace.length;
  e.qa.requestEntry(3);
  await settled(e);
  assert.equal(e.trace.slice(start).filter(a => a.key === 'uf-turn-sheet').length,1);

  e.qa.requestEntry(0);
  e.qa.requestEntry(5);
  e.qa.requestEntry(4);
  await settled(e);
  assert.equal(e.qa.model.entry,4,'rapid navigation must settle on the latest destination');
  assert.equal(e.root.querySelector('.uf-page-turns').children.length,0);
  e.qa.requestMaterial('linen');
  await settled(e);
  assert.equal(e.qa.model.material,'linen');
  assert.equal(e.qa.model.entry,4,'changing covers must preserve the reading position');
  assert.equal(e.writes.length,0,'unconsented cover changes must not write storage');

  e.qa.showPhoto(1);
  assert.equal(e.root.querySelector('.uf-photo-dialog').open,true);
  assert.equal(e.root.querySelector('.uf-photo-dialog').querySelector('.uf-photo-counter').textContent,'2 / 2');
  const remember = e.root.querySelector('.uf-remember');
  remember.checked = true;
  remember.fire('change');
  assert.equal(JSON.parse(e.store.get('unfold-book-preference-v1')).material,'linen');
  e.qa.requestMaterial('pulp');
  await settled(e);
  assert.equal(JSON.parse(e.store.get('unfold-book-preference-v1')).material,'pulp');
  assert.equal(environment({store:e.store}).qa.model.material,'pulp');
  const mode = e.root.querySelector('.uf-preference-mode');
  mode.value = 'random';
  mode.fire('change');
  assert.equal(environment({store:e.store,random:.1}).qa.model.material,'magic','remembered random mode must choose again');
  remember.checked = false;
  remember.fire('change');
  assert.equal(e.store.size,0,'revoking preference storage must remove the saved setting');

  const denied = environment({denied:true});
  denied.root.querySelector('.uf-remember').checked = true;
  denied.root.querySelector('.uf-remember').fire('change');
  assert.match(denied.root.querySelector('.uf-preference-status').textContent,/无法长期保存/);
  denied.qa.requestEntry(5);
  await settled(denied);
  assert.equal(denied.qa.model.entry,5);

  const reduced = environment({reduced:true});
  reduced.qa.requestEntry(5);
  await settled(reduced);
  assert.equal(reduced.trace.length,0,'reduced motion must bypass the animation');
  assert.equal(reduced.qa.model.entry,5);

  const resized = environment();
  resized.qa.requestMaterial('linen');
  resized.env.width = 320;
  resized.qa.interruptForResize();
  await settled(resized);
  assert.equal(resized.qa.model.material,'linen');
  assert.equal(resized.qa.model.opened,true);
  assert.equal(resized.root.querySelector('.uf-cover-inside').inert,true);
  assert.equal(resized.root.querySelector('.uf-page-turns').children.length,0);
  console.log('PASS: directory, single/multiple turns, latest navigation, cover swap, photo viewer, opt-in persistence, random preference, revoke, denied storage, reduced motion, resize interruption.');
})().catch(error => { console.error(error); process.exitCode = 1; });
