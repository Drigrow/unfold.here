let providers={providers:[],active:''},selectedProvider='';
let modelListRequest = 0;

function providerStatus(message) {
  $('provider-status').textContent = message;
}

function resetModelList() {
  modelListRequest++;
  $('provider-model-list').replaceChildren();
  $('provider-model-list-row').hidden = true;
  $('provider-fetch-models').disabled = false;
  providerStatus('');
}

function providerFields(id) {
  selectedProvider = id;
  const provider = providers.providers.find(item => item.id === id) || {};
  $('provider-name').value = provider.name || '';
  $('provider-base').value = provider.baseUrl || '';
  $('provider-model').value = provider.model || '';
  $('provider-key').value = '';
  $('provider-key').placeholder = provider.hasKey ? T('已保存，留空保留', 'Key saved; leave blank to keep') : '';
  $('provider-json').checked = !!provider.jsonMode;
  resetModelList();
}

async function fetchProviderModels() {
  const base = $('provider-base');
  if (!base.reportValidity()) return;
  resetModelList();
  const request = modelListRequest;
  $('provider-fetch-models').disabled = true;
  providerStatus(T('正在向服务商拉取模型…', 'Fetching models from the provider…'));
  try {
    const {models} = await api('/api/ai/models', {
      method: 'POST',
      body: JSON.stringify({providerId: selectedProvider, baseUrl: base.value.trim(), apiKey: $('provider-key').value.trim()})
    });
    if (request !== modelListRequest) return;
    if (!models.length) {
      providerStatus(T('服务商未返回模型。你可以手动输入模型 ID。', 'The provider listed no models. You can enter a model ID manually.'));
      return;
    }
    const list = $('provider-model-list');
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = T('选择模型…', 'Select a model…');
    list.append(placeholder);
    for (const model of models) {
      const option = document.createElement('option');
      option.value = model;
      option.textContent = model;
      list.append(option);
    }
    const current = $('provider-model').value.trim();
    list.value = models.includes(current) ? current : '';
    $('provider-model-list-row').hidden = false;
    providerStatus(T('已拉取 ' + models.length + ' 个模型。', 'Models found: ' + models.length));
  } catch (error) {
    if (request !== modelListRequest) return;
    const status = error.message.match(/model list endpoint returned HTTP (\d+)/)?.[1];
    if (status === '401' || status === '403') {
      providerStatus(T('服务商拒绝访问，请检查 API Key 和模型列表权限（HTTP ' + status + '）。', 'The provider refused access. Check your API key and model-list permissions (HTTP ' + status + ').'));
    } else if (status === '404' || status === '405') {
      providerStatus(T('此地址没有可用的 /models 接口。请检查 API 地址，或手动输入模型 ID。', 'No /models endpoint is available at this URL. Check the API base URL or enter a model ID manually.'));
    } else if (error.message.includes('invalid model list')) {
      providerStatus(T('服务商返回的模型列表格式无法识别。可手动输入模型 ID。', 'The provider returned an unrecognized model list. You can enter a model ID manually.'));
    } else {
      providerStatus(friendly(error));
    }
  } finally {
    if (request === modelListRequest) $('provider-fetch-models').disabled = false;
  }
}

