/**
 * The Sputnik from the browser tab (`public/sputnik.svg`), drawn in the text colour so it can sit on any background.
 * The glint on the ball takes `--logo-glint` (the background behind the logo), white unless set.
 */
export default function SputnikLogo({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" className={className} aria-hidden>
      <path d="M19 6.5 1 13M20 10 3 23M22 12 9 29M25.5 13 19 31" fill="none" stroke="currentColor" strokeWidth="1.6"
        strokeLinecap="round" />
      <circle cx="24" cy="8" r="7" fill="currentColor" />
      <path d="M24.2 3.8a4.4 4.4 0 0 1 4 4" fill="none" stroke="var(--logo-glint, #fff)" strokeWidth="1.3"
        strokeLinecap="round" />
    </svg>
  );
}
