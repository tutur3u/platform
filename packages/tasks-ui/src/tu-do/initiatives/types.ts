export type InitiativeStatus = 'active' | 'completed' | 'on_hold' | 'cancelled';

export type LinkedProject = {
  id: string;
  name: string;
  status: string | null;
};

export type TaskInitiative = {
  id: string;
  name: string;
  description: string | null;
  status: InitiativeStatus | null;
  created_at: string;
  creator?: {
    id: string;
    display_name: string | null;
    avatar_url: string | null;
  } | null;
  projectsCount: number;
  linkedProjects: LinkedProject[];
};
