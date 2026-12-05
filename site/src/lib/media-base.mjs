import {readFileSync} from 'node:fs';
export default function mediaBase() {
  let variants={};try{if(process.env.MEDIA_VARIANTS_PATH)variants=JSON.parse(readFileSync(process.env.MEDIA_VARIANTS_PATH,'utf8'))}catch{}
  return (tree) => {
    const base = (process.env.BASE_PATH || '/').replace(/\/$/, '');
    const root = process.env.SITE_LANGUAGE === 'en' ? base.replace(/\/en$/, '') : base;

    function visit(node) {
      if (node.tagName === 'img' && node.properties) {
        const id=String(node.properties.src || '').match(/(?:asset:|\/media\/)([a-f0-9]{64})/)?.[1];
        if(id && variants[id]?.length) { node.properties.srcSet=variants[id].map(item=>`${root}/media/${item.id} ${item.width}w`).join(', ');node.properties.sizes='(max-width:800px) 95vw, 800px'; }
        node.properties.loading='lazy';node.properties.decoding='async';
      }
      if (node.properties) {
        for (const key of ['src', 'href']) {
          const value = node.properties[key];
          if (typeof value !== 'string') continue;
          if (value.startsWith('/media/')) node.properties[key] = root + value;
          else if (
            key === 'href' &&
            /^\/(posts|photos|projects|tags|categories|about|search|archive)(\/|$)/.test(value)
          ) {
            node.properties[key] = base + value;
          }
        }
      }

      if (Array.isArray(node.children)) {
        for (let i = 0; i < node.children.length; i++) {
          const child = node.children[i];
          visit(child);
          if (
            child.type === 'element' &&
            child.tagName === 'p' &&
            Array.isArray(child.children)
          ) {
            const meaningful = child.children.filter(
              (c) => !(c.type === 'text' && !c.value.trim()),
            );
            if (
              meaningful.length === 1 &&
              meaningful[0].type === 'element' &&
              meaningful[0].tagName === 'img' &&
              meaningful[0].properties?.title
            ) {
              const img = meaningful[0];
              const caption = String(img.properties.title);
              delete img.properties.title;
              node.children[i] = {
                type: 'element',
                tagName: 'figure',
                properties: {},
                children: [
                  img,
                  {
                    type: 'element',
                    tagName: 'figcaption',
                    properties: {},
                    children: [{ type: 'text', value: caption }],
                  },
                ],
              };
            }
          }
        }
      }
    }

    visit(tree);
  };
}
