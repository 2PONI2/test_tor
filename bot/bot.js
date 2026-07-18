// ============================================================
// FixOn Telegram-бот
// ============================================================
// Запуск: npm run bot   (или node bot/bot.js)
//
// Кто получает заявки и тикеты — определяется БД, а не .env:
// это все пользователи с role='admin', у которых заполнен
// users.telegram_chat_id (появляется после команды /link, см. ниже).
// ADMIN_CHAT_ID в .env — опциональный ДОПОЛНИТЕЛЬНЫЙ получатель
// (например, общий чат-канал), можно оставить пустым.
//
// Привязка Telegram к аккаунту админа:
//   1. Админ жмёт "Привязать Telegram" в admin.html → получает код.
//   2. Отправляет боту команду /link <код> (или переходит по deep-link,
//      который admin.html формирует сам — тогда шаг 2 происходит
//      автоматически при переходе по ссылке).
//   3. Бот сверяет код с telegram_link_tokens и прописывает
//      users.telegram_chat_id — с этого момента админ получает
//      заявки на игры и тикеты техподдержки в личку с ботом.
//
// Ответ на тикет техподдержки:
//   Админ получает сообщение с текстом заявки в личку с ботом.
//   Чтобы ОТВЕТИТЬ пользователю — админ делает нативный Telegram
//   Reply на это сообщение (свайп/долгий тап → «Ответить») и пишет
//   текст. Бот распознаёт, к какому тикету относится Reply, и
//   пересылает текст пользователю от лица поддержки.
//
// ВАЖНО: принимать апдейты (сообщения/кнопки) от Telegram может
// только ОДИН процесс на токен бота. Поэтому вся логика ПРИЁМА
// live здесь. Сайт (server.js) только ОТПРАВЛЯЕТ сообщения через
// прямые HTTP-запросы к Bot API — это можно делать из любого числа
// процессов одновременно и не конфликтует с этим процессом.
// ============================================================

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { Telegraf, Markup } = require('telegraf');
const { Pool } = require('pg');

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || ''; // опциональный доп. получатель
const SITE_URL = process.env.SITE_URL || 'http://localhost:3000';
const VPN_BOT_USERNAME = process.env.VPN_BOT_USERNAME || 'FixOnVPN_bot';

if (!BOT_TOKEN) {
    console.error('❌ BOT_TOKEN не задан в .env — бот не может запуститься.');
    console.error('   Получи токен у @BotFather и добавь его в .env файл.');
    process.exit(1);
}

const pool = new Pool({
    user: process.env.DB_USER || 'postgres',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'fixon',
    password: process.env.DB_PASSWORD || '',
    port: process.env.DB_PORT || 5432,
});

const bot = new Telegraf(BOT_TOKEN);

// ============================================================
// СОСТОЯНИЯ ДИАЛОГОВ (простой in-memory FSM по chat_id)
// ============================================================
const sessions = new Map(); // chat_id -> { state, data }

function getSession(chatId) {
    if (!sessions.has(chatId)) sessions.set(chatId, { state: null, data: {} });
    return sessions.get(chatId);
}
function clearSession(chatId) {
    sessions.delete(chatId);
}

// ============================================================
// АДМИНЫ — состав определяется БД (role = 'admin' + привязанный telegram_chat_id)
// ============================================================
async function getAdminChatIds() {
    const result = await pool.query(`
        SELECT u.id AS user_id, u.telegram_chat_id AS chat_id, u.username
        FROM users u
        JOIN roles r ON r.id = u.role_id
        WHERE r.code = 'admin' AND u.telegram_chat_id IS NOT NULL
    `);
    const admins = result.rows.map(r => ({ chatId: Number(r.chat_id), userId: r.user_id, username: r.username }));
    if (ADMIN_CHAT_ID && !admins.some(a => String(a.chatId) === String(ADMIN_CHAT_ID))) {
        admins.push({ chatId: Number(ADMIN_CHAT_ID), userId: null, username: null });
    }
    return admins;
}

// Является ли этот чат чатом одного из привязанных админов
async function isAdminChat(chatId) {
    const admins = await getAdminChatIds();
    return admins.some(a => a.chatId === chatId);
}

