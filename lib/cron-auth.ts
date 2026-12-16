import { timingSafeEqual } from "crypto";
import { chaveValida } from "@/lib/gestor-ia";

// Rotinas agendadas: a Vercel manda "Authorization: Bearer CRON_SECRET";
// a chave do gestor também vale (chamada manual).
export function segredoCron(authorization: string | null) {
  const s = process.env.CRON_SECRET?.trim();
  const t = /^Bearer\s+(.+)$/i.exec(authorization ?? "")?.[1]?.trim();
  if (!s || !t) return false;
  const a = Buffer.from(s);
  const b = Buffer.from(t);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function rotinaAutorizada(authorization: string | null) {
  return segredoCron(authorization) || (await chaveValida(authorization));
}
