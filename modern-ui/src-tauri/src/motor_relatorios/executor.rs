// Executor genérico: dado qualquer ReportDefinition, produz as linhas de
// cada seção (turma × [aluno | item de fan-out | disciplina agregada] →
// colunas resolvidas) e entrega pro renderer do formato de saída escolhido.
// Isso substitui o esqueleto que cada relatório antigo repetia na mão
// (travar dados → carregar turmas → filtrar/agregar → montar caminho →
// escrever arquivo).

use chrono::Local;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use crate::*;

use super::campos::ContextoLinha;
use super::colecoes;
use super::definicao::{
    AgrupamentoRelatorio, Combinador, ColunaRelatorio, FiltroCondicao, FiltroTurmas, FonteLinhas, FormatoSaida, GrupoFiltros,
    OrdenacaoRelatorio, ReportDefinition, SecaoRelatorio,
};
use super::expressoes::{avaliar, avaliar_condicao, ValorExpressao};
use super::renderers;

pub(crate) struct LinhaRelatorio {
    pub(crate) valores: Vec<(String, ValorExpressao)>,
    pub(crate) grupo: Option<String>,
}

/// Uma tabela já resolvida (ordenada, agrupada) pronta pro renderer — o
/// resultado de executar uma `SecaoRelatorio` contra os dados reais.
pub(crate) struct SecaoResultado<'a> {
    pub(crate) titulo: Option<String>,
    pub(crate) colunas: &'a [ColunaRelatorio],
    pub(crate) blocos: Vec<(Option<String>, Vec<LinhaRelatorio>)>,
}

#[derive(Serialize)]
pub(crate) struct RelatorioGenericoResultado {
    pub(crate) caminho: String,
    pub(crate) pasta: String,
    pub(crate) linhas: usize,
    pub(crate) grupos: usize,
    /// Quantas linhas cada seção produziu, na ordem de `definicao.secoes` —
    /// a UI não usa isso hoje (só soma `linhas`/`grupos`), mas os testes de
    /// paridade de relatórios com mais de uma seção (Elegíveis Recuperação)
    /// precisam comparar seção por seção, não só o total.
    pub(crate) linhas_por_secao: Vec<usize>,
}

/// Mescla os parâmetros enviados pela UI com `valor_padrao` de cada
/// `DefinicaoParametro` da ReportDefinition — o que a UI não mandou (ou nem
/// sabia que existia, se a definição for antiga) cai no padrão declarado.
fn resolver_parametros(definicao: &ReportDefinition, entrada: &BTreeMap<String, ValorExpressao>) -> BTreeMap<String, ValorExpressao> {
    let mut parametros: BTreeMap<String, ValorExpressao> =
        definicao.parametros.iter().map(|param| (param.id.clone(), param.valor_padrao.clone())).collect();
    for (chave, valor) in entrada {
        parametros.insert(chave.clone(), valor.clone());
    }
    parametros
}

/// Monta as seções resolvidas (linhas geradas, ordenadas, agrupadas) contra
/// os dados reais — o meio-de-campo compartilhado entre `executar_relatorio`
/// (que ainda grava o arquivo) e `pre_visualizar_relatorio` (que só devolve
/// uma amostra pra tela, sem tocar em disco).
fn montar_secoes<'a>(
    definicao: &'a ReportDefinition,
    turmas: &[(PathBuf, TurmaArquivo)],
    bimestre: &str,
    nota_minima: f64,
    parametros: &BTreeMap<String, ValorExpressao>,
) -> (Vec<SecaoResultado<'a>>, usize, usize, Vec<usize>) {
    let mut secoes_resultado = Vec::new();
    let mut total_linhas = 0usize;
    let mut total_grupos = 0usize;
    let mut linhas_por_secao = Vec::new();

    for secao in &definicao.secoes {
        let mut linhas = gerar_linhas_secao(secao, turmas, &definicao.fonte, bimestre, nota_minima, parametros);
        ordenar_linhas(&mut linhas, &secao.ordenacao);
        let mut blocos = agrupar_linhas(linhas, &secao.agrupamento, parametros);
        // Colunas ocultas (no fim da lista) já serviram para ordenar: saem
        // do resultado para nenhum renderer mostrá-las.
        let visiveis = secao.colunas.iter().position(|coluna| coluna.oculta).unwrap_or(secao.colunas.len());
        for (_, linhas_bloco) in &mut blocos {
            for linha in linhas_bloco {
                linha.valores.truncate(visiveis);
            }
        }
        let linhas_secao: usize = blocos.iter().map(|(_, linhas)| linhas.len()).sum();
        total_linhas += linhas_secao;
        total_grupos += blocos.len();
        linhas_por_secao.push(linhas_secao);
        secoes_resultado.push(SecaoResultado {
            titulo: secao.titulo.clone(),
            colunas: &secao.colunas[..visiveis],
            blocos,
        });
    }

    (secoes_resultado, total_linhas, total_grupos, linhas_por_secao)
}

pub(crate) fn executar_relatorio(
    definicao: &ReportDefinition,
    bimestre: &str,
    parametros_entrada: &BTreeMap<String, ValorExpressao>,
) -> Result<RelatorioGenericoResultado, String> {
    let _dados = travar_dados();
    let bimestre = normalizar_bimestre(bimestre);
    let nota_minima = obter_nota_minima_configurada();
    let turmas = carregar_turmas_com_caminho()?;
    let parametros = resolver_parametros(definicao, parametros_entrada);

    let (secoes_resultado, total_linhas, total_grupos, linhas_por_secao) =
        montar_secoes(definicao, &turmas, &bimestre, nota_minima, &parametros);

    let pasta = pasta_saida_relatorio(&definicao.id)?;
    fs::create_dir_all(&pasta).map_err(|err| err.to_string())?;
    let caminho = pasta.join(nome_arquivo_relatorio(definicao, &bimestre));

    renderers::renderizar(definicao, &secoes_resultado, &bimestre, &caminho)?;

    Ok(RelatorioGenericoResultado {
        caminho: caminho.to_string_lossy().to_string(),
        pasta: pasta.to_string_lossy().to_string(),
        linhas: total_linhas,
        grupos: total_grupos,
        linhas_por_secao,
    })
}

#[derive(Serialize)]
pub(crate) struct ColunaPreview {
    pub(crate) id: String,
    pub(crate) rotulo: String,
}

#[derive(Serialize)]
pub(crate) struct SecaoPreview {
    pub(crate) titulo: Option<String>,
    pub(crate) colunas: Vec<ColunaPreview>,
    pub(crate) linhas: Vec<Vec<String>>,
    /// Quantas linhas a seção tem no total — pode ser maior que
    /// `linhas.len()` quando o resultado real foi cortado pelo `limite`.
    pub(crate) total_linhas: usize,
}

/// Roda a definição contra os dados reais sem gravar nada em disco — pro
/// painel de pré-visualização do construtor visual. Corta cada seção em até
/// `limite` linhas (preservando o agrupamento/ordenação já aplicados) e
/// devolve uma tabela de texto simples, independente do `formato_saida`
/// escolhido (a prévia é sempre HTML na tela).
pub(crate) fn pre_visualizar_relatorio(
    definicao: &ReportDefinition,
    bimestre: &str,
    parametros_entrada: &BTreeMap<String, ValorExpressao>,
    limite: usize,
) -> Result<Vec<SecaoPreview>, String> {
    let _dados = travar_dados();
    let bimestre = normalizar_bimestre(bimestre);
    let nota_minima = obter_nota_minima_configurada();
    let turmas = carregar_turmas_com_caminho()?;
    let parametros = resolver_parametros(definicao, parametros_entrada);

    let (secoes_resultado, .., linhas_por_secao) = montar_secoes(definicao, &turmas, &bimestre, nota_minima, &parametros);

    Ok(secoes_resultado
        .into_iter()
        .zip(linhas_por_secao)
        .map(|(secao, total_linhas)| {
            let colunas: Vec<ColunaPreview> = secao
                .colunas
                .iter()
                .map(|coluna| ColunaPreview {
                    id: coluna.id.clone(),
                    rotulo: coluna.rotulo.clone(),
                })
                .collect();

            let mut linhas_preview: Vec<Vec<String>> = Vec::new();
            'blocos: for (_, linhas) in &secao.blocos {
                for linha in linhas {
                    if linhas_preview.len() >= limite {
                        break 'blocos;
                    }
                    linhas_preview.push(
                        secao
                            .colunas
                            .iter()
                            .map(|coluna| {
                                linha
                                    .valores
                                    .iter()
                                    .find(|(id, _)| id == &coluna.id)
                                    .map(|(_, valor)| valor.como_texto())
                                    .unwrap_or_default()
                            })
                            .collect(),
                    );
                }
            }

            SecaoPreview {
                titulo: secao.titulo,
                colunas,
                linhas: linhas_preview,
                total_linhas,
            }
        })
        .collect())
}

