// Hybrid free file & voice-note transfer:
// - Voice notes & small images (<= ~680 KB): saved directly in Firestore (no CORS, no expiring links)
// - Bigger files / videos (> ~680 KB up to 1 GB): Litterbox (72-hour expiry; direct media links)

const FIRESTORE_INLINE_MAX_BYTES = 680 * 1024; // ~680 KB raw = safely under Firestore's 1 MiB doc limit
const LITTERBOX_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB
const LITTERBOX_EXPIRE = '72h';

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function createProgressBar() {
  const wrap = document.createElement('div');
  wrap.style.width = '100%';
  wrap.style.height = '6px';
  wrap.style.borderRadius = '999px';
  wrap.style.background = 'rgba(255, 255, 255, 0.22)';
  wrap.style.overflow = 'hidden';
  wrap.style.marginTop = '8px';

  const fill = document.createElement('div');
  fill.style.width = '0%';
  fill.style.height = '100%';
  fill.style.background = 'var(--accent, #34d399)';
  fill.style.transition = 'width 0.12s linear';
  wrap.appendChild(fill);

  return {
    el: wrap,
    set(percent) {
      fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    },
    hide() {
      wrap.style.display = 'none';
    }
  };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// Upload voice notes & small images directly into Firestore; bigger files use Litterbox
async function uploadFileAndSend(file, options = {}) {
  if (typeof chatId === 'undefined' || !chatId || typeof db === 'undefined' || !db || !myUsername) {
    alert('Open a chat first before sending a file.');
    return;
  }

  const isVoice = Boolean(options.isVoice);
  const fileType = file.type || (isVoice ? 'audio/webm' : 'application/octet-stream');

  // 1. Voice notes & small images (<= ~680 KB) -> Firestore inline base64
  if ((isVoice || fileType.startsWith('image/')) && file.size <= FIRESTORE_INLINE_MAX_BYTES) {
    const tempDiv = document.createElement('div');
    tempDiv.className = 'message sent file-msg';
    tempDiv.textContent = isVoice ? '🎤 Sending voice note...' : `📎 Sending ${file.name}...`;
    chatMessages.appendChild(tempDiv);
    chatMessages.scrollTop = chatMessages.scrollHeight;

    try {
      const dataUrl = await blobToBase64(file);
      const payload = {
        sender: myUsername,
        senderName: myDisplayName || myUsername,
        type: isVoice ? 'voice' : 'image_inline',
        text: isVoice ? '🎤 Voice note' : `Sent an image: ${file.name}`,
        fileName: file.name || (isVoice ? 'voice-note.webm' : 'image.jpg'),
        fileSize: file.size,
        fileType: fileType,
        dataUrl: dataUrl,
        reactions: {},
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      if (typeof pendingReply !== 'undefined' && pendingReply) {
        payload.replyTo = pendingReply;
        if (typeof clearReplyPreview === 'function') clearReplyPreview();
      }
      await db.collection('chats').doc(chatId).collection('messages').add(payload);
      tempDiv.remove();
    } catch (err) {
      tempDiv.textContent = 'Failed to save to Firestore (file may be too large).';
    }
    return;
  }

  // 2. Bigger files (videos, ZIPs, >680 KB up to 1 GB) -> Litterbox
  if (file.size > LITTERBOX_MAX_BYTES) {
    alert('File is over 1 GB (free host limit). Try compressing or splitting it first.');
    return;
  }

  const div = document.createElement('div');
  div.className = 'message sent file-msg';

  const title = document.createElement('div');
  title.style.fontWeight = '700';
  title.style.wordBreak = 'break-all';
  title.textContent = isVoice ? '🎤 Voice note' : `📎 ${file.name || 'File'}`;
  div.appendChild(title);

  const status = document.createElement('div');
  status.className = 'tiny';
  status.style.opacity = '0.85';
  status.style.marginTop = '4px';
  status.textContent = `${formatBytes(file.size)} • Uploading 0%...`;
  div.appendChild(status);

  const bar = createProgressBar();
  div.appendChild(bar.el);
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;

  const formData = new FormData();
  formData.append('reqtype', 'fileupload');
  formData.append('time', LITTERBOX_EXPIRE);
  formData.append('fileToUpload', file, file.name || 'file');

  const xhr = new XMLHttpRequest();
  xhr.open('POST', 'https://litterbox.catbox.moe/resources/internals/api.php', true);

  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      status.textContent = `${formatBytes(file.size)} • Uploading ${pct}%...`;
      bar.set(pct);
    }
  };

  xhr.onload = async () => {
    const resUrl = (xhr.responseText || '').trim();
    if (xhr.status >= 200 && xhr.status < 300 && resUrl.startsWith('http')) {
      div.remove();
      const payload = {
        sender: myUsername,
        senderName: myDisplayName || myUsername,
        type: isVoice ? 'voice' : 'file',
        text: isVoice ? '🎤 Voice note' : `Sent a file: ${file.name}`,
        fileName: file.name || 'file',
        fileSize: file.size,
        fileType: fileType,
        fileUrl: resUrl,
        pageUrl: resUrl,
        reactions: {},
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      if (typeof pendingReply !== 'undefined' && pendingReply) {
        payload.replyTo = pendingReply;
        if (typeof clearReplyPreview === 'function') clearReplyPreview();
      }
      await db.collection('chats').doc(chatId).collection('messages').add(payload);
    } else {
      bar.hide();
      status.textContent = `${formatBytes(file.size)} • Upload failed (HTTP ${xhr.status})`;
    }
  };

  xhr.onerror = () => {
    bar.hide();
    status.textContent = `${formatBytes(file.size)} • Blocked by CORS or network error`;
  };

  xhr.send(formData);
}

// Download external files inside Duet with progress bar & MIME validation
function downloadFileWithProgress(msg, btn, statusEl, bar, previewWrap) {
  btn.disabled = true;
  btn.textContent = 'Downloading...';
  bar.el.style.display = 'block';
  bar.set(0);

  const xhr = new XMLHttpRequest();
  xhr.open('GET', msg.fileUrl, true);
  xhr.responseType = 'blob';

  xhr.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      statusEl.textContent = `${formatBytes(msg.fileSize)} • Downloading ${pct}%`;
      bar.set(pct);
    } else {
      statusEl.textContent = `${formatBytes(msg.fileSize)} • Downloading...`;
    }
  };

  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300 && xhr.response) {
      const rawBlob = xhr.response;
      const serverType = (rawBlob.type || xhr.getResponseHeader('content-type') || '').toLowerCase();

      if (serverType.includes('text/html') || rawBlob.size === 0) {
        bar.hide();
        statusEl.textContent = `${formatBytes(msg.fileSize)} • Host returned a webpage instead of media`;
        btn.disabled = false;
        btn.textContent = 'Open Direct Link';
        btn.onclick = () => window.open(msg.fileUrl || msg.pageUrl, '_blank', 'noopener');
        return;
      }

      const mime = msg.fileType || rawBlob.type || 'application/octet-stream';
      const typedBlob = new Blob([rawBlob], { type: mime });
      const blobUrl = URL.createObjectURL(typedBlob);

      if (previewWrap) {
        previewWrap.innerHTML = '';

        if (mime.startsWith('image/')) {
          const img = document.createElement('img');
          img.src = blobUrl;
          img.style.maxWidth = '100%';
          img.style.borderRadius = '12px';
          img.style.display = 'block';
          img.style.marginBottom = '8px';
          previewWrap.appendChild(img);
        } else if (mime.startsWith('video/')) {
          const vid = document.createElement('video');
          vid.src = blobUrl;
          vid.controls = true;
          vid.playsInline = true;
          vid.preload = 'auto';
          vid.style.maxWidth = '100%';
          vid.style.borderRadius = '12px';
          vid.style.display = 'block';
          vid.style.marginBottom = '8px';
          previewWrap.appendChild(vid);
          vid.load();
        } else if (mime.startsWith('audio/') || msg.type === 'voice') {
          const audio = document.createElement('audio');
          audio.src = blobUrl;
          audio.controls = true;
          audio.preload = 'auto';
          audio.style.width = '100%';
          audio.style.maxWidth = '260px';
          audio.style.marginBottom = '8px';
          previewWrap.appendChild(audio);
          audio.load();
        }
      }

      if (msg.type !== 'voice') {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = msg.fileName || 'download';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }

      bar.set(100);
      statusEl.textContent = `${formatBytes(typedBlob.size)} • ${msg.type === 'voice' ? 'Ready to play!' : 'Downloaded!'}`;
      btn.disabled = false;
      btn.textContent = msg.type === 'voice' ? 'Reload Audio' : 'Download Again';
    } else {
      statusEl.textContent = `${formatBytes(msg.fileSize)} • Link expired`;
      btn.disabled = false;
      btn.textContent = 'Retry';
    }
  };

  xhr.onerror = () => {
    const a = document.createElement('a');
    a.href = msg.fileUrl || msg.pageUrl;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    bar.hide();
    statusEl.textContent = `${formatBytes(msg.fileSize)} • Opened direct download`;
    btn.disabled = false;
    btn.textContent = 'Download';
  };

  xhr.send();
}

