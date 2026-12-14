// Relatórios embutidos: os relatórios de hoje (Top 60, Educação Física, ...)
// reescritos como ReportDefinition sobre o motor genérico — a prova de que o
// motor cobre casos reais antes de investir no construtor visual. Não podem
// ser apagados pelo usuário (embutido: true), só duplicados para customizar.

use super::definicao::{
    AgrupamentoRelatorio, Alinhamento, Combinador, ColunaRelatorio, DefinicaoParametro, FiltroCondicao, FiltroTurmas,
    FonteLinhas, FormatoSaida, GrupoFiltros, Operador, OrdenacaoRelatorio, ReportDefinition, SecaoRelatorio,
    TipoParametro,
};
use super::expressoes::{ExpressaoNo, FuncaoExpressao, OperadorComparacao, OperadorLogico, ValorExpressao};

fn campo(id: &str) -> ExpressaoNo {
    ExpressaoNo::Campo {
        campo_id: id.to_string(),
        parametro: None,
    }
}

fn item_atual(chave: &str) -> ExpressaoNo {
    ExpressaoNo::ItemAtual { chave: chave.to_string() }
}

fn parametro(id: &str) -> ExpressaoNo {
    ExpressaoNo::Parametro { id: id.to_string() }
}

fn literal_texto(texto: &str) -> ExpressaoNo {
    ExpressaoNo::Literal {
        valor: ValorExpressao::Texto(texto.to_string()),
    }
}

fn literal_numero(numero: f64) -> ExpressaoNo {
    ExpressaoNo::Literal {
        valor: ValorExpressao::Numero(numero),
    }
}

fn igual_a(expressao: ExpressaoNo, texto: &str) -> ExpressaoNo {
    ExpressaoNo::Comparacao {
        operador: OperadorComparacao::Igual,
        esquerda: Box::new(expressao),
        direita: Box::new(literal_texto(texto)),
    }
}

fn coluna(id: &str, rotulo: &str, expressao: ExpressaoNo, largura: Option<i32>, alinhamento: Alinhamento) -> ColunaRelatorio {
    ColunaRelatorio {
        id: id.to_string(),
        rotulo: rotulo.to_string(),
        expressao,
        largura,
        alinhamento,
        oculta: false,
    }
}

/// Coluna só para ordenar; vai no fim da lista (ver ColunaRelatorio::oculta).
fn coluna_oculta(id: &str, expressao: ExpressaoNo) -> ColunaRelatorio {
    ColunaRelatorio {
        oculta: true,
        ..coluna(id, id, expressao, None, Alinhamento::Centro)
    }
}

fn ordenacao(coluna_id: &str) -> OrdenacaoRelatorio {
    OrdenacaoRelatorio {
        coluna_id: coluna_id.to_string(),
        decrescente: false,
    }
}

/// A maioria dos relatórios tem 1 seção só, sem título (o comportamento
/// "de sempre": uma tabela, agrupada ou não). Esse helper monta esse caso
/// comum a partir dos 4 blocos que toda ReportDefinition de hoje já tinha.
fn secao_unica(
    filtros: GrupoFiltros,
    colunas: Vec<ColunaRelatorio>,
    ordenacao: Vec<OrdenacaoRelatorio>,
    agrupamento: AgrupamentoRelatorio,
) -> Vec<SecaoRelatorio> {
    vec![SecaoRelatorio {
        titulo: None,
        fonte_linhas: FonteLinhas::PorAluno,
        filtros,
        colunas,
        ordenacao,
        agrupamento,
    }]
}

/// SE período == "MANHA" ENTÃO "Manhã" SENÃO SE período == "TARDE" ENTÃO
/// "Tarde" SENÃO "Noite" — só pra exibir os blocos do Top 60 com rótulo
/// bonito em vez do código bruto da turma.
fn expressao_rotulo_periodo() -> ExpressaoNo {
    ExpressaoNo::Se {
        condicao: Box::new(igual_a(campo("turma_periodo"), "MANHA")),
        entao: Box::new(literal_texto("Manhã")),
        senao: Box::new(ExpressaoNo::Se {
            condicao: Box::new(igual_a(campo("turma_periodo"), "TARDE")),
            entao: Box::new(literal_texto("Tarde")),
            senao: Box::new(literal_texto("Noite")),
        }),
    }
}

