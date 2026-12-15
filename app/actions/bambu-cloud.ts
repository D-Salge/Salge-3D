"use server";

import { headers } from "next/headers";
import db from "@/lib/db";
import { exigirPerfil } from "@/lib/session";
import { registrarAuditoria } from "@/lib/auditoria";
import { criarAutenticacao, salvarCloud } from "@/lib/bambu-cloud.mjs";

declare global {
  var __salgeLoginCloud: ReturnType<typeof criarAutenticacao> | undefined;
}

const mensagens: Record<string, string> = {
  FORBIDDEN: "Somente administradores podem gerenciar a Bambu Cloud.",
  UNAUTHORIZED: "Entre novamente no ERP.",
  LIMITE: "Aguarde antes de tentar novamente. O envio de código tem intervalo de um minuto.",
  DADOS: "Confira o endereço de e-mail.",
  DESAFIO: "A verificação expirou. Recomece a conexão.",
  VERIFICACAO: "Confira os dados ou o código de verificação e tente novamente.",
  EXPIRADA: "A Bambu recusou o login. Confira os dados da conta.",
  BLOQUEADA: "A Bambu bloqueou a solicitação. Tente novamente mais tarde.",
  CSRF: "Não foi possível validar o segundo fator. Tente entrar com um código por e-mail.",
};

type Pedido =
  | { acao: "iniciar"; email: string; senha: string }
  | { acao: "confirmar"; desafio: string; codigo: string }
  | { acao: "desconectar" };

export async function gerenciarBambuCloud(input: Pedido): Promise<{
  success: boolean;
  etapa: "conectada" | "desconectada" | "email" | "tfa" | "erro";
  mensagem: string;
  desafio?: string;
}> {
  try {
    const { tenantId, usuarioId } = await exigirPerfil(["admin"]);
    const origem = (await headers()).get("origin");
    if (!origem || !/^https:\/\//.test(origem) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origem))
      return { success: false, etapa: "erro", mensagem: "Use o ERP por HTTPS ou no próprio computador em localhost." };
    const login = globalThis.__salgeLoginCloud ??= criarAutenticacao();
    const chave = `${tenantId}:${usuarioId}`;
    const sair = input.acao === "desconectar";
    let token: string | undefined;
    if (!sair) {
      const resposta = await login.autenticar(chave, input);
      if (resposta.etapa === "email" || resposta.etapa === "tfa") {
        return { success: true, etapa: resposta.etapa, desafio: resposta.desafio,
          mensagem: resposta.etapa === "email" ? "Digite o código enviado pela Bambu ao seu e-mail." : "Digite o código do aplicativo autenticador." };
      }
      token = resposta.token;
      if (!token) throw Error("VERIFICACAO");
    }
    db.transaction(() => {
      if (sair) {
        login.cancelar(chave);
        db.prepare("DELETE FROM bambu_cloud_previas WHERE tenant_id=?").run(tenantId);
        db.prepare("DELETE FROM bambu_cloud WHERE tenant_id=?").run(tenantId);
      } else {
        salvarCloud(db, tenantId, token);
      }
      registrarAuditoria(db, {
        tenantId, usuarioId, entidade: "BambuCloud",
        acao: sair ? "DESCONECTAR_BAMBU_CLOUD" : "CONECTAR_BAMBU_CLOUD",
        descricao: sair ? "Conta Bambu desconectada do ERP." : "Conta Bambu conectada ao ERP.",
      });
    })();
    return sair
      ? { success: true, etapa: "desconectada", mensagem: "Conta desconectada. O monitoramento local continua ativo." }
      : { success: true, etapa: "conectada", mensagem: "Conta conectada. Buscando prévias das impressões ativas." };
  } catch (e) {
    return { success: false, etapa: "erro", mensagem: mensagens[e instanceof Error ? e.message : ""] ?? "Falha ao conectar à Bambu Cloud. Tente novamente mais tarde." };
  }
}
