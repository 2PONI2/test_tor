const express = require('express');
const bcrypt = require('bcrypt');
const { Pool } = require('pg');
const cors = require('cors');
const session = require('express-session');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
require('dotenv').config();

const app = express();

// === КОРНЕВАЯ ПАПКА ПРОЕКТА (на 2 уровня выше js/global/server.js) ===
const PROJECT_ROOT = path.join(__dirname, '..', '..');

// === НАСТРОЙКА ПОЧТЫ ===
// Конфигурация через переменные окружения (создай .env файл, см. .env.example)
// MAIL_USER=your@gmail.com
// MAIL_PASS=your_app_password  (не основной пароль! — Google App Password)
// MAIL_FROM="FixOn" <your@gmail.com>
// SITE_URL=http://localhost:3000
const mailer = nodemailer.createTransport({
    service: process.env.MAIL_SERVICE || 'gmail',
    auth: {
        user: process.env.MAIL_USER || '',
        pass: process.env.MAIL_PASS || ''
    }
});

const SITE_URL = process.env.SITE_URL || 'http://localhost:3000';
const MAIL_FROM = process.env.MAIL_FROM || '"FixOn" <noreply@fixon.ru>';
const MAIL_ENABLED = !!(process.env.MAIL_USER && process.env.MAIL_PASS);

if (!MAIL_ENABLED) {
    console.warn('⚠️  Почта не настроена. Укажи MAIL_USER и MAIL_PASS в .env файле.');
    console.warn('   Ссылки верификации будут выводиться в консоль сервера.');
}

// Отправляет письмо. Если почта не настроена — выводит ссылку в консоль.
async function sendMail({ to, subject, html }) {
    if (!MAIL_ENABLED) {
        console.log(`\n📧 [DEV] Письмо для ${to}\n   Тема: ${subject}\n   ${html.replace(/<[^>]+>/g, '')}\n`);
        return;
    }
    await mailer.sendMail({ from: MAIL_FROM, to, subject, html });
}

// Создаёт токен и сохраняет в БД. Старые токены того же типа для юзера удаляются.
async function createVerificationToken(userId, type, expiresInMs) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + expiresInMs);
    await pool.query(
        'DELETE FROM user_verification_tokens WHERE user_id = $1 AND type = $2',
        [userId, type]
    );
    await pool.query(
        'INSERT INTO user_verification_tokens (user_id, token, type, expires_at) VALUES ($1,$2,$3,$4)',
        [userId, token, type, expiresAt]
    );
    return token;
}

// Проверяет токен, возвращает user_id или null.
async function consumeToken(token, type) {
    const result = await pool.query(
        `SELECT user_id FROM user_verification_tokens
         WHERE token = $1 AND type = $2 AND used_at IS NULL AND expires_at > NOW()`,
        [token, type]
    );
    if (!result.rows.length) return null;
    await pool.query(
        'UPDATE user_verification_tokens SET used_at = NOW() WHERE token = $1',
        [token]
    );
    return result.rows[0].user_id;
}

// === НАСТРОЙКА TELEGRAM-БОТА ===
// Сам бот (приём команд/кнопок) — отдельный процесс bot/bot.js (см. README в /bot).
// Здесь, в веб-сервере, нужна только ОТПРАВКА сообщений через HTTP Bot API —
// это можно делать из любого количества процессов, в отличие от приёма апдейтов
// (getUpdates/webhook), который должен обслуживать только ОДИН процесс — bot.js.
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const BOT_USERNAME = process.env.BOT_USERNAME || 'FixOnSupport_bot'; // @username бота, для ссылок вида t.me/...
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || ''; // ID группы/чата админов для заявок
const VPN_BOT_USERNAME = process.env.VPN_BOT_USERNAME || 'FixOnVPN_bot';
const TELEGRAM_ENABLED = !!BOT_TOKEN;
const BOT_SUPPORT_LINK = `https://t.me/${BOT_USERNAME}?start=support`;

if (!TELEGRAM_ENABLED) {
    console.warn('⚠️  Telegram-бот не настроен. Укажи BOT_TOKEN в .env файле.');
    console.warn('   Уведомления о новых играх и заявки будут только выводиться в консоль.');
}

const TELEGRAM_API = `https://api.telegram.org/bot${BOT_TOKEN}`;

