import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { SiteBanner } from "../types";
import { X, ExternalLink } from "lucide-react";

// Helper to determine whether text should be dark or white based on background hex color
export function getContrastTextColor(hexColor: string): string {
  if (!hexColor) return "#ffffff";
  let hex = hexColor.replace("#", "").trim();
  if (hex.length === 3) {
    hex = hex.split("").map((c) => c + c).join("");
  }
  if (hex.length !== 6) return "#ffffff";

  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);

  // HSP (Highly Sensitive Poo) equation from http://alienryderflex.com/hsp.html
  const hsp = Math.sqrt(0.299 * (r * r) + 0.587 * (g * g) + 0.114 * (b * b));
  return hsp > 165 ? "#111827" : "#ffffff";
}

interface SiteBannersProps {
  banners?: SiteBanner[];
  className?: string;
  isPreview?: boolean;
}

export function SiteBanners({
  banners,
  className = "",
  isPreview = false,
}: SiteBannersProps) {
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => {
    if (isPreview) return [];
    try {
      const stored = sessionStorage.getItem("brickla_dismissed_banners");
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const handleDismiss = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (isPreview) return;
    const next = [...dismissedIds, id];
    setDismissedIds(next);
    try {
      sessionStorage.setItem("brickla_dismissed_banners", JSON.stringify(next));
    } catch {}
  };

  // Only take active banners, max 3, not dismissed (unless in preview)
  const activeBanners = (banners || [])
    .filter((b) => b && b.enabled && b.text && b.text.trim().length > 0)
    .filter((b) => isPreview || !dismissedIds.includes(b.id))
    .slice(0, 3);

  if (activeBanners.length === 0) {
    return null;
  }

  return (
    <div className={`w-full flex flex-col z-30 select-none shadow-xs ${className}`}>
      {activeBanners.map((banner, index) => {
        const bg = banner.bgColor || "#cc0000";
        const textColor = banner.textColor || getContrastTextColor(bg);
        const isExternal = banner.link && (banner.link.startsWith("http://") || banner.link.startsWith("https://"));

        return (
          <div
            key={banner.id || index}
            style={{ backgroundColor: bg, color: textColor }}
            className="w-full min-h-[26px] py-1 px-3 sm:px-6 flex items-center justify-between border-b border-black/15 transition-colors text-[11px] sm:text-xs font-bold tracking-tight"
          >
            {/* Center / Content */}
            <div className="flex-1 flex items-center justify-center text-center px-4 overflow-hidden">
              {banner.link ? (
                isExternal ? (
                  <a
                    href={banner.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline flex items-center gap-1.5 max-w-full truncate"
                    style={{ color: textColor }}
                  >
                    <span className="truncate">{banner.text}</span>
                    <ExternalLink size={12} className="shrink-0 opacity-80" />
                  </a>
                ) : (
                  <Link
                    to={banner.link}
                    className="hover:underline flex items-center gap-1.5 max-w-full truncate"
                    style={{ color: textColor }}
                  >
                    <span className="truncate">{banner.text}</span>
                  </Link>
                )
              ) : (
                <span className="max-w-full truncate">{banner.text}</span>
              )}
            </div>

            {/* Dismiss button */}
            {!isPreview && (
              <button
                type="button"
                onClick={(e) => handleDismiss(banner.id, e)}
                title="Fechar aviso"
                className="shrink-0 p-0.5 rounded opacity-70 hover:opacity-100 hover:bg-black/10 transition-all cursor-pointer ml-1"
                style={{ color: textColor }}
                aria-label="Dismiss banner"
              >
                <X size={13} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
