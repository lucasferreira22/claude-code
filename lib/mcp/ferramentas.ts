// Ferramentas do conector do CRM no Claude (servidor MCP em /api/mcp).
// Cada ferramenta valida a entrada (zod), age em nome do usuário que
// autorizou a conexão e devolve JSON simples (valores em reais, datas
// AAAA-MM-DD). As regras são as mesmas das telas do CRM.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { Prisma, type Categoria, type PaymentStatus, type TipoContato } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  num,
  proximosVencimentos,
  summarize,
  type FinanceClient,
} from "@/lib/finance";
import {
  contagemPorCategoria,
  custoAvulsasDoMes,
  diaVencimentoDe,
  faturamentoAvulsasDoMes,
  venceEm,
} from "@/lib/custom-charges";
import { CATEGORIA_LABELS, STAGE_PRESET_COLORS, currentCompetencia } from "@/lib/labels";
import { dataVencimentoAtraso, listarAtrasados } from "@/lib/atrasados";
import { candidatosVinculo, sincronizarCadastro, sincronizarEtapa, vincularExistente } from "@/lib/nobreakads-sync";
import { descreverAcao, acaoSchema } from "@/lib/gestor-ia";
import { confirmarAcaoSugestao, prepararAcaoSugestao } from "@/lib/gestor-aplicar";
import { getTarefasOperacional, todoistConfigurado } from "@/lib/todoist";
import {
  ErroPlaybook,
  listarItens,
  listarPropostas,
  lerItem,
  proporMudanca,
  resolverProposta,
  TIPOS_ITEM,
  TIPOS_PROPOSTA,
} from "@/lib/playbook";
import {
  calibrarCliente,
  CAMPOS_MANUAIS,
  carregarRegras,
  limitesEfetivos,
  PREFIXO_ALERTA,
  rodarDiario,
  type Calibracao,
  type LimitesManuais,
} from "@/lib/monitor";
import { placar, processarReleituras, rotuloRecomendacao, VEREDITO_LABEL, type Leitura } from "@/lib/intervencoes";
import {
  carregarCatalogo,
  controlesDe,
  ErroAuditoria,
  ESTADO_LABEL,
  faixaDe,
  pilaresDe,
  PLATAFORMAS,
  QUADRANTES,
  registrarAuditoria,
  registroSchema,
  SEV_LABEL,
  STATUS_LABEL,
} from "@/lib/auditoria";

import {
  ErroDocumento,
  ROTULO_DOCUMENTO,
  ROTULO_STATUS_DOC,
  TIPOS_DOCUMENTO,
  arquivoSchema,
  atualizarPerfil,
  carregarPerfil,
  concluirDocumento,
  contextoDocumento,
  criarBriefing,
  definirPastaCliente,
  linkPastaDrive,
  pedirDocumento,
  perfilKit,
  removerDocumento,
} from "@/lib/documentos";

import { contextoRevisao, ultimasRevisoes } from "@/lib/revisao-playbook";

export type Contexto = { userId: string; userNome: string; origem: string };

export class ErroFerramenta extends Error {}

type Ferramenta = {
  nome: string;
  titulo: string;
  descricao: string;
  entrada: z.ZodObject<z.ZodRawShape>;
  somenteLeitura?: boolean;
  destrutiva?: boolean;
  executar: (args: any, ctx: Contexto) => Promise<unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const dia = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const reais = (v: unknown) => {
  const n = num(v);
  return n == null ? null : Math.round(n * 100) / 100;
};
const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

function revalidar(...caminhos: string[]) {
  for (const c of caminhos) {
    try {
      revalidatePath(c);
    } catch {
      // fora de uma requisição (testes): ignora
    }
  }
}

const competenciaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}$/, "Use AAAA-MM")
  .describe("Mês no formato AAAA-MM (padrão: mês atual)");
const dataSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use AAAA-MM-DD");
const confirmar = z
  .boolean()
  .optional()
  .describe("Obrigatório true para executar. Só envie depois que o usuário confirmar explicitamente.");

function exigirConfirmacao(c: boolean | undefined, oQue: string) {
  if (c !== true)
    throw new ErroFerramenta(
      `Ação irreversível: ${oQue}. Confirme com o usuário e chame de novo com confirmar=true.`
    );
}

// Acha um registro por id ou nome (sem acento/maiúsculas). Nome ambíguo vira
// erro com as opções, para o Claude perguntar ao usuário.
function acharPorNome<T extends { id: string }>(
  itens: T[],
  ref: string,
  nomeDe: (t: T) => string,
  tipo: string
): T {
  const porId = itens.find((i) => i.id === ref);
  if (porId) return porId;
  const alvo = normalizar(ref);
  const exatos = itens.filter((i) => normalizar(nomeDe(i)) === alvo);
  if (exatos.length === 1) return exatos[0];
  const parecidos = exatos.length ? exatos : itens.filter((i) => normalizar(nomeDe(i)).includes(alvo));
  if (parecidos.length === 1) return parecidos[0];
  if (!parecidos.length) throw new ErroFerramenta(`${tipo} "${ref}" não encontrado(a).`);
  throw new ErroFerramenta(
    `Mais de um(a) ${tipo} corresponde a "${ref}": ${parecidos
      .slice(0, 10)
      .map((p) => `${nomeDe(p)} (id ${p.id})`)
      .join("; ")}. Use o id.`
  );
}

async function acharCliente(ref: string) {
  const todos = await prisma.client.findMany({ select: { id: true, nomeRazaoSocial: true } });
  return acharPorNome(todos, ref, (c) => c.nomeRazaoSocial, "Cliente");
}
async function acharEtapa(ref: string) {
  const todas = await prisma.pipelineStage.findMany({ select: { id: true, nome: true, ordem: true } });
  return acharPorNome(todas, ref, (e) => e.nome, "Etapa");
}
async function acharUsuario(ref: string) {
  const todos = await prisma.user.findMany({ select: { id: true, nome: true, email: true } });
  const porEmail = todos.find((u) => u.email.toLowerCase() === ref.toLowerCase());
  return porEmail ?? acharPorNome(todos, ref, (u) => u.nome, "Usuário");
}
async function acharAgencia(ref: string) {
  const todas = await prisma.partnerAgency.findMany({ select: { id: true, nome: true } });
  return acharPorNome(todas, ref, (a) => a.nome, "Agência");
}
async function acharServico(ref: string) {
  const todos = await prisma.service.findMany({ select: { id: true, nome: true } });
  return acharPorNome(todos, ref, (s) => s.nome, "Serviço");
}
async function acharCategoriaAvulsa(ref: string) {
  const todas = await prisma.chargeCategory.findMany({ select: { id: true, nome: true } });
  return acharPorNome(todas, ref, (c) => c.nome, "Aba de cobrança");
}

const financeSelect = {
  id: true,
  nomeRazaoSocial: true,
  categoria: true,
  stageId: true,
  stage: { select: { contaComoAtivo: true } },
  tipoRelacao: true,
  valorMensal: true,
  custoMensal: true,
  diaVencimento: true,
  dataRenovacao: true,
  valorRenovacao: true,
} as const;

async function clientesFinanceiros(): Promise<FinanceClient[]> {
  const rows = await prisma.client.findMany({ select: financeSelect });
  return rows.map((r) => ({ ...r, contaComoAtivo: r.stage?.contaComoAtivo ?? false }));
}

const url = (ctx: Contexto, caminho: string) => `${ctx.origem}${caminho}`;

// ---------------------------------------------------------------------------
// Campos do cliente (criar/atualizar)
// ---------------------------------------------------------------------------
const camposCliente = {
  categoria: z.enum(["RECORRENTE", "PONTUAL", "HOSPEDAGEM"]).optional(),
  tipo_relacao: z.enum(["DIRETO", "PARCERIA"]).optional().describe("DIRETO (padrão) ou PARCERIA (via agência)"),
  agencia: z.string().nullable().optional().describe("Agência parceira (nome ou id), quando PARCERIA"),
  responsavel: z.string().nullable().optional().describe("Responsável interno (nome, e-mail ou id)"),
  etapa: z.string().optional().describe("Etapa do funil (nome ou id)"),
  nicho: z.string().nullable().optional(),
  cnpj: z.string().nullable().optional(),
  cidade: z.string().nullable().optional(),
  estado: z.string().nullable().optional(),
  valor_mensal: z.number().nonnegative().nullable().optional().describe("Mensalidade em reais"),
  custo_mensal: z.number().nonnegative().nullable().optional().describe("Custo mensal em reais"),
  dia_vencimento: z.number().int().min(1).max(31).nullable().optional(),
  data_inicio_contrato: dataSchema.nullable().optional(),
  data_fim_contrato: dataSchema.nullable().optional(),
  possui_hospedagem: z.boolean().optional(),
  data_renovacao: dataSchema.nullable().optional().describe("Próxima renovação da hospedagem"),
  valor_renovacao: z.number().nonnegative().nullable().optional().describe("Valor anual da hospedagem"),
  meta_ad_account_id: z.string().nullable().optional(),
  observacoes: z.string().nullable().optional(),
  whatsapp: z.string().nullable().optional().describe("Vazio ou null remove"),
  telefone: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  servicos: z.array(z.string()).optional().describe("Lista completa de serviços (nomes ou ids); substitui os atuais"),
  tipo_conta: z.enum(["ECOMMERCE", "LEADS", "WHATSAPP", "OUTRO"]).nullable().optional().describe("Tipo de conta de anúncio"),
  cpa_alvo: z.number().nonnegative().nullable().optional().describe("CPA alvo em reais"),
  roas_alvo: z.number().nonnegative().nullable().optional(),
  ticket_medio: z.number().nonnegative().nullable().optional().describe("Ticket médio em reais"),
  margem_pct: z.number().min(0).max(100).nullable().optional().describe("Margem de contribuição em %"),
};

type CamposCliente = { [K in keyof typeof camposCliente]?: z.infer<(typeof camposCliente)[K]> };

async function dadosCliente(a: CamposCliente) {
  const d: Prisma.ClientUncheckedUpdateInput = {};
  const vazio = (v: string | null | undefined) => (v == null || v.trim() === "" ? null : v.trim());
  if (a.categoria !== undefined) d.categoria = a.categoria;
  if (a.tipo_relacao !== undefined) d.tipoRelacao = a.tipo_relacao;
  if (a.agencia !== undefined) d.partnerAgencyId = a.agencia ? (await acharAgencia(a.agencia)).id : null;
  if (a.responsavel !== undefined) d.responsavelId = a.responsavel ? (await acharUsuario(a.responsavel)).id : null;
  for (const [campo, chave] of [
    ["nicho", "nicho"],
    ["cnpj", "cnpj"],
    ["cidade", "cidade"],
    ["estado", "estado"],
    ["meta_ad_account_id", "metaAdAccountId"],
    ["observacoes", "observacoes"],
  ] as const)
    if (a[campo] !== undefined) (d as Record<string, unknown>)[chave] = vazio(a[campo]);
  if (a.valor_mensal !== undefined) d.valorMensal = a.valor_mensal;
  if (a.custo_mensal !== undefined) d.custoMensal = a.custo_mensal;
  if (a.dia_vencimento !== undefined) d.diaVencimento = a.dia_vencimento;
  if (a.data_inicio_contrato !== undefined)
    d.dataInicioContrato = a.data_inicio_contrato ? new Date(a.data_inicio_contrato) : null;
  if (a.data_fim_contrato !== undefined) d.dataFimContrato = a.data_fim_contrato ? new Date(a.data_fim_contrato) : null;
  if (a.possui_hospedagem !== undefined) d.possuiHospedagem = a.possui_hospedagem;
  if (a.data_renovacao !== undefined) d.dataRenovacao = a.data_renovacao ? new Date(a.data_renovacao) : null;
  if (a.valor_renovacao !== undefined) d.valorRenovacao = a.valor_renovacao;
  if (a.tipo_conta !== undefined) d.tipoConta = a.tipo_conta;
  if (a.cpa_alvo !== undefined) d.cpaAlvo = a.cpa_alvo;
  if (a.roas_alvo !== undefined) d.roasAlvo = a.roas_alvo;
  if (a.ticket_medio !== undefined) d.ticketMedio = a.ticket_medio;
  if (a.margem_pct !== undefined) d.margemPct = a.margem_pct;
  return d;
}

async function servicosIds(lista: string[]) {
  const ids: string[] = [];
  for (const s of lista) ids.push((await acharServico(s)).id);
  return [...new Set(ids)];
}

const CONTATOS: [keyof CamposCliente, TipoContato][] = [
  ["whatsapp", "WHATSAPP"],
  ["telefone", "TELEFONE"],
  ["email", "EMAIL"],
];

