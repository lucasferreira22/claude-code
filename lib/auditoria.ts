// Auditoria de conta (Meta/Google). O catálogo de controles, os pesos e os
// limiares vêm da versão ATUAL da skill no playbook (nada fixo no código): se
// o playbook mudar, a próxima auditoria já usa o novo catálogo. O CRM calcula
// as notas com o método da skill; o Claude só informa o estado de cada
// controle com a evidência.
import { z } from "zod";
import type { Prisma, PrioridadeSugestao } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { acaoSchema, descreverAcao } from "@/lib/gestor-ia";
import { lerItem } from "@/lib/playbook";

export const PLATAFORMAS = {
  META: { slug: "trafego-pro-auditoria-meta", arquivo: "references/controles-meta.json", nome: "Meta Ads" },
  GOOGLE: { slug: "trafego-pro-auditoria-google", arquivo: "references/controles-google.json", nome: "Google Ads" },
} as const;
export type Plataforma = keyof typeof PLATAFORMAS;

export class ErroAuditoria extends Error {}

// Peso por severidade (método da skill: crítico 5, alto 3, médio 1, info 0).
const PESO_SEV: Record<string, number> = { critico: 5, alto: 3, medio: 1, info: 0 };
export const SEV_LABEL: Record<string, string> = { critico: "Crítico", alto: "Alto", medio: "Médio", info: "Informativo" };

const pilarSchema = z.object({ key: z.string(), peso: z.number(), nome: z.string(), justificativa: z.string().optional() });
const controleSchema = z.object({
  id: z.string(),
  pilar: z.string(),
  sev: z.string(),
  esforco: z.number(),
  base: z.string().optional(),
  auto: z.boolean().optional(),
  titulo: z.string(),
  verificar: z.string().optional(),
  corrigir: z.string().optional(),
  fonte: z.string().optional(),
});
const catalogoSchema = z.object({
  plataforma: z.string().optional(),
  versao: z.string().optional(),
  pilares: z.array(pilarSchema).min(1),
  controles: z.array(controleSchema).min(1),
});
export type Catalogo = z.infer<typeof catalogoSchema> & { slug: string; skillVersao: number };
export type ControleCatalogo = z.infer<typeof controleSchema>;

export async function carregarCatalogo(plataforma: Plataforma): Promise<Catalogo> {
  const cfg = PLATAFORMAS[plataforma];
  const { versao } = await lerItem(cfg.slug).catch(() => {
    throw new ErroAuditoria(`A skill ${cfg.slug} não está no playbook.`);
  });
  const bruto = versao.arquivos[cfg.arquivo];
  if (!bruto) throw new ErroAuditoria(`O catálogo ${cfg.arquivo} não está na versão atual da skill.`);
  const p = catalogoSchema.safeParse(JSON.parse(bruto));
  if (!p.success) throw new ErroAuditoria(`Catálogo inválido na skill (${p.error.errors[0]?.message}).`);
  return { ...p.data, slug: cfg.slug, skillVersao: versao.numero };
}

// ---------------------------------------------------------------------------
// Cálculo (método da skill)
// ---------------------------------------------------------------------------
export const ESTADOS = ["pass", "fail", "unknown", "na"] as const;
export type Estado = (typeof ESTADOS)[number];
export const ESTADO_LABEL: Record<Estado, string> = {
  pass: "Aprovado",
  fail: "Reprovado",
  unknown: "Sem evidência",
  na: "Não se aplica",
};

export type Resposta = { estado: Estado; evidencia?: string; acao?: unknown };

export type ControleAvaliado = {
  id: string;
  pilar: string;
  titulo: string;
  sev: string;
  esforco: number;
  estado: Estado;
  evidencia: string | null;
  corrigir: string | null;
  impacto: number;
  indice: number | null;
  quadrante: 1 | 2 | 3 | 4 | null;
};

export type PilarCalculado = {
  key: string;
  nome: string;
  peso: number;
  nota: number | null;
  cobertura: number | null;
  aprovados: number;
  reprovados: number;
  semEvidencia: number;
  naoSeAplica: number;
};

export const QUADRANTES: Record<1 | 2 | 3 | 4, string> = {
  1: "Fazer já",
  2: "Planejar",
  3: "Ajuste rápido",
  4: "Depois",
};

