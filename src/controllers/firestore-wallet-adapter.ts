// ════════════════════════════════════════════════════════════════════════
// FirestoreWalletAdapter — implementação `firestore` do contrato WalletAdapter
// (lib/wallet-adapter). Credita saldos direto no doc de saldo do usuário
// (`users/{uid}/<wallet.balancePath>`) e anexa uma entrada de audit em
// `users/{uid}/wallet_transactions`.
//
// A matemática de quais deltas creditar é PURA (`computeRewardDeltas` da lib);
// aqui mora só o IO transacional (Admin SDK).
//
// Dois pontos de entrada:
//   - `credit(uid, rewards, reason)`: satisfaz a interface WalletAdapter,
//     abrindo a própria transação. Útil para créditos avulsos.
//   - `creditInTransaction(tx, uid, rewards, reason)`: credita DENTRO de uma
//     transação já aberta pelo caller — é assim que `claimReward` junta o
//     marcar-resgatado + creditar + audit num único commit atômico.
// ════════════════════════════════════════════════════════════════════════

import {
  getFirestore,
  FieldValue,
  type Transaction,
} from 'firebase-admin/firestore';
import type { RewardSpec, WalletBalanceDoc } from '../types';
import { type WalletAdapter, computeRewardDeltas } from '../lib';
import { gamificationConfig } from '../config/gamification.config';
import {
  userWalletBalanceDoc,
  userWalletTransactionsCollection,
} from './controller-helpers';

export class FirestoreWalletAdapter implements WalletAdapter {
  /**
   * Credita recompensas abrindo a própria transação. Implementa o contrato
   * WalletAdapter para uso avulso (fora de um claim).
   */
  async credit(uid: string, rewards: RewardSpec, reason: string): Promise<void> {
    const db = getFirestore();
    await db.runTransaction(async (tx) => {
      this.creditInTransaction(tx, uid, rewards, reason);
    });
  }

  /**
   * Credita recompensas DENTRO de uma transação já aberta. Não abre/commita —
   * o caller é dono do ciclo de vida da transação. Faz só writes (os deltas já
   * são increments atômicos via `FieldValue.increment`, então não precisa ler
   * o saldo antes).
   *
   * - Aplica cada delta como `FieldValue.increment` no doc de saldo (merge:
   *   cria o doc no primeiro crédito sem apagar outras moedas).
   * - Anexa UMA entrada de audit por moeda creditada.
   * - No-op silencioso se `rewards` não produzir nenhum delta (> 0).
   *
   * @throws Error (de `computeRewardDeltas`) se alguma moeda não for `known`.
   */
  creditInTransaction(
    tx: Transaction,
    uid: string,
    rewards: RewardSpec,
    reason: string,
  ): void {
    const deltas = computeRewardDeltas(rewards, gamificationConfig.currencies);
    if (deltas.length === 0) return;

    const balanceRef = userWalletBalanceDoc(
      uid,
      gamificationConfig.wallet.balancePath,
    );
    const txCollection = userWalletTransactionsCollection(uid);

    const balanceUpdate: Record<string, unknown> = {};
    for (const { currency, delta } of deltas) {
      balanceUpdate[currency] = FieldValue.increment(delta);
    }
    // `merge: true` para não sobrescrever moedas que não estão neste crédito.
    tx.set(balanceRef, balanceUpdate as Partial<WalletBalanceDoc>, {
      merge: true,
    });

    for (const { currency, delta } of deltas) {
      tx.set(txCollection.doc(), {
        currency,
        delta,
        reason,
        at: FieldValue.serverTimestamp(),
      });
    }
  }
}
