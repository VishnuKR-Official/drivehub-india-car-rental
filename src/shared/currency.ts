export const INDIA_CURRENCY = 'INR' as const;
export const INDIA_LOCALE = 'en-IN' as const;
export const INDIA_TIMEZONE = 'Asia/Kolkata' as const;

const inrWholeFormatter = new Intl.NumberFormat(INDIA_LOCALE, {
  style: 'currency',
  currency: INDIA_CURRENCY,
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const inrPaiseFormatter = new Intl.NumberFormat(INDIA_LOCALE, {
  style: 'currency',
  currency: INDIA_CURRENCY,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const indianNumberFormatter = new Intl.NumberFormat(INDIA_LOCALE);

export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) return 0;
  return Math.round(rupees * 100);
}

export function paiseToRupees(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return paise / 100;
}

/**
 * Formats an integer paise amount as Indian Rupees (en-IN grouping, ₹ symbol).
 * Suppresses ".00" when the amount is a whole rupee.
 */
export function formatINRFromPaise(paise: number, options?: { alwaysDecimals?: boolean }): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const rupees = safe / 100;
  if (options?.alwaysDecimals || safe % 100 !== 0) {
    return inrPaiseFormatter.format(rupees);
  }
  return inrWholeFormatter.format(rupees);
}

/**
 * Formats a rupee number using en-IN grouping and ₹ symbol.
 */
export function formatINR(rupees: number, options?: { alwaysDecimals?: boolean }): string {
  return formatINRFromPaise(rupeesToPaise(rupees), options);
}

export function formatIndianNumber(value: number): string {
  return indianNumberFormatter.format(Number.isFinite(value) ? value : 0);
}

export function formatKm(km: number): string {
  return `${formatIndianNumber(Math.max(0, Math.round(km)))} km`;
}

export function formatISTDate(isoDate: string): string {
  if (!isoDate) return '';
  const dateObj = /^\d{4}-\d{2}-\d{2}$/.test(isoDate)
    ? new Date(`${isoDate}T06:30:00Z`)
    : new Date(isoDate);
  if (Number.isNaN(dateObj.getTime())) return isoDate;
  return new Intl.DateTimeFormat(INDIA_LOCALE, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: INDIA_TIMEZONE,
  }).format(dateObj);
}

export function formatISTDateTime(iso: string): string {
  if (!iso) return '';
  const dateObj = new Date(iso);
  if (Number.isNaN(dateObj.getTime())) return iso;
  return (
    new Intl.DateTimeFormat(INDIA_LOCALE, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: INDIA_TIMEZONE,
    }).format(dateObj) + ' IST'
  );
}

export function addDaysIST(offsetDays: number): string {
  const now = new Date();
  const istString = new Intl.DateTimeFormat('en-CA', {
    timeZone: INDIA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [y, m, d] = istString.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Safely computes basis-point percentage of integer paise without floating drift.
 * E.g. 18% GST = 1800 bps, 12.5% commission = 1250 bps.
 */
export function applyBps(amountPaise: number, bps: number): number {
  return Math.round((amountPaise * bps) / 10000);
}
