/**
 * Outbound email transport.
 *
 * The provider is Resend's HTTPS API. Credentials come only from environment variables and are
 * never committed. Sending stays disabled unless VR_EMAIL_ENABLED=true and a key is present, so a
 * draft can be prepared and approved without any message leaving the machine.
 *
 * "SENT" here means the provider accepted the request and returned a message id. Delivery is a
 * separate fact that only a provider webhook can confirm.
 */

export interface EmailConfig {
  enabled: boolean;
  provider: string;
  apiKey: string | null;
  from: string | null;
  testRecipient: string | null;
  webhookSecret: string | null;
}

export function emailConfig(): EmailConfig {
  return {
    enabled: process.env.VR_EMAIL_ENABLED === "true",
    provider: "RESEND",
    apiKey: process.env.RESEND_API_KEY ?? null,
    from: process.env.VR_EMAIL_FROM ?? null,
    testRecipient: process.env.VR_EMAIL_TEST_RECIPIENT ?? null,
    webhookSecret: process.env.VR_EMAIL_WEBHOOK_SECRET ?? null,
  };
}

export function configProblems(cfg: EmailConfig): string[] {
  const problems: string[] = [];
  if (!cfg.enabled) problems.push("VR_EMAIL_ENABLED is not set to true, so outbound sending is disabled.");
  if (!cfg.apiKey) problems.push("RESEND_API_KEY is not set.");
  if (!cfg.from) problems.push("VR_EMAIL_FROM is not set (a verified sender address is required by the provider).");
  return problems;
}

export async function sendEmail(opts: {
  to: string;
  subject: string;
  text: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const cfg = emailConfig();
  const problems = configProblems(cfg);
  if (problems.length) return { ok: false, error: problems.join(" ") };
  if (cfg.testRecipient && opts.to !== cfg.testRecipient) {
    return {
      ok: false,
      error: `Test mode is active (VR_EMAIL_TEST_RECIPIENT=${cfg.testRecipient}); sending to ${opts.to} is blocked.`,
    };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [opts.to],
        subject: opts.subject,
        text: opts.text,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: `Provider rejected the message (HTTP ${res.status}): ${json?.message ?? "no detail"}` };
    }
    return { ok: true, id: json?.id };
  } catch (err) {
    return { ok: false, error: `Provider request failed: ${(err as Error).message}` };
  }
}
