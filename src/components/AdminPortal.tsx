import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  LayoutDashboard,
  Settings,
  Users,
  UserCog,
  Ambulance,
  Newspaper,
  CalendarHeart,
  CalendarDays,
  HeartHandshake,
  Images,
  UserPlus,
  MessageSquareWarning,
  Shield,
  BookOpen,
  LogOut,
  ExternalLink,
  Menu,
  X,
  Lock,
  Radio,
  RefreshCw,
  AlertCircle,
  Video,
  HardDrive,
  Mail,
  KeyRound,
  Eye,
  EyeOff,
  CheckCircle2,
} from 'lucide-react';
import type { AdminAppState, AdminRole, AdminSectionId } from '../types';
import type { ActiveAdminContext } from '../lib/firestoreService';
import {
  AdminDashboardView,
  AdminSettingsView,
  AdminExecutivesView,
  AdminStaffView,
  AdminRescueView,
} from './AdminManagersA';
import {
  AdminNewsView,
  AdminActivitiesView,
  AdminAnnualEventsView,
  AdminDonationsView,
  AdminGalleryView,
  AdminVolunteersView,
  AdminContactsView,
} from './AdminManagersB';
import { AdminVideosView, AdminMediaLibraryView } from './AdminMediaManagers';
import { AdminUsersView, AdminArchitectureView } from './AdminUsersAndDocs';

interface AdminPortalProps {
  firebaseUser: User | null;
  authLoading: boolean;
  actor: ActiveAdminContext | null;
  authDeniedEmail: string | null;
  authNeedsVerification: boolean;
  authActionBusy: boolean;
  authErrorMsg: string;
  authInfoMsg: string;
  adminState: AdminAppState | null;
  activeSection: AdminSectionId;
  realtimeConnected: boolean;
  cacheRefreshing: boolean;
  onChangeSection: (s: AdminSectionId) => void;
  onGoogleSignIn: () => Promise<void>;
  onEmailPasswordSignIn: (email: string, password: string) => Promise<void>;
  onSendPasswordReset: (email: string) => Promise<void>;
  onSendVerificationEmail: () => Promise<void>;
  onReloadAuthUser: () => Promise<void>;
  onLogout: () => Promise<void>;
  onCacheRefresh: () => Promise<void>;
  onBackToPublic: () => void;
}

