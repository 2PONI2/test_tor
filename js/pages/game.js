// ============================================================
// СИСТЕМА ОТЗЫВОВ (работает на каждой сгенерированной странице игры)
// ============================================================

const API_BASE = 'http://localhost:3000';

const reviewsSection = document.getElementById('reviews-section');

if (reviewsSection) {
    const slug = reviewsSection.dataset.gameSlug;

    const reviewsListEl = document.getElementById('reviews-list');
    const reviewsCountLabel = document.getElementById('reviews-count-label');
    const gameRatingEl = document.getElementById('game-rating');
    const btnWriteReview = document.getElementById('btn-write-review');

    const modalOverlay = document.getElementById('review-modal-overlay');
    const modalClose = document.getElementById('review-modal-close');
    const reviewForm = document.getElementById('review-form');
    const reviewTextEl = document.getElementById('review-text');
    const reviewFormError = document.getElementById('review-form-error');
    const reviewSubmitBtn = document.getElementById('review-submit-btn');
    const starsInput = document.getElementById('review-stars-input');
    const ratingValueInput = document.getElementById('review-rating-value');

    let currentUser = null;
    let myReviewId = null;

    async function checkAuth() {
        try {
            const res = await fetch(`${API_BASE}/api/me`, { credentials: 'include' });
            const data = await res.json();
            currentUser = data.loggedIn ? data.user : null;
        } catch (err) {
            currentUser = null;
        }
    }

    function starsHtml(rating) {
        const rounded = Math.round(rating);
        let html = '';
        for (let i = 1; i <= 5; i++) {
            html += i <= rounded ? '★' : '☆';
        }
        return html;
    }

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function formatReviewDate(iso) {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
    }

    function renderReviewCard(review) {
        const canDelete = currentUser && (currentUser.id === review.user_id);
        const initial = (review.username || '?').charAt(0).toUpperCase();
        return `
            <div class="review-card" data-review-id="${review.id}">
                <div class="review-top">
                    <div class="review-author">
                        <div class="avatar">${escapeHtml(initial)}</div>
                        <div>
                            <strong>${escapeHtml(review.username)}</strong><br>
                            <small style="color:var(--text-secondary);">${formatReviewDate(review.created_at)}</small>
                        </div>
                    </div>
                    <div class="review-stars">${starsHtml(review.rating)}</div>
                </div>
                <div class="review-text">${escapeHtml(review.text)}</div>
                ${canDelete ? `<button class="review-delete-btn" data-review-id="${review.id}">Удалить</button>` : ''}
            </div>
        `;
    }

    function updateRatingDisplay(avg, count) {
        if (gameRatingEl) {
            const stars = starsHtml(avg);
            gameRatingEl.innerHTML = `${stars} <span>${Number(avg).toFixed(1)} / 5.0 (${count})</span>`;
        }
        if (reviewsCountLabel) {
            reviewsCountLabel.textContent = `(${count})`;
        }
    }

    async function loadReviews() {
        reviewsListEl.innerHTML = '<div class="reviews-loading">Загрузка отзывов...</div>';
        try {
            const res = await fetch(`${API_BASE}/api/games/${encodeURIComponent(slug)}/reviews`, {
                credentials: 'include'
            });
            const data = await res.json();

            if (!data.success) {
                reviewsListEl.innerHTML = `<div class="reviews-empty">Не удалось загрузить отзывы.</div>`;
                return;
            }

            myReviewId = data.myReviewId;
            updateRatingDisplay(data.ratingAvg, data.ratingCount);

            if (!data.reviews || data.reviews.length === 0) {
                reviewsListEl.innerHTML = `<div class="reviews-empty">Пока нет отзывов. Будьте первым!</div>`;
                return;
            }

            reviewsListEl.innerHTML = data.reviews.map(renderReviewCard).join('');

            reviewsListEl.querySelectorAll('.review-delete-btn').forEach(btn => {
                btn.addEventListener('click', () => deleteReview(btn.dataset.reviewId));
            });

            updateWriteButtonState();
        } catch (err) {
            console.error('Ошибка загрузки отзывов:', err);
            reviewsListEl.innerHTML = `<div class="reviews-empty">Сервер отзывов недоступен. Попробуйте позже.</div>`;
        }
    }

    function updateWriteButtonState() {
        if (!btnWriteReview) return;
        if (myReviewId) {
            btnWriteReview.textContent = 'Вы уже оставили отзыв';
            btnWriteReview.disabled = true;
        } else {
            btnWriteReview.textContent = 'Написать отзыв';
            btnWriteReview.disabled = false;
        }
    }

    async function deleteReview(reviewId) {
        if (!confirm('Удалить этот отзыв?')) return;
        try {
            const res = await fetch(`${API_BASE}/api/reviews/${reviewId}`, {
                method: 'DELETE',
                credentials: 'include'
            });
            const data = await res.json();
            if (data.success) {
                loadReviews();
            } else {
                alert(data.error || 'Не удалось удалить отзыв');
            }
        } catch (err) {
            alert('Ошибка сети при удалении отзыва');
        }
    }

    function openModal() {
        if (!currentUser) {
            alert('Войдите в аккаунт, чтобы оставить отзыв');
            window.location.href = 'sing_in.html';
            return;
        }
        if (myReviewId) return;

        reviewFormError.textContent = '';
        reviewForm.reset();
        ratingValueInput.value = '0';
        updateStarsDisplay(0);
        modalOverlay.classList.add('review-modal-overlay--active');
    }

    function closeModal() {
        modalOverlay.classList.remove('review-modal-overlay--active');
    }

    function updateStarsDisplay(value) {
        starsInput.querySelectorAll('span').forEach(star => {
            star.classList.toggle('active', Number(star.dataset.value) <= value);
        });
    }

    if (starsInput) {
        starsInput.querySelectorAll('span').forEach(star => {
            star.addEventListener('mouseenter', () => updateStarsDisplay(Number(star.dataset.value)));
            star.addEventListener('click', () => {
                ratingValueInput.value = star.dataset.value;
                updateStarsDisplay(Number(star.dataset.value));
            });
        });
        starsInput.addEventListener('mouseleave', () => {
            updateStarsDisplay(Number(ratingValueInput.value));
        });
    }

    if (btnWriteReview) btnWriteReview.addEventListener('click', openModal);
    if (modalClose) modalClose.addEventListener('click', closeModal);
    if (modalOverlay) {
        modalOverlay.addEventListener('click', (e) => {
            if (e.target === modalOverlay) closeModal();
        });
    }

    if (reviewForm) {
        reviewForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            reviewFormError.textContent = '';

            const rating = Number(ratingValueInput.value);
            const text = reviewTextEl.value.trim();

            if (!rating) {
                reviewFormError.textContent = 'Выберите оценку от 1 до 5 звёзд';
                return;
            }
            if (!text) {
                reviewFormError.textContent = 'Напишите текст отзыва';
                return;
            }

            reviewSubmitBtn.disabled = true;
            reviewSubmitBtn.textContent = 'Отправка...';

            try {
                const res = await fetch(`${API_BASE}/api/games/${encodeURIComponent(slug)}/reviews`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ rating, text })
                });
                const data = await res.json();

                if (!data.success) {
                    reviewFormError.textContent = data.error || 'Не удалось отправить отзыв';
                    return;
                }

                closeModal();
                loadReviews();
            } catch (err) {
                reviewFormError.textContent = 'Ошибка сети. Попробуйте ещё раз.';
            } finally {
                reviewSubmitBtn.disabled = false;
                reviewSubmitBtn.textContent = 'Отправить';
            }
        });
    }

    (async function init() {
        await checkAuth();
        await loadReviews();
    })();
}

