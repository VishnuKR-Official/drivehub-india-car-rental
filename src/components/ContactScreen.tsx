import { useState, type FormEvent } from 'react';
import { Mail, MapPin, Phone, Send, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.ts';
import { isValidEmail } from '../lib/validation.ts';
import type { UserProfile } from '../shared/types.ts';

interface ContactScreenProps {
  currentUser: UserProfile | null;
}

export function ContactScreen({ currentUser }: ContactScreenProps) {
  const [name, setName] = useState(currentUser?.name || '');
  const [email, setEmail] = useState(currentUser?.email || '');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [resultMsg, setResultMsg] = useState('');
  const [emailDelivered, setEmailDelivered] = useState<boolean | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setResultMsg('');
    setEmailDelivered(null);

    if (name.trim().length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }
    if (!isValidEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (subject.trim().length < 3) {
      setError('Please enter a subject (at least 3 characters).');
      return;
    }
    if (message.trim().length < 10) {
      setError('Please enter a message (at least 10 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitContact({ name, email, subject, message });
      setResultMsg(`${res.message} (Reference: ${res.id})`);
      setEmailDelivered(res.emailSent);
      setSubject('');
      setMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send your message.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-12">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
          DriveHub India Support & Inquiries
        </span>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">Contact DriveHub</h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Have questions about multi-city bookings, dealer onboarding, GST invoices, or verification? Send us a message directly.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">Platform desk</h2>
          <div className="space-y-3 text-sm text-slate-600">
            <p className="flex items-start gap-2.5">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
              <span>Pan-India Self-Drive Operations (Kochi, Bengaluru, Mumbai, Delhi NCR, Chennai & 90+ hubs)</span>
            </p>
            <p className="flex items-center gap-2.5">
              <Mail className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
              <span>Support inquiries are routed to the Super Admin email & in-app inbox.</span>
            </p>
            <p className="flex items-center gap-2.5">
              <Phone className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
              <span>24×7 Trip Emergency Desk (available inside active bookings)</span>
            </p>
            <p className="flex items-start gap-2.5 pt-2 text-xs text-slate-500">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>Messages are stored securely and dispatched via configured transactional email (Resend).</span>
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2">
          <h2 className="text-base font-semibold text-slate-900">Send a message</h2>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
              {error}
            </div>
          )}

          {resultMsg && (
            <div
              role="status"
              className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                emailDelivered
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              {resultMsg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="contact-name" className="block text-xs font-medium text-slate-600">
                Your name
              </label>
              <input
                id="contact-name"
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Vishnu"
                className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="contact-email" className="block text-xs font-medium text-slate-600">
                Email address
              </label>
              <input
                id="contact-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.in"
                className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="contact-subject" className="block text-xs font-medium text-slate-600">
              Subject
            </label>
            <input
              id="contact-subject"
              type="text"
              required
              minLength={3}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Booking inquiry / Dealer partnership / Feedback"
              className="mt-1 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="contact-message" className="block text-xs font-medium text-slate-600">
              Message
            </label>
            <textarea
              id="contact-message"
              required
              minLength={10}
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write your message here (at least 10 characters)..."
              className="mt-1 w-full rounded-lg border border-slate-200 p-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-55"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Sending...' : 'Send message'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
