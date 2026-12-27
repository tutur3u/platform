import type {
  FormLogicRuleInput,
  FormQuestionInput,
  FormSectionInput,
  FormSettingsInput,
  FormStudioInput,
  FormThemeInput,
} from './schema';

/** The parts of the web app's `types.ts` that need no server. */
export interface FormDefinitionQuestion extends Omit<
  FormQuestionInput,
  'options' | 'settings'
> {
  id: string;
  sectionId: string;
  settings: FormQuestionInput['settings'];
  options: Array<{
    id: string;
    label: string;
    value: string;
    image: FormQuestionInput['options'][number]['image'];
  }>;
}

export interface FormDefinitionSection extends Omit<
  FormSectionInput,
  'questions'
> {
  id: string;
  questions: FormDefinitionQuestion[];
}

export interface FormDefinition extends Omit<
  FormStudioInput,
  'sections' | 'logicRules' | 'theme' | 'settings'
> {
  id: string;
  wsId: string;
  creatorId: string;
  createdAt: string;
  updatedAt: string;
  sections: FormDefinitionSection[];
  logicRules: Array<FormLogicRuleInput & { id: string }>;
  theme: FormThemeInput;
  settings: FormSettingsInput;
  shareCode?: string | null;
}

export type FormAnswerValue = string | number | string[] | null;
