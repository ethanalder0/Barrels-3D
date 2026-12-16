/* The splash is an introduction, so it is shown once: on a browser's first
   visit. After that the app opens straight on Home. Remembered per browser,
   like the rating scale; private mode just sees it each time. */
const WELCOMED_KEY = 'barrels.welcomed';

export function wasWelcomed() {
  try {
    return localStorage.getItem(WELCOMED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markWelcomed() {
  try {
    localStorage.setItem(WELCOMED_KEY, '1');
  } catch {
    /* private mode: the splash shows again next visit, which is harmless */
  }
}
