// ============================================================
// ФОРМА "ЗАПРОС НА ДОБАВЛЕНИЕ ИГРЫ" (request.html)
// Отправляет заявку на сервер → сервер шлёт её в Telegram-бота админам.
// ============================================================

const API = 'http://localhost:3000';

const form       = document.getElementById('request-form');
const submitBtn  = document.getElementById('submit-btn');
const errorEl    = document.getElementById('form-error');
const successBox = document.getElementById('request-success');
const requestIdEl = document.getElementById('request-id');

if (form) {
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errorEl.textContent = '';

        const title = document.getElementById('gameName').value.trim();
        if (!title) {
            errorEl.textContent = 'Укажи название игры';
            return;
        }

        const payload = {
            title,
            genre: document.getElementById('gameGenre').value || null,
            releaseYear: document.getElementById('releaseYear').value || null,
            link: document.getElementById('gameLink').value.trim() || null,
            comment: document.getElementById('gameComment').value.trim() || null,
            contact: document.getElementById('userContact').value.trim() || null
        };

        submitBtn.disabled = true;
        submitBtn.textContent = 'Отправляем...';

        try {
            const res = await fetch(`${API}/api/game-requests`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include', // если юзер залогинен — заявка привяжется к его аккаунту
                body: JSON.stringify(payload)
            });
            const data = await res.json();

            if (!data.success) {
                errorEl.textContent = data.error || 'Не удалось отправить заявку. Попробуй позже.';
                submitBtn.disabled = false;
                submitBtn.textContent = 'Отправить запрос';
                return;
            }

            // Успех — показываем подтверждение вместо формы
            requestIdEl.textContent = data.requestId;
            form.style.display = 'none';
            successBox.style.display = 'block';
        } catch (err) {
            errorEl.textContent = 'Не удалось связаться с сервером. Проверь соединение.';
            submitBtn.disabled = false;
            submitBtn.textContent = 'Отправить запрос';
        }
    });
}
