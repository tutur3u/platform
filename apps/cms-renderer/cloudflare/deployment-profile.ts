export type CmsRendererNativeProfile = 'staging' | 'production';

export function cmsRendererDeploymentProfile(value: string = 'staging'): {
  profile: CmsRendererNativeProfile;
  name: string;
} {
  if (value !== 'staging' && value !== 'production') {
    throw new Error('Unknown CMS renderer native profile');
  }
  const production = value === 'production';
  return {
    profile: value,
    name: production
      ? 'tuturuuu-cms-renderer'
      : 'tuturuuu-cms-renderer-staging',
  };
}
