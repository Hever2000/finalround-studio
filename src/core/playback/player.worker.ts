import { createPcmLibrary, loadStretchPool } from '../audio/sources';
import { ProjectRenderer } from '../render';
import { BlockProducer } from './blockProducer';
import { transferablesOf, type FromWorklet, type PageToWorker, type ToWorklet, type WorkerToPage } from './messages';

const openPcm = createPcmLibrary();
/** Se baja y compila al abrir el proyecto, para que el primer play no espere. */
const stretchPool = loadStretchPool();
// El error se informa al usarlo: acá solo se evita que quede sin atender.
stretchPool.catch(() => {});

let worklet: MessagePort | null = null;

const tell = (message: WorkerToPage, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

function send(message: ToWorklet): void {
  if (worklet) worklet.postMessage(message, transferablesOf(message));
  else tell({ type: 'relay', message }, transferablesOf(message));
}

const producer = new BlockProducer({
  createRenderer: async (content) => new ProjectRenderer({ ...content, openPcm, stretchPool: await stretchPool }),
  send,
  onError: (error) => {
    const isMissing = error instanceof DOMException && error.name === 'NotFoundError';
    tell({ type: 'error', code: isMissing ? 'missing-source' : 'failed', detail: String(error) });
  },
});

self.onmessage = ({ data }: MessageEvent<PageToWorker>) => {
  if (data.type === 'run') {
    producer.setRunning(data.isRunning);
  } else if (data.type === 'relay') {
    producer.receive(data.message);
  } else if (data.type === 'connect') {
    worklet?.close();
    worklet = data.port;
    if (worklet) worklet.onmessage = (event: MessageEvent<FromWorklet>) => producer.receive(event.data);
    producer.connect();
  } else {
    producer.command(data);
  }
};
