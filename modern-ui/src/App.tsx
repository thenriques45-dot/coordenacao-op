import {
  AlarmClock,
  StickyNote,
  BookMarked,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileText,
  Home,
  Menu,
  MessageCircle,
  Moon,
  NotebookPen,
  Settings,
  Sun,
  Upload,
  Usb,
  Users,
  X,
} from "lucide-react";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import brandLogo from "./assets/logo.png";
import { invokeApp, tauriDisponivel } from "./features/appBridge";
import type { AtendimentoAlunoInput, CanalAtendimento, FollowupPrevisto } from "./features/atendimentos/tipos";
import { BuscaGlobal } from "./features/GlobalSearch";
import { CalendarioGestao } from "./features/CalendarManagement";
import { Turmas } from "./features/ClassList";
import { GestaoTurma } from "./features/ClassManagement";
import { TelaAtendimentos } from "./features/Atendimentos";
import { Council, SelecaoConselho, rotuloTurma } from "./features/Council";
import { PreConselho } from "./features/preConselho/PreConselho";
import { Dashboard } from "./features/Dashboard";
import { ImportarAlunoPresente, ImportarAlunosLote, ImportarSaresp, ImportarDados, ImportarDiagnostico, ImportarElegiveis, ImportarExpansoes, ImportarFotos, ImportarNotas, ImportarProvaPaulista, ImportarTarefas } from "./features/Imports";
import { QuadroKanban } from "./features/KanbanBoard";
import { QuadroMagnetico } from "./features/quadroMagnetico/QuadroMagnetico";
import { ImportarCalendarioEscolar } from "./features/calendarioEscolar/ImportarCalendario";
import { TelaLembretes } from "./features/lembretes/Lembretes";
import { registrarConclusao, type DestinoLembrete } from "./features/lembretesDados";
import { avisosDasTurmas, mostrarAvisos } from "./features/centralAvisosDados";
import { RelatorioAtendimentos, RelatoriosMenu, MotorRelatorios } from "./features/Reports";
import { NovidadesWizard, normalizarNovidades } from "./features/Novidades";
import { NOVIDADES_POR_VERSAO } from "./features/novidadesPorVersao";
import { ConstrutorRelatorio } from "./features/motorRelatorios/ConstrutorRelatorio";
import { AssistenteRelatorioIa } from "./features/motorRelatorios/AssistenteRelatorioIa";
import { RepositorioRelatorios } from "./features/motorRelatorios/RepositorioRelatorios";
import type { ReportDefinition } from "./features/motorRelatorios/tipos";
import { TelaPEI } from "./features/PEI";
import { TelaPlanejamento } from "./features/Planejamento";
import { Configuracoes, type ConfiguracoesApp, type OpcaoEncaminhamento, type MensagemTemplate, type SettingsSection } from "./features/SettingsPage";
import { AssistenteConfiguracaoInicial } from "./features/SetupWizard";
import { type NovoAlunoPayload } from "./features/studentsCsv";
import { AvisosFlutuantes, PainelAvisos, SinoAvisos, useCentralAvisos } from "./features/CentralAvisos";
import {
  aplicarPayloadSincronizacao,
  carregarPerfilSincronizacao,
  iniciaisPerfil,
  montarPayloadSincronizacao,
  salvarPerfilSincronizacao,
  type WorkgroupSyncPayload,
  type WorkgroupSyncProfile,
} from "./features/workgroupSync";

type Tela = "dashboard" | "turmas" | "gestao-turma" | "atendimentos" | "importar-dados" | "importar-notas" | "importar-elegiveis" | "importar-diagnostico" | "importar-aluno-presente" | "importar-saresp" | "importar-fotos" | "importar-alunos-lote" | "importar-tarefas" | "importar-prova-paulista" | "importar-expansoes" | "importar-calendario" | "conselhos" | "conselho" | "pre-conselho" | "kanban" | "calendario" | "lembretes" | "quadro-magnetico" | "relatorios" | "relatorio-atendimentos" | "relatorio-motor" | "construtor-relatorio" | "repositorio-relatorios" | "pei" | "planejamento" | "configuracoes";

const PERIODOS_TURMA = ["MANHA", "TARDE", "NOITE", "INTEGRAL (9 HORAS)", "INTEGRAL (7 HORAS)"];
const TIPOS_ATENDIMENTO_PADRAO = ["Disciplinar", "Dúvidas", "Pedagógico", "Financeiro", "Educação especial"];

function normalizarTiposAtendimento(tipos?: string[] | null) {
  const normalizados = (tipos ?? []).map((tipo) => tipo.trim()).filter(Boolean);
  return normalizados.length ? normalizados : [...TIPOS_ATENDIMENTO_PADRAO];
}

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

function normalizarEncaminhamentos(opcoes?: OpcaoEncaminhamento[] | null) {
  const normalizados = (opcoes ?? [])
    .map((item) => ({ numero: item.numero, texto: item.texto.trim() }))
    .filter((item) => item.texto.length > 0);
  return normalizados.length ? normalizados : [...ENCAMINHAMENTOS_PADRAO];
}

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

type NotaBimestre = {
  bimestre: string;
  media: number;
  media_mapao?: number | null;
};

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

type TurmaConfig = {
  lider_ativo: boolean;
  lider_rotulo: string;
  elegivel_ativo: boolean;
  elegivel_rotulo: string;
  atendimento_tipos?: string[];
  encaminhamento_opcoes?: OpcaoEncaminhamento[];
  mensagem_familia_templates?: MensagemTemplate[];
  perfil_turma_ativo?: boolean;
  perfil_turma_criterios?: CriterioPerfil[];
  aluno_destaque_ativo?: boolean;
  aluno_destaque_criterios?: CriterioDestaque[];
};

type ResponsavelAluno = {
  nome: string;
  parentesco: string;
  parentesco_desc?: string | null;
  telefone: string;
};

type AtendimentoAnexoApi = {
  id: string;
  nome: string;
  tipo: string;
  dados: string;
  caminho: string | null;
  origem: string;
};

type AtendimentoAlunoApi = {
  id: string;
  data: string;
  tipos: string[];
  atendido: string;
  atendido_nome?: string | null;
  tags: string[];
  descricao: string;
  anexos: AtendimentoAnexoApi[];
  followups?: AtendimentoFollowUpApi[];
  canal: CanalAtendimento;
  lote_id?: string | null;
  modelo_id?: string | null;
  followup_previsto?: FollowupPrevisto | null;
  criado_em: string | null;
  atualizado_em?: string | null;
};

type AtendimentoFollowUpApi = {
  id: string;
  data: string;
  tipos: string[];
  atendido: string;
  atendido_nome?: string | null;
  tags: string[];
  descricao: string;
  anexos: AtendimentoAnexoApi[];
  canal: CanalAtendimento;
  modelo_id?: string | null;
  criado_em: string | null;
  atualizado_em?: string | null;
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
  encaminhamentosBimestres?: EncaminhamentosBimestreApi[];
  deliberado: boolean;
  atendimentos?: AtendimentoAlunoApi[];
  responsaveis?: ResponsavelAluno[];
  diagnosticoAprendizagem?: DiagnosticoAprendizagemApi | null;
  disciplinas: Disciplina[];
};

type TurmaResumo = {
  codigo: string;
  ano: number;
  serie: string | null;
  sala: string | null;
  periodo: string | null;
  ciclo: string | null;
  coordenador_turma: string | null;
  pei_coordenador_gestao?: string | null;
  pei_prof_especializado?: string | null;
  pei_direcao?: string | null;
  lider_sala: string | null;
  vice_lider_sala: string | null;
  total_alunos: number;
  alunos_ativos: number;
  alunos_elegiveis: number;
  nomes_alunos: string[];
  conselhos_com_ajustes: number;
  conselho_finalizado: boolean;
  // Sempre presentes vindos de `listar_turmas`; opcionais no tipo porque
  // componentes-filhos (ClassList, Council, BuscaGlobal) devolvem o objeto por
  // callback declarando só um subconjunto dos campos.
  total_atendimentos?: number;
  followups_pendentes?: number;
  followups_vencidos?: number;
  alunos_risco_faltas?: number;
  alunos_ncom?: string[];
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
  alunos: AlunoApi[];
  disciplinas_expansao?: string[];
};

