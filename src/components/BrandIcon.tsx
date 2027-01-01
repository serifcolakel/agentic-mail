import type { ReactNode } from "react";
import { Plug, Sparkles, Webhook } from "lucide-react";
import type { Account } from "../types";

export type MailProviderId = "gmail" | "outlook" | "icloud" | "yahoo" | "custom" | "demo";

export function providerForAccount(
  account: Pick<Account, "kind" | "email" | "imap_host">,
): MailProviderId {
  if (account.kind === "demo") return "demo";
  const host = (account.imap_host ?? "").toLowerCase();
  const email = (account.email ?? "").toLowerCase();
  if (
    host.includes("gmail") ||
    host.includes("google") ||
    email.endsWith("@gmail.com") ||
    email.endsWith("@googlemail.com")
  ) {
    return "gmail";
  }
  if (
    host.includes("office365") ||
    host.includes("outlook") ||
    email.endsWith("@outlook.com") ||
    email.endsWith("@hotmail.com") ||
    email.endsWith("@live.com") ||
    email.endsWith("@msn.com")
  ) {
    return "outlook";
  }
  if (
    host.includes("mail.me.com") ||
    email.endsWith("@icloud.com") ||
    email.endsWith("@me.com") ||
    email.endsWith("@mac.com")
  ) {
    return "icloud";
  }
  if (host.includes("yahoo") || email.endsWith("@yahoo.com")) return "yahoo";
  return "custom";
}

export function providerLabel(id: MailProviderId): string {
  switch (id) {
    case "gmail":
      return "Gmail";
    case "outlook":
      return "Outlook / 365";
    case "icloud":
      return "iCloud";
    case "yahoo":
      return "Yahoo";
    case "demo":
      return "Demo";
    default:
      return "IMAP";
  }
}

interface BrandIconProps {
  id: string;
  size?: number;
  className?: string;
}

/**
 * Brand marks for mail providers and integrations. Rendered inline so they
 * work offline and stay crisp at every size.
 */
