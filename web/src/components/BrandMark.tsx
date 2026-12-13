export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="brand-mark-svg"
    >
      <path
        d="M5.2 22.8L12.6 5.2H16.6L11.4 17.5L15.4 17.5L13.7 21.3H9.8L9.2 22.8H5.2Z"
        fill="currentColor"
      />
      <path
        d="M17.3 9.2L22.8 22.8H18.4L15.1 14.3L17.3 9.2Z"
        fill="currentColor"
      />
    </svg>
  );
}
