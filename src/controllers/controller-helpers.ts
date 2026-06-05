// ════════════════════════════════════════════════════════════════════════
// Helpers compartilhados da camada de controllers (IMPURA — fala firebase).
//
// Aqui ficam só utilidades que TODO controller reaproveita: nomes de coleção
// (paths Firestore documentados em types/), o guard de auth + App Check dos
// callables, e a referência tipada ao doc de progresso de um usuário. Mantém
// os controllers finos e sem duplicar string de path ou checagem de auth.
//
// As constantes de coleção espelham 1:1 as convenções de caminho fixadas em
// `types/index.ts`:
//   users/{uid}/missions/{missionId}
//   users/{uid}/achievements/{achievementId}
//   users/{uid}/<wallet.balancePath>          (ex: wallet/balance)
//   users/{uid}/wallet_transactions/{txId}
// Não vivem na config porque são contrato fixo do template (o único path
// configurável é o da carteira, via `wallet.balancePath`).
// ════════════════════════════════════════════════════════════════════════

import {
  type CallableRequest,
  HttpsError,
} from 'firebase-functions/v2/https';
import {
  getFirestore,
  type DocumentReference,
  type CollectionReference,
} from 'firebase-admin/firestore';

// ── Nomes de coleção (contrato fixo do template) ──────────────────────────

/** Coleção raiz de usuários. */
export const USERS_COLLECTION = 'users';
/** Subcoleção de progresso de missões por usuário. */
export const MISSIONS_COLLECTION = 'missions';
/** Subcoleção de progresso de conquistas por usuário. */
export const ACHIEVEMENTS_COLLECTION = 'achievements';
/** Subcoleção de audit log de transações da carteira. */
export const WALLET_TRANSACTIONS_COLLECTION = 'wallet_transactions';

// ── Referências tipadas a docs/coleções de um usuário ─────────────────────

/** Doc raiz de um usuário: `users/{uid}`. */
export function userDoc(uid: string): DocumentReference {
  return getFirestore().collection(USERS_COLLECTION).doc(uid);
}

/** Subcoleção de missões de um usuário: `users/{uid}/missions`. */
export function userMissionsCollection(uid: string): CollectionReference {
  return userDoc(uid).collection(MISSIONS_COLLECTION);
}

/** Subcoleção de conquistas de um usuário: `users/{uid}/achievements`. */
export function userAchievementsCollection(uid: string): CollectionReference {
  return userDoc(uid).collection(ACHIEVEMENTS_COLLECTION);
}

/**
 * Doc de saldo da carteira: `users/{uid}/<balancePath>`.
 * Encadeia os segmentos de `balancePath` (ex: `wallet/balance` →
 * `.collection('wallet').doc('balance')`) a partir do doc do usuário.
 */
export function userWalletBalanceDoc(
  uid: string,
  balancePath: string,
): DocumentReference {
  const segments = splitPath(balancePath);
  let docRef: DocumentReference = userDoc(uid);
  for (let i = 0; i < segments.length; i += 2) {
    docRef = docRef.collection(segments[i]).doc(segments[i + 1]);
  }
  return docRef;
}

/** Subcoleção de transações da carteira: `users/{uid}/wallet_transactions`. */
export function userWalletTransactionsCollection(
  uid: string,
): CollectionReference {
  return userDoc(uid).collection(WALLET_TRANSACTIONS_COLLECTION);
}

// ── Guard de auth + App Check (callables) ─────────────────────────────────

/**
 * Exige usuário autenticado e devolve o uid. Os callables são
 * server-authoritative: o uid SEMPRE vem do token verificado (`req.auth`),
 * nunca do payload — o cliente não escolhe de quem é o progresso.
 *
 * App Check é exigido via opção `enforceAppCheck: true` na definição da
 * function (rejeita antes do handler rodar). Esta guarda cobre só a camada de
 * auth de usuário.
 *
 * @throws HttpsError('unauthenticated') se não houver auth no request.
 */
export function requireAuthUid(req: CallableRequest<unknown>): string {
  if (!req.auth) {
    throw new HttpsError('unauthenticated', 'Autenticação necessária.');
  }
  return req.auth.uid;
}

// ── Internos ──────────────────────────────────────────────────────────────

/**
 * Quebra um path relativo (ex: `'wallet/balance'`) em segmentos
 * `[collection, doc, collection, doc, ...]` para encadear em `.collection(...)`.
 * `balancePath` é validado no boot como string não-vazia; aqui exigimos um
 * número PAR de segmentos (path de DOCUMENTO), falhando cedo se mal formado.
 */
function splitPath(path: string): string[] {
  const segments = path.split('/').filter((s) => s.length > 0);
  if (segments.length === 0 || segments.length % 2 !== 0) {
    throw new HttpsError(
      'failed-precondition',
      `wallet.balancePath inválido: "${path}" (deve apontar para um documento, com número par de segmentos)`,
    );
  }
  return segments;
}
