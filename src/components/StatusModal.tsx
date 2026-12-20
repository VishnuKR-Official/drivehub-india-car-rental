import { AlertTriangle, CheckCircle2, Lock, RefreshCw, ShieldAlert, ShieldCheck, Sparkles, X } from 'lucide-react';

export type StatusModalKind = 'error' | 'success' | 'welcome' | 'confirm';

export interface StatusModalState {
  status: number;
  kind?: StatusModalKind;
  badge?: string;
  title?: string;
  message: string;
  details?: Array<{ label: string; value: string }>;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: () => void | Promise<void>;
  busy?: boolean;
}

interface StatusModalProps {
  modal: StatusModalState | null;
  onClose: () => void;
  onSignIn?: () => void;
}

function getStatusMetadata(modal: StatusModalState): {
  kind: StatusModalKind;
  label: string;
  defaultTitle: string;
  toneClass: string;
  badgeClass: string;
} {
  const kind: StatusModalKind = modal.kind || (modal.status >= 400 ? 'error' : 'success');

  if (kind === 'welcome') {
    return {
      kind,
      label: modal.badge || 'Signed In · DriveHub',
      defaultTitle: 'Welcome back to DriveHub',
      toneClass: 'text-slate-900',
      badgeClass: 'bg-slate-950 text-emerald-300 border-slate-800',
    };
  }

  if (kind === 'success') {
    return {
      kind,
      label: modal.badge || (modal.status >= 200 && modal.status < 300 ? `HTTP ${modal.status} · Success` : 'Completed'),
      defaultTitle: 'Action completed successfully',
      toneClass: 'text-emerald-800',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }

  if (kind === 'confirm') {
    return {
      kind,
      label: modal.badge || 'Confirmation Required',
      defaultTitle: 'Please confirm this action',
      toneClass: 'text-slate-900',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }

  const status = modal.status;
  if (status === 401) {
    return {
      kind,
      label: 'HTTP 401 · Unauthorized',
      defaultTitle: 'Session expired or authentication required',
      toneClass: 'text-amber-700',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status === 403) {
    return {
      kind,
      label: 'HTTP 403 · Forbidden',
      defaultTitle: 'Access denied',
      toneClass: 'text-rose-700',
      badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    };
  }
  if (status === 404) {
    return {
      kind,
      label: 'HTTP 404 · Not Found',
      defaultTitle: 'Requested resource not found',
      toneClass: 'text-slate-700',
      badgeClass: 'bg-slate-100 text-slate-800 border-slate-200',
    };
  }
  if (status === 409) {
    return {
      kind,
      label: 'HTTP 409 · Conflict',
      defaultTitle: 'Action conflicts with current state',
      toneClass: 'text-amber-700',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status === 429) {
    return {
      kind,
      label: 'HTTP 429 · Rate Limited',
      defaultTitle: 'Too many requests',
      toneClass: 'text-amber-700',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status >= 500) {
    return {
      kind,
      label: `HTTP ${status} · Server Error`,
      defaultTitle: 'Service temporarily unavailable',
      toneClass: 'text-rose-700',
      badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    };
  }
  return {
    kind,
    label: modal.badge || `HTTP ${status}`,
    defaultTitle: 'Request could not be completed',
    toneClass: 'text-slate-700',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-200',
  };
}

export function StatusModal({ modal, onClose, onSignIn }: StatusModalProps) {
  if (!modal) return null;
  const meta = getStatusMetadata(modal);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="status-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${meta.badgeClass}`}>
            {meta.kind === 'welcome' ? (
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            ) : meta.kind === 'success' ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            ) : meta.kind === 'confirm' ? (
              <ShieldCheck className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
            ) : modal.status === 401 ? (
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            ) : modal.status === 403 ? (
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            ) : modal.status === 429 ? (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {meta.label}
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={modal.busy}
            aria-label="Close status dialog"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <h2 id="status-modal-title" className={`mt-4 text-lg font-semibold ${meta.toneClass}`}>
          {modal.title || meta.defaultTitle}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{modal.message}</p>

        {modal.details && modal.details.length > 0 && (
          <dl className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
            {modal.details.map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">{row.label}</dt>
                <dd className="text-right font-semibold text-slate-900 tabular-nums">{row.value}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="mt-6 flex items-center justify-end gap-2">
          {meta.kind === 'error' && modal.status === 401 && onSignIn && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onSignIn();
              }}
              className="h-10 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Sign in again
            </button>
          )}
          {modal.onConfirm && (
            <button
              type="button"
              disabled={modal.busy}
              onClick={() => modal.onConfirm?.()}
              className={`h-10 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-55 ${
                meta.kind === 'confirm'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-slate-950 hover:bg-slate-800'
              }`}
            >
              {modal.busy ? 'Processing...' : modal.confirmLabel || 'Confirm'}
            </button>
          )}
          <button
            type="button"
            disabled={modal.busy}
            onClick={onClose}
            className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {modal.cancelLabel || (modal.onConfirm ? 'Cancel' : meta.kind === 'welcome' || meta.kind === 'success' ? 'Continue' : 'Dismiss')}
          </button>
        </div>
      </div>
    </div>
  );
}