function IconSvg({
  size,
  className,
  children,
}: {
  size: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function BrandIcon({ id, size = 20, className }: BrandIconProps) {
  const key = id.toLowerCase();

  if (key === "gmail" || key === "google" || key === "gcal" || key === "gdrive") {
    if (key === "gmail")
      return (
        <IconSvg size={size} className={className}>
          <path
            fill="#fff"
            d="M2 6.4 12 13.8 22 6.4v12.1c0 .8-.7 1.5-1.5 1.5h-17C2.7 20 2 19.3 2 18.5V6.4Z"
          />
          <path
            fill="#EA4335"
            d="M2 6.4V5.2c0-1.1 1.2-1.7 2.1-1.1L12 10.6l7.9-6.5C20.8 3.5 22 4.1 22 5.2v1.2l-10 7.4L2 6.4Z"
          />
          <path fill="#4285F4" d="M2 6.4 5.6 9.1V20H3.5A1.5 1.5 0 0 1 2 18.5V6.4Z" />
          <path fill="#34A853" d="M22 6.4 18.4 9.1V20h2.1c.8 0 1.5-.7 1.5-1.5V6.4Z" />
        </IconSvg>
      );
    if (key === "gcal")
      return (
        <IconSvg size={size} className={className}>
          <rect x="3" y="4" width="18" height="17" rx="3" fill="#fff" />
          <path fill="#4285F4" d="M3 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v1.5H3V7Z" />
          <rect x="6" y="2.2" width="2.2" height="5" rx="1.1" fill="#4285F4" />
          <rect x="15.8" y="2.2" width="2.2" height="5" rx="1.1" fill="#4285F4" />
          <rect x="3" y="8.5" width="18" height="12.5" rx="0" fill="#fff" />
          <rect x="3" y="8.5" width="2.4" height="12.5" fill="#4285F4" />
          <rect x="18.6" y="8.5" width="2.4" height="12.5" fill="#34A853" />
          <rect x="3" y="18.6" width="18" height="2.4" rx="0" fill="#FBBC04" />
          <text
            x="12"
            y="16.8"
            textAnchor="middle"
            fontSize="7"
            fontWeight="700"
            fill="#4285F4"
            fontFamily="Arial, Helvetica, sans-serif"
          >
            31
          </text>
        </IconSvg>
      );
    return (
      <IconSvg size={size} className={className}>
        <path fill="#188038" d="M8 3h4L5 15.5H1L8 3Z" />
        <path fill="#FFBA00" d="M12 3h4l7 12.5h-4L12 3Z" />
        <path fill="#1967D2" d="M5 15.5h14l2 5H3l2-5Z" />
      </IconSvg>
    );
  }

  if (key === "outlook" || key === "microsoft")
    return (
      <IconSvg size={size} className={className}>
        <rect x="2" y="2" width="9" height="9" fill="#F25022" />
        <rect x="13" y="2" width="9" height="9" fill="#7FBA00" />
        <rect x="2" y="13" width="9" height="9" fill="#00A4EF" />
        <rect x="13" y="13" width="9" height="9" fill="#FFB900" />
      </IconSvg>
    );

  if (key === "icloud" || key === "apple")
    return (
      <IconSvg size={size} className={className}>
        <path
          fill="#111"
          d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.56-1.702Z"
        />
      </IconSvg>
    );

  if (key === "yahoo")
    return (
      <IconSvg size={size} className={className}>
        <rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="#6001D2" />
        <text
          x="12"
          y="16.6"
          textAnchor="middle"
          fontSize="11"
          fontWeight="800"
          fill="#fff"
          fontFamily="Arial, Helvetica, sans-serif"
        >
          Y!
        </text>
      </IconSvg>
    );

  if (key === "slack")
    return (
      <IconSvg size={size} className={className}>
        <rect x="2.5" y="10" width="8.5" height="4" rx="2" fill="#E01E5A" />
        <rect x="10" y="2.5" width="4" height="8.5" rx="2" fill="#36C5F0" />
        <rect x="13" y="10" width="8.5" height="4" rx="2" fill="#2EB67D" />
        <rect x="10" y="13" width="4" height="8.5" rx="2" fill="#ECB22E" />
        <rect x="10" y="10" width="4" height="4" fill="#fff" opacity="0" />
      </IconSvg>
    );

  if (key === "notion")
    return (
      <IconSvg size={size} className={className}>
        <rect
          x="2.8"
          y="2"
          width="18.4"
          height="20"
          rx="3"
          fill="#fff"
          stroke="#111"
          strokeWidth="1.5"
        />
        <path fill="#111" d="M7.4 6.4h3.1l4.3 8.4V6.4h2.3v11.2h-3.1L9.7 9.2v8.4H7.4V6.4Z" />
      </IconSvg>
    );

  if (key === "linear")
    return (
      <IconSvg size={size} className={className}>
        <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="#5E6AD2" />
        <path
          stroke="#fff"
          strokeWidth="1.7"
          strokeLinecap="round"
          d="M5.8 13.8 13.8 5.8M8.2 17 17 8.2M4.6 10.2 10.2 4.6"
        />
      </IconSvg>
    );

  if (key === "github")
    return (
      <IconSvg size={size} className={className}>
        <path
          fill="#24292F"
          d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12Z"
        />
      </IconSvg>
    );

  if (key === "zoom")
    return (
      <IconSvg size={size} className={className}>
        <rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="#2D8CFF" />
        <path
          fill="#fff"
          d="M5.5 8.4c0-.8.6-1.4 1.4-1.4h6.4c.8 0 1.4.6 1.4 1.4v7.2c0 .8-.6 1.4-1.4 1.4H6.9c-.8 0-1.4-.6-1.4-1.4V8.4Zm9.2 2.2 2.5-1.6c.5-.3 1.1 0 1.1.6v4.8c0 .6-.6.9-1.1.6l-2.5-1.6v-2.8Z"
        />
      </IconSvg>
    );

  if (key === "webhook") return <Webhook width={size} height={size} className={className} />;
  if (key === "demo") return <Sparkles width={size} height={size} className={className} />;
  return <Plug width={size} height={size} className={className} />;
}
