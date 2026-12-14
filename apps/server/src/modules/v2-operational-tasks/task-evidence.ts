import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

export const maxEvidenceFiles = 12;
export const maxLegacyEvidenceFiles = 3;
export const maxTaskReferenceImages = 3;
export const maxEvidenceFileSize = 5 * 1024 * 1024;
export const maxRawEvidenceTotalSize = 24 * 1024 * 1024;
export const maxEncodedEvidenceFileSize = 768 * 1024;
export const maxEncodedEvidenceTotalSize = 9 * 1024 * 1024;

export async function encodeTaskEvidence(input: Buffer, receivedAt?: Date) {
  try {
    const image = sharp(input, { limitInputPixels: 40_000_000 });
    const { format, pages } = await image.metadata();
    if (
      !format ||
      !['jpeg', 'png', 'webp'].includes(format) ||
      (pages ?? 1) > 1
    ) {
      throw new Error('Unsupported image');
    }
    const resized = image.rotate()
      .resize(1440, 1440, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' });
    let output = resized;
    if (receivedAt) {
      const { data, info } = await resized.removeAlpha().toColourspace('srgb').raw()
        .toBuffer({ resolveWithObject: true });
      const width = Math.min(info.width, 440);
      const height = Math.min(info.height, Math.max(1, Math.floor(width * 0.11)));
      const time = new Date(receivedAt.getTime() + 28_800_000).toISOString().slice(0, 19).replace('T', ' ');
      const watermark = Buffer.from(`<svg width="${width}" height="${height}" viewBox="0 0 440 48" xmlns="http://www.w3.org/2000/svg">
        <rect width="440" height="48" rx="4" fill="#111827" fill-opacity=".8"/>
        <text x="12" y="31" fill="#ffffff" font-size="21" font-family="sans-serif">${time} UTC+08:00</text>
      </svg>`);
      output = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
        .composite([{ input: watermark, left: info.width - width, top: info.height - height }]);
    }
    const { data: jpeg, info } = await output.jpeg({ quality: 78, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    if (jpeg.length > maxEncodedEvidenceFileSize)
      throw new Error('Encoded image too large');
    return {
      image: Uint8Array.from(jpeg),
      byteSize: jpeg.length,
      width: info.width,
      height: info.height
    };
  } catch {
    throw new BadRequestException(
      '照片无法处理，请选用清晰的 JPG、PNG 或 WebP 图片'
    );
  }
}
