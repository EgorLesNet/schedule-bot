import * as store from '../lib/store.js';
import { loadSchedule, buildDay, parseTeacherRoom } from '../lib/schedule.js';
import { annotateLessonChanges } from '../lib/lesson-ui.js';
import { attachLinks } from '../lib/links.js';
import { userLang } from '../lib/lang.js';
import { endpoint } from '../lib/auth.js';
import { today, addDays } from '../lib/time.js';

export default endpoint(async (input, u) => {
  const user = await store.getUser(u.id);
  if (!user.course) throw new Error('no course');
  const n = Math.min(Math.max(+input.days || 1, 1), 14);
  const from = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.from || '') ? input.from : today();
  const [{ events, base, edits }, val] = await Promise.all([loadSchedule(user.course, user.stream), store.getMany([store.hwKey(user.course, user.stream), store.linkKey(user.course, user.stream)])]);
  const hw = val(store.hwKey(user.course, user.stream), {});
  const links = val(store.linkKey(user.course, user.stream), {});
  const days = attachLinks(Array.from({ length: n }, (_, i) => buildDay(events, addDays(from, i), userLang(user), hw)), events, links);
  // Annotations are additive; they must not break the timetable.
  try { annotateLessonChanges(days, base, edits, parseTeacherRoom); } catch (error) {}
  return days;
});
