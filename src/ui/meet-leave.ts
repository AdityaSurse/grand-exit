/* Robust Google Meet leave-button lookup.
 * Returns the button only when confident; returns null and does nothing if not found.
 */

const LEAVE_ARIA_SELECTORS: readonly string[] = [
  'button[aria-label*="Leave call" i]',
  'button[aria-label*="Hang up" i]',
  'button[aria-label*="End call" i]',
  'button[aria-label*="Leave meeting" i]',
  'button[data-tooltip*="Leave call" i]',
  'button[data-tooltip*="Hang up" i]',
  'button[data-tooltip*="End call" i]'
];

function isClickableVisible(btn: HTMLButtonElement): boolean {
  if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
  const rect = btn.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && btn.offsetParent !== null;
}

export function findMeetLeaveButton(): HTMLButtonElement | null {
  // 1. Primary accessible label & tooltip lookup.
  for (const selector of LEAVE_ARIA_SELECTORS) {
    const candidates = document.querySelectorAll<HTMLButtonElement>(selector);
    for (const btn of candidates) {
      if (isClickableVisible(btn)) return btn;
    }
  }

  // 2. Fallback: visible Material icon "call_end" inside the bottom call-control region.
  const buttons = document.querySelectorAll<HTMLButtonElement>('button');
  const minBottomY = window.innerHeight * 0.55;
  for (const btn of buttons) {
    if (!isClickableVisible(btn)) continue;
    const rect = btn.getBoundingClientRect();
    if (rect.top < minBottomY) continue;
    const iconText = btn.textContent?.trim().toLowerCase() ?? '';
    if (iconText === 'call_end') return btn;
    const iconChild = btn.querySelector('i, span');
    if (iconChild && iconChild.textContent?.trim().toLowerCase() === 'call_end') {
      return btn;
    }
  }

  return null;
}

export function tryClickMeetLeaveButton(): boolean {
  const btn = findMeetLeaveButton();
  if (!btn) return false;
  btn.click();
  return true;
}
