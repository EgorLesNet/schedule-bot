import { tickReminders } from '../lib/remind.js';

// Раз в минуту по расписанию платформы (блок schedules в tgcloud.jsonc): вечерние напоминания и очередь рассылок
export default async function () { await tickReminders(); }
