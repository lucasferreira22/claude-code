import { statusAgentes } from "@/lib/agentes";
import { AgentesOrbita } from "@/components/agentes-orbita";

export const dynamic = "force-dynamic";
export const metadata = { title: "Agentes" };

export default async function AgentesPage() {
  const dados = await statusAgentes();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Agentes</h1>
        <p className="text-sm text-text-secondary">
          A equipe de IA da Focus: cada automação do CRM é um agente. O brilho mostra quem está trabalhando agora, e o
          ponto laranja mostra quem tem algo esperando você.
        </p>
      </div>
      <AgentesOrbita dados={dados} />
    </div>
  );
}
