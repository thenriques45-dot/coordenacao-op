import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  Minus,
  Search,
  Usb,
  Users,
  X,
} from "lucide-react";
import { open as abrirDialogoArquivo } from "@tauri-apps/plugin-dialog";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { invokeApp } from "./appBridge";
import { AssistenteConfigConselho } from "./ConselhoConfigWizard";
import type { ConfiguracoesApp, OpcaoEncaminhamento } from "./SettingsPage";
import { FotoAluno } from "./StudentPhoto";
import {
  ConfirmacaoResultadoFinal,
  EncerramentoConselhoFinal,
  ModalDecidirAluno,
  PainelConselhoFinal,
  SeloResultado,
  useConselhoFinal,
} from "./conselhoFinal/ConselhoFinal";
import { type IndicacaoPre, RelatorioPreConselho, useIndicacoesPreConselho } from "./preConselho/RelatorioPreConselho";
import { type AlunoCf, ehEnsinoMedio, montarSituacoes, normalizarNome } from "./conselhoFinal/calculos";

const WIZARD_CONSELHO_KEY = "coordenacaoop:wizard-conselho-visto:v1";

type OpcaoCriterioPerfil = {
  nivel: string;
  label: string;
};

type CriterioPerfil = {
  id: string;
  nome: string;
  opcoes: OpcaoCriterioPerfil[];
};

type CriterioDestaque = {
  id: string;
  titulo: string;
  icone: string;
};

type NotaBimestre = {
  bimestre: string;
  media: number;
  media_mapao?: number | null;
};

type Disciplina = {
  nome: string;
  mediaOriginal: number | null;
  mediaConselho: number | null;
  quintoConceito?: number | null;
  faltasQuintoConceito?: number | null;
  aulasQuintoConceito?: number | null;
  observacaoConselho?: string | null;
  faltas?: number | null;
  totalAulas?: number | null;
  faltasAcumuladas?: number | null;
  totalAulasAcumuladas?: number | null;
  historicoBimestres?: NotaBimestre[];
  situacao: "adequada" | "abaixo" | "cuidado" | "sem-nota" | "ajustada";
};

type DiagnosticoComponente = {
  aprendizagem_equivalente: string | null;
  status: string | null;
  nivel_avd1: string | null;
  equivalente_avd1: string | null;
  nivel_avd2: string | null;
  equivalente_avd2: string | null;
  evolucao: string | null;
  mensurado: boolean;
};

type DiagnosticoAprendizagem = {
  turma_origem: string | null;
  cd_escola: string | null;
  cd_diretoria: string | null;
  portugues: DiagnosticoComponente;
  matematica: DiagnosticoComponente;
  atualizado_em: string | null;
};

type Aluno = {
  matricula?: string;
  chamada: number;
  nome: string;
  ativo?: boolean;
  elegivel: boolean;
  liderancaSala?: "lider" | "vice" | null;
  deficiencias: string[];
  comentarioEducacaoEspecial?: string | null;
  frequencia: number | null;
  encaminhamentos: number[];
  deliberado: boolean;
  diagnosticoAprendizagem?: DiagnosticoAprendizagem | null;
  disciplinas: Disciplina[];
};

function classeStatusDiagnostico(status: string) {
  const texto = status.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (texto.includes("abaixo")) return "below-basic";
  if (texto.includes("profic")) return "proficient";
  if (texto.includes("bas")) return "basic";
  return "unknown";
}

function classeEvolucao(evolucao: string) {
  const texto = evolucao.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (texto.includes("avanc")) return "up";
  if (texto.includes("regred")) return "down";
  return "flat";
}

function setaEvolucao(evolucao: string) {
  const classe = classeEvolucao(evolucao);
  return classe === "up" ? "▲" : classe === "down" ? "▼" : "=";
}

function diagnosticoAvdPorDisciplina(
  diagnostico: DiagnosticoAprendizagem | null | undefined,
  disciplina: string,
) {
  if (!diagnostico) return null;
  const nome = disciplina.trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (nome === "portugues" || nome === "portuguesa" || nome === "lingua portuguesa") {
    return diagnostico.portugues;
  }
  if (nome === "matematica") {
    return diagnostico.matematica;
  }
  return null;
}

type TurmaResumo = {
  codigo: string;
  ano: number;
  serie: string | null;
  sala: string | null;
  periodo: string | null;
  ciclo: string | null;
  coordenador_turma: string | null;
  lider_sala: string | null;
  vice_lider_sala: string | null;
  total_alunos: number;
  alunos_ativos: number;
  alunos_elegiveis: number;
  nomes_alunos: string[];
  conselhos_com_ajustes: number;
  conselho_finalizado: boolean;
  conselhos_finalizados: Record<string, string>;
  em_conselho_externo: string[];
  caminho: string;
};

type TurmaDetalhe = {
  codigo: string;
  ano: number;
  coordenador_turma: string | null;
  bimestre: string;
  tempo_conselho_segundos: number;
  texto_ata: string;
  alunos: unknown[];
  disciplinas_expansao?: string[];
};

type DocumentoConselho = {
  tipo: "ata" | "relatorio";
  bimestre: string;
  caminho: string;
};

type AjusteMediaPayload = {
  disciplina: string;
  media_original: number | null;
  media_ajustada: number | null;
  observacao: string;
};

type FinalizacaoResultado = {
  ata: string | null;
  relatorio: string | null;
};

const situacaoLabel: Record<Disciplina["situacao"], string> = {
  adequada: "Adequada",
  abaixo: "Abaixo",
  cuidado: "Cuidado",
  "sem-nota": "Sem nota",
  ajustada: "Ajustada",
};

const ENCAMINHAMENTOS_PADRAO: OpcaoEncaminhamento[] = [
  "Dificuldade em ler, interpretar e associar dados, tabelas, figuras, produzir textos e resolver situações problemas",
  "Confrontar ideias e opiniões, manifestando-se de forma argumentativa",
  "Dedicar-se mais ao estudo em casa.",
  "Prestar mais atenção às explicações do professor, tirar dúvidas, realizar as tarefas em aula nos prazos estipulados",
  "Frequência às aulas.",
  "Acompanhar diariamente, dialogar e orientar o estudante sobre as atividades escolares",
  "Estabelecer horas de estudo em casa, incentivando o hábito de estudar",
  "Comparecer às reuniões e conversar com professores e coordenadores pedagógicos",
  "Recuperação contínua",
  "Tarefas auxiliares para superação das dificuldades específicas do estudante",
].map((texto, indice) => ({ numero: indice + 1, texto }));

const opcoesBimestre = [
  { valor: "1", rotulo: "1º bimestre" },
  { valor: "2", rotulo: "2º bimestre" },
  { valor: "3", rotulo: "3º bimestre" },
  { valor: "4", rotulo: "4º bimestre/conselho final" },
];

