'use client';

import { getDictionary, type Locale } from '@/lib/shared';
import { Badge } from '@/components/ui/badge';

export function MachineStatusBadge({
  state,
  isOnline,
  locale = 'en',
}: {
  state: string;
  isOnline?: boolean;
  locale?: Locale;
}) {
  const dict = getDictionary(locale);
  const effectiveState = isOnline === false && state === 'AVAILABLE' ? 'OFFLINE' : state;

  const map: Record<
    string,
    { label: string; variant: 'success' | 'warning' | 'danger' | 'info' | 'purple' | 'default'; dot: string }
  > = {
    AVAILABLE: { label: dict.machines.available, variant: 'success', dot: 'bg-emerald-500' },
    TEMPORARILY_RESERVED: {
      label: dict.machines.temporarilyReserved,
      variant: 'warning',
      dot: 'bg-amber-500',
    },
    BOOKED: { label: dict.machines.booked, variant: 'purple', dot: 'bg-violet-500' },
    STARTING: { label: dict.machines.starting, variant: 'info', dot: 'bg-sky-500 animate-pulse' },
    RUNNING: { label: dict.machines.running, variant: 'info', dot: 'bg-sky-600 animate-ping' },
    PAUSED: { label: dict.machines.paused, variant: 'warning', dot: 'bg-amber-600' },
    COMPLETING: { label: dict.machines.completing, variant: 'info', dot: 'bg-cyan-500' },
    OUT_OF_SERVICE: { label: dict.machines.outOfService, variant: 'danger', dot: 'bg-rose-500' },
    MAINTENANCE_REQUIRED: {
      label: dict.machines.maintenanceRequired,
      variant: 'danger',
      dot: 'bg-rose-600',
    },
    OFFLINE: { label: dict.machines.offline, variant: 'default', dot: 'bg-slate-400' },
    UNKNOWN: { label: dict.machines.unknown, variant: 'default', dot: 'bg-slate-400' },
  };

  const cfg = map[effectiveState] || map.UNKNOWN;

  return (
    <Badge variant={cfg.variant}>
      <span className={`h-2 w-2 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </Badge>
  );
}