// Отправляет текстовое сообщение через Bot API.
async function tgSendMessage(chatId, text, extra = {}) {
    if (!TELEGRAM_ENABLED) {
        console.log(`\n🤖 [DEV] Telegram → ${chatId}:\n${text}\n`);
        return null;
    }
    try {
        const res = await fetch(`${TELEGRAM_API}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text,
                parse_mode: 'HTML',
                disable_web_page_preview: false,
                ...extra
            })
        });
        const data = await res.json();
        if (!data.ok) console.error('⚠️ Telegram sendMessage error:', data.description);
        return data;
    } catch (err) {
        console.error('⚠️ Telegram sendMessage сеть:', err.message);
        return null;
    }
}

// Отправляет фото (загружается с диска — работает даже если сайт крутится на localhost,
// т.к. Telegram получает сами байты файла, а не ссылку на них).
async function tgSendPhoto(chatId, filePath, caption, extra = {}) {
    if (!TELEGRAM_ENABLED) {
        console.log(`\n🤖 [DEV] Telegram фото → ${chatId}: ${filePath}\n${caption}\n`);
        return null;
    }
    try {
        const form = new FormData();
        form.append('chat_id', chatId);
        form.append('caption', caption);
        form.append('parse_mode', 'HTML');
        if (extra.reply_markup) form.append('reply_markup', JSON.stringify(extra.reply_markup));

        if (fs.existsSync(filePath)) {
            const fileBuffer = fs.readFileSync(filePath);
            form.append('photo', new Blob([fileBuffer]), path.basename(filePath));
        } else {
            // Обложки нет на диске — отправляем просто текст
            return tgSendMessage(chatId, caption, extra);
        }

        const res = await fetch(`${TELEGRAM_API}/sendPhoto`, { method: 'POST', body: form });
        const data = await res.json();
        if (!data.ok) console.error('⚠️ Telegram sendPhoto error:', data.description);
        return data;
    } catch (err) {
        console.error('⚠️ Telegram sendPhoto сеть:', err.message);
        return null;
    }
}

// Рассылает всем подписчикам бота уведомление о новой игре.
// Вызывается после успешного добавления игры через админ-панель.
// Возвращает chat_id всех админов, привязавших Telegram (через /link в боте).
// Это и есть замена хардкоженного ADMIN_CHAT_ID — состав получателей определяется БД:
// у кого role = 'admin' и заполнен telegram_chat_id, тот получает заявки и тикеты.
// ADMIN_CHAT_ID (если задан в .env) добавляется как ДОПОЛНИТЕЛЬНЫЙ получатель —
// например, общий чат-канал для истории, необязателен.
async function getAdminChatIds() {
    const result = await pool.query(`
        SELECT u.id AS user_id, u.telegram_chat_id AS chat_id, u.username
        FROM users u
        JOIN roles r ON r.id = u.role_id
        WHERE r.code = 'admin' AND u.telegram_chat_id IS NOT NULL
    `);
    const admins = result.rows.map(r => ({ chatId: r.chat_id, userId: r.user_id, username: r.username }));
    if (ADMIN_CHAT_ID && !admins.some(a => String(a.chatId) === String(ADMIN_CHAT_ID))) {
        admins.push({ chatId: ADMIN_CHAT_ID, userId: null, username: null });
    }
    return admins;
}

async function broadcastNewGame(game, coverAbsolutePath) {
    try {
        const subs = await pool.query('SELECT chat_id FROM telegram_subscribers');
        if (!subs.rows.length) {
            console.log('ℹ️  Нет подписчиков Telegram-бота — рассылка о новой игре пропущена.');
            return;
        }

        const gameUrl = `${SITE_URL}/${game.slug}.html`;
        const caption = `🎮 <b>Новая игра на FixOn!</b>\n\n<b>${escapeHtml(game.title)}</b>\n\n👉 <a href="${gameUrl}">Открыть страницу игры</a>`;
        const keyboard = { inline_keyboard: [[{ text: '▶ Открыть игру', url: gameUrl }]] };

        // Небольшая задержка между отправками — вежливо к лимитам Telegram (~30 msg/sec)
        for (const { chat_id } of subs.rows) {
            if (coverAbsolutePath) {
                await tgSendPhoto(chat_id, coverAbsolutePath, caption, { reply_markup: keyboard });
            } else {
                await tgSendMessage(chat_id, caption, { reply_markup: keyboard });
            }
            await new Promise(r => setTimeout(r, 60));
        }
        console.log(`✅ Уведомление о новой игре разослано ${subs.rows.length} подписчикам Telegram.`);
    } catch (err) {
        console.error('⚠️ Ошибка рассылки в Telegram:', err.message);
    }
}


// === НАСТРОЙКА CORS ===
// Разрешаем стандартные локальные адреса Live Server / самого Node-сервера,
// чтобы фронтенд (admin.html и т.д.) мог достучаться до API независимо от того,
// как именно запущен статический сайт.
const ALLOWED_ORIGINS = [
    'http://127.0.0.1:5500',
    'http://localhost:5500',
    'http://127.0.0.1:3000',
    'http://localhost:3000'
];
app.use(cors({
    origin: function (origin, callback) {
        if (!origin || ALLOWED_ORIGINS.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error('Запрещено CORS политикой'));
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// === SECURITY HEADERS (защита от XSS, clickjacking и т.д.) ===
app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data: https:",
        "connect-src 'self' http://localhost:3000",
        "frame-ancestors 'none'",
        "object-src 'none'",
        "base-uri 'self'"
    ].join('; '));
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

// === НАСТРОЙКА СЕССИИ ===
// ВАЖНО: должна быть зарегистрирована ДО любых маршрутов, которые читают req.session.
// Если session() окажется ниже маршрута — req.session там будет undefined.
app.use(session({
    secret: 'secret_key_NekstXJezeDi_bimba.FIXON225',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: false,
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 24 * 60 * 60 * 1000
    },
    name: 'fixon_session'
}));

// === РАЗДАЧА СТАТИКИ ИЗ КОРНЯ ПРОЕКТА ===
// express.static регистрируется ПОСЛЕ session, иначе статика отдаётся без куки.
app.use(express.static(PROJECT_ROOT));

// Главная страница — редирект на store.html
app.get('/', (req, res) => {
    res.redirect('/store.html');
});

// === ЗАЩИТА admin.html НА УРОВНЕ СЕРВЕРА ===
// Перехватывает запрос ДО того как express.static мог бы отдать файл напрямую.
// Работает корректно потому что теперь session() уже инициализирован выше.
app.get('/admin.html', (req, res) => {
    if (!req.session || !req.session.user) {
        return res.redirect('/sing_in.html');
    }
    if (req.session.user.role !== 'admin') {
        return res.redirect('/store.html');
    }
    res.sendFile(path.join(PROJECT_ROOT, 'admin.html'));
});

// Подключение к базе данных
// Можно переопределить через переменные окружения (см. .env.example),
// чтобы не хранить пароль в коде, который попадёт в git.
const pool = new Pool({
    user: process.env.DB_USER || 'postgres',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'fixon',
    password: process.env.DB_PASSWORD || 'Lukas_FixOn.db1488.Games',
    port: process.env.DB_PORT || 5432,
});

// === НАСТРОЙКА ЗАГРУЗКИ ФАЙЛОВ ===
// ВАЖНО: используем memoryStorage, а не diskStorage.
// Причина: slug игры вычисляется ИЗ TITLE уже ПОСЛЕ того, как multer распарсит
// форму, а multer.diskStorage решает, КУДА сохранить файл, ДО того как все поля
// формы (включая title) гарантированно доступны в req.body. Раньше это приводило
// к тому, что все файлы складывались в папку "temp" вместо папки игры.
// Поэтому здесь файлы временно держим в памяти, а на диск пишем сами —
// в обработчике маршрута, уже зная финальный slug.
const storage = multer.memoryStorage();

const upload = multer({
    storage: storage,
    limits: { fileSize: 100 * 1024 * 1024 } // 100 MB
});

// Сохраняет один файл (Buffer из multer) на диск под нужным именем
function saveUploadedFile(file, dir, baseName) {
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(file.originalname);
    const finalName = baseName + ext;
    const fullPath = path.join(dir, finalName);
    fs.writeFileSync(fullPath, file.buffer);
    return finalName;
}

// Проверка подключения к БД
pool.connect((err) => {
    if (err) {
        console.error('❌ Ошибка подключения к PostgreSQL:', err.message);
    } else {
        console.log('✅ Подключено к PostgreSQL');
    }
});

// На случай, если schema.sql ещё не применялась к базе — создаём таблицу отзывов сами.
// Один отзыв на игру от одного пользователя (UNIQUE game_id+user_id).
pool.query(`
    CREATE TABLE IF NOT EXISTS reviews (
        id          BIGSERIAL PRIMARY KEY,
        game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
        text        TEXT NOT NULL,
        status      VARCHAR(20) NOT NULL DEFAULT 'published'
                        CHECK (status IN ('published', 'hidden', 'pending')),
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (game_id, user_id)
    );
`).catch(err => console.error('❌ Ошибка создания таблицы reviews:', err.message));

// Поля профиля — добавляем если ещё нет (безопасно запускать повторно)
pool.query(`
    ALTER TABLE users
        ADD COLUMN IF NOT EXISTS bio          TEXT,
        ADD COLUMN IF NOT EXISTS discord      VARCHAR(100),
        ADD COLUMN IF NOT EXISTS steam        VARCHAR(100);
`).catch(err => console.error('❌ Ошибка ALTER TABLE users (profile fields):', err.message));

// Таблица комментариев в профиле
pool.query(`
    CREATE TABLE IF NOT EXISTS profile_comments (
        id              BIGSERIAL PRIMARY KEY,
        profile_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        author_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text            TEXT NOT NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_profile_comments_profile ON profile_comments(profile_user_id);
`).catch(err => console.error('❌ Ошибка создания таблицы profile_comments:', err.message));

// Таблица токенов верификации email и сброса пароля
pool.query(`
    CREATE TABLE IF NOT EXISTS user_verification_tokens (
        id         BIGSERIAL PRIMARY KEY,
        user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token      VARCHAR(255) NOT NULL UNIQUE,
        type       VARCHAR(20)  NOT NULL CHECK (type IN ('email_verify', 'password_reset')),
        created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
        expires_at TIMESTAMPTZ  NOT NULL,
        used_at    TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_uvt_token ON user_verification_tokens(token);
`).catch(err => console.error('❌ Ошибка создания таблицы user_verification_tokens:', err.message));

// Подписчики Telegram-бота — все, кто нажал /start в боте.
// Не привязано к аккаунту на сайте: подписка живёт независимо в самом Telegram.
pool.query(`
    CREATE TABLE IF NOT EXISTS telegram_subscribers (
        chat_id          BIGINT PRIMARY KEY,
        telegram_username VARCHAR(100),
        first_name        VARCHAR(150),
        subscribed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
`).catch(err => console.error('❌ Ошибка создания таблицы telegram_subscribers:', err.message));

// Заявки "Запрос на добавление игры" (request.html) — уходят в Telegram-бота админам.
pool.query(`
    CREATE TABLE IF NOT EXISTS game_requests (
        id           BIGSERIAL PRIMARY KEY,
        user_id      BIGINT REFERENCES users(id) ON DELETE SET NULL,
        title        VARCHAR(200) NOT NULL,
        genre        VARCHAR(60),
        release_year SMALLINT,
        link         VARCHAR(500),
        comment      TEXT,
        contact      VARCHAR(200),
        status       VARCHAR(20) NOT NULL DEFAULT 'new'
                         CHECK (status IN ('new', 'in_progress', 'approved', 'rejected')),
        handled_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
        handled_via  VARCHAR(20),  -- 'bot' | 'admin_panel'
        handled_by_telegram VARCHAR(100), -- @username админа, нажавшего кнопку в боте (если через бота)
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        handled_at   TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_game_requests_status ON game_requests(status);
`).catch(err => console.error('❌ Ошибка создания таблицы game_requests:', err.message));

// На случай если таблица game_requests уже существовала без этой колонки
pool.query(`
    ALTER TABLE game_requests
        ADD COLUMN IF NOT EXISTS handled_by_telegram VARCHAR(100);
`).catch(err => console.error('❌ Ошибка ALTER TABLE game_requests (handled_by_telegram):', err.message));

// Расширяем support_requests полями для заявок из Telegram-бота (техподдержка в боте)
pool.query(`
    ALTER TABLE support_requests
        ADD COLUMN IF NOT EXISTS source             VARCHAR(20) NOT NULL DEFAULT 'web',
        ADD COLUMN IF NOT EXISTS telegram_chat_id    BIGINT,
        ADD COLUMN IF NOT EXISTS telegram_username   VARCHAR(100);
`).catch(err => console.error('❌ Ошибка ALTER TABLE support_requests (telegram-поля):', err.message));

// История переписки по тикету техподдержки (и от пользователя, и от админа) —
// нужна, чтобы у диалога было продолжение, а не только первое сообщение.
// CREATE TABLE + ALTER ADD COLUMN раздельно (а не всё в одном CREATE) специально:
// если таблица уже существует в БД в неполном виде (например, миграция раньше
// упала на середине) — просто CREATE TABLE IF NOT EXISTS её не починит, колонки
// не добавятся. ALTER ADD COLUMN IF NOT EXISTS чинит это при каждом перезапуске.
pool.query(`
    CREATE TABLE IF NOT EXISTS support_messages (
        id         BIGSERIAL PRIMARY KEY,
        request_id BIGINT NOT NULL REFERENCES support_requests(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
`).then(() => pool.query(`
    ALTER TABLE support_messages
        ADD COLUMN IF NOT EXISTS sender         VARCHAR(10),
        ADD COLUMN IF NOT EXISTS text           TEXT,
        ADD COLUMN IF NOT EXISTS admin_username VARCHAR(100);
`)).then(() => pool.query(`
    UPDATE support_messages SET sender = 'user' WHERE sender IS NULL;
    UPDATE support_messages SET text = '' WHERE text IS NULL;
    ALTER TABLE support_messages ALTER COLUMN sender SET NOT NULL;
    ALTER TABLE support_messages ALTER COLUMN text SET NOT NULL;
`)).then(() => pool.query(`
    DO $$ BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'support_messages_sender_check'
        ) THEN
            ALTER TABLE support_messages
                ADD CONSTRAINT support_messages_sender_check CHECK (sender IN ('user', 'admin'));
        END IF;
    END $$;
    CREATE INDEX IF NOT EXISTS idx_support_messages_request ON support_messages(request_id);
`)).catch(err => console.error('❌ Ошибка миграции таблицы support_messages:', err.message));

// === АДМИНЫ В TELEGRAM — ПРИВЯЗКА ЧЕРЕЗ БД, А НЕ ЧЕРЕЗ ХАРДКОД CHAT_ID ===
// users.telegram_chat_id — личный chat_id админа В ЛИЧКЕ с ботом (не группа).
// Заполняется через одноразовый код: админ жмёт "Привязать Telegram" в admin.html,
// получает код → отправляет боту /link <код> (или переходит по deep-link) →
// bot.js подтверждает код и прописывает telegram_chat_id в его аккаунт.
// Дальше и заявки на игры, и тикеты техподдержки уходят ВСЕМ админам, у кого
// telegram_chat_id заполнен — состав получателей теперь целиком определяется БД.
pool.query(`
    ALTER TABLE users
        ADD COLUMN IF NOT EXISTS telegram_chat_id  BIGINT,
        ADD COLUMN IF NOT EXISTS telegram_username VARCHAR(100);
`).catch(err => console.error('❌ Ошибка ALTER TABLE users (telegram-поля):', err.message));

pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_chat_id
        ON users(telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;
`).catch(err => console.error('❌ Ошибка создания индекса idx_users_telegram_chat_id:', err.message));

// Одноразовые коды привязки Telegram-аккаунта к сайту (живут 10 минут)
pool.query(`
    CREATE TABLE IF NOT EXISTS telegram_link_tokens (
        id         BIGSERIAL PRIMARY KEY,
        token      VARCHAR(20) NOT NULL UNIQUE,
        user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        expires_at TIMESTAMPTZ NOT NULL,
        used_at    TIMESTAMPTZ
    );
`).catch(err => console.error('❌ Ошибка создания таблицы telegram_link_tokens:', err.message));

// Заявка на игру и тикет техподдержки рассылаются СРАЗУ всем привязанным админам —
// каждый получает своё сообщение в личку. Чтобы бот понимал, какая заявка стоит
// за конкретным сообщением (когда админ жмёт кнопку или отвечает Reply), храним
// связку (заявка, кому отправлено, id сообщения) для каждого получателя.
pool.query(`
    CREATE TABLE IF NOT EXISTS game_request_deliveries (
        request_id BIGINT NOT NULL REFERENCES game_requests(id) ON DELETE CASCADE,
        chat_id    BIGINT NOT NULL,
        message_id BIGINT NOT NULL,
        PRIMARY KEY (request_id, chat_id)
    );
`).catch(err => console.error('❌ Ошибка создания таблицы game_request_deliveries:', err.message));

pool.query(`
    CREATE TABLE IF NOT EXISTS support_ticket_deliveries (
        request_id BIGINT NOT NULL REFERENCES support_requests(id) ON DELETE CASCADE,
        chat_id    BIGINT NOT NULL,
        message_id BIGINT NOT NULL,
        PRIMARY KEY (request_id, chat_id)
    );
`).catch(err => console.error('❌ Ошибка создания таблицы support_ticket_deliveries:', err.message));

// ============================================================
// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// ============================================================

function slugify(text) {
    const translit = {
        'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'i',
        'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f',
        'х':'h','ц':'c','ч':'ch','ш':'sh','щ':'sch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya',
        'А':'a','Б':'b','В':'v','Г':'g','Д':'d','Е':'e','Ё':'e','Ж':'zh','З':'z','И':'i','Й':'i',
        'К':'k','Л':'l','М':'m','Н':'n','О':'o','П':'p','Р':'r','С':'s','Т':'t','У':'u','Ф':'f',
        'Х':'h','Ц':'c','Ч':'ch','Ш':'sh','Щ':'sch','Ъ':'','Ы':'y','Ь':'','Э':'e','Ю':'yu','Я':'ya'
    };
    return text
        .toLowerCase()
        .split('')
        .map(ch => translit[ch] !== undefined ? translit[ch] : ch)
        .join('')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'game';
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function formatDate(isoDate) {
    if (!isoDate) return '';
    const months = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
    const [y, m, d] = isoDate.split('-').map(Number);
    if (!y || !m || !d) return isoDate;
    return `${d} ${months[m - 1]} ${y}`;
}

// ============================================================
// ГЕНЕРАЦИЯ СТРАНИЦЫ ИГРЫ
// ============================================================

function generateGamePage(game, media) {
    const coverUrl = media.coverUrl || '';
    const videoUrl = media.videoUrl || '';
    const installerUrl = media.installerUrl || '#';
    const onlineFixUrl = media.onlineFixUrl || '#';

    let screenshotsHtml = '';
    if (media.screenshotUrls && media.screenshotUrls.length > 0) {
        media.screenshotUrls.forEach((url, i) => {
            screenshotsHtml += `<img src="${url}" alt="Screen ${i+1}" style="width:300px;height:150px;object-fit:cover;border-radius:6px;">`;
        });
    } else {
        screenshotsHtml = `
            <img src="https://via.placeholder.com/300x150/2a1a3a/ffffff?text=Screen+1" alt="">
            <img src="https://via.placeholder.com/300x150/2a1a3a/ffffff?text=Screen+2" alt="">
            <img src="https://via.placeholder.com/300x150/2a1a3a/ffffff?text=Screen+3" alt="">
        `;
    }

    const pageTitle = `${game.title} | FixOn`;
    const pageDescription = (game.description || '').substring(0, 160);

    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(pageTitle)}</title>
<meta name="description" content="${escapeHtml(pageDescription)}">
<meta property="og:title" content="${escapeHtml(game.title)}">
<meta property="og:description" content="${escapeHtml(pageDescription)}">
<meta property="og:image" content="${escapeHtml(coverUrl)}">
<meta property="og:type" content="website">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tektur:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<link rel="stylesheet" href="css/global/reset.css">
<link rel="stylesheet" href="css/global/variables.css">
<link rel="stylesheet" href="css/global/typography.css">
<link rel="stylesheet" href="css/global/layout.css">
<link rel="stylesheet" href="css/global/components.css">
<link rel="stylesheet" href="css/pages/game.css">
</head>
<body>
<header>
<div class="container header-inner">
<a href="index.html" class="logo">
<svg viewBox="0 0 24 24" fill="none"><rect x="2" y="6" width="20" height="12" rx="2" fill="#8b3cf2"/><rect x="5" y="9" width="2" height="2" fill="#0a0816"/><rect x="8" y="9" width="2" height="2" fill="#0a0816"/><rect x="11" y="9" width="2" height="2" fill="#0a0816"/><rect x="14" y="9" width="2" height="2" fill="#0a0816"/><rect x="17" y="9" width="2" height="2" fill="#0a0816"/><rect x="6" y="13" width="12" height="2" fill="#0a0816"/></svg>
FixOn
</a>
<div class="search-wrapper">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
<input type="text" placeholder="Поиск игр...">
</div>
<nav class="header-nav">
<a href="store.html">Игры</a>
<a href="lib.html">Библиотека</a>
<a href="instruction.html">Инструкции</a>
</nav>
<div class="header-actions">
<a href="sing_in.html" class="btn-signin">
<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
Войти
</a>
</div>
</div>
</header>

<main class="container">
<div class="game-breadcrumbs">
<a href="store.html">Главная</a> <span>/</span>
<a href="store.html">Игры</a> <span>/</span>
<span>${escapeHtml(game.title)}</span>
</div>

<section class="game-hero">
<div class="game-media">
<div class="game-main-image">
${videoUrl ? `<video src="${videoUrl}" controls style="width:100%;height:100%;object-fit:cover;"></video>` : `<img src="${coverUrl}" alt="${escapeHtml(game.title)} Banner">`}
</div>
<div class="game-thumbnails">
${screenshotsHtml}
</div>
</div>
<div class="game-info">
<div class="game-info-top">
<h1 class="game-title">${escapeHtml(game.title.toUpperCase())}</h1>
<div class="game-rating" id="game-rating">
★★★★★ <span>0.0 / 5.0 (0)</span>
</div>
<div class="game-actions">
<a href="${installerUrl}" class="btn-download">Скачать</a>
<button class="btn-library" id="btn-library" data-slug="${escapeHtml(game.slug)}">В библиотеку</button>
</div>
<div class="game-meta">
<div><strong>Дата выхода:</strong> ${escapeHtml(formatDate(game.date))}</div>
<div><strong>Жанр:</strong> ${escapeHtml(game.genre)}</div>
<div><strong>Разработчик:</strong> ${escapeHtml(game.developer)}</div>
<div><strong>Платформа:</strong> ${escapeHtml(game.platform)}</div>
<div><strong>Язык:</strong> ${escapeHtml(game.language)}</div>
</div>
</div>
<div class="game-requirements">
<h4>Системные требования (Минимальные)</h4>
<div class="req-row"><span>Операционная система</span> <span>${escapeHtml(game.reqOs || 'Не указано')}</span></div>
<div class="req-row"><span>Процессор</span> <span>${escapeHtml(game.reqCpu || 'Не указано')}</span></div>
<div class="req-row"><span>Оперативная память</span> <span>${escapeHtml(game.reqRam || 'Не указано')}</span></div>
<div class="req-row"><span>Видеокарта</span> <span>${escapeHtml(game.reqGpu || 'Не указано')}</span></div>
<div class="req-row"><span>Место на диске</span> <span>${escapeHtml(game.reqDisk || 'Не указано')}</span></div>
</div>
</div>
</section>

<section class="game-content">
<div class="game-description">
${escapeHtml(game.description)}
</div>

<div class="guide-section">
<h2>Установка:</h2>
<div class="guide-step">
<ul>
<li><strong>1.</strong> Установите игру</li>
<li style="margin-top: 6px; display: block;">
<a href="${installerUrl}" class="guide-btn-placeholder">Скачать</a>
</li>
<li style="margin-top: 10px;"><strong>2.</strong> Установите онлайн фикс</li>
<li style="margin-top: 6px; display: block;">
<a href="${onlineFixUrl}" class="guide-btn-placeholder secondary">Скачать</a>
</li>
</ul>
</div>
</div>

<div class="guide-card">
<h3>Игра по сети:</h3>
<div class="guide-step">
<h4 style="font-size:1rem; margin-bottom:0.5rem; color:#fff;">Создать сервер:</h4>
<ul>
<li>${escapeHtml(game.netCreate || 'Информация появится позже.')}</li>
</ul>
</div>
<div class="guide-step" style="margin-top:1.5rem;">
<h4 style="font-size:1rem; margin-bottom:0.5rem; color:#fff;">Подключиться к серверу:</h4>
<ul>
<li>${escapeHtml(game.netJoin || 'Информация появится позже.')}</li>
</ul>
</div>
</div>

<div class="warning-box">
⚠️ После знакомства с игрой ОБЯЗАТЕЛЬНО КУПИТЕ её у правообладателя!
</div>
</section>

<section class="reviews-section" id="reviews-section" data-game-slug="${escapeHtml(game.slug)}">
<div class="reviews-header">
<h2>Отзывы <span id="reviews-count-label"></span></h2>
<button class="btn-write-review" id="btn-write-review">Написать отзыв</button>
</div>
<div class="reviews-disclaimer">
Просим вас писать отзывы, в которых найдёте решение вашей проблемы.<br>
Если у вас проблема - пишите в <a href="${BOT_SUPPORT_LINK}" target="_blank" rel="noopener">Тех. Поддержку!</a>
</div>
<div id="reviews-list"><div class="reviews-loading">Загрузка отзывов...</div></div>
</section>

<!-- Модалка написания отзыва -->
<div class="review-modal-overlay" id="review-modal-overlay">
<div class="review-modal">
<button class="review-modal-close" id="review-modal-close">&times;</button>
<h3>Написать отзыв</h3>
<form id="review-form">
<div class="review-form-row">
<label>Оценка</label>
<div class="review-stars-input" id="review-stars-input">
<span data-value="1">★</span><span data-value="2">★</span><span data-value="3">★</span><span data-value="4">★</span><span data-value="5">★</span>
</div>
<input type="hidden" id="review-rating-value" value="0">
</div>
<div class="review-form-row">
<label for="review-text">Текст отзыва</label>
<textarea id="review-text" maxlength="3000" rows="5" placeholder="Поделитесь впечатлениями об игре или фиксе..." required></textarea>
</div>
<div class="review-form-error" id="review-form-error"></div>
<button type="submit" class="btn-write-review" id="review-submit-btn">Отправить</button>
</form>
</div>
</div>
</main>

<footer class="footer">
<div class="container footer-container">
<div class="footer-divider"></div>
<div class="footer-content">
<div class="footer-col branding">
<div class="footer-logo">
<svg viewBox="0 0 24 24" fill="none" style="width:24px; height:24px; margin-right:8px;"><rect x="2" y="6" width="20" height="12" rx="2" fill="#8b3cf2"/><rect x="5" y="9" width="2" height="2" fill="#0a0816"/><rect x="8" y="9" width="2" height="2" fill="#0a0816"/><rect x="11" y="9" width="2" height="2" fill="#0a0816"/><rect x="14" y="9" width="2" height="2" fill="#0a0816"/><rect x="17" y="9" width="2" height="2" fill="#0a0816"/><rect x="6" y="13" width="12" height="2" fill="#0a0816"/></svg>
FixOn
</div>
<p class="footer-slogan">Играй с друзьями<br>без границ</p>
</div>
<div class="footer-col">
<h4>Команда</h4>
<ul>
<li><a href="index.html#whoweare">О нас</a></li>
<li><a href="https://t.me/FixOnGame">Telegram</a></li>
<li><a href="https://discord.gg/fbpxHDyUVf">Discord</a></li>
</ul>
</div>
<div class="footer-col">
<h4>Помощь</h4>
<ul>
<li><a href="konfident.html">Политика<br>конфиденциальности</a></li>
<li><a href="disclaimer_of_liability.html">Отказ от<br>ответственности</a></li>
<li><a href="owner.html">Правообладателям</a></li>
</ul>
</div>
<div class="footer-col">
<h4>Ресурсы</h4>
<ul>
<li><a href="#">Реклама</a></li>
</ul>
</div>
</div>
<div class="footer-bottom">
<p>&copy; 2026 FixOn. Использование материалов сайта без разрешения запрещено.</p>
</div>
</div>
</footer>

<script src="js/global/header.js"></script>
<script src="js/global/modal.js"></script>
<script src="js/global/footer.js"></script>
<script src="js/global/reviews.js"></script>
<script src="js/pages/game.js"></script>
</body>
</html>
`;
}

// ============================================================
// ГЕНЕРАЦИЯ STORE.HTML (каталог)
// ============================================================

function generateStorePage(games) {
    games = games || [];

    // === "Популярное": игры с рейтингом выше 4.2, по убыванию рейтинга ===
    const popularGames = games
        .filter(g => parseFloat(g.rating_avg) > 4.2)
        .sort((a, b) => parseFloat(b.rating_avg) - parseFloat(a.rating_avg));

    let popularHtml = '';
    if (popularGames.length === 0) {
        popularHtml = '<p style="opacity:.7;">Пока нет игр с рейтингом выше 4.2 — станьте первым, кто оставит отзыв!</p>';
    } else {
        popularGames.forEach(game => {
            const coverUrl = game.cover_path || 'https://via.placeholder.com/300x200/2a1a3a/ffffff?text=' + encodeURIComponent(game.title);
            popularHtml += `
                <a href="${game.slug}.html" class="game-card-sm">
                    <img src="${coverUrl}" alt="${escapeHtml(game.title)}">
                    <div class="info"><h4>${escapeHtml(game.title)}</h4></div>
                </a>
            `;
        });
    }

    return `<!DOCTYPE html>
<html lang="ru">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>FixOn | Магазин игр</title>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Tektur:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="css/global/reset.css">
    <link rel="stylesheet" href="css/global/variables.css">
    <link rel="stylesheet" href="css/global/typography.css">
    <link rel="stylesheet" href="css/global/layout.css">
    <link rel="stylesheet" href="css/global/components.css">
    <link rel="stylesheet" href="css/pages/store.css">
</head>
<body>
    <header>
        <div class="container header-inner">
            <a href="index.html" class="logo">
                <svg viewBox="0 0 24 24" fill="none"><rect x="2" y="6" width="20" height="12" rx="2" fill="#8b3cf2"/><rect x="5" y="9" width="2" height="2" fill="#0a0816"/><rect x="8" y="9" width="2" height="2" fill="#0a0816"/><rect x="11" y="9" width="2" height="2" fill="#0a0816"/><rect x="14" y="9" width="2" height="2" fill="#0a0816"/><rect x="17" y="9" width="2" height="2" fill="#0a0816"/><rect x="6" y="13" width="12" height="2" fill="#0a0816"/></svg>
                FixOn
            </a>

            <div class="search-wrapper">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
                <input type="text" placeholder="Поиск игр...">
            </div>

            <nav class="header-nav">
                <a href="store.html">Игры</a>
                <a href="lib.html">Библиотека</a>
                <a href="instruction.html">Инструкции</a>
            </nav>

            <div class="header-actions">
                <a href="sing_in.html" class="btn-signin">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                    Войти
                </a>
            </div>
        </div>
    </header>

    <section class="hero-store">
        <div class="container">
            <h1>Новинки на FixOn</h1>
            <div class="hero-grid">
                <div class="hero-banner">
                    <img src="img/image 8.png" alt="Escape The Backrooms" style="object-position: top;">
                    <div class="hero-banner-content">
                        <h2>ESCAPE THE<br>BACKROOMS</h2>
                        <p>Исследуйте бесконечные уровни, избегайте опасных существ и найдите выход из кошмарных комнат в этом напряженном хорроре.</p>
                        <a href="#" class="btn-play">Играть</a>
                    </div>
                </div>

                <!-- Боковая панель -->
                <div class="hero-sidebar">
                    <a href="#" class="hero-sidebar-card">
                        <img src="img/image 26.png" alt="Euro Truck">
                        <div>
                            <h4>Euro Truck Simulator 2</h4>
                            <span>Симулятор</span>
                        </div>
                    </a>
                    <a href="#" class="hero-sidebar-card">
                        <img src="img/image 22.png" alt="Peak">
                        <div>
                            <h4>Peak</h4>
                            <span>Приключения</span>
                        </div>
                    </a>
                    <a href="#" class="hero-sidebar-card">
                        <img src="img/image 27.png" alt="Escape">
                        <div>
                            <h4>Escape the Backrooms</h4>
                            <span>Хоррор</span>
                        </div>
                    </a>
                </div>
            </div>
        </div>
    </section>

    <section class="section-carousel">
        <div class="container">
            <h2 class="section-title">Популярное</h2>
            <div class="carousel-track">
                ${popularHtml}
            </div>
        </div>
    </section>

    <section class="section-carousel reveal reveal-delay-2">
        <div class="container">
            <h2 class="section-title">Недавно обновлено</h2>
            <div class="carousel-track">
                <div class="game-card-sm"><img src="img/image 22.png" alt=""><div class="info"><h4>PEAK</h4></div></div>
                <div class="game-card-sm"><img src="img/image 27.png" alt=""><div class="info"><h4>Escape the Backrooms</h4></div></div>
                <div class="game-card-sm"><img src="img/image 26.png" alt=""><div class="info"><h4>Euro Truck Simulator 2</h4></div></div>
                <div class="game-card-sm"><img src="img/image 25.png" alt=""><div class="info"><h4>R.E.P.O.</h4></div></div>
                <div class="game-card-sm"><img src="img/image 24.png" alt=""><div class="info"><h4>Dying Light</h4></div></div>
                <div class="game-card-sm"><img src="img/image 23.png" alt=""><div class="info"><h4>Sons of the Forest</h4></div></div>
            </div>
        </div>
    </section>

    <section class="categories-grid-section reveal reveal-delay-3">
        <div class="container">
            <div class="categories-grid">

                <div class="category-col">
                    <h3>Экшены</h3>
                    <ul>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                    </ul>
                </div>

                <div class="category-col">
                    <h3>Хорроры</h3>
                    <ul>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                    </ul>
                </div>

                <div class="category-col">
                    <h3>Стратегии</h3>
                    <ul>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                    </ul>
                </div>

                <div class="category-col">
                    <h3>Гонки</h3>
                    <ul>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                    </ul>
                </div>

                <div class="category-col">
                    <h3>Приключения</h3>
                    <ul>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                    </ul>
                </div>

                <div class="category-col">
                    <h3>Инди</h3>
                    <ul>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                        <li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li>
                    </ul>
                </div>

                <!-- пожже -->
                <div class="category-col"><h3>Симуляторы</h3><ul><li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li></ul></div>
                <div class="category-col"><h3>Шутеры</h3><ul><li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li></ul></div>
                <div class="category-col"><h3>Драки</h3><ul><li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li></ul></div>
                <div class="category-col"><h3>Ролевые игры</h3><ul><li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li></ul></div>
                <div class="category-col"><h3>Спортивные</h3><ul><li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li></ul></div>
                <div class="category-col"><h3>Казуальные</h3><ul><li><a href="#"><img src="img/image 25.png" alt="">REPO<span class="game-count">5</span></a></li></ul></div>

            </div>
        </div>
    </section>

    <section class="cta-section reveal">
        <div class="container cta-container">
            <div class="cta-box">
                <h2>Подпишись на новости</h2>
                <p>Следи за анонсами и развитием проекта в нашем телеграмм канале</p>
                <a href="https://t.me/FixOnGame" class="cta-btn">Подписаться</a>
            </div>
        </div>
    </section>

    <footer class="footer reveal">
        <div class="container footer-container">
            <div class="footer-divider"></div>

            <div class="footer-content">
                <div class="footer-col branding">
                    <div class="footer-logo">
                        <svg viewBox="0 0 24 24" fill="none" style="width:24px; height:24px; margin-right:8px;"><rect x="2" y="6" width="20" height="12" rx="2" fill="#8b3cf2"/><rect x="5" y="9" width="2" height="2" fill="#0a0816"/><rect x="8" y="9" width="2" height="2" fill="#0a0816"/><rect x="11" y="9" width="2" height="2" fill="#0a0816"/><rect x="14" y="9" width="2" height="2" fill="#0a0816"/><rect x="17" y="9" width="2" height="2" fill="#0a0816"/><rect x="6" y="13" width="12" height="2" fill="#0a0816"/></svg>
                        FixOn
                    </div>
                    <p class="footer-slogan">Играй с друзьями<br>без границ</p>
                </div>

                <div class="footer-col">
                    <h4>Команда</h4>
                    <ul>
                        <li><a href="index.html#whoweare">О нас</a></li>
                        <li><a href="https://t.me/FixOnGame">Telegram</a></li>
                        <li><a href="https://discord.gg/fbpxHDyUVf">Discord</a></li>
                    </ul>
                </div>

                <div class="footer-col">
                    <h4>Помощь</h4>
                    <ul>
                        <li><a href="konfident.html">Политика<br>конфиденциальности</a></li>
                        <li><a href="disclaimer_of_liability.html">Отказ от<br>ответственности</a></li>
                        <li><a href="owner.html">Правообладателям</a></li>
                    </ul>
                </div>

                <div class="footer-col">
                    <h4>Ресурсы</h4>
                    <ul>
                        <li><a href="#">Реклама</a></li>
                    </ul>
                </div>
            </div>

            <div class="footer-bottom">
                <p>&copy; 2026 FixOn. Использование материалов сайта без разрешения запрещено.</p>
            </div>
        </div>
    </footer>

    <script src="js/global/header.js"></script>
    <script src="js/global/modal.js"></script>
    <script src="js/global/footer.js"></script>
    <script src="js/pages/store.js"></script>
</body>
</html>`;
}

// Достаёт из БД все опубликованные игры (включая рейтинг) и перегенерирует store.html.
// Вызывается при добавлении игры, удалении игры и сохранении отзыва (т.к. отзыв меняет рейтинг).
async function regenerateStorePage() {
    const allGames = await pool.query(`
        SELECT g.id, g.slug, g.title, g.description, g.release_date as date,
               g.rating_avg, g.rating_count,
               gm.file_path as cover_path, gn.name as genre
        FROM games g
        LEFT JOIN game_genres gg ON g.id = gg.game_id
        LEFT JOIN genres gn ON gn.id = gg.genre_id
        LEFT JOIN game_media gm ON gm.game_id = g.id AND gm.is_cover = true AND gm.media_type = 'image'
        WHERE g.status = 'published'
        ORDER BY g.created_at DESC
    `);

    const storeHtml = generateStorePage(allGames.rows);
    fs.writeFileSync(path.join(PROJECT_ROOT, 'store.html'), storeHtml, 'utf8');
}

// ============================================================
// API: РЕГИСТРАЦИЯ
// ============================================================

app.post('/api/register', async (req, res) => {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
        return res.status(400).json({ error: 'Заполните все поля!' });
    }

    try {
        const checkUser = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
        if (checkUser.rows.length > 0) {
            return res.status(409).json({ error: 'Этот email уже занят!' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const result = await pool.query(
            `INSERT INTO users (username, email, password_hash, role_id, is_email_verified) 
             VALUES ($1, $2, $3, $4, $5) 
             RETURNING id, username, email, created_at`,
            [username, email, hashedPassword, 1, false]
        );

        const userId = result.rows[0].id;

        // Создаём токен и отправляем письмо с подтверждением
        try {
            const token = await createVerificationToken(userId, 'email_verify', 24 * 60 * 60 * 1000); // 24 часа
            const link = `${SITE_URL}/verify-email.html?token=${token}`;
            await sendMail({
                to: email,
                subject: 'Подтверди свой email на FixOn',
                html: `
                    <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;background:#08080c;color:#e8e8ed;padding:2rem;border-radius:12px;border:1px solid rgba(255,255,255,0.06);">
                        <h2 style="color:#a855f7;margin-bottom:1rem;">Добро пожаловать на FixOn, ${username}!</h2>
                        <p style="margin-bottom:1.5rem;color:#a0a0b0;">Нажми кнопку ниже, чтобы подтвердить адрес электронной почты. Ссылка действует <strong style="color:#e8e8ed;">24 часа</strong>.</p>
                        <a href="${link}" style="display:inline-block;background:linear-gradient(135deg,#a855f7,#06b6d4);color:#fff;padding:0.9rem 2rem;border-radius:10px;text-decoration:none;font-weight:700;">Подтвердить email</a>
                        <p style="margin-top:1.5rem;font-size:0.8rem;color:#666;">Если кнопка не работает, скопируй ссылку:<br><span style="color:#a855f7;">${link}</span></p>
                        <p style="margin-top:1rem;font-size:0.75rem;color:#555;">Если ты не регистрировался на FixOn — просто проигнорируй это письмо.</p>
                    </div>`
            });
        } catch (mailErr) {
            console.error('⚠️ Не удалось отправить письмо верификации:', mailErr.message);
            // Регистрацию не откатываем — юзер создан, письмо можно переотправить
        }

        res.status(201).json({
            message: 'Регистрация успешна! Проверь почту для подтверждения email.',
            user: result.rows[0],
            emailSent: MAIL_ENABLED
        });
    } catch (error) {
        console.error('Ошибка регистрации:', error);
        res.status(500).json({ error: 'Ошибка сервера при регистрации.' });
    }
});

// ============================================================
// API: ВХОД
// ============================================================

app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    console.log('📥 Запрос на вход:', email);

    if (!email || !password) {
        return res.status(400).json({ error: 'Заполните все поля!' });
    }

    try {
        const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'Неверная почта или пароль.' });
        }

        const user = result.rows[0];
        const match = await bcrypt.compare(password, user.password_hash);
        
        if (!match) {
            return res.status(401).json({ error: 'Неверная почта или пароль.' });
        }

        // Получаем роль пользователя
        const roleResult = await pool.query(
            'SELECT ro.code FROM roles ro WHERE ro.id = $1',
            [user.role_id]
        );
        const roleCode = roleResult.rows.length > 0 ? roleResult.rows[0].code : 'user';

        req.session.user = {
            id: user.id,
            username: user.username,
            email: user.email,
            role: roleCode
        };

        console.log('👤 Пользователь сохранен в сессию:', req.session.user);
        console.log('🆔 Session ID:', req.sessionID);

        res.json({ 
            message: 'Вход выполнен успешно!', 
            user: req.session.user 
        });

    } catch (error) {
        console.error('Ошибка входа:', error);
        res.status(500).json({ error: 'Ошибка сервера при входе.' });
    }
});

// ============================================================
// API: ПРОВЕРКА СТАТУСА
// ============================================================

app.get('/api/me', (req, res) => {
    console.log('🔍 Проверка сессии:');
    console.log('  Session ID:', req.sessionID);
    console.log('  Session user:', req.session.user);
    
    if (req.session.user) {
        res.json({ loggedIn: true, user: req.session.user });
    } else {
        res.json({ loggedIn: false });
    }
});

// ============================================================
// API: ВЫХОД
// ============================================================

app.post('/api/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            return res.status(500).json({ error: 'Ошибка выхода' });
        }
        res.json({ message: 'Выход выполнен' });
    });
});

// Мидлвара: пропускает дальше только авторизованных пользователей
function requireAuth(req, res, next) {
    if (!req.session.user) {
        return res.status(401).json({ error: 'Нужно войти в аккаунт.' });
    }
    next();
}

// Только для администраторов
function requireAdmin(req, res, next) {
    if (!req.session.user) {
        return res.status(401).json({ error: 'Нужно войти в аккаунт.' });
    }
    if (req.session.user.role !== 'admin') {
        return res.status(403).json({ error: 'Доступ запрещён. Требуются права администратора.' });
    }
    next();
}

// Проверка доступа к админ-панели (вызывается из admin.html)
app.get('/api/admin/check', (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({ allowed: false, reason: 'not_logged_in' });
    }
    if (req.session.user.role !== 'admin') {
        return res.status(403).json({ allowed: false, reason: 'not_admin' });
    }
    res.json({ allowed: true, user: req.session.user });
});

// ============================================================
// API: ОТЗЫВЫ (game.html, блок "Отзывы")
// Писать отзывы могут только авторизованные пользователи,
// один отзыв на игру от одного пользователя (обновляется при повторной отправке).
// ============================================================

app.get('/api/games/:slug/reviews', async (req, res) => {
    const { slug } = req.params;

    try {
        const gameResult = await pool.query('SELECT id, rating_avg, rating_count FROM games WHERE slug = $1', [slug]);
        if (gameResult.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Игра не найдена.' });
        }
        const game = gameResult.rows[0];

        const reviewsResult = await pool.query(
            `SELECT r.id, r.rating, r.text, r.created_at, u.username, u.id AS user_id
             FROM reviews r
             JOIN users u ON u.id = r.user_id
             WHERE r.game_id = $1 AND r.status = 'published'
             ORDER BY r.created_at DESC`,
            [game.id]
        );

        const myReview = req.session.user
            ? reviewsResult.rows.find(r => r.user_id === req.session.user.id) || null
            : null;

        res.json({
            success: true,
            ratingAvg: Number(game.rating_avg) || 0,
            ratingCount: game.rating_count || 0,
            myReviewId: myReview ? myReview.id : null,
            reviews: reviewsResult.rows
        });
    } catch (error) {
        console.error('Ошибка получения отзывов:', error);
        res.status(500).json({ success: false, error: 'Ошибка сервера при получении отзывов.' });
    }
});

app.post('/api/games/:slug/reviews', requireAuth, async (req, res) => {
    const { slug } = req.params;
    const { rating, text } = req.body;
    const ratingNum = parseInt(rating, 10);

    if (!ratingNum || ratingNum < 1 || ratingNum > 5) {
        return res.status(400).json({ success: false, error: 'Оценка должна быть от 1 до 5.' });
    }
    if (!text || !text.trim()) {
        return res.status(400).json({ success: false, error: 'Текст отзыва не может быть пустым.' });
    }

    try {
        const gameResult = await pool.query('SELECT id FROM games WHERE slug = $1', [slug]);
        if (gameResult.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Игра не найдена.' });
        }
        const gameId = gameResult.rows[0].id;
        const userId = req.session.user.id;

        // Один отзыв на игру от пользователя: при повторной отправке — обновляем
        await pool.query(
            `INSERT INTO reviews (game_id, user_id, rating, text)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (game_id, user_id)
             DO UPDATE SET rating = EXCLUDED.rating, text = EXCLUDED.text, created_at = now()`,
            [gameId, userId, ratingNum, text.trim()]
        );

        // Пересчитываем средний рейтинг и количество отзывов игры
        const statsResult = await pool.query(
            `SELECT COALESCE(AVG(rating), 0) AS avg_rating, COUNT(*) AS cnt
             FROM reviews WHERE game_id = $1 AND status = 'published'`,
            [gameId]
        );
        await pool.query(
            'UPDATE games SET rating_avg = $1, rating_count = $2 WHERE id = $3',
            [statsResult.rows[0].avg_rating, statsResult.rows[0].cnt, gameId]
        );

        // store.html больше не перегенерируется автоматически — см. комментарий
        // у функции regenerateStorePage(). Рейтинг на самой странице игры
        // обновляется на клиенте через GET /api/games/:slug/reviews.

        res.status(201).json({
            success: true,
            ratingAvg: Number(statsResult.rows[0].avg_rating),
            ratingCount: Number(statsResult.rows[0].cnt)
        });
    } catch (error) {
        console.error('Ошибка сохранения отзыва:', error);
        res.status(500).json({ success: false, error: 'Ошибка сервера при сохранении отзыва.' });
    }
});

// Удалить отзыв — сам автор или модератор/админ
app.delete('/api/reviews/:id', requireAuth, async (req, res) => {
    try {
        const reviewId = req.params.id;

        const result = await pool.query('SELECT game_id, user_id FROM reviews WHERE id = $1', [reviewId]);
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Отзыв не найден' });
        }
        const review = result.rows[0];

        const isOwner = review.user_id === req.session.user.id;
        let isStaff = false;
        if (!isOwner) {
            const roleCheck = await pool.query(`
                SELECT ro.code FROM users u
                JOIN roles ro ON ro.id = u.role_id
                WHERE u.id = $1
            `, [req.session.user.id]);
            isStaff = roleCheck.rows.length > 0 && ['admin', 'moderator'].includes(roleCheck.rows[0].code);
        }

        if (!isOwner && !isStaff) {
            return res.status(403).json({ success: false, error: 'Недостаточно прав для удаления этого отзыва' });
        }

        await pool.query('DELETE FROM reviews WHERE id = $1', [reviewId]);

        const statsResult = await pool.query(
            `SELECT COALESCE(AVG(rating), 0) AS avg_rating, COUNT(*) AS cnt
             FROM reviews WHERE game_id = $1 AND status = 'published'`,
            [review.game_id]
        );
        await pool.query(
            'UPDATE games SET rating_avg = $1, rating_count = $2 WHERE id = $3',
            [statsResult.rows[0].avg_rating, statsResult.rows[0].cnt, review.game_id]
        );

        res.json({
            success: true,
            ratingAvg: Number(statsResult.rows[0].avg_rating),
            ratingCount: Number(statsResult.rows[0].cnt)
        });
    } catch (error) {
        console.error('Ошибка удаления отзыва:', error);
        res.status(500).json({ success: false, error: 'Ошибка сервера при удалении отзыва' });
    }
});

async function getUniqueSlug(baseSlug) {
    let slug = baseSlug;
    let counter = 2;
    while (true) {
        const existing = await pool.query('SELECT id FROM games WHERE slug = $1', [slug]);
        if (existing.rows.length === 0) return slug;
        slug = `${baseSlug}-${counter}`;
        counter++;
    }
}


app.post('/api/games', requireAdmin, upload.fields([
    { name: 'cover', maxCount: 1 },
    { name: 'screenshots', maxCount: 10 },
    { name: 'video', maxCount: 1 },
    { name: 'installer', maxCount: 1 },
    { name: 'online_fix', maxCount: 1 }
]), async (req, res) => {
    try {
        const { title, description, date, genre, developer, platform, language,
                reqOs, reqCpu, reqRam, reqGpu, reqDisk, netCreate, netJoin } = req.body;
        const files = req.files;

        console.log('📥 Получен запрос на добавление игры:', title);

        if (!title || !title.trim()) {
            return res.status(400).json({ success: false, error: 'Название игры обязательно' });
        }

        const baseSlug = slugify(title);
        const slug = await getUniqueSlug(baseSlug);
        const releaseDate = date && date.trim() ? date : null;

        // Сохраняем в БД
        const result = await pool.query(`
            INSERT INTO games (slug, title, description, release_date, status)
            VALUES ($1, $2, $3, $4, 'published')
            RETURNING id
        `, [slug, title, description, releaseDate]);
        const gameId = result.rows[0].id;

        // Жанр
        const genreResult = await pool.query(
            `INSERT INTO genres (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
            [genre]
        );
        await pool.query(
            'INSERT INTO game_genres (game_id, genre_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [gameId, genreResult.rows[0].id]
        );

        // Разработчик
        const devResult = await pool.query(
            `INSERT INTO developers (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
            [developer]
        );
        await pool.query(
            'UPDATE games SET developer_id = $1 WHERE id = $2',
            [devResult.rows[0].id, gameId]
        );

        // Системные требования
        await pool.query(`
            INSERT INTO game_system_requirements (game_id, os, cpu, ram, gpu, disk_space)
            VALUES ($1, $2, $3, $4, $5, $6)
        `, [gameId, reqOs, reqCpu, reqRam, reqGpu, reqDisk]);

        // Сетевая информация
        if (netCreate || netJoin) {
            await pool.query(`
                INSERT INTO game_network_info (game_id, create_server, join_server)
                VALUES ($1, $2, $3)
            `, [gameId, netCreate, netJoin]);
        }

        // === Сохраняем файлы на диск (теперь, когда slug уже точно известен) ===
        const mediaDir = path.join(PROJECT_ROOT, 'media', 'games', slug);
        const downloadsDir = path.join(PROJECT_ROOT, 'downloads', slug);

        const media = {
            coverUrl: '',
            videoUrl: '',
            installerUrl: '#',
            onlineFixUrl: '#',
            screenshotUrls: []
        };

        // Обложка
        if (files.cover) {
            const fileName = saveUploadedFile(files.cover[0], mediaDir, 'cover');
            const coverPath = `media/games/${slug}/${fileName}`;
            media.coverUrl = coverPath;
            await pool.query(`
                INSERT INTO game_media (game_id, media_type, file_path, file_size, mime_type, is_cover)
                VALUES ($1, 'image', $2, $3, $4, true)
            `, [gameId, coverPath, files.cover[0].size, files.cover[0].mimetype]);
        }

        // Скриншоты
        if (files.screenshots) {
            let order = 0;
            for (const file of files.screenshots) {
                const fileName = saveUploadedFile(file, mediaDir, `screenshot_${Date.now()}_${order}`);
                const filePath = `media/games/${slug}/${fileName}`;
                media.screenshotUrls.push(filePath);
                await pool.query(`
                    INSERT INTO game_media (game_id, media_type, file_path, file_size, mime_type, is_cover, sort_order)
                    VALUES ($1, 'image', $2, $3, $4, false, $5)
                `, [gameId, filePath, file.size, file.mimetype, order]);
                order++;
            }
        }

        // Видео
        if (files.video) {
            const fileName = saveUploadedFile(files.video[0], mediaDir, 'video');
            const videoPath = `media/games/${slug}/${fileName}`;
            media.videoUrl = videoPath;
            await pool.query(`
                INSERT INTO game_media (game_id, media_type, file_path, file_size, mime_type)
                VALUES ($1, 'video', $2, $3, $4)
            `, [gameId, videoPath, files.video[0].size, files.video[0].mimetype]);
        }

        // Файлы для скачивания
        if (files.installer) {
            const fileName = saveUploadedFile(files.installer[0], downloadsDir, 'installer');
            const installerPath = `downloads/${slug}/${fileName}`;
            media.installerUrl = installerPath;
            await pool.query(`
                INSERT INTO game_files (game_id, file_type, file_name, file_path, file_size, mime_type)
                VALUES ($1, 'installer', $2, $3, $4, $5)
            `, [gameId, files.installer[0].originalname, installerPath, files.installer[0].size, files.installer[0].mimetype]);
        }

        if (files.online_fix) {
            const fileName = saveUploadedFile(files.online_fix[0], downloadsDir, 'online_fix');
            const fixPath = `downloads/${slug}/${fileName}`;
            media.onlineFixUrl = fixPath;
            await pool.query(`
                INSERT INTO game_files (game_id, file_type, file_name, file_path, file_size, mime_type)
                VALUES ($1, 'online_fix', $2, $3, $4, $5)
            `, [gameId, files.online_fix[0].originalname, fixPath, files.online_fix[0].size, files.online_fix[0].mimetype]);
        }

        // Генерируем HTML страницу игры
        const gameData = {
            id: gameId,
            slug: slug,
            title: title,
            description: description,
            date: releaseDate,
            genre: genre,
            developer: developer,
            platform: platform,
            language: language,
            reqOs: reqOs,
            reqCpu: reqCpu,
            reqRam: reqRam,
            reqGpu: reqGpu,
            reqDisk: reqDisk,
            netCreate: netCreate,
            netJoin: netJoin
        };

        const gameHtml = generateGamePage(gameData, media);
        const gameFilePath = path.join(PROJECT_ROOT, `${slug}.html`);
        fs.writeFileSync(gameFilePath, gameHtml, 'utf8');
        console.log(`✅ Создана страница: ${slug}.html`);

        // store.html НЕ перегенерируется — он сделан вручную с дизайнерской вёрсткой.

        // Оповещаем подписчиков Telegram-бота о новой игре (не блокируем ответ клиенту)
        const coverAbsolutePath = media.coverUrl ? path.join(PROJECT_ROOT, media.coverUrl) : null;
        broadcastNewGame({ slug, title }, coverAbsolutePath)
            .catch(err => console.error('⚠️ broadcastNewGame упал:', err.message));

        res.json({
            success: true,
            message: 'Игра добавлена!',
            game: {
                id: gameId,
                slug: slug,
                title: title
            },
            files: {
                game: `${slug}.html`,
                store: 'store.html'
            }
        });

    } catch (error) {
        console.error('❌ Ошибка:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// ============================================================
// API: ПОЛУЧИТЬ ВСЕ ИГРЫ
// ============================================================

app.get('/api/games', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT g.id, g.slug, g.title, g.description, g.release_date as date,
                   g.rating_avg, g.rating_count,
                   gm.file_path as cover_path, gn.name as genre,
                   d.name as developer
            FROM games g
            LEFT JOIN game_genres gg ON g.id = gg.game_id
            LEFT JOIN genres gn ON gn.id = gg.genre_id
            LEFT JOIN game_media gm ON gm.game_id = g.id AND gm.is_cover = true AND gm.media_type = 'image'
            LEFT JOIN developers d ON d.id = g.developer_id
            WHERE g.status = 'published'
            ORDER BY g.created_at DESC
        `);
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================================
// API: ИГРЫ СГРУППИРОВАННЫЕ ПО ЖАНРАМ
// Возвращает { "Хоррор": [top5], "Экшен": [top5], ... }
// Каждая игра может появляться в нескольких жанрах.
// ============================================================
app.get('/api/games/by-genre', async (req, res) => {
    try {
        // Получаем все игры со всеми жанрами (может быть несколько строк на игру)
        const result = await pool.query(`
            SELECT g.id, g.slug, g.title, g.description,
                   g.release_date as date, g.created_at,
                   g.rating_avg, g.rating_count,
                   gm.file_path as cover_path,
                   gn.name as genre
            FROM games g
            JOIN game_genres gg ON gg.game_id = g.id
            JOIN genres gn ON gn.id = gg.genre_id
            LEFT JOIN game_media gm ON gm.game_id = g.id AND gm.is_cover = true AND gm.media_type = 'image'
            WHERE g.status = 'published'
            ORDER BY gn.name ASC, COALESCE(g.rating_avg, 0) DESC, g.created_at DESC
        `);

        // Группируем: { "Хоррор": [...], "Экшен": [...] }
        const grouped = {};
        const seen = {}; // genre -> Set of game ids (чтобы брать только топ-5 уникальных игр)

        for (const row of result.rows) {
            const genre = row.genre;
            if (!grouped[genre]) {
                grouped[genre] = [];
                seen[genre] = new Set();
            }
            if (seen[genre].size < 5 && !seen[genre].has(row.id)) {
                seen[genre].add(row.id);
                grouped[genre].push({
                    id: row.id,
                    slug: row.slug,
                    title: row.title,
                    cover_path: row.cover_path,
                    rating_avg: row.rating_avg,
                    rating_count: row.rating_count,
                });
            }
        }

        res.json({ success: true, genres: grouped });
    } catch (error) {
        console.error('Ошибка /api/games/by-genre:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// API: ПОСЛЕДНИЕ N ИГР (для hero-слайдера)
// ============================================================
app.get('/api/games/latest', async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 5, 10);
    try {
        const result = await pool.query(`
            SELECT g.id, g.slug, g.title, g.description,
                   g.rating_avg, g.rating_count,
                   gm.file_path as cover_path,
                   STRING_AGG(DISTINCT gn.name, ', ' ORDER BY gn.name) as genres
            FROM games g
            LEFT JOIN game_genres gg ON gg.game_id = g.id
            LEFT JOIN genres gn ON gn.id = gg.genre_id
            LEFT JOIN game_media gm ON gm.game_id = g.id AND gm.is_cover = true AND gm.media_type = 'image'
            WHERE g.status = 'published'
            GROUP BY g.id, g.slug, g.title, g.description, g.rating_avg, g.rating_count, gm.file_path
            ORDER BY g.created_at DESC
            LIMIT $1
        `, [limit]);
        res.json({ success: true, games: result.rows });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Игры с рейтингом > 4.2, отсортированные по рейтингу — для секции "Популярное"
app.get('/api/games/popular', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT g.slug, g.title, g.rating_avg, g.rating_count,
                   gm.file_path as cover_path, gn.name as genre
            FROM games g
            LEFT JOIN game_genres gg ON g.id = gg.game_id
            LEFT JOIN genres gn ON gn.id = gg.genre_id
            LEFT JOIN game_media gm ON gm.game_id = g.id AND gm.is_cover = true AND gm.media_type = 'image'
            WHERE g.status = 'published' AND g.rating_avg > 4.2
            ORDER BY g.rating_avg DESC, g.rating_count DESC
            LIMIT 12
        `);
        res.json({ success: true, games: result.rows });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// API: УДАЛИТЬ ИГРУ
// ============================================================

app.delete('/api/games/:slug', requireAdmin, async (req, res) => {
    try {
        const slug = req.params.slug;

        // Защита от path traversal (slug используется как часть файлового пути)
        if (!/^[a-z0-9-]+$/.test(slug)) {
            return res.status(400).json({ success: false, error: 'Некорректный slug' });
        }

        const existing = await pool.query('SELECT id FROM games WHERE slug = $1', [slug]);
        if (existing.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Игра не найдена' });
        }

        // Удаляем файлы
        const gamePath = path.join(PROJECT_ROOT, `${slug}.html`);
        if (fs.existsSync(gamePath)) {
            fs.unlinkSync(gamePath);
        }
        
        const mediaPath = path.join(PROJECT_ROOT, 'media', 'games', slug);
        if (fs.existsSync(mediaPath)) {
            fs.rmSync(mediaPath, { recursive: true, force: true });
        }
        
        const downloadsPath = path.join(PROJECT_ROOT, 'downloads', slug);
        if (fs.existsSync(downloadsPath)) {
            fs.rmSync(downloadsPath, { recursive: true, force: true });
        }
        
        // Удаляем из БД
        await pool.query('DELETE FROM games WHERE slug = $1', [slug]);
        
        // store.html НЕ перегенерируется — он сделан вручную с дизайнерской вёрсткой.
        
        res.json({ success: true, message: 'Игра удалена' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================================
// API: ПРОФИЛЬ ПОЛЬЗОВАТЕЛЯ
// ============================================================

// GET /api/profile/:username — публичные данные профиля
app.get('/api/profile/:username', async (req, res) => {
    try {
        const { username } = req.params;
        const result = await pool.query(`
            SELECT u.id, u.username, u.avatar_path, u.bio, u.discord, u.steam,
                   u.is_email_verified, u.created_at,
                   ro.title AS role_title, ro.code AS role_code
            FROM users u
            JOIN roles ro ON ro.id = u.role_id
            WHERE u.username = $1 AND u.is_banned = FALSE
        `, [username]);

        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Пользователь не найден' });
        }
        const user = result.rows[0];

        // Отзывы пользователя
        const reviewsResult = await pool.query(`
            SELECT r.rating, r.text, r.created_at, g.title AS game_title, g.slug AS game_slug
            FROM reviews r
            JOIN games g ON g.id = r.game_id
            WHERE r.user_id = $1 AND r.status = 'published'
            ORDER BY r.created_at DESC
            LIMIT 10
        `, [user.id]);

        res.json({
            success: true,
            profile: {
                id: user.id,
                username: user.username,
                avatarPath: user.avatar_path,
                bio: user.bio,
                discord: user.discord,
                steam: user.steam,
                isEmailVerified: user.is_email_verified,
                createdAt: user.created_at,
                roleTitle: user.role_title,
                roleCode: user.role_code
            },
            reviews: reviewsResult.rows
        });
    } catch (error) {
        console.error('Ошибка профиля:', error);
        res.status(500).json({ success: false, error: 'Ошибка сервера' });
    }
});

// PUT /api/profile — обновить свой профиль (ник, bio, discord, steam)
app.put('/api/profile', requireAuth, async (req, res) => {
    try {
        const { username, bio, discord, steam } = req.body;
        const userId = req.session.user.id;

        if (username && username.trim()) {
            const newUsername = username.trim();
            if (newUsername.length < 3 || newUsername.length > 50) {
                return res.status(400).json({ success: false, error: 'Ник должен быть от 3 до 50 символов' });
            }
            if (!/^[a-zA-Z0-9_а-яёА-ЯЁ -]+$/.test(newUsername)) {
                return res.status(400).json({ success: false, error: 'Ник содержит недопустимые символы' });
            }
            // Проверяем уникальность
            const taken = await pool.query(
                'SELECT id FROM users WHERE username = $1 AND id != $2', [newUsername, userId]
            );
            if (taken.rows.length > 0) {
                return res.status(409).json({ success: false, error: 'Этот ник уже занят' });
            }
            req.session.user.username = newUsername;
        }

        await pool.query(`
            UPDATE users SET
                username  = COALESCE(NULLIF($1, ''), username),
                bio       = $2,
                discord   = $3,
                steam     = $4
            WHERE id = $5
        `, [username?.trim() || '', bio || null, discord?.trim() || null, steam?.trim() || null, userId]);

        // Обновляем сессию
        const updated = await pool.query(
            'SELECT id, username, email FROM users WHERE id = $1', [userId]
        );
        req.session.user = {
            id: updated.rows[0].id,
            username: updated.rows[0].username,
            email: updated.rows[0].email
        };

        res.json({ success: true, user: req.session.user });
    } catch (error) {
        console.error('Ошибка обновления профиля:', error);
        res.status(500).json({ success: false, error: 'Ошибка сервера' });
    }
});

// POST /api/profile/avatar — загрузить аватар
app.post('/api/profile/avatar', requireAuth, upload.single('avatar'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'Файл не загружен' });
        }
        if (!req.file.mimetype.startsWith('image/')) {
            return res.status(400).json({ success: false, error: 'Только изображения (JPG, PNG, WEBP)' });
        }

        const userId = req.session.user.id;
        const avatarDir = path.join(PROJECT_ROOT, 'media', 'avatars');
        fs.mkdirSync(avatarDir, { recursive: true });

        const ext = path.extname(req.file.originalname) || '.jpg';
        const fileName = `${userId}_${Date.now()}${ext}`;
        const filePath = path.join(avatarDir, fileName);
        fs.writeFileSync(filePath, req.file.buffer);

        const relativePath = `media/avatars/${fileName}`;

        // Удаляем старый аватар с диска если есть
        const old = await pool.query('SELECT avatar_path FROM users WHERE id = $1', [userId]);
        if (old.rows[0]?.avatar_path) {
            const oldPath = path.join(PROJECT_ROOT, old.rows[0].avatar_path);
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        }

        await pool.query('UPDATE users SET avatar_path = $1 WHERE id = $2', [relativePath, userId]);

        res.json({ success: true, avatarPath: relativePath });
    } catch (error) {
        console.error('Ошибка загрузки аватара:', error);
        res.status(500).json({ success: false, error: 'Ошибка сервера' });
    }
});

// ============================================================
// API: КОММЕНТАРИИ В ПРОФИЛЕ
// ============================================================

// GET /api/profile/:username/comments
app.get('/api/profile/:username/comments', async (req, res) => {
    try {
        const { username } = req.params;
        const profileUser = await pool.query('SELECT id FROM users WHERE username = $1', [username]);
        if (profileUser.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Пользователь не найден' });
        }
        const profileUserId = profileUser.rows[0].id;

        const comments = await pool.query(`
            SELECT pc.id, pc.text, pc.created_at,
                   u.id AS author_id, u.username AS author_username, u.avatar_path AS author_avatar
            FROM profile_comments pc
            JOIN users u ON u.id = pc.author_id
            WHERE pc.profile_user_id = $1
            ORDER BY pc.created_at DESC
        `, [profileUserId]);

        res.json({ success: true, comments: comments.rows, profileUserId });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Ошибка сервера' });
    }
});

// POST /api/profile/:username/comments
app.post('/api/profile/:username/comments', requireAuth, async (req, res) => {
    try {
        const { username } = req.params;
        const { text } = req.body;

        if (!text || !text.trim()) {
            return res.status(400).json({ success: false, error: 'Текст комментария не может быть пустым' });
        }
        if (text.length > 1000) {
            return res.status(400).json({ success: false, error: 'Комментарий слишком длинный (максимум 1000 символов)' });
        }

        const profileUser = await pool.query('SELECT id FROM users WHERE username = $1', [username]);
        if (profileUser.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Пользователь не найден' });
        }

        const comment = await pool.query(`
            INSERT INTO profile_comments (profile_user_id, author_id, text)
            VALUES ($1, $2, $3)
            RETURNING id, text, created_at
        `, [profileUser.rows[0].id, req.session.user.id, text.trim()]);

        res.status(201).json({
            success: true,
            comment: {
                ...comment.rows[0],
                author_id: req.session.user.id,
                author_username: req.session.user.username,
                author_avatar: null
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Ошибка сервера' });
    }
});

// DELETE /api/profile/:username/comments/:id — только владелец профиля
app.delete('/api/profile/:username/comments/:id', requireAuth, async (req, res) => {
    try {
        const { username, id } = req.params;

        // Владелец профиля — это текущий пользователь?
        if (req.session.user.username !== username) {
            // Разрешаем также автору удалить свой комментарий или модератору/админу
            const comment = await pool.query(
                'SELECT author_id FROM profile_comments WHERE id = $1', [id]
            );
            if (comment.rows.length === 0) {
                return res.status(404).json({ success: false, error: 'Комментарий не найден' });
            }
            const isOwnComment = comment.rows[0].author_id === req.session.user.id;
            if (!isOwnComment) {
                const roleCheck = await pool.query(
                    'SELECT ro.code FROM users u JOIN roles ro ON ro.id = u.role_id WHERE u.id = $1',
                    [req.session.user.id]
                );
                const isStaff = roleCheck.rows.length > 0 && ['admin', 'moderator'].includes(roleCheck.rows[0].code);
                if (!isStaff) {
                    return res.status(403).json({ success: false, error: 'Нет прав для удаления этого комментария' });
                }
            }
        }

        const result = await pool.query('DELETE FROM profile_comments WHERE id = $1 RETURNING id', [id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Комментарий не найден' });
        }

        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Ошибка сервера' });
    }
});

// ============================================================
// API: БИБЛИОТЕКА ПОЛЬЗОВАТЕЛЯ (lib.html)
// ============================================================

// Получить библиотеку текущего юзера
app.get('/api/library', requireAuth, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT g.id, g.slug, g.title, g.rating_avg, g.rating_count,
                   gm.file_path AS cover_path,
                   ul.added_at
            FROM user_library ul
            JOIN games g ON g.id = ul.game_id
            LEFT JOIN game_media gm ON gm.game_id = g.id AND gm.is_cover = true AND gm.media_type = 'image'
            WHERE ul.user_id = $1 AND g.status = 'published'
            ORDER BY ul.added_at DESC
        `, [req.session.user.id]);
        res.json({ success: true, games: result.rows });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Добавить игру в библиотеку
app.post('/api/library/:slug', requireAuth, async (req, res) => {
    try {
        const game = await pool.query('SELECT id FROM games WHERE slug = $1 AND status = $2', [req.params.slug, 'published']);
        if (game.rows.length === 0) return res.status(404).json({ success: false, error: 'Игра не найдена' });

        await pool.query(
            'INSERT INTO user_library (user_id, game_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [req.session.user.id, game.rows[0].id]
        );
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Удалить игру из библиотеки
app.delete('/api/library/:slug', requireAuth, async (req, res) => {
    try {
        const game = await pool.query('SELECT id FROM games WHERE slug = $1', [req.params.slug]);
        if (game.rows.length === 0) return res.status(404).json({ success: false, error: 'Игра не найдена' });

        await pool.query(
            'DELETE FROM user_library WHERE user_id = $1 AND game_id = $2',
            [req.session.user.id, game.rows[0].id]
        );
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Проверить есть ли игра в библиотеке (для кнопки на странице игры)
app.get('/api/library/check/:slug', requireAuth, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT 1 FROM user_library ul
            JOIN games g ON g.id = ul.game_id
            WHERE ul.user_id = $1 AND g.slug = $2
        `, [req.session.user.id, req.params.slug]);
        res.json({ success: true, inLibrary: result.rows.length > 0 });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// API: ВЕРИФИКАЦИЯ EMAIL И ВОССТАНОВЛЕНИЕ ПАРОЛЯ
// ============================================================

// GET /verify-email — обрабатывает переход по ссылке из письма
// Проверяет токен и помечает email как подтверждённый
app.get('/verify-email', async (req, res) => {
    const { token } = req.query;
    if (!token) return res.redirect('/verify-email.html?status=invalid');

    try {
        const userId = await consumeToken(token, 'email_verify');
        if (!userId) return res.redirect('/verify-email.html?status=invalid');

        await pool.query('UPDATE users SET is_email_verified = true WHERE id = $1', [userId]);

        // Если юзер сейчас залогинен — обновляем сессию
        if (req.session.user && req.session.user.id === userId) {
            req.session.user.emailVerified = true;
        }

        res.redirect('/verify-email.html?status=success');
    } catch (err) {
        console.error('Ошибка верификации email:', err);
        res.redirect('/verify-email.html?status=error');
    }
});

// POST /api/resend-verification — повторно отправить письмо подтверждения
app.post('/api/resend-verification', requireAuth, async (req, res) => {
    try {
        const userResult = await pool.query(
            'SELECT email, username, is_email_verified FROM users WHERE id = $1',
            [req.session.user.id]
        );
        const user = userResult.rows[0];

        if (user.is_email_verified) {
            return res.status(400).json({ success: false, error: 'Email уже подтверждён' });
        }

        const token = await createVerificationToken(req.session.user.id, 'email_verify', 24 * 60 * 60 * 1000);
        const link = `${SITE_URL}/verify-email.html?token=${token}`;

        await sendMail({
            to: user.email,
            subject: 'Подтверди свой email на FixOn',
            html: `
                <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;background:#08080c;color:#e8e8ed;padding:2rem;border-radius:12px;border:1px solid rgba(255,255,255,0.06);">
                    <h2 style="color:#a855f7;">Подтверждение email</h2>
                    <p style="color:#a0a0b0;">Нажми кнопку ниже для подтверждения адреса. Ссылка действует <strong style="color:#e8e8ed;">24 часа</strong>.</p>
                    <a href="${link}" style="display:inline-block;background:linear-gradient(135deg,#a855f7,#06b6d4);color:#fff;padding:0.9rem 2rem;border-radius:10px;text-decoration:none;font-weight:700;margin-top:1rem;">Подтвердить email</a>
                    <p style="margin-top:1.5rem;font-size:0.8rem;color:#666;">Если кнопка не работает: <span style="color:#a855f7;">${link}</span></p>
                </div>`
        });

        res.json({ success: true, message: 'Письмо отправлено. Проверь почту.' });
    } catch (err) {
        console.error('Ошибка повторной отправки верификации:', err);
        res.status(500).json({ success: false, error: 'Не удалось отправить письмо' });
    }
});

// POST /api/forgot-password — запросить сброс пароля
app.post('/api/forgot-password', async (req, res) => {
    const { email } = req.body;

    if (!email || !email.trim()) {
        return res.status(400).json({ success: false, error: 'Укажи email' });
    }

    // Всегда отвечаем одинаково — не раскрываем существование аккаунта
    res.json({ success: true, message: 'Если аккаунт с таким email существует, письмо со ссылкой для сброса пароля отправлено.' });

    try {
        const userResult = await pool.query(
            'SELECT id, username FROM users WHERE email = $1', [email.trim().toLowerCase()]
        );
        if (!userResult.rows.length) return;

        const { id, username } = userResult.rows[0];
        const token = await createVerificationToken(id, 'password_reset', 60 * 60 * 1000); // 1 час
        const link = `${SITE_URL}/reset-password.html?token=${token}`;

        await sendMail({
            to: email,
            subject: 'Сброс пароля на FixOn',
            html: `
                <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;background:#08080c;color:#e8e8ed;padding:2rem;border-radius:12px;border:1px solid rgba(255,255,255,0.06);">
                    <h2 style="color:#a855f7;">Сброс пароля</h2>
                    <p style="color:#a0a0b0;">Привет, <strong style="color:#e8e8ed;">${username}</strong>! Мы получили запрос на сброс пароля для твоего аккаунта.</p>
                    <p style="color:#a0a0b0;">Нажми кнопку ниже для создания нового пароля. Ссылка действует <strong style="color:#e8e8ed;">1 час</strong>.</p>
                    <a href="${link}" style="display:inline-block;background:linear-gradient(135deg,#a855f7,#06b6d4);color:#fff;padding:0.9rem 2rem;border-radius:10px;text-decoration:none;font-weight:700;margin-top:1rem;">Сбросить пароль</a>
                    <p style="margin-top:1.5rem;font-size:0.8rem;color:#666;">Если кнопка не работает: <span style="color:#a855f7;">${link}</span></p>
                    <p style="margin-top:1rem;font-size:0.75rem;color:#555;">Если ты не запрашивал сброс пароля — просто проигнорируй это письмо. Твой пароль останется прежним.</p>
                </div>`
        });
    } catch (err) {
        console.error('Ошибка запроса сброса пароля:', err);
    }
});

// POST /api/reset-password — применить новый пароль по токену
app.post('/api/reset-password', async (req, res) => {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
        return res.status(400).json({ success: false, error: 'Токен и новый пароль обязательны' });
    }
    if (newPassword.length < 6) {
        return res.status(400).json({ success: false, error: 'Пароль должен быть не менее 6 символов' });
    }

    try {
        const userId = await consumeToken(token, 'password_reset');
        if (!userId) {
            return res.status(400).json({ success: false, error: 'Ссылка недействительна или истекла. Запроси новую.' });
        }

        const hash = await bcrypt.hash(newPassword, 10);
        await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, userId]);

        // Завершаем все активные сессии этого пользователя (опционально — можно убрать)
        // Если используется pg session store — там можно удалить по user_id
        // Без session store — просто сбрасываем текущую сессию если она открыта
        if (req.session.user && req.session.user.id === userId) {
            req.session.destroy(() => {});
        }

        res.json({ success: true, message: 'Пароль успешно изменён. Теперь можешь войти.' });
    } catch (err) {
        console.error('Ошибка сброса пароля:', err);
        res.status(500).json({ success: false, error: 'Ошибка сервера при сбросе пароля' });
    }
});

// GET /api/check-reset-token — проверить валидность токена сброса (для страницы reset-password.html)
app.get('/api/check-reset-token', async (req, res) => {
    const { token } = req.query;
    if (!token) return res.json({ valid: false });

    try {
        const result = await pool.query(
            `SELECT id FROM user_verification_tokens
             WHERE token = $1 AND type = 'password_reset' AND used_at IS NULL AND expires_at > NOW()`,
            [token]
        );
        res.json({ valid: result.rows.length > 0 });
    } catch {
        res.json({ valid: false });
    }
});

// ============================================================
// API: ПРИВЯЗКА TELEGRAM К АККАУНТУ АДМИНА
// ============================================================

// Сгенерировать одноразовый код для привязки (показывается в admin.html)
app.post('/api/admin/telegram-link-code', requireAdmin, async (req, res) => {
    try {
        const token = crypto.randomBytes(4).toString('hex'); // 8 символов, легко ввести руками
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 минут

        await pool.query('DELETE FROM telegram_link_tokens WHERE user_id = $1', [req.session.user.id]);
        await pool.query(
            'INSERT INTO telegram_link_tokens (token, user_id, expires_at) VALUES ($1, $2, $3)',
            [token, req.session.user.id, expiresAt]
        );

        res.json({
            success: true,
            code: token,
            botDeepLink: `https://t.me/${BOT_USERNAME}?start=link_${token}`,
            expiresInMinutes: 10
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Текущий статус привязки — показать в admin.html "Telegram: @username ✅" или "не привязан"
app.get('/api/admin/telegram-status', requireAdmin, async (req, res) => {
    try {
        const result = await pool.query(
            'SELECT telegram_chat_id, telegram_username FROM users WHERE id = $1',
            [req.session.user.id]
        );
        const row = result.rows[0];
        res.json({
            success: true,
            linked: !!row.telegram_chat_id,
            telegramUsername: row.telegram_username
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Отвязать Telegram
app.delete('/api/admin/telegram-link', requireAdmin, async (req, res) => {
    try {
        await pool.query(
            'UPDATE users SET telegram_chat_id = NULL, telegram_username = NULL WHERE id = $1',
            [req.session.user.id]
        );
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// API: ЗАЯВКИ "ЗАПРОС НА ДОБАВЛЕНИЕ ИГРЫ" (request.html)
// Заявка уходит в Telegram-бота админам (ADMIN_CHAT_ID) с кнопками
// "Взять в работу" / "Отклонить" — их нажатие обрабатывает bot.js.
// Дополнительно доступно из веб-панели через GET/PATCH ниже.
// ============================================================

app.post('/api/game-requests', async (req, res) => {
    try {
        const { title, genre, releaseYear, link, comment, contact } = req.body;

        if (!title || !title.trim()) {
            return res.status(400).json({ success: false, error: 'Укажи название игры' });
        }

        const userId = req.session.user ? req.session.user.id : null;
        const year = releaseYear ? parseInt(releaseYear, 10) : null;

        const result = await pool.query(`
            INSERT INTO game_requests (user_id, title, genre, release_year, link, comment, contact)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING id, created_at
        `, [userId, title.trim(), genre || null, year, link || null, comment || null, contact || null]);

        const requestId = result.rows[0].id;

        // Рассылаем заявку ВСЕМ админам, привязавшим Telegram (состав — из БД, см. getAdminChatIds).
        // Каждому уходит своя копия сообщения с кнопками; message_id каждой копии сохраняем,
        // чтобы после клика можно было синхронно обновить остальные копии («уже обработано»).
        const admins = await getAdminChatIds();
        if (admins.length) {
            const lines = [
                `📬 <b>Новый запрос на добавление игры</b> #${requestId}`,
                ``,
                `🎮 <b>${escapeHtml(title.trim())}</b>`,
                genre ? `Жанр: ${escapeHtml(genre)}` : null,
                year ? `Год: ${year}` : null,
                link ? `Ссылка: ${escapeHtml(link)}` : null,
                comment ? `\nКомментарий: ${escapeHtml(comment)}` : null,
                contact ? `\nКонтакт: ${escapeHtml(contact)}` : null,
                userId ? `\n👤 Зарегистрированный пользователь (id ${userId})` : `\n👤 Гость (без аккаунта)`
            ].filter(Boolean).join('\n');

            const keyboard = {
                inline_keyboard: [[
                    { text: '✅ Взять в работу', callback_data: `gr_progress_${requestId}` },
                    { text: '❌ Отклонить', callback_data: `gr_reject_${requestId}` }
                ]]
            };

            for (const admin of admins) {
                const sent = await tgSendMessage(admin.chatId, lines, { reply_markup: keyboard });
                if (sent && sent.ok) {
                    await pool.query(
                        `INSERT INTO game_request_deliveries (request_id, chat_id, message_id)
                         VALUES ($1, $2, $3) ON CONFLICT (request_id, chat_id) DO NOTHING`,
                        [requestId, admin.chatId, sent.result.message_id]
                    );
                }
            }
        } else {
            console.warn('⚠️ Ни один админ не привязал Telegram (и ADMIN_CHAT_ID не задан) — заявка сохранена в БД, но никуда не отправлена. Привязать: admin.html → «Привязать Telegram».');
        }

        res.status(201).json({ success: true, message: 'Заявка отправлена! Мы её рассмотрим.', requestId });
    } catch (error) {
        console.error('Ошибка создания заявки на игру:', error);
        res.status(500).json({ success: false, error: 'Ошибка сервера при отправке заявки' });
    }
});

// Список заявок — для вкладки в админ-панели (запасной канал помимо бота)
app.get('/api/game-requests', requireAdmin, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT gr.*, u.username AS user_username, h.username AS handled_by_username
            FROM game_requests gr
            LEFT JOIN users u ON u.id = gr.user_id
            LEFT JOIN users h ON h.id = gr.handled_by
            ORDER BY gr.created_at DESC
            LIMIT 100
        `);
        res.json({ success: true, requests: result.rows });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Изменить статус заявки из веб-панели (то же самое, что кнопки в боте делают)
app.patch('/api/game-requests/:id', requireAdmin, async (req, res) => {
    try {
        const { status } = req.body;
        if (!['new', 'in_progress', 'approved', 'rejected'].includes(status)) {
            return res.status(400).json({ success: false, error: 'Недопустимый статус' });
        }
        const result = await pool.query(`
            UPDATE game_requests
            SET status = $1, handled_by = $2, handled_via = 'admin_panel', handled_at = now()
            WHERE id = $3
            RETURNING id
        `, [status, req.session.user.id, req.params.id]);

        if (!result.rows.length) {
            return res.status(404).json({ success: false, error: 'Заявка не найдена' });
        }
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// ОБРАБОТКА ОШИБОК (multer и прочие необработанные)
// ============================================================

app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({ success: false, error: 'Файл слишком большой (лимит 100 МБ)' });
        }
        return res.status(400).json({ success: false, error: 'Ошибка загрузки файла: ' + err.message });
    }
    if (err) {
        console.error('❌ Необработанная ошибка:', err);
        return res.status(500).json({ success: false, error: err.message || 'Внутренняя ошибка сервера' });
    }
    next();
});

// ============================================================
// ЗАПУСК СЕРВЕРА
// ============================================================

app.listen(3000, () => {
    console.log('🚀 Сервер запущен на http://localhost:3000');
    console.log('📁 Корень проекта:', PROJECT_ROOT);
});