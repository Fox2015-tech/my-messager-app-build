// PASTE YOUR OWN FIREBASE CONFIG HERE
const firebaseConfig = {
  apiKey: "AIzaSyAidCOnOyKGd1QhXysF2LgCN2Xs-BegXCc",
  authDomain: "my-messager-app-wowow.firebaseapp.com",
  projectId: "my-messager-app-wowow",
  storageBucket: "my-messager-app-wowow.firebasestorage.app",
  messagingSenderId: "955778404447",
  appId: "1:955778404447:web:aeeff083889e71306e0bea",
  measurementId: "G-ZCLKXTJ313"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

let myUsername = localStorage.getItem('duet_me') || '';
let myDisplayName = localStorage.getItem('duet_display') || myUsername;
let myAvatar = localStorage.getItem('duet_avatar') || 'assets/icon.jpg';
let currentTheme = localStorage.getItem('duet_theme') || 'liquid';

let chatId = '';
let activeChat = null;
let unsubscribeMessages = null;
let unsubscribeChatMeta = null;
let firstLoad = true;
let createMode = 'group';

// Presence & typing tracking
let presenceTimer = null;
let unsubPresence = null;
let presenceCheckTimer = null;
let lastFriendPresence = null;
let typingStopTimer = null;
let activeTypers = [];

// Cached member profiles for read-receipt names & mini avatars
const userProfiles = {};

// Quote-reply state
let pendingReply = null;

// Voice recording state
let mediaRecorder = null;
let audioChunks = [];
let recordTimer = null;
let recordSeconds = 0;
let recordCancelled = false;

const splashScreen = document.getElementById('splash-screen');
const loginScreen = document.getElementById('login-screen');
const appShell = document.getElementById('app-shell');
const chatMessages = document.getElementById('chat-messages');
const msgInput = document.getElementById('msg-input');
const chatListEl = document.getElementById('chat-list');

// Preset Liquid Glass wallpapers
const WALLPAPERS = {
  orbs: '',
  beach: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1920&q=85',
  sunset: 'https://images.unsplash.com/photo-1495616811223-4d98c6e9c869?auto=format&fit=crop&w=1920&q=85',
  ocean: 'https://images.unsplash.com/photo-1505118380757-91f5f5632de0?auto=format&fit=crop&w=1920&q=85'
};

// ---- Theme, Wallpaper, Glass Sliders & Accent Color ----
function applyTheme(theme) {
  currentTheme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('duet_theme', theme);
  document.querySelectorAll('.theme-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themePick === theme);
  });
}

function applyWallpaper(keyOrDataUrl) {
  const bg = document.querySelector('.glass-bg');
  if (!bg) return;

  const isPreset = Object.prototype.hasOwnProperty.call(WALLPAPERS, keyOrDataUrl);
  const url = isPreset ? WALLPAPERS[keyOrDataUrl] : keyOrDataUrl;

  if (url) {
    bg.style.backgroundImage = `url("${url}")`;
    document.documentElement.classList.add('has-wallpaper');
  } else {
    bg.style.backgroundImage = '';
    document.documentElement.classList.remove('has-wallpaper');
  }

  localStorage.setItem('duet_wallpaper', keyOrDataUrl || 'orbs');
  document.querySelectorAll('.wp-btn[data-wp]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.wp === keyOrDataUrl);
  });
}

function applyGlassBlur(px) {
  const val = Math.max(0, Math.min(40, Number(px) || 0));
  document.documentElement.style.setProperty('--glass-blur', `${val}px`);
  localStorage.setItem('duet_glass_blur', String(val));
  const slider = document.getElementById('glass-blur-slider');
  const label = document.getElementById('glass-blur-value');
  if (slider) slider.value = String(val);
  if (label) label.textContent = `${val}px`;
}

