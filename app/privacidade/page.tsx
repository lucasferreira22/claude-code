import type { Metadata } from "next";

// Página pública (fora do grupo (app), então não pede login). A Meta exige
// uma política de privacidade para publicar o app do WhatsApp.
export const metadata: Metadata = {
  title: "Política de privacidade · Focus Digital",
  description: "Como a Focus Digital trata os dados no CRM e no atendimento pelo WhatsApp.",
};

const ATUALIZADA = "23/12/2026";

function Secao({ id, titulo, children }: { id?: string; titulo: string; children: React.ReactNode }) {
  return (
    <section id={id} className="space-y-2">
      <h2 className="text-lg font-semibold text-text-primary">{titulo}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-text-secondary">{children}</div>
    </section>
  );
}

export default function PrivacidadePage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
      <header className="mb-8 space-y-2">
        <img src="/logo-focus.svg" alt="Focus Digital" className="h-10 w-auto dark:hidden" />
        <img src="/logo-focus-branco.svg" alt="Focus Digital" className="hidden h-10 w-auto dark:block" />
        <h1 className="pt-4 text-2xl font-bold text-text-primary">Política de privacidade</h1>
        <p className="text-sm text-text-muted">Atualizada em {ATUALIZADA}</p>
      </header>

      <div className="card space-y-8 p-6 sm:p-8">
        <Secao titulo="Quem somos">
          <p>
            A Focus Digital é uma agência de tráfego pago. Este documento explica como tratamos os dados no nosso CRM interno e
            no atendimento automatizado pelo WhatsApp (API oficial do WhatsApp Business, da Meta), de acordo com a Lei Geral de
            Proteção de Dados (Lei 13.709/2018, LGPD).
          </p>
        </Secao>

        <Secao titulo="Quais dados tratamos">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Mensagens do WhatsApp:</strong> número de telefone, texto, áudios, imagens e documentos enviados ao nosso
              número, e a situação de entrega das mensagens.
            </li>
            <li>
              <strong>Dados de clientes da agência:</strong> nome, contatos, informações de contrato e dados de desempenho das
              contas de anúncio que o cliente nos autorizou a gerenciar.
            </li>
            <li>
              <strong>Dados de uso do CRM:</strong> registros de acesso e das ações feitas pela equipe.
            </li>
          </ul>
        </Secao>

        <Secao titulo="Para que usamos">
          <ul className="list-disc space-y-1 pl-5">
            <li>Responder aos pedidos feitos pelo WhatsApp e executar as tarefas solicitadas pela equipe da agência.</li>
            <li>Gerenciar campanhas, relatórios, criativos e o relacionamento com os clientes.</li>
            <li>Cumprir obrigações legais e contratuais.</li>
          </ul>
          <p>Não vendemos dados e não usamos as conversas para publicidade.</p>
        </Secao>

        <Secao titulo="Com quem compartilhamos">
          <p>Somente com os fornecedores necessários para o serviço funcionar, que tratam os dados em nosso nome:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Meta (WhatsApp Business Platform), para enviar e receber as mensagens.</li>
            <li>Vercel e Neon, para hospedagem do CRM e do banco de dados.</li>
            <li>
              Provedores de inteligência artificial (Anthropic e OpenAI, por meio do AI Gateway da Vercel), para entender as
              mensagens e transcrever áudios. O conteúdo é enviado apenas para gerar a resposta.
            </li>
            <li>Plataformas de anúncio (Meta Ads e Google Ads) e ferramentas de gestão usadas pela agência.</li>
          </ul>
        </Secao>

        <Secao titulo="Por quanto tempo guardamos">
          <p>
            As mensagens ficam guardadas enquanto forem úteis para o atendimento e para o histórico do trabalho com o cliente.
            Mídias (áudios, imagens e documentos) ficam nos servidores da Meta pelo prazo definido por ela; no CRM guardamos
            apenas a referência e o texto (por exemplo, a transcrição de um áudio).
          </p>
        </Secao>

        <Secao titulo="Segurança">
          <p>
            O acesso ao CRM é restrito à equipe da agência, com login e senha. As mensagens recebidas do WhatsApp são verificadas
            por assinatura digital da Meta, e o atendimento automático só responde a números previamente autorizados.
          </p>
        </Secao>

        <Secao id="exclusao" titulo="Seus direitos e exclusão de dados">
          <p>
            Você pode pedir a qualquer momento acesso, correção ou exclusão dos seus dados, ou revogar o consentimento. Para isso,
            envie uma mensagem para o mesmo número de WhatsApp com o pedido (por exemplo, &quot;quero excluir meus dados&quot;) ou
            fale com a Focus Digital pelos canais oficiais da agência. Respondemos em até 15 dias e confirmamos quando a exclusão
            for concluída.
          </p>
        </Secao>

        <Secao titulo="Mudanças nesta política">
          <p>Se esta política mudar, a nova versão será publicada nesta mesma página, com a data de atualização.</p>
        </Secao>
      </div>
    </main>
  );
}
