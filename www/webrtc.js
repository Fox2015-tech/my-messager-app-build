// Free public STUN servers for Wi-Fi-to-Wi-Fi calling
const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ]
};

let peerConnection = null;
let localStream = null;
let remoteStream = null;
let currentCallId = null;
let pendingIncomingCall = null;
let unsubscribeCalls = null;
let unsubscribeCallDoc = null;
let unsubscribeCandidates = null;
let pendingCandidates = [];
let callTimerInterval = null;
let callSeconds = 0;

const callScreen = document.getElementById('call-screen');
const remoteVideo = document.getElementById('remote-video');
const localVideo = document.getElementById('local-video');
const callStatusEl = document.getElementById('call-status');
const callTimerEl = document.getElementById('call-timer');
const incomingBanner = document.getElementById('incoming-call-banner');
const incomingCallerName = document.getElementById('incoming-caller-name');
const incomingCallType = document.getElementById('incoming-call-type');

// Listen for incoming calls in the currently open chat
function listenForIncomingCalls() {
  if (unsubscribeCalls) unsubscribeCalls();
  if (!chatId || !db) return;

  unsubscribeCalls = db.collection('chats')
    .doc(chatId)
    .collection('calls')
    .where('status', '==', 'ringing')
    .onSnapshot((snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const data = change.doc.data();
          // Ignore our own outgoing call
          if (data.caller === myUsername || currentCallId) return;

          pendingIncomingCall = { id: change.doc.id, ...data };
          incomingCallerName.textContent = data.callerName || data.caller || 'Friend';
          incomingCallType.textContent = data.isVideo ? 'Incoming video call...' : 'Incoming voice call...';
          incomingBanner.classList.remove('hidden');
        }
      });
    });
}

async function setupMedia(isVideo) {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: isVideo ? { facingMode: 'user' } : false
    });
  } catch (err) {
    console.warn('Could not open camera/mic, trying audio-only:', err);
    if (isVideo) {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } else {
      throw err;
    }
  }

  localVideo.srcObject = localStream;
  localVideo.classList.toggle('hidden', !localStream.getVideoTracks().length);

  remoteStream = new MediaStream();
  remoteVideo.srcObject = remoteStream;
}

function createPeerConnection(callDocRef, localCandCol) {
  peerConnection = new RTCPeerConnection(rtcConfig);
  pendingCandidates = [];

  // Push local camera/mic tracks to peer connection
  localStream.getTracks().forEach((track) => {
    peerConnection.addTrack(track, localStream);
  });

  // Receive remote tracks
  peerConnection.ontrack = (event) => {
    event.streams[0].getTracks().forEach((track) => {
      remoteStream.addTrack(track);
    });
  };

  // Send ICE candidates to Firestore
  peerConnection.onicecandidate = (event) => {
    if (event.candidate) {
      callDocRef.collection(localCandCol).add(event.candidate.toJSON()).catch(() => {});
    }
  };

  // Update UI when connected or disconnected
  peerConnection.onconnectionstatechange = () => {
    const state = peerConnection.connectionState;
    if (state === 'connected') {
      callStatusEl.textContent = 'Connected';
      startCallTimer();
    } else if (state === 'failed' || state === 'disconnected' || state === 'closed') {
      if (state === 'failed') callStatusEl.textContent = 'Connection failed (check Wi-Fi)';
    }
  };
}

async function flushQueuedCandidates() {
  if (!peerConnection || !peerConnection.remoteDescription) return;
  while (pendingCandidates.length > 0) {
    const cand = pendingCandidates.shift();
    try {
      await peerConnection.addIceCandidate(new RTCIceCandidate(cand));
    } catch (err) {
      console.warn('Skipped ICE candidate:', err);
    }
  }
}

// Start outgoing voice or video call
async function startCall(isVideo) {
  if (!chatId || !db || currentCallId) return;

  try {
    await setupMedia(isVideo);
  } catch (err) {
    alert('Allow Microphone/Camera permission to make a call.');
    return;
  }

  callStatusEl.textContent = isVideo ? 'Video calling...' : 'Calling...';
  callTimerEl.textContent = '00:00';
  callScreen.classList.remove('hidden');

  const callDocRef = db.collection('chats').doc(chatId).collection('calls').doc();
  currentCallId = callDocRef.id;

  createPeerConnection(callDocRef, 'callerCandidates');

  const offer = await peerConnection.createOffer();
  await peerConnection.setLocalDescription(offer);

  await callDocRef.set({
    caller: myUsername,
    callerName: myDisplayName || myUsername,
    isVideo,
    status: 'ringing',
    offer: { type: offer.type, sdp: offer.sdp },
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  });

  // Listen for answer or hangup
  unsubscribeCallDoc = callDocRef.onSnapshot(async (snap) => {
    const data = snap.data();
    if (!data) return;

    if (data.status === 'ended' || data.status === 'declined') {
      cleanupCall(false);
      return;
    }

    if (data.answer && !peerConnection.currentRemoteDescription) {
      await peerConnection.setRemoteDescription(new RTCSessionDescription(data.answer));
      await flushQueuedCandidates();
    }
  });

  // Listen for callee ICE candidates
  unsubscribeCandidates = callDocRef.collection('calleeCandidates').onSnapshot((snap) => {
    snap.docChanges().forEach((change) => {
      if (change.type === 'added') {
        const cand = change.doc.data();
        if (peerConnection.remoteDescription) {
          peerConnection.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          pendingCandidates.push(cand);
        }
      }
    });
  });
}