function applyGlassOpacity(pct) {
  const val = Math.max(5, Math.min(75, Number(pct) || 16));
  const alpha = val / 100;
  document.documentElement.style.setProperty('--glass-alpha', alpha.toFixed(2));
  document.documentElement.style.setProperty('--glass-alpha-low', (alpha * 0.32).toFixed(2));
  localStorage.setItem('duet_glass_opacity', String(val));
  const slider = document.getElementById('glass-opacity-slider');
  const label = document.getElementById('glass-opacity-value');
  if (slider) slider.value = String(val);
  if (label) label.textContent = `${val}%`;
}

function getContrastText(hex) {
  const clean = (hex || '#34d399').replace('#', '');
  if (clean.length !== 6) return '#062118';
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness > 150 ? '#062118' : '#ffffff';
}

function applyAccentColor(hex) {
  const color = hex || '#34d399';
  document.documentElement.style.setProperty('--accent', color);
  document.documentElement.style.setProperty('--accent-text', getContrastText(color));
  localStorage.setItem('duet_accent', color);
  const customInput = document.getElementById('accent-color-input');
  if (customInput) customInput.value = color;
  document.querySelectorAll('.accent-swatch').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.accentPick.toLowerCase() === color.toLowerCase());
  });
}

// Apply saved appearance immediately on load
applyTheme(currentTheme);
applyWallpaper(localStorage.getItem('duet_wallpaper') || 'beach');
applyGlassBlur(localStorage.getItem('duet_glass_blur') || 18);
applyGlassOpacity(localStorage.getItem('duet_glass_opacity') || 16);
applyAccentColor(localStorage.getItem('duet_accent') || '#34d399');

function syncProfileUI() {
  document.getElementById('my-display-name').textContent = myDisplayName || myUsername;
  document.getElementById('my-avatar').src = myAvatar || 'assets/icon.jpg';
  document.getElementById('settings-avatar-preview').src = myAvatar || 'assets/icon.jpg';
  document.getElementById('settings-username-input').value = myDisplayName || myUsername;
}

window.addEventListener('load', () => {
  setTimeout(() => {
    splashScreen.classList.add('fade-out');
    setTimeout(() => splashScreen.remove(), 450);
  }, 1200);

  if (myUsername) {
    enterApp();
  } else {
    loginScreen.classList.remove('hidden');
  }
});

document.getElementById('btn-enter-chat').addEventListener('click', async () => {
  const me = document.getElementById('username-input').value.trim().toLowerCase();
  const friend = document.getElementById('friend-input').value.trim().toLowerCase();
  if (!me) return;

  myUsername = me;
  myDisplayName = me;
  localStorage.setItem('duet_me', me);
  localStorage.setItem('duet_display', me);

  await saveProfileToFirebase();
  if (friend) await createOrOpenDM(friend);
  enterApp();
});

function enterApp() {
  syncProfileUI();
  loginScreen.classList.add('hidden');
  appShell.classList.remove('hidden');

  if (window.currentFcmToken) saveTokenToFirebase(window.currentFcmToken);
  startPresenceHeartbeat();
  listenForChats();
}

async function saveProfileToFirebase() {
  if (!myUsername) return;
  await db.collection('users').doc(myUsername).set({
    username: myUsername,
    displayName: myDisplayName || myUsername,
    avatar: myAvatar || 'assets/icon.jpg',
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  }, { merge: true }).catch(() => {});
}

function saveTokenToFirebase(token) {
  if (!myUsername || !token) return;
  db.collection('users').doc(myUsername).set({
    username: myUsername,
    fcmToken: token,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  }, { merge: true }).catch(() => {});
}

