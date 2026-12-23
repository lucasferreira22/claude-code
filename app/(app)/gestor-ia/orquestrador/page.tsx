import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/labels";
import { statusConfigWhatsapp } from "@/lib/whatsapp-cloud";
import { configOrquestrador } from "@/lib/orquestrador/agente";
import { modeloOrquestrador, modeloTranscricao } from "@/lib/orquestrador/ia";
import {
  inscreverContaAction,
  salvarOrquestradorAction,
  testarClaudeAction,
  testarTextoAction,
  testarWhatsappAction,
} from "@/lib/actions/orquestrador";

export const dynamic = "force-dynamic";

const ROTULO_STATUS: Record<string, [string, string]> = {
  RECEBIDA: ["Recebida", "badge"],
  PROCESSANDO: ["Pensando", "badge-warning"],
  RESPONDIDA: ["Respondida", "badge-success"],
  IGNORADA: ["Ignorada", "badge"],
  AGRUPADA: ["Junto da próxima", "badge"],
  AGUARDANDO_JANELA: ["Esperando você escrever", "badge-warning"],
  ERRO: ["Erro", "badge-danger"],
  ENVIADA: ["Enviada", "badge"],
  ENTREGUE: ["Entregue", "badge-success"],
  LIDA: ["Lida", "badge-success"],
};

const ROTULO_TIPO: Record<string, string> = { image: "🖼️ imagem", audio: "🎤 áudio", document: "📄 PDF", video: "🎬 vídeo", sticker: "figurinha", template: "modelo" };

const ROTULO_ACAO: Record<string, [string, string]> = {
  PENDENTE: ["Esperando SIM", "badge-warning"],
  EXECUTANDO: ["Executando", "badge-warning"],
  EXECUTADA: ["Executada", "badge-success"],
  CANCELADA: ["Cancelada", "badge"],
  EXPIRADA: ["Expirou", "badge"],
  ERRO: ["Erro", "badge-danger"],
};

function Item({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span className={ok ? "text-status-success" : "text-status-warning"}>{ok ? "✓" : "✗"}</span>
      <span>{children}</span>
    </li>
  );
}

