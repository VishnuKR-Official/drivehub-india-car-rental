import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Building2,
  Calendar,
  Car,
  ClipboardList,
  FileCheck2,
  IndianRupee,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  Plus,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { PasswordInput } from './PasswordInput.tsx';
import {
  ALL_DEALER_PERMISSIONS,
  DEALER_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  type Booking,
  type BookingStatus,
  type CityHub,
  type CustomerDocument,
  type Dealer,
  type DealerOffer,
  type DealerOverviewMetrics,
  type DealerPermission,
  type DisputeRecord,
  type FuelType,
  type InvoiceRecord,
  type LedgerEntry,
  type PaymentTransaction,
  type RefundRecord,
  type SettlementRecord,
  type SupportTicket,
  type TransmissionType,
  type UserProfile,
  type Vehicle,
  type VehicleCategory,
  type VehicleDocType,
  type VehicleMaintenanceLog,
  type VehicleStatus,
} from '../shared/types.ts';
import { api, apiUrl, getAuthToken } from '../lib/api.ts';
import {
  addDaysIST,
  bookingStatusLabel,
  dealerStatusLabel,
  formatINRFromPaise,
  formatISTDate,
  formatISTDateTime,
  paymentStatusLabel,
  rupeesToPaise,
  vehicleStatusLabel,
} from '../lib/format.ts';

interface DealerDashboardScreenProps {
  currentUser: UserProfile | null;
  onRequireDealerAuth: () => void;
  onDataChanged: () => Promise<void>;
}

type DealerSection =
  | 'overview'
  | 'fleet'
  | 'availability'
  | 'bookings'
  | 'customers'
  | 'kyc'
  | 'staff'
  | 'support'
  | 'finance'
  | 'offers'
  | 'profile';

