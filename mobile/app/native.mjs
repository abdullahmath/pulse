// Native features through Capacitor's plugin bridge. In a browser (development, end-to-end tests) each call falls back
// to the web equivalent or does nothing, so screens never check the platform. Nothing here uses the network.
const C = globalThis.Capacitor;
export const isNative = !!C?.isNativePlatform?.();
export const platform = isNative ? C.getPlatform() : 'web';
const plugin = (name) => (isNative ? C.registerPlugin(name) : null);
const Haptics = plugin('Haptics'), Share = plugin('Share'), Notifications = plugin('LocalNotifications'), KeepAwake = plugin('KeepAwake');
const SystemBars = plugin('SystemBars'), SplashScreen = plugin('SplashScreen'), App = plugin('App'), WindowColor = platform === 'android' ? plugin('WindowColor') : null;
export const Filesystem = plugin('Filesystem');
const quiet = (p) => Promise.resolve(p).catch(() => {}); // a missing vibration or bar colour must never break a screen

/** 'ready' | 'done' | 'error'. Never at the start of recording: a vibration then would shake the camera. */
export function haptic(kind) {
  if (!Haptics) return;
  quiet(kind === 'ready' ? Haptics.impact({ style: 'LIGHT' }) : Haptics.notification({ type: kind === 'done' ? 'SUCCESS' : 'ERROR' }));
}

let wakeLock = null;
export async function keepAwake(on) {
  if (KeepAwake) return quiet(on ? KeepAwake.keepAwake() : KeepAwake.allowSleep());
  if (on) wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
  else { quiet(wakeLock?.release()); wakeLock = null; }
}

/** 'light' | 'dark': the colour of the page behind the status and navigation bars (icons in the other colour). */
export function setBars(page) {
  if (!SystemBars) return;
  quiet(SystemBars.setStyle({ style: page === 'dark' ? 'DARK' : 'LIGHT' }));
  // Android with a WebView older than 140 draws the bars over the window, not the page: give it the page's colour.
  if (WindowColor) quiet(WindowColor.set({ color: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() }));
}
export const hideSplash = () => SplashScreen && quiet(SplashScreen.hide());
/** Deletes the copy a file share left in the app's cache, so deleted readings leave nothing behind. */
export const forgetShared = (name) => Filesystem && quiet(Filesystem.deleteFile({ path: name, directory: 'CACHE' }));

/** Share text, or a text file (CSV) through the system share sheet. Resolves false if nothing could be shared. */
export async function share({ title, text, file }) {
  if (Share) {
    try {
      if (file) {
        const { uri } = await Filesystem.writeFile({ path: file.name, data: file.data, directory: 'CACHE', encoding: 'utf8' });
        await Share.share({ title, dialogTitle: title, files: [uri] });
      } else await Share.share({ title, dialogTitle: title, text });
      return true;
    } catch (e) { return /cancel/i.test(e?.message ?? ''); } // closing the share sheet is not a failure
  }
  if (file) { // browser: save the file
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([file.data], { type: file.type })), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return true;
  }
  if (navigator.share) return navigator.share({ title, text }).then(() => true, (e) => e?.name === 'AbortError');
  return false;
}

/** Daily local reminder. Resolves 'on' | 'denied' | 'unavailable'. Asks for permission only when called. */
export async function setReminder(on, { hour, minute, title, body } = {}) {
  if (!Notifications) return 'unavailable';
  await quiet(Notifications.cancel({ notifications: [{ id: 1 }] }));
  if (!on) return 'off';
  const { display } = await Notifications.requestPermissions();
  if (display !== 'granted') return 'denied';
  // Inexact on purpose: a few minutes late is fine for a reminder, and exact alarms need a restricted permission.
  await Notifications.schedule({ notifications: [{ id: 1, title, body, schedule: { on: { hour, minute }, repeats: true, allowWhileIdle: true }, isExactNotification: false, extra: { route: '#/measure' } }] });
  return 'on';
}

/** Native events: back button, app paused or resumed, a reminder tapped, a deep link opened. */
export function onNative({ back, pause, resume, open }) {
  if (!App) return;
  App.addListener('backButton', back);
  App.addListener('pause', pause);
  App.addListener('resume', resume);
  App.addListener('appUrlOpen', ({ url }) => open(new URL(url).hostname)); // io.github.abdullahmath.pulse://measure
  Notifications.addListener('localNotificationActionPerformed', ({ notification }) => open(notification.extra?.route?.slice(2) ?? 'home'));
}

export const exitApp = () => App && quiet(App.exitApp());
export const appInfo = async () => (App ? App.getInfo().catch(() => null) : null);
