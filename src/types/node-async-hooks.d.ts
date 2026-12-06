// Minimal typing for node:async_hooks under nodejs_compat — the Workers
// runtime provides AsyncLocalStorage; @types/node is not installed here.
declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, callback: () => R): R;
    exit<R>(callback: () => R): R;
  }
}
