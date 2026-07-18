-- =========================================================================
-- FixOn — полная схема базы данных
-- СУБД: PostgreSQL 14+
-- (для MySQL 8+ замечания см. в комментариях; основные отличия:
--  SERIAL -> AUTO_INCREMENT, BOOLEAN ок в обоих, TIMESTAMPTZ -> DATETIME,
--  CHECK-констрейнты в MySQL 8 поддерживаются)
-- =========================================================================

-- -------------------------------------------------------------------------
-- 0. РАСШИРЕНИЯ
-- -------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; -- для UUID-идентификаторов, если понадобятся

-- =========================================================================
-- 1. ПОЛЬЗОВАТЕЛИ И АВТОРИЗАЦИЯ  (reg.html / sing_in.html)
-- =========================================================================

CREATE TABLE roles (
    id              SMALLSERIAL PRIMARY KEY,
    code            VARCHAR(30)  NOT NULL UNIQUE,   -- 'user' | 'admin' | 'moderator'
    title           VARCHAR(50)  NOT NULL
);

INSERT INTO roles (code, title) VALUES
    ('user', 'Пользователь'),
    ('moderator', 'Модератор'),
    ('admin', 'Администратор');

CREATE TABLE users (
    id              BIGSERIAL PRIMARY KEY,
    username        VARCHAR(50)  NOT NULL UNIQUE,
    email           VARCHAR(255) NOT NULL UNIQUE,
    password_hash   VARCHAR(255) NOT NULL,          -- bcrypt/argon2 хэш, никогда не plain text
    avatar_path     VARCHAR(500),                   -- путь к файлу в game_media-подобном хранилище (см. user_avatars)
    role_id         SMALLINT     NOT NULL DEFAULT 1 REFERENCES roles(id),
    is_email_verified BOOLEAN    NOT NULL DEFAULT FALSE,
    is_banned       BOOLEAN      NOT NULL DEFAULT FALSE,
    ban_reason      VARCHAR(255),
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    last_login_at   TIMESTAMPTZ
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_username ON users(username);

-- Сессии / refresh-токены (для "запомнить меня", выхода со всех устройств и т.п.)
CREATE TABLE user_sessions (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_token   VARCHAR(255) NOT NULL UNIQUE,
    user_agent      VARCHAR(255),
    ip_address      VARCHAR(45),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ
);

CREATE INDEX idx_sessions_user ON user_sessions(user_id);

-- Подтверждение почты / восстановление пароля
CREATE TABLE user_verification_tokens (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token           VARCHAR(255) NOT NULL UNIQUE,
    type            VARCHAR(20)  NOT NULL CHECK (type IN ('email_verify', 'password_reset')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at      TIMESTAMPTZ NOT NULL,
    used_at         TIMESTAMPTZ
);

-- Аватарки пользователей как файлы (единый подход с медиа игр)
CREATE TABLE user_avatars (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    file_path       VARCHAR(500) NOT NULL,   -- например media/avatars/12_xxx.jpg
    file_size       INTEGER,
    mime_type       VARCHAR(100),
    uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- =========================================================================
-- 2. СПРАВОЧНИКИ ИГР (жанры, платформы, языки, разработчики)
-- =========================================================================

CREATE TABLE genres (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(60) NOT NULL UNIQUE
);

CREATE TABLE platforms (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(60) NOT NULL UNIQUE          -- Windows, Linux, macOS, ...
);

CREATE TABLE languages (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(60) NOT NULL UNIQUE          -- Русский, Английский, ...
);

CREATE TABLE developers (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(120) NOT NULL UNIQUE,
    website VARCHAR(255)
);


-- =========================================================================
-- 3. ИГРЫ  (game.html / game_placeholder.html / админ-панель)
-- =========================================================================

CREATE TABLE games (
    id              BIGSERIAL PRIMARY KEY,
    slug            VARCHAR(160) NOT NULL UNIQUE,     -- используется в имени генерируемой .html / URL
    title           VARCHAR(200) NOT NULL,
    description     TEXT NOT NULL,
    release_date    DATE,
    developer_id    INTEGER REFERENCES developers(id),
    rating_avg      NUMERIC(3,2) NOT NULL DEFAULT 0,  -- кэш среднего рейтинга из reviews
    rating_count    INTEGER NOT NULL DEFAULT 0,
    status          VARCHAR(20) NOT NULL DEFAULT 'published'
                        CHECK (status IN ('draft', 'published', 'hidden', 'takedown')),
    created_by      BIGINT REFERENCES users(id),       -- администратор, добавивший игру
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_games_slug ON games(slug);
CREATE INDEX idx_games_status ON games(status);
CREATE INDEX idx_games_title_trgm ON games USING gin (title gin_trgm_ops); -- требует pg_trgm, для поиска по названию
-- Если pg_trgm не нужен/недоступен — просто удали индекс выше и используй обычный ILIKE.

-- many-to-many: игра <-> жанры
CREATE TABLE game_genres (
    game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    genre_id    INTEGER NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
    PRIMARY KEY (game_id, genre_id)
);

-- many-to-many: игра <-> платформы
CREATE TABLE game_platforms (
    game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    platform_id INTEGER NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
    PRIMARY KEY (game_id, platform_id)
);

-- many-to-many: игра <-> языки
CREATE TABLE game_languages (
    game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    language_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
    PRIMARY KEY (game_id, language_id)
);

-- Системные требования (минимальные / рекомендуемые)
CREATE TABLE game_system_requirements (
    id          BIGSERIAL PRIMARY KEY,
    game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    req_type    VARCHAR(10) NOT NULL DEFAULT 'min' CHECK (req_type IN ('min', 'recommended')),
    os          VARCHAR(150) NOT NULL,
    cpu         VARCHAR(150) NOT NULL,
    ram         VARCHAR(50)  NOT NULL,
    gpu         VARCHAR(150) NOT NULL,
    disk_space  VARCHAR(50)  NOT NULL,
    UNIQUE (game_id, req_type)
);

-- Блок "Игра по сети:" со страницы game.html
CREATE TABLE game_network_info (
    game_id         BIGINT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    create_server   TEXT,    -- инструкция "Создать сервер"
    join_server     TEXT     -- инструкция "Подключиться к серверу"
);


-- =========================================================================
-- 4. МЕДИА И ФАЙЛЫ ИГРЫ (картинки, видео, установщики, фиксы)
-- =========================================================================

-- Картинки и видео самой игры (обложка/баннер, скриншоты, трейлер)
CREATE TABLE game_media (
    id          BIGSERIAL PRIMARY KEY,
    game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    media_type  VARCHAR(10) NOT NULL CHECK (media_type IN ('image', 'video')),
    file_path   VARCHAR(500) NOT NULL,         -- media/games/<slug>/cover.jpg и т.п.
    file_size   BIGINT,
    mime_type   VARCHAR(100),
    is_cover    BOOLEAN NOT NULL DEFAULT FALSE, -- главная картинка/видео в game-main-image
    sort_order  INTEGER NOT NULL DEFAULT 0,     -- порядок миниатюр
    uploaded_by BIGINT REFERENCES users(id),
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_game_media_game ON game_media(game_id);
-- ограничение «только одно видео-обложка и одна картинка-обложка на игру» проще контролировать в коде приложения,
-- но можно дополнительно завести частичный уникальный индекс:
CREATE UNIQUE INDEX uniq_game_cover_per_type
    ON game_media (game_id, media_type)
    WHERE is_cover = TRUE;

-- Загружаемые файлы: установщик игры и онлайн-фикс
CREATE TABLE game_files (
    id          BIGSERIAL PRIMARY KEY,
    game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    file_type   VARCHAR(20) NOT NULL CHECK (file_type IN ('installer', 'online_fix')),
    file_name   VARCHAR(255) NOT NULL,          -- оригинальное имя файла
    file_path   VARCHAR(500) NOT NULL,          -- downloads/<slug>/installer.zip
    file_size   BIGINT,
    mime_type   VARCHAR(100),
    download_count BIGINT NOT NULL DEFAULT 0,
    uploaded_by BIGINT REFERENCES users(id),
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_game_files_game ON game_files(game_id);

-- Лог скачиваний (для статистики/защиты от абуза)
CREATE TABLE download_logs (
    id          BIGSERIAL PRIMARY KEY,
    game_file_id BIGINT NOT NULL REFERENCES game_files(id) ON DELETE CASCADE,
    user_id     BIGINT REFERENCES users(id),     -- NULL, если скачивал гость
    ip_address  VARCHAR(45),
    downloaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_download_logs_file ON download_logs(game_file_id);


-- =========================================================================
-- 5. БИБЛИОТЕКА ПОЛЬЗОВАТЕЛЯ  (lib.html)
-- =========================================================================

CREATE TABLE user_library (
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, game_id)
);


-- =========================================================================
-- 6. ОТЗЫВЫ  (блок "Отзывы" на game.html)
-- =========================================================================

CREATE TABLE reviews (
    id          BIGSERIAL PRIMARY KEY,
    game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    text        TEXT NOT NULL,
    status      VARCHAR(20) NOT NULL DEFAULT 'published'
                    CHECK (status IN ('published', 'hidden', 'pending')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (game_id, user_id)          -- один отзыв от пользователя на игру
);

CREATE INDEX idx_reviews_game ON reviews(game_id);

-- Триггер можно добавить позже, чтобы пересчитывать games.rating_avg / rating_count
-- при INSERT/UPDATE/DELETE в reviews (на стороне приложения это сделать проще для большинства стеков).


-- =========================================================================
-- 7. ДОНАТЫ  (donat.html)
-- =========================================================================

CREATE TABLE donations (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT REFERENCES users(id),     -- NULL, если донатил незарегистрированный гость
    guest_name      VARCHAR(100),                    -- если без аккаунта
    amount          NUMERIC(10,2) NOT NULL,
    currency        VARCHAR(10) NOT NULL DEFAULT 'RUB',
    payment_method  VARCHAR(40),                     -- 'card' | 'crypto' | 'boosty' и т.п.
    payment_status  VARCHAR(20) NOT NULL DEFAULT 'pending'
                        CHECK (payment_status IN ('pending', 'success', 'failed', 'refunded')),
    external_payment_id VARCHAR(120),                -- id транзакции у платежного провайдера
    message         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_donations_user ON donations(user_id);


-- =========================================================================
-- 8. ОБРАЩЕНИЯ ПРАВООБЛАДАТЕЛЕЙ  (owner.html — "удалить игру")
-- =========================================================================

CREATE TABLE takedown_requests (
    id                  BIGSERIAL PRIMARY KEY,
    game_id             BIGINT REFERENCES games(id) ON DELETE SET NULL,
    requester_name      VARCHAR(150) NOT NULL,
    requester_email     VARCHAR(255) NOT NULL,
    company_name        VARCHAR(150),
    proof_text          TEXT,                       -- описание/доказательство прав
    proof_file_path     VARCHAR(500),                -- скан документа, подтверждающего права
    status              VARCHAR(20) NOT NULL DEFAULT 'new'
                            CHECK (status IN ('new', 'in_review', 'approved', 'rejected')),
    admin_comment       TEXT,
    handled_by          BIGINT REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at         TIMESTAMPTZ
);

CREATE INDEX idx_takedown_status ON takedown_requests(status);


-- =========================================================================
-- 9. ОБРАЩЕНИЯ / ЗАЯВКИ ПОЛЬЗОВАТЕЛЕЙ  (request.html, тех.поддержка)
-- =========================================================================

CREATE TABLE support_requests (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT REFERENCES users(id),    -- NULL, если без регистрации
    game_id     BIGINT REFERENCES games(id),    -- если заявка связана с конкретной игрой (например "не работает")
    name        VARCHAR(150),
    email       VARCHAR(255),
    subject     VARCHAR(200),
    message     TEXT NOT NULL,
    status      VARCHAR(20) NOT NULL DEFAULT 'new'
                    CHECK (status IN ('new', 'in_progress', 'resolved', 'closed')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX idx_support_status ON support_requests(status);


-- =========================================================================
-- 10. АУДИТ ДЕЙСТВИЙ АДМИНОВ (для админ-панели)
-- =========================================================================

CREATE TABLE admin_audit_log (
    id          BIGSERIAL PRIMARY KEY,
    admin_id    BIGINT NOT NULL REFERENCES users(id),
    action      VARCHAR(60) NOT NULL,        -- 'create_game' | 'delete_game' | 'ban_user' и т.п.
    target_table VARCHAR(60),
    target_id   BIGINT,
    details     JSONB,                       -- произвольные дополнительные данные о действии
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_admin ON admin_audit_log(admin_id);


-- =========================================================================
-- 11. ПРЕДСТАВЛЕНИЕ ДЛЯ КАТАЛОГА (catalog.html / store.html)
-- Удобная "плоская" выборка игр со всеми связанными данными для списков
-- =========================================================================

CREATE OR REPLACE VIEW v_games_catalog AS
SELECT
    g.id,
    g.slug,
    g.title,
    g.description,
    g.release_date,
    d.name AS developer,
    g.rating_avg,
    g.rating_count,
    g.status,
    (SELECT file_path FROM game_media gm
        WHERE gm.game_id = g.id AND gm.media_type = 'image' AND gm.is_cover = TRUE
        LIMIT 1) AS cover_image,
    (SELECT string_agg(gn.name, ', ') FROM game_genres gg
        JOIN genres gn ON gn.id = gg.genre_id WHERE gg.game_id = g.id) AS genres,
    (SELECT string_agg(p.name, ', ') FROM game_platforms gp
        JOIN platforms p ON p.id = gp.platform_id WHERE gp.game_id = g.id) AS platforms,
    (SELECT string_agg(l.name, ', ') FROM game_languages gl
        JOIN languages l ON l.id = gl.language_id WHERE gl.game_id = g.id) AS languages
FROM games g
LEFT JOIN developers d ON d.id = g.developer_id;


-- =========================================================================
-- 11. TELEGRAM-БОТ (bot/bot.js) — подписчики, заявки на добавление игр
-- =========================================================================
-- Эти таблицы создаются автоматически при первом запуске сервера
-- (см. авто-миграции в начале js/global/server.js), здесь — для справки.

CREATE TABLE telegram_subscribers (
    chat_id            BIGINT PRIMARY KEY,
    telegram_username  VARCHAR(100),
    first_name         VARCHAR(150),
    subscribed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE game_requests (
    id                   BIGSERIAL PRIMARY KEY,
    user_id              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    title                VARCHAR(200) NOT NULL,
    genre                VARCHAR(60),
    release_year         SMALLINT,
    link                 VARCHAR(500),
    comment              TEXT,
    contact              VARCHAR(200),
    status               VARCHAR(20) NOT NULL DEFAULT 'new'
                             CHECK (status IN ('new', 'in_progress', 'approved', 'rejected')),
    handled_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    handled_via          VARCHAR(20),        -- 'bot' | 'admin_panel'
    handled_by_telegram  VARCHAR(100),       -- @username админа, нажавшего кнопку в боте
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    handled_at           TIMESTAMPTZ
);

CREATE INDEX idx_game_requests_status ON game_requests(status);

-- support_requests (см. раздел 9) дополнительно расширена полями:
--   source VARCHAR(20) DEFAULT 'web'   — 'web' | 'telegram'
--   telegram_chat_id BIGINT            — chat_id обратившегося в боте
--   telegram_username VARCHAR(100)     — его @username на момент обращения

-- Переписка по тикету техподдержки (и от пользователя, и от админа)
CREATE TABLE support_messages (
    id             BIGSERIAL PRIMARY KEY,
    request_id     BIGINT NOT NULL REFERENCES support_requests(id) ON DELETE CASCADE,
    sender         VARCHAR(10) NOT NULL CHECK (sender IN ('user', 'admin')),
    text           TEXT NOT NULL,
    admin_username VARCHAR(100),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_support_messages_request ON support_messages(request_id);

-- === АДМИНЫ В TELEGRAM: ПРИВЯЗКА ЧЕРЕЗ БД (не через .env) ===
-- users дополнительно расширена полями:
--   telegram_chat_id BIGINT             — личный chat_id админа в боте
--   telegram_username VARCHAR(100)      — его @username на момент привязки
CREATE UNIQUE INDEX idx_users_telegram_chat_id
    ON users(telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;

-- Одноразовые коды для привязки Telegram-аккаунта (генерируются в admin.html)
CREATE TABLE telegram_link_tokens (
    id         BIGSERIAL PRIMARY KEY,
    token      VARCHAR(20) NOT NULL UNIQUE,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ
);

-- Заявки и тикеты рассылаются СРАЗУ всем привязанным админам — каждый получает
-- своё сообщение. Эти таблицы хранят, кому какое сообщение отправлено (chat_id +
-- message_id), чтобы бот понимал контекст при клике на кнопку или Reply,
-- и мог синхронизировать остальные копии после того как кто-то один ответил.
CREATE TABLE game_request_deliveries (
    request_id BIGINT NOT NULL REFERENCES game_requests(id) ON DELETE CASCADE,
    chat_id    BIGINT NOT NULL,
    message_id BIGINT NOT NULL,
    PRIMARY KEY (request_id, chat_id)
);

CREATE TABLE support_ticket_deliveries (
    request_id BIGINT NOT NULL REFERENCES support_requests(id) ON DELETE CASCADE,
    chat_id    BIGINT NOT NULL,
    message_id BIGINT NOT NULL,
    PRIMARY KEY (request_id, chat_id)
);


-- =========================================================================
-- ПРИМЕЧАНИЯ ПО ВНЕДРЕНИЮ
-- =========================================================================
-- 1. Пароли — только хэш (bcrypt/argon2id), никогда в открытом виде.
-- 2. Все файлы (game_media.file_path, game_files.file_path, user_avatars.file_path,
--    takedown_requests.proof_file_path) хранят ОТНОСИТЕЛЬНЫЙ ПУТЬ на диске/в S3,
--    а не сами файлы — содержимое лежит в файловом хранилище (media/, downloads/),
--    БД хранит только метаданные.
-- 3. games.rating_avg / rating_count — денормализованный кэш, пересчитывается
--    приложением при добавлении/удалении/изменении записи в reviews.
-- 4. Для полнотекстового поиска по названию игры (поиск в шапке сайта) используется
--    индекс idx_games_title_trgm — требует расширение pg_trgm:
--    CREATE EXTENSION IF NOT EXISTS pg_trgm;
-- 5. Если СУБД — MySQL, замените: BIGSERIAL -> BIGINT AUTO_INCREMENT,
--    TIMESTAMPTZ -> DATETIME, JSONB -> JSON, gin-индекс по trgm не доступен
--    (используйте FULLTEXT INDEX или внешний поисковый движок).
-- 6. Telegram-бот (bot/bot.js) — отдельный процесс, читает те же переменные
--    окружения из .env (BOT_TOKEN и т.д.), см. bot/README.md. Получатели заявок
--    определяются БД (role='admin' + users.telegram_chat_id), а не .env —
--    привязка делается в admin.html через одноразовый код.
