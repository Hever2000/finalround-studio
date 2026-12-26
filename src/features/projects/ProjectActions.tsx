import { useState } from 'react';
import { es } from '@/core/i18n';
import { lockProject, projectsRepo } from '@/core/db';
import type { Project } from '@/domain/project';
import { DuplicateIcon, EditIcon, TrashIcon } from '@/ui/icons';
import { ConfirmSheet, Sheet, SheetAction } from '@/ui/Sheet';
import { showToast } from '@/ui/toast';
import { RenameSheet } from './RenameSheet';

async function run(action: Promise<unknown>, message?: string): Promise<void> {
  try {
    await action;
    if (message) showToast(message);
  } catch {
    showToast(es.projects.failed);
  }
}

/** Si está abierto en otra pestaña no se toca: lo que se guarde ahí lo pisaría. */
async function change(id: string, action: () => Promise<unknown>, message?: string): Promise<void> {
  const release = await lockProject(id);
  if (!release) return showToast(es.projects.busy);
  await run(action(), message);
  release();
}

export function ProjectActions({ project, onClose }: { project: Project; onClose: () => void }) {
  const [step, setStep] = useState<'menu' | 'rename' | 'delete'>('menu');
  const { id, name } = project;

  if (step === 'rename') return <RenameSheet name={name} onRename={(next) => void change(id, () => projectsRepo.rename(id, next))} onClose={onClose} />;
  if (step === 'delete') {
    return (
      <ConfirmSheet
        title={es.projects.deleteTitle(name)}
        body={es.projects.deleteBody}
        confirmLabel={es.common.delete}
        onClose={onClose}
        onConfirm={() => {
          onClose();
          void change(id, () => projectsRepo.remove(id), es.projects.deleted);
        }}
      />
    );
  }
  return (
    <Sheet title={name} onClose={onClose}>
      <SheetAction icon={<EditIcon />} onClick={() => setStep('rename')}>
        {es.projects.rename}
      </SheetAction>
      <SheetAction
        icon={<DuplicateIcon />}
        onClick={() => {
          onClose();
          void run(projectsRepo.duplicate(id, es.projects.copyName(name)), es.projects.duplicated);
        }}
      >
        {es.projects.duplicate}
      </SheetAction>
      <SheetAction icon={<TrashIcon />} danger onClick={() => setStep('delete')}>
        {es.common.delete}
      </SheetAction>
    </Sheet>
  );
}
