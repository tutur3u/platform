/**
 * Mira Calendar API
 * GET /api/v1/mira/calendar - Get user's upcoming calendar events
 */

import { readShownEvents } from '@tuturuuu/utils/calendar-shown-events';
import { isAllDayEvent } from '@tuturuuu/utils/calendar-utils';
import { connection, NextResponse } from 'next/server';
import { authorizeCalendarEventManagement } from '@/lib/calendar-event-permission';
import { decryptEventsFromStorage } from '@/lib/workspace-encryption';

export async function GET(request: Request) {
  await connection();

  try {
    const { searchParams } = new URL(request.url);
    const requestedWsId = searchParams.get('wsId');

    if (!requestedWsId) {
      return NextResponse.json(
        { error: 'Workspace ID is required' },
        { status: 400 }
      );
    }

    // The same people as for the events list.
    const access = await authorizeCalendarEventManagement(
      request,
      requestedWsId
    );
    if ('error' in access) return access.error;
    const { sbAdmin, wsId } = access;

    const now = new Date();
    const sevenDaysFromNow = new Date();
    sevenDaysFromNow.setDate(now.getDate() + 7);

    const { data: allEvents, error } = await readShownEvents(
      () => sbAdmin,
      { limit: 25, wsId },
      (from, to) =>
        sbAdmin
          .from('workspace_calendar_events')
          .select('*')
          .eq('ws_id', wsId)
          .gte('start_at', now.toISOString())
          .lte('start_at', sevenDaysFromNow.toISOString())
          .order('start_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
    );

    if (error) {
      console.error('Error fetching upcoming events:', error);
      return NextResponse.json(
        { error: 'Failed to fetch events' },
        { status: 500 }
      );
    }

    // Decrypt events
    const decryptedEvents = await decryptEventsFromStorage(
      allEvents || [],
      wsId
    );

    // Check for encrypted events that couldn't be decrypted
    const stillEncryptedEvents = decryptedEvents.filter((e) => e.is_encrypted);
    const encryptedEventsCount = stillEncryptedEvents.length;

    // Filter out encrypted events and all-day events
    const viewableEvents = decryptedEvents.filter((e) => !e.is_encrypted);
    const upcomingEvents = viewableEvents
      .filter((event) => !isAllDayEvent(event))
      .slice(0, 10);

    // Map to simplified format for Mira
    const events = upcomingEvents.map((event) => ({
      id: event.id,
      title: event.title,
      description: event.description,
      start_at: event.start_at,
      end_at: event.end_at,
      color: event.color,
      location: event.location,
    }));

    return NextResponse.json({
      events,
      stats: {
        total: events.length,
        encrypted_count: encryptedEventsCount,
      },
    });
  } catch (error) {
    console.error('Unexpected error in GET /api/v1/mira/calendar:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
