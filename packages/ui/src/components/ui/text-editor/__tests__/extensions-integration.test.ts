import { describe, expect, it } from 'vitest';
import { getEditorExtensions } from '../extensions';

describe('Editor Extensions Integration', () => {
  describe('extensions loading', () => {
    it('should configure youtube embeds with a referrer policy', () => {
      const extensions = getEditorExtensions();
      const youtubeExtension = extensions.find((ext) => ext.name === 'youtube');

      expect(youtubeExtension).toBeDefined();
      expect(youtubeExtension?.options.HTMLAttributes.referrerpolicy).toBe(
        'strict-origin-when-cross-origin'
      );
    });
  });

  describe('extension ordering', () => {
    it('should not have duplicate image extensions', () => {
      const extensions = getEditorExtensions();
      const imageExtensions = extensions.filter(
        (ext) => ext.name === 'image' || ext.name === 'imageResize'
      );
      // Should only have one image-related extension
      expect(imageExtensions.length).toBeLessThanOrEqual(1);
    });
  });
});
