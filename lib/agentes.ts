// Tela "Agentes": cada automação do CRM vista como um agente da equipe, com
// o que faz, onde roda, quando roda e o que está fazendo agora (lido do banco).
import { prisma } from "@/lib/prisma";
import { ROTULO_DOCUMENTO } from "@/lib/documentos";
import { ROTULO_FORMATO, orcamentoCriativos, type FormatoCriativo } from "@/lib/criativos";

export type StatusAgente = "trabalhando" | "aguardando" | "atencao" | "em_breve";
export type Agente = {
  id: string;
  nome: string;
  curto?: string; // nome no gráfico, quando o completo é longo
  papel: string;
  baseadoEm: string;
  descricao: string;
  onde: string;
  quando: string;
  proximaEm: string | null; // ISO
  cor: string; // brilho do nó
  orbita: 1 | 2 | 3;
  status: StatusAgente;
  agora: string;
  ultima: { em: string; texto: string } | null;
  numeros: { rotulo: string; valor: string }[];
  link: string | null;
};

// Agenda no fuso de São Paulo (UTC-3, sem horário de verão).
type Agenda =
  | { tipo: "diario"; h: number; m: number }
  | { tipo: "uteis"; horas: number[]; m: number }
  | { tipo: "dias"; dias: number[]; h: number; m: number };

const OFFSET = 3 * 3600_000;
export function proximaExecucao(a: Agenda, agora = new Date()): Date {
  const sp = new Date(agora.getTime() - OFFSET); // "relógio" de SP em campos UTC
  for (let d = 0; d < 40; d++) {
    const dia = new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() + d));
    const semana = dia.getUTCDay();
    const horarios: [number, number][] =
      a.tipo === "diario"
        ? [[a.h, a.m]]
        : a.tipo === "uteis"
          ? semana === 0 || semana === 6
            ? []
            : a.horas.map((h) => [h, a.m] as [number, number])
          : a.dias.includes(dia.getUTCDate())
            ? [[a.h, a.m]]
            : [];
    for (const [h, m] of horarios) {
      const t = new Date(dia.getTime() + h * 3600_000 + m * 60_000 + OFFSET);
      if (t > agora) return t;
    }
  }
  return agora;
}

const AGENDA = {
  gestor: { tipo: "dias", dias: [1, 16], h: 7, m: 42 } as Agenda,
  monitor: { tipo: "diario", h: 9, m: 0 } as Agenda,
  documentos: { tipo: "uteis", horas: [9, 15, 18], m: 47 } as Agenda,
  revisor: { tipo: "dias", dias: [2], h: 10, m: 23 } as Agenda,
  criativos: { tipo: "uteis", horas: [9, 14, 18], m: 17 } as Agenda,
};

const diaSP = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const n = (v: number) => v.toLocaleString("pt-BR");

