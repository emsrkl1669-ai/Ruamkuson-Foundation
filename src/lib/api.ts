import { auth } from './firebase';
import {
  CLOUD_MEDIA_URL_PREFIX,
  deleteCloudMediaBlob,
  downloadCloudMediaFile,
  isCloudMediaUrl,
  uploadFileToFirestoreCloud,
} from './cloudMedia';
import type { StaffMember } from '../types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

class MissingUploadBackendError extends Error {
  constructor() {
    super('UPLOAD_BACKEND_UNAVAILABLE');
  }
}

let cachedUploadBackendAvailable: boolean | null = null;
let uploadBackendProbeInFlight: Promise<boolean> | null = null;

function isMissingBackendResponse(status: number, rawBody: string, contentType?: string | null): boolean {
  if (status === 404 || status === 405) return true;
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  if (/^\s*<!doctype\s+html|^\s*<html/i.test(rawBody || '')) return true;
  return false;
}

async function hasExpressUploadBackend(): Promise<boolean> {
  if (cachedUploadBackendAvailable !== null) {
    return cachedUploadBackendAvailable;
  }
  if (uploadBackendProbeInFlight) {
    return uploadBackendProbeInFlight;
  }

  uploadBackendProbeInFlight = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3000) : null;
    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        cache: 'no-store',
        signal: controller?.signal,
      });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.toLowerCase().includes('application/json')) {
        cachedUploadBackendAvailable = false;
        return false;
      }
      const json = (await res.json()) as { ok?: boolean; storageDir?: string };
      const available = Boolean(json && json.ok === true && json.storageDir);
      cachedUploadBackendAvailable = available;
      return available;
    } catch {
      cachedUploadBackendAvailable = false;
      return false;
    } finally {
      if (timer) clearTimeout(timer);
      uploadBackendProbeInFlight = null;
    }
  })();

  return uploadBackendProbeInFlight;
}

export interface UploadedFileResult {
  url: string;
  filename: string;
  mimeType?: string;
  size?: number;
}

export function extractErrorMessage(
  err: unknown,
  fallback = 'เกิดข้อผิดพลาดในการบันทึกข้อมูล'
): string {
  if (!(err instanceof Error)) return String(err || fallback);
  try {
    const parsed = JSON.parse(err.message);
    if (parsed && typeof parsed.error === 'string') {
      return parsed.error;
    }
  } catch {
    // plain Error message
  }
  return err.message || fallback;
}

export function formatFirebaseAuthError(
  err: unknown,
  fallback = 'ไม่สามารถเข้าสู่ระบบได้ กรุณาลองใหม่อีกครั้ง'
): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = extractErrorMessage(err, fallback);
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/unauthorized-domain' || msg.includes('auth/unauthorized-domain')) {
    return `โดเมนปัจจุบัน (${host || 'unknown'}) ยังไม่ได้รับอนุญาตให้ใช้ Google Sign-In ใน Firebase Auth (auth/unauthorized-domain) กรุณาเพิ่มโดเมนนี้ใน Firebase Console → Authentication → Settings → Authorized domains หรือเข้าสู่ระบบด้วยอีเมลและรหัสผ่าน`;
  }
  if (code === 'auth/popup-blocked' || msg.includes('auth/popup-blocked')) {
    return 'เบราว์เซอร์บล็อกหน้าต่างเข้าสู่ระบบ (Popup) กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้แล้วลองอีกครั้ง';
  }
  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    msg.includes('auth/popup-closed-by-user')
  ) {
    return 'ยกเลิกการเข้าสู่ระบบด้วย Google Account';
  }
  if (code === 'auth/operation-not-allowed' || msg.includes('auth/operation-not-allowed')) {
    return 'ระบบเข้าสู่ระบบด้วยอีเมลและรหัสผ่านยังไม่ได้เปิดใช้งานใน Firebase Console (Authentication → Sign-in method → เปิดใช้งาน Email/Password)';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  }
  if (code === 'auth/invalid-email') {
    return 'รูปแบบอีเมลไม่ถูกต้อง';
  }
  if (code === 'auth/too-many-requests') {
    return 'มีการพยายามเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง';
  }
  if (code === 'auth/network-request-failed') {
    return 'ไม่สามารถเชื่อมต่อระบบยืนยันตัวตนได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต';
  }
  if (code === 'auth/user-disabled') {
    return 'บัญชีผู้ใช้นี้ถูกระงับการใช้งานในระบบยืนยันตัวตน';
  }
  return msg;
}

