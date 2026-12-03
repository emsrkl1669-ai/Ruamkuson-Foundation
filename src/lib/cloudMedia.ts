import {
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './firebase';

export const CLOUD_MEDIA_URL_PREFIX = '/fb-media/';
export const MAX_CLOUD_PUBLIC_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_CLOUD_ADMIN_UPLOAD_BYTES = 60 * 1024 * 1024; // 60 MB
const FIRESTORE_CHUNK_BYTES = 491520; // 480 KB raw binary -> ~655 KB base64 (< 1 MiB doc limit)
const EICAR_SIG = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

const PUBLIC_EXT_SET = new Set(['.jpg', '.png', '.webp', '.pdf']);
const ADMIN_EXT_SET = new Set(['.jpg', '.png', '.webp', '.pdf', '.mp4', '.mov', '.avi', '.webm']);

const EXT_ALIASES: Record<string, string> = {
  '.jpeg': '.jpg',
  '.jfif': '.jpg',
  '.pjpeg': '.jpg',
  '.pjp': '.jpg',
  '.m4v': '.mp4',
};

const MIME_TO_CANONICAL_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/x-png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'application/x-pdf': '.pdf',
  'video/mp4': '.mp4',
  'application/mp4': '.mp4',
  'video/x-m4v': '.mp4',
  'video/quicktime': '.mov',
  'video/x-msvideo': '.avi',
  'video/avi': '.avi',
  'video/webm': '.webm',
};

const EXT_TO_CANONICAL_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.webm': 'video/webm',
};

const BLOCKED_MIME_PREFIXES = ['text/html', 'application/javascript', 'text/javascript', 'image/svg'];

export function isCloudMediaUrl(url?: string): boolean {
  return Boolean(url && url.startsWith(CLOUD_MEDIA_URL_PREFIX));
}

export function extractCloudBlobId(url?: string): string | null {
  if (!url || !url.startsWith(CLOUD_MEDIA_URL_PREFIX)) return null;
  const clean = url.slice(CLOUD_MEDIA_URL_PREFIX.length).split('?')[0].split('#')[0];
  const dotIdx = clean.indexOf('.');
  const id = (dotIdx >= 0 ? clean.slice(0, dotIdx) : clean).trim();
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : null;
}

function resolveCanonicalExt(fileName: string, mimeType?: string): string {
  const name = (fileName || '').trim();
  const dotIdx = name.lastIndexOf('.');
  const rawExt = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
  if (rawExt) {
    return EXT_ALIASES[rawExt] || rawExt;
  }
  const cleanMime = (mimeType || '').trim().toLowerCase().split(';')[0];
  return MIME_TO_CANONICAL_EXT[cleanMime] || '';
}

function isImageMagicBytes(buf: Uint8Array): boolean {
  if (buf.length < 4) return false;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return true;
  }
  // WEBP (RIFF....WEBP)
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return true;
  }
  return false;
}

function bytesToLatin1(buf: Uint8Array, limit = buf.length): string {
  const len = Math.min(limit, buf.length);
  const parts: string[] = [];
  const slice = 0x4000;
  for (let i = 0; i < len; i += slice) {
    parts.push(String.fromCharCode.apply(null, buf.subarray(i, Math.min(len, i + slice)) as unknown as number[]));
  }
  return parts.join('');
}

function isVideoMagicBytes(buf: Uint8Array): boolean {
  if (buf.length < 12) return false;
  const header8k = bytesToLatin1(buf, Math.min(8192, buf.length));
  // MP4 / QuickTime MOV ISO BMFF boxes
  const bmffTokens = ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot', 'uuid'];
  for (const tok of bmffTokens) {
    const idx = header8k.indexOf(tok);
    if (idx >= 4 && idx < 4096) return true;
  }
  // AVI (RIFF....AVI )
  if (header8k.startsWith('RIFF') && header8k.slice(8, 12) === 'AVI ') {
    return true;
  }
  // WEBM / Matroska (EBML header)
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return true;
  }
  return false;
}

