// Relatório do pré-conselho: junta, de todas as turmas, os alunos marcados
// como "Caso de reprovação" (retidos) ou "Caso de aprovação" (aprovados) no
// pré-conselho do bimestre escolhido, num único documento para imprimir ou
// salvar em PDF, separado por turma.

import { FileText, Printer, ShieldAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { invokeApp } from "../appBridge";
import { useImpressaoDiagnostico } from "../diagnosticoTurma/useDiagnostico";
import {
  NOTA_MINIMA,
  type AlunoPre,
  type DadosPreConselho,
  type Decisao,
  type LinhaPreConselho,
  formatarNota,
  montarLista,
} from "./calculos";
import "./preConselho.css";

type TurmaBase = { caminho: string; codigo: string; serie: string | null; ano: number; coordenador_turma?: string | null };

type DisciplinaApi = {
  nome: string;
  media_original: number | null;
  media_conselho: number | null;
  faltas_acumuladas?: number | null;
  total_aulas_acumuladas?: number | null;
  historico_bimestres?: { bimestre: string; media: number; media_mapao?: number | null }[];
};

type AlunoApi = {
  matricula?: string;
  numero_chamada?: number | null;
  nome: string;
  ativo?: boolean;
  frequencia_percentual?: number | null;
  disciplinas: DisciplinaApi[];
};

type TurmaApi = { alunos: AlunoApi[] };

export type GrupoIndicados = {
  caminho: string;
  rotulo: string;
  coordenador: string | null;
  alunos: LinhaPreConselho[];
};

type Resultado = {
  bimestre: number;
  tipo: Decisao;
  grupos: GrupoIndicados[];
  semIndicados: string[];
  falhas: { rotulo: string; erro: string }[];
};

const OPCOES_BIMESTRE = [
  { valor: "1", rotulo: "1º bimestre" },
  { valor: "2", rotulo: "2º bimestre" },
  { valor: "3", rotulo: "3º bimestre" },
  { valor: "4", rotulo: "4º bimestre/conselho final" },
];

const TIPOS: Record<Decisao, { titulo: string; caso: string; nenhum: string }> = {
  reprovacao: { titulo: "Relatório de retidos", caso: "caso de reprovação", nenhum: "Turmas sem casos de reprovação marcados" },
  aprovacao: { titulo: "Relatório de aprovados", caso: "caso de aprovação", nenhum: "Turmas sem casos de aprovação marcados" },
};

const AVISO_INTERNO = "DOCUMENTO INTERNO — USO EXCLUSIVO DOS PROFESSORES";
const AVISO_INTERNO_DETALHE =
  "Registro de trabalho do pré-conselho. Não deve ser entregue a estudantes ou responsáveis, divulgado ou anexado ao prontuário do aluno.";

function paraAlunoPre(aluno: AlunoApi): AlunoPre {
  return {
    matricula: aluno.matricula,
    chamada: aluno.numero_chamada ?? 0,
    nome: aluno.nome,
    ativo: aluno.ativo,
    frequencia: aluno.frequencia_percentual ?? null,
    disciplinas: (aluno.disciplinas ?? []).map((d) => ({
      nome: d.nome,
      mediaOriginal: d.media_original,
      mediaConselho: d.media_conselho,
      faltasAcumuladas: d.faltas_acumuladas,
      totalAulasAcumuladas: d.total_aulas_acumuladas,
      historicoBimestres: d.historico_bimestres ?? [],
    })),
  };
}

/** Alunos de uma turma com a indicação pedida (reprovação ou aprovação) no pré-conselho. */
export function indicadosDaTurma(alunos: AlunoPre[], bimestre: number, dados: DadosPreConselho, tipo: Decisao) {
  return montarLista(alunos, bimestre, dados).filter((linha) => linha.registro.decisao === tipo);
}

function formatarPercentual(valor: number | null | undefined) {
  return typeof valor === "number" && Number.isFinite(valor) ? `${Math.round(valor)}%` : "-";
}

export function RelatorioPreConselho({
  turmas,
  rotuloTurma,
  bimestreInicial,
  onFechar,
}: {
  turmas: TurmaBase[];
  rotuloTurma: (turma: TurmaBase) => string;
  bimestreInicial: string;
  onFechar: () => void;
}) {
  const [bimestre, setBimestre] = useState(
    OPCOES_BIMESTRE.some((o) => o.valor === bimestreInicial) ? bimestreInicial : "1",
  );
  const [tipo, setTipo] = useState<Decisao>("reprovacao");
  const [carregando, setCarregando] = useState(false);
  const [progresso, setProgresso] = useState(0);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const { imprimindo, imprimir } = useImpressaoDiagnostico();

  const ordenadas = [...turmas].sort((a, b) =>
    rotuloTurma(a).localeCompare(rotuloTurma(b), "pt-BR", { numeric: true }),
  );

  async function gerar() {
    setCarregando(true);
    setResultado(null);
    setProgresso(0);
    const numero = Number.parseInt(bimestre, 10) || 1;
    const grupos: GrupoIndicados[] = [];
    const semIndicados: string[] = [];
    const falhas: { rotulo: string; erro: string }[] = [];
    for (const [indice, turma] of ordenadas.entries()) {
      const rotulo = rotuloTurma(turma);
      try {
        const dados = await invokeApp<DadosPreConselho>("carregar_pre_conselho", { caminho: turma.caminho, bimestre });
        const registros = dados && typeof dados === "object" ? dados : {};
        // Sem nenhuma indicação do tipo pedido não precisa abrir o arquivo inteiro da turma.
        const temIndicacao = Object.values(registros.alunos ?? {}).some((r) => r?.decisao === tipo);
        if (!temIndicacao) {
          semIndicados.push(rotulo);
        } else {
          const detalhe = await invokeApp<TurmaApi>("carregar_turma", { caminho: turma.caminho, bimestre });
          const alunos = indicadosDaTurma((detalhe?.alunos ?? []).map(paraAlunoPre), numero, registros, tipo);
          if (alunos.length) {
            grupos.push({ caminho: turma.caminho, rotulo, coordenador: turma.coordenador_turma ?? null, alunos });
          } else {
            semIndicados.push(rotulo);
          }
        }
      } catch (erro) {
        falhas.push({ rotulo, erro: String(erro) });
      }
      setProgresso(indice + 1);
    }
    setResultado({ bimestre: numero, tipo, grupos, semIndicados, falhas });
    setCarregando(false);
  }

  const totalIndicados = resultado?.grupos.reduce((total, grupo) => total + grupo.alunos.length, 0) ?? 0;

  return (
    <>
      <div className="modal-backdrop no-print" role="dialog" aria-modal="true">
        <div className="kanban-task-modal" style={{ maxWidth: "600px", width: "100%" }}>
          <div className="modal-title-row">
            <div>
              <h2>Relatório do pré-conselho</h2>
              <p>Alunos retidos ou aprovados no pré-conselho, de todas as turmas.</p>
            </div>
            <button type="button" onClick={onFechar} aria-label="Fechar"><X size={18} /></button>
          </div>
          <div className="kanban-task-modal-body">
            <div className="summary-selector">
              <label htmlFor="tipo-relatorio-pre">Relatório</label>
              <select
                id="tipo-relatorio-pre"
                value={tipo}
                disabled={carregando}
                onChange={(event) => {
                  setTipo(event.target.value as Decisao);
                  setResultado(null);
                }}
              >
                <option value="reprovacao">Retidos (casos de reprovação)</option>
                <option value="aprovacao">Aprovados (casos de aprovação)</option>
              </select>
            </div>
            <div className="summary-selector">
              <label htmlFor="bimestre-relatorio-retidos">Bimestre</label>
              <select
                id="bimestre-relatorio-retidos"
                value={bimestre}
                disabled={carregando}
                onChange={(event) => {
                  setBimestre(event.target.value);
                  setResultado(null);
                }}
              >
                {OPCOES_BIMESTRE.map((opcao) => (
                  <option key={opcao.valor} value={opcao.valor}>{opcao.rotulo}</option>
                ))}
              </select>
            </div>

            {carregando && (
              <p className="diag-modal-dica">Lendo as turmas... {progresso} de {ordenadas.length}</p>
            )}

            {resultado && (
              <div className="pc-relatorio-resumo">
                <p>
                  <strong>{totalIndicados}</strong> aluno{totalIndicados === 1 ? "" : "s"} marcado{totalIndicados === 1 ? "" : "s"} como {TIPOS[resultado.tipo].caso}
                  {resultado.grupos.length > 0 && <> em <strong>{resultado.grupos.length}</strong> turma{resultado.grupos.length === 1 ? "" : "s"}</>}
                  {" "}no {resultado.bimestre}º bimestre.
                </p>
                {resultado.grupos.length > 0 && (
                  <ul>
                    {resultado.grupos.map((grupo) => (
                      <li key={grupo.caminho}>{grupo.rotulo}: {grupo.alunos.length}</li>
                    ))}
                  </ul>
                )}
                {resultado.falhas.length > 0 && (
                  <p className="pc-alerta-modal">
                    Não foi possível ler {resultado.falhas.length} turma{resultado.falhas.length === 1 ? "" : "s"}:{" "}
                    {resultado.falhas.map((f) => f.rotulo).join(", ")}. Elas ficam fora do relatório.
                  </p>
                )}
              </div>
            )}

            <div className="pc-aviso-modal">
              <ShieldAlert size={18} />
              <span>O relatório sai com o aviso de que é de uso exclusivo dos professores em todas as páginas.</span>
            </div>
            <p className="diag-modal-dica">No diálogo de impressão, escolha "Salvar como PDF" para gerar o arquivo.</p>
          </div>
          <div className="modal-actions">
            <button type="button" onClick={onFechar}>Fechar</button>
            {resultado && totalIndicados > 0 ? (
              <button type="button" className="primary-action" onClick={imprimir}>
                <Printer size={16} />
                Imprimir ou salvar PDF
              </button>
            ) : (
              <button type="button" className="primary-action" onClick={gerar} disabled={carregando || ordenadas.length === 0}>
                <FileText size={16} />
                {carregando ? "Gerando..." : "Gerar relatório"}
              </button>
            )}
          </div>
        </div>
      </div>

      {imprimindo && resultado &&
        createPortal(
          <div className="diag-impressao pc-impressao">
            <DocumentoRetidos resultado={resultado} />
          </div>,
          document.body,
        )}
    </>
  );
}

function DocumentoRetidos({ resultado }: { resultado: Resultado }) {
  const { bimestre, tipo, grupos, semIndicados, falhas } = resultado;
  const textos = TIPOS[tipo];
  const hoje = new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
  const total = grupos.reduce((soma, grupo) => soma + grupo.alunos.length, 0);
  return (
    <table className="pc-ata">
      {/* thead/tfoot se repetem em cada folha impressa: o aviso aparece em todas. */}
      <thead>
        <tr><td><div className="pc-ata-faixa">{AVISO_INTERNO}</div></td></tr>
      </thead>
      <tfoot>
        <tr><td><div className="pc-ata-rodape">{AVISO_INTERNO} · {textos.titulo} · {bimestre}º bimestre</div></td></tr>
      </tfoot>
      <tbody><tr><td>
      <div className="pc-ata-aviso">
        <ShieldAlert size={22} />
        <div>
          <strong>{AVISO_INTERNO}</strong>
          <span>{AVISO_INTERNO_DETALHE}</span>
        </div>
      </div>

      <header className="pc-ata-cabecalho">
        <span>Pré-conselho de classe · {bimestre}º bimestre</span>
        <h1>{textos.titulo}</h1>
        <p>
          Data: {hoje} · {total} aluno{total === 1 ? "" : "s"} indicado{total === 1 ? "" : "s"} como {textos.caso} em {grupos.length} turma{grupos.length === 1 ? "" : "s"}
        </p>
      </header>

      {grupos.map((grupo) => (
        <section key={grupo.caminho} className="pc-relatorio-turma">
          <h2>
            {grupo.rotulo}
            <small> · {grupo.alunos.length} aluno{grupo.alunos.length === 1 ? "" : "s"}{grupo.coordenador ? ` · Coordenação: ${grupo.coordenador}` : ""}</small>
          </h2>
          <table className="pc-ata-tabela">
            <thead>
              <tr>
                <th>Nº</th>
                <th>Aluno</th>
                <th>RA</th>
                <th>Média do ano</th>
                <th>Freq.</th>
                <th>Disciplinas abaixo de {NOTA_MINIMA} no ano</th>
              </tr>
            </thead>
            <tbody>
              {grupo.alunos.map((linha) => (
                <tr key={linha.chave}>
                  <td>{linha.aluno.chamada || "-"}</td>
                  <td>
                    {linha.aluno.nome}
                    {linha.registro.observacao?.trim() && (
                      <div className="pc-relatorio-obs">Obs.: {linha.registro.observacao.trim()}</div>
                    )}
                  </td>
                  <td>{linha.aluno.matricula?.trim() || "-"}</td>
                  <td><strong>{formatarNota(linha.mediaAno)}</strong></td>
                  <td>{formatarPercentual(linha.aluno.frequencia)}</td>
                  <td>
                    {linha.disciplinasAbaixoAno.length
                      ? linha.disciplinasAbaixoAno.map((d) => `${d.nome} (${formatarNota(d.media)})`).join(", ")
                      : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      <p className="pc-ata-nota">
        "Média do ano" é a média global das disciplinas até o {bimestre}º bimestre. A indicação vem do pré-conselho e ainda será analisada no conselho de classe.
      </p>
      {semIndicados.length > 0 && (
        <p className="pc-ata-nota">{textos.nenhum}: {semIndicados.join(", ")}.</p>
      )}
      {falhas.length > 0 && (
        <p className="pc-ata-nota">Turmas que não puderam ser lidas: {falhas.map((f) => f.rotulo).join(", ")}.</p>
      )}
      </td></tr></tbody>
    </table>
  );
}

export type IndicacaoPre = { decisao: Decisao; bimestre: number };

/**
 * Indicação de cada aluno no pré-conselho (aprovação ou reprovação), para o
 * conselho mostrar. Vale a do bimestre mais recente até o bimestre do
 * conselho. A chave é o RA (ou o nome, sem RA), como no pré-conselho.
 */
export function useIndicacoesPreConselho(caminho: string, bimestre: string | null | undefined) {
  const [indicacoes, setIndicacoes] = useState<Map<string, IndicacaoPre>>(new Map());
  useEffect(() => {
    const atual = Number.parseInt(bimestre ?? "", 10);
    if (!caminho || !Number.isFinite(atual) || atual < 1) {
      setIndicacoes(new Map());
      return;
    }
    let ativo = true;
    const bimestres = [1, 2, 3, 4].filter((b) => b <= atual);
    Promise.all(
      bimestres.map((b) =>
        invokeApp<DadosPreConselho>("carregar_pre_conselho", { caminho, bimestre: String(b) }).catch(() => ({}) as DadosPreConselho),
      ),
    ).then((lista) => {
      if (!ativo) return;
      const mapa = new Map<string, IndicacaoPre>();
      lista.forEach((dados, indice) => {
        for (const [chave, registro] of Object.entries(dados?.alunos ?? {})) {
          // A ordem é do 1º ao último bimestre: o mais recente sobrescreve.
          if (registro?.decisao === "aprovacao" || registro?.decisao === "reprovacao") {
            mapa.set(chave, { decisao: registro.decisao, bimestre: bimestres[indice] });
          } else if (registro?.removido) {
            mapa.delete(chave);
          }
        }
      });
      setIndicacoes(mapa);
    });
    return () => {
      ativo = false;
    };
  }, [caminho, bimestre]);
  return indicacoes;
}