// Fetch and cache member avatars & display names for read receipts
async function loadMemberProfiles(members) {
  if (!Array.isArray(members) || !db) return;
  await Promise.all(members.map(async (username) => {
    if (!username || username === myUsername) return;
    try {
      const doc = await db.collection('users').doc(username).get();
      if (doc.exists) {
        const data = doc.data();
        userProfiles[username] = {
          displayName: data.displayName || username,
          avatar: data.avatar || 'assets/icon.jpg'
        };
      } else {
        userProfiles[username] = {
          displayName: username,
          avatar: 'assets/icon.jpg'
        };
      }
    } catch {
      userProfiles[username] = {
        displayName: username,
        avatar: 'assets/icon.jpg'
      };
    }
  }));

  // Refresh any already-rendered read receipts once profiles finish loading
  document.querySelectorAll('[data-msg-id][data-seen-by]').forEach((el) => {
    try {
      const seenBy = JSON.parse(el.dataset.seenBy || '[]');
      updateReadReceiptUI(el.dataset.msgId, seenBy);
    } catch {}
  });
}

// ---- Real Online/Offline Heartbeat Presence + Typing Status ----
function updateMyPresence(isOnline) {
  if (!db || !myUsername) return;
  db.collection('users').doc(myUsername).set({
    online: isOnline,
    lastSeen: Date.now()
  }, { merge: true }).catch(() => {});
}

function startPresenceHeartbeat() {
  if (presenceTimer) clearInterval(presenceTimer);
  updateMyPresence(document.visibilityState === 'visible');
  presenceTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      updateMyPresence(true);
    }
  }, 30000);
}

document.addEventListener('visibilitychange', () => {
  updateMyPresence(document.visibilityState === 'visible');
  if (document.visibilityState !== 'visible') setTypingState(false);
});
window.addEventListener('pagehide', () => {
  updateMyPresence(false);
  setTypingState(false);
});
window.addEventListener('beforeunload', () => {
  updateMyPresence(false);
  setTypingState(false);
});

function setTypingState(isTyping) {
  if (!chatId || !myUsername || !db) return;
  db.collection('chats').doc(chatId).set({
    typing: {
      [myUsername]: isTyping ? Date.now() : 0
    }
  }, { merge: true }).catch(() => {});
}

function renderChatSubtitle() {
  const subtitle = document.getElementById('chat-subtitle');
  if (!subtitle || !activeChat) return;

  if (activeTypers.length > 0) {
    subtitle.textContent = activeTypers.length === 1
      ? `${activeTypers[0]} is typing...`
      : `${activeTypers.join(', ')} are typing...`;
    subtitle.className = 'status-typing';
    return;
  }

  if (activeChat.type === 'group') {
    subtitle.textContent = activeChat.members.join(', ');
    subtitle.className = 'muted tiny';
    return;
  }

  const data = lastFriendPresence;
  const isFresh = data && data.lastSeen && (Date.now() - data.lastSeen < 60000);
  if (data && data.online && isFresh) {
    subtitle.textContent = 'Online';
    subtitle.className = 'status-online';
  } else {
    subtitle.textContent = 'Offline';
    subtitle.className = 'muted tiny';
  }
}

function watchFriendStatus(friendUsername) {
  if (unsubPresence) { unsubPresence(); unsubPresence = null; }
  if (presenceCheckTimer) { clearInterval(presenceCheckTimer); presenceCheckTimer = null; }
  lastFriendPresence = null;
  renderChatSubtitle();

  if (!friendUsername || !db) return;

  unsubPresence = db.collection('users').doc(friendUsername).onSnapshot((doc) => {
    lastFriendPresence = doc.data() || null;
    if (lastFriendPresence) {
      userProfiles[friendUsername] = {
        displayName: lastFriendPresence.displayName || friendUsername,
        avatar: lastFriendPresence.avatar || 'assets/icon.jpg'
      };
    }
    renderChatSubtitle();
  });

  presenceCheckTimer = setInterval(renderChatSubtitle, 15000);
}

// ---- Read Receipts Helpers ----
function markMessageAsSeen(msgId, msg) {
  if (!chatId || !msgId || !myUsername || !db) return;
  if (msg.sender === myUsername) return;
  if (document.visibilityState !== 'visible') return;

  const seenBy = Array.isArray(msg.seenBy) ? msg.seenBy : [];
  if (seenBy.includes(myUsername)) return;

  db.collection('chats')
    .doc(chatId)
    .collection('messages')
    .doc(msgId)
    .update({
      seenBy: firebase.firestore.FieldValue.arrayUnion(myUsername)
    })
    .catch(() => {});
}

