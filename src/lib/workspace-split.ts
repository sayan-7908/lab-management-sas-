export const WORKSPACE_SPLIT_MIN_PERCENT = 30;
export const WORKSPACE_SPLIT_MAX_PERCENT = 70;
export const WORKSPACE_SPLIT_DEFAULT_PERCENT = 46;
export const WORKSPACE_SPLIT_KEYBOARD_STEP = 5;

export interface PointerContainerRect {
  left: number;
  width: number;
}

/** Clamps a problem-panel width percentage to the supported range. */
export function clampWorkspaceSplitPercent(value: number): number {
  if (!Number.isFinite(value)) return WORKSPACE_SPLIT_DEFAULT_PERCENT;
  return Math.min(
    WORKSPACE_SPLIT_MAX_PERCENT,
    Math.max(WORKSPACE_SPLIT_MIN_PERCENT, Math.round(value)),
  );
}

/** Moves the split percentage by a delta (used by arrow keys and drag). */
export function adjustWorkspaceSplitPercent(
  current: number,
  delta: number,
): number {
  return clampWorkspaceSplitPercent(current + delta);
}

/** Converts a pointer X coordinate into a clamped split percentage. */
export function splitPercentFromPointer(
  clientX: number,
  rect: PointerContainerRect,
): number {
  if (!Number.isFinite(clientX) || !Number.isFinite(rect.left)) {
    return WORKSPACE_SPLIT_DEFAULT_PERCENT;
  }
  if (!Number.isFinite(rect.width) || rect.width <= 0) {
    return WORKSPACE_SPLIT_DEFAULT_PERCENT;
  }
  return clampWorkspaceSplitPercent(
    ((clientX - rect.left) / rect.width) * 100,
  );
}
