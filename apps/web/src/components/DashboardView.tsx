import { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  Eye,
  FileClock,
  LogOut,
  Plus,
  PowerOff,
  RefreshCw,
  Search,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wrench,
} from 'lucide-react';
import type { AccessStatus, SoftwareActivityLog, SoftwareRecord } from '@netbounce/shared';
import {
  AccessBadge,
  HealthBadge,
  ProviderBadge,
  RegistrationBadge,
} from './StatusBadges';

interface DashboardViewProps {
  admin: {
    id: string;
    name: string;
    email: string;
    mfaVerified: boolean;
  };
  previewMode?: boolean;
  onExitPreview?: () => void;
  apps: SoftwareRecord[];
  summary: {
    totalSoftware: number;
    totalOn: number;
    totalOff: number;
    healthy: number;
    unhealthy: number;
  };
  search: string;
  provider: string;
  accessFilter: string;
  loading: boolean;
  error: string | null;
  banner: string | null;
  onSearchChange: (val: string) => void;
  onProviderChange: (val: string) => void;
  onAccessFilterChange: (val: string) => void;
  onRefresh: () => void;
  onRequestToggle: (software: SoftwareRecord, desiredStatus: AccessStatus) => void;
  onEditSoftware: (software: SoftwareRecord) => void;
  onSyncSoftware: (software: SoftwareRecord) => void;
  onProbeSoftware: (software: SoftwareRecord) => void;
  onOpenAdd: () => void;
  onOpenLogs: () => void;
  onOpenHealth: () => void;
  onOpenUsers: () => void;
  onOpenSecurity: () => void;
  onSignOut: () => void;
}

function formatLastAction(log?: SoftwareActivityLog | null): {
  primary: string;
  secondary: string;
} {
  if (!log) {
    return { primary: 'No actions yet', secondary: '—' };
  }
  const transition =
    log.previous_status && log.new_status
      ? `${log.previous_status} → ${log.new_status}`
      : log.action_type;
  return {
    primary: `${transition} (${log.operation_status})`,
    secondary: `${log.actor_name_snapshot} · ${new Date(log.created_at).toLocaleString()}`,
  };
}

