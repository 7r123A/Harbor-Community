export function TapPagesIcon({ size = 18, double = false }: { size?: number; double?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="4" width="7.5" height="16" rx="1.5" fill="currentColor" stroke="none" />
      <rect
        x="13.5"
        y="4"
        width="7.5"
        height="16"
        rx="1.5"
        fill="currentColor"
        stroke="none"
        opacity={double ? 1 : 0.35}
      />
    </svg>
  );
}