const r1 = (n: number) => Math.round(n * 10) / 10;

export function faixaDe(nota: number | null) {
  if (nota == null) return null;
  return nota >= 75 ? "Saudável" : nota >= 50 ? "Atenção" : "Crítico";
}

export function calcular(cat: Catalogo, respostas: Record<string, Resposta>, pesosPilares?: Record<string, number>) {
  const controles: ControleAvaliado[] = cat.controles.map((c) => {
    const r = respostas[c.id];
    const estado: Estado = r?.estado ?? "unknown";
    const impacto = PESO_SEV[c.sev] ?? 0;
    const falhou = estado === "fail";
    const quadrante = !falhou
      ? null
      : impacto >= 3 && c.esforco <= 2
        ? 1
        : impacto >= 3
          ? 2
          : impacto === 1 && c.esforco <= 2
            ? 3
            : 4;
    return {
      id: c.id,
      pilar: c.pilar,
      titulo: c.titulo,
      sev: c.sev,
      esforco: c.esforco,
      estado,
      evidencia: r?.evidencia?.trim() || null,
      corrigir: c.corrigir ?? null,
      impacto,
      indice: falhou ? Math.round((impacto / Math.max(c.esforco, 1)) * 100) / 100 : null,
      quadrante,
    };
  });

  const pilares: PilarCalculado[] = cat.pilares.map((p) => {
    const cs = controles.filter((c) => c.pilar === p.key);
    const peso = (est: Estado[]) => cs.filter((c) => est.includes(c.estado)).reduce((t, c) => t + c.impacto, 0);
    const aprov = peso(["pass"]);
    const conhecidos = peso(["pass", "fail"]);
    const aplicaveis = peso(["pass", "fail", "unknown"]);
    return {
      key: p.key,
      nome: p.nome,
      peso: pesosPilares?.[p.key] ?? p.peso,
      nota: conhecidos > 0 ? r1((100 * aprov) / conhecidos) : null,
      cobertura: aplicaveis > 0 ? r1((100 * conhecidos) / aplicaveis) : null,
      aprovados: cs.filter((c) => c.estado === "pass").length,
      reprovados: cs.filter((c) => c.estado === "fail").length,
      semEvidencia: cs.filter((c) => c.estado === "unknown").length,
      naoSeAplica: cs.filter((c) => c.estado === "na").length,
    };
  });

  const comNota = pilares.filter((p) => p.nota != null);
  const somaPesoNota = comNota.reduce((t, p) => t + p.peso, 0);
  const notaCalc = somaPesoNota > 0 ? r1(comNota.reduce((t, p) => t + p.nota! * p.peso, 0) / somaPesoNota) : null;
  const aplicaveis = pilares.filter((p) => p.cobertura != null);
  const somaPesoAplic = aplicaveis.reduce((t, p) => t + p.peso, 0);
  const cobertura = somaPesoAplic > 0 ? r1(aplicaveis.reduce((t, p) => t + p.cobertura! * p.peso, 0) / somaPesoAplic) : 0;
  const status = cobertura >= 80 ? "FINAL" : cobertura >= 60 ? "PROVISORIA" : "SEM_NOTA";
  // Abaixo de 60% de cobertura o método não dá nota geral.
  const notaGeral = status === "SEM_NOTA" ? null : notaCalc;
  return { controles, pilares, notaGeral, notaIndicativa: notaCalc, cobertura, status };
}

export const STATUS_LABEL: Record<string, string> = {
  FINAL: "Nota final",
  PROVISORIA: "Nota provisória",
  SEM_NOTA: "Sem nota (pouca evidência)",
};

// ---------------------------------------------------------------------------
// Registro
// ---------------------------------------------------------------------------
const estadoEntrada = z
  .enum(ESTADOS)
  .describe("pass = aprovado; fail = reprovado (evidência obrigatória); unknown = sem evidência; na = não se aplica");

export const registroSchema = z.object({
  plataforma: z.enum(["META", "GOOGLE"]),
  periodo: z.string().max(100).optional(),
  resumo: z.string().max(5000).optional(),
  parametros: z.record(z.unknown()).optional(),
  pesos_pilares: z.record(z.number().nonnegative()).optional(),
  respostas: z
    .array(
      z.object({
        id: z.string(),
        estado: estadoEntrada,
        evidencia: z.string().max(2000).optional(),
        acao: z.unknown().optional(),
      })
    )
    .min(1)
    .max(200),
});
export type RegistroEntrada = z.infer<typeof registroSchema>;

