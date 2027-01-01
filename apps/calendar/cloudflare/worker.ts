import { fetchCalendarRequest } from '#calendar-handler';

export default {
  fetch: fetchCalendarRequest,
} satisfies ExportedHandler<CloudflareEnv>;
