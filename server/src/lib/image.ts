// Shared image checks for uploads and ticket scans.

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

// Carries its own HTTP status so the central error handler maps it to 400.
export class ImageError extends Error {
  statusCode = 400;
  code = 'INVALID_IMAGE';
}

function detectImage(buffer: Buffer): { ext: string; contentType: string } | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
  ) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
}

// Decodes a base64 (or data-URL) image, enforcing size and verifying it is a
// real PNG/JPEG/WEBP via magic bytes (not just a trusted extension).
export function decodeImage(image: unknown): { buffer: Buffer; ext: string; contentType: string } {
  if (typeof image !== 'string' || image.length === 0) {
    throw new ImageError('Image data required');
  }
  const base64 = image.includes(',') ? image.slice(image.indexOf(',') + 1) : image;
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) throw new ImageError('Invalid image data');
  if (buffer.length > MAX_BYTES) throw new ImageError('Image too large (max 5MB)');
  const detected = detectImage(buffer);
  if (!detected) throw new ImageError('Unsupported image type (png, jpeg, or webp only)');
  return { buffer, ...detected };
}
