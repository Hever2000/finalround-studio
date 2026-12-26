type Task = () => Promise<unknown>;

/** Un guardado trabado no puede impedir la actualización. */
const LONGEST_WAIT_MS = 3000;

const tasks = new Set<Task>();

/** Lo que tiene que terminar antes de recargar la app. Devuelve cómo quitarlo. */
export function beforeReload(task: Task): () => void {
  tasks.add(task);
  return () => tasks.delete(task);
}

export async function settleBeforeReload(): Promise<void> {
  const timeout = new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT_MS));
  await Promise.race([Promise.allSettled([...tasks].map((task) => task())), timeout]);
}
