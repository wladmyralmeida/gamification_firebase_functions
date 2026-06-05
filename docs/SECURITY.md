# Segurança

A premissa central deste template é **server-authoritative**: o progresso e as
recompensas são decididos pelo servidor, nunca pelo cliente. O cliente só
**reporta** atividades e **pede** resgates — ele não escolhe quanto ganha, de
quem é o progresso, nem escreve nos docs de gamificação.

## Modelo server-authoritative

### O uid vem sempre do token, nunca do payload

Todos os callables resolvem o usuário via `req.auth.uid` (token verificado pelo
Firebase Auth), através do guard `requireAuthUid`. O payload do cliente **não
carrega uid** — é impossível um usuário reportar atividade ou resgatar
recompensa em nome de outro.

```typescript
export function requireAuthUid(req: CallableRequest<unknown>): string {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Autenticação necessária.');
  return req.auth.uid; // do token, não do data
}
```

### A recompensa vem do catálogo, nunca do payload

`claimReward` recebe apenas `{ missionId }`. O valor da recompensa é lido da
`MissionDef` na config (servidor), não de um campo do cliente. Mesmo que o
cliente envie `rewardXp: 999999`, ele é ignorado.

### O cliente não escreve progresso direto

`reportActivity` aceita só `{ type, eventId? }`. O quanto cada atividade avança
(`+1`) e quais missões/conquistas ela toca são resolvidos no servidor a partir
do `activityMap` — o cliente não escolhe alvos nem incrementos.

## Camadas implementadas

### 1. App Check obrigatório nos callables

Os três callables (`ensureMissions`, `reportActivity`, `claimReward`) usam
`enforceAppCheck: true`. Requests sem um token App Check válido são rejeitados
**antes** do handler rodar — barra clientes não-oficiais (scripts, apps
modificados) de bater nas functions.

```typescript
export const reportActivity = onCall(
  { region: gamificationConfig.region, enforceAppCheck: true },
  async (req) => { /* ... */ },
);
```

Habilite App Check no Console Firebase e registre o provider do seu app
(Play Integrity / DeviceCheck / reCAPTCHA) antes de subir tráfego real.

### 2. Auth obrigatório

Acima do App Check (que valida o *app*), `requireAuthUid` valida o *usuário*.
Sem `req.auth` → `unauthenticated`. As duas camadas são complementares: App Check
prova que é o app de verdade; Auth prova qual usuário.

### 3. Idempotência (sem crédito duplo)

| Caminho | Anchor de idempotência |
|---|---|
| `reportActivity` | `users/{uid}/activity_events/{eventId}` — se já existe, transação inteira vira no-op. **Passe um `eventId` estável** por ocorrência para evitar dupla contagem em retries. |
| `claimReward` | o flag `isClaimed` do `MissionDoc` — se já resgatada, retorna `{ alreadyClaimed: true }` sem creditar de novo. |
| conquistas | o flag `unlocked` do `AchievementDoc` — desbloqueada não re-incrementa nem re-credita. |

Tudo num **único commit atômico** (`runTransaction`): no `claimReward`, marcar
resgatado + creditar saldo + escrever audit acontecem juntos ou nada acontece.

### 4. Validação Zod de input

Cada callable valida o payload com Zod antes de processar. Inputs malformados
viram `HttpsError('invalid-argument')`. Um `type` desconhecido no `reportActivity`
também é `invalid-argument` (não `internal`), porque é erro de wiring do cliente,
não falha do servidor.

### 5. Config validada no boot (fail-fast)

`validateConfig` roda em `src/index.ts` antes de qualquer function ser
registrada. Config malformada (ex: `activityMap` apontando para missão
inexistente) **quebra o deploy**, não vaza para runtime. Veja
[CONFIGURATION.md](CONFIGURATION.md) → Validação.

## Regras do Firestore — CRÍTICO

As Cloud Functions usam o **Admin SDK**, que **ignora** as Security Rules. As
regras existem para barrar o **cliente**. Sem elas, qualquer usuário autenticado
pode escrever direto nas suas próprias subcoleções de gamificação e se
auto-conceder XP/moedas — contornando todo o modelo server-authoritative.

**Bloqueie escrita do cliente** nas subcoleções de gamificação. Leitura do
próprio progresso é OK; escrita, nunca:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    match /users/{uid} {

      // Progresso: o dono LÊ, mas só o servidor (Admin SDK) ESCREVE.
      match /missions/{missionId} {
        allow read: if request.auth != null && request.auth.uid == uid;
        allow write: if false;
      }
      match /achievements/{achievementId} {
        allow read: if request.auth != null && request.auth.uid == uid;
        allow write: if false;
      }

      // Carteira: leitura do dono; escrita só pelo servidor.
      match /wallet/{doc} {                 // ajuste se mudar wallet.balancePath
        allow read: if request.auth != null && request.auth.uid == uid;
        allow write: if false;
      }
      match /wallet_transactions/{txId} {
        allow read: if request.auth != null && request.auth.uid == uid;
        allow write: if false;
      }

      // Anchors de idempotência: opacos ao cliente.
      match /activity_events/{eventId} {
        allow read, write: if false;
      }
    }
  }
}
```

> `allow write: if false` cobre create/update/delete e **não afeta** o Admin SDK
> das Functions. Se você mudar `wallet.balancePath`, ajuste o `match` da carteira.

## Segredos

Gamificação **não requer nenhum segredo** — não há token de API externo, e o modo
`callable` da carteira chama outra Cloud Function do mesmo projeto. O `.env.example`
existe só para documentar isso.

**Se você adicionar um provedor externo** (ex: integrar a uma loja de terceiros),
siga o padrão do template de pagamentos: `defineSecret('NOME')` no controller e
`firebase functions:secrets:set NOME` — **nunca** `process.env` nem valor
hardcoded. O segredo fica no Google Secret Manager (IAM + audit log), carrega só
na execução da function, e não vai pro `.env` deployado.

## Checklist antes de subir tráfego real

- [ ] App Check habilitado no projeto e provider registrado no app
- [ ] Regras do Firestore bloqueiam escrita do cliente em `missions`,
      `achievements`, carteira (`wallet.balancePath`) e `wallet_transactions`
- [ ] Regra da carteira casa com o `wallet.balancePath` configurado
- [ ] Cliente passa `eventId` estável em `reportActivity` (evita dupla contagem)
- [ ] `region` do cliente == `gamificationConfig.region`
- [ ] `npm run lint` + `npm test` passam (config válida, engines verdes)
- [ ] Se `wallet.mode: 'callable'`, o branch stub em `claimReward` foi
      implementado (senão claims falham com `unimplemented`)
- [ ] Nenhum segredo hardcoded (no template não há nenhum a setar)

## O que NUNCA commitar

- `.env` com valores reais (use `.env.example` para documentar nomes)
- Qualquer credencial de service account
- Logs de produção que possam conter tokens de Auth/App Check
