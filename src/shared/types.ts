export type UserRole =
  | 'CUSTOMER'
  | 'DEALER_OWNER'
  | 'DEALER_ADMIN'
  | 'DEALER_STAFF'
  | 'SUPER_ADMIN';

export const DEALER_ROLES: UserRole[] = ['DEALER_OWNER', 'DEALER_ADMIN', 'DEALER_STAFF'];

export type DealerPermission =
  | 'manage_fleet'
  | 'manage_bookings'
  | 'perform_handover'
  | 'verify_customers'
  | 'view_finance'
  | 'manage_staff'
  | 'handle_support';

export const ALL_DEALER_PERMISSIONS: DealerPermission[] = [
  'manage_fleet',
  'manage_bookings',
  'perform_handover',
  'verify_customers',
  'view_finance',
  'manage_staff',
  'handle_support',
];

export const DEFAULT_ROLE_PERMISSIONS: Record<'DEALER_OWNER' | 'DEALER_ADMIN' | 'DEALER_STAFF', DealerPermission[]> = {
  DEALER_OWNER: [...ALL_DEALER_PERMISSIONS],
  DEALER_ADMIN: [
    'manage_fleet',
    'manage_bookings',
    'perform_handover',
    'verify_customers',
    'view_finance',
    'handle_support',
  ],
  DEALER_STAFF: ['manage_bookings', 'perform_handover', 'verify_customers', 'handle_support'],
};

export type DealerStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export type CityStatus = 'active' | 'inactive';

export type ServiceAvailability = 'available' | 'coming_soon' | 'inactive';

export type VehicleCategory = 'Hatchback' | 'Sedan' | 'SUV' | 'MUV' | 'Luxury' | 'EV';

export type VehicleStatus = 'available' | 'rented' | 'maintenance' | 'retired';

export type TransmissionType = 'Automatic' | 'Manual';

export type FuelType = 'Petrol' | 'Diesel' | 'Electric' | 'CNG' | 'Hybrid';

export type BookingStatus =
  | 'pending_payment'
  | 'confirmed'
  | 'active'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export type PaymentStatus =
  | 'pending'
  | 'order_created'
  | 'submitted'
  | 'paid'
  | 'rejected'
  | 'failed'
  | 'refund_pending'
  | 'partially_refunded'
  | 'refunded'
  | 'disputed';

export type IndianPaymentMethod = 'upi' | 'card' | 'netbanking' | 'wallet';

export type SupportedLanguage = 'en' | 'ml' | 'hi' | 'ta' | 'kn' | 'te';

export type VerificationStatus = 'not_submitted' | 'pending' | 'approved' | 'rejected';

export type VehicleDocType = 'rc' | 'insurance' | 'puc' | 'fitness' | 'permit';

export type CustomerDocType = 'driving_licence' | 'secondary_id' | 'aadhaar_optional';

export const SUPPORTED_LANGUAGES: Array<{ code: SupportedLanguage; label: string; nativeLabel: string }> = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी' },
  { code: 'ml', label: 'Malayalam', nativeLabel: 'മലയാളം' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు' },
];

export interface CityHub {
  id: string;
  name: string;
  state: string;
  stateCode: string;
  regionTag?: string;
  countryCode: 'IN';
  country: 'India';
  timezone: 'Asia/Kolkata';
  status: CityStatus;
  pickupInfo: string;
  popular: boolean;
  serviceAvailability?: ServiceAvailability;
  activeDealerId?: string | null;
  activeDealerName?: string | null;
  vehicleCount?: number;
  availableCount?: number;
  activeBookingsCount?: number;
}

export interface DealerDocument {
  id: string;
  label: string;
  reference: string; // Masked in non-admin/non-finance responses
  storageKey?: string | null;
  mimeType?: string | null;
  expiryDate?: string | null;
  verified: boolean;
  uploadedAt: string;
}

export interface Dealer {
  id: string;
  name: string;
  legalName: string;
  gstin: string;
  pan: string;
  email: string;
  phone: string;
  registeredState: string;
  registeredStateCode: string;
  address: string;
  pincode?: string;
  status: DealerStatus;
  verified: boolean;
  documents: DealerDocument[];
  commissionRateBps?: number | null;
  bankAccountSummary: string;
  bankAccountNumberMasked?: string;
  bankIfsc?: string;
  createdAt: string;
  updatedAt: string;
  assignedCityIds?: string[];
  assignedCityNames?: string[];
  vehicleCount?: number;
  bookingCount?: number;
}