type PendriveConselhoDetectado = {
  pasta: string;
  bimestre: string;
  criado_em: string;
  origem: string;
  turmas: string[];
};


type AlunoApi = {
  matricula: string;
  nome: string;
  ativo: boolean;
  numero_chamada: number | null;
  elegivel: boolean;
  lideranca_sala: "lider" | "vice" | null;
  deficiencias: string[];
  comentario_educacao_especial: string | null;
  frequencia_percentual: number | null;
  encaminhamentos: number[];
  encaminhamentos_bimestres: EncaminhamentosBimestreApi[];
  deliberado: boolean;
  atendimentos: AtendimentoAlunoApi[];
  responsaveis: ResponsavelAluno[];
  diagnostico_aprendizagem: DiagnosticoAprendizagemApi | null;
  disciplinas: DisciplinaApi[];
  bimestres_outra_turma?: Record<string, string>;
};

type EncaminhamentosBimestreApi = {
  bimestre: string;
  codigos: number[];
};

type DiagnosticoAprendizagemApi = {
  turma_origem: string | null;
  cd_escola: string | null;
  cd_diretoria: string | null;
  portugues: DiagnosticoComponenteApi;
  matematica: DiagnosticoComponenteApi;
  atualizado_em: string | null;
};

type DiagnosticoComponenteApi = {
  aprendizagem_equivalente: string | null;
  status: string | null;
  nivel_avd1: string | null;
  equivalente_avd1: string | null;
  nivel_avd2: string | null;
  equivalente_avd2: string | null;
  evolucao: string | null;
  mensurado: boolean;
};

type DisciplinaApi = {
  nome: string;
  media_original: number | null;
  media_conselho: number | null;
  quinto_conceito: number | null;
  faltas_quinto_conceito?: number | null;
  aulas_quinto_conceito?: number | null;
  observacao_conselho: string | null;
  faltas: number | null;
  total_aulas: number | null;
  faltas_acumuladas: number | null;
  total_aulas_acumuladas: number | null;
  historico_bimestres?: NotaBimestre[];
  situacao: Disciplina["situacao"];
};

type AjusteMediaPayload = {
  disciplina: string;
  media_original: number | null;
  media_ajustada: number | null;
  observacao: string;
};

type NovaTurmaPayload = {
  codigo: string;
  ano: number;
  serie: string;
  sala: string;
  periodo: string;
  ciclo: string;
  alunos: NovoAlunoPayload[];
  substituir_alunos?: boolean;
};

type AppInfo = {
  name: string;
  stage: string;
  version: string;
  data_dir: string;
  loja?: boolean;
  loja_nome?: string;
};

type SyncStateResultado = {
  caminho: string;
  atualizado_em: string;
};

type SyncInstitutionalResultado = {
  caminho: string | null;
  arquivos: number;
  atualizado_em: string;
  backup_seguranca: string | null;
};

const alunosDemo: Aluno[] = [
  {
    matricula: "demo-1",
    chamada: 7,
    nome: "ANA CLARA MARTINS DOS SANTOS",
    elegivel: true,
    deficiencias: ["Aluno elegível"],
    comentarioEducacaoEspecial: "",
    frequencia: 86,
    encaminhamentos: [3, 9],
    deliberado: false,
    disciplinas: [
      { nome: "Lingua Portuguesa", mediaOriginal: 4.5, mediaConselho: 5.0, faltas: 3, situacao: "ajustada" },
      { nome: "Matematica", mediaOriginal: 4.0, mediaConselho: null, faltas: 12, situacao: "abaixo" },
      { nome: "Projeto de Vida", mediaOriginal: null, mediaConselho: null, faltas: 1, situacao: "sem-nota" },
      { nome: "Historia", mediaOriginal: 6.0, mediaConselho: null, faltas: 2, situacao: "adequada" },
    ],
  },
  {
    matricula: "demo-2",
    chamada: 12,
    nome: "BRUNO HENRIQUE ALMEIDA",
    elegivel: false,
    deficiencias: [],
    comentarioEducacaoEspecial: "",
    frequencia: 92,
    encaminhamentos: [5],
    deliberado: false,
    disciplinas: [
      { nome: "Lingua Portuguesa", mediaOriginal: 6.5, mediaConselho: null, faltas: 2, situacao: "adequada" },
      { nome: "Matematica", mediaOriginal: 5.5, mediaConselho: null, faltas: 3, situacao: "adequada" },
      { nome: "Biologia", mediaOriginal: 4.8, mediaConselho: null, faltas: 5, situacao: "abaixo" },
    ],
  },
];

