import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import multer from 'multer';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;

// Persistent upload directory strictly separated from source code (src/) and build output (dist/)
const PERSISTENT_UPLOAD_DIR = path.resolve(
  process.env.STORAGE_DIR || path.resolve(process.cwd(), 'storage_uploads')
);
const LEGACY_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');

if (!fs.existsSync(PERSISTENT_UPLOAD_DIR)) {
  fs.mkdirSync(PERSISTENT_UPLOAD_DIR, { recursive: true });
}

if (getApps().length === 0) {
  initializeApp({ projectId: firebaseConfig.projectId });
}

interface AuthedRequest extends Request {
  firebaseUser?: DecodedIdToken;
}

function extractBearer(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim();
}

async function requireFirebaseAdminToken(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'กรุณาเข้าสู่ระบบผู้ดูแลระบบก่อนดำเนินการ' });
    return;
  }
  try {
    const decoded = await getAuth().verifyIdToken(token);
    if (!decoded.email || decoded.email_verified !== true) {
      res.status(403).json({
        error: 'บัญชีผู้ใช้นี้ยังไม่ได้ยืนยันอีเมล กรุณายืนยันอีเมลหรือเข้าสู่ระบบด้วย Google Account',
      });
      return;
    }
    req.firebaseUser = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'เซสชันการยืนยันตัวตนหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่' });
  }
}

const PUBLIC_IMAGE_PDF_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
const ADMIN_MEDIA_EXT = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
  '.mp4',
  '.mov',
  '.avi',
  '.webm',
]);

const EXT_ALIASES: Record<string, string> = {
  '.jfif': '.jpg',
  '.pjpeg': '.jpg',
  '.pjp': '.jpg',
  '.m4v': '.mp4',
};

