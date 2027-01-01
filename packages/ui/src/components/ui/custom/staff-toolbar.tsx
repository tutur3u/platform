/**
 * The place for staff-only tools; it renders nothing today. Client providers
 * mount it too, so it has to stay a synchronous component: React can't finish
 * an async one in the browser, and the page around it would never appear.
 */
export function StaffToolbar() {
  return null;
}