pub(crate) fn definicao_top60() -> ReportDefinition {
    ReportDefinition {
        id: "top60".to_string(),
        nome: "Top Alunos".to_string(),
        descricao:
            "Os melhores alunos de cada período (Manhã/Tarde/Noite) do bimestre, por média global — \
             quantidade por período ajustável abaixo (60 por padrão). Critérios de desempate: maior \
             frequência anual acumulada, depois menor número de médias vermelhas. Turmas de período \
             Integral não entram."
                .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas {
            periodos: vec!["MANHA".to_string(), "TARDE".to_string(), "NOITE".to_string()],
            ..Default::default()
        },
        parametros: vec![DefinicaoParametro {
            id: "quantidade_top".to_string(),
            rotulo: "Quantos alunos por período (Top N)".to_string(),
            tipo: TipoParametro::Numero,
            valor_padrao: ValorExpressao::Numero(60.0),
            opcoes: Vec::new(),
        }],
        secoes: secao_unica(
            GrupoFiltros {
                combinador: Combinador::E,
                condicoes: vec![FiltroCondicao {
                    campo: campo("media_bimestre"),
                    operador: Operador::NaoVazio,
                    valor: None,
                }],
            },
            vec![
                coluna("numero", "Nº", campo("aluno_numero_chamada"), Some(520), Alinhamento::Centro),
                coluna("nome", "Aluno", campo("aluno_nome"), Some(2700), Alinhamento::Esquerda),
                coluna("turma", "Turma", campo("turma_rotulo"), Some(1200), Alinhamento::Centro),
                coluna("media", "Média global", campo("media_bimestre"), Some(1300), Alinhamento::Centro),
                coluna("frequencia", "Frequência", campo("frequencia_percentual"), Some(1200), Alinhamento::Centro),
                coluna(
                    "vermelhas",
                    "Médias vermelhas",
                    campo("contagem_disciplinas_abaixo_media"),
                    Some(1560),
                    Alinhamento::Centro,
                ),
            ],
            vec![
                OrdenacaoRelatorio {
                    coluna_id: "media".to_string(),
                    decrescente: true,
                },
                OrdenacaoRelatorio {
                    coluna_id: "frequencia".to_string(),
                    decrescente: true,
                },
                ordenacao("vermelhas"),
            ],
            AgrupamentoRelatorio {
                campo: Some(expressao_rotulo_periodo()),
                limite_por_grupo: Some(60),
                limite_parametro: Some("quantidade_top".to_string()),
                ordem_grupos: Some(vec!["Manhã".to_string(), "Tarde".to_string(), "Noite".to_string()]),
            },
        ),
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

/// Critério "excesso de faltas": frequência anual acumulada abaixo de 75%.
fn cond_excesso_faltas() -> ExpressaoNo {
    ExpressaoNo::Comparacao {
        operador: OperadorComparacao::Menor,
        esquerda: Box::new(campo("frequencia_percentual")),
        direita: Box::new(literal_numero(75.0)),
    }
}

/// Critério "crítico por notas": média global do bimestre (arredondada,
/// meio-para-cima) abaixo da nota mínima configurada — os dois lados são
/// campos dinâmicos, não um limiar fixo.
fn cond_critico_por_notas() -> ExpressaoNo {
    ExpressaoNo::Comparacao {
        operador: OperadorComparacao::Menor,
        esquerda: Box::new(campo("media_bimestre_arredondada")),
        direita: Box::new(campo("nota_minima_configurada")),
    }
}

fn expressao_motivo_critico() -> ExpressaoNo {
    ExpressaoNo::Se {
        condicao: Box::new(ExpressaoNo::Logica {
            operador: OperadorLogico::E,
            valores: vec![cond_excesso_faltas(), cond_critico_por_notas()],
        }),
        entao: Box::new(literal_texto("Excesso de faltas e de disciplinas com notas baixas")),
        senao: Box::new(ExpressaoNo::Se {
            condicao: Box::new(cond_excesso_faltas()),
            entao: Box::new(literal_texto("Excesso de faltas")),
            senao: Box::new(ExpressaoNo::Se {
                condicao: Box::new(cond_critico_por_notas()),
                entao: Box::new(literal_texto("Excesso de disciplinas com notas baixas")),
                senao: Box::new(literal_texto("-")),
            }),
        }),
    }
}

pub(crate) fn definicao_alunos_criticos() -> ReportDefinition {
    ReportDefinition {
        id: "alunos_criticos".to_string(),
        nome: "Relatório de Alunos Críticos".to_string(),
        descricao: "Alunos com frequência anual abaixo de 75% ou média global do bimestre abaixo da nota mínima configurada."
            .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas::default(),
        parametros: vec![],
        secoes: secao_unica(
            GrupoFiltros {
                combinador: Combinador::Ou,
                condicoes: vec![
                    FiltroCondicao {
                        campo: campo("frequencia_percentual"),
                        operador: Operador::Menor,
                        valor: Some(literal_numero(75.0)),
                    },
                    FiltroCondicao {
                        campo: campo("media_bimestre_arredondada"),
                        operador: Operador::Menor,
                        valor: Some(campo("nota_minima_configurada")),
                    },
                ],
            },
            vec![
                coluna("numero", "Nº", campo("aluno_numero_chamada"), Some(420), Alinhamento::Centro),
                coluna("nome", "Aluno", campo("aluno_nome"), Some(2500), Alinhamento::Esquerda),
                coluna("ra", "RA", campo("aluno_matricula"), Some(1250), Alinhamento::Centro),
                coluna("frequencia", "Freq.", campo("frequencia_percentual"), Some(780), Alinhamento::Centro),
                coluna("motivo", "Motivo", expressao_motivo_critico(), Some(2100), Alinhamento::Esquerda),
                coluna(
                    "disciplinas_baixas",
                    "Disciplinas abaixo",
                    campo("disciplinas_abaixo_media"),
                    Some(4050),
                    Alinhamento::Esquerda,
                ),
            ],
            vec![ordenacao("numero"), ordenacao("nome")],
            AgrupamentoRelatorio {
                campo: Some(campo("turma_rotulo")),
                limite_por_grupo: None,
                limite_parametro: None,
                ordem_grupos: None,
            },
        ),
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

/// Colunas comuns às duas seções de Alterações de Notas — cada linha é um
/// aluno × uma disciplina alterada no conselho (fan-out sobre a coleção
/// `disciplinas_ajustadas_bimestre`, ver colecoes.rs).
fn colunas_alteracoes_notas() -> Vec<ColunaRelatorio> {
    vec![
        coluna("numero", "Nº", campo("aluno_numero_chamada"), Some(420), Alinhamento::Centro),
        coluna("nome", "Aluno", campo("aluno_nome"), Some(2200), Alinhamento::Esquerda),
        coluna("ra", "RA", campo("aluno_matricula"), Some(1250), Alinhamento::Centro),
        coluna("disciplina", "Disciplina", item_atual("disciplina_rotulo"), Some(1800), Alinhamento::Esquerda),
        coluna("media_original", "Média Original", item_atual("media_original"), Some(1300), Alinhamento::Centro),
        coluna("media_conselho", "Média Conselho", item_atual("media_conselho"), Some(1300), Alinhamento::Centro),
        coluna("media_mapao", "Média Mapão", item_atual("media_mapao"), Some(1300), Alinhamento::Centro),
        coluna("situacao", "Situação", item_atual("situacao"), Some(2400), Alinhamento::Esquerda),
    ]
}

fn secao_alteracoes_notas(titulo: &str, operador_situacao: Operador) -> SecaoRelatorio {
    SecaoRelatorio {
        titulo: Some(titulo.to_string()),
        fonte_linhas: FonteLinhas::PorAlunoEItem {
            colecao: "disciplinas_ajustadas_bimestre".to_string(),
        },
        filtros: GrupoFiltros {
            combinador: Combinador::E,
            condicoes: vec![FiltroCondicao {
                campo: item_atual("situacao"),
                operador: operador_situacao,
                valor: Some(literal_texto("Confirmada no mapão")),
            }],
        },
        colunas: colunas_alteracoes_notas(),
        ordenacao: vec![ordenacao("numero"), ordenacao("nome"), ordenacao("disciplina")],
        agrupamento: AgrupamentoRelatorio {
            campo: Some(campo("turma_rotulo")),
            limite_por_grupo: None,
            limite_parametro: None,
            ordem_grupos: None,
        },
    }
}

pub(crate) fn definicao_alteracoes_notas() -> ReportDefinition {
    ReportDefinition {
        id: "alteracoes_notas".to_string(),
        nome: "Alterações de Notas Pós-Conselho".to_string(),
        descricao: "Compara, disciplina por disciplina, as notas decididas no conselho com o último mapão importado."
            .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas::default(),
        parametros: vec![],
        secoes: vec![
            secao_alteracoes_notas("Pendentes (mapão ainda não confirma o conselho)", Operador::Diferente),
            secao_alteracoes_notas("Confirmadas no mapão", Operador::Igual),
        ],
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

/// "1º semestre..." se a sugestão repõe o 1º/2º bimestre, senão "2º
/// semestre..." — mesmo corte usado pelo relatório original pra separar as
/// duas provas de recuperação do ano.
fn expressao_rotulo_semestre_recuperacao() -> ExpressaoNo {
    ExpressaoNo::Se {
        condicao: Box::new(ExpressaoNo::Logica {
            operador: OperadorLogico::Ou,
            valores: vec![igual_a(item_atual("bimestre_repor"), "1"), igual_a(item_atual("bimestre_repor"), "2")],
        }),
        entao: Box::new(literal_texto("1º semestre (substitui 1º ou 2º bimestre)")),
        senao: Box::new(literal_texto("2º semestre (substitui 3º ou 4º bimestre)")),
    }
}

/// Chave de agrupamento das sugestões: turma × semestre × disciplina — uma
/// tabela por disciplina (como no relatório original), não uma lista só por
/// turma. A ordenação alfabética da chave concatenada já cai na ordem certa
/// (turma, depois semestre — "1º" vem antes de "2º" —, depois disciplina)
/// sem precisar de `ordem_grupos` explícito.
fn expressao_grupo_sugestao_recuperacao() -> ExpressaoNo {
    ExpressaoNo::Funcao {
        nome: FuncaoExpressao::Concatenar,
        argumentos: vec![
            campo("turma_rotulo"),
            literal_texto(" — "),
            expressao_rotulo_semestre_recuperacao(),
            literal_texto(" — Disciplina: "),
            item_atual("disciplina_rotulo"),
        ],
    }
}

pub(crate) fn definicao_elegiveis_recuperacao() -> ReportDefinition {
    let secao_elegiveis = SecaoRelatorio {
        titulo: Some("Alunos Elegíveis".to_string()),
        fonte_linhas: FonteLinhas::PorAluno,
        filtros: GrupoFiltros {
            combinador: Combinador::E,
            condicoes: vec![FiltroCondicao {
                campo: campo("recuperacao_percentual_vermelhas"),
                operador: Operador::MaiorIgual,
                valor: Some(parametro("limiar_percentual")),
            }],
        },
        colunas: vec![
            coluna("numero", "Nº", campo("aluno_numero_chamada"), Some(420), Alinhamento::Centro),
            coluna("nome", "Aluno", campo("aluno_nome"), Some(2500), Alinhamento::Esquerda),
            coluna("ra", "RA", campo("aluno_matricula"), Some(1250), Alinhamento::Centro),
            coluna("total_notas", "Total de notas", campo("recuperacao_total_notas"), Some(1100), Alinhamento::Centro),
            coluna(
                "vermelhas",
                "Notas vermelhas",
                campo("recuperacao_notas_vermelhas"),
                Some(1100),
                Alinhamento::Centro,
            ),
            coluna(
                "percentual",
                "% vermelhas",
                campo("recuperacao_percentual_vermelhas"),
                Some(1100),
                Alinhamento::Centro,
            ),
            coluna(
                "disciplinas_vermelhas",
                "Disciplinas vermelhas",
                campo("recuperacao_disciplinas_vermelhas"),
                Some(3500),
                Alinhamento::Esquerda,
            ),
        ],
        ordenacao: vec![ordenacao("numero"), ordenacao("nome")],
        agrupamento: AgrupamentoRelatorio {
            campo: Some(campo("turma_rotulo")),
            limite_por_grupo: None,
            limite_parametro: None,
            ordem_grupos: None,
        },
    };

    let secao_sugestoes = SecaoRelatorio {
        titulo: Some("Sugestões de Substituição de Nota".to_string()),
        fonte_linhas: FonteLinhas::PorAlunoEItem {
            colecao: "sugestoes_substituicao_recuperacao".to_string(),
        },
        filtros: GrupoFiltros::default(),
        colunas: vec![
            coluna("numero", "Nº", campo("aluno_numero_chamada"), Some(420), Alinhamento::Centro),
            coluna("nome", "Aluno", campo("aluno_nome"), Some(2200), Alinhamento::Esquerda),
            coluna("ra", "RA", campo("aluno_matricula"), Some(1250), Alinhamento::Centro),
            coluna("disciplina", "Disciplina", item_atual("disciplina_rotulo"), Some(1800), Alinhamento::Esquerda),
            coluna("bimestre_repor", "Bimestre a repor", item_atual("bimestre_repor"), Some(1300), Alinhamento::Centro),
            coluna("nota_repor", "Nota a repor", item_atual("nota_repor"), Some(1100), Alinhamento::Centro),
            coluna("bimestre_outro", "Outro bimestre", item_atual("bimestre_outro"), Some(1300), Alinhamento::Centro),
            coluna("nota_outro", "Nota do outro", item_atual("nota_outro"), Some(1100), Alinhamento::Centro),
        ],
        ordenacao: vec![ordenacao("numero"), ordenacao("nome")],
        agrupamento: AgrupamentoRelatorio {
            campo: Some(expressao_grupo_sugestao_recuperacao()),
            limite_por_grupo: None,
            limite_parametro: None,
            ordem_grupos: None,
        },
    };

    ReportDefinition {
        id: "elegiveis_recuperacao".to_string(),
        nome: "Elegíveis à Prova de Recuperação".to_string(),
        descricao: "Alunos com X% ou mais de notas vermelhas (limiar ajustável abaixo) somando todos os bimestres, \
                     e a sugestão de qual nota a prova de recuperação substitui em cada disciplina."
            .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas::default(),
        parametros: vec![DefinicaoParametro {
            id: "limiar_percentual".to_string(),
            rotulo: "Limiar de notas vermelhas para elegibilidade (%)".to_string(),
            tipo: TipoParametro::Numero,
            valor_padrao: ValorExpressao::Numero(50.0),
            opcoes: Vec::new(),
        }],
        secoes: vec![secao_elegiveis, secao_sugestoes],
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

pub(crate) fn definicao_pendencia_lancamento() -> ReportDefinition {
    ReportDefinition {
        id: "pendencia_lancamento".to_string(),
        nome: "Pendência de Lançamento de Notas".to_string(),
        descricao: "Por turma, disciplina e bimestre: quantos alunos ativos ainda não têm nota lançada no mapão."
            .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas::default(),
        parametros: vec![],
        secoes: vec![SecaoRelatorio {
            titulo: None,
            fonte_linhas: FonteLinhas::PorTurmaDisciplina,
            filtros: GrupoFiltros {
                combinador: Combinador::E,
                condicoes: vec![FiltroCondicao {
                    campo: campo("faltam_lancar_disciplina"),
                    operador: Operador::Maior,
                    valor: Some(literal_numero(0.0)),
                }],
            },
            colunas: vec![
                coluna("bimestre", "Bimestre", campo("bimestre_linha"), Some(900), Alinhamento::Centro),
                coluna("disciplina", "Disciplina", campo("disciplina_contexto"), Some(2600), Alinhamento::Esquerda),
                coluna("total", "Alunos ativos", campo("total_ativos_disciplina"), Some(1300), Alinhamento::Centro),
                coluna("lancadas", "Notas lançadas", campo("notas_lancadas_disciplina"), Some(1300), Alinhamento::Centro),
                coluna("faltam", "Faltam lançar", campo("faltam_lancar_disciplina"), Some(1300), Alinhamento::Centro),
            ],
            ordenacao: vec![ordenacao("bimestre"), ordenacao("disciplina")],
            agrupamento: AgrupamentoRelatorio {
                campo: Some(campo("turma_codigo")),
                limite_por_grupo: None,
                limite_parametro: None,
                ordem_grupos: None,
            },
        }],
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

/// Lista da planilha de análise da AvD: alunos que somam pontos suficientes
/// nos critérios de recomposição (ver prioridade.rs). Todos os cortes são
/// parâmetros, escolhidos na hora de gerar.
pub(crate) fn definicao_alunos_prioritarios() -> ReportDefinition {
    use super::prioridade::*;
    let parametro_texto = |id: &str, rotulo: &str, padrao: &str, opcoes: &[&str]| DefinicaoParametro {
        id: id.to_string(),
        rotulo: rotulo.to_string(),
        tipo: TipoParametro::Texto,
        valor_padrao: ValorExpressao::Texto(padrao.to_string()),
        opcoes: opcoes.iter().map(|opcao| opcao.to_string()).collect(),
    };
    let parametro_numero = |id: &str, rotulo: &str, padrao: f64| DefinicaoParametro {
        id: id.to_string(),
        rotulo: rotulo.to_string(),
        tipo: TipoParametro::Numero,
        valor_padrao: ValorExpressao::Numero(padrao),
        opcoes: Vec::new(),
    };
    ReportDefinition {
        id: "alunos_prioritarios".to_string(),
        nome: "Alunos prioritários (AvD)".to_string(),
        descricao: "Alunos prioritários para a recomposição, como na planilha de análise da AvD. Cada critério \
             atendido soma pontos: 2ª AvD 1,5; 1ª AvD, frequência (Aluno Presente), média da Prova Paulista e \
             SARESP 1 cada. Prioritário é quem chega ao corte de pontos. Ordem: mais pontos primeiro; no \
             empate, menor aprendizagem equivalente. Prova Paulista e SARESP estão de 0 a 10 (5 = 50% de \
             acertos). A lista é ponto de partida para a conversa com os professores, não um veredito."
            .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas::default(),
        parametros: vec![
            parametro_texto(PARAM_COMPONENTE, "Componente", PADRAO_COMPONENTE, &COMPONENTES_AVD),
            parametro_texto(PARAM_NIVEL_AVD, "Nível da AvD", PADRAO_NIVEL_AVD, &OPCOES_NIVEL_AVD),
            parametro_numero(PARAM_FREQUENCIA, "Frequência abaixo de (%)", PADRAO_FREQUENCIA),
            parametro_numero(PARAM_PROVA_PAULISTA, "Prova Paulista: média abaixo de (0 a 10)", PADRAO_PROVA_PAULISTA),
            parametro_numero(PARAM_SARESP, "SARESP: nota abaixo de (0 a 10)", PADRAO_SARESP),
            parametro_numero(PARAM_PONTOS, "Pontos para ser prioritário", PADRAO_PONTOS),
        ],
        secoes: secao_unica(
            GrupoFiltros {
                combinador: Combinador::E,
                condicoes: vec![FiltroCondicao {
                    campo: campo("prioritario"),
                    operador: Operador::Igual,
                    valor: Some(literal_texto("Sim")),
                }],
            },
            vec![
                coluna("nome", "Aluno", campo("aluno_nome"), Some(2600), Alinhamento::Esquerda),
                coluna("turma", "Turma", campo("turma_rotulo"), Some(1100), Alinhamento::Centro),
                coluna("avd1", "1ª AvD", campo("avd1_nivel"), Some(1700), Alinhamento::Centro),
                coluna("avd2", "2ª AvD", campo("avd2_nivel"), Some(1700), Alinhamento::Centro),
                coluna("frequencia", "Frequência", campo("frequencia_percentual"), Some(1000), Alinhamento::Centro),
                coluna("prova", "Prova Paulista", campo("prova_paulista_media_componente"), Some(1000), Alinhamento::Centro),
                coluna("saresp", "SARESP", campo("saresp_componente"), Some(900), Alinhamento::Centro),
                coluna("pontos", "Pontos", campo("prioridade_pontos"), Some(800), Alinhamento::Centro),
                coluna("criterios", "Critérios", campo("prioridade_criterios"), Some(2200), Alinhamento::Esquerda),
                coluna_oculta("ano_equivalente", campo("avd_ano_equivalente")),
            ],
            vec![
                OrdenacaoRelatorio {
                    coluna_id: "pontos".to_string(),
                    decrescente: true,
                },
                ordenacao("ano_equivalente"),
            ],
            AgrupamentoRelatorio::default(),
        ),
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

/// Alunos de um ou mais níveis da AvD (avaliação mais recente), um bloco
/// por nível do mais baixo ao mais alto. Componente e níveis são escolhidos
/// na hora de gerar.
pub(crate) fn definicao_alunos_por_nivel_avd() -> ReportDefinition {
    use super::prioridade::{
        COMPONENTES_AVD, NIVEIS_AVD, OPCOES_NIVEIS_FILTRO, PADRAO_COMPONENTE, PADRAO_NIVEIS_FILTRO, PARAM_COMPONENTE,
        PARAM_NIVEIS_FILTRO,
    };
    ReportDefinition {
        id: "alunos_por_nivel_avd".to_string(),
        nome: "Alunos por nível da AvD".to_string(),
        descricao: "Lista os alunos pelo nível na Avaliação Diagnóstica mais recente (Abaixo do Básico, Básico, \
             Adequado ou Avançado), um bloco por nível. Escolha o componente e os níveis na hora de gerar: \
             por exemplo \"Abaixo do Básico, Básico\" ou \"Todos\". Alunos sem AvD importada ficam de fora."
            .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas::default(),
        parametros: vec![
            DefinicaoParametro {
                id: PARAM_COMPONENTE.to_string(),
                rotulo: "Componente".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto(PADRAO_COMPONENTE.to_string()),
                opcoes: COMPONENTES_AVD.iter().map(|opcao| opcao.to_string()).collect(),
            },
            DefinicaoParametro {
                id: PARAM_NIVEIS_FILTRO.to_string(),
                rotulo: "Níveis".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto(PADRAO_NIVEIS_FILTRO.to_string()),
                opcoes: OPCOES_NIVEIS_FILTRO.iter().map(|opcao| opcao.to_string()).collect(),
            },
        ],
        secoes: vec![SecaoRelatorio {
            titulo: None,
            fonte_linhas: FonteLinhas::PorAluno,
            filtros: GrupoFiltros {
                combinador: Combinador::E,
                condicoes: vec![FiltroCondicao {
                    campo: campo("avd_nivel_escolhido"),
                    operador: Operador::Igual,
                    valor: Some(literal_texto("Sim")),
                }],
            },
            colunas: vec![
                coluna("nome", "Aluno", campo("aluno_nome"), Some(3000), Alinhamento::Esquerda),
                coluna("turma", "Turma", campo("turma_rotulo"), Some(1200), Alinhamento::Centro),
                coluna("avd1", "1ª AvD", campo("avd1_nivel"), Some(1900), Alinhamento::Centro),
                coluna("avd2", "2ª AvD", campo("avd2_nivel"), Some(1900), Alinhamento::Centro),
            ],
            ordenacao: vec![ordenacao("turma"), ordenacao("nome")],
            agrupamento: AgrupamentoRelatorio {
                campo: Some(campo("avd_nivel")),
                limite_por_grupo: None,
                limite_parametro: None,
                ordem_grupos: Some(NIVEIS_AVD.iter().map(|nivel| nivel.to_string()).collect()),
            },
        }],
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

/// Retidos/aprovados do pré-conselho: os alunos que a tela do pré-conselho
/// marcou como "Caso de reprovação" (Retido) ou "Caso de aprovação"
/// (Aprovado) no bimestre, de todas as turmas, separados por turma, ciclo ou
/// período, com filtro opcional de um ciclo ou de um período.
pub(crate) fn definicao_pre_conselho_indicacoes() -> ReportDefinition {
    let separar_por = |valor: &str| igual_a(parametro("separar_por"), valor);
    ReportDefinition {
        id: "pre_conselho_indicacoes".to_string(),
        nome: "Retidos e Aprovados do Pré-Conselho".to_string(),
        descricao: "Lista os alunos indicados no pré-conselho do bimestre como Retido (caso de reprovação) ou \
             Aprovado (caso de aprovação). Separe por turma, por ciclo (Ensino Fundamental / Ensino Médio) ou \
             por período (manhã, tarde, noite) e, se quiser, mostre um ciclo ou um período só. Turma sem ciclo \
             cadastrado é classificada pela série."
            .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas::default(),
        parametros: vec![
            DefinicaoParametro {
                id: "indicacao".to_string(),
                rotulo: "Indicação do pré-conselho".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto("Retido".to_string()),
                opcoes: vec!["Retido".to_string(), "Aprovado".to_string()],
            },
            DefinicaoParametro {
                id: "separar_por".to_string(),
                rotulo: "Separar por".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto("Turma".to_string()),
                opcoes: vec!["Turma".to_string(), "Ciclo".to_string(), "Período".to_string()],
            },
            // Sem opções fixas e usados em filtro "igual a": a lista vem das
            // turmas e ganha "Todos" (valor vazio, que desliga o filtro).
            DefinicaoParametro {
                id: "ciclo".to_string(),
                rotulo: "Ciclo".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto(String::new()),
                opcoes: Vec::new(),
            },
            DefinicaoParametro {
                id: "periodo".to_string(),
                rotulo: "Período".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto(String::new()),
                opcoes: Vec::new(),
            },
        ],
        secoes: vec![SecaoRelatorio {
            titulo: None,
            fonte_linhas: FonteLinhas::PorAluno,
            filtros: GrupoFiltros {
                combinador: Combinador::E,
                condicoes: vec![
                    FiltroCondicao {
                        campo: campo("pre_conselho_indicacao"),
                        operador: Operador::Igual,
                        valor: Some(parametro("indicacao")),
                    },
                    FiltroCondicao {
                        campo: campo("turma_ciclo"),
                        operador: Operador::Igual,
                        valor: Some(parametro("ciclo")),
                    },
                    FiltroCondicao {
                        campo: campo("turma_periodo_rotulo"),
                        operador: Operador::Igual,
                        valor: Some(parametro("periodo")),
                    },
                ],
            },
            colunas: vec![
                coluna("turma", "Turma", campo("turma_rotulo"), Some(900), Alinhamento::Centro),
                coluna("numero", "Nº", campo("aluno_numero_chamada"), Some(450), Alinhamento::Centro),
                coluna("nome", "Aluno", campo("aluno_nome"), Some(2100), Alinhamento::Esquerda),
                coluna("ra", "RA", campo("aluno_matricula"), Some(1100), Alinhamento::Centro),
                coluna("indicacao", "Indicação", campo("pre_conselho_indicacao"), Some(950), Alinhamento::Centro),
                coluna("media", "Média global", campo("media_bimestre"), Some(800), Alinhamento::Centro),
                coluna("frequencia", "Frequência", campo("frequencia_percentual"), Some(850), Alinhamento::Centro),
                coluna(
                    "abaixo",
                    "Abaixo da média no bimestre",
                    campo("disciplinas_abaixo_media"),
                    Some(1800),
                    Alinhamento::Esquerda,
                ),
                coluna("observacao", "Observação", campo("pre_conselho_observacao"), Some(1150), Alinhamento::Esquerda),
            ],
            ordenacao: vec![ordenacao("turma"), ordenacao("numero"), ordenacao("nome")],
            agrupamento: AgrupamentoRelatorio {
                campo: Some(ExpressaoNo::Se {
                    condicao: Box::new(separar_por("Ciclo")),
                    entao: Box::new(campo("turma_ciclo")),
                    senao: Box::new(ExpressaoNo::Se {
                        condicao: Box::new(separar_por("Período")),
                        entao: Box::new(campo("turma_periodo_rotulo")),
                        senao: Box::new(campo("turma_rotulo")),
                    }),
                }),
                limite_por_grupo: None,
                limite_parametro: None,
                ordem_grupos: Some(
                    ["Ensino Fundamental", "Ensino Médio", "Manhã", "Tarde", "Noite", "Integral"]
                        .iter()
                        .map(|grupo| grupo.to_string())
                        .collect(),
                ),
            },
        }],
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

/// Resultado final do conselho final (4º bimestre + 5º conceito): Aprovado,
/// Aprovado pelo Conselho, Aprovado Parcialmente ou Retido, já com a decisão
/// da coordenação na tela de confirmação, de todas as turmas. Mesmo formato
/// do relatório do pré-conselho (separar por turma/ciclo/período).
pub(crate) fn definicao_conselho_final_resultado() -> ReportDefinition {
    let separar_por = |valor: &str| igual_a(parametro("separar_por"), valor);
    ReportDefinition {
        id: "conselho_final_resultado".to_string(),
        nome: "Resultado Final do Conselho (Aprovados e Retidos)".to_string(),
        descricao: "Lista o resultado final de cada aluno no conselho final: Aprovado, Aprovado pelo Conselho, \
             Aprovado Parcialmente ou Retido, com as decisões confirmadas pela coordenação. Escolha um resultado \
             (ou Todos), separe por turma, ciclo ou período e, se quiser, mostre um ciclo ou um período só. \
             Alunos com conselho ainda incompleto aparecem como \"Falta 5º conceito\" ou \"Precisa de decisão\"."
            .to_string(),
        autor: None,
        embutido: true,
        fonte: FiltroTurmas::default(),
        parametros: vec![
            // Sem opções fixas: a lista vem dos resultados gravados e ganha
            // "Todos" (valor vazio, que desliga o filtro).
            DefinicaoParametro {
                id: "resultado".to_string(),
                rotulo: "Resultado final".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto(String::new()),
                opcoes: Vec::new(),
            },
            DefinicaoParametro {
                id: "separar_por".to_string(),
                rotulo: "Separar por".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto("Turma".to_string()),
                opcoes: vec!["Turma".to_string(), "Ciclo".to_string(), "Período".to_string()],
            },
            DefinicaoParametro {
                id: "ciclo".to_string(),
                rotulo: "Ciclo".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto(String::new()),
                opcoes: Vec::new(),
            },
            DefinicaoParametro {
                id: "periodo".to_string(),
                rotulo: "Período".to_string(),
                tipo: TipoParametro::Texto,
                valor_padrao: ValorExpressao::Texto(String::new()),
                opcoes: Vec::new(),
            },
        ],
        secoes: vec![SecaoRelatorio {
            titulo: None,
            fonte_linhas: FonteLinhas::PorAluno,
            filtros: GrupoFiltros {
                combinador: Combinador::E,
                condicoes: vec![
                    FiltroCondicao {
                        campo: campo("conselho_final_resultado"),
                        operador: Operador::NaoVazio,
                        valor: None,
                    },
                    FiltroCondicao {
                        campo: campo("conselho_final_resultado"),
                        operador: Operador::Igual,
                        valor: Some(parametro("resultado")),
                    },
                    FiltroCondicao {
                        campo: campo("turma_ciclo"),
                        operador: Operador::Igual,
                        valor: Some(parametro("ciclo")),
                    },
                    FiltroCondicao {
                        campo: campo("turma_periodo_rotulo"),
                        operador: Operador::Igual,
                        valor: Some(parametro("periodo")),
                    },
                ],
            },
            colunas: vec![
                coluna("turma", "Turma", campo("turma_rotulo"), Some(900), Alinhamento::Centro),
                coluna("numero", "Nº", campo("aluno_numero_chamada"), Some(450), Alinhamento::Centro),
                coluna("nome", "Aluno", campo("aluno_nome"), Some(2300), Alinhamento::Esquerda),
                coluna("ra", "RA", campo("aluno_matricula"), Some(1100), Alinhamento::Centro),
                coluna("resultado", "Resultado final", campo("conselho_final_resultado"), Some(1300), Alinhamento::Centro),
                coluna(
                    "retidas",
                    "Retido / dependência em",
                    campo("conselho_final_disciplinas_retidas"),
                    Some(1900),
                    Alinhamento::Esquerda,
                ),
                coluna(
                    "apc",
                    "Aprovado pelo conselho em",
                    campo("conselho_final_disciplinas_apc"),
                    Some(1900),
                    Alinhamento::Esquerda,
                ),
            ],
            ordenacao: vec![ordenacao("turma"), ordenacao("numero"), ordenacao("nome")],
            agrupamento: AgrupamentoRelatorio {
                campo: Some(ExpressaoNo::Se {
                    condicao: Box::new(separar_por("Ciclo")),
                    entao: Box::new(campo("turma_ciclo")),
                    senao: Box::new(ExpressaoNo::Se {
                        condicao: Box::new(separar_por("Período")),
                        entao: Box::new(campo("turma_periodo_rotulo")),
                        senao: Box::new(campo("turma_rotulo")),
                    }),
                }),
                limite_por_grupo: None,
                limite_parametro: None,
                ordem_grupos: Some(
                    ["Ensino Fundamental", "Ensino Médio", "Manhã", "Tarde", "Noite", "Integral"]
                        .iter()
                        .map(|grupo| grupo.to_string())
                        .collect(),
                ),
            },
        }],
        blocos: Vec::new(),
        formato_saida: FormatoSaida::Docx,
    }
}

pub(crate) fn definicoes_embutidas() -> Vec<ReportDefinition> {
    vec![
        definicao_top60(),
        definicao_alunos_criticos(),
        definicao_alteracoes_notas(),
        definicao_elegiveis_recuperacao(),
        definicao_pendencia_lancamento(),
        definicao_alunos_prioritarios(),
        definicao_alunos_por_nivel_avd(),
        definicao_pre_conselho_indicacoes(),
        definicao_conselho_final_resultado(),
    ]
}