const MENU_ITEMS: {
  id: AdminSectionId;
  label: string;
  icon: React.FC<{ className?: string }>;
  roles: AdminRole[];
}[] = [
  { id: 'dashboard', label: 'แดชบอร์ดและสถิติรายเดือน', icon: LayoutDashboard, roles: ['Super Admin', 'Admin', 'หัวหน้ากู้ชีพ', 'การเงิน', 'ประชาสัมพันธ์'] },
  { id: 'settings', label: 'ตั้งค่าเว็บไซต์และข้อมูลองค์กร', icon: Settings, roles: ['Super Admin', 'Admin', 'การเงิน'] },
  { id: 'executives', label: 'คณะผู้บริหาร / ผังองค์กร', icon: UserCog, roles: ['Super Admin', 'Admin'] },
  { id: 'staff', label: 'พนักงานทั้งหมด', icon: Users, roles: ['Super Admin', 'Admin'] },
  { id: 'rescue', label: 'พนักงานกู้ชีพ 401–405', icon: Ambulance, roles: ['Super Admin', 'Admin', 'หัวหน้ากู้ชีพ'] },
  { id: 'news', label: 'ข่าวประชาสัมพันธ์', icon: Newspaper, roles: ['Super Admin', 'Admin', 'ประชาสัมพันธ์'] },
  { id: 'activities', label: 'กิจกรรมมูลนิธิ', icon: CalendarHeart, roles: ['Super Admin', 'Admin', 'ประชาสัมพันธ์'] },
  { id: 'annual-events', label: 'งานประจำปี (Calendar)', icon: CalendarDays, roles: ['Super Admin', 'Admin', 'ประชาสัมพันธ์'] },
  { id: 'donations', label: 'รับบริจาคและใบเสร็จ', icon: HeartHandshake, roles: ['Super Admin', 'Admin', 'การเงิน'] },
  { id: 'gallery', label: 'คลังภาพและอัลบั้มรูปภาพ', icon: Images, roles: ['Super Admin', 'Admin', 'ประชาสัมพันธ์'] },
  { id: 'videos', label: 'จัดการวิดีโอ (Video Center)', icon: Video, roles: ['Super Admin', 'Admin', 'ประชาสัมพันธ์'] },
  { id: 'media-library', label: 'คลังสื่อกลาง (Media Library)', icon: HardDrive, roles: ['Super Admin', 'Admin', 'ประชาสัมพันธ์'] },
  { id: 'volunteers', label: 'ใบสมัครอาสาสมัคร', icon: UserPlus, roles: ['Super Admin', 'Admin', 'หัวหน้ากู้ชีพ'] },
  { id: 'contacts', label: 'แจ้งเหตุฉุกเฉิน / ติดต่อ', icon: MessageSquareWarning, roles: ['Super Admin', 'Admin', 'หัวหน้ากู้ชีพ'] },
  { id: 'users', label: 'บัญชีแอดมิน / Audit / Backup', icon: Shield, roles: ['Super Admin'] },
  { id: 'architecture', label: 'คู่มือและโครงสร้างระบบ', icon: BookOpen, roles: ['Super Admin', 'Admin', 'ประชาสัมพันธ์', 'การเงิน', 'หัวหน้ากู้ชีพ'] },
];

