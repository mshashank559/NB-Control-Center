import { useState, type FormEvent } from 'react';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import type { HostingProvider, SoftwareRecord } from '@netbounce/shared';
import { apiClient } from '../lib/apiClient';

export function AddSoftwarePage({
  onCompleted,
  previewMode = false,
}: {
  onCompleted: () => void;
  previewMode?: boolean;
}) {
  const [softwareName, setSoftwareName] = useState('');
  const [softwareUrl, setSoftwareUrl] = useState('');
  const [hostingProvider, setHostingProvider] = useState<HostingProvider>('VERCEL');
  const [applicationType, setApplicationType] = useState('CRM');
  const [originTargetUrl, setOriginTargetUrl] = useState('');
  const [secretKeyRef, setSecretKeyRef] = useState('');
  const [dnsMode, setDnsMode] = useState<
    'CLOUDFLARE_DNS' | 'CLOUDFLARE_FOR_SAAS' | 'DIRECT_VERCEL_MIDDLEWARE'
  >('CLOUDFLARE_DNS');

  const [draft, setDraft] = useState<SoftwareRecord | null>(null);
  const [domainVerified, setDomainVerified] = useState(false);
  const [originVerified, setOriginVerified] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleCreateDraft(e: FormEvent) {
    e.preventDefault();
    if (import.meta.env.DEV && previewMode) {
      setStatusMsg(
        'DESIGN PREVIEW MODE: Registration mutations and gateway activations are disabled.'
      );
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await apiClient.createSoftware({
        softwareName,
        softwareUrl,
        hostingProvider,
        applicationType,
        originReference: {
          targetUrl: originTargetUrl,
          secretKeyRef: secretKeyRef || undefined,
          healthCheckPath: '/',
        },
        gatewayReference: { dnsMode },
      });
      setDraft(res.software);
      setStatusMsg(
        'Draft saved. Complete Domain Verification and Origin Anti-Bypass Verification before activating gateway control.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyDomain() {
    if (!draft) return;
    setError(null);
    setBusy(true);
    try {
      const res = await apiClient.verifyDomain(draft.id);
      setDomainVerified(res.verification.verified);
      setStatusMsg(res.verification.details);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Domain verification failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOrigin() {
    if (!draft) return;
    setError(null);
    setBusy(true);
    try {
      const res = await apiClient.verifyOrigin(draft.id);
      const ok = res.verification.originReachable && res.verification.antiBypassEnforced;
      setOriginVerified(ok);
      setStatusMsg(res.verification.details);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Origin verification failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleActivate() {
    if (!draft) return;
    setError(null);
    setBusy(true);
    try {
      await apiClient.activateSoftware(draft.id, 'ON');
      onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gateway activation failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FFC928] p-4 text-xs font-bold text-[#171717] shadow-[3px_3px_0px_#171717]">
        Saving a URL alone never grants control. Complete domain, origin, and anti-bypass
        verification to activate gateway enforcement.
      </div>

      {error && (
        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FF6B5E] p-3.5 text-sm font-bold text-[#171717] flex gap-2 shadow-[3px_3px_0px_#171717]">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#C8FF3D] p-3.5 text-sm font-bold text-[#171717] shadow-[3px_3px_0px_#171717]">
          {statusMsg}
        </div>
      )}

      {!draft ? (
        <form
          onSubmit={handleCreateDraft}
          className="nb-card rounded-2xl bg-white p-6 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase text-[#171717] mb-1.5">
                Software Name
              </label>
              <input
                required
                value={softwareName}
                onChange={(e) => setSoftwareName(e.target.value)}
                placeholder="NetBounce CRM"
                className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-[#171717] mb-1.5">
                Application Type
              </label>
              <input
                required
                value={applicationType}
                onChange={(e) => setApplicationType(e.target.value)}
                placeholder="CRM / HR / Marketing"
                className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-[#171717] mb-1.5">
              Existing Public Website URL (Preserved URL)
            </label>
            <input
              type="url"
              required
              value={softwareUrl}
              onChange={(e) => {
                const nextUrl = e.target.value;
                setSoftwareUrl(nextUrl);
                if (dnsMode === 'DIRECT_VERCEL_MIDDLEWARE') {
                  setOriginTargetUrl(nextUrl);
                }
              }}
              placeholder={
                dnsMode === 'DIRECT_VERCEL_MIDDLEWARE'
                  ? 'https://netbounce-placement-crm.vercel.app'
                  : 'https://crm.company-domain.com'
              }
              className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase text-[#171717] mb-1.5">
                Hosting Provider
              </label>
              <select
                value={hostingProvider}
                onChange={(e) => setHostingProvider(e.target.value as HostingProvider)}
                className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-bold text-[#171717]"
              >
                <option value="VERCEL">Vercel</option>
                <option value="AWS">AWS</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-[#171717] mb-1.5">
                Gateway / Control Mode
              </label>
              <select
                value={dnsMode}
                onChange={(e) => {
                  const nextMode = e.target.value as
                    | 'CLOUDFLARE_DNS'
                    | 'CLOUDFLARE_FOR_SAAS'
                    | 'DIRECT_VERCEL_MIDDLEWARE';
                  setDnsMode(nextMode);
                  if (nextMode === 'DIRECT_VERCEL_MIDDLEWARE') {
                    setHostingProvider('VERCEL');
                    if (softwareUrl) setOriginTargetUrl(softwareUrl);
                    if (!secretKeyRef) setSecretKeyRef('vercel-crm-direct');
                  }
                }}
                className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-bold text-[#171717]"
              >
                <option value="CLOUDFLARE_DNS">Cloudflare Authoritative DNS</option>
                <option value="CLOUDFLARE_FOR_SAAS">Cloudflare for SaaS (External DNS)</option>
                <option value="DIRECT_VERCEL_MIDDLEWARE">
                  Direct Vercel Edge Middleware (Keep *.vercel.app URL)
                </option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-[#171717] mb-1.5">
              Origin Configuration Target URL
            </label>
            <input
              type="url"
              required
              value={originTargetUrl}
              onChange={(e) => setOriginTargetUrl(e.target.value)}
              placeholder={
                dnsMode === 'DIRECT_VERCEL_MIDDLEWARE'
                  ? 'https://netbounce-placement-crm.vercel.app'
                  : 'https://nb-crm-internal.vercel.app or https://alb-origin.internal'
              }
              className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-[#171717] mb-1.5">
              Origin Secret Key Reference (Vault/Env Key Name)
            </label>
            <input
              value={secretKeyRef}
              onChange={(e) => setSecretKeyRef(e.target.value)}
              placeholder="crm-origin-secret"
              className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-sm font-medium text-[#171717] focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={busy || (import.meta.env.DEV && previewMode)}
            className="nb-btn w-full rounded-xl bg-[#8050F6] py-3 text-sm font-bold text-white disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {import.meta.env.DEV && previewMode
              ? 'Save Disabled in Design Preview Mode'
              : busy
                ? 'Saving Draft...'
                : 'Save Draft & Proceed to Verification →'}
          </button>
        </form>
      ) : (
        <div className="nb-card rounded-2xl bg-white p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-lg font-bold text-[#171717]">
                {draft.software_name}
              </h3>
              <p className="text-xs font-semibold text-[#8050F6]">{draft.software_url}</p>
            </div>
            <span className="rounded-lg border-2 border-[#171717] bg-[#FFC928] px-2.5 py-1 text-xs font-bold">
              PENDING VERIFICATION
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] p-4">
              <div>
                <div className="text-sm font-bold text-[#171717] flex items-center gap-2">
                  {draft.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE'
                    ? '1. Direct Vercel Hostname Verification'
                    : '1. Domain Ownership Verification'}
                  {domainVerified && <CheckCircle2 className="h-4 w-4 text-[#171717]" />}
                </div>
                <div className="text-xs font-medium text-neutral-700 mt-0.5 break-all">
                  {draft.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE'
                    ? `Confirms direct Vercel host (${draft.normalized_hostname}) without GoDaddy/Cloudflare DNS`
                    : `Verifies DNS TXT (_netbounce-verify.${draft.normalized_hostname}) or CNAME`}
                </div>
              </div>
              <button
                disabled={busy}
                onClick={() => void handleVerifyDomain()}
                className="nb-btn w-full sm:w-auto rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-[#171717] shrink-0"
              >
                Verify Domain
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] p-4">
              <div>
                <div className="text-sm font-bold text-[#171717] flex items-center gap-2">
                  {draft.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE'
                    ? '2. Vercel Edge Middleware Gate Check'
                    : '2. Origin & Anti-Bypass Check'}
                  {originVerified && <CheckCircle2 className="h-4 w-4 text-[#171717]" />}
                </div>
                <div className="text-xs font-medium text-neutral-700 mt-0.5">
                  {draft.gateway_reference.dnsMode === 'DIRECT_VERCEL_MIDDLEWARE'
                    ? 'Confirms middleware.ts is deployed & armed on Vercel (x-edge-gate-status: ready).'
                    : 'Confirms origin accepts gateway secret AND rejects unauthenticated direct requests (401/403).'}
                </div>
              </div>
              <button
                disabled={busy}
                onClick={() => void handleVerifyOrigin()}
                className="nb-btn w-full sm:w-auto rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-[#171717] shrink-0"
              >
                Verify Origin
              </button>
            </div>
          </div>

          <button
            disabled={busy || !domainVerified || !originVerified}
            onClick={() => void handleActivate()}
            className="nb-btn w-full rounded-xl bg-[#C8FF3D] disabled:opacity-45 py-3 text-sm font-bold text-[#171717]"
          >
            Activate Gateway Integration
          </button>
        </div>
      )}
    </div>
  );
}
