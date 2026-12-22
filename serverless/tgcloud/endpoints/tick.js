import { endpoint } from '../lib/auth.js';
import { tickReminders } from '../lib/remind.js';

// Запасной запуск: приложение раз в 5 минут и GitHub Actions. Основной — tasks/tick.js по расписанию платформы
export default endpoint(async () => ({ sent: await tickReminders() }));
