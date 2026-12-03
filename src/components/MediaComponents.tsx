import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize2,
  Minimize2,
  Download,
  Share2,
  Play,
  Pause,
  Volume2,
  VolumeX,
  RotateCw,
  Check,
  Expand,
} from 'lucide-react';
import {
  buildDownloadUrl,
  formatDuration,
  formatThaiDate,
  handleSmartMediaDownload,
  isSafeUrl,
  parseVideoEmbed,
} from '../lib/api';
import { useResolvedMediaSrc } from './SharedUI';

const CloudMediaImg: React.FC<
  React.ImgHTMLAttributes<HTMLImageElement> & { src?: string }
> = ({ src, onError, ...rest }) => {
  const { resolvedSrc, canRetryBlob, retryWithBlob } = useResolvedMediaSrc(src);
  if (!resolvedSrc) {
    return <div className={`bg-slate-800/40 animate-pulse ${rest.className || ''}`} />;
  }
  return (
    <img
      {...rest}
      src={resolvedSrc}
      onError={(e) => {
        if (canRetryBlob) {
          retryWithBlob();
        } else {
          onError?.(e);
        }
      }}
    />
  );
};

export interface LightboxItem {
  id?: string;
  title: string;
  imageUrl: string;
  thumbnailUrl?: string;
  description?: string;
  category?: string;
  eventDate?: string;
  allowDownload?: boolean;
}

/* =========================================================
 * 1. FULLSCREEN LIGHTBOX GALLERY
 * ========================================================= */
