// ============================================================
// СТРАНИЦА ПРОФИЛЯ (profile.html)
// ============================================================

const API = 'http://localhost:3000';

let currentUser = null;       // залогиненный юзер (или null)
let profileData = null;       // данные открытого профиля
let profileUsername = null;   // username из URL

// ---- Утилиты ----

function escHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function starsHtml(rating) {
    const r = Math.round(rating);
    return '★'.repeat(r) + '☆'.repeat(5 - r);
}

function avatarHtml(avatarPath, username, size = 38) {
    if (avatarPath) {
        return `<img src="${API}/${escHtml(avatarPath)}" alt=""
                     style="width:${size}px;height:${size}px;border-radius:50%;object-fit:cover;"
                     onerror="this.style.display='none';this.nextElementSibling.style.display='flex';">
                <span style="display:none;width:${size}px;height:${size}px;border-radius:50%;
                    background:rgba(168,85,247,.15);border:1px solid rgba(168,85,247,.3);
                    align-items:center;justify-content:center;font-size:${Math.round(size*0.4)}px;
                    font-weight:700;color:var(--accent);">
                    ${escHtml((username || '?').charAt(0).toUpperCase())}
                </span>`;
    }
    return `<span style="display:flex;width:${size}px;height:${size}px;border-radius:50%;
                background:rgba(168,85,247,.15);border:1px solid rgba(168,85,247,.3);
                align-items:center;justify-content:center;font-size:${Math.round(size*0.4)}px;
                font-weight:700;color:var(--accent);">
                ${escHtml((username || '?').charAt(0).toUpperCase())}
            </span>`;
}

// ---- Определяем чей профиль открыт ----

function getUsernameFromUrl() {
    const params = new URLSearchParams(location.search);
    return params.get('user') || null;
}

// ---- Загрузка данных профиля ----

async function loadProfile(username) {
    const res = await fetch(`${API}/api/profile/${encodeURIComponent(username)}`);
    if (!res.ok) throw new Error('Профиль не найден');
    return res.json();
}

// ---- Отрисовка шапки профиля ----

function renderHero(profile) {
    document.title = `${profile.username} | FixOn`;

    // Аватар
    const avatarImg  = document.getElementById('avatar-img');
    const avatarPh   = document.getElementById('avatar-placeholder');
    if (profile.avatarPath) {
        avatarImg.src = `${API}/${profile.avatarPath}`;
        avatarImg.style.display = 'block';
        avatarPh.style.display = 'none';
    } else {
        avatarPh.textContent = profile.username.charAt(0).toUpperCase();
        avatarImg.style.display = 'none';
        avatarPh.style.display = 'flex';
    }

    // Ник
    document.getElementById('profile-username-text').textContent = profile.username;

    // Роль
    const badge = document.getElementById('profile-role-badge');
    if (profile.roleCode !== 'user') {
        badge.textContent = profile.roleTitle;
        badge.className = `profile-role-badge ${profile.roleCode}`;
        badge.style.display = '';
    }

    // Email подтверждён
    if (profile.isEmailVerified) {
        document.getElementById('profile-email-verified').style.display = 'flex';
    }

    // Дата регистрации
    document.getElementById('profile-joined').textContent = `На FixOn с ${formatDate(profile.createdAt)}`;

    // Соцсети
    const socialsEl = document.getElementById('profile-socials');
    const links = [];
    if (profile.discord) {
        links.push(`<a class="profile-social-link" href="#" title="Discord">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057.102 18.078.11 18.098.12 18.115a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 13.942 13.942 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/></svg>
            ${escHtml(profile.discord)}</a>`);
    }
    if (profile.steam) {
        const steamLink = profile.steam.startsWith('http') ? profile.steam : `https://steamcommunity.com/id/${profile.steam}`;
        links.push(`<a class="profile-social-link" href="${escHtml(steamLink)}" target="_blank" rel="noopener" title="Steam">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.455 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.252 0-2.265-1.014-2.265-2.265z"/></svg>
            Steam</a>`);
    }
    socialsEl.innerHTML = links.join('');

    // О себе
    const bioEl = document.getElementById('profile-bio');
    if (profile.bio && profile.bio.trim()) {
        bioEl.className = 'profile-bio-text';
        bioEl.textContent = profile.bio;
    }
}

// ---- Отзывы пользователя ----