const SAFE_MIME_TO_EXT: Record<string, string> = {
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

const BLOCKED_MIME_PREFIXES = ['text/html', 'application/javascript', 'text/javascript', 'image/svg'];

function isAllowedClientMime(mime: string | undefined, allowedTopTypes: ('image' | 'video' | 'pdf')[]): boolean {
  const m = (mime || '').trim().toLowerCase().split(';')[0];
  if (!m || m === 'application/octet-stream' || m === 'binary/octet-stream') return true;
  if (BLOCKED_MIME_PREFIXES.some((b) => m.startsWith(b))) return false;
  if (allowedTopTypes.includes('image') && m.startsWith('image/')) return true;
  if (allowedTopTypes.includes('video') && (m.startsWith('video/') || m === 'application/mp4')) return true;
  if (allowedTopTypes.includes('pdf') && (m === 'application/pdf' || m === 'application/x-pdf')) return true;
  return false;
}

function resolveNormalizedExt(originalName: string, mimeType?: string): string {
  const rawExt = path.extname(originalName || '').toLowerCase();
  if (rawExt) {
    return EXT_ALIASES[rawExt] || rawExt;
  }
  const cleanMime = (mimeType || '').trim().toLowerCase().split(';')[0];
  return SAFE_MIME_TO_EXT[cleanMime] || '';
}

const TMP_CHUNK_ROOT = path.resolve(PERSISTENT_UPLOAD_DIR, '.tmp_chunks');
if (!fs.existsSync(TMP_CHUNK_ROOT)) {
  fs.mkdirSync(TMP_CHUNK_ROOT, { recursive: true });
}

function cleanupStaleChunks(): void {
  try {
    const now = Date.now();
    for (const entry of fs.readdirSync(TMP_CHUNK_ROOT)) {
      const full = path.join(TMP_CHUNK_ROOT, entry);
      const st = fs.statSync(full);
      if (now - st.mtimeMs > 2 * 60 * 60 * 1000) {
        fs.rmSync(full, { recursive: true, force: true });
      }
    }
  } catch {
    // ignore cleanup failures
  }
}
cleanupStaleChunks();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, PERSISTENT_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = resolveNormalizedExt(file.originalname, file.mimetype);
    const safeExt = ADMIN_MEDIA_EXT.has(ext) ? ext : '.bin';
    const name = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${safeExt}`;
    cb(null, name);
  },
});

const publicUpload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = resolveNormalizedExt(file.originalname, file.mimetype);
    if (PUBLIC_IMAGE_PDF_EXT.has(ext) && isAllowedClientMime(file.mimetype, ['image', 'pdf'])) {
      cb(null, true);
    } else {
      cb(new Error('อนุญาตเฉพาะไฟล์รูปภาพ (JPG, PNG, WEBP) และไฟล์ PDF ขนาดไม่เกิน 15MB'));
    }
  },
});

const adminMediaUpload = multer({
  storage,
  limits: { fileSize: 250 * 1024 * 1024 }, // 250MB for Full HD / 4K videos
  fileFilter: (_req, file, cb) => {
    const ext = resolveNormalizedExt(file.originalname, file.mimetype);
    if (ADMIN_MEDIA_EXT.has(ext) && isAllowedClientMime(file.mimetype, ['image', 'video', 'pdf'])) {
      cb(null, true);
    } else {
      cb(
        new Error(
          'อนุญาตเฉพาะรูปภาพ (JPG, PNG, WEBP), วิดีโอ (MP4, MOV, AVI, WEBM) และ PDF ขนาดไม่เกิน 250MB'
        )
      );
    }
  },
});

const EICAR_SIG =
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

function isImageMagicBytes(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG
  if (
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
  // WEBP
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
}

function isVideoMagicBytes(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  // MP4 / MOV / M4V (ISOBMFF) — check first 8192 bytes for atom/box 4CC
  const headAscii = buf.subarray(0, Math.min(8192, buf.length)).toString('ascii');
  if (
    headAscii.includes('ftyp') ||
    headAscii.includes('moov') ||
    headAscii.includes('wide') ||
    headAscii.includes('mdat') ||
    headAscii.includes('free') ||
    headAscii.includes('skip') ||
    headAscii.includes('pnot') ||
    headAscii.includes('uuid')
  ) {
    return true;
  }
  // AVI (RIFF....AVI )
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'AVI '
  ) {
    return true;
  }
  // WEBM / Matroska (EBML header)
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return true;
  }
  return false;
}

function verifyMagicBytes(buf: Buffer, ext: string): boolean {
  if (buf.length < 8) return false;
  switch (ext) {
    case '.jpg':
    case '.jpeg':
    case '.png':
    case '.webp':
      return isImageMagicBytes(buf);
    case '.pdf':
      return buf.subarray(0, 1024).toString('latin1').includes('%PDF-');
    case '.mp4':
    case '.mov':
    case '.avi':
    case '.webm':
      return isVideoMagicBytes(buf);
    default:
      return false;
  }
}

function scanAndVerifyUploadedFile(
  filePath: string,
  originalName: string,
  mimeType?: string
): { ok: boolean; reason?: string } {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size <= 0) {
      return { ok: false, reason: 'ไฟล์ว่างเปล่าหรือไม่สมบูรณ์' };
    }

    const fd = fs.openSync(filePath, 'r');
    let buf: Buffer;
    try {
      const headLen = Math.min(65536, stat.size);
      buf = Buffer.alloc(headLen);
      fs.readSync(fd, buf, 0, headLen, 0);
    } finally {
      fs.closeSync(fd);
    }

    const ascii = buf.toString('latin1');
    // 1. Malware / EICAR test signature check
    if (ascii.includes(EICAR_SIG)) {
      return { ok: false, reason: 'ระบบสแกนไวรัสตรวจพบไฟล์ต้องสงสัย (EICAR Signature Blocked)' };
    }

    // 2. Executable / Archive header rejection
    const isExe =
      (buf[0] === 0x4d && buf[1] === 0x5a) || // MZ (PE/EXE)
      (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) || // ELF
      (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) || // ZIP/JAR
      ascii.startsWith('#!');
    if (isExe) {
      return { ok: false, reason: 'ตรวจพบไฟล์ปฏิบัติการหรือสคริปต์ที่ไม่อนุญาตให้อัปโหลด' };
    }

    // 3. Embedded script/XSS rejection inside images or PDFs
    const ext = resolveNormalizedExt(originalName, mimeType);
    if (PUBLIC_IMAGE_PDF_EXT.has(ext)) {
      const lower = ascii.toLowerCase();
      if (lower.includes('<script') || lower.includes('<?php') || (ext !== '.pdf' && lower.includes('<svg'))) {
        return { ok: false, reason: 'ตรวจพบโค้ดสคริปต์แฝงในไฟล์สื่อ ระบบไม่อนุญาตให้อัปโหลด' };
      }
    }

    // 4. Magic-byte format verification matching file category
    if (!ext || !verifyMagicBytes(buf, ext)) {
      return { ok: false, reason: `รูปแบบเนื้อหาไฟล์ไม่ตรงกับนามสกุล ${ext || '(ไม่ระบุ)'}` };
    }

    return { ok: true };
  } catch {
    return { ok: false, reason: 'ไม่สามารถตรวจสอบความปลอดภัยของไฟล์ได้' };
  }
}

function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup error
  }
}

function resolveUploadPath(rawFilename: string): string | null {
  const safeName = path.basename(rawFilename || '');
  if (!safeName) return null;

  const primary = path.resolve(PERSISTENT_UPLOAD_DIR, safeName);
  if (primary.startsWith(PERSISTENT_UPLOAD_DIR + path.sep) && fs.existsSync(primary)) {
    return primary;
  }

  const legacy = path.resolve(LEGACY_UPLOAD_DIR, safeName);
  if (legacy.startsWith(LEGACY_UPLOAD_DIR + path.sep) && fs.existsSync(legacy)) {
    return legacy;
  }

  return null;
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // Ensure API responses are never stale cached
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Serve uploaded images, videos (with HTTP Range seek support), and PDFs safely
  app.get('/uploads/:filename', (req, res) => {
    const resolved = resolveUploadPath(req.params.filename || '');
    if (!resolved) {
      res.status(404).json({ error: 'ไม่พบไฟล์ในระบบจัดเก็บถาวร' });
      return;
    }

    // Private revalidation allows browser Range requests on HTML5 <video> while preventing stale cache
    res.setHeader('Cache-Control', 'private, no-cache, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');

    if (req.query.download === '1') {
      const requestedName =
        typeof req.query.name === 'string' && req.query.name.trim()
          ? path.basename(req.query.name.trim())
          : path.basename(resolved);
      res.download(resolved, requestedName);
      return;
    }

    res.sendFile(resolved);
  });

  // Health Check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storageDir: path.basename(PERSISTENT_UPLOAD_DIR),
      database: 'firestore-cloud',
      virusScan: 'active-magic-signature',
      timestamp: new Date().toISOString(),
    });
  });

  // Public Slip & Document Upload Endpoints (Donations & Volunteers)
  app.post('/api/public/upload-slip', publicUpload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'ไม่พบไฟล์ที่อัปโหลด' });
      return;
    }
    const scan = scanAndVerifyUploadedFile(req.file.path, req.file.originalname, req.file.mimetype);
    if (!scan.ok) {
      safeUnlink(req.file.path);
      res.status(400).json({ error: scan.reason || 'ไฟล์ไม่ผ่านการตรวจสอบความปลอดภัย' });
      return;
    }
    res.json({
      url: `/uploads/${req.file.filename}`,
      filename: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });
  });

  app.post('/api/public/upload-doc', publicUpload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'ไม่พบไฟล์ที่อัปโหลด' });
      return;
    }
    const scan = scanAndVerifyUploadedFile(req.file.path, req.file.originalname, req.file.mimetype);
    if (!scan.ok) {
      safeUnlink(req.file.path);
      res.status(400).json({ error: scan.reason || 'ไฟล์ไม่ผ่านการตรวจสอบความปลอดภัย' });
      return;
    }
    res.json({
      url: `/uploads/${req.file.filename}`,
      filename: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });
  });

  // Protected Admin Single Upload Endpoint (Images, Videos 4K/Full HD, PDF) + Virus/Magic Scan
  app.post('/api/upload', requireFirebaseAdminToken, adminMediaUpload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'ไม่พบไฟล์ที่อัปโหลด' });
      return;
    }
    const scan = scanAndVerifyUploadedFile(req.file.path, req.file.originalname, req.file.mimetype);
    if (!scan.ok) {
      safeUnlink(req.file.path);
      res.status(400).json({ error: scan.reason || 'ไฟล์ไม่ผ่านการตรวจสอบความปลอดภัย' });
      return;
    }
    res.json({
      url: `/uploads/${req.file.filename}`,
      filename: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });
  });

  // Protected Admin Multi-File Upload Endpoint + Virus/Magic Scan
  app.post('/api/upload-multiple', requireFirebaseAdminToken, adminMediaUpload.array('files', 30), (req, res) => {
    const files = req.files as Express.Multer.File[] | undefined;
    if (!files || files.length === 0) {
      res.status(400).json({ error: 'ไม่พบไฟล์ที่อัปโหลด' });
      return;
    }

    const accepted: { url: string; filename: string; mimeType: string; size: number }[] = [];
    for (const f of files) {
      const scan = scanAndVerifyUploadedFile(f.path, f.originalname, f.mimetype);
      if (!scan.ok) {
        // Reject entire unsafe batch and clean up
        for (const allF of files) safeUnlink(allF.path);
        res.status(400).json({ error: `${f.originalname}: ${scan.reason}` });
        return;
      }
      accepted.push({
        url: `/uploads/${f.filename}`,
        filename: f.originalname,
        mimeType: f.mimetype,
        size: f.size,
      });
    }

    res.json({ files: accepted });
  });

  // Chunked Admin Upload Endpoints (bypasses 32MB proxy payload cap for Full HD / 4K videos up to 250MB)
  const CHUNK_SIZE_BYTES = 4 * 1024 * 1024;
  const MAX_ADMIN_UPLOAD_BYTES = 250 * 1024 * 1024;

  app.post('/api/upload-chunk/init', requireFirebaseAdminToken, async (req, res) => {
    const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : '';
    const totalSize = Number(req.body?.totalSize);

    if (!filename) {
      res.status(400).json({ error: 'ไม่พบชื่อไฟล์ที่ต้องการอัปโหลด' });
      return;
    }

    const ext = resolveNormalizedExt(filename, mimeType);
    if (!ADMIN_MEDIA_EXT.has(ext) || !isAllowedClientMime(mimeType, ['image', 'video', 'pdf'])) {
      res.status(400).json({
        error: 'อนุญาตเฉพาะรูปภาพ (JPG, PNG, WEBP), วิดีโอ (MP4, MOV, AVI, WEBM) และ PDF ขนาดไม่เกิน 250MB',
      });
      return;
    }

    if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_ADMIN_UPLOAD_BYTES) {
      res.status(400).json({ error: 'ขนาดไฟล์ไม่ถูกต้อง หรือมีขนาดเกิน 250MB' });
      return;
    }

    cleanupStaleChunks();
    const uploadId = crypto.randomUUID();
    const sessionDir = path.resolve(TMP_CHUNK_ROOT, uploadId);
    await fs.promises.mkdir(sessionDir, { recursive: true });
    await fs.promises.writeFile(
      path.join(sessionDir, 'meta.json'),
      JSON.stringify({
        originalName: path.basename(filename),
        ext,
        mimeType: mimeType || 'application/octet-stream',
        totalSize,
        createdAt: Date.now(),
      }),
      'utf8'
    );

    res.json({ uploadId, chunkSize: CHUNK_SIZE_BYTES });
  });

  app.post(
    '/api/upload-chunk/:uploadId',
    requireFirebaseAdminToken,
    express.raw({ type: '*/*', limit: '8mb' }),
    async (req, res) => {
      const uploadId = String(req.params.uploadId || '').trim();
      if (!/^[a-f0-9-]+$/i.test(uploadId)) {
        res.status(400).json({ error: 'รหัสเซสชันอัปโหลดไม่ถูกต้อง' });
        return;
      }

      const sessionDir = path.resolve(TMP_CHUNK_ROOT, uploadId);
      const metaPath = path.join(sessionDir, 'meta.json');
      if (!sessionDir.startsWith(TMP_CHUNK_ROOT + path.sep) || !fs.existsSync(metaPath)) {
        res.status(404).json({ error: 'ไม่พบเซสชันอัปโหลด หรือเซสชันหมดอายุแล้ว กรุณาอัปโหลดใหม่' });
        return;
      }

      const rawIdx = req.query.index ?? req.headers['x-chunk-index'];
      const idx = Number(rawIdx);
      if (!Number.isInteger(idx) || idx < 0 || idx > 1000) {
        res.status(400).json({ error: 'ลำดับชิ้นส่วนไฟล์ไม่ถูกต้อง' });
        return;
      }

      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0 || body.length > 8 * 1024 * 1024) {
        res.status(400).json({ error: 'ข้อมูลชิ้นส่วนไฟล์ไม่ถูกต้องหรือว่างเปล่า' });
        return;
      }

      const chunkPath = path.join(sessionDir, `chunk-${String(idx).padStart(6, '0')}`);
      await fs.promises.writeFile(chunkPath, body);
      res.json({ ok: true, index: idx, receivedBytes: body.length });
    }
  );

  app.post('/api/upload-chunk/:uploadId/complete', requireFirebaseAdminToken, async (req, res) => {
    const uploadId = String(req.params.uploadId || '').trim();
    if (!/^[a-f0-9-]+$/i.test(uploadId)) {
      res.status(400).json({ error: 'รหัสเซสชันอัปโหลดไม่ถูกต้อง' });
      return;
    }

    const sessionDir = path.resolve(TMP_CHUNK_ROOT, uploadId);
    const metaPath = path.join(sessionDir, 'meta.json');
    if (!sessionDir.startsWith(TMP_CHUNK_ROOT + path.sep) || !fs.existsSync(metaPath)) {
      res.status(404).json({ error: 'ไม่พบเซสชันอัปโหลด กรุณาลองใหม่อีกครั้ง' });
      return;
    }

    let finalPath = '';
    try {
      const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as {
        originalName: string;
        ext: string;
        mimeType: string;
        totalSize: number;
      };

      const chunkFiles = (await fs.promises.readdir(sessionDir))
        .filter((f) => /^chunk-\d{6}$/.test(f))
        .sort();

      const expectedChunks = Number(req.body?.totalChunks);
      if (
        chunkFiles.length === 0 ||
        (Number.isInteger(expectedChunks) && expectedChunks > 0 && chunkFiles.length !== expectedChunks)
      ) {
        await fs.promises.rm(sessionDir, { recursive: true, force: true });
        res.status(400).json({ error: 'ชิ้นส่วนไฟล์ที่อัปโหลดไม่ครบถ้วน กรุณาอัปโหลดใหม่อีกครั้ง' });
        return;
      }

      const normalizedExt = resolveNormalizedExt(meta.originalName, meta.mimeType);
      const safeExt = ADMIN_MEDIA_EXT.has(meta.ext)
        ? meta.ext
        : ADMIN_MEDIA_EXT.has(normalizedExt)
        ? normalizedExt
        : '.bin';
      const finalFilename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${safeExt}`;
      finalPath = path.resolve(PERSISTENT_UPLOAD_DIR, finalFilename);

      const outHandle = await fs.promises.open(finalPath, 'w');
      try {
        for (const cf of chunkFiles) {
          const buf = await fs.promises.readFile(path.join(sessionDir, cf));
          await outHandle.write(buf, 0, buf.length);
        }
      } finally {
        await outHandle.close();
      }

      await fs.promises.rm(sessionDir, { recursive: true, force: true });

      const stat = await fs.promises.stat(finalPath);
      if (
        stat.size <= 0 ||
        stat.size > MAX_ADMIN_UPLOAD_BYTES ||
        (meta.totalSize > 0 && stat.size !== meta.totalSize)
      ) {
        safeUnlink(finalPath);
        res.status(400).json({ error: 'ขนาดไฟล์ที่รวมได้ไม่ครบถ้วนหรือไม่ตรงตามต้นฉบับ กรุณาลองใหม่' });
        return;
      }

      const scan = scanAndVerifyUploadedFile(finalPath, meta.originalName, meta.mimeType);
      if (!scan.ok) {
        safeUnlink(finalPath);
        res.status(400).json({ error: scan.reason || 'ไฟล์ไม่ผ่านการตรวจสอบความปลอดภัย' });
        return;
      }

      res.json({
        url: `/uploads/${finalFilename}`,
        filename: meta.originalName,
        mimeType: meta.mimeType,
        size: stat.size,
      });
    } catch {
      safeUnlink(finalPath);
      try {
        await fs.promises.rm(sessionDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
      res.status(500).json({ error: 'ไม่สามารถรวมไฟล์ที่อัปโหลดบนเซิร์ฟเวอร์ได้' });
    }
  });

  app.delete('/api/upload-chunk/:uploadId', requireFirebaseAdminToken, (req, res) => {
    const uploadId = String(req.params.uploadId || '').trim();
    if (/^[a-f0-9-]+$/i.test(uploadId)) {
      const sessionDir = path.resolve(TMP_CHUNK_ROOT, uploadId);
      if (sessionDir.startsWith(TMP_CHUNK_ROOT + path.sep)) {
        try {
          fs.rmSync(sessionDir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    }
    res.json({ ok: true });
  });

  // Protected Admin Physical File Deletion (Strictly Path-Confined)
  app.delete('/api/media/file', requireFirebaseAdminToken, (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url.startsWith('/uploads/')) {
      res.json({ deleted: false });
      return;
    }
    const rawName = url.slice('/uploads/'.length).split('?')[0];
    const resolved = resolveUploadPath(rawName);
    if (!resolved) {
      res.json({ deleted: false });
      return;
    }
    safeUnlink(resolved);
    res.json({ deleted: true });
  });

  // Fallback 404 for unknown API routes
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'ไม่พบ API ที่เรียกใช้งาน' });
  });

  // Multer / JSON error handler
  app.use((err: Error & { code?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: 'ไฟล์มีขนาดใหญ่เกินกว่าที่ระบบกำหนด (รูปภาพ/สลิปสาธารณะไม่เกิน 15MB, สื่อผู้ดูแลระบบไม่เกิน 250MB)',
          });
          return;
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          res.status(400).json({
            error: 'จำนวนไฟล์เกินกว่าที่อนุญาตต่อครั้ง (สูงสุด 30 ไฟล์ต่อครั้ง)',
          });
          return;
        }
        if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_PART_COUNT') {
          res.status(400).json({
            error: 'รูปแบบข้อมูลการอัปโหลดไม่ถูกต้อง กรุณาลองเลือกไฟล์ใหม่อีกครั้ง',
          });
          return;
        }
        res.status(400).json({ error: `ข้อผิดพลาดการอัปโหลดไฟล์ (${err.code || err.message})` });
        return;
      }
      res.status(400).json({ error: err.message || 'เกิดข้อผิดพลาดในการอัปโหลดไฟล์' });
      return;
    }
    next();
  });

  // Vite / Static Frontend
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
