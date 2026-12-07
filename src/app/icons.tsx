export const BrandMark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect width="24" height="24" rx="6" fill="var(--accent, #3b82f6)" />
    <path d="M4.2 17.2c2.2-.2 4.3-2.5 5.8-6.4 1.3-3.4 2.7-3.4 4 0 1.5 3.9 3.6 6.2 5.8 6.4" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    <path d="M4.2 17.2h15.6" stroke="rgba(255,255,255,0.45)" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);
