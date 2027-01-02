import { useEffect, useState } from 'react';
import { DbOptimizeArchivePanel } from './DbOptimizeArchivePanel';
import { LegacyMigrationPanel } from './LegacyMigrationPanel';
import { TruncateTablesPanel } from './TruncateTablesPanel';
import { AuditLogTab } from './settings/AuditLogTab';
import { MasterDataTab } from './settings/MasterDataTab';
import { PasswordTab } from './settings/PasswordTab';
import { PrintSettingsTab } from './settings/PrintSettingsTab';
import { ProfileSettingsTab } from './settings/ProfileSettingsTab';
import { UsersTab } from './settings/UsersTab';
import type { MasterData, UserAccount } from '../types';

export type SettingsTab =
  | 'profil'
  | 'cetak'
  | 'master'
  | 'users'
  | 'audit'
  | 'migrasi'
  | 'optimasi'
  | 'kosongkan'
  | 'password';

interface SettingsViewProps {
  currentUser: UserAccount;
  master: MasterData;
  activeTab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
  hideTabs?: boolean;
  onMasterUpdated: () => void;
  onCurrentUserUpdated?: (user: UserAccount) => void;
  onMigratingChange?: (busy: boolean) => void;
}

export function SettingsView({
  currentUser,
  master,
  activeTab,
  onTabChange,
  hideTabs = false,
  onMasterUpdated,
  onCurrentUserUpdated,
  onMigratingChange,
}: SettingsViewProps) {
  const isSuperAdmin = currentUser.role === 'superadmin';
  const canManageUsers = currentUser.role === 'superadmin' || currentUser.role === 'admin';
  const canViewAudit = ['superadmin', 'admin', 'kepsek'].includes(currentUser.role);

  const defaultTab: SettingsTab = isSuperAdmin
    ? 'profil'
    : canManageUsers
      ? 'users'
      : canViewAudit
        ? 'audit'
        : 'password';
  const [internalTab, setInternalTab] = useState<SettingsTab>(activeTab || defaultTab);
  const tab = activeTab ?? internalTab;
  const setTab = (next: SettingsTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  useEffect(() => {
    if (activeTab) setInternalTab(activeTab);
  }, [activeTab]);

  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const tabClass = (id: SettingsTab, danger = false) =>
    `rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 whitespace-nowrap ${
      tab === id
        ? `bg-white shadow-xs ${danger ? 'text-rose-700' : 'ks-accent-text'}`
        : `text-slate-600 ${danger ? 'hover:text-rose-700' : 'hover:text-slate-900'}`
    }`;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Pengaturan & Audit</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Kelola profil & logo yayasan, data master keuangan, akun 6 role, dan riwayat aktivitas.
        </p>
      </div>

      {!hideTabs && (
        <div className="inline-flex flex-wrap rounded-xl bg-slate-200/70 p-1">
          {isSuperAdmin && (
            <button type="button" onClick={() => setTab('profil')} className={tabClass('profil')}>
              Profil & Logo
            </button>
          )}
          {canManageUsers && (
            <>
              <button type="button" onClick={() => setTab('cetak')} className={tabClass('cetak')}>
                Pengaturan Cetak
              </button>
              <button type="button" onClick={() => setTab('master')} className={tabClass('master')}>
                Data Master
              </button>
              <button type="button" onClick={() => setTab('users')} className={tabClass('users')}>
                Pengguna
              </button>
            </>
          )}
          {canViewAudit && (
            <button type="button" onClick={() => setTab('audit')} className={tabClass('audit')}>
              Audit Log
            </button>
          )}
          {isSuperAdmin && (
            <>
              <button type="button" onClick={() => setTab('migrasi')} className={tabClass('migrasi')}>
                Migrasi Data Lama
              </button>
              <button type="button" onClick={() => setTab('optimasi')} className={tabClass('optimasi')}>
                Optimasi & Arsip
              </button>
              <button
                type="button"
                onClick={() => setTab('kosongkan')}
                className={tabClass('kosongkan', true)}
              >
                Kosongkan Tabel
              </button>
            </>
          )}
          <button type="button" onClick={() => setTab('password')} className={tabClass('password')}>
            Ubah Password
          </button>
        </div>
      )}

      {msg && (
        <div
          className={`ks-page-enter rounded-xl border px-4 py-2.5 text-xs font-medium ${
            msg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {msg.text}
        </div>
      )}

      {tab === 'profil' && isSuperAdmin && (
        <ProfileSettingsTab profile={master.profile} onMsg={setMsg} onSaved={onMasterUpdated} />
      )}
      {tab === 'cetak' && canManageUsers && (
        <PrintSettingsTab
          printSettings={master.profile.print_settings}
          onMsg={setMsg}
          onSaved={onMasterUpdated}
        />
      )}
      {tab === 'master' && canManageUsers && (
        <MasterDataTab master={master} onMsg={setMsg} onMasterUpdated={onMasterUpdated} />
      )}
      {tab === 'users' && canManageUsers && (
        <UsersTab
          currentUser={currentUser}
          onMsg={setMsg}
          onCurrentUserUpdated={onCurrentUserUpdated}
        />
      )}
      {tab === 'audit' && canViewAudit && (
        <AuditLogTab isSuperAdmin={isSuperAdmin} onMsg={setMsg} />
      )}
      {tab === 'migrasi' && isSuperAdmin && (
        <LegacyMigrationPanel
          jenjangList={master.jenjang}
          onImported={onMasterUpdated}
          onImportingChange={onMigratingChange}
        />
      )}
      {tab === 'optimasi' && isSuperAdmin && (
        <DbOptimizeArchivePanel onChanged={onMasterUpdated} />
      )}
      {tab === 'kosongkan' && isSuperAdmin && (
        <TruncateTablesPanel onTruncated={onMasterUpdated} />
      )}
      {tab === 'password' && <PasswordTab onMsg={setMsg} />}
    </div>
  );
}
