const $=id=>document.getElementById(id);
let ui='zh';try{ui=localStorage.getItem('unfold-admin-language')==='en'?'en':'zh'}catch{}
const T=(zh,en)=>ui==='en'?en:zh;
let current=null,state={},language='zh',texts={zh:{},en:{}},dirty=false,busy=false,pending=0,photos=[],cover='',items=[],polling;
let latestJobs = null;
let operation = null;
let jobsPage = 1;
let jobsPageSize = 5;
try {
  const savedSize = Number(localStorage.getItem('unfold-jobs-page-size'));
  if ([5, 10, 25, 100].includes(savedSize)) jobsPageSize = savedSize;
} catch {}
let siteSettings = { initialized: true, descriptionZh: '', descriptionEn: '', socialImageMode: 'none', socialImage: '' };
let siteSocialImage = '';
const compactLayout = window.matchMedia?.('(max-width: 700px)');
const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)');

function updateSidebarLayout() {
  $('content-sidebar').open = !compactLayout?.matches;
}
function focusEditor() {
  if (compactLayout?.matches) $('content-sidebar').open = false;
  $('editor-title').focus();
}
updateSidebarLayout();
compactLayout?.addEventListener('change', updateSidebarLayout);
function syncTheme() {
  const theme = document.documentElement.getAttribute('data-theme');
  const dark = theme === 'dark' || (theme !== 'light' && systemDark?.matches);
  const button = $('admin-theme');
  button.setAttribute('aria-pressed', String(!!dark));
  button.textContent = dark ? T('浅色模式', 'Light mode') : T('暗色模式', 'Dark mode');
}
systemDark?.addEventListener('change', syncTheme);
$('admin-theme').onclick = () => {
  const theme = $('admin-theme').getAttribute('aria-pressed') === 'true' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('unfold-theme', theme); } catch {}
  syncTheme();
};

function entryTitle(doc) {
  return (ui === 'en' ? doc.english?.title || doc.title : doc.title || doc.english?.title)?.trim() ||
    T('未命名草稿', 'Untitled draft');
}
function savedTime(doc, entryState) {
  return entryState.savedAt || doc.updatedAt || doc.createdAt || '';
}
function savedTimeLabel(doc, entryState) {
  const stamp = Date.parse(savedTime(doc, entryState));
  if (!Number.isFinite(stamp)) return '';
  return new Date(stamp).toLocaleString(ui === 'en' ? 'en-GB' : 'zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}
function documentMetrics(body, alternate, assets, coverID) {
  const plainText = (body || '')
    .replace(/<!--[^]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s<>]+/g, '');
  const letters = plainText.match(/\p{Script=Han}/gu)?.length || 0;
  const words = plainText.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length || 0;
  const images = new Set([coverID, ...assets.map(image => image.asset)].filter(Boolean));
  for (const text of [body, alternate]) {
    for (const image of (text || '').matchAll(/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))/g)) {
      images.add((image[1] || image[2]).replace(/^(?:asset:|\/media\/)/, ''));
    }
  }
  const count = letters + words;
  return T(count + ' 字 · ' + images.size + ' 张图片',
    count + (count === 1 ? ' word' : ' words') + ' · ' + images.size + (images.size === 1 ? ' image' : ' images'));
}
function renderEditorMetrics() {
  const alternate = texts[language === 'zh' ? 'en' : 'zh']?.body;
  $('editor-metrics').textContent = documentMetrics($('body').value, alternate, photos, cover);
}
function showSaveState() {
  const savedAt = current?.id ? savedTimeLabel(current, state) : '';
  const label = dirty ? T('有未保存的修改', 'Unsaved changes')
    : current?.id ? T('草稿已保存', 'Draft saved') : T('尚未保存', 'Not saved yet');
  $('state').textContent = savedAt ? label + ' · ' + savedAt : label;
}

