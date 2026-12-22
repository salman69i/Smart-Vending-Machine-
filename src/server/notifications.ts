import crypto from 'node:crypto';
import type { PrismaClient } from '../db/index.js';

const GATEWAY_TIMEOUT_MS = 12_000;

function trimEnv(name: string): string {
  return (process.env[name] || '').trim();
}

export interface DispatchResult {
  ok: boolean;
  provider: string;
  mocked?: boolean;
  externalId?: string;
  error?: string;
}

/**
 * Formats Bangladesh phone numbers to "8801XXXXXXXXX" (no leading "+") for SSL Wireless / BulkSMSBD.
 */
export function formatBdMsisdnNoPlus(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.startsWith('8801')) return digits;
  if (digits.startsWith('01') && digits.length === 11) return `88${digits}`;
  return digits;
}

export async function sendSms(params: {
  toPhone: string;
  message: string;
  trackingId?: string;
}): Promise<DispatchResult> {
  const provider = (trimEnv('SMS_PROVIDER') || 'mock').toLowerCase();
  const apiKey = trimEnv('SMS_API_KEY');
  const senderId = trimEnv('SMS_SENDER_ID') || 'WashFlowBD';
  const msisdn = formatBdMsisdnNoPlus(params.toPhone);
  const csmsId = params.trackingId || `WF-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  if (provider === 'mock') {
    return { ok: true, provider: 'mock', mocked: true, externalId: csmsId };
  }

  if (!apiKey) {
    return {
      ok: false,
      provider,
      error: `SMS_API_KEY is missing for provider "${provider}"`,
    };
  }

  if (provider === 'sslwireless') {
    const res = await fetch('https://smsplus.sslwireless.com/api/v3/send-sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        api_token: apiKey,
        sid: senderId,
        msisdn,
        sms: params.message,
        csms_id: csmsId,
      }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      status_code?: number;
      error_message?: string;
      smsinfo?: Array<{ reference_id?: string }>;
    };
    const ok = res.ok && (data.status === 'SUCCESS' || data.status_code === 200);
    return {
      ok,
      provider: 'sslwireless',
      externalId: data.smsinfo?.[0]?.reference_id || csmsId,
      error: ok ? undefined : data.error_message || `HTTP ${res.status}`,
    };
  }

  if (provider === 'bulksmsbd') {
    const url = new URL('https://bulksmsbd.net/api/smsapi');
    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('type', 'text');
    url.searchParams.set('number', msisdn);
    url.searchParams.set('senderid', senderId);
    url.searchParams.set('message', params.message);

    const res = await fetch(url.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as {
      response_code?: number;
      success_message?: string;
      error_message?: string;
    };
    const ok = res.ok && data.response_code === 202;
    return {
      ok,
      provider: 'bulksmsbd',
      externalId: csmsId,
      error: ok ? undefined : data.error_message || `response_code=${data.response_code ?? res.status}`,
    };
  }

  return {
    ok: false,
    provider,
    error: `Unsupported SMS_PROVIDER: ${provider}`,
  };
}

export async function sendEmail(params: {
  toEmail: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<DispatchResult> {
  const provider = (trimEnv('EMAIL_PROVIDER') || 'mock').toLowerCase();
  const from = trimEnv('EMAIL_FROM') || 'no-reply@washflowbd.com';

  if (provider === 'mock') {
    return { ok: true, provider: 'mock', mocked: true };
  }

  if (provider === 'resend') {
    const apiKey = trimEnv('RESEND_API_KEY');
    if (!apiKey) {
      return { ok: false, provider: 'resend', error: 'RESEND_API_KEY is missing' };
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from,
        to: [params.toEmail],
        subject: params.subject,
        text: params.text,
        ...(params.html ? { html: params.html } : {}),
      }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    return {
      ok: res.ok && Boolean(data.id),
      provider: 'resend',
      externalId: data.id,
      error: res.ok ? undefined : data.message || `HTTP ${res.status}`,
    };
  }

  if (provider === 'smtp') {
    const host = trimEnv('SMTP_HOST');
    if (!host) {
      return { ok: false, provider: 'smtp', error: 'SMTP_HOST is missing' };
    }
    // Dynamic import keeps nodemailer optional until SMTP is selected in production.
    return {
      ok: false,
      provider: 'smtp',
      error: 'Install nodemailer or switch EMAIL_PROVIDER=resend to send SMTP emails',
    };
  }

  return { ok: false, provider, error: `Unsupported EMAIL_PROVIDER: ${provider}` };
}

export function isWebPushConfigured(): boolean {
  return Boolean(trimEnv('VAPID_PUBLIC_KEY') && trimEnv('VAPID_PRIVATE_KEY'));
}

export async function dispatchNotificationById(
  prisma: PrismaClient,
  notificationId: string
): Promise<DispatchResult> {
  const notif = await prisma.notification.findUnique({
    where: { id: notificationId },
    include: {
      user: {
        select: { id: true, phone: true, email: true, preferredLang: true, deletedAt: true },
      },
    },
  });

  if (!notif) {
    return { ok: false, provider: 'none', error: 'Notification not found' };
  }
  if (notif.status !== 'PENDING') {
    return { ok: true, provider: 'noop' };
  }

  const title = notif.user?.preferredLang === 'bn' && notif.titleBn ? notif.titleBn : notif.title;
  const body = notif.user?.preferredLang === 'bn' && notif.bodyBn ? notif.bodyBn : notif.body;

  let result: DispatchResult = { ok: true, provider: 'in_app' };

  if (notif.channel === 'SMS') {
    if (!notif.user?.phone || notif.user.deletedAt) {
      result = { ok: false, provider: 'sms', error: 'Recipient phone unavailable' };
    } else {
      result = await sendSms({
        toPhone: notif.user.phone,
        message: `${title}: ${body}`,
        trackingId: notif.id,
      });
    }
  } else if (notif.channel === 'EMAIL') {
    if (!notif.user?.email || notif.user.deletedAt) {
      result = { ok: false, provider: 'email', error: 'Recipient email unavailable' };
    } else {
      result = await sendEmail({
        toEmail: notif.user.email,
        subject: title,
        text: body,
      });
    }
  } else if (notif.channel === 'PUSH') {
    if (!isWebPushConfigured()) {
      result = {
        ok: process.env.NODE_ENV !== 'production',
        provider: 'web-push',
        mocked: process.env.NODE_ENV !== 'production',
        error:
          process.env.NODE_ENV === 'production'
            ? 'VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not configured'
            : undefined,
      };
    } else {
      const subs = notif.userId
        ? await prisma.pushSubscription.findMany({ where: { userId: notif.userId } })
        : [];
      result = { ok: true, provider: 'web-push', externalId: `queued:${subs.length}` };
    }
  }

  await prisma.notification.update({
    where: { id: notif.id },
    data: {
      status: result.ok ? 'SENT' : 'FAILED',
      sentAt: result.ok ? new Date() : null,
      metadata: {
        ...((notif.metadata as Record<string, unknown> | null) ?? {}),
        dispatchProvider: result.provider,
        ...(result.externalId ? { externalId: result.externalId } : {}),
        ...(result.error ? { dispatchError: result.error } : {}),
      },
    },
  });

  if (!result.ok) {
    throw new Error(result.error || `Notification dispatch failed via ${result.provider}`);
  }
  return result;
}
