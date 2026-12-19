import { useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  ClipboardList,
  DatabaseBackup,
  FileCheck2,
  GitBranch,
  History,
  IndianRupee,
  LayoutDashboard,
  LifeBuoy,
  MapPin,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import {
  INDIAN_STATES,
  type AuditLogEntry,
  type AuthStateResponse,
  type Booking,
  type BookingIncident,
  type CityDealerAssignment,
  type CityHub,
  type CustomerDocument,
  type Dealer,
  type DealerStatus,
  type DisputeRecord,
  type InvoiceRecord,
  type LedgerEntry,
  type PlatformSettings,
  type RefundRecord,
  type SettlementRecord,
  type StatePolicy,
  type SuperAdminOverview,
  type SupportTicket,
  type TaxRule,
  type UserProfile,
  type Vehicle,
  type VehicleCategory,
} from '../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  bookingStatusLabel,
  dealerStatusLabel,
  formatBps,
  formatINRFromPaise,
  formatISTDateTime,
  rupeesToPaise,
} from '../lib/format.ts';

interface SuperAdminScreenProps {
  currentUser: UserProfile | null;
  authState: AuthStateResponse;
  onRequireAdminAuth: () => void;
  onDataChanged: () => Promise<void>;
  onAuthStateChange?: () => Promise<void>;
}

type AdminTab =
  | 'overview'
  | 'cities'
  | 'dealers'
  | 'assignments'
  | 'compliance'
  | 'finance'
  | 'bookings'
  | 'support'
  | 'policies'
  | 'audit';