// ============================================================
// ГЛАВНОЕ МЕНЮ
// ============================================================
const mainMenuKeyboard = Markup.keyboard([
    ['🎮 Каталог игр', '📚 Библиотека'],
    ['🛠 Техподдержка', '📬 Запрос на добавление игры'],
    ['🔒 VPN-бот', '🔕 Отписаться от уведомлений']
]).resize();

function mainMenuText(firstName) {
    return `Привет, ${firstName}! 👋\n\n` +
        `Я бот <b>FixOn</b>. Вот что я умею:\n\n` +
        `🎮 Присылаю уведомления о новых играх на сайте\n` +
        `🛠 Помогаю с техническими проблемами (не запускается игра, ошибка установки и т.д.)\n` +
        `📬 Принимаю заявки на добавление игр в каталог\n` +
        `🔒 Даю ссылку на наш VPN-бот, если сайт не открывается\n\n` +
        `Выбери, что нужно, в меню ниже 👇`;
}

// ============================================================
// /start — подписка, приветствие, обработка спецпейлоадов (support / link_<код>)
// ============================================================
bot.start(async (ctx) => {
    const chatId = ctx.chat.id;
    const from = ctx.from;
    const payload = ctx.startPayload; // всё, что после ?start=

    // Deep-link привязки админа: t.me/Bot?start=link_XXXXXXXX
    if (payload && payload.startsWith('link_')) {
        await handleLinkCode(ctx, payload.slice('link_'.length));
        return;
    }

    // Обычная подписка на уведомления о новых играх
    try {
        await pool.query(`
            INSERT INTO telegram_subscribers (chat_id, telegram_username, first_name)
            VALUES ($1, $2, $3)
            ON CONFLICT (chat_id) DO UPDATE
                SET telegram_username = EXCLUDED.telegram_username,
                    first_name = EXCLUDED.first_name
        `, [chatId, from.username || null, from.first_name || null]);
    } catch (err) {
        console.error('Ошибка подписки:', err.message);
    }

    await ctx.reply(mainMenuText(from.first_name || 'друг'), {
        parse_mode: 'HTML',
        ...mainMenuKeyboard
    });

    if (payload === 'support') {
        await startSupportFlow(ctx);
    }
});

bot.help((ctx) => ctx.reply(mainMenuText(ctx.from.first_name || 'друг'), {
    parse_mode: 'HTML',
    ...mainMenuKeyboard
}));

// ============================================================
// ПРИВЯЗКА АККАУНТА АДМИНА: /link <код>  или  deep-link ?start=link_<код>
// ============================================================
bot.command('link', async (ctx) => {
    const parts = ctx.message.text.trim().split(/\s+/);
    const code = parts[1];
    if (!code) {
        await ctx.reply('Укажи код после команды: /link ТВОЙ_КОД\n\nКод можно получить в панели администратора на сайте: admin.html → «Привязать Telegram».');
        return;
    }
    await handleLinkCode(ctx, code);
});

async function handleLinkCode(ctx, code) {
    const chatId = ctx.chat.id;
    const from = ctx.from;

    try {
        const result = await pool.query(`
            SELECT user_id FROM telegram_link_tokens
            WHERE token = $1 AND used_at IS NULL AND expires_at > NOW()
        `, [code]);

        if (!result.rows.length) {
            await ctx.reply('❌ Код недействителен или истёк. Получи новый в admin.html → «Привязать Telegram» (код живёт 10 минут).');
            return;
        }

        const userId = result.rows[0].user_id;

        // На один сайт-аккаунт — один Telegram, и наоборот (уникальный индекс на telegram_chat_id)
        await pool.query(
            'UPDATE users SET telegram_chat_id = $1, telegram_username = $2 WHERE id = $3',
            [chatId, from.username || null, userId]
        );
        await pool.query(
            'UPDATE telegram_link_tokens SET used_at = NOW() WHERE token = $1',
            [code]
        );

        const userRow = await pool.query('SELECT username FROM users WHERE id = $1', [userId]);

        await ctx.reply(
            `✅ Telegram привязан к аккаунту <b>${userRow.rows[0].username}</b>!\n\n` +
            `Теперь сюда будут приходить заявки на добавление игр и тикеты техподдержки. ` +
            `Чтобы ответить пользователю в тикете — сделай Reply на его сообщение и напиши ответ.`,
            { parse_mode: 'HTML', ...mainMenuKeyboard }
        );
    } catch (err) {
        console.error('Ошибка привязки Telegram:', err.message);
        if (err.code === '23505') { // unique_violation — этот telegram уже привязан к другому аккаунту
            await ctx.reply('❌ Этот Telegram-аккаунт уже привязан к другому пользователю сайта. Сначала отвяжи его в admin.html.');
        } else {
            await ctx.reply('❌ Произошла ошибка при привязке. Попробуй ещё раз.');
        }
    }
}

