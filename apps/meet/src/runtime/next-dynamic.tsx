'use client';

import {
  type ComponentType,
  lazy,
  Suspense,
  useSyncExternalStore,
} from 'react';

const subscribe = () => () => {};

export default function dynamic<P extends object>(
  loader: () => Promise<ComponentType<P> | { default: ComponentType<P> }>,
  options?: { ssr?: boolean; loading?: ComponentType }
) {
  // React.lazy keeps a rejected load forever. A failed chunk, such as one
  // removed by a deploy, gets a fresh loader so a remount can try again.
  const deferred = (): ReturnType<typeof lazy<ComponentType<P>>> =>
    lazy(async () => {
      try {
        const module = await loader();
        return { default: 'default' in module ? module.default : module };
      } catch (error) {
        Component = deferred();
        throw error;
      }
    });
  let Component = deferred();
  return function DeferredComponent(props: P) {
    const hydrated = useSyncExternalStore(
      subscribe,
      () => true,
      () => false
    );
    const Loading = options?.loading;
    const fallback = Loading ? <Loading /> : null;
    if (options?.ssr === false && !hydrated) return fallback;
    return (
      <Suspense fallback={fallback}>
        <Component {...props} />
      </Suspense>
    );
  };
}