/// Gera as linhas cruas de uma seção, turma por turma, ramificando pela
/// `fonte_linhas` (ver `percorrer_contextos`).
fn gerar_linhas_secao(
    secao: &SecaoRelatorio,
    turmas: &[(PathBuf, TurmaArquivo)],
    fonte: &FiltroTurmas,
    bimestre: &str,
    nota_minima: f64,
    parametros: &BTreeMap<String, ValorExpressao>,
) -> Vec<LinhaRelatorio> {
    let mut linhas = Vec::new();
    percorrer_contextos(secao, turmas, fonte, bimestre, nota_minima, parametros, |contexto| {
        processar_linha(secao, contexto, &mut linhas)
    });
    linhas
}

/// Chama `visitar` uma vez por linha crua da seção, antes dos filtros: um
/// aluno por linha (padrão), um aluno×item de uma coleção nomeada
/// (fan-out), ou uma linha agregada por turma×disciplina esperada pela
/// carga horária (varre todos os alunos pra contar, não representa um
/// aluno específico).
fn percorrer_contextos(
    secao: &SecaoRelatorio,
    turmas: &[(PathBuf, TurmaArquivo)],
    fonte: &FiltroTurmas,
    bimestre: &str,
    nota_minima: f64,
    parametros: &BTreeMap<String, ValorExpressao>,
    mut visitar: impl FnMut(&ContextoLinha),
) {
    for (_, turma) in turmas {
        if !turma_passa_fonte(turma, fonte) {
            continue;
        }

        match &secao.fonte_linhas {
            FonteLinhas::PorAluno => {
                let Some(alunos) = &turma.alunos else { continue };
                for (matricula, aluno) in alunos {
                    if !aluno.get("ativo").and_then(Value::as_bool).unwrap_or(true) {
                        continue;
                    }
                    visitar(&ContextoLinha {
                        turma,
                        matricula: Some(matricula),
                        aluno: Some(aluno),
                        bimestre,
                        nota_minima,
                        disciplina_contexto: None,
                        item: None,
                        parametros,
                    });
                }
            }
            FonteLinhas::PorAlunoEItem { colecao } => {
                let Some(alunos) = &turma.alunos else { continue };
                for (matricula, aluno) in alunos {
                    if !aluno.get("ativo").and_then(Value::as_bool).unwrap_or(true) {
                        continue;
                    }
                    for item in colecoes::gerar_colecao(colecao, turma, aluno, bimestre, parametros) {
                        visitar(&ContextoLinha {
                            turma,
                            matricula: Some(matricula),
                            aluno: Some(aluno),
                            bimestre,
                            nota_minima,
                            disciplina_contexto: None,
                            item: Some(&item),
                            parametros,
                        });
                    }
                }
            }
            FonteLinhas::PorTurmaDisciplina => {
                let carga_horaria = turma.carga_horaria.clone().unwrap_or_default();
                for bimestre_carga in ["1", "2", "3", "4"] {
                    let Some(disciplinas) = carga_horaria.get(bimestre_carga).and_then(Value::as_object) else {
                        continue;
                    };
                    for disciplina in disciplinas.keys() {
                        visitar(&ContextoLinha {
                            turma,
                            matricula: None,
                            aluno: None,
                            bimestre: bimestre_carga,
                            nota_minima,
                            disciplina_contexto: Some(disciplina),
                            item: None,
                            parametros,
                        });
                    }
                }
            }
        }
    }
}

/// Escolhas de cada parâmetro de texto para a lista suspensa da tela de
/// gerar e do construtor.
#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct OpcoesParametro {
    pub(crate) valores: Vec<String>,
    /// Oferecer "Todos" (valor vazio): o filtro que usa o parâmetro deixa
    /// de valer, ver `filtro_desligado`.
    pub(crate) permite_todos: bool,
}

/// Para cada parâmetro de texto: as `opcoes` fixas da definição, ou então os
/// valores distintos que o campo comparado com o parâmetro (num filtro
/// "igual", "diferente" ou "contém") tem nos dados de hoje. Parâmetros sem
/// nenhum desses ficam de fora e a UI continua com o campo de texto livre.
pub(crate) fn opcoes_parametros(
    definicao: &ReportDefinition,
    bimestre: &str,
    parametros_entrada: &BTreeMap<String, ValorExpressao>,
) -> Result<BTreeMap<String, OpcoesParametro>, String> {
    let _dados = travar_dados();
    let bimestre = normalizar_bimestre(bimestre);
    let nota_minima = obter_nota_minima_configurada();
    let turmas = carregar_turmas_com_caminho()?;
    let parametros = resolver_parametros(definicao, parametros_entrada);
    Ok(calcular_opcoes_parametros(definicao, &turmas, &bimestre, nota_minima, &parametros))
}

fn calcular_opcoes_parametros(
    definicao: &ReportDefinition,
    turmas: &[(PathBuf, TurmaArquivo)],
    bimestre: &str,
    nota_minima: f64,
    parametros: &BTreeMap<String, ValorExpressao>,
) -> BTreeMap<String, OpcoesParametro> {
    use super::definicao::{Operador, TipoParametro};
    use super::expressoes::ExpressaoNo;

    let mut resultado = BTreeMap::new();
    for parametro in &definicao.parametros {
        if !matches!(parametro.tipo, TipoParametro::Texto) {
            continue;
        }
        if !parametro.opcoes.is_empty() {
            resultado.insert(
                parametro.id.clone(),
                OpcoesParametro { valores: parametro.opcoes.clone(), permite_todos: false },
            );
            continue;
        }
        let mut valores: Vec<String> = Vec::new();
        let mut usado_em_filtro = false;
        for secao in &definicao.secoes {
            let campos: Vec<&ExpressaoNo> = secao
                .filtros
                .condicoes
                .iter()
                .filter(|condicao| {
                    matches!(condicao.operador, Operador::Igual | Operador::Diferente | Operador::Contem)
                        && matches!(&condicao.valor, Some(ExpressaoNo::Parametro { id }) if *id == parametro.id)
                })
                .map(|condicao| &condicao.campo)
                .collect();
            if campos.is_empty() {
                continue;
            }
            usado_em_filtro = true;
            percorrer_contextos(secao, turmas, &definicao.fonte, bimestre, nota_minima, parametros, |contexto| {
                for campo in &campos {
                    let valor = avaliar(campo, contexto);
                    if valor.eh_nulo_ou_vazio() {
                        continue;
                    }
                    let texto = valor.como_texto().trim().to_string();
                    if !texto.is_empty() && !valores.contains(&texto) {
                        valores.push(texto);
                    }
                }
            });
        }
        if usado_em_filtro {
            valores.sort_by(|a, b| chave_ordem_opcao(a).cmp(&chave_ordem_opcao(b)));
            resultado.insert(parametro.id.clone(), OpcoesParametro { valores, permite_todos: true });
        }
    }
    resultado
}

/// Acima disso o campo é "aberto demais" (nome do aluno, RA, telefone) e a
/// condição continua com o campo de texto livre no construtor.
const LIMITE_VALORES_FILTRO: usize = 150;

/// Valores que o campo de cada condição de filtro (campo de texto) tem nos
/// dados de hoje, para o construtor oferecer uma lista suspensa em vez de
/// obrigar a digitar "1ª Série A" ou "Retido" exatamente como está gravado.
/// Chave: "índice da seção:índice da condição".
pub(crate) fn valores_filtros(
    definicao: &ReportDefinition,
    bimestre: &str,
    parametros_entrada: &BTreeMap<String, ValorExpressao>,
) -> Result<BTreeMap<String, Vec<String>>, String> {
    let _dados = travar_dados();
    let bimestre = normalizar_bimestre(bimestre);
    let nota_minima = obter_nota_minima_configurada();
    let turmas = carregar_turmas_com_caminho()?;
    let parametros = resolver_parametros(definicao, parametros_entrada);
    Ok(calcular_valores_filtros(definicao, &turmas, &bimestre, nota_minima, &parametros))
}