function renderReviews(reviews) {
    const el = document.getElementById('profile-reviews');
    if (!reviews || reviews.length === 0) {
        el.innerHTML = '<div class="comments-empty">Пока нет отзывов на игры.</div>';
        return;
    }
    el.innerHTML = reviews.map(r => `
        <div class="profile-review-card">
            <a href="${escHtml(r.game_slug)}.html" class="profile-review-game">${escHtml(r.game_title)}</a>
            <div class="profile-review-stars">${starsHtml(r.rating)} <span style="font-size:.8rem;color:var(--text-secondary);">${r.rating}/5</span></div>
            <div class="profile-review-text">${escHtml(r.text)}</div>
            <div class="profile-review-date">${formatDate(r.created_at)}</div>
        </div>
    `).join('');
}

// ---- Комментарии ----

async function loadComments() {
    const listEl = document.getElementById('comments-list');
    const countEl = document.getElementById('comments-count');
    listEl.innerHTML = '<div class="comments-loading">Загрузка...</div>';

    const res = await fetch(`${API}/api/profile/${encodeURIComponent(profileUsername)}/comments`);
    const data = await res.json();

    if (!data.success) {
        listEl.innerHTML = '<div class="comments-empty">Не удалось загрузить комментарии.</div>';
        return;
    }

    const isOwner = currentUser && currentUser.username === profileUsername;
    countEl.textContent = data.comments.length > 0 ? `(${data.comments.length})` : '';

    if (data.comments.length === 0) {
        listEl.innerHTML = '<div class="comments-empty">Комментариев пока нет. Будьте первым!</div>';
        return;
    }

    listEl.innerHTML = data.comments.map(c => {
        const canDelete = isOwner;
        return `
        <div class="comment-card" data-comment-id="${c.id}">
            <div class="comment-avatar">${avatarHtml(c.author_avatar, c.author_username, 38)}</div>
            <div class="comment-body">
                <div class="comment-header">
                    <a class="comment-author" href="profile.html?user=${encodeURIComponent(c.author_username)}">${escHtml(c.author_username)}</a>
                    <span class="comment-date">${formatDate(c.created_at)}</span>
                </div>
                <div class="comment-text">${escHtml(c.text)}</div>
            </div>
            ${canDelete ? `<button class="comment-delete-btn" data-id="${c.id}" title="Удалить">✕</button>` : ''}
        </div>`;
    }).join('');

    // Делегирование: удаление
    listEl.querySelectorAll('.comment-delete-btn').forEach(btn => {
        btn.addEventListener('click', () => deleteComment(btn.dataset.id));
    });
}

async function deleteComment(id) {
    if (!confirm('Удалить этот комментарий?')) return;
    const res = await fetch(`${API}/api/profile/${encodeURIComponent(profileUsername)}/comments/${id}`, {
        method: 'DELETE', credentials: 'include'
    });
    const data = await res.json();
    if (data.success) {
        loadComments();
    } else {
        alert(data.error || 'Не удалось удалить');
    }
}