export function DashboardView(props: DashboardViewProps) {
  const {
    admin,
    previewMode = false,
    onExitPreview,
    apps,
    summary,
    search,
    provider,
    accessFilter,
    loading,
    error,
    banner,
    onSearchChange,
    onProviderChange,
    onAccessFilterChange,
    onRefresh,
    onRequestToggle,
    onEditSoftware,
    onSyncSoftware,
    onProbeSoftware,
    onOpenAdd,
    onOpenLogs,
    onOpenHealth,
    onOpenUsers,
    onOpenSecurity,
    onSignOut,
  } = props;

  const [menuOpen, setMenuOpen] = useState(false);

  const healthHeadline =
    summary.totalSoftware === 0
      ? 'No Apps'
      : summary.unhealthy === 0
        ? `${summary.healthy}/${summary.totalSoftware}`
        : `${summary.unhealthy} Alert`;

  function renderToggleSwitch(sw: SoftwareRecord) {
    const isOn = sw.access_status === 'ON';
    const canToggle = sw.registration_status === 'ACTIVE';
    const nextStatus: AccessStatus = isOn ? 'OFF' : 'ON';
    return (
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label={`Toggle ${sw.software_name} ${nextStatus}`}
        disabled={!canToggle}
        onClick={() => onRequestToggle(sw, nextStatus)}
        className={`relative inline-flex h-9 w-[94px] shrink-0 items-center justify-between px-2.5 rounded-xl border-[2.5px] border-[#171717] shadow-[3px_3px_0px_#171717] transition-all focus:outline-none disabled:opacity-45 disabled:cursor-not-allowed ${
          isOn ? 'bg-[#C8FF3D]' : 'bg-[#FF6B5E]'
        } hover:-translate-y-0.5 active:translate-x-[1px] active:translate-y-[1px]`}
      >
        {isOn ? (
          <>
            <span className="text-xs font-extrabold tracking-wider text-[#171717]">ON</span>
            <span className="h-5 w-5 rounded-md bg-[#171717]" />
          </>
        ) : (
          <>
            <span className="h-5 w-5 rounded-md bg-[#171717]" />
            <span className="text-xs font-extrabold tracking-wider text-[#171717]">OFF</span>
          </>
        )}
      </button>
    );
  }

  return (
    <div className="min-h-screen nb-dotted-bg text-[#171717] pb-10 sm:pb-12">
      {/* Dev-only Design Preview Mode Indicator */}
      {import.meta.env.DEV && previewMode && (
        <div className="sticky top-0 z-40 border-b-[3px] border-[#171717] bg-[#171717] text-[#C8FF3D] px-3.5 sm:px-4 py-2">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 rounded-md bg-[#FF6B5E] text-[#171717] border border-white px-2 py-0.5 uppercase tracking-wider shrink-0">
                <Eye className="h-3.5 w-3.5" />
                DESIGN PREVIEW MODE
              </span>
              <span className="text-[#FFF5E8] text-[11px] sm:text-xs">
                Dev-only isolated fixtures active. Real Supabase, Gateway ON/OFF & destructive
                actions are disabled.
              </span>
            </div>
            {onExitPreview && (
              <button
                type="button"
                onClick={onExitPreview}
                className="rounded-lg border-2 border-[#C8FF3D] px-2.5 py-0.5 text-[11px] font-bold text-[#C8FF3D] hover:bg-[#C8FF3D] hover:text-[#171717] transition"
              >
                Exit Preview
              </button>
            )}
          </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-3.5 sm:pt-5 space-y-4 sm:space-y-6">
        {/* Floating Warm-Cream Header Card (No Sidebar) */}
        <header className="nb-card rounded-2xl bg-[#FFF5E8] px-3.5 sm:px-6 py-3 sm:py-3.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 relative z-30">
          <div className="flex items-center justify-between gap-2.5 min-w-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-[#8050F6] border-[2.5px] border-[#171717] shadow-[3px_3px_0px_#171717] text-[#C8FF3D]">
                <ShieldCheck className="h-5 w-5 sm:h-6 sm:w-6" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-display text-base sm:text-xl font-bold tracking-tight text-[#171717] truncate">
                    NetBounce Control Center
                  </span>
                </div>
                <div className="text-xs font-medium text-neutral-700 hidden sm:block">
                  One Dashboard. All Software. Individual ON/OFF Control.
                </div>
              </div>
            </div>

            {/* Mobile-only compact MFA + Sign Out in header top row */}
            <div className="flex sm:hidden items-center gap-1.5 shrink-0">
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border-2 border-[#171717] ${
                  admin.mfaVerified ? 'bg-[#C8FF3D]' : 'bg-[#FFC928]'
                }`}
              >
                {admin.mfaVerified ? 'AAL2' : 'AAL1'}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                title="Sign Out"
                aria-label="Sign Out"
                className="rounded-lg border-2 border-[#171717] bg-white hover:bg-[#FF6B5E] p-1.5 text-[#171717] transition"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={onOpenAdd}
              className="nb-btn flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#C8FF3D] px-3 sm:px-3.5 py-2 text-xs font-bold text-[#171717]"
            >
              <Plus className="h-4 w-4 stroke-[2.5] shrink-0" />
              <span className="truncate">Add Application</span>
            </button>

            <button
              type="button"
              onClick={onOpenLogs}
              className="nb-btn inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#8050F6] px-3 sm:px-3.5 py-2 text-xs font-bold text-white"
            >
              <FileClock className="h-4 w-4 shrink-0" />
              <span>
                <span className="hidden sm:inline">Activity </span>Logs
              </span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="nb-btn inline-flex items-center justify-center gap-1.5 rounded-xl bg-white px-3 sm:px-3.5 py-2 text-xs font-bold text-[#171717]"
              >
                <SlidersHorizontal className="h-4 w-4 shrink-0" />
                <span>Manage</span>
              </button>

              {menuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    aria-hidden="true"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div
                    onMouseLeave={() => setMenuOpen(false)}
                    className="absolute right-0 mt-2 w-56 rounded-2xl border-[3px] border-[#171717] bg-white shadow-[5px_5px_0px_#171717] py-1.5 z-40 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenHealth();
                      }}
                      className="w-full px-4 py-2.5 text-left text-xs font-bold text-[#171717] hover:bg-[#C8FF3D] flex items-center gap-2.5 transition"
                    >
                      <Activity className="h-4 w-4" />
                      Health Monitoring
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenUsers();
                      }}
                      className="w-full px-4 py-2.5 text-left text-xs font-bold text-[#171717] hover:bg-[#FFC928] flex items-center gap-2.5 transition"
                    >
                      <Users className="h-4 w-4" />
                      User Management
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenSecurity();
                      }}
                      className="w-full px-4 py-2.5 text-left text-xs font-bold text-[#171717] hover:bg-[#8050F6] hover:text-white flex items-center gap-2.5 transition"
                    >
                      <Shield className="h-4 w-4" />
                      Security & Recovery
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="hidden sm:flex items-center gap-2 rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-1.5 shadow-[3px_3px_0px_#171717]">
              <div className="text-right hidden md:block">
                <div className="text-xs font-bold text-[#171717] leading-tight">
                  {admin.name}
                </div>
                <div className="text-[10px] font-medium text-neutral-600 leading-tight">
                  {admin.email}
                </div>
              </div>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border-2 border-[#171717] ${
                  admin.mfaVerified ? 'bg-[#C8FF3D]' : 'bg-[#FFC928]'
                }`}
              >
                {admin.mfaVerified ? 'MFA AAL2' : 'AAL1'}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                title="Sign Out"
                className="rounded-lg border-2 border-[#171717] bg-[#FFF5E8] hover:bg-[#FF6B5E] p-1 text-[#171717] transition"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>

        {error && (
          <div className="rounded-2xl border-[3px] border-[#171717] bg-[#FF6B5E] px-5 py-3.5 text-sm font-bold text-[#171717] shadow-[4px_4px_0px_#171717]">
            {error}
          </div>
        )}
        {banner && (
          <div className="rounded-2xl border-[3px] border-[#171717] bg-[#C8FF3D] px-5 py-3.5 text-sm font-bold text-[#171717] shadow-[4px_4px_0px_#171717]">
            {banner}
          </div>
        )}

        {/* 4 Colourful Summary Cards (Inspired by Reference Images 1 & 2) */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
          {/* 1. Total Applications — Purple */}
          <div className="nb-card rounded-2xl bg-[#8050F6] text-white p-3.5 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider leading-tight">
                <span className="sm:hidden">Total Apps</span>
                <span className="hidden sm:inline">Total Applications</span>
              </span>
              <span className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl bg-[#C8FF3D] border-2 border-[#171717] text-[#171717]">
                <Server className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-3 sm:mt-4 flex items-end justify-between gap-2">
              <div className="rounded-xl border-2 border-[#171717] bg-white px-3 sm:px-4 py-1.5 sm:py-2 text-[#171717] font-display text-2xl sm:text-3xl font-bold leading-none shadow-[2px_2px_0px_#171717]">
                {summary.totalSoftware}
              </div>
              <div className="flex items-center gap-1 sm:gap-1.5">
                <span className="h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-full bg-[#C8FF3D] border-2 border-[#171717]" />
                <span className="h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-full bg-[#FFC928] border-2 border-[#171717]" />
                <span className="h-2.5 w-2.5 sm:h-3 sm:w-3 rounded-full bg-[#FF6B5E] border-2 border-[#171717]" />
              </div>
            </div>
          </div>

          {/* 2. Active Applications — Neon Lime */}
          <div className="nb-card rounded-2xl bg-[#C8FF3D] text-[#171717] p-3.5 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider leading-tight">
                <span className="sm:hidden">Active</span>
                <span className="hidden sm:inline">Active Applications</span>
              </span>
              <span className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl bg-white border-2 border-[#171717]">
                <CheckCircle2 className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-3 sm:mt-4 flex items-end justify-between gap-2">
              <div className="rounded-xl border-2 border-[#171717] bg-[#FFF5E8] px-3 sm:px-4 py-1.5 sm:py-2 font-display text-2xl sm:text-3xl font-bold leading-none shadow-[2px_2px_0px_#171717]">
                {summary.totalOn}
              </div>
              <span className="text-[10px] sm:text-xs font-bold bg-white border-2 border-[#171717] rounded-lg px-2 sm:px-2.5 py-1 whitespace-nowrap">
                Access ON
              </span>
            </div>
          </div>

          {/* 3. Inactive Applications — Coral Red */}
          <div className="nb-card rounded-2xl bg-[#FF6B5E] text-[#171717] p-3.5 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider leading-tight">
                <span className="sm:hidden">Inactive</span>
                <span className="hidden sm:inline">Inactive Applications</span>
              </span>
              <span className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl bg-[#FFF5E8] border-2 border-[#171717]">
                <PowerOff className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-3 sm:mt-4 flex items-end justify-between gap-2">
              <div className="rounded-xl border-2 border-[#171717] bg-[#FFF5E8] px-3 sm:px-4 py-1.5 sm:py-2 font-display text-2xl sm:text-3xl font-bold leading-none shadow-[2px_2px_0px_#171717]">
                {summary.totalOff}
              </div>
              <span className="text-[10px] sm:text-xs font-bold bg-[#FFF5E8] border-2 border-[#171717] rounded-lg px-2 sm:px-2.5 py-1 whitespace-nowrap">
                Access OFF
              </span>
            </div>
          </div>

          {/* 4. System Health — Warm Cream with Yellow/Lime Accent */}
          <button
            type="button"
            onClick={onOpenHealth}
            className="nb-card text-left rounded-2xl bg-[#FFF5E8] text-[#171717] p-3.5 sm:p-5 flex flex-col justify-between hover:-translate-y-0.5 transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider leading-tight">
                System Health
              </span>
              <span className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl bg-[#FFC928] border-2 border-[#171717]">
                <Activity className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-3 sm:mt-4 flex items-end justify-between gap-2">
              <div
                className={`rounded-xl border-2 border-[#171717] px-2.5 sm:px-3.5 py-1.5 sm:py-2 font-display text-lg sm:text-2xl font-bold leading-none shadow-[2px_2px_0px_#171717] ${
                  summary.unhealthy > 0 ? 'bg-[#FFC928]' : 'bg-[#C8FF3D]'
                }`}
              >
                {healthHeadline}
              </div>
              <span className="text-[10px] sm:text-xs font-bold bg-white border-2 border-[#171717] rounded-lg px-2 sm:px-2.5 py-1 whitespace-nowrap">
                <span className="sm:hidden">Probes →</span>
                <span className="hidden sm:inline">View Probes →</span>
              </span>
            </div>
          </button>
        </section>

        {/* Central Applications Table (Cream Frame + Crisp White Table / Mobile Cards) */}
        <section className="rounded-2xl border-[3px] border-[#171717] bg-[#FFF5E8] shadow-[6px_6px_0px_#171717] overflow-hidden">
          <div className="p-3.5 sm:p-5 border-b-[3px] border-[#171717] flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-[#171717] shrink-0">
                Registered Applications
              </h2>
              <div className="relative flex-1 sm:max-w-md flex items-center">
                <Search className="h-4 w-4 text-[#171717] absolute left-3.5" />
                <input
                  value={search}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search application or URL..."
                  className="w-full rounded-full border-[2.5px] border-[#171717] bg-white pl-10 pr-4 py-1.5 text-sm font-medium text-[#171717] placeholder:text-neutral-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={provider}
                onChange={(e) => onProviderChange(e.target.value)}
                className="flex-1 sm:flex-none rounded-full border-[2.5px] border-[#171717] bg-white px-3 sm:px-3.5 py-1.5 text-xs font-bold text-[#171717]"
              >
                <option value="">All Hosting</option>
                <option value="VERCEL">Vercel</option>
                <option value="AWS">AWS</option>
              </select>

              <select
                value={accessFilter}
                onChange={(e) => onAccessFilterChange(e.target.value)}
                className="flex-1 sm:flex-none rounded-full border-[2.5px] border-[#171717] bg-white px-3 sm:px-3.5 py-1.5 text-xs font-bold text-[#171717]"
              >
                <option value="">All Status</option>
                <option value="ON">ON Only</option>
                <option value="OFF">OFF Only</option>
              </select>

              <button
                type="button"
                onClick={onRefresh}
                title="Refresh Applications"
                className="nb-btn shrink-0 rounded-full bg-[#FFC928] p-2 text-[#171717]"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Mobile Card Layout (< 768px) */}
          <div className="md:hidden bg-white divide-y-[2.5px] divide-[#171717]/20">
            {loading && apps.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm font-medium text-neutral-600">
                Loading registered applications...
              </div>
            ) : apps.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <div className="inline-flex flex-col items-center gap-3">
                  <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FFC928] px-4 py-2 text-xs font-bold shadow-[3px_3px_0px_#171717]">
                    No Applications Registered Yet
                  </div>
                  <p className="text-xs font-medium text-neutral-700 max-w-xs">
                    Tap <strong>Add Application</strong> above to register and verify a Vercel or
                    AWS company website.
                  </p>
                </div>
              </div>
            ) : (
              apps.map((sw) => {
                const last = formatLastAction(sw.last_action);
                return (
                  <div key={sw.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-display font-bold text-[#171717] text-base leading-snug">
                          {sw.software_name}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-neutral-600">
                            {sw.application_type}
                          </span>
                          {sw.registration_status !== 'ACTIVE' && (
                            <RegistrationBadge status={sw.registration_status} />
                          )}
                        </div>
                      </div>
                      {renderToggleSwitch(sw)}
                    </div>

                    <a
                      href={sw.software_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8050F6] hover:underline break-all"
                    >
                      {sw.software_url}
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    </a>

                    <div className="flex flex-wrap items-center gap-2">
                      <ProviderBadge provider={sw.hosting_provider} />
                      <AccessBadge status={sw.access_status} />
                      <HealthBadge status={sw.health_status} />
                    </div>

                    <div className="rounded-xl border-2 border-[#171717]/20 bg-[#FFF5E8] px-3 py-2 text-[11px] space-y-0.5">
                      <div className="font-bold text-[#171717]">
                        Last Action: {last.primary}
                      </div>
                      <div className="font-medium text-neutral-600">{last.secondary}</div>
                      {sw.last_synced_at && (
                        <div className="text-[10px] font-medium text-neutral-500">
                          Synced: {new Date(sw.last_synced_at).toLocaleString()}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={import.meta.env.DEV && previewMode}
                        onClick={() => onProbeSoftware(sw)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border-2 border-[#171717] bg-white hover:bg-[#FFC928] disabled:opacity-45 px-2.5 py-2 text-xs font-bold text-[#171717]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Probe
                      </button>
                      <button
                        type="button"
                        disabled={import.meta.env.DEV && previewMode}
                        onClick={() => onSyncSoftware(sw)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border-2 border-[#171717] bg-white hover:bg-[#FFF5E8] disabled:opacity-45 px-2.5 py-2 text-xs font-bold text-[#171717]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Sync
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditSoftware(sw)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border-2 border-[#171717] bg-white hover:bg-[#FFC928] px-2.5 py-2 text-xs font-bold text-[#171717]"
                      >
                        <Wrench className="h-3.5 w-3.5" />
                        {sw.registration_status !== 'ACTIVE' ? 'Verify / Edit' : 'Edit'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table Layout (>= 768px) */}
          <div className="hidden md:block overflow-x-auto bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b-[2.5px] border-[#171717] bg-[#FFF5E8] text-[11px] font-bold uppercase tracking-wider text-[#171717]">
                <tr>
                  <th className="px-5 py-3.5">Application Name</th>
                  <th className="px-5 py-3.5">Application URL</th>
                  <th className="px-5 py-3.5">Hosting Provider</th>
                  <th className="px-5 py-3.5">Access Status</th>
                  <th className="px-5 py-3.5">Health Status</th>
                  <th className="px-5 py-3.5">Last Action</th>
                  <th className="px-5 py-3.5 text-right">ON / OFF Toggle</th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-[#171717]/20">
                {loading && apps.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-12 text-center font-medium text-neutral-600">
                      Loading registered applications...
                    </td>
                  </tr>
                ) : apps.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-14 text-center">
                      <div className="inline-flex flex-col items-center gap-3">
                        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FFC928] px-4 py-2 text-xs font-bold shadow-[3px_3px_0px_#171717]">
                          No Applications Registered Yet
                        </div>
                        <p className="text-sm font-medium text-neutral-700 max-w-md">
                          Click <strong>Add Application</strong> in the header to register and
                          verify a Vercel or AWS company website.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  apps.map((sw) => {
                    const isOn = sw.access_status === 'ON';
                    const canToggle = sw.registration_status === 'ACTIVE';
                    const nextStatus: AccessStatus = isOn ? 'OFF' : 'ON';
                    const last = formatLastAction(sw.last_action);

                    return (
                      <tr key={sw.id} className="hover:bg-[#FFF5E8]/80 transition">
                        <td className="px-5 py-4">
                          <div className="font-display font-bold text-[#171717] text-base">
                            {sw.software_name}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-neutral-600">
                              {sw.application_type}
                            </span>
                            {sw.registration_status !== 'ACTIVE' && (
                              <RegistrationBadge status={sw.registration_status} />
                            )}
                          </div>
                        </td>

                        <td className="px-5 py-4">
                          <a
                            href={sw.software_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8050F6] hover:underline break-all"
                          >
                            {sw.software_url}
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                          </a>
                        </td>

                        <td className="px-5 py-4">
                          <ProviderBadge provider={sw.hosting_provider} />
                        </td>

                        <td className="px-5 py-4">
                          <AccessBadge status={sw.access_status} />
                        </td>

                        <td className="px-5 py-4">
                          <div className="flex items-center gap-2">
                            <HealthBadge status={sw.health_status} />
                            <button
                              type="button"
                              disabled={import.meta.env.DEV && previewMode}
                              onClick={() => onProbeSoftware(sw)}
                              title={
                                import.meta.env.DEV && previewMode
                                  ? 'Disabled in Design Preview Mode'
                                  : 'Run Health Probe'
                              }
                              className="rounded-lg border-2 border-[#171717] bg-white hover:bg-[#FFC928] disabled:opacity-45 p-1 text-[#171717] transition"
                            >
                              <RefreshCw className="h-3 w-3" />
                            </button>
                          </div>
                        </td>

                        <td className="px-5 py-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-xs font-bold ${
                                sw.last_action?.operation_status === 'FAILED'
                                  ? 'text-[#D63327]'
                                  : 'text-[#171717]'
                              }`}
                            >
                              {last.primary}
                            </span>
                            {sw.pending_operation && (
                              <span className="rounded border border-[#171717] bg-[#FFC928] px-1.5 py-0.5 text-[10px] font-bold text-[#171717]">
                                PENDING → {sw.pending_operation.requested_status}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-medium text-neutral-600 mt-0.5">
                            {last.secondary}
                          </div>
                          {sw.last_action?.operation_status === 'FAILED' &&
                            sw.last_successful_action && (
                              <div className="text-[10px] font-semibold text-neutral-700 mt-0.5">
                                Last OK: {formatLastAction(sw.last_successful_action).primary}
                              </div>
                            )}
                          {sw.last_synced_at && (
                            <div className="text-[10px] font-medium text-neutral-500 mt-0.5">
                              Synced: {new Date(sw.last_synced_at).toLocaleString()}
                            </div>
                          )}
                        </td>

                        <td className="px-5 py-4">
                          <div className="flex items-center justify-end gap-2.5">
                            <button
                              type="button"
                              disabled={import.meta.env.DEV && previewMode}
                              onClick={() => onSyncSoftware(sw)}
                              title={
                                import.meta.env.DEV && previewMode
                                  ? 'Disabled in Design Preview Mode'
                                  : 'Reconcile Gateway State'
                              }
                              className="rounded-lg border-2 border-[#171717] bg-white hover:bg-[#FFF5E8] disabled:opacity-45 p-1.5 text-[#171717] transition"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onEditSoftware(sw)}
                              title="Verify, Edit, or Delete Application"
                              className={`rounded-lg border-2 border-[#171717] ${
                                sw.registration_status !== 'ACTIVE'
                                  ? 'bg-[#FFC928] hover:bg-[#C8FF3D] px-2.5 py-1.5 inline-flex items-center gap-1 text-xs font-bold'
                                  : 'bg-white hover:bg-[#FFC928] p-1.5'
                              } text-[#171717] transition`}
                            >
                              <Wrench className="h-3.5 w-3.5" />
                              {sw.registration_status !== 'ACTIVE' && <span>Verify</span>}
                            </button>

                            {/* Neubrutalist ON / OFF Switch */}
                            {renderToggleSwitch(sw)}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
