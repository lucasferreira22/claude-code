import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { deleteClient, deleteNote, salvarMetasTrafego } from "@/lib/actions/clients";
import { waLink } from "@/lib/whatsapp";
import { getDemandasDoCliente } from "@/lib/todoist";
import { MetaMetrics } from "@/components/meta-metrics";
import type { MetaPeriodo } from "@/lib/meta";
import { nobreakadsConectado } from "@/lib/nobreakads-oauth";
import { vincularNobreakAds, vincularNobreakAdsEscolhido } from "@/lib/actions/nobreakads";
import { candidatosVinculo, type CandidatoNb } from "@/lib/nobreakads-sync";
import { SugestaoCard } from "@/components/sugestao-card";
import { FaixaBadge } from "@/components/auditoria-ui";
import { LimitesMonitor } from "@/components/limites-monitor";
import { DocumentosCliente } from "@/components/documentos-cliente";
import { CriativosCliente } from "@/components/criativos-cliente";
import { carregarRegras, type Calibracao, type LimitesManuais } from "@/lib/monitor";
import { selectSugestao } from "@/lib/gestor-ia";
import { NoteForm } from "@/components/note-form";
import { DeleteButton } from "@/components/delete-button";
import { StatusSelect } from "@/components/status-select";
import {
  TIPO_CONTATO_LABELS,
  TIPO_RELACAO_LABELS,
  CATEGORIA_LABELS,
  CATEGORIA_BADGE,
  stageBadgeStyle,
  formatCurrency,
  formatDate,
  formatDateTime,
} from "@/lib/labels";

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="text-sm text-text-primary">{value || "—"}</dd>
    </div>
  );
}

// O botão Aplicar (server action) pode esperar o Google concluir a alteração.
export const maxDuration = 60;

