import { useState } from 'react';
import { Building2, Car, CreditCard, FileText, Scale, ShieldCheck, UserCheck } from 'lucide-react';

type TermsTab = 'all' | 'customer' | 'payments' | 'dealer';

export function TermsScreen() {
  const [tab, setTab] = useState<TermsTab>('all');

  const tabs: Array<{ id: TermsTab; label: string }> = [
    { id: 'all', label: 'All Rules' },
    { id: 'customer', label: 'Customer Rules & Limits' },
    { id: 'payments', label: 'Payments & Refunds' },
    { id: 'dealer', label: 'Dealer Partner Rules' },
  ];

  const showCustomer = tab === 'all' || tab === 'customer';
  const showPayments = tab === 'all' || tab === 'payments';
  const showDealer = tab === 'all' || tab === 'dealer';

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-12">
      <div className="rounded-3xl border border-slate-800 bg-slate-950 p-6 text-white sm:p-8">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
          <Scale className="h-3.5 w-3.5" aria-hidden="true" />
          Platform Rules & Marketplace Terms
        </span>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Terms & Conditions
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-300">
          Clear rules governing customer vehicle usage, travel & safety limits, INR payment & refund policies, and partner dealer obligations across all DriveHub India hubs.
        </p>

        <div className="mt-5 flex flex-wrap gap-2">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                tab === item.id
                  ? 'bg-emerald-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {showCustomer && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <UserCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">1. Customer Rental Rules & Usage Limits</h2>
              <p className="text-xs text-slate-500">Applies to all self-drive bookings made on DriveHub India</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileText className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                Driver Eligibility & Mandatory KYC
              </h3>
              <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-slate-600">
                <li>Renters must meet the minimum driver age (21+ years, or stricter state-specific policy).</li>
                <li>A valid Indian Driving Licence and secondary ID must be uploaded and approved before vehicle handover.</li>
                <li>Only the verified primary renter (or approved co-driver) may drive the vehicle.</li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Car className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                Permitted Travel & Usage Limits
              </h3>
              <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-slate-600">
                <li>Vehicles may be driven only within India and in accordance with state permit conditions.</li>
                <li>Strictly prohibited: racing, off-roading, commercial taxi/sub-leasing, towing, overloading beyond seat capacity, or carrying hazardous/illegal goods.</li>
                <li>Zero-tolerance policy for driving under the influence of alcohol or narcotics.</li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:col-span-2">
              <h3 className="text-sm font-semibold text-slate-900">Handover, Extensions, Late Returns & Damage</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-slate-600">
                <li>Pickup and return inspections record odometer reading, fuel/battery percentage, and vehicle condition photos.</li>
                <li>Trip extensions must be requested from <strong>My Bookings</strong> before the scheduled return time and are subject to vehicle availability.</li>
                <li>Unapproved late returns incur hourly late fees (default ₹300/hour) and verified damage/cleaning charges may be deducted from the security deposit.</li>
              </ul>
            </div>
          </div>
        </section>
      )}

      {showPayments && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <CreditCard className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">2. Payment, Deposit, Cancellation & Refund Conditions</h2>
              <p className="text-xs text-slate-500">All pricing is calculated server-side in Indian Rupees (₹ / INR)</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="text-sm font-semibold text-slate-900">Booking Confirmation & GST</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-slate-600">
                <li>Bookings are confirmed only after server-side payment verification (Razorpay signature/webhook or verified Manual UPI UTR).</li>
                <li>Uploaded payment screenshots alone never confirm a booking.</li>
                <li>GST (CGST + SGST for intra-state, IGST for inter-state under SAC 996601) applies to taxable rental & add-ons, with automated GST invoices issued upon capture.</li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="text-sm font-semibold text-slate-900">Security Deposit & Cancellation Tiers</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-slate-600">
                <li>The refundable security deposit is excluded from GST and released after return inspection (minus any verified late/damage deductions).</li>
                <li><strong>48+ hours before pickup:</strong> 100% rental refund + 100% deposit refund.</li>
                <li><strong>24–48 hours before pickup:</strong> 50% rental refund + 100% deposit refund.</li>
                <li><strong>Within 24 hours of pickup:</strong> 0% rental refund; 100% deposit refunded.</li>
              </ul>
            </div>
          </div>
        </section>
      )}

      {showDealer && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-800">
              <Building2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">3. Dealer Partner Rules & Obligations</h2>
              <p className="text-xs text-slate-500">Mandatory operational, compliance, and isolation standards for approved dealers</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="text-sm font-semibold text-slate-900">City Exclusivity & Fleet Compliance</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-slate-600">
                <li>Each active city hub is assigned exclusively to one approved dealer at a time; dealers may manage multiple assigned cities.</li>
                <li>All listed vehicles must maintain valid RC, Insurance, PUC, Fitness, and Permit records. Expired mandatory documents automatically suspend the vehicle from search.</li>
                <li>Dealers must perform accurate pickup/return inspections and maintenance logs for roadworthiness.</li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="text-sm font-semibold text-slate-900">Data Isolation, KYC & Settlements</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-slate-600">
                <li>Dealers may access only bookings, vehicles, and KYC documents belonging to their own dealership.</li>
                <li>Customer Driving Licences and ID documents are encrypted at rest and must never be downloaded or shared outside verification workflows.</li>
                <li>Existing bookings retain their original dealer ownership and price/commission snapshots even if a city is later reassigned.</li>
              </ul>
            </div>
          </div>
        </section>
      )}

      <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
        <p>
          These Terms & Conditions reflect DriveHub India&apos;s platform business and security rules. Before commercial launch with real customers, have a qualified legal and tax advisor review state-specific rent-a-cab permits, GST rules, and DPDP Act disclosures.
        </p>
      </div>
    </div>
  );
}