fn campo_de_texto(no: &super::expressoes::ExpressaoNo) -> bool {
    use super::campos::{buscar_campo, TipoCampo};
    use super::expressoes::ExpressaoNo;
    match no {
        ExpressaoNo::Campo { campo_id, .. } => {
            buscar_campo(campo_id).is_some_and(|campo| matches!(campo.tipo, TipoCampo::Texto))
        }
        _ => false,
    }
}

fn calcular_valores_filtros(
    definicao: &ReportDefinition,
    turmas: &[(PathBuf, TurmaArquivo)],
    bimestre: &str,
    nota_minima: f64,
    parametros: &BTreeMap<String, ValorExpressao>,
) -> BTreeMap<String, Vec<String>> {
    let mut resultado = BTreeMap::new();
    for (indice_secao, secao) in definicao.secoes.iter().enumerate() {
        let alvos: Vec<(usize, &super::expressoes::ExpressaoNo)> = secao
            .filtros
            .condicoes
            .iter()
            .enumerate()
            .filter(|(_, condicao)| campo_de_texto(&condicao.campo))
            .map(|(indice, condicao)| (indice, &condicao.campo))
            .collect();
        if alvos.is_empty() {
            continue;
        }
        let mut listas: Vec<Vec<String>> = vec![Vec::new(); alvos.len()];
        let mut abertos_demais = vec![false; alvos.len()];
        percorrer_contextos(secao, turmas, &definicao.fonte, bimestre, nota_minima, parametros, |contexto| {
            for (posicao, (_, campo)) in alvos.iter().enumerate() {
                if abertos_demais[posicao] {
                    continue;
                }
                let valor = avaliar(campo, contexto);
                if valor.eh_nulo_ou_vazio() {
                    continue;
                }
                let texto = valor.como_texto().trim().to_string();
                if texto.is_empty() || listas[posicao].contains(&texto) {
                    continue;
                }
                listas[posicao].push(texto);
                if listas[posicao].len() > LIMITE_VALORES_FILTRO {
                    abertos_demais[posicao] = true;
                    listas[posicao].clear();
                }
            }
        });
        for (posicao, (indice_condicao, _)) in alvos.iter().enumerate() {
            let mut valores = std::mem::take(&mut listas[posicao]);
            if abertos_demais[posicao] || valores.is_empty() {
                continue;
            }
            valores.sort_by(|a, b| chave_ordem_opcao(a).cmp(&chave_ordem_opcao(b)));
            resultado.insert(format!("{indice_secao}:{indice_condicao}"), valores);
        }
    }
    resultado
}

/// Níveis da AvD na ordem do mais baixo ao mais alto; o resto em ordem
/// alfabética sem acento/caixa ("1ª Série" antes de "2ª Série").
fn chave_ordem_opcao(valor: &str) -> (usize, String) {
    let posicao_nivel = super::prioridade::NIVEIS_AVD
        .iter()
        .position(|nivel| *nivel == valor)
        .unwrap_or(usize::MAX);
    (posicao_nivel, normalizar_texto_basico(valor))
}

fn processar_linha(secao: &SecaoRelatorio, contexto: &ContextoLinha, linhas: &mut Vec<LinhaRelatorio>) {
    if !passa_filtros(&secao.filtros, contexto) {
        return;
    }
    let valores = secao
        .colunas
        .iter()
        .map(|coluna| (coluna.id.clone(), avaliar(&coluna.expressao, contexto)))
        .collect::<Vec<_>>();
    let grupo = secao
        .agrupamento
        .campo
        .as_ref()
        .map(|expressao| avaliar(expressao, contexto).como_texto());
    linhas.push(LinhaRelatorio { valores, grupo });
}

fn turma_passa_fonte(turma: &TurmaArquivo, fonte: &FiltroTurmas) -> bool {
    if !fonte.codigos.is_empty() && !fonte.codigos.contains(&turma.codigo) {
        return false;
    }
    if !fonte.series.is_empty() {
        let Some(serie) = &turma.serie else { return false };
        if !fonte.series.contains(serie) {
            return false;
        }
    }
    if !fonte.periodos.is_empty() {
        let Some(periodo) = &turma.periodo else { return false };
        if !fonte.periodos.contains(periodo) {
            return false;
        }
    }
    if !fonte.ciclos.is_empty() {
        let Some(ciclo) = &turma.ciclo else { return false };
        if !fonte.ciclos.contains(ciclo) {
            return false;
        }
    }
    true
}

fn passa_filtros(filtros: &GrupoFiltros, contexto: &ContextoLinha) -> bool {
    let mut condicoes = filtros
        .condicoes
        .iter()
        .filter(|condicao| !filtro_desligado(condicao, contexto.parametros))
        .peekable();
    if condicoes.peek().is_none() {
        return true;
    }
    match filtros.combinador {
        Combinador::E => condicoes.all(|condicao| avaliar_condicao(condicao, contexto)),
        Combinador::Ou => condicoes.any(|condicao| avaliar_condicao(condicao, contexto)),
    }
}

/// "Todos" na lista suspensa manda o parâmetro vazio: um filtro que compara
/// direto com um parâmetro de texto vazio deixa de valer, em vez de procurar
/// alunos com aquele campo em branco.
fn filtro_desligado(condicao: &FiltroCondicao, parametros: &BTreeMap<String, ValorExpressao>) -> bool {
    use super::expressoes::ExpressaoNo;
    let Some(ExpressaoNo::Parametro { id }) = &condicao.valor else {
        return false;
    };
    matches!(parametros.get(id), Some(ValorExpressao::Texto(texto)) if texto.trim().is_empty())
}

fn ordenar_linhas(linhas: &mut [LinhaRelatorio], ordenacao: &[OrdenacaoRelatorio]) {
    linhas.sort_by(|a, b| {
        for ordem in ordenacao {
            let va = a.valores.iter().find(|(id, _)| *id == ordem.coluna_id).map(|(_, v)| v);
            let vb = b.valores.iter().find(|(id, _)| *id == ordem.coluna_id).map(|(_, v)| v);
            let mut cmp = comparar_valores(va, vb);
            if ordem.decrescente {
                cmp = cmp.reverse();
            }
            if cmp != std::cmp::Ordering::Equal {
                return cmp;
            }
        }
        std::cmp::Ordering::Equal
    });
}

fn comparar_valores(a: Option<&ValorExpressao>, b: Option<&ValorExpressao>) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    match (a.and_then(ValorExpressao::como_numero), b.and_then(ValorExpressao::como_numero)) {
        (Some(na), Some(nb)) => na.partial_cmp(&nb).unwrap_or(Ordering::Equal),
        _ => {
            let ta = a.map(ValorExpressao::como_texto).unwrap_or_default();
            let tb = b.map(ValorExpressao::como_texto).unwrap_or_default();
            ta.cmp(&tb)
        }
    }
}

/// Agrupa as linhas (já ordenadas) pelo campo de agrupamento, na ordem
/// explícita de `ordem_grupos` quando houver (ex.: Manhã/Tarde/Noite; os
/// grupos que não estão na lista vêm depois, em ordem alfabética), senão
/// alfabética. Sem agrupamento configurado, devolve um único bloco sem
/// rótulo. `limite_por_grupo` corta cada bloco depois de montado — como as
/// linhas já vieram ordenadas por `ordenacao`, isso é o "Top N por grupo".
/// `limite_parametro` (id de um `DefinicaoParametro` numérico) vence
/// `limite_por_grupo` quando os dois estão presentes e o parâmetro resolve
/// pra um número — é o que torna um "Top N" configurável na hora de gerar
/// (ex.: Top 60 virar Top 20) em vez de fixo na definição.
fn limite_efetivo(agrupamento: &AgrupamentoRelatorio, parametros: &BTreeMap<String, ValorExpressao>) -> Option<usize> {
    agrupamento
        .limite_parametro
        .as_ref()
        .and_then(|id| parametros.get(id))
        .and_then(ValorExpressao::como_numero)
        .map(|numero| numero.max(0.0) as usize)
        .or(agrupamento.limite_por_grupo)
}

