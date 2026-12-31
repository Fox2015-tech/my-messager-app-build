async function setupPushNotifications() {
  const { PushNotifications } = window.Capacitor?.Plugins || {};
  if (!PushNotifications) return;

  let perm = await PushNotifications.checkPermissions();
  if (perm.receive !== 'granted') {
    perm = await PushNotifications.requestPermissions();
  }

  if (perm.receive === 'granted') {
    await PushNotifications.register();

    PushNotifications.addListener('registration', (token) => {
      console.log('FCM Token:', token.value);
      window.currentFcmToken = token.value;
      if (typeof saveTokenToFirebase === 'function') {
        saveTokenToFirebase(token.value);
      }
    });

    PushNotifications.addListener('pushNotificationReceived', (notification) => {
      showXboxToast(notification.title || 'New Message', notification.body || '');
    });
  }
}

function showXboxToast(sender, message) {
  // Windows & macOS Electron floating Xbox-style popup
  if (window.desktopNotify?.isDesktop) {
    window.desktopNotify.show(sender, message);
    return;
  }

  // Android / Web in-app sliding Xbox-style banner
  const toast = document.getElementById('xbox-toast');
  const toastSender = document.getElementById('toast-sender');
  const toastBody = document.getElementById('toast-body');
  if (!toast) return;

  toastSender.textContent = sender;
  toastBody.textContent = message;

  const audio = new Audio('assets/xbox-ping.mp3');
  audio.play().catch(() => {});

  toast.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, 4000);
}

document.addEventListener('DOMContentLoaded', setupPushNotifications);
