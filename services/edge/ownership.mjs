export const PENDING_LIMIT = 128;
export const UPGRADED_LIMIT = 256;
export const PENDING_MS = 5000;
export const STATIC_LIMIT = 16;
export const HEALTH_LIMIT = 1;
export const STATIC_MS = 10_000;

export class Ownership {
  records = new Set();
  count = { pending: 0, upgraded: 0, static: 0, health: 0 };
  stopping = false;

  constructor(clock = () => performance.now()) {
    this.clock = clock;
  }

  accept(raw, acceptedAt) {
    if (this.stopping || this.count.pending >= PENDING_LIMIT) return undefined;
    const record = { raw, acceptedAt, until: acceptedAt + PENDING_MS, state: 'pending' };
    this.records.add(record);
    this.charge(record, 'pending');
    return record;
  }

  charge(record, category) {
    record[category] = true;
    this.count[category]++;
  }

  release(record, category) {
    if (!record[category]) return;
    record[category] = false;
    this.count[category]--;
  }

  eligible(record) {
    return (
      !this.stopping &&
      record.state !== 'closing' &&
      record.state !== 'released' &&
      record.state !== 'upgraded' &&
      this.clock() < record.until
    );
  }

  reserve(record) {
    if (!this.eligible(record) || record.state !== 'pending') return false;
    if (this.count.upgraded >= UPGRADED_LIMIT) return false;
    this.charge(record, 'upgraded');
    record.state = 'reserved';
    return true;
  }

  commit(record) {
    if (!this.eligible(record) || record.state !== 'reserved') return false;
    this.release(record, 'pending');
    record.state = 'upgraded';
    return true;
  }

  classify(record, category) {
    const limit = category === 'health' ? HEALTH_LIMIT : STATIC_LIMIT;
    if (!this.eligible(record) || record.state !== 'pending' || this.count[category] >= limit) {
      return false;
    }
    this.charge(record, category);
    this.release(record, 'pending');
    record.state = category;
    if (category === 'static') record.until = this.clock() + STATIC_MS;
    return true;
  }

  teardown(record) {
    if (record.state === 'released') return;
    record.state = 'closing';
    record.upstream?.destroy();
    record.file?.destroy();
    // Once wrapped, the TLS socket owns the TCP handle. Destroying both
    // simultaneously would ask Node to close the same handle twice.
    (record.tls ?? record.raw).destroy();
  }

  settle(record) {
    if (
      record.state !== 'closing' ||
      !record.downstreamClosed ||
      (record.upstream && !record.upstreamClosed) ||
      (record.file && !record.fileClosed)
    )
      return;
    this.release(record, 'pending');
    this.release(record, 'upgraded');
    this.release(record, 'static');
    this.release(record, 'health');
    record.state = 'released';
    this.records.delete(record);
  }

  sweep() {
    const now = this.clock();
    for (const record of this.records) {
      if (record.state === 'upgraded') {
        const blocked = record.upstream.writableNeedDrain || record.tls.writableNeedDrain;
        if (!blocked) record.blockedAt = undefined;
        else if (record.blockedAt === undefined) record.blockedAt = now;
        else if (now >= record.blockedAt + PENDING_MS) this.teardown(record);
      } else if (now >= (record.closeBy ?? record.until)) {
        this.teardown(record);
      }
    }
  }

  stop() {
    this.stopping = true;
    for (const record of this.records) this.teardown(record);
  }
}
