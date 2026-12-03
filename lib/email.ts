// Envio de e-mail pelo Gmail da agência (SMTP com "senha de app" do Google).
// Variáveis (só na Vercel): GMAIL_USER e GMAIL_APP_PASSWORD.
// SMTP_HOST/SMTP_PORT/SMTP_SECURE são opcionais (testes ou outro provedor).
import nodemailer from "nodemailer";

export function emailConfigurado(): boolean {
  return Boolean(process.env.GMAIL_USER?.trim() && process.env.GMAIL_APP_PASSWORD?.trim());
}

export async function enviarEmail(opts: {
  para: string;
  assunto: string;
  texto: string;
  html?: string;
}): Promise<void> {
  const user = process.env.GMAIL_USER?.trim();
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (!user || !pass) throw new Error("Envio de e-mail não configurado (GMAIL_USER / GMAIL_APP_PASSWORD).");

  const secure = process.env.SMTP_SECURE?.trim() !== "false";
  const transporte = nodemailer.createTransport({
    host: process.env.SMTP_HOST?.trim() || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT) || (secure ? 465 : 587),
    secure,
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  await transporte.sendMail({
    from: { name: "CRM Focus Digital", address: user },
    to: opts.para,
    subject: opts.assunto,
    text: opts.texto,
    html: opts.html,
  });
}
