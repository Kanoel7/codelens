import type { ImageAsset } from './codeMapModel';

/** Longest side of a stored image; larger pastes are scaled down, which keeps boards small without visible loss for screenshots. */
const MAX_SIDE = 2560, QUALITY = 0.9;
export const MAX_IMAGE_BYTES = 25_000_000;
export const IMAGE_MIMES = ['image/webp', 'image/png', 'image/jpeg', 'image/gif'];

const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Pixels of a decoded image re-encoded as WebP (PNG where the browser cannot write WebP), scaled to at most MAX_SIDE. */
async function encode(file: Blob): Promise<{ blob: Blob; w: number; h: number }> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', QUALITY));
    // Keep the original when re-encoding would not make it smaller (tiny PNG icons, already compressed files).
    const best = blob && (scale < 1 || blob.size < file.size) ? blob : file;
    return { blob: best, w, h };
  } finally { bitmap.close(); }
}

/** A pasted or dropped image as a board asset: compressed, base64 text for the JSON file, and an ID derived from its content so the same image is stored once. */
export async function imageToAsset(file: Blob): Promise<{ id: string; asset: ImageAsset }> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Image exceeds 25 MB');
  const { blob, w, h } = await encode(file);
  const mime = IMAGE_MIMES.includes(blob.type) ? blob.type : 'image/png';
  const data = await toBase64(blob);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data)));
  return { id: `img-${[...digest.slice(0, 8)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`, asset: { mime, w, h, data } };
}

/** Image files among pasted or dropped items. */
export const imageFiles = (items: DataTransfer | null) => [...(items?.files ?? [])].filter(file => file.type.startsWith('image/'));

// Assets never change for a given ID (the ID is a content hash), so one object URL per asset is enough for every render.
const urls = new Map<string, string>();
export function assetUrl(id: string, asset: ImageAsset) {
  let url = urls.get(id);
  if (!url) {
    const bytes = Uint8Array.from(atob(asset.data), c => c.charCodeAt(0));
    url = URL.createObjectURL(new Blob([bytes], { type: asset.mime }));
    urls.set(id, url);
  }
  return url;
}
