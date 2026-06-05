# Troubleshooting

Sintomas → diagnóstico. Lê os logs primeiro:
`firebase functions:log --only reportActivity` (troque pela function relevante).

## Validação da config

### "Deploy falha com ZodError mencionando `activityMap`"

**Sintoma:** `firebase deploy` falha com
`activityMap["..."] references unknown mission id "..."` (ou `achievement`).

**Causa:** uma entrada do `activityMap` aponta para um id que não existe nos
catálogos `missions`/`achievements`. Validado no boot (fail-fast).

**Fix:** corrija o id no `activityMap` **ou** adicione a missão/conquista
faltante ao catálogo. Os ids precisam casar exatamente (case-sensitive).

### "Deploy falha com `levelCurve must start at { level: 1, minXp: 0 }`"

**Causa:** o primeiro degrau do `levelCurve` não é `level: 1` / `minXp: 0`.

**Fix:** o degrau inicial é obrigatório nesse formato. Ajuste o primeiro item.

### "Deploy falha com `levelCurve.minXp must be strictly increasing`"

**Causa:** dois degraus com `minXp` igual ou fora de ordem. A curva precisa ser
monotonicamente crescente em `minXp` **e** `level`.

**Fix:** ordene a curva e garanta que cada degrau tem `minXp`/`level` maiores que
o anterior.

### "Deploy falha com `spendable currency "..." is not in currencies.known`"

**Causa:** `currencies.spendable` lista uma moeda ausente de `currencies.known`.
Invariante: `spendable ⊆ known`.

**Fix:** adicione a moeda a `known`, ou remova-a de `spendable`.

### "Deploy falha com `walletSeed currency "..." is not in currencies.known`"

**Causa:** `walletSeed` semeia uma moeda que não está em `currencies.known`.

**Fix:** adicione a moeda a `known` (e a `spendable` se for debitável).

### "Deploy falha com `duplicate mission id` / `duplicate achievement id`"

**Causa:** dois itens do catálogo com o mesmo `id`.

**Fix:** ids precisam ser únicos dentro de cada catálogo.

### "Deploy falha com `wallet.callableName is required when wallet.mode is "callable"`"

**Causa:** você setou `wallet.mode: 'callable'` mas não preencheu
`wallet.callableName`.

**Fix:** informe o nome da Cloud Function de carteira, ou volte para
`mode: 'firestore'`.

## Carteira / balancePath

### "Claim falha com `wallet.balancePath inválido`"

**Sintoma:** `failed-precondition` —
`wallet.balancePath inválido: "..." (deve apontar para um documento, com número par de segmentos)`.

**Causa:** `balancePath` precisa ser um path de **documento** (número par de
segmentos). `'wallet/balance'` ✓ (2 segmentos). `'wallet'` ✗ (path de coleção).
`'a/b/c'` ✗ (ímpar).

**Fix:** use um path com número par de segmentos, ex: `'wallet/balance'`,
`'economy/main'`, `'carteira/saldo'`.

### "Saldo não atualiza após o claim"

**Sintoma:** `claimReward` retorna sucesso, mas o doc de saldo não muda.

**Causa possível 1:** a regra do Firestore que você inspeciona aponta para um
path diferente do `wallet.balancePath`. (O Admin SDK ignora regras, então isso
não bloqueia o write — mas indica que você está olhando o doc errado no Console.)
- **Fix:** confira o `wallet.balancePath` da config e olhe `users/{uid}/<path>`.

**Causa possível 2:** a recompensa do catálogo é vazia (sem `rewardXp`/
`rewardCoins`/`rewardGems`). `computeRewardDeltas` faz no-op em deltas <= 0.
- **Fix:** confira a `MissionDef` correspondente tem recompensa > 0.

**Causa possível 3:** `wallet.mode: 'callable'` (stub não implementado).
- **Sintoma real:** o claim falha com `unimplemented`, não "sucesso silencioso".
- **Fix:** implemente o branch em `claim-reward.ts` ou use `mode: 'firestore'`.

### "Reward currency is not in currencies.known"

**Sintoma:** `internal` no claim; log
`reward currency "..." is not in currencies.known`.

**Causa:** uma `MissionDef`/`AchievementDef` (ou `extra`) credita uma moeda
ausente de `currencies.known`.

**Fix:** adicione a moeda a `known`. As três comuns (`coins`, `gems`, `xp`)
precisam estar em `known` se você usar `rewardCoins`/`rewardGems`/`rewardXp`.

## Codebase / deploy

### "Deploy colide: function name already exists / codebase conflict"

**Sintoma:** `firebase deploy` reclama de nome de function duplicado ou de
codebase ambíguo.

