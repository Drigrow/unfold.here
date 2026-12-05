import {getTopics} from '../lib/content-api';
import {topicRedirects} from '../lib/topic-routes.mjs';

export async function GET() {
  return Response.json(topicRedirects(await getTopics()));
}
