import { config } from '@/config/env';

export function resolveImageUrl(source: string): string {
  const apiBase = new URL(config.api.baseUrl);
  const apiPath = apiBase.pathname.replace(/\/+$/, '');
  const relativePrefix = `${apiPath}/uploads/images/`;

  if (source.startsWith(relativePrefix)) return source;

  const absolutePrefix = `${apiBase.origin}${relativePrefix}`;
  if (source.startsWith(absolutePrefix)) return source.slice(apiBase.origin.length);

  return source;
}

export function getStagedImageAssetId(
  source: string,
  persistedImages: readonly string[]
): string | null {
  if (persistedImages.includes(source)) return null;
  const match =
    /^\/api\/uploads\/images\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(
      source
    );
  return match?.[1] ?? null;
}