const CATEGORIA_POR_PILAR: Record<string, string> = {
  criativos: "CRIATIVO",
  termos: "TERMOS",
  verba: "ORCAMENTO",
  lances: "ORCAMENTO",
  frequencia: "CRIATIVO",
};

export async function registrarAuditoria(
  clientId: string,
  e: RegistroEntrada,
  origem: string,
  criadoPorId?: string | null
) {
  const cliente = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true, nomeRazaoSocial: true, cpaAlvo: true, roasAlvo: true, tipoConta: true },
  });
  if (!cliente) throw new ErroAuditoria("Cliente não encontrado.");
  const cat = await carregarCatalogo(e.plataforma);
  const ids = new Set(cat.controles.map((c) => c.id));
  const desconhecidos = e.respostas.filter((r) => !ids.has(r.id)).map((r) => r.id);
  if (desconhecidos.length)
    throw new ErroAuditoria(`Controles que não existem no catálogo atual: ${desconhecidos.join(", ")}. Releia com auditoria_catalogo.`);
  const semEvid = e.respostas.filter((r) => r.estado === "fail" && !r.evidencia?.trim()).map((r) => r.id);
  if (semEvid.length)
    throw new ErroAuditoria(`Todo controle reprovado precisa de evidência (número ou observação): ${semEvid.join(", ")}.`);
  if (e.pesos_pilares) {
    const soma = Object.values(e.pesos_pilares).reduce((t, n) => t + n, 0);
    if (Math.abs(soma - 100) > 0.01) throw new ErroAuditoria("Os pesos dos pilares precisam somar 100.");
  }

  const respostas: Record<string, Resposta> = {};
  for (const r of e.respostas) respostas[r.id] = { estado: r.estado, evidencia: r.evidencia, acao: r.acao };
  const calc = calcular(cat, respostas, e.pesos_pilares);
  const acoes = new Map<string, Prisma.InputJsonValue>();
  for (const r of e.respostas) {
    if (r.estado !== "fail" || r.acao == null) continue;
    const a = acaoSchema.safeParse(r.acao);
    if (a.success) acoes.set(r.id, a.data as unknown as Prisma.InputJsonValue);
  }
  const parametros = {
    ...(e.parametros ?? {}),
    cpaAlvoCliente: cliente.cpaAlvo == null ? null : Number(cliente.cpaAlvo),
    roasAlvoCliente: cliente.roasAlvo == null ? null : Number(cliente.roasAlvo),
    tipoConta: cliente.tipoConta,
    ...(e.pesos_pilares ? { pesosPilares: e.pesos_pilares } : {}),
  };
  const plataforma = e.plataforma;

  const resultado = await prisma.$transaction(async (tx) => {
    const aud = await tx.auditoria.create({
      data: {
        clientId,
        plataforma,
        periodo: e.periodo ?? null,
        skillSlug: cat.slug,
        skillVersao: cat.skillVersao,
        status: calc.status,
        notaGeral: calc.notaGeral,
        cobertura: calc.cobertura,
        pilares: calc.pilares as unknown as Prisma.InputJsonValue,
        controles: calc.controles as unknown as Prisma.InputJsonValue,
        parametros: parametros as Prisma.InputJsonValue,
        resumo: e.resumo?.trim() || null,
        origem,
        criadoPorId: criadoPorId ?? null,
      },
    });

    // Sugestões pendentes de auditorias anteriores deste cliente/plataforma.
    const pendentes = await tx.gestorSugestao.findMany({
      where: { clientId, plataforma, status: "PENDENTE", controleId: { not: null } },
      select: { id: true, controleId: true },
    });
    const pendPorControle = new Map(pendentes.map((p) => [p.controleId!, p.id]));
    let resolvidas = 0;
    let criadas = 0;
    for (const c of calc.controles) {
      const pend = pendPorControle.get(c.id);
      if (c.estado === "pass" && pend) {
        // O problema sumiu: aprovado nesta auditoria.
        await tx.gestorSugestao.update({
          where: { id: pend },
          data: { status: "FEITA", resolvidoEm: new Date(), detalhe: undefined },
        });
        resolvidas++;
        continue;
      }
      // Viram sugestão as reprovações de impacto alto/crítico (Fazer já e Planejar).
      if (c.estado !== "fail" || (c.quadrante !== 1 && c.quadrante !== 2)) continue;
      const detalhe = [
        `Evidência: ${c.evidencia}`,
        c.corrigir ? `Como corrigir: ${c.corrigir}` : null,
        `Auditoria ${PLATAFORMAS[plataforma].nome} · ${c.id} · gravidade ${SEV_LABEL[c.sev] ?? c.sev} · ${QUADRANTES[c.quadrante]}`,
      ]
        .filter(Boolean)
        .join("\n");
      const prioridade: PrioridadeSugestao = c.sev === "critico" || c.quadrante === 1 ? "ALTA" : "MEDIA";
      if (pend) {
        await tx.gestorSugestao.update({
          where: { id: pend },
          data: { auditoriaId: aud.id, detalhe, prioridade, ...(acoes.has(c.id) ? { acao: acoes.get(c.id) } : {}) },
        });
        continue;
      }
      await tx.gestorSugestao.create({
        data: {
          auditoriaId: aud.id,
          controleId: c.id,
          clientId,
          clienteNome: cliente.nomeRazaoSocial,
          plataforma,
          prioridade,
          categoria: CATEGORIA_POR_PILAR[c.pilar] ?? "CAMPANHA",
          titulo: `[Auditoria] ${c.titulo}`,
          detalhe,
          acao: acoes.get(c.id),
        },
      });
      criadas++;
    }
    return { aud, criadas, resolvidas };
  });

  const prioridades = calc.controles
    .filter((c) => c.estado === "fail")
    .sort((a, b) => (a.quadrante ?? 9) - (b.quadrante ?? 9) || (b.indice ?? 0) - (a.indice ?? 0))
    .slice(0, 10);
  const pendentesCriticos = calc.controles.filter((c) => c.estado === "unknown" && c.sev === "critico");
  return {
    id: resultado.aud.id,
    cliente: cliente.nomeRazaoSocial,
    plataforma,
    skill: `${cat.slug} v${cat.skillVersao}`,
    status: calc.status,
    notaGeral: calc.notaGeral,
    faixa: faixaDe(calc.notaGeral),
    cobertura: calc.cobertura,
    pilares: calc.pilares,
    prioridades: prioridades.map((c) => ({
      id: c.id,
      titulo: c.titulo,
      quadrante: QUADRANTES[c.quadrante!],
      gravidade: SEV_LABEL[c.sev] ?? c.sev,
      acaoAplicavel: acoes.has(c.id) ? descreverAcao(acaoSchema.parse(acoes.get(c.id))) : null,
    })),
    evidenciasCriticasPendentes: pendentesCriticos.map((c) => `${c.id}: ${c.titulo}`),
    sugestoesCriadas: resultado.criadas,
    sugestoesResolvidas: resultado.resolvidas,
  };
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------
export function pilaresDe(v: Prisma.JsonValue): PilarCalculado[] {
  return Array.isArray(v) ? (v as unknown as PilarCalculado[]) : [];
}
export function controlesDe(v: Prisma.JsonValue): ControleAvaliado[] {
  return Array.isArray(v) ? (v as unknown as ControleAvaliado[]) : [];
}

// Última auditoria por cliente e plataforma, com a anterior para comparar.
export async function ultimasAuditorias() {
  const todas = await prisma.auditoria.findMany({
    orderBy: { criadoEm: "desc" },
    select: {
      id: true,
      clientId: true,
      plataforma: true,
      status: true,
      notaGeral: true,
      cobertura: true,
      criadoEm: true,
      skillVersao: true,
      client: { select: { nomeRazaoSocial: true } },
    },
  });
  const porChave = new Map<string, typeof todas>();
  for (const a of todas) {
    const k = `${a.clientId}:${a.plataforma}`;
    porChave.set(k, [...(porChave.get(k) ?? []), a]);
  }
  return [...porChave.values()]
    .map(([atual, anterior]) => ({ atual, anterior: anterior ?? null }))
    .sort((x, y) => x.atual.client.nomeRazaoSocial.localeCompare(y.atual.client.nomeRazaoSocial));
}
