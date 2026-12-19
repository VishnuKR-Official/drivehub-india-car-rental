import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { api, setAuthToken } from '../lib/api.ts';
import { PasswordInput } from './PasswordInput.tsx';
import {
  isValidEmail,
  isValidGSTIN,
  isValidIFSC,
  isValidIndianPhone,
  isValidIndianPincode,
  isValidPAN,
  isValidPassword,
} from '../lib/validation.ts';
import { INDIAN_STATES, type AuthStateResponse, type CityHub, type UserProfile } from '../shared/types.ts';

type AuthMode = 'login' | 'register' | 'dealer_apply' | 'admin' | 'reset';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register' | 'dealer_apply' | 'admin';
  authState: AuthStateResponse;
  cities: CityHub[];
  onClose: () => void;
  onAuthenticated: (user: UserProfile) => void;
  onAuthStateChange: () => Promise<void>;
}

export function AuthModal({
  open,
  initialMode = 'login',
  authState,
  cities,
  onClose,
  onAuthenticated,
  onAuthStateChange,
}: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [passcode, setPasscode] = useState('');
  const [preferredCityId, setPreferredCityId] = useState(
    cities.find((c) => c.id === 'city-kochi')?.id || cities[0]?.id || 'city-kochi'
  );

  // Dealer application fields
  const [businessName, setBusinessName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [stateCode, setStateCode] = useState('KL');
  const [address, setAddress] = useState('');
  const [pincode, setPincode] = useState('');
  const [bankAccountSummary, setBankAccountSummary] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');

  // Password reset fields
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [resetNotice, setResetNotice] = useState('');
  const [sandboxResetToken, setSandboxResetToken] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const isAdminFirstRun = !authState.superAdminClaimed;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (mode !== 'reset' && !isValidEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    if ((mode === 'register' || mode === 'dealer_apply' || (mode === 'admin' && isAdminFirstRun)) && !isValidPassword(password)) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (mode === 'register' && phone.trim() && !isValidIndianPhone(phone)) {
      setError('Please enter a valid 10-digit Indian mobile number (+91).');
      return;
    }
    if (mode === 'dealer_apply') {
      if (!isValidIndianPhone(phone)) {
        setError('Please enter a valid 10-digit Indian business mobile number (+91).');
        return;
      }
      if (!isValidGSTIN(gstin)) {
        setError('Please enter a valid 15-character GSTIN (e.g., 32AABCM1234F1Z5).');
        return;
      }
      if (!isValidPAN(pan)) {
        setError('Please enter a valid 10-character PAN (e.g., AABCM1234F).');
        return;
      }
      if (pincode.trim() && !isValidIndianPincode(pincode)) {
        setError('PIN code must be 6 digits starting with 1-9.');
        return;
      }
      if (bankIfsc.trim() && !isValidIFSC(bankIfsc)) {
        setError('IFSC code must be 11 characters (e.g., HDFC0001234).');
        return;
      }
    }
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await api.login({ email, password });
        setAuthToken(res.token, res.refreshToken);
        onAuthenticated(res.user);
        onClose();
      } else if (mode === 'register') {
        const res = await api.register({ name, email, password, phone, preferredCityId });
        setAuthToken(res.token, res.refreshToken);
        onAuthenticated(res.user);
        onClose();
      } else if (mode === 'dealer_apply') {
        const st = INDIAN_STATES.find((s) => s.code === stateCode);
        const res = await api.applyDealer({
          ownerName: name,
          email,
          password,
          phone,
          businessName,
          legalName: legalName || businessName,
          gstin,
          pan,
          registeredState: st?.name || 'Kerala',
          registeredStateCode: stateCode,
          address,
          pincode: pincode || undefined,
          bankAccountSummary: bankAccountSummary || undefined,
          bankIfsc: bankIfsc || undefined,
        });
        setAuthToken(res.token, res.refreshToken);
        onAuthenticated(res.user);
        onClose();
      } else if (mode === 'admin') {
        if (isAdminFirstRun) {
          const res = await api.claimSuperAdmin({
            name,
            email,
            password,
            passcode: authState.superAdminEnvConfigured ? passcode : undefined,
          });
          setAuthToken(res.token, res.refreshToken);
          await onAuthStateChange();
          onAuthenticated(res.user);
          onClose();
        } else {
          const res = await api.superAdminLogin({ email, password });
          setAuthToken(res.token, res.refreshToken);
          onAuthenticated(res.user);
          onClose();
        }
      } else if (mode === 'reset') {
        if (resetStep === 'request') {
          const res = await api.requestPasswordReset(email);
          setResetNotice(res.message);
          if (res.sandboxResetToken) {
            setSandboxResetToken(res.sandboxResetToken);
            setResetToken(res.sandboxResetToken);
          }
          setResetStep('confirm');
        } else {
          await api.confirmPasswordReset({ token: resetToken, newPassword: resetNewPassword });
          setResetNotice('Password updated. You can now sign in with your new password.');
          setMode('login');
          setResetStep('request');
          setResetToken('');
          setResetNewPassword('');
          setSandboxResetToken('');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete sign-in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-6 shadow-xl sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="auth-modal-title" className="text-xl font-semibold tracking-tight text-slate-900">
              {mode === 'login' && 'Sign in to DriveHub'}
              {mode === 'register' && 'Create customer account'}
              {mode === 'dealer_apply' && 'Apply as a DriveHub dealer'}
              {mode === 'admin' && (isAdminFirstRun ? 'Set up Super Admin' : 'Super Admin sign in')}
              {mode === 'reset' && 'Reset password'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {mode === 'login' && 'Customers, dealer staff, and administrators can sign in here.'}
              {mode === 'register' && 'Book vehicles in active Indian cities with GST-compliant INR billing.'}
              {mode === 'dealer_apply' && 'Register your dealership for verification and city assignment by Super Admin.'}
              {mode === 'admin' &&
                (isAdminFirstRun
                  ? 'Claim the central Super Admin account to manage cities, dealers, assignments, and tax rules.'
                  : 'Sign in with Super Admin credentials.')}
              {mode === 'reset' && 'Request a one-time reset token and choose a new password.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
          {[
            { id: 'login', label: 'Sign in' },
            { id: 'register', label: 'Customer' },
            { id: 'dealer_apply', label: 'Dealer' },
            { id: 'admin', label: 'Admin' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMode(tab.id as AuthMode);
                setError('');
                setResetNotice('');
              }}
              className={`min-h-[36px] rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                mode === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
              {error}
            </div>
          )}
          {resetNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">
              <p>{resetNotice}</p>
              {sandboxResetToken && (
                <p className="mt-1 font-mono text-[11px] break-all">
                  Sandbox token: {sandboxResetToken}
                </p>
              )}
            </div>
          )}

          {mode === 'reset' ? (
            <div className="space-y-3">
              {resetStep === 'request' ? (
                <div>
                  <label htmlFor="reset-email" className="block text-xs font-medium text-slate-600">
                    Account email
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
                    placeholder="name@example.in"
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label htmlFor="reset-token" className="block text-xs font-medium text-slate-600">
                      Reset token
                    </label>
                    <input
                      id="reset-token"
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 font-mono text-xs focus:border-blue-600 focus:outline-none"
                      placeholder="Paste reset token"
                    />
                  </div>
                  <div>
                    <label htmlFor="reset-new-pw" className="block text-xs font-medium text-slate-600">
                      New password
                    </label>
                    <PasswordInput
                      id="reset-new-pw"
                      required
                      minLength={8}
                      value={resetNewPassword}
                      onChange={(e) => setResetNewPassword(e.target.value)}
                      className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
                      placeholder="At least 8 characters"
                    />
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              {(mode === 'register' || mode === 'dealer_apply' || (mode === 'admin' && isAdminFirstRun)) && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-medium text-slate-600">
                    {mode === 'dealer_apply' ? 'Owner full name' : 'Full name'}
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
                    placeholder="Arjun Menon"
                  />
                </div>
              )}

              {mode === 'admin' && isAdminFirstRun && authState.superAdminEnvConfigured && (
                <div>
                  <label htmlFor="auth-passcode" className="block text-xs font-medium text-slate-600">
                    Initial setup passcode
                  </label>
                  <PasswordInput
                    id="auth-passcode"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
                    placeholder="One-time onboarding passcode"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-600">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  placeholder="name@example.in"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-slate-600">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('reset');
                        setResetStep('request');
                        setError('');
                        setResetNotice('');
                      }}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <PasswordInput
                  id="auth-password"
                  required
                  minLength={mode === 'login' ? 1 : 8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  placeholder={mode === 'login' ? 'Enter password' : 'At least 8 characters'}
                />
              </div>

              {mode === 'register' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="auth-phone" className="block text-xs font-medium text-slate-600">
                      Mobile (+91)
                    </label>
                    <input
                      id="auth-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
                      placeholder="+91 98470 12345"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-city" className="block text-xs font-medium text-slate-600">
                      Preferred city
                    </label>
                    <select
                      id="auth-city"
                      value={preferredCityId}
                      onChange={(e) => setPreferredCityId(e.target.value)}
                      className="mt-1 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                    >
                      {cities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.stateCode})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {mode === 'dealer_apply' && (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Business name</label>
                      <input
                        required
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
                        placeholder="Backwater Mobility"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Phone (+91)</label>
                      <input
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
                        placeholder="+91 98470 22000"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Legal entity name</label>
                      <input
                        value={legalName}
                        onChange={(e) => setLegalName(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
                        placeholder="Backwater Mobility Pvt Ltd"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Registered state</label>
                      <select
                        value={stateCode}
                        onChange={(e) => setStateCode(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                      >
                        {INDIAN_STATES.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.name} ({s.code})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">GSTIN</label>
                      <input
                        value={gstin}
                        onChange={(e) => setGstin(e.target.value.toUpperCase())}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase"
                        placeholder="32AABCM1234F1Z5"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">PAN</label>
                      <input
                        value={pan}
                        onChange={(e) => setPan(e.target.value.toUpperCase())}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase"
                        placeholder="AABCM1234F"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-600">Registered address</label>
                      <input
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
                        placeholder="MG Road, Ernakulam, Kochi"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">PIN code</label>
                      <input
                        value={pincode}
                        maxLength={6}
                        onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm"
                        placeholder="682016"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Bank summary (optional)</label>
                      <input
                        value={bankAccountSummary}
                        onChange={(e) => setBankAccountSummary(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
                        placeholder="HDFC Current ••••1234"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">IFSC code (optional)</label>
                      <input
                        value={bankIfsc}
                        onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                        className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase"
                        placeholder="HDFC0000123"
                      />
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex h-11 w-full items-center justify-center rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {submitting
              ? 'Please wait...'
              : mode === 'reset'
              ? resetStep === 'request'
                ? 'Send reset token'
                : 'Update password'
              : mode === 'login'
              ? 'Sign in'
              : mode === 'register'
              ? 'Create customer account'
              : mode === 'dealer_apply'
              ? 'Submit dealer application'
              : isAdminFirstRun
              ? 'Claim Super Admin access'
              : 'Sign in as Super Admin'}
          </button>

          {mode === 'reset' && (
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setResetStep('request');
                setError('');
              }}
              className="w-full text-center text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Back to sign in
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
