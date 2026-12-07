import { type EditorState, NodeSelection, type Plugin } from '@tiptap/pm/state';
import { toast } from '@tuturuuu/ui/sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __imageExtensionPrivate, CustomImage } from '../image-extension';

// Mock media-utils
vi.mock('../media-utils', async () => {
  const actual = await vi.importActual('../media-utils');
  return {
    ...actual,
    getImageDimensions: vi.fn().mockResolvedValue({ width: 800, height: 600 }),
    getVideoDimensions: vi
      .fn()
      .mockResolvedValue({ width: 1920, height: 1080 }),
  };
});

// Mock the sonner toast
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

describe('ImageExtension', () => {
  let consoleErrorSpy: any;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    vi.clearAllMocks();
  });

  describe('backward compatibility', () => {
    it('should maintain imageResize node type for existing content', () => {
      const extension = CustomImage();
      // ImageResize extension should use 'imageResize' as node name by default
      expect(extension).toBeDefined();
      expect(extension.name).toBe('imageResize');
    });
  });

  describe('configuration', () => {
    it('should disable base64 images', () => {
      const extension = CustomImage();
      expect(extension.options.allowBase64).toBe(false);
    });
  });

  describe('upload handler', () => {
    it('should let a delegated getter clear the configured image upload handler', () => {
      const staleUpload = vi.fn().mockResolvedValue('stale-url');

      expect(
        __imageExtensionPrivate.resolveUploadHandler({
          configuredHandler: staleUpload,
          delegatedGetter: () => undefined,
        })
      ).toBeUndefined();
    });

    it('should fall back to the configured upload handler only without a delegated getter', () => {
      const upload = vi.fn().mockResolvedValue('url');

      expect(
        __imageExtensionPrivate.resolveUploadHandler({
          configuredHandler: upload,
        })
      ).toBe(upload);
    });
  });

  describe('paste handler behavior', () => {
    it('should return false when clipboard has no items', () => {
      const mockUpload = vi.fn().mockResolvedValue('url');
      const extension = CustomImage({ onImageUpload: mockUpload });

      const plugins = extension.config.addProseMirrorPlugins();
      const pastePlugin = plugins.find(
        (p: Plugin) => p.props?.handleDOMEvents?.paste !== undefined
      );

      const mockView = {
        state: { selection: { from: 0, to: 0 } },
        dispatch: vi.fn(),
        dom: document.createElement('div'),
      };
      const mockEvent = {
        clipboardData: null,
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;

      const result = pastePlugin?.props?.handleDOMEvents?.paste(
        mockView as any,
        mockEvent
      );
      expect(result).toBe(false);
    });

    it('should return false when clipboard has no image files', () => {
      const mockUpload = vi.fn().mockResolvedValue('url');
      const extension = CustomImage({ onImageUpload: mockUpload });

      const plugins = extension.config.addProseMirrorPlugins();
      const pastePlugin = plugins.find(
        (p: Plugin) => p.props?.handleDOMEvents?.paste !== undefined
      );

      const mockView = {
        state: { selection: { from: 0, to: 0 } },
        dispatch: vi.fn(),
        dom: document.createElement('div'),
      };
      const mockEvent = {
        clipboardData: {
          items: [{ type: 'text/plain', getAsFile: () => null }],
        },
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;

      const result = pastePlugin?.props?.handleDOMEvents?.paste(
        mockView as any,
        mockEvent
      );
      expect(result).toBe(false);
    });

    it('should block pasted images when delegated upload permission is cleared', () => {
      const staleUpload = vi.fn().mockResolvedValue('stale-url');
      const extension = CustomImage({
        onImageUpload: staleUpload,
        getOnImageUpload: () => undefined,
      });

      const plugins = extension.config.addProseMirrorPlugins();
      const pastePlugin = plugins.find(
        (p: Plugin) => p.props?.handleDOMEvents?.paste !== undefined
      );

      const imageFile = new File(['image'], 'image.png', {
        type: 'image/png',
      });
      const mockView = {
        state: { selection: { from: 0, to: 0 } },
        dispatch: vi.fn(),
        dom: document.createElement('div'),
      };
      const mockEvent = {
        clipboardData: {
          items: [
            {
              type: 'image/png',
              getAsFile: () => imageFile,
            },
          ],
        },
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;

      const result = pastePlugin?.props?.handleDOMEvents?.paste(
        mockView as any,
        mockEvent
      );

      expect(result).toBe(true);
      expect(mockEvent.preventDefault).toHaveBeenCalled();
      expect(staleUpload).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith('Insufficient permissions', {
        description:
          'You do not have permission to upload images in this editor.',
      });
    });
  });

  describe('drop handler behavior', () => {
    it('should return false when no files are dropped', () => {
      const mockUpload = vi.fn().mockResolvedValue('url');
      const extension = CustomImage({ onImageUpload: mockUpload });

      const plugins = extension.config.addProseMirrorPlugins();
      const dropPlugin = plugins.find(
        (p: Plugin) => p.props?.handleDOMEvents?.drop !== undefined
      );

      const mockView = {
        state: { schema: { nodes: {} } },
        dispatch: vi.fn(),
        dom: document.createElement('div'),
        posAtCoords: vi.fn().mockReturnValue({ pos: 0 }),
      };
      const mockEvent = {
        dataTransfer: null,
        clientX: 100,
        clientY: 100,
        preventDefault: vi.fn(),
      } as unknown as DragEvent;

      const result = dropPlugin?.props?.handleDOMEvents?.drop(
        mockView as any,
        mockEvent
      );
      expect(result).toBe(false);
    });

    it('should return false when dropped files are not images or videos', () => {
      const mockUpload = vi.fn().mockResolvedValue('url');
      const extension = CustomImage({ onImageUpload: mockUpload });

      const plugins = extension.config.addProseMirrorPlugins();
      const dropPlugin = plugins.find(
        (p: Plugin) => p.props?.handleDOMEvents?.drop !== undefined
      );

      const mockView = {
        state: { schema: { nodes: {} } },
        dispatch: vi.fn(),
        dom: document.createElement('div'),
        posAtCoords: vi.fn().mockReturnValue({ pos: 0 }),
      };
      const mockEvent = {
        dataTransfer: {
          files: [{ type: 'text/plain', size: 100 }],
        },
        clientX: 100,
        clientY: 100,
        preventDefault: vi.fn(),
      } as unknown as DragEvent;

      const result = dropPlugin?.props?.handleDOMEvents?.drop(
        mockView as any,
        mockEvent
      );
      expect(result).toBe(false);
    });
  });

  describe('coordinate handling', () => {
    it('should return early when coordinates are invalid', () => {
      const mockUpload = vi.fn().mockResolvedValue('url');
      const extension = CustomImage({ onImageUpload: mockUpload });

      const plugins = extension.config.addProseMirrorPlugins();
      const dropPlugin = plugins.find(
        (p: Plugin) => p.props?.handleDOMEvents?.drop !== undefined
      );

      const mockView = {
        state: { schema: { nodes: {} } },
        dispatch: vi.fn(),
        dom: document.createElement('div'),
        posAtCoords: vi.fn().mockReturnValue(null), // Invalid coordinates
      };
      const mockEvent = {
        dataTransfer: {
          files: [{ type: 'image/png', size: 100 }],
        },
        clientX: 100,
        clientY: 100,
        preventDefault: vi.fn(),
      } as unknown as DragEvent;

      const result = dropPlugin?.props?.handleDOMEvents?.drop(
        mockView as any,
        mockEvent
      );
      // Should return true but not process (handled event, early return)
      expect(result).toBe(true);
    });
  });

  describe('keyboard shortcuts', () => {
    it('should return false for non-empty selections (allow default behavior)', () => {
      const extension = CustomImage();
      const shortcuts = extension.config.addKeyboardShortcuts();

      const mockEditor = {
        state: {
          selection: {
            $from: { nodeBefore: null, parent: { isTextblock: false } },
            empty: false, // Non-empty selection
          },
          tr: { delete: vi.fn().mockReturnThis() },
        },
        view: { dispatch: vi.fn() },
      };

      const result = shortcuts.Backspace({ editor: mockEditor as any });
      expect(result).toBe(false);
    });

    it('should return false when node before cursor is not an image', () => {
      const extension = CustomImage();
      const shortcuts = extension.config.addKeyboardShortcuts();

      const mockEditor = {
        state: {
          selection: {
            $from: {
              nodeBefore: { type: { name: 'paragraph' } },
              parent: { isTextblock: true, content: { size: 5 } },
            },
            empty: true,
          },
          tr: { delete: vi.fn().mockReturnThis() },
        },
        view: { dispatch: vi.fn() },
      };

      const result = shortcuts.Backspace({ editor: mockEditor as any });
      expect(result).toBe(false);
    });

    it('should return true (prevent deletion) when backspace after image', () => {
      const extension = CustomImage();
      const shortcuts = extension.config.addKeyboardShortcuts();

      const mockEditor = {
        state: {
          selection: {
            $from: {
              nodeBefore: { type: { name: 'imageResize' } },
              parent: { isTextblock: true, content: { size: 10 } }, // Non-empty paragraph
            },
            empty: true,
          },
          tr: { delete: vi.fn().mockReturnThis() },
        },
        view: { dispatch: vi.fn() },
      };

      const result = shortcuts.Backspace({ editor: mockEditor as any });
      expect(result).toBe(true);
    });

    it('should delete empty paragraph and return true when in empty paragraph after image', () => {
      const extension = CustomImage();
      const shortcuts = extension.config.addKeyboardShortcuts();

      const mockTr = { delete: vi.fn().mockReturnThis() };
      const mockDispatch = vi.fn();

      const mockEditor = {
        state: {
          selection: {
            $from: {
              nodeBefore: { type: { name: 'imageResize' } },
              parent: { isTextblock: true, content: { size: 0 } }, // Empty paragraph
              before: vi.fn().mockReturnValue(5),
              after: vi.fn().mockReturnValue(10),
            },
            empty: true,
          },
          tr: mockTr,
        },
        view: { dispatch: mockDispatch },
      };

      const result = shortcuts.Backspace({ editor: mockEditor as any });
      expect(result).toBe(true);
      expect(mockTr.delete).toHaveBeenCalledWith(5, 10);
      expect(mockDispatch).toHaveBeenCalled();
    });

    it('should also protect base image type from accidental deletion', () => {
      const extension = CustomImage();
      const shortcuts = extension.config.addKeyboardShortcuts();

      const mockEditor = {
        state: {
          selection: {
            $from: {
              nodeBefore: { type: { name: 'image' } }, // Base image type
              parent: { isTextblock: true, content: { size: 5 } },
            },
            empty: true,
          },
          tr: { delete: vi.fn().mockReturnThis() },
        },
        view: { dispatch: vi.fn() },
      };

      const result = shortcuts.Backspace({ editor: mockEditor as any });
      expect(result).toBe(true);
    });
  });

  describe('image resize UI cleanup helpers', () => {
    const createImageNodeDom = () => {
      const nodeDom = document.createElement('div');
      const container = document.createElement('div');
      container.setAttribute(
        'style',
        'position: relative; border: 1px dashed #6C6C6C; width: 320px;'
      );

      const image = document.createElement('img');
      const alignController = document.createElement('div');
      const resizeHandle = document.createElement('div');

      container.appendChild(image);
      container.appendChild(alignController);
      container.appendChild(resizeHandle);
      nodeDom.appendChild(container);

      return { nodeDom, container, image, alignController, resizeHandle };
    };

    it('should clear dashed border and remove controls from image node DOM', () => {
      const { nodeDom, container } = createImageNodeDom();

      __imageExtensionPrivate.clearImageResizeUIFromNodeDom(nodeDom);

      expect(container.getAttribute('style')).toBe(
        'position: relative; width: 320px;'
      );
      expect(container.children.length).toBe(1);
      expect(container.firstElementChild?.tagName).toBe('IMG');
    });

    it('should not throw when node DOM is null', () => {
      expect(() => {
        __imageExtensionPrivate.clearImageResizeUIFromNodeDom(null);
      }).not.toThrow();
    });

    it('should return selected image position for image node selection', () => {
      const imageNode = {
        type: { name: 'imageResize' },
      };

      const state = {
        selection: {
          from: 5,
          node: imageNode,
        },
      } as unknown as EditorState;

      Object.setPrototypeOf(state.selection, NodeSelection.prototype);

      expect(__imageExtensionPrivate.getSelectedImagePos(state)).toBe(5);
    });

    it('should return null for non-image selections', () => {
      const state = {
        selection: {
          from: 3,
          node: { type: { name: 'paragraph' } },
        },
      } as unknown as EditorState;

      Object.setPrototypeOf(state.selection, NodeSelection.prototype);

      expect(__imageExtensionPrivate.getSelectedImagePos(state)).toBeNull();
    });
  });
});
