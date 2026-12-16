import { NextResponse, type NextRequest } from "next/server";
import { rotinaAutorizada } from "@/lib/cron-auth";
import { origemDe } from "@/lib/mcp/oauth";
import { rodarDiario } from "@/lib/monitor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Rotina diária: releitura D+3/D+7, monitor cliente a cliente e calibração.
// Quando o tempo desta chamada acaba, ela chama a si mesma para continuar de
// onde parou (o progresso fica em monitor_execucoes).
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!(await rotinaAutorizada(auth))) return NextResponse.json({ erro: "Não autorizado" }, { status: 401 });
  try {
    const r = await rodarDiario({ tempoMaxMs: 48_000 });
    if (r.ocupado) return NextResponse.json({ ok: true, ocupado: true, aviso: "Outra execução já está rodando." });
    if (r.continuar) {
      // Dispara a próxima parte sem esperar por ela.
      await fetch(`${origemDe(req.headers, req.url)}/api/cron/diario`, {
        headers: { authorization: auth ?? "" },
        signal: AbortSignal.timeout(2_000),
      }).catch(() => {});
    }
    const e = r.exec;
    return NextResponse.json({
      ok: true,
      continuar: r.continuar,
      dia: e.dia,
      processados: e.processados,
      clientes: e.clientes,
      alertas: e.alertas,
      calibrados: e.calibrados,
      concluido: Boolean(e.concluidoEm),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
