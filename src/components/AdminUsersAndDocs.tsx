import React, { useState } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  Download,
  Upload,
  ShieldCheck,
  Database,
  History,
  BookOpen,
  RotateCcw,
  CloudUpload,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import type {
  AdminAppState,
  AdminRole,
  AdminUserPublic,
  BackupPayload,
  BackupSnapshotEntry,
} from '../types';
import { formatThaiDate, extractErrorMessage } from '../lib/api';
import {
  type ActiveAdminContext,
  upsertAdminUserTx,
  deleteAdminUserTx,
  createManualCloudBackupTx,
  restoreBackupSnapshotTx,
  deleteBackupSnapshotTx,
  clearErrorLogTx,
} from '../lib/firestoreService';
import { Modal } from './SharedUI';

const ROLES: AdminRole[] = [
  'Super Admin',
  'Admin',
  'ประชาสัมพันธ์',
  'การเงิน',
  'หัวหน้ากู้ชีพ',
];

function buildExportableBackup(state: AdminAppState): BackupPayload {
  return {
    settings: state.settings,
    executives: state.executives,
    staff: state.staff,
    rescuePersonnel: state.rescuePersonnel,
    news: state.news,
    activities: state.activities,
    annualEvents: state.annualEvents,
    donations: state.donations,
    photoAlbums: state.photoAlbums,
    gallery: state.gallery,
    mediaFiles: state.mediaFiles,
    volunteers: state.volunteers,
    contacts: state.contacts,
    monthlyStats: state.monthlyStats,
    adminUsers: state.adminUsers,
    visitorCount: state.visitorCount,
  };
}

