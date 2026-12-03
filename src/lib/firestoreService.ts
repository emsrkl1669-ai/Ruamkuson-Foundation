import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  limit,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  BOOTSTRAP_ADMIN_EMAILS,
  DEFAULT_SETTINGS,
  INITIAL_ACTIVITIES,
  INITIAL_ADMIN_DIRECTORY,
  INITIAL_EXECUTIVES,
  INITIAL_GALLERY,
  INITIAL_PHOTO_ALBUMS,
  INITIAL_MEDIA_FILES,
  INITIAL_MONTHLY_STATS,
  INITIAL_RESCUE,
  INITIAL_STAFF,
} from './initialData';
import type {
  ActivityItem,
  AdminAppState,
  AdminRole,
  AdminUserPublic,
  AnnualEvent,
  AuditLogEntry,
  BackupPayload,
  BackupSnapshotEntry,
  ContactMessage,
  DonationRecord,
  ErrorLogEntry,
  Executive,
  GalleryItem,
  MediaFile,
  MonthlyStat,
  NewsItem,
  PhotoAlbum,
  PublicAppState,
  RescuePersonnel,
  SiteSettings,
  StaffMember,
  VolunteerApplication,
} from '../types';

export interface ActiveAdminContext {
  uid: string;
  email: string;
  fullName: string;
  role: AdminRole;
  active: boolean;
}

const VALID_ROLES = new Set<AdminRole>([
  'Super Admin',
  'Admin',
  'ประชาสัมพันธ์',
  'การเงิน',
  'หัวหน้ากู้ชีพ',
]);

function genId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
}

function sanitizeStr(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function sanitizeSafeUrl(input: unknown, maxLen = 1000): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim().slice(0, maxLen);
  if (!trimmed) return '';
  if (
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('/fb-media/')
  ) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
    return '';
  } catch {
    return '';
  }
}

function sanitizeUrlArray(input: unknown, maxItems = 30): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((u) => sanitizeSafeUrl(u, 1000))
    .filter(Boolean)
    .slice(0, maxItems);
}

function buildAuditDoc(
  actor: ActiveAdminContext,
  action: string,
  target: string
): AuditLogEntry & { actorUid: string } {
  return {
    id: genId('log'),
    actor: sanitizeStr(actor.fullName, 160) || actor.email,
    actorUid: actor.uid,
    role: actor.role,
    action: sanitizeStr(action, 200),
    target: sanitizeStr(target, 300),
    timestamp: new Date().toISOString(),
  };
}

export async function logSystemError(
  source: string,
  operation: string,
  path: string,
  err: unknown
): Promise<void> {
  try {
    const id = genId('err');
    const rawMsg = err instanceof Error ? err.message : String(err);
    const entry: ErrorLogEntry = {
      id,
      source: sanitizeStr(source, 60) || 'client',
      operation: sanitizeStr(operation, 80) || 'unknown',
      path: sanitizeStr(path, 200),
      message: sanitizeStr(rawMsg, 500) || 'Unknown error',
      actor: sanitizeStr(auth.currentUser?.email || auth.currentUser?.uid || 'public', 160),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'error_logs', id), entry);
  } catch {
    // Prevent recursive error logging loops
  }
}

function buildSettingsPayload(s: Partial<SiteSettings>, fallback: SiteSettings = DEFAULT_SETTINGS): SiteSettings & { updatedAt: string } {
  return {
    foundationName: sanitizeStr(s.foundationName, 200) || fallback.foundationName,
    foundationSubtitle: s.foundationSubtitle !== undefined ? sanitizeStr(s.foundationSubtitle, 300) : fallback.foundationSubtitle,
    logoUrl: sanitizeSafeUrl(s.logoUrl) || fallback.logoUrl,
    heroBannerUrl: sanitizeSafeUrl(s.heroBannerUrl) || fallback.heroBannerUrl,
    heroTitle: s.heroTitle !== undefined ? sanitizeStr(s.heroTitle, 200) : fallback.heroTitle,
    heroSubtitle: s.heroSubtitle !== undefined ? sanitizeStr(s.heroSubtitle, 600) : fallback.heroSubtitle,
    heroCtaPrimary: sanitizeStr(s.heroCtaPrimary, 100) || 'ดูรายละเอียดกิจกรรม',
    emergencyPhone: s.emergencyPhone !== undefined ? sanitizeStr(s.emergencyPhone, 50) : fallback.emergencyPhone,
    emergencyPhoneSecondary:
      s.emergencyPhoneSecondary !== undefined ? sanitizeStr(s.emergencyPhoneSecondary, 50) : fallback.emergencyPhoneSecondary,
    linePhone: s.linePhone !== undefined ? sanitizeStr(s.linePhone, 50) : fallback.linePhone,
    email: s.email !== undefined ? sanitizeStr(s.email, 120) : fallback.email,
    address: s.address !== undefined ? sanitizeStr(s.address, 400) : fallback.address,
    facebookUrl: s.facebookUrl !== undefined ? sanitizeSafeUrl(s.facebookUrl) : fallback.facebookUrl,
    lineUrl: s.lineUrl !== undefined ? sanitizeSafeUrl(s.lineUrl) : fallback.lineUrl,
    websiteUrl: s.websiteUrl !== undefined ? sanitizeSafeUrl(s.websiteUrl) : fallback.websiteUrl,
    mapsUrl: sanitizeSafeUrl(s.mapsUrl, 1500) || fallback.mapsUrl,
    mapsLat: Number.isFinite(Number(s.mapsLat)) ? Number(s.mapsLat) : fallback.mapsLat,
    mapsLng: Number.isFinite(Number(s.mapsLng)) ? Number(s.mapsLng) : fallback.mapsLng,
    aboutTitle: s.aboutTitle !== undefined ? sanitizeStr(s.aboutTitle, 200) : fallback.aboutTitle,
    aboutDescription: s.aboutDescription !== undefined ? sanitizeStr(s.aboutDescription, 3000) : fallback.aboutDescription,
    aboutMission: s.aboutMission !== undefined ? sanitizeStr(s.aboutMission, 1500) : fallback.aboutMission,
    aboutVision: s.aboutVision !== undefined ? sanitizeStr(s.aboutVision, 1500) : fallback.aboutVision,
    aboutImageUrl: sanitizeSafeUrl(s.aboutImageUrl) || fallback.aboutImageUrl,
    donationGoal: Number.isFinite(Number(s.donationGoal)) && Number(s.donationGoal) > 0 ? Number(s.donationGoal) : fallback.donationGoal,
    bankName: s.bankName !== undefined ? sanitizeStr(s.bankName, 120) : fallback.bankName,
    bankBranch: s.bankBranch !== undefined ? sanitizeStr(s.bankBranch, 120) : fallback.bankBranch,
    bankAccountNumber: s.bankAccountNumber !== undefined ? sanitizeStr(s.bankAccountNumber, 60) : fallback.bankAccountNumber,
    bankAccountName: s.bankAccountName !== undefined ? sanitizeStr(s.bankAccountName, 200) : fallback.bankAccountName,
    qrEdonationUrl: sanitizeSafeUrl(s.qrEdonationUrl) || fallback.qrEdonationUrl,
    qrPromptpayUrl: sanitizeSafeUrl(s.qrPromptpayUrl) || fallback.qrPromptpayUrl,
    qrPromptpayRef: s.qrPromptpayRef !== undefined ? sanitizeStr(s.qrPromptpayRef, 120) : fallback.qrPromptpayRef,
    updatedAt: new Date().toISOString(),
  };
}

// =========================================================
// AUTHENTICATION & ADMIN ROLE RESOLUTION
// =========================================================
export async function resolveAdminContext(user: User): Promise<ActiveAdminContext | null> {
  if (!user.email || !user.emailVerified) return null;
  const normalizedEmail = user.email.trim().toLowerCase();
  const isBootstrap = BOOTSTRAP_ADMIN_EMAILS.includes(normalizedEmail);

  try {
    const adminRef = doc(db, 'admins', user.uid);
    const adminSnap = await getDocFromServer(adminRef).catch(() => getDoc(adminRef));

    if (adminSnap.exists()) {
      const data = adminSnap.data();
      if (data.active === true && VALID_ROLES.has(data.role)) {
        return {
          uid: user.uid,
          email: normalizedEmail,
          fullName: String(data.fullName || user.displayName || normalizedEmail),
          role: data.role as AdminRole,
          active: true,
        };
      }
      if (!isBootstrap) return null;
    }

    // Check admin_directory by email or bootstrap list
    let matchedRole: AdminRole | null = isBootstrap ? 'Super Admin' : null;
    let matchedName = user.displayName || normalizedEmail;
    let matchedActive = isBootstrap;

    if (!isBootstrap) {
      const dirRef = doc(db, 'admin_directory', normalizedEmail);
      const dirSnap = await getDocFromServer(dirRef).catch(() => null);
      if (dirSnap?.exists()) {
        const d = dirSnap.data();
        if (d.active === true && VALID_ROLES.has(d.role)) {
          matchedRole = d.role as AdminRole;
          matchedName = String(d.fullName || matchedName);
          matchedActive = true;
        }
      }
    }

    if (!matchedRole || !matchedActive) {
      return null;
    }

    // Sync admins/{uid} so Firestore security rules can verify role synchronously
    await setDoc(adminRef, {
      uid: user.uid,
      email: normalizedEmail,
      fullName: sanitizeStr(matchedName, 160),
      role: matchedRole,
      active: true,
      createdAt: new Date().toISOString(),
    });

    return {
      uid: user.uid,
      email: normalizedEmail,
      fullName: matchedName,
      role: matchedRole,
      active: true,
    };
  } catch (err) {
    await logSystemError('auth', 'resolveAdminContext', `admins/${user.uid}`, err);
    if (isBootstrap) {
      return {
        uid: user.uid,
        email: normalizedEmail,
        fullName: user.displayName || normalizedEmail,
        role: 'Super Admin',
        active: true,
      };
    }
    return null;
  }
}

