export class Emitter<Events extends Record<string, unknown>> {
  private handlers = new Map<keyof Events, Set<(p: never) => void>>();

  on<K extends keyof Events>(event: K, fn: (payload: Events[K]) => void): () => void {
    const set = this.handlers.get(event) ?? new Set();
    set.add(fn as (p: never) => void);
    this.handlers.set(event, set);
    return () => set.delete(fn as (p: never) => void);
  }

  /** Like emit, but resolves once every listener has finished its work: true if all of them succeeded. */
  async emitAsync<K extends keyof Events>(event: K, payload: Events[K]) {
    const done = await Promise.all(
      [...(this.handlers.get(event) ?? [])].map(async (fn) => {
        try {
          await (fn as (p: Events[K]) => unknown)(payload);
          return true;
        } catch (e) {
          console.error(`Listener for ${String(event)} failed`, e);
          return false;
        }
      }),
    );
    return done.every(Boolean);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]) {
    for (const fn of this.handlers.get(event) ?? []) {
      try {
        (fn as (p: Events[K]) => void)(payload);
      } catch (e) {
        console.error(`Listener for ${String(event)} failed`, e);
      }
    }
  }
}
