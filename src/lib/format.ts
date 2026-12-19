export {
  INDIA_CURRENCY,
  INDIA_LOCALE,
  INDIA_TIMEZONE,
  addDaysIST,
  applyBps,
  formatINR,
  formatINRFromPaise,
  formatIndianNumber,
  formatISTDate,
  formatISTDateTime,
  formatKm,
  paiseToRupees,
  rupeesToPaise,
} from '../shared/currency.ts';

import type { BookingStatus, DealerStatus, PaymentStatus, VehicleStatus } from '../shared/types.ts';

export const HERO_IMAGE_URL = '/src/assets/images/hero_suv_coastal_1797663822418.jpg';

export function vehicleStatusLabel(status: VehicleStatus): {
  text: string;
  colorClass: string;
} {
  switch (status) {
    case 'available':
      return { text: 'Available', colorClass: 'text-emerald-700' };
    case 'rented':
      return { text: 'On trip', colorClass: 'text-blue-700' };
    case 'maintenance':
      return { text: 'Maintenance', colorClass: 'text-amber-700' };
    case 'retired':
      return { text: 'Retired', colorClass: 'text-slate-500' };
  }
}

export function bookingStatusLabel(status: BookingStatus): {
  text: string;
  colorClass: string;
} {
  switch (status) {
    case 'pending_payment':
      return { text: 'Pending payment', colorClass: 'text-amber-700' };
    case 'confirmed':
      return { text: 'Confirmed', colorClass: 'text-emerald-700' };
    case 'active':
      return { text: 'Active rental', colorClass: 'text-blue-700' };
    case 'completed':
      return { text: 'Completed', colorClass: 'text-slate-600' };
    case 'cancelled':
      return { text: 'Cancelled', colorClass: 'text-rose-700' };
    case 'no_show':
      return { text: 'No-show', colorClass: 'text-rose-700' };
  }
}

export function formatRoleLabel(role: string): string {
  if (role === 'SUPER_ADMIN') return 'Super Admin';
  if (role === 'DEALER_OWNER' || role === 'DEALER_ADMIN' || role === 'DEALER_STAFF') return 'Dealer';
  return 'Customer';
}

export function paymentStatusLabel(status: PaymentStatus): {
  text: string;
  colorClass: string;
} {
  switch (status) {
    case 'paid':
      return { text: 'Paid', colorClass: 'text-emerald-700' };
    case 'order_created':
      return { text: 'Awaiting payment', colorClass: 'text-amber-700' };
    case 'submitted':
      return { text: 'UPI submitted', colorClass: 'text-blue-700' };
    case 'rejected':
      return { text: 'UPI rejected', colorClass: 'text-rose-700' };
    case 'pending':
      return { text: 'Pending', colorClass: 'text-amber-700' };
    case 'failed':
      return { text: 'Failed', colorClass: 'text-rose-700' };
    case 'refund_pending':
      return { text: 'Refund pending', colorClass: 'text-amber-700' };
    case 'partially_refunded':
      return { text: 'Partial refund', colorClass: 'text-blue-700' };
    case 'refunded':
      return { text: 'Refunded', colorClass: 'text-slate-600' };
    case 'disputed':
      return { text: 'Disputed', colorClass: 'text-rose-700' };
  }
}

export function dealerStatusLabel(status: DealerStatus): {
  text: string;
  colorClass: string;
} {
  switch (status) {
    case 'approved':
      return { text: 'Approved', colorClass: 'text-emerald-700' };
    case 'pending':
      return { text: 'Pending review', colorClass: 'text-amber-700' };
    case 'rejected':
      return { text: 'Rejected', colorClass: 'text-rose-700' };
    case 'suspended':
      return { text: 'Suspended', colorClass: 'text-rose-700' };
  }
}

export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2)}%`;
}
