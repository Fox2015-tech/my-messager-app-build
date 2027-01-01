// Free no-login temporary file & voice-note transfer
// - Files up to 100 MB: tmpfiles.org (48-hour expiry, browser-friendly)
// - Files 100 MB–1 GB: Litterbox (72-hour expiry; works on desktop with Electron CORS patch)

const TMPFILES_MAX_BYTES = 100 * 1024 * 1024; // 100 MB
const LITTERBOX_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB
const TMPFILES_EXPIRE_SECONDS = 172800; // 48 hours
const LITTERBOX_EXPIRE = '72h';

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function toTmpfilesDirectUrl(pageUrl) {
  if (!pageUrl) return '';
  if (pageUrl.includes('tmpfiles.org/dl/')) return pageUrl;
  return pageUrl.replace('tmpfiles.org/', 'tmpfiles.org/dl/');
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

// Upload any file (or voice note Blob/File) and post it to the current chat
function uploadFileAndSend(file, options = {}) {
  if (typeof chatId === 'undefined' || !chatId || typeof db === 'undefined' || !db || !myUsername) {
    alert('Open a chat first before sending a file.');
    return;
  }
  if (file.size > LITTERBOX_MAX_BYTES) {
    alert('File is over 1 GB (free host limit). Try compressing or splitting it first.');
    return;
  }

  const isVoice = Boolean(options.isVoice);
  const useLitterbox = file.size > TMPFILES_MAX_BYTES;
  const label = isVoice ? '🎤 Voice note' : `📎 ${file.name || 'File'}`;

  const div = document.createElement('div');
  div.className = 'message sent file-msg';

  const title = document.createElement('div');
  title.style.fontWeight = '700';
  title.style.wordBreak = 'break-all';
  title.textContent = label;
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
  const xhr = new XMLHttpRequest();

  if (useLitterbox) {
    formData.append('reqtype', 'fileupload');
    formData.append('time', LITTERBOX_EXPIRE);
    formData.append('fileToUpload', file, file.name || 'file');
    xhr.open('POST', 'https://litterbox.catbox.moe/resources/internals/api.php', true);
  } else {
    formData.append('file', file, file.name || 'file');
    formData.append('expire', String(TMPFILES_EXPIRE_SECONDS));
    xhr.open('POST', 'https://tmpfiles.org/api/v1/upload', true);
  }

  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      status.textContent = `${formatBytes(file.size)} • Uploading ${pct}%...`;
      bar.set(pct);
    }
  };

  xhr.onload = async () => {
    try {
      let pageUrl = '';
      let directUrl = '';

      if (useLitterbox) {
        const resUrl = (xhr.responseText || '').trim();
        if (xhr.status >= 200 && xhr.status < 300 && resUrl.startsWith('http')) {
          pageUrl = resUrl;
          directUrl = resUrl;
        }
      } else {
        const res = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && res?.status === 'success' && res?.data?.url) {
          pageUrl = res.data.url;
          directUrl = toTmpfilesDirectUrl(pageUrl);
        }
      }

      if (directUrl) {
        div.remove();
        const payload = {
          sender: myUsername,
          senderName: myDisplayName || myUsername,
          type: isVoice ? 'voice' : 'file',
          text: isVoice ? '🎤 Voice note' : `Sent a file: ${file.name}`,
          fileName: file.name || (isVoice ? 'voice-note.webm' : 'file'),
          fileSize: file.size,
          fileType: file.type || (isVoice ? 'audio/webm' : 'application/octet-stream'),
          fileUrl: directUrl,
          pageUrl: pageUrl,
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
    } catch (err) {
      bar.hide();
      status.textContent = `${formatBytes(file.size)} • Upload error`;
    }
  };

  xhr.onerror = () => {
    bar.hide();
    status.textContent = `${formatBytes(file.size)} • Blocked by CORS or network error`;
  };

  xhr.send(formData);
}

// Download a file inside Duet with progress bar (no login)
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

  xhr.onload = async () => {
    if (xhr.status >= 200 && xhr.status < 300 && xhr.response) {
      const rawBlob = xhr.response;
      const serverType = (rawBlob.type || xhr.getResponseHeader('content-type') || '').toLowerCase();

      // Catch when a file host returns an HTML error/redirect page instead of the real file
      if (serverType.includes('text/html') || rawBlob.size === 0) {
        bar.hide();
        statusEl.textContent = `${formatBytes(msg.fileSize)} • Host returned a webpage instead of media (opening link...)`;
        btn.disabled = false;
        btn.textContent = 'Open Direct Link';
        btn.onclick = () => window.open(msg.fileUrl || msg.pageUrl, '_blank', 'noopener');
        return;
      }

      // Force the original MIME type so video/audio players recognize the file
      const mime = msg.fileType || rawBlob.type || 'application/octet-stream';
      const typedBlob = new Blob([rawBlob], { type: mime });
      const blobUrl = URL.createObjectURL(typedBlob);

      // Clear any broken initial player and attach the fresh local blob player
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

// Render file or voice-note bubble (called by app.js)
function renderFileMessageBubble(div, msg) {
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
  status.textContent = `${formatBytes(msg.fileSize)} • ${isVoice ? 'Tap Download to play' : 'Ready to download'}`;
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

      if (msg.type !== 'voice') {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = msg.fileName || 'download';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }

      bar.set(100);
      statusEl.textContent = `${formatBytes(msg.fileSize)} • ${msg.type === 'voice' ? 'Ready to play!' : 'Downloaded!'}`;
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

// Render file or voice-note bubble (called by app.js)
function renderFileMessageBubble(div, msg) {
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
  status.textContent = `${formatBytes(msg.fileSize)} • ${isVoice ? 'Tap to play or load' : 'Ready to download'}`;
  div.appendChild(status);

  const previewWrap = document.createElement('div');
  previewWrap.style.marginTop = '8px';
  div.appendChild(previewWrap);

  // Voice notes get an inline player right away
  if (isVoice && msg.fileUrl) {
    const audio = document.createElement('audio');
    audio.src = msg.fileUrl;
    audio.controls = true;
    audio.preload = 'metadata';
    audio.style.width = '100%';
    audio.style.maxWidth = '260px';
    previewWrap.appendChild(audio);
  }

  const bar = createProgressBar();
  bar.hide();
  div.appendChild(bar.el);

  const btn = document.createElement('button');
  btn.className = 'chip-btn';
  btn.style.marginTop = '8px';
  btn.style.width = '100%';
  btn.textContent = isVoice ? 'Download Voice Note' : 'Download';
  btn.addEventListener('click', () => {
    downloadFileWithProgress(msg, btn, status, bar, previewWrap);
  });
  div.appendChild(btn);
}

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
