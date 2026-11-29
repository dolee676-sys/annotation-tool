export function Icon({ name }: { name: string }): JSX.Element {
  const paths: Record<string, JSX.Element> = {
    home: (
      <>
        <path d="M3 11l9-8 9 8" />
        <path d="M5 10v10h5v-6h4v6h5V10" />
      </>
    ),
    apps: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.6" />
        <rect x="14" y="3" width="7" height="7" rx="1.6" />
        <rect x="3" y="14" width="7" height="7" rx="1.6" />
        <rect x="14" y="14" width="7" height="7" rx="1.6" />
      </>
    ),
    chip: (
      <>
        <rect x="5" y="5" width="14" height="14" rx="3" />
        <path d="M9 9h6M9 12h6M9 15h3" />
      </>
    ),
    text: (
      <>
        <path d="M4 6h16M4 11h12M4 16h15M4 21h8" />
      </>
    ),
    code: (
      <>
        <path d="M8.5 7.5L4 12l4.5 4.5" />
        <path d="M15.5 7.5L20 12l-4.5 4.5" />
        <path d="M13.5 5l-3 14" />
      </>
    ),
    bars: (
      <>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20v-4" />
      </>
    ),
    info: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 10v6M12 7.2v.2" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3.5 2" />
      </>
    ),
    star: (
      <path d="M12 3.2l2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6-4.3-4.2 6-.9L12 3.2z" />
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      {paths[name] ?? paths.info}
    </svg>
  )
}