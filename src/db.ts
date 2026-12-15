import { PrismaClient } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({ url: 'file:./prisma/dev.db' });
export const prisma = new PrismaClient({ adapter });

const DEFAULT_SETTINGS_JSON = JSON.stringify({
  format: 'mp3',
  quality: 'high',
  outputDir: 'downloads'
});

export async function initUser(telegramId: bigint) {
  if (telegramId <= 0n) {
    return { id: 0, telegramId, settings: DEFAULT_SETTINGS_JSON, language: 'en' };
  }

  let user = await prisma.user.findUnique({
    where: { telegramId }
  });

  if (!user) {
    user = await prisma.user.create({
      data: {
        telegramId,
        settings: DEFAULT_SETTINGS_JSON
      }
    });
  }

  return user;
}
