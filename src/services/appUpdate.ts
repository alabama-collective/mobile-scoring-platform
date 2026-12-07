// The app is installed as a PWA (vite-plugin-pwa, autoUpdate). Its service
// worker answers page loads from its own copy, so the first time a phone opens
// the app after an update it is shown the version from before. The new version
// takes over in the background (skipWaiting, clientsClaim), but the open page
// keeps the old code until it is loaded again.
//
// The floor support page has nothing to type, so it reloads itself once when a
// new version takes over, and asks for one every 10 minutes while open. Judge
// and staff screens do not use this: a reload there could interrupt typing.

export const UPDATE_CHECK_MS = 10 * 60 * 1000;

export const reloadOnNewVersion = (
  sw: ServiceWorkerContainer | undefined = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined,
  reload: () => void = () => window.location.reload()
): (() => void) => {
  if (!sw) return () => {};
  // The very first install also "takes over" the page: that is not an update.
  const hadVersion = !!sw.controller;
  let reloaded = false;
  const onTakeOver = () => {
    if (!hadVersion || reloaded) return;
    reloaded = true;
    reload();
  };
  sw.addEventListener('controllerchange', onTakeOver);
  const timer = setInterval(() => {
    sw.getRegistration()
      .then((r) => r?.update())
      .catch(() => undefined);
  }, UPDATE_CHECK_MS);
  return () => {
    sw.removeEventListener('controllerchange', onTakeOver);
    clearInterval(timer);
  };
};
