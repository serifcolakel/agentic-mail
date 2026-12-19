interface AppLogoProps {
  size?: number;
  monochrome?: boolean;
}

export function AppLogo({ size = 28, monochrome = false }: AppLogoProps) {
  if (monochrome) {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="60" height="60" rx="16" stroke="currentColor" strokeWidth="2.5" />
        <rect x="13" y="19" width="38" height="26" rx="6" stroke="currentColor" strokeWidth="2.2" />
        <path
          d="M15 22l15.4 11.2a2.8 2.8 0 0 0 3.2 0L49 22"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="shrink-0 drop-shadow-sm"
    >
      <defs>
        <linearGradient
          id="velox-squircle"
          x1="6"
          y1="4"
          x2="58"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#EADFD3" />
          <stop offset="52%" stopColor="#A47C5B" />
          <stop offset="100%" stopColor="#5A4636" />
        </linearGradient>
        <linearGradient
          id="velox-env"
          x1="14"
          y1="18"
          x2="50"
          y2="48"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#FBF8F4" stopOpacity="0.7" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#velox-squircle)" />
      <rect
        x="2.5"
        y="2.5"
        width="59"
        height="59"
        rx="15.5"
        stroke="#FFFFFF"
        strokeOpacity="0.45"
      />
      <rect
        x="13"
        y="19"
        width="38"
        height="26"
        rx="6"
        fill="url(#velox-env)"
        stroke="#FFFFFF"
        strokeOpacity="0.7"
        strokeWidth="1.2"
      />
      <path
        d="M15 22l15.4 11.2a2.8 2.8 0 0 0 3.2 0L49 22"
        stroke="#5A4636"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
