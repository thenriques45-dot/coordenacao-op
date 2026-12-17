// Alunos fictícios ("de teste") misturados às turmas reais.
//
// Em outubro de 2026 a 1ª Série C, a 2ª Série B e a 3ª Série A ganharam
// 26/32/27 alunos inventados (ALICE ROCHA MENDES, YASMIN CARVALHO REIS...),
// com chave de 12 dígitos e notas lançadas com nomes de disciplina escritos
// à mão ("Arte", "Educação Física") em vez do formato do mapão da SED
// ("ARTE", "EDUCACAO FISICA"). A origem nunca foi achada. Eles foram
// apagados no PC do Thiago, mas a sincronização nunca apaga aluno (só une),
// e em dezembro um computador do grupo que ainda tinha as cópias antigas
// publicou de novo: os alunos voltaram e a carga horária da 1ª C ficou com as
// duas grafias de cada disciplina. Resultado na ata: colunas repetidas
// (ARTE/ARTE, BIO/BIO...) e números de chamada repetidos.
//
// Aqui o app reconhece e tira esses dados sozinho — na abertura e em todo
// merge de arquivo de turma (sincronização, pendrive, turmas duplicadas) —,
// então uma cópia antiga vinda de outro computador não os traz de volta.
//
// Regras (conferidas nos arquivos reais de todas as turmas: nenhuma chave de
// aluno real tem esse formato, e nenhum aluno real tem nota com disciplina em
// minúsculas):
// - Aluno fictício = chave com exatamente 12 dígitos sem zero à esquerda (RA
//   real fica com 13 caracteres, ex. "0001106444772" ou "000123456789X") E
//   pelo menos uma nota com nome de disciplina que não está em maiúsculas.
//   As duas condições juntas; uma só não basta.
// - Carga horária: chave que não está em maiúsculas é passada para a grafia
//   do mapão (maiúsculas, sem acento) quando essa disciplina existe na turma
//   (em outra carga ou nas notas de aluno real); senão é descartada. Se o
//   bimestre já tem a grafia do mapão, fica a do mapão.

use crate::*;

use serde_json::Value;
use std::{
    collections::BTreeSet,
    fs, io,
    path::{Path, PathBuf},
};

fn tem_minuscula(texto: &str) -> bool {
    texto.chars().any(char::is_lowercase)
}

fn chave_de_aluno_ficticio(chave: &str) -> bool {
    chave.len() == 12
        && chave.chars().all(|c| c.is_ascii_digit())
        && !chave.starts_with('0')
}

fn tem_nota_com_disciplina_minuscula(aluno: &Value) -> bool {
    aluno
        .get("medias")
        .and_then(Value::as_object)
        .map(|bimestres| {
            bimestres
                .values()
                .filter_map(Value::as_object)
                .any(|notas| notas.keys().any(|disciplina| tem_minuscula(disciplina)))
        })
        .unwrap_or(false)
}

/// Período e ciclo que o app grava vêm sempre em maiúsculas ("NOITE", "EM",
/// "INTEGRAL (9 HORAS)"). As cópias com dados fictícios trouxeram "Manhã" e
/// "Ensino Médio" escritos à mão — foi assim que a 1ª Série C (noturno) virou
/// "manhã" em dezembro e sumiu dos relatórios filtrados pelo noturno. Um valor
/// assim nunca deve passar por cima de um valor no padrão do app.
pub(crate) fn configuracao_turma_fora_do_padrao(valor: Option<&Value>) -> bool {
    match valor {
        Some(Value::String(texto)) => tem_minuscula(texto),
        _ => false,
    }
}

pub(crate) fn configuracao_turma_no_padrao(valor: Option<&Value>) -> bool {
    match valor {
        Some(Value::String(texto)) => !texto.trim().is_empty() && !tem_minuscula(texto),
        _ => false,
    }
}

pub(crate) fn eh_aluno_ficticio(chave: &str, aluno: &Value) -> bool {
    chave_de_aluno_ficticio(chave) && tem_nota_com_disciplina_minuscula(aluno)
}

