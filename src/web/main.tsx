import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorBoundary";
import { dropLeftoverDialogs } from "./ui";
import "./styles.css";

// iOS Safari only applies :active (the pressed look) when a touch listener exists.
document.addEventListener("touchstart", () => {}, { passive: true });
// Tapping a button finishes typing first, as in native iOS apps. Safari doesn't move focus to a tapped button, so a
// box being typed in stayed focused while the screen changed under it (Ready to brew swapping setup for the timer),
// and iOS left its keyboard toolbar (↑ ↓ ✓) on screen with nothing to type in. The chat's Send keeps the keyboard.
const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]), textarea, select';
document.addEventListener("click", (e) => {
  const hit = (e.target as Element | null)?.closest?.('button, [role="menuitem"], a[href]');
  const typing = document.activeElement;
  if (!hit || !(typing instanceof HTMLElement) || typing === hit || !typing.matches(TYPING)) return;
  if (hit.closest(".assistant-compose")) return;
  typing.blur();
}, true);
void dropLeftoverDialogs().then(() => createRoot(document.getElementById("root")!).render(<ErrorBoundary activeBrew><App /></ErrorBoundary>));

// Service worker: browsers only allow it in a secure context (HTTPS or localhost).
// Over plain http on the LAN the app still works — it just isn't offline-capable.
if ("serviceWorker" in navigator && window.isSecureContext) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Service worker registration failed:", e));
  });
}
