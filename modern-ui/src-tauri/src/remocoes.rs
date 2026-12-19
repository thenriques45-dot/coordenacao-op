// Identidade da turma e registro de turmas removidas, levados pela
// sincronização (etapa 1 da nova sincronização, dezembro de 2026).
//
// Até a 4.12.5 a sincronização só somava: uma turma excluída (ou renomeada)
// num computador voltava pela cópia de qualquer colega que ainda a tivesse,
// e a mesma turma gravada com nomes de arquivo diferentes ("S_rie", "Serie")
// virava duas. Aqui:
//
// - `id_turma` é a identidade da turma: ano + código normalizado (sem
//   acentos, maiúsculas), a mesma chave com que desduplicar_turmas_por_codigo
//   une as grafias diferentes de nome de arquivo. Não depende do nome do
//   arquivo, e todos os computadores chegam à mesma identidade sem combinar
//   nada.
// - `dados/remocoes.json` guarda, por identidade, se a turma foi removida e
//   quando. Esse arquivo viaja com os dados institucionais; ao receber, os
//   dois registros são unidos (vence a marcação mais recente) e as turmas
//   marcadas como removidas saem do que chegou.
// - Criar (ou renomear para) uma turma com identidade marcada desfaz a
//   marcação, com data mais nova, e essa volta também viaja.

use crate::*;

use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
};

pub(crate) const ARQUIVO_REMOCOES: &str = "remocoes.json";

/// Marcação de uma turma no registro. `removida: false` com data mais nova
/// desfaz uma remoção anterior (a turma foi criada de novo de propósito).
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub(crate) struct MarcaRemocao {
    pub(crate) em: String,
    pub(crate) removida: bool,
    /// Código como estava na turma, só para quem abrir o arquivo entender.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) codigo: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub(crate) struct RegistroRemocoes {
    #[serde(default)]
    pub(crate) turmas: BTreeMap<String, MarcaRemocao>,
}

/// Identidade da turma: `"<ano>:<código normalizado>"`.
pub(crate) fn id_turma(ano: i64, codigo: &str) -> String {
    format!("{ano}:{}", normalizar_texto_basico(codigo))
}

/// Identidade a partir do conteúdo de um arquivo de turma.
pub(crate) fn id_turma_de_valor(dados: &Value) -> Option<String> {
    let ano = dados.get("ano").and_then(Value::as_i64)?;
    let codigo = dados.get("codigo").and_then(Value::as_str)?;
    Some(id_turma(ano, codigo))
}

fn ler_turma_valor(caminho: &Path) -> Option<Value> {
    let bytes = fs::read(caminho).ok()?;
    serde_json::from_str::<Value>(sem_lixo_no_fim(&String::from_utf8_lossy(&bytes))).ok()
}

pub(crate) fn agora_utc() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn ler_registro_remocoes(caminho: &Path) -> RegistroRemocoes {
    fs::read(caminho)
        .ok()
        .and_then(|bytes| serde_json::from_str(sem_lixo_no_fim(&String::from_utf8_lossy(&bytes))).ok())
        .unwrap_or_default()
}

pub(crate) fn gravar_registro_remocoes(caminho: &Path, registro: &RegistroRemocoes) -> io::Result<()> {
    if let Some(pai) = caminho.parent() {
        fs::create_dir_all(pai)?;
    }
    let texto = serde_json::to_string_pretty(registro).map_err(|e| io::Error::other(e.to_string()))?;
    escrever_json_atomicamente(caminho, &texto)
}

/// Une dois registros: por turma, vence a marcação mais recente. No empate
/// exato vence a remoção, igual em todos os computadores.
pub(crate) fn mesclar_registros_remocoes(local: &RegistroRemocoes, recebido: &RegistroRemocoes) -> RegistroRemocoes {
    let mut resultado = local.clone();
    for (id, marca) in &recebido.turmas {
        let vence = match resultado.turmas.get(id) {
            None => true,
            Some(atual) => marca.em > atual.em || (marca.em == atual.em && marca.removida && !atual.removida),
        };
        if vence {
            resultado.turmas.insert(id.clone(), marca.clone());
        }
    }
    resultado
}

fn marcar(id: String, removida: bool, codigo: Option<String>) -> Result<(), String> {
    let caminho = data_dir().map_err(|e| e.to_string())?.join(ARQUIVO_REMOCOES);
    let mut registro = ler_registro_remocoes(&caminho);
    if !removida && !registro.turmas.contains_key(&id) {
        return Ok(());
    }
    registro.turmas.insert(id, MarcaRemocao { em: agora_utc(), removida, codigo });
    gravar_registro_remocoes(&caminho, &registro).map_err(|e| e.to_string())
}