/// Tira os alunos fictícios e acerta a grafia da carga horária. Devolve
/// `true` se mudou alguma coisa.
pub(crate) fn remover_dados_ficticios_turma(turma: &mut Value) -> bool {
    let Some(obj) = turma.as_object_mut() else { return false };
    let mut mudou = false;

    // 1) Alunos fictícios.
    if let Some(alunos) = obj.get_mut("alunos").and_then(Value::as_object_mut) {
        let ficticios: Vec<String> = alunos
            .iter()
            .filter(|(chave, aluno)| eh_aluno_ficticio(chave, aluno))
            .map(|(chave, _)| chave.clone())
            .collect();
        for chave in ficticios {
            alunos.remove(&chave);
            mudou = true;
        }
    }

    // 2) Disciplinas conhecidas na grafia do mapão: chaves em maiúsculas da
    // carga horária e das notas dos alunos que ficaram.
    let mut conhecidas: BTreeSet<String> = BTreeSet::new();
    if let Some(cargas) = obj.get("carga_horaria").and_then(Value::as_object) {
        for carga in cargas.values().filter_map(Value::as_object) {
            conhecidas.extend(carga.keys().filter(|k| !tem_minuscula(k)).cloned());
        }
    }
    if let Some(alunos) = obj.get("alunos").and_then(Value::as_object) {
        for aluno in alunos.values() {
            if let Some(bimestres) = aluno.get("medias").and_then(Value::as_object) {
                for notas in bimestres.values().filter_map(Value::as_object) {
                    conhecidas.extend(notas.keys().filter(|k| !tem_minuscula(k)).cloned());
                }
            }
        }
    }
    let grafia_mapao = |disciplina: &str| -> Option<String> {
        let alvo = normalizar_texto_basico(disciplina);
        conhecidas
            .iter()
            .find(|c| normalizar_texto_basico(c) == alvo)
            .cloned()
    };

    // 3) Carga horária: passa para a grafia do mapão ou descarta.
    if let Some(cargas) = obj.get_mut("carga_horaria").and_then(Value::as_object_mut) {
        for carga in cargas.values_mut().filter_map(Value::as_object_mut) {
            let fora_do_padrao: Vec<String> =
                carga.keys().filter(|k| tem_minuscula(k)).cloned().collect();
            for chave in fora_do_padrao {
                let valor = carga.remove(&chave).unwrap_or(Value::Null);
                mudou = true;
                if let Some(certa) = grafia_mapao(&chave) {
                    carga.entry(certa).or_insert(valor);
                }
            }
        }
    }

    mudou
}

fn coletar_turmas(pasta: &Path, saida: &mut Vec<PathBuf>) -> io::Result<()> {
    for entrada in fs::read_dir(pasta)? {
        let caminho = entrada?.path();
        if caminho.is_dir() {
            coletar_turmas(&caminho, saida)?;
            continue;
        }
        let Some(nome) = caminho.file_name().and_then(|n| n.to_str()) else { continue };
        if nome.starts_with("turma_") && nome.ends_with(".json") && !eh_copia_de_conflito_sync(&caminho) {
            saida.push(caminho);
        }
    }
    Ok(())
}

