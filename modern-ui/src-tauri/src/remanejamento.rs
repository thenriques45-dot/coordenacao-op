// Aluno remanejado de turma dentro da escola (ex.: 9º A -> 9º E depois do
// 2º bimestre). A importação de alunos deixa uma cópia `ativo: false` na
// turma de origem, com as notas/faltas dos bimestres em que ele estava lá, e
// cria o registro ativo na turma nova, que só recebe notas dos mapões dali em
// diante. Resultado: o boletim, a ficha e as estatísticas da turma nova
// mostravam o aluno sem o 1º/2º bimestre, e a coordenação precisava voltar à
// turma antiga para consultar.
//
// Aqui os bimestres que faltam no registro ativo são copiados da cópia
// inativa do mesmo RA, desde que seja do MESMO ano letivo e da MESMA série
// (ex.: 9º Ano A e 9º Ano E). Essa trava existe porque já houve RA casando
// com aluno de outra série (mapão de expansão da 3ª série caindo num aluno
// da 2ª B): progressão parcial ou turma de outra série nunca entra aqui.
//
// Regras:
// - Só preenche bimestre que o registro ativo ainda não tem (nem nota nem
//   falta). O que veio do mapão da turma nova sempre vence.
// - A cópia na turma de origem não muda: ela continua inativa e fora das
//   estatísticas da turma antiga, como já era.
// - O registro ativo ganha `bimestres_outra_turma` ({"1": "9º Ano A", ...})
//   para a ficha avisar de onde vieram aquelas notas, e para um bimestre já
//   trazido não ser reenviado de volta se o aluno voltar para a turma antiga.
// - Idempotente: rodar de novo não muda nada.
// - Disciplinas de fora da grade da turma nova NÃO vêm junto (4.12.3). Caso
//   real: aluna trocou de uma 1ª série com um conjunto de expansões
//   (Aprofundamento de Filosofia/Geografia/Sociologia, Atualidades) para
//   outra com expansões diferentes (Arte e Mídias Digitais, Oratória e
//   Liderança, Projeto de Vida). As expansões antigas viravam linhas no
//   conselho final, na ata e no boletim da turma nova. Regra do Thiago: se a
//   turma nova tem a mesma disciplina, a nota vem; se não tem, fica só na
//   cópia inativa da turma antiga. "Grade da turma nova" = disciplinas que
//   os mapões dela trouxeram (regulares, expansões e carga horária) e as que
//   os próprios alunos dela têm lançadas (sem contar bimestres trazidos).
//   Dados já trazidos antes dessa regra são limpos do mesmo jeito.

use crate::*;

use serde_json::{Map, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs, io,
    path::{Path, PathBuf},
};

pub(crate) const CAMPO_BIMESTRES_OUTRA_TURMA: &str = "bimestres_outra_turma";

const BIMESTRES: [&str; 4] = ["1", "2", "3", "4"];

// Destes, os que dentro do bimestre são chaveados por disciplina.
const CAMPOS_POR_DISCIPLINA: [&str; 4] = [
    "medias",
    "frequencia",
    "compensacao_ausencias",
    "ajustes_medias_conselho",
];

// Campos do aluno organizados por bimestre que vão junto com ele.
const CAMPOS_POR_BIMESTRE: [&str; 7] = [
    "medias",
    "frequencia",
    "compensacao_ausencias",
    "ajustes_medias_conselho",
    "encaminhamentos_conselho",
    "deliberados_conselho",
    "tarefas",
];

fn ativo(info: &Value) -> bool {
    info.get("ativo").and_then(Value::as_bool).unwrap_or(true)
}

fn identidade_ra(matricula: &str) -> String {
    normalizar_matricula_elegiveis(matricula.to_string())
        .trim_start_matches('0')
        .to_string()
}

/// Ano letivo + série normalizada. Sem o campo `serie`, usa o código sem a
/// última palavra ("9º Ano A" -> "9º Ano").
fn chave_serie(turma: &Value) -> Option<(i64, String)> {
    let ano = turma.get("ano").and_then(Value::as_i64)?;
    let serie = turma
        .get("serie")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            let codigo = turma.get("codigo").and_then(Value::as_str)?.trim();
            let (inicio, _) = codigo.rsplit_once(char::is_whitespace)?;
            Some(inicio.trim().to_string())
        })?;
    let serie = normalizar_texto_basico(&serie);
    if serie.is_empty() {
        return None;
    }
    Some((ano, serie))
}

