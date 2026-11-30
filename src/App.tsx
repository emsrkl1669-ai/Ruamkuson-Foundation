import React, { useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import type {
  PublicAppState,
  AdminAppState,
  PublicPageId,
  AdminSectionId,
} from './types';
import { auth, googleAuthProvider } from './lib/firebase';
import { extractErrorMessage } from './lib/api';
import {
  type ActiveAdminContext,
  type AdminPrivateSlices,
  getInitialPublicFallback,
  subscribePublicCollections,
  subscribeAdminCollections,
  refreshPublicFromServer,
  refreshAdminFromServer,
  resolveAdminContext,
  ensureFirestoreSeeded,
  ensureDailyAutoBackup,
  incrementVisitorCount,
  logSystemError,
} from './lib/firestoreService';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { AdminFloatingBar } from './components/SharedUI';
import { PublicHome } from './components/PublicHome';
import {
  AboutPage,
  ExecutivesOrgChartPage,
  StaffDirectoryPage,
  RescueUnitsPage,
} from './components/OrgAndStaffPages';
import {
  NewsPage,
  ActivitiesPage,
  AnnualEventsPage,
  GalleryPage,
} from './components/CommunityPages';
import { VideosPage } from './components/VideosPage';
import {
  DonationsPage,
  VolunteerPage,
  ContactPage,
} from './components/ActionPages';
import { AdminPortal } from './components/AdminPortal';

const PAGE_TO_ADMIN_SECTION: Record<PublicPageId, { section: AdminSectionId; label: string }> = {
  home: { section: 'settings', label: 'หน้าแรก / แบนเนอร์' },
  about: { section: 'settings', label: 'เกี่ยวกับมูลนิธิ' },
  executives: { section: 'executives', label: 'คณะผู้บริหาร' },
  'org-chart': { section: 'executives', label: 'ผังองค์กร' },
  staff: { section: 'staff', label: 'พนักงานทั้งหมด' },
  rescue: { section: 'rescue', label: 'ชุดกู้ชีพ 401–405' },
  news: { section: 'news', label: 'ข่าวประชาสัมพันธ์' },
  activities: { section: 'activities', label: 'กิจกรรมมูลนิธิ' },
  'annual-events': { section: 'annual-events', label: 'งานประจำปี' },
  donations: { section: 'donations', label: 'รับบริจาค' },
  gallery: { section: 'gallery', label: 'คลังภาพ' },
  videos: { section: 'videos', label: 'คลังวิดีโอและสื่อมัลติมีเดีย' },
  volunteer: { section: 'volunteers', label: 'อาสาสมัคร' },
  contact: { section: 'contacts', label: 'ติดต่อ / แจ้งเหตุ' },
};

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: extractErrorMessage(error, 'เกิดข้อผิดพลาดที่ไม่คาดคิดในระบบแสดงผล'),
    };
  }

  componentDidCatch(error: Error) {
    void logSystemError('ui', 'ErrorBoundary', window.location.pathname, error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full flex items-center justify-center bg-slate-50 p-6">
          <div className="max-w-md w-full bg-white border border-red-200 rounded-xl p-6 text-center space-y-4 shadow-sm">
            <h1 className="text-lg font-bold text-[#C81E1E]">เกิดข้อผิดพลาดในการแสดงผล</h1>
            <p className="text-sm text-slate-600">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              โหลดหน้าใหม่
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppContent() {
  const [publicState, setPublicState] = useState<PublicAppState>(() => getInitialPublicFallback());
  const [adminPrivate, setAdminPrivate] = useState<AdminPrivateSlices>({});
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [actor, setActor] = useState<ActiveAdminContext | null>(null);
  const [authDeniedEmail, setAuthDeniedEmail] = useState<string | null>(null);
  const [authActionBusy, setAuthActionBusy] = useState(false);
  const [authErrorMsg, setAuthErrorMsg] = useState('');

  const [mode, setMode] = useState<'public' | 'admin'>('public');
  const [activePage, setActivePage] = useState<PublicPageId>('home');
  const [adminSection, setAdminSection] = useState<AdminSectionId>('dashboard');
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [cacheRefreshing, setCacheRefreshing] = useState(false);

  const visitedRef = useRef(false);
  const authSeqRef = useRef(0);
  const autoBackupDayRef = useRef<string>('');

  // Public real-time Firestore subscription + initial server refresh + one-time visitor counter
  useEffect(() => {
    const unsubscribePublic = subscribePublicCollections({
      onUpdate: (patch) => {
        setPublicState((prev) => ({ ...prev, ...patch }));
      },
      onSyncStatus: (connected) => {
        setRealtimeConnected(connected);
      },
    });

    if (!visitedRef.current) {
      visitedRef.current = true;
      void incrementVisitorCount();
    }

    refreshPublicFromServer()
      .then((fresh) => {
        setPublicState(fresh);
        setRealtimeConnected(true);
      })
      .catch(() => {
        // Real-time listeners handle recovery and log errors internally
      });

    return () => {
      unsubscribePublic();
    };
  }, []);

  // Firebase Auth listener + central role lookup + idempotent initial seed
  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      const seq = ++authSeqRef.current;
      setFirebaseUser(user);
      setAuthErrorMsg('');

      if (!user) {
        setActor(null);
        setAdminPrivate({});
        setAuthDeniedEmail(null);
        setAuthLoading(false);
        return;
      }

      setAuthLoading(true);
      try {
        const resolved = await resolveAdminContext(user);
        if (seq !== authSeqRef.current) return;

        if (!resolved) {
          setActor(null);
          setAdminPrivate({});
          setAuthDeniedEmail(user.email || 'บัญชี Google นี้');
        } else {
          setAuthDeniedEmail(null);
          setActor(resolved);
          if (resolved.role === 'Super Admin') {
            await ensureFirestoreSeeded(resolved);
          }
        }
      } catch (err) {
        if (seq !== authSeqRef.current) return;
        setAuthErrorMsg(extractErrorMessage(err, 'ไม่สามารถตรวจสอบสิทธิ์จากฐานข้อมูลกลางได้'));
      } finally {
        if (seq === authSeqRef.current) {
          setAuthLoading(false);
        }
      }
    });

    return () => {
      unsubscribeAuth();
    };
  }, []);

  // Admin private collections real-time subscription + initial server sync
  useEffect(() => {
    if (!actor) {
      setAdminPrivate({});
      return;
    }

    const unsubscribeAdmin = subscribeAdminCollections(actor.role, (patch) => {
      setAdminPrivate((prev) => ({ ...prev, ...patch }));
    });

    refreshAdminFromServer(actor.role)
      .then((fresh) => {
        setAdminPrivate((prev) => ({ ...prev, ...fresh }));
      })
      .catch(() => {
        // Errors are recorded in error_logs
      });

    return () => {
      unsubscribeAdmin();
    };
  }, [actor]);

  // Compose combined AdminAppState when authenticated
  const adminState: AdminAppState | null = actor
    ? {
        ...publicState,
        news: adminPrivate.news ?? publicState.news,
        donations: adminPrivate.donations ?? publicState.donations,
        volunteers: adminPrivate.volunteers ?? [],
        contacts: adminPrivate.contacts ?? [],
        adminUsers: adminPrivate.adminUsers ?? [],
        auditLogs: adminPrivate.auditLogs ?? [],
        backups: adminPrivate.backups ?? [],
        errorLogs: adminPrivate.errorLogs ?? [],
      }
    : null;

  // Automatic Daily Cloud Backup once per day after full admin snapshots are ready
  useEffect(() => {
    if (!actor || !adminState) return;
    if (actor.role !== 'Super Admin' && actor.role !== 'Admin') return;

    const today = new Date().toISOString().slice(0, 10);
    if (autoBackupDayRef.current === today) return;

    const coreReady =
      adminPrivate.news !== undefined &&
      adminPrivate.donations !== undefined &&
      adminPrivate.volunteers !== undefined &&
      adminPrivate.contacts !== undefined &&
      (actor.role !== 'Super Admin' || adminPrivate.adminUsers !== undefined);

    if (!coreReady) return;

    autoBackupDayRef.current = today;
    void ensureDailyAutoBackup(actor, adminState);
  }, [actor, adminState, adminPrivate]);

  const handleCacheRefresh = useCallback(async () => {
    setCacheRefreshing(true);
    try {
      const [freshPublic, freshAdmin] = await Promise.all([
        refreshPublicFromServer(),
        actor ? refreshAdminFromServer(actor.role) : Promise.resolve(null),
      ]);
      setPublicState(freshPublic);
      if (freshAdmin) {
        setAdminPrivate((prev) => ({ ...prev, ...freshAdmin }));
      }
      setRealtimeConnected(true);
    } finally {
      setCacheRefreshing(false);
    }
  }, [actor]);

  const handleGoogleSignIn = useCallback(async () => {
    setAuthActionBusy(true);
    setAuthErrorMsg('');
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const msg = extractErrorMessage(err, 'ไม่สามารถเข้าสู่ระบบด้วย Google Account ได้');
      setAuthErrorMsg(msg);
    } finally {
      setAuthActionBusy(false);
    }
  }, []);

  const handleLogout = useCallback(async () => {
    await signOut(auth);
    setActor(null);
    setAdminPrivate({});
    setAuthDeniedEmail(null);
    setMode('public');
  }, []);

  const handleOpenAdminSection = (section: AdminSectionId) => {
    setAdminSection(section);
    setMode('admin');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const isAdminAuthenticated = Boolean(actor && adminState);

  if (mode === 'admin') {
    return (
      <AdminPortal
        firebaseUser={firebaseUser}
        authLoading={authLoading}
        actor={actor}
        authDeniedEmail={authDeniedEmail}
        authActionBusy={authActionBusy}
        authErrorMsg={authErrorMsg}
        adminState={adminState}
        activeSection={adminSection}
        realtimeConnected={realtimeConnected}
        cacheRefreshing={cacheRefreshing}
        onChangeSection={setAdminSection}
        onGoogleSignIn={handleGoogleSignIn}
        onLogout={handleLogout}
        onCacheRefresh={handleCacheRefresh}
        onBackToPublic={() => setMode('public')}
      />
    );
  }

  const renderPublicPage = () => {
    switch (activePage) {
      case 'home':
        return (
          <PublicHome
            state={publicState}
            onNavigate={setActivePage}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'about':
        return (
          <AboutPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'executives':
        return (
          <ExecutivesOrgChartPage
            state={publicState}
            mode="executives"
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'org-chart':
        return (
          <ExecutivesOrgChartPage
            state={publicState}
            mode="org-chart"
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'staff':
        return (
          <StaffDirectoryPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'rescue':
        return (
          <RescueUnitsPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'news':
        return (
          <NewsPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'activities':
        return (
          <ActivitiesPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'annual-events':
        return (
          <AnnualEventsPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'gallery':
        return (
          <GalleryPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'videos':
        return (
          <VideosPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
          />
        );
      case 'donations':
        return (
          <DonationsPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
            onRefreshPublic={handleCacheRefresh}
          />
        );
      case 'volunteer':
        return (
          <VolunteerPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
            onRefreshPublic={handleCacheRefresh}
          />
        );
      case 'contact':
        return (
          <ContactPage
            state={publicState}
            isAdminAuthenticated={isAdminAuthenticated}
            onOpenAdminSection={handleOpenAdminSection}
            onRefreshPublic={handleCacheRefresh}
          />
        );
    }
  };

  const shortcutInfo = PAGE_TO_ADMIN_SECTION[activePage];

  return (
    <div className="min-h-screen w-full flex flex-col bg-slate-50 text-slate-900">
      <Navbar
        settings={publicState.settings}
        activePage={activePage}
        onNavigate={setActivePage}
        onOpenAdmin={() => handleOpenAdminSection('dashboard')}
        isAdminAuthenticated={isAdminAuthenticated}
      />

      <main className="flex-1 w-full">{renderPublicPage()}</main>

      <Footer
        settings={publicState.settings}
        onNavigate={setActivePage}
        onOpenAdmin={() => handleOpenAdminSection('dashboard')}
      />

      <AdminFloatingBar
        visible={isAdminAuthenticated}
        label={shortcutInfo.label}
        onEdit={() => handleOpenAdminSection(shortcutInfo.section)}
        onOpenDashboard={() => handleOpenAdminSection('dashboard')}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
