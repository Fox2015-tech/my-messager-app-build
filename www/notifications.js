(function () {
  "use strict";

  const PING_SRC = "assets/xbox-ping.mp3";
  let bannerTimer = null;
  let pingAudio = null;
  let pushListenerHandles = [];
  let bannerBound = false;

  function getElements() {
    return {
      banner: document.getElementById("xbox-banner"),
      sender: document.getElementById("xbox-sender"),
      preview: document.getElementById("xbox-preview"),
    };
  }

  function bindBannerDismiss() {
    if (bannerBound) return;
    const { banner } = getElements();
    if (!banner) return;
    banner.addEventListener("click", hideBanner);
    bannerBound = true;
  }

  function playPing() {
    try {
      if (!pingAudio) {
        pingAudio = new Audio(PING_SRC);
        pingAudio.preload = "auto";
      }
      pingAudio.currentTime = 0;
      const playPromise = pingAudio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          // Autoplay policies may block audio before first user gesture.
        });
      }
    } catch (_err) {
      // Ignore audio errors on unsupported environments.
    }

    try {
      if (navigator && typeof navigator.vibrate === "function") {
        navigator.vibrate(35);
      }
    } catch (_err) {
      // Ignore vibration errors.
    }
  }

  function hideBanner() {
    const { banner } = getElements();
    if (bannerTimer) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }
    if (banner) {
      banner.classList.remove("show");
    }
  }

  function showBanner(senderName, messagePreview, durationMs = 4200) {
    bindBannerDismiss();
    const { banner, sender, preview } = getElements();
    if (!banner || !sender || !preview) return;

    const safeSender = String(senderName || "Duet").trim() || "Duet";
    const safePreview = String(messagePreview || "New message").trim() || "New message";

    sender.textContent = safeSender;
    preview.textContent = safePreview;

    if (bannerTimer) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }

    // Force reflow so rapid notifications replay cleanly.
    banner.classList.remove("show");
    void banner.offsetWidth;
    banner.classList.add("show");

    playPing();

    bannerTimer = setTimeout(() => {
      banner.classList.remove("show");
      bannerTimer = null;
    }, durationMs);
  }

  async function cleanupPushListeners() {
    for (const handle of pushListenerHandles) {
      try {
        if (handle && typeof handle.remove === "function") {
          await handle.remove();
        }
      } catch (_err) {
        // Ignore cleanup errors.
      }
    }
    pushListenerHandles = [];
  }

  async function initPushNotifications({ db, roomId, userId, userName }) {
    await cleanupPushListeners();

    const cap = window.Capacitor;
    const isNative =
      Boolean(cap) &&
      typeof cap.isNativePlatform === "function" &&
      cap.isNativePlatform();
    const PushNotifications = cap && cap.Plugins ? cap.Plugins.PushNotifications : null;

    if (!isNative || !PushNotifications) {
      return { enabled: false, reason: "not-native" };
    }

    try {
      if (typeof PushNotifications.createChannel === "function") {
        await PushNotifications.createChannel({
          id: "duet_messages",
          name: "Duet Messages",
          description: "Private message and call notifications from Duet",
          importance: 5,
          visibility: 1,
          vibration: true,
        });
      }

      let permStatus = await PushNotifications.checkPermissions();
      if (permStatus.receive === "prompt") {
        permStatus = await PushNotifications.requestPermissions();
      }
      if (permStatus.receive !== "granted") {
        console.warn("[Duet] Push notification permission not granted.");
        return { enabled: false, reason: "permission-denied" };
      }

      const regHandle = await PushNotifications.addListener("registration", async (token) => {
        console.log("[Duet] FCM token registered.");
        if (db && roomId && userId && token && token.value) {
          try {
            await db
              .collection("rooms")
              .doc(roomId)
              .collection("members")
              .doc(userId)
              .set(
                {
                  userName: userName || "User",
                  fcmToken: token.value,
                  platform: "android",
                  updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                },
                { merge: true }
              );
          } catch (err) {
            console.warn("[Duet] Failed to save FCM token:", err);
          }
        }
      });

      const errHandle = await PushNotifications.addListener("registrationError", (err) => {
        console.warn("[Duet] Push registration error:", err);
      });

      const receivedHandle = await PushNotifications.addListener(
        "pushNotificationReceived",
        (notification) => {
          const title = (notification && notification.title) || "Duet";
          const body = (notification && notification.body) || "New message";
          showBanner(title, body);
        }
      );

      const actionHandle = await PushNotifications.addListener(
        "pushNotificationActionPerformed",
        (action) => {
          const notif = action && action.notification;
          if (notif && (notif.title || notif.body)) {
            showBanner(notif.title || "Duet", notif.body || "Opened message");
          }
        }
      );

      pushListenerHandles.push(regHandle, errHandle, receivedHandle, actionHandle);

      await PushNotifications.register();
      return { enabled: true };
    } catch (err) {
      console.warn("[Duet] Push initialization failed:", err);
      return { enabled: false, reason: err.message };
    }
  }

  document.addEventListener("DOMContentLoaded", bindBannerDismiss);

  window.DuetNotifications = {
    playPing,
    showBanner,
    hideBanner,
    initPushNotifications,
    cleanupPushListeners,
  };
})();