export const AdminUsersView: React.FC<{
  state: AdminAppState;
  actor: ActiveAdminContext;
  onRefresh: () => Promise<void>;
}> = ({ state, actor, onRefresh }) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminUserPublic | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [pageError, setPageError] = useState('');
  const [pageMsg, setPageMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState<{
    label: string;
    payload: Partial<BackupPayload>;
  } | null>(null);

  const [form, setForm] = useState({
    username: '',
    fullName: '',
    email: '',
    role: 'Admin' as AdminRole,
    active: true,
  });

  const openNew = () => {
    setEditing(null);
    setErrorMsg('');
    setForm({
      username: '',
      fullName: '',
      email: '',
      role: 'Admin',
      active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (u: AdminUserPublic) => {
    setEditing(u);
    setErrorMsg('');
    setForm({
      username: u.username,
      fullName: u.fullName,
      email: u.email,
      role: u.role,
      active: u.active,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setPageError('');
    setPageMsg('');
    setSaving(true);
    try {
      await upsertAdminUserTx(actor, form, state.adminUsers, editing);
      setModalOpen(false);
      setPageMsg(`บันทึกสิทธิ์ผู้ดูแลระบบ (${form.email.toLowerCase()}) เรียบร้อยแล้ว`);
      await onRefresh();
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUser = async (u: AdminUserPublic) => {
    setPageError('');
    setPageMsg('');
    try {
      await deleteAdminUserTx(actor, u, state.adminUsers);
      setPageMsg(`ลบบัญชี ${u.email} เรียบร้อยแล้ว`);
      await onRefresh();
    } catch (err) {
      setPageError(extractErrorMessage(err));
    }
  };

  const handleCreateCloudSnapshot = async () => {
    setPageError('');
    setPageMsg('');
    setBackupBusy(true);
    try {
      const snap = await createManualCloudBackupTx(actor, state);
      setPageMsg(`สร้างจุดสำรองข้อมูลบนคลาวด์ (${snap.id}) เรียบร้อยแล้ว`);
      await onRefresh();
    } catch (err) {
      setPageError(extractErrorMessage(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDownloadBackupJson = (snapshot?: BackupSnapshotEntry) => {
    setPageError('');
    try {
      const payload = snapshot ? snapshot.payload : buildExportableBackup(state);
      const exportObj = {
        version: 2,
        exportedAt: new Date().toISOString(),
        backupDate: snapshot?.backupDate || new Date().toISOString().slice(0, 10),
        payload,
      };
      const blob = new Blob([JSON.stringify(exportObj, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ruamkusol-backup-${exportObj.backupDate}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setPageError(extractErrorMessage(err));
    }
  };

  const handleUploadRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPageError('');
    setPageMsg('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const payload: Partial<BackupPayload> =
        parsed && typeof parsed === 'object' && parsed.payload ? parsed.payload : parsed;
      if (!payload || typeof payload !== 'object' || (!payload.settings && !payload.staff)) {
        throw new Error('รูปแบบไฟล์ Backup JSON ไม่ถูกต้อง');
      }
      setRestoreConfirm({
        label: `ไฟล์: ${file.name}`,
        payload,
      });
    } catch (err) {
      setPageError(extractErrorMessage(err));
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreConfirm) return;
    setBackupBusy(true);
    setPageError('');
    setPageMsg('');
    try {
      await restoreBackupSnapshotTx(actor, restoreConfirm.payload, restoreConfirm.label);
      setRestoreConfirm(null);
      setPageMsg(`กู้คืนข้อมูลจาก ${restoreConfirm.label} สำเร็จ ข้อมูลทุกเครื่องซิงค์แล้ว`);
      await onRefresh();
    } catch (err) {
      setPageError(extractErrorMessage(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDeleteSnapshot = async (id: string) => {
    setPageError('');
    try {
      await deleteBackupSnapshotTx(actor, id);
      await onRefresh();
    } catch (err) {
      setPageError(extractErrorMessage(err));
    }
  };

  const handleClearErrorLog = async (id: string) => {
    setPageError('');
    try {
      await clearErrorLogTx(actor, id);
      await onRefresh();
    } catch (err) {
      setPageError(extractErrorMessage(err));
    }
  };

  return (
    <div className="space-y-8">
      {pageError && (
        <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-900 text-sm font-medium">
          {pageError}
        </div>
      )}
      {pageMsg && (
        <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{pageMsg}</span>
        </div>
      )}

      {/* Header & Backup Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-5">
        <div>
          <h2 className="text-lg font-bold text-[#0B1F3A]">
            จัดการบัญชีแอดมิน (Google RBAC), Cloud Backup & Restore
          </h2>
          <p className="text-xs text-slate-500">
            ควบคุมสิทธิ์ด้วยบัญชี Google ที่ยืนยันแล้ว พร้อมระบบ Auto Backup Daily, Restore Backup, Audit Log และ Error Logging
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={backupBusy}
            onClick={handleCreateCloudSnapshot}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#122D52] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold rounded-lg cursor-pointer"
          >
            <CloudUpload className="w-4 h-4" />
            <span>{backupBusy ? 'กำลังสำรอง...' : 'สร้าง Cloud Backup ทันที'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleDownloadBackupJson()}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs sm:text-sm font-semibold rounded-lg cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>ดาวน์โหลด JSON</span>
          </button>
          <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs sm:text-sm font-semibold rounded-lg cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>นำเข้า Restore JSON</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleUploadRestoreFile}
              className="hidden"
            />
          </label>
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#C81E1E] hover:bg-[#9B1C1C] text-white text-xs sm:text-sm font-semibold rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>เพิ่มบัญชีผู้ดูแลระบบ</span>
          </button>
        </div>
      </div>

      {/* Role Permission Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          ['Super Admin', 'จัดการทุกระบบ กู้คืนข้อมูล และบัญชีผู้ใช้'],
          ['Admin', 'ข่าว กิจกรรม บุคลากร อาสาสมัคร'],
          ['ประชาสัมพันธ์', 'ข่าวประชาสัมพันธ์ กิจกรรม คลังภาพ'],
          ['การเงิน', 'รับบริจาค สลิป ใบเสร็จ บัญชี/QR'],
          ['หัวหน้ากู้ชีพ', 'ชุดกู้ชีพ 401–405 สถิติรายเดือน'],
        ].map(([role, desc]) => (
          <div key={role} className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-sm font-bold text-[#0B1F3A]">
              <ShieldCheck className="w-4 h-4 text-[#C81E1E]" />
              <span>{role}</span>
            </div>
            <p className="text-xs text-slate-600">{desc}</p>
          </div>
        ))}
      </div>

      {/* Users Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-bold text-[#0B1F3A]">
            รายชื่อบัญชีผู้ดูแลระบบ (Google Account RBAC · {state.adminUsers.length} บัญชี)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">ชื่อผู้ใช้</th>
                <th className="px-4 py-3">ชื่อ-นามสกุล / Google Email</th>
                <th className="px-4 py-3">สิทธิ์การใช้งาน</th>
                <th className="px-4 py-3">สถานะ</th>
                <th className="px-4 py-3 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {state.adminUsers.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                    {u.username}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{u.fullName}</div>
                    <div className="text-xs text-slate-500 font-mono">{u.email}</div>
                  </td>
                  <td className="px-4 py-3 font-semibold text-[#0B1F3A]">{u.role}</td>
                  <td className="px-4 py-3 text-xs font-semibold">
                    <span className={u.active ? 'text-emerald-700' : 'text-red-700'}>
                      {u.active ? 'ใช้งานได้' : 'ระงับสิทธิ์'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(u)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-semibold rounded cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>แก้ไข</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteUser(u)}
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
      </div>

      {/* Cloud Backups & Auto Backup Daily */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#C81E1E]" />
            <h3 className="text-base font-bold text-[#0B1F3A]">
              จุดสำรองข้อมูลกลางอัตโนมัติรายวัน & Restore Backup ({state.backups.length} ชุด)
            </h3>
          </div>
          <span className="text-xs text-slate-500">
            ระบบจะสำรองข้อมูลอัตโนมัติวันละ 1 ครั้ง (Auto Backup Daily) ลงฐานข้อมูลกลาง
          </span>
        </div>
        <div className="max-h-80 overflow-y-auto">
          {state.backups.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              ยังไม่มีจุดสำรองข้อมูลในฐานข้อมูลกลาง คลิก &ldquo;สร้าง Cloud Backup ทันที&rdquo; เพื่อบันทึก
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">วันที่ / รหัสจุดสำรอง</th>
                  <th className="px-4 py-2.5">ประเภท</th>
                  <th className="px-4 py-2.5">ผู้บันทึก</th>
                  <th className="px-4 py-2.5">จำนวนรายการ</th>
                  <th className="px-4 py-2.5 text-right">ดำเนินการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.backups.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">
                        {formatThaiDate(b.backupDate)}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">{b.id}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-semibold ${
                          b.type === 'daily_auto'
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-blue-50 text-blue-800'
                        }`}
                      >
                        {b.type === 'daily_auto' ? 'Auto Daily' : 'Manual'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{b.createdBy}</td>
                    <td className="px-4 py-2.5 tabular-nums font-semibold text-slate-800">
                      {b.recordCount} รายการ
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setRestoreConfirm({
                              label: `${b.id} (${formatThaiDate(b.backupDate)})`,
                              payload: b.payload,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded font-semibold cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadBackupJson(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded font-semibold cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>JSON</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSnapshot(b.id)}
                          className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                          title="ลบจุดสำรอง"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Audit Log Viewer */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <History className="w-4 h-4 text-[#0B1F3A]" />
          <h3 className="text-base font-bold text-[#0B1F3A]">
            ประวัติการใช้งานระบบ (Immutable Audit Log · {state.auditLogs.length} รายการ)
          </h3>
        </div>
        <div className="max-h-80 overflow-y-auto">
          {state.auditLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">ยังไม่มีบันทึกประวัติการใช้งาน</div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">เวลา</th>
                  <th className="px-4 py-2.5">ผู้ดำเนินการ</th>
                  <th className="px-4 py-2.5">สิทธิ์</th>
                  <th className="px-4 py-2.5">กิจกรรม</th>
                  <th className="px-4 py-2.5">เป้าหมาย</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2 font-mono tabular-nums text-slate-500">
                      {formatThaiDate(log.timestamp)} {new Date(log.timestamp).toLocaleTimeString('th-TH')}
                    </td>
                    <td className="px-4 py-2 font-semibold text-slate-800">{log.actor}</td>
                    <td className="px-4 py-2 text-slate-600">{log.role}</td>
                    <td className="px-4 py-2 text-[#0B1F3A] font-medium">{log.action}</td>
                    <td className="px-4 py-2 text-slate-600">{log.target}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Error Log Viewer */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#C81E1E]" />
          <h3 className="text-base font-bold text-[#0B1F3A]">
            บันทึกข้อผิดพลาดระบบ (Error Logging · {state.errorLogs.length} รายการ)
          </h3>
        </div>
        <div className="max-h-72 overflow-y-auto">
          {state.errorLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-emerald-700">
              ไม่พบข้อผิดพลาดล่าสุด ระบบทำงานปกติ
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">เวลา</th>
                  <th className="px-4 py-2.5">โมดูล / การทำงาน</th>
                  <th className="px-4 py-2.5">ผู้ใช้งาน</th>
                  <th className="px-4 py-2.5">ข้อความข้อผิดพลาด</th>
                  <th className="px-4 py-2.5 text-right">ล้าง</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.errorLogs.map((el) => (
                  <tr key={el.id}>
                    <td className="px-4 py-2 font-mono tabular-nums text-slate-500">
                      {formatThaiDate(el.createdAt)} {new Date(el.createdAt).toLocaleTimeString('th-TH')}
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-800">
                      {el.source}.{el.operation}
                      {el.path ? <div className="text-[10px] text-slate-400">{el.path}</div> : null}
                    </td>
                    <td className="px-4 py-2 text-slate-600">{el.actor || '-'}</td>
                    <td className="px-4 py-2 text-red-700 break-all">{el.message}</td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleClearErrorLog(el.id)}
                        className="p-1 text-slate-500 hover:text-red-700 cursor-pointer"
                        title="ลบรายการ"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Add / Edit Admin User Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'แก้ไขบัญชีผู้ดูแลระบบ (Google RBAC)' : 'เพิ่มบัญชีผู้ดูแลระบบ (Google RBAC)'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
              {errorMsg}
            </div>
          )}
          <div className="p-3 bg-blue-50 border border-blue-200 text-blue-900 text-xs rounded-lg">
            ระบบยืนยันตัวตนด้วยบัญชี Google (Google Sign-In) โดยตรง ไม่ต้องตั้งรหัสผ่านแยก
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                อีเมล Google Account *
              </label>
              <input
                type="email"
                required
                disabled={Boolean(editing)}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="example@gmail.com"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">สิทธิ์การใช้งาน</label>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as AdminRole })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่อ-นามสกุล *</label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ชื่อผู้ใช้ (Username)</label>
              <input
                type="text"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="ปล่อยว่างเพื่อใช้ชื่อจากอีเมล"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-sm">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              <span>เปิดใช้งานบัญชี</span>
            </label>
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
              className="px-5 py-2 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-50"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึกบัญชีผู้ใช้'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Restore Backup Confirmation Modal */}
      <Modal
        open={Boolean(restoreConfirm)}
        onClose={() => setRestoreConfirm(null)}
        title="ยืนยันการกู้คืนฐานข้อมูล (Restore Backup)"
      >
        {restoreConfirm && (
          <div className="space-y-4">
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900 space-y-1">
              <p className="font-bold">คำเตือน: การกู้คืนจะเขียนทับข้อมูลปัจจุบันด้วยจุดสำรอง</p>
              <p className="text-xs">แหล่งกู้คืน: {restoreConfirm.label}</p>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              ระบบจะดำเนินการเขียนข้อมูลทุกคอลเลกชันด้วย Batch Transaction ที่ปลอดภัย พร้อมบันทึกประวัติไว้ใน Audit Log และซิงค์ไปยังทุกเครื่องทันที
            </p>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setRestoreConfirm(null)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={handleConfirmRestore}
                className="px-5 py-2 bg-[#C81E1E] hover:bg-[#9B1C1C] disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                {backupBusy ? 'กำลังกู้คืนข้อมูล...' : 'ยืนยันกู้คืนฐานข้อมูล'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

/* =========================================================
 * SYSTEM ARCHITECTURE, SCHEMA & USER MANUAL VIEW
 * ========================================================= */
export const AdminArchitectureView: React.FC = () => {
  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
        <div className="flex items-center gap-2 text-[#0B1F3A]">
          <BookOpen className="w-5 h-5 text-[#C81E1E]" />
          <h2 className="text-lg font-bold">โครงสร้างฐานข้อมูลกลางบนคลาวด์ & ระบบป้องกันข้อมูลสูญหาย</h2>
        </div>
        <p className="text-sm text-slate-600">
          ข้อมูลทุกประเภทถูกจัดเก็บถาวรในฐานข้อมูลกลางบนคลาวด์ (Cloud Firestore) แบบ Real-Time Multi-Device Sync ปราศจาก localStorage, sessionStorage หรือไฟล์ JSON ชั่วคราว
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2 text-[#0B1F3A] font-bold">
            <Database className="w-4 h-4 text-[#C81E1E]" />
            <h3>โครงสร้างฐานข้อมูลกลาง (Persistent Cloud Schema)</h3>
          </div>
          <ul className="text-xs sm:text-sm text-slate-700 space-y-2 leading-relaxed">
            <li><strong>site_settings & site_metrics:</strong> ข้อมูลองค์กร โลโก้ แบนเนอร์ แผนที่ เป้าหมายบริจาค บัญชี/QR และสถิติผู้เข้าชม</li>
            <li><strong>executives, staff_members, rescue_personnel:</strong> คณะผู้บริหาร พนักงานทั้งหมด และชุดกู้ชีพ 401–405</li>
            <li><strong>news, activities, annual_events, photo_albums, gallery, media_files:</strong> ข่าวสาร กิจกรรม ปฏิทิน อัลบั้มภาพ คลังภาพ วิดีโอ และคลังสื่อกลาง</li>
            <li><strong>donations / public_donations, volunteers, contacts:</strong> ระบบบริจาค (แยกตารางสาธารณะที่ตรวจสอบแล้วเพื่อความปลอดภัย PII), อาสาสมัคร และแจ้งเหตุ</li>
            <li><strong>admins, admin_directory, audit_logs, backups, error_logs:</strong> สิทธิ์ RBAC, ประวัติแก้ไข (Append-Only), จุดสำรองรายวัน และบันทึกข้อผิดพลาด</li>
          </ul>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <h3 className="font-bold text-[#0B1F3A]">ระบบเสถียรภาพและความปลอดภัยครบวงจร</h3>
          <ul className="text-xs sm:text-sm text-slate-700 space-y-2 leading-relaxed">
            <li><strong>Real-Time Multi-Device Sync:</strong> ใช้ Firestore <code className="font-mono bg-slate-100 px-1 rounded">onSnapshot</code> อัปเดตทุกเครื่องพร้อมกันทันทีที่แอดมินบันทึก</li>
            <li><strong>Transaction Management:</strong> ใช้ <code className="font-mono bg-slate-100 px-1 rounded">runTransaction</code> และ <code className="font-mono bg-slate-100 px-1 rounded">writeBatch</code> บันทึกข้อมูลพร้อม Audit Log แบบ Atomic</li>
            <li><strong>Auto Save:</strong> บันทึกการตั้งค่าเว็บไซต์และสถิติรายเดือนอัตโนมัติลงฐานข้อมูลกลางระหว่างแก้ไข</li>
            <li><strong>Auto Backup Daily & Restore:</strong> สำรองฐานข้อมูลอัตโนมัติทุกวันและกู้คืนข้อมูลย้อนหลังได้ทันทีผ่านหน้าแอดมิน</li>
            <li><strong>Cache Refresh & Isolated Storage:</strong> ปุ่มรีเฟรชจากเซิร์ฟเวอร์โดยตรง (Bypass Cache) และแยกโฟลเดอร์เก็บไฟล์อัปโหลดถาวร (<code className="font-mono bg-slate-100 px-1 rounded">storage_uploads/</code>) ออกจากซอร์สโค้ด 100%</li>
          </ul>
        </div>
      </div>
    </div>
  );
};
