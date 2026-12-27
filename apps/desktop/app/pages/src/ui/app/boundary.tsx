import type { Compass } from '@tuturuuu/icons/lucide';
import { Component, type ReactNode } from 'react';

export function Message({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: typeof Compass;
  title: string;
  hint: string;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="m-auto flex max-w-sm flex-col items-center gap-2 p-6 text-center"
    >
      <Icon className="size-8 text-muted-foreground" aria-hidden="true" />
      <h1 className="font-semibold text-lg tracking-tight">{title}</h1>
      <p className="text-balance text-muted-foreground text-sm">{hint}</p>
      {children}
    </div>
  );
}

/** A page that fails leaves the frame around it as it is. */
export class Boundary extends Component<
  { failed: (again: () => void) => ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed
      ? this.props.failed(() => this.setState({ failed: false }))
      : this.props.children;
  }
}
