import { AlertTriangle, Lock, RefreshCw, ShieldAlert, X } from 'lucide-react';

export interface StatusModalState {
  status: number;
  title?: string;
  message: string;
}

interface StatusModalProps {
  modal: StatusModalState | null;
  onClose: () => void;
  onSignIn?: () => void;
}

function getStatusMetadata(status: number): {
  label: string;
  defaultTitle: string;
  toneClass: string;
  badgeClass: string;
} {
  if (status === 401) {
    return {
      label: 'HTTP 401 · Unauthorized',
      defaultTitle: 'Session expired or authentication required',
      toneClass: 'text-amber-700',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status === 403) {
    return {
      label: 'HTTP 403 · Forbidden',
      defaultTitle: 'Access denied',
      toneClass: 'text-rose-700',
      badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    };
  }
  if (status === 404) {
    return {
      label: 'HTTP 404 · Not Found',
      defaultTitle: 'Requested resource not found',
      toneClass: 'text-slate-700',
      badgeClass: 'bg-slate-100 text-slate-800 border-slate-200',
    };
  }
  if (status === 409) {
    return {
      label: 'HTTP 409 · Conflict',
      defaultTitle: 'Action conflicts with current state',
      toneClass: 'text-amber-700',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status === 429) {
    return {
      label: 'HTTP 429 · Rate Limited',
      defaultTitle: 'Too many requests',
      toneClass: 'text-amber-700',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status >= 500) {
    return {
      label: `HTTP ${status} · Server Error`,
      defaultTitle: 'Service temporarily unavailable',
      toneClass: 'text-rose-700',
      badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    };
  }
  return {
    label: `HTTP ${status}`,
    defaultTitle: 'Request could not be completed',
    toneClass: 'text-slate-700',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-200',
  };
}

export function StatusModal({ modal, onClose, onSignIn }: StatusModalProps) {
  if (!modal) return null;
  const meta = getStatusMetadata(modal.status);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="status-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${meta.badgeClass}`}>
            {modal.status === 401 ? (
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
            aria-label="Close status dialog"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <h2 id="status-modal-title" className={`mt-4 text-lg font-semibold ${meta.toneClass}`}>
          {modal.title || meta.defaultTitle}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{modal.message}</p>

        <div className="mt-6 flex items-center justify-end gap-2">
          {modal.status === 401 && onSignIn && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onSignIn();
              }}
              className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800"
            >
              Sign in again
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
