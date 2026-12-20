import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Calendar, MapPin, Receipt, RefreshCw, X } from 'lucide-react';
import {
  BOOKING_ADDONS,
  type Booking,
  type BookingEvent,
  type BookingIncident,
  type BookingInspection,
  type BookingStatus,
  type InvoiceRecord,
  type UserProfile,
} from '../shared/types.ts';
import { api } from '../lib/api.ts';
import { openRazorpayCheckout } from '../lib/razorpay.ts';
import { MediaImage } from './MediaImage.tsx';
import type { StatusModalState } from './StatusModal.tsx';
import {
  addDaysIST,
  bookingStatusLabel,
  formatBps,
  formatINRFromPaise,
  formatISTDate,
  formatISTDateTime,
  paymentStatusLabel,
} from '../lib/format.ts';

interface BookingsScreenProps {
  currentUser: UserProfile | null;
  highlightBookingId?: string | null;
  onRequireAuth: () => void;
  onBrowseFleet: () => void;
  onClearHighlight: () => void;
  onNotifyModal?: (modal: StatusModalState | null) => void;
}

const TABS: Array<{ value: 'all' | BookingStatus; label: string }> = [
  { value: 'all', label: 'All trips' },
  { value: 'pending_payment', label: 'Pending payment' },
  { value: 'confirmed', label: 'Upcoming' },
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'no_show', label: 'No-show' },
];

