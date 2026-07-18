// ============================================================
// БИБЛИОТЕКА ПОЛЬЗОВАТЕЛЯ — lib.js
// ============================================================

const API = 'http://localhost:3000';

const gridEl      = document.getElementById('lib-grid');
const loadingEl   = document.getElementById('lib-loading');
const emptyEl     = document.getElementById('lib-empty');
const notLoggedEl = document.getElementById('lib-not-logged');
const subtitleEl  = document.getElementById('lib-subtitle');
const searchEl    = document.getElementById('lib-search');

function escHtml(str) {
    return String(str || '')
        .replace(/&/g,'&amp;').replace(/</g,'&lt;')
        .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function starsHtml(rating) {
    const r = Math.round(Number(rating) || 0);
    return '★'.repeat(r) + '☆'.repeat(5 - r);
}

function formatAdded(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return 'Добавлено ' + d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function renderCard(game) {
    const cover = game.cover_path
        ? `${API}/${game.cover_path}`
        : `https://via.placeholder.com/200x130/111118/a855f7?text=${encodeURIComponent(game.title)}`;

    const div = document.createElement('div');
    div.className = 'lib-card';
    div.dataset.title = game.title.toLowerCase();
    div.innerHTML = `
        <img class="lib-card-cover" src="${escHtml(cover)}" alt="${escHtml(game.title)}"
             onerror="this.src='https://via.placeholder.com/200x130/111118/a855f7?text=No+Cover'">
        <div class="lib-card-body">
            <div class="lib-card-title" title="${escHtml(game.title)}">${escHtml(game.title)}</div>
            <div class="lib-card-rating">${starsHtml(game.rating_avg)} <span style="color:var(--text-secondary);font-size:.7rem;">${Number(game.rating_avg||0).toFixed(1)}</span></div>
            <div class="lib-card-added">${formatAdded(game.added_at)}</div>
            <div class="lib-card-actions">
                <a href="${escHtml(game.slug)}.html" class="lib-card-play">▶ Играть</a>
                <button class="lib-card-remove" data-slug="${escHtml(game.slug)}" title="Удалить из библиотеки">✕</button>
            </div>
        </div>`;

    div.querySelector('.lib-card-remove').addEventListener('click', async function() {
        const slug = this.dataset.slug;
        if (!confirm('Убрать игру из библиотеки?')) return;
        this.disabled = true;
        const res = await fetch(`${API}/api/library/${encodeURIComponent(slug)}`, {
            method: 'DELETE', credentials: 'include'
        });
        const data = await res.json();
        if (data.success) {
            div.style.transition = 'opacity 0.3s';
            div.style.opacity = '0';
            setTimeout(() => {
                div.remove();
                updateSubtitle();
                if (!gridEl.children.length) showEmpty();
            }, 300);
        } else {
            this.disabled = false;
            alert(data.error || 'Не удалось убрать игру');
        }
    });

    return div;
}

function showEmpty() {
    gridEl.style.display = 'none';
    emptyEl.style.display = '';
}

function updateSubtitle() {
    const count = gridEl.querySelectorAll('.lib-card:not(.hidden)').length;
    subtitleEl.textContent = count > 0
        ? `${count} ${count === 1 ? 'игра' : count < 5 ? 'игры' : 'игр'} в коллекции`
        : 'Библиотека пуста';
}

// Поиск по названию
if (searchEl) {
    searchEl.addEventListener('input', () => {
        const q = searchEl.value.toLowerCase();
        gridEl.querySelectorAll('.lib-card').forEach(card => {
            card.classList.toggle('hidden', !card.dataset.title.includes(q));
        });
        updateSubtitle();
    });
}

(async function init() {
    // Проверяем авторизацию
    let user = null;
    try {
        const meRes = await fetch(`${API}/api/me`, { credentials: 'include' });
        const meData = await meRes.json();
        if (!meData.loggedIn) {
            loadingEl.style.display = 'none';
            notLoggedEl.style.display = '';
            subtitleEl.textContent = 'Войдите, чтобы увидеть библиотеку';
            return;
        }
        user = meData.user;
    } catch {
        loadingEl.style.display = 'none';
        notLoggedEl.style.display = '';
        return;
    }

    // Загружаем библиотеку
    try {
        const res = await fetch(`${API}/api/library`, { credentials: 'include' });
        const data = await res.json();
        loadingEl.style.display = 'none';

        if (!data.success || !data.games.length) {
            showEmpty();
            subtitleEl.textContent = 'Библиотека пуста';
            return;
        }

        data.games.forEach(g => gridEl.appendChild(renderCard(g)));
        gridEl.style.display = '';
        updateSubtitle();
    } catch {
        loadingEl.style.display = 'none';
        subtitleEl.textContent = 'Ошибка загрузки библиотеки';
    }
})();