fn agrupar_linhas(
    linhas: Vec<LinhaRelatorio>,
    agrupamento: &AgrupamentoRelatorio,
    parametros: &BTreeMap<String, ValorExpressao>,
) -> Vec<(Option<String>, Vec<LinhaRelatorio>)> {
    let limite = limite_efetivo(agrupamento, parametros);

    if agrupamento.campo.is_none() {
        // Sem campo de agrupamento, as linhas caem todas num grupo
        // implícito só — mas o limite ainda vale aqui, senão não tem como
        // pedir um "Top N" sem inventar um campo de agrupamento artificial
        // só pra isso (era exatamente esse o bug: o limite era
        // silenciosamente ignorado quando não havia agrupamento).
        let mut linhas = linhas;
        if let Some(limite) = limite {
            linhas.truncate(limite);
        }
        return vec![(None, linhas)];
    }

    let mut mapa: BTreeMap<String, Vec<LinhaRelatorio>> = BTreeMap::new();
    for linha in linhas {
        let chave = linha.grupo.clone().unwrap_or_default();
        mapa.entry(chave).or_default().push(linha);
    }

    // Grupos fora de `ordem_grupos` vão depois dos listados, em ordem
    // alfabética (ex.: agrupar por turma num relatório que também sabe
    // agrupar por período) em vez de sumirem do relatório.
    let ordem_final: Vec<String> = match &agrupamento.ordem_grupos {
        Some(ordem) => {
            let mut lista = ordem.clone();
            lista.extend(mapa.keys().filter(|chave| !ordem.contains(chave)).cloned());
            lista
        }
        None => mapa.keys().cloned().collect(),
    };

    ordem_final
        .into_iter()
        .filter_map(|chave| {
            let mut lista = mapa.remove(&chave)?;
            if let Some(limite) = limite {
                lista.truncate(limite);
            }
            Some((Some(chave), lista))
        })
        .collect()
}

fn pasta_saida_relatorio(id: &str) -> Result<PathBuf, String> {
    // O id vem da definição, que pode ter sido baixada do repositório de
    // relatórios ou importada de um .json de outra pessoa: sanitizado como
    // no nome do arquivo da definição, para um id com "../" ou caminho
    // absoluto não gravar o relatório fora da pasta de relatórios.
    Ok(data_dir()
        .map_err(|err| err.to_string())?
        .join("relatorios")
        .join(super::comandos::sanitizar_id_arquivo(id)))
}

fn nome_arquivo_relatorio(definicao: &ReportDefinition, bimestre: &str) -> String {
    let extensao = match definicao.formato_saida {
        FormatoSaida::Docx => "docx",
        FormatoSaida::Xlsx => "xlsx",
        FormatoSaida::Csv => "csv",
        FormatoSaida::Pdf => "pdf",
    };
    let id_arquivo: String = definicao
        .id
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '_' })
        .collect();
    format!(
        "{}_bim{}_{}.{}",
        id_arquivo,
        bimestre,
        Local::now().format("%Y%m%d_%H%M%S"),
        extensao
    )
}

#[cfg(test)]
mod testes {
    use super::*;
    use super::super::definicao::{Alinhamento, Operador};
    use super::super::embutidos::definicao_top60;
    use super::super::expressoes::ExpressaoNo;
    use serde_json::json;

    #[test]
    fn pre_visualizar_nao_grava_arquivo_e_respeita_limite() {
        let definicao = definicao_top60();
        let secoes =
            pre_visualizar_relatorio(&definicao, "1", &BTreeMap::new(), 3).expect("pré-visualização deveria rodar sem erro");

        assert!(!secoes.is_empty(), "top 60 deveria ter pelo menos uma seção");
        let secao = &secoes[0];
        assert!(!secao.colunas.is_empty(), "colunas da seção deveriam vir preenchidas");
        assert!(secao.linhas.len() <= 3, "a prévia não deveria trazer mais que o limite pedido");
        if secao.total_linhas > 0 {
            assert!(!secao.linhas.is_empty(), "havendo dados reais, a prévia não deveria vir vazia");
        }
    }

    /// Fixture em memória (sem tocar disco nem `data_dir()`) — turma NOITE
    /// com alunos ativos com média de bimestre e frequência calculáveis, pra
    /// exercitar "Top Alunos" sem depender de dados reais só existentes na
    /// máquina de quem escreveu o teste (era por isso que ele só passava
    /// localmente e falhava sempre no CI, ver plano de correção).
    fn turma_fixture(json: Value) -> TurmaArquivo {
        serde_json::from_value(json).expect("fixture de turma deveria desserializar")
    }

    fn turma_top_alunos_fixture() -> TurmaArquivo {
        turma_fixture(json!({
            "codigo": "3ª Série C",
            "ano": 2026,
            "serie": "3ª Série",
            "periodo": "NOITE",
            "ciclo": "EM",
            "alunos": {
                "1": {
                    "nome": "ALUNO UM", "ativo": true, "numero_chamada": 1,
                    "frequencia_percentual": 95.0,
                    "medias": { "1": { "MATEMATICA": 9.0, "PORTUGUES": 8.0 } }
                },
                "2": {
                    "nome": "ALUNO DOIS", "ativo": true, "numero_chamada": 2,
                    "frequencia_percentual": 90.0,
                    "medias": { "1": { "MATEMATICA": 7.0, "PORTUGUES": 7.5 } }
                },
                "3": {
                    "nome": "ALUNO TRES", "ativo": true, "numero_chamada": 3,
                    "frequencia_percentual": 88.0,
                    "medias": { "1": { "MATEMATICA": 6.0, "PORTUGUES": 6.5 } }
                }
            }
        }))
    }

    /// Relatório "Alunos prioritários (AvD)": só quem chega ao corte, mais
    /// pontos primeiro, desempate pela menor aprendizagem equivalente — e a
    /// coluna de desempate (oculta) não aparece no resultado.
    #[test]
    fn alunos_prioritarios_ordena_e_esconde_coluna_de_desempate() {
        use super::super::embutidos::definicao_alunos_prioritarios;
        let avd = |nivel: &str, ano: &str| json!({ "nivel": nivel, "aprendizagem_equivalente": ano });
        let turma = turma_fixture(json!({
            "codigo": "1ª Série A", "ano": 2026, "serie": "1ª Série", "periodo": "NOITE",
            "alunos": {
                "1": { "nome": "ALUNA 8 ANO", "ativo": true, "frequencia_percentual": 70.0,
                       "diagnostico_aprendizagem": { "matematica": { "avd2": avd("Abaixo do Básico", "8º ano") } } },
                "2": { "nome": "ALUNO 6 ANO", "ativo": true, "frequencia_percentual": 70.0,
                       "diagnostico_aprendizagem": { "matematica": { "avd2": avd("Abaixo do Básico", "6º ano") } } },
                "3": { "nome": "ALUNO SEM RISCO", "ativo": true, "frequencia_percentual": 98.0,
                       "diagnostico_aprendizagem": { "matematica": { "avd2": avd("Adequado", "1ª série") } } }
            }
        }));
        let turmas = vec![(PathBuf::from("turma.json"), turma)];
        let definicao = definicao_alunos_prioritarios();
        let parametros = resolver_parametros(&definicao, &BTreeMap::new());
        let (secoes, total, ..) = montar_secoes(&definicao, &turmas, "3", 5.0, &parametros);

        assert_eq!(total, 2, "só os dois com 2ª AvD + frequência (2,5 pontos) são prioritários");
        let secao = &secoes[0];
        assert!(secao.colunas.iter().all(|coluna| !coluna.oculta));
        let nomes: Vec<String> = secao.blocos[0]
            .1
            .iter()
            .map(|linha| linha.valores[0].1.como_texto())
            .collect();
        assert_eq!(nomes, ["ALUNO 6 ANO", "ALUNA 8 ANO"]);
        assert_eq!(secao.blocos[0].1[0].valores.len(), secao.colunas.len());
    }

    /// "Alunos por nível da AvD": filtra pelos níveis escolhidos e monta um
    /// bloco por nível, do mais baixo ao mais alto.
    #[test]
    fn alunos_por_nivel_avd_filtra_e_agrupa_por_nivel() {
        use super::super::embutidos::definicao_alunos_por_nivel_avd;
        let avd = |nivel: &str| json!({ "nivel": nivel, "aprendizagem_equivalente": "8º ano" });
        let turma = turma_fixture(json!({
            "codigo": "1ª Série A", "ano": 2026, "serie": "1ª Série", "periodo": "NOITE",
            "alunos": {
                "1": { "nome": "ALUNA AVANCADA", "ativo": true,
                       "diagnostico_aprendizagem": { "matematica": { "avd1": avd("Avançado") } } },
                "2": { "nome": "ALUNO BASICO", "ativo": true,
                       "diagnostico_aprendizagem": { "matematica": { "avd1": avd("Abaixo do Básico"), "avd2": avd("Básico") } } },
                "3": { "nome": "ALUNO ABAIXO", "ativo": true,
                       "diagnostico_aprendizagem": { "matematica": { "avd2": avd("Abaixo do Básico") } } },
                "4": { "nome": "ALUNO SEM AVD", "ativo": true }
            }
        }));
        let turmas = vec![(PathBuf::from("turma.json"), turma)];
        let definicao = definicao_alunos_por_nivel_avd();
        let grupos = |escolha: &str| {
            let mut informados = BTreeMap::new();
            informados.insert("avd_niveis_filtro".to_string(), ValorExpressao::Texto(escolha.to_string()));
            let parametros = resolver_parametros(&definicao, &informados);
            let (secoes, ..) = montar_secoes(&definicao, &turmas, "3", 5.0, &parametros);
            secoes[0]
                .blocos
                .iter()
                .map(|(rotulo, linhas)| (rotulo.clone().unwrap_or_default(), linhas.len()))
                .collect::<Vec<_>>()
        };

        assert_eq!(
            grupos("Todos"),
            [("Abaixo do Básico".to_string(), 1), ("Básico".to_string(), 1), ("Avançado".to_string(), 1)]
        );
        assert_eq!(grupos("Básico, Avançado"), [("Básico".to_string(), 1), ("Avançado".to_string(), 1)]);
    }

