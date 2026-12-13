import { table, integer, text, timestamp } from 'sdk/db';

// Схема БД бота QUASAR. Применяется командой:
//   npx tgcloud migrate
// (после `npx tgcloud push`, который загружает schema.js в облако)

// Журнал всех входящих сообщений — для отладки и статистики.
export const messages = table('messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').notNull(),
  text: text('text'),
  createdAt: timestamp('created_at').notNull(),
});
