import { z } from 'zod';
import { tool } from '../core';
import { calendarAutomationToolDefinitions } from './calendar-automation';

const eventSource = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('tuturuuu'),
    workspaceCalendarId: z.guid().nullish(),
  }),
  z.object({
    provider: z.enum(['google', 'microsoft']),
    connectionId: z.guid(),
  }),
]);

export const calendarToolDefinitions = {
  ...calendarAutomationToolDefinitions,
  get_upcoming_events: tool({
    description:
      'Get upcoming calendar events for the next N days. Events are automatically decrypted if encryption is enabled.',
    inputSchema: z.object({
      days: z
        .number()
        .int()
        .min(1)
        .max(30)
        .optional()
        .describe('Number of days to look ahead (default: 7)'),
    }),
  }),

  create_event: tool({
    description:
      'Create a new calendar event. Events are automatically encrypted if encryption is enabled.',
    inputSchema: z
      .object({
        title: z.string().trim().min(1).describe('Event title'),
        source: eventSource
          .optional()
          .describe(
            'Destination calendar; use a connection ID from get_calendar_connections'
          ),
        color: z.string().optional(),
        locked: z.boolean().optional(),
        startAt: z
          .string()
          .datetime({ offset: true })
          .describe('Start time ISO 8601'),
        endAt: z
          .string()
          .datetime({ offset: true })
          .describe('End time ISO 8601'),
        description: z
          .string()
          .nullish()
          .describe('Event description, or null/omit'),
        location: z.string().nullish().describe('Event location, or null/omit'),
      })
      .superRefine((value, ctx) => {
        const startAt = new Date(value.startAt);
        const endAt = new Date(value.endAt);

        if (startAt >= endAt) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['endAt'],
            message: 'endAt must be later than startAt',
          });
        }
      }),
  }),

  update_event: tool({
    description:
      'Update an existing calendar event. Updated fields are encrypted automatically if encryption is enabled.',
    inputSchema: z
      .object({
        eventId: z.guid().describe('Event UUID'),
        source: eventSource.optional(),
        color: z.string().optional(),
        locked: z.boolean().optional(),
        title: z.string().optional().describe('Updated event title'),
        startAt: z.iso
          .datetime({ offset: true })
          .optional()
          .describe('Updated start time ISO 8601'),
        endAt: z.iso
          .datetime({ offset: true })
          .optional()
          .describe('Updated end time ISO 8601'),
        description: z
          .string()
          .nullish()
          .describe('Updated event description, or null/omit'),
        location: z
          .string()
          .nullish()
          .describe('Updated event location, or null/omit'),
      })
      .refine(
        (value) =>
          value.source !== undefined ||
          value.color !== undefined ||
          value.locked !== undefined ||
          value.title !== undefined ||
          value.startAt !== undefined ||
          value.endAt !== undefined ||
          value.description !== undefined ||
          value.location !== undefined,
        { message: 'At least one field to update is required' }
      ),
  }),

  delete_event: tool({
    description: 'Delete a calendar event by ID.',
    inputSchema: z.object({
      eventId: z.guid().describe('Event UUID'),
    }),
  }),

  check_e2ee_status: tool({
    description:
      'Check whether encryption at rest is enabled for calendar events in this workspace.',
    inputSchema: z.object({}),
  }),

  enable_e2ee: tool({
    description:
      'Enable encryption at rest for calendar events. Once enabled, new events will be encrypted automatically.',
    inputSchema: z.object({}),
  }),
} as const;