function renderReadReceiptContainer(container, seenBy, sender) {
  container.innerHTML = '';
  const readers = (Array.isArray(seenBy) ? seenBy : []).filter(
    (u) => u && u !== myUsername && u !== sender
  );
  if (readers.length === 0) return;

  if (readers.length === 1) {
    const reader = readers[0];
    const profile = userProfiles[reader] || { displayName: reader };
    const span = document.createElement('span');
    span.className = 'read-by-text';
    span.textContent = `Read by ${profile.displayName || reader}`;
    container.appendChild(span);
  } else {
    const row = document.createElement('div');
    row.className = 'read-avatar-row';
    readers.forEach((reader) => {
      const profile = userProfiles[reader] || { displayName: reader, avatar: 'assets/icon.jpg' };
      const img = document.createElement('img');
      img.className = 'read-avatar';
      img.src = profile.avatar || 'assets/icon.jpg';
      img.alt = profile.displayName || reader;
      img.title = `Read by ${profile.displayName || reader}`;
      row.appendChild(img);
    });
    container.appendChild(row);
  }
}

function updateReadReceiptUI(msgId, seenBy) {
  const wrap = document.querySelector(`[data-msg-id="${msgId}"]`);
  if (!wrap) return;
  wrap.dataset.seenBy = JSON.stringify(seenBy || []);
  const el = wrap.querySelector('.msg-read-receipt');
  if (el && wrap.dataset.isMe === 'true') {
    renderReadReceiptContainer(el, seenBy, myUsername);
  }
}

// ---- Chats & Messages ----
function listenForChats() {
  db.collection('chats')
    .where('members', 'array-contains', myUsername)
    .onSnapshot((snap) => {
      const chats = [];
      snap.forEach((doc) => chats.push({ id: doc.id, ...doc.data() }));
      renderChatList(chats);

      if (!chatId && chats.length > 0) {
        openChat(chats[0]);
      }
    });
}

function renderChatList(chats) {
  chatListEl.innerHTML = '';
  chats.forEach((c) => {
    const item = document.createElement('div');
    item.className = `chat-item ${c.id === chatId ? 'active' : ''}`;
    const other = c.type === 'dm' ? (c.members.find((m) => m !== myUsername) || 'DM') : null;
    const title = c.type === 'group' ? c.name : other;
    const sub = c.type === 'group' ? `${c.members.length} members` : 'Direct message';

    item.innerHTML = `
      <img src="assets/icon.jpg" class="avatar-sm" alt="">
      <div class="chat-item-meta">
        <strong></strong>
        <span>${sub}</span>
      </div>
    `;
    item.querySelector('strong').textContent = title;
    item.addEventListener('click', () => openChat(c));
    chatListEl.appendChild(item);
  });
}

