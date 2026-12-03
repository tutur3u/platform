export function isTasksRecoveryContext({ project, environment, mode }) {
  return (
    project === 'tasks' && environment === 'production' && mode === 'enforce'
  );
}

/** Only a Tasks rollback may proceed after a coordinator transport failure. */
export function allowTasksRecovery(phase, response, warn = console.warn) {
  if (
    phase !== 'check-tasks-recovery' ||
    response.status !== 0 ||
    response.transportFailure !== true
  ) {
    return false;
  }
  warn(
    '::warning::Tasks recovery proceeding without a lease because the coordinator is unavailable. The writer must still own the active deployment.'
  );
  return true;
}
