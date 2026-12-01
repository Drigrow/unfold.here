
(() => {
  const root = document.getElementById('unfold-bookshelf');
  const flight = root.querySelector('.uf-flight');
  const anchor = root.querySelector('.uf-anchor');
  const stage = root.querySelector('.uf-stage');
  const leaf = root.querySelector('.uf-leaf');
  const spine = root.querySelector('.uf-book-spine');
  const shadow = root.querySelector('.uf-book-shadow');
  const status = root.querySelector('.uf-status');
  const currentLabel = root.querySelector('.uf-current');
  const sparks = root.querySelector('.uf-sparks');
  const page = root.querySelector('.uf-right-page');
  const pageContent = root.querySelector('.uf-page-content');
  const leftPage = root.querySelector('.uf-cover-inside');
  const turnLayer = root.querySelector('.uf-page-turns');
  const openButton = root.querySelector('.uf-open-trigger');
  const previousButton = root.querySelector('.uf-prev');
  const nextButton = root.querySelector('.uf-next');
  const destination = root.querySelector('.uf-destination');
  const appearanceDialog = root.querySelector('.uf-appearance-dialog');
  const photoDialog = root.querySelector('.uf-photo-dialog');
  const projectDialog = root.querySelector('.uf-project-dialog');
  const rememberInput = root.querySelector('.uf-remember');
  const preferenceMode = root.querySelector('.uf-preference-mode');
  const preferenceStatus = root.querySelector('.uf-preference-status');
  const choices = [...root.querySelectorAll('.uf-choice')];
  const titles = { magic: '魔法旧书', linen: '布面精装', pulp: '口袋平装' };
  const names = { magic: '✦', linen: 'u.', pulp: '日常集' };
  const entries = JSON.parse(root.querySelector('[data-book-entries]').textContent);
  const config = JSON.parse(root.querySelector('[data-book-config]').textContent);
  const chapterKinds = {0:'post',4:'photo',5:'project'};
  root.querySelectorAll('[data-entry]').forEach(button => {
    const index = entries.findIndex(entry => entry.kind === chapterKinds[button.dataset.entry]);
    button.disabled = index < 0;
    button.dataset.entry = String(index);
    const number = button.querySelector('i');
    if (number) number.textContent = index < 0 ? '—' : String(index + 1).padStart(2,'0');
  });
  const articlePicker = root.querySelector('.uf-destination');
  articlePicker.replaceChildren();
  const contentsOption = document.createElement('option');
  contentsOption.value = 'contents';
  contentsOption.textContent = '目录 / Contents';
  articlePicker.append(contentsOption);
  entries.forEach((entry,index) => {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = entry.title;
    articlePicker.append(option);
  });
  const photos = [
    { label: '6 × 6', ratio: '1', width: '340px', info: '方幅作品占位 · 相机、镜头与胶卷信息可选填' },
    { label: '2 × 3', ratio: '2 / 3', width: '240px', info: '竖幅作品占位 · 保持原始比例' }
  ];
  let photoIndex = 0;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const settings = { duration: 1, singlePage: false };
  const materials = Object.keys(titles);
  const preferenceKey = 'unfold-book-preference-v1';
  const preferences = { remember: false, mode: 'fixed', material: null };
  let storageAvailable = true;
  let preferenceFromStorage = false;
  try {
    const saved = JSON.parse(window.localStorage.getItem(preferenceKey));
    if (saved?.version === 1 && saved.remember === true && (saved.mode === 'fixed' || saved.mode === 'random')) {
      preferences.remember = true;
      preferences.mode = saved.mode;
      preferences.material = Object.hasOwn(titles,saved.material) ? saved.material : null;
      preferenceFromStorage = true;
    }
  } catch (_) { storageAvailable = false; }
  const initialMaterial = preferences.remember && preferences.mode === 'fixed' && preferences.material ? preferences.material : materials[Math.floor(Math.random() * materials.length)];
  const initialIndex = entries.findIndex(entry => entry.id === config.initialId);
  const model = { material: initialMaterial, entry: Math.max(0,initialIndex), opened: initialIndex >= 0, view: initialIndex >= 0 ? 'entry' : 'contents' };
  const articleCache = new Map();
  const positions = new Map();
  const initialArticle = pageContent.querySelector('[data-book-article]');
  if (initialArticle && initialIndex >= 0) articleCache.set(config.initialId,initialArticle.outerHTML);
  let renderedKey = initialIndex >= 0 ? config.initialId : 'contents';
  let navigationMode = 'push';
  let pendingHash = window.location.hash;
  const pathOf = href => new URL(href,window.location.href).pathname.replace(/\/$/,'');
  const homePath = pathOf(config.homeHref);
  function rememberPosition() { positions.set(renderedKey,pageContent.scrollTop); }
  pageContent.addEventListener('scroll',rememberPosition,{passive:true});
  async function loadArticle(index) {
    const entry = entries[index];
    if (articleCache.has(entry.id)) return;
    status.textContent = '正在加载 · ' + entry.title;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),15000);
    try {
      const response = await fetch(entry.href,{credentials:'same-origin',signal:controller.signal});
      if (!response.ok || pathOf(response.url) !== pathOf(entry.href)) throw new Error('article-unavailable');
      const doc = new DOMParser().parseFromString(await response.text(),'text/html');
      const article = doc.querySelector('[data-book-article]');
      if (!article || article.dataset.bookArticle !== entry.id) throw new Error('article-mismatch');
      // The cache holds at most five full articles; stable IDs retain reading positions.
      if (articleCache.size >= 5) articleCache.delete(articleCache.keys().next().value);
      articleCache.set(entry.id,article.outerHTML);
    } finally { clearTimeout(timeout); }
  }
  function commitLocation() {
    if (model.view !== wanted.view || model.entry !== wanted.entry) return;
    const entry = model.view === 'entry' ? entries[model.entry] : null;
    const href = entry?.href ?? config.homeHref;
    if (pathOf(window.location.href) !== pathOf(href) && navigationMode !== 'pop') {
      window.history.pushState({unfoldId:entry?.id ?? null},'',href);
    }
    navigationMode = 'push';
    document.title = entry?.title ?? config.homeTitle;
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.href = new URL(href,window.location.href).href;
    for (const selector of ['meta[name="description"]','meta[property="og:description"]']) {
      document.querySelector(selector)?.setAttribute('content',entry?.body ?? '技术笔记、摄影与项目');
    }
    document.querySelector('meta[property="og:title"]')?.setAttribute('content',document.title);
    if (pendingHash) {
      let id;
      try { id = decodeURIComponent(pendingHash.slice(1)); } catch { id = ''; }
      const target = [...pageContent.querySelectorAll('[id]')].find(element => element.id === id);
      target?.scrollIntoView({block:'start'});
      pendingHash = '';
    }
  }
  const wanted = { ...model };
  let running = false;
  let runVersion = 0;
  const activeAnimations = new Set();
  turnLayer.inert = true;
  const escape = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const indexOfEntry = value => Math.max(0, Math.min(entries.length - 1, Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0));
  function entryHtml(index) {
    return articleCache.get(entries[index].id) ?? '';
  }
  function ghostHtml() {
    return '<div class="uf-ghost-lines"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>';
  }
  function viewHtml(view,index) {
    if (view !== 'contents') return entryHtml(index);
    return '<span class="uf-running-title">CONTENTS / 技术 · 摄影 · 项目</span><h2>目录</h2><nav class="uf-index-list" aria-label="全部内容">' + entries.map((entry,i) => `<a href="${escape(entry.href)}" data-entry="${i}"><i>${String(i + 1).padStart(2,'0')}</i><span>${escape(entry.title.replace(/\n/g,''))}</span></a>`).join('') + '</nav>';
  }
  function renderEntry(index,view = model.view) {
    const key = view === 'contents' ? 'contents' : entries[index].id;
    if (renderedKey !== key || !pageContent.children.length) {
      rememberPosition();
      pageContent.innerHTML = viewHtml(view,index);
      renderedKey = key;
      pageContent.scrollTop = positions.get(key) ?? 0;
    }
    document.dispatchEvent(new CustomEvent('unfold:content'));
    pageContent.setAttribute('aria-label',view === 'contents' ? '目录' : entries[index].title);
    page.querySelector('.uf-page-number').textContent = view === 'contents' ? '目录' : String(index + 1).padStart(2,'0');
    page.setAttribute('aria-label', view === 'contents' ? '全部内容目录' : entries[index].title.replace(/\n/g,''));
    root.querySelectorAll('[data-entry]').forEach(button => {
      const sectionIndex = entries.findIndex(candidate => candidate.kind === entries[index]?.kind);
      const target = button.closest('.uf-index-list') ? index : sectionIndex;
      if (view === 'entry' && Number(button.dataset.entry) === target) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    });
    root.querySelectorAll('[data-view="contents"]').forEach(button => button.setAttribute('aria-pressed', String(view === 'contents')));
  }
  function applyMaterial(id) {
    model.material = id;
    flight.dataset.skin = id;
    flight.querySelector('.uf-cover-emblem').textContent = names[id];
    currentLabel.textContent = titles[id];
    choices.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.material === id)));
    syncPreferencePanel();
  }
  function syncControls() {
    destination.value = wanted.view === 'contents' ? 'contents' : String(wanted.entry);
    previousButton.disabled = wanted.view === 'contents';
    nextButton.disabled = wanted.view === 'entry' && wanted.entry === entries.length - 1;
  }
  function syncAccessibility() {
    const single = settings.singlePage || root.getBoundingClientRect().width <= 570;
    leftPage.inert = single || !model.opened;
    leftPage.setAttribute('aria-hidden', String(single || !model.opened));
    page.inert = !model.opened;
    page.setAttribute('aria-hidden',String(!model.opened));
  }
  function restState() {
    root.dataset.mode = model.opened ? 'reading' : 'cover';
    flight.style.transform = '';
    flight.style.opacity = '1';
    anchor.style.transform = '';
    leaf.style.transform = model.opened ? 'rotateY(-179.7deg)' : 'rotateY(0deg)';
    spine.style.opacity = model.opened ? '0' : '1';
    shadow.style.opacity = model.opened ? '1' : '.45';
    sparks.style.opacity = '0';
    turnLayer.replaceChildren();
    choices.forEach(b => b.querySelector('.uf-mini').style.opacity = '');
    status.textContent = model.opened ? (model.view === 'contents' ? '目录 · 选一篇开始阅读' : '正在阅读 · ' + entries[model.entry].section) : '封面 · 等待展开';
    root.removeAttribute('aria-busy');
    syncControls();
    syncAccessibility();
    commitLocation();
  }
  function restore(snapshot, initial = false) {
    if (running) return;
    const data = snapshot?.privateContent ?? snapshot;
    if (!preferenceFromStorage && data?.preferences?.remember === true && (data.preferences.mode === 'fixed' || data.preferences.mode === 'random')) {
      Object.assign(preferences,data.preferences);
      preferences.material = Object.hasOwn(titles,preferences.material) ? preferences.material : null;
    }
    if (preferences.remember && preferences.mode === 'fixed' && preferences.material) model.material = preferences.material;
    if (data?.entryId && articleCache.has(data.entryId)) model.entry = entries.findIndex(entry => entry.id === data.entryId);
    if (!initial && data?.view === 'contents') model.view = 'contents';

    if (!initial && data && typeof data.opened === 'boolean') model.opened = data.opened;
    Object.assign(wanted,model);
    applyMaterial(model.material);
    renderEntry(model.entry);
    restState();
  }
  function save() {
    try {
      window.openai?.setWidgetState?.({ modelContent: { bookMaterial: titles[model.material], reading: model.view === 'contents' ? '目录' : entries[model.entry].section, interaction: '目录、翻页、换书、摄影画幅与装帧偏好' }, privateContent: { entryId: entries[model.entry]?.id, opened: model.opened, view: model.view, preferences: { ...preferences } } })?.catch(() => {});
    } catch (_) {}
  }
  function syncPreferencePanel() {
    rememberInput.checked = preferences.remember;
    preferenceMode.value = preferences.mode;
    preferenceMode.disabled = !preferences.remember;
    root.querySelectorAll('[data-pick-material]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.pickMaterial === model.material)));
    preferenceStatus.textContent = !preferences.remember ? '当前选择仅用于本次浏览。' : !storageAvailable ? '此环境无法长期保存，当前选择仍然有效。' : preferences.mode === 'random' ? '已记住：每次来访随机一本。' : '已记住：' + titles[preferences.material ?? model.material] + '。';
  }
  function persistPreferences(notify = true) {
    try {
      if (preferences.remember) {
        window.localStorage.setItem(preferenceKey, JSON.stringify({ version: 1, ...preferences }));
      } else window.localStorage.removeItem(preferenceKey);
      storageAvailable = true;
    } catch (_) { storageAvailable = false; }
    syncPreferencePanel();
    if (notify) save();
  }
  function showDialog(dialog) {
    if (dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open','');
  }
  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
  function showPhoto(index) {
    photoIndex = (Number(index) + photos.length) % photos.length;
    const photo = photos[photoIndex];
    const art = photoDialog.querySelector('.uf-photo-art');
    art.dataset.photo = String(photoIndex);
    art.style.setProperty('--uf-photo-ratio',photo.ratio);
    art.style.maxWidth = photo.width;
    art.querySelector('span').textContent = photo.label;
    art.setAttribute('aria-label',photo.info);
    photoDialog.querySelector('.uf-photo-info').textContent = photo.info;
    photoDialog.querySelector('.uf-photo-counter').textContent = `${photoIndex + 1} / ${photos.length}`;
    showDialog(photoDialog);
  }
  function checkVersion(token) {
    if (token !== runVersion) throw new Error('animation-interrupted');
  }
  async function animate(element, keyframes, duration, extra = {}, token = runVersion) {
    checkVersion(token);
    const options = { duration: duration * settings.duration, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards', ...extra };
    const a = element.animate(keyframes,options);
    activeAnimations.add(a);
    try {
      await a.finished;
      checkVersion(token);
      const end = keyframes[keyframes.length - 1];
      for (const [name,value] of Object.entries(end)) {
        if (name === 'offset' || name === 'easing' || name === 'composite') continue;
        element.style[name] = String(value);
      }
    } finally {
      a.cancel();
      activeAnimations.delete(a);
    }
  }
  function measureSlot(id) {
    const slot = choices.find(b => b.dataset.material === id).querySelector('.uf-mini').getBoundingClientRect();
    const front = root.querySelector('.uf-cover-front').getBoundingClientRect();
    return { x: slot.left + slot.width/2 - (front.left + front.width/2), y: slot.top + slot.height/2 - (front.top + front.height/2), s: slot.height / front.height };
  }
  const transform = (x,y,s,ry=0,rz=0) => `translate3d(${x}px,${y}px,0) scale(${s}) rotateY(${ry}deg) rotateZ(${rz}deg)`;
  function flightFrames(p, incoming) {
    const rest = { transform: transform(0,0,1), offset: incoming ? 1 : 0 };
    const home = { transform: transform(p.x,p.y,p.s,-16,-2), offset: incoming ? 0 : 1 };
    const arc = { transform: transform(p.x * .7 + (incoming ? 18 : -18), p.y * .48 - 38, incoming ? .67 : .6, incoming ? 15 : -12, incoming ? 7 : -8), offset: incoming ? .52 : .5 };
    return incoming ? [home,arc,rest] : [rest,arc,home];
  }
  function dust() {
    if (model.material !== 'magic' || motion.matches) return;
    animate(sparks,[{opacity:0,transform:'translateY(16px)'},{opacity:.65,offset:.3},{opacity:0,transform:'translateY(-25px)'}],850).catch(() => {});
  }
  function readingTransform() {
    return `translateX(${getComputedStyle(stage).getPropertyValue('--uf-anchor-x').trim() || '-50%'})`;
  }
  async function openBook(token, first) {
    checkVersion(token);
    root.dataset.mode = 'opening';
    status.textContent = first ? '封面展开，书页落定' : '展开，回到原来的位置';
    anchor.style.transform = 'translateX(-75%)';
    leaf.style.transform = 'rotateY(0deg)';
    dust();
    const length = first ? 1250 : 450;
    await Promise.all([
      animate(leaf,[{transform:'rotateY(0deg)'},{transform:'rotateY(-35deg)',offset:.22},{transform:'rotateY(-154deg)',offset:.76},{transform:'rotateY(-179.7deg)'}],length,{},token),
      animate(anchor,[{transform:'translateX(-75%)'},{transform:readingTransform()}],length,{},token),
      animate(flight,[{transform:first ? 'translateY(10px) scale(.96) rotateZ(-2deg)' : transform(0,0,1)},{transform:transform(0,0,1)}],length,{},token),
      animate(spine,[{opacity:1},{opacity:0}],length * .6,{},token),
      animate(shadow,[{opacity:.3},{opacity:1}],length,{},token)
    ]);
    model.opened = true;
  }
  async function changeBook(token) {
    const old = model.material;
    root.dataset.mode = 'changing';
    status.textContent = '合上当前书';
    if (model.opened) {
      dust();
      await Promise.all([
        animate(leaf,[{transform:'rotateY(-179.7deg)'},{transform:'rotateY(-90deg)',offset:.55},{transform:'rotateY(0deg)'}],340,{},token),
        animate(anchor,[{transform:readingTransform()},{transform:'translateX(-75%)'}],340,{},token),
        animate(spine,[{opacity:0},{opacity:1}],290,{},token),
        animate(shadow,[{opacity:1},{opacity:.3}],340,{},token)
      ]);
    } else {
      leaf.style.transform = 'rotateY(0deg)';
      anchor.style.transform = 'translateX(-75%)';
    }
    checkVersion(token);
    model.opened = false;
    const outgoing = measureSlot(old);
    status.textContent = '飞回书架';
    await animate(flight,flightFrames(outgoing,false),480,{},token);
    flight.style.opacity = '0';
    choices.find(b => b.dataset.material === old).querySelector('.uf-mini').style.opacity = '1';
    const id = wanted.material;
    applyMaterial(id);
    choices.find(b => b.dataset.material === id).querySelector('.uf-mini').style.opacity = '0';
    flight.style.transform = '';
    const incoming = measureSlot(id);
    flight.style.transform = transform(incoming.x,incoming.y,incoming.s,-16,-2);
    flight.style.opacity = '1';
    status.textContent = '取出' + titles[id];
    await animate(flight,flightFrames(incoming,true),540,{easing:'cubic-bezier(.25,.05,.2,1)'},token);
    checkVersion(token);
    if (wanted.opened) await openBook(token,false);
  }
  async function turnTo(index,token,view) {
    root.dataset.mode = 'flipping';
    const previous = model.view === 'contents' ? 0 : model.entry + 1;
    const next = view === 'contents' ? 0 : index + 1;
    const forward = next > previous;
    const distance = Math.max(1,Math.abs(next - previous));
    const count = Math.min(5,distance);
    status.textContent = view === 'contents' ? '翻回目录' : distance === 1 ? '翻过一页' : '连续翻阅，停在目标页';
    rememberPosition();
    const sourceOffset = pageContent.scrollTop;
    const source = pageContent.innerHTML;
    const target = viewHtml(view,index);
    const sheets = [];
    for (let i = 0; i < count; i++) {
      const sheet = document.createElement('div');
      sheet.className = 'uf-turn-sheet';
      sheet.style.zIndex = String(forward ? 30 - i : 30 + i);
      const z = 1 + (forward ? count - i : i) * .3;
      sheet.style.transform = `translateZ(${z}px) rotateY(${forward ? 0 : -179.7}deg)`;
      const face = forward ? (i === 0 ? source : ghostHtml()) : (i === count - 1 ? target : ghostHtml());
      sheet.innerHTML = `<div class="uf-turn-front uf-paper"><div class="uf-turn-snapshot">${face}</div></div><div class="uf-turn-back uf-paper">${ghostHtml()}</div>`;
      const snapshot = sheet.querySelector('.uf-turn-snapshot');
      snapshot.scrollTop = forward && i === 0 ? sourceOffset : positions.get(entries[index]?.id) ?? 0;
      turnLayer.appendChild(sheet);
      sheets.push(sheet);
    }
    if (forward) renderEntry(index,view);
    await Promise.all(sheets.map((sheet,i) => {
      const z = 1 + (forward ? count - i : i) * .3;
      const start = forward ? 0 : -179.7;
      const finish = forward ? -179.7 : 0;
      return animate(sheet,[
        {transform:`translateZ(${z}px) rotateY(${start}deg) skewY(0deg) scaleX(1)`},
        {transform:`translateZ(${z + 4}px) rotateY(-87deg) skewY(${forward ? -1.5 : 1.5}deg) scaleX(.96)`,offset:.48},
        {transform:`translateZ(${z}px) rotateY(${finish}deg) skewY(0deg) scaleX(1)`}
      ],distance === 1 ? 370 : 340,{delay:i * 62 * settings.duration,easing:'cubic-bezier(.28,.04,.24,1)'},token);
    }));
    checkVersion(token);
    model.entry = index;
    model.view = view;
    renderEntry(index);
    turnLayer.replaceChildren();
  }
  function snapToWanted() {
    if (wanted.view === 'entry' && !articleCache.has(entries[wanted.entry].id)) {
      model.material = wanted.material;
      model.opened = wanted.opened;
    } else Object.assign(model,wanted);
    applyMaterial(model.material);
    renderEntry(model.entry);
    restState();
  }
  async function pump() {
    syncControls();
    if (running) return;
    if ((wanted.view === 'contents' || articleCache.has(entries[wanted.entry].id)) && (motion.matches || typeof flight.animate !== 'function')) {
      snapToWanted();
      save();
      return;
    }
    running = true;
    const token = ++runVersion;
    root.setAttribute('aria-busy','true');
    try {
      while (model.material !== wanted.material || model.opened !== wanted.opened || model.entry !== wanted.entry || model.view !== wanted.view) {
        checkVersion(token);
        if (wanted.view === 'entry' && !articleCache.has(entries[wanted.entry].id)) {
          const requested = wanted.entry;
          try { await loadArticle(requested); }
          catch (error) {
            if (token !== runVersion || requested !== wanted.entry || wanted.view !== 'entry') continue;
            Object.assign(wanted,model);
            throw error;
          }
          checkVersion(token);
          if (requested !== wanted.entry || wanted.view !== 'entry') continue;
        }
        if (motion.matches || typeof flight.animate !== 'function') { snapToWanted(); break; }
        if (model.material !== wanted.material) await changeBook(token);
        else if (!model.opened && wanted.opened) await openBook(token,true);
        else if (model.entry !== wanted.entry || model.view !== wanted.view) {
          if (model.opened) await turnTo(wanted.entry,token,wanted.view);
          else { model.entry = wanted.entry; model.view = wanted.view; renderEntry(model.entry); }
        }
      }
    } catch (error) {
      if (token === runVersion) {
        snapToWanted();
        if (error.message !== 'animation-interrupted') {
          root.dataset.loadError = 'true';
        }
      }
    } finally {
      if (token === runVersion) {
        running = false;
        restState();
        if (root.dataset.loadError) {
          status.textContent = '文章加载失败，请重试；也可以直接打开文章链接。';
          delete root.dataset.loadError;
        }
        save();
      } else if (!running) {
        // A resize can interrupt while a network request is still pending.
        // Resume the latest request after that abandoned operation settles.
        pump();
      }
    }
  }
  function requestEntry(index) {
    wanted.entry = indexOfEntry(index);
    wanted.view = 'entry';
    wanted.opened = true;
    return pump();
  }
  function requestContents() {
    wanted.view = 'contents';
    wanted.opened = true;
    return pump();
  }
  function requestMaterial(id) {
    if (!Object.hasOwn(titles,id)) return;
    wanted.material = id;
    wanted.opened = true;
    if (preferences.remember && preferences.mode === 'fixed') {
      preferences.material = id;
      persistPreferences(false);
    }
    pump();
  }
  choices.forEach(button => button.addEventListener('click', () => requestMaterial(button.dataset.material)));
  openButton.addEventListener('click', () => { wanted.opened = true; pump(); });
  previousButton.addEventListener('click', () => wanted.entry === 0 ? requestContents() : requestEntry(wanted.entry - 1));
  nextButton.addEventListener('click', () => requestEntry(wanted.view === 'contents' ? 0 : wanted.entry + 1));
  destination.addEventListener('change', () => destination.value === 'contents' ? requestContents() : requestEntry(destination.value));
  function navigateLink(event) {
    const anchorLink = event.target.closest?.('a');
    if (anchorLink && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && (event.button == null || event.button === 0) && !anchorLink.target && !anchorLink.hasAttribute('download')) {
      const url = new URL(anchorLink.href,window.location.href);
      if (url.origin === window.location.origin) {
        const index = entries.findIndex(entry => pathOf(entry.href) === pathOf(url.href));
        if (index >= 0) {
          event.preventDefault(); pendingHash = url.hash;
          if (model.view === 'entry' && model.entry === index && !running) {
            if (url.hash) window.history.pushState({},'',url.href);
            commitLocation();
          } else requestEntry(index);
          return true;
        }
        if (pathOf(url.href) === homePath && !url.hash) { event.preventDefault(); requestContents(); return true; }
      }
    }
    return false;
  }
  document.addEventListener('click',event => {
    if (!root.contains(event.target)) navigateLink(event);
  });
  root.addEventListener('click',event => {
    if (navigateLink(event)) return;
    const button = event.target.closest?.('button');
    if (!button || !root.contains(button)) return;
    if (button.hasAttribute('data-entry') && !button.disabled) requestEntry(button.dataset.entry);
    else if (button.dataset.view === 'contents') requestContents();
    else if (button.hasAttribute('data-photo')) showPhoto(button.dataset.photo);
    else if (button.hasAttribute('data-project')) showDialog(projectDialog);
    else if (button.hasAttribute('data-close-dialog')) closeDialog(button.closest('dialog'));
    else if (button.hasAttribute('data-pick-material')) {
      closeDialog(appearanceDialog);
      requestMaterial(button.dataset.pickMaterial);
    }
  });
  root.querySelector('.uf-appearance-trigger').addEventListener('click', () => { syncPreferencePanel(); showDialog(appearanceDialog); });
  root.querySelector('.uf-random-book').addEventListener('click', () => {
    const candidates = materials.filter(id => id !== wanted.material);
    closeDialog(appearanceDialog);
    requestMaterial(candidates[Math.floor(Math.random() * candidates.length)]);
  });
  rememberInput.addEventListener('change', () => {
    preferences.remember = rememberInput.checked;
    preferences.material = wanted.material;
    persistPreferences();
  });
  preferenceMode.addEventListener('change', () => {
    preferences.mode = preferenceMode.value === 'random' ? 'random' : 'fixed';
    preferences.material = wanted.material;
    persistPreferences();
  });
  root.querySelector('.uf-photo-prev').addEventListener('click', () => showPhoto(photoIndex - 1));
  root.querySelector('.uf-photo-next').addEventListener('click', () => showPhoto(photoIndex + 1));
  photoDialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      showPhoto(photoIndex + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  [appearanceDialog,photoDialog,projectDialog].forEach(dialog => dialog.addEventListener('click', event => {
    if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeDialog(dialog);
    }
  }));
  function interruptForResize() {
    if (!running) { syncAccessibility(); return; }
    runVersion++;
    activeAnimations.forEach(a => a.cancel());
    activeAnimations.clear();
    running = false;
    snapToWanted();
  }
  window.addEventListener('popstate', () => {
    navigationMode = 'pop'; pendingHash = window.location.hash;
    const index = entries.findIndex(entry => pathOf(entry.href) === pathOf(window.location.href));
    if (index >= 0) requestEntry(index).then(() => commitLocation());
    else if (pathOf(window.location.href) === homePath) requestContents();
    else window.location.reload();
  });
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  restore(window.openai?.widgetState,true);
  window.addEventListener('openai:set_globals', e => restore(e.detail?.globals?.widgetState));
  let width = root.getBoundingClientRect().width;
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(records => {
      const updated = records[0]?.contentRect.width ?? width;
      if (Math.abs(updated - width) > 1) { width = updated; interruptForResize(); }
    });
    observer.observe(root);
  } else window.addEventListener('resize', interruptForResize);
  motion.addEventListener('change', () => { if (motion.matches) interruptForResize(); });
  if (globalThis.Tweak) {
    const tweak = new Tweak({ container: root, onChange: () => {
      root.dataset.single = String(settings.singlePage);
      interruptForResize();
    } });
    tweak.addSlider(settings,'duration',{label:'动效时长倍率',min:.7,max:1.5,step:.1});
    tweak.addToggle(settings,'singlePage',{label:'预览手机单页'});
  }
})();