export interface CityDealerAssignment {
  id: string;
  cityId: string;
  dealerId: string;
  status: 'active' | 'ended';
  effectiveFrom: string;
  effectiveTo: string | null;
  assignedBy: string;
  assignmentReason: string;
  createdAt: string;
  updatedAt: string;
  cityName?: string;
  state?: string;
  dealerName?: string;
}

export interface TaxRule {
  id: string;
  name: string;
  serviceClassification: string;
  stateCode: string | 'ALL';
  vehicleCategory: VehicleCategory | 'ALL';
  cgstBps: number;
  sgstBps: number;
  igstBps: number;
  cessBps: number;
  effectiveFrom: string;
  active: boolean;
  notes: string;
}

export interface StatePolicy {
  stateCode: string;
  stateName: string;
  minDriverAge: number;
  mandatoryVehicleDocs: VehicleDocType[];
  permitNotes: string;
  taxGuidance: string;
  legalReviewStatus: 'requires_professional_review' | 'reviewed';
  aadhaarMandatory: boolean; // Always false by default
  retentionDays: number;
  updatedAt: string;
}

export interface CancellationTier {
  minHoursBeforePickup: number;
  refundPercent: number;
  label: string;
}

export interface ManualUpiConfig {
  upiId: string;
  displayName: string;
  instructions: string;
  allowDealerVerification: boolean;
}

export interface ManualUpiSubmission {
  id: string;
  bookingId: string;
  bookingReference: string;
  dealerId: string;
  customerId: string;
  paymentReference: string;
  upiUtr: string;
  amountPaise: number;
  proofMediaId: string | null;
  status: 'submitted' | 'verified' | 'rejected';
  notes: string;
  submittedAt: string;
  reviewedById: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  rejectionReason: string;
}

export interface PlatformSettings {
  defaultCommissionBps: number;
  defaultSecurityDepositPaise: number;
  defaultDeliveryFeePaise: number;
  lateReturnHourlyFeePaise: number;
  cancellationTiers: CancellationTier[];
  holdExpiryMinutes: number;
  paymentProvider: 'razorpay' | 'manual_upi' | 'cashfree_placeholder' | 'manual_sandbox';
  sandboxMode: boolean;
  manualUpi: ManualUpiConfig;
  publicAdminPreview?: boolean;
  updatedAt: string;
}

export interface VehicleComplianceDoc {
  id: string;
  vehicleId: string;
  dealerId: string;
  docType: VehicleDocType;
  documentNumber: string;
  expiryDate: string;
  mandatory: boolean;
  status: 'valid' | 'expiring_soon' | 'expired';
  storageKey: string | null;
  mimeType: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  uploadedAt: string;
}

export interface VehicleMaintenanceLog {
  id: string;
  vehicleId: string;
  dealerId: string;
  type: 'inspection' | 'service' | 'repair' | 'cleaning' | 'tyre_brake';
  summary: string;
  odometerKm: number;
  costPaise: number;
  performedBy: string;
  performedAt: string;
  nextDueDate: string | null;
}

export interface Vehicle {
  id: string;
  dealerId: string;
  cityId: string;
  make: string;
  model: string;
  year: number;
  category: VehicleCategory;
  dailyRatePaise: number;
  securityDepositPaise: number;
  deliveryAvailable: boolean;
  deliveryFeePaise: number;
  seats: number;
  bags: number;
  transmission: TransmissionType;
  fuelType: FuelType;
  efficiencyLabel: string;
  registrationNumber: string;
  odometerKm: number;
  rating: number;
  tripCount: number;
  status: VehicleStatus;
  complianceSuspended?: boolean;
  complianceReason?: string | null;
  imageUrl: string;
  pickupLocation: string;
  description: string;
  features: string[];
  featured: boolean;
  blockedDates: Array<{ startDate: string; endDate: string; reason: string }>;
  cityName?: string;
  state?: string;
  dealerName?: string;
  documents?: VehicleComplianceDoc[];
  expiringDocsCount?: number;
  expiredDocsCount?: number;
}

export interface BookingAddon {
  id: string;
  label: string;
  description: string;
  pricePaise: number;
  flat?: boolean;
}

export interface PromoCode {
  code: string;
  label: string;
  discountPercent: number;
  maxDiscountPaise: number;
  minRentalPaise: number;
  active: boolean;
}

