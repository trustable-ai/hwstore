/**
 * useBarcodeScanner — keyboard-wedge support for USB/Bluetooth barcode
 * scanners.
 *
 * Barcode scanners behave like keyboard input devices: they "type" the code
 * very fast (typically < 30 ms between characters) and finish with Enter.
 * Human typing is much slower, so we only treat a burst as a scan when:
 *   - characters arrive faster than MAX_GAP_MS between keystrokes,
 *   - the burst is at least MIN_LENGTH characters,
 *   - it ends with Enter within MAX_BURST_MS.
 *
 * While the user is typing into an input/textarea/contenteditable the hook
 * stays silent — focused search fields (POS, barcode lookup) handle Enter
 * themselves, which prevents double-firing.
 */

import { useEffect, useRef } from "react";

const MIN_LENGTH = 6;
const MAX_GAP_MS = 120; // scanner keystrokes are far faster than this
const MAX_BURST_MS = 1500; // total burst duration ceiling

export function useBarcodeScanner(
  onScan: (code: string) => void,
  enabled = true,
) {
  const callbackRef = useRef(onScan);
  callbackRef.current = onScan;

  useEffect(() => {
    if (!enabled) return undefined;

    let buffer = "";
    let lastTime = 0;
    let burstStart = 0;

    const reset = () => {
      buffer = "";
      lastTime = 0;
      burstStart = 0;
    };

    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        !!target?.isContentEditable;
      // Focused fields own their keystrokes; they handle Enter locally.
      if (isEditable) {
        reset();
        return;
      }

      const now = Date.now();

      if (event.key === "Enter") {
        const plausible =
          buffer.length >= MIN_LENGTH &&
          /^[A-Za-z0-9_-]+$/.test(buffer) &&
          now - burstStart <= MAX_BURST_MS;
        if (plausible) {
          event.preventDefault();
          callbackRef.current(buffer);
        }
        reset();
        return;
      }

      if (event.key.length !== 1) {
        // Tab/Escape/arrows etc. break the burst.
        reset();
        return;
      }

      if (now - lastTime > MAX_GAP_MS) {
        // Gap too long for a scanner burst — start over.
        buffer = "";
        burstStart = now;
      }
      buffer += event.key;
      lastTime = now;
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [enabled]);
}