export function BookingsScreen({
  currentUser,
  highlightBookingId,
  onRequireAuth,
  onBrowseFleet,
  onClearHighlight,
  onNotifyModal,
}: BookingsScreenProps) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<'all' | BookingStatus>('all');

  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [events, setEvents] = useState<BookingEvent[]>([]);
  const [inspections, setInspections] = useState<BookingInspection[]>([]);
  const [incidents, setIncidents] = useState<BookingIncident[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);

  const [rescheduleTarget, setRescheduleTarget] = useState<Booking | null>(null);
  const [newStartDate, setNewStartDate] = useState('');
  const [newEndDate, setNewEndDate] = useState('');

  const [extendTarget, setExtendTarget] = useState<Booking | null>(null);
  const [extendEndDate, setExtendEndDate] = useState('');

  const [incidentTarget, setIncidentTarget] = useState<Booking | null>(null);
  const [incidentForm, setIncidentForm] = useState({
    type: 'breakdown' as BookingIncident['type'],
    severity: 'medium' as BookingIncident['severity'],
    description: '',
    location: '',
  });

  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  async function openDetails(booking: Booking) {
    setSelectedBooking(booking);
    setDetailsLoading(true);
    try {
      const res = await api.getBookingDetails(booking.id);
      setSelectedBooking(res.booking);
      setEvents(res.events);
      setInspections(res.inspections);
      setIncidents(res.incidents);
      setInvoices(res.invoices);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load trip details.');
    } finally {
      setDetailsLoading(false);
    }
  }

  async function loadBookings() {
    if (!currentUser) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.getBookings();
      setBookings(res.bookings);
      if (highlightBookingId) {
        const match = res.bookings.find((b) => b.id === highlightBookingId);
        if (match) openDetails(match);
        onClearHighlight();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load bookings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBookings();
  }, [currentUser?.id]);

  async function executeCancel(booking: Booking) {
    setActionError('');
    setNotice('');
    setBusyId(booking.id);
    try {
      const res = await api.updateBookingStatus(booking.id, 'cancelled');
      setBookings((prev) => prev.map((b) => (b.id === booking.id ? res.booking : b)));
      if (selectedBooking?.id === booking.id) openDetails(res.booking);
      setNotice('Booking cancelled.');
      onNotifyModal?.({
        status: 200,
        kind: 'success',
        badge: 'Booking Cancelled',
        title: `Booking ${booking.reference} Cancelled`,
        message: 'Your booking has been cancelled. Any eligible rental refund and 100% security deposit refund are tracked in your booking ledger.',
        details: [
          { label: 'Booking Reference', value: booking.reference },
          { label: 'Vehicle', value: booking.vehicleTitle },
          { label: 'Status', value: 'CANCELLED' },
        ],
        cancelLabel: 'Done',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to cancel booking.';
      setActionError(msg);
      onNotifyModal?.({
        status: 400,
        kind: 'error',
        title: 'Cancellation failed',
        message: msg,
      });
    } finally {
      setBusyId(null);
    }
  }

  function handleCancel(booking: Booking) {
    if (onNotifyModal) {
      onNotifyModal({
        status: 200,
        kind: 'confirm',
        badge: 'Confirm Cancellation',
        title: `Cancel booking ${booking.reference}?`,
        message: 'Refunds follow the standard tier: 100% rental refund 48h+ before pickup, 50% between 24–48h, and 0% within 24h. Security deposit is always 100% refunded.',
        details: [
          { label: 'Vehicle', value: booking.vehicleTitle },
          { label: 'Trip Dates', value: `${formatISTDate(booking.startDate)} → ${formatISTDate(booking.endDate)}` },
          { label: 'Total Paid / Held', value: formatINRFromPaise(booking.priceSnapshot.totalPayablePaise) },
        ],
        confirmLabel: 'Yes, Cancel Booking',
        cancelLabel: 'Keep Booking',
        onConfirm: () => {
          onNotifyModal(null);
          void executeCancel(booking);
        },
      });
      return;
    }
    void executeCancel(booking);
  }

  async function handleRetryPayment(booking: Booking) {
    setActionError('');
    setNotice('');
    setBusyId(booking.id);
    try {
      const res = await api.retryBookingPayment(booking.id);
      setBookings((prev) => prev.map((b) => (b.id === booking.id ? res.booking : b)));
      if (res.paymentOrder.checkoutReady && res.paymentOrder.keyId && res.paymentOrder.provider === 'razorpay') {
        const checkoutRes = await openRazorpayCheckout({
          keyId: res.paymentOrder.keyId,
          orderId: res.paymentOrder.orderId,
          amountPaise: res.paymentOrder.amountPaise,
          bookingReference: booking.reference,
          customerName: currentUser?.name || booking.customerName,
          customerEmail: currentUser?.email || booking.customerEmail,
          customerPhone: currentUser?.phone || booking.customerPhone,
        });
        const verified = await api.verifyRazorpayPayment(checkoutRes);
        if (verified.booking) {
          setBookings((prev) => prev.map((b) => (b.id === booking.id ? verified.booking! : b)));
        }
        const okMsg = res.paymentOrder.keyId.startsWith('rzp_test_')
          ? 'Razorpay Test Mode – No real money is charged. Payment verified & booking confirmed!'
          : 'Payment verified & booking confirmed!';
        setNotice(okMsg);
        onNotifyModal?.({
          status: 200,
          kind: 'success',
          badge: 'Payment Verified',
          title: `Booking ${booking.reference} Confirmed`,
          message: okMsg,
          details: [
            { label: 'Booking Reference', value: booking.reference },
            { label: 'Order ID', value: res.paymentOrder.orderId },
            { label: 'Amount Verified', value: formatINRFromPaise(res.paymentOrder.amountPaise) },
          ],
          cancelLabel: 'Done',
        });
      } else {
        const infoMsg = res.paymentOrder.message || `Payment retry order ${res.paymentOrder.orderId} created.`;
        setNotice(infoMsg);
        onNotifyModal?.({
          status: 200,
          kind: 'success',
          badge: 'Payment Order Created',
          title: `Order ${res.paymentOrder.orderId} Ready`,
          message: infoMsg,
          details: [
            { label: 'Booking Reference', value: booking.reference },
            { label: 'Amount', value: formatINRFromPaise(res.paymentOrder.amountPaise) },
          ],
          cancelLabel: 'Continue',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to retry payment.';
      setActionError(msg);
      onNotifyModal?.({
        status: 400,
        kind: 'error',
        title: 'Payment not completed',
        message: msg,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleReschedule(e: FormEvent) {
    e.preventDefault();
    if (!rescheduleTarget) return;
    setActionError('');
    setBusyId(rescheduleTarget.id);
    try {
      const res = await api.rescheduleBooking(rescheduleTarget.id, newStartDate, newEndDate);
      setBookings((prev) => prev.map((b) => (b.id === rescheduleTarget.id ? res.booking : b)));
      if (selectedBooking?.id === rescheduleTarget.id) openDetails(res.booking);
      setRescheduleTarget(null);
      setNotice('Trip dates updated.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update dates.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleExtend(e: FormEvent) {
    e.preventDefault();
    if (!extendTarget) return;
    setActionError('');
    setBusyId(extendTarget.id);
    try {
      const res = await api.extendBooking(extendTarget.id, extendEndDate);
      setBookings((prev) => prev.map((b) => (b.id === extendTarget.id ? res.booking : b)));
      if (selectedBooking?.id === extendTarget.id) openDetails(res.booking);
      setNotice(`Trip extended. Additional charge: ${formatINRFromPaise(res.extraTotalPaise)}.`);
      setExtendTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to extend trip.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleReportIncident(e: FormEvent) {
    e.preventDefault();
    if (!incidentTarget) return;
    setActionError('');
    setBusyId(incidentTarget.id);
    try {
      await api.reportIncident(incidentTarget.id, incidentForm);
      setNotice('Incident report submitted to dealer and platform support.');
      setIncidentForm({ type: 'breakdown', severity: 'medium', description: '', location: '' });
      if (selectedBooking?.id === incidentTarget.id) openDetails(incidentTarget);
      setIncidentTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to submit incident report.');
    } finally {
      setBusyId(null);
    }
  }

  if (!currentUser) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">My bookings</h1>
        <p className="mt-2 text-sm text-slate-600">
          Sign in to track your Indian city bookings, GST invoices, credit notes, inspections, and trip history.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={onRequireAuth}
            className="h-11 rounded-lg bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800"
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={onBrowseFleet}
            className="h-11 rounded-lg border border-slate-200 px-5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Browse cars
          </button>
        </div>
      </div>
    );
  }

  const visible = tab === 'all' ? bookings : bookings.filter((b) => b.status === tab);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            My bookings
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track reservations, payment status, handovers, refundable deposits, GST invoices, and credit notes.
          </p>
        </div>
        <button
          type="button"
          onClick={onBrowseFleet}
          className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
        >
          Book another car
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 sm:w-fit">
        {TABS.map((item) => (
          <button
            key={item.value}
            type="button"
            onClick={() => setTab(item.value)}
            className={`min-h-[34px] rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors ${
              tab === item.value ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {(error || actionError) && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error || actionError}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          {[0, 1].map((i) => (
            <div key={i} className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
          <h2 className="text-lg font-semibold text-slate-900">No bookings in this view</h2>
          <p className="mt-2 text-sm text-slate-600">
            Select a live Indian city and dates to reserve a vehicle.
          </p>
          <button
            type="button"
            onClick={onBrowseFleet}
            className="mt-5 h-10 rounded-lg bg-slate-900 px-5 text-sm font-medium text-white"
          >
            Search cars
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((booking) => {
            const st = bookingStatusLabel(booking.status);
            const pst = paymentStatusLabel(booking.paymentStatus);
            return (
              <article key={booking.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="grid gap-4 p-4 sm:grid-cols-12 sm:items-center sm:p-5">
                  <div className="sm:col-span-3">
                    <div className="aspect-[4/3] overflow-hidden rounded-lg bg-slate-100">
                      <MediaImage
                        src={booking.vehicleImage}
                        alt={booking.vehicleTitle}
                        fallbackTitle={booking.vehicleTitle}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 sm:col-span-6">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-medium text-slate-700">{booking.reference}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${st.colorClass}`}>{st.text}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${pst.colorClass}`}>{pst.text}</span>
                    </div>
                    <h2 className="text-lg font-semibold text-slate-900">{booking.vehicleTitle}</h2>
                    <p className="text-xs text-slate-500">
                      Dealer: {booking.dealerName} · Reg: {booking.registrationNumber}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-slate-600">
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Calendar className="h-4 w-4 text-slate-400" aria-hidden="true" />
                        {formatISTDate(booking.startDate)} – {formatISTDate(booking.endDate)} ({booking.days}d)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="h-4 w-4 text-slate-400" aria-hidden="true" />
                        {booking.cityName}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-xs">
                      <span className="text-slate-500">
                        Deposit: <strong className="capitalize text-slate-700">{booking.depositStatus.replace('_', ' ')}</strong>
                      </span>
                      {booking.lateReturnFeePaise > 0 && (
                        <span className="text-amber-700">Late fee: {formatINRFromPaise(booking.lateReturnFeePaise)}</span>
                      )}
                      {booking.damageFeePaise > 0 && (
                        <span className="text-rose-700">Damage fee: {formatINRFromPaise(booking.damageFeePaise)}</span>
                      )}
                      {booking.refundAmountPaise > 0 && (
                        <span className="font-medium text-blue-700 tabular-nums">
                          Refunded: {formatINRFromPaise(booking.refundAmountPaise)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-start gap-3 border-t border-slate-100 pt-3 sm:col-span-3 sm:items-end sm:border-t-0 sm:pt-0">
                    <div className="sm:text-right">
                      <p className="text-xs text-slate-500">Total payable</p>
                      <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums">
                        {formatINRFromPaise(booking.priceSnapshot.totalPayablePaise)}
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        Incl. {formatINRFromPaise(booking.priceSnapshot.securityDepositPaise)} deposit
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 sm:justify-end">
                      <button
                        type="button"
                        onClick={() => openDetails(booking)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                        Trip details
                      </button>
                      {(booking.paymentStatus === 'failed' || booking.paymentStatus === 'order_created') && booking.status === 'pending_payment' && (
                        <button
                          type="button"
                          disabled={busyId === booking.id}
                          onClick={() => handleRetryPayment(booking)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          Retry pay
                        </button>
                      )}
                      {(booking.status === 'confirmed' || booking.status === 'active') && (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError('');
                            setExtendTarget(booking);
                            setExtendEndDate(addDaysIST(1));
                          }}
                          className="inline-flex min-h-[34px] items-center rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Extend
                        </button>
                      )}
                      {(booking.status === 'confirmed' || booking.status === 'active') && (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError('');
                            setIncidentTarget(booking);
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-200 px-3 text-xs font-medium text-amber-800 hover:bg-amber-50"
                        >
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          Report issue
                        </button>
                      )}
                      {(booking.status === 'confirmed' || booking.status === 'pending_payment') && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setActionError('');
                              setRescheduleTarget(booking);
                              setNewStartDate(booking.startDate);
                              setNewEndDate(booking.endDate);
                            }}
                            className="inline-flex min-h-[34px] items-center rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Change dates
                          </button>
                          <button
                            type="button"
                            disabled={busyId === booking.id}
                            onClick={() => handleCancel(booking)}
                            className="inline-flex min-h-[34px] items-center rounded-lg border border-rose-200 px-3 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Trip Details Modal (Invoice, Credit Notes, Timeline, Inspections, Incidents) */}
      {selectedBooking && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" role="dialog" aria-modal="true">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 pb-4">
              <div>
                <p className="font-mono text-xs font-medium text-blue-700">{selectedBooking.reference}</p>
                <h2 className="mt-1 text-lg font-semibold text-slate-900">Trip details & GST invoice</h2>
                <p className="text-xs text-slate-500">
                  {selectedBooking.vehicleTitle} · {selectedBooking.cityName}, {selectedBooking.state}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBooking(null)}
                aria-label="Close trip details"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-5 text-xs">
              {/* Price Breakdown */}
              <div className="space-y-1.5 rounded-xl border border-slate-200 p-4">
                <p className="text-sm font-semibold text-slate-900">Itemized INR summary</p>
                <div className="flex justify-between pt-1">
                  <span className="text-slate-600">Base rental ({selectedBooking.days}d)</span>
                  <span className="font-mono tabular-nums">{formatINRFromPaise(selectedBooking.priceSnapshot.baseRentalPaise)}</span>
                </div>
                {selectedBooking.priceSnapshot.addonsPaise > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">
                      Add-ons ({selectedBooking.addonIds.map((id) => BOOKING_ADDONS.find((a) => a.id === id)?.label || id).join(', ')})
                    </span>
                    <span className="font-mono tabular-nums">{formatINRFromPaise(selectedBooking.priceSnapshot.addonsPaise)}</span>
                  </div>
                )}
                {selectedBooking.priceSnapshot.deliveryFeePaise > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Delivery fee</span>
                    <span className="font-mono tabular-nums">{formatINRFromPaise(selectedBooking.priceSnapshot.deliveryFeePaise)}</span>
                  </div>
                )}
                {selectedBooking.priceSnapshot.discountPaise > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount ({selectedBooking.priceSnapshot.discountCode})</span>
                    <span className="font-mono tabular-nums">-{formatINRFromPaise(selectedBooking.priceSnapshot.discountPaise)}</span>
                  </div>
                )}
                {selectedBooking.taxSnapshot.supplyType === 'intra_state' ? (
                  <>
                    <div className="flex justify-between text-slate-600">
                      <span>CGST ({formatBps(selectedBooking.taxSnapshot.cgstBps)})</span>
                      <span className="font-mono tabular-nums">{formatINRFromPaise(selectedBooking.taxSnapshot.cgstPaise)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>SGST ({formatBps(selectedBooking.taxSnapshot.sgstBps)})</span>
                      <span className="font-mono tabular-nums">{formatINRFromPaise(selectedBooking.taxSnapshot.sgstPaise)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between text-slate-600">
                    <span>IGST ({formatBps(selectedBooking.taxSnapshot.igstBps)})</span>
                    <span className="font-mono tabular-nums">{formatINRFromPaise(selectedBooking.taxSnapshot.igstPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-100 pt-2 text-slate-700">
                  <span>Refundable security deposit ({selectedBooking.depositStatus.replace('_', ' ')})</span>
                  <span className="font-mono tabular-nums">{formatINRFromPaise(selectedBooking.priceSnapshot.securityDepositPaise)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-semibold text-slate-900">
                  <span>Total payable</span>
                  <span className="font-mono tabular-nums">{formatINRFromPaise(selectedBooking.priceSnapshot.totalPayablePaise)}</span>
                </div>
                <p className="pt-1 text-[11px] text-slate-500">
                  {selectedBooking.taxSnapshot.serviceClassification} · Order {selectedBooking.paymentOrderId || '—'} · {selectedBooking.paymentMethod.toUpperCase()}
                </p>
              </div>

              {detailsLoading ? (
                <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
              ) : (
                <>
                  {/* GST Invoices & Credit Notes */}
                  <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                    <h3 className="text-sm font-semibold text-slate-900">GST Invoices & credit notes ({invoices.length})</h3>
                    {invoices.length === 0 ? (
                      <p className="text-slate-500">Invoice is generated once payment is server-verified.</p>
                    ) : (
                      invoices.map((inv) => (
                        <div key={inv.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2 last:border-b-0 last:pb-0">
                          <div>
                            <p className="font-mono font-semibold text-slate-900">{inv.invoiceNumber}</p>
                            <p className="text-slate-500 uppercase">{inv.type.replace('_', ' ')} · {inv.notes}</p>
                          </div>
                          <div className="text-right">
                            <p className="font-mono font-semibold tabular-nums">{formatINRFromPaise(inv.totalAmountPaise)}</p>
                            <p className="text-slate-500">{formatISTDateTime(inv.issuedAt)}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Handover Inspections */}
                  <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                    <h3 className="text-sm font-semibold text-slate-900">Pickup & return inspections ({inspections.length})</h3>
                    {inspections.length === 0 ? (
                      <p className="text-slate-500">No handover inspections recorded yet.</p>
                    ) : (
                      inspections.map((insp) => (
                        <div key={insp.id} className="rounded-lg bg-slate-50 p-3">
                          <div className="flex justify-between">
                            <span className="font-semibold uppercase text-slate-900">{insp.stage} inspection</span>
                            <span className="text-slate-500">{formatISTDateTime(insp.recordedAt)}</span>
                          </div>
                          <p className="mt-1 text-slate-700">
                            Odometer: <strong>{insp.odometerKm} km</strong> · Fuel/Battery: <strong>{insp.fuelOrBatteryPercent}%</strong>
                            {insp.damageDetected ? <span className="ml-2 font-semibold text-rose-700">Damage noted</span> : ''}
                          </p>
                          {insp.conditionNotes && <p className="mt-0.5 text-slate-600">{insp.conditionNotes}</p>}
                        </div>
                      ))
                    )}
                  </div>

                  {/* Incidents */}
                  {incidents.length > 0 && (
                    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
                      <h3 className="text-sm font-semibold text-slate-900">Reported incidents ({incidents.length})</h3>
                      {incidents.map((inc) => (
                        <div key={inc.id} className="border-b border-amber-100 pb-2 last:border-b-0 last:pb-0">
                          <p className="font-semibold uppercase text-slate-900">{inc.type} · {inc.severity} · {inc.status}</p>
                          <p className="text-slate-700">{inc.description}</p>
                          <p className="text-slate-500">{inc.location ? `${inc.location} · ` : ''}{formatISTDateTime(inc.createdAt)}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Immutable Event History */}
                  <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                    <h3 className="text-sm font-semibold text-slate-900">Immutable booking timeline ({events.length})</h3>
                    {events.length === 0 ? (
                      <p className="text-slate-500">No events logged.</p>
                    ) : (
                      events.map((ev) => (
                        <div key={ev.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2 last:border-b-0 last:pb-0">
                          <div>
                            <p className="font-mono font-medium text-slate-900">{ev.eventType}</p>
                            <p className="text-slate-600">{ev.summary}</p>
                          </div>
                          <div className="text-right text-slate-500">
                            <p>{ev.actorName}</p>
                            <p>{formatISTDateTime(ev.createdAt)}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSelectedBooking(null)}
              className="mt-5 h-10 w-full rounded-lg bg-slate-900 text-sm font-medium text-white"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Reschedule dialog */}
      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleReschedule} className="w-full max-w-md rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Change trip dates</h2>
                <p className="mt-1 text-xs text-slate-600">{rescheduleTarget.vehicleTitle}</p>
              </div>
              <button type="button" onClick={() => setRescheduleTarget(null)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600">Pickup date</label>
                <input type="date" required min={addDaysIST(0)} value={newStartDate} onChange={(e) => setNewStartDate(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Return date</label>
                <input type="date" required min={newStartDate || addDaysIST(1)} value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm tabular-nums" />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setRescheduleTarget(null)} className="h-10 rounded-lg border border-slate-200 px-4 text-sm">Cancel</button>
              <button type="submit" disabled={busyId === rescheduleTarget.id} className="h-10 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white">Save dates</button>
            </div>
          </form>
        </div>
      )}

      {/* Extend trip dialog */}
      {extendTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleExtend} className="w-full max-w-md rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Extend trip</h2>
                <p className="mt-1 text-xs text-slate-600">Current return: {formatISTDate(extendTarget.endDate)}</p>
              </div>
              <button type="button" onClick={() => setExtendTarget(null)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4">
              <label className="block text-xs font-medium text-slate-600">New return date</label>
              <input type="date" required min={extendTarget.endDate} value={extendEndDate} onChange={(e) => setExtendEndDate(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm tabular-nums" />
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setExtendTarget(null)} className="h-10 rounded-lg border border-slate-200 px-4 text-sm">Cancel</button>
              <button type="submit" disabled={busyId === extendTarget.id} className="h-10 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white">Extend booking</button>
            </div>
          </form>
        </div>
      )}

      {/* Report Incident Dialog */}
      {incidentTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleReportIncident} className="w-full max-w-md rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Report trip incident</h2>
                <p className="mt-1 text-xs text-slate-600">{incidentTarget.reference} · {incidentTarget.vehicleTitle}</p>
              </div>
              <button type="button" onClick={() => setIncidentTarget(null)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <select value={incidentForm.type} onChange={(e) => setIncidentForm({ ...incidentForm, type: e.target.value as BookingIncident['type'] })} className="h-10 rounded-lg border border-slate-200 bg-white px-2.5 text-sm">
                  <option value="breakdown">Breakdown</option>
                  <option value="damage">Damage</option>
                  <option value="accident">Accident</option>
                  <option value="emergency">Emergency</option>
                </select>
                <select value={incidentForm.severity} onChange={(e) => setIncidentForm({ ...incidentForm, severity: e.target.value as BookingIncident['severity'] })} className="h-10 rounded-lg border border-slate-200 bg-white px-2.5 text-sm">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <input placeholder="Current location / landmark" value={incidentForm.location} onChange={(e) => setIncidentForm({ ...incidentForm, location: e.target.value })} className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm" />
              <textarea required rows={3} placeholder="Describe what happened..." value={incidentForm.description} onChange={(e) => setIncidentForm({ ...incidentForm, description: e.target.value })} className="w-full rounded-lg border border-slate-200 p-3 text-sm" />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setIncidentTarget(null)} className="h-10 rounded-lg border border-slate-200 px-4 text-sm">Cancel</button>
              <button type="submit" disabled={busyId === incidentTarget.id} className="h-10 rounded-lg bg-amber-700 px-5 text-sm font-semibold text-white">Submit report</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
