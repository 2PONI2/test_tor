// ==========================================================
// STORE.JS  — динамический контент FixOn Store
// ==========================================================

const SLIDE_DURATION = 5000; // мс на каждый слайд

// Хелпер: экранируем HTML
function esc(str) {
    const d = document.createElement('div');
    d.textContent = str || '';
    return d.innerHTML;
}

// Хелпер: URL обложки
function coverUrl(path) {
    if (!path) return null;
    // если путь уже абсолютный — вернём как есть, иначе —  относительный
    return path.startsWith('http') ? path : '/' + path;
}

// ============================================================
// REVEAL ПРИ СКРОЛЛЕ
// ============================================================
(function initReveal() {
    const els = document.querySelectorAll('.reveal');
    function check() {
        const wh = window.innerHeight;
        els.forEach(el => {
            if (el.getBoundingClientRect().top < wh * 0.92) {
                el.classList.add('reveal--active');
            }
        });
    }
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('load', check);
})();

// ============================================================
// HERO СЛАЙДЕР
// Загружает последние игры через /api/games/latest
// Прогресс-бар на активной боковой карточке заполняется за SLIDE_DURATION мс,
// после чего переключается на следующий слайд.
// ============================================================
(function initHeroSlider() {
    const sliderEl  = document.getElementById('hero-slider');
    const sidebarEl = document.getElementById('hero-sidebar');
    if (!sliderEl || !sidebarEl) return;

    let games = [];
    let current = 0;
    let timer = null;
    let paused = false;
    let pausedAt = 0;     // отметка времени, когда поставили на паузу
    let startedAt = 0;    // когда началась текущая анимация прогресс-бара
    let elapsed = 0;      // уже накопленное время до паузы

    // ---- строим HTML слайда ----
    function buildSlide(game, index) {
        const cover = coverUrl(game.cover_path);
        const coverStyle = cover ? `background-image: url('${cover}'); background-size: cover; background-position: center;` : '';
        return `
        <div class="hero-slide${index === 0 ? ' active' : ''}" data-index="${index}">
            ${cover ? `<img src="${cover}" alt="${esc(game.title)}" onerror="this.style.display='none'">` : ''}
            <div class="hero-banner-content">
                <h2>${esc(game.title)}</h2>
                <p>${esc(game.description ? game.description.slice(0, 160) + (game.description.length > 160 ? '…' : '') : '')}</p>
                <a href="${esc(game.slug)}.html" class="btn-play">Играть</a>
            </div>
        </div>`;
    }

    // ---- строим HTML боковой карточки ----
    function buildCard(game, index) {
        const cover = coverUrl(game.cover_path);
        const genres = game.genres || '';
        return `
        <div class="hero-sidebar-card${index === 0 ? ' active' : ''}" data-index="${index}" role="button" tabindex="0">
            ${cover
                ? `<img src="${cover}" alt="${esc(game.title)}" onerror="this.src='img/image 22.png'">`
                : `<div style="width:60px;height:60px;background:var(--surface-hover);border-radius:6px;flex-shrink:0;"></div>`
            }
            <div>
                <h4>${esc(game.title)}</h4>
                <span>${esc(genres)}</span>
            </div>
            <div class="progress-bar">
                <div class="progress-fill"></div>
            </div>
        </div>`;
    }

    // ---- переключить на слайд index ----
    function goTo(index, resetElapsed) {
        if (!games.length) return;
        index = (index + games.length) % games.length;

        const slides = sliderEl.querySelectorAll('.hero-slide');
        const cards  = sidebarEl.querySelectorAll('.hero-sidebar-card');

        slides.forEach(s => s.classList.remove('active'));
        cards.forEach(c => {
            c.classList.remove('active');
            const fill = c.querySelector('.progress-fill');
            fill.style.animation = 'none';
            fill.style.width = '0%';
        });

        slides[index].classList.add('active');
        cards[index].classList.add('active');
        current = index;

        if (resetElapsed !== false) elapsed = 0;

        startFill();
    }

    // ---- запустить анимацию прогресс-бара активной карточки ----
    function startFill() {
        const cards = sidebarEl.querySelectorAll('.hero-sidebar-card');
        const fill = cards[current].querySelector('.progress-fill');
        const remaining = SLIDE_DURATION - elapsed;

        fill.style.animation = 'none';
        void fill.offsetWidth;
        // Стартуем CSS-анимацию на оставшееся время
        fill.style.animation = `progressFill ${SLIDE_DURATION}ms linear forwards`;
        // Если нужно начать не с нуля (возобновление) — сдвигаем animation-delay
        if (elapsed > 0) {
            // отматываем назад: negative delay = начать посередине
            fill.style.animationDelay = `-${elapsed}ms`;
        }

        startedAt = Date.now();
    }

    // ---- остановить прогресс-бар (пауза) ----
    function pauseFill() {
        const cards = sidebarEl.querySelectorAll('.hero-sidebar-card');
        if (!cards[current]) return;
        const fill = cards[current].querySelector('.progress-fill');
        const w = parseFloat(window.getComputedStyle(fill).width);
        const parentW = parseFloat(window.getComputedStyle(fill.parentElement).width);
        const pct = parentW > 0 ? (w / parentW) * 100 : 0;
        fill.style.animation = 'none';
        fill.style.width = pct + '%';
        elapsed = Date.now() - startedAt + (elapsed || 0);
    }

    // ---- таймер автопереключения ----
    function startTimer() {
        stopTimer();
        timer = setTimeout(() => {
            elapsed = 0;
            goTo(current + 1);
            startTimer();
        }, SLIDE_DURATION - elapsed);
    }
    function stopTimer() {
        if (timer) { clearTimeout(timer); timer = null; }
    }

    // ---- основная инициализация после загрузки данных ----
    function initSlider(loadedGames) {
        games = loadedGames;

        sliderEl.innerHTML  = games.map(buildSlide).join('');
        sidebarEl.innerHTML = games.map(buildCard).join('');

        // Кнопки боковой панели
        sidebarEl.querySelectorAll('.hero-sidebar-card').forEach((card, idx) => {
            card.addEventListener('click', () => {
                if (idx === current) return;
                stopTimer(); elapsed = 0;
                goTo(idx);
                startTimer();
            });
            card.addEventListener('mouseenter', () => {
                if (!card.classList.contains('active')) return;
                stopTimer(); pauseFill(); paused = true;
            });
            card.addEventListener('mouseleave', () => {
                if (!paused) return;
                paused = false;
                startFill();
                startTimer();
            });
        });

        // Ховер на баннере — пауза
        const banner = sliderEl.closest('.hero-banner');
        if (banner) {
            banner.addEventListener('mouseenter', () => {
                stopTimer(); pauseFill(); paused = true;
            });
            banner.addEventListener('mouseleave', () => {
                if (!paused) return;
                paused = false; startFill(); startTimer();
            });
        }

        // Пауза при уходе с вкладки
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                stopTimer(); pauseFill(); paused = true;
            } else {
                paused = false; startFill(); startTimer();
            }
        });

        goTo(0);
        startTimer();
    }

    // --- Загрузка ---
    fetch('/api/games/latest?limit=5', { credentials: 'include' })
        .then(r => r.json())
        .then(data => {
            if (!data.success || !data.games || data.games.length === 0) {
                sliderEl.innerHTML = `
                    <div class="hero-slide active" style="background:var(--surface);">
                        <div class="hero-banner-content"><h2>Игры появятся здесь</h2><p>Пока в каталоге пусто — загляните позже.</p></div>
                    </div>`;
                return;
            }
            initSlider(data.games);
        })
        .catch(() => {
            sliderEl.innerHTML = `
                <div class="hero-slide active" style="background:var(--surface);">
                    <div class="hero-banner-content"><h2 style="opacity:.4;">Сервер недоступен</h2></div>
                </div>`;
        });
})();