    /// Relatório montado no construtor com dois filtros "igual a parâmetro"
    /// (série e nível da AvD), como o "Proficiência AvD por Turma".
    fn definicao_serie_e_nivel_por_parametro() -> ReportDefinition {
        use super::super::definicao::{DefinicaoParametro, TipoParametro};
        use super::super::embutidos::definicao_alunos_por_nivel_avd;
        let mut definicao = definicao_alunos_por_nivel_avd();
        let parametro_texto = |id: &str| DefinicaoParametro {
            id: id.to_string(),
            rotulo: id.to_string(),
            tipo: TipoParametro::Texto,
            valor_padrao: ValorExpressao::Texto(String::new()),
            opcoes: Vec::new(),
        };
        definicao.parametros = vec![parametro_texto("serie"), parametro_texto("nivel")];
        definicao.secoes[0].agrupamento = AgrupamentoRelatorio::default();
        definicao.secoes[0].filtros = GrupoFiltros {
            combinador: Combinador::E,
            condicoes: vec![
                FiltroCondicao {
                    campo: campo("turma_serie"),
                    operador: Operador::Igual,
                    valor: Some(ExpressaoNo::Parametro { id: "serie".to_string() }),
                },
                FiltroCondicao {
                    campo: campo("avd_nivel"),
                    operador: Operador::Igual,
                    valor: Some(ExpressaoNo::Parametro { id: "nivel".to_string() }),
                },
            ],
        };
        definicao
    }

    fn turmas_serie_e_nivel() -> Vec<(PathBuf, TurmaArquivo)> {
        let avd = |nivel: &str| json!({ "matematica": { "avd1": { "nivel": nivel } } });
        vec![
            (
                PathBuf::from("a.json"),
                turma_fixture(json!({
                    "codigo": "2ª Série A", "ano": 2026, "serie": "2ª Série", "periodo": "MANHA",
                    "alunos": {
                        "1": { "nome": "A", "ativo": true, "diagnostico_aprendizagem": avd("Avançado") },
                        "2": { "nome": "B", "ativo": true, "diagnostico_aprendizagem": avd("Básico") }
                    }
                })),
            ),
            (
                PathBuf::from("b.json"),
                turma_fixture(json!({
                    "codigo": "1ª Série A", "ano": 2026, "serie": "1ª Série", "periodo": "NOITE",
                    "alunos": {
                        "3": { "nome": "C", "ativo": true, "diagnostico_aprendizagem": avd("Abaixo do Básico") },
                        "4": { "nome": "D", "ativo": true, "diagnostico_aprendizagem": avd("Básico") },
                        "5": { "nome": "E", "ativo": true }
                    }
                })),
            ),
        ]
    }

    #[test]
    fn opcoes_dos_parametros_vem_dos_dados_e_das_opcoes_fixas() {
        let turmas = turmas_serie_e_nivel();
        let definicao = definicao_serie_e_nivel_por_parametro();
        let parametros = resolver_parametros(&definicao, &BTreeMap::new());
        let opcoes = calcular_opcoes_parametros(&definicao, &turmas, "3", 5.0, &parametros);

        assert_eq!(
            opcoes["serie"],
            OpcoesParametro { valores: vec!["1ª Série".to_string(), "2ª Série".to_string()], permite_todos: true }
        );
        // Níveis na ordem do mais baixo ao mais alto; aluno sem AvD não vira opção vazia.
        assert_eq!(opcoes["nivel"].valores, ["Abaixo do Básico", "Básico", "Avançado"]);

        let embutido = super::super::embutidos::definicao_alunos_por_nivel_avd();
        let parametros = resolver_parametros(&embutido, &BTreeMap::new());
        let opcoes = calcular_opcoes_parametros(&embutido, &turmas, "3", 5.0, &parametros);
        assert_eq!(opcoes["prioridade_componente"].valores, ["Matemática", "Língua Portuguesa"]);
        assert!(!opcoes["avd_niveis_filtro"].permite_todos);
    }

    #[test]
    fn valores_dos_filtros_de_texto_vem_dos_dados() {
        let turmas = turmas_serie_e_nivel();
        let mut definicao = definicao_serie_e_nivel_por_parametro();
        // Condição de número e de nome (aberto, mas aqui só 5 alunos): número fica de fora.
        definicao.secoes[0].filtros.condicoes.push(FiltroCondicao {
            campo: campo("aluno_numero_chamada"),
            operador: Operador::Igual,
            valor: None,
        });
        definicao.secoes[0].filtros.condicoes.push(FiltroCondicao {
            campo: campo("turma_codigo"),
            operador: Operador::Igual,
            valor: None,
        });
        let parametros = resolver_parametros(&definicao, &BTreeMap::new());
        let valores = calcular_valores_filtros(&definicao, &turmas, "3", 5.0, &parametros);

        assert_eq!(valores["0:0"], ["1ª Série", "2ª Série"]);
        assert_eq!(valores["0:1"], ["Abaixo do Básico", "Básico", "Avançado"]);
        assert!(!valores.contains_key("0:2"));
        assert_eq!(valores["0:3"], ["1ª Série A", "2ª Série A"]);
    }

    #[test]
    fn parametro_vazio_desliga_o_filtro() {
        let turmas = turmas_serie_e_nivel();
        let definicao = definicao_serie_e_nivel_por_parametro();
        let total = |serie: &str, nivel: &str| {
            let mut informados = BTreeMap::new();
            informados.insert("serie".to_string(), ValorExpressao::Texto(serie.to_string()));
            informados.insert("nivel".to_string(), ValorExpressao::Texto(nivel.to_string()));
            let parametros = resolver_parametros(&definicao, &informados);
            montar_secoes(&definicao, &turmas, "3", 5.0, &parametros).1
        };

        assert_eq!(total("1ª Série", "Abaixo do Básico"), 1);
        assert_eq!(total("1ª Série", ""), 3, "\"Todos\" no nível: todos os alunos da 1ª Série");
        assert_eq!(total("", "Básico"), 2, "\"Todos\" na série: os Básicos das duas séries");
        assert_eq!(total("", ""), 5);
    }

