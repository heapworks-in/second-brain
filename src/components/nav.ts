export type IconName = "debrief" | "home" | "planner" | "inbox" | "goal" | "review" | "log" | "project" | "area" | "resource" | "people" | "activity" | "library" | "archive" | "search" | "capture" | "help" | "desk" | "settings" | "tracker";

export interface NavItem {
  href: string;
  label: string;
  shortcut: string;
  icon: IconName;
  badge?: "inbox" | "activity" | "desk";
  /**
   * Whether the pill carries it, or the sheet behind More does.
   *
   * Eighteen links were on the pill at once and the record of which ones got opened was
   * lopsided: Home, Planner and Inbox account for most of every visit this app has ever had,
   * and six of the eighteen were never opened once. A dock of everything is a dock you read
   * rather than aim at, so `pill` is the places a day actually happens and `more` is everything
   * else -- still one press away, still on its own `g` letter, still in the palette.
   */
  section: "pill" | "more";
}

/** Order is the dock order. Every entry has a `g` + letter shortcut. */
export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Home", shortcut: "g h", icon: "home", section: "pill" },
  // "desK": `g d` belongs to the Planner, and the desk earns a place beside it — Home is the
  // quick view of everything, this is where things get decided.
  { href: "/desk", label: "Desk", shortcut: "g k", icon: "desk", badge: "desk", section: "pill" },
  // Next to the Desk because it is the other half of the same loop: the desk is what this
  // machine noticed, the debrief is the work it cannot see -- a job on another laptop, whose
  // data cannot leave it, recounted by the only channel that is allowed to cross.
  { href: "/debrief", label: "Debrief", shortcut: "g f", icon: "debrief", section: "pill" },
  { href: "/planner", label: "Planner", shortcut: "g d", icon: "planner", section: "pill" },
  { href: "/inbox", label: "Inbox", shortcut: "g i", icon: "inbox", badge: "inbox", section: "pill" },
  { href: "/goals", label: "Goals", shortcut: "g g", icon: "goal", section: "more" },
  { href: "/review", label: "Review", shortcut: "g w", icon: "review", section: "more" },
  { href: "/log", label: "Log", shortcut: "g o", icon: "log", section: "more" },
  // Projects, areas and resources are one page: three sections of the same table, twelve rows
  // between them, and three separate dock slots for the privilege.
  { href: "/projects", label: "Projects", shortcut: "g p", icon: "project", section: "more" },
  { href: "/people", label: "People", shortcut: "g e", icon: "people", section: "more" },
  { href: "/trackers", label: "Trackers", shortcut: "g b", icon: "tracker", section: "more" },
  { href: "/activity", label: "Activity", shortcut: "g t", icon: "activity", badge: "activity", section: "more" },
  { href: "/library", label: "Library", shortcut: "g l", icon: "library", section: "more" },
  { href: "/archive", label: "Archive", shortcut: "g x", icon: "archive", section: "more" },
  { href: "/settings", label: "Settings", shortcut: "g ,", icon: "settings", section: "more" },
  { href: "/help", label: "Help", shortcut: "g u", icon: "help", section: "more" },
];

/** Search and Capture are dock buttons rather than links, and keep their shortcuts and palette entries. */
export const SEARCH_ITEM: NavItem = { href: "/search", label: "Search", shortcut: "g s", icon: "search", section: "more" };
export const CAPTURE_ITEM: NavItem = { href: "/capture", label: "Capture", shortcut: "g c", icon: "capture", section: "more" };

/**
 * Whether a nav entry owns the open page. Home is the one href that is a prefix of every other,
 * so it matches only itself; the rest also claim what sits under them.
 */
export function isNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
