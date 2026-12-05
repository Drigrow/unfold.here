import {createHash} from 'node:crypto';

const hash = key => createHash('sha256').update(key).digest('hex').slice(0, 10);
export function englishSlug(label, key) {
  const slug = String(label || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '');
  return slug || `topic-${hash(key)}`;
}

/** Resolve shared topic identities once, including legacy documents and collisions. */
export function buildTopics(entries, root = '') {
  const topics = new Map();
  const sorted = [...entries].sort((a, b) => String(b.data.updatedAt || b.data.publishedAt || b.data.createdAt || '').localeCompare(String(a.data.updatedAt || a.data.publishedAt || a.data.createdAt || '')) || a.data.id.localeCompare(b.data.id));
  for (const {data} of sorted) {
    (data.tags || []).forEach((key, index) => {
      const saved = data.tagLabels?.find(pair => pair.key === key);
      const zh = saved ? (saved.zh || '') : (/\p{Script=Han}/u.test(key) ? key : '');
      const en = saved ? (saved.en || '') : data.english?.tags?.[index] || (!/\p{Script=Han}/u.test(key) ? key : '');
      const topic = topics.get(key) || {key, zh: '', en: '', project: false};
      topic.zh ||= zh;
      topic.en ||= en;
      topic.project ||= data.kind !== 'photo' && index === 0;
      topics.set(key, topic);
    });
  }
  const candidates = new Map();
  // Reserve legacy English paths too: a redirect may never shadow another topic.
  for (const topic of topics.values()) {
    topic.slug = englishSlug(topic.en, topic.key);
    const keys = candidates.get(topic.slug) || new Set();
    keys.add(topic.key);
    candidates.set(topic.slug, keys);
  }
  for (const topic of topics.values()) {
    if (candidates.get(topic.slug).size > 1 || (topics.has(topic.slug) && topic.slug !== topic.key)) topic.slug += `-${hash(topic.key)}`;
    topic.paths = section => ({
      zh: `${root}/${section}/${encodeURIComponent(topic.key)}/`,
      en: `${root}/en/${section}/${topic.slug}/`,
    });
  }
  return topics;
}

export function topicRedirects(topics) {
  const redirects = {};
  for (const topic of topics.values()) {
    for (const section of ['tags', ...(topic.project ? ['projects/topic'] : [])]) {
      const paths = topic.paths(section);
      const legacy = paths.zh.replace('/' + section + '/', '/en/' + section + '/');
      if (legacy !== paths.en) redirects[legacy] = paths.en;
    }
  }
  return redirects;
}
