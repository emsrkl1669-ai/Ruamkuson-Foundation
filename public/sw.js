/* Service Worker strictly scoped to serving /fb-media/<blobId><ext> streams (including HTTP 206 byte-range seeking for video) */
const DEFAULT_PROJECT_ID = 'ruamkuson-foundation';
const DEFAULT_DATABASE_ID = 'ai-studio-samutprakanruamk-f86d77c5-2b19-45c3-9002-94d079a463e4';

const swParams = new URL(self.location.href).searchParams;
const PROJECT_ID = swParams.get('projectId') || DEFAULT_PROJECT_ID;
const DATABASE_ID = swParams.get('dbId') || DEFAULT_DATABASE_ID;

const FIRESTORE_DOC_BASE =
  'https://firestore.googleapis.com/v1/projects/' +
  encodeURIComponent(PROJECT_ID) +
  '/databases/' +
  encodeURIComponent(DATABASE_ID) +
  '/documents/media_blobs';

const headerCache = new Map();

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function parseBlobId(pathname) {
  if (!pathname.startsWith('/fb-media/')) return null;
  const tail = pathname.slice('/fb-media/'.length).split('?')[0].split('#')[0];
  const dotIdx = tail.indexOf('.');
  const blobId = (dotIdx >= 0 ? tail.slice(0, dotIdx) : tail).trim();
  return /^[a-zA-Z0-9_-]{1,128}$/.test(blobId) ? blobId : null;
}

async function fetchMediaHeader(blobId) {
  if (headerCache.has(blobId)) {
    return headerCache.get(blobId);
  }
  const res = await fetch(FIRESTORE_DOC_BASE + '/' + encodeURIComponent(blobId), {
    cache: 'no-store',
  });
  if (!res.ok) {
    return { errorStatus: res.status };
  }
  const json = await res.json();
  const f = (json && json.fields) || {};
  const header = {
    totalSize: Number(f.totalSize && f.totalSize.integerValue) || 0,
    chunkSize: Number(f.chunkSize && f.chunkSize.integerValue) || 491520,
    chunkCount: Number(f.chunkCount && f.chunkCount.integerValue) || 1,
    mimeType: (f.mimeType && f.mimeType.stringValue) || 'application/octet-stream',
    fileName: (f.fileName && f.fileName.stringValue) || blobId,
  };
  if (headerCache.size > 80) {
    const firstKey = headerCache.keys().next().value;
    if (firstKey) headerCache.delete(firstKey);
  }
  headerCache.set(blobId, header);
  return header;
}

async function fetchChunkBytes(blobId, idx) {
  const url =
    FIRESTORE_DOC_BASE +
    '/' +
    encodeURIComponent(blobId) +
    '/chunks/' +
    encodeURIComponent(String(idx));
  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) {
    throw new Error('Chunk fetch failed: ' + res.status);
  }
  const json = await res.json();
  const b64 = (json && json.fields && json.fields.data && json.fields.data.stringValue) || '';
  return base64ToUint8(b64);
}

function parseRangeHeader(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null;
  const spec = rangeHeader.slice(6).split(',')[0].trim();
  const parts = spec.split('-');
  if (parts.length !== 2) return null;

  let start;
  let end;
  if (parts[0] === '') {
    const suffixLen = Number(parts[1]);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number(parts[0]);
    end = parts[1] === '' ? totalSize - 1 : Number(parts[1]);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize) {
    return { unsatisfiable: true };
  }
  end = Math.min(totalSize - 1, end);
  if (end < start) {
    return { unsatisfiable: true };
  }
  return { start, end };
}

async function handleCloudMediaRequest(request) {
  const url = new URL(request.url);
  const blobId = parseBlobId(url.pathname);
  if (!blobId) {
    return new Response('Invalid media ID', { status: 400 });
  }

  const header = await fetchMediaHeader(blobId);
  if (!header || header.errorStatus) {
    return new Response('Media unavailable via anonymous proxy', {
      status: (header && header.errorStatus) || 404,
    });
  }

  const totalSize = header.totalSize;
  const chunkSize = header.chunkSize;
  const chunkCount = header.chunkCount;

  const baseHeaders = {
    'Content-Type': header.mimeType,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=3600',
  };

  if (url.searchParams.get('download') === '1') {
    const requestedName = url.searchParams.get('name') || header.fileName || blobId;
    baseHeaders['Content-Disposition'] =
      "attachment; filename*=UTF-8''" + encodeURIComponent(requestedName);
  }

  const rangeStr = request.headers.get('range');
  if (rangeStr && totalSize > 0) {
    const parsedRange = parseRangeHeader(rangeStr, totalSize);
    if (parsedRange && parsedRange.unsatisfiable) {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': 'bytes */' + totalSize,
        },
      });
    }
    if (parsedRange) {
      const start = parsedRange.start;
      const end = parsedRange.end;
      const firstChunk = Math.floor(start / chunkSize);
      const lastChunk = Math.min(chunkCount - 1, Math.floor(end / chunkSize));

      const fetched = await Promise.all(
        Array.from({ length: lastChunk - firstChunk + 1 }, (_, offset) =>
          fetchChunkBytes(blobId, firstChunk + offset)
        )
      );

      const sliceLen = end - start + 1;
      const body = new Uint8Array(sliceLen);
      let writeOffset = 0;

      for (let i = 0; i < fetched.length; i++) {
        const chunkIdx = firstChunk + i;
        const chunkGlobalStart = chunkIdx * chunkSize;
        const chunkBytes = fetched[i];
        const copyStartInChunk = Math.max(0, start - chunkGlobalStart);
        const copyEndInChunk = Math.min(chunkBytes.length, end - chunkGlobalStart + 1);
        if (copyEndInChunk > copyStartInChunk) {
          body.set(chunkBytes.subarray(copyStartInChunk, copyEndInChunk), writeOffset);
          writeOffset += copyEndInChunk - copyStartInChunk;
        }
      }

      return new Response(body.subarray(0, writeOffset), {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': 'bytes ' + start + '-' + end + '/' + totalSize,
          'Content-Length': String(writeOffset),
        },
      });
    }
  }

  // Full sequential stream
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for (let idx = 0; idx < chunkCount; idx++) {
          const bytes = await fetchChunkBytes(blobId, idx);
          controller.enqueue(bytes);
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  if (totalSize > 0) {
    baseHeaders['Content-Length'] = String(totalSize);
  }

  return new Response(stream, {
    status: 200,
    headers: baseHeaders,
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const reqUrl = new URL(req.url);
  if (reqUrl.origin !== self.location.origin || !reqUrl.pathname.startsWith('/fb-media/')) {
    return;
  }
  event.respondWith(handleCloudMediaRequest(req));
});
