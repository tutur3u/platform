// Whether a signed Nightly may still go out. No workflow offers one through the
// service here, so the answer is always no. The test place never asks.
export async function mayStillGoOut() {
  throw new Error('Nothing is offered through the service yet');
}
