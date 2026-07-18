-- =========================================================================
-- Миграция: привязка Telegram-аккаунта к пользователю сайта.
-- Статус администратора бота теперь определяется ТОЛЬКО через БД:
--   users.telegram_chat_id указывает на привязанный чат Telegram,
--   а роль администратора берётся из users.role_id -> roles.code = 'admin'.
-- Никаких хардкод-ID в .env для определения "кто админ" больше не нужно.
-- Примени этот файл один раз: psql -d fixon -f database/migration_telegram_admin.sql
-- =========================================================================

-- 1. Привязка Telegram chat_id к пользователю сайта (1 к 1)
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS telegram_chat_id  BIGINT UNIQUE,
    ADD COLUMN IF NOT EXISTS telegram_username VARCHAR(100),
    ADD COLUMN IF NOT EXISTS telegram_linked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_telegram_chat_id ON users(telegram_chat_id);

-- 2. Одноразовые коды для привязки Telegram в боте (/link CODE)
--    Код создаётся на сайте (профиль/админ-панель), вводится в боте.
CREATE TABLE IF NOT EXISTS telegram_link_codes (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code        VARCHAR(10) NOT NULL UNIQUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_link_codes_user ON telegram_link_codes(user_id);

-- Готово. Проверить, у кого есть доступ к админ-панели бота:
-- SELECT u.id, u.username, u.telegram_chat_id, ro.code
-- FROM users u JOIN roles ro ON ro.id = u.role_id
-- WHERE ro.code = 'admin' AND u.telegram_chat_id IS NOT NULL;