export async function validateClientUploadFile(
  file: File,
  isPublicUpload: boolean
): Promise<{ ext: string; mimeType: string }> {
  if (!file || file.size <= 0) {
    throw new Error('ไฟล์ที่เลือกว่างเปล่าหรือไม่สามารถอ่านข้อมูลได้');
  }
  const cleanMime = (file.type || '').trim().toLowerCase().split(';')[0];
  if (cleanMime && BLOCKED_MIME_PREFIXES.some((p) => cleanMime.startsWith(p))) {
    throw new Error('ไม่อนุญาตให้อัปโหลดไฟล์สคริปต์หรือ SVG');
  }

  const ext = resolveCanonicalExt(file.name, cleanMime);
  const allowedExts = isPublicUpload ? PUBLIC_EXT_SET : ADMIN_EXT_SET;
  if (!ext || !allowedExts.has(ext)) {
    throw new Error(
      isPublicUpload
        ? 'รองรับเฉพาะไฟล์ JPG, PNG, WEBP และ PDF เท่านั้น'
        : 'รองรับเฉพาะไฟล์ JPG, PNG, WEBP, PDF, MP4, MOV, AVI และ WEBM เท่านั้น'
    );
  }

  const maxSize = isPublicUpload ? MAX_CLOUD_PUBLIC_UPLOAD_BYTES : MAX_CLOUD_ADMIN_UPLOAD_BYTES;
  if (file.size > maxSize) {
    throw new Error(
      isPublicUpload
        ? 'ไฟล์มีขนาดใหญ่เกิน 15MB กรุณาย่อขนาดไฟล์ก่อนอัปโหลด'
        : 'ไฟล์มีขนาดใหญ่เกิน 60MB สำหรับการอัปโหลดตรงบนโดเมนนี้ กรุณาลดขนาดไฟล์ไม่เกิน 60MB หรือแนบลิงก์ YouTube / Facebook แทน'
    );
  }

  const headLen = Math.min(65536, file.size);
  const headBuf = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
  const latin1 = bytesToLatin1(headBuf);

  if (latin1.includes(EICAR_SIG)) {
    throw new Error('ระบบตรวจสอบความปลอดภัยตรวจพบไฟล์ต้องสงสัย (EICAR Signature Blocked)');
  }

  const isExe =
    (headBuf[0] === 0x4d && headBuf[1] === 0x5a) || // MZ
    (headBuf[0] === 0x7f && headBuf[1] === 0x45 && headBuf[2] === 0x4c && headBuf[3] === 0x46) || // ELF
    (headBuf[0] === 0x50 && headBuf[1] === 0x4b && headBuf[2] === 0x03 && headBuf[3] === 0x04) || // ZIP/JAR
    latin1.startsWith('#!');
  if (isExe) {
    throw new Error('ตรวจพบไฟล์ปฏิบัติการหรือสคริปต์ที่ไม่อนุญาตให้อัปโหลด');
  }

  if (PUBLIC_EXT_SET.has(ext)) {
    const lower = latin1.toLowerCase();
    if (lower.includes('<script') || lower.includes('<?php') || (ext !== '.pdf' && lower.includes('<svg'))) {
      throw new Error('ตรวจพบโค้ดสคริปต์แฝงในไฟล์สื่อ ระบบไม่อนุญาตให้อัปโหลด');
    }
  }

  let validMagic = false;
  if (ext === '.jpg' || ext === '.png' || ext === '.webp') {
    validMagic = isImageMagicBytes(headBuf);
  } else if (ext === '.pdf') {
    validMagic = latin1.slice(0, 1024).includes('%PDF-');
  } else {
    validMagic = isVideoMagicBytes(headBuf);
  }

  if (!validMagic) {
    throw new Error(`รูปแบบเนื้อหาไฟล์ไม่ตรงกับนามสกุล ${ext}`);
  }

  const canonicalMime = EXT_TO_CANONICAL_MIME[ext] || 'application/octet-stream';
  return { ext, mimeType: canonicalMime };
}

function uint8ToBase64(bytes: Uint8Array): string {
  const SLICE = 0x4000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += SLICE) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + SLICE));
    parts.push(String.fromCharCode.apply(null, sub as unknown as number[]));
  }
  return btoa(parts.join(''));
}

