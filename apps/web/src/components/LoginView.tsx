import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, Lock, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface LoginViewProps {
  mfaRequired: boolean;
  onAuthenticated: () => void;
  onEnterPreview?: () => void;
}

export function LoginView({ mfaRequired, onAuthenticated, onEnterPreview }: LoginViewProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [enrollQr, setEnrollQr] = useState<string | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const prepareInFlight = useRef<Promise<{
    factorId: string | null;
    qr: string | null;
  }> | null>(null);

  // Returns the verified factor to challenge, or enrolls a fresh factor
  // (after removing stale unverified ones whose QR cannot be re-fetched).
  // Concurrent callers share one in-flight preparation so two enrollments
  // with the same friendly name can never race.
  function prepareMfaFactorOnce(): Promise<{
    factorId: string | null;
    qr: string | null;
  }> {
    if (!prepareInFlight.current) {
      prepareInFlight.current = prepareMfaFactor().finally(() => {
        prepareInFlight.current = null;
      });
    }
    return prepareInFlight.current;
  }

  async function prepareMfaFactor(): Promise<{ factorId: string | null; qr: string | null }> {
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const totpFactors = factors?.totp ?? [];
    const verified = totpFactors.find((f) => f.status === 'verified');
    if (verified) {
      return { factorId: verified.id, qr: null };
    }
    for (const stale of totpFactors) {
      await supabase.auth.mfa.unenroll({ factorId: stale.id });
    }
    const doEnroll = () =>
      supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'NetBounce Control Authenticator',
      });
    let res = await doEnroll();
    if (res.error) {
      // A concurrent enrollment may have just created the factor; remove
      // unverified leftovers and retry once.
      const { data: current } = await supabase.auth.mfa.listFactors();
      for (const stale of current?.totp ?? []) {
        if (stale.status !== 'verified') {
          await supabase.auth.mfa.unenroll({ factorId: stale.id });
        }
      }
      res = await doEnroll();
    }
    if (res.error) throw res.error;
    return { factorId: res.data.id, qr: res.data.totp.qr_code };
  }

  useEffect(() => {
    if (!mfaRequired || !isSupabaseConfigured) return;
    if (factorId || enrollQr) return;
    void (async () => {
      setError(null);
      setLoading(true);
      try {
        const prep = await prepareMfaFactorOnce();
        setFactorId(prep.factorId);
        setEnrollQr(prep.qr);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to start MFA enrollment');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mfaRequired]);

  async function handlePasswordLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { error: signInErr } = await supabase.auth.signInWithPassword({ email, password });
      if (signInErr) throw signInErr;

      const prep = await prepareMfaFactorOnce();
      setFactorId(prep.factorId);
      setEnrollQr(prep.qr);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyMfa(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let activeFactorId = factorId;
      if (!activeFactorId) {
        const prep = await prepareMfaFactorOnce();
        if (!prep.factorId) {
          throw new Error('MFA factor enrollment failed');
        }
        activeFactorId = prep.factorId;
        setFactorId(prep.factorId);
        setEnrollQr(prep.qr);
        if (prep.qr) {
          setLoading(false);
          return;
        }
      }

      const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({
        factorId: activeFactorId,
      });
      if (chErr) throw chErr;

      const { error: verErr } = await supabase.auth.mfa.verify({
        factorId: activeFactorId,
        challengeId: challenge.id,
        code: totpCode.trim(),
      });
      if (verErr) throw verErr;

      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid MFA code');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen nb-dotted-bg flex items-center justify-center px-3.5 sm:px-4 py-6 sm:py-10 relative overflow-hidden">
      {/* Geometric accents inspired by Reference Image 2 */}
      <div className="hidden md:block absolute top-14 left-16 h-16 w-16 rounded-2xl bg-[#8050F6] border-[3px] border-[#171717] shadow-[4px_4px_0px_#171717] -rotate-12" />
      <div className="hidden md:block absolute bottom-16 left-24 h-12 w-12 rounded-full bg-[#FF6B5E] border-[3px] border-[#171717] shadow-[4px_4px_0px_#171717]" />
      <div className="hidden md:block absolute bottom-14 right-16 h-20 w-20 rounded-full bg-[#C8FF3D] border-[3px] border-[#171717] shadow-[4px_4px_0px_#171717]" />

      <div className="w-full max-w-md rounded-3xl border-[3px] border-[#171717] bg-[#FFF5E8] shadow-[6px_6px_0px_#171717] sm:shadow-[8px_8px_0px_#171717] overflow-hidden relative z-10">
        <div className="bg-[#8050F6] border-b-[3px] border-[#171717] p-5 sm:p-6 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl bg-[#C8FF3D] border-[2.5px] border-[#171717] shadow-[3px_3px_0px_#171717] text-[#171717]">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate">
                NetBounce Control Center
              </h1>
              <p className="text-xs font-medium text-white/90">
                Centralised Website Access Control
              </p>
            </div>
          </div>
          <Sparkles className="h-5 w-5 text-[#FFC928] shrink-0" />
        </div>

        <div className="p-5 sm:p-7 space-y-5">
          {!isSupabaseConfigured && (
            <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FFC928] p-3.5 text-xs font-semibold text-[#171717] flex gap-2.5 shadow-[3px_3px_0px_#171717]">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Set <code className="font-bold">VITE_SUPABASE_URL</code> and{' '}
                <code className="font-bold">VITE_SUPABASE_ANON_KEY</code> in{' '}
                <code className="font-bold">apps/web/.env</code> to enable administrator login.
              </span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FF6B5E] p-3.5 text-sm font-bold text-[#171717] shadow-[3px_3px_0px_#171717]">
              {error}
            </div>
          )}

          {!mfaRequired && !factorId ? (
            <form onSubmit={handlePasswordLogin} autoComplete="off" className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#171717] mb-1.5">
                  Administrator Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="shashank.m@netbounceplacement.com"
                  autoComplete="off"
                  className="w-full rounded-xl border-[2.5px] border-[#171717] bg-white px-3.5 py-2.5 text-sm font-medium text-[#171717] placeholder:text-neutral-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#171717] mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  className="w-full rounded-xl border-[2.5px] border-[#171717] bg-white px-3.5 py-2.5 text-sm font-medium text-[#171717] placeholder:text-neutral-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="nb-btn w-full rounded-xl bg-[#C8FF3D] py-3 text-sm font-bold text-[#171717] disabled:opacity-60"
              >
                {loading ? 'Verifying Credentials...' : 'Continue to MFA Verification →'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyMfa} className="space-y-4">
              <div className="inline-flex items-center gap-2 rounded-lg bg-[#FFC928] border-2 border-[#171717] px-3 py-1.5 text-xs font-bold text-[#171717]">
                <Lock className="h-3.5 w-3.5" />
                <span>Two-Factor Authentication (AAL2)</span>
              </div>
              {enrollQr && (
                <div className="rounded-xl border-[2.5px] border-[#171717] bg-white p-4 flex flex-col items-center">
                  <img
                    src={enrollQr}
                    alt="Scan TOTP QR"
                    className="h-40 w-40 rounded-lg border-2 border-[#171717] bg-white p-1"
                  />
                  <p className="mt-2.5 text-xs font-medium text-[#171717] text-center">
                    Scan this QR code in your authenticator app, then enter the 6-digit code.
                  </p>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-[#171717] mb-1.5">
                  6-Digit Authenticator Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  className="w-full rounded-xl border-[2.5px] border-[#171717] bg-white px-3.5 py-2.5 text-center tracking-[0.35em] text-lg font-mono font-bold text-[#171717] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="nb-btn w-full rounded-xl bg-[#C8FF3D] py-3 text-sm font-bold text-[#171717] disabled:opacity-60"
              >
                {loading ? 'Verifying Code...' : 'Verify & Unlock Dashboard'}
              </button>
              <button
                type="button"
                onClick={() => void supabase.auth.signOut()}
                className="nb-btn w-full rounded-xl bg-white py-2 text-xs font-bold text-[#171717]"
              >
                Sign Out
              </button>
            </form>
          )}

          {import.meta.env.DEV && onEnterPreview && (
            <div className="pt-4 border-t-2 border-dashed border-[#171717]/25">
              <button
                type="button"
                onClick={onEnterPreview}
                className="nb-btn w-full rounded-xl bg-white hover:bg-[#FFC928] py-2.5 px-3 text-xs font-bold text-[#171717] inline-flex items-center justify-center gap-2"
              >
                <Eye className="h-4 w-4" />
                Enter Design Preview Mode (Dev Only)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
