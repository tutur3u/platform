import {
  Copy,
  FilePlus,
  FileText,
  Link2,
  MoreHorizontal,
  Search,
  Upload,
  Users,
  X,
} from '@tuturuuu/icons';
import { Avatar, AvatarFallback } from '@tuturuuu/ui/avatar';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Separator } from '@tuturuuu/ui/separator';
import { Switch } from '@tuturuuu/ui/switch';

// Layout proposals for the standalone Docs home and the share dialog, built
// from shared UI components with QA data. Copy is English-only here; the
// shipped surfaces take it from the EN and VI bundles.
const DOCS = [
  ['Workshop Prep', 'Edited 4 min ago', 'Shared', 'QA'],
  ['QA rubric', 'Edited yesterday', 'Private', 'QA'],
  ['Sprint notes', 'Edited 3 days ago', 'Shared', 'QB'],
  ['Untitled document', 'Edited last week', 'Private', 'QA'],
] as const;

function Home() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search docs" />
        </div>
        <Button variant="outline" size="icon" aria-label="Import Markdown">
          <Upload className="size-4" />
        </Button>
        <Button>
          <FilePlus className="size-4" />
          New doc
        </Button>
      </div>
      <ul className="divide-y rounded-lg border">
        {DOCS.map(([name, edited, access, owner]) => (
          <li
            key={name}
            className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted/50"
          >
            <FileText className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-sm">{name}</p>
              <p className="truncate text-muted-foreground text-xs sm:hidden">
                {edited}
              </p>
            </div>
            <span className="hidden w-36 text-muted-foreground text-xs sm:block">
              {edited}
            </span>
            {access === 'Shared' ? (
              <Users
                className="size-4 text-muted-foreground"
                aria-label="Shared"
              />
            ) : (
              <span className="size-4" />
            )}
            <Avatar className="size-6">
              <AvatarFallback className="text-[10px]">{owner}</AvatarFallback>
            </Avatar>
            <Button variant="ghost" size="icon" className="size-8">
              <MoreHorizontal className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const PEOPLE = [
  ['QA Owner', 'qa-owner@example.com', 'owner', null],
  ['QA Tester 2', 'qa2@example.com', 'editor', 'Workshop meeting'],
  ['QA Tester 3', 'qa3@example.com', 'viewer', null],
] as const;

function Share() {
  return (
    <div className="mx-auto mt-6 w-full max-w-md rounded-xl border bg-popover p-5 shadow-lg">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-semibold text-base">Share “Workshop Prep”</h2>
        <Button variant="ghost" size="icon" className="size-8">
          <X className="size-4" />
        </Button>
      </div>
      <div className="flex gap-2">
        <Input placeholder="Add people by email" className="flex-1" />
        <Select defaultValue="editor">
          <SelectTrigger className="w-28">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="editor">Editor</SelectItem>
            <SelectItem value="viewer">Viewer</SelectItem>
          </SelectContent>
        </Select>
        <Button>Invite</Button>
      </div>
      <ul className="mt-4 flex flex-col gap-3">
        {PEOPLE.map(([name, email, role, meeting]) => (
          <li key={email} className="flex items-center gap-3">
            <Avatar className="size-8">
              <AvatarFallback className="text-xs">
                {name
                  .split(' ')
                  .map((part) => part[0])
                  .join('')
                  .slice(0, 2)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-sm">{name}</p>
              <p className="truncate text-muted-foreground text-xs">
                {meeting ? `${email} · From ${meeting}` : email}
              </p>
            </div>
            {role === 'owner' ? (
              <span className="px-3 text-muted-foreground text-sm">Owner</span>
            ) : (
              <Select defaultValue={role}>
                <SelectTrigger className="h-8 w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="editor">Editor</SelectItem>
                  <SelectItem value="viewer">Viewer</SelectItem>
                  <SelectItem value="remove">Remove access</SelectItem>
                </SelectContent>
              </Select>
            )}
          </li>
        ))}
      </ul>
      <Separator className="my-4" />
      <div className="flex items-center gap-3">
        <Link2 className="size-4 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm">Link access</p>
          <p className="text-muted-foreground text-xs">
            Signed-in people with the link can view
          </p>
        </div>
        <Switch defaultChecked aria-label="Link access" />
      </div>
      <div className="mt-4 flex justify-end">
        <Button variant="outline">
          <Copy className="size-4" />
          Copy link
        </Button>
      </div>
    </div>
  );
}

export function DocsProposalScene({ view }: { view: string | null }) {
  return (
    <div className="min-h-dvh bg-background">
      {view === 'share' ? <Share /> : <Home />}
    </div>
  );
}