// ---------------------------------------------------------------------------
// Ferramentas
// ---------------------------------------------------------------------------
export const FERRAMENTAS: Ferramenta[] = [
  // ===================== LEITURA =====================
  {
    nome: "crm_resumo",
    titulo: "Resumo do CRM (painel)",
    descricao:
      "Visão geral como no Painel: faturamento, custo e lucro do mês, clientes ativos por categoria, pagamentos atrasados, próximos vencimentos (14 dias) e sugestões pendentes do Gestor IA.",
    entrada: z.object({}),
    somenteLeitura: true,
    async executar(_a, ctx) {
      const competencia = currentCompetencia();
      const [clients, pagamentos, avulsas, pendentesGestor] = await Promise.all([
        clientesFinanceiros(),
        prisma.payment.findMany({ where: { competencia }, select: { clientId: true, valor: true, valorPago: true, status: true } }),
        prisma.customCharge.findMany({
          where: { ativo: true },
          select: { clientId: true, valor: true, custo: true, tipo: true, recorrencia: true, primeiroVencimento: true, ativo: true },
        }),
        prisma.gestorSugestao.count({ where: { status: "PENDENTE" } }),
      ]);
      const resumo = summarize(clients, new Map(pagamentos.map((p) => [p.clientId, Number(p.valor)])));
      const avulsasMes = faturamentoAvulsasDoMes(avulsas, competencia);
      const faturamento = resumo.faturamentoMensal + avulsasMes;
      const custo = resumo.custoMensal + custoAvulsasDoMes(avulsas, competencia);
      const contagem = contagemPorCategoria(resumo.idsPorCategoria, avulsas, competencia);
      const atrasados = await listarAtrasados(competencia, clients);
      const recebido = pagamentos.reduce((t, p) => t + (p.status === "PAGO" ? Number(p.valor) : Number(p.valorPago ?? 0)), 0);
      return {
        competencia,
        faturamentoDoMes: reais(faturamento),
        dosQuaisCobrancasAvulsas: reais(avulsasMes),
        custoDoMes: reais(custo),
        lucroDoMes: reais(faturamento - custo),
        clientesAtivosPorCategoria: Object.fromEntries(
          (Object.keys(contagem) as Categoria[]).map((c) => [CATEGORIA_LABELS[c], contagem[c]])
        ),
        mensalidadesDoMes: {
          lancadas: pagamentos.length,
          valorLancado: reais(pagamentos.reduce((t, p) => t + Number(p.valor), 0)),
          recebido: reais(recebido),
        },
        pagamentosAtrasados: {
          quantidade: atrasados.length,
          total: reais(atrasados.reduce((t, a) => t + a.valor, 0)),
          itens: atrasados.slice(0, 30).map((a) => ({
            cliente: a.clienteNome,
            clienteId: a.clienteId,
            tipo: a.label,
            competencia: a.competencia,
            venceuEm: dia(new Date(dataVencimentoAtraso(a))),
            valorEmAberto: reais(a.valor),
          })),
        },
        proximosVencimentos14Dias: proximosVencimentos(clients, 14).map((v) => ({
          cliente: v.nome,
          clienteId: v.clientId,
          tipo: v.tipo === "MENSAL" ? "Mensalidade" : "Renovação de hospedagem",
          data: dia(v.data),
          emDias: v.emDias,
          valor: reais(v.valor),
        })),
        sugestoesPendentesGestorIA: pendentesGestor,
        painel: url(ctx, "/painel"),
      };
    },
  },
  {
    nome: "clientes_buscar",
    titulo: "Buscar clientes",
    descricao:
      "Lista clientes com filtros (nome, categoria, etapa, tipo de relação, nicho, responsável, só ativos). Use antes de agir num cliente para pegar o id.",
    entrada: z.object({
      busca: z.string().optional().describe("Trecho do nome/razão social"),
      categoria: z.enum(["RECORRENTE", "PONTUAL", "HOSPEDAGEM"]).optional(),
      etapa: z.string().optional().describe("Nome ou id da etapa do funil"),
      tipo_relacao: z.enum(["DIRETO", "PARCERIA"]).optional(),
      nicho: z.string().optional(),
      responsavel: z.string().optional().describe("Nome, e-mail ou id"),
      somente_ativos: z.boolean().optional().describe("Só clientes em etapas que contam como ativo"),
      com_hospedagem: z.boolean().optional(),
      limite: z.number().int().min(1).max(500).optional().describe("Padrão 100"),
    }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const where: Prisma.ClientWhereInput = {};
      if (a.busca) where.nomeRazaoSocial = { contains: a.busca, mode: "insensitive" };
      if (a.categoria) where.categoria = a.categoria;
      if (a.etapa) where.stageId = (await acharEtapa(a.etapa)).id;
      if (a.tipo_relacao) where.tipoRelacao = a.tipo_relacao;
      if (a.nicho) where.nicho = { contains: a.nicho, mode: "insensitive" };
      if (a.responsavel) where.responsavelId = (await acharUsuario(a.responsavel)).id;
      if (a.somente_ativos) where.stage = { contaComoAtivo: true };
      if (a.com_hospedagem !== undefined) where.possuiHospedagem = a.com_hospedagem;
      const [total, rows] = await Promise.all([
        prisma.client.count({ where }),
        prisma.client.findMany({
          where,
          orderBy: { nomeRazaoSocial: "asc" },
          take: a.limite ?? 100,
          select: {
            id: true,
            nomeRazaoSocial: true,
            categoria: true,
            tipoRelacao: true,
            nicho: true,
            cidade: true,
            estado: true,
            valorMensal: true,
            diaVencimento: true,
            possuiHospedagem: true,
            dataRenovacao: true,
            stage: { select: { nome: true, contaComoAtivo: true } },
            responsavel: { select: { nome: true } },
            partnerAgency: { select: { nome: true } },
          },
        }),
      ]);
      return {
        total,
        mostrando: rows.length,
        clientes: rows.map((c) => ({
          id: c.id,
          nome: c.nomeRazaoSocial,
          categoria: c.categoria,
          etapa: c.stage?.nome ?? null,
          ativo: c.stage?.contaComoAtivo ?? false,
          tipoRelacao: c.tipoRelacao,
          agencia: c.partnerAgency?.nome ?? null,
          nicho: c.nicho,
          cidade: [c.cidade, c.estado].filter(Boolean).join("/") || null,
          mensalidade: reais(c.valorMensal),
          diaVencimento: c.diaVencimento,
          hospedagem: c.possuiHospedagem ? { renovacao: dia(c.dataRenovacao) } : null,
          responsavel: c.responsavel?.nome ?? null,
          url: url(ctx, `/clientes/${c.id}`),
        })),
      };
    },
  },
  {
    nome: "cliente_detalhes",
    titulo: "Detalhes de um cliente",
    descricao:
      "Ficha completa de um cliente: cadastro, contatos, serviços, financeiro (mensalidades dos últimos 12 meses e cobranças avulsas), hospedagem, notas, histórico de etapas e sugestões do Gestor IA.",
    entrada: z.object({ cliente: z.string().describe("Nome ou id do cliente") }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const { id } = await acharCliente(a.cliente);
      const c = await prisma.client.findUniqueOrThrow({
        where: { id },
        include: {
          stage: { select: { nome: true, contaComoAtivo: true } },
          responsavel: { select: { nome: true } },
          partnerAgency: { select: { id: true, nome: true } },
          contatos: true,
          servicos: { include: { service: { select: { nome: true } } } },
          notas: { orderBy: { criadoEm: "desc" }, take: 30, include: { autor: { select: { nome: true } } } },
          statusHistory: { orderBy: { dataMudanca: "desc" }, take: 20 },
          pagamentos: { orderBy: { competencia: "desc" }, take: 12 },
          cobrancasAvulsas: { include: { category: { select: { nome: true } }, pagamentos: true } },
          sugestoesGestor: { where: { status: "PENDENTE" }, orderBy: { criadoEm: "desc" } },
        },
      });
      return {
        id: c.id,
        nome: c.nomeRazaoSocial,
        url: url(ctx, `/clientes/${c.id}`),
        categoria: c.categoria,
        etapa: c.stage?.nome ?? null,
        ativo: c.stage?.contaComoAtivo ?? false,
        tipoRelacao: c.tipoRelacao,
        agencia: c.partnerAgency?.nome ?? null,
        responsavel: c.responsavel?.nome ?? null,
        cnpj: c.cnpj,
        nicho: c.nicho,
        cidade: c.cidade,
        estado: c.estado,
        contrato: { inicio: dia(c.dataInicioContrato), fim: dia(c.dataFimContrato) },
        mensalidade: reais(c.valorMensal),
        custoMensal: reais(c.custoMensal),
        diaVencimento: c.diaVencimento,
        hospedagem: {
          possui: c.possuiHospedagem,
          proximaRenovacao: dia(c.dataRenovacao),
          valorAnual: reais(c.valorRenovacao),
        },
        metasTrafego: {
          tipoConta: c.tipoConta,
          cpaAlvo: reais(c.cpaAlvo),
          roasAlvo: c.roasAlvo == null ? null : Number(c.roasAlvo),
          ticketMedio: reais(c.ticketMedio),
          margemPct: c.margemPct == null ? null : Number(c.margemPct),
        },
        metaAdAccountId: c.metaAdAccountId,
        nobreakAdsVinculado: Boolean(c.nobreakAdsClientId),
        observacoes: c.observacoes,
        contatos: c.contatos.map((k) => ({ tipo: k.tipo, valor: k.valor })),
        servicos: c.servicos.map((s) => s.service.nome),
        mensalidades: c.pagamentos.map((p) => ({
          id: p.id,
          competencia: p.competencia,
          valor: reais(p.valor),
          recebido: reais(p.status === "PAGO" ? p.valor : p.valorPago),
          status: p.status,
          pagoEm: dia(p.pagoEm),
        })),
        cobrancasAvulsas: c.cobrancasAvulsas.map((k) => ({
          id: k.id,
          aba: k.category.nome,
          descricao: k.descricao,
          valor: reais(k.valor),
          custo: reais(k.custo),
          tipo: k.tipo,
          recorrencia: k.recorrencia,
          primeiroVencimento: dia(k.primeiroVencimento),
          ativa: k.ativo,
          pagamentos: k.pagamentos.map((p) => ({ competencia: p.competencia, status: p.status, recebido: reais(p.valorPago) })),
        })),
        notas: c.notas.map((n) => ({ id: n.id, em: n.criadoEm.toISOString(), autor: n.autor?.nome ?? null, texto: n.conteudo })),
        historicoEtapas: c.statusHistory.map((h) => ({ em: h.dataMudanca.toISOString(), de: h.etapaAnterior, para: h.etapaNova })),
        sugestoesPendentesGestorIA: c.sugestoesGestor.map((s) => ({
          id: s.id,
          prioridade: s.prioridade,
          plataforma: s.plataforma,
          titulo: s.titulo,
        })),
      };
    },
  },
  {
    nome: "funil_listar",
    titulo: "Etapas do funil",
    descricao: "Lista as etapas do funil comercial (Kanban) em ordem, com quantos clientes há em cada uma e as configurações.",
    entrada: z.object({ incluir_clientes: z.boolean().optional().describe("Lista os clientes de cada etapa") }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const etapas = await prisma.pipelineStage.findMany({
        orderBy: { ordem: "asc" },
        include: {
          _count: { select: { clientes: true } },
          clientes: a.incluir_clientes ? { select: { id: true, nomeRazaoSocial: true }, orderBy: { nomeRazaoSocial: "asc" } } : false,
        },
      });
      return {
        etapas: etapas.map((e) => ({
          id: e.id,
          nome: e.nome,
          ordem: e.ordem,
          cor: e.cor,
          contaComoAtivo: e.contaComoAtivo,
          pausaNoNobreakAds: e.pausaNobreakAds,
          clientes: e._count.clientes,
          ...(a.incluir_clientes ? { lista: (e.clientes ?? []).map((c) => ({ id: c.id, nome: c.nomeRazaoSocial })) } : {}),
        })),
        kanban: url(ctx, "/comercial"),
      };
    },
  },
  {
    nome: "cobrancas_mensais_listar",
    titulo: "Cobranças recorrentes do mês",
    descricao:
      "Mensalidades (cobranças recorrentes) de um mês: status, valor, quanto já foi recebido e se está atrasada. Se vier vazio, as cobranças do mês ainda não foram geradas (cobrancas_gerar_mes).",
    entrada: z.object({ competencia: competenciaSchema.optional() }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const competencia = a.competencia ?? currentCompetencia();
      const hoje = new Date();
      const atual = currentCompetencia(hoje);
      const rows = await prisma.payment.findMany({
        where: { competencia },
        orderBy: [{ client: { diaVencimento: "asc" } }, { client: { nomeRazaoSocial: "asc" } }],
        include: { client: { select: { id: true, nomeRazaoSocial: true, diaVencimento: true } } },
      });
      const itens = rows.map((p) => {
        const atrasada =
          p.status === "PENDENTE" &&
          (competencia < atual || (competencia === atual && p.client.diaVencimento != null && hoje.getDate() > p.client.diaVencimento));
        return {
          cobrancaId: p.id,
          cliente: p.client.nomeRazaoSocial,
          clienteId: p.client.id,
          diaVencimento: p.client.diaVencimento,
          valor: reais(p.valor),
          recebido: reais(p.status === "PAGO" ? p.valor : p.valorPago),
          status: p.status === "PAGO" ? "PAGO" : p.valorPago ? "PARCIAL" : atrasada ? "ATRASADO" : "PENDENTE",
        };
      });
      return {
        competencia,
        total: reais(itens.reduce((t, i) => t + (i.valor ?? 0), 0)),
        recebido: reais(itens.reduce((t, i) => t + (i.recebido ?? 0), 0)),
        quantidade: itens.length,
        itens,
        tela: url(ctx, `/financeiro/cobrancas?mes=${competencia}`),
      };
    },
  },
  {
    nome: "pagamentos_atrasados",
    titulo: "Pagamentos atrasados",
    descricao:
      "Tudo que está vencido e não pago: mensalidades, cobranças avulsas e renovações de hospedagem, do mais atrasado para o mais recente.",
    entrada: z.object({}),
    somenteLeitura: true,
    async executar() {
      const atrasados = await listarAtrasados(currentCompetencia(), await clientesFinanceiros());
      return {
        quantidade: atrasados.length,
        total: reais(atrasados.reduce((t, a) => t + a.valor, 0)),
        itens: atrasados.map((a) => ({
          cliente: a.clienteNome,
          clienteId: a.clienteId,
          tipo: a.label,
          competencia: a.competencia,
          venceuEm: dia(new Date(dataVencimentoAtraso(a))),
          valorEmAberto: reais(a.valor),
        })),
      };
    },
  },
  {
    nome: "cobrancas_avulsas_listar",
    titulo: "Cobranças avulsas",
    descricao:
      "Abas de cobranças avulsas (ex.: Criação de Sites) com as cobranças de cada uma e a situação no mês informado (vence no mês? paga?).",
    entrada: z.object({
      aba: z.string().optional().describe("Nome ou id da aba; sem informar, lista todas"),
      competencia: competenciaSchema.optional(),
    }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const competencia = a.competencia ?? currentCompetencia();
      const where = a.aba ? { id: (await acharCategoriaAvulsa(a.aba)).id } : {};
      const abas = await prisma.chargeCategory.findMany({
        where,
        orderBy: [{ ordem: "asc" }, { criadoEm: "asc" }],
        include: {
          cobrancas: {
            orderBy: { criadoEm: "asc" },
            include: {
              client: { select: { id: true, nomeRazaoSocial: true } },
              pagamentos: { where: { competencia } },
            },
          },
        },
      });
      return {
        competencia,
        abas: abas.map((ab) => ({
          id: ab.id,
          nome: ab.nome,
          ativa: ab.ativo,
          url: url(ctx, `/financeiro/avulsas/${ab.id}`),
          cobrancas: ab.cobrancas.map((c) => {
            const pg = c.pagamentos[0];
            return {
              cobrancaId: c.id,
              cliente: c.client.nomeRazaoSocial,
              clienteId: c.client.id,
              descricao: c.descricao,
              valor: reais(c.valor),
              custo: reais(c.custo),
              tipo: c.tipo,
              recorrencia: c.recorrencia,
              primeiroVencimento: dia(c.primeiroVencimento),
              diaVencimento: diaVencimentoDe(c),
              ativa: c.ativo,
              venceNoMes: venceEm(c, competencia),
              statusNoMes: pg?.status ?? (venceEm(c, competencia) ? "PENDENTE" : null),
              recebidoNoMes: reais(pg?.status === "PAGO" ? c.valor : pg?.valorPago),
            };
          }),
        })),
      };
    },
  },
  {
    nome: "hospedagens_listar",
    titulo: "Hospedagens",
    descricao: "Clientes com hospedagem/domínio: valor anual, próxima renovação e quantos dias faltam (negativo = vencida).",
    entrada: z.object({}),
    somenteLeitura: true,
    async executar(_a, ctx) {
      const rows = await prisma.client.findMany({
        where: { OR: [{ possuiHospedagem: true }, { dataRenovacao: { not: null } }] },
        orderBy: { dataRenovacao: "asc" },
        select: { id: true, nomeRazaoSocial: true, categoria: true, valorRenovacao: true, dataRenovacao: true, possuiHospedagem: true },
      });
      const hoje = new Date(new Date().toDateString()).getTime();
      return {
        quantidade: rows.length,
        totalAnual: reais(rows.reduce((t, r) => t + (num(r.valorRenovacao) ?? 0), 0)),
        itens: rows.map((r) => ({
          clienteId: r.id,
          cliente: r.nomeRazaoSocial,
          categoria: r.categoria,
          valorAnual: reais(r.valorRenovacao),
          proximaRenovacao: dia(r.dataRenovacao),
          emDias: r.dataRenovacao
            ? Math.round((new Date(r.dataRenovacao.toISOString().slice(0, 10) + "T12:00:00").getTime() - hoje) / 86_400_000)
            : null,
        })),
        tela: url(ctx, "/financeiro/hospedagens"),
      };
    },
  },
  {
    nome: "cadastros_listar",
    titulo: "Serviços, agências e equipe",
    descricao: "Lista o catálogo de serviços, as agências parceiras (com quantos clientes cada) e os usuários da equipe.",
    entrada: z.object({ tipo: z.enum(["servicos", "agencias", "equipe", "todos"]).optional().describe("Padrão: todos") }),
    somenteLeitura: true,
    async executar(a) {
      const tipo = a.tipo ?? "todos";
      const out: Record<string, unknown> = {};
      if (tipo === "servicos" || tipo === "todos") {
        const s = await prisma.service.findMany({
          orderBy: [{ ordem: "asc" }, { nome: "asc" }],
          include: { parent: { select: { nome: true } }, _count: { select: { clientes: true } } },
        });
        out.servicos = s.map((x) => ({
          id: x.id,
          nome: x.nome,
          descricao: x.descricao,
          ativo: x.ativo,
          categoriaPai: x.parent?.nome ?? null,
          clientes: x._count.clientes,
        }));
      }
      if (tipo === "agencias" || tipo === "todos") {
        const ag = await prisma.partnerAgency.findMany({ orderBy: { nome: "asc" }, include: { _count: { select: { clientes: true } } } });
        out.agencias = ag.map((x) => ({
          id: x.id,
          nome: x.nome,
          contato: { nome: x.contatoNome, email: x.contatoEmail, telefone: x.contatoTelefone },
          observacoes: x.observacoes,
          clientes: x._count.clientes,
        }));
      }
      if (tipo === "equipe" || tipo === "todos") {
        const u = await prisma.user.findMany({
          orderBy: { nome: "asc" },
          select: { id: true, nome: true, email: true, _count: { select: { clientesResponsavel: true } } },
        });
        out.equipe = u.map((x) => ({ id: x.id, nome: x.nome, email: x.email, clientesResponsavel: x._count.clientesResponsavel }));
      }
      return out;
    },
  },
  {
    nome: "gestor_sugestoes_listar",
    titulo: "Sugestões do Gestor IA",
    descricao:
      "Sugestões do Gestor de tráfego IA (otimizações de campanhas/criativos), com a ação pronta quando houver (botão Aplicar), notas e o resumo da última análise.",
    entrada: z.object({
      status: z.enum(["PENDENTE", "FEITA", "DESCARTADA", "TODAS"]).optional().describe("Padrão: PENDENTE"),
      cliente: z.string().optional().describe("Nome ou id do cliente"),
      limite: z.number().int().min(1).max(300).optional(),
    }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const where: Prisma.GestorSugestaoWhereInput = {};
      const st = a.status ?? "PENDENTE";
      if (st !== "TODAS") where.status = st;
      if (a.cliente) where.clientId = (await acharCliente(a.cliente)).id;
      const [ultima, s] = await Promise.all([
        prisma.gestorAnalise.findFirst({ orderBy: { rodadaEm: "desc" }, select: { rodadaEm: true, resumo: true } }),
        prisma.gestorSugestao.findMany({
          where,
          orderBy: [{ criadoEm: "desc" }],
          take: a.limite ?? 100,
          include: { notas: { select: { texto: true, geral: true } } },
        }),
      ]);
      return {
        ultimaAnalise: ultima ? { em: ultima.rodadaEm.toISOString(), resumo: ultima.resumo } : null,
        quantidade: s.length,
        sugestoes: s.map((x) => {
          const acao = acaoSchema.safeParse(x.acao);
          return {
            id: x.id,
            cliente: x.clienteNome,
            clienteId: x.clientId,
            plataforma: x.plataforma,
            prioridade: x.prioridade,
            categoria: x.categoria,
            titulo: x.titulo,
            detalhe: x.detalhe,
            status: x.aplicadaEm ? "APLICADA" : x.status,
            acaoAplicavel: acao.success ? descreverAcao(acao.data) : null,
            notas: x.notas.map((n) => (n.geral ? `[todos os clientes] ${n.texto}` : n.texto)),
          };
        }),
        tela: url(ctx, "/gestor-ia"),
      };
    },
  },
  {
    nome: "tarefas_listar",
    titulo: "Tarefas (Todoist)",
    descricao: "Demandas pendentes do projeto Operacional no Todoist, por cliente (somente leitura).",
    entrada: z.object({ cliente: z.string().optional().describe("Filtra pelo nome do cliente") }),
    somenteLeitura: true,
    async executar(a) {
      if (!todoistConfigurado()) return { aviso: "Todoist não está configurado no CRM." };
      const t = await getTarefasOperacional();
      const alvo = a.cliente ? normalizar(a.cliente) : null;
      const por = t.porCliente.filter((c) => !alvo || c.nomeNorm.includes(alvo));
      return {
        clientes: por.map((c) => ({
          cliente: c.nome,
          pendentes: c.pendentes.map((d) => ({ titulo: d.titulo, vence: d.due, emDias: d.emDias, url: d.url })),
        })),
      };
    },
  },

  // ===================== AÇÕES: CLIENTES E FUNIL =====================
  {
    nome: "cliente_criar",
    titulo: "Cadastrar cliente",
    descricao:
      "Cadastra um cliente. Recorrentes também são cadastrados no NoBreakAds (como na tela). Sem etapa, entra na primeira etapa do funil.",
    entrada: z.object({ nome: z.string().min(1).describe("Nome / razão social"), ...camposCliente }),
    async executar(a, ctx) {
      const dados = await dadosCliente(a);
      const tipoRelacao = a.tipo_relacao ?? "DIRETO";
      if (tipoRelacao === "PARCERIA" && !dados.partnerAgencyId) throw new ErroFerramenta("Informe a agência parceira.");
      const etapa = a.etapa
        ? await acharEtapa(a.etapa)
        : await prisma.pipelineStage.findFirst({ orderBy: { ordem: "asc" }, select: { id: true, nome: true } });
      const contatos = CONTATOS.filter(([k]) => typeof a[k] === "string" && (a[k] as string).trim()).map(([k, tipo]) => ({
        tipo,
        valor: (a[k] as string).trim(),
      }));
      const servicos = a.servicos ? await servicosIds(a.servicos) : [];
      const c = await prisma.client.create({
        data: {
          ...(dados as Prisma.ClientUncheckedCreateInput),
          nomeRazaoSocial: a.nome.trim(),
          tipoRelacao,
          partnerAgencyId: tipoRelacao === "PARCERIA" ? (dados.partnerAgencyId as string) : null,
          stageId: etapa?.id ?? null,
          servicos: { create: servicos.map((serviceId) => ({ serviceId })) },
          contatos: { create: contatos },
          statusHistory: { create: { etapaAnterior: null, etapaNova: etapa?.nome ?? "—", alteradoPorId: ctx.userId } },
        },
      });
      const sync = await sincronizarCadastro(c.id);
      revalidar("/clientes", "/painel", "/comercial");
      return { ok: true, id: c.id, url: url(ctx, `/clientes/${c.id}`), nobreakAds: sync?.mensagem ?? null };
    },
  },
  {
    nome: "cliente_atualizar",
    titulo: "Alterar cliente",
    descricao:
      "Altera só os campos informados de um cliente (null limpa o campo). Contatos informados substituem o daquele tipo; 'servicos' substitui a lista inteira. Mudar a etapa registra no histórico e pausa/reativa no NoBreakAds como no Kanban.",
    entrada: z.object({
      cliente: z.string().describe("Nome ou id do cliente"),
      nome: z.string().min(1).optional().describe("Novo nome"),
      ...camposCliente,
    }),
    async executar(a, ctx) {
      const { id } = await acharCliente(a.cliente);
      const atual = await prisma.client.findUniqueOrThrow({
        where: { id },
        select: { stageId: true, tipoRelacao: true, partnerAgencyId: true, stage: { select: { nome: true } } },
      });
      const dados = await dadosCliente(a);
      if (a.nome) dados.nomeRazaoSocial = a.nome.trim();
      const tipoFinal = (dados.tipoRelacao as string | undefined) ?? atual.tipoRelacao;
      if (tipoFinal === "PARCERIA" && !(dados.partnerAgencyId ?? atual.partnerAgencyId))
        throw new ErroFerramenta("Cliente de parceria precisa de agência.");
      if (tipoFinal === "DIRETO") dados.partnerAgencyId = null;
      const etapa = a.etapa ? await acharEtapa(a.etapa) : null;
      const mudouEtapa = Boolean(etapa && etapa.id !== atual.stageId);
      if (etapa) dados.stageId = etapa.id;

      await prisma.$transaction(async (tx) => {
        await tx.client.update({ where: { id }, data: dados });
        for (const [k, tipo] of CONTATOS) {
          if (a[k] === undefined) continue;
          await tx.clientContact.deleteMany({ where: { clientId: id, tipo } });
          const v = typeof a[k] === "string" ? (a[k] as string).trim() : "";
          if (v) await tx.clientContact.create({ data: { clientId: id, tipo, valor: v } });
        }
        if (a.servicos) {
          const ids = await servicosIds(a.servicos);
          await tx.clientService.deleteMany({ where: { clientId: id } });
          if (ids.length) await tx.clientService.createMany({ data: ids.map((serviceId) => ({ clientId: id, serviceId })) });
        }
        if (mudouEtapa)
          await tx.clientStatusHistory.create({
            data: { clientId: id, etapaAnterior: atual.stage?.nome ?? null, etapaNova: etapa!.nome, alteradoPorId: ctx.userId },
          });
      });
      const sync = mudouEtapa ? await sincronizarEtapa(id, atual.stageId, etapa!.id) : null;
      revalidar("/clientes", `/clientes/${id}`, "/painel", "/comercial", "/financeiro");
      return { ok: true, id, url: url(ctx, `/clientes/${id}`), nobreakAds: sync?.mensagem ?? null };
    },
  },
  {
    nome: "cliente_mover_etapa",
    titulo: "Mover cliente no funil",
    descricao:
      "Move o cliente para outra etapa do funil (como arrastar no Kanban). Registra no histórico; entrar/sair de etapa de pausa desativa/reativa o cliente no NoBreakAds.",
    entrada: z.object({ cliente: z.string(), etapa: z.string().describe("Nome ou id da etapa") }),
    async executar(a, ctx) {
      const { id } = await acharCliente(a.cliente);
      const etapa = await acharEtapa(a.etapa);
      const atual = await prisma.client.findUniqueOrThrow({
        where: { id },
        select: { stageId: true, stage: { select: { nome: true } } },
      });
      if (atual.stageId === etapa.id) return { ok: true, aviso: `O cliente já está em "${etapa.nome}".` };
      await prisma.$transaction([
        prisma.client.update({ where: { id }, data: { stageId: etapa.id } }),
        prisma.clientStatusHistory.create({
          data: { clientId: id, etapaAnterior: atual.stage?.nome ?? null, etapaNova: etapa.nome, alteradoPorId: ctx.userId },
        }),
      ]);
      const sync = await sincronizarEtapa(id, atual.stageId, etapa.id);
      revalidar("/comercial", "/clientes", `/clientes/${id}`, "/painel", "/financeiro");
      return { ok: true, de: atual.stage?.nome ?? null, para: etapa.nome, nobreakAds: sync?.mensagem ?? null };
    },
  },
  {
    nome: "cliente_excluir",
    titulo: "Excluir cliente",
    descricao:
      "Exclui o cliente e TUDO dele (contatos, notas, cobranças, histórico). Irreversível: confirme com o usuário antes.",
    entrada: z.object({ cliente: z.string(), confirmar }),
    destrutiva: true,
    async executar(a) {
      const c = await acharCliente(a.cliente);
      exigirConfirmacao(a.confirmar, `excluir o cliente "${c.nomeRazaoSocial}" e todos os dados dele`);
      await prisma.client.delete({ where: { id: c.id } });
      revalidar("/clientes", "/painel", "/comercial", "/financeiro");
      return { ok: true, excluido: c.nomeRazaoSocial };
    },
  },
  {
    nome: "cliente_nota",
    titulo: "Notas do cliente",
    descricao: "Adiciona uma nota no histórico do cliente (registro de interação) ou exclui uma nota pelo id.",
    entrada: z.object({
      acao: z.enum(["adicionar", "excluir"]),
      cliente: z.string().optional().describe("Obrigatório para adicionar"),
      texto: z.string().max(5000).optional(),
      nota_id: z.string().optional().describe("Obrigatório para excluir"),
      confirmar,
    }),
    async executar(a, ctx) {
      if (a.acao === "adicionar") {
        if (!a.cliente || !a.texto?.trim()) throw new ErroFerramenta("Informe cliente e texto.");
        const { id } = await acharCliente(a.cliente);
        const n = await prisma.clientNote.create({ data: { clientId: id, conteudo: a.texto.trim(), autorId: ctx.userId } });
        revalidar(`/clientes/${id}`);
        return { ok: true, notaId: n.id };
      }
      if (!a.nota_id) throw new ErroFerramenta("Informe nota_id.");
      exigirConfirmacao(a.confirmar, "excluir a nota");
      const n = await prisma.clientNote.delete({ where: { id: a.nota_id } });
      revalidar(`/clientes/${n.clientId}`);
      return { ok: true };
    },
  },
  {
    nome: "cliente_vincular_nobreakads",
    titulo: "Vincular cliente ao NoBreakAds",
    descricao:
      "Vincula um cliente do CRM ao cadastro dele no NoBreakAds. Prefira: listar=true (mostra os clientes do NoBreakAds ainda sem vínculo, o mais parecido primeiro) e depois nobreakads_id com o id escolhido — isso só vincula, nada é criado. Sem nobreakads_id e sem listar, procura pelo nome IGUAL e, se não houver nada parecido, CADASTRA um cliente novo no NoBreakAds (só recorrentes); use isso apenas quando o cliente ainda não existe lá.",
    entrada: z.object({
      cliente: z.string(),
      listar: z.boolean().optional().describe("true = só lista os candidatos do NoBreakAds"),
      nobreakads_id: z.string().optional().describe("Id do cliente no NoBreakAds (de listar=true) para vincular sem criar nada"),
    }),
    async executar(a) {
      const { id } = await acharCliente(a.cliente);
      if (a.listar) {
        const atual = await prisma.client.findUnique({
          where: { id },
          select: { nomeRazaoSocial: true, nobreakAdsClientId: true },
        });
        const candidatos = await candidatosVinculo(id);
        return {
          cliente: atual?.nomeRazaoSocial,
          ja_vinculado: atual?.nobreakAdsClientId ?? null,
          candidatos: candidatos.slice(0, 25).map((n) => ({
            nobreakads_id: n.id,
            nome: n.trade_name,
            ativo: n.is_active,
            semelhanca: n.pontos,
          })),
          total_sem_vinculo: candidatos.length,
        };
      }
      if (a.nobreakads_id) {
        const r = await vincularExistente(id, a.nobreakads_id);
        revalidar(`/clientes/${id}`);
        if (!r.ok) throw new ErroFerramenta(r.mensagem);
        return r;
      }
      const r = await sincronizarCadastro(id);
      revalidar(`/clientes/${id}`);
      return r ?? { ok: false, mensagem: "Sem ação: o NoBreakAds não está conectado ou o cliente não é recorrente." };
    },
  },
  {
    nome: "funil_etapa",
    titulo: "Gerenciar etapas do funil",
    descricao:
      "Cria, renomeia, muda a cor, marca se conta como cliente ativo (faturamento), marca se pausa no NoBreakAds, move para esquerda/direita ou exclui uma etapa do funil. Excluir move os clientes dela para a primeira etapa restante.",
    entrada: z.object({
      acao: z.enum(["criar", "renomear", "cor", "conta_como_ativo", "pausa_nobreakads", "mover", "excluir"]),
      etapa: z.string().optional().describe("Nome ou id (exceto em criar)"),
      nome: z.string().optional().describe("Nome (criar/renomear)"),
      cor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Hex #rrggbb"),
      valor: z.boolean().optional().describe("Para conta_como_ativo / pausa_nobreakads"),
      direcao: z.enum(["esquerda", "direita"]).optional(),
      confirmar,
    }),
    async executar(a) {
      const fim = () => revalidar("/comercial", "/clientes", "/painel", "/financeiro");
      if (a.acao === "criar") {
        if (!a.nome?.trim()) throw new ErroFerramenta("Informe o nome.");
        const agg = await prisma.pipelineStage.aggregate({ _max: { ordem: true }, _count: true });
        const e = await prisma.pipelineStage.create({
          data: {
            nome: a.nome.trim(),
            ordem: (agg._max.ordem ?? 0) + 1,
            cor: a.cor ?? STAGE_PRESET_COLORS[agg._count % STAGE_PRESET_COLORS.length],
            contaComoAtivo: a.valor ?? false,
          },
        });
        fim();
        return { ok: true, id: e.id };
      }
      if (!a.etapa) throw new ErroFerramenta("Informe a etapa.");
      const e = await acharEtapa(a.etapa);
      if (a.acao === "renomear") {
        if (!a.nome?.trim()) throw new ErroFerramenta("Informe o novo nome.");
        await prisma.pipelineStage.update({ where: { id: e.id }, data: { nome: a.nome.trim() } });
      } else if (a.acao === "cor") {
        if (!a.cor) throw new ErroFerramenta("Informe a cor (#rrggbb).");
        await prisma.pipelineStage.update({ where: { id: e.id }, data: { cor: a.cor } });
      } else if (a.acao === "conta_como_ativo" || a.acao === "pausa_nobreakads") {
        if (a.valor === undefined) throw new ErroFerramenta("Informe valor true/false.");
        await prisma.pipelineStage.update({
          where: { id: e.id },
          data: a.acao === "conta_como_ativo" ? { contaComoAtivo: a.valor } : { pausaNobreakAds: a.valor },
        });
      } else if (a.acao === "mover") {
        const todas = await prisma.pipelineStage.findMany({ orderBy: { ordem: "asc" }, select: { id: true, ordem: true } });
        const i = todas.findIndex((x) => x.id === e.id);
        const j = i + (a.direcao === "esquerda" ? -1 : 1);
        if (j < 0 || j >= todas.length) return { ok: true, aviso: "A etapa já está na ponta." };
        await prisma.$transaction([
          prisma.pipelineStage.update({ where: { id: todas[i].id }, data: { ordem: todas[j].ordem } }),
          prisma.pipelineStage.update({ where: { id: todas[j].id }, data: { ordem: todas[i].ordem } }),
        ]);
      } else if (a.acao === "excluir") {
        exigirConfirmacao(a.confirmar, `excluir a etapa "${e.nome}" (os clientes dela vão para a primeira etapa restante)`);
        const todas = await prisma.pipelineStage.findMany({ orderBy: { ordem: "asc" }, select: { id: true, nome: true } });
        if (todas.length <= 1) throw new ErroFerramenta("Precisa sobrar ao menos uma etapa.");
        const destino = todas.find((x) => x.id !== e.id)!;
        await prisma.$transaction([
          prisma.client.updateMany({ where: { stageId: e.id }, data: { stageId: destino.id } }),
          prisma.pipelineStage.delete({ where: { id: e.id } }),
        ]);
        fim();
        return { ok: true, clientesMovidosPara: destino.nome };
      }
      fim();
      return { ok: true };
    },
  },

  // ===================== AÇÕES: FINANCEIRO =====================
  {
    nome: "cobrancas_gerar_mes",
    titulo: "Gerar cobranças do mês",
    descricao:
      "Gera a mensalidade do mês (PENDENTE, valor = mensalidade) para cada cliente recorrente ativo com mensalidade. Quem já tem cobrança no mês é pulado.",
    entrada: z.object({ competencia: competenciaSchema.optional() }),
    async executar(a) {
      const competencia = a.competencia ?? currentCompetencia();
      const clientes = await prisma.client.findMany({
        where: { stage: { contaComoAtivo: true }, categoria: "RECORRENTE", valorMensal: { not: null } },
        select: { id: true, valorMensal: true },
      });
      const r = await prisma.payment.createMany({
        data: clientes.map((c) => ({ clientId: c.id, competencia, valor: c.valorMensal!, status: "PENDENTE" as PaymentStatus })),
        skipDuplicates: true,
      });
      revalidar("/financeiro/cobrancas", "/painel", "/financeiro");
      return { ok: true, competencia, geradas: r.count };
    },
  },
  {
    nome: "cobranca_mensal_atualizar",
    titulo: "Mensalidade: pago, parcial ou excluir",
    descricao:
      "Marca a mensalidade de um cliente num mês como paga, desfaz, registra pagamento parcial (valor recebido; se cobrir o total vira paga) ou exclui a cobrança do mês.",
    entrada: z.object({
      acao: z.enum(["marcar_paga", "desfazer", "parcial", "excluir"]),
      cobranca_id: z.string().optional().describe("Id da cobrança (de cobrancas_mensais_listar)"),
      cliente: z.string().optional().describe("Alternativa ao id: nome/id do cliente + competencia"),
      competencia: competenciaSchema.optional(),
      valor_recebido: z.number().nonnegative().optional().describe("Para parcial: total já recebido, em reais"),
      confirmar,
    }),
    async executar(a) {
      let p;
      if (a.cobranca_id) p = await prisma.payment.findUnique({ where: { id: a.cobranca_id }, include: { client: { select: { nomeRazaoSocial: true } } } });
      else if (a.cliente) {
        const c = await acharCliente(a.cliente);
        const competencia = a.competencia ?? currentCompetencia();
        p = await prisma.payment.findUnique({
          where: { clientId_competencia: { clientId: c.id, competencia } },
          include: { client: { select: { nomeRazaoSocial: true } } },
        });
        if (!p) throw new ErroFerramenta(`${c.nomeRazaoSocial} não tem mensalidade lançada em ${competencia}.`);
      } else throw new ErroFerramenta("Informe cobranca_id ou cliente.");
      if (!p) throw new ErroFerramenta("Cobrança não encontrada.");
      const total = Number(p.valor);
      if (a.acao === "excluir") {
        exigirConfirmacao(a.confirmar, `excluir a mensalidade de ${p.client.nomeRazaoSocial} em ${p.competencia}`);
        await prisma.payment.delete({ where: { id: p.id } });
      } else if (a.acao === "parcial") {
        if (a.valor_recebido == null) throw new ErroFerramenta("Informe valor_recebido.");
        const v = Math.min(Math.max(a.valor_recebido, 0), total);
        const quitado = v >= total;
        await prisma.payment.update({
          where: { id: p.id },
          data: { valorPago: v > 0 ? v : null, status: quitado ? "PAGO" : "PENDENTE", pagoEm: quitado ? new Date() : null },
        });
      } else {
        const pago = a.acao === "marcar_paga";
        await prisma.payment.update({
          where: { id: p.id },
          data: { status: pago ? "PAGO" : "PENDENTE", valorPago: pago ? p.valor : null, pagoEm: pago ? new Date() : null },
        });
      }
      revalidar("/financeiro/cobrancas", "/painel", "/financeiro");
      return { ok: true, cliente: p.client.nomeRazaoSocial, competencia: p.competencia, acao: a.acao };
    },
  },
  {
    nome: "cobranca_avulsa_aba",
    titulo: "Abas de cobranças avulsas",
    descricao: "Cria, renomeia ou exclui uma aba de cobranças avulsas no Financeiro (excluir apaga as cobranças da aba).",
    entrada: z.object({
      acao: z.enum(["criar", "renomear", "excluir"]),
      aba: z.string().optional().describe("Nome ou id (renomear/excluir)"),
      nome: z.string().optional(),
      confirmar,
    }),
    async executar(a, ctx) {
      if (a.acao === "criar") {
        if (!a.nome?.trim()) throw new ErroFerramenta("Informe o nome.");
        const max = await prisma.chargeCategory.aggregate({ _max: { ordem: true } });
        const c = await prisma.chargeCategory.create({ data: { nome: a.nome.trim(), ordem: (max._max.ordem ?? 0) + 1 } });
        revalidar("/financeiro", "/painel");
        return { ok: true, id: c.id, url: url(ctx, `/financeiro/avulsas/${c.id}`) };
      }
      if (!a.aba) throw new ErroFerramenta("Informe a aba.");
      const c = await acharCategoriaAvulsa(a.aba);
      if (a.acao === "renomear") {
        if (!a.nome?.trim()) throw new ErroFerramenta("Informe o novo nome.");
        await prisma.chargeCategory.update({ where: { id: c.id }, data: { nome: a.nome.trim() } });
      } else {
        exigirConfirmacao(a.confirmar, `excluir a aba "${c.nome}" e todas as cobranças dela`);
        await prisma.chargeCategory.delete({ where: { id: c.id } });
      }
      revalidar("/financeiro", "/painel");
      return { ok: true };
    },
  },
  {
    nome: "cobranca_avulsa_salvar",
    titulo: "Criar ou alterar cobrança avulsa",
    descricao:
      "Cria uma cobrança avulsa numa aba (sem cobranca_id) ou altera uma existente (com cobranca_id; só os campos informados). Pontual = uma vez; recorrente = MENSAL/TRIMESTRAL/SEMESTRAL/ANUAL a partir do 1º vencimento.",
    entrada: z.object({
      cobranca_id: z.string().optional(),
      aba: z.string().optional().describe("Nome ou id da aba (obrigatório ao criar)"),
      cliente: z.string().optional().describe("Obrigatório ao criar"),
      descricao: z.string().nullable().optional(),
      valor: z.number().positive().optional().describe("Em reais (obrigatório ao criar)"),
      custo: z.number().nonnegative().nullable().optional(),
      tipo: z.enum(["PONTUAL", "RECORRENTE"]).optional(),
      recorrencia: z.enum(["MENSAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"]).optional(),
      primeiro_vencimento: dataSchema.optional().describe("AAAA-MM-DD (obrigatório ao criar)"),
      ativa: z.boolean().optional(),
    }),
    async executar(a) {
      const dados: Prisma.CustomChargeUncheckedUpdateInput = {};
      if (a.aba) dados.categoryId = (await acharCategoriaAvulsa(a.aba)).id;
      if (a.cliente) dados.clientId = (await acharCliente(a.cliente)).id;
      if (a.descricao !== undefined) dados.descricao = a.descricao?.trim() || null;
      if (a.valor !== undefined) dados.valor = a.valor;
      if (a.custo !== undefined) dados.custo = a.custo;
      if (a.tipo) dados.tipo = a.tipo;
      if (a.primeiro_vencimento) dados.primeiroVencimento = new Date(a.primeiro_vencimento);
      if (a.ativa !== undefined) dados.ativo = a.ativa;
      if (a.tipo === "PONTUAL") dados.recorrencia = null;
      else if (a.recorrencia) dados.recorrencia = a.recorrencia;
      else if (a.tipo === "RECORRENTE") dados.recorrencia = "MENSAL";

      if (a.cobranca_id) {
        const c = await prisma.customCharge.update({ where: { id: a.cobranca_id }, data: dados });
        revalidar("/financeiro", "/painel", `/financeiro/avulsas/${c.categoryId}`);
        return { ok: true, id: c.id };
      }
      if (!dados.categoryId || !dados.clientId || a.valor === undefined || !a.primeiro_vencimento)
        throw new ErroFerramenta("Para criar, informe aba, cliente, valor e primeiro_vencimento.");
      const tipo = a.tipo ?? "RECORRENTE";
      const c = await prisma.customCharge.create({
        data: {
          categoryId: dados.categoryId as string,
          clientId: dados.clientId as string,
          descricao: (dados.descricao as string | null | undefined) ?? null,
          valor: a.valor,
          custo: a.custo ?? null,
          tipo,
          recorrencia: tipo === "PONTUAL" ? null : a.recorrencia ?? "MENSAL",
          primeiroVencimento: new Date(a.primeiro_vencimento),
        },
      });
      revalidar("/financeiro", "/painel", `/financeiro/avulsas/${c.categoryId}`);
      return { ok: true, id: c.id };
    },
  },
  {
    nome: "cobranca_avulsa_atualizar",
    titulo: "Cobrança avulsa: pago, parcial ou excluir",
    descricao:
      "Na competência informada, marca a cobrança avulsa como paga, desfaz ou registra pagamento parcial; ou exclui a cobrança (todas as ocorrências).",
    entrada: z.object({
      cobranca_id: z.string(),
      acao: z.enum(["marcar_paga", "desfazer", "parcial", "excluir"]),
      competencia: competenciaSchema.optional(),
      valor_recebido: z.number().nonnegative().optional(),
      confirmar,
    }),
    async executar(a) {
      const c = await prisma.customCharge.findUnique({
        where: { id: a.cobranca_id },
        include: { client: { select: { nomeRazaoSocial: true } } },
      });
      if (!c) throw new ErroFerramenta("Cobrança avulsa não encontrada.");
      const fim = () => revalidar("/financeiro", "/painel", `/financeiro/avulsas/${c.categoryId}`);
      if (a.acao === "excluir") {
        exigirConfirmacao(a.confirmar, `excluir a cobrança avulsa de ${c.client.nomeRazaoSocial}`);
        await prisma.customCharge.delete({ where: { id: c.id } });
        fim();
        return { ok: true };
      }
      const competencia = a.competencia ?? currentCompetencia();
      let status: PaymentStatus;
      let valorPago: number | null;
      if (a.acao === "parcial") {
        if (a.valor_recebido == null) throw new ErroFerramenta("Informe valor_recebido.");
        const total = Number(c.valor);
        const v = Math.min(Math.max(a.valor_recebido, 0), total);
        status = v >= total ? "PAGO" : "PENDENTE";
        valorPago = v > 0 ? v : null;
      } else {
        status = a.acao === "marcar_paga" ? "PAGO" : "PENDENTE";
        valorPago = status === "PAGO" ? Number(c.valor) : null;
      }
      const pagoEm = status === "PAGO" ? new Date() : null;
      await prisma.customChargePayment.upsert({
        where: { chargeId_competencia: { chargeId: c.id, competencia } },
        create: { chargeId: c.id, competencia, status, pagoEm, valorPago },
        update: { status, pagoEm, valorPago },
      });
      fim();
      return { ok: true, cliente: c.client.nomeRazaoSocial, competencia, status };
    },
  },
  {
    nome: "hospedagem_atualizar",
    titulo: "Hospedagem: renovar, definir ou remover",
    descricao:
      "Marca a hospedagem do cliente como renovada (próxima renovação +1 ano), define data/valor da renovação, ou remove a hospedagem (limpa data e valor).",
    entrada: z.object({
      cliente: z.string(),
      acao: z.enum(["marcar_renovada", "definir", "remover"]),
      data_renovacao: dataSchema.optional(),
      valor_anual: z.number().nonnegative().optional(),
      confirmar,
    }),
    async executar(a) {
      const cli = await acharCliente(a.cliente);
      const c = await prisma.client.findUniqueOrThrow({ where: { id: cli.id }, select: { dataRenovacao: true } });
      let data: Prisma.ClientUpdateInput;
      if (a.acao === "marcar_renovada") {
        const proxima = new Date(c.dataRenovacao ?? new Date());
        proxima.setFullYear(proxima.getFullYear() + 1);
        data = { dataRenovacao: proxima, possuiHospedagem: true };
      } else if (a.acao === "definir") {
        data = { possuiHospedagem: true };
        if (a.data_renovacao) data.dataRenovacao = new Date(a.data_renovacao);
        if (a.valor_anual !== undefined) data.valorRenovacao = a.valor_anual;
      } else {
        exigirConfirmacao(a.confirmar, `remover a hospedagem de ${cli.nomeRazaoSocial} (apaga data e valor da renovação)`);
        data = { possuiHospedagem: false, dataRenovacao: null, valorRenovacao: null };
      }
      const r = await prisma.client.update({ where: { id: cli.id }, data, select: { dataRenovacao: true } });
      revalidar("/financeiro/hospedagens", "/financeiro", "/painel", `/clientes/${cli.id}`);
      return { ok: true, cliente: cli.nomeRazaoSocial, proximaRenovacao: dia(r.dataRenovacao) };
    },
  },

  // ===================== AÇÕES: CADASTROS =====================
  {
    nome: "servico_gerenciar",
    titulo: "Gerenciar serviços",
    descricao: "Cria, altera, ativa/desativa ou exclui um serviço do catálogo (excluir só se nenhum cliente usar).",
    entrada: z.object({
      acao: z.enum(["criar", "alterar", "ativar", "desativar", "excluir"]),
      servico: z.string().optional().describe("Nome ou id (exceto em criar)"),
      nome: z.string().optional(),
      descricao: z.string().nullable().optional(),
      categoria_pai: z.string().nullable().optional().describe("Serviço-pai (nome ou id); null remove"),
      confirmar,
    }),
    async executar(a) {
      const fim = () => revalidar("/servicos", "/clientes");
      const pai = a.categoria_pai ? (await acharServico(a.categoria_pai)).id : a.categoria_pai === null ? null : undefined;
      if (a.acao === "criar") {
        if (!a.nome?.trim()) throw new ErroFerramenta("Informe o nome.");
        if (await prisma.service.findUnique({ where: { nome: a.nome.trim() } })) throw new ErroFerramenta("Já existe um serviço com esse nome.");
        const s = await prisma.service.create({ data: { nome: a.nome.trim(), descricao: a.descricao ?? null, parentId: pai ?? null } });
        fim();
        return { ok: true, id: s.id };
      }
      if (!a.servico) throw new ErroFerramenta("Informe o serviço.");
      const s = await acharServico(a.servico);
      if (a.acao === "excluir") {
        exigirConfirmacao(a.confirmar, `excluir o serviço "${s.nome}"`);
        const emUso = await prisma.clientService.count({ where: { serviceId: s.id } });
        if (emUso) throw new ErroFerramenta(`Serviço usado por ${emUso} cliente(s). Desative em vez de excluir.`);
        await prisma.service.delete({ where: { id: s.id } });
      } else if (a.acao === "ativar" || a.acao === "desativar") {
        await prisma.service.update({ where: { id: s.id }, data: { ativo: a.acao === "ativar" } });
      } else {
        const data: Prisma.ServiceUncheckedUpdateInput = {};
        if (a.nome?.trim()) {
          const dup = await prisma.service.findUnique({ where: { nome: a.nome.trim() } });
          if (dup && dup.id !== s.id) throw new ErroFerramenta("Já existe outro serviço com esse nome.");
          data.nome = a.nome.trim();
        }
        if (a.descricao !== undefined) data.descricao = a.descricao;
        if (pai !== undefined) data.parentId = pai === s.id ? null : pai;
        await prisma.service.update({ where: { id: s.id }, data });
      }
      fim();
      return { ok: true };
    },
  },
  {
    nome: "agencia_gerenciar",
    titulo: "Gerenciar agências parceiras",
    descricao: "Cria, altera ou exclui uma agência parceira (excluir desvincula os clientes dela).",
    entrada: z.object({
      acao: z.enum(["criar", "alterar", "excluir"]),
      agencia: z.string().optional().describe("Nome ou id (alterar/excluir)"),
      nome: z.string().optional(),
      contato_nome: z.string().nullable().optional(),
      contato_email: z.string().nullable().optional(),
      contato_telefone: z.string().nullable().optional(),
      observacoes: z.string().nullable().optional(),
      confirmar,
    }),
    async executar(a, ctx) {
      const campos: Prisma.PartnerAgencyUpdateInput = {};
      if (a.nome?.trim()) campos.nome = a.nome.trim();
      if (a.contato_nome !== undefined) campos.contatoNome = a.contato_nome;
      if (a.contato_email !== undefined) campos.contatoEmail = a.contato_email;
      if (a.contato_telefone !== undefined) campos.contatoTelefone = a.contato_telefone;
      if (a.observacoes !== undefined) campos.observacoes = a.observacoes;
      if (a.acao === "criar") {
        if (!a.nome?.trim()) throw new ErroFerramenta("Informe o nome.");
        const ag = await prisma.partnerAgency.create({ data: { ...(campos as Prisma.PartnerAgencyCreateInput), nome: a.nome.trim() } });
        revalidar("/agencias");
        return { ok: true, id: ag.id, url: url(ctx, `/agencias/${ag.id}`) };
      }
      if (!a.agencia) throw new ErroFerramenta("Informe a agência.");
      const ag = await acharAgencia(a.agencia);
      if (a.acao === "excluir") {
        exigirConfirmacao(a.confirmar, `excluir a agência "${ag.nome}"`);
        await prisma.partnerAgency.delete({ where: { id: ag.id } });
      } else await prisma.partnerAgency.update({ where: { id: ag.id }, data: campos });
      revalidar("/agencias", `/agencias/${ag.id}`);
      return { ok: true };
    },
  },

  // ===================== AÇÕES: GESTOR IA =====================
  {
    nome: "gestor_sugestao_resolver",
    titulo: "Resolver sugestão do Gestor IA",
    descricao:
      "Marca uma sugestão como FEITA, DESCARTADA ou volta para PENDENTE. Opcionalmente salva uma nota (o gestor aprende com ela nas próximas análises).",
    entrada: z.object({
      sugestao_id: z.string(),
      status: z.enum(["FEITA", "DESCARTADA", "PENDENTE"]),
      nota: z.string().max(2000).optional(),
      nota_vale_para_todos: z.boolean().optional().describe("A nota vale para todos os clientes (padrão: só este)"),
    }),
    async executar(a, ctx) {
      const s = await prisma.gestorSugestao.update({
        where: { id: a.sugestao_id },
        data: {
          status: a.status,
          resolvidoEm: a.status === "PENDENTE" ? null : new Date(),
          resolvidoPorId: a.status === "PENDENTE" ? null : ctx.userId,
        },
        select: { clientId: true },
      });
      if (a.nota?.trim())
        await prisma.gestorNota.create({
          data: { sugestaoId: a.sugestao_id, autorId: ctx.userId, texto: a.nota.trim(), geral: a.nota_vale_para_todos ?? false },
        });
      revalidar("/gestor-ia", "/painel", ...(s.clientId ? [`/clientes/${s.clientId}`] : []));
      return { ok: true };
    },
  },
  {
    nome: "gestor_nota",
    titulo: "Notas do Gestor IA",
    descricao:
      "Adiciona uma nota numa sugestão do Gestor IA (motivo, correção, aprimoramento — o gestor lê antes das próximas análises) ou exclui uma nota.",
    entrada: z.object({
      acao: z.enum(["adicionar", "excluir"]),
      sugestao_id: z.string().optional(),
      texto: z.string().max(2000).optional(),
      vale_para_todos: z.boolean().optional(),
      nota_id: z.string().optional(),
    }),
    async executar(a, ctx) {
      if (a.acao === "adicionar") {
        if (!a.sugestao_id || !a.texto?.trim()) throw new ErroFerramenta("Informe sugestao_id e texto.");
        const n = await prisma.gestorNota.create({
          data: { sugestaoId: a.sugestao_id, autorId: ctx.userId, texto: a.texto.trim(), geral: a.vale_para_todos ?? false },
        });
        revalidar("/gestor-ia");
        return { ok: true, notaId: n.id };
      }
      if (!a.nota_id) throw new ErroFerramenta("Informe nota_id.");
      await prisma.gestorNota.delete({ where: { id: a.nota_id } });
      revalidar("/gestor-ia");
      return { ok: true };
    },
  },
  {
    nome: "monitor",
    titulo: "Monitor diário e limites",
    descricao:
      "Monitor diário de campanhas. acao=alertas lista os alertas ativos (CPA acima do alvo, gasto sem conversão, frequência, queda de CTR, parou de entregar, saldo). acao=rodar roda a rotina agora. acao=limites mostra os limites de um cliente e de onde vêm (padrão da skill, calibrado pelo histórico ou manual). acao=ajustar grava limites manuais (null volta ao automático). acao=recalibrar recalcula pelo histórico de 8 semanas.",
    entrada: z.object({
      acao: z.enum(["alertas", "rodar", "limites", "ajustar", "recalibrar"]),
      cliente: z.string().optional(),
      ajustes: z
        .object(Object.fromEntries(Object.keys(CAMPOS_MANUAIS).map((k) => [k, z.number().positive().nullable().optional()])) as Record<keyof typeof CAMPOS_MANUAIS, z.ZodOptional<z.ZodNullable<z.ZodNumber>>>)
        .optional()
        .describe("Para ajustar: cpa_limiar_pct, cpa_critico_pct, freq_atencao, freq_critico, ctr_queda_pct, ctr_critico_pct"),
    }),
    async executar(a, ctx) {
      if (a.acao === "alertas") {
        const where: Prisma.GestorSugestaoWhereInput = { status: "PENDENTE", controleId: { startsWith: PREFIXO_ALERTA } };
        if (a.cliente) where.clientId = (await acharCliente(a.cliente)).id;
        const xs = await prisma.gestorSugestao.findMany({ where, orderBy: [{ prioridade: "asc" }, { criadoEm: "desc" }], take: 200 });
        const exec = await prisma.monitorExecucao.findFirst({ orderBy: { dia: "desc" } });
        return {
          ultimaRodada: exec ? { dia: exec.dia, concluida: Boolean(exec.concluidoEm), clientes: exec.clientes, processados: exec.processados } : null,
          quantidade: xs.length,
          alertas: xs.map((x) => ({
            sugestaoId: x.id,
            cliente: x.clienteNome,
            prioridade: x.prioridade === "ALTA" ? "P1 (crítico)" : "P2 (atenção)",
            regra: x.controleId?.split(":")[1],
            titulo: x.titulo.replace(/^\[Monitor\]\s*/, ""),
            detalhe: x.detalhe,
          })),
          tela: url(ctx, "/gestor-ia/monitor"),
        };
      }
      if (a.acao === "rodar") {
        const r = await rodarDiario({ tempoMaxMs: 50_000 });
        revalidar("/gestor-ia/monitor", "/gestor-ia");
        return {
          concluido: !r.continuar,
          processados: r.exec.processados,
          clientes: r.exec.clientes,
          alertasAtivos: r.exec.alertas,
          aviso: r.ocupado ? "Já está rodando agora; tente de novo em instantes." : r.continuar ? "Parcial: chame de novo para continuar." : r.exec.concluidoEm ? "Rotina de hoje concluída." : undefined,
        };
      }
      if (!a.cliente) throw new ErroFerramenta("Informe o cliente.");
      const { id } = await acharCliente(a.cliente);
      if (a.acao === "recalibrar") {
        const cal = await calibrarCliente(id);
        revalidar(`/clientes/${id}`);
        return { ok: true, calibracao: cal };
      }
      if (a.acao === "ajustar") {
        const atual = await prisma.client.findUniqueOrThrow({ where: { id }, select: { limitesManuais: true } });
        const novo: Record<string, number> = { ...((atual.limitesManuais as LimitesManuais | null) ?? {}) };
        for (const [k, v] of Object.entries(a.ajustes ?? {})) {
          if (v == null) delete novo[k];
          else novo[k] = v as number;
        }
        await prisma.client.update({
          where: { id },
          data: { limitesManuais: Object.keys(novo).length ? (novo as Prisma.InputJsonValue) : Prisma.DbNull },
        });
        revalidar(`/clientes/${id}`);
      }
      const c = await prisma.client.findUniqueOrThrow({
        where: { id },
        select: { nomeRazaoSocial: true, cpaAlvo: true, calibracao: true, calibradoEm: true, limitesManuais: true },
      });
      const { regras } = await carregarRegras();
      const cal = c.calibracao as Calibracao | null;
      return {
        cliente: c.nomeRazaoSocial,
        calibradoEm: dia(c.calibradoEm),
        manuais: c.limitesManuais,
        porPlataforma: Object.fromEntries(
          (["META", "GOOGLE"] as const).map((p) => [
            p,
            { calibracao: cal?.[p] ?? null, efetivos: limitesEfetivos(regras, cal?.[p], c.limitesManuais as LimitesManuais | null, c.cpaAlvo == null ? null : Number(c.cpaAlvo)) },
          ])
        ),
        tela: url(ctx, `/clientes/${id}#limites`),
      };
    },
  },
  {
    nome: "gestor_resultados",
    titulo: "Resultados das ações aplicadas",
    descricao:
      "Placar das recomendações (quantas vezes melhorou, ficou estável, piorou ou foi inconclusivo, medido 7 dias depois x 7 antes) e o resultado de cada ação aplicada pelo CRM. Use para decidir o que recomendar. Com ler_agora=true roda a releitura das janelas que já fecharam.",
    entrada: z.object({
      cliente: z.string().optional(),
      ler_agora: z.boolean().optional(),
    }),
    async executar(a, ctx) {
      const leitura = a.ler_agora ? await processarReleituras() : null;
      const clientId = a.cliente ? (await acharCliente(a.cliente)).id : undefined;
      const [tabela, xs] = await Promise.all([
        placar(clientId),
        prisma.intervencao.findMany({
          where: clientId ? { clientId } : {},
          orderBy: { aplicadaEm: "desc" },
          take: 50,
          include: { sugestao: { select: { titulo: true, clienteNome: true } } },
        }),
      ]);
      return {
        ...(leitura ? { leituraAgora: leitura } : {}),
        placar: tabela,
        acoes: xs.map((i) => {
          const d3 = i.d3 as Leitura | null;
          const d7 = i.d7 as Leitura | null;
          return {
            cliente: i.sugestao.clienteNome,
            sugestao: i.sugestao.titulo,
            recomendacao: rotuloRecomendacao(i.tipoAcao, i.nivel, i.plataforma),
            aplicadaEm: dia(i.aplicadaEm),
            status: i.status,
            d3: d3 ? { veredito: VEREDITO_LABEL[d3.veredito], motivo: d3.motivo } : null,
            d7: d7 ? { veredito: VEREDITO_LABEL[d7.veredito], motivo: d7.motivo } : null,
            erro: i.erro,
          };
        }),
        tela: url(ctx, "/gestor-ia/resultados"),
      };
    },
  },
  {
    nome: "gestor_acao_preparar",
    titulo: "Prévia da ação do Gestor IA",
    descricao:
      "Passo 1 de 2 do 'Aplicar': lê o estado atual no Meta/Google e devolve a prévia (antes → depois). NÃO altera nada. Mostre a prévia ao usuário e PARE até ele confirmar. Vale 5 minutos.",
    entrada: z.object({ sugestao_id: z.string() }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const r = await prepararAcaoSugestao(a.sugestao_id, ctx.userId);
      if (!r.ok) throw new ErroFerramenta(r.erro);
      return { previa: r.previa, expiraEm: r.expiraEm, proximoPasso: "Com o OK explícito do usuário, chame gestor_acao_confirmar." };
    },
  },
  {
    nome: "gestor_acao_confirmar",
    titulo: "Aplicar a ação do Gestor IA",
    descricao:
      "Passo 2 de 2: EXECUTA no Meta/Google a ação preparada em gestor_acao_preparar (pausar/ativar, orçamento ou negativar). Só chame depois que o usuário viu a prévia e confirmou.",
    entrada: z.object({ sugestao_id: z.string(), confirmar }),
    destrutiva: true,
    async executar(a, ctx) {
      exigirConfirmacao(a.confirmar, "aplicar a alteração no Meta/Google mostrada na prévia");
      const r = await confirmarAcaoSugestao(a.sugestao_id, ctx.userId);
      revalidar("/gestor-ia", "/painel");
      if (!r.ok) throw new ErroFerramenta(r.mensagem);
      return { ok: true, resultado: r.mensagem };
    },
  },
  // ===================== PLAYBOOK (vivo, com versões) =====================
  {
    nome: "playbook_listar",
    titulo: "Playbook: listar",
    descricao:
      "Lista o playbook da Focus: skills (auditoria, monitor, documentos, planejamento, criativos), regras, habilidades e rotinas. Antes de executar uma tarefa de tráfego ou gerar um documento, ache aqui a skill certa e leia com playbook_ler. Itens 'vencido' precisam ser conferidos.",
    entrada: z.object({
      tipo: z.enum(TIPOS_ITEM).optional(),
      categoria: z.string().optional(),
      busca: z.string().optional(),
    }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const [itens, pend] = await Promise.all([
        listarItens({ tipo: a.tipo, categoria: a.categoria, busca: a.busca }),
        listarPropostas("PENDENTE", 100),
      ]);
      return {
        quantidade: itens.length,
        itens: itens.map((i) => ({
          slug: i.slug,
          titulo: i.titulo,
          tipo: i.tipo,
          categoria: i.categoria,
          origem: i.origem,
          descricao: i.descricao.slice(0, 400),
          versao: i.versao,
          verificadoEm: dia(i.verificadoEm),
          vencido: i.vencido,
        })),
        propostasPendentes: pend.length,
        tela: url(ctx, "/gestor-ia/playbook"),
      };
    },
  },
  {
    nome: "playbook_ler",
    titulo: "Playbook: ler item",
    descricao:
      "Lê a versão atual (ou uma versão antiga) de um item do playbook. Sem 'arquivo', traz o texto principal e a lista de arquivos de apoio (referências, catálogos, scripts); com 'arquivo', traz aquele arquivo. Siga sempre a versão atual: o playbook muda com o tempo.",
    entrada: z.object({
      slug: z.string(),
      versao: z.number().int().positive().optional(),
      arquivo: z.string().optional().describe("Caminho do arquivo de apoio, como listado"),
    }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const { item, versao } = await lerItem(a.slug, a.versao);
      if (a.arquivo) {
        if (!(a.arquivo in versao.arquivos)) throw new ErroFerramenta(`Arquivo "${a.arquivo}" não existe nesta versão.`);
        return { slug: a.slug, versao: versao.numero, arquivo: a.arquivo, conteudo: versao.arquivos[a.arquivo] };
      }
      return {
        slug: item.slug,
        titulo: item.titulo,
        tipo: item.tipo,
        versao: versao.numero,
        versaoAtual: item.versaoAtual,
        verificadoEm: dia(item.verificadoEm),
        revisarEm: dia(item.revisarEm),
        vencido: item.vencido,
        ultimaMudanca: { motivo: versao.motivo, autor: versao.autor, em: dia(versao.criadoEm), fontes: versao.fontes },
        conteudo: versao.conteudo,
        arquivos: Object.entries(versao.arquivos)
          .map(([k, v]) => ({ caminho: k, tamanho: v.length }))
          .sort((x, y) => x.caminho.localeCompare(y.caminho)),
        tela: url(ctx, `/gestor-ia/playbook/${item.slug}`),
      };
    },
  },
  {
    nome: "playbook_propor",
    titulo: "Playbook: propor mudança",
    descricao:
      "Propõe uma atualização do playbook para o dono aprovar: ALTERAR (novo texto e/ou arquivos), CRIAR (item novo), ARQUIVAR (não vale mais) ou REVALIDAR (conferido e continua válido). Use quando aprender algo com resultados, notas do usuário ou mudanças das plataformas. Sempre explique o motivo e cite fontes (links oficiais com data, ou o caso do cliente). Não altera nada até ser aprovada.",
    entrada: z.object({
      tipo: z.enum(TIPOS_PROPOSTA),
      slug: z.string().optional().describe("Item existente (exceto CRIAR)"),
      resumo: z.string().min(3).max(200).describe("O que muda, em uma linha"),
      motivo: z.string().min(3).max(4000).describe("Por que mudar, com a evidência"),
      fontes: z.array(z.string().max(500)).max(20).optional().describe("Links/datas ou casos que sustentam a mudança"),
      conteudo: z.string().optional().describe("Texto principal COMPLETO novo (ALTERAR/CRIAR)"),
      arquivos: z.record(z.string().nullable()).optional().describe("Arquivos alterados { caminho: novo texto | null para remover }"),
      novo_item: z
        .object({ slug: z.string(), tipo: z.enum(TIPOS_ITEM), categoria: z.string(), titulo: z.string(), descricao: z.string() })
        .optional()
        .describe("Para CRIAR"),
    }),
    async executar(a, ctx) {
      const id = await proporMudanca({
        tipo: a.tipo,
        slug: a.slug,
        resumo: a.resumo,
        motivo: a.motivo,
        fontes: a.fontes,
        conteudo: a.conteudo,
        arquivos: a.arquivos,
        dadosItem: a.novo_item,
        propostoPor: `Claude (conversa de ${ctx.userNome})`,
      });
      revalidar("/gestor-ia/playbook");
      return { ok: true, propostaId: id, aviso: "Proposta criada. Ela só vale depois de aprovada.", tela: url(ctx, "/gestor-ia/playbook/propostas") };
    },
  },
  {
    nome: "playbook_propostas",
    titulo: "Playbook: propostas",
    descricao:
      "Lista as propostas de mudança pendentes do playbook, ou aprova/recusa uma. Aprovar exige confirmar=true e só depois do OK explícito do usuário.",
    entrada: z.object({
      acao: z.enum(["listar", "aprovar", "recusar"]),
      proposta_id: z.string().optional(),
      comentario: z.string().max(2000).optional(),
      confirmar,
    }),
    async executar(a, ctx) {
      if (a.acao === "listar") {
        const ps = await listarPropostas("PENDENTE", 50);
        return {
          quantidade: ps.length,
          propostas: ps.map((p) => ({
            id: p.id,
            tipo: p.tipo,
            item: p.item?.slug ?? (p.dadosItem as { slug?: string } | null)?.slug ?? null,
            resumo: p.resumo,
            motivo: p.motivo,
            fontes: p.fontes,
            propostoPor: p.propostoPor,
            em: dia(p.criadoEm),
            desatualizada: Boolean(p.item && p.baseVersao != null && p.baseVersao !== p.item.versaoAtual),
          })),
          tela: url(ctx, "/gestor-ia/playbook/propostas"),
        };
      }
      if (!a.proposta_id) throw new ErroFerramenta("Informe proposta_id.");
      if (a.acao === "aprovar") exigirConfirmacao(a.confirmar, "aprovar a mudança no playbook");
      const r = await resolverProposta(a.proposta_id, a.acao === "aprovar", { id: ctx.userId, nome: ctx.userNome }, a.comentario);
      revalidar("/gestor-ia/playbook");
      return { ok: true, resultado: r };
    },
  },
  // ===================== AUDITORIAS (Meta / Google) =====================
  {
    nome: "auditoria_catalogo",
    titulo: "Auditoria: checklist",
    descricao:
      "Passo 1 da auditoria de conta: traz o checklist atual (do playbook) da auditoria Meta ou Google: pilares com peso e cada controle com id, gravidade, esforço, como verificar e como corrigir; mais as metas do cliente. Leia também a skill (playbook_ler) e o guia de evidências. Depois levante os dados no NoBreakAds e avalie cada controle.",
    entrada: z.object({
      plataforma: z.enum(["META", "GOOGLE"]),
      cliente: z.string().optional().describe("Nome ou id, para trazer as metas e a última auditoria"),
    }),
    somenteLeitura: true,
    async executar(a, ctx) {
      const cat = await carregarCatalogo(a.plataforma);
      let cliente = null;
      if (a.cliente) {
        const { id } = await acharCliente(a.cliente);
        const c = await prisma.client.findUniqueOrThrow({
          where: { id },
          select: {
            id: true,
            nomeRazaoSocial: true,
            tipoConta: true,
            cpaAlvo: true,
            roasAlvo: true,
            ticketMedio: true,
            margemPct: true,
            nobreakAdsClientId: true,
            auditorias: {
              where: { plataforma: a.plataforma },
              orderBy: { criadoEm: "desc" },
              take: 1,
              select: { id: true, criadoEm: true, notaGeral: true, status: true, controles: true },
            },
          },
        });
        const ult = c.auditorias[0];
        cliente = {
          id: c.id,
          nome: c.nomeRazaoSocial,
          nobreakAdsVinculado: Boolean(c.nobreakAdsClientId),
          metas: {
            tipoConta: c.tipoConta,
            cpaAlvo: reais(c.cpaAlvo),
            roasAlvo: c.roasAlvo == null ? null : Number(c.roasAlvo),
            ticketMedio: reais(c.ticketMedio),
            margemPct: c.margemPct == null ? null : Number(c.margemPct),
          },
          ultimaAuditoria: ult
            ? {
                id: ult.id,
                em: dia(ult.criadoEm),
                notaGeral: ult.notaGeral == null ? null : Number(ult.notaGeral),
                reprovados: controlesDe(ult.controles)
                  .filter((x) => x.estado === "fail")
                  .map((x) => x.id),
              }
            : null,
        };
      }
      return {
        skill: { slug: cat.slug, versao: cat.skillVersao, guiaDeEvidencias: a.plataforma === "META" ? "references/guia-evidencias-meta.md" : "references/guia-evidencias-google.md", metodo: "references/pesos-e-metodo.md" },
        comoResponder:
          "Para cada controle: estado pass (aprovado), fail (reprovado, com evidência obrigatória: número ou observação), unknown (não deu para verificar; reduz a cobertura, não a nota) ou na (não se aplica). Sem CPA alvo, não reprove controles que dependem dele: use unknown. Se uma reprovação tiver correção direta (pausar/ativar, orçamento, negativar), mande 'acao' no mesmo formato das sugestões do Gestor IA para virar botão Aplicar. Depois chame auditoria_registrar.",
        cliente,
        pilares: cat.pilares.map((p) => ({ key: p.key, nome: p.nome, peso: p.peso })),
        controles: cat.controles.map((c) => ({
          id: c.id,
          pilar: c.pilar,
          gravidade: SEV_LABEL[c.sev] ?? c.sev,
          esforco: c.esforco,
          automatico: Boolean(c.auto),
          titulo: c.titulo,
          verificar: c.verificar,
        })),
        tela: url(ctx, "/gestor-ia/auditorias"),
      };
    },
  },
  {
    nome: "auditoria_registrar",
    titulo: "Auditoria: registrar resultado",
    descricao:
      "Passo 2: registra a auditoria no CRM. O CRM calcula a nota por pilar, a cobertura, a nota geral (final, provisória ou sem nota) e as prioridades (Fazer já, Planejar, Ajuste rápido, Depois) com o método da versão atual da skill. Reprovações de impacto alto viram sugestões no Gestor IA (com Aplicar quando houver ação); sugestões antigas de itens agora aprovados são dadas como feitas.",
    entrada: z.object({ cliente: z.string().describe("Nome ou id do cliente") }).merge(registroSchema),
    async executar(a, ctx) {
      const { id } = await acharCliente(a.cliente);
      const r = await registrarAuditoria(id, a, `Claude (conversa de ${ctx.userNome})`, ctx.userId);
      revalidar("/gestor-ia", "/gestor-ia/auditorias", `/clientes/${id}`);
      return { ...r, url: url(ctx, `/gestor-ia/auditorias/${r.id}`) };
    },
  },
  {
    nome: "documento_pedir",
    titulo: "Documentos: pedir",
    descricao:
      "Coloca na fila a geração de um documento do cliente (briefing, plano de mídia, proposta, contrato, apresentação mensal). A tarefa agendada gera seguindo a skill atual do playbook e salva na pasta do cliente no Drive. Um pedido aberto por cliente e tipo (repetir só acrescenta as observações).",
    entrada: z.object({
      cliente: z.string(),
      tipo: z.enum(TIPOS_DOCUMENTO),
      observacoes: z.string().max(2000).optional().describe("O que considerar: mês, valor, verba, formato etc."),
    }),
    async executar(a, ctx) {
      const { id } = await acharCliente(a.cliente);
      const d = await pedirDocumento({ clientId: id, tipo: a.tipo, observacoes: a.observacoes, userId: ctx.userId });
      revalidar(`/clientes/${id}`, "/gestor-ia/documentos");
      return { id: d.id, tipo: ROTULO_DOCUMENTO[d.tipo], status: ROTULO_STATUS_DOC[d.status], url: url(ctx, `/clientes/${id}#documentos`) };
    },
  },
  {
    nome: "documentos_listar",
    titulo: "Documentos: listar",
    descricao:
      "Documentos dos clientes (na fila, gerando, prontos com links do Drive, erro). Com documento_id, traz o contexto completo para gerar: dados e metas do cliente, briefing respondido, documentos anteriores, perfil da agência e a skill do playbook a seguir.",
    somenteLeitura: true,
    entrada: z.object({
      cliente: z.string().optional(),
      status: z.enum(["PEDIDO", "GERANDO", "PRONTO", "ERRO", "CANCELADO"]).optional(),
      documento_id: z.string().optional(),
    }),
    async executar(a, ctx) {
      if (a.documento_id) return contextoDocumento(a.documento_id);
      const clientId = a.cliente ? (await acharCliente(a.cliente)).id : undefined;
      const docs = await prisma.documento.findMany({
        where: { ...(clientId ? { clientId } : {}), ...(a.status ? { status: a.status } : {}) },
        orderBy: { criadoEm: "desc" },
        take: 50,
        include: { client: { select: { id: true, nomeRazaoSocial: true } } },
      });
      return {
        documentos: docs.map((d) => ({
          id: d.id,
          cliente: d.client.nomeRazaoSocial,
          tipo: d.tipo,
          rotulo: ROTULO_DOCUMENTO[d.tipo],
          status: d.status,
          titulo: d.titulo,
          arquivos: d.arquivos,
          observacoes: d.observacoes,
          erro: d.erro,
          criadoEm: d.criadoEm,
          geradoEm: d.geradoEm,
        })),
        url: url(ctx, "/gestor-ia/documentos"),
      };
    },
  },
  {
    nome: "documento_concluir",
    titulo: "Documentos: registrar arquivo gerado",
    descricao:
      "Registra no CRM um documento gerado (depois de salvar os arquivos na pasta do cliente no Drive): título, links dos arquivos, resumo e versão da skill usada. Use o id de documento_pedir.",
    entrada: z.object({
      documento_id: z.string(),
      titulo: z.string().min(1).max(200),
      arquivos: z.array(arquivoSchema).min(1).max(10),
      resumo: z.string().max(4000).optional(),
      skill_versao: z.number().int().positive().optional(),
    }),
    async executar(a) {
      const r = await concluirDocumento(a.documento_id, {
        titulo: a.titulo,
        arquivos: a.arquivos,
        resumo: a.resumo,
        skillVersao: a.skill_versao,
      });
      revalidar("/gestor-ia/documentos");
      return r;
    },
  },
  {
    nome: "documento_remover",
    titulo: "Documentos: remover da lista",
    descricao:
      "Tira da ficha do cliente um documento pronto (ex.: versão errada). Não apaga os arquivos do Drive. Peça o OK do usuário e chame com confirmar=true.",
    destrutiva: true,
    entrada: z.object({ documento_id: z.string(), confirmar }),
    async executar(a) {
      exigirConfirmacao(a.confirmar, "tirar o documento da ficha do cliente (os arquivos no Drive ficam)");
      await removerDocumento(a.documento_id);
      revalidar("/gestor-ia/documentos");
      return { ok: true };
    },
  },
  {
    nome: "briefing_link",
    titulo: "Briefing: link para o cliente responder",
    descricao:
      "Cria (ou devolve, se já existir um aberto) o link público do briefing para o cliente responder. As respostas preenchem ticket e margem no cadastro e pedem o resumo em PDF automaticamente.",
    entrada: z.object({ cliente: z.string() }),
    async executar(a, ctx) {
      const { id } = await acharCliente(a.cliente);
      const aberto =
        (await prisma.briefing.findFirst({ where: { clientId: id, status: "ENVIADO" }, orderBy: { criadoEm: "desc" } })) ??
        (await criarBriefing(id));
      revalidar(`/clientes/${id}`);
      return { link: url(ctx, `/b/${aberto.token}`), criadoEm: aberto.criadoEm, status: aberto.status };
    },
  },
  {
    nome: "agencia_perfil",
    titulo: "Perfil da agência e pasta do cliente",
    descricao:
      "Sem argumentos: mostra o perfil da agência (marca dos documentos) no formato perfil-agencia.json. Com campos do perfil: atualiza só esses campos (\"\" apaga; o logo se troca na tela Perfil da agência). Com cliente e pasta_drive (link ou id): define a pasta do cliente no Drive. Nunca invente dados da agência: use só o que o usuário informou.",
    entrada: z.object({
      cliente: z.string().optional(),
      pasta_drive: z.string().max(300).optional(),
      nome: z.string().optional(),
      cor_primaria: z.string().optional().describe("#RRGGBB"),
      cor_secundaria: z.string().optional().describe("#RRGGBB"),
      fonte: z.string().optional(),
      site: z.string().optional(),
      email: z.string().optional(),
      whatsapp: z.string().optional(),
      instagram: z.string().optional(),
      responsavel: z.string().optional(),
      cargo: z.string().optional(),
      cnpj: z.string().optional(),
      cidade_uf: z.string().optional(),
      pasta_clientes: z.string().optional().describe("Pasta Clientes no Drive (link ou id)"),
    }),
    async executar(a, ctx) {
      if (a.cliente && a.pasta_drive !== undefined) {
        const { id } = await acharCliente(a.cliente);
        const pasta = await definirPastaCliente(id, a.pasta_drive);
        revalidar(`/clientes/${id}`);
        return { ok: true, pastaDriveId: pasta, link: pasta ? linkPastaDrive(pasta) : null };
      }
      const novos = {
        nome: a.nome,
        corPrimaria: a.cor_primaria,
        corSecundaria: a.cor_secundaria,
        fonte: a.fonte,
        site: a.site,
        email: a.email,
        whatsapp: a.whatsapp,
        instagram: a.instagram,
        responsavelNome: a.responsavel,
        responsavelCargo: a.cargo,
        cnpj: a.cnpj,
        cidadeUf: a.cidade_uf,
        pastaClientesDriveId: a.pasta_clientes,
      };
      const p = Object.values(novos).some((v) => v !== undefined)
        ? await atualizarPerfil(novos).then((r) => (revalidar("/perfil-agencia"), r))
        : await carregarPerfil();
      if (!p) return { perfil: null, aviso: "Perfil da agência não cadastrado.", url: url(ctx, "/perfil-agencia") };
      return {
        perfil: perfilKit(p),
        temLogo: !!p.logo,
        pastaClientesDriveId: p.pastaClientesDriveId,
        url: url(ctx, "/perfil-agencia"),
      };
    },
  },
  {
    nome: "playbook_revisao",
    titulo: "Playbook: revisão mensal",
    descricao:
      "Revisões mensais do playbook (o que foi conferido, fontes e propostas) e, com detalhe=true, o que está para vencer no mês, as propostas abertas, o placar das intervenções e as notas do dono dos últimos 60 dias.",
    somenteLeitura: true,
    entrada: z.object({ detalhe: z.boolean().optional() }),
    async executar(a, ctx) {
      const revisoes = await ultimasRevisoes(6);
      return {
        revisoes,
        ...(a.detalhe ? { contexto: await contextoRevisao() } : {}),
        url: url(ctx, "/gestor-ia/playbook"),
      };
    },
  },
  {
    nome: "auditorias_listar",
    titulo: "Auditorias: histórico",
    descricao:
      "Histórico de auditorias (notas, cobertura, evolução). Com auditoria_id, traz o detalhe completo: pilares, todos os controles com estado e evidência, e prioridades.",
    entrada: z.object({
      cliente: z.string().optional(),
      plataforma: z.enum(["META", "GOOGLE"]).optional(),
      auditoria_id: z.string().optional(),
    }),
    somenteLeitura: true,
    async executar(a, ctx) {
      if (a.auditoria_id) {
        const x = await prisma.auditoria.findUnique({
          where: { id: a.auditoria_id },
          include: { client: { select: { nomeRazaoSocial: true } } },
        });
        if (!x) throw new ErroFerramenta("Auditoria não encontrada.");
        const nota = x.notaGeral == null ? null : Number(x.notaGeral);
        return {
          id: x.id,
          cliente: x.client.nomeRazaoSocial,
          plataforma: x.plataforma,
          em: x.criadoEm.toISOString(),
          periodo: x.periodo,
          skill: `${x.skillSlug} v${x.skillVersao}`,
          status: STATUS_LABEL[x.status] ?? x.status,
          notaGeral: nota,
          faixa: faixaDe(nota),
          cobertura: Number(x.cobertura),
          resumo: x.resumo,
          parametros: x.parametros,
          pilares: pilaresDe(x.pilares),
          controles: controlesDe(x.controles).map((c) => ({
            id: c.id,
            titulo: c.titulo,
            pilar: c.pilar,
            estado: ESTADO_LABEL[c.estado],
            gravidade: SEV_LABEL[c.sev] ?? c.sev,
            evidencia: c.evidencia,
            prioridade: c.quadrante ? QUADRANTES[c.quadrante] : null,
          })),
          url: url(ctx, `/gestor-ia/auditorias/${x.id}`),
        };
      }
      const where: Prisma.AuditoriaWhereInput = {};
      if (a.cliente) where.clientId = (await acharCliente(a.cliente)).id;
      if (a.plataforma) where.plataforma = a.plataforma;
      const xs = await prisma.auditoria.findMany({
        where,
        orderBy: { criadoEm: "desc" },
        take: 100,
        select: { id: true, plataforma: true, criadoEm: true, status: true, notaGeral: true, cobertura: true, skillVersao: true, client: { select: { nomeRazaoSocial: true } } },
      });
      return {
        quantidade: xs.length,
        auditorias: xs.map((x) => ({
          id: x.id,
          cliente: x.client.nomeRazaoSocial,
          plataforma: PLATAFORMAS[x.plataforma as "META" | "GOOGLE"]?.nome ?? x.plataforma,
          em: dia(x.criadoEm),
          status: STATUS_LABEL[x.status] ?? x.status,
          notaGeral: x.notaGeral == null ? null : Number(x.notaGeral),
          faixa: faixaDe(x.notaGeral == null ? null : Number(x.notaGeral)),
          cobertura: Number(x.cobertura),
          versaoDoChecklist: x.skillVersao,
        })),
        tela: url(ctx, "/gestor-ia/auditorias"),
      };
    },
  },
];