function renderCommentForm() {
    const wrap = document.getElementById('comment-form-wrap');

    if (!currentUser) {
        wrap.innerHTML = `<div class="comment-login-prompt">
            <a href="sing_in.html">Войдите</a>, чтобы оставить комментарий.
        </div>`;
        return;
    }

    wrap.innerHTML = `
        <div class="comment-form">
            <div class="comment-avatar">${avatarHtml(null, currentUser.username, 38)}</div>
            <textarea id="comment-text" placeholder="Написать комментарий..." maxlength="1000" rows="2"></textarea>
            <button class="comment-form-btn" id="comment-submit-btn">Отправить</button>
        </div>
        <div style="color:#f87171;font-size:.82rem;min-height:1rem;margin-bottom:.5rem;" id="comment-error"></div>
    `;

    document.getElementById('comment-submit-btn').addEventListener('click', async () => {
        const textEl = document.getElementById('comment-text');
        const errEl  = document.getElementById('comment-error');
        const btn    = document.getElementById('comment-submit-btn');
        const text   = textEl.value.trim();
        errEl.textContent = '';

        if (!text) { errEl.textContent = 'Напишите текст комментария'; return; }

        btn.disabled = true;
        btn.textContent = 'Отправка...';

        const res = await fetch(`${API}/api/profile/${encodeURIComponent(profileUsername)}/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ text })
        });
        const data = await res.json();

        btn.disabled = false;
        btn.textContent = 'Отправить';

        if (!data.success) {
            errEl.textContent = data.error || 'Ошибка при отправке';
            return;
        }

        textEl.value = '';
        loadComments();
    });
}

// ---- Редактирование профиля (только владелец) ----

function initEditModal() {
    const overlay = document.getElementById('edit-modal-overlay');
    const closeBtn = document.getElementById('edit-modal-close');
    const form     = document.getElementById('edit-profile-form');
    const errEl    = document.getElementById('edit-error');
    const saveBtn  = document.getElementById('btn-save-profile');

    document.getElementById('btn-edit-profile').addEventListener('click', () => {
        // Заполняем форму текущими данными
        document.getElementById('edit-username').value = profileData.username || '';
        document.getElementById('edit-bio').value      = profileData.bio || '';
        document.getElementById('edit-discord').value  = profileData.discord || '';
        document.getElementById('edit-steam').value    = profileData.steam || '';
        errEl.textContent = '';
        overlay.classList.add('active');
    });

    closeBtn.addEventListener('click', () => overlay.classList.remove('active'));
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.classList.remove('active'); });

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.textContent = '';
        saveBtn.disabled = true;
        saveBtn.textContent = 'Сохранение...';

        const body = {
            username: document.getElementById('edit-username').value.trim(),
            bio:      document.getElementById('edit-bio').value.trim(),
            discord:  document.getElementById('edit-discord').value.trim(),
            steam:    document.getElementById('edit-steam').value.trim()
        };

        const res = await fetch(`${API}/api/profile`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(body)
        });
        const data = await res.json();

        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';

        if (!data.success) {
            errEl.textContent = data.error || 'Ошибка при сохранении';
            return;
        }

        overlay.classList.remove('active');

        // Если ник изменился — редиректим на новый URL
        if (body.username && body.username !== profileUsername) {
            window.location.href = `profile.html?user=${encodeURIComponent(body.username)}`;
        } else {
            window.location.reload();
        }
    });
}

// ---- Загрузка аватара ----

function initAvatarUpload() {
    const btn   = document.getElementById('avatar-edit-btn');
    const input = document.getElementById('avatar-file-input');

    btn.addEventListener('click', () => input.click());

    input.addEventListener('change', async () => {
        const file = input.files[0];
        if (!file) return;

        const fd = new FormData();
        fd.append('avatar', file);

        btn.textContent = '⏳';
        btn.disabled = true;

        const res = await fetch(`${API}/api/profile/avatar`, {
            method: 'POST',
            credentials: 'include',
            body: fd
        });
        const data = await res.json();

        btn.textContent = '✏';
        btn.disabled = false;

        if (!data.success) {
            alert(data.error || 'Не удалось загрузить аватар');
            return;
        }

        // Обновляем аватар на странице без перезагрузки
        const avatarImg = document.getElementById('avatar-img');
        const avatarPh  = document.getElementById('avatar-placeholder');
        avatarImg.src = `${API}/${data.avatarPath}?t=${Date.now()}`;
        avatarImg.style.display = 'block';
        avatarPh.style.display = 'none';
        input.value = '';
    });
}

// ---- Инициализация ----

(async function init() {
    // Определяем чей профиль открыт
    profileUsername = getUsernameFromUrl();

    // Проверяем авторизацию
    try {
        const meRes = await fetch(`${API}/api/me`, { credentials: 'include' });
        const meData = await meRes.json();
        currentUser = meData.loggedIn ? meData.user : null;
    } catch {
        currentUser = null;
    }

    // Если username не указан в URL — открываем профиль текущего пользователя
    if (!profileUsername) {
        if (!currentUser) {
            window.location.href = 'sing_in.html';
            return;
        }
        window.location.replace(`profile.html?user=${encodeURIComponent(currentUser.username)}`);
        return;
    }

    // Загружаем профиль
    try {
        const result = await loadProfile(profileUsername);
        if (!result.success) throw new Error(result.error);
        profileData = result.profile;

        renderHero(profileData);
        renderReviews(result.reviews);
    } catch (err) {
        document.querySelector('.profile-hero-inner').innerHTML =
            `<p style="color:#f87171;padding:2rem;">Профиль не найден.</p>`;
        return;
    }

    // Владелец профиля — показываем кнопки редактирования
    const isOwner = currentUser && currentUser.username === profileUsername;
    if (isOwner) {
        document.getElementById('btn-edit-profile').classList.add('visible');
        document.getElementById('avatar-edit-btn').classList.add('visible');
        initEditModal();
        initAvatarUpload();
    }

    // Комментарии
    renderCommentForm();
    loadComments();
})();
