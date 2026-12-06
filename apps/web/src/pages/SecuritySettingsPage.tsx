import { useEffect, useState } from 'react';
import type { ControlSetting, SecurityEvent } from '@netbounce/shared';
import { PREVIEW_SECURITY_EVENTS, PREVIEW_SETTINGS } from '../dev/previewFixtures';
import { apiClient } from '../lib/apiClient';
import { supabase } from '../lib/supabase';

export function SecuritySettingsPage({
  mfaVerified,
  previewMode = false,
}: {
  mfaVerified: boolean;
  previewMode?: boolean;
}) {
  const [settings, setSettings] = useState<ControlSetting[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEvent[]>([]);
  const [unavailableMsg, setUnavailableMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function loadSettings() {
    if (import.meta.env.DEV && previewMode) {
      setSettings(PREVIEW_SETTINGS);
      setSecurityEvents(PREVIEW_SECURITY_EVENTS);
      const unavail = PREVIEW_SETTINGS.find((s) => s.setting_key === 'unavailable_response');
      const msg = unavail?.setting_value?.message;
      if (typeof msg === 'string') setUnavailableMsg(msg);
      return;
    }

    try {
      const [settingsRes, eventsRes] = await Promise.all([
        apiClient.listSettings(),
        apiClient.listSecurityEvents(25),
      ]);
      setSettings(settingsRes.settings);
      setSecurityEvents(eventsRes.events);
      const unavail = settingsRes.settings.find(
        (s) => s.setting_key === 'unavailable_response'
      );
      const msg = unavail?.setting_value?.message;
      if (typeof msg === 'string') setUnavailableMsg(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    }
  }

  useEffect(() => {
    void loadSettings();
  }, [previewMode]);

  async function handleReplayEmergency() {
    if (import.meta.env.DEV && previewMode) return;
    setError(null);
    setStatusMsg(null);
    try {
      const res = await apiClient.replayEmergencyLogs();
      setStatusMsg(`Imported ${res.imported} emergency recovery audit log(s) from gateway.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Emergency replay failed');
    }
  }

  async function handleSaveUnavailableMessage() {
    if (import.meta.env.DEV && previewMode) return;
    setError(null);
    setStatusMsg(null);
    setSaving(true);
    try {
      await apiClient.updateSetting('unavailable_response', {
        title: 'Site Unreachable',
        message: unavailableMsg.trim(),
        statusCode: 503,
      });
      setStatusMsg('Updated default unavailable response message.');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update setting');
    } finally {
      setSaving(false);
    }
  }

  const isPreview = import.meta.env.DEV && previewMode;

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FF6B5E] p-3.5 text-sm font-bold text-[#171717]">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#C8FF3D] p-3.5 text-sm font-bold text-[#171717]">
          {statusMsg}
        </div>
      )}

      <div className="nb-card rounded-2xl bg-white p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-[#171717]">Session & MFA Security</h3>
        <p className="text-xs font-medium text-[#171717]">
          Assurance Level:{' '}
          <span className="font-mono font-bold rounded border border-[#171717] bg-[#C8FF3D] px-2 py-0.5">
            {mfaVerified ? 'AAL2 (MFA Verified)' : 'AAL1'}
          </span>
        </p>
        <button
          disabled={isPreview}
          onClick={async () => {
            if (isPreview) return;
            try {
              await apiClient.recordLogoutEvent('global');
            } catch {
              // Best-effort audit record
            }
            await supabase.auth.signOut({ scope: 'global' });
          }}
          className="nb-btn rounded-xl bg-[#FF6B5E] px-4 py-2 text-xs font-bold text-[#171717] disabled:opacity-45 disabled:cursor-not-allowed"
        >
          {isPreview
            ? 'Global Sign Out Disabled in Preview'
            : 'Revoke All Active Sessions (Global Sign Out)'}
        </button>
      </div>

      <div className="nb-card rounded-2xl bg-[#FFC928] p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-[#171717]">
          Emergency Recovery Audit Sync
        </h3>
        <p className="text-xs font-medium text-[#171717]">
          Pulls break-glass commands executed directly against Cloudflare Durable Objects
          while the Control Center was offline and records them into immutable audit logs.
        </p>
        <button
          disabled={isPreview}
          onClick={() => void handleReplayEmergency()}
          className="nb-btn rounded-xl bg-white px-4 py-2 text-xs font-bold text-[#171717] disabled:opacity-45 disabled:cursor-not-allowed"
        >
          {isPreview ? 'Replay Disabled in Preview' : 'Replay Gateway Emergency Logs'}
        </button>
      </div>

      <div className="nb-card rounded-2xl bg-white p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-[#171717]">
          Default 503 Unavailable Response Message
        </h3>
        <textarea
          rows={3}
          readOnly={isPreview}
          value={unavailableMsg}
          onChange={(e) => setUnavailableMsg(e.target.value)}
          placeholder="This application is currently unavailable..."
          className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-xs font-medium text-[#171717] focus:bg-white focus:outline-none"
        />
        <button
          disabled={isPreview || saving || !unavailableMsg.trim()}
          onClick={() => void handleSaveUnavailableMessage()}
          className="nb-btn rounded-xl bg-[#8050F6] disabled:opacity-45 disabled:cursor-not-allowed px-4 py-2 text-xs font-bold text-white"
        >
          {isPreview
            ? 'Save Disabled in Preview'
            : saving
              ? 'Saving...'
              : 'Save Default Message'}
        </button>
      </div>

      <div className="nb-card rounded-2xl bg-white p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-[#171717]">
          Stored Non-Sensitive Platform Settings
        </h3>
        <div className="space-y-2">
          {settings.map((s) => (
            <div
              key={s.id}
              className="rounded-xl border-2 border-[#171717] bg-[#FFF5E8] p-3 text-xs"
            >
              <div className="font-mono font-bold text-[#8050F6]">{s.setting_key}</div>
              <pre className="mt-1 text-[#171717] overflow-x-auto font-mono">
                {JSON.stringify(s.setting_value, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      </div>

      <div className="nb-card rounded-2xl bg-white p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-[#171717]">
          Immutable Security Event History
        </h3>
        {securityEvents.length === 0 ? (
          <p className="text-xs font-medium text-neutral-600">No security events recorded yet.</p>
        ) : (
          <div className="space-y-2">
            {securityEvents.map((ev) => (
              <div
                key={ev.id}
                className="rounded-xl border-2 border-[#171717] bg-[#FFF5E8] p-3 text-xs flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-mono font-bold text-[#8050F6]">{ev.event_type}</span>
                  <div className="text-[11px] font-medium text-neutral-700 mt-0.5">
                    {ev.actor_email ?? 'Anonymous'} · {new Date(ev.created_at).toLocaleString()}
                  </div>
                </div>
                <span
                  className={`rounded-md border-2 border-[#171717] px-2 py-0.5 text-[10px] font-bold ${
                    ev.outcome === 'SUCCEEDED' ? 'bg-[#C8FF3D]' : 'bg-[#FF6B5E]'
                  }`}
                >
                  {ev.outcome}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