export const LightboxGallery: React.FC<{
  items: LightboxItem[];
  initialIndex: number;
  open: boolean;
  onClose: () => void;
}> = ({ items, initialIndex, open, onClose }) => {
  const [index, setIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      const clamped = Math.max(0, Math.min(items.length - 1, initialIndex));
      setIndex(clamped);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [open, initialIndex, items.length]);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const goPrev = useCallback(() => {
    if (items.length <= 1) return;
    setIndex((prev) => (prev - 1 + items.length) % items.length);
    resetView();
  }, [items.length, resetView]);

  const goNext = useCallback(() => {
    if (items.length <= 1) return;
    setIndex((prev) => (prev + 1) % items.length);
    resetView();
  }, [items.length, resetView]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))));
      else if (e.key === '-') {
        setZoom((z) => {
          const next = Math.max(1, Number((z - 0.5).toFixed(1)));
          if (next === 1) setPan({ x: 0, y: 0 });
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, goPrev, goNext]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  if (!open || items.length === 0) return null;
  const current = items[index] || items[0];
  if (!current) return null;

  const canDownload = current.allowDownload !== false && isSafeUrl(current.imageUrl);

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await containerRef.current?.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Fullscreen unavailable in restricted embedded frame
    }
  };

  const handleShare = async () => {
    const absoluteUrl = current.imageUrl.startsWith('http')
      ? current.imageUrl
      : `${window.location.origin}${current.imageUrl}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: current.title,
          text: current.description || current.title,
          url: absoluteUrl,
        });
        return;
      }
    } catch {
      // Fall back to clipboard copy
    }
    try {
      await navigator.clipboard.writeText(absoluteUrl);
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 2200);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (zoom <= 1) return;
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragging || zoom <= 1) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handlePointerUp = () => setDragging(false);

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={current.title}
      className="fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-md flex flex-col text-white select-none"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-white/10 bg-slate-950/80">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs text-slate-300 tabular-nums">
            <span className="font-semibold text-white">
              {index + 1} / {items.length}
            </span>
            {current.category && (
              <>
                <span aria-hidden="true">·</span>
                <span>{current.category}</span>
              </>
            )}
            {current.eventDate && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatThaiDate(current.eventDate)}</span>
              </>
            )}
          </div>
          <h3 className="text-sm sm:text-base font-bold text-white truncate mt-0.5">
            {current.title}
          </h3>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setZoom((z) => {
                const next = Math.max(1, Number((z - 0.5).toFixed(1)));
                if (next === 1) setPan({ x: 0, y: 0 });
                return next;
              });
            }}
            disabled={zoom <= 1}
            title="ย่อภาพ"
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono tabular-nums px-1.5 min-w-[44px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
            disabled={zoom >= 3}
            title="ขยายภาพ"
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          {zoom > 1 && (
            <button
              type="button"
              onClick={resetView}
              title="รีเซ็ตขนาดภาพ"
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isFullscreen ? 'ออกจากเต็มหน้าจอ' : 'ดูภาพเต็มหน้าจอ'}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          {canDownload && (
            <a
              href={buildDownloadUrl(current.imageUrl, `${current.title.slice(0, 50)}.jpg`)}
              download
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => handleSmartMediaDownload(e, current.imageUrl, `${current.title.slice(0, 50)}.jpg`)}
              title="ดาวน์โหลดภาพ"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">ดาวน์โหลด</span>
            </a>
          )}
          <button
            type="button"
            onClick={handleShare}
            title="แชร์ภาพ"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
          >
            {copiedMsg ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
            <span className="hidden sm:inline">{copiedMsg ? 'คัดลอกลิงก์แล้ว' : 'แชร์'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิด Lightbox"
            className="p-2 rounded-lg bg-[#C81E1E] hover:bg-[#9B1C1C] text-white cursor-pointer ml-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Stage */}
      <div
        className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden p-4 sm:p-8"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onTouchStart={(e) => {
          if (zoom === 1 && e.touches.length === 1) {
            touchStartXRef.current = e.touches[0].clientX;
          }
        }}
        onTouchEnd={(e) => {
          if (zoom === 1 && touchStartXRef.current !== null && e.changedTouches.length === 1) {
            const dx = e.changedTouches[0].clientX - touchStartXRef.current;
            if (dx > 50) goPrev();
            else if (dx < -50) goNext();
          }
          touchStartXRef.current = null;
        }}
      >
        {items.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label="ภาพก่อนหน้า"
            className="absolute left-3 sm:left-6 z-20 p-3 rounded-full bg-slate-900/80 hover:bg-[#C81E1E] text-white border border-white/15 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        <div
          className={`max-w-full max-h-full flex items-center justify-center ${
            zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transition: dragging ? 'none' : 'transform 180ms ease-out',
          }}
        >
          <CloudMediaImg
            src={current.imageUrl}
            alt={current.title}
            referrerPolicy="no-referrer"
            draggable={false}
            onDoubleClick={() => {
              if (zoom > 1) resetView();
              else setZoom(2);
            }}
            className="max-h-[68vh] sm:max-h-[72vh] max-w-full object-contain rounded-lg shadow-2xl"
          />
        </div>

        {items.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label="ภาพถัดไป"
            className="absolute right-3 sm:right-6 z-20 p-3 rounded-full bg-slate-900/80 hover:bg-[#C81E1E] text-white border border-white/15 transition-colors cursor-pointer"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>

      {/* Bottom Caption & Filmstrip */}
      <div className="border-t border-white/10 bg-slate-950/90 px-4 sm:px-6 py-3 space-y-2.5">
        {current.description && current.description !== current.title && (
          <p className="text-xs sm:text-sm text-slate-300 text-center max-w-3xl mx-auto line-clamp-2">
            {current.description}
          </p>
        )}

        {items.length > 1 && (
          <div className="flex items-center justify-center gap-2 overflow-x-auto py-1">
            {items.map((item, idx) => (
              <button
                key={`${item.imageUrl}-${idx}`}
                type="button"
                onClick={() => {
                  setIndex(idx);
                  resetView();
                }}
                className={`w-14 h-10 sm:w-16 sm:h-12 rounded-md overflow-hidden shrink-0 border-2 transition-all cursor-pointer ${
                  idx === index
                    ? 'border-[#C81E1E] opacity-100 scale-105'
                    : 'border-transparent opacity-55 hover:opacity-90'
                }`}
              >
                <CloudMediaImg
                  src={item.thumbnailUrl || item.imageUrl}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* =========================================================
 * 2. HORIZONTAL MEDIA SLIDER (NEWS & ACTIVITIES)
 * ========================================================= */
export const MediaSlider: React.FC<{
  images: string[];
  title: string;
  onOpenLightbox?: (index: number) => void;
}> = ({ images, title, onOpenLightbox }) => {
  const [activeIdx, setActiveIdx] = useState(0);
  const touchX = useRef<number | null>(null);

  const safeImages = images.filter((u) => isSafeUrl(u));
  if (safeImages.length === 0) return null;

  const currentIdx = Math.min(activeIdx, safeImages.length - 1);
  const goPrev = () => setActiveIdx((p) => (p - 1 + safeImages.length) % safeImages.length);
  const goNext = () => setActiveIdx((p) => (p + 1) % safeImages.length);

  return (
    <div className="space-y-2.5">
      <div
        className="relative aspect-[16/10] w-full bg-slate-900 rounded-xl overflow-hidden border border-slate-200 group"
        onTouchStart={(e) => {
          if (e.touches.length === 1) touchX.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          if (touchX.current !== null && e.changedTouches.length === 1 && safeImages.length > 1) {
            const dx = e.changedTouches[0].clientX - touchX.current;
            if (dx > 40) goPrev();
            else if (dx < -40) goNext();
          }
          touchX.current = null;
        }}
      >
        <CloudMediaImg
          src={safeImages[currentIdx]}
          alt={`${title} ภาพที่ ${currentIdx + 1}`}
          referrerPolicy="no-referrer"
          onClick={() => onOpenLightbox?.(currentIdx)}
          className={`w-full h-full object-cover ${onOpenLightbox ? 'cursor-zoom-in' : ''}`}
        />

        <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/75 via-black/30 to-transparent flex items-center justify-between text-white text-xs">
          <span className="tabular-nums font-medium">
            ภาพที่ {currentIdx + 1} / {safeImages.length}
          </span>
          {onOpenLightbox && (
            <button
              type="button"
              onClick={() => onOpenLightbox(currentIdx)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 backdrop-blur-sm font-medium cursor-pointer"
            >
              <Expand className="w-3.5 h-3.5" />
              <span>ขยายเต็มจอ</span>
            </button>
          )}
        </div>

        {safeImages.length > 1 && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label="รูปก่อนหน้า"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 p-2 rounded-full bg-slate-950/70 hover:bg-[#C81E1E] text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="รูปถัดไป"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 rounded-full bg-slate-950/70 hover:bg-[#C81E1E] text-white transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </div>

      {safeImages.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {safeImages.map((url, idx) => (
            <button
              key={`${url}-${idx}`}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`w-20 h-14 rounded-lg overflow-hidden shrink-0 border-2 transition-all cursor-pointer ${
                idx === currentIdx
                  ? 'border-[#C81E1E] opacity-100'
                  : 'border-slate-200 opacity-65 hover:opacity-100'
              }`}
            >
              <CloudMediaImg
                src={url}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

/* =========================================================
 * 3. UNIVERSAL VIDEO PLAYER (HTML5 + YOUTUBE + FACEBOOK)
 * ========================================================= */
export const UniversalVideoPlayer: React.FC<{
  url: string;
  posterUrl?: string;
  title?: string;
  resolution?: string;
  allowDownload?: boolean;
  onFirstPlay?: () => void;
}> = ({ url, posterUrl, title, resolution, allowDownload = false, onFirstPlay }) => {
  const parsed = parseVideoEmbed(url);
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);

  const isHtmlVideo = parsed.kind !== 'youtube' && parsed.kind !== 'facebook';
  const {
    resolvedSrc: resolvedVideoUrl,
    resolving: videoResolving,
    canRetryBlob: videoCanRetryBlob,
    retryWithBlob: videoRetryWithBlob,
  } = useResolvedMediaSrc(isHtmlVideo ? parsed.embedUrl : '');
  const { resolvedSrc: resolvedPosterUrl } = useResolvedMediaSrc(posterUrl);

  useEffect(() => {
    startedRef.current = false;
    setPlaying(false);
    setPlaybackError(false);
    setCurrentTime(0);
    setDuration(0);
  }, [url]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  if (!url || !isSafeUrl(url)) return null;

  const notifyFirstPlay = () => {
    if (!startedRef.current) {
      startedRef.current = true;
      onFirstPlay?.();
    }
  };

  const handleShare = async () => {
    const shareUrl = url.startsWith('http') ? url : `${window.location.origin}${url}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: title || 'วิดีโอมูลนิธิร่วมกุศลสมุทรปราการ', url: shareUrl });
        return;
      }
    } catch {
      // Fallback clipboard
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore
    }
  };

  if (parsed.kind === 'youtube' || parsed.kind === 'facebook') {
    return (
      <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800">
        <div
          className="aspect-video w-full bg-black"
          onClick={notifyFirstPlay}
        >
          <iframe
            src={parsed.embedUrl}
            title={title || 'Video Player'}
            className="w-full h-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>
        <div className="px-4 py-2.5 bg-slate-900 text-slate-300 flex items-center justify-between text-xs">
          <span>
            แหล่งที่มา: {parsed.kind === 'youtube' ? 'YouTube Video' : 'Facebook Video'}
          </span>
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 text-white hover:text-red-300 font-medium cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copied ? 'คัดลอกลิงก์แล้ว' : 'แชร์วิดีโอ'}</span>
          </button>
        </div>
      </div>
    );
  }

  const togglePlay = async () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      try {
        await v.play();
        notifyFirstPlay();
      } catch {
        // Ignore browser autoplay rejection
      }
    } else {
      v.pause();
    }
  };

  const seekBy = (delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta));
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await wrapperRef.current?.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  return (
    <div
      ref={wrapperRef}
      className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex flex-col"
    >
      <div className="relative aspect-video w-full bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          src={resolvedVideoUrl || undefined}
          poster={resolvedPosterUrl && isSafeUrl(posterUrl) ? resolvedPosterUrl : undefined}
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onPlay={() => {
            setPlaying(true);
            notifyFirstPlay();
          }}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            setPlaybackError(false);
            setDuration(e.currentTarget.duration || 0);
          }}
          onError={() => {
            if (videoCanRetryBlob) {
              videoRetryWithBlob();
            } else {
              setPlaying(false);
              setPlaybackError(true);
            }
          }}
          onEnded={() => setPlaying(false)}
          className="w-full h-full object-contain cursor-pointer"
        />
        {videoResolving && !resolvedVideoUrl && (
          <div className="absolute inset-0 bg-slate-950/75 text-white flex flex-col items-center justify-center p-4 text-center">
            <p className="text-xs sm:text-sm font-medium text-slate-200">กำลังโหลดวิดีโอจากระบบคลาวด์...</p>
          </div>
        )}
        {playbackError ? (
          <div className="absolute inset-0 bg-slate-950/90 text-white flex flex-col items-center justify-center p-4 text-center space-y-2.5">
            <p className="text-sm font-semibold">
              เบราว์เซอร์นี้ไม่รองรับการเล่นไฟล์วิดีโอรูปแบบนี้โดยตรง
            </p>
            <p className="text-xs text-slate-300 max-w-md">
              แนะนำให้ใช้วิดีโอรูปแบบ MP4 (H.264) หรือดาวน์โหลดไฟล์เพื่อเปิดดูบนอุปกรณ์ของคุณ
            </p>
            {isSafeUrl(url) && (
              <a
                href={buildDownloadUrl(url, `${(title || 'video').slice(0, 40)}.mp4`)}
                download
                onClick={(e) => handleSmartMediaDownload(e, url, `${(title || 'video').slice(0, 40)}.mp4`)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C81E1E] hover:bg-[#9B1C1E] text-white text-xs font-semibold"
              >
                <Download className="w-4 h-4" />
                <span>ดาวน์โหลดไฟล์วิดีโอ</span>
              </a>
            )}
          </div>
        ) : (
          !playing && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="เล่นวิดีโอ"
              className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-[#C81E1E]/90 hover:bg-[#C81E1E] text-white flex items-center justify-center shadow-xl transition-transform hover:scale-105 cursor-pointer"
            >
              <Play className="w-7 h-7 fill-white ml-0.5" />
            </button>
          )
        )}
      </div>

      {/* Custom Player Controls */}
      <div className="bg-slate-900 px-3 sm:px-4 py-2.5 text-white space-y-2 border-t border-slate-800">
        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.1}
          value={Math.min(currentTime, duration || 100)}
          onChange={(e) => {
            const val = Number(e.target.value);
            setCurrentTime(val);
            if (videoRef.current) videoRef.current.currentTime = val;
          }}
          aria-label="ตำแหน่งเวลาวิดีโอ"
          className="w-full accent-[#C81E1E] h-1.5 cursor-pointer"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'หยุดชั่วคราว' : 'เล่น'}
              className="p-1.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => seekBy(-10)}
              title="ย้อนหลัง 10 วินาที"
              className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 inline-flex items-center gap-1 cursor-pointer tabular-nums"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>10s</span>
            </button>
            <button
              type="button"
              onClick={() => seekBy(10)}
              title="เดินหน้า 10 วินาที"
              className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 inline-flex items-center gap-1 cursor-pointer tabular-nums"
            >
              <span>10s</span>
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono tabular-nums text-slate-300 pl-1">
              {formatDuration(currentTime) || '00:00'} / {formatDuration(duration) || '00:00'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {resolution && (
              <span className="hidden sm:inline font-mono text-[11px] text-slate-300 px-1.5 py-0.5 rounded bg-white/10">
                {resolution}
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                const nextMuted = !muted;
                setMuted(nextMuted);
                if (videoRef.current) videoRef.current.muted = nextMuted;
              }}
              aria-label={muted ? 'เปิดเสียง' : 'ปิดเสียง'}
              className="p-1.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                setMuted(v === 0);
                if (videoRef.current) {
                  videoRef.current.volume = v;
                  videoRef.current.muted = v === 0;
                }
              }}
              aria-label="ระดับเสียง"
              className="hidden sm:block w-16 accent-[#C81E1E] cursor-pointer"
            />

            <select
              value={speed}
              onChange={(e) => {
                const r = Number(e.target.value);
                setSpeed(r);
                if (videoRef.current) videoRef.current.playbackRate = r;
              }}
              aria-label="ความเร็วในการเล่น"
              className="bg-slate-800 border border-slate-700 rounded px-1.5 py-1 text-[11px] font-mono cursor-pointer"
            >
              <option value={0.75}>0.75x</option>
              <option value={1}>1x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2x</option>
            </select>

            {allowDownload && (
              <a
                href={buildDownloadUrl(url, `${(title || 'video').slice(0, 40)}.mp4`)}
                download
                onClick={(e) => handleSmartMediaDownload(e, url, `${(title || 'video').slice(0, 40)}.mp4`)}
                title="ดาวน์โหลดวิดีโอ"
                className="p-1.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <Download className="w-4 h-4" />
              </a>
            )}

            <button
              type="button"
              onClick={handleShare}
              title="แชร์วิดีโอ"
              className="p-1.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'ออกจากเต็มหน้าจอ' : 'เต็มหน้าจอ'}
              className="p-1.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
