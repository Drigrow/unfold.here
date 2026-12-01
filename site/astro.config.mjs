import { defineConfig } from 'astro/config';
import { resolve } from 'node:path';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { unified } from '@astrojs/markdown-remark';
// Apply preview base to inline, reference-style and HTML media links alike.
import mediaBase from './src/lib/media-base.mjs';
export default defineConfig({
  site: process.env.SITE_URL || 'https://unfold.here',
  base: process.env.BASE_PATH || '/',
  output: 'static',
  publicDir: process.env.PUBLIC_ASSETS || './public',
  compressHTML: true,
  outDir: process.env.BUILD_OUTPUT || './dist',
  cacheDir: process.env.BUILD_CACHE ? resolve(process.env.BUILD_CACHE) : undefined,
  markdown: { syntaxHighlight: 'shiki', processor: unified({remarkPlugins: [remarkMath], rehypePlugins: [rehypeKatex, mediaBase]}) },
});
