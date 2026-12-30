import { SHADOW_SCHEDULE_SHADOW_ENABLED_ENV } from "./source-schedule-policy-types";

const SHADOW_DISABLED_VALUES = new Set(["0", "false", "off", "no"]);

export function isSourceScheduleShadowEnabled(
  value: string | undefined = process.env[SHADOW_SCHEDULE_SHADOW_ENABLED_ENV],
): boolean {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return true;
  return !SHADOW_DISABLED_VALUES.has(normalized);
}