// =========================================================
// IDEMPOTENT INITIAL SEEDING (ONLY IF EMPTY)
// =========================================================
export async function ensureFirestoreSeeded(actor: ActiveAdminContext): Promise<boolean> {
  if (actor.role !== 'Super Admin') return false;
  try {
    const settingsRef = doc(db, 'site_settings', 'main');
    const settingsSnap = await getDocFromServer(settingsRef);
    if (settingsSnap.exists()) {
      return false; // Already seeded — NEVER overwrite live data on redeploy
    }

    const batch = writeBatch(db);
    batch.set(settingsRef, buildSettingsPayload(DEFAULT_SETTINGS));
    batch.set(doc(db, 'site_metrics', 'visitors'), {
      visitorCount: 3,
      updatedAt: new Date().toISOString(),
    });

    for (const ex of INITIAL_EXECUTIVES) {
      batch.set(doc(db, 'executives', ex.id), ex);
    }
    for (const st of INITIAL_STAFF) {
      batch.set(doc(db, 'staff_members', st.id), st);
    }
    for (const rs of INITIAL_RESCUE) {
      batch.set(doc(db, 'rescue_personnel', rs.id), rs);
    }
    for (const act of INITIAL_ACTIVITIES) {
      batch.set(doc(db, 'activities', act.id), act);
    }
    for (const alb of INITIAL_PHOTO_ALBUMS) {
      batch.set(doc(db, 'photo_albums', alb.id), alb);
    }
    for (const gal of INITIAL_GALLERY) {
      batch.set(doc(db, 'gallery', gal.id), gal);
    }
    for (const mf of INITIAL_MEDIA_FILES) {
      batch.set(doc(db, 'media_files', mf.id), mf);
    }
    for (const ms of INITIAL_MONTHLY_STATS) {
      batch.set(doc(db, 'monthly_stats', ms.id), ms);
    }
    for (const adm of INITIAL_ADMIN_DIRECTORY) {
      batch.set(doc(db, 'admin_directory', adm.email), adm);
    }

    const audit = buildAuditDoc(actor, 'นำเข้าข้อมูลตั้งต้นเข้าสู่ฐานข้อมูลกลาง', 'Firestore Initial Seed');
    batch.set(doc(db, 'audit_logs', audit.id), audit);

    await batch.commit();
    return true;
  } catch (err) {
    await logSystemError('seed', 'ensureFirestoreSeeded', 'site_settings/main', err);
    return false;
  }
}

// =========================================================
// REAL-TIME SUBSCRIPTIONS & SERVER CACHE REFRESH
// =========================================================
export function getInitialPublicFallback(): PublicAppState {
  return {
    settings: DEFAULT_SETTINGS,
    executives: INITIAL_EXECUTIVES,
    staff: INITIAL_STAFF,
    rescuePersonnel: INITIAL_RESCUE,
    news: [],
    activities: INITIAL_ACTIVITIES,
    annualEvents: [],
    donations: [],
    gallery: INITIAL_GALLERY,
    photoAlbums: INITIAL_PHOTO_ALBUMS,
    mediaFiles: INITIAL_MEDIA_FILES,
    monthlyStats: INITIAL_MONTHLY_STATS,
    visitorCount: 0,
    lastUpdatedAt: new Date().toISOString(),
  };
}

export interface PublicSyncCallbacks {
  onUpdate: (patch: Partial<PublicAppState>) => void;
  onSyncStatus: (connected: boolean) => void;
}

export function subscribePublicCollections(cb: PublicSyncCallbacks): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const touch = () => ({ lastUpdatedAt: new Date().toISOString() });

  const handleSnapError = (path: string) => (err: unknown) => {
    cb.onSyncStatus(false);
    void logSystemError('realtime', 'onSnapshot', path, err);
  };

  unsubs.push(
    onSnapshot(
      doc(db, 'site_settings', 'main'),
      (snap) => {
        cb.onSyncStatus(true);
        if (snap.exists()) {
          cb.onUpdate({
            settings: buildSettingsPayload(snap.data() as SiteSettings),
            ...touch(),
          });
        }
      },
      handleSnapError('site_settings/main')
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'site_metrics', 'visitors'),
      (snap) => {
        if (snap.exists()) {
          cb.onUpdate({
            visitorCount: Number(snap.data().visitorCount) || 0,
            ...touch(),
          });
        }
      },
      handleSnapError('site_metrics/visitors')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'executives'), orderBy('sortOrder', 'asc')),
      (snap) => {
        if (!snap.empty) {
          cb.onUpdate({
            executives: snap.docs.map((d) => d.data() as Executive),
            ...touch(),
          });
        }
      },
      handleSnapError('executives')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'staff_members'), orderBy('sortOrder', 'asc')),
      (snap) => {
        if (!snap.empty) {
          cb.onUpdate({
            staff: snap.docs.map((d) => d.data() as StaffMember),
            ...touch(),
          });
        }
      },
      handleSnapError('staff_members')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'rescue_personnel'), orderBy('sortOrder', 'asc')),
      (snap) => {
        if (!snap.empty) {
          cb.onUpdate({
            rescuePersonnel: snap.docs.map((d) => d.data() as RescuePersonnel),
            ...touch(),
          });
        }
      },
      handleSnapError('rescue_personnel')
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'news'),
        where('isPublished', '==', true),
        where('isApproved', '==', true)
      ),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as NewsItem)
          .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
        cb.onUpdate({ news: items, ...touch() });
      },
      handleSnapError('news')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'activities'),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as ActivityItem)
          .sort((a, b) => b.eventDate.localeCompare(a.eventDate));
        cb.onUpdate({ activities: items.length > 0 ? items : INITIAL_ACTIVITIES, ...touch() });
      },
      handleSnapError('activities')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'annual_events'),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as AnnualEvent)
          .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
        cb.onUpdate({ annualEvents: items, ...touch() });
      },
      handleSnapError('annual_events')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'photo_albums'),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as PhotoAlbum)
          .sort((a, b) => b.eventDate.localeCompare(a.eventDate));
        cb.onUpdate({ photoAlbums: items.length > 0 ? items : INITIAL_PHOTO_ALBUMS, ...touch() });
      },
      handleSnapError('photo_albums')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'gallery'),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as GalleryItem)
          .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
        cb.onUpdate({ gallery: items.length > 0 ? items : INITIAL_GALLERY, ...touch() });
      },
      handleSnapError('gallery')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'media_files'),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as MediaFile)
          .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
        cb.onUpdate({ mediaFiles: items.length > 0 ? items : INITIAL_MEDIA_FILES, ...touch() });
      },
      handleSnapError('media_files')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'monthly_stats'),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as MonthlyStat)
          .sort((a, b) => {
            const numA = a.sortOrder ?? (Number(a.id.replace(/\D+/g, '')) || 0);
            const numB = b.sortOrder ?? (Number(b.id.replace(/\D+/g, '')) || 0);
            return numA - numB;
          });
        cb.onUpdate({ monthlyStats: items.length > 0 ? items : INITIAL_MONTHLY_STATS, ...touch() });
      },
      handleSnapError('monthly_stats')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'public_donations'), where('status', '==', 'verified')),
      (snap) => {
        const items = snap.docs
          .map((d) => ({ ...(d.data() as DonationRecord), slipUrl: '', note: '' }))
          .sort((a, b) => b.donatedAt.localeCompare(a.donatedAt));
        cb.onUpdate({ donations: items, ...touch() });
      },
      handleSnapError('public_donations')
    )
  );

  return () => {
    for (const u of unsubs) u();
  };
}

export interface AdminPrivateSlices {
  news?: NewsItem[];
  donations?: DonationRecord[];
  volunteers?: VolunteerApplication[];
  contacts?: ContactMessage[];
  adminUsers?: AdminUserPublic[];
  auditLogs?: AuditLogEntry[];
  backups?: BackupSnapshotEntry[];
  errorLogs?: ErrorLogEntry[];
}

export function subscribeAdminCollections(
  role: AdminRole,
  onPatch: (patch: AdminPrivateSlices) => void
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const onErr = (path: string) => (err: unknown) => {
    void logSystemError('realtime', 'adminSnapshot', path, err);
  };

  if (role === 'Super Admin' || role === 'Admin' || role === 'ประชาสัมพันธ์') {
    unsubs.push(
      onSnapshot(
        collection(db, 'news'),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as NewsItem)
            .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
          onPatch({ news: items });
        },
        onErr('news(admin)')
      )
    );
  }

  if (role === 'Super Admin' || role === 'Admin' || role === 'การเงิน') {
    unsubs.push(
      onSnapshot(
        collection(db, 'donations'),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as DonationRecord)
            .sort((a, b) => b.donatedAt.localeCompare(a.donatedAt));
          onPatch({ donations: items });
        },
        onErr('donations')
      )
    );
  }

  if (role === 'Super Admin' || role === 'Admin' || role === 'หัวหน้ากู้ชีพ') {
    unsubs.push(
      onSnapshot(
        collection(db, 'volunteers'),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as VolunteerApplication)
            .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
          onPatch({ volunteers: items });
        },
        onErr('volunteers')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'contacts'),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as ContactMessage)
            .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
          onPatch({ contacts: items });
        },
        onErr('contacts')
      )
    );
  }

  if (role === 'Super Admin' || role === 'Admin') {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'audit_logs'), orderBy('timestamp', 'desc'), limit(300)),
        (snap) => {
          onPatch({ auditLogs: snap.docs.map((d) => d.data() as AuditLogEntry) });
        },
        onErr('audit_logs')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'backups'), orderBy('createdAt', 'desc'), limit(30)),
        (snap) => {
          onPatch({ backups: snap.docs.map((d) => d.data() as BackupSnapshotEntry) });
        },
        onErr('backups')
      )
    );
  }

  if (role === 'Super Admin') {
    unsubs.push(
      onSnapshot(
        collection(db, 'admin_directory'),
        (snap) => {
          onPatch({ adminUsers: snap.docs.map((d) => d.data() as AdminUserPublic) });
        },
        onErr('admin_directory')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'error_logs'), orderBy('createdAt', 'desc'), limit(100)),
        (snap) => {
          onPatch({ errorLogs: snap.docs.map((d) => d.data() as ErrorLogEntry) });
        },
        onErr('error_logs')
      )
    );
  }

  return () => {
    for (const u of unsubs) u();
  };
}

