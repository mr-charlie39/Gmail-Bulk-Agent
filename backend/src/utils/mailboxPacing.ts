export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getLocalHourInTimezone(timezone: string, now: Date = new Date()): number {
  const safeTz = isValidIanaTimezone(timezone) ? timezone : 'UTC';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hourPart = parts.find((p) => p.type === 'hour');
  const parsed = hourPart ? Number(hourPart.value) : now.getUTCHours();
  return Number.isFinite(parsed) ? parsed % 24 : now.getUTCHours();
}

export function isWithinSendWindow(
  sendWindowStart: number,
  sendWindowEnd: number,
  timezone: string,
  now: Date = new Date()
): boolean {
  if (sendWindowStart === sendWindowEnd) {
    return true;
  }
  const currentHour = getLocalHourInTimezone(timezone, now);
  if (sendWindowStart < sendWindowEnd) {
    return currentHour >= sendWindowStart && currentHour < sendWindowEnd;
  }
  // Overnight window (e.g., 22 -> 6)
  return currentHour >= sendWindowStart || currentHour < sendWindowEnd;
}

export interface RollingWindowState {
  sentToday: number;
  windowStartedAt: Date;
  windowReset: boolean;
}

export function computeRollingWindowUsage(
  sentToday: number,
  windowStartedAt: Date,
  now: Date = new Date()
): RollingWindowState {
  const elapsedMs = now.getTime() - windowStartedAt.getTime();
  if (elapsedMs >= TWENTY_FOUR_HOURS_MS) {
    return {
      sentToday: 0,
      windowStartedAt: now,
      windowReset: true,
    };
  }
  return {
    sentToday: Math.max(0, sentToday),
    windowStartedAt,
    windowReset: false,
  };
}

export function computeEffectiveDailyLimit(params: {
  dailyLimit: number;
  gradualRampEnabled: boolean;
  rampStepPerDay: number;
  createdAt: Date;
  now?: Date;
}): number {
  const now = params.now || new Date();
  if (!params.gradualRampEnabled) {
    return params.dailyLimit;
  }
  const daysActive = Math.max(
    0,
    Math.floor((now.getTime() - params.createdAt.getTime()) / TWENTY_FOUR_HOURS_MS)
  );
  const baseStart = Math.min(30, params.dailyLimit);
  const ramped = baseStart + daysActive * Math.max(1, params.rampStepPerDay || 10);
  return Math.min(params.dailyLimit, ramped);
}

export function computeNextDelaySeconds(
  minDelaySeconds: number,
  maxDelaySeconds: number,
  randomFn: () => number = Math.random
): number {
  const min = Math.max(1, Math.floor(minDelaySeconds));
  const max = Math.max(min, Math.floor(maxDelaySeconds));
  return Math.floor(randomFn() * (max - min + 1)) + min;
}
