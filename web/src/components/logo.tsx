import { useId } from "react";

// patchit's mark: a tag with its hole punched and three ranked bars, cut out in one colour
export function Logo({ className }: { className?: string }) {
  const cut = useId();
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden focusable="false">
      <mask id={cut} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
        <rect width="32" height="32" fill="#fff" />
        <circle cx="9.6" cy="16" r="2.2" fill="#000" />
        <rect x="14" y="10.4" width="12" height="2.8" rx="1.4" fill="#000" />
        <rect x="14" y="14.6" width="8.6" height="2.8" rx="1.4" fill="#000" />
        <rect x="14" y="18.8" width="5.2" height="2.8" rx="1.4" fill="#000" />
      </mask>
      <path
        mask={`url(#${cut})`}
        fill="currentColor"
        d="M10.4 5.5h16.1a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3H10.4a2.6 2.6 0 0 1-2-.94l-5.9-7.1a2.4 2.4 0 0 1 0-3.08l5.9-7.1a2.6 2.6 0 0 1 2-.94Z"
      />
    </svg>
  );
}
