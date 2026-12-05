const {test} = require('node:test');
const assert = require('node:assert/strict');
const modulePath = '../site/src/lib/topic-routes.mjs';

test('English topics, project URLs and legacy redirects use the same identity', async () => {
  const {buildTopics, topicRedirects} = await import(modulePath);
  const topics = buildTopics([{data:{id:'a',kind:'post',tags:['项目','网络'],tagLabels:[{key:'项目',zh:'项目',en:'My Project'},{key:'网络',zh:'网络',en:'Network'}]}}]);
  assert.deepEqual(topics.get('网络').paths('tags'), {zh:'/tags/%E7%BD%91%E7%BB%9C/',en:'/en/tags/network/'});
  assert.equal(topics.get('项目').paths('projects/topic').en, '/en/projects/topic/my-project/');
  assert.equal(topicRedirects(topics)['/en/tags/%E7%BD%91%E7%BB%9C/'], '/en/tags/network/');
});

test('Colliding English names stay separate and a legacy route never shadows another topic', async () => {
  const {buildTopics, topicRedirects} = await import(modulePath);
  const topics=buildTopics([{data:{id:'a',kind:'post',tags:['甲','乙','network'],english:{tags:['Network','Network','Networking']}}}]);
  assert.notEqual(topics.get('甲').slug,topics.get('乙').slug);
  assert.notEqual(topics.get('甲').slug,'network');
  const paths=[...topics.values()].map(t=>t.paths('tags').en);
  const redirects=topicRedirects(topics);
  for(const path of paths) assert.equal(redirects[path],undefined);
});

test('Missing translations yield ASCII URLs and preserve a preview base', async () => {
  const {buildTopics}=await import(modulePath);
  const topic=buildTopics([{data:{id:'a',kind:'photo',tags:['未翻译']}}],'/preview/example').get('未翻译');
  assert.match(topic.paths('tags').en,/^\/preview\/example\/en\/tags\/topic-[a-f0-9]+\/$/);
});
