import { Dexie, type EntityTable } from 'dexie';
import type { Project, Source, SourceAnalysis } from '@/domain/project';

class StudioDatabase extends Dexie {
  projects!: EntityTable<Project, 'id'>;
  sources!: EntityTable<Source, 'id'>;
  /** Aparte de `sources`: pesan mucho más y las listas no los necesitan. */
  analyses!: EntityTable<SourceAnalysis, 'sourceId'>;

  constructor() {
    super('finalround-studio');
    this.version(1).stores({ projects: 'id, updatedAt', sources: 'id', analyses: 'sourceId' });
  }
}

export const db = new StudioDatabase();
