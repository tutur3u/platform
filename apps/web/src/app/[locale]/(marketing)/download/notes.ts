import type { DownloadCopy } from './copy';
import type {
  DownloadAction,
  DownloadNote,
  NoteFold,
  NoteStep,
} from './download-option';
import type {
  NewDesktopLimit,
  NewDesktopPackage,
  NewDesktopSystem,
} from './new-desktop';

/** In these, records, memories, projects and AI keys can only be read. */
const READ_ONLY_VERSIONS = ['1.1.0', '1.1.1'];

/** More than this is not read before a download. The rest is folded. */
export const OPEN_POINTS = 3;

export const unsignedNote = (
  t: DownloadCopy,
  title: 'unsigned' | 'may_be_unsigned',
  sha256: string
): DownloadNote => ({
  id: 'windows',
  system: t('windows.name'),
  title: t(`windows.${title}`),
  points: [t('windows.smartscreen'), t('windows.installation')],
  sha256,
  links: [],
  folds: [],
});

/** What to know about the new app on one system before installing it. */
export function appNote(
  t: DownloadCopy,
  {
    system,
    name,
    version,
    item,
    download,
  }: {
    system: NewDesktopSystem;
    name: string;
    // As the page shows it, with "beta" where that applies.
    version: string;
    item: NewDesktopPackage;
    download: DownloadAction;
  }
): DownloadNote | undefined {
  const named = { version: item.version };
  const has = (limit: NewDesktopLimit) => item.limits.includes(limit);
  // The texts of the parts that apply, in this order.
  type Key = Parameters<DownloadCopy>[0] extends infer K
    ? K extends `before.${infer Name}`
      ? Name
      : never
    : never;
  const say = (...parts: (Key | false | undefined)[]) =>
    parts.flatMap((key) => (key ? [t(`before.${key}`, named)] : []));

  const isReadOnly =
    system === 'macos' && READ_ONLY_VERSIONS.includes(item.version);
  const isNative = has('native_gaps');
  const isFirstTar = isReadOnly || has('native_tar_again');

  // What can cost data or privacy stands first.
  const known = say(
    has('lumen_samples') && 'lumen_samples',
    isFirstTar && 'tar_first',
    has('lumen_tar') && !isFirstTar && 'lumen_tar',
    has('lumen_link') && 'lm_link',
    has('lumen_link_computer') && 'lm_link_computer',
    has('password_store_required') && 'password_store',
    isReadOnly && 'memories',
    has('native_update_both') && 'subtasks'
  );
  const unsigned = has('unsigned')
    ? unsignedNote(t, 'unsigned', item.sha256)
    : undefined;
  const points = [...(unsigned?.points ?? []), ...known];

  const details = isReadOnly || has('native_details');
  const library = isReadOnly || has('native_library');
  const edits = has('native_missing');
  const missing = say(
    details && 'missing_projects',
    details &&
      (isReadOnly || has('memories_read_only')
        ? 'missing_records_only'
        : 'missing_records'),
    has('memories_read_only') && 'missing_memories',
    details && 'missing_library',
    edits && 'missing_import',
    details && 'missing_sources',
    (isReadOnly || has('no_tar_export')) && 'missing_research',
    library && 'missing_datasets',
    edits && 'missing_datasets_edit',
    edits && 'missing_profile',
    (library || edits) && 'missing_autopilot',
    library && 'missing_skills',
    has('no_ai_keys') && 'missing_keys',
    has('no_lumen') && 'missing_lumen',
    (library || edits) && 'missing_lumen_data',
    has('no_updates') && 'missing_updates'
  );

  const steps = (...parts: (Key | false | undefined)[]) =>
    say(...parts).map((text) => ({ text }));
  const older = (version: '1.0.0' | '1.1.0' | '1.1.1') => ({
    href: `/desktop/download/${version}/Tuturuuu-macos-arm64.dmg`,
    label: t('new_desktop.native_restore_download', { version }),
    external: false,
  });
  // People go back to the version they had before. 1.1.1 can't open a planner
  // that has subtasks from 1.1.2, so its steps start with an earlier copy.
  const previous = has('native_update_both')
    ? '1.1.1'
    : has('native_update')
      ? '1.1.0'
      : undefined;
  const fold = (id: string, title: string, parts: NoteFold['parts']) => ({
    id: `before-${system}-${id}`,
    title,
    parts,
  });

  // Each version has its own entry, so a link leads to its steps alone.
  const back = (
    version: string,
    had: string,
    steps: NoteStep[],
    after: NoteFold['parts'] = []
  ) =>
    fold(
      `back-${version.replaceAll('.', '-')}`,
      t('before.title_back', { version }),
      [
        { points: [t('before.back_only', { version: had })] },
        { steps },
        ...after,
      ]
    );

  const folds: NoteFold[] = [
    ...(points.length > OPEN_POINTS
      ? [
          fold('more', t('known_issues'), [
            { points: points.slice(OPEN_POINTS) },
          ]),
        ]
      : []),
    ...(isNative
      ? [
          fold('update', t('before.title_update'), [
            {
              points: say(
                'kept',
                previous && 'update_inside',
                previous && 'update_later',
                previous && 'update_later_why',
                'update_by_hand'
              ),
            },
            {
              steps: [
                ...steps('step_quit'),
                { action: download },
                ...steps('step_replace'),
              ],
            },
          ]),
        ]
      : []),
    ...(missing.length
      ? [fold('missing', t('before.title_missing'), [{ points: missing }])]
      : []),
    ...(isReadOnly || has('native_keys_kept')
      ? [
          fold('keys', t('before.title_keys'), [
            {
              points: isReadOnly
                ? say('keys_locked', 'keys_first')
                : say('keys_locked', 'keys_work'),
            },
          ]),
        ]
      : []),
    ...(has('native_tar_again')
      ? [
          fold('export', t('before.title_export'), [
            { steps: steps('export_open', 'export_choose') },
          ]),
        ]
      : []),
    ...(previous
      ? [
          back(
            previous,
            previous,
            [
              ...steps(
                'step_ask',
                previous === '1.1.1' && 'step_copy',
                previous === '1.1.1' && 'step_pick',
                'step_quit'
              ),
              { action: older(previous) },
              ...steps(
                'step_replace',
                previous === '1.1.1' && 'step_older_copy'
              ),
            ],
            [{ points: say(previous === '1.1.1' ? 'back_kept' : 'kept') }]
          ),
        ]
      : []),
    ...(previous || isReadOnly
      ? [
          back('1.0.0', '1.0', [
            ...steps('step_copy_first'),
            { text: t('before.step_reinstall'), action: older('1.0.0') },
          ]),
        ]
      : []),
  ];

  if (!points.length && !folds.length) return undefined;
  return {
    ...(unsigned ?? {
      id: system,
      system: name,
      title: t('known_issues_in', { version }),
      shortTitle: t('known_issues'),
      links: isNative ? [download] : [],
    }),
    points: points.slice(0, OPEN_POINTS),
    folds,
  };
}