/// Versão em disco: limpa todas as turmas de `pasta` (recursivo) e regrava
/// só as que mudaram. Devolve quantas turmas foram regravadas.
pub(crate) fn remover_dados_ficticios_na_pasta(pasta: &Path) -> io::Result<usize> {
    if !pasta.is_dir() {
        return Ok(0);
    }
    let mut caminhos = Vec::new();
    coletar_turmas(pasta, &mut caminhos)?;
    let mut alteradas = 0;
    for caminho in caminhos {
        let Ok(texto) = fs::read_to_string(&caminho) else { continue };
        let Ok(mut valor) = serde_json::from_str::<Value>(sem_lixo_no_fim(&texto)) else { continue };
        if remover_dados_ficticios_turma(&mut valor) {
            let novo = serde_json::to_string_pretty(&valor)
                .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;
            escrever_json_atomicamente(&caminho, &novo)?;
            alteradas += 1;
        }
    }
    Ok(alteradas)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn turma_contaminada() -> Value {
        json!({
            "codigo": "1ª Série C",
            "ano": 2026,
            "carga_horaria": {
                "1": { "Arte": 40.0, "Projeto de Vida": 40.0, "Sociologia": 20.0 },
                "3": { "ARTE": 0.0, "Arte": 40.0, "EDUCACAO FISICA": 20.0, "Educação Física": 40.0 }
            },
            "alunos": {
                "0001106444772": {
                    "nome": "ALUNO REAL", "ativo": true, "numero_chamada": 1,
                    "medias": { "1": { "ARTE": 7.0, "PROJETO DE VIDA": 8.0 } }
                },
                "000123456789X": {
                    "nome": "OUTRO REAL", "ativo": false, "numero_chamada": 2,
                    "medias": { "1": { "ARTE": 3.0 } }
                },
                "229692978016": {
                    "nome": "ALICE ROCHA MENDES", "ativo": false, "numero_chamada": 1,
                    "medias": { "1": { "Arte": 6.0, "Sociologia": 5.0 } }
                }
            }
        })
    }

    #[test]
    fn remove_aluno_ficticio_e_mantem_os_reais() {
        let mut turma = turma_contaminada();
        assert!(remover_dados_ficticios_turma(&mut turma));
        let alunos = turma["alunos"].as_object().unwrap();
        assert_eq!(alunos.len(), 2);
        assert!(alunos.contains_key("0001106444772"));
        assert!(alunos.contains_key("000123456789X"));
        assert!(!alunos.contains_key("229692978016"));
    }

    #[test]
    fn carga_fica_so_na_grafia_do_mapao() {
        let mut turma = turma_contaminada();
        remover_dados_ficticios_turma(&mut turma);
        // Bimestre 1 só tinha a grafia errada: vira a do mapão quando a
        // disciplina existe na turma; Sociologia (só dos fictícios) sai.
        assert_eq!(turma["carga_horaria"]["1"], json!({ "ARTE": 40.0, "PROJETO DE VIDA": 40.0 }));
        // Bimestre 3 já tinha as duas: fica a do mapão, com o valor dela.
        assert_eq!(turma["carga_horaria"]["3"], json!({ "ARTE": 0.0, "EDUCACAO FISICA": 20.0 }));
    }

    #[test]
    fn idempotente_e_nao_mexe_em_turma_limpa() {
        let mut turma = turma_contaminada();
        remover_dados_ficticios_turma(&mut turma);
        let limpa = turma.clone();
        assert!(!remover_dados_ficticios_turma(&mut turma));
        assert_eq!(turma, limpa);
    }

    #[test]
    fn so_chave_de_12_digitos_nao_basta() {
        // Chave com cara de fictícia, mas notas no formato do mapão: fica.
        let mut turma = json!({
            "alunos": { "229692978016": { "nome": "X", "medias": { "1": { "ARTE": 5.0 } } } }
        });
        assert!(!remover_dados_ficticios_turma(&mut turma));
        // Disciplina minúscula, mas RA real (13 caracteres): fica.
        let mut turma = json!({
            "alunos": { "0001106444772": { "nome": "Y", "medias": { "1": { "Arte": 5.0 } } } }
        });
        assert!(!remover_dados_ficticios_turma(&mut turma));
    }

    #[test]
    fn merge_com_copia_antiga_nao_traz_os_ficticios_de_volta() {
        let mut local = turma_contaminada();
        remover_dados_ficticios_turma(&mut local);
        let mesclado = mesclar_arquivo_turma(&local, &turma_contaminada());
        let alunos = mesclado["alunos"].as_object().unwrap();
        assert!(!alunos.contains_key("229692978016"));
        assert!(mesclado["carga_horaria"]["1"].get("Arte").is_none());
    }

    #[test]
    fn periodo_escrito_a_mao_nao_apaga_o_noturno() {
        let local = json!({ "codigo": "1ª Série C", "periodo": "NOITE", "ciclo": "EM", "alunos": {} });
        let antiga = json!({ "codigo": "1ª Série C", "periodo": "Manhã", "ciclo": "Ensino Médio", "alunos": {} });
        let mesclado = mesclar_arquivo_turma(&local, &antiga);
        assert_eq!(mesclado["periodo"], "NOITE");
        assert_eq!(mesclado["ciclo"], "EM");
        // Valor no padrão do app que chega de outro computador continua valendo
        // (mudança de período feita por um colega).
        let colega = json!({ "codigo": "1ª Série C", "periodo": "TARDE", "alunos": {} });
        assert_eq!(mesclar_arquivo_turma(&local, &colega)["periodo"], "TARDE");
        // E o valor certo corrige um local escrito à mão.
        assert_eq!(mesclar_arquivo_turma(&antiga, &local)["periodo"], "NOITE");
    }
}