**Causa possível 1:** duas entradas em `firebase.json` com o mesmo `codebase`.
- **Fix:** cada bloco de `functions` precisa de um `codebase` único (ex:
  `default` e `gamification`).

**Causa possível 2:** outra codebase exporta uma function com o mesmo nome
(`reportActivity`, `claimReward`, etc.). Nomes de function são **globais** no
projeto, mesmo entre codebases.
- **Fix:** renomeie a function conflitante numa das codebases (re-exporte com
  outro nome em `src/index.ts`).

**Causa possível 3:** você fez deploy sem `--only functions:gamification` e
sobrescreveu/removeu functions de outra codebase.
- **Fix:** sempre faça deploy escopado: `firebase deploy --only functions:gamification`.

### "Migrei de outro codebase e as functions antigas sumiram"

**Causa:** `firebase deploy --only functions` (sem escopo) deleta functions que
não estão no source corrente.

**Fix:** sempre escope por codebase. Veja [SETUP.md](SETUP.md) → registrar no
`firebase.json`.

## Runtime / cliente

### "Cliente recebe `unauthenticated` mas o usuário está logado"

**Causa possível 1:** o cliente chama o callable sem ID token (não logado no
momento da chamada).

**Causa possível 2:** `region` do cliente diverge de `gamificationConfig.region`.
- **Fix (Flutter):** `FirebaseFunctions.instanceFor(region: 'us-central1')`
  precisa casar com a config.

### "Cliente recebe erro de App Check / `failed-precondition` ao chamar o callable"

**Causa:** App Check está `enforceAppCheck: true` mas o app não envia um token
válido (provider não registrado, ou ambiente de debug sem debug token).

**Fix:** registre o provider App Check no Console e, em dev, gere um debug token.
**Não** desligue `enforceAppCheck` para produção — veja [SECURITY.md](SECURITY.md).

### "reportActivity responde `invalid-argument`"

**Causa possível 1:** o `type` enviado não está no `activityMap`.
- **Diagnóstico:** log `reportActivity unknown/invalid type`.
- **Fix:** wire o `type` no `activityMap`, ou envie um `type` já registrado.

**Causa possível 2:** payload malformado (`type` ausente/vazio).
- **Fix:** envie `{ type: '<atividade>' }` com string não-vazia.

### "A mesma atividade contou duas vezes"

**Causa:** você chamou `reportActivity` sem `eventId`, então retries do cliente
aplicaram o progresso mais de uma vez.

**Fix:** passe um `eventId` estável por ocorrência (ex: id da partida + data). O
anchor `users/{uid}/activity_events/{eventId}` deduplica retries.

### "Claim retorna `alreadyClaimed: true` mas a UI mostra não resgatada"

**Causa:** o doc da missão tem `isClaimed: true` mas o cliente está com estado
stale. Idempotência funcionando — o servidor não credita de novo.

**Fix:** re-leia `users/{uid}/missions/{missionId}` no cliente para sincronizar a
UI.

### "Claim retorna `failed-precondition: Missão ainda não está completa`"

**Causa:** `current < target`. A missão não atingiu o alvo.

**Fix:** garanta que `reportActivity` foi chamado o suficiente para `current`
chegar ao `target` antes do claim.

## Reset diário (cron)

### "As missões não resetam no horário esperado"

**Causa possível 1:** `tz` errada. O `cron` é interpretado no timezone `tz` da
config.
- **Fix:** confira `cron`/`tz` em `gamification.config.ts`. Ex: `'every day 03:00'`
  + `'America/Sao_Paulo'`.

**Causa possível 2:** docs de missão legados (ids fora do catálogo atual) são
**pulados** de propósito — o rotation só toca docs cujo id pertence ao catálogo.
- **Diagnóstico:** log `dailyMissionRotation done` mostra `skipped > 0`.
- **Fix:** se quer resetar ids legados, adicione-os ao catálogo ou limpe-os.

### "dailyMissionRotation timeout / erro em base grande"

**Causa:** o rotation varre a collectionGroup `missions` inteira. Em bases muito
grandes pode estourar tempo/memória, mesmo com batches chunkados (450 writes).

**Fix:** aumente `timeoutSeconds`/`memory` na definição da `onSchedule` em
`daily-rotation.ts`, ou particione o reset.

## Logs não aparecem

**Sintoma:** `firebase functions:log` vazio mesmo após chamadas.

**Fix:** Functions v2 emite logs estruturados. Veja direto no
[Cloud Logging Console](https://console.cloud.google.com/logs) filtrando por
`resource.type="cloud_run_revision"` e o `service_name` da function (em
minúsculas, ex: `reportactivity`).