function openChat(chat) {
  if (chatId && chatId !== chat.id) setTypingState(false);

  activeChat = chat;
  chatId = chat.id;
  firstLoad = true;
  activeTypers = [];
  clearReplyPreview();

  const other = chat.type === 'dm'
    ? (chat.members.find((m) => m !== myUsername) || 'DM')
    : null;
  const title = chat.type === 'group' ? chat.name : other;
  document.getElementById('chat-title').textContent = title;

  // Load avatars/names for all members so read receipts render properly
  loadMemberProfiles(chat.members || []);

  if (chat.type === 'group') {
    if (unsubPresence) { unsubPresence(); unsubPresence = null; }
    if (presenceCheckTimer) { clearInterval(presenceCheckTimer); presenceCheckTimer = null; }
    renderChatSubtitle();
  } else {
    watchFriendStatus(other);
  }

  // Listen to typing indicator on the chat document
  if (unsubscribeChatMeta) unsubscribeChatMeta();
  unsubscribeChatMeta = db.collection('chats').doc(chatId).onSnapshot((doc) => {
    const data = doc.data() || {};
    const typingMap = data.typing || {};
    const now = Date.now();
    activeTypers = Object.keys(typingMap).filter(
      (user) => user !== myUsername && typingMap[user] && (now - typingMap[user] < 6000)
    );
    renderChatSubtitle();
  });

  appShell.classList.add('chat-open');
  chatMessages.innerHTML = '';

  if (unsubscribeMessages) unsubscribeMessages();
  unsubscribeMessages = db.collection('chats')
    .doc(chatId)
    .collection('messages')
    .orderBy('createdAt', 'asc')
    .limitToLast(100)
    .onSnapshot((snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const msg = change.doc.data();
          appendMessage(change.doc.id, msg);
          markMessageAsSeen(change.doc.id, msg);
          if (!firstLoad && msg.sender !== myUsername) {
            showXboxToast(msg.senderName || msg.sender, msg.text || 'Sent an attachment');
          }
        } else if (change.type === 'modified') {
          const msg = change.doc.data();
          updateMessageReactionsUI(change.doc.id, msg.reactions || {});
          updateReadReceiptUI(change.doc.id, msg.seenBy || []);
        }
      });
      firstLoad = false;
      chatMessages.scrollTop = chatMessages.scrollHeight;
    });

  if (typeof listenForIncomingCalls === 'function') {
    listenForIncomingCalls();
  }
}

document.getElementById('btn-back-list').addEventListener('click', () => {
  appShell.classList.remove('chat-open');
});

// ---- Quote-Reply Helpers ----
function setReplyPreview(msg) {
  pendingReply = {
    sender: msg.senderName || msg.sender,
    text: (msg.text || (msg.fileName ? `📎 ${msg.fileName}` : '')).slice(0, 90)
  };
  document.getElementById('reply-preview-sender').textContent = `Replying to ${pendingReply.sender}`;
  document.getElementById('reply-preview-body').textContent = pendingReply.text;
  document.getElementById('reply-preview').classList.remove('hidden');
  msgInput.focus();
}

function clearReplyPreview() {
  pendingReply = null;
  document.getElementById('reply-preview')?.classList.add('hidden');
}

document.getElementById('btn-cancel-reply')?.addEventListener('click', clearReplyPreview);

// ---- Emoji Reactions ----
function toggleReaction(msgId, emoji) {
  if (!chatId || !msgId || !myUsername) return;
  const msgRef = db.collection('chats').doc(chatId).collection('messages').doc(msgId);
  db.runTransaction(async (tx) => {
    const doc = await tx.get(msgRef);
    if (!doc.exists) return;
    const reactions = doc.data().reactions || {};
    const list = Array.isArray(reactions[emoji]) ? [...reactions[emoji]] : [];
    const idx = list.indexOf(myUsername);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(myUsername);
    }
    if (list.length === 0) {
      delete reactions[emoji];
    } else {
      reactions[emoji] = list;
    }
    tx.update(msgRef, { reactions });
  }).catch(() => {});
}

function renderReactionsContainer(container, msgId, reactions) {
  container.innerHTML = '';
  const entries = Object.entries(reactions || {}).filter(([, users]) => Array.isArray(users) && users.length > 0);
  entries.forEach(([emoji, users]) => {
    const pill = document.createElement('button');
    pill.className = 'reaction-pill';
    pill.textContent = `${emoji} ${users.length}`;
    pill.title = users.join(', ');
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleReaction(msgId, emoji);
    });
    container.appendChild(pill);
  });
}

function updateMessageReactionsUI(msgId, reactions) {
  const el = document.querySelector(`[data-msg-id="${msgId}"] .msg-reactions`);
  if (el) renderReactionsContainer(el, msgId, reactions);
}