export interface PriceSnapshot {
  days: number;
  dailyRatePaise: number;
  baseRentalPaise: number;
  addons: Array<{ id: string; label: string; amountPaise: number }>;
  addonsPaise: number;
  deliveryFeePaise: number;
  discountCode: string | null;
  discountPaise: number;
  taxableRentalPaise: number;
  taxTotalPaise: number;
  securityDepositPaise: number;
  totalPayablePaise: number;
}

export interface TaxSnapshot {
  ruleId: string;
  ruleName: string;
  serviceClassification: string;
  supplyType: 'intra_state' | 'inter_state';
  cgstBps: number;
  sgstBps: number;
  igstBps: number;
  cessBps: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  totalTaxPaise: number;
}

export interface CommissionSnapshot {
  commissionRateBps: number;
  commissionPaise: number;
  dealerNetRentalPaise: number;
}

export interface BookingQuote {
  vehicleId: string;
  dealerId: string;
  dealerName: string;
  cityId: string;
  cityName: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  price: PriceSnapshot;
  tax: TaxSnapshot;
  commission: CommissionSnapshot;
  available: boolean;
  conflictReason?: string;
}

export interface BookingHold {
  id: string;
  vehicleId: string;
  userId: string;
  startDate: string;
  endDate: string;
  expiresAt: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface BookingInspection {
  id: string;
  bookingId: string;
  stage: 'pickup' | 'return';
  odometerKm: number;
  fuelOrBatteryPercent: number;
  conditionNotes: string;
  damageDetected: boolean;
  photoDocumentIds: string[];
  recordedById: string;
  recordedByName: string;
  recordedAt: string;
}

export interface BookingIncident {
  id: string;
  bookingId: string;
  bookingReference: string;
  dealerId: string;
  reportedById: string;
  reportedByName: string;
  type: 'damage' | 'breakdown' | 'accident' | 'emergency';
  severity: 'low' | 'medium' | 'high' | 'critical';
  description: string;
  location: string;
  estimatedCostPaise: number;
  status: 'open' | 'investigating' | 'resolved';
  createdAt: string;
}

export interface BookingEvent {
  id: string;
  bookingId: string;
  eventType: string;
  summary: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  createdAt: string;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  type: 'invoice' | 'credit_note';
  bookingId: string;
  bookingReference: string;
  dealerId: string;
  customerId: string;
  taxableAmountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  totalTaxPaise: number;
  securityDepositPaise: number;
  totalAmountPaise: number;
  serviceClassification: string;
  supplyType: 'intra_state' | 'inter_state';
  notes: string;
  issuedAt: string;
}

export interface Booking {
  id: string;
  reference: string;
  idempotencyKey: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  vehicleId: string;
  vehicleTitle: string;
  vehicleImage: string;
  vehicleCategory: VehicleCategory;
  registrationNumber: string;
  dealerId: string;
  dealerName: string;
  cityId: string;
  cityName: string;
  state: string;
  pickupLocation: string;
  deliveryRequested: boolean;
  deliveryAddress: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  days: number;
  addonIds: string[];
  paymentMethod: IndianPaymentMethod;
  paymentOrderId: string | null;
  paymentId: string | null;
  priceSnapshot: PriceSnapshot;
  taxSnapshot: TaxSnapshot;
  commissionSnapshot: CommissionSnapshot;
  cancellationPolicySnapshot: CancellationTier[];
  paymentStatus: PaymentStatus;
  status: BookingStatus;
  refundAmountPaise: number;
  depositStatus: 'held' | 'released' | 'partially_deducted' | 'forfeited';
  depositDeductedPaise: number;
  lateReturnHours: number;
  lateReturnFeePaise: number;
  damageFeePaise: number;
  extensionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentTransaction {
  id: string;
  bookingId: string;
  bookingReference: string;
  dealerId: string;
  customerId: string;
  provider: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  method: IndianPaymentMethod;
  amountPaise: number;
  currency: 'INR';
  status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';
  mode: 'sandbox' | 'live';
  createdAt: string;
  updatedAt: string;
}

export interface RefundRecord {
  id: string;
  bookingId: string;
  bookingReference: string;
  dealerId: string;
  customerId: string;
  amountPaise: number;
  reason: string;
  type: 'full' | 'partial' | 'deposit_release';
  status: 'pending' | 'processed' | 'failed';
  createdAt: string;
}

export interface SettlementRecord {
  id: string;
  dealerId: string;
  dealerName?: string;
  periodLabel: string;
  grossRentalPaise: number;
  commissionPaise: number;
  refundDeductionsPaise: number;
  netPayablePaise: number;
  status: 'pending' | 'processing' | 'paid';
  referenceUtr: string;
  notes: string;
  createdAt: string;
  paidAt: string | null;
}

export interface LedgerEntry {
  id: string;
  bookingId: string | null;
  bookingReference: string | null;
  dealerId: string | null;
  customerId: string | null;
  entryType:
    | 'rental_charge'
    | 'tax_collected'
    | 'deposit_collected'
    | 'deposit_released'
    | 'deposit_deducted'
    | 'refund'
    | 'platform_commission'
    | 'dealer_earning'
    | 'dealer_payout'
    | 'late_fee'
    | 'damage_fee'
    | 'dispute_hold';
  direction: 'debit' | 'credit';
  amountPaise: number;
  currency: 'INR';
  description: string;
  referenceId: string;
  createdAt: string;
}

export interface DisputeRecord {
  id: string;
  bookingId: string;
  bookingReference: string;
  dealerId: string;
  customerId: string;
  reason: string;
  amountPaise: number;
  status: 'open' | 'under_review' | 'won' | 'lost' | 'resolved';
  resolutionNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerDocument {
  id: string;
  userId: string;
  userName?: string;
  docType: CustomerDocType;
  documentNumberMasked: string;
  expiryDate: string | null;
  mimeType: string;
  sizeBytes: number;
  status: VerificationStatus;
  reviewerId: string | null;
  reviewerName: string | null;
  reviewNotes: string;
  reviewedAt: string | null;
  retentionUntil: string;
  uploadedAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  channel: 'in_app' | 'email' | 'sms' | 'push';
  eventType: string;
  title: string;
  body: string;
  deliveryStatus: 'delivered_in_app' | 'queued_sandbox' | 'queued_provider' | 'configuration_required' | 'sent' | 'failed';
  read: boolean;
  createdAt: string;
}

export interface SupportMessage {
  id: string;
  ticketId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  message: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  reference: string;
  userId: string;
  userName: string;
  dealerId: string | null;
  bookingId: string | null;
  bookingReference: string | null;
  category: 'booking' | 'payment' | 'vehicle' | 'breakdown' | 'accident' | 'kyc' | 'other';
  priority: 'normal' | 'high' | 'emergency';
  subject: string;
  status: 'open' | 'in_progress' | 'escalated' | 'resolved';
  createdAt: string;
  updatedAt: string;
  messages?: SupportMessage[];
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType:
    | 'user'
    | 'city'
    | 'dealer'
    | 'assignment'
    | 'vehicle'
    | 'booking'
    | 'tax_rule'
    | 'settings'
    | 'settlement'
    | 'payment'
    | 'staff'
    | 'kyc'
    | 'dispute'
    | 'support'
    | 'policy'
    | 'backup';
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  dealerId: string | null;
  permissions: DealerPermission[];
  suspended: boolean;
  phone: string;
  phoneVerified: boolean;
  preferredCityId: string;
  stateCode: string;
  address: string;
  pincode: string;
  drivingLicenceNumber: string; // Masked or decrypted only for authorized owner/reviewer
  drivingLicenceExpiry: string;
  kycStatus: VerificationStatus;
  kycReviewerName: string | null;
  kycReviewedAt: string | null;
  kycNotes: string;
  preferredLanguage: SupportedLanguage;
  notificationsEmail: boolean;
  notificationsSms: boolean;
  notificationsPush: boolean;
  defaultInsurance: boolean;
  createdAt: string;
}

export interface AuthStateResponse {
  superAdminClaimed: boolean;
  superAdminEnvConfigured: boolean;
  dealerEnvConfigured: boolean;
  paymentProvider: string;
  paymentSandbox: boolean;
  razorpayKeyId: string | null;
  smsSandbox: boolean;
  emailConfigured?: boolean;
  pushConfigured?: boolean;
  manualUpiConfigured?: boolean;
  manualUpi?: { upiId: string; displayName: string; instructions: string } | null;
  publicAdminPreview?: boolean;
  encryptionConfigured: boolean;
  databaseEngine: 'sqlite_wal';
}

export interface CityAnalyticsRow {
  cityId: string;
  cityName: string;
  state: string;
  activeDealerName: string | null;
  vehiclesCount: number;
  bookingsCount: number;
  revenuePaise: number;
  commissionPaise: number;
  utilizationPercent: number;
}

export interface SuperAdminOverview {
  totalCities: number;
  activeCities: number;
  citiesWithoutDealers: number;
  totalDealers: number;
  approvedDealers: number;
  pendingDealers: number;
  suspendedDealers: number;
  totalVehicles: number;
  complianceSuspendedVehicles: number;
  totalBookings: number;
  totalCustomers: number;
  pendingKycCount: number;
  openTicketsCount: number;
  openDisputesCount: number;
  grossBookingValuePaise: number;
  totalTaxCollectedPaise: number;
  refundableDepositsHeldPaise: number;
  platformCommissionPaise: number;
  pendingSettlementsPaise: number;
  cityAnalytics: CityAnalyticsRow[];
}

export interface DealerOverviewMetrics {
  dealerId: string;
  dealerName: string;
  dealerStatus: DealerStatus;
  verified: boolean;
  assignedCitiesCount: number;
  totalVehicles: number;
  availableVehicles: number;
  rentedVehicles: number;
  maintenanceVehicles: number;
  complianceSuspendedVehicles: number;
  expiringDocsCount: number;
  totalBookings: number;
  activeBookings: number;
  grossRentalPaise: number;
  commissionPaise: number;
  netEarningsPaise: number;
  depositsHeldPaise: number;
  refundsTotalPaise: number;
  pendingSettlementPaise: number;
  cityBreakdown: Array<{
    cityId: string;
    cityName: string;
    state: string;
    vehicleCount: number;
    availableCount: number;
    bookingCount: number;
    netEarningsPaise: number;
  }>;
}

export const BOOKING_ADDONS: BookingAddon[] = [
  {
    id: 'zero_dep',
    label: 'Zero-depreciation cover',
    description: 'Reduces out-of-pocket damage liability for city & highway trips.',
    pricePaise: 45000,
  },
  {
    id: 'fastag_pack',
    label: 'FASTag convenience pass',
    description: 'Pre-enabled windshield FASTag settled at actual toll usage.',
    pricePaise: 15000,
    flat: true,
  },
  {
    id: 'child_seat',
    label: 'Child safety seat',
    description: 'Sanitized ISOFIX rear or forward-facing seat.',
    pricePaise: 25000,
  },
  {
    id: 'extra_driver',
    label: 'Additional licensed driver',
    description: 'Cover a second verified co-driver for long outstation journeys.',
    pricePaise: 30000,
    flat: true,
  },
];

export const INDIAN_STATES: Array<{ code: string; name: string }> = [
  { code: 'KL', name: 'Kerala' },
  { code: 'KA', name: 'Karnataka' },
  { code: 'TN', name: 'Tamil Nadu' },
  { code: 'MH', name: 'Maharashtra' },
  { code: 'DL', name: 'Delhi' },
  { code: 'TS', name: 'Telangana' },
  { code: 'AP', name: 'Andhra Pradesh' },
  { code: 'WB', name: 'West Bengal' },
  { code: 'GJ', name: 'Gujarat' },
  { code: 'RJ', name: 'Rajasthan' },
  { code: 'UP', name: 'Uttar Pradesh' },
  { code: 'MP', name: 'Madhya Pradesh' },
  { code: 'OD', name: 'Odisha' },
  { code: 'BR', name: 'Bihar' },
  { code: 'PB', name: 'Punjab' },
  { code: 'HR', name: 'Haryana' },
  { code: 'AS', name: 'Assam' },
  { code: 'JH', name: 'Jharkhand' },
  { code: 'CG', name: 'Chhattisgarh' },
  { code: 'UK', name: 'Uttarakhand' },
  { code: 'HP', name: 'Himachal Pradesh' },
  { code: 'JK', name: 'Jammu and Kashmir' },
  { code: 'GA', name: 'Goa' },
  { code: 'CH', name: 'Chandigarh' },
  { code: 'PY', name: 'Puducherry' },
  { code: 'AN', name: 'Andaman and Nicobar Islands' },
  { code: 'LA', name: 'Ladakh' },
  { code: 'DN', name: 'Dadra and Nagar Haveli and Daman and Diu' },
];

export interface DealerOffer {
  id: string;
  dealerId: string;
  dealerName: string;
  cityId: string | null;
  cityName: string;
  title: string;
  badgeText: string;
  promoCode: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}