export function App() {
  const [tela, setTela] = useState<Tela>("dashboard");
  const [relatorioMotorPreselecionado, setRelatorioMotorPreselecionado] = useState<string | undefined>(undefined);
  const [definicaoParaEditar, setDefinicaoParaEditar] = useState<ReportDefinition | undefined>(undefined);
  // Pedido escrito no "Descrever relatório" quando a definição em edição
  // veio da IA — o construtor mostra um aviso pra conferir a prévia.
  const [pedidoIaRelatorio, setPedidoIaRelatorio] = useState<string | undefined>(undefined);
  const [assistenteRelatorioAberto, setAssistenteRelatorioAberto] = useState(false);
  const [menuAberto, setMenuAberto] = useState(false);
  const [buscaGlobalAberta, setBuscaGlobalAberta] = useState(false);
  const [nomeAlunoParaAbrir, setNomeAlunoParaAbrir] = useState<string | null>(null);
  const [modoReuniao, setModoReuniao] = useState(false);
  const [indiceAluno, setIndiceAluno] = useState(0);
  const [turmas, setTurmas] = useState<TurmaResumo[]>([]);
  const [turmaConfig, setTurmaConfig] = useState<TurmaConfig>({
    lider_ativo: true,
    lider_rotulo: "Líder de sala",
    elegivel_ativo: true,
    elegivel_rotulo: "Elegível",
    atendimento_tipos: TIPOS_ATENDIMENTO_PADRAO,
    encaminhamento_opcoes: ENCAMINHAMENTOS_PADRAO,
    mensagem_familia_templates: [],
    perfil_turma_ativo: false,
    perfil_turma_criterios: [],
    aluno_destaque_ativo: false,
    aluno_destaque_criterios: [],
  });
  const [turmaSelecionada, setTurmaSelecionada] = useState<TurmaResumo | null>(null);
  const [bimestreSelecionado, setBimestreSelecionado] = useState("1");
  const [bimestreOrigem, setBimestreOrigem] = useState<"manual" | "datas" | "dados" | "padrao">("padrao");
  const [configSecaoInicial, setConfigSecaoInicial] = useState<SettingsSection | undefined>(undefined);
  const [atendimentosTurmaInicial, setAtendimentosTurmaInicial] = useState<string | null>(null);
  const [turmaDetalhe, setTurmaDetalhe] = useState<TurmaDetalhe | null>(null);
  const [turmaRefreshKey, setTurmaRefreshKey] = useState(0);
  const [erroTurmas, setErroTurmas] = useState("");
  const [erroConselho, setErroConselho] = useState("");
  const [atualizacao, setAtualizacao] = useState<Update | null>(null);
  const [statusAtualizacao, setStatusAtualizacao] = useState("");
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [mostrarNovidades, setMostrarNovidades] = useState(false);
  const [temaEscuro, setTemaEscuro] = useState(() => localStorage.getItem("coordenacaoop:tema") === "escuro");
  const centralAvisos = useCentralAvisos();
  // Avisos automáticos que dependem das turmas (retornos vencidos, risco por
  // faltas): conferidos sempre que a lista é recarregada.
  useEffect(() => {
    if (turmas.length) mostrarAvisos(avisosDasTurmas(turmas));
  }, [turmas]);
  const [avisosAbertos, setAvisosAbertos] = useState(false);
  const [tarefaParaAbrir, setTarefaParaAbrir] = useState<string | null>(null);
  const [gestaoMenuAberto, setGestaoMenuAberto] = useState(() => localStorage.getItem("coordenacaoop:menu-gestao") !== "fechado");
  const [perfilSync, setPerfilSync] = useState<WorkgroupSyncProfile>(() => carregarPerfilSincronizacao());
  const [mostrarAssistenteSync, setMostrarAssistenteSync] = useState(() => carregarPerfilSincronizacao().onboarding === "pending");
  const lastSyncTime = useMemo(() => {
    const pub = perfilSync.lastPublishedAt ? new Date(perfilSync.lastPublishedAt).getTime() : 0;
    const pull = perfilSync.lastPulledAt ? new Date(perfilSync.lastPulledAt).getTime() : 0;
    return Math.max(pub, pull) || Date.now();
  }, [perfilSync.lastPublishedAt, perfilSync.lastPulledAt]);
  const alunosConselho = useMemo(() => {
    if (!turmaDetalhe?.alunos.length) {
      return alunosDemo;
    }

    return turmaDetalhe.alunos.map((aluno) => ({
      matricula: aluno.matricula,
      chamada: aluno.numero_chamada ?? 0,
      nome: aluno.nome,
      ativo: aluno.ativo,
      elegivel: aluno.elegivel,
      liderancaSala: aluno.lideranca_sala,
      deficiencias: aluno.deficiencias ?? [],
      comentarioEducacaoEspecial: aluno.comentario_educacao_especial,
      frequencia: aluno.frequencia_percentual,
      encaminhamentos: aluno.encaminhamentos,
      encaminhamentosBimestres: aluno.encaminhamentos_bimestres ?? [],
      deliberado: aluno.deliberado,
      atendimentos: aluno.atendimentos ?? [],
      responsaveis: aluno.responsaveis ?? [],
      diagnosticoAprendizagem: aluno.diagnostico_aprendizagem,
      bimestresOutraTurma: aluno.bimestres_outra_turma ?? {},
      disciplinas: aluno.disciplinas.map((disciplina) => ({
        nome: disciplina.nome,
        mediaOriginal: disciplina.media_original,
        mediaConselho: disciplina.media_conselho,
        quintoConceito: disciplina.quinto_conceito,
        faltasQuintoConceito: disciplina.faltas_quinto_conceito ?? null,
        aulasQuintoConceito: disciplina.aulas_quinto_conceito ?? null,
        observacaoConselho: disciplina.observacao_conselho,
        faltas: disciplina.faltas,
        totalAulas: disciplina.total_aulas,
        faltasAcumuladas: disciplina.faltas_acumuladas,
        totalAulasAcumuladas: disciplina.total_aulas_acumuladas,
        historicoBimestres: disciplina.historico_bimestres ?? [],
        situacao: disciplina.situacao,
      })),
    }));
  }, [turmaDetalhe]);
  // O conselho nunca exibe alunos inativos.
  const alunosConselhoAtivos = useMemo(
    () => alunosConselho.filter((aluno) => aluno.ativo !== false),
    [alunosConselho],
  );
  const aluno = alunosConselhoAtivos[Math.min(indiceAluno, alunosConselhoAtivos.length - 1)] ?? alunosDemo[0];
  const novidades = appInfo?.version ? normalizarNovidades(NOVIDADES_POR_VERSAO[appInfo.version]) : null;

  useEffect(() => {
    localStorage.setItem("coordenacaoop:tema", temaEscuro ? "escuro" : "claro");
  }, [temaEscuro]);

  useEffect(() => {
    localStorage.setItem("coordenacaoop:menu-gestao", gestaoMenuAberto ? "aberto" : "fechado");
  }, [gestaoMenuAberto]);


  function aplicarConfigCarregada(c: ConfiguracoesApp) {
    setTurmaConfig({
      lider_ativo: c.lider_ativo,
      lider_rotulo: c.lider_rotulo,
      elegivel_ativo: c.elegivel_ativo,
      elegivel_rotulo: c.elegivel_rotulo,
      atendimento_tipos: normalizarTiposAtendimento(c.atendimento_tipos),
      encaminhamento_opcoes: normalizarEncaminhamentos(c.encaminhamento_opcoes),
      mensagem_familia_templates: c.mensagem_familia_templates ?? [],
      perfil_turma_ativo: c.perfil_turma_ativo ?? false,
      perfil_turma_criterios: c.perfil_turma_criterios ?? [],
      aluno_destaque_ativo: c.aluno_destaque_ativo ?? false,
      aluno_destaque_criterios: c.aluno_destaque_criterios ?? [],
    });
  }

  useEffect(() => {
    if (!tauriDisponivel) return;
    invokeApp<ConfiguracoesApp>("carregar_configuracoes")
      .then(aplicarConfigCarregada)
      .catch(() => {});
  }, []);

  // Resolve o bimestre atual (pin manual → calendário → dados importados → 1º)
  // uma vez na abertura; as telas herdam esse valor.
  useEffect(() => {
    if (!tauriDisponivel) return;
    invokeApp<{ valor: string; origem: "manual" | "datas" | "dados" | "padrao" }>("resolver_bimestre_atual")
      .then((resp) => {
        setBimestreSelecionado(resp.valor);
        setBimestreOrigem(resp.origem);
      })
      .catch(() => {});
  }, []);

  // Muda o bimestre global. `pin` = fixar em Configurações; senão volta ao automático.
  function mudarBimestre(valor: string, pin: boolean) {
    setBimestreSelecionado(valor);
    setBimestreOrigem(pin ? "manual" : bimestreOrigem);
    if (!tauriDisponivel) return;
    invokeApp<{ valor: string; origem: "manual" | "datas" | "dados" | "padrao" }>("fixar_bimestre_pin", {
      valor: pin ? valor : "",
    })
      .then((resp) => {
        setBimestreSelecionado(resp.valor);
        setBimestreOrigem(resp.origem);
      })
      .catch(() => {});
  }

  useEffect(() => {
    invokeApp<AppInfo>("app_info")
      .then((info) => {
        setAppInfo(info);
        const chave = `coordenacaoop:novidades-lidas:${info.version}`;
        if (normalizarNovidades(NOVIDADES_POR_VERSAO[info.version]) && localStorage.getItem(chave) !== "sim") {
          setMostrarNovidades(true);
        }
        // No build da Store a Microsoft cuida das atualizações; o updater do
        // Tauri não roda dentro do container do MSIX.
        if (tauriDisponivel && !info.loja) {
          check()
            .then((update) => {
              if (update) setAtualizacao(update);
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const pelaGoogle = perfilSync.syncMode === "google";
    if (!tauriDisponivel || !perfilSync.syncEnabled || (!perfilSync.syncFolder && !pelaGoogle)) return;
    let cancelado = false;
    let sincronizando = false;
    let ciclos = 0;

    async function sincronizarAutomaticamente() {
      if (sincronizando || cancelado) return;
      sincronizando = true;
      try {
        // Grupo pelo Google: sobe o que este computador publicou no ciclo
        // anterior e baixa o dos colegas para a cópia local da pasta do grupo.
        const pasta = pelaGoogle
          ? (await invokeApp<{ pasta: string }>("trocar_com_grupo_google", { deviceId: perfilSync.userId })).pasta
          : perfilSync.syncFolder;
        const remotos = await invokeApp<WorkgroupSyncPayload[]>("carregar_estados_sincronizacao", {
          pasta,
          deviceId: perfilSync.userId,
        });
        const recebeu = remotos.length > 0;
        // Aplica o estado de cada dispositivo; a mesclagem é cumulativa e
        // converge mesmo que outro coordenador esteja offline.
        for (const remoto of remotos) {
          if (remoto) await aplicarPayloadSincronizacao(remoto);
        }
        const payload = await montarPayloadSincronizacao(perfilSync);
        const resultado = await invokeApp<SyncStateResultado>("publicar_estado_sincronizacao", {
          input: {
            pasta,
            device_id: perfilSync.userId,
            payload,
          },
        });
        if (!cancelado) {
          setPerfilSync((atual) => salvarPerfilSincronizacao({
            ...atual,
            lastPublishedAt: resultado.atualizado_em,
            lastPulledAt: recebeu ? new Date().toISOString() : atual.lastPulledAt,
            lastSyncError: undefined,
            lastSyncErrorAt: undefined,
          }));
        }
        const sincronizarDadosInstitucionais = ciclos === 0 || ciclos % 20 === 0;
        if (sincronizarDadosInstitucionais) {
          const dadosInstitucionais = await invokeApp<SyncInstitutionalResultado>("carregar_dados_institucionais_sincronizacao", {
            pasta,
            deviceId: perfilSync.userId,
          });
          const recebeuDadosInstitucionais = Boolean(dadosInstitucionais.caminho);
          if (recebeuDadosInstitucionais && !cancelado) {
            invokeApp<TurmaResumo[]>("listar_turmas").then(setTurmas).catch(() => {});
          }
          const publicacaoDados = await invokeApp<SyncInstitutionalResultado>("publicar_dados_institucionais_sincronizacao", {
            input: {
              pasta,
              device_id: perfilSync.userId,
            },
          });
          if (!cancelado) {
            setPerfilSync((atual) => salvarPerfilSincronizacao({
              ...atual,
              lastInstitutionalPublishedAt: publicacaoDados.atualizado_em,
              lastInstitutionalPulledAt: recebeuDadosInstitucionais
                ? dadosInstitucionais.atualizado_em || new Date().toISOString()
                : atual.lastInstitutionalPulledAt,
            }));
          }
        }
      } catch (err) {
        // A sincronização automática não interrompe o uso do app, mas o erro
        // fica visível na tela de Configurações — sem isso, uma falha
        // persistente (ex.: pasta compartilhada inválida numa máquina)
        // travava a publicação por meses sem que ninguém percebesse.
        console.error("Falha na sincronização automática de grupo:", err);
        if (!cancelado) {
          setPerfilSync((atual) => salvarPerfilSincronizacao({
            ...atual,
            lastSyncError: String(err),
            lastSyncErrorAt: new Date().toISOString(),
          }));
        }
      } finally {
        ciclos += 1;
        sincronizando = false;
      }
    }

    const inicial = window.setTimeout(sincronizarAutomaticamente, 5000);
    const intervalo = window.setInterval(sincronizarAutomaticamente, 45000);
    return () => {
      cancelado = true;
      window.clearTimeout(inicial);
      window.clearInterval(intervalo);
    };
  }, [
    perfilSync.syncEnabled,
    perfilSync.syncFolder,
    perfilSync.syncMode,
    perfilSync.userId,
    perfilSync.displayName,
    perfilSync.role,
    perfilSync.deviceName,
    perfilSync.avatarDataUrl,
  ]);

  function fecharNovidades() {
    if (appInfo?.version) {
      localStorage.setItem(`coordenacaoop:novidades-lidas:${appInfo.version}`, "sim");
    }
    setMostrarNovidades(false);
  }

  function atualizarPerfilSync(perfil: WorkgroupSyncProfile) {
    setPerfilSync(salvarPerfilSincronizacao(perfil));
  }

  async function instalarAtualizacaoDisponivel() {
    if (!atualizacao) return;
    setStatusAtualizacao("Baixando atualização...");
    try {
      await atualizacao.downloadAndInstall((evento) => {
        if (evento.event === "Started") {
          setStatusAtualizacao("Baixando atualização...");
        } else if (evento.event === "Progress") {
          setStatusAtualizacao("Baixando atualização...");
        } else if (evento.event === "Finished") {
          setStatusAtualizacao("Instalando atualização...");
        }
      });
      setStatusAtualizacao("Atualização instalada. Reiniciando...");
      if (tauriDisponivel) {
        await relaunch();
      }
    } catch (err) {
      setStatusAtualizacao(`Não foi possível atualizar automaticamente: ${String(err)}`);
    }
  }

  useEffect(() => {
    invokeApp<TurmaResumo[]>("listar_turmas")
      .then((resultado) => {
        setTurmas(resultado);
        setErroTurmas("");
      })
      .catch((erro) => {
        setErroTurmas(String(erro));
      });
  }, []);

  function recarregarDadosTurmas() {
    invokeApp<TurmaResumo[]>("listar_turmas")
      .then((resultado) => {
        setTurmas(resultado);
        setTurmaSelecionada((atual) => atual ? resultado.find((item) => item.caminho === atual.caminho) ?? atual : atual);
      })
      .catch(() => {});
    setTurmaRefreshKey((atual) => atual + 1);
  }

  // Pendrive de conselho: na abertura, procura conselhos preparados e ainda não
  // reintegrados (nas unidades removíveis e nas pastas registradas no check-out).
  const [pendrivesConselho, setPendrivesConselho] = useState<PendriveConselhoDetectado[]>([]);
  const [mensagemPendrive, setMensagemPendrive] = useState("");
  const [reintegrandoPendrive, setReintegrandoPendrive] = useState(false);
  useEffect(() => {
    invokeApp<PendriveConselhoDetectado[]>("detectar_pendrives_conselho")
      .then(setPendrivesConselho)
      .catch(() => {});
  }, []);

  async function reintegrarPendriveDetectado(pendrive: PendriveConselhoDetectado) {
    if (reintegrandoPendrive) return;
    setReintegrandoPendrive(true);
    setMensagemPendrive("");
    try {
      const resultado = await invokeApp<{ turmas: number; bimestre: string; avisos: string[] }>(
        "reintegrar_pendrive_conselho",
        { pasta: pendrive.pasta },
      );
      const avisos = resultado.avisos.length ? ` Avisos: ${resultado.avisos.join(" ")}` : "";
      setMensagemPendrive(
        `Conselho do ${resultado.bimestre}º bimestre reintegrado: ${resultado.turmas} turma(s) atualizadas.${avisos}`,
      );
      setPendrivesConselho((atual) => atual.filter((item) => item.pasta !== pendrive.pasta));
      recarregarDadosTurmas();
    } catch (err) {
      setMensagemPendrive(String(err));
    } finally {
      setReintegrandoPendrive(false);
    }
  }

  useEffect(() => {
    if (!turmaSelecionada) {
      setTurmaDetalhe(null);
      return;
    }

    setIndiceAluno(0);
    invokeApp<TurmaDetalhe>("carregar_turma", {
      caminho: turmaSelecionada.caminho,
      bimestre: bimestreSelecionado,
    })
      .then((resultado) => {
        setTurmaDetalhe(resultado);
        setErroConselho("");
      })
      .catch((erro) => {
        setTurmaDetalhe(null);
        setErroConselho(String(erro));
      });
  }, [turmaSelecionada, bimestreSelecionado, turmaRefreshKey]);

  const resumo = useMemo(() => {
    const abaixo = aluno.disciplinas.filter((disciplina) => disciplina.situacao === "abaixo").length;
    const ajustadas = aluno.disciplinas.filter((disciplina) => disciplina.situacao === "ajustada").length;
    const semNota = aluno.disciplinas.filter((disciplina) => disciplina.situacao === "sem-nota").length;
    return { abaixo, ajustadas, semNota };
  }, [aluno]);

  function selecionarAluno(indice: number) {
    setIndiceAluno(indice);
  }

  function salvarAjustesMedia(ajustes: AjusteMediaPayload[]) {
    if (!turmaSelecionada || !turmaDetalhe) {
      return Promise.reject(new Error("Selecione uma turma antes de salvar ajustes."));
    }

    return invokeApp<TurmaDetalhe>("salvar_ajustes_media", {
      caminho: turmaSelecionada.caminho,
      matricula: aluno.matricula,
      bimestre: turmaDetalhe.bimestre,
      ajustes,
    }).then((detalheAtualizado) => {
      setTurmaDetalhe(detalheAtualizado);
    });
  }

  function salvarEncaminhamentos(codigos: number[]) {
    if (!turmaSelecionada || !turmaDetalhe) {
      return Promise.reject(new Error("Selecione uma turma antes de salvar encaminhamentos."));
    }

    return invokeApp<TurmaDetalhe>("salvar_encaminhamentos", {
      caminho: turmaSelecionada.caminho,
      matricula: aluno.matricula,
      bimestre: turmaDetalhe.bimestre,
      encaminhamentos: codigos,
    }).then((detalheAtualizado) => {
      setTurmaDetalhe(detalheAtualizado);
    });
  }

  function salvarAlunoDeliberado(matricula: string, deliberado: boolean) {
    if (!turmaSelecionada || !turmaDetalhe) {
      return Promise.reject(new Error("Selecione uma turma antes de marcar o aluno."));
    }

    return invokeApp<TurmaDetalhe>("salvar_aluno_deliberado", {
      caminho: turmaSelecionada.caminho,
      matricula,
      bimestre: turmaDetalhe.bimestre,
      deliberado,
    }).then((detalheAtualizado) => {
      setTurmaDetalhe(detalheAtualizado);
    });
  }

  function salvarCoordenadorTurma(coordenador: string) {
    if (!turmaSelecionada) {
      return Promise.reject(new Error("Selecione uma turma antes de salvar o coordenador."));
    }
    return invokeApp<TurmaDetalhe>("salvar_coordenador_turma", {
      caminho: turmaSelecionada.caminho,
      input: { coordenador },
      bimestre: turmaDetalhe?.bimestre ?? "1",
    }).then((detalheAtualizado) => {
      setTurmaDetalhe(detalheAtualizado);
      setTurmaSelecionada((atual) => atual ? { ...atual, coordenador_turma: detalheAtualizado.coordenador_turma } : atual);
      return invokeApp<TurmaResumo[]>("listar_turmas")
        .then((resumoAtualizado) => {
          setTurmas(resumoAtualizado);
          setTurmaSelecionada((atual) => resumoAtualizado.find((item) => item.caminho === atual?.caminho) ?? atual);
        })
        .catch(() => {});
    });
  }

  function salvarElegibilidadeAluno(matricula: string, elegivel: boolean) {
    if (!turmaSelecionada || !turmaDetalhe) {
      return Promise.reject(new Error("Selecione uma turma antes de salvar elegibilidade."));
    }
    return invokeApp<TurmaDetalhe>("salvar_elegibilidade_aluno", {
      caminho: turmaSelecionada.caminho,
      matricula,
      input: { elegivel },
      bimestre: turmaDetalhe.bimestre,
    }).then((detalheAtualizado) => setTurmaDetalhe(detalheAtualizado));
  }

  function salvarLiderancaAluno(matricula: string, lideranca: "lider" | "vice" | null) {
    if (!turmaSelecionada || !turmaDetalhe) {
      return Promise.reject(new Error("Selecione uma turma antes de salvar liderança."));
    }
    return invokeApp<TurmaDetalhe>("salvar_lideranca_aluno", {
      caminho: turmaSelecionada.caminho,
      matricula,
      input: { lideranca },
      bimestre: turmaDetalhe.bimestre,
    }).then((detalheAtualizado) => {
      setTurmaDetalhe(detalheAtualizado);
      return invokeApp<TurmaResumo[]>("listar_turmas")
        .then((resumoAtualizado) => {
          setTurmas(resumoAtualizado);
          setTurmaSelecionada((atual) => resumoAtualizado.find((item) => item.caminho === atual?.caminho) ?? atual);
        })
        .catch(() => {});
    });
  }

  function salvarEducacaoEspecialAluno(matricula: string, deficiencias: string[], comentario: string) {
    if (!turmaSelecionada || !turmaDetalhe) {
      return Promise.reject(new Error("Selecione uma turma antes de salvar educação especial."));
    }
    return invokeApp<TurmaDetalhe>("salvar_educacao_especial_aluno", {
      caminho: turmaSelecionada.caminho,
      matricula,
      input: { deficiencias, comentario },
      bimestre: turmaDetalhe.bimestre,
    }).then((detalheAtualizado) => {
      setTurmaDetalhe(detalheAtualizado);
      return invokeApp<TurmaResumo[]>("listar_turmas")
        .then(setTurmas)
        .catch(() => {});
    });
  }

  function salvarAtendimentoAluno(matricula: string, input: AtendimentoAlunoInput) {
    if (!turmaSelecionada || !turmaDetalhe) {
      return Promise.reject(new Error("Selecione uma turma antes de salvar atendimento."));
    }
    return invokeApp<TurmaDetalhe>("salvar_atendimento_aluno", {
      caminho: turmaSelecionada.caminho,
      matricula,
      input,
      bimestre: turmaDetalhe.bimestre,
    }).then((detalheAtualizado) => {
      setTurmaDetalhe(detalheAtualizado);
    });
  }

  function salvarResponsaveisAluno(matricula: string, responsaveis: ResponsavelAluno[]) {
    if (!turmaSelecionada || !turmaDetalhe) {
      return Promise.reject(new Error("Selecione uma turma antes de salvar responsáveis."));
    }
    return invokeApp<TurmaDetalhe>("salvar_responsaveis_aluno", {
      caminho: turmaSelecionada.caminho,
      matricula,
      input: { responsaveis },
      bimestre: turmaDetalhe.bimestre,
    }).then((detalheAtualizado) => {
      setTurmaDetalhe(detalheAtualizado);
    });
  }

  function criarTurma(payload: NovaTurmaPayload) {
    return invokeApp<TurmaResumo>("criar_turma", { input: payload }).then((novaTurma) => {
      setTurmas((atuais) => [...atuais, novaTurma].sort((a, b) => (a.ano - b.ano) || a.codigo.localeCompare(b.codigo, "pt-BR")));
    });
  }

  function editarTurma(turma: TurmaResumo, payload: NovaTurmaPayload) {
    return invokeApp<TurmaResumo>("editar_turma", { caminho: turma.caminho, input: payload }).then((turmaAtualizada) => {
      setTurmas((atuais) => atuais
        .map((item) => item.caminho === turma.caminho ? turmaAtualizada : item)
        .sort((a, b) => (a.ano - b.ano) || a.codigo.localeCompare(b.codigo, "pt-BR")));
      setTurmaSelecionada((atual) => atual?.caminho === turma.caminho ? turmaAtualizada : atual);
    });
  }

  function excluirTurma(turma: TurmaResumo) {
    return invokeApp<void>("excluir_turma", { caminho: turma.caminho }).then(() => {
      setTurmas((atuais) => atuais.filter((item) => item.caminho !== turma.caminho));
      setTurmaSelecionada((atual) => atual?.caminho === turma.caminho ? null : atual);
    });
  }

  function navegarAluno(delta: number) {
    setIndiceAluno((atual) => {
      const proximo = atual + delta;
      if (proximo < 0) return alunosConselhoAtivos.length - 1;
      if (proximo >= alunosConselhoAtivos.length) return 0;
      return proximo;
    });
  }

  useEffect(() => {
    if (tela !== "conselho") {
      return;
    }

    function aoPressionarTecla(event: KeyboardEvent) {
      const alvo = event.target as HTMLElement | null;
      if (alvo?.matches("input, textarea, select")) {
        return;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        event.preventDefault();
        navegarAluno(1);
      }
      if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        event.preventDefault();
        navegarAluno(-1);
      }
    }

    window.addEventListener("keydown", aoPressionarTecla);
    return () => window.removeEventListener("keydown", aoPressionarTecla);
  }, [tela, alunosConselhoAtivos.length]);

  useEffect(() => {
    function abrirBusca(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key === "k") {
        event.preventDefault();
        setBuscaGlobalAberta((aberta) => !aberta);
      }
    }
    window.addEventListener("keydown", abrirBusca);
    return () => window.removeEventListener("keydown", abrirBusca);
  }, []);

  function abrirTarefaDoAviso(tarefaId: string) {
    setTarefaParaAbrir(tarefaId);
    navegarPara("kanban");
  }

  function abrirDestinoDoAviso(destino: DestinoLembrete) {
    if (destino === "backup") {
      setConfigSecaoInicial("backup");
      navegarPara("configuracoes");
      return;
    }
    navegarPara(destino);
  }

  function navegarPara(proximaTela: Tela) {
    setTela(proximaTela);
    setMenuAberto(false);
    if (proximaTela !== "conselho" && proximaTela !== "pre-conselho") {
      setModoReuniao(false);
      invokeApp("definir_fullscreen", { ativo: false }).catch(() => {});
    }
  }

  return (
    <main
      className={`app-shell ${temaEscuro ? "theme-dark" : "theme-light"} ${modoReuniao ? "meeting-mode-shell" : ""} ${
        tela === "construtor-relatorio" ? "no-sidebar-shell" : ""
      }`}
    >
      <button
        className="app-sidebar-toggle"
        type="button"
        onClick={() => setMenuAberto(true)}
        aria-label="Abrir menu principal"
      >
        <Menu size={22} />
      </button>
      {menuAberto && (
        <button
          className="app-sidebar-backdrop"
          type="button"
          onClick={() => setMenuAberto(false)}
          aria-label="Fechar menu principal"
        />
      )}
      <aside className={`sidebar ${menuAberto ? "open" : ""}`}>
        <div className="brand">
          <img className="brand-logo" src={brandLogo} alt="Coord OP" />
          <button
            className="app-sidebar-close"
            type="button"
            onClick={() => setMenuAberto(false)}
            aria-label="Fechar menu principal"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="nav-list">
          <NavButton icon={<Home size={18} />} label="Dashboard" active={tela === "dashboard"} onClick={() => navegarPara("dashboard")} />
          <NavButton icon={<Users size={18} />} label="Turmas" active={tela === "turmas"} onClick={() => navegarPara("turmas")} />
          <NavButton
            icon={<MessageCircle size={18} />}
            label="Atendimentos"
            active={tela === "atendimentos"}
            onClick={() => navegarPara("atendimentos")}
            badge={turmas.reduce((soma, t) => soma + (t.followups_pendentes ?? 0), 0)}
          />
          <NavButton icon={<Upload size={18} />} label="Importar Dados" active={tela.startsWith("importar-")} onClick={() => navegarPara("importar-dados")} />
          <NavButton icon={<BookOpen size={18} />} label="Conselho" active={tela === "conselhos" || tela === "conselho" || tela === "pre-conselho"} onClick={() => navegarPara("conselhos")} />
          <NavButton icon={<BookMarked size={18} />} label="PEI" active={tela === "pei"} onClick={() => navegarPara("pei")} />
          <NavButton icon={<NotebookPen size={18} />} label="Planejamento" active={tela === "planejamento"} onClick={() => navegarPara("planejamento")} />
          <div className={`nav-group ${gestaoMenuAberto ? "open" : ""}`}>
            <button
              className={`nav-item nav-group-toggle ${tela === "kanban" || tela === "calendario" || tela === "lembretes" || tela === "quadro-magnetico" ? "active" : ""}`}
              type="button"
              onClick={() => setGestaoMenuAberto((atual) => !atual)}
            >
              <ClipboardList size={18} />
              <span>Quadro de Gestão</span>
              {gestaoMenuAberto ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>
            {gestaoMenuAberto && (
              <div className="nav-submenu">
                <NavButton icon={<ClipboardList size={17} />} label="Quadro Kanban" active={tela === "kanban"} onClick={() => navegarPara("kanban")} />
                <NavButton icon={<CalendarDays size={17} />} label="Calendário" active={tela === "calendario"} onClick={() => navegarPara("calendario")} />
                <NavButton icon={<AlarmClock size={17} />} label="Lembretes" active={tela === "lembretes"} onClick={() => navegarPara("lembretes")} />
                <NavButton icon={<StickyNote size={17} />} label="Quadro magnético" active={tela === "quadro-magnetico"} onClick={() => navegarPara("quadro-magnetico")} />
              </div>
            )}
          </div>
          <NavButton icon={<FileText size={18} />} label="Relatórios" active={tela === "relatorios" || tela === "relatorio-atendimentos" || tela === "relatorio-motor" || tela === "construtor-relatorio" || tela === "repositorio-relatorios"} onClick={() => navegarPara("relatorios")} />
          <NavButton icon={<Settings size={18} />} label="Configurações" active={tela === "configuracoes"} onClick={() => navegarPara("configuracoes")} />
        </nav>

        <div className="profile-box">
          {perfilSync.avatarDataUrl ? (
            <img className="profile-avatar" src={perfilSync.avatarDataUrl} alt="" />
          ) : (
            <span>{iniciaisPerfil(perfilSync.displayName)}</span>
          )}
          <div>
            <strong>{perfilSync.displayName || "Coordenacao"}</strong>
            {perfilSync.syncEnabled
              ? <SyncIndicator lastSyncTime={lastSyncTime} />
              : <small>{perfilSync.role || "Equipe pedagogica"}</small>
            }
          </div>
          <SinoAvisos
            naoLidos={centralAvisos.naoLidos}
            aberto={avisosAbertos}
            onAlternar={() => setAvisosAbertos((atual) => !atual)}
          />
          <button
            className="theme-toggle"
            type="button"
            onClick={() => setTemaEscuro((atual) => !atual)}
            aria-label={temaEscuro ? "Ativar tema claro" : "Ativar tema escuro"}
            title={temaEscuro ? "Tema claro" : "Tema escuro"}
          >
            {temaEscuro ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </aside>

      {avisosAbertos && (
        <PainelAvisos
          avisos={centralAvisos.avisos}
          adiados={centralAvisos.adiados}
          onFechar={() => setAvisosAbertos(false)}
          onAbrirTarefa={abrirTarefaDoAviso}
          onAbrirDestino={abrirDestinoDoAviso}
          onGerenciarLembretes={() => navegarPara("lembretes")}
        />
      )}
      <AvisosFlutuantes
        avisos={centralAvisos.flutuantes}
        onFechar={centralAvisos.fecharFlutuante}
        onAbrirTarefa={abrirTarefaDoAviso}
        onAbrirDestino={abrirDestinoDoAviso}
      />

      <section className="workspace">
        {["dashboard", "turmas", "gestao-turma", "atendimentos", "conselhos", "relatorios", "relatorio-atendimentos", "planejamento", "pei"].includes(tela) && (
          <div className="bimestre-switcher">
            <span>Bimestre atual</span>
            <select
              value={bimestreSelecionado}
              onChange={(e) => mudarBimestre(e.target.value, true)}
              title={
                bimestreOrigem === "manual" ? "Fixado manualmente"
                : bimestreOrigem === "datas" ? "Definido pelo calendário em Configurações"
                : bimestreOrigem === "dados" ? "Inferido pelo maior bimestre já importado"
                : "Padrão (nada configurado)"
              }
            >
              <option value="1">1º bimestre</option>
              <option value="2">2º bimestre</option>
              <option value="3">3º bimestre</option>
              <option value="4">4º bimestre</option>
            </select>
            {bimestreOrigem !== "manual" ? (
              <small>automático</small>
            ) : (
              <button type="button" className="ghost-action" onClick={() => mudarBimestre(bimestreSelecionado, false)}>
                voltar ao automático
              </button>
            )}
          </div>
        )}
        {pendrivesConselho.map((pendrive) => (
          <div key={pendrive.pasta} className="data-warning neutral pendrive-detectado">
            <Usb size={17} />
            <span>
              Conselho do {pendrive.bimestre}º bimestre encontrado no pendrive
              {pendrive.turmas.length ? ` (${pendrive.turmas.join(", ")})` : ""}. Reintegrar os dados
              agora?
            </span>
            <button onClick={() => reintegrarPendriveDetectado(pendrive)} disabled={reintegrandoPendrive}>
              {reintegrandoPendrive ? "Reintegrando…" : "Reintegrar"}
            </button>
            <button
              className="ghost-action"
              onClick={() => setPendrivesConselho((atual) => atual.filter((item) => item.pasta !== pendrive.pasta))}
            >
              Agora não
            </button>
          </div>
        ))}
        {mensagemPendrive && (
          <div className="data-warning neutral">
            {mensagemPendrive}
            <button className="ghost-action" onClick={() => setMensagemPendrive("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {tela === "dashboard" && (
          <Dashboard
            turmas={turmas}
            erroTurmas={erroTurmas}
            onAbrirBusca={() => setBuscaGlobalAberta(true)}
            onOpenKanban={() => navegarPara("kanban")}
            onOpenCalendario={() => navegarPara("calendario")}
            onImportarAlunosLote={() => navegarPara("importar-alunos-lote")}
          />
        )}
        {tela === "conselhos" && (
          <SelecaoConselho turmas={turmas} erroTurmas={erroTurmas} turmaConfig={turmaConfig} bimestreSelecionado={bimestreSelecionado} aoAtualizarDados={recarregarDadosTurmas} onConfigSalva={aplicarConfigCarregada} onSelecionar={(turma) => {
            setTurmaSelecionada(turma);
            navegarPara("conselho");
          }} onPreConselho={(turma) => {
            setTurmaSelecionada(turma);
            navegarPara("pre-conselho");
          }} />
        )}
        {tela === "pre-conselho" && (
          <PreConselho
            turma={turmaSelecionada}
            turmaLabel={turmaSelecionada ? rotuloTurma(turmaSelecionada) : "Turma"}
            alunos={turmaDetalhe ? alunosConselho : []}
            bimestreSelecionado={bimestreSelecionado}
            setBimestreSelecionado={(v) => mudarBimestre(v, true)}
            bimestreDados={turmaDetalhe?.bimestre ?? null}
            erro={erroConselho}
            modoReuniao={modoReuniao}
            setModoReuniao={setModoReuniao}
            onVoltar={() => navegarPara("conselhos")}
            onAbrirConselho={() => navegarPara("conselho")}
          />
        )}
        {tela === "conselho" && (
          <Council
            aluno={aluno}
            turmaConfig={turmaConfig}
            alunos={alunosConselhoAtivos}
            totalAlunos={alunosConselhoAtivos.length}
            indiceAluno={indiceAluno}
            resumo={resumo}
            turmaSelecionada={turmaSelecionada}
            turmaDetalhe={turmaDetalhe}
            bimestreSelecionado={bimestreSelecionado}
            setBimestreSelecionado={(v) => mudarBimestre(v, true)}
            erroConselho={erroConselho}
            selecionarAluno={selecionarAluno}
            salvarAjustesMedia={salvarAjustesMedia}
            salvarEncaminhamentos={salvarEncaminhamentos}
            salvarAlunoDeliberado={salvarAlunoDeliberado}
            modoReuniao={modoReuniao}
            setModoReuniao={setModoReuniao}
            aoAtualizarDados={recarregarDadosTurmas}
            onVoltar={() => navegarPara("conselhos")}
          />
        )}
        {tela === "turmas" && (
          <Turmas
            turmas={turmas}
            erroTurmas={erroTurmas}
            onCriarTurma={criarTurma}
            onEditarTurma={editarTurma}
            onExcluirTurma={excluirTurma}
            onConfigSalva={aplicarConfigCarregada}
            onSelecionar={(turma) => {
            setTurmaSelecionada(turma);
            navegarPara("gestao-turma");
          }} />
        )}
        {tela === "gestao-turma" && (
            <GestaoTurma
            turma={turmaSelecionada}
            turmaDetalhe={turmaDetalhe}
            alunos={alunosConselho}
            turmaConfig={turmaConfig}
            nomeAlunoInicial={nomeAlunoParaAbrir}
            onVoltar={() => navegarPara("turmas")}
            onSalvarCoordenador={salvarCoordenadorTurma}
            onSalvarElegibilidade={salvarElegibilidadeAluno}
            onSalvarLideranca={salvarLiderancaAluno}
            onSalvarEducacaoEspecial={salvarEducacaoEspecialAluno}
            onSalvarAtendimento={salvarAtendimentoAluno}
            onSalvarResponsaveis={salvarResponsaveisAluno}
            onOpenKanban={() => navegarPara("kanban")}
            onAbrirTelaAtendimentos={() => {
              setAtendimentosTurmaInicial(turmaSelecionada?.codigo ?? null);
              navegarPara("atendimentos");
            }}
          />
        )}
        {tela === "atendimentos" && (
          <TelaAtendimentos
            turmas={turmas}
            bimestre={bimestreSelecionado}
            turmaCodigoInicial={atendimentosTurmaInicial}
            tiposAtendimento={turmaConfig.atendimento_tipos}
            mensagemTemplates={turmaConfig.mensagem_familia_templates}
            onAtivarEnvioAutomatico={() => {
              setConfigSecaoInicial("whatsapp");
              navegarPara("configuracoes");
            }}
            onAbrirFichaAluno={(turmaCodigo, alunoNome) => {
              const alvo = turmas.find((t) => t.codigo === turmaCodigo);
              if (!alvo) return;
              setNomeAlunoParaAbrir(alunoNome);
              setTurmaSelecionada(alvo);
              navegarPara("gestao-turma");
            }}
            onConfigAtualizada={aplicarConfigCarregada}
          />
        )}
        {tela === "importar-dados" && (
          <ImportarDados
            onImportarNotas={() => navegarPara("importar-notas")}
            onImportarElegiveis={() => navegarPara("importar-elegiveis")}
            onImportarDiagnostico={() => navegarPara("importar-diagnostico")}
            onImportarAlunoPresente={() => navegarPara("importar-aluno-presente")}
            onImportarSaresp={() => navegarPara("importar-saresp")}
            onImportarFotos={() => navegarPara("importar-fotos")}
            onImportarAlunosLote={() => navegarPara("importar-alunos-lote")}
            onImportarTarefas={() => navegarPara("importar-tarefas")}
            onImportarProvaPaulista={() => navegarPara("importar-prova-paulista")}
            onImportarExpansoes={() => navegarPara("importar-expansoes")}
            onImportarCalendario={() => navegarPara("importar-calendario")}
          />
        )}
        {tela === "importar-fotos" && <ImportarFotos />}
        {tela === "importar-alunos-lote" && (
          <ImportarAlunosLote onAplicado={() => setTurmaRefreshKey((k) => k + 1)} />
        )}
        {tela === "importar-tarefas" && (
          <ImportarTarefas onAplicado={() => {
            registrarConclusao("tarefas");
            setTurmaRefreshKey((k) => k + 1);
          }} />
        )}
        {tela === "importar-prova-paulista" && (
          <ImportarProvaPaulista onAplicado={() => setTurmaRefreshKey((k) => k + 1)} />
        )}
        {tela === "importar-calendario" && <ImportarCalendarioEscolar onAbrirCalendario={() => navegarPara("calendario")} onConfigSalva={aplicarConfigCarregada} />}
        {tela === "importar-expansoes" && (
          <ImportarExpansoes onAplicado={() => {
            registrarConclusao("expansoes");
            setTurmaRefreshKey((k) => k + 1);
          }} />
        )}
        {tela === "importar-notas" && (
          <ImportarNotas
            turmas={turmas}
            onAplicado={() => {
              registrarConclusao("mapoes");
              setTurmaRefreshKey((k) => k + 1);
            }}
            onSubstituirCsvTurma={(turma, alunos) => {
              const turmaCompleta = turmas.find((item) => item.caminho === turma.caminho);
              if (!turmaCompleta) {
                return Promise.reject(new Error("Turma não encontrada para atualizar o CSV."));
              }
              return editarTurma(turmaCompleta, {
                codigo: turmaCompleta.codigo,
                ano: turmaCompleta.ano,
                serie: turmaCompleta.serie ?? turmaCompleta.ciclo ?? turmaCompleta.codigo,
                sala: turmaCompleta.sala ?? "",
                periodo: turmaCompleta.periodo ?? PERIODOS_TURMA[0],
                ciclo: turmaCompleta.ciclo ?? "EM",
                alunos,
                substituir_alunos: true,
              });
            }}
          />
        )}
        {tela === "importar-elegiveis" && (
          <ImportarElegiveis onImportado={() => {
            invokeApp<TurmaResumo[]>("listar_turmas").then(setTurmas).catch(() => {});
            if (turmaSelecionada) {
              invokeApp<TurmaDetalhe>("carregar_turma", {
                caminho: turmaSelecionada.caminho,
                bimestre: bimestreSelecionado,
              }).then(setTurmaDetalhe).catch(() => {});
            }
          }} />
        )}
        {tela === "importar-diagnostico" && (
          <ImportarDiagnostico onImportado={() => {
            invokeApp<TurmaResumo[]>("listar_turmas").then(setTurmas).catch(() => {});
            if (turmaSelecionada) {
              invokeApp<TurmaDetalhe>("carregar_turma", {
                caminho: turmaSelecionada.caminho,
                bimestre: bimestreSelecionado,
              }).then(setTurmaDetalhe).catch(() => {});
            }
          }} />
        )}
        {tela === "importar-aluno-presente" && (
          <ImportarAlunoPresente onImportado={() => {
            registrarConclusao("aluno-presente");
            invokeApp<TurmaResumo[]>("listar_turmas").then(setTurmas).catch(() => {});
            if (turmaSelecionada) {
              invokeApp<TurmaDetalhe>("carregar_turma", {
                caminho: turmaSelecionada.caminho,
                bimestre: bimestreSelecionado,
              }).then(setTurmaDetalhe).catch(() => {});
            }
          }} />
        )}
        {tela === "importar-saresp" && (
          <ImportarSaresp onImportado={() => {
            invokeApp<TurmaResumo[]>("listar_turmas").then(setTurmas).catch(() => {});
            if (turmaSelecionada) {
              invokeApp<TurmaDetalhe>("carregar_turma", {
                caminho: turmaSelecionada.caminho,
                bimestre: bimestreSelecionado,
              }).then(setTurmaDetalhe).catch(() => {});
            }
          }} />
        )}
        {tela === "kanban" && (
          <QuadroKanban
            turmas={turmas}
            perfil={perfilSync}
            abrirTarefaId={tarefaParaAbrir}
            onTarefaAberta={() => setTarefaParaAbrir(null)}
          />
        )}
        {tela === "lembretes" && <TelaLembretes />}
        {tela === "quadro-magnetico" && <QuadroMagnetico />}
        {tela === "calendario" && <CalendarioGestao turmas={turmas} onOpenKanban={() => navegarPara("kanban")} />}
        {tela === "configuracoes" && <Configuracoes turmas={turmas} perfilSync={perfilSync} onPerfilSyncChange={atualizarPerfilSync} onAbrirAssistenteSync={() => setMostrarAssistenteSync(true)} onConfigSalva={aplicarConfigCarregada} secaoInicial={configSecaoInicial} onVerNovidades={novidades ? () => setMostrarNovidades(true) : undefined} onDadosAlterados={() => {
          invokeApp<TurmaResumo[]>("listar_turmas").then(setTurmas).catch(() => {});
        }} />}
        {tela === "relatorios" && (
          <RelatoriosMenu
            onAbrirRelatorioMotor={(definicaoId) => {
              setRelatorioMotorPreselecionado(definicaoId);
              navegarPara("relatorio-motor");
            }}
            onAbrirAtendimentos={() => navegarPara("relatorio-atendimentos")}
            onCriarRelatorio={() => {
              setDefinicaoParaEditar(undefined);
              setPedidoIaRelatorio(undefined);
              navegarPara("construtor-relatorio");
            }}
            onDescreverRelatorio={() => setAssistenteRelatorioAberto(true)}
            onAbrirRepositorio={() => navegarPara("repositorio-relatorios")}
            onEditarRelatorio={(definicaoId) => {
              invokeApp<ReportDefinition[]>("listar_definicoes_relatorio")
                .then((lista) => {
                  const encontrada = lista.find((definicao) => definicao.id === definicaoId);
                  setDefinicaoParaEditar(encontrada);
                  setPedidoIaRelatorio(undefined);
                  navegarPara("construtor-relatorio");
                })
                .catch(() => {});
            }}
          />
        )}
        {tela === "relatorios" && assistenteRelatorioAberto && (
          <AssistenteRelatorioIa
            series={Array.from(new Set(turmas.map((turma) => turma.serie).filter((serie): serie is string => !!serie))).sort()}
            onGerado={(definicao, pedido) => {
              setAssistenteRelatorioAberto(false);
              setDefinicaoParaEditar(definicao);
              setPedidoIaRelatorio(pedido);
              navegarPara("construtor-relatorio");
            }}
            onAbrirConfiguracoes={() => {
              setAssistenteRelatorioAberto(false);
              setConfigSecaoInicial("assistente");
              navegarPara("configuracoes");
            }}
            onFechar={() => setAssistenteRelatorioAberto(false)}
          />
        )}
        {tela === "relatorio-atendimentos" && <RelatorioAtendimentos onVoltar={() => navegarPara("relatorios")} />}
        {tela === "repositorio-relatorios" && <RepositorioRelatorios onVoltar={() => navegarPara("relatorios")} />}
        {tela === "relatorio-motor" && (
          <MotorRelatorios definicaoIdInicial={relatorioMotorPreselecionado} onVoltar={() => navegarPara("relatorios")} />
        )}
        {tela === "construtor-relatorio" && (
          <ConstrutorRelatorio
            definicaoInicial={definicaoParaEditar}
            pedidoIa={pedidoIaRelatorio}
            turmas={turmas.map((turma) => ({ codigo: turma.codigo, serie: turma.serie }))}
            onVoltar={() => navegarPara("relatorios")}
            onSalvo={() => navegarPara("relatorios")}
          />
        )}
        {tela === "pei" && <TelaPEI turmas={turmas} onTurmasAlteradas={recarregarDadosTurmas} />}
        {tela === "planejamento" && <TelaPlanejamento turmas={turmas} />}
      </section>
      {buscaGlobalAberta && (
        <BuscaGlobal
          turmas={turmas}
          onFechar={() => setBuscaGlobalAberta(false)}
          onAbrirTurma={(turma) => {
            setNomeAlunoParaAbrir(null);
            setTurmaSelecionada(turma);
            navegarPara("gestao-turma");
            setBuscaGlobalAberta(false);
          }}
          onAbrirAluno={(turma, nome) => {
            setNomeAlunoParaAbrir(nome);
            setTurmaSelecionada(turma);
            navegarPara("gestao-turma");
            setBuscaGlobalAberta(false);
          }}
          onNavegar={(tela) => {
            navegarPara(tela as Tela);
            setBuscaGlobalAberta(false);
          }}
          onAbrirConselho={(turma) => {
            setTurmaSelecionada(turma);
            navegarPara("conselhos");
            setBuscaGlobalAberta(false);
          }}
        />
      )}
      {atualizacao && (
        <div className="modal-backdrop">
          <section className="update-modal">
            <h2>Nova versão disponível</h2>
            <p>Versão disponível: {atualizacao.version}.</p>
            {statusAtualizacao && <p>{statusAtualizacao}</p>}
            <div className="modal-actions">
              <button onClick={() => {
                setAtualizacao(null);
                setStatusAtualizacao("");
              }}>Depois</button>
              <button
                className="primary-action"
                onClick={instalarAtualizacaoDisponivel}
              >
                Atualizar e reiniciar
              </button>
            </div>
          </section>
        </div>
      )}
      {mostrarNovidades && novidades && (
        <NovidadesWizard
          versao={appInfo?.version ?? null}
          dados={novidades}
          onFechar={fecharNovidades}
          onNavegar={(destino) => {
            fecharNovidades();
            navegarPara(destino as Tela);
          }}
        />
      )}
      {!mostrarNovidades && mostrarAssistenteSync && (
        <AssistenteConfiguracaoInicial
          perfil={perfilSync}
          turmasCount={turmas.length}
          onCriarTurma={criarTurma}
          onAbrirTelaTurmas={() => {
            atualizarPerfilSync({ ...perfilSync, onboarding: "dismissed" });
            setMostrarAssistenteSync(false);
            navegarPara("turmas");
          }}
          onConcluir={(perfil) => {
            atualizarPerfilSync(perfil);
            setMostrarAssistenteSync(false);
          }}
          onDispensar={() => {
            atualizarPerfilSync({ ...perfilSync, syncEnabled: false, onboarding: "dismissed" });
            setMostrarAssistenteSync(false);
          }}
        />
      )}
    </main>
  );
}

function computeSyncLabel(lastSyncTime: number): string {
  const mins = Math.floor((Date.now() - lastSyncTime) / 60_000);
  if (mins < 1) return "agora mesmo";
  if (mins === 1) return "há 1 min";
  return `há ${mins} min`;
}

function useSyncLabel(lastSyncTime: number): string {
  const [label, setLabel] = useState(() => computeSyncLabel(lastSyncTime));

  useEffect(() => {
    setLabel(computeSyncLabel(lastSyncTime));
    const timer = setInterval(() => setLabel(computeSyncLabel(lastSyncTime)), 30_000);
    return () => clearInterval(timer);
  }, [lastSyncTime]);

  return label;
}

function SyncIndicator({ lastSyncTime }: { lastSyncTime: number }) {
  const label = useSyncLabel(lastSyncTime);
  return (
    <div className="sync-indicator">
      <span className="sync-dot-wrapper">
        <span className="sync-ring" />
        <span className="sync-dot" />
      </span>
      <small>{`Sincronizado · ${label}`}</small>
    </div>
  );
}

function NavButton({
  icon,
  label,
  active,
  onClick,
  badge,
}: {
  icon: ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
  badge?: number;
}) {
  return (
    <button className={`nav-item ${active ? "active" : ""}`} onClick={onClick}>
      {icon}
      {label}
      {badge != null && badge > 0 && <span className="nav-item-badge">{badge}</span>}
    </button>
  );
}
