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
    res.status(401).json({ error: 'กรุณาเข้าสู่ระบบผู้ดูแลระบบด้วย Google Account' });
    return;
  }
  try {
    const decoded = await getAuth().verifyIdToken(token);
    if (!decoded.email || decoded.email_verified !== true) {
      res.status(403).json({ error: 'อีเมลยังไม่ได้รับการยืนยัน' });
      return;
    }
    req.firebaseUser = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'เซสชันการยืนยันตัวตนหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่' });
  }
}

const PUBLIC_IMAGE_PDF_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
const PUBLIC_IMAGE_PDF_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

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
const ADMIN_MEDIA_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'video/mp4',
  'video/quicktime',
  'video/x-msvideo',
  'video/avi',
  'video/msvideo',
  'video/webm',
  'application/octet-stream', // Verified strictly by magic bytes after write
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, PERSISTENT_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ADMIN_MEDIA_EXT.has(ext) ? ext : '.bin';
    const name = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${safeExt}`;
    cb(null, name);
  },
});

const publicUpload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (PUBLIC_IMAGE_PDF_MIME.has(file.mimetype) && PUBLIC_IMAGE_PDF_EXT.has(ext)) {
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
    const ext = path.extname(file.originalname).toLowerCase();
    if (ADMIN_MEDIA_MIME.has(file.mimetype) && ADMIN_MEDIA_EXT.has(ext)) {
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

function verifyMagicBytes(buf: Buffer, ext: string): boolean {
  if (buf.length < 8) return false;
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case '.png':
      return (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    case '.webp':
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case '.pdf':
      return buf.subarray(0, 1024).toString('latin1').includes('%PDF-');
    case '.mp4':
    case '.mov': {
      const box = buf.subarray(4, 12).toString('ascii');
      return (
        box.includes('ftyp') ||
        box.includes('moov') ||
        box.includes('wide') ||
        box.includes('mdat') ||
        box.includes('free')
      );
    }
    case '.avi':
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'AVI '
      );
    case '.webm':
      return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    default:
      return false;
  }
}

function scanAndVerifyUploadedFile(filePath: string, originalName: string): { ok: boolean; reason?: string } {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size <= 0) {
      return { ok: false, reason: 'ไฟล์ว่างเปล่าหรือไม่สมบูรณ์' };
    }

    const fd = fs.openSync(filePath, 'r');
    const headLen = Math.min(65536, stat.size);
    const buf = Buffer.alloc(headLen);
    fs.readSync(fd, buf, 0, headLen, 0);
    fs.closeSync(fd);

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
    const ext = path.extname(originalName).toLowerCase();
    if (PUBLIC_IMAGE_PDF_EXT.has(ext)) {
      const lower = ascii.toLowerCase();
      if (lower.includes('<script') || lower.includes('<?php') || (ext !== '.pdf' && lower.includes('<svg'))) {
        return { ok: false, reason: 'ตรวจพบโค้ดสคริปต์แฝงในไฟล์สื่อ ระบบไม่อนุญาตให้อัปโหลด' };
      }
    }

    // 4. Magic-byte format verification matching file extension
    if (!verifyMagicBytes(buf, ext)) {
      return { ok: false, reason: `รูปแบบเนื้อหาไฟล์ไม่ตรงกับนามสกุล ${ext}` };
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
    const scan = scanAndVerifyUploadedFile(req.file.path, req.file.originalname);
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
    const scan = scanAndVerifyUploadedFile(req.file.path, req.file.originalname);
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
    const scan = scanAndVerifyUploadedFile(req.file.path, req.file.originalname);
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
      const scan = scanAndVerifyUploadedFile(f.path, f.originalname);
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
  app.use((err: Error, _req: Request, res: Response, next: NextFunction) => {
    if (err) {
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
