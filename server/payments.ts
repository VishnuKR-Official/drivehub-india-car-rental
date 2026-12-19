import crypto from 'crypto';
import { safeCompareStrings } from './auth.ts';

export interface CreateOrderInput {
  amountPaise: number;
  currency: 'INR';
  receipt: string;
  notes?: Record<string, string>;
}

export interface PaymentOrderResult {
  provider: string;
  orderId: string;
  amountPaise: number;
  currency: 'INR';
  mode: 'sandbox' | 'live';
  keyId: string | null;
  checkoutReady: boolean;
  message?: string;
}

export interface RefundRequestResult {
  providerRefundId: string;
  mode: 'sandbox' | 'live';
  status: 'pending' | 'processed';
  message?: string;
}

export interface PaymentProvider {
  readonly name: string;
  isLiveConfigured(): boolean;
  getPublicKeyId(): string | null;
  createOrder(input: CreateOrderInput): Promise<PaymentOrderResult>;
  createRefund(input: { paymentId: string; amountPaise: number; receipt: string }): Promise<RefundRequestResult>;
  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean;
  verifyWebhookSignature(rawBody: string, signature: string): boolean;
}

export class RazorpayProvider implements PaymentProvider {
  readonly name = 'razorpay';

  private getKeyId(): string {
    return process.env.RAZORPAY_KEY_ID?.trim() || '';
  }

  private getKeySecret(): string {
    return process.env.RAZORPAY_KEY_SECRET?.trim() || '';
  }

  private getWebhookSecret(): string {
    return process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';
  }

  isLiveConfigured(): boolean {
    return Boolean(this.getKeyId() && this.getKeySecret());
  }

  getPublicKeyId(): string | null {
    return this.getKeyId() || null;
  }

  async createOrder(input: CreateOrderInput): Promise<PaymentOrderResult> {
    const keyId = this.getKeyId();
    const keySecret = this.getKeySecret();

    if (!keyId || !keySecret) {
      const orderId = `order_sandbox_${crypto.randomBytes(6).toString('hex')}`;
      return {
        provider: this.name,
        orderId,
        amountPaise: input.amountPaise,
        currency: 'INR',
        mode: 'sandbox',
        keyId: null,
        checkoutReady: false,
        message:
          'Demo Payment – No real money is charged. Payment gateway credentials are not configured (sandbox pending-payment mode).',
      };
    }

    const authHeader = Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64');
    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amountPaise,
        currency: 'INR',
        receipt: input.receipt.slice(0, 40),
        notes: input.notes ?? {},
      }),
    });

    if (!response.ok) {
      throw new Error(`Razorpay order creation failed with status ${response.status}.`);
    }

    const data = (await response.json()) as { id: string; amount: number; currency: string };
    const isLive = keyId.startsWith('rzp_live_');
    return {
      provider: this.name,
      orderId: data.id,
      amountPaise: data.amount,
      currency: 'INR',
      mode: isLive ? 'live' : 'sandbox',
      keyId,
      checkoutReady: true,
      message: isLive ? undefined : 'Razorpay Test Mode – No real money is charged.',
    };
  }

  async createRefund(input: {
    paymentId: string;
    amountPaise: number;
    receipt: string;
  }): Promise<RefundRequestResult> {
    const keyId = this.getKeyId();
    const keySecret = this.getKeySecret();
    if (!keyId || !keySecret || !input.paymentId) {
      return {
        providerRefundId: `rfnd_pending_${crypto.randomBytes(5).toString('hex')}`,
        mode: 'sandbox',
        status: 'pending',
        message: 'Queued for manual/provider reconciliation (merchant keys unset).',
      };
    }

    const authHeader = Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64');
    const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(input.paymentId)}/refund`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amountPaise,
        receipt: input.receipt.slice(0, 40),
      }),
    });

    if (!response.ok) {
      throw new Error(`Razorpay refund failed with status ${response.status}.`);
    }

    const data = (await response.json()) as { id: string; status?: string };
    return {
      providerRefundId: data.id,
      mode: keyId.startsWith('rzp_live_') ? 'live' : 'sandbox',
      status: data.status === 'processed' ? 'processed' : 'pending',
    };
  }

  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
    const secret = this.getKeySecret();
    if (!secret || !orderId || !paymentId || !signature) return false;
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');
    return safeCompareStrings(signature, expected);
  }

  verifyWebhookSignature(rawBody: string, signature: string): boolean {
    const secret = this.getWebhookSecret();
    if (!secret || !rawBody || !signature) return false;
    const expected = crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest('hex');
    return safeCompareStrings(signature, expected);
  }
}

export class SandboxManualPaymentProvider implements PaymentProvider {
  readonly name = 'manual_sandbox';
  isLiveConfigured(): boolean {
    return false;
  }
  getPublicKeyId(): string | null {
    return null;
  }
  async createOrder(input: CreateOrderInput): Promise<PaymentOrderResult> {
    return {
      provider: this.name,
      orderId: `order_manual_${crypto.randomBytes(6).toString('hex')}`,
      amountPaise: input.amountPaise,
      currency: 'INR',
      mode: 'sandbox',
      keyId: null,
      checkoutReady: false,
      message: 'Demo Payment – No real money is charged. Configured for manual_sandbox demonstration mode.',
    };
  }
  async createRefund(): Promise<RefundRequestResult> {
    return {
      providerRefundId: `rfnd_manual_${crypto.randomBytes(5).toString('hex')}`,
      mode: 'sandbox',
      status: 'pending',
      message: 'Queued for manual bank/UPI settlement reconciliation.',
    };
  }
  verifyCheckoutSignature(): boolean {
    return false;
  }
  verifyWebhookSignature(): boolean {
    return false;
  }
}

export class ManualUpiPaymentProvider implements PaymentProvider {
  readonly name = 'manual_upi';
  isLiveConfigured(): boolean {
    return true;
  }
  getPublicKeyId(): string | null {
    return null;
  }
  async createOrder(input: CreateOrderInput): Promise<PaymentOrderResult> {
    const ref = `DHUPI-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    return {
      provider: this.name,
      orderId: ref,
      amountPaise: input.amountPaise,
      currency: 'INR',
      mode: 'live',
      keyId: null,
      checkoutReady: true,
      message: 'Pay via any UPI app using the reference above, then submit your 12-digit UTR for verification.',
    };
  }
  async createRefund(): Promise<RefundRequestResult> {
    return {
      providerRefundId: `rfnd_upi_${crypto.randomBytes(5).toString('hex')}`,
      mode: 'live',
      status: 'pending',
      message: 'Queued for manual UPI/bank refund settlement.',
    };
  }
  verifyCheckoutSignature(): boolean {
    return false;
  }
  verifyWebhookSignature(): boolean {
    return false;
  }
}

export function createConfiguredPaymentProvider(): PaymentProvider {
  const configured = (process.env.PAYMENT_PROVIDER || 'manual_sandbox').trim().toLowerCase();
  if (configured === 'manual_upi') {
    return new ManualUpiPaymentProvider();
  }
  if (configured === 'manual_sandbox') {
    return new SandboxManualPaymentProvider();
  }
  if (configured === 'razorpay') {
    return new RazorpayProvider();
  }
  return new SandboxManualPaymentProvider();
}

export const defaultPaymentProvider: PaymentProvider = createConfiguredPaymentProvider();
