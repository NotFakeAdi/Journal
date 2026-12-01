import { createUploadAction, finalizeUploadAction } from "./actions";
import type { MediaItem } from "./service";

/**
 * Browser helper used by the editor and media library:
 * request a target → PUT the bytes directly to storage → ask the server to
 * verify and process the image. Returns the ready media item.
 */
export async function uploadImage(file: File, onProgress?: (fraction: number) => void): Promise<MediaItem> {
  const created = await createUploadAction({ filename: file.name, contentType: file.type, size: file.size });
  if (!created.ok) throw new Error(created.error);
  const { mediaId, target } = created.data;

  // R2 / local: PUT to a presigned (or locally signed) URL.
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(target.method, target.url);
    for (const [k, v] of Object.entries(target.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}).`)));
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection (and the bucket's CORS settings)."));
    xhr.send(file);
  });

  const finalized = await finalizeUploadAction(mediaId);
  if (!finalized.ok) throw new Error(finalized.error);
  return finalized.data;
}

export const ACCEPTED_IMAGE_TYPES = "image/jpeg,image/png,image/webp,image/avif,image/gif";
