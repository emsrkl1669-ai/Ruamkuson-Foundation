import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  Upload,
  Eye,
  EyeOff,
  CheckCircle2,
  XCircle,
  Pin,
  Printer,
  FileText,
  ImagePlus,
  Video,
  FolderPlus,
  Star,
  Link2,
  Clock,
  Lock,
  Unlock,
} from 'lucide-react';
import type {
  AdminAppState,
  NewsItem,
  ActivityItem,
  ActivityCategory,
  AnnualEvent,
  DonationRecord,
  DonationPurpose,
  DonationChannel,
  GalleryItem,
  GalleryCategory,
  PhotoAlbum,
  VolunteerApplication,
  ContactMessage,
} from '../types';
import {
  uploadAdminFile,
  uploadAdminFileWithProgress,
  uploadAdminMultipleFiles,
  deleteServerMediaFile,
  generateImageThumbnailFile,
  parseVideoEmbed,
  buildDownloadUrl,
  handleSmartMediaDownload,
  formatCurrency,
  formatFileSize,
  formatThaiDate,
  isSafeUrl,
  extractErrorMessage,
} from '../lib/api';
import {
  type ActiveAdminContext,
  type GalleryBatchUploadRow,
  upsertNewsTx,
  deleteNewsTx,
  upsertActivityTx,
  deleteActivityTx,
  upsertAnnualEventTx,
  deleteAnnualEventTx,
  upsertDonationTx,
  deleteDonationTx,
  upsertPhotoAlbumTx,
  deletePhotoAlbumTx,
  setAlbumCoverTx,
  addGalleryItemsTx,
  updateGalleryItemTx,
  deleteGalleryItemTx,
  updateVolunteerTx,
  deleteVolunteerTx,
  updateContactTx,
  deleteContactTx,
} from '../lib/firestoreService';
import { ImageWithFallback, Modal, ReceiptModal, useResolvedMediaSrc } from './SharedUI';
import { UniversalVideoPlayer } from './MediaComponents';

/* =========================================================
 * 1. NEWS CRUD MANAGER
 * ========================================================= */