export default async function OrquestradorPage({ searchParams }: { searchParams: { msg?: string } }) {
  const inicioMes = new Date();
  inicioMes.setUTCDate(1);
  inicioMes.setUTCHours(3, 0, 0, 0);
  const [cfg, mensagens, acoes, uso] = await Promise.all([
    configOrquestrador(),
    prisma.orquestradorMensagem.findMany({ orderBy: { criadoEm: "desc" }, take: 40 }),
    prisma.orquestradorAcao.findMany({ orderBy: { criadoEm: "desc" }, take: 10 }),
    prisma.orquestradorMensagem.aggregate({
      where: { direcao: "ENTRADA", criadoEm: { gte: inicioMes } },
      _count: { _all: true },
      _sum: { tokensEntrada: true, tokensSaida: true, tokensCache: true },
    }),
  ]);
  const env = statusConfigWhatsapp();
  const webhook = `${(process.env.CRM_URL_PUBLICA?.trim() || "https://crm.focusdigitall.com.br").replace(/\/$/, "")}/api/whatsapp/webhook`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Orquestrador no WhatsApp</h1>
        <p className="max-w-3xl text-sm text-text-secondary">
          Converse com o Orquestrador pelo número da API oficial do WhatsApp, por texto, áudio, imagem ou PDF. Ele usa as mesmas
          ferramentas do CRM, consulta o NoBreakAds ao vivo e manda os criativos prontos para você validar. Só responde aos números cadastrados abaixo. Ação irreversível (excluir, mudar campanha, aprovar
          playbook) só roda quando você responde <strong>SIM</strong> com o código que ele mandar.
        </p>
      </div>

      {searchParams.msg && <div className="card p-3 text-sm">{searchParams.msg}</div>}

      <section className="card space-y-3 p-5 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Atendimento</h2>
          <span className={cfg.ativo ? "badge-success" : "badge"}>{cfg.ativo ? "Ligado" : "Desligado"}</span>
        </div>
        <form
          key={`${cfg.ativo}|${cfg.numeros.join(",")}|${cfg.limiteDia}|${searchParams.msg ?? ""}`}
          action={salvarOrquestradorAction}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="flex items-center gap-2">
            <input type="checkbox" name="ativo" value="1" defaultChecked={cfg.ativo} />
            Responder no WhatsApp
          </label>
          <label className="flex min-w-[16rem] flex-1 flex-col gap-1">
            <span className="text-xs text-text-muted">Seu número com DDI e DDD (vários: separe por vírgula)</span>
            <input name="numeros" defaultValue={cfg.numeros.join(", ")} placeholder="5511999998888" className="input" maxLength={500} />
          </label>
          <label className="flex w-36 flex-col gap-1">
            <span className="text-xs text-text-muted">Mensagens por dia</span>
            <input name="limite" type="number" min={1} max={500} defaultValue={cfg.limiteDia} className="input" />
          </label>
          <button type="submit" className="btn-secondary">
            Salvar
          </button>
        </form>
        <p className="text-xs text-text-muted">
          O Orquestrador age no CRM em nome de quem salvou esta configuração. O limite por dia segura o custo do Claude.
        </p>
      </section>

      <section className="card grid gap-5 p-5 text-sm md:grid-cols-2">
        <div className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Conexão com a Meta</h2>
          <ul className="space-y-1">
            <Item ok={env.token}>WHATSAPP_TOKEN</Item>
            <Item ok={env.numeroId}>WHATSAPP_PHONE_NUMBER_ID</Item>
            <Item ok={env.wabaId}>WHATSAPP_WABA_ID</Item>
            <Item ok={env.appSecret}>WHATSAPP_APP_SECRET (confere que o aviso veio mesmo da Meta)</Item>
            <Item ok={env.verifyToken}>WHATSAPP_VERIFY_TOKEN (texto que você escolhe)</Item>
          </ul>
          <p className="text-xs text-text-muted">
            No app da Meta (WhatsApp → Configuração → Webhook), use a URL de retorno <code className="break-all">{webhook}</code>,
            o mesmo texto do WHATSAPP_VERIFY_TOKEN e assine o campo <strong>messages</strong>.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <form action={testarWhatsappAction}>
              <button type="submit" className="btn-secondary" disabled={!env.token || !env.numeroId}>
                Enviar hello_world
              </button>
            </form>
            <form action={testarTextoAction}>
              <button type="submit" className="btn-secondary" disabled={!env.token || !env.numeroId}>
                Enviar texto de teste
              </button>
            </form>
            <form action={inscreverContaAction}>
              <button type="submit" className="btn-secondary" disabled={!env.token || !env.wabaId}>
                Inscrever conta no app
              </button>
            </form>
          </div>
          <p className="text-xs text-text-muted">
            Suas mensagens não aparecem em Conversa recente? Clique em <strong>Inscrever conta no app</strong>: a conta do WhatsApp
            precisa estar inscrita no app para a Meta entregar as mensagens recebidas (o app também precisa estar publicado).
          </p>
          <p className="text-xs text-text-muted">
            Número de teste da Meta: ele só começa conversa com modelo aprovado (hello_world). Texto livre só vale até 24 h depois
            da sua última mensagem. Fora disso, o aviso de criativos prontos fica guardado, ele manda o hello_world para chamar
            você e entrega o aviso assim que você responder.
          </p>
        </div>
        <div className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Cérebro (Claude)</h2>
          <p>
            Modelo: <strong>{modeloOrquestrador()}</strong>, pelo AI Gateway da Vercel (pago por uso na sua conta da Vercel).
            Áudio: <strong>{modeloTranscricao()}</strong>.
          </p>
          <p className="text-text-secondary">
            Este mês: {uso._count._all} mensagem(ns) recebida(s) ·{" "}
            {((uso._sum.tokensEntrada ?? 0) / 1000).toFixed(0)} mil tokens de entrada ·{" "}
            {((uso._sum.tokensCache ?? 0) / 1000).toFixed(0)} mil do cache · {((uso._sum.tokensSaida ?? 0) / 1000).toFixed(0)} mil de
            saída.
          </p>
          <form action={testarClaudeAction}>
            <button type="submit" className="btn-secondary">
              Testar Claude
            </button>
          </form>
        </div>
      </section>

      {acoes.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Ações com confirmação</h2>
          <div className="card divide-y divide-border-subtle text-sm">
            {acoes.map((a) => {
              const [rot, cls] = ROTULO_ACAO[a.status] ?? [a.status, "badge"];
              return (
                <div key={a.id} className="space-y-1 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cls}>{rot}</span>
                    <span className="font-mono text-xs">SIM {a.codigo}</span>
                    <span className="text-xs text-text-muted">{formatDateTime(a.criadoEm)}</span>
                  </div>
                  <p className="break-words">{a.resumo}</p>
                  {a.resultado && <p className="whitespace-pre-wrap break-words text-xs text-text-secondary">{a.resultado.slice(0, 400)}</p>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Conversa recente</h2>
        {mensagens.length === 0 ? (
          <div className="card p-4 text-sm text-text-muted">Nenhuma mensagem ainda.</div>
        ) : (
          <div className="card divide-y divide-border-subtle text-sm">
            {mensagens.map((m) => {
              const [rot, cls] = ROTULO_STATUS[m.status] ?? [m.status, "badge"];
              const ferramentas = Array.isArray(m.ferramentas) ? (m.ferramentas as string[]) : [];
              return (
                <div key={m.id} className="space-y-1 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold">{m.direcao === "ENTRADA" ? `De ${m.numero}` : "Orquestrador"}</span>
                    <span className={cls}>{rot}</span>
                    {ROTULO_TIPO[m.tipo] && <span className="text-xs text-text-secondary">{ROTULO_TIPO[m.tipo]}</span>}
                    <span className="text-xs text-text-muted">{formatDateTime(m.criadoEm)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words">{m.texto.length > 600 ? `${m.texto.slice(0, 600)}…` : m.texto}</p>
                  {ferramentas.length > 0 && (
                    <p className="text-xs text-text-muted">Ferramentas: {[...new Set(ferramentas)].join(", ")}</p>
                  )}
                  {m.erro && <p className="text-xs text-status-warning">{m.erro}</p>}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
