/* Local-only Grand Exit settings persisted via chrome.storage.local.
 * Never stores video frames, landmarks, or the captured room plate.
 */

export type EffectQuality = 'auto' | 'high' | 'low';

export interface GrandExitSettings {
  /** Automatically click Meet's leave button after vanishing. OFF by default. */
  leaveAfterVanish: boolean;
  /** Gesture sensitivity [0.2..1]. Higher = easier to trigger. */
  sensitivity: number;
  /** Effect particle/detail mode. */
  quality: EffectQuality;
  /** Whether the 3-step first-run onboarding in Meet has been completed or skipped. */
  onboardingDone: boolean;
}

export const SETTINGS_STORAGE_KEY = 'ge.settings';

export const DEFAULT_SETTINGS: Readonly<GrandExitSettings> = {
  leaveAfterVanish: false,
  sensitivity: 0.55,
  quality: 'auto',
  onboardingDone: false
};

export interface ThresholdConfig {
  chargeThreshold: number;
  sustainThreshold: number;
  chargeMs: number;
}

/** Converts user-facing sensitivity [0.2..1] into state-machine hysteresis thresholds. */
export function sensitivityToThresholds(sensitivity: number): ThresholdConfig {
  const s = Math.max(0.2, Math.min(1, sensitivity));
  const t = (s - 0.2) / 0.8; // 0 (strict) .. 1 (eager)
  return {
    chargeThreshold: +(0.74 - t * 0.34).toFixed(2),
    sustainThreshold: +(0.56 - t * 0.28).toFixed(2),
    chargeMs: Math.round(860 - t * 420)
  };
}

function sanitize(raw: unknown): GrandExitSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS };
  const obj = raw as Partial<GrandExitSettings>;
  const quality: EffectQuality =
    obj.quality === 'high' || obj.quality === 'low' || obj.quality === 'auto'
      ? obj.quality
      : DEFAULT_SETTINGS.quality;
  const sensitivity =
    typeof obj.sensitivity === 'number' && Number.isFinite(obj.sensitivity)
      ? Math.max(0.2, Math.min(1, obj.sensitivity))
      : DEFAULT_SETTINGS.sensitivity;

  return {
    leaveAfterVanish:
      typeof obj.leaveAfterVanish === 'boolean'
        ? obj.leaveAfterVanish
        : DEFAULT_SETTINGS.leaveAfterVanish,
    sensitivity,
    quality,
    onboardingDone:
      typeof obj.onboardingDone === 'boolean'
        ? obj.onboardingDone
        : DEFAULT_SETTINGS.onboardingDone
  };
}

export function loadSettings(): Promise<GrandExitSettings> {
  return new Promise((resolve) => {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.get([SETTINGS_STORAGE_KEY], (res) => {
          resolve(sanitize(res[SETTINGS_STORAGE_KEY]));
        });
        return;
      }
    } catch {
      // Fall back to defaults cleanly.
    }
    resolve({ ...DEFAULT_SETTINGS });
  });
}

export async function saveSettings(
  patch: Partial<GrandExitSettings>
): Promise<GrandExitSettings> {
  const current = await loadSettings();
  const next = sanitize({ ...current, ...patch });
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await new Promise<void>((resolve) => {
        chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: next }, () => resolve());
      });
    }
  } catch {
    // Ignore storage errors so UI never breaks.
  }
  return next;
}

export function onSettingsChanged(
  listener: (settings: GrandExitSettings) => void
): () => void {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      const handler = (
        changes: Record<string, chrome.storage.StorageChange>,
        area: string
      ): void => {
        if (area === 'local' && changes[SETTINGS_STORAGE_KEY]) {
          listener(sanitize(changes[SETTINGS_STORAGE_KEY].newValue));
        }
      };
      chrome.storage.onChanged.addListener(handler);
      return () => chrome.storage.onChanged.removeListener(handler);
    }
  } catch {
    // Ignore if storage API is unavailable.
  }
  return () => undefined;
}