const CHUNK_UPLOAD_THRESHOLD_BYTES = 4 * 1024 * 1024; // 4MB per request (well below Cloud Run 32MB limit)
const MAX_PUBLIC_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_ADMIN_UPLOAD_BYTES = 250 * 1024 * 1024;

const CLIENT_MIME_TO_EXT: Record<string, string> = {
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

export function normalizeUploadFile(file: File): File {
  const name = (file.name || '').trim();
  const dotIdx = name.lastIndexOf('.');
  const rawExt = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
  const cleanMime = (file.type || '').trim().toLowerCase().split(';')[0];

  if (rawExt === '.jfif' || rawExt === '.pjpeg' || rawExt === '.pjp') {
    const nextName = `${name.slice(0, dotIdx)}.jpg`;
    return new File([file], nextName, { type: cleanMime || 'image/jpeg', lastModified: file.lastModified });
  }
  if (rawExt === '.m4v') {
    const nextName = `${name.slice(0, dotIdx)}.mp4`;
    return new File([file], nextName, { type: cleanMime || 'video/mp4', lastModified: file.lastModified });
  }
  if (!rawExt) {
    const inferredExt = CLIENT_MIME_TO_EXT[cleanMime] || '';
    if (inferredExt) {
      const base = name || `upload-${Date.now()}`;
      return new File([file], `${base}${inferredExt}`, {
        type: cleanMime,
        lastModified: file.lastModified,
      });
    }
  }
  return file;
}

async function getValidAdminToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError('กรุณาเข้าสู่ระบบผู้ดูแลระบบก่อนอัปโหลดไฟล์', 401);
  }
  return user.getIdToken(forceRefresh);
}

function isRetryableUploadStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseServerUploadError(status: number, rawText: string, fallback: string): string {
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      // response may be HTML from a reverse proxy (e.g. 413/502)
    }
  }
  if (status === 413) {
    return 'ไฟล์มีขนาดใหญ่เกินขีดจำกัดของเครือข่าย (HTTP 413) กรุณาลองอัปโหลดใหม่อีกครั้ง';
  }
  if (status === 502 || status === 503 || status === 504) {
    return `เซิร์ฟเวอร์อัปโหลดไม่ตอบสนองชั่วคราว (HTTP ${status}) กรุณาลองใหม่อีกครั้ง`;
  }
  return fallback;
}

async function uploadFormData<T>(
  url: string,
  formData: FormData,
  requireAdminToken: boolean
): Promise<T> {
  const maxAttempts = 2;
  let forceRefresh = false;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const headers = new Headers();
    if (requireAdminToken) {
      const token = await getValidAdminToken(forceRefresh);
      headers.set('Authorization', `Bearer ${token}`);
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: formData,
        cache: 'no-store',
      });

      const ct = res.headers.get('content-type') || '';
      if (res.ok) {
        if (!ct.toLowerCase().includes('application/json')) {
          const text = await res.text().catch(() => '');
          if (isMissingBackendResponse(res.status, text, ct)) {
            cachedUploadBackendAvailable = false;
            throw new MissingUploadBackendError();
          }
          return JSON.parse(text) as T;
        }
        return (await res.json()) as T;
      }

      if (requireAdminToken && res.status === 401 && !forceRefresh && attempt + 1 < maxAttempts) {
        forceRefresh = true;
        continue;
      }

      const raw = await res.text().catch(() => '');
      if (isMissingBackendResponse(res.status, raw, ct)) {
        cachedUploadBackendAvailable = false;
        throw new MissingUploadBackendError();
      }
      const msg = parseServerUploadError(res.status, raw, `เกิดข้อผิดพลาดในการอัปโหลด (${res.status})`);
      if (isRetryableUploadStatus(res.status) && attempt + 1 < maxAttempts) {
        await delayMs(500);
        continue;
      }
      throw new ApiError(msg, res.status);
    } catch (err) {
      if (err instanceof MissingUploadBackendError) throw err;
      if (err instanceof ApiError) throw err;
      if (attempt + 1 < maxAttempts) {
        await delayMs(500);
        continue;
      }
      throw new ApiError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์อัปโหลดได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่', 0);
    }
  }

  throw new ApiError('เกิดข้อผิดพลาดในการอัปโหลด', 0);
}

