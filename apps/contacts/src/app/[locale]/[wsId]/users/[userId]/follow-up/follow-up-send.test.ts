import { afterEach, expect, it, vi } from 'vitest';
import {
  canSendFollowUp,
  type FollowUpEmail,
  followUpManagerName,
  followUpRequest,
  formatFollowUpDate,
} from './follow-up-send';

const email: FollowUpEmail = {
  content: 'Thank you for joining the trial.',
  groupId: 'group-1',
  managerName: 'Minh An',
  subject: 'Trial report 23/12/2026',
  to: 'family@example.com',
};
const sender = { source_email: 'center@example.com', source_name: 'Center' };
const ready = {
  email,
  hasManager: true,
  isSending: false,
  lastSent: null,
  sender,
};

afterEach(() => {
  vi.restoreAllMocks();
});

it('writes the date as dd/mm/yyyy on a computer with another format', () => {
  vi.spyOn(Date.prototype, 'toLocaleDateString').mockReturnValue('12/23/2026');

  expect(formatFollowUpDate(new Date(2026, 11, 23))).toBe('23/12/2026');
  expect(formatFollowUpDate(new Date(2026, 0, 5))).toBe('05/01/2026');
});

it('allows sending before the first email and after an error', () => {
  expect(canSendFollowUp(ready)).toBe(true);
});

it('names the recipient only when the page knows the email', () => {
  expect(followUpRequest(email, '<p>Report</p>')).toEqual({
    content: '<p>Report</p>',
    subject: email.subject,
    to_email: 'family@example.com',
  });
  expect(
    JSON.parse(JSON.stringify(followUpRequest({ ...email, to: '' }, '<p />')))
  ).toEqual({ content: '<p />', subject: email.subject });
});

it('names the manager, or the workspace for a manager without a name', () => {
  expect(followUpManagerName({ full_name: 'Minh An' }, 'Center')).toBe(
    'Minh An'
  );
  expect(followUpManagerName({ full_name: null }, 'Center')).toBe('Center');
});

it('allows sending for a manager without a name', () => {
  expect(
    canSendFollowUp({ ...ready, email: { ...email, managerName: undefined } })
  ).toBe(true);
});

it('keeps Send off while an email is on its way', () => {
  expect(canSendFollowUp({ ...ready, isSending: true })).toBe(false);
});

it('keeps Send off for the email that was just sent', () => {
  expect(canSendFollowUp({ ...ready, lastSent: { ...email } })).toBe(false);
});

it.each([
  { to: 'parent@example.com' },
  { subject: 'Second trial report' },
  { content: 'See you next week.' },
  { groupId: 'group-2' },
  { managerName: 'Alex Morgan' },
])('allows sending again after the change %j', (change) => {
  expect(
    canSendFollowUp({
      ...ready,
      email: { ...email, ...change },
      lastSent: email,
    })
  ).toBe(true);
});

it.each([
  { hasManager: false },
  { sender: undefined },
  { sender: { ...sender, source_name: '' } },
  { sender: { ...sender, source_email: '' } },
])('needs a manager and a sender: %j', (missing) => {
  expect(canSendFollowUp({ ...ready, ...missing })).toBe(false);
});