// Force Cache Refresh straight from Firestore Server
export async function refreshPublicFromServer(): Promise<PublicAppState> {
  const track = async <T>(path: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      await logSystemError('cache_refresh', 'refreshPublicFromServer', path, err);
      handleFirestoreError(err, OperationType.GET, path);
    }
  };

  const [
    settingsSnap,
    metricsSnap,
    execSnap,
    staffSnap,
    rescueSnap,
    newsSnap,
    actSnap,
    evtSnap,
    albSnap,
    galSnap,
    medSnap,
    statsSnap,
    pubDonSnap,
  ] = await Promise.all([
    track('site_settings/main', () => getDocFromServer(doc(db, 'site_settings', 'main'))),
    track('site_metrics/visitors', () => getDocFromServer(doc(db, 'site_metrics', 'visitors'))),
    track('executives', () => getDocsFromServer(query(collection(db, 'executives'), orderBy('sortOrder', 'asc')))),
    track('staff_members', () => getDocsFromServer(query(collection(db, 'staff_members'), orderBy('sortOrder', 'asc')))),
    track('rescue_personnel', () => getDocsFromServer(query(collection(db, 'rescue_personnel'), orderBy('sortOrder', 'asc')))),
    track('news', () =>
      getDocsFromServer(
        query(
          collection(db, 'news'),
          where('isPublished', '==', true),
          where('isApproved', '==', true)
        )
      )
    ),
    track('activities', () => getDocsFromServer(collection(db, 'activities'))),
    track('annual_events', () => getDocsFromServer(collection(db, 'annual_events'))),
    track('photo_albums', () => getDocsFromServer(collection(db, 'photo_albums'))),
    track('gallery', () => getDocsFromServer(collection(db, 'gallery'))),
    track('media_files', () => getDocsFromServer(collection(db, 'media_files'))),
    track('monthly_stats', () => getDocsFromServer(collection(db, 'monthly_stats'))),
    track('public_donations', () =>
      getDocsFromServer(query(collection(db, 'public_donations'), where('status', '==', 'verified')))
    ),
  ]);

  return {
    settings: settingsSnap.exists()
      ? buildSettingsPayload(settingsSnap.data() as SiteSettings)
      : DEFAULT_SETTINGS,
    executives: !execSnap.empty ? execSnap.docs.map((d) => d.data() as Executive) : INITIAL_EXECUTIVES,
    staff: !staffSnap.empty ? staffSnap.docs.map((d) => d.data() as StaffMember) : INITIAL_STAFF,
    rescuePersonnel: !rescueSnap.empty ? rescueSnap.docs.map((d) => d.data() as RescuePersonnel) : INITIAL_RESCUE,
    news: newsSnap.docs.map((d) => d.data() as NewsItem).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    activities: !actSnap.empty
      ? actSnap.docs.map((d) => d.data() as ActivityItem).sort((a, b) => b.eventDate.localeCompare(a.eventDate))
      : INITIAL_ACTIVITIES,
    annualEvents: evtSnap.docs.map((d) => d.data() as AnnualEvent).sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
    donations: pubDonSnap.docs
      .map((d) => ({ ...(d.data() as DonationRecord), slipUrl: '', note: '' }))
      .sort((a, b) => b.donatedAt.localeCompare(a.donatedAt)),
    photoAlbums: !albSnap.empty
      ? albSnap.docs.map((d) => d.data() as PhotoAlbum).sort((a, b) => b.eventDate.localeCompare(a.eventDate))
      : INITIAL_PHOTO_ALBUMS,
    gallery: !galSnap.empty
      ? galSnap.docs.map((d) => d.data() as GalleryItem).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      : INITIAL_GALLERY,
    mediaFiles: !medSnap.empty
      ? medSnap.docs.map((d) => d.data() as MediaFile).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      : INITIAL_MEDIA_FILES,
    monthlyStats: !statsSnap.empty
      ? statsSnap.docs
          .map((d) => d.data() as MonthlyStat)
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      : INITIAL_MONTHLY_STATS,
    visitorCount: metricsSnap.exists() ? Number(metricsSnap.data().visitorCount) || 0 : 0,
    lastUpdatedAt: new Date().toISOString(),
  };
}

export async function refreshAdminFromServer(role: AdminRole): Promise<AdminPrivateSlices> {
  const out: AdminPrivateSlices = {};
  try {
    if (role === 'Super Admin' || role === 'Admin' || role === 'ประชาสัมพันธ์') {
      const s = await getDocsFromServer(collection(db, 'news'));
      out.news = s.docs.map((d) => d.data() as NewsItem).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    }
    if (role === 'Super Admin' || role === 'Admin' || role === 'การเงิน') {
      const s = await getDocsFromServer(collection(db, 'donations'));
      out.donations = s.docs.map((d) => d.data() as DonationRecord).sort((a, b) => b.donatedAt.localeCompare(a.donatedAt));
    }
    if (role === 'Super Admin' || role === 'Admin' || role === 'หัวหน้ากู้ชีพ') {
      const [vs, cs] = await Promise.all([
        getDocsFromServer(collection(db, 'volunteers')),
        getDocsFromServer(collection(db, 'contacts')),
      ]);
      out.volunteers = vs.docs.map((d) => d.data() as VolunteerApplication).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
      out.contacts = cs.docs.map((d) => d.data() as ContactMessage).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
    }
    if (role === 'Super Admin' || role === 'Admin') {
      const [al, bk] = await Promise.all([
        getDocsFromServer(query(collection(db, 'audit_logs'), orderBy('timestamp', 'desc'), limit(300))),
        getDocsFromServer(query(collection(db, 'backups'), orderBy('createdAt', 'desc'), limit(30))),
      ]);
      out.auditLogs = al.docs.map((d) => d.data() as AuditLogEntry);
      out.backups = bk.docs.map((d) => d.data() as BackupSnapshotEntry);
    }
    if (role === 'Super Admin') {
      const [ad, el] = await Promise.all([
        getDocsFromServer(collection(db, 'admin_directory')),
        getDocsFromServer(query(collection(db, 'error_logs'), orderBy('createdAt', 'desc'), limit(100))),
      ]);
      out.adminUsers = ad.docs.map((d) => d.data() as AdminUserPublic);
      out.errorLogs = el.docs.map((d) => d.data() as ErrorLogEntry);
    }
    return out;
  } catch (err) {
    await logSystemError('cache_refresh', 'refreshAdminFromServer', 'admin_state', err);
    throw err;
  }
}

// =========================================================
// PUBLIC ACTIONS
// =========================================================
export async function incrementVisitorCount(): Promise<void> {
  const ref = doc(db, 'site_metrics', 'visitors');
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists() ? Number(snap.data().visitorCount) || 0 : 0;
      tx.set(ref, {
        visitorCount: current + 1,
        updatedAt: new Date().toISOString(),
      });
    });
  } catch {
    // Non-critical public metric
  }
}

export async function submitPublicDonation(input: {
  donorName: string;
  amount: number;
  purpose: DonationRecord['purpose'];
  channel: DonationRecord['channel'];
  slipUrl: string;
  note: string;
}): Promise<DonationRecord> {
  const donorName = sanitizeStr(input.donorName, 160);
  const amount = Number(input.amount);
  if (!donorName || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('กรุณาระบุชื่อผู้บริจาคและจำนวนเงินให้ถูกต้อง');
  }
  const id = genId('don');
  const receiptNo = `RKL-${new Date().getFullYear() + 543}-${String(Date.now()).slice(-4)}`;
  const record: DonationRecord = {
    id,
    receiptNo,
    donorName,
    amount,
    purpose: (sanitizeStr(input.purpose, 100) as DonationRecord['purpose']) || 'ทั่วไป',
    channel: (sanitizeStr(input.channel, 100) as DonationRecord['channel']) || 'QR e-Donation',
    donatedAt: new Date().toISOString().slice(0, 10),
    slipUrl: sanitizeSafeUrl(input.slipUrl),
    status: 'pending',
    note: sanitizeStr(input.note, 500),
  };

  try {
    await setDoc(doc(db, 'donations', id), {
      ...record,
      createdAt: serverTimestamp(),
    });
    return record;
  } catch (err) {
    await logSystemError('public', 'submitPublicDonation', `donations/${id}`, err);
    handleFirestoreError(err, OperationType.CREATE, `donations/${id}`);
  }
}