// ============================================================
// КНОПКА «В БИБЛИОТЕКУ» на странице игры
// ============================================================
(function initLibraryBtn() {
    const btn = document.getElementById('btn-library');
    if (!btn) return;
    const slug = btn.dataset.slug;
    const API_BASE = 'http://localhost:3000';

    async function syncState() {
        try {
            const res = await fetch(`${API_BASE}/api/library/check/${encodeURIComponent(slug)}`, {
                credentials: 'include'
            });
            const data = await res.json();
            if (!data.success) return;
            if (data.inLibrary) {
                btn.textContent = '✓ В библиотеке';
                btn.classList.add('in-library');
            } else {
                btn.textContent = 'В библиотеку';
                btn.classList.remove('in-library');
            }
        } catch { /* не авторизован — кнопка остаётся нейтральной */ }
    }

    btn.addEventListener('click', async () => {
        const inLib = btn.classList.contains('in-library');
        btn.disabled = true;
        try {
            const res = await fetch(`${API_BASE}/api/library/${encodeURIComponent(slug)}`, {
                method: inLib ? 'DELETE' : 'POST',
                credentials: 'include'
            });
            const data = await res.json();
            if (data.success) {
                await syncState();
            } else if (res.status === 401) {
                window.location.href = 'sing_in.html';
            }
        } catch {}
        btn.disabled = false;
    });

    syncState();
})();