fn chave_disciplina(nome: &str) -> String {
    normalizar_texto_basico(nome)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Disciplinas da grade da turma (chave normalizada): o que os mapões dela
/// trouxeram (`disciplinas_regulares`, `disciplinas_expansao`, carga
/// horária) e o que os alunos dela têm lançado, sem contar bimestres
/// trazidos de outra turma. Vazio quando a turma ainda não tem nada
/// importado: aí nada é filtrado.
pub(crate) fn disciplinas_da_grade(turma: &Value) -> BTreeSet<String> {
    let mut grade = BTreeSet::new();
    for campo in ["disciplinas_regulares", "disciplinas_expansao"] {
        if let Some(lista) = turma.get(campo).and_then(Value::as_array) {
            grade.extend(lista.iter().filter_map(Value::as_str).map(chave_disciplina));
        }
    }
    if let Some(carga) = turma.get("carga_horaria").and_then(Value::as_object) {
        for por_bimestre in carga.values().filter_map(Value::as_object) {
            grade.extend(por_bimestre.keys().map(|k| chave_disciplina(k)));
        }
    }
    if let Some(alunos) = turma.get("alunos").and_then(Value::as_object) {
        for info in alunos.values() {
            let Some(medias) = info.get("medias").and_then(Value::as_object) else { continue };
            for (bimestre, por_disc) in medias {
                if bimestre_veio_de_outra_turma(info, bimestre) {
                    continue;
                }
                if let Some(por_disc) = por_disc.as_object() {
                    grade.extend(por_disc.keys().map(|k| chave_disciplina(k)));
                }
            }
        }
    }
    grade.retain(|k| !k.is_empty());
    grade
}

/// Valor de um campo por disciplina sem as disciplinas de fora da grade.
fn filtrar_por_grade(valor: &Value, grade: Option<&BTreeSet<String>>) -> Value {
    match (valor, grade) {
        (Value::Object(mapa), Some(grade)) if !grade.is_empty() => Value::Object(
            mapa.iter()
                .filter(|(disc, _)| grade.contains(&chave_disciplina(disc)))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect(),
        ),
        _ => valor.clone(),
    }
}

/// Tira, dos bimestres trazidos de outra turma, as disciplinas que não são
/// da grade da turma atual (dados gravados antes da 4.12.3). A cópia
/// inativa na turma antiga continua com tudo. Devolve se algo mudou.
pub(crate) fn remover_disciplinas_de_fora_da_grade(info: &mut Value, grade: &BTreeSet<String>) -> bool {
    if grade.is_empty() {
        return false;
    }
    let bimestres: Vec<String> = info
        .get(CAMPO_BIMESTRES_OUTRA_TURMA)
        .and_then(Value::as_object)
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default();
    let mut mudou = false;
    for bimestre in &bimestres {
        for campo in CAMPOS_POR_DISCIPLINA {
            let Some(mapa) = info
                .get_mut(campo)
                .and_then(|m| m.get_mut(bimestre.as_str()))
                .and_then(Value::as_object_mut)
            else {
                continue;
            };
            let antes = mapa.len();
            mapa.retain(|disc, _| grade.contains(&chave_disciplina(disc)));
            mudou |= mapa.len() != antes;
        }
    }
    mudou
}

fn mapa_nao_vazio(valor: Option<&Value>) -> bool {
    match valor {
        Some(Value::Object(m)) => !m.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Null) | None => false,
        Some(_) => true,
    }
}

/// O aluno já tem lançamento próprio (nota ou falta) neste bimestre?
fn tem_bimestre(info: &Value, bimestre: &str) -> bool {
    ["medias", "frequencia"]
        .iter()
        .any(|campo| mapa_nao_vazio(info.get(*campo).and_then(|m| m.get(bimestre))))
}

