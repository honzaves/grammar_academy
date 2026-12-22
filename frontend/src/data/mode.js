const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Whether the app was opened on the Mac itself. */
export const isLocalhost = (loc = window.location) => LOCAL_HOSTS.includes(loc.hostname);

/** Whether to work from the phone's own copy. `?phone=1` tries it on the Mac. */
export const isPhoneMode = (loc = window.location) =>
  !isLocalhost(loc) || new URLSearchParams(loc.search).get("phone") === "1";
