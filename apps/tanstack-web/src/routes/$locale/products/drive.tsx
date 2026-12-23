import { createFileRoute } from '@tanstack/react-router';
import {
  Cloud,
  Copy,
  FileSearch,
  FileType2,
  HardDrive,
  History,
  Lock,
  RefreshCcw,
  Share2,
  ShieldCheck,
  Smartphone,
  Users,
} from '@tuturuuu/icons/lucide';
import {
  ProductBadge,
  ProductCard,
  ProductLinkButton,
} from '../../../components/products/product-page-primitives';
import { createPageHead } from '../../../lib/platform/head';

export const Route = createFileRoute('/$locale/products/drive')({
  component: DriveProductPage,
  head: () =>
    createPageHead({
      description:
        'Store, organize, and securely share files with Tuturuuu Drive.',
      title: 'Drive Product',
    }),
});

const features = [
  {
    title: 'Files kept private by default',
    description:
      'Only workspace members with Drive access can open them, unless you send a download link, which works for a limited time.',
    icon: <Lock className="h-6 w-6" />,
  },
  {
    title: 'File Sharing',
    description:
      'Share files and folders with customizable access permissions and links.',
    icon: <Share2 className="h-6 w-6" />,
  },
  {
    title: 'File Search',
    description:
      'Powerful search capabilities to find files quickly across your storage.',
    icon: <FileSearch className="h-6 w-6" />,
  },
  {
    title: 'Cross-Platform',
    description:
      'Access your files from any device with web and mobile applications.',
    icon: <Smartphone className="h-6 w-6" />,
  },
  {
    title: 'Version Control',
    description:
      'Track file changes and restore previous versions when needed.',
    icon: <History className="h-6 w-6" />,
  },
  {
    title: 'File Organization',
    description:
      'Smart organization tools with folders, tags, and metadata management.',
    icon: <FileType2 className="h-6 w-6" />,
  },
];

const useCases = [
  {
    title: 'Business Storage',
    items: [
      'Document management',
      'Team file sharing',
      'Backup solutions',
      'Client file delivery',
    ],
  },
  {
    title: 'Collaboration',
    items: [
      'Project file sharing',
      'Real-time co-editing',
      'File commenting',
      'Access control',
    ],
  },
  {
    title: 'Data Management',
    items: [
      'File versioning',
      'Audit trails',
      'Data retention',
      'Recovery options',
    ],
  },
];

export default function DriveProductPage() {
  return (
    <div className="container mx-auto mt-8 flex max-w-6xl flex-col gap-6 px-3 py-16 lg:gap-14 lg:py-24">
      {/* Hero Section */}
      <div className="mb-16 text-center">
        <ProductBadge className="mb-4">Drive</ProductBadge>
        <h1 className="mb-4 font-bold text-4xl">
          Your files, where the rest of the work is
        </h1>
        <p className="mx-auto max-w-2xl text-lg text-muted-foreground">
          Storage that sits inside the workspace, so a file, the task it belongs
          to and the person who needs it are never three products apart.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-4 sm:flex-row">
          <ProductLinkButton
            href="https://drive.tuturuuu.com"
            rel="noopener noreferrer"
            target="_blank"
          >
            Open Drive
          </ProductLinkButton>
          <ProductLinkButton href="/contact">Talk to us</ProductLinkButton>
        </div>
      </div>

      {/* Trust Section */}
      <section className="mb-24">
        <ProductCard className="border-primary bg-primary/5 p-8">
          <div className="mx-auto flex max-w-4xl flex-col items-center gap-4 text-center">
            <ShieldCheck className="h-12 w-12 text-primary" />
            <h2 className="font-bold text-2xl">Access Control</h2>
            <p className="text-muted-foreground">
              Workspace roles and permissions decide who can see and change your
              files.
            </p>
          </div>
        </ProductCard>
      </section>

      {/* Features Grid */}
      <section className="mb-24">
        <h2 className="mb-12 text-center font-bold text-3xl">
          Powerful Features
        </h2>
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {features.map((feature) => (
            <ProductCard key={feature.title} className="p-6">
              <div className="mb-4 flex items-center gap-3">
                <div className="text-primary">{feature.icon}</div>
                <h3 className="font-semibold text-xl">{feature.title}</h3>
              </div>
              <p className="text-muted-foreground">{feature.description}</p>
            </ProductCard>
          ))}
        </div>
      </section>

      {/* Use Cases */}
      <section className="mb-24">
        <h2 className="mb-12 text-center font-bold text-3xl">Use Cases</h2>
        <div className="grid gap-8 md:grid-cols-3">
          {useCases.map((useCase) => (
            <ProductCard key={useCase.title} className="p-6">
              <HardDrive className="mb-4 h-8 w-8 text-primary" />
              <h3 className="mb-4 font-semibold text-xl">{useCase.title}</h3>
              <ul className="space-y-2 text-muted-foreground">
                {useCase.items.map((item) => (
                  <li key={item} className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    {item}
                  </li>
                ))}
              </ul>
            </ProductCard>
          ))}
        </div>
      </section>

      {/* Cloud Features Section */}
      <section className="mb-24">
        <ProductCard className="overflow-hidden">
          <div className="grid md:grid-cols-2">
            <div className="flex flex-col justify-center gap-4 border-border border-b p-8 md:border-r md:border-b-0">
              <Cloud className="h-8 w-8 text-primary" />
              <h3 className="font-bold text-2xl">Cloud-Native</h3>
              <p className="text-muted-foreground">
                Built for the cloud with automatic backups, scalable storage,
                and always-on availability.
              </p>
            </div>
            <div className="flex flex-col justify-center gap-4 p-8">
              <RefreshCcw className="h-8 w-8 text-primary" />
              <h3 className="font-bold text-2xl">Seamless Sync</h3>
              <p className="text-muted-foreground">
                Keep your files in sync across all devices with real-time
                updates and offline access.
              </p>
            </div>
          </div>
        </ProductCard>
      </section>

      {/* Additional Features Section */}
      <section className="mb-24">
        <h2 className="mb-12 text-center font-bold text-3xl">
          Collaboration Tools
        </h2>
        <div className="grid gap-6 md:grid-cols-2">
          <ProductCard className="p-6">
            <Users className="mb-4 h-8 w-8 text-primary" />
            <h3 className="mb-2 font-bold text-xl">Team Workspace</h3>
            <p className="text-muted-foreground">
              Create shared spaces for teams to collaborate on files and
              projects efficiently.
            </p>
          </ProductCard>
          <ProductCard className="p-6">
            <Copy className="mb-4 h-8 w-8 text-primary" />
            <h3 className="mb-2 font-bold text-xl">File Management</h3>
            <p className="text-muted-foreground">
              Advanced file management with custom metadata, tags, and automated
              workflows.
            </p>
          </ProductCard>
        </div>
      </section>
    </div>
  );
}
