const sameOrder = (first, second) =>
  first.length === second.length && first.every((id, index) => id === second[index]);

export function createOrderQueue({ save, report }) {
  let confirmed = [];
  let requested = [];
  let attempted;
  let running = false;
  let failure;

  async function flush() {
    if (running || failure || (!attempted && sameOrder(confirmed, requested))) return;
    running = true;
    report('saving');
    try {
      while (attempted || !sameOrder(confirmed, requested)) {
        attempted ??= requested;
        await save(confirmed, attempted);
        confirmed = attempted;
        attempted = null;
      }
    } catch (error) {
      failure = error;
    } finally {
      running = false;
      if (failure) report('failed', failure);
      else report('saved');
    }
  }

  return {
    reset(order) {
      confirmed = requested = order;
      attempted = null;
      failure = null;
    },
    submit(order) {
      requested = order;
      void flush();
    },
    retry() {
      failure = null;
      void flush();
    },
    pending() {
      return running || Boolean(attempted);
    }
  };
}
