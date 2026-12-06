export type IconName = "debrief" | "home" | "planner" | "inbox" | "goal" | "review" | "log" | "project" | "area" | "resource" | "people" | "activity" | "library" | "archive" | "search" | "capture" | "help" | "desk" | "settings" | "tracker";

/** The heading a view sits under in the sheet, in the order the sheet lists them. */
export const NAV_GROUPS = ["day", "direction", "collections", "machine"] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

export const GROUP_LABEL: Record<NavGroup, string> = {
  day: "The day",
  direction: "Direction",
  collections: "Collections",
  machine: "This machine",
};

export interface NavItem {
  href: string;
  label: string;
  shortcut: string;
  icon: IconName;
  badge?: "inbox" | "activity" | "desk";
  /** Which heading it belongs under. Everything the sheet can list has one. */
  group: NavGroup;
  /**
   * Whether the pill carries it, or the sheet behind More does.
   *
   * Eighteen links were on the pill at once and the record of which ones got opened was
   * lopsided: Home, Planner and Inbox account for most of every visit this app has ever had,
   * and six of the eighteen were never opened once. A dock of everything is a dock you read
   * rather than aim at, so `pill` is the places a day actually happens and `more` is everything
   * else -- still one press away, still on its own `g` letter, still in the palette.
   *
   * `none` is for the entries the dock does not place at all: the two buttons, and the views
   * that are a section of another page. They are here because the palette and the `g` letters
   * read this list, and dropping them from it would be the one thing that loses a capability.
   */
  section: "pill" | "more" | "none";
}

/** Order is the dock order. Every entry has a `g` + letter shortcut. */
export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Home", shortcut: "g h", icon: "home", group: "day", section: "pill" },
  // "desK": `g d` belongs to the Planner, and the desk earns a place beside it — Home is the
  // quick view of everything, this is where things get decided.
  { href: "/desk", label: "Desk", shortcut: "g k", icon: "desk", badge: "desk", group: "day", section: "pill" },
  // Next to the Desk because it is the other half of the same loop: the desk is what this
  // machine noticed, the debrief is the work it cannot see -- a job on another laptop, whose
  // data cannot leave it, recounted by the only channel that is allowed to cross.
  { href: "/debrief", label: "Debrief", shortcut: "g f", icon: "debrief", group: "day", section: "pill" },
  { href: "/planner", label: "Planner", shortcut: "g d", icon: "planner", group: "day", section: "pill" },
  { href: "/inbox", label: "Inbox", shortcut: "g i", icon: "inbox", badge: "inbox", group: "day", section: "pill" },
  { href: "/goals", label: "Goals", shortcut: "g g", icon: "goal", group: "direction", section: "more" },
  { href: "/review", label: "Review", shortcut: "g w", icon: "review", group: "direction", section: "more" },
  { href: "/log", label: "Log", shortcut: "g o", icon: "log", group: "direction", section: "more" },
  // Projects, areas and resources are one page: three sections of the same table, twelve rows
  // between them, and three separate dock slots for the privilege.
  { href: "/projects", label: "Projects", shortcut: "g p", icon: "project", group: "collections", section: "more" },
  { href: "/people", label: "People", shortcut: "g e", icon: "people", group: "collections", section: "more" },
  { href: "/trackers", label: "Trackers", shortcut: "g b", icon: "tracker", group: "collections", section: "more" },
  { href: "/activity", label: "Activity", shortcut: "g t", icon: "activity", badge: "activity", group: "machine", section: "more" },
  { href: "/library", label: "Library", shortcut: "g l", icon: "library", group: "collections", section: "more" },
  { href: "/archive", label: "Archive", shortcut: "g x", icon: "archive", group: "collections", section: "more" },
  { href: "/settings", label: "Settings", shortcut: "g ,", icon: "settings", group: "machine", section: "more" },
  { href: "/help", label: "Help", shortcut: "g u", icon: "help", group: "machine", section: "more" },
];

/** Search and Capture are dock buttons rather than links, and keep their shortcuts and palette entries. */
export const SEARCH_ITEM: NavItem = { href: "/search", label: "Search", shortcut: "g s", icon: "search", group: "day", section: "none" };
export const CAPTURE_ITEM: NavItem = { href: "/capture", label: "Capture", shortcut: "g c", icon: "capture", group: "day", section: "none" };

/**
 * Views that are a section of another page, and keep their own way in.
 *
 * Areas and Resources became sections of Projects. A section is not worth a row in the sheet --
 * that would put back the three places to look the merge removed -- but `g a` and `g r` were
 * real, and a list that answers "areas" is how anyone finds a thing they half-remember. So they
 * stay addressable here, by keystroke and in the palette, and land on the heading they name.
 */
export const SECTION_ITEMS: NavItem[] = [
  { href: "/projects#areas", label: "Areas", shortcut: "g a", icon: "area", group: "collections", section: "none" },
  { href: "/projects#resources", label: "Resources", shortcut: "g r", icon: "resource", group: "collections", section: "none" },
];

/** Everything with a `g` letter: what the palette lists and what the shortcuts resolve against. */
export const ALL_ITEMS: NavItem[] = [...NAV_ITEMS, SEARCH_ITEM, CAPTURE_ITEM, ...SECTION_ITEMS];

/**
 * Whether a nav entry owns the open page. Home is the one href that is a prefix of every other,
 * so it matches only itself; the rest also claim what sits under them.
 */
export function isNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
