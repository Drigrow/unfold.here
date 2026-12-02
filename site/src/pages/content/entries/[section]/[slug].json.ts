import { getEntryDetailById, getEntrySummaries } from '../../../../lib/content-api';

export async function getStaticPaths() {
  const summaries = await getEntrySummaries();
  return summaries.map((entry) => ({
    params: { section: entry.section, slug: entry.slug },
    props: { entryId: entry.id },
  }));
}

export async function GET({ props }: { props: { entryId: string } }) {
  const detail = await getEntryDetailById(props.entryId);
  if (!detail) {
    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  return Response.json(detail);
}