export const AdminPortal: React.FC<AdminPortalProps> = ({
  firebaseUser,
  authLoading,
  actor,
  authDeniedEmail,
  authNeedsVerification,
  authActionBusy,
  authErrorMsg,
  authInfoMsg,
  adminState,
  activeSection,
  realtimeConnected,
  cacheRefreshing,
  onChangeSection,
  onGoogleSignIn,
  onEmailPasswordSignIn,
  onSendPasswordReset,
  onSendVerificationEmail,
  onReloadAuthUser,
  onLogout,
  onCacheRefresh,
  onBackToPublic,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-[#061325] flex items-center justify-center p-4">
        <div className="text-center space-y-3 text-white">
          <div className="w-10 h-10 border-4 border-white/25 border-t-[#C81E1E] rounded-full animate-spin mx-auto" />
          <p className="text-sm font-semibold">กำลังตรวจสอบสิทธิ์ผู้ดูแลระบบ...</p>
        </div>
      </div>
    );
  }

  if (!actor || !adminState) {
    const handlePasswordSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      void onEmailPasswordSignIn(loginEmail, loginPassword);
    };

    return (
      <div className="min-h-screen w-full bg-[#061325] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-8 space-y-5 shadow-2xl">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-xl bg-[#0B1F3A] text-white flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-[#0B1F3A]">
              เข้าสู่ระบบจัดการหลังบ้าน
            </h1>
            <p className="text-xs text-slate-500">
              มูลนิธิร่วมกุศลสมุทรปราการ · ฐานข้อมูลกลาง Cloud Firestore
            </p>
          </div>

          {authNeedsVerification && firebaseUser && (
            <div className="p-4 bg-amber-50 border border-amber-200 text-amber-950 text-xs rounded-xl space-y-2.5 leading-relaxed">
              <div className="flex items-center gap-2 font-bold text-amber-800">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>กรุณายืนยันอีเมลก่อนเข้าใช้งาน</span>
              </div>
              <p>
                บัญชี <span className="font-mono font-semibold">{firebaseUser.email}</span> ยังไม่ได้ยืนยันอีเมล เพื่อความปลอดภัยของระบบ กรุณาตรวจสอบกล่องจดหมายเพื่อกดลิงก์ยืนยันตัวตน
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={authActionBusy}
                  onClick={() => void onSendVerificationEmail()}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                >
                  ส่งลิงก์ยืนยันอีเมล
                </button>
                <button
                  type="button"
                  disabled={authActionBusy}
                  onClick={() => void onReloadAuthUser()}
                  className="px-3 py-1.5 bg-white border border-amber-300 hover:bg-amber-100 disabled:opacity-60 text-amber-900 font-semibold rounded-lg cursor-pointer"
                >
                  ยืนยันแล้ว · ตรวจสอบอีกครั้ง
                </button>
              </div>
            </div>
          )}

          {authDeniedEmail && (
            <div className="p-4 bg-red-50 border border-red-200 text-red-900 text-xs rounded-xl space-y-2 leading-relaxed">
              <div className="flex items-center gap-2 font-bold text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>บัญชีนี้ยังไม่ได้รับสิทธิ์ผู้ดูแลระบบ</span>
              </div>
              <p>
                อีเมล <span className="font-mono font-semibold">{authDeniedEmail}</span> ไม่พบในรายชื่อผู้ดูแลระบบที่ได้รับอนุญาต กรุณาติดต่อ Super Admin เพื่อเพิ่มอีเมลเข้าสู่ระบบ หรือเปลี่ยนไปใช้บัญชีที่ได้รับสิทธิ์
              </p>
            </div>
          )}

          {authInfoMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg leading-relaxed flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{authInfoMsg}</span>
            </div>
          )}

          {authErrorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg leading-relaxed">
              {authErrorMsg}
            </div>
          )}

          <form onSubmit={handlePasswordSubmit} className="space-y-3">
            <div>
              <label htmlFor="admin-login-email" className="block text-xs font-semibold text-slate-700 mb-1">
                อีเมลผู้ดูแลระบบ
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="admin-login-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="emsrkl1669@gmail.com"
                  className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="admin-login-password" className="block text-xs font-semibold text-slate-700">
                  รหัสผ่าน
                </label>
                <button
                  type="button"
                  disabled={authActionBusy}
                  onClick={() => void onSendPasswordReset(loginEmail)}
                  className="text-[11px] font-semibold text-[#0B1F3A] hover:underline cursor-pointer disabled:opacity-50"
                >
                  ลืมรหัสผ่าน?
                </button>
              </div>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="admin-login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="กรอกรหัสผ่าน"
                  className="w-full pl-9 pr-10 py-2.5 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={authActionBusy}
              className="w-full py-2.5 px-4 bg-[#C81E1E] hover:bg-[#9B1C1C] disabled:opacity-60 text-white font-semibold rounded-xl text-sm transition-colors cursor-pointer"
            >
              {authActionBusy ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบด้วยอีเมลและรหัสผ่าน'}
            </button>
          </form>

          <div className="relative flex items-center">
            <div className="flex-1 border-t border-slate-200" />
            <span className="px-3 text-[11px] font-medium text-slate-400">หรือ</span>
            <div className="flex-1 border-t border-slate-200" />
          </div>

          <div className="space-y-3">
            <button
              type="button"
              disabled={authActionBusy}
              onClick={onGoogleSignIn}
              className="w-full py-3 px-4 bg-[#0B1F3A] hover:bg-[#122D52] disabled:opacity-60 text-white font-semibold rounded-xl text-sm flex items-center justify-center gap-3 transition-colors cursor-pointer"
            >
              <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>
                {authActionBusy
                  ? 'กำลังยืนยันตัวตน...'
                  : firebaseUser
                  ? 'เปลี่ยนบัญชี Google Account'
                  : 'เข้าสู่ระบบด้วย Google Account'}
              </span>
            </button>

            {firebaseUser && (
              <button
                type="button"
                onClick={onLogout}
                className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs cursor-pointer"
              >
                ออกจากบัญชี ({firebaseUser.email})
              </button>
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 text-center">
            <button
              type="button"
              onClick={onBackToPublic}
              className="text-xs text-[#C81E1E] font-semibold hover:underline cursor-pointer"
            >
              กลับหน้าเว็บไซต์หลัก
            </button>
          </div>
        </div>
      </div>
    );
  }

  const visibleMenu = MENU_ITEMS.filter(
    (item) => actor.role === 'Super Admin' || item.roles.includes(actor.role)
  );
  const resolvedSection = visibleMenu.some((m) => m.id === activeSection)
    ? activeSection
    : (visibleMenu[0]?.id || 'dashboard');

  const renderSection = () => {
    switch (resolvedSection) {
      case 'dashboard':
        return (
          <AdminDashboardView
            state={adminState}
            actor={actor}
            onRefresh={onCacheRefresh}
            onNavigateSection={onChangeSection}
          />
        );
      case 'settings':
        return <AdminSettingsView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'executives':
        return <AdminExecutivesView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'staff':
        return <AdminStaffView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'rescue':
        return <AdminRescueView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'news':
        return <AdminNewsView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'activities':
        return <AdminActivitiesView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'annual-events':
        return <AdminAnnualEventsView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'donations':
        return <AdminDonationsView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'gallery':
        return <AdminGalleryView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'videos':
        return <AdminVideosView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'media-library':
        return <AdminMediaLibraryView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'volunteers':
        return <AdminVolunteersView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'contacts':
        return <AdminContactsView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'users':
        return <AdminUsersView state={adminState} actor={actor} onRefresh={onCacheRefresh} />;
      case 'architecture':
        return <AdminArchitectureView />;
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-100 flex">
      {/* Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-72 bg-[#061325] text-slate-200 flex flex-col border-r border-slate-800 transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } no-print`}
      >
        <div className="p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white">ระบบจัดการหลังบ้าน</h2>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {adminState.settings.foundationName}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {visibleMenu.map((item) => {
            const Icon = item.icon;
            const active = resolvedSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChangeSection(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer text-left ${
                  active
                    ? 'bg-[#C81E1E] text-white'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3 text-xs">
          <div className="px-2 space-y-0.5">
            <p className="font-semibold text-white truncate">{actor.fullName}</p>
            <p className="text-slate-400 truncate font-mono text-[11px]">{actor.email}</p>
            <p className="text-amber-300 font-medium">สิทธิ์: {actor.role}</p>
          </div>
          <button
            type="button"
            onClick={onBackToPublic}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>กลับหน้าเว็บสาธารณะ</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-red-950/60 hover:bg-red-900 text-red-200 rounded-lg cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>ออกจากระบบ</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              aria-label="เปิดเมนูหลังบ้าน"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-bold text-[#0B1F3A] truncate">
              {MENU_ITEMS.find((m) => m.id === resolvedSection)?.label || 'ระบบหลังบ้าน'}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 text-xs shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium ${
                realtimeConnected
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
              title="สถานะการซิงค์ข้อมูลข้ามเครื่องแบบ Real-Time จากฐานข้อมูลกลาง"
            >
              <Radio className="w-3.5 h-3.5" />
              <span className="hidden md:inline">
                {realtimeConnected ? 'ซิงค์ฐานข้อมูลกลาง (Real-Time)' : 'กำลังเชื่อมต่อฐานข้อมูล...'}
              </span>
            </span>

            <button
              type="button"
              disabled={cacheRefreshing}
              onClick={onCacheRefresh}
              title="รีเฟรชข้อมูลล่าสุดจากฐานข้อมูลกลางโดยตรง (Cache Refresh)"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-800 font-semibold rounded-lg border border-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${cacheRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">รีเฟรชแคช</span>
            </button>

            <button
              type="button"
              onClick={onBackToPublic}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0B1F3A] text-white font-semibold rounded-lg hover:bg-[#122D52] cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ดูหน้าเว็บ</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full p-4 sm:p-6 lg:p-8">{renderSection()}</main>
      </div>
    </div>
  );
};
