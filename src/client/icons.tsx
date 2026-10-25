import type { CSSProperties } from 'react';
const paths = {
  moon: <path d="M20.8 13.1A9 9 0 0 1 10.9 3.2 9 9 0 1 0 20.8 13.1Z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  quill: (
    <>
      <path d="M19 3c-8-1-13 4-12 11l3 3c7 1 12-6 9-14Z" />
      <path d="m4 21 11-13M7 15l5-1" />
    </>
  ),
  library: (
    <>
      <rect x="3" y="4" width="5" height="16" rx="1" />
      <rect x="11" y="4" width="4" height="16" rx="1" />
      <path d="m18 5 3 14" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h16M4 17h16" />
      <circle cx="9" cy="7" r="3" />
      <circle cx="15" cy="17" r="3" />
    </>
  ),
  close: <path d="m6 6 12 12M6 18 18 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  download: (
    <>
      <path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4m-4 4 4-4 4 4M5 16v4h14v-4" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H5v18h14V8Zm0 0v5h5M8 13h8M8 17h6" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7" />
    </>
  ),
  rephrase: (
    <>
      <path d="M4 8h12m-3-3 3 3-3 3M20 16H8m3-3-3 3 3 3" />
    </>
  ),
};
export function Icon({
  name,
  size = 18,
  style,
}: {
  name: keyof typeof paths;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      {paths[name]}
    </svg>
  );
}
