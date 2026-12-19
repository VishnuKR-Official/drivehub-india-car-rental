import { logEvent } from './security.ts';

export interface PushSendInput {
  tokens: string[];
  title: string;
  body: string;
  eventType: string;
  data?: Record<string, string>;
}

export interface PushSendResult {
  sent: boolean;
  status: 'sent' | 'failed' | 'configuration_required';
  successCount: number;
  invalidTokens: string[];
  error?: string;
}

export function isPushConfigured(): boolean {
  return Boolean(process.env.PUSH_PROVIDER_KEY?.trim());
}

/**
 * Dispatches push notifications via Firebase Cloud Messaging (FCM).
 * Never claims delivery when PUSH_PROVIDER_KEY is missing or FCM rejects the payload.
 */
export async function sendFcmPushNotification(input: PushSendInput): Promise<PushSendResult> {
  const serverKey = process.env.PUSH_PROVIDER_KEY?.trim() || '';
  if (!serverKey) {
    return {
      sent: false,
      status: 'configuration_required',
      successCount: 0,
      invalidTokens: [],
    };
  }
  if (input.tokens.length === 0) {
    return {
      sent: false,
      status: 'configuration_required',
      successCount: 0,
      invalidTokens: [],
      error: 'No registered device tokens for user.',
    };
  }

  try {
    const response = await fetch('https://fcm.googleapis.com/fcm/send', {
      method: 'POST',
      headers: {
        Authorization: `key=${serverKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        registration_ids: input.tokens,
        notification: {
          title: input.title,
          body: input.body,
        },
        data: {
          eventType: input.eventType,
          ...(input.data || {}),
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      const msg = `FCM HTTP ${response.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`;
      logEvent('error', 'push.fcm_failed', { eventType: input.eventType, error: msg });
      return { sent: false, status: 'failed', successCount: 0, invalidTokens: [], error: msg };
    }

    const payload = (await response.json().catch(() => ({}))) as {
      success?: number;
      results?: Array<{ error?: string }>;
    };
    const invalidTokens: string[] = [];
    if (Array.isArray(payload.results)) {
      payload.results.forEach((res, idx) => {
        if (res.error === 'NotRegistered' || res.error === 'InvalidRegistration') {
          const tok = input.tokens[idx];
          if (tok) invalidTokens.push(tok);
        }
      });
    }
    const successCount = Number(payload.success || 0);
    const sent = successCount > 0;
    logEvent(sent ? 'info' : 'warn', 'push.fcm_dispatched', {
      eventType: input.eventType,
      successCount,
      invalidTokensCount: invalidTokens.length,
    });
    return {
      sent,
      status: sent ? 'sent' : 'failed',
      successCount,
      invalidTokens,
      error: sent ? undefined : 'FCM reported zero successful deliveries.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error calling FCM';
    logEvent('error', 'push.fcm_error', { eventType: input.eventType, error: msg });
    return { sent: false, status: 'failed', successCount: 0, invalidTokens: [], error: msg };
  }
}
