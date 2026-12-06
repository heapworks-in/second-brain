import { getDb } from "@/db/client";
import { listContainers } from "@/domain/containers";
import { serializeContainers } from "@/lib/api";
import { todayLocal } from "@/components/activity/format";
import { daysBetween, sortProjects } from "@/lib/deadline";
import { ProjectCard } from "@/components/tasks/project-card";
import { AreaCard } from "@/components/tasks/area-card";
import { ResourceCard } from "@/components/tasks/resource-card";
import { NewContainerForm } from "@/components/new-container-form";
import { PageHeader, SectionHeading, EmptyState } from "@/components/ui";
import { KIND_ICON } from "@/components/type-icon";
import { RESOURCE_CATEGORIES } from "@/db/enums";
import { titleCase } from "@/lib/format";

export const dynamic = "force-dynamic";

const GRID = "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 min-[1900px]:grid-cols-5 gap-4";

/**
 * Everything you keep work in: projects, areas and resources, one page.
 *
 * They were three pages and three dock slots over three `listContainers` calls that differed
 * only by `kind`, for twelve rows between them. The distinction is worth keeping -- a project
 * finishes, an area is maintained, a resource is collected on -- which is what the three
 * sections are. It was never worth three places to look.
 */
export default function ProjectsPage() {
  const db = getDb();
  const today = todayLocal();
  const now = new Date().getTime();
  const active = { status: "active" } as const;
  const projects = sortProjects(serializeContainers(db, listContainers(db, { kind: "project", ...active })), today);
  const areas = serializeContainers(db, listContainers(db, { kind: "area", ...active }));
  const resources = serializeContainers(db, listContainers(db, { kind: "resource", ...active }));
  // Resources keep their categories: the heading is how a long shelf stays findable, and it
  // was never the thing making this page three pages.
  const byCategory = RESOURCE_CATEGORIES.map((cat) => ({ cat, list: resources.filter((r) => (r.category ?? "other") === cat) })).filter((g) => g.list.length > 0);
  const dueThisWeek = projects.filter((p) => {
    if (!p.deadline) return false;
    const days = daysBetween(today, p.deadline);
    return days >= 0 && days <= 7;
  }).length;
  return (
    <div className="w-full px-6 lg:px-8 pt-8 flex flex-col gap-6">
      <PageHeader
        title="Projects"
        meta={
          <>
            <a href="#projects" className="focus-ring rounded-sm hover:text-fg">
              <span className="font-mono">{projects.length}</span> projects
            </a>
            {", "}
            <a href="#areas" className="focus-ring rounded-sm hover:text-fg">
              <span className="font-mono">{areas.length}</span> areas
            </a>
            {", "}
            <a href="#resources" className="focus-ring rounded-sm hover:text-fg">
              <span className="font-mono">{resources.length}</span> resources
            </a>
            {dueThisWeek > 0 && (
              <>
                {" · "}
                <span className="font-mono">{dueThisWeek}</span> due this week
              </>
            )}
          </>
        }
      />
      <NewContainerForm kinds={["project", "area", "resource"]} />
      <section id="projects" className="flex flex-col gap-2 scroll-mt-8">
        <SectionHeading count={projects.length}>Projects</SectionHeading>
        {projects.length === 0 ? (
          <EmptyState icon={KIND_ICON.project} text="No projects yet. A project is an outcome with a deadline." />
        ) : (
          <div className={GRID}>
            {projects.map((p) => (
              <ProjectCard key={p.id} project={p} today={today} />
            ))}
          </div>
        )}
      </section>
      <section id="areas" className="flex flex-col gap-2 scroll-mt-8">
        <SectionHeading count={areas.length}>Areas</SectionHeading>
        {areas.length === 0 ? (
          <EmptyState icon={KIND_ICON.area} text="No areas yet. An area is something you maintain rather than finish." />
        ) : (
          <div className={GRID}>
            {areas.map((a) => (
              <AreaCard key={a.id} area={a} now={now} />
            ))}
          </div>
        )}
      </section>
      <section id="resources" className="flex flex-col gap-2 scroll-mt-8">
        <SectionHeading count={resources.length}>Resources</SectionHeading>
        {byCategory.length === 0 ? (
          <EmptyState icon={KIND_ICON.resource} text="No resources yet. A resource is a topic you keep collecting on." />
        ) : (
          byCategory.map((g) => (
            <div key={g.cat} className="flex flex-col gap-2">
              <span className="micro">
                {titleCase(g.cat)} <span className="font-mono text-fg-faint">{g.list.length}</span>
              </span>
              <div className={GRID}>
                {g.list.map((r) => (
                  <ResourceCard key={r.id} resource={r} now={now} />
                ))}
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
