import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function getOrCreateClient(): PrismaClient {
  if (!globalForPrisma.prisma) {
    const datasourceUrl =
      (process.env.DATABASE_URL_POOLED || '').trim() ||
      (process.env.DATABASE_URL || '').trim() ||
      undefined;
    globalForPrisma.prisma = new PrismaClient({
      ...(datasourceUrl ? { datasources: { db: { url: datasourceUrl } } } : {}),
      transactionOptions: {
        maxWait: 10_000,
        timeout: 20_000,
      },
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  }
  return globalForPrisma.prisma;
}

export function setPrismaClient(client: PrismaClient) {
  globalForPrisma.prisma = client;
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getOrCreateClient();
    const val = (client as unknown as Record<PropertyKey, unknown>)[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  },
});

export * from '@prisma/client';
export type PrismaTransactionClient = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;