export default async function ClienteDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { meta?: string; erroCal?: string; calOk?: string; limOk?: string; nbOk?: string; nbErro?: string; docOk?: string; docErro?: string; criOk?: string; criErro?: string };
}) {
  const metaPeriodo: MetaPeriodo =
    searchParams.meta === "last_30d" || searchParams.meta === "last_7d"
      ? searchParams.meta
      : "this_month";
  const [client, stages] = await Promise.all([
    prisma.client.findUnique({
      where: { id: params.id },
      include: {
        stage: true,
        partnerAgency: true,
        responsavel: { select: { nome: true } },
        servicos: { include: { service: true } },
        contatos: true,
        notas: {
          include: { autor: { select: { nome: true } } },
          orderBy: { criadoEm: "desc" },
        },
        statusHistory: {
          include: { alteradoPor: { select: { nome: true } } },
          orderBy: { dataMudanca: "desc" },
        },
      },
    }),
    prisma.pipelineStage.findMany({
      orderBy: { ordem: "asc" },
      select: { id: true, nome: true, cor: true },
    }),
  ]);

  if (!client) notFound();

  const [nbConectado, sugestoes, auditorias, { regras: regrasMonitor }] = await Promise.all([
    nobreakadsConectado(),
    prisma.gestorSugestao
      .findMany({
        where: { clientId: client.id, status: "PENDENTE" },
        orderBy: [{ prioridade: "asc" }, { criadoEm: "desc" }],
        select: selectSugestao,
      })
      .catch(() => []),
    prisma.auditoria
      .findMany({
        where: { clientId: client.id },
        orderBy: { criadoEm: "desc" },
        take: 10,
        select: { id: true, plataforma: true, notaGeral: true, cobertura: true, status: true, criadoEm: true },
      })
      .catch(() => []),
    carregarRegras(),
  ]);
  // Cliente recorrente sem vínculo: lista os cadastros do NoBreakAds ainda
  // livres, o mais parecido primeiro, para escolher (nada é criado lá).
  let candidatosNb: CandidatoNb[] = [];
  let erroCandidatosNb: string | null = null;
  if (nbConectado && client.categoria === "RECORRENTE" && !client.nobreakAdsClientId) {
    try {
      candidatosNb = await candidatosVinculo(client.id);
    } catch (e) {
      erroCandidatosNb = e instanceof Error ? e.message : String(e);
    }
  }
  // Última auditoria de cada plataforma.
  const ultimasAud = ["META", "GOOGLE"]
    .map((p) => auditorias.find((a) => a.plataforma === p))
    .filter((a): a is (typeof auditorias)[number] => Boolean(a));

  // Demandas pendentes do cliente no Todoist (null = integração off/erro).
  const demandas = await getDemandasDoCliente(client.nomeRazaoSocial);

  const deleteAction = deleteClient.bind(null, client.id);

  const whatsappNumero = client.contatos.find(
    (c) => c.tipo === "WHATSAPP"
  )?.valor;
  const whatsappHref = waLink(
    whatsappNumero,
    "Olá! 😊 Aqui é da Focus Digital. Tudo bem?"
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/clientes"
            className="text-sm text-accent-primary hover:underline"
          >
            ← Voltar para clientes
          </Link>
          <h1 className="mt-1 flex items-center gap-3 text-2xl font-bold">
            {client.nomeRazaoSocial}
            <span className="badge" style={stageBadgeStyle(client.stage?.cor)}>
              {client.stage?.nome ?? "—"}
            </span>
            <span className={`badge ${CATEGORIA_BADGE[client.categoria]}`}>
              {CATEGORIA_LABELS[client.categoria]}
            </span>
          </h1>
          <p className="text-sm text-text-secondary">
            {TIPO_RELACAO_LABELS[client.tipoRelacao]}
            {client.partnerAgency && (
              <>
                {" · via "}
                <Link
                  href={`/agencias/${client.partnerAgency.id}`}
                  className="text-accent-primary hover:underline"
                >
                  {client.partnerAgency.nome}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {whatsappHref && (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-whatsapp"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4 fill-current"
                aria-hidden="true"
              >
                <path d="M17.5 14.4c-.3-.1-1.7-.8-1.9-.9-.3-.1-.5-.1-.6.1-.2.3-.7.9-.8 1-.2.2-.3.2-.6.1-1.5-.7-2.5-1.3-3.5-3-.3-.5.3-.4.8-1.4.1-.2 0-.4 0-.5 0-.1-.6-1.5-.9-2-.2-.5-.4-.4-.6-.5h-.5c-.2 0-.5.1-.7.3-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 5 4.3 1.9.7 2.6.8 3.5.7.6-.1 1.7-.7 1.9-1.4.2-.6.2-1.2.2-1.3-.1-.2-.3-.2-.6-.3z" />
                <path d="M12 2a10 10 0 0 0-8.5 15.3L2 22l4.8-1.5A10 10 0 1 0 12 2zm0 18a8 8 0 0 1-4.1-1.1l-.3-.2-2.9.9.9-2.8-.2-.3A8 8 0 1 1 12 20z" />
              </svg>
              WhatsApp
            </a>
          )}
          <Link href={`/clientes/${client.id}/editar`} className="btn-secondary">
            Editar
          </Link>
          <DeleteButton
            action={deleteAction}
            confirmMessage={`Excluir o cliente "${client.nomeRazaoSocial}"? Esta ação não pode ser desfeita.`}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Dados cadastrais */}
          <section className="card p-6">
            <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-text-secondary">
              Dados cadastrais
            </h2>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Field label="Nicho" value={client.nicho} />
              <Field
                label="Cidade / UF"
                value={[client.cidade, client.estado].filter(Boolean).join(" / ")}
              />
              <Field label="CNPJ" value={client.cnpj} />
              <Field label="Responsável" value={client.responsavel?.nome} />
              <Field
                label="Início do contrato"
                value={formatDate(client.dataInicioContrato)}
              />
              <Field
                label="Fim do contrato"
                value={formatDate(client.dataFimContrato)}
              />
              <Field
                label="Valor mensal"
                value={
                  <span className="sensivel">
                    {formatCurrency(
                      client.valorMensal ? Number(client.valorMensal) : null
                    )}
                  </span>
                }
              />
              <Field
                label="Custo mensal"
                value={
                  <span className="sensivel">
                    {formatCurrency(
                      client.custoMensal ? Number(client.custoMensal) : null
                    )}
                  </span>
                }
              />
              <Field
                label="Dia de vencimento"
                value={client.diaVencimento ? `Dia ${client.diaVencimento}` : null}
              />
              <Field
                label="Hospedagem"
                value={
                  client.possuiHospedagem ? (
                    client.dataRenovacao ? (
                      <>
                        Sim · renova {formatDate(client.dataRenovacao)}
                        {client.valorRenovacao ? (
                          <>
                            {" · "}
                            <span className="sensivel">
                              {formatCurrency(Number(client.valorRenovacao))}/ano
                            </span>
                          </>
                        ) : null}
                      </>
                    ) : (
                      "Sim"
                    )
                  ) : (
                    "Não"
                  )
                }
              />
              <Field
                label="Serviços"
                value={
                  client.servicos.length
                    ? client.servicos.map((s) => s.service.nome).join(", ")
                    : "—"
                }
              />
            </dl>

            {client.contatos.length > 0 && (
              <div className="mt-4 border-t border-border-subtle pt-4">
                <h3 className="mb-2 text-xs uppercase tracking-wide text-text-muted">
                  Contatos
                </h3>
                <ul className="space-y-1 text-sm">
                  {client.contatos.map((c) => (
                    <li key={c.id}>
                      <span className="text-text-secondary">
                        {TIPO_CONTATO_LABELS[c.tipo]}:
                      </span>{" "}
                      {c.valor}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {client.observacoes && (
              <div className="mt-4 border-t border-border-subtle pt-4">
                <h3 className="mb-2 text-xs uppercase tracking-wide text-text-muted">
                  Observações
                </h3>
                <p className="whitespace-pre-wrap text-sm text-text-primary">
                  {client.observacoes}
                </p>
              </div>
            )}
          </section>

          {/* Métricas do Meta (se a conta de anúncio estiver vinculada) */}
          {client.metaAdAccountId && (
            <MetaMetrics
              clientId={client.id}
              adAccountId={client.metaAdAccountId}
              periodo={metaPeriodo}
            />
          )}

          {/* Sugestões pendentes do gestor de tráfego IA */}
          {sugestoes.length > 0 && (
            <section className="card p-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">
                  Sugestões do gestor IA
                </h2>
                <Link href="/gestor-ia" className="text-sm text-accent-primary hover:underline">
                  Ver todas
                </Link>
              </div>
              <ul className="space-y-3">
                {sugestoes.map((s) => (
                  <SugestaoCard key={s.id} s={s} mostrarCliente={false} />
                ))}
              </ul>
            </section>
          )}

          {/* Metas de tráfego (Gestor IA, auditorias e monitor usam) */}
          <section className="card p-6">
            <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-text-secondary">
              Metas de tráfego
            </h2>
            <p className="mb-4 text-xs text-text-muted">
              O Gestor IA, as auditorias e o monitor comparam os resultados com estas metas. Sem CPA alvo, parte da análise fica “a confirmar”.
            </p>
            <form action={salvarMetasTrafego.bind(null, client.id)} className="grid gap-3 sm:grid-cols-5">
              <label className="text-xs text-text-secondary">
                Tipo de conta
                <select name="tipoConta" defaultValue={client.tipoConta ?? ""} className="input mt-1 w-full">
                  <option value="">—</option>
                  <option value="ECOMMERCE">E-commerce</option>
                  <option value="LEADS">Leads</option>
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="OUTRO">Outro</option>
                </select>
              </label>
              {(
                [
                  ["cpaAlvo", "CPA alvo (R$)", client.cpaAlvo],
                  ["roasAlvo", "ROAS alvo", client.roasAlvo],
                  ["ticketMedio", "Ticket médio (R$)", client.ticketMedio],
                  ["margemPct", "Margem (%)", client.margemPct],
                ] as const
              ).map(([nome, rotulo, v]) => (
                <label key={nome} className="text-xs text-text-secondary">
                  {rotulo}
                  <input
                    name={nome}
                    inputMode="decimal"
                    defaultValue={v == null ? "" : Number(v).toLocaleString("pt-BR")}
                    className="input mt-1 w-full"
                  />
                </label>
              ))}
              <div className="sm:col-span-5">
                <button type="submit" className="btn-secondary">
                  Salvar metas
                </button>
              </div>
            </form>
          </section>

          {/* Auditorias de conta (Meta/Google) */}
          <section className="card p-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Auditorias de conta</h2>
              <Link href="/gestor-ia/auditorias" className="text-sm text-accent-primary hover:underline">
                Ver todas
              </Link>
            </div>
            {ultimasAud.length === 0 ? (
              <p className="text-sm text-text-muted">
                Nenhuma auditoria ainda. Peça no Claude: “faz a auditoria Meta do {client.nomeRazaoSocial}”.
              </p>
            ) : (
              <ul className="space-y-2">
                {ultimasAud.map((a) => {
                  const nota = a.notaGeral == null ? null : Number(a.notaGeral);
                  return (
                    <li key={a.id}>
                      <Link href={`/gestor-ia/auditorias/${a.id}`} className="flex flex-wrap items-center gap-2 hover:underline">
                        <span className="font-medium">{a.plataforma === "META" ? "Meta Ads" : "Google Ads"}</span>
                        <span className="text-lg font-semibold tabular-nums">{nota == null ? "—" : nota.toLocaleString("pt-BR")}</span>
                        <FaixaBadge nota={nota} />
                        <span className="text-xs text-text-muted">
                          cobertura {Number(a.cobertura).toLocaleString("pt-BR")}% · {formatDate(a.criadoEm)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Limites do monitor diário (calibrados por cliente) */}
          {client.nobreakAdsClientId && (
            <LimitesMonitor
              clientId={client.id}
              regras={regrasMonitor}
              calibracao={(client.calibracao as Calibracao | null) ?? null}
              calibradoEm={client.calibradoEm}
              manuais={(client.limitesManuais as LimitesManuais | null) ?? null}
              cpaAlvo={client.cpaAlvo == null ? null : Number(client.cpaAlvo)}
              mensagem={searchParams?.erroCal ? `Não deu para calibrar: ${searchParams.erroCal}` : searchParams?.calOk ? "Calibração atualizada." : searchParams?.limOk ? "Ajustes salvos." : null}
            />
          )}

          {/* Vínculo com o NoBreakAds (só recorrentes) */}
          {nbConectado && client.categoria === "RECORRENTE" && (
            <section id="nobreakads" className="card space-y-3 p-4">
              <div className="text-sm">
                <span className="font-semibold text-text-primary">NoBreakAds</span>{" "}
                {client.nobreakAdsClientId ? (
                  <span className="badge badge-success">Vinculado</span>
                ) : (
                  <span className="badge badge-warning">Não vinculado</span>
                )}
                <p className="mt-1 text-xs text-text-muted">
                  {client.nobreakAdsClientId
                    ? "Pausar o cliente no funil desativa ele lá; voltar para uma etapa ativa reativa."
                    : "Escolha qual cliente do NoBreakAds corresponde a este. Só aparecem os que ainda não estão vinculados, o mais parecido primeiro. Nada é criado lá."}
                </p>
              </div>
              {searchParams?.nbOk && client.nobreakAdsClientId && (
                <p className="text-xs text-status-success">Vínculo salvo.</p>
              )}
              {searchParams?.nbErro && !client.nobreakAdsClientId && (
                <p className="text-xs text-status-error">{searchParams.nbErro}</p>
              )}
              {!client.nobreakAdsClientId && (
                <>
                  {erroCandidatosNb ? (
                    <p className="text-xs text-status-error">
                      Não foi possível listar os clientes do NoBreakAds: {erroCandidatosNb}
                    </p>
                  ) : candidatosNb.length === 0 ? (
                    <p className="text-xs text-text-muted">
                      Todos os clientes do NoBreakAds já estão vinculados a outro cliente do CRM.
                    </p>
                  ) : (
                    <form
                      action={vincularNobreakAdsEscolhido.bind(null, client.id)}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <label htmlFor="nbId" className="sr-only">
                        Cliente no NoBreakAds
                      </label>
                      <select id="nbId" name="nbId" className="input max-w-full flex-1 sm:max-w-sm" defaultValue={candidatosNb[0].id}>
                        {candidatosNb.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.trade_name}
                            {n.is_active ? "" : " (inativo)"}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className="btn-primary">
                        Vincular
                      </button>
                    </form>
                  )}
                  <form action={vincularNobreakAds.bind(null, client.id)} className="text-xs text-text-muted">
                    Não está na lista?{" "}
                    <button type="submit" className="underline hover:text-text-primary">
                      Procurar pelo mesmo nome ou cadastrar novo no NoBreakAds
                    </button>
                  </form>
                </>
              )}
            </section>
          )}

          <DocumentosCliente
            cliente={{
              id: client.id,
              nomeRazaoSocial: client.nomeRazaoSocial,
              pastaDriveId: client.pastaDriveId,
              whatsapp: client.contatos.find((c) => c.tipo === "WHATSAPP")?.valor ?? null,
            }}
            ok={searchParams?.docOk}
            erro={searchParams?.docErro}
          />

          <CriativosCliente clientId={client.id} ok={searchParams?.criOk} erro={searchParams?.criErro} />

          {/* Diário de interações */}
          <section className="card p-6">
            <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-text-secondary">
              Diário de interações
            </h2>
            <NoteForm clientId={client.id} />

            <ul className="mt-6 space-y-4">
              {client.notas.length === 0 && (
                <li className="text-sm text-text-muted">
                  Nenhuma anotação ainda.
                </li>
              )}
              {client.notas.map((nota) => {
                const del = deleteNote.bind(null, nota.id, client.id);
                return (
                  <li
                    key={nota.id}
                    className="border-l-2 border-accent-subtle-border pl-4"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-text-muted">
                        {formatDateTime(nota.criadoEm)}
                        {nota.autor?.nome && ` · ${nota.autor.nome}`}
                      </span>
                      <DeleteButton
                        action={del}
                        label="Remover"
                        confirmMessage="Remover esta anotação?"
                      />
                    </div>
                    <p className="whitespace-pre-wrap text-sm text-text-primary">
                      {nota.conteudo}
                    </p>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        {/* Coluna lateral */}
        <div className="space-y-6">
          <section className="card p-6">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-text-secondary">
              Etapa do funil
            </h2>
            <StatusSelect
              clientId={client.id}
              current={client.stageId}
              stages={stages}
            />
          </section>

          {demandas !== null && (
            <section className="card p-6">
              <h2 className="mb-3 flex items-center justify-between text-sm font-semibold uppercase tracking-wide text-text-secondary">
                Tarefas (Todoist)
                <span className="text-xs font-normal text-text-muted">
                  {demandas.length} pendente(s)
                </span>
              </h2>
              {demandas.length === 0 ? (
                <p className="text-sm text-text-muted">
                  Nenhuma demanda pendente.
                </p>
              ) : (
                <ul className="space-y-2">
                  {demandas.map((d) => (
                    <li key={d.id} className="flex items-start gap-2 text-sm">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent-primary" />
                      <div className="min-w-0">
                        <a
                          href={d.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-text-primary hover:underline"
                        >
                          {d.titulo}
                        </a>
                        {d.vencimentoLabel && (
                          <span
                            className={`ml-2 text-xs ${
                              d.emDias !== null && d.emDias < 0
                                ? "font-medium text-status-error"
                                : d.emDias === 0
                                  ? "font-medium text-status-warning"
                                  : "text-text-muted"
                            }`}
                          >
                            {d.vencimentoLabel}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="card p-6">
            <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-text-secondary">
              Histórico de etapas
            </h2>
            <ol className="space-y-4">
              {client.statusHistory.map((h) => (
                <li key={h.id} className="flex gap-3">
                  <div className="mt-1 h-2 w-2 shrink-0 rounded-full bg-accent-primary" />
                  <div>
                    <p className="text-sm text-text-primary">
                      {h.etapaAnterior ? (
                        <>
                          {h.etapaAnterior} →{" "}
                          <span className="font-medium">{h.etapaNova}</span>
                        </>
                      ) : (
                        <>
                          Cadastrado como{" "}
                          <span className="font-medium">{h.etapaNova}</span>
                        </>
                      )}
                    </p>
                    <p className="text-xs text-text-muted">
                      {formatDateTime(h.dataMudanca)}
                      {h.alteradoPor?.nome && ` · ${h.alteradoPor.nome}`}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
