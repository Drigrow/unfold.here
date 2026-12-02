import { getEntrySummaries } from '../../lib/content-api';

export async function GET() {
  return Response.json(await getEntrySummaries());
}