    /// "Retidos e Aprovados do Pré-Conselho": lê a indicação gravada pela
    /// tela do pré-conselho (chave RA ou "nome:"), filtra por ciclo/período
    /// e separa por turma, ciclo ou período.
    #[test]
    fn pre_conselho_indicacoes_filtra_e_separa() {
        use super::super::embutidos::definicao_pre_conselho_indicacoes;
        let turmas = vec![
            (
                PathBuf::from("a.json"),
                turma_fixture(json!({
                    "codigo": "6º Ano A", "ano": 2026, "serie": "6º Ano", "periodo": "MANHA", "ciclo": "EFAF",
                    "alunos": {
                        "111": { "nome": "ALUNO RETIDO", "ativo": true, "matricula": "111", "numero_chamada": 1 },
                        "222": { "nome": "ALUNO APROVADO", "ativo": true, "matricula": "222", "numero_chamada": 2 },
                        "333": { "nome": "ALUNO INATIVO", "ativo": false, "matricula": "333", "numero_chamada": 3 }
                    },
                    "pre_conselho": { "4": { "alunos": {
                        "111": { "decisao": "reprovacao", "observacao": "Sem entregas" },
                        "222": { "decisao": "aprovacao" },
                        "333": { "decisao": "reprovacao" }
                    } } }
                })),
            ),
            (
                PathBuf::from("b.json"),
                turma_fixture(json!({
                    "codigo": "1ª Série B", "ano": 2026, "serie": "1ª Série", "periodo": "NOITE",
                    "alunos": {
                        "x1": { "nome": "Aluna Sem Ra", "ativo": true, "numero_chamada": 1 }
                    },
                    "pre_conselho": { "4": { "alunos": { "nome:ALUNA SEM RA": { "decisao": "reprovacao" } } } }
                })),
            ),
        ];
        let definicao = definicao_pre_conselho_indicacoes();
        let gerar = |pares: &[(&str, &str)]| {
            let informados = pares
                .iter()
                .map(|(id, valor)| (id.to_string(), ValorExpressao::Texto(valor.to_string())))
                .collect::<BTreeMap<_, _>>();
            let parametros = resolver_parametros(&definicao, &informados);
            let (secoes, total, ..) = montar_secoes(&definicao, &turmas, "4", 5.0, &parametros);
            let grupos: Vec<String> = secoes[0].blocos.iter().map(|(rotulo, _)| rotulo.clone().unwrap_or_default()).collect();
            (total, grupos)
        };

        assert_eq!(gerar(&[]).0, 2, "padrão: retidos ativos das duas turmas (inativo fica de fora)");
        assert_eq!(gerar(&[("indicacao", "Aprovado")]).0, 1);
        assert_eq!(gerar(&[("ciclo", "Ensino Médio")]).0, 1, "turma sem ciclo cadastrado vira EM pela série");
        assert_eq!(gerar(&[("periodo", "Manhã")]).0, 1);
        assert_eq!(gerar(&[("separar_por", "Ciclo")]).1, ["Ensino Fundamental", "Ensino Médio"]);
        assert_eq!(gerar(&[("separar_por", "Período")]).1, ["Manhã", "Noite"]);
        assert_eq!(gerar(&[("separar_por", "Turma")]).1.len(), 2, "por turma: grupos fora da ordem fixa não somem");

        let parametros = resolver_parametros(&definicao, &BTreeMap::new());
        let opcoes = calcular_opcoes_parametros(&definicao, &turmas, "4", 5.0, &parametros);
        assert_eq!(opcoes["ciclo"].valores, ["Ensino Fundamental", "Ensino Médio"]);
        assert!(opcoes["periodo"].permite_todos);
    }

    /// "Resultado Final do Conselho": refaz no motor o cálculo da tela do
    /// conselho final (5º conceito + decisões + confirmação da coordenação).
    #[test]
    fn conselho_final_resultado_segue_regras_da_tela() {
        use super::super::embutidos::definicao_conselho_final_resultado;
        let aluno = |nome: &str, ra: &str, n: i64, quintos: serde_json::Value| {
            json!({ "nome": nome, "ativo": true, "matricula": ra, "numero_chamada": n,
                    "medias": { "5C": quintos } })
        };
        let turmas = vec![
            (
                PathBuf::from("em.json"),
                turma_fixture(json!({
                    "codigo": "1ª Série A", "ano": 2026, "serie": "1ª Série", "periodo": "MANHA",
                    "alunos": {
                        "1": aluno("APROVADO DIRETO", "1", 1, json!({ "MATEMATICA": 7, "HISTORIA": 6 })),
                        "2": aluno("PARCIAL", "2", 2, json!({ "MATEMATICA": 3, "HISTORIA": 6 })),
                        "3": aluno("APC", "3", 3, json!({ "MATEMATICA": 4, "HISTORIA": 6 })),
                        "4": aluno("RETIDO NA CONFIRMACAO", "4", 4, json!({ "MATEMATICA": 3, "HISTORIA": 6 })),
                        "5": { "nome": "FALTA NOTA", "ativo": true, "matricula": "5", "numero_chamada": 5,
                               "medias": { "4": { "HISTORIA": 6 }, "5C": { "MATEMATICA": 7 } } },
                        "6": aluno("SEM FIM DE ANO", "6", 6, json!({})),
                        "7": aluno("CINCO RETIDAS", "7", 7, json!({ "A": 1, "B": 1, "C": 1, "D": 1, "E": 1 })),
                        "8": { "nome": "TRANSFERIDO", "ativo": false, "matricula": "8", "medias": { "5C": { "MATEMATICA": 2 } } }
                    },
                    "medias": {},
                    "conselho_final": {
                        "3": { "disciplinas": { "MATEMATICA": { "status": "apc", "quinto": 5 } } },
                        "4": { "decisao": "reter", "decidido_sobre": "app" }
                    }
                })),
            ),
            (
                PathBuf::from("ef.json"),
                turma_fixture(json!({
                    "codigo": "6º Ano A", "ano": 2026, "serie": "6º Ano", "periodo": "TARDE",
                    "alunos": {
                        "9": aluno("FUNDAMENTAL UMA RETIDA", "9", 1, json!({ "MATEMATICA": 3, "HISTORIA": 6 })),
                        "10": aluno("FUNDAMENTAL MANTIDO", "10", 2, json!({ "MATEMATICA": 3 }))
                    },
                    "conselho_final": {
                        "10": { "disciplinas": { "MATEMATICA": { "status": "apc", "quinto": 5 } } }
                    }
                })),
            ),
        ];
        let definicao = definicao_conselho_final_resultado();
        let gerar = |pares: &[(&str, &str)]| {
            let informados = pares
                .iter()
                .map(|(id, valor)| (id.to_string(), ValorExpressao::Texto(valor.to_string())))
                .collect::<BTreeMap<_, _>>();
            let parametros = resolver_parametros(&definicao, &informados);
            montar_secoes(&definicao, &turmas, "4", 5.0, &parametros).1
        };

        assert_eq!(gerar(&[]), 8, "todos com conselho final (sem fim de ano e inativo ficam de fora)");
        assert_eq!(gerar(&[("resultado", "Aprovado")]), 1);
        assert_eq!(gerar(&[("resultado", "Aprovado Parcialmente")]), 1);
        assert_eq!(gerar(&[("resultado", "Aprovado pelo Conselho")]), 2);
        assert_eq!(gerar(&[("resultado", "Retido")]), 2, "5 retidas + reter na confirmação");
        assert_eq!(gerar(&[("resultado", "Precisa de decisão")]), 1, "fundamental com retida");
        assert_eq!(gerar(&[("resultado", "Falta 5º conceito")]), 1);
        assert_eq!(gerar(&[("ciclo", "Ensino Fundamental")]), 2);

        let parametros = resolver_parametros(&definicao, &BTreeMap::new());
        let opcoes = calcular_opcoes_parametros(&definicao, &turmas, "4", 5.0, &parametros);
        assert!(opcoes["resultado"].permite_todos);
        assert!(opcoes["resultado"].valores.contains(&"Aprovado Parcialmente".to_string()));
    }

    /// "Top Alunos" (ex-Top 60) agora aceita um parâmetro `quantidade_top`
    /// que sobrepõe o `limite_por_grupo` fixo da definição — prova que
    /// `limite_efetivo` realmente lê o parâmetro passado na hora de gerar,
    /// não só o valor gravado na definição.
    #[test]
    fn quantidade_top_por_parametro_sobrepoe_o_padrao() {
        let definicao = definicao_top60();
        let mut parametros = BTreeMap::new();
        parametros.insert("quantidade_top".to_string(), ValorExpressao::Numero(2.0));

        let turmas = vec![(PathBuf::from("fixture_top_alunos.json"), turma_top_alunos_fixture())];
        let (_, total_linhas, total_grupos, _) = montar_secoes(&definicao, &turmas, "1", 5.0, &parametros);

        assert_eq!(total_grupos, 1, "3 alunos noturnos deveriam cair num único grupo (período Noite)");
        assert_eq!(total_linhas, 2, "com quantidade_top=2 e 3 alunos com média, só os 2 melhores deveriam entrar");
    }

    fn campo(id: &str) -> ExpressaoNo {
        ExpressaoNo::Campo {
            campo_id: id.to_string(),
            parametro: None,
        }
    }

    fn campo_param(id: &str, parametro: &str) -> ExpressaoNo {
        ExpressaoNo::Campo {
            campo_id: id.to_string(),
            parametro: Some(parametro.to_string()),
        }
    }

