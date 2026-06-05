import type { GamificationConfig } from '../types';

/**
 * Configuração do template de gamificação.
 *
 * ESTE É O ÚNICO ARQUIVO QUE O CONSUMIDOR PRECISA EDITAR ao adotar o template.
 * Segredos NÃO vão aqui — aliás, gamificação não exige nenhum segredo (a
 * carteira em modo 'callable' chama outra Cloud Function do mesmo projeto, não
 * uma API externa). Se você adicionar um provedor externo, use:
 *   firebase functions:secrets:set <NOME>
 *
 * Os valores abaixo são os defaults reais do World Cup Sticker Game. Veja
 * docs/CONFIGURATION.md para a referência de cada campo.
 */
export const gamificationConfig: GamificationConfig = {
  // ── Identificação do projeto ────────────────────────────────────────────
  region: 'us-central1',

  // ── Catálogo de missões (diárias) ───────────────────────────────────────
  missions: [
    { id: 'daily-predict', target: 3, rewardXp: 50, rewardCoins: 10 },
    { id: 'daily-pack', target: 1, rewardXp: 50, rewardCoins: 15 },
    { id: 'daily-trade', target: 1, rewardXp: 50, rewardCoins: 20 },
    { id: 'daily-quiz', target: 1, rewardXp: 50, rewardCoins: 10 },
  ],

  // ── Catálogo de conquistas ──────────────────────────────────────────────
  // threshold null = 1-shot (desbloqueia na 1ª ocorrência, sem contador).
  achievements: [
    { id: 'first-trade', threshold: null, rewardXp: 25 },
    { id: 'pack-collector', threshold: 50, rewardXp: 50 },
    { id: 'hundred-stickers', threshold: 100, rewardXp: 100 },
    { id: 'social-butterfly', threshold: 10, rewardXp: 75 },
  ],

  // ── Atividade → missões/conquistas afetadas ─────────────────────────────
  // Reproduz os triggers atuais do GameEventBus do app:
  //   predict      → avança daily-predict
  //   openPack     → avança daily-pack + conquistas pack-collector e
  //                  hundred-stickers (proxy de contagem)
  //   trade        → avança daily-trade + conquista 1-shot first-trade +
  //                  hundred-stickers
  //   friendAdded  → avança conquista social-butterfly (threshold 10)
  activityMap: {
    predict: { missions: ['daily-predict'] },
    openPack: {
      missions: ['daily-pack'],
      achievements: ['pack-collector', 'hundred-stickers'],
    },
    trade: {
      missions: ['daily-trade'],
      achievements: ['first-trade', 'hundred-stickers'],
    },
    friendAdded: { achievements: ['social-butterfly'] },
  },

  // ── Carteira: saldo semente da primeira escrita ─────────────────────────
  walletSeed: {
    coins: 500,
    gems: 50,
    predictionPoints: 30,
    xp: 0,
  },

  // ── Moedas conhecidas + gastáveis ───────────────────────────────────────
  // xp é conhecido mas NUNCA gastável (acumulativo, dirige o nível).
  currencies: {
    known: ['coins', 'gems', 'predictionPoints', 'xp'],
    spendable: ['coins', 'gems', 'predictionPoints'],
  },

  // ── Curva de níveis (XP unificado) ──────────────────────────────────────
  levelCurve: [
    { level: 1, minXp: 0, title: 'Novato' },
    { level: 2, minXp: 500, title: 'Torcedor' },
    { level: 3, minXp: 1200, title: 'Fã' },
    { level: 4, minXp: 2500, title: 'Craque' },
    { level: 5, minXp: 5000, title: 'Ídolo' },
    { level: 6, minXp: 10000, title: 'Lenda' },
    { level: 7, minXp: 20000, title: 'Expert' },
    { level: 8, minXp: 35000, title: 'Mestre' },
    { level: 9, minXp: 50000, title: 'Campeão' },
    { level: 10, minXp: 75000, title: 'Superestrela' },
  ],

  // ── Carteira ────────────────────────────────────────────────────────────
  wallet: {
    mode: 'firestore',
    balancePath: 'wallet/balance',
  },

  // ── Cron de reset diário das missões ────────────────────────────────────
  cron: 'every day 03:00',
  tz: 'America/Sao_Paulo',
};
