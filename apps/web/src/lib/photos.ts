import exifr from 'exifr';

export interface PreparedPhoto {
  photo: Blob;
  thumb: Blob;
  width: number;
  height: number;
  takenAt: number | null;
  lat: number | null;
  lon: number | null;
  name: string;
  /** True when the photo itself said when or where it was taken. */
  located: boolean;
}

const MAX = 2048;
const THUMB = 520;

async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`${file.name} is in a format this browser can’t open. Export it as a JPEG and add it again.`);
  }
}

function toBlob(bmp: ImageBitmap, max: number, quality: number): Promise<{ blob: Blob; w: number; h: number }> {
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res({ blob: b, w, h }) : rej(new Error('Couldn’t shrink the photo.'))), 'image/jpeg', quality));
}

/**
 * Reads when and where a photo was taken, then shrinks it on the device so
 * uploads stay small. Location is only used to place the photo on the route.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  let takenAt: number | null = null;
  let lat: number | null = null;
  let lon: number | null = null;
  try {
    const x = await exifr.parse(file, { gps: true, tiff: true, exif: true, pick: ['DateTimeOriginal', 'CreateDate', 'OffsetTimeOriginal', 'latitude', 'longitude'] });
    const d: Date | undefined = x?.DateTimeOriginal ?? x?.CreateDate;
    if (d instanceof Date && !Number.isNaN(d.getTime())) {
      takenAt = d.getTime();
      // exifr reads the wall time as local; correct it when the camera saved an offset.
      const off: string | undefined = x?.OffsetTimeOriginal;
      const m = off?.match(/^([+-])(\d{2}):?(\d{2})$/);
      if (m) {
        const mins = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
        takenAt = d.getTime() - d.getTimezoneOffset() * 60_000 - mins * 60_000;
      }
    }
    if (typeof x?.latitude === 'number' && typeof x?.longitude === 'number') {
      lat = x.latitude;
      lon = x.longitude;
    }
  } catch {
    /* no EXIF: fall back to the file time */
  }
  const located = takenAt != null || (lat != null && lon != null);
  if (takenAt == null && file.lastModified) takenAt = file.lastModified;
  const bmp = await decode(file);
  try {
    const full = await toBlob(bmp, MAX, 0.86);
    const thumb = await toBlob(bmp, THUMB, 0.8);
    return { photo: full.blob, thumb: thumb.blob, width: full.w, height: full.h, takenAt, lat, lon, name: file.name, located };
  } finally {
    bmp.close();
  }
}

export function photoForm(p: PreparedPhoto, caption?: string): FormData {
  const f = new FormData();
  f.append('photo', p.photo, 'photo.jpg');
  f.append('thumb', p.thumb, 'thumb.jpg');
  if (p.takenAt != null) f.append('takenAt', String(p.takenAt));
  if (p.lat != null && p.lon != null) {
    f.append('lat', String(p.lat));
    f.append('lon', String(p.lon));
  }
  f.append('width', String(p.width));
  f.append('height', String(p.height));
  if (caption) f.append('caption', caption);
  return f;
}
