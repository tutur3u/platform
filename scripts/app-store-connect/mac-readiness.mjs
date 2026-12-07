// App-level fields shared with iOS that App Review needs. Read-only: these
// are owner decisions or attestations, so the tool reports them.

const OPTIONAL_AGE_RATING_FIELDS = new Set([
  'ageRatingOverride',
  'ageRatingOverrideV2',
  'developerAgeRatingInfoUrl',
  'gamblingAndContests',
  'kidsAgeBand',
  'koreaAgeRatingOverride',
  'seventeenPlus',
]);

export function auditAgeRating(attributes) {
  if (!attributes || typeof attributes !== 'object')
    return { ready: false, unanswered: [] };
  const required = Object.entries(attributes).filter(
    ([key]) => !OPTIONAL_AGE_RATING_FIELDS.has(key)
  );
  if (!required.length) return { ready: false, unanswered: [] };
  const unanswered = required
    .filter(([, value]) => value === null || value === undefined)
    .map(([key]) => key)
    .sort();
  return { ready: unanswered.length === 0, unanswered };
}

const isNotFound = (error) =>
  error?.status === 404 ||
  /Store API request failed \(404,/u.test(error?.message ?? '');

async function readOptional(apple, path) {
  try {
    return await apple(path);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function present(apple, path) {
  return Boolean((await readOptional(apple, path))?.data);
}

export async function appReadiness(apple, appId, appInfo) {
  const app = (await apple(`/v1/apps/${appId}`)).data.attributes ?? {};
  let ageRating = { ready: false, unanswered: [] };
  let category = false;
  if (appInfo) {
    const declaration = await readOptional(
      apple,
      `/v1/appInfos/${appInfo}/ageRatingDeclaration`
    );
    ageRating = auditAgeRating(declaration?.data?.attributes);
    category = await present(apple, `/v1/appInfos/${appInfo}/primaryCategory`);
  }
  const prices = (await readOptional(
    apple,
    `/v1/appPriceSchedules/${appId}/manualPrices?limit=1`
  )) ?? { data: [] };
  return [
    ['Primary category', category, ''],
    [
      'Age rating answered',
      ageRating.ready,
      ageRating.unanswered.length
        ? `unanswered fields in App Information -> Age Rating: ${ageRating.unanswered.join(', ')}`
        : 'set it in App Information -> Age Rating',
    ],
    ['Content rights declared', Boolean(app.contentRightsDeclaration), ''],
    ['Price set', prices.data.length > 0, ''],
    [
      'Availability set',
      await present(apple, `/v1/apps/${appId}/appAvailabilityV2`),
      '',
    ],
  ];
}
