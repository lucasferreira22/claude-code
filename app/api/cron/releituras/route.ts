import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "crypto";
import { chaveValida } from "@/lib/gestor-ia";
import { processarReleituras } from "@/lib/intervencoes";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Releitura diária D+3/D+7 das ações aplicadas. Chamada pelo agendamento da
// Vercel (Authorization: Bearer CRON_SECRET) ou com a chave do gestor.
function segredoCron(authorization: string | null) {
  const s = process.env.CRON_SECRET?.trim();
  const t = /^Bearer\s+(.+)$/i.exec(authorization ?? "")?.[1]?.trim();
  if (!s || !t) return false;
  const a = Buffer.from(s);
  const b = Buffer.from(t);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!segredoCron(auth) && !(await chaveValida(auth)))
    return NextResponse.json({ erro: "Não autorizado" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await processarReleituras()) });
  } catch (e) {
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