function sendSingleChunkXhr(
  uploadId: string,
  index: number,
  chunkBlob: Blob,
  token: string,
  onChunkLoaded: (loadedBytes: number) => void
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload-chunk/${encodeURIComponent(uploadId)}?index=${index}`, true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onChunkLoaded(ev.loaded);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onChunkLoaded(chunkBlob.size);
        resolve();
      } else if (isMissingBackendResponse(xhr.status, xhr.responseText || '', xhr.getResponseHeader('content-type'))) {
        cachedUploadBackendAvailable = false;
        reject(new MissingUploadBackendError());
      } else {
        const msg = parseServerUploadError(
          xhr.status,
          xhr.responseText || '',
          `อัปโหลดชิ้นส่วนที่ ${index + 1} ไม่สำเร็จ (${xhr.status})`
        );
        reject(new ApiError(msg, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('เกิดข้อผิดพลาดในการเชื่อมต่อระหว่างส่งชิ้นส่วนไฟล์', 0));
    };

    xhr.send(chunkBlob);
  });
}

async function fetchJsonWithRetry<T>(
  url: string,
  initBuilder: (token: string) => RequestInit,
  fallbackError: string,
  initialToken: string
): Promise<{ data: T; token: string }> {
  let currentToken = initialToken;
  let refreshedOn401 = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, initBuilder(currentToken));
      const ct = res.headers.get('content-type') || '';
      if (res.ok) {
        if (!ct.toLowerCase().includes('application/json')) {
          const text = await res.text().catch(() => '');
          if (isMissingBackendResponse(res.status, text, ct)) {
            cachedUploadBackendAvailable = false;
            throw new MissingUploadBackendError();
          }
          return { data: JSON.parse(text) as T, token: currentToken };
        }
        return { data: (await res.json()) as T, token: currentToken };
      }
      if (res.status === 401 && !refreshedOn401) {
        refreshedOn401 = true;
        currentToken = await getValidAdminToken(true);
        continue;
      }
      const raw = await res.text().catch(() => '');
      if (isMissingBackendResponse(res.status, raw, ct)) {
        cachedUploadBackendAvailable = false;
        throw new MissingUploadBackendError();
      }
      const msg = parseServerUploadError(res.status, raw, `${fallbackError} (${res.status})`);
      if (isRetryableUploadStatus(res.status) && attempt < 2) {
        await delayMs(450 * (attempt + 1));
        continue;
      }
      throw new ApiError(msg, res.status);
    } catch (err) {
      if (err instanceof MissingUploadBackendError) throw err;
      if (err instanceof ApiError) throw err;
      if (attempt < 2) {
        await delayMs(450 * (attempt + 1));
        continue;
      }
      throw new ApiError(`${fallbackError} กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต`, 0);
    }
  }
  throw new ApiError(fallbackError, 0);
}

async function uploadAdminFileChunked(
  file: File,
  initialToken: string,
  onProgress?: (pct: number) => void
): Promise<UploadedFileResult> {
  const initResult = await fetchJsonWithRetry<{ uploadId: string; chunkSize: number }>(
    '/api/upload-chunk/init',
    (tok) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok}`,
      },
      body: JSON.stringify({
        filename: file.name,
        mimeType: file.type || '',
        totalSize: file.size,
      }),
      cache: 'no-store',
    }),
    'เริ่มต้นอัปโหลดไฟล์ไม่สำเร็จ',
    initialToken
  );

  let activeToken = initResult.token;
  const { uploadId, chunkSize } = initResult.data;
  const partSize = Math.max(1024 * 1024, Number(chunkSize) || CHUNK_UPLOAD_THRESHOLD_BYTES);
  const totalChunks = Math.max(1, Math.ceil(file.size / partSize));

  try {
    let completedBytes = 0;
    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * partSize;
      const end = Math.min(file.size, start + partSize);
      const slice = file.slice(start, end);

      let attempt = 0;
      let refreshedChunkToken = false;
      while (true) {
        try {
          await sendSingleChunkXhr(uploadId, idx, slice, activeToken, (loadedInChunk) => {
            if (onProgress) {
              const overall = Math.min(
                97,
                Math.max(1, Math.round(((completedBytes + loadedInChunk) / file.size) * 97))
              );
              onProgress(overall);
            }
          });
          break;
        } catch (err) {
          const status = err instanceof ApiError ? err.status : 0;
          if (status === 401 && !refreshedChunkToken) {
            refreshedChunkToken = true;
            activeToken = await getValidAdminToken(true);
            continue;
          }
          attempt++;
          if (!isRetryableUploadStatus(status) || attempt >= 3) {
            throw err;
          }
          await delayMs(450 * attempt);
        }
      }
      completedBytes = end;
    }

    onProgress?.(98);
    const completeResult = await fetchJsonWithRetry<UploadedFileResult>(
      `/api/upload-chunk/${encodeURIComponent(uploadId)}/complete`,
      (tok) => ({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({ totalChunks }),
        cache: 'no-store',
      }),
      'รวมไฟล์ที่อัปโหลดไม่สำเร็จ',
      activeToken
    );

    onProgress?.(100);
    return completeResult.data;
  } catch (err) {
    // Best-effort cleanup of incomplete chunk session
    void fetch(`/api/upload-chunk/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${activeToken}` },
      cache: 'no-store',
    }).catch(() => undefined);
    throw err;
  }
}