// ============================================================
// КНОПКИ ГЛАВНОГО МЕНЮ
// ============================================================

bot.hears('🎮 Каталог игр', (ctx) =>
    ctx.reply(`Каталог всех игр FixOn:\n${SITE_URL}/store.html`)
);

bot.hears('📚 Библиотека', (ctx) =>
    ctx.reply(`Твоя библиотека на сайте (нужно войти в аккаунт):\n${SITE_URL}/lib.html`)
);

bot.hears('🔒 VPN-бот', (ctx) =>
    ctx.reply(
        `Если сайт FixOn не открывается — попробуй наш VPN-бот:\n\n👉 https://t.me/${VPN_BOT_USERNAME}`,
        Markup.inlineKeyboard([
            Markup.button.url('Открыть VPN-бота', `https://t.me/${VPN_BOT_USERNAME}`)
        ])
    )
);

bot.hears('📬 Запрос на добавление игры', (ctx) =>
    ctx.reply(
        `Оставить заявку на добавление игры можно прямо на сайте — там удобная форма с жанром, годом и ссылкой на игру:\n\n${SITE_URL}/request.html\n\n` +
        `Заявка автоматически придёт нам сюда, в бота, и мы её рассмотрим.`
    )
);

bot.hears('🔕 Отписаться от уведомлений', async (ctx) => {
    try {
        await pool.query('DELETE FROM telegram_subscribers WHERE chat_id = $1', [ctx.chat.id]);
        await ctx.reply('Готово, ты отписан от уведомлений о новых играх. Чтобы подписаться снова — просто нажми /start.');
    } catch (err) {
        console.error('Ошибка отписки:', err.message);
        await ctx.reply('Не получилось отписаться, попробуй ещё раз чуть позже.');
    }
});

bot.command('stop', async (ctx) => {
    await pool.query('DELETE FROM telegram_subscribers WHERE chat_id = $1', [ctx.chat.id]).catch(() => {});
    await ctx.reply('Ты отписан от уведомлений. Вернуться можно через /start.');
});

// ============================================================
// ТЕХПОДДЕРЖКА — диалог из 2 шагов, дальше рассылка ВСЕМ привязанным админам
// ============================================================

async function startSupportFlow(ctx) {
    const session = getSession(ctx.chat.id);
    session.state = 'support_awaiting_issue';
    session.data = {};
    await ctx.reply(
        'Опиши проблему в одном сообщении: что не работает и на каком шаге?\n\n' +
        'Например: «Не запускается игра после установки, вылетает с ошибкой DirectX».',
        Markup.removeKeyboard()
    );
}

bot.hears('🛠 Техподдержка', (ctx) => startSupportFlow(ctx));

// Отправляет тикет всем админам, сохраняет message_id каждой копии для последующих Reply/редактирования
async function deliverSupportTicket(ticketId, text) {
    const admins = await getAdminChatIds();
    if (!admins.length) {
        console.warn('⚠️ Ни один админ не привязал Telegram — тикет сохранён в БД, но никуда не отправлен.');
        return;
    }
    const keyboard = Markup.inlineKeyboard([
        Markup.button.callback('✅ Закрыть тикет', `sr_close_${ticketId}`)
    ]);
    for (const admin of admins) {
        try {
            const sent = await bot.telegram.sendMessage(admin.chatId, text, { parse_mode: 'HTML', ...keyboard });
            await pool.query(
                `INSERT INTO support_ticket_deliveries (request_id, chat_id, message_id)
                 VALUES ($1, $2, $3) ON CONFLICT (request_id, chat_id) DO NOTHING`,
                [ticketId, admin.chatId, sent.message_id]
            );
        } catch (err) {
            console.error(`Не удалось доставить тикет #${ticketId} админу ${admin.chatId}:`, err.message);
        }
    }
}

