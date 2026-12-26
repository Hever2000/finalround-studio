import { useState } from 'react';
import { Link } from 'react-router';
import { es } from '@/core/i18n';
import type { Project } from '@/domain/project';
import { IconButton, buttonClass } from '@/ui/Button';
import { MoreIcon } from '@/ui/icons';
import { EmptyState, Page, PageHeader } from '@/ui/Page';
import { useEntrance } from '@/ui/useEntrance';
import { ProjectActions } from './ProjectActions';
import { ProjectLink } from './ProjectLink';
import { useProjects } from './useProjects';

export function ProjectsPage() {
  const list = useProjects();
  const entrance = useEntrance();
  const [active, setActive] = useState<Project | null>(null);

  return (
    <Page>
      <PageHeader title={es.projects.title} backTo="/" />
      {list?.projects.length === 0 && (
        <EmptyState
          title={es.projects.emptyTitle}
          body={es.projects.emptyBody}
          action={
            <Link to="/" className={buttonClass()}>
              {es.projects.emptyAction}
            </Link>
          }
        />
      )}
      {list && list.projects.length > 0 && (
        <ul className={`-mx-3 grid gap-x-8 lg:grid-cols-2 ${entrance}`}>
          {list.projects.map((project) => (
            <li key={project.id} className="flex min-w-0 items-center border-b border-line/50">
              <ProjectLink project={project} analyses={list.analyses} />
              <IconButton label={es.projects.actions(project.name)} onClick={() => setActive(project)}>
                <MoreIcon />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {active && <ProjectActions project={active} onClose={() => setActive(null)} />}
    </Page>
  );
}
