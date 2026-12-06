"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import type { Icon as Glyph } from "@phosphor-icons/react";
import { isNavActive, type IconName, type NavItem } from "../nav";
import { Kbd } from "../ui";

/** The views the pill does not carry, listed above it. */
export function DockSheet({
  items,
  icons,
  pathname,
  dot,
  onClose,
  onNavigate,
}: {
  items: NavItem[];
  icons: Record<IconName, Glyph>;
  pathname: string;
  /** Whether a row needs noticing -- the same dot the pill would have shown for it. */
  dot?(item: NavItem): boolean;
  /** Escape or a dismiss: the sheet closes and hands focus back to the More button. */
  onClose(): void;
  /** A row was taken: the sheet closes and leaves focus to the page being navigated to. */
  onNavigate(): void;
}) {
  const reduce = useReducedMotion();
  const firstRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Anchored to the pill's right edge, which is where the More button sits at either width:
  // centred, a list hanging off a wide pill reads as belonging to no button in particular.
  return (
    <div className="absolute bottom-full right-0 mb-3">
      <motion.ul
        role="list"
        aria-label="More views"
        initial={reduce ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduce ? 0 : 0.15 }}
        className="panel rounded-lg list-none m-0 p-1.5 w-56 flex flex-col gap-0.5"
      >
        {items.map((item, i) => {
          const Icon = icons[item.icon];
          const active = isNavActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                ref={i === 0 ? firstRef : undefined}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={onNavigate}
                className={`focus-ring flex items-center gap-3 h-11 px-3 rounded-md text-[13px] ${
                  active ? "bg-layer-3 text-violet-bright" : "text-fg-muted hover:text-fg hover:bg-layer-2"
                }`}
              >
                <Icon size={20} weight="duotone" aria-hidden />
                <span className="flex-1 truncate">{item.label}</span>
                {dot?.(item) && <span className="size-1.5 rounded-full bg-danger" aria-hidden />}
                <Kbd>{item.shortcut}</Kbd>
              </Link>
            </li>
          );
        })}
      </motion.ul>
    </div>
  );
}