// ============================================================
// ОСНОВНОЙ ТЕКСТОВЫЙ ОБРАБОТЧИК
// Порядок проверок:
//  1. Reply админа на карточку тикета -> пересылаем пользователю
//  2. Активный FSM-диалог (заведение нового тикета)
//  3. Продолжение переписки по уже открытому тикету (и для юзера, и без FSM)
//  4. Заглушка "не понял"
// ============================================================
bot.on('text', async (ctx) => {
    const chatId = ctx.chat.id;
    const text = ctx.message.text.trim();

    // --- 1. Это Reply админа на сообщение с тикетом? ---
    if (ctx.message.reply_to_message) {
        const repliedMsgId = ctx.message.reply_to_message.message_id;
        const delivery = await pool.query(
            'SELECT request_id FROM support_ticket_deliveries WHERE chat_id = $1 AND message_id = $2',
            [chatId, repliedMsgId]
        );

        if (delivery.rows.length) {
            await handleAdminReply(ctx, delivery.rows[0].request_id, text);
            return;
        }
    }

    // --- 2. Активный диалог заведения тикета ---
    const session = getSession(chatId);

    if (session.state === 'support_awaiting_issue') {
        session.data.issue = text;
        session.state = 'support_awaiting_game';
        await ctx.reply('Если проблема связана с конкретной игрой — напиши её название. Если нет — отправь «-».');
        return;
    }

    if (session.state === 'support_awaiting_game') {
        session.data.game = text === '-' ? null : text;
        await createSupportTicket(ctx);
        clearSession(chatId);
        return;
    }

    // --- 3. Продолжение переписки по уже открытому тикету пользователя ---
    const openTicket = await pool.query(`
        SELECT id FROM support_requests
        WHERE telegram_chat_id = $1 AND status IN ('new', 'in_progress')
        ORDER BY created_at DESC LIMIT 1
    `, [chatId]);

    if (openTicket.rows.length && !(await isAdminChat(chatId))) {
        const ticketId = openTicket.rows[0].id;
        await pool.query(
            `INSERT INTO support_messages (request_id, sender, text) VALUES ($1, 'user', $2)`,
            [ticketId, text]
        );

        // Пересылаем как Reply в личку каждому админу — тред продолжается там же
        const deliveries = await pool.query(
            'SELECT chat_id, message_id FROM support_ticket_deliveries WHERE request_id = $1',
            [ticketId]
        );
        for (const d of deliveries.rows) {
            try {
                await bot.telegram.sendMessage(d.chat_id, `💬 ${text}`, { reply_to_message_id: d.message_id });
            } catch (err) {
                console.error('Не удалось переслать продолжение тикета админу:', err.message);
            }
        }

        await ctx.reply(`Сообщение добавлено к тикету №${ticketId}. Дождись ответа поддержки 🙌`);
        return;
    }

    // --- 4. Ничего не подошло ---
    await ctx.reply('Не понял 🤔 Выбери действие в меню ниже, или набери /start.', mainMenuKeyboard);
});

