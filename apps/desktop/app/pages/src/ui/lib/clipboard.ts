/** The one way Lumen copies text. It says false when nothing was copied and never throws, so look at the answer. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
