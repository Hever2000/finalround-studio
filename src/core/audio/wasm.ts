/** Un módulo compilado puede crear muchas instancias: se baja y se compila una sola vez. */
const modules = new Map<string, Promise<WebAssembly.Module>>();

async function compile(url: string): Promise<WebAssembly.Module> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo cargar ${url}: ${response.status}`);
  // Sin compileStreaming: depende de que el servidor mande el tipo application/wasm.
  return WebAssembly.compile(await response.arrayBuffer());
}

export function loadWasmModule(url: string): Promise<WebAssembly.Module> {
  let module = modules.get(url);
  if (!module) {
    module = compile(url);
    modules.set(url, module);
    // Un corte de red no puede dejar la función rota hasta recargar.
    module.catch(() => modules.delete(url));
  }
  return module;
}