// Answer incoming call
async function answerCall() {
  if (!pendingIncomingCall || !chatId) return;
  const callData = pendingIncomingCall;
  pendingIncomingCall = null;
  incomingBanner.classList.add('hidden');

  try {
    await setupMedia(callData.isVideo);
  } catch (err) {
    alert('Allow Microphone/Camera permission to answer.');
    await declineCall(callData.id);
    return;
  }

  callStatusEl.textContent = 'Connecting...';
  callTimerEl.textContent = '00:00';
  callScreen.classList.remove('hidden');

  const callDocRef = db.collection('chats').doc(chatId).collection('calls').doc(callData.id);
  currentCallId = callData.id;

  createPeerConnection(callDocRef, 'calleeCandidates');

  await peerConnection.setRemoteDescription(new RTCSessionDescription(callData.offer));
  const answer = await peerConnection.createAnswer();
  await peerConnection.setLocalDescription(answer);

  await callDocRef.update({
    answer: { type: answer.type, sdp: answer.sdp },
    status: 'active'
  });

  await flushQueuedCandidates();

  // Listen for caller hangup
  unsubscribeCallDoc = callDocRef.onSnapshot((snap) => {
    const data = snap.data();
    if (data && (data.status === 'ended' || data.status === 'declined')) {
      cleanupCall(false);
    }
  });

  // Listen for caller ICE candidates
  unsubscribeCandidates = callDocRef.collection('callerCandidates').onSnapshot((snap) => {
    snap.docChanges().forEach((change) => {
      if (change.type === 'added') {
        const cand = change.doc.data();
        if (peerConnection.remoteDescription) {
          peerConnection.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          pendingCandidates.push(cand);
        }
      }
    });
  });
}

async function declineCall(callIdOverride) {
  const id = callIdOverride || pendingIncomingCall?.id;
  pendingIncomingCall = null;
  incomingBanner.classList.add('hidden');
  if (id && chatId) {
    await db.collection('chats').doc(chatId).collection('calls').doc(id).update({
      status: 'declined'
    }).catch(() => {});
  }
}

async function hangUp() {
  cleanupCall(true);
}

function cleanupCall(notifyRemote) {
  if (notifyRemote && currentCallId && chatId) {
    db.collection('chats').doc(chatId).collection('calls').doc(currentCallId).update({
      status: 'ended'
    }).catch(() => {});
  }

  if (unsubscribeCallDoc) { unsubscribeCallDoc(); unsubscribeCallDoc = null; }
  if (unsubscribeCandidates) { unsubscribeCandidates(); unsubscribeCandidates = null; }
  if (peerConnection) { peerConnection.close(); peerConnection = null; }
  if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }

  remoteVideo.srcObject = null;
  localVideo.srcObject = null;
  currentCallId = null;
  pendingCandidates = [];
  stopCallTimer();
  callScreen.classList.add('hidden');
  incomingBanner.classList.add('hidden');
}

function startCallTimer() {
  if (callTimerInterval) return;
  callSeconds = 0;
  callTimerInterval = setInterval(() => {
    callSeconds += 1;
    const m = String(Math.floor(callSeconds / 60)).padStart(2, '0');
    const s = String(callSeconds % 60).padStart(2, '0');
    callTimerEl.textContent = `${m}:${s}`;
  }, 1000);
}

function stopCallTimer() {
  if (callTimerInterval) {
    clearInterval(callTimerInterval);
    callTimerInterval = null;
  }
}

// Button listeners
document.getElementById('btn-voice-call')?.addEventListener('click', () => startCall(false));
document.getElementById('btn-video-call')?.addEventListener('click', () => startCall(true));
document.getElementById('btn-answer-call')?.addEventListener('click', answerCall);
document.getElementById('btn-decline-call')?.addEventListener('click', () => declineCall());
document.getElementById('btn-hangup')?.addEventListener('click', hangUp);

document.getElementById('btn-toggle-mic')?.addEventListener('click', (e) => {
  const track = localStream?.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  e.target.textContent = track.enabled ? 'Mute' : 'Unmute';
});

document.getElementById('btn-toggle-cam')?.addEventListener('click', (e) => {
  const track = localStream?.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  e.target.textContent = track.enabled ? 'Cam Off' : 'Cam On';
});