fn bimestre_veio_de_outra_turma(info: &Value, bimestre: &str) -> bool {
    info.get(CAMPO_BIMESTRES_OUTRA_TURMA)
        .and_then(|m| m.get(bimestre))
        .is_some()
}

fn quantidade_notas(info: &Value, bimestre: &str) -> usize {
    info.get("medias")
        .and_then(|m| m.get(bimestre))
        .and_then(Value::as_object)
        .map(|m| m.len())
        .unwrap_or(0)
}

fn ultima_data(info: &Value, bimestre: &str) -> String {
    info.get("medias")
        .and_then(|m| m.get(bimestre))
        .and_then(Value::as_object)
        .map(|m| {
            m.values()
                .filter_map(|v| v.get("em").and_then(Value::as_str))
                .max()
                .unwrap_or("")
                .to_string()
        })
        .unwrap_or_default()
}

/// Copia para `destino` os bimestres que ele não tem, vindos das cópias
/// inativas em `origens` (rótulo da turma, registro do aluno). Devolve se
/// algo mudou. Com `grade`, só vêm as disciplinas que a turma de destino
/// também tem (ver disciplinas_da_grade).
pub(crate) fn completar_bimestres_do_aluno(
    destino: &mut Value,
    origens: &[(String, &Value)],
    grade: Option<&BTreeSet<String>>,
) -> bool {
    let mut mudou = false;
    for bimestre in BIMESTRES {
        if tem_bimestre(destino, bimestre) {
            continue;
        }
        // Entre as turmas de onde ele saiu, a que tem esse bimestre lançado
        // de verdade (não trazido de uma terceira turma). Se mais de uma tem
        // (troca no meio do bimestre), vale a com mais notas e, empatando,
        // a lançada por último.
        let melhor = origens
            .iter()
            .filter(|(_, info)| tem_bimestre(info, bimestre) && !bimestre_veio_de_outra_turma(info, bimestre))
            .max_by(|(_, a), (_, b)| {
                (quantidade_notas(a, bimestre), ultima_data(a, bimestre))
                    .cmp(&(quantidade_notas(b, bimestre), ultima_data(b, bimestre)))
            });
        let Some((rotulo, origem)) = melhor else {
            continue;
        };
        // O que viria, já sem as disciplinas de fora da grade. Se não sobrar
        // nota nem falta (ex.: o aluno só tinha expansões da turma antiga
        // naquele bimestre), o bimestre não é trazido.
        let valores: Vec<(&str, Value)> = CAMPOS_POR_BIMESTRE
            .iter()
            .filter_map(|campo| {
                let valor = origem.get(*campo).and_then(|m| m.get(bimestre))?;
                let valor = if CAMPOS_POR_DISCIPLINA.contains(campo) {
                    filtrar_por_grade(valor, grade)
                } else {
                    valor.clone()
                };
                mapa_nao_vazio(Some(&valor)).then_some((*campo, valor))
            })
            .collect();
        if !valores.iter().any(|(campo, _)| ["medias", "frequencia"].contains(campo)) {
            continue;
        }
        let Some(objeto) = destino.as_object_mut() else {
            return mudou;
        };
        for (campo, valor) in valores {
            if !mapa_nao_vazio(Some(&valor)) {
                continue;
            }
            let mapa = objeto
                .entry(campo.to_string())
                .or_insert_with(|| Value::Object(Map::new()));
            if !mapa.is_object() {
                *mapa = Value::Object(Map::new());
            }
            if let Some(mapa) = mapa.as_object_mut() {
                if !mapa_nao_vazio(mapa.get(bimestre)) {
                    mapa.insert(bimestre.to_string(), valor);
                }
            }
        }
        let marcas = objeto
            .entry(CAMPO_BIMESTRES_OUTRA_TURMA.to_string())
            .or_insert_with(|| Value::Object(Map::new()));
        if !marcas.is_object() {
            *marcas = Value::Object(Map::new());
        }
        if let Some(marcas) = marcas.as_object_mut() {
            marcas.insert(bimestre.to_string(), Value::String(rotulo.clone()));
        }
        mudou = true;
    }
    mudou
}

