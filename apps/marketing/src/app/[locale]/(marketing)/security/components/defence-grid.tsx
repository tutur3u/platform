import { Eye, Fingerprint, Shield, UserCheck } from '@tuturuuu/icons/lucide';
import type { ComponentType } from 'react';
import { RevealGroup, RevealItem } from '@/components/landing/shared/reveal';
import { SectionShell } from '@/components/landing/shared/section-shell';
import {
  type SurfaceAccent,
  SurfaceCard,
} from '@/components/landing/shared/surface-card';

/**
 * The controls behind the rings.
 *
 * Accents come from `SurfaceCard`'s static maps. The page this replaces built
 * them as `bg-dynamic-${feature.color}/10`, which Tailwind's scanner never
 * sees, so every card on the old grid rendered with no accent at all.
 */
const controls: Array<{
  icon: ComponentType<{ className?: string }>;
  title: string;
  description: string;
  accent: SurfaceAccent;
}> = [
  {
    icon: Shield,
    title: 'Encryption in transit',
    description: 'Your browser and our apps talk over HTTPS.',
    accent: 'blue',
  },
  {
    icon: UserCheck,
    title: 'Access control',
    description:
      'Role-based access control, with multi-factor authentication available for your account.',
    accent: 'purple',
  },
  {
    icon: Fingerprint,
    title: 'Account deletion',
    description:
      'You can delete your account yourself from your account settings.',
    accent: 'cyan',
  },
  {
    icon: Eye,
    title: 'Security logging',
    description:
      'Security events, such as failed sign-in attempts, are logged for review.',
    accent: 'yellow',
  },
];

export function DefenceGrid() {
  return (
    <SectionShell
      bloom="blue"
      eyebrow="Controls"
      index="01"
      subtitle="Each control covers a different way things go wrong."
      title="The controls we use"
      width="wide"
    >
      <RevealGroup
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        stagger={0.05}
      >
        {controls.map((control) => (
          <RevealItem className="h-full" key={control.title}>
            <SurfaceCard
              accent={control.accent}
              description={control.description}
              icon={control.icon}
              title={control.title}
            />
          </RevealItem>
        ))}
      </RevealGroup>
    </SectionShell>
  );
}