    /// Réplica exata do que o construtor visual produziria pro pedido "top
    /// 20 alunos com melhor nota de Matemática, EM noturno" — usada tanto
    /// pra provar que o motor consegue expressar isso quanto pra pegar
    /// lacunas reais no registro de campos/executor (foi assim que achei os
    /// dois bugs corrigidos junto com este teste: faltava o campo de nota
    /// por disciplina, e `limite_por_grupo` sem `campo` de agrupamento era
    /// ignorado).
    fn definicao_top20_matematica_em_noturno() -> ReportDefinition {
        ReportDefinition {
            id: "top20_matematica_em_noturno".to_string(),
            nome: "Top 20 — Matemática (EM Noturno)".to_string(),
            descricao: "Os 20 alunos com melhor nota em Matemática, turmas de Ensino Médio no período noturno.".to_string(),
            autor: None,
            embutido: false,
            fonte: FiltroTurmas {
                periodos: vec!["NOITE".to_string()],
                ciclos: vec!["EM".to_string()],
                ..Default::default()
            },
            parametros: vec![],
            secoes: vec![SecaoRelatorio {
                titulo: None,
                fonte_linhas: FonteLinhas::PorAluno,
                filtros: GrupoFiltros {
                    combinador: Combinador::E,
                    condicoes: vec![FiltroCondicao {
                        campo: campo_param("nota_disciplina_bimestre", "MATEMATICA"),
                        operador: Operador::NaoVazio,
                        valor: None,
                    }],
                },
                colunas: vec![
                    ColunaRelatorio {
                        id: "numero".to_string(),
                        rotulo: "Nº".to_string(),
                        expressao: campo("aluno_numero_chamada"),
                        largura: None,
                        alinhamento: Alinhamento::Centro,
                        oculta: false,
                    },
                    ColunaRelatorio {
                        id: "nome".to_string(),
                        rotulo: "Aluno".to_string(),
                        expressao: campo("aluno_nome"),
                        largura: None,
                        alinhamento: Alinhamento::Esquerda,
                        oculta: false,
                    },
                    ColunaRelatorio {
                        id: "turma".to_string(),
                        rotulo: "Turma".to_string(),
                        expressao: campo("turma_rotulo"),
                        largura: None,
                        alinhamento: Alinhamento::Centro,
                        oculta: false,
                    },
                    ColunaRelatorio {
                        id: "nota".to_string(),
                        rotulo: "Nota em Matemática".to_string(),
                        expressao: campo_param("nota_disciplina_bimestre", "MATEMATICA"),
                        largura: None,
                        alinhamento: Alinhamento::Centro,
                        oculta: false,
                    },
                ],
                ordenacao: vec![OrdenacaoRelatorio {
                    coluna_id: "nota".to_string(),
                    decrescente: true,
                }],
                agrupamento: AgrupamentoRelatorio {
                    campo: None,
                    limite_por_grupo: Some(20),
                    limite_parametro: None,
                    ordem_grupos: None,
                },
            }],
            blocos: Vec::new(),
            formato_saida: FormatoSaida::Docx,
        }
    }

    /// 25 alunos ativos com nota de Matemática distinta (pra cortar o top 20
    /// de verdade, não só passar por ter poucos alunos), mais um inativo e
    /// um sem nota de Matemática — os dois não deveriam entrar. Fixture em
    /// memória: mesma razão da `turma_top_alunos_fixture` acima.
    fn turma_top20_matematica_fixture() -> TurmaArquivo {
        let mut alunos = serde_json::Map::new();
        for i in 0..25 {
            alunos.insert(
                i.to_string(),
                json!({
                    "nome": format!("ALUNO {i:02}"),
                    "ativo": true,
                    "numero_chamada": i + 1,
                    "medias": { "1": { "MATEMATICA": 10.0 - (i as f64) * 0.3 } }
                }),
            );
        }
        alunos.insert(
            "inativo".to_string(),
            json!({ "nome": "ALUNO INATIVO", "ativo": false, "numero_chamada": 99, "medias": { "1": { "MATEMATICA": 10.0 } } }),
        );
        alunos.insert(
            "sem_nota".to_string(),
            json!({ "nome": "ALUNO SEM NOTA", "ativo": true, "numero_chamada": 100, "medias": { "1": { "PORTUGUES": 8.0 } } }),
        );
        turma_fixture(json!({
            "codigo": "1ª Série A",
            "ano": 2026,
            "serie": "1ª Série",
            "periodo": "NOITE",
            "ciclo": "EM",
            "alunos": Value::Object(alunos)
        }))
    }

    #[test]
    fn top20_matematica_em_noturno_roda_e_respeita_o_limite_sem_agrupamento() {
        let definicao = definicao_top20_matematica_em_noturno();
        let turmas = vec![(PathBuf::from("fixture_top20.json"), turma_top20_matematica_fixture())];
        let (secoes, total_linhas, total_grupos, _) = montar_secoes(&definicao, &turmas, "1", 5.0, &BTreeMap::new());

        assert_eq!(total_linhas, 20, "25 alunos ativos com nota deveriam ser cortados em exatamente 20 (o inativo e o sem nota ficam de fora)");
        assert_eq!(total_grupos, 1, "sem campo de agrupamento, tudo cai num bloco só");

        let (_, linhas) = &secoes[0].blocos[0];
        let notas: Vec<f64> = linhas
            .iter()
            .filter_map(|linha| linha.valores.iter().find(|(id, _)| id.as_str() == "nota"))
            .filter_map(|(_, valor)| valor.como_numero())
            .collect();
        assert_eq!(notas.len(), 20);
        let mut notas_ordenadas = notas.clone();
        notas_ordenadas.sort_by(|a, b| b.partial_cmp(a).unwrap());
        assert_eq!(notas, notas_ordenadas, "as linhas deveriam vir ordenadas por nota decrescente");
    }

    /// Réplica do que o construtor visual produziria pro relatório de
    /// "Estacionados na Expansão" (ver plano da feature): filtro composto
    /// (NãoVazio + MenorIgual + MaiorIgual) sobre os novos campos, ordenado
    /// decrescente. Prova que os `campo_id` de expansão existem em
    /// `buscar_campo` (um id digitado errado cairia silenciosamente em
    /// Nulo, não erro) e que o pipeline inteiro — filtro, ordenação,
    /// prévia — roda sem panicar mesmo sem nenhum aluno do fixture ter
    /// dado de expansão (0 linhas é esperado aqui; o teste não afirma
    /// contagem, só ausência de erro).
    #[test]
    fn relatorio_de_estacionados_na_expansao_roda_de_ponta_a_ponta() {
        let definicao = ReportDefinition {
            id: "estacionados_expansao".to_string(),
            nome: "Estacionados na Expansão".to_string(),
            descricao: "Alunos do noturno sem avanço recente nas disciplinas de expansão.".to_string(),
            autor: None,
            embutido: false,
            fonte: FiltroTurmas { periodos: vec!["NOITE".to_string()], ..Default::default() },
            parametros: vec![],
            secoes: vec![SecaoRelatorio {
                titulo: None,
                fonte_linhas: FonteLinhas::PorAluno,
                filtros: GrupoFiltros {
                    combinador: Combinador::E,
                    condicoes: vec![
                        FiltroCondicao { campo: campo("expansao_progresso_atual"), operador: Operador::NaoVazio, valor: None },
                        FiltroCondicao {
                            campo: campo("expansao_progresso_delta_recente"),
                            operador: Operador::MenorIgual,
                            valor: Some(ExpressaoNo::Literal { valor: ValorExpressao::Numero(2.0) }),
                        },
                        FiltroCondicao {
                            campo: campo("expansao_dias_sem_acesso"),
                            operador: Operador::MaiorIgual,
                            valor: Some(ExpressaoNo::Literal { valor: ValorExpressao::Numero(7.0) }),
                        },
                    ],
                },
                colunas: vec![
                    ColunaRelatorio {
                        id: "nome".to_string(),
                        rotulo: "Aluno".to_string(),
                        expressao: campo("aluno_nome"),
                        largura: None,
                        alinhamento: Alinhamento::Esquerda,
                        oculta: false,
                    },
                    ColunaRelatorio {
                        id: "dias".to_string(),
                        rotulo: "Dias sem Acesso".to_string(),
                        expressao: campo("expansao_dias_sem_acesso"),
                        largura: None,
                        alinhamento: Alinhamento::Centro,
                        oculta: false,
                    },
                ],
                ordenacao: vec![OrdenacaoRelatorio { coluna_id: "dias".to_string(), decrescente: true }],
                agrupamento: AgrupamentoRelatorio { campo: None, limite_por_grupo: None, limite_parametro: None, ordem_grupos: None },
            }],
            blocos: Vec::new(),
            formato_saida: FormatoSaida::Docx,
        };

        let preview = pre_visualizar_relatorio(&definicao, "1", &BTreeMap::new(), 50)
            .expect("relatório com campos de expansão deveria rodar sem erro mesmo sem dado real no fixture");
        assert!(!preview.is_empty(), "deveria ter ao menos uma seção montada");

        let resultado = executar_relatorio(&definicao, "1", &BTreeMap::new())
            .expect("gerar o docx também deveria rodar sem erro");
        let _ = std::fs::remove_file(&resultado.caminho);
    }

