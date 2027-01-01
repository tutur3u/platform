'use client';

import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@tuturuuu/ui/form';
import type {
  Control,
  FieldPath,
  FieldValues,
} from '@tuturuuu/ui/hooks/use-form';
import { useTranslations } from 'next-intl';
import { AuthCodeField } from './auth-code-field';
import {
  AUTH_INLINE_ERROR_ID,
  useShownAuthInlineError,
} from './auth-inline-error';

/**
 * The code of the email and the authenticator step. Its message stays under
 * the slots for as long as the code is wrong. Only while the card's alert
 * already says the same thing does the alert take over as the description.
 */
export function AuthCodeFormField<T extends FieldValues>({
  control,
  loading,
  name,
}: {
  control: Control<T>;
  loading: boolean;
  name: FieldPath<T>;
}) {
  const t = useTranslations('login');
  const alert = useShownAuthInlineError(loading);

  return (
    <FormField
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const message = fieldState.error?.message;
        const inAlert = Boolean(
          message && alert?.description?.includes(message)
        );

        return (
          <FormItem>
            <FormLabel className="sr-only">
              {t('verification_code_label')}
            </FormLabel>
            <FormControl
              {...(inAlert ? { 'aria-describedby': AUTH_INLINE_ERROR_ID } : {})}
            >
              <AuthCodeField
                disabled={loading}
                idPrefix={name}
                invalid={Boolean(fieldState.error)}
                name={field.name}
                onBlur={field.onBlur}
                onChange={field.onChange}
                ref={field.ref}
                value={field.value}
              />
            </FormControl>
            {inAlert || loading ? null : (
              <FormMessage className="text-center" />
            )}
          </FormItem>
        );
      }}
    />
  );
}
