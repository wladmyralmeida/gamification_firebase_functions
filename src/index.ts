// ════════════════════════════════════════════════════════════════════════
// Entry point das Cloud Functions de gamificação.
//
// Espelha o padrão do template mercadopago-firebase-functions:
//   1. inicializa o Admin SDK;
//   2. valida a config no boot (falha o deploy cedo se malformada);
//   3. aplica a região globalmente;
//   4. re-exporta cada function.
// ════════════════════════════════════════════════════════════════════════

import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/v2';
import { gamificationConfig } from './config/gamification.config';
import { validateConfig } from './config/gamification.config.schema';

// Inicialização do Admin SDK. Se algum dia o consumidor precisar de uma
// instância nomeada, refatorar para usar `getApps()`/`getApp()`.
initializeApp();

// Falha o deploy cedo se a config estiver malformada (cross-checks fail-fast).
validateConfig(gamificationConfig);

// Aplica região globalmente para todas as functions.
setGlobalOptions({ region: gamificationConfig.region, maxInstances: 10 });

export { ensureMissions } from './controllers/ensure-missions';
export { reportActivity } from './controllers/report-activity';
export { claimReward } from './controllers/claim-reward';
export { dailyMissionRotation } from './controllers/daily-rotation';
export { onUserCreated } from './controllers/on-user-created';