async function createSupportTicket(ctx) {
    const chatId = ctx.chat.id;
    const from = ctx.from;
    const session = getSession(chatId);

    try {
        const result = await pool.query(`
            INSERT INTO support_requests (name, subject, message, status, source, telegram_chat_id, telegram_username)
            VALUES ($1, $2, $3, 'new', 'telegram', $4, $5)
            RETURNING id
        `, [
            from.first_name || null,
            session.data.game ? `Проблема с игрой: ${session.data.game}` : 'Техническая проблема',
            session.data.issue,
            chatId,
            from.username || null
        ]);
        const ticketId = result.rows[0].id;

        await pool.query(
            `INSERT INTO support_messages (request_id, sender, text) VALUES ($1, 'user', $2)`,
            [ticketId, session.data.issue]
        );

        const contact = from.username ? `@${from.username}` : `${from.first_name || 'без имени'} (id${chatId})`;
        const text =
            `🛠 <b>Новая заявка в техподдержку</b> #${ticketId}\n\n` +
            `👤 От: ${contact}\n` +
            (session.data.game ? `🎮 Игра: ${session.data.game}\n` : '') +
            `\n💬 ${session.data.issue}\n\n` +
            `<i>Чтобы ответить — сделай Reply на это сообщение.</i>`;

        await deliverSupportTicket(ticketId, text);

        await ctx.reply(
            `Спасибо! Заявка №${ticketId} принята. Мы ответим тебе в этом чате, как только разберёмся 🙌`,
            mainMenuKeyboard
        );
    } catch (err) {
        console.error('Ошибка сохранения заявки в техподдержку:', err.message);
        await ctx.reply('Не получилось отправить заявку, попробуй ещё раз через /start.', mainMenuKeyboard);
    }
}

// Обрабатывает Reply админа на карточку тикета: пересылает ответ пользователю,
// обновляет статус, синхронизирует остальные копии тикета у других админов.
async function handleAdminReply(ctx, ticketId, replyText) {
    const chatId = ctx.chat.id;
    const from = ctx.from;
    const adminLabel = from.username ? `@${from.username}` : (from.first_name || 'админ');

    try {
        const ticket = await pool.query(
            'SELECT telegram_chat_id, status FROM support_requests WHERE id = $1',
            [ticketId]
        );
        if (!ticket.rows.length) {
            await ctx.reply('⚠️ Тикет не найден (возможно, уже удалён).');
            return;
        }
        const userChatId = ticket.rows[0].telegram_chat_id;

        await pool.query(
            `INSERT INTO support_messages (request_id, sender, text, admin_username) VALUES ($1, 'admin', $2, $3)`,
            [ticketId, replyText, adminLabel]
        );
        await pool.query(
            `UPDATE support_requests SET status = 'in_progress' WHERE id = $1 AND status = 'new'`,
            [ticketId]
        );

        // Пользователю — ответ от поддержки
        if (userChatId) {
            await bot.telegram.sendMessage(
                userChatId,
                `💬 <b>Ответ от поддержки FixOn</b> (тикет №${ticketId}):\n\n${replyText}`,
                { parse_mode: 'HTML' }
            );
        }

        // Подтверждение самому админу
        await ctx.reply(`✅ Ответ отправлен пользователю (тикет №${ticketId}).`);

        // Уведомляем остальных админов, что тикет уже обрабатывается — без дублей
        const deliveries = await pool.query(
            'SELECT chat_id, message_id FROM support_ticket_deliveries WHERE request_id = $1 AND chat_id != $2',
            [ticketId, chatId]
        );
        for (const d of deliveries.rows) {
            try {
                await bot.telegram.sendMessage(
                    d.chat_id,
                    `ℹ️ Тикет №${ticketId} уже ответил ${adminLabel}.`,
                    { reply_to_message_id: d.message_id }
                );
            } catch { /* игнорируем — не критично */ }
        }
    } catch (err) {
        console.error('Ошибка обработки ответа админа:', err.message);
        await ctx.reply('⚠️ Не получилось отправить ответ, попробуй ещё раз.');
    }
}