export const AdminNewsView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<NewsItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [multiUploadPct, setMultiUploadPct] = useState<number | null>(null);
  const [videoUploadPct, setVideoUploadPct] = useState<number | null>(null);
  const [videoLinkInput, setVideoLinkInput] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [form, setForm] = useState({
    title: '',
    summary: '',
    content: '',
    coverImageUrl: '',
    galleryUrls: [] as string[],
    pdfUrl: '',
    videoUrl: '',
    videoType: '' as '' | 'upload' | 'youtube' | 'facebook',
    isPinned: false,
    publishedAt: new Date().toISOString().slice(0, 10),
    isPublished: true,
    isApproved: true,
  });

  const sortedNews = useMemo(() => {
    return [...state.news].sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
      return b.publishedAt.localeCompare(a.publishedAt);
    });
  }, [state.news]);

  const openNew = () => {
    setEditing(null);
    setErrMsg('');
    setVideoLinkInput('');
    setForm({
      title: '',
      summary: '',
      content: '',
      coverImageUrl: '',
      galleryUrls: [],
      pdfUrl: '',
      videoUrl: '',
      videoType: '',
      isPinned: false,
      publishedAt: new Date().toISOString().slice(0, 10),
      isPublished: true,
      isApproved: true,
    });
    setModalOpen(true);
  };

  const openEdit = (n: NewsItem) => {
    setEditing(n);
    setErrMsg('');
    setVideoLinkInput(n.videoType === 'youtube' || n.videoType === 'facebook' ? n.videoUrl || '' : '');
    setForm({
      title: n.title,
      summary: n.summary,
      content: n.content,
      coverImageUrl: n.coverImageUrl,
      galleryUrls: n.galleryUrls,
      pdfUrl: n.pdfUrl,
      videoUrl: n.videoUrl || '',
      videoType: n.videoType || '',
      isPinned: Boolean(n.isPinned),
      publishedAt: n.publishedAt,
      isPublished: n.isPublished,
      isApproved: n.isApproved,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrMsg('');
    try {
      await upsertNewsTx(actor, form, editing);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleField = async (n: NewsItem, field: 'isPublished' | 'isApproved' | 'isPinned') => {
    setErrMsg('');
    try {
      await upsertNewsTx(actor, { title: n.title, [field]: !n[field] }, n);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  const handleDelete = async (n: NewsItem) => {
    setErrMsg('');
    try {
      await deleteNewsTx(actor, n.id, n.title);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {errMsg && !modalOpen && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-5">
        <div>
          <h2 className="text-lg font-bold text-[#0B1F3A]">จัดการข่าวประชาสัมพันธ์ ({state.news.length} ข่าว)</h2>
          <p className="text-xs text-slate-500">
            เพิ่ม แก้ไข ลบ ปักหมุดข่าวสำคัญ ซ่อน/แสดง อนุมัติข่าว แนบหลายรูปภาพ แนบวิดีโอ และไฟล์ PDF
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#C81E1E] hover:bg-[#9B1C1C] text-white text-sm font-semibold rounded-lg cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>เพิ่มข่าวประชาสัมพันธ์</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {sortedNews.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            ยังไม่มีข่าวประชาสัมพันธ์ คลิก &ldquo;เพิ่มข่าวประชาสัมพันธ์&rdquo; เพื่อเริ่มต้น
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">วันที่</th>
                  <th className="px-4 py-3">หัวข้อข่าว</th>
                  <th className="px-4 py-3">ปักหมุด</th>
                  <th className="px-4 py-3">เผยแพร่</th>
                  <th className="px-4 py-3">อนุมัติ</th>
                  <th className="px-4 py-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedNews.map((n) => (
                  <tr key={n.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 tabular-nums text-xs text-slate-600">
                      {formatThaiDate(n.publishedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{n.title}</div>
                      {(n.videoUrl || n.pdfUrl) && (
                        <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                          {n.videoUrl && (
                            <span className="inline-flex items-center gap-1 text-[#C81E1E]">
                              <Video className="w-3 h-3" />
                              <span>วิดีโอ</span>
                            </span>
                          )}
                          {n.pdfUrl && (
                            <span className="inline-flex items-center gap-1 text-blue-700">
                              <FileText className="w-3 h-3" />
                              <span>PDF</span>
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleField(n, 'isPinned')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                          n.isPinned ? 'bg-red-50 text-[#C81E1E]' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                        <span>{n.isPinned ? 'ปักหมุด' : 'ปกติ'}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleField(n, 'isPublished')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                          n.isPublished ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {n.isPublished ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        <span>{n.isPublished ? 'แสดงอยู่' : 'ซ่อนอยู่'}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleField(n, 'isApproved')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                          n.isApproved ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{n.isApproved ? 'อนุมัติแล้ว' : 'รออนุมัติ'}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(n)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-md cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>แก้ไข</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(n)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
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

      <Modal
        open={modalOpen}
        onClose={() => {
          if (!saving && !uploading && videoUploadPct === null) {
            setModalOpen(false);
          }
        }}
        title={editing ? 'แก้ไขข่าวประชาสัมพันธ์' : 'เพิ่มข่าวประชาสัมพันธ์'}
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs font-medium">
              {errMsg}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">หัวข้อข่าว *</label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">วันที่เผยแพร่</label>
              <input
                type="date"
                value={form.publishedAt}
                onChange={(e) => setForm({ ...form, publishedAt: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">รายละเอียดย่อ</label>
            <textarea
              rows={2}
              value={form.summary}
              onChange={(e) => setForm({ ...form, summary: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">เนื้อหาข่าวฉบับเต็ม</label>
            <textarea
              rows={5}
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ภาพปกข่าว</label>
              <div className="flex items-center gap-3">
                <ImageWithFallback
                  src={form.coverImageUrl}
                  alt="ภาพปก"
                  className="w-20 h-14 rounded-lg object-cover border border-slate-200"
                />
                <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploading ? 'กำลังอัปโหลด...' : 'อัปโหลดภาพปก'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.jfif,.png,.webp"
                    disabled={uploading}
                    onChange={async (e) => {
                      const input = e.target;
                      const f = input.files?.[0];
                      if (!f) return;
                      setUploading(true);
                      setErrMsg('');
                      try {
                        const r = await uploadAdminFile(f);
                        setForm((prev) => ({ ...prev, coverImageUrl: r.url }));
                      } catch (err) {
                        setErrMsg(extractErrorMessage(err));
                      } finally {
                        setUploading(false);
                        input.value = '';
                      }
                    }}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">แนบไฟล์เอกสาร PDF</label>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-lg cursor-pointer">
                  <FileText className="w-3.5 h-3.5" />
                  <span>{uploading ? 'กำลังอัปโหลด...' : form.pdfUrl ? 'เปลี่ยนไฟล์ PDF' : 'อัปโหลดไฟล์ PDF'}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    disabled={uploading}
                    onChange={async (e) => {
                      const input = e.target;
                      const f = input.files?.[0];
                      if (!f) return;
                      setUploading(true);
                      setErrMsg('');
                      try {
                        const r = await uploadAdminFile(f);
                        setForm((prev) => ({ ...prev, pdfUrl: r.url }));
                      } catch (err) {
                        setErrMsg(extractErrorMessage(err));
                      } finally {
                        setUploading(false);
                        input.value = '';
                      }
                    }}
                    className="hidden"
                  />
                </label>
                {form.pdfUrl && (
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, pdfUrl: '' }))}
                    className="text-xs text-red-600 hover:underline cursor-pointer"
                  >
                    ลบ PDF
                  </button>
                )}
              </div>
              {form.pdfUrl && <p className="text-xs text-emerald-700 mt-1 truncate">{form.pdfUrl}</p>}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              รูปภาพประกอบเพิ่มเติม ({form.galleryUrls.length}/30 รูป)
            </label>
            <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-lg cursor-pointer">
              <ImagePlus className="w-3.5 h-3.5" />
              <span>
                {multiUploadPct !== null
                  ? `กำลังอัปโหลดรูปภาพ ${multiUploadPct}%...`
                  : uploading
                  ? 'กำลังอัปโหลด...'
                  : 'อัปโหลดหลายรูปภาพ'}
              </span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.jfif,.png,.webp"
                disabled={uploading}
                onChange={async (e) => {
                  const input = e.target;
                  const selected = Array.from(input.files || []);
                  if (!selected.length) return;
                  const slotsLeft = Math.max(0, 30 - form.galleryUrls.length);
                  if (slotsLeft === 0) {
                    setErrMsg('แนบรูปภาพประกอบข่าวได้สูงสุด 30 รูป');
                    input.value = '';
                    return;
                  }
                  const files = selected.slice(0, slotsLeft);
                  if (selected.length > slotsLeft) {
                    setErrMsg(`เลือกเกินโควตา ระบบจะอัปโหลด ${slotsLeft} รูปแรกตามขีดจำกัดสูงสุด 30 รูป`);
                  } else {
                    setErrMsg('');
                  }
                  setUploading(true);
                  setMultiUploadPct(0);
                  try {
                    await uploadAdminMultipleFiles(
                      files,
                      (pct) => setMultiUploadPct(pct),
                      (uploaded) => {
                        setForm((prev) =>
                          prev.galleryUrls.length < 30
                            ? { ...prev, galleryUrls: [...prev.galleryUrls, uploaded.url] }
                            : prev
                        );
                      }
                    );
                  } catch (err) {
                    setErrMsg(extractErrorMessage(err));
                  } finally {
                    setUploading(false);
                    setMultiUploadPct(null);
                    input.value = '';
                  }
                }}
                className="hidden"
              />
            </label>
            {multiUploadPct !== null && (
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div className="h-full bg-[#C81E1E] transition-all duration-150" style={{ width: `${multiUploadPct}%` }} />
              </div>
            )}
            {form.galleryUrls.length > 0 && (
              <div className="grid grid-cols-4 gap-2 pt-2">
                {form.galleryUrls.map((url, idx) => (
                  <div key={`${url}-${idx}`} className="relative group">
                    <ImageWithFallback
                      src={url}
                      alt=""
                      className="w-full h-16 object-cover rounded border border-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          galleryUrls: prev.galleryUrls.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label="ลบรูปภาพ"
                      className="absolute top-1 right-1 bg-red-600 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Video Attachment Section */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#0B1F3A] flex items-center gap-1.5">
                <Video className="w-4 h-4 text-[#C81E1E]" />
                <span>แนบวิดีโอประกอบข่าว (MP4/MOV/AVI/WEBM หรือลิงก์ YouTube / Facebook)</span>
              </label>
              {form.videoUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setForm((prev) => ({ ...prev, videoUrl: '', videoType: '' }));
                    setVideoLinkInput('');
                  }}
                  className="text-xs text-red-600 hover:underline cursor-pointer"
                >
                  ลบวิดีโอ
                </button>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <label className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold rounded-lg cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {videoUploadPct !== null
                    ? `กำลังอัปโหลด ${videoUploadPct}%`
                    : 'อัปโหลดไฟล์วิดีโอ'}
                </span>
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/x-msvideo,video/webm,video/*,.mp4,.m4v,.mov,.avi,.webm"
                  disabled={uploading || videoUploadPct !== null}
                  onChange={async (e) => {
                    const input = e.target;
                    const f = input.files?.[0];
                    if (!f) return;
                    setErrMsg('');
                    setVideoUploadPct(0);
                    try {
                      const up = await uploadAdminFileWithProgress(f, (pct) => setVideoUploadPct(pct));
                      setForm((prev) => ({ ...prev, videoUrl: up.url, videoType: 'upload' }));
                      setVideoLinkInput('');
                    } catch (err) {
                      setErrMsg(extractErrorMessage(err));
                    } finally {
                      setVideoUploadPct(null);
                      input.value = '';
                    }
                  }}
                  className="hidden"
                />
              </label>

              <div className="flex-1 flex gap-2">
                <input
                  type="url"
                  value={videoLinkInput}
                  onChange={(e) => setVideoLinkInput(e.target.value)}
                  placeholder="หรือวางลิงก์ YouTube / Facebook Video แล้วกดใช้ลิงก์"
                  className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = videoLinkInput.trim();
                    if (!clean || !isSafeUrl(clean)) {
                      setErrMsg('กรุณากรอก URL วิดีโอที่ขึ้นต้นด้วย http:// หรือ https://');
                      return;
                    }
                    const parsed = parseVideoEmbed(clean);
                    setForm((prev) => ({
                      ...prev,
                      videoUrl: clean,
                      videoType: parsed.kind === 'youtube' ? 'youtube' : parsed.kind === 'facebook' ? 'facebook' : 'upload',
                    }));
                  }}
                  className="px-3 py-2 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
                >
                  ใช้ลิงก์
                </button>
              </div>
            </div>

            {videoUploadPct !== null && (
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div className="h-full bg-[#C81E1E]" style={{ width: `${videoUploadPct}%` }} />
              </div>
            )}

            {form.videoUrl && isSafeUrl(form.videoUrl) && (
              <UniversalVideoPlayer url={form.videoUrl} title={form.title || 'วิดีโอประกอบข่าว'} />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1 text-sm">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isPinned}
                onChange={(e) => setForm({ ...form, isPinned: e.target.checked })}
              />
              <span className="font-semibold text-[#C81E1E]">ปักหมุดข่าวสำคัญ (แสดงอันดับแรก)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isPublished}
                onChange={(e) => setForm({ ...form, isPublished: e.target.checked })}
              />
              <span>เผยแพร่บนหน้าเว็บไซต์</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isApproved}
                onChange={(e) => setForm({ ...form, isApproved: e.target.checked })}
              />
              <span>อนุมัติข่าว</span>
            </label>
          </div>

          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs font-medium">
              {errMsg}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              disabled={saving || uploading || videoUploadPct !== null}
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || uploading || videoUploadPct !== null}
              className="px-5 py-2 bg-[#0B1F3A] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึกข่าว'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

/* =========================================================
 * 2. ACTIVITIES CRUD MANAGER
 * ========================================================= */
const ACT_CATEGORIES: ActivityCategory[] = [
  'ช่วยเหลือผู้ประสบอัคคีภัย',
  'โครงการใจถึงใจช่วยผู้ป่วยติดเตียงและยากไร้',
  'ช่วยเหลือผู้ประสบภัยหนาว',
  'มอบโลงศพประชาชนทั่วไปและผู้ยากไร้',
  'มอบโลงศพประจำปี ปีละ 2 ครั้ง',
  'สงเคราะห์เผาศพผู้ยากไร้',
  'อบรมกู้ชีพ-CPR',
  'ปฏิบัติการกู้ชีพ-กู้ภัย',
];

export const AdminActivitiesView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ActivityItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [multiUploadPct, setMultiUploadPct] = useState<number | null>(null);
  const [videoUploadPct, setVideoUploadPct] = useState<number | null>(null);
  const [videoLinkInput, setVideoLinkInput] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [form, setForm] = useState({
    title: '',
    description: '',
    category: 'ช่วยเหลือผู้ประสบอัคคีภัย' as ActivityCategory,
    eventDate: new Date().toISOString().slice(0, 10),
    eventTime: '',
    location: '',
    participantCount: 0,
    mapUrl: '',
    galleryUrls: [] as string[],
    videoUrls: [] as string[],
  });

  const openNew = () => {
    setEditing(null);
    setErrMsg('');
    setVideoLinkInput('');
    setForm({
      title: '',
      description: '',
      category: 'ช่วยเหลือผู้ประสบอัคคีภัย',
      eventDate: new Date().toISOString().slice(0, 10),
      eventTime: '09:00 - 16:00 น.',
      location: 'จังหวัดสมุทรปราการ',
      participantCount: 0,
      mapUrl: '',
      galleryUrls: [],
      videoUrls: [],
    });
    setModalOpen(true);
  };

  const openEdit = (a: ActivityItem) => {
    setEditing(a);
    setErrMsg('');
    setVideoLinkInput('');
    setForm({
      title: a.title,
      description: a.description,
      category: a.category,
      eventDate: a.eventDate,
      eventTime: a.eventTime || '',
      location: a.location,
      participantCount: a.participantCount,
      mapUrl: a.mapUrl,
      galleryUrls: a.galleryUrls,
      videoUrls: a.videoUrls || [],
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrMsg('');
    try {
      await upsertActivityTx(actor, form, editing?.id);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (a: ActivityItem) => {
    setErrMsg('');
    try {
      await deleteActivityTx(actor, a.id, a.title);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {errMsg && !modalOpen && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-5">
        <div>
          <h2 className="text-lg font-bold text-[#0B1F3A]">จัดการกิจกรรมมูลนิธิ ({state.activities.length} กิจกรรม)</h2>
          <p className="text-xs text-slate-500">
            เพิ่ม แก้ไข ลบ กิจกรรม แนบหลายรูปภาพ หลายวิดีโอ เวลากิจกรรม และพิกัด Google Maps
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#C81E1E] hover:bg-[#9B1C1C] text-white text-sm font-semibold rounded-lg cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>เพิ่มกิจกรรม</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {state.activities.map((a) => (
          <div key={a.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <ImageWithFallback
              src={a.galleryUrls[0]}
              alt={a.title}
              className="w-full h-44 object-cover"
            />
            <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
              <div>
                <p className="text-xs font-semibold text-[#C81E1E]">{a.category}</p>
                <h3 className="text-base font-bold text-slate-900 mt-0.5 line-clamp-2">{a.title}</h3>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {formatThaiDate(a.eventDate)}
                  {a.eventTime ? ` · ${a.eventTime}` : ''} · {a.galleryUrls.length} รูป
                  {a.videoUrls && a.videoUrls.length > 0 ? ` · ${a.videoUrls.length} วิดีโอ` : ''}
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => openEdit(a)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-md cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>แก้ไข</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(a)}
                  className="p-1.5 text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => {
          if (!saving && !uploading && videoUploadPct === null) {
            setModalOpen(false);
          }
        }}
        title={editing ? 'แก้ไขกิจกรรมมูลนิธิ' : 'เพิ่มกิจกรรมมูลนิธิ'}
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs font-medium">
              {errMsg}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่อกิจกรรม *</label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">หมวดหมู่กิจกรรม</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as ActivityCategory })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {ACT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">วันที่จัดกิจกรรม</label>
              <input
                type="date"
                value={form.eventDate}
                onChange={(e) => setForm({ ...form, eventDate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">เวลาจัดกิจกรรม</label>
              <input
                type="text"
                value={form.eventTime}
                onChange={(e) => setForm({ ...form, eventTime: e.target.value })}
                placeholder="เช่น 09:00 - 16:00 น."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">สถานที่</label>
              <input
                type="text"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">จำนวนผู้เข้าร่วม</label>
              <input
                type="number"
                min="0"
                value={form.participantCount}
                onChange={(e) => setForm({ ...form, participantCount: Number(e.target.value) || 0 })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ลิงก์ Google Maps สถานที่</label>
            <input
              type="url"
              value={form.mapUrl}
              onChange={(e) => setForm({ ...form, mapUrl: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">รายละเอียดกิจกรรม</label>
            <textarea
              rows={4}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              รูปภาพ Gallery ({form.galleryUrls.length}/30 รูป)
            </label>
            <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-lg cursor-pointer">
              <ImagePlus className="w-3.5 h-3.5" />
              <span>
                {multiUploadPct !== null
                  ? `กำลังอัปโหลดรูปภาพ ${multiUploadPct}%...`
                  : uploading
                  ? 'กำลังอัปโหลด...'
                  : 'อัปโหลดรูปภาพเพิ่ม (เลือกได้หลายรูป)'}
              </span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.jfif,.png,.webp"
                disabled={uploading}
                onChange={async (e) => {
                  const input = e.target;
                  const selected = Array.from(input.files || []);
                  if (!selected.length) return;
                  const slotsLeft = Math.max(0, 30 - form.galleryUrls.length);
                  if (slotsLeft === 0) {
                    setErrMsg('แนบรูปภาพกิจกรรมได้สูงสุด 30 รูป');
                    input.value = '';
                    return;
                  }
                  const files = selected.slice(0, slotsLeft);
                  if (selected.length > slotsLeft) {
                    setErrMsg(`เลือกเกินโควตา ระบบจะอัปโหลด ${slotsLeft} รูปแรกตามขีดจำกัดสูงสุด 30 รูป`);
                  } else {
                    setErrMsg('');
                  }
                  setUploading(true);
                  setMultiUploadPct(0);
                  try {
                    await uploadAdminMultipleFiles(
                      files,
                      (pct) => setMultiUploadPct(pct),
                      (uploaded) => {
                        setForm((prev) =>
                          prev.galleryUrls.length < 30
                            ? { ...prev, galleryUrls: [...prev.galleryUrls, uploaded.url] }
                            : prev
                        );
                      }
                    );
                  } catch (err) {
                    setErrMsg(extractErrorMessage(err));
                  } finally {
                    setUploading(false);
                    setMultiUploadPct(null);
                    input.value = '';
                  }
                }}
                className="hidden"
              />
            </label>
            {multiUploadPct !== null && (
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div className="h-full bg-[#C81E1E] transition-all duration-150" style={{ width: `${multiUploadPct}%` }} />
              </div>
            )}
            {form.galleryUrls.length > 0 && (
              <div className="grid grid-cols-4 gap-2 pt-2">
                {form.galleryUrls.map((url, idx) => (
                  <div key={`${url}-${idx}`} className="relative group">
                    <ImageWithFallback
                      src={url}
                      alt=""
                      className="w-full h-16 object-cover rounded border border-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          galleryUrls: prev.galleryUrls.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label="ลบรูปภาพ"
                      className="absolute top-1 right-1 bg-red-600 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Videos section */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <label className="block text-xs font-bold text-[#0B1F3A]">
              วิดีโอกิจกรรม ({form.videoUrls.length}/10 วิดีโอ)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <label className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold rounded-lg cursor-pointer shrink-0">
                <Video className="w-3.5 h-3.5 text-[#C81E1E]" />
                <span>
                  {videoUploadPct !== null ? `อัปโหลดวิดีโอ ${videoUploadPct}%` : 'อัปโหลดวิดีโอ'}
                </span>
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/x-msvideo,video/webm,video/*,.mp4,.m4v,.mov,.avi,.webm"
                  disabled={uploading || videoUploadPct !== null || form.videoUrls.length >= 10}
                  onChange={async (e) => {
                    const input = e.target;
                    const f = input.files?.[0];
                    if (!f) return;
                    if (form.videoUrls.length >= 10) {
                      setErrMsg('แนบวิดีโอกิจกรรมได้สูงสุด 10 วิดีโอ');
                      input.value = '';
                      return;
                    }
                    setErrMsg('');
                    setVideoUploadPct(0);
                    try {
                      const up = await uploadAdminFileWithProgress(f, (pct) => setVideoUploadPct(pct));
                      setForm((prev) =>
                        prev.videoUrls.length < 10
                          ? { ...prev, videoUrls: [...prev.videoUrls, up.url] }
                          : prev
                      );
                    } catch (err) {
                      setErrMsg(extractErrorMessage(err));
                    } finally {
                      setVideoUploadPct(null);
                      input.value = '';
                    }
                  }}
                  className="hidden"
                />
              </label>

              <div className="flex-1 flex gap-2">
                <input
                  type="url"
                  value={videoLinkInput}
                  onChange={(e) => setVideoLinkInput(e.target.value)}
                  placeholder="หรือวางลิงก์ YouTube / Facebook Video แล้วกดเพิ่ม"
                  className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = videoLinkInput.trim();
                    if (!clean || !isSafeUrl(clean)) {
                      setErrMsg('กรุณากรอก URL วิดีโอที่ถูกต้อง');
                      return;
                    }
                    setForm((prev) => ({ ...prev, videoUrls: [...prev.videoUrls, clean] }));
                    setVideoLinkInput('');
                  }}
                  className="px-3 py-2 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
                >
                  เพิ่มลิงก์
                </button>
              </div>
            </div>

            {videoUploadPct !== null && (
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div className="h-full bg-[#C81E1E]" style={{ width: `${videoUploadPct}%` }} />
              </div>
            )}

            {form.videoUrls.length > 0 && (
              <div className="space-y-1.5">
                {form.videoUrls.map((vUrl, idx) => (
                  <div
                    key={`${vUrl}-${idx}`}
                    className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs"
                  >
                    <span className="truncate font-mono text-slate-700">{vUrl}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          videoUrls: prev.videoUrls.filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-red-600 hover:underline shrink-0 cursor-pointer"
                    >
                      ลบ
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs font-medium">
              {errMsg}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              disabled={saving || uploading || videoUploadPct !== null}
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || uploading || videoUploadPct !== null}
              className="px-5 py-2 bg-[#0B1F3A] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึกกิจกรรม'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

/* =========================================================
 * 3. ANNUAL EVENTS CRUD MANAGER
 * ========================================================= */
export const AdminAnnualEventsView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AnnualEvent | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [form, setForm] = useState({
    title: '',
    description: '',
    eventDate: new Date().toISOString().slice(0, 10),
    endDate: '',
    location: '',
    isPinned: false,
    imageUrl: '',
    pdfUrl: '',
  });

  const openNew = () => {
    setEditing(null);
    setErrMsg('');
    setForm({
      title: '',
      description: '',
      eventDate: new Date().toISOString().slice(0, 10),
      endDate: '',
      location: 'สำนักงานใหญ่มูลนิธิร่วมกุศลสมุทรปราการ',
      isPinned: false,
      imageUrl: '',
      pdfUrl: '',
    });
    setModalOpen(true);
  };

  const openEdit = (evt: AnnualEvent) => {
    setEditing(evt);
    setErrMsg('');
    setForm({
      title: evt.title,
      description: evt.description,
      eventDate: evt.eventDate,
      endDate: evt.endDate,
      location: evt.location,
      isPinned: evt.isPinned,
      imageUrl: evt.imageUrl,
      pdfUrl: evt.pdfUrl,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrMsg('');
    try {
      await upsertAnnualEventTx(actor, form, editing?.id);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (evt: AnnualEvent) => {
    setErrMsg('');
    try {
      await deleteAnnualEventTx(actor, evt.id, evt.title);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {errMsg && !modalOpen && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-5">
        <div>
          <h2 className="text-lg font-bold text-[#0B1F3A]">จัดการปฏิทินงานประจำปี ({state.annualEvents.length} รายการ)</h2>
          <p className="text-xs text-slate-500">
            เพิ่ม แก้ไข ปักหมุดกิจกรรมสำคัญ แนบรูปภาพ และแนบไฟล์ PDF ลงบนปฏิทิน
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#C81E1E] hover:bg-[#9B1C1C] text-white text-sm font-semibold rounded-lg cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>เพิ่มงานประจำปี</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {state.annualEvents.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            ยังไม่มีงานประจำปีในปฏิทิน คลิก &ldquo;เพิ่มงานประจำปี&rdquo; เพื่อเริ่มต้น
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">วันที่</th>
                  <th className="px-4 py-3">ชื่องานประจำปี</th>
                  <th className="px-4 py-3">สถานที่</th>
                  <th className="px-4 py-3">ปักหมุด</th>
                  <th className="px-4 py-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.annualEvents.map((evt) => (
                  <tr key={evt.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 tabular-nums text-xs">{formatThaiDate(evt.eventDate)}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{evt.title}</td>
                    <td className="px-4 py-3 text-slate-600">{evt.location}</td>
                    <td className="px-4 py-3">
                      {evt.isPinned && <Pin className="w-4 h-4 text-[#C81E1E]" />}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(evt)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-md cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>แก้ไข</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(evt)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'แก้ไขงานประจำปี' : 'เพิ่มงานประจำปี'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
              {errMsg}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่องานประจำปี *</label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">วันที่จัดงาน *</label>
              <input
                type="date"
                required
                value={form.eventDate}
                onChange={(e) => setForm({ ...form, eventDate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">สถานที่</label>
              <input
                type="text"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">รายละเอียด</label>
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploading ? 'กำลังอัปโหลด...' : form.imageUrl ? 'เปลี่ยนรูปภาพ' : 'แนบรูปภาพ'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.jfif,.png,.webp"
                    disabled={uploading}
                    onChange={async (e) => {
                      const input = e.target;
                      const f = input.files?.[0];
                      if (!f) return;
                      setUploading(true);
                      setErrMsg('');
                      try {
                        const r = await uploadAdminFile(f);
                        setForm((prev) => ({ ...prev, imageUrl: r.url }));
                      } catch (err) {
                        setErrMsg(extractErrorMessage(err));
                      } finally {
                        setUploading(false);
                        input.value = '';
                      }
                    }}
                    className="hidden"
                  />
                </label>
                {form.imageUrl && (
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, imageUrl: '' }))}
                    className="text-xs text-red-600 hover:underline cursor-pointer"
                  >
                    ลบรูป
                  </button>
                )}
              </div>
              {form.imageUrl && (
                <ImageWithFallback
                  src={form.imageUrl}
                  alt="ภาพประกอบงานประจำปี"
                  className="w-28 h-20 rounded-lg object-cover border border-slate-200"
                />
              )}
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded-lg cursor-pointer">
                  <FileText className="w-3.5 h-3.5" />
                  <span>{uploading ? 'กำลังอัปโหลด...' : form.pdfUrl ? 'เปลี่ยนไฟล์ PDF' : 'แนบไฟล์ PDF'}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    disabled={uploading}
                    onChange={async (e) => {
                      const input = e.target;
                      const f = input.files?.[0];
                      if (!f) return;
                      setUploading(true);
                      setErrMsg('');
                      try {
                        const r = await uploadAdminFile(f);
                        setForm((prev) => ({ ...prev, pdfUrl: r.url }));
                      } catch (err) {
                        setErrMsg(extractErrorMessage(err));
                      } finally {
                        setUploading(false);
                        input.value = '';
                      }
                    }}
                    className="hidden"
                  />
                </label>
                {form.pdfUrl && (
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, pdfUrl: '' }))}
                    className="text-xs text-red-600 hover:underline cursor-pointer"
                  >
                    ลบ PDF
                  </button>
                )}
              </div>
              {form.pdfUrl && (
                <p className="text-xs text-emerald-700 truncate">แนบแล้ว: {form.pdfUrl}</p>
              )}
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={form.isPinned}
              onChange={(e) => setForm({ ...form, isPinned: e.target.checked })}
            />
            <span>ปักหมุดกิจกรรมสำคัญไว้ด้านบน</span>
          </label>
          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs font-medium">
              {errMsg}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              disabled={saving || uploading}
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || uploading}
              className="px-5 py-2 bg-[#0B1F3A] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึกงานประจำปี'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

/* =========================================================
 * 4. DONATIONS CRUD & RECEIPTS MANAGER
 * ========================================================= */
export const AdminDonationsView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DonationRecord | null>(null);
  const [slipPreview, setSlipPreview] = useState<string | null>(null);
  const [receiptDonation, setReceiptDonation] = useState<DonationRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [form, setForm] = useState({
    donorName: '',
    amount: 0,
    purpose: 'รถพยาบาล' as DonationPurpose,
    channel: 'โอนธนาคารกสิกรไทย' as DonationChannel,
    donatedAt: new Date().toISOString().slice(0, 10),
    status: 'verified' as 'pending' | 'verified' | 'rejected',
    note: '',
  });

  const openNew = () => {
    setEditing(null);
    setErrMsg('');
    setForm({
      donorName: '',
      amount: 500,
      purpose: 'รถพยาบาล',
      channel: 'โอนธนาคารกสิกรไทย',
      donatedAt: new Date().toISOString().slice(0, 10),
      status: 'verified',
      note: '',
    });
    setModalOpen(true);
  };

  const openEdit = (d: DonationRecord) => {
    setEditing(d);
    setErrMsg('');
    setForm({
      donorName: d.donorName,
      amount: d.amount,
      purpose: d.purpose,
      channel: d.channel,
      donatedAt: d.donatedAt,
      status: d.status,
      note: d.note,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrMsg('');
    try {
      await upsertDonationTx(actor, form, editing);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (d: DonationRecord, status: 'verified' | 'rejected') => {
    setErrMsg('');
    try {
      await upsertDonationTx(actor, { status }, d);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  const handleDelete = async (d: DonationRecord) => {
    setErrMsg('');
    try {
      await deleteDonationTx(actor, d.id, d.receiptNo);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {errMsg && !modalOpen && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-5">
        <div>
          <h2 className="text-lg font-bold text-[#0B1F3A]">จัดการรายการบริจาคและออกใบเสร็จ ({state.donations.length} รายการ)</h2>
          <p className="text-xs text-slate-500">
            ตรวจสอบสลิปการโอน อนุมัติยอดบริจาค เพิ่ม/แก้ไขรายการ และพิมพ์ใบเสร็จ PDF
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#C81E1E] hover:bg-[#9B1C1C] text-white text-sm font-semibold rounded-lg cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>บันทึกรายการบริจาค</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {state.donations.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            ยังไม่มีรายการบริจาคในระบบ
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">เลขที่ใบเสร็จ</th>
                  <th className="px-4 py-3">ผู้บริจาค</th>
                  <th className="px-4 py-3">จำนวนเงิน</th>
                  <th className="px-4 py-3">สลิป</th>
                  <th className="px-4 py-3">สถานะ</th>
                  <th className="px-4 py-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.donations.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{d.receiptNo}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{d.donorName}</div>
                      <div className="text-xs text-slate-500">{d.purpose} · {d.channel}</div>
                    </td>
                    <td className="px-4 py-3 font-bold text-[#C81E1E] tabular-nums">
                      {formatCurrency(d.amount)} บาท
                    </td>
                    <td className="px-4 py-3">
                      {d.slipUrl && isSafeUrl(d.slipUrl) ? (
                        <button
                          type="button"
                          onClick={() => setSlipPreview(d.slipUrl)}
                          className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          ดูสลิป
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-semibold ${
                          d.status === 'verified'
                            ? 'text-emerald-700'
                            : d.status === 'rejected'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {d.status === 'verified' ? 'ตรวจสอบแล้ว' : d.status === 'rejected' ? 'ปฏิเสธ' : 'รอตรวจสอบ'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {d.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setStatus(d, 'verified')}
                              className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                              title="ยืนยันยอด"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setStatus(d, 'rejected')}
                              className="p-1.5 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                              title="ปฏิเสธ"
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setReceiptDonation(d)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>ใบเสร็จ</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(d)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>แก้ไข</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(d)}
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

      <Modal open={Boolean(slipPreview)} onClose={() => setSlipPreview(null)} title="หลักฐานการโอนเงิน">
        {slipPreview && (
          <ImageWithFallback src={slipPreview} alt="สลิปโอนเงิน" className="w-full max-h-[70vh] object-contain" />
        )}
      </Modal>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'แก้ไขรายการบริจาค' : 'บันทึกรายการบริจาค'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
              {errMsg}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่อผู้บริจาค *</label>
            <input
              type="text"
              required
              value={form.donorName}
              onChange={(e) => setForm({ ...form, donorName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">จำนวนเงิน (บาท) *</label>
              <input
                type="number"
                required
                min="1"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: Number(e.target.value) || 0 })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">วันที่บริจาค</label>
              <input
                type="date"
                value={form.donatedAt}
                onChange={(e) => setForm({ ...form, donatedAt: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">วัตถุประสงค์</label>
              <select
                value={form.purpose}
                onChange={(e) => setForm({ ...form, purpose: e.target.value as DonationPurpose })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="รถพยาบาล">รถพยาบาล</option>
                <option value="อุปกรณ์การแพทย์">อุปกรณ์การแพทย์</option>
                <option value="ช่วยเหลือผู้ประสบภัย">ช่วยเหลือผู้ประสบภัย</option>
                <option value="ทุนฝึกอบรมกู้ชีพ">ทุนฝึกอบรมกู้ชีพ</option>
                <option value="ทั่วไป">ทั่วไป</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ช่องทาง</label>
              <select
                value={form.channel}
                onChange={(e) => setForm({ ...form, channel: e.target.value as DonationChannel })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="QR e-Donation">QR e-Donation</option>
                <option value="QR พร้อมเพย์">QR พร้อมเพย์</option>
                <option value="โอนธนาคารกสิกรไทย">โอนธนาคารกสิกรไทย</option>
                <option value="เงินสด">เงินสด</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">สถานะ</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as any })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="verified">ตรวจสอบแล้ว</option>
                <option value="pending">รอตรวจสอบ</option>
                <option value="rejected">ปฏิเสธ</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">หมายเหตุ</label>
            <textarea
              rows={2}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-[#0B1F3A] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึกรายการ'}
            </button>
          </div>
        </form>
      </Modal>

      <ReceiptModal
        donation={receiptDonation}
        settings={state.settings}
        onClose={() => setReceiptDonation(null)}
      />
    </div>
  );
};

/* =========================================================
 * 5. GALLERY DRAG-AND-DROP UPLOAD & MANAGER
 * ========================================================= */
const GAL_CATEGORIES: GalleryCategory[] = [
  'งานกู้ชีพ',
  'กู้ภัย',
  'อบรม',
  'งานประจำปี',
  'ช่วยเหลือประชาชน',
  'ผู้บริจาค',
];

interface StagedImageItem {
  localId: string;
  file: File;
  previewUrl: string;
  title: string;
  description: string;
  category: GalleryCategory;
  eventDate: string;
  albumId: string;
  allowDownload: boolean;
  isCover: boolean;
  progress: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
}

export const AdminGalleryView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [uploadCat, setUploadCat] = useState<GalleryCategory>('ช่วยเหลือประชาชน');
  const [uploadAlbumId, setUploadAlbumId] = useState<string>('');
  const [uploadEventDate, setUploadEventDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [dragging, setDragging] = useState(false);
  const [stagedItems, setStagedItems] = useState<StagedImageItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [overallPct, setOverallPct] = useState(0);
  const [errMsg, setErrMsg] = useState('');

  // Filters for existing gallery
  const [filterAlbumId, setFilterAlbumId] = useState('ทั้งหมด');
  const [filterCat, setFilterCat] = useState<'ทั้งหมด' | GalleryCategory>('ทั้งหมด');

  // Edit photo modal
  const [editing, setEditing] = useState<GalleryItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCat, setEditCat] = useState<GalleryCategory>('ช่วยเหลือประชาชน');
  const [editDesc, setEditDesc] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editAlbumId, setEditAlbumId] = useState('');
  const [editAllowDownload, setEditAllowDownload] = useState(true);
  const [saving, setSaving] = useState(false);

  // Album create/edit modal
  const [albumModalOpen, setAlbumModalOpen] = useState(false);
  const [editingAlbum, setEditingAlbum] = useState<PhotoAlbum | null>(null);
  const [albumForm, setAlbumForm] = useState({
    title: '',
    description: '',
    category: 'ช่วยเหลือประชาชน' as GalleryCategory,
    eventDate: new Date().toISOString().slice(0, 10),
    allowDownload: true,
  });

  const stagedUrlsRef = React.useRef<Set<string>>(new Set());

  useEffect(() => {
    const urls = stagedUrlsRef.current;
    return () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
      urls.clear();
    };
  }, []);

  const queueFilesForPreview = (files: File[]) => {
    setErrMsg('');
    const valid: StagedImageItem[] = [];
    for (const file of files) {
      const cleanMime = (file.type || '').trim().toLowerCase().split(';')[0];
      const isSupportedImg =
        /\.(jpg|jpeg|jfif|png|webp)$/i.test(file.name) ||
        (cleanMime.startsWith('image/') && !cleanMime.includes('svg'));
      if (!isSupportedImg) {
        setErrMsg('ข้ามไฟล์ที่ไม่ใช่รูปภาพ JPG, JPEG, PNG หรือ WEBP');
        continue;
      }
      if (file.size <= 0) {
        setErrMsg(`ไฟล์ ${file.name} ว่างเปล่าหรือไม่สามารถอ่านข้อมูลได้`);
        continue;
      }
      if (file.size > 100 * 1024 * 1024) {
        setErrMsg(`ไฟล์ ${file.name} มีขนาดเกิน 100MB`);
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      stagedUrlsRef.current.add(previewUrl);
      valid.push({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl,
        title: file.name.replace(/\.[^.]+$/, '') || 'ภาพกิจกรรมมูลนิธิ',
        description: '',
        category: uploadCat,
        eventDate: uploadEventDate,
        albumId: uploadAlbumId,
        allowDownload: true,
        isCover: false,
        progress: 0,
        status: 'pending',
      });
    }
    if (valid.length > 0) {
      setStagedItems((prev) => [...prev, ...valid]);
    }
  };

  const removeStagedItem = (localId: string) => {
    setStagedItems((prev) => {
      const target = prev.find((x) => x.localId === localId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        stagedUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((x) => x.localId !== localId);
    });
  };

  const clearStagedQueue = () => {
    for (const s of stagedItems) {
      URL.revokeObjectURL(s.previewUrl);
      stagedUrlsRef.current.delete(s.previewUrl);
    }
    setStagedItems([]);
  };

  const handleUploadStaged = async () => {
    if (stagedItems.length === 0) return;
    setUploading(true);
    setOverallPct(0);
    setErrMsg('');
    const succeededRows: GalleryBatchUploadRow[] = [];
    const succeededIds = new Set<string>();
    const failures: string[] = [];

    try {
      for (let i = 0; i < stagedItems.length; i++) {
        const item = stagedItems[i];
        setStagedItems((prev) =>
          prev.map((x) =>
            x.localId === item.localId ? { ...x, status: 'uploading', error: undefined, progress: 0 } : x
          )
        );
        try {
          let thumbnailUrl = '';
          let resolution = '';

          try {
            const thumbMeta = await generateImageThumbnailFile(item.file, 480);
            if (thumbMeta) {
              resolution = thumbMeta.resolution;
              const upThumb = await uploadAdminFile(thumbMeta.thumbFile);
              thumbnailUrl = upThumb.url;
            }
          } catch {
            // Non-fatal: fallback to main uploaded image URL
          }

          const upMain = await uploadAdminFileWithProgress(item.file, (pct) => {
            setStagedItems((prev) =>
              prev.map((x) => (x.localId === item.localId ? { ...x, progress: pct } : x))
            );
            const totalPct = Math.round(((i + pct / 100) / stagedItems.length) * 100);
            setOverallPct(totalPct);
          });

          succeededRows.push({
            title: item.title,
            description: item.description,
            category: item.category,
            eventDate: item.eventDate,
            albumId: item.albumId,
            allowDownload: item.allowDownload,
            isCover: item.isCover,
            imageUrl: upMain.url,
            thumbnailUrl: thumbnailUrl || upMain.url,
            fileSize: upMain.size || item.file.size,
            fileName: upMain.filename || item.file.name,
            mimeType: upMain.mimeType || item.file.type,
            resolution,
          });
          succeededIds.add(item.localId);
          setStagedItems((prev) =>
            prev.map((x) => (x.localId === item.localId ? { ...x, status: 'done', progress: 100 } : x))
          );
        } catch (itemErr) {
          const reason = extractErrorMessage(itemErr);
          failures.push(`${item.file.name}: ${reason}`);
          setStagedItems((prev) =>
            prev.map((x) =>
              x.localId === item.localId ? { ...x, status: 'error', error: reason } : x
            )
          );
        }
      }

      if (succeededRows.length > 0) {
        const firstAlbumId = succeededRows.find((r) => r.albumId)?.albumId;
        const targetAlbum = firstAlbumId
          ? state.photoAlbums.find((a) => a.id === firstAlbumId) || null
          : null;

        await addGalleryItemsTx(actor, succeededRows, targetAlbum);

        // Remove saved items from queue cleanly; keep only failed items for one-click retry
        setStagedItems((prev) => {
          const remaining: StagedImageItem[] = [];
          for (const item of prev) {
            if (succeededIds.has(item.localId)) {
              URL.revokeObjectURL(item.previewUrl);
              stagedUrlsRef.current.delete(item.previewUrl);
            } else {
              remaining.push(item);
            }
          }
          return remaining;
        });

        await onRefresh();
      }

      setOverallPct(100);
      if (failures.length > 0) {
        setErrMsg(
          succeededRows.length > 0
            ? `บันทึกสำเร็จแล้ว ${succeededRows.length} รูป แต่มี ${failures.length} รูปที่ไม่สำเร็จ กรุณากดอัปโหลดใหม่อีกครั้ง`
            : failures[0]
        );
      }
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setErrMsg('');
    try {
      await updateGalleryItemTx(actor, editing, {
        title: editTitle,
        category: editCat,
        imageUrl: editing.imageUrl,
        description: editDesc,
        eventDate: editDate,
        albumId: editAlbumId,
        allowDownload: editAllowDownload,
      });
      setEditing(null);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSetAlbumCover = async (g: GalleryItem) => {
    if (!g.albumId) return;
    const alb = state.photoAlbums.find((a) => a.id === g.albumId);
    if (!alb) return;
    setErrMsg('');
    try {
      const albumPhotos = state.gallery.filter((x) => x.albumId === alb.id);
      await setAlbumCoverTx(actor, alb, g, albumPhotos);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  const handleDelete = async (g: GalleryItem) => {
    setErrMsg('');
    try {
      await deleteGalleryItemTx(actor, g.id, g.mediaFileId);
      await deleteServerMediaFile(g.imageUrl);
      if (g.thumbnailUrl && g.thumbnailUrl !== g.imageUrl) {
        await deleteServerMediaFile(g.thumbnailUrl);
      }
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  const handleSaveAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrMsg('');
    try {
      const saved = await upsertPhotoAlbumTx(actor, albumForm, editingAlbum);
      if (!editingAlbum) setUploadAlbumId(saved.id);
      setAlbumModalOpen(false);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAlbum = async (alb: PhotoAlbum) => {
    setErrMsg('');
    try {
      await deletePhotoAlbumTx(actor, alb.id, alb.title);
      if (filterAlbumId === alb.id) setFilterAlbumId('ทั้งหมด');
      if (uploadAlbumId === alb.id) setUploadAlbumId('');
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  const filteredGallery = useMemo(() => {
    return state.gallery.filter((g) => {
      if (filterAlbumId !== 'ทั้งหมด' && g.albumId !== filterAlbumId) return false;
      if (filterCat !== 'ทั้งหมด' && g.category !== filterCat) return false;
      return true;
    });
  }, [state.gallery, filterAlbumId, filterCat]);

  return (
    <div className="space-y-6">
      {errMsg && !editing && !albumModalOpen && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}

      {/* Photo Albums Manager */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#0B1F3A]">
              จัดการอัลบั้มรูปภาพ ({state.photoAlbums.length} อัลบั้ม)
            </h2>
            <p className="text-xs text-slate-500">
              สร้างอัลบั้มกิจกรรม กำหนดภาพปกอัลบั้ม และสิทธิ์ดาวน์โหลดรูปภาพ
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditingAlbum(null);
              setAlbumForm({
                title: '',
                description: '',
                category: 'ช่วยเหลือประชาชน',
                eventDate: new Date().toISOString().slice(0, 10),
                allowDownload: true,
              });
              setAlbumModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#122D52] text-white text-xs sm:text-sm font-semibold rounded-lg cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            <span>สร้างอัลบั้มใหม่</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {state.photoAlbums.map((alb) => {
            const count = state.gallery.filter((g) => g.albumId === alb.id).length;
            return (
              <div
                key={alb.id}
                className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/50 flex flex-col"
              >
                <div className="flex items-center gap-3 p-3.5">
                  <ImageWithFallback
                    src={alb.coverImageUrl}
                    alt={alb.title}
                    className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#C81E1E]">{alb.category}</p>
                    <h3 className="text-sm font-bold text-slate-900 truncate">{alb.title}</h3>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                      {count} รูป · {formatThaiDate(alb.eventDate)}
                    </p>
                  </div>
                </div>
                <div className="px-3.5 py-2 border-t border-slate-200 bg-white flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    {alb.allowDownload ? (
                      <>
                        <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                        <span>ดาวน์โหลดได้</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5 text-slate-400" />
                        <span>ห้ามดาวน์โหลด</span>
                      </>
                    )}
                  </span>
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAlbum(alb);
                        setAlbumForm({
                          title: alb.title,
                          description: alb.description,
                          category: alb.category,
                          eventDate: alb.eventDate,
                          allowDownload: alb.allowDownload,
                        });
                        setAlbumModalOpen(true);
                      }}
                      className="text-[#0B1F3A] font-semibold hover:underline cursor-pointer"
                    >
                      แก้ไข
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAlbum(alb)}
                      className="text-red-600 hover:underline cursor-pointer"
                    >
                      ลบ
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Multi-Image Upload + Pre-save Preview Queue */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#0B1F3A]">
              อัปโหลดรูปภาพเข้าคลังภาพ (พร้อมพรีวิวก่อนบันทึก)
            </h2>
            <p className="text-xs text-slate-500">
              รองรับ JPG, JPEG, PNG, WEBP อัปโหลดหลายไฟล์พร้อมกัน พร้อมสร้าง Thumbnail อัตโนมัติ
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={uploadAlbumId}
              onChange={(e) => setUploadAlbumId(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-lg text-xs sm:text-sm bg-white"
            >
              <option value="">ไม่ระบุอัลบั้ม</option>
              {state.photoAlbums.map((a) => (
                <option key={a.id} value={a.id}>
                  อัลบั้ม: {a.title}
                </option>
              ))}
            </select>
            <select
              value={uploadCat}
              onChange={(e) => setUploadCat(e.target.value as GalleryCategory)}
              className="px-3 py-2 border border-slate-300 rounded-lg text-xs sm:text-sm bg-white"
            >
              {GAL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  หมวดหมู่: {c}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={uploadEventDate}
              onChange={(e) => setUploadEventDate(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-lg text-xs sm:text-sm bg-white"
            />
          </div>
        </div>

        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            queueFilesForPreview(Array.from(e.dataTransfer.files));
          }}
          className={`flex flex-col items-center justify-center p-8 border-2 border-dashed rounded-xl cursor-pointer transition-colors ${
            dragging ? 'border-[#C81E1E] bg-red-50/40' : 'border-slate-300 bg-slate-50 hover:border-[#0B1F3A]'
          }`}
        >
          <Upload className="w-7 h-7 text-[#0B1F3A] mb-2" />
          <p className="text-sm font-semibold text-slate-800">
            ลากไฟล์รูปภาพหลายไฟล์มาวางที่นี่ หรือคลิกเพื่อเลือกรูปภาพ (แสดงตัวอย่างก่อนบันทึก)
          </p>
          <p className="text-xs text-slate-500 mt-1">
            รองรับ JPG, JPEG, PNG, WEBP สูงสุด 100MB ต่อไฟล์ · สร้าง Thumbnail อัตโนมัติ
          </p>
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.jfif,.png,.webp"
            disabled={uploading}
            onChange={(e) => {
              const input = e.target;
              queueFilesForPreview(Array.from(input.files || []));
              input.value = '';
            }}
            className="hidden"
          />
        </label>

        {errMsg && !editing && !albumModalOpen && (
          <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
            {errMsg}
          </div>
        )}

        {/* Staged Preview Queue */}
        {stagedItems.length > 0 && (
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-bold text-[#0B1F3A]">
                รูปภาพรอการบันทึก ({stagedItems.length} รูป) — แก้ไขรายละเอียดก่อนอัปโหลดได้
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={clearStagedQueue}
                  className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  ล้างคิว
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={handleUploadStaged}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#C81E1E] hover:bg-[#9B1C1C] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold rounded-lg cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>
                    {uploading
                      ? `กำลังอัปโหลด ${overallPct}%...`
                      : `อัปโหลดและบันทึกทั้งหมด (${stagedItems.length} รูป)`}
                  </span>
                </button>
              </div>
            </div>

            {uploading && (
              <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#C81E1E] transition-all duration-150"
                  style={{ width: `${overallPct}%` }}
                />
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {stagedItems.map((s) => (
                <div
                  key={s.localId}
                  className={`bg-white border rounded-xl p-3.5 flex gap-3.5 items-start ${
                    s.status === 'error' ? 'border-red-300 bg-red-50/30' : 'border-slate-200'
                  }`}
                >
                  <div className="w-24 shrink-0 space-y-1.5">
                    <img
                      src={s.previewUrl}
                      alt={s.title}
                      className="w-24 h-24 object-cover rounded-lg border border-slate-200"
                    />
                    <p className="text-[11px] text-slate-500 tabular-nums text-center">
                      {formatFileSize(s.file.size)}
                    </p>
                    {uploading && (
                      <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div className="h-full bg-emerald-600" style={{ width: `${s.progress}%` }} />
                      </div>
                    )}
                    {s.status === 'error' && s.error && (
                      <p className="text-[11px] text-red-700 leading-tight break-words">{s.error}</p>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-2">
                    <input
                      type="text"
                      value={s.title}
                      disabled={uploading}
                      onChange={(e) =>
                        setStagedItems((prev) =>
                          prev.map((x) => (x.localId === s.localId ? { ...x, title: e.target.value } : x))
                        )
                      }
                      placeholder="ชื่อรูปภาพ"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs font-semibold"
                    />
                    <input
                      type="text"
                      value={s.description}
                      disabled={uploading}
                      onChange={(e) =>
                        setStagedItems((prev) =>
                          prev.map((x) =>
                            x.localId === s.localId ? { ...x, description: e.target.value } : x
                          )
                        )
                      }
                      placeholder="คำอธิบายภาพ (ไม่บังคับ)"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={s.category}
                        disabled={uploading}
                        onChange={(e) =>
                          setStagedItems((prev) =>
                            prev.map((x) =>
                              x.localId === s.localId
                                ? { ...x, category: e.target.value as GalleryCategory }
                                : x
                            )
                          )
                        }
                        className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                      >
                        {GAL_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={s.eventDate}
                        disabled={uploading}
                        onChange={(e) =>
                          setStagedItems((prev) =>
                            prev.map((x) =>
                              x.localId === s.localId ? { ...x, eventDate: e.target.value } : x
                            )
                          )
                        }
                        className="px-2 py-1 border border-slate-300 rounded text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      <div className="flex items-center gap-3">
                        {s.albumId && (
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={s.isCover}
                              disabled={uploading}
                              onChange={(e) =>
                                setStagedItems((prev) =>
                                  prev.map((x) =>
                                    x.localId === s.localId ? { ...x, isCover: e.target.checked } : x
                                  )
                                )
                              }
                            />
                            <span>ปกอัลบั้ม</span>
                          </label>
                        )}
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={s.allowDownload}
                            disabled={uploading}
                            onChange={(e) =>
                              setStagedItems((prev) =>
                                prev.map((x) =>
                                  x.localId === s.localId
                                    ? { ...x, allowDownload: e.target.checked }
                                    : x
                                )
                              )
                            }
                          />
                          <span>ดาวน์โหลดได้</span>
                        </label>
                      </div>
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => removeStagedItem(s.localId)}
                        className="text-red-600 hover:underline cursor-pointer"
                      >
                        นำออก
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Filter & Existing Gallery Grid */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4">
        <p className="text-sm font-bold text-[#0B1F3A]">
          รูปภาพทั้งหมด ({filteredGallery.length} จาก {state.gallery.length} ภาพ)
        </p>
        <div className="flex flex-wrap gap-2">
          <select
            value={filterAlbumId}
            onChange={(e) => setFilterAlbumId(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="ทั้งหมด">ทุกอัลบั้ม</option>
            {state.photoAlbums.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
          <select
            value={filterCat}
            onChange={(e) => setFilterCat(e.target.value as 'ทั้งหมด' | GalleryCategory)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="ทั้งหมด">ทุกหมวดหมู่</option>
            {GAL_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
        {filteredGallery.map((g) => {
          const alb = g.albumId ? state.photoAlbums.find((a) => a.id === g.albumId) : null;
          return (
            <div key={g.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="relative">
                <ImageWithFallback
                  src={g.thumbnailUrl || g.imageUrl}
                  alt={g.title}
                  className="w-full h-44 object-cover"
                />
                {g.isCover && (
                  <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 bg-[#0B1F3A]/90 text-white text-[11px] font-semibold rounded">
                    <Star className="w-3 h-3 text-amber-400" />
                    <span>ปกอัลบั้ม</span>
                  </span>
                )}
              </div>
              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div>
                  <p className="text-xs font-semibold text-[#C81E1E]">
                    {g.category}
                    {alb ? ` · ${alb.title}` : ''}
                  </p>
                  <p className="text-sm font-semibold text-slate-900 line-clamp-2 mt-0.5">{g.title}</p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {formatThaiDate(g.eventDate || g.uploadedAt)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-100">
                  {alb && !g.isCover ? (
                    <button
                      type="button"
                      onClick={() => handleSetAlbumCover(g)}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold rounded cursor-pointer"
                      title="ตั้งเป็นภาพปกอัลบั้ม"
                    >
                      <Star className="w-3 h-3" />
                      <span>ตั้งปก</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      {g.allowDownload === false ? 'ห้ามโหลด' : 'โหลดได้'}
                    </span>
                  )}
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(g);
                        setEditTitle(g.title);
                        setEditCat(g.category);
                        setEditDesc(g.description || '');
                        setEditDate(g.eventDate || g.uploadedAt);
                        setEditAlbumId(g.albumId || '');
                        setEditAllowDownload(g.allowDownload ?? true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>แก้ไข</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(g)}
                      className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Edit Photo Modal */}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="แก้ไขข้อมูลรูปภาพ">
        <form onSubmit={saveEdit} className="space-y-4">
          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
              {errMsg}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่อรูปภาพ *</label>
            <input
              type="text"
              required
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">คำอธิบายภาพ</label>
            <textarea
              rows={2}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">หมวดหมู่</label>
              <select
                value={editCat}
                onChange={(e) => setEditCat(e.target.value as GalleryCategory)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {GAL_CATEGORIES.map((c) => (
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
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">อัลบั้มรูปภาพ</label>
            <select
              value={editAlbumId}
              onChange={(e) => setEditAlbumId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="">ไม่ระบุอัลบั้ม</option>
              {state.photoAlbums.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </div>
          <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={editAllowDownload}
              onChange={(e) => setEditAllowDownload(e.target.checked)}
            />
            <span>อนุญาตให้ผู้เข้าชมดาวน์โหลดภาพนี้</span>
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
              {saving ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create / Edit Album Modal */}
      <Modal
        open={albumModalOpen}
        onClose={() => setAlbumModalOpen(false)}
        title={editingAlbum ? 'แก้ไขอัลบั้มรูปภาพ' : 'สร้างอัลบั้มรูปภาพใหม่'}
      >
        <form onSubmit={handleSaveAlbum} className="space-y-4">
          {errMsg && (
            <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
              {errMsg}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่ออัลบั้ม *</label>
            <input
              type="text"
              required
              value={albumForm.title}
              onChange={(e) => setAlbumForm({ ...albumForm, title: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">หมวดหมู่</label>
              <select
                value={albumForm.category}
                onChange={(e) =>
                  setAlbumForm({ ...albumForm, category: e.target.value as GalleryCategory })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {GAL_CATEGORIES.map((c) => (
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
                value={albumForm.eventDate}
                onChange={(e) => setAlbumForm({ ...albumForm, eventDate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">คำอธิบายอัลบั้ม</label>
            <textarea
              rows={3}
              value={albumForm.description}
              onChange={(e) => setAlbumForm({ ...albumForm, description: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={albumForm.allowDownload}
              onChange={(e) => setAlbumForm({ ...albumForm, allowDownload: e.target.checked })}
            />
            <span>อนุญาตให้ผู้เข้าชมดาวน์โหลดภาพในอัลบั้มนี้</span>
          </label>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setAlbumModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-[#0B1F3A] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึกอัลบั้ม'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

/* =========================================================
 * 6. VOLUNTEERS & CONTACTS MANAGERS
 * ========================================================= */
export const AdminVolunteersView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [editing, setEditing] = useState<VolunteerApplication | null>(null);
  const [docPreview, setDocPreview] = useState<{ name: string; url: string } | null>(null);
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  const { resolvedSrc: resolvedDocUrl } = useResolvedMediaSrc(docPreview?.url, { forceBlob: true });
  const isPdfDoc = Boolean(docPreview?.url && /\.pdf(\?|$)/i.test(docPreview.url));

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setErrMsg('');
    try {
      await updateVolunteerTx(actor, editing, { status, adminNote: note });
      setEditing(null);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setErrMsg('');
    try {
      await deleteVolunteerTx(actor, id);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {errMsg && !editing && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-lg font-bold text-[#0B1F3A]">จัดการใบสมัครอาสาสมัคร ({state.volunteers.length} คน)</h2>
        <p className="text-xs text-slate-500">ตรวจสอบเอกสาร อนุมัติ หรือปฏิเสธใบสมัครอาสาสมัคร</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {state.volunteers.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">ยังไม่มีใบสมัครอาสาสมัคร</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">ชื่อ-สกุล</th>
                  <th className="px-4 py-3">เบอร์โทร / อีเมล</th>
                  <th className="px-4 py-3">เอกสาร</th>
                  <th className="px-4 py-3">สถานะ</th>
                  <th className="px-4 py-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.volunteers.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{v.fullName}</div>
                      <div className="text-xs text-slate-500 font-mono">{v.nationalId}</div>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums">
                      <div>{v.phone}</div>
                      <div className="text-slate-500">{v.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      {v.documentUrl && isSafeUrl(v.documentUrl) ? (
                        <button
                          type="button"
                          onClick={() => setDocPreview({ name: v.fullName, url: v.documentUrl })}
                          className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          เปิดดูเอกสาร
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold">
                      <span
                        className={
                          v.status === 'approved'
                            ? 'text-emerald-700'
                            : v.status === 'rejected'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }
                      >
                        {v.status === 'approved' ? 'อนุมัติแล้ว' : v.status === 'rejected' ? 'ไม่ผ่านเกณฑ์' : 'รอพิจารณา'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setErrMsg('');
                            setEditing(v);
                            setStatus(v.status);
                            setNote(v.adminNote);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>พิจารณา / แก้ไข</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(v.id)}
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

      <Modal
        open={Boolean(docPreview)}
        onClose={() => setDocPreview(null)}
        title={docPreview ? `เอกสารประกอบการสมัคร: ${docPreview.name}` : 'เอกสารประกอบการสมัคร'}
        maxWidthClass="max-w-3xl"
      >
        {docPreview && (
          <div className="space-y-4">
            {isPdfDoc ? (
              resolvedDocUrl ? (
                <iframe
                  src={resolvedDocUrl}
                  title={`เอกสาร ${docPreview.name}`}
                  className="w-full h-[65vh] rounded-xl border border-slate-200 bg-slate-50"
                />
              ) : (
                <div className="w-full h-[65vh] rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-sm text-slate-500">
                  กำลังโหลดเอกสาร...
                </div>
              )
            ) : (
              <ImageWithFallback
                src={docPreview.url}
                alt={`เอกสาร ${docPreview.name}`}
                className="w-full max-h-[65vh] object-contain rounded-lg border border-slate-200"
              />
            )}
            <div className="flex justify-end">
              <a
                href={buildDownloadUrl(docPreview.url, `volunteer-doc-${docPreview.name}`)}
                download
                onClick={(e) =>
                  handleSmartMediaDownload(
                    e,
                    docPreview.url,
                    `volunteer-doc-${docPreview.name}${isPdfDoc ? '.pdf' : ''}`
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg"
              >
                <span>ดาวน์โหลดเอกสาร</span>
              </a>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="พิจารณาใบสมัครอาสาสมัคร">
        {editing && (
          <form onSubmit={saveEdit} className="space-y-4">
            {errMsg && (
              <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
                {errMsg}
              </div>
            )}
            <div className="text-sm space-y-1 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <p><strong>ชื่อ:</strong> {editing.fullName}</p>
              <p><strong>ที่อยู่:</strong> {editing.address}</p>
              <p><strong>ความสามารถ:</strong> {editing.skills || '-'}</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ผลการพิจารณา</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="pending">รอพิจารณา</option>
                <option value="approved">อนุมัติเป็นอาสาสมัคร</option>
                <option value="rejected">ไม่อนุมัติ</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">บันทึกเจ้าหน้าที่</label>
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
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
                {saving ? 'กำลังบันทึก...' : 'บันทึกสถานะ'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export const AdminContactsView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [editing, setEditing] = useState<ContactMessage | null>(null);
  const [status, setStatus] = useState<'new' | 'in_progress' | 'resolved'>('new');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setErrMsg('');
    try {
      await updateContactTx(actor, editing, { status, adminNote: note });
      setEditing(null);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setErrMsg('');
    try {
      await deleteContactTx(actor, id);
      await onRefresh();
    } catch (err) {
      setErrMsg(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {errMsg && !editing && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">
          {errMsg}
        </div>
      )}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-lg font-bold text-[#0B1F3A]">รายการแจ้งเหตุฉุกเฉินและติดต่อประสานงาน ({state.contacts.length} รายการ)</h2>
        <p className="text-xs text-slate-500">ติดตามสถานะการรับแจ้งเหตุและข้อความติดต่อจากหน้าเว็บไซต์</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {state.contacts.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">ยังไม่มีรายการแจ้งเหตุหรือข้อความติดต่อ</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">ประเภท</th>
                  <th className="px-4 py-3">ผู้ติดต่อ</th>
                  <th className="px-4 py-3">หัวข้อ / รายละเอียด</th>
                  <th className="px-4 py-3">สถานะ</th>
                  <th className="px-4 py-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.contacts.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-xs font-bold">
                      <span className={c.type === 'emergency' ? 'text-[#C81E1E]' : 'text-[#0B1F3A]'}>
                        {c.type === 'emergency' ? 'แจ้งเหตุฉุกเฉิน' : 'ติดต่อทั่วไป'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-semibold text-slate-900">{c.name}</div>
                      <div className="tabular-nums text-slate-500">{c.phone}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{c.subject}</div>
                      <div className="text-xs text-slate-500 line-clamp-1">{c.details}</div>
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold">
                      {c.status === 'resolved' ? 'ดำเนินการแล้ว' : c.status === 'in_progress' ? 'กำลังดำเนินการ' : 'เรื่องใหม่'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setErrMsg('');
                            setEditing(c);
                            setStatus(c.status);
                            setNote(c.adminNote);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>อัปเดต</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(c.id)}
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

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="อัปเดตสถานะการประสานงาน">
        {editing && (
          <form onSubmit={saveEdit} className="space-y-4">
            {errMsg && (
              <div className="bg-red-50 border border-red-200 text-red-800 px-3 py-2 rounded-lg text-xs">
                {errMsg}
              </div>
            )}
            <div className="text-sm space-y-1 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <p><strong>ผู้แจ้ง:</strong> {editing.name} ({editing.phone})</p>
              {editing.location && <p><strong>พิกัด/สถานที่:</strong> {editing.location}</p>}
              <p><strong>รายละเอียด:</strong> {editing.details}</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">สถานะดำเนินการ</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="new">เรื่องใหม่</option>
                <option value="in_progress">กำลังดำเนินการ</option>
                <option value="resolved">ดำเนินการแล้ว</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">หมายเหตุการดำเนินการ</label>
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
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
                {saving ? 'กำลังบันทึก...' : 'บันทึกสถานะ'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