/// Anota que a turma deste arquivo foi removida neste computador.
pub(crate) fn registrar_remocao_turma(dados: &Value) -> Result<(), String> {
    let Some(id) = id_turma_de_valor(dados) else { return Ok(()) };
    let codigo = dados.get("codigo").and_then(Value::as_str).map(str::to_string);
    marcar(id, true, codigo)
}

/// A turma foi criada (ou renomeada para esta identidade) neste computador:
/// desfaz uma remoção anterior, se houver.
pub(crate) fn cancelar_remocao_turma(ano: i64, codigo: &str) -> Result<(), String> {
    marcar(id_turma(ano, codigo), false, Some(codigo.to_string()))
}

fn arquivos_turma(pasta: &Path, saida: &mut Vec<PathBuf>) -> io::Result<()> {
    if !pasta.is_dir() {
        return Ok(());
    }
    for entrada in fs::read_dir(pasta)? {
        let caminho = entrada?.path();
        if caminho.is_dir() {
            arquivos_turma(&caminho, saida)?;
            continue;
        }
        let nome = caminho.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if nome.starts_with("turma_") && nome.ends_with(".json") && !eh_copia_de_conflito_sync(&caminho) {
            saida.push(caminho);
        }
    }
    Ok(())
}

/// Apaga de `persistidos` as turmas marcadas como removidas. Devolve quantas.
pub(crate) fn aplicar_remocoes_na_pasta(persistidos: &Path, registro: &RegistroRemocoes) -> io::Result<usize> {
    if !registro.turmas.values().any(|m| m.removida) {
        return Ok(0);
    }
    let mut arquivos = Vec::new();
    arquivos_turma(persistidos, &mut arquivos)?;
    let mut removidas = 0;
    for caminho in arquivos {
        let Some(id) = ler_turma_valor(&caminho).as_ref().and_then(id_turma_de_valor) else { continue };
        if registro.turmas.get(&id).is_some_and(|m| m.removida) {
            fs::remove_file(&caminho)?;
            removidas += 1;
        }
    }
    Ok(removidas)
}

/// Chamado no recebimento, com o que chegou já montado em `temporario`:
/// une o registro local ao recebido, grava o resultado em `temporario` (que
/// vira `dados/`) e tira dali as turmas removidas.
pub(crate) fn aplicar_registro_recebido(destino: &Path, temporario: &Path) -> io::Result<usize> {
    let local = ler_registro_remocoes(&destino.join(ARQUIVO_REMOCOES));
    let recebido = ler_registro_remocoes(&temporario.join(ARQUIVO_REMOCOES));
    let unido = mesclar_registros_remocoes(&local, &recebido);
    if unido.turmas.is_empty() {
        let _ = fs::remove_file(temporario.join(ARQUIVO_REMOCOES));
        return Ok(0);
    }
    gravar_registro_remocoes(&temporario.join(ARQUIVO_REMOCOES), &unido)?;
    aplicar_remocoes_na_pasta(&temporario.join("persistidos"), &unido)
}

#[cfg(test)]
mod testes {
    use super::*;

    fn marca(em: &str, removida: bool) -> MarcaRemocao {
        MarcaRemocao { em: em.into(), removida, codigo: None }
    }

    #[test]
    fn identidade_ignora_acento_caixa_e_nome_do_arquivo() {
        assert_eq!(id_turma(2026, "1ª Série B"), id_turma(2026, "1a SERIE B"));
        assert_ne!(id_turma(2026, "1ª Série B"), id_turma(2025, "1ª Série B"));
        assert_ne!(id_turma(2026, "1ª Série B"), id_turma(2026, "1ª Série C"));
    }

    #[test]
    fn marcacao_mais_recente_vence_e_empate_fica_com_a_remocao() {
        let mut a = RegistroRemocoes::default();
        a.turmas.insert("x".into(), marca("2026-12-01T10:00:00.000Z", true));
        a.turmas.insert("y".into(), marca("2026-12-05T10:00:00.000Z", false));
        let mut b = RegistroRemocoes::default();
        b.turmas.insert("x".into(), marca("2026-12-02T10:00:00.000Z", false));
        b.turmas.insert("y".into(), marca("2026-12-05T10:00:00.000Z", true));
        let ab = mesclar_registros_remocoes(&a, &b);
        let ba = mesclar_registros_remocoes(&b, &a);
        assert_eq!(ab, ba);
        assert!(!ab.turmas["x"].removida);
        assert!(ab.turmas["y"].removida);
    }

}