export async function submitPublicVolunteer(input: {
  fullName: string;
  nationalId: string;
  birthDate: string;
  address: string;
  phone: string;
  email: string;
  skills: string;
  documentUrl: string;
}): Promise<VolunteerApplication> {
  const fullName = sanitizeStr(input.fullName, 160);
  const nationalId = sanitizeStr(input.nationalId, 30);
  const address = sanitizeStr(input.address, 500);
  const phone = sanitizeStr(input.phone, 40);
  if (!fullName || !nationalId || !phone || !address) {
    throw new Error('กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน');
  }

  const id = genId('vol');
  const item: VolunteerApplication = {
    id,
    fullName,
    nationalId,
    birthDate: sanitizeStr(input.birthDate, 30),
    address,
    phone,
    email: sanitizeStr(input.email, 120),
    skills: sanitizeStr(input.skills, 500),
    documentUrl: sanitizeSafeUrl(input.documentUrl),
    status: 'pending',
    submittedAt: new Date().toISOString(),
    adminNote: '',
  };

  try {
    await setDoc(doc(db, 'volunteers', id), item);
    return item;
  } catch (err) {
    await logSystemError('public', 'submitPublicVolunteer', `volunteers/${id}`, err);
    handleFirestoreError(err, OperationType.CREATE, `volunteers/${id}`);
  }
}

export async function submitPublicContact(input: {
  type: 'contact' | 'emergency';
  name: string;
  phone: string;
  email: string;
  subject: string;
  details: string;
  location: string;
}): Promise<ContactMessage> {
  const name = sanitizeStr(input.name, 160);
  const phone = sanitizeStr(input.phone, 40);
  const subject = sanitizeStr(input.subject, 200);
  const details = sanitizeStr(input.details, 2000);
  if (!name || !phone || !subject || !details) {
    throw new Error('กรุณากรอกชื่อ เบอร์โทร หัวข้อ และรายละเอียดให้ครบถ้วน');
  }

  const id = genId('msg');
  const item: ContactMessage = {
    id,
    type: input.type === 'emergency' ? 'emergency' : 'contact',
    name,
    phone,
    email: sanitizeStr(input.email, 120),
    subject,
    details,
    location: sanitizeStr(input.location, 300),
    status: 'new',
    submittedAt: new Date().toISOString(),
    adminNote: '',
  };

  try {
    await setDoc(doc(db, 'contacts', id), item);
    return item;
  } catch (err) {
    await logSystemError('public', 'submitPublicContact', `contacts/${id}`, err);
    handleFirestoreError(err, OperationType.CREATE, `contacts/${id}`);
  }
}

// =========================================================
// ADMIN TRANSACTIONAL MUTATIONS + AUDIT LOG
// =========================================================
export async function saveSiteSettingsTx(
  actor: ActiveAdminContext,
  nextSettings: SiteSettings,
  isAutoSave = false
): Promise<void> {
  const payload = buildSettingsPayload(nextSettings);
  const audit = buildAuditDoc(
    actor,
    isAutoSave ? 'บันทึกอัตโนมัติ: ตั้งค่าองค์กร' : 'แก้ไขการตั้งค่าองค์กร',
    'SiteSettings'
  );
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'site_settings', 'main'), payload);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'saveSiteSettingsTx', 'site_settings/main', err);
    handleFirestoreError(err, OperationType.WRITE, 'site_settings/main');
  }
}

export async function saveMonthlyStatsTx(
  actor: ActiveAdminContext,
  stats: MonthlyStat[],
  isAutoSave = false
): Promise<void> {
  const audit = buildAuditDoc(
    actor,
    isAutoSave ? 'บันทึกอัตโนมัติ: สถิติรายเดือน' : 'อัปเดตสถิติรายเดือน',
    'MonthlyStats'
  );
  try {
    const batch = writeBatch(db);
    stats.forEach((m, idx) => {
      const id = sanitizeStr(m.id, 40) || `ms-${idx + 1}`;
      const row: MonthlyStat = {
        id,
        monthLabel: sanitizeStr(m.monthLabel, 20) || `เดือน ${idx + 1}`,
        yearBe: Number(m.yearBe) || 2569,
        emsCases: Math.max(0, Math.round(Number(m.emsCases) || 0)),
        rescueCases: Math.max(0, Math.round(Number(m.rescueCases) || 0)),
        reliefCases: Math.max(0, Math.round(Number(m.reliefCases) || 0)),
        sortOrder: m.sortOrder ?? idx + 1,
      };
      batch.set(doc(db, 'monthly_stats', id), row);
    });
    batch.set(doc(db, 'audit_logs', audit.id), audit);
    await batch.commit();
  } catch (err) {
    await logSystemError('admin', 'saveMonthlyStatsTx', 'monthly_stats', err);
    handleFirestoreError(err, OperationType.WRITE, 'monthly_stats');
  }
}

export async function upsertExecutiveTx(
  actor: ActiveAdminContext,
  input: Omit<Executive, 'id'>,
  editingId?: string
): Promise<Executive> {
  const id = editingId || genId('exec');
  const item: Executive = {
    id,
    name: sanitizeStr(input.name, 160),
    roleTier: input.roleTier || 'advisor',
    positionTitle: sanitizeStr(input.positionTitle, 160),
    bio: sanitizeStr(input.bio, 1500),
    contact: sanitizeStr(input.contact, 160),
    photoUrl: sanitizeSafeUrl(input.photoUrl),
    sortOrder: Number.isFinite(Number(input.sortOrder)) ? Math.round(Number(input.sortOrder)) : 1,
  };
  if (!item.name || !item.positionTitle) throw new Error('กรุณาระบุชื่อและตำแหน่ง');
  const audit = buildAuditDoc(actor, editingId ? 'แก้ไขคณะผู้บริหาร' : 'เพิ่มคณะผู้บริหาร', item.name);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'executives', id), item);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return item;
  } catch (err) {
    await logSystemError('admin', 'upsertExecutiveTx', `executives/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `executives/${id}`);
  }
}

export async function deleteExecutiveTx(actor: ActiveAdminContext, id: string, label?: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบคณะผู้บริหาร', label || id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'executives', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteExecutiveTx', `executives/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `executives/${id}`);
  }
}

export async function upsertStaffTx(
  actor: ActiveAdminContext,
  input: Omit<StaffMember, 'id'>,
  editingId?: string
): Promise<StaffMember> {
  const id = editingId || genId('staff');
  const item: StaffMember = {
    id,
    employeeCode: sanitizeStr(input.employeeCode, 40) || `RKL-${String(Date.now()).slice(-3)}`,
    name: sanitizeStr(input.name, 160),
    position: sanitizeStr(input.position, 160),
    department: input.department || 'ฝ่ายธุรการ',
    phone: sanitizeStr(input.phone, 60),
    email: sanitizeStr(input.email, 120),
    photoUrl: sanitizeSafeUrl(input.photoUrl),
    systemRole: sanitizeStr(input.systemRole, 60),
    sortOrder: Number.isFinite(Number(input.sortOrder)) ? Math.round(Number(input.sortOrder)) : 1,
  };
  if (!item.name || !item.position) throw new Error('กรุณาระบุชื่อและตำแหน่งพนักงาน');
  const audit = buildAuditDoc(actor, editingId ? 'แก้ไขข้อมูลพนักงาน' : 'เพิ่มข้อมูลพนักงาน', item.name);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'staff_members', id), item);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return item;
  } catch (err) {
    await logSystemError('admin', 'upsertStaffTx', `staff_members/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `staff_members/${id}`);
  }
}

export async function deleteStaffTx(actor: ActiveAdminContext, id: string, label?: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบข้อมูลพนักงาน', label || id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'staff_members', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteStaffTx', `staff_members/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `staff_members/${id}`);
  }
}

export async function upsertRescueTx(
  actor: ActiveAdminContext,
  input: Omit<RescuePersonnel, 'id'>,
  editingId?: string
): Promise<RescuePersonnel> {
  const id = editingId || genId('res');
  const item: RescuePersonnel = {
    id,
    officerCode: sanitizeStr(input.officerCode, 40) || `EMT-${String(Date.now()).slice(-3)}`,
    name: sanitizeStr(input.name, 160),
    emtLevel: sanitizeStr(input.emtLevel, 80) || 'EMT',
    position: sanitizeStr(input.position, 160),
    unit: input.unit || '401',
    shift: sanitizeStr(input.shift, 100),
    ambulanceCode: sanitizeStr(input.ambulanceCode, 80),
    radioCallsign: sanitizeStr(input.radioCallsign, 80),
    phone: sanitizeStr(input.phone, 60),
    photoUrl: sanitizeSafeUrl(input.photoUrl),
    sortOrder: Number.isFinite(Number(input.sortOrder)) ? Math.round(Number(input.sortOrder)) : 1,
  };
  if (!item.name) throw new Error('กรุณาระบุชื่อเจ้าหน้าที่กู้ชีพ');
  const audit = buildAuditDoc(actor, editingId ? 'แก้ไขเจ้าหน้าที่กู้ชีพ' : 'เพิ่มเจ้าหน้าที่กู้ชีพ', item.name);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'rescue_personnel', id), item);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return item;
  } catch (err) {
    await logSystemError('admin', 'upsertRescueTx', `rescue_personnel/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `rescue_personnel/${id}`);
  }
}

export async function deleteRescueTx(actor: ActiveAdminContext, id: string, label?: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบเจ้าหน้าที่กู้ชีพ', label || id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'rescue_personnel', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteRescueTx', `rescue_personnel/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `rescue_personnel/${id}`);
  }
}