/// Aplica `completar_bimestres_do_aluno` a todas as turmas carregadas.
/// Devolve os índices das turmas que mudaram.
pub(crate) fn completar_bimestres_remanejados(turmas: &mut [Value]) -> Vec<usize> {
    // (ano, série, RA) -> [(índice da turma, matrícula como está no arquivo)]
    let mut inativos: BTreeMap<(i64, String, String), Vec<(usize, String)>> = BTreeMap::new();
    for (idx, turma) in turmas.iter().enumerate() {
        let Some((ano, serie)) = chave_serie(turma) else { continue };
        let Some(alunos) = turma.get("alunos").and_then(Value::as_object) else { continue };
        for (matricula, info) in alunos {
            if ativo(info) {
                continue;
            }
            let ra = identidade_ra(matricula);
            if ra.is_empty() {
                continue;
            }
            inativos
                .entry((ano, serie.clone(), ra))
                .or_default()
                .push((idx, matricula.clone()));
        }
    }
    let grades: Vec<BTreeSet<String>> = turmas.iter().map(disciplinas_da_grade).collect();
    let mut alteradas = Vec::new();

    // Limpa o que já tinha sido trazido de fora da grade (antes da 4.12.3).
    for (idx, turma) in turmas.iter_mut().enumerate() {
        let Some(alunos) = turma.get_mut("alunos").and_then(Value::as_object_mut) else { continue };
        for info in alunos.values_mut() {
            if ativo(info)
                && remover_disciplinas_de_fora_da_grade(info, &grades[idx])
                && !alteradas.contains(&idx)
            {
                alteradas.push(idx);
            }
        }
    }

    if inativos.is_empty() {
        return alteradas;
    }

    // Planeja primeiro (só leitura), aplica depois.
    let mut trabalhos: Vec<(usize, String, Vec<(String, Value)>)> = Vec::new();
    for (idx, turma) in turmas.iter().enumerate() {
        let Some((ano, serie)) = chave_serie(turma) else { continue };
        let Some(alunos) = turma.get("alunos").and_then(Value::as_object) else { continue };
        for (matricula, info) in alunos {
            if !ativo(info) {
                continue;
            }
            let ra = identidade_ra(matricula);
            if ra.is_empty() {
                continue;
            }
            let Some(candidatos) = inativos.get(&(ano, serie.clone(), ra)) else { continue };
            let origens: Vec<(String, Value)> = candidatos
                .iter()
                .filter(|(origem_idx, _)| *origem_idx != idx)
                .filter_map(|(origem_idx, origem_matricula)| {
                    let origem_turma = turmas.get(*origem_idx)?;
                    let registro = origem_turma.get("alunos")?.get(origem_matricula)?.clone();
                    let rotulo = origem_turma
                        .get("codigo")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    Some((rotulo, registro))
                })
                .collect();
            if origens.is_empty() {
                continue;
            }
            let falta_algum = BIMESTRES.iter().any(|b| {
                !tem_bimestre(info, b) && origens.iter().any(|(_, o)| tem_bimestre(o, b))
            });
            if falta_algum {
                trabalhos.push((idx, matricula.clone(), origens));
            }
        }
    }

    for (idx, matricula, origens) in trabalhos {
        let Some(info) = turmas
            .get_mut(idx)
            .and_then(|t| t.get_mut("alunos"))
            .and_then(|a| a.get_mut(&matricula))
        else {
            continue;
        };
        let refs: Vec<(String, &Value)> = origens.iter().map(|(r, v)| (r.clone(), v)).collect();
        if completar_bimestres_do_aluno(info, &refs, Some(&grades[idx])) && !alteradas.contains(&idx) {
            alteradas.push(idx);
        }
    }
    alteradas
}

fn coletar_arquivos_turma(pasta: &Path, saida: &mut Vec<PathBuf>) -> io::Result<()> {
    for entrada in fs::read_dir(pasta)? {
        let caminho = entrada?.path();
        if caminho.is_dir() {
            coletar_arquivos_turma(&caminho, saida)?;
            continue;
        }
        let Some(nome) = caminho.file_name().and_then(|n| n.to_str()) else { continue };
        if !nome.starts_with("turma_") || !nome.ends_with(".json") {
            continue;
        }
        if eh_copia_de_conflito_sync(&caminho) {
            continue;
        }
        saida.push(caminho);
    }
    Ok(())
}

