import { redirect } from "next/navigation";

/** Areas became a section of Projects; the route stays so older links and bookmarks still land. */
export default function AreasPage() {
  redirect("/projects#areas");
}
