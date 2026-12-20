import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  Fuel,
  Gauge,
  MapPin,
  ShieldCheck,
  Star,
  Users,
  Briefcase,
  CreditCard,
} from 'lucide-react';
import {
  BOOKING_ADDONS,
  type AuthStateResponse,
  type Booking,
  type BookingQuote,
  type IndianPaymentMethod,
  type UserProfile,
  type Vehicle,
} from '../shared/types.ts';
import { api } from '../lib/api.ts';
import { openRazorpayCheckout } from '../lib/razorpay.ts';
import { MediaImage } from './MediaImage.tsx';
import type { StatusModalState } from './StatusModal.tsx';
import {
  addDaysIST,
  formatBps,
  formatINRFromPaise,
  formatKm,
  vehicleStatusLabel,
} from '../lib/format.ts';

interface VehicleDetailsScreenProps {
  vehicleId: string;
  initialStartDate?: string;
  initialEndDate?: string;
  currentUser: UserProfile | null;
  authState: AuthStateResponse;
  onBack: () => void;
  onRequireAuth: () => void;
  onBookingCreated: (booking: Booking, note?: string) => void;
  onNotifyModal?: (modal: StatusModalState | null) => void;
}

const PAYMENT_METHODS: Array<{ id: IndianPaymentMethod; label: string; hint: string }> = [
  { id: 'upi', label: 'UPI', hint: 'GPay, PhonePe, Paytm, BHIM' },
  { id: 'card', label: 'Credit / Debit Card', hint: 'Visa, Mastercard, RuPay' },
  { id: 'netbanking', label: 'Net Banking', hint: 'HDFC, ICICI, SBI, Axis & more' },
  { id: 'wallet', label: 'Wallets', hint: 'Supported Indian wallets' },
];

