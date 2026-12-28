/**
 * Pictures cannot be created at the moment. Mira is not offered the tool
 * (`MIRA_UNAVAILABLE_TOOLS`); a call that still arrives gets this answer
 * without contacting a provider or touching credits.
 */
export async function executeGenerateImage() {
  return {
    success: false,
    code: 'image_generation_unavailable',
    error: 'Pictures are not available at the moment. You were not charged.',
  };
}
