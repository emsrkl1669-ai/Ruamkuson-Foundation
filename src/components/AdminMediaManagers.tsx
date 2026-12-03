import React, { useState, useMemo, useEffect } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  Upload,
  Video,
  Film,
  Search,
  Eye,
  Download,
  FileText,
  Image as ImageIcon,
  HardDrive,
  Lock,
  Unlock,
  Clock,
  FolderKanban,
  Link2,
  ExternalLink,
} from 'lucide-react';
import type {
  AdminAppState,
  MediaFile,
  MediaType,
  MediaCategory,
} from '../types';
import {
  uploadAdminFile,
  uploadAdminFileWithProgress,
  deleteServerMediaFile,
  generateImageThumbnailFile,
  generateVideoThumbnailAndMeta,
  parseVideoEmbed,
  buildDownloadUrl,
  handleSmartMediaDownload,
  formatFileSize,
  formatDuration,
  formatThaiDate,
  isSafeUrl,
  extractErrorMessage,
} from '../lib/api';
import {
  type ActiveAdminContext,
  upsertMediaFileTx,
  deleteMediaFileTx,
} from '../lib/firestoreService';
import { ImageWithFallback, Modal, useResolvedMediaSrc } from './SharedUI';
import { UniversalVideoPlayer } from './MediaComponents';

const VIDEO_CATEGORIES: MediaCategory[] = [
  'วิดีโอภารกิจ',
  'งานกู้ชีพ',
  'กู้ภัย',
  'อบรม',
  'ช่วยเหลือประชาชน',
  'งานประจำปี',
  'ข่าวประชาสัมพันธ์',
];

const ALL_MEDIA_CATEGORIES: MediaCategory[] = [
  'งานกู้ชีพ',
  'กู้ภัย',
  'อบรม',
  'งานประจำปี',
  'ช่วยเหลือประชาชน',
  'ผู้บริจาค',
  'ข่าวประชาสัมพันธ์',
  'วิดีโอภารกิจ',
  'เอกสารทั่วไป',
];

/* =========================================================
 * 1. ADMIN VIDEOS MANAGER (MP4/MOV/AVI/WEBM + YOUTUBE/FB)
 * ========================================================= */