function formatarNota(valor: number | null | undefined) {
  if (valor === null || valor === undefined) return "-";
  return valor.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function arredondarMedia(valor: number | null | undefined) {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return null;
  return Math.floor(valor + 0.5);
}

function formatarMediaGlobal(valor: number | null | undefined) {
  const arredondada = arredondarMedia(valor);
  return arredondada === null ? "-" : String(arredondada);
}

function formatarPercentual(valor: number | null | undefined) {
  if (valor === null || valor === undefined) return "-";
  return `${Math.round(valor)}%`;
}

function formatarTempo(segundos: number) {
  const horas = Math.floor(segundos / 3600);
  const minutos = Math.floor((segundos % 3600) / 60);
  const seg = segundos % 60;
  return [horas, minutos, seg].map((valor) => String(valor).padStart(2, "0")).join(":");
}

function frequenciaMapaoAbaixoDoMinimo(valor: number | null | undefined) {
  return typeof valor === "number" && valor < 75;
}

function classeFaltas(disciplina: Disciplina) {
  const faltas = disciplina.faltas;
  const totalAulas = disciplina.totalAulas;
  if (typeof faltas !== "number" || typeof totalAulas !== "number" || !Number.isFinite(faltas) || !Number.isFinite(totalAulas) || totalAulas <= 0) return "";
  const limite = totalAulas * 0.25;
  if (faltas > limite) return "absence-danger";
  if (faltas === limite) return "absence-warning";
  return "";
}

function calcularMediaAluno(aluno: Aluno) {
  const medias = aluno.disciplinas.flatMap((disciplina) => {
    const nota = disciplina.mediaConselho ?? disciplina.mediaOriginal;
    return typeof nota === "number" && Number.isFinite(nota) ? [nota] : [];
  });
  if (!medias.length) return null;
  return medias.reduce((total, valor) => total + valor, 0) / medias.length;
}

function classificarAluno(aluno: Aluno) {
  const media = arredondarMedia(calcularMediaAluno(aluno));
  if (media !== null && media < 5) return "critico";
  if (media === 5) return "atencao";
  return "adequado";
}

type EvolucaoDisciplina = "subiu" | "desceu" | "estavel" | "sem-dados";

function calcularEvolucaoDisciplina(disciplina: Disciplina, bimestreAtual: string): EvolucaoDisciplina {
  const notaAtual = disciplina.mediaConselho ?? disciplina.mediaOriginal;
  if (typeof notaAtual !== "number" || !Number.isFinite(notaAtual)) return "sem-dados";
  const atual = Number(bimestreAtual);
  const historico = (disciplina.historicoBimestres ?? []).filter((item) => typeof item.media === "number" && Number.isFinite(item.media));
  const referencias = historico.filter((item) => Number(item.bimestre) < atual);
  const base = referencias.length ? referencias : historico.filter((item) => item.bimestre !== bimestreAtual);
  if (!base.length) return "sem-dados";
  const mediaHistorica = base.reduce((total, item) => total + item.media, 0) / base.length;
  const diferenca = notaAtual - mediaHistorica;
  if (diferenca > 0.05) return "subiu";
  if (diferenca < -0.05) return "desceu";
  return "estavel";
}

function rotuloClassificacao(aluno: Aluno) {
  const status = classificarAluno(aluno);
  if (status === "critico") return "Critico";
  if (status === "atencao") return "Atenção";
  return "Adequado";
}

function calcularMetricasTurma(alunos: Aluno[]) {
  const medias = alunos.map(calcularMediaAluno).filter((valor): valor is number => valor !== null && valor !== undefined);
  const mediaGeral = medias.length ? medias.reduce((total, valor) => total + valor, 0) / medias.length : null;
  return alunos.reduce((metricas, aluno) => {
    const status = classificarAluno(aluno);
    return {
      ...metricas,
      adequados: metricas.adequados + (status === "adequado" ? 1 : 0),
      atencao: metricas.atencao + (status === "atencao" ? 1 : 0),
      criticos: metricas.criticos + (status === "critico" ? 1 : 0),
    };
  }, { adequados: 0, atencao: 0, criticos: 0, mediaGeral });
}

function rotuloBimestre(valor: string | null | undefined) {
  if (valor === "final") return "Conselho final";
  return opcoesBimestre.find((opcao) => opcao.valor === valor)?.rotulo ?? "1º bimestre";
}
function CouncilMetric({
  value,
  label,
  tone,
  icon,
}: {
  value: string;
  label: string;
  tone?: "green" | "amber" | "red";
  icon?: ReactNode;
}) {
  return (
    <article className={`council-metric ${tone ?? ""}`}>
      <div className="council-metric-value">
        {icon}
        <strong>{value}</strong>
      </div>
      <span>{label}</span>
    </article>
  );
}

export function Council({
  aluno,
  turmaConfig,
  alunos,
  totalAlunos,
  indiceAluno,
  resumo,
  turmaSelecionada,
  turmaDetalhe,
  bimestreSelecionado,
  setBimestreSelecionado,
  erroConselho,
  selecionarAluno,
  salvarAjustesMedia,
  salvarEncaminhamentos,
  salvarAlunoDeliberado,
  modoReuniao,
  setModoReuniao,
  aoAtualizarDados,
  onVoltar,
}: {
  aluno: Aluno;
  turmaConfig: { lider_ativo: boolean; lider_rotulo: string; elegivel_ativo: boolean; elegivel_rotulo: string; encaminhamento_opcoes?: OpcaoEncaminhamento[]; perfil_turma_ativo?: boolean; perfil_turma_criterios?: CriterioPerfil[]; aluno_destaque_ativo?: boolean; aluno_destaque_criterios?: CriterioDestaque[] };
  alunos: Aluno[];
  totalAlunos: number;
  indiceAluno: number;
  resumo: { abaixo: number; ajustadas: number; semNota: number };
  turmaSelecionada: TurmaResumo | null;
  turmaDetalhe: TurmaDetalhe | null;
  bimestreSelecionado: string;
  setBimestreSelecionado: (bimestre: string) => void;
  erroConselho: string;
  selecionarAluno: (indice: number) => void;
  salvarAjustesMedia: (ajustes: AjusteMediaPayload[]) => Promise<void>;
  salvarEncaminhamentos: (codigos: number[]) => Promise<void>;
  salvarAlunoDeliberado: (matricula: string, deliberado: boolean) => Promise<void>;
  modoReuniao: boolean;
  setModoReuniao: (ativo: boolean) => void;
  aoAtualizarDados: () => void;
  onVoltar: () => void;
}) {
  const [disciplinaEditando, setDisciplinaEditando] = useState<string | null>(null);
  const [disciplinaHistoricoAberta, setDisciplinaHistoricoAberta] = useState<string | null>(null);
  const [valorEdicao, setValorEdicao] = useState("");
  const [erroEdicao, setErroEdicao] = useState("");
  const [salvandoDisciplina, setSalvandoDisciplina] = useState<string | null>(null);
  const [erroEncaminhamento, setErroEncaminhamento] = useState("");
  const [salvandoEncaminhamento, setSalvandoEncaminhamento] = useState<number | null>(null);
  const [documentosAbertos, setDocumentosAbertos] = useState(false);
  const [documentosConselho, setDocumentosConselho] = useState<DocumentoConselho[]>([]);
  const [documentoAbrindo, setDocumentoAbrindo] = useState<string | null>(null);
  const [mensagemDocumento, setMensagemDocumento] = useState("");
  const [filtroAlunos, setFiltroAlunos] = useState<"todos" | "critico" | "atencao">("todos");
  const [inicioReuniao, setInicioReuniao] = useState<number | null>(null);
  const [tempoBaseReuniao, setTempoBaseReuniao] = useState(0);
  const [tempoReuniao, setTempoReuniao] = useState(0);
  const [finalizacaoAberta, setFinalizacaoAberta] = useState(false);
  const perfilTurmaDisponivel = Boolean(turmaConfig.perfil_turma_ativo) && (
    (turmaConfig.perfil_turma_criterios?.length ?? 0) > 0 ||
    (turmaConfig.aluno_destaque_ativo && (turmaConfig.aluno_destaque_criterios?.length ?? 0) > 0)
  );
  const [visaoPerfil, setVisaoPerfil] = useState(perfilTurmaDisponivel);
  const [apontamentos, setApontamentos] = useState<Record<string, string>>({});
  const [nomesDestaque, setNomesDestaque] = useState<Record<string, string>>({});
  const turmaLabel = turmaSelecionada
    ? `${turmaSelecionada.codigo} - ${turmaSelecionada.ano} - ${rotuloBimestre(turmaDetalhe?.bimestre ?? bimestreSelecionado)}`
    : `2A - ${rotuloBimestre(bimestreSelecionado)}`;
  const metricasTurma = calcularMetricasTurma(alunos);

  // Conselho final: o conselho do 4º bimestre também decide aprovação,
  // aprovação pelo conselho, aprovação parcial ou retenção pelo 5º conceito.
  const conselhoFinal = turmaDetalhe?.bimestre === "4";
  const caminhoTurma = turmaSelecionada?.caminho ?? "";
  const cf = useConselhoFinal(caminhoTurma, conselhoFinal);
  const ensinoMedio = ehEnsinoMedio(turmaSelecionada?.serie, turmaSelecionada?.codigo);
  const disciplinasExpansao = useMemo(
    () => new Set((turmaDetalhe?.disciplinas_expansao ?? []).map(normalizarNome)),
    [turmaDetalhe?.disciplinas_expansao],
  );
  const situacoesFinal = useMemo(
    () => (conselhoFinal && cf.carregado ? montarSituacoes(alunos as AlunoCf[], cf.dados, ensinoMedio, disciplinasExpansao) : []),
    [conselhoFinal, cf.carregado, alunos, cf.dados, ensinoMedio, disciplinasExpansao],
  );
  const situacaoPorChave = useMemo(() => new Map(situacoesFinal.map((s) => [s.chave, s])), [situacoesFinal]);
  const chaveDe = (item: Aluno) => item.matricula?.trim() || `nome:${item.nome.trim().toLocaleUpperCase("pt-BR")}`;
  const situacaoAtual = conselhoFinal ? situacaoPorChave.get(chaveDe(aluno)) ?? null : null;
  // Indicação do pré-conselho (aprovação/reprovação) visível no conselho.
  const indicacoesPre = useIndicacoesPreConselho(caminhoTurma, turmaDetalhe?.bimestre);
  const indicacaoAtual = indicacoesPre.get(chaveDe(aluno)) ?? null;
  const semQuintoConceito = conselhoFinal && alunos.length > 0 && !alunos.some((a) => a.disciplinas.some((d) => typeof d.quintoConceito === "number"));
  const [decidirAberto, setDecidirAberto] = useState<{ destino: number | null } | null>(null);
  const [confirmacaoAberta, setConfirmacaoAberta] = useState(false);
  const [encerramentoFinalAberto, setEncerramentoFinalAberto] = useState(false);

  /** Troca de aluno no conselho final: se o aluno atual ficou sem resultado
   *  possível e a coordenação não decidiu, pergunta antes de sair. */
  function irParaAluno(indice: number, sairDoPerfil = true) {
    const pendenteDecisao = situacaoAtual && !visaoPerfil && situacaoAtual.calculado === "decidir" && !situacaoAtual.confirmado;
    if (pendenteDecisao && indice !== indiceAluno) {
      setDecidirAberto({ destino: indice });
      return;
    }
    if (sairDoPerfil) setVisaoPerfil(false);
    selecionarAluno(indice);
  }

  function decidirAluno(chave: string, calculado: string, decisao: "manter" | "reter" | null) {
    cf.salvarAluno(
      chave,
      (atual) => ({ ...atual, decisao, decidido_sobre: decisao ? (calculado as never) : null }),
      true,
    );
  }

  function abrirAlunoNoConselho(chave: string) {
    const indice = alunos.findIndex((a) => chaveDe(a) === chave);
    setConfirmacaoAberta(false);
    if (indice >= 0) {
      setVisaoPerfil(false);
      selecionarAluno(indice);
    }
  }
  const alunosFiltrados = useMemo(() => {
    if (filtroAlunos === "todos") {
      return alunos.map((item, indice) => ({ item, indice }));
    }
    return alunos
      .map((item, indice) => ({ item, indice }))
      .filter(({ item }) => classificarAluno(item) === filtroAlunos);
  }, [alunos, filtroAlunos]);

  useEffect(() => {
    setVisaoPerfil(perfilTurmaDisponivel);
  }, [turmaSelecionada?.caminho, bimestreSelecionado, perfilTurmaDisponivel]);

  // Qualquer salvamento durante a reunião (ajuste, encaminhamento, deliberação)
  // devolve a turma com o tempo gravado no último salvamento automático. Se isso
  // zerasse o início da reunião, o contador parava. Só reiniciamos o contador
  // quando a turma ou o bimestre mudam, ou quando não há reunião em andamento.
  const chaveTempoReuniaoRef = useRef("");
  const reuniaoEmAndamentoRef = useRef(false);
  reuniaoEmAndamentoRef.current = modoReuniao && inicioReuniao !== null;
  const ultimoTempoSalvoRef = useRef(0);
  const salvandoTempoRef = useRef(false);

  useEffect(() => {
    const chave = `${turmaSelecionada?.caminho ?? ""}|${turmaDetalhe?.bimestre ?? ""}`;
    const mesmaTurma = chave === chaveTempoReuniaoRef.current;
    chaveTempoReuniaoRef.current = chave;
    if (mesmaTurma && reuniaoEmAndamentoRef.current) {
      return;
    }
    const acumulado = turmaDetalhe?.tempo_conselho_segundos ?? 0;
    ultimoTempoSalvoRef.current = acumulado;
    setTempoBaseReuniao(acumulado);
    setTempoReuniao(acumulado);
    setInicioReuniao(null);
  }, [turmaSelecionada?.caminho, turmaDetalhe?.bimestre, turmaDetalhe?.tempo_conselho_segundos]);

  useEffect(() => {
    setFinalizacaoAberta(false);
  }, [turmaSelecionada?.caminho, turmaDetalhe?.bimestre]);

  useEffect(() => {
    if (!modoReuniao || inicioReuniao === null) {
      return;
    }

    const timer = window.setInterval(() => {
      const total = tempoBaseReuniao + Math.floor((Date.now() - inicioReuniao) / 1000);
      setTempoReuniao(total);
      // Salva a cada 15 s ou mais. Com gravação lenta (pendrive) um tique pode
      // atrasar e pular o múltiplo exato de 15, e não convém empilhar gravações.
      if (turmaSelecionada && turmaDetalhe && !salvandoTempoRef.current && total - ultimoTempoSalvoRef.current >= 15) {
        salvandoTempoRef.current = true;
        ultimoTempoSalvoRef.current = total;
        invokeApp("salvar_tempo_conselho", {
          caminho: turmaSelecionada.caminho,
          bimestre: turmaDetalhe.bimestre,
          tempoSegundos: total,
        })
          .catch(() => {})
          .finally(() => {
            salvandoTempoRef.current = false;
          });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [modoReuniao, inicioReuniao, tempoBaseReuniao, turmaSelecionada, turmaDetalhe]);

  useEffect(() => {
    if (!turmaSelecionada) return;
    invokeApp<Record<string, string>>("carregar_perfil_turma", {
      caminho: turmaSelecionada.caminho,
      bimestre: bimestreSelecionado,
    }).then(setApontamentos).catch(() => {});
  }, [turmaSelecionada?.caminho, bimestreSelecionado]);

  useEffect(() => {
    if (!turmaSelecionada) return;
    invokeApp<Record<string, string>>("carregar_alunos_destaque", {
      caminho: turmaSelecionada.caminho,
      bimestre: bimestreSelecionado,
    }).then(setNomesDestaque).catch(() => {});
  }, [turmaSelecionada?.caminho, bimestreSelecionado]);

  function salvarNomeDestaque(criterioId: string, nome: string) {
    if (!turmaSelecionada) return;
    const novos = { ...nomesDestaque };
    if (nome.trim() === "") {
      delete novos[criterioId];
    } else {
      novos[criterioId] = nome.trim();
    }
    setNomesDestaque(novos);
    invokeApp("salvar_alunos_destaque", {
      caminho: turmaSelecionada.caminho,
      bimestre: bimestreSelecionado,
      nomes: novos,
    }).catch(() => {});
  }

  function salvarApontamento(criterioId: string, nivel: string | null) {
    if (!turmaSelecionada) return;
    const novos = { ...apontamentos };
    if (nivel === null) {
      delete novos[criterioId];
    } else {
      novos[criterioId] = nivel;
    }
    setApontamentos(novos);
    invokeApp("salvar_perfil_turma", {
      caminho: turmaSelecionada.caminho,
      bimestre: bimestreSelecionado,
      apontamentos: novos,
    }).catch(() => {});
  }

  function ativarModoReuniao() {
    const agora = Date.now();
    const acumulado = turmaDetalhe?.tempo_conselho_segundos ?? tempoReuniao;
    ultimoTempoSalvoRef.current = acumulado;
    setTempoBaseReuniao(acumulado);
    setInicioReuniao(agora);
    setTempoReuniao(acumulado);
    setModoReuniao(true);
    invokeApp("definir_fullscreen", { ativo: true }).catch(() => {});
  }

  function abrirFinalizacao() {
    if (turmaSelecionada && turmaDetalhe) {
      invokeApp("salvar_tempo_conselho", {
        caminho: turmaSelecionada.caminho,
        bimestre: turmaDetalhe.bimestre,
        tempoSegundos: tempoReuniao,
      }).catch(() => {});
    }
    setFinalizacaoAberta(true);
  }

  function abrirConfirmacaoFinal() {
    if (turmaSelecionada && turmaDetalhe) {
      invokeApp("salvar_tempo_conselho", {
        caminho: turmaSelecionada.caminho,
        bimestre: turmaDetalhe.bimestre,
        tempoSegundos: tempoReuniao,
      }).catch(() => {});
    }
    cf.gravarPendentes();
    setConfirmacaoAberta(true);
  }

  function alternarDocumentacaoConselho() {
    if (!turmaSelecionada || !turmaDetalhe) {
      setMensagemDocumento("Selecione uma turma e um bimestre antes de abrir o documento.");
      return;
    }
    if (documentosAbertos) {
      setDocumentosAbertos(false);
      return;
    }
    setMensagemDocumento("");
    invokeApp<DocumentoConselho[]>("listar_documentos_conselho", {
      caminho: turmaSelecionada.caminho,
    })
      .then((documentos) => {
        setDocumentosConselho(documentos);
        setDocumentosAbertos(true);
        if (!documentos.length) {
          setMensagemDocumento("Nenhuma documentação de conselho gerada para esta turma.");
        }
      })
      .catch((error) => setMensagemDocumento(error instanceof Error ? error.message : String(error)));
  }

  function abrirDocumentoConselho(documento: DocumentoConselho) {
    setMensagemDocumento("");
    setDocumentoAbrindo(documento.caminho);
    invokeApp<string>("abrir_documento_conselho", { input: { caminho: documento.caminho } })
      .then(() => setMensagemDocumento(`${documento.tipo === "ata" ? "Ata" : "Relatório"} aberto.`))
      .catch((error) => setMensagemDocumento(error instanceof Error ? error.message : String(error)))
      .finally(() => setDocumentoAbrindo(null));
  }

  function sairModoReuniao() {
    setModoReuniao(false);
    setFinalizacaoAberta(false);
    invokeApp("definir_fullscreen", { ativo: false }).catch(() => {});
  }

  function iniciarEdicaoConselho(disciplina: Disciplina) {
    setErroEdicao("");
    setDisciplinaEditando(disciplina.nome);
    setValorEdicao(
      disciplina.mediaConselho == null ? "" : String(disciplina.mediaConselho).replace(".", ","),
    );
  }

  function salvarEdicaoConselho(disciplina: Disciplina) {
    if (salvandoDisciplina === disciplina.nome) {
      return;
    }

    const bruto = valorEdicao.trim();
    let media_ajustada: number | null = null;
    if (bruto) {
      const numero = Number(bruto.replace(",", "."));
      if (!Number.isFinite(numero) || numero < 0 || numero > 10) {
        setErroEdicao(`Nota invalida em ${disciplina.nome}. Use valores de 0 a 10.`);
        return;
      }
      media_ajustada = numero;
    }

    const originalAtual = disciplina.mediaConselho == null ? "" : String(disciplina.mediaConselho).replace(".", ",");
    if (bruto === originalAtual) {
      setDisciplinaEditando(null);
      return;
    }

    setErroEdicao("");
    setSalvandoDisciplina(disciplina.nome);
    salvarAjustesMedia([
      {
        disciplina: disciplina.nome,
        media_original: disciplina.mediaOriginal,
        media_ajustada,
        observacao: disciplina.observacaoConselho ?? "",
      },
    ])
      .then(() => setDisciplinaEditando(null))
      .catch((error) => setErroEdicao(error instanceof Error ? error.message : String(error)))
      .finally(() => setSalvandoDisciplina(null));
  }

  function alternarEncaminhamento(codigo: number) {
    if (salvandoEncaminhamento !== null) {
      return;
    }

    const selecionados = new Set(aluno.encaminhamentos);
    if (selecionados.has(codigo)) {
      selecionados.delete(codigo);
    } else {
      selecionados.add(codigo);
    }

    setErroEncaminhamento("");
    setSalvandoEncaminhamento(codigo);
    salvarEncaminhamentos([...selecionados].sort((a, b) => a - b))
      .catch((error) => setErroEncaminhamento(error instanceof Error ? error.message : String(error)))
      .finally(() => setSalvandoEncaminhamento(null));
  }

  function marcarAlunoDeliberado(item: Aluno) {
    if (!item.matricula || item.deliberado) {
      return;
    }
    salvarAlunoDeliberado(item.matricula, true).catch(() => {});
  }

  return (
    <>
      {!modoReuniao && (
        <button className="back-link" onClick={onVoltar}>← Voltar para Conselho</button>
      )}
      <header className={`topbar council-topbar ${modoReuniao ? "meeting-topbar" : ""}`}>
        <div>
          <span className="eyebrow">{turmaLabel}</span>
          {!modoReuniao && <h1>{conselhoFinal ? "Conselho final" : "Conselho de classe"}</h1>}
          {!modoReuniao && (
            <p>
              {conselhoFinal
                ? "4º bimestre e 5º conceito: aprovação, aprovação pelo conselho, aprovação parcial ou retenção."
                : "Acompanhamento e deliberacoes do conselho."}
            </p>
          )}
        </div>
        <div className="council-actions">
          {modoReuniao ? (
            <>
              <div className="meeting-timer">
                <Clock size={18} />
                {formatarTempo(tempoReuniao)}
              </div>
              {conselhoFinal && (
                <button onClick={() => setConfirmacaoAberta(true)} disabled={!cf.carregado}>
                  Ver resultados
                </button>
              )}
              <button className="danger-action" onClick={conselhoFinal ? abrirConfirmacaoFinal : abrirFinalizacao}>
                {conselhoFinal ? "Encerrar conselho final" : "Encerrar conselho"}
              </button>
            </>
          ) : (
            <>
              <button onClick={ativarModoReuniao}>
                <CalendarClock size={18} />
                Modo reuniao
              </button>
              {conselhoFinal && (
                <button onClick={() => setConfirmacaoAberta(true)} disabled={!cf.carregado}>
                  <CheckCircle2 size={18} />
                  Resultado final
                </button>
              )}
              <button
                onClick={alternarDocumentacaoConselho}
                disabled={!turmaSelecionada || !turmaDetalhe}
              >
                <ClipboardList size={18} />
                Documentação de conselho
              </button>
            </>
          )}
        </div>
      </header>

      {mensagemDocumento && !modoReuniao && (
        <div className="data-warning neutral">{mensagemDocumento}</div>
      )}

      {documentosAbertos && !modoReuniao && (
        <section className="panel council-documents-panel">
          <div className="panel-heading">
            <div>
              <h3>Documentação de conselho</h3>
              <p>Atas e relatórios já gerados para esta turma.</p>
            </div>
            <button type="button" className="ghost-action" onClick={() => setDocumentosAbertos(false)}>
              Fechar
            </button>
          </div>
          {documentosConselho.length > 0 ? (
            <div className="council-document-list">
              {documentosConselho.map((documento) => (
                <button
                  key={`${documento.tipo}-${documento.bimestre}-${documento.caminho}`}
                  type="button"
                  onClick={() => abrirDocumentoConselho(documento)}
                  disabled={documentoAbrindo !== null}
                >
                  <FileText size={18} />
                  <span>{documento.tipo === "ata" ? "Ata" : "Relatório dos professores"}</span>
                  <strong>{rotuloBimestre(documento.bimestre)}</strong>
                  {documentoAbrindo === documento.caminho && <em>Abrindo...</em>}
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-special-list">Nenhum documento foi gerado para esta turma.</div>
          )}
        </section>
      )}

      {!modoReuniao && <section className="panel council-summary-panel">
        <div className="summary-selector">
          <label htmlFor="bimestre-conselho">Bimestre</label>
          <select
            id="bimestre-conselho"
            value={bimestreSelecionado}
            onChange={(event) => setBimestreSelecionado(event.target.value)}
          >
            {opcoesBimestre.map((opcao) => (
              <option key={opcao.valor} value={opcao.valor}>
                {opcao.rotulo}
              </option>
            ))}
          </select>
        </div>
        <div className="council-metrics">
          <CouncilMetric value={String(totalAlunos)} label="Total de alunos" />
          <CouncilMetric value={String(metricasTurma.adequados)} label="Adequados" tone="green" />
          <CouncilMetric value={String(metricasTurma.atencao)} label="Em atenção" tone="amber" />
          <CouncilMetric value={String(metricasTurma.criticos)} label="Críticos" tone="red" />
          <CouncilMetric value={formatarMediaGlobal(metricasTurma.mediaGeral)} label="Média geral" />
        </div>
      </section>}

      {erroConselho && <div className="data-warning">{erroConselho}</div>}

      {turmaSelecionada && !turmaDetalhe && !erroConselho && (
        <div className="data-warning neutral">
          Carregando alunos reais da turma selecionada.
        </div>
      )}

      <section className="council-workspace">
        <aside className="panel student-list-panel">
          <div className="panel-heading">
            <h3>Alunos da turma</h3>
          </div>
          <div className="student-filter-row">
            <button className={filtroAlunos === "todos" ? "active" : ""} onClick={() => setFiltroAlunos("todos")}>Todos</button>
            <button className={filtroAlunos === "critico" ? "active" : ""} onClick={() => setFiltroAlunos("critico")}>Críticos</button>
            <button className={filtroAlunos === "atencao" ? "active" : ""} onClick={() => setFiltroAlunos("atencao")}>Atenção</button>
          </div>
          <div className="student-list">
            {perfilTurmaDisponivel && (
              <button
                className={`student-list-item perfil-turma-item ${visaoPerfil ? "active" : ""}`}
                onClick={() => { setVisaoPerfil(true); }}
              >
                <div>
                  <strong>Perfil da turma</strong>
                  <span>Caracterização e destaques</span>
                </div>
                <div className="student-list-status">
                  <i className="perfil-icon">★</i>
                </div>
              </button>
            )}
            {alunosFiltrados.map(({ item, indice }) => {
              const media = calcularMediaAluno(item);
              const status = classificarAluno(item);
              return (
                <button
                  className={`student-list-item ${!visaoPerfil && indice === indiceAluno ? "active" : ""} ${
                    item.deliberado ? "deliberated" : ""
                  }`}
                  key={item.matricula ?? `${item.nome}-${indice}`}
                  onClick={() => irParaAluno(indice)}
                  onBlur={() => marcarAlunoDeliberado(item)}
                  >
                  <div>
                    <strong>{item.nome}</strong>
                    <span>{item.matricula ? `RA: ${item.matricula}` : "Sem RA"}</span>
                    {turmaConfig.aluno_destaque_ativo && turmaConfig.aluno_destaque_criterios?.some((c) => nomesDestaque[c.id] === item.nome) && (
                      <span className="mini-destaque-row">
                        {turmaConfig.aluno_destaque_criterios!.filter((c) => nomesDestaque[c.id] === item.nome).map((c) => (
                          <span key={c.id} className="mini-destaque" title={c.titulo}>{c.icone}</span>
                        ))}
                      </span>
                    )}
                  </div>
                  <div className="student-list-status">
                    {turmaConfig.elegivel_ativo && item.elegivel && <span className="mini-eligible">{turmaConfig.elegivel_rotulo}</span>}
                    {indicacoesPre.get(chaveDe(item)) && <SeloIndicacaoPre curto indicacao={indicacoesPre.get(chaveDe(item))!} />}
                    {conselhoFinal && situacaoPorChave.get(chaveDe(item)) ? (
                      <SeloResultado
                        curto
                        valor={(() => {
                          const sit = situacaoPorChave.get(chaveDe(item))!;
                          return sit.confirmado && sit.final ? sit.final : sit.calculado;
                        })()}
                      />
                    ) : (
                      <>
                        <i className={status}></i>
                        <span>Media: {formatarMediaGlobal(media)}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="panel council-detail-panel">
          {visaoPerfil && (
            <div className="perfil-turma-panel">
              <div className="panel-heading">
                <h3>Perfil da turma</h3>
              </div>
              {turmaConfig.perfil_turma_criterios && turmaConfig.perfil_turma_criterios.length > 0 && (
                <table className="perfil-turma-table">
                  <thead>
                    <tr>
                      <th style={{ width: "30%" }}>CRITÉRIOS</th>
                      <th>ESCALA DE OBSERVAÇÃO</th>
                      <th style={{ width: "130px" }}>APONTAMENTO</th>
                    </tr>
                  </thead>
                  <tbody>
                    {turmaConfig.perfil_turma_criterios.map((criterio) => {
                      const selecionado = apontamentos[criterio.id] ?? null;
                      return (
                        <tr key={criterio.id}>
                          <td className="perfil-criterio-nome">{criterio.nome}</td>
                          <td>
                            <div className="perfil-escala">
                              {criterio.opcoes.map((opcao) => (
                                <button
                                  key={opcao.nivel}
                                  className={`perfil-opcao perfil-opcao-${opcao.nivel} ${selecionado === opcao.nivel ? "selecionada" : ""}`}
                                  onClick={() => salvarApontamento(criterio.id, selecionado === opcao.nivel ? null : opcao.nivel)}
                                  title={`${opcao.label}${selecionado === opcao.nivel ? " (clique para desmarcar)" : ""}`}
                                >
                                  {opcao.label}
                                </button>
                              ))}
                            </div>
                          </td>
                          <td className={`perfil-apontamento ${selecionado ? `perfil-nivel-${selecionado}` : ""}`}>
                            {selecionado ? criterio.opcoes.find((op) => op.nivel === selecionado)?.label ?? "" : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {turmaConfig.aluno_destaque_ativo && (turmaConfig.aluno_destaque_criterios?.length ?? 0) > 0 && (
                <div className="destaque-section">
                  <h4 className="destaque-section-titulo">Alunos em destaque</h4>
                  {turmaConfig.aluno_destaque_criterios!.map((criterio) => {
                    const nomeAtual = nomesDestaque[criterio.id];
                    return (
                      <div key={criterio.id} className="destaque-criterio-row">
                        <label className="destaque-criterio-label">
                          <span className="destaque-icone">{criterio.icone}</span>
                          {criterio.titulo}
                        </label>
                        <div className="destaque-nome-display">
                          {nomeAtual ? (
                            <>
                              <span className="destaque-nome-valor">{nomeAtual}</span>
                              <button
                                type="button"
                                className="destaque-limpar-btn"
                                onClick={() => salvarNomeDestaque(criterio.id, "")}
                                title="Remover destaque"
                              >×</button>
                            </>
                          ) : (
                            <span className="destaque-nome-vazio">Nenhum aluno selecionado</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {!visaoPerfil && (<><div className="student-detail-header">
            <div>
              <FotoAluno matricula={aluno.matricula} tamanho={114} />
              <div className="student-name" style={{ marginTop: "0.6rem" }}>
                {turmaConfig.elegivel_ativo && aluno.elegivel && <span className="eligible-badge">ALUNO {turmaConfig.elegivel_rotulo.toLocaleUpperCase("pt-BR")}</span>}
                <h2>{aluno.nome}</h2>
                {indicacaoAtual && <SeloIndicacaoPre indicacao={indicacaoAtual} />}
                {turmaConfig.aluno_destaque_ativo && (turmaConfig.aluno_destaque_criterios?.length ?? 0) > 0 && (
                  <div className="student-destaque-badges">
                    {turmaConfig.aluno_destaque_criterios!.map((criterio) => {
                      const ativo = nomesDestaque[criterio.id] === aluno.nome;
                      return (
                        <button
                          key={criterio.id}
                          type="button"
                          className={`student-destaque-badge ${ativo ? "ativo" : ""}`}
                          onClick={() => salvarNomeDestaque(criterio.id, ativo ? "" : aluno.nome)}
                          title={ativo ? `Remover de "${criterio.titulo}"` : `Marcar como "${criterio.titulo}"`}
                        >
                          <span>{criterio.icone}</span>
                          {criterio.titulo}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <p>
                {aluno.matricula ? `RA: ${aluno.matricula}` : "Sem RA"} | Media:{" "}
                {formatarMediaGlobal(calcularMediaAluno(aluno))} | Frequência mapão:{" "}
                <span className={frequenciaMapaoAbaixoDoMinimo(aluno.frequencia) ? "frequency-low" : ""}>
                  {formatarPercentual(aluno.frequencia)}
                </span>
              </p>
            </div>
            <div className="student-header-status">
              <span className="student-number">Nº {aluno.chamada || "-"}</span>
              {situacaoAtual ? (
                <SeloResultado valor={situacaoAtual.confirmado && situacaoAtual.final ? situacaoAtual.final : situacaoAtual.calculado} />
              ) : (
                <span className={`student-outcome ${classificarAluno(aluno)}`}>
                  {rotuloClassificacao(aluno)}
                </span>
              )}
            </div>
          </div>

          {conselhoFinal && situacaoAtual ? (
            <>
              <PainelConselhoFinal
                situacao={situacaoAtual}
                semQuintoConceito={semQuintoConceito}
                onMudarDisciplina={(disciplina, registro) =>
                  cf.salvarAluno(situacaoAtual.chave, (atual) => ({
                    ...atual,
                    disciplinas: { ...(atual.disciplinas ?? {}), [disciplina]: registro },
                  }))
                }
                onSalvarQuarto={(linha, nota) =>
                  salvarAjustesMedia([
                    {
                      disciplina: linha.disciplina.nome,
                      media_original: linha.disciplina.mediaOriginal,
                      media_ajustada: nota === null || nota === linha.nota4Mapao ? null : nota,
                      observacao: "",
                    },
                  ])
                }
                onIgnorarLimite={() =>
                  cf.salvarAluno(situacaoAtual.chave, (atual) => ({ ...atual, limite_apc_ignorado: true }), true)
                }
              />
              <div className="cf-encaminhamentos">
                <h4>Encaminhamentos <span>vão para a ata do 4º bimestre</span></h4>
                {erroEncaminhamento && <div className="inline-edit-error">{erroEncaminhamento}</div>}
                <div className="encaminhamentos-list">
                  {(turmaConfig.encaminhamento_opcoes?.length ? turmaConfig.encaminhamento_opcoes : ENCAMINHAMENTOS_PADRAO).map((opcao) => (
                    <button
                      className={`encaminhamento-item ${aluno.encaminhamentos.includes(opcao.numero) ? "selected" : ""}`}
                      key={opcao.numero}
                      title={opcao.texto}
                      onClick={() => alternarEncaminhamento(opcao.numero)}
                      disabled={salvandoEncaminhamento !== null}
                    >
                      <span className="encaminhamento-code">ENC {opcao.numero}</span>
                      <span>{opcao.texto}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : conselhoFinal && !cf.carregado ? (
            <div className="data-warning neutral">{cf.erro || "Carregando o conselho final."}</div>
          ) : (
            <>
          {conselhoFinal && (
            <div className="data-warning neutral">
              Este aluno não tem nota do 4º bimestre nem 5º conceito em nenhuma disciplina (provavelmente foi transferido ou remanejado). Ele fica fora do conselho final e não trava o encerramento.
            </div>
          )}
          <section className="summary-grid compact">
            <article>
              <span>Frequência mapão</span>
              <strong className={frequenciaMapaoAbaixoDoMinimo(aluno.frequencia) ? "frequency-low" : ""}>
                {formatarPercentual(aluno.frequencia)}
              </strong>
            </article>
            <article>
              <span>Abaixo da media</span>
              <strong>{resumo.abaixo}</strong>
            </article>
            <article>
              <span>Ajustadas</span>
              <strong>{resumo.ajustadas}</strong>
            </article>
            <article>
              <span>Sem nota</span>
              <strong>{resumo.semNota}</strong>
            </article>
          </section>

          <section className="council-detail-grid">
            <div className="table-panel">
              <div className="panel-heading">
                <h3>Disciplinas e notas</h3>
              </div>
              {erroEdicao && <div className="inline-edit-error">{erroEdicao}</div>}
              <table>
                <thead>
                  <tr>
                    <th>Disciplina</th>
                    <th>Original</th>
                    <th>Conselho</th>
                    <th>Faltas</th>
                    <th>Situacao</th>
                  </tr>
                </thead>
                <tbody>
                  {aluno.disciplinas.map((disciplina) => {
                    const evolucao = calcularEvolucaoDisciplina(disciplina, bimestreSelecionado);
                    const historicoAberto = disciplinaHistoricoAberta === disciplina.nome;
                    const historico = disciplina.historicoBimestres ?? [];
                    const diagnosticoDisciplina = diagnosticoAvdPorDisciplina(aluno.diagnosticoAprendizagem, disciplina.nome);
                    return (
                    <tr key={disciplina.nome}>
                      <td>
                        <strong>{disciplina.nome}</strong>
                        {diagnosticoDisciplina && (
                          <span className="subject-diagnostic-tags">
                            <i className={`diagnostic-level-tag ${classeStatusDiagnostico(diagnosticoDisciplina.status ?? "")}`}>{diagnosticoDisciplina.status ?? "-"}</i>
                            {diagnosticoDisciplina.mensurado && diagnosticoDisciplina.aprendizagem_equivalente && (
                              <i className="diagnostic-year-tag">{diagnosticoDisciplina.aprendizagem_equivalente}</i>
                            )}
                            {diagnosticoDisciplina.evolucao && (
                              <i className={`diagnostic-evolution-tag ${classeEvolucao(diagnosticoDisciplina.evolucao)}`} title={`Diagnóstica 1 → Diagnóstica 2: ${diagnosticoDisciplina.evolucao}`}>
                                {setaEvolucao(diagnosticoDisciplina.evolucao)} {diagnosticoDisciplina.evolucao}
                              </i>
                            )}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="grade-history-cell">
                          <button
                            type="button"
                            className={`grade-trend ${evolucao}`}
                            onClick={() => setDisciplinaHistoricoAberta(historicoAberto ? null : disciplina.nome)}
                            disabled={!historico.length}
                            title="Ver histórico bimestral da disciplina"
                          >
                            {evolucao === "subiu" && <ArrowUpRight size={16} />}
                            {evolucao === "desceu" && <ArrowDownRight size={16} />}
                            {(evolucao === "estavel" || evolucao === "sem-dados") && <Minus size={16} />}
                          </button>
                          <span>{formatarNota(disciplina.mediaOriginal)}</span>
                          {historicoAberto && (
                            <div className="grade-history-popover">
                              <strong>{disciplina.nome}</strong>
                              {historico.length ? (
                                historico.map((item) => (
                                  <span key={`${disciplina.nome}-${item.bimestre}`}>
                                    {rotuloBimestre(item.bimestre)}: <b>{formatarNota(item.media)}</b>
                                  </span>
                                ))
                              ) : (
                                <span>Sem histórico bimestral.</span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      <td
                        className="editable-grade-cell"
                        onDoubleClick={() => iniciarEdicaoConselho(disciplina)}
                        title="Clique duas vezes para ajustar a nota de conselho"
                      >
                        {disciplinaEditando === disciplina.nome ? (
                          <input
                            autoFocus
                            inputMode="decimal"
                            value={valorEdicao}
                            onBlur={() => salvarEdicaoConselho(disciplina)}
                            onChange={(event) => setValorEdicao(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.currentTarget.blur();
                              }
                              if (event.key === "Escape") {
                                setDisciplinaEditando(null);
                                setErroEdicao("");
                              }
                            }}
                            disabled={salvandoDisciplina === disciplina.nome}
                          />
                        ) : (
                          <span className="editable-grade-value">{formatarNota(disciplina.mediaConselho)}</span>
                        )}
                      </td>
                      <td>
                        <span className={classeFaltas(disciplina)}>
                          {disciplina.faltas ?? "-"}
                        </span>
                      </td>
                      <td>
                        <span className={`status-pill ${disciplina.situacao}`}>
                          {situacaoLabel[disciplina.situacao]}
                        </span>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="notes-panel">
              <div className="panel-heading">
                <h3>Encaminhamentos</h3>
              </div>
              {erroEncaminhamento && <div className="inline-edit-error">{erroEncaminhamento}</div>}
              <div className="encaminhamentos-list">
                {(turmaConfig.encaminhamento_opcoes?.length ? turmaConfig.encaminhamento_opcoes : ENCAMINHAMENTOS_PADRAO).map((opcao) => {
                  const codigo = opcao.numero;
                  const selecionado = aluno.encaminhamentos.includes(codigo);
                  return (
                    <button
                      className={`encaminhamento-item ${selecionado ? "selected" : ""}`}
                      key={codigo}
                      onClick={() => alternarEncaminhamento(codigo)}
                      disabled={salvandoEncaminhamento !== null}
                    >
                      <span className="encaminhamento-code">ENC {codigo}</span>
                      <span>{opcao.texto}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
            </>
          )}
          </>)}
        </section>
      </section>

      {decidirAberto && situacaoAtual && (
        <ModalDecidirAluno
          situacao={situacaoAtual}
          onRetornar={() => setDecidirAberto(null)}
          onReter={() => {
            decidirAluno(situacaoAtual.chave, situacaoAtual.calculado, "reter");
            const destino = decidirAberto.destino;
            setDecidirAberto(null);
            if (destino !== null) {
              setVisaoPerfil(false);
              selecionarAluno(destino);
            }
          }}
        />
      )}

      {confirmacaoAberta && conselhoFinal && (
        <ConfirmacaoResultadoFinal
          turmaLabel={turmaLabel}
          situacoes={situacoesFinal}
          onFechar={() => setConfirmacaoAberta(false)}
          onAbrirAluno={(sit) => abrirAlunoNoConselho(sit.chave)}
          onDecidir={(sit, decisao) => decidirAluno(sit.chave, sit.calculado, decisao)}
          onGerarAtas={() => {
            cf.gravarPendentes();
            setConfirmacaoAberta(false);
            setEncerramentoFinalAberto(true);
          }}
        />
      )}

      {encerramentoFinalAberto && turmaSelecionada && turmaDetalhe && (
        <EncerramentoConselhoFinal
          turmaLabel={turmaLabel}
          caminho={turmaSelecionada.caminho}
          bimestre={turmaDetalhe.bimestre}
          tempoSegundos={tempoReuniao}
          textoAta4Inicial={turmaDetalhe.texto_ata || `Conselho de classe - ${turmaLabel}`}
          textoAtaFinalInicial={
            cf.dados.texto_ata ||
            `Reuniram-se os professores da turma ${turmaSelecionada.codigo} para o Conselho de Classe Final, com base no 5º conceito, deliberando sobre a aprovação, aprovação pelo conselho, aprovação parcial ou retenção de cada estudante, conforme o quadro abaixo.`
          }
          situacoes={situacoesFinal}
          onClose={() => setEncerramentoFinalAberto(false)}
          onFinished={() => {
            setEncerramentoFinalAberto(false);
            sairModoReuniao();
          }}
          aoFinalizado={() => {
            aoAtualizarDados();
            cf.recarregar();
          }}
        />
      )}

      {finalizacaoAberta && (
        <FinalizacaoConselho
          turmaLabel={turmaLabel}
          tempoSegundos={tempoReuniao}
          turmaSelecionada={turmaSelecionada}
          turmaDetalhe={turmaDetalhe}
          onClose={() => setFinalizacaoAberta(false)}
          onFinished={sairModoReuniao}
          aoFinalizado={aoAtualizarDados}
        />
      )}

    </>
  );
}

function SeloIndicacaoPre({ indicacao, curto = false }: { indicacao: IndicacaoPre; curto?: boolean }) {
  const reprovacao = indicacao.decisao === "reprovacao";
  const texto = reprovacao ? "Pré-conselho: caso de reprovação" : "Pré-conselho: caso de aprovação";
  const titulo = `${texto} (${indicacao.bimestre}º bimestre)`;
  return (
    <span className={`pre-indicacao-badge ${indicacao.decisao} ${curto ? "curto" : ""}`} title={titulo}>
      {curto ? (reprovacao ? "Pré: retenção" : "Pré: aprovação") : titulo}
    </span>
  );
}

export function SelecaoConselho({
  turmas,
  erroTurmas,
  onSelecionar,
  onPreConselho,
  turmaConfig,
  bimestreSelecionado,
  aoAtualizarDados,
  onConfigSalva,
}: {
  turmas: TurmaResumo[];
  erroTurmas: string;
  onSelecionar: (turma: TurmaResumo) => void;
  onPreConselho: (turma: TurmaResumo) => void;
  turmaConfig: { lider_ativo: boolean; lider_rotulo: string; elegivel_ativo: boolean; elegivel_rotulo: string };
  bimestreSelecionado: string;
  aoAtualizarDados: () => void;
  onConfigSalva: (config: ConfiguracoesApp) => void;
}) {
  const [busca, setBusca] = useState("");
  const [pendriveAberto, setPendriveAberto] = useState(false);
  const [relatorioPreAberto, setRelatorioPreAberto] = useState(false);
  const [mostrarTutorial, setMostrarTutorial] = useState(() => {
    try {
      return localStorage.getItem(TUTORIAL_CONSELHO_KEY) === null;
    } catch {
      return false;
    }
  });
  const [mostrarConfigWizard, setMostrarConfigWizard] = useState(() => {
    try {
      return localStorage.getItem(WIZARD_CONSELHO_KEY) === null;
    } catch {
      return false;
    }
  });
  const turmasFiltradas = filtrarTurmas(turmas, busca);

  function fecharTutorial() {
    try {
      localStorage.setItem(TUTORIAL_CONSELHO_KEY, "sim");
    } catch {
      // Sem localStorage o tutorial apenas volta a aparecer na próxima visita.
    }
    setMostrarTutorial(false);
  }

  function fecharConfigWizard() {
    try {
      localStorage.setItem(WIZARD_CONSELHO_KEY, "sim");
    } catch {
      // Sem localStorage o assistente apenas volta a aparecer na próxima visita.
    }
    setMostrarConfigWizard(false);
  }

  return (
    <>
      <header className="topbar turmas-topbar">
        <div>
          <span className="eyebrow">Conselhos de classe</span>
          <h1>Selecionar conselho</h1>
          <p>Escolha a turma para iniciar ou reabrir o conselho.</p>
        </div>
        <div className="council-actions">
          <button onClick={() => setRelatorioPreAberto(true)} disabled={turmas.length === 0}>
            <FileText size={18} />
            Relatórios do pré-conselho
          </button>
          <button className="primary-action" onClick={() => setPendriveAberto(true)}>
            <Usb size={18} />
            Pendrive do conselho
          </button>
        </div>
      </header>

      {relatorioPreAberto && (
        <RelatorioPreConselho
          turmas={turmas}
          rotuloTurma={rotuloTurma}
          bimestreInicial={bimestreSelecionado}
          onFechar={() => setRelatorioPreAberto(false)}
        />
      )}

      {erroTurmas && <div className="data-warning">{erroTurmas}</div>}

      <section className="panel turmas-search-panel">
        <label className="search-box">
          <Search size={21} />
          <input
            value={busca}
            onChange={(event) => setBusca(event.target.value)}
            placeholder="Buscar turma, coordenador ou aluno..."
          />
        </label>
      </section>

      <section className="turmas-card-grid">
        {turmasFiltradas.map((turma) => (
          <article
            className="turma-card conselho-card"
            key={turma.caminho}
          >
            <div className="turma-card-main">
              <h2>{rotuloTurma(turma)}</h2>
              <span>{rotuloSerie(turma.serie) || turma.ciclo || `${turma.ano}`}</span>
            </div>

            <StatusConselhoTurma turma={turma} />

            <div className="turma-card-meta">
              <span className="meta-line">
                <Users size={17} />
                {turma.alunos_ativos} alunos ativos
              </span>
              <span>
                Período: <strong>{turma.periodo ?? "Não informado"}</strong>
              </span>
              <span>
                Coordenador de sala: <strong>{turma.coordenador_turma || "A definir"}</strong>
              </span>
              {turmaConfig.lider_ativo && (
                <span className="class-leaders-line">
                  {turmaConfig.lider_rotulo}:
                  <strong>{turma.lider_sala || "A definir"}</strong>
                  <strong>{turma.vice_lider_sala || "Vice a definir"}</strong>
                </span>
              )}
              {turmaConfig.elegivel_ativo && (
                <span>
                  {turmaConfig.elegivel_rotulo}: <strong>{turma.alunos_elegiveis}</strong>
                </span>
              )}
            </div>

            <div className="conselho-card-acoes">
              <button className="details-action secondary" onClick={() => onPreConselho(turma)}>
                Pré-conselho
              </button>
              <button className="details-action" onClick={() => onSelecionar(turma)}>
                Abrir conselho
              </button>
            </div>
          </article>
        ))}

        {!turmasFiltradas.length && (
          <div className="panel empty-state">
            <ClipboardList size={32} />
            <strong>Nenhuma turma encontrada</strong>
            <span>Ajuste a busca ou importe/crie uma turma no app atual.</span>
          </div>
        )}
      </section>

      {pendriveAberto && (
        <PendriveConselhoModal
          turmas={turmas}
          bimestreInicial={bimestreSelecionado}
          onFechar={() => setPendriveAberto(false)}
          aoAtualizarDados={aoAtualizarDados}
        />
      )}

      {mostrarConfigWizard && (
        <AssistenteConfigConselho
          onFechar={fecharConfigWizard}
          onConcluido={(config) => {
            onConfigSalva(config);
            fecharConfigWizard();
          }}
        />
      )}

      {!mostrarConfigWizard && mostrarTutorial && !pendriveAberto && (
        <TutorialConselho
          onFechar={fecharTutorial}
          onAbrirPendrive={() => {
            fecharTutorial();
            setPendriveAberto(true);
          }}
        />
      )}
    </>
  );
}

const TUTORIAL_CONSELHO_KEY = "coordenacaoop:tutorial-conselho-visto:v1";

function TutorialConselho({
  onFechar,
  onAbrirPendrive,
}: {
  onFechar: () => void;
  onAbrirPendrive: () => void;
}) {
  const [passo, setPasso] = useState(0);
  const totalPassos = 3;

  return (
    <div className="modal-backdrop">
      <section className="sync-wizard" role="dialog" aria-modal="true" aria-labelledby="tutorial-conselho-titulo">
        <div className="sync-wizard-progress" aria-label={`Etapa ${passo + 1} de ${totalPassos}`}>
          {Array.from({ length: totalPassos }).map((_, indice) => (
            <span key={indice} className={indice <= passo ? "active" : ""} />
          ))}
        </div>

        {passo === 0 && (
          <>
            <span className="eyebrow">Conselho de classe</span>
            <h2 id="tutorial-conselho-titulo">Acompanhe cada turma daqui</h2>
            <p>
              Esta tela lista as turmas e mostra a situação do conselho de cada uma. Os selos nos
              cartões indicam o andamento por bimestre.
            </p>
            <div className="sync-wizard-grid">
              <article>
                <CheckCircle2 size={20} />
                <strong>Conselho feito</strong>
                <span>Selo verde com o bimestre e a data em que o conselho foi finalizado.</span>
              </article>
              <article>
                <Usb size={20} />
                <strong>Em pendrive</strong>
                <span>Selo vermelho quando a turma foi levada para um conselho fora da escola.</span>
              </article>
            </div>
          </>
        )}

        {passo === 1 && (
          <>
            <span className="eyebrow">Levar o conselho</span>
            <h2 id="tutorial-conselho-titulo">Preparar pendrive para o conselho</h2>
            <p>
              O botão vermelho <strong>Pendrive do conselho</strong> monta uma versão portátil do
              aplicativo com as turmas escolhidas: notas, fotos e configurações vão juntas.
            </p>
            <div className="sync-wizard-grid">
              <article>
                <ClipboardList size={20} />
                <strong>Escolha o que levar</strong>
                <span>Selecione o bimestre, as turmas daquele conselho e a pasta do pendrive.</span>
              </article>
              <article>
                <Usb size={20} />
                <strong>Use em qualquer computador</strong>
                <span>No dia, basta abrir o CoordenacaoOP.exe do pendrive — sem instalar nada.</span>
              </article>
            </div>
          </>
        )}

        {passo === 2 && (
          <>
            <span className="eyebrow">Na volta</span>
            <h2 id="tutorial-conselho-titulo">Reintegrar os dados</h2>
            <p>
              De volta à sua máquina, conecte o pendrive: o aplicativo percebe o conselho feito e
              oferece a reintegração. Um backup de segurança é criado antes, e as decisões do
              conselho entram sem sobrescrever o que você fez aqui.
            </p>
            <p className="sync-wizard-note">
              Também dá para reintegrar manualmente na aba "Reintegrar dados" do Pendrive do
              conselho.
            </p>
          </>
        )}

        <div className="modal-actions">
          <button type="button" onClick={onFechar}>Pular</button>
          {passo > 0 && (
            <button type="button" onClick={() => setPasso((atual) => atual - 1)}>Voltar</button>
          )}
          {passo < totalPassos - 1 ? (
            <button type="button" className="primary-action" onClick={() => setPasso((atual) => atual + 1)}>
              Próximo
            </button>
          ) : (
            <>
              <button type="button" onClick={onFechar}>Entendi</button>
              <button type="button" className="primary-action" onClick={onAbrirPendrive}>
                <Usb size={16} />
                Abrir pendrive do conselho
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function formatarDataCurta(iso: string) {
  if (!iso) return "";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function StatusConselhoTurma({ turma }: { turma: TurmaResumo }) {
  const finalizados = Object.entries(turma.conselhos_finalizados ?? {});
  const externos = turma.em_conselho_externo ?? [];
  if (!finalizados.length && !externos.length) return null;
  return (
    <div className="conselho-status-row">
      {finalizados.map(([bimestre, data]) => (
        <span key={`fin-${bimestre}`} className="conselho-status feito" title={data ? `Finalizado em ${formatarDataCurta(data)}` : "Finalizado"}>
          <CheckCircle2 size={14} />
          {bimestre}º bim{data ? ` · ${formatarDataCurta(data)}` : ""}
        </span>
      ))}
      {externos.map((bimestre) => (
        <span key={`ext-${bimestre}`} className="conselho-status externo" title="Conselho preparado em pendrive, ainda não reintegrado">
          <Usb size={14} />
          {bimestre}º bim em pendrive
        </span>
      ))}
    </div>
  );
}

type ConselhoExterno = {
  caminho_relativo: string;
  rotulo: string;
  bimestre: string;
  pasta: string;
  criado_em: string;
};

type ResultadoPreparacaoPendrive = {
  pasta: string;
  turmas: number;
  fotos: number;
  avisos: string[];
};

type ResultadoReintegracaoPendrive = {
  turmas: number;
  bimestre: string;
  backup_seguranca: string | null;
  avisos: string[];
};

export function PendriveConselhoModal({
  turmas,
  bimestreInicial,
  onFechar,
  aoAtualizarDados,
}: {
  turmas: TurmaResumo[];
  bimestreInicial: string;
  onFechar: () => void;
  aoAtualizarDados: () => void;
}) {
  const [aba, setAba] = useState<"preparar" | "reintegrar">("preparar");
  const [bimestre, setBimestre] = useState(bimestreInicial);
  const [selecionadas, setSelecionadas] = useState<Set<string>>(() => new Set());
  const [pasta, setPasta] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [preparacao, setPreparacao] = useState<ResultadoPreparacaoPendrive | null>(null);
  const [reintegracao, setReintegracao] = useState<ResultadoReintegracaoPendrive | null>(null);
  const [externos, setExternos] = useState<ConselhoExterno[]>([]);

  useEffect(() => {
    invokeApp<ConselhoExterno[]>("listar_conselhos_externos").then(setExternos).catch(() => {});
  }, []);

  function alternarTurma(caminho: string) {
    setSelecionadas((atual) => {
      const proxima = new Set(atual);
      if (proxima.has(caminho)) {
        proxima.delete(caminho);
      } else {
        proxima.add(caminho);
      }
      return proxima;
    });
  }

  async function escolherPasta() {
    try {
      const escolha = await abrirDialogoArquivo({
        directory: true,
        title: "Escolha a pasta do pendrive",
      });
      if (typeof escolha === "string" && escolha) {
        setPasta(escolha);
      }
    } catch {
      setErro("Não foi possível abrir o seletor de pastas.");
    }
  }

  async function preparar() {
    if (ocupado) return;
    setErro("");
    setPreparacao(null);
    if (!pasta) {
      setErro("Escolha a pasta do pendrive.");
      return;
    }
    if (!selecionadas.size) {
      setErro("Escolha ao menos uma turma.");
      return;
    }
    setOcupado(true);
    try {
      const resultado = await invokeApp<ResultadoPreparacaoPendrive>("preparar_pendrive_conselho", {
        input: { destino: pasta, turmas: [...selecionadas], bimestre },
      });
      setPreparacao(resultado);
      invokeApp<ConselhoExterno[]>("listar_conselhos_externos").then(setExternos).catch(() => {});
      aoAtualizarDados();
    } catch (err) {
      setErro(String(err));
    } finally {
      setOcupado(false);
    }
  }

  async function reintegrar() {
    if (ocupado) return;
    setErro("");
    setReintegracao(null);
    let escolha: unknown;
    try {
      escolha = await abrirDialogoArquivo({
        directory: true,
        title: "Escolha a pasta do pendrive de conselho",
      });
    } catch {
      setErro("Não foi possível abrir o seletor de pastas.");
      return;
    }
    if (typeof escolha !== "string" || !escolha) return;
    setOcupado(true);
    try {
      let resultado: ResultadoReintegracaoPendrive;
      try {
        resultado = await invokeApp<ResultadoReintegracaoPendrive>("reintegrar_pendrive_conselho", {
          pasta: escolha,
        });
      } catch (err) {
        // Reintegrar de novo é seguro: um backup é criado antes e a mesclagem
        // de dados já reintegrados não muda nada.
        const mensagem = String(err);
        if (
          !mensagem.includes("já foi reintegrado") ||
          !window.confirm(`${mensagem}\n\nReintegrar de novo mesmo assim? Um backup de segurança é criado antes.`)
        ) {
          throw err;
        }
        resultado = await invokeApp<ResultadoReintegracaoPendrive>("reintegrar_pendrive_conselho", {
          pasta: escolha,
          forcar: true,
        });
      }
      setReintegracao(resultado);
      invokeApp<ConselhoExterno[]>("listar_conselhos_externos").then(setExternos).catch(() => {});
      aoAtualizarDados();
    } catch (err) {
      setErro(String(err));
    } finally {
      setOcupado(false);
    }
  }

  async function cancelarExterno(item: ConselhoExterno) {
    if (ocupado) return;
    const confirmado = window.confirm(
      `Cancelar o conselho externo da turma ${item.rotulo} (${item.bimestre}º bimestre)? Os dados do pendrive não serão reintegrados.`,
    );
    if (!confirmado) return;
    try {
      const restantes = await invokeApp<ConselhoExterno[]>("cancelar_conselho_externo", {
        caminhoRelativo: item.caminho_relativo,
        bimestre: item.bimestre,
      });
      setExternos(restantes);
      aoAtualizarDados();
    } catch (err) {
      setErro(String(err));
    }
  }

  return (
    <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onFechar(); }}>
      <section className="whats-new-modal pendrive-conselho-modal" role="dialog" aria-modal="true">
        <div className="panel-heading">
          <div>
            <h2 style={{ margin: 0 }}>Pendrive do conselho</h2>
            <p style={{ margin: "0.2rem 0 0" }}>
              Leve as turmas para um conselho fora da escola e reintegre os dados na volta.
            </p>
          </div>
          <button type="button" className="ghost-action" onClick={onFechar}>
            <X size={18} />
          </button>
        </div>

        <div className="student-filter-row" style={{ marginTop: "0.6rem" }}>
          <button className={aba === "preparar" ? "active" : ""} onClick={() => setAba("preparar")}>
            Preparar pendrive
          </button>
          <button className={aba === "reintegrar" ? "active" : ""} onClick={() => setAba("reintegrar")}>
            Reintegrar dados
          </button>
        </div>

        {erro && <div className="data-warning">{erro}</div>}

        {aba === "preparar" && (
          <div className="pendrive-conselho-corpo">
            <label className="pendrive-campo">
              Bimestre do conselho
              <select value={bimestre} onChange={(event) => setBimestre(event.target.value)}>
                {opcoesBimestre.map((opcao) => (
                  <option key={opcao.valor} value={opcao.valor}>
                    {opcao.rotulo}
                  </option>
                ))}
              </select>
            </label>

            <span className="pendrive-campo-rotulo">Turmas deste conselho</span>
            <div className="pendrive-turmas-lista">
              {turmas.map((turma) => (
                <label key={turma.caminho} className="pendrive-turma-item">
                  <input
                    type="checkbox"
                    checked={selecionadas.has(turma.caminho)}
                    onChange={() => alternarTurma(turma.caminho)}
                  />
                  <span>{rotuloTurma(turma)}</span>
                  {(turma.em_conselho_externo ?? []).includes(bimestre) && (
                    <em>já em pendrive</em>
                  )}
                </label>
              ))}
              {!turmas.length && <em>Nenhuma turma cadastrada.</em>}
            </div>

            <div className="pendrive-pasta-row">
              <button type="button" onClick={escolherPasta} disabled={ocupado}>
                Escolher pasta do pendrive…
              </button>
              <span className="pendrive-pasta-atual">{pasta || "Nenhuma pasta escolhida."}</span>
            </div>

            <button className="details-action" onClick={preparar} disabled={ocupado}>
              {ocupado ? "Preparando…" : "Preparar pendrive"}
            </button>

            {preparacao && (
              <div className="data-warning neutral">
                <strong>Pendrive pronto.</strong> {preparacao.turmas} turma(s)
                {preparacao.fotos > 0 ? ` e ${preparacao.fotos} foto(s)` : ""} copiadas para{" "}
                {preparacao.pasta}. Abra o CoordenacaoOP.exe dessa pasta no computador do conselho.
                {preparacao.avisos.map((aviso) => (
                  <div key={aviso}>⚠ {aviso}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {aba === "reintegrar" && (
          <div className="pendrive-conselho-corpo">
            <p style={{ marginTop: 0 }}>
              Escolha a pasta do pendrive onde o conselho foi feito. As turmas serão mescladas com os
              dados desta máquina (um backup de segurança é criado antes).
            </p>
            <button className="details-action" onClick={reintegrar} disabled={ocupado}>
              {ocupado ? "Reintegrando…" : "Escolher pasta e reintegrar"}
            </button>

            {reintegracao && (
              <div className="data-warning neutral">
                <strong>Reintegração concluída.</strong> {reintegracao.turmas} turma(s) do{" "}
                {reintegracao.bimestre}º bimestre mescladas.
                {reintegracao.backup_seguranca && (
                  <div>Backup de segurança: {reintegracao.backup_seguranca}</div>
                )}
                {reintegracao.avisos.map((aviso) => (
                  <div key={aviso}>⚠ {aviso}</div>
                ))}
              </div>
            )}

            {externos.length > 0 && (
              <>
                <span className="pendrive-campo-rotulo">Conselhos externos em aberto</span>
                <div className="pendrive-turmas-lista">
                  {externos.map((item) => (
                    <div key={`${item.caminho_relativo}-${item.bimestre}`} className="pendrive-turma-item">
                      <span>
                        {item.rotulo} · {item.bimestre}º bim · desde {formatarDataCurta(item.criado_em)}
                      </span>
                      <button type="button" className="ghost-action" onClick={() => cancelarExterno(item)}>
                        Cancelar
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function filtrarTurmas(turmas: TurmaResumo[], busca: string) {
  const termo = normalizarBusca(busca);
  if (!termo) {
    return turmas;
  }

  return turmas.filter((turma) => {
    const campos = [
      turma.codigo,
      rotuloTurma(turma),
      String(turma.ano),
      turma.serie ?? "",
      rotuloSerie(turma.serie),
      turma.sala ?? "",
      turma.periodo ?? "",
      turma.ciclo ?? "",
      turma.coordenador_turma ?? "",
      turma.lider_sala ?? "",
      turma.vice_lider_sala ?? "",
      ...(turma.nomes_alunos ?? []),
    ];
    return campos.some((campo) => normalizarBusca(campo).includes(termo));
  });
}

function normalizarBusca(valor: string) {
  return valor
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function rotuloSerie(valor?: string | null) {
  if (!valor) return "";
  return valor
    .replace(/\b([1-3])\s*a\s+serie\b/gi, "$1ª Série")
    .replace(/\b([1-9])\s*o\s+ano\b/gi, "$1º Ano")
    .replace(/\bpre-escola\b/gi, "Pré-escola")
    .replace(/\bbercario\b/gi, "Berçário")
    .replace(/\bserie\b/gi, "Série")
    .replace(/\bano\b/gi, "Ano");
}

export function rotuloTurma(turma: Pick<TurmaResumo, "serie" | "codigo">) {
  const serie = rotuloSerie(turma.serie);
  const codigo = turma.codigo ?? "";
  if (!serie) return codigo;
  const normalizar = (valor: string) => normalizarBusca(valor);
  if (normalizar(codigo).startsWith(normalizar(turma.serie ?? ""))) {
    const resto = codigo.slice(turma.serie?.length ?? 0).trim();
    return `${serie} ${resto}`.trim();
  }
  return rotuloSerie(codigo) || codigo;
}

function FinalizacaoConselho({
  turmaLabel,
  tempoSegundos,
  turmaSelecionada,
  turmaDetalhe,
  onClose,
  onFinished,
  aoFinalizado,
}: {
  turmaLabel: string;
  tempoSegundos: number;
  turmaSelecionada: TurmaResumo | null;
  turmaDetalhe: TurmaDetalhe | null;
  onClose: () => void;
  onFinished: () => void;
  aoFinalizado: () => void;
}) {
  const [textoAta, setTextoAta] = useState(
    turmaDetalhe?.texto_ata || `Conselho de classe - ${turmaLabel}`,
  );
  const [gerarAta, setGerarAta] = useState(true);
  const [gerarRelatorio, setGerarRelatorio] = useState(true);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [resultado, setResultado] = useState<FinalizacaoResultado | null>(null);

  function finalizar() {
    if (!turmaSelecionada || !turmaDetalhe) {
      setErro("Selecione uma turma antes de finalizar o conselho.");
      return;
    }

    setErro("");
    setSalvando(true);
    invokeApp<FinalizacaoResultado>("salvar_finalizacao_conselho", {
      caminho: turmaSelecionada.caminho,
      bimestre: turmaDetalhe.bimestre,
      finalizacao: {
        texto: textoAta,
        tempo_segundos: tempoSegundos,
        gerar_ata: gerarAta,
        gerar_relatorio: gerarRelatorio,
      },
    })
      .then((retorno) => {
        setResultado(retorno);
        aoFinalizado();
      })
      .catch((error) => setErro(error instanceof Error ? error.message : String(error)))
      .finally(() => setSalvando(false));
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="modal-panel finish-council-panel" role="dialog" aria-modal="true" aria-labelledby="finish-council-title">
        <div className="modal-heading">
          <div>
            <span className="eyebrow">Tempo de reuniao: {formatarTempo(tempoSegundos)}</span>
            <h2 id="finish-council-title">Finalizar conselho</h2>
          </div>
          <button onClick={onClose} aria-label="Fechar finalizacao">
            <X size={18} />
          </button>
        </div>

        <div className="finish-council-body">
          <label>
            Texto da ata
            <textarea value={textoAta} onChange={(event) => setTextoAta(event.target.value)} rows={12} />
          </label>

          <div className="document-options">
            <button className={gerarAta ? "selected" : ""} onClick={() => setGerarAta((atual) => !atual)}>
              <FileText size={18} />
              Gerar ata deste conselho
            </button>
            <button className={gerarRelatorio ? "selected" : ""} onClick={() => setGerarRelatorio((atual) => !atual)}>
              <ClipboardList size={18} />
              Gerar relatorio para professores
            </button>
          </div>

          {erro && <div className="inline-edit-error">{erro}</div>}

          {resultado && (
            <div className="finish-confirmation">
              <strong>Conselho finalizado com sucesso.</strong>
              {resultado.ata && <span>Ata salva em: {resultado.ata}</span>}
              {resultado.relatorio && <span>Relatorio salvo em: {resultado.relatorio}</span>}
              {!resultado.ata && !resultado.relatorio && <span>Nenhum documento foi gerado.</span>}
            </div>
          )}
        </div>

        <div className="modal-actions">
          {resultado ? (
            <button className="primary-action" onClick={onFinished}>Fechar modo reuniao</button>
          ) : (
            <>
              <button onClick={onClose}>Retornar ao conselho</button>
              <button className="primary-action" onClick={finalizar} disabled={salvando}>
                {salvando ? "Finalizando..." : "Finalizar"}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
