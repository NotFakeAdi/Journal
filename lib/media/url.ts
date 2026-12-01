/**
 * Media URLs. Media is never public: the owner reads images through
 * /media/<id> (owner session required) and a guest through
 * /s/<publicId>/media/<id> (share session required). Client- and server-safe.
 *
 * Do not pass these URLs to next/image: its optimiser fetches without the
 * browser's cookies (so it would get 404) and would cache the result
 * outside the authorisation check. Use a plain <img>.
 */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function isMediaId(value: unknown): value is string {
  return typeof value === "string" && new RegExp(`^${UUID.source}$`, "i").test(value);
}

/** The owner URL of a media item. */
export function mediaUrl(id: string): string {
  return `/media/${id}`;
}

/**
 * The media id inside a storage key (`media/2026/11/<id>.jpg`,
 * `incoming/<id>`), or null.
 */
export function mediaIdFromStorageKey(storageKey: string): string | null {
  const match = storageKey.match(new RegExp(`(?:^|/)(${UUID.source})(?:\.[a-z0-9]+)?$`, "i"));
  return match ? match[1].toLowerCase() : null;
}