function sendSingleFileXhrOnce(
  file: File,
  token: string,
  onProgress?: (pct: number) => void
): Promise<UploadedFileResult> {
  return new Promise<UploadedFileResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload', true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.max(0, Math.round((ev.loaded / ev.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      const ct = xhr.getResponseHeader('content-type') || '';
      if (xhr.status >= 200 && xhr.status < 300) {
        if (isMissingBackendResponse(xhr.status, xhr.responseText || '', ct)) {
          cachedUploadBackendAvailable = false;
          reject(new MissingUploadBackendError());
          return;
        }
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          onProgress?.(100);
          resolve(parsed as UploadedFileResult);
        } catch {
          reject(new ApiError('รูปแบบข้อมูลตอบกลับจากเซิร์ฟเวอร์ไม่ถูกต้อง', xhr.status));
        }
      } else if (isMissingBackendResponse(xhr.status, xhr.responseText || '', ct)) {
        cachedUploadBackendAvailable = false;
        reject(new MissingUploadBackendError());
      } else {
        const msg = parseServerUploadError(
          xhr.status,
          xhr.responseText || '',
          `อัปโหลดไม่สำเร็จ (${xhr.status})`
        );
        reject(new ApiError(msg, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('เกิดข้อผิดพลาดในการเชื่อมต่อระหว่างอัปโหลดไฟล์', 0));
    };

    const fd = new FormData();
    fd.append('file', file);
    xhr.send(fd);
  });
}

async function uploadAdminFileSingleXhr(
  file: File,
  initialToken: string,
  onProgress?: (pct: number) => void
): Promise<UploadedFileResult> {
  let token = initialToken;
  let refreshedOn401 = false;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await sendSingleFileXhrOnce(file, token, onProgress);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      if (status === 401 && !refreshedOn401) {
        refreshedOn401 = true;
        token = await getValidAdminToken(true);
        continue;
      }
      if (isRetryableUploadStatus(status) && attempt < 1) {
        await delayMs(500);
        continue;
      }
      throw err;
    }
  }
  throw new ApiError('อัปโหลดไม่สำเร็จ กรุณาลองใหม่อีกครั้ง', 0);
}

export async function uploadAdminFile(file: File): Promise<UploadedFileResult> {
  return uploadAdminFileWithProgress(file);
}

