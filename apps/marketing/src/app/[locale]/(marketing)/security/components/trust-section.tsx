import { FileText, Globe2, ShieldCheck } from '@tuturuuu/icons/lucide';
import type { ComponentType } from 'react';
import { RevealGroup, RevealItem } from '@/components/landing/shared/reveal';
import { SectionShell } from '@/components/landing/shared/section-shell';
import {
  type SurfaceAccent,
  SurfaceCard,
} from '@/components/landing/shared/surface-card';

const commitments: Array<{
  icon: ComponentType<{ className?: string }>;
  title: string;
  description: string;
  accent: SurfaceAccent;
}> = [
  {
    icon: ShieldCheck,
    title: 'Responsible disclosure',
    description:
      'We work with security researchers to disclose vulnerabilities responsibly.',
    accent: 'green',
  },
  {
    icon: Globe2,
    title: 'Public credit',
    description:
      'Researchers whose reports we verify can be listed by name in our security hall of fame.',
    accent: 'blue',
  },
  {
    icon: FileText,
    title: 'Open source',
    description:
      'The code of the platform is public, so anyone can read how these controls work.',
    accent: 'purple',
  },
];

export function TrustSection() {
  return (
    <SectionShell
      bloom="green"
      eyebrow="Commitments"
      index="03"
      subtitle="The code is public, and so are the reports we have credited."
      title="How we work in the open"
    >
      <RevealGroup className="grid gap-3 sm:grid-cols-3" stagger={0.08}>
        {commitments.map((item) => (
          <RevealItem className="h-full" key={item.title}>
            <SurfaceCard
              accent={item.accent}
              description={item.description}
              icon={item.icon}
              size="lg"
              title={item.title}
            />
          </RevealItem>
        ))}
      </RevealGroup>
    </SectionShell>
  );
}
