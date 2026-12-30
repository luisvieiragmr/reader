import { env } from "../_generated/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type ReadCtx = QueryCtx | MutationCtx;

export const WEEKLY_MAGAZINE_CRON_SETTING_KEY = "weekly_magazine_cron";
export const DEV_BACKGROUND_CRONS_SETTING_KEY = "dev_background_crons";

export function isDevControlsAllowed(): boolean {
  const value = env.ALLOW_DEV_CONTROLS?.trim().toLowerCase();
  return value === "true" || value === "1";
}

export async function readDeploymentSetting(
  ctx: ReadCtx,
  key: string,
  defaultValue: boolean,
): Promise<boolean> {
  const row = await ctx.db
    .query("deploymentSettings")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  return row ? row.enabled : defaultValue;
}

export async function writeDeploymentSetting(
  ctx: MutationCtx,
  key: string,
  enabled: boolean,
): Promise<boolean> {
  const existing = await ctx.db
    .query("deploymentSettings")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const updatedAt = Date.now();
  if (existing) {
    await ctx.db.patch("deploymentSettings", existing._id, {
      enabled,
      updatedAt,
    });
  } else {
    await ctx.db.insert("deploymentSettings", {
      key,
      enabled,
      updatedAt,
    });
  }
  return enabled;
}

/**
 * In production (`ALLOW_DEV_CONTROLS` unset), always returns `true` with zero DB reads.
 * On dev deployments (`ALLOW_DEV_CONTROLS=true`), defaults to `false` (paused) until enabled
 * so dev crons do not burn shared team quota.
 */
export async function isDevBackgroundCronsEnabled(
  ctx: ReadCtx,
): Promise<boolean> {
  if (!isDevControlsAllowed()) {
    return true;
  }
  return await readDeploymentSetting(
    ctx,
    DEV_BACKGROUND_CRONS_SETTING_KEY,
    false,
  );
}

/** Weekly magazine cron toggle (preserves existing default-on semantics when unset). */
export async function isWeeklyMagazineCronEnabled(
  ctx: ReadCtx,
): Promise<boolean> {
  if (!isDevControlsAllowed()) {
    return true;
  }
  return await readDeploymentSetting(
    ctx,
    WEEKLY_MAGAZINE_CRON_SETTING_KEY,
    true,
  );
}