async function uploadViaCloudWithFriendlyError(
  file: File,
  isPublicUpload: boolean,
  onProgress?: (pct: number) => void
): Promise<UploadedFileResult> {
  try {
    return await uploadFileToFirestoreCloud(file, { isPublicUpload, onProgress });
  } catch (err) {
    throw new ApiError(extractErrorMessage(err, 'อัปโหลดไฟล์ขึ้นระบบคลาวด์ไม่สำเร็จ กรุณาลองใหม่'), 400);
  }
}

export async function uploadAdminFileWithProgress(
  rawFile: File,
  onProgress?: (pct: number) => void
): Promise<UploadedFileResult> {
  if (!rawFile || rawFile.size <= 0) {
    throw new ApiError('ไฟล์ที่เลือกว่างเปล่าหรือไม่สามารถอ่านข้อมูลไฟล์ได้', 400);
  }
  if (rawFile.size > MAX_ADMIN_UPLOAD_BYTES) {
    throw new ApiError('ไฟล์มีขนาดใหญ่เกิน 250MB กรุณาย่อขนาดไฟล์ก่อนอัปโหลด', 413);
  }

  const file = normalizeUploadFile(rawFile);
  const token = await getValidAdminToken(false);

  const backendReady = await hasExpressUploadBackend();
  if (!backendReady) {
    return uploadViaCloudWithFriendlyError(file, false, onProgress);
  }

  try {
    if (file.size > CHUNK_UPLOAD_THRESHOLD_BYTES) {
      return await uploadAdminFileChunked(file, token, onProgress);
    }

    try {
      return await uploadAdminFileSingleXhr(file, token, onProgress);
    } catch (err) {
      if (err instanceof MissingUploadBackendError) {
        throw err;
      }
      if (err instanceof ApiError && err.status === 413) {
        const freshToken = await getValidAdminToken(false);
        return await uploadAdminFileChunked(file, freshToken, onProgress);
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof MissingUploadBackendError) {
      return uploadViaCloudWithFriendlyError(file, false, onProgress);
    }
    throw err;
  }
}

export async function uploadAdminMultipleFiles(
  files: File[],
  onProgress?: (pct: number) => void,
  onFileUploaded?: (file: UploadedFileResult, index: number, total: number) => void
): Promise<{ files: UploadedFileResult[] }> {
  if (!files.length) return { files: [] };

  const totalBytes = files.reduce((sum, f) => sum + Math.max(1, f.size), 0);
  let completedBytes = 0;
  const uploaded: UploadedFileResult[] = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const size = Math.max(1, f.size);
    const res = await uploadAdminFileWithProgress(f, (filePct) => {
      if (onProgress) {
        const overall = Math.min(
          99,
          Math.round(((completedBytes + (filePct / 100) * size) / totalBytes) * 100)
        );
        onProgress(overall);
      }
    });
    completedBytes += size;
    uploaded.push(res);
    onFileUploaded?.(res, i, files.length);
  }

  onProgress?.(100);
  return { files: uploaded };
}

export async function uploadPublicFile(
  endpoint: '/api/public/upload-slip' | '/api/public/upload-doc',
  rawFile: File
): Promise<UploadedFileResult> {
  if (!rawFile || rawFile.size <= 0) {
    throw new ApiError('ไฟล์ที่เลือกว่างเปล่าหรือไม่สามารถอ่านข้อมูลไฟล์ได้', 400);
  }
  if (rawFile.size > MAX_PUBLIC_UPLOAD_BYTES) {
    throw new ApiError('ไฟล์มีขนาดใหญ่เกิน 15MB กรุณาย่อขนาดไฟล์ก่อนอัปโหลด', 413);
  }
  const file = normalizeUploadFile(rawFile);

  const backendReady = await hasExpressUploadBackend();
  if (!backendReady) {
    return uploadViaCloudWithFriendlyError(file, true);
  }

  const fd = new FormData();
  fd.append('file', file);
  try {
    return await uploadFormData<UploadedFileResult>(endpoint, fd, false);
  } catch (err) {
    if (err instanceof MissingUploadBackendError) {
      return uploadViaCloudWithFriendlyError(file, true);
    }
    throw err;
  }
}