// ============================================================
// ЗАКРЫТИЕ ТИКЕТА ("✅ Закрыть тикет")
// ============================================================
bot.action(/^sr_close_(\d+)$/, async (ctx) => {
    const ticketId = parseInt(ctx.match[1], 10);
    const from = ctx.from;
    const adminLabel = from.username ? `@${from.username}` : (from.first_name || 'админ');

    try {
        const result = await pool.query(
            `UPDATE support_requests SET status = 'resolved' WHERE id = $1 RETURNING telegram_chat_id`,
            [ticketId]
        );
        if (!result.rows.length) {
            await ctx.answerCbQuery('Тикет не найден', { show_alert: true });
            return;
        }

        await ctx.answerCbQuery('Тикет закрыт ✅');
        await ctx.editMessageReplyMarkup(); // убираем кнопку с текущей карточки

        const userChatId = result.rows[0].telegram_chat_id;
        if (userChatId) {
            await bot.telegram.sendMessage(
                userChatId,
                `✅ Тикет №${ticketId} закрыт. Если проблема не решена — напиши нам снова через «🛠 Техподдержка».`
            );
        }

        // Синхронизируем остальные копии
        const deliveries = await pool.query(
            'SELECT chat_id, message_id FROM support_ticket_deliveries WHERE request_id = $1 AND chat_id != $2',
            [ticketId, ctx.chat.id]
        );
        for (const d of deliveries.rows) {
            try {
                await bot.telegram.editMessageReplyMarkup(d.chat_id, d.message_id, undefined, undefined);
                await bot.telegram.sendMessage(d.chat_id, `ℹ️ Тикет №${ticketId} закрыт (${adminLabel}).`, { reply_to_message_id: d.message_id });
            } catch { /* не критично */ }
        }
    } catch (err) {
        console.error('Ошибка закрытия тикета:', err.message);
        await ctx.answerCbQuery('Ошибка сервера', { show_alert: true });
    }
});

// ============================================================
// КНОПКИ "Взять в работу" / "Отклонить" на заявках game_requests
// ============================================================
bot.action(/^gr_(progress|reject)_(\d+)$/, async (ctx) => {
    const [, action, idStr] = ctx.match;
    const requestId = parseInt(idStr, 10);
    const newStatus = action === 'progress' ? 'in_progress' : 'rejected';
    const admin = ctx.from;
    const adminLabel = admin.username ? `@${admin.username}` : (admin.first_name || 'админ');

    try {
        // Пробуем сопоставить кликнувшего с сайт-аккаунтом (для корректной FK handled_by)
        const adminUser = await pool.query('SELECT id FROM users WHERE telegram_chat_id = $1', [ctx.chat.id]);
        const handledByUserId = adminUser.rows.length ? adminUser.rows[0].id : null;

        const result = await pool.query(`
            UPDATE game_requests
            SET status = $1, handled_via = 'bot', handled_by = $2, handled_by_telegram = $3, handled_at = now()
            WHERE id = $4
            RETURNING title
        `, [newStatus, handledByUserId, adminLabel, requestId]);

        if (!result.rows.length) {
            await ctx.answerCbQuery('Заявка не найдена', { show_alert: true });
            return;
        }

        const statusLabel = newStatus === 'in_progress' ? '✅ В работе' : '❌ Отклонена';
        await ctx.answerCbQuery(`Заявка отмечена: ${statusLabel}`);

        const originalText = ctx.callbackQuery.message.text || ctx.callbackQuery.message.caption || '';
        await ctx.editMessageText(`${originalText}\n\n${statusLabel} — обработал ${adminLabel}`, { parse_mode: 'HTML' });

        // Синхронизируем копии у остальных админов, чтобы никто не кликнул повторно
        const deliveries = await pool.query(
            'SELECT chat_id, message_id FROM game_request_deliveries WHERE request_id = $1 AND chat_id != $2',
            [requestId, ctx.chat.id]
        );
        for (const d of deliveries.rows) {
            try {
                await bot.telegram.editMessageText(
                    d.chat_id, d.message_id, undefined,
                    `${originalText}\n\n${statusLabel} — обработал ${adminLabel}`,
                    { parse_mode: 'HTML' }
                );
            } catch { /* сообщение могло быть уже отредактировано — не критично */ }
        }
    } catch (err) {
        console.error('Ошибка обработки заявки на игру:', err.message);
        await ctx.answerCbQuery('Ошибка сервера, попробуй ещё раз', { show_alert: true });
    }
});

// ============================================================
// ОБРАБОТКА ОШИБОК
// ============================================================
bot.catch((err, ctx) => {
    console.error(`⚠️ Ошибка в обработчике [${ctx.updateType}]:`, err);
});

// ============================================================
// ЗАПУСК
// ============================================================
bot.launch().then(() => {
    console.log('🤖 FixOn Telegram-бот запущен и слушает сообщения.');
    console.log('   Состав админов-получателей определяется БД (role=admin + telegram_chat_id).');
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