// ============================================================
// СЕКЦИЯ «ПОПУЛЯРНОЕ» — игры с рейтингом > 4.2
// ============================================================
(function loadPopularGames() {
    const track = document.getElementById('popular-track');
    if (!track) return;

    fetch('/api/games/popular', { credentials: 'include' })
        .then(r => r.json())
        .then(data => {
            if (!data.success || !data.games || data.games.length === 0) {
                track.innerHTML = '<p style="opacity:.6; font-size:.9rem;">Пока нет игр с рейтингом выше 4.2 — оставьте первый отзыв!</p>';
                return;
            }
            track.innerHTML = data.games.map(g => {
                const cover = coverUrl(g.cover_path) || 'img/image 22.png';
                const stars = Math.round(parseFloat(g.rating_avg) || 0);
                return `
                <a href="${esc(g.slug)}.html" class="game-card-sm">
                    <img src="${cover}" alt="${esc(g.title)}" onerror="this.src='img/image 22.png'">
                    <div class="info">
                        <h4>${esc(g.title)}</h4>
                        <span class="card-rating">${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}</span>
                    </div>
                </a>`;
            }).join('');
        })
        .catch(() => {
            track.innerHTML = '<p style="opacity:.6; font-size:.9rem;">Не удалось загрузить популярные игры.</p>';
        });
})();

