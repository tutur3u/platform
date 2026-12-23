'use client';

import { Plus } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

export function CourseCreatePanel({
  isPending,
  onCreate,
}: {
  isPending: boolean;
  /** Rejects when the course was not created; the caller reports the error. */
  onCreate: (payload: {
    description?: string;
    name: string;
  }) => Promise<unknown>;
}) {
  const t = useTranslations('teachModules');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  // Blocks a second click that arrives before `isPending` is rendered.
  const isSubmitting = useRef(false);

  async function submit() {
    const trimmedName = name.trim();
    if (!trimmedName || isPending || isSubmitting.current) return;
    isSubmitting.current = true;
    try {
      await onCreate({
        description: description.trim() || undefined,
        name: trimmedName,
      });
      // Keep anything typed for the next course in the meantime.
      setName((current) => (current === name ? '' : current));
      setDescription((current) => (current === description ? '' : current));
    } catch {
      // The typed text stays, so the course can be tried again.
    } finally {
      isSubmitting.current = false;
    }
  }

  return (
    <div className="grid gap-3 rounded-lg border border-border bg-card p-4 md:grid-cols-[minmax(12rem,1fr)_minmax(14rem,2fr)_auto]">
      <input
        className="h-11 rounded-lg border border-border bg-background px-3 font-bold outline-none focus:border-primary"
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void submit();
        }}
        placeholder={t('createNamePlaceholder')}
        type="text"
        value={name}
      />
      <input
        className="h-11 rounded-lg border border-border bg-background px-3 outline-none focus:border-primary"
        onChange={(event) => setDescription(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void submit();
        }}
        placeholder={t('createDescriptionPlaceholder')}
        type="text"
        value={description}
      />
      <button
        className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-border bg-primary px-4 font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60"
        disabled={!name.trim() || isPending}
        onClick={() => void submit()}
        type="button"
      >
        <Plus className="h-4 w-4" />
        {isPending ? t('creating') : t('createCourse')}
      </button>
    </div>
  );
}