export function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function genCloudBlobId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
  return `mb-${Date.now()}-${rand}`;
}

export interface CloudUploadResult {
  url: string;
  filename: string;
  mimeType: string;
  size: number;
}

export async function uploadFileToFirestoreCloud(
  file: File,
  options: { isPublicUpload: boolean; onProgress?: (pct: number) => void }
): Promise<CloudUploadResult> {
  const { ext, mimeType } = await validateClientUploadFile(file, options.isPublicUpload);
  const blobId = genCloudBlobId();
  const chunkCount = Math.max(1, Math.ceil(file.size / FIRESTORE_CHUNK_BYTES));
  const uploadedBy = options.isPublicUpload
    ? 'public'
    : (auth.currentUser?.email || auth.currentUser?.uid || 'admin').slice(0, 160);
  const cleanFileName = (file.name || `${blobId}${ext}`).trim().slice(0, 250) || `${blobId}${ext}`;

  options.onProgress?.(2);

  // Write parent header document first so subcollection security rule `exists(...)` passes deterministically
  const headerRef = doc(db, 'media_blobs', blobId);
  await setDoc(headerRef, {
    id: blobId,
    fileName: cleanFileName,
    mimeType,
    ext,
    totalSize: file.size,
    chunkSize: FIRESTORE_CHUNK_BYTES,
    chunkCount,
    isPublicUpload: options.isPublicUpload,
    uploadedBy,
    createdAt: new Date().toISOString(),
  });

  let nextIdx = 0;
  let completedChunks = 0;
  const concurrency = Math.min(3, chunkCount);

  const uploadSingleChunk = async (idx: number): Promise<void> => {
    const start = idx * FIRESTORE_CHUNK_BYTES;
    const end = Math.min(file.size, start + FIRESTORE_CHUNK_BYTES);
    const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());
    const data = uint8ToBase64(bytes);
    const chunkRef = doc(db, 'media_blobs', blobId, 'chunks', String(idx));

    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await setDoc(chunkRef, {
          blobId,
          index: idx,
          data,
        });
        completedChunks++;
        if (options.onProgress) {
          const pct = Math.min(99, Math.max(5, Math.round((completedChunks / chunkCount) * 98) + 2));
          options.onProgress(pct);
        }
        return;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('อัปโหลดชิ้นส่วนไฟล์ขึ้นคลาวด์ไม่สำเร็จ');
  };

  try {
    const workers = Array.from({ length: concurrency }, async () => {
      while (true) {
        const myIdx = nextIdx++;
        if (myIdx >= chunkCount) break;
        await uploadSingleChunk(myIdx);
      }
    });
    await Promise.all(workers);
    options.onProgress?.(100);
    return {
      url: `${CLOUD_MEDIA_URL_PREFIX}${blobId}${ext}`,
      filename: cleanFileName,
      mimeType,
      size: file.size,
    };
  } catch (err) {
    // Best-effort cleanup if an admin upload aborted partway
    if (!options.isPublicUpload) {
      void cleanupBlobDocs(blobId, chunkCount);
    }
    throw err;
  }
}

async function cleanupBlobDocs(blobId: string, chunkCount: number): Promise<void> {
  try {
    const batchLimit = 400;
    for (let start = 0; start < chunkCount; start += batchLimit) {
      const end = Math.min(chunkCount, start + batchLimit);
      const batch = writeBatch(db);
      for (let i = start; i < end; i++) {
        batch.delete(doc(db, 'media_blobs', blobId, 'chunks', String(i)));
      }
      if (end === chunkCount) {
        batch.delete(doc(db, 'media_blobs', blobId));
      }
      await batch.commit();
    }
    if (chunkCount === 0) {
      const b = writeBatch(db);
      b.delete(doc(db, 'media_blobs', blobId));
      await b.commit();
    }
  } catch {
    // Non-blocking cleanup
  }
}

