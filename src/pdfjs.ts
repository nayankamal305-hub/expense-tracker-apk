/* One place that loads pdf.js, for every PDF the app reads (the CDSL statement, an FD receipt, an
   imported bank statement).
   The normal pdf.js build needs Promise.withResolvers, which older Android WebViews do not have: there
   the module throws while loading and every PDF read fails before a byte is parsed. So the legacy build
   is used, which carries its own polyfills, and the shim is defined as a second guard. */
function ensureWithResolvers(): void {
  const P: any = Promise as any;
  if (typeof P.withResolvers === 'function') return;
  P.withResolvers = function () {
    let resolve: any;
    let reject: any;
    const promise = new P((res: any, rej: any) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}

export async function loadPdfJs(): Promise<any> {
  ensureWithResolvers();
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}
