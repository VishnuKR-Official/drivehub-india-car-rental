export interface RazorpayCheckoutSuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', handler: (resp: { error?: { description?: string; reason?: string } }) => void): void;
}

interface RazorpayConstructor {
  new (options: Record<string, unknown>): RazorpayInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let scriptPromise: Promise<void> | null = null;

export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Browser environment required.'));
  if (window.Razorpay) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Unable to load Razorpay Checkout.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Unable to load Razorpay Checkout script.'));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export async function openRazorpayCheckout(input: {
  keyId: string;
  orderId: string;
  amountPaise: number;
  bookingReference: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
}): Promise<RazorpayCheckoutSuccess> {
  await loadRazorpayCheckoutScript();
  const RazorpayCtor = window.Razorpay;
  if (!RazorpayCtor) {
    throw new Error('Razorpay Checkout SDK unavailable.');
  }

  return new Promise<RazorpayCheckoutSuccess>((resolve, reject) => {
    let settled = false;
    const rzp = new RazorpayCtor({
      key: input.keyId,
      amount: input.amountPaise,
      currency: 'INR',
      name: 'DriveHub India',
      description: input.keyId.startsWith('rzp_test_')
        ? `Razorpay Test Mode – Booking ${input.bookingReference}`
        : `Booking ${input.bookingReference}`,
      order_id: input.orderId,
      prefill: {
        name: input.customerName,
        email: input.customerEmail,
        contact: input.customerPhone || undefined,
      },
      notes: {
        bookingReference: input.bookingReference,
      },
      theme: { color: '#1d4ed8' },
      handler: (response: RazorpayCheckoutSuccess) => {
        if (settled) return;
        settled = true;
        resolve(response);
      },
      modal: {
        ondismiss: () => {
          if (settled) return;
          settled = true;
          reject(new Error('Payment window closed before completion. You can retry payment from My Bookings.'));
        },
      },
    });

    rzp.on('payment.failed', (resp) => {
      if (settled) return;
      settled = true;
      reject(new Error(resp?.error?.description || 'Razorpay test payment failed. Please retry.'));
    });

    rzp.open();
  });
}
