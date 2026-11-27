import type { FastifyBaseLogger } from 'fastify';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Config } from '../config';
import type { SettingsService } from './settings';

export interface MailMessage {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export class MailService {
  private transport?: Transporter;
  private transportKey = '';
  /** Last messages (only kept when no SMTP server is configured; useful in development/tests). */
  readonly outbox: MailMessage[] = [];

  constructor(
    private readonly config: Config,
    private readonly settings: SettingsService,
    private readonly log: FastifyBaseLogger,
  ) {}

  private smtp() {
    if (this.config.smtp) return this.config.smtp;
    const host = this.settings.get<string>('mail.host');
    if (!host) return undefined;
    return {
      host,
      port: this.settings.get<number>('mail.port'),
      secure: this.settings.get<boolean>('mail.secure'),
      user: this.settings.get<string>('mail.user') || undefined,
      password: this.settings.get<string>('mail.password') || undefined,
    };
  }

  isConfigured(): boolean {
    return !!this.smtp();
  }

  from(): string {
    const site = this.settings.get<string>('general.siteName');
    return this.config.mailFrom || this.settings.get<string>('mail.from') || `${site} <noreply@localhost>`;
  }

  private getTransport(): Transporter | undefined {
    const smtp = this.smtp();
    if (!smtp) return undefined;
    const key = JSON.stringify(smtp);
    if (!this.transport || key !== this.transportKey) {
      this.transport = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.user ? { user: smtp.user, pass: smtp.password ?? '' } : undefined,
      });
      this.transportKey = key;
    }
    return this.transport;
  }

  /** Simple branded HTML wrapper around a text message. */
  renderHtml(title: string, paragraphs: string[], action?: { label: string; url: string }): string {
    const site = escapeHtml(this.settings.get<string>('general.siteName'));
    const color = this.settings.get<string>('general.accentColor');
    const body = paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.5">${escapeHtml(p)}</p>`).join('');
    const button = action
      ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:${color};color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block">${escapeHtml(action.label)}</a></p>`
      : '';
    return `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f4f5;padding:24px;color:#18181b"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;padding:28px"><div style="font-weight:700;font-size:18px;margin-bottom:18px;color:${color}">${site}</div><h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(title)}</h1>${body}${button}</div></body></html>`;
  }

  async send(msg: MailMessage): Promise<{ delivered: boolean }> {
    const transport = this.getTransport();
    if (!transport) {
      this.outbox.push(msg);
      if (this.outbox.length > 50) this.outbox.shift();
      this.log.info({ to: msg.to, subject: msg.subject }, `E-Mail (nicht versendet, kein SMTP konfiguriert):\n${msg.text}`);
      return { delivered: false };
    }
    try {
      await transport.sendMail({ from: this.from(), to: msg.to, subject: msg.subject, text: msg.text, html: msg.html });
      return { delivered: true };
    } catch (err) {
      this.log.error({ err, to: msg.to }, 'E-Mail-Versand fehlgeschlagen');
      return { delivered: false };
    }
  }

  async verify(): Promise<{ ok: boolean; message: string }> {
    const transport = this.getTransport();
    if (!transport) return { ok: false, message: 'Kein SMTP-Server konfiguriert.' };
    try {
      await transport.verify();
      return { ok: true, message: 'Verbindung erfolgreich.' };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
}
