/** Send some text on: the phone's own share sheet, or copied. Says 'shared', 'copied', or null when neither could be done. */
export async function send(text) {
  if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'shared'; // he closed it again: nothing to say
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return copyOld(text) ? 'copied' : null;
  }
}

/** The old way, which also works on a page that is not https: a copy of the site on the home network. */
function copyOld(text) {
  const box = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  box.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.append(box);
  box.select();
  box.setSelectionRange(0, text.length);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    box.remove();
  }
}
