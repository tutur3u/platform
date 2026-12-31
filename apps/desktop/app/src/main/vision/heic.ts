import { execFile } from 'node:child_process';
import { PHOTO } from '../../shared/vision/board.ts';
import type { Converted } from '../../shared/vision/heic.ts';
import { LANGUAGE } from '../this-mac/gate.ts';

const SECONDS = 20;
/** A drawn photo is far smaller, so more is a fault. */
const MOST_BACK = 30_000_000;
const TOO_MANY = 'TOO-MANY-PIXELS';

/**
 * One more layer, and no proof: everything that is not named here is allowed. It
 * keeps the converter from the network, from writing files, from reading the
 * folders of a person, from new processes and from steering an app.
 */
const FENCE = `(version 1)
(allow default)
(deny network*)
(deny file-write*)
(deny file-read* (subpath "/Users") (subpath "/Volumes")
  (subpath "/private/tmp") (subpath "/private/var/folders"))
(deny appleevent-send)
(deny process-fork)`;

/**
 * Reads the photo from a pipe and writes a small JPEG to another, turned the
 * right way up. The size is read before anything is drawn. Only the picture goes
 * into the new file, without the place, the camera and the date.
 */
const SCRIPT = `
ObjC.import('Foundation');
ObjC.import('ImageIO');
function run([side, pixels]) {
  const given = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const source = $.CGImageSourceCreateWithData(given, $());
  const at = $.CGImageSourceGetPrimaryImageIndex(source);
  const about = $.CGImageSourceCopyPropertiesAtIndex(source, at, $());
  const size = ObjC.deepUnwrap(ObjC.castRefToObject(about));
  const count = size.PixelWidth * size.PixelHeight;
  if (!(count > 0)) throw new Error('No size');
  if (count > Number(pixels)) throw new Error('${TOO_MANY}');
  // Some versions of macOS draw what they can of a file that is cut off.
  if ($.CGImageSourceGetStatusAtIndex(source, at) !== 0) throw new Error('Not whole');
  const image = $.CGImageSourceCreateThumbnailAtIndex(source, at, $({
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: Number(side),
  }));
  const drawn = $.NSMutableData.data;
  const to = $.CGImageDestinationCreateWithData(drawn, $('public.jpeg'), 1, $());
  $.CGImageDestinationAddImage(to, image, $({
    kCGImageDestinationLossyCompressionQuality: 0.95,
  }));
  if (!$.CGImageDestinationFinalize(to)) throw new Error('Not drawn');
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(drawn);
}`;

export type Convert = (bytes: Uint8Array) => Promise<Converted>;

/**
 * macOS turns a HEIC photo into a JPEG, in a process of its own. It goes through
 * pipes, so no copy of it lies on the disk at any time.
 */
export const convertHeic: Convert = (bytes) =>
  new Promise((resolve) => {
    const child = execFile(
      '/usr/bin/sandbox-exec',
      [
        ...['-p', FENCE, '/usr/bin/osascript', '-l', 'JavaScript'],
        ...['-e', SCRIPT, String(PHOTO.side), String(PHOTO.pixels)],
      ],
      {
        encoding: 'buffer',
        env: LANGUAGE,
        killSignal: 'SIGKILL',
        maxBuffer: MOST_BACK,
        timeout: SECONDS * 1000,
      },
      (error, out, said) => {
        if (!error && out.length > 0) resolve({ bytes: new Uint8Array(out) });
        else if (said.includes(TOO_MANY)) resolve({ why: 'too-many-pixels' });
        else resolve({ why: 'unreadable' });
      }
    );
    // It may end before it has read all. The answer above says so.
    child.stdin?.on('error', () => {});
    child.stdin?.end(bytes);
  });
