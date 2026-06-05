import { z } from 'zod';
import type { GamificationConfig } from '../types';

// ── Sub-schemas ───────────────────────────────────────────────────────────

const rewardFieldsSchema = {
  rewardXp: z.number().int().nonnegative().optional(),
  rewardCoins: z.number().int().nonnegative().optional(),
  rewardGems: z.number().int().nonnegative().optional(),
};

const missionDefSchema = z.object({
  id: z.string().min(1),
  target: z.number().int().positive(),
  ...rewardFieldsSchema,
});

const achievementDefSchema = z.object({
  id: z.string().min(1),
  threshold: z.number().int().positive().nullable(),
  ...rewardFieldsSchema,
});

const activityEffectSchema = z.object({
  missions: z.array(z.string().min(1)).optional(),
  achievements: z.array(z.string().min(1)).optional(),
});

const levelThresholdSchema = z.object({
  level: z.number().int().positive(),
  minXp: z.number().int().nonnegative(),
  title: z.string().min(1),
});

const walletSchema = z
  .object({
    mode: z.enum(['firestore', 'callable']),
    balancePath: z.string().min(1),
    callableName: z.string().min(1).optional(),
  })
  .refine((w) => w.mode !== 'callable' || !!w.callableName, {
    message: 'wallet.callableName is required when wallet.mode is "callable"',
  });

const currencySchema = z.string().min(1);

// ── Schema raiz ───────────────────────────────────────────────────────────

export const gamificationConfigSchema = z
  .object({
    region: z.string().min(1),

    missions: z.array(missionDefSchema),
    achievements: z.array(achievementDefSchema),

    activityMap: z.record(z.string().min(1), activityEffectSchema),

    walletSeed: z.record(currencySchema, z.number().int().nonnegative()),

    currencies: z.object({
      known: z.array(currencySchema).min(1),
      spendable: z.array(currencySchema),
    }),

    levelCurve: z.array(levelThresholdSchema).min(1),

    wallet: walletSchema,

    cron: z.string().min(1),
    tz: z.string().min(1),
  })
  // ── Cross-field invariants (fail-fast no boot) ─────────────────────────
  .superRefine((cfg, ctx) => {
    // 1) ids de missão únicos.
    const missionIds = new Set<string>();
    for (const m of cfg.missions) {
      if (missionIds.has(m.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate mission id "${m.id}"`,
          path: ['missions'],
        });
      }
      missionIds.add(m.id);
    }

    // 2) ids de conquista únicos.
    const achievementIds = new Set<string>();
    for (const a of cfg.achievements) {
      if (achievementIds.has(a.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate achievement id "${a.id}"`,
          path: ['achievements'],
        });
      }
      achievementIds.add(a.id);
    }

    // 3) toda entrada do activityMap referencia ids que existem no catálogo.
    //    (esta é a checagem fail-fast que o spec chama out)
    for (const [activity, effect] of Object.entries(cfg.activityMap)) {
      for (const mid of effect.missions ?? []) {
        if (!missionIds.has(mid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `activityMap["${activity}"] references unknown mission id "${mid}"`,
            path: ['activityMap', activity, 'missions'],
          });
        }
      }
      for (const aid of effect.achievements ?? []) {
        if (!achievementIds.has(aid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `activityMap["${activity}"] references unknown achievement id "${aid}"`,
            path: ['activityMap', activity, 'achievements'],
          });
        }
      }
    }

    // 4) spendable ⊆ known.
    const known = new Set(cfg.currencies.known);
    for (const c of cfg.currencies.spendable) {
      if (!known.has(c)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `spendable currency "${c}" is not in currencies.known`,
          path: ['currencies', 'spendable'],
        });
      }
    }

    // 5) toda moeda do walletSeed existe em known.
    for (const c of Object.keys(cfg.walletSeed)) {
      if (!known.has(c)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `walletSeed currency "${c}" is not in currencies.known`,
          path: ['walletSeed'],
        });
      }
    }

    // 6) recompensas em `extra` (se houver) referenciam moedas conhecidas.
    //    Aplicado a missões e conquistas via o catálogo cru — `extra` não está
    //    no schema das Def (usamos campos planos), então só validamos aqui se
    //    algum host estender. No-op para a config default.

    // 7) curva de níveis: começa no nível 1 / minXp 0, monotônica em ambos.
    const curve = cfg.levelCurve;
    if (curve.length > 0) {
      const first = curve[0];
      if (first.level !== 1 || first.minXp !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'levelCurve must start at { level: 1, minXp: 0 }',
          path: ['levelCurve', 0],
        });
      }
      for (let i = 1; i < curve.length; i++) {
        if (curve[i].minXp <= curve[i - 1].minXp) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `levelCurve.minXp must be strictly increasing (index ${i})`,
            path: ['levelCurve', i, 'minXp'],
          });
        }
        if (curve[i].level <= curve[i - 1].level) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `levelCurve.level must be strictly increasing (index ${i})`,
            path: ['levelCurve', i, 'level'],
          });
        }
      }
    }
  });

/**
 * Valida a config no momento do bootstrap. Se falhar, lança ZodError com
 * detalhes — o deploy do Firebase falha antes de subir, não em runtime.
 *
 * Além da validação estrutural, cross-valida invariantes que não cabem num
 * tipo TS: ids do activityMap existentes nos catálogos, spendable ⊆ known,
 * curva de níveis bem-formada.
 */
export function validateConfig(config: unknown): GamificationConfig {
  // O parse devolve o tipo inferido pelo Zod; fazemos cast para o contrato
  // canônico em types/ (que é a fonte de verdade). Eles são estruturalmente
  // equivalentes — o schema existe para impor o contrato, não substituí-lo.
  return gamificationConfigSchema.parse(config) as GamificationConfig;
}
