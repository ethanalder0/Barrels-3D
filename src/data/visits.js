/* ---------------------------------------------------------------------------
   Visitor counts, by GoatCounter (barrels3d.goatcounter.com). Its script, in
   index.html, only sends what this file asks it to: one count each time the
   app moves to another page. It sets no cookies, and skips localhost.

   A page is its path alone. With the query, every player, game and lineup
   would be a page of its own in the counts.
--------------------------------------------------------------------------- */

let last = null;
const waiting = [];

/* A page waits here until the script has loaded and the tab has been looked
   at, so a link opened in the background and never read is not a visit. */
function send() {
  if (document.visibilityState !== 'visible' || !window.goatcounter?.count) return;
  waiting.splice(0).forEach((page) => window.goatcounter.count(page));
}

/** Count a page, unless it is the one already on screen. */
export function countPage(path) {
  if (path === last) return;
  if (last === null) {
    document.addEventListener('visibilitychange', send);
    document.querySelector('script[data-goatcounter]')?.addEventListener('load', send);
  }
  // Only the first page was reached from another site; '' says the rest were not.
  waiting.push(last === null ? { path } : { path, referrer: '' });
  last = path;
  send();
}