export const AdminVideosView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ทั้งหมด');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MediaFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [processingVideoMeta, setProcessingVideoMeta] = useState(false);
  const [draggingVideo, setDraggingVideo] = useState(false);
  const [uploadingPct, setUploadingPct] = useState<number | null>(null);
  const [errMsg, setErrMsg] = useState('');

  const [sourceMode, setSourceMode] = useState<'upload' | 'embed'>('upload');
  const [pendingVideoFile, setPendingVideoFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const [pendingPosterFile, setPendingPosterFile] = useState<File | null>(null);
  const [posterPreviewUrl, setPosterPreviewUrl] = useState('');
  const previewUrlsRef = React.useRef<{ video: string; poster: string }>({ video: '', poster: '' });

  const [form, setForm] = useState({
    title: '',
    category: 'วิดีโอภารกิจ' as string,
    eventDate: new Date().toISOString().slice(0, 10),
    description: '',
    url: '',
    thumbnailUrl: '',
    fileName: '',
    mimeType: '',
    fileSize: 0,
    resolution: '',
    durationSec: 0,
    allowDownload: true,
  });

  useEffect(() => {
    const refs = previewUrlsRef.current;
    return () => {
      if (refs.video) URL.revokeObjectURL(refs.video);
      if (refs.poster) URL.revokeObjectURL(refs.poster);
    };
  }, []);

  const videos = useMemo(
    () =>
      state.mediaFiles.filter((m) => m.mediaType === 'video'),
    [state.mediaFiles]
  );

  const filteredVideos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return videos.filter((v) => {
      if (categoryFilter !== 'ทั้งหมด' && v.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q)
      );
    });
  }, [videos, search, categoryFilter]);

  const clearPendingPreviews = () => {
    if (previewUrlsRef.current.video) URL.revokeObjectURL(previewUrlsRef.current.video);
    if (previewUrlsRef.current.poster) URL.revokeObjectURL(previewUrlsRef.current.poster);
    previewUrlsRef.current = { video: '', poster: '' };
    setLocalPreviewUrl('');
    setPosterPreviewUrl('');
    setPendingVideoFile(null);
    setPendingPosterFile(null);
  };

  const openNew = () => {
    clearPendingPreviews();
    setEditing(null);
    setErrMsg('');
    setSourceMode('upload');
    setForm({
      title: '',
      category: 'วิดีโอภารกิจ',
      eventDate: new Date().toISOString().slice(0, 10),
      description: '',
      url: '',
      thumbnailUrl: '',
      fileName: '',
      mimeType: '',
      fileSize: 0,
      resolution: '',
      durationSec: 0,
      allowDownload: true,
    });
    setModalOpen(true);
  };

  const openEdit = (v: MediaFile) => {
    clearPendingPreviews();
    setEditing(v);
    setErrMsg('');
    setSourceMode(v.sourceKind === 'youtube' || v.sourceKind === 'facebook' ? 'embed' : 'upload');
    setForm({
      title: v.title,
      category: v.category || 'วิดีโอภารกิจ',
      eventDate: v.eventDate || v.uploadedAt.slice(0, 10),
      description: v.description || '',
      url: v.url,
      thumbnailUrl: v.thumbnailUrl || '',
      fileName: v.fileName || '',
      mimeType: v.mimeType || '',
      fileSize: v.fileSize || 0,
      resolution: v.resolution || '',
      durationSec: v.durationSec || 0,
      allowDownload: v.allowDownload ?? true,
    });
    setModalOpen(true);
  };

  const handleSelectVideoFile = async (file: File) => {
    setErrMsg('');
    const cleanMime = (file.type || '').trim().toLowerCase().split(';')[0];
    const allowedExt = /\.(mp4|m4v|mov|avi|webm)$/i.test(file.name);
    const allowedMime =
      cleanMime === 'video/mp4' ||
      cleanMime === 'application/mp4' ||
      cleanMime === 'video/x-m4v' ||
      cleanMime === 'video/quicktime' ||
      cleanMime === 'video/x-msvideo' ||
      cleanMime === 'video/avi' ||
      cleanMime === 'video/webm';
    if (!allowedExt && !allowedMime) {
      setErrMsg('รองรับเฉพาะไฟล์วิดีโอ MP4, MOV, AVI หรือ WEBM เท่านั้น');
      return;
    }
    if (file.size <= 0) {
      setErrMsg('ไฟล์วิดีโอที่เลือกว่างเปล่าหรือไม่สามารถอ่านข้อมูลได้');
      return;
    }
    if (file.size > 250 * 1024 * 1024) {
      setErrMsg('ไฟล์วิดีโอมีขนาดเกิน 250MB');
      return;
    }

    if (previewUrlsRef.current.video) URL.revokeObjectURL(previewUrlsRef.current.video);
    const objUrl = URL.createObjectURL(file);
    previewUrlsRef.current.video = objUrl;
    setLocalPreviewUrl(objUrl);
    setPendingVideoFile(file);

    const baseTitle = file.name.replace(/\.[^.]+$/, '');
    setForm((prev) => ({
      ...prev,
      title: prev.title || baseTitle,
      fileName: file.name,
      mimeType: file.type || 'video/mp4',
      fileSize: file.size,
    }));

    setProcessingVideoMeta(true);
    try {
      const meta = await generateVideoThumbnailAndMeta(file);
      if (meta.thumbFile) {
        if (previewUrlsRef.current.poster) URL.revokeObjectURL(previewUrlsRef.current.poster);
        const posterUrl = URL.createObjectURL(meta.thumbFile);
        previewUrlsRef.current.poster = posterUrl;
        setPendingPosterFile(meta.thumbFile);
        setPosterPreviewUrl(posterUrl);
      }

      setForm((prev) => ({
        ...prev,
        resolution: meta.resolution || prev.resolution,
        durationSec: meta.durationSec || prev.durationSec,
      }));
    } finally {
      setProcessingVideoMeta(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrMsg('');
    try {
      let finalUrl = form.url.trim();
      let finalFileName = form.fileName;
      let finalMime = form.mimeType;
      let finalSize = form.fileSize;
      let finalThumbUrl = form.thumbnailUrl;

      if (sourceMode === 'upload') {
        if (pendingVideoFile) {
          setUploadingPct(0);
          const uploaded = await uploadAdminFileWithProgress(pendingVideoFile, (pct) =>
            setUploadingPct(pct)
          );
          finalUrl = uploaded.url;
          finalFileName = uploaded.filename || pendingVideoFile.name;
          finalMime = uploaded.mimeType || pendingVideoFile.type || 'video/mp4';
          finalSize = uploaded.size || pendingVideoFile.size;
        }
        if (!finalUrl) {
          throw new Error('กรุณาเลือกไฟล์วิดีโอเพื่ออัปโหลดก่อนบันทึก');
        }
      } else {
        const parsed = parseVideoEmbed(finalUrl);
        if (!finalUrl || (parsed.kind !== 'youtube' && parsed.kind !== 'facebook' && !isSafeUrl(finalUrl))) {
          throw new Error('กรุณาระบุลิงก์ YouTube หรือ Facebook Video ที่ถูกต้อง');
        }
        finalMime = 'text/html';
        finalFileName = parsed.kind === 'youtube' ? 'YouTube Video' : 'Facebook Video';
      }

      if (pendingPosterFile) {
        try {
          const posterUp = await uploadAdminFile(pendingPosterFile);
          finalThumbUrl = posterUp.url;
        } catch {
          // Non-fatal: save video even if poster upload fails
        }
      }

      const parsedFinal = parseVideoEmbed(finalUrl);
      const sourceKind: MediaFile['sourceKind'] =
        parsedFinal.kind === 'youtube'
          ? 'youtube'
          : parsedFinal.kind === 'facebook'
          ? 'facebook'
          : finalUrl.startsWith('/uploads/') || finalUrl.startsWith('/fb-media/')
          ? 'upload'
          : 'external';

      await upsertMediaFileTx(
        actor,
        {
          title: form.title,
          fileName: finalFileName,
          mediaType: 'video',
          mimeType: finalMime,
          fileSize: finalSize,
          url: finalUrl,
          thumbnailUrl: finalThumbUrl,
          category: form.category,
          description: form.description,
          eventDate: form.eventDate,
          resolution: form.resolution,
          durationSec: form.durationSec,
          allowDownload: sourceKind === 'upload' ? form.allowDownload : false,
          sourceKind,
        },
        editing
      );

      clearPendingPreviews();
      setUploadingPct(null);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
      setUploadingPct(null);
    }
  };

  const handleDelete = async (v: MediaFile) => {
    setErrMsg('');
    try {
      await deleteMediaFileTx(actor, v);
      await deleteServerMediaFile(v.url);
      if (v.thumbnailUrl) await deleteServerMediaFile(v.thumbnailUrl);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  const activePreviewUrl = localPreviewUrl || form.url;
  const activePoster = posterPreviewUrl || form.thumbnailUrl;
  const {
    resolvedSrc: resolvedPreviewVideo,
    canRetryBlob: canRetryPreviewVideo,
    retryWithBlob: retryPreviewVideoBlob,
  } = useResolvedMediaSrc(
    activePreviewUrl && !activePreviewUrl.startsWith('blob:') ? activePreviewUrl : ''
  );
  const { resolvedSrc: resolvedPreviewPoster } = useResolvedMediaSrc(
    activePoster && !activePoster.startsWith('blob:') ? activePoster : ''
  );
  const effectivePreviewVideoUrl = activePreviewUrl.startsWith('blob:')
    ? activePreviewUrl
    : resolvedPreviewVideo;
  const effectivePreviewPosterUrl = activePoster.startsWith('blob:')
    ? activePoster
    : resolvedPreviewPoster;

  return (
    <div className="space-y-6">
      {errMsg && !modalOpen && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-5">
        <div>
          <h2 className="text-lg font-bold text-[#0B1F3A]">
            จัดการคลังวิดีโอภารกิจ ({videos.length} วิดีโอ)
          </h2>
          <p className="text-xs text-slate-500">
            รองรับไฟล์ MP4, MOV, AVI, WEBM (ความละเอียด HD / Full HD / 4K) หรือเชื่อมลิงก์ YouTube / Facebook พร้อมสร้างภาพปกอัตโนมัติ
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#C81E1E] hover:bg-[#9B1C1C] text-white text-sm font-semibold rounded-lg cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>เพิ่มวิดีโอใหม่</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 bg-white border border-slate-200 rounded-xl p-4">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาชื่อวิดีโอ หรือคำอธิบาย..."
            className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
        >
          <option value="ทั้งหมด">ทุกหมวดหมู่</option>
          {VIDEO_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Video Grid */}
      {filteredVideos.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          ไม่พบวิดีโอในหมวดหมู่ที่เลือก คลิก &ldquo;เพิ่มวิดีโอใหม่&rdquo; เพื่อเริ่มต้นอัปโหลด
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredVideos.map((v) => (
            <div key={v.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="relative aspect-video bg-slate-900 overflow-hidden">
                {v.thumbnailUrl && isSafeUrl(v.thumbnailUrl) ? (
                  <ImageWithFallback
                    src={v.thumbnailUrl}
                    alt={v.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-400">
                    <Film className="w-10 h-10" />
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/80 to-transparent text-white text-xs flex items-center justify-between tabular-nums">
                  <span>{v.resolution || v.sourceKind.toUpperCase()}</span>
                  {v.durationSec > 0 && <span>{formatDuration(v.durationSec)}</span>}
                </div>
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-semibold text-[#C81E1E]">{v.category}</span>
                    <span className="tabular-nums">
                      เข้าชม {v.viewCount} ครั้ง
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 line-clamp-2">{v.title}</h3>
                  <div className="text-xs text-slate-500 flex items-center gap-2 tabular-nums">
                    <span>{formatThaiDate(v.eventDate || v.uploadedAt)}</span>
                    {v.fileSize > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatFileSize(v.fileSize)}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2.5 border-t border-slate-100">
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                    {v.allowDownload ? (
                      <>
                        <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                        <span>ดาวน์โหลดได้</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5 text-slate-400" />
                        <span>ดูอย่างเดียว</span>
                      </>
                    )}
                  </span>
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEdit(v)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-md cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>แก้ไข</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(v)}
                      className="p-1.5 text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                      title="ลบวิดีโอ"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Video Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          if (!saving) {
            clearPendingPreviews();
            setModalOpen(false);
          }
        }}
        title={editing ? 'แก้ไขข้อมูลวิดีโอ' : 'อัปโหลด / เพิ่มวิดีโอใหม่'}
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
              {errMsg}
            </div>
          )}

          {/* Source Switch */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSourceMode('upload')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                sourceMode === 'upload'
                  ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>อัปโหลดไฟล์วิดีโอ (MP4 / MOV / AVI / WEBM)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMode('embed');
                setPendingVideoFile(null);
                if (previewUrlsRef.current.video) {
                  URL.revokeObjectURL(previewUrlsRef.current.video);
                  previewUrlsRef.current.video = '';
                }
                setLocalPreviewUrl('');
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                sourceMode === 'embed'
                  ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>ลิงก์ YouTube / Facebook Video</span>
            </button>
          </div>

          {sourceMode === 'upload' ? (
            <div className="space-y-3">
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDraggingVideo(true);
                }}
                onDragLeave={() => setDraggingVideo(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDraggingVideo(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped && !saving) void handleSelectVideoFile(dropped);
                }}
                className={`flex flex-col items-center justify-center p-6 border-2 border-dashed rounded-xl cursor-pointer transition-colors ${
                  draggingVideo ? 'border-[#C81E1E] bg-red-50/40' : 'border-slate-300 hover:border-[#0B1F3A] bg-slate-50'
                }`}
              >
                <Video className="w-7 h-7 text-[#0B1F3A] mb-1.5" />
                <span className="text-sm font-semibold text-slate-800 text-center">
                  {pendingVideoFile
                    ? `เลือกแล้ว: ${pendingVideoFile.name} (${formatFileSize(pendingVideoFile.size)})`
                    : 'ลากไฟล์วิดีโอมาวาง หรือคลิกเพื่อเลือกไฟล์ (MP4, MOV, AVI, WEBM สูงสุด 250MB)'}
                </span>
                <span className="text-xs text-slate-500 mt-1 text-center">
                  {processingVideoMeta
                    ? 'กำลังอ่านข้อมูลความละเอียดและสร้างภาพปกวิดีโอ...'
                    : 'ระบบจะตรวจจับความละเอียด (HD / Full HD / 4K) และสร้างภาพปกอัตโนมัติจากเฟรมแรกของวิดีโอ'}
                </span>
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/x-msvideo,video/webm,video/*,.mp4,.m4v,.mov,.avi,.webm"
                  disabled={saving}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleSelectVideoFile(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>

              {activePreviewUrl && effectivePreviewVideoUrl && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-700">ตัวอย่างวิดีโอก่อนบันทึก</p>
                  <video
                    src={effectivePreviewVideoUrl}
                    poster={effectivePreviewPosterUrl || undefined}
                    onError={() => {
                      if (canRetryPreviewVideo) retryPreviewVideoBlob();
                    }}
                    controls
                    className="w-full max-h-64 rounded-xl bg-black border border-slate-200"
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  URL วิดีโอจาก YouTube หรือ Facebook *
                </label>
                <input
                  type="url"
                  value={form.url}
                  onChange={(e) => setForm({ ...form, url: e.target.value })}
                  placeholder="https://www.youtube.com/watch?v=... หรือ https://www.facebook.com/.../videos/..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              {form.url && isSafeUrl(form.url) && (
                <UniversalVideoPlayer url={form.url} title={form.title || 'ตัวอย่างวิดีโอ'} />
              )}
            </div>
          )}

          {uploadingPct !== null && (
            <div className="space-y-1.5 bg-blue-50 border border-blue-200 rounded-lg p-3">
              <div className="flex justify-between text-xs font-semibold text-blue-900 tabular-nums">
                <span>กำลังอัปโหลดไฟล์วิดีโอไปยังคลังเก็บถาวร...</span>
                <span>{uploadingPct}%</span>
              </div>
              <div className="w-full h-2.5 bg-blue-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#C81E1E] transition-all duration-150"
                  style={{ width: `${uploadingPct}%` }}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่อวิดีโอ *</label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">หมวดหมู่</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {VIDEO_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">วันที่บันทึก/กิจกรรม</label>
              <input
                type="date"
                value={form.eventDate}
                onChange={(e) => setForm({ ...form, eventDate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ความละเอียด</label>
              <input
                type="text"
                value={form.resolution}
                onChange={(e) => setForm({ ...form, resolution: e.target.value })}
                placeholder="เช่น 1920x1080 (Full HD)"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ภาพปกวิดีโอ (Poster)</label>
              <div className="flex items-center gap-2">
                {activePoster && effectivePreviewPosterUrl && (
                  <img
                    src={effectivePreviewPosterUrl}
                    alt="Video Poster"
                    className="w-16 h-10 object-cover rounded border border-slate-200 shrink-0"
                  />
                )}
                <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>เปลี่ยนภาพปก</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.jfif,.png,.webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      if (previewUrlsRef.current.poster) URL.revokeObjectURL(previewUrlsRef.current.poster);
                      const posterUrl = URL.createObjectURL(f);
                      previewUrlsRef.current.poster = posterUrl;
                      setPendingPosterFile(f);
                      setPosterPreviewUrl(posterUrl);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">คำอธิบายวิดีโอ</label>
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          {sourceMode === 'upload' && (
            <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={form.allowDownload}
                onChange={(e) => setForm({ ...form, allowDownload: e.target.checked })}
              />
              <span>อนุญาตให้ผู้เข้าชมเว็บไซต์ดาวน์โหลดวิดีโอนี้</span>
            </label>
          )}

          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs font-medium">
              {errMsg}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                clearPendingPreviews();
                setModalOpen(false);
              }}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || processingVideoMeta}
              className="px-5 py-2 bg-[#0B1F3A] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              {saving
                ? 'กำลังอัปโหลดและบันทึก...'
                : processingVideoMeta
                ? 'กำลังประมวลผลภาพปกวิดีโอ...'
                : 'บันทึกวิดีโอ'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

/* =========================================================
 * 2. UNIFIED MEDIA LIBRARY VIEW
 * ========================================================= */
export const AdminMediaLibraryView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | MediaType>('all');
  const [catFilter, setCatFilter] = useState('ทั้งหมด');
  const [errMsg, setErrMsg] = useState('');
  const [uploadingPct, setUploadingPct] = useState<number | null>(null);

  const [previewItem, setPreviewItem] = useState<MediaFile | null>(null);
  const { resolvedSrc: resolvedPreviewDocUrl } = useResolvedMediaSrc(
    previewItem?.mediaType === 'document' ? previewItem.url : '',
    { forceBlob: true }
  );
  const [editing, setEditing] = useState<MediaFile | null>(null);
  const [editForm, setEditForm] = useState({
    title: '',
    category: 'เอกสารทั่วไป',
    description: '',
    eventDate: '',
    allowDownload: true,
  });
  const [saving, setSaving] = useState(false);

  const stats = useMemo(() => {
    let images = 0;
    let videos = 0;
    let docs = 0;
    let totalBytes = 0;
    for (const m of state.mediaFiles) {
      if (m.mediaType === 'image') images++;
      else if (m.mediaType === 'video') videos++;
      else docs++;
      totalBytes += Number(m.fileSize) || 0;
    }
    return { total: state.mediaFiles.length, images, videos, docs, totalBytes };
  }, [state.mediaFiles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.mediaFiles.filter((m) => {
      if (typeFilter !== 'all' && m.mediaType !== typeFilter) return false;
      if (catFilter !== 'ทั้งหมด' && m.category !== catFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.fileName.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.uploadedBy.toLowerCase().includes(q)
      );
    });
  }, [state.mediaFiles, search, typeFilter, catFilter]);

  const [editErrMsg, setEditErrMsg] = useState('');
  const [draggingLib, setDraggingLib] = useState(false);

  const handleQuickUploads = async (files: File[]) => {
    if (!files.length) return;
    setErrMsg('');
    setUploadingPct(0);
    let savedAny = false;
    try {
      const totalBytes = files.reduce((s, f) => s + Math.max(1, f.size), 0);
      let completedBytes = 0;

      for (const file of files) {
        const ext = file.name.toLowerCase();
        const mime = (file.type || '').toLowerCase();
        let mediaType: MediaType = 'document';
        let resolution = '';
        let durationSec = 0;
        let thumbUrl = '';

        if (/\.(jpg|jpeg|jfif|png|webp)$/.test(ext) || (mime.startsWith('image/') && !mime.includes('svg'))) {
          mediaType = 'image';
          try {
            const thumbRes = await generateImageThumbnailFile(file);
            if (thumbRes) {
              resolution = thumbRes.resolution;
              const upThumb = await uploadAdminFile(thumbRes.thumbFile);
              thumbUrl = upThumb.url;
            }
          } catch {
            // Non-fatal: fallback to main uploaded image URL
          }
        } else if (/\.(mp4|m4v|mov|avi|webm)$/.test(ext) || mime.startsWith('video/')) {
          mediaType = 'video';
          try {
            const vidMeta = await generateVideoThumbnailAndMeta(file);
            resolution = vidMeta.resolution;
            durationSec = vidMeta.durationSec;
            if (vidMeta.thumbFile) {
              const upThumb = await uploadAdminFile(vidMeta.thumbFile);
              thumbUrl = upThumb.url;
            }
          } catch {
            // Non-fatal: continue saving video even if thumbnail fails
          }
        }

        const fSize = Math.max(1, file.size);
        const uploaded = await uploadAdminFileWithProgress(file, (pct) => {
          const overall = Math.min(
            99,
            Math.round(((completedBytes + (pct / 100) * fSize) / totalBytes) * 100)
          );
          setUploadingPct(overall);
        });
        completedBytes += fSize;

        await upsertMediaFileTx(actor, {
          title: file.name.replace(/\.[^.]+$/, '') || 'ไฟล์สื่อมูลนิธิ',
          fileName: uploaded.filename || file.name,
          mediaType,
          mimeType: uploaded.mimeType || file.type,
          fileSize: uploaded.size || file.size,
          url: uploaded.url,
          thumbnailUrl: thumbUrl || (mediaType === 'image' ? uploaded.url : ''),
          category: mediaType === 'video' ? 'วิดีโอภารกิจ' : mediaType === 'image' ? 'ช่วยเหลือประชาชน' : 'เอกสารทั่วไป',
          eventDate: new Date().toISOString().slice(0, 10),
          resolution,
          durationSec,
          allowDownload: true,
          sourceKind: 'upload',
        });
        savedAny = true;
      }
      setUploadingPct(100);
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      if (savedAny) {
        await onRefresh().catch(() => undefined);
      }
      setUploadingPct(null);
    }
  };

  const openEditModal = (m: MediaFile) => {
    setEditErrMsg('');
    setEditing(m);
    setEditForm({
      title: m.title,
      category: m.category || 'เอกสารทั่วไป',
      description: m.description || '',
      eventDate: m.eventDate || m.uploadedAt.slice(0, 10),
      allowDownload: m.allowDownload ?? true,
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setEditErrMsg('');
    setErrMsg('');
    try {
      await upsertMediaFileTx(
        actor,
        {
          title: editForm.title,
          url: editing.url,
          mediaType: editing.mediaType,
          category: editForm.category,
          description: editForm.description,
          eventDate: editForm.eventDate,
          allowDownload: editForm.allowDownload,
        },
        editing
      );
      setEditing(null);
      await onRefresh();
    } catch (err) {
      setEditErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDownload = async (m: MediaFile) => {
    setErrMsg('');
    try {
      await upsertMediaFileTx(
        actor,
        {
          title: m.title,
          url: m.url,
          mediaType: m.mediaType,
          allowDownload: !m.allowDownload,
        },
        m
      );
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  const handleDelete = async (m: MediaFile) => {
    setErrMsg('');
    try {
      const linkedGallery = state.gallery.find(
        (g) => g.mediaFileId === m.id || g.imageUrl === m.url
      );
      await deleteMediaFileTx(actor, m, linkedGallery?.id);
      await deleteServerMediaFile(m.url);
      if (m.thumbnailUrl && m.thumbnailUrl !== m.url) {
        await deleteServerMediaFile(m.thumbnailUrl);
      }
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {errMsg && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}

      {/* Usage Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <FolderKanban className="w-4 h-4 text-[#0B1F3A]" />
            <span>ไฟล์สื่อทั้งหมด</span>
          </div>
          <p className="text-2xl font-extrabold text-[#0B1F3A] mt-1 tabular-nums">{stats.total}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <ImageIcon className="w-4 h-4 text-emerald-700" />
            <span>รูปภาพ</span>
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">{stats.images}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Video className="w-4 h-4 text-[#C81E1E]" />
            <span>วิดีโอ</span>
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">{stats.videos}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <FileText className="w-4 h-4 text-blue-700" />
            <span>เอกสาร PDF</span>
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">{stats.docs}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <HardDrive className="w-4 h-4 text-amber-700" />
            <span>พื้นที่จัดเก็บรวม</span>
          </div>
          <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {stats.totalBytes > 0 ? formatFileSize(stats.totalBytes) : '0 B'}
          </p>
        </div>
      </div>

      {/* Header & Quick Upload */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingLib(true);
        }}
        onDragLeave={() => setDraggingLib(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingLib(false);
          if (uploadingPct === null && e.dataTransfer.files.length > 0) {
            void handleQuickUploads(Array.from(e.dataTransfer.files));
          }
        }}
        className={`bg-white border rounded-xl p-5 space-y-4 transition-colors ${
          draggingLib ? 'border-[#C81E1E] bg-red-50/30' : 'border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#0B1F3A]">คลังสื่อกลาง (Admin Media Library)</h2>
            <p className="text-xs text-slate-500">
              ค้นหา ดูตัวอย่าง ย้ายหมวดหมู่ กำหนดสิทธิ์ดาวน์โหลด ลากไฟล์มาวางหรือคลิกอัปโหลดได้ครั้งละหลายไฟล์
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#C81E1E] hover:bg-[#9B1C1C] text-white text-sm font-semibold rounded-lg cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>{uploadingPct !== null ? `กำลังอัปโหลด ${uploadingPct}%` : 'อัปโหลดสื่อ / เอกสาร PDF'}</span>
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/quicktime,video/x-msvideo,video/webm,video/*,.jpg,.jpeg,.jfif,.png,.webp,.pdf,.mp4,.m4v,.mov,.avi,.webm"
              disabled={uploadingPct !== null}
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                if (files.length > 0) void handleQuickUploads(files);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
        </div>

        {uploadingPct !== null && (
          <div className="space-y-1 bg-blue-50 border border-blue-200 rounded-lg p-3">
            <div className="flex justify-between text-xs font-semibold text-blue-900 tabular-nums">
              <span>กำลังอัปโหลดไฟล์เข้าคลังสื่อกลาง...</span>
              <span>{uploadingPct}%</span>
            </div>
            <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
              <div className="h-full bg-[#C81E1E]" style={{ width: `${uploadingPct}%` }} />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อไฟล์ หัวข้อ หรือผู้อัปโหลด..."
              className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | MediaType)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="all">ทุกประเภทไฟล์</option>
            <option value="image">รูปภาพ (Image)</option>
            <option value="video">วิดีโอ (Video)</option>
            <option value="document">เอกสาร (PDF)</option>
          </select>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="ทั้งหมด">ทุกหมวดหมู่</option>
            {ALL_MEDIA_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">ไม่พบไฟล์สื่อตามเงื่อนไขที่ค้นหา</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">ตัวอย่าง / ชื่อไฟล์</th>
                  <th className="px-4 py-3">ประเภท & หมวดหมู่</th>
                  <th className="px-4 py-3">ขนาดไฟล์</th>
                  <th className="px-4 py-3">วันที่อัปโหลด</th>
                  <th className="px-4 py-3">ผู้อัปโหลด</th>
                  <th className="px-4 py-3">ดาวน์โหลด</th>
                  <th className="px-4 py-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3 min-w-[220px]">
                        <button
                          type="button"
                          onClick={() => setPreviewItem(m)}
                          className="w-12 h-10 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
                          title="ดูตัวอย่างไฟล์"
                        >
                          {m.mediaType === 'image' ? (
                            <ImageWithFallback
                              src={m.thumbnailUrl || m.url}
                              alt={m.title}
                              className="w-full h-full object-cover"
                            />
                          ) : m.mediaType === 'video' ? (
                            m.thumbnailUrl && isSafeUrl(m.thumbnailUrl) ? (
                              <ImageWithFallback
                                src={m.thumbnailUrl}
                                alt={m.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Video className="w-5 h-5 text-[#C81E1E]" />
                            )
                          ) : (
                            <FileText className="w-5 h-5 text-blue-700" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate max-w-[240px]">
                            {m.title}
                          </p>
                          <p className="text-xs font-mono text-slate-500 truncate max-w-[240px]">
                            {m.fileName}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-semibold text-[#0B1F3A]">
                        {m.mediaType === 'image' ? 'รูปภาพ' : m.mediaType === 'video' ? 'วิดีโอ' : 'เอกสาร PDF'}
                      </div>
                      <div className="text-slate-500">{m.category || '-'}</div>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-slate-700">
                      {formatFileSize(m.fileSize)}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-slate-600">
                      <div className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>{formatThaiDate(m.uploadedAt)}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{m.uploadedBy}</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => handleToggleDownload(m)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                          m.allowDownload
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {m.allowDownload ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                        <span>{m.allowDownload ? 'อนุญาต' : 'จำกัดสิทธิ์'}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewItem(m)}
                          title="ดูตัวอย่าง"
                          className="p-1.5 text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {isSafeUrl(m.url) && (
                          <a
                            href={buildDownloadUrl(m.url, m.fileName)}
                            download
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => handleSmartMediaDownload(e, m.url, m.fileName)}
                            title="ดาวน์โหลดไฟล์"
                            className="p-1.5 text-[#0B1F3A] hover:bg-slate-100 rounded cursor-pointer"
                          >
                            <Download className="w-4 h-4" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(m)}
                          title="แก้ไขข้อมูล / ย้ายหมวดหมู่"
                          className="p-1.5 text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(m)}
                          title="ลบไฟล์ถาวร"
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* File Preview Modal */}
      <Modal
        open={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        title={previewItem ? `ตัวอย่างไฟล์: ${previewItem.title}` : ''}
        maxWidthClass="max-w-4xl"
      >
        {previewItem && (
          <div className="space-y-4">
            {previewItem.mediaType === 'image' && (
              <div className="bg-slate-900 rounded-xl p-2 flex justify-center">
                <ImageWithFallback
                  src={previewItem.url}
                  alt={previewItem.title}
                  className="max-h-[65vh] object-contain rounded-lg"
                />
              </div>
            )}
            {previewItem.mediaType === 'video' && (
              <UniversalVideoPlayer
                url={previewItem.url}
                posterUrl={previewItem.thumbnailUrl}
                title={previewItem.title}
                resolution={previewItem.resolution}
                allowDownload={previewItem.allowDownload}
              />
            )}
            {previewItem.mediaType === 'document' && isSafeUrl(previewItem.url) && (
              <div className="space-y-3">
                {resolvedPreviewDocUrl ? (
                  <iframe
                    src={resolvedPreviewDocUrl}
                    title={previewItem.title}
                    className="w-full h-[65vh] rounded-xl border border-slate-200 bg-slate-50"
                  />
                ) : (
                  <div className="w-full h-[65vh] rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-sm text-slate-500">
                    กำลังโหลดเอกสาร...
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <a
                    href={buildDownloadUrl(previewItem.url, previewItem.fileName)}
                    download
                    onClick={(e) => handleSmartMediaDownload(e, previewItem.url, previewItem.fileName)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>ดาวน์โหลดเอกสาร</span>
                  </a>
                  <a
                    href={resolvedPreviewDocUrl || previewItem.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>เปิดเอกสารในหน้าต่างใหม่</span>
                  </a>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <span className="text-slate-500">ชื่อไฟล์:</span>
                <p className="font-mono font-semibold text-slate-900 truncate">{previewItem.fileName}</p>
              </div>
              <div>
                <span className="text-slate-500">ขนาดไฟล์:</span>
                <p className="font-semibold text-slate-900 tabular-nums">{formatFileSize(previewItem.fileSize)}</p>
              </div>
              <div>
                <span className="text-slate-500">หมวดหมู่:</span>
                <p className="font-semibold text-slate-900">{previewItem.category}</p>
              </div>
              <div>
                <span className="text-slate-500">ผู้อัปโหลด:</span>
                <p className="font-semibold text-slate-900">{previewItem.uploadedBy}</p>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Metadata / Move Category Modal */}
      <Modal
        open={Boolean(editing)}
        onClose={() => {
          setEditErrMsg('');
          setEditing(null);
        }}
        title="แก้ไขรายละเอียดสื่อ / ย้ายหมวดหมู่"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          {editErrMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs font-medium">
              {editErrMsg}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่อสื่อ / หัวข้อ *</label>
            <input
              type="text"
              required
              value={editForm.title}
              onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ย้ายหมวดหมู่</label>
              <select
                value={editForm.category}
                onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {ALL_MEDIA_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">วันที่กิจกรรม</label>
              <input
                type="date"
                value={editForm.eventDate}
                onChange={(e) => setEditForm({ ...editForm, eventDate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">คำอธิบาย</label>
            <textarea
              rows={3}
              value={editForm.description}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={editForm.allowDownload}
              onChange={(e) => setEditForm({ ...editForm, allowDownload: e.target.checked })}
            />
            <span>อนุญาตให้ดาวน์โหลดไฟล์นี้จากหน้าเว็บไซต์</span>
          </label>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-[#0B1F3A] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึกการเปลี่ยนแปลง'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
