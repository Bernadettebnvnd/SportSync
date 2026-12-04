export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_PHOTOS_PER_VENUE = 6;

const MAX_DIMENSION_PX = 1600;
const TARGET_QUALITY = 0.82;

export function validateFacilityImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_TYPES)[number])) {
    throw new Error(
      `Unsupported image format "${file.type || 'unknown'}". Please upload a JPEG, PNG, or WebP image.`
    );
  }
  if (file.size > MAX_UPLOAD_BYTES * 3) {
    // Hard sanity limit even before client compression (15 MB raw)
    throw new Error('Selected image is too large. Please choose a photo under 15 MB.');
  }
}

/**
 * Compresses and resizes a facility photo in the browser using Canvas (max 1600px side, ~82% quality),
 * converting to WebP when supported (falling back to JPEG). Enforces <= 5 MB final size.
 */
export async function compressFacilityImage(file: File): Promise<File> {
  validateFacilityImageFile(file);

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new Error('Image exceeds the 5 MB limit.');
    }
    return file;
  }

  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;

  try {
    let width = 0;
    let height = 0;
    let drawSource: CanvasImageSource;

    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      drawSource = bitmap;
    } else {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode selected image.'));
        el.src = objectUrl!;
      });
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      drawSource = img;
    }

    if (!width || !height) {
      throw new Error('Could not read image dimensions.');
    }

    const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    // Skip re-encoding if already small and <= 1.2 MB
    if (scale === 1 && file.size <= 1.2 * 1024 * 1024) {
      return file;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (file.size <= MAX_UPLOAD_BYTES) return file;
      throw new Error('Unable to compress image in this browser.');
    }

    ctx.drawImage(drawSource, 0, 0, targetW, targetH);

    const preferMime =
      file.type === 'image/png' ? 'image/webp' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

    const encode = (mime: string, quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));

    let blob = await encode(preferMime, TARGET_QUALITY);
    if (!blob || (preferMime === 'image/webp' && blob.type !== 'image/webp')) {
      blob = await encode('image/jpeg', TARGET_QUALITY);
    }

    if (!blob) {
      if (file.size <= MAX_UPLOAD_BYTES) return file;
      throw new Error('Failed to compress image.');
    }

    // If compressed output is still larger than 5 MB, step quality down once more
    if (blob.size > MAX_UPLOAD_BYTES) {
      const retryMime = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
      const smallerBlob = await encode(retryMime, 0.65);
      if (smallerBlob) {
        blob = smallerBlob;
      }
    }

    if (blob.size > MAX_UPLOAD_BYTES) {
      throw new Error('Compressed image still exceeds the 5 MB per-photo limit. Please choose a smaller photo.');
    }

    // Keep original if compression actually grew a small file
    if (blob.size >= file.size && file.size <= MAX_UPLOAD_BYTES) {
      return file;
    }

    const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'facility-photo';
    return new File([blob], `${baseName}.${ext}`, { type: blob.type });
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