export function VehicleDetailsScreen({
  vehicleId,
  initialStartDate,
  initialEndDate,
  currentUser,
  authState,
  onBack,
  onRequireAuth,
  onBookingCreated,
  onNotifyModal,
}: VehicleDetailsScreenProps) {
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [startDate, setStartDate] = useState(initialStartDate || addDaysIST(2));
  const [startTime, setStartTime] = useState('09:00');
  const [endDate, setEndDate] = useState(initialEndDate || addDaysIST(5));
  const [endTime, setEndTime] = useState('09:00');
  const [addonIds, setAddonIds] = useState<string[]>(
    currentUser?.defaultInsurance ? ['zero_dep'] : []
  );
  const [deliveryRequested, setDeliveryRequested] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<IndianPaymentMethod>('upi');

  const [quote, setQuote] = useState<BookingQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [bookingLoading, setBookingLoading] = useState(false);
  const [bookingError, setBookingError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    api
      .getVehicle(vehicleId)
      .then((res) => {
        if (active) setVehicle(res.vehicle);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Vehicle not found.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [vehicleId]);

  useEffect(() => {
    if (!vehicle) return;
    let active = true;
    setQuoting(true);
    setQuoteError('');
    api
      .quoteBooking({
        vehicleId: vehicle.id,
        startDate,
        endDate,
        startTime,
        endTime,
        addonIds,
        deliveryRequested,
        promoCode,
        customerStateCode: currentUser?.stateCode,
      })
      .then((res) => {
        if (active) setQuote(res.quote);
      })
      .catch((err) => {
        if (active) {
          setQuote(null);
          setQuoteError(err instanceof Error ? err.message : 'Unable to calculate quote.');
        }
      })
      .finally(() => {
        if (active) setQuoting(false);
      });
    return () => {
      active = false;
    };
  }, [vehicle, startDate, endDate, startTime, endTime, addonIds, deliveryRequested, promoCode, currentUser?.stateCode]);

  function toggleAddon(id: string) {
    setAddonIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function executeCheckout() {
    if (!vehicle || !currentUser) return;
    setBookingError('');
    setBookingLoading(true);
    try {
      const idempotencyKey = `web_${vehicle.id}_${startDate}_${endDate}_${Date.now()}`;
      const res = await api.createBooking({
        vehicleId: vehicle.id,
        startDate,
        startTime,
        endDate,
        endTime,
        addonIds,
        deliveryRequested,
        deliveryAddress,
        promoCode,
        paymentMethod,
        idempotencyKey,
      });

      if (res.paymentOrder.checkoutReady && res.paymentOrder.keyId && res.paymentOrder.provider === 'razorpay') {
        try {
          const checkoutRes = await openRazorpayCheckout({
            keyId: res.paymentOrder.keyId,
            orderId: res.paymentOrder.orderId,
            amountPaise: res.paymentOrder.amountPaise,
            bookingReference: res.booking.reference,
            customerName: currentUser.name,
            customerEmail: currentUser.email,
            customerPhone: currentUser.phone,
          });
          const verified = await api.verifyRazorpayPayment(checkoutRes);
          onBookingCreated(
            verified.booking || res.booking,
            res.paymentOrder.keyId.startsWith('rzp_test_')
              ? 'Razorpay Test Mode – No real money is charged. Payment verified & booking confirmed!'
              : 'Payment verified & booking confirmed!'
          );
          return;
        } catch (payErr) {
          const msg = payErr instanceof Error ? payErr.message : 'Payment was not completed.';
          onBookingCreated(res.booking, `${msg} Booking ${res.booking.reference} is saved as pending payment.`);
          return;
        }
      }

      onBookingCreated(res.booking, res.paymentOrder.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create booking order.';
      setBookingError(msg);
      onNotifyModal?.({
        status: 400,
        kind: 'error',
        title: 'Checkout could not be completed',
        message: msg,
      });
    } finally {
      setBookingLoading(false);
    }
  }

  function handleCheckout() {
    if (!vehicle) return;
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (quote && onNotifyModal) {
      const modeLabel = authState.razorpayKeyId?.startsWith('rzp_test_')
        ? 'Razorpay Test Mode (No real money charged)'
        : authState.paymentSandbox
          ? 'Demo Sandbox Mode'
          : 'Razorpay Live Checkout';
      onNotifyModal({
        status: 200,
        kind: 'confirm',
        badge: 'Confirm Checkout & Payment',
        title: `Confirm ${vehicle.year} ${vehicle.make} ${vehicle.model}`,
        message: `Please review your server-calculated INR total and payment mode before creating your booking order. Free cancellation applies 48+ hours before pickup.`,
        details: [
          { label: 'Hub', value: `${vehicle.cityName} (${vehicle.dealerName})` },
          { label: 'Trip Dates', value: `${startDate} (${startTime}) → ${endDate} (${endTime})` },
          { label: 'Payment Method', value: paymentMethod.toUpperCase() },
          { label: 'Payment Mode', value: modeLabel },
          { label: 'Security Deposit', value: formatINRFromPaise(quote.price.securityDepositPaise) },
          { label: 'Total Payable', value: formatINRFromPaise(quote.price.totalPayablePaise) },
        ],
        confirmLabel: 'Confirm & Proceed to Pay',
        cancelLabel: 'Review Details',
        onConfirm: () => {
          onNotifyModal(null);
          void executeCheckout();
        },
      });
      return;
    }
    void executeCheckout();
  }

  if (loading) {
    return (
      <div className="space-y-6 pb-12">
        <div className="h-9 w-36 animate-pulse rounded bg-slate-200" />
        <div className="grid gap-8 lg:grid-cols-12">
          <div className="aspect-[4/3] animate-pulse rounded-2xl bg-slate-200 lg:col-span-7" />
          <div className="h-96 animate-pulse rounded-2xl bg-slate-200 lg:col-span-5" />
        </div>
      </div>
    );
  }

  if (loadError || !vehicle) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <h1 className="text-lg font-semibold text-slate-900">Vehicle unavailable</h1>
        <p className="mt-2 text-sm text-slate-600">{loadError || 'Listing not found.'}</p>
        <button
          type="button"
          onClick={onBack}
          className="mt-5 h-10 rounded-lg bg-slate-900 px-5 text-sm font-medium text-white"
        >
          Back to listings
        </button>
      </div>
    );
  }

  const st = vehicleStatusLabel(vehicle.status);

  return (
    <div className="space-y-6 pb-20 lg:pb-12">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to listings
      </button>

      <div className="grid items-start gap-8 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="aspect-[4/3] bg-slate-100">
              <MediaImage
                src={vehicle.imageUrl}
                alt={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
                fallbackTitle={`${vehicle.make} ${vehicle.model}`}
                className="h-full w-full object-cover"
              />
            </div>
          </div>

          <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{vehicle.category}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {vehicle.cityName}, {vehicle.state}
                </span>
                <span aria-hidden="true">·</span>
                <span className={`font-medium ${st.colorClass}`}>{st.text}</span>
              </div>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
                {vehicle.year} {vehicle.make} {vehicle.model}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-sm text-slate-600">
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Star className="h-4 w-4 fill-amber-400 text-amber-400" aria-hidden="true" />
                  <strong className="font-medium text-slate-900">{vehicle.rating.toFixed(1)}</strong>{' '}
                  ({vehicle.tripCount} trips)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  {vehicle.pickupLocation}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Operated by <span className="font-medium text-slate-800">{vehicle.dealerName}</span>
              </p>
            </div>

            <p className="text-sm leading-relaxed text-slate-700">{vehicle.description}</p>

            <div className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-5 sm:grid-cols-4">
              <div className="space-y-1">
                <Users className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <p className="text-xs text-slate-500">Seating</p>
                <p className="text-sm font-semibold text-slate-900 tabular-nums">{vehicle.seats} seats</p>
              </div>
              <div className="space-y-1">
                <Briefcase className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <p className="text-xs text-slate-500">Luggage</p>
                <p className="text-sm font-semibold text-slate-900 tabular-nums">{vehicle.bags} bags</p>
              </div>
              <div className="space-y-1">
                <Fuel className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <p className="text-xs text-slate-500">Fuel</p>
                <p className="text-sm font-semibold text-slate-900">{vehicle.fuelType}</p>
              </div>
              <div className="space-y-1">
                <Gauge className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <p className="text-xs text-slate-500">Efficiency</p>
                <p className="text-sm font-semibold text-slate-900">{vehicle.efficiencyLabel}</p>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-5">
              <h2 className="text-sm font-semibold text-slate-900">Included features</h2>
              <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {vehicle.features.map((feat) => (
                  <li key={feat} className="flex items-center gap-2 text-sm text-slate-700">
                    <Check className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500 tabular-nums">
              <span>Transmission: {vehicle.transmission}</span>
              <span className="font-mono">Reg: {vehicle.registrationNumber}</span>
              <span>Odometer: {formatKm(vehicle.odometerKm)}</span>
            </div>
          </div>
        </div>

        {/* Sticky INR Booking & Razorpay Order Module */}
        <aside className="rounded-2xl border border-slate-200 bg-white p-6 lg:sticky lg:top-24 lg:col-span-5">
          <div className="flex items-baseline justify-between border-b border-slate-100 pb-4">
            <div>
              <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {formatINRFromPaise(vehicle.dailyRatePaise)}
              </span>
              <span className="ml-1 text-sm text-slate-500">/ day</span>
            </div>
            <span className="text-xs text-slate-500">IST (Asia/Kolkata)</span>
          </div>

          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" /> Pickup date
                </label>
                <input
                  type="date"
                  value={startDate}
                  min={addDaysIST(0)}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Pickup time</label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" /> Return date
                </label>
                <input
                  type="date"
                  value={endDate}
                  min={startDate || addDaysIST(1)}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Return time</label>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums"
                />
              </div>
            </div>

            {vehicle.deliveryAvailable && (
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2 text-slate-800">
                    <input
                      type="checkbox"
                      checked={deliveryRequested}
                      onChange={(e) => setDeliveryRequested(e.target.checked)}
                      className="h-4 w-4 accent-blue-700"
                    />
                    Doorstep delivery within city limits
                  </span>
                  <span className="font-mono text-xs text-slate-700 tabular-nums">
                    +{formatINRFromPaise(vehicle.deliveryFeePaise)}
                  </span>
                </label>
                {deliveryRequested && (
                  <input
                    type="text"
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder="Flat/House, Street, Landmark, PIN code"
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
                  />
                )}
              </div>
            )}

            <div className="space-y-2 border-t border-slate-100 pt-3">
              <p className="text-xs font-semibold text-slate-900">Optional add-ons</p>
              {BOOKING_ADDONS.map((addon) => {
                const selected = addonIds.includes(addon.id);
                return (
                  <label
                    key={addon.id}
                    className={`flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-2.5 transition-colors ${
                      selected ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleAddon(addon.id)}
                        className="mt-0.5 h-4 w-4 accent-blue-700"
                      />
                      <div>
                        <span className="block text-xs font-semibold text-slate-900">{addon.label}</span>
                        <span className="block text-[11px] text-slate-500">{addon.description}</span>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-slate-900 tabular-nums">
                      +{formatINRFromPaise(addon.pricePaise)}
                      {addon.flat ? '' : '/d'}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="flex items-center gap-2 border-t border-slate-100 pt-3">
              <input
                type="text"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="Promo code (e.g. FIRSTDRIVE)"
                className="h-9 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-xs uppercase"
              />
            </div>

            {/* Itemized INR + GST breakdown */}
            <div className="space-y-1.5 border-t border-slate-100 pt-3 text-xs">
              {quoting && <p className="text-slate-500">Calculating INR quote...</p>}
              {quoteError && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                  {quoteError}
                </p>
              )}
              {quote && (
                <>
                  <div className="flex justify-between text-slate-700">
                    <span>
                      Base rental ({formatINRFromPaise(quote.price.dailyRatePaise)} × {quote.price.days}d)
                    </span>
                    <span className="font-mono tabular-nums">{formatINRFromPaise(quote.price.baseRentalPaise)}</span>
                  </div>
                  {quote.price.addonsPaise > 0 && (
                    <div className="flex justify-between text-slate-700">
                      <span>Optional add-ons</span>
                      <span className="font-mono tabular-nums">{formatINRFromPaise(quote.price.addonsPaise)}</span>
                    </div>
                  )}
                  {quote.price.deliveryFeePaise > 0 && (
                    <div className="flex justify-between text-slate-700">
                      <span>Delivery fee</span>
                      <span className="font-mono tabular-nums">{formatINRFromPaise(quote.price.deliveryFeePaise)}</span>
                    </div>
                  )}
                  {quote.price.discountPaise > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount ({quote.price.discountCode})</span>
                      <span className="font-mono tabular-nums">-{formatINRFromPaise(quote.price.discountPaise)}</span>
                    </div>
                  )}
                  {quote.tax.supplyType === 'intra_state' ? (
                    <>
                      <div className="flex justify-between text-slate-600">
                        <span>CGST ({formatBps(quote.tax.cgstBps)})</span>
                        <span className="font-mono tabular-nums">{formatINRFromPaise(quote.tax.cgstPaise)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>SGST ({formatBps(quote.tax.sgstBps)})</span>
                        <span className="font-mono tabular-nums">{formatINRFromPaise(quote.tax.sgstPaise)}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between text-slate-600">
                      <span>IGST ({formatBps(quote.tax.igstBps)})</span>
                      <span className="font-mono tabular-nums">{formatINRFromPaise(quote.tax.igstPaise)}</span>
                    </div>
                  )}
                  <p className="text-[11px] text-slate-500">
                    {quote.tax.serviceClassification}
                  </p>
                  <div className="flex justify-between border-t border-slate-100 pt-2 text-slate-700">
                    <span>Refundable security deposit</span>
                    <span className="font-mono tabular-nums">
                      {formatINRFromPaise(quote.price.securityDepositPaise)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-2.5 text-base font-semibold text-slate-900">
                    <span>Total payable</span>
                    <span className="font-mono tabular-nums">
                      {formatINRFromPaise(quote.price.totalPayablePaise)}
                    </span>
                  </div>
                  {!quote.available && quote.conflictReason && (
                    <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
                      {quote.conflictReason}
                    </p>
                  )}
                </>
              )}
            </div>

            {/* Indian Payment Method Picker */}
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                Payment method (
                {authState.razorpayKeyId?.startsWith('rzp_test_')
                  ? 'Razorpay Test Mode'
                  : authState.paymentSandbox
                  ? 'Demo Sandbox'
                  : 'Razorpay'}
                )
              </p>
              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_METHODS.map((pm) => (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => setPaymentMethod(pm.id)}
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      paymentMethod === pm.id
                        ? 'border-blue-600 bg-blue-50/50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span className="block text-xs font-semibold text-slate-900">{pm.label}</span>
                    <span className="block truncate text-[10px] text-slate-500">{pm.hint}</span>
                  </button>
                ))}
              </div>
              {authState.razorpayKeyId?.startsWith('rzp_test_') ? (
                <p className="text-[11px] font-medium text-amber-700">
                  Razorpay Test Mode – No real money is charged.
                </p>
              ) : (
                authState.paymentSandbox && (
                  <p className="text-[11px] text-amber-700">
                    Demo Payment – No real money is charged. Bookings are created as pending payment in sandbox mode.
                  </p>
                )
              )}
            </div>

            {bookingError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {bookingError}
              </p>
            )}

            <button
              type="button"
              disabled={bookingLoading || quoting || !quote || !quote.available}
              onClick={handleCheckout}
              className="flex h-12 w-full items-center justify-center rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-55"
            >
              {bookingLoading
                ? 'Creating payment order...'
                : currentUser
                ? 'Proceed to payment order'
                : 'Sign in to book'}
            </button>

            <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              Server-verified INR total · Security deposit tracked separately
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
