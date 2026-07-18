// ===========================
// ХЭДЕР СКРОЛЛ
// ===========================
const header = document.getElementById('header');
window.addEventListener('scroll', () => {
    if (window.scrollY > 50) {
        header.classList.add('header--scrolled');
    } else {
        header.classList.remove('header--scrolled');
    }
});

// ===========================
// БУРГЕР-МЕНЮ
// ===========================
// ===========================
// СТАТУС ВХОДА В ХЭДЕРЕ
// Заменяет кнопку "Войти" на ник + иконку (без аватарки) для авторизованных.
// ===========================
(async function initAuthUI() {
    const signInLinks = document.querySelectorAll('.btn-signin');
    if (signInLinks.length === 0) return;

    function escapeHtmlClient(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    try {
        const res = await fetch('http://localhost:3000/api/me', { credentials: 'include' });
        const data = await res.json();

        if (data.loggedIn) {
            signInLinks.forEach(link => {
                link.removeAttribute('href');
                link.classList.add('btn-signin--logged-in');
                link.style.cursor = 'pointer';
                link.innerHTML = `
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-3.5 3.5-6 8-6s8 2.5 8 6"/></svg>
                    <a href="profile.html?user=${encodeURIComponent(data.user.username)}"
                       style="color:inherit;text-decoration:none;"
                       onclick="event.stopPropagation();">${escapeHtmlClient(data.user.username)}</a>
                    <span style="opacity:.4;margin:0 .15rem;">|</span>
                    <span id="header-logout-btn" style="font-size:.78rem;opacity:.7;cursor:pointer;" title="Выйти">Выйти</span>
                `;
                document.getElementById('header-logout-btn')?.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    if (!confirm('Выйти из аккаунта?')) return;
                    await fetch('http://localhost:3000/api/logout', { method: 'POST', credentials: 'include' });
                    window.location.reload();
                });
            });
        }
    } catch (err) {
        console.error('Не удалось проверить статус входа:', err);
    }
})();