// ---- Message Bubble Rendering ----
function appendMessage(msgId, msg) {
  const div = document.createElement('div');
  const isMe = msg.sender === myUsername;
  div.className = `message ${isMe ? 'sent' : 'received'}`;
  div.dataset.msgId = msgId;
  div.dataset.isMe = isMe ? 'true' : 'false';
  div.dataset.seenBy = JSON.stringify(msg.seenBy || []);

  // Hover / tap action bar (Reply + quick reactions)
  const actions = document.createElement('div');
  actions.className = 'msg-actions';
  ['❤️', '😂', '👍', '🔥'].forEach((emoji) => {
    const b = document.createElement('button');
    b.className = 'msg-action-btn';
    b.textContent = emoji;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleReaction(msgId, emoji);
      div.classList.remove('show-actions');
    });
    actions.appendChild(b);
  });
  const replyBtn = document.createElement('button');
  replyBtn.className = 'msg-action-btn';
  replyBtn.textContent = '↩';
  replyBtn.title = 'Reply';
  replyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setReplyPreview(msg);
    div.classList.remove('show-actions');
  });
  actions.appendChild(replyBtn);
  div.appendChild(actions);

  // Toggle action bar on tap for mobile users
  div.addEventListener('click', () => {
    document.querySelectorAll('.message.show-actions').forEach((m) => {
      if (m !== div) m.classList.remove('show-actions');
    });
    div.classList.toggle('show-actions');
  });

  if (!isMe) {
    const s = document.createElement('span');
    s.className = 'msg-sender';
    s.textContent = msg.senderName || msg.sender;
    div.appendChild(s);
  }

  // Quote-reply block if present
  if (msg.replyTo && msg.replyTo.text) {
    const quote = document.createElement('div');
    quote.className = 'msg-quote';
    const qs = document.createElement('strong');
    qs.textContent = `${msg.replyTo.sender}: `;
    quote.appendChild(qs);
    quote.appendChild(document.createTextNode(msg.replyTo.text));
    div.appendChild(quote);
  }

  if ((msg.type === 'file' || msg.type === 'voice' || msg.type === 'image_inline') && typeof renderFileMessageBubble === 'function') {
    renderFileMessageBubble(div, msg);
  } else {
    const textNode = document.createElement('span');
    textNode.textContent = msg.text;
    div.appendChild(textNode);
  }

  const reactionsWrap = document.createElement('div');
  reactionsWrap.className = 'msg-reactions';
  renderReactionsContainer(reactionsWrap, msgId, msg.reactions || {});
  div.appendChild(reactionsWrap);

  const time = document.createElement('span');
  time.className = 'msg-time';
  const date = msg.createdAt?.toDate ? msg.createdAt.toDate() : new Date();
  time.textContent = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  div.appendChild(time);

  // Read receipt row (only shown on your own sent messages)
  if (isMe) {
    const readWrap = document.createElement('div');
    readWrap.className = 'msg-read-receipt';
    renderReadReceiptContainer(readWrap, msg.seenBy || [], msg.sender);
    div.appendChild(readWrap);
  }

  chatMessages.appendChild(div);
}

async function sendMessage() {
  const text = msgInput.value.trim();
  if (!text || !chatId) return;
  msgInput.value = '';
  setTypingState(false);

  const payload = {
    sender: myUsername,
    senderName: myDisplayName || myUsername,
    text,
    reactions: {},
    seenBy: [],
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  };

  if (pendingReply) {
    payload.replyTo = pendingReply;
    clearReplyPreview();
  }

  await db.collection('chats').doc(chatId).collection('messages').add(payload);
}

document.getElementById('btn-send').addEventListener('click', sendMessage);
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendMessage();
});
msgInput.addEventListener('input', () => {
  if (!chatId) return;
  setTypingState(Boolean(msgInput.value.trim()));
  if (typingStopTimer) clearTimeout(typingStopTimer);
  typingStopTimer = setTimeout(() => setTypingState(false), 3000);
});

