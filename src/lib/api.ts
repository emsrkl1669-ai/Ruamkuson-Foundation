import { auth } from './firebase';
import type { StaffMember } from '../types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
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

function parseServerUploadError(status: number, rawText: string, fallback: string): string {
  if (status === 404 || status === 405) {
    return `ไม่พบเซิร์ฟเวอร์สำหรับอัปโหลดไฟล์บนโดเมนนี้ (HTTP ${status}) กรุณาใช้งานระบบหลังบ้านผ่านเซิร์ฟเวอร์หลักที่มี Node.js Backend หรือแนบลิงก์ YouTube/Facebook แทน`;
  }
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
  const headers = new Headers();
  if (requireAdminToken) {
    const user = auth.currentUser;
    if (!user) {
      throw new ApiError('กรุณาเข้าสู่ระบบผู้ดูแลระบบก่อนอัปโหลดไฟล์', 401);
    }
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: formData,
    cache: 'no-store',
  });

  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    const msg = parseServerUploadError(res.status, raw, `เกิดข้อผิดพลาดในการอัปโหลด (${res.status})`);
    throw new ApiError(msg, res.status);
  }

  return res.json() as Promise<T>;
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

async function uploadAdminFileChunked(
  file: File,
  token: string,
  onProgress?: (pct: number) => void
): Promise<UploadedFileResult> {
  const initRes = await fetch('/api/upload-chunk/init', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      filename: file.name,
      mimeType: file.type || '',
      totalSize: file.size,
    }),
    cache: 'no-store',
  });

  if (!initRes.ok) {
    const raw = await initRes.text().catch(() => '');
    throw new ApiError(
      parseServerUploadError(initRes.status, raw, `เริ่มต้นอัปโหลดไฟล์ไม่สำเร็จ (${initRes.status})`),
      initRes.status
    );
  }

  const { uploadId, chunkSize } = (await initRes.json()) as {
    uploadId: string;
    chunkSize: number;
  };
  const partSize = Math.max(1024 * 1024, Number(chunkSize) || CHUNK_UPLOAD_THRESHOLD_BYTES);
  const totalChunks = Math.max(1, Math.ceil(file.size / partSize));

  try {
    let completedBytes = 0;
    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * partSize;
      const end = Math.min(file.size, start + partSize);
      const slice = file.slice(start, end);

      let attempt = 0;
      while (true) {
        try {
          await sendSingleChunkXhr(uploadId, idx, slice, token, (loadedInChunk) => {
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
          attempt++;
          const status = err instanceof ApiError ? err.status : 0;
          const retryable = status === 0 || status === 502 || status === 503 || status === 504;
          if (!retryable || attempt >= 2) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      completedBytes = end;
    }

    onProgress?.(98);
    const completeRes = await fetch(`/api/upload-chunk/${encodeURIComponent(uploadId)}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ totalChunks }),
      cache: 'no-store',
    });

    if (!completeRes.ok) {
      const raw = await completeRes.text().catch(() => '');
      throw new ApiError(
        parseServerUploadError(completeRes.status, raw, `รวมไฟล์ไม่สำเร็จ (${completeRes.status})`),
        completeRes.status
      );
    }

    onProgress?.(100);
    return (await completeRes.json()) as UploadedFileResult;
  } catch (err) {
    // Best-effort cleanup of incomplete chunk session
    void fetch(`/api/upload-chunk/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    }).catch(() => undefined);
    throw err;
  }
}

function uploadAdminFileSingleXhr(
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
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          onProgress?.(100);
          resolve(parsed as UploadedFileResult);
        } catch {
          reject(new ApiError('รูปแบบข้อมูลตอบกลับจากเซิร์ฟเวอร์ไม่ถูกต้อง', xhr.status));
        }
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

export async function uploadAdminFile(file: File): Promise<UploadedFileResult> {
  return uploadAdminFileWithProgress(file);
}

export async function uploadAdminFileWithProgress(
  file: File,
  onProgress?: (pct: number) => void
): Promise<UploadedFileResult> {
  if (!file || file.size <= 0) {
    throw new ApiError('ไฟล์ที่เลือกว่างเปล่าหรือไม่สามารถอ่านข้อมูลไฟล์ได้', 400);
  }
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError('กรุณาเข้าสู่ระบบผู้ดูแลระบบก่อนอัปโหลดไฟล์', 401);
  }
  const token = await user.getIdToken();

  if (file.size > CHUNK_UPLOAD_THRESHOLD_BYTES) {
    return uploadAdminFileChunked(file, token, onProgress);
  }

  try {
    return await uploadAdminFileSingleXhr(file, token, onProgress);
  } catch (err) {
    if (err instanceof ApiError && err.status === 413) {
      return uploadAdminFileChunked(file, token, onProgress);
    }
    throw err;
  }
}

export async function uploadAdminMultipleFiles(
  files: File[],
  onProgress?: (pct: number) => void
): Promise<{ files: UploadedFileResult[] }> {
  if (!files.length) return { files: [] };

  const totalBytes = files.reduce((sum, f) => sum + Math.max(1, f.size), 0);
  let completedBytes = 0;
  const uploaded: UploadedFileResult[] = [];

  for (const f of files) {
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
  }

  onProgress?.(100);
  return { files: uploaded };
}

export async function uploadPublicFile(
  endpoint: '/api/public/upload-slip' | '/api/public/upload-doc',
  file: File
): Promise<UploadedFileResult> {
  const fd = new FormData();
  fd.append('file', file);
  return uploadFormData<UploadedFileResult>(endpoint, fd, false);
}

export async function deleteServerMediaFile(url: string): Promise<void> {
  if (!url || !url.startsWith('/uploads/')) return;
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
  if (!file.type.startsWith('image/') && !/\.(jpg|jpeg|png|webp)$/i.test(file.name)) {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = setTimeout(() => reject(new Error('image decode timeout')), 5000);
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
    if (!blob) return null;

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
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 4000);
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
      const timer = setTimeout(() => resolve(), 1500);
      video.onseeked = () => {
        clearTimeout(timer);
        resolve();
      };
      try {
        video.currentTime = seekTarget;
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });

    let thumbFile: File | null = null;
    if (video.videoWidth > 0 && video.videoHeight > 0) {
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
        if (blob) {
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
  if (url.startsWith('/uploads/') || url.startsWith('/assets/')) {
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

    if (/\.(mp4|mov|avi|webm)(\?.*)?$/i.test(u.pathname)) {
      return { kind: 'upload', embedUrl: url };
    }
    return { kind: 'external', embedUrl: url };
  } catch {
    return { kind: 'upload', embedUrl: '' };
  }
}

export function buildDownloadUrl(url: string, filename?: string): string {
  if (!isSafeUrl(url)) return '#';
  if (url.startsWith('/uploads/')) {
    const cleanName = filename ? `&name=${encodeURIComponent(filename)}` : '';
    return `${url}?download=1${cleanName}`;
  }
  return url;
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
  if (url.startsWith('/assets/') || url.startsWith('/uploads/')) return true;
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
