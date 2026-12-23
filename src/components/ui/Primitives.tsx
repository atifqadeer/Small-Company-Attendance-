import {AlertCircle, CheckCircle2, Clock, LogOut, MinusCircle} from 'lucide-react';
import {cn, getInitials} from '../../lib/utils.ts';
import type {AttendanceStatus, EmploymentStatus} from '../../types.ts';

export function Avatar({
  src,
  name,
  size = 'md',
  className,
}: {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const sizeClass = {
    sm: 'h-8 w-8 text-xs',
    md: 'h-10 w-10 text-sm',
    lg: 'h-12 w-12 text-base',
    xl: 'h-16 w-16 text-lg',
  }[size];

  if (src) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        className={cn('rounded-full object-cover border border-slate-200 shrink-0', sizeClass, className)}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={cn(
        'rounded-full bg-slate-900 text-white font-semibold flex items-center justify-center shrink-0 select-none',
        sizeClass,
        className,
      )}
    >
      {getInitials(name)}
    </div>
  );
}

// Clean zero-pill status text with semantic icon + label (no capsule borders)
export function AttendanceStatusText({status}: {status: AttendanceStatus}) {
  const config: Record<AttendanceStatus, {label: string; color: string; Icon: typeof CheckCircle2}> = {
    checked_in: {label: 'Checked In', color: 'text-emerald-700', Icon: CheckCircle2},
    present: {label: 'Present', color: 'text-emerald-700', Icon: CheckCircle2},
    checked_out: {label: 'Checked Out', color: 'text-slate-700', Icon: LogOut},
    late: {label: 'Late Arrival', color: 'text-amber-700', Icon: Clock},
    early_checkout: {label: 'Early Checkout', color: 'text-orange-700', Icon: AlertCircle},
    late_and_early: {label: 'Late & Early Out', color: 'text-red-700', Icon: AlertCircle},
    half_day: {label: 'Half Day', color: 'text-amber-700', Icon: MinusCircle},
    absent: {label: 'Absent', color: 'text-red-700', Icon: MinusCircle},
  };
  const {label, color, Icon} = config[status] || config.present;
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', color)}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {label}
    </span>
  );
}

export function EmploymentStatusText({status}: {status: EmploymentStatus}) {
  if (status === 'active') {
    return <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">Active</span>;
  }
  if (status === 'on_leave') {
    return <span className="text-xs font-medium text-amber-700 whitespace-nowrap">On Leave</span>;
  }
  return <span className="text-xs font-medium text-slate-500 whitespace-nowrap">Inactive</span>;
}

export function BrandLogo({
  logo,
  name,
  dark = false,
}: {
  logo?: string;
  name: string;
  dark?: boolean;
}) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      {logo ? (
        <img
          src={logo}
          alt={name}
          referrerPolicy="no-referrer"
          className="h-8 w-8 rounded-lg object-cover shrink-0 border border-slate-200/30"
        />
      ) : (
        <svg viewBox="0 0 40 40" className="h-8 w-8 shrink-0" aria-hidden="true">
          <rect width="40" height="40" rx="10" fill={dark ? '#1E293B' : '#0F172A'} />
          <circle cx="20" cy="20" r="11" stroke="#3B82F6" strokeWidth="2.8" fill="none" />
          <path d="M20 13V20L25 23.5" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="20" cy="20" r="1.8" fill="#16A34A" />
        </svg>
      )}
      <span
        className={cn(
          'text-base font-bold tracking-tight truncate',
          dark ? 'text-white' : 'text-slate-900',
        )}
      >
        {name}
      </span>
    </div>
  );
}