export async function upsertNewsTx(
  actor: ActiveAdminContext,
  input: Partial<NewsItem> & { title: string },
  editing?: NewsItem | null
): Promise<NewsItem> {
  const id = editing?.id || genId('news');
  const rawVideoUrl = input.videoUrl !== undefined ? sanitizeSafeUrl(input.videoUrl) : editing?.videoUrl || '';
  const rawVideoType =
    input.videoType !== undefined ? input.videoType : editing?.videoType || '';
  const item: NewsItem = {
    id,
    title: sanitizeStr(input.title, 250),
    summary: input.summary !== undefined ? sanitizeStr(input.summary, 600) : editing?.summary || '',
    content: input.content !== undefined ? sanitizeStr(input.content, 10000) : editing?.content || '',
    coverImageUrl:
      input.coverImageUrl !== undefined ? sanitizeSafeUrl(input.coverImageUrl) : editing?.coverImageUrl || '',
    galleryUrls:
      input.galleryUrls !== undefined ? sanitizeUrlArray(input.galleryUrls) : editing?.galleryUrls || [],
    pdfUrl: input.pdfUrl !== undefined ? sanitizeSafeUrl(input.pdfUrl) : editing?.pdfUrl || '',
    videoUrl: rawVideoUrl,
    videoType: rawVideoUrl
      ? (['upload', 'youtube', 'facebook'].includes(rawVideoType || '') ? rawVideoType : 'upload')
      : '',
    isPinned: typeof input.isPinned === 'boolean' ? input.isPinned : Boolean(editing?.isPinned),
    publishedAt: sanitizeStr(input.publishedAt, 30) || editing?.publishedAt || new Date().toISOString().slice(0, 10),
    isPublished: typeof input.isPublished === 'boolean' ? input.isPublished : editing?.isPublished ?? true,
    isApproved: typeof input.isApproved === 'boolean' ? input.isApproved : editing?.isApproved ?? true,
    authorName: sanitizeStr(input.authorName || editing?.authorName || actor.fullName, 120),
  };
  if (!item.title) throw new Error('กรุณาระบุหัวข้อข่าว');
  const audit = buildAuditDoc(actor, editing ? 'แก้ไขข่าวประชาสัมพันธ์' : 'เพิ่มข่าวประชาสัมพันธ์', item.title);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'news', id), item);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return item;
  } catch (err) {
    await logSystemError('admin', 'upsertNewsTx', `news/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `news/${id}`);
  }
}

export async function deleteNewsTx(actor: ActiveAdminContext, id: string, title?: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบข่าวประชาสัมพันธ์', title || id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'news', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteNewsTx', `news/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `news/${id}`);
  }
}

export async function upsertActivityTx(
  actor: ActiveAdminContext,
  input: Omit<ActivityItem, 'id'>,
  editingId?: string
): Promise<ActivityItem> {
  const id = editingId || genId('act');
  const item: ActivityItem = {
    id,
    title: sanitizeStr(input.title, 250),
    description: sanitizeStr(input.description, 5000),
    category: input.category || 'ช่วยเหลือผู้ประสบอัคคีภัย',
    eventDate: sanitizeStr(input.eventDate, 30) || new Date().toISOString().slice(0, 10),
    eventTime: sanitizeStr(input.eventTime, 40),
    location: sanitizeStr(input.location, 300),
    participantCount: Math.max(0, Math.round(Number(input.participantCount) || 0)),
    mapUrl: sanitizeSafeUrl(input.mapUrl),
    galleryUrls: sanitizeUrlArray(input.galleryUrls),
    videoUrls: sanitizeUrlArray(input.videoUrls, 10),
  };
  if (!item.title) throw new Error('กรุณาระบุชื่อกิจกรรม');
  const audit = buildAuditDoc(actor, editingId ? 'แก้ไขกิจกรรมมูลนิธิ' : 'เพิ่มกิจกรรมมูลนิธิ', item.title);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'activities', id), item);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return item;
  } catch (err) {
    await logSystemError('admin', 'upsertActivityTx', `activities/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `activities/${id}`);
  }
}

export async function deleteActivityTx(actor: ActiveAdminContext, id: string, title?: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบกิจกรรมมูลนิธิ', title || id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'activities', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteActivityTx', `activities/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `activities/${id}`);
  }
}

export async function upsertAnnualEventTx(
  actor: ActiveAdminContext,
  input: Omit<AnnualEvent, 'id'>,
  editingId?: string
): Promise<AnnualEvent> {
  const id = editingId || genId('evt');
  const item: AnnualEvent = {
    id,
    title: sanitizeStr(input.title, 250),
    description: sanitizeStr(input.description, 3000),
    eventDate: sanitizeStr(input.eventDate, 30) || new Date().toISOString().slice(0, 10),
    endDate: sanitizeStr(input.endDate, 30),
    location: sanitizeStr(input.location, 300),
    isPinned: Boolean(input.isPinned),
    imageUrl: sanitizeSafeUrl(input.imageUrl),
    pdfUrl: sanitizeSafeUrl(input.pdfUrl),
  };
  if (!item.title) throw new Error('กรุณาระบุชื่องานประจำปี');
  const audit = buildAuditDoc(actor, editingId ? 'แก้ไขงานประจำปี' : 'เพิ่มงานประจำปี', item.title);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'annual_events', id), item);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return item;
  } catch (err) {
    await logSystemError('admin', 'upsertAnnualEventTx', `annual_events/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `annual_events/${id}`);
  }
}

export async function deleteAnnualEventTx(actor: ActiveAdminContext, id: string, title?: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบงานประจำปี', title || id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'annual_events', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteAnnualEventTx', `annual_events/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `annual_events/${id}`);
  }
}

export async function upsertDonationTx(
  actor: ActiveAdminContext,
  input: Partial<DonationRecord>,
  editing?: DonationRecord | null
): Promise<DonationRecord> {
  const id = editing?.id || genId('don');
  const amount = Number(input.amount !== undefined ? input.amount : editing?.amount);
  const donorName = sanitizeStr(input.donorName !== undefined ? input.donorName : editing?.donorName, 160);
  if (!donorName || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('กรุณาระบุชื่อผู้บริจาคและจำนวนเงินให้ถูกต้อง');
  }
  const status = (input.status || editing?.status || 'verified') as DonationRecord['status'];
  const record: DonationRecord = {
    id,
    receiptNo:
      sanitizeStr(input.receiptNo !== undefined ? input.receiptNo : editing?.receiptNo, 60) ||
      `RKL-${new Date().getFullYear() + 543}-${String(Date.now()).slice(-4)}`,
    donorName,
    amount,
    purpose: (input.purpose || editing?.purpose || 'ทั่วไป') as DonationRecord['purpose'],
    channel: (input.channel || editing?.channel || 'เงินสด') as DonationRecord['channel'],
    donatedAt:
      sanitizeStr(input.donatedAt !== undefined ? input.donatedAt : editing?.donatedAt, 30) ||
      new Date().toISOString().slice(0, 10),
    slipUrl: input.slipUrl !== undefined ? sanitizeSafeUrl(input.slipUrl) : editing?.slipUrl || '',
    status,
    note: input.note !== undefined ? sanitizeStr(input.note, 500) : editing?.note || '',
  };

  const audit = buildAuditDoc(
    actor,
    editing ? 'แก้ไข/ตรวจสอบรายการบริจาค' : 'บันทึกรายการบริจาค',
    `${record.receiptNo} (${record.donorName})`
  );

  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'donations', id), record, { merge: true });
      if (record.status === 'verified') {
        tx.set(doc(db, 'public_donations', id), {
          id: record.id,
          receiptNo: record.receiptNo,
          donorName: record.donorName,
          amount: record.amount,
          purpose: record.purpose,
          channel: record.channel,
          donatedAt: record.donatedAt,
          status: 'verified',
        });
      } else {
        tx.delete(doc(db, 'public_donations', id));
      }
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return record;
  } catch (err) {
    await logSystemError('admin', 'upsertDonationTx', `donations/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `donations/${id}`);
  }
}

export async function deleteDonationTx(actor: ActiveAdminContext, id: string, receiptNo?: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบรายการบริจาค', receiptNo || id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'donations', id));
      tx.delete(doc(db, 'public_donations', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteDonationTx', `donations/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `donations/${id}`);
  }
}

// =========================================================
// PHOTO ALBUMS, GALLERY & MEDIA LIBRARY MUTATIONS
// =========================================================
export async function upsertPhotoAlbumTx(
  actor: ActiveAdminContext,
  input: Partial<PhotoAlbum> & { title: string },
  editing?: PhotoAlbum | null
): Promise<PhotoAlbum> {
  const id = editing?.id || genId('alb');
  const item: PhotoAlbum = {
    id,
    title: sanitizeStr(input.title, 200),
    description:
      input.description !== undefined ? sanitizeStr(input.description, 1500) : editing?.description || '',
    category: (input.category || editing?.category || 'ช่วยเหลือประชาชน') as PhotoAlbum['category'],
    eventDate:
      sanitizeStr(input.eventDate, 30) || editing?.eventDate || new Date().toISOString().slice(0, 10),
    coverImageUrl:
      input.coverImageUrl !== undefined
        ? sanitizeSafeUrl(input.coverImageUrl)
        : editing?.coverImageUrl || '',
    allowDownload:
      typeof input.allowDownload === 'boolean' ? input.allowDownload : editing?.allowDownload ?? true,
    createdBy: editing ? sanitizeStr(editing.createdBy ?? '', 160) : sanitizeStr(actor.fullName || actor.email, 160),
    createdAt: editing ? sanitizeStr(editing.createdAt, 40) || new Date().toISOString() : new Date().toISOString(),
  };
  if (!item.title) throw new Error('กรุณาระบุชื่ออัลบั้มรูปภาพ');

  const audit = buildAuditDoc(actor, editing ? 'แก้ไขอัลบั้มรูปภาพ' : 'สร้างอัลบั้มรูปภาพ', item.title);
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'photo_albums', id);
      const snap = await tx.get(ref);
      const payload: PhotoAlbum = snap.exists()
        ? {
            ...item,
            createdBy: sanitizeStr((snap.data() as PhotoAlbum).createdBy ?? '', 160),
            createdAt: sanitizeStr((snap.data() as PhotoAlbum).createdAt, 40) || item.createdAt,
          }
        : item;
      tx.set(ref, payload);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return item;
  } catch (err) {
    await logSystemError('admin', 'upsertPhotoAlbumTx', `photo_albums/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `photo_albums/${id}`);
  }
}

export async function deletePhotoAlbumTx(
  actor: ActiveAdminContext,
  id: string,
  title?: string
): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบอัลบั้มรูปภาพ', title || id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'photo_albums', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deletePhotoAlbumTx', `photo_albums/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `photo_albums/${id}`);
  }
}

