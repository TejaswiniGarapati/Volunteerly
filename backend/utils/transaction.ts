import mongoose from 'mongoose';

export type TransactionExecutionMode = 'transaction' | 'recoverable_fallback';

export function isTransactionUnsupportedError(err: unknown): boolean {
  const e = err as {code?: number; codeName?: string; message?: string};
  if (e?.code === 20 || e?.code === 263 || e?.codeName === 'IllegalOperation') {
    return true;
  }
  const msg = (e?.message || '').toLowerCase();
  return (
    msg.includes('transaction numbers are only allowed') ||
    msg.includes('replica set') ||
    msg.includes('transactions are not supported')
  );
}

export async function runOptionalTransaction(
  work: (session: mongoose.ClientSession | null) => Promise<void>
): Promise<TransactionExecutionMode> {
  const conn = mongoose.connection as unknown as {
    readyState?: number;
    client?: unknown;
  };
  if (conn?.readyState !== 1 || !conn?.client) {
    await work(null);
    return 'recoverable_fallback';
  }

  let session: mongoose.ClientSession | null = null;
  try {
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      await work(session);
    });
    return 'transaction';
  } catch (err) {
    if (isTransactionUnsupportedError(err)) {
      await work(null);
      return 'recoverable_fallback';
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => undefined);
    }
  }
}