/// Versão em disco: lê todos os arquivos de turma de `pasta` (recursivo),
/// completa os remanejados e regrava só as turmas que mudaram. Quem chama
/// já deve estar com a trava de dados (travar_dados).
pub(crate) fn completar_bimestres_remanejados_na_pasta(pasta: &Path) -> io::Result<usize> {
    if !pasta.is_dir() {
        return Ok(0);
    }
    let mut caminhos = Vec::new();
    coletar_arquivos_turma(pasta, &mut caminhos)?;
    let mut lidos: Vec<(PathBuf, Value)> = caminhos
        .into_iter()
        .filter_map(|caminho| {
            let texto = fs::read_to_string(&caminho).ok()?;
            let valor = serde_json::from_str::<Value>(sem_lixo_no_fim(&texto)).ok()?;
            Some((caminho, valor))
        })
        .collect();
    let mut valores: Vec<Value> = lidos.iter_mut().map(|(_, v)| std::mem::take(v)).collect();
    let alteradas = completar_bimestres_remanejados(&mut valores);
    for idx in &alteradas {
        let (caminho, _) = &lidos[*idx];
        let texto = serde_json::to_string_pretty(&valores[*idx])
            .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;
        escrever_json_atomicamente(caminho, &texto)?;
    }
    Ok(alteradas.len())
}

