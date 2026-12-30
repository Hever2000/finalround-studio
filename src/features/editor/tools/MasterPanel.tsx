import { es } from '@/core/i18n';
import { updateMaster } from '@/domain/operations';
import { LIMITS } from '@/domain/project';
import { Stepper } from '@/ui/Stepper';
import { SwitchRow } from '@/ui/SwitchRow';
import { formatDb } from '../format';
import { useController, useProject } from '../model/context';

export function MasterPanel() {
  const controller = useController();
  const { gainDb, normalize } = useProject();
  return (
    <>
      <Stepper
        label={es.panel.masterVolume}
        {...LIMITS.gainDb}
        step={1}
        value={gainDb}
        resetTo={0}
        format={formatDb}
        onChange={(value) => controller.preview((project) => updateMaster(project, { gainDb: value }))}
        onCommit={() => controller.commit()}
        onCancel={() => controller.cancelPreview()}
      />
      <SwitchRow label={es.panel.normalize} detail={es.panel.normalizeDetail} checked={normalize} onChange={(checked) => controller.edit((project) => updateMaster(project, { normalize: checked }))} />
    </>
  );
}
