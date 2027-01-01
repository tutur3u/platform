export class HabitTrackerError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = 'HabitTrackerError';
    this.status = status;
    this.code = code;
  }
}
