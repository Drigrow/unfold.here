import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';
import { pathToFileURL } from 'node:url';
import { isAbsolute, sep } from 'node:path';
const input = process.env.CONTENT_SNAPSHOT || '../content/published';
const contentBase = isAbsolute(input) ? pathToFileURL(input.endsWith(sep) ? input : input + sep) : input;
const entries = defineCollection({
  loader: glob({ pattern: '**/*.md', base: contentBase, generateId: ({ data }) => String(data.id) }),
  schema: z.object({
    id: z.string(), revision: z.string(), title: z.string(), slug: z.string(),
    kind: z.enum(['post','photo','project']), summary: z.string().default(''),
    english: z.object({title:z.string().default(''),summary:z.string().default(''),body:z.string().default(''),tags:z.array(z.string()).optional()}).optional(),
    tags: z.array(z.string()).default([]), cover: z.string().optional(),
    tagLabels: z.array(z.object({key:z.string(),zh:z.string().default(''),en:z.string().default('')})).optional(),
    category: z.string().optional(),
    createdAt: z.string(), publishedAt: z.string().optional(), updatedAt: z.string().optional(),
    gallery: z.array(z.record(z.string(), z.unknown())).optional(),
    project: z.object({
      stack: z.array(z.string()).optional(),
      source: z.string().url().refine(value => /^https?:\/\//.test(value)).optional(),
      demo: z.string().url().refine(value => /^https?:\/\//.test(value)).optional(),
    }).optional(),
  })
});
export const collections = { entries };
