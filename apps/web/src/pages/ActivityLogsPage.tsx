import { useCallback, useEffect, useState } from 'react';
import type { AdminUser, SoftwareActivityLog, SoftwareRecord } from '@netbounce/shared';
import {
  PREVIEW_ADMINS,
  PREVIEW_LOGS,
  PREVIEW_SOFTWARE,
} from '../dev/previewFixtures';
import { apiClient } from '../lib/apiClient';

export function ActivityLogsPage({ previewMode = false }: { previewMode?: boolean }) {
  const [logs, setLogs] = useState<SoftwareActivityLog[]>([]);
  const [apps, setApps] = useState<SoftwareRecord[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);

  const [softwareId, setSoftwareId] = useState('');
  const [adminId, setAdminId] = useState('');
  const [status, setStatus] = useState('');
  const [action, setAction] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (import.meta.env.DEV && previewMode) {
      setApps(PREVIEW_SOFTWARE);
      setAdmins(PREVIEW_ADMINS);
      setLogs(
        PREVIEW_LOGS.filter((l) => {
          if (softwareId && l.software_id !== softwareId) return false;
          if (adminId && l.performed_by !== adminId) return false;
          if (status && l.operation_status !== status) return false;
          if (action && l.action_type !== action) return false;
          return true;
        })
      );
      return;
    }

    try {
      const [logsRes, swRes, usersRes] = await Promise.all([
        apiClient.listLogs({
          softwareId: softwareId || undefined,
          adminId: adminId || undefined,
          status: status || undefined,
          action: action || undefined,
          from: fromDate ? new Date(fromDate).toISOString() : undefined,
          to: toDate ? new Date(`${toDate}T23:59:59Z`).toISOString() : undefined,
        }),
        apiClient.listSoftware(),
        apiClient.listUsers(),
      ]);
      setLogs(logsRes.logs);
      setApps(swRes.software);
      setAdmins(usersRes.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load activity logs');
    }
  }, [previewMode, softwareId, adminId, status, action, fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FF6B5E] p-3.5 text-sm font-bold text-[#171717]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        <select
          value={softwareId}
          onChange={(e) => setSoftwareId(e.target.value)}
          className="rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-bold text-[#171717]"
        >
          <option value="">All Software</option>
          {apps.map((a) => (
            <option key={a.id} value={a.id}>
              {a.software_name}
            </option>
          ))}
        </select>

        <select
          value={adminId}
          onChange={(e) => setAdminId(e.target.value)}
          className="rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-bold text-[#171717]"
        >
          <option value="">All Administrators</option>
          {admins.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>

        <select
          value={action}
          onChange={(e) => setAction(e.target.value)}
          className="rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-bold text-[#171717]"
        >
          <option value="">All Actions</option>
          <option value="ACCESS_TOGGLE">ACCESS_TOGGLE</option>
          <option value="EMERGENCY_TOGGLE">EMERGENCY_TOGGLE</option>
          <option value="REGISTER">REGISTER</option>
          <option value="ACTIVATE_GATEWAY">ACTIVATE_GATEWAY</option>
          <option value="CONFIG_UPDATE">CONFIG_UPDATE</option>
        </select>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-bold text-[#171717]"
        >
          <option value="">All Results</option>
          <option value="SUCCEEDED">SUCCEEDED</option>
          <option value="FAILED">FAILED</option>
        </select>

        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-bold text-[#171717]"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-bold text-[#171717]"
        />
      </div>

      <div className="nb-card rounded-2xl bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b-[2.5px] border-[#171717] bg-[#8050F6]/15 text-[#171717] uppercase font-bold">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-4 py-3">Administrator</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Transition</th>
              <th className="px-4 py-3">Channel</th>
              <th className="px-4 py-3">Result</th>
              <th className="px-4 py-3">Error Details</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-[#171717]/10">
            {logs.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center font-medium text-neutral-600">
                  No activity logs matched the current filters.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id} className="hover:bg-[#FFF5E8]/70">
                  <td className="px-4 py-3 whitespace-nowrap font-medium text-[#171717]">
                    {new Date(l.created_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-bold text-[#171717]">{l.actor_name_snapshot}</div>
                    <div className="text-[11px] text-neutral-600">{l.actor_email_snapshot}</div>
                  </td>
                  <td className="px-4 py-3 font-mono font-bold text-[#8050F6]">
                    {l.action_type}
                  </td>
                  <td className="px-4 py-3 font-semibold text-[#171717]">
                    {l.previous_status ?? '—'} → {l.new_status ?? '—'}
                  </td>
                  <td className="px-4 py-3 font-medium text-neutral-700">
                    {l.execution_channel}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded-md border-2 border-[#171717] font-bold ${
                        l.operation_status === 'SUCCEEDED'
                          ? 'bg-[#C8FF3D] text-[#171717]'
                          : 'bg-[#FF6B5E] text-[#171717]'
                      }`}
                    >
                      {l.operation_status}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-medium text-[#171717] max-w-xs truncate">
                    {l.error_message ?? '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