export async function statusAgentes() {
  const agora = new Date();
  const hoje = diaSP();
  const d30 = new Date(Date.now() - 30 * 86_400_000);
  const [
    analise,
    sugPend,
    sugFeitas30,
    exec,
    alertas,
    aguardando,
    ultimaIntervencao,
    concluidas,
    melhorou,
    ultimaAud,
    aud90,
    gerando,
    fila,
    erros,
    ultimoDoc,
    linksAbertos,
    respondidos30,
    ultimoBriefing,
    revisao,
    propPend,
    criGerando,
    criAprovar,
    criFila,
    criErro,
    criUltimo,
    criOrc,
  ] = await Promise.all([
    prisma.gestorAnalise.findFirst({ orderBy: { rodadaEm: "desc" }, select: { rodadaEm: true, _count: { select: { sugestoes: true } } } }),
    prisma.gestorSugestao.count({ where: { status: "PENDENTE", NOT: { categoria: "ALERTA" } } }),
    prisma.gestorSugestao.count({ where: { status: "FEITA", resolvidoEm: { gte: d30 } } }),
    prisma.monitorExecucao.findFirst({ orderBy: { dia: "desc" } }),
    prisma.gestorSugestao.count({ where: { status: "PENDENTE", categoria: "ALERTA" } }),
    prisma.intervencao.count({ where: { status: "AGUARDANDO" } }),
    prisma.intervencao.findFirst({ where: { status: "CONCLUIDA" }, orderBy: { atualizadoEm: "desc" }, select: { atualizadoEm: true, veredito: true, client: { select: { nomeRazaoSocial: true } } } }),
    prisma.intervencao.count({ where: { status: "CONCLUIDA", veredito: { in: ["MELHOROU", "PIOROU", "ESTAVEL"] } } }),
    prisma.intervencao.count({ where: { status: "CONCLUIDA", veredito: "MELHOROU" } }),
    prisma.auditoria.findFirst({ orderBy: { criadoEm: "desc" }, select: { criadoEm: true, plataforma: true, notaGeral: true, client: { select: { nomeRazaoSocial: true } } } }),
    prisma.auditoria.count({ where: { criadoEm: { gte: new Date(Date.now() - 90 * 86_400_000) } } }),
    prisma.documento.findFirst({ where: { status: "GERANDO", travadoAte: { gt: agora } }, select: { tipo: true, client: { select: { nomeRazaoSocial: true } } } }),
    prisma.documento.count({ where: { status: { in: ["PEDIDO", "GERANDO"] } } }),
    prisma.documento.count({ where: { status: "ERRO" } }),
    prisma.documento.findFirst({ where: { status: "PRONTO" }, orderBy: { geradoEm: "desc" }, select: { geradoEm: true, titulo: true, tipo: true } }),
    prisma.briefing.count({ where: { status: "ENVIADO" } }),
    prisma.briefing.count({ where: { status: "RESPONDIDO", respondidoEm: { gte: d30 } } }),
    prisma.briefing.findFirst({ where: { status: "RESPONDIDO" }, orderBy: { respondidoEm: "desc" }, select: { respondidoEm: true, client: { select: { nomeRazaoSocial: true } } } }),
    prisma.playbookRevisao.findFirst({ orderBy: { mes: "desc" } }),
    prisma.playbookProposta.count({ where: { status: "PENDENTE" } }),
    prisma.pedidoCriativo.findFirst({ where: { status: "GERANDO", travadoAte: { gt: agora } }, select: { formato: true, client: { select: { nomeRazaoSocial: true } } } }),
    prisma.pedidoCriativo.count({ where: { status: "PARA_APROVAR" } }),
    prisma.pedidoCriativo.count({ where: { status: { in: ["PEDIDO", "GERANDO", "AJUSTE"] } } }),
    prisma.pedidoCriativo.count({ where: { status: "ERRO" } }),
    prisma.pedidoCriativo.findFirst({ where: { entregueEm: { not: null } }, orderBy: { entregueEm: "desc" }, select: { entregueEm: true, formato: true, client: { select: { nomeRazaoSocial: true } } } }),
    orcamentoCriativos(),
  ]);

  const monitorRodando = !!exec && exec.dia === hoje && !exec.concluidoEm && !!exec.travadoAte && exec.travadoAte > agora;
  const acerto = concluidas ? Math.round((melhorou / concluidas) * 100) : null;

  const agentes: Agente[] = [
    {
      id: "gestor",
      baseadoEm: "Equipe de IA: agentes Gestor de Tráfego A/B (papel); rotina criada pela Focus",
      nome: "Gestor de Tráfego",
      papel: "Analisa campanhas e criativos e sugere otimizações",
      descricao:
        "Lê todas as contas ativas no NoBreakAds, compara cada anúncio com o próprio conjunto e com ele mesmo no tempo, segue as suas notas e manda as sugestões para o CRM e para o grupo Gestor IA. Nunca altera nada: quem aplica é você, no botão Aplicar.",
      onde: "Tarefa agendada do Claude",
      quando: "Dias 1 e 16, às 7h42",
      proximaEm: iso(proximaExecucao(AGENDA.gestor, agora)),
      cor: "#ED021B",
      orbita: 1,
      status: sugPend > 0 ? "atencao" : "aguardando",
      agora: sugPend > 0 ? `${n(sugPend)} sugestão(ões) esperando sua decisão` : "Aguardando a próxima rodada",
      ultima: analise ? { em: analise.rodadaEm.toISOString(), texto: `Rodada com ${n(analise._count.sugestoes)} sugestões` } : null,
      numeros: [
        { rotulo: "Pendentes", valor: n(sugPend) },
        { rotulo: "Aplicadas em 30 dias", valor: n(sugFeitas30) },
      ],
      link: "/gestor-ia",
    },
    {
      id: "monitor",
      baseadoEm: "Tráfego PRO: skill Monitor diário",
      nome: "Monitor Diário",
      papel: "Vigia as contas todo dia e dispara alertas",
      descricao:
        "Confere CPA acima do alvo, gasto sem conversão, frequência, queda de CTR, campanha sem entrega e saldo baixo, com limites calibrados para cada cliente. Alerta que normaliza sai sozinho, e os alertas novos do dia vão numa mensagem só para o grupo interno do WhatsApp.",
      onde: "Rotina da Vercel (CRM)",
      quando: "Todo dia, às 9h",
      proximaEm: iso(proximaExecucao(AGENDA.monitor, agora)),
      cor: "#F97316",
      orbita: 1,
      status: monitorRodando ? "trabalhando" : alertas > 0 ? "atencao" : "aguardando",
      agora: monitorRodando
        ? `Analisando as contas: ${n(exec!.processados)} de ${n(exec!.clientes)} clientes`
        : alertas > 0
          ? `${n(alertas)} alerta(s) ativo(s)`
          : "Tudo dentro dos limites",
      ultima: exec
        ? {
            em: (exec.concluidoEm ?? exec.atualizadoEm).toISOString(),
            texto: exec.concluidoEm ? `Rodada de ${exec.dia}: ${n(exec.processados)} clientes` : `Rodada de ${exec.dia} em andamento`,
          }
        : null,
      numeros: [
        { rotulo: "Alertas ativos", valor: n(alertas) },
        { rotulo: "Clientes na última rodada", valor: exec ? n(exec.clientes) : "—" },
      ],
      link: "/gestor-ia/monitor",
    },
    {
      id: "resultados",
      baseadoEm: "Rotinas Validadas: Releitura D+3 e D+7; habilidade Aplicação com registro",
      nome: "Analista de Resultados",
      papel: "Relê cada ação aplicada em D+3 e D+7",
      descricao:
        "Compara a janela depois da mudança com a mesma janela antes e dá o veredito (melhorou, piorou, estável). O placar ensina o Gestor de Tráfego e a revisão do Playbook.",
      onde: "Rotina da Vercel (CRM), junto com o monitor",
      quando: "Todo dia, às 9h",
      proximaEm: iso(proximaExecucao(AGENDA.monitor, agora)),
      cor: "#22C55E",
      orbita: 1,
      status: monitorRodando && aguardando > 0 ? "trabalhando" : "aguardando",
      agora: aguardando > 0 ? `${n(aguardando)} ação(ões) aguardando releitura` : "Nenhuma ação esperando releitura",
      ultima: ultimaIntervencao
        ? {
            em: ultimaIntervencao.atualizadoEm.toISOString(),
            texto: `${ultimaIntervencao.client?.nomeRazaoSocial ?? "Cliente"}: ${ultimaIntervencao.veredito?.toLowerCase() ?? "concluída"}`,
          }
        : null,
      numeros: [
        { rotulo: "Aguardando", valor: n(aguardando) },
        { rotulo: "Taxa de acerto", valor: acerto == null ? "—" : `${acerto}%` },
      ],
      link: "/gestor-ia/resultados",
    },
    {
      id: "auditor",
      baseadoEm: "Tráfego PRO: skills Auditoria Meta e Auditoria Google",
      nome: "Auditor de Contas",
      papel: "Audita Meta e Google pelo checklist do Playbook",
      descricao:
        "Avalia cada controle com evidência (54 na Meta, 51 no Google), dá nota por pilar e transforma as falhas de maior impacto em sugestões. Roda quando você pede no chat.",
      onde: "Claude, quando você pede",
      quando: "Sob demanda",
      proximaEm: null,
      cor: "#A855F7",
      orbita: 2,
      status: "aguardando",
      agora: "Pronto para auditar quando você pedir",
      ultima: ultimaAud
        ? {
            em: ultimaAud.criadoEm.toISOString(),
            texto: `${ultimaAud.client.nomeRazaoSocial} (${ultimaAud.plataforma === "META" ? "Meta" : "Google"})${ultimaAud.notaGeral != null ? `: nota ${Number(ultimaAud.notaGeral).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}` : ""}`,
          }
        : null,
      numeros: [{ rotulo: "Auditorias em 90 dias", valor: n(aud90) }],
      link: "/gestor-ia/auditorias",
    },
    {
      id: "documentos",
      baseadoEm: "Tráfego PRO: skills de briefing, plano de mídia, proposta, contrato, apresentação e motor de documentos",
      nome: "Produtor de Documentos",
      papel: "Gera briefing, plano de mídia, proposta, contrato e apresentação",
      descricao:
        "Pega os pedidos da fila, segue a versão atual da skill, usa os números reais do NoBreakAds e a marca da agência, e salva na pasta do cliente no Drive.",
      onde: "Tarefa agendada do Claude",
      quando: "Dias úteis, às 9h47, 15h47 e 18h47",
      proximaEm: iso(proximaExecucao(AGENDA.documentos, agora)),
      cor: "#38BDF8",
      orbita: 2,
      status: gerando ? "trabalhando" : erros > 0 ? "atencao" : "aguardando",
      agora: gerando
        ? `Gerando ${ROTULO_DOCUMENTO[gerando.tipo].toLowerCase()} de ${gerando.client.nomeRazaoSocial}`
        : erros > 0
          ? `${n(erros)} pedido(s) com erro`
          : fila > 0
            ? `${n(fila)} pedido(s) na fila`
            : "Fila vazia",
      ultima: ultimoDoc?.geradoEm ? { em: ultimoDoc.geradoEm.toISOString(), texto: ultimoDoc.titulo ?? ROTULO_DOCUMENTO[ultimoDoc.tipo] } : null,
      numeros: [
        { rotulo: "Na fila", valor: n(fila) },
        { rotulo: "Com erro", valor: n(erros) },
      ],
      link: "/gestor-ia/documentos",
    },
    {
      id: "briefing",
      baseadoEm: "Criado pela Focus, a partir da skill Briefing do cliente (Tráfego PRO)",
      nome: "Recepção de Briefing",
      papel: "Recebe o briefing que o cliente responde pelo link",
      descricao:
        "Guarda as respostas, preenche ticket e margem no cadastro (quando estão vazios), anota divergências no diário e pede o resumo em PDF ao Produtor de Documentos.",
      onde: "No CRM, na hora em que o cliente envia",
      quando: "Em tempo real",
      proximaEm: null,
      cor: "#EAB308",
      orbita: 2,
      status: "aguardando",
      agora: linksAbertos > 0 ? `${n(linksAbertos)} link(s) aguardando resposta` : "Nenhum link aberto",
      ultima: ultimoBriefing?.respondidoEm
        ? { em: ultimoBriefing.respondidoEm.toISOString(), texto: `${ultimoBriefing.client.nomeRazaoSocial} respondeu` }
        : null,
      numeros: [
        { rotulo: "Links abertos", valor: n(linksAbertos) },
        { rotulo: "Respondidos em 30 dias", valor: n(respondidos30) },
      ],
      link: null,
    },
    {
      id: "revisor",
      baseadoEm: "Criado pela Focus (não existe no pacote), para o Playbook não ficar desatualizado",
      nome: "Revisor do Playbook",
      papel: "Mantém skills e regras atualizadas",
      descricao:
        "Pesquisa as novidades oficiais da Meta, Google, WhatsApp e LGPD, cruza com os resultados e as suas notas e propõe as mudanças com fonte. Nada muda sem a sua aprovação.",
      onde: "Tarefa agendada do Claude",
      quando: "Todo dia 2, às 10h23",
      proximaEm: iso(proximaExecucao(AGENDA.revisor, agora)),
      cor: "#14B8A6",
      orbita: 2,
      status: propPend > 0 ? "atencao" : "aguardando",
      agora: propPend > 0 ? `${n(propPend)} proposta(s) esperando sua aprovação` : "Aguardando a próxima revisão",
      ultima: revisao?.concluidaEm ? { em: revisao.concluidaEm.toISOString(), texto: `Revisão ${revisao.mes}: ${n(revisao.propostas)} proposta(s)` } : null,
      numeros: [{ rotulo: "Propostas pendentes", valor: n(propPend) }],
      link: "/gestor-ia/playbook/propostas",
    },
    {
      id: "criativos",
      nome: "Criativos",
      baseadoEm: "Equipe de IA: Designer de Mídias, Motion e Crítico Criativo; Tráfego PRO: Criativos e ganchos, Copy de anúncio",
      papel: "Cria imagens e vídeos de anúncio e sobe pausado depois da sua aprovação",
      descricao:
        "Lê os anúncios campeões e cansados no NoBreakAds, segue as skills de criação e as suas notas (sem estilo fixo), cria imagens no Kairogen e edita vídeos no HyperFrames a partir dos takes do Drive. Você aprova, pede ajuste ou reprova; aprovado, ele sobe o anúncio PAUSADO.",
      onde: "Tarefa agendada do Claude",
      quando: "Dias úteis, às 9h17, 14h17 e 18h17",
      proximaEm: iso(proximaExecucao(AGENDA.criativos, agora)),
      cor: "#E879F9",
      orbita: 2,
      status: criGerando ? "trabalhando" : criAprovar > 0 || criErro > 0 ? "atencao" : "aguardando",
      agora: criGerando
        ? `Criando ${ROTULO_FORMATO[criGerando.formato as FormatoCriativo]?.toLowerCase() ?? "criativo"} de ${criGerando.client.nomeRazaoSocial}`
        : criAprovar > 0
          ? `${n(criAprovar)} criativo(s) esperando sua aprovação`
          : criErro > 0
            ? `${n(criErro)} pedido(s) com erro`
            : criFila > 0
              ? `${n(criFila)} pedido(s) na fila`
              : "Fila vazia",
      ultima: criUltimo?.entregueEm
        ? { em: criUltimo.entregueEm.toISOString(), texto: `${ROTULO_FORMATO[criUltimo.formato as FormatoCriativo] ?? criUltimo.formato} de ${criUltimo.client.nomeRazaoSocial}` }
        : null,
      numeros: [
        { rotulo: "Para aprovar", valor: n(criAprovar) },
        { rotulo: "Na fila", valor: n(criFila) },
        { rotulo: "Créditos no mês", valor: `${n(criOrc.usado)} de ${n(criOrc.teto)}` },
      ],
      link: "/gestor-ia/criativos",
    },
    ...(
      [
        ["gerente", "Gerente Geral", undefined, "Boletim da manhã: alertas, fila, cobranças e o que precisa de decisão", "Equipe de IA: agente Gerente Geral", "#F43F5E"],
        ["cs", "Sucesso do Cliente", undefined, "Saúde 360 de cada cliente e risco de cancelamento", "Equipe de IA: agente CS Sucesso do Cliente", "#60A5FA"],
        ["espiao", "Espião de Mercado", undefined, "Anúncios e ofertas dos concorrentes na Biblioteca de Anúncios", "Tráfego PRO: skill Espionagem de concorrentes", "#FB923C"],
        ["atendimento", "Atendimento", undefined, "Responde e encaminha pedidos dos clientes pela linha de WhatsApp", "Equipe de IA: agente Atendimento", "#34D399"],
        ["projetos", "Gestor de Projetos", "Projetos", "Fila do dia, prazos e rastreio de entregas por ID", "Equipe de IA: agente Gestor de Projetos", "#FBBF24"],
        ["planejador", "Planejador de Contas", "Planejador", "Hipóteses, testes A/B e plano por cliente", "Equipe de IA: agente Planejador de Contas", "#818CF8"],
        ["proativo", "Proativo", undefined, "Procura oportunidades na carteira e propõe ações antes de alguém pedir", "Equipe de IA: agente Proativo", "#F472B6"],
        ["instagram", "Relacionamento Instagram", "Instagram", "Posts e comentários do Instagram dos clientes", "Equipe de IA: agente Relacionamento Instagram", "#C084FC"],
        ["gestor_b", "Gestor de Tráfego B", "Gestor B", "Segunda carteira de tráfego (só se houver duas carteiras)", "Equipe de IA: agente Gestor de Tráfego B", "#FCA5A5"],
      ] as const
    ).map(
      ([id, nome, curto, papel, baseadoEm, cor]): Agente => ({
        id,
        nome,
        curto,
        papel,
        baseadoEm,
        descricao: "Planejado. As instruções completas já estão no Playbook; entra na equipe nas próximas etapas.",
        onde: "—",
        quando: "Em breve",
        proximaEm: null,
        cor,
        orbita: 3,
        status: "em_breve",
        agora: "Em breve",
        ultima: null,
        numeros: [],
        link: null,
      })
    ),
  ];

  const ativos = agentes.filter((a) => a.status !== "em_breve");
  return {
    agentes,
    orquestrador: {
      trabalhando: ativos.filter((a) => a.status === "trabalhando").length,
      ativos: ativos.length,
      decisoes: sugPend + alertas + propPend + erros + criAprovar,
      resumo: [
        sugPend ? `${n(sugPend)} sugestão(ões)` : null,
        alertas ? `${n(alertas)} alerta(s)` : null,
        propPend ? `${n(propPend)} proposta(s) do Playbook` : null,
        erros ? `${n(erros)} documento(s) com erro` : null,
        criAprovar ? `${n(criAprovar)} criativo(s) para aprovar` : null,
      ].filter(Boolean) as string[],
    },
    atualizadoEm: agora.toISOString(),
  };
}

export type StatusEquipe = Awaited<ReturnType<typeof statusAgentes>>;
