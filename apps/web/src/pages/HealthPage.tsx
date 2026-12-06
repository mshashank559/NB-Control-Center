import { useEffect, useState } from 'react';
import type { SoftwareHealthCheck, SoftwareRecord } from '@netbounce/shared';
import { AccessBadge, HealthBadge } from '../components/StatusBadges';
import { PREVIEW_HEALTH_CHECKS, PREVIEW_SOFTWARE } from '../dev/previewFixtures';
import { apiClient } from '../lib/apiClient';

export function HealthPage({ previewMode = false }: { previewMode?: boolean }) {
  const [apps, setApps] = useState<SoftwareRecord[]>([]);
  const [checks, setChecks] = useState<SoftwareHealthCheck[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (import.meta.env.DEV && previewMode) {
      setApps(PREVIEW_SOFTWARE);
      setChecks(
        selectedId
          ? PREVIEW_HEALTH_CHECKS.filter((c) => c.software_id === selectedId)
          : PREVIEW_HEALTH_CHECKS
      );
      return;
    }

    void Promise.all([
      apiClient.listSoftware(),
      apiClient.listHealthChecks(selectedId || undefined),
    ])
      .then(([swRes, hcRes]) => {
        setApps(swRes.software);
        setChecks(hcRes.checks);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load health checks'));
  }, [previewMode, selectedId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-bold text-[#171717] rounded-lg border-2 border-[#171717] bg-[#C8FF3D] px-3 py-1.5">
          Gateway availability & Origin health are tracked independently from ON/OFF state.
        </p>
        <select
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          className="rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-bold text-[#171717]"
        >
          <option value="">All Applications</option>
          {apps.map((a) => (
            <option key={a.id} value={a.id}>
              {a.software_name}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FF6B5E] p-3.5 text-sm font-bold text-[#171717]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {apps.map((sw) => (
          <div key={sw.id} className="nb-card rounded-2xl bg-white p-4 space-y-2.5">
            <div className="font-display font-bold text-[#171717]">{sw.software_name}</div>
            <div className="text-xs font-semibold text-[#8050F6] truncate">{sw.software_url}</div>
            <div className="flex flex-wrap gap-2 pt-1">
              <AccessBadge status={sw.access_status} />
              <HealthBadge status={sw.health_status} />
            </div>
          </div>
        ))}
      </div>

      <div className="nb-card rounded-2xl bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b-[2.5px] border-[#171717] bg-[#FFC928] text-[#171717] uppercase font-bold">
            <tr>
              <th className="px-4 py-3">Checked At</th>
              <th className="px-4 py-3">Probe Target</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Response Time</th>
              <th className="px-4 py-3">HTTP Code</th>
              <th className="px-4 py-3">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-[#171717]/10">
            {checks.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center font-medium text-neutral-600">
                  No health probe checks recorded yet.
                </td>
              </tr>
            ) : (
              checks.map((c) => (
                <tr key={c.id} className="hover:bg-[#FFF5E8]/70">
                  <td className="px-4 py-3 font-medium text-[#171717]">
                    {new Date(c.checked_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 font-mono font-bold text-[#8050F6]">
                    {c.probe_target}
                  </td>
                  <td className="px-4 py-3">
                    <HealthBadge status={c.health_status} />
                  </td>
                  <td className="px-4 py-3 font-semibold text-[#171717]">
                    {c.response_time !== null ? `${c.response_time} ms` : '—'}
                  </td>
                  <td className="px-4 py-3 font-semibold text-[#171717]">
                    {c.response_code ?? '—'}
                  </td>
                  <td className="px-4 py-3 text-neutral-700">{c.error_details ?? 'OK'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
