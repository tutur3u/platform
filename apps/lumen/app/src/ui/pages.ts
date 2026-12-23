/**
 * Everything the first page does not need, in one file that is read right after the start.
 * One file each would split what they share into dozens of small ones, which open slower than they save.
 */
export { ChatView } from './components/chat-view';
export { CollectionPage } from './components/collection-page';
export { GraphView } from './components/graph-view';
export { SettingsView } from './components/settings-view';
export { BenchmarkView } from './routes/benchmark';
export { CalendarView } from './routes/calendar';
export { ActivityView } from './routes/explorer/activity';
export { AllRecords } from './routes/explorer/all-records';
export { SourcesView } from './routes/explorer/sources';
export { NotesView } from './routes/notes';
export { TasksView } from './routes/tasks';
