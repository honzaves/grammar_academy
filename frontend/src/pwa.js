/** Registers the service worker that lets the installed phone app open without the Mac. */
import { isLocalhost, isPhoneMode } from "./data/mode.js";

/**
 * Resolves whether the worker was registered; never rejects. Only a production
 * build in phone mode registers it. On the Mac itself it also takes `sw=1`,
 * because a registered worker keeps serving the stored app at that address.
 */
export async function registerWorker({
  loc = window.location, nav = navigator, prod = import.meta.env.PROD,
} = {}) {
  const wanted = prod && isPhoneMode(loc)
    && (!isLocalhost(loc) || new URLSearchParams(loc.search).get("sw") === "1");
  if (!wanted || !nav.serviceWorker) return false;
  try {
    await nav.serviceWorker.register("/sw.js");
    return true;
  } catch {
    return false;
  }
}
