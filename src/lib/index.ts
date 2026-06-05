// ════════════════════════════════════════════════════════════════════════
// Barrel da camada de lógica PURA da gamificação.
//
// Todos estes módulos são funções puras sobre dados planos — SEM imports do
// firebase-admin, totalmente testáveis em unidade. Os controllers (camada
// impura, dona de transações/serverTimestamp/IO) importam daqui.
// ════════════════════════════════════════════════════════════════════════

export * from './progression';
export * from './mission-engine';
export * from './achievement-engine';
export * from './activity-mapper';
export * from './reward-on-unlock';
export * from './wallet-adapter';