// ============================================================
// СЕКЦИЯ «НЕДАВНО ОБНОВЛЕНО» — последние N игр
// ============================================================
(function loadRecentGames() {
    const track = document.getElementById('recent-track');
    if (!track) return;

    fetch('/api/games/latest?limit=10', { credentials: 'include' })
        .then(r => r.json())
        .then(data => {
            if (!data.success || !data.games || data.games.length === 0) {
                track.innerHTML = '<p style="opacity:.6; font-size:.9rem;">Пока нет игр.</p>';
                return;
            }
            track.innerHTML = data.games.map(g => {
                const cover = coverUrl(g.cover_path) || 'img/image 22.png';
                return `
                <a href="${esc(g.slug)}.html" class="game-card-sm">
                    <img src="${cover}" alt="${esc(g.title)}" onerror="this.src='img/image 22.png'">
                    <div class="info"><h4>${esc(g.title)}</h4></div>
                </a>`;
            }).join('');
        })
        .catch(() => {
            track.innerHTML = '<p style="opacity:.6; font-size:.9rem;">Не удалось загрузить игры.</p>';
        });
})();

// ============================================================
// СЕКЦИЯ «КАТЕГОРИИ» — заполняется по жанрам
// Заголовок жанра — ссылка на catalog.html?genre=...
// Топ-5 игр каждого жанра по рейтингу.
// Игра с несколькими жанрами появится в каждом столбце.
// ============================================================
(function loadCategories() {
    const grid = document.getElementById('categories-grid');
    if (!grid) return;

    fetch('/api/games/by-genre', { credentials: 'include' })
        .then(r => r.json())
        .then(data => {
            if (!data.success || !data.genres || Object.keys(data.genres).length === 0) {
                grid.innerHTML = '<p style="opacity:.5; grid-column:1/-1;">Добавьте игры в каталог, чтобы здесь появились категории.</p>';
                return;
            }

            const genres = Object.keys(data.genres).sort((a, b) => a.localeCompare(b, 'ru'));

            grid.innerHTML = genres.map(genre => {
                const games = data.genres[genre];
                const catalogUrl = `catalog.html?genre=${encodeURIComponent(genre)}`;
                const items = games.map(g => {
                    const cover = coverUrl(g.cover_path);
                    const rating = g.rating_count > 0
                        ? `<span class="game-count">${parseFloat(g.rating_avg).toFixed(1)}★</span>`
                        : `<span class="game-count">—</span>`;
                    return `
                    <li>
                        <a href="${esc(g.slug)}.html">
                            ${cover
                                ? `<img src="${cover}" alt="${esc(g.title)}" onerror="this.src='img/image 25.png'">`
                                : `<img src="img/image 25.png" alt="">`
                            }
                            ${esc(g.title)}
                            ${rating}
                        </a>
                    </li>`;
                }).join('');

                return `
                <div class="category-col">
                    <h3><a href="${catalogUrl}" class="genre-link">${esc(genre)}</a></h3>
                    <ul>${items}</ul>
                </div>`;
            }).join('');
        })
        .catch(() => {
            grid.innerHTML = '<p style="opacity:.5; grid-column:1/-1;">Не удалось загрузить категории.</p>';
        });
})();