    /// Mesma consulta do teste acima, mas com `blocos` preenchido (o que o
    /// construtor de blocos novo produz) e passando por cabeçalho, texto,
    /// tabela, quebra de página, assinaturas e parâmetros — prova que o
    /// caminho novo dos 4 renderers roda de ponta a ponta sem entrar em
    /// pânico e sem sair vazio, não só o caminho antigo (direto em `secoes`)
    /// que os outros testes já cobrem.
    fn definicao_com_blocos(formato: FormatoSaida) -> ReportDefinition {
        use super::super::definicao::{BlocoRelatorio, ConteudoBloco};

        let mut definicao = definicao_top20_matematica_em_noturno();
        definicao.formato_saida = formato;
        definicao.blocos = vec![
            BlocoRelatorio { id: "blk_1".to_string(), ativo: true, conteudo: ConteudoBloco::Cabecalho },
            BlocoRelatorio {
                id: "blk_2".to_string(),
                ativo: true,
                conteudo: ConteudoBloco::Texto {
                    titulo: Some("Apresentação".to_string()),
                    corpo: "Lista referente ao {bimestre}.".to_string(),
                    tamanho_titulo: 14,
                    tamanho_corpo: 11,
                },
            },
            BlocoRelatorio { id: "blk_3".to_string(), ativo: true, conteudo: ConteudoBloco::Tabela { secao_index: 0 } },
            BlocoRelatorio { id: "blk_4".to_string(), ativo: true, conteudo: ConteudoBloco::QuebraPagina },
            BlocoRelatorio { id: "blk_4b".to_string(), ativo: true, conteudo: ConteudoBloco::Espacador { linhas: 2 } },
            BlocoRelatorio {
                id: "blk_5".to_string(),
                ativo: true,
                conteudo: ConteudoBloco::Assinaturas { nomes: vec!["Direção".to_string(), "Coordenação".to_string()] },
            },
            BlocoRelatorio { id: "blk_6".to_string(), ativo: true, conteudo: ConteudoBloco::Parametros },
            // Bloco desligado: não deve aparecer no arquivo final nem quebrar nada.
            BlocoRelatorio {
                id: "blk_7".to_string(),
                ativo: false,
                conteudo: ConteudoBloco::Texto {
                    titulo: None,
                    corpo: "Não deveria aparecer.".to_string(),
                    tamanho_titulo: 14,
                    tamanho_corpo: 11,
                },
            },
        ];
        definicao
    }

    #[test]
    fn relatorio_com_blocos_gera_arquivo_nao_vazio_nos_4_formatos() {
        for formato in [FormatoSaida::Docx, FormatoSaida::Xlsx, FormatoSaida::Csv, FormatoSaida::Pdf] {
            let definicao = definicao_com_blocos(formato.clone());
            let resultado = executar_relatorio(&definicao, "2", &BTreeMap::new())
                .unwrap_or_else(|erro| panic!("formato {formato:?} deveria gerar o relatório sem erro: {erro}"));
            let tamanho = fs::metadata(&resultado.caminho)
                .unwrap_or_else(|erro| panic!("formato {formato:?}: arquivo gerado deveria existir ({erro})"))
                .len();
            assert!(tamanho > 0, "formato {formato:?}: arquivo gerado não deveria ficar vazio");
            let _ = fs::remove_file(&resultado.caminho);
        }
    }

    /// Configura uma imagem de cabeçalho de teste no lugar em que
    /// `localizar_imagem_cabecalho` (docx.rs) procura, gera XLSX e PDF com o
    /// bloco Cabeçalho ativo e confere que a imagem realmente foi embutida —
    /// no XLSX, checando o zip por um arquivo em `xl/media/`; no PDF,
    /// comparando o tamanho do arquivo com/sem a imagem configurada (uma
    /// imagem de verdade embutida deveria pesar bem mais do que sem ela).
    /// Sempre restaura o estado anterior da pasta de imagens, mesmo se um
    /// assert falhar no meio.
    #[test]
    fn cabecalho_com_imagem_institucional_aparece_no_xlsx_e_no_pdf() {
        let pasta_imagens = data_dir().expect("data_dir deveria resolver em teste").join("imagens");
        fs::create_dir_all(&pasta_imagens).expect("deveria conseguir criar a pasta de imagens");
        let caminho_imagem = pasta_imagens.join("cabecalho_ata.png");
        let backup = fs::read(&caminho_imagem).ok();

        let mut png_bytes = Vec::new();
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(40, 10, image::Rgb([200, 30, 30])))
            .write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageOutputFormat::Png)
            .expect("deveria conseguir codificar o PNG de teste");
        fs::write(&caminho_imagem, &png_bytes).expect("deveria conseguir escrever a imagem de teste");

        // Usa um bimestre incomum (não usado pelos outros testes) e lê/apaga
        // cada arquivo logo depois de gerar, antes do próximo — o nome do
        // arquivo só tem precisão de segundo (`id_bimN_AAAAMMDD_HHMMSS`), e
        // duas gerações da mesma definição no mesmo segundo colidiriam no
        // mesmo caminho, fazendo uma sobrescrever a outra antes da leitura.
        let resultado_xlsx = executar_relatorio(&definicao_com_blocos(FormatoSaida::Xlsx), "9", &BTreeMap::new());
        let tamanho_xlsx = resultado_xlsx.as_ref().ok().map(|r| (r.caminho.clone(), fs::read(&r.caminho)));
        if let Ok(r) = &resultado_xlsx {
            let _ = fs::remove_file(&r.caminho);
        }

        let resultado_pdf_com_imagem = executar_relatorio(&definicao_com_blocos(FormatoSaida::Pdf), "9", &BTreeMap::new());
        let bytes_pdf_com_imagem = resultado_pdf_com_imagem.as_ref().ok().and_then(|r| fs::read(&r.caminho).ok());
        if let Ok(r) = &resultado_pdf_com_imagem {
            let _ = fs::remove_file(&r.caminho);
        }

        // Restaura a pasta de imagens ANTES de qualquer assert, pra nunca
        // deixar a imagem de teste pra trás mesmo se algo falhar abaixo —
        // restaura o backup se havia uma imagem antes, ou apaga a de teste
        // se a pasta estava vazia.
        match &backup {
            Some(bytes) => {
                fs::write(&caminho_imagem, bytes).ok();
            }
            None => {
                fs::remove_file(&caminho_imagem).ok();
            }
        }

        let (_, bytes_xlsx) = tamanho_xlsx.expect("xlsx com cabeçalho deveria gerar sem erro");
        let bytes_xlsx = bytes_xlsx.expect("deveria conseguir ler o xlsx gerado antes de apagar");
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes_xlsx)).expect("xlsx gerado deveria ser um zip válido");
        let tem_media = (0..zip.len()).any(|i| zip.by_index(i).map(|arq| arq.name().starts_with("xl/media/")).unwrap_or(false));
        assert!(tem_media, "xlsx com bloco Cabeçalho ativo e imagem configurada deveria ter a imagem em xl/media/");

        // Compara tamanho de arquivo é frágil aqui (o peso do PDF é dominado
        // pela fonte do sistema embutida, que pode variar de execução pra
        // execução) — em vez disso, procura no PDF bruto a marca de um
        // XObject de imagem, que só aparece quando há mesmo uma imagem
        // embutida no documento. Não testamos o caminho "sem imagem" aqui:
        // `localizar_imagem_cabecalho` tem vários locais de fallback (ver
        // docx.rs) além do que este teste configura, então "sem imagem
        // nenhuma" não é um estado que dá pra garantir isoladamente num
        // ambiente de teste que pode ter uma imagem real configurada em
        // outro desses locais.
        let bytes_pdf_com_imagem = bytes_pdf_com_imagem.expect("pdf com imagem deveria ter sido gerado e lido");
        let tem_marca_de_imagem = bytes_pdf_com_imagem.windows(b"/Image".len()).any(|janela| janela == b"/Image");
        assert!(
            tem_marca_de_imagem,
            "pdf com bloco Cabeçalho ativo e imagem configurada deveria ter um XObject /Image embutido"
        );
    }
}