export function SuperAdminScreen({
  currentUser,
  authState,
  onRequireAdminAuth,
  onDataChanged,
  onAuthStateChange,
}: SuperAdminScreenProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [publicPreview, setPublicPreview] = useState<Awaited<ReturnType<typeof api.getPublicAdminPreview>> | null>(null);
  const [publicPreviewLoading, setPublicPreviewLoading] = useState(false);
  const [overview, setOverview] = useState<SuperAdminOverview | null>(null);
  const [cities, setCities] = useState<CityHub[]>([]);
  const [dealers, setDealers] = useState<Dealer[]>([]);
  const [assignments, setAssignments] = useState<CityDealerAssignment[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [kycDocs, setKycDocs] = useState<CustomerDocument[]>([]);
  const [complianceVehicles, setComplianceVehicles] = useState<Vehicle[]>([]);
  const [incidents, setIncidents] = useState<BookingIncident[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [policies, setPolicies] = useState<StatePolicy[]>([]);
  const [taxRules, setTaxRules] = useState<TaxRule[]>([]);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [settlements, setSettlements] = useState<SettlementRecord[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const [citySearch, setCitySearch] = useState('');
  const [cityStateFilter, setCityStateFilter] = useState('ALL');
  const [newCity, setNewCity] = useState({ name: '', stateCode: 'KL', regionTag: '', pickupInfo: '', popular: false });
  const [assignForm, setAssignForm] = useState({ cityId: '', dealerId: '', reason: '' });
  const [taxForm, setTaxForm] = useState({
    name: '',
    serviceClassification: 'SAC 996601 - Rental',
    stateCode: 'ALL',
    vehicleCategory: 'ALL' as VehicleCategory | 'ALL',
    cgstPct: 2.5,
    sgstPct: 2.5,
    igstPct: 5,
  });
  const [commissionPct, setCommissionPct] = useState(12);
  const [settlementForm, setSettlementForm] = useState({ dealerId: '', periodLabel: 'Dec 2026 Cycle' });
  const [disputeForm, setDisputeForm] = useState({ bookingId: '', reason: '', amountRupees: 1000 });
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const isSuperAdmin = currentUser?.role === 'SUPER_ADMIN';

  async function refreshAll() {
    if (!isSuperAdmin) return;
    setError('');
    try {
      const [ovRes, cRes, dRes, aRes, bRes, fRes, lRes, kycRes, compRes, supRes, polRes] = await Promise.all([
        api.getAdminOverview(),
        api.getAdminCities(),
        api.getAdminDealers(),
        api.getAdminAssignments(),
        api.getAdminBookings(),
        api.getAdminFinance(),
        api.getAuditLogs(),
        api.getAdminKyc(),
        api.getAdminCompliance(),
        api.getAdminSupportTickets(),
        api.getAdminStatePolicies(),
      ]);
      setOverview(ovRes.overview);
      setCities(cRes.cities);
      setDealers(dRes.dealers);
      setAssignments(aRes.assignments);
      setBookings(bRes.bookings);
      setTaxRules(fRes.taxRules);
      setSettings(fRes.settings);
      setCommissionPct(fRes.settings.defaultCommissionBps / 100);
      setRefunds(fRes.refunds);
      setSettlements(fRes.settlements);
      setLedger(fRes.ledger);
      setInvoices(fRes.invoices);
      setDisputes(fRes.disputes);
      setAuditLogs(lRes.logs);
      setKycDocs(kycRes.documents);
      setComplianceVehicles(compRes.vehicles);
      setIncidents(compRes.incidents);
      setTickets(supRes.tickets);
      setPolicies(polRes.policies);

      if (!assignForm.cityId && cRes.cities[0]) setAssignForm((prev) => ({ ...prev, cityId: cRes.cities[0].id }));
      const firstApproved = dRes.dealers.find((d) => d.status === 'approved');
      if (!assignForm.dealerId && firstApproved) setAssignForm((prev) => ({ ...prev, dealerId: firstApproved.id }));
      if (!settlementForm.dealerId && firstApproved) setSettlementForm((prev) => ({ ...prev, dealerId: firstApproved.id }));
      if (!disputeForm.bookingId && bRes.bookings[0]) setDisputeForm((prev) => ({ ...prev, bookingId: bRes.bookings[0].id }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Super Admin console.');
    }
  }

  useEffect(() => {
    refreshAll();
  }, [isSuperAdmin]);

  useEffect(() => {
    if (!isSuperAdmin && authState.publicAdminPreview) {
      setPublicPreviewLoading(true);
      api
        .getPublicAdminPreview()
        .then((res) => setPublicPreview(res))
        .catch(() => setPublicPreview(null))
        .finally(() => setPublicPreviewLoading(false));
    } else {
      setPublicPreview(null);
    }
  }, [isSuperAdmin, authState.publicAdminPreview]);

  if (!isSuperAdmin) {
    if (authState.publicAdminPreview) {
      return (
        <div className="space-y-6 pb-12">
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-amber-800">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Read-Only Public Preview
                </p>
                <p className="text-sm font-medium">
                  Admin temporarily disabled authentication for this dashboard — that is why visitors can view this platform overview. All edits, approvals, and sensitive PII remain disabled.
                </p>
              </div>
              <button
                type="button"
                onClick={onRequireAdminAuth}
                className="h-10 shrink-0 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Sign in as Super Admin
              </button>
            </div>
          </div>

          {publicPreviewLoading || !publicPreview ? (
            <div className="h-48 animate-pulse rounded-2xl bg-slate-100" />
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Live Indian Cities</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {publicPreview.overview.activeCities} / {publicPreview.overview.totalCities}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Approved Dealers</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {publicPreview.overview.approvedDealers} / {publicPreview.overview.totalDealers}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Total Vehicles</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">{publicPreview.overview.totalVehicles}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Total Bookings</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">{publicPreview.overview.totalBookings}</p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-6">
                <h2 className="text-base font-semibold text-slate-900">Active City-to-Dealer Assignments (Read-Only)</h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-4">City</th>
                        <th className="py-2 pr-4">Assigned Dealer</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2">Effective From</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {publicPreview.assignments
                        .filter((a) => a.status === 'active')
                        .map((a) => (
                          <tr key={a.id}>
                            <td className="py-2.5 pr-4 font-medium text-slate-900">{a.cityName}</td>
                            <td className="py-2.5 pr-4 text-slate-700">{a.dealerName}</td>
                            <td className="py-2.5 pr-4">
                              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                                {a.status}
                              </span>
                            </td>
                            <td className="py-2.5 text-xs text-slate-500">{formatISTDateTime(a.effectiveFrom)}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-6">
                <h2 className="text-base font-semibold text-slate-900">Partner Dealers Overview (Read-Only)</h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-4">Dealer</th>
                        <th className="py-2 pr-4">State</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2">Verified</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {publicPreview.dealers.map((d) => (
                        <tr key={d.id}>
                          <td className="py-2.5 pr-4 font-medium text-slate-900">{d.name}</td>
                          <td className="py-2.5 pr-4 text-slate-700">{d.registeredState}</td>
                          <td className="py-2.5 pr-4 capitalize text-slate-700">{d.status}</td>
                          <td className="py-2.5 text-xs">{d.verified ? 'Verified' : 'Pending'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      );
    }

    const firstRun = !authState.superAdminClaimed;
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
        <ShieldCheck className="mx-auto h-8 w-8 text-blue-700" aria-hidden="true" />
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">Super Admin console</h1>
        <p className="mt-2 text-sm text-slate-600">
          {firstRun
            ? 'Claim the central Super Admin account to manage all Indian cities, approve dealers, control exclusive city–dealer assignments, and configure GST & compliance.'
            : 'Sign in with Super Admin credentials to manage platform-wide operations.'}
        </p>
        <button
          type="button"
          onClick={onRequireAdminAuth}
          className="mt-6 h-11 rounded-lg bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800"
        >
          {firstRun ? 'Set up Super Admin' : 'Sign in as Super Admin'}
        </button>
      </div>
    );
  }

  async function handleTogglePublicPreview() {
    setError('');
    setMessage('');
    const next = !(settings?.publicAdminPreview ?? authState.publicAdminPreview ?? false);
    try {
      const res = await api.updateAdminSettings({ publicAdminPreview: next });
      setSettings(res.settings);
      if (onAuthStateChange) await onAuthStateChange();
      setMessage(
        next
          ? 'Public Read-Only Admin Preview enabled: visitors can now inspect a read-only overview.'
          : 'Public Read-Only Admin Preview disabled: Super Admin login is required.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update public preview setting.');
    }
  }

  async function handleBackup() {
    setError('');
    setMessage('');
    try {
      const res = await api.createAdminBackup();
      setMessage(`SQLite backup snapshot created (${Math.round(res.backup.sizeBytes / 1024)} KB) at ${res.backup.createdAt}.`);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup failed.');
    }
  }

  async function handleAddCity(e: FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    const st = INDIAN_STATES.find((s) => s.code === newCity.stateCode);
    try {
      await api.createAdminCity({
        name: newCity.name,
        state: st?.name || 'India',
        stateCode: newCity.stateCode,
        regionTag: newCity.regionTag || undefined,
        pickupInfo: newCity.pickupInfo,
        popular: newCity.popular,
        status: 'active',
      });
      setNewCity({ name: '', stateCode: 'KL', regionTag: '', pickupInfo: '', popular: false });
      setMessage('Indian city added.');
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add city.');
    }
  }

  async function handleToggleCityStatus(city: CityHub) {
    try {
      await api.updateAdminCity(city.id, { status: city.status === 'active' ? 'inactive' : 'active' });
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update city status.');
    }
  }

  async function handleDealerStatus(id: string, status: DealerStatus, verified?: boolean) {
    setError('');
    setMessage('');
    try {
      await api.updateAdminDealer(id, { status, ...(verified !== undefined ? { verified } : {}) });
      setMessage(`Dealer updated to ${status}.`);
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update dealer.');
    }
  }

  async function handleAssign(e: FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await api.assignDealerToCity(assignForm);
      setMessage(
        res.previousDealerId
          ? `City reassigned to ${res.assignment.dealerName}. Previous bookings kept original dealer ownership.`
          : `Assigned ${res.assignment.dealerName} to ${res.assignment.cityName}.`
      );
      setAssignForm((prev) => ({ ...prev, reason: '' }));
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assignment failed.');
    }
  }

  async function handleUnassign(cityId: string) {
    try {
      await api.unassignCityDealer(cityId, 'Unassigned by Super Admin');
      setMessage('City set back to coming soon.');
      await refreshAll();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove assignment.');
    }
  }

  async function handleReviewKyc(docId: string, decision: 'approved' | 'rejected') {
    try {
      await api.reviewAdminKyc(docId, decision, `Reviewed by Super Admin (${decision})`);
      setMessage(`KYC document ${decision}.`);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to review KYC.');
    }
  }

  async function handleAddTaxRule(e: FormEvent) {
    e.preventDefault();
    try {
      await api.upsertTaxRule({
        name: taxForm.name,
        serviceClassification: taxForm.serviceClassification,
        stateCode: taxForm.stateCode,
        vehicleCategory: taxForm.vehicleCategory,
        cgstBps: Math.round(taxForm.cgstPct * 100),
        sgstBps: Math.round(taxForm.sgstPct * 100),
        igstBps: Math.round(taxForm.igstPct * 100),
        cessBps: 0,
        effectiveFrom: '2025-01-01',
        active: true,
        notes: 'Configured by Super Admin',
      });
      setTaxForm({ ...taxForm, name: '' });
      setMessage('Tax rule saved.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save tax rule.');
    }
  }

  async function handleSaveCommission() {
    try {
      await api.updateAdminSettings({
        defaultCommissionBps: Math.round(commissionPct * 100),
        defaultSecurityDepositPaise: settings?.defaultSecurityDepositPaise ?? rupeesToPaise(3000),
      });
      setMessage('Default platform commission updated.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update commission.');
    }
  }

  async function handleCreateSettlement(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createSettlement(settlementForm);
      setMessage('Settlement batch generated.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate settlement.');
    }
  }

  async function handleCreateDispute(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createDispute({
        bookingId: disputeForm.bookingId,
        reason: disputeForm.reason,
        amountPaise: rupeesToPaise(disputeForm.amountRupees),
      });
      setDisputeForm((prev) => ({ ...prev, reason: '' }));
      setMessage('Dispute recorded in ledger.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create dispute.');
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

  async function handleTogglePolicyReview(p: StatePolicy) {
    try {
      await api.updateAdminStatePolicy(p.stateCode, {
        legalReviewStatus: p.legalReviewStatus === 'reviewed' ? 'requires_professional_review' : 'reviewed',
      });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update state policy.');
    }
  }

  const filteredCities = cities.filter((c) => {
    if (cityStateFilter !== 'ALL' && c.stateCode !== cityStateFilter) return false;
    if (!citySearch.trim()) return true;
    return `${c.name} ${c.state} ${c.activeDealerName || ''}`.toLowerCase().includes(citySearch.toLowerCase());
  });

  const approvedDealers = dealers.filter((d) => d.status === 'approved');

  const navItems: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'cities', label: 'Cities', icon: MapPin },
    { id: 'dealers', label: 'Dealers', icon: Building2 },
    { id: 'assignments', label: 'Assignments', icon: GitBranch },
    { id: 'compliance', label: 'KYC & Docs', icon: FileCheck2 },
    { id: 'finance', label: 'Tax & Ledger', icon: IndianRupee },
    { id: 'bookings', label: 'Bookings', icon: ClipboardList },
    { id: 'support', label: 'Support', icon: LifeBuoy },
    { id: 'policies', label: 'State Policies', icon: Scale },
    { id: 'audit', label: 'Audit Logs', icon: History },
  ];

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Super Admin console</h1>
          <p className="mt-1 text-sm text-slate-600">
            Central India-wide operations: cities, exclusive assignments, KYC & vehicle compliance, GST ledger, disputes, and state policies.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePublicPreview}
            className={`inline-flex h-10 items-center gap-2 rounded-lg border px-4 text-xs font-semibold transition-colors ${
              settings?.publicAdminPreview
                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {settings?.publicAdminPreview ? 'Public Read-Only Preview: ON' : 'Public Read-Only Preview: OFF'}
          </button>
          <button
            type="button"
            onClick={handleBackup}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <DatabaseBackup className="h-4 w-4 text-blue-700" aria-hidden="true" />
            Create SQLite Backup
          </button>
        </div>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{message}</div>}

      <div className="grid items-start gap-6 lg:grid-cols-12">
        <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 lg:col-span-2 lg:flex-col">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex min-h-[38px] items-center gap-2 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors ${
                  tab === item.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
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
                <p className="text-xs text-slate-500">Cities (India)</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{overview.totalCities}</p>
                <p className="mt-0.5 text-xs text-slate-600 tabular-nums">{overview.citiesWithoutDealers} awaiting dealer</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Dealers & Alerts</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{overview.approvedDealers}/{overview.totalDealers}</p>
                <p className="mt-0.5 text-xs text-amber-700 tabular-nums">{overview.pendingKycCount} KYC · {overview.complianceSuspendedVehicles} doc-susp.</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Gross booking value</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{formatINRFromPaise(overview.grossBookingValuePaise)}</p>
                <p className="mt-0.5 text-xs text-slate-600 tabular-nums">{overview.totalBookings} bookings · {overview.openTicketsCount} tickets</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Platform commission</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">{formatINRFromPaise(overview.platformCommissionPaise)}</p>
                <p className="mt-0.5 text-xs text-slate-600 tabular-nums">{overview.openDisputesCount} open disputes</p>
              </div>
            </div>
          )}

          {tab === 'overview' && overview && (
            <div className="space-y-4">
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">City-wise revenue, utilisation & demand</h2></div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500">
                      <tr><th className="px-4 py-2.5">City</th><th className="px-4 py-2.5">Active Dealer</th><th className="px-4 py-2.5 text-right">Vehicles</th><th className="px-4 py-2.5 text-right">Bookings</th><th className="px-4 py-2.5 text-right">Utilisation</th><th className="px-4 py-2.5 text-right">Revenue</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {overview.cityAnalytics.map((row) => (
                        <tr key={row.cityId}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{row.cityName}, {row.state}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{row.activeDealerName || 'Unassigned'}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.vehiclesCount}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.bookingsCount}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.utilizationPercent}%</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINRFromPaise(row.revenuePaise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2 text-sm">
                  <h2 className="text-base font-semibold text-slate-900">Operational summary</h2>
                  <div className="flex justify-between"><span className="text-slate-600">Active cities</span><span className="font-mono tabular-nums">{overview.activeCities}</span></div>
                  <div className="flex justify-between"><span className="text-slate-600">Suspended dealers</span><span className="font-mono tabular-nums">{overview.suspendedDealers}</span></div>
                  <div className="flex justify-between"><span className="text-slate-600">Active fleet vehicles</span><span className="font-mono tabular-nums">{overview.totalVehicles}</span></div>
                  <div className="flex justify-between"><span className="text-slate-600">GST collected</span><span className="font-mono tabular-nums">{formatINRFromPaise(overview.totalTaxCollectedPaise)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-600">Refundable deposits held</span><span className="font-mono tabular-nums">{formatINRFromPaise(overview.refundableDepositsHeldPaise)}</span></div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h2 className="text-base font-semibold text-slate-900">Recent audit activity</h2>
                  <div className="mt-3 space-y-2 text-xs">
                    {auditLogs.slice(0, 5).map((log) => (
                      <div key={log.id} className="border-b border-slate-100 pb-2">
                        <p className="font-medium text-slate-900">{log.action}</p>
                        <p className="text-slate-600">{log.summary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'cities' && (
            <div className="space-y-4">
              <form onSubmit={handleAddCity} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-6">
                <input required placeholder="City name" value={newCity.name} onChange={(e) => setNewCity({ ...newCity, name: e.target.value })} className="h-10 rounded-lg border border-slate-200 px-3 text-sm" />
                <select value={newCity.stateCode} onChange={(e) => setNewCity({ ...newCity, stateCode: e.target.value })} className="h-10 rounded-lg border border-slate-200 bg-white px-2 text-sm">
                  {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                </select>
                <input placeholder="Region tag (opt.)" value={newCity.regionTag} onChange={(e) => setNewCity({ ...newCity, regionTag: e.target.value })} className="h-10 rounded-lg border border-slate-200 px-3 text-sm" />
                <input placeholder="Hub pickup info" value={newCity.pickupInfo} onChange={(e) => setNewCity({ ...newCity, pickupInfo: e.target.value })} className="sm:col-span-2 h-10 rounded-lg border border-slate-200 px-3 text-sm" />
                <button type="submit" className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white">Add city</button>
              </form>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
                  <input value={citySearch} onChange={(e) => setCitySearch(e.target.value)} placeholder="Search cities..." className="h-9 rounded-lg border border-slate-200 px-3 text-sm" />
                  <select value={cityStateFilter} onChange={(e) => setCityStateFilter(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm">
                    <option value="ALL">All states ({cities.length})</option>
                    {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                  </select>
                </div>
                <div className="max-h-[480px] overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                      <tr><th className="px-4 py-2.5">City</th><th className="px-4 py-2.5">State</th><th className="px-4 py-2.5">Active Dealer</th><th className="px-4 py-2.5">Service</th><th className="px-4 py-2.5 text-right">Status</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCities.map((c) => (
                        <tr key={c.id}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{c.name}</td>
                          <td className="px-4 py-2.5 text-slate-600">{c.state} ({c.stateCode})</td>
                          <td className="px-4 py-2.5 text-slate-700">{c.activeDealerName || '—'}</td>
                          <td className={`px-4 py-2.5 text-xs font-medium ${c.serviceAvailability === 'available' ? 'text-emerald-700' : 'text-slate-500'}`}>
                            {c.serviceAvailability === 'available' ? 'Live' : c.serviceAvailability === 'coming_soon' ? 'Coming soon' : 'Inactive'}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button type="button" onClick={() => handleToggleCityStatus(c)} className="text-xs font-medium text-blue-700 hover:underline">
                              {c.status === 'active' ? 'Deactivate' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'dealers' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">Dealers ({dealers.length})</h2></div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3">Dealer</th><th className="px-5 py-3">GSTIN / State</th><th className="px-5 py-3">Cities</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {dealers.map((d) => (
                      <tr key={d.id}>
                        <td className="px-5 py-3"><p className="font-medium text-slate-900">{d.name}</p><p className="text-xs text-slate-500">{d.email} · {d.phone}</p></td>
                        <td className="px-5 py-3"><p className="font-mono text-xs">{d.gstin || '—'}</p><p className="text-xs text-slate-500">{d.registeredState}</p></td>
                        <td className="px-5 py-3 text-xs text-slate-700">{d.assignedCityNames?.length ? d.assignedCityNames.join(', ') : 'Unassigned'}</td>
                        <td className={`px-5 py-3 text-xs font-medium ${dealerStatusLabel(d.status).colorClass}`}>{dealerStatusLabel(d.status).text}</td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          {d.status !== 'approved' && <button type="button" onClick={() => handleDealerStatus(d.id, 'approved', true)} className="mr-2 rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white">Approve</button>}
                          {d.status === 'pending' && <button type="button" onClick={() => handleDealerStatus(d.id, 'rejected', false)} className="mr-2 rounded border border-rose-200 px-2.5 py-1 text-xs text-rose-700">Reject</button>}
                          {d.status === 'approved' && <button type="button" onClick={() => handleDealerStatus(d.id, 'suspended')} className="rounded border border-amber-200 px-2.5 py-1 text-xs text-amber-800">Suspend</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'assignments' && (
            <div className="space-y-4">
              <form onSubmit={handleAssign} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-4 sm:items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-600">City</label>
                  <select required value={assignForm.cityId} onChange={(e) => setAssignForm({ ...assignForm, cityId: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm">
                    {cities.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.stateCode})</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Approved dealer</label>
                  <select required value={assignForm.dealerId} onChange={(e) => setAssignForm({ ...assignForm, dealerId: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm">
                    {approvedDealers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Reason</label>
                  <input required value={assignForm.reason} onChange={(e) => setAssignForm({ ...assignForm, reason: e.target.value })} placeholder="Regional rollout / SLA switch" className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                </div>
                <button type="submit" className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white">Assign / Reassign</button>
              </form>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">Assignment history (DB-enforced 1 active dealer/city)</h2></div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-2.5">City</th><th className="px-5 py-2.5">Dealer</th><th className="px-5 py-2.5">Reason</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5">Effective</th><th className="px-5 py-2.5 text-right">Action</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {assignments.map((a) => (
                        <tr key={a.id}>
                          <td className="px-5 py-2.5 font-medium">{a.cityName}</td>
                          <td className="px-5 py-2.5">{a.dealerName}</td>
                          <td className="px-5 py-2.5 text-xs text-slate-600">{a.assignmentReason}</td>
                          <td className={`px-5 py-2.5 text-xs font-medium ${a.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}`}>{a.status}</td>
                          <td className="px-5 py-2.5 text-xs tabular-nums text-slate-500">{formatISTDateTime(a.effectiveFrom)}</td>
                          <td className="px-5 py-2.5 text-right">{a.status === 'active' && <button type="button" onClick={() => handleUnassign(a.cityId)} className="text-xs text-rose-700 hover:underline">End</button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'compliance' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-base font-semibold text-slate-900">Customer KYC queue ({kycDocs.length})</h2>
                <div className="mt-3 divide-y divide-slate-100 text-xs">
                  {kycDocs.length === 0 ? <p className="text-slate-500">No KYC documents submitted yet.</p> : kycDocs.map((d) => (
                    <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span><strong>{d.userName || d.userId}</strong> · {d.docType.replace(/_/g, ' ')} ({d.documentNumberMasked}) · {d.status}</span>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => handleReviewKyc(d.id, 'approved')} className="rounded bg-emerald-700 px-2.5 py-1 text-white">Approve</button>
                        <button type="button" onClick={() => handleReviewKyc(d.id, 'rejected')} className="rounded border border-rose-200 px-2.5 py-1 text-rose-700">Reject</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-base font-semibold text-slate-900">Vehicle compliance & auto-suspensions</h2>
                <div className="mt-3 space-y-2 text-xs">
                  {complianceVehicles.filter((v) => v.complianceSuspended || (v.expiringDocsCount || 0) > 0).length === 0 ? (
                    <p className="text-slate-500">All vehicles compliant.</p>
                  ) : complianceVehicles.filter((v) => v.complianceSuspended || (v.expiringDocsCount || 0) > 0).map((v) => (
                    <div key={v.id} className="flex justify-between border-b border-slate-100 pb-2">
                      <span><strong>{v.make} {v.model}</strong> ({v.registrationNumber}) · {v.cityName}</span>
                      <span className={v.complianceSuspended ? 'font-semibold text-rose-700' : 'text-amber-700'}>
                        {v.complianceSuspended ? 'Suspended (expired doc)' : `${v.expiringDocsCount} expiring soon`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-base font-semibold text-slate-900">Booking incidents ({incidents.length})</h2>
                <div className="mt-3 space-y-2 text-xs">
                  {incidents.length === 0 ? <p className="text-slate-500">No incidents reported.</p> : incidents.map((i) => (
                    <div key={i.id} className="flex justify-between border-b border-slate-100 pb-2">
                      <span><strong className="uppercase">{i.type}</strong> ({i.severity}) · {i.bookingReference} — {i.description}</span>
                      <span className="capitalize text-slate-500">{i.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'finance' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-5">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Default platform commission (%)</label>
                  <input type="number" step="0.5" min={0} max={50} value={commissionPct} onChange={(e) => setCommissionPct(Number(e.target.value))} className="mt-1 h-10 w-36 rounded-lg border border-slate-200 px-3 font-mono text-sm" />
                </div>
                <button type="button" onClick={handleSaveCommission} className="h-10 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white">Save commission</button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <h2 className="text-base font-semibold text-slate-900">Configurable Indian GST / Tax rules</h2>
                <div className="space-y-2 text-xs">
                  {taxRules.map((r) => (
                    <div key={r.id} className="flex flex-wrap justify-between border-b border-slate-100 pb-2">
                      <div>
                        <p className="font-semibold text-slate-900">{r.name}</p>
                        <p className="text-slate-500">{r.serviceClassification} · State: {r.stateCode} · Category: {r.vehicleCategory}</p>
                      </div>
                      <p className="font-mono text-slate-800">CGST {formatBps(r.cgstBps)} + SGST {formatBps(r.sgstBps)} / IGST {formatBps(r.igstBps)}</p>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleAddTaxRule} className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-6">
                  <input required placeholder="Rule name" value={taxForm.name} onChange={(e) => setTaxForm({ ...taxForm, name: e.target.value })} className="sm:col-span-2 h-9 rounded border border-slate-200 px-2.5 text-xs" />
                  <select value={taxForm.vehicleCategory} onChange={(e) => setTaxForm({ ...taxForm, vehicleCategory: e.target.value as VehicleCategory | 'ALL' })} className="h-9 rounded border border-slate-200 bg-white px-2 text-xs">
                    <option value="ALL">All categories</option><option value="EV">EV</option><option value="Luxury">Luxury</option><option value="SUV">SUV</option>
                  </select>
                  <input type="number" step="0.5" placeholder="CGST%" value={taxForm.cgstPct} onChange={(e) => setTaxForm({ ...taxForm, cgstPct: Number(e.target.value) })} className="h-9 rounded border border-slate-200 px-2 text-xs font-mono" />
                  <input type="number" step="0.5" placeholder="SGST%" value={taxForm.sgstPct} onChange={(e) => setTaxForm({ ...taxForm, sgstPct: Number(e.target.value) })} className="h-9 rounded border border-slate-200 px-2 text-xs font-mono" />
                  <button type="submit" className="h-9 rounded bg-blue-700 text-xs font-semibold text-white">Add rule</button>
                </form>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <h2 className="text-base font-semibold text-slate-900">Dealer settlements & refunds</h2>
                <form onSubmit={handleCreateSettlement} className="flex flex-wrap gap-2">
                  <select value={settlementForm.dealerId} onChange={(e) => setSettlementForm({ ...settlementForm, dealerId: e.target.value })} className="h-9 rounded border border-slate-200 bg-white px-3 text-xs">
                    {approvedDealers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  <input value={settlementForm.periodLabel} onChange={(e) => setSettlementForm({ ...settlementForm, periodLabel: e.target.value })} className="h-9 rounded border border-slate-200 px-3 text-xs" />
                  <button type="submit" className="h-9 rounded bg-slate-900 px-4 text-xs font-medium text-white">Generate batch</button>
                </form>
                <div className="space-y-2 text-xs">
                  {settlements.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center justify-between border-b border-slate-100 pb-2">
                      <span>{s.dealerName} · {s.periodLabel} · Net <strong className="font-mono">{formatINRFromPaise(s.netPayablePaise)}</strong></span>
                      {s.status === 'paid' ? (
                        <span className="text-emerald-700">Paid ({s.referenceUtr || 'UTR recorded'})</span>
                      ) : (
                        <button type="button" onClick={async () => { await api.markSettlementPaid(s.id, `UTR${Date.now().toString().slice(-6)}`); await refreshAll(); }} className="text-blue-700 hover:underline">Mark paid</button>
                      )}
                    </div>
                  ))}
                  {refunds.map((r) => (
                    <div key={r.id} className="flex justify-between border-b border-slate-100 pb-2">
                      <span>Refund {r.bookingReference} · {formatINRFromPaise(r.amountPaise)}</span>
                      <span className="capitalize">{r.status}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <h2 className="text-base font-semibold text-slate-900">Disputes & chargebacks ({disputes.length})</h2>
                {bookings.length > 0 && (
                  <form onSubmit={handleCreateDispute} className="flex flex-wrap gap-2 text-xs">
                    <select value={disputeForm.bookingId} onChange={(e) => setDisputeForm({ ...disputeForm, bookingId: e.target.value })} className="h-9 rounded border border-slate-200 bg-white px-2">
                      {bookings.map((b) => <option key={b.id} value={b.id}>{b.reference}</option>)}
                    </select>
                    <input required placeholder="Reason" value={disputeForm.reason} onChange={(e) => setDisputeForm({ ...disputeForm, reason: e.target.value })} className="h-9 flex-1 rounded border border-slate-200 px-2" />
                    <input type="number" min={1} value={disputeForm.amountRupees} onChange={(e) => setDisputeForm({ ...disputeForm, amountRupees: Number(e.target.value) })} className="h-9 w-28 rounded border border-slate-200 px-2 font-mono" />
                    <button type="submit" className="h-9 rounded bg-rose-700 px-3 font-medium text-white">Log dispute</button>
                  </form>
                )}
                <div className="space-y-2 text-xs">
                  {disputes.map((d) => (
                    <div key={d.id} className="flex flex-wrap items-center justify-between border-b border-slate-100 pb-2">
                      <span>{d.bookingReference} · {d.reason} · <strong className="font-mono">{formatINRFromPaise(d.amountPaise)}</strong> ({d.status})</span>
                      {d.status !== 'resolved' && (
                        <button type="button" onClick={async () => { await api.resolveDispute(d.id, 'resolved', 'Resolved by Super Admin'); await refreshAll(); }} className="text-blue-700 hover:underline">Mark resolved</button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">GST Invoices & Credit Notes ({invoices.length})</h3>
                  <div className="mt-2 max-h-60 space-y-1.5 overflow-auto text-xs">
                    {invoices.map((inv) => (
                      <div key={inv.id} className="flex justify-between border-b border-slate-100 pb-1.5">
                        <span className="font-mono">{inv.invoiceNumber} ({inv.type})</span>
                        <span className="font-mono">{formatINRFromPaise(inv.totalAmountPaise)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">Immutable Transaction Ledger ({ledger.length})</h3>
                  <div className="mt-2 max-h-60 space-y-1.5 overflow-auto text-xs">
                    {ledger.map((le) => (
                      <div key={le.id} className="flex justify-between border-b border-slate-100 pb-1.5">
                        <span>{le.entryType.replace(/_/g, ' ')} ({le.direction})</span>
                        <span className="font-mono">{formatINRFromPaise(le.amountPaise)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'bookings' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">Platform bookings ({bookings.length})</h2></div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-2.5">Ref</th><th className="px-5 py-2.5">City</th><th className="px-5 py-2.5">Dealer (Historical)</th><th className="px-5 py-2.5 text-right">Total INR</th><th className="px-5 py-2.5">Status</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {bookings.length === 0 ? <tr><td colSpan={5} className="px-5 py-8 text-center text-slate-500">No bookings created yet.</td></tr> : bookings.map((b) => (
                      <tr key={b.id}>
                        <td className="px-5 py-2.5 font-mono text-xs">{b.reference}</td>
                        <td className="px-5 py-2.5">{b.cityName}</td>
                        <td className="px-5 py-2.5">{b.dealerName}</td>
                        <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatINRFromPaise(b.priceSnapshot.totalPayablePaise)}</td>
                        <td className={`px-5 py-2.5 text-xs font-medium ${bookingStatusLabel(b.status).colorClass}`}>{bookingStatusLabel(b.status).text}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'support' && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-semibold text-slate-900">Platform support & escalations ({tickets.length})</h2>
              {tickets.length === 0 ? <p className="text-sm text-slate-500">No support tickets.</p> : tickets.map((t) => (
                <div key={t.id} className="space-y-2 rounded-lg border border-slate-200 p-4 text-xs">
                  <div className="flex justify-between">
                    <span className="font-semibold"><span className="font-mono text-blue-700">{t.reference}</span> · {t.subject} ({t.userName})</span>
                    <span className={`font-semibold uppercase ${t.priority === 'emergency' ? 'text-rose-700' : 'text-slate-600'}`}>{t.priority} · {t.status}</span>
                  </div>
                  {(t.messages || []).map((m) => (
                    <div key={m.id} className="rounded bg-slate-50 p-2"><strong>{m.senderName}:</strong> {m.message}</div>
                  ))}
                  <div className="flex gap-2">
                    <input value={replyDrafts[t.id] || ''} onChange={(e) => setReplyDrafts({ ...replyDrafts, [t.id]: e.target.value })} placeholder="Admin response..." className="h-9 flex-1 rounded border border-slate-200 px-3" />
                    <button type="button" onClick={() => handleReplyTicket(t.id, 'escalated')} className="h-9 rounded border border-amber-200 px-3 font-medium text-amber-800">Escalate</button>
                    <button type="button" onClick={() => handleReplyTicket(t.id, 'resolved')} className="h-9 rounded bg-emerald-700 px-3 font-medium text-white">Resolve</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'policies' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 className="text-base font-semibold text-slate-900">Indian State & UT rental policies ({policies.length})</h2>
                <p className="mt-1 text-xs text-slate-600">Default templates are flagged <strong>requires_professional_review</strong>. Aadhaar is never mandatory by default.</p>
              </div>
              <div className="max-h-[520px] overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-slate-500">
                    <tr><th className="px-4 py-2.5">State / UT</th><th className="px-4 py-2.5">Min Age</th><th className="px-4 py-2.5">Mandatory Docs</th><th className="px-4 py-2.5">Aadhaar</th><th className="px-4 py-2.5">Legal Status</th><th className="px-4 py-2.5 text-right">Toggle</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {policies.map((p) => (
                      <tr key={p.stateCode}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{p.stateName} ({p.stateCode})</td>
                        <td className="px-4 py-2.5 font-mono">{p.minDriverAge}</td>
                        <td className="px-4 py-2.5 uppercase text-slate-600">{p.mandatoryVehicleDocs.join(', ')}</td>
                        <td className="px-4 py-2.5 text-emerald-700">{p.aadhaarMandatory ? 'Required' : 'Optional'}</td>
                        <td className={`px-4 py-2.5 font-medium ${p.legalReviewStatus === 'reviewed' ? 'text-emerald-700' : 'text-amber-700'}`}>{p.legalReviewStatus}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button type="button" onClick={() => handleTogglePolicyReview(p)} className="text-blue-700 hover:underline">
                            {p.legalReviewStatus === 'reviewed' ? 'Mark review needed' : 'Mark reviewed'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'audit' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-5 py-4"><h2 className="text-base font-semibold text-slate-900">Audit log ({auditLogs.length})</h2></div>
              <div className="divide-y divide-slate-100 text-xs">
                {auditLogs.map((l) => (
                  <div key={l.id} className="flex flex-wrap justify-between gap-2 px-5 py-3">
                    <div>
                      <p className="font-mono font-medium text-slate-900">{l.action}</p>
                      <p className="text-slate-600">{l.summary}</p>
                    </div>
                    <div className="text-right text-slate-500 tabular-nums">
                      <p>{l.actorName} ({l.actorRole})</p>
                      <p>{formatISTDateTime(l.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