export async function deleteCloudMediaBlob(url: string): Promise<void> {
  const blobId = extractCloudBlobId(url);
  if (!blobId) return;
  try {
    const headerRef = doc(db, 'media_blobs', blobId);
    const snap = await getDocFromServer(headerRef).catch(() => getDoc(headerRef));
    const chunkCount = snap.exists() ? Number(snap.data()?.chunkCount) || 0 : 0;
    await cleanupBlobDocs(blobId, chunkCount);
  } catch {
    // Non-blocking cleanup
  }
}

interface MediaBlobHeader {
  id: string;
  fileName: string;
  mimeType: string;
  totalSize: number;
  chunkCount: number;
}

const resolvedObjectUrlCache = new Map<string, string>();
const inflightObjectUrlMap = new Map<string, Promise<string>>();
const MAX_CACHED_OBJECT_URLS = 60;

function rememberObjectUrl(key: string, objectUrl: string): void {
  if (resolvedObjectUrlCache.has(key)) {
    const prev = resolvedObjectUrlCache.get(key);
    if (prev && prev !== objectUrl) URL.revokeObjectURL(prev);
    resolvedObjectUrlCache.delete(key);
  }
  resolvedObjectUrlCache.set(key, objectUrl);
  while (resolvedObjectUrlCache.size > MAX_CACHED_OBJECT_URLS) {
    const oldestKey = resolvedObjectUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldestVal = resolvedObjectUrlCache.get(oldestKey);
    if (oldestVal) URL.revokeObjectURL(oldestVal);
    resolvedObjectUrlCache.delete(oldestKey);
  }
}

export async function resolveCloudMediaBlob(
  url: string
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const blobId = extractCloudBlobId(url);
  if (!blobId) {
    throw new Error('ลิงก์ไฟล์สื่อไม่ถูกต้อง');
  }

  const headerRef = doc(db, 'media_blobs', blobId);
  const headerSnap = await getDocFromServer(headerRef).catch(() => getDoc(headerRef));
  if (!headerSnap.exists()) {
    throw new Error('ไม่พบไฟล์สื่อในระบบคลาวด์');
  }
  const header = headerSnap.data() as MediaBlobHeader;
  const chunkCount = Math.max(1, Number(header.chunkCount) || 1);
  const chunkBuffers: Uint8Array[] = new Array(chunkCount);

  let nextIdx = 0;
  const concurrency = Math.min(4, chunkCount);
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= chunkCount) break;
      const chunkRef = doc(db, 'media_blobs', blobId, 'chunks', String(idx));
      const snap = await getDocFromServer(chunkRef).catch(() => getDoc(chunkRef));
      if (!snap.exists()) {
        throw new Error(`ข้อมูลไฟล์ไม่ครบถ้วน (chunk ${idx})`);
      }
      const b64 = String(snap.data()?.data || '');
      chunkBuffers[idx] = base64ToUint8(b64);
    }
  });
  await Promise.all(workers);

  const blobParts: BlobPart[] = chunkBuffers.map((arr) => new Uint8Array(arr));
  const mimeType = header.mimeType || 'application/octet-stream';
  const blob = new Blob(blobParts, { type: mimeType });
  return {
    blob,
    fileName: header.fileName || `${blobId}`,
    mimeType,
  };
}

export async function resolveCloudMediaUrl(url: string): Promise<string> {
  if (!isCloudMediaUrl(url)) return url;
  const blobId = extractCloudBlobId(url);
  if (!blobId) return '';

  const cached = resolvedObjectUrlCache.get(blobId);
  if (cached) return cached;

  const inflight = inflightObjectUrlMap.get(blobId);
  if (inflight) return inflight;

  const task = resolveCloudMediaBlob(url)
    .then(({ blob }) => {
      const objectUrl = URL.createObjectURL(blob);
      rememberObjectUrl(blobId, objectUrl);
      return objectUrl;
    })
    .finally(() => {
      inflightObjectUrlMap.delete(blobId);
    });

  inflightObjectUrlMap.set(blobId, task);
  return task;
}

export async function downloadCloudMediaFile(url: string, preferredFilename?: string): Promise<void> {
  const { blob, fileName } = await resolveCloudMediaBlob(url);
  const objUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = preferredFilename || fileName || 'download';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
  }
}
