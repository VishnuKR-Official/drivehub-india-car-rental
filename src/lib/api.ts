import type {
  AuditLogEntry,
  AuthStateResponse,
  Booking,
  BookingEvent,
  BookingIncident,
  BookingInspection,
  BookingQuote,
  BookingStatus,
  CityDealerAssignment,
  CityHub,
  CustomerDocType,
  CustomerDocument,
  Dealer,
  DealerOffer,
  DealerOverviewMetrics,
  DealerPermission,
  DealerStatus,
  DisputeRecord,
  IndianPaymentMethod,
  InvoiceRecord,
  LedgerEntry,
  ManualUpiSubmission,
  NotificationRecord,
  PaymentTransaction,
  PlatformSettings,
  PromoCode,
  RefundRecord,
  SettlementRecord,
  StatePolicy,
  SuperAdminOverview,
  SupportTicket,
  TaxRule,
  UserProfile,
  Vehicle,
  VehicleComplianceDoc,
  VehicleDocType,
  VehicleMaintenanceLog,
} from '../shared/types.ts';

let memoryToken: string | null = null;
let memoryRefreshToken: string | null = null;

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type StatusListener = (err: ApiError) => void;
const statusListeners = new Set<StatusListener>();

export function onApiStatus(listener: StatusListener): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function notifyStatusListeners(err: ApiError, path: string) {
  const isAuthAttempt = path.startsWith('/api/auth/login') || path.startsWith('/api/auth/super-admin-login') || path.startsWith('/api/auth/super-admin-claim');
  if (err.status === 401 && isAuthAttempt) return;
  if (err.status === 401 || err.status === 403 || err.status === 409 || err.status === 429 || err.status >= 500) {
    for (const listener of statusListeners) {
      listener(err);
    }
  }
}

export function setAuthToken(token: string | null, refreshToken?: string | null): void {
  memoryToken = token;
  if (refreshToken !== undefined) {
    memoryRefreshToken = refreshToken;
  }
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function getRefreshToken(): string | null {
  return memoryRefreshToken;
}

export const API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (!API_BASE_URL) return path;
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

async function rawFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  return fetch(apiUrl(path), { ...options, headers });
}

