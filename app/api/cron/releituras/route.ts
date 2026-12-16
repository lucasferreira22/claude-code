import { NextResponse, type NextRequest } from "next/server";
import { rotinaAutorizada } from "@/lib/cron-auth";
import { processarReleituras } from "@/lib/intervencoes";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Só a releitura D+3/D+7 (a rotina diária completa é /api/cron/diario).
export async function GET(req: NextRequest) {
  if (!(await rotinaAutorizada(req.headers.get("authorization"))))
    return NextResponse.json({ erro: "Não autorizado" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await processarReleituras()) });
  } catch (e) {
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