export async function deleteServerMediaFile(url: string): Promise<void> {
  if (!url) return;
  if (isCloudMediaUrl(url)) {
    await deleteCloudMediaBlob(url);
    return;
  }
  if (!url.startsWith('/uploads/')) return;
  if (cachedUploadBackendAvailable === false) return;
  const user = auth.currentUser;
  if (!user) return;
  try {
    const token = await user.getIdToken();
    await fetch('/api/media/file', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ url }),
      cache: 'no-store',
    });
  } catch {
    // Non-blocking physical file cleanup
  }
}

export async function generateImageThumbnailFile(
  file: File,
  maxDim = 480
): Promise<{ thumbFile: File; resolution: string } | null> {
  if (!file.type.startsWith('image/') && !/\.(jpg|jpeg|jfif|png|webp)$/i.test(file.name)) {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = setTimeout(() => reject(new Error('image decode timeout')), 10000);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('load failed'));
      };
      el.src = objectUrl;
    });

    const w = img.naturalWidth || 0;
    const h = img.naturalHeight || 0;
    const resolution = w && h ? `${w}x${h}` : '';
    const scale = Math.min(1, maxDim / Math.max(w || 1, h || 1));
    const tw = Math.max(1, Math.round((w || maxDim) * scale));
    const th = Math.max(1, Math.round((h || maxDim) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, tw, th);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82)
    );
    if (!blob || blob.size <= 0) return null;

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'thumb';
    const thumbFile = new File([blob], `thumb-${baseName}.jpg`, { type: 'image/jpeg' });
    return { thumbFile, resolution };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatResolutionLabel(width: number, height: number): string {
  if (!width || !height) return '';
  if (width >= 3840 || height >= 2160) return `${width}x${height} (4K UHD)`;
  if (width >= 1920 || height >= 1080) return `${width}x${height} (Full HD)`;
  if (width >= 1280 || height >= 720) return `${width}x${height} (HD)`;
  return `${width}x${height}`;
}

