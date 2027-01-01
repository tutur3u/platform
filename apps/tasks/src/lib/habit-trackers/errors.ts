export class HabitTrackerError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'HabitTrackerError';
    this.status = status;
  }
}
