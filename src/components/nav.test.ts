import { describe, it, expect } from "vitest";
import { CAPTURE_ITEM, NAV_ITEMS, SEARCH_ITEM, isNavActive } from "./nav";

describe("NAV_ITEMS", () => {
  it("leads with Home on `g h`", () => {
    expect(NAV_ITEMS[0]).toEqual({ href: "/", label: "Home", shortcut: "g h", icon: "home", section: "pill" });
  });

  it("gives every view its own `g` letter", () => {
    const all = [...NAV_ITEMS, SEARCH_ITEM, CAPTURE_ITEM];
    const letters = all.map((n) => n.shortcut.split(" ")[1]);
    expect(all.every((n) => n.shortcut.startsWith("g "))).toBe(true);
    expect(new Set(letters).size).toBe(letters.length);
  });

  /* The pill carried eighteen links and the visit record was lopsided -- Home, Planner and
     Inbox between them account for most of every page this app has ever opened, and several
     entries were never opened at all. This is the list that earns the pill; everything else
     is one press further away and loses nothing else. */
  it("keeps the pill to the places a day happens", () => {
    expect(NAV_ITEMS.filter((n) => n.section === "pill").map((n) => n.href)).toEqual(["/", "/desk", "/debrief", "/planner", "/inbox"]);
  });

  it("sits Goals first in the sheet, with Review and Log behind it", () => {
    const more = NAV_ITEMS.filter((n) => n.section === "more").map((n) => n.href);
    expect(more.slice(0, 3)).toEqual(["/goals", "/review", "/log"]);
    expect(NAV_ITEMS.find((n) => n.href === "/goals")).toEqual({ href: "/goals", label: "Goals", shortcut: "g g", icon: "goal", section: "more" });
  });

  /* Three entries over one table, differing by `kind`. The kinds still differ; the places to
     look for them no longer do. */
  it("gives areas and resources no entry of their own, because they are sections of Projects", () => {
    const hrefs = NAV_ITEMS.map((n) => n.href);
    expect(hrefs).toContain("/projects");
    expect(hrefs).not.toContain("/areas");
    expect(hrefs).not.toContain("/resources");
  });

  /* Hiding a view from the pill must not take it off the keyboard: the palette and `g <letter>`
     both read this list, so an entry in the sheet is still one chord away. */
  it("keeps a sheet view's shortcut, same as a pill view's", () => {
    expect(NAV_ITEMS.find((n) => n.href === "/settings")?.shortcut).toBe("g ,");
    expect(NAV_ITEMS.every((n) => n.shortcut.length > 0)).toBe(true);
  });
});

describe("isNavActive", () => {
  it("gives a view the routes nested under it", () => {
    expect(isNavActive("/planner", "/planner")).toBe(true);
    expect(isNavActive("/planner/week", "/planner")).toBe(true);
    expect(isNavActive("/plannerish", "/planner")).toBe(false);
  });

  it("keeps Home to itself, though its href prefixes every other", () => {
    expect(isNavActive("/", "/")).toBe(true);
    expect(isNavActive("/inbox", "/")).toBe(false);
  });
});
