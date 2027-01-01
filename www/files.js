// Free no-login cloud file transfer using tmpfiles.org (up to 100 MB, 48-hour expiry)
// Works even when the receiver's app is closed.

const FILE_EXPIRE_SECONDS = 172800; // 48 hours (max allowed)
const MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MB

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// Convert https://tmpfiles.org/{id}/{name} -> direct download link https://tmpfiles.org/dl/{id}/{name}
function toDirectDownloadUrl(pageUrl) {
  if (!pageUrl) return '';
  if (pageUrl.includes('tmpfiles.org/dl/')) return pageUrl;
  return pageUrl.replace('tmpfiles.org/', 'tmpfiles.org/dl/');
}

// Reusable progress bar element inside a chat bubble
function createProgressBar() {
  const wrap = document.createElement('div');
  wrap.style.width = '100%';
  wrap.style.height = '6px';
  wrap.style.borderRadius = '999px';
  wrap.style.background = 'rgba(255, 255, 255, 0.2)';
  wrap.style.overflow = 'hidden';
  wrap.style.marginTop = '8px';

  const fill = document.createElement('div');
  fill.style.width = '0%';
  fill.style.height = '100%';
  fill.style.background = '#34d399';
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

// Upload any file to tmpfiles.org with live progress bar
function uploadFileAndSend(file) {
  if (!chatId || !db || !myUsername) {
    alert('Open a chat first before sending a file.');
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    alert('File is over 100 MB (free host limit). Try a smaller file or compress it.');
    return;
  }

  // Show temporary uploading bubble
  const div = document.createElement('div');
  div.className = 'message sent file-msg';

  const title = document.createElement('div');
  title.style.fontWeight = '700';
  title.style.wordBreak = 'break-all';
  title.textContent = `📎 ${file.name}`;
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
  formData.append('file', file);
  formData.append('expire', String(FILE_EXPIRE_SECONDS));

  const xhr = new XMLHttpRequest();
  xhr.open('POST', 'https://tmpfiles.org/api/v1/upload', true);

  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      status.textContent = `${formatBytes(file.size)} • Uploading ${pct}%...`;
      bar.set(pct);
    }
  };

  xhr.onload = async () => {
    try {
      const res = JSON.parse(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300 && res?.status === 'success' && res?.data?.url) {
        const pageUrl = res.data.url;
        const directUrl = toDirectDownloadUrl(pageUrl);
        div.remove(); // Replaced automatically by the real Firestore message bubble

        await db.collection('chats').doc(chatId).collection('messages').add({
          sender: myUsername,
          senderName: myDisplayName || myUsername,
          type: 'file',
          text: `Sent a file: ${file.name}`,
          fileName: file.name,
          fileSize: file.size,
          fileType: file.type || 'application/octet-stream',
          fileUrl: directUrl,
          pageUrl: pageUrl,
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      } else {
        bar.hide();
        status.textContent = `${formatBytes(file.size)} • Upload failed (try again)`;
      }
    } catch (err) {
      bar.hide();
      status.textContent = `${formatBytes(file.size)} • Upload error`;
    }
  };

  xhr.onerror = () => {
    bar.hide();
    status.textContent = `${formatBytes(file.size)} • Network error while uploading`;
  };

  xhr.send(formData);
}

// Download a file inside Duet with a progress bar (no login, hidden transfer)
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
      const blob = xhr.response;
      const blobUrl = URL.createObjectURL(blob);

      // Show inline preview for images & videos after downloading
      const mime = msg.fileType || blob.type || '';
      if (previewWrap && previewWrap.children.length === 0) {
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
          vid.style.maxWidth = '100%';
          vid.style.borderRadius = '12px';
          vid.style.display = 'block';
          vid.style.marginBottom = '8px';
          previewWrap.appendChild(vid);
        }
      }

      // Trigger invisible save
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = msg.fileName || 'download';
      document.body.appendChild(a);
      a.click();
      a.remove();

      bar.set(100);
      statusEl.textContent = `${formatBytes(msg.fileSize)} • Downloaded!`;
      btn.disabled = false;
      btn.textContent = 'Download Again';
    } else {
      statusEl.textContent = `${formatBytes(msg.fileSize)} • Link expired (48h limit)`;
      btn.disabled = false;
      btn.textContent = 'Retry';
    }
  };

  // If CORS blocks in-app blob fetch, silently fall back to direct download URL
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

// Render a file message bubble (called from app.js)
function renderFileMessageBubble(div, msg) {
  const title = document.createElement('div');
  title.style.fontWeight = '700';
  title.style.wordBreak = 'break-all';
  title.textContent = `📎 ${msg.fileName || 'File'}`;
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
  btn.textContent = 'Download';
  btn.addEventListener('click', () => {
    downloadFileWithProgress(msg, btn, status, bar, previewWrap);
  });
  div.appendChild(btn);
}

// Wire up paperclip button
document.getElementById('btn-attach-file')?.addEventListener('click', () => {
  document.getElementById('file-picker')?.click();
});

document.getElementById('file-picker')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) uploadFileAndSend(file);
  e.target.value = '';
});