export async function setAlbumCoverTx(
  actor: ActiveAdminContext,
  album: PhotoAlbum,
  photo: GalleryItem,
  albumPhotos: GalleryItem[]
): Promise<void> {
  const coverUrl = sanitizeSafeUrl(photo.imageUrl);
  if (!coverUrl) throw new Error('ไม่พบ URL รูปภาพสำหรับตั้งเป็นปกอัลบั้ม');
  const audit = buildAuditDoc(actor, 'เปลี่ยนภาพปกอัลบั้ม', `${album.title} -> ${photo.title}`);
  try {
    await runTransaction(db, async (tx) => {
      const albumRef = doc(db, 'photo_albums', album.id);
      const albumSnap = await tx.get(albumRef);
      if (albumSnap.exists()) {
        tx.update(albumRef, { coverImageUrl: coverUrl });
      }
      const targetRefs = albumPhotos
        .filter((gp) => gp.id === photo.id || gp.isCover)
        .map((gp) => ({ id: gp.id, isCover: gp.id === photo.id }));
      for (const target of targetRefs) {
        const gRef = doc(db, 'gallery', target.id);
        const gSnap = await tx.get(gRef);
        if (gSnap.exists()) {
          tx.update(gRef, { isCover: target.isCover });
        }
      }
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'setAlbumCoverTx', `photo_albums/${album.id}`, err);
    handleFirestoreError(err, OperationType.UPDATE, `photo_albums/${album.id}`);
  }
}

export interface GalleryBatchUploadRow {
  title: string;
  category: GalleryItem['category'];
  imageUrl: string;
  thumbnailUrl?: string;
  albumId?: string;
  description?: string;
  eventDate?: string;
  allowDownload?: boolean;
  fileSize?: number;
  fileName?: string;
  mimeType?: string;
  resolution?: string;
  isCover?: boolean;
}

export async function addGalleryItemsTx(
  actor: ActiveAdminContext,
  rows: GalleryBatchUploadRow[],
  albumToUpdate?: PhotoAlbum | null
): Promise<GalleryItem[]> {
  const createdGallery: GalleryItem[] = [];
  const createdMedia: MediaFile[] = [];
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  for (const row of rows) {
    const imageUrl = sanitizeSafeUrl(row.imageUrl);
    if (!imageUrl) continue;
    const galId = genId('gal');
    const medId = genId('med');
    const thumbUrl = sanitizeSafeUrl(row.thumbnailUrl) || imageUrl;
    const title = sanitizeStr(row.title, 200) || 'ภาพกิจกรรมมูลนิธิร่วมกุศลสมุทรปราการ';
    const category = row.category || 'ช่วยเหลือประชาชน';
    const eventDate = sanitizeStr(row.eventDate, 30) || today;
    const allowDownload = row.allowDownload ?? true;
    const fileSize = Math.max(0, Math.round(Number(row.fileSize) || 0));
    const description = sanitizeStr(row.description, 1500);
    const albumId = sanitizeStr(row.albumId, 128);

    createdGallery.push({
      id: galId,
      title,
      category,
      imageUrl,
      thumbnailUrl: thumbUrl,
      albumId,
      description,
      eventDate,
      allowDownload,
      fileSize,
      mediaFileId: medId,
      isCover: Boolean(row.isCover),
      uploadedAt: eventDate.slice(0, 30),
    });

    createdMedia.push({
      id: medId,
      title,
      fileName: sanitizeStr(row.fileName, 250) || imageUrl.split('/').pop() || `${galId}.jpg`,
      mediaType: 'image',
      mimeType: sanitizeStr(row.mimeType, 120) || 'image/jpeg',
      fileSize,
      url: imageUrl,
      thumbnailUrl: thumbUrl,
      category,
      albumId,
      description: sanitizeStr(description || title, 2000),
      eventDate,
      resolution: sanitizeStr(row.resolution, 60),
      durationSec: 0,
      viewCount: 0,
      allowDownload,
      uploadedBy: sanitizeStr(actor.fullName || actor.email, 160),
      uploadedAt: nowIso,
      sourceKind:
        imageUrl.startsWith('/uploads/') || imageUrl.startsWith('/fb-media/') ? 'upload' : 'external',
    });
  }

  if (createdGallery.length === 0) throw new Error('กรุณาอัปโหลดรูปภาพอย่างน้อย 1 รูป');

  const audit = buildAuditDoc(actor, 'เพิ่มภาพในคลังภาพและคลังสื่อกลาง', `${createdGallery.length} รูป`);
  try {
    // Firestore writeBatch supports max 500 ops; each gallery item creates 2 docs -> chunk by 200 items max
    const CHUNK_ITEMS = 200;
    const chosenCover =
      createdGallery.find((g) => g.isCover) || (!albumToUpdate?.coverImageUrl ? createdGallery[0] : null);

    for (let start = 0; start < createdGallery.length; start += CHUNK_ITEMS) {
      const end = Math.min(createdGallery.length, start + CHUNK_ITEMS);
      const isLastChunk = end === createdGallery.length;
      const batch = writeBatch(db);
      for (let i = start; i < end; i++) {
        batch.set(doc(db, 'gallery', createdGallery[i].id), createdGallery[i]);
        batch.set(doc(db, 'media_files', createdMedia[i].id), createdMedia[i]);
      }
      if (isLastChunk) {
        if (albumToUpdate && chosenCover) {
          batch.update(doc(db, 'photo_albums', albumToUpdate.id), {
            coverImageUrl: chosenCover.imageUrl,
          });
        }
        batch.set(doc(db, 'audit_logs', audit.id), audit);
      }
      await batch.commit();
    }
    return createdGallery;
  } catch (err) {
    await logSystemError('admin', 'addGalleryItemsTx', 'gallery', err);
    handleFirestoreError(err, OperationType.CREATE, 'gallery');
  }
}

export async function updateGalleryItemTx(
  actor: ActiveAdminContext,
  editing: GalleryItem,
  input: {
    title: string;
    category: GalleryItem['category'];
    imageUrl: string;
    description?: string;
    eventDate?: string;
    albumId?: string;
    allowDownload?: boolean;
  }
): Promise<void> {
  const item: GalleryItem = {
    ...editing,
    title: sanitizeStr(input.title, 200) || editing.title,
    category: input.category || editing.category,
    imageUrl: sanitizeSafeUrl(input.imageUrl) || editing.imageUrl,
    thumbnailUrl: sanitizeSafeUrl(editing.thumbnailUrl) || sanitizeSafeUrl(input.imageUrl) || editing.imageUrl,
    description:
      input.description !== undefined ? sanitizeStr(input.description, 1500) : editing.description || '',
    eventDate:
      input.eventDate !== undefined ? sanitizeStr(input.eventDate, 30) : editing.eventDate || editing.uploadedAt,
    albumId: input.albumId !== undefined ? sanitizeStr(input.albumId, 128) : editing.albumId || '',
    allowDownload:
      typeof input.allowDownload === 'boolean' ? input.allowDownload : editing.allowDownload ?? true,
    fileSize: Math.max(0, Math.round(Number(editing.fileSize) || 0)),
    uploadedAt: sanitizeStr(editing.uploadedAt, 30) || new Date().toISOString().slice(0, 10),
  };
  const audit = buildAuditDoc(actor, 'แก้ไขข้อมูลคลังภาพ', item.title);
  try {
    await runTransaction(db, async (tx) => {
      let mediaExists = false;
      let mediaEventDate = '';
      if (item.mediaFileId) {
        const ms = await tx.get(doc(db, 'media_files', item.mediaFileId));
        if (ms.exists()) {
          mediaExists = true;
          mediaEventDate = (ms.data() as MediaFile).eventDate || '';
        }
      }
      tx.set(doc(db, 'gallery', item.id), item);
      if (mediaExists && item.mediaFileId) {
        tx.update(doc(db, 'media_files', item.mediaFileId), {
          title: item.title,
          category: item.category,
          description: sanitizeStr(item.description || item.title, 2000),
          eventDate: item.eventDate || mediaEventDate,
          albumId: item.albumId || '',
          allowDownload: item.allowDownload ?? true,
        });
      }
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'updateGalleryItemTx', `gallery/${item.id}`, err);
    handleFirestoreError(err, OperationType.UPDATE, `gallery/${item.id}`);
  }
}

export async function deleteGalleryItemTx(
  actor: ActiveAdminContext,
  id: string,
  linkedMediaId?: string
): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบภาพในคลังภาพ', id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'gallery', id));
      if (linkedMediaId) {
        tx.delete(doc(db, 'media_files', linkedMediaId));
      }
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteGalleryItemTx', `gallery/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `gallery/${id}`);
  }
}