// ---------------------------------------------------------------------------
// Formato MCP
// ---------------------------------------------------------------------------
export function listaMcp() {
  return FERRAMENTAS.map((f) => {
    const schema = zodToJsonSchema(f.entrada, { target: "jsonSchema7", $refStrategy: "none" }) as Record<string, unknown>;
    delete schema.$schema;
    return {
      name: f.nome,
      title: f.titulo,
      description: f.descricao,
      inputSchema: schema,
      annotations: {
        title: f.titulo,
        readOnlyHint: Boolean(f.somenteLeitura),
        destructiveHint: Boolean(f.destrutiva),
        openWorldHint: false,
      },
    };
  });
}

export async function chamarFerramenta(nome: string, args: unknown, ctx: Contexto) {
  const f = FERRAMENTAS.find((x) => x.nome === nome);
  if (!f) throw new ErroFerramenta(`Ferramenta desconhecida: ${nome}`);
  const parsed = f.entrada.safeParse(args ?? {});
  if (!parsed.success)
    throw new ErroFerramenta(
      `Parâmetros inválidos: ${parsed.error.errors.map((e) => `${e.path.join(".") || "entrada"}: ${e.message}`).join("; ")}`
    );
  try {
    return await f.executar(parsed.data, ctx);
  } catch (e) {
    if (e instanceof ErroPlaybook || e instanceof ErroAuditoria || e instanceof ErroDocumento)
      throw new ErroFerramenta(e.message);
    throw e;
  }
}
