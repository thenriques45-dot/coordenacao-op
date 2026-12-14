// O "valor" de uma condição de filtro no construtor, do jeito do campo
// escolhido: Sim/Não para campos verdadeiro/falso, número para notas e
// frequências, e para campos de texto uma lista com os valores que existem
// nos dados (turmas, séries, níveis da AvD, indicação do pré-conselho...) —
// antes era sempre uma caixa de texto onde era preciso digitar o valor
// exatamente como está gravado, ou o filtro não achava nada.
//
// Também é daqui que o filtro vira "escolhido na hora de gerar" (um
// parâmetro) sem precisar passar pelo bloco Parâmetros.

import { useState, type ReactNode } from "react";
import { EditorExpressao } from "./EditorExpressao";
import {
  CampoRelatorioInfo,
  DefinicaoParametro,
  ExpressaoNo,
  FiltroCondicao,
  valorExpressaoParaTexto,
} from "./tipos";

const OUTRO = "__outro__";

export function ValorFiltro({
  condicao,
  campos,
  parametros,
  disciplinas,
  valoresDados,
  onMudar,
  onEscolherAoGerar,
  onUsarValorFixo,
}: {
  condicao: FiltroCondicao;
  campos: CampoRelatorioInfo[];
  parametros: DefinicaoParametro[];
  disciplinas: string[];
  /** Valores que o campo tem nos dados de hoje (vazio = campo aberto demais ou sem dados). */
  valoresDados: string[];
  onMudar: (novo: ExpressaoNo) => void;
  onEscolherAoGerar: () => void;
  onUsarValorFixo: () => void;
}) {
  const [modoAvancado, setModoAvancado] = useState(false);
  const valor: ExpressaoNo = condicao.valor ?? { tipo: "literal", valor: { tipo: "texto", valor: "" } };
  const campoNo = condicao.campo;
  const campoInfo = campoNo.tipo === "campo" ? campos.find((c) => c.id === campoNo.campo_id) : undefined;
  const textoAtual = valor.tipo === "literal" ? valorExpressaoParaTexto(valor.valor) : "";
  // Valor fora da lista continua aparecendo na própria lista (marcado);
  // a caixa de texto só abre quando a pessoa pede "Outro (digitar)".
  const [digitando, setDigitando] = useState(false);

  if (valor.tipo === "parametro") {
    const parametro = parametros.find((p) => p.id === valor.id);
    return (
      <div className="cb-valor-filtro">
        <span className="cb-valor-filtro-gerar">
          🔤 Escolhido na hora de gerar{parametro ? `: "${parametro.rotulo}"` : ""}
        </span>
        {!parametro && (
          <select value={valor.id} onChange={(e) => onMudar({ tipo: "parametro", id: e.target.value })}>
            <option value="">Selecione um parâmetro...</option>
            {parametros.map((p) => (
              <option key={p.id} value={p.id}>{p.rotulo}</option>
            ))}
          </select>
        )}
        <button type="button" className="editor-expressao-remover" onClick={onUsarValorFixo}>
          usar valor fixo
        </button>
      </div>
    );
  }

  if (modoAvancado || valor.tipo !== "literal" || !campoInfo) {
    return (
      <div className="cb-valor-filtro">
        <EditorExpressao no={valor} onMudar={onMudar} campos={campos} parametros={parametros} disciplinas={disciplinas} />
        {valor.tipo === "literal" && campoInfo && (
          <button type="button" className="editor-expressao-remover" onClick={() => setModoAvancado(false)}>
            ↩️ modo simples
          </button>
        )}
      </div>
    );
  }

  let entrada: ReactNode;
  if (campoInfo.tipo === "booleano") {
    const atual = valor.valor.tipo === "booleano" ? valor.valor.valor : textoAtual === "true";
    entrada = (
      <select value={String(atual)} onChange={(e) => onMudar({ tipo: "literal", valor: { tipo: "booleano", valor: e.target.value === "true" } })}>
        <option value="true">Sim</option>
        <option value="false">Não</option>
      </select>
    );
  } else if (campoInfo.tipo === "numero" || campoInfo.tipo === "percentual") {
    entrada = (
      <input
        type="number"
        placeholder={campoInfo.tipo === "percentual" ? "ex.: 75" : "ex.: 5"}
        value={textoAtual}
        onChange={(e) =>
          onMudar({
            tipo: "literal",
            valor: e.target.value === "" ? { tipo: "texto", valor: "" } : { tipo: "numero", valor: Number(e.target.value) },
          })
        }
      />
    );
  } else if (valoresDados.length > 0 && !digitando) {
    const fora = textoAtual !== "" && !valoresDados.includes(textoAtual);
    entrada = (
      <select
        value={textoAtual}
        onChange={(e) => {
          if (e.target.value === OUTRO) {
            setDigitando(true);
            return;
          }
          onMudar({ tipo: "literal", valor: { tipo: "texto", valor: e.target.value } });
        }}
      >
        <option value="">Escolha...</option>
        {fora && <option value={textoAtual}>{textoAtual} (não encontrado nos dados)</option>}
        {valoresDados.map((opcao) => (
          <option key={opcao} value={opcao}>{opcao}</option>
        ))}
        <option value={OUTRO}>Outro (digitar)...</option>
      </select>
    );
  } else {
    entrada = (
      <>
        <input
          type="text"
          placeholder="valor"
          value={textoAtual}
          onChange={(e) => onMudar({ tipo: "literal", valor: { tipo: "texto", valor: e.target.value } })}
        />
        {valoresDados.length > 0 && (
          <button type="button" className="editor-expressao-remover" onClick={() => setDigitando(false)}>
            Escolher da lista
          </button>
        )}
      </>
    );
  }

  return (
    <div className="cb-valor-filtro">
      <span className="editor-expressao-linha">{entrada}</span>
      <span className="editor-expressao-linha">
        <button
          type="button"
          className="editor-expressao-remover"
          onClick={onEscolherAoGerar}
          title="Em vez de um valor fixo, a pessoa escolhe este valor numa lista na hora de gerar o relatório"
        >
          🔤 escolher na hora de gerar
        </button>
        <button
          type="button"
          className="editor-expressao-remover"
          onClick={() => setModoAvancado(true)}
          title="Comparar com um cálculo, outro campo ou outro tipo de bloco"
        >
          🔧 comparar com cálculo
        </button>
      </span>
    </div>
  );
}

/** Valor inicial da condição quando o campo muda — Sim para verdadeiro/falso,
 * vazio para o resto (a lista/caixa pede o valor). */
export function valorInicialParaCampo(campo: CampoRelatorioInfo | undefined): ExpressaoNo {
  if (campo?.tipo === "booleano") return { tipo: "literal", valor: { tipo: "booleano", valor: true } };
  return { tipo: "literal", valor: { tipo: "texto", valor: "" } };
}
