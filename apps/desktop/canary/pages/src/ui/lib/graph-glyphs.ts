/** The drawing of an icon, in its own 24 by 24 square, so a canvas can use it. */
export function readGlyph(icon: Element): Path2D {
  const glyph = new Path2D();
  for (const part of icon.children) {
    const read = (name: string) => Number(part.getAttribute(name) ?? 0);
    const corners = () => (part.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
    switch (part.tagName) {
      case 'path': glyph.addPath(new Path2D(part.getAttribute('d') ?? '')); break;
      case 'circle': glyph.moveTo(read('cx') + read('r'), read('cy')); glyph.arc(read('cx'), read('cy'), read('r'), 0, Math.PI * 2); break;
      case 'ellipse': glyph.moveTo(read('cx') + read('rx'), read('cy')); glyph.ellipse(read('cx'), read('cy'), read('rx'), read('ry'), 0, 0, Math.PI * 2); break;
      case 'rect': glyph.roundRect(read('x'), read('y'), read('width'), read('height'), read('rx') || read('ry')); break;
      case 'line': glyph.moveTo(read('x1'), read('y1')); glyph.lineTo(read('x2'), read('y2')); break;
      case 'polyline': case 'polygon': {
        const points = corners();
        for (let index = 0; index + 1 < points.length; index += 2) {
          if (index) glyph.lineTo(points[index]!, points[index + 1]!); else glyph.moveTo(points[0]!, points[1]!);
        }
        if (part.tagName === 'polygon') glyph.closePath();
      }
    }
  }
  return glyph;
}
