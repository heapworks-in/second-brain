import { redirect } from "next/navigation";

/** Resources became a section of Projects; the route stays so older links and bookmarks still land. */
export default function ResourcesPage() {
  redirect("/projects#resources");
}