async function request<T>(path: string, options: RequestInit = {}, allowRefresh = true): Promise<T> {
  let response = await rawFetch(path, options);

  // Automatic silent refresh-token rotation once if access token expires
  if (response.status === 401 && allowRefresh && memoryRefreshToken && !path.startsWith('/api/auth/')) {
    const refreshRes = await fetch(apiUrl('/api/auth/refresh'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: memoryRefreshToken }),
    });
    if (refreshRes.ok) {
      const rotated = await refreshRes.json();
      setAuthToken(rotated.token, rotated.refreshToken);
      response = await rawFetch(path, options);
    } else {
      setAuthToken(null, null);
    }
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`;
    const apiErr = new ApiError(response.status, message);
    notifyStatusListeners(apiErr, path);
    throw apiErr;
  }
  return data as T;
}

export const api = {
  getAuthState: () => request<AuthStateResponse>('/api/auth/state'),
  getPublicAdminPreview: () =>
    request<{
      readOnly: boolean;
      notice: string;
      overview: SuperAdminOverview;
      cities: CityHub[];
      dealers: Array<{
        id: string;
        name: string;
        registeredState: string;
        registeredStateCode: string;
        status: DealerStatus;
        verified: boolean;
        commissionRateBps: number | null;
      }>;
      assignments: CityDealerAssignment[];
      taxRules: TaxRule[];
    }>('/api/public/admin-preview'),
  submitContact: (payload: { name: string; email: string; subject: string; message: string }) =>
    request<{ submitted: boolean; id: string; emailSent: boolean; deliveryStatus: string; message: string }>(
      '/api/contact',
      { method: 'POST', body: JSON.stringify(payload) },
      false
    ),

  register: (payload: { name: string; email: string; password: string; phone?: string; preferredCityId?: string }) =>
    request<{ token: string; refreshToken: string; user: UserProfile }>('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) }, false),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; refreshToken: string; user: UserProfile }>('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }, false),

  logout: () =>
    request<{ loggedOut: boolean }>('/api/auth/logout', { method: 'POST' }, false).finally(() => setAuthToken(null, null)),

  requestPasswordReset: (email: string) =>
    request<{ requested: boolean; message: string; sandboxResetToken?: string }>('/api/auth/password-reset/request', { method: 'POST', body: JSON.stringify({ email }) }, false),

  confirmPasswordReset: (payload: { token: string; newPassword: string }) =>
    request<{ reset: boolean }>('/api/auth/password-reset/confirm', { method: 'POST', body: JSON.stringify(payload) }, false),

  applyDealer: (payload: {
    ownerName: string;
    email: string;
    password: string;
    phone: string;
    businessName: string;
    legalName: string;
    gstin: string;
    pan: string;
    registeredState: string;
    registeredStateCode: string;
    address: string;
    pincode?: string;
    bankAccountSummary?: string;
    bankAccountNumber?: string;
    bankIfsc?: string;
  }) =>
    request<{ token: string; refreshToken: string; user: UserProfile; dealer: Dealer }>('/api/dealers/apply', { method: 'POST', body: JSON.stringify(payload) }, false),

  claimSuperAdmin: (payload: { name: string; email: string; password: string; passcode?: string }) =>
    request<{ token: string; refreshToken: string; user: UserProfile }>('/api/auth/super-admin-claim', { method: 'POST', body: JSON.stringify(payload) }, false),

  superAdminLogin: (payload: { email?: string; password?: string; passcode?: string }) =>
    request<{ token: string; refreshToken: string; user: UserProfile }>('/api/auth/super-admin-login', { method: 'POST', body: JSON.stringify(payload) }, false),

  getProfile: () => request<{ user: UserProfile }>('/api/profile'),
  updateProfile: (payload: Partial<UserProfile>) =>
    request<{ user: UserProfile }>('/api/profile', { method: 'PUT', body: JSON.stringify(payload) }),
  updatePassword: (payload: { currentPassword: string; newPassword: string }) =>
    request<{ updated: boolean }>('/api/profile/password', { method: 'PUT', body: JSON.stringify(payload) }),
  deleteAccount: (password: string) =>
    request<{ deleted: boolean }>('/api/profile', { method: 'DELETE', body: JSON.stringify({ password }) }),

  requestOtp: (phone?: string) =>
    request<{ otpId: string; expiresAt: string; smsSandbox: boolean; sandboxCode?: string }>('/api/profile/otp/request', { method: 'POST', body: JSON.stringify({ phone }) }),
  verifyOtp: (code: string) =>
    request<{ verified: boolean; user: UserProfile }>('/api/profile/otp/verify', { method: 'POST', body: JSON.stringify({ code }) }),

  getMyDocuments: () => request<{ documents: CustomerDocument[] }>('/api/profile/documents'),
  uploadMyDocument: (payload: { docType: CustomerDocType; documentNumber: string; expiryDate?: string; fileDataUrl: string; mimeType?: string }) =>
    request<{ document: CustomerDocument }>('/api/profile/documents', { method: 'POST', body: JSON.stringify(payload) }),

  uploadMedia: (payload: { bookingId?: string; purpose?: string; fileDataUrl: string; mimeType?: string }) =>
    request<{ mediaId: string; mimeType: string; sizeBytes: number }>('/api/media', { method: 'POST', body: JSON.stringify(payload) }),

  // Notifications & Support
  getNotifications: () => request<{ notifications: NotificationRecord[] }>('/api/notifications'),
  markNotificationRead: (id: string) => request<{ updated: boolean }>(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  registerPushToken: (token: string, platform: 'web' | 'android' | 'ios' = 'web') =>
    request<{ registered: boolean; id: string; pushConfigured: boolean }>('/api/notifications/push-token', { method: 'POST', body: JSON.stringify({ token, platform }) }),
  removePushToken: (token: string) =>
    request<{ removed: boolean }>('/api/notifications/push-token', { method: 'DELETE', body: JSON.stringify({ token }) }),

  getMySupportTickets: () => request<{ tickets: SupportTicket[] }>('/api/support/tickets'),
  createSupportTicket: (payload: {
    bookingId?: string;
    category: SupportTicket['category'];
    priority: SupportTicket['priority'];
    subject: string;
    message: string;
  }) => request<{ ticket: SupportTicket }>('/api/support/tickets', { method: 'POST', body: JSON.stringify(payload) }),
  replySupportTicket: (id: string, message: string, status?: SupportTicket['status']) =>
    request<{ ticket: SupportTicket }>(`/api/support/tickets/${encodeURIComponent(id)}/reply`, { method: 'POST', body: JSON.stringify({ message, status }) }),

  // Public Cities & Fleet
  getCities: (params?: { state?: string; search?: string; onlyAvailable?: boolean; includeInactive?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.state) q.set('state', params.state);
    if (params?.search) q.set('search', params.search);
    if (params?.onlyAvailable) q.set('onlyAvailable', 'true');
    if (params?.includeInactive) q.set('includeInactive', 'true');
    const qs = q.toString();
    return request<{ cities: CityHub[] }>(`/api/cities${qs ? `?${qs}` : ''}`);
  },
  getPromos: () => request<{ promos: PromoCode[] }>('/api/promos'),
  getOffers: (cityId?: string) => {
    const qs = cityId && cityId !== 'all' ? `?cityId=${encodeURIComponent(cityId)}` : '';
    return request<{ offers: DealerOffer[] }>(`/api/offers${qs}`);
  },
  getVehicles: (params: Record<string, string | number | undefined> = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== 'all') q.set(k, String(v));
    });
    const qs = q.toString();
    return request<{ vehicles: Vehicle[] }>(`/api/vehicles${qs ? `?${qs}` : ''}`);
  },
  getVehicle: (id: string) => request<{ vehicle: Vehicle }>(`/api/vehicles/${encodeURIComponent(id)}`),

  quoteBooking: (payload: {
    vehicleId: string;
    startDate: string;
    endDate: string;
    startTime?: string;
    endTime?: string;
    addonIds: string[];
    deliveryRequested?: boolean;
    promoCode?: string;
    customerStateCode?: string;
  }) => request<{ quote: BookingQuote }>('/api/bookings/quote', { method: 'POST', body: JSON.stringify(payload) }),

  getBookings: () => request<{ bookings: Booking[] }>('/api/bookings'),
  getBookingDetails: (id: string) =>
    request<{
      booking: Booking;
      events: BookingEvent[];
      inspections: BookingInspection[];
      incidents: BookingIncident[];
      invoices: InvoiceRecord[];
    }>(`/api/bookings/${encodeURIComponent(id)}/details`),

  createBooking: (payload: {
    vehicleId: string;
    startDate: string;
    startTime: string;
    endDate: string;
    endTime: string;
    addonIds: string[];
    deliveryRequested: boolean;
    deliveryAddress?: string;
    promoCode?: string;
    paymentMethod: IndianPaymentMethod;
    idempotencyKey?: string;
  }) =>
    request<{
      booking: Booking;
      transaction: PaymentTransaction;
      paymentOrder: {
        provider: string;
        orderId: string;
        amountPaise: number;
        currency: 'INR';
        mode: 'sandbox' | 'live';
        keyId: string | null;
        checkoutReady: boolean;
        message?: string;
      };
    }>('/api/bookings', { method: 'POST', body: JSON.stringify(payload) }),

  retryBookingPayment: (id: string) =>
    request<{
      booking: Booking;
      paymentOrder: {
        provider: string;
        orderId: string;
        amountPaise: number;
        currency: 'INR';
        mode: 'sandbox' | 'live';
        keyId: string | null;
        checkoutReady: boolean;
        message?: string;
      };
    }>(`/api/bookings/${encodeURIComponent(id)}/retry-payment`, { method: 'POST' }),

  verifyRazorpayPayment: (payload: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) =>
    request<{ verified: boolean; duplicate: boolean; booking?: Booking; invoice?: InvoiceRecord }>(
      '/api/payments/razorpay/verify',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  submitManualUpi: (bookingId: string, payload: { upiUtr: string; proofMediaId?: string | null; notes?: string }) =>
    request<{ submission: ManualUpiSubmission; booking: Booking }>(`/api/bookings/${encodeURIComponent(bookingId)}/upi-submit`, { method: 'POST', body: JSON.stringify(payload) }),
  getUpiSubmissions: () => request<{ submissions: ManualUpiSubmission[] }>('/api/payments/upi/submissions'),
  reviewManualUpi: (submissionId: string, payload: { decision: 'verify' | 'reject'; reason?: string }) =>
    request<{ submission: ManualUpiSubmission; booking: Booking; invoice?: InvoiceRecord }>(`/api/payments/upi/${encodeURIComponent(submissionId)}/review`, { method: 'POST', body: JSON.stringify(payload) }),

  extendBooking: (id: string, newEndDate: string) =>
    request<{ booking: Booking; extraTotalPaise: number }>(`/api/bookings/${encodeURIComponent(id)}/extend`, { method: 'POST', body: JSON.stringify({ newEndDate }) }),

  updateBookingStatus: (id: string, status: BookingStatus, reason?: string) =>
    request<{ booking: Booking }>(`/api/bookings/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status, reason }) }),

  rescheduleBooking: (id: string, startDate: string, endDate: string) =>
    request<{ booking: Booking }>(`/api/bookings/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ startDate, endDate }) }),

  recordInspection: (id: string, payload: {
    stage: 'pickup' | 'return';
    odometerKm: number;
    fuelOrBatteryPercent: number;
    conditionNotes: string;
    damageDetected: boolean;
    photoDocumentIds?: string[];
    lateReturnHours?: number;
    damageFeePaise?: number;
  }) => request<{ booking: Booking; inspection: BookingInspection }>(`/api/bookings/${encodeURIComponent(id)}/inspection`, { method: 'POST', body: JSON.stringify(payload) }),

  reportIncident: (id: string, payload: {
    type: BookingIncident['type'];
    severity: BookingIncident['severity'];
    description: string;
    location?: string;
    estimatedCostPaise?: number;
  }) => request<{ incident: BookingIncident }>(`/api/bookings/${encodeURIComponent(id)}/incidents`, { method: 'POST', body: JSON.stringify(payload) }),

  issuePartialRefund: (id: string, payload: { amountPaise: number; reason: string }) =>
    request<{ refund: RefundRecord; creditNote: InvoiceRecord }>(`/api/bookings/${encodeURIComponent(id)}/refund`, { method: 'POST', body: JSON.stringify(payload) }),

  releaseDeposit: (id: string, payload: { deductAmountPaise: number; reason: string }) =>
    request<{ booking: Booking }>(`/api/bookings/${encodeURIComponent(id)}/release-deposit`, { method: 'POST', body: JSON.stringify(payload) }),

  // Dealer Console
  getDealerOverview: () => request<{ dealer: Dealer; overview: DealerOverviewMetrics; assignedCities: CityHub[] }>('/api/dealer/overview'),
  getDealerVehicles: (cityId?: string) =>
    request<{ vehicles: Vehicle[] }>(`/api/dealer/vehicles${cityId && cityId !== 'all' ? `?cityId=${encodeURIComponent(cityId)}` : ''}`),
  createDealerVehicle: (payload: Partial<Vehicle>) => request<{ vehicle: Vehicle }>('/api/dealer/vehicles', { method: 'POST', body: JSON.stringify(payload) }),
  updateDealerVehicle: (id: string, payload: Partial<Vehicle>) => request<{ vehicle: Vehicle }>(`/api/dealer/vehicles/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  blockVehicleDates: (id: string, payload: { startDate: string; endDate: string; reason: string }) =>
    request<{ vehicle: Vehicle }>(`/api/dealer/vehicles/${encodeURIComponent(id)}/block-dates`, { method: 'POST', body: JSON.stringify(payload) }),
  upsertVehicleDoc: (vehicleId: string, payload: { docType: VehicleDocType; documentNumber: string; expiryDate: string; fileDataUrl?: string; mimeType?: string }) =>
    request<{ document: VehicleComplianceDoc; vehicle: Vehicle }>(`/api/dealer/vehicles/${encodeURIComponent(vehicleId)}/documents`, { method: 'POST', body: JSON.stringify(payload) }),
  getVehicleMaintenance: (vehicleId: string) => request<{ logs: VehicleMaintenanceLog[] }>(`/api/dealer/vehicles/${encodeURIComponent(vehicleId)}/maintenance`),
  addVehicleMaintenance: (vehicleId: string, payload: { type: VehicleMaintenanceLog['type']; summary: string; odometerKm: number; costPaise: number; nextDueDate?: string }) =>
    request<{ log: VehicleMaintenanceLog }>(`/api/dealer/vehicles/${encodeURIComponent(vehicleId)}/maintenance`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteDealerVehicle: (id: string) => request<{ deleted: boolean }>(`/api/dealer/vehicles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getDealerBookings: (cityId?: string) =>
    request<{ bookings: Booking[] }>(`/api/dealer/bookings${cityId && cityId !== 'all' ? `?cityId=${encodeURIComponent(cityId)}` : ''}`),
  getDealerCustomers: () =>
    request<{ customers: Array<{ id: string; name: string; email: string; phone: string; phoneVerified: boolean; kycStatus: string; bookingsCount: number; totalSpentPaise: number }> }>('/api/dealer/customers'),
  getDealerKyc: () => request<{ documents: CustomerDocument[] }>('/api/dealer/kyc'),
  reviewDealerKyc: (docId: string, decision: 'approved' | 'rejected', notes: string) =>
    request<{ document: CustomerDocument }>(`/api/dealer/kyc/${encodeURIComponent(docId)}`, { method: 'PATCH', body: JSON.stringify({ decision, notes }) }),
  getDealerFinance: () =>
    request<{ transactions: PaymentTransaction[]; refunds: RefundRecord[]; settlements: SettlementRecord[]; ledger: LedgerEntry[]; invoices: InvoiceRecord[]; disputes: DisputeRecord[] }>('/api/dealer/finance'),
  getDealerSupportTickets: () => request<{ tickets: SupportTicket[] }>('/api/dealer/support/tickets'),
  getDealerStaff: () => request<{ staff: UserProfile[] }>('/api/dealer/staff'),
  createDealerStaff: (payload: { name: string; email: string; password: string; role: 'DEALER_ADMIN' | 'DEALER_STAFF'; phone?: string; permissions?: DealerPermission[] }) =>
    request<{ staffMember: UserProfile }>('/api/dealer/staff', { method: 'POST', body: JSON.stringify(payload) }),
  updateDealerStaff: (id: string, payload: { permissions?: DealerPermission[]; suspended?: boolean }) =>
    request<{ staffMember: UserProfile }>(`/api/dealer/staff/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  updateDealerProfile: (payload: { phone?: string; address?: string; pincode?: string; bankAccountSummary?: string; bankAccountNumber?: string; bankIfsc?: string }) =>
    request<{ dealer: Dealer }>('/api/dealer/profile', { method: 'PUT', body: JSON.stringify(payload) }),
  getDealerOffers: () => request<{ offers: DealerOffer[] }>('/api/dealer/offers'),
  createDealerOffer: (payload: { title: string; badgeText?: string; promoCode?: string; cityId?: string | null; active?: boolean }) =>
    request<{ offer: DealerOffer }>('/api/dealer/offers', { method: 'POST', body: JSON.stringify(payload) }),
  updateDealerOffer: (id: string, payload: { title?: string; badgeText?: string; promoCode?: string; cityId?: string | null; active?: boolean }) =>
    request<{ offer: DealerOffer }>(`/api/dealer/offers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteDealerOffer: (id: string) =>
    request<{ ok: boolean }>(`/api/dealer/offers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Super Admin Console
  getAdminOverview: () => request<{ overview: SuperAdminOverview }>('/api/admin/overview'),
  getAdminCities: (params?: { state?: string; search?: string }) => {
    const q = new URLSearchParams();
    if (params?.state) q.set('state', params.state);
    if (params?.search) q.set('search', params.search);
    const qs = q.toString();
    return request<{ cities: CityHub[] }>(`/api/admin/cities${qs ? `?${qs}` : ''}`);
  },
  createAdminCity: (payload: { name: string; state: string; stateCode: string; regionTag?: string; pickupInfo: string; popular?: boolean; status?: 'active' | 'inactive' }) =>
    request<{ city: CityHub }>('/api/admin/cities', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminCity: (id: string, payload: Partial<CityHub>) =>
    request<{ city: CityHub }>(`/api/admin/cities/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  getAdminDealers: () => request<{ dealers: Dealer[] }>('/api/admin/dealers'),
  updateAdminDealer: (id: string, payload: { status?: DealerStatus; verified?: boolean; commissionRateBps?: number | null }) =>
    request<{ dealer: Dealer }>(`/api/admin/dealers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  verifyAdminDealerDoc: (dealerId: string, docId: string, verified: boolean) =>
    request<{ dealer: Dealer }>(`/api/admin/dealers/${encodeURIComponent(dealerId)}/documents/${encodeURIComponent(docId)}`, { method: 'PATCH', body: JSON.stringify({ verified }) }),
  getAdminAssignments: (params?: { cityId?: string; dealerId?: string }) => {
    const q = new URLSearchParams();
    if (params?.cityId) q.set('cityId', params.cityId);
    if (params?.dealerId) q.set('dealerId', params.dealerId);
    const qs = q.toString();
    return request<{ assignments: CityDealerAssignment[] }>(`/api/admin/assignments${qs ? `?${qs}` : ''}`);
  },
  assignDealerToCity: (payload: { cityId: string; dealerId: string; reason: string }) =>
    request<{ assignment: CityDealerAssignment; previousDealerId: string | null }>('/api/admin/assignments', { method: 'POST', body: JSON.stringify(payload) }),
  unassignCityDealer: (cityId: string, reason: string) =>
    request<{ ended: CityDealerAssignment }>(`/api/admin/assignments/${encodeURIComponent(cityId)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  getAdminBookings: () => request<{ bookings: Booking[] }>('/api/admin/bookings'),
  getAdminKyc: () => request<{ documents: CustomerDocument[] }>('/api/admin/kyc'),
  reviewAdminKyc: (docId: string, decision: 'approved' | 'rejected', notes: string) =>
    request<{ document: CustomerDocument }>(`/api/admin/kyc/${encodeURIComponent(docId)}`, { method: 'PATCH', body: JSON.stringify({ decision, notes }) }),
  getAdminCompliance: () => request<{ vehicles: Vehicle[]; incidents: BookingIncident[] }>('/api/admin/compliance'),
  getAdminSupportTickets: () => request<{ tickets: SupportTicket[] }>('/api/admin/support/tickets'),
  getAdminStatePolicies: () => request<{ policies: StatePolicy[] }>('/api/admin/state-policies'),
  updateAdminStatePolicy: (code: string, payload: Partial<StatePolicy>) =>
    request<{ policy: StatePolicy }>(`/api/admin/state-policies/${encodeURIComponent(code)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  getAdminFinance: () =>
    request<{ taxRules: TaxRule[]; settings: PlatformSettings; transactions: PaymentTransaction[]; refunds: RefundRecord[]; settlements: SettlementRecord[]; ledger: LedgerEntry[]; invoices: InvoiceRecord[]; disputes: DisputeRecord[] }>('/api/admin/finance'),
  createDispute: (payload: { bookingId: string; reason: string; amountPaise: number }) =>
    request<{ dispute: DisputeRecord }>('/api/admin/disputes', { method: 'POST', body: JSON.stringify(payload) }),
  resolveDispute: (id: string, status: DisputeRecord['status'], notes: string) =>
    request<{ dispute: DisputeRecord }>(`/api/admin/disputes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status, notes }) }),
  upsertTaxRule: (payload: Omit<TaxRule, 'id'> & { id?: string }) =>
    request<{ rule: TaxRule }>('/api/admin/tax-rules', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminSettings: (payload: Partial<PlatformSettings>) =>
    request<{ settings: PlatformSettings }>('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  createSettlement: (payload: { dealerId: string; periodLabel: string; notes?: string }) =>
    request<{ settlement: SettlementRecord }>('/api/admin/settlements', { method: 'POST', body: JSON.stringify(payload) }),
  markSettlementPaid: (id: string, referenceUtr: string) =>
    request<{ settlement: SettlementRecord }>(`/api/admin/settlements/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ referenceUtr }) }),
  updateRefundStatus: (id: string, status: RefundRecord['status']) =>
    request<{ refund: RefundRecord }>(`/api/admin/refunds/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  createAdminBackup: () =>
    request<{ backup: { backupPath: string; sizeBytes: number; createdAt: string } }>('/api/admin/backup', { method: 'POST' }),
  getAuditLogs: () => request<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs'),
};
