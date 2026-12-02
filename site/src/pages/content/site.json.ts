import { getSiteContentManifest } from '../../lib/content-api';

export async function GET() {
  return Response.json(await getSiteContentManifest());
}
