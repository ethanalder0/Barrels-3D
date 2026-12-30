/** The three bases, filled in where somebody is: `bases` is bits 1, 2 and 4. */
export default function Bases({ bases }) {
  return (
    <svg className="daily__bases" viewBox="0 0 44 30" aria-hidden="true">
      <path data-on={bases & 2 ? '' : undefined} d="M22 2l7 7-7 7-7-7z" />
      <path data-on={bases & 4 ? '' : undefined} d="M11 13l7 7-7 7-7-7z" />
      <path data-on={bases & 1 ? '' : undefined} d="M33 13l7 7-7 7-7-7z" />
    </svg>
  );
}