export async function upsertMediaFileTx(
  actor: ActiveAdminContext,
  input: Partial<MediaFile> & { title: string; url: string; mediaType: MediaFile['mediaType'] },
  editing?: MediaFile | null
): Promise<MediaFile> {
  const id = editing?.id || genId('med');
  const cleanUrl = sanitizeSafeUrl(input.url);
  if (!cleanUrl) throw new Error('กรุณาระบุไฟล์หรือลิงก์สื่อที่ถูกต้อง');
  const title = sanitizeStr(input.title, 200);
  if (!title) throw new Error('กรุณาระบุชื่อสื่อหรือหัวข้อ');

  const item: MediaFile = {
    id,
    title,
    fileName:
      sanitizeStr(input.fileName, 250) ||
      editing?.fileName ||
      cleanUrl.split('/').pop() ||
      `${id}`,
    mediaType: input.mediaType || editing?.mediaType || 'document',
    mimeType: sanitizeStr(input.mimeType, 120) || editing?.mimeType || '',
    fileSize:
      input.fileSize !== undefined
        ? Math.max(0, Math.round(Number(input.fileSize) || 0))
        : Math.max(0, Math.round(Number(editing?.fileSize) || 0)),
    url: cleanUrl,
    thumbnailUrl:
      input.thumbnailUrl !== undefined
        ? sanitizeSafeUrl(input.thumbnailUrl)
        : editing?.thumbnailUrl || '',
    category: sanitizeStr(input.category, 80) || editing?.category || 'วิดีโอภารกิจ',
    albumId: input.albumId !== undefined ? sanitizeStr(input.albumId, 128) : editing?.albumId || '',
    description:
      input.description !== undefined ? sanitizeStr(input.description, 2000) : editing?.description || '',
    eventDate:
      sanitizeStr(input.eventDate, 30) || editing?.eventDate || new Date().toISOString().slice(0, 10),
    resolution:
      input.resolution !== undefined ? sanitizeStr(input.resolution, 60) : editing?.resolution || '',
    durationSec:
      input.durationSec !== undefined
        ? Math.max(0, Math.round(Number(input.durationSec) || 0))
        : Math.max(0, Math.round(Number(editing?.durationSec) || 0)),
    viewCount:
      input.viewCount !== undefined
        ? Math.max(0, Math.round(Number(input.viewCount) || 0))
        : Math.max(0, Math.round(Number(editing?.viewCount) || 0)),
    allowDownload:
      typeof input.allowDownload === 'boolean' ? input.allowDownload : editing?.allowDownload ?? true,
    uploadedBy: editing ? sanitizeStr(editing.uploadedBy ?? '', 160) : sanitizeStr(actor.fullName || actor.email, 160),
    uploadedAt: editing ? sanitizeStr(editing.uploadedAt, 40) || new Date().toISOString() : new Date().toISOString(),
    sourceKind:
      input.sourceKind ||
      editing?.sourceKind ||
      (cleanUrl.startsWith('/uploads/') || cleanUrl.startsWith('/fb-media/') ? 'upload' : 'external'),
  };

  const audit = buildAuditDoc(
    actor,
    editing ? 'แก้ไขข้อมูลสื่อในคลังสื่อกลาง' : 'เพิ่มสื่อเข้าสู่คลังสื่อกลาง',
    item.title
  );

  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'media_files', id);
      const snap = await tx.get(ref);
      const payload: MediaFile = snap.exists()
        ? {
            ...item,
            uploadedBy: sanitizeStr((snap.data() as MediaFile).uploadedBy ?? '', 160),
            uploadedAt: sanitizeStr((snap.data() as MediaFile).uploadedAt, 40) || item.uploadedAt,
          }
        : item;
      tx.set(ref, payload);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return item;
  } catch (err) {
    await logSystemError('admin', 'upsertMediaFileTx', `media_files/${id}`, err);
    handleFirestoreError(err, OperationType.WRITE, `media_files/${id}`);
  }
}

export async function deleteMediaFileTx(
  actor: ActiveAdminContext,
  media: MediaFile,
  linkedGalleryId?: string
): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบไฟล์สื่อจากคลังสื่อกลาง', `${media.title} (${media.fileName})`);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'media_files', media.id));
      if (linkedGalleryId) {
        tx.delete(doc(db, 'gallery', linkedGalleryId));
      }
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteMediaFileTx', `media_files/${media.id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `media_files/${media.id}`);
  }
}

export async function incrementMediaViewCount(mediaId: string): Promise<void> {
  if (!mediaId) return;
  const ref = doc(db, 'media_files', mediaId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const data = snap.data() as MediaFile;
      tx.update(ref, {
        viewCount: (Number(data.viewCount) || 0) + 1,
      });
    });
  } catch {
    // Non-critical public view metric
  }
}

export async function updateVolunteerTx(
  actor: ActiveAdminContext,
  current: VolunteerApplication,
  patch: { status?: VolunteerApplication['status']; adminNote?: string }
): Promise<void> {
  const next: VolunteerApplication = {
    ...current,
    status: patch.status || current.status,
    adminNote: patch.adminNote !== undefined ? sanitizeStr(patch.adminNote, 500) : current.adminNote,
  };
  const audit = buildAuditDoc(actor, 'อัปเดตสถานะอาสาสมัคร', current.fullName);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'volunteers', current.id), next);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'updateVolunteerTx', `volunteers/${current.id}`, err);
    handleFirestoreError(err, OperationType.UPDATE, `volunteers/${current.id}`);
  }
}

export async function deleteVolunteerTx(actor: ActiveAdminContext, id: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบใบสมัครอาสาสมัคร', id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'volunteers', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteVolunteerTx', `volunteers/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `volunteers/${id}`);
  }
}

export async function updateContactTx(
  actor: ActiveAdminContext,
  current: ContactMessage,
  patch: { status?: ContactMessage['status']; adminNote?: string }
): Promise<void> {
  const next: ContactMessage = {
    ...current,
    status: patch.status || current.status,
    adminNote: patch.adminNote !== undefined ? sanitizeStr(patch.adminNote, 500) : current.adminNote,
  };
  const audit = buildAuditDoc(actor, 'อัปเดตสถานะแจ้งเหตุ/ติดต่อ', current.subject);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'contacts', current.id), next);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'updateContactTx', `contacts/${current.id}`, err);
    handleFirestoreError(err, OperationType.UPDATE, `contacts/${current.id}`);
  }
}

export async function deleteContactTx(actor: ActiveAdminContext, id: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบรายการแจ้งเหตุ/ติดต่อ', id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'contacts', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteContactTx', `contacts/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `contacts/${id}`);
  }
}

export async function upsertAdminUserTx(
  actor: ActiveAdminContext,
  input: { username: string; fullName: string; email: string; role: AdminRole; active: boolean },
  allAdmins: AdminUserPublic[],
  editing?: AdminUserPublic | null
): Promise<void> {
  const email = sanitizeStr(input.email, 120).toLowerCase();
  const username = sanitizeStr(input.username, 80) || email.split('@')[0];
  const fullName = sanitizeStr(input.fullName, 160);
  const role: AdminRole = VALID_ROLES.has(input.role) ? input.role : 'Admin';
  const active = Boolean(input.active);

  if (!email || !email.includes('@') || !fullName) {
    throw new Error('กรุณาระบุอีเมล Google Account และชื่อ-นามสกุลให้ถูกต้อง');
  }

  if (editing && editing.role === 'Super Admin' && editing.active && (role !== 'Super Admin' || !active)) {
    const otherActive = allAdmins.filter((u) => u.email !== editing.email && u.role === 'Super Admin' && u.active);
    if (otherActive.length === 0) {
      throw new Error('ต้องมีผู้ดูแลระบบระดับ Super Admin ที่ใช้งานได้อย่างน้อย 1 บัญชี');
    }
  }

  const entry: AdminUserPublic = {
    id: email,
    username,
    fullName,
    email,
    role,
    active,
    createdAt: editing?.createdAt || new Date().toISOString(),
  };

  const audit = buildAuditDoc(
    actor,
    editing ? 'แก้ไขบัญชีผู้ดูแลระบบ' : 'เพิ่มบัญชีผู้ดูแลระบบ',
    `${email} (${role})`
  );

  try {
    const adminsSnap = await getDocsFromServer(
      query(collection(db, 'admins'), where('email', '==', email))
    );
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'admin_directory', email), entry);
      for (const d of adminsSnap.docs) {
        tx.update(d.ref, {
          fullName: entry.fullName,
          role: entry.role,
          active: entry.active,
        });
      }
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'upsertAdminUserTx', `admin_directory/${email}`, err);
    handleFirestoreError(err, OperationType.WRITE, `admin_directory/${email}`);
  }
}

export async function deleteAdminUserTx(
  actor: ActiveAdminContext,
  target: AdminUserPublic,
  allAdmins: AdminUserPublic[]
): Promise<void> {
  if (target.email.toLowerCase() === actor.email.toLowerCase()) {
    throw new Error('ไม่สามารถลบบัญชีที่กำลังใช้งานอยู่ได้');
  }
  if (target.role === 'Super Admin' && target.active) {
    const otherActive = allAdmins.filter((u) => u.email !== target.email && u.role === 'Super Admin' && u.active);
    if (otherActive.length === 0) {
      throw new Error('ไม่สามารถลบ Super Admin บัญชีสุดท้ายได้');
    }
  }
  const audit = buildAuditDoc(actor, 'ลบบัญชีผู้ดูแลระบบ', target.email);
  try {
    const adminsSnap = await getDocsFromServer(
      query(collection(db, 'admins'), where('email', '==', target.email.toLowerCase()))
    );
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'admin_directory', target.email.toLowerCase()));
      for (const d of adminsSnap.docs) {
        tx.delete(d.ref);
      }
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('admin', 'deleteAdminUserTx', `admin_directory/${target.email}`, err);
    handleFirestoreError(err, OperationType.DELETE, `admin_directory/${target.email}`);
  }
}

