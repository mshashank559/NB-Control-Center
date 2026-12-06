import { useCallback, useEffect, useState } from 'react';
import type { AccessStatus, DnsMode, SoftwareRecord } from '@netbounce/shared';
import { DashboardView } from './components/DashboardView';
import { LoginView } from './components/LoginView';
import { SlideOver } from './components/SlideOver';
import {
  computePreviewSummary,
  PREVIEW_ADMIN,
  PREVIEW_SOFTWARE,
} from './dev/previewFixtures';
import { apiClient, type OverviewResponse } from './lib/apiClient';
import { supabase } from './lib/supabase';
import { ActivityLogsPage } from './pages/ActivityLogsPage';
import { AddSoftwarePage } from './pages/AddSoftwarePage';
import { HealthPage } from './pages/HealthPage';
import { SecuritySettingsPage } from './pages/SecuritySettingsPage';
import { UsersPage } from './pages/UsersPage';

interface AdminProfile {
  id: string;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  mfaVerified: boolean;
}

type DrawerPanel = 'add' | 'logs' | 'health' | 'users' | 'security' | null;

function readInitialDevPreviewFlag(): boolean {
  if (!import.meta.env.DEV) return false;
  return new URLSearchParams(window.location.search).get('preview') === 'design';
}

export function App() {
  const [previewMode, setPreviewMode] = useState<boolean>(readInitialDevPreviewFlag);
  const [sessionReady, setSessionReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [apps, setApps] = useState<SoftwareRecord[]>([]);
  const [summary, setSummary] = useState<OverviewResponse['summary']>({
    totalSoftware: 0,
    activeSoftware: 0,
    totalOn: 0,
    totalOff: 0,
    healthy: 0,
    unhealthy: 0,
    unknown: 0,
  });

  const [search, setSearch] = useState('');
  const [provider, setProvider] = useState('');
  const [accessFilter, setAccessFilter] = useState('');
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [activeDrawer, setActiveDrawer] = useState<DrawerPanel>(null);

  const [pendingToggle, setPendingToggle] = useState<{
    software: SoftwareRecord;
    desiredStatus: AccessStatus;
  } | null>(null);
  const [toggleReason, setToggleReason] = useState('');
  const [toggling, setToggling] = useState(false);

  const [editing, setEditing] = useState<SoftwareRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState('');
  const [editOriginUrl, setEditOriginUrl] = useState('');
  const [editSecretRef, setEditSecretRef] = useState('');
  const [editDnsMode, setEditDnsMode] = useState<DnsMode>('CLOUDFLARE_DNS');
  const [editBusy, setEditBusy] = useState(false);
  const [editStatusMsg, setEditStatusMsg] = useState<string | null>(null);
  const [editErrorMsg, setEditErrorMsg] = useState<string | null>(null);
  const [confirmDeleteSoftware, setConfirmDeleteSoftware] = useState(false);
  const [rotatedSecretOneTime, setRotatedSecretOneTime] = useState<string | null>(null);
  const [rotatingSecret, setRotatingSecret] = useState(false);

  const isPreviewActive = import.meta.env.DEV && previewMode;

  const loadDashboardData = useCallback(async () => {
    if (isPreviewActive) {
      const filtered = PREVIEW_SOFTWARE.filter((sw) => {
        if (provider && sw.hosting_provider !== provider) return false;
        if (accessFilter && sw.access_status !== accessFilter) return false;
        if (
          search &&
          !sw.software_name.toLowerCase().includes(search.toLowerCase()) &&
          !sw.software_url.toLowerCase().includes(search.toLowerCase())
        ) {
          return false;
        }
        return true;
      });
      setSummary(computePreviewSummary(PREVIEW_SOFTWARE));
      setApps(filtered);
      return;
    }

    setLoadingData(true);
    setError(null);
    try {
      const [overviewRes, swRes] = await Promise.all([
        apiClient.getOverview(),
        apiClient.listSoftware({
          search: search || undefined,
          provider: provider || undefined,
          access: accessFilter || undefined,
        }),
      ]);
      setSummary(overviewRes.summary);
      setApps(swRes.software);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load applications');
    } finally {
      setLoadingData(false);
    }
  }, [isPreviewActive, search, provider, accessFilter]);

  const syncAuth = useCallback(async (auditLogin = false) => {
    if (isPreviewActive) {
      setSessionReady(true);
      return;
    }
    setAuthError(null);
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      setHasSession(false);
      setMfaRequired(false);
      setAdmin(null);
      setSessionReady(true);
      return;
    }

    setHasSession(true);
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.currentLevel !== 'aal2') {
      setMfaRequired(true);
      setAdmin(null);
      setSessionReady(true);
      return;
    }

    setMfaRequired(false);
    try {
      const me = await apiClient.getMe(auditLogin);
      setAdmin(me.admin);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to load admin profile');
    } finally {
      setSessionReady(true);
    }
  }, [isPreviewActive]);

  useEffect(() => {
    void syncAuth(false);
    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      void syncAuth(event === 'SIGNED_IN' || event === 'MFA_CHALLENGE_VERIFIED');
    });
    return () => listener.subscription.unsubscribe();
  }, [syncAuth]);

  useEffect(() => {
    if (admin || isPreviewActive) {
      void loadDashboardData();
    }
  }, [admin, isPreviewActive, loadDashboardData]);

  async function confirmToggle() {
    if (!pendingToggle || isPreviewActive) return;
    setToggling(true);
    setError(null);
    setBanner(null);
    try {
      const res = await apiClient.toggleSoftware(
        pendingToggle.software.id,
        pendingToggle.desiredStatus,
        toggleReason || undefined
      );
      setBanner(
        `Gateway confirmed: ${res.software.software_name} is now ${res.software.access_status}.`
      );
      setPendingToggle(null);
      setToggleReason('');
      await loadDashboardData();
    } catch (err) {
      setError(
        err instanceof Error
          ? `Operation failed (previous verified state retained): ${err.message}`
          : 'Operation failed'
      );
      setPendingToggle(null);
    } finally {
      setToggling(false);
    }
  }

  async function refreshEditingRecord(softwareId: string): Promise<void> {
    const swRes = await apiClient.listSoftware();
    const fresh = swRes.software.find((s) => s.id === softwareId) ?? null;
    setEditing(fresh);
    await loadDashboardData();
  }

  async function handleSaveEdit() {
    if (!editing || isPreviewActive) return;
    setEditErrorMsg(null);
    setEditStatusMsg(null);
    setEditBusy(true);
    try {
      const originChanged = editOriginUrl.trim() !== editing.origin_reference.targetUrl;
      const secretRefChanged =
        (editSecretRef.trim() || '') !== (editing.origin_reference.secretKeyRef ?? '');
      const dnsModeChanged = editDnsMode !== editing.gateway_reference.dnsMode;

      const res = await apiClient.updateSoftware(editing.id, {
        softwareName: editName,
        applicationType: editType,
        ...(originChanged || secretRefChanged
          ? {
              originReference: {
                ...editing.origin_reference,
                targetUrl: editOriginUrl.trim(),
                ...(editSecretRef.trim()
                  ? { secretKeyRef: editSecretRef.trim() }
                  : { secretKeyRef: undefined }),
              },
            }
          : {}),
        ...(dnsModeChanged
          ? {
              gatewayReference: {
                dnsMode: editDnsMode,
              },
            }
          : {}),
      });
      setEditing(res.software);
      setEditStatusMsg('Configuration saved.');
      setBanner('Software configuration updated.');
      await loadDashboardData();
    } catch (err) {
      setEditErrorMsg(err instanceof Error ? err.message : 'Failed to update configuration');
    } finally {
      setEditBusy(false);
    }
  }

  const effectiveAdmin = isPreviewActive ? PREVIEW_ADMIN : admin;

  if (!sessionReady && !isPreviewActive) {
    return (
      <div className="min-h-screen nb-dotted-bg flex items-center justify-center text-sm font-bold text-[#171717]">
        Initializing NetBounce Control Center...
      </div>
    );
  }

  if (!isPreviewActive && (!hasSession || mfaRequired)) {
    return (
      <LoginView
        mfaRequired={mfaRequired}
        onAuthenticated={() => void syncAuth(true)}
        onEnterPreview={
          import.meta.env.DEV
            ? () => {
                setPreviewMode(true);
                setActiveDrawer(null);
              }
            : undefined
        }
      />
    );
  }

  if (!isPreviewActive && (authError || !effectiveAdmin)) {
    return (
      <div className="min-h-screen nb-dotted-bg flex items-center justify-center p-4">
        <div className="max-w-md rounded-2xl border-[3px] border-[#171717] bg-white p-6 space-y-4 shadow-[6px_6px_0px_#171717]">
          <h2 className="font-display text-lg font-bold text-[#171717]">
            Access Verification Error
          </h2>
          <p className="rounded-xl border-2 border-[#171717] bg-[#FF6B5E] p-3 text-sm font-semibold text-[#171717]">
            {authError ?? 'Admin profile unavailable'}
          </p>
          <button
            onClick={() => void supabase.auth.signOut()}
            className="nb-btn rounded-xl bg-[#FFC928] px-4 py-2 text-xs font-bold text-[#171717]"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (!effectiveAdmin) return null;

  return (
    <>
      <DashboardView
        admin={effectiveAdmin}
        previewMode={isPreviewActive}
        onExitPreview={() => {
          setActiveDrawer(null);
          setPendingToggle(null);
          setEditing(null);
          setPreviewMode(false);
        }}
        apps={apps}
        summary={summary}
        search={search}
        provider={provider}
        accessFilter={accessFilter}
        loading={loadingData}
        error={error}
        banner={banner}
        onSearchChange={setSearch}
        onProviderChange={setProvider}
        onAccessFilterChange={setAccessFilter}
        onRefresh={() => void loadDashboardData()}
        onRequestToggle={(software, desiredStatus) =>
          setPendingToggle({ software, desiredStatus })
        }
        onEditSoftware={(sw) => {
          setEditing(sw);
          setEditName(sw.software_name);
          setEditType(sw.application_type);
          setEditOriginUrl(sw.origin_reference.targetUrl);
          setEditSecretRef(sw.origin_reference.secretKeyRef ?? '');
          setEditDnsMode(sw.gateway_reference.dnsMode);
          setEditStatusMsg(null);
          setEditErrorMsg(null);
          setConfirmDeleteSoftware(false);
          setRotatedSecretOneTime(null);
        }}
        onSyncSoftware={async (sw) => {
          if (isPreviewActive) return;
          try {
            await apiClient.reconcileSoftware(sw.id);
            setBanner(`Reconciled ${sw.software_name} against gateway Durable Object state.`);
            await loadDashboardData();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Reconcile failed');
          }
        }}
        onProbeSoftware={async (sw) => {
          if (isPreviewActive) return;
          try {
            await apiClient.runHealthCheck(sw.id);
            await loadDashboardData();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Health probe failed');
          }
        }}
        onOpenAdd={() => setActiveDrawer('add')}
        onOpenLogs={() => setActiveDrawer('logs')}
        onOpenHealth={() => setActiveDrawer('health')}
        onOpenUsers={() => setActiveDrawer('users')}
        onOpenSecurity={() => setActiveDrawer('security')}
        onSignOut={async () => {
          if (isPreviewActive) {
            setPreviewMode(false);
            return;
          }
          try {
            await apiClient.recordLogoutEvent('local');
          } catch {
            // Best-effort audit record
          }
          await supabase.auth.signOut();
        }}
      />

      {activeDrawer === 'add' && (
        <SlideOver
          title="Register New Application"
          subtitle="Complete domain, origin anti-bypass, and gateway verification"
          accent="lime"
          onClose={() => setActiveDrawer(null)}
        >
          <AddSoftwarePage
            previewMode={isPreviewActive}
            onCompleted={() => {
              setActiveDrawer(null);
              void loadDashboardData();
            }}
          />
        </SlideOver>
      )}

      {activeDrawer === 'logs' && (
        <SlideOver
          title="Activity Logs"
          subtitle="Immutable audit trail of all administrative actions"
          accent="yellow"
          wide
          onClose={() => setActiveDrawer(null)}
        >
          <ActivityLogsPage previewMode={isPreviewActive} />
        </SlideOver>
      )}

      {activeDrawer === 'health' && (
        <SlideOver
          title="System Health Monitoring"
          subtitle="Independent Gateway vs Origin probe history"
          accent="purple"
          wide
          onClose={() => setActiveDrawer(null)}
        >
          <HealthPage previewMode={isPreviewActive} />
        </SlideOver>
      )}

      {activeDrawer === 'users' && (
        <SlideOver
          title="User Management"
          subtitle="Create, edit ID/password, revoke, or delete administrators synced live with Supabase"
          accent="lime"
          onClose={() => setActiveDrawer(null)}
        >
          <UsersPage currentAdminId={effectiveAdmin.id} previewMode={isPreviewActive} />
        </SlideOver>
      )}

      {activeDrawer === 'security' && (
        <SlideOver
          title="Security & Recovery"
          subtitle="MFA assurance, session revocation, and emergency audit replay"
          accent="purple"
          onClose={() => setActiveDrawer(null)}
        >
          <SecuritySettingsPage
            mfaVerified={effectiveAdmin.mfaVerified}
            previewMode={isPreviewActive}
          />
        </SlideOver>
      )}

      {/* Neubrutalist ON/OFF Confirmation Modal */}
      {pendingToggle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#171717]/60 p-3.5 sm:p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border-[3px] border-[#171717] bg-white shadow-[7px_7px_0px_#171717]">
            <div
              className={`border-b-[3px] border-[#171717] px-4 py-3.5 sm:px-6 sm:py-4 ${
                pendingToggle.desiredStatus === 'OFF'
                  ? 'bg-[#FF6B5E] text-[#171717]'
                  : 'bg-[#C8FF3D] text-[#171717]'
              }`}
            >
              <h2 className="font-display text-base sm:text-lg font-bold">
                Confirm Turning {pendingToggle.desiredStatus}:{' '}
                {pendingToggle.software.software_name}
              </h2>
            </div>

            <div className="p-4 sm:p-6 space-y-4">
              {import.meta.env.DEV && isPreviewActive && (
                <div className="rounded-xl border-2 border-[#171717] bg-[#FFC928] p-3 text-xs font-bold text-[#171717]">
                  DESIGN PREVIEW MODE: Real gateway ON/OFF execution is disabled.
                </div>
              )}

              <p className="text-sm font-medium text-[#171717] break-words">
                {pendingToggle.desiredStatus === 'OFF'
                  ? `Employees accessing ${pendingToggle.software.software_url} will receive an unavailable response. Unrelated applications remain unaffected.`
                  : `Employees accessing ${pendingToggle.software.software_url} will regain access after refreshing.`}
              </p>

              <div>
                <label className="block text-xs font-bold uppercase text-[#171717] mb-1.5">
                  Audit Reason (optional)
                </label>
                <input
                  value={toggleReason}
                  onChange={(e) => setToggleReason(e.target.value)}
                  placeholder="e.g., Scheduled maintenance window"
                  className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2.5 sm:py-2 text-sm font-medium text-[#171717] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-2">
                <button
                  disabled={toggling}
                  onClick={() => {
                    setPendingToggle(null);
                    setToggleReason('');
                  }}
                  className="nb-btn w-full sm:w-auto rounded-xl bg-white px-4 py-2.5 sm:py-2 text-xs font-bold text-[#171717]"
                >
                  Cancel
                </button>
                <button
                  disabled={(import.meta.env.DEV && isPreviewActive) || toggling}
                  onClick={() => void confirmToggle()}
                  className={`nb-btn w-full sm:w-auto rounded-xl px-4 py-2.5 sm:py-2 text-xs font-bold text-[#171717] disabled:opacity-45 disabled:cursor-not-allowed ${
                    pendingToggle.desiredStatus === 'OFF' ? 'bg-[#FF6B5E]' : 'bg-[#C8FF3D]'
                  }`}
                >
                  {import.meta.env.DEV && isPreviewActive
                    ? 'Disabled in Preview Mode'
                    : toggling
                      ? 'Confirming with Gateway...'
                      : `Confirm Turn ${pendingToggle.desiredStatus}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Neubrutalist Edit, Verify & Delete Software Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#171717]/60 p-3.5 sm:p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border-[3px] border-[#171717] bg-white shadow-[7px_7px_0px_#171717]">
            <div className="border-b-[3px] border-[#171717] bg-[#FFC928] px-4 py-3.5 sm:px-6 sm:py-4 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-[#171717] truncate">
                  Manage Application: {editing.software_name}
                </h2>
                <p className="text-[11px] font-bold text-[#171717]/80 truncate">
                  {editing.software_url}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-lg border-2 border-[#171717] px-2 py-0.5 text-[10px] font-bold ${
                  editing.registration_status === 'ACTIVE' ? 'bg-[#C8FF3D]' : 'bg-white'
                }`}
              >
                {editing.registration_status}
              </span>
            </div>

            <div className="p-4 sm:p-6 space-y-3.5">
              {import.meta.env.DEV && isPreviewActive && (
                <div className="rounded-xl border-2 border-[#171717] bg-[#FFC928] p-2.5 text-xs font-bold text-[#171717]">
                  DESIGN PREVIEW MODE: Saving, verifying, and deleting are disabled.
                </div>
              )}

              {editErrorMsg && (
                <div className="rounded-xl border-2 border-[#171717] bg-[#FF6B5E] p-3 text-xs font-bold text-[#171717]">
                  {editErrorMsg}
                </div>
              )}
              {editStatusMsg && (
                <div className="rounded-xl border-2 border-[#171717] bg-[#C8FF3D] p-3 text-xs font-bold text-[#171717]">
                  {editStatusMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-[#171717] mb-1">
                    Software Name
                  </label>
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-[#171717] mb-1">
                    Application Type
                  </label>
                  <input
                    value={editType}
                    onChange={(e) => setEditType(e.target.value)}
                    className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-[#171717] mb-1">
                  Gateway / Control Mode
                </label>
                <select
                  value={editDnsMode}
                  onChange={(e) => setEditDnsMode(e.target.value as DnsMode)}
                  className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-bold text-[#171717]"
                >
                  <option value="CLOUDFLARE_DNS">Cloudflare Authoritative DNS</option>
                  <option value="CLOUDFLARE_FOR_SAAS">Cloudflare for SaaS (External DNS)</option>
                  <option value="DIRECT_VERCEL_MIDDLEWARE">
                    Direct Vercel Edge Middleware (Keep *.vercel.app URL)
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-[#171717] mb-1">
                    Origin Target URL
                  </label>
                  <input
                    value={editOriginUrl}
                    onChange={(e) => setEditOriginUrl(e.target.value)}
                    className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-[#171717] mb-1">
                    Secret Key Reference
                  </label>
                  <input
                    value={editSecretRef}
                    onChange={(e) => setEditSecretRef(e.target.value)}
                    placeholder="vercel-crm-direct"
                    className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717]"
                  />
                </div>
              </div>

              {/* Verification & Gateway Activation Panel */}
              <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] p-3.5 space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wide text-[#171717]">
                  Verification &amp; Activation
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border-2 border-[#171717] bg-white p-2.5">
                  <div className="text-xs font-bold text-[#171717]">
                    1. Domain / Host:{' '}
                    <span
                      className={
                        editing.domain_verified_at ? 'text-[#15803d]' : 'text-[#D63327]'
                      }
                    >
                      {editing.domain_verified_at ? 'Verified' : 'Pending'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={(import.meta.env.DEV && isPreviewActive) || editBusy}
                    onClick={async () => {
                      if (!editing || isPreviewActive) return;
                      setEditBusy(true);
                      setEditErrorMsg(null);
                      setEditStatusMsg(null);
                      try {
                        const res = await apiClient.verifyDomain(editing.id);
                        if (res.verification.verified) {
                          setEditStatusMsg(res.verification.details);
                        } else {
                          setEditErrorMsg(res.verification.details);
                        }
                        await refreshEditingRecord(editing.id);
                      } catch (err) {
                        setEditErrorMsg(
                          err instanceof Error ? err.message : 'Domain verification failed'
                        );
                      } finally {
                        setEditBusy(false);
                      }
                    }}
                    className="nb-btn rounded-lg bg-white px-3 py-1.5 text-[11px] font-bold text-[#171717] disabled:opacity-45"
                  >
                    Verify Domain
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border-2 border-[#171717] bg-white p-2.5">
                  <div className="text-xs font-bold text-[#171717]">
                    2. Origin / Gate:{' '}
                    <span
                      className={
                        editing.origin_verified_at ? 'text-[#15803d]' : 'text-[#D63327]'
                      }
                    >
                      {editing.origin_verified_at ? 'Verified' : 'Pending'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={(import.meta.env.DEV && isPreviewActive) || editBusy}
                    onClick={async () => {
                      if (!editing || isPreviewActive) return;
                      setEditBusy(true);
                      setEditErrorMsg(null);
                      setEditStatusMsg(null);
                      try {
                        const res = await apiClient.verifyOrigin(editing.id);
                        const ok =
                          res.verification.originReachable && res.verification.antiBypassEnforced;
                        if (ok) {
                          setEditStatusMsg(res.verification.details);
                        } else {
                          setEditErrorMsg(res.verification.details);
                        }
                        await refreshEditingRecord(editing.id);
                      } catch (err) {
                        setEditErrorMsg(
                          err instanceof Error ? err.message : 'Origin verification failed'
                        );
                      } finally {
                        setEditBusy(false);
                      }
                    }}
                    className="nb-btn rounded-lg bg-white px-3 py-1.5 text-[11px] font-bold text-[#171717] disabled:opacity-45"
                  >
                    Verify Origin
                  </button>
                </div>

                {editing.registration_status !== 'ACTIVE' && (
                  <button
                    type="button"
                    disabled={
                      (import.meta.env.DEV && isPreviewActive) ||
                      editBusy ||
                      !editing.domain_verified_at ||
                      !editing.origin_verified_at
                    }
                    onClick={async () => {
                      if (!editing || isPreviewActive) return;
                      setEditBusy(true);
                      setEditErrorMsg(null);
                      setEditStatusMsg(null);
                      try {
                        await apiClient.activateSoftware(editing.id, 'ON');
                        setBanner(`${editing.software_name} is now ACTIVE.`);
                        setEditing(null);
                        await loadDashboardData();
                      } catch (err) {
                        setEditErrorMsg(
                          err instanceof Error ? err.message : 'Activation failed'
                        );
                      } finally {
                        setEditBusy(false);
                      }
                    }}
                    className="nb-btn w-full rounded-xl bg-[#C8FF3D] py-2 text-xs font-bold text-[#171717] disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    Activate Gateway Integration
                  </button>
                )}
              </div>

              <div className="rounded-xl border-2 border-[#171717] bg-[#FFF5E8] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#171717]">
                    Origin Secret (v{editing.origin_secret_version ?? 1})
                  </span>
                  <button
                    type="button"
                    disabled={(import.meta.env.DEV && isPreviewActive) || rotatingSecret}
                    onClick={async () => {
                      if (!editing || isPreviewActive) return;
                      setRotatingSecret(true);
                      setEditErrorMsg(null);
                      try {
                        const res = await apiClient.rotateOriginSecret(
                          editing.id,
                          'Admin dashboard origin secret rotation'
                        );
                        setRotatedSecretOneTime(res.oneTimeSecret);
                        await refreshEditingRecord(editing.id);
                      } catch (err) {
                        setEditErrorMsg(
                          err instanceof Error ? err.message : 'Failed to rotate origin secret'
                        );
                      } finally {
                        setRotatingSecret(false);
                      }
                    }}
                    className="nb-btn rounded-lg bg-[#FFC928] px-2.5 py-1 text-[11px] font-bold text-[#171717] disabled:opacity-45"
                  >
                    {import.meta.env.DEV && isPreviewActive
                      ? 'Rotate Disabled in Preview'
                      : rotatingSecret
                        ? 'Rotating...'
                        : 'Rotate Origin Secret'}
                  </button>
                </div>
                {rotatedSecretOneTime && (
                  <div className="rounded-lg border-2 border-[#171717] bg-[#C8FF3D] p-2 text-[11px] font-mono break-all text-[#171717]">
                    <strong>Copy once &amp; apply to Vercel/AWS WAF:</strong>{' '}
                    {rotatedSecretOneTime}
                  </div>
                )}
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2 border-t-2 border-[#171717]/15">
                <div>
                  {confirmDeleteSoftware ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={(import.meta.env.DEV && isPreviewActive) || editBusy}
                        onClick={async () => {
                          if (!editing || isPreviewActive) return;
                          setEditBusy(true);
                          setEditErrorMsg(null);
                          try {
                            await apiClient.deleteSoftware(editing.id);
                            setBanner(
                              `Deleted ${editing.software_name} from Control Center database.`
                            );
                            setEditing(null);
                            setConfirmDeleteSoftware(false);
                            await loadDashboardData();
                          } catch (err) {
                            setEditErrorMsg(
                              err instanceof Error ? err.message : 'Failed to delete application'
                            );
                          } finally {
                            setEditBusy(false);
                          }
                        }}
                        className="nb-btn rounded-xl bg-[#FF6B5E] px-3 py-2 text-xs font-bold text-[#171717] disabled:opacity-45"
                      >
                        Confirm Permanent Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSoftware(false)}
                        className="nb-btn rounded-xl bg-white px-3 py-2 text-xs font-bold text-[#171717]"
                      >
                        Keep
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={(import.meta.env.DEV && isPreviewActive) || editBusy}
                      onClick={() => setConfirmDeleteSoftware(true)}
                      className="nb-btn w-full sm:w-auto rounded-xl bg-[#FF6B5E] px-3.5 py-2 text-xs font-bold text-[#171717] disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      Delete App
                    </button>
                  )}
                </div>

                <div className="flex flex-col-reverse sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(null);
                      setRotatedSecretOneTime(null);
                      setConfirmDeleteSoftware(false);
                    }}
                    className="nb-btn w-full sm:w-auto rounded-xl bg-white px-4 py-2.5 sm:py-2 text-xs font-bold text-[#171717]"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={(import.meta.env.DEV && isPreviewActive) || editBusy}
                    onClick={() => void handleSaveEdit()}
                    className="nb-btn w-full sm:w-auto rounded-xl bg-[#8050F6] px-4 py-2.5 sm:py-2 text-xs font-bold text-white disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {import.meta.env.DEV && isPreviewActive
                      ? 'Disabled in Preview'
                      : 'Save Changes'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
export default App;
