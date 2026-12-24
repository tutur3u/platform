/**
 * Runs on a Mac in a process of its own, with the scripting that comes with the system. It gets the bytes of one file on its
 * input and answers with a line of JSON for each page. Nothing about the file, not even its name, is ever part of this text.
 * Arguments: `picture` or `pdf`, the longest side a page is drawn with, and the pages.
 */
export const VISION_SCRIPT = `ObjC.import('Foundation'); ObjC.import('AppKit'); ObjC.import('Vision'); ObjC.import('Quartz'); ObjC.import('unistd');
function run(given) {
  const kind = given[0], side = Number(given[1]), pages = given[2].split(',').map(Number);
  const say = (value) => $.NSFileHandle.fileHandleWithStandardOutput.writeData($(JSON.stringify(value) + '\\n').dataUsingEncoding(4));
  const parent = Number($.getppid());
  // Ends this process when nobody else can any more. Lumen itself stops it much sooner.
  $.alarm(300);
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const known = ObjC.deepUnwrap($.VNRecognizeTextRequest.alloc.init.supportedRecognitionLanguagesAndReturnError($())) || [];
  const languages = ['vi-VT', 'en-US'].filter((language) => known.indexOf(language) >= 0);
  // A picture is turned upright by what its file says about the camera.
  const read = (page, bytes) => {
    const request = $.VNRecognizeTextRequest.alloc.init;
    request.recognitionLevel = 0;
    request.usesLanguageCorrection = true;
    request.recognitionLanguages = $(languages);
    const problem = Ref();
    if (!$.VNImageRequestHandler.alloc.initWithDataOptions(bytes, $({})).performRequestsError($([request]), problem)) return say({ page, error: 'data_media_extract_failed' });
    const lines = [];
    const found = request.results;
    for (let at = 0; at < Number(found.count); at += 1) {
      const seen = found.objectAtIndex(at), best = seen.topCandidates(1).objectAtIndex(0), box = seen.boundingBox;
      lines.push([ObjC.unwrap(best.string), Number(best.confidence), box.origin.x, 1 - box.origin.y - box.size.height, box.size.width, box.size.height]);
    }
    say({ page, lines });
  };
  if (kind === 'picture') return read(1, data);
  const pdf = $.PDFDocument.alloc.initWithData(data);
  for (const number of pages) {
    if (Number($.getppid()) !== parent) return;
    // One page that cannot be drawn does not take the next ones along.
    try {
      const page = pdf.pageAtIndex(number - 1);
      // Drawn as it is shown, with its turn and its stamps. 300 points to the inch are enough for small print.
      const size = page.boundsForBox(1).size;
      const scale = Math.min(side / Math.max(size.width, size.height), 300 / 72);
      read(number, page.thumbnailOfSizeForBox($.NSMakeSize(size.width * scale, size.height * scale), 1).TIFFRepresentation);
    } catch (problem) { say({ page: number, error: 'data_media_extract_failed' }); }
  }
}`;
