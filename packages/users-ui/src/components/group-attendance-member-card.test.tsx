import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GroupAttendanceMemberCard } from './group-attendance-member-card';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

it('shows the start of the id for a member without a name', () => {
  render(
    <GroupAttendanceMemberCard
      canEdit={false}
      entry={{ status: 'NONE' }}
      hasPendingChanges={false}
      member={{ full_name: null, id: '1a2b3c4d-synthetic' }}
      onClear={vi.fn()}
      onNoteChange={vi.fn()}
      onStatusChange={vi.fn()}
    />
  );

  expect(screen.getByText('#1a2b3c4d')).toBeDefined();
});
