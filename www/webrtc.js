(function () {
  "use strict";

  // Replace Metered TURN placeholders with your credentials from https://www.metered.ca/
  const ICE_SERVERS = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    {
      urls: "turn:a.relay.metered.ca:80",
      username: "YOUR_METERED_USERNAME",
      credential: "YOUR_METERED_CREDENTIAL",
    },
    {
      urls: "turn:a.relay.metered.ca:443",
      username: "YOUR_METERED_USERNAME",
      credential: "YOUR_METERED_CREDENTIAL",
    },
    {
      urls: "turns:a.relay.metered.ca:443?transport=tcp",
      username: "YOUR_METERED_USERNAME",
      credential: "YOUR_METERED_CREDENTIAL",
    },
  ];

  let state = {
    db: null,
    roomId: null,
    userId: null,
    userName: null,
    onStateChange: null,
    pc: null,
    localStream: null,
    remoteStream: null,
    activeCallId: null,
    currentCallType: "audio",
    facingMode: "user",
    micMuted: false,
    camOff: false,
    callDocUnsub: null,
    activeCallUnsub: null,
    candidatesUnsub: null,
    timerInterval: null,
    callStartedAt: null,
    pendingOffer: null,
    lastAlertedCallId: null,
  };

  function getEl(id) {
    return document.getElementById(id);
  }

  function hasPlaceholder(val) {
    return typeof val !== "string" || !val.trim() || val.includes("YOUR_");
  }

  function getActiveIceServers() {
    let skippedTurn = false;
    const filtered = ICE_SERVERS.filter((server) => {
      const urls = Array.isArray(server.urls) ? server.urls.join(",") : String(server.urls || "");
      const isTurn = urls.startsWith("turn:") || urls.startsWith("turns:");
      if (!isTurn) return true;
      if (hasPlaceholder(server.username) || hasPlaceholder(server.credential)) {
        skippedTurn = true;
        return false;
      }
      return true;
    });

    if (skippedTurn) {
      console.warn(
        "[DuetWebRTC] Metered TURN placeholders detected; using STUN only until YOUR_METERED_USERNAME / YOUR_METERED_CREDENTIAL are filled in www/webrtc.js."
      );
    }

    return filtered;
  }

  function getCallDocRef() {
    if (!state.db || !state.roomId) return null;
    return state.db.collection("rooms").doc(state.roomId).collection("calls").doc("active");
  }

  function notifyState(statusText) {
    const label = getEl("call-state-label");
    if (label && statusText) {
      label.textContent = statusText;
    }
    if (typeof state.onStateChange === "function") {
      state.onStateChange(statusText);
    }
  }

  function startTimer() {
    stopTimer();
    state.callStartedAt = Date.now();
    const timerEl = getEl("call-timer");
    if (timerEl) timerEl.textContent = "00:00";

    state.timerInterval = setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - state.callStartedAt) / 1000);
      const mins = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
      const secs = String(elapsedSec % 60).padStart(2, "0");
      if (timerEl) timerEl.textContent = `${mins}:${secs}`;
    }, 1000);
  }

  function stopTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    state.callStartedAt = null;
    const timerEl = getEl("call-timer");
    if (timerEl) timerEl.textContent = "00:00";
  }

  function showIncomingModal(callerName, callType) {
    const modal = getEl("incoming-call-modal");
    const nameEl = getEl("incoming-caller-name");
    const typeEl = getEl("incoming-call-type");
    const label = callType === "video" ? "Incoming Video Call" : "Incoming Voice Call";

    if (nameEl) nameEl.textContent = callerName || "Partner";
    if (typeEl) typeEl.textContent = label;
    if (modal) modal.classList.remove("hidden");

    if (window.DuetNotifications) {
      window.DuetNotifications.showBanner(callerName || "Partner", label, 6000);
    }
  }

  function hideIncomingModal() {
    const modal = getEl("incoming-call-modal");
    if (modal) modal.classList.add("hidden");
  }

  function showCallOverlay(peerName, callType, statusText) {
    const overlay = getEl("call-overlay");
    const peerEl = getEl("call-peer-name");
    const camBtn = getEl("btn-toggle-cam");
    const flipBtn = getEl("btn-flip-cam");
    const micBtn = getEl("btn-toggle-mic");

    if (peerEl) peerEl.textContent = peerName || "Partner";
    if (overlay) {
      overlay.classList.remove("hidden");
      overlay.classList.toggle("is-video", callType === "video");
    }
    if (camBtn) {
      camBtn.classList.toggle("hidden", callType !== "video");
      camBtn.classList.remove("active-off");
      camBtn.textContent = "Cam";
    }
    if (flipBtn) {
      flipBtn.classList.toggle("hidden", callType !== "video");
    }
    if (micBtn) {
      micBtn.classList.remove("active-off");
      micBtn.textContent = "Mic";
    }

    notifyState(statusText || "Connecting...");
  }

  function hideCallOverlay() {
    const overlay = getEl("call-overlay");
    const localVideo = getEl("local-video");
    const remoteVideo = getEl("remote-video");
    if (overlay) {
      overlay.classList.add("hidden");
      overlay.classList.remove("is-video");
    }
    if (localVideo) localVideo.srcObject = null;
    if (remoteVideo) remoteVideo.srcObject = null;
  }

  async function clearSubcollection(docRef, name) {
    try {
      const snap = await docRef.collection(name).get();
      if (snap.empty) return;
      const batch = state.db.batch();
      snap.forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
    } catch (err) {
      console.warn(`[DuetWebRTC] Failed to clear ${name}:`, err);
    }
  }

  function createPeerConnection() {
    const pc = new RTCPeerConnection({ iceServers: getActiveIceServers() });
    state.remoteStream = new MediaStream();

    const remoteVideo = getEl("remote-video");
    if (remoteVideo) {
      remoteVideo.srcObject = state.remoteStream;
    }

    pc.ontrack = (event) => {
      event.streams.forEach((stream) => {
        stream.getTracks().forEach((track) => {
          if (!state.remoteStream.getTracks().some((t) => t.id === track.id)) {
            state.remoteStream.addTrack(track);
          }
        });
      });
      if (remoteVideo && remoteVideo.paused) {
        remoteVideo.play().catch(() => {});
      }
    };

    pc.onconnectionstatechange = () => {
      const cs = pc.connectionState;
      if (cs === "connected") {
        notifyState("Connected");
        if (!state.timerInterval) startTimer();
      } else if (cs === "connecting") {
        notifyState("Connecting...");
      } else if (cs === "disconnected") {
        notifyState("Reconnecting...");
      } else if (cs === "failed") {
        notifyState("Connection failed");
        endCall(false);
      }
    };

    return pc;
  }

  async function acquireMedia(callType) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera/microphone access is unavailable in this environment.");
    }
    const constraints =
      callType === "video"
        ? { audio: true, video: { facingMode: state.facingMode } }
        : { audio: true, video: false };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    const localVideo = getEl("local-video");
    if (localVideo && callType === "video") {
      localVideo.srcObject = stream;
    }
    return stream;
  }

  function cleanupCallSession() {
    if (state.activeCallUnsub) {
      state.activeCallUnsub();
      state.activeCallUnsub = null;
    }
    if (state.candidatesUnsub) {
      state.candidatesUnsub();
      state.candidatesUnsub = null;
    }
    if (state.pc) {
      try {
        state.pc.onicecandidate = null;
        state.pc.ontrack = null;
        state.pc.onconnectionstatechange = null;
        state.pc.close();
      } catch (_err) {
        // Ignore close errors.
      }
      state.pc = null;
    }
    if (state.localStream) {
      state.localStream.getTracks().forEach((track) => track.stop());
      state.localStream = null;
    }
    if (state.remoteStream) {
      state.remoteStream.getTracks().forEach((track) => track.stop());
      state.remoteStream = null;
    }
    state.activeCallId = null;
    state.pendingOffer = null;
    state.micMuted = false;
    state.camOff = false;
    stopTimer();
    hideIncomingModal();
    hideCallOverlay();
  }

  function init({ db, roomId, userId, userName, onStateChange }) {
    destroy();

    state.db = db;
    state.roomId = roomId;
    state.userId = userId;
    state.userName = userName;
    state.onStateChange = onStateChange || null;

    const callDocRef = getCallDocRef();
    if (!callDocRef) return;

    state.callDocUnsub = callDocRef.onSnapshot(
      (snapshot) => {
        if (!snapshot.exists) {
          if (state.pendingOffer) {
            state.pendingOffer = null;
            hideIncomingModal();
          }
          return;
        }

        const data = snapshot.data();
        if (!data) return;

        // Handle incoming ringing call from partner
        if (
          data.status === "ringing" &&
          data.callerId &&
          data.callerId !== state.userId &&
          data.offer
        ) {
          const isFresh =
            !data.createdAtMs || Date.now() - data.createdAtMs < 2 * 60 * 1000;
          if (!isFresh) return;

          if (!state.pc && data.callId !== state.lastAlertedCallId) {
            state.lastAlertedCallId = data.callId;
            state.pendingOffer = data;
            showIncomingModal(data.callerName, data.callType || "audio");
          }
          return;
        }

        // If call ended or was declined while ringing/active
        if (data.status === "ended" || data.status === "declined") {
          if (state.pendingOffer && state.pendingOffer.callId === data.callId) {
            state.pendingOffer = null;
            hideIncomingModal();
          }
          if (state.activeCallId && state.activeCallId === data.callId) {
            cleanupCallSession();
            notifyState(data.status === "declined" ? "Call declined" : "Call ended");
          }
        }
      },
      (err) => {
        console.warn("[DuetWebRTC] Call listener error:", err);
      }
    );
  }

  async function startCall(callType = "audio") {
    const callDocRef = getCallDocRef();
    if (!callDocRef) {
      throw new Error("Connect Firebase first to place calls.");
    }
    if (state.pc) {
      return;
    }

    state.currentCallType = callType;
    const callId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    state.activeCallId = callId;
    state.lastAlertedCallId = callId;

    try {
      state.localStream = await acquireMedia(callType);
      showCallOverlay("Calling...", callType, "Ringing...");

      await Promise.all([
        clearSubcollection(callDocRef, "callerCandidates"),
        clearSubcollection(callDocRef, "calleeCandidates"),
      ]);

      state.pc = createPeerConnection();
      state.localStream.getTracks().forEach((track) => {
        state.pc.addTrack(track, state.localStream);
      });

      const callerCandidatesRef = callDocRef.collection("callerCandidates");
      const calleeCandidatesRef = callDocRef.collection("calleeCandidates");

      state.pc.onicecandidate = (event) => {
        if (event.candidate) {
          callerCandidatesRef.add(event.candidate.toJSON()).catch(() => {});
        }
      };

      const offer = await state.pc.createOffer();
      await state.pc.setLocalDescription(offer);

      await callDocRef.set({
        callId,
        status: "ringing",
        callType,
        callerId: state.userId,
        callerName: state.userName || "Partner",
        offer: { type: offer.type, sdp: offer.sdp },
        answer: null,
        createdAtMs: Date.now(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      });

      state.activeCallUnsub = callDocRef.onSnapshot(async (snap) => {
        const data = snap.data();
        if (!data || data.callId !== callId) return;

        if (data.calleeName) {
          const peerEl = getEl("call-peer-name");
          if (peerEl) peerEl.textContent = data.calleeName;
        }

        if (state.pc && !state.pc.currentRemoteDescription && data.answer) {
          try {
            await state.pc.setRemoteDescription(new RTCSessionDescription(data.answer));
            notifyState("Connected");
            if (!state.timerInterval) startTimer();
          } catch (err) {
            console.warn("[DuetWebRTC] Failed to set remote answer:", err);
          }
        }
      });

      state.candidatesUnsub = calleeCandidatesRef.onSnapshot((snap) => {
        snap.docChanges().forEach(async (change) => {
          if (change.type === "added" && state.pc && state.pc.remoteDescription) {
            try {
              await state.pc.addIceCandidate(new RTCIceCandidate(change.doc.data()));
            } catch (err) {
              console.warn("[DuetWebRTC] Error adding callee ICE candidate:", err);
            }
          }
        });
      });
    } catch (err) {
      cleanupCallSession();
      throw err;
    }
  }

  async function acceptIncomingCall() {
    const callDocRef = getCallDocRef();
    const offerData = state.pendingOffer;
    if (!callDocRef || !offerData) return;

    hideIncomingModal();
    state.pendingOffer = null;
    state.activeCallId = offerData.callId;
    state.currentCallType = offerData.callType || "audio";

    try {
      state.localStream = await acquireMedia(state.currentCallType);
      showCallOverlay(offerData.callerName || "Partner", state.currentCallType, "Connecting...");

      state.pc = createPeerConnection();
      state.localStream.getTracks().forEach((track) => {
        state.pc.addTrack(track, state.localStream);
      });

      const callerCandidatesRef = callDocRef.collection("callerCandidates");
      const calleeCandidatesRef = callDocRef.collection("calleeCandidates");

      state.pc.onicecandidate = (event) => {
        if (event.candidate) {
          calleeCandidatesRef.add(event.candidate.toJSON()).catch(() => {});
        }
      };

      await state.pc.setRemoteDescription(new RTCSessionDescription(offerData.offer));
      const answer = await state.pc.createAnswer();
      await state.pc.setLocalDescription(answer);

      await callDocRef.set(
        {
          status: "active",
          calleeId: state.userId,
          calleeName: state.userName || "Partner",
          answer: { type: answer.type, sdp: answer.sdp },
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      state.candidatesUnsub = callerCandidatesRef.onSnapshot((snap) => {
        snap.docChanges().forEach(async (change) => {
          if (change.type === "added" && state.pc && state.pc.remoteDescription) {
            try {
              await state.pc.addIceCandidate(new RTCIceCandidate(change.doc.data()));
            } catch (err) {
              console.warn("[DuetWebRTC] Error adding caller ICE candidate:", err);
            }
          }
        });
      });

      notifyState("Connected");
      if (!state.timerInterval) startTimer();
    } catch (err) {
      cleanupCallSession();
      throw err;
    }
  }

  async function declineIncomingCall() {
    const callDocRef = getCallDocRef();
    const offerData = state.pendingOffer;
    hideIncomingModal();
    state.pendingOffer = null;

    if (callDocRef && offerData) {
      try {
        await callDocRef.set(
          {
            status: "declined",
            updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } catch (_err) {
        // Ignore decline write errors.
      }
    }
  }

  async function endCall(updateRemote = true) {
    const callDocRef = getCallDocRef();
    const callId = state.activeCallId;
    cleanupCallSession();

    if (updateRemote && callDocRef && callId) {
      try {
        await callDocRef.set(
          {
            callId,
            status: "ended",
            updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } catch (_err) {
        // Ignore end write errors.
      }
    }
  }

  function toggleMute() {
    if (!state.localStream) return false;
    state.micMuted = !state.micMuted;
    state.localStream.getAudioTracks().forEach((track) => {
      track.enabled = !state.micMuted;
    });
    const btn = getEl("btn-toggle-mic");
    if (btn) {
      btn.classList.toggle("active-off", state.micMuted);
      btn.textContent = state.micMuted ? "Muted" : "Mic";
    }
    return state.micMuted;
  }

  function toggleCamera() {
    if (!state.localStream) return false;
    state.camOff = !state.camOff;
    state.localStream.getVideoTracks().forEach((track) => {
      track.enabled = !state.camOff;
    });
    const btn = getEl("btn-toggle-cam");
    if (btn) {
      btn.classList.toggle("active-off", state.camOff);
      btn.textContent = state.camOff ? "Cam Off" : "Cam";
    }
    return state.camOff;
  }

  async function flipCamera() {
    if (!state.localStream || !state.pc || state.currentCallType !== "video") return;
    const nextFacing = state.facingMode === "user" ? "environment" : "user";

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
        audio: false,
      });
      const newVideoTrack = newStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const sender = state.pc
        .getSenders()
        .find((s) => s.track && s.track.kind === "video");
      if (sender) {
        await sender.replaceTrack(newVideoTrack);
      }

      state.localStream.getVideoTracks().forEach((track) => {
        track.stop();
        state.localStream.removeTrack(track);
      });
      state.localStream.addTrack(newVideoTrack);
      newVideoTrack.enabled = !state.camOff;

      const localVideo = getEl("local-video");
      if (localVideo) {
        localVideo.srcObject = state.localStream;
        localVideo.style.transform = nextFacing === "user" ? "scaleX(-1)" : "none";
      }
      state.facingMode = nextFacing;
    } catch (err) {
      console.warn("[DuetWebRTC] Flip camera failed:", err);
    }
  }

  function destroy() {
    if (state.callDocUnsub) {
      state.callDocUnsub();
      state.callDocUnsub = null;
    }
    cleanupCallSession();
    state.db = null;
    state.roomId = null;
  }

  window.DuetWebRTC = {
    ICE_SERVERS,
    init,
    startCall,
    acceptIncomingCall,
    declineIncomingCall,
    endCall,
    toggleMute,
    toggleCamera,
    flipCamera,
    destroy,
  };
})();
