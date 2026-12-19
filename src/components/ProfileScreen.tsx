import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Bell, FileCheck2, LifeBuoy, LogOut, ShieldCheck, Smartphone, User } from 'lucide-react';
import {
  DEALER_ROLES,
  SUPPORTED_LANGUAGES,
  type CityHub,
  type CustomerDocType,
  type CustomerDocument,
  type NotificationRecord,
  type SupportTicket,
  type SupportedLanguage,
  type UserProfile,
} from '../shared/types.ts';
import { api, apiUrl, getAuthToken } from '../lib/api.ts';
import { formatISTDateTime, formatRoleLabel } from '../lib/format.ts';
import { isValidIndianPhone, isValidIndianPincode, isValidPassword } from '../lib/validation.ts';
import { PasswordInput } from './PasswordInput.tsx';

interface ProfileScreenProps {
  currentUser: UserProfile | null;
  cities: CityHub[];
  onRequireAuth: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  onOpenDealer: () => void;
  onOpenAdmin: () => void;
}

type ProfileSection = 'profile' | 'kyc' | 'notifications' | 'support';

export function ProfileScreen({
  currentUser,
  cities,
  onRequireAuth,
  onUserUpdated,
  onLogout,
  onOpenDealer,
  onOpenAdmin,
}: ProfileScreenProps) {
  const [section, setSection] = useState<ProfileSection>('profile');

  // Profile fields
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [preferredCityId, setPreferredCityId] = useState('');
  const [address, setAddress] = useState('');
  const [pincode, setPincode] = useState('');
  const [drivingLicenceNumber, setDrivingLicenceNumber] = useState('');
  const [drivingLicenceExpiry, setDrivingLicenceExpiry] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguage>('en');
  const [notificationsEmail, setNotificationsEmail] = useState(true);
  const [notificationsSms, setNotificationsSms] = useState(true);
  const [defaultInsurance, setDefaultInsurance] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  // Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMessage, setPwMessage] = useState('');
  const [pwError, setPwError] = useState('');

  // OTP
  const [otpRequested, setOtpRequested] = useState(false);

  // Account deletion
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpNotice, setOtpNotice] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);

  // KYC documents
  const [documents, setDocuments] = useState<CustomerDocument[]>([]);
  const [docType, setDocType] = useState<CustomerDocType>('driving_licence');
  const [docNumber, setDocNumber] = useState('');
  const [docExpiry, setDocExpiry] = useState('');
  const [docDataUrl, setDocDataUrl] = useState('');
  const [docMimeType, setDocMimeType] = useState('');
  const [docMsg, setDocMsg] = useState('');
  const [docError, setDocError] = useState('');
  const [docBusy, setDocBusy] = useState(false);

  // Notifications
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);

  // Support tickets
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [ticketForm, setTicketForm] = useState({
    category: 'booking' as SupportTicket['category'],
    priority: 'normal' as SupportTicket['priority'],
    subject: '',
    message: '',
  });
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [supportMsg, setSupportMsg] = useState('');
  const [supportError, setSupportError] = useState('');

  useEffect(() => {
    if (!currentUser) return;
    setName(currentUser.name);
    setPhone(currentUser.phone);
    setPreferredCityId(currentUser.preferredCityId || cities[0]?.id || 'city-kochi');
    setAddress(currentUser.address || '');
    setPincode(currentUser.pincode || '');
    setDrivingLicenceNumber(currentUser.drivingLicenceNumber);
    setDrivingLicenceExpiry(currentUser.drivingLicenceExpiry);
    setPreferredLanguage(currentUser.preferredLanguage || 'en');
    setNotificationsEmail(currentUser.notificationsEmail);
    setNotificationsSms(currentUser.notificationsSms);
    setDefaultInsurance(currentUser.defaultInsurance);
  }, [currentUser, cities]);

  async function loadExtras() {
    if (!currentUser) return;
    try {
      const [docRes, notifRes, tRes] = await Promise.all([
        api.getMyDocuments(),
        api.getNotifications(),
        api.getMySupportTickets(),
      ]);
      setDocuments(docRes.documents);
      setNotifications(notifRes.notifications);
      setTickets(tRes.tickets);
    } catch {
      // Non-fatal background load
    }
  }

  useEffect(() => {
    loadExtras();
  }, [currentUser?.id]);

  if (!currentUser) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Profile & settings</h1>
        <p className="mt-2 text-sm text-slate-600">
          Sign in to manage your Indian driving licence, KYC verification, mobile OTP, alerts, and support requests.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="mt-6 h-11 rounded-lg bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800"
        >
          Sign in or register
        </button>
      </div>
    );
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSaveMessage('');
    setSaveError('');
    if (name.trim().length < 2) {
      setSaveError('Name must be at least 2 characters.');
      return;
    }
    if (phone.trim() && !isValidIndianPhone(phone)) {
      setSaveError('Please enter a valid 10-digit Indian mobile number (+91).');
      return;
    }
    if (pincode.trim() && !isValidIndianPincode(pincode)) {
      setSaveError('PIN code must be 6 digits starting with 1-9.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.updateProfile({
        name,
        phone,
        preferredCityId,
        address,
        pincode,
        drivingLicenceNumber,
        drivingLicenceExpiry,
        preferredLanguage,
        notificationsEmail,
        notificationsSms,
        defaultInsurance,
      });
      onUserUpdated(res.user);
      setSaveMessage('Profile saved.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwMessage('');
    setPwError('');
    if (!isValidPassword(newPassword)) {
      setPwError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword === currentPassword) {
      setPwError('New password must be different from your current password.');
      return;
    }
    setPwSaving(true);
    try {
      await api.updatePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setPwMessage('Password updated.');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setPwSaving(false);
    }
  }

  async function handleDeleteAccount(e: FormEvent) {
    e.preventDefault();
    setDeleteError('');
    if (!deletePassword) {
      setDeleteError('Please enter your password to confirm account deletion.');
      return;
    }
    setDeleteBusy(true);
    try {
      await api.deleteAccount(deletePassword);
      setDeletePassword('');
      onLogout();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete account.');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleRequestOtp() {
    setOtpBusy(true);
    setOtpError('');
    setOtpNotice('');
    try {
      const res = await api.requestOtp(phone);
      setOtpRequested(true);
      setOtpNotice(
        res.smsSandbox && res.sandboxCode
          ? `Sandbox SMS OTP generated (no live SMS provider configured): ${res.sandboxCode}`
          : 'A 6-digit OTP has been sent to your Indian mobile number.'
      );
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Unable to request OTP.');
    } finally {
      setOtpBusy(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setOtpBusy(true);
    setOtpError('');
    setOtpNotice('');
    try {
      const res = await api.verifyOtp(otpCode);
      onUserUpdated(res.user);
      setOtpRequested(false);
      setOtpCode('');
      setOtpNotice('Mobile number verified.');
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Invalid OTP code.');
    } finally {
      setOtpBusy(false);
    }
  }

  function handleDocFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setDocError('File must be under 5 MB.');
      return;
    }
    setDocError('');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDocDataUrl(reader.result);
        setDocMimeType(file.type || 'image/jpeg');
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleUploadDoc(e: FormEvent) {
    e.preventDefault();
    if (!docDataUrl) {
      setDocError('Select a PNG, JPEG, WebP, or PDF file.');
      return;
    }
    setDocBusy(true);
    setDocError('');
    setDocMsg('');
    try {
      await api.uploadMyDocument({
        docType,
        documentNumber: docNumber,
        expiryDate: docExpiry || undefined,
        fileDataUrl: docDataUrl,
        mimeType: docMimeType,
      });
      setDocNumber('');
      setDocExpiry('');
      setDocDataUrl('');
      setDocMimeType('');
      setDocMsg('Document uploaded securely and queued for review.');
      await loadExtras();
      const profileRes = await api.getProfile();
      onUserUpdated(profileRes.user);
    } catch (err) {
      setDocError(err instanceof Error ? err.message : 'Unable to upload document.');
    } finally {
      setDocBusy(false);
    }
  }

  async function handleViewPrivateDoc(docId: string) {
    const token = getAuthToken();
    if (!token) return;
    try {
      const res = await fetch(apiUrl(`/api/documents/customer/${encodeURIComponent(docId)}/file`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Unable to download document.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `drivehub-kyc-${docId}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setDocError(err instanceof Error ? err.message : 'Unable to download file.');
    }
  }

  async function handleMarkRead(id: string) {
    try {
      await api.markNotificationRead(id);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    } catch {
      // ignore
    }
  }

  async function handleCreateTicket(e: FormEvent) {
    e.preventDefault();
    setSupportError('');
    setSupportMsg('');
    try {
      const res = await api.createSupportTicket(ticketForm);
      setTickets((prev) => [res.ticket, ...prev]);
      setTicketForm({ category: 'booking', priority: 'normal', subject: '', message: '' });
      setSupportMsg(`Support ticket ${res.ticket.reference} submitted.`);
    } catch (err) {
      setSupportError(err instanceof Error ? err.message : 'Unable to submit support ticket.');
    }
  }

  async function handleReplyTicket(ticketId: string) {
    const msg = replyDrafts[ticketId]?.trim();
    if (!msg) return;
    try {
      const res = await api.replySupportTicket(ticketId, msg);
      setTickets((prev) => prev.map((t) => (t.id === ticketId ? res.ticket : t)));
      setReplyDrafts((prev) => ({ ...prev, [ticketId]: '' }));
    } catch (err) {
      setSupportError(err instanceof Error ? err.message : 'Unable to send reply.');
    }
  }

  const isDealer = DEALER_ROLES.includes(currentUser.role);
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
              Welcome, {currentUser.name}
            </h1>
            <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-3 py-0.5 text-xs font-semibold text-blue-700">
              {formatRoleLabel(currentUser.role)}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Manage account details, mobile OTP, KYC verification, notifications, and support.
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Sign out
        </button>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-12">
        <aside className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-4">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white">
              <User className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold text-slate-900">{currentUser.name}</h2>
              <p className="truncate text-sm text-slate-500">{currentUser.email}</p>
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-100 pt-4 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-500">Role</span>
              <span className="font-mono text-xs font-medium text-slate-900">{currentUser.role}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Mobile OTP</span>
              <span className={`font-medium ${currentUser.phoneVerified ? 'text-emerald-700' : 'text-amber-700'}`}>
                {currentUser.phoneVerified ? 'Verified' : 'Unverified'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">KYC Status</span>
              <span
                className={`font-medium capitalize ${
                  currentUser.kycStatus === 'approved'
                    ? 'text-emerald-700'
                    : currentUser.kycStatus === 'rejected'
                    ? 'text-rose-700'
                    : 'text-amber-700'
                }`}
              >
                {currentUser.kycStatus.replace('_', ' ')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">State / Billing</span>
              <span className="font-mono text-xs text-slate-900">{currentUser.stateCode}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 border-t border-slate-100 pt-4">
            {[
              { id: 'profile', label: 'Profile', icon: User },
              { id: 'kyc', label: 'OTP & KYC', icon: FileCheck2 },
              { id: 'notifications', label: `Alerts${unreadCount ? ` (${unreadCount})` : ''}`, icon: Bell },
              { id: 'support', label: 'Support', icon: LifeBuoy },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id as ProfileSection)}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium whitespace-nowrap ${
                    section === item.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {isDealer && (
            <button
              type="button"
              onClick={onOpenDealer}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 text-sm font-medium text-white hover:bg-slate-800"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Open dealer console
            </button>
          )}
          {isSuperAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-blue-700 text-sm font-medium text-white hover:bg-blue-800"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Open Super Admin
            </button>
          )}
        </aside>

        <div className="space-y-6 lg:col-span-8">
          {section === 'profile' && (
            <>
              <form onSubmit={handleSaveProfile} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
                <h2 className="text-lg font-semibold text-slate-900">Indian driver profile & preferences</h2>
                {saveError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{saveError}</div>}
                {saveMessage && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{saveMessage}</div>}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Full name</label>
                    <input required value={name} onChange={(e) => setName(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Mobile number (+91)</label>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98470 12345" className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Preferred Indian city</label>
                    <select value={preferredCityId} onChange={(e) => setPreferredCityId(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
                      {cities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}, {c.state} ({c.stateCode})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Language (English active; Indic ready)</label>
                    <select value={preferredLanguage} onChange={(e) => setPreferredLanguage(e.target.value as SupportedLanguage)} className="mt-1 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
                      {SUPPORTED_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label} ({l.nativeLabel}){l.code === 'en' ? '' : ' — Coming soon'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2 grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-600">Address</label>
                      <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, locality, city" className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">PIN code</label>
                      <input value={pincode} maxLength={6} onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))} placeholder="682016" className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Indian Driving Licence No.</label>
                    <input value={drivingLicenceNumber} onChange={(e) => setDrivingLicenceNumber(e.target.value.toUpperCase())} placeholder="KL07 20220012345" className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Licence valid till</label>
                    <input type="date" value={drivingLicenceExpiry} onChange={(e) => setDrivingLicenceExpiry(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm tabular-nums" />
                  </div>
                </div>

                <div className="space-y-2 border-t border-slate-100 pt-4 text-sm text-slate-700">
                  <label className="flex cursor-pointer items-center justify-between gap-4 py-1">
                    <span>Email GST invoices & confirmations</span>
                    <input type="checkbox" checked={notificationsEmail} onChange={(e) => setNotificationsEmail(e.target.checked)} className="h-4 w-4 accent-blue-700" />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-4 py-1">
                    <span>SMS pickup bay alerts (+91)</span>
                    <input type="checkbox" checked={notificationsSms} onChange={(e) => setNotificationsSms(e.target.checked)} className="h-4 w-4 accent-blue-700" />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-4 py-1">
                    <span>Pre-select zero-depreciation cover at checkout</span>
                    <input type="checkbox" checked={defaultInsurance} onChange={(e) => setDefaultInsurance(e.target.checked)} className="h-4 w-4 accent-blue-700" />
                  </label>
                </div>

                <div className="flex justify-end">
                  <button type="submit" disabled={saving} className="h-11 rounded-lg bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-55">
                    {saving ? 'Saving...' : 'Save profile'}
                  </button>
                </div>
              </form>

              <form onSubmit={handleChangePassword} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
                <h2 className="text-lg font-semibold text-slate-900">Change password</h2>
                {pwError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{pwError}</div>}
                {pwMessage && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{pwMessage}</div>}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Current password</label>
                    <PasswordInput required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">New password</label>
                    <PasswordInput required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button type="submit" disabled={pwSaving} className="h-10 rounded-lg border border-slate-200 px-5 text-sm font-medium text-slate-900 hover:bg-slate-50">
                    {pwSaving ? 'Updating...' : 'Update password'}
                  </button>
                </div>
              </form>

              <form onSubmit={handleDeleteAccount} className="space-y-4 rounded-2xl border border-rose-200 bg-rose-50/40 p-6">
                <div>
                  <h2 className="text-lg font-semibold text-rose-900">Delete account</h2>
                  <p className="mt-1 text-xs text-rose-800">
                    Permanently delete your {currentUser.role.toLowerCase().replace('_', ' ')} account and anonymize personal data. Active/confirmed bookings or sole Super Admin accounts must be resolved first.
                  </p>
                </div>
                {deleteError && <div className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm text-rose-800">{deleteError}</div>}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <label className="block text-xs font-medium text-rose-900">Confirm with current password</label>
                    <PasswordInput
                      required
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      placeholder="Enter your password"
                      className="mt-1 h-11 w-full rounded-lg border border-rose-200 bg-white px-3 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={deleteBusy}
                    className="h-11 rounded-lg bg-rose-700 px-5 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-55"
                  >
                    {deleteBusy ? 'Deleting...' : 'Delete account'}
                  </button>
                </div>
              </form>
            </>
          )}

          {section === 'kyc' && (
            <div className="space-y-6">
              {/* Mobile OTP */}
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
                      <Smartphone className="h-5 w-5 text-blue-700" aria-hidden="true" />
                      Mobile OTP verification
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      Verify your +91 mobile number for pickup alerts and booking security.
                    </p>
                  </div>
                  <span className={`text-xs font-semibold ${currentUser.phoneVerified ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {currentUser.phoneVerified ? 'Verified' : 'Pending'}
                  </span>
                </div>

                {otpError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{otpError}</div>}
                {otpNotice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{otpNotice}</div>}

                <div className="flex flex-wrap gap-3">
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98470 12345"
                    className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-sm"
                  />
                  <button
                    type="button"
                    disabled={otpBusy}
                    onClick={handleRequestOtp}
                    className="h-10 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {otpRequested ? 'Resend OTP' : 'Send OTP'}
                  </button>
                </div>

                {otpRequested && (
                  <form onSubmit={handleVerifyOtp} className="flex gap-3">
                    <input
                      required
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="6-digit OTP"
                      className="h-10 w-44 rounded-lg border border-slate-200 px-3 font-mono text-sm"
                    />
                    <button
                      type="submit"
                      disabled={otpBusy}
                      className="h-10 rounded-lg bg-blue-700 px-5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      Verify OTP
                    </button>
                  </form>
                )}
              </div>

              {/* KYC Upload */}
              <form onSubmit={handleUploadDoc} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">Driving licence & identity documents</h2>
                  <p className="mt-1 text-xs text-slate-600">
                    Vehicle handover requires an approved, unexpired Driving Licence. Documents are encrypted at rest and restricted to authorised reviewers. Aadhaar is <strong>not mandatory</strong> and is only accepted optionally.
                  </p>
                </div>
                {docError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{docError}</div>}
                {docMsg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{docMsg}</div>}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Document type</label>
                    <select value={docType} onChange={(e) => setDocType(e.target.value as CustomerDocType)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
                      <option value="driving_licence">Driving Licence (Required for pickup)</option>
                      <option value="secondary_id">Secondary ID (Passport / Voter ID / PAN)</option>
                      <option value="aadhaar_optional">Aadhaar (Optional — not required)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Document number</label>
                    <input required value={docNumber} onChange={(e) => setDocNumber(e.target.value.toUpperCase())} placeholder="KL07 20220012345" className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Expiry date (required for DL)</label>
                    <input type="date" value={docExpiry} onChange={(e) => setDocExpiry(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm tabular-nums" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">File (JPEG/PNG/WebP/PDF, max 5 MB)</label>
                    <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={handleDocFileChange} className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-medium" />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button type="submit" disabled={docBusy} className="h-10 rounded-lg bg-blue-700 px-5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                    {docBusy ? 'Uploading...' : 'Upload document'}
                  </button>
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <h3 className="text-sm font-semibold text-slate-900">Uploaded documents ({documents.length})</h3>
                  {documents.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">No KYC documents uploaded yet.</p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {documents.map((d) => (
                        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 text-xs">
                          <div>
                            <p className="font-semibold text-slate-900">
                              {d.docType.replace(/_/g, ' ').toUpperCase()} · <span className="font-mono font-normal">{d.documentNumberMasked}</span>
                            </p>
                            <p className="text-slate-500">
                              {d.expiryDate ? `Valid till ${d.expiryDate} · ` : ''}Uploaded {formatISTDateTime(d.uploadedAt)}
                              {d.reviewNotes ? ` · Note: ${d.reviewNotes}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            <span
                              className={`font-semibold capitalize ${
                                d.status === 'approved' ? 'text-emerald-700' : d.status === 'rejected' ? 'text-rose-700' : 'text-amber-700'
                              }`}
                            >
                              {d.status}
                            </span>
                            <button type="button" onClick={() => handleViewPrivateDoc(d.id)} className="font-medium text-blue-700 hover:underline">
                              Download
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </form>
            </div>
          )}

          {section === 'notifications' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-semibold text-slate-900">Alerts & notifications ({notifications.length})</h2>
              <p className="mt-1 text-xs text-slate-500">
                In-app alerts are live. Email, SMS, and push dispatch run in sandbox queue mode until external provider keys are configured.
              </p>
              <div className="mt-4 divide-y divide-slate-100">
                {notifications.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">No notifications yet.</p>
                ) : (
                  notifications.map((n) => (
                    <div key={n.id} className={`flex flex-wrap items-start justify-between gap-2 py-3 text-sm ${n.read ? 'opacity-70' : ''}`}>
                      <div>
                        <p className="font-semibold text-slate-900">
                          {n.title}{' '}
                          <span className="ml-1 font-mono text-[10px] font-normal text-slate-500 uppercase">
                            {n.channel} · {n.deliveryStatus}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600">{n.body}</p>
                        <p className="mt-1 text-[11px] text-slate-400">{formatISTDateTime(n.createdAt)}</p>
                      </div>
                      {!n.read && (
                        <button type="button" onClick={() => handleMarkRead(n.id)} className="text-xs font-medium text-blue-700 hover:underline">
                          Mark read
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {section === 'support' && (
            <div className="space-y-6">
              <form onSubmit={handleCreateTicket} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
                <h2 className="text-lg font-semibold text-slate-900">Support & emergency assistance</h2>
                <p className="text-xs text-slate-600">
                  Report booking questions, payment issues, breakdowns, or accidents. Mark urgent roadside events as Emergency priority.
                </p>
                {supportError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{supportError}</div>}
                {supportMsg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{supportMsg}</div>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <select value={ticketForm.category} onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value as SupportTicket['category'] })} className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm">
                    <option value="booking">Booking</option>
                    <option value="payment">Payment / Refund</option>
                    <option value="vehicle">Vehicle issue</option>
                    <option value="breakdown">Roadside breakdown</option>
                    <option value="accident">Accident</option>
                    <option value="kyc">KYC / Licence</option>
                    <option value="other">Other</option>
                  </select>
                  <select value={ticketForm.priority} onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value as SupportTicket['priority'] })} className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm">
                    <option value="normal">Normal priority</option>
                    <option value="high">High priority</option>
                    <option value="emergency">Emergency</option>
                  </select>
                </div>
                <input required placeholder="Subject" value={ticketForm.subject} onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })} className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm" />
                <textarea required rows={3} placeholder="Describe the issue or location..." value={ticketForm.message} onChange={(e) => setTicketForm({ ...ticketForm, message: e.target.value })} className="w-full rounded-lg border border-slate-200 p-3 text-sm" />
                <div className="flex justify-end">
                  <button type="submit" className="h-10 rounded-lg bg-blue-700 px-5 text-xs font-semibold text-white hover:bg-blue-800">
                    Submit ticket
                  </button>
                </div>
              </form>

              <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
                <h3 className="text-base font-semibold text-slate-900">Your tickets ({tickets.length})</h3>
                {tickets.length === 0 ? (
                  <p className="text-xs text-slate-500">No support tickets submitted.</p>
                ) : (
                  tickets.map((t) => (
                    <div key={t.id} className="space-y-3 rounded-xl border border-slate-200 p-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-blue-700">{t.reference}</span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="font-semibold text-slate-900">{t.subject}</span>
                        </div>
                        <span className={`font-semibold uppercase ${t.priority === 'emergency' ? 'text-rose-700' : 'text-slate-600'}`}>
                          {t.priority} · {t.status.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="space-y-2 border-t border-slate-100 pt-2">
                        {(t.messages || []).map((m) => (
                          <div key={m.id} className="rounded bg-slate-50 px-3 py-2">
                            <p className="font-medium text-slate-900">
                              {m.senderName} <span className="font-normal text-slate-400">({m.senderRole})</span>
                            </p>
                            <p className="mt-0.5 text-slate-700">{m.message}</p>
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <input
                          value={replyDrafts[t.id] || ''}
                          onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                          placeholder="Write a reply..."
                          className="h-9 flex-1 rounded-lg border border-slate-200 px-3 text-xs"
                        />
                        <button type="button" onClick={() => handleReplyTicket(t.id)} className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-medium text-white">
                          Reply
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
