import { Link, useNavigate } from 'react-router';
import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { themeStore, toggleTheme } from '@/core/theme';
import { DropOverlay, handOffFiles, useFileDrop, useFilePicker } from '@/features/import';
import { createSavedProject, ProjectLink, useProjects } from '@/features/projects';
import { useSongCount } from '@/features/songs';
import { Button, IconButton } from '@/ui/Button';
import { ForwardIcon, ImportIcon, MoonIcon, MusicIcon, PlusIcon, SunIcon } from '@/ui/icons';
import { Page, SectionTitle } from '@/ui/Page';
import { showToast } from '@/ui/toast';
import { BlocksArt } from './BlocksArt';
import { InstallHint } from './InstallHint';

const RECENT = 4;

export function HomePage() {
  const navigate = useNavigate();
  const recent = useProjects(RECENT);
  const songs = useSongCount();
  const hasRecent = recent !== undefined && recent.projects.length > 0;

  const create = async (files: readonly File[] = []) => {
    try {
      const project = await createSavedProject();
      if (files.length > 0) handOffFiles(project.id, files);
      await navigate(`/editor/${project.id}`, { viewTransition: true });
    } catch {
      showToast(es.projects.failed);
    }
  };
  const importFiles = (files: File[]) => void create(files);
  const { input, pick } = useFilePicker(importFiles);
  const isDropping = useFileDrop(importFiles);

  return (
    <Page>
      {input}
      <div className="mb-8 flex items-center justify-between lg:mb-12">
        <p className="font-display text-lg font-bold">{es.app.name}</p>
        <ThemeToggle />
      </div>
      <div className="grid grid-cols-1 gap-x-16 gap-y-10 lg:grid-cols-2">
        <div>
          <h1 className="font-display text-[min(3.25rem,16.5vw)] leading-[0.92] font-extrabold tracking-tight text-balance lg:text-7xl">{es.home.title}</h1>
          <div className="mt-6 mb-6 grid gap-2.5 sm:max-w-md">
            <Button icon={<PlusIcon />} onClick={() => void create()} className="min-h-15 text-lg">
              {es.home.newProject}
            </Button>
            <Button variant="secondary" icon={<ImportIcon />} onClick={pick} className="min-h-15 text-lg">
              {es.home.importSongs}
            </Button>
          </div>
          <SongsLink count={songs} />
          {recent && songs !== undefined && <InstallHint hasContent={hasRecent || songs > 0} />}
          <p className="max-w-md text-sm text-muted">{es.home.local}</p>
        </div>
        {recent?.projects.length === 0 && (
          <div className="hidden lg:grid">
            <BlocksArt />
          </div>
        )}
        {hasRecent && (
          <section>
            <SectionTitle
              action={
                <Link to="/projects" viewTransition className="inline-flex min-h-11 items-center text-sm font-semibold underline-offset-4 hover:underline">
                  {es.home.seeAll}
                </Link>
              }
            >
              {es.home.recent}
            </SectionTitle>
            <ul className="-mx-3 divide-y divide-line/50">
              {recent.projects.map((project) => (
                <li key={project.id} className="flex">
                  <ProjectLink project={project} analyses={recent.analyses} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {isDropping && <DropOverlay />}
    </Page>
  );
}

/** Lo ya importado, a un toque. */
function SongsLink({ count }: { count: number | undefined }) {
  return (
    <Link to="/songs" viewTransition className="mb-6 flex min-h-16 items-center gap-3 rounded-md border border-line/70 px-4 py-2.5 hover:bg-raised/60 sm:max-w-md">
      <MusicIcon className="size-6 shrink-0 text-muted" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{es.songs.title}</span>
        <span className="block text-sm text-muted">{count === undefined ? '\u00a0' : es.home.songs(count)}</span>
      </span>
      <ForwardIcon className="size-5 shrink-0 text-muted" />
    </Link>
  );
}

function ThemeToggle() {
  const theme = useStore(themeStore, (state) => state.theme);
  return (
    <IconButton label={theme === 'dark' ? es.home.toLight : es.home.toDark} onClick={toggleTheme} className="-mr-2 text-muted">
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </IconButton>
  );
}