// ---- Voice Notes (Hold to Record via MediaRecorder) ----
function formatRecordTime(sec) {
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

async function startVoiceRecording() {
  if (!chatId || mediaRecorder) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    alert('Voice recording is not supported on this browser.');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    recordCancelled = false;
    recordSeconds = 0;

    const mimeOption = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? { mimeType: 'audio/webm;codecs=opus' }
      : undefined;
    mediaRecorder = new MediaRecorder(stream, mimeOption);
    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) audioChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (recordTimer) { clearInterval(recordTimer); recordTimer = null; }
      document.getElementById('voice-recording-bar')?.classList.add('hidden');
      document.getElementById('btn-voice-note')?.classList.remove('recording');

      if (!recordCancelled && audioChunks.length > 0 && typeof uploadFileAndSend === 'function') {
        const mimeType = mediaRecorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunks, { type: mimeType });
        const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
        const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: mimeType });
        uploadFileAndSend(file, { isVoice: true });
      }
      mediaRecorder = null;
    };

    mediaRecorder.start();
    document.getElementById('btn-voice-note')?.classList.add('recording');
    document.getElementById('voice-recording-bar')?.classList.remove('hidden');
    document.getElementById('voice-recording-timer').textContent = 'Recording 0:00';
    recordTimer = setInterval(() => {
      recordSeconds += 1;
      document.getElementById('voice-recording-timer').textContent = `Recording ${formatRecordTime(recordSeconds)}`;
    }, 1000);
  } catch (err) {
    alert('Microphone permission denied or unavailable.');
  }
}

function stopVoiceRecording(cancel = false) {
  if (!mediaRecorder) return;
  recordCancelled = cancel;
  if (mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
}

const voiceBtn = document.getElementById('btn-voice-note');
if (voiceBtn) {
  voiceBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    startVoiceRecording();
  });
  voiceBtn.addEventListener('pointerup', () => stopVoiceRecording(false));
  voiceBtn.addEventListener('pointercancel', () => stopVoiceRecording(true));
}
document.getElementById('btn-cancel-voice')?.addEventListener('click', () => stopVoiceRecording(true));

// ---- Create DM / Group Modal ----
async function createOrOpenDM(friend) {
  const id = [myUsername, friend].sort().join('__');
  const docRef = db.collection('chats').doc(id);
  const data = {
    type: 'dm',
    members: [myUsername, friend].sort(),
    name: friend,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  };
  await docRef.set(data, { merge: true });
  return { id, ...data };
}

function openCreateModal(mode) {
  createMode = mode;
  const isGroup = mode === 'group';
  document.getElementById('create-modal-title').textContent = isGroup ? 'New Group Chat' : 'New Direct Message';
  document.getElementById('group-name-wrap').classList.toggle('hidden', !isGroup);
  document.getElementById('members-label').textContent = isGroup
    ? 'Member Usernames (comma separated)'
    : "Friend's Username";
  document.getElementById('group-name-input').value = '';
  document.getElementById('group-members-input').value = '';
  document.getElementById('create-chat-modal').classList.remove('hidden');
}

document.getElementById('btn-new-dm').addEventListener('click', () => openCreateModal('dm'));
document.getElementById('btn-new-group').addEventListener('click', () => openCreateModal('group'));

document.getElementById('btn-confirm-create-chat').addEventListener('click', async () => {
  const raw = document.getElementById('group-members-input').value;
  const others = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!others.length) return;

  if (createMode === 'dm') {
    const chat = await createOrOpenDM(others[0]);
    openChat(chat);
  } else {
    const name = document.getElementById('group-name-input').value.trim() || 'Untitled Group';
    const members = Array.from(new Set([myUsername, ...others]));
    const ref = await db.collection('chats').add({
      type: 'group',
      name,
      members,
      createdBy: myUsername,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    openChat({ id: ref.id, type: 'group', name, members });
  }
  document.getElementById('create-chat-modal').classList.add('hidden');
});

// ---- Settings Modal (Theme, Wallpaper, Glass Sliders, Accent, Profile) ----
function openSettings() {
  syncProfileUI();
  document.getElementById('settings-modal').classList.remove('hidden');
}
document.getElementById('btn-open-settings').addEventListener('click', openSettings);
document.getElementById('btn-settings-icon').addEventListener('click', openSettings);

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById(btn.dataset.close).classList.add('hidden');
  });
});

