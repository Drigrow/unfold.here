let tagPairs = new Map();
let tagCatalog = new Map();

function documentTagLabels(doc, key, index) {
  const saved = doc.tagLabels?.find(tag => tag.key === key);
  if (saved) return {zh:saved.zh || '', en:saved.en || ''};
  const source = /\p{Script=Han}/u.test(key) ? 'zh' : 'en';
  const labels = {zh:'', en:'', [source]:key};
  const english = doc.english?.tags?.[index];
  if (english && (english !== key || source === 'en')) labels.en = english;
  return labels;
}

function canonicalTag(value) {
  if (tagPairs.has(value) || tagCatalog.has(value)) return value;
  for (const [key, labels] of [...tagPairs, ...tagCatalog]) {
    if ([key, labels.zh, labels.en].some(label => label && label.toLowerCase() === value.toLowerCase())) return key;
  }
  return value;
}

function tagLabelsFor(key, source) {
  if (!tagPairs.has(key)) {
    const known = tagCatalog.get(key);
    const locale = source || (/\p{Script=Han}/u.test(key) ? 'zh' : 'en');
    tagPairs.set(key, known ? {...known} : {zh:'', en:'', [locale]:key});
  }
  return tagPairs.get(key);
}

function updateTagCatalog() {
  tagCatalog = new Map();
  const projects = new Set(items.filter(item=>item.document.kind!=='photo').map(item=>item.document.tags?.[0]).filter(Boolean));
  for (const {document:doc} of items) {
    (doc.tags || []).forEach((key, index) => {
      const labels = documentTagLabels(doc, key, index);
      const existing = tagCatalog.get(key) || {};
      tagCatalog.set(key, {zh:existing.zh || labels.zh, en:existing.en || labels.en});
    });
  }
  for (const id of ['project-options', 'tag-options']) {
    $(id).replaceChildren();
    for (const [key, labels] of tagCatalog) {
      if(id==='project-options'&&!projects.has(key))continue;
      const option = document.createElement('option');
      option.value = key;
      option.label = [labels.zh, labels.en].filter(Boolean).join(' · ');
      $(id).append(option);
    }
  }
}

function missingTagLabels(keys = tags()) {
  return keys.filter(key => { const labels = tagLabelsFor(key); return !labels.zh || !labels.en; });
}

function renderTagTranslations() {
  const keys = tags();
  const container = $('tag-translations');
  container.replaceChildren();
  for (const [index, key] of keys.entries()) {
    const labels = tagLabelsFor(key);
    const row = document.createElement('div');
    row.className = 'tag-language-row';
    const title = document.createElement('strong');
    title.textContent = (labels[ui] || labels.zh || labels.en) + (index === 0 && kind() !== 'photo' ? T(' · 项目', ' · Project') : '');
    row.append(title);
    const fields = document.createElement('div');
    fields.className = 'tag-language-fields';
    for (const locale of ['zh','en']) {
      const label = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = locale === 'zh' ? T('中文', 'Chinese') : T('英文', 'English');
      const input = document.createElement('input');
      input.type = 'text';
      input.value = labels[locale];
      input.maxLength = 120;
      input.placeholder = locale === 'zh' ? T('待补全中文', 'Chinese label missing') : T('待补全英文', 'English label missing');
      input.dataset.tagKey = key;
      input.dataset.locale = locale;
      input.oninput = () => {
        labels[locale] = input.value.trim();
        title.textContent = (labels[ui] || labels.zh || labels.en || key) + (index === 0 && kind() !== 'photo' ? T(' · 项目', ' · Project') : '');
        changed();
        updateStatus();
      };
      label.append(name, input);
      fields.append(label);
    }
    row.append(fields);
    const status = document.createElement('div');
    status.className = 'tag-language-status';
    const hint = document.createElement('span');
    const complete = button(T('AI 补全', 'Complete with AI'), action(() => completeTagTranslations(key)));
    const updateStatus = () => {
      const missing = !labels.zh ? T('缺少中文', 'Chinese missing') : !labels.en ? T('缺少英文', 'English missing') : '';
      hint.textContent = missing || T('中英文齐全', 'Both languages available');
      status.dataset.incomplete = String(!!missing);
      complete.hidden = !missing || (!labels.zh && !labels.en);
      renderTagSummary();
    };
    updateStatus();
    status.append(hint, complete);
    row.append(status);
    container.append(row);
  }
  renderTagSummary(keys);
}

function renderTagSummary(keys = tags()) {
  const count = missingTagLabels(keys).length;
  $('tag-language-summary').textContent = count
    ? T(count + ' 个标签待补全。可人工填写或点击 AI 补全；单语标签也可以发布。', count + ' tags have a missing language. Fill them manually or use AI; single-language tags can be published.')
    : keys.length ? T('所有标签均已填写中英文。', 'All tags have Chinese and English labels.') : T('添加标签后，可在这里补全中英文。', 'Add tags to edit their Chinese and English labels here.');
  $('complete-tags').disabled = busy || pending > 0 || !count;
}
