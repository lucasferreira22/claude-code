// Servidor MCP do CRM (Streamable HTTP, sem sessão). O Claude conecta aqui
// como "conector personalizado", autenticando via OAuth (/oauth/autorizar).
import { NextResponse } from "next/server";
import { CORS, json, preflight } from "@/lib/mcp/http";
import { origemDe, usuarioDoToken } from "@/lib/mcp/oauth";
import { chamarFerramenta, ErroFerramenta, listaMcp, type Contexto } from "@/lib/mcp/ferramentas";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const VERSOES = ["2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCOES = `CRM da Focus Digital (agência de tráfego pago): clientes, funil comercial, financeiro (mensalidades, cobranças avulsas, hospedagens), serviços, agências parceiras e o Gestor de tráfego IA.
- Use clientes_buscar para achar o cliente e use o id nas ações seguintes.
- Valores em reais (número), datas AAAA-MM-DD, meses AAAA-MM.
- Ferramentas com "confirmar" são irreversíveis: descreva o que será feito, peça o OK do usuário e só então chame com confirmar=true.
- Ações do Gestor IA em campanhas: gestor_acao_preparar mostra a prévia; PARE e espere o usuário confirmar antes de gestor_acao_confirmar.
- Playbook vivo: antes de tarefas de tráfego (auditoria, monitor, plano de mídia, testes, criativos) ou de gerar documentos (briefing, proposta, contrato, apresentação), ache a skill com playbook_listar e siga a versão atual com playbook_ler (e os arquivos de apoio). Não use memória antiga no lugar dela.
- Quando um resultado, uma nota do usuário ou uma mudança das plataformas mostrar que algo do playbook está errado ou velho, proponha a correção com playbook_propor, citando fontes. Nunca aprove sem o OK do usuário.
- Auditoria de conta (Meta/Google): auditoria_catalogo (checklist atual + metas do cliente) → leia a skill e o guia de evidências no playbook → levante os dados no NoBreakAds → avalie cada controle com evidência → auditoria_registrar. O CRM calcula as notas; não calcule de cabeça nem invente evidência (sem dado = unknown).
- Metas do cliente (CPA alvo, ROAS alvo, ticket, margem, tipo de conta) ficam em cliente_detalhes; preencha com cliente_atualizar quando o usuário informar.
- Documentos (briefing, plano de mídia, proposta, contrato, apresentação): documento_pedir põe na fila da tarefa agendada. Para gerar na hora: documento_pedir → documentos_listar com documento_id (contexto, perfil da agência e skill) → playbook_ler da skill e do motor de documentos → gere o arquivo → salve na pasta do cliente no Drive → documento_concluir com os links. Briefing do cliente: briefing_link.
- Responda em português.`;

type Req = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const ok = (id: Req["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const erro = (id: Req["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function tratar(m: Req, ctx: Contexto) {
  const id = m.id;
  switch (m.method) {
    case "initialize": {
      const pedida = String(m.params?.protocolVersion ?? "");
      return ok(id, {
        protocolVersion: VERSOES.includes(pedida) ? pedida : VERSOES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "crm-focus-digital", title: "CRM Focus Digital", version: "1.0.0" },
        instructions: INSTRUCOES,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: listaMcp() });
    case "tools/call": {
      const nome = String(m.params?.name ?? "");
      try {
        const r = await chamarFerramenta(nome, m.params?.arguments, ctx);
        const estruturado = r && typeof r === "object" && !Array.isArray(r) ? (r as Record<string, unknown>) : { resultado: r };
        return ok(id, {
          content: [{ type: "text", text: JSON.stringify(r, null, 1) }],
          structuredContent: estruturado,
        });
      } catch (e) {
        const msg =
          e instanceof ErroFerramenta
            ? e.message
            : (console.error(`[mcp] ${nome}`, e), `Erro ao executar ${nome}: ${e instanceof Error ? e.message : String(e)}`);
        return ok(id, { content: [{ type: "text", text: msg }], isError: true });
      }
    }
    case "resources/list":
      return ok(id, { resources: [] });
    case "prompts/list":
      return ok(id, { prompts: [] });
    default:
      return erro(id, -32601, `Método não suportado: ${m.method}`);
  }
}

export async function POST(req: Request) {
  const origem = origemDe(req.headers, req.url);
  const user = await usuarioDoToken(req.headers.get("authorization"));
  if (!user)
    return json({ error: "invalid_token", error_description: "Conecte o CRM pelo OAuth." }, 401, {
      "WWW-Authenticate": `Bearer resource_metadata="${origem}/.well-known/oauth-protected-resource/api/mcp"`,
    });

  let corpo: unknown;
  try {
    corpo = await req.json();
  } catch {
    return json(erro(null, -32700, "JSON inválido"), 400);
  }
  const ctx: Contexto = { userId: user.id, userNome: user.nome, origem };
  const lote = Array.isArray(corpo);
  const msgs = (lote ? corpo : [corpo]) as Req[];
  const respostas = [];
  for (const m of msgs) {
    if (!m || typeof m !== "object" || typeof m.method !== "string") {
      respostas.push(erro(m?.id, -32600, "Requisição inválida"));
      continue;
    }
    // Notificações (sem id) não têm resposta.
    if (m.id === undefined || m.method.startsWith("notifications/")) continue;
    respostas.push(await tratar(m, ctx));
  }
  if (!respostas.length) return new NextResponse(null, { status: 202, headers: CORS });
  return json(lote ? respostas : respostas[0]);
}

// Sem stream SSE do servidor nem sessões.
const naoPermitido = () => new NextResponse(null, { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS" } });
export const GET = naoPermitido;
export const DELETE = naoPermitido;
export const OPTIONS = preflight;