// =========================================================
// AUTO BACKUP DAILY, MANUAL SNAPSHOT, & TRANSACTIONAL RESTORE
// =========================================================
function buildBackupPayload(state: AdminAppState): BackupPayload {
  return {
    settings: state.settings,
    executives: state.executives,
    staff: state.staff,
    rescuePersonnel: state.rescuePersonnel,
    news: state.news,
    activities: state.activities,
    annualEvents: state.annualEvents,
    donations: state.donations,
    gallery: state.gallery,
    photoAlbums: state.photoAlbums,
    mediaFiles: state.mediaFiles,
    volunteers: state.volunteers,
    contacts: state.contacts,
    monthlyStats: state.monthlyStats,
    adminUsers: state.adminUsers,
    visitorCount: state.visitorCount,
  };
}

function countBackupRecords(p: BackupPayload): number {
  return (
    p.executives.length +
    p.staff.length +
    p.rescuePersonnel.length +
    p.news.length +
    p.activities.length +
    p.annualEvents.length +
    p.donations.length +
    p.gallery.length +
    (p.photoAlbums?.length || 0) +
    (p.mediaFiles?.length || 0) +
    p.volunteers.length +
    p.contacts.length +
    p.monthlyStats.length +
    p.adminUsers.length
  );
}

export async function ensureDailyAutoBackup(
  actor: ActiveAdminContext,
  state: AdminAppState
): Promise<boolean> {
  if (actor.role !== 'Super Admin' && actor.role !== 'Admin') return false;
  const today = new Date().toISOString().slice(0, 10);
  const backupId = `daily-${today}`;
  const backupRef = doc(db, 'backups', backupId);
  try {
    const existingSnap = await getDocFromServer(backupRef);
    if (existingSnap.exists()) return false;

    const payload = buildBackupPayload(state);
    const snapshot: BackupSnapshotEntry = {
      id: backupId,
      type: 'daily_auto',
      backupDate: today,
      createdBy: `${actor.fullName} (Auto Daily)`,
      createdAt: new Date().toISOString(),
      recordCount: countBackupRecords(payload),
      payload,
    };
    const audit = buildAuditDoc(actor, 'สำรองข้อมูลอัตโนมัติรายวัน (Auto Backup Daily)', backupId);

    await runTransaction(db, async (tx) => {
      const check = await tx.get(backupRef);
      if (check.exists()) return;
      tx.set(backupRef, snapshot);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return true;
  } catch (err) {
    await logSystemError('backup', 'ensureDailyAutoBackup', `backups/${backupId}`, err);
    return false;
  }
}

export async function createManualCloudBackupTx(
  actor: ActiveAdminContext,
  state: AdminAppState
): Promise<BackupSnapshotEntry> {
  const id = genId('manual');
  const today = new Date().toISOString().slice(0, 10);
  const payload = buildBackupPayload(state);
  const snapshot: BackupSnapshotEntry = {
    id,
    type: 'manual',
    backupDate: today,
    createdBy: actor.fullName,
    createdAt: new Date().toISOString(),
    recordCount: countBackupRecords(payload),
    payload,
  };
  const audit = buildAuditDoc(actor, 'สร้างจุดสำรองข้อมูลกลาง (Cloud Backup)', id);
  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'backups', id), snapshot);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
    return snapshot;
  } catch (err) {
    await logSystemError('backup', 'createManualCloudBackupTx', `backups/${id}`, err);
    handleFirestoreError(err, OperationType.CREATE, `backups/${id}`);
  }
}

export async function restoreBackupSnapshotTx(
  actor: ActiveAdminContext,
  payload: Partial<BackupPayload>,
  sourceLabel: string
): Promise<void> {
  if (actor.role !== 'Super Admin') {
    throw new Error('เฉพาะ Super Admin เท่านั้นที่สามารถกู้คืนฐานข้อมูลได้');
  }

  type Op = { type: 'set' | 'delete'; ref: ReturnType<typeof doc>; data?: Record<string, unknown> };
  const ops: Op[] = [];

  if (payload.settings) {
    ops.push({
      type: 'set',
      ref: doc(db, 'site_settings', 'main'),
      data: buildSettingsPayload(payload.settings) as unknown as Record<string, unknown>,
    });
  }
  if (typeof payload.visitorCount === 'number' && payload.visitorCount >= 0) {
    ops.push({
      type: 'set',
      ref: doc(db, 'site_metrics', 'visitors'),
      data: { visitorCount: Math.round(payload.visitorCount), updatedAt: new Date().toISOString() },
    });
  }

  const syncCollection = async (colName: string, items: { id: string }[] | undefined) => {
    if (!Array.isArray(items)) return;
    const currentSnap = await getDocsFromServer(collection(db, colName));
    const incomingIds = new Set(items.map((x) => x.id));
    for (const d of currentSnap.docs) {
      if (!incomingIds.has(d.id)) {
        ops.push({ type: 'delete', ref: d.ref });
      }
    }
    for (const item of items) {
      if (!item?.id) continue;
      ops.push({ type: 'set', ref: doc(db, colName, item.id), data: item as unknown as Record<string, unknown> });
    }
  };

  try {
    await Promise.all([
      syncCollection('executives', payload.executives),
      syncCollection('staff_members', payload.staff),
      syncCollection('rescue_personnel', payload.rescuePersonnel),
      syncCollection('news', payload.news),
      syncCollection('activities', payload.activities),
      syncCollection('annual_events', payload.annualEvents),
      syncCollection('photo_albums', payload.photoAlbums),
      syncCollection('gallery', payload.gallery),
      syncCollection('media_files', payload.mediaFiles),
      syncCollection('volunteers', payload.volunteers),
      syncCollection('contacts', payload.contacts),
      syncCollection('monthly_stats', payload.monthlyStats),
    ]);

    if (Array.isArray(payload.adminUsers)) {
      const currentAdminSnap = await getDocsFromServer(collection(db, 'admin_directory'));
      const cleanAdmins = payload.adminUsers
        .filter((a) => a.email && a.email.includes('@'))
        .map((a) => ({ ...a, id: a.email.toLowerCase(), email: a.email.toLowerCase() }));
      const incomingEmails = new Set(cleanAdmins.map((a) => a.email));
      for (const d of currentAdminSnap.docs) {
        if (!incomingEmails.has(d.id) && !BOOTSTRAP_ADMIN_EMAILS.includes(d.id)) {
          ops.push({ type: 'delete', ref: d.ref });
        }
      }
      for (const adm of cleanAdmins) {
        ops.push({ type: 'set', ref: doc(db, 'admin_directory', adm.email), data: adm as unknown as Record<string, unknown> });
      }
    }

    // Handle donations first, then public_donations so getAfter() in Firestore rules sees verified status!
    const donBatchOps: Op[] = [];
    const pubDonBatchOps: Op[] = [];
    if (Array.isArray(payload.donations)) {
      const [curDonSnap, curPubSnap] = await Promise.all([
        getDocsFromServer(collection(db, 'donations')),
        getDocsFromServer(collection(db, 'public_donations')),
      ]);
      const incomingDonIds = new Set(payload.donations.map((d) => d.id));
      for (const d of curPubSnap.docs) {
        if (!incomingDonIds.has(d.id)) {
          pubDonBatchOps.push({ type: 'delete', ref: d.ref });
        }
      }
      for (const d of curDonSnap.docs) {
        if (!incomingDonIds.has(d.id)) {
          donBatchOps.push({ type: 'delete', ref: d.ref });
        }
      }
      for (const don of payload.donations) {
        if (!don?.id) continue;
        donBatchOps.push({ type: 'set', ref: doc(db, 'donations', don.id), data: don as unknown as Record<string, unknown> });
        if (don.status === 'verified') {
          pubDonBatchOps.push({
            type: 'set',
            ref: doc(db, 'public_donations', don.id),
            data: {
              id: don.id,
              receiptNo: don.receiptNo,
              donorName: don.donorName,
              amount: don.amount,
              purpose: don.purpose,
              channel: don.channel,
              donatedAt: don.donatedAt,
              status: 'verified',
            },
          });
        } else {
          pubDonBatchOps.push({ type: 'delete', ref: doc(db, 'public_donations', don.id) });
        }
      }
    }

    const audit = buildAuditDoc(actor, 'กู้คืนข้อมูลจากจุดสำรอง (Restore Backup)', sourceLabel);
    ops.push({ type: 'set', ref: doc(db, 'audit_logs', audit.id), data: audit as unknown as Record<string, unknown> });

    const commitOps = async (list: Op[]) => {
      let i = 0;
      while (i < list.length) {
        const chunk = list.slice(i, i + 350);
        const batch = writeBatch(db);
        for (const op of chunk) {
          if (op.type === 'set' && op.data) batch.set(op.ref, op.data, { merge: true });
          else if (op.type === 'delete') batch.delete(op.ref);
        }
        await batch.commit();
        i += 350;
      }
    };

    await commitOps(ops);
    if (donBatchOps.length > 0) {
      await commitOps(donBatchOps);
    }
    if (pubDonBatchOps.length > 0) {
      await commitOps(pubDonBatchOps);
    }
  } catch (err) {
    await logSystemError('backup', 'restoreBackupSnapshotTx', sourceLabel, err);
    handleFirestoreError(err, OperationType.WRITE, 'restore_backup');
  }
}

export async function deleteBackupSnapshotTx(actor: ActiveAdminContext, id: string): Promise<void> {
  const audit = buildAuditDoc(actor, 'ลบไฟล์จุดสำรองข้อมูล', id);
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'backups', id));
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    await logSystemError('backup', 'deleteBackupSnapshotTx', `backups/${id}`, err);
    handleFirestoreError(err, OperationType.DELETE, `backups/${id}`);
  }
}

export async function clearErrorLogTx(actor: ActiveAdminContext, id: string): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      tx.delete(doc(db, 'error_logs', id));
      const audit = buildAuditDoc(actor, 'ลบรายการบันทึกข้อผิดพลาด', id);
      tx.set(doc(db, 'audit_logs', audit.id), audit);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `error_logs/${id}`);
  }
}