export function DealerDashboardScreen({
  currentUser,
  onRequireDealerAuth,
  onDataChanged,
}: DealerDashboardScreenProps) {
  const [section, setSection] = useState<DealerSection>('overview');
  const [selectedCityId, setSelectedCityId] = useState<string>('all');

  const [dealer, setDealer] = useState<Dealer | null>(null);
  const [overview, setOverview] = useState<DealerOverviewMetrics | null>(null);
  const [assignedCities, setAssignedCities] = useState<CityHub[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [customers, setCustomers] = useState<
    Array<{ id: string; name: string; email: string; phone: string; phoneVerified: boolean; kycStatus: string; bookingsCount: number; totalSpentPaise: number }>
  >([]);
  const [kycDocs, setKycDocs] = useState<CustomerDocument[]>([]);
  const [staff, setStaff] = useState<UserProfile[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [settlements, setSettlements] = useState<SettlementRecord[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [offers, setOffers] = useState<DealerOffer[]>([]);
  const [offerForm, setOfferForm] = useState({
    title: '',
    badgeText: 'HOT DEAL',
    promoCode: '',
    cityId: 'all',
  });

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  // Add vehicle modal
  const [vehModalOpen, setVehModalOpen] = useState(false);
  const [vehForm, setVehForm] = useState({
    make: '',
    model: '',
    year: 2025,
    category: 'SUV' as VehicleCategory,
    cityId: '',
    dailyRateRupees: 3200,
    depositRupees: 3000,
    deliveryFeeRupees: 350,
    seats: 5,
    fuelType: 'Petrol' as FuelType,
    transmission: 'Automatic' as TransmissionType,
    efficiencyLabel: '18.5 km/l',
    registrationNumber: 'KL-07-DH-1024',
    pickupLocation: '',
    featured: false,
  });

  // Compliance & Maintenance modal
  const [complianceVehicle, setComplianceVehicle] = useState<Vehicle | null>(null);
  const [maintLogs, setMaintLogs] = useState<VehicleMaintenanceLog[]>([]);
  const [docForm, setDocForm] = useState({
    docType: 'puc' as VehicleDocType,
    documentNumber: '',
    expiryDate: addDaysIST(180),
    fileDataUrl: '',
    mimeType: '',
  });
  const [maintForm, setMaintForm] = useState({
    type: 'service' as VehicleMaintenanceLog['type'],
    summary: '',
    odometerKm: 15000,
    costRupees: 2500,
    nextDueDate: addDaysIST(180),
  });

  // Handover / Return inspection modal
  const [inspectionTarget, setInspectionTarget] = useState<Booking | null>(null);
  const [inspectionForm, setInspectionForm] = useState({
    stage: 'pickup' as 'pickup' | 'return',
    odometerKm: 15000,
    fuelOrBatteryPercent: 90,
    conditionNotes: 'Clean exterior and interior.',
    damageDetected: false,
    lateReturnHours: 0,
    damageFeeRupees: 0,
  });

  // Deposit & partial refund modals
  const [depositTarget, setDepositTarget] = useState<Booking | null>(null);
  const [depositDeductRupees, setDepositDeductRupees] = useState(0);
  const [depositReason, setDepositReason] = useState('No deductions — full deposit released');
  const [refundTarget, setRefundTarget] = useState<Booking | null>(null);
  const [refundAmountRupees, setRefundAmountRupees] = useState(500);
  const [refundReason, setRefundReason] = useState('Service goodwill adjustment');

  // Add staff form
  const [staffForm, setStaffForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'DEALER_STAFF' as 'DEALER_ADMIN' | 'DEALER_STAFF',
    phone: '',
    permissions: [...DEFAULT_ROLE_PERMISSIONS.DEALER_STAFF] as DealerPermission[],
  });

  // Block dates form
  const [blockForm, setBlockForm] = useState({ vehicleId: '', startDate: addDaysIST(3), endDate: addDaysIST(4), reason: 'Scheduled service' });
  // Support reply drafts
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  // Profile edit
  const [profileForm, setProfileForm] = useState({ phone: '', address: '', pincode: '', bankAccountSummary: '', bankIfsc: '' });
  const [profileMsg, setProfileMsg] = useState('');

  const isDealerUser = Boolean(currentUser && DEALER_ROLES.includes(currentUser.role));
  const perms = currentUser?.permissions || [];
  const hasPerm = (p: DealerPermission) => currentUser?.role === 'DEALER_OWNER' || perms.includes(p);
  const isManager = hasPerm('manage_staff') || currentUser?.role === 'DEALER_OWNER' || currentUser?.role === 'DEALER_ADMIN';

  async function refreshAll(cityFilter = selectedCityId) {
    if (!isDealerUser) return;
    setLoading(true);
    setError('');
    try {
      const ovRes = await api.getDealerOverview();
      setDealer(ovRes.dealer);
      setOverview(ovRes.overview);
      setAssignedCities(ovRes.assignedCities);
      setProfileForm({
        phone: ovRes.dealer.phone,
        address: ovRes.dealer.address,
        pincode: ovRes.dealer.pincode || '',
        bankAccountSummary: ovRes.dealer.bankAccountSummary,
        bankIfsc: ovRes.dealer.bankIfsc || '',
      });
      if (!vehForm.cityId && ovRes.assignedCities[0]) {
        setVehForm((prev) => ({ ...prev, cityId: ovRes.assignedCities[0].id }));
      }

      const [vehRes, bkgRes, custRes, staffRes, kycRes, finRes, supRes, offerRes] = await Promise.allSettled([
        api.getDealerVehicles(cityFilter),
        api.getDealerBookings(cityFilter),
        api.getDealerCustomers(),
        api.getDealerStaff(),
        hasPerm('verify_customers') ? api.getDealerKyc() : Promise.resolve({ documents: [] }),
        hasPerm('view_finance')
          ? api.getDealerFinance()
          : Promise.resolve({ transactions: [], refunds: [], settlements: [], ledger: [], invoices: [], disputes: [] }),
        hasPerm('handle_support') ? api.getDealerSupportTickets() : Promise.resolve({ tickets: [] }),
        api.getDealerOffers(),
      ]);

      if (vehRes.status === 'fulfilled') {
        setVehicles(vehRes.value.vehicles);
        if (!blockForm.vehicleId && vehRes.value.vehicles[0]) {
          setBlockForm((prev) => ({ ...prev, vehicleId: vehRes.value.vehicles[0].id }));
        }
        if (complianceVehicle) {
          const fresh = vehRes.value.vehicles.find((v) => v.id === complianceVehicle.id);
          if (fresh) setComplianceVehicle(fresh);
        }
      }
      if (bkgRes.status === 'fulfilled') setBookings(bkgRes.value.bookings);
      if (custRes.status === 'fulfilled') setCustomers(custRes.value.customers);
      if (staffRes.status === 'fulfilled') setStaff(staffRes.value.staff);
      if (kycRes.status === 'fulfilled') setKycDocs(kycRes.value.documents);
      if (finRes.status === 'fulfilled') {
        setTransactions(finRes.value.transactions);
        setRefunds(finRes.value.refunds);
        setSettlements(finRes.value.settlements);
        setLedger(finRes.value.ledger);
        setInvoices(finRes.value.invoices);
        setDisputes(finRes.value.disputes);
      }
      if (supRes.status === 'fulfilled') setTickets(supRes.value.tickets);
      if (offerRes.status === 'fulfilled') setOffers(offerRes.value.offers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dealer data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshAll(selectedCityId);
  }, [isDealerUser, selectedCityId]);

  if (!isDealerUser) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Dealer partner portal</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Sign in with your dealer owner/staff account, or submit a new Indian dealership application for verification and exclusive city assignment.
        </p>
        <button
          type="button"
          onClick={onRequireDealerAuth}
          className="mt-6 h-11 rounded-lg bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800"
        >
          Sign in or apply as dealer
        </button>
      </div>
    );
  }

  async function openComplianceModal(v: Vehicle) {
    setComplianceVehicle(v);
    setDocForm({ docType: 'puc', documentNumber: '', expiryDate: addDaysIST(180), fileDataUrl: '', mimeType: '' });
    setMaintForm((prev) => ({ ...prev, odometerKm: v.odometerKm || 15000 }));
    try {
      const res = await api.getVehicleMaintenance(v.id);
      setMaintLogs(res.logs);
    } catch {
      setMaintLogs([]);
    }
  }

  function handleComplianceFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDocForm((prev) => ({ ...prev, fileDataUrl: reader.result as string, mimeType: file.type }));
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveVehicleDoc(e: FormEvent) {
    e.preventDefault();
    if (!complianceVehicle) return;
    setError('');
    setNotice('');
    try {
      const res = await api.upsertVehicleDoc(complianceVehicle.id, {
        docType: docForm.docType,
        documentNumber: docForm.documentNumber,
        expiryDate: docForm.expiryDate,
        fileDataUrl: docForm.fileDataUrl || undefined,
        mimeType: docForm.mimeType || undefined,
      });
      setComplianceVehicle(res.vehicle);
      setDocForm((prev) => ({ ...prev, documentNumber: '', fileDataUrl: '', mimeType: '' }));
      setNotice(`Compliance document ${docForm.docType.toUpperCase()} saved. Vehicle status refreshed.`);
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save vehicle document.');
    }
  }

  async function handleAddMaintenance(e: FormEvent) {
    e.preventDefault();
    if (!complianceVehicle) return;
    setError('');
    try {
      const res = await api.addVehicleMaintenance(complianceVehicle.id, {
        type: maintForm.type,
        summary: maintForm.summary,
        odometerKm: Number(maintForm.odometerKm),
        costPaise: rupeesToPaise(maintForm.costRupees),
        nextDueDate: maintForm.nextDueDate || undefined,
      });
      setMaintLogs((prev) => [res.log, ...prev]);
      setMaintForm((prev) => ({ ...prev, summary: '' }));
      setNotice('Maintenance log added.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log maintenance.');
    }
  }

  async function handleAddVehicle(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api.createDealerVehicle({
        cityId: vehForm.cityId,
        make: vehForm.make,
        model: vehForm.model,
        year: vehForm.year,
        category: vehForm.category,
        dailyRatePaise: rupeesToPaise(vehForm.dailyRateRupees),
        securityDepositPaise: rupeesToPaise(vehForm.depositRupees),
        deliveryAvailable: true,
        deliveryFeePaise: rupeesToPaise(vehForm.deliveryFeeRupees),
        seats: vehForm.seats,
        fuelType: vehForm.fuelType,
        transmission: vehForm.transmission,
        efficiencyLabel: vehForm.efficiencyLabel,
        registrationNumber: vehForm.registrationNumber,
        pickupLocation: vehForm.pickupLocation,
        featured: vehForm.featured,
      });
      setVehModalOpen(false);
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add vehicle.');
    }
  }

  async function handleVehicleStatus(id: string, status: VehicleStatus) {
    try {
      await api.updateDealerVehicle(id, { status });
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update vehicle.');
    }
  }

  async function handleDeleteVehicle(id: string) {
    try {
      await api.deleteDealerVehicle(id);
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete vehicle.');
    }
  }

  async function handleBlockDates(e: FormEvent) {
    e.preventDefault();
    if (!blockForm.vehicleId) return;
    try {
      await api.blockVehicleDates(blockForm.vehicleId, {
        startDate: blockForm.startDate,
        endDate: blockForm.endDate,
        reason: blockForm.reason,
      });
      setNotice('Maintenance window blocked.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to block dates.');
    }
  }

  async function handleBookingStatus(id: string, status: BookingStatus) {
    setError('');
    try {
      await api.updateBookingStatus(id, status);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update booking.');
    }
  }

  async function handleSubmitInspection(e: FormEvent) {
    e.preventDefault();
    if (!inspectionTarget) return;
    setError('');
    setNotice('');
    try {
      await api.recordInspection(inspectionTarget.id, {
        stage: inspectionForm.stage,
        odometerKm: Number(inspectionForm.odometerKm),
        fuelOrBatteryPercent: Number(inspectionForm.fuelOrBatteryPercent),
        conditionNotes: inspectionForm.conditionNotes,
        damageDetected: inspectionForm.damageDetected,
        lateReturnHours: inspectionForm.stage === 'return' ? Number(inspectionForm.lateReturnHours) : 0,
        damageFeePaise: inspectionForm.stage === 'return' ? rupeesToPaise(inspectionForm.damageFeeRupees) : 0,
      });
      setNotice(`${inspectionForm.stage === 'pickup' ? 'Pickup handover' : 'Return inspection'} recorded.`);
      setInspectionTarget(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inspection failed.');
    }
  }

  async function handleDepositRelease(e: FormEvent) {
    e.preventDefault();
    if (!depositTarget) return;
    setError('');
    try {
      await api.releaseDeposit(depositTarget.id, {
        deductAmountPaise: rupeesToPaise(depositDeductRupees),
        reason: depositReason,
      });
      setNotice('Security deposit settlement recorded in ledger.');
      setDepositTarget(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to settle deposit.');
    }
  }

  async function handlePartialRefund(e: FormEvent) {
    e.preventDefault();
    if (!refundTarget) return;
    setError('');
    try {
      const res = await api.issuePartialRefund(refundTarget.id, {
        amountPaise: rupeesToPaise(refundAmountRupees),
        reason: refundReason,
      });
      setNotice(`Refund recorded with credit note ${res.creditNote.invoiceNumber}.`);
      setRefundTarget(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to issue refund.');
    }
  }

  async function handleReviewKyc(docId: string, decision: 'approved' | 'rejected') {
    setError('');
    try {
      await api.reviewDealerKyc(docId, decision, decision === 'approved' ? 'Verified by dealer' : 'Document unclear or expired');
      setNotice(`Customer document marked ${decision}.`);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to review KYC.');
    }
  }

  async function handleDownloadKyc(docId: string) {
    const token = getAuthToken();
    if (!token) return;
    const res = await fetch(apiUrl(`/api/documents/customer/${encodeURIComponent(docId)}/file`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      setError('Unable to access document file.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kyc-${docId}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function handleAddStaff(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api.createDealerStaff(staffForm);
      setStaffForm({
        name: '',
        email: '',
        password: '',
        role: 'DEALER_STAFF',
        phone: '',
        permissions: [...DEFAULT_ROLE_PERMISSIONS.DEALER_STAFF],
      });
      setNotice('Staff member created with configured permissions.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add staff member.');
    }
  }

  async function handleToggleStaffPerm(member: UserProfile, perm: DealerPermission) {
    const next = member.permissions.includes(perm)
      ? member.permissions.filter((p) => p !== perm)
      : [...member.permissions, perm];
    try {
      await api.updateDealerStaff(member.id, { permissions: next });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update permission.');
    }
  }

  async function handleToggleStaffSuspended(member: UserProfile) {
    try {
      await api.updateDealerStaff(member.id, { suspended: !member.suspended });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update staff status.');
    }
  }

  async function handleReplyTicket(ticketId: string, status?: SupportTicket['status']) {
    const msg = replyDrafts[ticketId]?.trim();
    if (!msg) return;
    try {
      const res = await api.replySupportTicket(ticketId, msg, status);
      setTickets((prev) => prev.map((t) => (t.id === ticketId ? res.ticket : t)));
      setReplyDrafts((prev) => ({ ...prev, [ticketId]: '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reply.');
    }
  }

  async function handleSaveDealerProfile(e: FormEvent) {
    e.preventDefault();
    setProfileMsg('');
    try {
      await api.updateDealerProfile(profileForm);
      setProfileMsg('Dealer details saved.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update dealer profile.');
    }
  }

  async function handleCreateOffer(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.createDealerOffer({
        title: offerForm.title,
        badgeText: offerForm.badgeText || 'OFFER',
        promoCode: offerForm.promoCode,
        cityId: offerForm.cityId === 'all' ? null : offerForm.cityId,
        active: true,
      });
      setOfferForm({ title: '', badgeText: 'HOT DEAL', promoCode: '', cityId: 'all' });
      setNotice('Offer announcement published to the top marquee bar.');
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish offer.');
    }
  }

  async function handleToggleOffer(offer: DealerOffer) {
    setError('');
    try {
      await api.updateDealerOffer(offer.id, { active: !offer.active });
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update offer.');
    }
  }

  async function handleDeleteOffer(offerId: string) {
    setError('');
    try {
      await api.deleteDealerOffer(offerId);
      setNotice('Offer announcement removed.');
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete offer.');
    }
  }

  const navItems: Array<{ id: DealerSection; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'fleet', label: 'Fleet', icon: Car },
    { id: 'availability', label: 'Calendar', icon: Calendar },
    { id: 'bookings', label: 'Bookings', icon: ClipboardList },
    { id: 'customers', label: 'Customers', icon: Users },
    ...(hasPerm('verify_customers') ? [{ id: 'kyc' as DealerSection, label: 'KYC Review', icon: FileCheck2 }] : []),
    ...(hasPerm('manage_staff') ? [{ id: 'staff' as DealerSection, label: 'Staff', icon: Users }] : []),
    ...(hasPerm('handle_support') ? [{ id: 'support' as DealerSection, label: 'Support', icon: LifeBuoy }] : []),
    ...(hasPerm('view_finance') ? [{ id: 'finance' as DealerSection, label: 'Finance', icon: IndianRupee }] : []),
    { id: 'offers', label: 'Offers', icon: Megaphone },
    { id: 'profile', label: 'Profile', icon: Building2 },
  ];

  const stInfo = dealer ? dealerStatusLabel(dealer.status) : null;

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{dealer?.name || 'Dealer Portal'}</span>
            {stInfo && (
              <>
                <span aria-hidden="true">·</span>
                <span className={`font-medium ${stInfo.colorClass}`}>{stInfo.text}</span>
              </>
            )}
            {dealer && (
              <>
                <span aria-hidden="true">·</span>
                <span>{dealer.verified ? 'KYC verified' : 'Verification pending'}</span>
              </>
            )}
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            Dealer dashboard
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {assignedCities.length > 0 && (
            <select
              value={selectedCityId}
              onChange={(e) => setSelectedCityId(e.target.value)}
              aria-label="Filter dashboard by assigned city"
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800"
            >
              <option value="all">All assigned cities ({assignedCities.length})</option>
              {assignedCities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.stateCode})
                </option>
              ))}
            </select>
          )}
          {hasPerm('manage_fleet') && assignedCities.length > 0 && (
            <button
              type="button"
              onClick={() => setVehModalOpen(true)}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add vehicle
            </button>
          )}
        </div>
      </div>

      {dealer && dealer.status !== 'approved' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Your dealer account is currently <strong>{dealer.status}</strong>. Once approved and assigned to one or more Indian cities by Super Admin, you can list vehicles and receive bookings.
        </div>
      )}

      {overview && (overview.complianceSuspendedVehicles > 0 || overview.expiringDocsCount > 0) && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Compliance alert: <strong>{overview.complianceSuspendedVehicles}</strong> suspended (expired docs) ·{' '}
            <strong>{overview.expiringDocsCount}</strong> document(s) expiring within 30 days. Review in Fleet.
          </span>
        </div>
      )}

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}
      {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

      <div className="grid items-start gap-6 lg:grid-cols-12">
        <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 lg:col-span-2 lg:flex-col">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex min-h-[38px] items-center gap-2 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors ${
                  section === item.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-6 lg:col-span-10">
          {overview && (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Assigned cities</p>
                <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{overview.assignedCitiesCount}</p>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">{overview.totalVehicles} vehicles</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Gross rental</p>
                <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{formatINRFromPaise(overview.grossRentalPaise)}</p>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">{overview.totalBookings} bookings</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Net earnings</p>
                <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{formatINRFromPaise(overview.netEarningsPaise)}</p>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">Commission {formatINRFromPaise(overview.commissionPaise)}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Deposits held</p>
                <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{formatINRFromPaise(overview.depositsHeldPaise)}</p>
                <p className="mt-1 text-xs text-slate-600">Refundable</p>
              </div>
            </div>
          )}

          {loading && !overview && <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />}

          {section === 'overview' && overview && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 className="text-base font-semibold text-slate-900">Assigned city breakdown</h2>
              </div>
              {overview.cityBreakdown.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-slate-500">No cities are currently assigned to your dealer account.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-100 bg-slate-50/70 text-xs text-slate-500">
                      <tr>
                        <th className="px-5 py-3">City</th>
                        <th className="px-5 py-3 text-right">Fleet</th>
                        <th className="px-5 py-3 text-right">Available</th>
                        <th className="px-5 py-3 text-right">Bookings</th>
                        <th className="px-5 py-3 text-right">Net earnings</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {overview.cityBreakdown.map((c) => (
                        <tr key={c.cityId}>
                          <td className="px-5 py-3 font-medium text-slate-900">{c.cityName}, {c.state}</td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums">{c.vehicleCount}</td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums">{c.availableCount}</td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums">{c.bookingCount}</td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums">{formatINRFromPaise(c.netEarningsPaise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {section === 'fleet' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 className="text-base font-semibold text-slate-900">City-wise fleet & compliance ({vehicles.length})</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 bg-slate-50/70 text-xs text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Vehicle</th>
                      <th className="px-5 py-3">City</th>
                      <th className="px-5 py-3">Compliance</th>
                      <th className="px-5 py-3 text-right">Rate/day</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {vehicles.map((v) => (
                      <tr key={v.id}>
                        <td className="px-5 py-3">
                          <p className="font-medium text-slate-900">{v.year} {v.make} {v.model}</p>
                          <p className="font-mono text-xs text-slate-500">{v.registrationNumber} · {v.category}</p>
                        </td>
                        <td className="px-5 py-3 text-slate-700">{v.cityName}</td>
                        <td className="px-5 py-3 text-xs">
                          {v.complianceSuspended ? (
                            <span className="font-semibold text-rose-700">Auto-suspended (expired doc)</span>
                          ) : (v.expiringDocsCount || 0) > 0 ? (
                            <span className="font-medium text-amber-700">{v.expiringDocsCount} expiring soon</span>
                          ) : (
                            <span className="text-emerald-700">All valid</span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums">{formatINRFromPaise(v.dailyRatePaise)}</td>
                        <td className="px-5 py-3">
                          <select
                            value={v.status}
                            disabled={!hasPerm('manage_fleet')}
                            onChange={(e) => handleVehicleStatus(v.id, e.target.value as VehicleStatus)}
                            className={`h-8 rounded border border-slate-200 bg-white px-2 text-xs font-medium ${vehicleStatusLabel(v.status).colorClass}`}
                          >
                            <option value="available">Available</option>
                            <option value="rented">On trip</option>
                            <option value="maintenance">Maintenance</option>
                          </select>
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <button type="button" onClick={() => openComplianceModal(v)} className="mr-2 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                            Docs & Maint.
                          </button>
                          {isManager && (
                            <button type="button" onClick={() => handleDeleteVehicle(v.id)} className="inline-flex h-8 w-8 items-center justify-center rounded text-slate-500 hover:bg-rose-50 hover:text-rose-700">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'availability' && (
            <div className="space-y-4">
              <form onSubmit={handleBlockDates} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-5 sm:items-end">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600">Vehicle</label>
                  <select value={blockForm.vehicleId} onChange={(e) => setBlockForm({ ...blockForm, vehicleId: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>{v.make} {v.model} ({v.registrationNumber})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">From</label>
                  <input type="date" value={blockForm.startDate} onChange={(e) => setBlockForm({ ...blockForm, startDate: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-2.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">To</label>
                  <input type="date" value={blockForm.endDate} onChange={(e) => setBlockForm({ ...blockForm, endDate: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-2.5 text-sm" />
                </div>
                <button type="submit" className="h-10 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white">Block dates</button>
              </form>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-base font-semibold text-slate-900">Blocked maintenance windows</h2>
                <div className="mt-3 space-y-2 text-sm">
                  {vehicles.flatMap((v) => v.blockedDates.map((bd, i) => ({ v, bd, i }))).length === 0 ? (
                    <p className="text-slate-500">No blocked windows scheduled.</p>
                  ) : (
                    vehicles.flatMap((v) =>
                      v.blockedDates.map((bd, i) => (
                        <div key={`${v.id}-${i}`} className="flex flex-wrap justify-between border-b border-slate-100 py-2">
                          <span className="font-medium text-slate-900">{v.make} {v.model} ({v.registrationNumber})</span>
                          <span className="text-slate-600 tabular-nums">{formatISTDate(bd.startDate)} – {formatISTDate(bd.endDate)} · {bd.reason}</span>
                        </div>
                      ))
                    )
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'bookings' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 className="text-base font-semibold text-slate-900">Dealer bookings & handover ({bookings.length})</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 bg-slate-50/70 text-xs text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Ref</th>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Vehicle & City</th>
                      <th className="px-4 py-3">Dates</th>
                      <th className="px-4 py-3 text-right">Net INR</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Lifecycle</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bookings.length === 0 ? (
                      <tr><td colSpan={7} className="px-5 py-10 text-center text-slate-500">No bookings assigned to your dealer account yet.</td></tr>
                    ) : bookings.map((b) => (
                      <tr key={b.id}>
                        <td className="px-4 py-3 font-mono text-xs">{b.reference}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{b.customerName}</p>
                          <p className="text-xs text-slate-500">{b.customerPhone || b.customerEmail}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-slate-900">{b.vehicleTitle}</p>
                          <p className="text-xs text-slate-500">{b.cityName}</p>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">{formatISTDate(b.startDate)} – {formatISTDate(b.endDate)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINRFromPaise(b.commissionSnapshot.dealerNetRentalPaise)}</td>
                        <td className="px-4 py-3">
                          <select
                            value={b.status}
                            disabled={!hasPerm('manage_bookings')}
                            onChange={(e) => handleBookingStatus(b.id, e.target.value as BookingStatus)}
                            className={`h-8 rounded border border-slate-200 bg-white px-2 text-xs font-medium ${bookingStatusLabel(b.status).colorClass}`}
                          >
                            <option value="pending_payment">Pending payment</option>
                            <option value="confirmed">Confirmed</option>
                            <option value="active">Active</option>
                            <option value="completed">Completed</option>
                            <option value="cancelled">Cancelled</option>
                            <option value="no_show">No-show</option>
                          </select>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap text-xs">
                          {hasPerm('perform_handover') && (b.status === 'confirmed' || b.status === 'active') && (
                            <button
                              type="button"
                              onClick={() => {
                                setInspectionTarget(b);
                                setInspectionForm({
                                  stage: b.status === 'confirmed' ? 'pickup' : 'return',
                                  odometerKm: 15000,
                                  fuelOrBatteryPercent: 90,
                                  conditionNotes: 'Verified at hub bay.',
                                  damageDetected: false,
                                  lateReturnHours: 0,
                                  damageFeeRupees: 0,
                                });
                              }}
                              className="mr-1.5 rounded bg-blue-700 px-2 py-1 font-medium text-white"
                            >
                              {b.status === 'confirmed' ? 'Pickup' : 'Return'}
                            </button>
                          )}
                          {hasPerm('view_finance') && b.depositStatus === 'held' && (b.status === 'completed' || b.status === 'cancelled') && (
                            <button
                              type="button"
                              onClick={() => {
                                setDepositTarget(b);
                                setDepositDeductRupees(0);
                                setDepositReason('No deductions — full release');
                              }}
                              className="mr-1.5 rounded border border-slate-200 px-2 py-1 font-medium text-slate-700"
                            >
                              Deposit
                            </button>
                          )}
                          {hasPerm('view_finance') && b.paymentStatus === 'paid' && (
                            <button
                              type="button"
                              onClick={() => {
                                setRefundTarget(b);
                                setRefundAmountRupees(500);
                              }}
                              className="rounded border border-amber-200 px-2 py-1 font-medium text-amber-800"
                            >
                              Refund
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'customers' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">Your customers ({customers.length})</h2></div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 bg-slate-50/70 text-xs text-slate-500">
                    <tr><th className="px-5 py-3">Name</th><th className="px-5 py-3">Contact</th><th className="px-5 py-3">KYC / OTP</th><th className="px-5 py-3 text-right">Trips</th><th className="px-5 py-3 text-right">Spend</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {customers.length === 0 ? (
                      <tr><td colSpan={5} className="px-5 py-10 text-center text-slate-500">Customers appear here after booking your vehicles.</td></tr>
                    ) : customers.map((c) => (
                      <tr key={c.id}>
                        <td className="px-5 py-3 font-medium text-slate-900">{c.name}</td>
                        <td className="px-5 py-3 text-xs text-slate-600">{c.email} · {c.phone || '—'}</td>
                        <td className="px-5 py-3 text-xs capitalize">{c.kycStatus} · {c.phoneVerified ? 'OTP ok' : 'No OTP'}</td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums">{c.bookingsCount}</td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums">{formatINRFromPaise(c.totalSpentPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'kyc' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">Customer KYC & DL verification ({kycDocs.length})</h2></div>
              <div className="divide-y divide-slate-100 text-xs">
                {kycDocs.length === 0 ? (
                  <p className="px-5 py-10 text-center text-sm text-slate-500">No customer documents pending review.</p>
                ) : kycDocs.map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {d.userName || d.userId} · {d.docType.replace(/_/g, ' ').toUpperCase()} ({d.documentNumberMasked})
                      </p>
                      <p className="text-slate-500">
                        {d.expiryDate ? `Valid till ${d.expiryDate} · ` : ''}Status: <strong className="capitalize">{d.status}</strong> · {formatISTDateTime(d.uploadedAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => handleDownloadKyc(d.id)} className="rounded border border-slate-200 px-2.5 py-1 font-medium text-blue-700">Download</button>
                      <button type="button" onClick={() => handleReviewKyc(d.id, 'approved')} className="rounded bg-emerald-700 px-2.5 py-1 font-medium text-white">Approve</button>
                      <button type="button" onClick={() => handleReviewKyc(d.id, 'rejected')} className="rounded border border-rose-200 px-2.5 py-1 font-medium text-rose-700">Reject</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === 'staff' && (
            <div className="space-y-4">
              {hasPerm('manage_staff') && (
                <form onSubmit={handleAddStaff} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                    <input required placeholder="Full name" value={staffForm.name} onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })} className="h-10 rounded-lg border border-slate-200 px-3 text-sm" />
                    <input required type="email" placeholder="Staff email" value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} className="h-10 rounded-lg border border-slate-200 px-3 text-sm" />
                    <PasswordInput required minLength={8} placeholder="Password (8+)" value={staffForm.password} onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })} className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                    <select
                      value={staffForm.role}
                      onChange={(e) => {
                        const r = e.target.value as 'DEALER_ADMIN' | 'DEALER_STAFF';
                        setStaffForm({ ...staffForm, role: r, permissions: [...DEFAULT_ROLE_PERMISSIONS[r]] });
                      }}
                      className="h-10 rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
                    >
                      <option value="DEALER_STAFF">Dealer Staff</option>
                      <option value="DEALER_ADMIN">Dealer Admin</option>
                    </select>
                    <button type="submit" className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white">Add staff</button>
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {ALL_DEALER_PERMISSIONS.map((perm) => (
                      <label key={perm} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={staffForm.permissions.includes(perm)}
                          onChange={() =>
                            setStaffForm((prev) => ({
                              ...prev,
                              permissions: prev.permissions.includes(perm)
                                ? prev.permissions.filter((p) => p !== perm)
                                : [...prev.permissions, perm],
                            }))
                          }
                          className="accent-blue-700"
                        />
                        <span>{perm.replace(/_/g, ' ')}</span>
                      </label>
                    ))}
                  </div>
                </form>
              )}
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">Team members & permissions ({staff.length})</h2></div>
                <div className="divide-y divide-slate-100 text-xs">
                  {staff.map((m) => (
                    <div key={m.id} className="space-y-2 px-5 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{m.name} {m.suspended && <span className="ml-1 text-xs text-rose-700">(Suspended)</span>}</p>
                          <p className="text-slate-500">{m.email} · <span className="font-mono">{m.role}</span></p>
                        </div>
                        {m.role !== 'DEALER_OWNER' && hasPerm('manage_staff') && (
                          <button type="button" onClick={() => handleToggleStaffSuspended(m)} className={`rounded border px-3 py-1 font-medium ${m.suspended ? 'border-emerald-200 text-emerald-700' : 'border-rose-200 text-rose-700'}`}>
                            {m.suspended ? 'Reactivate' : 'Suspend'}
                          </button>
                        )}
                      </div>
                      {m.role !== 'DEALER_OWNER' && (
                        <div className="flex flex-wrap gap-3">
                          {ALL_DEALER_PERMISSIONS.map((perm) => (
                            <label key={perm} className="flex items-center gap-1.5 text-slate-600">
                              <input
                                type="checkbox"
                                disabled={!hasPerm('manage_staff')}
                                checked={m.permissions.includes(perm)}
                                onChange={() => handleToggleStaffPerm(m, perm)}
                                className="accent-blue-700"
                              />
                              <span>{perm.replace(/_/g, ' ')}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {section === 'support' && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-semibold text-slate-900">Assigned customer tickets ({tickets.length})</h2>
              {tickets.length === 0 ? (
                <p className="text-sm text-slate-500">No support tickets assigned to your dealership.</p>
              ) : tickets.map((t) => (
                <div key={t.id} className="space-y-2 rounded-lg border border-slate-200 p-4 text-xs">
                  <div className="flex justify-between">
                    <span className="font-semibold text-slate-900"><span className="font-mono text-blue-700">{t.reference}</span> · {t.subject} ({t.userName})</span>
                    <span className={`font-semibold uppercase ${t.priority === 'emergency' ? 'text-rose-700' : 'text-slate-600'}`}>{t.priority} · {t.status}</span>
                  </div>
                  {(t.messages || []).map((m) => (
                    <div key={m.id} className="rounded bg-slate-50 p-2">
                      <strong>{m.senderName}:</strong> {m.message}
                    </div>
                  ))}
                  <div className="flex gap-2">
                    <input value={replyDrafts[t.id] || ''} onChange={(e) => setReplyDrafts({ ...replyDrafts, [t.id]: e.target.value })} placeholder="Reply to customer..." className="h-9 flex-1 rounded border border-slate-200 px-3" />
                    <button type="button" onClick={() => handleReplyTicket(t.id, 'in_progress')} className="h-9 rounded bg-slate-900 px-3 font-medium text-white">Reply</button>
                    <button type="button" onClick={() => handleReplyTicket(t.id, 'resolved')} className="h-9 rounded bg-emerald-700 px-3 font-medium text-white">Resolve</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {section === 'finance' && (
            <div className="space-y-4">
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">Settlements ({settlements.length})</h2></div>
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50/70 text-xs text-slate-500"><tr><th className="px-5 py-2.5">Period</th><th className="px-5 py-2.5 text-right">Gross</th><th className="px-5 py-2.5 text-right">Commission</th><th className="px-5 py-2.5 text-right">Net payable</th><th className="px-5 py-2.5">Status</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {settlements.length === 0 ? <tr><td colSpan={5} className="px-5 py-8 text-center text-slate-500">No settlement batches generated yet.</td></tr> : settlements.map((s) => (
                      <tr key={s.id}><td className="px-5 py-3">{s.periodLabel}</td><td className="px-5 py-3 text-right font-mono tabular-nums">{formatINRFromPaise(s.grossRentalPaise)}</td><td className="px-5 py-3 text-right font-mono tabular-nums">{formatINRFromPaise(s.commissionPaise)}</td><td className="px-5 py-3 text-right font-mono font-semibold tabular-nums">{formatINRFromPaise(s.netPayablePaise)}</td><td className="px-5 py-3 capitalize">{s.status}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">Payment transactions ({transactions.length})</h3>
                  <div className="mt-3 space-y-2 text-xs">
                    {transactions.length === 0 ? <p className="text-slate-500">No payments yet.</p> : transactions.map((t) => (
                      <div key={t.id} className="flex justify-between border-b border-slate-100 pb-2">
                        <span>{t.bookingReference} · {t.method.toUpperCase()}</span>
                        <span className="font-mono tabular-nums">{formatINRFromPaise(t.amountPaise)} · <span className={paymentStatusLabel(t.status === 'captured' ? 'paid' : 'order_created').colorClass}>{t.status}</span></span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">Refunds & Disputes ({refunds.length} / {disputes.length})</h3>
                  <div className="mt-3 space-y-2 text-xs">
                    {refunds.length === 0 && disputes.length === 0 ? <p className="text-slate-500">No refunds or disputes.</p> : (
                      <>
                        {refunds.map((r) => (
                          <div key={r.id} className="flex justify-between border-b border-slate-100 pb-2">
                            <span>Refund {r.bookingReference} ({r.type})</span>
                            <span className="font-mono tabular-nums">{formatINRFromPaise(r.amountPaise)}</span>
                          </div>
                        ))}
                        {disputes.map((d) => (
                          <div key={d.id} className="flex justify-between border-b border-rose-100 pb-2 text-rose-700">
                            <span>Dispute {d.bookingReference} · {d.status}</span>
                            <span className="font-mono tabular-nums">{formatINRFromPaise(d.amountPaise)}</span>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">GST Invoices & Credit Notes ({invoices.length})</h3>
                  <div className="mt-3 max-h-60 space-y-2 overflow-auto text-xs">
                    {invoices.length === 0 ? <p className="text-slate-500">No invoices yet.</p> : invoices.map((inv) => (
                      <div key={inv.id} className="flex justify-between border-b border-slate-100 pb-2">
                        <span><strong className="font-mono">{inv.invoiceNumber}</strong> · {inv.type}</span>
                        <span className="font-mono tabular-nums">{formatINRFromPaise(inv.totalAmountPaise)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">Immutable ledger ({ledger.length})</h3>
                  <div className="mt-3 max-h-60 space-y-2 overflow-auto text-xs">
                    {ledger.length === 0 ? <p className="text-slate-500">No ledger entries yet.</p> : ledger.map((le) => (
                      <div key={le.id} className="flex justify-between border-b border-slate-100 pb-2">
                        <span>{le.entryType.replace(/_/g, ' ')} ({le.direction})</span>
                        <span className="font-mono tabular-nums">{formatINRFromPaise(le.amountPaise)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'offers' && (
            <div className="space-y-6">
              {hasPerm('manage_fleet') && (
                <form onSubmit={handleCreateOffer} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">Publish Offer Announcement</h2>
                    <p className="text-xs text-slate-500">
                      Active offers scroll right-to-left in the top header announcement bar for visitors and customers.
                    </p>
                  </div>
                  <div className="grid gap-3 text-sm sm:grid-cols-3">
                    <div>
                      <label className="text-xs font-medium text-slate-600">Badge tag</label>
                      <input
                        maxLength={20}
                        value={offerForm.badgeText}
                        onChange={(e) => setOfferForm({ ...offerForm, badgeText: e.target.value.toUpperCase() })}
                        placeholder="HOT DEAL"
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-xs font-semibold uppercase"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-600">Promo code (optional)</label>
                      <input
                        maxLength={24}
                        value={offerForm.promoCode}
                        onChange={(e) => setOfferForm({ ...offerForm, promoCode: e.target.value.toUpperCase() })}
                        placeholder="INDIA500"
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs uppercase"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-600">Target hub</label>
                      <select
                        value={offerForm.cityId}
                        onChange={(e) => setOfferForm({ ...offerForm, cityId: e.target.value })}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs"
                      >
                        <option value="all">All assigned hubs</option>
                        {assignedCities.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}, {c.stateCode}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="text-xs font-medium text-slate-600">Announcement message</label>
                      <input
                        required
                        minLength={4}
                        maxLength={160}
                        value={offerForm.title}
                        onChange={(e) => setOfferForm({ ...offerForm, title: e.target.value })}
                        placeholder="e.g. Weekend SUV Special: ₹500 OFF on 3+ day bookings with free airport pickup"
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    <Megaphone className="h-4 w-4" aria-hidden="true" />
                    Publish to Announcement Bar
                  </button>
                </form>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <h3 className="text-sm font-semibold text-slate-900">Your Dealership Offers ({offers.length})</h3>
                <div className="mt-4 space-y-3">
                  {offers.length === 0 ? (
                    <p className="text-sm text-slate-500">No offer announcements published yet.</p>
                  ) : (
                    offers.map((offer) => (
                      <div
                        key={offer.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded bg-slate-950 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-400">
                              {offer.badgeText}
                            </span>
                            {offer.promoCode && (
                              <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800">
                                {offer.promoCode}
                              </span>
                            )}
                            <span className="text-xs text-slate-500">
                              {offer.cityName ? offer.cityName : 'All assigned hubs'}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                offer.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {offer.active ? 'Live in Top Bar' : 'Paused'}
                            </span>
                          </div>
                          <p className="text-sm font-medium text-slate-900">{offer.title}</p>
                        </div>
                        {hasPerm('manage_fleet') && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleOffer(offer)}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              {offer.active ? 'Pause' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteOffer(offer.id)}
                              aria-label="Delete offer"
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'profile' && dealer && (
            <form onSubmit={handleSaveDealerProfile} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-semibold text-slate-900">Dealer account, tax & payout details</h2>
              {profileMsg && <p className="text-sm text-emerald-700">{profileMsg}</p>}
              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <div><span className="text-xs text-slate-500">Legal entity</span><p className="font-medium">{dealer.legalName}</p></div>
                <div><span className="text-xs text-slate-500">GSTIN / PAN (encrypted at rest)</span><p className="font-mono">{dealer.gstin || '—'} · {dealer.pan || '—'}</p></div>
                <div>
                  <label className="text-xs text-slate-500">Support phone (+91)</label>
                  <input value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Bank payout summary</label>
                  <input value={profileForm.bankAccountSummary} onChange={(e) => setProfileForm({ ...profileForm, bankAccountSummary: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                </div>
                <div>
                  <label className="text-xs text-slate-500">IFSC code</label>
                  <input value={profileForm.bankIfsc} onChange={(e) => setProfileForm({ ...profileForm, bankIfsc: e.target.value.toUpperCase() })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase" />
                </div>
                <div>
                  <label className="text-xs text-slate-500">PIN code</label>
                  <input maxLength={6} value={profileForm.pincode} onChange={(e) => setProfileForm({ ...profileForm, pincode: e.target.value.replace(/\D/g, '') })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm" />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-xs text-slate-500">Registered address</label>
                  <input value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                </div>
              </div>
              {isManager && <button type="submit" className="h-10 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white">Save dealer profile</button>}
            </form>
          )}
        </div>
      </div>

      {/* Add Vehicle Modal */}
      {vehModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleAddVehicle} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-semibold text-slate-900">Add vehicle to assigned city</h2>
              <button type="button" onClick={() => setVehModalOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <input required placeholder="Make (e.g. Tata)" value={vehForm.make} onChange={(e) => setVehForm({ ...vehForm, make: e.target.value })} className="h-10 rounded-lg border border-slate-200 px-3" />
              <input required placeholder="Model (e.g. Nexon EV)" value={vehForm.model} onChange={(e) => setVehForm({ ...vehForm, model: e.target.value })} className="h-10 rounded-lg border border-slate-200 px-3" />
              <select value={vehForm.cityId} onChange={(e) => setVehForm({ ...vehForm, cityId: e.target.value })} className="h-10 rounded-lg border border-slate-200 bg-white px-3">
                {assignedCities.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.stateCode})</option>)}
              </select>
              <select value={vehForm.category} onChange={(e) => setVehForm({ ...vehForm, category: e.target.value as VehicleCategory })} className="h-10 rounded-lg border border-slate-200 bg-white px-3">
                <option value="Hatchback">Hatchback</option><option value="Sedan">Sedan</option><option value="SUV">SUV</option><option value="MUV">MUV</option><option value="EV">EV</option><option value="Luxury">Luxury</option>
              </select>
              <div><label className="text-[11px] text-slate-500">Daily rate (₹)</label><input type="number" min={500} required value={vehForm.dailyRateRupees} onChange={(e) => setVehForm({ ...vehForm, dailyRateRupees: Number(e.target.value) })} className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono" /></div>
              <div><label className="text-[11px] text-slate-500">Security deposit (₹)</label><input type="number" min={0} required value={vehForm.depositRupees} onChange={(e) => setVehForm({ ...vehForm, depositRupees: Number(e.target.value) })} className="h-10 w-full rounded-lg border border-slate-200 px-3 font-mono" /></div>
              <input required placeholder="Reg No (KL-07-CZ-1234)" value={vehForm.registrationNumber} onChange={(e) => setVehForm({ ...vehForm, registrationNumber: e.target.value.toUpperCase() })} className="h-10 rounded-lg border border-slate-200 px-3 font-mono uppercase" />
              <input placeholder="Efficiency (21.5 km/l)" value={vehForm.efficiencyLabel} onChange={(e) => setVehForm({ ...vehForm, efficiencyLabel: e.target.value })} className="h-10 rounded-lg border border-slate-200 px-3" />
              <input placeholder="Pickup hub bay" value={vehForm.pickupLocation} onChange={(e) => setVehForm({ ...vehForm, pickupLocation: e.target.value })} className="col-span-2 h-10 rounded-lg border border-slate-200 px-3" />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setVehModalOpen(false)} className="h-10 rounded-lg border border-slate-200 px-4 text-sm">Cancel</button>
              <button type="submit" className="h-10 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white">Add vehicle</button>
            </div>
          </form>
        </div>
      )}

      {/* Vehicle Compliance & Maintenance Modal */}
      {complianceVehicle && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{complianceVehicle.make} {complianceVehicle.model} — Compliance & Maintenance</h2>
                <p className="font-mono text-xs text-slate-500">{complianceVehicle.registrationNumber}</p>
              </div>
              <button type="button" onClick={() => setComplianceVehicle(null)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>

            <div className="space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-slate-900">Mandatory vehicle documents</h3>
              {(complianceVehicle.documents || []).map((doc) => (
                <div key={doc.id} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <div>
                    <span className="font-semibold uppercase text-slate-900">{doc.docType}</span> · <span className="font-mono">{doc.documentNumber}</span>
                    <span className="ml-2 text-slate-500">Expires {doc.expiryDate}</span>
                  </div>
                  <span className={`font-semibold uppercase ${doc.status === 'expired' ? 'text-rose-700' : doc.status === 'expiring_soon' ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {doc.status.replace('_', ' ')}
                  </span>
                </div>
              ))}
            </div>

            <form onSubmit={handleSaveVehicleDoc} className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 p-4 text-xs">
              <select value={docForm.docType} onChange={(e) => setDocForm({ ...docForm, docType: e.target.value as VehicleDocType })} className="h-9 rounded border border-slate-200 bg-white px-2">
                <option value="rc">RC</option><option value="insurance">Insurance</option><option value="puc">PUC</option><option value="fitness">Fitness</option><option value="permit">Rental Permit</option>
              </select>
              <input required placeholder="Document number" value={docForm.documentNumber} onChange={(e) => setDocForm({ ...docForm, documentNumber: e.target.value.toUpperCase() })} className="h-9 rounded border border-slate-200 px-2 font-mono uppercase" />
              <input type="date" required value={docForm.expiryDate} onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })} className="h-9 rounded border border-slate-200 px-2" />
              <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={handleComplianceFile} className="text-[11px]" />
              <button type="submit" className="col-span-2 h-9 rounded bg-blue-700 font-semibold text-white">Update compliance document</button>
            </form>

            <form onSubmit={handleAddMaintenance} className="space-y-2 rounded-xl border border-slate-200 p-4 text-xs">
              <h3 className="text-sm font-semibold text-slate-900">Add inspection / maintenance record</h3>
              <div className="grid grid-cols-3 gap-2">
                <select value={maintForm.type} onChange={(e) => setMaintForm({ ...maintForm, type: e.target.value as VehicleMaintenanceLog['type'] })} className="h-9 rounded border border-slate-200 bg-white px-2">
                  <option value="inspection">Inspection</option><option value="service">Service</option><option value="repair">Repair</option><option value="cleaning">Cleaning</option><option value="tyre_brake">Tyre/Brake</option>
                </select>
                <input type="number" placeholder="Odometer km" value={maintForm.odometerKm} onChange={(e) => setMaintForm({ ...maintForm, odometerKm: Number(e.target.value) })} className="h-9 rounded border border-slate-200 px-2 font-mono" />
                <input type="number" placeholder="Cost (₹)" value={maintForm.costRupees} onChange={(e) => setMaintForm({ ...maintForm, costRupees: Number(e.target.value) })} className="h-9 rounded border border-slate-200 px-2 font-mono" />
              </div>
              <input required placeholder="Summary of work done" value={maintForm.summary} onChange={(e) => setMaintForm({ ...maintForm, summary: e.target.value })} className="h-9 w-full rounded border border-slate-200 px-2" />
              <button type="submit" className="h-9 w-full rounded bg-slate-900 font-medium text-white">Log maintenance</button>
              {maintLogs.length > 0 && (
                <div className="mt-2 space-y-1 pt-2 border-t border-slate-100">
                  {maintLogs.map((l) => (
                    <div key={l.id} className="flex justify-between">
                      <span><strong className="uppercase">{l.type}</strong> · {l.summary} ({l.odometerKm} km)</span>
                      <span className="font-mono">{formatINRFromPaise(l.costPaise)}</span>
                    </div>
                  ))}
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Handover / Return Inspection Modal */}
      {inspectionTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleSubmitInspection} className="w-full max-w-md rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl space-y-3 text-sm">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{inspectionForm.stage === 'pickup' ? 'Pickup handover' : 'Return inspection'}</h2>
                <p className="text-xs text-slate-500">{inspectionTarget.reference} · {inspectionTarget.vehicleTitle}</p>
              </div>
              <button type="button" onClick={() => setInspectionTarget(null)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"><X className="h-5 w-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="text-xs text-slate-500">Odometer (km)</label><input type="number" required value={inspectionForm.odometerKm} onChange={(e) => setInspectionForm({ ...inspectionForm, odometerKm: Number(e.target.value) })} className="mt-1 h-10 w-full rounded border border-slate-200 px-3 font-mono" /></div>
              <div><label className="text-xs text-slate-500">Fuel / Battery (%)</label><input type="number" min={0} max={100} required value={inspectionForm.fuelOrBatteryPercent} onChange={(e) => setInspectionForm({ ...inspectionForm, fuelOrBatteryPercent: Number(e.target.value) })} className="mt-1 h-10 w-full rounded border border-slate-200 px-3 font-mono" /></div>
            </div>
            {inspectionForm.stage === 'return' && (
              <div className="grid grid-cols-2 gap-3">
                <div><label className="text-xs text-slate-500">Late return (hours)</label><input type="number" min={0} value={inspectionForm.lateReturnHours} onChange={(e) => setInspectionForm({ ...inspectionForm, lateReturnHours: Number(e.target.value) })} className="mt-1 h-10 w-full rounded border border-slate-200 px-3 font-mono" /></div>
                <div><label className="text-xs text-slate-500">Damage fee (₹)</label><input type="number" min={0} value={inspectionForm.damageFeeRupees} onChange={(e) => setInspectionForm({ ...inspectionForm, damageFeeRupees: Number(e.target.value) })} className="mt-1 h-10 w-full rounded border border-slate-200 px-3 font-mono" /></div>
              </div>
            )}
            <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={inspectionForm.damageDetected} onChange={(e) => setInspectionForm({ ...inspectionForm, damageDetected: e.target.checked })} /> New damage detected</label>
            <textarea rows={2} value={inspectionForm.conditionNotes} onChange={(e) => setInspectionForm({ ...inspectionForm, conditionNotes: e.target.value })} placeholder="Condition notes..." className="w-full rounded border border-slate-200 p-2.5 text-sm" />
            <button type="submit" className="h-10 w-full rounded-lg bg-blue-700 font-semibold text-white">Record {inspectionForm.stage}</button>
          </form>
        </div>
      )}

      {/* Deposit Release Modal */}
      {depositTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleDepositRelease} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-3 text-sm">
            <h2 className="text-lg font-semibold text-slate-900">Settle security deposit</h2>
            <p className="text-xs text-slate-500">Held deposit: {formatINRFromPaise(depositTarget.priceSnapshot.securityDepositPaise)}</p>
            <div><label className="text-xs text-slate-500">Deduction amount (₹)</label><input type="number" min={0} max={depositTarget.priceSnapshot.securityDepositPaise / 100} value={depositDeductRupees} onChange={(e) => setDepositDeductRupees(Number(e.target.value))} className="mt-1 h-10 w-full rounded border border-slate-200 px-3 font-mono" /></div>
            <input required value={depositReason} onChange={(e) => setDepositReason(e.target.value)} className="h-10 w-full rounded border border-slate-200 px-3" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDepositTarget(null)} className="h-9 rounded border border-slate-200 px-4">Cancel</button>
              <button type="submit" className="h-9 rounded bg-slate-900 px-4 font-semibold text-white">Confirm settlement</button>
            </div>
          </form>
        </div>
      )}

      {/* Partial Refund Modal */}
      {refundTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handlePartialRefund} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-3 text-sm">
            <h2 className="text-lg font-semibold text-slate-900">Issue refund & credit note</h2>
            <p className="text-xs text-slate-500">{refundTarget.reference} · Paid {formatINRFromPaise(refundTarget.priceSnapshot.totalPayablePaise)}</p>
            <div><label className="text-xs text-slate-500">Refund amount (₹)</label><input type="number" min={1} value={refundAmountRupees} onChange={(e) => setRefundAmountRupees(Number(e.target.value))} className="mt-1 h-10 w-full rounded border border-slate-200 px-3 font-mono" /></div>
            <input required value={refundReason} onChange={(e) => setRefundReason(e.target.value)} className="h-10 w-full rounded border border-slate-200 px-3" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRefundTarget(null)} className="h-9 rounded border border-slate-200 px-4">Cancel</button>
              <button type="submit" className="h-9 rounded bg-blue-700 px-4 font-semibold text-white">Issue refund</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
