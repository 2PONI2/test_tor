// ===========================
// ОТЗЫВЫ К ИГРЕ
// Писать может только авторизованный пользователь.
// ===========================

(function () {
    const section = document.querySelector('.reviews-section[data-slug]');
    if (!section) return;

    const slug = section.dataset.slug;
    const listEl = section.querySelector('.reviews-list');
    const formWrapper = section.querySelector('.review-form-wrapper');
    const writeBtn = section.querySelector('.btn-write-review');

    let state = { loggedIn: false, myReview: null };

    function escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function starsHtml(rating) {
        return '★★★★★☆☆☆☆☆'.slice(5 - rating, 10 - rating);
    }

    function renderReviewCard(r) {
        const date = new Date(r.created_at).toLocaleDateString('ru-RU');
        return `
            <div class="review-card">
                <div class="review-top">
                    <div class="review-author">
                        <div class="avatar">👤</div>
                        <strong>${escapeHtml(r.username)}</strong>
                    </div>
                    <div class="review-stars">${starsHtml(r.rating)}</div>
                </div>
                <div class="review-text">${escapeHtml(r.text)}</div>
                <div class="review-date" style="opacity:.6; font-size:.85rem; margin-top:.3rem;">${date}</div>
            </div>
        `;
    }

    function renderForm() {
        const prefillRating = state.myReview ? state.myReview.rating : 5;
        const prefillText = state.myReview ? state.myReview.text : '';

        formWrapper.innerHTML = `
            <form class="write-review-form" style="display:flex; flex-direction:column; gap:.6rem; margin:1rem 0;">
                <label>
                    Оценка:
                    <select name="rating">
                        ${[5, 4, 3, 2, 1].map(n => `<option value="${n}" ${n === prefillRating ? 'selected' : ''}>${n}</option>`).join('')}
                    </select>
                </label>
                <textarea name="text" rows="4" placeholder="Напишите ваш отзыв..." required>${escapeHtml(prefillText)}</textarea>
                <div style="display:flex; gap:.6rem;">
                    <button type="submit" class="btn-write-review">${state.myReview ? 'Сохранить' : 'Отправить'}</button>
                    <span class="review-form-status" style="align-self:center;"></span>
                </div>
            </form>
        `;

        const form = formWrapper.querySelector('.write-review-form');
        const status = formWrapper.querySelector('.review-form-status');

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            status.textContent = 'Отправка...';

            try {
                const res = await fetch(`/api/games/${encodeURIComponent(slug)}/reviews`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({
                        rating: form.rating.value,
                        text: form.text.value
                    })
                });
                const data = await res.json();

                if (!res.ok) {
                    status.textContent = '❌ ' + (data.error || 'Ошибка');
                    return;
                }

                formWrapper.style.display = 'none';
                writeBtn.textContent = 'Изменить отзыв';
                await loadReviews();
            } catch (err) {
                console.error('Ошибка отправки отзыва:', err);
                status.textContent = '❌ Не удалось связаться с сервером.';
            }
        });
    }

    async function loadReviews() {
        try {
            const res = await fetch(`/api/games/${encodeURIComponent(slug)}/reviews`, { credentials: 'include' });
            const data = await res.json();

            if (!res.ok) {
                listEl.innerHTML = `<p>${escapeHtml(data.error || 'Не удалось загрузить отзывы.')}</p>`;
                return;
            }

            state.loggedIn = data.loggedIn;
            state.myReview = data.myReview;

            writeBtn.textContent = state.myReview ? 'Изменить отзыв' : 'Написать отзыв';

            if (data.reviews.length === 0) {
                listEl.innerHTML = '<p style="opacity:.7;">Пока нет отзывов — будьте первым!</p>';
            } else {
                listEl.innerHTML = data.reviews.map(renderReviewCard).join('');
            }
        } catch (err) {
            console.error('Ошибка загрузки отзывов:', err);
            listEl.innerHTML = '<p>Не удалось связаться с сервером.</p>';
        }
    }

    writeBtn.addEventListener('click', () => {
        if (!state.loggedIn) {
            if (confirm('Чтобы написать отзыв, нужно войти в аккаунт. Перейти на страницу входа?')) {
                window.location.href = 'sing_in.html';
            }
            return;
        }

        const isHidden = formWrapper.style.display === 'none';
        if (isHidden) {
            renderForm();
            formWrapper.style.display = 'block';
        } else {
            formWrapper.style.display = 'none';
        }
    });

    loadReviews();
})();