// Render voice notes, inline images, and external file bubbles
function renderFileMessageBubble(div, msg) {
  // Instant Firestore voice note
  if (msg.dataUrl && msg.type === 'voice') {
    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.textContent = '🎤 Voice Note';
    div.appendChild(title);

    const audio = document.createElement('audio');
    audio.src = msg.dataUrl;
    audio.controls = true;
    audio.preload = 'auto';
    audio.style.width = '100%';
    audio.style.maxWidth = '260px';
    audio.style.marginTop = '6px';
    div.appendChild(audio);
    return;
  }

  // Instant Firestore small image
  if (msg.dataUrl && msg.type === 'image_inline') {
    const img = document.createElement('img');
    img.src = msg.dataUrl;
    img.style.maxWidth = '100%';
    img.style.borderRadius = '12px';
    img.style.display = 'block';
    div.appendChild(img);
    return;
  }

  // External file (Litterbox)
  const isVoice = msg.type === 'voice';
  const title = document.createElement('div');
  title.style.fontWeight = '700';
  title.style.wordBreak = 'break-all';
  title.textContent = isVoice ? '🎤 Voice Note' : `📎 ${msg.fileName || 'File'}`;
  div.appendChild(title);

  const status = document.createElement('div');
  status.className = 'tiny';
  status.style.opacity = '0.85';
  status.style.marginTop = '4px';
  status.textContent = `${formatBytes(msg.fileSize)} • Ready to download`;
  div.appendChild(status);

  const previewWrap = document.createElement('div');
  previewWrap.style.marginTop = '8px';
  div.appendChild(previewWrap);

  const bar = createProgressBar();
  bar.hide();
  div.appendChild(bar.el);

  const btn = document.createElement('button');
  btn.className = 'chip-btn';
  btn.style.marginTop = '8px';
  btn.style.width = '100%';
  btn.textContent = isVoice ? 'Load & Play Voice Note' : 'Download';
  btn.addEventListener('click', () => {
    downloadFileWithProgress(msg, btn, status, bar, previewWrap);
  });
  div.appendChild(btn);
}

window.uploadFileAndSend = uploadFileAndSend;
window.renderFileMessageBubble = renderFileMessageBubble;

// Wire up paperclip file picker
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('btn-attach-file')?.addEventListener('click', () => {
    document.getElementById('file-picker')?.click();
  });

  document.getElementById('file-picker')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) uploadFileAndSend(file);
    e.target.value = '';
  });
});