document.querySelectorAll('.theme-btn').forEach((btn) => {
  btn.addEventListener('click', () => applyTheme(btn.dataset.themePick));
});

document.querySelectorAll('.wp-btn[data-wp]').forEach((btn) => {
  btn.addEventListener('click', () => applyWallpaper(btn.dataset.wp));
});

document.getElementById('wp-file-input')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => applyWallpaper(reader.result);
  reader.readAsDataURL(file);
});

document.getElementById('glass-blur-slider')?.addEventListener('input', (e) => {
  applyGlassBlur(e.target.value);
});

document.getElementById('glass-opacity-slider')?.addEventListener('input', (e) => {
  applyGlassOpacity(e.target.value);
});

document.querySelectorAll('.accent-swatch').forEach((btn) => {
  btn.addEventListener('click', () => applyAccentColor(btn.dataset.accentPick));
});

document.getElementById('accent-color-input')?.addEventListener('input', (e) => {
  applyAccentColor(e.target.value);
});

// Compress uploaded avatar to a tiny 128x128 JPG so it fits in Firestore free tier
document.getElementById('avatar-file-input').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 128, 128);
      myAvatar = canvas.toDataURL('image/jpeg', 0.72);
      document.getElementById('settings-avatar-preview').src = myAvatar;
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});

document.getElementById('btn-save-settings').addEventListener('click', async () => {
  const newName = document.getElementById('settings-username-input').value.trim();
  if (newName) myDisplayName = newName;
  localStorage.setItem('duet_display', myDisplayName);
  localStorage.setItem('duet_avatar', myAvatar);
  syncProfileUI();
  await saveProfileToFirebase();
  document.getElementById('settings-modal').classList.add('hidden');
});
// ---- In-App Desktop Auto-Updater (Electron only) ----
if (window.duetUpdater) {
  const banner = document.getElementById('update-banner');
  const titleEl = document.getElementById('update-banner-title');
  const subEl = document.getElementById('update-banner-sub');
  const btn = document.getElementById('btn-install-update');

  let updateState = 'idle';

  window.duetUpdater.onStatus((info) => {
    if (!banner || !titleEl || !subEl || !btn) return;
    updateState = info.state;

    if (info.state === 'available') {
      titleEl.textContent = `Duet v${info.version} is available!`;
      subEl.textContent = 'Click to download, install & relaunch automatically.';
      btn.disabled = false;
      btn.textContent = 'Update & Restart';
      banner.classList.remove('hidden');
    } else if (info.state === 'downloading') {
      titleEl.textContent = `Downloading update... ${info.percent || 0}%`;
      subEl.textContent = 'Duet will close, update & reopen when finished.';
      btn.disabled = true;
      btn.textContent = `${info.percent || 0}%`;
      banner.classList.remove('hidden');
    } else if (info.state === 'downloaded') {
      titleEl.textContent = `Ready to install v${info.version || ''}`;
      subEl.textContent = 'Restarting Duet now...';
      btn.disabled = false;
      btn.textContent = 'Restart Now';
      banner.classList.remove('hidden');
    } else if (info.state === 'error') {
      titleEl.textContent = 'Update failed';
      subEl.textContent = info.message || 'Please try again later.';
      btn.disabled = false;
      btn.textContent = 'Retry';
    }
  });

  btn?.addEventListener('click', () => {
    if (updateState === 'downloaded') {
      window.duetUpdater.quitAndInstall();
    } else {
      btn.disabled = true;
      btn.textContent = 'Starting...';
      window.duetUpdater.downloadAndInstall();
    }
  });
}
