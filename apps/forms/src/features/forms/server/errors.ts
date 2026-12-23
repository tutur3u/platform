/** A save failure the author can act on, with the HTTP status it maps to. */
export class FormSaveError extends Error {
  readonly status: 400 | 403 | 404;

  constructor(message: string, status: 400 | 403 | 404) {
    super(message);
    this.name = 'FormSaveError';
    this.status = status;
  }
}

export class FormNotFoundError extends FormSaveError {
  constructor() {
    super('Form not found', 404);
    this.name = 'FormNotFoundError';
  }
}

export class FormTaskAutomationForbiddenError extends FormSaveError {
  constructor() {
    super(
      'Changing automatic task creation requires the manage projects permission',
      403
    );
    this.name = 'FormTaskAutomationForbiddenError';
  }
}

export class FormTaskListUnavailableError extends FormSaveError {
  constructor() {
    super(
      'The selected task list is unavailable. Choose another list or turn off automatic task creation',
      400
    );
    this.name = 'FormTaskListUnavailableError';
  }
}
