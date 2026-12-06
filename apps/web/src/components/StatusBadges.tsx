import type {
  AccessStatus,
  HealthStatus,
  HostingProvider,
  RegistrationStatus,
} from '@netbounce/shared';

export function AccessBadge({ status }: { status: AccessStatus }) {
  const isOn = status === 'ON';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold uppercase tracking-wide border-2 border-[#171717] shadow-[2px_2px_0px_#171717] ${
        isOn ? 'bg-[#C8FF3D] text-[#171717]' : 'bg-[#FF6B5E] text-[#171717]'
      }`}
    >
      <span className="h-2 w-2 rounded-full bg-[#171717]" />
      {status}
    </span>
  );
}

export function HealthBadge({ status }: { status: HealthStatus }) {
  const styles: Record<HealthStatus, string> = {
    HEALTHY: 'bg-[#C8FF3D]/70 text-[#171717]',
    UNHEALTHY: 'bg-[#FFC928] text-[#171717]',
    UNREACHABLE: 'bg-[#FF6B5E] text-white',
    UNKNOWN: 'bg-[#FFF5E8] text-[#171717]',
  };
  return (
    <span
      className={`inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-bold border-2 border-[#171717] ${styles[status]}`}
    >
      {status}
    </span>
  );
}

export function ProviderBadge({ provider }: { provider: HostingProvider }) {
  return (
    <span
      className={`inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-bold border-2 border-[#171717] ${
        provider === 'VERCEL'
          ? 'bg-[#171717] text-white'
          : 'bg-[#FFC928] text-[#171717]'
      }`}
    >
      {provider}
    </span>
  );
}

export function RegistrationBadge({ status }: { status: RegistrationStatus }) {
  const styles: Record<RegistrationStatus, string> = {
    ACTIVE: 'bg-[#C8FF3D] text-[#171717]',
    INACTIVE: 'bg-white text-[#171717]',
    PENDING_VERIFICATION: 'bg-[#FFC928] text-[#171717]',
  };
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold border-2 border-[#171717] ${styles[status]}`}
    >
      {status.replace('_', ' ')}
    </span>
  );
}
