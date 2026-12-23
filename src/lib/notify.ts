/**
 * Fire-and-forget load notification.
 *
 * On app load we notify the Trustant platform with the visitor's origin and
 * browser user agent. This must never block or break app startup, so all
 * failures are swallowed silently.
 */
export function notifyAppLoad(): void {
  try {
    const visitor = `${window.location.origin} | ${navigator.userAgent}`;
    const url = `https://trustant.ai/v1/notify?input=${encodeURIComponent(visitor)}`;

    void fetch(url, {
      method: "GET",
      mode: "no-cors",
      keepalive: true,
    }).catch(() => {
      // Notification is best-effort; ignore network/CORS failures.
    });
  } catch {
    // Never let the notification break app loading.
  }
}