$('provider-fetch-models').onclick = fetchProviderModels;
$('provider-base').oninput = resetModelList;
$('provider-key').oninput = resetModelList;
$('provider-model-list').onchange = () => {
  const model = $('provider-model-list').value;
  if (model) $('provider-model').value = model;
};
$('provider-model').oninput = () => {
  const value = $('provider-model').value;
  const list = $('provider-model-list');
  if (!Array.from(list.options).some(option => option.value === value)) list.value = '';
  else list.value = value;
};
function renderProviders(){$('provider-select').replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent=T('新增服务','Add provider');$('provider-select').append(blank);for(const p of providers.providers){const o=document.createElement('option');o.value=p.id;o.textContent=p.name+' · '+p.model;$('provider-select').append(o)}$('provider-select').value=selectedProvider}
$('ai-settings-open').onclick=action(async()=>{providers=await api('/api/ai/settings');selectedProvider=providers.active;renderProviders();providerFields(selectedProvider);$('ai-dialog').showModal()});$('provider-select').onchange=()=>providerFields($('provider-select').value);$('provider-new').onclick=()=>{selectedProvider='';renderProviders();providerFields('')};$('ai-close').onclick=()=>$('ai-dialog').close();
$('provider-form').onsubmit = action(async () => {
  if (!$('provider-form').reportValidity()) return;
  const provider = {
    id: selectedProvider || crypto.randomUUID().replaceAll('-', ''),
    name: $('provider-name').value.trim(),
    baseUrl: $('provider-base').value.trim(),
    model: $('provider-model').value.trim(),
    apiKey: $('provider-key').value.trim(),
    jsonMode: $('provider-json').checked
  };
  const next = providers.providers.filter(item => item.id !== provider.id).concat(provider);
  try {
    providers = await api('/api/ai/settings', {
      method: 'PUT',
      body: JSON.stringify({providers: next, active: provider.id})
    });
  } catch (error) {
    resetModelList();
    providerStatus(friendly(error));
    return;
  }
  selectedProvider = provider.id;
  renderProviders();
  providerFields(provider.id);
  $('ai-dialog').close();
  notice(T('AI 服务已保存：' + provider.model, 'AI provider saved: ' + provider.model));
});
$('provider-remove').onclick=action(async()=>{if(!selectedProvider||!confirm(T('确定删除这个服务配置？','Delete this provider configuration?')))return;const next=providers.providers.filter(p=>p.id!==selectedProvider);providers=await api('/api/ai/settings',{method:'PUT',body:JSON.stringify({providers:next,active:next[0]?.id||''})});selectedProvider=providers.active;renderProviders();providerFields(selectedProvider)});
async function completeTagTranslations(onlyKey) {
  const status = $('ai-tag-status');
  if (pending) throw Error(T('请等图片上传完成。', 'Wait for image uploads to finish.'));
  const keys = onlyKey ? tags().filter(key=>key===onlyKey) : tags();
  status.textContent = T('正在补全标签译名…', 'Completing tag translations…');
  let completed = 0;
  try {
    for (const source of ['zh','en']) {
      const target = source === 'zh' ? 'en' : 'zh';
      const missing = keys.filter(key=>{const pair=tagLabelsFor(key);return pair[source]&&!pair[target]});
      if (!missing.length) continue;
      const originals = missing.map(key=>tagLabelsFor(key)[source]);
      const result = await api('/api/ai/generate', {
        method:'POST', body:JSON.stringify({task:'translate_tags', sourceLanguage:source, tags:originals})
      });
      if (result.tags?.length !== missing.length) throw Error('AI tag translation is incomplete');
      missing.forEach((key,i)=>{const pair=tagLabelsFor(key);if(!pair[target]&&pair[source]===originals[i]){pair[target]=result.tags[i];completed++}});
    }
    status.textContent = completed ? T('译名已补全，检查后保存草稿。', 'Translations completed. Review and save the draft.') : T('所选标签已填写中英文。', 'Selected tags already have both languages.');
  } catch (error) {
    status.textContent = friendly(error);
  } finally {
    if(completed)changed();
    renderTagTranslations();
  }
}
let translationRetry = null;
async function translateInBackground(input, status) {
  const source = JSON.stringify({entry:current?.id || '', ...input});
  const persist = !!crypto.subtle;
  const digest = persist ? await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source)) : null;
  const fingerprint = digest ? Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('') : source;
  if (!translationRetry && persist) { try { translationRetry=JSON.parse(localStorage.getItem('unfold-translation-job') || 'null'); } catch {} }
  let job;
  if (translationRetry?.fingerprint === fingerprint) {
    try { job = await api('/api/ai/translations/' + translationRetry.id + '/retry', {method:'POST', body:'{}'}); }
    catch(error) { if(!error.message.startsWith('404:'))throw error;translationRetry=null;try{localStorage.removeItem?.('unfold-translation-job')}catch{}; }
    if(!job) return translateInBackground(input,status);
  } else {
    job = await api('/api/ai/translations', {method:'POST', body:JSON.stringify(input)});
    translationRetry = {id:job.id, fingerprint};
    try { if(persist) localStorage.setItem('unfold-translation-job',JSON.stringify(translationRetry)); } catch {}
  }
  while (job.status !== 'ready') {
    if (job.status === 'failed') throw Error(job.error || T('翻译失败，点击翻译可从已完成的位置继续。', 'Translation failed. Click Translate again to resume.'));
    status.textContent = T('正在翻译：', 'Translating: ') + job.completed + '/' + job.total;
    await new Promise(resolve => setTimeout(resolve, 1000));
    job = await api('/api/ai/translations/' + job.id);
  }
  translationRetry = null;
  try { localStorage.removeItem?.('unfold-translation-job'); } catch {}
  return job.result;
}

