import React, { useState, useMemo, useRef } from 'react';
import {
  Video,
  Search,
  Eye,
  Clock,
  Share2,
  Check,
  Play,
  Plus,
  Download,
} from 'lucide-react';
import type { PublicAppState, MediaFile, AdminSectionId } from '../types';
import {
  buildDownloadUrl,
  formatDuration,
  formatFileSize,
  formatThaiDate,
  handleSmartMediaDownload,
} from '../lib/api';
import { incrementMediaViewCount } from '../lib/firestoreService';
import { PageHeader, ImageWithFallback } from './SharedUI';
import { UniversalVideoPlayer } from './MediaComponents';

export const VideosPage: React.FC<{
  state: PublicAppState;
  isAdminAuthenticated: boolean;
  onOpenAdminSection: (section: AdminSectionId) => void;
}> = ({ state, isAdminAuthenticated, onOpenAdminSection }) => {
  const videos = useMemo(
    () =>
      state.mediaFiles
        .filter((m) => m.mediaType === 'video')
        .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)),
    [state.mediaFiles]
  );

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [resFilter, setResFilter] = useState<'ALL' | '4K' | 'FHD' | 'HD'>('ALL');
  const [selectedId, setSelectedId] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const countedIdsRef = useRef<Set<string>>(new Set());

  const categories = useMemo(() => {
    const set = new Set<string>(['วิดีโอภารกิจ', 'งานกู้ชีพ', 'กู้ภัย', 'ช่วยเหลือประชาชน', 'อบรม']);
    for (const v of videos) {
      if (v.category) set.add(v.category);
    }
    return Array.from(set);
  }, [videos]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return videos.filter((v) => {
      if (catFilter !== 'ALL' && v.category !== catFilter) return false;
      if (resFilter === '4K' && !v.resolution.includes('4K')) return false;
      if (resFilter === 'FHD' && !v.resolution.includes('Full HD')) return false;
      if (resFilter === 'HD' && !v.resolution.includes('HD')) return false;
      if (q) {
        const hay = `${v.title} ${v.description} ${v.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [videos, catFilter, resFilter, search]);

  const activeVideo: MediaFile | null = useMemo(() => {
    if (selectedId) {
      const found = videos.find((v) => v.id === selectedId);
      if (found) return found;
    }
    return filtered[0] || videos[0] || null;
  }, [selectedId, filtered, videos]);

  const relatedVideos = useMemo(() => {
    if (!activeVideo) return [];
    const sameCat = videos.filter((v) => v.id !== activeVideo.id && v.category === activeVideo.category);
    const others = videos.filter((v) => v.id !== activeVideo.id && v.category !== activeVideo.category);
    return [...sameCat, ...others].slice(0, 8);
  }, [videos, activeVideo]);

  const triggerViewCount = (video: MediaFile) => {
    if (countedIdsRef.current.has(video.id)) return;
    countedIdsRef.current.add(video.id);
    void incrementMediaViewCount(video.id);
  };

  const handleSelectVideo = (video: MediaFile) => {
    setSelectedId(video.id);
    triggerViewCount(video);
    window.scrollTo({ top: 180, behavior: 'smooth' });
  };

  const handleShareVideo = async (video: MediaFile) => {
    const shareUrl = video.url.startsWith('http')
      ? video.url
      : `${window.location.origin}${video.url}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: video.title,
          text: video.description || video.title,
          url: shareUrl,
        });
        return;
      }
    } catch {
      // Fallback to clipboard
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedId(video.id);
      setTimeout(() => setCopiedId(null), 2200);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="w-full">
      <PageHeader
        kicker="ศูนย์สื่อมัลติมีเดียและการปฏิบัติการ"
        title="คลังวิดีโอภารกิจ มูลนิธิร่วมกุศลสมุทรปราการ"
        subtitle="รับชมวิดีโอการปฏิบัติงานกู้ชีพ-กู้ภัย การอบรมช่วยชีวิต และภารกิจช่วยเหลือประชาชน รองรับความคมชัดระดับ Full HD และ 4K"
        isAdminAuthenticated={isAdminAuthenticated}
        onEditThisPage={() => onOpenAdminSection('videos')}
      />

      <section className="w-full py-10 px-4 sm:px-6 lg:px-10 xl:px-14 bg-slate-50 space-y-8">
        {/* Search & Filters */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-xl">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ค้นหาวิดีโอตามชื่อภารกิจ คำอธิบาย หรือหมวดหมู่..."
                className="w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-lg text-sm focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={resFilter}
                onChange={(e) => setResFilter(e.target.value as 'ALL' | '4K' | 'FHD' | 'HD')}
                aria-label="กรองความละเอียด"
                className="px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="ALL">ความละเอียด: ทั้งหมด</option>
                <option value="4K">4K Ultra HD</option>
                <option value="FHD">Full HD (1080p)</option>
                <option value="HD">HD (720p+)</option>
              </select>

              {isAdminAuthenticated && (
                <button
                  type="button"
                  onClick={() => onOpenAdminSection('videos')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>อัปโหลด / จัดการวิดีโอ</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCatFilter('ALL')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                catFilter === 'ALL'
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              ทั้งหมด ({videos.length})
            </button>
            {categories.map((cat) => {
              const count = videos.filter((v) => v.category === cat).length;
              if (count === 0) return null;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCatFilter(cat)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                    catFilter === cat
                      ? 'bg-[#C81E1E] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>
        </div>

        {videos.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-14 text-center space-y-4">
            <Video className="w-12 h-12 text-slate-300 mx-auto" />
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[#0B1F3A]">ยังไม่มีวิดีโอในคลังสื่อขณะนี้</h2>
              <p className="text-sm text-slate-500">
                ผู้ดูแลระบบสามารถอัปโหลดวิดีโอ MP4, MOV, AVI, WEBM หรือแนบลิงก์ YouTube / Facebook ได้จากระบบหลังบ้าน
              </p>
            </div>
            {isAdminAuthenticated && (
              <button
                type="button"
                onClick={() => onOpenAdminSection('videos')}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#C81E1E] text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>เพิ่มวิดีโอแรก</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Featured Theater Player + Related Sidebar */}
            {activeVideo && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <UniversalVideoPlayer
                    url={activeVideo.url}
                    posterUrl={activeVideo.thumbnailUrl}
                    title={activeVideo.title}
                    resolution={activeVideo.resolution}
                    allowDownload={activeVideo.allowDownload}
                    onFirstPlay={() => triggerViewCount(activeVideo)}
                  />
                  <div className="p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                          <span className="font-semibold text-[#C81E1E]">{activeVideo.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatThaiDate(activeVideo.eventDate || activeVideo.uploadedAt)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Eye className="w-3.5 h-3.5" />
                            <span>{activeVideo.viewCount} ครั้ง</span>
                          </span>
                          {activeVideo.durationSec > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5" />
                                <span>{formatDuration(activeVideo.durationSec)}</span>
                              </span>
                            </>
                          )}
                          {activeVideo.fileSize > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{formatFileSize(activeVideo.fileSize)}</span>
                            </>
                          )}
                        </div>
                        <h2 className="text-xl sm:text-2xl font-bold text-[#0B1F3A]">
                          {activeVideo.title}
                        </h2>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {activeVideo.allowDownload && activeVideo.sourceKind === 'upload' && (
                          <a
                            href={buildDownloadUrl(activeVideo.url, activeVideo.fileName)}
                            download
                            onClick={(e) => handleSmartMediaDownload(e, activeVideo.url, activeVideo.fileName)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>ดาวน์โหลด</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleShareVideo(activeVideo)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#122D52] text-white text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          {copiedId === activeVideo.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Share2 className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedId === activeVideo.id ? 'คัดลอกลิงก์แล้ว' : 'แชร์วิดีโอ'}</span>
                        </button>
                      </div>
                    </div>

                    {activeVideo.description && (
                      <p className="text-sm sm:text-base text-slate-700 leading-relaxed whitespace-pre-line pt-3 border-t border-slate-100">
                        {activeVideo.description}
                      </p>
                    )}
                  </div>
                </div>

                {/* Related Videos */}
                <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <h3 className="text-sm font-bold text-[#0B1F3A] border-b border-slate-200 pb-3">
                    วิดีโอที่เกี่ยวข้อง ({relatedVideos.length})
                  </h3>
                  {relatedVideos.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">ยังไม่มีวิดีโออื่นเพิ่มเติม</p>
                  ) : (
                    <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                      {relatedVideos.map((rv) => (
                        <button
                          key={rv.id}
                          type="button"
                          onClick={() => handleSelectVideo(rv)}
                          className="w-full text-left flex items-start gap-3 p-2 rounded-lg hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-colors cursor-pointer group"
                        >
                          <div className="relative w-32 aspect-video rounded-lg overflow-hidden bg-slate-900 shrink-0">
                            {rv.thumbnailUrl ? (
                              <ImageWithFallback
                                src={rv.thumbnailUrl}
                                alt={rv.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-400">
                                <Video className="w-6 h-6" />
                              </div>
                            )}
                            <span className="absolute inset-0 bg-black/25 flex items-center justify-center opacity-85 group-hover:opacity-100">
                              <Play className="w-6 h-6 text-white fill-white" />
                            </span>
                            {rv.durationSec > 0 && (
                              <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-mono tabular-nums">
                                {formatDuration(rv.durationSec)}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-xs font-semibold text-[#C81E1E]">{rv.category}</p>
                            <p className="text-sm font-bold text-slate-900 line-clamp-2 group-hover:text-[#0B1F3A]">
                              {rv.title}
                            </p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              รับชม {rv.viewCount} ครั้ง
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </aside>
              </div>
            )}

            {/* Video Grid */}
            <div className="space-y-4">
              <h3 className="text-base font-bold text-[#0B1F3A]">
                รายการวิดีโอทั้งหมด ({filtered.length})
              </h3>
              {filtered.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                  ไม่พบวิดีโอที่ตรงกับคำค้นหาหรือเงื่อนไขที่เลือก
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {filtered.map((v) => {
                    const isActive = activeVideo?.id === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => handleSelectVideo(v)}
                        className={`text-left bg-white rounded-xl overflow-hidden border transition-all cursor-pointer flex flex-col ${
                          isActive
                            ? 'border-[#C81E1E] ring-2 ring-red-100'
                            : 'border-slate-200 hover:shadow-md hover:border-slate-300'
                        }`}
                      >
                        <div className="relative aspect-video w-full bg-slate-900 overflow-hidden">
                          {v.thumbnailUrl ? (
                            <ImageWithFallback
                              src={v.thumbnailUrl}
                              alt={v.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-500">
                              <Video className="w-10 h-10" />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent flex items-center justify-center">
                            <span className="w-11 h-11 rounded-full bg-[#C81E1E]/90 text-white flex items-center justify-center shadow">
                              <Play className="w-5 h-5 fill-white ml-0.5" />
                            </span>
                          </div>
                          {v.durationSec > 0 && (
                            <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-white text-[11px] font-mono tabular-nums">
                              {formatDuration(v.durationSec)}
                            </span>
                          )}
                          {v.resolution && (
                            <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-slate-950/80 text-white text-[10px] font-mono">
                              {v.resolution.includes('4K')
                                ? '4K'
                                : v.resolution.includes('Full HD')
                                ? 'Full HD'
                                : v.resolution}
                            </span>
                          )}
                        </div>
                        <div className="p-4 flex-1 flex flex-col justify-between space-y-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                              <span className="font-semibold text-[#C81E1E]">{v.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatThaiDate(v.eventDate || v.uploadedAt)}</span>
                            </div>
                            <h4 className="text-sm font-bold text-slate-900 line-clamp-2">{v.title}</h4>
                          </div>
                          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 tabular-nums">
                            <span>รับชม {v.viewCount} ครั้ง</span>
                            <span className="font-semibold text-[#0B1F3A]">
                              {isActive ? 'กำลังเล่น' : 'เปิดรับชม →'}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
};
