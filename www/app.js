(function () {
  "use strict";

  // Pre-filled with values from android/app/google-services.json.
  // Paste your Firebase Web App apiKey and appId from:
  // Firebase Console -> Project Settings -> Your apps -> Web app
  const FIREBASE_CONFIG = {
    apiKey: "YOUR_API_KEY",
    authDomain: "my-messager-app-wowow.firebaseapp.com",
    projectId: "my-messager-app-wowow",
    storageBucket: "my-messager-app-wowow.firebasestorage.app",
    messagingSenderId: "955778404447",
    appId: "YOUR_FIREBASE_WEB_APP_ID",
  };

  const STORAGE_KEY = "duet_profile";

  let db = null;
  let profile = null;
  let messagesUnsub = null;
  let membersUnsub = null;
  let initialMessagesLoaded = false;
  const renderedMessageIds = new Set();

  function getEl(id) {
    return document.getElementById(id);
  }

  function isFirebaseConfigured() {
    const apiKey = FIREBASE_CONFIG.apiKey || "";
    const appId = FIREBASE_CONFIG.appId || "";
    return (
      apiKey.trim().length > 0 &&
      !apiKey.startsWith("YOUR_") &&
      appId.trim().length > 0 &&
      !appId.startsWith("YOUR_")
    );
  }

  function normalizeRoomId(raw) {
    return String(raw || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
  }

  function loadProfile() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.userId || !parsed.userName || !parsed.roomCode) {
        return null;
      }
      return parsed;
    } catch (_err) {
      return null;
    }
  }

  function saveProfile(nextProfile) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextProfile));
  }

  function generateUserId() {
    return `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function formatTime(msg) {
    let date = null;
    if (msg.createdAt && typeof msg.createdAt.toDate === "function") {
      date = msg.createdAt.toDate();
    } else if (msg.clientTimestamp) {
      date = new Date(msg.clientTimestamp);
    }
    if (!date || Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function ensureFirebase() {
    if (db) return db;
    if (!isFirebaseConfigured()) return null;
    if (typeof firebase === "undefined") {
      console.warn("[Duet] Firebase SDK not loaded.");
      return null;
    }
    if (!firebase.apps.length) {
      firebase.initializeApp(FIREBASE_CONFIG);
    }
    db = firebase.firestore();
    return db;
  }

  function clearMessagesUI() {
    const container = getEl("messages-container");
    const emptyState = getEl("empty-state");
    renderedMessageIds.clear();
    if (!container) return;

    Array.from(container.querySelectorAll(".message-row")).forEach((el) => el.remove());
    if (emptyState) emptyState.classList.remove("hidden");
  }

  function appendMessage(id, msg) {
    if (renderedMessageIds.has(id)) return;
    renderedMessageIds.add(id);

    const container = getEl("messages-container");
    const emptyState = getEl("empty-state");
    if (!container) return;

    if (emptyState) emptyState.classList.add("hidden");

    const isMe = profile && msg.senderId === profile.userId;
    const row = document.createElement("div");
    row.className = `message-row ${isMe ? "me" : "them"}`;

    const bubble = document.createElement("div");
    bubble.className = "message-bubble";
    bubble.textContent = String(msg.text || "");

    const meta = document.createElement("div");
    meta.className = "message-meta";
    const timeStr = formatTime(msg);
    const label = isMe ? "You" : msg.senderName || profile?.partnerName || "Partner";
    meta.textContent = timeStr ? `${label} · ${timeStr}` : label;

    row.appendChild(bubble);
    row.appendChild(meta);
    container.appendChild(row);
    container.scrollTop = container.scrollHeight;
  }

  function updateHeader(partnerDisplayName, statusText) {
    const titleEl = getEl("chat-title");
    const statusEl = getEl("chat-status");
    if (titleEl) {
      titleEl.textContent = partnerDisplayName || profile?.partnerName || "Duet";
    }
    if (statusEl && statusText) {
      statusEl.textContent = statusText;
    }
  }

  function teardownRoomListeners() {
    if (messagesUnsub) {
      messagesUnsub();
      messagesUnsub = null;
    }
    if (membersUnsub) {
      membersUnsub();
      membersUnsub = null;
    }
    initialMessagesLoaded = false;
    if (window.DuetWebRTC) {
      window.DuetWebRTC.destroy();
    }
    if (window.DuetNotifications) {
      window.DuetNotifications.cleanupPushListeners();
    }
  }

  async function enterRoom(nextProfile) {
    teardownRoomListeners();
    profile = nextProfile;
    saveProfile(profile);

    getEl("splash-screen").classList.add("hidden");
    getEl("chat-screen").classList.remove("hidden");
    clearMessagesUI();

    const roomId = normalizeRoomId(profile.roomCode);
    const warning = getEl("config-warning");
    const firestore = ensureFirebase();

    if (!firestore) {
      if (warning) warning.classList.remove("hidden");
      updateHeader(profile.partnerName || "Duet", `Room: ${roomId} (offline setup mode)`);
      return;
    }

    if (warning) warning.classList.add("hidden");
    updateHeader(profile.partnerName || "Duet", `Room: ${roomId}`);

    // Register self in room members
    const membersRef = firestore.collection("rooms").doc(roomId).collection("members");
    membersRef
      .doc(profile.userId)
      .set(
        {
          userName: profile.userName,
          lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      )
      .catch((err) => console.warn("[Duet] Member update failed:", err));

    // Watch partner presence/name
    membersUnsub = membersRef.onSnapshot(
      (snapshot) => {
        let partnerFound = null;
        snapshot.forEach((doc) => {
          if (doc.id !== profile.userId) {
            partnerFound = doc.data();
          }
        });
        if (partnerFound && partnerFound.userName) {
          updateHeader(partnerFound.userName, `Room: ${roomId} · connected`);
        } else {
          updateHeader(profile.partnerName || "Duet", `Room: ${roomId} · waiting for partner`);
        }
      },
      (err) => console.warn("[Duet] Members listener error:", err)
    );

    // Subscribe to messages
    const messagesRef = firestore
      .collection("rooms")
      .doc(roomId)
      .collection("messages")
      .orderBy("createdAt", "asc");

    initialMessagesLoaded = false;
    messagesUnsub = messagesRef.onSnapshot(
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === "added") {
            const data = change.doc.data() || {};
            appendMessage(change.doc.id, data);

            if (
              initialMessagesLoaded &&
              data.senderId &&
              data.senderId !== profile.userId &&
              window.DuetNotifications
            ) {
              window.DuetNotifications.showBanner(
                data.senderName || profile.partnerName || "Partner",
                data.text || "New message"
              );
            }
          }
        });
        initialMessagesLoaded = true;
      },
      (err) => {
        console.warn("[Duet] Messages listener error:", err);
        updateHeader(profile.partnerName || "Duet", "Firestore error — check rules");
      }
    );

    // Initialize WebRTC signaling
    if (window.DuetWebRTC) {
      window.DuetWebRTC.init({
        db: firestore,
        roomId,
        userId: profile.userId,
        userName: profile.userName,
      });
    }

    // Initialize native Android push notifications (gracefully skipped in browsers)
    if (window.DuetNotifications) {
      window.DuetNotifications.initPushNotifications({
        db: firestore,
        roomId,
        userId: profile.userId,
        userName: profile.userName,
      });
    }
  }

  async function sendMessage(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed || !profile) return;

    const roomId = normalizeRoomId(profile.roomCode);
    const firestore = ensureFirebase();

    if (!firestore) {
      appendMessage(`local_${Date.now()}`, {
        senderId: profile.userId,
        senderName: profile.userName,
        text: trimmed,
        clientTimestamp: Date.now(),
      });
      return;
    }

    try {
      await firestore.collection("rooms").doc(roomId).collection("messages").add({
        senderId: profile.userId,
        senderName: profile.userName,
        text: trimmed,
        clientTimestamp: Date.now(),
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
    } catch (err) {
      console.warn("[Duet] Failed to send message:", err);
      if (window.DuetNotifications) {
        window.DuetNotifications.showBanner("Send Failed", err.message || "Check Firestore rules");
      }
    }
  }

  function showSplashForEditing() {
    teardownRoomListeners();
    if (profile) {
      getEl("input-username").value = profile.userName || "";
      getEl("input-partner").value = profile.partnerName || "";
      getEl("input-room").value = profile.roomCode || "";
    }
    getEl("chat-screen").classList.add("hidden");
    getEl("splash-screen").classList.remove("hidden");
  }

  function bindUI() {
    const joinForm = getEl("join-form");
    const joinError = getEl("join-error");

    joinForm.addEventListener("submit", (event) => {
      event.preventDefault();
      joinError.classList.add("hidden");

      const userName = getEl("input-username").value.trim();
      const partnerName = getEl("input-partner").value.trim();
      const roomCode = getEl("input-room").value.trim();
      const roomId = normalizeRoomId(roomCode);

      if (!userName) {
        joinError.textContent = "Please enter your name.";
        joinError.classList.remove("hidden");
        return;
      }
      if (!roomId) {
        joinError.textContent = "Please enter a valid room code (letters or numbers).";
        joinError.classList.remove("hidden");
        return;
      }

      const existing = loadProfile();
      enterRoom({
        userId: existing ? existing.userId : generateUserId(),
        userName,
        partnerName,
        roomCode: roomId,
      });
    });

    const msgForm = getEl("message-form");
    const msgInput = getEl("message-input");
    msgForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = msgInput.value;
      if (!text.trim()) return;
      msgInput.value = "";
      await sendMessage(text);
    });

    getEl("btn-test-banner").addEventListener("click", () => {
      if (window.DuetNotifications) {
        const sender = (profile && profile.partnerName) || "Partner";
        window.DuetNotifications.showBanner(
          sender,
          "Xbox-style banner test — looking sharp on mobile!"
        );
      }
    });

    getEl("btn-voice-call").addEventListener("click", async () => {
      try {
        await window.DuetWebRTC.startCall("audio");
      } catch (err) {
        window.DuetNotifications.showBanner("Voice Call", err.message || "Unable to start call");
      }
    });

    getEl("btn-video-call").addEventListener("click", async () => {
      try {
        await window.DuetWebRTC.startCall("video");
      } catch (err) {
        window.DuetNotifications.showBanner("Video Call", err.message || "Unable to start call");
      }
    });

    getEl("btn-settings").addEventListener("click", showSplashForEditing);

    getEl("btn-accept-call").addEventListener("click", async () => {
      try {
        await window.DuetWebRTC.acceptIncomingCall();
      } catch (err) {
        window.DuetNotifications.showBanner("Call Error", err.message || "Unable to answer call");
      }
    });

    getEl("btn-decline-call").addEventListener("click", () => {
      window.DuetWebRTC.declineIncomingCall();
    });

    getEl("btn-toggle-mic").addEventListener("click", () => {
      window.DuetWebRTC.toggleMute();
    });

    getEl("btn-toggle-cam").addEventListener("click", () => {
      window.DuetWebRTC.toggleCamera();
    });

    getEl("btn-flip-cam").addEventListener("click", () => {
      window.DuetWebRTC.flipCamera();
    });

    getEl("btn-end-call").addEventListener("click", () => {
      window.DuetWebRTC.endCall(true);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindUI();
    const saved = loadProfile();
    if (saved) {
      enterRoom(saved);
    }
  });
})();