export async function generateVideoThumbnailAndMeta(file: File): Promise<{
  thumbFile: File | null;
  resolution: string;
  durationSec: number;
}> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 10000);
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error('video decode unsupported'));
      };
      video.src = objectUrl;
    });

    const durationSec = Number.isFinite(video.duration) ? Math.round(video.duration) : 0;
    const resolution = formatResolutionLabel(video.videoWidth, video.videoHeight);

    const seekTarget = durationSec > 2 ? 1.2 : Math.max(0.1, (video.duration || 0) * 0.25);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), 2500);
      const finishSeek = () => {
        if (video.readyState >= 2) {
          clearTimeout(timer);
          resolve();
        }
      };
      video.onseeked = () => {
        if (video.readyState >= 2) {
          clearTimeout(timer);
          resolve();
        } else {
          video.addEventListener('loadeddata', finishSeek, { once: true });
          video.addEventListener('canplay', finishSeek, { once: true });
        }
      };
      try {
        video.currentTime = seekTarget;
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });

    let thumbFile: File | null = null;
    if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84)
        );
        if (blob && blob.size > 0) {
          const baseName = file.name.replace(/\.[^.]+$/, '') || 'video-poster';
          thumbFile = new File([blob], `poster-${baseName}.jpg`, { type: 'image/jpeg' });
        }
      }
    }

    return { thumbFile, resolution, durationSec };
  } catch {
    return { thumbFile: null, resolution: '', durationSec: 0 };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export function parseVideoEmbed(rawUrl: string): {
  kind: 'upload' | 'youtube' | 'facebook' | 'external';
  embedUrl: string;
} {
  const url = (rawUrl || '').trim();
  if (!url) return { kind: 'upload', embedUrl: '' };
  if (url.startsWith('/uploads/') || url.startsWith(CLOUD_MEDIA_URL_PREFIX) || url.startsWith('/assets/')) {
    return { kind: 'upload', embedUrl: url };
  }

  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();

    // YouTube variants
    if (host.includes('youtube.com') || host === 'youtu.be') {
      let videoId = '';
      if (host === 'youtu.be') {
        videoId = u.pathname.replace(/^\//, '').split('/')[0] || '';
      } else if (u.pathname.startsWith('/embed/')) {
        videoId = u.pathname.split('/')[2] || '';
      } else if (u.pathname.startsWith('/shorts/')) {
        videoId = u.pathname.split('/')[2] || '';
      } else {
        videoId = u.searchParams.get('v') || '';
      }
      if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
        return {
          kind: 'youtube',
          embedUrl: `https://www.youtube.com/embed/${videoId}?rel=0`,
        };
      }
    }

    // Facebook Video / Reel / Plugins
    if (host.includes('facebook.com') || host === 'fb.watch') {
      if (u.pathname.includes('/plugins/video.php')) {
        return { kind: 'facebook', embedUrl: url };
      }
      return {
        kind: 'facebook',
        embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(
          url
        )}&show_text=false&width=800`,
      };
    }

    if (/\.(mp4|m4v|mov|avi|webm)(\?.*)?$/i.test(u.pathname)) {
      return { kind: 'upload', embedUrl: url };
    }
    return { kind: 'external', embedUrl: url };
  } catch {
    return { kind: 'upload', embedUrl: '' };
  }
}

export function buildDownloadUrl(url: string, filename?: string): string {
  if (!isSafeUrl(url)) return '#';
  if (url.startsWith('/uploads/') || url.startsWith(CLOUD_MEDIA_URL_PREFIX)) {
    const cleanName = filename ? `&name=${encodeURIComponent(filename)}` : '';
    return `${url}?download=1${cleanName}`;
  }
  return url;
}

export function handleSmartMediaDownload(
  e: { preventDefault: () => void },
  url: string,
  filename?: string
): void {
  if (!isCloudMediaUrl(url)) return;
  e.preventDefault();
  void downloadCloudMediaFile(url, filename);
}

export function formatFileSize(bytes?: number): string {
  const n = Number(bytes) || 0;
  if (n <= 0) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(sec?: number): string {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  if (total === 0) return '';
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('th-TH').format(amount);
}

const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

export function formatThaiDate(dateStr?: string): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  const day = d.getDate();
  const month = THAI_MONTHS[d.getMonth()];
  const yearBe = d.getFullYear() + 543;
  return `${day} ${month} ${yearBe}`;
}

export function isSafeUrl(url?: string): boolean {
  if (!url) return false;
  if (
    url.startsWith('/assets/') ||
    url.startsWith('/uploads/') ||
    url.startsWith(CLOUD_MEDIA_URL_PREFIX)
  ) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function exportStaffToExcelCsv(staff: StaffMember[]): void {
  const headers = ['รหัสพนักงาน', 'ชื่อ-สกุล', 'ตำแหน่ง', 'แผนก', 'เบอร์โทรศัพท์', 'อีเมล', 'สิทธิ์ในระบบ'];
  const rows = staff.map((s) => [
    s.employeeCode,
    s.name,
    s.position,
    s.department,
    s.phone,
    s.email,
    s.systemRole,
  ]);

  const escapeCell = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
  const csvContent =
    '\uFEFF' + [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `รายชื่อพนักงาน-มูลนิธิร่วมกุศลสมุทรปราการ-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const POSITION_PRESETS = [
  'ผู้จัดการมูลนิธิร่วมกุศลสมุทรปราการ',
  'ผู้ช่วยผู้จัดการ',
  'ผู้จัดการ-การเงิน/เลขานุการ',
  'ผู้ช่วยจัดการ-ฝ่ายกู้ชีพ กู้ภัย',
  'เจ้าหน้าที่บัญชี/ธุรการ',
  'เจ้าหน้าที่สังคมสงเคราะห์/ธุรการ',
  'เจ้าหน้าที่ฝ่ายสโตร์/ธุรการ',
  'เจ้าหน้าที่ฝ่ายรับบริจาค',
  'เจ้าหน้าที่ประชาสัมพันธ์ / สื่อสารองค์กร',
  'หัวหน้าชุดปฏิบัติการ งานกู้ชีพ-กู้ภัย',
  'ผู้ช่วยหัวหน้าชุดปฏิบัติการ งานกู้ชีพ-กู้ภัย',
  'เจ้าหน้าที่กู้ชีพ / EMT',
  'เจ้าหน้าที่กู้ภัย',
  'เจ้าหน้าที่ห้องวิทยุ',
  'เจ้าหน้าที่ขับรถบริการ',
  'แม่บ้าน',
];
