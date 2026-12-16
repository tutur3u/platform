import { requireNovaRoleManager } from '@/lib/challenge-management-auth';

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireNovaRoleManager();

  return children;
}
