interface Part {
  type: string;
  children?: Part[];
}
function leaveOutHtml(part: Part) {
  part.children = part.children?.filter(({ type }) => type !== 'html');
  part.children?.forEach(leaveOutHtml);
}

/**
 * For the end of `remarkPlugins`: it comes before anything is drawn. Streamdown's
 * own `skipHtml` finds nothing, because its plugins turn tags into elements first.
 */
export const withoutHtml = () => leaveOutHtml;
