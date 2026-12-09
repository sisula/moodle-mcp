import { MoodleClient } from './moodle-client.js';
import { QueryCache } from './cache.js';

export { MoodleClient, flattenMoodleParams } from './moodle-client.js';
export { QueryCache } from './cache.js';

export const defaultMoodleClient = new MoodleClient();
export const defaultQueryCache = new QueryCache();