function syncNoticeOffset() {
  document.documentElement.style.setProperty('--notice-height', $('message').getBoundingClientRect().height + 'px');
}
const noticeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(syncNoticeOffset) : null;
noticeObserver?.observe($('message'));
addEventListener('resize', syncNoticeOffset);
function notice(text) {
  $('message').textContent = text;
  syncNoticeOffset();
}
function changed(){dirty=true;showSaveState();renderEditorMetrics()}
function capture(){texts[language]={title:$('title').value,summary:$('summary').value,body:$('body').value}}
function kind(){return document.querySelector('[name="kind"]:checked')?.value||'post'}
function showKind() {
  const isPhoto = kind() === 'photo';
  $('album-section').hidden = !isPhoto;
  $('article-group').hidden = isPhoto;
  $('tag-assistant').hidden = isPhoto;
}
function contentLanguageName(locale) {
  return locale === 'en' ? T('英文', 'English') : T('中文', 'Chinese');
}
function translationTarget() {
  return language === 'zh' ? 'en' : 'zh';
}
function preview(){const p=$('live-preview');if(!$('body').value.trim()){p.textContent=T('正文预览会显示在这里。','Your text preview appears here.');return}if(!window.UnfoldMarkdown){p.textContent=T('可使用整页预览检查内容。','Use full-page preview to check this entry.');return}p.innerHTML=window.UnfoldMarkdown.render($('body').value);p.querySelectorAll?.('img[title]').forEach(img=>{const caption=img.getAttribute('title');if(!caption)return;img.removeAttribute('title');const fig=document.createElement('figure'),cap=document.createElement('figcaption');cap.textContent=caption;const parent=img.parentElement;if(parent&&parent.tagName==='P'&&parent.childNodes.length===1){parent.replaceWith(fig);fig.append(img,cap)}else{img.replaceWith(fig);fig.append(img,cap)}});p.querySelectorAll('a').forEach(a=>{a.target='_blank';a.rel='noopener noreferrer'})}
function showText() {
  for (const key of ['title', 'summary', 'body']) $(key).value = texts[language]?.[key] || '';
  const english = language === 'en';
  const target = contentLanguageName(translationTarget());
  $('edit-zh').setAttribute('aria-selected', String(!english));
  $('edit-en').setAttribute('aria-selected', String(english));
  $('title-label').textContent = english ? T('英文标题', 'English title') : T('中文标题', 'Chinese title');
  $('summary-label').textContent = english ? T('英文简介（选填）', 'English summary (optional)') : T('中文简介（选填）', 'Chinese summary (optional)');
  $('body-label').textContent = english ? T('英文正文', 'English text') : T('中文正文', 'Chinese text');
  $('translation-state').textContent = texts.en.title || texts.en.body
    ? T('已填写英文版本', 'English version available')
    : T('英文版本尚未填写', 'English version not written yet');
  $('ai-translate').textContent = T('翻译成' + target, 'Translate to ' + target);
  $('translation-help').textContent = T(
    '翻译当前的标题、简介和正文，填入' + target + '草稿。',
    'Translate this title, summary and body into the ' + target + ' draft.'
  );
  showKind();
  renderTagTranslations();
  preview();
  renderEditorMetrics();
  renderOperation();
}
function localize(){document.documentElement.lang=ui==='en'?'en':'zh-CN';document.querySelectorAll('[data-i18n]').forEach(e=>{e.dataset.zh??=e.textContent;e.textContent=ui==='en'?(AdminWords[e.dataset.i18n]||e.dataset.zh):e.dataset.zh});document.querySelectorAll('[data-placeholder]').forEach(e=>{e.dataset.zhPlaceholder??=e.getAttribute('placeholder')||({findEntry:'查找文章或相册',titlePlaceholder:'给这篇内容起个标题',summaryPlaceholder:'用一两句话介绍这篇内容',projectExample:'例如：旅行记录、读书笔记',tagsExample:'例如：摄影，随笔',bodyPlaceholder:'直接写正文，或粘贴已有文字。图片可直接 Ctrl+V 粘贴或拖进来。'}[e.dataset.placeholder]||'');e.placeholder=ui==='en'?(AdminWords[e.dataset.placeholder]||e.dataset.zhPlaceholder):e.dataset.zhPlaceholder});$('ui-zh').setAttribute('aria-pressed',String(ui==='zh'));$('ui-en').setAttribute('aria-pressed',String(ui==='en'));$('view-site').href=ui==='en'?'/en/':'/';document.title='Unfold · '+T('内容管理','Content manager');syncTheme();showText();renderPhotos();renderCover();renderItems();showSaveState()}
function friendly(error){const text=error.message||String(error);const aiErrors=[['configure an AI provider first','请先配置 AI 服务。','Configure an AI provider first.'],['AI provider connection failed','无法连接模型服务或请求超时，请检查服务地址。','The provider could not be reached or timed out. Check its URL.'],['AI output is not valid JSON','模型没有返回有效 JSON，请开启 JSON 输出或换一个模型。','The model did not return valid JSON. Enable JSON output or choose another model.'],['AI tag translation is incomplete','模型返回的标签译文不完整，标签已保留。','The tag translation is incomplete. Your tags were kept.'],['AI translation is incomplete','模型返回的翻译不完整，原文已保留。','The translation is incomplete. Your original text was kept.'],['AI translation dropped an image','模型遗漏了图片引用，原文已保留。','The model dropped an image reference. Your original text was kept.'],['invalid provider URL or model','请填写完整的 http/https 服务地址和模型名称。','Enter a complete http/https provider URL and model ID.'],['AI output was truncated','模型输出被截断，请分段翻译或调整模型设置。','The model output was truncated. Translate a shorter passage or adjust the model.'],['AI did not return usable tags','模型没有生成有效标签，请补充项目描述后重试。','The model returned no usable tags. Add a project description and retry.']];for(const [key,zh,en] of aiErrors)if(text.includes(key))return T(zh,en);if(text.includes('AI provider returned HTTP'))return T('模型服务返回错误，请检查密钥、模型名称，以及 JSON 输出开关。','The provider returned an error. Check the key, model ID and JSON output setting.')+' '+text.match(/HTTP \d+/)?.[0];if(text.includes('invalid token'))return T('访问密钥不正确。','Incorrect access key.');if(text.includes('401'))return T('请重新登录。','Please sign in again.');if(text.includes('draft changed'))return T('内容在别处被修改，请重新打开后保存。','This entry changed elsewhere. Reopen it before saving.');if(text.includes('invalid slug'))return T('网址可留空；自定义时使用小写字母、数字和短横线。','Leave the address blank, or use lowercase letters, numbers and hyphens.');if(text.includes('URL separators'))return T('项目名和标签请去掉 /、#、? 等符号。','Remove /, #, ? and similar separators from tags.');return text}
async function api(path, options = {}) {
  let response;
  try { response = await fetch(path, {...options, headers: {...(options.body instanceof FormData ? {} : {'Content-Type':'application/json'}), ...options.headers}}); }
  catch { throw Error(T('网络连接失败，内容已保留，请重试。', 'Connection failed. Your content was kept; please retry.')); }
  const raw = await response.text();
  let value;
  try { value = JSON.parse(raw); }
  catch {
    throw Error(T('服务器暂时无法完成请求，内容已保留，请稍后重试。', 'The server could not complete this request. Your content was kept; retry shortly.') + ' (HTTP ' + response.status + ')');
  }
  if (!response.ok) throw Error(response.status + ': ' + (typeof value?.error === 'string' ? value.error.slice(0, 500) : T('请求失败', 'Request failed')));
  return value;
}
function syncButtons(){document.querySelectorAll('.action-bar button, .entry-list button, #create, #tag-translations button').forEach(b=>b.disabled=busy||pending>0);$('complete-tags').disabled=busy||pending>0||!missingTagLabels().length}
function action(fn){return async event=>{event?.preventDefault();if(busy)return;busy=true;$('editor').inert=true;syncButtons();try{await fn(event)}catch(error){notice(friendly(error))}finally{busy=false;$('editor').inert=false;syncButtons()}}}
function maySwitch(){if(pending){notice(T('请等图片上传完成。','Wait for image uploads to finish.'));return false}return !dirty||confirm(T('当前修改尚未保存，确定切换内容？','Discard unsaved changes and switch entries?'))}
function button(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b}
function paragraph(parent,text,cls){const p=document.createElement('p');p.textContent=text;if(cls)p.className=cls;parent.append(p);return p}
function isDraft({state}) {
  return !!state.draft && state.draft !== state.published;
}
function entryButton({document: entry, state: savedState}) {
  const item = button('', () => {
    if (busy) return;
    if (current?.id !== entry.id) {
      if (!maySwitch()) return;
      fill(entry, savedState);
      renderItems();
    }
    focusEditor();
  });
  item.disabled = busy || pending > 0;
  const selected = current?.id === entry.id;
  if (selected) {
    item.className = 'active';
    item.setAttribute('aria-current', 'true');
  }
  const title = document.createElement('span');
  title.textContent = entryTitle(entry);
  const badge = document.createElement('small');
  const kindLabel = entry.kind === 'photo' ? T('摄影', 'Photography') : T('文章', 'Article');
  const status = selected ? T('正在编辑', 'Editing') : savedState.published && isDraft({state: savedState})
    ? T('有未发布修改', 'Unpublished changes')
    : '';
  badge.textContent = status ? kindLabel + ' · ' + status : kindLabel;
  const metrics = document.createElement('small');
  const preferEnglish = ui === 'en' && !!entry.english?.body;
  const body = preferEnglish ? entry.english.body : entry.body;
  const alternate = preferEnglish ? entry.body : entry.english?.body;
  const time = savedTimeLabel(entry, savedState);
  metrics.textContent = [time, documentMetrics(body, alternate, entry.gallery || [], entry.cover)].filter(Boolean).join(' · ');
  item.append(title, badge, metrics);
  return item;
}
function renderItems() {
  const search = $('entry-search');
  search.setAttribute('aria-label', T('查找文章或相册', 'Find an article or album'));
  search.hidden = items.length < 2;
  const query = search.hidden ? '' : search.value.trim().toLocaleLowerCase();
  if (search.hidden) search.value = '';
  const drafts = $('drafts-list');
  const published = $('entries');
  drafts.replaceChildren();
  published.replaceChildren();
  let draftCount = 0;
  let publishedCount = 0;
  for (const entry of items) {
    const {title = '', english} = entry.document;
    if (query && !(title + ' ' + (english?.title || '') + ' ' + entryTitle(entry.document)).toLocaleLowerCase().includes(query)) continue;
    if (isDraft(entry)) {
      drafts.append(entryButton(entry));
      draftCount++;
    } else {
      published.append(entryButton(entry));
      publishedCount++;
    }
  }
  $('published-list-section').hidden = !publishedCount;
  const summary = document.querySelector('#content-sidebar > summary');
  if (summary) summary.textContent = T('草稿与内容', 'Drafts and content') + ' (' + items.length + ')';
  const empty = $('entry-empty');
  empty.hidden = draftCount > 0;
  empty.textContent = query
    ? T('没有匹配的草稿。', 'No drafts match your search.')
    : T('还没有草稿。', 'No drafts yet.');
}
async function list() {
  const index = await api('/api/entries');
  items = await Promise.all(Object.keys(index.entries).map(id => api('/api/entries/' + id)));
  const timestamp = ({document, state}) => Date.parse(savedTime(document, state)) || 0;
  items.sort((a, b) => timestamp(b) - timestamp(a));
  renderItems();
  updateTagCatalog();
}
function fill(d,s={}){if(!d.id||d.id!==current?.id)$('ai-note').value='';$('ai-tag-status').textContent='';$('ai-translation-status').textContent='';current=d;state=s;tagPairs=new Map((d.tags||[]).map((key,i)=>[key,documentTagLabels(d,key,i)]));texts={zh:{title:d.title||'',summary:d.summary||'',body:d.body||''},en:{title:d.english?.title||'',summary:d.english?.summary||'',body:d.english?.body||''}};language='zh';photos=(d.gallery||[]).map(p=>({...p}));cover=d.cover||'';$('category').value=d.category||'';$('slug').value=d.slug||'';$('slug').disabled=!!d.publishedAt;document.querySelector('[name="kind"][value="'+(d.kind==='photo'?'photo':'post')+'"]').checked=true;document.querySelectorAll('[name="kind"]').forEach(e=>e.disabled=!!d.publishedAt);$('project-name').value=d.tags?.[0]||'';$('tags').value=(d.tags||[]).slice(1).join(', ');$('source-url').value=d.project?.source||'';$('demo-url').value=d.project?.demo||'';$('stack').value=(d.project?.stack||[]).join(', ');$('revisions').replaceChildren();dirty=false;showSaveState();$('withdraw').hidden=!state.published;showText();renderPhotos();renderCover()}
function tags(){return [...new Set([$('project-name').value.trim(),...$('tags').value.split(/[,，]/).map(s=>s.trim())].filter(Boolean).map(canonicalTag))]}
async function save({announce = true} = {}) {
  if (pending) throw Error(T('请等图片上传完成。', 'Wait for uploads to finish.'));
  capture();
  if (!$('editor').reportValidity()) throw Error(T('请检查网址或链接格式。', 'Check the page address and URL fields.'));
  const labels = tags();
  const labelPairs = labels.map(key=>({key,...tagLabelsFor(key)}));
  if(labelPairs.some(tag=>!tag.zh&&!tag.en))throw Error(T('每个标签至少填写一种语言。','Give each tag at least one language label.'));
  const d = {...current, title:texts.zh.title.trim(), summary:texts.zh.summary, body:texts.zh.body,
    slug:$('slug').value.trim(), kind:current?.publishedAt ? current.kind : kind(), tags:labels, tagLabels:labelPairs,
    category:$('category').value.trim(), cover, gallery:photos.map(p => ({...p}))};
  const translated = labelPairs.map(tag=>tag.en);
  if (texts.en.title || texts.en.summary || texts.en.body || translated.some(Boolean)) d.english = {...texts.en, tags:translated};
  else delete d.english;
  const project = {...(current?.project || {})};
  for (const [id, key] of [['source-url','source'], ['demo-url','demo']]) {
    if ($(id).value.trim()) project[key] = $(id).value.trim();
    else delete project[key];
  }
  project.stack = $('stack').value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  if (project.source || project.demo || project.stack.length) d.project = project;
  else delete d.project;
  const saved = await api('/api/entries' + (current?.id ? '/' + current.id : ''), {
    method:current?.id ? 'PUT' : 'POST',
    body:JSON.stringify(current?.id ? {document:d, expectedRevision:current.revision} : d)
  });
  const selected = language;
  fill(saved, state);
  language = selected;
  showText();
  await list();
  state = items.find(item => item.document.id === saved.id)?.state || state;
  showSaveState();
  if (announce) notice(T('草稿已保存。', 'Draft saved.'));
  return saved;
}
function photoInput(parent,label,value,set,example=''){const l=document.createElement('label'),s=document.createElement('span'),i=document.createElement('input');s.textContent=label;i.value=value||'';i.placeholder=example;i.oninput=()=>{set(i.value);changed()};l.append(s,i);parent.append(l)}
function renderPhotos(){$('gallery').replaceChildren();photos.forEach((p,index)=>{const card=document.createElement('article');card.className='album-card';const img=document.createElement('img');img.src='/api/media/'+p.asset;img.alt=p.alt||p.caption||'';const info=document.createElement('div'),controls=document.createElement('div');controls.className='controls';controls.append(button(cover===p.asset?T('当前封面','Current cover'):T('设为封面','Use as cover'),()=>{cover=p.asset;renderCover();renderPhotos();changed()}),button(T('上移','Move up'),()=>{if(index){[photos[index-1],photos[index]]=[photos[index],photos[index-1]];renderPhotos();changed()}}),button(T('下移','Move down'),()=>{if(index<photos.length-1){[photos[index+1],photos[index]]=[photos[index],photos[index+1]];renderPhotos();changed()}}),button(T('移除','Remove'),()=>{photos.splice(index,1);renderPhotos();changed()}));info.append(controls);const suffix=language==='en'?'En':'';photoInput(info,T('照片说明（选填）','Caption (optional)'),p['caption'+suffix],v=>p['caption'+suffix]=v,T('这张照片拍了什么？','What is in this photo?'));photoInput(info,T('图片描述（选填，供读屏使用）','Image description (optional, for screen readers)'),p['alt'+suffix],v=>p['alt'+suffix]=v);const details=document.createElement('details'),summary=document.createElement('summary'),fields=document.createElement('div');summary.textContent=T('拍摄信息（选填）','Camera details (optional)');fields.className='field-grid';details.append(summary,fields);for(const [key,zh,en,example] of [['focalLength','焦距','Focal length','50 mm'],['iso','ISO','ISO','ISO 200'],['aperture','光圈','Aperture','f/8'],['shutter','快门','Shutter','1/125 s'],['flash','闪光灯','Flash','Did not fire']])photoInput(fields,T(zh,en),p[key],v=>p[key]=v,example);info.append(details);card.append(img,info);$('gallery').append(card)})}
function renderCover(){$('cover-preview').replaceChildren();if(!cover)return;const img=document.createElement('img');img.src='/api/media/'+cover;img.alt=T('封面','Cover');$('cover-preview').append(img,button(T('移除','Remove'),()=>{cover='';renderCover();renderPhotos();changed()}))}
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const TARGET_STANDARD_BYTES = 1 * 1024 * 1024;
const TARGET_HIGHRES_BYTES = 4 * 1024 * 1024;
function uploadTargetBytes() {
  return $('upload-hq')?.checked ? TARGET_HIGHRES_BYTES : TARGET_STANDARD_BYTES;
}
function isSupportedImageFile(file) {
  return /^image\/(jpe?g|png|gif|webp)$/i.test(file?.type || '') ||
    (!file?.type && /\.(jpe?g|png|gif|webp)$/i.test(file?.name || ''));
}
async function decodeImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = url;
    });
    return { source: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height, close: () => {} };
  } finally {
    URL.revokeObjectURL(url);
  }
}
function canvasToWebP(canvas, quality) {
  return new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
}
async function prepareImageForUpload(file) {
  if (!isSupportedImageFile(file)) {
    throw Error(T('请使用 JPEG、PNG、GIF 或 WebP 图片。', 'Use a JPEG, PNG, GIF or WebP image.'));
  }
  const canCanvasWebP = typeof document !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' &&
    (typeof createImageBitmap === 'function' || typeof Image === 'function');
  const isGif = /^image\/gif$/i.test(file.type || '') || /\.gif$/i.test(file.name || '');
  if (isGif || !canCanvasWebP) {
    if (file.size > MAX_UPLOAD_BYTES) {
      throw Error(T('请使用 20 MiB 以内的图片。', 'Use an image under 20 MiB.'));
    }
    return file;
  }
  const targetBytes = uploadTargetBytes();
  const decoded = await decodeImageSource(file);
  try {
    const scales = [1, 0.85, 0.7, 0.55, 0.4, 0.28, 0.18, 0.12];
    const qualities = [0.86, 0.76, 0.65, 0.52, 0.4, 0.28, 0.16];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    let lastBlob = null;
    for (const scale of scales) {
      canvas.width = Math.max(1, Math.round(decoded.width * scale));
      canvas.height = Math.max(1, Math.round(decoded.height * scale));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
      for (const quality of qualities) {
        const blob = await canvasToWebP(canvas, quality);
        if (!blob) continue;
        lastBlob = blob;
        if (blob.size <= targetBytes) {
          const baseName = (file.name || 'image').replace(/\.[^.]+$/, '');
          return new File([blob], baseName + '.webp', { type: 'image/webp' });
        }
      }
    }
    if (lastBlob) {
      const baseName = (file.name || 'image').replace(/\.[^.]+$/, '');
      return new File([lastBlob], baseName + '.webp', { type: 'image/webp' });
    }
    return file;
  } finally {
    decoded.close();
  }
}
async function upload(file){
  const prepared = await prepareImageForUpload(file);
  const form=new FormData();
  form.append('file', prepared);
  if (prepared !== file && file.size <= MAX_UPLOAD_BYTES && typeof createImageBitmap === 'function') {
    // Bake orientation into pixels before removing all image-container metadata.
    const master=await decodeImageSource(file);
    try {
      const canvas=document.createElement('canvas');canvas.width=master.width;canvas.height=master.height;
      canvas.getContext('2d').drawImage(master.source,0,0,canvas.width,canvas.height);
      const blob=await canvasToWebP(canvas,1);
      if(blob && blob.size<=MAX_UPLOAD_BYTES) form.append('original',new File([blob],'master.webp',{type:'image/webp'}));
    } finally { master.close(); }
  }
  if (!/^image\/gif$/i.test(file.type || '') && !/\.gif$/i.test(file.name || '') && typeof createImageBitmap === 'function') {
    const decoded = await decodeImageSource(prepared);
    try {
      for (const width of [480,960,1600]) {
        if (decoded.width < width) continue;
        const canvas=document.createElement('canvas');canvas.width=width;canvas.height=Math.max(1,Math.round(decoded.height*width/decoded.width));
        canvas.getContext('2d').drawImage(decoded.source,0,0,canvas.width,canvas.height);
        const blob=await canvasToWebP(canvas,.82);
        if (blob && blob.size < MAX_UPLOAD_BYTES) form.append('display'+width,new File([blob],'display.webp',{type:'image/webp'}));
      }
    } finally { decoded.close(); }
  }
  return api('/api/media',{method:'POST',body:form});
}
function replaceUpload(locale,marker,value){const body=locale===language?$('body').value:(texts[locale].body||'');texts[locale].body=body.replace(marker,value);if(locale===language){$('body').value=texts[locale].body;preview()}changed()}
async function insertImages(files){if(busy||!files.length)return;const locale=language,markers=files.map(()=> '<!--upload-'+crypto.randomUUID()+'-->');$('body').setRangeText('\n\n'+markers.join('\n\n')+'\n',$('body').selectionStart,$('body').selectionEnd,'end');capture();changed();pending++;syncButtons();try{for(let i=0;i<files.length;i++){notice(T('正在上传图片…','Uploading images…'));try{const a=await upload(files[i]);const label=files[i].name.replace(/\.[^.]+$/,'').replace(/[\[\]\r\n]/g,'')||'image';replaceUpload(locale,markers[i],'!['+label+']('+a.reference+')')}catch(error){replaceUpload(locale,markers[i],'');throw Error(files[i].name+' · '+friendly(error))}}notice(T('图片已插入正文，记得保存草稿。','Images inserted. Save the draft to keep them.'))}catch(error){for(const marker of markers)replaceUpload(locale,marker,'');notice(T('图片上传失败：','Image upload failed: ')+friendly(error))}finally{pending--;syncButtons()}}
async function extractExif(file) {
  if (!file || typeof file.arrayBuffer !== 'function') return {};
  try {
    const buf = await file.slice(0, 262144).arrayBuffer();
    const view = new DataView(buf);
    if (view.byteLength < 12 || view.getUint16(0) !== 0xffd8) return {};
    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset);
      offset += 2;
      if (marker === 0xffe1) {
        if (offset + 8 > view.byteLength) break;
        const len = view.getUint16(offset);
        if (view.getUint32(offset + 2) === 0x45786966 && view.getUint16(offset + 6) === 0x0000) {
          return parseTiffExif(view, offset + 8, Math.min(view.byteLength, offset + len));
        }
        offset += len;
      } else if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) {
        break;
      } else {
        offset += view.getUint16(offset);
      }
    }
  } catch {}
  return {};
}
function parseTiffExif(view, tiffStart, limit) {
  if (tiffStart + 8 > limit) return {};
  const le = view.getUint16(tiffStart) === 0x4949;
  const u16 = p => (p + 2 <= limit ? view.getUint16(p, le) : 0);
  const u32 = p => (p + 4 <= limit ? view.getUint32(p, le) : 0);
  if (u16(tiffStart + 2) !== 42) return {};
  const readStr = (p, count) => {
    let out = '';
    for (let i = 0; i < count && p + i < limit; i++) {
      const c = view.getUint8(p + i);
      if (c === 0) break;
      out += String.fromCharCode(c);
    }
    return out.trim();
  };
  const readRational = p => {
    const num = u32(p);
    const den = u32(p + 4);
    return den ? num / den : 0;
  };
  const readIfd = dirOffset => {
    const tags = {};
    const base = tiffStart + dirOffset;
    if (base + 2 > limit) return tags;
    const count = u16(base);
    for (let i = 0; i < count; i++) {
      const entry = base + 2 + i * 12;
      if (entry + 12 > limit) break;
      const tag = u16(entry);
      if (![0x8769,0x920a,0x8827,0x829d,0x829a,0x9209].includes(tag)) continue;
      const type = u16(entry + 2);
      const cnt = u32(entry + 4);
      const valPtr = entry + 8;
      if (type === 2) {
        const ptr = cnt <= 4 ? valPtr : tiffStart + u32(valPtr);
        tags[tag] = readStr(ptr, cnt);
      } else if (type === 3 && cnt >= 1) {
        tags[tag] = u16(valPtr);
      } else if (type === 4 && cnt >= 1) {
        tags[tag] = u32(valPtr);
      } else if (type === 5 && cnt >= 1) {
        tags[tag] = readRational(tiffStart + u32(valPtr));
      }
    }
    return tags;
  };
  const ifd0 = readIfd(u32(tiffStart + 4));
  const exif = ifd0[0x8769] ? readIfd(ifd0[0x8769]) : {};
  const result = {};
  if (exif[0x920a]) result.focalLength = Math.round(exif[0x920a] * 10) / 10 + ' mm';
  if (exif[0x8827]) result.iso = 'ISO ' + exif[0x8827];
  if (exif[0x829d]) result.aperture = 'f/' + Math.round(exif[0x829d] * 10) / 10;
  if (exif[0x829a]) { const value=exif[0x829a]; result.shutter = value < 1 ? '1/' + Math.round(1/value) + ' s' : Math.round(value*100)/100 + ' s'; }
  if (exif[0x9209] !== undefined) result.flash = (exif[0x9209] & 1) ? 'Fired' : 'Did not fire';
  return result;
}
async function uploadAlbum(files){pending++;syncButtons();try{for(const f of files){notice(T('正在上传照片…','Uploading photos…'));const exif=await extractExif(f);const a=await upload(f);photos.push({asset:a.id,alt:'',caption:'',...exif});if(!cover)cover=a.id;renderPhotos();renderCover();changed()}notice(T('照片已添加，记得保存草稿。','Photos added. Save the draft to keep them.'))}catch(error){notice(friendly(error))}finally{pending--;syncButtons()}}
function publicationJobStatus(job, jobs) {
  if (job.id === jobs.deployed) return T('已更新网站', 'Website updated');
  if (job.kind === 'publish' && job.id !== jobs.target) return T('已被后续发布取代', 'Replaced by a newer publication');
  if (job.status === 'ready') return T('已生成', 'Ready');
  if (job.status === 'failed') return T('生成失败', 'Build failed');
  if (job.status === 'superseded') return T('已被取代', 'Superseded');
  if (jobs.worker?.online && jobs.worker.jobId === job.id) return T('正在生成网页', 'Generating pages');
  if (jobs.worker && !jobs.worker.online) return T('等待构建助手连接', 'Waiting for the build worker');
  return T('排队中', 'Queued');
}
function workerLabel(worker) {
  if (!worker) return T('当前后台版本无法显示连接状态。', 'This server version cannot report the builder status.');
  if (worker.online) return worker.jobId
    ? T('构建助手在线，正在生成网页。', 'Builder online, building pages.')
    : T('构建助手在线。', 'Builder online.');
  if (!worker.lastSeen) return T('构建助手未连接。', 'Builder not connected.');
  return T('构建助手已断开（上次 ', 'Builder disconnected (last seen ') + new Date(worker.lastSeen).toLocaleTimeString() + T('）。', ').');
}
function workerRecovery() {
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  return local
    ? T('请检查 start_local.py 是否还在运行，重启后会自动继续。', 'Check if start_local.py is running; restart it to resume.')
    : T('服务器部署：在服务器运行 sudo bash /opt/unfold/current/update.sh --configure-only --with-worker，自动安装依赖并启动构建助手。外置构建请按部署指南启动。', 'Server installation: run sudo bash /opt/unfold/current/update.sh --configure-only --with-worker on the server to install dependencies and start the builder. For an external builder, follow the deployment guide.');
}
function workerState(worker) {
  if (!worker) return 'unknown';
  if (worker.online) return worker.jobId ? 'building' : 'online';
  return 'offline';
}
function renderWorkerPill(worker) {
  const pill = $('worker-pill');
  if (!pill) return;
  const stateName = workerState(worker);
  pill.dataset.state = stateName;
  pill.hidden = !worker;
  if (!worker) return;
  pill.textContent = stateName === 'building'
    ? T('构建助手 · 生成中', 'Builder · Building')
    : stateName === 'online'
      ? T('构建助手 · 在线', 'Builder · Online')
      : T('构建助手 · 离线', 'Builder · Offline');
  pill.title = workerLabel(worker);
}
function renderOperation() {
  const feedback = $('operation-feedback');
  const status = $('operation-status');
  const link = $('operation-link');
  let message = '';
  let url = '';
  let label = '';
  const tracked = operation && operation.entryId === current?.id ? operation : null;
  const job = tracked?.job || latestJobs?.jobs.find(item => item.kind === 'preview' && item.entryId === current?.id);
  if (tracked?.error) {
    message = tracked.error;
  } else if (tracked && !tracked.job) {
    message = tracked.name === 'preview' ? T('正在提交网页预览…', 'Requesting a page preview…')
      : T('正在提交发布变更…', 'Submitting the publication change…');
  } else if (job && latestJobs) {
    const latest = latestJobs.jobs.find(item => item.id === job.id) || job;
    const progress = publicationJobStatus(latest, latestJobs);
    const name = latest.kind === 'preview' ? T('网页预览', 'Page preview')
      : tracked?.name === 'withdraw' ? T('撤回发布', 'Unpublish') : T('发布', 'Publish');
    message = name + ' · ' + progress;
    if (latest.status === 'waiting_external' && latestJobs.worker && !latestJobs.worker.online &&
        (latest.kind === 'preview' || latest.id === latestJobs.target)) {
      message += '。 ' + workerRecovery();
    } else if (latest.status === 'failed') {
      message += T('，可在下方记录重试。', '. Retry in the history below.');
    } else if (latest.kind === 'preview' && latest.status === 'ready') {
      url = '/preview/' + latest.id + '/' + (language === 'en' ? 'en/' : '');
      if (tracked?.path) url += tracked.path;
      label = tracked ? T('打开网页预览', 'Open page preview') : T('打开上次预览', 'Open last preview');
    } else if (tracked?.name === 'withdraw' && latest.id === latestJobs.deployed) {
      message = T('已从网站移除，草稿仍在后台。', 'Removed from the site. Your draft is still available.');
    } else if (latest.kind === 'publish' && latest.id === latestJobs.deployed) {
      url = language === 'en' ? '/en/' : '/';
      label = T('查看网站', 'View website');
    }
  }
  if (status.textContent !== message) status.textContent = message;
  if (url) link.href = url;
  link.textContent = label;
  link.hidden = !url;
  feedback.hidden = !message;
}
async function refresh() {
  const data = await api('/api/jobs');
  latestJobs = data;
  renderOperation();
  renderWorkerPill(data.worker);
  const worker = $('worker-status');
  worker.dataset.state = workerState(data.worker);
  const waiting = data.jobs.some(job => job.status === 'waiting_external' && (job.kind === 'preview' || job.id === data.target));
  const label = workerLabel(data.worker) + (waiting && data.worker && !data.worker.online ? ' ' + workerRecovery() : '');
  if (worker.textContent !== label) worker.textContent = label;
  schedulePolling(waiting);
  renderJobsList(data);
}
function renderJobsList(data) {
  if (!data) return;
  const history = $('jobs');
  const pager = $('jobs-pagination');
  history.replaceChildren();
  const total = data.jobs.length;
  const totalPages = Math.max(1, Math.ceil(total / jobsPageSize));
  if (jobsPage > totalPages) jobsPage = totalPages;
  if (jobsPage < 1) jobsPage = 1;
  const start = (jobsPage - 1) * jobsPageSize;
  for (const job of data.jobs.slice(start, start + jobsPageSize)) {
    const row = document.createElement('div');
    row.className = 'job';
    const stale = job.kind === 'publish' && job.id !== data.target && job.id !== data.deployed;
    const type = job.kind === 'preview' ? T('网页预览', 'Page preview') : T('发布变更', 'Publication change');
    paragraph(row, type + ' · ' + publicationJobStatus(job, data));
    paragraph(row, new Date(job.createdAt).toLocaleString(ui === 'en' ? 'en-GB' : 'zh-CN'), 'help');
    if (job.error) paragraph(row, job.error, 'error');
    if (job.status === 'ready' && (job.kind === 'preview' || job.id === data.deployed)) {
      const link = document.createElement('a');
      link.href = (job.kind === 'preview' ? '/preview/' + job.id + '/' : '/') + (ui === 'en' ? 'en/' : '');
      link.textContent = job.kind === 'preview' ? T('打开预览', 'Open preview') : T('查看网站', 'View site');
      link.target = '_blank';
      link.rel = 'noopener';
      row.append(link);
    }
    if (job.status === 'failed' && !stale) {
      row.append(button(T('重试生成', 'Retry build'), action(async () => {
        await api('/api/jobs/' + job.id + '/retry', {method: 'POST', body: '{}'});
        await refresh();
      })));
    }
    history.append(row);
  }
  if (!pager) return;
  pager.replaceChildren();
  pager.hidden = totalPages <= 1;
  if (totalPages > 1) {
    const info = document.createElement('span');
    info.textContent = T('第 ' + jobsPage + ' / ' + totalPages + ' 页（共 ' + total + ' 条）', 'Page ' + jobsPage + ' / ' + totalPages + ' (' + total + ' total)');
    const btns = document.createElement('div');
    btns.className = 'pager-buttons';
    const prev = button(T('上一页', 'Previous'), () => { if (jobsPage > 1) { jobsPage--; renderJobsList(latestJobs); } });
    prev.disabled = jobsPage <= 1;
    const next = button(T('下一页', 'Next'), () => { if (jobsPage < totalPages) { jobsPage++; renderJobsList(latestJobs); } });
    next.disabled = jobsPage >= totalPages;
    btns.append(prev, next);
    pager.append(info, btns);
  }
}
async function operate(name) {
  if (name === 'withdraw') {
    if (!current?.id || !state.published) return;
    if (!confirm(T('确定撤回发布？内容会从网站移除，草稿会保留在后台。', 'Remove this content from the website and keep the draft?'))) return;
  }
  operation = {name, entryId: current?.id};
  renderOperation();
  try {
    if (name === 'publish') {
      capture();
      if (!texts.zh.title.trim() && !texts.en.title.trim()) {
        throw Error(T('请至少填写一个版本的标题再发布。', 'Add a title in at least one language before publishing.'));
      }
    }
    if (name !== 'withdraw') await save({announce: false});
    operation.entryId = current.id;
    operation.job = await api('/api/entries/' + current.id + '/' + name, {
      method: 'POST', body: JSON.stringify({expectedRevision: current.revision})
    });
    if (name === 'preview') {
      const sections = {post: 'posts', photo: 'photos', project: 'projects'};
      operation.path = sections[current.kind] + '/' + encodeURIComponent(current.slug) + '/';
    }
    renderOperation();
    if (name !== 'preview') {
      await list();
      const saved = items.find(item => item.document.id === current?.id);
      if (saved && name === 'publish') {
        const selected = language;
        fill(saved.document, saved.state);
        language = selected;
        showText();
      } else if (saved) {
        state = saved.state;
        $('withdraw').hidden = !state.published;
      }
    }
  } catch (error) {
    if (operation.job) notice(friendly(error));
    else {
      operation.entryId = current?.id;
      operation.error = friendly(error);
      renderOperation();
    }
  }
  if (operation.job) await refresh().catch(error => notice(friendly(error)));
}
let pollIntervalMs = 0;
function schedulePolling(active) {
  const nextMs = active ? 2000 : 6000;
  if (pollIntervalMs === nextMs && polling) return;
  pollIntervalMs = nextMs;
  clearInterval(polling);
  polling = setInterval(() => refresh().catch(e => notice(friendly(e))), nextMs);
}
function siteImageMode() {
  return document.querySelector('[name="socialImageMode"]:checked')?.value === 'custom' ? 'custom' : 'none';
}
function renderSiteImage() {
  const row = $('site-image-row');
  const previewBox = $('site-image-preview');
  if (!row || !previewBox) return;
  const custom = siteImageMode() === 'custom';
  row.hidden = !custom;
  previewBox.replaceChildren();
  if (!custom || !siteSocialImage) return;
  const img = document.createElement('img');
  img.src = '/api/media/' + siteSocialImage;
  img.alt = T('分享卡片图片', 'Sharing card image');
  previewBox.append(img, button(T('移除', 'Remove'), () => {
    siteSocialImage = '';
    renderSiteImage();
  }));
}
function fillSiteSettings(cfg) {
  $('site-author').value = cfg.authorName || '';
  $('site-profile').value = cfg.profileUrl || '';
  siteSettings = cfg || siteSettings;
  if ($('site-desc-zh')) $('site-desc-zh').value = siteSettings.descriptionZh || '';
  if ($('site-desc-en')) $('site-desc-en').value = siteSettings.descriptionEn || '';
  siteSocialImage = siteSettings.socialImage || '';
  const mode = siteSettings.socialImageMode === 'custom' && siteSocialImage ? 'custom' : 'none';
  const radio = document.querySelector('[name="socialImageMode"][value="' + mode + '"]');
  if (radio) radio.checked = true;
  renderSiteImage();
}
async function openSiteSettings() {
  const cfg = await api('/api/site/settings').catch(() => siteSettings);
  fillSiteSettings(cfg);
  $('site-dialog')?.showModal?.();
}
async function enter() {
  await list();
  const draft = items.find(isDraft);
  if (draft) fill(draft.document, draft.state);
  else fill({kind: 'post', tags: [], body: ''});
  renderItems();
  $('login').hidden = true;
  $('workspace').hidden = false;
  schedulePolling(false);
  await refresh().catch(e => notice(friendly(e)));
  const cfg = await api('/api/site/settings').catch(() => null);
  if (cfg) {
    fillSiteSettings(cfg);
    if (!cfg.initialized) $('site-dialog')?.showModal?.();
  }
}
$('login').onsubmit=action(async()=>{await api('/api/login',{method:'POST',body:JSON.stringify({token:$('login').elements.token.value})});$('login').reset();await enter()});$('editor').onsubmit=action(save);$('project-name').oninput=renderTagTranslations;$('tags').oninput=renderTagTranslations;$('complete-tags').onclick=action(()=>completeTagTranslations());$('create').onclick=()=>{if(maySwitch()){fill({kind:'post',tags:[],body:''});renderItems();focusEditor()}};$('entry-search').oninput=renderItems;
$('editor').addEventListener('input',event=>{if(event.target.id==='show-preview'||event.target.id==='upload-hq')return;changed();if(['title','summary','body'].includes(event.target.id)){capture();preview()}});
for(const locale of ['zh','en']){$('ui-'+locale).onclick=()=>{capture();ui=locale;try{localStorage.setItem('unfold-admin-language',ui)}catch{}localize();if(!$('workspace').hidden)refresh().catch(()=>{})};$('edit-'+locale).onclick=()=>{capture();language=locale;showText();renderPhotos()}}
document.querySelectorAll('[name="kind"]').forEach(r=>r.onchange=()=>{showKind();changed()});$('show-preview').onchange=()=>{$('live-preview').hidden=!$('show-preview').checked;document.querySelector('.editor-body').classList.toggle('single',!$('show-preview').checked)};
$('insert-image').onclick=()=>$('inline-files').click();$('inline-files').onchange=async()=>{await insertImages([...$('inline-files').files]);$('inline-files').value=''};
$('body').addEventListener('paste',event=>{const files=[...(event.clipboardData?.items||[])].filter(i=>i.kind==='file'&&i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean);if(files.length){event.preventDefault();insertImages(files)}});
$('body').addEventListener('dragover',event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();$('body').classList.add('drag-over')}});$('body').addEventListener('dragleave',()=>$('body').classList.remove('drag-over'));$('body').addEventListener('drop',event=>{const files=[...(event.dataTransfer?.files||[])].filter(isSupportedImageFile);$('body').classList.remove('drag-over');if(files.length){event.preventDefault();$('body').focus();insertImages(files)}});
$('add-photos').onclick=()=>$('album-files').click();$('album-files').onchange=async()=>{await uploadAlbum([...$('album-files').files]);$('album-files').value=''};
$('album-section').addEventListener('dragover',event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();$('album-section').classList.add('drag-over')}});
$('album-section').addEventListener('dragleave',()=>$('album-section').classList.remove('drag-over'));
$('album-section').addEventListener('drop',event=>{const files=[...(event.dataTransfer?.files||[])].filter(isSupportedImageFile);$('album-section').classList.remove('drag-over');if(files.length){event.preventDefault();uploadAlbum(files)}});
$('choose-cover').onclick=()=>$('cover-file').click();$('cover-file').onchange=async()=>{const f=$('cover-file').files[0];if(!f)return;pending++;syncButtons();try{cover=(await upload(f)).id;changed();renderCover();renderPhotos();notice(T('封面已更新。','Cover updated.'))}catch(e){notice(friendly(e))}finally{pending--;syncButtons();$('cover-file').value=''}};
for(const name of ['preview','publish','withdraw'])$(name).onclick=action(()=>operate(name));$('refresh').onclick=action(refresh);
if ($('jobs-page-size')) {
  $('jobs-page-size').value = String(jobsPageSize);
  $('jobs-page-size').onchange = () => {
    const next = Number($('jobs-page-size').value);
    if ([5, 10, 25, 100].includes(next)) {
      jobsPageSize = next;
      jobsPage = 1;
      try { localStorage.setItem('unfold-jobs-page-size', String(jobsPageSize)); } catch {}
      renderJobsList(latestJobs);
    }
  };
}
document.querySelectorAll('[data-format]').forEach(b=>b.onclick=()=>{const f=$('body'),start=f.selectionStart,end=f.selectionEnd,selection=f.value.slice(start,end)||T('文字','text');let text=selection;switch(b.dataset.format){case'heading':text='\n## '+selection+'\n';break;case'bold':text='**'+selection+'**';break;case'italic':text='*'+selection+'*';break;case'list':text='\n'+selection.split('\n').map(s=>'- '+s).join('\n')+'\n';break;case'quote':text='\n'+selection.split('\n').map(s=>'> '+s).join('\n')+'\n';break;case'code':text='\n~~~\n'+(f.value.slice(start,end)||'')+'\n~~~\n';break;case'link':{const url=prompt(T('粘贴链接地址','Paste a URL'),'https://');if(!url)return;if(!/^https?:\/\/\S+$/.test(url)){notice(T('请输入完整的 http 或 https 链接。','Enter a complete http or https URL.'));return}text='['+selection+']('+url+')';break}}f.setRangeText(text,start,end,'end');capture();preview();changed();f.focus()});
$('import-button').onclick=()=>$('import').click();$('import').onchange=async()=>{const file=$('import').files[0];if(!file)return;if($('body').value&&!confirm(T('用文件正文替换当前文字？','Replace the current text with the file contents?')))return;let text=await file.text();const metadata=text.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);if(metadata)text=text.slice(metadata[0].length);$('body').value=text;capture();preview();changed();notice(metadata?T('正文已导入；请在表单里核对标题等信息。','Text imported. Check the title and other fields.'):T('正文已导入，记得保存。','Text imported. Save the draft.'));$('import').value=''};
$('history').onclick=action(async()=>{if(!current?.id)return;const versions=await api('/api/entries/'+current.id+'/revisions');$('revisions').replaceChildren();for(const d of versions)$('revisions').append(button(T('恢复为草稿','Restore as draft')+' · '+(ui==='en'?(d.english?.title||d.title):d.title)+' · '+(d.updatedAt?new Date(d.updatedAt).toLocaleString():d.revision.slice(0,8)),action(async()=>{if(!maySwitch())return;fill(await api('/api/entries/'+current.id+'/restore',{method:'POST',body:JSON.stringify({expectedRevision:current.revision,revision:d.revision})}));await list();notice(T('已恢复为草稿，线上保持原版。','Restored as a draft. The public page is unchanged.'))}))) });$('backup').onclick=()=>location.href='/api/backup';
$('site-settings-open')?.addEventListener('click', action(openSiteSettings));
$('site-close')?.addEventListener('click', () => $('site-dialog')?.close?.());
document.querySelectorAll('[name="socialImageMode"]').forEach(r => r.addEventListener('change', renderSiteImage));
$('site-image-upload')?.addEventListener('click', () => $('site-image-file')?.click());
$('site-image-file')?.addEventListener('change', async () => {
  const f = $('site-image-file').files[0];
  if (!f) return;
  const submit = $('site-form')?.querySelector('button[type="submit"]');
  const status = $('site-status');
  if (status) status.textContent = T('正在上传图片…', 'Uploading image…');
  pending++;
  syncButtons();
  if (submit) submit.disabled = true;
  try {
    siteSocialImage = (await upload(f)).id;
    renderSiteImage();
    if (status) status.textContent = T('图片已上传。', 'Image uploaded.');
  } catch (e) {
    const msg = friendly(e);
    if (status) status.textContent = msg;
    notice(msg);
  } finally {
    pending--;
    syncButtons();
    if (submit) submit.disabled = false;
    $('site-image-file').value = '';
  }
});
$('site-form')?.addEventListener('submit', action(async () => {
  const mode = siteImageMode();
  if (mode === 'custom' && !siteSocialImage) {
    throw Error(T('请先上传分享卡片图片，或选择不使用图片。', 'Upload a card image first, or choose No image.'));
  }
  const saved = await api('/api/site/settings', {
    method: 'PUT',
    body: JSON.stringify({
      authorName: $('site-author').value.trim(),
      profileUrl: $('site-profile').value.trim(),
      descriptionZh: $('site-desc-zh').value.trim(),
      descriptionEn: $('site-desc-en').value.trim(),
      socialImageMode: mode,
      socialImage: mode === 'custom' ? siteSocialImage : '',
    }),
  });
  fillSiteSettings(saved);
  $('site-dialog')?.close?.();
  notice(items.some(e => e.state.published)
    ? T('站点与分享卡片设置已保存；下次发布或生成网站时生效。', 'Site settings saved; they take effect on the next publish or build.')
    : T('站点与分享卡片设置已保存。', 'Site settings saved.'));
}));
$('site-skip')?.addEventListener('click', action(async () => {
  const saved = await api('/api/site/settings', {
    method: 'PUT',
    body: JSON.stringify({
      authorName: $('site-author').value.trim(),
      profileUrl: $('site-profile').value.trim(),
      descriptionZh: $('site-desc-zh').value.trim(),
      descriptionEn: $('site-desc-en').value.trim(),
      socialImageMode: 'none',
      socialImage: '',
    }),
  });
  fillSiteSettings(saved);
  $('site-dialog')?.close?.();
}));
window.addEventListener('beforeunload',e=>{if(dirty||pending){e.preventDefault();e.returnValue=''}});
syncTheme();localize();enter().catch(()=>{$('workspace').hidden=true;$('login').hidden=false});

$('export-entry').onclick=action(async()=>{if(!current?.id||dirty)await save({announce:false});location.href='/api/entries/'+current.id+'/export'});

$('import-images').onclick = action(async () => {
  if (pending) throw Error(T('请等图片上传完成。','Wait for uploads to finish.'));
  const original = $('body').value;
  const pattern = /!\[[^\]]*\]\((https?:\/\/[^\s)]+)(?:\s+['"][^)]*)?\)/g;
  const matches = [...original.matchAll(pattern)];
  if (!matches.length) { notice(T('正文里没有可导入的外部图片。','No external images were found in this text.')); return; }
  const replacements = new Map();
  for (const match of matches) {
    if (!replacements.has(match[1])) {
      notice(T('正在导入图片：','Importing images: ') + (replacements.size + 1) + '/' + new Set(matches.map(item=>item[1])).size);
      const asset = await api('/api/media/import',{method:'POST',body:JSON.stringify({url:match[1]})});
      replacements.set(match[1],asset.reference);
    }
  }
  $('body').value = original.replace(pattern,(match,url)=>match.replace(url,replacements.get(url)));
  capture(); preview(); changed();
  notice(T('图片已导入并保留原位置，记得保存草稿。','Images were imported in place. Save the draft to keep them.'));
});