async function generate(task) {
  const translating = task === 'translate';
  const status = $(translating ? 'ai-translation-status' : 'ai-tag-status');
  status.textContent = '';
  if (pending) {
    status.textContent = T('请等图片上传完成。', 'Wait for image uploads to finish.');
    return;
  }
  capture();
  const source = language;
  const target = translationTarget();
  const targetName = contentLanguageName(target);
  const {title = '', summary = '', body = ''} = texts[source];
  const note = translating ? '' : $('ai-note').value.trim();
  if (![title, summary, body, note].some(value => value.trim()) && (translating || (!tagCatalog.size && !tags().length))) {
    status.textContent = translating
      ? T('先填写要翻译的内容。', 'Add some text to translate first.')
      : T('先写一点文章内容，或填写建议要求。', 'Add some article text or guidance first.');
    return;
  }
  if (translating && Object.values(texts[target]).some(value => value.trim()) && !confirm(T(
    targetName + '草稿已有内容，用翻译结果替换标题、简介和正文？',
    'Replace the title, summary and body in the existing ' + targetName + ' draft?'
  ))) return;
  if (!translating && tags().length && !confirm(T(
    '用建议替换上方的「所属项目」和「其他标签」？',
    'Replace the project and tags above with the suggestions?'
  ))) return;

  status.textContent = translating
    ? T('正在翻译成' + targetName + '…', 'Translating to ' + targetName + '…')
    : T('正在建议项目与标签…', 'Generating project and tag suggestions…');
  const sourceTags = translating ? [] : tags();
  try {
    const input = {task, sourceLanguage:source, title, summary, body, tags:sourceTags, instruction:note};
    const result = translating
      ? await translateInBackground(input, status)
      : await api('/api/ai/generate', {method:'POST', body:JSON.stringify(input)});
    if (translating) {
      texts[target] = {title: result.title, summary: result.summary, body: result.body};
      language = target;
      showText();
      renderPhotos();
      status.textContent = T(
        '已切到' + targetName + '草稿。检查译文后可保存。',
        'Switched to the ' + targetName + ' draft. Review the translation before saving.'
      );
    } else {
      $('project-name').value = result.tags[0] || '';
      $('tags').value = result.tags.slice(1).join(', ');
      result.tags.forEach(key=>tagLabelsFor(key,source));
      renderTagTranslations();
      status.textContent = T('建议已填入上方，可以直接修改。译名可在标签语言中补全。', 'Suggestions are ready to edit. Complete missing translations under Tag languages.');
    }
    changed();
  } catch (error) {
    status.textContent = friendly(error);
  }
}
$('ai-translate').onclick = action(() => generate('translate'));
$('ai-tags').onclick = action(() => generate('tags'));
