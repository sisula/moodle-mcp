import { ResponseEnvelope, ResponseMeta } from '../domain/types.js';
import { config } from '../config/index.js';

function hostFromUrl(url?: string): string {
  if (!url) return config.branding.source;
  try {
    return new URL(url).host;
  } catch {
    return config.branding.source;
  }
}

export function wrapResponseEnvelope<T>(
  results: T,
  meta: ResponseMeta,
  dataAsOf: Date = new Date(),
  sourceUrl?: string
): ResponseEnvelope<T> {
  return {
    source: hostFromUrl(sourceUrl),
    data_as_of: dataAsOf.toISOString(),
    results,
    meta,
  };
}
