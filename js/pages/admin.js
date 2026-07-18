/* =========================================
   admin.js — логика админ-панели FixOn
   Страница доступна только через http://localhost:3000/admin.html
   (сервер проверяет роль ещё на уровне отдачи файла)
========================================= */

(function () {

  // Абсолютный адрес API — ОБЯЗАТЕЛЬНО, иначе при открытии через Live Server
  // (порт 5500) запросы идут на 5500/api/... и получают 404 вместо ответа сервера.
  const API = 'http://localhost:3000';

  // ── Проверка роли перед любым действием ──────────────────────
  async function assertAdmin() {
    const res = await fetch(`${API}/api/admin/check`, { credentials: 'include' });
    const data = await res.json();
    if (!data.allowed) {
      window.location.replace(
        data.reason === 'not_logged_in'
          ? `${API}/sing_in.html`
          : `${API}/store.html`
      );
      throw new Error('Access denied');
    }
    return data.user;
  }

  const form         = document.getElementById('game-form');
  const gamesListEl  = document.getElementById('games-list');
  const gamesEmptyEl = document.getElementById('games-empty');
  const previewRow   = document.getElementById('preview-row');
  const previewContainer = document.getElementById('preview-container');
  const submitBtn    = document.getElementById('submit-btn');

  /* ---------- Утилиты ---------- */

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatDate(isoDate) {
    if (!isoDate) return '';
    const months = ['января','февраля','марта','апреля','мая','июня',
                    'июля','августа','сентября','октября','ноября','декабря'];
    const [y, m, d] = isoDate.split('-').map(Number);
    return (y && m && d) ? `${d} ${months[m - 1]} ${y}` : isoDate;
  }

  function showToast(message, type = 'success') {
    let toast = document.querySelector('.admin-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'admin-toast';
      document.body.appendChild(toast);
    }
    const colors = { success: '#8b3cf2', error: '#ff4444', warning: '#ffaa00', info: '#44aaff' };
    toast.style.borderColor = colors[type] || colors.success;
    toast.textContent = message;
    requestAnimationFrame(() => toast.classList.add('show'));
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => toast.classList.remove('show'), 5000);
  }

  /* ---------- Загрузка списка игр ---------- */

  async function loadGamesFromServer() {
    await assertAdmin();
    try {
      const response = await fetch(`${API}/api/games`, { credentials: 'include' });
      if (response.status === 401 || response.status === 403) {
        window.location.replace(`${API}/store.html`);
        return [];
      }
      return await response.json();
    } catch (error) {
      console.error('Ошибка загрузки игр:', error);
      return [];
    }
  }

  /* ---------- Рендер списка игр ---------- */

  async function renderGames() {
    const games = await loadGamesFromServer();
    gamesListEl.innerHTML = '';

    if (!games.length) {
      gamesEmptyEl.style.display = 'block';
      gamesListEl.appendChild(gamesEmptyEl);
      return;
    }
    gamesEmptyEl.style.display = 'none';

    games.forEach((game) => {
      const item = document.createElement('div');
      item.className = 'game-item';
      const coverUrl = game.cover_path
        ? `${API}/${game.cover_path}`
        : 'https://via.placeholder.com/60x60/2a1a3a/ffffff?text=' + encodeURIComponent(game.title);
      item.innerHTML = `
        <div class="game-item-top">
          <img src="${coverUrl}" alt="" class="game-item-thumb">
          <div style="flex:1;">
            <div class="game-item-title">${escapeHtml(game.title)}</div>
            <div class="game-item-meta">${escapeHtml(game.genre || 'Без жанра')} · ${escapeHtml(game.developer || '')} · ${escapeHtml(formatDate(game.date))}</div>
            <div class="game-item-meta" style="font-size:0.7rem;color:rgba(255,255,255,0.3);">📄 ${game.slug}.html</div>
          </div>
        </div>
        <div class="game-item-actions">
          <button data-action="delete" data-slug="${game.slug}" class="btn-danger">Удалить</button>
        </div>`;
      gamesListEl.appendChild(item);
    });
  }

  /* ---------- Удаление игры ---------- */

  gamesListEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || btn.dataset.action !== 'delete') return;

    if (!confirm('Удалить игру?')) return;

    try {
      await assertAdmin();
      const response = await fetch(`${API}/api/games/${btn.dataset.slug}`, {
        method: 'DELETE',
        credentials: 'include'
      });

      if (response.status === 401 || response.status === 403) {
        showToast('❌ Нет прав на это действие', 'error');
        return;
      }

      if (response.ok) {
        showToast('✅ Игра удалена');
        renderGames();
      } else {
        showToast('❌ Ошибка удаления', 'error');
      }
    } catch (error) {
      if (error.message !== 'Access denied') {
        showToast('❌ Ошибка сети', 'error');
      }
    }
  });

  /* ---------- Предпросмотр файлов ---------- */

  function handleFilePreview(files, type) {
    previewRow.style.display = 'block';
    previewContainer.querySelectorAll(`[data-type="${type}"]`).forEach(el => el.remove());

    for (const file of files) {
      const reader = new FileReader();
      reader.onload = function(e) {
        const div = document.createElement('div');
        div.className = 'preview-item';
        div.dataset.type = type;
        div.innerHTML = type === 'video'
          ? `<video src="${e.target.result}" muted></video><div class="preview-label">🎬 ${escapeHtml(file.name)}</div>`
          : `<img src="${e.target.result}" alt="${escapeHtml(file.name)}"><div class="preview-label">${escapeHtml(file.name)}</div>`;
        previewContainer.appendChild(div);
      };
      reader.readAsDataURL(file);
    }
  }

  document.getElementById('file-cover').addEventListener('change', function() {
    if (this.files.length) handleFilePreview(this.files, 'cover');
  });
  document.getElementById('file-screenshots').addEventListener('change', function() {
    if (this.files.length) handleFilePreview(this.files, 'screenshots');
  });
  document.getElementById('file-video').addEventListener('change', function() {
    if (this.files.length) handleFilePreview(this.files, 'video');
  });

  /* ---------- Обработка формы (ДОБАВЛЕНИЕ ИГРЫ) ---------- */

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submitBtn.disabled = true;
    submitBtn.textContent = '⏳ Добавление...';

    try {
      await assertAdmin();
    } catch {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Добавить игру';
      return;
    }

    const data = new FormData(form);
    const title = (data.get('title') || '').trim();

    if (!title) {
      showToast('❌ Укажите название игры', 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Добавить игру';
      return;
    }

    const coverFile = document.getElementById('file-cover').files[0];
    if (!coverFile) {
      showToast('❌ Обложка игры обязательна!', 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Добавить игру';
      return;
    }

    const formData = new FormData();
    formData.append('title',       title);
    formData.append('description', data.get('description') || '');
    formData.append('date',        data.get('date') || '');
    formData.append('genre',       data.get('genre') || '');
    formData.append('developer',   data.get('developer') || '');
    formData.append('platform',    data.get('platform') || '');
    formData.append('language',    data.get('language') || '');
    formData.append('reqOs',       data.get('req_os') || '');
    formData.append('reqCpu',      data.get('req_cpu') || '');
    formData.append('reqRam',      data.get('req_ram') || '');
    formData.append('reqGpu',      data.get('req_gpu') || '');
    formData.append('reqDisk',     data.get('req_disk') || '');
    formData.append('netCreate',   data.get('net_create') || '');
    formData.append('netJoin',     data.get('net_join') || '');
    formData.append('cover',       coverFile);

    for (const file of document.getElementById('file-screenshots').files) {
      formData.append('screenshots', file);
    }
    const videoFile = document.getElementById('file-video').files[0];
    if (videoFile) formData.append('video', videoFile);
    const mainFile = document.getElementById('file-main').files[0];
    if (mainFile) formData.append('installer', mainFile);
    const onlineFile = document.getElementById('file-online').files[0];
    if (onlineFile) formData.append('online_fix', onlineFile);

    try {
      const response = await fetch(`${API}/api/games`, {
        method: 'POST',
        body: formData,
        credentials: 'include'
      });

      if (response.status === 401 || response.status === 403) {
        showToast('❌ Сессия истекла. Войдите снова.', 'error');
        setTimeout(() => window.location.replace(`${API}/sing_in.html`), 1500);
        return;
      }

      const result = await response.json();

      if (result.success) {
        showToast(`✅ Игра «${title}» добавлена!`, 'success');
        renderGames();
        form.reset();
        previewRow.style.display = 'none';
        previewContainer.innerHTML = '';
        submitBtn.textContent = '✅ Добавлено!';
        setTimeout(() => { submitBtn.disabled = false; submitBtn.textContent = 'Добавить игру'; }, 3000);
      } else {
        showToast('❌ Ошибка: ' + result.error, 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Добавить игру';
      }
    } catch (error) {
      console.error('Ошибка:', error);
      showToast('❌ Не удалось связаться с сервером.', 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Добавить игру';
    }
  });

  form.addEventListener('reset', function() {
    previewRow.style.display = 'none';
    previewContainer.innerHTML = '';
    submitBtn.disabled = false;
    submitBtn.textContent = 'Добавить игру';
  });

  /* ---------- Заявки "Запрос на добавление игры" ---------- */

  const requestsListEl  = document.getElementById('requests-list');
  const requestsEmptyEl = document.getElementById('requests-empty');

  function formatDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  const statusLabels = {
    new: { text: 'Новая', color: '#8b3cf2' },
    in_progress: { text: 'В работе', color: '#ffaa00' },
    approved: { text: 'Одобрена', color: '#22c55e' },
    rejected: { text: 'Отклонена', color: '#ff4444' }
  };

  async function renderGameRequests() {
    if (!requestsListEl) return; // секции нет на странице — пропускаем

    try {
      const response = await fetch(`${API}/api/game-requests`, { credentials: 'include' });
      if (response.status === 401 || response.status === 403) return;
      const data = await response.json();
      const requests = data.requests || [];

      requestsListEl.innerHTML = '';

      if (!requests.length) {
        requestsEmptyEl.style.display = 'block';
        requestsListEl.appendChild(requestsEmptyEl);
        return;
      }
      requestsEmptyEl.style.display = 'none';

      requests.forEach((r) => {
        const status = statusLabels[r.status] || statusLabels.new;
        const item = document.createElement('div');
        item.className = 'game-item';
        item.innerHTML = `
          <div class="game-item-top">
            <div style="flex:1;">
              <div class="game-item-title">
                ${escapeHtml(r.title)}
                <span style="font-size:0.7rem;font-weight:600;color:${status.color};border:1px solid ${status.color};border-radius:6px;padding:0.1rem 0.5rem;margin-left:0.5rem;">${status.text}</span>
              </div>
              <div class="game-item-meta">
                ${r.genre ? escapeHtml(r.genre) + ' · ' : ''}${r.release_year || ''}
                ${r.link ? ` · <a href="${escapeHtml(r.link)}" target="_blank" rel="noopener" style="color:#8b3cf2;">ссылка</a>` : ''}
              </div>
              ${r.comment ? `<div class="game-item-meta" style="margin-top:0.3rem;">${escapeHtml(r.comment)}</div>` : ''}
              <div class="game-item-meta" style="font-size:0.7rem;color:rgba(255,255,255,0.3);">
                ${r.user_username ? `от ${escapeHtml(r.user_username)}` : (r.contact ? `контакт: ${escapeHtml(r.contact)}` : 'гость')}
                · ${formatDateTime(r.created_at)}
                ${r.handled_by_telegram ? ` · обработал в боте: ${escapeHtml(r.handled_by_telegram)}` : ''}
              </div>
            </div>
          </div>
          ${r.status === 'new' || r.status === 'in_progress' ? `
          <div class="game-item-actions">
            <button data-action="approve" data-id="${r.id}" class="btn-download" style="padding:0.4rem 0.9rem;font-size:0.8rem;">Одобрить</button>
            <button data-action="reject" data-id="${r.id}" class="btn-danger">Отклонить</button>
          </div>` : ''}
        `;
        requestsListEl.appendChild(item);
      });
    } catch (error) {
      console.error('Ошибка загрузки заявок на игры:', error);
    }
  }

  if (requestsListEl) {
    requestsListEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const newStatus = btn.dataset.action === 'approve' ? 'approved' : 'rejected';

      try {
        await assertAdmin();
        const response = await fetch(`${API}/api/game-requests/${btn.dataset.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ status: newStatus })
        });
        if (response.ok) {
          showToast(newStatus === 'approved' ? '✅ Заявка одобрена' : '❌ Заявка отклонена');
          renderGameRequests();
        } else {
          showToast('❌ Не удалось обновить заявку', 'error');
        }
      } catch (error) {
        if (error.message !== 'Access denied') showToast('❌ Ошибка сети', 'error');
      }
    });
  }

  /* ---------- Привязка Telegram ---------- */

  const telegramLinkedBox   = document.getElementById('telegram-status-linked');
  const telegramUnlinkedBox = document.getElementById('telegram-status-unlinked');
  const telegramUsernameEl  = document.getElementById('telegram-username-display');
  const telegramGenBtn      = document.getElementById('telegram-generate-code-btn');
  const telegramCodeBox     = document.getElementById('telegram-code-box');
  const telegramDeepLink    = document.getElementById('telegram-deep-link');
  const telegramCodeText    = document.getElementById('telegram-code-text');
  const telegramUnlinkBtn   = document.getElementById('telegram-unlink-btn');

  async function renderTelegramStatus() {
    if (!telegramLinkedBox) return;
    try {
      const response = await fetch(`${API}/api/admin/telegram-status`, { credentials: 'include' });
      if (!response.ok) return;
      const data = await response.json();

      if (data.linked) {
        telegramLinkedBox.style.display = 'flex';
        telegramUnlinkedBox.style.display = 'none';
        telegramUsernameEl.textContent = data.telegramUsername ? '@' + data.telegramUsername : 'без username';
      } else {
        telegramLinkedBox.style.display = 'none';
        telegramUnlinkedBox.style.display = 'block';
      }
    } catch (error) {
      console.error('Ошибка получения статуса Telegram:', error);
    }
  }

  if (telegramGenBtn) {
    telegramGenBtn.addEventListener('click', async () => {
      telegramGenBtn.disabled = true;
      telegramGenBtn.textContent = 'Генерация...';
      try {
        const response = await fetch(`${API}/api/admin/telegram-link-code`, {
          method: 'POST',
          credentials: 'include'
        });
        const data = await response.json();
        if (data.success) {
          telegramDeepLink.href = data.botDeepLink;
          telegramCodeText.textContent = data.code;
          telegramCodeBox.style.display = 'block';
          showToast('Код сгенерирован, действителен 10 минут');
        } else {
          showToast('❌ Не удалось сгенерировать код', 'error');
        }
      } catch (error) {
        showToast('❌ Ошибка сети', 'error');
      } finally {
        telegramGenBtn.disabled = false;
        telegramGenBtn.textContent = 'Привязать Telegram';
      }
    });
  }

  if (telegramUnlinkBtn) {
    telegramUnlinkBtn.addEventListener('click', async () => {
      if (!confirm('Отвязать Telegram? Заявки и тикеты перестанут приходить в бота.')) return;
      try {
        const response = await fetch(`${API}/api/admin/telegram-link`, {
          method: 'DELETE',
          credentials: 'include'
        });
        if (response.ok) {
          showToast('Telegram отвязан');
          renderTelegramStatus();
        } else {
          showToast('❌ Не удалось отвязать', 'error');
        }
      } catch (error) {
        showToast('❌ Ошибка сети', 'error');
      }
    });
  }

  /* ---------- Инициализация ---------- */
  renderGames();
  renderGameRequests();
  renderTelegramStatus();

})();
