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
let firstLoad = true;
let createMode = 'group';

// Presence tracking
let presenceTimer = null;
let unsubPresence = null;
let presenceCheckTimer = null;
let lastFriendPresence = null;

const splashScreen = document.getElementById('splash-screen');
const loginScreen = document.getElementById('login-screen');
const appShell = document.getElementById('app-shell');
const chatMessages = document.getElementById('chat-messages');
const msgInput = document.getElementById('msg-input');
const chatListEl = document.getElementById('chat-list');

// Apply saved theme immediately
function applyTheme(theme) {
  currentTheme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('duet_theme', theme);
  document.querySelectorAll('.theme-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themePick === theme);
  });
}
applyTheme(currentTheme);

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

// --- Real Online/Offline Heartbeat Presence ---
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
});
window.addEventListener('pagehide', () => updateMyPresence(false));
window.addEventListener('beforeunload', () => updateMyPresence(false));

function renderFriendStatus() {
  const subtitle = document.getElementById('chat-subtitle');
  if (!subtitle || !activeChat || activeChat.type !== 'dm') return;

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
  renderFriendStatus();

  if (!friendUsername || !db) return;

  unsubPresence = db.collection('users').doc(friendUsername).onSnapshot((doc) => {
    lastFriendPresence = doc.data() || null;
    renderFriendStatus();
  });

  // Re-check freshness every 15s in case the friend's app closed unexpectedly
  presenceCheckTimer = setInterval(renderFriendStatus, 15000);
}

// Listen to all DMs and Group Chats where I'm a member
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
  activeChat = chat;
  chatId = chat.id;
  firstLoad = true;

  const other = chat.type === 'dm'
    ? (chat.members.find((m) => m !== myUsername) || 'DM')
    : null;
  const title = chat.type === 'group' ? chat.name : other;
  const subtitle = document.getElementById('chat-subtitle');

  document.getElementById('chat-title').textContent = title;

  if (chat.type === 'group') {
    if (unsubPresence) { unsubPresence(); unsubPresence = null; }
    if (presenceCheckTimer) { clearInterval(presenceCheckTimer); presenceCheckTimer = null; }
    subtitle.textContent = chat.members.join(', ');
    subtitle.className = 'muted tiny';
  } else {
    watchFriendStatus(other);
  }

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
          appendMessage(msg);
          if (!firstLoad && msg.sender !== myUsername) {
            showXboxToast(msg.senderName || msg.sender, msg.text);
          }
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

function appendMessage(msg) {
  const div = document.createElement('div');
  const isMe = msg.sender === myUsername;
  div.className = `message ${isMe ? 'sent' : 'received'}`;

  if (!isMe) {
    const s = document.createElement('span');
    s.className = 'msg-sender';
    s.textContent = msg.senderName || msg.sender;
    div.appendChild(s);
  }

  if (msg.type === 'file' && typeof renderFileMessageBubble === 'function') {
    renderFileMessageBubble(div, msg);
  } else {
    const textNode = document.createElement('span');
    textNode.textContent = msg.text;
    div.appendChild(textNode);
  }

  const time = document.createElement('span');
  time.className = 'msg-time';
  const date = msg.createdAt?.toDate ? msg.createdAt.toDate() : new Date();
  time.textContent = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  div.appendChild(time);

  chatMessages.appendChild(div);
}

async function sendMessage() {
  const text = msgInput.value.trim();
  if (!text || !chatId) return;
  msgInput.value = '';

  await db.collection('chats').doc(chatId).collection('messages').add({
    sender: myUsername,
    senderName: myDisplayName || myUsername,
    text,
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  });
}

document.getElementById('btn-send').addEventListener('click', sendMessage);
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendMessage();
});

// Create DM / Group Modal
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

// Settings Modal (Theme, Display Name, Profile Icon)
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
