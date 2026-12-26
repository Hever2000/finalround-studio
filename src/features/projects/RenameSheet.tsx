import { useState } from 'react';
import { es } from '@/core/i18n';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/Field';
import { Sheet } from '@/ui/Sheet';

interface RenameSheetProps {
  name: string;
  onRename: (name: string) => void;
  onClose: () => void;
}

export function RenameSheet({ name, onRename, onClose }: RenameSheetProps) {
  const [draft, setDraft] = useState(name);
  return (
    <Sheet title={es.projects.rename} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onRename(draft);
          onClose();
        }}
      >
        <TextField label={es.projects.name} value={draft} maxLength={80} enterKeyHint="done" onFocus={(event) => event.target.select()} onChange={(event) => setDraft(event.target.value)} />
        <Button type="submit" disabled={!draft.trim()} className="w-full">
          {es.common.save}
        </Button>
      </form>
    </Sheet>
  );
}
