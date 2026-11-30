import { NextResponse } from 'next/server';
import { parseTaskCapacityViolation } from './capacity';

/**
 * Maps a task capacity rule violation raised by a task write to the 409
 * response task routes share. Returns null for any other error.
 */
export function taskCapacityViolationResponse(error: unknown) {
  const capacity = parseTaskCapacityViolation(error);
  return capacity ? NextResponse.json(capacity, { status: 409 }) : null;
}