/// Atalho para a pasta de dados do app (dados/persistidos).
pub(crate) fn completar_bimestres_remanejados_dados() -> io::Result<usize> {
    completar_bimestres_remanejados_na_pasta(&data_dir()?.join("persistidos"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn turma(codigo: &str, serie: &str, ano: i64, alunos: Value) -> Value {
        json!({ "codigo": codigo, "serie": serie, "ano": ano, "alunos": alunos })
    }

    fn nota(v: f64) -> Value {
        json!({ "em": "2026-05-01T10:00:00-03:00", "por": "Thiago", "v": v })
    }

    #[test]
    fn traz_bimestres_anteriores_da_turma_de_origem() {
        let mut turmas = vec![
            turma("9º Ano A", "9º Ano", 2026, json!({
                "0001150196968": {
                    "nome": "JUNIOR BRAGA", "ativo": false,
                    "medias": { "1": { "MATEMATICA": nota(5.0) }, "2": { "MATEMATICA": nota(6.0) } },
                    "frequencia": { "1": { "MATEMATICA": 2 }, "2": { "MATEMATICA": 0 } },
                    "compensacao_ausencias": { "1": { "MATEMATICA": 0 }, "2": { "MATEMATICA": 0 } },
                    "encaminhamentos_conselho": { "2": [1, 3] }
                }
            })),
            turma("9º Ano E", "9º Ano", 2026, json!({
                "1150196968": {
                    "nome": "JUNIOR BRAGA", "ativo": true,
                    "medias": { "3": { "MATEMATICA": nota(7.0) } },
                    "frequencia": { "3": { "MATEMATICA": 1 } }
                }
            })),
        ];
        let alteradas = completar_bimestres_remanejados(&mut turmas);
        assert_eq!(alteradas, vec![1]);
        let junior = &turmas[1]["alunos"]["1150196968"];
        assert_eq!(junior["medias"]["1"]["MATEMATICA"]["v"], json!(5.0));
        assert_eq!(junior["medias"]["2"]["MATEMATICA"]["v"], json!(6.0));
        assert_eq!(junior["medias"]["3"]["MATEMATICA"]["v"], json!(7.0));
        assert_eq!(junior["frequencia"]["1"]["MATEMATICA"], json!(2));
        assert_eq!(junior["encaminhamentos_conselho"]["2"], json!([1, 3]));
        assert_eq!(junior[CAMPO_BIMESTRES_OUTRA_TURMA], json!({ "1": "9º Ano A", "2": "9º Ano A" }));
        // A cópia antiga continua igual e inativa.
        assert_eq!(turmas[0]["alunos"]["0001150196968"]["ativo"], json!(false));
        assert!(turmas[0]["alunos"]["0001150196968"].get(CAMPO_BIMESTRES_OUTRA_TURMA).is_none());

        // Rodar de novo não muda nada.
        assert!(completar_bimestres_remanejados(&mut turmas).is_empty());
    }

    #[test]
    fn nao_sobrescreve_bimestre_que_a_turma_nova_ja_tem() {
        let mut turmas = vec![
            turma("9º Ano A", "9º Ano", 2026, json!({
                "123": { "ativo": false, "medias": { "2": { "ARTE": nota(3.0) } } }
            })),
            turma("9º Ano E", "9º Ano", 2026, json!({
                "123": { "ativo": true, "medias": { "2": { "ARTE": nota(8.0) } } }
            })),
        ];
        assert!(completar_bimestres_remanejados(&mut turmas).is_empty());
        assert_eq!(turmas[1]["alunos"]["123"]["medias"]["2"]["ARTE"]["v"], json!(8.0));
    }

    #[test]
    fn nao_mistura_series_nem_anos_diferentes() {
        let mut turmas = vec![
            turma("3ª Série A", "3ª Série", 2026, json!({
                "123": { "ativo": false, "medias": { "1": { "ARTE": nota(3.0) } } }
            })),
            turma("9º Ano A", "9º Ano", 2025, json!({
                "123": { "ativo": false, "medias": { "1": { "ARTE": nota(4.0) } } }
            })),
            turma("2ª Série B", "2ª Série", 2026, json!({
                "123": { "ativo": true, "medias": { "3": { "ARTE": nota(8.0) } } }
            })),
        ];
        assert!(completar_bimestres_remanejados(&mut turmas).is_empty());
        assert!(turmas[2]["alunos"]["123"]["medias"].get("1").is_none());
    }

    #[test]
    fn serie_vem_do_codigo_quando_falta_o_campo() {
        let mut turmas = vec![
            json!({ "codigo": "9º Ano A", "ano": 2026, "alunos": {
                "123": { "ativo": false, "medias": { "1": { "ARTE": nota(3.0) } } }
            }}),
            json!({ "codigo": "9º Ano E", "ano": 2026, "alunos": {
                "123": { "ativo": true, "medias": {} }
            }}),
        ];
        assert_eq!(completar_bimestres_remanejados(&mut turmas), vec![1]);
    }

    #[test]
    fn bimestre_trazido_nao_volta_para_a_turma_antiga() {
        // Aluno foi do 9º A para o 9º E e voltou para o 9º A. O 9º E
        // (agora inativo) tem 1º/2º trazidos do 9º A e o 3º próprio.
        let mut turmas = vec![
            turma("9º Ano A", "9º Ano", 2026, json!({
                "123": { "ativo": true,
                    "medias": { "1": { "ARTE": nota(3.0) }, "2": { "ARTE": nota(4.0) } } }
            })),
            turma("9º Ano E", "9º Ano", 2026, json!({
                "123": { "ativo": false,
                    "medias": { "1": { "ARTE": nota(3.0) }, "2": { "ARTE": nota(4.0) }, "3": { "ARTE": nota(9.0) } },
                    "bimestres_outra_turma": { "1": "9º Ano A", "2": "9º Ano A" } }
            })),
        ];
        assert_eq!(completar_bimestres_remanejados(&mut turmas), vec![0]);
        let aluno = &turmas[0]["alunos"]["123"];
        assert_eq!(aluno["medias"]["3"]["ARTE"]["v"], json!(9.0));
        assert_eq!(aluno[CAMPO_BIMESTRES_OUTRA_TURMA], json!({ "3": "9º Ano E" }));
    }

    // Caso real (4.12.3): troca entre turmas da mesma série com conjuntos de
    // expansão diferentes. Base comum e expansão igual vêm; expansão que só
    // a turma antiga tem fica lá.
    fn turmas_com_expansoes(aluna_nova: Value) -> Vec<Value> {
        vec![
            json!({ "codigo": "1ª Série A", "serie": "1ª Série", "ano": 2026,
                "disciplinas_regulares": ["BIOLOGIA"],
                "disciplinas_expansao": ["APROFUNDAMENTO DE FILOSOFIA", "PROJETO DE VIDA"],
                "alunos": { "123": { "ativo": false,
                    "medias": { "2": { "BIOLOGIA": nota(4.0), "APROFUNDAMENTO DE FILOSOFIA": nota(8.0), "PROJETO DE VIDA": nota(9.0) } },
                    "frequencia": { "2": { "BIOLOGIA": 3, "APROFUNDAMENTO DE FILOSOFIA": 0, "PROJETO DE VIDA": 0 } },
                    "compensacao_ausencias": { "2": { "APROFUNDAMENTO DE FILOSOFIA": 0 } } } } }),
            json!({ "codigo": "1ª Série B", "serie": "1ª Série", "ano": 2026,
                "disciplinas_regulares": ["Biologia"],
                "disciplinas_expansao": ["ORATORIA E LIDERANCA", "PROJETO DE VIDA"],
                "carga_horaria": { "3": { "Biologia": 40, "ORATORIA E LIDERANCA": 20, "PROJETO DE VIDA": 20 } },
                "alunos": { "123": aluna_nova } }),
        ]
    }

    #[test]
    fn expansao_que_a_turma_nova_nao_tem_fica_na_turma_antiga() {
        let mut turmas = turmas_com_expansoes(json!({ "ativo": true,
            "medias": { "3": { "Biologia": nota(5.0), "ORATORIA E LIDERANCA": nota(9.0) } } }));
        assert_eq!(completar_bimestres_remanejados(&mut turmas), vec![1]);
        let aluna = &turmas[1]["alunos"]["123"];
        let bim2: Vec<&String> = aluna["medias"]["2"].as_object().unwrap().keys().collect();
        assert_eq!(bim2, vec!["BIOLOGIA", "PROJETO DE VIDA"]);
        assert!(aluna["frequencia"]["2"].get("APROFUNDAMENTO DE FILOSOFIA").is_none());
        assert!(aluna["compensacao_ausencias"].get("2").is_none());
        // A turma antiga continua com tudo.
        assert_eq!(turmas[0]["alunos"]["123"]["medias"]["2"]["APROFUNDAMENTO DE FILOSOFIA"]["v"], json!(8.0));
        assert!(completar_bimestres_remanejados(&mut turmas).is_empty());
    }

    #[test]
    fn limpa_expansao_trazida_antes_da_correcao() {
        let mut turmas = turmas_com_expansoes(json!({ "ativo": true,
            "medias": {
                "2": { "BIOLOGIA": nota(4.0), "APROFUNDAMENTO DE FILOSOFIA": nota(8.0), "PROJETO DE VIDA": nota(9.0) },
                "3": { "Biologia": nota(5.0) } },
            "frequencia": { "2": { "BIOLOGIA": 3, "APROFUNDAMENTO DE FILOSOFIA": 0 } },
            "bimestres_outra_turma": { "2": "1ª Série A" } }));
        assert_eq!(completar_bimestres_remanejados(&mut turmas), vec![1]);
        let aluna = &turmas[1]["alunos"]["123"];
        assert!(aluna["medias"]["2"].get("APROFUNDAMENTO DE FILOSOFIA").is_none());
        assert!(aluna["frequencia"]["2"].get("APROFUNDAMENTO DE FILOSOFIA").is_none());
        assert_eq!(aluna["medias"]["2"]["PROJETO DE VIDA"]["v"], json!(9.0));
        assert_eq!(aluna["medias"]["2"]["BIOLOGIA"]["v"], json!(4.0));
        assert!(completar_bimestres_remanejados(&mut turmas).is_empty());
    }

    #[test]
    fn bimestre_so_com_expansao_de_fora_nao_e_trazido() {
        let mut turmas = vec![
            turma("1ª Série A", "1ª Série", 2026, json!({
                "123": { "ativo": false, "medias": { "1": { "ATUALIDADES": nota(5.0) } } } })),
            turma("1ª Série B", "1ª Série", 2026, json!({
                "123": { "ativo": true, "medias": { "3": { "BIOLOGIA": nota(5.0) } } } })),
        ];
        assert!(completar_bimestres_remanejados(&mut turmas).is_empty());
        assert!(turmas[1]["alunos"]["123"].get(CAMPO_BIMESTRES_OUTRA_TURMA).is_none());
    }
}
