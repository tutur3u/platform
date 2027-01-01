import { enCommon } from './en/common';
import { enApps } from './en/apps';
import { enAssistant1 } from './en/assistant-1';
import { enAssistant2 } from './en/assistant-2';
import { enAuth } from './en/auth';
import { enCalendar } from './en/calendar';
import { enChat } from './en/chat';
import { enClasses } from './en/classes';
import { enCms } from './en/cms';
import { enCommandPalette } from './en/command-palette';
import { enConnected } from './en/connected';
import { enConnectedHabits } from './en/connected-habits';
import { enConnectedNotes } from './en/connected-notes';
import { enCrm } from './en/crm';
import { enDashboard } from './en/dashboard';
import { enDocuments } from './en/documents';
import { enDrive } from './en/drive';
import { enEducation } from './en/education';
import { enFinance1 } from './en/finance-1';
import { enFinance2 } from './en/finance-2';
import { enFinanceConnected } from './en/finance-connected';
import { enHomeConnected } from './en/home-connected';
import { enGuest } from './en/guest';
import { enHabitDay } from './en/habit-day';
import { enHabits } from './en/habits';
import { enInventory } from './en/inventory';
import { enLumen } from './en/lumen';
import { enMail } from './en/mail';
import { enMastermind1 } from './en/mastermind-1';
import { enMastermind2 } from './en/mastermind-2';
import { enMastermind3 } from './en/mastermind-3';
import { enMeet } from './en/meet';
import { enNotes } from './en/notes';
import { enNotifications } from './en/notifications';
import { enOffice } from './en/office';
import { enOnboarding } from './en/onboarding';
import { enProductFeedback } from './en/product-feedback';
import { enProfile } from './en/profile';
import { enReminders } from './en/reminders';
import { enSessionPreview } from './en/session-preview';
import { enSecurity } from './en/security';
import { enSettings1 } from './en/settings-1';
import { enSettings2 } from './en/settings-2';
import { enShell } from './en/shell';
import { enStorefront } from './en/storefront';
import { enTasks1 } from './en/tasks-1';
import { enTasks2 } from './en/tasks-2';
import { enTimeTracker } from './en/time-tracker';
import { enUpdates } from './en/updates';
import { enRnExtras } from './en/rn-extras';
import { enScreens1 } from './en/screens-1';
import { enScreens2 } from './en/screens-2';
import { enWorkspace } from './en/workspace';

export const en = {
  ...enCommon,
  ...enApps,
  ...enAssistant1,
  ...enAssistant2,
  ...enAuth,
  ...enCalendar,
  ...enChat,
  ...enClasses,
  ...enCms,
  ...enCommandPalette,
  ...enConnected,
  ...enConnectedHabits,
  ...enConnectedNotes,
  ...enCrm,
  ...enDashboard,
  ...enDocuments,
  ...enDrive,
  ...enEducation,
  ...enFinance1,
  ...enFinance2,
  ...enFinanceConnected,
  ...enHomeConnected,
  ...enGuest,
  ...enHabitDay,
  ...enHabits,
  ...enInventory,
  ...enLumen,
  ...enMail,
  ...enMastermind1,
  ...enMastermind2,
  ...enMastermind3,
  ...enMeet,
  ...enNotes,
  ...enNotifications,
  ...enOffice,
  ...enOnboarding,
  ...enProductFeedback,
  ...enProfile,
  ...enReminders,
  ...enSecurity,
  ...enSessionPreview,
  ...enSettings1,
  ...enSettings2,
  ...enShell,
  ...enStorefront,
  ...enTasks1,
  ...enTasks2,
  ...enTimeTracker,
  ...enUpdates,
  ...enRnExtras,
  ...enScreens1,
  ...enScreens2,
  ...enWorkspace,
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
