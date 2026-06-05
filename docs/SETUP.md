# Setup — do clone ao primeiro deploy em ~10 minutos

Este guia assume que você tem um projeto Firebase pronto (plano Blaze, Functions
ativadas) e quer adicionar gamificação (missões diárias, conquistas, XP/nível,
carteira) **sem escrever nenhum backend**. Você edita um único arquivo de config
e faz deploy.

Diferente do template de pagamentos, gamificação **não exige nenhum segredo** —
não há API externa. A carteira em modo `callable` chama outra Cloud Function do
mesmo projeto, não um terceiro.

## 1. Clonar como codebase de Functions

Você pode adotar de duas formas. Escolha **uma**.

### Opção A — codebase dedicado (recomendado)

Mantém a gamificação isolada do resto das suas Functions, com `package.json` e
deploy próprios. É o caminho mais limpo para um template plug-and-play.

```bash
git clone https://github.com/<seu-user>/gamification_firebase_functions.git gamification
cd gamification
rm -rf .git && git init
npm install
```

### Opção B — substituir um `functions/` existente

Se você ainda não tem Functions no projeto e quer o caminho mais curto:

```bash
git clone https://github.com/<seu-user>/gamification_firebase_functions.git functions
cd functions
rm -rf .git && git init
npm install
```

## 2. Registrar como codebase no `firebase.json` do host

No `firebase.json` do seu projeto Firebase, declare a gamificação como uma
entrada de `functions`. O campo **`codebase`** dá um nome estável a esse conjunto
de functions — é o que evita colisão se você já tiver outras Functions.

Projeto com **apenas** gamificação:

```jsonc
{
  "functions": {
    "source": "gamification",
    "codebase": "gamification",
    "runtime": "nodejs20",
    "predeploy": ["npm --prefix \"$RESOURCE_DIR\" run build"]
  }
}
```

Projeto com **múltiplos** codebases (ex: você já tem o template de pagamentos):

```jsonc
{
  "functions": [
    {
      "source": "functions",
      "codebase": "default",
      "runtime": "nodejs20"
    },
    {
      "source": "gamification",
      "codebase": "gamification",
      "runtime": "nodejs20",
      "predeploy": ["npm --prefix \"$RESOURCE_DIR\" run build"]
    }
  ]
}
```

> Cada `codebase` precisa de um nome único. Dois codebases com o mesmo nome — ou
> duas functions com o mesmo nome exportado entre codebases — quebram o deploy.
> Veja [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## 3. Editar `src/config/gamification.config.ts`

Este é o **único** arquivo que você edita. Os defaults são os do World Cup
Sticker Game — substitua pelos do seu jogo:

```typescript
export const gamificationConfig: GamificationConfig = {
  region: 'us-central1',                 // case com a region do cliente

  missions: [
    { id: 'daily-predict', target: 3, rewardXp: 50, rewardCoins: 10 },
    // ...suas missões diárias
  ],

  achievements: [
    { id: 'first-trade', threshold: null, rewardXp: 25 },  // null = 1-shot
    // ...suas conquistas
  ],

  activityMap: {
    predict: { missions: ['daily-predict'] },              // wiring atividade→alvos
    // ...
  },

  walletSeed: { coins: 500, gems: 50, xp: 0 },             // saldo inicial
  currencies: {
    known: ['coins', 'gems', 'xp'],                        // toda moeda reconhecida
    spendable: ['coins', 'gems'],                          // xp nunca é gastável
  },

  levelCurve: [
    { level: 1, minXp: 0, title: 'Novato' },               // precisa começar em minXp 0
    // ...
  ],

  wallet: { mode: 'firestore', balancePath: 'wallet/balance' },

  cron: 'every day 03:00',
  tz: 'America/Sao_Paulo',
};
```

Referência campo-a-campo: [CONFIGURATION.md](CONFIGURATION.md).

## 4. Validar a config antes do deploy

A config é validada por Zod no boot. Rode o type-check para pegar erros de
estrutura cedo (sem subir nada):

```bash
npm run lint   # tsc --noEmit
npm test       # engines puros, sem rede
```

Se você quebrou um invariante (ex: `activityMap` referencia uma missão que não
existe), o deploy vai falhar com uma mensagem clara. Veja a seção de validação
em [CONFIGURATION.md](CONFIGURATION.md).

## 5. Build & deploy

```bash
firebase use <seu-projeto>

# Deploy só desta codebase (não toca nas outras Functions do projeto):
firebase deploy --only functions:gamification
```

Saída esperada: 5 functions deployadas:

| Function | Tipo | Disparo |
|---|---|---|
| `ensureMissions` | callable | cliente, idempotente (semeia o catálogo) |
| `reportActivity` | callable | cliente, a cada atividade do jogo |
| `claimReward` | callable | cliente, ao resgatar uma missão concluída |
| `dailyMissionRotation` | scheduled (cron) | automático, reseta missões diárias |
| `onUserCreated` | blocking auth trigger | automático, semeia missões no cadastro |

## 6. Smoke test

No cliente (Flutter, Web, etc.), garanta que a missão foi semeada e reporte uma
atividade:

```dart
final functions = FirebaseFunctions.instanceFor(region: 'us-central1');

// 1) Semeia o catálogo (idempotente; o trigger onUserCreated já faz isso, mas
//    ensureMissions é a rede de segurança).
await functions.httpsCallable('ensureMissions').call();

// 2) Reporta uma atividade do jogo.
final res = await functions.httpsCallable('reportActivity').call({
  'type': 'predict',
  'eventId': 'pred-2026-06-05-001', // opcional: chave de dedupe
});
print(res.data); // { deduped: false, missions: ['daily-predict'], achievements: [] }
```

Depois de bater o `target`, resgate:

```dart
await functions.httpsCallable('claimReward').call({ 'missionId': 'daily-predict' });
// credita a recompensa em users/{uid}/wallet/balance + audit em wallet_transactions
```

Veja os docs em `users/{uid}/missions/<id>` atualizarem no Firestore Console →
integração funcionando ✓

## 7. Próximos passos

- Escrever as **regras do Firestore** que bloqueiam escrita do cliente nas
  subcoleções de gamificação (CRÍTICO — veja [SECURITY.md](SECURITY.md)).
- Habilitar **App Check** no projeto (os callables exigem `enforceAppCheck`).
- Ler [DATA_MODEL.md](DATA_MODEL.md) para construir a UI que lê o progresso.
- Se for usar `wallet.mode: 'callable'`, implementar o branch stub em
  `claimReward` (veja [CONFIGURATION.md](CONFIGURATION.md) → wallet).
