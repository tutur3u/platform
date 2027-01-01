import type { Messages } from './en';
import { viCommon } from './vi/common';
import { viApps } from './vi/apps';
import { viAssistant1 } from './vi/assistant-1';
import { viAssistant2 } from './vi/assistant-2';
import { viAuth } from './vi/auth';
import { viCalendar } from './vi/calendar';
import { viChat } from './vi/chat';
import { viClasses } from './vi/classes';
import { viCms } from './vi/cms';
import { viCommandPalette } from './vi/command-palette';
import { viConnected } from './vi/connected';
import { viConnectedHabits } from './vi/connected-habits';
import { viConnectedNotes } from './vi/connected-notes';
import { viCrm } from './vi/crm';
import { viDashboard } from './vi/dashboard';
import { viDocuments } from './vi/documents';
import { viDrive } from './vi/drive';
import { viEducation } from './vi/education';
import { viFinance1 } from './vi/finance-1';
import { viFinance2 } from './vi/finance-2';
import { viFinanceConnected } from './vi/finance-connected';
import { viHomeConnected } from './vi/home-connected';
import { viGuest } from './vi/guest';
import { viHabitDay } from './vi/habit-day';
import { viHabits } from './vi/habits';
import { viInventory } from './vi/inventory';
import { viLumen } from './vi/lumen';
import { viMail } from './vi/mail';
import { viMastermind1 } from './vi/mastermind-1';
import { viMastermind2 } from './vi/mastermind-2';
import { viMastermind3 } from './vi/mastermind-3';
import { viMeet } from './vi/meet';
import { viNotes } from './vi/notes';
import { viNotifications } from './vi/notifications';
import { viOffice } from './vi/office';
import { viOnboarding } from './vi/onboarding';
import { viProductFeedback } from './vi/product-feedback';
import { viProfile } from './vi/profile';
import { viReminders } from './vi/reminders';
import { viSessionPreview } from './vi/session-preview';
import { viSecurity } from './vi/security';
import { viSettings1 } from './vi/settings-1';
import { viSettings2 } from './vi/settings-2';
import { viShell } from './vi/shell';
import { viStorefront } from './vi/storefront';
import { viTasks1 } from './vi/tasks-1';
import { viTasks2 } from './vi/tasks-2';
import { viTimeTracker } from './vi/time-tracker';
import { viUpdates } from './vi/updates';
import { viRnExtras } from './vi/rn-extras';
import { viScreens1 } from './vi/screens-1';
import { viScreens2 } from './vi/screens-2';
import { viWorkspace } from './vi/workspace';

export const vi = {
  ...viCommon,
  ...viApps,
  ...viAssistant1,
  ...viAssistant2,
  ...viAuth,
  ...viCalendar,
  ...viChat,
  ...viClasses,
  ...viCms,
  ...viCommandPalette,
  ...viConnected,
  ...viConnectedHabits,
  ...viConnectedNotes,
  ...viCrm,
  ...viDashboard,
  ...viDocuments,
  ...viDrive,
  ...viEducation,
  ...viFinance1,
  ...viFinance2,
  ...viFinanceConnected,
  ...viHomeConnected,
  ...viGuest,
  ...viHabitDay,
  ...viHabits,
  ...viInventory,
  ...viLumen,
  ...viMail,
  ...viMastermind1,
  ...viMastermind2,
  ...viMastermind3,
  ...viMeet,
  ...viNotes,
  ...viNotifications,
  ...viOffice,
  ...viOnboarding,
  ...viProductFeedback,
  ...viProfile,
  ...viReminders,
  ...viSecurity,
  ...viSessionPreview,
  ...viSettings1,
  ...viSettings2,
  ...viShell,
  ...viStorefront,
  ...viTasks1,
  ...viTasks2,
  ...viTimeTracker,
  ...viUpdates,
  ...viRnExtras,
  ...viScreens1,
  ...viScreens2,
  ...viWorkspace,
} as const satisfies Messages;
